import { Prisma, PrismaClient } from '@prisma/client';

type DbClient = Prisma.TransactionClient | PrismaClient;

export interface ParsedOfficialLetter {
  sequence: number;
  kodeKlasifikasi: string;
  year: number;
}

const DEFAULT_CLASSIFICATION_CODE = 'UN.4.1.6.3/BRG.TA.03.06';

export function parseOfficialLetterNumber(
  nomorSurat: string | null | undefined
): ParsedOfficialLetter | null {
  if (!nomorSurat) return null;
  const trimmed = String(nomorSurat).trim();
  const match = /^(\d{1,6})\/(.+)\/(\d{4})$/.exec(trimmed);
  if (!match) return null;
  const sequence = Number.parseInt(match[1], 10);
  const year = Number.parseInt(match[3], 10);
  if (!Number.isFinite(sequence) || sequence <= 0 || !Number.isFinite(year)) {
    return null;
  }
  return {
    sequence,
    kodeKlasifikasi: match[2],
    year,
  };
}

export function formatOfficialLetterNumber(
  sequence: number,
  kodeKlasifikasi: string,
  year: number
): string {
  const padded = String(sequence).padStart(3, '0');
  return `${padded}/${kodeKlasifikasi}/${year}`;
}

export async function getLetterClassificationCode(db: DbClient): Promise<string> {
  const setting = await db.settings.findUnique({
    where: { key: 'kode_klasifikasi_surat' },
  });
  const val = setting?.value?.trim();
  return val || DEFAULT_CLASSIFICATION_CODE;
}

/**
 * Ensures `LetterNumberPool` and `DocumentCounters` stay consistent with existing `Bookings`
 * for the requested year, including backfilling pre-feature gaps as VOID so Kasubdit
 * can inspect or selectively mark them REUSABLE from the Register Nomor Surat panel.
 */
export async function syncYearLetterPool(prisma: PrismaClient, year: number): Promise<void> {
  const kodeKlasifikasi = await getLetterClassificationCode(prisma);

  const [bookingsWithLetters, existingPool, existingCounter] = await Promise.all([
    prisma.bookings.findMany({
      where: { nomor_surat: { not: null } },
      select: {
        id: true,
        booking_code: true,
        event_name: true,
        nomor_surat: true,
      },
    }),
    prisma.letterNumberPool.findMany({
      where: { year },
    }),
    prisma.documentCounters.findUnique({
      where: { year },
    }),
  ]);

  const poolBySeq = new Map(existingPool.map((p) => [p.sequence, p]));
  const activeBookingBySeq = new Map<number, (typeof bookingsWithLetters)[number]>();
  let maxSeq = existingCounter?.sequence || 0;

  for (const b of bookingsWithLetters) {
    const parsed = parseOfficialLetterNumber(b.nomor_surat);
    if (!parsed || parsed.year !== year) continue;
    activeBookingBySeq.set(parsed.sequence, b);
    if (parsed.sequence > maxSeq) {
      maxSeq = parsed.sequence;
    }
  }

  for (const [seq, booking] of activeBookingBySeq.entries()) {
    const current = poolBySeq.get(seq);
    if (!current) {
      await prisma.letterNumberPool.upsert({
        where: { year_sequence: { year, sequence: seq } },
        update: {
          nomor_surat: booking.nomor_surat!,
          status: 'ACTIVE',
          booking_id: booking.id,
          last_event_name: booking.event_name,
          last_booking_code: booking.booking_code,
          released_reason: null,
          released_at: null,
        },
        create: {
          year,
          sequence: seq,
          nomor_surat: booking.nomor_surat!,
          status: 'ACTIVE',
          booking_id: booking.id,
          last_event_name: booking.event_name,
          last_booking_code: booking.booking_code,
        },
      });
    } else if (
      current.status !== 'ACTIVE' ||
      current.booking_id !== booking.id ||
      current.nomor_surat !== booking.nomor_surat
    ) {
      await prisma.letterNumberPool.update({
        where: { id: current.id },
        data: {
          nomor_surat: booking.nomor_surat!,
          status: 'ACTIVE',
          booking_id: booking.id,
          last_event_name: booking.event_name,
          last_booking_code: booking.booking_code,
          released_reason: null,
          released_at: null,
        },
      });
    }
  }

  // Reconcile orphaned ACTIVE entries whose bookings were removed outside this service
  for (const p of existingPool) {
    if (p.status === 'ACTIVE' && !activeBookingBySeq.has(p.sequence)) {
      await prisma.letterNumberPool.update({
        where: { id: p.id },
        data: {
          status: 'VOID',
          booking_id: null,
          released_reason: p.released_reason || 'Arsip pemegang nomor surat sudah tidak ada.',
          released_at: p.released_at || new Date(),
        },
      });
    }
    if (p.sequence > maxSeq) {
      maxSeq = p.sequence;
    }
  }

  // Backfill historical gaps (1..maxSeq) created prior to LetterNumberPool deployment as VOID
  for (let seq = 1; seq <= maxSeq; seq++) {
    if (activeBookingBySeq.has(seq) || poolBySeq.has(seq)) continue;
    const nomor = formatOfficialLetterNumber(seq, kodeKlasifikasi, year);
    const conflictNomor = await prisma.bookings.findFirst({
      where: { nomor_surat: nomor },
      select: { id: true, event_name: true, booking_code: true },
    });
    if (conflictNomor) continue;

    await prisma.letterNumberPool
      .upsert({
        where: { year_sequence: { year, sequence: seq } },
        update: {},
        create: {
          year,
          sequence: seq,
          nomor_surat: nomor,
          status: 'VOID',
          booking_id: null,
          last_event_name: null,
          last_booking_code: null,
          released_reason: 'Nomor urut historis sebelum fitur pool (dapat diaktifkan ke Pakai Ulang).',
          released_at: new Date(),
        },
      })
      .catch(() => {});
  }

  if (maxSeq > (existingCounter?.sequence || 0)) {
    await prisma.documentCounters.upsert({
      where: { year },
      update: { sequence: maxSeq },
      create: { year, sequence: maxSeq },
    });
  }
}

