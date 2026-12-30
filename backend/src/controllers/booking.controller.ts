import { FieldStatus, PrismaClient, UsageType, VendorCategory } from '@prisma/client';
import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit-table';
import QRCode from 'qrcode';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { FRONTEND_URL, PRIVATE_PROPOSALS_DIR, PUBLIC_UPLOAD_DIR } from '../config/env';
import { deleteUnreferencedProposalDocs, getProposalDocFromDb } from '../utils/proposalStorage';

const prisma = new PrismaClient();
import { createNotification } from '../services/notification.service';
import { recordAuditLog } from '../services/audit.service';
import {
  allocateLetterNumberForApproval,
  parseOfficialLetterNumber,
  registerActiveManualLetterNumber,
  releaseLetterNumberToPool,
} from '../services/letterNumber.service';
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

function isValidStoredDocRef(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 190) return false;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('://')) return false;
  return trimmed.startsWith('private/proposals/') || trimmed.startsWith('/uploads/');
}

function mapBookingDocumentUrls<T extends { id: string; document_url?: string | null; recommendation_letter_url?: string | null }>(
  booking: T
): T {
  return {
    ...booking,
    document_url: booking.document_url ? `/api/bookings/${booking.id}/documents/proposal` : null,
    recommendation_letter_url: booking.recommendation_letter_url
      ? `/api/bookings/${booking.id}/documents/recommendation`
      : null,
  };
}

// Create a new booking with bundled schedules (Hari H and Gladi Resik)
export const createBundledBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      user_id,
      event_name,
      event_description,
      document_url,
      agreed_to_tos,
      main_event_venue_id,
      main_event_start,
      main_event_end,
      rehearsal_venue_id,
      rehearsal_start,
      rehearsal_end,
    } = req.body;

    // Validate required fields
    if (!user_id || !event_name || !main_event_venue_id || !main_event_start || !main_event_end) {
      res.status(400).json({ error: 'Semua field jadwal dan data event wajib diisi.' });
      return;
    }

    if (!agreed_to_tos) {
      res.status(400).json({ error: 'Anda harus menyetujui Syarat dan Ketentuan SOP sebelum mengajukan.' });
      return;
    }

    const user = await prisma.users.findUnique({ where: { id: user_id } });
    if (!user) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    if (
      user.kyc_status === 'PENDING' ||
      user.kyc_status === 'REJECTED' ||
      (user.role === 'umum_komersial' && user.kyc_status !== 'VERIFIED')
    ) {
      res.status(403).json({ error: `Akses ditolak. Status verifikasi identitas Anda saat ini: ${user.kyc_status}.` });
      return;
    }

    // Generate Unified Booking ID (e.g. BRG-202608-UUID)
    const dateStr = new Date().toISOString().replace(/[-:]/g, '').substring(0, 6);
    const randomSuffix = Math.random().toString(36).substring(2, 7).toUpperCase();
    const booking_code = `BRG-${dateStr}-${randomSuffix}`;

    // Execute Database Transaction
    const result = await prisma.$transaction(async (tx) => {
      // 1. Check Availability for Main Event
      const mainEventConflict = await tx.schedules.findFirst({
        where: {
          venue_id: main_event_venue_id,
          status: { in: ['locked', 'confirmed'] },
          OR: [
            { start_time: { lt: new Date(main_event_end), gte: new Date(main_event_start) } },
            { end_time: { gt: new Date(main_event_start), lte: new Date(main_event_end) } }
          ]
        }
      });

      if (mainEventConflict) {
        throw new Error('Jadwal Hari H sudah terisi.');
      }

      // 2. Check Availability for Rehearsal (Gladi Resik) - Opt-In
      if (rehearsal_start && rehearsal_end && rehearsal_venue_id) {
        const rehearsalConflict = await tx.schedules.findFirst({
          where: {
            venue_id: rehearsal_venue_id,
            status: { in: ['locked', 'confirmed'] },
            OR: [
              { start_time: { lt: new Date(rehearsal_end), gte: new Date(rehearsal_start) } },
              { end_time: { gt: new Date(rehearsal_start), lte: new Date(rehearsal_end) } }
            ]
          }
        });

        if (rehearsalConflict) {
          throw new Error('Jadwal Gladi Resik sudah terisi.');
        }
      }

      // 3. Create Master Booking
      const booking = await tx.bookings.create({
        data: {
          booking_code,
          user_id,
          event_name,
          event_description,
          document_url,
          status: 'pending',
          agreed_to_tos: true,
          agreed_at: new Date()
        }
      });

      // 4. Create Main Event Schedule(s) - Supports Multi-day
      let currentDate = new Date(main_event_start);
      const end_date_adjusted = new Date(main_event_end);
      
      while (currentDate <= end_date_adjusted) {
        let currentLoopDate = new Date(currentDate.getTime());
        let dailyStart = new Date(currentLoopDate.setHours(0, 1, 0, 0));
        let dailyEnd = new Date(currentLoopDate.setHours(23, 59, 0, 0));

        await tx.schedules.create({
          data: {
            booking_id: booking.id,
            venue_id: main_event_venue_id,
            usage_type: UsageType.main_event_fullday,
            start_time: dailyStart,
            end_time: dailyEnd,
            status: 'locked'
          }
        });
        
        currentDate.setDate(currentDate.getDate() + 1);
      }

      // 5. Create Rehearsal Schedule - Opt-In
      if (rehearsal_start && rehearsal_end && rehearsal_venue_id) {
        await tx.schedules.create({
          data: {
            booking_id: booking.id,
            venue_id: rehearsal_venue_id,
            usage_type: UsageType.gladi_timeslot,
            start_time: new Date(rehearsal_start),
            end_time: new Date(rehearsal_end),
            status: 'locked'
          }
        });
      }

      // 6. Log Activity
      await tx.activityLogs.create({
        data: {
          booking_id: booking.id,
          actor_id: user_id,
          action_type: 'CREATED',
          details: `Pengguna membuat pengajuan booking ${rehearsal_start ? 'terintegrasi (Hari H & Gladi Resik)' : '(Hanya Hari H)'}.`
        }
      });

      return booking;
    });
    await createNotification({
      role_target: 'KASUBDIT',
      title: 'Persetujuan Diperlukan',
      message: `Pengajuan ${result.event_name} (${result.booking_code}) menunggu verifikasi Anda.`,
      action_url: `/admin?view=bookings&status=pending`,
      urgency: 'MEDIUM',
      email: {
        subject: `Pengajuan Baru Menunggu Verifikasi (${result.booking_code})`,
        headline: 'Terdapat Pengajuan Fasilitas Baru',
        badgeText: 'PENDING VERIFIKASI',
        badgeTone: 'amber',
        ctaLabel: 'Buka Dashboard Kasubdit',
        details: [
          { label: 'ID Tiket', value: result.booking_code },
          { label: 'Nama Kegiatan', value: result.event_name },
        ],
      },
    });

    res.status(201).json({
      message: 'Booking berhasil diajukan dengan status Pending.',
      data: result
    });
  } catch (error: any) {
    res.status(409).json({
      error: error.message || 'Terjadi kesalahan saat memproses booking.'
    });
  }
};

// Finalize Booking (Ubah dari locked_temporary ke locked, simpan dokumen)
export const finalizeBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const authUser = (req as any).user;
    const actorId = authUser?.id;
    const { document_url, recommendation_letter_url } = req.body;

    if (!isValidStoredDocRef(document_url)) {
      res.status(400).json({ error: 'Dokumen surat permohonan PDF yang valid wajib diunggah.' });
      return;
    }

    if (recommendation_letter_url !== undefined && recommendation_letter_url !== null && recommendation_letter_url !== '') {
      if (!isValidStoredDocRef(recommendation_letter_url)) {
        res.status(400).json({ error: 'Referensi dokumen surat rekomendasi PDF tidak valid.' });
        return;
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const booking = await tx.bookings.findUnique({
        where: { id },
        include: {
          user: { select: { role: true } },
          schedules: { select: { id: true, status: true, expires_at: true } },
        },
      });
      if (!booking) {
        const err: any = new Error('Booking tidak ditemukan atau sesi telah kedaluwarsa.');
        err.statusCode = 404;
        throw err;
      }
      if (booking.user_id !== actorId) {
        const err: any = new Error('Anda tidak memiliki izin untuk menyelesaikan pengajuan ini.');
        err.statusCode = 403;
        throw err;
      }
      if (booking.status !== 'draft') {
        const err: any = new Error('Pengajuan ini sudah dikirim atau tidak lagi berstatus draft.');
        err.statusCode = 400;
        throw err;
      }
      if (booking.user?.role === 'mahasiswa' && !isValidStoredDocRef(recommendation_letter_url)) {
        const err: any = new Error(
          'Akun mahasiswa/organisasi wajib melampirkan Surat Rekomendasi / Izin Kegiatan dari Kemahasiswaan atau Fakultas (PDF).'
        );
        err.statusCode = 400;
        throw err;
      }

      const now = new Date();
      const hasExpired = booking.schedules.some((s) => s.expires_at && new Date(s.expires_at) < now);
      if (booking.schedules.length === 0 || hasExpired) {
        await tx.bookings.delete({ where: { id } });
        const err: any = new Error('Waktu kunci sementara (15 menit) telah habis. Silakan pilih ulang jadwal Anda.');
        err.statusCode = 409;
        throw err;
      }

      const cleanRecUrl = isValidStoredDocRef(recommendation_letter_url) ? recommendation_letter_url.trim() : null;

      // Update Booking
      const updatedBooking = await tx.bookings.update({
        where: { id },
        data: {
          document_url: document_url.trim(),
          recommendation_letter_url: cleanRecUrl,
          status: 'pending',
        },
      });

      // Update Schedules (Remove Temporary Lock)
      await tx.schedules.updateMany({
        where: { booking_id: id },
        data: { status: 'locked', expires_at: null },
      });

      // Log Activity
      await tx.activityLogs.create({
        data: {
          booking_id: id,
          actor_id: booking.user_id,
          action_type: 'CREATED',
          details: cleanRecUrl
            ? 'Pengguna menyelesaikan pengajuan booking dan mengunggah Surat Permohonan & Surat Rekomendasi.'
            : 'Pengguna menyelesaikan pengajuan booking dan mengunggah Surat Permohonan.',
        },
      });

      return updatedBooking;
    });

    // Notifikasi ke Kasubdit (In-App + Email) & konfirmasi ke Pemohon
    await createNotification({
      role_target: 'KASUBDIT',
      title: 'Pengajuan Baru Siap Diverifikasi',
      message: `Pengajuan ${result.event_name} (${result.booking_code}) telah dilengkapi dokumen dan menunggu tinjauan Anda.`,
      action_url: '/admin?view=bookings&status=pending',
      urgency: 'HIGH',
      email: {
        subject: `Pengajuan Baru Siap Diverifikasi (${result.booking_code})`,
        headline: 'Pengajuan Baru Menunggu Persetujuan Kasubdit',
        badgeText: 'DOKUMEN LENGKAP · PENDING',
        badgeTone: 'amber',
        ctaLabel: 'Periksa & Verifikasi Pengajuan',
        details: [
          { label: 'ID Tiket', value: result.booking_code },
          { label: 'Nama Acara', value: result.event_name },
        ],
      },
    });

    await createNotification({
      user_id: result.user_id,
      role_target: 'PENGGUNA',
      title: 'Pengajuan Terkirim ke Kasubdit',
      message: `Berkas pengajuan ${result.event_name} (${result.booking_code}) berhasil dikirim dan kini menunggu verifikasi Kasubdit.`,
      action_url: '/user/dashboard',
      urgency: 'LOW',
      email: {
        subject: `Pengajuan ${result.event_name} Terkirim (${result.booking_code})`,
        headline: 'Pengajuan Fasilitas Berhasil Dikirim',
        badgeText: 'MENUNGGU VERIFIKASI',
        badgeTone: 'blue',
        ctaLabel: 'Pantau Status di Ruang Kerja Saya',
        details: [
          { label: 'ID Tiket', value: result.booking_code },
          { label: 'Nama Acara', value: result.event_name },
        ],
      },
    });

    res.status(200).json({
      message: 'Pengajuan berhasil disubmit dan menunggu persetujuan.',
      data: result,
    });
  } catch (error: any) {
    await deleteUnreferencedProposalDocs(prisma, [req.body?.document_url, req.body?.recommendation_letter_url]);
    res.status(error.statusCode || 500).json({ error: error.message || 'Gagal memfinalisasi booking.' });
  }
};

// Batalkan draft kunci sementara oleh pemilik akun
export const cancelDraftBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const actorId = (req as any).user?.id;

    const existing = await prisma.bookings.findUnique({ where: { id } });
    if (!existing) {
      res.status(200).json({ message: 'Kunci sementara sudah dilepas.' });
      return;
    }
    if (existing.user_id !== actorId) {
      res.status(403).json({ error: 'Anda tidak memiliki izin membatalkan pengajuan ini.' });
      return;
    }
    if (existing.status !== 'draft') {
      res.status(400).json({ error: 'Pengajuan yang sudah dikirim tidak dapat dibatalkan melalui endpoint draft.' });
      return;
    }

    await prisma.bookings.delete({ where: { id } });
    await deleteUnreferencedProposalDocs(prisma, [
      existing.document_url,
      existing.recommendation_letter_url,
    ]);
    res.status(200).json({ message: 'Kunci sementara berhasil dibatalkan dan slot telah dilepas.' });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal membatalkan draft pengajuan.' });
  }
};

