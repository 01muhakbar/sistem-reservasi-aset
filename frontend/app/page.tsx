'use client';
import React, { useState, useEffect } from 'react';
import { apiUrl } from '@/utils/api';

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

export default function CalendarPage() {
  const [allSchedules, setAllSchedules] = useState<any[]>([]);
  const [bookedDays, setBookedDays] = useState<number[]>([]);
  const [pendingDays, setPendingDays] = useState<number[]>([]);
  const [institutionDays, setInstitutionDays] = useState<number[]>([]);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  
  const [currentDate, setCurrentDate] = useState(new Date()); 
  const MAX_MONTHS_AHEAD = 12;
  const today = new Date();

  // Tracking State
  const [trackCode, setTrackCode] = useState('');
  const [trackResult, setTrackResult] = useState<any | null>(null);
  const [trackError, setTrackError] = useState('');
  const [isTracking, setIsTracking] = useState(false);

  useEffect(() => {
    fetch(apiUrl('/api/schedules/availability'))
      .then(res => res.json())
      .then(data => {
        const schedules = data.data || [];
        setAllSchedules(schedules);
        updateCalendar(schedules, currentDate);
      })
      .catch(err => console.error(err));
  }, []);

  const updateCalendar = (schedules: any[], targetDate: Date) => {
    const booked: number[] = [];
    const pending: number[] = [];
    const institution: number[] = [];
    
    schedules.forEach((schedule: any) => {
      const date = new Date(schedule.start_time);
      if (date.getMonth() === targetDate.getMonth() && date.getFullYear() === targetDate.getFullYear()) {
        const day = date.getDate();
        const isInstitution = Boolean(schedule.booking?.booking_code?.startsWith('VIP-'));
        if (schedule.status === 'confirmed') {
          if (isInstitution) {
            institution.push(day);
          } else {
            booked.push(day);
          }
        } else if (schedule.status === 'locked' || schedule.status === 'locked_temporary') {
          pending.push(day);
        }
      }
    });
    
    setBookedDays(booked);
    setPendingDays(pending);
    setInstitutionDays(institution);
    setSelectedDay(null);
  };

  const handlePrevMonth = () => {
    const newDate = new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1);
    setCurrentDate(newDate);
    updateCalendar(allSchedules, newDate);
  };

  const handleNextMonth = () => {
    const newDate = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1);
    setCurrentDate(newDate);
    updateCalendar(allSchedules, newDate);
  };

  const monthsDifference = (currentDate.getFullYear() - today.getFullYear()) * 12 + currentDate.getMonth() - today.getMonth();
  const isNextDisabled = monthsDifference >= MAX_MONTHS_AHEAD;
  const isPrevDisabled = monthsDifference <= 0;

  const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const firstDayOffset = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();
  const leadingEmptyDays = Array.from({ length: firstDayOffset }, (_, i) => i);
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const getSchedulesForDay = (day: number) => {
    return allSchedules.filter(s => {
      const d = new Date(s.start_time);
      return d.getDate() === day && d.getMonth() === currentDate.getMonth() && d.getFullYear() === currentDate.getFullYear();
    });
  };

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackCode) return;
    
    setIsTracking(true);
    setTrackError('');
    setTrackResult(null);

    try {
      const res = await fetch(apiUrl(`/api/bookings/track/${trackCode}`));
      const data = await res.json();
      
      if (res.ok) {
        setTrackResult(data.data);
      } else {
        setTrackError(data.error || 'Tiket tidak ditemukan.');
      }
    } catch (err) {
      setTrackError('Terjadi kesalahan jaringan.');
    }
    setIsTracking(false);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      {/* Hero Section */}
      <div className="text-center mb-16 relative">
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
          <a href="/booking" className="premium-gradient px-8 py-3.5 rounded-full text-white font-bold shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 hover:-translate-y-0.5 transition-all inline-flex items-center gap-2">
            Mulai Pengajuan Baru
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10.293 3.293a1 1 0 011.414 0l6 6a1 1 0 010 1.414l-6 6a1 1 0 01-1.414-1.414L14.586 11H3a1 1 0 110-2h11.586l-4.293-4.293a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </a>
        </div>

        {/* Cek Status Pengajuan (Quick Tracking) */}
        <div className="max-w-2xl mx-auto mt-12 bg-slate-900/60 backdrop-blur-md p-6 rounded-3xl border border-slate-700/50 shadow-2xl">
          <h3 className="text-lg font-semibold text-white mb-4 text-left flex items-center gap-2">
            <svg className="w-5 h-5 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            Lacak Status Pengajuan
          </h3>
          <form onSubmit={handleTrack} className="flex flex-col sm:flex-row gap-3">
            <input 
              type="text" 
              placeholder="ID Tiket atau Nomor Registrasi (Cth: 001/UN...)"
              className="flex-grow bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
              value={trackCode}
              onChange={(e) => setTrackCode(e.target.value)}
            />
            <button 
              type="submit"
              disabled={isTracking || !trackCode}
              className="bg-blue-600 hover:bg-blue-500 px-6 py-3 rounded-xl font-medium text-white transition-all disabled:opacity-50 whitespace-nowrap flex items-center justify-center min-w-[120px]"
            >
              {isTracking ? <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span> : 'Lacak Tiket'}
            </button>
          </form>

          {trackError && <p className="text-red-400 text-sm text-left mt-3">{trackError}</p>}

          {/* Stepper Result */}
          {trackResult && (
            <div className="mt-8 pt-6 border-t border-slate-700/50">
              <div className="flex flex-col items-center mb-6 text-center">
                <span className="text-sm text-slate-400 mb-1">Hasil Pelacakan untuk:</span>
                <span className="text-xl font-mono font-bold text-blue-400">{trackResult.booking_code}</span>
                <span className="text-md font-medium text-white mt-1">{trackResult.event_name}</span>
                <span className="text-xs text-slate-500 mt-1">Diajukan pada {new Date(trackResult.created_at).toLocaleDateString('id-ID')}</span>
              </div>

            <div className="relative mb-12 mt-4 w-full">
              <div className="flex justify-between relative z-10 w-full">
                {/* Step 1 */}
                <div className="flex flex-col items-center flex-1 relative">
                  {/* Connecting Line to next step */}
                  <div className="absolute top-5 left-[50%] w-full h-1 bg-slate-700 -z-10 rounded-r-full"></div>
                  <div className={`absolute top-5 left-[50%] h-1 bg-blue-500 -z-10 rounded-r-full transition-all duration-700`} style={{ width: '100%' }}></div>
                  
                  <div className="w-10 h-10 rounded-full bg-blue-500 text-white flex items-center justify-center font-bold shadow-[0_0_15px_rgba(59,130,246,0.5)] mb-2 border-4 border-slate-900">1</div>
                  <span className="text-xs font-medium text-blue-400 text-center whitespace-nowrap">Diajukan</span>
                </div>

                {/* Step 2 */}
                <div className="flex flex-col items-center flex-1 relative">
                  {/* Connecting Line to next step */}
                  <div className="absolute top-5 left-[50%] w-full h-1 bg-slate-700 -z-10 rounded-r-full"></div>
                  <div className={`absolute top-5 left-[50%] h-1 bg-blue-500 -z-10 rounded-r-full transition-all duration-700`} style={{ width: trackResult.status === 'pending' ? '0%' : '100%' }}></div>
                  
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold mb-2 border-4 border-slate-900 transition-colors ${trackResult.status === 'pending' ? 'bg-slate-800 text-blue-400 border-blue-500/30' : 'bg-blue-500 text-white shadow-[0_0_15px_rgba(59,130,246,0.5)]'}`}>2</div>
                  <span className={`text-xs font-medium text-center whitespace-nowrap ${trackResult.status === 'pending' ? 'text-blue-300' : 'text-blue-400'}`}>Verifikasi Kasubdit</span>
                </div>

                {/* Step 3 */}
                <div className="flex flex-col items-center flex-1 relative">
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold mb-2 border-4 border-slate-900 transition-colors ${
                    trackResult.status === 'approved' ? 'bg-green-500 text-white shadow-[0_0_15px_rgba(34,197,94,0.5)] border-green-500/20' :
                    trackResult.status === 'rejected' ? 'bg-red-500 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)] border-red-500/20' :
                    trackResult.status === 'revoked' ? 'bg-purple-500 text-white shadow-[0_0_15px_rgba(168,85,247,0.5)] border-purple-500/20' :
                    'bg-slate-800 text-slate-500'
                  }`}>
                    {trackResult.status === 'approved' || trackResult.status === 'rejected' || trackResult.status === 'revoked' ? '3' : '?'}
                  </div>
                  <span className={`text-xs font-medium text-center whitespace-nowrap ${
                    trackResult.status === 'approved' ? 'text-green-400' :
                    trackResult.status === 'rejected' ? 'text-red-400' :
                    trackResult.status === 'revoked' ? 'text-purple-400' :
                    'text-slate-500'
                  }`}>
                    {trackResult.status === 'approved' ? 'Disetujui' : 
                     trackResult.status === 'rejected' ? 'Ditolak' : 
                     trackResult.status === 'revoked' ? 'Dicabut' : 'Keputusan'}
                  </span>
                </div>
              </div>
            </div>
            </div>
          )}
        </div>
      </div>

      {/* Calendar Interface */}
      <div className="glass-card rounded-2xl p-6 md:p-8 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-red-500/10 blur-[80px] -z-10 rounded-full" />
        
        <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
          <div className="flex items-center gap-4">
            <button onClick={handlePrevMonth} disabled={isPrevDisabled} className="p-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-slate-300">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <h2 className="text-2xl font-bold min-w-[240px] whitespace-nowrap text-center">{currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })}</h2>
            <button onClick={handleNextMonth} disabled={isNextDisabled} className="p-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-slate-300">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full bg-slate-700"></div> Tersedia</div>
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full bg-yellow-500"></div> Menunggu Persetujuan</div>
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full bg-red-500"></div> Telah Dipesan</div>
            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full bg-purple-500"></div> Blokir Institusi</div>
          </div>
        </div>

        {monthsDifference > 6 && (
          <div className="mb-5 px-4 py-2.5 rounded-xl bg-purple-500/10 border border-purple-500/30 text-xs text-purple-200">
            Menampilkan pratinjau kalender & blokir agenda institusi hingga 12 bulan ke depan. Pengajuan peminjaman umum/fakultas tetap mengikuti batas waktu maksimal per kategori akun.
          </div>
        )}

        <div className="grid grid-cols-7 gap-2 md:gap-4 text-center mb-4 text-slate-400 font-medium">
          <div>Min</div><div>Sen</div><div>Sel</div><div>Rab</div><div>Kam</div><div>Jum</div><div>Sab</div>
        </div>

        <div className="grid grid-cols-7 gap-2 md:gap-4">
          {leadingEmptyDays.map((emptyIdx) => (
            <div key={`empty-${emptyIdx}`} className="aspect-square rounded-xl p-2" />
          ))}
          
          {days.map(day => {
            let statusClass = "bg-slate-800/50 border-slate-700 hover:bg-slate-700 hover:border-slate-500 cursor-pointer text-slate-300";
            if (institutionDays.includes(day)) {
              statusClass = "bg-purple-950/50 border-purple-700/60 text-purple-300 cursor-pointer";
            } else if (bookedDays.includes(day)) {
              statusClass = "bg-red-950/40 border-red-900/50 text-red-400 cursor-not-allowed";
            } else if (pendingDays.includes(day)) {
              statusClass = "bg-yellow-950/40 border-yellow-900/50 text-yellow-400 cursor-not-allowed";
            }

            return (
              <div 
                key={day} 
                onClick={() => setSelectedDay(day)}
                className={`aspect-square rounded-xl border flex flex-col items-center justify-center transition-all ${statusClass} ${selectedDay === day ? 'ring-4 ring-blue-500 border-transparent z-10 scale-110' : ''}`}
              >
                <span className="text-lg md:text-xl font-semibold">{day}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Daily View Timeline */}
      {selectedDay && (
        <div className="mt-8 glass-card rounded-2xl p-6 md:p-8 animate-in fade-in slide-in-from-top-4 duration-500">
          <h2 className="text-2xl font-bold mb-6">
            Jadwal Harian: {selectedDay} {currentDate.toLocaleString('id-ID', { month: 'long', year: 'numeric' })}
          </h2>
          
          <div className="flex flex-wrap gap-6 mb-8 text-sm">
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-red-500 rounded"></div>
              Waktu Acara Utama
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-purple-600 rounded"></div>
              Blokir Institusi / Pemeliharaan
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundImage: 'repeating-linear-gradient(45deg, #3b82f6 0, #3b82f6 2px, transparent 2px, transparent 6px)' }}></div>
              Waktu Logistik / Sterilisasi (Otomatis)
            </div>
          </div>

          <div className="relative border-l-2 border-slate-700 ml-16 mt-4">
            {/* Hour grid lines */}
            {Array.from({ length: 15 }, (_, i) => i + 8).map(hour => (
              <div key={hour} className="relative h-16 border-t border-slate-800">
                <span className="absolute -left-16 -top-3 text-slate-400 font-mono">{hour.toString().padStart(2, '0')}:00</span>
              </div>
            ))}

            {/* Events overlay */}
            {getSchedulesForDay(selectedDay).map((schedule, idx) => {
              const start = new Date(schedule.start_time);
              const end = new Date(schedule.end_time);
              const isInstitution = Boolean(schedule.booking?.booking_code?.startsWith('VIP-'));
              const isCustomQuickBlock =
                isInstitution &&
                schedule.booking?.actual_event_start &&
                schedule.booking?.actual_event_end &&
                !(schedule.booking.actual_event_start === '00:01' && schedule.booking.actual_event_end === '23:59');
              
              // Jika Hari H (main_event_fullday) dan bukan jam khusus
              if (schedule.usage_type === 'main_event_fullday' && !isCustomQuickBlock) {
                return (
                  <div 
                    key={idx}
                    className={`absolute left-4 right-4 rounded-lg p-4 flex flex-col justify-center overflow-hidden border ${
                      isInstitution
                        ? 'bg-purple-600/80 border-purple-400'
                        : 'bg-red-500/80 border-red-500'
                    }`}
                    style={{ top: '0px', height: `${15 * 64}px` }}
                  >
                    {isInstitution && (
                      <span className="inline-block self-start text-[11px] uppercase tracking-wider font-bold px-2.5 py-0.5 rounded-full bg-purple-950/70 text-purple-200 border border-purple-300/30 mb-2">
                        {parseQuickBlockCategoryLabel(schedule.booking?.event_description)}
                      </span>
                    )}
                    <h3 className="font-bold text-white text-lg">
                      {isInstitution ? 'Blokir Institusi: ' : 'Eksklusif: '}
                      {schedule.booking?.event_name || 'Acara Hari H'}
                    </h3>
                    <p className={`text-sm ${isInstitution ? 'text-purple-100' : 'text-red-200'}`}>
                      {isInstitution
                        ? `Jadwal dikunci langsung oleh Institusi${schedule.venue?.name ? ` (${schedule.venue.name})` : ''}.`
                        : 'Seluruh fasilitas disewa penuh seharian.'}
                    </p>
                  </div>
                );
              }

              const rawStartMins = start.getHours() * 60 + start.getMinutes();
              const rawEndMins = end.getHours() * 60 + end.getMinutes();
              const clampedStartMins = Math.max(8 * 60, Math.min(23 * 60, rawStartMins));
              const clampedEndMins = Math.max(clampedStartMins + 30, Math.min(23 * 60, rawEndMins));

              const topPx = ((clampedStartMins - 8 * 60) / 60) * 64;
              const heightPx = Math.max(32, ((clampedEndMins - clampedStartMins) / 60) * 64);

              const setupMins = schedule.setup_buffer_minutes || 0;
              const setupHeightPx = (setupMins / 60) * 64;

              const teardownMins = schedule.teardown_buffer_minutes || 0;
              const teardownHeightPx = (teardownMins / 60) * 64;

              // Calculate clamped positions to prevent overflow
              const setupTop = Math.max(0, topPx - setupHeightPx);
              const setupVisibleHeight = Math.max(0, topPx - setupTop);

              const maxBottom = 15 * 64;
              const teardownTop = topPx + heightPx;
              const teardownBottom = teardownTop + teardownHeightPx;
              const teardownVisibleBottom = Math.min(maxBottom, teardownBottom);
              const teardownVisibleHeight = Math.max(0, teardownVisibleBottom - teardownTop);

              return (
                <React.Fragment key={idx}>
                  {/* Setup Buffer */}
                  {setupVisibleHeight > 0 && (
                    <div 
                      className="absolute left-4 right-4 border border-blue-500/30 rounded-t-lg opacity-80 flex items-center justify-center overflow-hidden"
                      style={{ 
                        top: `${setupTop}px`, 
                        height: `${setupVisibleHeight}px`,
                        backgroundImage: 'repeating-linear-gradient(45deg, #1e3a8a 0, #1e3a8a 2px, transparent 2px, transparent 6px)'
                      }}
                    >
                      <span className="text-[10px] uppercase font-bold text-blue-200 tracking-wider">Persiapan Logistik ({setupMins}m)</span>
                    </div>
                  )}
                  
                  {/* Main Event */}
                  <div 
                    className={`absolute left-4 right-4 p-2 shadow-lg flex flex-col justify-center overflow-hidden z-10 border ${
                      isInstitution
                        ? 'bg-purple-600/90 border-purple-400 shadow-purple-500/20'
                        : 'bg-red-500/90 border-red-400 shadow-red-500/20'
                    } ${setupVisibleHeight > 0 ? '' : 'rounded-t-lg'} ${teardownVisibleHeight > 0 ? '' : 'rounded-b-lg'}`}
                    style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                  >
                    <h4 className="font-bold text-white text-sm leading-tight truncate">
                      {isInstitution
                        ? `${parseQuickBlockCategoryLabel(schedule.booking?.event_description)}: `
                        : 'Gladi Resik: '}
                      {schedule.booking?.event_name}
                    </h4>
                    <span className={`text-xs ${isInstitution ? 'text-purple-100' : 'text-red-100'}`}>
                      {start.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})} - {end.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                    </span>
                  </div>

                  {/* Teardown Buffer */}
                  {teardownVisibleHeight > 0 && (
                    <div 
                      className="absolute left-4 right-4 border border-blue-500/30 rounded-b-lg opacity-80 flex items-center justify-center overflow-hidden"
                      style={{ 
                        top: `${teardownTop}px`, 
                        height: `${teardownVisibleHeight}px`,
                        backgroundImage: 'repeating-linear-gradient(45deg, #1e3a8a 0, #1e3a8a 2px, transparent 2px, transparent 6px)'
                      }}
                    >
                      <span className="text-[10px] uppercase font-bold text-blue-200 tracking-wider">Sterilisasi Ruangan ({teardownMins}m)</span>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
