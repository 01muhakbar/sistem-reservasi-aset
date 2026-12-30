import { BookingStatus, InventoryStatus, KycStatus, PrismaClient, ReputationFlag, Role, RoleTarget, UrgencyLevel, VenueStatus } from '@prisma/client';
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import path from 'path';
import { recordAuditLog } from '../services/audit.service';
import { createNotification } from '../services/notification.service';
import { getMaskedSmtpConfig, normalizeSmtpFrom, saveSmtpConfig, sendSmtpTestEmail } from '../services/mail.service';
import { resolveKycDocType } from '../utils/kycStorage';

const prisma = new PrismaClient();
const STAFF_ROLES: Role[] = [Role.kasubdit, Role.pengelola, Role.it_admin, Role.auditor];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// GET /api/it-admin/users
export const listUsers = async (req: Request, res: Response): Promise<void> => {
  try {
    const users = await prisma.users.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        department_or_faculty: true,
        identity_doc_url: true,
        identity_doc_mime: true,
        kyc_status: true,
        reputation_flag: true,
        is_active: true,
        created_at: true,
        updated_at: true,
      },
      orderBy: { created_at: 'desc' },
    });

    const formattedUsers = users.map((u) => {
      const hasDoc = Boolean(u.identity_doc_url || u.identity_doc_mime);
      const { identity_doc_mime, ...rest } = u;
      return {
        ...rest,
        identity_doc_type: resolveKycDocType(u.identity_doc_url, identity_doc_mime),
        identity_doc_url: hasDoc ? `/api/kyc/documents/${u.id}` : null,
      };
    });

    const kyc_summary = {
      total: formattedUsers.length,
      pending: formattedUsers.filter((u) => u.kyc_status === KycStatus.PENDING).length,
      verified: formattedUsers.filter((u) => u.kyc_status === KycStatus.VERIFIED).length,
      rejected: formattedUsers.filter((u) => u.kyc_status === KycStatus.REJECTED).length,
      none: formattedUsers.filter((u) => u.kyc_status === KycStatus.NONE).length,
    };

    res.status(200).json({ data: formattedUsers, kyc_summary });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat daftar pengguna.' });
  }
};

// POST /api/it-admin/users/staff
export const createStaffUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const { name, email, password, role, department_or_faculty } = req.body;
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanDept = typeof department_or_faculty === 'string' ? department_or_faculty.trim() : '';

    if (!cleanName || !cleanEmail || !password || !role) {
      res.status(400).json({ error: 'Nama, email, kata sandi, dan role staf wajib diisi.' });
      return;
    }

    if (cleanName.length > 120 || cleanEmail.length > 190 || cleanDept.length > 160) {
      res.status(400).json({ error: 'Panjang nama, email, atau unit kerja melebihi batas maksimal.' });
      return;
    }

    if (!EMAIL_REGEX.test(cleanEmail)) {
      res.status(400).json({ error: 'Format alamat email staf tidak valid.' });
      return;
    }

    if (String(password).length < 8) {
      res.status(400).json({ error: 'Kata sandi minimal 8 karakter.' });
      return;
    }

    if (!STAFF_ROLES.includes(role as Role)) {
      res.status(400).json({ error: 'Role staf tidak valid. Pilihan: kasubdit, pengelola, it_admin, auditor.' });
      return;
    }

    const existing = await prisma.users.findUnique({ where: { email: cleanEmail } });
    if (existing) {
      res.status(400).json({ error: 'Email sudah terdaftar.' });
      return;
    }

    const password_hash = await bcrypt.hash(String(password), 12);

    const createdUser = await prisma.$transaction(async (tx) => {
      const user = await tx.users.create({
        data: {
          name: cleanName,
          email: cleanEmail,
          password_hash,
          role: role as Role,
          department_or_faculty: cleanDept || null,
          kyc_status: KycStatus.NONE,
          is_active: true,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          department_or_faculty: true,
          kyc_status: true,
          is_active: true,
          created_at: true,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'CREATE_STAFF_ACCOUNT',
        targetEntity: 'User',
        targetId: user.id,
        newValue: { email: user.email, role: user.role, is_active: user.is_active },
        req,
      });

      return user;
    });

    res.status(201).json({ message: 'Akun staf berhasil dibuat.', data: createdUser });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal membuat akun staf.' });
  }
};

