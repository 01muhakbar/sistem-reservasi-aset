'use client';
import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { apiUrl } from '@/utils/api';
import { buildLoginRedirectUrl } from '@/utils/urlState';

function formatWitaDateTime(value: string | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Makassar',
  })} WITA`;
}

function formatWitaDate(value?: string | Date | null): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  });
}

function getStatusBadgeClass(status: string): string {
  switch (status) {
    case 'approved':
      return 'bg-green-500/15 text-green-400 border-green-500/30';
    case 'pending':
    case 'pending_reschedule':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'rejected':
      return 'bg-red-500/15 text-red-400 border-red-500/30';
    case 'revoked':
      return 'bg-purple-500/15 text-purple-300 border-purple-500/30';
    default:
      return 'bg-slate-700/40 text-slate-300 border-slate-600';
  }
}

export default function ExecutiveDashboardPage() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();

  const [overview, setOverview] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [auditSearch, setAuditSearch] = useState('');
  const [debouncedAuditSearch, setDebouncedAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [selectedAuditLog, setSelectedAuditLog] = useState<any | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      router.push(buildLoginRedirectUrl('/staff/login'));
      return;
    }
    if (user?.role !== 'auditor') {
      router.push(
        user?.role === 'kasubdit'
          ? '/admin'
          : user?.role === 'pengelola'
            ? '/pengelola/dashboard'
            : user?.role === 'it_admin'
              ? '/it-admin'
              : '/user/dashboard'
      );
    }
  }, [isAuthenticated, user, router]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedAuditSearch(auditSearch), 300);
    return () => clearTimeout(timer);
  }, [auditSearch]);

  useEffect(() => {
    if (!isAuthenticated || user?.role !== 'auditor') return;
    const loadOverview = async () => {
      setLoading(true);
      setErrorMsg('');
      try {
        const ovRes = await fetch(apiUrl('/api/reports/overview'), {
          credentials: 'include',
          cache: 'no-store',
        });
        const ovJson = await ovRes.json();
        if (ovRes.ok) {
          setOverview(ovJson.data);
        } else {
          setErrorMsg(ovJson.error || 'Gagal memuat ringkasan eksekutif.');
        }
      } catch {
        setErrorMsg('Terjadi kesalahan jaringan saat memuat ringkasan.');
      }
      setLoading(false);
    };
    loadOverview();
  }, [isAuthenticated, user]);

  const loadAuditLogs = useCallback(async () => {
    if (!isAuthenticated || user?.role !== 'auditor') return;
    setLoadingLogs(true);
    try {
      const query = new URLSearchParams({ limit: '100' });
      if (debouncedAuditSearch.trim()) query.append('search', debouncedAuditSearch.trim());
      if (auditActionFilter) query.append('action', auditActionFilter);
      const logRes = await fetch(apiUrl(`/api/reports/audit-logs?${query.toString()}`), {
        credentials: 'include',
        cache: 'no-store',
      });
      const logJson = await logRes.json();
      if (logRes.ok) {
        setAuditLogs(logJson.data || []);
      }
    } catch (err) {
      console.error(err);
    }
    setLoadingLogs(false);
  }, [isAuthenticated, user, debouncedAuditSearch, auditActionFilter]);

  useEffect(() => {
    loadAuditLogs();
  }, [loadAuditLogs]);

  if (!isAuthenticated || user?.role !== 'auditor') return null;

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
      </div>
    );
  }

  const bookingCounts: Record<string, number> = {};
  (overview?.bookingsByStatus || []).forEach((b: any) => {
    bookingCounts[b.status] = b._count._all;
  });

  const bapSummary = overview?.bapSummary || {
    completedTotal: 0,
    clean: 0,
    minorDamage: 0,
    heavyDamage: 0,
  };
  const totalDamageFindings = (bapSummary.minorDamage || 0) + (bapSummary.heavyDamage || 0);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div>
        <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-slate-800 text-blue-300 border border-slate-700 mb-3">
          Akses Read-Only (SPI / Pimpinan)
        </span>
        <h1 className="text-3xl font-bold text-white mb-2">Dashboard Eksekutif & Audit</h1>
        <p className="text-slate-400">
          Ringkasan utilisasi aset, kesehatan BAP operasional, dan jejak audit tata kelola.
        </p>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm">
          {errorMsg}
        </div>
      )}

      {/* Top KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">Booking Disetujui</div>
          <div className="text-3xl font-bold text-green-400 mt-1">{bookingCounts.approved || 0}</div>
          {overview?.quickBlockCount > 0 && (
            <div className="text-[11px] text-purple-300 mt-1">
              Termasuk {overview.quickBlockCount} blokir institusi
            </div>
          )}
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">Menunggu Persetujuan</div>
          <div className="text-3xl font-bold text-amber-400 mt-1">
            {(bookingCounts.pending || 0) + (bookingCounts.pending_reschedule || 0)}
          </div>
          {bookingCounts.pending_reschedule > 0 && (
            <div className="text-[11px] text-pink-300 mt-1">
              {bookingCounts.pending_reschedule} jadwal pengganti
            </div>
          )}
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">Ditolak / Dicabut</div>
          <div className="text-3xl font-bold text-red-400 mt-1">
            {(bookingCounts.rejected || 0) + (bookingCounts.revoked || 0)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {bookingCounts.rejected || 0} ditolak · {bookingCounts.revoked || 0} dicabut
          </div>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">BAP Selesai</div>
          <div className="text-3xl font-bold text-blue-400 mt-1">{bapSummary.completedTotal}</div>
          <div className={`text-[11px] mt-1 ${totalDamageFindings > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
            {bapSummary.clean} Aman · {totalDamageFindings} Temuan Rusak
          </div>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">Antrean KYC & Reputasi</div>
          <div className="text-3xl font-bold text-purple-400 mt-1">{overview?.pendingKycCount || 0}</div>
          <div className="text-[11px] text-slate-400 mt-1">
            {overview?.flaggedUsersCount || 0} akun berstatus warning/blacklist
          </div>
        </div>
      </div>

      {/* Venue Utilization & User Composition */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 glass-card rounded-2xl p-5">
          <h2 className="text-lg font-bold text-white mb-4">Utilisasi per Fasilitas</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(overview?.venueUtilization || []).map((v: any) => (
              <div key={v.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-white text-sm">{v.name}</h3>
                    <p className="text-xs text-slate-400">Kapasitas {Number(v.capacity || 0).toLocaleString('id-ID')} orang</p>
                  </div>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                      v.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    }`}
                  >
                    {v.status === 'active' ? 'Aktif' : 'Pemeliharaan'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-3 text-xs pt-1 text-slate-300">
                  <span>Terkonfirmasi: <strong className="text-blue-400">{v.confirmedSlots}</strong> slot</span>
                  <span>BAP Selesai: <strong className="text-emerald-400">{v.completedBap}</strong></span>
                  {v.quickBlockSlots > 0 && (
                    <span>Blokir VIP: <strong className="text-purple-300">{v.quickBlockSlots}</strong></span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <h2 className="text-lg font-bold text-white mb-4">Komposisi Akun Terdaftar</h2>
          <div className="space-y-2.5">
            {(overview?.usersByRole || []).map((item: any) => (
              <div
                key={item.role}
                className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-900/70 border border-slate-800 text-sm"
              >
                <span className="text-slate-300 font-medium">{item.role}</span>
                <span className="font-mono font-bold text-blue-300">{item._count?._all || 0}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Bookings */}
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-slate-800">
          <h2 className="text-lg font-bold text-white">Pengajuan Terbaru (Read-Only)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-800/50 border-b border-slate-700">
                <th className="p-4 text-slate-300">Kode / Nomor Surat</th>
                <th className="p-4 text-slate-300">Kegiatan & Fasilitas</th>
                <th className="p-4 text-slate-300">Tanggal Acara</th>
                <th className="p-4 text-slate-300">Pemohon</th>
                <th className="p-4 text-slate-300">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {(overview?.recentBookings || []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-slate-500">
                    Belum ada pengajuan reservasi.
                  </td>
                </tr>
              ) : (
                (overview?.recentBookings || []).map((b: any) => {
                  const venueNames = Array.from(
                    new Set(
                      (b.schedules || [])
                        .map((s: any) => s?.venue?.name)
                        .filter((n: unknown): n is string => typeof n === 'string' && n.length > 0)
                    )
                  );
                  return (
                    <tr key={b.id} className="hover:bg-slate-800/30">
                      <td className="p-4 font-mono text-xs text-blue-300">
                        <div>{b.nomor_surat || b.booking_code}</div>
                        {b.nomor_surat && <div className="text-[11px] text-slate-500">{b.booking_code}</div>}
                      </td>
                      <td className="p-4">
                        <div className="text-white font-medium flex flex-wrap items-center gap-1.5">
                          <span>{b.event_name}</span>
                          {b.booking_code?.startsWith('VIP-') && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30">
                              Blokir Institusi
                            </span>
                          )}
                        </div>
                        {venueNames.length > 0 && (
                          <div className="text-xs text-indigo-300 mt-0.5">🏛️ {venueNames.join(', ')}</div>
                        )}
                      </td>
                      <td className="p-4 text-slate-300 text-xs whitespace-nowrap">
                        {formatWitaDate(b.event_start_date || b.schedules?.[0]?.start_time)}
                      </td>
                      <td className="p-4 text-slate-400">
                        {b.user?.name} <span className="text-xs text-slate-500">({b.user?.role})</span>
                      </td>
                      <td className="p-4">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold border uppercase ${getStatusBadgeClass(
                            b.status
                          )}`}
                        >
                          {b.status}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <h2 className="text-lg font-bold text-white">Jejak Audit Tata Kelola</h2>
          <div className="flex flex-wrap gap-2">
            <select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:ring-2 focus:ring-blue-500 outline-none"
            >
              <option value="">Semua Aksi</option>
              {[
                'APPROVE_BOOKING',
                'REJECT_BOOKING',
                'REVOKE_BOOKING',
                'APPROVE_KYC',
                'REJECT_KYC',
                'INIT_BAP',
                'SIGN_BAP',
                'CREATE_STAFF_ACCOUNT',
                'UPDATE_USER_ACCESS',
                'RESET_USER_PASSWORD',
                'CREATE_VENUE',
                'UPDATE_VENUE',
                'CREATE_INVENTORY',
                'UPDATE_INVENTORY',
                'UPDATE_SMTP_CONFIG',
              ].map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Cari aktor, entitas, ID, IP..."
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white focus:ring-2 focus:ring-blue-500 outline-none w-56"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-800/50 border-b border-slate-700">
                <th className="p-4 text-slate-300">Waktu (WITA)</th>
                <th className="p-4 text-slate-300">Aktor</th>
                <th className="p-4 text-slate-300">Aksi</th>
                <th className="p-4 text-slate-300">Entitas</th>
                <th className="p-4 text-slate-300">IP</th>
                <th className="p-4 text-slate-300 text-right">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loadingLogs ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-400">
                    Memuat jejak audit...
                  </td>
                </tr>
              ) : auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    Belum ada catatan audit yang cocok.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="p-4 text-slate-400 whitespace-nowrap text-xs">
                      {formatWitaDateTime(log.created_at)}
                    </td>
                    <td className="p-4 text-white">
                      {log.actor?.name}{' '}
                      <span className="text-xs text-slate-400">({log.actor?.role})</span>
                    </td>
                    <td className="p-4 font-mono text-xs text-blue-300">{log.action}</td>
                    <td className="p-4 font-mono text-xs text-slate-300">
                      {log.target_entity}: {log.target_id}
                    </td>
                    <td className="p-4 text-xs text-slate-400">{log.ip_address || '-'}</td>
                    <td className="p-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedAuditLog(log)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700"
                      >
                        Lihat Diff
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Detail Modal */}
      {selectedAuditLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-card max-w-2xl w-full rounded-2xl overflow-hidden border border-slate-700 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex justify-between items-center">
              <div>
                <h3 className="text-lg font-bold text-white">Detail Perubahan Audit</h3>
                <p className="text-xs font-mono text-blue-300 mt-0.5">
                  {selectedAuditLog.action} · {selectedAuditLog.target_entity}: {selectedAuditLog.target_id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAuditLog(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>
            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <span className="block font-semibold text-slate-400 mb-1.5">Nilai Sebelumnya (`old_value`)</span>
                  <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 overflow-x-auto">
                    {selectedAuditLog.old_value ? JSON.stringify(selectedAuditLog.old_value, null, 2) : '—'}
                  </pre>
                </div>
                <div>
                  <span className="block font-semibold text-emerald-400 mb-1.5">Nilai Baru (`new_value`)</span>
                  <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-emerald-200 overflow-x-auto">
                    {selectedAuditLog.new_value ? JSON.stringify(selectedAuditLog.new_value, null, 2) : '—'}
                  </pre>
                </div>
              </div>
            </div>
            <div className="p-4 border-t border-slate-700/50 bg-slate-900/60 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedAuditLog(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-medium text-white"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
