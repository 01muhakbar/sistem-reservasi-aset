import { PrismaClient } from '@prisma/client';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { JWT_SECRET } from '../config/env';

const prisma = new PrismaClient();
const SMTP_KEYS = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_pass_enc', 'smtp_from'] as const;

export interface EffectiveSmtpConfig {
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
  source: 'database' | 'env' | 'none';
}

function getEncryptionKey(): Buffer {
  return crypto.createHash('sha256').update(JWT_SECRET).digest();
}

/**
 * Ensures SMTP From always contains a valid email address:
 * - Empty -> smtpUser
 * - Display name only (e.g. "Baruga Reserve") -> "Baruga Reserve <smtpUser>"
 * - Full address / RFC 5322 string -> preserved as-is
 */
export function normalizeSmtpFrom(rawFrom: string | undefined, smtpUser: string): string {
  const user = smtpUser.trim();
  const trimmed = (rawFrom || '').trim();
  if (!trimmed) return user;
  if (trimmed.includes('@')) return trimmed;
  const cleanName = trimmed.replace(/[<>"]/g, '').trim();
  if (!cleanName) return user;
  return user ? `${cleanName} <${user}>` : cleanName;
}

function encryptSecret(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecret(payload: string): string | undefined {
  try {
    const parts = payload.split(':');
    if (parts.length !== 3) return undefined;
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return undefined;
  }
}

export async function getEffectiveSmtpConfig(): Promise<EffectiveSmtpConfig> {
  const rows = await prisma.settings.findMany({
    where: { key: { in: [...SMTP_KEYS] } },
  });
  const map = rows.reduce<Record<string, string>>((acc, row) => {
    acc[row.key] = row.value;
    return acc;
  }, {});

  const dbHost = map.smtp_host?.trim();
  const dbUser = map.smtp_user?.trim();
  const dbPass = map.smtp_pass_enc ? decryptSecret(map.smtp_pass_enc) : undefined;

  if (dbHost && dbUser && dbPass) {
    const port = Number(map.smtp_port || 465);
    const secure = map.smtp_secure !== undefined ? map.smtp_secure === 'true' : port === 465;
    return {
      host: dbHost,
      port,
      secure,
      user: dbUser,
      pass: dbPass,
      from: normalizeSmtpFrom(map.smtp_from, dbUser),
      source: 'database',
    };
  }

  const envHost = process.env.SMTP_HOST?.trim();
  const envUser = process.env.SMTP_USER?.trim();
  const envPass = process.env.SMTP_PASS;
  const envPort = Number(process.env.SMTP_PORT || 465);
  const envSecure = process.env.SMTP_SECURE !== undefined
    ? process.env.SMTP_SECURE === 'true'
    : envPort === 465;

  if (envHost && envUser && envPass) {
    return {
      host: envHost,
      port: envPort,
      secure: envSecure,
      user: envUser,
      pass: envPass,
      from: normalizeSmtpFrom(process.env.SMTP_FROM, envUser),
      source: 'env',
    };
  }

  return {
    host: dbHost || envHost || '',
    port: Number(map.smtp_port || process.env.SMTP_PORT || 465),
    secure: map.smtp_secure !== undefined ? map.smtp_secure === 'true' : envSecure,
    user: dbUser || envUser || '',
    pass: undefined,
    from: normalizeSmtpFrom(map.smtp_from || process.env.SMTP_FROM, dbUser || envUser || ''),
    source: 'none',
  };
}

export async function getMaskedSmtpConfig() {
  const cfg = await getEffectiveSmtpConfig();
  return {
    host: cfg.host || '',
    port: cfg.port,
    secure: cfg.secure,
    user: cfg.user || '',
    from: cfg.from || '',
    has_password: Boolean(cfg.pass),
    source: cfg.source,
  };
}

export async function saveSmtpConfig(input: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass?: string;
  from?: string;
}) {
  const host = input.host.trim();
  const user = input.user.trim();
  const port = Number(input.port || 465);
  const secure = Boolean(input.secure);
  const from = normalizeSmtpFrom(input.from, user);

  const existingPassRow = await prisma.settings.findUnique({ where: { key: 'smtp_pass_enc' } });
  const existingDecryptedPass = existingPassRow ? decryptSecret(existingPassRow.value) : undefined;
  const newPlainPass = input.pass && input.pass.trim().length > 0 ? input.pass : existingDecryptedPass;

  if (!newPlainPass) {
    throw new Error('Password / App Password SMTP wajib diisi saat konfigurasi pertama kali.');
  }

  const encryptedPass = encryptSecret(newPlainPass);

  const entries: Array<{ key: string; value: string }> = [
    { key: 'smtp_host', value: host },
    { key: 'smtp_port', value: String(port) },
    { key: 'smtp_secure', value: String(secure) },
    { key: 'smtp_user', value: user },
    { key: 'smtp_pass_enc', value: encryptedPass },
    { key: 'smtp_from', value: from },
  ];

  await prisma.$transaction(
    entries.map((entry) =>
      prisma.settings.upsert({
        where: { key: entry.key },
        update: { value: entry.value },
        create: { key: entry.key, value: entry.value },
      })
    )
  );
}

/**
 * Sends a password recovery email via configured SMTP credentials.
 * Falls back to safe dev-only logging when SMTP is unconfigured locally.
 */
export async function sendPasswordResetEmail(
  toEmail: string,
  recipientName: string,
  resetLink: string
): Promise<void> {
  const { host, port, secure, user, pass, from } = await getEffectiveSmtpConfig();

  if (!host || !user || !pass) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`\n[DEV SMTP] Password Recovery for ${toEmail}: ${resetLink}\n`);
    } else {
      console.warn('[SMTP WARNING] Konfigurasi SMTP belum lengkap; email pemulihan sandi tidak terkirim.');
    }
    return;
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });

  await transporter.sendMail({
    from,
    to: toEmail,
    subject: 'Pemulihan Kata Sandi - Baruga Reserve',
    text: `Halo ${recipientName},\n\nKami menerima permintaan untuk mengatur ulang kata sandi akun Baruga Reserve Anda.\n\nSilakan buka tautan berikut (berlaku 30 menit, hanya untuk 1 kali penggunaan):\n${resetLink}\n\nJika Anda tidak meminta pemulihan ini, abaikan email ini.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #0f172a;">
        <h2>Pemulihan Kata Sandi Baruga Reserve</h2>
        <p>Halo <strong>${recipientName}</strong>,</p>
        <p>Kami menerima permintaan untuk mengatur ulang kata sandi akun Anda.</p>
        <p>
          <a href="${resetLink}" style="display:inline-block;padding:12px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;">
            Atur Ulang Kata Sandi
          </a>
        </p>
        <p style="font-size:13px;color:#475569;">Tautan ini kedaluwarsa dalam <strong>30 menit</strong> dan hanya dapat digunakan satu kali.</p>
        <p style="font-size:12px;color:#64748b;">Jika Anda tidak mengajukan permintaan ini, abaikan email ini.</p>
      </div>
    `,
  });
}

/**
 * Verifies SMTP connectivity and sends a diagnostic test email (IT Admin only).
 */
export async function sendSmtpTestEmail(toEmail: string): Promise<{ host: string; port: number; secure: boolean; source: string }> {
  const { host, port, secure, user, pass, from, source } = await getEffectiveSmtpConfig();

  if (!host || !user || !pass) {
    throw new Error('Konfigurasi SMTP (Host, User, dan Password) belum diisi.');
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });

  await transporter.verify();
  await transporter.sendMail({
    from,
    to: toEmail,
    subject: 'Uji Koneksi SMTP - Baruga Reserve',
    text: `Koneksi SMTP berhasil! Host: ${host}:${port} (secure=${secure}, sumber=${source}).`,
  });

  return { host, port, secure, source };
}
