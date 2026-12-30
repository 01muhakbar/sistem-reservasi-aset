'use client';
import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useBranding } from '../../contexts/BrandingContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getSafeRedirectPath, getSafeRedirectPathForRole } from '@/utils/urlState';
import { formatCountdown, useLoginFeedback, usePortalHref } from '@/utils/authUi';
import { APPLICANT_ROLES } from '@/utils/applicantRoles';
import PasswordField from '@/components/PasswordField';
import AuthErrorAlert from '@/components/AuthErrorAlert';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loadingPub, setLoadingPub] = useState(false);
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);
  const [redirectNotice, setRedirectNotice] = useState<string>('');

  const lockoutScope = `public:${email.trim().toLowerCase() || 'default'}`;
  const { authError, lockoutSeconds, isLockedOut, clearFeedback, applyResponseError, setSimpleError } =
    useLoginFeedback(lockoutScope);

  const { user, isAuthenticated, login } = useAuth();
  const { settings } = useBranding();
  const router = useRouter();
  const staffPortalHref = usePortalHref('/staff/login');

  useEffect(() => {
    const safeRedirect = getSafeRedirectPath();
    if (!safeRedirect) return;
    let nextNotice = '';
    if (safeRedirect.startsWith('/booking')) {
      nextNotice = 'Silakan masuk ke akun pemohon Anda untuk melanjutkan pengajuan reservasi fasilitas.';
    } else if (safeRedirect.startsWith('/track/')) {
      nextNotice = 'Silakan masuk untuk mengakses dokumen atau tindakan terkait tiket pengajuan Anda.';
    } else if (safeRedirect.startsWith('/user/dashboard')) {
      nextNotice = 'Sesi Anda telah berakhir. Silakan masuk kembali untuk mengakses Ruang Kerja Saya.';
    } else {
      nextNotice = 'Silakan masuk terlebih dahulu untuk melanjutkan ke halaman yang diminta.';
    }
    const id = requestAnimationFrame(() => setRedirectNotice(nextNotice));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (isAuthenticated && user) {
      router.replace(getSafeRedirectPathForRole(user.role));
    }
  }, [isAuthenticated, user, router]);

  const handleLoginPublic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut || loadingPub) return;
    setLoadingPub(true);
    clearFeedback();

    try {
      const normalizedEmail = email.trim().toLowerCase();
      setEmail(normalizedEmail);
      const res = await fetch(apiUrl('/api/auth/login-public'), {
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
            : 'Login gagal.'
        );
      }
    } catch {
      setSimpleError('Terjadi kesalahan jaringan. Periksa koneksi internet Anda lalu coba lagi.');
    }
    setLoadingPub(false);
  };

  if (isAuthenticated && user) {
    return (
      <div className="flex-grow flex items-center justify-center px-4 py-12 min-h-[calc(100vh-140px)]">
        <div className="glass-card max-w-md w-full rounded-3xl p-8 text-center border border-slate-700/60">
          <div className="w-10 h-10 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white font-semibold">Mengalihkan ke ruang kerja Anda...</p>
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
    <div className="flex-grow flex items-center justify-center px-4 py-5 sm:py-7 min-h-[calc(100vh-136px)] relative overflow-hidden">
      <div className="absolute -top-24 -left-24 w-72 h-72 bg-blue-500/10 blur-3xl rounded-full pointer-events-none" />
      <div className="absolute -bottom-24 -right-24 w-72 h-72 bg-indigo-500/10 blur-3xl rounded-full pointer-events-none" />

      <div className="glass-card max-w-md w-full rounded-3xl p-5 sm:p-7 relative z-10 shadow-2xl border border-slate-700/60">
        <div className="text-center mb-5">
          <div className="w-12 h-12 sm:w-14 sm:h-14 bg-slate-800/90 border border-slate-700 rounded-2xl flex items-center justify-center mx-auto mb-3 text-2xl shadow-lg shadow-blue-500/10 overflow-hidden p-1.5">
            {showBrandLogo && settings.brand_logo ? (
              <img
                src={apiUrl(settings.brand_logo)}
                alt={`${brandName || 'Baruga'} Logo`}
                onError={() => setFailedLogoSrc(settings.brand_logo || null)}
                className="w-full h-full object-contain"
              />
            ) : (
              <span aria-hidden="true">🏛️</span>
            )}
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-white mb-1.5">
            Masuk ke {brandName || 'Akun Baruga'}
          </h2>
          <p className="text-slate-400 text-xs sm:text-sm mb-2.5 leading-relaxed">
            Satu pintu masuk untuk seluruh pemohon fasilitas yang telah terdaftar:
          </p>
          <div className="flex flex-wrap justify-center gap-1.5">
            {APPLICANT_ROLES.map((roleOpt) => (
              <span
                key={roleOpt.key}
                className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-800/90 text-slate-300 border border-slate-700"
              >
                {roleOpt.shortLabel}
              </span>
            ))}
          </div>
        </div>

        {redirectNotice && (
          <div className="mb-4 p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-200 text-xs leading-relaxed">
            {redirectNotice}
          </div>
        )}

        <AuthErrorAlert authError={authError} lockoutSeconds={lockoutSeconds} />

        <form onSubmit={handleLoginPublic} className="space-y-3.5 sm:space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-slate-300 mb-1">
              Email Terdaftar
            </label>
            <input
              id="login-email"
              type="email"
              required
              disabled={loadingPub}
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-2.5 sm:py-3 text-sm sm:text-base text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500 disabled:opacity-60"
              placeholder="nama@unhas.ac.id atau email@perusahaan.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFeedback();
              }}
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-slate-300 mb-1">
              Kata Sandi
            </label>
            <PasswordField
              id="login-password"
              value={password}
              onChange={(val) => {
                setPassword(val);
                clearFeedback();
              }}
              disabled={isLockedOut || loadingPub}
            />
            <div className="text-right mt-1.5">
              <Link href="/forgot-password" className="text-xs sm:text-sm text-blue-400 hover:text-blue-300 transition-colors">
                Lupa Kata Sandi?
              </Link>
            </div>
          </div>

          <button
            type="submit"
            disabled={loadingPub || isLockedOut || !email.trim() || !password}
            className="w-full premium-gradient px-4 py-3 rounded-xl font-bold text-white shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
          >
            {loadingPub ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : isLockedOut ? (
              `Terkunci Sementara (${formatCountdown(lockoutSeconds)})`
            ) : (
              'Masuk'
            )}
          </button>

          <div className="text-center mt-4 text-xs sm:text-sm text-slate-400 border-t border-slate-800 pt-4 space-y-2">
            <div>
              Belum memiliki akun pemohon?{' '}
              <Link href="/register-public" className="text-blue-400 hover:text-blue-300 font-medium inline-block">
                Daftar Akun (Kampus / Eksternal) →
              </Link>
            </div>
            <div className="text-xs text-slate-500">
              Kasubdit, Pengelola, IT Admin, atau Auditor?{' '}
              <Link href={staffPortalHref} className="text-slate-300 hover:text-white underline underline-offset-2 transition-colors inline-block">
                Masuk lewat Portal Staf →
              </Link>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
