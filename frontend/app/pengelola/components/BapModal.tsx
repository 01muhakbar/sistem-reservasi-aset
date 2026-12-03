import React, { useState, useRef } from 'react';
import SignatureCanvas from 'react-signature-canvas';
import { apiUrl } from '@/utils/api';
import { exportSignaturePng } from '@/utils/signatureHelper';

export default function BapModal({ schedule, onClose }: { schedule: any, onClose: () => void }) {
  const existingChecklist = schedule?.bap_checklist || {};
  const initialStatus =
    existingChecklist.status_kerusakan === 'RUSAK RINGAN' ||
    existingChecklist.status_kerusakan === 'RUSAK BERAT'
      ? existingChecklist.status_kerusakan
      : 'AMAN';

  const [statusKerusakan, setStatusKerusakan] = useState<'AMAN' | 'RUSAK RINGAN' | 'RUSAK BERAT'>(initialStatus);
  const [details, setDetails] = useState<string>(existingChecklist.detail_kerusakan || '');
  const [violatingVendor, setViolatingVendor] = useState<string>(existingChecklist.violating_vendor_name || '');
  const borrowedInventories: any[] = schedule?.booking?.inventories || [];
  const [inventoriesVerified, setInventoriesVerified] = useState<boolean>(
    borrowedInventories.length === 0 || Boolean(existingChecklist.inventories_verified)
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);
  const [generatedSignUrl, setGeneratedSignUrl] = useState<string | null>(null);
  const [generatedWaUrl, setGeneratedWaUrl] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const sigCanvas = useRef<any>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError('');

    if (statusKerusakan !== 'AMAN' && !details.trim()) {
      setError('Detail kerusakan fisik wajib diisi jika kondisi tidak AMAN.');
      return;
    }

    if (borrowedInventories.length > 0 && !inventoriesVerified) {
      setError('Mohon centang konfirmasi pemeriksaan inventaris ekstra terlebih dahulu.');
      return;
    }

    if (sigCanvas.current?.isEmpty()) {
      setError('Tanda tangan Pengelola wajib diisi.');
      return;
    }

    setLoading(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    try {
      const signatureData = exportSignaturePng(sigCanvas);

      const res = await fetch(apiUrl('/api/bap/init'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schedule_id: schedule.id,
          violating_vendor_name: statusKerusakan !== 'AMAN' && violatingVendor ? violatingVendor : null,
          bap_checklist: {
            status_kerusakan: statusKerusakan,
            detail_kerusakan: statusKerusakan === 'AMAN' ? null : details.trim(),
            violating_vendor_name: statusKerusakan !== 'AMAN' && violatingVendor ? violatingVendor : null,
            inventories_verified: borrowedInventories.length > 0 ? inventoriesVerified : true,
          },
          signature_pengelola: signatureData,
        }),
        credentials: 'include',
        signal: controller.signal,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Gagal membuat permintaan BAP (HTTP ${res.status}).`);
      } else {
        setGeneratedSignUrl(data.data?.signUrl || null);
        setGeneratedWaUrl(data.data?.waUrl || null);
        setIsSuccess(true);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setError('Koneksi timeout saat menyimpan BAP. Periksa jaringan internet Anda lalu coba lagi.');
      } else {
        setError(err?.message || 'Terjadi kesalahan saat memproses tanda tangan BAP.');
      }
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  const clearSignature = () => {
    sigCanvas.current?.clear();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
      <div className="glass-card max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-3xl p-6 relative">
        {isSuccess ? (
          <div className="flex flex-col items-center justify-center py-6 space-y-4 animate-in zoom-in duration-300 text-center">
            <div className="w-16 h-16 bg-green-500/20 rounded-full flex items-center justify-center">
              <span className="text-3xl">✅</span>
            </div>
            <h3 className="text-xl font-bold text-white">Inspeksi BAP Tersimpan!</h3>
            <p className="text-slate-400 text-sm px-2">
              Kirimkan tautan di bawah ini kepada panitia agar mereka membubuhkan tanda tangan digital serah terima aset.
            </p>
            {generatedSignUrl && (
              <div className="w-full p-3 rounded-xl bg-slate-900 border border-slate-700 text-xs font-mono text-blue-300 break-all">
                {generatedSignUrl}
              </div>
            )}
            <div className="flex flex-col sm:flex-row gap-2 w-full pt-2">
              {generatedWaUrl && (
                <a
                  href={generatedWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 bg-green-600 hover:bg-green-500 text-white font-semibold py-2.5 px-4 rounded-xl text-sm transition-colors"
                >
                  Kirim via WhatsApp ↗
                </a>
              )}
              {generatedSignUrl && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(generatedSignUrl);
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  }}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-white font-medium py-2.5 px-4 rounded-xl text-sm border border-slate-700 transition-colors"
                >
                  {copiedLink ? '✓ Tautan Disalin' : 'Salin Tautan'}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full mt-2 py-2.5 rounded-xl text-sm font-medium text-slate-300 hover:bg-slate-800 transition-colors"
            >
              Tutup & Kembali ke Dashboard
            </button>
          </div>
        ) : (
          <>
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold">Berita Acara Pemeriksaan (BAP)</h2>
              <button onClick={onClose} className="text-slate-500 hover:text-white">
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="mb-6 p-4 bg-slate-900/50 rounded-xl border border-slate-700 space-y-1">
              <p className="text-xs text-slate-400">Acara Pasca-Eksekusi:</p>
              <p className="font-semibold text-white">{schedule.booking?.event_name}</p>
              {schedule.venue?.name && (
                <p className="text-xs text-slate-400">🏛️ {schedule.venue.name}</p>
              )}
            </div>

            {borrowedInventories.length > 0 && (
              <div className="mb-6 p-4 bg-indigo-950/30 rounded-xl border border-indigo-500/30 space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                  📦 Inventaris Ekstra yang Dipinjam Acara Ini
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {borrowedInventories.map((bi: any) => (
                    <span
                      key={bi.id}
                      className="text-xs font-medium bg-indigo-500/15 text-indigo-200 border border-indigo-500/30 px-2.5 py-1 rounded-lg"
                    >
                      {bi.quantity_borrowed} {bi.inventory?.unit || 'unit'} {bi.inventory?.item_name}
                    </span>
                  ))}
                </div>
                <label className="flex items-start gap-2 pt-1 cursor-pointer text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={inventoriesVerified}
                    onChange={(e) => setInventoriesVerified(e.target.checked)}
                    className="mt-0.5 rounded border-slate-600 bg-slate-900 text-blue-600"
                  />
                  <span>
                    Saya telah memeriksa pengembalian &amp; kondisi fisik seluruh inventaris ekstra di atas (jika ada barang rusak/hilang, pilih status kerusakan di bawah).
                  </span>
                </label>
              </div>
            )}

            {error && <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm p-3 rounded-xl mb-6">{error}</div>}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-3">Kondisi Fasilitas Keseluruhan</label>
                <div className="flex gap-4">
                  <label className={`flex-1 flex flex-col items-center gap-2 p-3 rounded-xl border cursor-pointer transition-all ${statusKerusakan === 'AMAN' ? 'bg-green-500/20 border-green-500 text-green-400' : 'bg-slate-900/50 border-slate-700 hover:bg-slate-800'}`}>
                    <input type="radio" name="status" value="AMAN" className="hidden" checked={statusKerusakan === 'AMAN'} onChange={() => setStatusKerusakan('AMAN')} />
                    <span className="text-2xl">✅</span>
                    <span className="text-sm font-medium text-center">AMAN<br/><span className="text-xs opacity-70">(Tidak Ada Kerusakan)</span></span>
                  </label>
                  <label className={`flex-1 flex flex-col items-center gap-2 p-3 rounded-xl border cursor-pointer transition-all ${statusKerusakan === 'RUSAK RINGAN' ? 'bg-yellow-500/20 border-yellow-500 text-yellow-400' : 'bg-slate-900/50 border-slate-700 hover:bg-slate-800'}`}>
                    <input type="radio" name="status" value="RUSAK RINGAN" className="hidden" checked={statusKerusakan === 'RUSAK RINGAN'} onChange={() => setStatusKerusakan('RUSAK RINGAN')} />
                    <span className="text-2xl">⚠️</span>
                    <span className="text-sm font-medium text-center">RUSAK RINGAN</span>
                  </label>
                  <label className={`flex-1 flex flex-col items-center gap-2 p-3 rounded-xl border cursor-pointer transition-all ${statusKerusakan === 'RUSAK BERAT' ? 'bg-red-500/20 border-red-500 text-red-400' : 'bg-slate-900/50 border-slate-700 hover:bg-slate-800'}`}>
                    <input type="radio" name="status" value="RUSAK BERAT" className="hidden" checked={statusKerusakan === 'RUSAK BERAT'} onChange={() => setStatusKerusakan('RUSAK BERAT')} />
                    <span className="text-2xl">🚨</span>
                    <span className="text-sm font-medium text-center">RUSAK BERAT</span>
                  </label>
                </div>
              </div>

              {statusKerusakan !== 'AMAN' && (
                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-1.5">Detail Kerusakan Fisik</label>
                  <textarea 
                    rows={3}
                    className="w-full bg-slate-900/50 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
                    placeholder="Contoh: Ada 2 kursi patah..."
                    value={details}
                    onChange={(e) => setDetails(e.target.value)}
                  />
                </div>
              )}

              {statusKerusakan !== 'AMAN' && schedule.booking?.vendors?.length > 0 && (
                <div className="bg-red-500/10 border border-red-500/30 p-4 rounded-xl">
                  <label className="block text-sm font-medium text-red-200 mb-2">Pihak yang Bertanggung Jawab</label>
                  <select
                    value={violatingVendor}
                    onChange={(e) => setViolatingVendor(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-red-500 outline-none"
                  >
                    <option value="">
                      Panitia Penyelenggara ({schedule.booking?.user?.name || 'Pemohon'})
                    </option>
                    {schedule.booking.vendors.map((v: any) => (
                      <option key={v.id} value={v.vendor_name}>
                        Vendor: {v.vendor_name} ({v.vendor_category.replace('_', ' ')})
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-red-300 mt-2 opacity-80">
                    Pilih vendor jika murni kesalahan logistik agar ganti rugi dibebankan ke vendor dan mahasiswa tidak di-blacklist.
                  </p>
                </div>
              )}

              <div>
                <div className="flex justify-between items-end mb-1.5">
                  <label className="block text-sm font-medium text-slate-300">Tanda Tangan Pengelola</label>
                  <button type="button" onClick={clearSignature} className="text-xs text-red-400 hover:text-red-300">Bersihkan</button>
                </div>
                <div className="bg-white rounded-xl border-2 border-dashed border-slate-300 overflow-hidden">
                  <SignatureCanvas 
                    ref={sigCanvas}
                    penColor="blue"
                    canvasProps={{className: 'w-full h-40 cursor-crosshair'}}
                  />
                </div>
                <p className="text-xs text-slate-500 mt-2">Tanda tangan Anda sebagai bukti sah verifikasi kondisi gedung.</p>
              </div>

              <button 
                type="submit"
                disabled={loading}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3.5 rounded-xl shadow-lg shadow-blue-500/25 transition-all disabled:opacity-50 flex items-center justify-center"
              >
                {loading ? <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span> : 'Simpan & Minta Tanda Tangan Panitia'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
