'use client';
import React from 'react';

export interface TrackingBookingData {
  id: string;
  booking_code: string;
  nomor_surat?: string | null;
  event_name: string;
  status: string;
  admin_notes?: string | null;
  created_at: string;
  event_start_date?: string | null;
  event_end_date?: string | null;
  actual_event_start?: string | null;
  actual_event_end?: string | null;
  can_download_pdf?: boolean;
  can_reschedule?: boolean;
  schedules?: Array<{
    id: string;
    usage_type: string;
    start_time: string;
    end_time: string;
    status: string;
    venue?: { id: string; name: string } | null;
  }>;
}

interface TrackingStepperProps {
  result: TrackingBookingData;
  compact?: boolean;
}

function formatWitaDate(value?: string | null, longMonth = false): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: longMonth ? 'long' : 'short',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  });
}

export default function TrackingStepper({ result, compact = false }: TrackingStepperProps) {
  const status = result.status;
  const isDraft = status === 'draft';
  const isCanceled = status === 'canceled';
  const isPending = status === 'pending' || status === 'pending_reschedule';
  const isDecisionReached = status === 'approved' || status === 'rejected' || status === 'revoked';

  const trackVenues: string[] = result.schedules
    ? Array.from(
        new Set(
          result.schedules
            .map((s) => s?.venue?.name)
            .filter((name): name is string => typeof name === 'string' && name.length > 0)
        )
      )
    : [];

  const circleSize = compact ? 'w-10 h-10 text-sm mb-2' : 'w-12 h-12 text-lg mb-3';
  const lineTop = compact ? 'top-5' : 'top-6';
  const labelText = compact ? 'text-xs' : 'text-sm';

  // Connector progress widths
  const step1To2Width = isDraft ? '0%' : isCanceled ? '100%' : '100%';
  const step1To2Color = isCanceled ? 'bg-slate-500/70' : 'bg-blue-500';
  const step2To3Width = isDecisionReached || isCanceled ? '100%' : '0%';
  const step2To3Color = isCanceled ? 'bg-slate-500/70' : 'bg-blue-500';

  const step1CircleClass = isDraft
    ? 'bg-amber-500/90 text-slate-950 shadow-[0_0_15px_rgba(245,158,11,0.45)]'
    : isCanceled
      ? 'bg-slate-600 text-slate-200'
      : 'bg-blue-500 text-white shadow-[0_0_15px_rgba(59,130,246,0.5)]';

  const step2CircleClass = isDraft
    ? 'bg-slate-800 text-slate-500'
    : isCanceled
      ? 'bg-slate-700 text-slate-300'
      : isPending
        ? 'bg-slate-800 text-blue-400 border-blue-500/50 ring-2 ring-blue-500/30'
        : 'bg-blue-500 text-white shadow-[0_0_15px_rgba(59,130,246,0.5)]';

  const step3CircleClass =
    status === 'approved'
      ? 'bg-green-500 text-white shadow-[0_0_15px_rgba(34,197,94,0.5)] border-green-500/20'
      : status === 'rejected'
        ? 'bg-red-500 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)] border-red-500/20'
        : status === 'revoked'
          ? 'bg-purple-500 text-white shadow-[0_0_15px_rgba(168,85,247,0.5)] border-purple-500/20'
          : status === 'canceled'
            ? 'bg-orange-500 text-white shadow-[0_0_15px_rgba(249,115,22,0.45)] border-orange-500/20'
            : 'bg-slate-800 text-slate-500';

  const step3Label =
    status === 'approved'
      ? 'Disetujui'
      : status === 'rejected'
        ? 'Ditolak'
        : status === 'revoked'
          ? 'Dicabut'
          : status === 'canceled'
            ? 'Dibatalkan'
            : 'Keputusan';

  const step3TextColor =
    status === 'approved'
      ? 'text-green-400'
      : status === 'rejected'
        ? 'text-red-400'
        : status === 'revoked'
          ? 'text-purple-400'
          : status === 'canceled'
            ? 'text-orange-400'
            : 'text-slate-500';

  const notesTitle =
    status === 'rejected'
      ? 'Alasan Penolakan:'
      : status === 'revoked'
        ? 'Alasan Pencabutan Izin:'
        : status === 'canceled'
          ? 'Alasan Pembatalan:'
          : 'Catatan Admin:';

  const notesBoxClass =
    status === 'rejected'
      ? 'bg-red-500/10 text-red-200 border border-red-500/25'
      : status === 'revoked'
        ? 'bg-purple-500/10 text-purple-200 border border-purple-500/25'
        : status === 'canceled'
          ? 'bg-orange-500/10 text-orange-200 border border-orange-500/25'
          : 'bg-slate-800 text-slate-300 border border-slate-700';

  return (
    <div>
      <div className={`flex flex-col items-center ${compact ? 'mb-6' : 'mb-8'} text-center`}>
        <span className={`${compact ? 'text-xs' : 'text-sm'} text-slate-400 mb-1`}>Hasil Pelacakan untuk:</span>
        <span className={`${compact ? 'text-xl' : 'text-2xl'} font-mono font-bold text-blue-400`}>
          {result.booking_code}
        </span>
        {result.nomor_surat && (
          <span className="text-xs font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-0.5 rounded-full mt-1.5">
            No. Surat: {result.nomor_surat}
          </span>
        )}
        <span className={`${compact ? 'text-base font-semibold' : 'text-lg font-medium'} text-white mt-2`}>
          {result.event_name}
        </span>
        {trackVenues.length > 0 && (
          <span className="text-xs text-indigo-300 mt-1">🏛️ {trackVenues.join(', ')}</span>
        )}
        {result.event_start_date && (
          <span className="text-xs text-slate-300 mt-1">
            📅 Jadwal: {formatWitaDate(result.event_start_date, !compact)}
            {result.event_end_date &&
            formatWitaDate(result.event_end_date, !compact) !== formatWitaDate(result.event_start_date, !compact)
              ? ` – ${formatWitaDate(result.event_end_date, !compact)}`
              : ''}
            {result.actual_event_start && result.actual_event_end
              ? ` (${result.actual_event_start}–${result.actual_event_end} WITA)`
              : ''}
          </span>
        )}
        <span className={`${compact ? 'text-xs' : 'text-sm'} text-slate-500 mt-1`}>
          Diajukan pada {formatWitaDate(result.created_at, !compact)}
        </span>
      </div>

      <div className={`relative ${compact ? 'mb-6' : 'mb-10'} mt-4 w-full`}>
        <div className="flex justify-between relative z-10 w-full gap-1">
          {/* Step 1 */}
          <div className="flex flex-col items-center flex-1 relative">
            <div className={`absolute ${lineTop} left-[50%] w-full h-1 bg-slate-700 -z-10 rounded-r-full`} />
            <div
              className={`absolute ${lineTop} left-[50%] h-1 ${step1To2Color} -z-10 rounded-r-full transition-all duration-700`}
              style={{ width: step1To2Width }}
            />
            <div
              className={`${circleSize} rounded-full flex items-center justify-center font-bold border-4 border-slate-900 ${step1CircleClass}`}
            >
              1
            </div>
            <span
              className={`${labelText} font-medium text-center leading-tight ${
                isDraft ? 'text-amber-400' : isCanceled ? 'text-slate-400' : 'text-blue-400'
              }`}
            >
              {isDraft ? 'Draft (Belum Final)' : 'Diajukan'}
            </span>
          </div>

          {/* Step 2 */}
          <div className="flex flex-col items-center flex-1 relative">
            <div className={`absolute ${lineTop} left-[50%] w-full h-1 bg-slate-700 -z-10 rounded-r-full`} />
            <div
              className={`absolute ${lineTop} left-[50%] h-1 ${step2To3Color} -z-10 rounded-r-full transition-all duration-700`}
              style={{ width: step2To3Width }}
            />
            <div
              className={`${circleSize} rounded-full flex items-center justify-center font-bold border-4 border-slate-900 transition-colors ${step2CircleClass}`}
            >
              {isCanceled ? '–' : '2'}
            </div>
            <span
              className={`${labelText} font-medium text-center leading-tight ${
                isDraft || isCanceled
                  ? 'text-slate-500'
                  : isPending
                    ? 'text-blue-300'
                    : 'text-blue-400'
              }`}
            >
              {isCanceled
                ? 'Proses Dihentikan'
                : status === 'pending_reschedule'
                  ? 'Verifikasi Reschedule'
                  : 'Verifikasi Kasubdit'}
            </span>
          </div>

          {/* Step 3 */}
          <div className="flex flex-col items-center flex-1 relative">
            <div
              className={`${circleSize} rounded-full flex items-center justify-center font-bold border-4 border-slate-900 transition-colors ${step3CircleClass}`}
            >
              {status === 'canceled'
                ? '×'
                : isDecisionReached
                  ? '3'
                  : '?'}
            </div>
            <span className={`${labelText} font-medium text-center leading-tight ${step3TextColor}`}>
              {step3Label}
            </span>
          </div>
        </div>
      </div>

      {isDraft && (
        <div className="p-3.5 rounded-xl text-xs mb-4 bg-amber-500/10 text-amber-200 border border-amber-500/25">
          Pengajuan ini masih berstatus <strong>Draft</strong> dan belum masuk antrean verifikasi Kasubdit. Pemohon perlu menyelesaikan unggahan surat permohonan sebelum batas waktu kunci sementara berakhir.
        </div>
      )}

      {result.admin_notes && (
        <div className={`p-3.5 rounded-xl ${compact ? 'text-xs mb-4' : 'text-sm mb-6'} ${notesBoxClass}`}>
          <strong className="block mb-0.5 font-semibold">{notesTitle}</strong>
          {result.admin_notes}
        </div>
      )}
    </div>
  );
}
