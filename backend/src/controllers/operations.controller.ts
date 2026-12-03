import { PrismaClient, BookingStatus, ReputationFlag, CleanlinessStatus, InventoryStatus } from '@prisma/client';
import { Request, Response } from 'express';
import { recordAuditLog } from '../services/audit.service';
import { createNotification } from '../services/notification.service';

const prisma = new PrismaClient();

// Helper: hitung jumlah pinjaman terbanyak per inventory_id dari booking lain yang bertumpukan jadwalnya
async function computeMaxBorrowedByOthersMap(
  bookingId: string,
  targetSchedules: Array<{ start_time: Date; end_time: Date }>,
  onlyInventoryId?: string
): Promise<Map<string, number>> {
  const maxBorrowedMap = new Map<string, number>();

  for (const s of targetSchedules) {
    const overlappingSchedules = await prisma.schedules.findMany({
      where: {
        booking_id: { not: bookingId },
        booking: {
          status: BookingStatus.approved,
          inventories: onlyInventoryId ? { some: { inventory_id: onlyInventoryId } } : { some: {} },
        },
        start_time: { lt: s.end_time },
        end_time: { gt: s.start_time },
      },
      include: {
        booking: {
          include: {
            inventories: onlyInventoryId ? { where: { inventory_id: onlyInventoryId } } : true,
          },
        },
      },
    });

    const dayMap = new Map<string, number>();
    const seenBookingIds = new Set<string>();
    for (const os of overlappingSchedules) {
      if (seenBookingIds.has(os.booking_id)) continue;
      seenBookingIds.add(os.booking_id);
      for (const bi of os.booking.inventories) {
        dayMap.set(bi.inventory_id, (dayMap.get(bi.inventory_id) || 0) + bi.quantity_borrowed);
      }
    }

    for (const [invId, count] of dayMap.entries()) {
      const prev = maxBorrowedMap.get(invId) || 0;
      if (count > prev) {
        maxBorrowedMap.set(invId, count);
      }
    }
  }

  return maxBorrowedMap;
}

