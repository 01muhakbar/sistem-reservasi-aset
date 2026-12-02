export type InventoryCategoryKey =
  | 'MEBEL'
  | 'AUDIO_VISUAL'
  | 'KELISTRIKAN'
  | 'PROTOKOL'
  | 'LAINNYA';

export const INVENTORY_CATEGORIES: Array<{
  key: InventoryCategoryKey;
  label: string;
  badgeClass: string;
}> = [
  { key: 'MEBEL', label: 'Mebel & Furnitur', badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
  { key: 'AUDIO_VISUAL', label: 'Audio & Visual', badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' },
  { key: 'KELISTRIKAN', label: 'Kelistrikan', badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  { key: 'PROTOKOL', label: 'Protokol & Tata Ruang', badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
  { key: 'LAINNYA', label: 'Lainnya', badgeClass: 'bg-slate-700/60 text-slate-300 border-slate-600' },
];

export const INVENTORY_UNIT_OPTIONS = ['unit', 'buah', 'set', 'paket', 'meter'];

export function getInventoryCategoryMeta(category?: string | null) {
  const key = (category || 'LAINNYA').toUpperCase();
  return INVENTORY_CATEGORIES.find((c) => c.key === key) || INVENTORY_CATEGORIES[INVENTORY_CATEGORIES.length - 1];
}