// 1-Click Action for Kasubdit
export const approveBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const actorId = (req as any).user?.id || req.body.kasubdit_id;
    const reusePoolId =
      typeof req.body?.reuse_pool_id === 'string' && req.body.reuse_pool_id.trim()
        ? req.body.reuse_pool_id.trim()
        : null;
    const preferNewSequence = req.body?.prefer_new_letter_number === true;

    if (!actorId) {
      res.status(400).json({ error: 'kasubdit_id diperlukan.' });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const existingBooking = await tx.bookings.findUnique({
        where: { id: id as string },
        select: {
          id: true,
          booking_code: true,
          event_name: true,
          status: true,
          nomor_surat: true,
          schedules: {
            select: {
              id: true,
              venue_id: true,
              start_time: true,
              end_time: true,
              setup_buffer_minutes: true,
              teardown_buffer_minutes: true,
            },
          },
        },
      });

      if (!existingBooking) {
        const err: any = new Error('Pengajuan tidak ditemukan.');
        err.statusCode = 404;
        throw err;
      }

      if (!['pending', 'pending_reschedule'].includes(existingBooking.status)) {
        const err: any = new Error(`Pengajuan tidak berada pada status menunggu persetujuan (status saat ini: ${existingBooking.status}).`);
        err.statusCode = 400;
        throw err;
      }

      if (existingBooking.schedules.length > 0) {
        const venueIds = Array.from(new Set(existingBooking.schedules.map((s) => s.venue_id)));
        const confirmedOthers = await tx.schedules.findMany({
          where: {
            booking_id: { not: id as string },
            venue_id: { in: venueIds },
            status: 'confirmed',
            booking: { status: 'approved' },
          },
          select: {
            venue_id: true,
            start_time: true,
            end_time: true,
            setup_buffer_minutes: true,
            teardown_buffer_minutes: true,
            booking: { select: { booking_code: true, event_name: true } },
            venue: { select: { name: true } },
          },
        });

        for (const mine of existingBooking.schedules) {
          const myStart = new Date(mine.start_time).getTime() - (mine.setup_buffer_minutes || 0) * 60000;
          const myEnd = new Date(mine.end_time).getTime() + (mine.teardown_buffer_minutes || 0) * 60000;
          const conflict = confirmedOthers.find((other) => {
            if (other.venue_id !== mine.venue_id) return false;
            const oStart = new Date(other.start_time).getTime() - (other.setup_buffer_minutes || 0) * 60000;
            const oEnd = new Date(other.end_time).getTime() + (other.teardown_buffer_minutes || 0) * 60000;
            return myStart < oEnd && myEnd > oStart;
          });
          if (conflict) {
            const err: any = new Error(
              `Jadwal bentrok pada ${conflict.venue?.name || 'fasilitas ini'} dengan pengajuan yang sudah disetujui (${conflict.booking.booking_code} - ${conflict.booking.event_name}).`
            );
            err.statusCode = 409;
            throw err;
          }
        }
      }

      // 1. Tarik tahun berjalan & alokasikan nomor surat (prioritas slot REUSABLE jika tidak dilewati)
      const currentYear = new Date().getFullYear();

      if (existingBooking.status === 'pending_reschedule' && existingBooking.nomor_surat) {
        await releaseLetterNumberToPool(tx, {
          nomorSurat: existingBooking.nomor_surat,
          bookingId: existingBooking.id,
          bookingCode: existingBooking.booking_code,
          eventName: existingBooking.event_name,
          mode: 'VOID',
          reason: 'Digantikan nomor surat baru saat persetujuan reschedule',
        });
      }

      const allocated = await allocateLetterNumberForApproval(tx, {
        bookingId: existingBooking.id,
        bookingCode: existingBooking.booking_code,
        eventName: existingBooking.event_name,
        year: currentYear,
        reusePoolId,
        preferNewSequence,
      });

      // 2. Update Booking Status & nomor surat
      const updatedBooking = await tx.bookings.update({
        where: { id: id as string },
        data: {
          status: 'approved',
          nomor_surat: allocated.nomor_surat,
        },
      });

      // 3. Update Schedules Status
      await tx.schedules.updateMany({
        where: { booking_id: id as string },
        data: { status: 'confirmed' },
      });

      // 4. Log Activity
      await tx.activityLogs.create({
        data: {
          booking_id: id as string,
          actor_id: actorId,
          action_type: 'APPROVED',
          details:
            allocated.source === 'reused'
              ? `Kasubdit menyetujui jadwal dengan nomor surat ${allocated.nomor_surat} (pakai ulang slot arsip terhapus).`
              : `Kasubdit menyetujui jadwal gladi dan hari H (${allocated.nomor_surat}).`,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'APPROVE_BOOKING',
        targetEntity: 'Booking',
        targetId: updatedBooking.id,
        oldValue: existingBooking
          ? { status: existingBooking.status, nomor_surat: existingBooking.nomor_surat }
          : undefined,
        newValue: {
          status: updatedBooking.status,
          nomor_surat: updatedBooking.nomor_surat,
          letter_number_source: allocated.source,
        },
        req,
      });

      return {
        ...updatedBooking,
        letter_number_source: allocated.source,
      };
    });

    const vendorNote =
      result.external_logistics_status === 'pending'
        ? ' Harap lengkapi manifes vendor eksternal maks. H-3 sebelum acara.'
        : '';

    await createNotification({
      user_id: result.user_id,
      role_target: 'PENGGUNA',
      title: 'Pengajuan Disetujui',
      message: `Pengajuan ${result.event_name} (${result.nomor_surat || result.booking_code}) telah disetujui.${vendorNote}`,
      action_url: '/user/dashboard',
      urgency: 'LOW',
      email: {
        subject: `Pengajuan Disetujui - ${result.event_name} (${result.booking_code})`,
        headline: 'Pengajuan Penggunaan Fasilitas Disetujui',
        badgeText: 'DISETUJUI · SURAT IZIN TERBIT',
        badgeTone: 'emerald',
        ctaLabel: 'Unduh Surat Izin di Ruang Kerja Saya',
        details: [
          { label: 'Nomor Surat', value: result.nomor_surat || '-' },
          { label: 'ID Tiket', value: result.booking_code },
          { label: 'Nama Acara', value: result.event_name },
          ...(result.external_logistics_status === 'pending'
            ? [{ label: 'Catatan Logistik', value: 'Data vendor wajib dilengkapi maks. H-3 acara' }]
            : []),
        ],
      },
    });

    await createNotification({
      role_target: 'PENGELOLA',
      title: 'Agenda Baru Disetujui',
      message: `Kasubdit telah menyetujui ${result.event_name} (${result.booking_code}). Persiapkan operasional lapangan.`,
      action_url: '/pengelola/dashboard?scope=annual',
      urgency: 'MEDIUM',
      email: {
        subject: `Agenda Disetujui - ${result.event_name} (${result.booking_code})`,
        headline: 'Agenda Baru Siap Dipersiapkan Pengelola',
        badgeText: 'APPROVED · AGENDA LAPANGAN',
        badgeTone: 'emerald',
        ctaLabel: 'Buka Monitor Eksekusi Tahunan',
        details: [
          { label: 'Nomor Surat', value: result.nomor_surat || '-' },
          { label: 'ID Tiket', value: result.booking_code },
          { label: 'Nama Acara', value: result.event_name },
        ],
      },
    });

    res.status(200).json({
      message:
        result.letter_number_source === 'reused'
          ? `Booking berhasil disetujui menggunakan nomor surat ${result.nomor_surat} (slot eks arsip terhapus).`
          : `Booking berhasil disetujui dengan nomor surat ${result.nomor_surat}.`,
      data: result,
      letter_number_source: result.letter_number_source,
    });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({
      error: error.message || 'Terjadi kesalahan saat memproses persetujuan.'
    });
  }
};

function getBookingEventSortDateMs(booking: {
  event_start_date?: Date | string | null;
  schedules?: Array<{ start_time: Date | string; usage_type?: string }>;
}): number {
  const mainSchedules = (booking.schedules || []).filter(
    (s) => s.usage_type === 'main_event_fullday' || s.usage_type === 'main_event_halfday'
  );
  if (mainSchedules.length > 0) {
    return Math.min(...mainSchedules.map((s) => new Date(s.start_time).getTime()));
  }
  if (booking.schedules && booking.schedules.length > 0) {
    return Math.min(...booking.schedules.map((s) => new Date(s.start_time).getTime()));
  }
  if (booking.event_start_date) {
    const t = new Date(booking.event_start_date).getTime();
    if (!Number.isNaN(t)) return t;
  }
  return Number.MAX_SAFE_INTEGER;
}

function evaluateBookingDeletePolicy(
  booking: {
    status: string;
    schedules?: Array<{ bap_status?: string }>;
    inspectionReport?: { id: string } | null;
  },
  options?: { allowRevokedWithBap?: boolean }
): { can_delete: boolean; delete_block_reason: string | null } {
  const allowedStatuses = ['rejected', 'revoked', 'canceled', 'draft'];
  if (!allowedStatuses.includes(booking.status)) {
    if (booking.status === 'approved') {
      return {
        can_delete: false,
        delete_block_reason: 'Status Disetujui tidak bisa langsung dihapus. Cabut persetujuan / buka blokir terlebih dahulu.',
      };
    }
    if (booking.status === 'pending' || booking.status === 'pending_reschedule') {
      return {
        can_delete: false,
        delete_block_reason: 'Pengajuan menunggu keputusan tidak bisa langsung dihapus. Tolak terlebih dahulu.',
      };
    }
    return {
      can_delete: false,
      delete_block_reason: `Status ${booking.status} tidak diizinkan untuk dihapus.`,
    };
  }

  if (booking.status === 'revoked' && !options?.allowRevokedWithBap) {
    const hasCompletedBap = (booking.schedules || []).some((s) => s.bap_status === 'COMPLETED');
    if (hasCompletedBap) {
      return {
        can_delete: false,
        delete_block_reason: 'Pengajuan berstatus Revoked yang sudah memiliki BAP Final (COMPLETED) dikunci demi arsip audit.',
      };
    }
    if (booking.inspectionReport) {
      return {
        can_delete: false,
        delete_block_reason: 'Pengajuan berstatus Revoked yang memiliki Laporan Inspeksi/Kerusakan dikunci demi arsip audit.',
      };
    }
  }

  return { can_delete: true, delete_block_reason: null };
}

