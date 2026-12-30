'use client';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiUrl } from '@/utils/api';
import {
  buildLoginRedirectUrl,
  getDefaultDashboardForRole,
  getQueryParam,
  setQueryParams,
} from '@/utils/urlState';
import { emitRealtimeSync, subscribeRealtimeSync } from '@/utils/realtimeSync';
import BookingDocReviewModal, { ReviewDocTab } from '@/components/BookingDocReviewModal';
import PermitPreviewModal, { IssuedDocTab } from '@/components/PermitPreviewModal';
import { buildUserToAdminWaMessage, buildWaUrl } from '../../../utils/whatsappHelper';
import { getApplicantRoleConfig } from '@/utils/applicantRoles';

type StatusFilter = 'all' | 'pending_group' | 'approved' | 'issues' | 'canceled' | 'draft';

const VALID_FILTERS: StatusFilter[] = ['all', 'pending_group', 'approved', 'issues', 'canceled', 'draft'];
const APPLICANT_ROLE_KEYS = ['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial'];
const ALLOWED_KYC_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];

const VENDOR_CATEGORIES = [
  { value: 'RIGGING', label: 'Rigging' },
  { value: 'LED_VIDEOTRON', label: 'LED Videotron' },
  { value: 'SOUND_SYSTEM', label: 'Sound System' },
  { value: 'LIGHTING', label: 'Lighting' },
  { value: 'SUPPORT_EQUIPMENT', label: 'Tenda / AC' },
  { value: 'DECORATION', label: 'Dekorasi' },
  { value: 'CATERING', label: 'Katering' },
  { value: 'DOCUMENTATION', label: 'Dokumentasi' },
  { value: 'ENTERTAINMENT', label: 'Hiburan' },
];

const VENDOR_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  VENDOR_CATEGORIES.map((c) => [c.value, c.label])
);

interface VendorInputRow {
  category: string;
  name: string;
  pic_name: string;
  pic_phone: string;
}

function getBookingStatusMeta(status?: string | null): { label: string; badgeCls: string } {
  switch (status) {
    case 'draft':
      return {
        label: 'Draft (Belum Dikirim)',
        badgeCls: 'bg-slate-500/15 text-slate-300 border border-slate-600',
      };
    case 'pending':
      return {
        label: 'Menunggu Verifikasi',
        badgeCls: 'bg-yellow-500/15 text-yellow-400 border border-yellow-500/30',
      };
    case 'pending_reschedule':
      return {
        label: '🔄 Menunggu Jadwal Ulang',
        badgeCls: 'bg-purple-500/15 text-purple-300 border border-purple-500/30',
      };
    case 'approved':
      return {
        label: 'Disetujui',
        badgeCls: 'bg-green-500/15 text-green-400 border border-green-500/30',
      };
    case 'rejected':
      return {
        label: 'Ditolak',
        badgeCls: 'bg-red-500/15 text-red-400 border border-red-500/30',
      };
    case 'revoked':
      return {
        label: 'Dicabut (Force Majeure)',
        badgeCls: 'bg-orange-500/15 text-orange-400 border border-orange-500/30',
      };
    case 'canceled':
      return {
        label: 'Dibatalkan',
        badgeCls: 'bg-slate-500/15 text-slate-300 border border-slate-600',
      };
    default:
      return {
        label: status || '-',
        badgeCls: 'bg-slate-500/10 text-slate-400 border border-slate-700',
      };
  }
}

function getUsageTypeLabel(usageType?: string | null): string {
  switch (usageType) {
    case 'main_event_fullday':
      return 'Acara Utama (Seharian)';
    case 'main_event_halfday':
      return 'Acara Utama (Setengah Hari)';
    case 'gladi_timeslot':
      return 'Gladi Resik';
    default:
      return usageType || '-';
  }
}

function getBapStatusLabel(bapStatus?: string | null): string {
  switch (bapStatus) {
    case 'COMPLETED':
      return 'Selesai (Ditandatangani)';
    case 'IN_PROGRESS':
      return 'Menunggu Tanda Tangan';
    case 'NOT_STARTED':
      return 'Belum Dimulai';
    default:
      return bapStatus || '-';
  }
}

function getVendorFieldStatusLabel(fieldStatus?: string | null): string {
  switch (fieldStatus) {
    case 'DI_LOKASI':
      return 'Di Lokasi';
    case 'SELESAI':
      return 'Selesai';
    case 'MENUNGGU':
      return 'Menunggu';
    default:
      return fieldStatus || '-';
  }
}

function getActivityActionLabel(actionType?: string | null): string {
  switch (actionType) {
    case 'CREATED':
      return 'Pengajuan Dibuat';
    case 'FINALIZED':
      return 'Pengajuan Dikirim';
    case 'APPROVED':
      return 'Disetujui Kasubdit';
    case 'REJECTED':
      return 'Ditolak Kasubdit';
    case 'REVOKED':
      return 'Izin Dicabut (Force Majeure)';
    case 'RESCHEDULED':
      return 'Pengajuan Jadwal Pengganti';
    case 'CANCELED_BY_USER':
      return 'Dibatalkan oleh Pemohon';
    case 'VENDORS_UPDATED':
      return 'Manifes Vendor Diperbarui';
    case 'BAP_INITIATED':
      return 'BAP Diinisiasi';
    case 'BAP_SIGNED':
      return 'BAP Ditandatangani';
    default:
      return actionType ? actionType.replace(/_/g, ' ') : '-';
  }
}

function formatWitaDate(isoOrDate?: string | null): string {
  if (!isoOrDate) return '-';
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return '-';
  return dt.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  });
}

function formatWitaTime(isoOrDate?: string | null): string {
  if (!isoOrDate) return '-';
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return '-';
  return dt.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Makassar',
  });
}

