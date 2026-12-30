'use client';
import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getQueryParam } from '@/utils/urlState';
import { formatCountdown, useLoginFeedback } from '@/utils/authUi';
import { useBranding } from '@/contexts/BrandingContext';
import PasswordField from '@/components/PasswordField';

export default function ResetPasswordPage() {
  const { settings } = useBranding();
  const router = useRouter();

  const [token, setToken] = useState<string>('');
  const [tokenChecked, setTokenChecked] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [targetLoginPath, setTargetLoginPath] = useState<string>('/login');
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);

  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { authError, lockoutSeconds, isLockedOut, clearFeedback, applyResponseError, setSimpleError } =
    useLoginFeedback('reset-password');

  useEffect(() => {
    const rawToken = getQueryParam('token')?.trim() || '';
    const id = requestAnimationFrame(() => {
      setToken(rawToken);
      setTokenChecked(true);
      if (!rawToken) {
        setSimpleError('Token pemulihan tidak ditemukan pada tautan URL. Silakan ajukan tautan pemulihan baru.');
      }
    });
    return () => cancelAnimationFrame(id);
  }, [setSimpleError]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || isLockedOut || !token || message) return;
    clearFeedback();

    if (password.length < 8) {
      setSimpleError('Kata sandi baru minimal 8 karakter.');
      return;
    }

    if (password !== confirmPassword) {
      setSimpleError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(apiUrl('/api/auth/reset-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, new_password: password }),
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const nextLoginPath = data.login_path === '/staff/login' ? '/staff/login' : '/login';
        setTargetLoginPath(nextLoginPath);
        setMessage(
          nextLoginPath === '/staff/login'
            ? 'Kata sandi berhasil diatur ulang. Mengarahkan ke Portal Staf...'
            : 'Kata sandi berhasil diatur ulang. Mengarahkan ke halaman masuk...'
        );
        redirectTimerRef.current = setTimeout(() => {
          router.replace(nextLoginPath);
        }, 2500);
      } else {
        applyResponseError(
          res.status,
          data,
          'Terjadi kesalahan saat mengatur ulang kata sandi. Tautan mungkin sudah kedaluwarsa.'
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

  const isPasswordLengthOk = password.length >= 8;
  const hasConfirmInput = confirmPassword.length > 0;
  const isConfirmMatch = hasConfirmInput && password === confirmPassword;
  const isTokenError = Boolean(
    tokenChecked &&
      (!token ||
        (authError && authError.statusCode === 400 && /kedaluwarsa|tidak valid/i.test(authError.message)))
  );

  return (
    <div className="flex-grow flex items-center justify-center p-4 py-8 min-h-[calc(100vh-136px)]">
      <div className="glass-card max-w-md w-full rounded-3xl p-6 sm:p-8 relative overflow-hidden border border-slate-700/60 shadow-2xl">
        <div className="absolute top-0 right-0 -mr-8 -mt-8 w-32 h-32 bg-green-500/20 blur-3xl rounded-full pointer-events-none" />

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
              <span className="text-xl" aria-hidden="true">🔒</span>
            )}
          </div>
          <h2 className="text-2xl font-bold text-white mb-1.5">Atur Ulang Kata Sandi</h2>
          <p className="text-slate-400 text-xs sm:text-sm">
            Buat kata sandi baru untuk akun {brandName || 'Baruga'} Anda.
          </p>
        </div>

        {authError && (
          <div
            role="alert"
            className="bg-red-500/10 border border-red-500/30 text-red-300 text-xs sm:text-sm p-3.5 rounded-xl mb-5 relative z-10 text-center space-y-2"
          >
            <p>
              {authError.statusCode === 429 && lockoutSeconds > 0
                ? `Terlalu banyak percobaan. Silakan tunggu ${formatCountdown(lockoutSeconds)} sebelum mencoba lagi.`
                : authError.message}
            </p>
            {isTokenError && (
              <div>
                <Link
                  href="/forgot-password"
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-xs font-semibold text-blue-200 transition-colors"
                >
                  Minta Tautan Pemulihan Baru →
                </Link>
              </div>
            )}
          </div>
        )}

        {message && (
          <div className="bg-green-500/10 border border-green-500/30 text-green-300 text-xs sm:text-sm p-4 rounded-xl mb-5 relative z-10 text-center space-y-3">
            <p className="font-medium">{message}</p>
            <Link
              href={targetLoginPath}
              className="inline-block px-5 py-2 rounded-xl bg-green-600 hover:bg-green-500 text-white text-xs font-semibold transition-colors"
            >
              {targetLoginPath === '/staff/login' ? 'Masuk ke Portal Staf Sekarang →' : 'Masuk Sekarang →'}
            </Link>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4 relative z-10">
          <div>
            <label htmlFor="reset-password" className="block text-sm font-medium text-slate-300 mb-1.5">
              Kata Sandi Baru (Min. 8 karakter)
            </label>
            <PasswordField
              id="reset-password"
              value={password}
              onChange={(val) => {
                setPassword(val);
                if (token) clearFeedback();
              }}
              placeholder="Minimal 8 karakter"
              autoComplete="new-password"
              disabled={!token || !!message || loading || isLockedOut}
            />
            {password.length > 0 && (
              <p className={`text-xs mt-1 ${isPasswordLengthOk ? 'text-emerald-400' : 'text-amber-400'}`}>
                {isPasswordLengthOk
                  ? '✓ Panjang kata sandi memenuhi syarat'
                  : `Tambahkan ${8 - password.length} karakter lagi`}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="reset-confirm-password" className="block text-sm font-medium text-slate-300 mb-1.5">
              Konfirmasi Kata Sandi Baru
            </label>
            <PasswordField
              id="reset-confirm-password"
              value={confirmPassword}
              onChange={(val) => {
                setConfirmPassword(val);
                if (token) clearFeedback();
              }}
              placeholder="Ketik ulang kata sandi baru"
              autoComplete="new-password"
              disabled={!token || !!message || loading || isLockedOut}
            />
            {hasConfirmInput && (
              <p className={`text-xs mt-1 ${isConfirmMatch ? 'text-emerald-400' : 'text-red-400'}`}>
                {isConfirmMatch ? '✓ Konfirmasi kata sandi cocok' : 'Konfirmasi kata sandi belum cocok'}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading || isLockedOut || !token || !password || !confirmPassword || !!message}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 rounded-xl shadow-lg shadow-blue-500/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
          >
            {loading ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : isLockedOut ? (
              `Tunggu ${formatCountdown(lockoutSeconds)}`
            ) : (
              'Simpan Kata Sandi Baru'
            )}
          </button>

          <div className="text-center mt-4 pt-3 border-t border-slate-800">
            <Link href={targetLoginPath} className="text-xs sm:text-sm text-slate-400 hover:text-white transition-colors">
              ← Kembali ke Halaman Masuk
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
