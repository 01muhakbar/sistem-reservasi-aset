'use client';
import React from 'react';
import Link from 'next/link';
import { AuthErrorState, formatCountdown, usePortalHref } from '@/utils/authUi';

interface AuthErrorAlertProps {
  authError: AuthErrorState | null;
  lockoutSeconds: number;
  forgotHref?: string;
}

export default function AuthErrorAlert({
  authError,
  lockoutSeconds,
  forgotHref = '/forgot-password',
}: AuthErrorAlertProps) {
  const targetPortal =
    authError?.redirectPortal === '/staff/login' || authError?.redirectPortal === '/login'
      ? authError.redirectPortal
      : null;

  const resolvedPortalHref = usePortalHref(targetPortal || '/login');

  if (!authError) return null;

  const isRateLimited = authError.statusCode === 429 && lockoutSeconds > 0;

  return (
    <div
      role="alert"
      className="bg-red-500/10 border border-red-500/30 text-red-300 text-xs sm:text-sm p-3.5 sm:p-4 rounded-xl mb-5 relative z-10 text-center space-y-2"
    >
      <p className="leading-relaxed">
        {isRateLimited
          ? `Terlalu banyak percobaan login gagal. Silakan tunggu ${formatCountdown(lockoutSeconds)} sebelum mencoba lagi.`
          : authError.message}
      </p>

      {isRateLimited && (
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <span className="font-mono text-xs px-2.5 py-1 rounded-lg bg-red-950/70 border border-red-500/30 text-red-200">
            Tersisa {formatCountdown(lockoutSeconds)}
          </span>
          <Link
            href={forgotHref}
            className="text-xs font-semibold text-blue-300 hover:text-blue-200 underline underline-offset-2"
          >
            Reset Kata Sandi Sekarang →
          </Link>
        </div>
      )}

      {targetPortal && (
        <div className="pt-1">
          <Link
            href={resolvedPortalHref}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-xs font-semibold text-blue-200 transition-colors"
          >
            <span>
              {targetPortal === '/staff/login'
                ? 'Buka Portal Pengelola & Staf →'
                : 'Buka Portal Peminjam Utama →'}
            </span>
          </Link>
        </div>
      )}

      {authError.statusCode === 401 && (
        <div className="pt-0.5 text-xs text-slate-300">
          Lupa kata sandi?{' '}
          <Link href={forgotHref} className="text-blue-300 hover:text-blue-200 underline underline-offset-2">
            Pulihkan lewat email
          </Link>
        </div>
      )}
    </div>
  );
}
