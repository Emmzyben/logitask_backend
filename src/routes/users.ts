import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { authenticate, requireCompany, requireRole } from '../middleware/auth';
import { Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { emitDashboardUpdate } from '../services/notifications';

const router = Router();

const staffRoles = { in: [Role.MANAGER, Role.EMPLOYEE] };

function staffScope(req: Request, id: number) {
  return {
    id,
    role: staffRoles,
    companyId: req.user!.companyId!,
  };
}

router.get('/departments', authenticate, async (_req: Request, res: Response) => {
  const departments = await prisma.department.findMany({
    orderBy: { name: 'asc' },
  });
  res.json({ departments });
});

router.get('/users', authenticate, requireCompany, requireRole(Role.SUPER_ADMIN, Role.MANAGER), async (req: Request, res: Response) => {
  const companyScope = { companyId: req.user!.companyId! };
  const where =
    req.user!.role === Role.MANAGER
      ? { role: Role.EMPLOYEE, isActive: true, ...companyScope }
      : { role: staffRoles, ...companyScope };

  const users = await prisma.user.findMany({
    where,
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      departmentId: true,
      managerId: true,
      companyId: true,
      department: true,
      company: { select: { id: true, name: true } },
      isActive: true,
      profileImageUrl: true,
    },
    orderBy: { name: 'asc' },
  });

  res.json({ users });
});

const updateStaffSchema = z.object({
  name: z.string().trim().min(2),
  email: z.string().email(),
  role: z.nativeEnum(Role).refine((role) => role !== Role.SUPER_ADMIN),
  departmentId: z.number().int().nullable(),
  password: z.union([z.string().min(6), z.literal('')]).optional(),
});

router.patch(
  '/users/:id',
  authenticate,
  requireCompany,
  requireRole(Role.SUPER_ADMIN),
  async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ error: 'Invalid user ID' });
      return;
    }

    const parsed = updateStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }

    const currentUser = await prisma.user.findFirst({ where: staffScope(req, id) });
    if (!currentUser) {
      res.status(404).json({ error: 'Staff account not found' });
      return;
    }

    const emailOwner = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (emailOwner && emailOwner.id !== id) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }

    const { password, ...details } = parsed.data;
    const user = await prisma.user.update({
      where: { id },
      data: {
        ...details,
        ...(password ? { passwordHash: await bcrypt.hash(password, 10) } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        departmentId: true,
        companyId: true,
        isActive: true,
      },
    });

    emitDashboardUpdate();
    res.json({ user });
  }
);

router.patch(
  '/users/:id/status',
  authenticate,
  requireCompany,
  requireRole(Role.SUPER_ADMIN),
  async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ error: 'Invalid user ID' });
      return;
    }

    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'isActive must be a boolean' });
      return;
    }

    const result = await prisma.user.updateMany({
      where: staffScope(req, id),
      data: { isActive: parsed.data.isActive },
    });
    if (result.count === 0) {
      res.status(404).json({ error: 'Staff account not found' });
      return;
    }

    emitDashboardUpdate();
    res.json({ message: parsed.data.isActive ? 'Account reactivated' : 'Account suspended' });
  }
);

router.delete(
  '/users/:id',
  authenticate,
  requireCompany,
  requireRole(Role.SUPER_ADMIN),
  async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ error: 'Invalid user ID' });
      return;
    }

    const user = await prisma.user.findFirst({ where: staffScope(req, id), select: { id: true } });
    if (!user) {
      res.status(404).json({ error: 'Staff account not found' });
      return;
    }

    await prisma.user.delete({ where: { id: user.id } });
    emitDashboardUpdate();
    res.status(204).end();
  }
);

export default router;
