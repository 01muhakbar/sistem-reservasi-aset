'use client';
import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import InventoryModal from '../components/InventoryModal';
import BapModal from '../components/BapModal';
import GatepassModal from '../components/GatepassModal';
import { generatePengelolaWAMessage } from '../../../utils/whatsappHelper';
import { apiUrl } from '@/utils/api';
import { buildLoginRedirectUrl } from '@/utils/urlState';

export default function PengelolaDashboard() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();

  const [schedules, setSchedules] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedScheduleForInv, setSelectedScheduleForInv] = useState<any | null>(null);
  const [selectedScheduleForBap, setSelectedScheduleForBap] = useState<any | null>(null);
  const [selectedScheduleForGatepass, setSelectedScheduleForGatepass] = useState<any | null>(null);
  const [waDropdownOpen, setWaDropdownOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      router.push(buildLoginRedirectUrl('/staff/login'));
      return;
    }
    if (user?.role !== 'pengelola') {
      router.push(user?.role === 'kasubdit' ? '/admin' : '/user/dashboard');
      return;
    }
    fetchRoster();
  }, [isAuthenticated, user, router]);

  useEffect(() => {
    const handleSystemDataUpdated = () => {
      fetchRoster();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('systemDataUpdated', handleSystemDataUpdated);
      return () => {
        window.removeEventListener('systemDataUpdated', handleSystemDataUpdated);
      };
    }
  }, []);

  const fetchRoster = async () => {
    setLoading(true);
    try {
      const res = await fetch(apiUrl('/api/operations/daily-roster'), {
        credentials: 'include'
      });
      const data = await res.json();
      if (res.ok) {
        setSchedules(data.data || []);
      } else {
        setError(data.error || 'Gagal memuat jadwal.');
      }
    } catch (err) {
      setError('Kesalahan jaringan.');
    }
    setLoading(false);
  };

  const getStatusColor = (usageType: string) => {
    if (usageType.includes('gladi')) return 'border-orange-500 bg-orange-500/10 text-orange-400';
    return 'border-blue-500 bg-blue-500/10 text-blue-400';
  };

  const handleWhatsAppClick = (type: string, booking: any) => {
    if (!booking.whatsapp_number) {
      alert("Nomor WhatsApp tidak tersedia untuk pemesan ini.");
      return;
    }
    const message = generatePengelolaWAMessage(type, booking.event_name);
    const waUrl = `https://wa.me/${booking.whatsapp_number}?text=${message}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center"><div className="w-8 h-8 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin"></div></div>;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Monitor Eksekusi Harian</h1>
        <p className="text-slate-400">Jadwal lapangan 7 hari ke depan (Roster Mingguan).</p>
      </div>

      {error && <div className="bg-red-500/10 border border-red-500/30 p-4 rounded-xl text-red-400 mb-6">{error}</div>}

      <div className="space-y-6">
        {schedules.length === 0 ? (
          <div className="glass-card p-12 text-center text-slate-500 rounded-2xl">
            Tidak ada agenda eksekusi dalam 7 hari ke depan.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {schedules.map(schedule => {
              const isPastEvent = new Date() > new Date(schedule.end_time);
              const isBapUnlocked = new Date() >= new Date(schedule.start_time);
              const inventories = schedule.booking?.inventories || [];

              return (
                <div key={schedule.id} className={`glass-card p-6 rounded-2xl border-l-4 ${getStatusColor(schedule.usage_type)} flex flex-col justify-between h-full`}>
                  <div>
                    <div className="flex justify-between items-start mb-4">
                      <span className="text-sm font-semibold uppercase tracking-wider">{new Date(schedule.start_time).toLocaleDateString('id-ID')}</span>
                      <div className="flex gap-2 relative">
                        <span className="text-xs bg-slate-800 px-2 py-1 rounded-md text-slate-300">
                          {new Date(schedule.start_time).toLocaleTimeString('id-ID', {hour:'2-digit', minute:'2-digit'})} - {new Date(schedule.end_time).toLocaleTimeString('id-ID', {hour:'2-digit', minute:'2-digit'})}
                        </span>
                        
                        <button 
                          onClick={() => setWaDropdownOpen(waDropdownOpen === schedule.id ? null : schedule.id)}
                          className="bg-green-500/10 text-green-500 hover:bg-green-500 hover:text-white border border-green-500/20 p-1 rounded-md transition-all flex items-center justify-center"
                          title="Hubungi Panitia (WhatsApp)"
                        >
                          <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
                            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.888-.788-1.489-1.761-1.663-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/>
                          </svg>
                        </button>
                        
                        {waDropdownOpen === schedule.id && (
                          <div className="absolute top-full mt-2 right-0 w-56 bg-slate-800 border border-slate-700 rounded-lg shadow-xl overflow-hidden z-20 animate-in fade-in zoom-in-95 duration-200">
                            <button onClick={() => { handleWhatsAppClick('LOADING', schedule.booking); setWaDropdownOpen(null); }} className="w-full text-left px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-700 hover:text-white transition-colors flex items-center gap-2">
                              <span>📦</span> Koordinasi Loading Vendor
                            </button>
                            <button onClick={() => { handleWhatsAppClick('INVENTORY', schedule.booking); setWaDropdownOpen(null); }} className="w-full text-left px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-700 hover:text-white transition-colors flex items-center gap-2">
                              <span>🪑</span> Penambahan Inventaris
                            </button>
                            <button onClick={() => { handleWhatsAppClick('BAP_CLEARANCE', schedule.booking); setWaDropdownOpen(null); }} className="w-full text-left px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-700 hover:text-white transition-colors flex items-center gap-2">
                              <span>📝</span> Inspeksi Final (BAP)
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    <h3 className="text-xl font-bold text-white mb-1">{schedule.booking?.event_name}</h3>
                    {schedule.booking?.vendors && schedule.booking.vendors.length > 0 && (
                      <span className="inline-block mt-1 mb-2 bg-yellow-100 text-yellow-800 text-xs px-2 py-1 rounded-full border border-yellow-200 shadow-sm">
                        🚚 Logistik Eksternal
                      </span>
                    )}
                    <p className="text-sm text-slate-400 mb-4">{schedule.booking?.user?.name} - {schedule.booking?.user?.department_or_faculty}</p>
                    
                    <div className="mb-4">
                      <span className="text-xs text-slate-500 block mb-1">Gedung</span>
                      <p className="text-sm font-medium">{schedule.venue?.name}</p>
                    </div>

                    <div className="mb-6">
                      <span className="text-xs text-slate-500 block mb-2">Inventaris Ekstra (Add-ons)</span>
                      <div className="flex flex-wrap gap-2">
                        {inventories.length === 0 ? (
                          <span className="text-xs text-slate-600 italic">Tidak ada</span>
                        ) : inventories.map((inv: any) => (
                          <span key={inv.id} className="text-xs font-medium bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 px-2.5 py-1 rounded-full">
                            + {inv.quantity_borrowed} {inv.inventory?.item_name}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 mt-4 pt-4 border-t border-slate-700/50">
                    {schedule.booking?.vendors && schedule.booking.vendors.length > 0 && (
                      <button 
                        onClick={() => setSelectedScheduleForGatepass(schedule)}
                        className="w-full bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold py-2.5 rounded-xl shadow-lg shadow-blue-500/20 transition-all flex items-center justify-center gap-2"
                      >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
                        Buka Gatepass Vendor
                      </button>
                    )}

                    <button 
                      onClick={() => setSelectedScheduleForInv(schedule)}
                      className="w-full bg-slate-800 hover:bg-slate-700 text-white text-sm font-medium py-2.5 rounded-xl transition-all"
                    >
                      Kelola Inventaris
                    </button>

                    {schedule.bap_status === 'COMPLETED' ? (
                      <a 
                        href={apiUrl(`/api/bap/${schedule.id}/download`)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full bg-green-500/10 hover:bg-green-500 hover:text-white text-green-400 text-center text-sm font-medium py-2.5 rounded-xl border border-green-500/20 transition-all flex items-center justify-center gap-2"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                        Unduh PDF BAP
                      </a>
                    ) : schedule.bap_status === 'IN_PROGRESS' || isBapUnlocked ? (
                      <button 
                        onClick={() => setSelectedScheduleForBap(schedule)}
                        className="w-full bg-red-600 hover:bg-red-700 text-white text-sm font-bold py-2.5 rounded-xl shadow-lg shadow-red-500/20 transition-all animate-pulse"
                      >
                        Mulai Inspeksi BAP
                      </button>
                    ) : (
                      <div className="w-full bg-slate-900/50 text-slate-500 text-center text-xs font-medium py-2.5 rounded-xl border border-slate-800">
                        Acara Belum Dimulai (BAP Dikunci)
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {selectedScheduleForInv && (
        <InventoryModal 
          schedule={selectedScheduleForInv} 
          onClose={() => { setSelectedScheduleForInv(null); fetchRoster(); }} 
        />
      )}

      {selectedScheduleForBap && (
        <BapModal 
          schedule={selectedScheduleForBap} 
          onClose={() => { setSelectedScheduleForBap(null); fetchRoster(); }} 
        />
      )}

      {selectedScheduleForGatepass && (
        <GatepassModal 
          schedule={selectedScheduleForGatepass} 
          onClose={() => { setSelectedScheduleForGatepass(null); fetchRoster(); }} 
        />
      )}
    </div>
  );
}
