import React, { useState, useEffect } from 'react';
import { apiUrl } from '@/utils/api';

export default function InventoryModal({ schedule, onClose }: { schedule: any, onClose: () => void }) {
  const [inventories, setInventories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [allocations, setAllocations] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    fetchInventories();
    // Pre-fill allocations from existing data
    const existing = schedule.booking?.inventories || [];
    const allocMap: Record<string, number> = {};
    existing.forEach((inv: any) => {
      allocMap[inv.inventory_id] = inv.quantity_borrowed;
    });
    setAllocations(allocMap);
  }, [schedule]);

  const fetchInventories = async () => {
    try {
      const bookingQuery = schedule?.booking_id
        ? `?booking_id=${encodeURIComponent(schedule.booking_id)}`
        : '';
      const res = await fetch(apiUrl(`/api/operations/inventories${bookingQuery}`), { credentials: 'include' });
      const data = await res.json();
      if (res.ok) setInventories(data.data || []);
    } catch (err) {
      console.error(err);
    }
    setLoading(false);
  };

  const handleAllocate = async (inventory_id: string) => {
    const qty = allocations[inventory_id] ?? 0;
    if (qty < 0) return;

    setSaving(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch(apiUrl('/api/operations/inventories/allocate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          booking_id: schedule.booking_id,
          inventory_id,
          quantity: qty
        }),
        credentials: 'include'
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal mengalokasikan inventaris.');
      } else {
        setSuccessMsg(data.message || 'Inventaris berhasil diperbarui!');
        await fetchInventories();
        setTimeout(() => setSuccessMsg(''), 3000);
      }
    } catch (err) {
      setError('Kesalahan jaringan.');
    }
    setSaving(false);
  };

  const handleSaveAll = async () => {
    const changedItems = inventories.filter((inv) => {
      if (inv.status === 'maintenance') return false;
      const desired = allocations[inv.id] ?? 0;
      const current = typeof inv.current_allocated === 'number' ? inv.current_allocated : 0;
      return desired !== current;
    });

    if (changedItems.length === 0) {
      setSuccessMsg('Semua alokasi sudah sesuai, tidak ada perubahan.');
      setTimeout(() => setSuccessMsg(''), 2500);
      return;
    }

    setSaving(true);
    setError('');
    setSuccessMsg('');
    try {
      for (const inv of changedItems) {
        const res = await fetch(apiUrl('/api/operations/inventories/allocate'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            booking_id: schedule.booking_id,
            inventory_id: inv.id,
            quantity: allocations[inv.id] ?? 0,
          }),
          credentials: 'include',
        });
        const data = await res.json();
        if (!res.ok) {
          setError(`${inv.item_name}: ${data.error || 'Gagal menyimpan alokasi.'}`);
          await fetchInventories();
          setSaving(false);
          return;
        }
      }
      await fetchInventories();
      setSuccessMsg(`${changedItems.length} item inventaris berhasil diperbarui.`);
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch {
      setError('Kesalahan jaringan saat menyimpan semua alokasi.');
    }
    setSaving(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
      <div className="glass-card max-w-lg w-full rounded-3xl p-6 relative">
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-xl font-bold">Kelola Inventaris Ekstra</h2>
          <button onClick={onClose} className="text-slate-500 hover:text-white">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="mb-6 p-4 bg-slate-900/50 rounded-xl border border-slate-700">
          <p className="text-sm text-slate-400 mb-1">Acara:</p>
          <p className="font-semibold text-white">{schedule.booking?.event_name}</p>
        </div>

        {error && <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm p-3 rounded-xl mb-6 flex items-center gap-2"><svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>{error}</div>}
        
        {successMsg && (
          <div className="bg-green-500/10 border border-green-500/30 text-green-400 text-sm p-3 rounded-xl mb-6 flex items-center gap-2 animate-in fade-in slide-in-from-top-2 duration-300">
            <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
            {successMsg}
          </div>
        )}

        {loading ? (
          <div className="flex justify-center p-8"><div className="w-6 h-6 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin"></div></div>
        ) : (
          <div className="space-y-4 max-h-[50vh] overflow-y-auto pr-2 custom-scrollbar">
            {inventories.map(inv => {
              const isMaintenance = inv.status === 'maintenance';
              const currentAllocated = typeof inv.current_allocated === 'number' ? inv.current_allocated : 0;
              const maxAllocatable = typeof inv.max_allocatable === 'number' ? inv.max_allocatable : inv.total_quantity;
              const remainingFree = typeof inv.available_stock === 'number' ? inv.available_stock : Math.max(0, maxAllocatable - currentAllocated);
              const borrowedByOthers = typeof inv.borrowed_by_others === 'number' ? inv.borrowed_by_others : 0;

              return (
                <div key={inv.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-slate-800/50 border border-slate-700 rounded-xl">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-semibold text-slate-200">{inv.item_name}</h4>
                      {currentAllocated > 0 && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">
                          Dialokasikan: {currentAllocated}
                        </span>
                      )}
                      {isMaintenance && (
                        <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          Pemeliharaan
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-300 mt-1">
                      Sisa Bebas Tanggal Ini: <span className={remainingFree > 0 && !isMaintenance ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>{isMaintenance ? 0 : remainingFree}</span> / {inv.total_quantity}
                      {borrowedByOthers > 0 ? ` · Dipinjam jadwal lain: ${borrowedByOthers}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-2 items-center">
                    <input 
                      type="number"
                      min="0"
                      max={isMaintenance ? 0 : maxAllocatable}
                      disabled={isMaintenance}
                      value={allocations[inv.id] ?? 0}
                      onChange={(e) => setAllocations({ ...allocations, [inv.id]: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                      className="w-20 bg-slate-900/50 border border-slate-700 rounded-lg px-3 py-1.5 text-center text-white focus:ring-2 focus:ring-blue-500 outline-none disabled:opacity-50"
                    />
                    <button 
                      onClick={() => handleAllocate(inv.id)}
                      disabled={saving || isMaintenance}
                      className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                    >
                      Simpan
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-6 pt-4 border-t border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={saving || loading}
            className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-xl text-sm font-medium transition-colors disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Simpan Semua Perubahan'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600/60 px-4 py-2 rounded-xl text-sm font-medium transition-colors"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
