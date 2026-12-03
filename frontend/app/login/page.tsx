'use client';
import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getSafeRedirectPath } from '@/utils/urlState';
import { buildPortalHref, formatCountdown, useLoginFeedback } from '@/utils/authUi';
import PasswordField from '@/components/PasswordField';
import AuthErrorAlert from '@/components/AuthErrorAlert';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loadingPub, setLoadingPub] = useState(false);
  const { authError, lockoutSeconds, isLockedOut, clearFeedback, applyResponseError, setSimpleError } =
    useLoginFeedback();

  const { user, isAuthenticated, login } = useAuth();
  const router = useRouter();

  const redirectByRole = (role: string) => {
    const safeRedirect = getSafeRedirectPath();
    if (safeRedirect) {
      router.push(safeRedirect);
      return;
    }
    if (role === 'kasubdit') router.push('/admin');
    else if (role === 'pengelola') router.push('/pengelola/dashboard');
    else if (role === 'it_admin') router.push('/it-admin');
    else if (role === 'auditor') router.push('/executive');
    else router.push('/user/dashboard');
  };

  React.useEffect(() => {
    if (isAuthenticated && user) {
      redirectByRole(user.role);
    }
  }, [isAuthenticated, user, router]);

  const handleLoginPublic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut) return;
    setLoadingPub(true);
    clearFeedback();

    try {
      const normalizedEmail = email.trim();
      setEmail(normalizedEmail);
      const res = await fetch(apiUrl('/api/auth/login-public'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password }),
        credentials: 'include',
      });

      const data = await res.json();
      if (res.ok) {
        login(data.data);
        redirectByRole(data.data.role);
      } else {
        applyResponseError(res.status, data, 'Login gagal.');
      }
    } catch {
      setSimpleError('Terjadi kesalahan jaringan.');
    }
    setLoadingPub(false);
  };

  return (
    <div className="flex-grow flex items-center justify-center px-4 py-8 sm:py-12 min-h-[calc(100vh-80px)] relative overflow-hidden">
      <div className="absolute -top-24 -left-24 w-72 h-72 bg-blue-500/10 blur-3xl rounded-full pointer-events-none" />
      <div className="absolute -bottom-24 -right-24 w-72 h-72 bg-indigo-500/10 blur-3xl rounded-full pointer-events-none" />

      <div className="glass-card max-w-md w-full rounded-3xl p-6 sm:p-8 relative z-10 shadow-2xl border border-slate-700/60">
        <div className="text-center mb-6 sm:mb-7">
          <div className="w-14 h-14 bg-slate-800/90 border border-slate-700 rounded-2xl flex items-center justify-center mx-auto mb-4 text-2xl shadow-lg shadow-blue-500/10">
            🏛️
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-white mb-2">Masuk ke Akun Baruga</h2>
          <p className="text-slate-400 text-xs sm:text-sm mb-3 leading-relaxed">
            Satu pintu masuk untuk seluruh pemohon fasilitas yang telah terdaftar:
          </p>
          <div className="flex flex-wrap justify-center gap-1.5">
            {['Mahasiswa', 'Fakultas', 'Internal Institusi', 'Eksternal / EO'].map((badge) => (
              <span
                key={badge}
                className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-800/90 text-slate-300 border border-slate-700"
              >
                {badge}
              </span>
            ))}
          </div>
        </div>

        <AuthErrorAlert authError={authError} lockoutSeconds={lockoutSeconds} />

        <form onSubmit={handleLoginPublic} className="space-y-4 sm:space-y-5">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Email Terdaftar</label>
            <input
              type="email"
              required
              autoComplete="email"
              className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-sm sm:text-base text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
              placeholder="nama@unhas.ac.id atau email@perusahaan.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Kata Sandi</label>
            <PasswordField
              value={password}
              onChange={setPassword}
              disabled={isLockedOut}
            />
            <div className="text-right mt-2">
              <Link href="/forgot-password" className="text-xs sm:text-sm text-blue-400 hover:text-blue-300 transition-colors">
                Lupa Kata Sandi?
              </Link>
            </div>
          </div>

          <button
            type="submit"
            disabled={loadingPub || isLockedOut || !email.trim() || !password}
            className="w-full premium-gradient px-4 py-3.5 rounded-xl font-bold text-white shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
          >
            {loadingPub ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
            ) : isLockedOut ? (
              `Terkunci Sementara (${formatCountdown(lockoutSeconds)})`
            ) : (
              'Masuk'
            )}
          </button>

          <div className="text-center mt-5 text-xs sm:text-sm text-slate-400 border-t border-slate-800 pt-5 space-y-2.5">
            <div>
              Belum memiliki akun pemohon?{' '}
              <Link href="/register-public" className="text-blue-400 hover:text-blue-300 font-medium inline-block">
                Daftar Akun (Kampus / Eksternal) →
              </Link>
            </div>
            <div className="text-xs text-slate-500">
              Kasubdit, Pengelola, IT Admin, atau Auditor?{' '}
              <Link href={buildPortalHref('/staff/login')} className="text-slate-300 hover:text-white underline underline-offset-2 transition-colors inline-block">
                Masuk lewat Portal Staf →
              </Link>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
