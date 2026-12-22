import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { JWT_SECRET } from '../lib/authConfig';

export interface AuthPayload {
  userId: number;
  email: string;
  role: Role;
  departmentId: number | null;
  companyId: number | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const token =
    req.cookies?.token ||
    (req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.split(' ')[1]
      : null);

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  let decoded: AuthPayload;
  try {
    decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: { id: true, email: true, role: true, departmentId: true, companyId: true, isActive: true },
    });
    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Account is suspended or no longer exists' });
      return;
    }

    req.user = {
      userId: user.id,
      email: user.email,
      role: user.role,
      departmentId: user.departmentId,
      companyId: user.companyId,
    };
    next();
  } catch (err) {
    console.error('Failed to validate authenticated account:', err);
    res.status(500).json({ error: 'Authentication could not be completed' });
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}

export function requireCompany(req: Request, res: Response, next: NextFunction) {
  if (!req.user?.companyId) {
    res.status(403).json({ error: 'A company account is required for this action' });
    return;
  }
  next();
}