// Get all bookings for Admin Dashboard (with multi-filter, sort, conflict & delete policy metadata)
export const getBookings = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      search,
      status,
      category,
      venue_id,
      date_from,
      date_to,
      condition,
      sort,
      page,
      limit,
    } = req.query;

    const whereClause: any = {};

    const normalizedStatus = typeof status === 'string' ? status.trim() : 'all';
    if (normalizedStatus && normalizedStatus !== 'all') {
      if (normalizedStatus === 'pending') {
        whereClause.status = { in: ['pending', 'pending_reschedule'] };
      } else {
        whereClause.status = normalizedStatus;
      }
    } else {
      // Exclude unsubmitted drafts from default 'Semua' queue
      whereClause.status = { not: 'draft' };
    }

    const normalizedCategory = typeof category === 'string' ? category.trim() : 'all';
    if (normalizedCategory === 'quick_block') {
      whereClause.booking_code = { startsWith: 'VIP-' };
    } else if (['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial'].includes(normalizedCategory)) {
      whereClause.booking_code = { not: { startsWith: 'VIP-' } };
      whereClause.user = { role: normalizedCategory };
    }

    if (typeof venue_id === 'string' && venue_id.trim() && venue_id !== 'all') {
      whereClause.schedules = { some: { venue_id: venue_id.trim() } };
    }

    if (search) {
      const searchStr = String(search).trim();
      if (searchStr) {
        whereClause.OR = [
          { event_name: { contains: searchStr } },
          { booking_code: { contains: searchStr } },
          { nomor_surat: { contains: searchStr } },
          { user: { name: { contains: searchStr } } },
          { user: { email: { contains: searchStr } } },
          { user: { department_or_faculty: { contains: searchStr } } },
        ];
      }
    }

    const [bookings, allBookingsMeta] = await Promise.all([
      prisma.bookings.findMany({
        where: whereClause,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              department_or_faculty: true,
              kyc_status: true,
              reputation_flag: true,
            },
          },
          schedules: {
            select: {
              id: true,
              venue_id: true,
              venue: { select: { id: true, name: true } },
              bap_status: true,
              bap_signed_at: true,
              status: true,
              usage_type: true,
              start_time: true,
              end_time: true,
              setup_buffer_minutes: true,
              teardown_buffer_minutes: true,
            },
            orderBy: { start_time: 'asc' },
          },
          vendors: true,
          inventories: {
            include: {
              inventory: {
                select: { id: true, item_name: true, unit: true, category: true },
              },
            },
          },
          inspectionReport: {
            select: {
              id: true,
              cleanliness_status: true,
              facility_damage_details: true,
              created_at: true,
            },
          },
          activityLogs: {
            include: {
              actor: { select: { name: true, role: true } },
            },
            orderBy: { timestamp: 'desc' },
          },
        },
        orderBy: { created_at: 'desc' },
      }),
      prisma.bookings.findMany({
        select: {
          id: true,
          booking_code: true,
          status: true,
          event_start_date: true,
          event_end_date: true,
          schedules: { select: { bap_status: true, start_time: true } },
        },
      }),
    ]);

    const todayWitaStr = getTodayWitaDateStr();
    const todayStartMs = toWitaDate(todayWitaStr, '00:00').getTime();

    const statusCountMap: Record<string, number> = {};
    let upcomingApproved = 0;
    let completedBapCount = 0;
    let quickBlockCount = 0;

    for (const meta of allBookingsMeta) {
      statusCountMap[meta.status] = (statusCountMap[meta.status] || 0) + 1;
      if (meta.status !== 'draft' && meta.booking_code.startsWith('VIP-')) {
        quickBlockCount++;
      }
      if (meta.status === 'approved') {
        const hasCompletedBap = meta.schedules.some((s) => s.bap_status === 'COMPLETED');
        if (hasCompletedBap) completedBapCount++;
        const endDateStr = extractWitaDateStr(meta.event_end_date || meta.event_start_date);
        const endMs = endDateStr ? toWitaDate(endDateStr, '23:59').getTime() : 0;
        if (endMs >= todayStartMs) upcomingApproved++;
      }
    }

    const pendingTotal = (statusCountMap['pending'] || 0) + (statusCountMap['pending_reschedule'] || 0);
    const rescheduleTotal = statusCountMap['pending_reschedule'] || 0;
    const approvedTotal = statusCountMap['approved'] || 0;
    const rejectedTotal = statusCountMap['rejected'] || 0;
    const revokedTotal = statusCountMap['revoked'] || 0;
    const canceledTotal = statusCountMap['canceled'] || 0;
    const draftTotal = statusCountMap['draft'] || 0;
    const allTotal = Object.entries(statusCountMap)
      .filter(([st]) => st !== 'draft')
      .reduce((sum, [, n]) => sum + n, 0);

    // Detect venue+time overlaps for pending / pending_reschedule bookings
    const pendingVenueIds = Array.from(
      new Set(
        bookings
          .filter((b) => b.status === 'pending' || b.status === 'pending_reschedule')
          .flatMap((b) => b.schedules.map((s) => s.venue_id))
      )
    );

    const activeSchedules =
      pendingVenueIds.length > 0
        ? await prisma.schedules.findMany({
            where: {
              venue_id: { in: pendingVenueIds },
              status: { in: ['locked', 'confirmed'] },
              booking: { status: { in: ['pending', 'pending_reschedule', 'approved'] } },
            },
            select: {
              venue_id: true,
              start_time: true,
              end_time: true,
              setup_buffer_minutes: true,
              teardown_buffer_minutes: true,
              venue: { select: { name: true } },
              booking: {
                select: {
                  id: true,
                  booking_code: true,
                  event_name: true,
                  status: true,
                  user: { select: { name: true } },
                },
              },
            },
          })
        : [];

    const sevenDaysMs = todayStartMs + 7 * 24 * 60 * 60 * 1000;
    const dateFromStr = typeof date_from === 'string' && isValidDateStr(date_from) ? date_from : null;
    const dateToStr = typeof date_to === 'string' && isValidDateStr(date_to) ? date_to : null;
    const dateFromMs = dateFromStr ? toWitaDate(dateFromStr, '00:00').getTime() : null;
    const dateToMs = dateToStr ? toWitaDate(dateToStr, '23:59').getTime() : null;

    let enrichedBookings = bookings.map((b) => {
      const mapped = mapBookingDocumentUrls(b);
      let conflicting_bookings: Array<{
        id: string;
        booking_code: string;
        event_name: string;
        status: string;
        requester_name: string;
        venue_name: string;
      }> = [];

      if ((b.status === 'pending' || b.status === 'pending_reschedule') && b.schedules.length > 0) {
        const seenConflictIds = new Set<string>();
        for (const mine of b.schedules) {
          const myStart = new Date(mine.start_time).getTime() - (mine.setup_buffer_minutes || 0) * 60000;
          const myEnd = new Date(mine.end_time).getTime() + (mine.teardown_buffer_minutes || 0) * 60000;
          for (const other of activeSchedules) {
            if (other.booking.id === b.id || other.venue_id !== mine.venue_id) continue;
            const oStart = new Date(other.start_time).getTime() - (other.setup_buffer_minutes || 0) * 60000;
            const oEnd = new Date(other.end_time).getTime() + (other.teardown_buffer_minutes || 0) * 60000;
            if (myStart < oEnd && myEnd > oStart && !seenConflictIds.has(other.booking.id)) {
              seenConflictIds.add(other.booking.id);
              conflicting_bookings.push({
                id: other.booking.id,
                booking_code: other.booking.booking_code,
                event_name: other.booking.event_name,
                status: other.booking.status,
                requester_name: other.booking.user?.name || '-',
                venue_name: other.venue?.name || '-',
              });
            }
          }
        }
      }

      const eventSortMs = getBookingEventSortDateMs(b);
      const endDateStr = extractWitaDateStr(b.event_end_date || b.event_start_date);
      const endMs = endDateStr ? toWitaDate(endDateStr, '23:59').getTime() : eventSortMs;
      const isExpiredPending =
        (b.status === 'pending' || b.status === 'pending_reschedule') &&
        endMs !== Number.MAX_SAFE_INTEGER &&
        endMs < todayStartMs;

      const hasCompletedBap = b.schedules.some((s) => s.bap_status === 'COMPLETED');
      const hasInProgressBap = b.schedules.some((s) => s.bap_status === 'IN_PROGRESS');
      const bapOverallStatus = hasCompletedBap
        ? 'COMPLETED'
        : hasInProgressBap
          ? 'IN_PROGRESS'
          : b.schedules.length > 0
            ? 'LOCKED'
            : 'NONE';

      const deletePolicy = evaluateBookingDeletePolicy(b, { allowRevokedWithBap: true });

      return {
        ...mapped,
        is_quick_block: b.booking_code.startsWith('VIP-'),
        is_expired_pending: isExpiredPending,
        bap_overall_status: bapOverallStatus,
        can_delete: deletePolicy.can_delete,
        delete_block_reason: deletePolicy.delete_block_reason,
        conflicting_bookings,
        _event_sort_ms: eventSortMs,
        _end_ms: endMs,
      };
    });

    if (dateFromMs !== null || dateToMs !== null) {
      enrichedBookings = enrichedBookings.filter((b) => {
        const startMs = b._event_sort_ms === Number.MAX_SAFE_INTEGER ? new Date(b.created_at).getTime() : b._event_sort_ms;
        const endMs = b._end_ms === Number.MAX_SAFE_INTEGER ? startMs : b._end_ms;
        if (dateFromMs !== null && endMs < dateFromMs) return false;
        if (dateToMs !== null && startMs > dateToMs) return false;
        return true;
      });
    }

    const normalizedCondition = typeof condition === 'string' ? condition.trim() : 'all';
    if (normalizedCondition && normalizedCondition !== 'all') {
      enrichedBookings = enrichedBookings.filter((b) => {
        switch (normalizedCondition) {
          case 'conflict':
            return b.conflicting_bookings.length > 0;
          case 'vendor_pending':
            return b.external_logistics_status === 'pending' && b.vendors.length === 0;
          case 'bap_completed':
            return b.bap_overall_status === 'COMPLETED';
          case 'bap_pending':
            return b.status === 'approved' && !b.is_quick_block && b.bap_overall_status !== 'COMPLETED';
          case 'expired_pending':
            return b.is_expired_pending;
          case 'upcoming_7d':
            return b._event_sort_ms >= todayStartMs && b._event_sort_ms <= sevenDaysMs;
          default:
            return true;
        }
      });
    }

    const normalizedSort = typeof sort === 'string' ? sort.trim() : 'newest';
    enrichedBookings.sort((a, b) => {
      if (normalizedSort === 'event_asc') {
        return a._event_sort_ms - b._event_sort_ms;
      }
      if (normalizedSort === 'event_desc') {
        return b._event_sort_ms - a._event_sort_ms;
      }
      if (normalizedSort === 'reschedule_first') {
        const aScore = a.status === 'pending_reschedule' ? 0 : a.status === 'pending' ? 1 : 2;
        const bScore = b.status === 'pending_reschedule' ? 0 : b.status === 'pending' ? 1 : 2;
        if (aScore !== bScore) return aScore - bScore;
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    const totalFiltered = enrichedBookings.length;
    const rawLimit = typeof limit === 'string' ? limit.trim() : 'all';
    const parsedLimit = rawLimit === 'all' ? 0 : Math.max(1, Math.min(200, Number.parseInt(rawLimit, 10) || 25));
    const parsedPage = Math.max(1, Number.parseInt(String(page || '1'), 10) || 1);

    const paginated =
      parsedLimit > 0
        ? enrichedBookings.slice((parsedPage - 1) * parsedLimit, parsedPage * parsedLimit)
        : enrichedBookings;

    const cleanData = paginated.map(({ _event_sort_ms, _end_ms, ...rest }) => rest);

    res.status(200).json({
      message: 'Berhasil mengambil daftar booking.',
      summary: {
        all: allTotal,
        pending: pendingTotal,
        reschedule: rescheduleTotal,
        approved: approvedTotal,
        rejected: rejectedTotal,
        revoked: revokedTotal,
        canceled: canceledTotal,
        draft: draftTotal,
        upcoming_approved: upcomingApproved,
        completed_bap: completedBapCount,
        quick_blocks: quickBlockCount,
      },
      pagination: {
        page: parsedLimit > 0 ? parsedPage : 1,
        limit: parsedLimit > 0 ? parsedLimit : totalFiltered,
        total: totalFiltered,
        totalPages: parsedLimit > 0 ? Math.max(1, Math.ceil(totalFiltered / parsedLimit)) : 1,
      },
      data: cleanData,
    });
  } catch (error: any) {
    res.status(500).json({
      error: error.message || 'Terjadi kesalahan saat mengambil daftar booking.'
    });
  }
};

// Reject Booking (Exception Handling)
export const rejectBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const { admin_notes, kasubdit_id } = req.body;
    const actorId = (req as any).user?.id || kasubdit_id;

    if (!actorId || !admin_notes) {
      res.status(400).json({ error: 'kasubdit_id dan admin_notes (catatan penolakan) diperlukan.' });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const existingBooking = await tx.bookings.findUnique({
        where: { id: id as string },
        select: { status: true },
      });

      if (!existingBooking) {
        const err: any = new Error('Pengajuan tidak ditemukan.');
        err.statusCode = 404;
        throw err;
      }

      if (!['pending', 'pending_reschedule'].includes(existingBooking.status)) {
        const err: any = new Error(`Hanya pengajuan berstatus menunggu yang dapat ditolak (status saat ini: ${existingBooking.status}).`);
        err.statusCode = 400;
        throw err;
      }

      const updatedBooking = await tx.bookings.update({
        where: { id: id as string },
        data: { status: 'rejected', admin_notes }
      });

      await tx.schedules.updateMany({
        where: { booking_id: id as string },
        data: { status: 'released' }
      });

      await tx.activityLogs.create({
        data: {
          booking_id: id as string,
          actor_id: actorId,
          action_type: 'REJECTED',
          details: `Kasubdit menolak pengajuan. Catatan: ${admin_notes}`
        }
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'REJECT_BOOKING',
        targetEntity: 'Booking',
        targetId: updatedBooking.id,
        oldValue: existingBooking ? { status: existingBooking.status } : undefined,
        newValue: { status: updatedBooking.status, admin_notes },
        req,
      });

      return updatedBooking;
    });

    await createNotification({
      user_id: result.user_id,
      role_target: 'PENGGUNA',
      title: 'Pengajuan Ditolak',
      message: `Pengajuan ${result.event_name} ditolak. Alasan: ${result.admin_notes}`,
      action_url: '/user/dashboard',
      urgency: 'HIGH',
      email: {
        subject: `Pengajuan Ditolak - ${result.event_name} (${result.booking_code})`,
        headline: 'Pengajuan Penggunaan Fasilitas Ditolak',
        badgeText: 'DITOLAK',
        badgeTone: 'red',
        ctaLabel: 'Lihat Detail di Ruang Kerja Saya',
        details: [
          { label: 'ID Tiket', value: result.booking_code },
          { label: 'Nama Acara', value: result.event_name },
          { label: 'Alasan Penolakan', value: result.admin_notes || '-' },
        ],
      },
    });

    res.status(200).json({ message: 'Booking berhasil ditolak.', data: result });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Terjadi kesalahan saat memproses penolakan.' });
  }
};

