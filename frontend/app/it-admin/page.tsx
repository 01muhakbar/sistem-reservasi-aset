'use client';
import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { apiUrl } from '@/utils/api';

const ROLE_OPTIONS = [
  'mahasiswa',
  'fakultas',
  'internal_institusi',
  'umum_komersial',
  'pengelola',
  'kasubdit',
  'it_admin',
  'auditor',
];

const STAFF_CREATE_ROLES = ['kasubdit', 'pengelola', 'it_admin', 'auditor'];

export default function ItAdminPage() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();

  const [tab, setTab] = useState<'settings' | 'users' | 'audit'>('settings');
  const [settingsTab, setSettingsTab] = useState<'sop' | 'branding' | 'tata_naskah' | 'smtp'>('sop');
  const [toast, setToast] = useState<{ show: boolean; message: string; type: 'success' | 'error' }>({
    show: false,
    message: '',
    type: 'success',
  });

  // Settings states
  const [sopText, setSopText] = useState('');
  const [savingSop, setSavingSop] = useState(false);
  const [brandingPrimary, setBrandingPrimary] = useState('Baruga');
  const [brandingSecondary, setBrandingSecondary] = useState('Reserve');
  const [brandingLogo, setBrandingLogo] = useState<File | null>(null);
  const [brandingPreviewLogo, setBrandingPreviewLogo] = useState<string | null>(null);
  const [savingBranding, setSavingBranding] = useState(false);
  const [kodeKlasifikasi, setKodeKlasifikasi] = useState('UN.4.1.6.3/BRG.TA.03.06');
  const [savingKlasifikasi, setSavingKlasifikasi] = useState(false);
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [testingSmtp, setTestingSmtp] = useState(false);

  // User management states
  const [usersList, setUsersList] = useState<any[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [newStaff, setNewStaff] = useState({
    name: '',
    email: '',
    password: '',
    role: 'pengelola',
    department_or_faculty: '',
  });
  const [creatingStaff, setCreatingStaff] = useState(false);

  // Audit log states
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast((prev) => ({ ...prev, show: false })), 3500);
  };

  useEffect(() => {
    if (!isAuthenticated) {
      router.push('/staff/login');
      return;
    }
    if (user?.role !== 'it_admin') {
      router.push(
        user?.role === 'kasubdit'
          ? '/admin'
          : user?.role === 'pengelola'
            ? '/pengelola/dashboard'
            : user?.role === 'auditor'
              ? '/executive'
              : '/user/dashboard'
      );
    }
  }, [isAuthenticated, user, router]);

  const fetchSettingsData = async () => {
    try {
      const [sopRes, brandRes, kodeRes] = await Promise.all([
        fetch(apiUrl('/api/settings/sop_text')),
        fetch(apiUrl('/api/settings')),
        fetch(apiUrl('/api/settings/kode_klasifikasi_surat')),
      ]);
      const sopJson = await sopRes.json();
      if (sopJson.data?.value) setSopText(sopJson.data.value);

      const brandJson = await brandRes.json();
      if (brandJson.data) {
        setBrandingPrimary(brandJson.data.brand_primary || 'Baruga');
        setBrandingSecondary(brandJson.data.brand_secondary || 'Reserve');
        setBrandingPreviewLogo(brandJson.data.brand_logo ? apiUrl(brandJson.data.brand_logo) : null);
      }

      const kodeJson = await kodeRes.json();
      if (kodeJson.data?.value) setKodeKlasifikasi(kodeJson.data.value);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchUsers = async () => {
    setLoadingUsers(true);
    try {
      const res = await fetch(apiUrl('/api/it-admin/users'), { credentials: 'include' });
      const data = await res.json();
      if (res.ok) setUsersList(data.data || []);
    } catch (err) {
      console.error(err);
    }
    setLoadingUsers(false);
  };

  const fetchAuditLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await fetch(apiUrl('/api/reports/audit-logs?limit=100'), { credentials: 'include' });
      const data = await res.json();
      if (res.ok) setAuditLogs(data.data || []);
    } catch (err) {
      console.error(err);
    }
    setLoadingLogs(false);
  };

  useEffect(() => {
    if (!isAuthenticated || user?.role !== 'it_admin') return;
    if (tab === 'settings') fetchSettingsData();
    if (tab === 'users') fetchUsers();
    if (tab === 'audit') fetchAuditLogs();
  }, [tab, isAuthenticated, user]);

  const handleSaveSop = async () => {
    setSavingSop(true);
    try {
      const res = await fetch(apiUrl('/api/settings/sop_text'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: sopText }),
        credentials: 'include',
      });
      if (res.ok) showToast('SOP berhasil diperbarui.');
      else showToast('Gagal memperbarui SOP.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingSop(false);
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBranding(true);
    try {
      const formData = new FormData();
      formData.append('brand_primary', brandingPrimary);
      formData.append('brand_secondary', brandingSecondary);
      if (brandingLogo) formData.append('file', brandingLogo);

      const res = await fetch(apiUrl('/api/settings/branding'), {
        method: 'PUT',
        credentials: 'include',
        body: formData,
      });
      if (res.ok) showToast('Jenama berhasil diperbarui!');
      else showToast('Gagal memperbarui identitas jenama.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingBranding(false);
  };

  const handleSaveKlasifikasi = async () => {
    setSavingKlasifikasi(true);
    try {
      const res = await fetch(apiUrl('/api/settings/kode_klasifikasi_surat'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: kodeKlasifikasi }),
        credentials: 'include',
      });
      if (res.ok) showToast('Kode klasifikasi berhasil disimpan.');
      else showToast('Gagal menyimpan kode klasifikasi.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingKlasifikasi(false);
  };

  const handleTestSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingSmtp(true);
    try {
      const res = await fetch(apiUrl('/api/it-admin/test-smtp'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ to_email: smtpTestEmail }),
      });
      const data = await res.json();
      if (res.ok) showToast(data.message || 'Email uji SMTP berhasil dikirim.');
      else showToast(data.error || 'Gagal mengirim email uji SMTP.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setTestingSmtp(false);
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingStaff(true);
    try {
      const res = await fetch(apiUrl('/api/it-admin/users/staff'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(newStaff),
      });
      const data = await res.json();
      if (res.ok) {
        showToast('Akun staf berhasil dibuat.');
        setNewStaff({ name: '', email: '', password: '', role: 'pengelola', department_or_faculty: '' });
        fetchUsers();
      } else {
        showToast(data.error || 'Gagal membuat akun staf.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setCreatingStaff(false);
  };

  const handleUpdateUser = async (targetId: string, patch: { role?: string; is_active?: boolean }) => {
    try {
      const res = await fetch(apiUrl(`/api/it-admin/users/${targetId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok) {
        showToast('Akses pengguna diperbarui.');
        fetchUsers();
      } else {
        showToast(data.error || 'Gagal memperbarui akses.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
  };

  if (!isAuthenticated || user?.role !== 'it_admin') {
    return null;
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      {toast.show && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-5 py-3 rounded-xl shadow-2xl border text-sm font-medium ${
            toast.type === 'success'
              ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-300'
              : 'bg-red-950/90 border-red-500/40 text-red-300'
          }`}
        >
          {toast.message}
        </div>
      )}

      <div className="mb-8">
        <h1 className="text-3xl font-bold text-white mb-2">Portal IT Admin</h1>
        <p className="text-slate-400">Konfigurasi sistem, manajemen akses staf & pengguna, serta pemantauan audit log.</p>
      </div>

      <div className="flex flex-wrap gap-3 mb-6">
        <button
          onClick={() => setTab('settings')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${
            tab === 'settings' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
          }`}
        >
          Pengaturan Sistem
        </button>
        <button
          onClick={() => setTab('users')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${
            tab === 'users' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
          }`}
        >
          Manajemen Pengguna & Staf
        </button>
        <button
          onClick={() => setTab('audit')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${
            tab === 'audit' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
          }`}
        >
          Audit Log Tata Kelola
        </button>
      </div>

      {tab === 'settings' && (
        <div className="glass-card rounded-2xl p-6">
          <div className="flex gap-4 mb-6 border-b border-slate-700 pb-2">
            <button
              onClick={() => setSettingsTab('sop')}
              className={`pb-2 font-bold ${settingsTab === 'sop' ? 'text-blue-400 border-b-2 border-blue-400' : 'text-slate-400 hover:text-white'}`}
            >
              Pengaturan SOP
            </button>
            <button
              onClick={() => setSettingsTab('branding')}
              className={`pb-2 font-bold ${settingsTab === 'branding' ? 'text-blue-400 border-b-2 border-blue-400' : 'text-slate-400 hover:text-white'}`}
            >
              Identitas Jenama (Branding)
            </button>
            <button
              onClick={() => setSettingsTab('tata_naskah')}
              className={`pb-2 font-bold ${settingsTab === 'tata_naskah' ? 'text-blue-400 border-b-2 border-blue-400' : 'text-slate-400 hover:text-white'}`}
            >
              Tata Naskah Dinas
            </button>
            <button
              onClick={() => setSettingsTab('smtp')}
              className={`pb-2 font-bold ${settingsTab === 'smtp' ? 'text-blue-400 border-b-2 border-blue-400' : 'text-slate-400 hover:text-white'}`}
            >
              Uji SMTP Email
            </button>
          </div>

          {settingsTab === 'sop' && (
            <div>
              <textarea
                value={sopText}
                onChange={(e) => setSopText(e.target.value)}
                className="w-full h-80 bg-slate-900 border border-slate-700 rounded-xl p-4 text-slate-200 focus:ring-2 focus:ring-blue-500 mb-4"
                placeholder="Ketik SOP di sini (Markdown didukung)..."
              />
              <div className="flex justify-end">
                <button
                  onClick={handleSaveSop}
                  disabled={savingSop}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                >
                  {savingSop ? 'Menyimpan...' : 'Simpan SOP'}
                </button>
              </div>
            </div>
          )}

          {settingsTab === 'branding' && (
            <form onSubmit={handleSaveBranding} className="space-y-4">
              {brandingPreviewLogo && (
                <img src={brandingPreviewLogo} alt="Logo Preview" className="w-14 h-14 object-contain rounded-full border border-slate-700" />
              )}
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">Teks Jenama Utama</label>
                <input
                  type="text"
                  required
                  value={brandingPrimary}
                  onChange={(e) => setBrandingPrimary(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">Teks Jenama Sekunder</label>
                <input
                  type="text"
                  required
                  value={brandingSecondary}
                  onChange={(e) => setBrandingSecondary(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">Logo Jenama (PNG/SVG/JPG)</label>
                <input
                  type="file"
                  accept=".png,.svg,.jpg,.jpeg"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      setBrandingLogo(file);
                      setBrandingPreviewLogo(URL.createObjectURL(file));
                    }
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-white"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingBranding}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                >
                  {savingBranding ? 'Menyimpan...' : 'Simpan Branding'}
                </button>
              </div>
            </form>
          )}

          {settingsTab === 'tata_naskah' && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">Kode Klasifikasi Institusi</label>
                <input
                  type="text"
                  value={kodeKlasifikasi}
                  onChange={(e) => setKodeKlasifikasi(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-white"
                />
              </div>
              <div className="flex justify-end">
                <button
                  onClick={handleSaveKlasifikasi}
                  disabled={savingKlasifikasi}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                >
                  {savingKlasifikasi ? 'Menyimpan...' : 'Simpan Kode'}
                </button>
              </div>
            </div>
          )}

          {settingsTab === 'smtp' && (
            <form onSubmit={handleTestSmtp} className="space-y-4">
              <p className="text-slate-400 text-sm">
                Uji koneksi server SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` di Environment Variables Hostinger) untuk memastikan email Lupa Kata Sandi terkirim.
              </p>
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">Kirim Email Uji Ke</label>
                <input
                  type="email"
                  required
                  value={smtpTestEmail}
                  onChange={(e) => setSmtpTestEmail(e.target.value)}
                  placeholder="emailanda@gmail.com"
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={testingSmtp || !smtpTestEmail}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                >
                  {testingSmtp ? 'Mengirim...' : 'Kirim Email Tes SMTP'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-6">
          <form onSubmit={handleCreateStaff} className="glass-card rounded-2xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">Tambah Akun Staf Internal</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <input
                type="text"
                required
                placeholder="Nama Lengkap"
                value={newStaff.name}
                onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <input
                type="email"
                required
                placeholder="Email Staf"
                value={newStaff.email}
                onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Kata Sandi (min. 8 karakter)"
                value={newStaff.password}
                onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <select
                value={newStaff.role}
                onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              >
                {STAFF_CREATE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Unit Kerja / Bagian"
                value={newStaff.department_or_faculty}
                onChange={(e) => setNewStaff({ ...newStaff, department_or_faculty: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <button
                type="submit"
                disabled={creatingStaff}
                className="bg-blue-600 hover:bg-blue-500 text-white rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
              >
                {creatingStaff ? 'Membuat...' : '+ Tambah Staf'}
              </button>
            </div>
          </form>

          <div className="glass-card rounded-2xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-800/50 border-b border-slate-700">
                  <th className="p-4 text-slate-300">Nama</th>
                  <th className="p-4 text-slate-300">Email</th>
                  <th className="p-4 text-slate-300">Role</th>
                  <th className="p-4 text-slate-300">KYC</th>
                  <th className="p-4 text-slate-300">Status</th>
                  <th className="p-4 text-slate-300">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {loadingUsers ? (
                  <tr><td colSpan={6} className="p-6 text-center text-slate-400">Memuat data pengguna...</td></tr>
                ) : usersList.map((u) => (
                  <tr key={u.id}>
                    <td className="p-4 font-medium text-white">{u.name}</td>
                    <td className="p-4 text-slate-400">{u.email}</td>
                    <td className="p-4">
                      <select
                        value={u.role}
                        disabled={u.id === user.id}
                        onChange={(e) => handleUpdateUser(u.id, { role: e.target.value })}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white disabled:opacity-50"
                      >
                        {ROLE_OPTIONS.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-4 text-slate-300">{u.kyc_status}</td>
                    <td className="p-4">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${u.is_active ? 'bg-green-500/15 text-green-400' : 'bg-red-500/15 text-red-400'}`}>
                        {u.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="p-4">
                      <button
                        type="button"
                        disabled={u.id === user.id}
                        onClick={() => handleUpdateUser(u.id, { is_active: !u.is_active })}
                        className="px-3 py-1 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
                      >
                        {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="glass-card rounded-2xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-800/50 border-b border-slate-700">
                <th className="p-4 text-slate-300">Waktu</th>
                <th className="p-4 text-slate-300">Aktor</th>
                <th className="p-4 text-slate-300">Aksi</th>
                <th className="p-4 text-slate-300">Target</th>
                <th className="p-4 text-slate-300">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loadingLogs ? (
                <tr><td colSpan={5} className="p-6 text-center text-slate-400">Memuat audit log...</td></tr>
              ) : auditLogs.length === 0 ? (
                <tr><td colSpan={5} className="p-6 text-center text-slate-500">Belum ada catatan audit log.</td></tr>
              ) : auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="p-4 text-slate-400 whitespace-nowrap">{new Date(log.created_at).toLocaleString('id-ID')}</td>
                  <td className="p-4 text-white">
                    <div>{log.actor?.name}</div>
                    <div className="text-xs text-slate-400">{log.actor?.email} ({log.actor?.role})</div>
                  </td>
                  <td className="p-4 font-mono text-xs text-blue-300">{log.action}</td>
                  <td className="p-4 text-slate-300 text-xs font-mono">{log.target_entity}: {log.target_id}</td>
                  <td className="p-4 text-slate-400 text-xs">{log.ip_address || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
