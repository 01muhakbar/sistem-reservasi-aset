import { PrismaClient, KycStatus } from '@prisma/client';
import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { PRIVATE_KYC_DIR, PUBLIC_UPLOAD_DIR } from '../config/env';
import { recordAuditLog } from '../services/audit.service';
import { createNotification } from '../services/notification.service';

const prisma = new PrismaClient();

// Get Users for KYC Review (supports ?status=PENDING|VERIFIED|REJECTED|ALL, defaults to PENDING)
export const getPendingKycUsers = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : 'PENDING';
    const statusFilter =
      rawStatus === 'ALL'
        ? { in: [KycStatus.PENDING, KycStatus.VERIFIED, KycStatus.REJECTED] }
        : rawStatus === 'VERIFIED'
          ? KycStatus.VERIFIED
          : rawStatus === 'REJECTED'
            ? KycStatus.REJECTED
            : KycStatus.PENDING;

    const [users, pendingCount, verifiedCount, rejectedCount] = await Promise.all([
      prisma.users.findMany({
        where: { kyc_status: statusFilter },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          department_or_faculty: true,
          kyc_status: true,
          identity_doc_url: true,
          created_at: true,
        },
        orderBy: { created_at: 'desc' },
      }),
      prisma.users.count({ where: { kyc_status: KycStatus.PENDING } }),
      prisma.users.count({ where: { kyc_status: KycStatus.VERIFIED } }),
      prisma.users.count({ where: { kyc_status: KycStatus.REJECTED } }),
    ]);

    const sanitizedUsers = users.map((user) => ({
      ...user,
      identity_doc_type: user.identity_doc_url
        ? path.extname(user.identity_doc_url).toLowerCase() === '.pdf'
          ? 'pdf'
          : 'image'
        : null,
      identity_doc_url: user.identity_doc_url ? `/api/kyc/documents/${user.id}` : null,
    }));

    res.status(200).json({
      data: sanitizedUsers,
      summary: {
        pending: pendingCount,
        verified: verifiedCount,
        rejected: rejectedCount,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// Serve Private KYC Document (Kasubdit, Auditor, IT Admin, or Account Owner)
export const getKycDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as any).user;
    const targetUserId = String(req.params.userId);

    if (!authUser || (!['kasubdit', 'auditor', 'it_admin'].includes(authUser.role) && authUser.id !== targetUserId)) {
      res.status(403).json({ error: 'Akses ditolak. Anda tidak memiliki izin melihat dokumen identitas ini.' });
      return;
    }

    const user = await prisma.users.findUnique({
      where: { id: targetUserId },
      select: { id: true, identity_doc_url: true },
    });

    if (!user || !user.identity_doc_url) {
      res.status(404).json({ error: 'Dokumen identitas tidak ditemukan.' });
      return;
    }

    const safeFilename = path.basename(user.identity_doc_url);
    const privateFilePath = path.join(PRIVATE_KYC_DIR, safeFilename);

    if (fs.existsSync(privateFilePath)) {
      res.sendFile(privateFilePath);
      return;
    }

    // Legacy fallback if an older record was stored under /uploads/
    if (user.identity_doc_url.startsWith('/uploads/')) {
      const legacyFilePath = path.join(PUBLIC_UPLOAD_DIR, safeFilename);
      if (fs.existsSync(legacyFilePath)) {
        res.sendFile(legacyFilePath);
        return;
      }
    }

    res.status(404).json({ error: 'Berkas dokumen tidak ditemukan di server.' });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// Verify User KYC
export const verifyKyc = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { status, reason } = req.body; // VERIFIED or REJECTED
    const actorId = (req as any).user.id;
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';

    if (!['VERIFIED', 'REJECTED'].includes(status)) {
      res.status(400).json({ error: 'Status KYC tidak valid.' });
      return;
    }

    if (status === 'REJECTED' && !cleanReason) {
      res.status(400).json({ error: 'Alasan penolakan KYC wajib diisi.' });
      return;
    }

    const user = await prisma.$transaction(async (tx) => {
      const existing = await tx.users.findUnique({
        where: { id: id as string },
        select: { id: true, email: true, kyc_status: true },
      });

      const updated = await tx.users.update({
        where: { id: id as string },
        data: { kyc_status: status as KycStatus }
      });

      await recordAuditLog(tx, {
        actorId,
        action: status === 'VERIFIED' ? 'APPROVE_KYC' : 'REJECT_KYC',
        targetEntity: 'User',
        targetId: updated.id,
        oldValue: existing ? { kyc_status: existing.kyc_status, email: existing.email } : undefined,
        newValue: {
          kyc_status: updated.kyc_status,
          email: updated.email,
          ...(cleanReason ? { reason: cleanReason } : {}),
        },
        req,
      });

      return updated;
    });

    await createNotification({
      user_id: user.id,
      role_target: 'PENGGUNA',
      title: status === 'VERIFIED' ? 'Identitas Akun Terverifikasi' : 'Verifikasi Identitas Ditolak',
      message:
        status === 'VERIFIED'
          ? 'Dokumen identitas akun Anda telah diverifikasi Kasubdit dan siap digunakan untuk pengajuan.'
          : `Verifikasi dokumen akun Anda ditolak. Alasan: ${cleanReason}`,
      action_url: '/user/dashboard',
      urgency: status === 'VERIFIED' ? 'LOW' : 'HIGH',
      email: {
        subject:
          status === 'VERIFIED'
            ? 'Akun Baruga Reserve Terverifikasi (KYC Disetujui)'
            : 'Verifikasi Identitas Akun Ditolak',
        headline:
          status === 'VERIFIED'
            ? 'Identitas Akun Anda Telah Diverifikasi'
            : 'Verifikasi Dokumen Identitas Ditolak',
        badgeText: status === 'VERIFIED' ? 'TERVERIFIKASI' : 'DITOLAK · PERLU PERBAIKAN',
        badgeTone: status === 'VERIFIED' ? 'emerald' : 'red',
        ctaLabel: 'Buka Ruang Kerja Saya',
        details: cleanReason ? [{ label: 'Alasan Penolakan', value: cleanReason }] : undefined,
      },
    });

    res.status(200).json({ message: `Status KYC akun berhasil diperbarui menjadi ${status}.`, data: { id: user.id, kyc_status: user.kyc_status } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /api/users/kyc/resubmit (Resubmit rejected/pending KYC document by account owner)
export const resubmitKyc = async (req: Request, res: Response): Promise<void> => {
  const cleanupNewFile = () => {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {
        // ignore cleanup failure
      }
    }
  };

  try {
    const authUser = (req as any).user;
    if (!authUser?.id) {
      cleanupNewFile();
      res.status(401).json({ error: 'Sesi tidak ditemukan.' });
      return;
    }

    const storedFilename = req.file ? path.basename(req.file.filename) : '';
    if (!storedFilename) {
      res.status(400).json({ error: 'Dokumen identitas pengganti (PDF/JPG/PNG) wajib diunggah.' });
      return;
    }

    const existing = await prisma.users.findUnique({
      where: { id: authUser.id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        department_or_faculty: true,
        kyc_status: true,
        identity_doc_url: true,
      },
    });

    if (!existing) {
      cleanupNewFile();
      res.status(404).json({ error: 'Akun tidak ditemukan.' });
      return;
    }

    if (existing.kyc_status === KycStatus.VERIFIED) {
      cleanupNewFile();
      res.status(400).json({ error: 'Akun Anda sudah berstatus Terverifikasi.' });
      return;
    }

    const nextName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : existing.name;
    const nextDept =
      typeof req.body?.department_or_faculty === 'string' && req.body.department_or_faculty.trim()
        ? req.body.department_or_faculty.trim()
        : existing.department_or_faculty;

    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.users.update({
        where: { id: existing.id },
        data: {
          name: nextName,
          department_or_faculty: nextDept,
          identity_doc_url: storedFilename,
          kyc_status: KycStatus.PENDING,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          department_or_faculty: true,
          kyc_status: true,
        },
      });

      await recordAuditLog(tx, {
        actorId: existing.id,
        action: 'RESUBMIT_KYC',
        targetEntity: 'User',
        targetId: existing.id,
        oldValue: { kyc_status: existing.kyc_status },
        newValue: { kyc_status: KycStatus.PENDING, name: nextName, department_or_faculty: nextDept },
        req,
      });

      return user;
    });

    if (existing.identity_doc_url && existing.identity_doc_url !== storedFilename) {
      const oldFilePath = path.join(PRIVATE_KYC_DIR, path.basename(existing.identity_doc_url));
      if (fs.existsSync(oldFilePath)) {
        try {
          fs.unlinkSync(oldFilePath);
        } catch {
          // non-blocking old file cleanup
        }
      }
    }

    await createNotification({
      role_target: 'KASUBDIT',
      title: 'Pengajuan Ulang Dokumen Identitas (KYC)',
      message: `${updated.name} (${updated.department_or_faculty || updated.role}) mengunggah ulang dokumen verifikasi identitas.`,
      action_url: '/admin?view=kyc',
      urgency: 'MEDIUM',
      email: {
        subject: `Pengajuan Ulang Dokumen Identitas (${updated.name})`,
        headline: 'Pengguna Mengunggah Ulang Dokumen Identitas KYC',
        badgeText: 'KYC PERBAIKAN',
        badgeTone: 'amber',
        ctaLabel: 'Tinjau Dokumen Identitas',
        details: [
          { label: 'Nama', value: updated.name },
          { label: 'Asal Instansi / Unit', value: updated.department_or_faculty || '-' },
          { label: 'Email', value: updated.email },
        ],
      },
    });

    res.status(200).json({
      message: 'Dokumen identitas berhasil diunggah ulang dan menunggu verifikasi Kasubdit.',
      data: updated,
    });
  } catch (error: any) {
    cleanupNewFile();
    res.status(500).json({ error: error.message || 'Gagal mengunggah ulang dokumen identitas.' });
  }
};
