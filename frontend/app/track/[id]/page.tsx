'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '../../../contexts/AuthContext';
import { apiUrl } from '@/utils/api';
import { subscribeRealtimeSync } from '@/utils/realtimeSync';
import TrackingStepper, { TrackingBookingData } from '@/components/TrackingStepper';

function safeDecodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export default function TrackPage() {
  const { id } = useParams();
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const [trackResult, setTrackResult] = useState<TrackingBookingData | null>(null);
  const [trackError, setTrackError] = useState<string>('');
  const [downloadError, setDownloadError] = useState<string>('');
  const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const fetchTrackingInfo = useCallback(async (trackCode: string, silent = false) => {
    if (!silent) {
      setIsLoading(true);
      setTrackError('');
    }
    try {
      const decoded = safeDecodeParam(trackCode);
      if (!decoded) {
        setTrackError('Kode tiket tidak valid.');
        setIsLoading(false);
        return;
      }
      const res = await fetch(apiUrl(`/api/bookings/track?code=${encodeURIComponent(decoded)}`), {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data?.data) {
        setTrackResult(data.data);
        setTrackError('');
      } else if (!silent) {
        setTrackError(data.error || 'Tiket tidak ditemukan.');
        setTrackResult(null);
      }
    } catch {
      if (!silent) {
        setTrackError('Terjadi kesalahan jaringan. Silakan muat ulang halaman.');
      }
    }
    if (!silent) {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!id) return;
    const rawId = Array.isArray(id) ? id[0] : String(id);
    void fetchTrackingInfo(rawId, false);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchTrackingInfo(rawId, true);
      }
    };
    const handleFocus = () => void fetchTrackingInfo(rawId, true);
    const unsubscribe = subscribeRealtimeSync(() => {
      void fetchTrackingInfo(rawId, true);
    });

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [id, isAuthenticated, fetchTrackingInfo]);

  const handleDownloadPdf = async () => {
    if (!trackResult) return;
    setDownloadingPdf(true);
    setDownloadError('');
    try {
      const res = await fetch(apiUrl(`/api/bookings/${trackResult.id}/pdf`), {
        credentials: 'include',
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Surat_Izin_${trackResult.booking_code}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      } else {
        const errData = await res.json().catch(() => ({}));
        setDownloadError(
          errData.error || 'Anda tidak memiliki izin untuk mengunduh surat izin dokumen ini.'
        );
      }
    } catch {
      setDownloadError('Terjadi kesalahan jaringan saat mengunduh dokumen.');
    }
    setDownloadingPdf(false);
  };

  return (
    <div className="min-h-screen pt-12 sm:pt-20 pb-16 px-4 flex flex-col items-center">
      <div className="w-full max-w-2xl bg-slate-900/60 backdrop-blur-md p-6 sm:p-8 rounded-3xl border border-slate-700/50 shadow-2xl mt-4 sm:mt-8 relative">
        <div className="absolute top-0 right-1/4 w-32 h-32 bg-blue-500/10 blur-[80px] -z-10 rounded-full" />

        <div className="flex items-center justify-between mb-8 border-b border-slate-700/50 pb-4">
          <h2 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <svg className="w-6 h-6 text-blue-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            Status Pelacakan
          </h2>
          <Link href="/" className="text-sm font-medium text-slate-400 hover:text-white transition-colors flex items-center gap-1">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            Kembali
          </Link>
        </div>

        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-12">
            <span className="w-10 h-10 border-4 border-slate-700 border-t-blue-500 rounded-full animate-spin mb-4" />
            <p className="text-slate-400">Mencari data reservasi...</p>
          </div>
        ) : trackError ? (
          <div className="text-center py-12">
            <div className="w-16 h-16 bg-red-500/10 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4 border border-red-500/20">
              <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <h3 className="text-xl font-bold text-white mb-2">Pengajuan Tidak Ditemukan</h3>
            <p className="text-slate-400 mb-6 text-sm">{trackError}</p>
            <Link href="/" className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 rounded-full text-sm font-medium text-white transition-colors inline-block">
              Ke Beranda
            </Link>
          </div>
        ) : trackResult ? (
          <div>
            <TrackingStepper result={trackResult} />

            {downloadError && (
              <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-red-300 text-xs sm:text-sm text-center">
                {downloadError}
              </div>
            )}

            <div className="flex flex-col items-center gap-3 mt-6">
              {trackResult.can_download_pdf && (
                <button
                  type="button"
                  disabled={downloadingPdf}
                  onClick={() => void handleDownloadPdf()}
                  className="premium-gradient px-6 py-3 rounded-full text-white font-medium shadow-lg hover:shadow-blue-500/30 transition-all flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  {downloadingPdf ? 'Menyiapkan PDF...' : 'Unduh Surat Izin'}
                </button>
              )}

              {trackResult.can_reschedule && (
                <button
                  type="button"
                  onClick={() => router.push(`/booking?reschedule_id=${encodeURIComponent(trackResult.id)}`)}
                  className="bg-purple-600 hover:bg-purple-500 px-6 py-3 rounded-full text-white font-medium shadow-lg hover:shadow-purple-500/30 transition-all flex items-center gap-2 cursor-pointer"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  Jadwalkan Ulang (Reschedule)
                </button>
              )}

              {!isAuthenticated && (trackResult.status === 'approved' || trackResult.status === 'revoked') && (
                <Link
                  href={`/login?redirect=${encodeURIComponent(`/track/${trackResult.booking_code}`)}`}
                  className="text-xs text-blue-400 hover:text-blue-300 underline underline-offset-4 text-center"
                >
                  {trackResult.status === 'approved'
                    ? 'Pemilik pengajuan? Masuk untuk mengunduh Surat Izin PDF →'
                    : 'Pemilik pengajuan? Masuk untuk mengajukan jadwal ulang (Reschedule) →'}
                </Link>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
