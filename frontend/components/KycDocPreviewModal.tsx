'use client';
import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { apiUrl } from '@/utils/api';
import { getApplicantRoleConfig } from '@/utils/applicantRoles';
import type { PdfViewerStatus } from './PDFViewer';

const PDFViewer = dynamic(() => import('./PDFViewer'), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-full text-slate-400 text-sm">
      Memuat viewer PDF...
    </div>
  ),
});

export interface KycUserItem {
  id: string;
  name: string;
  email: string;
  role?: string;
  department_or_faculty?: string | null;
  kyc_status?: string;
  is_active?: boolean;
  identity_doc_url?: string | null;
  identity_doc_type?: 'pdf' | 'image' | null;
  created_at?: string;
}

interface KycDocPreviewModalProps {
  user: KycUserItem | null;
  processing?: boolean;
  onClose: () => void;
  onVerify: (userId: string) => void;
  onRequestReject: (user: KycUserItem) => void;
  onDownloadError?: (message: string) => void;
}

function formatKycStatusLabel(status?: string): string {
  switch (status) {
    case 'VERIFIED':
      return 'Terverifikasi';
    case 'REJECTED':
      return 'Ditolak';
    case 'PENDING':
      return 'Menunggu Verifikasi';
    default:
      return status || '-';
  }
}

interface KycDocPreviewContentProps {
  user: KycUserItem;
  processing: boolean;
  onClose: () => void;
  onVerify: (userId: string) => void;
  onRequestReject: (user: KycUserItem) => void;
  onDownloadError?: (message: string) => void;
}

