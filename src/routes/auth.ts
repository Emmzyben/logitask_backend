import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate, requireCompany, requireRole } from '../middleware/auth';
import { Role } from '@prisma/client';
import { sendEmail } from '../services/email';
import { JWT_SECRET, authCookieOptions, clearAuthCookieOptions } from '../lib/authConfig';
import {
  issueVerificationCode,
  consumeVerificationCode,
  issueResetCode,
  consumeResetCode,
} from '../services/codes';
import {
  cleanupUploadedEvidence,
  uploadEvidenceExternally,
  uploadProfileImage,
} from '../middleware/upload';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid email or password format' });
    return;
  }

  const { email, password } = parsed.data;
  const user = await prisma.user.findUnique({
    where: { email },
    include: { department: true },
  });

  if (!user || !user.isActive) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  const token = jwt.sign(
    {
      userId: user.id,
      email: user.email,
      role: user.role,
      departmentId: user.departmentId,
      companyId: user.companyId,
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.cookie('token', token, authCookieOptions);

  res.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      departmentId: user.departmentId,
      companyId: user.companyId,
      department: user.department,
      profileImageUrl: user.profileImageUrl,
    },
  });
});

router.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie('token', clearAuthCookieOptions);
  res.json({ message: 'Logged out' });
});

router.get('/me', authenticate, async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      departmentId: true,
      managerId: true,
      companyId: true,
      department: true,
      profileImageUrl: true,
    },
  });

  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  res.json({ user });
});

router.patch(
  '/profile-image',
  authenticate,
  uploadProfileImage.single('image'),
  async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Choose a JPEG or PNG profile image to upload.' });
      return;
    }

    try {
      const [uploadedImage] = await uploadEvidenceExternally([file]);
      const user = await prisma.user.update({
        where: { id: req.user!.userId },
        data: { profileImageUrl: uploadedImage.url },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          departmentId: true,
          managerId: true,
          companyId: true,
          department: true,
          profileImageUrl: true,
        },
      });

      res.json({ user });
    } catch (error: any) {
      res.status(error.status || 500).json({
        error: error.message || 'Failed to update profile image.',
      });
    } finally {
      await cleanupUploadedEvidence([file]);
    }
  }
);

const createUserSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(6),
  role: z.nativeEnum(Role).refine((role) => role !== Role.SUPER_ADMIN),
  departmentId: z.number().int().nullable().optional(),
  managerId: z.number().int().nullable().optional(),
});

router.post('/users', authenticate, requireCompany, requireRole(Role.SUPER_ADMIN), async (req: Request, res: Response) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const { name, email, password, role, departmentId, managerId } = parsed.data;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    res.status(409).json({ error: 'Email already registered' });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash,
      role,
      departmentId: departmentId ?? null,
      managerId: managerId ?? null,
      companyId: req.user!.companyId ?? null,
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      departmentId: true,
      managerId: true,
      companyId: true,
    },
  });

  res.status(201).json({ user });
});

const registerCompanySchema = z.object({
  companyName: z.string().min(2),
  ownerName: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(6),
});

router.post('/register-company', async (req: Request, res: Response) => {
  const parsed = registerCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please fill in all fields (password min 6 chars).' });
    return;
  }

  const { companyName, ownerName, email, password } = parsed.data;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    res.status(409).json({ error: 'Email already registered' });
    return;
  }

  const company = await prisma.company.create({
    data: { name: companyName },
  });

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({
    data: {
      name: ownerName,
      email,
      passwordHash,
      role: Role.SUPER_ADMIN,
      companyId: company.id,
    },
    include: { department: true },
  });

  const code = issueVerificationCode(user.email);
  await sendEmail(
    user.email,
    'Verify your LogiTask email',
    `Hello ${user.name},\n\nThank you for registering with LogiTask.\nYour email verification code is: ${code}\n\nThis code expires in 15 minutes.`
  );

  res.status(201).json({
    requiresVerification: true,
    email: user.email,
    message: 'Registration successful. Please check your email for the 6-digit verification code.',
  });
});

const verifyEmailSchema = z.object({
  email: z.string().email(),
  code: z.string().min(6).max(6),
});

router.post('/verify-email', async (req: Request, res: Response) => {
  const parsed = verifyEmailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and 6-digit code are required.' });
    return;
  }

  const { email, code } = parsed.data;
  if (!consumeVerificationCode(email, code)) {
    res.status(400).json({ error: 'Invalid or expired verification code.' });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { email },
    include: { department: true },
  });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const token = jwt.sign(
    {
      userId: user.id,
      email: user.email,
      role: user.role,
      departmentId: user.departmentId,
      companyId: user.companyId,
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.cookie('token', token, authCookieOptions);

  res.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      departmentId: user.departmentId,
      companyId: user.companyId,
      department: user.department,
      profileImageUrl: user.profileImageUrl,
    },
  });
});

router.post('/resend-verification', async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  if (!email) {
    res.status(400).json({ error: 'Email is required.' });
    return;
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    res.json({ message: 'If that email is registered, a new code has been sent.' });
    return;
  }

  const code = issueVerificationCode(user.email);
  await sendEmail(
    user.email,
    'Your new LogiTask verification code',
    `Hello ${user.name},\n\nYour new email verification code is: ${code}\n\nThis code expires in 15 minutes.`
  );

  res.json({ message: 'A new verification code has been sent to your email.' });
});

router.post('/forgot-password', async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  if (!email) {
    res.status(400).json({ error: 'Email is required.' });
    return;
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    res.json({ message: 'If that email is registered, a password reset code has been sent.' });
    return;
  }

  const code = issueResetCode(user.email);
  await sendEmail(
    user.email,
    'LogiTask Password Reset Code',
    `Hello ${user.name},\n\nYou requested a password reset for your LogiTask account.\nYour 6-digit reset code is: ${code}\n\nThis code expires in 15 minutes.`
  );

  res.json({ message: 'A 6-digit password reset code has been sent to your email.' });
});

const resetPasswordSchema = z.object({
  email: z.string().email(),
  code: z.string().min(6).max(6),
  newPassword: z.string().min(6),
});

router.post('/reset-password', async (req: Request, res: Response) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email, 6-digit code, and new password (min 6 chars) are required.' });
    return;
  }

  const { email, code, newPassword } = parsed.data;
  if (!consumeResetCode(email, code)) {
    res.status(400).json({ error: 'Invalid or expired reset code.' });
    return;
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash },
  });

  res.json({ message: 'Password reset successfully. You can now sign in.' });
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(6),
});

router.patch('/change-password', authenticate, async (req: Request, res: Response) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Current password is required and new password must be at least 6 characters.' });
    return;
  }

  const { currentPassword, newPassword } = parsed.data;
  const user = await prisma.user.findUnique({ where: { id: req.user!.userId } });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    res.status(400).json({ error: 'Current password is incorrect' });
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash },
  });

  res.json({ message: 'Password updated successfully' });
});

export default router;
