import { PrismaClient } from '@prisma/client';
import { Request, Response } from 'express';
import { recordAuditLog } from '../services/audit.service';

const prisma = new PrismaClient();

// Get setting by key
export const getSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const key = req.params.key as string;
    if (key.startsWith('smtp_')) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    const setting = await prisma.settings.findUnique({
      where: { key }
    });

    if (!setting) {
      // Return a default value if not found (especially for SOP)
      if (key === 'sop_text') {
        const defaultSOP = `**1. Ketentuan Umum**
Penggunaan Gedung Baruga A.P. Pettarani harus sesuai dengan izin yang diberikan dan tidak diperkenankan untuk kegiatan yang melanggar hukum atau norma kesusilaan.

**2. Kapasitas & Kebersihan**
Kapasitas maksimal gedung adalah 2.500 orang. Panitia wajib menjaga kebersihan dan menanggung biaya pembersihan jika gedung kotor pasca acara.

**3. Kerusakan Aset**
Segala kerusakan fasilitas yang terjadi selama masa peminjaman menjadi tanggung jawab penuh panitia dan akan dibebankan ganti rugi sesuai nilai aset.

**4. Pembatalan & Force Majeure**
Pihak rektorat berhak mencabut izin penggunaan sewaktu-waktu tanpa kompensasi finansial apabila terdapat agenda VVIP mendadak berskala nasional atau internasional.`;
        
        // Auto seed the default SOP if it doesn't exist
        await prisma.settings.create({
          data: { key: 'sop_text', value: defaultSOP }
        });
        
        res.status(200).json({ data: { key: 'sop_text', value: defaultSOP } });
        return;
      }

      res.status(404).json({ error: 'Setting tidak ditemukan.' });
      return;
    }

    res.status(200).json({ data: setting });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Terjadi kesalahan saat mengambil setting.' });
  }
};

// Update setting by key
export const updateSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const key = req.params.key as string;
    if (key.startsWith('smtp_')) {
      res.status(400).json({ error: 'Gunakan endpoint /api/it-admin/smtp untuk pengaturan SMTP.' });
      return;
    }
    const { value } = req.body;
    const actorId = (req as any).user?.id;

    if (value === undefined) {
      res.status(400).json({ error: 'Value diperlukan.' });
      return;
    }

    const updatedSetting = await prisma.$transaction(async (tx) => {
      const existing = await tx.settings.findUnique({ where: { key } });
      const updated = await tx.settings.upsert({
        where: { key },
        update: { value },
        create: { key, value }
      });

      if (actorId) {
        await recordAuditLog(tx, {
          actorId,
          action: 'UPDATE_SYSTEM_CONFIG',
          targetEntity: 'SystemConfig',
          targetId: key,
          oldValue: existing ? { value: existing.value } : undefined,
          newValue: { value: updated.value },
          req,
        });
      }

      return updated;
    });

    res.status(200).json({ message: 'Setting berhasil diperbarui.', data: updatedSetting });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Terjadi kesalahan saat memperbarui setting.' });
  }
};

// Get all system settings (Public)
export const getAllSystemSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const settings = await prisma.systemSettings.findMany();
    const formattedSettings = settings.reduce((acc: any, curr) => {
      acc[curr.key] = curr.value;
      return acc;
    }, {});
    
    // Fallbacks if missing
    if (!formattedSettings['brand_primary']) formattedSettings['brand_primary'] = 'Baruga';
    if (!formattedSettings['brand_secondary']) formattedSettings['brand_secondary'] = 'Reserve';
    
    res.status(200).json({ data: formattedSettings });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal mengambil konfigurasi sistem.' });
  }
};

// Update branding settings (Kasubdit)
export const updateBrandingSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const { brand_primary, brand_secondary } = req.body;
    let logoUrl = undefined;
    
    if (req.file) {
      // Validate file type
      const allowedMimes = ['image/png', 'image/svg+xml', 'image/jpeg', 'image/jpg'];
      if (!allowedMimes.includes(req.file.mimetype)) {
        res.status(400).json({ error: 'Format logo harus PNG, SVG, atau JPG.' });
        return;
      }
      logoUrl = `/uploads/branding/${req.file.filename}`;
    }

    await prisma.$transaction(async (tx) => {
      if (brand_primary) {
        await tx.systemSettings.upsert({
          where: { key: 'brand_primary' },
          update: { value: brand_primary },
          create: { key: 'brand_primary', value: brand_primary }
        });
      }
      
      if (brand_secondary) {
        await tx.systemSettings.upsert({
          where: { key: 'brand_secondary' },
          update: { value: brand_secondary },
          create: { key: 'brand_secondary', value: brand_secondary }
        });
      }
      
      if (logoUrl) {
        await tx.systemSettings.upsert({
          where: { key: 'brand_logo' },
          update: { value: logoUrl },
          create: { key: 'brand_logo', value: logoUrl }
        });
      }

      const actorId = (req as any).user?.id;
      if (actorId) {
        await recordAuditLog(tx, {
          actorId,
          action: 'UPDATE_SYSTEM_CONFIG',
          targetEntity: 'SystemConfig',
          targetId: 'branding',
          newValue: {
            ...(brand_primary ? { brand_primary } : {}),
            ...(brand_secondary ? { brand_secondary } : {}),
            ...(logoUrl ? { brand_logo: logoUrl } : {}),
          },
          req,
        });
      }
    });

    res.status(200).json({ message: 'Identitas jenama berhasil diperbarui.' });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui jenama.' });
  }
};
