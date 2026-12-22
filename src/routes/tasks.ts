import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { Prisma, Priority, ReviewAction, Role, TaskStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticate, requireCompany, requireRole } from '../middleware/auth';
import {
  cleanupUploadedEvidence,
  uploadEvidence,
  uploadEvidenceExternally,
} from '../middleware/upload';
import { emitDashboardUpdate, notifyUser } from '../services/notifications';
import { companyTaskScope } from '../lib/companyScope';

const router = Router();

const createTaskSchema = z.object({
  title: z.string().min(3),
  description: z.string().min(3),
  departmentId: z.number().int(),
  assignedToIds: z.array(z.number().int()).min(1),
  dueAt: z.string(),
  priority: z.nativeEnum(Priority).default(Priority.MEDIUM),
  clientName: z.string().optional(),
  referenceNumber: z.string().optional(),
});

// Create / Assign task(s) - Manager only
router.post('/', authenticate, requireCompany, requireRole(Role.MANAGER), async (req: Request, res: Response) => {
  const parsed = createTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const { title, description, departmentId, dueAt, priority, clientName, referenceNumber } = parsed.data;
  const assignedToIds = [...new Set(parsed.data.assignedToIds)];
  const eligibleAssignees = await prisma.user.findMany({
    where: {
      id: { in: assignedToIds },
      role: Role.EMPLOYEE,
      isActive: true,
      companyId: req.user!.companyId!,
    },
    select: { id: true },
  });
  if (eligibleAssignees.length !== assignedToIds.length) {
    res.status(400).json({ error: 'All assignees must be active employees in your company.' });
    return;
  }

  const createdTasks = [];
  for (const assignedToId of assignedToIds) {
    const task = await prisma.task.create({
      data: {
        title,
        companyId: req.user!.companyId!,
        description,
        departmentId,
        assignedById: req.user!.userId,
        assignedToId,
        dueAt: new Date(dueAt),
        priority,
        clientName: clientName || null,
        referenceNumber: referenceNumber || null,
      },
      include: {
        department: true,
        assignedTo: { select: { id: true, name: true, email: true } },
        assignedBy: { select: { id: true, name: true, email: true } },
      },
    });

    createdTasks.push(task);

    await notifyUser({
      userId: assignedToId,
      type: 'TASK_ASSIGNED',
      title: 'New Task Assigned',
      message: `You have been assigned "${title}" (Due: ${new Date(dueAt).toLocaleString()}).`,
      relatedTaskId: task.id,
    });
  }

  emitDashboardUpdate();
  res.status(201).json({ tasks: createdTasks });
});

// List tasks based on role
router.get('/', authenticate, requireCompany, async (req: Request, res: Response) => {
  const { status, departmentId, assignedToId } = req.query;

  const filters: Prisma.TaskWhereInput[] = [companyTaskScope(req.user!.companyId!)];
  if (req.user!.role === Role.EMPLOYEE) {
    filters.push({ assignedToId: req.user!.userId });
  } else if (req.user!.role === Role.MANAGER) {
    filters.push({
      OR: [
        { assignedById: req.user!.userId },
        ...(req.user!.departmentId ? [{ departmentId: req.user!.departmentId }] : []),
      ],
    });
  }

  if (status) filters.push({ status: status as TaskStatus });
  if (departmentId) filters.push({ departmentId: Number(departmentId) });
  if (assignedToId && req.user!.role !== Role.EMPLOYEE) {
    filters.push({ assignedToId: Number(assignedToId) });
  }

  const tasks = await prisma.task.findMany({
    where: { AND: filters },
    include: {
      department: true,
      assignedTo: { select: { id: true, name: true, email: true } },
      assignedBy: { select: { id: true, name: true, email: true } },
      reports: {
        include: { attachments: true },
        orderBy: { submittedAt: 'desc' },
      },
      reviews: {
        include: { reviewer: { select: { id: true, name: true } } },
        orderBy: { reviewedAt: 'desc' },
      },
    },
    orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }],
  });

  res.json({ tasks });
});

// Update task status (e.g., Employee starts task -> IN_PROGRESS)
router.patch('/:id/status', authenticate, requireCompany, async (req: Request, res: Response) => {
  const taskId = Number(req.params.id);
  const { status } = req.body;

  const task = await prisma.task.findFirst({
    where: { id: taskId, AND: [companyTaskScope(req.user!.companyId!)] },
  });
  if (!task) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }

  if (req.user!.role === Role.EMPLOYEE && task.assignedToId !== req.user!.userId) {
    res.status(403).json({ error: 'Not authorized to update this task' });
    return;
  }
  if (
    req.user!.role === Role.MANAGER &&
    task.assignedById !== req.user!.userId &&
    task.departmentId !== req.user!.departmentId
  ) {
    res.status(403).json({ error: 'Not authorized to update this task' });
    return;
  }

  const updated = await prisma.task.update({
    where: { id: taskId },
    data: { status },
  });

  emitDashboardUpdate();
  res.json({ task: updated });
});

