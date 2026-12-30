import { PrismaClient, Role } from '@prisma/client';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { FRONTEND_URL, JWT_SECRET } from '../config/env';

const prisma = new PrismaClient();
const SMTP_KEYS = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_pass_enc', 'smtp_from'] as const;
const SMTP_TRANSPORT_TIMEOUTS = {
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000,
} as const;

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

async function getBrandDisplayName(): Promise<string> {
  try {
    const rows = await prisma.systemSettings.findMany({
      where: { key: { in: ['brand_primary', 'brand_secondary'] } },
    });
    const map = rows.reduce<Record<string, string>>((acc, row) => {
      acc[row.key] = row.value;
      return acc;
    }, {});
    const combined = [map.brand_primary, map.brand_secondary]
      .map((s) => s?.trim())
      .filter(Boolean)
      .join(' ');
    return combined || 'Baruga Reserve';
  } catch {
    return 'Baruga Reserve';
  }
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

  const brandName = await getBrandDisplayName();
  const safeRecipientName = escapeHtml(recipientName || 'Pengguna');
  const safeBrandName = escapeHtml(brandName);
  const safeResetLink = escapeHtml(resetLink);

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    ...SMTP_TRANSPORT_TIMEOUTS,
  });

  await transporter.sendMail({
    from,
    to: toEmail,
    subject: `Pemulihan Kata Sandi - ${brandName}`,
    text: `Halo ${recipientName || 'Pengguna'},\n\nKami menerima permintaan untuk mengatur ulang kata sandi akun ${brandName} Anda.\n\nSilakan buka tautan berikut (berlaku 30 menit, hanya untuk 1 kali penggunaan):\n${resetLink}\n\nJika Anda tidak meminta pemulihan ini, abaikan email ini.`,
    html: `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: #0f172a; color: #ffffff; padding: 18px 24px;">
          <div style="font-size: 16px; font-weight: bold; letter-spacing: 0.3px;">${safeBrandName}</div>
          <div style="font-size: 12px; color: #94a3b8;">Pemulihan Akses Akun</div>
        </div>
        <div style="padding: 24px;">
          <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:bold;background:#dbeafe;color:#1d4ed8;margin-bottom:12px;">PEMULIHAN KATA SANDI</span>
          <h2 style="margin: 0 0 12px 0; font-size: 19px; color: #0f172a;">Atur Ulang Kata Sandi Anda</h2>
          <p style="margin: 0 0 12px 0; font-size: 14px;">Halo <strong>${safeRecipientName}</strong>,</p>
          <p style="margin: 0 0 16px 0; font-size: 14px; color: #334155;">Kami menerima permintaan untuk mengatur ulang kata sandi akun ${safeBrandName} Anda. Klik tombol di bawah untuk membuat kata sandi baru:</p>
          <p style="margin: 20px 0;">
            <a href="${safeResetLink}" style="display:inline-block;padding:12px 22px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:14px;">
              Atur Ulang Kata Sandi
            </a>
          </p>
          <p style="font-size:13px;color:#475569;margin:0 0 10px 0;">Tautan ini berlaku selama <strong>30 menit</strong> dan hanya dapat digunakan <strong>satu kali</strong>.</p>
          <p style="font-size:12px;color:#64748b;word-break:break-all;margin:0 0 14px 0;">Jika tombol tidak berfungsi, salin tautan berikut ke browser Anda:<br/>${safeResetLink}</p>
          <p style="font-size:12px;color:#64748b;margin:0;">Jika Anda tidak mengajukan permintaan ini, abaikan email ini dengan aman.</p>
        </div>
        <div style="background: #f8fafc; padding: 14px 24px; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b;">
          Email ini dikirim secara otomatis oleh sistem ${safeBrandName}. Mohon tidak membalas email ini.
        </div>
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

  const brandName = await getBrandDisplayName();
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    ...SMTP_TRANSPORT_TIMEOUTS,
  });

  await transporter.verify();
  await transporter.sendMail({
    from,
    to: toEmail,
    subject: `Uji Koneksi SMTP - ${brandName}`,
    text: `Koneksi SMTP berhasil untuk ${brandName}! Host: ${host}:${port} (SSL/TLS=${secure ? 'Aktif' : 'Nonaktif'}, sumber=${source}).`,
  });

  return { host, port, secure, source };
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface SystemEmailOptions {
  subject: string;
  headline: string;
  message: string;
  recipientName?: string;
  badgeText?: string;
  badgeTone?: 'blue' | 'emerald' | 'amber' | 'red';
  actionPath?: string;
  ctaLabel?: string;
  details?: Array<{ label: string; value: string }>;
}

const BADGE_PALETTE: Record<'blue' | 'emerald' | 'amber' | 'red', { bg: string; text: string }> = {
  blue: { bg: '#dbeafe', text: '#1d4ed8' },
  emerald: { bg: '#d1fae5', text: '#047857' },
  amber: { bg: '#fef3c7', text: '#b45309' },
  red: { bg: '#fee2e2', text: '#b91c1c' },
};

function resolveAbsoluteUrl(actionPath?: string): string {
  const base = (FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
  if (!actionPath) return base;
  if (/^https?:\/\//i.test(actionPath)) return actionPath;
  return `${base}${actionPath.startsWith('/') ? '' : '/'}${actionPath}`;
}

export async function sendSystemNotificationEmail(
  toEmails: string[],
  options: SystemEmailOptions
): Promise<void> {
  const uniqueEmails = Array.from(
    new Set(
      toEmails
        .map((e) => (typeof e === 'string' ? e.trim() : ''))
        .filter((e) => e.includes('@') && e.length <= 254)
    )
  );
  if (uniqueEmails.length === 0) return;

  const brandName = await getBrandDisplayName();
  const safeBrandName = escapeHtml(brandName);
  const { host, port, secure, user, pass, from } = await getEffectiveSmtpConfig();
  const actionUrl = resolveAbsoluteUrl(options.actionPath);
  const ctaLabel = options.ctaLabel || `Buka Portal ${brandName}`;

  if (!host || !user || !pass) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[DEV SMTP] Notify (${uniqueEmails.join(', ')}): ${options.subject} -> ${actionUrl}`);
    }
    return;
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    ...SMTP_TRANSPORT_TIMEOUTS,
  });

  const badgeColors = BADGE_PALETTE[options.badgeTone || 'blue'];
  const greeting = options.recipientName ? `Halo <strong>${escapeHtml(options.recipientName)}</strong>,` : 'Yth. Bapak/Ibu,';

  const detailsRowsHtml =
    options.details && options.details.length > 0
      ? `<table style="width:100%;border-collapse:collapse;margin:16px 0;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
          ${options.details
            .map(
              (d) => `<tr>
                <td style="padding:8px 12px;font-size:13px;color:#475569;width:36%;border-bottom:1px solid #e2e8f0;">${escapeHtml(d.label)}</td>
                <td style="padding:8px 12px;font-size:13px;color:#0f172a;font-weight:600;border-bottom:1px solid #e2e8f0;">${escapeHtml(d.value)}</td>
              </tr>`
            )
            .join('')}
        </table>`
      : '';

  const detailsText =
    options.details && options.details.length > 0
      ? `\n\nRincian:\n${options.details.map((d) => `- ${d.label}: ${d.value}`).join('\n')}`
      : '';

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background: #0f172a; color: #ffffff; padding: 18px 24px;">
        <div style="font-size: 16px; font-weight: bold; letter-spacing: 0.3px;">${safeBrandName}</div>
        <div style="font-size: 12px; color: #94a3b8;">Sistem Reservasi &amp; Pengelolaan Aset</div>
      </div>
      <div style="padding: 24px;">
        ${
          options.badgeText
            ? `<span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:bold;background:${badgeColors.bg};color:${badgeColors.text};margin-bottom:12px;">${escapeHtml(options.badgeText)}</span>`
            : ''
        }
        <h2 style="margin: 0 0 12px 0; font-size: 19px; color: #0f172a;">${escapeHtml(options.headline)}</h2>
        <p style="margin: 0 0 12px 0; font-size: 14px;">${greeting}</p>
        <p style="margin: 0 0 14px 0; font-size: 14px; color: #334155;">${escapeHtml(options.message)}</p>
        ${detailsRowsHtml}
        <p style="margin: 22px 0 8px 0;">
          <a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:11px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:14px;">
            ${escapeHtml(ctaLabel)}
          </a>
        </p>
      </div>
      <div style="background: #f8fafc; padding: 14px 24px; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b;">
        Email ini dikirim secara otomatis oleh sistem ${safeBrandName}. Mohon tidak membalas email ini.
      </div>
    </div>
  `;

  const text = `${options.headline}\n\n${options.message}${detailsText}\n\nTautan: ${actionUrl}`;

  for (const to of uniqueEmails) {
    try {
      await transporter.sendMail({
        from,
        to,
        subject: `[${brandName}] ${options.subject}`,
        text,
        html,
      });
    } catch (err: any) {
      console.warn(`[SMTP SEND ERROR] Gagal mengirim email notifikasi ke ${to}:`, err?.message || err);
    }
  }
}

export async function sendNotificationEmailToUser(
  userId: string,
  options: SystemEmailOptions
): Promise<void> {
  try {
    const user = await prisma.users.findUnique({
      where: { id: userId },
      select: { email: true, name: true, is_active: true },
    });
    if (!user || !user.is_active || !user.email) return;
    await sendSystemNotificationEmail([user.email], {
      ...options,
      recipientName: options.recipientName || user.name,
    });
  } catch (err: any) {
    console.warn('[SMTP USER LOOKUP ERROR]:', err?.message || err);
  }
}

export async function sendNotificationEmailToRoles(
  roles: Role[],
  options: SystemEmailOptions
): Promise<void> {
  try {
    if (!roles || roles.length === 0) return;
    const users = await prisma.users.findMany({
      where: {
        role: { in: roles },
        is_active: true,
      },
      select: { email: true },
    });
    const emails = users.map((u) => u.email).filter(Boolean);
    if (emails.length === 0) return;
    await sendSystemNotificationEmail(emails, options);
  } catch (err: any) {
    console.warn('[SMTP ROLE LOOKUP ERROR]:', err?.message || err);
  }
}