// Revoke Booking (Force Majeure)
export const revokeBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const { kasubdit_id, reason } = req.body;
    const actorId = (req as any).user?.id || kasubdit_id;

    if (!actorId) {
      res.status(400).json({ error: 'kasubdit_id diperlukan.' });
      return;
    }

    if (!reason || reason.trim() === '') {
      res.status(400).json({ error: 'Alasan pencabutan (reason) wajib diisi.' });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const existingBooking = await tx.bookings.findUnique({
        where: { id: id as string },
        select: { status: true },
      });

      if (!existingBooking) {
        const err: any = new Error('Pengajuan tidak ditemukan.');
        err.statusCode = 404;
        throw err;
      }

      if (existingBooking.status !== 'approved') {
        const err: any = new Error(`Hanya pengajuan yang sudah disetujui yang dapat dicabut (status saat ini: ${existingBooking.status}).`);
        err.statusCode = 400;
        throw err;
      }

      const updatedBooking = await tx.bookings.update({
        where: { id: id as string },
        data: { status: 'revoked', admin_notes: `Dibatalkan paksa (Force Majeure). Alasan: ${reason}` }
      });

      await tx.schedules.updateMany({
        where: { booking_id: id as string },
        data: { status: 'released', expires_at: null }
      });

      await tx.activityLogs.create({
        data: {
          booking_id: id as string,
          actor_id: actorId,
          action_type: 'REVOKED',
          details: `Kasubdit membatalkan jadwal yang telah disetujui (Force Majeure). Alasan: ${reason}`
        }
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'REVOKE_BOOKING',
        targetEntity: 'Booking',
        targetId: updatedBooking.id,
        oldValue: existingBooking ? { status: existingBooking.status } : undefined,
        newValue: { status: updatedBooking.status, reason },
        req,
      });

      return updatedBooking;
    });

    await createNotification({
      user_id: result.user_id,
      role_target: 'PENGGUNA',
      title: 'Persetujuan Dicabut (Force Majeure)',
      message: `Persetujuan ${result.event_name} terpaksa dicabut. Alasan: ${reason}. Silakan ajukan reschedule.`,
      action_url: '/user/dashboard',
      urgency: 'HIGH',
      email: {
        subject: `Pemberitahuan Pencabutan Izin - ${result.event_name} (${result.booking_code})`,
        headline: 'Persetujuan Acara Dicabut (Force Majeure)',
        badgeText: 'IZIN DICABUT · RESCHEDULE',
        badgeTone: 'red',
        ctaLabel: 'Ajukan Jadwal Pengganti',
        details: [
          { label: 'ID Tiket', value: result.booking_code },
          { label: 'Nama Acara', value: result.event_name },
          { label: 'Alasan', value: reason },
        ],
      },
    });

    await createNotification({
      role_target: 'PENGELOLA',
      title: 'Agenda Dibatalkan (Force Majeure)',
      message: `Persetujuan ${result.event_name} (${result.booking_code}) dicabut. Hentikan persiapan.`,
      action_url: '/pengelola/dashboard',
      urgency: 'HIGH',
    });

    await createNotification({
      role_target: 'AUDITOR',
      title: 'Pencabutan Izin (Force Majeure)',
      message: `Kasubdit mencabut persetujuan acara ${result.event_name} (${result.booking_code}). Alasan: ${reason}`,
      action_url: '/executive',
      urgency: 'HIGH',
    });

    res.status(200).json({ message: 'Persetujuan berhasil dicabut (Force Majeure).', data: result });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Terjadi kesalahan saat mencabut persetujuan.' });
  }
};

function evaluateClientCancelPolicy(booking: {
  status: string;
  booking_code: string;
  event_start_date?: Date | string | null;
  schedules?: Array<{ bap_status?: string; start_time: Date | string }>;
}): { can_cancel: boolean; cancel_block_reason: string | null } {
  if (booking.status === 'pending' || booking.status === 'pending_reschedule') {
    return { can_cancel: true, cancel_block_reason: null };
  }
  if (booking.status === 'approved') {
    if (booking.booking_code.startsWith('VIP-')) {
      return { can_cancel: false, cancel_block_reason: 'Agenda institusi dikelola melalui Kasubdit.' };
    }
    const hasStartedBap = (booking.schedules || []).some(
      (s) => s.bap_status === 'IN_PROGRESS' || s.bap_status === 'COMPLETED'
    );
    if (hasStartedBap) {
      return {
        can_cancel: false,
        cancel_block_reason: 'Pengajuan yang sudah masuk tahap inspeksi/BAP tidak dapat dibatalkan.',
      };
    }
    const nowMs = Date.now();
    const earliestMs =
      booking.schedules && booking.schedules.length > 0
        ? Math.min(...booking.schedules.map((s) => new Date(s.start_time).getTime()))
        : booking.event_start_date
          ? new Date(booking.event_start_date).getTime()
          : Number.MAX_SAFE_INTEGER;
    if (earliestMs <= nowMs) {
      return {
        can_cancel: false,
        cancel_block_reason: 'Jadwal yang sudah berlangsung/berakhir tidak dapat dibatalkan.',
      };
    }
    return { can_cancel: true, cancel_block_reason: null };
  }
  return {
    can_cancel: false,
    cancel_block_reason: `Status ${booking.status} tidak dapat dibatalkan.`,
  };
}

const VALID_VENDOR_CATEGORIES = new Set<string>(Object.values(VendorCategory));

function evaluateVendorEditPolicy(booking: {
  status: string;
  external_logistics_status?: string | null;
  event_start_date?: Date | string | null;
  schedules?: Array<{ usage_type?: string; start_time: Date | string }>;
  vendors?: Array<{ check_in_status?: string | null }>;
}): { can_edit_vendors: boolean; vendor_edit_block_reason: string | null } {
  if (!['pending', 'pending_reschedule', 'approved'].includes(booking.status)) {
    return {
      can_edit_vendors: false,
      vendor_edit_block_reason: 'Data vendor hanya dapat dikelola pada pengajuan aktif (Menunggu/Disetujui).',
    };
  }
  if (booking.external_logistics_status === 'rejected') {
    return {
      can_edit_vendors: false,
      vendor_edit_block_reason: 'Batas waktu pengisian logistik (H-3) telah lewat dan izin vendor ditangguhkan.',
    };
  }
  const hasFieldCheckedIn = (booking.vendors || []).some(
    (v) => v.check_in_status === FieldStatus.DI_LOKASI || v.check_in_status === FieldStatus.SELESAI
  );
  if (hasFieldCheckedIn) {
    return {
      can_edit_vendors: false,
      vendor_edit_block_reason: 'Manifes vendor terkunci karena vendor sudah masuk / selesai check-in di lapangan.',
    };
  }

  const mainSchedules = (booking.schedules || []).filter(
    (s) => s.usage_type === UsageType.main_event_fullday || s.usage_type === UsageType.main_event_halfday
  );
  const earliestMainMs =
    mainSchedules.length > 0
      ? Math.min(...mainSchedules.map((s) => new Date(s.start_time).getTime()))
      : booking.event_start_date
        ? new Date(booking.event_start_date).getTime()
        : null;

  if (earliestMainMs !== null && Number.isFinite(earliestMainMs)) {
    const nowMs = Date.now();
    if (earliestMainMs <= nowMs) {
      return {
        can_edit_vendors: false,
        vendor_edit_block_reason: 'Jadwal acara sudah berlangsung atau berakhir sehingga manifes vendor terkunci.',
      };
    }
    const daysUntilMain = (earliestMainMs - nowMs) / (1000 * 3600 * 24);
    if (booking.status === 'approved' && daysUntilMain <= 3) {
      return {
        can_edit_vendors: false,
        vendor_edit_block_reason: 'Batas pengisian/perubahan manifes vendor (maks. H-3 acara) telah terlewati.',
      };
    }
  }

  return { can_edit_vendors: true, vendor_edit_block_reason: null };
}

