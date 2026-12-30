'use client';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import DatePicker, { registerLocale } from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import { differenceInCalendarDays, format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { apiUrl } from '@/utils/api';
import { buildLoginRedirectUrl, getQueryParam, setQueryParams } from '@/utils/urlState';
import { emitRealtimeSync, subscribeRealtimeSync } from '@/utils/realtimeSync';

registerLocale('id', localeId);

interface VenueItem {
  id: string;
  name: string;
  capacity?: number;
}

const STEP_LABELS = [
  'Persetujuan SOP',
  'Acara, Tanggal & Vendor',
  'Gladi & Cek Jadwal',
  'Unggah Dokumen',
];

function renderSopLines(raw: string): React.ReactNode[] {
  return raw.split('\n').map((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return <div key={idx} className="h-2.5" />;
    }
    if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
      return <hr key={idx} className="border-slate-700 my-2.5" />;
    }
    if (trimmed.startsWith('# ')) {
      return (
        <h3 key={idx} className="text-base font-bold text-white mt-2">
          {trimmed.slice(2).replace(/\*\*/g, '')}
        </h3>
      );
    }
    if (trimmed.startsWith('## ')) {
      return (
        <h4 key={idx} className="text-sm font-bold text-blue-300 mt-2">
          {trimmed.slice(3).replace(/\*\*/g, '')}
        </h4>
      );
    }
    if (trimmed.startsWith('### ') || (trimmed.startsWith('**') && trimmed.endsWith('**') && trimmed.length > 4)) {
      const clean = trimmed.startsWith('### ') ? trimmed.slice(4) : trimmed.slice(2, -2);
      return (
        <p key={idx} className="text-sm font-bold text-white mt-2">
          {clean.replace(/\*\*/g, '')}
        </p>
      );
    }
    const parts = trimmed.split(/(\*\*[^*]+\*\*)/g);
    return (
      <p key={idx} className="text-sm text-slate-300 leading-relaxed">
        {parts.map((part, pIdx) =>
          part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
            <strong key={pIdx} className="text-white font-semibold">
              {part.slice(2, -2)}
            </strong>
          ) : (
            <React.Fragment key={pIdx}>{part}</React.Fragment>
          )
        )}
      </p>
    );
  });
}

