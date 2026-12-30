import { PrismaClient, KycStatus, Role } from '@prisma/client';
import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  ENABLE_MOCK_SSO,
  FRONTEND_URL,
  JWT_SECRET,
  getAuthCookieOptions,
} from '../config/env';
import { sendPasswordResetEmail } from '../services/mail.service';
import { createNotification } from '../services/notification.service';
import { recordAuditLog } from '../services/audit.service';
import { validateKycFileBuffer } from '../utils/kycStorage';

const prisma = new PrismaClient();
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STAFF_ROLES: Role[] = [Role.kasubdit, Role.pengelola, Role.it_admin, Role.auditor];
const APPLICANT_ROLES: Role[] = [Role.mahasiswa, Role.fakultas, Role.internal_institusi, Role.umum_komersial];

function getApplicantRoleLabel(role: Role): string {
  switch (role) {
    case Role.mahasiswa:
      return 'Mahasiswa / Organisasi';
    case Role.fakultas:
      return 'Fakultas / Unit';
    case Role.internal_institusi:
      return 'Internal Institusi';
    case Role.umum_komersial:
      return 'Eksternal / EO / Umum';
    default:
      return 'Pemohon';
  }
}

const cleanupUploadedFile = (req: Request) => {
  if (req.file?.path && fs.existsSync(req.file.path)) {
    try {
      fs.unlinkSync(req.file.path);
    } catch {
      // ignore cleanup failure
    }
  }
};

// Set JWT Cookie Helper
const sendTokenResponse = (user: any, statusCode: number, res: Response, message: string) => {
  const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '1d' });
  
  res.cookie('token', token, getAuthCookieOptions(true));

  res.status(statusCode).json({
    message,
    data: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      department_or_faculty: user.department_or_faculty || null,
      kyc_status: user.kyc_status
    }
  });
};

