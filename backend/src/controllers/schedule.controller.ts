import { Prisma, PrismaClient, UsageType, VendorCategory } from '@prisma/client';
import { Request, Response } from 'express';
import { recordAuditLog } from '../services/audit.service';
import { createNotification } from '../services/notification.service';
import {
  computeDaysUntilWitaDate,
  computeLeadMonthsWita,
  computeVendorSchedulesAndBuffers,
  enumerateDateStrings,
  extractWitaDateStr,
  extractWitaTimeStr,
  getCurrentWitaTimeStr,
  getTodayWitaDateStr,
  isValidDateStr,
  isValidTimeStr,
  toWitaDate,
  validateGladiTimeWindow,
} from '../utils/scheduleTime';

const prisma = new PrismaClient();
const VALID_VENDOR_CATEGORIES = new Set<string>(Object.values(VendorCategory));

export const QUICK_BLOCK_CATEGORIES = {
  VIP_EVENT: 'Agenda Resmi / VVIP',
  MAINTENANCE: 'Pemeliharaan / Renovasi',
  SECURITY: 'Sterilisasi / Keamanan',
  HOLIDAY: 'Hari Libur / Tutup Operasional',
} as const;

type QuickBlockCategory = keyof typeof QUICK_BLOCK_CATEGORIES;

function parseQuickBlockDescription(description?: string | null): { category: QuickBlockCategory; notes: string } {
  if (!description) {
    return { category: 'VIP_EVENT', notes: '' };
  }
  const match = description.match(/^\[KATEGORI:(VIP_EVENT|MAINTENANCE|SECURITY|HOLIDAY)\]\s*(.*)$/s);
  if (match) {
    return {
      category: match[1] as QuickBlockCategory,
      notes: match[2].trim(),
    };
  }
  if (description === 'Reservasi VIP Institusi (Quick Block)') {
    return { category: 'VIP_EVENT', notes: '' };
  }
  return { category: 'VIP_EVENT', notes: description };
}

function formatQuickBlockDescription(category: QuickBlockCategory, notes?: string): string {
  const cleanNotes = (notes || '').trim();
  return cleanNotes ? `[KATEGORI:${category}] ${cleanNotes}` : `[KATEGORI:${category}]`;
}

interface QuickBlockConflictItem {
  id: string;
  booking_code: string;
  event_name: string;
  status: string;
  user_id: string;
  requester_name: string;
  requester_department: string | null;
  venue_names: string[];
  is_quick_block: boolean;
}