// GET /api/operations/daily-roster
// Fetch APPROVED bookings across scopes: annual (default), today, upcoming (7 days), all_upcoming, pending_bap, completed_bap
export const getDailyRoster = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = String(req.query.scope || 'annual');
    const rawYear = typeof req.query.year === 'string' ? req.query.year.trim() : '';
    const rawMonth = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const venueFilter = typeof req.query.venue_id === 'string' ? req.query.venue_id.trim() : '';

    const now = new Date();
    const next7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    // Exact WITA (UTC+8) day boundaries for "Hari Ini" and selected Year/Month
    const witaNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    const currentWitaYear = witaNow.getUTCFullYear();
    const parsedYear =
      rawYear === 'all'
        ? null
        : /^\d{4}$/.test(rawYear)
          ? Number.parseInt(rawYear, 10)
          : currentWitaYear;
    const parsedMonth =
      rawMonth && rawMonth !== 'all' && /^(1[0-2]|[1-9])$/.test(rawMonth)
        ? Number.parseInt(rawMonth, 10)
        : null;

    const todayStart = new Date(
      Date.UTC(witaNow.getUTCFullYear(), witaNow.getUTCMonth(), witaNow.getUTCDate(), 0, 0, 0) - 8 * 60 * 60 * 1000
    );
    const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000 - 1);

    const buildYearRangeWhere = (yr: number | null, mo: number | null) => {
      if (yr === null) {
        return {};
      }
      const startMonthIdx = mo ? mo - 1 : 0;
      const endMonthIdx = mo ? mo : 12;
      const rangeStart = new Date(Date.UTC(yr, startMonthIdx, 1, 0, 0, 0) - 8 * 60 * 60 * 1000);
      const rangeEnd = new Date(Date.UTC(yr, endMonthIdx, 1, 0, 0, 0) - 8 * 60 * 60 * 1000 - 1);
      return {
        start_time: { lte: rangeEnd },
        end_time: { gte: rangeStart },
      };
    };

    const annualWhere: any = {
      booking: { status: BookingStatus.approved },
      ...buildYearRangeWhere(parsedYear, parsedMonth),
    };

    const todayWhere: any = {
      booking: { status: BookingStatus.approved },
      start_time: { lte: todayEnd },
      end_time: { gte: todayStart },
    };

    const upcomingWhere: any = {
      booking: { status: BookingStatus.approved },
      end_time: { gte: now },
      start_time: { lte: next7Days },
    };

    const allUpcomingWhere: any = {
      booking: { status: BookingStatus.approved },
      end_time: { gte: now },
    };

    const pendingBapWhere: any = {
      booking: {
        status: BookingStatus.approved,
        booking_code: { not: { startsWith: 'VIP-' } },
      },
      // Hanya jadwal acara utama yang sudah melewati waktu akhir yang wajib penyelesaian BAP
      usage_type: { in: ['main_event_fullday', 'main_event_halfday'] as any },
      bap_status: { not: 'COMPLETED' as const },
      end_time: { lte: now },
    };

    const completedBapWhere: any = {
      booking: {
        status: BookingStatus.approved,
        booking_code: { not: { startsWith: 'VIP-' } },
      },
      bap_status: 'COMPLETED' as const,
    };

    const baseActiveWhere =
      scope === 'annual'
        ? annualWhere
        : scope === 'today'
          ? todayWhere
          : scope === 'all_upcoming'
            ? allUpcomingWhere
            : scope === 'pending_bap'
              ? pendingBapWhere
              : scope === 'completed_bap'
                ? completedBapWhere
                : upcomingWhere;

    const activeWhere: any = {
      ...baseActiveWhere,
      ...(venueFilter && venueFilter !== 'all' ? { venue_id: venueFilter } : {}),
      ...(scope !== 'annual' && (parsedYear !== null && rawYear !== '' ? buildYearRangeWhere(parsedYear, parsedMonth) : {})),
    };

    const annualCountWhere = {
      booking: { status: BookingStatus.approved },
      ...buildYearRangeWhere(parsedYear, null),
    };

    const [
      schedules,
      annualCount,
      todayCount,
      upcomingCount,
      allUpcomingCount,
      pendingBapCount,
      completedBapCount,
      allApprovedTimes,
    ] = await Promise.all([
      prisma.schedules.findMany({
        where: activeWhere,
        include: {
          venue: true,
          booking: {
            include: {
              user: {
                select: { name: true, role: true, department_or_faculty: true, reputation_flag: true },
              },
              inventories: {
                include: { inventory: true },
              },
              vendors: true,
              inspectionReport: true,
            },
          },
        },
        orderBy: {
          start_time: scope === 'completed_bap' ? 'desc' : 'asc',
        },
      }),
      prisma.schedules.count({ where: annualCountWhere }),
      prisma.schedules.count({ where: todayWhere }),
      prisma.schedules.count({ where: upcomingWhere }),
      prisma.schedules.count({ where: allUpcomingWhere }),
      prisma.schedules.count({ where: pendingBapWhere }),
      prisma.schedules.count({ where: completedBapWhere }),
      prisma.schedules.findMany({
        where: { booking: { status: BookingStatus.approved } },
        select: { start_time: true, end_time: true },
      }),
    ]);

    const yearSet = new Set<number>([currentWitaYear]);
    for (const row of allApprovedTimes) {
      const sWita = new Date(row.start_time.getTime() + 8 * 60 * 60 * 1000);
      const eWita = new Date(row.end_time.getTime() + 8 * 60 * 60 * 1000);
      yearSet.add(sWita.getUTCFullYear());
      yearSet.add(eWita.getUTCFullYear());
    }
    const availableYears = Array.from(yearSet).sort((a, b) => b - a);

    const enriched = schedules.map((s) => ({
      ...s,
      is_quick_block: s.booking?.booking_code?.startsWith('VIP-') || false,
    }));

    res.status(200).json({
      data: enriched,
      available_years: availableYears,
      selected_year: parsedYear === null ? 'all' : parsedYear,
      summary: {
        annual: annualCount,
        today: todayCount,
        upcoming: upcomingCount,
        all_upcoming: allUpcomingCount,
        pending_bap: pendingBapCount,
        completed_bap: completedBapCount,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /api/operations/inventories
// Get all inventories (with real remaining stock across booking schedule days if booking_id is supplied, or warehouse telemetry otherwise)
export const getInventories = async (req: Request, res: Response): Promise<void> => {
  try {
    const bookingId = typeof req.query.booking_id === 'string' ? req.query.booking_id.trim() : '';
    const inventories = await prisma.inventories.findMany({
      include: { venue: { select: { id: true, name: true } } },
      orderBy: { item_name: 'asc' },
    });

    if (!bookingId) {
      const now = new Date();
      const witaNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
      const todayStart = new Date(
        Date.UTC(witaNow.getUTCFullYear(), witaNow.getUTCMonth(), witaNow.getUTCDate(), 0, 0, 0) - 8 * 60 * 60 * 1000
      );
      const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000 - 1);

      const upcomingSchedules = await prisma.schedules.findMany({
        where: {
          end_time: { gte: now },
          booking: {
            status: BookingStatus.approved,
            inventories: { some: {} },
          },
        },
        include: {
          venue: { select: { id: true, name: true } },
          booking: {
            include: {
              inventories: true,
            },
          },
        },
        orderBy: { start_time: 'asc' },
      });

      const enrichedWarehouse = inventories.map((inv) => {
        const relevantSchedules = upcomingSchedules.filter((s) =>
          s.booking.inventories.some((bi) => bi.inventory_id === inv.id && bi.quantity_borrowed > 0)
        );

        let maxConcurrentUpcoming = 0;
        let todayBorrowed = 0;
        const seenTodayBookings = new Set<string>();
        const usageMap = new Map<
          string,
          { booking_id: string; booking_code: string; event_name: string; venue_name: string; start_time: Date; quantity_borrowed: number }
        >();

        for (const s of relevantSchedules) {
          const itemAlloc = s.booking.inventories.find((bi) => bi.inventory_id === inv.id);
          if (!itemAlloc) continue;

          if (s.start_time <= todayEnd && s.end_time >= todayStart && !seenTodayBookings.has(s.booking_id)) {
            seenTodayBookings.add(s.booking_id);
            todayBorrowed += itemAlloc.quantity_borrowed;
          }

          if (!usageMap.has(s.booking_id)) {
            usageMap.set(s.booking_id, {
              booking_id: s.booking_id,
              booking_code: s.booking.booking_code,
              event_name: s.booking.event_name,
              venue_name: s.venue?.name || '-',
              start_time: s.start_time,
              quantity_borrowed: itemAlloc.quantity_borrowed,
            });
          }

          const seenSlotBookings = new Set<string>();
          let slotTotal = 0;
          for (const other of relevantSchedules) {
            if (other.start_time < s.end_time && other.end_time > s.start_time) {
              if (seenSlotBookings.has(other.booking_id)) continue;
              seenSlotBookings.add(other.booking_id);
              const bi = other.booking.inventories.find((i) => i.inventory_id === inv.id);
              if (bi) slotTotal += bi.quantity_borrowed;
            }
          }
          if (slotTotal > maxConcurrentUpcoming) maxConcurrentUpcoming = slotTotal;
        }

        return {
          ...inv,
          today_borrowed: todayBorrowed,
          active_allocated: maxConcurrentUpcoming,
          upcoming_usages: Array.from(usageMap.values()).slice(0, 5),
        };
      });

      res.status(200).json({ data: enrichedWarehouse });
      return;
    }

    const targetBooking = await prisma.bookings.findUnique({
      where: { id: bookingId },
      include: { schedules: true, inventories: true },
    });

    const currentAllocMap = new Map<string, number>();
    for (const bi of targetBooking?.inventories || []) {
      currentAllocMap.set(bi.inventory_id, bi.quantity_borrowed);
    }

    const bookingVenueIds = new Set((targetBooking?.schedules || []).map((s) => s.venue_id));

    if (!targetBooking || targetBooking.schedules.length === 0) {
      res.status(200).json({
        data: inventories.map((inv) => {
          const currentAllocated = currentAllocMap.get(inv.id) || 0;
          return {
            ...inv,
            is_venue_match: !inv.venue_id || bookingVenueIds.has(inv.venue_id),
            borrowed_by_others: 0,
            current_allocated: currentAllocated,
            max_allocatable: inv.status === 'maintenance' ? 0 : inv.total_quantity,
            available_stock:
              inv.status === 'maintenance' ? 0 : Math.max(0, inv.total_quantity - currentAllocated),
          };
        }),
      });
      return;
    }

    const borrowedMap = await computeMaxBorrowedByOthersMap(bookingId, targetBooking.schedules);

    const enriched = inventories.map((inv) => {
      const borrowedByOthers = borrowedMap.get(inv.id) || 0;
      const currentAllocated = currentAllocMap.get(inv.id) || 0;
      const isVenueMatch = !inv.venue_id || bookingVenueIds.has(inv.venue_id);
      const maxAllocatable =
        inv.status === 'maintenance' || !isVenueMatch ? 0 : Math.max(0, inv.total_quantity - borrowedByOthers);
      const remainingFree = Math.max(0, maxAllocatable - currentAllocated);

      return {
        ...inv,
        is_venue_match: isVenueMatch,
        borrowed_by_others: borrowedByOthers,
        current_allocated: currentAllocated,
        max_allocatable: maxAllocatable,
        available_stock: remainingFree,
      };
    });

    res.status(200).json({ data: enriched });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /api/operations/inventories/allocate
// Allocate or clear extra inventory to a booking
export const allocateInventory = async (req: Request, res: Response): Promise<void> => {
  try {
    const { booking_id, inventory_id, quantity } = req.body;
    const parsedQty = Number(quantity);

    if (!booking_id || !inventory_id || quantity === undefined || quantity === null || !Number.isInteger(parsedQty) || parsedQty < 0) {
      res.status(400).json({ error: 'Data booking_id, inventory_id, dan jumlah (>= 0) yang valid wajib diisi.' });
      return;
    }

    // Jika jumlah = 0, hapus alokasi yang ada
    if (parsedQty === 0) {
      await prisma.bookingInventories.deleteMany({
        where: { booking_id, inventory_id },
      });
      res.status(200).json({ message: 'Alokasi inventaris dibatalkan (0 unit).' });
      return;
    }

    // Ambil data inventory master
    const inventory = await prisma.inventories.findUnique({ where: { id: inventory_id } });
    if (!inventory) {
      res.status(404).json({ error: 'Barang tidak ditemukan.' });
      return;
    }

    if (inventory.status === 'maintenance') {
      res.status(400).json({ error: `${inventory.item_name} sedang dalam status pemeliharaan dan tidak dapat dialokasikan.` });
      return;
    }

    const targetBooking = await prisma.bookings.findUnique({
      where: { id: booking_id },
      include: { schedules: true }
    });
    
    if (!targetBooking || targetBooking.schedules.length === 0) {
      res.status(404).json({ error: 'Booking tidak ditemukan atau tidak memiliki jadwal.' });
      return;
    }

    if (inventory.venue_id && !targetBooking.schedules.some((s) => s.venue_id === inventory.venue_id)) {
      res.status(400).json({ error: `${inventory.item_name} terikat khusus untuk gedung lain dan tidak dapat dialokasikan ke acara ini.` });
      return;
    }

    // Hitung stok maksimal yang terpakai di seluruh jadwal booking ini (termasuk Gladi maupun Hari H)
    const borrowedMap = await computeMaxBorrowedByOthersMap(
      booking_id,
      targetBooking.schedules,
      inventory_id
    );
    const totalBorrowed = borrowedMap.get(inventory_id) || 0;

    const maxAllocatable = Math.max(0, inventory.total_quantity - totalBorrowed);
    if (parsedQty > maxAllocatable) {
      res.status(400).json({ error: `Stok tidak mencukupi pada rentang jadwal acara ini. Maksimal alokasi: ${maxAllocatable}` });
      return;
    }

    // Upsert alokasi
    const allocation = await prisma.bookingInventories.upsert({
      where: {
        booking_id_inventory_id: { booking_id, inventory_id }
      },
      update: {
        quantity_borrowed: parsedQty
      },
      create: {
        booking_id,
        inventory_id,
        quantity_borrowed: parsedQty
      }
    });

    res.status(200).json({ message: 'Alokasi inventaris berhasil disimpan.', data: allocation });

    void createNotification({
      user_id: targetBooking.user_id,
      role_target: 'PENGGUNA',
      title: 'Inventaris Ekstra Ditetapkan',
      message: `Pengelola mengalokasikan ${parsedQty} ${inventory.unit} ${inventory.item_name} untuk kegiatan ${targetBooking.event_name}.`,
      action_url: '/user/dashboard',
      urgency: 'LOW',
      email: { skip: true },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /api/operations/bap
// Create Inspection Report (BAP)
export const submitBAP = async (req: Request, res: Response): Promise<void> => {
  try {
    const { booking_id, cleanliness_status, facility_damage_details, photo_evidence_urls, violating_vendor_name } = req.body;
    // Di aplikasi nyata, inspector_id didapat dari token req.user.id
    // Namun untuk sekarang kita mock dengan ID user pertama yang rolenya 'pengelola' atau bebas.

    if (!booking_id || !cleanliness_status || !photo_evidence_urls) {
      res.status(400).json({ error: 'booking_id, cleanliness_status, dan photo_evidence_urls wajib diisi.' });
      return;
    }

    let pengelola = await prisma.users.findFirst({ where: { role: 'pengelola' } });
    if (!pengelola) {
       // Fallback untuk mock jika admin lupa bikin akun pengelola
       pengelola = await prisma.users.findFirst({ where: { role: 'kasubdit' } });
    }

    const report = await prisma.inspectionReports.create({
      data: {
        booking_id,
        inspector_id: pengelola!.id,
        cleanliness_status: cleanliness_status as CleanlinessStatus,
        facility_damage_details,
        photo_evidence_urls: JSON.stringify(photo_evidence_urls),
        violating_vendor_name: violating_vendor_name || null,
      }
    });

    // Otomatisasi Flagging (Reputation Loop)
    if (cleanliness_status === 'dirty' || cleanliness_status === 'damaged') {
      // Jika ada vendor spesifik yang melanggar, kita cukup mencatat di BAP (untuk database vendor internal),
      // namun kita tidak menghukum (blacklist) mahasiswa secara langsung kecuali mereka tidak kooperatif.
      if (!violating_vendor_name) {
        const booking = await prisma.bookings.findUnique({ where: { id: booking_id } });
        if (booking) {
          await prisma.users.update({
            where: { id: booking.user_id },
            data: {
              reputation_flag: cleanliness_status === 'damaged' ? ReputationFlag.blacklisted : ReputationFlag.warning
            }
          });
        }
      }
    }

    res.status(201).json({ message: 'BAP berhasil dilaporkan.', data: report });
  } catch (error: any) {
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'BAP untuk booking ini sudah pernah dibuat sebelumnya.' });
    } else {
      res.status(500).json({ error: error.message });
    }
  }
};

// PATCH /api/operations/vendors/:id/status
// Toggle Gatepass Vendor Status
export const updateVendorStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const vendor_id = (req.params.id as string);
    const { check_in_status } = req.body;

    if (!['MENUNGGU', 'DI_LOKASI', 'SELESAI'].includes(check_in_status)) {
      res.status(400).json({ error: 'check_in_status tidak valid. Harus MENUNGGU, DI_LOKASI, atau SELESAI.' });
      return;
    }

    const updatedVendor = await prisma.bookingVendors.update({
      where: { id: vendor_id },
      data: { check_in_status }
    });

    res.status(200).json({ 
      message: 'Status check-in vendor berhasil diperbarui.',
      data: updatedVendor 
    });
  } catch (error: any) {
    if (error.code === 'P2025') {
      res.status(404).json({ error: 'Vendor tidak ditemukan.' });
    } else {
      res.status(500).json({ error: error.message });
    }
  }
};

// PATCH /api/operations/inventories/:id/status
// Allow Pengelola Lapangan to report maintenance condition or restore availability with notes
export const reportInventoryCondition = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const targetId = String(req.params.id);
    const { status, maintenance_notes } = req.body;

    if (!status || !Object.values(InventoryStatus).includes(status as InventoryStatus)) {
      res.status(400).json({ error: 'Status kondisi barang harus "available" atau "maintenance".' });
      return;
    }

    const existing = await prisma.inventories.findUnique({ where: { id: targetId } });
    if (!existing) {
      res.status(404).json({ error: 'Barang inventaris tidak ditemukan.' });
      return;
    }

    const cleanNotes =
      status === InventoryStatus.maintenance
        ? typeof maintenance_notes === 'string' && maintenance_notes.trim()
          ? maintenance_notes.trim()
          : existing.maintenance_notes || 'Ditandai pemeliharaan oleh Pengelola Lapangan.'
        : typeof maintenance_notes === 'string' && maintenance_notes.trim()
          ? maintenance_notes.trim()
          : null;

    const updated = await prisma.$transaction(async (tx) => {
      const inv = await tx.inventories.update({
        where: { id: targetId },
        data: {
          status: status as InventoryStatus,
          maintenance_notes: cleanNotes,
        },
        include: { venue: { select: { id: true, name: true } } },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'REPORT_INVENTORY_CONDITION',
        targetEntity: 'Inventory',
        targetId: inv.id,
        oldValue: { status: existing.status, maintenance_notes: existing.maintenance_notes },
        newValue: { status: inv.status, maintenance_notes: inv.maintenance_notes },
        req,
      });

      return inv;
    });

    res.status(200).json({
      message:
        updated.status === 'maintenance'
          ? `${updated.item_name} ditandai Pemeliharaan.`
          : `${updated.item_name} diaktifkan kembali (Tersedia).`,
      data: updated,
    });

    await createNotification({
      role_target: 'IT_ADMIN',
      title:
        updated.status === 'maintenance'
          ? 'Laporan Kerusakan / Pemeliharaan Inventaris'
          : 'Inventaris Diaktifkan Kembali',
      message:
        updated.status === 'maintenance'
          ? `Pengelola menandai ${updated.item_name} dalam status Pemeliharaan. Catatan: ${updated.maintenance_notes || '-'}`
          : `Pengelola mengaktifkan kembali ${updated.item_name} menjadi Tersedia.`,
      action_url: '/it-admin?tab=assets',
      urgency: updated.status === 'maintenance' ? 'HIGH' : 'LOW',
      email:
        updated.status === 'maintenance'
          ? {
              subject: `Laporan Pemeliharaan Barang (${updated.item_name})`,
              headline: 'Pengelola Menandai Barang Perlu Pemeliharaan',
              badgeText: 'PEMELIHARAAN BARANG',
              badgeTone: 'amber',
              ctaLabel: 'Periksa Aset di Portal IT Admin',
              details: [
                { label: 'Nama Barang', value: updated.item_name },
                { label: 'Lokasi', value: updated.venue?.name || 'Gudang Pusat' },
                { label: 'Catatan', value: updated.maintenance_notes || '-' },
              ],
            }
          : { skip: true },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui kondisi inventaris.' });
  }
};
