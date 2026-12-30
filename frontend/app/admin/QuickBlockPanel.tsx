'use client';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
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

interface QuickBlockItem {
  id: string;
  booking_code: string;
  nomor_surat?: string | null;
  event_name: string;
  category?: QuickBlockCategory;
  category_label?: string;
  notes?: string | null;
  admin_notes?: string | null;
  status: string;
  effective_start: string;
  effective_end: string;
  actual_event_start?: string | null;
  actual_event_end?: string | null;
  setup_buffer_minutes?: number;
  teardown_buffer_minutes?: number;
  venues?: Array<{ id: string; name: string }>;
}

interface QuickBlockPanelProps {
  onChanged: () => void;
  showToast: (message: string, type?: 'success' | 'error') => void;
  initialEditBlockId?: string | null;
  onConsumedEditTarget?: () => void;
  refreshTrigger?: number;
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

function formatSingleBufferUnit(minutes: number, direction: 'before' | 'after'): string {
  if (minutes >= 1440 && minutes % 1440 === 0) {
    const days = minutes / 1440;
    const tag = direction === 'before' ? `H-${days}` : `H+${days}`;
    return `${days} Hari (${tag})`;
  }
  if (minutes >= 60 && minutes % 60 === 0) {
    return `${minutes / 60} Jam`;
  }
  return `${minutes} Menit`;
}

function formatBufferSummary(setupMins: number, teardownMins: number): string {
  const parts: string[] = [];
  if (setupMins > 0) {
    parts.push(`Sebelum ${formatSingleBufferUnit(setupMins, 'before')}`);
  }
  if (teardownMins > 0) {
    parts.push(`Sesudah ${formatSingleBufferUnit(teardownMins, 'after')}`);
  }
  return parts.join(' · ');
}

function formatConflictStatusLabel(status?: string): string {
  switch (status) {
    case 'approved':
      return 'Disetujui';
    case 'pending':
      return 'Menunggu';
    case 'pending_reschedule':
      return 'Menunggu (Reschedule)';
    case 'draft':
      return 'Draft';
    default:
      return status || '-';
  }
}

export default function QuickBlockPanel({
  onChanged,
  showToast,
  initialEditBlockId,
  onConsumedEditTarget,
  refreshTrigger = 0,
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
  const [conflictApiError, setConflictApiError] = useState<string | null>(null);
  const [overrideConflicts, setOverrideConflicts] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  const [submitting, setSubmitting] = useState(false);

  // Saved blocks list state
  const [blocks, setBlocks] = useState<QuickBlockItem[]>([]);
  const [blockCounts, setBlockCounts] = useState<{ active: number; history: number }>({
    active: 0,
    history: 0,
  });
  const [loadingBlocks, setLoadingBlocks] = useState(true);
  const [blocksError, setBlocksError] = useState('');
  const [blockScope, setBlockScope] = useState<'active' | 'history'>('active');
  const [blockSearch, setBlockSearch] = useState('');
  const [unblockTarget, setUnblockTarget] = useState<QuickBlockItem | null>(null);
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
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Gagal memuat daftar jadwal terblokir dari server.');
      }
      setBlocks(json.data || []);
      setBlocksError('');
      if (json.summary) {
        setBlockCounts({
          active: Number(json.summary.active ?? 0),
          history: Number(json.summary.history ?? 0),
        });
      }
    } catch (err: unknown) {
      console.error('Gagal memuat daftar blokir institusi:', err);
      const msg = err instanceof Error ? err.message : '';
      setBlocksError(msg || 'Terjadi kesalahan jaringan saat memuat daftar blokir institusi.');
    } finally {
      setLoadingBlocks(false);
    }
  }, [blockScope]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void fetchVenues();
    });
    return () => cancelAnimationFrame(id);
  }, [fetchVenues]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void fetchBlocks();
    });
    return () => cancelAnimationFrame(id);
  }, [fetchBlocks, refreshTrigger]);

  useEffect(() => {
    const unsubscribe = subscribeRealtimeSync((topic) => {
      if (topic === 'schedules' || topic === 'venues' || topic === 'all') {
        void fetchVenues();
        void fetchBlocks();
      }
    });
    return unsubscribe;
  }, [fetchVenues, fetchBlocks]);

  // Escape key closes Unblock modal safely
  useEffect(() => {
    if (!unblockTarget) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !unblocking) {
        setUnblockTarget(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [unblockTarget, unblocking]);

  const effectiveVenuePayload = useMemo(
    () => (selectAllVenues ? 'ALL' : selectedVenueIds),
    [selectAllVenues, selectedVenueIds]
  );

  const hasVenueSelected = selectAllVenues || selectedVenueIds.length > 0;
  const dateRangeInvalid = Boolean(startDate && endDate && endDate < startDate);
  const customTimeInvalid = Boolean(
    timeMode === 'custom' && (!customStartTime || !customEndTime || customEndTime <= customStartTime)
  );
  const canCheckConflict = Boolean(
    hasVenueSelected && startDate && endDate && !dateRangeInvalid && !customTimeInvalid
  );

  const localValidationError = dateRangeInvalid
    ? 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.'
    : customTimeInvalid
      ? 'Jam selesai harus lebih besar dari jam mulai.'
      : null;

  // Live conflict check whenever schedule-affecting inputs change (intentionally excludes eventName)
  useEffect(() => {
    if (!canCheckConflict) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setCheckingConflict(true);
      setConflictApiError(null);
      try {
        const res = await fetch(apiUrl('/api/schedules/quick-block/check'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            event_name: 'Pemeriksaan Konflik Jadwal',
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
        if (cancelled) return;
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
          setConflictApiError(data.error || null);
        }
      } catch {
        if (!cancelled) {
          setConflictApiError('Gagal memeriksa bentrokan jadwal.');
        }
      } finally {
        if (!cancelled) setCheckingConflict(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    canCheckConflict,
    effectiveVenuePayload,
    startDate,
    endDate,
    timeMode,
    customStartTime,
    customEndTime,
    setupBufferMinutes,
    teardownBufferMinutes,
    editingId,
  ]);

  const activeConflicts = canCheckConflict ? conflicts : [];
  const activeConflictSummary = canCheckConflict ? conflictSummary : null;
  const activeConflictError = localValidationError || (canCheckConflict ? conflictApiError : null);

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
    setConflictApiError(null);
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
    (block: QuickBlockItem) => {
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
        setCustomStartTime(block.actual_event_start || '08:00');
        setCustomEndTime(block.actual_event_end || '17:00');
      } else {
        setTimeMode('fullday');
        setCustomStartTime('08:00');
        setCustomEndTime('17:00');
      }

      setSetupBufferMinutes(Number(block.setup_buffer_minutes || 0));
      setTeardownBufferMinutes(Number(block.teardown_buffer_minutes || 0));

      const blockVenueIds = (block.venues || []).map((v) => v.id);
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
    if (!hasVenueSelected) {
      showToast('Pilih minimal satu fasilitas.', 'error');
      return;
    }
    if (localValidationError) {
      showToast(localValidationError, 'error');
      return;
    }
    if (activeConflicts.length > 0 && (!overrideConflicts || !overrideReason.trim())) {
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
        void fetchBlocks();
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
    } finally {
      setSubmitting(false);
    }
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
        void fetchBlocks();
        onChanged();
        emitRealtimeSync('schedules');
      } else {
        showToast(data.error || 'Gagal membuka blokir.', 'error');
      }
    } catch {
      showToast('Kesalahan jaringan saat membuka blokir.', 'error');
    } finally {
      setUnblocking(false);
    }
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

  const needsOverrideConfirm = activeConflicts.length > 0 && (!overrideConflicts || !overrideReason.trim());

  return (
    <div className="space-y-8">
      {/* Form Buat / Edit Kunci Tanggal Institusi */}
      <div
        className={`glass-card rounded-2xl p-6 border transition-colors ${
          editingId ? 'border-blue-500/60 shadow-lg shadow-blue-500/10' : 'border-slate-700/80'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-white">
                {editingId
                  ? `Edit Blokir Institusi (${editingCode})`
                  : 'Kunci Tanggal Institusi'}
              </h2>
              {editingId && (
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/40">
                  Mode Edit Aktif
                </span>
              )}
            </div>
            <p className="text-slate-400 text-sm mt-1">
              Mengunci kalender untuk agenda resmi Rektorat, pemeliharaan fasilitas, atau sterilisasi dengan pemeriksaan konflik otomatis.
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="self-start px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-200 cursor-pointer"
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
                  className={`text-left px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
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
                  className={`text-xs px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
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
            {venues.length > 0 && !hasVenueSelected && (
              <p className="text-xs text-amber-300 mt-1.5">
                Pilih minimal satu fasilitas untuk dikunci.
              </p>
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
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm [color-scheme:dark]"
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
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm [color-scheme:dark]"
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
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm [color-scheme:dark]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Jam Selesai (WITA)</label>
                <input
                  type="time"
                  required
                  value={customEndTime}
                  onChange={(e) => setCustomEndTime(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm [color-scheme:dark]"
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
          {(checkingConflict || activeConflictError || activeConflictSummary) && (
            <div
              className={`rounded-xl p-4 border text-sm ${
                checkingConflict
                  ? 'bg-slate-900/70 border-slate-700 text-slate-300'
                  : activeConflictError
                    ? 'bg-amber-500/10 border-amber-500/40 text-amber-300'
                    : activeConflicts.length > 0
                      ? 'bg-red-500/10 border-red-500/40 text-red-200'
                      : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
              }`}
            >
              {checkingConflict ? (
                <span>Memeriksa ketersediaan jadwal & potensi bentrokan...</span>
              ) : activeConflictError ? (
                <span>⚠️ {activeConflictError}</span>
              ) : activeConflicts.length === 0 ? (
                <span>
                  ✅ Jadwal bebas bentrokan dan siap dikunci ({activeConflictSummary?.days} hari × {activeConflictSummary?.venues} fasilitas).
                </span>
              ) : (
                <div className="space-y-3">
                  <div className="font-semibold text-red-300">
                    ⚠️ Terdeteksi {activeConflicts.length} jadwal bentrok pada rentang tanggal & fasilitas yang dipilih:
                  </div>
                  <ul className="space-y-1.5 text-xs">
                    {activeConflicts.map((c) => (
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
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 text-[10px] font-semibold">
                          {formatConflictStatusLabel(c.status)}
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
              disabled={
                submitting ||
                checkingConflict ||
                !hasVenueSelected ||
                Boolean(activeConflictError) ||
                needsOverrideConfirm
              }
              className="px-6 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl shadow-lg shadow-red-600/20 transition-all font-semibold text-sm cursor-pointer"
            >
              {submitting
                ? 'Menyimpan...'
                : editingId
                  ? 'Simpan Perubahan Blokir'
                  : activeConflicts.length > 0 && overrideConflicts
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
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer ${
                  blockScope === 'active'
                    ? 'bg-red-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>Blokir Aktif</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-950/40">
                  {blockCounts.active}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setBlockScope('history')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer ${
                  blockScope === 'history'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>Riwayat Dibuka</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-950/40">
                  {blockCounts.history}
                </span>
              </button>
            </div>
            <div className="relative w-full sm:w-56">
              <svg
                className="w-3.5 h-3.5 absolute left-3 top-2 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              <input
                type="text"
                placeholder="Cari nama / kode VIP..."
                value={blockSearch}
                onChange={(e) => setBlockSearch(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-8 pr-7 py-1.5 text-xs text-white focus:ring-2 focus:ring-blue-500 outline-none placeholder:text-slate-500"
              />
              {blockSearch && (
                <button
                  type="button"
                  onClick={() => setBlockSearch('')}
                  aria-label="Hapus pencarian blokir"
                  className="absolute right-2 top-1.5 text-slate-400 hover:text-white text-xs px-1 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>

        {loadingBlocks ? (
          <div className="py-10 text-center text-slate-400 text-sm">Memuat daftar blokir institusi...</div>
        ) : blocksError ? (
          <div className="py-10 text-center border border-red-500/30 bg-red-500/5 rounded-xl space-y-3">
            <p className="text-sm font-semibold text-red-300">Gagal Memuat Daftar Blokir Institusi</p>
            <p className="text-xs text-slate-400">{blocksError}</p>
            <button
              type="button"
              onClick={() => void fetchBlocks()}
              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Coba Muat Ulang
            </button>
          </div>
        ) : filteredBlocks.length === 0 ? (
          <div className="py-10 text-center text-slate-400 text-sm border border-dashed border-slate-700 rounded-xl space-y-2.5">
            {blockSearch.trim() ? (
              <>
                <p>
                  Tidak ada jadwal terblokir yang cocok dengan pencarian{' '}
                  <strong className="text-slate-200">&ldquo;{blockSearch.trim()}&rdquo;</strong>.
                </p>
                <button
                  type="button"
                  onClick={() => setBlockSearch('')}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-colors cursor-pointer"
                >
                  Reset Pencarian
                </button>
              </>
            ) : (
              <p className="text-slate-500">
                {blockScope === 'active'
                  ? 'Belum ada tanggal institusi yang dikunci saat ini.'
                  : 'Belum ada riwayat blokir yang dibuka.'}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredBlocks.map((b) => {
              const catMeta = CATEGORY_OPTIONS.find((c) => c.value === b.category) || CATEGORY_OPTIONS[0];
              const isCustomHours =
                b.actual_event_start &&
                b.actual_event_end &&
                !(b.actual_event_start === '00:01' && b.actual_event_end === '23:59');
              const startLabel = formatDateId(b.effective_start);
              const endLabel = formatDateId(b.effective_end);
              const dateRangeText =
                startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`;
              const bufferText = formatBufferSummary(
                Number(b.setup_buffer_minutes || 0),
                Number(b.teardown_buffer_minutes || 0)
              );
              const isBeingEdited = editingId === b.id;

              return (
                <div
                  key={b.id}
                  className={`p-4 rounded-xl border flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                    isBeingEdited
                      ? 'bg-blue-500/10 border-blue-500/60'
                      : 'bg-slate-900/70 border-slate-700/80'
                  }`}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-800 text-blue-300 border border-slate-700">
                        {b.booking_code}
                      </span>
                      <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${catMeta.badgeClass}`}>
                        {catMeta.label}
                      </span>
                      {isBeingEdited && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-200 border border-blue-500/40">
                          ✏️ Sedang Diedit
                        </span>
                      )}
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
                        📅 {dateRangeText} (
                        {isCustomHours
                          ? `${b.actual_event_start}–${b.actual_event_end} WITA`
                          : 'Seharian Penuh'}
                        )
                      </span>
                      <span>
                        🏛️ {(b.venues || []).length > 0 ? b.venues!.map((v) => v.name).join(', ') : 'Fasilitas'}
                      </span>
                      {bufferText && (
                        <span className="text-amber-300">⏱️ Buffer: {bufferText}</span>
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
                        className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-white transition-colors cursor-pointer"
                      >
                        {isBeingEdited ? 'Sedang Diedit' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUnblockTarget(b);
                          setUnblockReason('');
                        }}
                        className="px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-600 border border-red-500/30 text-xs font-medium text-red-300 hover:text-white transition-colors cursor-pointer"
                      >
                        Buka Blokir
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Konfirmasi Buka Blokir */}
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
                  disabled={unblocking}
                  onClick={() => setUnblockTarget(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm text-slate-300 disabled:opacity-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={unblocking}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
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
