import { PrismaClient, KycStatus } from '@prisma/client';
import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { PRIVATE_KYC_DIR, PUBLIC_UPLOAD_DIR } from '../config/env';
import { recordAuditLog } from '../services/audit.service';
import { createNotification } from '../services/notification.service';

const prisma = new PrismaClient();

// Get Users with PENDING KYC
export const getPendingKycUsers = async (req: Request, res: Response): Promise<void> => {
  try {
    const users = await prisma.users.findMany({
      where: { kyc_status: KycStatus.PENDING },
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
    });

    const sanitizedUsers = users.map((user) => ({
      ...user,
      identity_doc_type: user.identity_doc_url
        ? path.extname(user.identity_doc_url).toLowerCase() === '.pdf'
          ? 'pdf'
          : 'image'
        : null,
      identity_doc_url: user.identity_doc_url ? `/api/kyc/documents/${user.id}` : null,
    }));

    res.status(200).json({ data: sanitizedUsers });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// Serve Private KYC Document (Kasubdit or Account Owner only)
export const getKycDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as any).user;
    const targetUserId = String(req.params.userId);

    if (!authUser || (!['kasubdit', 'auditor'].includes(authUser.role) && authUser.id !== targetUserId)) {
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
      title: status === 'VERIFIED' ? 'Identitas KYC Terverifikasi' : 'Verifikasi KYC Ditolak',
      message:
        status === 'VERIFIED'
          ? 'Akun eksternal Anda telah diverifikasi Kasubdit dan siap digunakan untuk pengajuan.'
          : `Verifikasi akun Anda ditolak. Alasan: ${cleanReason}`,
      action_url: '/user/dashboard',
      urgency: status === 'VERIFIED' ? 'LOW' : 'HIGH',
      email: {
        subject:
          status === 'VERIFIED'
            ? 'Akun Eksternal Terverifikasi (KYC Disetujui)'
            : 'Verifikasi Akun Eksternal Ditolak',
        headline:
          status === 'VERIFIED'
            ? 'Identitas Akun Anda Telah Diverifikasi'
            : 'Verifikasi Dokumen Identitas Ditolak',
        badgeText: status === 'VERIFIED' ? 'KYC TERVERIFIKASI' : 'KYC DITOLAK',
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