// PATCH /api/it-admin/users/:id
export const updateUserAccess = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const targetId = String(req.params.id);
    const { name, role, is_active, department_or_faculty, reputation_flag, kyc_status, kyc_reason } = req.body;

    const existing = await prisma.users.findUnique({
      where: { id: targetId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        is_active: true,
        department_or_faculty: true,
        kyc_status: true,
        reputation_flag: true,
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }

    if (targetId === actorId && is_active === false) {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
      return;
    }

    if (targetId === actorId && role && role !== existing.role) {
      res.status(400).json({ error: 'Anda tidak dapat mengubah role akun Anda sendiri.' });
      return;
    }

    let normalizedName: string | undefined;
    if (name !== undefined) {
      normalizedName = String(name).trim();
      if (!normalizedName) {
        res.status(400).json({ error: 'Nama lengkap / organisasi tidak boleh kosong.' });
        return;
      }
      if (normalizedName.length > 120) {
        res.status(400).json({ error: 'Panjang nama maksimal 120 karakter.' });
        return;
      }
    }

    const normalizedDept =
      department_or_faculty !== undefined
        ? String(department_or_faculty).trim().slice(0, 160) || null
        : undefined;

    if (role !== undefined && !Object.values(Role).includes(role as Role)) {
      res.status(400).json({ error: 'Role tidak valid.' });
      return;
    }

    if (reputation_flag !== undefined && !Object.values(ReputationFlag).includes(reputation_flag as ReputationFlag)) {
      res.status(400).json({ error: 'Reputation flag tidak valid.' });
      return;
    }

    if (kyc_status !== undefined && !Object.values(KycStatus).includes(kyc_status as KycStatus)) {
      res.status(400).json({ error: 'Status KYC tidak valid.' });
      return;
    }

    const effectiveRole = (role !== undefined ? (role as Role) : existing.role);
    const isTargetStaff = STAFF_ROLES.includes(effectiveRole);
    const effectiveKycStatus: KycStatus | undefined = isTargetStaff
      ? (existing.kyc_status !== KycStatus.NONE || kyc_status !== undefined ? KycStatus.NONE : undefined)
      : (kyc_status !== undefined ? (kyc_status as KycStatus) : undefined);

    const updatedUser = await prisma.$transaction(async (tx) => {
      const updated = await tx.users.update({
        where: { id: targetId },
        data: {
          ...(normalizedName !== undefined ? { name: normalizedName } : {}),
          ...(role !== undefined ? { role: role as Role } : {}),
          ...(typeof is_active === 'boolean' ? { is_active } : {}),
          ...(normalizedDept !== undefined ? { department_or_faculty: normalizedDept } : {}),
          ...(effectiveKycStatus !== undefined ? { kyc_status: effectiveKycStatus } : {}),
          ...(reputation_flag !== undefined ? { reputation_flag: reputation_flag as ReputationFlag } : {}),
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          department_or_faculty: true,
          identity_doc_url: true,
          identity_doc_mime: true,
          kyc_status: true,
          reputation_flag: true,
          is_active: true,
          created_at: true,
          updated_at: true,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'UPDATE_USER_ACCESS',
        targetEntity: 'User',
        targetId: updated.id,
        oldValue: {
          name: existing.name,
          role: existing.role,
          is_active: existing.is_active,
          department_or_faculty: existing.department_or_faculty,
          kyc_status: existing.kyc_status,
          reputation_flag: existing.reputation_flag,
        },
        newValue: {
          name: updated.name,
          role: updated.role,
          is_active: updated.is_active,
          department_or_faculty: updated.department_or_faculty,
          kyc_status: updated.kyc_status,
          reputation_flag: updated.reputation_flag,
          ...(kyc_reason ? { kyc_reason: String(kyc_reason).trim() } : {}),
        },
        req,
      });

      return updated;
    });

    if (kyc_status !== undefined && updatedUser.kyc_status !== existing.kyc_status) {
      if (updatedUser.kyc_status === KycStatus.VERIFIED) {
        await createNotification({
          role_target: RoleTarget.PENGGUNA,
          user_id: updatedUser.id,
          title: 'Akun Pemohon Disetujui (KYC Verified)',
          message: `Verifikasi akun Anda (${updatedUser.name}) telah disetujui oleh administrator sistem. Anda sekarang dapat mengajukan reservasi fasilitas.`,
          action_url: '/user/dashboard',
          urgency: UrgencyLevel.LOW,
          email: {
            badgeText: 'Akun Terverifikasi',
            badgeTone: 'emerald',
            ctaLabel: 'Buka Ruang Kerja',
          },
        });
      } else if (updatedUser.kyc_status === KycStatus.REJECTED) {
        const reasonText = kyc_reason ? String(kyc_reason).trim() : 'Dokumen identitas perlu diperbarui.';
        await createNotification({
          role_target: RoleTarget.PENGGUNA,
          user_id: updatedUser.id,
          title: 'Verifikasi Akun Ditolak (KYC Rejected)',
          message: `Pengajuan verifikasi akun Anda (${updatedUser.name}) ditolak. Alasan: ${reasonText}`,
          action_url: '/user/dashboard',
          urgency: UrgencyLevel.HIGH,
          email: {
            badgeText: 'KYC Ditolak',
            badgeTone: 'red',
            ctaLabel: 'Perbaiki Dokumen di Dashboard',
            details: [{ label: 'Alasan Penolakan', value: reasonText }],
          },
        });
      }
    }

    const hasDoc = Boolean(updatedUser.identity_doc_url || updatedUser.identity_doc_mime);
    const { identity_doc_mime, ...cleanUpdatedUser } = updatedUser;
    res.status(200).json({
      message: 'Akses & profil pengguna berhasil diperbarui.',
      data: {
        ...cleanUpdatedUser,
        identity_doc_type: resolveKycDocType(updatedUser.identity_doc_url, identity_doc_mime),
        identity_doc_url: hasDoc ? `/api/kyc/documents/${updatedUser.id}` : null,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui akses pengguna.' });
  }
};

// POST /api/it-admin/users/:id/reset-password
export const resetUserPasswordByAdmin = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const targetId = String(req.params.id);
    const { new_password } = req.body;

    if (!new_password || String(new_password).length < 8) {
      res.status(400).json({ error: 'Kata sandi baru minimal 8 karakter.' });
      return;
    }

    const existing = await prisma.users.findUnique({
      where: { id: targetId },
      select: { id: true, email: true },
    });

    if (!existing) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }

    const password_hash = await bcrypt.hash(String(new_password), 12);

    await prisma.$transaction(async (tx) => {
      await tx.users.update({
        where: { id: targetId },
        data: { password_hash },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'RESET_USER_PASSWORD',
        targetEntity: 'User',
        targetId,
        newValue: { email: existing.email, password_reset: true },
        req,
      });
    });

    res.status(200).json({ message: `Kata sandi untuk ${existing.email} berhasil direset.` });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal mereset kata sandi pengguna.' });
  }
};

// GET /api/it-admin/smtp
export const getSmtpSettings = async (_req: Request, res: Response): Promise<void> => {
  try {
    const config = await getMaskedSmtpConfig();
    res.status(200).json({ data: config });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal mengambil konfigurasi SMTP.' });
  }
};

// PUT /api/it-admin/smtp
export const updateSmtpSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const { host, port, secure, user, pass, from } = req.body;

    if (!host || !user) {
      res.status(400).json({ error: 'SMTP Host dan SMTP User wajib diisi.' });
      return;
    }

    const parsedPort = Number(port || 465);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      res.status(400).json({ error: 'SMTP Port tidak valid.' });
      return;
    }

    await saveSmtpConfig({
      host: String(host),
      port: parsedPort,
      secure: Boolean(secure),
      user: String(user),
      pass: pass ? String(pass) : undefined,
      from: from ? String(from) : undefined,
    });

    await recordAuditLog(prisma, {
      actorId,
      action: 'UPDATE_SMTP_CONFIG',
      targetEntity: 'SystemConfig',
      targetId: 'smtp',
      newValue: {
        host: String(host).trim(),
        port: parsedPort,
        secure: Boolean(secure),
        user: String(user).trim(),
        from: normalizeSmtpFrom(from ? String(from) : undefined, String(user)),
        password_updated: Boolean(pass && String(pass).trim()),
      },
      req,
    });

    const updatedMasked = await getMaskedSmtpConfig();
    res.status(200).json({ message: 'Konfigurasi SMTP berhasil disimpan dan dienkripsi.', data: updatedMasked });
  } catch (error: any) {
    res.status(400).json({ error: error.message || 'Gagal menyimpan konfigurasi SMTP.' });
  }
};