async function resolveQuickBlockVenues(rawVenueIds: unknown): Promise<{ id: string; name: string }[]> {
  if (rawVenueIds === 'ALL' || (Array.isArray(rawVenueIds) && rawVenueIds.includes('ALL'))) {
    return prisma.venues.findMany({
      where: { status: 'active' },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }
  const ids = Array.isArray(rawVenueIds)
    ? rawVenueIds.map(String).filter(Boolean)
    : rawVenueIds
      ? [String(rawVenueIds)]
      : [];
  if (ids.length === 0) return [];
  return prisma.venues.findMany({
    where: { id: { in: ids }, status: 'active' },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
}

async function findScheduleConflicts(
  tx: Prisma.TransactionClient | PrismaClient,
  params: {
    venueIds: string[];
    dayRanges: { start: Date; end: Date }[];
    timeMode?: 'fullday' | 'custom';
    setupBufferMinutes: number;
    teardownBufferMinutes: number;
    excludeBookingId?: string;
  }
): Promise<QuickBlockConflictItem[]> {
  const conflictIds = new Set<string>();
  const venueByBooking = new Map<string, Set<string>>();
  const isFullday = params.timeMode !== 'custom';

  for (const venueId of params.venueIds) {
    for (let idx = 0; idx < params.dayRanges.length; idx++) {
      const range = params.dayRanges[idx];
      const daySetup = isFullday ? (idx === 0 ? params.setupBufferMinutes : 0) : params.setupBufferMinutes;
      const dayTeardown = isFullday
        ? idx === params.dayRanges.length - 1
          ? params.teardownBufferMinutes
          : 0
        : params.teardownBufferMinutes;

      const reqStartWithBuf = new Date(range.start.getTime() - daySetup * 60000);
      const reqEndWithBuf = new Date(range.end.getTime() + dayTeardown * 60000);

      const rows = params.excludeBookingId
        ? await tx.$queryRaw<Array<{ booking_id: string; venue_name: string }>>`
            SELECT DISTINCT s.booking_id, v.name AS venue_name
            FROM Schedules s
            INNER JOIN Venues v ON v.id = s.venue_id
            WHERE s.venue_id = ${venueId}
              AND s.booking_id <> ${params.excludeBookingId}
              AND s.status IN ('locked', 'confirmed', 'locked_temporary')
              AND (DATE_SUB(s.start_time, INTERVAL s.setup_buffer_minutes MINUTE) < ${reqEndWithBuf})
              AND (DATE_ADD(s.end_time, INTERVAL s.teardown_buffer_minutes MINUTE) > ${reqStartWithBuf})
          `
        : await tx.$queryRaw<Array<{ booking_id: string; venue_name: string }>>`
            SELECT DISTINCT s.booking_id, v.name AS venue_name
            FROM Schedules s
            INNER JOIN Venues v ON v.id = s.venue_id
            WHERE s.venue_id = ${venueId}
              AND s.status IN ('locked', 'confirmed', 'locked_temporary')
              AND (DATE_SUB(s.start_time, INTERVAL s.setup_buffer_minutes MINUTE) < ${reqEndWithBuf})
              AND (DATE_ADD(s.end_time, INTERVAL s.teardown_buffer_minutes MINUTE) > ${reqStartWithBuf})
          `;

      for (const row of rows) {
        conflictIds.add(row.booking_id);
        if (!venueByBooking.has(row.booking_id)) {
          venueByBooking.set(row.booking_id, new Set());
        }
        venueByBooking.get(row.booking_id)!.add(row.venue_name);
      }
    }
  }

  if (conflictIds.size === 0) return [];

  const bookings = await tx.bookings.findMany({
    where: { id: { in: Array.from(conflictIds) } },
    select: {
      id: true,
      booking_code: true,
      event_name: true,
      status: true,
      user_id: true,
      user: { select: { name: true, department_or_faculty: true } },
    },
  });

  return bookings.map((b) => ({
    id: b.id,
    booking_code: b.booking_code,
    event_name: b.event_name,
    status: b.status,
    user_id: b.user_id,
    requester_name: b.user?.name || 'Pengguna',
    requester_department: b.user?.department_or_faculty || null,
    venue_names: Array.from(venueByBooking.get(b.id) || []),
    is_quick_block: b.booking_code.startsWith('VIP-'),
  }));
}

// Get active venues list
export const getActiveVenues = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const venues = await prisma.venues.findMany({
      where: { status: 'active' },
      select: { id: true, name: true, capacity: true, status: true },
      orderBy: { name: 'asc' },
    });
    res.status(200).json({ data: venues });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal mengambil daftar fasilitas.' });
  }
};

// Get availability for the calendar
export const getSchedules = async (req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const { venue_id, start_date, end_date } = req.query;
    const now = new Date();

    const whereClause: any = {
      OR: [
        { status: { in: ['locked', 'confirmed'] } },
        {
          status: 'locked_temporary',
          OR: [{ expires_at: null }, { expires_at: { gt: now } }],
        },
      ],
      booking: {
        status: { notIn: ['rejected', 'revoked', 'canceled'] },
      },
    };

    if (venue_id && venue_id !== 'ALL') {
      whereClause.venue_id = String(venue_id);
    }
    
    if (start_date && end_date) {
      whereClause.start_time = { gte: new Date(String(start_date)) };
      whereClause.end_time = { lte: new Date(String(end_date)) };
    }

    const schedules = await prisma.schedules.findMany({
      where: whereClause,
      select: {
        id: true,
        booking_id: true,
        venue_id: true,
        usage_type: true,
        start_time: true,
        end_time: true,
        setup_buffer_minutes: true,
        teardown_buffer_minutes: true,
        status: true,
        venue: { select: { id: true, name: true } },
        booking: {
          select: {
            booking_code: true,
            event_name: true,
            event_description: true,
            actual_event_start: true,
            actual_event_end: true,
            status: true,
          },
        },
      },
      orderBy: { start_time: 'asc' },
    });

    const sanitizedSchedules = schedules.map((s) => {
      const isInstitution = Boolean(s.booking?.booking_code?.startsWith('VIP-'));
      const isDraftLock = s.status === 'locked_temporary' || s.booking?.status === 'draft';
      const parsedQuickBlock = isInstitution
        ? parseQuickBlockDescription(s.booking?.event_description)
        : null;

      return {
        id: s.id,
        booking_id: s.booking_id,
        venue_id: s.venue_id,
        usage_type: s.usage_type,
        start_time: s.start_time,
        end_time: s.end_time,
        setup_buffer_minutes: s.setup_buffer_minutes,
        teardown_buffer_minutes: s.teardown_buffer_minutes,
        status: s.status,
        venue: s.venue,
        booking: s.booking
          ? {
              event_name: isDraftLock ? 'Sedang Diproses (Kunci Sementara)' : s.booking.event_name,
              status: s.booking.status,
              actual_event_start: isDraftLock ? null : s.booking.actual_event_start,
              actual_event_end: isDraftLock ? null : s.booking.actual_event_end,
              is_institution: isInstitution,
              quick_block_category: parsedQuickBlock ? parsedQuickBlock.category : null,
              quick_block_category_label: parsedQuickBlock
                ? QUICK_BLOCK_CATEGORIES[parsedQuickBlock.category]
                : null,
            }
          : null,
      };
    });

    res.status(200).json({
      message: 'Berhasil mengambil data jadwal.',
      data: sanitizedSchedules,
    });
  } catch (error: any) {
    res.status(500).json({
      error: error.message || 'Terjadi kesalahan saat mengambil jadwal.'
    });
  }
};

export const lockSchedule = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      main_event_venue_id,
      main_event_start,
      main_event_end,
      main_event_start_date,
      main_event_end_date,
      rehearsal_venue_id,
      rehearsal_start,
      rehearsal_end,
      rehearsal_date,
      rehearsal_start_time,
      rehearsal_end_time,
      actual_event_start,
      actual_event_end,
      vendors,
      previous_booking_id,
      whatsapp_number,
      is_sop_agreed
    } = req.body;

    const event_name = typeof req.body?.event_name === 'string' ? req.body.event_name.trim() : '';
    const rawDescription = typeof req.body?.event_description === 'string' ? req.body.event_description.trim() : '';
    const event_description = rawDescription ? rawDescription.slice(0, 1000) : null;
    const authUser = (req as any).user;
    const user_id = authUser?.id;

    if (!user_id || !event_name || (!main_event_start && !main_event_start_date)) {
      res.status(400).json({ error: 'Nama acara dan tanggal Hari H wajib diisi.' });
      return;
    }

    if (event_name.length > 200) {
      res.status(400).json({ error: 'Nama acara maksimal 200 karakter.' });
      return;
    }

    if (!main_event_venue_id) {
      res.status(400).json({ error: 'Fasilitas acara wajib dipilih.' });
      return;
    }

    const activeVenue = await prisma.venues.findUnique({
      where: { id: String(main_event_venue_id) },
      select: { id: true, status: true, name: true },
    });
    if (!activeVenue) {
      res.status(404).json({ error: 'Fasilitas yang dipilih tidak ditemukan.' });
      return;
    }
    if (activeVenue.status !== 'active') {
      res.status(400).json({ error: `Fasilitas "${activeVenue.name}" sedang dalam status pemeliharaan dan tidak dapat dipesan.` });
      return;
    }

    if (!is_sop_agreed) {
      res.status(400).json({ error: 'Sistem mendeteksi Anda belum menyetujui SOP dan Tata Tertib.' });
      return;
    }

    const cleanWhatsapp = typeof whatsapp_number === 'string' ? whatsapp_number.replace(/\D/g, '') : '';
    if (cleanWhatsapp.length < 9 || cleanWhatsapp.length > 15) {
      res.status(400).json({ error: 'Nomor WhatsApp aktif panitia wajib diisi (9–15 digit angka).' });
      return;
    }

    const mainStartDateStr = extractWitaDateStr(main_event_start_date || main_event_start);
    const mainEndDateStr = extractWitaDateStr(main_event_end_date || main_event_end || main_event_start_date || main_event_start);

    if (!mainStartDateStr || !mainEndDateStr) {
      res.status(400).json({ error: 'Format tanggal Hari H tidak valid.' });
      return;
    }

    if (mainEndDateStr < mainStartDateStr) {
      res.status(400).json({ error: 'Tanggal selesai Hari H tidak boleh lebih awal dari tanggal mulai.' });
      return;
    }

    if (mainStartDateStr < getTodayWitaDateStr()) {
      res.status(400).json({ error: 'Tanggal Hari H tidak boleh di masa lalu.' });
      return;
    }

    const daysUntilMainEvent = computeDaysUntilWitaDate(mainStartDateStr);
    const isPendingVendorRequested = Boolean(req.body.pending_vendor_submission);
    if (isPendingVendorRequested && daysUntilMainEvent <= 3) {
      res.status(400).json({
        error: 'Hari H sudah kurang dari atau sama dengan 3 hari (H-3). Detail vendor eksternal wajib diisi sekarang.',
      });
      return;
    }

    const mainDateStrings = enumerateDateStrings(mainStartDateStr, mainEndDateStr);
    if (mainDateStrings.length === 0 || mainDateStrings.length > 30) {
      res.status(400).json({ error: 'Durasi pengajuan maksimal 30 hari per transaksi.' });
      return;
    }

    const actualStartStr = isValidTimeStr(String(actual_event_start || '').trim())
      ? String(actual_event_start).trim()
      : '08:00';
    const actualEndStr = isValidTimeStr(String(actual_event_end || '').trim())
      ? String(actual_event_end).trim()
      : '17:00';
    if (actualEndStr <= actualStartStr) {
      res.status(400).json({ error: 'Waktu selesai acara harus lebih besar dari waktu mulai acara.' });
      return;
    }

    // Tahap 2: Role-Based Lead Time Validation (based on WITA calendar month)
    const monthsAhead = computeLeadMonthsWita(mainStartDateStr);
    if (authUser.role === 'kasubdit') {
      if (monthsAhead > 12) {
        res.status(403).json({ error: 'Batas maksimal pemesanan institusi adalah 12 bulan ke depan.' });
        return;
      }
    } else if (['fakultas', 'internal_institusi', 'umum_komersial'].includes(authUser.role)) {
      if (monthsAhead > 6) {
        res.status(403).json({ error: 'Batas maksimal pemesanan untuk kategori Anda adalah 6 bulan ke depan.' });
        return;
      }
    } else if (monthsAhead > 3) {
      res.status(403).json({ error: 'Batas maksimal pemesanan mahasiswa adalah 3 bulan ke depan.' });
      return;
    }

    const sanitizedVendors =
      !isPendingVendorRequested && Array.isArray(vendors)
        ? vendors.map((v: any) => ({
            category: typeof v?.category === 'string' ? v.category.trim().toUpperCase() : '',
            name: typeof v?.name === 'string' ? v.name.trim() : '',
            pic_name: typeof v?.pic_name === 'string' ? v.pic_name.trim() : '',
            pic_phone: typeof v?.pic_phone === 'string' ? v.pic_phone.trim() : '',
          }))
        : [];

    if (sanitizedVendors.length > 30) {
      res.status(400).json({ error: 'Maksimal 30 baris vendor eksternal per pengajuan.' });
      return;
    }
    for (const v of sanitizedVendors) {
      if (!v.category || !v.name || !v.pic_name || !v.pic_phone) {
        res.status(400).json({ error: 'Lengkapi seluruh data vendor eksternal (kategori, nama perusahaan, PIC, dan no. HP).' });
        return;
      }
      if (!VALID_VENDOR_CATEGORIES.has(v.category)) {
        res.status(400).json({ error: `Kategori vendor "${v.category}" tidak valid.` });
        return;
      }
      if (v.name.length > 120 || v.pic_name.length > 120) {
        res.status(400).json({ error: 'Nama perusahaan dan nama PIC vendor maksimal 120 karakter.' });
        return;
      }
      const phoneDigits = v.pic_phone.replace(/\D/g, '');
      if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        res.status(400).json({ error: `Nomor HP/WA PIC vendor "${v.pic_phone}" tidak valid (8–15 digit angka).` });
        return;
      }
    }

    // Tahap 2: Automated Buffer Time Logic using explicit WITA (+08:00)
    const mainEventAbsoluteStart = toWitaDate(mainStartDateStr, '00:01');
    const mainEventAbsoluteEnd = toWitaDate(mainEndDateStr, '23:59');
    const actualEventStartObj = toWitaDate(mainStartDateStr, actualStartStr);
    const actualEventEndObj = toWitaDate(mainEndDateStr, actualEndStr);

    let gladiStartObj: Date | null = null;
    let gladiEndObj: Date | null = null;
    let rehearsalVenueId: string | null = rehearsal_venue_id || main_event_venue_id;

    const hasRehearsal = Boolean((rehearsal_date && rehearsal_start_time && rehearsal_end_time) || (rehearsal_start && rehearsal_end));
    if (hasRehearsal) {
      const rDateStr = extractWitaDateStr(rehearsal_date || rehearsal_start);
      const rStartTime = extractWitaTimeStr(rehearsal_start_time || rehearsal_start, '13:00');
      const rEndTime = extractWitaTimeStr(rehearsal_end_time || rehearsal_end, '15:00');

      if (!rDateStr) {
        res.status(400).json({ error: 'Format tanggal Gladi Resik tidak valid.' });
        return;
      }
      const todayWita = getTodayWitaDateStr();
      if (rDateStr < todayWita) {
        res.status(400).json({ error: 'Tanggal Gladi Resik tidak boleh di masa lalu.' });
        return;
      }
      const gladiTimeErr = validateGladiTimeWindow(rStartTime, rEndTime);
      if (gladiTimeErr) {
        res.status(400).json({ error: gladiTimeErr });
        return;
      }
      if (rDateStr === todayWita && rStartTime <= getCurrentWitaTimeStr()) {
        res.status(400).json({ error: 'Jam mulai Gladi Resik untuk hari ini sudah terlewat (waktu WITA).' });
        return;
      }

      gladiStartObj = toWitaDate(rDateStr, rStartTime);
      gladiEndObj = toWitaDate(rDateStr, rEndTime);

      if (rDateStr >= mainStartDateStr || gladiEndObj > mainEventAbsoluteStart) {
        res.status(400).json({ error: 'Tanggal Gladi Resik harus sebelum Hari H (minimal H-1 sebelum 00:01 Hari H).' });
        return;
      }
    } else {
      rehearsalVenueId = null;
    }

    const {
      vendorSchedules,
      finalGladiSetupBuffer,
      finalGladiTeardownBuffer,
      finalMainTeardownBuffer,
    } = computeVendorSchedulesAndBuffers({
      vendors: sanitizedVendors,
      gladiStartObj,
      loadingReferenceStartObj: gladiStartObj || actualEventStartObj,
      actualEventEndObj,
      teardownReferenceEndObj: mainEventAbsoluteEnd,
    });

    const gladiAbsoluteStart = gladiStartObj
      ? new Date(gladiStartObj.getTime() - finalGladiSetupBuffer * 60000)
      : null;
    const gladiAbsoluteEnd = gladiEndObj
      ? new Date(gladiEndObj.getTime() + finalGladiTeardownBuffer * 60000)
      : null;
    const mainEventAbsoluteEndWithBuffer = new Date(mainEventAbsoluteEnd.getTime() + finalMainTeardownBuffer * 60000);

    // Generate Unified Booking ID
    const dateStr = new Date().toISOString().replace(/[-:]/g, '').substring(0, 6);
    const randomSuffix = Math.random().toString(36).substring(2, 7).toUpperCase();
    const booking_code = `BRG-${dateStr}-${randomSuffix}`;

    const result = await prisma.$transaction(async (tx) => {
      // Bebaskan jadwal draft lama jika pengguna mencoba ulang
      if (previous_booking_id) {
        await tx.bookings.deleteMany({
          where: {
            id: String(previous_booking_id),
            user_id,
            status: 'draft',
          },
        });
      }

      const now = new Date();

      // Cek ketersediaan Hari H (kecualikan kunci sementara yang sudah kedaluwarsa)
      const mainEventConflict = await tx.$queryRaw`
        SELECT COUNT(*) as count
        FROM Schedules
        WHERE venue_id = ${main_event_venue_id}
          AND (
            status IN ('locked', 'confirmed')
            OR (status = 'locked_temporary' AND (expires_at IS NULL OR expires_at > ${now}))
          )
          AND (DATE_SUB(start_time, INTERVAL setup_buffer_minutes MINUTE) < ${mainEventAbsoluteEndWithBuffer})
          AND (DATE_ADD(end_time, INTERVAL teardown_buffer_minutes MINUTE) > ${mainEventAbsoluteStart})
      `;

      if (Number((mainEventConflict as any)[0].count) > 0) {
        throw new Error('Jadwal Hari H tidak tersedia atau berbenturan dengan acara/logistik lain.');
      }

      // Cek ketersediaan Gladi Resik
      if (gladiStartObj && gladiEndObj && gladiAbsoluteStart && gladiAbsoluteEnd && rehearsalVenueId) {
        const rehearsalConflict = await tx.$queryRaw`
          SELECT COUNT(*) as count
          FROM Schedules
          WHERE venue_id = ${rehearsalVenueId}
            AND (
              status IN ('locked', 'confirmed')
              OR (status = 'locked_temporary' AND (expires_at IS NULL OR expires_at > ${now}))
            )
            AND (DATE_SUB(start_time, INTERVAL setup_buffer_minutes MINUTE) < ${gladiAbsoluteEnd})
            AND (DATE_ADD(end_time, INTERVAL teardown_buffer_minutes MINUTE) > ${gladiAbsoluteStart})
        `;

        if (Number((rehearsalConflict as any)[0].count) > 0) {
          throw new Error('Jadwal Gladi Resik tidak tersedia atau berbenturan dengan waktu logistik acara lain.');
        }
      }

      // Buat Draft Booking
      const booking = await tx.bookings.create({
        data: {
          booking_code,
          user_id,
          event_name,
          event_description,
          whatsapp_number: cleanWhatsapp,
          actual_event_start: actualStartStr,
          actual_event_end: actualEndStr,
          event_start_date: mainEventAbsoluteStart,
          event_end_date: mainEventAbsoluteEnd,
          status: 'draft',
          external_logistics_status: isPendingVendorRequested
            ? 'pending'
            : sanitizedVendors.length > 0
              ? 'submitted'
              : 'not_required',
          is_sop_agreed: true,
          sop_agreed_at: new Date(),
        },
      });

      // TTL (Time-to-Live) 15 menit
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

      const schedulesData: any[] = mainDateStrings.map((dStr, idx) => ({
        booking_id: booking.id,
        venue_id: main_event_venue_id,
        usage_type: UsageType.main_event_fullday,
        start_time: toWitaDate(dStr, '00:01'),
        end_time: toWitaDate(dStr, '23:59'),
        setup_buffer_minutes: 0,
        teardown_buffer_minutes: idx === mainDateStrings.length - 1 ? finalMainTeardownBuffer : 0,
        status: 'locked_temporary',
        expires_at: expiresAt,
      }));

      if (gladiStartObj && gladiEndObj && rehearsalVenueId) {
        schedulesData.push({
          booking_id: booking.id,
          venue_id: rehearsalVenueId,
          usage_type: UsageType.gladi_timeslot,
          start_time: gladiStartObj,
          end_time: gladiEndObj,
          setup_buffer_minutes: finalGladiSetupBuffer,
          teardown_buffer_minutes: finalGladiTeardownBuffer,
          status: 'locked_temporary',
          expires_at: expiresAt,
        });
      }

      await tx.schedules.createMany({ data: schedulesData });

      if (vendorSchedules.length > 0) {
        await tx.bookingVendors.createMany({
          data: vendorSchedules.map((v) => ({
            booking_id: booking.id,
            ...v,
          })),
        });
      }

      return { booking, vendorSchedules };
    });

    res.status(200).json({
      message: 'Jadwal tersedia dan berhasil dikunci sementara.',
      data: result,
    });
  } catch (error: any) {
    res.status(409).json({
      error: error.message || 'Terjadi kesalahan saat mengunci jadwal.',
    });
  }
};