function KycDocPreviewContent({
  user,
  processing,
  onClose,
  onVerify,
  onRequestReject,
  onDownloadError,
}: KycDocPreviewContentProps) {
  const isInitialPdf = user.identity_doc_type === 'pdf';
  const [imageObjectUrl, setImageObjectUrl] = useState<string | null>(null);
  const [detectedType, setDetectedType] = useState<'pdf' | 'image' | null>(
    user.identity_doc_url ? (isInitialPdf ? 'pdf' : null) : null
  );
  const [loadingImage, setLoadingImage] = useState<boolean>(
    Boolean(user.identity_doc_url && !isInitialPdf)
  );
  const [loadError, setLoadError] = useState<{ message: string; statusCode?: number } | null>(null);
  const [pdfStatus, setPdfStatus] = useState<PdfViewerStatus>('loading');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!user.identity_doc_url || isInitialPdf) return;

    let cancelled = false;
    let createdUrl: string | null = null;

    const loadPreview = async () => {
      try {
        const res = await fetch(apiUrl(user.identity_doc_url!), {
          credentials: 'include',
          cache: 'no-store',
        });

        if (!res.ok) {
          let errMsg = `Dokumen tidak dapat dimuat (HTTP ${res.status}).`;
          try {
            const errJson = await res.json();
            if (errJson?.error) errMsg = errJson.error;
          } catch {
            // Keep default HTTP message
          }
          if (!cancelled) {
            setLoadError({ message: errMsg, statusCode: res.status });
            setLoadingImage(false);
          }
          return;
        }

        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('application/pdf')) {
          if (!cancelled) {
            setDetectedType('pdf');
            setLoadingImage(false);
          }
          return;
        }

        const blob = await res.blob();
        createdUrl = window.URL.createObjectURL(blob);
        if (!cancelled) {
          setDetectedType('image');
          setImageObjectUrl(createdUrl);
          setLoadingImage(false);
        }
      } catch {
        if (!cancelled) {
          setLoadError({ message: 'Gagal memuat dokumen identitas dari server.' });
          setLoadingImage(false);
        }
      }
    };

    void loadPreview();

    return () => {
      cancelled = true;
      if (createdUrl) {
        window.URL.revokeObjectURL(createdUrl);
      }
    };
  }, [user.identity_doc_url, isInitialPdf, reloadNonce]);

  const roleConfig = getApplicantRoleConfig(user.role);
  const statusBadgeClass =
    user.kyc_status === 'VERIFIED'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
      : user.kyc_status === 'REJECTED'
        ? 'bg-red-500/20 text-red-300 border-red-500/30'
        : 'bg-amber-500/20 text-amber-300 border-amber-500/30';

  const isDocBroken = detectedType === 'pdf' ? pdfStatus === 'error' : Boolean(loadError);
  const isDocLoading = detectedType === 'pdf' ? pdfStatus === 'loading' : loadingImage;

  const handleRetryImage = () => {
    setLoadError(null);
    setImageObjectUrl(null);
    setDetectedType(null);
    setLoadingImage(true);
    setReloadNonce((n) => n + 1);
  };

  const handleDownloadDoc = async () => {
    if (!user.identity_doc_url || downloading) return;
    setDownloading(true);
    try {
      const res = await fetch(apiUrl(user.identity_doc_url), {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error('Berkas dokumen identitas tidak tersedia di server.');
      }
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const ext = contentType.includes('pdf')
        ? 'pdf'
        : contentType.includes('png')
          ? 'png'
          : 'jpg';
      const safeName = (user.name || 'pemohon').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `KYC_${safeName}.${ext}`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
      }, 1000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      onDownloadError?.(msg || 'Gagal mengunduh dokumen identitas.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-300">
      <div className="glass-card max-w-3xl w-full max-h-[90vh] rounded-2xl overflow-hidden flex flex-col relative animate-in zoom-in-95 duration-300 border border-slate-700/60">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-700/50 flex justify-between items-start gap-4 bg-slate-900/60">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg sm:text-xl font-bold text-white">
                Tinjauan Verifikasi Akun Pemohon
              </h3>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30">
                {roleConfig.label}
              </span>
              {user.kyc_status && (
                <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${statusBadgeClass}`}>
                  {formatKycStatusLabel(user.kyc_status)}
                </span>
              )}
              {user.is_active === false && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-slate-800 text-slate-400 border-slate-600">
                  Akun Nonaktif
                </span>
              )}
            </div>
            <p className="text-sm text-slate-200 truncate">
              <span className="text-slate-400">Penanggung Jawab:</span> <strong>{user.name}</strong>{' '}
              <span className="text-slate-500">({user.email})</span>
            </p>
            <p className="text-xs text-slate-300">
              <span className="text-slate-400">{roleConfig.deptShortLabel}:</span>{' '}
              {user.department_or_faculty || '-'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-slate-800 rounded-full text-slate-400 hover:text-white transition-colors shrink-0 cursor-pointer"
            aria-label="Tutup tinjauan KYC"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Viewer Body */}
        <div className="p-4 sm:p-6 flex-1 bg-slate-950/60 flex flex-col min-h-0">
          <div className="w-full h-[55vh] bg-slate-900 rounded-xl shadow-2xl overflow-hidden relative border border-slate-700 flex flex-col">
            {user.identity_doc_url ? (
              <>
                <div className="bg-slate-800/90 border-b border-slate-700 p-3 flex flex-wrap justify-between items-center gap-2 text-xs sm:text-sm">
                  <span className="font-medium text-slate-200">
                    Dokumen Identitas: {roleConfig.docShortLabel}
                  </span>
                  <div className="flex items-center gap-2">
                    {isDocBroken ? (
                      <span className="px-2.5 py-1 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-medium">
                        Berkas Tidak Tersedia
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleDownloadDoc()}
                          disabled={downloading || isDocLoading}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white font-medium rounded-lg transition-colors text-xs disabled:opacity-50 cursor-pointer"
                        >
                          {downloading ? 'Mengunduh...' : '⬇ Unduh'}
                        </button>
                        <a
                          href={apiUrl(user.identity_doc_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-500 transition-colors text-xs"
                        >
                          Buka di Tab Baru ↗
                        </a>
                      </>
                    )}
                  </div>
                </div>

                {detectedType === 'pdf' ? (
                  <div className="flex-1 min-h-0 flex flex-col bg-slate-900">
                    <PDFViewer
                      key={user.id}
                      url={apiUrl(user.identity_doc_url)}
                      onStatusChange={setPdfStatus}
                    />
                  </div>
                ) : loadingImage ? (
                  <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">
                    Memuat dokumen identitas...
                  </div>
                ) : loadError ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-red-300 text-sm gap-2">
                    <p className="font-bold text-white">Dokumen Tidak Dapat Ditampilkan</p>
                    <p className="text-xs font-mono bg-red-950/70 border border-red-500/30 px-3 py-2 rounded-lg text-red-200 max-w-md">
                      {loadError.message}
                    </p>
                    <p className="text-xs text-slate-400 max-w-md leading-relaxed mt-1">
                      {loadError.statusCode === 404
                        ? 'Berkas lama ini sudah tidak ada di disk server sebelum penyimpanan database aktif. Pemohon dapat mengunggah ulang dokumen dari Ruang Kerja Saya.'
                        : loadError.statusCode === 401 || loadError.statusCode === 403
                          ? 'Sesi Anda mungkin berakhir atau akun tidak memiliki izin. Silakan muat ulang halaman.'
                          : 'Terjadi gangguan jaringan saat mengambil berkas dokumen dari server.'}
                    </p>
                    <button
                      type="button"
                      onClick={handleRetryImage}
                      className="mt-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      🔄 Coba Muat Ulang
                    </button>
                  </div>
                ) : imageObjectUrl ? (
                  <div className="flex-1 min-h-0 overflow-auto p-4 flex items-center justify-center bg-slate-950">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imageObjectUrl}
                      alt={`Dokumen identitas ${user.name}`}
                      className="max-h-full max-w-full object-contain rounded-lg shadow-lg border border-slate-800"
                    />
                  </div>
                ) : null}
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-slate-500 text-sm p-6 text-center">
                Pendaftar tidak melampirkan dokumen legalitas.
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 sm:p-6 border-t border-slate-700/50 bg-slate-900/80 flex flex-wrap justify-end gap-3 items-center">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-medium text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Tutup
          </button>
          {user.kyc_status !== 'REJECTED' && (
            <button
              type="button"
              disabled={processing}
              onClick={() => onRequestReject(user)}
              className="px-4 py-2 rounded-xl text-sm font-medium bg-red-500/15 text-red-400 hover:bg-red-500 hover:text-white border border-red-500/30 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {user.kyc_status === 'VERIFIED' ? 'Cabut / Tolak Verifikasi' : 'Tolak Akun'}
            </button>
          )}
          {user.kyc_status !== 'VERIFIED' && (
            <button
              type="button"
              disabled={processing}
              onClick={() => onVerify(user.id)}
              className="px-5 py-2 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/20 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {processing ? 'Memproses...' : 'Verifikasi Akun'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function KycDocPreviewModal({
  user,
  processing = false,
  onClose,
  onVerify,
  onRequestReject,
  onDownloadError,
}: KycDocPreviewModalProps) {
  if (!user) return null;

  return (
    <KycDocPreviewContent
      key={user.id}
      user={user}
      processing={processing}
      onClose={onClose}
      onVerify={onVerify}
      onRequestReject={onRequestReject}
      onDownloadError={onDownloadError}
    />
  );
}
