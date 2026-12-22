import cron from 'node-cron';
import { TaskStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { notifyUser } from '../services/notifications';

export function startReminderJobs() {
  // Run every 15 minutes
  cron.schedule('*/15 * * * *', async () => {
    const now = new Date();
    const twoHoursLater = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    try {
      // 1. Approaching deadlines (due within 2 hours, still PENDING or IN_PROGRESS)
      const approachingTasks = await prisma.task.findMany({
        where: {
          status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] },
          dueAt: { gt: now, lte: twoHoursLater },
        },
      });

      for (const task of approachingTasks) {
        if (task.assignedToId === null) continue;
        const recentNotif = await prisma.notification.findFirst({
          where: {
            userId: task.assignedToId,
            relatedTaskId: task.id,
            type: 'DEADLINE_APPROACHING',
            createdAt: { gte: new Date(now.getTime() - 3 * 60 * 60 * 1000) },
          },
        });

        if (!recentNotif) {
          await notifyUser({
            userId: task.assignedToId,
            type: 'DEADLINE_APPROACHING',
            title: 'Deadline Approaching',
            message: `Task "${task.title}" is due at ${task.dueAt.toLocaleTimeString()}.`,
            relatedTaskId: task.id,
          });
        }
      }

      // 2. Overdue tasks (dueAt < now, still PENDING or IN_PROGRESS)
      const overdueTasks = await prisma.task.findMany({
        where: {
          status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] },
          dueAt: { lt: now },
        },
      });

      for (const task of overdueTasks) {
        if (task.assignedById === null) continue;
        const recentNotif = await prisma.notification.findFirst({
          where: {
            userId: task.assignedById,
            relatedTaskId: task.id,
            type: 'TASK_OVERDUE',
            createdAt: { gte: new Date(now.getTime() - 12 * 60 * 60 * 1000) },
          },
        });

        if (!recentNotif) {
          await notifyUser({
            userId: task.assignedById,
            type: 'TASK_OVERDUE',
            title: 'Task Overdue',
            message: `Task "${task.title}" is now overdue (was due ${task.dueAt.toLocaleString()}).`,
            relatedTaskId: task.id,
          });
        }
      }
    } catch (err) {
      console.error('Reminder cron error:', err);
    }
  });
}
