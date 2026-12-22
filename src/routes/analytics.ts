import { Router, Request, Response } from 'express';
import { Role, TaskStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticate, requireCompany, requireRole } from '../middleware/auth';
import { companyTaskScope } from '../lib/companyScope';

const router = Router();

router.get('/dashboard', authenticate, requireCompany, async (req: Request, res: Response) => {
  const now = new Date();
  const companyId = req.user!.companyId!;
  const companyTasks = companyTaskScope(companyId);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const twoHoursLater = new Date(now.getTime() + 2 * 60 * 60 * 1000);

  if (req.user!.role === Role.SUPER_ADMIN) {
    const companyScope = { companyId };
    const [
      totalEmployees,
      totalTasks,
      completedTasks,
      pendingTasks,
      overdueTasks,
      awaitingApproval,
      employees,
      todayReports,
      activeTasks,
    ] = await Promise.all([
      prisma.user.count({
        where: { role: { in: [Role.MANAGER, Role.EMPLOYEE] }, isActive: true, ...companyScope },
      }),
      prisma.task.count({ where: companyTasks }),
      prisma.task.count({ where: { AND: [companyTasks, { status: { in: [TaskStatus.APPROVED, TaskStatus.AWAITING_APPROVAL] } }] } }),
      prisma.task.count({ where: { AND: [companyTasks, { status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] } }] } }),
      prisma.task.count({
        where: { AND: [companyTasks, { status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] }, dueAt: { lt: now } }] },
      }),
      prisma.task.count({ where: { AND: [companyTasks, { status: TaskStatus.AWAITING_APPROVAL }] } }),
      prisma.user.findMany({
        where: { role: Role.EMPLOYEE, isActive: true, ...companyScope },
        select: { id: true, name: true, email: true, department: { select: { name: true } } },
      }),
      prisma.taskReport.findMany({
        where: { submittedAt: { gte: startOfToday }, task: { is: companyTasks } },
        select: { userId: true },
      }),
      prisma.task.findMany({
        where: { AND: [companyTasks, { status: TaskStatus.IN_PROGRESS }] },
        include: {
          assignedTo: { select: { id: true, name: true } },
          department: { select: { name: true } },
        },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    const reportedUserIds = new Set(todayReports.map((r) => r.userId));
    const nonReportingEmployees = employees.filter((e) => !reportedUserIds.has(e.id));

    res.json({
      kpis: {
        totalEmployees,
        totalTasks,
        completedTasks,
        pendingTasks,
        overdueTasks,
        awaitingApproval,
      },
      nonReportingEmployees,
      activeTasks,
    });
    return;
  }

  if (req.user!.role === Role.MANAGER) {
    const whereScope = req.user!.departmentId
      ? { OR: [{ assignedById: req.user!.userId }, { departmentId: req.user!.departmentId }] }
      : { assignedById: req.user!.userId };

    const [totalSubordinates, assignedToday, completedTasks, awaitingApproval, overdueTasks] =
      await Promise.all([
        prisma.user.count({ where: { role: Role.EMPLOYEE, isActive: true, companyId } }),
        prisma.task.count({ where: { AND: [companyTasks, whereScope, { assignedDate: { gte: startOfToday } }] } }),
        prisma.task.count({
          where: { AND: [companyTasks, whereScope, { status: { in: [TaskStatus.APPROVED, TaskStatus.AWAITING_APPROVAL] } }] },
        }),
        prisma.task.count({ where: { AND: [companyTasks, whereScope, { status: TaskStatus.AWAITING_APPROVAL }] } }),
        prisma.task.count({
          where: {
            AND: [
              companyTasks,
              whereScope,
              { status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] }, dueAt: { lt: now } },
            ],
          },
        }),
      ]);

    res.json({
      kpis: {
        totalSubordinates,
        assignedToday,
        completedTasks,
        awaitingApproval,
        overdueTasks,
      },
    });
    return;
  }

  // EMPLOYEE
  const userId = req.user!.userId;
  const [myTasksToday, pendingTasks, completedTasks, approvedTasks, rejectedTasks, approachingDeadlines] =
    await Promise.all([
      prisma.task.count({ where: { AND: [companyTasks, { assignedToId: userId, assignedDate: { gte: startOfToday } }] } }),
      prisma.task.count({
        where: { AND: [companyTasks, { assignedToId: userId, status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] } }] },
      }),
      prisma.task.count({
        where: { AND: [companyTasks, { assignedToId: userId, status: { in: [TaskStatus.APPROVED, TaskStatus.AWAITING_APPROVAL] } }] },
      }),
      prisma.task.count({ where: { AND: [companyTasks, { assignedToId: userId, status: TaskStatus.APPROVED }] } }),
      prisma.task.count({ where: { AND: [companyTasks, { assignedToId: userId, status: TaskStatus.REJECTED }] } }),
      prisma.task.count({
        where: {
          AND: [
            companyTasks,
            {
              assignedToId: userId,
              status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] },
              dueAt: { gt: now, lte: twoHoursLater },
            },
          ],
        },
      }),
    ]);

  res.json({
    kpis: {
      myTasksToday,
      pendingTasks,
      completedTasks,
      approvedTasks,
      rejectedTasks,
      approachingDeadlines,
    },
  });
});

