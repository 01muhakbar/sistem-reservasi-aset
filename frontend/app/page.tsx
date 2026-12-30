'use client';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getQueryParam, setQueryParams } from '@/utils/urlState';
import { subscribeRealtimeSync } from '@/utils/realtimeSync';
import { useAuth } from '@/contexts/AuthContext';
import TrackingStepper, { TrackingBookingData } from '@/components/TrackingStepper';

interface VenueItem {
  id: string;
  name: string;
  capacity?: number;
}

interface ScheduleItem {
  id: string;
  booking_id: string;
  venue_id: string;
  usage_type: string;
  start_time: string;
  end_time: string;
  setup_buffer_minutes?: number;
  teardown_buffer_minutes?: number;
  status: string;
  venue?: { id: string; name: string } | null;
  booking?: {
    booking_code?: string;
    event_name: string;
    event_description?: string | null;
    actual_event_start?: string | null;
    actual_event_end?: string | null;
    status: string;
    is_institution?: boolean;
    quick_block_category?: string | null;
    quick_block_category_label?: string | null;
  } | null;
}

const QUICK_BLOCK_LABELS: Record<string, string> = {
  VIP_EVENT: 'Agenda Resmi / VVIP',
  MAINTENANCE: 'Pemeliharaan / Renovasi',
  SECURITY: 'Sterilisasi / Keamanan',
  HOLIDAY: 'Hari Libur / Tutup Operasional',
};

const STAFF_DASHBOARD_CTA: Record<string, { href: string; label: string }> = {
  kasubdit: { href: '/admin', label: 'Buka Dashboard Kasubdit' },
  pengelola: { href: '/pengelola/dashboard', label: 'Buka Dashboard Pengelola' },
  it_admin: { href: '/it-admin', label: 'Buka Portal IT Admin' },
  auditor: { href: '/executive', label: 'Buka Dashboard Eksekutif' },
};

const TIMELINE_START_HOUR = 7; // 07:00 WITA (covers 07:30 Gladi Resik & morning buffer)
const TIMELINE_END_HOUR = 23; // 23:00 WITA
const HOUR_HEIGHT_PX = 64;

function isInstitutionSchedule(schedule: ScheduleItem): boolean {
  return Boolean(
    schedule.booking?.is_institution || schedule.booking?.booking_code?.startsWith('VIP-')
  );
}

function getQuickBlockLabel(schedule: ScheduleItem): string {
  if (schedule.booking?.quick_block_category_label) {
    return schedule.booking.quick_block_category_label;
  }
  const match = schedule.booking?.event_description?.match(
    /^\[KATEGORI:(VIP_EVENT|MAINTENANCE|SECURITY|HOLIDAY)\]/
  );
  return (match && QUICK_BLOCK_LABELS[match[1]]) || 'Agenda Resmi Institusi';
}

function isFullDayBlock(schedule: ScheduleItem): boolean {
  const isInstitution = isInstitutionSchedule(schedule);
  const isCustomQuickBlock =
    isInstitution &&
    schedule.booking?.actual_event_start &&
    schedule.booking?.actual_event_end &&
    !(
      schedule.booking.actual_event_start === '00:01' &&
      schedule.booking.actual_event_end === '23:59'
    );
  return schedule.usage_type === 'main_event_fullday' && !isCustomQuickBlock;
}

function getWitaParts(value: string | Date) {
  const d = new Date(value);
  const wita = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return {
    year: wita.getUTCFullYear(),
    month: wita.getUTCMonth(),
    day: wita.getUTCDate(),
    hours: wita.getUTCHours(),
    minutes: wita.getUTCMinutes(),
  };
}

