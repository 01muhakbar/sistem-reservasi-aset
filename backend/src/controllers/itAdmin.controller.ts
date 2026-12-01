import { KycStatus, PrismaClient, Role } from '@prisma/client';
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { recordAuditLog } from '../services/audit.service';
import { getMaskedSmtpConfig, normalizeSmtpFrom, saveSmtpConfig, sendSmtpTestEmail } from '../services/mail.service';

const prisma = new PrismaClient();
const STAFF_ROLES: Role[] = [Role.kasubdit, Role.pengelola, Role.it_admin, Role.auditor];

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
        kyc_status: true,
        is_active: true,
        created_at: true,
        updated_at: true,
      },
      orderBy: { created_at: 'desc' },
    });

    res.status(200).json({ data: users });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat daftar pengguna.' });
  }
};

// POST /api/it-admin/users/staff
export const createStaffUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = (req as any).user.id;
    const { name, email, password, role, department_or_faculty } = req.body;

    if (!name || !email || !password || !role) {
      res.status(400).json({ error: 'Nama, email, kata sandi, dan role staf wajib diisi.' });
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

    const existing = await prisma.users.findUnique({ where: { email } });
    if (existing) {
      res.status(400).json({ error: 'Email sudah terdaftar.' });
      return;
    }

    const password_hash = await bcrypt.hash(String(password), 12);

    const createdUser = await prisma.$transaction(async (tx) => {
      const user = await tx.users.create({
        data: {
          name,
          email,
          password_hash,
          role: role as Role,
          department_or_faculty: department_or_faculty || null,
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
    const { role, is_active, department_or_faculty } = req.body;

    const existing = await prisma.users.findUnique({
      where: { id: targetId },
      select: { id: true, email: true, role: true, is_active: true, department_or_faculty: true },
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

    if (role !== undefined && !Object.values(Role).includes(role as Role)) {
      res.status(400).json({ error: 'Role tidak valid.' });
      return;
    }

    const updatedUser = await prisma.$transaction(async (tx) => {
      const updated = await tx.users.update({
        where: { id: targetId },
        data: {
          ...(role !== undefined ? { role: role as Role } : {}),
          ...(typeof is_active === 'boolean' ? { is_active } : {}),
          ...(department_or_faculty !== undefined ? { department_or_faculty } : {}),
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          department_or_faculty: true,
          kyc_status: true,
          is_active: true,
          updated_at: true,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'UPDATE_USER_ACCESS',
        targetEntity: 'User',
        targetId: updated.id,
        oldValue: {
          role: existing.role,
          is_active: existing.is_active,
          department_or_faculty: existing.department_or_faculty,
        },
        newValue: {
          role: updated.role,
          is_active: updated.is_active,
          department_or_faculty: updated.department_or_faculty,
        },
        req,
      });

      return updated;
    });

    res.status(200).json({ message: 'Akses pengguna berhasil diperbarui.', data: updatedUser });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui akses pengguna.' });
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
    const { to_email } = req.body;

    if (!to_email) {
      res.status(400).json({ error: 'Alamat email tujuan (to_email) wajib diisi.' });
      return;
    }

    const result = await sendSmtpTestEmail(String(to_email));

    await recordAuditLog(prisma, {
      actorId,
      action: 'TEST_SMTP',
      targetEntity: 'SystemConfig',
      targetId: 'smtp',
      newValue: { to_email, host: result.host, port: result.port },
      req,
    });

    res.status(200).json({
      message: `Email uji berhasil dikirim ke ${to_email} via ${result.host}:${result.port}.`,
      data: result,
    });
  } catch (error: any) {
    res.status(400).json({ error: error.message || 'Gagal menghubungkan ke server SMTP.' });
  }
};
