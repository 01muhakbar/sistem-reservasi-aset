'use client';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getDefaultDashboardForRole, getQueryParam } from '@/utils/urlState';
import { formatCountdown, useLoginFeedback } from '@/utils/authUi';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESEND_COOLDOWN_KEY = 'baruga_forgot_resend_until_v1';
const RESEND_COOLDOWN_SECONDS = 60;

export default function ForgotPasswordPage() {
  const { user, isAuthenticated } = useAuth();
  const { settings } = useBranding();

  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [fromStaff, setFromStaff] = useState(false);
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  const { authError, lockoutSeconds, isLockedOut, clearFeedback, applyResponseError, setSimpleError } =
    useLoginFeedback('forgot-password');

  useEffect(() => {
    const from = getQueryParam('from');
    let savedRemaining = 0;
    try {
      const raw = window.sessionStorage.getItem(RESEND_COOLDOWN_KEY);
      if (raw) {
        const diff = Math.ceil((Number(raw) - Date.now()) / 1000);
        if (diff > 0) savedRemaining = diff;
        else window.sessionStorage.removeItem(RESEND_COOLDOWN_KEY);
      }
    } catch {
      // Ignore storage errors
    }

    const id = requestAnimationFrame(() => {
      if (from === 'staff') setFromStaff(true);
      if (savedRemaining > 0) setResendCooldown(savedRemaining);
    });
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => {
        if (prev <= 1) {
          try {
            window.sessionStorage.removeItem(RESEND_COOLDOWN_KEY);
          } catch {
            // Ignore
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const startResendCooldown = () => {
    const until = Date.now() + RESEND_COOLDOWN_SECONDS * 1000;
    try {
      window.sessionStorage.setItem(RESEND_COOLDOWN_KEY, String(until));
    } catch {
      // Ignore
    }
    setResendCooldown(RESEND_COOLDOWN_SECONDS);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut || resendCooldown > 0 || loading) return;
    clearFeedback();
    setMessage('');

    const normalizedEmail = email.trim().toLowerCase();
    setEmail(normalizedEmail);

    if (!EMAIL_REGEX.test(normalizedEmail)) {
      setSimpleError('Format alamat email tidak valid. Pastikan email ditulis dengan benar.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(apiUrl('/api/auth/forgot-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail }),
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMessage(data.message || 'Jika email terdaftar, instruksi pemulihan telah dikirim.');
        startResendCooldown();
      } else {
        applyResponseError(
          res.status,
          data,
          res.status >= 500
            ? 'Terjadi gangguan sementara pada server. Silakan coba lagi beberapa saat.'
            : 'Terjadi kesalahan saat memproses permintaan.'
        );
      }
    } catch {
      setSimpleError('Terjadi kesalahan jaringan. Periksa koneksi internet Anda lalu coba lagi.');
    }
    setLoading(false);
  };

  const brandName = [settings.brand_primary, settings.brand_secondary]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(' ');
  const showBrandLogo = Boolean(settings.brand_logo && failedLogoSrc !== settings.brand_logo);
  const isWaiting = isLockedOut || resendCooldown > 0;

  return (
    <div className="flex-grow flex items-center justify-center p-4 py-8 min-h-[calc(100vh-136px)]">
      <div className="glass-card max-w-md w-full rounded-3xl p-6 sm:p-8 relative overflow-hidden border border-slate-700/60 shadow-2xl">
        <div className="absolute top-0 right-0 -mr-8 -mt-8 w-32 h-32 bg-yellow-500/20 blur-3xl rounded-full pointer-events-none" />

        <div className="text-center mb-6 relative z-10">
          <div className="w-12 h-12 sm:w-14 sm:h-14 bg-slate-800/90 border border-slate-700 rounded-2xl flex items-center justify-center mx-auto mb-3 p-1.5 shadow-lg shadow-blue-500/10">
            {showBrandLogo && settings.brand_logo ? (
              <img
                src={apiUrl(settings.brand_logo)}
                alt={`${brandName || 'Baruga'} Logo`}
                onError={() => setFailedLogoSrc(settings.brand_logo || null)}
                className="w-full h-full object-contain"
              />
            ) : (
              <span className="text-xl" aria-hidden="true">🔑</span>
            )}
          </div>
          <h2 className="text-2xl font-bold text-white mb-1.5">Lupa Kata Sandi?</h2>
          <p className="text-slate-400 text-xs sm:text-sm leading-relaxed">
            Masukkan email akun {brandName || 'Baruga'} Anda untuk menerima tautan pemulihan kata sandi.
          </p>
        </div>

        {isAuthenticated && user && (
          <div className="mb-4 p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-200 text-xs flex flex-wrap items-center justify-between gap-2 relative z-10">
            <span>
              Masuk sebagai <strong className="text-white">{user.name}</strong>.
            </span>
            <Link
              href={getDefaultDashboardForRole(user.role)}
              className="text-blue-300 hover:text-white font-semibold underline underline-offset-2"
            >
              Ke Dashboard →
            </Link>
          </div>
        )}

        {authError && (
          <div
            role="alert"
            className="bg-red-500/10 border border-red-500/30 text-red-300 text-xs sm:text-sm p-3.5 rounded-xl mb-5 relative z-10 text-center space-y-1.5"
          >
            <p>
              {authError.statusCode === 429 && lockoutSeconds > 0
                ? `Terlalu banyak permintaan pemulihan. Silakan coba lagi dalam ${formatCountdown(lockoutSeconds)}.`
                : authError.message}
            </p>
          </div>
        )}

        {message && (
          <div className="bg-green-500/10 border border-green-500/30 text-green-300 text-xs sm:text-sm p-4 rounded-xl mb-5 relative z-10 space-y-2">
            <p className="font-semibold text-center">{message}</p>
            <ul className="text-[11px] sm:text-xs text-green-200/85 list-disc list-inside space-y-1 text-left">
              <li>Periksa kotak masuk (<strong>Inbox</strong>) serta folder <strong>Spam / Junk</strong> email Anda.</li>
              <li>Tautan pemulihan berlaku selama <strong>30 menit</strong> dan hanya untuk <strong>1 kali pakai</strong>.</li>
              <li>Meminta tautan baru otomatis menonaktifkan tautan email sebelumnya.</li>
            </ul>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4 relative z-10">
          <div>
            <label htmlFor="forgot-email" className="block text-sm font-medium text-slate-300 mb-1.5">
              Email Terdaftar
            </label>
            <input
              id="forgot-email"
              type="email"
              required
              maxLength={190}
              disabled={loading || isLockedOut}
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-sm sm:text-base text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500 disabled:opacity-60"
              placeholder="nama@unhas.ac.id atau email@perusahaan.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFeedback();
                if (message) setMessage('');
              }}
            />
          </div>

          <button
            type="submit"
            disabled={loading || isWaiting || !email.trim()}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 rounded-xl shadow-lg shadow-blue-500/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
          >
            {loading ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : isLockedOut ? (
              `Tunggu ${formatCountdown(lockoutSeconds)}`
            ) : resendCooldown > 0 ? (
              `Kirim Ulang (${formatCountdown(resendCooldown)})`
            ) : (
              'Kirim Tautan Pemulihan'
            )}
          </button>

          <div className="text-center mt-4 pt-3 border-t border-slate-800 space-y-2">
            <div>
              <Link
                href={fromStaff ? '/staff/login' : '/login'}
                className="text-xs sm:text-sm text-slate-300 hover:text-white transition-colors font-medium"
              >
                {fromStaff ? '← Kembali ke Portal Staf' : '← Kembali ke Halaman Masuk'}
              </Link>
            </div>
            {!fromStaff && (
              <div className="text-xs text-slate-500">
                Belum punya akun pemohon?{' '}
                <Link href="/register-public" className="text-blue-400 hover:text-blue-300 font-medium">
                  Daftar di sini →
                </Link>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
