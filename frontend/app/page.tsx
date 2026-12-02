'use client';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import { getQueryParam, setQueryParams } from '@/utils/urlState';

interface VenueItem {
  id: string;
  name: string;
  capacity?: number;
}

const QUICK_BLOCK_LABELS: Record<string, string> = {
  VIP_EVENT: 'Agenda Resmi / VVIP',
  MAINTENANCE: 'Pemeliharaan / Renovasi',
  SECURITY: 'Sterilisasi / Keamanan',
  HOLIDAY: 'Hari Libur / Tutup Operasional',
};

function parseQuickBlockCategoryLabel(description?: string | null): string {
  const match = description?.match(/^\[KATEGORI:(VIP_EVENT|MAINTENANCE|SECURITY|HOLIDAY)\]/);
  return (match && QUICK_BLOCK_LABELS[match[1]]) || 'Agenda Resmi Institusi';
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

export default function CalendarPage() {
  const [venues, setVenues] = useState<VenueItem[]>([]);
  const [selectedVenueId, setSelectedVenueId] = useState<string>(() => {
    const q = getQueryParam('venue');
    return q && q.trim() ? q.trim() : 'ALL';
  });
  const [allSchedules, setAllSchedules] = useState<any[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(true);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);

  const todayWita = useMemo(() => getWitaParts(new Date()), []);
  const [currentDate, setCurrentDate] = useState(() => new Date(todayWita.year, todayWita.month, 1));
  const MAX_MONTHS_AHEAD = 12;

  // Tracking State
  const [trackCode, setTrackCode] = useState('');
  const [trackResult, setTrackResult] = useState<any | null>(null);
  const [trackError, setTrackError] = useState('');
  const [isTracking, setIsTracking] = useState(false);

  // Load active venues once
  useEffect(() => {
    fetch(apiUrl('/api/venues'))
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data?.data)) {
          setVenues(data.data);
        }
      })
      .catch((err) => console.error('Gagal memuat daftar fasilitas:', err));
  }, []);

  const fetchSchedules = useCallback(async (venueId: string) => {
    setLoadingSchedules(true);
    try {
      const qs = venueId && venueId !== 'ALL' ? `?venue_id=${encodeURIComponent(venueId)}` : '';
      const res = await fetch(apiUrl(`/api/schedules/availability${qs}`), { cache: 'no-store' });
      const data = await res.json();
      setAllSchedules(data.data || []);
    } catch (err) {
      console.error('Gagal memuat jadwal:', err);
    } finally {
      setLoadingSchedules(false);
    }
  }, []);

  useEffect(() => {
    fetchSchedules(selectedVenueId);
  }, [selectedVenueId, fetchSchedules]);

  const handleVenueChange = (nextVenueId: string) => {
    setSelectedVenueId(nextVenueId);
    setSelectedDay(null);
    setQueryParams({ venue: nextVenueId === 'ALL' ? null : nextVenueId });
  };

  const { bookedDays, pendingDays, institutionDays } = useMemo(() => {
    const booked = new Set<number>();
    const pending = new Set<number>();
    const institution = new Set<number>();
    const targetMonth = currentDate.getMonth();
    const targetYear = currentDate.getFullYear();

    allSchedules.forEach((schedule: any) => {
      const wita = getWitaParts(schedule.start_time);
      if (wita.month === targetMonth && wita.year === targetYear) {
        const isInstitution = Boolean(schedule.booking?.booking_code?.startsWith('VIP-'));
        if (schedule.status === 'confirmed') {
          if (isInstitution) {
            institution.add(wita.day);
          } else {
            booked.add(wita.day);
          }
        } else if (schedule.status === 'locked' || schedule.status === 'locked_temporary') {
          pending.add(wita.day);
        }
      }
    });

    return {
      bookedDays: booked,
      pendingDays: pending,
      institutionDays: institution,
    };
  }, [allSchedules, currentDate]);

  const handlePrevMonth = () => {
    const newDate = new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1);
    setCurrentDate(newDate);
    setSelectedDay(null);
  };

  const handleNextMonth = () => {
    const newDate = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1);
    setCurrentDate(newDate);
    setSelectedDay(null);
  };

  const monthsDifference =
    (currentDate.getFullYear() - todayWita.year) * 12 + currentDate.getMonth() - todayWita.month;
  const isNextDisabled = monthsDifference >= MAX_MONTHS_AHEAD;
  const isPrevDisabled = monthsDifference <= 0;

  const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const firstDayOffset = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();
  const leadingEmptyDays = Array.from({ length: firstDayOffset }, (_, i) => i);
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const getSchedulesForDay = (day: number) => {
    return allSchedules.filter((s) => {
      const wita = getWitaParts(s.start_time);
      return (
        wita.day === day &&
        wita.month === currentDate.getMonth() &&
        wita.year === currentDate.getFullYear()
      );
    });
  };

  const selectedDaySchedules = selectedDay ? getSchedulesForDay(selectedDay) : [];
  const fullDaySchedules = selectedDaySchedules.filter((schedule) => {
    const isInstitution = Boolean(schedule.booking?.booking_code?.startsWith('VIP-'));
    const isCustomQuickBlock =
      isInstitution &&
      schedule.booking?.actual_event_start &&
      schedule.booking?.actual_event_end &&
      !(schedule.booking.actual_event_start === '00:01' && schedule.booking.actual_event_end === '23:59');
    return schedule.usage_type === 'main_event_fullday' && !isCustomQuickBlock;
  });
  const timedSchedules = selectedDaySchedules.filter((s) => !fullDaySchedules.includes(s));

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = trackCode.trim();
    if (!cleaned) return;

    setIsTracking(true);
    setTrackError('');
    setTrackResult(null);

    try {
      const res = await fetch(apiUrl(`/api/bookings/track?code=${encodeURIComponent(cleaned)}`));
      const data = await res.json();

      if (res.ok) {
        setTrackResult(data.data);
      } else {
        setTrackError(data.error || 'Tiket tidak ditemukan.');
      }
    } catch {
      setTrackError('Terjadi kesalahan jaringan.');
    }
    setIsTracking(false);
  };

  const trackVenues: string[] = trackResult?.schedules
    ? Array.from(
        new Set(
          trackResult.schedules
            .map((s: any) => s?.venue?.name)
            .filter((name: unknown): name is string => typeof name === 'string' && name.length > 0)
        )
      )
    : [];

  const isTrackPending =
    trackResult?.status === 'pending' ||
    trackResult?.status === 'pending_reschedule' ||
    trackResult?.status === 'draft';

  const selectedVenueObj = venues.find((v) => v.id === selectedVenueId);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      {/* Hero Section */}
      <div className="text-center mb-14 relative">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-3/4 h-32 bg-blue-600/20 blur-[100px] -z-10 rounded-full" />
        <h1 className="text-4xl md:text-5xl font-extrabold mb-4 tracking-tight">
          Cek Ketersediaan <br className="hidden md:block" />
          <span className="premium-text-gradient">Baruga A.P. Pettarani</span>
        </h1>
        <p className="text-slate-400 max-w-2xl mx-auto text-lg">
          Sistem informasi reservasi fasilitas terintegrasi. Pastikan jadwal kegiatan Anda dan
          gladi resik tersedia sebelum mengajukan permohonan.
        </p>
        <div className="mt-8 flex flex-col md:flex-row items-center justify-center gap-4">
          <Link
            href={selectedVenueId !== 'ALL' ? `/booking?venue=${encodeURIComponent(selectedVenueId)}` : '/booking'}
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
        </div>

        {/* Cek Status Pengajuan (Quick Tracking) */}
        <div className="max-w-2xl mx-auto mt-10 bg-slate-900/60 backdrop-blur-md p-6 rounded-3xl border border-slate-700/50 shadow-2xl">
          <h3 className="text-lg font-semibold text-white mb-4 text-left flex items-center gap-2">
            <svg className="w-5 h-5 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            Lacak Status Pengajuan
          </h3>
          <form onSubmit={handleTrack} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              placeholder="ID Tiket (BRG-...) atau Nomor Surat (001/UN...)"
              className="flex-grow bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
              value={trackCode}
              onChange={(e) => setTrackCode(e.target.value)}
            />
            <button
              type="submit"
              disabled={isTracking || !trackCode.trim()}
              className="bg-blue-600 hover:bg-blue-500 px-6 py-3 rounded-xl font-medium text-white transition-all disabled:opacity-50 whitespace-nowrap flex items-center justify-center min-w-[120px]"
            >
              {isTracking ? (
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
              ) : (
                'Lacak Tiket'
              )}
            </button>
          </form>

          {trackError && <p className="text-red-400 text-sm text-left mt-3">{trackError}</p>}

          {/* Stepper Result */}
          {trackResult && (
            <div className="mt-8 pt-6 border-t border-slate-700/50 text-left">
              <div className="flex flex-col items-center mb-6 text-center">
                <span className="text-xs text-slate-400 mb-1">Hasil Pelacakan untuk:</span>
                <span className="text-xl font-mono font-bold text-blue-400">{trackResult.booking_code}</span>
                {trackResult.nomor_surat && (
                  <span className="text-xs font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-0.5 rounded-full mt-1">
                    No. Surat: {trackResult.nomor_surat}
                  </span>
                )}
                <span className="text-md font-semibold text-white mt-2">{trackResult.event_name}</span>
                {trackVenues.length > 0 && (
                  <span className="text-xs text-indigo-300 mt-1">🏛️ {trackVenues.join(', ')}</span>
                )}
                <span className="text-xs text-slate-500 mt-1">
                  Diajukan pada {formatWitaDate(trackResult.created_at)}
                </span>
              </div>

              <div className="relative mb-8 mt-4 w-full">
                <div className="flex justify-between relative z-10 w-full">
                  {/* Step 1 */}
                  <div className="flex flex-col items-center flex-1 relative">
                    <div className="absolute top-5 left-[50%] w-full h-1 bg-slate-700 -z-10 rounded-r-full"></div>
                    <div
                      className="absolute top-5 left-[50%] h-1 bg-blue-500 -z-10 rounded-r-full transition-all duration-700"
                      style={{ width: trackResult.status === 'draft' ? '0%' : '100%' }}
                    ></div>
                    <div className="w-10 h-10 rounded-full bg-blue-500 text-white flex items-center justify-center font-bold shadow-[0_0_15px_rgba(59,130,246,0.5)] mb-2 border-4 border-slate-900">
                      1
                    </div>
                    <span className="text-xs font-medium text-blue-400 text-center whitespace-nowrap">
                      {trackResult.status === 'draft' ? 'Draft (Belum Final)' : 'Diajukan'}
                    </span>
                  </div>

                  {/* Step 2 */}
                  <div className="flex flex-col items-center flex-1 relative">
                    <div className="absolute top-5 left-[50%] w-full h-1 bg-slate-700 -z-10 rounded-r-full"></div>
                    <div
                      className="absolute top-5 left-[50%] h-1 bg-blue-500 -z-10 rounded-r-full transition-all duration-700"
                      style={{ width: isTrackPending ? '0%' : '100%' }}
                    ></div>
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-bold mb-2 border-4 border-slate-900 transition-colors ${
                        isTrackPending
                          ? 'bg-slate-800 text-blue-400 border-blue-500/30'
                          : 'bg-blue-500 text-white shadow-[0_0_15px_rgba(59,130,246,0.5)]'
                      }`}
                    >
                      2
                    </div>
                    <span
                      className={`text-xs font-medium text-center whitespace-nowrap ${
                        isTrackPending ? 'text-blue-300' : 'text-blue-400'
                      }`}
                    >
                      {trackResult.status === 'pending_reschedule' ? 'Verifikasi Reschedule' : 'Verifikasi Kasubdit'}
                    </span>
                  </div>

                  {/* Step 3 */}
                  <div className="flex flex-col items-center flex-1 relative">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-bold mb-2 border-4 border-slate-900 transition-colors ${
                        trackResult.status === 'approved'
                          ? 'bg-green-500 text-white shadow-[0_0_15px_rgba(34,197,94,0.5)] border-green-500/20'
                          : trackResult.status === 'rejected'
                            ? 'bg-red-500 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)] border-red-500/20'
                            : trackResult.status === 'revoked'
                              ? 'bg-purple-500 text-white shadow-[0_0_15px_rgba(168,85,247,0.5)] border-purple-500/20'
                              : 'bg-slate-800 text-slate-500'
                      }`}
                    >
                      {trackResult.status === 'approved' ||
                      trackResult.status === 'rejected' ||
                      trackResult.status === 'revoked'
                        ? '3'
                        : '?'}
                    </div>
                    <span
                      className={`text-xs font-medium text-center whitespace-nowrap ${
                        trackResult.status === 'approved'
                          ? 'text-green-400'
                          : trackResult.status === 'rejected'
                            ? 'text-red-400'
                            : trackResult.status === 'revoked'
                              ? 'text-purple-400'
                              : 'text-slate-500'
                      }`}
                    >
                      {trackResult.status === 'approved'
                        ? 'Disetujui'
                        : trackResult.status === 'rejected'
                          ? 'Ditolak'
                          : trackResult.status === 'revoked'
                            ? 'Dicabut'
                            : 'Keputusan'}
                    </span>
                  </div>
                </div>
              </div>

              {trackResult.admin_notes && (
                <div
                  className={`p-3.5 rounded-xl text-xs mb-4 ${
                    trackResult.status === 'rejected'
                      ? 'bg-red-500/10 text-red-200 border border-red-500/25'
                      : trackResult.status === 'revoked'
                        ? 'bg-purple-500/10 text-purple-200 border border-purple-500/25'
                        : 'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}
                >
                  <strong className="block mb-0.5">
                    {trackResult.status === 'rejected'
                      ? 'Alasan Penolakan:'
                      : trackResult.status === 'revoked'
                        ? 'Alasan Pencabutan Izin:'
                        : 'Catatan:'}
                  </strong>
                  {trackResult.admin_notes}
                </div>
              )}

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
      <div className="glass-card rounded-2xl p-6 md:p-8 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-red-500/10 blur-[80px] -z-10 rounded-full" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between mb-6 gap-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={handlePrevMonth}
              disabled={isPrevDisabled}
              className="p-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-slate-300"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h2 className="text-2xl font-bold min-w-[220px] whitespace-nowrap text-center">
              {currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })}
            </h2>
            <button
              type="button"
              onClick={handleNextMonth}
              disabled={isNextDisabled}
              className="p-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-slate-300"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="venue-filter" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Fasilitas:
            </label>
            <select
              id="venue-filter"
              value={selectedVenueId}
              onChange={(e) => handleVenueChange(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none"
            >
              <option value="ALL">Semua Fasilitas (Gabungan)</option>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} {v.capacity ? `(Kap. ${v.capacity.toLocaleString('id-ID')})` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 mb-6 text-sm">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-slate-700"></div> Tersedia
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-yellow-500"></div> Menunggu Persetujuan
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-red-500"></div> Telah Dipesan
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-purple-500"></div> Blokir Institusi
            </div>
          </div>
          <span className="text-xs text-slate-400">
            Klik tanggal mana saja untuk melihat rincian jadwal harian (Zona Waktu: WITA).
          </span>
        </div>

        {selectedVenueId === 'ALL' && venues.length > 1 && (
          <div className="mb-5 px-4 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200">
            Menampilkan jadwal gabungan semua fasilitas. Pilih fasilitas tertentu di dropdown atas untuk mengecek ketersediaan ruangan spesifik.
          </div>
        )}

        {monthsDifference > 6 && (
          <div className="mb-5 px-4 py-2.5 rounded-xl bg-purple-500/10 border border-purple-500/30 text-xs text-purple-200">
            Menampilkan pratinjau kalender & blokir agenda institusi hingga 12 bulan ke depan. Pengajuan peminjaman umum/fakultas tetap mengikuti batas waktu maksimal per kategori akun.
          </div>
        )}

        {loadingSchedules ? (
          <div className="py-16 flex flex-col items-center justify-center text-slate-400 text-sm gap-3">
            <span className="w-7 h-7 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin"></span>
            Memuat kalender ketersediaan...
          </div>
        ) : (
          <>
            <div className="grid grid-cols-7 gap-2 md:gap-4 text-center mb-4 text-slate-400 font-medium">
              <div>Min</div>
              <div>Sen</div>
              <div>Sel</div>
              <div>Rab</div>
              <div>Kam</div>
              <div>Jum</div>
              <div>Sab</div>
            </div>

            <div className="grid grid-cols-7 gap-2 md:gap-4">
              {leadingEmptyDays.map((emptyIdx) => (
                <div key={`empty-${emptyIdx}`} className="aspect-square rounded-xl p-2" />
              ))}

              {days.map((day) => {
                const isToday =
                  todayWita.year === currentDate.getFullYear() &&
                  todayWita.month === currentDate.getMonth() &&
                  todayWita.day === day;

                let statusClass =
                  'bg-slate-800/50 border-slate-700 hover:bg-slate-700 hover:border-slate-500 text-slate-300';
                if (institutionDays.has(day)) {
                  statusClass = 'bg-purple-950/50 border-purple-700/60 hover:border-purple-400 text-purple-200';
                } else if (bookedDays.has(day)) {
                  statusClass = 'bg-red-950/40 border-red-900/50 hover:border-red-500/60 text-red-300';
                } else if (pendingDays.has(day)) {
                  statusClass = 'bg-yellow-950/40 border-yellow-900/50 hover:border-yellow-500/60 text-yellow-300';
                }

                return (
                  <button
                    type="button"
                    key={day}
                    onClick={() => setSelectedDay(day)}
                    className={`aspect-square rounded-xl border flex flex-col items-center justify-center relative transition-all cursor-pointer ${statusClass} ${
                      selectedDay === day ? 'ring-4 ring-blue-500 border-transparent z-10 scale-105' : ''
                    }`}
                  >
                    <span className="text-lg md:text-xl font-semibold">{day}</span>
                    {isToday && (
                      <span className="text-[9px] uppercase tracking-wider font-bold text-blue-400 mt-0.5">
                        Hari Ini
                      </span>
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
        <div className="mt-8 glass-card rounded-2xl p-6 md:p-8 animate-in fade-in slide-in-from-top-4 duration-300">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="text-2xl font-bold text-white">
                Jadwal Harian: {selectedDay} {currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })}
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {selectedVenueObj
                  ? `Menampilkan jadwal untuk ${selectedVenueObj.name} (WITA)`
                  : 'Menampilkan seluruh fasilitas (WITA)'}
              </p>
            </div>
            <Link
              href={selectedVenueId !== 'ALL' ? `/booking?venue=${encodeURIComponent(selectedVenueId)}` : '/booking'}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors w-fit"
            >
              Ajukan Reservasi →
            </Link>
          </div>

          {selectedDaySchedules.length === 0 ? (
            <div className="py-10 px-6 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-center">
              <p className="text-emerald-300 font-semibold mb-1">Slot Waktu Tersedia Sepenuhnya</p>
              <p className="text-xs text-slate-400">
                Belum ada pengajuan maupun blokir institusi pada tanggal {selectedDay}{' '}
                {currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })}.
              </p>
            </div>
          ) : (
            <>
              {/* Full-day summary cards (never overlap hourly gladi blocks or other venues) */}
              {fullDaySchedules.length > 0 && (
                <div className="space-y-3 mb-6">
                  {fullDaySchedules.map((schedule, idx) => {
                    const isInstitution = Boolean(schedule.booking?.booking_code?.startsWith('VIP-'));
                    const isPending = schedule.status !== 'confirmed';
                    return (
                      <div
                        key={`full-${idx}`}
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
                                ? parseQuickBlockCategoryLabel(schedule.booking?.event_description)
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
                          <h3 className="font-bold text-white text-lg">
                            {schedule.booking?.event_name || 'Acara Hari H'}
                          </h3>
                          {schedule.booking?.actual_event_start && schedule.booking?.actual_event_end && !isInstitution && (
                            <p className="text-xs opacity-90 mt-0.5">
                              Jam acara utama: {schedule.booking.actual_event_start}–{schedule.booking.actual_event_end} WITA
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {timedSchedules.length > 0 && (
                <>
                  <div className="flex flex-wrap gap-6 mb-6 text-sm">
                    <div className="flex items-center gap-2">
                      <div className="w-4 h-4 bg-red-500 rounded"></div>
                      Terkonfirmasi
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-4 h-4 bg-amber-500 rounded"></div>
                      Menunggu Persetujuan
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-4 h-4 bg-purple-600 rounded"></div>
                      Blokir Institusi (Jam Khusus)
                    </div>
                    <div className="flex items-center gap-2">
                      <div
                        className="w-4 h-4 rounded"
                        style={{
                          backgroundImage:
                            'repeating-linear-gradient(45deg, #3b82f6 0, #3b82f6 2px, transparent 2px, transparent 6px)',
                        }}
                      ></div>
                      Logistik / Sterilisasi
                    </div>
                  </div>

                  <div className="relative border-l-2 border-slate-700 ml-16 mt-4">
                    {Array.from({ length: 15 }, (_, i) => i + 8).map((hour) => (
                      <div key={hour} className="relative h-16 border-t border-slate-800">
                        <span className="absolute -left-16 -top-3 text-slate-400 font-mono text-xs">
                          {hour.toString().padStart(2, '0')}:00
                        </span>
                      </div>
                    ))}

                    {timedSchedules.map((schedule, idx) => {
                      const startWita = getWitaParts(schedule.start_time);
                      const endWita = getWitaParts(schedule.end_time);
                      const isInstitution = Boolean(schedule.booking?.booking_code?.startsWith('VIP-'));
                      const isPending = schedule.status !== 'confirmed';

                      const rawStartMins = startWita.hours * 60 + startWita.minutes;
                      const rawEndMins = endWita.hours * 60 + endWita.minutes;
                      const clampedStartMins = Math.max(8 * 60, Math.min(23 * 60, rawStartMins));
                      const clampedEndMins = Math.max(clampedStartMins + 30, Math.min(23 * 60, rawEndMins));

                      const topPx = ((clampedStartMins - 8 * 60) / 60) * 64;
                      const heightPx = Math.max(40, ((clampedEndMins - clampedStartMins) / 60) * 64);

                      const setupMins = schedule.setup_buffer_minutes || 0;
                      const setupHeightPx = (setupMins / 60) * 64;

                      const teardownMins = schedule.teardown_buffer_minutes || 0;
                      const teardownHeightPx = (teardownMins / 60) * 64;

                      const setupTop = Math.max(0, topPx - setupHeightPx);
                      const setupVisibleHeight = Math.max(0, topPx - setupTop);

                      const maxBottom = 15 * 64;
                      const teardownTop = topPx + heightPx;
                      const teardownBottom = teardownTop + teardownHeightPx;
                      const teardownVisibleBottom = Math.min(maxBottom, teardownBottom);
                      const teardownVisibleHeight = Math.max(0, teardownVisibleBottom - teardownTop);

                      return (
                        <React.Fragment key={idx}>
                          {setupVisibleHeight > 0 && (
                            <div
                              className="absolute left-4 right-4 border border-blue-500/30 rounded-t-lg opacity-80 flex items-center justify-center overflow-hidden"
                              style={{
                                top: `${setupTop}px`,
                                height: `${setupVisibleHeight}px`,
                                backgroundImage:
                                  'repeating-linear-gradient(45deg, #1e3a8a 0, #1e3a8a 2px, transparent 2px, transparent 6px)',
                              }}
                            >
                              <span className="text-[10px] uppercase font-bold text-blue-200 tracking-wider">
                                Persiapan Logistik ({setupMins}m)
                              </span>
                            </div>
                          )}

                          <div
                            className={`absolute left-4 right-4 px-3 py-2 shadow-lg flex flex-col justify-center overflow-hidden z-10 border ${
                              isInstitution
                                ? 'bg-purple-600/90 border-purple-400 shadow-purple-500/20'
                                : isPending
                                  ? 'bg-amber-600/90 border-amber-400 shadow-amber-500/20'
                                  : 'bg-red-500/90 border-red-400 shadow-red-500/20'
                            } ${setupVisibleHeight > 0 ? '' : 'rounded-t-lg'} ${teardownVisibleHeight > 0 ? '' : 'rounded-b-lg'}`}
                            style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                          >
                            <h4 className="font-bold text-white text-sm leading-tight truncate">
                              {isInstitution
                                ? `${parseQuickBlockCategoryLabel(schedule.booking?.event_description)}: `
                                : isPending
                                  ? 'Pending · '
                                  : schedule.usage_type === 'gladi_timeslot'
                                    ? 'Gladi Resik: '
                                    : ''}
                              {schedule.booking?.event_name}
                              {schedule.venue?.name ? ` (${schedule.venue.name})` : ''}
                            </h4>
                            <span className="text-xs text-white/90">
                              {formatWitaTime(schedule.start_time)}–{formatWitaTime(schedule.end_time)} WITA
                            </span>
                          </div>

                          {teardownVisibleHeight > 0 && (
                            <div
                              className="absolute left-4 right-4 border border-blue-500/30 rounded-b-lg opacity-80 flex items-center justify-center overflow-hidden"
                              style={{
                                top: `${teardownTop}px`,
                                height: `${teardownVisibleHeight}px`,
                                backgroundImage:
                                  'repeating-linear-gradient(45deg, #1e3a8a 0, #1e3a8a 2px, transparent 2px, transparent 6px)',
                              }}
                            >
                              <span className="text-[10px] uppercase font-bold text-blue-200 tracking-wider">
                                Sterilisasi Ruangan ({teardownMins}m)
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
