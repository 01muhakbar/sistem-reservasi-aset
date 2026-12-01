'use client';
import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { apiUrl } from '@/utils/api';
import { buildLoginRedirectUrl } from '@/utils/urlState';

export default function ExecutiveDashboardPage() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();

  const [overview, setOverview] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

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
    if (!isAuthenticated || user?.role !== 'auditor') return;
    const load = async () => {
      setLoading(true);
      try {
        const [ovRes, logRes] = await Promise.all([
          fetch(apiUrl('/api/reports/overview'), { credentials: 'include' }),
          fetch(apiUrl('/api/reports/audit-logs?limit=50'), { credentials: 'include' }),
        ]);
        const ovJson = await ovRes.json();
        const logJson = await logRes.json();
        if (ovRes.ok) setOverview(ovJson.data);
        if (logRes.ok) setAuditLogs(logJson.data || []);
      } catch (err) {
        console.error(err);
      }
      setLoading(false);
    };
    load();
  }, [isAuthenticated, user]);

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

  const scheduleCounts: Record<string, number> = {};
  (overview?.schedulesByStatus || []).forEach((s: any) => {
    scheduleCounts[s.status] = s._count._all;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div>
        <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-slate-800 text-blue-300 border border-slate-700 mb-3">
          Akses Read-Only (SPI / Pimpinan)
        </span>
        <h1 className="text-3xl font-bold text-white mb-2">Dashboard Eksekutif & Audit</h1>
        <p className="text-slate-400">Ringkasan utilisasi aset, status pengajuan reservasi, dan jejak audit tata kelola.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">Booking Disetujui</div>
          <div className="text-3xl font-bold text-green-400 mt-1">{bookingCounts.approved || 0}</div>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">Menunggu Persetujuan</div>
          <div className="text-3xl font-bold text-amber-400 mt-1">
            {(bookingCounts.pending || 0) + (bookingCounts.pending_reschedule || 0)}
          </div>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">Slot Jadwal Terkonfirmasi</div>
          <div className="text-3xl font-bold text-blue-400 mt-1">{scheduleCounts.confirmed || 0}</div>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="text-xs text-slate-400">Antrean KYC Eksternal</div>
          <div className="text-3xl font-bold text-purple-400 mt-1">{overview?.pendingKycCount || 0}</div>
        </div>
      </div>

      <div className="glass-card rounded-2xl overflow-x-auto">
        <div className="p-5 border-b border-slate-800">
          <h2 className="text-lg font-bold text-white">Pengajuan Terbaru (Read-Only)</h2>
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-800/50 border-b border-slate-700">
              <th className="p-4 text-slate-300">Kode / Nomor Surat</th>
              <th className="p-4 text-slate-300">Kegiatan</th>
              <th className="p-4 text-slate-300">Pemohon</th>
              <th className="p-4 text-slate-300">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {(overview?.recentBookings || []).map((b: any) => (
              <tr key={b.id}>
                <td className="p-4 font-mono text-xs text-blue-300">{b.nomor_surat || b.booking_code}</td>
                <td className="p-4 text-white font-medium">{b.event_name}</td>
                <td className="p-4 text-slate-400">
                  {b.user?.name} ({b.user?.role})
                </td>
                <td className="p-4 text-slate-200 uppercase text-xs font-semibold">{b.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="glass-card rounded-2xl overflow-x-auto">
        <div className="p-5 border-b border-slate-800">
          <h2 className="text-lg font-bold text-white">Jejak Audit Tata Kelola (50 Terbaru)</h2>
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-800/50 border-b border-slate-700">
              <th className="p-4 text-slate-300">Waktu</th>
              <th className="p-4 text-slate-300">Aktor</th>
              <th className="p-4 text-slate-300">Aksi</th>
              <th className="p-4 text-slate-300">Entitas</th>
              <th className="p-4 text-slate-300">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {auditLogs.length === 0 ? (
              <tr><td colSpan={5} className="p-6 text-center text-slate-500">Belum ada catatan audit.</td></tr>
            ) : auditLogs.map((log) => (
              <tr key={log.id}>
                <td className="p-4 text-slate-400 whitespace-nowrap">{new Date(log.created_at).toLocaleString('id-ID')}</td>
                <td className="p-4 text-white">{log.actor?.name} <span className="text-xs text-slate-400">({log.actor?.role})</span></td>
                <td className="p-4 font-mono text-xs text-blue-300">{log.action}</td>
                <td className="p-4 font-mono text-xs text-slate-300">{log.target_entity}: {log.target_id}</td>
                <td className="p-4 text-xs text-slate-400">{log.ip_address || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
