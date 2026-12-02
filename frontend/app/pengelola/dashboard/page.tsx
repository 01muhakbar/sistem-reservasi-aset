'use client';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import InventoryModal from '../components/InventoryModal';
import BapModal from '../components/BapModal';
import GatepassModal from '../components/GatepassModal';
import PermitPreviewModal from '../../../components/PermitPreviewModal';
import PengelolaWaModal from '../../../components/PengelolaWaModal';
import { normalizeWaPhone } from '../../../utils/whatsappHelper';
import { apiUrl } from '@/utils/api';
import { buildLoginRedirectUrl, getQueryParam, setQueryParams } from '@/utils/urlState';

type RosterScope = 'today' | 'upcoming' | 'all_upcoming' | 'pending_bap' | 'completed_bap';
type AgendaFilter = 'all' | 'main_event' | 'gladi' | 'pending_vendor';

interface RosterSummary {
  today: number;
  upcoming: number;
  all_upcoming: number;
  pending_bap: number;
  completed_bap: number;
}

function getRoleDisplayLabel(role?: string): string {
  switch (role) {
    case 'mahasiswa':
      return 'Mahasiswa';
    case 'fakultas':
      return 'Fakultas / Unit';
    case 'internal_institusi':
      return 'Internal Institusi';
    case 'umum_komersial':
      return 'Eksternal / EO';
    default:
      return 'Pemohon';
  }
}

function formatWitaDate(value: string | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  });
}

function formatWitaTime(value: string | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Makassar',
  });
}

