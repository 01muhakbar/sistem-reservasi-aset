import { Prisma, PrismaClient, UsageType } from '@prisma/client';
import { Request, Response } from 'express';
import { recordAuditLog } from '../services/audit.service';
import { createNotification } from '../services/notification.service';

const prisma = new PrismaClient();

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

function isValidDateStr(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isValidTimeStr(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function enumerateDateStrings(startStr: string, endStr: string): string[] {
  const [sy, sm, sd] = startStr.split('-').map(Number);
  const [ey, em, ed] = endStr.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  const result: string[] = [];
  while (cur <= end) {
    const y = cur.getUTCFullYear();
    const m = String(cur.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cur.getUTCDate()).padStart(2, '0');
    result.push(`${y}-${m}-${d}`);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return result;
}

function getTodayWitaDateStr(): string {
  const nowWita = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const y = nowWita.getUTCFullYear();
  const m = String(nowWita.getUTCMonth() + 1).padStart(2, '0');
  const d = String(nowWita.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toWitaDate(dateStr: string, timeStr: string): Date {
  return new Date(`${dateStr}T${timeStr}:00+08:00`);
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
    setupBufferMinutes: number;
    teardownBufferMinutes: number;
    excludeBookingId?: string;
  }
): Promise<QuickBlockConflictItem[]> {
  const conflictIds = new Set<string>();
  const venueByBooking = new Map<string, Set<string>>();

  for (const venueId of params.venueIds) {
    for (const range of params.dayRanges) {
      const reqStartWithBuf = new Date(range.start.getTime() - params.setupBufferMinutes * 60000);
      const reqEndWithBuf = new Date(range.end.getTime() + params.teardownBufferMinutes * 60000);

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
    const { venue_id, start_date, end_date } = req.query;

    const whereClause: any = {
      status: { in: ['locked', 'confirmed', 'locked_temporary'] } // Only show unavailable slots
    };

    if (venue_id) {
      whereClause.venue_id = String(venue_id);
    }
    
    if (start_date && end_date) {
      whereClause.start_time = { gte: new Date(String(start_date)) };
      whereClause.end_time = { lte: new Date(String(end_date)) };
    }

    const schedules = await prisma.schedules.findMany({
      where: whereClause,
      include: {
        venue: { select: { id: true, name: true } },
        booking: {
          select: {
            booking_code: true,
            event_name: true,
            event_description: true,
            actual_event_start: true,
            actual_event_end: true,
            status: true,
            user: {
              select: {
                name: true,
                department_or_faculty: true
              }
            }
          }
        }
      }
    });

    res.status(200).json({
      message: 'Berhasil mengambil data jadwal.',
      data: schedules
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
      user_id,
      event_name,
      main_event_venue_id,
      main_event_start,
      main_event_end,
      rehearsal_venue_id,
      rehearsal_start,
      rehearsal_end,
      actual_event_start,
      actual_event_end,
      vendors,
      previous_booking_id,
      whatsapp_number,
      is_sop_agreed
    } = req.body;

    if (!user_id || !event_name || !main_event_start) {
      res.status(400).json({ error: 'Data jadwal utama wajib diisi.' });
      return;
    }

    if (!is_sop_agreed) {
      res.status(400).json({ error: 'Sistem mendeteksi Anda belum menyetujui SOP dan Tata Tertib.' });
      return;
    }
    const user = (req as any).user;
    
    // Tahap 2: Role-Based Lead Time Validation
    const mainDateObj = new Date(main_event_start);
    const today = new Date();
    const monthsAhead = (mainDateObj.getFullYear() - today.getFullYear()) * 12 + mainDateObj.getMonth() - today.getMonth();

    if (user.role === 'kasubdit') {
      if (monthsAhead > 12) {
        res.status(403).json({ error: 'Batas maksimal pemesanan institusi adalah 12 bulan ke depan.' });
        return;
      }
    } else if (['fakultas', 'internal_institusi', 'umum_komersial'].includes(user.role)) {
      if (monthsAhead > 6) {
        res.status(403).json({ error: 'Batas maksimal pemesanan untuk kategori Anda adalah 6 bulan ke depan.' });
        return;
      }
    } else {
      if (monthsAhead > 3) {
        res.status(403).json({ error: 'Batas maksimal pemesanan mahasiswa adalah 3 bulan ke depan.' });
        return;
      }
    }

    // Tahap 2: Automated Buffer Time Logic
    // Pemrosesan Hari H (Full-Day)
    // Abaikan jam dari klien, paksa dari 00:01 hingga 23:59
    const mainEndDateObj = new Date(main_event_end || main_event_start);
    const mainEventAbsoluteStart = new Date(mainDateObj.getFullYear(), mainDateObj.getMonth(), mainDateObj.getDate(), 0, 1, 0);
    const mainEventAbsoluteEnd = new Date(mainEndDateObj.getFullYear(), mainEndDateObj.getMonth(), mainEndDateObj.getDate(), 23, 59, 0);
    
    // Pemrosesan Gladi Resik (Time-Slot) - Opt-In
    let gladiStartObj: Date | null = null;
    let gladiEndObj: Date | null = null;
    let gladiAbsoluteStart: Date | null = null;
    let finalGladiSetupBuffer = 0;
    const gladiSetupBuffer = 30; // base buffer
    const gladiTeardownBuffer = 60; // base buffer
    let finalMainTeardownBuffer = gladiTeardownBuffer;
    
    // Vendor Logic
    let maxSetupBuffer = 0;
    let maxTeardownBuffer = 0;
    let vendorSchedules: any[] = [];

    // Hitung akhir acara nyata
    let actualEventEndObj = new Date(mainEventAbsoluteEnd.getTime());
    if (actual_event_end) {
      const [h, m] = actual_event_end.split(':').map(Number);
      actualEventEndObj = new Date(mainEndDateObj.getFullYear(), mainEndDateObj.getMonth(), mainEndDateObj.getDate(), h, m, 0);
    }

    if (rehearsal_start && rehearsal_end) {
      gladiStartObj = new Date(rehearsal_start);
      gladiEndObj = new Date(rehearsal_end);
      
      if (gladiStartObj >= mainEventAbsoluteStart) {
        res.status(400).json({ error: 'Tanggal Gladi Resik harus sebelum Hari H (inkonsistensi kronologi).' });
        return;
      }

      if (vendors && Array.isArray(vendors) && vendors.length > 0) {
        vendors.forEach(v => {
          let l_start: Date;
          let u_start: Date;
          let l_end = gladiStartObj!; 
          let u_end: Date;
          
          if (['RIGGING', 'LED_VIDEOTRON', 'SOUND_SYSTEM', 'LIGHTING', 'SUPPORT_EQUIPMENT'].includes(v.category)) {
            // Vendor Berat
            l_start = new Date(gladiStartObj!.getTime() - 6 * 60 * 60000);
            l_end = gladiStartObj!;
            u_start = new Date(actualEventEndObj.getTime());
            u_end = new Date(actualEventEndObj.getTime() + 6 * 60 * 60000);
          } else {
            // Vendor Ringan
            l_start = new Date(gladiStartObj!.getTime() - 3 * 60 * 60000); 
            l_end = gladiStartObj!;
            u_start = new Date(actualEventEndObj.getTime());
            u_end = new Date(actualEventEndObj.getTime() + 3 * 60 * 60000);
          }

          vendorSchedules.push({
            vendor_category: v.category,
            vendor_name: v.name,
            pic_name: v.pic_name,
            pic_phone: v.pic_phone,
            loading_start: l_start,
            loading_end: l_end,
            unloading_start: u_start,
            unloading_end: u_end,
          });

          // Expand buffers based on lowest loading start and highest unloading end
          // Compared to Gladi Start
          const setupDiff = (gladiStartObj!.getTime() - l_start.getTime()) / 60000;
          if (setupDiff > maxSetupBuffer) maxSetupBuffer = setupDiff;

          // Compared to Main Event End
          const teardownDiff = (u_end.getTime() - mainEventAbsoluteEnd.getTime()) / 60000;
          if (teardownDiff > maxTeardownBuffer) maxTeardownBuffer = teardownDiff;
        });
      }

      finalGladiSetupBuffer = maxSetupBuffer > gladiSetupBuffer ? maxSetupBuffer : gladiSetupBuffer;
      finalMainTeardownBuffer = maxTeardownBuffer > gladiTeardownBuffer ? maxTeardownBuffer : gladiTeardownBuffer;
      gladiAbsoluteStart = new Date(gladiStartObj.getTime() - finalGladiSetupBuffer * 60000);
    }
    const mainEventAbsoluteEndWithBuffer = new Date(mainEventAbsoluteEnd.getTime() + finalMainTeardownBuffer * 60000);

    // Generate Unified Booking ID
    const dateStr = new Date().toISOString().replace(/[-:]/g, '').substring(0, 6);
    const randomSuffix = Math.random().toString(36).substring(2, 7).toUpperCase();
    const booking_code = `BRG-${dateStr}-${randomSuffix}`;

    const result = await prisma.$transaction(async (tx) => {
      // Bebaskan jadwal lama jika pengguna mencoba ulang
      if (previous_booking_id) {
        await tx.bookings.deleteMany({
          where: {
            id: previous_booking_id,
            user_id: user_id,
            status: 'draft'
          }
        });
      }

      // Cek ketersediaan Hari H menggunakan rentang absolut
      const mainEventConflict = await tx.$queryRaw`
        SELECT COUNT(*) as count 
        FROM Schedules 
        WHERE venue_id = ${main_event_venue_id} 
          AND status IN ('locked', 'confirmed', 'locked_temporary')
          AND (DATE_SUB(start_time, INTERVAL setup_buffer_minutes MINUTE) < ${mainEventAbsoluteEndWithBuffer})
          AND (DATE_ADD(end_time, INTERVAL teardown_buffer_minutes MINUTE) > ${mainEventAbsoluteStart})
      `;

      console.log('--- CONFLICT CHECK ---');
      console.log('main_event_venue_id:', main_event_venue_id);
      console.log('mainEventAbsoluteStart:', mainEventAbsoluteStart);
      console.log('mainEventAbsoluteEndWithBuffer:', mainEventAbsoluteEndWithBuffer);
      console.log('mainEventConflict Result:', mainEventConflict);
      console.log('----------------------');

      if (Number((mainEventConflict as any)[0].count) > 0) {
        throw new Error('Jadwal Hari H tidak tersedia atau berbenturan dengan waktu logistik acara lain.');
      }

      // Cek ketersediaan Gladi Resik menggunakan rentang absolut
      if (rehearsal_start && rehearsal_end && gladiAbsoluteStart && gladiEndObj) {
        const rehearsalConflict = await tx.$queryRaw`
          SELECT COUNT(*) as count 
          FROM Schedules 
          WHERE venue_id = ${rehearsal_venue_id} 
            AND status IN ('locked', 'confirmed', 'locked_temporary')
            AND (DATE_SUB(start_time, INTERVAL setup_buffer_minutes MINUTE) < ${gladiEndObj})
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
          whatsapp_number,
          actual_event_start,
          actual_event_end,
          event_start_date: mainDateObj,
          event_end_date: mainEndDateObj,
          status: 'draft',
          external_logistics_status: req.body.pending_vendor_submission ? 'pending' : (vendors && vendors.length > 0 ? 'submitted' : 'not_required'),
          is_sop_agreed: true,
          sop_agreed_at: new Date()
        }
      });

      // TTL (Time-to-Live) 15 menit
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

      const schedulesData: any[] = [];
      let currentLoopDate = new Date(mainEventAbsoluteStart.getTime());
      
      while (currentLoopDate <= mainEventAbsoluteEnd) {
        const loopStart = new Date(currentLoopDate.getFullYear(), currentLoopDate.getMonth(), currentLoopDate.getDate(), 0, 1, 0);
        const loopEnd = new Date(currentLoopDate.getFullYear(), currentLoopDate.getMonth(), currentLoopDate.getDate(), 23, 59, 0);
        
        schedulesData.push({
          booking_id: booking.id,
          venue_id: main_event_venue_id,
          usage_type: UsageType.main_event_fullday,
          start_time: loopStart,
          end_time: loopEnd,
          setup_buffer_minutes: 0,
          teardown_buffer_minutes: 0,
          status: 'locked_temporary',
          expires_at: expiresAt
        });
        
        currentLoopDate.setDate(currentLoopDate.getDate() + 1);
      }

      if (rehearsal_start && rehearsal_end && gladiStartObj && gladiEndObj) {
        schedulesData.push({
          booking_id: booking.id,
          venue_id: rehearsal_venue_id,
          usage_type: UsageType.gladi_timeslot,
          start_time: gladiStartObj,
          end_time: gladiEndObj,
          setup_buffer_minutes: finalGladiSetupBuffer,
          teardown_buffer_minutes: 0,
          status: 'locked_temporary',
          expires_at: expiresAt
        });
      }

      // Lock Temporary
      await tx.schedules.createMany({
        data: schedulesData
      });

      if (vendorSchedules.length > 0) {
        await tx.bookingVendors.createMany({
          data: vendorSchedules.map(v => ({
            booking_id: booking.id,
            ...v
          }))
        });
      }

      return { booking, vendorSchedules };
    });

    res.status(200).json({
      message: 'Jadwal tersedia dan berhasil dikunci sementara.',
      data: result
    });
  } catch (error: any) {
    res.status(409).json({
      error: error.message || 'Terjadi kesalahan saat mengunci jadwal.'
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
        for (const day of payload.dayRanges) {
          scheduleRows.push({
            booking_id: booking.id,
            venue_id: venue.id,
            usage_type: UsageType.main_event_fullday,
            start_time: day.start,
            end_time: day.end,
            setup_buffer_minutes: payload.setupBufferMinutes,
            teardown_buffer_minutes: payload.teardownBufferMinutes,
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
        action_url: `/track/${affected.bookingCode}`,
        urgency: 'HIGH',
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

    const blocks = await prisma.bookings.findMany({
      where: whereClause,
      include: {
        user: { select: { id: true, name: true, department_or_faculty: true } },
        schedules: {
          include: { venue: { select: { id: true, name: true } } },
          orderBy: { start_time: 'asc' },
        },
      },
      orderBy: [{ event_start_date: 'asc' }, { created_at: 'desc' }],
    });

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
        teardown_buffer_minutes: firstSchedule?.teardown_buffer_minutes || 0,
      };
    });

    res.status(200).json({ data: formatted });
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
        for (const day of payload.dayRanges) {
          scheduleRows.push({
            booking_id: id,
            venue_id: venue.id,
            usage_type: UsageType.main_event_fullday,
            start_time: day.start,
            end_time: day.end,
            setup_buffer_minutes: payload.setupBufferMinutes,
            teardown_buffer_minutes: payload.teardownBufferMinutes,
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
        action_url: `/track/${affected.bookingCode}`,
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