export async function allocateLetterNumberForApproval(
  tx: Prisma.TransactionClient,
  params: {
    bookingId: string;
    bookingCode: string;
    eventName: string;
    year?: number;
    reusePoolId?: string | null;
    preferNewSequence?: boolean;
  }
): Promise<{
  nomor_surat: string;
  source: 'reused' | 'new';
  poolId: string;
  sequence: number;
}> {
  const year = params.year ?? new Date().getFullYear();
  const kodeKlasifikasi = await getLetterClassificationCode(tx);

  // 1. Try reusing an explicitly chosen or smallest-sequence REUSABLE slot unless skipped
  if (!params.preferNewSequence) {
    const candidates = params.reusePoolId
      ? await tx.letterNumberPool.findMany({
          where: { id: params.reusePoolId, year, status: 'REUSABLE' },
        })
      : await tx.letterNumberPool.findMany({
          where: { year, status: 'REUSABLE' },
          orderBy: { sequence: 'asc' },
          take: 10,
        });

    for (const candidate of candidates) {
      const existingHolder = await tx.bookings.findFirst({
        where: { nomor_surat: candidate.nomor_surat, NOT: { id: params.bookingId } },
        select: { id: true, booking_code: true, event_name: true },
      });

      if (existingHolder) {
        await tx.letterNumberPool.update({
          where: { id: candidate.id },
          data: {
            status: 'ACTIVE',
            booking_id: existingHolder.id,
            last_booking_code: existingHolder.booking_code,
            last_event_name: existingHolder.event_name,
            released_reason: null,
            released_at: null,
          },
        });
        continue;
      }

      const claimed = await tx.letterNumberPool.updateMany({
        where: { id: candidate.id, status: 'REUSABLE' },
        data: {
          status: 'ACTIVE',
          booking_id: params.bookingId,
          last_booking_code: params.bookingCode,
          last_event_name: params.eventName,
          released_reason: null,
          released_at: null,
        },
      });

      if (claimed.count === 1) {
        return {
          nomor_surat: candidate.nomor_surat,
          source: 'reused',
          poolId: candidate.id,
          sequence: candidate.sequence,
        };
      }
    }
  }

  // 2. Otherwise atomically increment DocumentCounters and register a new ACTIVE pool entry
  for (let attempt = 0; attempt < 25; attempt++) {
    const counter = await tx.documentCounters.upsert({
      where: { year },
      update: { sequence: { increment: 1 } },
      create: { year, sequence: 1 },
    });

    const nomorSurat = formatOfficialLetterNumber(counter.sequence, kodeKlasifikasi, year);

    const [bookingConflict, poolConflict] = await Promise.all([
      tx.bookings.findFirst({
        where: { nomor_surat: nomorSurat, NOT: { id: params.bookingId } },
        select: { id: true },
      }),
      tx.letterNumberPool.findFirst({
        where: {
          OR: [{ nomor_surat: nomorSurat }, { year, sequence: counter.sequence }],
        },
        select: { id: true },
      }),
    ]);

    if (bookingConflict || poolConflict) {
      continue;
    }

    const created = await tx.letterNumberPool.create({
      data: {
        year,
        sequence: counter.sequence,
        nomor_surat: nomorSurat,
        status: 'ACTIVE',
        booking_id: params.bookingId,
        last_booking_code: params.bookingCode,
        last_event_name: params.eventName,
      },
    });

    return {
      nomor_surat: nomorSurat,
      source: 'new',
      poolId: created.id,
      sequence: counter.sequence,
    };
  }

  throw new Error('Gagal mengalokasikan nomor surat unik. Silakan periksa Buku Register Nomor Surat.');
}

