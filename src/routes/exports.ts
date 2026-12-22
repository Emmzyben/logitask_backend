import { Router, Request, Response } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { Prisma, Role, TaskStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticate, requireCompany, requireRole } from '../middleware/auth';
import { companyTaskScope } from '../lib/companyScope';

const router = Router();

async function getReportData(type: string, companyId: number) {
  const companyTasks = companyTaskScope(companyId);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  if (type === 'departmental') {
    const departments = await prisma.department.findMany({
      include: { tasks: { where: companyTasks } },
    });
    return {
      title: 'Departmental Performance Report',
      columns: ['Department', 'Total Tasks', 'Completed', 'Approved', 'Pending', 'Overdue'],
      rows: departments.map((d) => {
        const total = d.tasks.length;
        const completed = d.tasks.filter(
          (t) => t.status === TaskStatus.APPROVED || t.status === TaskStatus.AWAITING_APPROVAL
        ).length;
        const approved = d.tasks.filter((t) => t.status === TaskStatus.APPROVED).length;
        const pending = d.tasks.filter(
          (t) => t.status === TaskStatus.PENDING || t.status === TaskStatus.IN_PROGRESS
        ).length;
        const overdue = d.tasks.filter(
          (t) => (t.status === TaskStatus.PENDING || t.status === TaskStatus.IN_PROGRESS) && t.dueAt < now
        ).length;
        return [d.name, total, completed, approved, pending, overdue];
      }),
    };
  }

  if (['daily', 'weekly', 'monthly', 'completion', 'pending_overdue'].includes(type)) {
    const filters: Prisma.TaskWhereInput[] = [companyTasks];
    if (type === 'daily') filters.push({ assignedDate: { gte: startOfToday } });
    if (type === 'weekly') filters.push({ assignedDate: { gte: weekAgo } });
    if (type === 'monthly') filters.push({ assignedDate: { gte: startOfMonth } });
    if (type === 'completion') {
      filters.push({ status: { in: [TaskStatus.APPROVED, TaskStatus.AWAITING_APPROVAL] } });
    }
    if (type === 'pending_overdue') {
      filters.push({ status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] } });
    }

    const tasks = await prisma.task.findMany({
      where: { AND: filters },
      include: {
        department: true,
        assignedTo: { select: { name: true } },
        assignedBy: { select: { name: true } },
      },
      orderBy: { dueAt: 'asc' },
    });

    const titles: Record<string, string> = {
      daily: 'Daily Operational Report',
      weekly: 'Weekly Activity Report',
      monthly: 'Monthly Activity Report',
      completion: 'Task Completion Report',
      pending_overdue: 'Pending & Overdue Tasks Report',
    };

    return {
      title: titles[type] || 'Operational Report',
      columns: ['Task', 'Department', 'Assigned To', 'Assigned By', 'Status', 'Due Date'],
      rows: tasks.map((t) => [
        t.title,
        t.department.name,
        t.assignedTo?.name || 'Deleted account',
        t.assignedBy?.name || 'Deleted account',
        t.status,
        t.dueAt.toLocaleString(),
      ]),
    };
  }

  // Default: Staff Performance
  const employees = await prisma.user.findMany({
    where: { role: Role.EMPLOYEE, isActive: true, companyId },
    include: { department: true, assignedTasks: { where: companyTasks } },
  });

  return {
    title: 'Staff Performance Evaluation Report',
    columns: ['Employee', 'Department', 'Assigned', 'Completed', 'Approved', 'Rejected', 'Overdue', 'Rate (%)'],
    rows: employees.map((emp) => {
      const assigned = emp.assignedTasks.length;
      const completed = emp.assignedTasks.filter(
        (t) => t.status === TaskStatus.APPROVED || t.status === TaskStatus.AWAITING_APPROVAL
      ).length;
      const approved = emp.assignedTasks.filter((t) => t.status === TaskStatus.APPROVED).length;
      const rejected = emp.assignedTasks.filter((t) => t.status === TaskStatus.REJECTED).length;
      const overdue = emp.assignedTasks.filter(
        (t) => (t.status === TaskStatus.PENDING || t.status === TaskStatus.IN_PROGRESS) && t.dueAt < now
      ).length;
      const rate = assigned > 0 ? Math.round((completed / assigned) * 100) : 0;
      return [emp.name, emp.department?.name || 'Unassigned', assigned, completed, approved, rejected, overdue, rate];
    }),
  };
}

async function handleExcelExport(req: Request, res: Response) {
  const type = (req.query.type as string) || 'performance';
  const { title, columns, rows } = await getReportData(type, req.user!.companyId!);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(title.slice(0, 31));
  sheet.addRow(columns);
  rows.forEach((r) => sheet.addRow(r));

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename=${type}-report.xlsx`);
  await workbook.xlsx.write(res);
  res.end();
}

async function handlePdfExport(req: Request, res: Response) {
  const type = (req.query.type as string) || 'performance';
  const { title, columns, rows } = await getReportData(type, req.user!.companyId!);

  const doc = new PDFDocument({ margin: 40 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename=${type}-report.pdf`);
  doc.pipe(res);

  doc.fontSize(16).text(title, { align: 'center' });
  doc.fontSize(10).text(`Generated: ${new Date().toLocaleString()}`, { align: 'center' });
  doc.moveDown(1.5);

  rows.forEach((row) => {
    const line = columns.map((col, idx) => `${col}: ${row[idx]}`).join(' | ');
    doc.fontSize(9.5).text(line);
    doc.moveDown(0.5);
  });

  doc.end();
}

router.get('/excel', authenticate, requireCompany, requireRole(Role.SUPER_ADMIN, Role.MANAGER), handleExcelExport);
router.get('/pdf', authenticate, requireCompany, requireRole(Role.SUPER_ADMIN, Role.MANAGER), handlePdfExport);
router.get('/performance/excel', authenticate, requireCompany, requireRole(Role.SUPER_ADMIN, Role.MANAGER), handleExcelExport);
router.get('/performance/pdf', authenticate, requireCompany, requireRole(Role.SUPER_ADMIN, Role.MANAGER), handlePdfExport);

export default router;