// 1. Login Publik (Lokal/Bcrypt - Khusus Eksternal & Non-Staf)
export const loginPublic = async (req: Request, res: Response): Promise<void> => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email dan kata sandi wajib diisi.' });
      return;
    }

    const user = await prisma.users.findUnique({ where: { email } });
    if (!user || !user.password_hash) {
      res.status(401).json({ error: 'Email atau kata sandi tidak cocok.' });
      return;
    }

    // Verify password BEFORE exposing account status or staff role to prevent account enumeration
    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      res.status(401).json({ error: 'Email atau kata sandi tidak cocok.' });
      return;
    }

    if (!user.is_active) {
      res.status(403).json({ error: 'Akun Anda telah dinonaktifkan. Hubungi administrator.' });
      return;
    }

    if (STAFF_ROLES.includes(user.role)) {
      res.status(403).json({
        error: 'Akun staf dan pengelola wajib masuk melalui Portal Staf.',
        redirectPortal: '/staff/login',
      });
      return;
    }

    // Walaupun KYC Pending, mereka tetap boleh login ke Dashboard,
    // tapi tidak boleh booking (dicek di middleware KYC).
    sendTokenResponse(user, 200, res, 'Login sukses.');
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// 1b. Login Portal Staf (Khusus Kasubdit, Pengelola, IT Admin, & Auditor)
export const loginStaff = async (req: Request, res: Response): Promise<void> => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email dan kata sandi wajib diisi.' });
      return;
    }

    const user = await prisma.users.findUnique({ where: { email } });
    if (!user || !user.password_hash) {
      res.status(401).json({ error: 'Email staf atau kata sandi tidak valid.' });
      return;
    }

    // Verify password BEFORE exposing account status or role to prevent account enumeration
    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      res.status(401).json({ error: 'Email staf atau kata sandi tidak valid.' });
      return;
    }

    if (!user.is_active) {
      res.status(403).json({ error: 'Akun staf Anda telah dinonaktifkan. Hubungi IT Admin.' });
      return;
    }

    if (!STAFF_ROLES.includes(user.role)) {
      res.status(403).json({
        error: 'Akses ditolak. Portal ini khusus untuk Staf dan Pengelola.',
        redirectPortal: '/login',
      });
      return;
    }

    try {
      await recordAuditLog(prisma, {
        actorId: user.id,
        action: 'STAFF_LOGIN',
        targetEntity: 'User',
        targetId: user.id,
        newValue: { email: user.email, role: user.role },
        req,
      });
    } catch {
      // Non-blocking audit log
    }

    sendTokenResponse(user, 200, res, 'Login staf sukses.');
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// 2. Login Internal (SSO Mock - Dinonaktifkan di Production)
export const loginSSO = async (req: Request, res: Response): Promise<void> => {
  try {
    if (process.env.NODE_ENV === 'production' || !ENABLE_MOCK_SSO) {
      res.status(403).json({
        error: 'Autentikasi SSO resmi sedang dalam tahap integrasi. Gunakan jalur login resmi.',
      });
      return;
    }

    const { email } = req.body; // Mock identifier from Neosia/Sikola
    if (!email) {
      res.status(400).json({ error: 'Email SSO wajib diisi.' });
      return;
    }
    
    // Simulate lookup in internal DB, or auto-provision
    let user = await prisma.users.findUnique({ where: { email } });
    
    if (!user) {
      // Auto-provision mock based on email domain
      let role = Role.mahasiswa as any;
      if (email.includes('admin') || email.includes('kasubdit' as any)) role = Role.kasubdit;
      else if (email.includes('dosen')) role = Role.fakultas;
      else if (email.includes('pengelola' as any)) role = Role.pengelola;

      user = await prisma.users.create({
        data: {
          name: email.split('@')[0],
          email,
          role,
          kyc_status: KycStatus.NONE, // Internal tak perlu KYC
        }
      });
    }

    sendTokenResponse(user, 200, res, 'SSO Login sukses.');
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// 3. Register Publik & Kampus Mandiri (KYC Multi-Role Pemohon - Dokumen Tersimpan di DB)
export const registerPublic = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const departmentOrFaculty =
      typeof req.body?.department_or_faculty === 'string' ? req.body.department_or_faculty.trim() : '';
    const rawRole = typeof req.body?.role === 'string' ? req.body.role.trim() : Role.umum_komersial;

    if (!APPLICANT_ROLES.includes(rawRole as Role)) {
      cleanupUploadedFile(req);
      res.status(400).json({ error: 'Kategori pemohon yang dipilih tidak valid.' });
      return;
    }
    const targetRole = rawRole as Role;

    if (!name || !departmentOrFaculty || !email || !password) {
      cleanupUploadedFile(req);
      res.status(400).json({
        error: 'Nama penanggung jawab, asal instansi/unit/organisasi, email, dan kata sandi wajib diisi.',
      });
      return;
    }

    if (name.length > 120 || departmentOrFaculty.length > 160 || email.length > 190) {
      cleanupUploadedFile(req);
      res.status(400).json({ error: 'Panjang nama, instansi, atau email melebihi batas yang diizinkan.' });
      return;
    }

    if (!EMAIL_REGEX.test(email)) {
      cleanupUploadedFile(req);
      res.status(400).json({ error: 'Format alamat email tidak valid.' });
      return;
    }

    if (password.length < 8) {
      cleanupUploadedFile(req);
      res.status(400).json({ error: 'Kata sandi minimal 8 karakter.' });
      return;
    }

    // Wajib mengunggah file asli (menutup celah IDOR req.body.identity_doc_url)
    const validatedDoc = validateKycFileBuffer(req.file);
    if (!validatedDoc.ok) {
      cleanupUploadedFile(req);
      res.status(400).json({ error: validatedDoc.error });
      return;
    }

    const existingUser = await prisma.users.findUnique({ where: { email } });
    if (existingUser) {
      cleanupUploadedFile(req);
      res.status(400).json({ error: 'Email sudah terdaftar. Silakan masuk atau gunakan email lain.' });
      return;
    }

    const password_hash = await bcrypt.hash(password, 12);

    const newUser = await prisma.users.create({
      data: {
        name,
        email,
        password_hash,
        role: targetRole,
        department_or_faculty: departmentOrFaculty,
        kyc_status: KycStatus.PENDING,
        identity_doc_url: validatedDoc.virtualFilename,
        identity_doc_data: validatedDoc.base64,
        identity_doc_mime: validatedDoc.mime,
      },
    });

    const roleLabel = getApplicantRoleLabel(targetRole);

    await createNotification({
      role_target: 'KASUBDIT',
      title: `Verifikasi Akun Baru (${roleLabel})`,
      message: `Pendaftar ${newUser.name} (${departmentOrFaculty} · ${roleLabel}) menunggu verifikasi dokumen identitas Anda.`,
      action_url: '/admin?view=kyc',
      urgency: 'MEDIUM',
      email: {
        subject: `Verifikasi Akun Pemohon Baru (${roleLabel})`,
        headline: 'Pendaftaran Akun Pemohon Menunggu Verifikasi Identitas',
        badgeText: `KYC PENDING · ${roleLabel.toUpperCase()}`,
        badgeTone: 'amber',
        ctaLabel: 'Tinjau Dokumen Identitas',
        details: [
          { label: 'Kategori Pemohon', value: roleLabel },
          { label: 'Nama Penanggung Jawab', value: newUser.name },
          { label: 'Asal Instansi / Unit', value: departmentOrFaculty },
          { label: 'Email', value: newUser.email },
        ],
      },
    });

    await createNotification({
      user_id: newUser.id,
      role_target: 'PENGGUNA',
      title: 'Registrasi Diterima (Menunggu Verifikasi)',
      message: `Akun ${roleLabel} Anda berhasil didaftarkan dan sedang dalam antrean verifikasi identitas oleh Kasubdit.`,
      action_url: '/user/dashboard',
      urgency: 'LOW',
      email: {
        subject: 'Registrasi Akun Baruga Reserve Diterima',
        headline: 'Pendaftaran Akun Pemohon Berhasil Dikirim',
        badgeText: 'MENUNGGU VERIFIKASI',
        badgeTone: 'amber',
        ctaLabel: 'Buka Ruang Kerja Saya',
        details: [
          { label: 'Kategori Akun', value: roleLabel },
          { label: 'Asal Instansi / Unit', value: departmentOrFaculty },
        ],
      },
    });

    sendTokenResponse(newUser, 201, res, 'Registrasi berhasil. Menunggu verifikasi Kasubdit.');
  } catch (error: any) {
    cleanupUploadedFile(req);
    res.status(500).json({ error: error.message });
  }
};