function toDateStr(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

function parseDateStrToLocalDate(dateStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function getWitaDateStrFromIso(isoOrDate: string | Date): string | null {
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return null;
  const wita = new Date(dt.getTime() + 8 * 60 * 60 * 1000);
  const y = wita.getUTCFullYear();
  const m = String(wita.getUTCMonth() + 1).padStart(2, '0');
  const day = String(wita.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function enumerateDateStringsClient(startStr: string, endStr: string): string[] {
  const [sy, sm, sd] = startStr.split('-').map(Number);
  const [ey, em, ed] = endStr.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  const list: string[] = [];
  while (cur <= end) {
    const y = cur.getUTCFullYear();
    const m = String(cur.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cur.getUTCDate()).padStart(2, '0');
    list.push(`${y}-${m}-${d}`);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return list;
}

const GLADI_MIN_START = '07:30';
const GLADI_MAX_END = '16:00';
const GLADI_TIME_SLOTS: string[] = (() => {
  const slots: string[] = [];
  for (let m = 7 * 60 + 30; m <= 16 * 60; m += 30) {
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    slots.push(`${hh}:${mm}`);
  }
  return slots;
})();

function formatDateDisplayDdMmYyyy(dateStr?: string | null): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || '-';
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

function getWitaNowHHmm(): string {
  const wita = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const hh = String(wita.getUTCHours()).padStart(2, '0');
  const mm = String(wita.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export default function BookingPage() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();
  const reschedule_id = getQueryParam('reschedule_id');
  const draft_id = getQueryParam('draft_id');
  const clone_id = getQueryParam('clone_id');
  const preselectedVenueParam = getQueryParam('venue')?.trim() || '';
  const preselectedDateParam = getQueryParam('date')?.trim() || '';

  const isStaffRole = Boolean(
    isAuthenticated && user?.role && ['kasubdit', 'pengelola', 'it_admin', 'auditor'].includes(user.role)
  );

  const [venues, setVenues] = useState<VenueItem[]>([]);
  const [venuesError, setVenuesError] = useState('');
  const [selectedVenueId, setSelectedVenueId] = useState<string>('');
  const [availabilitySchedules, setAvailabilitySchedules] = useState<any[]>([]);
  const [sopText, setSopText] = useState<string>('Memuat SOP...');
  const [sopError, setSopError] = useState('');
  const [loadingSop, setLoadingSop] = useState<boolean>(true);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resettingForm, setResettingForm] = useState(false);

  const [step, setStep] = useState(0);
  const [agreedToTOS, setAgreedToTOS] = useState(false);
  const [dateRange, setDateRange] = useState<[Date | null, Date | null]>([null, null]);
  const [startDate, endDate] = dateRange;

  const [formData, setFormData] = useState({
    eventName: '',
    eventDescription: '',
    whatsappNumber: '',
    actualEventStart: '08:00',
    actualEventEnd: '17:00',
    rehearsalDate: '',
    rehearsalStartTime: '13:00',
    rehearsalEndTime: '15:00',
    documentUrl: '',
    fileName: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cancelingDraft, setCancelingDraft] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [copiedBookingCode, setCopiedBookingCode] = useState(false);
  const [bookingCode, setBookingCode] = useState('');
  const [bookingId, setBookingId] = useState('');
  const [fileToUpload, setFileToUpload] = useState<File | null>(null);
  const [recommendationFile, setRecommendationFile] = useState<File | null>(null);

  // Gladi State
  const [useGladi, setUseGladi] = useState(false);

  // Vendor State
  const [useExternalVendor, setUseExternalVendor] = useState(false);
  const [vendorPending, setVendorPending] = useState(false);
  const [vendors, setVendors] = useState<{ category: string; name: string; pic_name: string; pic_phone: string }[]>([]);
  const [vendorSchedules, setVendorSchedules] = useState<any[]>([]);

  // Timer TTL State
  const [timeLeft, setTimeLeft] = useState<number>(15 * 60);

  // Toast & Local Draft Persistence State
  const [hasRestoredLocalDraft, setHasRestoredLocalDraft] = useState(false);
  const hydratedKeyRef = useRef<string | null>(null);
  const draftStorageKey = user?.id ? `baruga_booking_draft_v1_${user.id}` : null;

  const clearLocalDraftStorage = useCallback(() => {
    if (typeof window !== 'undefined' && draftStorageKey) {
      window.localStorage.removeItem(draftStorageKey);
    }
  }, [draftStorageKey]);

  const [toast, setToast] = useState<{ show: boolean; message: string; type: 'error' | 'info' }>({
    show: false,
    message: '',
    type: 'info',
  });
  const showToast = useCallback((message: string, type: 'error' | 'info' = 'info') => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast((prev) => ({ ...prev, show: false })), 5000);
  }, []);

  const resetFormToFresh = useCallback(
    async (releaseServerDraft = true) => {
      setResettingForm(true);
      const hadLock = Boolean(releaseServerDraft && bookingId);
      if (hadLock) {
        try {
          await fetch(apiUrl(`/api/bookings/${bookingId}/draft`), {
            method: 'DELETE',
            credentials: 'include',
          });
        } catch {
          // Best-effort draft lock cleanup
        }
      }
      clearLocalDraftStorage();
      setStep(0);
      setAgreedToTOS(false);
      setDateRange([null, null]);
      setFormData({
        eventName: '',
        eventDescription: '',
        whatsappNumber: '',
        actualEventStart: '08:00',
        actualEventEnd: '17:00',
        rehearsalDate: '',
        rehearsalStartTime: '13:00',
        rehearsalEndTime: '15:00',
        documentUrl: '',
        fileName: '',
      });
      setUseGladi(false);
      setUseExternalVendor(false);
      setVendorPending(false);
      setVendors([]);
      setVendorSchedules([]);
      setBookingId('');
      setBookingCode('');
      setFileToUpload(null);
      setRecommendationFile(null);
      setShowSuccessModal(false);
      setHasRestoredLocalDraft(false);
      setConfirmResetOpen(false);
      setTimeLeft(15 * 60);
      if (getQueryParam('draft_id')) {
        setQueryParams({ draft_id: null });
      }
      if (hadLock) {
        emitRealtimeSync('schedules');
      }
      setResettingForm(false);
    },
    [bookingId, clearLocalDraftStorage]
  );

  const loadVenuesAndSop = useCallback(
    (silentSop = false) => {
      fetch(apiUrl('/api/venues'), { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Gagal memuat daftar fasilitas.'))))
        .then((data) => {
          const list: VenueItem[] = data.data || [];
          if (list.length > 0) {
            setVenues(list);
            setVenuesError('');
            setSelectedVenueId((prev) => {
              if (prev && list.some((v) => v.id === prev)) return prev;
              if (
                !reschedule_id &&
                !draft_id &&
                !clone_id &&
                preselectedVenueParam &&
                list.some((v) => v.id === preselectedVenueParam)
              ) {
                return preselectedVenueParam;
              }
              return list[0].id;
            });
          } else {
            return Promise.reject(new Error('Belum ada fasilitas aktif yang tersedia untuk dipesan.'));
          }
        })
        .catch(() => {
          fetch(apiUrl('/api/seed-data'), { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : Promise.reject()))
            .then((data) => {
              if (data.venue) {
                setVenues([data.venue]);
                setVenuesError('');
                setSelectedVenueId((prev) => prev || data.venue.id);
              } else {
                setVenuesError('Belum ada fasilitas aktif yang tersedia saat ini.');
              }
            })
            .catch(() => {
              setVenuesError('Gagal memuat daftar fasilitas dari server. Periksa koneksi Anda.');
            });
        });

      if (!silentSop) setLoadingSop(true);
      fetch(apiUrl('/api/settings/sop_text'), { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : Promise.reject()))
        .then((data) => {
          if (data.data?.value) {
            setSopText(data.data.value);
            setSopError('');
          }
        })
        .catch((err) => {
          console.error(err);
          setSopError('Gagal memuat teks SOP terbaru dari server. Menampilkan ketentuan standar.');
          setSopText('SOP standar penggunaan Gedung Baruga A.P. Pettarani berlaku.');
        })
        .finally(() => setLoadingSop(false));
    },
    [reschedule_id, draft_id, clone_id, preselectedVenueParam]
  );

  useEffect(() => {
    if (!isAuthenticated) {
      router.replace(buildLoginRedirectUrl('/login'));
      return;
    }

    if (isStaffRole) {
      return;
    }

    loadVenuesAndSop(false);

    // Pre-fill existing server draft, reschedule target, or cloned booking
    if (reschedule_id || draft_id || clone_id) {
      const targetId = reschedule_id || draft_id || clone_id;
      fetch(apiUrl('/api/bookings/my-bookings'), { credentials: 'include' })
        .then((res) => res.json())
        .then((data) => {
          const target = data.data?.find((b: any) => b.id === targetId);
          if (!target) {
            hydratedKeyRef.current = draftStorageKey;
            return;
          }

          const todayStr = toDateStr(new Date());
          const mainSchedules = (target.schedules || []).filter((s: any) => s.usage_type === 'main_event_fullday');
          const gladiSchedule = (target.schedules || []).find((s: any) => s.usage_type === 'gladi_timeslot');
          const firstVenueId = mainSchedules[0]?.venue_id || target.schedules?.[0]?.venue_id;
          if (firstVenueId) setSelectedVenueId(firstVenueId);

          if (target.event_start_date || mainSchedules[0]?.start_time) {
            const sStr = getWitaDateStrFromIso(target.event_start_date || mainSchedules[0].start_time);
            const eStr = getWitaDateStrFromIso(
              target.event_end_date || mainSchedules[mainSchedules.length - 1]?.end_time || target.event_start_date
            );
            if (!clone_id || (sStr && sStr >= todayStr)) {
              const sLocal = sStr ? parseDateStrToLocalDate(sStr) : null;
              const eLocal = eStr ? parseDateStrToLocalDate(eStr) : sLocal;
              if (sLocal) {
                setDateRange([sLocal, eLocal]);
              }
            }
          }

          let prefilledRehearsalDate = '';
          let prefilledRehearsalStart = '13:00';
          let prefilledRehearsalEnd = '15:00';
          if (gladiSchedule) {
            const gs = new Date(new Date(gladiSchedule.start_time).getTime() + 8 * 60 * 60 * 1000);
            const ge = new Date(new Date(gladiSchedule.end_time).getTime() + 8 * 60 * 60 * 1000);
            const gDate = getWitaDateStrFromIso(gladiSchedule.start_time) || '';
            const rawStart = `${String(gs.getUTCHours()).padStart(2, '0')}:${String(gs.getUTCMinutes()).padStart(2, '0')}`;
            const rawEnd = `${String(ge.getUTCHours()).padStart(2, '0')}:${String(ge.getUTCMinutes()).padStart(2, '0')}`;
            if (!clone_id || gDate >= todayStr) {
              setUseGladi(true);
              prefilledRehearsalDate = clone_id && gDate < todayStr ? '' : gDate;
              prefilledRehearsalStart = rawStart >= GLADI_MIN_START && rawStart < GLADI_MAX_END ? rawStart : '13:00';
              prefilledRehearsalEnd = rawEnd > prefilledRehearsalStart && rawEnd <= GLADI_MAX_END ? rawEnd : '15:00';
            }
          }

          setFormData((prev) => ({
            ...prev,
            eventName: target.event_name || '',
            eventDescription:
              target.event_description && !target.event_description.startsWith('[KATEGORI:')
                ? target.event_description
                : '',
            whatsappNumber: target.whatsapp_number || prev.whatsappNumber,
            actualEventStart: target.actual_event_start || prev.actualEventStart,
            actualEventEnd: target.actual_event_end || prev.actualEventEnd,
            rehearsalDate: prefilledRehearsalDate,
            rehearsalStartTime: prefilledRehearsalStart,
            rehearsalEndTime: prefilledRehearsalEnd,
          }));

          if (target.vendors && target.vendors.length > 0) {
            setUseExternalVendor(true);
            setVendors(
              target.vendors.map((v: any) => ({
                category: v.vendor_category,
                name: v.vendor_name,
                pic_name: v.pic_name,
                pic_phone: v.pic_phone,
              }))
            );
          } else if (target.external_logistics_status === 'pending') {
            setUseExternalVendor(true);
            setVendorPending(true);
          }

          setAgreedToTOS(true);
          if (draft_id && target.status === 'draft') {
            setBookingId(target.id);
            const activeTemp = (target.schedules || []).find((s: any) => s.status !== 'released' && s.expires_at);
            const remainingSecs = activeTemp?.expires_at
              ? Math.floor((new Date(activeTemp.expires_at).getTime() - Date.now()) / 1000)
              : 0;
            if (remainingSecs > 15) {
              setTimeLeft(remainingSecs);
              if (target.vendors && target.vendors.length > 0) {
                setVendorSchedules(target.vendors);
              }
              setStep(3);
              hydratedKeyRef.current = draftStorageKey;
              return;
            }
            showToast('Draft lama tidak memiliki sisa waktu kunci aktif. Silakan cek ketersediaan ulang.', 'info');
          }
          setStep(1);
          hydratedKeyRef.current = draftStorageKey;
        })
        .catch((err) => {
          console.error(err);
          hydratedKeyRef.current = draftStorageKey;
        });
      return;
    }

    // Restore local browser draft after refresh (if no reschedule_id/draft_id)
    if (!draftStorageKey || hydratedKeyRef.current === draftStorageKey || typeof window === 'undefined') {
      return;
    }

    const applyHomepagePreselection = () => {
      if (preselectedVenueParam) {
        setSelectedVenueId(preselectedVenueParam);
      }
      if (preselectedDateParam && /^\d{4}-\d{2}-\d{2}$/.test(preselectedDateParam)) {
        const todayStr = toDateStr(new Date());
        if (preselectedDateParam >= todayStr) {
          const parsed = parseDateStrToLocalDate(preselectedDateParam);
          const roleMaxMonths =
            user?.role === 'kasubdit'
              ? 12
              : user?.role && ['fakultas', 'internal_institusi', 'umum_komersial'].includes(user.role)
                ? 6
                : 3;
          const maxDateLimit = new Date();
          maxDateLimit.setMonth(maxDateLimit.getMonth() + roleMaxMonths);
          if (parsed && parsed <= maxDateLimit) {
            setDateRange([parsed, parsed]);
          } else if (parsed) {
            showToast(
              `Tanggal pilihan (${formatDateDisplayDdMmYyyy(preselectedDateParam)}) melebihi batas pengajuan kategori akun Anda (maks. ${roleMaxMonths} bulan ke depan).`,
              'info'
            );
          }
        }
      }
    };

    const restoreLocalDraft = async () => {
      try {
        const raw = window.localStorage.getItem(draftStorageKey);
        if (!raw) {
          applyHomepagePreselection();
          hydratedKeyRef.current = draftStorageKey;
          return;
        }
        const saved = JSON.parse(raw);
        if (!saved || typeof saved !== 'object') {
          window.localStorage.removeItem(draftStorageKey);
          applyHomepagePreselection();
          hydratedKeyRef.current = draftStorageKey;
          return;
        }

        const savedForm = saved.formData || {};
        const hasMeaningfulData = Boolean(
          saved.agreedToTOS ||
            Number(saved.step) > 0 ||
            savedForm.eventName ||
            savedForm.eventDescription ||
            savedForm.whatsappNumber ||
            saved.startDateStr ||
            saved.bookingId ||
            saved.useGladi ||
            saved.useExternalVendor
        );

        if (!hasMeaningfulData) {
          window.localStorage.removeItem(draftStorageKey);
          applyHomepagePreselection();
          hydratedKeyRef.current = draftStorageKey;
          return;
        }

        if (saved.selectedVenueId) setSelectedVenueId(saved.selectedVenueId);
        if (typeof saved.agreedToTOS === 'boolean') setAgreedToTOS(saved.agreedToTOS);
        if (saved.startDateStr) {
          const sLocal = parseDateStrToLocalDate(saved.startDateStr);
          const eLocal = saved.endDateStr ? parseDateStrToLocalDate(saved.endDateStr) : sLocal;
          if (sLocal) setDateRange([sLocal, eLocal]);
        }

        setFormData((prev) => ({
          ...prev,
          eventName: savedForm.eventName || '',
          eventDescription: savedForm.eventDescription || '',
          whatsappNumber: savedForm.whatsappNumber || '',
          actualEventStart: savedForm.actualEventStart || '08:00',
          actualEventEnd: savedForm.actualEventEnd || '17:00',
          rehearsalDate: savedForm.rehearsalDate || '',
          rehearsalStartTime: savedForm.rehearsalStartTime || '13:00',
          rehearsalEndTime: savedForm.rehearsalEndTime || '15:00',
          documentUrl: '',
          fileName: '',
        }));

        if (typeof saved.useGladi === 'boolean') setUseGladi(saved.useGladi);
        if (typeof saved.useExternalVendor === 'boolean') setUseExternalVendor(saved.useExternalVendor);
        if (typeof saved.vendorPending === 'boolean') setVendorPending(saved.vendorPending);
        if (Array.isArray(saved.vendors)) setVendors(saved.vendors);

        if (Number(saved.step) === 3 && saved.bookingId) {
          try {
            const res = await fetch(apiUrl('/api/bookings/my-bookings'), { credentials: 'include' });
            const myData = await res.json().catch(() => ({}));
            const target = Array.isArray(myData.data)
              ? myData.data.find((b: any) => b.id === saved.bookingId)
              : null;

            if (target && target.status !== 'draft') {
              // Booking was already finalized or processed -> start fresh cleanly
              window.localStorage.removeItem(draftStorageKey);
              setStep(0);
              setAgreedToTOS(false);
              setDateRange([null, null]);
              setFormData({
                eventName: '',
                eventDescription: '',
                whatsappNumber: '',
                actualEventStart: '08:00',
                actualEventEnd: '17:00',
                rehearsalDate: '',
                rehearsalStartTime: '13:00',
                rehearsalEndTime: '15:00',
                documentUrl: '',
                fileName: '',
              });
              setUseGladi(false);
              setUseExternalVendor(false);
              setVendorPending(false);
              setVendors([]);
              setBookingId('');
              setVendorSchedules([]);
              hydratedKeyRef.current = draftStorageKey;
              return;
            }

            if (target && target.status === 'draft') {
              const activeTemp = (target.schedules || []).find(
                (s: any) => s.status !== 'released' && s.expires_at
              );
              const remainingSecs = activeTemp?.expires_at
                ? Math.floor((new Date(activeTemp.expires_at).getTime() - Date.now()) / 1000)
                : 0;
              if (remainingSecs > 15) {
                setBookingId(target.id);
                setTimeLeft(remainingSecs);
                if (Array.isArray(saved.vendorSchedules)) setVendorSchedules(saved.vendorSchedules);
                setStep(3);
                setHasRestoredLocalDraft(true);
                hydratedKeyRef.current = draftStorageKey;
                return;
              }
            }

            // Server lock expired or released, keep typed inputs and return to Step 2
            setBookingId('');
            setVendorSchedules([]);
            setStep(2);
            setHasRestoredLocalDraft(true);
            showToast(
              'Kunci jadwal sementara telah berakhir, namun isian form Anda tetap tersimpan. Silakan klik "Cek Ketersediaan & Kunci Sementara" ulang.',
              'info'
            );
            hydratedKeyRef.current = draftStorageKey;
            return;
          } catch {
            setStep(2);
            setHasRestoredLocalDraft(true);
            hydratedKeyRef.current = draftStorageKey;
            return;
          }
        }

        const safeStep = Math.min(2, Math.max(0, Number(saved.step) || 0));
        setStep(safeStep);
        setHasRestoredLocalDraft(true);
        // Honor explicit venue/date clicked by user from the homepage calendar (when not in locked Step 3)
        applyHomepagePreselection();
      } catch {
        window.localStorage.removeItem(draftStorageKey);
        applyHomepagePreselection();
      } finally {
        hydratedKeyRef.current = draftStorageKey;
      }
    };

    void restoreLocalDraft();
  }, [isAuthenticated, isStaffRole, user?.role, router, reschedule_id, draft_id, clone_id, preselectedVenueParam, preselectedDateParam, draftStorageKey, showToast, loadVenuesAndSop]);

  // Load availability whenever selected venue changes
  const fetchAvailability = useCallback((venueId: string) => {
    if (!venueId) return;
    fetch(apiUrl(`/api/schedules/availability?venue_id=${encodeURIComponent(venueId)}`), { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => setAvailabilitySchedules(data.data || []))
      .catch((err) => console.error(err));
  }, []);

  useEffect(() => {
    fetchAvailability(selectedVenueId);
  }, [selectedVenueId, fetchAvailability]);

  // Realtime sync across tabs for venues, SOP, and availability
  useEffect(() => {
    if (!isAuthenticated || isStaffRole) return;
    const unsubscribe = subscribeRealtimeSync((topic) => {
      if (topic === 'schedules' || topic === 'all') {
        if (selectedVenueId) fetchAvailability(selectedVenueId);
      }
      if (topic === 'venues' || topic === 'all') {
        loadVenuesAndSop(true);
      }
    });
    return unsubscribe;
  }, [isAuthenticated, isStaffRole, selectedVenueId, fetchAvailability, loadVenuesAndSop]);

  useEffect(() => {
    if (!confirmResetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !resettingForm) {
        setConfirmResetOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmResetOpen, resettingForm]);

  // Role-based max booking lead time
  const maxMonthsAhead = useMemo(() => {
    if (user?.role === 'kasubdit') return 12;
    if (user?.role && ['fakultas', 'internal_institusi', 'umum_komersial'].includes(user.role)) return 6;
    return 3;
  }, [user?.role]);

  const maxAllowedDate = useMemo(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + maxMonthsAhead);
    return d;
  }, [maxMonthsAhead]);

  // Compute full-day blocked dates and partial gladi/logistics buffer dates on the selected venue
  const { blockedDateSet, partialLogisticsDateSet } = useMemo(() => {
    const blocked = new Set<string>();
    const partial = new Set<string>();
    const ownIgnoreId = bookingId || reschedule_id || '';
    for (const s of availabilitySchedules) {
      if (ownIgnoreId && s.booking_id === ownIgnoreId) continue;
      if (s.usage_type === 'main_event_fullday') {
        const sStr = getWitaDateStrFromIso(s.start_time);
        const eStr = getWitaDateStrFromIso(s.end_time);
        if (sStr && eStr) {
          for (const d of enumerateDateStringsClient(sStr, eStr)) {
            blocked.add(d);
          }
        }
        if (s.teardown_buffer_minutes > 0) {
          const bufEnd = new Date(new Date(s.end_time).getTime() + s.teardown_buffer_minutes * 60000);
          const bufEndStr = getWitaDateStrFromIso(bufEnd);
          if (eStr && bufEndStr) {
            for (const d of enumerateDateStringsClient(eStr, bufEndStr)) {
              if (!blocked.has(d)) partial.add(d);
            }
          }
        }
      } else if (s.usage_type === 'gladi_timeslot') {
        const bufStart = new Date(new Date(s.start_time).getTime() - (s.setup_buffer_minutes || 0) * 60000);
        const bufEnd = new Date(new Date(s.end_time).getTime() + (s.teardown_buffer_minutes || 0) * 60000);
        const sStr = getWitaDateStrFromIso(bufStart);
        const eStr = getWitaDateStrFromIso(bufEnd);
        if (sStr && eStr) {
          for (const d of enumerateDateStringsClient(sStr, eStr)) {
            if (!blocked.has(d)) partial.add(d);
          }
        }
      }
    }
    return { blockedDateSet: blocked, partialLogisticsDateSet: partial };
  }, [availabilitySchedules, bookingId, reschedule_id]);

  const excludedDates = useMemo(() => {
    const dates: Date[] = [];
    blockedDateSet.forEach((dStr) => {
      const dt = parseDateStrToLocalDate(dStr);
      if (dt) dates.push(dt);
    });
    return dates;
  }, [blockedDateSet]);

  const rangeIncludesBlockedDate = useMemo(() => {
    if (!startDate) return false;
    const sStr = toDateStr(startDate);
    const eStr = toDateStr(endDate || startDate);
    const days = enumerateDateStringsClient(sStr, eStr);
    return days.some((d) => blockedDateSet.has(d));
  }, [startDate, endDate, blockedDateSet]);

  const isActualTimeInvalid = Boolean(
    formData.actualEventStart && formData.actualEventEnd && formData.actualEventEnd <= formData.actualEventStart
  );
  const waDigitsCount = formData.whatsappNumber.replace(/\D/g, '').length;
  const isWhatsappValid = waDigitsCount >= 9 && waDigitsCount <= 15;

  const daysUntilMainEvent = useMemo(() => {
    if (!startDate) return null;
    const today = new Date();
    const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const startMid = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    return differenceInCalendarDays(startMid, todayMid);
  }, [startDate]);

  const canDeferVendor = daysUntilMainEvent === null || daysUntilMainEvent > 3;

  useEffect(() => {
    if (!canDeferVendor && vendorPending) {
      setVendorPending(false);
      if (useExternalVendor && vendors.length === 0) {
        setVendors([{ category: '', name: '', pic_name: '', pic_phone: '' }]);
      }
    }
  }, [canDeferVendor, vendorPending, useExternalVendor, vendors.length]);

  const hasInvalidVendorPhone =
    useExternalVendor &&
    !vendorPending &&
    vendors.some((v) => {
      const digits = v.pic_phone.replace(/\D/g, '');
      return v.pic_phone.trim().length > 0 && (digits.length < 8 || digits.length > 15);
    });

  const isVendorValid =
    !useExternalVendor ||
    (vendorPending && canDeferVendor) ||
    (vendors.length > 0 &&
      vendors.every((v) => {
        const digits = v.pic_phone.replace(/\D/g, '');
        return (
          Boolean(v.category) &&
          v.name.trim().length > 0 &&
          v.pic_name.trim().length > 0 &&
          digits.length >= 8 &&
          digits.length <= 15
        );
      }));

  const step1MissingItems = useMemo(() => {
    const missing: string[] = [];
    if (!selectedVenueId) missing.push('Pilih fasilitas');
    if (!formData.eventName.trim()) missing.push('Nama acara');
    if (!isWhatsappValid) missing.push('Nomor WhatsApp aktif panitia (9–15 digit angka)');
    if (!startDate) missing.push('Tanggal Hari H');
    if (rangeIncludesBlockedDate) missing.push('Rentang tanggal mencakup hari yang sudah terisi');
    if (isActualTimeInvalid) missing.push('Waktu selesai acara harus lebih besar dari waktu mulai');
    if (hasInvalidVendorPhone) {
      missing.push('Nomor HP/WA PIC vendor harus terdiri dari 8–15 digit angka');
    } else if (!isVendorValid) {
      missing.push(
        canDeferVendor
          ? 'Lengkapi data vendor eksternal (atau centang opsi detail menyusul)'
          : 'Lengkapi data vendor eksternal sekarang (Hari H sudah ≤ H-3)'
      );
    }
    return missing;
  }, [
    selectedVenueId,
    formData.eventName,
    isWhatsappValid,
    startDate,
    rangeIncludesBlockedDate,
    isActualTimeInvalid,
    hasInvalidVendorPhone,
    isVendorValid,
    canDeferVendor,
  ]);

  const isStep1Valid = step1MissingItems.length === 0;

  const getSuggestedHMinusOne = useCallback(() => {
    if (!startDate) return '';
    const candidate = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() - 1);
    const today = new Date();
    const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (candidate < todayMid) return '';
    return toDateStr(candidate);
  }, [startDate]);

  const getMaxRehearsalDate = () => {
    if (!startDate) return undefined;
    const main = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() - 1);
    return toDateStr(main);
  };

  const getTodayLocalDate = () => toDateStr(new Date());

  const startDateStr = startDate ? toDateStr(startDate) : '';
  const endDateStr = endDate ? toDateStr(endDate) : startDateStr;
  const maxRehearsalDate = getMaxRehearsalDate();
  const isGladiEligibleByMainDate = Boolean(maxRehearsalDate && maxRehearsalDate >= getTodayLocalDate());

  const rehearsalBusyIntervals = useMemo(() => {
    if (!formData.rehearsalDate || !/^\d{4}-\d{2}-\d{2}$/.test(formData.rehearsalDate)) return [];
    const ownIgnoreId = bookingId || reschedule_id || '';
    const dayStartMs = new Date(`${formData.rehearsalDate}T00:00:00+08:00`).getTime();
    const dayEndMs = new Date(`${formData.rehearsalDate}T23:59:59+08:00`).getTime();
    const intervals: Array<{ startMs: number; endMs: number }> = [];
    for (const s of availabilitySchedules) {
      if (ownIgnoreId && s.booking_id === ownIgnoreId) continue;
      const bStart = new Date(s.start_time).getTime() - (s.setup_buffer_minutes || 0) * 60000;
      const bEnd = new Date(s.end_time).getTime() + (s.teardown_buffer_minutes || 0) * 60000;
      if (bStart <= dayEndMs && bEnd >= dayStartMs) {
        intervals.push({ startMs: bStart, endMs: bEnd });
      }
    }
    return intervals;
  }, [availabilitySchedules, formData.rehearsalDate, bookingId, reschedule_id]);

  const isGladiStartSlotBlocked = useCallback(
    (slot: string): { blocked: boolean; reason: string } => {
      if (!formData.rehearsalDate || !/^\d{4}-\d{2}-\d{2}$/.test(formData.rehearsalDate)) {
        return { blocked: false, reason: '' };
      }
      if (formData.rehearsalDate === getTodayLocalDate() && slot <= getWitaNowHHmm()) {
        return { blocked: true, reason: 'Waktu lewat' };
      }
      const slotStartMs = new Date(`${formData.rehearsalDate}T${slot}:00+08:00`).getTime();
      const slotMinEndMs = slotStartMs + 30 * 60000;
      const conflict = rehearsalBusyIntervals.some(
        (iv) => slotStartMs < iv.endMs && slotMinEndMs > iv.startMs
      );
      if (conflict) {
        return { blocked: true, reason: 'Terpakai / Buffer' };
      }
      return { blocked: false, reason: '' };
    },
    [formData.rehearsalDate, rehearsalBusyIntervals]
  );

  const isGladiEndSlotBlocked = useCallback(
    (slot: string, startSlot: string): { blocked: boolean; reason: string } => {
      if (slot <= startSlot) {
        return { blocked: true, reason: 'Sebelum jam mulai' };
      }
      if (!formData.rehearsalDate || !/^\d{4}-\d{2}-\d{2}$/.test(formData.rehearsalDate)) {
        return { blocked: false, reason: '' };
      }
      const startMs = new Date(`${formData.rehearsalDate}T${startSlot}:00+08:00`).getTime();
      const endMs = new Date(`${formData.rehearsalDate}T${slot}:00+08:00`).getTime();
      const conflict = rehearsalBusyIntervals.some((iv) => startMs < iv.endMs && endMs > iv.startMs);
      if (conflict) {
        return { blocked: true, reason: 'Terpakai / Buffer' };
      }
      return { blocked: false, reason: '' };
    },
    [formData.rehearsalDate, rehearsalBusyIntervals]
  );

  const effectiveUseGladi = useGladi && isGladiEligibleByMainDate;

  const isRehearsalDateInvalid = Boolean(
    effectiveUseGladi &&
      formData.rehearsalDate &&
      startDateStr &&
      (formData.rehearsalDate >= startDateStr || formData.rehearsalDate < getTodayLocalDate())
  );
  const isRehearsalOutOfWindow = Boolean(
    effectiveUseGladi &&
      (!formData.rehearsalStartTime ||
        !formData.rehearsalEndTime ||
        formData.rehearsalStartTime < GLADI_MIN_START ||
        formData.rehearsalEndTime > GLADI_MAX_END ||
        formData.rehearsalEndTime <= formData.rehearsalStartTime)
  );
  const isRehearsalSlotConflicted = Boolean(
    effectiveUseGladi &&
      formData.rehearsalDate &&
      formData.rehearsalStartTime &&
      formData.rehearsalEndTime &&
      (isGladiStartSlotBlocked(formData.rehearsalStartTime).blocked ||
        isGladiEndSlotBlocked(formData.rehearsalEndTime, formData.rehearsalStartTime).blocked)
  );
  const isRehearsalTimeInvalid = isRehearsalOutOfWindow || isRehearsalSlotConflicted;
  const isRehearsalBlockedDay = Boolean(
    effectiveUseGladi && formData.rehearsalDate && blockedDateSet.has(formData.rehearsalDate)
  );

  const isStep2Valid = effectiveUseGladi
    ? Boolean(
        formData.rehearsalDate &&
          formData.rehearsalStartTime &&
          formData.rehearsalEndTime &&
          !isRehearsalDateInvalid &&
          !isRehearsalTimeInvalid &&
          !isRehearsalBlockedDay
      )
    : true;

  // Auto-pick first available Gladi time slot if current selection is blocked (e.g. today's past hours)
  useEffect(() => {
    if (!effectiveUseGladi || !formData.rehearsalDate || isRehearsalDateInvalid || isRehearsalBlockedDay) {
      return;
    }
    const startBlocked = isGladiStartSlotBlocked(formData.rehearsalStartTime).blocked;
    const endBlocked = isGladiEndSlotBlocked(formData.rehearsalEndTime, formData.rehearsalStartTime).blocked;
    if (!startBlocked && !endBlocked) return;

    const candidateStart = GLADI_TIME_SLOTS.slice(0, -1).find((slot) => !isGladiStartSlotBlocked(slot).blocked);
    if (!candidateStart) return;
    const candidateEnd =
      GLADI_TIME_SLOTS.slice(1).find(
        (slot) => slot > candidateStart && !isGladiEndSlotBlocked(slot, candidateStart).blocked
      ) || GLADI_MAX_END;

    setFormData((prev) => {
      if (prev.rehearsalStartTime === candidateStart && prev.rehearsalEndTime === candidateEnd) return prev;
      return {
        ...prev,
        rehearsalStartTime: candidateStart,
        rehearsalEndTime: candidateEnd,
      };
    });
  }, [
    effectiveUseGladi,
    formData.rehearsalDate,
    formData.rehearsalStartTime,
    formData.rehearsalEndTime,
    isRehearsalDateInvalid,
    isRehearsalBlockedDay,
    isGladiStartSlotBlocked,
    isGladiEndSlotBlocked,
  ]);

  // Timer Effect — preserve user's typed form inputs on expiration and return to Step 3 to re-lock
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (step === 3 && timeLeft > 0) {
      timer = setInterval(() => setTimeLeft((prev) => prev - 1), 1000);
    } else if (step === 3 && timeLeft === 0) {
      setBookingId('');
      setVendorSchedules([]);
      setFileToUpload(null);
      setRecommendationFile(null);
      setTimeLeft(15 * 60);
      setStep(2);
      if (getQueryParam('draft_id')) {
        setQueryParams({ draft_id: null });
      }
      fetchAvailability(selectedVenueId);
      emitRealtimeSync('schedules');
      showToast(
        'Waktu kunci sementara (15 menit) telah habis, tetapi isian form Anda tetap tersimpan. Silakan klik "Cek Ketersediaan & Kunci Sementara" kembali.',
        'error'
      );
    }
    return () => clearInterval(timer);
  }, [step, timeLeft, selectedVenueId, fetchAvailability, showToast]);

  // Auto-save local draft whenever user fills or edits the form
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !draftStorageKey ||
      hydratedKeyRef.current !== draftStorageKey ||
      reschedule_id ||
      showSuccessModal
    ) {
      return;
    }

    const startStr = startDate ? toDateStr(startDate) : '';
    const endStr = endDate ? toDateStr(endDate) : startStr;
    const hasMeaningfulInput = Boolean(
      agreedToTOS ||
        step > 0 ||
        formData.eventName.trim() ||
        formData.eventDescription.trim() ||
        formData.whatsappNumber.trim() ||
        startStr ||
        bookingId ||
        useGladi ||
        useExternalVendor
    );

    if (!hasMeaningfulInput) {
      window.localStorage.removeItem(draftStorageKey);
      return;
    }

    try {
      window.localStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          step,
          agreedToTOS,
          selectedVenueId,
          startDateStr: startStr,
          endDateStr: endStr,
          formData: {
            eventName: formData.eventName,
            eventDescription: formData.eventDescription,
            whatsappNumber: formData.whatsappNumber,
            actualEventStart: formData.actualEventStart,
            actualEventEnd: formData.actualEventEnd,
            rehearsalDate: formData.rehearsalDate,
            rehearsalStartTime: formData.rehearsalStartTime,
            rehearsalEndTime: formData.rehearsalEndTime,
          },
          useGladi,
          useExternalVendor,
          vendorPending,
          vendors,
          bookingId,
          vendorSchedules,
          savedAt: new Date().toISOString(),
        })
      );
    } catch {
      // Ignore storage quota errors cleanly
    }
  }, [
    draftStorageKey,
    reschedule_id,
    showSuccessModal,
    step,
    agreedToTOS,
    selectedVenueId,
    startDate,
    endDate,
    formData,
    useGladi,
    useExternalVendor,
    vendorPending,
    vendors,
    bookingId,
    vendorSchedules,
  ]);

  // Warn user if closing or refreshing tab while holding a temporary lock on Step 4
  useEffect(() => {
    if (step !== 3 || !bookingId || showSuccessModal) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [step, bookingId, showSuccessModal]);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handleToggleGladi = (checked: boolean) => {
    if (checked && !isGladiEligibleByMainDate) {
      setUseGladi(false);
      return;
    }
    setUseGladi(checked);
    if (checked) {
      const hMinusOne = getSuggestedHMinusOne();
      setFormData((prev) => {
        const safeStart =
          prev.rehearsalStartTime >= GLADI_MIN_START && prev.rehearsalStartTime < GLADI_MAX_END
            ? prev.rehearsalStartTime
            : '13:00';
        const safeEnd =
          prev.rehearsalEndTime > safeStart && prev.rehearsalEndTime <= GLADI_MAX_END
            ? prev.rehearsalEndTime
            : '15:00';
        return {
          ...prev,
          rehearsalDate: prev.rehearsalDate && prev.rehearsalDate < startDateStr ? prev.rehearsalDate : hMinusOne,
          rehearsalStartTime: safeStart,
          rehearsalEndTime: safeEnd,
        };
      });
    } else {
      setFormData((prev) => ({
        ...prev,
        rehearsalDate: '',
        rehearsalStartTime: '13:00',
        rehearsalEndTime: '15:00',
      }));
    }
  };

  const handleToggleVendor = (checked: boolean) => {
    setUseExternalVendor(checked);
    if (checked && !vendorPending && vendors.length === 0) {
      setVendors([{ category: '', name: '', pic_name: '', pic_phone: '' }]);
    }
    if (!checked) {
      setVendorPending(false);
    }
  };

  const handleNext = () => {
    if (step === 0 && agreedToTOS && !loadingSop) {
      setStep(1);
      return;
    }
    if (step === 1 && isStep1Valid) {
      setStep(2);
    }
  };

  const handleLockSchedule = async () => {
    setIsSubmitting(true);
    try {
      if (!user) return;
      if (!selectedVenueId) {
        showToast('Pilih fasilitas terlebih dahulu.', 'error');
        setIsSubmitting(false);
        return;
      }
      if (effectiveUseGladi && (!formData.rehearsalDate || !formData.rehearsalStartTime || !formData.rehearsalEndTime)) {
        showToast('Data jadwal gladi wajib diisi jika opsi diaktifkan.', 'error');
        setIsSubmitting(false);
        return;
      }

      const payload = {
        user_id: user.id,
        event_name: formData.eventName.trim(),
        event_description: formData.eventDescription.trim() || undefined,
        whatsapp_number: formData.whatsappNumber,
        main_event_venue_id: selectedVenueId,
        main_event_start_date: startDateStr,
        main_event_end_date: endDateStr || startDateStr,
        actual_event_start: formData.actualEventStart,
        actual_event_end: formData.actualEventEnd,
        rehearsal_venue_id: effectiveUseGladi ? selectedVenueId : null,
        rehearsal_date: effectiveUseGladi ? formData.rehearsalDate : null,
        rehearsal_start_time: effectiveUseGladi ? formData.rehearsalStartTime : null,
        rehearsal_end_time: effectiveUseGladi ? formData.rehearsalEndTime : null,
        agreed_to_tos: true,
        is_sop_agreed: agreedToTOS,
        vendors: vendorPending ? [] : useExternalVendor ? vendors : [],
        pending_vendor_submission: vendorPending,
        previous_booking_id: bookingId || undefined,
      };

      const endpoint = reschedule_id
        ? apiUrl(`/api/bookings/${reschedule_id}/reschedule`)
        : apiUrl('/api/schedules/lock');

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok) {
        if (reschedule_id) {
          clearLocalDraftStorage();
          emitRealtimeSync('schedules');
          showToast('Jadwal pengganti berhasil diserahkan!', 'info');
          router.push('/user/dashboard');
          return;
        }
        setBookingId(data.data.booking.id);
        setVendorSchedules(data.data.vendorSchedules || []);
        setTimeLeft(15 * 60);
        fetchAvailability(selectedVenueId);
        emitRealtimeSync('schedules');
        setStep(3);
      } else {
        showToast(data.error || 'Gagal mengunci jadwal.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setIsSubmitting(false);
  };

  const handleCancelDraftAndBack = async () => {
    if (!bookingId) {
      setStep(2);
      return;
    }
    setCancelingDraft(true);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${bookingId}/draft`), {
        method: 'DELETE',
        credentials: 'include',
      });
      if (res.ok) {
        setBookingId('');
        setVendorSchedules([]);
        fetchAvailability(selectedVenueId);
        emitRealtimeSync('schedules');
        showToast('Kunci sementara dilepas. Silakan sesuaikan kembali jadwal Anda.', 'info');
        setStep(2);
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(data.error || 'Gagal melepaskan kunci sementara.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat melepaskan jadwal sementara.', 'error');
    }
    setCancelingDraft(false);
  };

  const isRecommendationRequired = user?.role === 'mahasiswa';

  const handleSelectPdfFile = (
    e: React.ChangeEvent<HTMLInputElement>,
    docKind: 'proposal' | 'recommendation'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      showToast('Dokumen wajib berformat PDF.', 'error');
      e.target.value = '';
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('Ukuran dokumen PDF maksimal 10 MB.', 'error');
      e.target.value = '';
      return;
    }
    if (docKind === 'proposal') {
      setFileToUpload(file);
      setFormData((prev) => ({ ...prev, fileName: file.name }));
    } else {
      setRecommendationFile(file);
    }
  };

  const uploadPdfDocument = async (file: File): Promise<string> => {
    const uploadData = new FormData();
    uploadData.append('file', file);
    const uploadRes = await fetch(apiUrl('/api/upload'), {
      method: 'POST',
      body: uploadData,
      credentials: 'include',
    });
    const uploadJson = await uploadRes.json().catch(() => ({}));
    if (!uploadRes.ok || !uploadJson.url) {
      throw new Error(uploadJson.error || `Gagal mengunggah file ${file.name}.`);
    }
    return uploadJson.url as string;
  };

  const handleWhatsAppChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value.replace(/\D/g, '');
    if (val.startsWith('0')) {
      val = '62' + val.substring(1);
    }
    setFormData({ ...formData, whatsappNumber: val.slice(0, 15) });
  };

  if (!isAuthenticated || !user) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="glass-card rounded-2xl p-8 text-center border border-slate-700/60 max-w-sm w-full">
          <div className="w-9 h-9 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-300">Memverifikasi akses pengajuan...</p>
        </div>
      </div>
    );
  }

  if (isStaffRole) {
    const staffDashboardPath =
      user?.role === 'kasubdit'
        ? '/admin'
        : user?.role === 'pengelola'
          ? '/pengelola/dashboard'
          : user?.role === 'it_admin'
            ? '/it-admin'
            : '/executive';
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <div className="glass-card rounded-3xl p-8 text-center border border-blue-500/30">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5 bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-white mb-3">Halaman Khusus Akun Pemohon</h1>
          <p className="text-slate-400 text-sm leading-relaxed mb-8">
            Anda saat ini masuk menggunakan akun staf (<strong className="text-slate-200">{user?.role}</strong>). Pengajuan reservasi publik hanya diperuntukkan bagi akun pemohon (Mahasiswa, Fakultas, Internal Institusi, atau Eksternal/EO). Untuk agenda resmi institusi, gunakan fitur Blokir Institusi di Dashboard Kasubdit.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href={staffDashboardPath}
              className="premium-gradient px-6 py-3 rounded-xl font-semibold text-white shadow-lg shadow-blue-500/20 hover:opacity-90 transition-opacity"
            >
              Ke Dashboard Staf →
            </Link>
            <Link
              href="/"
              className="px-6 py-3 rounded-xl font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
            >
              Kembali ke Kalender
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isUnverifiedAccount =
    user?.kyc_status === 'PENDING' ||
    user?.kyc_status === 'REJECTED' ||
    (user?.role === 'umum_komersial' && user?.kyc_status !== 'VERIFIED');

  if (isAuthenticated && isUnverifiedAccount) {
    const isRejected = user?.kyc_status === 'REJECTED';
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <div className={`glass-card rounded-3xl p-8 text-center border ${isRejected ? 'border-red-500/30' : 'border-amber-500/30'}`}>
          <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5 ${isRejected ? 'bg-red-500/10 text-red-400 border border-red-500/20' : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'}`}>
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4c-.77-1.33-2.69-1.33-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z" />
            </svg>
          </div>
          <span className={`inline-block px-3 py-1 rounded-full text-xs font-semibold mb-4 ${isRejected ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'}`}>
            Status Verifikasi: {isRejected ? 'Ditolak' : 'Menunggu Verifikasi'}
          </span>
          <h1 className="text-2xl font-bold text-white mb-3">
            {isRejected ? 'Verifikasi Identitas Ditolak' : 'Menunggu Verifikasi Identitas'}
          </h1>
          <p className="text-slate-400 text-sm leading-relaxed mb-8">
            {isRejected
              ? 'Pengajuan verifikasi dokumen identitas Anda ditolak oleh Kasubdit. Silakan unggah ulang dokumen identitas perbaikan melalui Ruang Kerja Saya sebelum mengajukan pemesanan.'
              : 'Akun Anda sedang dalam proses peninjauan dokumen identitas oleh Kasubdit. Anda baru dapat mengajukan pemesanan setelah status akun menjadi Terverifikasi.'}
          </p>
          <button
            type="button"
            onClick={() => router.push('/user/dashboard')}
            className="premium-gradient px-6 py-3 rounded-xl font-semibold text-white shadow-lg shadow-blue-500/20 hover:opacity-90 transition-opacity cursor-pointer"
          >
            Kembali ke Ruang Kerja Saya
          </button>
        </div>
      </div>
    );
  }

  const selectedVenue = venues.find((v) => v.id === selectedVenueId);
  const formattedDateInputValue = startDate
    ? endDate && endDate.getTime() !== startDate.getTime()
      ? `${format(startDate, 'dd/MM/yyyy')} – ${format(endDate, 'dd/MM/yyyy')}`
      : format(startDate, 'dd/MM/yyyy')
    : '';

  const renderSummaryCard = (title: string) => (
    <div className="rounded-xl bg-slate-900/60 border border-slate-700/80 p-4 text-xs space-y-1.5 text-slate-300">
      <div className="font-semibold text-white text-sm mb-2">{title}</div>
      <div>🏛️ <span className="text-slate-400">Fasilitas:</span> {selectedVenue?.name || '-'}</div>
      <div>📌 <span className="text-slate-400">Acara:</span> {formData.eventName}</div>
      {formData.eventDescription.trim() && (
        <div>📝 <span className="text-slate-400">Keterangan:</span> {formData.eventDescription.trim()}</div>
      )}
      <div>
        📅 <span className="text-slate-400">Hari H:</span>{' '}
        {startDate ? format(startDate, 'dd/MM/yyyy') : '-'}
        {endDate && startDate && endDate.getTime() !== startDate.getTime()
          ? ` s.d. ${format(endDate, 'dd/MM/yyyy')}`
          : ''}{' '}
        ({formData.actualEventStart}–{formData.actualEventEnd} WITA)
      </div>
      <div>
        🎤 <span className="text-slate-400">Gladi Resik:</span>{' '}
        {effectiveUseGladi
          ? `${formatDateDisplayDdMmYyyy(formData.rehearsalDate)} (${formData.rehearsalStartTime}–${formData.rehearsalEndTime} WITA)`
          : 'Tidak menggunakan Gladi Resik'}
      </div>
      <div>
        🚚 <span className="text-slate-400">Vendor Eksternal:</span>{' '}
        {!useExternalVendor
          ? 'Tidak ada'
          : vendorPending
            ? 'Detail menyusul (disarankan H-14, batas akhir H-3)'
            : `${vendors.length} vendor terdaftar`}
      </div>
    </div>
  );

  return (
    <div className="max-w-3xl mx-auto px-4 py-12">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">
          {reschedule_id ? 'Ajukan Jadwal Pengganti (Reschedule)' : 'Pengajuan Reservasi'}
        </h1>
        <p className="text-slate-400">Ikuti 4 langkah berurutan untuk memeriksa ketersediaan dan mengamankan jadwal Anda.</p>
      </div>

      {!reschedule_id && !showSuccessModal && (hasRestoredLocalDraft || step > 0 || formData.eventName || formData.whatsappNumber || startDate) && (
        <div className="mb-6 px-4 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/25 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-200">
          <span>
            {hasRestoredLocalDraft
              ? '💾 Draft pengisian sebelumnya berhasil dipulihkan otomatis. Aman jika halaman di-refresh.'
              : '💾 Draft pengisian tersimpan otomatis saat Anda mengisi formulir.'}
          </span>
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="px-2.5 py-1 rounded-lg bg-slate-900/70 hover:bg-slate-800 text-slate-300 border border-slate-700 font-medium transition-colors cursor-pointer"
          >
            Reset / Mulai Ulang Form
          </button>
        </div>
      )}

      {/* 4-Step Progress Bar */}
      <div className="mb-8">
        <div className="relative flex items-center justify-between">
          <div className="absolute left-4 right-4 top-4 h-1 bg-slate-800 -z-10 rounded"></div>
          <div
            className="absolute left-4 top-4 h-1 bg-blue-500 -z-10 rounded transition-all duration-300"
            style={{ width: `calc((100% - 2rem) * ${step / 3})` }}
          ></div>

          {STEP_LABELS.map((label, idx) => {
            const active = step === idx;
            const completed = step > idx;
            return (
              <div key={label} className="flex flex-col items-center text-center w-20 sm:w-28">
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm transition-all ${
                    active || completed
                      ? 'premium-gradient text-white shadow-lg shadow-blue-500/30 ring-2 ring-blue-400/40'
                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                  }`}
                >
                  {completed ? '✓' : idx + 1}
                </div>
                <span
                  className={`mt-2 text-[11px] sm:text-xs font-medium leading-tight ${
                    active ? 'text-blue-300' : completed ? 'text-slate-200' : 'text-slate-500'
                  }`}
                >
                  {label}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="glass-card rounded-2xl p-6 md:p-8">
        {/* STEP 0: SOP */}
        {step === 0 && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="text-xl font-semibold text-white">1. SOP &amp; Tata Tertib Penggunaan Gedung</h2>
                {sopError && (
                  <button
                    type="button"
                    onClick={() => loadVenuesAndSop(false)}
                    className="text-xs text-amber-300 hover:text-amber-200 underline cursor-pointer"
                  >
                    Muat Ulang SOP
                  </button>
                )}
              </div>
              {sopError && (
                <div className="mb-3 px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                  ⚠️ {sopError}
                </div>
              )}
              <div className="bg-slate-900/80 border border-slate-700 rounded-xl p-5 h-72 overflow-y-auto shadow-inner space-y-1">
                {loadingSop ? (
                  <div className="h-full flex items-center justify-center text-slate-400 text-sm">Memuat dokumen SOP...</div>
                ) : (
                  renderSopLines(sopText)
                )}
              </div>
            </div>

            <div className="flex items-start gap-3">
              <input
                type="checkbox"
                id="tos_agree"
                disabled={loadingSop}
                checked={agreedToTOS}
                onChange={(e) => setAgreedToTOS(e.target.checked)}
                className="mt-1 w-5 h-5 rounded border-slate-700 text-blue-500 focus:ring-blue-500 focus:ring-offset-slate-900 bg-slate-800 disabled:opacity-50"
              />
              <label htmlFor="tos_agree" className="text-sm text-slate-300 cursor-pointer">
                Saya menyatakan telah membaca, memahami, dan menyetujui seluruh Standar Operasional Prosedur (SOP) serta bersedia menanggung konsekuensi hukum atas pelanggaran aturan di atas.
              </label>
            </div>

            <button
              type="button"
              onClick={handleNext}
              disabled={!agreedToTOS || loadingSop}
              className="w-full premium-gradient px-4 py-3 rounded-xl font-medium text-white shadow-lg hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              Setuju dan Lanjutkan ke Detail Acara
            </button>
          </div>
        )}

        {/* STEP 1: DETAIL ACARA, TANGGAL & VENDOR */}
        {step === 1 && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div>
              <h2 className="text-xl font-semibold mb-4 text-white">2. Detail Acara, Fasilitas, Tanggal &amp; Vendor</h2>
              {venuesError && (
                <div className="mb-4 p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 flex flex-wrap items-center justify-between gap-2 text-xs text-red-200">
                  <span>⚠️ {venuesError}</span>
                  <button
                    type="button"
                    onClick={() => loadVenuesAndSop(true)}
                    className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold cursor-pointer"
                  >
                    Coba Muat Ulang
                  </button>
                </div>
              )}
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-1">Fasilitas yang Diajukan *</label>
                  <select
                    value={selectedVenueId}
                    onChange={(e) => {
                      setSelectedVenueId(e.target.value);
                      setDateRange([null, null]);
                    }}
                    className="w-full bg-slate-900/70 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none"
                  >
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} {v.capacity ? `(Kapasitas maks. ${v.capacity.toLocaleString('id-ID')} orang)` : ''}
                      </option>
                    ))}
                    {venues.length === 0 && <option value="">Memuat daftar fasilitas...</option>}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-1">Nama Acara *</label>
                  <input
                    type="text"
                    maxLength={200}
                    className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                    placeholder="Contoh: Seminar Nasional Kepemimpinan"
                    value={formData.eventName}
                    onChange={(e) => setFormData({ ...formData, eventName: e.target.value })}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-1">
                    Keterangan Singkat &amp; Estimasi Peserta (Opsional)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2 text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
                    placeholder="Contoh: Estimasi ±600 peserta, dihadiri pimpinan universitas dan tamu instansi."
                    value={formData.eventDescription}
                    onChange={(e) => setFormData({ ...formData, eventDescription: e.target.value })}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-1">Nomor WhatsApp Aktif Panitia *</label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={15}
                    className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                    placeholder="Contoh: 08123456789 (otomatis menjadi 628...)"
                    value={formData.whatsappNumber}
                    onChange={handleWhatsAppChange}
                  />
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <label className="block text-sm font-medium text-slate-300">Tanggal Hari H *</label>
                    <span className="text-[11px] text-slate-400">
                      Batas pengajuan akun Anda: maks. {maxMonthsAhead} bulan ke depan
                    </span>
                  </div>
                  <DatePicker
                    locale="id"
                    selectsRange={true}
                    startDate={startDate || undefined}
                    endDate={endDate || undefined}
                    value={formattedDateInputValue}
                    onChange={(update) => setDateRange(update as [Date | null, Date | null])}
                    minDate={new Date()}
                    maxDate={maxAllowedDate}
                    excludeDates={excludedDates}
                    dayClassName={(date) =>
                      partialLogisticsDateSet.has(toDateStr(date))
                        ? 'react-datepicker__day--partial-logistics'
                        : ''
                    }
                    className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                    placeholderText="Pilih tanggal atau rentang tanggal acara"
                    dateFormat="dd/MM/yyyy"
                    wrapperClassName="w-full"
                  />
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    <span>• Coret merah: sudah terisi penuh / diblokir</span>
                    <span className="text-amber-300">• Sorotan kuning: ada sesi Gladi / jeda logistik parsial</span>
                  </div>

                  {rangeIncludesBlockedDate && (
                    <div className="mt-2 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">
                      Rentang tanggal yang Anda pilih melewati hari yang sudah terisi. Silakan pilih rentang tanggal yang kosong.
                    </div>
                  )}

                  {startDate && !rangeIncludesBlockedDate && (
                    <div className="mt-2 flex items-center gap-2 text-sm text-blue-300 bg-blue-950/40 p-2.5 rounded-lg border border-blue-900/60">
                      <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      {endDate && endDate.getTime() !== startDate.getTime()
                        ? `Eksklusif ${differenceInCalendarDays(endDate, startDate) + 1} Hari Penuh (${format(startDate, 'dd/MM/yyyy')} – ${format(endDate, 'dd/MM/yyyy')}, 00:01–23:59 WITA)`
                        : `Eksklusif 1 Hari Penuh (${format(startDate, 'dd/MM/yyyy')}, 00:01–23:59 WITA)`}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-1">Waktu Mulai Acara (WITA)</label>
                    <input
                      type="time"
                      className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                      value={formData.actualEventStart}
                      onChange={(e) => setFormData({ ...formData, actualEventStart: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-1">Waktu Selesai Acara (WITA)</label>
                    <input
                      type="time"
                      className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                      value={formData.actualEventEnd}
                      onChange={(e) => setFormData({ ...formData, actualEventEnd: e.target.value })}
                    />
                  </div>
                </div>
                {isActualTimeInvalid && (
                  <p className="text-xs text-red-400">Waktu selesai acara harus lebih besar dari waktu mulai acara.</p>
                )}
                <div className="text-xs text-slate-400 italic">
                  Catatan: Jam ini menjadi acuan operasional & bongkar-muat vendor logistik. Fasilitas tetap diblokir penuh seharian untuk acara Anda.
                </div>
              </div>
            </div>

            {/* Vendor Form Toggle */}
            <div className="pt-4 border-t border-slate-700/50">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useExternalVendor}
                  onChange={(e) => handleToggleVendor(e.target.checked)}
                  className="w-5 h-5 rounded border-slate-700 text-blue-500 focus:ring-blue-500 bg-slate-800"
                />
                <span className="text-sm font-medium text-slate-300">Apakah acara ini menggunakan vendor logistik dari luar Unhas?</span>
              </label>

              {useExternalVendor && (
                <div
                  className={`mt-4 rounded-xl p-4 border ${
                    canDeferVendor
                      ? 'bg-yellow-500/10 border-yellow-500/30'
                      : 'bg-amber-500/10 border-amber-500/35'
                  }`}
                >
                  <label className={`flex items-start gap-3 ${canDeferVendor ? 'cursor-pointer' : 'cursor-not-allowed opacity-75'}`}>
                    <input
                      type="checkbox"
                      disabled={!canDeferVendor}
                      checked={vendorPending && canDeferVendor}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setVendorPending(checked);
                        if (!checked && vendors.length === 0) {
                          setVendors([{ category: '', name: '', pic_name: '', pic_phone: '' }]);
                        }
                      }}
                      className="mt-0.5 w-5 h-5 rounded border-yellow-700 text-yellow-500 focus:ring-yellow-500 bg-yellow-900/50 disabled:opacity-50"
                    />
                    <div className="text-sm text-yellow-200">
                      <span className="font-bold block text-yellow-400">
                        Detail vendor menyusul (disarankan H-14, batas akhir H-3)
                      </span>
                      {canDeferVendor ? (
                        <span>
                          Jika belum menyewa vendor hari ini, centang opsi ini agar dapat dilengkapi melalui Ruang Kerja Saya maksimal H-3 sebelum acara.
                        </span>
                      ) : (
                        <span className="text-amber-300 font-medium">
                          Hari H kurang dari atau sama dengan 3 hari (H-3) — detail vendor wajib diisi sekarang agar Gatepass Vendor langsung terbit.
                        </span>
                      )}
                    </div>
                  </label>
                </div>
              )}

              {useExternalVendor && !vendorPending && (
                <div className="mt-4 space-y-4">
                  {vendors.map((vendor, index) => (
                    <div key={index} className="bg-slate-900/50 border border-slate-700 rounded-xl p-4 relative animate-in zoom-in-95 duration-200">
                      {vendors.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setVendors(vendors.filter((_, i) => i !== index))}
                          className="absolute top-2 right-2 text-red-400 hover:text-red-300 cursor-pointer"
                          aria-label="Hapus vendor"
                        >
                          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-1">
                        <div>
                          <label className="block text-xs font-medium text-slate-400 mb-1">Kategori Vendor *</label>
                          <select
                            value={vendor.category}
                            onChange={(e) => {
                              const newVendors = [...vendors];
                              newVendors[index].category = e.target.value;
                              setVendors(newVendors);
                            }}
                            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm outline-none"
                          >
                            <option value="">Pilih Kategori</option>
                            <option value="RIGGING">Rigging</option>
                            <option value="LED_VIDEOTRON">LED Videotron</option>
                            <option value="SOUND_SYSTEM">Sound System</option>
                            <option value="LIGHTING">Lighting</option>
                            <option value="SUPPORT_EQUIPMENT">Tenda / AC</option>
                            <option value="DECORATION">Dekorasi</option>
                            <option value="CATERING">Katering</option>
                            <option value="DOCUMENTATION">Dokumentasi</option>
                            <option value="ENTERTAINMENT">Hiburan</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-400 mb-1">Nama Perusahaan / Vendor *</label>
                          <input
                            type="text"
                            maxLength={120}
                            value={vendor.name}
                            onChange={(e) => {
                              const newVendors = [...vendors];
                              newVendors[index].name = e.target.value;
                              setVendors(newVendors);
                            }}
                            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm outline-none"
                            placeholder="PT. Suka Maju"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-400 mb-1">Nama PIC *</label>
                          <input
                            type="text"
                            maxLength={120}
                            value={vendor.pic_name}
                            onChange={(e) => {
                              const newVendors = [...vendors];
                              newVendors[index].pic_name = e.target.value;
                              setVendors(newVendors);
                            }}
                            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm outline-none"
                            placeholder="Budi"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-400 mb-1">No. HP/WA PIC (8–15 digit) *</label>
                          <input
                            type="tel"
                            maxLength={20}
                            value={vendor.pic_phone}
                            onChange={(e) => {
                              const newVendors = [...vendors];
                              newVendors[index].pic_phone = e.target.value;
                              setVendors(newVendors);
                            }}
                            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm outline-none"
                            placeholder="0812..."
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={vendors.length >= 30}
                    onClick={() => setVendors([...vendors, { category: '', name: '', pic_name: '', pic_phone: '' }])}
                    className="w-full border border-dashed border-slate-600 hover:border-blue-500 hover:bg-blue-500/10 text-slate-400 hover:text-blue-400 py-3 rounded-xl flex items-center justify-center gap-2 transition-all text-sm font-medium disabled:opacity-40 cursor-pointer"
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    Tambah Vendor Eksternal
                  </button>
                </div>
              )}
            </div>

            {!isStep1Valid && (
              <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
                <strong className="block mb-1">Lengkapi data berikut untuk melanjutkan:</strong>
                <ul className="list-disc list-inside space-y-0.5">
                  {step1MissingItems.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex gap-4">
              <button
                type="button"
                onClick={() => setStep(0)}
                className="w-1/3 bg-slate-800 hover:bg-slate-700 px-4 py-3 rounded-xl font-medium text-white transition-colors cursor-pointer"
              >
                Kembali ke SOP
              </button>
              <button
                type="button"
                onClick={handleNext}
                disabled={!isStep1Valid}
                className="w-2/3 premium-gradient px-4 py-3 rounded-xl font-medium text-white shadow-lg hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Lanjutkan ke Gladi &amp; Cek Jadwal
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: GLADI RESIK & LOGISTIK */}
        {step === 2 && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <h2 className="text-xl font-semibold text-white">3. Jadwal Gladi Resik & Cek Ketersediaan</h2>

            <div className="bg-blue-900/20 border border-blue-500/30 rounded-xl p-4 flex gap-4">
              <div className="mt-1">
                <svg className="w-6 h-6 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <div>
                <h3 className="font-semibold text-blue-100 mb-1">Jadwal Gladi Resik / Persiapan (Opsional)</h3>
                <p className="text-sm text-blue-200/70">
                  Jika membutuhkan hari persiapan/gladi sebelum Hari H ({startDate ? format(startDate, 'dd/MM/yyyy') : '-'}), aktifkan opsi di bawah ini. Tanggal harus minimal H-1 sebelum Hari H.
                </p>
                <div className="mt-3">
                  <label className={`flex items-center gap-2 ${isGladiEligibleByMainDate ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                    <input
                      type="checkbox"
                      checked={useGladi && isGladiEligibleByMainDate}
                      disabled={!isGladiEligibleByMainDate}
                      onChange={(e) => handleToggleGladi(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-700 text-blue-500 focus:ring-blue-500 bg-slate-800 disabled:opacity-50"
                    />
                    <span className="text-sm font-medium text-slate-200">Tambahkan Jadwal Gladi Resik (H-1)</span>
                  </label>
                  {!isGladiEligibleByMainDate && (
                    <p className="text-xs text-amber-300 mt-1.5">
                      Gladi Resik (H-1) tidak tersedia karena Hari H dimulai hari ini ({startDate ? format(startDate, 'dd/MM/yyyy') : '-'}).
                    </p>
                  )}
                </div>
              </div>
            </div>

            {useGladi && isGladiEligibleByMainDate && (
              <div className="space-y-5 animate-in fade-in slide-in-from-top-4 duration-500">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-sm font-medium text-slate-300">Tanggal Gladi Resik *</label>
                    {getSuggestedHMinusOne() && (
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, rehearsalDate: getSuggestedHMinusOne() })}
                        className="text-xs text-blue-400 hover:text-blue-300 underline"
                      >
                        Otomatis pilih H-1 ({formatDateDisplayDdMmYyyy(getSuggestedHMinusOne())})
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    min={getTodayLocalDate()}
                    max={getMaxRehearsalDate()}
                    className={`w-full bg-slate-900/50 border rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all ${
                      isRehearsalDateInvalid || isRehearsalBlockedDay ? 'border-red-500/80 ring-1 ring-red-500/50' : 'border-slate-700'
                    }`}
                    value={formData.rehearsalDate}
                    onChange={(e) => setFormData({ ...formData, rehearsalDate: e.target.value })}
                  />
                  {isRehearsalDateInvalid && (
                    <p className="text-red-400 text-xs mt-1.5 font-medium">
                      Tanggal Gladi Resik harus minimal H-1 sebelum Hari H ({formatDateDisplayDdMmYyyy(startDateStr)}) dan tidak boleh di masa lalu.
                    </p>
                  )}
                  {!isRehearsalDateInvalid && isRehearsalBlockedDay && (
                    <p className="text-red-400 text-xs mt-1.5 font-medium">
                      Tanggal Gladi Resik yang dipilih sudah dibooking penuh pada fasilitas ini. Pilih hari lain sebelum Hari H.
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-medium text-slate-300">
                      Jam Operasional Gladi Resik: <strong className="text-blue-300">07:30 – 16:00 WITA</strong>
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Jam di luar rentang atau slot terpakai otomatis diblokir
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-300 mb-1">Jam Mulai (WITA)</label>
                      <select
                        className={`w-full bg-slate-900/70 border rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all ${
                          isRehearsalTimeInvalid ? 'border-red-500/80' : 'border-slate-700'
                        }`}
                        value={formData.rehearsalStartTime}
                        onChange={(e) => {
                          const nextStart = e.target.value;
                          const validEndSlots = GLADI_TIME_SLOTS.filter(
                            (slot) => !isGladiEndSlotBlocked(slot, nextStart).blocked
                          );
                          const keepCurrentEnd =
                            formData.rehearsalEndTime > nextStart &&
                            formData.rehearsalEndTime <= GLADI_MAX_END &&
                            !isGladiEndSlotBlocked(formData.rehearsalEndTime, nextStart).blocked;
                          const nextEnd = keepCurrentEnd
                            ? formData.rehearsalEndTime
                            : validEndSlots[0] ||
                              GLADI_TIME_SLOTS.find((slot) => slot > nextStart) ||
                              GLADI_MAX_END;
                          setFormData({
                            ...formData,
                            rehearsalStartTime: nextStart,
                            rehearsalEndTime: nextEnd,
                          });
                        }}
                      >
                        {GLADI_TIME_SLOTS.slice(0, -1).map((slot) => {
                          const st = isGladiStartSlotBlocked(slot);
                          return (
                            <option key={slot} value={slot} disabled={st.blocked}>
                              {slot} WITA{st.blocked ? ` (${st.reason})` : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-300 mb-1">Jam Selesai (WITA)</label>
                      <select
                        className={`w-full bg-slate-900/70 border rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all ${
                          isRehearsalTimeInvalid ? 'border-red-500/80' : 'border-slate-700'
                        }`}
                        value={formData.rehearsalEndTime}
                        onChange={(e) => setFormData({ ...formData, rehearsalEndTime: e.target.value })}
                      >
                        {GLADI_TIME_SLOTS.slice(1).map((slot) => {
                          const st = isGladiEndSlotBlocked(slot, formData.rehearsalStartTime);
                          return (
                            <option key={slot} value={slot} disabled={st.blocked}>
                              {slot} WITA{slot > formData.rehearsalStartTime && st.blocked ? ` (${st.reason})` : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                </div>
                {isRehearsalOutOfWindow && (
                  <p className="text-red-400 text-xs font-medium">
                    Jam Gladi Resik wajib berada antara 07:30 – 16:00 WITA dan jam selesai harus lebih besar dari jam mulai.
                  </p>
                )}
                {!isRehearsalOutOfWindow && isRehearsalSlotConflicted && (
                  <p className="text-red-400 text-xs font-medium">
                    Slot jam Gladi Resik yang dipilih bersinggungan dengan jadwal/jeda logistik yang sudah terdaftar pada tanggal tersebut. Silakan pilih slot jam lain.
                  </p>
                )}

                {formData.rehearsalStartTime && formData.rehearsalEndTime && !isRehearsalTimeInvalid && !isRehearsalDateInvalid && !isRehearsalBlockedDay && (
                  <div className="bg-blue-500/10 border-l-4 border-blue-500 p-4 rounded-r-lg">
                    <p className="text-sm text-blue-200">
                      Anda memilih sesi Gladi jam <strong>{formData.rehearsalStartTime} – {formData.rehearsalEndTime} WITA</strong>.
                      Sistem otomatis mengalokasikan jeda sterilisasi ruangan 30 menit sebelum dan 60 menit sesudah sesi (atau menyesuaikan jadwal loading vendor eksternal bila ada).
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Ringkasan Pengajuan Sebelum Lock */}
            {renderSummaryCard('Ringkasan Sebelum Penguncian Jadwal')}

            <div className="flex gap-4">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="w-1/3 bg-slate-800 hover:bg-slate-700 px-4 py-3 rounded-xl font-medium text-white transition-colors"
              >
                Kembali
              </button>
              <button
                type="button"
                onClick={handleLockSchedule}
                disabled={!isStep2Valid || isSubmitting}
                className="w-2/3 premium-gradient px-4 py-3 rounded-xl font-medium text-white shadow-lg hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isSubmitting ? (
                  <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                ) : reschedule_id ? (
                  'Ajukan Jadwal Pengganti'
                ) : (
                  'Cek Ketersediaan & Kunci Sementara'
                )}
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: UNGGAH DOKUMEN & FINALISASI */}
        {step === 3 && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="bg-green-900/20 border border-green-500/30 rounded-xl p-4 flex flex-wrap items-center gap-4 mb-2">
              <div className="w-10 h-10 rounded-full bg-green-500/20 flex items-center justify-center shrink-0">
                <svg className="w-6 h-6 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold text-green-100">Ketersediaan Dikonfirmasi & Dikunci Sementara!</h3>
                <p className="text-sm text-green-200/70">
                  Selesaikan pengunggahan Surat Permohonan PDF sebelum batas waktu 15 menit habis.
                </p>
              </div>
              <div className="ml-auto bg-slate-900/50 rounded-lg px-3 py-1.5 border border-green-500/30 text-center shadow-inner">
                <span className="text-[10px] text-green-400 font-bold uppercase tracking-wider block mb-0.5">Sisa Waktu</span>
                <span className={`text-xl font-mono font-bold tracking-widest ${timeLeft < 300 ? 'text-red-400 animate-pulse' : 'text-white'}`}>
                  {formatTime(timeLeft)}
                </span>
              </div>
            </div>

            {renderSummaryCard('Ringkasan Jadwal yang Dikunci Sementara')}

            {/* Vendor Timeline Summary */}
            {vendorSchedules.length > 0 && (
              <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-4">
                <h3 className="font-semibold text-yellow-100 mb-3 text-sm">Jadwal Otomatis Bongkar-Muat (Loading) Vendor</h3>
                <div className="space-y-2.5">
                  {vendorSchedules.map((vs, i) => (
                    <div key={i} className="flex flex-wrap justify-between items-center gap-2 text-sm bg-slate-900/50 p-3 rounded-lg border border-slate-700/50">
                      <div>
                        <span className="font-bold text-blue-300 block mb-0.5">{vs.vendor_category.replace('_', ' ')}</span>
                        <span className="text-slate-300 text-xs">{vs.vendor_name} (PIC: {vs.pic_name})</span>
                      </div>
                      <div className="text-right text-slate-400">
                        <span className="block text-xs mb-0.5">
                          Loading:{' '}
                          <strong className="text-green-400">
                            {new Date(vs.loading_start).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Makassar' })} WITA
                          </strong>
                        </span>
                        <span className="block text-xs">
                          Unloading:{' '}
                          <strong className="text-red-400">
                            {new Date(vs.unloading_end).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Makassar' })} WITA
                          </strong>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-5">
              {hasRestoredLocalDraft && !fileToUpload && (
                <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                  📄 Catatan keamanan browser: File PDF perlu dipilih ulang setelah halaman di-refresh sebelum Anda menekan tombol kirim.
                </div>
              )}
              {[
                {
                  kind: 'proposal' as const,
                  inputId: 'file-upload-proposal',
                  label: 'Unggah Surat Permohonan Resmi (PDF, Maks. 10 MB) *',
                  emptyHint: 'Klik untuk memilih file Surat Permohonan (.pdf)',
                  selectedFile: fileToUpload,
                  onClear: () => {
                    setFileToUpload(null);
                    setFormData((prev) => ({ ...prev, fileName: '' }));
                    const el = document.getElementById('file-upload-proposal') as HTMLInputElement | null;
                    if (el) el.value = '';
                  },
                },
                {
                  kind: 'recommendation' as const,
                  inputId: 'file-upload-recommendation',
                  label: isRecommendationRequired
                    ? 'Unggah Surat Rekomendasi / Izin Kegiatan Kemahasiswaan/Fakultas (PDF, Maks. 10 MB) *'
                    : 'Unggah Surat Rekomendasi / Lampiran Pendukung (PDF, Maks. 10 MB — Opsional)',
                  emptyHint: isRecommendationRequired
                    ? 'Wajib untuk akun Mahasiswa/Organisasi — klik untuk memilih file (.pdf)'
                    : 'Opsional — klik untuk melampirkan surat rekomendasi/izin pendukung (.pdf)',
                  selectedFile: recommendationFile,
                  onClear: () => {
                    setRecommendationFile(null);
                    const el = document.getElementById('file-upload-recommendation') as HTMLInputElement | null;
                    if (el) el.value = '';
                  },
                },
              ].map((docBox) => (
                <div key={docBox.kind}>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-sm font-medium text-slate-300">{docBox.label}</label>
                    {docBox.selectedFile && (
                      <button
                        type="button"
                        onClick={docBox.onClear}
                        className="text-xs text-red-400 hover:text-red-300 cursor-pointer shrink-0"
                      >
                        Hapus file
                      </button>
                    )}
                  </div>
                  <div
                    className="border-2 border-dashed border-slate-700 hover:border-blue-500/70 rounded-xl p-6 text-center hover:bg-slate-800/40 transition-colors cursor-pointer relative"
                    onClick={() => document.getElementById(docBox.inputId)?.click()}
                  >
                    <input
                      type="file"
                      id={docBox.inputId}
                      accept=".pdf,application/pdf"
                      className="hidden"
                      onChange={(e) => handleSelectPdfFile(e, docBox.kind)}
                    />
                    <svg className="w-8 h-8 text-slate-500 mx-auto mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                    </svg>
                    {docBox.selectedFile ? (
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-blue-400">{docBox.selectedFile.name}</p>
                        <p className="text-xs text-slate-400">
                          {(docBox.selectedFile.size / (1024 * 1024) >= 1
                            ? `${(docBox.selectedFile.size / (1024 * 1024)).toFixed(2)} MB`
                            : `${(docBox.selectedFile.size / 1024).toFixed(1)} KB`)}{' '}
                          • Klik untuk mengganti file
                        </p>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-400">{docBox.emptyHint}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={handleCancelDraftAndBack}
                disabled={cancelingDraft || isSubmitting}
                className="sm:w-1/3 bg-slate-800 hover:bg-slate-700 border border-slate-600 px-4 py-3 rounded-xl font-medium text-slate-200 transition-colors text-sm disabled:opacity-50"
              >
                {cancelingDraft ? 'Melepas...' : 'Ubah Jadwal (Lepas Kunci)'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!fileToUpload) {
                    showToast('Harap unggah surat permohonan PDF terlebih dahulu.', 'error');
                    return;
                  }
                  if (isRecommendationRequired && !recommendationFile) {
                    showToast('Akun mahasiswa/organisasi wajib melampirkan Surat Rekomendasi (PDF).', 'error');
                    return;
                  }

                  setIsSubmitting(true);
                  try {
                    const proposalUrl = await uploadPdfDocument(fileToUpload);
                    const recommendationUrl = recommendationFile
                      ? await uploadPdfDocument(recommendationFile)
                      : null;

                    const res = await fetch(apiUrl(`/api/bookings/${bookingId}/finalize`), {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      credentials: 'include',
                      body: JSON.stringify({
                        document_url: proposalUrl,
                        ...(recommendationUrl ? { recommendation_letter_url: recommendationUrl } : {}),
                      }),
                    });

                    const data = await res.json();
                    if (res.ok) {
                      clearLocalDraftStorage();
                      if (getQueryParam('draft_id')) {
                        setQueryParams({ draft_id: null });
                      }
                      setHasRestoredLocalDraft(false);
                      setBookingCode(data.data.booking_code);
                      emitRealtimeSync('schedules');
                      setShowSuccessModal(true);
                    } else {
                      showToast(data.error || 'Gagal menyelesaikan pengajuan.', 'error');
                    }
                  } catch (err: any) {
                    showToast(err?.message || 'Terjadi kesalahan koneksi.', 'error');
                  }
                  setIsSubmitting(false);
                }}
                disabled={isSubmitting || cancelingDraft || !fileToUpload || (isRecommendationRequired && !recommendationFile)}
                className="sm:w-2/3 premium-gradient px-4 py-3 rounded-xl font-medium text-white shadow-lg hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center"
              >
                {isSubmitting ? (
                  <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                ) : (
                  'Kirim Pengajuan Sekarang'
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal Konfirmasi Reset / Mulai Ulang Form */}
      {confirmResetOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-card max-w-md w-full rounded-2xl p-6 border border-amber-500/40 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-white">Reset &amp; Mulai Ulang Form?</h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              Seluruh isian draft pengajuan Anda akan dikosongkan.
              {bookingId
                ? ' Kunci jadwal sementara (15 menit) yang sedang aktif juga akan langsung dilepas di kalender.'
                : ''}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={resettingForm}
                onClick={() => setConfirmResetOpen(false)}
                className="px-4 py-2 rounded-xl text-sm text-slate-300 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={resettingForm}
                onClick={() => void resetFormToFresh(true)}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-red-600 hover:bg-red-500 text-white disabled:opacity-50 cursor-pointer"
              >
                {resettingForm ? 'Mereset...' : 'Ya, Reset Form'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Success Modal Overlay */}
      {showSuccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="glass-card max-w-md w-full rounded-2xl p-8 text-center relative overflow-hidden animate-in zoom-in-95 duration-500">
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-32 h-32 bg-green-500/20 blur-[50px] -z-10 rounded-full" />

            <div className="w-20 h-20 bg-green-500/20 text-green-400 rounded-full flex items-center justify-center mx-auto mb-6 shadow-[0_0_30px_rgba(34,197,94,0.3)]">
              <svg className="w-10 h-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>

            <h3 className="text-2xl font-bold text-white mb-2">Reservasi Berhasil!</h3>
            <p className="text-slate-400 mb-6 text-sm">
              Jadwal dan surat permohonan Anda telah diterima. Silakan tunggu verifikasi dari Kasubdit.
            </p>

            <div className="bg-slate-900/50 border border-slate-700/50 rounded-xl p-4 mb-6">
              <p className="text-xs text-slate-500 mb-1 uppercase tracking-wider font-semibold">Kode Tiket Pengajuan</p>
              <div className="flex items-center justify-center gap-3">
                <p className="text-xl font-mono font-bold text-blue-400 tracking-wide">{bookingCode}</p>
                <button
                  type="button"
                  onClick={async () => {
                    if (!bookingCode) return;
                    try {
                      await navigator.clipboard.writeText(bookingCode);
                      setCopiedBookingCode(true);
                      setTimeout(() => setCopiedBookingCode(false), 2000);
                    } catch {
                      showToast('Gagal menyalin kode tiket ke clipboard.', 'error');
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
                >
                  {copiedBookingCode ? 'Tersalin ✓' : 'Salin Kode'}
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <button
                type="button"
                onClick={() => router.push('/user/dashboard')}
                className="w-full premium-gradient px-6 py-3.5 rounded-xl font-medium text-white shadow-lg shadow-blue-500/25 hover:opacity-95 transition-all"
              >
                Lihat di Ruang Kerja Saya
              </button>
              {bookingCode && (
                <Link
                  href={`/track/${bookingCode}`}
                  className="block w-full bg-slate-800 hover:bg-slate-700 border border-slate-700 px-6 py-3 rounded-xl font-medium text-slate-200 text-sm transition-colors"
                >
                  Lacak Status Pengajuan →
                </Link>
              )}
              <button
                type="button"
                onClick={() => void resetFormToFresh(false)}
                className="w-full bg-slate-900/80 hover:bg-slate-800 border border-slate-700/80 px-6 py-2.5 rounded-xl font-medium text-slate-300 text-sm transition-colors"
              >
                + Buat Pengajuan Baru (Reset Form)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      <div
        className={`fixed bottom-8 right-8 z-[100] transition-all duration-500 ease-out transform ${
          toast.show ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-10 opacity-0 scale-95 pointer-events-none'
        }`}
      >
        <div className="glass-card px-5 py-3 rounded-2xl shadow-xl flex items-center gap-4 bg-slate-900/95 backdrop-blur-xl border border-slate-700/50">
          <div
            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
              toast.type === 'error' ? 'bg-red-500/20 text-red-400' : 'bg-blue-500/20 text-blue-400'
            }`}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.5}
                d={toast.type === 'error' ? 'M6 18L18 6M6 6l12 12' : 'M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z'}
              />
            </svg>
          </div>
          <div>
            <h4 className="text-white font-bold text-sm tracking-wide">{toast.type === 'error' ? 'Peringatan' : 'Informasi'}</h4>
            <p className="text-slate-400 text-sm max-w-xs">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast((prev) => ({ ...prev, show: false }))}
            className="ml-2 p-1.5 hover:bg-slate-800 rounded-full text-slate-500 hover:text-white transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
