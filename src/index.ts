import express from 'express';
import http from 'http';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import { Server as SocketIOServer } from 'socket.io';
import authRoutes from './routes/auth';
import userRoutes from './routes/users';
import taskRoutes from './routes/tasks';
import notificationRoutes from './routes/notifications';
import analyticsRoutes from './routes/analytics';
import exportRoutes from './routes/exports';
import { setSocketIO } from './services/notifications';
import { startReminderJobs } from './jobs/reminders';
import { uploadRoot } from './lib/uploadStorage';
import { prisma } from './lib/prisma';

dotenv.config();

const app = express();
const server = http.createServer(app);

const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';

const io = new SocketIOServer(server, {
  cors: {
    origin: clientUrl,
    credentials: true,
  },
});

setSocketIO(io);

io.on('connection', (socket) => {
  socket.on('join', (userId: number) => {
    socket.join(`user:${userId}`);
  });
});

app.use(cors({ origin: clientUrl, credentials: true }));
app.use(express.json());
app.use(cookieParser());
app.use('/uploads', express.static(uploadRoot));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api/auth', authRoutes);
app.use('/api', userRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/exports', exportRoutes);

app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error?.name === 'MulterError') {
    res.status(400).json({ error: error.message });
    return;
  }
  res.status(error?.status || 500).json({
    error: error?.message || 'Internal server error',
  });
});

const PORT = Number(process.env.PORT || 5000);

async function startServer() {
  try {
    await prisma.$connect();
  } catch (error) {
    console.error('Failed to connect to the database during startup:', error);
    try {
      await prisma.$disconnect();
    } catch (disconnectError) {
      console.error('Failed to disconnect Prisma after startup failure:', disconnectError);
    }
    process.exitCode = 1;
    return;
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on 0.0.0.0:${PORT}`);
    startReminderJobs();
  });
}

void startServer();
