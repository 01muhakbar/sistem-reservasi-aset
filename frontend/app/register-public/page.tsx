'use client';
import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getDefaultDashboardForRole, getQueryParam, setQueryParams } from '@/utils/urlState';
import { formatCountdown, useLoginFeedback } from '@/utils/authUi';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import PasswordField from '@/components/PasswordField';
import {
  APPLICANT_ROLES,
  ApplicantRoleKey,
  getApplicantRoleConfig,
} from '@/utils/applicantRoles';

const VALID_ROLES: ApplicantRoleKey[] = [
  'mahasiswa',
  'fakultas',
  'internal_institusi',
  'umum_komersial',
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ALLOWED_EXT_REGEX = /\.(pdf|jpg|jpeg|png)$/i;
const ALLOWED_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']);
const MAX_KYC_BYTES = 5 * 1024 * 1024;

interface RegisteredAccountSummary {
  name: string;
  email: string;
  role: string;
  department_or_faculty?: string | null;
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function RegisterPublicPage() {
  const { user, isAuthenticated, login, logout } = useAuth();
  const { settings } = useBranding();
  const router = useRouter();

  const [selectedRole, setSelectedRole] = useState<ApplicantRoleKey>('umum_komersial');
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);
  const [roleChangedWithFile, setRoleChangedWithFile] = useState(false);

  const [formData, setFormData] = useState({
    name: '',
    department_or_faculty: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [file, setFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState('');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [loading, setLoading] = useState(false);
  const [registeredUser, setRegisteredUser] = useState<RegisteredAccountSummary | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const errorBoxRef = useRef<HTMLDivElement>(null);

  const { authError, lockoutSeconds, isLockedOut, clearFeedback, applyResponseError, setSimpleError } =
    useLoginFeedback('register-public');

  useEffect(() => {
    const q = getQueryParam('role');
    if (q && VALID_ROLES.includes(q as ApplicantRoleKey)) {
      const id = requestAnimationFrame(() => setSelectedRole(q as ApplicantRoleKey));
      return () => cancelAnimationFrame(id);
    }
  }, []);

  // Generate and clean up image preview object URL safely
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) {
      const id = requestAnimationFrame(() => setFilePreviewUrl(null));
      return () => cancelAnimationFrame(id);
    }
    const url = URL.createObjectURL(file);
    const id = requestAnimationFrame(() => setFilePreviewUrl(url));
    return () => {
      cancelAnimationFrame(id);
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const activeConfig = getApplicantRoleConfig(selectedRole);

  const handleSelectRole = (role: ApplicantRoleKey) => {
    if (role !== selectedRole && file) {
      setRoleChangedWithFile(true);
    }
    setSelectedRole(role);
    setQueryParams({ role });
    clearFeedback();
  };

  const applySelectedFile = (candidate: File | null) => {
    if (!candidate) return;
    setFileError('');
    clearFeedback();

    const validExt = ALLOWED_EXT_REGEX.test(candidate.name);
    const validMime = !candidate.type || ALLOWED_MIMES.has(candidate.type.toLowerCase());
    if (!validExt || !validMime) {
      setFileError('Format file tidak didukung. Gunakan file PDF, JPG, JPEG, atau PNG.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (candidate.size > MAX_KYC_BYTES) {
      setFileError('Ukuran dokumen identitas maksimal 5 MB. Kompres file lalu coba unggah ulang.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setFile(candidate);
    setRoleChangedWithFile(false);
  };

  const handleClearFile = () => {
    setFile(null);
    setFileError('');
    setRoleChangedWithFile(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    if (loading || isLockedOut) return;
    const dropped = e.dataTransfer.files?.[0] || null;
    applySelectedFile(dropped);
  };

  const scrollErrorIntoView = () => {
    requestAnimationFrame(() => {
      errorBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || isLockedOut) return;
    clearFeedback();
    setFileError('');

    const cleanName = formData.name.trim();
    const cleanDept = formData.department_or_faculty.trim();
    const cleanEmail = formData.email.trim().toLowerCase();

    if (!cleanName || !cleanDept) {
      setSimpleError('Nama penanggung jawab dan asal instansi/unit/organisasi wajib diisi.');
      scrollErrorIntoView();
      return;
    }

    if (!EMAIL_REGEX.test(cleanEmail)) {
      setSimpleError('Format alamat email tidak valid. Pastikan email ditulis dengan benar.');
      scrollErrorIntoView();
      return;
    }

    if (formData.password.length < 8) {
      setSimpleError('Kata sandi minimal 8 karakter.');
      scrollErrorIntoView();
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      setSimpleError('Konfirmasi kata sandi tidak cocok.');
      scrollErrorIntoView();
      return;
    }

    if (!file) {
      const msg = `Mohon unggah dokumen identitas (${activeConfig.docLabel}).`;
      setFileError(msg);
      setSimpleError(msg);
      scrollErrorIntoView();
      return;
    }

    if (file.size > MAX_KYC_BYTES) {
      setFileError('Ukuran dokumen identitas maksimal 5 MB.');
      setSimpleError('Ukuran dokumen identitas maksimal 5 MB.');
      scrollErrorIntoView();
      return;
    }

    setLoading(true);
    try {
      const registrationPayload = new FormData();
      registrationPayload.append('role', selectedRole);
      registrationPayload.append('name', cleanName);
      registrationPayload.append('department_or_faculty', cleanDept);
      registrationPayload.append('email', cleanEmail);
      registrationPayload.append('password', formData.password);
      registrationPayload.append('file', file);

      const res = await fetch(apiUrl('/api/auth/register-public'), {
        method: 'POST',
        body: registrationPayload,
        credentials: 'include',
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const createdSummary: RegisteredAccountSummary = data.data
          ? {
              name: data.data.name || cleanName,
              email: data.data.email || cleanEmail,
              role: data.data.role || selectedRole,
              department_or_faculty: data.data.department_or_faculty || cleanDept,
            }
          : {
              name: cleanName,
              email: cleanEmail,
              role: selectedRole,
              department_or_faculty: cleanDept,
            };

        if (data.data) {
          login(data.data);
        }
        setRegisteredUser(createdSummary);
      } else {
        applyResponseError(
          res.status,
          data,
          res.status >= 500
            ? 'Server sedang mengalami gangguan sementara. Silakan coba lagi beberapa saat.'
            : 'Registrasi gagal.'
        );
        scrollErrorIntoView();
      }
    } catch {
      setSimpleError('Terjadi kesalahan jaringan. Periksa koneksi internet Anda lalu coba lagi.');
      scrollErrorIntoView();
    }
    setLoading(false);
  };

  // Already logged in guard (do not overwrite active session accidentally)
  if (isAuthenticated && user && !registeredUser) {
    const dashboardHref = getDefaultDashboardForRole(user.role);
    return (
      <div className="flex-grow flex items-center justify-center p-4 min-h-[calc(100vh-136px)]">
        <div className="glass-card max-w-md w-full rounded-3xl p-7 sm:p-8 text-center border border-slate-700/60 shadow-2xl">
          <div className="w-14 h-14 bg-blue-500/15 border border-blue-500/30 rounded-2xl flex items-center justify-center mx-auto mb-4 text-blue-400">
            <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.121 17.804A13.937 13.937 0 0112 16c2.5 0 4.847.655 6.879 1.804M15 10a3 3 0 11-6 0 3 3 0 016 0zm6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-white mb-2">Anda Sudah Masuk</h2>
          <p className="text-slate-400 text-sm mb-5 leading-relaxed">
            Anda saat ini masuk sebagai <strong className="text-white">{user.name}</strong> ({user.email}).
            Keluar terlebih dahulu jika ingin mendaftarkan akun pemohon baru.
          </p>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => router.replace(dashboardHref)}
              className="w-full premium-gradient px-4 py-3 rounded-xl font-bold text-white shadow-lg shadow-blue-500/25 cursor-pointer"
            >
              Buka Dashboard / Ruang Kerja →
            </button>
            <Link
              href="/"
              className="block w-full bg-slate-800 hover:bg-slate-700 text-slate-200 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors"
            >
              Lihat Kalender Ketersediaan
            </Link>
            <button
              type="button"
              onClick={logout}
              className="w-full bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/25 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer"
            >
              Keluar &amp; Daftar Akun Baru
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (registeredUser) {
    return (
      <div className="flex-grow flex items-center justify-center p-4 min-h-[calc(100vh-136px)]">
        <div className="glass-card max-w-md w-full rounded-3xl p-7 sm:p-8 text-center relative overflow-hidden border border-slate-700/60 shadow-2xl">
          <div className="w-16 h-16 bg-green-500/20 rounded-full flex items-center justify-center mx-auto mb-5 border border-green-500/30">
            <svg className="w-8 h-8 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/30 mb-3">
            {activeConfig.label}
          </span>
          <h2 className="text-2xl font-bold text-white mb-2">Pendaftaran Berhasil</h2>
          <p className="text-slate-400 text-sm mb-5 leading-relaxed">
            Dokumen identitas Anda telah tersimpan aman di sistem dan berstatus{' '}
            <strong className="text-amber-300">Menunggu Verifikasi Kasubdit (PENDING)</strong>.
          </p>

          <div className="rounded-2xl bg-slate-900/70 border border-slate-700/70 p-4 mb-6 text-left text-xs space-y-1.5 text-slate-300">
            <div>
              <span className="text-slate-500">Nama:</span> <strong className="text-white">{registeredUser.name}</strong>
            </div>
            {registeredUser.department_or_faculty && (
              <div>
                <span className="text-slate-500">Instansi / Unit:</span> {registeredUser.department_or_faculty}
              </div>
            )}
            <div>
              <span className="text-slate-500">Email:</span> <span className="font-mono text-blue-300">{registeredUser.email}</span>
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => router.replace('/user/dashboard')}
              className="w-full premium-gradient px-4 py-3.5 rounded-xl font-bold text-white shadow-lg shadow-blue-500/25 cursor-pointer"
            >
              Buka Ruang Kerja Saya →
            </button>
            <button
              type="button"
              onClick={() => router.replace('/')}
              className="w-full bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer"
            >
              Lihat Kalender Ketersediaan
            </button>
          </div>
        </div>
      </div>
    );
  }

  const brandName = [settings.brand_primary, settings.brand_secondary]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(' ');
  const showBrandLogo = Boolean(settings.brand_logo && failedLogoSrc !== settings.brand_logo);

  const isPasswordLengthOk = formData.password.length >= 8;
  const hasConfirmInput = formData.confirmPassword.length > 0;
  const isConfirmMatch = hasConfirmInput && formData.password === formData.confirmPassword;

  return (
    <div className="flex-grow flex items-center justify-center p-4 py-8 sm:py-10 min-h-[calc(100vh-136px)]">
      <div className="glass-card max-w-2xl w-full rounded-3xl p-5 sm:p-8 relative overflow-hidden border border-slate-700/60 shadow-2xl">
        <div className="absolute top-0 right-0 -mr-8 -mt-8 w-36 h-36 bg-blue-500/20 blur-3xl rounded-full pointer-events-none" />

        <div className="text-center mb-6 relative z-10">
          {showBrandLogo && settings.brand_logo && (
            <div className="w-12 h-12 bg-slate-800/90 border border-slate-700 rounded-2xl flex items-center justify-center mx-auto mb-3 p-1.5 shadow-lg shadow-blue-500/10">
              <img
                src={apiUrl(settings.brand_logo)}
                alt={`${brandName || 'Baruga'} Logo`}
                onError={() => setFailedLogoSrc(settings.brand_logo || null)}
                className="w-full h-full object-contain"
              />
            </div>
          )}
          <h2 className="text-2xl sm:text-3xl font-bold text-white mb-2">
            Pendaftaran Akun Pemohon {brandName || 'Baruga'}
          </h2>
          <p className="text-slate-400 text-xs sm:text-sm">
            Pilih kategori pemohon sesuai status Anda agar formulir &amp; syarat verifikasi menyesuaikan otomatis.
          </p>
        </div>

        <form onSubmit={handleRegister} noValidate className="space-y-6 relative z-10">
          {/* Step 1: 4-Role Selector */}
          <div>
            <p className="block text-xs font-semibold uppercase tracking-wider text-blue-300 mb-2.5">
              1. Pilih Kategori Pemohon
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {APPLICANT_ROLES.map((roleOpt) => {
                const active = selectedRole === roleOpt.key;
                return (
                  <button
                    key={roleOpt.key}
                    type="button"
                    disabled={loading}
                    aria-pressed={active}
                    onClick={() => handleSelectRole(roleOpt.key)}
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer disabled:opacity-60 ${
                      active
                        ? 'bg-blue-600/20 border-blue-500 text-white shadow-lg shadow-blue-500/10'
                        : 'bg-slate-900/50 border-slate-700/80 text-slate-300 hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold">{roleOpt.label}</span>
                      {active && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500 text-white shrink-0">
                          Dipilih
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-1 leading-snug">{roleOpt.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Identity & Account Data */}
          <div className="space-y-4 pt-2 border-t border-slate-800/80">
            <p className="block text-xs font-semibold uppercase tracking-wider text-blue-300">
              2. Data Penanggung Jawab &amp; Akun
            </p>

            {/* items-end keeps both inputs aligned horizontally even when one label wraps to 2 lines */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div className="flex flex-col">
                <label htmlFor="reg-name" className="block text-sm font-medium text-slate-300 mb-1.5 leading-snug">
                  {activeConfig.nameLabel} *
                </label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  maxLength={120}
                  disabled={loading || isLockedOut}
                  placeholder={activeConfig.namePlaceholder}
                  className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-2.5 sm:py-3 text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500 disabled:opacity-60"
                  value={formData.name}
                  onChange={(e) => {
                    setFormData({ ...formData, name: e.target.value });
                    clearFeedback();
                  }}
                />
              </div>

              <div className="flex flex-col">
                <label htmlFor="reg-dept" className="block text-sm font-medium text-slate-300 mb-1.5 leading-snug">
                  {activeConfig.deptLabel} *
                </label>
                <input
                  id="reg-dept"
                  type="text"
                  required
                  maxLength={160}
                  disabled={loading || isLockedOut}
                  placeholder={activeConfig.deptPlaceholder}
                  className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-2.5 sm:py-3 text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500 disabled:opacity-60"
                  value={formData.department_or_faculty}
                  onChange={(e) => {
                    setFormData({ ...formData, department_or_faculty: e.target.value });
                    clearFeedback();
                  }}
                />
              </div>
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-sm font-medium text-slate-300 mb-1.5">
                Email Akses Login *
              </label>
              <input
                id="reg-email"
                type="email"
                required
                maxLength={190}
                disabled={loading || isLockedOut}
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={activeConfig.emailPlaceholder}
                className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-2.5 sm:py-3 text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500 disabled:opacity-60"
                value={formData.email}
                onChange={(e) => {
                  setFormData({ ...formData, email: e.target.value });
                  clearFeedback();
                }}
              />
              <p className="text-xs text-slate-400 mt-1">{activeConfig.emailHint}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
              <div>
                <label htmlFor="reg-password" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Kata Sandi (Min. 8 karakter) *
                </label>
                <PasswordField
                  id="reg-password"
                  value={formData.password}
                  onChange={(val) => {
                    setFormData({ ...formData, password: val });
                    clearFeedback();
                  }}
                  disabled={loading || isLockedOut}
                  placeholder="Minimal 8 karakter"
                  autoComplete="new-password"
                />
                {formData.password.length > 0 && (
                  <p className={`text-xs mt-1 ${isPasswordLengthOk ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {isPasswordLengthOk
                      ? '✓ Panjang kata sandi memenuhi syarat'
                      : `Tambahkan ${8 - formData.password.length} karakter lagi`}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="reg-confirm-password" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Ulangi Kata Sandi *
                </label>
                <PasswordField
                  id="reg-confirm-password"
                  value={formData.confirmPassword}
                  onChange={(val) => {
                    setFormData({ ...formData, confirmPassword: val });
                    clearFeedback();
                  }}
                  disabled={loading || isLockedOut}
                  placeholder="Ketik ulang kata sandi"
                  autoComplete="new-password"
                />
                {hasConfirmInput && (
                  <p className={`text-xs mt-1 ${isConfirmMatch ? 'text-emerald-400' : 'text-red-400'}`}>
                    {isConfirmMatch ? '✓ Konfirmasi kata sandi cocok' : 'Konfirmasi kata sandi belum cocok'}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Step 3: KYC Document Upload */}
          <div className="space-y-3 pt-2 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="block text-xs font-semibold uppercase tracking-wider text-blue-300">
                3. Dokumen Verifikasi Identitas (KYC)
              </p>
              <span className="text-[11px] text-slate-400">PDF / JPG / PNG · Maks. 5 MB</span>
            </div>

            <label htmlFor="reg-kyc-file" className="block text-sm font-medium text-slate-300">
              {activeConfig.docLabel} *
            </label>

            {roleChangedWithFile && file && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                Kategori pemohon berubah ke <strong>{activeConfig.label}</strong>. Pastikan file yang dipilih sudah sesuai dengan syarat dokumen kategori ini.
              </div>
            )}

            <input
              ref={fileInputRef}
              id="reg-kyc-file"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              disabled={loading || isLockedOut}
              className="sr-only"
              onChange={(e) => {
                const selected = e.target.files?.[0] || null;
                if (selected) applySelectedFile(selected);
              }}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!loading && !isLockedOut) setIsDraggingFile(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
              }}
              onDrop={handleDropFile}
              onClick={() => {
                if (!file && !loading && !isLockedOut) {
                  fileInputRef.current?.click();
                }
              }}
              className={`border-2 border-dashed rounded-2xl p-5 transition-all ${
                isDraggingFile
                  ? 'border-blue-400 bg-blue-500/10'
                  : fileError
                    ? 'border-red-500/60 bg-red-500/5'
                    : file
                      ? 'border-emerald-500/50 bg-slate-900/60'
                      : 'border-slate-700 hover:border-blue-500/60 hover:bg-slate-800/30 cursor-pointer'
              }`}
            >
              {file ? (
                <div className="flex flex-col sm:flex-row items-center gap-4">
                  {filePreviewUrl ? (
                    <img
                      src={filePreviewUrl}
                      alt="Pratinjau dokumen identitas"
                      className="w-24 h-20 object-cover rounded-xl border border-slate-700 bg-slate-950 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 flex flex-col items-center justify-center shrink-0 font-bold text-xs">
                      <svg className="w-6 h-6 mb-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                      </svg>
                      PDF
                    </div>
                  )}
                  <div className="flex-1 min-w-0 text-center sm:text-left">
                    <p className="text-sm font-semibold text-white truncate">{file.name}</p>
                    <p className="text-xs text-emerald-300 mt-0.5">
                      Siap diunggah · {formatFileSize(file.size)}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Pastikan tulisan/foto pada dokumen terlihat jelas agar verifikasi Kasubdit lebih cepat.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={loading || isLockedOut}
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-white transition-colors cursor-pointer"
                    >
                      Ganti
                    </button>
                    <button
                      type="button"
                      disabled={loading || isLockedOut}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleClearFile();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-xs font-medium text-red-300 transition-colors cursor-pointer"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center">
                  <svg className="w-8 h-8 text-slate-400 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                  </svg>
                  <span className="text-sm font-medium text-slate-200">
                    {isDraggingFile ? 'Lepaskan file di sini...' : 'Seret file ke sini atau klik untuk memilih'}
                  </span>
                  <span className="text-xs text-slate-500 mt-1">{activeConfig.docHint}</span>
                </div>
              )}
            </div>

            {fileError && <p className="text-xs text-red-400">{fileError}</p>}
          </div>

          <div className="rounded-xl bg-slate-900/70 border border-slate-700/70 px-4 py-3 text-xs text-slate-300 leading-relaxed">
            ℹ️ <strong>Info Ketentuan ({activeConfig.shortLabel}):</strong> {activeConfig.bookingNote}
          </div>

          {/* Error alert positioned directly above submit so users always see it without scrolling */}
          {authError && (
            <div
              ref={errorBoxRef}
              role="alert"
              className="bg-red-500/10 border border-red-500/30 text-red-300 text-xs sm:text-sm p-3.5 rounded-xl text-center space-y-1"
            >
              <p>
                {authError.statusCode === 429 && lockoutSeconds > 0
                  ? `Terlalu banyak percobaan pendaftaran. Silakan tunggu ${formatCountdown(lockoutSeconds)} sebelum mencoba lagi.`
                  : authError.message}
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={loading || isLockedOut}
            className="w-full premium-gradient px-4 py-3.5 rounded-xl font-bold text-white shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
          >
            {loading ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : isLockedOut ? (
              `Terkunci Sementara (${formatCountdown(lockoutSeconds)})`
            ) : (
              `Kirim Pendaftaran (${activeConfig.shortLabel})`
            )}
          </button>

          <div className="text-center pt-1">
            <Link href="/login" className="text-xs sm:text-sm text-slate-400 hover:text-white transition-colors">
              Sudah punya akun? <span className="text-blue-400 hover:text-blue-300 font-medium">Masuk di sini →</span>
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