interface ValidatedQuickBlockPayload {
  eventName: string;
  category: QuickBlockCategory;
  notes: string;
  nomorSurat: string | null;
  startDateStr: string;
  endDateStr: string;
  timeMode: 'fullday' | 'custom';
  startTimeStr: string;
  endTimeStr: string;
  setupBufferMinutes: number;
  teardownBufferMinutes: number;
  venues: { id: string; name: string }[];
  dayRanges: { dateStr: string; start: Date; end: Date }[];
  overrideConflicts: boolean;
  overrideReason: string;
}

async function parseAndValidateQuickBlockInput(
  body: any,
  options: { allowPastStart?: boolean; excludeBookingId?: string } = {}
): Promise<{ error?: string; status?: number; payload?: ValidatedQuickBlockPayload }> {
  const eventName = typeof body.event_name === 'string' ? body.event_name.trim() : '';
  const startDateStr = typeof body.start_date === 'string' ? body.start_date.trim() : '';
  const endDateStr = typeof body.end_date === 'string' ? body.end_date.trim() : '';
  const rawCategory = typeof body.category === 'string' ? body.category.trim().toUpperCase() : 'VIP_EVENT';
  const category: QuickBlockCategory = (rawCategory in QUICK_BLOCK_CATEGORIES ? rawCategory : 'VIP_EVENT') as QuickBlockCategory;
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const nomorSuratRaw = typeof body.nomor_surat === 'string' ? body.nomor_surat.trim() : '';
  const nomorSurat = nomorSuratRaw ? nomorSuratRaw : null;

  const timeMode: 'fullday' | 'custom' = body.time_mode === 'custom' ? 'custom' : 'fullday';
  const startTimeStr = timeMode === 'custom' ? String(body.custom_start_time || '').trim() : '00:01';
  const endTimeStr = timeMode === 'custom' ? String(body.custom_end_time || '').trim() : '23:59';

  const setupBufferMinutes = Math.max(0, Math.min(1440, Number(body.setup_buffer_minutes || 0) || 0));
  const teardownBufferMinutes = Math.max(0, Math.min(1440, Number(body.teardown_buffer_minutes || 0) || 0));

  const overrideConflicts = Boolean(body.override_conflicts);
  const overrideReason = typeof body.override_reason === 'string' ? body.override_reason.trim() : '';

  if (!eventName || !startDateStr || !endDateStr) {
    return { status: 400, error: 'Nama kegiatan dan rentang tanggal wajib diisi.' };
  }
  if (!isValidDateStr(startDateStr) || !isValidDateStr(endDateStr)) {
    return { status: 400, error: 'Format tanggal tidak valid (gunakan YYYY-MM-DD).' };
  }
  if (endDateStr < startDateStr) {
    return { status: 400, error: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' };
  }
  if (!options.allowPastStart && startDateStr < getTodayWitaDateStr()) {
    return { status: 400, error: 'Tidak dapat mengunci tanggal yang sudah terlewat.' };
  }

  const dateStrings = enumerateDateStrings(startDateStr, endDateStr);
  if (dateStrings.length === 0 || dateStrings.length > 60) {
    return { status: 400, error: 'Rentang penguncian institusi maksimal 60 hari per transaksi.' };
  }

  if (timeMode === 'custom') {
    if (!isValidTimeStr(startTimeStr) || !isValidTimeStr(endTimeStr)) {
      return { status: 400, error: 'Format jam khusus tidak valid (gunakan HH:mm).' };
    }
    if (endTimeStr <= startTimeStr) {
      return { status: 400, error: 'Jam selesai harus lebih besar dari jam mulai.' };
    }
  }

  const venues = await resolveQuickBlockVenues(body.venue_ids ?? body.venue_id);
  if (venues.length === 0) {
    return { status: 400, error: 'Pilih minimal satu fasilitas aktif.' };
  }

  if (nomorSurat) {
    const existingByLetter = await prisma.bookings.findFirst({
      where: {
        nomor_surat: nomorSurat,
        ...(options.excludeBookingId ? { id: { not: options.excludeBookingId } } : {}),
      },
      select: { id: true, booking_code: true },
    });
    if (existingByLetter) {
      return {
        status: 400,
        error: `Nomor surat/disposisi "${nomorSurat}" sudah digunakan oleh agenda ${existingByLetter.booking_code}.`,
      };
    }
  }

  const dayRanges = dateStrings.map((dateStr) => ({
    dateStr,
    start: toWitaDate(dateStr, startTimeStr),
    end: toWitaDate(dateStr, endTimeStr),
  }));

  return {
    payload: {
      eventName,
      category,
      notes,
      nomorSurat,
      startDateStr,
      endDateStr,
      timeMode,
      startTimeStr,
      endTimeStr,
      setupBufferMinutes,
      teardownBufferMinutes,
      venues,
      dayRanges,
      overrideConflicts,
      overrideReason,
    },
  };
}

async function applyConflictOverrideInTx(
  tx: Prisma.TransactionClient,
  conflicts: QuickBlockConflictItem[],
  params: {
    actorId: string;
    eventName: string;
    overrideReason: string;
    req: Request;
  }
): Promise<Array<{ userId: string; bookingCode: string; eventName: string; wasApproved: boolean }>> {
  const userNotifications: Array<{ userId: string; bookingCode: string; eventName: string; wasApproved: boolean }> = [];

  for (const conflict of conflicts) {
    const wasApproved = conflict.status === 'approved';
    const nextStatus = wasApproved ? 'revoked' : 'rejected';
    const prefix = wasApproved
      ? `Dibatalkan paksa (Prioritas Agenda Institusi: ${params.eventName})`
      : `Ditolak otomatis karena bentrok dengan Agenda Institusi (${params.eventName})`;

    await tx.bookings.update({
      where: { id: conflict.id },
      data: {
        status: nextStatus,
        admin_notes: `${prefix}. Alasan: ${params.overrideReason}`,
      },
    });

    await tx.schedules.updateMany({
      where: { booking_id: conflict.id },
      data: { status: 'released', expires_at: null },
    });

    await tx.activityLogs.create({
      data: {
        booking_id: conflict.id,
        actor_id: params.actorId,
        action_type: wasApproved ? 'REVOKED' : 'REJECTED',
        details: `${prefix}. Alasan: ${params.overrideReason}`,
      },
    });

    await recordAuditLog(tx, {
      actorId: params.actorId,
      action: 'OVERRIDE_BY_QUICK_BLOCK',
      targetEntity: 'Booking',
      targetId: conflict.id,
      oldValue: { status: conflict.status, booking_code: conflict.booking_code },
      newValue: { status: nextStatus, reason: params.overrideReason, overridden_by_event: params.eventName },
      req: params.req,
    });

    if (!conflict.is_quick_block) {
      userNotifications.push({
        userId: conflict.user_id,
        bookingCode: conflict.booking_code,
        eventName: conflict.event_name,
        wasApproved,
      });
    }
  }

  return userNotifications;
}

// Live conflict preview before submitting Quick Block
export const checkQuickBlockConflicts = async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = await parseAndValidateQuickBlockInput(req.body, {
      allowPastStart: Boolean(req.body.exclude_booking_id),
      excludeBookingId: req.body.exclude_booking_id ? String(req.body.exclude_booking_id) : undefined,
    });

    if (parsed.error || !parsed.payload) {
      res.status(parsed.status || 400).json({ error: parsed.error || 'Input tidak valid.' });
      return;
    }

    const { payload } = parsed;
    const conflicts = await findScheduleConflicts(prisma, {
      venueIds: payload.venues.map((v) => v.id),
      dayRanges: payload.dayRanges,
      timeMode: payload.timeMode,
      setupBufferMinutes: payload.setupBufferMinutes,
      teardownBufferMinutes: payload.teardownBufferMinutes,
      excludeBookingId: req.body.exclude_booking_id ? String(req.body.exclude_booking_id) : undefined,
    });

    res.status(200).json({
      has_conflict: conflicts.length > 0,
      conflicts,
      days_count: payload.dayRanges.length,
      venues_count: payload.venues.length,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memeriksa ketersediaan jadwal.' });
  }
};

export const quickBlock = async (req: Request, res: Response): Promise<void> => {
  try {
    const user_id = (req as any).user.id;
    const parsed = await parseAndValidateQuickBlockInput(req.body);
    if (parsed.error || !parsed.payload) {
      res.status(parsed.status || 400).json({ error: parsed.error || 'Data institusi wajib diisi.' });
      return;
    }

    const { payload } = parsed;

    const txResult = await prisma.$transaction(async (tx) => {
      const conflicts = await findScheduleConflicts(tx, {
        venueIds: payload.venues.map((v) => v.id),
        dayRanges: payload.dayRanges,
        timeMode: payload.timeMode,
        setupBufferMinutes: payload.setupBufferMinutes,
        teardownBufferMinutes: payload.teardownBufferMinutes,
      });

      if (conflicts.length > 0 && !payload.overrideConflicts) {
        const err: any = new Error(
          `Terdapat ${conflicts.length} jadwal bentrok pada tanggal dan fasilitas yang dipilih. Aktifkan opsi Override Prioritas Institusi jika ingin menggantikan jadwal tersebut.`
        );
        err.statusCode = 409;
        err.conflicts = conflicts;
        throw err;
      }

      if (conflicts.length > 0 && payload.overrideConflicts && !payload.overrideReason) {
        const err: any = new Error('Alasan override wajib diisi saat membatalkan jadwal yang bentrok.');
        err.statusCode = 400;
        throw err;
      }

      const affectedUsers =
        conflicts.length > 0
          ? await applyConflictOverrideInTx(tx, conflicts, {
              actorId: user_id,
              eventName: payload.eventName,
              overrideReason: payload.overrideReason,
              req,
            })
          : [];

      const booking = await tx.bookings.create({
        data: {
          booking_code: 'VIP-' + Math.random().toString(36).substring(2, 8).toUpperCase(),
          nomor_surat: payload.nomorSurat,
          user_id,
          event_name: payload.eventName,
          event_description: formatQuickBlockDescription(payload.category, payload.notes),
          event_start_date: toWitaDate(payload.startDateStr, payload.startTimeStr),
          event_end_date: toWitaDate(payload.endDateStr, payload.endTimeStr),
          actual_event_start: payload.startTimeStr,
          actual_event_end: payload.endTimeStr,
          status: 'approved',
          agreed_to_tos: true,
          agreed_at: new Date(),
        },
      });

      const scheduleRows: Prisma.SchedulesCreateManyInput[] = [];
      for (const venue of payload.venues) {
        for (let idx = 0; idx < payload.dayRanges.length; idx++) {
          const day = payload.dayRanges[idx];
          const daySetup =
            payload.timeMode === 'fullday'
              ? idx === 0
                ? payload.setupBufferMinutes
                : 0
              : payload.setupBufferMinutes;
          const dayTeardown =
            payload.timeMode === 'fullday'
              ? idx === payload.dayRanges.length - 1
                ? payload.teardownBufferMinutes
                : 0
              : payload.teardownBufferMinutes;
          scheduleRows.push({
            booking_id: booking.id,
            venue_id: venue.id,
            usage_type: UsageType.main_event_fullday,
            start_time: day.start,
            end_time: day.end,
            setup_buffer_minutes: daySetup,
            teardown_buffer_minutes: dayTeardown,
            status: 'confirmed',
          });
        }
      }

      await tx.schedules.createMany({ data: scheduleRows });

      await tx.activityLogs.create({
        data: {
          booking_id: booking.id,
          actor_id: user_id,
          action_type: 'CREATED',
          details: `Kasubdit mengunci jadwal institusi (${QUICK_BLOCK_CATEGORIES[payload.category]}) untuk ${payload.venues.map((v) => v.name).join(', ')}.`,
        },
      });

      await recordAuditLog(tx, {
        actorId: user_id,
        action: 'QUICK_BLOCK_SCHEDULE',
        targetEntity: 'Booking',
        targetId: booking.id,
        newValue: {
          booking_code: booking.booking_code,
          category: payload.category,
          nomor_surat: payload.nomorSurat,
          event_name: payload.eventName,
          venue_ids: payload.venues.map((v) => v.id),
          start_date: payload.startDateStr,
          end_date: payload.endDateStr,
          time_mode: payload.timeMode,
          setup_buffer_minutes: payload.setupBufferMinutes,
          teardown_buffer_minutes: payload.teardownBufferMinutes,
          schedule_count: scheduleRows.length,
          overridden_bookings: conflicts.map((c) => c.booking_code),
        },
        req,
      });

      return { booking, scheduleCount: scheduleRows.length, affectedUsers };
    });

    // Dispatch post-commit notifications to Pengelola and overridden users
    const venueLabel = payload.venues.map((v) => v.name).join(', ');
    await createNotification({
      role_target: 'PENGELOLA',
      title: `Blokir Institusi Baru (${QUICK_BLOCK_CATEGORIES[payload.category]})`,
      message: `${payload.eventName} (${venueLabel}) dikunci untuk ${payload.startDateStr} s.d. ${payload.endDateStr}.`,
      action_url: '/pengelola/dashboard',
      urgency: 'HIGH',
    });

    for (const affected of txResult.affectedUsers) {
      await createNotification({
        user_id: affected.userId,
        role_target: 'PENGGUNA',
        title: affected.wasApproved ? 'Izin Dicabut (Prioritas Institusi)' : 'Pengajuan Ditolak (Agenda Institusi)',
        message: `Jadwal ${affected.eventName} (${affected.bookingCode}) dibatalkan karena prioritas ${payload.eventName}. Alasan: ${payload.overrideReason}`,
        action_url: '/user/dashboard',
        urgency: 'HIGH',
      });
    }

    if (txResult.affectedUsers.length > 0) {
      await createNotification({
        role_target: 'AUDITOR',
        title: 'Override Jadwal oleh Blokir Institusi',
        message: `Blokir institusi ${payload.eventName} membatalkan ${txResult.affectedUsers.length} pengajuan pengguna.`,
        action_url: '/executive',
        urgency: 'HIGH',
        email: { skip: true },
      });
    }

    res.status(201).json({
      message:
        txResult.affectedUsers.length > 0
          ? `Berhasil mengunci tanggal institusi dan menindaklanjuti ${txResult.affectedUsers.length} jadwal terdampak.`
          : 'Berhasil mengunci tanggal institusi.',
      data: {
        booking: txResult.booking,
        schedule_count: txResult.scheduleCount,
        overridden_count: txResult.affectedUsers.length,
      },
    });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({
      error: error.message || 'Gagal mengunci jadwal institusi.',
      ...(error.conflicts ? { conflicts: error.conflicts } : {}),
    });
  }
};

// List active & historical Quick Blocks
export const getQuickBlocks = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = String(req.query.scope || 'active'); // active | history | all
    const whereClause: Prisma.BookingsWhereInput = {
      booking_code: { startsWith: 'VIP-' },
    };

    if (scope === 'active') {
      whereClause.status = 'approved';
    } else if (scope === 'history') {
      whereClause.status = { in: ['revoked', 'rejected'] };
    }

    const [blocks, activeCount, historyCount] = await Promise.all([
      prisma.bookings.findMany({
        where: whereClause,
        include: {
          user: { select: { id: true, name: true, department_or_faculty: true } },
          schedules: {
            include: { venue: { select: { id: true, name: true } } },
            orderBy: { start_time: 'asc' },
          },
        },
        orderBy: [{ event_start_date: 'asc' }, { created_at: 'desc' }],
      }),
      prisma.bookings.count({
        where: { booking_code: { startsWith: 'VIP-' }, status: 'approved' },
      }),
      prisma.bookings.count({
        where: { booking_code: { startsWith: 'VIP-' }, status: { in: ['revoked', 'rejected'] } },
      }),
    ]);

    const formatted = blocks.map((b) => {
      const meta = parseQuickBlockDescription(b.event_description);
      const uniqueVenues = Array.from(
        new Map(
          b.schedules
            .filter((s) => s.venue)
            .map((s) => [s.venue.id, { id: s.venue.id, name: s.venue.name }])
        ).values()
      );
      const firstSchedule = b.schedules[0];
      const lastSchedule = b.schedules[b.schedules.length - 1];
      return {
        ...b,
        category: meta.category,
        category_label: QUICK_BLOCK_CATEGORIES[meta.category],
        notes: meta.notes,
        venues: uniqueVenues,
        effective_start: b.event_start_date || firstSchedule?.start_time || b.created_at,
        effective_end: b.event_end_date || lastSchedule?.end_time || b.created_at,
        setup_buffer_minutes: firstSchedule?.setup_buffer_minutes || 0,
        teardown_buffer_minutes:
          lastSchedule?.teardown_buffer_minutes || firstSchedule?.teardown_buffer_minutes || 0,
      };
    });

    res.status(200).json({
      data: formatted,
      summary: {
        active: activeCount,
        history: historyCount,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal mengambil daftar blokir institusi.' });
  }
};

// Update an existing Quick Block
export const updateQuickBlock = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const user_id = (req as any).user.id;

    const existing = await prisma.bookings.findUnique({
      where: { id },
      include: { schedules: { select: { venue_id: true, start_time: true, end_time: true } } },
    });

    if (!existing || !existing.booking_code.startsWith('VIP-')) {
      res.status(404).json({ error: 'Blokir institusi tidak ditemukan.' });
      return;
    }
    if (existing.status !== 'approved') {
      res.status(400).json({ error: 'Hanya blokir institusi aktif yang dapat diubah.' });
      return;
    }

    const parsed = await parseAndValidateQuickBlockInput(req.body, {
      allowPastStart: true,
      excludeBookingId: id,
    });
    if (parsed.error || !parsed.payload) {
      res.status(parsed.status || 400).json({ error: parsed.error || 'Data perubahan tidak valid.' });
      return;
    }

    const { payload } = parsed;

    const txResult = await prisma.$transaction(async (tx) => {
      const conflicts = await findScheduleConflicts(tx, {
        venueIds: payload.venues.map((v) => v.id),
        dayRanges: payload.dayRanges,
        timeMode: payload.timeMode,
        setupBufferMinutes: payload.setupBufferMinutes,
        teardownBufferMinutes: payload.teardownBufferMinutes,
        excludeBookingId: id,
      });

      if (conflicts.length > 0 && !payload.overrideConflicts) {
        const err: any = new Error(
          `Perubahan jadwal bentrok dengan ${conflicts.length} agenda lain. Aktifkan Override Prioritas jika ingin menggantikan jadwal bentrok tersebut.`
        );
        err.statusCode = 409;
        err.conflicts = conflicts;
        throw err;
      }

      if (conflicts.length > 0 && payload.overrideConflicts && !payload.overrideReason) {
        const err: any = new Error('Alasan override wajib diisi.');
        err.statusCode = 400;
        throw err;
      }

      const affectedUsers =
        conflicts.length > 0
          ? await applyConflictOverrideInTx(tx, conflicts, {
              actorId: user_id,
              eventName: payload.eventName,
              overrideReason: payload.overrideReason,
              req,
            })
          : [];

      const updatedBooking = await tx.bookings.update({
        where: { id },
        data: {
          event_name: payload.eventName,
          nomor_surat: payload.nomorSurat,
          event_description: formatQuickBlockDescription(payload.category, payload.notes),
          event_start_date: toWitaDate(payload.startDateStr, payload.startTimeStr),
          event_end_date: toWitaDate(payload.endDateStr, payload.endTimeStr),
          actual_event_start: payload.startTimeStr,
          actual_event_end: payload.endTimeStr,
        },
      });

      await tx.schedules.deleteMany({ where: { booking_id: id } });

      const scheduleRows: Prisma.SchedulesCreateManyInput[] = [];
      for (const venue of payload.venues) {
        for (let idx = 0; idx < payload.dayRanges.length; idx++) {
          const day = payload.dayRanges[idx];
          const daySetup =
            payload.timeMode === 'fullday'
              ? idx === 0
                ? payload.setupBufferMinutes
                : 0
              : payload.setupBufferMinutes;
          const dayTeardown =
            payload.timeMode === 'fullday'
              ? idx === payload.dayRanges.length - 1
                ? payload.teardownBufferMinutes
                : 0
              : payload.teardownBufferMinutes;
          scheduleRows.push({
            booking_id: id,
            venue_id: venue.id,
            usage_type: UsageType.main_event_fullday,
            start_time: day.start,
            end_time: day.end,
            setup_buffer_minutes: daySetup,
            teardown_buffer_minutes: dayTeardown,
            status: 'confirmed',
          });
        }
      }

      await tx.schedules.createMany({ data: scheduleRows });

      await recordAuditLog(tx, {
        actorId: user_id,
        action: 'UPDATE_QUICK_BLOCK',
        targetEntity: 'Booking',
        targetId: id,
        oldValue: {
          event_name: existing.event_name,
          nomor_surat: existing.nomor_surat,
          event_start_date: existing.event_start_date,
          event_end_date: existing.event_end_date,
        },
        newValue: {
          event_name: payload.eventName,
          category: payload.category,
          nomor_surat: payload.nomorSurat,
          start_date: payload.startDateStr,
          end_date: payload.endDateStr,
          venue_ids: payload.venues.map((v) => v.id),
          schedule_count: scheduleRows.length,
        },
        req,
      });

      return { booking: updatedBooking, affectedUsers };
    });

    await createNotification({
      role_target: 'PENGELOLA',
      title: 'Perubahan Jadwal Blokir Institusi',
      message: `${payload.eventName} (${existing.booking_code}) diperbarui ke ${payload.startDateStr} s.d. ${payload.endDateStr}.`,
      action_url: '/pengelola/dashboard',
      urgency: 'MEDIUM',
    });

    for (const affected of txResult.affectedUsers) {
      await createNotification({
        user_id: affected.userId,
        role_target: 'PENGGUNA',
        title: affected.wasApproved ? 'Izin Dicabut (Prioritas Institusi)' : 'Pengajuan Ditolak (Agenda Institusi)',
        message: `Jadwal ${affected.eventName} (${affected.bookingCode}) dibatalkan karena penyesuaian ${payload.eventName}. Alasan: ${payload.overrideReason}`,
        action_url: '/user/dashboard',
        urgency: 'HIGH',
      });
    }

    res.status(200).json({ message: 'Blokir institusi berhasil diperbarui.', data: txResult.booking });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({
      error: error.message || 'Gagal memperbarui blokir institusi.',
      ...(error.conflicts ? { conflicts: error.conflicts } : {}),
    });
  }
};