// GET My Bookings (For User Dashboard)
export const getMyBookings = async (req: Request, res: Response): Promise<void> => {
  try {
    const user_id = (req as any).user.id;
    const bookings = await prisma.bookings.findMany({
      where: { user_id },
      include: {
        schedules: {
          select: {
            id: true,
            venue_id: true,
            venue: { select: { id: true, name: true } },
            status: true,
            bap_status: true,
            bap_token: true,
            bap_signed_at: true,
            usage_type: true,
            start_time: true,
            end_time: true,
            expires_at: true,
          },
          orderBy: { start_time: 'asc' },
        },
        vendors: true,
        inventories: {
          include: {
            inventory: {
              select: { id: true, item_name: true, unit: true, category: true },
            },
          },
        },
        inspectionReport: {
          select: {
            id: true,
            cleanliness_status: true,
            facility_damage_details: true,
            created_at: true,
          },
        },
        activityLogs: {
          include: {
            actor: { select: { name: true, role: true } },
          },
          orderBy: { timestamp: 'desc' },
        },
      },
      orderBy: { created_at: 'desc' }
    });

    const enriched = bookings.map((b) => {
      const mapped = mapBookingDocumentUrls(b);
      const cancelPolicy = evaluateClientCancelPolicy(b);
      const deletePolicy = evaluateBookingDeletePolicy(b);
      const vendorPolicy = evaluateVendorEditPolicy(b);
      const safeSchedules = mapped.schedules.map((s) => ({
        ...s,
        bap_token:
          s.bap_status === 'IN_PROGRESS' || s.bap_status === 'COMPLETED' ? s.bap_token : null,
      }));
      return {
        ...mapped,
        schedules: safeSchedules,
        can_cancel: cancelPolicy.can_cancel,
        cancel_block_reason: cancelPolicy.cancel_block_reason,
        can_delete: deletePolicy.can_delete,
        delete_block_reason: deletePolicy.delete_block_reason,
        can_edit_vendors: vendorPolicy.can_edit_vendors,
        vendor_edit_block_reason: vendorPolicy.vendor_edit_block_reason,
      };
    });

    res.status(200).json({ message: 'Berhasil.', data: enriched });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /api/bookings/:id/vendors - Complete deferred external vendor manifest from user dashboard
export const updateMyBookingVendors = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const actorId = (req as any).user?.id;
    const rawVendors = req.body?.vendors;

    if (!Array.isArray(rawVendors) || rawVendors.length === 0) {
      res.status(400).json({ error: 'Minimal satu data vendor eksternal wajib diisi.' });
      return;
    }
    if (rawVendors.length > 30) {
      res.status(400).json({ error: 'Maksimal 30 baris vendor eksternal per pengajuan.' });
      return;
    }

    const sanitizedVendors = rawVendors.map((v: any) => ({
      category: typeof v?.category === 'string' ? v.category.trim().toUpperCase() : '',
      name: typeof v?.name === 'string' ? v.name.trim() : '',
      pic_name: typeof v?.pic_name === 'string' ? v.pic_name.trim() : '',
      pic_phone: typeof v?.pic_phone === 'string' ? v.pic_phone.trim() : '',
    }));

    for (const v of sanitizedVendors) {
      if (!v.category || !v.name || !v.pic_name || !v.pic_phone) {
        res.status(400).json({
          error: 'Lengkapi seluruh data vendor (kategori, nama perusahaan, nama PIC, dan no. HP/WA).',
        });
        return;
      }
      if (!VALID_VENDOR_CATEGORIES.has(v.category)) {
        res.status(400).json({ error: `Kategori vendor "${v.category}" tidak valid.` });
        return;
      }
      if (v.name.length > 120 || v.pic_name.length > 120) {
        res.status(400).json({ error: 'Nama perusahaan dan nama PIC maksimal 120 karakter.' });
        return;
      }
      const phoneDigits = v.pic_phone.replace(/\D/g, '');
      if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        res.status(400).json({
          error: `Nomor HP/WA PIC "${v.pic_phone}" tidak valid (harus 8–15 digit angka).`,
        });
        return;
      }
    }

    const existingBooking = await prisma.bookings.findUnique({
      where: { id },
      include: {
        schedules: { orderBy: { start_time: 'asc' } },
        vendors: true,
      },
    });

    if (!existingBooking) {
      res.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
      return;
    }
    if (existingBooking.user_id !== actorId) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengubah logistik pengajuan ini.' });
      return;
    }

    const vendorPolicy = evaluateVendorEditPolicy(existingBooking);
    if (!vendorPolicy.can_edit_vendors) {
      res.status(400).json({
        error: vendorPolicy.vendor_edit_block_reason || 'Manifes vendor tidak dapat diubah saat ini.',
      });
      return;
    }

    const mainSchedules = existingBooking.schedules.filter(
      (s) => s.usage_type === UsageType.main_event_fullday || s.usage_type === UsageType.main_event_halfday
    );
    const gladiSchedule = existingBooking.schedules.find((s) => s.usage_type === UsageType.gladi_timeslot);

    const mainStartDateStr = extractWitaDateStr(existingBooking.event_start_date || mainSchedules[0]?.start_time);
    const mainEndDateStr = extractWitaDateStr(
      existingBooking.event_end_date || mainSchedules[mainSchedules.length - 1]?.end_time || mainStartDateStr
    );
    const actualStartTime = isValidTimeStr(existingBooking.actual_event_start || '')
      ? existingBooking.actual_event_start!
      : '08:00';
    const actualEndTime = isValidTimeStr(existingBooking.actual_event_end || '')
      ? existingBooking.actual_event_end!
      : '17:00';

    const loadingReferenceStart = gladiSchedule
      ? new Date(gladiSchedule.start_time)
      : mainStartDateStr
        ? toWitaDate(mainStartDateStr, actualStartTime)
        : new Date();
    const actualEventEndObj = mainEndDateStr ? toWitaDate(mainEndDateStr, actualEndTime) : new Date();

    const { vendorSchedules } = computeVendorSchedulesAndBuffers({
      vendors: sanitizedVendors,
      gladiStartObj: loadingReferenceStart,
      actualEventEndObj,
      teardownReferenceEndObj: actualEventEndObj,
    });

    const hadPreviousVendors = existingBooking.vendors.length > 0;

    const updated = await prisma.$transaction(async (tx) => {
      await tx.bookingVendors.deleteMany({ where: { booking_id: id } });
      await tx.bookingVendors.createMany({
        data: vendorSchedules.map((v) => ({
          booking_id: id,
          ...v,
        })),
      });

      const booking = await tx.bookings.update({
        where: { id },
        data: { external_logistics_status: 'submitted' },
        include: { vendors: true },
      });

      await tx.activityLogs.create({
        data: {
          booking_id: id,
          actor_id: actorId,
          action_type: 'VENDORS_UPDATED',
          details: hadPreviousVendors
            ? `Pemohon memperbarui manifes menjadi ${vendorSchedules.length} vendor logistik eksternal melalui Ruang Kerja Saya.`
            : `Pemohon melengkapi manifes ${vendorSchedules.length} vendor logistik eksternal melalui Ruang Kerja Saya.`,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'UPDATE_BOOKING_VENDORS',
        targetEntity: 'Booking',
        targetId: id,
        oldValue: {
          external_logistics_status: existingBooking.external_logistics_status,
          vendor_count: existingBooking.vendors.length,
        },
        newValue: {
          external_logistics_status: 'submitted',
          vendor_count: vendorSchedules.length,
          vendors: sanitizedVendors.map((v) => ({ category: v.category, name: v.name })),
        },
        req,
      });

      return booking;
    });

    await createNotification({
      role_target: 'PENGELOLA',
      title: hadPreviousVendors ? 'Manifes Vendor Diperbarui' : 'Manifes Vendor Dilengkapi',
      message: `Pemohon ${existingBooking.event_name} (${existingBooking.booking_code}) telah ${hadPreviousVendors ? 'memperbarui' : 'melengkapi'} ${vendorSchedules.length} data vendor.`,
      action_url: '/pengelola/dashboard',
      urgency: 'MEDIUM',
    });

    res.status(200).json({
      message: 'Data vendor eksternal berhasil disimpan.',
      data: updated,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal menyimpan data vendor.' });
  }
};

// GET Authorized Booking Document PDF (proposal | recommendation)
export const getBookingDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const docType = String(req.params.docType);
    const authUser = (req as any).user;

    if (docType !== 'proposal' && docType !== 'recommendation') {
      res.status(400).json({ error: 'Tipe dokumen tidak valid.' });
      return;
    }

    const booking = await prisma.bookings.findUnique({
      where: { id },
      select: { id: true, user_id: true, document_url: true, recommendation_letter_url: true },
    });

    if (!booking) {
      res.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
      return;
    }

    const allowedStaffRoles = ['kasubdit', 'pengelola', 'auditor', 'it_admin'];
    if (!authUser || (!allowedStaffRoles.includes(authUser.role) && booking.user_id !== authUser.id)) {
      res.status(403).json({ error: 'Akses ditolak. Anda tidak memiliki izin melihat dokumen ini.' });
      return;
    }

    const rawDocRef = docType === 'proposal' ? booking.document_url : booking.recommendation_letter_url;
    if (!rawDocRef) {
      res.status(404).json({ error: 'Berkas dokumen tidak dilampirkan.' });
      return;
    }

    const safeFilename = path.basename(rawDocRef);

    // 1. Primary lookup: MySQL BookingDocuments table (persists across container redeploys)
    const dbDoc = await getProposalDocFromDb(prisma, rawDocRef);
    if (dbDoc) {
      res.setHeader('Content-Type', dbDoc.mimeType || 'application/pdf');
      res.setHeader('Content-Length', String(dbDoc.buffer.length));
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${dbDoc.filename.replace(/"/g, '')}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(dbDoc.buffer);
      return;
    }

    // 2. Legacy disk fallback (local dev / pre-migration files)
    const privatePath = path.join(PRIVATE_PROPOSALS_DIR, safeFilename);
    const legacyPublicPath = path.join(PUBLIC_UPLOAD_DIR, safeFilename);

    let resolvedPath: string | null = null;
    if (fs.existsSync(privatePath)) {
      resolvedPath = privatePath;
    } else if (rawDocRef.startsWith('/uploads/') && fs.existsSync(legacyPublicPath)) {
      resolvedPath = legacyPublicPath;
    }

    if (!resolvedPath) {
      res.status(404).json({ error: 'File dokumen tidak ditemukan di penyimpanan server.' });
      return;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(resolvedPath);
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat dokumen pengajuan.' });
  }
};

function resolveUnhasLogoPath(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../assets/images/logo-unhas.png'),
    path.resolve(__dirname, '../../assets/logo-unhas.png'),
    path.resolve(process.cwd(), 'backend/assets/images/logo-unhas.png'),
    path.resolve(process.cwd(), 'assets/images/logo-unhas.png'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function formatPdfWitaDate(value: string | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  });
}

function formatPdfWitaTime(value: string | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Makassar',
  });
}

