'use client';
import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { apiUrl } from '@/utils/api';

const PDFViewer = dynamic(() => import('./PDFViewer'), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-full text-slate-400 text-sm">
      Memuat viewer PDF...
    </div>
  ),
});

export type IssuedDocTab = 'permit' | 'bap';

interface PermitPreviewModalProps {
  booking: any | null;
  completedBapScheduleId?: string | null;
  initialTab?: IssuedDocTab;
  viewerRole?: 'user' | 'pengelola' | 'kasubdit';
  onClose: () => void;
  onDownloadError?: (message: string) => void;
}

export default function PermitPreviewModal({
  booking,
  completedBapScheduleId,
  initialTab = 'permit',
  viewerRole = 'user',
  onClose,
  onDownloadError,
}: PermitPreviewModalProps) {
  const [activeTab, setActiveTab] = useState<IssuedDocTab>(initialTab);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [booking?.id, initialTab]);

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

  const hasBap = Boolean(completedBapScheduleId);
  const effectiveTab: IssuedDocTab = activeTab === 'bap' && hasBap ? 'bap' : 'permit';
  const activeUrl =
    effectiveTab === 'bap' && completedBapScheduleId
      ? apiUrl(`/api/bap/${completedBapScheduleId}/download`)
      : apiUrl(`/api/bookings/${booking.id}/pdf`);
  const activeLabel = effectiveTab === 'bap' ? 'BAP Serah Terima' : 'Surat Izin Penggunaan Fasilitas';
  const activeFilename =
    effectiveTab === 'bap'
      ? `BAP_${booking.booking_code || booking.id}.pdf`
      : `Surat_Izin_${booking.booking_code || booking.id}.pdf`;

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const res = await fetch(activeUrl, { credentials: 'include' });
      if (!res.ok) {
        let errMsg = `Gagal mengunduh dokumen (HTTP ${res.status}).`;
        try {
          const json = await res.json();
          if (json?.error) errMsg = json.error;
        } catch {
          // Keep default error message
        }
        onDownloadError?.(errMsg);
        return;
      }

      const blob = await res.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = activeFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      onDownloadError?.('Terjadi kesalahan jaringan saat mengunduh dokumen.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="glass-card max-w-4xl w-full max-h-[90vh] rounded-2xl overflow-hidden flex flex-col relative border border-slate-700/60">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-700/50 flex justify-between items-start gap-4 bg-slate-900/60">
          <div className="min-w-0">
            <h3 className="text-lg sm:text-xl font-bold text-white mb-1">{activeLabel}</h3>
            <p className="text-xs sm:text-sm text-slate-400">
              No. Surat:{' '}
              <span className="font-mono text-emerald-300">{booking.nomor_surat || '-'}</span> · ID Tiket:{' '}
              <span className="font-mono text-blue-400">{booking.booking_code}</span> · {booking.event_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-slate-800 rounded-full text-slate-400 hover:text-white transition-colors shrink-0"
            aria-label="Tutup modal pratinjau"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Tabs */}
        {hasBap && (
          <div className="px-5 sm:px-6 pt-3 bg-slate-900/70 border-b border-slate-700/60 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => setActiveTab('permit')}
              className={`pb-2.5 px-1 text-sm font-semibold border-b-2 transition-colors ${
                effectiveTab === 'permit'
                  ? 'border-emerald-400 text-emerald-300'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              📜 Surat Izin Fasilitas
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('bap')}
              className={`pb-2.5 px-1 text-sm font-semibold border-b-2 transition-colors ${
                effectiveTab === 'bap'
                  ? 'border-blue-400 text-blue-300'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              ✅ BAP Serah Terima
            </button>
          </div>
        )}

        {/* Vendor Pending Alert inside Permit Preview */}
        {effectiveTab === 'permit' && booking.external_logistics_status === 'pending' && (
          <div className="mx-4 sm:mx-6 mt-4 px-4 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200">
            ⏳ <strong>Catatan Logistik Eksternal:</strong> Data vendor belum dilengkapi sehingga Lampiran I Gatepass Vendor masih berstatus tertunda. Setelah mengisi data vendor (maks. H-3), silakan unduh ulang Surat Izin ini.
          </div>
        )}

        {/* Body */}
        <div className="p-3 sm:p-5 flex-1 bg-slate-950/50 flex flex-col min-h-0">
          <div className="w-full h-[64vh] bg-white rounded-xl shadow-2xl overflow-hidden relative border border-slate-700 flex flex-col">
            <div className="bg-slate-100 border-b border-slate-200 p-3 flex flex-wrap justify-between items-center gap-2 text-slate-600 text-xs sm:text-sm">
              <span className="font-medium text-slate-700 truncate">
                {activeLabel} ({booking.booking_code})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={downloading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white font-medium rounded-lg hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50"
                >
                  {downloading ? 'Mengunduh...' : 'Unduh PDF'}
                </button>
                <a
                  href={activeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-500 text-white font-medium rounded-lg hover:bg-blue-600 transition-colors shadow-sm"
                >
                  Buka di Tab Baru ↗
                </a>
              </div>
            </div>
            <PDFViewer url={activeUrl} />
          </div>
        </div>

        {/* Footer */}
        <div className="p-3.5 sm:px-6 sm:py-4 border-t border-slate-700/50 bg-slate-900/80 flex justify-between items-center gap-4">
          <span className="text-xs text-slate-400">
            {viewerRole === 'pengelola' || viewerRole === 'kasubdit'
              ? 'Verifikasi keabsahan QR surat izin & periksa Lampiran I Manifesto Vendor sebelum mengizinkan akses masuk/loading.'
              : 'Tunjukkan dokumen ini (beserta QR verifikasi) kepada petugas lapangan saat gladi maupun Hari H.'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-sm font-medium text-slate-300 hover:bg-slate-800 transition-colors shrink-0"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
