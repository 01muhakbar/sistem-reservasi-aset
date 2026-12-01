import nodemailer from 'nodemailer';

function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE !== undefined
    ? process.env.SMTP_SECURE === 'true'
    : port === 465;
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM?.trim() || user || 'noreply@baruga-unhas.ac.id';

  return { host, port, secure, user, pass, from };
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
  const { host, port, secure, user, pass, from } = getSmtpConfig();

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
export async function sendSmtpTestEmail(toEmail: string): Promise<{ host: string; port: number; secure: boolean }> {
  const { host, port, secure, user, pass, from } = getSmtpConfig();

  if (!host || !user || !pass) {
    throw new Error('Variabel SMTP_HOST, SMTP_USER, dan SMTP_PASS belum diisi di Environment Variables server.');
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
    text: `Koneksi SMTP berhasil! Host: ${host}:${port} (secure=${secure}).`,
  });

  return { host, port, secure };
}
