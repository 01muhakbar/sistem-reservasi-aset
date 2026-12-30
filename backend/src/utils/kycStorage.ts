import path from 'path';

export const ALLOWED_KYC_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
]);

export const ALLOWED_KYC_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);

export function normalizeKycMime(mime?: string | null): string {
  if (!mime) return '';
  const lower = mime.toLowerCase().trim();
  return lower === 'image/jpg' ? 'image/jpeg' : lower;
}

function detectMimeFromMagicBytes(buffer: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (buffer.length < 5) return null;

  // PDF: %PDF-
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 'application/pdf';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  return null;
}

export type ValidatedKycFileResult =
  | {
      ok: true;
      mime: 'application/pdf' | 'image/jpeg' | 'image/png';
      ext: '.pdf' | '.jpg' | '.png';
      base64: string;
      virtualFilename: string;
      error?: undefined;
    }
  | {
      ok: false;
      error: string;
      mime?: undefined;
      ext?: undefined;
      base64?: undefined;
      virtualFilename?: undefined;
    };

export function validateKycFileBuffer(file?: Express.Multer.File): ValidatedKycFileResult {
  if (!file || !file.buffer || file.buffer.length === 0) {
    return { ok: false, error: 'Dokumen identitas (PDF, JPG, atau PNG) wajib diunggah.' };
  }

  if (file.buffer.length > 5 * 1024 * 1024) {
    return { ok: false, error: 'Ukuran dokumen identitas maksimal 5 MB.' };
  }

  const ext = path.extname(file.originalname || '').toLowerCase();
  const normalizedMime = normalizeKycMime(file.mimetype);

  if (!ALLOWED_KYC_EXTENSIONS.has(ext) || !ALLOWED_KYC_MIMES.has(normalizedMime)) {
    return { ok: false, error: 'Format dokumen identitas harus PDF, JPG, JPEG, atau PNG.' };
  }

  const detectedMime = detectMimeFromMagicBytes(file.buffer);
  if (!detectedMime) {
    return {
      ok: false,
      error: 'Isi file tidak valid atau rusak. Unggah file asli berformat PDF, JPG, atau PNG.',
    };
  }

  const safeExt: '.pdf' | '.jpg' | '.png' =
    detectedMime === 'application/pdf' ? '.pdf' : detectedMime === 'image/png' ? '.png' : '.jpg';

  const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;

  return {
    ok: true,
    mime: detectedMime,
    ext: safeExt,
    base64: file.buffer.toString('base64'),
    virtualFilename: `kyc-${uniqueSuffix}${safeExt}`,
  };
}

export function resolveKycDocType(docUrl?: string | null, docMime?: string | null): 'pdf' | 'image' | null {
  if (!docUrl && !docMime) return null;
  if (docMime) {
    return normalizeKycMime(docMime) === 'application/pdf' ? 'pdf' : 'image';
  }
  return docUrl && path.extname(docUrl).toLowerCase() === '.pdf' ? 'pdf' : 'image';
}
