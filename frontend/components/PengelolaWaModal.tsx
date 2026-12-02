'use client';
import React, { useEffect, useMemo, useState } from 'react';
import {
  PENGELOLA_PANITIA_TOPICS,
  PENGELOLA_VENDOR_TOPICS,
  PengelolaPanitiaTopic,
  PengelolaVendorTopic,
  PengelolaWaContext,
  buildPengelolaPanitiaWaMessage,
  buildPengelolaVendorWaMessage,
  buildWaUrl,
  normalizeWaPhone,
} from '@/utils/whatsappHelper';

interface PengelolaWaModalProps {
  schedule: any;
  initialRecipient?: 'panitia' | string; // 'panitia' or vendor key (`vendor.id` or `idx:${index}`)
  onClose: () => void;
}

function formatWitaDateShort(value?: string | Date | null): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  });
}

function formatWitaTimeShort(value?: string | Date | null): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Makassar',
  });
}

function formatVendorWindow(value?: string | Date | null, fallback?: string): string {
  if (!value) return fallback || '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${formatWitaDateShort(d)} ${formatWitaTimeShort(d)} WITA`;
}

function getVendorKey(vendor: any, idx: number): string {
  return vendor?.id ? String(vendor.id) : `idx:${idx}`;
}

export default function PengelolaWaModal({
  schedule,
  initialRecipient = 'panitia',
  onClose,
}: PengelolaWaModalProps) {
  const vendors: any[] = useMemo(() => schedule?.booking?.vendors || [], [schedule]);
  const isGladi = Boolean(schedule?.usage_type?.includes('gladi'));

  const [recipientKey, setRecipientKey] = useState<string>(initialRecipient || 'panitia');
  const [panitiaTopic, setPanitiaTopic] = useState<PengelolaPanitiaTopic>(() => {
    if (schedule?.booking?.external_logistics_status === 'pending') return 'VENDOR_REMINDER';
    const isPastEvent = schedule?.end_time ? new Date() > new Date(schedule.end_time) : false;
    if (!isGladi && isPastEvent && schedule?.bap_status !== 'COMPLETED') return 'BAP_CLEARANCE';
    if ((schedule?.booking?.inventories?.length || 0) > 0) return 'INVENTORY';
    if (vendors.length > 0) return 'LOADING';
    return 'PREP';
  });
  const [vendorTopic, setVendorTopic] = useState<PengelolaVendorTopic>('VENDOR_ARRIVAL');
  const [message, setMessage] = useState('');
  const [copiedFlag, setCopiedFlag] = useState<'phone' | 'msg' | null>(null);

  useEffect(() => {
    setRecipientKey(initialRecipient || 'panitia');
  }, [initialRecipient]);

  const activeVendorEntry = useMemo(() => {
    if (recipientKey === 'panitia') return null;
    const foundIdx = vendors.findIndex((v, i) => getVendorKey(v, i) === recipientKey);
    return foundIdx >= 0 ? { vendor: vendors[foundIdx], idx: foundIdx } : null;
  }, [recipientKey, vendors]);

  useEffect(() => {
    if (activeVendorEntry?.vendor?.gatepass_status === 'CHECKED_IN') {
      setVendorTopic('VENDOR_CHECKOUT');
    } else if (activeVendorEntry) {
      setVendorTopic('VENDOR_ARRIVAL');
    }
  }, [activeVendorEntry]);

  const waContext: PengelolaWaContext = useMemo(() => {
    const isFullDayMain = schedule?.usage_type === 'main_event_fullday';
    const timeText = isGladi
      ? `${formatWitaTimeShort(schedule?.start_time)}–${formatWitaTimeShort(schedule?.end_time)} WITA`
      : schedule?.booking?.actual_event_start && schedule?.booking?.actual_event_end
        ? `${schedule.booking.actual_event_start}–${schedule.booking.actual_event_end} WITA`
        : isFullDayMain
          ? 'Blokir Penuh (Hari H)'
          : `${formatWitaTimeShort(schedule?.start_time)}–${formatWitaTimeShort(schedule?.end_time)} WITA`;

    const startDate = schedule?.start_time ? new Date(schedule.start_time) : null;
    const hMinus3Text =
      startDate && !Number.isNaN(startDate.getTime())
        ? formatWitaDateShort(new Date(startDate.getTime() - 3 * 24 * 60 * 60 * 1000))
        : null;

    return {
      eventName: schedule?.booking?.event_name || 'Kegiatan',
      bookingCode: schedule?.booking?.booking_code,
      nomorSurat: schedule?.booking?.nomor_surat,
      requesterName: schedule?.booking?.user?.name,
      venueName: schedule?.venue?.name,
      scheduleDateText: formatWitaDateShort(schedule?.start_time),
      scheduleTimeText: timeText,
      vendorDeadlineText: hMinus3Text,
      isGladi,
    };
  }, [schedule, isGladi]);

  const buildCurrentTemplate = useMemo(() => {
    return () => {
      if (activeVendorEntry) {
        const v = activeVendorEntry.vendor;
        const fallbackWindow = `${waContext.scheduleDateText} (${waContext.scheduleTimeText})`;
        return buildPengelolaVendorWaMessage(
          waContext,
          {
            vendorName: v.vendor_name || 'Vendor',
            vendorCategory: v.vendor_category,
            picName: v.pic_name,
            loadingStartText: formatVendorWindow(v.loading_window_start || v.loading_start, fallbackWindow),
            unloadingEndText: formatVendorWindow(v.unloading_window_end || v.unloading_end, fallbackWindow),
          },
          vendorTopic
        );
      }
      return buildPengelolaPanitiaWaMessage(waContext, panitiaTopic);
    };
  }, [activeVendorEntry, waContext, panitiaTopic, vendorTopic]);

  useEffect(() => {
    setMessage(buildCurrentTemplate());
  }, [buildCurrentTemplate]);

  const rawPhone = activeVendorEntry
    ? activeVendorEntry.vendor?.pic_phone
    : schedule?.booking?.whatsapp_number;
  const normalizedPhone = normalizeWaPhone(rawPhone);
  const waUrl = buildWaUrl(rawPhone, message);

  const recipientLabel = activeVendorEntry
    ? `${activeVendorEntry.vendor?.pic_name || 'PIC'} · ${activeVendorEntry.vendor?.vendor_name || 'Vendor'}`
    : `${schedule?.booking?.user?.name || 'Panitia Pelaksana'} (Panitia Utama)`;

  const handleCopy = async (kind: 'phone' | 'msg', text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFlag(kind);
      setTimeout(() => setCopiedFlag(null), 2000);
    } catch {
      // ignore clipboard failures
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950/70 border-b border-slate-800 flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] uppercase tracking-wider font-semibold text-emerald-400">
              Komunikasi Lapangan · WhatsApp
            </p>
            <h3 className="text-lg font-bold text-white mt-0.5">
              Hubungi Panitia &amp; Vendor
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {waContext.eventName} · {waContext.bookingCode || '-'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white rounded-lg px-2.5 py-1 text-sm border border-slate-700/60 hover:bg-slate-800 transition-colors"
          >
            ✕
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto custom-scrollbar">
          {/* Recipient Selector */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              1. Pilih Penerima Pesan
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setRecipientKey('panitia')}
                className={`px-3 py-2 rounded-xl text-xs font-medium border transition-all text-left ${
                  recipientKey === 'panitia'
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/50 shadow-sm'
                    : 'bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-800'
                }`}
              >
                👤 Panitia Pelaksana
              </button>

              {vendors.map((vendor, idx) => {
                const key = getVendorKey(vendor, idx);
                const selected = recipientKey === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setRecipientKey(key)}
                    className={`px-3 py-2 rounded-xl text-xs font-medium border transition-all text-left ${
                      selected
                        ? 'bg-blue-500/20 text-blue-200 border-blue-500/50 shadow-sm'
                        : 'bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    🚚 {vendor.vendor_name || 'Vendor'} ({vendor.pic_name || 'PIC'})
                  </button>
                );
              })}
            </div>

            {vendors.length === 0 && (
              <p className="text-[11px] text-slate-500 mt-2">
                {schedule?.booking?.external_logistics_status === 'pending'
                  ? 'Data vendor eksternal belum dilengkapi pemohon (gunakan template pengingat vendor ke Panitia).'
                  : 'Tidak ada vendor eksternal terdaftar pada pengajuan ini.'}
              </p>
            )}
          </div>

          {/* Recipient Number Info */}
          <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[11px] text-slate-500 block">Tujuan Aktif</span>
              <span className="text-sm font-semibold text-white">{recipientLabel}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-slate-300 bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-700">
                {normalizedPhone ? `+${normalizedPhone}` : 'Nomor belum tersedia'}
              </span>
              {normalizedPhone && (
                <button
                  type="button"
                  onClick={() => handleCopy('phone', normalizedPhone)}
                  className="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
                >
                  {copiedFlag === 'phone' ? '✓ Tersalin' : 'Salin No.'}
                </button>
              )}
            </div>
          </div>

          {/* Topic Presets */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              2. Pilih Topik Pesan Otomatis
            </label>
            <div className="flex flex-wrap gap-2">
              {!activeVendorEntry
                ? PENGELOLA_PANITIA_TOPICS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setPanitiaTopic(item.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        panitiaTopic === item.key
                          ? 'bg-emerald-600 text-white border-emerald-500'
                          : 'bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-800'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))
                : PENGELOLA_VENDOR_TOPICS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setVendorTopic(item.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        vendorTopic === item.key
                          ? 'bg-blue-600 text-white border-blue-500'
                          : 'bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-800'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
            </div>
          </div>

          {/* Message Editor */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                3. Pratinjau &amp; Sunting Pesan
              </label>
              <button
                type="button"
                onClick={() => setMessage(buildCurrentTemplate())}
                className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
              >
                ↺ Reset Template
              </button>
            </div>
            <textarea
              rows={7}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full rounded-xl bg-slate-950/70 border border-slate-700 px-4 py-3 text-sm text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-950/70 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => handleCopy('msg', message)}
            className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
          >
            {copiedFlag === 'msg' ? '✓ Pesan Tersalin' : '📋 Salin Teks'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            >
              Tutup
            </button>
            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/20 transition-colors inline-flex items-center gap-1.5"
              >
                Buka WhatsApp ↗
              </a>
            ) : (
              <span className="px-4 py-2 rounded-xl text-xs font-medium bg-red-500/15 text-red-300 border border-red-500/30">
                Nomor WA tidak tersedia
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
