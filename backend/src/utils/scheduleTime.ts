export const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

export function isValidDateStr(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidTimeStr(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export const GLADI_MIN_START_TIME = '07:30';
export const GLADI_MAX_END_TIME = '16:00';

export function validateGladiTimeWindow(startTime: string, endTime: string): string | null {
  if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime)) {
    return 'Format jam Gladi Resik tidak valid.';
  }
  if (endTime <= startTime) {
    return 'Jam selesai Gladi Resik harus lebih besar dari jam mulai.';
  }
  if (startTime < GLADI_MIN_START_TIME || endTime > GLADI_MAX_END_TIME) {
    return `Jam Gladi Resik wajib berada dalam jam operasional ${GLADI_MIN_START_TIME}–${GLADI_MAX_END_TIME} WITA.`;
  }
  return null;
}

/**
 * Converts a YYYY-MM-DD calendar string and HH:mm clock time to an exact Asia/Makassar (+08:00) Date.
 */
export function toWitaDate(dateStr: string, timeStr: string): Date {
  return new Date(`${dateStr}T${timeStr}:00+08:00`);
}

/**
 * Extracts a YYYY-MM-DD string in WITA (+08:00) from either a pure date string or an ISO timestamp/Date.
 */
export function extractWitaDateStr(input: unknown): string | null {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (isValidDateStr(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return formatDateAsWitaDateStr(parsed);
  }
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    return formatDateAsWitaDateStr(input);
  }
  return null;
}

export function formatDateAsWitaDateStr(date: Date): string {
  const wita = new Date(date.getTime() + WITA_OFFSET_MS);
  const y = wita.getUTCFullYear();
  const m = String(wita.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wita.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function extractWitaTimeStr(input: unknown, fallback = '08:00'): string {
  if (typeof input === 'string' && isValidTimeStr(input.trim())) {
    return input.trim();
  }
  const parsed = input instanceof Date ? input : typeof input === 'string' ? new Date(input) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return fallback;
  const wita = new Date(parsed.getTime() + WITA_OFFSET_MS);
  const hh = String(wita.getUTCHours()).padStart(2, '0');
  const mm = String(wita.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getTodayWitaDateStr(): string {
  return formatDateAsWitaDateStr(new Date());
}

export function getCurrentWitaTimeStr(): string {
  const wita = new Date(Date.now() + WITA_OFFSET_MS);
  const hh = String(wita.getUTCHours()).padStart(2, '0');
  const mm = String(wita.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function computeDaysUntilWitaDate(targetDateStr: string): number {
  const todayStr = getTodayWitaDateStr();
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const [sy, sm, sd] = targetDateStr.split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(sy, sm - 1, sd);
  return Math.round((targetUtc - todayUtc) / (24 * 60 * 60 * 1000));
}

export function enumerateDateStrings(startStr: string, endStr: string): string[] {
  const [sy, sm, sd] = startStr.split('-').map(Number);
  const [ey, em, ed] = endStr.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  const result: string[] = [];
  while (cur <= end) {
    const y = cur.getUTCFullYear();
    const m = String(cur.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cur.getUTCDate()).padStart(2, '0');
    result.push(`${y}-${m}-${d}`);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return result;
}

export function computeLeadMonthsWita(targetDateStr: string): number {
  const todayStr = getTodayWitaDateStr();
  const [ty, tm] = todayStr.split('-').map(Number);
  const [sy, sm] = targetDateStr.split('-').map(Number);
  return (sy - ty) * 12 + (sm - tm);
}

const HEAVY_VENDOR_CATEGORIES = new Set([
  'RIGGING',
  'LED_VIDEOTRON',
  'SOUND_SYSTEM',
  'LIGHTING',
  'SUPPORT_EQUIPMENT',
]);

export function computeVendorSchedulesAndBuffers(params: {
  vendors: any[];
  gladiStartObj: Date | null;
  loadingReferenceStartObj?: Date | null;
  actualEventEndObj: Date;
  teardownReferenceEndObj: Date;
  baseSetupBuffer?: number;
  baseTeardownBuffer?: number;
}) {
  const baseSetup = params.baseSetupBuffer ?? 30;
  const baseTeardown = params.baseTeardownBuffer ?? 60;
  let maxSetupBuffer = 0;
  let maxTeardownBuffer = 0;
  const vendorSchedules: any[] = [];
  const effectiveLoadingRef = params.gladiStartObj || params.loadingReferenceStartObj || null;

  if (effectiveLoadingRef && Array.isArray(params.vendors) && params.vendors.length > 0) {
    for (const v of params.vendors) {
      const hoursMargin = HEAVY_VENDOR_CATEGORIES.has(v.category) ? 6 : 3;
      const l_start = new Date(effectiveLoadingRef.getTime() - hoursMargin * 60 * 60000);
      const l_end = effectiveLoadingRef;
      const u_start = new Date(params.actualEventEndObj.getTime());
      const u_end = new Date(params.actualEventEndObj.getTime() + hoursMargin * 60 * 60000);

      vendorSchedules.push({
        vendor_category: v.category,
        vendor_name: v.name,
        pic_name: v.pic_name,
        pic_phone: v.pic_phone,
        loading_start: l_start,
        loading_end: l_end,
        unloading_start: u_start,
        unloading_end: u_end,
      });

      if (params.gladiStartObj) {
        const setupDiff = (params.gladiStartObj.getTime() - l_start.getTime()) / 60000;
        if (setupDiff > maxSetupBuffer) maxSetupBuffer = setupDiff;
      }

      const teardownDiff = (u_end.getTime() - params.teardownReferenceEndObj.getTime()) / 60000;
      if (teardownDiff > maxTeardownBuffer) maxTeardownBuffer = teardownDiff;
    }
  }

  return {
    vendorSchedules,
    finalGladiSetupBuffer: params.gladiStartObj ? Math.max(baseSetup, maxSetupBuffer) : 0,
    finalGladiTeardownBuffer: params.gladiStartObj ? baseTeardown : 0,
    finalMainTeardownBuffer: Math.max(baseTeardown, Math.ceil(maxTeardownBuffer)),
  };
}