function formatPdfWitaDateTimeShort(value: string | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  })} ${formatPdfWitaTime(d)} WITA`;
}

function getFallbackInstansiLabel(role?: string | null): string {
  switch (role) {
    case 'umum_komersial':
      return 'Eksternal / Event Organizer';
    case 'internal_institusi':
      return 'Unit Internal Universitas Hasanuddin';
    case 'fakultas':
      return 'Fakultas / Unit Kerja Unhas';
    case 'mahasiswa':
      return 'Organisasi Mahasiswa Unhas';
    default:
      return '-';
  }
}

export const drawKopSurat = (doc: any) => {
  const startY = 44;
  const marginX = 50;
  const docWidth = 595.28; // Lebar A4
  const endX = docWidth - marginX;
  const logoWidth = 52;
  const logoHeight = logoWidth * 1.1949; // Proporsi asli logo-unhas.png (857x1024 -> ~62.1 pt)
  const midY = startY + logoHeight / 2;

  // 1. Render Logo (Blok Kiri)
  const logoPath = resolveUnhasLogoPath();
  if (logoPath) {
    try {
      doc.image(logoPath, marginX, startY, { width: logoWidth });
    } catch {
      // Fallback jika gagal membaca gambar
    }
  }

  // 2. Render Identitas (Blok Tengah-Kiri, diseimbangkan vertikal terhadap tinggi logo)
  const textStartX = marginX + logoWidth + 14;
  const textWidth = 245;
  const midBlockHeight = 45;
  const midStartY = Math.round(midY - midBlockHeight / 2);

  doc.font('Helvetica').fontSize(10).fillColor('#000000');
  doc.text('KEMENTERIAN PENDIDIKAN TINGGI, SAINS,', textStartX, midStartY, {
    width: textWidth,
    align: 'left',
    lineGap: 1.5,
  });
  doc.text('DAN TEKNOLOGI', textStartX, doc.y + 1, {
    width: textWidth,
    align: 'left',
    lineGap: 1.5,
  });

  doc.font('Helvetica-Bold').fontSize(14);
  doc.text('UNIVERSITAS HASANUDDIN', textStartX, doc.y + 2, {
    width: textWidth,
    align: 'left',
  });

  // 3. Render Alamat (Blok Kanan, diseimbangkan vertikal terhadap tinggi logo)
  const addressStartX = 355;
  const addressWidth = endX - addressStartX;
  const addrBlockHeight = 46;
  const addrStartY = Math.round(midY - addrBlockHeight / 2);

  doc.font('Helvetica').fontSize(8.5);
  doc.text('Jalan Perintis Kemerdekaan Km. 10', addressStartX, addrStartY, {
    width: addressWidth,
    align: 'right',
    lineGap: 1.5,
  });
  doc.text('Tamalanrea, Makassar 90245', addressStartX, doc.y, {
    width: addressWidth,
    align: 'right',
    lineGap: 1.5,
  });
  doc.text('e-mail: office@unhas.ac.id', addressStartX, doc.y, {
    width: addressWidth,
    align: 'right',
    lineGap: 1.5,
  });
  doc.text('Laman: www.unhas.ac.id', addressStartX, doc.y, {
    width: addressWidth,
    align: 'right',
  });

  // 4. Render Garis Pembatas Ganda Resmi dengan jarak bernapas di bawah logo & teks
  const lineY = Math.ceil(startY + logoHeight + 10); // ~116 pt
  doc.moveTo(marginX, lineY).lineTo(endX, lineY).lineWidth(2).stroke('#000000');
  doc.moveTo(marginX, lineY + 3).lineTo(endX, lineY + 3).lineWidth(0.8).stroke('#000000');

  doc.lineWidth(1).fillColor('#000000');
  doc.y = lineY + 20;
};

// Generate PDF
export const getPdfBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id;
    const user = (req as any).user;

    const booking = (await prisma.bookings.findUnique({
      where: { id: id as string },
      include: {
        user: true,
        schedules: {
          include: { venue: { select: { id: true, name: true } } },
          orderBy: { start_time: 'asc' },
        },
        vendors: true,
        inventories: {
          include: { inventory: true },
        },
      },
    })) as any;

    const sopSetting = await prisma.settings.findUnique({ where: { key: 'sop_text' } });
    const sopText = sopSetting ? sopSetting.value : 'SOP tidak tersedia.';

    if (!booking) {
      res.status(404).json({ error: 'Data tidak ditemukan.' });
      return;
    }

    if (user.role !== 'kasubdit' && user.role !== 'pengelola' && booking.user_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }

    if (booking.status !== 'approved') {
      res.status(400).json({ error: 'Surat izin hanya tersedia jika disetujui.' });
      return;
    }

    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Surat_Izin_${booking.booking_code}.pdf"`);
    doc.pipe(res);

    // Kop Surat
    drawKopSurat(doc);

    // Judul & Nomor Surat
    doc.fontSize(13.5).font('Helvetica-Bold').text('SURAT IZIN PENGGUNAAN FASILITAS', 50, doc.y + 4, { align: 'center', width: 495 });
    doc.fontSize(10.5).font('Helvetica').text(`Nomor: ${booking.nomor_surat || booking.booking_code}`, 50, doc.y + 2, { align: 'center', width: 495 });
    doc.moveDown(1.8);

    doc.fontSize(10.5).font('Helvetica').text(
      'Berdasarkan evaluasi sistem Baruga Reserve dan persetujuan Pimpinan, dengan ini memberikan izin kepada:',
      50,
      doc.y,
      { align: 'justify', width: 495 }
    );
    doc.moveDown(0.8);

    const instansi =
      booking.user?.department_or_faculty && String(booking.user.department_or_faculty).trim()
        ? String(booking.user.department_or_faculty).trim()
        : getFallbackInstansiLabel(booking.user?.role);

    const venueNames = Array.from(
      new Set(
        (booking.schedules || [])
          .map((s: any) => s?.venue?.name)
          .filter((n: unknown): n is string => typeof n === 'string' && n.trim().length > 0)
      )
    );
    const venueDisplay = venueNames.length > 0 ? venueNames.join(', ') : 'Gedung Baruga A.P. Pettarani';

    const labelX = 65;
    const colonX = 205;
    const valueX = 218;
    const valueWidth = 327;

    const writeFieldRow = (label: string, value: string, extraGap = 5) => {
      const y = doc.y;
      doc.font('Helvetica').fontSize(10.5).text(label, labelX, y, { width: colonX - labelX - 5 });
      doc.text(':', colonX, y);
      doc.text(value, valueX, y, { width: valueWidth });
      doc.y = Math.max(doc.y, y + 14) + extraGap;
    };

    writeFieldRow('Nama Pemohon', booking.user?.name || '-');
    writeFieldRow('Asal Instansi', instansi);

    doc.moveDown(0.6);
    doc.font('Helvetica').fontSize(10.5).text(
      `Untuk menggunakan fasilitas ${venueDisplay} dengan rincian kegiatan sebagai berikut:`,
      50,
      doc.y,
      { align: 'justify', width: 495 }
    );
    doc.moveDown(0.8);

    writeFieldRow('Nama Acara', booking.event_name || '-');
    writeFieldRow('Fasilitas', venueDisplay);
    writeFieldRow('ID Tiket', booking.booking_code || '-');

    // Jadwal Gladi & Hari H (WITA eksplisit)
    const gladi = booking.schedules.find((s: any) => s.usage_type === 'gladi_timeslot');
    const mainSchedules = booking.schedules.filter(
      (s: any) => s.usage_type === 'main_event_fullday' || s.usage_type === 'main_event_halfday'
    );
    mainSchedules.sort((a: any, b: any) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());

    const teksGladi = gladi
      ? `${formatPdfWitaDate(gladi.start_time)} (${formatPdfWitaTime(gladi.start_time)} - ${formatPdfWitaTime(gladi.end_time)} WITA)`
      : 'Tidak Ada / Persiapan di Hari H';
    writeFieldRow('Jadwal Gladi', teksGladi);

    if (mainSchedules.length > 0 || booking.event_start_date) {
      const actualStart = booking.actual_event_start || '08:00';
      const actualEnd = booking.actual_event_end || '17:00';

      const startD = mainSchedules.length > 0 ? new Date(mainSchedules[0].start_time) : new Date(booking.event_start_date);
      const endD =
        mainSchedules.length > 0
          ? new Date(mainSchedules[mainSchedules.length - 1].start_time)
          : booking.event_end_date
            ? new Date(booking.event_end_date)
            : startD;

      const isSameDay = extractWitaDateStr(startD) === extractWitaDateStr(endD);
      const hariHStr = isSameDay
        ? `${formatPdfWitaDate(startD)} (Blokir Penuh) | Acara: ${actualStart} - ${actualEnd} WITA`
        : `${formatPdfWitaDate(startD)} s/d ${formatPdfWitaDate(endD)} (${actualStart} - ${actualEnd} WITA)`;

      writeFieldRow('Jadwal Hari H', hariHStr);
    }

    // Sinkronisasi Status Logistik Eksternal (Halaman 1 <-> Lampiran I)
    const hasLogistik = booking.vendors && booking.vendors.length > 0;
    const extStatus = booking.external_logistics_status;
    let logisticsSummary = 'TIDAK MENGGUNAKAN VENDOR EKSTERNAL';
    if (hasLogistik) {
      logisticsSummary = `DIIZINKAN (${booking.vendors.length} vendor — Lihat Lampiran I)`;
    } else if (extStatus === 'pending') {
      logisticsSummary = 'TERTUNDA (Menunggu Pengisian Data Vendor Maks. H-3)';
    } else if (extStatus === 'rejected') {
      logisticsSummary = 'DITOLAK / DITANGGUHKAN (Melewati Batas H-3)';
    }
    writeFieldRow('Izin Logistik Eksternal', logisticsSummary);

    if (booking.inventories && booking.inventories.length > 0) {
      const invSummary = booking.inventories
        .map((bi: any) => `${bi.quantity_borrowed} ${bi.inventory?.unit || 'unit'} ${bi.inventory?.item_name || '-'}`)
        .join(', ');
      writeFieldRow('Inventaris Ekstra', invSummary);
    }

    doc.moveDown(1);
    doc.fontSize(10).font('Helvetica').text(
      'Ketentuan: Seluruh tata tertib, batas kapasitas fasilitas, dan mitigasi risiko berlaku sesuai Standar Operasional Prosedur (Lampiran II) sistem Baruga Reserve.',
      50,
      doc.y,
      { align: 'justify', width: 495 }
    );

    // Titimangsa & Blok Otorisasi Digital (WITA)
    doc.moveDown(1.8);
    const signBlockX = 325;
    const signBlockWidth = 220;
    const currentFormattedDate = formatPdfWitaDate(new Date());
    doc.fontSize(10.5).text(`Makassar, ${currentFormattedDate}`, signBlockX, doc.y, { width: signBlockWidth });
    doc.moveDown(0.4);
    doc.text('Kepala Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan,', signBlockX, doc.y, {
      width: signBlockWidth,
      align: 'left',
    });

    // QR Code Verification -> Real /track/:code endpoint
    const cleanFrontendUrl = FRONTEND_URL.replace(/\/$/, '');
    const trackUrl = `${cleanFrontendUrl}/track/${encodeURIComponent(booking.booking_code)}`;
    const qrBuffer = await QRCode.toBuffer(trackUrl, { width: 82 });

    const qrY = doc.y + 8;
    doc.image(qrBuffer, signBlockX + 12, qrY, { width: 78 });
    doc.fontSize(7.5).font('Helvetica-Oblique').fillColor('#475569').text(
      'Pindai QR untuk verifikasi\nkeabsahan dokumen',
      signBlockX + 98,
      qrY + 24,
      { width: 120 }
    );
    doc.fillColor('#000000');

    // Klausul Keabsahan Digital Footer (dipastikan aman di atas margin bawah A4 791.89 pt)
    const footerLineY = doc.page.height - 92;
    doc.moveTo(50, footerLineY).lineTo(doc.page.width - 50, footerLineY).lineWidth(0.5).stroke('#cbd5e1');
    doc.lineWidth(1).fillColor('#475569').fontSize(8).font('Helvetica-Oblique').text(
      'Dokumen ini diterbitkan secara otomatis oleh sistem Baruga Reserve dan telah disetujui secara elektronik oleh Kepala Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan Universitas Hasanuddin.',
      50,
      doc.page.height - 84,
      { align: 'center', width: doc.page.width - 100 }
    );
    doc.fillColor('#000000');

    // LAMPIRAN I: Manifesto Logistik
    if (hasLogistik || extStatus === 'rejected' || extStatus === 'pending') {
      doc.addPage();
      drawKopSurat(doc);

      doc.fontSize(12).font('Helvetica-Bold').text('LAMPIRAN I: MANIFESTO LOGISTIK & GATEPASS VENDOR', 50, doc.y, { align: 'center', width: 495 });
      doc.fontSize(9.5).font('Helvetica').text(
        `Nomor Surat: ${booking.nomor_surat || '-'} | ID Tiket: ${booking.booking_code} | Acara: ${booking.event_name}`,
        50,
        doc.y + 3,
        { align: 'center', width: 495 }
      );
      doc.moveDown(2.2);

      if (extStatus === 'rejected') {
        doc.fontSize(13).font('Helvetica-Bold').fillColor('red').text('IZIN LOGISTIK EKSTERNAL: DITOLAK (Melewati Batas Waktu H-3)', 50, doc.y, { align: 'center', width: 495 });
        doc.fillColor('black');
        doc.moveDown(1.5);
        doc.fontSize(10).font('Helvetica').text(
          'Pemohon belum melengkapi daftar manifes logistik hingga batas waktu H-3. Akses kendaraan vendor tidak diizinkan memasuki area loading.',
          50,
          doc.y,
          { align: 'center', width: 495 }
        );
      } else if (extStatus === 'pending') {
        doc.fontSize(13).font('Helvetica-Bold').fillColor('#b45309').text('IZIN LOGISTIK EKSTERNAL: TERTUNDA (Menunggu Data Vendor)', 50, doc.y, { align: 'center', width: 495 });
        doc.fillColor('black');
        doc.moveDown(1.5);
        doc.fontSize(10).font('Helvetica').text(
          'Pemohon belum melengkapi daftar manifes vendor eksternal. Silakan lengkapi data vendor melalui menu Ruang Kerja Saya (maks. H-3), lalu unduh ulang Surat Izin ini agar daftar Gatepass Vendor tercantum.',
          50,
          doc.y,
          { align: 'center', width: 495 }
        );
      } else {
        const table = {
          headers: [
            { label: 'Kategori', property: 'category', width: 80, renderer: null },
            { label: 'Nama Vendor & PIC', property: 'vendor', width: 155, renderer: null },
            { label: 'Jadwal Masuk & Keluar (WITA)', property: 'schedule', width: 150, renderer: null },
            { label: 'Paraf & Jam Tiba Aktual', property: 'paraf', width: 110, renderer: null },
          ],
          datas: booking.vendors.map((v: any) => ({
            category: String(v.vendor_category || '').replace(/_/g, ' '),
            vendor: `${v.vendor_name}\nPIC: ${v.pic_name}\n(${v.pic_phone})`,
            schedule: `Masuk: ${formatPdfWitaDateTimeShort(v.loading_start)}\nKeluar: ${formatPdfWitaDateTimeShort(v.unloading_end)}`,
            paraf: '',
          })),
        };

        await (doc as any).table(table, {
          prepareHeader: () => doc.font('Helvetica-Bold').fontSize(9.5),
          prepareRow: () => doc.font('Helvetica').fontSize(8.5),
        });

        doc.moveDown(2);
        const boxY = doc.y;
        doc.rect(50, boxY, 495, 60).stroke();
        doc.fontSize(9).font('Helvetica-Oblique').text(
          'Peringatan Keamanan: Satuan Pengamanan (Satpam) dan Pengelola Baruga A.P. Pettarani Universitas Hasanuddin memiliki kewenangan penuh untuk menolak akses masuk logistik apabila identitas PIC/Vendor tidak sesuai dengan manifesto ini, atau apabila armada vendor tiba sebelum Jendela Waktu Masuk (Loading) yang telah ditetapkan oleh sistem.',
          60,
          boxY + 10,
          { width: 475, align: 'justify' }
        );
      }
    }

    // LAMPIRAN II: SOP dan Deklarasi
    doc.addPage();
    drawKopSurat(doc);

    doc.fontSize(12).font('Helvetica-Bold').text('LAMPIRAN II: STANDAR OPERASIONAL PROSEDUR & DEKLARASI PERSETUJUAN', 50, doc.y, { align: 'center', width: 495 });
    doc.fontSize(9.5).font('Helvetica').text(
      `Nomor Surat: ${booking.nomor_surat || '-'} | ID Tiket: ${booking.booking_code}`,
      50,
      doc.y + 3,
      { align: 'center', width: 495 }
    );
    doc.moveDown(2);

    doc.fontSize(11).font('Helvetica-Bold').text('STANDAR OPERASIONAL PROSEDUR (SOP)', 50, doc.y, { align: 'center', width: 495 });
    doc.moveDown(1);

    const lines = sopText.split('\n');
    lines.forEach((line: string) => {
      let trimmed = line.trim();
      if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
        doc.moveDown(0.5);
        return;
      }

      let isBold = false;
      let isCenter = false;

      if (trimmed.startsWith('# ')) {
        isBold = true;
        isCenter = true;
        doc.fontSize(12);
        trimmed = trimmed.replace('# ', '');
      } else if (trimmed.startsWith('## ')) {
        isBold = true;
        isCenter = true;
        doc.fontSize(11);
        trimmed = trimmed.replace('## ', '');
      } else if (trimmed.startsWith('### ')) {
        isBold = true;
        doc.fontSize(10);
        trimmed = trimmed.replace('### ', '');
      } else if (trimmed.startsWith('**') && trimmed.endsWith('**')) {
        isBold = true;
        doc.fontSize(10);
        trimmed = trimmed.replace(/\*\*/g, '');
      } else if (/^[A-Z]\.\s/.test(trimmed)) {
        isBold = true;
        isCenter = true;
        doc.fontSize(11);
      } else if (/^Pasal\s\d+/i.test(trimmed)) {
        isBold = true;
        isCenter = true;
        doc.fontSize(10);
      } else {
        doc.fontSize(10);
      }

      trimmed = trimmed.replace(/\*\*/g, '');

      let currentX = 50;
      let textWidth = 495;

      if (/^[a-z]\.\s/.test(trimmed) || /^\-\s/.test(trimmed)) {
        currentX = 80;
        textWidth = 465;
      } else if (/^\d+\.\s/.test(trimmed)) {
        currentX = 65;
        textWidth = 480;
      }

      if (trimmed !== '') {
        const alignType = isCenter ? 'center' : 'justify';
        if (isBold) {
          doc.font('Helvetica-Bold').text(trimmed, currentX, doc.y, { align: alignType, width: textWidth });
        } else {
          doc.font('Helvetica').text(trimmed, currentX, doc.y, { align: alignType, width: textWidth });
        }
      }
      doc.moveDown(0.2);
    });
    doc.moveDown(2);

    if (doc.y > doc.page.height - 150) {
      doc.addPage();
      drawKopSurat(doc);
    }

    const boxY2 = doc.y;
    doc.rect(50, boxY2, 495, 88).stroke();

    doc.fontSize(9).font('Helvetica-Bold').text('DEKLARASI PERSETUJUAN HUKUM (DIGITAL CONSENT)', 60, boxY2 + 10);
    doc.moveDown(0.5);

    doc.font('Helvetica-Oblique').text(
      `Saya, ${booking.user?.name || 'Pemohon'}, menyatakan telah membaca, memahami, dan menyetujui seluruh Standar Operasional Prosedur (SOP) serta bersedia menanggung konsekuensi hukum atas pelanggaran aturan di atas.`,
      60,
      doc.y,
      { width: 475, align: 'justify' }
    );

    doc.moveDown(1);
    const consentTimestamp = booking.sop_agreed_at || booking.created_at;
    const formattedConsentDate = `${formatPdfWitaDate(consentTimestamp)} pukul ${formatPdfWitaTime(consentTimestamp)} WITA`;
    const tzFormat = booking.sop_agreed_at
      ? formattedConsentDate
      : `${formattedConsentDate} (Pengajuan Awal)`;
    doc.font('Helvetica').text(`Disetujui secara elektronik melalui sistem Baruga Reserve pada: ${tzFormat}.`, 60, doc.y);

    doc.end();
  } catch (error: any) {
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
};

