import { PrismaClient } from '@prisma/client';
import { Request, Response } from 'express';

const prisma = new PrismaClient();

// GET /api/reports/audit-logs
export const getAuditLogs = async (req: Request, res: Response): Promise<void> => {
  try {
    const action = req.query.action ? String(req.query.action).trim() : undefined;
    const targetEntity = req.query.target_entity ? String(req.query.target_entity).trim() : undefined;
    const search = req.query.search ? String(req.query.search).trim() : undefined;
    const limit = Math.min(Number(req.query.limit || 50), 100);

    const whereClause: any = {};
    if (action) whereClause.action = action;
    if (targetEntity) whereClause.target_entity = targetEntity;
    if (search) {
      whereClause.OR = [
        { action: { contains: search } },
        { target_entity: { contains: search } },
        { target_id: { contains: search } },
        { ip_address: { contains: search } },
        { actor: { name: { contains: search } } },
        { actor: { email: { contains: search } } },
      ];
    }

    const logs = await prisma.auditLog.findMany({
      where: whereClause,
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
      quickBlockCount,
      flaggedUsersCount,
      venues,
      confirmedVenueSchedules,
      completedBapSchedules,
      recentBookings,
    ] = await Promise.all([
      prisma.bookings.groupBy({
        by: ['status'],
        where: { status: { not: 'draft' } },
        _count: { _all: true },
      }),
      prisma.schedules.groupBy({
        by: ['status'],
        where: { booking: { status: { not: 'draft' } } },
        _count: { _all: true },
      }),
      prisma.users.groupBy({ by: ['role'], _count: { _all: true } }),
      prisma.users.count({ where: { kyc_status: 'PENDING' } }),
      prisma.bookings.count({
        where: {
          status: 'approved',
          booking_code: { startsWith: 'VIP-' },
        },
      }),
      prisma.users.count({
        where: { reputation_flag: { in: ['warning', 'blacklisted'] } },
      }),
      prisma.venues.findMany({
        select: { id: true, name: true, capacity: true, status: true },
        orderBy: { name: 'asc' },
      }),
      prisma.schedules.findMany({
        where: { status: 'confirmed', booking: { status: 'approved' } },
        select: {
          venue_id: true,
          bap_status: true,
          usage_type: true,
          booking: { select: { booking_code: true } },
        },
      }),
      prisma.schedules.findMany({
        where: { bap_status: 'COMPLETED' },
        select: { bap_checklist: true },
      }),
      prisma.bookings.findMany({
        where: { status: { not: 'draft' } },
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
          schedules: {
            select: {
              venue: { select: { name: true } },
              usage_type: true,
              start_time: true,
            },
            orderBy: { start_time: 'asc' },
          },
        },
      }),
    ]);

    const venueStatsMap = new Map<
      string,
      { confirmedSlots: number; quickBlockSlots: number; completedBap: number }
    >();
    for (const v of venues) {
      venueStatsMap.set(v.id, { confirmedSlots: 0, quickBlockSlots: 0, completedBap: 0 });
    }
    for (const s of confirmedVenueSchedules) {
      const stat = venueStatsMap.get(s.venue_id);
      if (!stat) continue;
      if (s.booking?.booking_code?.startsWith('VIP-')) {
        stat.quickBlockSlots += 1;
      } else {
        stat.confirmedSlots += 1;
        if (s.bap_status === 'COMPLETED') {
          stat.completedBap += 1;
        }
      }
    }

    const venueUtilization = venues.map((v) => ({
      ...v,
      ...(venueStatsMap.get(v.id) || { confirmedSlots: 0, quickBlockSlots: 0, completedBap: 0 }),
    }));

    let bapCleanCount = 0;
    let bapMinorDamageCount = 0;
    let bapHeavyDamageCount = 0;
    for (const row of completedBapSchedules) {
      const checklist: any = row.bap_checklist || {};
      if (checklist.status_kerusakan === 'RUSAK BERAT') bapHeavyDamageCount += 1;
      else if (checklist.status_kerusakan === 'RUSAK RINGAN') bapMinorDamageCount += 1;
      else bapCleanCount += 1;
    }

    res.status(200).json({
      data: {
        bookingsByStatus,
        schedulesByStatus,
        usersByRole,
        pendingKycCount,
        quickBlockCount,
        flaggedUsersCount,
        venues,
        venueUtilization,
        bapSummary: {
          completedTotal: completedBapSchedules.length,
          clean: bapCleanCount,
          minorDamage: bapMinorDamageCount,
          heavyDamage: bapHeavyDamageCount,
        },
        recentBookings,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat ringkasan eksekutif.' });
  }
};