// Unblock / release an institutional Quick Block
export const unblockQuickBlock = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const user_id = (req as any).user.id;
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'Blokir tanggal dibuka kembali oleh Kasubdit.';

    const existing = await prisma.bookings.findUnique({ where: { id } });
    if (!existing || !existing.booking_code.startsWith('VIP-')) {
      res.status(404).json({ error: 'Blokir institusi tidak ditemukan.' });
      return;
    }
    if (existing.status !== 'approved') {
      res.status(400).json({ error: 'Blokir institusi ini sudah tidak aktif.' });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.bookings.update({
        where: { id },
        data: {
          status: 'revoked',
          admin_notes: `Blokir dibuka (Unblock). Alasan: ${reason}`,
        },
      });

      await tx.schedules.updateMany({
        where: { booking_id: id },
        data: { status: 'released', expires_at: null },
      });

      await tx.activityLogs.create({
        data: {
          booking_id: id,
          actor_id: user_id,
          action_type: 'REVOKED',
          details: `Kasubdit membuka kunci tanggal institusi. Alasan: ${reason}`,
        },
      });

      await recordAuditLog(tx, {
        actorId: user_id,
        action: 'UNBLOCK_QUICK_BLOCK',
        targetEntity: 'Booking',
        targetId: id,
        oldValue: { status: existing.status, booking_code: existing.booking_code },
        newValue: { status: 'revoked', reason },
        req,
      });

      return next;
    });

    await createNotification({
      role_target: 'PENGELOLA',
      title: 'Blokir Institusi Dibuka',
      message: `Agenda ${existing.event_name} (${existing.booking_code}) telah dibuka kuncinya (${reason}).`,
      action_url: '/pengelola/dashboard',
      urgency: 'MEDIUM',
    });

    res.status(200).json({ message: 'Kunci tanggal institusi berhasil dibuka.', data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal membuka blokir institusi.' });
  }
};