// Submit Daily Activity Report + Evidence Upload
router.post(
  '/:id/reports',
  authenticate,
  requireCompany,
  uploadEvidence.array('evidence', 5),
  async (req: Request, res: Response) => {
    const files = (req.files as Express.Multer.File[]) || [];
    try {
      const taskId = Number(req.params.id);
      const task = await prisma.task.findFirst({
        where: { id: taskId, AND: [companyTaskScope(req.user!.companyId!)] },
      });
      if (!task) {
        res.status(404).json({ error: 'Task not found' });
        return;
      }

      if (req.user!.role === Role.EMPLOYEE && task.assignedToId !== req.user!.userId) {
        res.status(403).json({ error: 'Not authorized to report on this task' });
        return;
      }
      if (
        req.user!.role === Role.MANAGER &&
        task.assignedById !== req.user!.userId &&
        task.departmentId !== req.user!.departmentId
      ) {
        res.status(403).json({ error: 'Not authorized to submit a report for this task' });
        return;
      }

      const { workCarriedOut, activitiesCompleted, challengesEncountered, statusAtReport, startedAt, completedAt } =
        req.body;

      if (!workCarriedOut || !activitiesCompleted || !startedAt) {
        res.status(400).json({ error: 'workCarriedOut, activitiesCompleted, and startedAt are required' });
        return;
      }

      const externalUploads = await uploadEvidenceExternally(files);
      const report = await prisma.taskReport.create({
        data: {
          taskId,
          userId: req.user!.userId,
          workCarriedOut,
          activitiesCompleted,
          challengesEncountered: challengesEncountered || null,
          statusAtReport: statusAtReport || 'COMPLETED',
          startedAt: new Date(startedAt),
          completedAt: completedAt ? new Date(completedAt) : new Date(),
          attachments: {
            create: files.map((file, index) => ({
              filePath: externalUploads[index]?.url || '',
              originalName: file.originalname,
              mimeType: file.mimetype,
              fileSize: file.size,
              uploadedById: req.user!.userId,
            })),
          },
        },
        include: { attachments: true },
      });

      await prisma.task.update({
        where: { id: taskId },
        data: { status: TaskStatus.AWAITING_APPROVAL },
      });

      if (task.assignedById !== null) {
        await notifyUser({
          userId: task.assignedById,
          type: 'TASK_SUBMITTED',
          title: 'Task Report Submitted',
          message: `A report for "${task.title}" has been submitted and is awaiting your approval.`,
          relatedTaskId: task.id,
        });
      }

      emitDashboardUpdate();
      res.status(201).json({ report });
    } catch (error: any) {
      res.status(error.status || 500).json({
        error: error.message || 'Failed to submit report',
      });
    } finally {
      await cleanupUploadedEvidence(files);
    }
  }
);

// Manager Review & Approval
router.post(
  '/:id/reviews',
  authenticate,
  requireCompany,
  requireRole(Role.MANAGER),
  async (req: Request, res: Response) => {
    const taskId = Number(req.params.id);
    const { action, comments } = req.body as { action: ReviewAction; comments?: string };

    if (!Object.values(ReviewAction).includes(action)) {
      res.status(400).json({ error: 'Invalid review action' });
      return;
    }

    const task = await prisma.task.findFirst({
      where: { id: taskId, AND: [companyTaskScope(req.user!.companyId!)] },
    });
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    if (
      task.assignedById !== req.user!.userId &&
      task.departmentId !== req.user!.departmentId
    ) {
      res.status(403).json({ error: 'Not authorized to review this task' });
      return;
    }

    const statusMap: Record<ReviewAction, TaskStatus> = {
      APPROVED: TaskStatus.APPROVED,
      REJECTED: TaskStatus.REJECTED,
      CLARIFICATION_REQUESTED: TaskStatus.CLARIFICATION_REQUESTED,
      CORRECTION_REQUESTED: TaskStatus.REJECTED,
    };

    const review = await prisma.taskReview.create({
      data: {
        taskId,
        reviewerId: req.user!.userId,
        action,
        comments: comments || null,
      },
    });

    await prisma.task.update({
      where: { id: taskId },
      data: { status: statusMap[action] },
    });

    if (task.assignedToId !== null) {
      await notifyUser({
        userId: task.assignedToId,
        type: `TASK_${action}`,
        title: `Task ${action.replace('_', ' ')}`,
        message: `Your task "${task.title}" was marked ${action.replace('_', ' ')}${comments ? `: ${comments}` : '.'}`,
        relatedTaskId: task.id,
      });
    }

    emitDashboardUpdate();
    res.status(201).json({ review });
  }
);

export default router;
