import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../lib/prisma';
import { sendEmail } from './email';

let io: SocketIOServer | null = null;

export function setSocketIO(server: SocketIOServer) {
  io = server;
}

export async function notifyUser(params: {
  userId: number;
  type: string;
  title: string;
  message: string;
  relatedTaskId?: number;
}) {
  const notification = await prisma.notification.create({
    data: {
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      relatedTaskId: params.relatedTaskId ?? null,
    },
  });

  if (io) {
    io.to(`user:${params.userId}`).emit('notification', notification);
  }

  // Also send the notification via email (non-blocking)
  prisma.user
    .findUnique({
      where: { id: params.userId },
      select: { email: true, name: true },
    })
    .then((recipient) => {
      if (!recipient?.email) return;
      return sendEmail(
        recipient.email,
        `LogiTask: ${params.title}`,
        `Hello ${recipient.name},\n\n${params.message}\n\nSign in to your LogiTask dashboard to view more details.`
      );
    })
    .catch((err) => {
      console.error('Failed to send notification email:', err);
    });

  return notification;
}

export function emitDashboardUpdate() {
  if (io) {
    io.emit('dashboard:update');
  }
}
