'use client';
import React, { useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getQueryParam, getSafeRedirectPath, setQueryParams } from '@/utils/urlState';
import { buildPortalHref, formatCountdown, useLoginFeedback } from '@/utils/authUi';
import PasswordField from '@/components/PasswordField';
import AuthErrorAlert from '@/components/AuthErrorAlert';

const isMockSsoEnabled = process.env.NEXT_PUBLIC_ENABLE_MOCK_SSO === 'true';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loadingPub, setLoadingPub] = useState(false);
  const [loadingSSO, setLoadingSSO] = useState(false);
  const [highlightEmailForm, setHighlightEmailForm] = useState(false);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const { authError, lockoutSeconds, isLockedOut, clearFeedback, applyResponseError, setSimpleError } =
    useLoginFeedback();

  const [mobileTab, setMobileTab] = useState<'campus' | 'public'>(() => {
    const mode = getQueryParam('mode');
    return mode === 'campus' || mode === 'public' ? mode : 'public';
  });

  const handleMobileTabChange = (nextMode: 'campus' | 'public') => {
    setMobileTab(nextMode);
    setQueryParams({ mode: nextMode });
  };

  const focusRegisteredEmailForm = () => {
    setShowSSOModal(false);
    handleMobileTabChange('public');
    setHighlightEmailForm(true);
    setTimeout(() => {
      emailInputRef.current?.focus();
      emailInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    setTimeout(() => setHighlightEmailForm(false), 1800);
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
        credentials: 'include'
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

  const handleLoginSSOClick = () => {
    setShowSSOModal(true);
    setSsoEmail('');
    clearFeedback();
  };

  const submitMockSSO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ssoEmail || !isMockSsoEnabled) return;

    setLoadingSSO(true);
    clearFeedback();

    try {
      const res = await fetch(apiUrl('/api/auth/login-sso'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ssoEmail.trim() }),
        credentials: 'include'
      });

      const data = await res.json();
      if (res.ok) {
        setShowSSOModal(false);
        login(data.data);
        redirectByRole(data.data.role);
      } else {
        applyResponseError(res.status, data, 'SSO Login gagal.');
      }
    } catch {
      setSimpleError('Terjadi kesalahan jaringan.');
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
            Masuk dengan Akun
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
          <div className="w-20 h-20 bg-slate-800 rounded-2xl flex items-center justify-center font-bold shadow-lg shadow-red-500/20 mx-auto mb-5 text-3xl">
            🏛️
          </div>
          {!isMockSsoEnabled && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 mb-4">
              Integrasi SSO DSTI Unhas • Segera Hadir
            </span>
          )}
          <h2 className="text-3xl font-bold text-white mb-4">Warga Kampus Unhas</h2>
          <p className="text-slate-400 mb-7 leading-relaxed text-sm md:text-base">
            Mahasiswa, Dosen, dan Tenaga Kependidikan Universitas Hasanuddin nantinya masuk langsung menggunakan kredensial resmi Sikola/Neosia.
          </p>

          <div className="space-y-3">
            <button
              type="button"
              onClick={handleLoginSSOClick}
              disabled={loadingSSO}
              className="w-full bg-red-600/90 hover:bg-red-600 text-white font-bold py-3.5 rounded-xl shadow-lg shadow-red-600/25 transition-all flex items-center justify-center space-x-2"
            >
              {loadingSSO ? (
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
              ) : (
                <>
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 11c0 3.517-1.009 6.799-2.753 9.571m-3.44-2.04l.054-.09A13.916 13.916 0 008 11a4 4 0 118 0c0 1.017-.07 2.019-.203 3m-2.118 6.844A21.88 21.88 0 0015.171 17m3.839 1.132c.645-2.266.99-4.659.99-7.132A8 8 0 008 4.07M3 15.364c.64-1.319 1-2.8 1-4.364 0-1.457.39-2.823 1.07-4" /></svg>
                  <span>{isMockSsoEnabled ? 'Masuk dengan SSO Unhas' : 'Masuk dengan SSO Unhas (Segera Hadir)'}</span>
                </>
              )}
            </button>

            {!isMockSsoEnabled && (
              <>
                <button
                  type="button"
                  onClick={focusRegisteredEmailForm}
                  className="w-full bg-slate-800/90 hover:bg-slate-800 border border-slate-700 text-slate-200 font-medium py-3 rounded-xl text-sm transition-all"
                >
                  Sudah punya akun kampus / organisasi? Masuk via Formulir →
                </button>
                <Link
                  href="/register-public?role=mahasiswa"
                  className="block w-full bg-slate-900/80 hover:bg-slate-800 border border-slate-700/80 text-blue-300 font-medium py-3 rounded-xl text-sm transition-all"
                >
                  Belum punya akun kampus? Daftar Mahasiswa / Fakultas / Unit →
                </Link>
              </>
            )}
          </div>
        </div>
      </div>

      {/* KANAN: FORMULIR AKUN TERDAFTAR */}
      <div
        className={`w-full md:w-1/2 ${
          mobileTab === 'public' ? 'flex' : 'hidden md:flex'
        } items-center justify-center p-4 py-8 flex-grow`}
      >
        <div
          className={`glass-card max-w-md w-full rounded-3xl p-8 relative overflow-hidden transition-all duration-300 ${
            highlightEmailForm ? 'ring-2 ring-blue-500 shadow-2xl shadow-blue-500/20' : ''
          }`}
        >
          <div className="text-center mb-7 relative z-10">
            <h2 className="text-2xl font-bold text-white mb-2">Masuk ke Akun Baruga</h2>
            <p className="text-slate-400 text-sm mb-3">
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

          <form onSubmit={handleLoginPublic} className="space-y-5 relative z-10">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">Email Terdaftar</label>
              <input
                ref={emailInputRef}
                type="email"
                required
                autoComplete="email"
                className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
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
                <Link href="/forgot-password" className="text-sm text-blue-400 hover:text-blue-300 transition-colors">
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

            <div className="text-center mt-6 text-sm text-slate-400 border-t border-slate-800 pt-5 space-y-2.5">
              <div>
                Belum memiliki akun pemohon?{' '}
                <Link href="/register-public" className="text-blue-400 hover:text-blue-300 font-medium">
                  Daftar Akun (Kampus / Eksternal) →
                </Link>
              </div>
              <div className="text-xs text-slate-500">
                Kasubdit, Pengelola, IT Admin, atau Auditor?{' '}
                <Link href={buildPortalHref('/staff/login')} className="text-slate-300 hover:text-white underline underline-offset-2 transition-colors">
                  Masuk lewat Portal Staf →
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
                  <button
                    type="button"
                    onClick={focusRegisteredEmailForm}
                    className="w-full premium-gradient text-white font-semibold py-3 rounded-xl transition-all"
                  >
                    Masuk dengan Email Terdaftar →
                  </button>
                  <Link
                    href={buildPortalHref('/staff/login')}
                    className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium py-3 rounded-xl transition-all"
                  >
                    Portal Khusus Pengelola & Staf
                  </Link>
                  <button
                    type="button"
                    onClick={() => setShowSSOModal(false)}
                    className="w-full bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-400 font-medium py-2.5 rounded-xl transition-all text-sm"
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