// 4. Lupa Kata Sandi (SMTP + SHA-256 PasswordResetToken)
export const forgotPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) {
      res.status(400).json({ error: 'Email wajib diisi.' });
      return;
    }

    if (!EMAIL_REGEX.test(email) || email.length > 190) {
      res.status(400).json({ error: 'Format alamat email tidak valid.' });
      return;
    }

    const user = await prisma.users.findUnique({ where: { email } });

    if (!user || !user.is_active || !user.password_hash) {
      // Always return success to prevent account enumeration
      res.status(200).json({ message: 'Jika email terdaftar, instruksi pemulihan telah dikirim.' });
      return;
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    await prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { user_id: user.id, used_at: null },
        data: { used_at: new Date() },
      });

      await tx.passwordResetToken.create({
        data: {
          user_id: user.id,
          token_hash: tokenHash,
          expires_at: expiresAt,
        },
      });
    });

    const resetLink = `${FRONTEND_URL}/reset-password?token=${rawToken}`;
    try {
      await sendPasswordResetEmail(user.email, user.name, resetLink);
    } catch (mailErr: any) {
      // Never leak raw SMTP failures or account existence to public callers
      console.error('[SMTP RESET ERROR] Gagal mengirim email pemulihan kata sandi:', mailErr?.message || mailErr);
    }

    res.status(200).json({ message: 'Jika email terdaftar, instruksi pemulihan telah dikirim.' });
  } catch (error: any) {
    console.error('[FORGOT PASSWORD ERROR]:', error?.message || error);
    res.status(500).json({ error: 'Terjadi kesalahan saat memproses permintaan pemulihan.' });
  }
};

// 5. Reset Kata Sandi
export const resetPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const { token, new_password } = req.body;
    if (!token || !new_password) {
      res.status(400).json({ error: 'Token dan kata sandi baru diperlukan.' });
      return;
    }

    if (String(new_password).length < 8) {
      res.status(400).json({ error: 'Kata sandi baru minimal 8 karakter.' });
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');

    const resetRecord = await prisma.passwordResetToken.findFirst({
      where: {
        token_hash: tokenHash,
        used_at: null,
        expires_at: { gt: new Date() },
      },
      include: { user: true },
    });

    if (!resetRecord || !resetRecord.user.is_active) {
      res.status(400).json({ error: 'Sesi pemulihan tidak valid atau telah kedaluwarsa.' });
      return;
    }

    const password_hash = await bcrypt.hash(String(new_password), 12);

    await prisma.$transaction(async (tx) => {
      await tx.users.update({
        where: { id: resetRecord.user_id },
        data: { password_hash },
      });

      await tx.passwordResetToken.update({
        where: { id: resetRecord.id },
        data: { used_at: new Date() },
      });
    });

    const isStaff = STAFF_ROLES.includes(resetRecord.user.role);
    res.status(200).json({
      message: 'Kata sandi berhasil diatur ulang. Silakan masuk kembali.',
      login_path: isStaff ? '/staff/login' : '/login',
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// 6. Get Current User (Me) - Untuk Frontend Load Sesi
export const getMe = async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  try {
    const userId = (req as any).user.id;
    const user = await prisma.users.findUnique({ where: { id: userId } });
    if (!user || !user.is_active) {
      res.status(403).json({ error: 'Akun tidak aktif atau tidak ditemukan.' });
      return;
    }
    res.status(200).json({
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        department_or_faculty: user.department_or_faculty || null,
        kyc_status: user.kyc_status,
        is_active: user.is_active
      }
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// 7. Logout
export const logout = (req: Request, res: Response): void => {
  res.clearCookie('token', getAuthCookieOptions());
  res.status(200).json({ message: 'Logout berhasil.' });
};
