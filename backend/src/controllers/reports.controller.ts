import { PrismaClient } from '@prisma/client';
import { Request, Response } from 'express';

const prisma = new PrismaClient();

// GET /api/reports/audit-logs
export const getAuditLogs = async (req: Request, res: Response): Promise<void> => {
  try {
    const action = req.query.action ? String(req.query.action) : undefined;
    const targetEntity = req.query.target_entity ? String(req.query.target_entity) : undefined;
    const limit = Math.min(Number(req.query.limit || 50), 100);

    const logs = await prisma.auditLog.findMany({
      where: {
        ...(action ? { action } : {}),
        ...(targetEntity ? { target_entity: targetEntity } : {}),
      },
      include: {
        actor: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
      orderBy: { created_at: 'desc' },
      take: Number.isFinite(limit) && limit > 0 ? limit : 50,
    });

    res.status(200).json({ data: logs });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat audit log.' });
  }
};

// GET /api/reports/overview (Read-Only Executive Summary for Auditor / Kasubdit / IT Admin)
export const getExecutiveOverview = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [
      bookingsByStatus,
      schedulesByStatus,
      usersByRole,
      pendingKycCount,
      venues,
      recentBookings,
    ] = await Promise.all([
      prisma.bookings.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.schedules.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.users.groupBy({ by: ['role'], _count: { _all: true } }),
      prisma.users.count({ where: { kyc_status: 'PENDING' } }),
      prisma.venues.findMany({ select: { id: true, name: true, capacity: true, status: true } }),
      prisma.bookings.findMany({
        take: 15,
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          booking_code: true,
          nomor_surat: true,
          event_name: true,
          status: true,
          event_start_date: true,
          event_end_date: true,
          created_at: true,
          user: { select: { name: true, role: true, department_or_faculty: true } },
        },
      }),
    ]);

    res.status(200).json({
      data: {
        bookingsByStatus,
        schedulesByStatus,
        usersByRole,
        pendingKycCount,
        venues,
        recentBookings,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat ringkasan eksekutif.' });
  }
};