function toYmd(year: number, monthZeroBased: number, day: number): string {
  return `${year}-${String(monthZeroBased + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getScheduleWitaDateRange(schedule: ScheduleItem): string[] {
  const s = getWitaParts(schedule.start_time);
  const e = getWitaParts(schedule.end_time);
  const cur = new Date(Date.UTC(s.year, s.month, s.day));
  const end = new Date(Date.UTC(e.year, e.month, e.day));
  if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime())) return [];
  const dates: string[] = [];
  let guard = 0;
  while (cur <= end && guard < 65) {
    dates.push(toYmd(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate()));
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return dates;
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

interface PositionedTimedItem {
  schedule: ScheduleItem;
  topPx: number;
  heightPx: number;
  setupTop: number;
  setupVisibleHeight: number;
  setupMins: number;
  teardownTop: number;
  teardownVisibleHeight: number;
  teardownMins: number;
  colIndex: number;
  colCount: number;
}

function layoutTimedSchedules(items: ScheduleItem[]): PositionedTimedItem[] {
  const totalMinutesSpan = (TIMELINE_END_HOUR - TIMELINE_START_HOUR) * 60;
  const maxBottomPx = (TIMELINE_END_HOUR - TIMELINE_START_HOUR) * HOUR_HEIGHT_PX;

  const rawItems = items.map((schedule) => {
    const startWita = getWitaParts(schedule.start_time);
    const endWita = getWitaParts(schedule.end_time);

    const rawStartMins = startWita.hours * 60 + startWita.minutes;
    const rawEndMins = endWita.hours * 60 + endWita.minutes;
    const minMin = TIMELINE_START_HOUR * 60;
    const maxMin = TIMELINE_END_HOUR * 60;

    const clampedStartMins = Math.max(minMin, Math.min(maxMin - 30, rawStartMins));
    const clampedEndMins = Math.max(
      clampedStartMins + 30,
      Math.min(minMin + totalMinutesSpan, rawEndMins)
    );

    const topPx = ((clampedStartMins - minMin) / 60) * HOUR_HEIGHT_PX;
    const heightPx = Math.max(44, ((clampedEndMins - clampedStartMins) / 60) * HOUR_HEIGHT_PX);

    const setupMins = schedule.setup_buffer_minutes || 0;
    const setupHeightPx = (setupMins / 60) * HOUR_HEIGHT_PX;
    const setupTop = Math.max(0, topPx - setupHeightPx);
    const setupVisibleHeight = Math.max(0, topPx - setupTop);

    const teardownMins = schedule.teardown_buffer_minutes || 0;
    const teardownHeightPx = (teardownMins / 60) * HOUR_HEIGHT_PX;
    const teardownTop = topPx + heightPx;
    const teardownVisibleBottom = Math.min(maxBottomPx, teardownTop + teardownHeightPx);
    const teardownVisibleHeight = Math.max(0, teardownVisibleBottom - teardownTop);

    const visualStart = setupVisibleHeight > 0 ? setupTop : topPx;
    const visualEnd = teardownVisibleHeight > 0 ? teardownTop + teardownVisibleHeight : topPx + heightPx;

    return {
      schedule,
      topPx,
      heightPx,
      setupTop,
      setupVisibleHeight,
      setupMins,
      teardownTop,
      teardownVisibleHeight,
      teardownMins,
      visualStart,
      visualEnd,
      colIndex: 0,
      colCount: 1,
    };
  });

  rawItems.sort((a, b) => a.visualStart - b.visualStart || b.visualEnd - a.visualEnd);

  // Cluster overlapping items so side-by-side events never hide each other
  const clusters: Array<typeof rawItems> = [];
  for (const item of rawItems) {
    const lastCluster = clusters[clusters.length - 1];
    if (!lastCluster) {
      clusters.push([item]);
      continue;
    }
    const clusterMaxEnd = Math.max(...lastCluster.map((c) => c.visualEnd));
    if (item.visualStart < clusterMaxEnd) {
      lastCluster.push(item);
    } else {
      clusters.push([item]);
    }
  }

  for (const cluster of clusters) {
    const colEnds: number[] = [];
    for (const item of cluster) {
      let placed = -1;
      for (let i = 0; i < colEnds.length; i++) {
        if (colEnds[i] <= item.visualStart) {
          placed = i;
          colEnds[i] = item.visualEnd;
          break;
        }
      }
      if (placed === -1) {
        placed = colEnds.length;
        colEnds.push(item.visualEnd);
      }
      item.colIndex = placed;
    }
    const colCount = Math.max(1, colEnds.length);
    for (const item of cluster) {
      item.colCount = colCount;
    }
  }

  return rawItems;
}

export default function CalendarPage() {
  const { user, isAuthenticated } = useAuth();
  const [venues, setVenues] = useState<VenueItem[]>([]);
  const [venuesLoaded, setVenuesLoaded] = useState(false);
  const [selectedVenueId, setSelectedVenueId] = useState<string>('ALL');
  const [venueHydrated, setVenueHydrated] = useState(false);

  const [allSchedules, setAllSchedules] = useState<ScheduleItem[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [scheduleError, setScheduleError] = useState<string>('');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);

  const [todayWita, setTodayWita] = useState(() => getWitaParts(new Date()));
  const [currentDate, setCurrentDate] = useState(() => {
    const t = getWitaParts(new Date());
    return new Date(t.year, t.month, 1);
  });
  const MAX_MONTHS_AHEAD = 12;

  // Tracking State
  const [trackCode, setTrackCode] = useState('');
  const [lastTrackedCode, setLastTrackedCode] = useState('');
  const [trackResult, setTrackResult] = useState<TrackingBookingData | null>(null);
  const [trackError, setTrackError] = useState('');
  const [isTracking, setIsTracking] = useState(false);

  const dailyPanelRef = useRef<HTMLDivElement>(null);

  const staffCta =
    isAuthenticated && user?.role && STAFF_DASHBOARD_CTA[user.role]
      ? STAFF_DASHBOARD_CTA[user.role]
      : null;

  // Hydration-safe initial read of ?venue= query param
  useEffect(() => {
    const q = getQueryParam('venue');
    if (q && q.trim()) {
      setSelectedVenueId(q.trim());
    }
    setVenueHydrated(true);
  }, []);

  // Keep WITA "today" updated if tab stays open across midnight
  useEffect(() => {
    const refreshToday = () => {
      const next = getWitaParts(new Date());
      setTodayWita((prev) =>
        prev.year === next.year && prev.month === next.month && prev.day === next.day ? prev : next
      );
    };
    const interval = setInterval(refreshToday, 60_000);
    window.addEventListener('focus', refreshToday);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', refreshToday);
    };
  }, []);

  const fetchVenues = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/venues'), { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.data)) {
        setVenues(data.data);
      }
    } catch (err) {
      console.error('Gagal memuat daftar fasilitas:', err);
    } finally {
      setVenuesLoaded(true);
    }
  }, []);

  const fetchSchedules = useCallback(async (venueId: string, silent = false) => {
    if (silent) {
      setIsRefreshing(true);
    } else {
      setLoadingSchedules(true);
    }
    try {
      const qs = venueId && venueId !== 'ALL' ? `?venue_id=${encodeURIComponent(venueId)}` : '';
      const res = await fetch(apiUrl(`/api/schedules/availability${qs}`), { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Gagal memuat kalender ketersediaan dari server.');
      }
      setAllSchedules(Array.isArray(data.data) ? data.data : []);
      setScheduleError('');
      setLastSyncedAt(new Date());
    } catch (err: unknown) {
      console.error('Gagal memuat jadwal:', err);
      if (!silent) {
        const message = err instanceof Error ? err.message : '';
        setScheduleError(message || 'Tidak dapat terhubung ke server. Silakan coba muat ulang.');
      }
    } finally {
      setLoadingSchedules(false);
      setIsRefreshing(false);
    }
  }, []);

  const refreshActiveTrack = useCallback(async (codeToRefresh: string) => {
    if (!codeToRefresh) return;
    try {
      const res = await fetch(apiUrl(`/api/bookings/track?code=${encodeURIComponent(codeToRefresh)}`), {
        cache: 'no-store',
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.data) setTrackResult(data.data);
      }
    } catch {
      // Silent background refresh failure
    }
  }, []);

  useEffect(() => {
    void fetchVenues();
  }, [fetchVenues]);

  // Reset invalid ?venue= query param once active venues are loaded
  useEffect(() => {
    if (!venuesLoaded || !venueHydrated) return;
    if (selectedVenueId !== 'ALL' && venues.length > 0 && !venues.some((v) => v.id === selectedVenueId)) {
      setSelectedVenueId('ALL');
      setQueryParams({ venue: null });
    }
  }, [venuesLoaded, venueHydrated, selectedVenueId, venues]);

  useEffect(() => {
    if (!venueHydrated) return;
    void fetchSchedules(selectedVenueId, false);
  }, [selectedVenueId, venueHydrated, fetchSchedules]);

  // Realtime sync: SSE events, cross-tab updates, focus/visibility revalidation, and 30s smart polling
  useEffect(() => {
    if (!venueHydrated) return;

    const triggerSilentSync = () => {
      void fetchVenues();
      void fetchSchedules(selectedVenueId, true);
      if (lastTrackedCode) {
        void refreshActiveTrack(lastTrackedCode);
      }
    };

    const unsubscribe = subscribeRealtimeSync((topic) => {
      if (topic === 'all' || topic === 'schedules' || topic === 'venues') {
        triggerSilentSync();
      }
    });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerSilentSync();
      }
    };

    const handleFocus = () => {
      triggerSilentSync();
    };

    const pollInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        triggerSilentSync();
      }
    }, 30_000);

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      unsubscribe();
      clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [venueHydrated, selectedVenueId, lastTrackedCode, fetchVenues, fetchSchedules, refreshActiveTrack]);

  // Close daily panel on Escape key
  useEffect(() => {
    if (!selectedDay) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedDay(null);
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [selectedDay]);

  const handleVenueChange = (nextVenueId: string) => {
    setSelectedVenueId(nextVenueId);
    setSelectedDay(null);
    setQueryParams({ venue: nextVenueId === 'ALL' ? null : nextVenueId });
  };

  const todayWitaStr = toYmd(todayWita.year, todayWita.month, todayWita.day);
  const targetYear = currentDate.getFullYear();
  const targetMonth = currentDate.getMonth();

  // Map every schedule across all WITA dates it spans (multi-day safe)
  const schedulesByDateMap = useMemo(() => {
    const map = new Map<string, ScheduleItem[]>();
    for (const schedule of allSchedules) {
      const spannedDates = getScheduleWitaDateRange(schedule);
      for (const dateStr of spannedDates) {
        const list = map.get(dateStr);
        if (list) {
          list.push(schedule);
        } else {
          map.set(dateStr, [schedule]);
        }
      }
    }
    return map;
  }, [allSchedules]);

  const handlePrevMonth = () => {
    setCurrentDate(new Date(targetYear, targetMonth - 1, 1));
    setSelectedDay(null);
  };

  const handleNextMonth = () => {
    setCurrentDate(new Date(targetYear, targetMonth + 1, 1));
    setSelectedDay(null);
  };

  const handleJumpToCurrentMonth = () => {
    setCurrentDate(new Date(todayWita.year, todayWita.month, 1));
    setSelectedDay(null);
  };

  const handleSelectDay = (day: number) => {
    setSelectedDay(day);
    requestAnimationFrame(() => {
      dailyPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const monthsDifference =
    (targetYear - todayWita.year) * 12 + targetMonth - todayWita.month;
  const isNextDisabled = monthsDifference >= MAX_MONTHS_AHEAD;
  const isPrevDisabled = monthsDifference <= 0;

  const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const firstDayOffset = new Date(targetYear, targetMonth, 1).getDay();
  const leadingEmptyDays = Array.from({ length: firstDayOffset }, (_, i) => i);
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const selectedDateStr = selectedDay ? toYmd(targetYear, targetMonth, selectedDay) : '';
  const isSelectedDayPast = Boolean(selectedDateStr && selectedDateStr < todayWitaStr);
  const selectedDaySchedules = useMemo(
    () => (selectedDateStr ? schedulesByDateMap.get(selectedDateStr) || [] : []),
    [selectedDateStr, schedulesByDateMap]
  );

  const fullDaySchedules = useMemo(
    () => selectedDaySchedules.filter(isFullDayBlock),
    [selectedDaySchedules]
  );
  const timedSchedules = useMemo(
    () => selectedDaySchedules.filter((s) => !isFullDayBlock(s)),
    [selectedDaySchedules]
  );
  const positionedTimedSchedules = useMemo(() => layoutTimedSchedules(timedSchedules), [timedSchedules]);

  // Determine whether the selected date is already fully occupied for booking
  const isSelectedDayFullyBooked = useMemo(() => {
    if (!selectedDay || fullDaySchedules.length === 0) return false;
    if (selectedVenueId !== 'ALL') {
      return fullDaySchedules.some((s) => s.venue_id === selectedVenueId);
    }
    if (venues.length > 0) {
      const blockedVenueIds = new Set(fullDaySchedules.map((s) => s.venue_id));
      return venues.every((v) => blockedVenueIds.has(v.id));
    }
    return true;
  }, [selectedDay, fullDaySchedules, selectedVenueId, venues]);

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = trackCode.trim();
    if (!cleaned) return;

    setIsTracking(true);
    setTrackError('');
    setTrackResult(null);

    try {
      const res = await fetch(apiUrl(`/api/bookings/track?code=${encodeURIComponent(cleaned)}`), {
        cache: 'no-store',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data?.data) {
        setTrackResult(data.data);
        setLastTrackedCode(cleaned);
      } else {
        setTrackError(data.error || 'Tiket tidak ditemukan.');
        setLastTrackedCode('');
      }
    } catch {
      setTrackError('Terjadi kesalahan jaringan. Pastikan koneksi Anda stabil lalu coba lagi.');
      setLastTrackedCode('');
    }
    setIsTracking(false);
  };

  const handleClearTracking = () => {
    setTrackCode('');
    setLastTrackedCode('');
    setTrackResult(null);
    setTrackError('');
  };

  const selectedVenueObj = venues.find((v) => v.id === selectedVenueId);
  const heroVenueTitle =
    selectedVenueObj?.name || (venues.length === 1 ? venues[0].name : 'Baruga A.P. Pettarani');

  const buildBookingHref = (dateStr?: string) => {
    const params = new URLSearchParams();
    if (selectedVenueId !== 'ALL') params.set('venue', selectedVenueId);
    if (dateStr) params.set('date', dateStr);
    const qs = params.toString();
    return qs ? `/booking?${qs}` : '/booking';
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12">
      {/* Hero Section */}
      <div className="text-center mb-12 sm:mb-14 relative">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-3/4 h-32 bg-blue-600/20 blur-[100px] -z-10 rounded-full" />
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold mb-4 tracking-tight">
          Cek Ketersediaan <br className="hidden md:block" />
          <span className="premium-text-gradient">{heroVenueTitle}</span>
        </h1>
        <p className="text-slate-400 max-w-2xl mx-auto text-base sm:text-lg">
          Sistem informasi reservasi fasilitas terintegrasi. Pastikan jadwal kegiatan Anda dan
          gladi resik tersedia sebelum mengajukan permohonan.
        </p>

        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4">
          {staffCta ? (
            <Link
              href={staffCta.href}
              className="premium-gradient px-8 py-3.5 rounded-full text-white font-bold shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 hover:-translate-y-0.5 transition-all inline-flex items-center gap-2"
            >
              {staffCta.label}
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M10.293 3.293a1 1 0 011.414 0l6 6a1 1 0 010 1.414l-6 6a1 1 0 01-1.414-1.414L14.586 11H3a1 1 0 110-2h11.586l-4.293-4.293a1 1 0 010-1.414z"
                  clipRule="evenodd"
                />
              </svg>
            </Link>
          ) : (
            <Link
              href={buildBookingHref()}
              className="premium-gradient px-8 py-3.5 rounded-full text-white font-bold shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 hover:-translate-y-0.5 transition-all inline-flex items-center gap-2"
            >
              Mulai Pengajuan Baru
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M10.293 3.293a1 1 0 011.414 0l6 6a1 1 0 010 1.414l-6 6a1 1 0 01-1.414-1.414L14.586 11H3a1 1 0 110-2h11.586l-4.293-4.293a1 1 0 010-1.414z"
                  clipRule="evenodd"
                />
              </svg>
            </Link>
          )}
        </div>

        {/* Cek Status Pengajuan (Quick Tracking) */}
        <div className="max-w-2xl mx-auto mt-10 bg-slate-900/60 backdrop-blur-md p-5 sm:p-6 rounded-3xl border border-slate-700/50 shadow-2xl">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-base sm:text-lg font-semibold text-white text-left flex items-center gap-2">
              <svg className="w-5 h-5 text-blue-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              Lacak Status Pengajuan
            </h3>
            {(trackResult || trackError || trackCode) && (
              <button
                type="button"
                onClick={handleClearTracking}
                className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                Bersihkan
              </button>
            )}
          </div>

          <form onSubmit={handleTrack} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              aria-label="ID Tiket atau Nomor Surat"
              placeholder="ID Tiket (BRG-...) atau Nomor Surat (001/UN...)"
              className="flex-grow bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-sm sm:text-base text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
              value={trackCode}
              onChange={(e) => {
                const val = e.target.value;
                setTrackCode(val);
                if (trackError) setTrackError('');
                if (!val.trim()) {
                  setTrackResult(null);
                  setLastTrackedCode('');
                }
              }}
            />
            <button
              type="submit"
              disabled={isTracking || !trackCode.trim()}
              className="bg-blue-600 hover:bg-blue-500 px-6 py-3 rounded-xl font-medium text-white transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap flex items-center justify-center min-w-[128px] cursor-pointer"
            >
              {isTracking ? (
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                'Lacak Tiket'
              )}
            </button>
          </form>

          {trackError && (
            <div className="mt-3 p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-red-300 text-xs sm:text-sm text-left">
              {trackError}
            </div>
          )}

          {/* Stepper Result */}
          {trackResult && (
            <div className="mt-6 pt-6 border-t border-slate-700/50 text-left">
              <TrackingStepper result={trackResult} compact />
              <div className="flex justify-center">
                <Link
                  href={`/track/${encodeURIComponent(trackResult.booking_code)}`}
                  className="text-xs font-semibold text-blue-400 hover:text-blue-300 underline underline-offset-4"
                >
                  Buka Halaman Pelacakan Lengkap →
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Calendar Interface */}
      <div id="kalender" className="glass-card rounded-2xl p-4 sm:p-6 md:p-8 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-red-500/10 blur-[80px] -z-10 rounded-full" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between mb-5 gap-4">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={handlePrevMonth}
              disabled={isPrevDisabled}
              aria-label="Bulan sebelumnya"
              title={isPrevDisabled ? 'Sudah berada di bulan berjalan' : 'Bulan sebelumnya'}
              className="p-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-slate-300 cursor-pointer"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h2 className="text-xl sm:text-2xl font-bold min-w-[180px] sm:min-w-[210px] whitespace-nowrap text-center">
              {currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })}
            </h2>
            <button
              type="button"
              onClick={handleNextMonth}
              disabled={isNextDisabled}
              aria-label="Bulan berikutnya"
              title={isNextDisabled ? 'Batas pratinjau maksimal 12 bulan ke depan' : 'Bulan berikutnya'}
              className="p-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-slate-300 cursor-pointer"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
            {monthsDifference !== 0 && (
              <button
                type="button"
                onClick={handleJumpToCurrentMonth}
                className="px-3 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-xs font-semibold text-blue-300 transition-colors cursor-pointer"
              >
                Bulan Ini
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <label htmlFor="venue-filter" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Fasilitas:
            </label>
            <select
              id="venue-filter"
              value={selectedVenueId}
              onChange={(e) => handleVenueChange(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none max-w-full"
            >
              <option value="ALL">
                {venues.length > 1
                  ? `Semua Fasilitas (${venues.length} Ruangan)`
                  : venues.length === 1
                    ? `Semua Fasilitas (${venues[0].name})`
                    : 'Semua Fasilitas'}
              </option>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} {v.capacity ? `(Kap. ${v.capacity.toLocaleString('id-ID')})` : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                void fetchVenues();
                void fetchSchedules(selectedVenueId, true);
              }}
              disabled={isRefreshing || loadingSchedules}
              title="Segarkan data kalender"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <svg
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-blue-400' : 'text-slate-300'}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
              <span>Segarkan</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 mb-6 text-xs sm:text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full bg-slate-700 border border-slate-500/40" />
              <span>Tersedia</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full bg-yellow-500" />
              <span>Menunggu Persetujuan</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full bg-sky-400" />
              <span>Sesi Parsial / Gladi</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full bg-red-500" />
              <span>Telah Dipesan (Penuh)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full bg-purple-500" />
              <span>Blokir Institusi</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-400">
              <div className="w-3 h-3 rounded-full bg-slate-800 border border-slate-700 opacity-50" />
              <span>Tanggal Berlalu</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
            <span>Klik tanggal untuk rincian jadwal harian (WITA).</span>
            {lastSyncedAt && (
              <span className="inline-flex items-center gap-1.5 text-emerald-400/90 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live · {formatWitaTime(lastSyncedAt)} WITA
              </span>
            )}
          </div>
        </div>

        {selectedVenueId === 'ALL' && venues.length > 1 && (
          <div className="mb-5 px-4 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200">
            Menampilkan jadwal gabungan dari {venues.length} fasilitas aktif. Pilih fasilitas tertentu di dropdown atas untuk mengecek ketersediaan ruangan spesifik.
          </div>
        )}

        {monthsDifference > 6 && (
          <div className="mb-5 px-4 py-2.5 rounded-xl bg-purple-500/10 border border-purple-500/30 text-xs text-purple-200">
            Menampilkan pratinjau kalender & blokir agenda institusi hingga 12 bulan ke depan. Pengajuan peminjaman umum/fakultas tetap mengikuti batas waktu maksimal per kategori akun.
          </div>
        )}

        {scheduleError ? (
          <div className="py-12 px-6 rounded-xl bg-red-500/10 border border-red-500/30 text-center space-y-3">
            <p className="text-red-300 font-semibold">Gagal Memuat Data Ketersediaan</p>
            <p className="text-xs sm:text-sm text-slate-300 max-w-md mx-auto">{scheduleError}</p>
            <button
              type="button"
              onClick={() => void fetchSchedules(selectedVenueId, false)}
              className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Coba Muat Ulang
            </button>
          </div>
        ) : loadingSchedules ? (
          <div className="py-16 flex flex-col items-center justify-center text-slate-400 text-sm gap-3">
            <span className="w-7 h-7 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            Memuat kalender ketersediaan...
          </div>
        ) : (
          <>
            <div className="grid grid-cols-7 gap-1.5 sm:gap-2 md:gap-4 text-center mb-3 sm:mb-4 text-xs sm:text-sm text-slate-400 font-medium">
              <div>Min</div>
              <div>Sen</div>
              <div>Sel</div>
              <div>Rab</div>
              <div>Kam</div>
              <div>Jum</div>
              <div>Sab</div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 sm:gap-2 md:gap-4">
              {leadingEmptyDays.map((emptyIdx) => (
                <div key={`empty-${emptyIdx}`} className="aspect-square rounded-xl p-1 sm:p-2" />
              ))}

              {days.map((day) => {
                const dateStr = toYmd(targetYear, targetMonth, day);
                const isToday = dateStr === todayWitaStr;
                const isPast = dateStr < todayWitaStr;
                const daySchedules = schedulesByDateMap.get(dateStr) || [];

                const hasInstitution = daySchedules.some(
                  (s) => s.status === 'confirmed' && isInstitutionSchedule(s)
                );
                const hasFullBooked = daySchedules.some(
                  (s) => s.status === 'confirmed' && !isInstitutionSchedule(s) && isFullDayBlock(s)
                );
                const hasPartialConfirmed = daySchedules.some(
                  (s) => s.status === 'confirmed' && !isInstitutionSchedule(s) && !isFullDayBlock(s)
                );
                const hasPending = daySchedules.some(
                  (s) => s.status === 'locked' || s.status === 'locked_temporary'
                );

                let statusClass = isPast
                  ? 'bg-slate-900/50 border-slate-800/80 hover:border-slate-600 text-slate-500'
                  : 'bg-slate-800/50 border-slate-700 hover:bg-slate-700 hover:border-slate-500 text-slate-200';

                if (hasInstitution) {
                  statusClass = `bg-purple-950/55 border-purple-700/60 hover:border-purple-400 text-purple-200 ${
                    isPast ? 'opacity-65' : ''
                  }`;
                } else if (hasFullBooked) {
                  statusClass = `bg-red-950/45 border-red-900/60 hover:border-red-500/70 text-red-300 ${
                    isPast ? 'opacity-65' : ''
                  }`;
                } else if (hasPartialConfirmed) {
                  statusClass = `bg-sky-950/45 border-sky-600/55 hover:border-sky-400 text-sky-200 ${
                    isPast ? 'opacity-65' : ''
                  }`;
                } else if (hasPending) {
                  statusClass = `bg-yellow-950/45 border-yellow-800/60 hover:border-yellow-500/70 text-yellow-300 ${
                    isPast ? 'opacity-65' : ''
                  }`;
                }

                const statusLabel = hasInstitution
                  ? 'Blokir Institusi'
                  : hasFullBooked
                    ? 'Telah Dipesan (Penuh)'
                    : hasPartialConfirmed
                      ? 'Sesi Parsial / Gladi'
                      : hasPending
                        ? 'Menunggu Persetujuan'
                        : isPast
                          ? 'Tanggal Berlalu'
                          : 'Tersedia';

                return (
                  <button
                    type="button"
                    key={day}
                    onClick={() => handleSelectDay(day)}
                    aria-label={`${day} ${currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })} — ${statusLabel}`}
                    title={`${day} ${currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })} · ${statusLabel}${daySchedules.length > 0 ? ` (${daySchedules.length} agenda)` : ''}`}
                    className={`aspect-square rounded-xl border flex flex-col items-center justify-center relative transition-all cursor-pointer p-1 ${statusClass} ${
                      selectedDay === day ? 'ring-2 sm:ring-4 ring-blue-500 border-transparent z-10 scale-[1.03]' : ''
                    } ${isToday && selectedDay !== day ? 'ring-1 ring-blue-400/70' : ''}`}
                  >
                    <span className="text-sm sm:text-lg md:text-xl font-semibold leading-none">{day}</span>
                    {isToday && (
                      <span className="text-[8px] sm:text-[9px] uppercase tracking-wider font-bold text-blue-400 mt-0.5 leading-none">
                        Hari Ini
                      </span>
                    )}
                    {!isToday && daySchedules.length > 0 && (
                      <div className="flex items-center gap-0.5 mt-1">
                        {hasInstitution && <span className="w-1.5 h-1.5 rounded-full bg-purple-400" />}
                        {hasFullBooked && <span className="w-1.5 h-1.5 rounded-full bg-red-400" />}
                        {hasPartialConfirmed && <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />}
                        {hasPending && <span className="w-1.5 h-1.5 rounded-full bg-yellow-400" />}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Daily View Timeline */}
      {selectedDay && (
        <div
          ref={dailyPanelRef}
          className="mt-8 glass-card rounded-2xl p-5 sm:p-6 md:p-8 animate-in fade-in slide-in-from-top-4 duration-300"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl sm:text-2xl font-bold text-white">
                  Jadwal Harian: {selectedDay} {currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })}
                </h2>
                {isSelectedDayPast && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-800 text-slate-400 border border-slate-700">
                    Tanggal Berlalu
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {selectedVenueObj
                  ? `Menampilkan jadwal untuk ${selectedVenueObj.name} (Zona Waktu: WITA)`
                  : 'Menampilkan seluruh fasilitas aktif (Zona Waktu: WITA)'}
              </p>
            </div>

            <div className="flex items-center gap-2 self-start">
              {!staffCta && !isSelectedDayPast && !isSelectedDayFullyBooked && (
                <Link
                  href={buildBookingHref(selectedDateStr)}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  Ajukan Reservasi →
                </Link>
              )}
              {!staffCta && !isSelectedDayPast && isSelectedDayFullyBooked && (
                <span className="px-3.5 py-2 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-semibold">
                  Jadwal Penuh pada Tanggal Ini
                </span>
              )}
              <button
                type="button"
                onClick={() => setSelectedDay(null)}
                aria-label="Tutup rincian jadwal harian"
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {selectedDaySchedules.length === 0 ? (
            isSelectedDayPast ? (
              <div className="py-10 px-6 rounded-xl bg-slate-900/60 border border-slate-700/70 text-center">
                <p className="text-slate-300 font-semibold mb-1">Tidak Ada Riwayat Agenda</p>
                <p className="text-xs text-slate-400">
                  Tanggal {selectedDay} {currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })} sudah berlalu dan tidak dapat diajukan reservasi baru.
                </p>
              </div>
            ) : (
              <div className="py-10 px-6 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-center">
                <p className="text-emerald-300 font-semibold mb-1">Slot Waktu Tersedia Sepenuhnya</p>
                <p className="text-xs text-slate-400">
                  Belum ada pengajuan maupun blokir institusi pada tanggal {selectedDay}{' '}
                  {currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })}.
                </p>
              </div>
            )
          ) : (
            <>
              {/* Full-day summary cards */}
              {fullDaySchedules.length > 0 && (
                <div className="space-y-3 mb-6">
                  {fullDaySchedules.map((schedule, idx) => {
                    const isInstitution = isInstitutionSchedule(schedule);
                    const isPending = schedule.status !== 'confirmed';
                    return (
                      <div
                        key={`full-${schedule.id || idx}`}
                        className={`rounded-xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          isInstitution
                            ? 'bg-purple-600/25 border-purple-400/50 text-purple-100'
                            : isPending
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                              : 'bg-red-500/25 border-red-400/50 text-red-100'
                        }`}
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className="text-[11px] uppercase tracking-wider font-bold px-2.5 py-0.5 rounded-full bg-slate-950/60 border border-white/15">
                              {isInstitution
                                ? getQuickBlockLabel(schedule)
                                : isPending
                                  ? 'Menunggu Persetujuan (Blokir Sementara)'
                                  : 'Dikonfirmasi · Eksklusif 1 Hari Penuh'}
                            </span>
                            {schedule.venue?.name && (
                              <span className="text-xs font-semibold text-indigo-200">
                                🏛️ {schedule.venue.name}
                              </span>
                            )}
                          </div>
                          <h3 className="font-bold text-white text-base sm:text-lg">
                            {schedule.booking?.event_name || 'Acara Hari H'}
                          </h3>
                          {schedule.booking?.actual_event_start &&
                            schedule.booking?.actual_event_end &&
                            !isInstitution && (
                              <p className="text-xs opacity-90 mt-0.5">
                                Jam acara utama: {schedule.booking.actual_event_start}–
                                {schedule.booking.actual_event_end} WITA
                              </p>
                            )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {positionedTimedSchedules.length > 0 && (
                <>
                  <div className="flex flex-wrap gap-4 sm:gap-6 mb-6 text-xs sm:text-sm">
                    <div className="flex items-center gap-2">
                      <div className="w-3.5 h-3.5 bg-sky-500 rounded" />
                      <span>Terkonfirmasi (Gladi / Sesi Jam)</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-3.5 h-3.5 bg-amber-500 rounded" />
                      <span>Menunggu Persetujuan</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-3.5 h-3.5 bg-purple-600 rounded" />
                      <span>Blokir Institusi (Jam Khusus)</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div
                        className="w-3.5 h-3.5 rounded"
                        style={{
                          backgroundImage:
                            'repeating-linear-gradient(45deg, #3b82f6 0, #3b82f6 2px, transparent 2px, transparent 6px)',
                        }}
                      />
                      <span>Logistik / Sterilisasi</span>
                    </div>
                  </div>

                  <div className="relative border-l-2 border-slate-700 ml-14 sm:ml-16 mt-4 mb-4">
                    {Array.from(
                      { length: TIMELINE_END_HOUR - TIMELINE_START_HOUR },
                      (_, i) => i + TIMELINE_START_HOUR
                    ).map((hour) => (
                      <div key={hour} className="relative h-16 border-t border-slate-800">
                        <span className="absolute -left-14 sm:-left-16 -top-2.5 text-slate-400 font-mono text-[11px] sm:text-xs">
                          {hour.toString().padStart(2, '0')}:00
                        </span>
                      </div>
                    ))}
                    <div className="relative h-0 border-t border-slate-800">
                      <span className="absolute -left-14 sm:-left-16 -top-2.5 text-slate-400 font-mono text-[11px] sm:text-xs">
                        {TIMELINE_END_HOUR.toString().padStart(2, '0')}:00
                      </span>
                    </div>

                    {positionedTimedSchedules.map((item, idx) => {
                      const { schedule } = item;
                      const isInstitution = isInstitutionSchedule(schedule);
                      const isPending = schedule.status !== 'confirmed';
                      const widthPct = 100 / item.colCount;
                      const leftPct = item.colIndex * widthPct;
                      const colStyle: React.CSSProperties = {
                        left: `calc(${leftPct}% + 0.5rem)`,
                        width: `calc(${widthPct}% - 1rem)`,
                      };

                      return (
                        <React.Fragment key={schedule.id || idx}>
                          {item.setupVisibleHeight > 0 && (
                            <div
                              className="absolute border border-blue-500/30 rounded-t-lg opacity-80 flex items-center justify-center overflow-hidden px-1"
                              style={{
                                ...colStyle,
                                top: `${item.setupTop}px`,
                                height: `${item.setupVisibleHeight}px`,
                                backgroundImage:
                                  'repeating-linear-gradient(45deg, #1e3a8a 0, #1e3a8a 2px, transparent 2px, transparent 6px)',
                              }}
                            >
                              <span className="text-[10px] uppercase font-bold text-blue-200 tracking-wider truncate">
                                Persiapan Logistik ({item.setupMins}m)
                              </span>
                            </div>
                          )}

                          <div
                            className={`absolute px-2.5 sm:px-3 py-1.5 shadow-lg flex flex-col justify-center overflow-hidden z-10 border ${
                              isInstitution
                                ? 'bg-purple-600/90 border-purple-400 shadow-purple-500/20'
                                : isPending
                                  ? 'bg-amber-600/90 border-amber-400 shadow-amber-500/20'
                                  : 'bg-sky-600/90 border-sky-400 shadow-sky-500/20'
                            } ${item.setupVisibleHeight > 0 ? '' : 'rounded-t-lg'} ${
                              item.teardownVisibleHeight > 0 ? '' : 'rounded-b-lg'
                            }`}
                            style={{
                              ...colStyle,
                              top: `${item.topPx}px`,
                              height: `${item.heightPx}px`,
                            }}
                          >
                            <h4 className="font-bold text-white text-xs sm:text-sm leading-tight truncate">
                              {isInstitution
                                ? `${getQuickBlockLabel(schedule)}: `
                                : isPending
                                  ? 'Pending · '
                                  : schedule.usage_type === 'gladi_timeslot'
                                    ? 'Gladi Resik: '
                                    : ''}
                              {schedule.booking?.event_name}
                              {schedule.venue?.name ? ` (${schedule.venue.name})` : ''}
                            </h4>
                            <span className="text-[11px] sm:text-xs text-white/90 truncate">
                              {formatWitaTime(schedule.start_time)}–{formatWitaTime(schedule.end_time)} WITA
                            </span>
                          </div>

                          {item.teardownVisibleHeight > 0 && (
                            <div
                              className="absolute border border-blue-500/30 rounded-b-lg opacity-80 flex items-center justify-center overflow-hidden px-1"
                              style={{
                                ...colStyle,
                                top: `${item.teardownTop}px`,
                                height: `${item.teardownVisibleHeight}px`,
                                backgroundImage:
                                  'repeating-linear-gradient(45deg, #1e3a8a 0, #1e3a8a 2px, transparent 2px, transparent 6px)',
                              }}
                            >
                              <span className="text-[10px] uppercase font-bold text-blue-200 tracking-wider truncate">
                                Sterilisasi Ruangan ({item.teardownMins}m)
                              </span>
                            </div>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
