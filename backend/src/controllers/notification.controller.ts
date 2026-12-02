import { Request, Response } from 'express';
import { PrismaClient, RoleTarget } from '@prisma/client';
import { addSSEClient } from '../services/notification.service';

const prisma = new PrismaClient();

const mapRoleTarget = (role: string): RoleTarget | null => {
  if (role === 'kasubdit') return 'KASUBDIT';
  if (role === 'pengelola') return 'PENGELOLA';
  if (role === 'it_admin') return 'IT_ADMIN';
  if (role === 'auditor') return 'AUDITOR';
  if (['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial'].includes(role)) return 'PENGGUNA';
  return null;
};

function buildNotificationScopeWhere(user: { id: string; role: string }) {
  const roleTarget = mapRoleTarget(user.role);
  // PENGGUNA never reads shared role_target rows — strictly isolated to their own user_id
  if (!roleTarget || roleTarget === 'PENGGUNA') {
    return { user_id: user.id };
  }
  return {
    OR: [
      { user_id: user.id },
      { AND: [{ role_target: roleTarget }, { user_id: null }] },
    ],
  };
}

// GET /api/notifications/stream
export const streamNotifications = (req: Request, res: Response) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });

  const user = (req as any).user;
  if (!user) {
    res.end();
    return;
  }

  addSSEClient(user.id, res);

  const roleTarget = mapRoleTarget(user.role);
  // Subscribe staff roles to their role channel (PENGGUNA stays strictly per-user)
  if (roleTarget && roleTarget !== 'PENGGUNA') {
    addSSEClient(roleTarget, res);
  }

  res.write('data: {"connected": true}\n\n');
};

// GET /api/notifications/unread-count
export const getUnreadCount = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = (req as any).user;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const count = await prisma.notifications.count({
      where: {
        is_read: false,
        ...buildNotificationScopeWhere(user),
      },
    });

    res.status(200).json({ data: { count } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /api/notifications
export const getNotifications = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = (req as any).user;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const notifications = await prisma.notifications.findMany({
      where: buildNotificationScopeWhere(user),
      orderBy: { created_at: 'desc' },
      take: 30,
    });

    res.status(200).json({ data: notifications });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PATCH /api/notifications/:id/read
export const markAsRead = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = (req as any).user;
    const id = String(req.params.id);

    const target = await prisma.notifications.findFirst({
      where: { id, ...buildNotificationScopeWhere(user) },
    });
    if (!target) {
      res.status(404).json({ error: 'Notifikasi tidak ditemukan.' });
      return;
    }

    const notification = await prisma.notifications.update({
      where: { id },
      data: { is_read: true },
    });
    res.status(200).json({ data: notification });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PATCH /api/notifications/read-all
export const markAllAsRead = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = (req as any).user;
    await prisma.notifications.updateMany({
      where: {
        is_read: false,
        ...buildNotificationScopeWhere(user),
      },
      data: { is_read: true },
    });
    res.status(200).json({ message: 'Semua notifikasi ditandai dibaca.' });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// DELETE /api/notifications/clear-read
export const clearReadNotifications = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = (req as any).user;
    const result = await prisma.notifications.deleteMany({
      where: {
        is_read: true,
        ...buildNotificationScopeWhere(user),
      },
    });
    res.status(200).json({ message: `${result.count} notifikasi yang sudah dibaca dibersihkan.`, count: result.count });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// DELETE /api/notifications/:id
export const deleteNotification = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = (req as any).user;
    const id = String(req.params.id);

    const target = await prisma.notifications.findFirst({
      where: { id, ...buildNotificationScopeWhere(user) },
    });
    if (!target) {
      res.status(404).json({ error: 'Notifikasi tidak ditemukan.' });
      return;
    }

    await prisma.notifications.delete({ where: { id } });
    res.status(200).json({ message: 'Notifikasi berhasil dihapus.' });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};
