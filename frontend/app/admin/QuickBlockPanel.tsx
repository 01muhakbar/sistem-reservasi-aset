'use client';
import React, { useState, useEffect, useCallback } from 'react';
import { apiUrl } from '@/utils/api';
import { emitRealtimeSync, subscribeRealtimeSync } from '@/utils/realtimeSync';

type QuickBlockCategory = 'VIP_EVENT' | 'MAINTENANCE' | 'SECURITY' | 'HOLIDAY';

const CATEGORY_OPTIONS: Array<{
  value: QuickBlockCategory;
  label: string;
  badgeClass: string;
}> = [
  {
    value: 'VIP_EVENT',
    label: 'Agenda Resmi / VVIP',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  },
  {
    value: 'MAINTENANCE',
    label: 'Pemeliharaan / Renovasi',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    value: 'SECURITY',
    label: 'Sterilisasi / Keamanan',
    badgeClass: 'bg-red-500/15 text-red-300 border-red-500/30',
  },
  {
    value: 'HOLIDAY',
    label: 'Hari Libur / Tutup Operasional',
    badgeClass: 'bg-slate-500/20 text-slate-300 border-slate-500/40',
  },
];

const BUFFER_OPTIONS = [
  { value: 0, label: 'Tanpa Buffer (0 menit)' },
  { value: 180, label: '3 Jam (180 menit)' },
  { value: 360, label: '6 Jam (360 menit)' },
  { value: 720, label: '12 Jam (720 menit)' },
  { value: 1440, label: '1 Hari Penuh / H-1 / H+1 (24 Jam)' },
];

interface VenueItem {
  id: string;
  name: string;
  capacity?: number;
}

interface ConflictItem {
  id: string;
  booking_code: string;
  event_name: string;
  status: string;
  requester_name: string;
  requester_department: string | null;
  venue_names: string[];
  is_quick_block: boolean;
}

interface QuickBlockPanelProps {
  onChanged: () => void;
  showToast: (message: string, type?: 'success' | 'error') => void;
  initialEditBlockId?: string | null;
  onConsumedEditTarget?: () => void;
}

