'use client';
import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getSafeRedirectPath } from '@/utils/urlState';
import { buildPortalHref, formatCountdown, useLoginFeedback } from '@/utils/authUi';
import PasswordField from '@/components/PasswordField';
import AuthErrorAlert from '@/components/AuthErrorAlert';

export default function StaffLoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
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

  useEffect(() => {
    if (isAuthenticated && user) {
      redirectByRole(user.role);
    }
  }, [isAuthenticated, user, router]);

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut) return;
    setLoading(true);
    clearFeedback();

    try {
      const normalizedEmail = email.trim();
      setEmail(normalizedEmail);
      const res = await fetch(apiUrl('/api/auth/staff/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password }),
        credentials: 'include'
      });

      const data = await res.json();
      if (res.ok) {
        login(data.data);
        redirectByRole(data.data.role);
      } else {
        applyResponseError(res.status, data, 'Login staf gagal.');
      }
    } catch {
      setSimpleError('Terjadi kesalahan jaringan.');
    }
    setLoading(false);
  };

  return (
    <div className="flex-grow flex items-center justify-center p-4 min-h-[calc(100vh-80px)]">
      <div className="glass-card max-w-md w-full rounded-3xl p-8 relative overflow-hidden">
        <div className="absolute top-0 right-0 -mr-8 -mt-8 w-32 h-32 bg-red-500/20 blur-3xl rounded-full pointer-events-none"></div>

        <div className="text-center mb-8 relative z-10">
          <div className="w-14 h-14 bg-slate-800 border border-slate-700 rounded-2xl flex items-center justify-center mx-auto mb-4 text-2xl">
            🛡️
          </div>
          <h2 className="text-2xl font-bold text-white mb-2">Portal Pengelola & Staf Baruga</h2>
          <p className="text-slate-400 text-sm">Akses khusus Kasubdit, Pengelola, IT Admin, dan Auditor.</p>
        </div>

        <AuthErrorAlert authError={authError} lockoutSeconds={lockoutSeconds} />

        <form onSubmit={handleStaffLogin} className="space-y-5 relative z-10">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Email Staf</label>
            <input
              type="email"
              required
              autoComplete="email"
              className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
              placeholder="staf@unhas.ac.id"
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
              <Link href="/forgot-password" className="text-sm text-blue-400 hover:text-blue-300 transition-colors">
                Lupa Kata Sandi?
              </Link>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || isLockedOut || !email.trim() || !password}
            className="w-full bg-red-600 hover:bg-red-700 px-4 py-3.5 rounded-xl font-bold text-white shadow-lg shadow-red-600/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
          >
            {loading ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
            ) : isLockedOut ? (
              `Terkunci Sementara (${formatCountdown(lockoutSeconds)})`
            ) : (
              'Masuk Portal Staf'
            )}
          </button>

          <div className="text-center mt-6 text-sm text-slate-400 border-t border-slate-800 pt-6">
            <Link href={buildPortalHref('/login')} className="text-blue-400 hover:text-blue-300 font-medium">
              ← Kembali ke Halaman Masuk Utama
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
