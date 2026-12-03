'use client';
import React, { useEffect, useState, useRef } from 'react';
import { useParams } from 'next/navigation';
import SignatureCanvas from 'react-signature-canvas';
import { apiUrl } from '@/utils/api';
import { exportSignaturePng } from '@/utils/signatureHelper';

export default function BapSignPage() {
  const { token } = useParams();
  const [schedule, setSchedule] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [pdfUrl, setPdfUrl] = useState('');
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const sigCanvas = useRef<any>(null);

  useEffect(() => {
    fetchBapData();
  }, [token]);

  const fetchBapData = async () => {
    try {
      const res = await fetch(apiUrl(`/api/bap/verify/${token}`), { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSchedule(data.data);
        if (data.completed) {
          setPdfUrl(data.downloadUrl || `/api/bap/token/${token}/download`);
          setSuccess(true);
        }
      } else {
        setError(data.error || 'Data tidak ditemukan.');
      }
    } catch {
      setError('Gagal menghubungi server.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!pdfUrl || downloadingPdf) return;
    setDownloadError('');
    setDownloadingPdf(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    try {
      const res = await fetch(apiUrl(pdfUrl), {
        credentials: 'include',
        signal: controller.signal,
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setDownloadError(errData.error || `Gagal mengunduh PDF BAP (HTTP ${res.status}).`);
        return;
      }

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/pdf')) {
        const errData = await res.json().catch(() => ({}));
        setDownloadError(errData.error || 'Respons server bukan file PDF yang valid.');
        return;
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const fallbackName = `BAP_${schedule?.booking?.booking_code || 'Baruga'}.pdf`;
      const disp = res.headers.get('content-disposition') || '';
      const match = /filename="?([^"]+)"?/i.exec(disp);
      a.download = match?.[1] || fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setDownloadError('Koneksi timeout saat mengunduh PDF. Silakan coba lagi.');
      } else {
        setDownloadError(err?.message || 'Terjadi kesalahan saat mengunduh file PDF.');
      }
    } finally {
      clearTimeout(timeoutId);
      setDownloadingPdf(false);
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitError('');

    if (sigCanvas.current?.isEmpty()) {
      setSubmitError('Mohon bubuhkan tanda tangan Anda terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    try {
      const signatureData = exportSignaturePng(sigCanvas);

      const res = await fetch(apiUrl(`/api/bap/finalize/${token}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signature_pengguna: signatureData }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        setPdfUrl(data.downloadUrl);
        setSuccess(true);
      } else {
        setSubmitError(data.error || `Gagal menyimpan tanda tangan (HTTP ${res.status}).`);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setSubmitError('Koneksi timeout saat mengirim tanda tangan. Silakan coba lagi.');
      } else {
        setSubmitError(err?.message || 'Terjadi kesalahan jaringan saat menyimpan tanda tangan.');
      }
    } finally {
      clearTimeout(timeoutId);
      setSubmitting(false);
    }
  };

  const clearSignature = () => {
    sigCanvas.current?.clear();
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-slate-950"><div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full"></div></div>;

  if (error) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 p-4">
      <div className="bg-red-500/10 border border-red-500/30 text-red-400 p-6 rounded-2xl max-w-md text-center">
        <h2 className="text-xl font-bold mb-2">Tautan Kedaluwarsa</h2>
        <p>{error}</p>
      </div>
    </div>
  );

  if (success) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 p-4">
      <div className="bg-green-500/10 border border-green-500/30 text-green-400 p-8 rounded-2xl max-w-md text-center">
        <div className="w-16 h-16 bg-green-500/20 rounded-full flex items-center justify-center mx-auto mb-4 text-3xl">✅</div>
        <h2 className="text-2xl font-bold mb-2 text-white">Selesai!</h2>
        <p>Berita Acara Pemeriksaan telah berhasil ditandatangani.</p>
        <p className="text-sm mt-4 text-green-300/80 mb-6">
          Anda dapat langsung mengunduh salinan resmi PDF BAP melalui tombol di bawah ini atau dari Dashboard Anda.
        </p>
        
        {downloadError && (
          <div className="mb-4 bg-red-500/10 border border-red-500/30 text-red-300 text-xs p-3 rounded-xl text-left">
            {downloadError}
          </div>
        )}

        {pdfUrl && (
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf}
            className="w-full inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl font-medium transition-all shadow-lg shadow-blue-500/20 disabled:opacity-50 cursor-pointer"
          >
            {downloadingPdf ? (
              <>
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                <span>Menyiapkan PDF BAP...</span>
              </>
            ) : (
              <>
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                <span>Unduh Salinan PDF</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );

  const checklist = schedule?.bap_checklist || {};

  return (
    <div className="min-h-screen bg-slate-950 text-slate-300 py-12 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto glass-card rounded-3xl p-6 sm:p-10 shadow-2xl">
        <div className="text-center mb-8 pb-8 border-b border-slate-700/50">
          <h1 className="text-2xl font-bold text-white mb-2">Penandatanganan BAP</h1>
          <p className="text-slate-400">Verifikasi Kondisi Akhir Penggunaan Fasilitas</p>
        </div>

        <div className="space-y-6 mb-10">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-slate-900/50 p-4 rounded-xl border border-slate-800">
              <span className="block text-xs text-slate-500 mb-1">Acara</span>
              <span className="font-semibold text-white">{schedule?.booking?.event_name}</span>
            </div>
            <div className="bg-slate-900/50 p-4 rounded-xl border border-slate-800">
              <span className="block text-xs text-slate-500 mb-1">Gedung</span>
              <span className="font-semibold text-white">{schedule?.venue?.name}</span>
            </div>
          </div>
          
          <div className="bg-slate-900/50 p-5 rounded-xl border border-slate-800">
            <h3 className="text-sm font-bold text-white mb-4 uppercase tracking-wider">Hasil Inspeksi Pengelola</h3>
            
            <div className="space-y-4">
              <div className="flex justify-between items-center border-b border-slate-800 pb-3">
                <span className="text-slate-400">Kondisi Kebersihan & Utuh</span>
                <span className={`font-medium px-3 py-1 rounded-full text-xs ${
                  checklist.status_kerusakan === 'AMAN' ? 'bg-green-500/20 text-green-400' :
                  checklist.status_kerusakan === 'RUSAK RINGAN' ? 'bg-yellow-500/20 text-yellow-400' :
                  'bg-red-500/20 text-red-400'
                }`}>
                  {checklist.status_kerusakan || 'Tidak Diketahui'}
                </span>
              </div>
              
              {checklist.detail_kerusakan && (
                <div className="pt-2">
                  <span className="block text-xs text-slate-500 mb-1">Catatan Tambahan:</span>
                  <p className="text-sm text-red-300 bg-red-950/30 p-3 rounded-lg border border-red-900/50">
                    {checklist.detail_kerusakan}
                  </p>
                </div>
              )}
              {checklist.violating_vendor_name && (
                <div className="pt-2">
                  <span className="block text-xs text-slate-500 mb-1">Pihak Penanggung Jawab Logistik:</span>
                  <p className="text-sm text-amber-300 bg-amber-950/30 p-3 rounded-lg border border-amber-900/40">
                    Vendor: {checklist.violating_vendor_name}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mb-8">
          <div className="flex justify-between items-end mb-2">
            <label className="block text-sm font-bold text-white">Tanda Tangan Panitia (Pengguna)</label>
            <button onClick={clearSignature} className="text-xs text-red-400 hover:text-red-300">Ulangi Tanda Tangan</button>
          </div>
          <div className="bg-white rounded-xl border-2 border-slate-700 overflow-hidden shadow-inner">
            <SignatureCanvas 
              ref={sigCanvas}
              penColor="black"
              canvasProps={{className: 'w-full h-48 cursor-crosshair'}}
            />
          </div>
          <p className="text-xs text-slate-500 mt-3 text-center">Dengan menandatangani ini, saya menyatakan menyetujui hasil inspeksi di atas dan bertanggung jawab atas fasilitas yang digunakan.</p>
        </div>

        {submitError && (
          <div className="mb-4 bg-red-500/10 border border-red-500/30 text-red-400 text-sm p-3 rounded-xl">
            {submitError}
          </div>
        )}

        <button 
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-4 rounded-xl shadow-lg shadow-blue-500/25 transition-all text-lg flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {submitting ? (
            <span className="w-6 h-6 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
          ) : (
            'Setujui & Tanda Tangani'
          )}
        </button>
      </div>
    </div>
  );
}