// Staff Performance Evaluation (supports ?period=daily|weekly|monthly|all)
router.get(
  '/performance',
  authenticate,
  requireCompany,
  requireRole(Role.SUPER_ADMIN, Role.MANAGER),
  async (req: Request, res: Response) => {
    const companyId = req.user!.companyId!;
    const companyTasks = companyTaskScope(companyId);
    const now = new Date();
    const period = (req.query.period as string) || 'all';
    let since: Date | undefined;

    if (period === 'daily') {
      since = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (period === 'weekly') {
      since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else if (period === 'monthly') {
      since = new Date(now.getFullYear(), now.getMonth(), 1);
    }

    const employees = await prisma.user.findMany({
      where: { role: Role.EMPLOYEE, isActive: true, companyId },
      include: {
        department: true,
        assignedTasks: {
          where: {
            AND: [companyTasks, ...(since ? [{ assignedDate: { gte: since } }] : [])],
          },
          include: { reports: true },
        },
      },
    });

    const performance = employees.map((emp) => {
      const assigned = emp.assignedTasks.length;
      const completed = emp.assignedTasks.filter(
        (t) => t.status === TaskStatus.APPROVED || t.status === TaskStatus.AWAITING_APPROVAL
      ).length;
      const approved = emp.assignedTasks.filter((t) => t.status === TaskStatus.APPROVED).length;
      const rejected = emp.assignedTasks.filter((t) => t.status === TaskStatus.REJECTED).length;
      const overdue = emp.assignedTasks.filter(
        (t) =>
          (t.status === TaskStatus.PENDING || t.status === TaskStatus.IN_PROGRESS) &&
          t.dueAt < now
      ).length;

      const completionRate = assigned > 0 ? Math.round((completed / assigned) * 100) : 0;

      // Average completion time in minutes
      const durations: number[] = [];
      for (const task of emp.assignedTasks) {
        for (const report of task.reports) {
          if (report.completedAt && report.startedAt) {
            durations.push((report.completedAt.getTime() - report.startedAt.getTime()) / 60000);
          }
        }
      }
      const avgCompletionMinutes =
        durations.length > 0
          ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
          : 0;

      return {
        employeeId: emp.id,
        name: emp.name,
        email: emp.email,
        department: emp.department?.name || 'Unassigned',
        assigned,
        completed,
        approved,
        rejected,
        overdue,
        completionRate,
        avgCompletionMinutes,
      };
    });

    res.json({ performance });
  }
);

export default router;
