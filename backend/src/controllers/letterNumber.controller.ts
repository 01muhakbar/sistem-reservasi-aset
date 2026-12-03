import { Request, Response } from 'express';
import { prisma } from '../index';
import { recordAuditLog } from '../services/audit.service';
import {
  formatOfficialLetterNumber,
  getLetterClassificationCode,
  syncYearLetterPool,
} from '../services/letterNumber.service';

// GET /api/letter-numbers?year=2026
export const getLetterNumberRegistry = async (req: Request, res: Response): Promise<void> => {
  try {
    const requestedYear = Number.parseInt(String(req.query.year || ''), 10);
    const year = Number.isFinite(requestedYear) && requestedYear >= 2020 ? requestedYear : new Date().getFullYear();

    await syncYearLetterPool(prisma, year);

    const [kodeKlasifikasi, counter, poolEntries] = await Promise.all([
      getLetterClassificationCode(prisma),
      prisma.documentCounters.findUnique({ where: { year } }),
      prisma.letterNumberPool.findMany({
        where: { year },
        orderBy: { sequence: 'desc' },
      }),
    ]);

    const bookingIds = poolEntries.map((p) => p.booking_id).filter((id): id is string => Boolean(id));
    const activeBookings =
      bookingIds.length > 0
        ? await prisma.bookings.findMany({
            where: { id: { in: bookingIds } },
            select: { id: true, booking_code: true, event_name: true, status: true },
          })
        : [];
    const bookingById = new Map(activeBookings.map((b) => [b.id, b]));

    const entries = poolEntries.map((p) => {
      const activeBooking = p.booking_id ? bookingById.get(p.booking_id) || null : null;
      return {
        id: p.id,
        year: p.year,
        sequence: p.sequence,
        nomor_surat: p.nomor_surat,
        status: p.status,
        booking_id: p.booking_id,
        active_booking: activeBooking,
        last_event_name: p.last_event_name,
        last_booking_code: p.last_booking_code,
        released_reason: p.released_reason,
        released_at: p.released_at,
        updated_at: p.updated_at,
      };
    });

    const reusableOptions = entries
      .filter((e) => e.status === 'REUSABLE')
      .sort((a, b) => a.sequence - b.sequence);

    const currentCounterSeq = counter?.sequence || 0;
    const nextSequenceCandidate = currentCounterSeq + 1;
    const nextNewNumber = formatOfficialLetterNumber(nextSequenceCandidate, kodeKlasifikasi, year);

    const summary = {
      total: entries.length,
      active: entries.filter((e) => e.status === 'ACTIVE').length,
      reusable: reusableOptions.length,
      void: entries.filter((e) => e.status === 'VOID').length,
    };

    res.status(200).json({
      year,
      kode_klasifikasi: kodeKlasifikasi,
      current_counter_sequence: currentCounterSeq,
      next_new_nomor_surat: nextNewNumber,
      next_effective_nomor_surat:
        reusableOptions.length > 0 ? reusableOptions[0].nomor_surat : nextNewNumber,
      next_effective_source: reusableOptions.length > 0 ? 'reusable' : 'new',
      reusable_options: reusableOptions,
      summary,
      entries,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat Buku Register Nomor Surat.' });
  }
};

// PATCH /api/letter-numbers/:id/status
export const updateLetterNumberStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const actorId = (req as any).user?.id;
    const nextStatus = String(req.body?.status || '').toUpperCase();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    if (nextStatus !== 'REUSABLE' && nextStatus !== 'VOID') {
      res.status(400).json({ error: 'Status hanya boleh diubah ke REUSABLE atau VOID.' });
      return;
    }

    const existing = await prisma.letterNumberPool.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Entri nomor surat tidak ditemukan di Buku Register.' });
      return;
    }

    const holdingBooking = await prisma.bookings.findFirst({
      where: { nomor_surat: existing.nomor_surat },
      select: { id: true, booking_code: true, event_name: true },
    });

    if (existing.status === 'ACTIVE' || holdingBooking) {
      res.status(400).json({
        error: `Nomor surat ${existing.nomor_surat} sedang aktif digunakan oleh tiket ${holdingBooking?.booking_code || existing.last_booking_code || '-'}. Hapus/ubah arsipnya terlebih dahulu.`,
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.letterNumberPool.update({
        where: { id },
        data: {
          status: nextStatus,
          released_reason:
            reason ||
            (nextStatus === 'REUSABLE'
              ? 'Diaktifkan untuk pakai ulang oleh Kasubdit'
              : 'Di-VOID permanen oleh Kasubdit'),
          released_at: new Date(),
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'UPDATE_LETTER_NUMBER_STATUS',
        targetEntity: 'LetterNumberPool',
        targetId: id,
        oldValue: {
          nomor_surat: existing.nomor_surat,
          status: existing.status,
          released_reason: existing.released_reason,
        },
        newValue: {
          nomor_surat: next.nomor_surat,
          status: next.status,
          released_reason: next.released_reason,
        },
        req,
      });

      return next;
    });

    res.status(200).json({
      message:
        nextStatus === 'REUSABLE'
          ? `Nomor surat ${updated.nomor_surat} kini berstatus Pakai Ulang.`
          : `Nomor surat ${updated.nomor_surat} ditandai VOID permanen.`,
      data: updated,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui status nomor surat.' });
  }
};
