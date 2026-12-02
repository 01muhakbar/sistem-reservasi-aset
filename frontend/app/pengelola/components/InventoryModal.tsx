import React, { useState, useEffect } from 'react';
import { apiUrl } from '@/utils/api';
import { INVENTORY_CATEGORIES, getInventoryCategoryMeta } from '@/utils/inventoryCategories';

export default function InventoryModal({ schedule, onClose }: { schedule: any, onClose: () => void }) {
  const [inventories, setInventories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [allocations, setAllocations] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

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

        <div className="mb-4 p-4 bg-slate-900/50 rounded-xl border border-slate-700 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs text-slate-400 mb-0.5">Acara:</p>
            <p className="font-semibold text-white">{schedule.booking?.event_name}</p>
          </div>
          {schedule.venue?.name && (
            <span className="text-xs bg-slate-800 text-slate-300 border border-slate-700 px-2.5 py-1 rounded-lg">
              🏛️ {schedule.venue.name}
            </span>
          )}
        </div>

        {/* Search & Category Filter */}
        <div className="mb-4 space-y-2.5">
          <input
            type="text"
            placeholder="Cari nama barang (mis. Kursi, Proyektor, Mic)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-900/70 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none"
          />
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                categoryFilter === 'ALL'
                  ? 'bg-blue-600 text-white border-blue-500'
                  : 'bg-slate-800/70 text-slate-400 border-slate-700 hover:text-slate-200'
              }`}
            >
              Semua
            </button>
            {INVENTORY_CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                onClick={() => setCategoryFilter(cat.key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  categoryFilter === cat.key
                    ? 'bg-blue-600 text-white border-blue-500'
                    : 'bg-slate-800/70 text-slate-400 border-slate-700 hover:text-slate-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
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
          <div className="space-y-3 max-h-[45vh] overflow-y-auto pr-2 custom-scrollbar">
            {inventories
              .filter((inv) => {
                const q = searchQuery.trim().toLowerCase();
                const matchSearch = !q || inv.item_name.toLowerCase().includes(q);
                const matchCat = categoryFilter === 'ALL' || (inv.category || 'LAINNYA') === categoryFilter;
                return matchSearch && matchCat;
              })
              .sort((a, b) => {
                const aAlloc = (a.current_allocated || 0) > 0 ? 1 : 0;
                const bAlloc = (b.current_allocated || 0) > 0 ? 1 : 0;
                if (aAlloc !== bAlloc) return bAlloc - aAlloc;
                const aMatch = a.is_venue_match === false ? 0 : 1;
                const bMatch = b.is_venue_match === false ? 0 : 1;
                if (aMatch !== bMatch) return bMatch - aMatch;
                return String(a.item_name).localeCompare(String(b.item_name));
              })
              .map(inv => {
              const isMaintenance = inv.status === 'maintenance';
              const isVenueMismatch = inv.is_venue_match === false;
              const isDisabled = isMaintenance || isVenueMismatch;
              const currentAllocated = typeof inv.current_allocated === 'number' ? inv.current_allocated : 0;
              const maxAllocatable = typeof inv.max_allocatable === 'number' ? inv.max_allocatable : inv.total_quantity;
              const remainingFree = typeof inv.available_stock === 'number' ? inv.available_stock : Math.max(0, maxAllocatable - currentAllocated);
              const borrowedByOthers = typeof inv.borrowed_by_others === 'number' ? inv.borrowed_by_others : 0;
              const unitLabel = inv.unit || 'unit';
              const catMeta = getInventoryCategoryMeta(inv.category);

              return (
                <div key={inv.id} className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 border rounded-xl ${isDisabled ? 'bg-slate-900/40 border-slate-800 opacity-75' : 'bg-slate-800/50 border-slate-700'}`}>
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h4 className="font-semibold text-slate-200">{inv.item_name}</h4>
                      <span className={`text-[10px] font-medium px-2 py-0.5 rounded border ${catMeta.badgeClass}`}>
                        {catMeta.label}
                      </span>
                      {inv.venue?.name && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-700">
                          {isVenueMismatch ? `Khusus ${inv.venue.name}` : `Lokasi: ${inv.venue.name}`}
                        </span>
                      )}
                      {currentAllocated > 0 && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">
                          Dialokasikan: {currentAllocated} {unitLabel}
                        </span>
                      )}
                      {isMaintenance && (
                        <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          Pemeliharaan
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-300 mt-1">
                      Sisa Bebas Tanggal Ini: <span className={remainingFree > 0 && !isDisabled ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>{isDisabled ? 0 : remainingFree}</span> / {inv.total_quantity} {unitLabel}
                      {borrowedByOthers > 0 ? ` · Dipinjam jadwal lain: ${borrowedByOthers} ${unitLabel}` : ''}
                    </p>
                    {inv.maintenance_notes && isMaintenance && (
                      <p className="text-[11px] text-amber-300/90 mt-1">Catatan: {inv.maintenance_notes}</p>
                    )}
                  </div>
                  <div className="flex gap-1.5 items-center shrink-0">
                    {!isDisabled && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setAllocations((prev) => ({
                              ...prev,
                              [inv.id]: Math.min(maxAllocatable, (prev[inv.id] ?? 0) + 5),
                            }))
                          }
                          className="text-[11px] px-2 py-1 rounded bg-slate-900 hover:bg-slate-700 text-slate-300 border border-slate-700"
                          title="Tambah 5"
                        >
                          +5
                        </button>
                      </>
                    )}
                    <input 
                      type="number"
                      min="0"
                      max={isDisabled ? 0 : maxAllocatable}
                      disabled={isDisabled}
                      value={allocations[inv.id] ?? 0}
                      onChange={(e) => setAllocations({ ...allocations, [inv.id]: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                      className="w-16 bg-slate-900/50 border border-slate-700 rounded-lg px-2 py-1.5 text-center text-white focus:ring-2 focus:ring-blue-500 outline-none disabled:opacity-50 text-sm"
                    />
                    <button 
                      onClick={() => handleAllocate(inv.id)}
                      disabled={saving || isDisabled}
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