// Track Booking (Public Endpoint with optional session ownership flags)
export const trackBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const rawCode = req.query.code || req.params.bookingCode;
    const bookingCode = typeof rawCode === 'string' ? rawCode.trim() : '';

    if (!bookingCode) {
      res.status(400).json({ error: 'Kode tiket atau nomor surat wajib diisi.' });
      return;
    }

    const booking = await prisma.bookings.findFirst({
      where: {
        OR: [
          { booking_code: bookingCode },
          { nomor_surat: bookingCode },
        ],
      },
      select: {
        id: true,
        user_id: true,
        booking_code: true,
        event_name: true,
        status: true,
        admin_notes: true,
        created_at: true,
        nomor_surat: true,
        event_start_date: true,
        event_end_date: true,
        actual_event_start: true,
        actual_event_end: true,
        schedules: {
          select: {
            id: true,
            usage_type: true,
            start_time: true,
            end_time: true,
            status: true,
            venue: { select: { id: true, name: true } },
          },
          orderBy: { start_time: 'asc' },
        },
      },
    });

    if (!booking) {
      res.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
      return;
    }

    const authUser = (req as any).user as { id: string; role: string } | undefined;
    const isOwner = Boolean(authUser && authUser.id === booking.user_id);
    const canDownloadPdf =
      booking.status === 'approved' &&
      Boolean(isOwner || authUser?.role === 'kasubdit' || authUser?.role === 'pengelola');
    const canReschedule = booking.status === 'revoked' && isOwner;

    const { user_id: _omittedUserId, ...publicBooking } = booking;

    res.status(200).json({
      data: {
        ...publicBooking,
        can_download_pdf: canDownloadPdf,
        can_reschedule: canReschedule,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /api/bookings/:id/reschedule
export const rescheduleBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const authUser = (req as any).user;
    const actorId = authUser?.id;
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
      pending_vendor_submission,
      event_name,
      event_description,
      whatsapp_number,
    } = req.body;

    const existingBooking = await prisma.bookings.findUnique({ where: { id } });
    if (!existingBooking) {
      res.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
      return;
    }
    if (existingBooking.user_id !== actorId) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengubah jadwal pengajuan ini.' });
      return;
    }
    if (existingBooking.status !== 'revoked') {
      res.status(400).json({ error: 'Jadwal pengganti (Reschedule) hanya dapat diajukan untuk pengajuan berstatus Dicabut (Force Majeure).' });
      return;
    }

    if (!main_event_venue_id) {
      res.status(400).json({ error: 'Fasilitas pengganti wajib dipilih.' });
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

    const mainStartDateStr = extractWitaDateStr(main_event_start_date || main_event_start);
    const mainEndDateStr = extractWitaDateStr(main_event_end_date || main_event_end || main_event_start_date || main_event_start);
    if (!mainStartDateStr || !mainEndDateStr || mainEndDateStr < mainStartDateStr) {
      res.status(400).json({ error: 'Rentang tanggal Hari H pengganti tidak valid.' });
      return;
    }
    if (mainStartDateStr < getTodayWitaDateStr()) {
      res.status(400).json({ error: 'Tanggal Hari H pengganti tidak boleh di masa lalu.' });
      return;
    }

    const monthsAhead = computeLeadMonthsWita(mainStartDateStr);
    if (authUser?.role === 'kasubdit') {
      if (monthsAhead > 12) {
        res.status(403).json({ error: 'Batas maksimal pemesanan institusi adalah 12 bulan ke depan.' });
        return;
      }
    } else if (['fakultas', 'internal_institusi', 'umum_komersial'].includes(authUser?.role || '')) {
      if (monthsAhead > 6) {
        res.status(403).json({ error: 'Batas maksimal pemesanan untuk kategori Anda adalah 6 bulan ke depan.' });
        return;
      }
    } else if (monthsAhead > 3) {
      res.status(403).json({ error: 'Batas maksimal pemesanan mahasiswa adalah 3 bulan ke depan.' });
      return;
    }

    const isPendingVendorRequested = Boolean(pending_vendor_submission);
    if (isPendingVendorRequested && computeDaysUntilWitaDate(mainStartDateStr) <= 3) {
      res.status(400).json({
        error: 'Hari H pengganti kurang dari atau sama dengan 3 hari (H-3). Detail vendor eksternal wajib diisi sekarang.',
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

    const nextEventName =
      typeof event_name === 'string' && event_name.trim()
        ? event_name.trim().slice(0, 200)
        : existingBooking.event_name;
    const nextEventDesc =
      typeof event_description === 'string'
        ? event_description.trim().slice(0, 1000) || null
        : existingBooking.event_description;
    const cleanWhatsapp =
      typeof whatsapp_number === 'string' && whatsapp_number.trim()
        ? whatsapp_number.replace(/\D/g, '')
        : existingBooking.whatsapp_number || '';
    if (cleanWhatsapp && (cleanWhatsapp.length < 9 || cleanWhatsapp.length > 15)) {
      res.status(400).json({ error: 'Nomor WhatsApp aktif panitia harus terdiri dari 9–15 digit angka.' });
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
        res.status(400).json({ error: 'Format tanggal Gladi Resik pengganti tidak valid.' });
        return;
      }
      const todayWita = getTodayWitaDateStr();
      if (rDateStr < todayWita) {
        res.status(400).json({ error: 'Tanggal Gladi Resik pengganti tidak boleh di masa lalu.' });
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
        res.status(400).json({ error: 'Tanggal Gladi Resik harus sebelum Hari H.' });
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

    const mainEventAbsoluteEndWithBuffer = new Date(mainEventAbsoluteEnd.getTime() + finalMainTeardownBuffer * 60000);
    const gladiAbsoluteStart = gladiStartObj
      ? new Date(gladiStartObj.getTime() - finalGladiSetupBuffer * 60000)
      : null;
    const gladiAbsoluteEnd = gladiEndObj
      ? new Date(gladiEndObj.getTime() + finalGladiTeardownBuffer * 60000)
      : null;

    const result = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const mainEventConflict = await tx.$queryRaw`
        SELECT COUNT(*) as count
        FROM Schedules
        WHERE venue_id = ${main_event_venue_id}
          AND (
            status IN ('locked', 'confirmed')
            OR (status = 'locked_temporary' AND (expires_at IS NULL OR expires_at > ${now}))
          )
          AND booking_id != ${id}
          AND (DATE_SUB(start_time, INTERVAL setup_buffer_minutes MINUTE) < ${mainEventAbsoluteEndWithBuffer})
          AND (DATE_ADD(end_time, INTERVAL teardown_buffer_minutes MINUTE) > ${mainEventAbsoluteStart})
      `;

      if (Number((mainEventConflict as any)[0].count) > 0) {
        const err: any = new Error('Jadwal Hari H tidak tersedia atau berbenturan dengan waktu logistik acara lain.');
        err.statusCode = 409;
        throw err;
      }

      if (gladiStartObj && gladiEndObj && gladiAbsoluteStart && gladiAbsoluteEnd && rehearsalVenueId) {
        const rehearsalConflict = await tx.$queryRaw`
          SELECT COUNT(*) as count
          FROM Schedules
          WHERE venue_id = ${rehearsalVenueId}
            AND (
              status IN ('locked', 'confirmed')
              OR (status = 'locked_temporary' AND (expires_at IS NULL OR expires_at > ${now}))
            )
            AND booking_id != ${id}
            AND (DATE_SUB(start_time, INTERVAL setup_buffer_minutes MINUTE) < ${gladiAbsoluteEnd})
            AND (DATE_ADD(end_time, INTERVAL teardown_buffer_minutes MINUTE) > ${gladiAbsoluteStart})
        `;

        if (Number((rehearsalConflict as any)[0].count) > 0) {
          const err: any = new Error('Jadwal Gladi Resik tidak tersedia atau berbenturan dengan waktu logistik acara lain.');
          err.statusCode = 409;
          throw err;
        }
      }

      const nextLogisticsStatus = isPendingVendorRequested
        ? 'pending'
        : sanitizedVendors.length > 0
          ? 'submitted'
          : 'not_required';

      const booking = await tx.bookings.update({
        where: { id },
        data: {
          event_name: nextEventName,
          event_description: nextEventDesc,
          ...(cleanWhatsapp ? { whatsapp_number: cleanWhatsapp } : {}),
          event_start_date: mainEventAbsoluteStart,
          event_end_date: mainEventAbsoluteEnd,
          actual_event_start: actualStartStr,
          actual_event_end: actualEndStr,
          external_logistics_status: nextLogisticsStatus,
          status: 'pending_reschedule',
        },
      });

      await tx.bookingVendors.deleteMany({ where: { booking_id: id } });
      await tx.schedules.deleteMany({ where: { booking_id: id } });

      const schedulesData: any[] = mainDateStrings.map((dStr, idx) => ({
        booking_id: booking.id,
        venue_id: main_event_venue_id,
        usage_type: UsageType.main_event_fullday,
        start_time: toWitaDate(dStr, '00:01'),
        end_time: toWitaDate(dStr, '23:59'),
        setup_buffer_minutes: 0,
        teardown_buffer_minutes: idx === mainDateStrings.length - 1 ? finalMainTeardownBuffer : 0,
        status: 'locked',
        expires_at: null,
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
          status: 'locked',
          expires_at: null,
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

      await tx.activityLogs.create({
        data: {
          booking_id: id,
          actor_id: actorId,
          action_type: 'RESCHEDULED',
          details: `Pemohon mengajukan jadwal pengganti (${mainStartDateStr}${mainEndDateStr !== mainStartDateStr ? ` s.d. ${mainEndDateStr}` : ''}) di ${activeVenue.name}.`,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'RESCHEDULE_BOOKING',
        targetEntity: 'Booking',
        targetId: id,
        oldValue: {
          status: existingBooking.status,
          event_start_date: existingBooking.event_start_date,
          event_end_date: existingBooking.event_end_date,
        },
        newValue: {
          status: 'pending_reschedule',
          venue_id: activeVenue.id,
          main_start_date: mainStartDateStr,
          main_end_date: mainEndDateStr,
          vendor_count: vendorSchedules.length,
        },
        req,
      });

      return { booking, vendorSchedules };
    });

    await createNotification({
      role_target: 'KASUBDIT',
      title: 'Perubahan Jadwal (Reschedule)',
      message: `Penyewa telah mengajukan perubahan jadwal untuk ${result.booking.event_name} (${result.booking.booking_code}).`,
      action_url: '/admin?view=bookings&status=pending',
      urgency: 'HIGH',
    });

    await createNotification({
      role_target: 'PENGELOLA',
      title: 'Perubahan Jadwal (Reschedule)',
      message: `Terdapat pengajuan perubahan jadwal untuk ${result.booking.event_name} (${result.booking.booking_code}).`,
      action_url: '/pengelola/dashboard?scope=annual',
      urgency: 'LOW',
    });

    res.status(200).json({
      message: 'Jadwal pengganti berhasil dikunci.',
      data: result
    });
  } catch (error: any) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
};

// Update Booking Operational Metadata by Kasubdit
export const updateBookingByKasubdit = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const actorId = (req as any).user?.id;
    const {
      event_name,
      event_description,
      actual_event_start,
      actual_event_end,
      admin_notes,
      nomor_surat,
    } = req.body || {};

    const existing = await prisma.bookings.findUnique({
      where: { id },
      select: {
        id: true,
        booking_code: true,
        event_name: true,
        event_description: true,
        actual_event_start: true,
        actual_event_end: true,
        admin_notes: true,
        nomor_surat: true,
        status: true,
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
      return;
    }

    const updateData: any = {};

    if (event_name !== undefined) {
      const cleanName = String(event_name).trim();
      if (!cleanName) {
        res.status(400).json({ error: 'Nama acara tidak boleh kosong.' });
        return;
      }
      updateData.event_name = cleanName;
    }

    if (event_description !== undefined) {
      const cleanDesc = String(event_description).trim();
      if (existing.booking_code.startsWith('VIP-')) {
        const existingTagMatch = existing.event_description?.match(
          /^(\[KATEGORI:(?:VIP_EVENT|MAINTENANCE|SECURITY|HOLIDAY)\])/i
        );
        const incomingHasTag = /^\[KATEGORI:(?:VIP_EVENT|MAINTENANCE|SECURITY|HOLIDAY)\]/i.test(cleanDesc);
        if (existingTagMatch && !incomingHasTag) {
          updateData.event_description = cleanDesc ? `${existingTagMatch[1]} ${cleanDesc}` : existingTagMatch[1];
        } else {
          updateData.event_description = cleanDesc || existingTagMatch?.[1] || null;
        }
      } else {
        updateData.event_description = cleanDesc || null;
      }
    }

    if (actual_event_start !== undefined) {
      const startTrim = String(actual_event_start).trim();
      if (startTrim && !isValidTimeStr(startTrim)) {
        res.status(400).json({ error: 'Format jam mulai acara tidak valid (gunakan HH:mm).' });
        return;
      }
      updateData.actual_event_start = startTrim || null;
    }

    if (actual_event_end !== undefined) {
      const endTrim = String(actual_event_end).trim();
      if (endTrim && !isValidTimeStr(endTrim)) {
        res.status(400).json({ error: 'Format jam selesai acara tidak valid (gunakan HH:mm).' });
        return;
      }
      updateData.actual_event_end = endTrim || null;
    }

    const effectiveStart =
      updateData.actual_event_start !== undefined ? updateData.actual_event_start : existing.actual_event_start;
    const effectiveEnd =
      updateData.actual_event_end !== undefined ? updateData.actual_event_end : existing.actual_event_end;
    if (effectiveStart && effectiveEnd && effectiveEnd <= effectiveStart) {
      res.status(400).json({ error: 'Waktu selesai acara harus lebih besar dari waktu mulai acara.' });
      return;
    }

    if (admin_notes !== undefined) {
      updateData.admin_notes = String(admin_notes).trim() || null;
    }

    if (nomor_surat !== undefined) {
      const cleanNomor = String(nomor_surat).trim() || null;
      const existingNomor = existing.nomor_surat || null;
      if (cleanNomor !== existingNomor) {
        if (existing.status !== 'approved') {
          res.status(400).json({
            error: 'Nomor surat resmi hanya dapat diubah pada pengajuan berstatus Disetujui agar integritas Buku Register tetap terjaga.',
          });
          return;
        }
        if (cleanNomor) {
          const duplicate = await prisma.bookings.findFirst({
            where: { nomor_surat: cleanNomor, NOT: { id } },
            select: { id: true, booking_code: true },
          });
          if (duplicate) {
            res.status(400).json({
              error: `Nomor surat "${cleanNomor}" sudah digunakan oleh tiket ${duplicate.booking_code}.`,
            });
            return;
          }
          const parsedManual = parseOfficialLetterNumber(cleanNomor);
          if (parsedManual) {
            const seqHolder = await prisma.letterNumberPool.findUnique({
              where: {
                year_sequence: { year: parsedManual.year, sequence: parsedManual.sequence },
              },
              select: {
                nomor_surat: true,
                status: true,
                booking_id: true,
                last_booking_code: true,
              },
            });
            if (seqHolder && seqHolder.status === 'ACTIVE' && seqHolder.booking_id && seqHolder.booking_id !== id) {
              res.status(400).json({
                error: `Nomor urut ${String(parsedManual.sequence).padStart(3, '0')}/${parsedManual.year} (${seqHolder.nomor_surat}) sedang aktif digunakan oleh tiket ${seqHolder.last_booking_code || '-'}.`,
              });
              return;
            }
          }
        }
        updateData.nomor_surat = cleanNomor;
      }
    }

    if (Object.keys(updateData).length === 0) {
      res.status(400).json({ error: 'Tidak ada perubahan data yang dikirim.' });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.bookings.update({
        where: { id },
        data: updateData,
      });

      if (updateData.nomor_surat !== undefined && updateData.nomor_surat !== existing.nomor_surat) {
        if (existing.nomor_surat) {
          await releaseLetterNumberToPool(tx, {
            nomorSurat: existing.nomor_surat,
            bookingId: existing.id,
            bookingCode: existing.booking_code,
            eventName: existing.event_name,
            mode: 'VOID',
            reason: 'Nomor surat diubah manual oleh Kasubdit',
          });
        }
        if (updateData.nomor_surat) {
          await registerActiveManualLetterNumber(tx, {
            nomorSurat: updateData.nomor_surat,
            bookingId: existing.id,
            bookingCode: existing.booking_code,
            eventName: updateData.event_name || existing.event_name,
          });
        }
      } else if (updateData.event_name && existing.nomor_surat) {
        await tx.letterNumberPool.updateMany({
          where: { booking_id: existing.id, status: 'ACTIVE' },
          data: { last_event_name: updateData.event_name },
        });
      }

      await tx.activityLogs.create({
        data: {
          booking_id: id,
          actor_id: actorId,
          action_type: 'UPDATED_BY_KASUBDIT',
          details: `Kasubdit memperbarui detail/catatan pengajuan (${Object.keys(updateData).join(', ')}).`,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'UPDATE_BOOKING_ADMIN',
        targetEntity: 'Booking',
        targetId: id,
        oldValue: {
          event_name: existing.event_name,
          event_description: existing.event_description,
          actual_event_start: existing.actual_event_start,
          actual_event_end: existing.actual_event_end,
          admin_notes: existing.admin_notes,
          nomor_surat: existing.nomor_surat,
        },
        newValue: updateData,
        req,
      });

      return next;
    });

    res.status(200).json({
      message: 'Detail pengajuan berhasil diperbarui.',
      data: updated,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui detail pengajuan.' });
  }
};

// Delete Booking Archive by Kasubdit (Allowed strictly for rejected, revoked without final BAP/inspection, canceled, draft)
export const deleteBookingByKasubdit = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const actorId = (req as any).user?.id;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const recycleLetterNumber = req.body?.recycle_letter_number !== false;

    if (reason.length < 5) {
      res.status(400).json({ error: 'Alasan penghapusan wajib diisi (minimal 5 karakter) untuk jejak audit.' });
      return;
    }

    const existing = await prisma.bookings.findUnique({
      where: { id },
      include: {
        user: { select: { name: true, email: true, role: true } },
        schedules: { select: { id: true, bap_status: true } },
        inspectionReport: { select: { id: true } },
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
      return;
    }

    const policy = evaluateBookingDeletePolicy(existing, { allowRevokedWithBap: true });
    if (!policy.can_delete) {
      res.status(400).json({ error: policy.delete_block_reason || 'Status pengajuan ini tidak diizinkan untuk dihapus.' });
      return;
    }

    const hadCompletedBap = existing.schedules.some((s) => s.bap_status === 'COMPLETED');
    const hasInspectionReport = Boolean(existing.inspectionReport);

    const releaseOutcome = await prisma.$transaction(async (tx) => {
      const poolResult = existing.nomor_surat
        ? await releaseLetterNumberToPool(tx, {
            nomorSurat: existing.nomor_surat,
            bookingId: existing.id,
            bookingCode: existing.booking_code,
            eventName: existing.event_name,
            mode: recycleLetterNumber ? 'REUSABLE' : 'VOID',
            reason,
          })
        : { released: false, mode: recycleLetterNumber ? ('REUSABLE' as const) : ('VOID' as const) };

      await recordAuditLog(tx, {
        actorId,
        action: 'DELETE_BOOKING',
        targetEntity: 'Booking',
        targetId: existing.id,
        oldValue: {
          booking_code: existing.booking_code,
          nomor_surat: existing.nomor_surat,
          event_name: existing.event_name,
          status: existing.status,
          event_start_date: existing.event_start_date,
          event_end_date: existing.event_end_date,
          requester_name: existing.user?.name || null,
          requester_email: existing.user?.email || null,
          requester_role: existing.user?.role || null,
          had_completed_bap: hadCompletedBap,
          has_inspection_report: hasInspectionReport,
        },
        newValue: {
          deleted: true,
          reason,
          letter_number_pool_action: poolResult.released ? poolResult.mode : null,
        },
        req,
      });

      await tx.bookings.delete({ where: { id: existing.id } });
      return poolResult;
    });

    await deleteUnreferencedProposalDocs(prisma, [
      existing.document_url,
      existing.recommendation_letter_url,
    ]);

    const poolNote = releaseOutcome.released
      ? releaseOutcome.mode === 'REUSABLE'
        ? ` Nomor surat ${releaseOutcome.nomor_surat} masuk antrean pakai ulang.`
        : ` Nomor surat ${releaseOutcome.nomor_surat} ditandai VOID.`
      : '';

    res.status(200).json({
      message: `Arsip pengajuan ${existing.booking_code} berhasil dihapus permanen dan dicatat ke Audit Log.${poolNote}`,
      letter_number_pool_action: releaseOutcome.released ? releaseOutcome.mode : null,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal menghapus pengajuan.' });
  }
};

// PUT /api/bookings/:id/cancel - Client cancels pending / pending_reschedule / pre-event approved booking
export const cancelMyBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const actorId = (req as any).user?.id;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    const existing = await prisma.bookings.findUnique({
      where: { id },
      include: {
        user: { select: { name: true, email: true } },
        schedules: { select: { id: true, bap_status: true, start_time: true } },
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
      return;
    }

    if (existing.user_id !== actorId) {
      res.status(403).json({ error: 'Anda tidak memiliki izin membatalkan pengajuan ini.' });
      return;
    }

    const cancelPolicy = evaluateClientCancelPolicy(existing);
    if (!cancelPolicy.can_cancel) {
      res.status(400).json({
        error: cancelPolicy.cancel_block_reason || 'Pengajuan ini tidak dapat dibatalkan.',
      });
      return;
    }

    const wasApproved = existing.status === 'approved';
    const noteText = reason
      ? `Dibatalkan oleh pemohon. Alasan: ${reason}`
      : 'Dibatalkan oleh pemohon melalui Ruang Kerja Saya.';

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.bookings.update({
        where: { id },
        data: {
          status: 'canceled',
          admin_notes: noteText,
        },
      });

      await tx.schedules.updateMany({
        where: { booking_id: id },
        data: { status: 'released', expires_at: null },
      });

      await tx.activityLogs.create({
        data: {
          booking_id: id,
          actor_id: actorId,
          action_type: 'CANCELED_BY_USER',
          details: noteText,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'CANCEL_BOOKING_BY_USER',
        targetEntity: 'Booking',
        targetId: id,
        oldValue: { status: existing.status, booking_code: existing.booking_code },
        newValue: { status: 'canceled', reason: reason || null },
        req,
      });

      return next;
    });

    await createNotification({
      role_target: 'KASUBDIT',
      title: 'Pengajuan Dibatalkan Pemohon',
      message: `${existing.user?.name || 'Pemohon'} membatalkan pengajuan ${existing.event_name} (${existing.booking_code}). Slot jadwal telah dilepas kembali.`,
      action_url: '/admin?view=bookings&status=canceled',
      urgency: wasApproved ? 'HIGH' : 'LOW',
    });

    if (wasApproved) {
      await createNotification({
        role_target: 'PENGELOLA',
        title: 'Agenda Disetujui Dibatalkan Pemohon',
        message: `Acara ${existing.event_name} (${existing.booking_code}) telah dibatalkan oleh pemohon. Persiapan operasional tidak diperlukan.`,
        action_url: '/pengelola/dashboard?scope=annual',
        urgency: 'HIGH',
      });
    }

    res.status(200).json({
      message: `Pengajuan ${existing.booking_code} berhasil dibatalkan dan jadwal telah dilepas.`,
      data: updated,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal membatalkan pengajuan.' });
  }
};

// DELETE /api/bookings/:id/my-booking - Client deletes strictly draft, rejected, canceled, or un-BAP'd revoked archive
export const deleteMyBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const actorId = (req as any).user?.id;

    const existing = await prisma.bookings.findUnique({
      where: { id },
      include: {
        user: { select: { name: true, email: true, role: true } },
        schedules: { select: { id: true, bap_status: true } },
        inspectionReport: { select: { id: true } },
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
      return;
    }

    if (existing.user_id !== actorId) {
      res.status(403).json({ error: 'Anda tidak memiliki izin menghapus pengajuan ini.' });
      return;
    }

    const policy = evaluateBookingDeletePolicy(existing);
    if (!policy.can_delete) {
      res.status(400).json({
        error: policy.delete_block_reason || 'Status pengajuan ini tidak diizinkan untuk dihapus.',
      });
      return;
    }

    await prisma.$transaction(async (tx) => {
      if (existing.nomor_surat) {
        await releaseLetterNumberToPool(tx, {
          nomorSurat: existing.nomor_surat,
          bookingId: existing.id,
          bookingCode: existing.booking_code,
          eventName: existing.event_name,
          mode: 'VOID',
          reason: 'Dihapus dari Ruang Kerja pemohon',
        });
      }

      if (existing.status !== 'draft') {
        await recordAuditLog(tx, {
          actorId,
          action: 'DELETE_BOOKING_BY_USER',
          targetEntity: 'Booking',
          targetId: existing.id,
          oldValue: {
            booking_code: existing.booking_code,
            nomor_surat: existing.nomor_surat,
            event_name: existing.event_name,
            status: existing.status,
            requester_name: existing.user?.name || null,
          },
          newValue: { deleted: true },
          req,
        });
      }

      await tx.bookings.delete({ where: { id: existing.id } });
    });

    await deleteUnreferencedProposalDocs(prisma, [
      existing.document_url,
      existing.recommendation_letter_url,
    ]);

    res.status(200).json({
      message: `Pengajuan ${existing.booking_code} berhasil dihapus.`,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal menghapus pengajuan.' });
  }
};