// POST /api/it-admin/test-smtp
export const testSmtpConnection = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const rawEmail = typeof req.body?.to_email === 'string' ? req.body.to_email.trim().toLowerCase() : '';

    if (!rawEmail) {
      res.status(400).json({ error: 'Alamat email tujuan (to_email) wajib diisi.' });
      return;
    }

    if (!EMAIL_REGEX.test(rawEmail)) {
      res.status(400).json({ error: 'Format alamat email tujuan uji SMTP tidak valid.' });
      return;
    }

    const result = await sendSmtpTestEmail(rawEmail);

    await recordAuditLog(prisma, {
      actorId,
      action: 'TEST_SMTP',
      targetEntity: 'SystemConfig',
      targetId: 'smtp',
      newValue: { to_email: rawEmail, host: result.host, port: result.port },
      req,
    });

    res.status(200).json({
      message: `Email uji berhasil dikirim ke ${rawEmail} via ${result.host}:${result.port}.`,
      data: result,
    });
  } catch (error: any) {
    res.status(400).json({ error: error.message || 'Gagal menghubungkan ke server SMTP.' });
  }
};

// GET /api/it-admin/venues
export const listVenuesAdmin = async (_req: Request, res: Response): Promise<void> => {
  try {
    const venues = await prisma.venues.findMany({
      include: {
        _count: { select: { schedules: true } },
      },
      orderBy: { name: 'asc' },
    });
    res.status(200).json({ data: venues });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat daftar fasilitas.' });
  }
};

