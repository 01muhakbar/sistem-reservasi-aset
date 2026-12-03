'use client';
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getQueryParam, setQueryParams } from '@/utils/urlState';
import { useAuth } from '@/contexts/AuthContext';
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

export default function RegisterPublicPage() {
  const { login } = useAuth();
  const router = useRouter();

  const [selectedRole, setSelectedRole] = useState<ApplicantRoleKey>(() => {
    const q = getQueryParam('role');
    return q && VALID_ROLES.includes(q as ApplicantRoleKey)
      ? (q as ApplicantRoleKey)
      : 'umum_komersial';
  });

  const [formData, setFormData] = useState({
    name: '',
    department_or_faculty: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [registeredUser, setRegisteredUser] = useState<any | null>(null);

  const activeConfig = getApplicantRoleConfig(selectedRole);

  const handleSelectRole = (role: ApplicantRoleKey) => {
    setSelectedRole(role);
    setQueryParams({ role });
    setError('');
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    if (!formData.name.trim() || !formData.department_or_faculty.trim()) {
      setError('Nama penanggung jawab dan asal instansi/unit/organisasi wajib diisi.');
      setLoading(false);
      return;
    }

    if (formData.password.length < 8) {
      setError('Kata sandi minimal 8 karakter.');
      setLoading(false);
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      setLoading(false);
      return;
    }

    if (!file) {
      setError(`Mohon unggah dokumen identitas (${activeConfig.docLabel}).`);
      setLoading(false);
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError('Ukuran dokumen identitas maksimal 5 MB.');
      setLoading(false);
      return;
    }

    try {
      const registrationPayload = new FormData();
      registrationPayload.append('role', selectedRole);
      registrationPayload.append('name', formData.name.trim());
      registrationPayload.append('department_or_faculty', formData.department_or_faculty.trim());
      registrationPayload.append('email', formData.email.trim().toLowerCase());
      registrationPayload.append('password', formData.password);
      registrationPayload.append('file', file);

      const res = await fetch(apiUrl('/api/auth/register-public'), {
        method: 'POST',
        body: registrationPayload,
        credentials: 'include',
      });

      const data = await res.json();
      if (res.ok) {
        if (data.data) {
          login(data.data);
          setRegisteredUser(data.data);
        } else {
          setRegisteredUser({ role: selectedRole });
        }
      } else {
        setError(data.error || 'Registrasi gagal.');
      }
    } catch (err: any) {
      setError(err.message || 'Terjadi kesalahan jaringan.');
    }
    setLoading(false);
  };

  if (registeredUser) {
    return (
      <div className="flex-grow flex items-center justify-center p-4 min-h-[calc(100vh-80px)]">
        <div className="glass-card max-w-md w-full rounded-3xl p-8 text-center relative overflow-hidden">
          <div className="w-20 h-20 bg-green-500/20 rounded-full flex items-center justify-center mx-auto mb-6">
            <svg className="w-10 h-10 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/30 mb-3">
            {activeConfig.label}
          </span>
          <h2 className="text-2xl font-bold text-white mb-3">Pendaftaran Berhasil</h2>
          <p className="text-slate-400 text-sm mb-6 leading-relaxed">
            Akun Anda berstatus <strong>Menunggu Verifikasi Kasubdit (PENDING)</strong>. Anda sudah masuk dan dapat memantau status verifikasi dokumen identitas langsung dari Ruang Kerja Saya.
          </p>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => router.push('/user/dashboard')}
              className="w-full premium-gradient px-4 py-3.5 rounded-xl font-bold text-white shadow-lg shadow-blue-500/25"
            >
              Buka Ruang Kerja Saya →
            </button>
            <button
              type="button"
              onClick={() => router.push('/login')}
              className="w-full bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors"
            >
              Ke Halaman Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-grow flex items-center justify-center p-4 py-10 min-h-[calc(100vh-80px)]">
      <div className="glass-card max-w-2xl w-full rounded-3xl p-6 sm:p-8 relative overflow-hidden">
        <div className="absolute top-0 right-0 -mr-8 -mt-8 w-36 h-36 bg-blue-500/20 blur-3xl rounded-full pointer-events-none"></div>

        <div className="text-center mb-7 relative z-10">
          <h2 className="text-2xl sm:text-3xl font-bold text-white mb-2">
            Pendaftaran Akun Pemohon Baruga
          </h2>
          <p className="text-slate-400 text-sm">
            Pilih kategori pemohon sesuai status Anda agar formulir &amp; syarat verifikasi menyesuaikan otomatis.
          </p>
        </div>

        {/* 4-Role Selector */}
        <div className="mb-6 relative z-10">
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
            1. Pilih Kategori Pemohon
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {APPLICANT_ROLES.map((roleOpt) => {
              const active = selectedRole === roleOpt.key;
              return (
                <button
                  key={roleOpt.key}
                  type="button"
                  onClick={() => handleSelectRole(roleOpt.key)}
                  className={`p-3.5 rounded-2xl border text-left transition-all ${
                    active
                      ? 'bg-blue-600/20 border-blue-500 text-white shadow-lg shadow-blue-500/10'
                      : 'bg-slate-900/50 border-slate-700/80 text-slate-300 hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold">{roleOpt.label}</span>
                    {active && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500 text-white">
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

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm p-3 rounded-xl mb-6 relative z-10 text-center">
            {error}
          </div>
        )}

        <form onSubmit={handleRegister} className="space-y-4 relative z-10">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">
                {activeConfig.nameLabel}
              </label>
              <input
                type="text"
                required
                placeholder={activeConfig.namePlaceholder}
                className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">
                {activeConfig.deptLabel}
              </label>
              <input
                type="text"
                required
                placeholder={activeConfig.deptPlaceholder}
                className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
                value={formData.department_or_faculty}
                onChange={(e) =>
                  setFormData({ ...formData, department_or_faculty: e.target.value })
                }
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">
              Email Akses Login
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              placeholder={activeConfig.emailPlaceholder}
              className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            />
            <p className="text-xs text-slate-400 mt-1">{activeConfig.emailHint}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">
                Kata Sandi (Min. 8 karakter)
              </label>
              <PasswordField
                value={formData.password}
                onChange={(val) => setFormData({ ...formData, password: val })}
                placeholder="Minimal 8 karakter"
                autoComplete="new-password"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">
                Ulangi Kata Sandi
              </label>
              <PasswordField
                value={formData.confirmPassword}
                onChange={(val) => setFormData({ ...formData, confirmPassword: val })}
                placeholder="Ketik ulang kata sandi"
                autoComplete="new-password"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">
              {activeConfig.docLabel}
            </label>
            <div className="relative border-2 border-dashed border-slate-700 rounded-xl p-5 text-center hover:bg-slate-800/30 transition-colors">
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                required
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                onChange={(e) => setFile(e.target.files ? e.target.files[0] : null)}
              />
              <div className="flex flex-col items-center justify-center">
                <svg className="w-8 h-8 text-slate-400 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                </svg>
                <span className="text-sm font-medium text-slate-300">
                  {file ? `${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)` : 'Seret file atau klik untuk memilih'}
                </span>
                <span className="text-xs text-slate-500 mt-1">{activeConfig.docHint}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-slate-900/70 border border-slate-700/70 px-4 py-3 text-xs text-slate-300 leading-relaxed">
            ℹ️ <strong>Info Ketentuan ({activeConfig.shortLabel}):</strong> {activeConfig.bookingNote}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full premium-gradient px-4 py-3.5 rounded-xl font-bold text-white shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 transition-all disabled:opacity-50 flex items-center justify-center"
          >
            {loading ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
            ) : (
              `Kirim Pendaftaran (${activeConfig.shortLabel})`
            )}
          </button>

          <div className="text-center mt-4">
            <Link href="/login" className="text-sm text-slate-400 hover:text-white transition-colors">
              Sudah punya akun? Kembali ke halaman Login
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