export default function UserDashboard() {
  const { user, isAuthenticated, refreshUser } = useAuth();
  const router = useRouter();
  const [bookings, setBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [bookingsError, setBookingsError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [kycModalOpen, setKycModalOpen] = useState(false);
  const [kycFile, setKycFile] = useState<File | null>(null);
  const [kycDepartment, setKycDepartment] = useState('');
  const [submittingKyc, setSubmittingKyc] = useState(false);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => {
    const q = getQueryParam('status') as StatusFilter | null;
    return q && VALID_FILTERS.includes(q) ? q : 'all';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [venueFilter, setVenueFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'newest' | 'event_asc'>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<'10' | '25' | 'all'>('10');

  // Modals state
  const [notesModal, setNotesModal] = useState<{ title: string; notes: string; tone: 'red' | 'orange' } | null>(null);
  const [cancelBookingModal, setCancelBookingModal] = useState<{ booking: any; reason: string } | null>(null);
  const [cancelingBooking, setCancelingBooking] = useState(false);
  const [deleteBookingTarget, setDeleteBookingTarget] = useState<any | null>(null);
  const [deletingBooking, setDeletingBooking] = useState(false);
  const [detailBooking, setDetailBooking] = useState<any | null>(null);
  const [docPreviewState, setDocPreviewState] = useState<{ booking: any; tab: ReviewDocTab } | null>(null);
  const [permitPreviewState, setPermitPreviewState] = useState<{
    booking: any;
    completedBapScheduleId?: string | null;
    tab: IssuedDocTab;
  } | null>(null);
  const [downloadingDocKey, setDownloadingDocKey] = useState<string | null>(null);
  const [adminWaPhone, setAdminWaPhone] = useState('');
  const [userWaModal, setUserWaModal] = useState<{ booking: any; message: string } | null>(null);
  const [vendorModalBooking, setVendorModalBooking] = useState<any | null>(null);
  const [vendorRows, setVendorRows] = useState<VendorInputRow[]>([
    { category: '', name: '', pic_name: '', pic_phone: '' },
  ]);
  const [savingVendors, setSavingVendors] = useState(false);

  const [toast, setToast] = useState<{ show: boolean; message: string; type: 'success' | 'error' }>({
    show: false,
    message: '',
    type: 'success',
  });

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => {
      setToast((prev) => ({ ...prev, show: false }));
    }, 3500);
  }, []);

  const copyTextSafe = useCallback(
    async (text: string, successMessage: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(successMessage, 'success');
      } catch {
        showToast('Gagal menyalin ke clipboard browser.', 'error');
      }
    },
    [showToast]
  );

  const handleStatusFilterChange = (next: StatusFilter) => {
    setStatusFilter(next);
    setCurrentPage(1);
    setQueryParams({ status: next === 'all' ? null : next });
  };

  const handleResetFilters = () => {
    setStatusFilter('all');
    setSearchQuery('');
    setVenueFilter('all');
    setCurrentPage(1);
    setQueryParams({ status: null });
  };

  const fetchBookings = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(apiUrl('/api/bookings/my-bookings'), {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Gagal memuat riwayat pengajuan Anda.');
      }
      setBookings(data.data || []);
      setBookingsError('');
    } catch (err: unknown) {
      console.error(err);
      const msg = err instanceof Error ? err.message : '';
      setBookingsError(msg || 'Terjadi kesalahan jaringan saat memuat riwayat pengajuan.');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchAdminWaSetting = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/settings/admin_whatsapp_number'), { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.data?.value !== undefined) {
        setAdminWaPhone(String(data.data.value || ''));
      }
    } catch {
      // non-blocking
    }
  }, []);

  const handleRefreshDashboard = async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchBookings(true), refreshUser(), fetchAdminWaSetting()]);
      showToast('Data Ruang Kerja Saya diperbarui.', 'success');
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    const syncStatusFromUrl = (rawSearch: string) => {
      const queryPart = rawSearch.includes('?') ? rawSearch.split('?')[1] : rawSearch;
      const params = new URLSearchParams(queryPart);
      const s = params.get('status') as StatusFilter | null;
      if (s && VALID_FILTERS.includes(s)) {
        setStatusFilter(s);
      } else {
        setStatusFilter('all');
      }
      setCurrentPage(1);
    };
    const onNotifNav = (e: Event) => {
      const detailUrl = (e as CustomEvent<string>).detail || window.location.search;
      syncStatusFromUrl(detailUrl);
      void fetchBookings(true);
      void refreshUser();
    };
    const onPopState = () => syncStatusFromUrl(window.location.search);
    window.addEventListener('notifNavigate', onNotifNav);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('notifNavigate', onNotifNav);
      window.removeEventListener('popstate', onPopState);
    };
  }, [fetchBookings, refreshUser]);

  useEffect(() => {
    if (!isAuthenticated) {
      router.replace(buildLoginRedirectUrl('/login'));
      return;
    }
    if (!APPLICANT_ROLE_KEYS.includes(user?.role || '')) {
      router.replace(getDefaultDashboardForRole(user?.role));
      return;
    }
    void fetchBookings(false);
    void fetchAdminWaSetting();
  }, [isAuthenticated, user?.id, user?.role, router, fetchBookings, fetchAdminWaSetting]);

  useEffect(() => {
    if (!isAuthenticated || !APPLICANT_ROLE_KEYS.includes(user?.role || '')) return;
    const unsubscribe = subscribeRealtimeSync((topic) => {
      if (topic === 'schedules' || topic === 'all' || topic === 'venues') {
        void fetchBookings(true);
      }
      if (topic === 'all' || topic === 'auth') {
        void refreshUser();
        void fetchAdminWaSetting();
      }
    });
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void fetchBookings(true);
        void refreshUser();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isAuthenticated, user?.role, fetchBookings, refreshUser, fetchAdminWaSetting]);

  useEffect(() => {
    const hasOpenModal =
      Boolean(notesModal) ||
      Boolean(vendorModalBooking) ||
      Boolean(userWaModal) ||
      kycModalOpen ||
      Boolean(cancelBookingModal) ||
      Boolean(deleteBookingTarget) ||
      Boolean(detailBooking);
    if (!hasOpenModal) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (notesModal) {
        setNotesModal(null);
      } else if (deleteBookingTarget && !deletingBooking) {
        setDeleteBookingTarget(null);
      } else if (cancelBookingModal && !cancelingBooking) {
        setCancelBookingModal(null);
      } else if (vendorModalBooking && !savingVendors) {
        setVendorModalBooking(null);
      } else if (kycModalOpen && !submittingKyc) {
        setKycModalOpen(false);
      } else if (userWaModal) {
        setUserWaModal(null);
      } else if (detailBooking) {
        setDetailBooking(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [
    notesModal,
    deleteBookingTarget,
    deletingBooking,
    cancelBookingModal,
    cancelingBooking,
    vendorModalBooking,
    savingVendors,
    kycModalOpen,
    submittingKyc,
    userWaModal,
    detailBooking,
  ]);

  const isApplicantUser = isAuthenticated && Boolean(user) && APPLICANT_ROLE_KEYS.includes(user?.role || '');

  const canCreateBooking =
    isApplicantUser &&
    (user?.kyc_status === 'VERIFIED' || (user?.role !== 'umum_komersial' && user?.kyc_status === 'NONE'));

  const roleConfig = getApplicantRoleConfig(user?.role);

  const handleOpenKycResubmit = () => {
    setKycDepartment(user?.department_or_faculty || '');
    setKycFile(null);
    setKycModalOpen(true);
  };

  const handleSelectKycFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setKycFile(null);
      return;
    }
    const lowerName = file.name.toLowerCase();
    if (!ALLOWED_KYC_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
      showToast('Format dokumen identitas harus PDF, JPG, atau PNG.', 'error');
      e.target.value = '';
      setKycFile(null);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast('Ukuran dokumen identitas maksimal 5 MB.', 'error');
      e.target.value = '';
      setKycFile(null);
      return;
    }
    setKycFile(file);
  };

  const handleSubmitKycResubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kycFile) {
      showToast('Pilih berkas dokumen identitas terlebih dahulu.', 'error');
      return;
    }
    const lowerName = kycFile.name.toLowerCase();
    if (!ALLOWED_KYC_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
      showToast('Format dokumen identitas harus PDF, JPG, atau PNG.', 'error');
      return;
    }
    if (kycFile.size > 5 * 1024 * 1024) {
      showToast('Ukuran dokumen identitas maksimal 5 MB.', 'error');
      return;
    }
    setSubmittingKyc(true);
    try {
      const payload = new FormData();
      payload.append('file', kycFile);
      if (kycDepartment.trim()) {
        payload.append('department_or_faculty', kycDepartment.trim());
      }
      const res = await fetch(apiUrl('/api/users/kyc/resubmit'), {
        method: 'POST',
        body: payload,
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        await refreshUser();
        emitRealtimeSync('all');
        setKycModalOpen(false);
        showToast(data.message || 'Dokumen identitas berhasil diunggah ulang.');
      } else {
        showToast(data.error || 'Gagal mengunggah ulang dokumen.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat mengunggah dokumen.', 'error');
    }
    setSubmittingKyc(false);
  };

  const availableVenues = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of bookings) {
      for (const s of b.schedules || []) {
        if (s.venue?.id && s.venue?.name) {
          map.set(s.venue.id, s.venue.name);
        }
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [bookings]);

  const counts = useMemo(() => {
    return {
      all: bookings.length,
      pending_group: bookings.filter((b) => ['pending', 'pending_reschedule'].includes(b.status)).length,
      approved: bookings.filter((b) => b.status === 'approved').length,
      issues: bookings.filter((b) => ['rejected', 'revoked'].includes(b.status)).length,
      canceled: bookings.filter((b) => b.status === 'canceled').length,
      draft: bookings.filter((b) => b.status === 'draft').length,
    };
  }, [bookings]);

  const hasActiveFilter = statusFilter !== 'all' || Boolean(searchQuery.trim()) || venueFilter !== 'all';

  const filteredBookings = useMemo(() => {
    const list = bookings.filter((b) => {
      if (statusFilter === 'pending_group' && !['pending', 'pending_reschedule'].includes(b.status)) {
        return false;
      }
      if (statusFilter === 'approved' && b.status !== 'approved') return false;
      if (statusFilter === 'issues' && !['rejected', 'revoked'].includes(b.status)) return false;
      if (statusFilter === 'canceled' && b.status !== 'canceled') return false;
      if (statusFilter === 'draft' && b.status !== 'draft') return false;

      if (venueFilter !== 'all') {
        const hasVenue = (b.schedules || []).some((s: any) => s.venue_id === venueFilter || s.venue?.id === venueFilter);
        if (!hasVenue) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const venueNames = (b.schedules || [])
          .map((s: any) => s.venue?.name || '')
          .join(' ')
          .toLowerCase();
        return (
          b.event_name?.toLowerCase().includes(q) ||
          b.booking_code?.toLowerCase().includes(q) ||
          b.nomor_surat?.toLowerCase().includes(q) ||
          venueNames.includes(q)
        );
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'event_asc') {
        const aTime = new Date(a.event_start_date || a.schedules?.[0]?.start_time || a.created_at).getTime();
        const bTime = new Date(b.event_start_date || b.schedules?.[0]?.start_time || b.created_at).getTime();
        return aTime - bTime;
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    return list;
  }, [bookings, statusFilter, venueFilter, searchQuery, sortBy]);

  const totalPages =
    pageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredBookings.length / Number(pageSize)));
  const paginatedBookings = useMemo(() => {
    if (pageSize === 'all') return filteredBookings;
    const size = Number(pageSize);
    const safePage = Math.min(currentPage, totalPages);
    return filteredBookings.slice((safePage - 1) * size, safePage * size);
  }, [filteredBookings, pageSize, currentPage, totalPages]);

  const downloadAuthenticatedBlob = async (
    urlPath: string,
    filename: string,
    failMsg: string,
    key?: string
  ) => {
    if (key && downloadingDocKey === key) return;
    if (key) setDownloadingDocKey(key);
    try {
      const res = await fetch(apiUrl(urlPath), { credentials: 'include' });
      if (!res.ok) throw new Error(failMsg);
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }, 1000);
    } catch {
      showToast(failMsg, 'error');
    } finally {
      if (key) setDownloadingDocKey(null);
    }
  };

  const openUserWaHelpModal = (b: any) => {
    const venueNames = Array.from(
      new Set(
        (b.schedules || [])
          .map((s: any) => s?.venue?.name)
          .filter((n: unknown): n is string => typeof n === 'string' && n.trim().length > 0)
      )
    ) as string[];
    const mainSchedule = (b.schedules || []).find(
      (s: any) => s.usage_type === 'main_event_fullday' || s.usage_type === 'main_event_halfday'
    );
    const startRaw = mainSchedule?.start_time || b.event_start_date;
    const eventDateText = startRaw
      ? new Date(startRaw).toLocaleDateString('id-ID', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: 'Asia/Makassar',
        })
      : '-';

    const message = buildUserToAdminWaMessage({
      status: b.status,
      eventName: b.event_name,
      bookingCode: b.booking_code,
      nomorSurat: b.nomor_surat,
      requesterName: user?.name,
      venueNames,
      eventDateText,
      adminNotes: b.admin_notes,
    });
    setUserWaModal({ booking: b, message });
  };

  const handleConfirmCancelBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelBookingModal) return;
    setCancelingBooking(true);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${cancelBookingModal.booking.id}/cancel`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ reason: cancelBookingModal.reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Pengajuan berhasil dibatalkan.', 'success');
        setCancelBookingModal(null);
        emitRealtimeSync('schedules');
        void fetchBookings(true);
      } else {
        showToast(data.error || 'Gagal membatalkan pengajuan.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat membatalkan pengajuan.', 'error');
    }
    setCancelingBooking(false);
  };

  const handleConfirmDeleteBooking = async () => {
    if (!deleteBookingTarget) return;
    setDeletingBooking(true);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${deleteBookingTarget.id}/my-booking`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Pengajuan berhasil dihapus.', 'success');
        if (detailBooking?.id === deleteBookingTarget.id) {
          setDetailBooking(null);
        }
        setDeleteBookingTarget(null);
        emitRealtimeSync('schedules');
        void fetchBookings(true);
      } else {
        showToast(data.error || 'Gagal menghapus pengajuan.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menghapus pengajuan.', 'error');
    }
    setDeletingBooking(false);
  };

  const openVendorModal = (booking: any) => {
    setVendorModalBooking(booking);
    if (booking.vendors && booking.vendors.length > 0) {
      setVendorRows(
        booking.vendors.map((v: any) => ({
          category: v.vendor_category,
          name: v.vendor_name,
          pic_name: v.pic_name,
          pic_phone: v.pic_phone,
        }))
      );
    } else {
      setVendorRows([{ category: '', name: '', pic_name: '', pic_phone: '' }]);
    }
  };

  const handleSaveVendors = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendorModalBooking) return;
    const isValid =
      vendorRows.length > 0 &&
      vendorRows.every((v) => v.category && v.name.trim() && v.pic_name.trim() && v.pic_phone.trim());
    if (!isValid) {
      showToast('Lengkapi seluruh kolom vendor sebelum menyimpan.', 'error');
      return;
    }
    const invalidPhone = vendorRows.find((v) => {
      const digits = v.pic_phone.replace(/\D/g, '');
      return digits.length < 8 || digits.length > 15;
    });
    if (invalidPhone) {
      showToast(
        `Nomor HP/WA PIC "${invalidPhone.pic_phone}" tidak valid (harus 8–15 digit angka).`,
        'error'
      );
      return;
    }

    setSavingVendors(true);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${vendorModalBooking.id}/vendors`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ vendors: vendorRows }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Data vendor berhasil dilengkapi.', 'success');
        setVendorModalBooking(null);
        emitRealtimeSync('all');
        void fetchBookings(true);
      } else {
        showToast(data.error || 'Gagal menyimpan data vendor.', 'error');
      }
    } catch {
      showToast('Kesalahan jaringan saat menyimpan vendor.', 'error');
    }
    setSavingVendors(false);
  };

  if (!isApplicantUser || loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="glass-card rounded-2xl p-8 text-center border border-slate-700/60 max-w-sm w-full">
          <div className="w-9 h-9 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-300">
            {!isApplicantUser ? 'Memverifikasi akses Ruang Kerja Saya...' : 'Memuat data Ruang Kerja Saya...'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      {/* Header & Global CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <div className="flex flex-wrap items-center gap-3 mb-1.5">
            <h1 className="text-3xl font-bold">Ruang Kerja Saya</h1>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefreshDashboard()}
              title="Segarkan status KYC dan daftar pengajuan Anda"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <svg
                className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-blue-400' : 'text-slate-300'}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
              <span>Segarkan</span>
            </button>
          </div>
          <p className="text-slate-400 text-sm">
            Pantau status pengajuan, lengkapi data vendor, dan unduh dokumen izin maupun BAP Anda.
          </p>
        </div>
        {canCreateBooking ? (
          <button
            type="button"
            onClick={() => router.push('/booking')}
            className="self-start sm:self-center shrink-0 premium-gradient hover:opacity-95 text-white font-semibold px-5 py-3 rounded-xl shadow-lg shadow-blue-500/20 transition-all text-sm cursor-pointer"
          >
            + Ajukan Pemesanan Baru
          </button>
        ) : (
          <span className="self-start sm:self-center shrink-0 px-4 py-2.5 rounded-xl bg-slate-800/80 border border-slate-700 text-xs font-medium text-slate-300">
            🔒 Pengajuan menunggu verifikasi identitas
          </span>
        )}
      </div>

      {/* KYC Status Banner (for self-registered users & external entities) */}
      {user?.kyc_status && user.kyc_status !== 'NONE' && (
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
            <div className="font-semibold text-sm flex flex-wrap items-center gap-2">
              <span>
                {user.kyc_status === 'VERIFIED'
                  ? 'Identitas Terverifikasi'
                  : user.kyc_status === 'REJECTED'
                    ? 'Verifikasi Identitas Ditolak'
                    : 'Menunggu Verifikasi Identitas'}
              </span>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-900/60 border border-current/25">
                {roleConfig.shortLabel}
              </span>
            </div>
            <p className="text-xs opacity-85 mt-1">
              {user.kyc_status === 'VERIFIED'
                ? 'Dokumen identitas Anda telah disetujui Kasubdit. Anda sudah dapat mengajukan pemesanan fasilitas.'
                : user.kyc_status === 'REJECTED'
                  ? 'Dokumen identitas Anda ditolak oleh Kasubdit. Unggah ulang dokumen perbaikan agar akun dapat diverifikasi.'
                  : 'Dokumen identitas Anda sedang ditinjau Kasubdit. Fitur pengajuan pemesanan akan terbuka otomatis setelah diverifikasi.'}
            </p>
          </div>
          {user.kyc_status === 'REJECTED' && (
            <button
              type="button"
              onClick={handleOpenKycResubmit}
              className="shrink-0 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors shadow-lg shadow-red-600/20 cursor-pointer"
            >
              📤 Unggah Ulang Dokumen Identitas
            </button>
          )}
        </div>
      )}

      {/* Error State Banner */}
      {bookingsError && (
        <div className="mb-6 p-4 rounded-2xl bg-red-500/10 border border-red-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-red-300">Gagal Memuat Riwayat Pengajuan</p>
            <p className="text-xs text-slate-300 mt-0.5">{bookingsError}</p>
          </div>
          <button
            type="button"
            onClick={() => void fetchBookings(false)}
            className="self-start sm:self-center px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
          >
            Coba Muat Ulang
          </button>
        </div>
      )}

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[
          {
            key: 'all' as StatusFilter,
            label: 'Total Pengajuan',
            value: counts.all,
            accent: 'text-white',
          },
          {
            key: 'pending_group' as StatusFilter,
            label: 'Menunggu Verifikasi',
            value: counts.pending_group,
            accent: 'text-amber-400',
          },
          {
            key: 'approved' as StatusFilter,
            label: 'Disetujui',
            value: counts.approved,
            accent: 'text-emerald-400',
          },
          {
            key: 'issues' as StatusFilter,
            label: 'Ditolak / Dicabut',
            value: counts.issues,
            accent: 'text-red-400',
          },
        ].map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => handleStatusFilterChange(card.key)}
            className={`glass-card rounded-2xl p-4 text-left border transition-all cursor-pointer ${
              statusFilter === card.key
                ? 'border-blue-500/70 bg-blue-500/10'
                : 'border-slate-700/70 hover:border-slate-500'
            }`}
          >
            <div className="text-xs text-slate-400 mb-1">{card.label}</div>
            <div className={`text-2xl font-bold ${card.accent}`}>{card.value}</div>
          </button>
        ))}
      </div>

      {/* Filter Tabs & Search Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 mb-5">
        <div className="flex flex-wrap gap-1.5 bg-slate-900/60 p-1 rounded-xl border border-slate-700/60">
          {[
            { id: 'all' as StatusFilter, label: `Semua (${counts.all})` },
            { id: 'pending_group' as StatusFilter, label: `Menunggu (${counts.pending_group})` },
            { id: 'draft' as StatusFilter, label: `Draft (${counts.draft})` },
            { id: 'approved' as StatusFilter, label: `Disetujui (${counts.approved})` },
            { id: 'issues' as StatusFilter, label: `Ditolak / Dicabut (${counts.issues})` },
            { id: 'canceled' as StatusFilter, label: `Dibatalkan (${counts.canceled})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleStatusFilterChange(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Cari kegiatan, kode BRG, no. surat, fasilitas..."
            className="bg-slate-900/80 border border-slate-700 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white w-full sm:w-72 focus:ring-2 focus:ring-blue-500 outline-none"
          />
          {availableVenues.length > 0 && (
            <select
              value={venueFilter}
              onChange={(e) => {
                setVenueFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white max-w-[185px]"
            >
              <option value="all">Semua Fasilitas</option>
              {availableVenues.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          )}
          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as 'newest' | 'event_asc');
              setCurrentPage(1);
            }}
            className="bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
          >
            <option value="newest">Pengajuan Terbaru</option>
            <option value="event_asc">Hari H Terdekat</option>
          </select>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Reset Filter
            </button>
          )}
        </div>
      </div>

      {/* Bookings Table */}
      <div className="glass-card rounded-2xl overflow-hidden border border-slate-700/80">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="bg-slate-800/60 border-b border-slate-700">
                <th className="p-4 text-xs uppercase tracking-wider font-semibold text-slate-300">Nomor Surat & Tiket</th>
                <th className="p-4 text-xs uppercase tracking-wider font-semibold text-slate-300">Kegiatan & Jadwal</th>
                <th className="p-4 text-xs uppercase tracking-wider font-semibold text-slate-300">Dokumen</th>
                <th className="p-4 text-xs uppercase tracking-wider font-semibold text-slate-300">Status</th>
                <th className="p-4 text-xs uppercase tracking-wider font-semibold text-slate-300 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {paginatedBookings.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-10 text-center text-slate-400 text-sm">
                    {bookingsError ? (
                      <span>Data pengajuan belum dapat dimuat. Silakan klik tombol &quot;Coba Muat Ulang&quot; di atas.</span>
                    ) : bookings.length === 0 ? (
                      canCreateBooking ? (
                        <span>Belum ada riwayat pengajuan. Klik &quot;+ Ajukan Pemesanan Baru&quot; untuk memulai.</span>
                      ) : user?.kyc_status === 'REJECTED' ? (
                        <span>
                          Dokumen identitas Anda perlu diperbaiki sebelum mengajukan pemesanan. Klik &quot;Unggah Ulang Dokumen Identitas&quot; di atas.
                        </span>
                      ) : (
                        <span>
                          Dokumen identitas Anda sedang ditinjau Kasubdit. Tombol pengajuan pemesanan akan aktif otomatis setelah verifikasi disetujui.
                        </span>
                      )
                    ) : (
                      <div className="space-y-3">
                        <p>Tidak ada pengajuan yang cocok dengan filter atau kata kunci saat ini.</p>
                        {hasActiveFilter && (
                          <button
                            type="button"
                            onClick={handleResetFilters}
                            className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white cursor-pointer"
                          >
                            Reset Semua Filter
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedBookings.map((b: any) => {
                  const mainSchedules = (b.schedules || []).filter(
                    (s: any) =>
                      s.usage_type === 'main_event_fullday' || s.usage_type === 'main_event_halfday'
                  );
                  const gladiSchedule = (b.schedules || []).find((s: any) => s.usage_type === 'gladi_timeslot');
                  const venueName =
                    mainSchedules[0]?.venue?.name || b.schedules?.[0]?.venue?.name || 'Fasilitas belum terhubung';
                  const startRef = b.event_start_date || mainSchedules[0]?.start_time;
                  const endRef =
                    b.event_end_date || mainSchedules[mainSchedules.length - 1]?.end_time || startRef;
                  const startFmt = formatWitaDate(startRef);
                  const endFmt = formatWitaDate(endRef);
                  const dateRangeLabel =
                    startFmt === endFmt || endFmt === '-' ? startFmt : `${startFmt} – ${endFmt}`;
                  const completedBapSchedule = b.schedules?.find((s: any) => s.bap_status === 'COMPLETED');
                  const inProgressBapSchedule = b.schedules?.find(
                    (s: any) => s.bap_status === 'IN_PROGRESS' && s.bap_token
                  );
                  const activeTempLock = (b.schedules || []).find(
                    (s: any) => s.status !== 'released' && s.expires_at
                  );
                  const draftRemainingMins = activeTempLock?.expires_at
                    ? Math.ceil((new Date(activeTempLock.expires_at).getTime() - Date.now()) / 60000)
                    : 0;
                  const canEditVendors = b.can_edit_vendors !== false;
                  const needsVendorCompletion =
                    b.external_logistics_status === 'pending' &&
                    ['pending', 'pending_reschedule', 'approved'].includes(b.status);
                  const statusMeta = getBookingStatusMeta(b.status);

                  return (
                    <tr key={b.id} className="hover:bg-slate-800/30 transition-colors align-top">
                      {/* Nomor Surat & Tiket */}
                      <td className="p-4">
                        <div className="flex flex-col gap-1.5">
                          {b.nomor_surat ? (
                            <button
                              type="button"
                              onClick={() => void copyTextSafe(b.nomor_surat, 'Nomor surat resmi disalin!')}
                              className="font-mono text-xs text-blue-300 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 px-2.5 py-1 rounded w-fit text-left cursor-copy transition-colors"
                              title="Klik untuk menyalin Nomor Surat Resmi"
                            >
                              {b.nomor_surat}
                            </button>
                          ) : (
                            <span className="text-xs text-slate-300 bg-slate-800 px-2.5 py-1 rounded w-fit">
                              {b.status === 'pending' || b.status === 'pending_reschedule'
                                ? 'Menunggu Nomor Surat'
                                : b.status === 'draft'
                                  ? 'Draft (Belum Dikirim)'
                                  : 'Surat Tidak Terbit'}
                            </span>
                          )}

                          <div className="flex items-center gap-2 mt-0.5">
                            <button
                              type="button"
                              onClick={() => void copyTextSafe(b.booking_code, `ID Tiket ${b.booking_code} disalin!`)}
                              className="text-[11px] text-slate-400 hover:text-white font-mono cursor-copy transition-colors"
                              title="Salin ID Tiket"
                            >
                              {b.booking_code} 📋
                            </button>
                            <Link
                              href={`/track/${b.booking_code}`}
                              className="text-[11px] text-blue-400 hover:text-blue-300 underline underline-offset-2"
                            >
                              Lacak →
                            </Link>
                          </div>
                          <span className="text-[11px] text-slate-500">
                            Diajukan: {formatWitaDate(b.created_at)}
                          </span>
                        </div>
                      </td>

                      {/* Kegiatan & Jadwal */}
                      <td className="p-4">
                        <div className="font-semibold text-white text-sm mb-1">{b.event_name}</div>
                        <div className="space-y-1 text-xs text-slate-300">
                          <div className="text-slate-400">🏛️ {venueName}</div>
                          <div>
                            📅 <span className="text-blue-300 font-medium">{dateRangeLabel}</span>
                            {b.actual_event_start && b.actual_event_end && (
                              <span className="text-slate-400">
                                {' '}
                                ({b.actual_event_start}–{b.actual_event_end} WITA)
                              </span>
                            )}
                          </div>
                          {gladiSchedule && (
                            <div className="text-orange-300">
                              🎤 Gladi: {formatWitaDate(gladiSchedule.start_time)} (
                              {formatWitaTime(gladiSchedule.start_time)}–{formatWitaTime(gladiSchedule.end_time)} WITA)
                            </div>
                          )}

                          {/* Logistics badge */}
                          {b.external_logistics_status === 'pending' ? (
                            <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              🚚 Vendor: Menunggu Detail (Maks. H-3)
                            </span>
                          ) : b.external_logistics_status === 'submitted' && b.vendors?.length > 0 ? (
                            <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-800 text-slate-300 border border-slate-700">
                              🚚 {b.vendors.length} Vendor Logistik Terdaftar
                            </span>
                          ) : b.external_logistics_status === 'rejected' ? (
                            <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-500/15 text-red-300 border border-red-500/30">
                              🚚 Izin Logistik Vendor Ditolak (H-3)
                            </span>
                          ) : null}

                          {b.inventories && b.inventories.length > 0 && (
                            <span className="inline-block mt-1 ml-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                              📦 {b.inventories.length} Item Inventaris
                            </span>
                          )}

                          {b.status === 'draft' && (
                            <div className="mt-1">
                              {draftRemainingMins > 0 ? (
                                <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-500/15 text-blue-300 border border-blue-500/30">
                                  ⏳ Kunci aktif (~{draftRemainingMins} menit tersisa)
                                </span>
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-medium bg-orange-500/15 text-orange-300 border border-orange-500/30">
                                  ⌛ Kunci kedaluwarsa — klik Lanjutkan
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Dokumen */}
                      <td className="p-4">
                        <div className="flex flex-col gap-1.5 text-xs">
                          {b.document_url ? (
                            <button
                              type="button"
                              onClick={() => setDocPreviewState({ booking: b, tab: 'proposal' })}
                              className="text-left text-blue-400 hover:text-blue-300 underline underline-offset-2 w-fit cursor-pointer"
                            >
                              📄 Surat Permohonan
                            </button>
                          ) : (
                            <span className="text-slate-500">Belum ada dokumen</span>
                          )}
                          {b.recommendation_letter_url && (
                            <button
                              type="button"
                              onClick={() => setDocPreviewState({ booking: b, tab: 'recommendation' })}
                              className="text-left text-blue-400 hover:text-blue-300 underline underline-offset-2 w-fit cursor-pointer"
                            >
                              📄 Surat Rekomendasi
                            </button>
                          )}
                          {(b.document_url || b.recommendation_letter_url) && (
                            <button
                              type="button"
                              onClick={() =>
                                setDocPreviewState({
                                  booking: b,
                                  tab: b.document_url ? 'proposal' : 'recommendation',
                                })
                              }
                              className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-blue-300 font-medium transition-colors w-fit cursor-pointer"
                            >
                              <span>👁️</span>
                              <span>{b.recommendation_letter_url ? 'Review 2 Dokumen' : 'Review Dokumen'}</span>
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="p-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${statusMeta.badgeCls}`}
                        >
                          {statusMeta.label}
                        </span>
                      </td>

                      {/* Aksi */}
                      <td className="p-4">
                        <div className="flex flex-col gap-2 min-w-[175px]">
                          {b.status === 'approved' && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setPermitPreviewState({
                                    booking: b,
                                    completedBapScheduleId: completedBapSchedule?.id || null,
                                    tab: 'permit',
                                  })
                                }
                                className="bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 px-3 py-2 rounded-lg text-xs font-semibold transition-all w-full cursor-pointer"
                              >
                                👁️ Lihat Surat Izin
                              </button>
                              <button
                                type="button"
                                disabled={downloadingDocKey === `permit-${b.id}`}
                                onClick={() =>
                                  downloadAuthenticatedBlob(
                                    `/api/bookings/${b.id}/pdf`,
                                    `Surat_Izin_${b.booking_code}.pdf`,
                                    'Terjadi kesalahan saat mengunduh Surat Izin PDF.',
                                    `permit-${b.id}`
                                  )
                                }
                                className="bg-green-500/15 hover:bg-green-600 text-green-400 hover:text-white border border-green-500/30 px-3 py-2 rounded-lg text-xs font-semibold transition-all w-full disabled:opacity-50 cursor-pointer"
                              >
                                {downloadingDocKey === `permit-${b.id}` ? '⏳ Mengunduh...' : '📥 Unduh Surat Izin'}
                              </button>
                              {b.external_logistics_status === 'pending' && (
                                <span className="text-[11px] text-amber-300/90 leading-snug">
                                  ⓘ Unduh ulang Surat Izin setelah melengkapi data vendor.
                                </span>
                              )}
                              {completedBapSchedule && (
                                <button
                                  type="button"
                                  disabled={downloadingDocKey === `bap-${completedBapSchedule.id}`}
                                  onClick={() =>
                                    downloadAuthenticatedBlob(
                                      `/api/bap/${completedBapSchedule.id}/download`,
                                      `BAP_${b.booking_code}.pdf`,
                                      'Terjadi kesalahan saat mengunduh BAP.',
                                      `bap-${completedBapSchedule.id}`
                                    )
                                  }
                                  className="bg-blue-500/15 hover:bg-blue-600 text-blue-400 hover:text-white border border-blue-500/30 px-3 py-2 rounded-lg text-xs font-semibold transition-all w-full disabled:opacity-50 cursor-pointer"
                                >
                                  {downloadingDocKey === `bap-${completedBapSchedule.id}`
                                    ? '⏳ Mengunduh...'
                                    : '✅ Unduh BAP Serah Terima'}
                                </button>
                              )}
                            </>
                          )}

                          {needsVendorCompletion && (
                            <button
                              type="button"
                              disabled={!canEditVendors}
                              title={!canEditVendors ? b.vendor_edit_block_reason || 'Pengisian vendor terkunci' : undefined}
                              onClick={() => openVendorModal(b)}
                              className={`px-3 py-2 rounded-lg text-xs font-bold transition-all w-full border ${
                                canEditVendors
                                  ? 'bg-amber-500/20 hover:bg-amber-500 text-amber-200 hover:text-slate-950 border-amber-500/40 cursor-pointer'
                                  : 'bg-slate-900/50 text-slate-500 border-slate-800 cursor-not-allowed'
                              }`}
                            >
                              {canEditVendors ? '🚚 Lengkapi Data Vendor' : '🔒 Vendor Terkunci (H-3)'}
                            </button>
                          )}

                          {b.external_logistics_status === 'submitted' &&
                            b.vendors?.length > 0 &&
                            ['pending', 'pending_reschedule', 'approved'].includes(b.status) && (
                              <button
                                type="button"
                                disabled={!canEditVendors}
                                title={!canEditVendors ? b.vendor_edit_block_reason || 'Manifes vendor terkunci' : undefined}
                                onClick={() => openVendorModal(b)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all w-full border ${
                                  canEditVendors
                                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-600 cursor-pointer'
                                    : 'bg-slate-900/50 text-slate-500 border-slate-800 cursor-not-allowed'
                                }`}
                              >
                                {canEditVendors ? `Kelola Vendor (${b.vendors.length})` : `🔒 Vendor Terkunci (${b.vendors.length})`}
                              </button>
                            )}

                          {b.status === 'approved' && inProgressBapSchedule && (
                            <Link
                              href={`/bap/sign/${inProgressBapSchedule.bap_token}`}
                              className="text-center bg-amber-500 hover:bg-amber-400 text-slate-950 px-3 py-2 rounded-lg text-xs font-bold transition-all w-full shadow-lg shadow-amber-500/20"
                            >
                              ✍️ Tanda Tangani BAP
                            </Link>
                          )}

                          {b.status === 'draft' && (
                            <button
                              type="button"
                              disabled={!canCreateBooking}
                              title={!canCreateBooking ? 'Akun harus terverifikasi KYC untuk melanjutkan pengajuan' : undefined}
                              onClick={() => router.push(`/booking?draft_id=${b.id}`)}
                              className="bg-blue-600 hover:bg-blue-500 text-white px-3 py-2 rounded-lg text-xs font-bold transition-all w-full disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                            >
                              Lanjutkan Pengajuan →
                            </button>
                          )}

                          {(b.status === 'pending' || b.status === 'pending_reschedule') && (
                            <Link
                              href={`/track/${b.booking_code}`}
                              className="text-center bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-3 py-2 rounded-lg text-xs font-medium transition-all w-full"
                            >
                              Pantau Progres
                            </Link>
                          )}

                          {b.status === 'rejected' && (
                            <button
                              type="button"
                              onClick={() =>
                                setNotesModal({
                                  title: 'Catatan Penolakan Kasubdit',
                                  notes: b.admin_notes || 'Ditolak oleh sistem.',
                                  tone: 'red',
                                })
                              }
                              className="bg-red-500/10 hover:bg-red-600 text-red-400 hover:text-white border border-red-500/30 px-3 py-2 rounded-lg text-xs font-medium transition-all w-full cursor-pointer"
                            >
                              Baca Catatan Penolakan
                            </button>
                          )}

                          {b.status === 'revoked' && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setNotesModal({
                                    title: 'Alasan Pencabutan Izin (Force Majeure)',
                                    notes: b.admin_notes || 'Jadwal dicabut karena prioritas agenda institusi.',
                                    tone: 'orange',
                                  })
                                }
                                className="bg-slate-800 hover:bg-slate-700 text-orange-300 border border-orange-500/30 px-3 py-1.5 rounded-lg text-xs font-medium transition-all w-full cursor-pointer"
                              >
                                Baca Alasan Pencabutan
                              </button>
                              <button
                                type="button"
                                disabled={!canCreateBooking}
                                title={!canCreateBooking ? 'Akun harus terverifikasi KYC untuk memilih jadwal pengganti' : undefined}
                                onClick={() => router.push(`/booking?reschedule_id=${b.id}`)}
                                className="bg-orange-500 hover:bg-orange-600 text-white px-3 py-2 rounded-lg text-xs font-bold transition-all w-full disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                              >
                                Pilih Jadwal Pengganti
                              </button>
                            </>
                          )}

                          {['rejected', 'canceled', 'revoked'].includes(b.status) && (
                            <button
                              type="button"
                              disabled={!canCreateBooking}
                              title={!canCreateBooking ? 'Akun harus terverifikasi KYC untuk mengajukan ulang' : undefined}
                              onClick={() => router.push(`/booking?clone_id=${b.id}`)}
                              className="bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 px-3 py-1.5 rounded-lg text-xs font-medium transition-all w-full disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                            >
                              ↻ Ajukan Ulang (Salin Data)
                            </button>
                          )}

                          {b.can_cancel && (
                            <button
                              type="button"
                              onClick={() => setCancelBookingModal({ booking: b, reason: '' })}
                              className="bg-amber-500/10 hover:bg-amber-600 text-amber-300 hover:text-white border border-amber-500/30 px-3 py-1.5 rounded-lg text-xs font-medium transition-all w-full cursor-pointer"
                            >
                              Batalkan Pengajuan
                            </button>
                          )}

                          {['draft', 'rejected', 'canceled', 'revoked'].includes(b.status) && (
                            <button
                              type="button"
                              disabled={!b.can_delete}
                              title={
                                b.can_delete
                                  ? 'Hapus pengajuan ini dari Ruang Kerja Saya'
                                  : b.delete_block_reason || 'Tidak dapat dihapus'
                              }
                              onClick={() => setDeleteBookingTarget(b)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all w-full ${
                                b.can_delete
                                  ? 'bg-red-500/10 hover:bg-red-600 text-red-400 hover:text-white border-red-500/30 cursor-pointer'
                                  : 'bg-slate-900/50 text-slate-500 border-slate-800 cursor-not-allowed'
                              }`}
                            >
                              {b.can_delete ? '🗑️ Hapus' : '🔒 Terkunci (Ada BAP/Inspeksi)'}
                            </button>
                          )}

                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailBooking(b)}
                              className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer"
                            >
                              Detail
                            </button>
                            <button
                              type="button"
                              onClick={() => openUserWaHelpModal(b)}
                              className="flex-1 bg-slate-800/80 hover:bg-green-600/20 text-slate-300 hover:text-green-300 border border-slate-700 hover:border-green-500/40 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer"
                            >
                              💬 Admin
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {/* Pagination Bar */}
        {filteredBookings.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-800 bg-slate-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-400">
            <div>
              Menampilkan <strong className="text-slate-200">{paginatedBookings.length}</strong> dari{' '}
              <strong className="text-slate-200">{filteredBookings.length}</strong> pengajuan
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(e.target.value as '10' | '25' | 'all');
                  setCurrentPage(1);
                }}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white"
              >
                <option value="10">10 / halaman</option>
                <option value="25">25 / halaman</option>
                <option value="all">Semua</option>
              </select>
              {pageSize !== 'all' && totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    ‹ Sebelumnya
                  </button>
                  <span className="px-2 text-slate-300">
                    Hal {Math.min(currentPage, totalPages)} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    Berikutnya ›
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal Catatan Penolakan / Pencabutan */}
      {notesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="glass-card max-w-md w-full rounded-2xl p-6 relative border border-slate-700">
            <h3 className={`text-xl font-bold mb-4 ${notesModal.tone === 'orange' ? 'text-orange-400' : 'text-red-400'}`}>
              {notesModal.title}
            </h3>
            <div className="bg-slate-900/70 border border-slate-700 p-4 rounded-xl text-slate-200 text-sm mb-6 leading-relaxed">
              {notesModal.notes}
            </div>
            <button
              type="button"
              onClick={() => setNotesModal(null)}
              className="w-full bg-slate-800 hover:bg-slate-700 text-white font-medium py-2.5 rounded-xl transition-colors"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* Modal Lengkapi / Kelola Data Vendor Eksternal */}
      {vendorModalBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-6 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-white">Manifes Vendor Logistik Eksternal</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {vendorModalBooking.event_name} ({vendorModalBooking.booking_code}) — Batas pengisian maksimal H-3 acara.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVendorModalBooking(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveVendors} className="p-6 overflow-y-auto space-y-4">
              {vendorRows.map((vendor, index) => (
                <div key={index} className="bg-slate-950/60 border border-slate-700 rounded-xl p-4 relative">
                  {vendorRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setVendorRows(vendorRows.filter((_, i) => i !== index))}
                      className="absolute top-2.5 right-3 text-xs text-red-400 hover:text-red-300 cursor-pointer"
                    >
                      Hapus
                    </button>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Kategori Vendor *</label>
                      <select
                        required
                        value={vendor.category}
                        onChange={(e) => {
                          const next = [...vendorRows];
                          next[index].category = e.target.value;
                          setVendorRows(next);
                        }}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm"
                      >
                        <option value="">Pilih Kategori</option>
                        {VENDOR_CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Nama Perusahaan / Vendor *</label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={vendor.name}
                        onChange={(e) => {
                          const next = [...vendorRows];
                          next[index].name = e.target.value;
                          setVendorRows(next);
                        }}
                        placeholder="PT. Suka Maju"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Nama PIC *</label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={vendor.pic_name}
                        onChange={(e) => {
                          const next = [...vendorRows];
                          next[index].pic_name = e.target.value;
                          setVendorRows(next);
                        }}
                        placeholder="Budi"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">No. HP / WA PIC (8–15 digit) *</label>
                      <input
                        type="tel"
                        required
                        maxLength={20}
                        value={vendor.pic_phone}
                        onChange={(e) => {
                          const next = [...vendorRows];
                          next[index].pic_phone = e.target.value;
                          setVendorRows(next);
                        }}
                        placeholder="0812..."
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm"
                      />
                    </div>
                  </div>
                </div>
              ))}

              <button
                type="button"
                disabled={vendorRows.length >= 30}
                onClick={() =>
                  setVendorRows([...vendorRows, { category: '', name: '', pic_name: '', pic_phone: '' }])
                }
                className="w-full border border-dashed border-slate-600 hover:border-blue-500 text-slate-300 hover:text-blue-300 py-2.5 rounded-xl text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
              >
                + Tambah Baris Vendor
              </button>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setVendorModalBooking(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm text-slate-300 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingVendors}
                  className="px-5 py-2 rounded-xl premium-gradient text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {savingVendors ? 'Menyimpan...' : 'Simpan Data Vendor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dual Document Review Modal */}
      <BookingDocReviewModal
        booking={docPreviewState?.booking || null}
        initialTab={docPreviewState?.tab || 'proposal'}
        onClose={() => setDocPreviewState(null)}
        footerHint="Klik tab di atas untuk berpindah antara Surat Permohonan dan Surat Rekomendasi."
        onDownloadError={(msg) => showToast(msg, 'error')}
      />

      {/* Issued Permit & BAP Preview Modal */}
      <PermitPreviewModal
        booking={permitPreviewState?.booking || null}
        completedBapScheduleId={permitPreviewState?.completedBapScheduleId || null}
        initialTab={permitPreviewState?.tab || 'permit'}
        onClose={() => setPermitPreviewState(null)}
        onDownloadError={(msg) => showToast(msg, 'error')}
      />

      {/* User Help / Tanya Admin Modal */}
      {userWaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="glass-card max-w-xl w-full rounded-2xl overflow-hidden flex flex-col border border-green-500/30 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex justify-between items-start gap-3">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <span>💬</span> Pesan Bantuan ke Admin / Pengelola
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {userWaModal.booking.event_name} ·{' '}
                  <span className="font-mono text-blue-400">{userWaModal.booking.booking_code}</span> · Status:{' '}
                  <span className="font-semibold text-slate-200">
                    {getBookingStatusMeta(userWaModal.booking.status).label}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUserWaModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-3">
              {!adminWaPhone && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                  ⓘ Nomor WhatsApp layanan admin belum diatur di Portal IT Admin. Anda tetap dapat menyalin template pesan di bawah ini untuk dikirim ke petugas layanan Baruga Unhas.
                </div>
              )}
              <div className="flex justify-between items-center">
                <label className="text-xs font-semibold text-slate-300">
                  Template Otomatis Sesuai Status (Dapat Diedit)
                </label>
                <button
                  type="button"
                  onClick={() => openUserWaHelpModal(userWaModal.booking)}
                  className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  Reset Template
                </button>
              </div>
              <textarea
                rows={8}
                value={userWaModal.message}
                onChange={(e) =>
                  setUserWaModal((prev) => (prev ? { ...prev, message: e.target.value } : null))
                }
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3.5 text-sm text-slate-100 leading-relaxed focus:ring-2 focus:ring-green-500 outline-none"
              />
            </div>

            <div className="p-5 border-t border-slate-700/50 bg-slate-900/70 flex flex-wrap justify-between items-center gap-2">
              <button
                type="button"
                onClick={() => void copyTextSafe(userWaModal.message, 'Teks pesan berhasil disalin!')}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
              >
                📋 Salin Pesan
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setUserWaModal(null)}
                  className="px-4 py-2 rounded-xl text-sm text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Tutup
                </button>
                {adminWaPhone && (
                  <a
                    href={buildWaUrl(adminWaPhone, userWaModal.message)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bg-green-600 hover:bg-green-500 px-5 py-2 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-1.5"
                  >
                    💬 Kirim via WhatsApp ↗
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {kycModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <form
            onSubmit={handleSubmitKycResubmit}
            className="glass-card max-w-md w-full rounded-2xl p-6 border border-slate-700 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-white">Unggah Ulang Dokumen Identitas</h3>
                <p className="text-xs text-slate-400 mt-0.5">{roleConfig.label}</p>
              </div>
              <button
                type="button"
                onClick={() => setKycModalOpen(false)}
                className="text-slate-400 hover:text-white px-2 py-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {roleConfig.deptLabel}
              </label>
              <input
                type="text"
                maxLength={160}
                placeholder={roleConfig.deptPlaceholder}
                value={kycDepartment}
                onChange={(e) => setKycDepartment(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {roleConfig.docLabel}
              </label>
              <div className="relative border-2 border-dashed border-slate-700 rounded-xl p-4 text-center hover:bg-slate-800/30 transition-colors">
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  required
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  onChange={handleSelectKycFile}
                />
                <span className="text-xs font-medium text-slate-200 block truncate">
                  {kycFile
                    ? `${kycFile.name} (${(kycFile.size / 1024).toFixed(1)} KB)`
                    : 'Klik atau seret berkas pengganti'}
                </span>
                <span className="text-[11px] text-slate-500 mt-1 block">{roleConfig.docHint}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setKycModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submittingKyc || !kycFile}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 cursor-pointer"
              >
                {submittingKyc ? 'Mengunggah...' : 'Kirim Ulang Dokumen'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Pending / Approved Booking Modal */}
      {cancelBookingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmCancelBooking}
            className="glass-card max-w-md w-full rounded-2xl p-6 border border-amber-500/30 space-y-4"
          >
            <div>
              <h3 className="text-lg font-bold text-amber-300">Batalkan Pengajuan</h3>
              <p className="text-xs text-slate-300 mt-1">
                {cancelBookingModal.booking.event_name} ·{' '}
                <span className="font-mono text-blue-300">{cancelBookingModal.booking.booking_code}</span>
              </p>
              <p className="text-xs text-slate-400 mt-1.5">
                Tindakan ini akan melepaskan kunci jadwal fasilitas di kalender dan memberi tahu Kasubdit
                {cancelBookingModal.booking.status === 'approved' ? ' serta Pengelola Lapangan' : ''}.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Alasan Pembatalan (Opsional)
              </label>
              <textarea
                rows={3}
                value={cancelBookingModal.reason}
                onChange={(e) =>
                  setCancelBookingModal((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                }
                placeholder="Contoh: Perubahan agenda panitia / pengajuan jadwal baru..."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-sm text-white"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelBookingModal(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                Kembali
              </button>
              <button
                type="submit"
                disabled={cancelingBooking}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50 cursor-pointer"
              >
                {cancelingBooking ? 'Membatalkan...' : 'Ya, Batalkan Pengajuan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Booking Confirmation Modal */}
      {deleteBookingTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-card max-w-md w-full rounded-2xl p-6 border border-red-500/40 space-y-4">
            <div>
              <h3 className="text-lg font-bold text-red-400">Hapus Pengajuan dari Daftar?</h3>
              <p className="text-xs text-slate-300 mt-1">
                {deleteBookingTarget.event_name} ·{' '}
                <span className="font-mono text-blue-300">{deleteBookingTarget.booking_code}</span>
              </p>
              <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                Status pengajuan:{' '}
                <strong className="text-slate-200">{getBookingStatusMeta(deleteBookingTarget.status).label}</strong>.
                Data dan lampiran pengajuan ini akan dihapus permanen dari Ruang Kerja Anda.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteBookingTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingBooking}
                onClick={handleConfirmDeleteBooking}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-500 text-white disabled:opacity-50 cursor-pointer"
              >
                {deletingBooking ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detail Lengkap Pengajuan & Timeline Modal */}
      {detailBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm">
          <div className="glass-card max-w-3xl w-full max-h-[90vh] rounded-2xl overflow-hidden flex flex-col border border-slate-700 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30">
                    {detailBooking.booking_code}
                  </span>
                  <span
                    className={`text-xs px-2.5 py-0.5 rounded-full font-semibold ${
                      getBookingStatusMeta(detailBooking.status).badgeCls
                    }`}
                  >
                    {getBookingStatusMeta(detailBooking.status).label}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-white mt-2">{detailBooking.event_name}</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Nomor Surat: <span className="font-mono text-slate-200">{detailBooking.nomor_surat || 'Belum diterbitkan'}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailBooking(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {detailBooking.event_description && (
                <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                  <div className="font-semibold text-slate-400 uppercase tracking-wider mb-1">Deskripsi Kegiatan</div>
                  <p className="text-slate-200 whitespace-pre-wrap">{detailBooking.event_description}</p>
                </div>
              )}

              {detailBooking.admin_notes && (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200">
                  <div className="font-semibold text-amber-300 uppercase tracking-wider mb-1">Catatan Admin / Kasubdit</div>
                  <p className="whitespace-pre-wrap">{detailBooking.admin_notes}</p>
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="font-semibold text-slate-400 uppercase tracking-wider mb-2">
                  Jadwal &amp; Status BAP ({detailBooking.schedules?.length || 0} slot)
                </div>
                {detailBooking.schedules?.length > 0 ? (
                  <div className="space-y-1.5">
                    {detailBooking.schedules.map((s: any) => (
                      <div key={s.id} className="flex flex-wrap justify-between gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                        <div>
                          <span className="font-semibold text-white">{s.venue?.name || '-'}</span>{' '}
                          <span className="text-slate-400">({getUsageTypeLabel(s.usage_type)})</span>
                        </div>
                        <div className="text-slate-300">
                          {formatWitaDate(s.start_time)} ({formatWitaTime(s.start_time)}–{formatWitaTime(s.end_time)} WITA) · BAP:{' '}
                          <span className="text-cyan-300 font-medium">{getBapStatusLabel(s.bap_status)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500">Belum ada jadwal tertaut.</p>
                )}
              </div>

              {detailBooking.inventories?.length > 0 && (
                <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                  <div className="font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    Alokasi Inventaris Ekstra dari Pengelola
                  </div>
                  <ul className="space-y-1 text-slate-200">
                    {detailBooking.inventories.map((inv: any) => (
                      <li key={inv.id} className="flex justify-between">
                        <span>{inv.inventory?.item_name || '-'}</span>
                        <span className="font-mono text-blue-300">
                          {inv.quantity_borrowed} {inv.inventory?.unit || 'unit'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detailBooking.vendors?.length > 0 && (
                <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                  <div className="font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    Vendor Logistik Eksternal ({detailBooking.vendors.length})
                  </div>
                  <div className="space-y-1.5">
                    {detailBooking.vendors.map((v: any) => (
                      <div key={v.id} className="flex flex-wrap justify-between gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                        <span className="text-slate-200">
                          <strong>{v.vendor_name}</strong> ({VENDOR_CATEGORY_LABELS[v.vendor_category] || v.vendor_category.replace(/_/g, ' ')}) — PIC: {v.pic_name}
                        </span>
                        <span className="text-emerald-300 font-medium">
                          {getVendorFieldStatusLabel(v.check_in_status)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="font-semibold text-slate-400 uppercase tracking-wider mb-2">
                  Riwayat Aktivitas ({detailBooking.activityLogs?.length || 0})
                </div>
                {detailBooking.activityLogs?.length > 0 ? (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {detailBooking.activityLogs.map((log: any) => (
                      <div key={log.id} className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                        <div className="flex justify-between gap-2">
                          <span className="font-semibold text-blue-300">{getActivityActionLabel(log.action_type)}</span>
                          <span className="text-slate-500">
                            {formatWitaDate(log.timestamp)} {formatWitaTime(log.timestamp)} WITA
                          </span>
                        </div>
                        <p className="text-slate-300 mt-0.5">{log.details || '-'}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500">Belum ada riwayat aktivitas.</p>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-slate-700/50 bg-slate-900/70 flex flex-wrap justify-between items-center gap-2">
              <div className="flex flex-wrap gap-2">
                {detailBooking.can_delete && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailBooking;
                      setDetailBooking(null);
                      setDeleteBookingTarget(target);
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white border border-red-500/30 cursor-pointer"
                  >
                    🗑️ Hapus Pengajuan
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailBooking(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      <div
        className={`fixed bottom-6 right-6 z-50 transform transition-all duration-300 ease-out ${
          toast.show ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-10 opacity-0 scale-95 pointer-events-none'
        }`}
      >
        <div
          className={`flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg border backdrop-blur-md ${
            toast.type === 'success'
              ? 'bg-green-500/20 text-green-300 border-green-500/30'
              : 'bg-red-500/20 text-red-300 border-red-500/30'
          }`}
        >
          <div className="mt-0.5">
            {toast.type === 'success' ? (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            ) : (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            )}
          </div>
          <div>
            <h4 className="text-sm font-bold">{toast.type === 'success' ? 'Berhasil' : 'Gagal'}</h4>
            <p className="text-slate-300 text-sm">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast((prev) => ({ ...prev, show: false }))}
            className="ml-2 text-slate-400 hover:text-white transition-colors"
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