// POST /api/it-admin/venues
export const createVenueAdmin = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const { name, capacity, status } = req.body;
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const parsedCapacity = Number(capacity);

    if (!cleanName || !Number.isInteger(parsedCapacity) || parsedCapacity < 1) {
      res.status(400).json({ error: 'Nama fasilitas dan kapasitas (>= 1) wajib diisi.' });
      return;
    }

    const venueStatus: VenueStatus =
      status === 'under_maintenance' ? VenueStatus.under_maintenance : VenueStatus.active;

    const existing = await prisma.venues.findUnique({ where: { name: cleanName } });
    if (existing) {
      res.status(400).json({ error: 'Nama fasilitas sudah terdaftar.' });
      return;
    }

    const created = await prisma.$transaction(async (tx) => {
      const venue = await tx.venues.create({
        data: { name: cleanName, capacity: parsedCapacity, status: venueStatus },
      });
      await recordAuditLog(tx, {
        actorId,
        action: 'CREATE_VENUE',
        targetEntity: 'Venue',
        targetId: venue.id,
        newValue: { name: venue.name, capacity: venue.capacity, status: venue.status },
        req,
      });
      return venue;
    });

    res.status(201).json({ message: 'Fasilitas baru berhasil ditambahkan.', data: created });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal menambahkan fasilitas.' });
  }
};

