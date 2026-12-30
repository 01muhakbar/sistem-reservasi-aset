import { PrismaClient } from '@prisma/client';
import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { PUBLIC_UPLOAD_DIR } from '../config/env';
import { recordAuditLog } from '../services/audit.service';

const prisma = new PrismaClient();

const ALLOWED_BRANDING_MIMES = new Set([
  'image/png',
  'image/svg+xml',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

let systemSettingsColumnChecked = false;

/**
 * Ensures SystemSettings.value is LONGTEXT in MySQL so base64 branding logos larger than 64 KB persist cleanly.
 */
async function ensureSystemSettingsLongText(): Promise<void> {
  if (systemSettingsColumnChecked) return;
  try {
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'SystemSettings' AND COLUMN_NAME = 'value' LIMIT 1`
    );
    const dataType = String(rows?.[0]?.DATA_TYPE || '').toLowerCase();
    if (dataType && dataType !== 'longtext') {
      await prisma.$executeRawUnsafe(`ALTER TABLE SystemSettings MODIFY COLUMN value LONGTEXT NOT NULL`);
    }
    systemSettingsColumnChecked = true;
  } catch {
    // Fallback gracefully; if column is still TEXT and payload is huge, Prisma will throw a descriptive error.
  }
}

function resolveLegacyBrandingPath(logoPath: string): string | null {
  if (!logoPath.startsWith('/uploads/branding/')) return null;
  const filename = path.basename(logoPath);
  if (!filename || filename === '.' || filename === '..') return null;
  const fullPath = path.join(PUBLIC_UPLOAD_DIR, 'branding', filename);
  return fs.existsSync(fullPath) ? fullPath : null;
}

function normalizeLogoMime(mime: string): string {
  return mime === 'image/jpg' ? 'image/jpeg' : mime;
}

function isUnsafeSvg(buffer: Buffer): boolean {
  const text = buffer.toString('utf8');
  return (
    /<script[\s>]/i.test(text) ||
    /\bon\w+\s*=/i.test(text) ||
    /javascript:/i.test(text) ||
    /<foreignObject[\s>]/i.test(text)
  );
}

function isValidBrandingImageBuffer(buffer: Buffer, mime: string): boolean {
  if (!buffer || buffer.length < 4) return false;
  if (mime === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  if (mime === 'image/svg+xml') {
    const text = buffer.toString('utf8');
    return /<svg[\s>]/i.test(text) && !isUnsafeSvg(buffer);
  }
  return false;
}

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

      if (key === 'admin_whatsapp_number') {
        res.status(200).json({ data: { key: 'admin_whatsapp_number', value: '' } });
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

    let normalizedValue = String(value);

    if (key === 'sop_text') {
      if (!normalizedValue.trim()) {
        res.status(400).json({ error: 'Teks SOP tidak boleh kosong.' });
        return;
      }
      normalizedValue = normalizedValue.trim();
    } else if (key === 'kode_klasifikasi_surat') {
      const cleanedCode = normalizedValue.trim().replace(/^\/+|\/+$/g, '');
      if (!cleanedCode) {
        res.status(400).json({ error: 'Kode klasifikasi institusi tidak boleh kosong.' });
        return;
      }
      if (/\s/.test(cleanedCode) || cleanedCode.length > 100) {
        res.status(400).json({
          error: 'Kode klasifikasi tidak boleh mengandung spasi dan maksimal 100 karakter.',
        });
        return;
      }
      normalizedValue = cleanedCode;
    } else if (key === 'admin_whatsapp_number') {
      const trimmedWa = normalizedValue.trim();
      if (!trimmedWa) {
        normalizedValue = '';
      } else {
        let digits = trimmedWa.replace(/\D/g, '');
        if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
        else if (digits.startsWith('8')) digits = `62${digits}`;
        if (digits.length < 10 || digits.length > 15) {
          res.status(400).json({
            error: 'Nomor WhatsApp admin harus terdiri dari 10–15 digit angka yang valid (contoh: 081234567890).',
          });
          return;
        }
        normalizedValue = digits;
      }
    }

    const updatedSetting = await prisma.$transaction(async (tx) => {
      const existing = await tx.settings.findUnique({ where: { key } });
      const updated = await tx.settings.upsert({
        where: { key },
        update: { value: normalizedValue },
        create: { key, value: normalizedValue }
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
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const settings = await prisma.systemSettings.findMany();
    const rawMap = settings.reduce<Record<string, string>>((acc, curr) => {
      acc[curr.key] = curr.value;
      return acc;
    }, {});

    const formattedSettings: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawMap)) {
      if (k === 'brand_logo_data' || k === 'brand_logo_mime') continue;
      formattedSettings[k] = v;
    }

    // Fallbacks if missing
    if (!formattedSettings['brand_primary']) formattedSettings['brand_primary'] = 'Baruga';
    if (!formattedSettings['brand_secondary']) formattedSettings['brand_secondary'] = 'Reserve';

    // If database holds binary logo data, ensure brand_logo points to the DB-backed endpoint
    if (rawMap['brand_logo_data']) {
      if (!formattedSettings['brand_logo'] || formattedSettings['brand_logo'].startsWith('/uploads/branding/')) {
        formattedSettings['brand_logo'] = '/api/settings/branding/logo';
      }
    } else if (formattedSettings['brand_logo']?.startsWith('/uploads/branding/')) {
      // Clear stale disk upload reference if the file was wiped during container redeploy
      if (!resolveLegacyBrandingPath(formattedSettings['brand_logo'])) {
        delete formattedSettings['brand_logo'];
      }
    }

    res.status(200).json({ data: formattedSettings });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal mengambil konfigurasi sistem.' });
  }
};

// Serve branding logo stored in MySQL (with fallback to legacy local file if still present)
export const getBrandingLogo = async (req: Request, res: Response): Promise<void> => {
  try {
    const rows = await prisma.systemSettings.findMany({
      where: { key: { in: ['brand_logo_data', 'brand_logo_mime', 'brand_logo'] } }
    });
    const map = rows.reduce<Record<string, string>>((acc, curr) => {
      acc[curr.key] = curr.value;
      return acc;
    }, {});

    if (map['brand_logo_data']) {
      const mime = normalizeLogoMime(map['brand_logo_mime'] || 'image/png');
      const safeMime = ALLOWED_BRANDING_MIMES.has(mime) ? mime : 'image/png';
      const buffer = Buffer.from(map['brand_logo_data'], 'base64');

      res.setHeader('Content-Type', safeMime);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Cache-Control',
        req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache, must-revalidate'
      );
      if (safeMime === 'image/svg+xml') {
        res.setHeader('Content-Security-Policy', 'sandbox');
      }
      res.status(200).send(buffer);
      return;
    }

    if (map['brand_logo']) {
      const legacyFile = resolveLegacyBrandingPath(map['brand_logo']);
      if (legacyFile) {
        res.sendFile(legacyFile);
        return;
      }
    }

    res.status(404).json({ error: 'Logo jenama tidak ditemukan.' });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memuat logo jenama.' });
  }
};

// Update branding settings (IT Admin)
export const updateBrandingSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const hasPrimaryField = req.body.brand_primary !== undefined;
    const hasSecondaryField = req.body.brand_secondary !== undefined;
    const brand_primary = typeof req.body.brand_primary === 'string' ? req.body.brand_primary.trim() : '';
    const brand_secondary = typeof req.body.brand_secondary === 'string' ? req.body.brand_secondary.trim() : '';
    if (hasPrimaryField && !brand_primary) {
      res.status(400).json({ error: 'Teks Jenama Utama tidak boleh kosong.' });
      return;
    }
    if (hasSecondaryField && !brand_secondary) {
      res.status(400).json({ error: 'Teks Jenama Sekunder tidak boleh kosong.' });
      return;
    }
    if (brand_primary.length > 80 || brand_secondary.length > 80) {
      res.status(400).json({ error: 'Panjang teks jenama maksimal 80 karakter.' });
      return;
    }
    let logoUrl: string | undefined;
    let logoDataBase64: string | undefined;
    let logoMime: string | undefined;

    if (req.file) {
      const normalizedMime = normalizeLogoMime(req.file.mimetype);
      if (!ALLOWED_BRANDING_MIMES.has(normalizedMime)) {
        res.status(400).json({ error: 'Format logo harus PNG, SVG, JPG, atau WebP.' });
        return;
      }
      if (!req.file.buffer || req.file.buffer.length === 0) {
        res.status(400).json({ error: 'File logo kosong atau tidak valid.' });
        return;
      }
      if (normalizedMime === 'image/svg+xml' && isUnsafeSvg(req.file.buffer)) {
        res.status(400).json({ error: 'File SVG mengandung skrip atau atribut yang tidak diizinkan.' });
        return;
      }
      if (!isValidBrandingImageBuffer(req.file.buffer, normalizedMime)) {
        res.status(400).json({ error: 'Isi file logo rusak atau tidak sesuai dengan format gambar yang dipilih.' });
        return;
      }

      await ensureSystemSettingsLongText();
      logoDataBase64 = req.file.buffer.toString('base64');
      logoMime = normalizedMime;
      logoUrl = `/api/settings/branding/logo?v=${Date.now()}`;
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

      if (logoUrl && logoDataBase64 && logoMime) {
        await tx.systemSettings.upsert({
          where: { key: 'brand_logo_data' },
          update: { value: logoDataBase64 },
          create: { key: 'brand_logo_data', value: logoDataBase64 }
        });
        await tx.systemSettings.upsert({
          where: { key: 'brand_logo_mime' },
          update: { value: logoMime },
          create: { key: 'brand_logo_mime', value: logoMime }
        });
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
            ...(logoUrl ? { brand_logo: logoUrl, brand_logo_mime: logoMime } : {}),
          },
          req,
        });
      }
    });

    res.status(200).json({
      message: 'Identitas jenama berhasil diperbarui.',
      data: {
        ...(brand_primary ? { brand_primary } : {}),
        ...(brand_secondary ? { brand_secondary } : {}),
        ...(logoUrl ? { brand_logo: logoUrl } : {}),
      }
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal memperbarui jenama.' });
  }
};

// Reset/delete custom branding logo back to default badge
export const deleteBrandingLogo = async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.systemSettings.deleteMany({
        where: { key: { in: ['brand_logo', 'brand_logo_data', 'brand_logo_mime'] } }
      });

      const actorId = (req as any).user?.id;
      if (actorId) {
        await recordAuditLog(tx, {
          actorId,
          action: 'UPDATE_SYSTEM_CONFIG',
          targetEntity: 'SystemConfig',
          targetId: 'branding',
          newValue: { brand_logo: null },
          req,
        });
      }
    });

    res.status(200).json({ message: 'Logo jenama dikembalikan ke badge default.' });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Gagal mereset logo jenama.' });
  }
};
