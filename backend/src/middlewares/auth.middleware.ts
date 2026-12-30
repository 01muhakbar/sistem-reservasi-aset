import { PrismaClient } from '@prisma/client';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config/env';

const prisma = new PrismaClient();

export const requireAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];
    if (!token || token === 'null') {
      res.status(401).json({ error: 'Akses ditolak. Sesi tidak ditemukan.' });
      return;
    }

    const decoded = jwt.verify(token, JWT_SECRET) as { id: string; role: string };
    const user = await prisma.users.findUnique({
      where: { id: decoded.id },
      select: { id: true, role: true, is_active: true },
    });

    if (!user || !user.is_active) {
      res.status(403).json({ error: 'Akun tidak aktif atau tidak ditemukan.' });
      return;
    }

    (req as any).user = { id: user.id, role: user.role };
    next();
  } catch (err) {
    res.status(401).json({ error: 'Sesi tidak valid atau telah kedaluwarsa.' });
  }
};

export const optionalAuth = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  try {
    const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];
    if (token && token !== 'null') {
      const decoded = jwt.verify(token, JWT_SECRET) as { id: string; role: string };
      const user = await prisma.users.findUnique({
        where: { id: decoded.id },
        select: { id: true, role: true, is_active: true },
      });
      if (user && user.is_active) {
        (req as any).user = { id: user.id, role: user.role };
      }
    }
  } catch {
    // Public access remains allowed even when cookie token is absent/expired
  }
  next();
};

export const requireRole = (roles: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as any).user;
    if (!user || !roles.includes(user.role)) {
      res.status(403).json({ error: 'Akses terlarang. Anda tidak memiliki izin untuk tindakan ini.' });
      return;
    }
    next();
  };
};