// PATCH /api/it-admin/venues/:id
export const updateVenueAdmin = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const targetId = String(req.params.id);
    const { name, capacity, status } = req.body;

    const existing = await prisma.venues.findUnique({ where: { id: targetId } });
    if (!existing) {
      res.status(404).json({ error: 'Fasilitas tidak ditemukan.' });
      return;
    }

    const nextName = typeof name === 'string' && name.trim() ? name.trim() : undefined;
    const nextCapacity = capacity !== undefined ? Number(capacity) : undefined;
    if (nextCapacity !== undefined && (!Number.isInteger(nextCapacity) || nextCapacity < 1)) {
      res.status(400).json({ error: 'Kapasitas harus berupa bilangan bulat minimal 1.' });
      return;
    }

    if (status !== undefined && !Object.values(VenueStatus).includes(status as VenueStatus)) {
      res.status(400).json({ error: 'Status fasilitas tidak valid.' });
      return;
    }

    if (nextName !== undefined) {
      const otherVenues = await prisma.venues.findMany({
        where: { id: { not: targetId } },
        select: { name: true },
      });
      if (otherVenues.some((v) => v.name.trim().toLowerCase() === nextName.toLowerCase())) {
        res.status(400).json({ error: `Nama fasilitas "${nextName}" sudah terdaftar.` });
        return;
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const venue = await tx.venues.update({
        where: { id: targetId },
        data: {
          ...(nextName !== undefined ? { name: nextName } : {}),
          ...(nextCapacity !== undefined ? { capacity: nextCapacity } : {}),
          ...(status !== undefined ? { status: status as VenueStatus } : {}),
        },
      });
      await recordAuditLog(tx, {
        actorId,
        action: 'UPDATE_VENUE',
        targetEntity: 'Venue',
        targetId: venue.id,
        oldValue: { name: existing.name, capacity: existing.capacity, status: existing.status },
        newValue: { name: venue.name, capacity: venue.capacity, status: venue.status },
        req,
      });
      return venue;
    });

    res.status(200).json({ message: 'Data fasilitas berhasil diperbarui.', data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui fasilitas.' });
  }
};

const VALID_INVENTORY_CATEGORIES = ['MEBEL', 'AUDIO_VISUAL', 'KELISTRIKAN', 'PROTOKOL', 'LAINNYA'] as const;

function normalizeCategory(raw: unknown): string {
  const val = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return (VALID_INVENTORY_CATEGORIES as readonly string[]).includes(val) ? val : 'LAINNYA';
}

function normalizeUnit(raw: unknown): string {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!val) return 'unit';
  return val.slice(0, 24);
}

async function computeActiveAllocatedForInventory(inventoryId: string): Promise<{
  maxConcurrent: number;
  upcomingBookingCount: number;
}> {
  const now = new Date();
  const activeSchedules = await prisma.schedules.findMany({
    where: {
      end_time: { gte: now },
      booking: {
        status: BookingStatus.approved,
        inventories: { some: { inventory_id: inventoryId } },
      },
    },
    include: {
      booking: {
        include: {
          inventories: { where: { inventory_id: inventoryId } },
        },
      },
    },
  });

  const upcomingBookings = new Set<string>();
  let maxConcurrent = 0;

  for (const s of activeSchedules) {
    upcomingBookings.add(s.booking_id);
    const seenAtSlot = new Set<string>();
    let concurrent = 0;
    for (const other of activeSchedules) {
      if (other.start_time < s.end_time && other.end_time > s.start_time) {
        if (seenAtSlot.has(other.booking_id)) continue;
        seenAtSlot.add(other.booking_id);
        const bi = other.booking.inventories.find((i) => i.inventory_id === inventoryId);
        if (bi) concurrent += bi.quantity_borrowed;
      }
    }
    if (concurrent > maxConcurrent) maxConcurrent = concurrent;
  }

  return { maxConcurrent, upcomingBookingCount: upcomingBookings.size };
}

// GET /api/it-admin/inventories
export const listInventoriesAdmin = async (_req: Request, res: Response): Promise<void> => {
  try {
    const inventories = await prisma.inventories.findMany({
      include: {
        venue: { select: { id: true, name: true } },
        _count: { select: { bookings: true } },
      },
      orderBy: { item_name: 'asc' },
    });

    const enriched = await Promise.all(
      inventories.map(async (inv) => {
        const { maxConcurrent, upcomingBookingCount } = await computeActiveAllocatedForInventory(inv.id);
        return {
          ...inv,
          active_allocated: maxConcurrent,
          upcoming_booking_count: upcomingBookingCount,
          total_allocated_ever: inv._count?.bookings ?? 0,
        };
      })
    );

    res.status(200).json({ data: enriched });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat daftar inventaris.' });
  }
};