function getTodayWitaDateStr(): string {
  const wita = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const y = wita.getUTCFullYear();
  const m = String(wita.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wita.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toWitaDateInputValue(isoOrDate: string | Date): string {
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  const wita = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  const y = wita.getUTCFullYear();
  const m = String(wita.getUTCMonth() + 1).padStart(2, '0');
  const day = String(wita.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateId(isoOrDate: string | Date): string {
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  });
}

export default function QuickBlockPanel({
  onChanged,
  showToast,
  initialEditBlockId,
  onConsumedEditTarget,
}: QuickBlockPanelProps) {
  const [venues, setVenues] = useState<VenueItem[]>([]);
  const [selectedVenueIds, setSelectedVenueIds] = useState<string[]>([]);
  const [selectAllVenues, setSelectAllVenues] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingCode, setEditingCode] = useState<string | null>(null);

  const [category, setCategory] = useState<QuickBlockCategory>('VIP_EVENT');
  const [eventName, setEventName] = useState('');
  const [nomorSurat, setNomorSurat] = useState('');
  const [notes, setNotes] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [timeMode, setTimeMode] = useState<'fullday' | 'custom'>('fullday');
  const [customStartTime, setCustomStartTime] = useState('08:00');
  const [customEndTime, setCustomEndTime] = useState('17:00');
  const [setupBufferMinutes, setSetupBufferMinutes] = useState(0);
  const [teardownBufferMinutes, setTeardownBufferMinutes] = useState(0);

  const [checkingConflict, setCheckingConflict] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [conflictSummary, setConflictSummary] = useState<{ days: number; venues: number } | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [overrideConflicts, setOverrideConflicts] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  const [submitting, setSubmitting] = useState(false);

  // Saved blocks list state
  const [blocks, setBlocks] = useState<any[]>([]);
  const [loadingBlocks, setLoadingBlocks] = useState(true);
  const [blockScope, setBlockScope] = useState<'active' | 'history'>('active');
  const [blockSearch, setBlockSearch] = useState('');
  const [unblockTarget, setUnblockTarget] = useState<any | null>(null);
  const [unblockReason, setUnblockReason] = useState('');
  const [unblocking, setUnblocking] = useState(false);

  const fetchVenues = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/venues'), { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        const list: VenueItem[] = json.data || [];
        if (list.length > 0) {
          setVenues(list);
          setSelectedVenueIds((prev) => (prev.length > 0 ? prev : [list[0].id]));
          return;
        }
      }
      const seedRes = await fetch(apiUrl('/api/seed-data'), { cache: 'no-store' });
      const seedData = await seedRes.json().catch(() => ({}));
      if (seedData.venue) {
        setVenues([seedData.venue]);
        setSelectedVenueIds((prev) => (prev.length > 0 ? prev : [seedData.venue.id]));
      }
    } catch (err) {
      console.error('Gagal memuat daftar fasilitas:', err);
    }
  }, []);

  const fetchBlocks = useCallback(async () => {
    setLoadingBlocks(true);
    try {
      const res = await fetch(apiUrl(`/api/schedules/quick-blocks?scope=${blockScope}`), {
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        setBlocks(json.data || []);
      }
    } catch (err) {
      console.error('Gagal memuat daftar blokir institusi:', err);
    }
    setLoadingBlocks(false);
  }, [blockScope]);

  useEffect(() => {
    void fetchVenues();
  }, [fetchVenues]);

  useEffect(() => {
    void fetchBlocks();
  }, [fetchBlocks]);

  useEffect(() => {
    const unsubscribe = subscribeRealtimeSync((topic) => {
      if (topic === 'schedules' || topic === 'venues' || topic === 'all') {
        void fetchVenues();
        void fetchBlocks();
      }
    });
    return unsubscribe;
  }, [fetchVenues, fetchBlocks]);

  const effectiveVenuePayload = selectAllVenues ? 'ALL' : selectedVenueIds;

  // Live conflict check whenever schedule inputs change
  useEffect(() => {
    const hasVenue = selectAllVenues || selectedVenueIds.length > 0;
    if (!hasVenue || !startDate || !endDate || endDate < startDate) {
      setConflicts([]);
      setConflictSummary(null);
      setConflictError(null);
      return;
    }
    if (timeMode === 'custom' && (!customStartTime || !customEndTime || customEndTime <= customStartTime)) {
      setConflicts([]);
      setConflictSummary(null);
      setConflictError('Jam selesai harus lebih besar dari jam mulai.');
      return;
    }

    const timer = setTimeout(async () => {
      setCheckingConflict(true);
      setConflictError(null);
      try {
        const res = await fetch(apiUrl('/api/schedules/quick-block/check'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            event_name: eventName.trim() || 'Agenda Institusi',
            venue_ids: effectiveVenuePayload,
            start_date: startDate,
            end_date: endDate,
            time_mode: timeMode,
            custom_start_time: customStartTime,
            custom_end_time: customEndTime,
            setup_buffer_minutes: setupBufferMinutes,
            teardown_buffer_minutes: teardownBufferMinutes,
            ...(editingId ? { exclude_booking_id: editingId } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setConflicts(data.conflicts || []);
          setConflictSummary({ days: data.days_count, venues: data.venues_count });
          if ((data.conflicts || []).length === 0) {
            setOverrideConflicts(false);
            setOverrideReason('');
          }
        } else {
          setConflicts([]);
          setConflictSummary(null);
          setConflictError(data.error || null);
        }
      } catch {
        setConflictError('Gagal memeriksa bentrokan jadwal.');
      }
      setCheckingConflict(false);
    }, 350);

    return () => clearTimeout(timer);
  }, [
    selectAllVenues,
    selectedVenueIds,
    startDate,
    endDate,
    timeMode,
    customStartTime,
    customEndTime,
    setupBufferMinutes,
    teardownBufferMinutes,
    editingId,
    eventName,
  ]);

  const resetForm = () => {
    setEditingId(null);
    setEditingCode(null);
    setCategory('VIP_EVENT');
    setEventName('');
    setNomorSurat('');
    setNotes('');
    setStartDate('');
    setEndDate('');
    setTimeMode('fullday');
    setCustomStartTime('08:00');
    setCustomEndTime('17:00');
    setSetupBufferMinutes(0);
    setTeardownBufferMinutes(0);
    setSelectAllVenues(false);
    setSelectedVenueIds(venues[0]?.id ? [venues[0].id] : []);
    setConflicts([]);
    setConflictSummary(null);
    setConflictError(null);
    setOverrideConflicts(false);
    setOverrideReason('');
  };

  const handleToggleVenue = (venueId: string) => {
    setSelectAllVenues(false);
    setSelectedVenueIds((prev) =>
      prev.includes(venueId) ? prev.filter((id) => id !== venueId) : [...prev, venueId]
    );
  };

  const handleEditBlock = useCallback(
    (block: any) => {
      setEditingId(block.id);
      setEditingCode(block.booking_code);
      setCategory((block.category as QuickBlockCategory) || 'VIP_EVENT');
      setEventName(block.event_name || '');
      setNomorSurat(block.nomor_surat || '');
      setNotes(block.notes || '');
      setStartDate(toWitaDateInputValue(block.effective_start));
      setEndDate(toWitaDateInputValue(block.effective_end));

      const hasCustomTime =
        block.actual_event_start &&
        block.actual_event_end &&
        !(block.actual_event_start === '00:01' && block.actual_event_end === '23:59');
      if (hasCustomTime) {
        setTimeMode('custom');
        setCustomStartTime(block.actual_event_start);
        setCustomEndTime(block.actual_event_end);
      } else {
        setTimeMode('fullday');
        setCustomStartTime('08:00');
        setCustomEndTime('17:00');
      }

      setSetupBufferMinutes(Number(block.setup_buffer_minutes || 0));
      setTeardownBufferMinutes(Number(block.teardown_buffer_minutes || 0));

      const blockVenueIds = (block.venues || []).map((v: any) => v.id);
      if (venues.length > 0 && blockVenueIds.length >= venues.length) {
        setSelectAllVenues(true);
        setSelectedVenueIds(venues.map((v) => v.id));
      } else {
        setSelectAllVenues(false);
        setSelectedVenueIds(blockVenueIds);
      }

      setOverrideConflicts(false);
      setOverrideReason('');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [venues]
  );

  // Auto-load target block into Edit mode when navigated from Dashboard table
  useEffect(() => {
    if (!initialEditBlockId) return;
    if (blockScope !== 'active') {
      const id = requestAnimationFrame(() => setBlockScope('active'));
      return () => cancelAnimationFrame(id);
    }
    if (loadingBlocks) return;
    const target = blocks.find((b) => b.id === initialEditBlockId);
    if (target) {
      const id = requestAnimationFrame(() => {
        handleEditBlock(target);
        onConsumedEditTarget?.();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [initialEditBlockId, blockScope, loadingBlocks, blocks, handleEditBlock, onConsumedEditTarget]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectAllVenues && selectedVenueIds.length === 0) {
      showToast('Pilih minimal satu fasilitas.', 'error');
      return;
    }
    if (conflicts.length > 0 && (!overrideConflicts || !overrideReason.trim())) {
      showToast('Terdapat jadwal bentrok. Centang Override Prioritas dan isi alasannya terlebih dahulu.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = editingId
        ? `/api/schedules/quick-block/${editingId}`
        : '/api/schedules/quick-block';
      const method = editingId ? 'PUT' : 'POST';

      const res = await fetch(apiUrl(endpoint), {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          event_name: eventName.trim(),
          category,
          nomor_surat: nomorSurat.trim(),
          notes: notes.trim(),
          venue_ids: effectiveVenuePayload,
          start_date: startDate,
          end_date: endDate,
          time_mode: timeMode,
          custom_start_time: customStartTime,
          custom_end_time: customEndTime,
          setup_buffer_minutes: setupBufferMinutes,
          teardown_buffer_minutes: teardownBufferMinutes,
          override_conflicts: overrideConflicts,
          override_reason: overrideReason.trim(),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Jadwal institusi berhasil disimpan.');
        resetForm();
        fetchBlocks();
        onChanged();
        emitRealtimeSync('schedules');
      } else {
        if (data.conflicts) {
          setConflicts(data.conflicts);
        }
        showToast(data.error || 'Gagal menyimpan blokir institusi.', 'error');
      }
    } catch {
      showToast('Kesalahan jaringan saat menyimpan blokir.', 'error');
    }
    setSubmitting(false);
  };

  const handleConfirmUnblock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unblockTarget) return;

    setUnblocking(true);
    try {
      const res = await fetch(apiUrl(`/api/schedules/quick-block/${unblockTarget.id}`), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          reason: unblockReason.trim() || 'Blokir dibuka kembali oleh Kasubdit.',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Blokir berhasil dibuka.');
        if (editingId === unblockTarget.id) {
          resetForm();
        }
        setUnblockTarget(null);
        setUnblockReason('');
        fetchBlocks();
        onChanged();
        emitRealtimeSync('schedules');
      } else {
        showToast(data.error || 'Gagal membuka blokir.', 'error');
      }
    } catch {
      showToast('Kesalahan jaringan saat membuka blokir.', 'error');
    }
    setUnblocking(false);
  };

  const filteredBlocks = blocks.filter((b) => {
    if (!blockSearch.trim()) return true;
    const q = blockSearch.trim().toLowerCase();
    return (
      b.event_name?.toLowerCase().includes(q) ||
      b.booking_code?.toLowerCase().includes(q) ||
      b.nomor_surat?.toLowerCase().includes(q) ||
      b.category_label?.toLowerCase().includes(q)
    );
  });

  const needsOverrideConfirm = conflicts.length > 0 && (!overrideConflicts || !overrideReason.trim());

  return (
    <div className="space-y-8">
      {/* Form Buat / Edit Quick Block */}
      <div className="glass-card rounded-2xl p-6 border border-slate-700/80">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div>
            <h2 className="text-xl font-bold text-white">
              {editingId
                ? `Edit Blokir Institusi (${editingCode})`
                : 'Kunci Tanggal Institusi (Quick Block)'}
            </h2>
            <p className="text-slate-400 text-sm mt-1">
              Mengunci kalender untuk agenda resmi Rektorat, pemeliharaan fasilitas, atau sterilisasi dengan pemeriksaan konflik otomatis.
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="self-start px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-200"
            >
              Batal Edit
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Kategori Blokir */}
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Kategori Blokir</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {CATEGORY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setCategory(opt.value)}
                  className={`text-left px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
                    category === opt.value
                      ? 'bg-red-600/20 border-red-500 text-white shadow-sm shadow-red-500/20'
                      : 'bg-slate-900/70 border-slate-700 text-slate-400 hover:text-white hover:border-slate-500'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Fasilitas */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-slate-300">Pilih Fasilitas</label>
              {venues.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !selectAllVenues;
                    setSelectAllVenues(next);
                    setSelectedVenueIds(next ? venues.map((v) => v.id) : venues[0] ? [venues[0].id] : []);
                  }}
                  className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                    selectAllVenues
                      ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                      : 'bg-slate-800 border-slate-600 text-slate-300 hover:text-white'
                  }`}
                >
                  {selectAllVenues ? '✓ Semua Fasilitas Dipilih' : 'Pilih Semua Fasilitas'}
                </button>
              )}
            </div>
            {venues.length === 0 ? (
              <div className="px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-400 text-sm">
                Memuat daftar fasilitas...
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {venues.map((v) => {
                  const checked = selectAllVenues || selectedVenueIds.includes(v.id);
                  return (
                    <label
                      key={v.id}
                      className={`flex items-center gap-3 px-4 py-2.5 rounded-xl border cursor-pointer transition-all ${
                        checked
                          ? 'bg-blue-600/15 border-blue-500/60 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleVenue(v.id)}
                        className="rounded border-slate-600 bg-slate-800 text-blue-500"
                      />
                      <span className="text-sm font-medium truncate">{v.name}</span>
                      {v.capacity ? (
                        <span className="ml-auto text-[11px] text-slate-400 shrink-0">
                          Kap. {v.capacity}
                        </span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Nama Agenda & Nomor Surat */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1">
                Nama Kegiatan / Alasan Blokir *
              </label>
              <input
                required
                type="text"
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                placeholder="Misal: Wisuda Universitas Hasanuddin Periode I"
                value={eventName}
                onChange={(e) => setEventName(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1">
                Nomor Surat / Disposisi Pimpinan (Opsional)
              </label>
              <input
                type="text"
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                placeholder="Misal: 1204/UN4.1/TU.00/2026"
                value={nomorSurat}
                onChange={(e) => setNomorSurat(e.target.value)}
              />
            </div>
          </div>

          {/* Tanggal & Mode Waktu */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1">Tanggal Mulai *</label>
              <input
                required
                type="date"
                min={editingId ? undefined : getTodayWitaDateStr()}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                value={startDate}
                onChange={(e) => {
                  const nextStart = e.target.value;
                  setStartDate(nextStart);
                  if (!endDate || endDate < nextStart) {
                    setEndDate(nextStart);
                  }
                }}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1">Tanggal Selesai *</label>
              <input
                required
                type="date"
                min={startDate || (editingId ? undefined : getTodayWitaDateStr())}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1">Mode Waktu (WITA)</label>
              <select
                value={timeMode}
                onChange={(e) => setTimeMode(e.target.value as 'fullday' | 'custom')}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              >
                <option value="fullday">Seharian Penuh (00:01 – 23:59)</option>
                <option value="custom">Jam Khusus</option>
              </select>
            </div>
          </div>

          {timeMode === 'custom' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-slate-900/60 border border-slate-700/70">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Jam Mulai (WITA)</label>
                <input
                  type="time"
                  required
                  value={customStartTime}
                  onChange={(e) => setCustomStartTime(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Jam Selesai (WITA)</label>
                <input
                  type="time"
                  required
                  value={customEndTime}
                  onChange={(e) => setCustomEndTime(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm"
                />
              </div>
            </div>
          )}

          {/* Buffer Persiapan & Pembongkaran */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1">
                Buffer Persiapan / Setup Sebelumnya
              </label>
              <select
                value={setupBufferMinutes}
                onChange={(e) => setSetupBufferMinutes(Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              >
                {BUFFER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1">
                Buffer Pembongkaran / Sterilisasi Sesudah
              </label>
              <select
                value={teardownBufferMinutes}
                onChange={(e) => setTeardownBufferMinutes(Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              >
                {BUFFER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Catatan Tambahan */}
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1">
              Catatan Operasional / Arahan Pengelola (Opsional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Misal: Sterilisasi area VVIP sejak pagi, siapkan kursi VIP 100 unit."
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
            />
          </div>

          {/* Live Conflict Status */}
          {(checkingConflict || conflictError || conflictSummary) && (
            <div
              className={`rounded-xl p-4 border text-sm ${
                checkingConflict
                  ? 'bg-slate-900/70 border-slate-700 text-slate-300'
                  : conflictError
                    ? 'bg-amber-500/10 border-amber-500/40 text-amber-300'
                    : conflicts.length > 0
                      ? 'bg-red-500/10 border-red-500/40 text-red-200'
                      : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
              }`}
            >
              {checkingConflict ? (
                <span>Memeriksa ketersediaan jadwal & potensi bentrokan...</span>
              ) : conflictError ? (
                <span>⚠️ {conflictError}</span>
              ) : conflicts.length === 0 ? (
                <span>
                  ✅ Jadwal bebas bentrokan dan siap dikunci ({conflictSummary?.days} hari × {conflictSummary?.venues} fasilitas).
                </span>
              ) : (
                <div className="space-y-3">
                  <div className="font-semibold text-red-300">
                    ⚠️ Terdeteksi {conflicts.length} jadwal bentrok pada rentang tanggal & fasilitas yang dipilih:
                  </div>
                  <ul className="space-y-1.5 text-xs">
                    {conflicts.map((c) => (
                      <li
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/60 border border-red-500/20 rounded-lg px-3 py-2"
                      >
                        <div>
                          <span className="font-mono font-bold text-white mr-2">{c.booking_code}</span>
                          <span className="font-medium text-slate-100">{c.event_name}</span>
                          <span className="text-slate-400 ml-2">
                            ({c.requester_name}
                            {c.requester_department ? ` • ${c.requester_department}` : ''} — {c.venue_names.join(', ')})
                          </span>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 uppercase text-[10px] font-semibold">
                          {c.status}
                        </span>
                      </li>
                    ))}
                  </ul>

                  <div className="pt-2 border-t border-red-500/20 space-y-2.5">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={overrideConflicts}
                        onChange={(e) => setOverrideConflicts(e.target.checked)}
                        className="mt-0.5 rounded border-red-400 bg-slate-900 text-red-500"
                      />
                      <span className="text-xs text-red-100 leading-relaxed">
                        <strong>Aktifkan Override Prioritas Institusi (Force Majeure)</strong> — sistem akan otomatis mencabut/menolak jadwal bentrok di atas, melepas slot lamanya, mencatat ke Audit Log, dan mengirim notifikasi ke pemohon terdampak.
                      </span>
                    </label>
                    {overrideConflicts && (
                      <textarea
                        rows={2}
                        required
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="Wajib isi alasan pencabutan/override untuk diberitahukan kepada pemohon terdampak..."
                        className="w-full bg-slate-950 border border-red-500/40 rounded-xl px-3.5 py-2 text-xs text-white"
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="submit"
              disabled={submitting || checkingConflict || Boolean(conflictError) || needsOverrideConfirm}
              className="px-6 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl shadow-lg shadow-red-600/20 transition-all font-semibold text-sm"
            >
              {submitting
                ? 'Menyimpan...'
                : editingId
                  ? 'Simpan Perubahan Blokir'
                  : conflicts.length > 0 && overrideConflicts
                    ? 'Override & Kunci Jadwal Institusi'
                    : 'Kunci Jadwal Institusi'}
            </button>
          </div>
        </form>
      </div>

      {/* Daftar Blokir Institusi Aktif / Riwayat */}
      <div className="glass-card rounded-2xl p-6 border border-slate-700/80">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
          <div>
            <h3 className="text-lg font-bold text-white">Daftar Jadwal Terblokir Institusi</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Kelola, ubah rentang tanggal, atau buka kembali blokir jadwal institusi secara langsung.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex bg-slate-900 p-1 rounded-xl border border-slate-700">
              <button
                type="button"
                onClick={() => setBlockScope('active')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  blockScope === 'active'
                    ? 'bg-red-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Blokir Aktif
              </button>
              <button
                type="button"
                onClick={() => setBlockScope('history')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  blockScope === 'history'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Riwayat Dibuka
              </button>
            </div>
            <input
              type="text"
              placeholder="Cari nama / kode VIP..."
              value={blockSearch}
              onChange={(e) => setBlockSearch(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white w-48"
            />
          </div>
        </div>

        {loadingBlocks ? (
          <div className="py-10 text-center text-slate-400 text-sm">Memuat daftar blokir institusi...</div>
        ) : filteredBlocks.length === 0 ? (
          <div className="py-10 text-center text-slate-500 text-sm border border-dashed border-slate-700 rounded-xl">
            {blockScope === 'active'
              ? 'Belum ada tanggal institusi yang dikunci saat ini.'
              : 'Belum ada riwayat blokir yang dibuka.'}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredBlocks.map((b) => {
              const catMeta = CATEGORY_OPTIONS.find((c) => c.value === b.category) || CATEGORY_OPTIONS[0];
              const isCustomHours =
                b.actual_event_start &&
                b.actual_event_end &&
                !(b.actual_event_start === '00:01' && b.actual_event_end === '23:59');
              return (
                <div
                  key={b.id}
                  className="p-4 rounded-xl bg-slate-900/70 border border-slate-700/80 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-800 text-blue-300 border border-slate-700">
                        {b.booking_code}
                      </span>
                      <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${catMeta.badgeClass}`}>
                        {catMeta.label}
                      </span>
                      {b.nomor_surat && (
                        <span className="text-[11px] text-slate-300 bg-slate-800/80 px-2 py-0.5 rounded">
                          Surat: {b.nomor_surat}
                        </span>
                      )}
                      {b.status !== 'approved' && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-700 text-slate-300">
                          Dibuka / Nonaktif
                        </span>
                      )}
                    </div>

                    <div className="font-bold text-white text-base truncate">{b.event_name}</div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                      <span>
                        📅 {formatDateId(b.effective_start)} – {formatDateId(b.effective_end)} (
                        {isCustomHours
                          ? `${b.actual_event_start}–${b.actual_event_end} WITA`
                          : 'Seharian Penuh'}
                        )
                      </span>
                      <span>
                        🏛️ {(b.venues || []).length > 0 ? b.venues.map((v: any) => v.name).join(', ') : 'Fasilitas'}
                      </span>
                      {(b.setup_buffer_minutes > 0 || b.teardown_buffer_minutes > 0) && (
                        <span className="text-amber-300">
                          ⏱️ Buffer: -{b.setup_buffer_minutes}m / +{b.teardown_buffer_minutes}m
                        </span>
                      )}
                    </div>

                    {b.notes && <p className="text-xs text-slate-400">Catatan: {b.notes}</p>}
                    {b.status !== 'approved' && b.admin_notes && (
                      <p className="text-xs text-amber-300/90">{b.admin_notes}</p>
                    )}
                  </div>

                  {b.status === 'approved' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditBlock(b)}
                        className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-white transition-colors"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUnblockTarget(b);
                          setUnblockReason('');
                        }}
                        className="px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-600 border border-red-500/30 text-xs font-medium text-red-300 hover:text-white transition-colors"
                      >
                        Buka Blokir (Unblock)
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Konfirmasi Unblock */}
      {unblockTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-2">Buka Blokir Tanggal Institusi?</h3>
            <p className="text-sm text-slate-300 mb-4">
              Agenda <strong className="text-white">{unblockTarget.event_name}</strong> ({unblockTarget.booking_code}) akan dilepas sehingga tanggalnya tersedia kembali untuk pengajuan peminjaman.
            </p>
            <form onSubmit={handleConfirmUnblock} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Alasan Pembukaan Blokir (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={unblockReason}
                  onChange={(e) => setUnblockReason(e.target.value)}
                  placeholder="Misal: Agenda ditunda ke bulan depan / pemeliharaan selesai lebih cepat."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setUnblockTarget(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm text-slate-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={unblocking}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {unblocking ? 'Membuka...' : 'Ya, Buka Blokir'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
