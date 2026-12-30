'use client';
import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { apiUrl } from '@/utils/api';
import type { PdfViewerStatus } from './PDFViewer';

const PDFViewer = dynamic(() => import('./PDFViewer'), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-full text-slate-400 text-sm">
      Memuat viewer PDF...
    </div>
  ),
});

export type ReviewDocTab = 'proposal' | 'recommendation';

export interface BookingDocReviewItem {
  id: string;
  booking_code?: string;
  event_name?: string;
  event_description?: string | null;
  document_url?: string | null;
  recommendation_letter_url?: string | null;
  user?: {
    role?: string | null;
  } | null;
}

interface BookingDocReviewModalProps {
  booking: BookingDocReviewItem | null;
  initialTab?: ReviewDocTab;
  onClose: () => void;
  footerHint?: string;
  footerActions?: React.ReactNode;
  onDownloadError?: (message: string) => void;
}

export default function BookingDocReviewModal({
  booking,
  initialTab = 'proposal',
  onClose,
  footerHint,
  footerActions,
  onDownloadError,
}: BookingDocReviewModalProps) {
  const [tabSelection, setTabSelection] = useState<{ bookingId: string; tab: ReviewDocTab } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [viewerStatusState, setViewerStatusState] = useState<{ key: string; status: PdfViewerStatus } | null>(null);

  useEffect(() => {
    if (!booking) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !downloading) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [booking, downloading, onClose]);

  if (!booking) return null;

  const activeTab: ReviewDocTab =
    tabSelection && tabSelection.bookingId === booking.id ? tabSelection.tab : initialTab;
  const activeDocKey = `${booking.id}-${activeTab}`;
  const viewerStatus: PdfViewerStatus =
    viewerStatusState && viewerStatusState.key === activeDocKey ? viewerStatusState.status : 'loading';

  const activeDocUrl =
    activeTab === 'proposal' ? booking.document_url : booking.recommendation_letter_url;
  const activeDocLabel = activeTab === 'proposal' ? 'Surat Permohonan' : 'Surat Rekomendasi';

  const handleDownloadActiveDoc = async () => {
    if (!activeDocUrl) return;
    setDownloading(true);
    try {
      const res = await fetch(apiUrl(encodeURI(activeDocUrl)), { credentials: 'include' });
      if (!res.ok) throw new Error('Berkas dokumen tidak tersedia di server.');
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      const prefix = activeTab === 'proposal' ? 'Surat_Permohonan' : 'Surat_Rekomendasi';
      a.download = `${prefix}_${booking.booking_code || booking.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
      }, 1000);
    } catch (err: unknown) {
      if (onDownloadError) {
        const msg = err instanceof Error ? err.message : '';
        onDownloadError(msg || 'Gagal mengunduh berkas PDF.');
      }
    }
    setDownloading(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-300">
      <div className="glass-card max-w-4xl w-full max-h-[90vh] rounded-2xl overflow-hidden flex flex-col relative animate-in zoom-in-95 duration-300 border border-slate-700/80">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-700/50 flex justify-between items-start gap-4 bg-slate-900/60">
          <div className="min-w-0">
            <h3 className="text-lg sm:text-xl font-bold text-white mb-1">Tinjauan Dokumen Pengajuan</h3>
            <p className="text-xs sm:text-sm text-slate-400">
              ID Tiket: <span className="font-mono text-blue-400">{booking.booking_code}</span> | Kegiatan:{' '}
              <span className="text-slate-200">{booking.event_name}</span>
            </p>
            {booking.event_description && !booking.event_description.startsWith('[KATEGORI:') && (
              <p className="text-xs text-slate-300 mt-1">Keterangan: {booking.event_description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-slate-800 rounded-full text-slate-400 hover:text-white transition-colors shrink-0"
            aria-label="Tutup modal"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Dual Document Tab Switcher */}
        <div className="px-6 pt-3 bg-slate-900/80 border-b border-slate-700/60 flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={() => {
              setTabSelection({ bookingId: booking.id, tab: 'proposal' });
              setViewerStatusState({ key: `${booking.id}-proposal`, status: 'loading' });
            }}
            className={`pb-2.5 px-1 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 cursor-pointer ${
              activeTab === 'proposal'
                ? 'border-blue-400 text-blue-300'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <span>Surat Permohonan</span>
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full ${
                booking.document_url ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'
              }`}
            >
              {booking.document_url ? 'Tersedia' : 'Kosong'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTabSelection({ bookingId: booking.id, tab: 'recommendation' });
              setViewerStatusState({ key: `${booking.id}-recommendation`, status: 'loading' });
            }}
            className={`pb-2.5 px-1 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 cursor-pointer ${
              activeTab === 'recommendation'
                ? 'border-blue-400 text-blue-300'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <span>Surat Rekomendasi</span>
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full ${
                booking.recommendation_letter_url
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : booking.user?.role === 'mahasiswa'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-slate-700 text-slate-300'
              }`}
            >
              {booking.recommendation_letter_url ? 'Tersedia' : 'Tidak Dilampirkan'}
            </span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 flex-1 bg-slate-950/60 flex flex-col min-h-0">
          <div className="w-full h-[58vh] bg-slate-900 rounded-xl shadow-2xl overflow-hidden relative border border-slate-700 flex flex-col">
            {activeDocUrl ? (
              <>
                <div className="bg-slate-800/90 border-b border-slate-700 p-3 flex flex-wrap justify-between items-center gap-2 text-xs sm:text-sm">
                  <span className="font-medium text-slate-200">
                    {activeDocLabel} ({booking.booking_code})
                  </span>
                  <div className="flex items-center gap-2">
                    {viewerStatus === 'error' ? (
                      <span className="px-2.5 py-1 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-medium">
                        Berkas Tidak Tersedia
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleDownloadActiveDoc}
                          disabled={downloading || viewerStatus === 'loading'}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white font-medium rounded-lg transition-colors text-xs disabled:opacity-50 cursor-pointer"
                        >
                          {downloading ? 'Mengunduh...' : '⬇ Unduh PDF'}
                        </button>
                        <a
                          href={apiUrl(encodeURI(activeDocUrl))}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors text-xs"
                        >
                          Buka di Tab Baru ↗
                        </a>
                      </>
                    )}
                  </div>
                </div>
                <PDFViewer
                  key={activeDocKey}
                  url={apiUrl(encodeURI(activeDocUrl))}
                  onStatusChange={(nextStatus) =>
                    setViewerStatusState({ key: activeDocKey, status: nextStatus })
                  }
                />
              </>
            ) : (
              <div className="flex items-center justify-center h-full text-slate-400 text-sm px-6 text-center">
                <p>
                  {activeTab === 'recommendation'
                    ? 'Tidak ada Surat Rekomendasi terpisah yang dilampirkan pada pengajuan ini.'
                    : 'Berkas Surat Permohonan tidak ditemukan atau belum diunggah.'}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 border-t border-slate-700/50 bg-slate-900/80 flex flex-wrap justify-end gap-3 items-center">
          {footerHint && <span className="text-xs sm:text-sm text-slate-400 mr-auto">{footerHint}</span>}
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl font-medium text-sm text-slate-300 hover:bg-slate-800 transition-colors"
          >
            Tutup
          </button>
          {footerActions}
        </div>
      </div>
    </div>
  );
}