// POST /api/it-admin/inventories
export const createInventoryAdmin = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const { item_name, category, unit, venue_id, total_quantity, status, maintenance_notes } = req.body;
    const cleanName = typeof item_name === 'string' ? item_name.trim() : '';
    const parsedQty = Number(total_quantity);

    if (!cleanName || !Number.isInteger(parsedQty) || parsedQty < 0) {
      res.status(400).json({ error: 'Nama barang dan jumlah stok (>= 0) wajib diisi.' });
      return;
    }

    const cleanVenueId = typeof venue_id === 'string' && venue_id.trim() ? venue_id.trim() : null;
    if (cleanVenueId) {
      const venueExists = await prisma.venues.findUnique({ where: { id: cleanVenueId } });
      if (!venueExists) {
        res.status(404).json({ error: 'Gedung/lokasi yang dipilih tidak ditemukan.' });
        return;
      }
    }

    const existingAll = await prisma.inventories.findMany({
      select: { id: true, item_name: true, venue_id: true },
    });
    const hasDuplicate = existingAll.some(
      (i) => i.item_name.trim().toLowerCase() === cleanName.toLowerCase() && (i.venue_id || null) === cleanVenueId
    );
    if (hasDuplicate) {
      res.status(400).json({ error: `Barang "${cleanName}" sudah terdaftar pada lokasi tersebut.` });
      return;
    }

    const invCategory = normalizeCategory(category);
    const invUnit = normalizeUnit(unit);
    const invStatus: InventoryStatus =
      status === 'maintenance' ? InventoryStatus.maintenance : InventoryStatus.available;
    const cleanNotes =
      typeof maintenance_notes === 'string' && maintenance_notes.trim() ? maintenance_notes.trim() : null;

    const created = await prisma.$transaction(async (tx) => {
      const inv = await tx.inventories.create({
        data: {
          item_name: cleanName,
          category: invCategory,
          unit: invUnit,
          venue_id: cleanVenueId,
          total_quantity: parsedQty,
          status: invStatus,
          maintenance_notes: cleanNotes,
        },
        include: { venue: { select: { id: true, name: true } } },
      });
      await recordAuditLog(tx, {
        actorId,
        action: 'CREATE_INVENTORY',
        targetEntity: 'Inventory',
        targetId: inv.id,
        newValue: {
          item_name: inv.item_name,
          category: inv.category,
          unit: inv.unit,
          venue_id: inv.venue_id,
          total_quantity: inv.total_quantity,
          status: inv.status,
        },
        req,
      });
      return inv;
    });

    res.status(201).json({ message: 'Barang inventaris berhasil ditambahkan.', data: created });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal menambahkan inventaris.' });
  }
};

