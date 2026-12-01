'use client';
import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getQueryParam, getSafeRedirectPath, setQueryParams } from '@/utils/urlState';

const isMockSsoEnabled = process.env.NEXT_PUBLIC_ENABLE_MOCK_SSO === 'true';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loadingPub, setLoadingPub] = useState(false);
  const [loadingSSO, setLoadingSSO] = useState(false);
  const [error, setError] = useState('');
  const [mobileTab, setMobileTab] = useState<'campus' | 'public'>(() => {
    const mode = getQueryParam('mode');
    return mode === 'campus' || mode === 'public' ? mode : 'public';
  });

  const handleMobileTabChange = (nextMode: 'campus' | 'public') => {
    setMobileTab(nextMode);
    setQueryParams({ mode: nextMode });
  };

  // SSO Modal states
  const [showSSOModal, setShowSSOModal] = useState(false);
  const [ssoEmail, setSsoEmail] = useState('');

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
    setLoadingPub(true);
    setError('');

    try {
      const res = await fetch(apiUrl('/api/auth/login-public'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
        credentials: 'include'
      });

      const data = await res.json();
      if (res.ok) {
        login(data.data);
        redirectByRole(data.data.role);
      } else {
        setError(data.error || 'Login gagal.');
      }
    } catch {
      setError('Terjadi kesalahan jaringan.');
    }
    setLoadingPub(false);
  };

  const handleLoginSSOClick = () => {
    setShowSSOModal(true);
    setSsoEmail('');
    setError('');
  };

  const submitMockSSO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ssoEmail || !isMockSsoEnabled) return;

    setLoadingSSO(true);
    setError('');

    try {
      const res = await fetch(apiUrl('/api/auth/login-sso'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ssoEmail }),
        credentials: 'include'
      });

      const data = await res.json();
      if (res.ok) {
        setShowSSOModal(false);
        login(data.data);
        redirectByRole(data.data.role);
      } else {
        setError(data.error || 'SSO Login gagal.');
      }
    } catch {
      setError('Terjadi kesalahan jaringan.');
    }
    setLoadingSSO(false);
  };

  return (
    <div className="flex-grow flex flex-col md:flex-row items-stretch min-h-[calc(100vh-80px)]">
      {/* Mobile Tab Switcher */}
      <div className="md:hidden px-4 pt-6">
        <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => handleMobileTabChange('campus')}
            className={`py-2.5 px-3 rounded-xl text-sm font-semibold transition-all ${
              mobileTab === 'campus'
                ? 'bg-red-600 text-white shadow-lg shadow-red-600/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Warga Kampus
          </button>
          <button
            type="button"
            onClick={() => handleMobileTabChange('public')}
            className={`py-2.5 px-3 rounded-xl text-sm font-semibold transition-all ${
              mobileTab === 'public'
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Eksternal & Umum
          </button>
        </div>
      </div>

      {/* KIRI: SSO INTERNAL */}
      <div
        className={`w-full md:w-1/2 ${
          mobileTab === 'campus' ? 'flex' : 'hidden md:flex'
        } flex-col justify-center items-center p-8 md:p-12 bg-slate-900/50 md:border-r border-slate-800 relative overflow-hidden flex-grow`}
      >
        <div className="absolute top-10 left-10 w-64 h-64 bg-red-500/10 blur-3xl rounded-full pointer-events-none"></div>
        <div className="absolute bottom-10 right-10 w-64 h-64 bg-blue-500/10 blur-3xl rounded-full pointer-events-none"></div>

        <div className="text-center z-10 max-w-md w-full">
          <div className="w-20 h-20 bg-slate-800 rounded-2xl flex items-center justify-center font-bold shadow-lg shadow-red-500/20 mx-auto mb-6 text-3xl">
            🏛️
          </div>
          <h2 className="text-3xl font-bold text-white mb-4">Warga Kampus Unhas</h2>
          <p className="text-slate-400 mb-8 leading-relaxed">
            Mahasiswa, Dosen, dan Tenaga Kependidikan Universitas Hasanuddin masuk menggunakan kredensial resmi Sikola/Neosia.
          </p>

          <button
            type="button"
            onClick={handleLoginSSOClick}
            disabled={loadingSSO}
            className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-4 rounded-xl shadow-lg shadow-red-600/30 transition-all flex items-center justify-center space-x-2"
          >
            {loadingSSO ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
            ) : (
              <>
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 11c0 3.517-1.009 6.799-2.753 9.571m-3.44-2.04l.054-.09A13.916 13.916 0 008 11a4 4 0 118 0c0 1.017-.07 2.019-.203 3m-2.118 6.844A21.88 21.88 0 0015.171 17m3.839 1.132c.645-2.266.99-4.659.99-7.132A8 8 0 008 4.07M3 15.364c.64-1.319 1-2.8 1-4.364 0-1.457.39-2.823 1.07-4" /></svg>
                <span>Masuk dengan SSO Unhas</span>
              </>
            )}
          </button>

          {!isMockSsoEnabled && (
            <p className="text-xs text-slate-500 mt-4">
              Integrasi SSO Sikola/Neosia sedang dalam proses penghubungan resmi dengan DSTI Unhas.
            </p>
          )}
        </div>
      </div>

      {/* KANAN: PUBLIK EXTERNAL */}
      <div
        className={`w-full md:w-1/2 ${
          mobileTab === 'public' ? 'flex' : 'hidden md:flex'
        } items-center justify-center p-4 py-8 flex-grow`}
      >
        <div className="glass-card max-w-md w-full rounded-3xl p-8 relative overflow-hidden">
          <div className="text-center mb-8 relative z-10">
            <h2 className="text-2xl font-bold text-white mb-2">Akses Eksternal & Umum</h2>
            <p className="text-slate-400 text-sm">Masuk bagi EO, Perusahaan, atau Masyarakat Umum.</p>
          </div>

          {error && (
            <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm p-3 rounded-xl mb-6 relative z-10 text-center">
              {error}
            </div>
          )}

          <form onSubmit={handleLoginPublic} className="space-y-5 relative z-10">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">Email Instansi / Pribadi</label>
              <input
                type="email"
                required
                className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
                placeholder="email@perusahaan.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">Kata Sandi</label>
              <input
                type="password"
                required
                className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <div className="text-right mt-2">
                <Link href="/forgot-password" className="text-sm text-blue-400 hover:text-blue-300 transition-colors">
                  Lupa Kata Sandi?
                </Link>
              </div>
            </div>

            <button
              type="submit"
              disabled={loadingPub || !email || !password}
              className="w-full premium-gradient px-4 py-3.5 rounded-xl font-bold text-white shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
            >
              {loadingPub ? (
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
              ) : 'Masuk (Publik)'}
            </button>

            <div className="text-center mt-6 text-sm text-slate-400 border-t border-slate-800 pt-6 space-y-3">
              <div>
                Belum memiliki akun eksternal?{' '}
                <Link href="/register-public" className="text-blue-400 hover:text-blue-300 font-medium">
                  Daftar Sekarang
                </Link>
              </div>
              <div>
                <Link href="/staff/login" className="text-xs text-slate-500 hover:text-slate-300 transition-colors">
                  Portal Pengelola & Staf Baruga →
                </Link>
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* SSO Modal */}
      {showSSOModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="glass-card max-w-md w-full rounded-3xl p-8 relative shadow-2xl shadow-red-500/10">
            <button
              onClick={() => setShowSSOModal(false)}
              className="absolute top-4 right-4 text-slate-500 hover:text-white transition-colors"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>

            {isMockSsoEnabled ? (
              <>
                <div className="text-center mb-6">
                  <div className="w-16 h-16 bg-red-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-red-500/20">
                    <svg className="w-8 h-8 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" /></svg>
                  </div>
                  <h3 className="text-xl font-bold text-white mb-2">Simulasi SSO Kampus (Dev)</h3>
                  <p className="text-slate-400 text-sm">
                    Mode pengembangan lokal aktif. Masukkan email kampus uji coba Anda.
                  </p>
                </div>

                <form onSubmit={submitMockSSO} className="space-y-4">
                  <div>
                    <input
                      type="email"
                      required
                      autoFocus
                      placeholder="nim@student.unhas.ac.id"
                      className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-red-500 outline-none transition-all text-center font-mono"
                      value={ssoEmail}
                      onChange={(e) => setSsoEmail(e.target.value)}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loadingSSO || !ssoEmail}
                    className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-3.5 rounded-xl shadow-lg shadow-red-500/25 transition-all disabled:opacity-50 flex items-center justify-center"
                  >
                    {loadingSSO ? <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span> : 'Otentikasi SSO'}
                  </button>
                </form>
              </>
            ) : (
              <div className="text-center">
                <div className="w-16 h-16 bg-amber-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-amber-500/20">
                  <svg className="w-8 h-8 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4c-.77-1.33-2.69-1.33-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z" /></svg>
                </div>
                <h3 className="text-xl font-bold text-white mb-2">Integrasi SSO Sedang Berjalan</h3>
                <p className="text-slate-400 text-sm leading-relaxed mb-6">
                  Autentikasi resmi Sikola/Neosia sedang dalam tahap integrasi dengan DSTI Universitas Hasanuddin. Pengelola dan Staf Baruga dapat masuk melalui portal khusus staf.
                </p>
                <div className="flex flex-col gap-3">
                  <Link
                    href="/staff/login"
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl transition-all"
                  >
                    Masuk ke Portal Pengelola & Staf
                  </Link>
                  <button
                    type="button"
                    onClick={() => setShowSSOModal(false)}
                    className="w-full bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium py-3 rounded-xl transition-all"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