export async function releaseLetterNumberToPool(
  tx: Prisma.TransactionClient,
  params: {
    nomorSurat: string | null | undefined;
    bookingId: string;
    bookingCode: string;
    eventName: string;
    mode: 'REUSABLE' | 'VOID';
    reason?: string | null;
  }
): Promise<{ released: boolean; mode: 'REUSABLE' | 'VOID'; nomor_surat?: string }> {
  const cleanNomor = params.nomorSurat ? String(params.nomorSurat).trim() : '';
  if (!cleanNomor) {
    return { released: false, mode: params.mode };
  }

  const parsed = parseOfficialLetterNumber(cleanNomor);
  if (!parsed) {
    // Non-standard manual format (e.g. memo VIP), mark any matching pool row if exists
    await tx.letterNumberPool.updateMany({
      where: { nomor_surat: cleanNomor },
      data: {
        status: params.mode,
        booking_id: null,
        last_booking_code: params.bookingCode,
        last_event_name: params.eventName,
        released_reason: params.reason || null,
        released_at: new Date(),
      },
    });
    return { released: false, mode: params.mode };
  }

  const now = new Date();
  await tx.letterNumberPool.upsert({
    where: { year_sequence: { year: parsed.year, sequence: parsed.sequence } },
    update: {
      nomor_surat: cleanNomor,
      status: params.mode,
      booking_id: null,
      last_booking_code: params.bookingCode,
      last_event_name: params.eventName,
      released_reason: params.reason || null,
      released_at: now,
    },
    create: {
      year: parsed.year,
      sequence: parsed.sequence,
      nomor_surat: cleanNomor,
      status: params.mode,
      booking_id: null,
      last_booking_code: params.bookingCode,
      last_event_name: params.eventName,
      released_reason: params.reason || null,
      released_at: now,
    },
  });

  // Ensure DocumentCounters reflects at least parsed.sequence so new numbers never collide
  const counter = await tx.documentCounters.findUnique({ where: { year: parsed.year } });
  if (!counter || counter.sequence < parsed.sequence) {
    await tx.documentCounters.upsert({
      where: { year: parsed.year },
      update: { sequence: parsed.sequence },
      create: { year: parsed.year, sequence: parsed.sequence },
    });
  }

  return { released: true, mode: params.mode, nomor_surat: cleanNomor };
}

export async function registerActiveManualLetterNumber(
  tx: Prisma.TransactionClient,
  params: {
    nomorSurat: string | null | undefined;
    bookingId: string;
    bookingCode: string;
    eventName: string;
  }
): Promise<void> {
  const parsed = parseOfficialLetterNumber(params.nomorSurat);
  if (!parsed || !params.nomorSurat) return;

  const cleanNomor = String(params.nomorSurat).trim();
  await tx.letterNumberPool.upsert({
    where: { year_sequence: { year: parsed.year, sequence: parsed.sequence } },
    update: {
      nomor_surat: cleanNomor,
      status: 'ACTIVE',
      booking_id: params.bookingId,
      last_booking_code: params.bookingCode,
      last_event_name: params.eventName,
      released_reason: null,
      released_at: null,
    },
    create: {
      year: parsed.year,
      sequence: parsed.sequence,
      nomor_surat: cleanNomor,
      status: 'ACTIVE',
      booking_id: params.bookingId,
      last_booking_code: params.bookingCode,
      last_event_name: params.eventName,
    },
  });

  const counter = await tx.documentCounters.findUnique({ where: { year: parsed.year } });
  if (!counter || counter.sequence < parsed.sequence) {
    await tx.documentCounters.upsert({
      where: { year: parsed.year },
      update: { sequence: parsed.sequence },
      create: { year: parsed.year, sequence: parsed.sequence },
    });
  }
}