// PATCH /api/it-admin/inventories/:id
export const updateInventoryAdmin = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const targetId = String(req.params.id);
    const { item_name, category, unit, venue_id, total_quantity, status, maintenance_notes } = req.body;

    const existing = await prisma.inventories.findUnique({ where: { id: targetId } });
    if (!existing) {
      res.status(404).json({ error: 'Inventaris tidak ditemukan.' });
      return;
    }

    const nextName = typeof item_name === 'string' && item_name.trim() ? item_name.trim() : undefined;
    const nextQty = total_quantity !== undefined ? Number(total_quantity) : undefined;
    if (nextQty !== undefined && (!Number.isInteger(nextQty) || nextQty < 0)) {
      res.status(400).json({ error: 'Jumlah stok harus berupa bilangan bulat (>= 0).' });
      return;
    }
    if (status !== undefined && !Object.values(InventoryStatus).includes(status as InventoryStatus)) {
      res.status(400).json({ error: 'Status inventaris tidak valid.' });
      return;
    }

    let nextVenueId: string | null | undefined = undefined;
    if (venue_id !== undefined) {
      nextVenueId = typeof venue_id === 'string' && venue_id.trim() ? venue_id.trim() : null;
      if (nextVenueId) {
        const venueExists = await prisma.venues.findUnique({ where: { id: nextVenueId } });
        if (!venueExists) {
          res.status(404).json({ error: 'Gedung/lokasi yang dipilih tidak ditemukan.' });
          return;
        }
      }
    }

    const effectiveName = nextName ?? existing.item_name;
    const effectiveVenueId = nextVenueId !== undefined ? nextVenueId : existing.venue_id;
    const otherItems = await prisma.inventories.findMany({
      where: { id: { not: targetId } },
      select: { item_name: true, venue_id: true },
    });
    if (
      otherItems.some(
        (i) => i.item_name.trim().toLowerCase() === effectiveName.toLowerCase() && (i.venue_id || null) === (effectiveVenueId || null)
      )
    ) {
      res.status(400).json({ error: `Barang "${effectiveName}" sudah terdaftar pada lokasi tersebut.` });
      return;
    }

    if (nextQty !== undefined) {
      const { maxConcurrent } = await computeActiveAllocatedForInventory(targetId);
      if (nextQty < maxConcurrent) {
        res.status(400).json({
          error: `Stok total tidak dapat diturunkan menjadi ${nextQty} karena ${maxConcurrent} ${existing.unit} sedang dialokasikan pada jadwal aktif/mendatang.`,
        });
        return;
      }
    }

    const nextCategory = category !== undefined ? normalizeCategory(category) : undefined;
    const nextUnit = unit !== undefined ? normalizeUnit(unit) : undefined;
    const nextNotes =
      maintenance_notes !== undefined
        ? typeof maintenance_notes === 'string' && maintenance_notes.trim()
          ? maintenance_notes.trim()
          : null
        : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      const inv = await tx.inventories.update({
        where: { id: targetId },
        data: {
          ...(nextName !== undefined ? { item_name: nextName } : {}),
          ...(nextCategory !== undefined ? { category: nextCategory } : {}),
          ...(nextUnit !== undefined ? { unit: nextUnit } : {}),
          ...(nextVenueId !== undefined ? { venue_id: nextVenueId } : {}),
          ...(nextQty !== undefined ? { total_quantity: nextQty } : {}),
          ...(status !== undefined ? { status: status as InventoryStatus } : {}),
          ...(nextNotes !== undefined ? { maintenance_notes: nextNotes } : {}),
        },
        include: { venue: { select: { id: true, name: true } } },
      });
      await recordAuditLog(tx, {
        actorId,
        action: 'UPDATE_INVENTORY',
        targetEntity: 'Inventory',
        targetId: inv.id,
        oldValue: {
          item_name: existing.item_name,
          category: existing.category,
          unit: existing.unit,
          venue_id: existing.venue_id,
          total_quantity: existing.total_quantity,
          status: existing.status,
          maintenance_notes: existing.maintenance_notes,
        },
        newValue: {
          item_name: inv.item_name,
          category: inv.category,
          unit: inv.unit,
          venue_id: inv.venue_id,
          total_quantity: inv.total_quantity,
          status: inv.status,
          maintenance_notes: inv.maintenance_notes,
        },
        req,
      });
      return inv;
    });

    res.status(200).json({ message: 'Data inventaris berhasil diperbarui.', data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui inventaris.' });
  }
};

// DELETE /api/it-admin/inventories/:id
export const deleteInventoryAdmin = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const targetId = String(req.params.id);

    const existing = await prisma.inventories.findUnique({
      where: { id: targetId },
      include: { _count: { select: { bookings: true } } },
    });
    if (!existing) {
      res.status(404).json({ error: 'Barang inventaris tidak ditemukan.' });
      return;
    }

    if ((existing._count?.bookings ?? 0) > 0) {
      res.status(400).json({
        error: 'Barang sudah memiliki riwayat alokasi acara. Ubah status menjadi Pemeliharaan alih-alih menghapus.',
      });
      return;
    }

    await prisma.$transaction(async (tx) => {
      await tx.inventories.delete({ where: { id: targetId } });
      await recordAuditLog(tx, {
        actorId,
        action: 'DELETE_INVENTORY',
        targetEntity: 'Inventory',
        targetId,
        oldValue: {
          item_name: existing.item_name,
          category: existing.category,
          unit: existing.unit,
          total_quantity: existing.total_quantity,
        },
        req,
      });
    });

    res.status(200).json({ message: `Barang "${existing.item_name}" berhasil dihapus.` });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal menghapus inventaris.' });
  }
};
