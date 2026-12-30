'use client';
import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useBranding } from '../../../contexts/BrandingContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getSafeRedirectPath, getSafeRedirectPathForRole } from '@/utils/urlState';
import { formatCountdown, useLoginFeedback, usePortalHref } from '@/utils/authUi';
import PasswordField from '@/components/PasswordField';
import AuthErrorAlert from '@/components/AuthErrorAlert';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STAFF_ROLE_BADGES = ['Kasubdit', 'Pengelola', 'IT Admin', 'Auditor'] as const;

export default function StaffLoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);
  const [redirectNotice, setRedirectNotice] = useState<string>('');

  const lockoutScope = `staff:${email.trim().toLowerCase() || 'default'}`;
  const { authError, lockoutSeconds, isLockedOut, clearFeedback, applyResponseError, setSimpleError } =
    useLoginFeedback(lockoutScope);

  const { user, isAuthenticated, login } = useAuth();
  const { settings } = useBranding();
  const router = useRouter();
  const publicPortalHref = usePortalHref('/login');

  useEffect(() => {
    const safeRedirect = getSafeRedirectPath();
    if (!safeRedirect) return;
    let nextNotice = '';
    if (safeRedirect.startsWith('/admin')) {
      nextNotice = 'Sesi Anda telah berakhir. Silakan masuk kembali untuk mengakses Dashboard Kasubdit.';
    } else if (safeRedirect.startsWith('/pengelola')) {
      nextNotice = 'Sesi Anda telah berakhir. Silakan masuk kembali untuk mengakses Dashboard Pengelola.';
    } else if (safeRedirect.startsWith('/it-admin')) {
      nextNotice = 'Sesi Anda telah berakhir. Silakan masuk kembali untuk mengakses Portal IT Admin.';
    } else if (safeRedirect.startsWith('/executive')) {
      nextNotice = 'Sesi Anda telah berakhir. Silakan masuk kembali untuk mengakses Dashboard Eksekutif.';
    } else {
      nextNotice = 'Silakan masuk menggunakan akun staf untuk melanjutkan ke halaman yang diminta.';
    }
    const id = requestAnimationFrame(() => setRedirectNotice(nextNotice));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (isAuthenticated && user) {
      router.replace(getSafeRedirectPathForRole(user.role));
    }
  }, [isAuthenticated, user, router]);

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut || loading) return;
    clearFeedback();

    const normalizedEmail = email.trim().toLowerCase();
    setEmail(normalizedEmail);

    if (!EMAIL_REGEX.test(normalizedEmail)) {
      setSimpleError('Format alamat email staf tidak valid.');
      return;
    }

    if (!password) {
      setSimpleError('Kata sandi wajib diisi.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(apiUrl('/api/auth/staff/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password }),
        credentials: 'include',
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.data) {
        login(data.data);
        router.replace(getSafeRedirectPathForRole(data.data.role));
      } else {
        applyResponseError(
          res.status,
          data,
          res.status >= 500
            ? 'Server sedang mengalami gangguan sementara. Silakan coba lagi beberapa saat.'
            : 'Login staf gagal.'
        );
      }
    } catch {
      setSimpleError('Terjadi kesalahan jaringan. Periksa koneksi internet Anda lalu coba lagi.');
    }
    setLoading(false);
  };

  if (isAuthenticated && user) {
    return (
      <div className="flex-grow flex items-center justify-center px-4 py-12 min-h-[calc(100vh-140px)]">
        <div className="glass-card max-w-md w-full rounded-3xl p-8 text-center border border-slate-700/60">
          <div className="w-10 h-10 border-4 border-red-500/30 border-t-red-500 rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white font-semibold">Mengalihkan ke dashboard staf...</p>
          <p className="text-xs text-slate-400 mt-1">Mohon tunggu sebentar.</p>
        </div>
      </div>
    );
  }

  const brandName = [settings.brand_primary, settings.brand_secondary]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(' ');
  const showBrandLogo = Boolean(settings.brand_logo && failedLogoSrc !== settings.brand_logo);

  return (
    <div className="flex-grow flex items-center justify-center px-4 py-5 sm:py-7 min-h-[calc(100vh-136px)]">
      <div className="glass-card max-w-md w-full rounded-3xl p-5 sm:p-7 relative overflow-hidden border border-slate-700/60 shadow-2xl">
        <div className="absolute top-0 right-0 -mr-8 -mt-8 w-32 h-32 bg-red-500/20 blur-3xl rounded-full pointer-events-none" />

        <div className="text-center mb-5 relative z-10">
          <div className="w-12 h-12 sm:w-14 sm:h-14 bg-slate-800 border border-slate-700 rounded-2xl flex items-center justify-center mx-auto mb-3 text-2xl overflow-hidden p-1.5 shadow-lg shadow-red-500/10">
            {showBrandLogo && settings.brand_logo ? (
              <img
                src={apiUrl(settings.brand_logo)}
                alt={`${brandName || 'Baruga'} Logo`}
                onError={() => setFailedLogoSrc(settings.brand_logo || null)}
                className="w-full h-full object-contain"
              />
            ) : (
              <span aria-hidden="true">🛡️</span>
            )}
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-white mb-1.5">
            Portal Staf {brandName || 'Baruga'}
          </h2>
          <p className="text-slate-400 text-xs sm:text-sm mb-2.5">
            Pintu masuk khusus operasional dan manajemen internal:
          </p>
          <div className="flex flex-wrap justify-center gap-1.5">
            {STAFF_ROLE_BADGES.map((roleBadge) => (
              <span
                key={roleBadge}
                className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-red-500/10 text-red-200 border border-red-500/25"
              >
                {roleBadge}
              </span>
            ))}
          </div>
        </div>

        {redirectNotice && (
          <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs leading-relaxed relative z-10">
            {redirectNotice}
          </div>
        )}

        <AuthErrorAlert
          authError={authError}
          lockoutSeconds={lockoutSeconds}
          forgotHref="/forgot-password?from=staff"
        />

        <form onSubmit={handleStaffLogin} noValidate className="space-y-3.5 sm:space-y-4 relative z-10">
          <div>
            <label htmlFor="staff-email" className="block text-sm font-medium text-slate-300 mb-1">
              Email Staf
            </label>
            <input
              id="staff-email"
              type="email"
              required
              maxLength={190}
              disabled={loading}
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-2.5 sm:py-3 text-sm sm:text-base text-white focus:ring-2 focus:ring-red-500 outline-none transition-all placeholder:text-slate-500 disabled:opacity-60"
              placeholder="staf@unhas.ac.id"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFeedback();
              }}
            />
          </div>

          <div>
            <label htmlFor="staff-password" className="block text-sm font-medium text-slate-300 mb-1">
              Kata Sandi
            </label>
            <PasswordField
              id="staff-password"
              value={password}
              onChange={(val) => {
                setPassword(val);
                clearFeedback();
              }}
              disabled={isLockedOut || loading}
              className="focus:ring-red-500"
            />
            <div className="text-right mt-1.5">
              <Link
                href="/forgot-password?from=staff"
                className="text-xs sm:text-sm text-blue-400 hover:text-blue-300 transition-colors"
              >
                Lupa Kata Sandi?
              </Link>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || isLockedOut || !email.trim() || !password}
            className="w-full bg-red-600 hover:bg-red-700 px-4 py-3 rounded-xl font-bold text-white shadow-lg shadow-red-600/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
          >
            {loading ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : isLockedOut ? (
              `Terkunci Sementara (${formatCountdown(lockoutSeconds)})`
            ) : (
              'Masuk Portal Staf'
            )}
          </button>

          <div className="text-center mt-4 text-xs sm:text-sm text-slate-400 border-t border-slate-800 pt-4 space-y-2">
            <div>
              <Link href={publicPortalHref} className="text-blue-400 hover:text-blue-300 font-medium">
                ← Kembali ke Halaman Masuk Utama
              </Link>
            </div>
            <p className="text-[11px] text-slate-500">
              Belum memiliki akun staf? Hubungi IT Admin untuk pembuatan akses.
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}
