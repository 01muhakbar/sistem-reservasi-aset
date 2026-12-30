'use client';
import React, { useState, useEffect, useRef } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export type PdfViewerStatus = 'loading' | 'ready' | 'error';

interface PDFViewerProps {
  url: string;
  onStatusChange?: (status: PdfViewerStatus) => void;
}

export default function PDFViewer({ url, onStatusChange }: PDFViewerProps) {
  const [numPages, setNumPages] = useState<number>(1);
  const [pageNumber, setPageNumber] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const saved = sessionStorage.getItem(`pdf_page_${url}`);
      return saved ? parseInt(saved, 10) : 1;
    }
    return 1;
  });
  const [pdfData, setPdfData] = useState<ArrayBuffer | null>(null);
  const [fetchError, setFetchError] = useState<{ message: string; statusCode?: number } | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [containerWidth, setContainerWidth] = useState<number>(600);
  const containerRef = useRef<HTMLDivElement>(null);
  const onStatusChangeRef = useRef(onStatusChange);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width;
      if (width && width > 0) {
        setContainerWidth(Math.max(260, Math.min(680, Math.floor(width - 32))));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadPdf() {
      onStatusChangeRef.current?.('loading');
      setFetchError(null);
      setPdfData(null);
      try {
        const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
        if (!response.ok) {
          let serverError = `HTTP ${response.status}`;
          try {
            const errJson = await response.json();
            if (errJson?.error) serverError = errJson.error;
          } catch {
            // keep HTTP status fallback
          }
          if (!cancelled) {
            setFetchError({ message: serverError, statusCode: response.status });
            onStatusChangeRef.current?.('error');
          }
          return;
        }
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength === 0) {
          if (!cancelled) {
            setFetchError({ message: 'Berkas PDF kosong (0 bytes).' });
            onStatusChangeRef.current?.('error');
          }
          return;
        }
        if (!cancelled) {
          setPdfData(buffer);
          setPageNumber(1);
          onStatusChangeRef.current?.('ready');
        }
      } catch (err: unknown) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : '';
          setFetchError({ message: msg || 'Gagal mengambil dokumen PDF.' });
          onStatusChangeRef.current?.('error');
        }
      }
    }

    void loadPdf();
    return () => {
      cancelled = true;
    };
  }, [url, reloadNonce]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(`pdf_page_${url}`, pageNumber.toString());
    }
  }, [pageNumber, url]);

  function onDocumentLoadSuccess({ numPages: totalPages }: { numPages: number }) {
    setNumPages(totalPages);
    onStatusChangeRef.current?.('ready');
  }

  if (fetchError) {
    const isNotFound = fetchError.statusCode === 404;
    const isAuthError = fetchError.statusCode === 401 || fetchError.statusCode === 403;

    return (
      <div
        ref={containerRef}
        className="flex-1 w-full overflow-y-auto bg-slate-900/80 flex flex-col items-center justify-center p-8 text-center text-red-300"
      >
        <svg className="w-14 h-14 mb-4 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
          />
        </svg>
        <p className="text-base font-bold text-white mb-2">Dokumen Tidak Dapat Ditampilkan</p>
        <p className="text-xs font-mono bg-red-950/70 border border-red-500/30 px-3 py-2 rounded-lg text-red-200 max-w-md">
          {fetchError.message}
        </p>
        <p className="text-xs mt-4 text-slate-400 max-w-md leading-relaxed">
          {isNotFound
            ? 'Berkas PDF ini berasal dari pengajuan lama sebelum penyimpanan permanen database aktif, sehingga file fisiknya sudah tidak ada di server. Pengajuan baru akan tersimpan permanen di database.'
            : isAuthError
              ? 'Sesi login Anda mungkin telah berakhir atau akun tidak memiliki izin melihat berkas ini. Silakan muat ulang halaman atau masuk kembali.'
              : 'Terjadi gangguan jaringan saat mengambil berkas PDF dari server. Silakan coba muat ulang.'}
        </p>
        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          className="mt-4 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition-colors cursor-pointer"
        >
          🔄 Coba Muat Ulang
        </button>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="flex-1 w-full overflow-y-auto bg-slate-900/60 flex flex-col items-center justify-start py-5 px-4"
    >
      {pdfData ? (
        <Document
          file={pdfData}
          onLoadSuccess={onDocumentLoadSuccess}
          onLoadError={() => onStatusChangeRef.current?.('error')}
          loading={
            <div className="flex items-center justify-center text-slate-300 p-8 h-64 text-sm">
              Memuat halaman PDF...
            </div>
          }
          error={
            <div className="flex flex-col items-center justify-center h-full text-red-300 p-8 text-center text-sm">
              <p>Gagal merender dokumen. File PDF mungkin rusak atau tidak valid.</p>
            </div>
          }
        >
          <Page
            pageNumber={pageNumber}
            renderTextLayer={false}
            renderAnnotationLayer={false}
            className="shadow-xl"
            width={containerWidth}
          />
        </Document>
      ) : (
        <div className="flex items-center justify-center text-slate-300 p-8 h-64 text-sm">
          Mengunduh dokumen dari server...
        </div>
      )}

      {numPages > 1 && (
        <div className="flex items-center gap-4 mt-5 bg-slate-800 px-4 py-2 rounded-full border border-slate-700 shadow-lg">
          <button
            type="button"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((prev) => Math.max(prev - 1, 1))}
            className="p-1 rounded-full hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-white"
            aria-label="Halaman sebelumnya"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <span className="text-xs sm:text-sm font-medium text-slate-200">
            Halaman {pageNumber} dari {numPages}
          </span>
          <button
            type="button"
            disabled={pageNumber >= numPages}
            onClick={() => setPageNumber((prev) => Math.min(prev + 1, numPages))}
            className="p-1 rounded-full hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-white"
            aria-label="Halaman berikutnya"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