export default function PengelolaDashboard() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();

  const [scope, setScope] = useState<RosterScope>(() => {
    const q = getQueryParam('scope');
    return q === 'today' || q === 'all_upcoming' || q === 'pending_bap' || q === 'completed_bap' ? q : 'upcoming';
  });
  const [schedules, setSchedules] = useState<any[]>([]);
  const [summary, setSummary] = useState<RosterSummary>({
    today: 0,
    upcoming: 0,
    all_upcoming: 0,
    pending_bap: 0,
    completed_bap: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [agendaFilter, setAgendaFilter] = useState<AgendaFilter>('all');

  const [selectedScheduleForInv, setSelectedScheduleForInv] = useState<any | null>(null);
  const [selectedScheduleForBap, setSelectedScheduleForBap] = useState<any | null>(null);
  const [selectedScheduleForGatepass, setSelectedScheduleForGatepass] = useState<any | null>(null);
  const [waModalState, setWaModalState] = useState<{
    schedule: any;
    initialRecipient?: 'panitia' | string;
  } | null>(null);
  const [previewState, setPreviewState] = useState<{
    booking: any;
    completedBapScheduleId?: string | null;
    initialTab?: 'permit' | 'bap';
  } | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ show: boolean; message: string; type: 'success' | 'error' }>({
    show: false,
    message: '',
    type: 'success',
  });

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => {
      setToast((prev) => ({ ...prev, show: false }));
    }, 3200);
  };

  const handleScopeChange = (nextScope: RosterScope) => {
    setScope(nextScope);
    setQueryParams({ scope: nextScope });
  };

  const fetchRoster = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(apiUrl(`/api/operations/daily-roster?scope=${scope}`), {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await res.json();
      if (res.ok) {
        setSchedules(data.data || []);
        if (data.summary) {
          setSummary({
            today: data.summary.today ?? 0,
            upcoming: data.summary.upcoming ?? 0,
            all_upcoming: data.summary.all_upcoming ?? 0,
            pending_bap: data.summary.pending_bap ?? 0,
            completed_bap: data.summary.completed_bap ?? 0,
          });
        }
      } else {
        setError(data.error || 'Gagal memuat jadwal.');
      }
    } catch {
      setError('Kesalahan jaringan saat memuat roster lapangan.');
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (!isAuthenticated) {
      router.push(buildLoginRedirectUrl('/staff/login'));
      return;
    }
    if (user?.role !== 'pengelola') {
      router.push(user?.role === 'kasubdit' ? '/admin' : '/user/dashboard');
      return;
    }
    fetchRoster();
  }, [isAuthenticated, user, router, fetchRoster]);

  useEffect(() => {
    const handleSystemDataUpdated = () => {
      fetchRoster();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('systemDataUpdated', handleSystemDataUpdated);
      return () => {
        window.removeEventListener('systemDataUpdated', handleSystemDataUpdated);
      };
    }
  }, [fetchRoster]);

  const filteredSchedules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return schedules.filter((s) => {
      const isGladi = Boolean(s.usage_type?.includes('gladi'));
      if (agendaFilter === 'main_event' && (isGladi || s.is_quick_block)) return false;
      if (agendaFilter === 'gladi' && !isGladi) return false;
      if (agendaFilter === 'pending_vendor' && s.booking?.external_logistics_status !== 'pending') return false;

      if (!q) return true;
      const fields = [
        s.booking?.event_name,
        s.booking?.booking_code,
        s.booking?.nomor_surat,
        s.venue?.name,
        s.booking?.user?.name,
        s.booking?.user?.department_or_faculty,
      ];
      return fields.some((f) => typeof f === 'string' && f.toLowerCase().includes(q));
    });
  }, [schedules, searchQuery, agendaFilter]);

  const getStatusColor = (schedule: any) => {
    if (schedule.is_quick_block) return 'border-purple-500 bg-purple-500/10 text-purple-300';
    if (schedule.usage_type?.includes('gladi')) return 'border-orange-500 bg-orange-500/10 text-orange-400';
    return 'border-blue-500 bg-blue-500/10 text-blue-400';
  };

  const handleDownloadPermit = async (bookingId: string, bookingCode: string) => {
    setDownloadingKey(`permit-${bookingId}`);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${bookingId}/pdf`), {
        credentials: 'include',
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Surat_Izin_${bookingCode}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        showToast('Surat izin berhasil diunduh.');
      } else {
        showToast('Gagal mengunduh Surat Izin.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat mengunduh Surat Izin.', 'error');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadBap = async (scheduleId: string, bookingCode: string) => {
    setDownloadingKey(`bap-${scheduleId}`);
    try {
      const res = await fetch(apiUrl(`/api/bap/${scheduleId}/download`), {
        credentials: 'include',
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `BAP_${bookingCode}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        showToast('PDF BAP berhasil diunduh.');
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Gagal mengunduh PDF BAP.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat mengunduh BAP.', 'error');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleCopyBapLink = (token: string) => {
    const signUrl = `${window.location.origin}/bap/sign/${token}`;
    navigator.clipboard.writeText(signUrl);
    showToast('Tautan tanda tangan BAP disalin!');
  };

  const handleResendBapWa = (schedule: any) => {
    const phone = normalizeWaPhone(schedule.booking?.whatsapp_number);
    if (!phone) {
      showToast('Nomor WhatsApp panitia tidak tersedia.', 'error');
      return;
    }
    const signUrl = `${window.location.origin}/bap/sign/${schedule.bap_token}`;
    const msg = encodeURIComponent(
      `Halo Panitia ${schedule.booking?.event_name}, mengingatkan kembali untuk membubuhkan tanda tangan digital Berita Acara Pemeriksaan (BAP) di tautan berikut: ${signUrl}`
    );
    window.open(`https://wa.me/${phone}?text=${msg}`, '_blank', 'noopener,noreferrer');
  };

  if (loading && schedules.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      {/* Header & KPI */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold mb-2">Monitor Eksekusi Harian</h1>
          <p className="text-slate-400">
            Kendali jadwal lapangan, gatepass vendor, inventaris, dan penyelesaian BAP.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <div
            className={`glass-card px-4 py-2 rounded-xl border text-center min-w-[95px] ${
              summary.today > 0 ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-slate-700'
            }`}
          >
            <span className={`block text-2xl font-bold ${summary.today > 0 ? 'text-emerald-400' : 'text-slate-300'}`}>
              {summary.today}
            </span>
            <span className="text-xs text-slate-400">Hari Ini</span>
          </div>
          <div className="glass-card px-4 py-2 rounded-xl border border-slate-700 text-center min-w-[100px]">
            <span className="block text-2xl font-bold text-blue-400">{summary.upcoming}</span>
            <span className="text-xs text-slate-400">7 Hari Depan</span>
          </div>
          <div
            className={`glass-card px-4 py-2 rounded-xl border text-center min-w-[100px] ${
              summary.pending_bap > 0 ? 'border-amber-500/40 bg-amber-500/10' : 'border-slate-700'
            }`}
          >
            <span className={`block text-2xl font-bold ${summary.pending_bap > 0 ? 'text-amber-400' : 'text-slate-300'}`}>
              {summary.pending_bap}
            </span>
            <span className="text-xs text-slate-400">Perlu BAP</span>
          </div>
          <div className="glass-card px-4 py-2 rounded-xl border border-slate-700 text-center min-w-[100px]">
            <span className="block text-2xl font-bold text-green-400">{summary.completed_bap}</span>
            <span className="text-xs text-slate-400">BAP Selesai</span>
          </div>
        </div>
      </div>

      {/* Scope Tabs & Search */}
      <div className="flex flex-col md:flex-row justify-between gap-4 mb-6">
        <div className="flex flex-wrap gap-2 bg-slate-900/50 p-1 rounded-xl border border-slate-700/50">
          {[
            { key: 'today' as RosterScope, label: 'Hari Ini', count: summary.today },
            { key: 'upcoming' as RosterScope, label: 'Agenda 7 Hari', count: summary.upcoming },
            { key: 'all_upcoming' as RosterScope, label: 'Semua Mendatang', count: summary.all_upcoming },
            { key: 'pending_bap' as RosterScope, label: 'Perlu Penyelesaian BAP', count: summary.pending_bap },
            { key: 'completed_bap' as RosterScope, label: 'Riwayat BAP Selesai', count: summary.completed_bap },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleScopeChange(tab.key)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                scope === tab.key
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-xs px-1.5 py-0.5 rounded-full ${
                  tab.key === 'pending_bap' && tab.count > 0 && scope !== tab.key
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : scope === tab.key
                      ? 'bg-blue-500/40 text-white'
                      : 'bg-slate-800 text-slate-400'
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative">
          <input
            type="text"
            placeholder="Cari acara, kode tiket, gedung, panitia..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full md:w-72 bg-slate-900/50 border border-slate-700 rounded-xl pl-10 pr-4 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none"
          />
          <svg className="w-4 h-4 absolute left-3.5 top-2.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
        </div>
      </div>

      {/* Quick Filter Chips */}
      <div className="flex flex-wrap items-center gap-2 mb-6">
        <span className="text-xs text-slate-400 mr-1">Filter Cepat:</span>
        {[
          { key: 'all' as AgendaFilter, label: 'Semua Jadwal' },
          { key: 'main_event' as AgendaFilter, label: 'Hari H Acara' },
          { key: 'gladi' as AgendaFilter, label: 'Gladi Resik' },
          { key: 'pending_vendor' as AgendaFilter, label: '⏳ Vendor Menyusul' },
        ].map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={() => setAgendaFilter(chip.key)}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
              agendaFilter === chip.key
                ? 'bg-blue-500/20 text-blue-200 border-blue-500/50'
                : 'bg-slate-900/50 text-slate-400 border-slate-700/60 hover:text-slate-200'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {summary.pending_bap > 0 && (scope === 'today' || scope === 'upcoming' || scope === 'all_upcoming') && (
        <div className="mb-6 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-200">
          <span>
            ⚠️ Terdapat <strong>{summary.pending_bap} jadwal</strong> yang sudah selesai tetapi{' '}
            <strong>BAP belum tuntas</strong>.
          </span>
          <button
            type="button"
            onClick={() => handleScopeChange('pending_bap')}
            className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-100 transition-colors"
          >
            Buka Daftar Perlu BAP →
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-500/10 border border-red-500/30 p-4 rounded-xl text-red-400 mb-6">{error}</div>
      )}

      <div className="space-y-6">
        {filteredSchedules.length === 0 ? (
          <div className="glass-card p-12 text-center text-slate-500 rounded-2xl">
            {searchQuery || agendaFilter !== 'all'
              ? 'Tidak ada agenda yang sesuai dengan pencarian atau filter aktif.'
              : scope === 'today'
                ? 'Tidak ada jadwal eksekusi untuk hari ini.'
                : scope === 'all_upcoming'
                  ? 'Belum ada jadwal disetujui yang akan datang.'
                  : scope === 'pending_bap'
                    ? 'Semua BAP untuk kegiatan yang telah selesai sudah tuntas.'
                    : scope === 'completed_bap'
                      ? 'Belum ada riwayat BAP yang selesai ditandatangani.'
                      : 'Tidak ada agenda eksekusi dalam 7 hari ke depan.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredSchedules.map((schedule) => {
              const isPastEvent = new Date() > new Date(schedule.end_time);
              const isBapUnlocked = new Date() >= new Date(schedule.start_time);
              const inventories = schedule.booking?.inventories || [];
              const checklist = schedule.bap_checklist || {};
              const isGladi = schedule.usage_type?.includes('gladi');
              const orgLabel =
                schedule.booking?.user?.department_or_faculty ||
                getRoleDisplayLabel(schedule.booking?.user?.role);

              return (
                <div
                  key={schedule.id}
                  className={`glass-card p-6 rounded-2xl border-l-4 ${getStatusColor(schedule)} flex flex-col justify-between h-full`}
                >
                  <div>
                    <div className="flex justify-between items-start gap-2 mb-3">
                      <div>
                        <span className="text-sm font-semibold uppercase tracking-wider text-white block">
                          {formatWitaDate(schedule.start_time)}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {schedule.booking?.nomor_surat || schedule.booking?.booking_code}
                        </span>
                      </div>

                      <div className="flex gap-1.5 relative items-center shrink-0">
                        <span className="text-xs bg-slate-800 px-2 py-1 rounded-md text-slate-200 whitespace-nowrap">
                          {!schedule.is_quick_block && !isGladi && schedule.usage_type === 'main_event_fullday'
                            ? 'Blokir Penuh (Hari H)'
                            : `${formatWitaTime(schedule.start_time)}–${formatWitaTime(schedule.end_time)} WITA`}
                        </span>

                        {!schedule.is_quick_block && (
                          <button
                            type="button"
                            onClick={() => setWaModalState({ schedule, initialRecipient: 'panitia' })}
                            className="bg-green-500/10 text-green-400 hover:bg-green-500 hover:text-white border border-green-500/20 p-1.5 rounded-md transition-all flex items-center justify-center"
                            title="Hubungi Panitia & Vendor (WhatsApp)"
                          >
                            <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
                              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.888-.788-1.489-1.761-1.663-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 mb-2">
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                          schedule.is_quick_block
                            ? 'bg-purple-500/20 text-purple-200 border-purple-500/30'
                            : isGladi
                              ? 'bg-orange-500/20 text-orange-300 border-orange-500/30'
                              : 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                        }`}
                      >
                        {schedule.is_quick_block ? '🏛️ Blokir Institusi' : isGladi ? 'Gladi Resik' : 'Hari H Acara'}
                      </span>

                      {isPastEvent && schedule.bap_status !== 'COMPLETED' && !schedule.is_quick_block && !isGladi && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-500/20 text-red-300 border border-red-500/30">
                          ⏰ Lewat Jadwal · Belum BAP
                        </span>
                      )}

                      {schedule.booking?.user?.reputation_flag === 'warning' && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-yellow-500/15 text-yellow-300 border border-yellow-500/30">
                          ⚠️ Warning
                        </span>
                      )}
                      {schedule.booking?.user?.reputation_flag === 'blacklisted' && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30">
                          🚨 Blacklisted
                        </span>
                      )}
                    </div>

                    <h3 className="text-xl font-bold text-white mb-1">{schedule.booking?.event_name}</h3>

                    {schedule.booking?.vendors && schedule.booking.vendors.length > 0 ? (
                      <span className="inline-block mt-1 mb-2 bg-amber-500/15 text-amber-200 text-xs px-2.5 py-0.5 rounded-full border border-amber-500/30">
                        🚚 Logistik Eksternal ({schedule.booking.vendors.length} vendor)
                      </span>
                    ) : schedule.booking?.external_logistics_status === 'pending' && !schedule.is_quick_block ? (
                      <span className="inline-block mt-1 mb-2 bg-amber-500/10 text-amber-300 text-xs px-2.5 py-0.5 rounded-full border border-amber-500/30">
                        ⏳ Vendor Eksternal Menyusul
                      </span>
                    ) : null}

                    <p className="text-sm text-slate-300 mb-3">
                      {schedule.booking?.user?.name || '-'}{' '}
                      <span className="text-slate-500">· {orgLabel}</span>
                    </p>

                    <div className="mb-4">
                      <span className="text-xs text-slate-500 block mb-0.5">Fasilitas / Gedung</span>
                      <p className="text-sm font-medium text-white">🏛️ {schedule.venue?.name || '-'}</p>
                      {!schedule.is_quick_block && !isGladi && schedule.booking?.actual_event_start && schedule.booking?.actual_event_end && (
                        <p className="text-xs text-slate-400 mt-0.5">
                          Jam acara: {schedule.booking.actual_event_start}–{schedule.booking.actual_event_end} WITA
                        </p>
                      )}
                    </div>

                    {!schedule.is_quick_block && (
                      <div className="mb-4">
                        <span className="text-xs text-slate-500 block mb-1.5">Inventaris Ekstra (Add-ons)</span>
                        <div className="flex flex-wrap gap-1.5">
                          {inventories.length === 0 ? (
                            <span className="text-xs text-slate-600 italic">Tidak ada</span>
                          ) : (
                            inventories.map((inv: any) => (
                              <span
                                key={inv.id}
                                className="text-xs font-medium bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 px-2.5 py-0.5 rounded-full"
                              >
                                + {inv.quantity_borrowed} {inv.inventory?.item_name}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-2 mt-4 pt-4 border-t border-slate-700/50">
                    {schedule.is_quick_block ? (
                      <div className="w-full bg-purple-950/30 text-purple-200 text-center text-xs py-2.5 px-3 rounded-xl border border-purple-500/20">
                        Agenda resmi institusi — tidak memerlukan Gatepass vendor maupun BAP panitia.
                      </div>
                    ) : (
                      <>
                        {schedule.booking?.vendors && schedule.booking.vendors.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedScheduleForGatepass(schedule)}
                            className="w-full bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold py-2.5 rounded-xl shadow-lg shadow-blue-500/20 transition-all flex items-center justify-center gap-2"
                          >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                            </svg>
                            Buka Gatepass Vendor ({schedule.booking.vendors.length})
                          </button>
                        )}

                        <div className="grid grid-cols-3 gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedScheduleForInv(schedule)}
                            className="bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium py-2 px-2 rounded-xl transition-all"
                          >
                            🪑 Inventaris
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewState({
                                booking: schedule.booking,
                                completedBapScheduleId:
                                  !isGladi && schedule.bap_status === 'COMPLETED' ? schedule.id : null,
                                initialTab: 'permit',
                              })
                            }
                            className="bg-slate-800 hover:bg-slate-700 text-emerald-300 text-xs font-medium py-2 px-2 rounded-xl transition-all"
                          >
                            👁️ Lihat Izin
                          </button>
                          <button
                            type="button"
                            disabled={downloadingKey === `permit-${schedule.booking_id}`}
                            onClick={() => handleDownloadPermit(schedule.booking_id, schedule.booking?.booking_code || schedule.booking_id)}
                            className="bg-slate-800 hover:bg-slate-700 text-blue-300 text-xs font-medium py-2 px-2 rounded-xl transition-all disabled:opacity-50"
                          >
                            {downloadingKey === `permit-${schedule.booking_id}` ? 'Unduh...' : '📥 Unduh'}
                          </button>
                        </div>

                        {isGladi ? (
                          <div className="w-full bg-orange-500/10 text-orange-300/90 text-center text-xs font-medium py-2.5 px-3 rounded-xl border border-orange-500/20">
                            Tahap Persiapan / Gladi (BAP diisi pasca Hari H)
                          </div>
                        ) : schedule.bap_status === 'COMPLETED' ? (
                          <div className="space-y-2">
                            {checklist.status_kerusakan && (
                              <div
                                className={`text-xs px-3 py-1.5 rounded-lg border text-center font-semibold ${
                                  checklist.status_kerusakan === 'AMAN'
                                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                                    : 'bg-red-500/10 text-red-300 border-red-500/25'
                                }`}
                              >
                                Kondisi Akhir: {checklist.status_kerusakan}
                                {checklist.violating_vendor_name ? ` (Vendor: ${checklist.violating_vendor_name})` : ''}
                              </div>
                            )}
                            <button
                              type="button"
                              disabled={downloadingKey === `bap-${schedule.id}`}
                              onClick={() => handleDownloadBap(schedule.id, schedule.booking?.booking_code || schedule.id)}
                              className="w-full bg-green-500/10 hover:bg-green-500 hover:text-white text-green-400 text-center text-sm font-medium py-2.5 rounded-xl border border-green-500/25 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                            >
                              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                              </svg>
                              {downloadingKey === `bap-${schedule.id}` ? 'Mengunduh BAP...' : 'Unduh PDF BAP'}
                            </button>
                          </div>
                        ) : schedule.bap_status === 'IN_PROGRESS' ? (
                          <div className="space-y-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25">
                            <p className="text-xs font-semibold text-amber-300 text-center">
                              ⏳ BAP Menunggu Tanda Tangan Panitia
                            </p>
                            <div className="grid grid-cols-2 gap-1.5">
                              {schedule.bap_token && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyBapLink(schedule.bap_token)}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-blue-300 font-medium transition-colors"
                                >
                                  🔗 Salin Link TTD
                                </button>
                              )}
                              {schedule.bap_token && (
                                <button
                                  type="button"
                                  onClick={() => handleResendBapWa(schedule)}
                                  className="px-2.5 py-1.5 rounded-lg bg-green-600/20 hover:bg-green-600/30 text-xs text-green-300 font-medium border border-green-500/30 transition-colors"
                                >
                                  💬 Kirim WA TTD
                                </button>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => setSelectedScheduleForBap(schedule)}
                              className="w-full py-1.5 rounded-lg bg-slate-900/70 hover:bg-slate-800 text-[11px] text-slate-300 border border-slate-700 transition-colors"
                            >
                              Ubah Inspeksi BAP
                            </button>
                          </div>
                        ) : isBapUnlocked ? (
                          <button
                            type="button"
                            onClick={() => setSelectedScheduleForBap(schedule)}
                            className="w-full bg-red-600 hover:bg-red-700 text-white text-sm font-bold py-2.5 rounded-xl shadow-lg shadow-red-500/20 transition-all"
                          >
                            📝 Mulai Inspeksi BAP
                          </button>
                        ) : (
                          <div className="w-full bg-slate-900/50 text-slate-500 text-center text-xs font-medium py-2.5 rounded-xl border border-slate-800">
                            Acara Belum Dimulai (BAP Dikunci)
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {selectedScheduleForInv && (
        <InventoryModal
          schedule={selectedScheduleForInv}
          onClose={() => {
            setSelectedScheduleForInv(null);
            fetchRoster();
          }}
        />
      )}

      {selectedScheduleForBap && (
        <BapModal
          schedule={selectedScheduleForBap}
          onClose={() => {
            setSelectedScheduleForBap(null);
            fetchRoster();
          }}
        />
      )}

      {selectedScheduleForGatepass && (
        <GatepassModal
          schedule={selectedScheduleForGatepass}
          onContactVendor={(vendor) => {
            const vendorsList = selectedScheduleForGatepass.booking?.vendors || [];
            const idx = vendorsList.findIndex(
              (v: any) => v === vendor || (vendor?.id && v?.id === vendor.id)
            );
            const recipientKey = vendor?.id ? String(vendor.id) : idx >= 0 ? `idx:${idx}` : 'panitia';
            setWaModalState({ schedule: selectedScheduleForGatepass, initialRecipient: recipientKey });
          }}
          onClose={() => {
            setSelectedScheduleForGatepass(null);
            fetchRoster();
          }}
        />
      )}

      {waModalState && (
        <PengelolaWaModal
          schedule={waModalState.schedule}
          initialRecipient={waModalState.initialRecipient}
          onClose={() => setWaModalState(null)}
        />
      )}

      {previewState && (
        <PermitPreviewModal
          booking={previewState.booking}
          completedBapScheduleId={previewState.completedBapScheduleId}
          initialTab={previewState.initialTab}
          viewerRole="pengelola"
          onClose={() => setPreviewState(null)}
          onDownloadError={(msg) => showToast(msg, 'error')}
        />
      )}

      {/* Toast Notification */}
      <div
        className={`fixed bottom-6 right-6 z-50 transform transition-all duration-300 ease-out ${
          toast.show ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-10 opacity-0 scale-95 pointer-events-none'
        }`}
      >
        <div
          className={`flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border backdrop-blur-md text-sm ${
            toast.type === 'success'
              ? 'bg-green-500/20 text-green-300 border-green-500/30'
              : 'bg-red-500/20 text-red-300 border-red-500/30'
          }`}
        >
          <span>{toast.type === 'success' ? '✓' : '✕'}</span>
          <span>{toast.message}</span>
        </div>
      </div>
    </div>
  );
}
