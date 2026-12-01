'use client';
import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { apiUrl } from '@/utils/api';
import { buildLoginRedirectUrl } from '@/utils/urlState';

export default function UserDashboard() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();
  const [bookings, setBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorNotes, setErrorNotes] = useState<string | null>(null);
  const [toast, setToast] = useState<{ show: boolean; message: string; type: 'success' | 'error' }>({ show: false, message: '', type: 'success' });

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => {
      setToast(prev => ({ ...prev, show: false }));
    }, 3000);
  };

  const fetchBookings = () => {
    fetch(apiUrl('/api/bookings/my-bookings'), {
      credentials: 'include'
    })
      .then(res => res.json())
      .then(data => {
        setBookings(data.data || []);
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setLoading(false);
      });
  };

  useEffect(() => {
    if (!isAuthenticated) {
      router.push(buildLoginRedirectUrl('/login'));
      return;
    }
    if (!['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial'].includes(user?.role || '')) {
      if (user?.role === 'kasubdit') router.push('/admin');
      else if (user?.role === 'pengelola') router.push('/pengelola/dashboard');
      else if (user?.role === 'it_admin') router.push('/it-admin');
      else if (user?.role === 'auditor') router.push('/executive');
      else router.push('/login');
      return;
    }
    fetchBookings();
  }, [isAuthenticated, user, router]);

  useEffect(() => {
    const handleSystemDataUpdated = () => {
      fetchBookings();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('systemDataUpdated', handleSystemDataUpdated);
      return () => {
        window.removeEventListener('systemDataUpdated', handleSystemDataUpdated);
      };
    }
  }, []);

  const handleDownloadPDF = async (id: string) => {
    try {
      const res = await fetch(apiUrl(`/api/bookings/${id}/pdf`), {
        credentials: 'include'
      });
      if (!res.ok) throw new Error('Gagal mengunduh PDF');
      
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Surat_Izin_${id}.pdf`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }, 1000);
    } catch (e) {
      alert('Terjadi kesalahan saat mengunduh PDF.');
    }
  };

  const handleDownloadBAP = async (scheduleId: string, bookingCode: string) => {
    try {
      const res = await fetch(apiUrl(`/api/bap/${scheduleId}/download`), {
        credentials: 'include'
      });
      if (!res.ok) throw new Error('Gagal mengunduh BAP');
      
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BAP_${bookingCode}.pdf`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }, 1000);
    } catch (e) {
      alert('Terjadi kesalahan saat mengunduh BAP.');
    }
  };

  if (loading) return <div className="min-h-[60vh] flex items-center justify-center"><div className="w-8 h-8 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin"></div></div>;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Ruang Kerja Saya</h1>
        <p className="text-slate-400">Kelola riwayat pengajuan dan unduh dokumen legalitas Anda.</p>
      </div>

      {user?.role === 'umum_komersial' && (
        <div
          className={`mb-6 p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
            user.kyc_status === 'VERIFIED'
              ? 'bg-green-500/10 border-green-500/30 text-green-300'
              : user.kyc_status === 'REJECTED'
                ? 'bg-red-500/10 border-red-500/30 text-red-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
          }`}
        >
          <div>
            <div className="font-semibold text-sm flex items-center gap-2">
              <span>
                {user.kyc_status === 'VERIFIED'
                  ? 'Identitas Terverifikasi (KYC VERIFIED)'
                  : user.kyc_status === 'REJECTED'
                    ? 'Verifikasi Identitas Ditolak (KYC REJECTED)'
                    : `Menunggu Verifikasi Identitas (KYC ${user.kyc_status})`}
              </span>
            </div>
            <p className="text-xs opacity-85 mt-1">
              {user.kyc_status === 'VERIFIED'
                ? 'Dokumen legalitas Anda telah disetujui Kasubdit. Anda sudah dapat mengajukan pemesanan fasilitas.'
                : user.kyc_status === 'REJECTED'
                  ? 'Dokumen KTP/NIB Anda ditolak oleh Kasubdit. Silakan hubungi pengelola/Kasubdit untuk klarifikasi.'
                  : 'Dokumen KTP/NIB Anda sedang ditinjau Kasubdit. Fitur pengajuan booking akan terbuka otomatis setelah diverifikasi.'}
            </p>
          </div>
          {user.kyc_status === 'VERIFIED' && (
            <button
              type="button"
              onClick={() => router.push('/booking')}
              className="shrink-0 bg-green-600 hover:bg-green-700 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-colors"
            >
              + Ajukan Pemesanan
            </button>
          )}
        </div>
      )}

      {errorNotes && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="glass-card max-w-md w-full rounded-2xl p-6 relative">
            <h3 className="text-xl font-bold text-red-400 mb-4">Catatan Penolakan Kasubdit</h3>
            <div className="bg-slate-900/50 border border-slate-700 p-4 rounded-xl text-slate-300 text-sm mb-6">
              {errorNotes}
            </div>
            <button 
              onClick={() => setErrorNotes(null)}
              className="w-full bg-slate-800 hover:bg-slate-700 text-white font-medium py-2 rounded-xl transition-colors"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      <div className="glass-card rounded-2xl">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-800/50 border-b border-slate-700">
              <th className="p-4 font-semibold text-slate-300 rounded-tl-2xl">Nomor Registrasi / Surat</th>
              <th className="p-4 font-semibold text-slate-300">Kegiatan</th>
              <th className="p-4 font-semibold text-slate-300">Tanggal Pengajuan</th>
              <th className="p-4 font-semibold text-slate-300">Status</th>
              <th className="p-4 font-semibold text-slate-300 rounded-tr-2xl text-center">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/50">
            {bookings.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-slate-500">Belum ada riwayat pengajuan.</td>
              </tr>
            ) : bookings.map((b: any) => (
              <tr key={b.id} className="hover:bg-slate-800/30 transition-colors">
                <td className="p-4">
                  <div className="flex flex-col gap-1">
                    <button 
                      onClick={() => {
                        const text = b.nomor_surat || (b.status === 'pending' || b.status === 'pending_reschedule' ? 'Menunggu Persetujuan' : b.status === 'draft' ? 'Draft' : 'Belum Diterbitkan');
                        navigator.clipboard.writeText(text);
                        showToast('Nomor disalin!', 'success');
                      }}
                      className="font-mono text-xs text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 px-2 py-1 rounded w-fit text-left cursor-copy transition-colors focus:outline-none"
                      title="Salin Nomor Registrasi / Surat"
                    >
                      {b.nomor_surat ? b.nomor_surat : (b.status === 'pending' || b.status === 'pending_reschedule' ? 'Menunggu Persetujuan' : b.status === 'draft' ? 'Draft' : 'Belum Diterbitkan')}
                    </button>
                    <button 
                      onClick={() => {
                        navigator.clipboard.writeText(b.booking_code);
                        showToast('ID Tiket disalin!', 'success');
                      }}
                      className="text-[10px] text-slate-500 hover:text-slate-400 font-mono text-left cursor-copy transition-colors focus:outline-none mt-1"
                      title="Salin ID Tiket"
                    >
                      ID Tiket: {b.booking_code}
                    </button>
                  </div>
                </td>
                <td className="p-4 font-medium">{b.event_name}</td>
                <td className="p-4 text-sm text-slate-400">{new Date(b.created_at).toLocaleDateString('id-ID')}</td>
                <td className="p-4">
                  {b.status === 'draft' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-500/10 text-slate-400 border border-slate-500/20">Draft (Belum Submit)</span>
                  ) : b.status === 'pending' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-yellow-500/10 text-yellow-500">Pending</span>
                  ) : b.status === 'approved' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-green-500/10 text-green-500">Approved</span>
                  ) : b.status === 'rejected' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-red-500/10 text-red-500">Rejected</span>
                  ) : b.status === 'revoked' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-orange-500/10 text-orange-500">Revoked (Force Majeure)</span>
                  ) : b.status === 'pending_reschedule' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-purple-500/10 text-purple-400 border border-purple-500/20">🔄 Menunggu Persetujuan</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-500/10 text-slate-500">{b.status}</span>
                  )}
                </td>
                <td className="p-4 text-center">
                  {b.status === 'approved' ? (
                    <div className="flex flex-col gap-2">
                      <button 
                        onClick={() => handleDownloadPDF(b.id)}
                        className="bg-green-500/10 hover:bg-green-500 hover:text-white text-green-500 border border-green-500/20 px-4 py-2 rounded-lg text-xs font-medium transition-all w-full flex items-center justify-center gap-2"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        Unduh Surat Izin
                      </button>

                      {b.schedules?.some((s: any) => s.bap_status === 'COMPLETED') && (
                        <button 
                          onClick={() => {
                            const completedSchedule = b.schedules.find((s: any) => s.bap_status === 'COMPLETED');
                            if (completedSchedule) handleDownloadBAP(completedSchedule.id, b.booking_code);
                          }}
                          className="bg-blue-500/10 hover:bg-blue-500 hover:text-white text-blue-500 border border-blue-500/20 px-4 py-2 rounded-lg text-xs font-medium transition-all w-full flex items-center justify-center gap-2"
                        >
                          ✅ Unduh BAP Tanda Terima
                        </button>
                      )}
                    </div>
                  ) : b.status === 'rejected' ? (
                    <button 
                      onClick={() => setErrorNotes(b.admin_notes || 'Ditolak oleh sistem.')}
                      className="bg-red-500/10 hover:bg-red-500 hover:text-white text-red-500 border border-red-500/20 px-4 py-2 rounded-lg text-xs font-medium transition-all w-full"
                    >
                      Baca Catatan Penolakan
                    </button>
                  ) : b.status === 'revoked' ? (
                    <button 
                      onClick={() => router.push(`/booking?reschedule_id=${b.id}`)}
                      className="bg-orange-500 hover:bg-orange-600 text-white border border-orange-500/20 px-4 py-2 rounded-lg text-xs font-bold transition-all w-full flex items-center justify-center gap-2 shadow-lg shadow-orange-500/20"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                      Pilih Jadwal Pengganti
                    </button>

                  ) : b.status === 'draft' ? (
                    <button 
                      onClick={() => router.push(`/booking?draft_id=${b.id}`)}
                      className="bg-blue-500 hover:bg-blue-600 text-white border border-blue-500/20 px-4 py-2 rounded-lg text-xs font-bold transition-all w-full flex items-center justify-center gap-2 shadow-lg shadow-blue-500/20"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 5l7 7-7 7M5 5l7 7-7 7" />
                      </svg>
                      Lanjutkan Pengajuan
                    </button>
                  ) : b.status === 'pending_reschedule' ? (
                    <span className="text-xs text-purple-400">Diprioritaskan</span>
                  ) : (
                    <span className="text-xs text-slate-500">Menunggu Verifikasi</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Premium Toast Notification */}
      <div className={`fixed bottom-6 right-6 z-50 transform transition-all duration-300 ease-out ${
          toast.show ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-10 opacity-0 scale-95 pointer-events-none'
        }`}>
        <div className={`flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg border backdrop-blur-md ${
            toast.type === 'success' ? 'bg-green-500/20 text-green-400 border-green-500/30' : 'bg-red-500/20 text-red-400 border-red-500/30'
          }`}>
          <div className="mt-0.5">
            {toast.type === 'success' ? (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            ) : (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            )}
          </div>
          <div>
            <h4 className="text-sm font-bold">
              {toast.type === 'success' ? 'Berhasil' : 'Gagal'}
            </h4>
            <p className="text-slate-400 text-sm">{toast.message}</p>
          </div>
          <button onClick={() => setToast(prev => ({ ...prev, show: false }))} className="ml-2 text-slate-400 hover:text-white transition-colors">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
      </div>
    </div>
  );
}
