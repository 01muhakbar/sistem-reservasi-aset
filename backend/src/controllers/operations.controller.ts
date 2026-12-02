import { PrismaClient, BookingStatus, ReputationFlag, CleanlinessStatus } from '@prisma/client';
import { Request, Response } from 'express';

const prisma = new PrismaClient();

// GET /api/operations/daily-roster
// Fetch APPROVED bookings across scopes: today, upcoming (7 days), pending_bap, completed_bap
export const getDailyRoster = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = String(req.query.scope || 'upcoming');
    const now = new Date();
    const next7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    // Exact WITA (UTC+8) day boundaries for "Hari Ini"
    const witaNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    const todayStart = new Date(
      Date.UTC(witaNow.getUTCFullYear(), witaNow.getUTCMonth(), witaNow.getUTCDate(), 0, 0, 0) - 8 * 60 * 60 * 1000
    );
    const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000 - 1);

    const todayWhere = {
      booking: { status: BookingStatus.approved },
      start_time: { lte: todayEnd },
      end_time: { gte: todayStart },
    };

    const upcomingWhere = {
      booking: { status: BookingStatus.approved },
      end_time: { gte: now },
      start_time: { lte: next7Days },
    };

    const pendingBapWhere = {
      booking: {
        status: BookingStatus.approved,
        booking_code: { not: { startsWith: 'VIP-' } },
      },
      // Hanya jadwal acara utama (bukan Gladi Resik) yang wajib penyelesaian BAP
      usage_type: { in: ['main_event_fullday', 'main_event_halfday'] as any },
      bap_status: { not: 'COMPLETED' as const },
      start_time: { lte: now },
    };

    const completedBapWhere = {
      booking: {
        status: BookingStatus.approved,
        booking_code: { not: { startsWith: 'VIP-' } },
      },
      bap_status: 'COMPLETED' as const,
    };

    const activeWhere =
      scope === 'today'
        ? todayWhere
        : scope === 'pending_bap'
          ? pendingBapWhere
          : scope === 'completed_bap'
            ? completedBapWhere
            : upcomingWhere;

    const [schedules, todayCount, upcomingCount, pendingBapCount, completedBapCount] = await Promise.all([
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
        take: scope === 'completed_bap' ? 50 : undefined,
      }),
      prisma.schedules.count({ where: todayWhere }),
      prisma.schedules.count({ where: upcomingWhere }),
      prisma.schedules.count({ where: pendingBapWhere }),
      prisma.schedules.count({ where: completedBapWhere }),
    ]);

    const enriched = schedules.map((s) => ({
      ...s,
      is_quick_block: s.booking?.booking_code?.startsWith('VIP-') || false,
    }));

    res.status(200).json({
      data: enriched,
      summary: {
        today: todayCount,
        upcoming: upcomingCount,
        pending_bap: pendingBapCount,
        completed_bap: completedBapCount,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /api/operations/inventories
// Get all inventories (with real remaining stock on target booking dates when booking_id is supplied)
export const getInventories = async (req: Request, res: Response): Promise<void> => {
  try {
    const bookingId = typeof req.query.booking_id === 'string' ? req.query.booking_id.trim() : '';
    const inventories = await prisma.inventories.findMany({
      orderBy: { item_name: 'asc' },
    });

    if (!bookingId) {
      res.status(200).json({ data: inventories });
      return;
    }

    const targetBooking = await prisma.bookings.findUnique({
      where: { id: bookingId },
      include: { schedules: true },
    });

    if (!targetBooking || targetBooking.schedules.length === 0) {
      res.status(200).json({
        data: inventories.map((inv) => ({
          ...inv,
          borrowed_by_others: 0,
          available_stock: inv.status === 'maintenance' ? 0 : inv.total_quantity,
        })),
      });
      return;
    }

    const mainSchedule =
      targetBooking.schedules.find(
        (s) => s.usage_type === 'main_event_fullday' || s.usage_type === 'main_event_halfday'
      ) || targetBooking.schedules[0];

    const overlappingSchedules = await prisma.schedules.findMany({
      where: {
        booking_id: { not: bookingId },
        booking: {
          status: BookingStatus.approved,
          inventories: { some: {} },
        },
        start_time: { lt: mainSchedule.end_time },
        end_time: { gt: mainSchedule.start_time },
      },
      include: {
        booking: {
          include: { inventories: true },
        },
      },
    });

    const borrowedMap = new Map<string, number>();
    const seenBookingIds = new Set<string>();
    for (const s of overlappingSchedules) {
      if (seenBookingIds.has(s.booking_id)) continue;
      seenBookingIds.add(s.booking_id);
      for (const bi of s.booking.inventories) {
        borrowedMap.set(bi.inventory_id, (borrowedMap.get(bi.inventory_id) || 0) + bi.quantity_borrowed);
      }
    }

    const enriched = inventories.map((inv) => {
      const borrowedByOthers = borrowedMap.get(inv.id) || 0;
      const availableStock =
        inv.status === 'maintenance' ? 0 : Math.max(0, inv.total_quantity - borrowedByOthers);
      return {
        ...inv,
        borrowed_by_others: borrowedByOthers,
        available_stock: availableStock,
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

    // Cari jadwal utama
    const mainSchedule = targetBooking.schedules.find(s => s.usage_type === 'main_event_fullday' || s.usage_type === 'main_event_halfday') || targetBooking.schedules[0];
    const { start_time, end_time } = mainSchedule;

    // Cari booking LAIN yang menggunakan inventory ini pada waktu yang overlap (kecualikan booking ini sendiri)
    const overlappingBookings = await prisma.schedules.findMany({
      where: {
        booking_id: { not: booking_id },
        booking: {
          status: BookingStatus.approved,
          inventories: {
            some: { inventory_id }
          }
        },
        start_time: { lt: end_time },
        end_time: { gt: start_time },
      },
      include: {
        booking: {
          include: {
            inventories: { where: { inventory_id } }
          }
        }
      }
    });

    let totalBorrowed = 0;
    const seenBookingIds = new Set<string>();
    for (const schedule of overlappingBookings) {
      if (!seenBookingIds.has(schedule.booking_id)) {
        seenBookingIds.add(schedule.booking_id);
        const inv = schedule.booking.inventories.find(i => i.inventory_id === inventory_id);
        if (inv) totalBorrowed += inv.quantity_borrowed;
      }
    }

    const availableStock = inventory.total_quantity - totalBorrowed;
    if (parsedQty > availableStock) {
      res.status(400).json({ error: `Stok tidak mencukupi pada rentang waktu ini. Sisa stok riil: ${availableStock}` });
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
