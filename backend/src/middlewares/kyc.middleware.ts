import { PrismaClient } from '@prisma/client';
import { Request, Response, NextFunction } from 'express';

const prisma = new PrismaClient();

/**
 * Ensures external/commercial users (`umum_komersial`) are active and have VERIFIED KYC before booking transactions.
 */
export const requireVerifiedKYC = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authUser = (req as any).user;
    if (!authUser?.id) {
      res.status(401).json({ error: 'Akses ditolak. Sesi tidak ditemukan.' });
      return;
    }

    const user = await prisma.users.findUnique({
      where: { id: authUser.id },
      select: { id: true, role: true, kyc_status: true, is_active: true },
    });

    if (!user || !user.is_active) {
      res.status(403).json({ error: 'Akun tidak aktif atau tidak ditemukan.' });
      return;
    }

    if (
      user.kyc_status === 'PENDING' ||
      user.kyc_status === 'REJECTED' ||
      (user.role === 'umum_komersial' && user.kyc_status !== 'VERIFIED')
    ) {
      res.status(403).json({
        code: 'KYC_REQUIRED',
        error: `Akses ditolak. Status verifikasi identitas Anda saat ini: ${user.kyc_status}.`,
      });
      return;
    }

    next();
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memverifikasi status KYC.' });
  }
};
