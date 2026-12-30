'use client';
import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useRouter } from 'next/navigation';
import BookingDocReviewModal from '@/components/BookingDocReviewModal';
import KycDocPreviewModal, { KycUserItem } from '@/components/KycDocPreviewModal';
import {
  buildKasubditWaMessage,
  buildWaUrl,
  normalizeWaPhone,
  PENDING_WA_TOPICS,
  WaBookingContext,
  WaPendingTopic,
} from '../../utils/whatsappHelper';
import { apiUrl } from '@/utils/api';
import {
  buildLoginRedirectUrl,
  getDefaultDashboardForRole,
  getQueryParam,
  setQueryParams,
} from '@/utils/urlState';
import { emitRealtimeSync, subscribeRealtimeSync } from '@/utils/realtimeSync';
import QuickBlockPanel from './QuickBlockPanel';
import { APPLICANT_ROLES, getApplicantRoleConfig } from '../../utils/applicantRoles';

interface BookingSummaryCounts {
  all: number;
  pending: number;
  reschedule: number;
  approved: number;
  rejected: number;
  revoked: number;
  canceled: number;
  draft: number;
  upcoming_approved: number;
  completed_bap: number;
  quick_blocks: number;
}

const EMPTY_SUMMARY: BookingSummaryCounts = {
  all: 0,
  pending: 0,
  reschedule: 0,
  approved: 0,
  rejected: 0,
  revoked: 0,
  canceled: 0,
  draft: 0,
  upcoming_approved: 0,
  completed_bap: 0,
  quick_blocks: 0,
};

function getQuickBlockCategoryLabel(desc?: string | null): string {
  if (!desc) return 'Agenda Institusi';
  if (/\[KATEGORI:MAINTENANCE\]/i.test(desc)) return 'Pemeliharaan / Renovasi';
  if (/\[KATEGORI:SECURITY\]/i.test(desc)) return 'Sterilisasi / Keamanan';
  if (/\[KATEGORI:HOLIDAY\]/i.test(desc)) return 'Libur / Tutup Operasional';
  return 'Agenda Resmi / VVIP';
}

function getRoleDisplayLabel(role?: string): string {
  switch (role) {
    case 'kasubdit':
      return 'Kasubdit (Internal)';
    case 'pengelola':
      return 'Pengelola';
    case 'it_admin':
      return 'IT Admin';
    case 'auditor':
      return 'Auditor';
    case 'mahasiswa':
      return 'Mahasiswa';
    case 'fakultas':
      return 'Fakultas / Unit';
    case 'internal_institusi':
      return 'Internal Institusi';
    case 'umum_komersial':
      return 'Eksternal / EO';
    default:
      return 'Pemohon';
  }
}

function formatBookingStatusLabel(status?: string): string {
  switch (status) {
    case 'pending':
      return 'Menunggu';
    case 'pending_reschedule':
      return 'Menunggu (Reschedule)';
    case 'approved':
      return 'Disetujui';
    case 'rejected':
      return 'Ditolak';
    case 'revoked':
      return 'Dicabut';
    case 'canceled':
      return 'Dibatalkan';
    case 'draft':
      return 'Draft';
    default:
      return status || '-';
  }
}

function formatUsageTypeLabel(usageType?: string): string {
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

function formatScheduleSlotStatusLabel(slotStatus?: string): string {
  switch (slotStatus) {
    case 'confirmed':
      return 'Terkonfirmasi';
    case 'locked':
      return 'Terkunci (Menunggu)';
    case 'locked_temporary':
      return 'Kunci Sementara';
    case 'released':
      return 'Dilepas';
    default:
      return slotStatus || '-';
  }
}

function formatCleanlinessLabel(cleanliness?: string): string {
  switch (cleanliness) {
    case 'good':
      return 'Baik / Bersih';
    case 'dirty':
      return 'Kotor';
    case 'damaged':
      return 'Ada Kerusakan';
    default:
      return cleanliness || '-';
  }
}

function formatKycStatusLabel(status?: string): string {
  switch (status) {
    case 'VERIFIED':
      return 'Terverifikasi';
    case 'PENDING':
      return 'Menunggu Verifikasi';
    case 'REJECTED':
      return 'Ditolak';
    case 'NONE':
      return 'Belum Ada';
    default:
      return status || '-';
  }
}

function getKycBadgeClass(status?: string): string {
  switch (status) {
    case 'VERIFIED':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'PENDING':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'REJECTED':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    default:
      return 'bg-slate-800 text-slate-300 border-slate-700';
  }
}

function formatReputationLabel(flag?: string): string {
  switch (flag) {
    case 'clear':
      return 'Baik';
    case 'warning':
      return 'Peringatan';
    case 'blacklisted':
      return 'Daftar Hitam';
    default:
      return flag || 'Baik';
  }
}

function getReputationBadgeClass(flag?: string): string {
  switch (flag) {
    case 'warning':
      return 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30';
    case 'blacklisted':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    default:
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
}

function formatBapStatusLabel(bapStatus?: string, bookingStatus?: string): string {
  if (bapStatus === 'COMPLETED') return 'Final / Selesai';
  if (bapStatus === 'IN_PROGRESS') return 'Menunggu TTD Panitia';
  if (bookingStatus && bookingStatus !== 'approved') return 'Tidak Berlaku';
  if (bapStatus === 'LOCKED') return 'Belum Dibuka';
  if (bapStatus === 'NONE') return 'Tidak Ada';
  return bapStatus || '-';
}

function getBapBadgeClass(bapStatus?: string, bookingStatus?: string): string {
  if (bapStatus === 'COMPLETED') return 'text-emerald-300';
  if (bapStatus === 'IN_PROGRESS') return 'text-amber-300';
  if (bookingStatus && bookingStatus !== 'approved') return 'text-slate-500';
  return 'text-cyan-300';
}

function formatActivityActionLabel(actionType?: string): string {
  switch (actionType) {
    case 'CREATED':
      return 'Pengajuan Dibuat';
    case 'APPROVED':
      return 'Disetujui Kasubdit';
    case 'REJECTED':
      return 'Ditolak Kasubdit';
    case 'REVOKED':
      return 'Dicabut (Force Majeure)';
    case 'CANCELED_BY_USER':
      return 'Dibatalkan Pemohon';
    case 'UPDATED_BY_KASUBDIT':
      return 'Diperbarui Kasubdit';
    case 'RESCHEDULED':
      return 'Ajukan Jadwal Pengganti';
    default:
      return actionType || '-';
  }
}

function formatActivityActor(actor?: { name?: string | null; role?: string | null } | null): string {
  const name = actor?.name?.trim() || '-';
  if (!actor?.role) return name;
  const roleLabel = getRoleDisplayLabel(actor.role);
  if (name.toLowerCase() === actor.role.toLowerCase() || name.toLowerCase() === roleLabel.toLowerCase()) {
    return roleLabel;
  }
  return `${name} (${roleLabel})`;
}

function getTodayWitaDateStr(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear());
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function formatDetailSlotTime(slot: any, booking: any): string {
  const datePart = formatWitaDate(slot.start_time, 'short');
  if (slot.usage_type === 'main_event_fullday') {
    const actualStart = booking?.actual_event_start || '08:00';
    const actualEnd = booking?.actual_event_end || '17:00';
    if (actualStart === '00:01' && actualEnd === '23:59') {
      return `${datePart} · Blokir Penuh Seharian`;
    }
    return `${datePart} · Blokir Penuh (Acara ${actualStart}–${actualEnd})`;
  }
  return `${datePart} (${formatWitaTime(slot.start_time)}–${formatWitaTime(slot.end_time)})`;
}

function getDocModalFooterHint(booking: any): string {
  if (!booking) return '';
  if (booking.conflicting_bookings?.length > 0 && (booking.status === 'pending' || booking.status === 'pending_reschedule')) {
    return `Perhatian: Terdeteksi ${booking.conflicting_bookings.length} jadwal lain yang bersinggungan pada tanggal/fasilitas yang sama.`;
  }
  switch (booking.status) {
    case 'pending':
    case 'pending_reschedule':
      return 'Setelah meninjau dokumen, Anda dapat melanjutkan ke konfirmasi persetujuan.';
    case 'approved':
      return 'Pengajuan ini telah disetujui. Anda dapat meninjau arsip berkas permohonan di atas.';
    case 'rejected':
      return 'Pengajuan ini berstatus Ditolak (arsip dokumen hanya-baca).';
    case 'revoked':
      return 'Pengajuan ini telah Dicabut (Force Majeure). Berkas ditampilkan untuk keperluan arsip & audit.';
    case 'canceled':
      return 'Pengajuan ini telah Dibatalkan oleh pemohon (arsip dokumen hanya-baca).';
    case 'draft':
      return 'Pengajuan ini masih berstatus Draft dan belum dikirimkan oleh pemohon.';
    default:
      return 'Tinjauan dokumen pengajuan.';
  }
}

function getBookingVenueNames(booking: any): string[] {
  const names = (booking?.schedules || [])
    .map((s: any) => s?.venue?.name)
    .filter((name: unknown): name is string => typeof name === 'string' && name.trim().length > 0);
  return Array.from(new Set(names));
}

function getCleanEventDescription(desc?: string | null): string {
  if (!desc) return '';
  const stripped = desc.replace(/^\[KATEGORI:(VIP_EVENT|MAINTENANCE|SECURITY|HOLIDAY)\]\s*/i, '').trim();
  return stripped;
}

function formatWitaDate(value: string | Date, monthStyle: 'short' | 'long' = 'long'): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: monthStyle,
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  });
}

function formatWitaTime(value: string | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Makassar',
  });
}

export default function AdminDashboard() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();
  const isKasubdit = Boolean(isAuthenticated && user?.role === 'kasubdit');

  useEffect(() => {
    if (!isAuthenticated) {
      router.replace(buildLoginRedirectUrl('/staff/login'));
      return;
    }
    if (user?.role !== 'kasubdit') {
      router.replace(getDefaultDashboardForRole(user?.role));
    }
  }, [isAuthenticated, user, router]);

  const [bookings, setBookings] = useState<any[]>([]);
  const [bookingsError, setBookingsError] = useState('');
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [summary, setSummary] = useState<BookingSummaryCounts>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [reviewBooking, setReviewBooking] = useState<any | null>(null);
  const [confirmApproveBooking, setConfirmApproveBooking] = useState<any | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [submittingReject, setSubmittingReject] = useState(false);
  const [submittingRevoke, setSubmittingRevoke] = useState(false);
  const [quickBlockEditTargetId, setQuickBlockEditTargetId] = useState<string | null>(null);
  const [quickBlockRefreshKey, setQuickBlockRefreshKey] = useState(0);
  const [toast, setToast] = useState<{ show: boolean; message: string; type: 'success' | 'error' }>({
    show: false,
    message: '',
    type: 'success',
  });

  // Modals & Filter States
  const [selectedBookingForVendor, setSelectedBookingForVendor] = useState<any | null>(null);
  const [rejectModalData, setRejectModalData] = useState<{ id: string; notes: string } | null>(null);
  const [revokeModalData, setRevokeModalData] = useState<{ id: string } | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [adminNotesModal, setAdminNotesModal] = useState<{
    bookingCode: string;
    eventName: string;
    status: string;
    notes: string;
  } | null>(null);
  const [waModalState, setWaModalState] = useState<{
    booking: any;
    context: WaBookingContext;
    phone: string;
    topic: WaPendingTopic;
    message: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [venueFilter, setVenueFilter] = useState('all');
  const [conditionFilter, setConditionFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'newest' | 'event_asc' | 'event_desc' | 'reschedule_first'>('newest');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageLimit, setPageLimit] = useState<'25' | '50' | 'all'>('25');
  const [paginationMeta, setPaginationMeta] = useState({ page: 1, limit: 25, total: 0, totalPages: 1 });
  const [venuesList, setVenuesList] = useState<Array<{ id: string; name: string }>>([]);
  const [detailBooking, setDetailBooking] = useState<any | null>(null);
  const [editBookingModal, setEditBookingModal] = useState<{
    id: string;
    booking_code: string;
    status: string;
    event_name: string;
    event_description: string;
    actual_event_start: string;
    actual_event_end: string;
    nomor_surat: string;
    admin_notes: string;
  } | null>(null);
  const [savingBookingEdit, setSavingBookingEdit] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [deleteBookingModal, setDeleteBookingModal] = useState<{
    booking: any;
    reason: string;
    recycleLetterNumber: boolean;
  } | null>(null);
  const [deletingBooking, setDeletingBooking] = useState(false);
  const [letterRegistry, setLetterRegistry] = useState<{
    year: number;
    kode_klasifikasi: string;
    current_counter_sequence: number;
    next_new_nomor_surat: string;
    next_effective_nomor_surat: string;
    next_effective_source: 'reusable' | 'new';
    reusable_options: Array<{
      id: string;
      sequence: number;
      nomor_surat: string;
      last_event_name: string | null;
      last_booking_code: string | null;
      released_reason: string | null;
      released_at: string | null;
    }>;
    summary: { total: number; active: number; reusable: number; void: number };
    entries: Array<{
      id: string;
      year: number;
      sequence: number;
      nomor_surat: string;
      status: 'ACTIVE' | 'REUSABLE' | 'VOID';
      booking_id: string | null;
      active_booking: { id: string; booking_code: string; event_name: string; status: string } | null;
      last_event_name: string | null;
      last_booking_code: string | null;
      released_reason: string | null;
      released_at: string | null;
    }>;
  } | null>(null);
  const [loadingLetterRegistry, setLoadingLetterRegistry] = useState(false);
  const [letterRegisterModalOpen, setLetterRegisterModalOpen] = useState(false);
  const [updatingPoolId, setUpdatingPoolId] = useState<string | null>(null);
  const [approveLetterChoice, setApproveLetterChoice] = useState<{
    mode: 'reusable' | 'new';
    poolId: string;
  }>({ mode: 'reusable', poolId: '' });

  const [activeTab, setActiveTab] = useState(() => {
    const q = getQueryParam('status');
    return q && ['all', 'pending', 'approved', 'rejected', 'revoked', 'canceled', 'draft'].includes(q)
      ? q
      : 'all';
  });
  const [revokeDropdownOpen, setRevokeDropdownOpen] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'bookings' | 'kyc' | 'quickblock'>(() => {
    const q = getQueryParam('view');
    return q === 'kyc' || q === 'quickblock' ? q : 'bookings';
  });

  const [kycStatusFilter, setKycStatusFilter] = useState<'PENDING' | 'VERIFIED' | 'REJECTED' | 'ALL'>(() => {
    const q = (getQueryParam('kyc_status') || '').toUpperCase();
    return q === 'VERIFIED' || q === 'REJECTED' || q === 'ALL' ? q : 'PENDING';
  });

  const handleViewModeChange = (nextView: 'bookings' | 'kyc' | 'quickblock') => {
    setViewMode(nextView);
    setQueryParams({
      view: nextView,
      status: nextView === 'bookings' ? activeTab : null,
      kyc_status: nextView === 'kyc' && kycStatusFilter !== 'PENDING' ? kycStatusFilter : null,
    });
  };

  const handleStatusTabChange = (nextStatus: string) => {
    setActiveTab(nextStatus);
    setCurrentPage(1);
    setQueryParams({ view: viewMode, status: nextStatus, kyc_status: null });
  };

  const handleKycStatusFilterChange = (nextStatus: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'ALL') => {
    setKycStatusFilter(nextStatus);
    setQueryParams({
      view: 'kyc',
      status: null,
      kyc_status: nextStatus === 'PENDING' ? null : nextStatus,
    });
  };

  useEffect(() => {
    const syncFromUrl = (rawSearch: string) => {
      const queryPart = rawSearch.includes('?') ? rawSearch.split('?')[1] : rawSearch;
      const params = new URLSearchParams(queryPart);
      const v = params.get('view');
      const s = params.get('status');
      const ks = (params.get('kyc_status') || '').toUpperCase();
      if (v === 'kyc' || v === 'quickblock' || v === 'bookings') {
        setViewMode(v);
      } else {
        setViewMode('bookings');
      }
      if (s && ['all', 'pending', 'approved', 'rejected', 'revoked', 'canceled', 'draft'].includes(s)) {
        setActiveTab(s);
      } else if (!v || v === 'bookings') {
        setActiveTab('all');
      }
      if (ks === 'VERIFIED' || ks === 'REJECTED' || ks === 'ALL' || ks === 'PENDING') {
        setKycStatusFilter(ks);
      } else if (v === 'kyc') {
        setKycStatusFilter('PENDING');
      }
    };
    const syncFromNav = (e: Event) => {
      const detailUrl = (e as CustomEvent<string>).detail || window.location.search;
      syncFromUrl(detailUrl);
    };
    const handlePopState = () => syncFromUrl(window.location.search);
    window.addEventListener('notifNavigate', syncFromNav);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('notifNavigate', syncFromNav);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const [pendingKycUsers, setPendingKycUsers] = useState<KycUserItem[]>([]);
  const [kycSummary, setKycSummary] = useState<{ pending: number; verified: number; rejected: number }>({
    pending: 0,
    verified: 0,
    rejected: 0,
  });
  const [kycError, setKycError] = useState('');
  const [kycRoleFilter, setKycRoleFilter] = useState<'ALL' | 'mahasiswa' | 'fakultas' | 'internal_institusi' | 'umum_komersial'>('ALL');
  const [kycSearch, setKycSearch] = useState('');
  const [loadingKyc, setLoadingKyc] = useState(false);
  const [kycPreviewUser, setKycPreviewUser] = useState<KycUserItem | null>(null);
  const [kycRejectModal, setKycRejectModal] = useState<{ user: KycUserItem; reason: string } | null>(null);
  const [kycProcessingId, setKycProcessingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => {
      setToast((prev) => ({ ...prev, show: false }));
    }, 3500);
  };

  const handleDownloadPDF = async (bookingId: string, bookingCode?: string) => {
    setDownloadingId(bookingId);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${bookingId}/pdf`), {
        credentials: 'include',
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Surat_Izin_${bookingCode || bookingId}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        showToast('Dokumen berhasil diunduh.', 'success');
      } else {
        showToast('Gagal memuat dokumen legalitas. Silakan coba beberapa saat lagi.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat mengunduh PDF.', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadBAP = async (scheduleId: string, bookingCode: string) => {
    setDownloadingId(`bap-${scheduleId}`);
    try {
      const res = await fetch(apiUrl(`/api/bap/${scheduleId}/download`), {
        credentials: 'include',
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `BAP_${bookingCode}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        showToast('BAP berhasil diunduh.', 'success');
      } else {
        showToast('Gagal memuat BAP. Pastikan BAP telah diselesaikan.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat mengunduh BAP.', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const fetchKycUsers = useCallback(async () => {
    if (!isKasubdit) return;
    setLoadingKyc(true);
    try {
      const res = await fetch(apiUrl(`/api/users/kyc/pending?status=${kycStatusFilter}`), {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Gagal memuat daftar verifikasi akun dari server.');
      }
      const items = data.data || [];
      setPendingKycUsers(items);
      setKycError('');
      if (data.summary) {
        setKycSummary({
          pending: data.summary.pending ?? 0,
          verified: data.summary.verified ?? 0,
          rejected: data.summary.rejected ?? 0,
        });
      } else if (kycStatusFilter === 'PENDING') {
        setKycSummary((prev) => ({ ...prev, pending: items.length }));
      }
    } catch (err: unknown) {
      console.error(err);
      const msg = err instanceof Error ? err.message : '';
      setKycError(msg || 'Terjadi kesalahan jaringan saat memuat antrean KYC.');
    } finally {
      setLoadingKyc(false);
    }
  }, [isKasubdit, kycStatusFilter]);

  // Single guarded effect: loads KYC counts on mount & whenever KYC status filter or viewMode switches to KYC
  useEffect(() => {
    if (!isKasubdit) return;
    void fetchKycUsers();
  }, [isKasubdit, viewMode, fetchKycUsers]);

  const handleVerifyKyc = async (id: string, status: 'VERIFIED' | 'REJECTED', reason?: string) => {
    setKycProcessingId(id);
    try {
      const res = await fetch(apiUrl(`/api/users/kyc/${id}/verify`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, ...(reason ? { reason } : {}) }),
        credentials: 'include',
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(`Akun pemohon berhasil ${status === 'VERIFIED' ? 'diverifikasi' : 'ditolak'}.`);
        setKycPreviewUser(null);
        setKycRejectModal(null);
        fetchKycUsers();
        emitRealtimeSync('all');
      } else {
        showToast(json.error || 'Gagal memverifikasi akun.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    } finally {
      setKycProcessingId(null);
    }
  };

  // Debounce Effect
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (!isKasubdit) return;
    fetch(apiUrl('/api/venues'), { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { data: [] }))
      .then((json) => {
        if (Array.isArray(json.data)) setVenuesList(json.data);
      })
      .catch(() => {});
  }, [isKasubdit]);

  const fetchLetterRegistry = useCallback(async () => {
    if (!isKasubdit) return;
    setLoadingLetterRegistry(true);
    try {
      const res = await fetch(apiUrl('/api/letter-numbers'), {
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json) setLetterRegistry(json);
      }
    } catch {
      // silent fallback
    } finally {
      setLoadingLetterRegistry(false);
    }
  }, [isKasubdit]);

  const fetchBookings = useCallback(
    async (silent = false) => {
      if (!isKasubdit) return;
      if (!silent) setLoading(true);
      const query = new URLSearchParams();
      if (debouncedSearch) query.append('search', debouncedSearch);
      if (activeTab !== 'all') query.append('status', activeTab);
      if (categoryFilter !== 'all') query.append('category', categoryFilter);
      if (venueFilter !== 'all') query.append('venue_id', venueFilter);
      if (conditionFilter !== 'all') query.append('condition', conditionFilter);
      if (sortBy !== 'newest') query.append('sort', sortBy);
      if (dateFrom) query.append('date_from', dateFrom);
      if (dateTo) query.append('date_to', dateTo);
      query.append('page', String(currentPage));
      query.append('limit', pageLimit);

      try {
        const res = await fetch(apiUrl(`/api/bookings?${query.toString()}`), {
          credentials: 'include',
          cache: 'no-store',
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Gagal memuat daftar pengajuan dari server.');
        }
        setBookings(data.data || []);
        setBookingsError('');
        if (data.summary) {
          setSummary({ ...EMPTY_SUMMARY, ...data.summary });
        }
        if (data.pagination) {
          setPaginationMeta(data.pagination);
        }
      } catch (err: unknown) {
        console.error(err);
        if (!silent) {
          const msg = err instanceof Error ? err.message : '';
          setBookingsError(msg || 'Terjadi kesalahan jaringan saat memuat daftar pengajuan.');
        }
      } finally {
        setLoading(false);
      }
    },
    [
      isKasubdit,
      debouncedSearch,
      activeTab,
      categoryFilter,
      venueFilter,
      conditionFilter,
      sortBy,
      dateFrom,
      dateTo,
      currentPage,
      pageLimit,
    ]
  );

  const handleResetFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setCategoryFilter('all');
    setVenueFilter('all');
    setConditionFilter('all');
    setSortBy('newest');
    setDateFrom('');
    setDateTo('');
    setCurrentPage(1);
    handleStatusTabChange('all');
  };

  const handleExportBookingsCsv = async () => {
    if (exportingCsv) return;
    if (paginationMeta.total === 0 && bookings.length === 0) {
      showToast('Tidak ada data pada filter saat ini untuk diekspor.', 'error');
      return;
    }

    setExportingCsv(true);
    try {
      let rowsToExport = bookings;
      if (paginationMeta.total > bookings.length) {
        const query = new URLSearchParams();
        if (debouncedSearch) query.append('search', debouncedSearch);
        if (activeTab !== 'all') query.append('status', activeTab);
        if (categoryFilter !== 'all') query.append('category', categoryFilter);
        if (venueFilter !== 'all') query.append('venue_id', venueFilter);
        if (conditionFilter !== 'all') query.append('condition', conditionFilter);
        if (sortBy !== 'newest') query.append('sort', sortBy);
        if (dateFrom) query.append('date_from', dateFrom);
        if (dateTo) query.append('date_to', dateTo);
        query.append('limit', 'all');

        const res = await fetch(apiUrl(`/api/bookings?${query.toString()}`), {
          credentials: 'include',
          cache: 'no-store',
        });
        const json = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(json.data)) {
          rowsToExport = json.data;
        }
      }

      if (rowsToExport.length === 0) {
        showToast('Tidak ada data pada filter saat ini untuk diekspor.', 'error');
        return;
      }

      const escapeCsv = (val: unknown) => {
        const str = String(val ?? '').replace(/\r?\n/g, ' ');
        return `"${str.replace(/"/g, '""')}"`;
      };
      const headers = [
        'ID Tiket',
        'Nomor Surat',
        'Nama Kegiatan',
        'Kategori',
        'Pemohon',
        'Unit / Organisasi',
        'Email',
        'WhatsApp',
        'Fasilitas',
        'Tanggal Mulai',
        'Tanggal Selesai',
        'Status',
        'Status BAP',
        'Catatan Admin',
      ];
      const rows = rowsToExport.map((b) => {
        const venueList = getBookingVenueNames(b).join('; ') || '-';
        const catLabel = b.is_quick_block
          ? `Blokir Institusi (${getQuickBlockCategoryLabel(b.event_description)})`
          : getRoleDisplayLabel(b.user?.role);
        return [
          b.booking_code,
          b.nomor_surat || '-',
          b.event_name,
          catLabel,
          b.user?.name || '-',
          b.user?.department_or_faculty || '-',
          b.user?.email || '-',
          b.whatsapp_number || '-',
          venueList,
          b.event_start_date ? formatWitaDate(b.event_start_date, 'short') : '-',
          b.event_end_date ? formatWitaDate(b.event_end_date, 'short') : '-',
          formatBookingStatusLabel(b.status),
          formatBapStatusLabel(b.bap_overall_status, b.status),
          b.admin_notes || '-',
        ]
          .map(escapeCsv)
          .join(',');
      });
      const csvContent = '\uFEFF' + [headers.map(escapeCsv).join(','), ...rows].join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Rekap-Jadwal-Baruga-${activeTab}-${getTodayWitaDateStr()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showToast(`Berhasil mengekspor ${rowsToExport.length} baris ke CSV.`);
    } catch {
      showToast('Terjadi kesalahan saat mengekspor data ke CSV.', 'error');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleSaveBookingEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editBookingModal) return;
    if (
      editBookingModal.actual_event_start &&
      editBookingModal.actual_event_end &&
      editBookingModal.actual_event_end <= editBookingModal.actual_event_start
    ) {
      showToast('Waktu selesai acara harus lebih besar dari waktu mulai acara.', 'error');
      return;
    }
    setSavingBookingEdit(true);
    try {
      const payload: Record<string, string> = {
        event_name: editBookingModal.event_name,
        event_description: editBookingModal.event_description,
        actual_event_start: editBookingModal.actual_event_start,
        actual_event_end: editBookingModal.actual_event_end,
        admin_notes: editBookingModal.admin_notes,
      };
      if (editBookingModal.status === 'approved') {
        payload.nomor_surat = editBookingModal.nomor_surat;
      }

      const res = await fetch(apiUrl(`/api/bookings/${editBookingModal.id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(json.message || 'Detail pengajuan berhasil diperbarui.');
        setEditBookingModal(null);
        void fetchBookings();
        void fetchLetterRegistry();
        emitRealtimeSync('schedules');
      } else {
        showToast(json.error || 'Gagal memperbarui detail pengajuan.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menyimpan perubahan.', 'error');
    } finally {
      setSavingBookingEdit(false);
    }
  };

  const handleDeleteBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteBookingModal) return;
    setDeletingBooking(true);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${deleteBookingModal.booking.id}`), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          reason: deleteBookingModal.reason.trim(),
          recycle_letter_number: deleteBookingModal.recycleLetterNumber,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(json.message || 'Arsip pengajuan berhasil dihapus.');
        setDeleteBookingModal(null);
        if (detailBooking?.id === deleteBookingModal.booking.id) {
          setDetailBooking(null);
        }
        fetchBookings();
        fetchLetterRegistry();
        emitRealtimeSync('schedules');
      } else {
        showToast(json.error || 'Gagal menghapus pengajuan.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menghapus pengajuan.', 'error');
    } finally {
      setDeletingBooking(false);
    }
  };

  useEffect(() => {
    if (!isKasubdit) return;
    fetchBookings();
  }, [isKasubdit, fetchBookings]);

  useEffect(() => {
    if (!isKasubdit) return;
    fetchLetterRegistry();
  }, [isKasubdit, fetchLetterRegistry]);

  useEffect(() => {
    if (confirmApproveBooking) {
      const firstReusable = letterRegistry?.reusable_options?.[0];
      if (firstReusable) {
        setApproveLetterChoice({ mode: 'reusable', poolId: firstReusable.id });
      } else {
        setApproveLetterChoice({ mode: 'new', poolId: '' });
      }
    }
  }, [confirmApproveBooking, letterRegistry]);

  useEffect(() => {
    if (!isKasubdit) return;

    const triggerRefresh = () => {
      fetchBookings(true);
      fetchKycUsers();
      fetchLetterRegistry();
    };

    const unsubscribe = subscribeRealtimeSync((topic) => {
      if (topic === 'all' || topic === 'schedules' || topic === 'venues') {
        triggerRefresh();
      }
    });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerRefresh();
      }
    };
    const handleFocus = () => triggerRefresh();

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [isKasubdit, fetchBookings, fetchKycUsers, fetchLetterRegistry]);

  // Global Escape key handler for modals & outside-click close for revoke dropdown
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setRevokeDropdownOpen(null);
      if (letterRegisterModalOpen) setLetterRegisterModalOpen(false);
      else if (deleteBookingModal && !deletingBooking) setDeleteBookingModal(null);
      else if (editBookingModal && !savingBookingEdit) setEditBookingModal(null);
      else if (detailBooking) setDetailBooking(null);
      else if (waModalState) setWaModalState(null);
      else if (kycRejectModal && !kycProcessingId) setKycRejectModal(null);
      else if (kycPreviewUser && !kycProcessingId) setKycPreviewUser(null);
      else if (adminNotesModal) setAdminNotesModal(null);
      else if (confirmApproveBooking && !approvingId) setConfirmApproveBooking(null);
      else if (revokeModalData && !submittingRevoke) {
        setRevokeModalData(null);
        setRevokeReason('');
      } else if (rejectModalData && !submittingReject) setRejectModalData(null);
      else if (selectedBookingForVendor) setSelectedBookingForVendor(null);
      else if (reviewBooking) setReviewBooking(null);
    };
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (revokeDropdownOpen && target && !target.closest('[data-revoke-dropdown]')) {
        setRevokeDropdownOpen(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [
    revokeDropdownOpen,
    letterRegisterModalOpen,
    deleteBookingModal,
    deletingBooking,
    editBookingModal,
    savingBookingEdit,
    detailBooking,
    waModalState,
    kycRejectModal,
    kycPreviewUser,
    kycProcessingId,
    adminNotesModal,
    confirmApproveBooking,
    approvingId,
    revokeModalData,
    submittingRevoke,
    rejectModalData,
    submittingReject,
    selectedBookingForVendor,
    reviewBooking,
  ]);

  const handleManualRefreshAll = async () => {
    setRefreshingAll(true);
    setQuickBlockRefreshKey((k) => k + 1);
    await Promise.all([fetchBookings(true), fetchKycUsers(), fetchLetterRegistry()]);
    setRefreshingAll(false);
    showToast('Data dashboard diperbarui.');
  };

  const handleTogglePoolStatus = async (poolId: string, nextStatus: 'REUSABLE' | 'VOID') => {
    if (updatingPoolId) return;
    setUpdatingPoolId(poolId);
    try {
      const res = await fetch(apiUrl(`/api/letter-numbers/${poolId}/status`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(json.message || 'Status nomor surat diperbarui.');
        fetchLetterRegistry();
      } else {
        showToast(json.error || 'Gagal memperbarui status nomor surat.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat memperbarui Register Nomor Surat.', 'error');
    } finally {
      setUpdatingPoolId(null);
    }
  };

  const handleApprove = async (
    id: string,
    options?: { reusePoolId?: string; preferNew?: boolean }
  ) => {
    if (approvingId) return;
    setApprovingId(id);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${id}/approve`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          kasubdit_id: user?.id,
          reuse_pool_id: options?.reusePoolId || undefined,
          prefer_new_letter_number: options?.preferNew === true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(
          json.message || 'Booking berhasil disetujui, nomor surat dan jadwal telah diperbarui!'
        );
        fetchBookings();
        fetchLetterRegistry();
        emitRealtimeSync('schedules');
        setReviewBooking(null);
        setConfirmApproveBooking(null);
      } else {
        showToast(json.error || 'Gagal menyetujui pengajuan.', 'error');
      }
    } catch (e) {
      console.error(e);
      showToast('Terjadi kesalahan saat memproses persetujuan.', 'error');
    } finally {
      setApprovingId(null);
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModalData || submittingReject) return;

    setSubmittingReject(true);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${rejectModalData.id}/reject`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          kasubdit_id: user?.id,
          admin_notes: rejectModalData.notes.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));

      if (res.ok) {
        showToast('Pengajuan berhasil ditolak.', 'success');
        fetchBookings();
        emitRealtimeSync('schedules');
        setRejectModalData(null);
      } else {
        showToast(json.error || 'Gagal menolak pengajuan.', 'error');
      }
    } catch (e) {
      console.error(e);
      showToast('Terjadi kesalahan saat menolak pengajuan.', 'error');
    } finally {
      setSubmittingReject(false);
    }
  };

  const handleRevoke = async (id: string) => {
    if (submittingRevoke) return;
    setSubmittingRevoke(true);
    try {
      const res = await fetch(apiUrl(`/api/bookings/${id}/revoke`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({ kasubdit_id: user?.id, reason: revokeReason.trim() }),
      });

      if (res.ok) {
        showToast('Jadwal berhasil dicabut paksa (Force Majeure).', 'success');
        fetchBookings();
        emitRealtimeSync('schedules');
        setRevokeDropdownOpen(null);
        setRevokeModalData(null);
        setRevokeReason('');
      } else {
        const errData = await res.json().catch(() => ({}));
        showToast(errData.error || 'Gagal mencabut persetujuan.', 'error');
      }
    } catch (e) {
      console.error(e);
      showToast('Terjadi kesalahan saat mencabut persetujuan.', 'error');
    } finally {
      setSubmittingRevoke(false);
    }
  };

  const openWaModal = (booking: any, eventDateText?: string) => {
    const normalizedPhone = normalizeWaPhone(booking.whatsapp_number);
    if (!normalizedPhone) {
      showToast('Nomor WhatsApp panitia tidak valid atau tidak tersedia.', 'error');
      return;
    }

    const context: WaBookingContext = {
      status: booking.status,
      eventName: booking.event_name,
      bookingCode: booking.booking_code,
      nomorSurat: booking.nomor_surat,
      requesterName: booking.user?.name,
      venueNames: getBookingVenueNames(booking),
      eventDateText: eventDateText || (booking.event_start_date ? formatWitaDate(booking.event_start_date, 'long') : '-'),
      adminNotes: booking.admin_notes,
    };

    const initialTopic: WaPendingTopic = 'DEFAULT_VERIFICATION';
    setWaModalState({
      booking,
      context,
      phone: normalizedPhone,
      topic: initialTopic,
      message: buildKasubditWaMessage(context, initialTopic),
    });
  };

  if (!isKasubdit) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="glass-card rounded-2xl p-8 text-center border border-slate-700/60 max-w-sm w-full">
          <div className="w-9 h-9 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-300">Memverifikasi akses Kasubdit...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3 mb-1.5">
            <h1 className="text-3xl font-bold">Dashboard Kasubdit</h1>
            <button
              type="button"
              onClick={() => void handleManualRefreshAll()}
              disabled={refreshingAll}
              title="Segarkan seluruh data dashboard"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <svg
                className={`w-3.5 h-3.5 ${refreshingAll ? 'animate-spin text-blue-400' : 'text-slate-300'}`}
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
          <p className="text-slate-400">Pusat verifikasi dan persetujuan jadwal fasilitas.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              setConditionFilter('all');
              setViewMode('bookings');
              handleStatusTabChange('pending');
            }}
            className="glass-card px-4 py-2 rounded-xl border border-slate-700 hover:border-yellow-500/40 text-center min-w-[105px] transition-colors cursor-pointer"
          >
            <span className="block text-2xl font-bold text-yellow-400">{summary.pending}</span>
            <span className="text-xs text-slate-400">Menunggu</span>
            {summary.reschedule > 0 && (
              <span className="block text-[10px] text-pink-400 font-semibold mt-0.5">
                {summary.reschedule} Jadwal Pengganti
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setConditionFilter('all');
              setViewMode('bookings');
              handleStatusTabChange('approved');
            }}
            className="glass-card px-4 py-2 rounded-xl border border-slate-700 hover:border-green-500/40 text-center min-w-[105px] transition-colors cursor-pointer"
          >
            <span className="block text-2xl font-bold text-green-400">{summary.approved}</span>
            <span className="text-xs text-slate-400">Disetujui</span>
            {summary.upcoming_approved > 0 && (
              <span className="block text-[10px] text-emerald-300 font-medium mt-0.5">
                {summary.upcoming_approved} Mendatang
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('bookings');
              setConditionFilter('bap_completed');
              handleStatusTabChange('approved');
            }}
            className="glass-card px-4 py-2 rounded-xl border border-slate-700 hover:border-cyan-500/40 text-center min-w-[105px] transition-colors cursor-pointer"
            title="Filter acara yang BAP serah-terimanya sudah final"
          >
            <span className="block text-2xl font-bold text-cyan-400">{summary.completed_bap}</span>
            <span className="text-xs text-slate-400">BAP Final</span>
          </button>
          {kycSummary.pending > 0 && (
            <button
              type="button"
              onClick={() => handleViewModeChange('kyc')}
              className="glass-card px-4 py-2 rounded-xl border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-center min-w-[105px] transition-colors cursor-pointer"
              title="Klik untuk meninjau antrean KYC"
            >
              <span className="block text-2xl font-bold text-red-400">{kycSummary.pending}</span>
              <span className="text-xs text-red-300">KYC Pending</span>
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap gap-3 mb-6">
        <button
          type="button"
          onClick={() => handleViewModeChange('bookings')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${viewMode === 'bookings' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
        >
          Persetujuan Jadwal
          {summary.pending > 0 && (
            <span className="ml-2 bg-yellow-400/20 text-yellow-300 text-xs px-2 py-0.5 rounded-full border border-yellow-400/30">
              {summary.pending}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => handleViewModeChange('kyc')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${viewMode === 'kyc' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
        >
          Verifikasi Akun &amp; KYC
          {kycSummary.pending > 0 && (
            <span className="ml-2 bg-red-500 text-white text-xs px-2 py-0.5 rounded-full">
              {kycSummary.pending}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => handleViewModeChange('quickblock')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${viewMode === 'quickblock' ? 'bg-red-600 text-white shadow-lg shadow-red-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
        >
          Kunci Tanggal Institusi
        </button>
      </div>

      {viewMode === 'kyc' ? (
        <div className="space-y-4">
          {/* KYC Filters (Status, Kategori Pemohon & Pencarian) */}
          <div className="glass-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {[
                { key: 'PENDING' as const, label: 'Menunggu', count: kycSummary.pending },
                { key: 'VERIFIED' as const, label: 'Terverifikasi', count: kycSummary.verified },
                { key: 'REJECTED' as const, label: 'Ditolak', count: kycSummary.rejected },
                { key: 'ALL' as const, label: 'Semua', count: kycSummary.pending + kycSummary.verified + kycSummary.rejected },
              ].map((st) => (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => handleKycStatusFilterChange(st.key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors flex items-center gap-1.5 cursor-pointer ${
                    kycStatusFilter === st.key
                      ? 'bg-blue-600 text-white border-blue-500'
                      : 'bg-slate-900/60 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  <span>{st.label}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-950/50">
                    {st.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={kycRoleFilter}
                onChange={(e) => setKycRoleFilter(e.target.value as any)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
              >
                <option value="ALL">Semua Kategori Pemohon</option>
                {APPLICANT_ROLES.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
              <div className="relative w-full sm:w-64">
                <svg className="w-3.5 h-3.5 absolute left-3 top-2 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text"
                  placeholder="Cari nama, unit/organisasi, email..."
                  value={kycSearch}
                  onChange={(e) => setKycSearch(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-8 pr-7 py-1.5 text-xs text-white focus:ring-2 focus:ring-blue-500 outline-none placeholder:text-slate-500"
                />
                {kycSearch && (
                  <button
                    type="button"
                    onClick={() => setKycSearch('')}
                    aria-label="Hapus pencarian KYC"
                    className="absolute right-2 top-1.5 text-slate-400 hover:text-white text-xs px-1 cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>
              {(kycRoleFilter !== 'ALL' || kycSearch.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setKycRoleFilter('ALL');
                    setKycSearch('');
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  Reset Filter
                </button>
              )}
            </div>
          </div>

          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-800/50 border-b border-slate-700">
                    <th className="p-4 font-semibold text-slate-300">Penanggung Jawab &amp; Asal Unit</th>
                    <th className="p-4 font-semibold text-slate-300">Email &amp; Status</th>
                    <th className="p-4 font-semibold text-slate-300">Dokumen Identitas</th>
                    <th className="p-4 font-semibold text-slate-300">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {loadingKyc ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-400 text-sm">
                        Memuat antrean verifikasi akun pemohon...
                      </td>
                    </tr>
                  ) : kycError ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-sm space-y-3">
                        <p className="text-red-300 font-semibold">Gagal Memuat Daftar Verifikasi Akun</p>
                        <p className="text-xs text-slate-400">{kycError}</p>
                        <button
                          type="button"
                          onClick={() => void fetchKycUsers()}
                          className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                        >
                          Coba Muat Ulang
                        </button>
                      </td>
                    </tr>
                  ) : (() => {
                    const filteredKyc = pendingKycUsers.filter((u) => {
                      const matchRole = kycRoleFilter === 'ALL' || u.role === kycRoleFilter;
                      const q = kycSearch.trim().toLowerCase();
                      const matchSearch =
                        !q ||
                        [u.name, u.email, u.department_or_faculty].some(
                          (f) => typeof f === 'string' && f.toLowerCase().includes(q)
                        );
                      return matchRole && matchSearch;
                    });

                    if (filteredKyc.length === 0) {
                      const hasLocalFilter = kycRoleFilter !== 'ALL' || kycSearch.trim() !== '';
                      const isPendingQueueClear =
                        kycStatusFilter === 'PENDING' &&
                        kycSummary.pending === 0 &&
                        !hasLocalFilter &&
                        kycSummary.verified + kycSummary.rejected > 0;

                      return (
                        <tr>
                          <td colSpan={4} className="p-10 text-center text-slate-400 text-sm space-y-3">
                            {isPendingQueueClear ? (
                              <>
                                <p className="text-emerald-300 font-semibold">
                                  ✓ Semua antrean verifikasi akun telah selesai (0 menunggu).
                                </p>
                                <p className="text-xs text-slate-400">
                                  Anda dapat meninjau akun pemohon yang sudah diverifikasi atau ditolak melalui tombol di bawah ini.
                                </p>
                                <div className="flex flex-wrap justify-center gap-2 pt-1">
                                  {kycSummary.verified > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleKycStatusFilterChange('VERIFIED')}
                                      className="px-4 py-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 text-xs font-semibold transition-colors cursor-pointer"
                                    >
                                      Lihat {kycSummary.verified} Akun Terverifikasi →
                                    </button>
                                  )}
                                  {kycSummary.rejected > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleKycStatusFilterChange('REJECTED')}
                                      className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                                    >
                                      Lihat {kycSummary.rejected} Akun Ditolak
                                    </button>
                                  )}
                                </div>
                              </>
                            ) : (
                              <>
                                <p className="text-slate-400">
                                  Tidak ada akun pemohon yang sesuai dengan filter saat ini.
                                </p>
                                {hasLocalFilter && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setKycRoleFilter('ALL');
                                      setKycSearch('');
                                    }}
                                    className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-colors cursor-pointer"
                                  >
                                    Reset Filter KYC
                                  </button>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    }

                    return filteredKyc.map((u) => {
                      const roleCfg = getApplicantRoleConfig(u.role);
                      const statusPill = getKycBadgeClass(u.kyc_status);

                      return (
                        <tr key={u.id} className="hover:bg-slate-800/30 transition-colors">
                          <td className="p-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-semibold text-white">{u.name}</p>
                              <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30">
                                {roleCfg.shortLabel}
                              </span>
                              {u.is_active === false && (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-600">
                                  Nonaktif
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-400 mt-1">
                              <span className="text-slate-500">{roleCfg.deptShortLabel}:</span>{' '}
                              {u.department_or_faculty || '-'}
                            </p>
                          </td>
                          <td className="p-4 text-slate-300 text-sm">
                            <p>{u.email}</p>
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${statusPill}`}>
                                {formatKycStatusLabel(u.kyc_status)}
                              </span>
                              {u.created_at && (
                                <span className="text-xs text-slate-500">
                                  Daftar: {formatWitaDate(u.created_at, 'short')}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-4">
                            {u.identity_doc_url ? (
                              <button
                                type="button"
                                onClick={() => setKycPreviewUser(u)}
                                className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-blue-400 hover:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 px-3 py-1.5 rounded-lg border border-blue-500/25 transition-colors cursor-pointer"
                              >
                                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                </svg>
                                <span>
                                  Tinjau {roleCfg.docShortLabel} ({u.identity_doc_type === 'pdf' ? 'PDF' : 'Gambar'})
                                </span>
                              </button>
                            ) : (
                              <span className="text-slate-500 text-sm">Tidak ada dokumen</span>
                            )}
                          </td>
                          <td className="p-4">
                            <div className="flex flex-wrap gap-2">
                              {u.kyc_status !== 'VERIFIED' && (
                                <button
                                  type="button"
                                  disabled={kycProcessingId === u.id}
                                  onClick={() => handleVerifyKyc(u.id, 'VERIFIED')}
                                  className="bg-green-600 hover:bg-green-500 text-white px-3 py-1.5 rounded-lg text-sm font-medium transition-all disabled:opacity-50 cursor-pointer"
                                >
                                  {kycProcessingId === u.id ? 'Memproses...' : 'Verifikasi'}
                                </button>
                              )}
                              {u.kyc_status !== 'REJECTED' && (
                                <button
                                  type="button"
                                  disabled={kycProcessingId === u.id}
                                  onClick={() => setKycRejectModal({ user: u, reason: '' })}
                                  className="bg-red-500/10 hover:bg-red-500 hover:text-white text-red-400 border border-red-500/20 px-3 py-1.5 rounded-lg text-sm font-medium transition-all disabled:opacity-50 cursor-pointer"
                                >
                                  {u.kyc_status === 'VERIFIED' ? 'Cabut / Tolak' : 'Tolak'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : viewMode === 'quickblock' ? (
        <QuickBlockPanel
          onChanged={() => {
            fetchBookings();
            fetchLetterRegistry();
          }}
          showToast={showToast}
          initialEditBlockId={quickBlockEditTargetId}
          onConsumedEditTarget={() => setQuickBlockEditTargetId(null)}
          refreshTrigger={quickBlockRefreshKey}
        />
      ) : (
      <>
      {summary.reschedule > 0 && activeTab !== 'approved' && activeTab !== 'rejected' && activeTab !== 'revoked' && (
        <div className="mb-4 px-4 py-3 rounded-xl bg-pink-500/10 border border-pink-500/30 flex flex-wrap items-center justify-between gap-2 text-sm text-pink-200">
          <span>
            🔄 Terdapat <strong>{summary.reschedule} pengajuan jadwal pengganti (reschedule)</strong> yang memerlukan verifikasi prioritas.
          </span>
          {activeTab !== 'pending' && (
            <button
              type="button"
              onClick={() => handleStatusTabChange('pending')}
              className="text-xs font-semibold px-3 py-1 rounded-lg bg-pink-500/20 hover:bg-pink-500/30 border border-pink-500/40 text-pink-100 transition-colors cursor-pointer"
            >
              Filter Menunggu →
            </button>
          )}
        </div>
      )}

      {letterRegistry && letterRegistry.reusable_options.length > 0 && (
        <div className="mb-4 px-4 py-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-indigo-200">
          <span>
            ♻️ Terdapat <strong>{letterRegistry.reusable_options.length} nomor surat dari arsip terhapus</strong> yang siap pakai ulang:{' '}
            <span className="font-mono text-indigo-100">
              {letterRegistry.reusable_options.map((r) => r.nomor_surat).join(', ')}
            </span>{' '}
            (otomatis diprioritaskan saat menyetujui pengajuan baru).
          </span>
          <button
            type="button"
            onClick={() => {
              fetchLetterRegistry();
              setLetterRegisterModalOpen(true);
            }}
            className="text-xs font-semibold px-3 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-100 transition-colors"
          >
            Kelola Register Nomor →
          </button>
        </div>
      )}

      {/* Status Tabs + Search & Action Bar (Clean 2-row responsive layout without cut-off scrollbars) */}
      <div className="space-y-3 mb-4">
        <div className="flex flex-wrap gap-1.5 bg-slate-900/50 p-1.5 rounded-xl border border-slate-700/50">
          {[
            { key: 'all', label: 'Semua', count: summary.all },
            { key: 'pending', label: 'Menunggu', count: summary.pending },
            { key: 'approved', label: 'Disetujui', count: summary.approved },
            { key: 'rejected', label: 'Ditolak', count: summary.rejected },
            { key: 'revoked', label: 'Dicabut', count: summary.revoked },
            { key: 'canceled', label: 'Dibatalkan', count: summary.canceled },
            { key: 'draft', label: 'Draft', count: summary.draft },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleStatusTabChange(tab.key)}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all whitespace-nowrap flex items-center gap-2 cursor-pointer ${activeTab === tab.key ? 'bg-blue-500/20 text-blue-400 shadow-sm border border-blue-500/30' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-transparent'}`}
            >
              <span>{tab.label}</span>
              <span className={`text-[11px] px-1.5 py-0.5 rounded-full ${activeTab === tab.key ? 'bg-blue-500/30 text-blue-200' : 'bg-slate-800 text-slate-400'}`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 max-w-md">
            <input
              type="text"
              placeholder="Cari acara, ID tiket, no. surat, atau nama pemohon..."
              className="w-full bg-slate-900/60 border border-slate-700 rounded-xl pl-9 pr-4 py-2 text-xs sm:text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all placeholder:text-slate-500"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <svg className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                fetchLetterRegistry();
                setLetterRegisterModalOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 whitespace-nowrap transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <span>📖 Register Nomor</span>
              {letterRegistry && letterRegistry.reusable_options.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/30 text-indigo-100">
                  {letterRegistry.reusable_options.length}
                </span>
              )}
            </button>
            <button
              type="button"
              disabled={exportingCsv}
              onClick={() => void handleExportBookingsCsv()}
              className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 whitespace-nowrap transition-colors disabled:opacity-50 cursor-pointer"
            >
              {exportingCsv ? '⏳ Mengekspor...' : '📥 Export CSV'}
            </button>
          </div>
        </div>
      </div>

      {/* Advanced Multi-Filter, Sorting & Date Range Toolbar */}
      <div className="glass-card rounded-2xl p-3.5 mb-5 border border-slate-800 flex flex-wrap items-end gap-2.5">
        <div className="min-w-[160px] flex-1">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Kategori Pemohon
          </label>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
          >
            <option value="all">Semua Kategori</option>
            {APPLICANT_ROLES.map((r) => (
              <option key={r.key} value={r.key}>{r.label}</option>
            ))}
            <option value="quick_block">🏛️ Blokir Institusi ({summary.quick_blocks})</option>
          </select>
        </div>

        <div className="min-w-[160px] flex-1">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Fasilitas / Gedung
          </label>
          <select
            value={venueFilter}
            onChange={(e) => {
              setVenueFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
          >
            <option value="all">Semua Fasilitas</option>
            {venuesList.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </div>

        <div className="min-w-[160px] flex-1">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Kondisi Khusus
          </label>
          <select
            value={conditionFilter}
            onChange={(e) => {
              setConditionFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
          >
            <option value="all">Semua Kondisi</option>
            <option value="conflict">⚠️ Terindikasi Bentrok</option>
            <option value="upcoming_7d">📅 Acara 7 Hari Ke Depan</option>
            <option value="vendor_pending">⏳ Vendor Eksternal Menyusul</option>
            <option value="bap_pending">📝 Disetujui · Belum BAP Final</option>
            <option value="bap_completed">✅ BAP Final Selesai</option>
            <option value="expired_pending">⌛ Menunggu Lewat Tanggal</option>
          </select>
        </div>

        <div className="min-w-[150px]">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Urutkan
          </label>
          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as any);
              setCurrentPage(1);
            }}
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
          >
            <option value="newest">Pengajuan Terbaru</option>
            <option value="event_asc">Hari H Terdekat</option>
            <option value="event_desc">Hari H Terjauh</option>
            <option value="reschedule_first">Prioritas Reschedule</option>
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Dari Tgl Acara
          </label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setCurrentPage(1);
            }}
            className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-white [color-scheme:dark]"
          />
        </div>

        <div>
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Sampai Tgl
          </label>
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(e) => {
              setDateTo(e.target.value);
              setCurrentPage(1);
            }}
            className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-white [color-scheme:dark]"
          />
        </div>

        {(searchQuery || categoryFilter !== 'all' || venueFilter !== 'all' || conditionFilter !== 'all' || sortBy !== 'newest' || dateFrom || dateTo || activeTab !== 'all') && (
          <button
            type="button"
            onClick={handleResetFilters}
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
          >
            Reset Filter
          </button>
        )}

        {dateFrom && dateTo && dateTo < dateFrom && (
          <div className="w-full mt-1 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
            ⚠️ Rentang tanggal tidak valid: <strong>Sampai Tgl</strong> lebih awal dari <strong>Dari Tgl Acara</strong>. Sesuaikan rentang tanggal agar hasil dapat ditampilkan.
          </div>
        )}
      </div>

      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-800/50 border-b border-slate-700">
                <th className="text-left p-4 font-semibold text-slate-300">Nomor Registrasi / Surat</th>
                <th className="text-left p-4 font-semibold text-slate-300">Kegiatan & Fasilitas</th>
                <th className="text-left p-4 font-semibold text-slate-300">Dokumen</th>
                <th className="text-left p-4 font-semibold text-slate-300">Detail Jadwal & Logistik</th>
                <th className="text-left p-4 font-semibold text-slate-300">Status</th>
                <th className="text-left p-4 font-semibold text-slate-300">Aksi Verifikasi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {loading ? (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-slate-400 text-sm">
                    Memuat daftar pengajuan jadwal...
                  </td>
                </tr>
              ) : bookingsError ? (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-sm space-y-3">
                    <p className="text-red-300 font-semibold">Gagal Memuat Data Pengajuan</p>
                    <p className="text-xs text-slate-400">{bookingsError}</p>
                    <button
                      type="button"
                      onClick={() => fetchBookings(false)}
                      className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Coba Muat Ulang
                    </button>
                  </td>
                </tr>
              ) : bookings.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-slate-500 text-sm">
                    <p>Tidak ada pengajuan yang sesuai dengan filter saat ini.</p>
                    {(searchQuery || categoryFilter !== 'all' || venueFilter !== 'all' || conditionFilter !== 'all' || dateFrom || dateTo || activeTab !== 'all') && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="mt-2.5 px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-colors cursor-pointer"
                      >
                        Reset Semua Filter
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                bookings.map((booking) => {
                  const mainSchedules =
                    booking.schedules?.filter(
                      (s: any) => s.usage_type === 'main_event_fullday' || s.usage_type === 'main_event_halfday'
                    ) || [];
                  mainSchedules.sort(
                    (a: any, b: any) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
                  );
                  const rehearsalSchedule = booking.schedules?.find(
                    (s: any) => s.usage_type === 'gladi_timeslot'
                  );
                  const venueNames = getBookingVenueNames(booking);
                  const cleanDescription = getCleanEventDescription(booking.event_description);
                  const organizationOrRole =
                    booking.user?.department_or_faculty || getRoleDisplayLabel(booking.user?.role);

                  let hariHText = '-';
                  if (mainSchedules.length > 0 || booking.event_start_date) {
                    const actualStart = booking.actual_event_start || '08:00';
                    const actualEnd = booking.actual_event_end || '17:00';
                    const startD =
                      mainSchedules.length > 0 ? mainSchedules[0].start_time : booking.event_start_date;
                    const endD =
                      mainSchedules.length > 0
                        ? mainSchedules[mainSchedules.length - 1].start_time
                        : booking.event_end_date || startD;
                    const startLabel = formatWitaDate(startD, 'long');
                    const endLabel = formatWitaDate(endD, 'long');
                    const isAllDayQuickBlock = actualStart === '00:01' && actualEnd === '23:59';

                    if (startLabel === endLabel) {
                      hariHText = isAllDayQuickBlock
                        ? `${startLabel} (Blokir Penuh Seharian)`
                        : `${startLabel} (Blokir Penuh) · Acara ${actualStart}–${actualEnd} WITA`;
                    } else {
                      hariHText = isAllDayQuickBlock
                        ? `${startLabel} s/d ${endLabel} (Blokir Penuh Seharian)`
                        : `${startLabel} s/d ${endLabel} (${actualStart}–${actualEnd} WITA)`;
                    }
                  }

                  return (
                    <tr key={booking.id} className="hover:bg-slate-800/30 transition-colors align-top">
                      <td className="p-4">
                        <div className="flex flex-col gap-1">
                          {booking.is_quick_block && !booking.nomor_surat ? (
                            <span className="text-xs font-semibold text-purple-300 bg-purple-500/15 border border-purple-500/30 px-2.5 py-1 rounded w-fit">
                              Internal · {getQuickBlockCategoryLabel(booking.event_description)}
                            </span>
                          ) : booking.nomor_surat ? (
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(booking.nomor_surat);
                                showToast('Nomor surat disalin!', 'success');
                              }}
                              className="font-mono text-sm text-blue-400 bg-blue-400/10 hover:bg-blue-400/20 px-2 py-1 rounded w-fit text-left cursor-copy transition-colors focus:outline-none focus:ring-1 focus:ring-blue-500"
                              title="Klik untuk menyalin Nomor Surat"
                            >
                              {booking.nomor_surat}
                            </button>
                          ) : (
                            <span className="font-mono text-xs text-slate-400 bg-slate-800/80 border border-slate-700/70 px-2.5 py-1 rounded w-fit">
                              {booking.status === 'pending' || booking.status === 'pending_reschedule'
                                ? 'Menunggu Persetujuan'
                                : 'Belum Diterbitkan'}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(booking.booking_code);
                              showToast('ID Tiket disalin!', 'success');
                            }}
                            className="text-[11px] text-slate-400 hover:text-slate-200 font-mono text-left cursor-copy transition-colors focus:outline-none"
                            title="Salin ID Tiket"
                          >
                            ID Tiket: {booking.booking_code}
                          </button>
                          {booking.created_at && (
                            <span className="text-[11px] text-slate-500">
                              Diajukan: {formatWitaDate(booking.created_at, 'short')}
                            </span>
                          )}
                          {booking.is_expired_pending && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 border border-orange-500/30 w-fit">
                              ⌛ Menunggu Lewat Tanggal
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="p-4 max-w-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-semibold text-white">{booking.event_name}</p>
                          {booking.is_quick_block && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/15 text-purple-300 border border-purple-500/30">
                              🏛️ Blokir Institusi
                            </span>
                          )}
                          {booking.user?.reputation_flag === 'warning' && (
                            <span
                              className="inline-flex items-center bg-yellow-500/10 text-yellow-400 border border-yellow-500/30 rounded-full px-2 py-0.5 text-[11px] font-bold cursor-help"
                              title="Rekam Jejak Buruk: Pernah Meninggalkan Fasilitas Kotor"
                            >
                              ⚠️ Peringatan
                            </span>
                          )}
                          {booking.user?.reputation_flag === 'blacklisted' && (
                            <span
                              className="inline-flex items-center bg-red-500/10 text-red-400 border border-red-500/30 rounded-full px-2 py-0.5 text-[11px] font-bold cursor-help"
                              title="Rekam Jejak Buruk: Pernah Merusak Fasilitas"
                            >
                              🚨 Daftar Hitam
                            </span>
                          )}
                        </div>

                        {venueNames.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {venueNames.map((vName) => (
                              <span
                                key={vName}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/25"
                              >
                                🏛️ {vName}
                              </span>
                            ))}
                          </div>
                        )}

                        <p className="text-xs text-slate-300 mt-1.5">
                          {booking.user?.name || '-'}{' '}
                          <span className="text-slate-500">· {organizationOrRole}</span>
                        </p>

                        {cleanDescription && (
                          <p className="text-[11px] text-slate-400 mt-1 line-clamp-2" title={cleanDescription}>
                            {cleanDescription}
                          </p>
                        )}

                        {booking.conflicting_bookings && booking.conflicting_bookings.length > 0 && (
                          <div className="mt-2 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                            <p className="font-semibold">⚠️ Bentrok Jadwal Terdeteksi:</p>
                            {booking.conflicting_bookings.slice(0, 2).map((c: any) => (
                              <p key={c.id} className="truncate">
                                • {c.booking_code} ({c.event_name} — {formatBookingStatusLabel(c.status)})
                              </p>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="p-4">
                        {booking.is_quick_block && !booking.document_url ? (
                          <span className="text-xs text-slate-500">Tanpa lampiran proposal</span>
                        ) : booking.status === 'approved' ? (
                          <div className="flex flex-col gap-2">
                            <button
                              type="button"
                              onClick={() => setReviewBooking(booking)}
                              className="flex items-center justify-center gap-2 text-xs sm:text-sm text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg transition-colors border border-slate-700 cursor-pointer"
                            >
                              📄 {booking.recommendation_letter_url ? 'Lihat 2 Dokumen' : 'Lihat Proposal'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadPDF(booking.id, booking.booking_code)}
                              disabled={downloadingId === booking.id}
                              className="flex items-center justify-center gap-2 text-xs sm:text-sm text-blue-400 hover:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 px-3 py-1.5 rounded-lg transition-colors border border-blue-500/20 disabled:opacity-50 cursor-pointer"
                            >
                              {downloadingId === booking.id ? 'Mengunduh...' : '📥 Unduh Surat Izin'}
                            </button>

                            {booking.schedules?.some((s: any) => s.bap_status === 'COMPLETED') && (
                              <button
                                type="button"
                                onClick={() => {
                                  const completedSchedule = booking.schedules.find(
                                    (s: any) => s.bap_status === 'COMPLETED'
                                  );
                                  if (completedSchedule) handleDownloadBAP(completedSchedule.id, booking.booking_code);
                                }}
                                disabled={
                                  downloadingId ===
                                  `bap-${booking.schedules.find((s: any) => s.bap_status === 'COMPLETED')?.id}`
                                }
                                className="flex items-center justify-center gap-2 text-xs sm:text-sm text-green-400 hover:text-green-300 bg-green-500/10 hover:bg-green-500/20 px-3 py-1.5 rounded-lg transition-colors border border-green-500/20 disabled:opacity-50 cursor-pointer"
                              >
                                📄 Unduh BAP (Final)
                              </button>
                            )}
                          </div>
                        ) : booking.status === 'pending' || booking.status === 'pending_reschedule' ? (
                          <div className="flex flex-col gap-1.5">
                            <button
                              type="button"
                              onClick={() => setReviewBooking(booking)}
                              className="flex items-center justify-center gap-2 text-xs sm:text-sm text-blue-400 hover:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 px-3 py-1.5 rounded-lg transition-colors border border-blue-500/20 cursor-pointer"
                            >
                              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                              </svg>
                              {booking.recommendation_letter_url ? 'Review 2 Dokumen' : 'Review Proposal'}
                            </button>
                            {!booking.document_url && (
                              <span className="text-[11px] text-amber-400">⚠️ Dokumen belum terlampir</span>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1.5">
                            <button
                              type="button"
                              onClick={() => setReviewBooking(booking)}
                              className="flex items-center justify-center gap-2 text-xs sm:text-sm text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg transition-colors border border-slate-700 cursor-pointer"
                            >
                              📄 {booking.recommendation_letter_url ? 'Lihat 2 Dokumen' : 'Lihat Proposal'}
                            </button>
                            {!booking.document_url && (
                              <span className="text-[11px] text-slate-500">Tanpa berkas proposal</span>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="p-4">
                        <div className="flex flex-col gap-1.5 text-sm">
                          <div className="flex items-start gap-2 group relative">
                            <span className="w-2 h-2 rounded-full bg-orange-500 shrink-0 mt-1.5"></span>
                            <div className="text-slate-200">
                              <span className="text-slate-400 whitespace-nowrap mr-1">Gladi:</span>
                              <span className="font-medium">
                                {rehearsalSchedule ? (
                                  <>
                                    {formatWitaDate(rehearsalSchedule.start_time, 'long')}{' '}
                                    <span className="text-slate-400">
                                      ({formatWitaTime(rehearsalSchedule.start_time)}–
                                      {formatWitaTime(rehearsalSchedule.end_time)} WITA)
                                    </span>
                                  </>
                                ) : (
                                  'Tidak Ada / Persiapan di Hari H'
                                )}
                              </span>
                            </div>

                            {rehearsalSchedule && rehearsalSchedule.teardown_buffer_minutes > 0 && (
                              <>
                                <svg
                                  className="w-4 h-4 text-slate-400 hover:text-blue-400 cursor-pointer shrink-0 mt-1"
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  stroke="currentColor"
                                >
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                                  />
                                </svg>
                                <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-2 hidden group-hover:block w-52 p-2 bg-slate-800 text-xs text-blue-200 border border-slate-700 rounded-lg shadow-xl z-10 text-center">
                                  Termasuk waktu sterilisasi hingga pukul{' '}
                                  {(() => {
                                    const endDate = new Date(rehearsalSchedule.end_time);
                                    endDate.setMinutes(
                                      endDate.getMinutes() + rehearsalSchedule.teardown_buffer_minutes
                                    );
                                    return formatWitaTime(endDate);
                                  })()}{' '}
                                  WITA
                                </div>
                              </>
                            )}
                          </div>

                          <div className="flex items-start gap-2">
                            <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0 mt-1.5"></span>
                            <div className="text-slate-200">
                              <span className="text-slate-400 whitespace-nowrap mr-1">Hari H:</span>
                              <span className="font-medium">{hariHText}</span>
                            </div>
                          </div>

                          {booking.vendors && booking.vendors.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => setSelectedBookingForVendor(booking)}
                              className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 w-fit transition-colors cursor-pointer"
                            >
                              🚚 Detail Vendor ({booking.vendors.length})
                            </button>
                          ) : booking.external_logistics_status === 'pending' ? (
                            <span className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-slate-800 text-amber-300 border border-amber-500/25 w-fit">
                              ⏳ Vendor Eksternal Menyusul
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="p-4">
                        {booking.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-yellow-500/10 text-yellow-400 border border-yellow-500/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-yellow-400 animate-pulse"></span>
                            Menunggu
                          </span>
                        ) : booking.status === 'pending_reschedule' ? (
                          <span className="inline-flex flex-col items-start gap-1">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-yellow-500/10 text-yellow-400 border border-yellow-500/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-yellow-400 animate-pulse"></span>
                              Menunggu
                            </span>
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-pink-500/20 text-pink-300 border border-pink-500/30">
                              🔄 Prioritas: Jadwal Pengganti
                            </span>
                          </span>
                        ) : booking.status === 'approved' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-green-500/10 text-green-400 border border-green-500/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-green-400"></span>
                            Disetujui
                          </span>
                        ) : booking.status === 'rejected' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-red-500/10 text-red-400 border border-red-500/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-400"></span>
                            Ditolak
                          </span>
                        ) : booking.status === 'revoked' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-purple-500/10 text-purple-400 border border-purple-500/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-purple-400"></span>
                            Dicabut
                          </span>
                        ) : booking.status === 'canceled' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-orange-500/10 text-orange-300 border border-orange-500/25">
                            <span className="w-1.5 h-1.5 rounded-full bg-orange-400"></span>
                            Dibatalkan
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-500/10 text-slate-400 border border-slate-500/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                            {formatBookingStatusLabel(booking.status)}
                          </span>
                        )}
                      </td>

                      <td className="p-4 text-center">
                        <div className="flex flex-col gap-2 min-w-[175px]">
                          {booking.status === 'pending' || booking.status === 'pending_reschedule' ? (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={approvingId === booking.id}
                                onClick={() => {
                                  void fetchLetterRegistry();
                                  setConfirmApproveBooking(booking);
                                }}
                                className="premium-gradient flex-1 px-3 py-2 rounded-lg text-sm font-medium hover:opacity-90 transition-opacity shadow-lg shadow-blue-500/20 disabled:opacity-50 cursor-pointer"
                              >
                                {approvingId === booking.id ? 'Proses...' : 'Setujui'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setRejectModalData({ id: booking.id, notes: '' })}
                                className="bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white border border-red-500/20 flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all cursor-pointer"
                              >
                                Tolak
                              </button>
                            </div>
                          ) : booking.status === 'approved' && booking.is_quick_block ? (
                            <button
                              type="button"
                              onClick={() => {
                                setQuickBlockEditTargetId(booking.id);
                                handleViewModeChange('quickblock');
                              }}
                              className="bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/30 px-3 py-2 rounded-lg text-xs sm:text-sm font-medium w-full transition-colors cursor-pointer"
                            >
                              🏛️ Edit / Kelola Blokir →
                            </button>
                          ) : booking.status === 'approved' ? (
                            <div className="relative" data-revoke-dropdown="true">
                              <button
                                type="button"
                                onClick={() =>
                                  setRevokeDropdownOpen(revokeDropdownOpen === booking.id ? null : booking.id)
                                }
                                className="bg-green-500/10 text-green-400 border border-green-500/20 px-4 py-2 rounded-lg text-sm font-medium w-full flex justify-between items-center cursor-pointer"
                              >
                                Telah Diverifikasi
                                <svg className="w-4 h-4 ml-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                              </button>
                              {revokeDropdownOpen === booking.id && (
                                <div className="absolute top-full mt-1 right-0 w-full bg-slate-800 border border-slate-700 rounded-lg shadow-xl overflow-hidden z-20 animate-in fade-in zoom-in-95 duration-200">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRevokeModalData({ id: booking.id });
                                      setRevokeDropdownOpen(null);
                                    }}
                                    className="w-full text-left px-4 py-3 text-sm text-red-400 hover:bg-red-500/10 hover:text-red-300 font-medium transition-colors cursor-pointer"
                                  >
                                    Cabut Persetujuan (Force Majeure)
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : booking.admin_notes ? (
                            <button
                              type="button"
                              onClick={() =>
                                setAdminNotesModal({
                                  bookingCode: booking.booking_code,
                                  eventName: booking.event_name,
                                  status: booking.status,
                                  notes: booking.admin_notes || 'Tidak ada catatan admin yang tersimpan.',
                                })
                              }
                              className="bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 px-3 py-1.5 rounded-lg text-xs font-medium w-full transition-colors cursor-pointer"
                            >
                              📋 Lihat Catatan
                            </button>
                          ) : null}

                          {/* Detail, Edit Info & Delete Guardrail */}
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailBooking(booking)}
                              className="flex-1 bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                            >
                              Detail
                            </button>
                            {!(booking.status === 'approved' && booking.is_quick_block) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditBookingModal({
                                    id: booking.id,
                                    booking_code: booking.booking_code,
                                    status: booking.status,
                                    event_name: booking.event_name || '',
                                    event_description: getCleanEventDescription(booking.event_description),
                                    actual_event_start: booking.actual_event_start || '',
                                    actual_event_end: booking.actual_event_end || '',
                                    nomor_surat: booking.nomor_surat || '',
                                    admin_notes: booking.admin_notes || '',
                                  })
                                }
                                className="flex-1 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                              >
                                Edit
                              </button>
                            )}
                          </div>

                          {['rejected', 'revoked', 'canceled', 'draft'].includes(booking.status) && (
                            <button
                              type="button"
                              disabled={!booking.can_delete}
                              title={
                                booking.can_delete
                                  ? 'Hapus arsip pengajuan ini secara permanen'
                                  : booking.delete_block_reason || 'Tidak dapat dihapus'
                              }
                              onClick={() =>
                                setDeleteBookingModal({
                                  booking,
                                  reason: '',
                                  recycleLetterNumber: Boolean(booking.nomor_surat),
                                })
                              }
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium w-full border transition-colors ${
                                booking.can_delete
                                  ? 'bg-red-950/50 hover:bg-red-600 text-red-300 hover:text-white border-red-500/30 cursor-pointer'
                                  : 'bg-slate-900/50 text-slate-500 border-slate-800 cursor-not-allowed'
                              }`}
                            >
                              {booking.can_delete ? '🗑️ Hapus Arsip' : '🔒 Terkunci (Ada BAP/Inspeksi)'}
                            </button>
                          )}

                          {booking.whatsapp_number ? (
                            <button
                              type="button"
                              onClick={() => openWaModal(booking, hariHText)}
                              className="bg-green-500/10 text-green-400 hover:bg-green-500 hover:text-white border border-green-500/20 px-3 py-1.5 rounded-lg text-xs font-medium w-full flex justify-center items-center gap-1.5 transition-all cursor-pointer"
                            >
                              <svg viewBox="0 0 24 24" fill="currentColor" className="w-3.5 h-3.5">
                                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.888-.788-1.489-1.761-1.663-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
                              </svg>
                              Hubungi Panitia
                            </button>
                          ) : null}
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
        <div className="px-4 py-3 border-t border-slate-800 bg-slate-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-400">
          <div>
            Menampilkan <strong className="text-slate-200">{bookings.length}</strong> dari{' '}
            <strong className="text-slate-200">{paginationMeta.total}</strong> pengajuan
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={pageLimit}
              onChange={(e) => {
                setPageLimit(e.target.value as '25' | '50' | 'all');
                setCurrentPage(1);
              }}
              className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white"
            >
              <option value="25">25 / halaman</option>
              <option value="50">50 / halaman</option>
              <option value="all">Tampilkan Semua</option>
            </select>
            {pageLimit !== 'all' && paginationMeta.totalPages > 1 && (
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
                  Hal {paginationMeta.page} / {paginationMeta.totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= paginationMeta.totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(paginationMeta.totalPages, p + 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  Berikutnya ›
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      </>
      )}

      {/* Review Document Modal */}
      <BookingDocReviewModal
        booking={reviewBooking}
        onClose={() => setReviewBooking(null)}
        footerHint={getDocModalFooterHint(reviewBooking)}
        onDownloadError={(msg) => showToast(msg, 'error')}
        footerActions={
          reviewBooking && (reviewBooking.status === 'pending' || reviewBooking.status === 'pending_reschedule') ? (
            <button
              type="button"
              disabled={approvingId === reviewBooking.id}
              onClick={() => {
                const target = reviewBooking;
                setReviewBooking(null);
                void fetchLetterRegistry();
                setConfirmApproveBooking(target);
              }}
              className="premium-gradient px-6 py-2.5 rounded-xl font-medium text-white shadow-lg hover:opacity-90 transition-opacity flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              Lanjut Setujui →
            </button>
          ) : undefined
        }
      />

      {/* Reject Modal */}
      {rejectModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="glass-card max-w-md w-full rounded-2xl overflow-hidden flex flex-col relative animate-in zoom-in-95 duration-500 border border-red-500/30 shadow-[0_0_50px_-12px_rgba(239,68,68,0.3)]">
            <div className="p-6 border-b border-slate-700/50 bg-slate-900/80">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-red-500/20 text-red-500 flex items-center justify-center shrink-0">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-xl font-bold text-white">Tolak Pengajuan</h3>
                  <p className="text-sm text-slate-400">Jelaskan alasan penolakan kepada pemohon.</p>
                </div>
              </div>
            </div>
            <form onSubmit={handleReject} className="p-6 flex flex-col gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">Catatan Penolakan (Wajib)</label>
                <textarea 
                  required
                  rows={4}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white focus:ring-2 focus:ring-red-500 outline-none transition-all placeholder:text-slate-600"
                  placeholder="Misal: Format dokumen tidak sesuai dengan kebijakan rektorat..."
                  value={rejectModalData.notes}
                  onChange={(e) => setRejectModalData({ ...rejectModalData, notes: e.target.value })}
                ></textarea>
              </div>
              <div className="flex justify-end gap-3 mt-4">
                <button 
                  type="button"
                  onClick={() => setRejectModalData(null)}
                  className="px-4 py-2 rounded-xl font-medium text-slate-300 hover:bg-slate-800 transition-colors"
                >
                  Batal
                </button>
                <button 
                  type="submit"
                  className="bg-red-500 hover:bg-red-600 px-6 py-2 rounded-xl font-medium text-white shadow-lg shadow-red-500/20 transition-all disabled:opacity-50 cursor-pointer"
                  disabled={!rejectModalData.notes.trim() || submittingReject}
                >
                  {submittingReject ? 'Mengirim...' : 'Kirim Penolakan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Pemetaan Vendor Logistik */}
      {selectedBookingForVendor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="glass-card max-w-4xl w-full max-h-[90vh] rounded-2xl overflow-hidden flex flex-col relative animate-in zoom-in-95 duration-500 shadow-[0_0_50px_-12px_rgba(59,130,246,0.3)]">
            <div className="p-6 border-b border-slate-700/50 bg-slate-900/80 flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-500/20 text-blue-500 flex items-center justify-center shrink-0">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-xl font-bold text-white">Detail Logistik Vendor</h3>
                  <p className="text-sm text-slate-400">Penyewa: {selectedBookingForVendor.user?.name}</p>
                </div>
              </div>
              <button 
                onClick={() => setSelectedBookingForVendor(null)}
                className="p-2 hover:bg-slate-800 rounded-full text-slate-400 hover:text-white transition-colors"
              >
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="p-6 overflow-y-auto custom-scrollbar">
              {selectedBookingForVendor.vendors && selectedBookingForVendor.vendors.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-700/50">
                        <th className="pb-3 text-sm font-semibold text-slate-300 pl-4">Kategori</th>
                        <th className="pb-3 text-sm font-semibold text-slate-300">Nama Vendor</th>
                        <th className="pb-3 text-sm font-semibold text-slate-300">PIC</th>
                        <th className="pb-3 text-sm font-semibold text-slate-300">Kontak</th>
                        <th className="pb-3 text-sm font-semibold text-slate-300 pr-4 text-right">Jadwal Logistik</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                      {selectedBookingForVendor.vendors.map((vendor: any, idx: number) => (
                        <tr key={idx} className="hover:bg-slate-800/30 transition-colors">
                          <td className="py-4 pl-4 text-sm font-medium text-blue-400">{vendor.vendor_category.replace(/_/g, ' ')}</td>
                          <td className="py-4 text-sm text-slate-200">{vendor.vendor_name}</td>
                          <td className="py-4 text-sm text-slate-200">{vendor.pic_name}</td>
                          <td className="py-4 text-sm font-mono text-slate-400">{vendor.pic_phone}</td>
                          <td className="py-4 pr-4 text-right">
                            <div className="flex flex-col items-end gap-1">
                              <span className="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded flex items-center gap-1 border border-slate-700/50">
                                <span className="text-blue-400">Masuk:</span>{' '}
                                {new Date(vendor.loading_start).toLocaleString('id-ID', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                  timeZone: 'Asia/Makassar',
                                })}{' '}
                                WITA
                              </span>
                              <span className="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded flex items-center gap-1 border border-slate-700/50">
                                <span className="text-red-400">Keluar:</span>{' '}
                                {new Date(vendor.unloading_end).toLocaleString('id-ID', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                  timeZone: 'Asia/Makassar',
                                })}{' '}
                                WITA
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-slate-400 text-center py-4">Tidak ada data vendor.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Premium Toast Notification */}
      <div 
        className={`fixed bottom-8 right-8 z-[100] transition-all duration-500 ease-out transform ${
          toast.show ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-10 opacity-0 scale-95 pointer-events-none'
        }`}
      >
        <div className="glass-card px-5 py-3 rounded-2xl shadow-[0_10px_40px_-10px_rgba(59,130,246,0.2)] flex items-center gap-4 bg-slate-900/95 backdrop-blur-xl border border-slate-700/50">
          <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
            toast.type === 'success' ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'
          }`}>
            {toast.type === 'success' ? (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
              </svg>
            )}
          </div>
          <div>
            <h4 className="text-white font-bold text-sm tracking-wide">
              {toast.type === 'success' ? 'Berhasil' : 'Gagal'}
            </h4>
            <p className="text-slate-400 text-sm">{toast.message}</p>
          </div>
          <button 
            onClick={() => setToast(prev => ({ ...prev, show: false }))}
            className="ml-2 p-1.5 hover:bg-slate-800 rounded-full text-slate-500 hover:text-white transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
      {/* Revoke (Force Majeure) Modal */}
      {revokeModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={() => setRevokeModalData(null)}></div>
          <div className="bg-slate-900 border border-red-500/30 rounded-2xl p-6 w-full max-w-md shadow-2xl shadow-red-900/20 z-10 animate-in zoom-in-95 duration-200">
            <div className="flex items-center gap-4 mb-4 text-red-400">
              <div className="p-3 bg-red-500/10 rounded-full">
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <h3 className="text-xl font-bold text-white">Cabut Persetujuan</h3>
            </div>
            <p className="text-slate-300 text-sm mb-4 leading-relaxed">
              Anda akan membatalkan secara paksa jadwal yang telah disetujui <strong className="text-red-400">(Force Majeure)</strong>. Tindakan ini tidak dapat dibatalkan dan akan mencabut akses penyewa ke fasilitas terkait.
            </p>
            <textarea
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Berikan alasan pencabutan (contoh: Acara Universitas mendadak)..."
              className="w-full bg-slate-900 border border-slate-700 rounded-xl p-4 text-sm text-white focus:ring-2 focus:ring-red-500/50 focus:border-red-500 transition-all outline-none mb-6 resize-none min-h-[100px]"
            ></textarea>
            <div className="flex gap-3 justify-end">
              <button 
                type="button"
                disabled={submittingRevoke}
                onClick={() => {
                  setRevokeModalData(null);
                  setRevokeReason('');
                }}
                className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button 
                type="button"
                disabled={revokeReason.trim() === '' || submittingRevoke}
                onClick={() => void handleRevoke(revokeModalData.id)}
                className={`px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors shadow-lg ${revokeReason.trim() === '' || submittingRevoke ? 'bg-slate-600 cursor-not-allowed opacity-50' : 'bg-red-600 hover:bg-red-700 shadow-red-900/50 cursor-pointer'}`}
              >
                {submittingRevoke ? 'Mencabut...' : 'Ya, Cabut Paksa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Approve Modal */}
      {confirmApproveBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="glass-card max-w-lg w-full rounded-2xl overflow-hidden flex flex-col border border-blue-500/30 shadow-2xl">
            <div className="p-6 border-b border-slate-700/50 bg-slate-900/80">
              <h3 className="text-xl font-bold text-white">Konfirmasi Persetujuan Jadwal</h3>
              <p className="text-sm text-slate-400 mt-1">
                Persetujuan akan menerbitkan nomor surat resmi dan mengunci jadwal fasilitas.
              </p>
            </div>
            <div className="p-6 space-y-3 text-sm">
              <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-700/60 space-y-1.5">
                <p className="text-white font-semibold text-base">{confirmApproveBooking.event_name}</p>
                <p className="text-xs font-mono text-blue-400">ID Tiket: {confirmApproveBooking.booking_code}</p>
                <p className="text-slate-300">
                  Pemohon: {confirmApproveBooking.user?.name || '-'} (
                  {confirmApproveBooking.user?.department_or_faculty || getRoleDisplayLabel(confirmApproveBooking.user?.role)})
                </p>
                <p className="text-slate-300">
                  Fasilitas: {getBookingVenueNames(confirmApproveBooking).join(', ') || '-'}
                </p>
                <p className="text-xs text-slate-400 pt-1">
                  Kelengkapan Dokumen:{' '}
                  <span className={confirmApproveBooking.document_url ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                    {confirmApproveBooking.document_url ? '✓ Surat Permohonan Tersedia' : '⚠️ Surat Permohonan Kosong'}
                  </span>
                  {confirmApproveBooking.recommendation_letter_url && (
                    <span className="text-emerald-400 font-medium"> · ✓ Surat Rekomendasi Tersedia</span>
                  )}
                </p>
              </div>

              {letterRegistry && (
                <div className="p-3.5 rounded-xl bg-slate-900/70 border border-indigo-500/30 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-indigo-300 uppercase tracking-wider text-[11px]">
                      Penomoran Surat Resmi
                    </span>
                    <button
                      type="button"
                      onClick={() => setLetterRegisterModalOpen(true)}
                      className="text-[11px] text-indigo-300 hover:underline"
                    >
                      Lihat Buku Register →
                    </button>
                  </div>

                  {letterRegistry.reusable_options.length > 0 ? (
                    <div className="space-y-2">
                      <label className="flex items-start gap-2 cursor-pointer p-2 rounded-lg bg-indigo-500/10 border border-indigo-500/30">
                        <input
                          type="radio"
                          name="approveLetterMode"
                          checked={approveLetterChoice.mode === 'reusable'}
                          onChange={() =>
                            setApproveLetterChoice((prev) => ({
                              mode: 'reusable',
                              poolId: prev.poolId || letterRegistry.reusable_options[0].id,
                            }))
                          }
                          className="mt-0.5 accent-indigo-500"
                        />
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <span className="block font-medium text-indigo-100">
                            ♻️ Gunakan Nomor Surat dari Arsip Terhapus (Direkomendasikan)
                          </span>
                          <select
                            value={approveLetterChoice.poolId || letterRegistry.reusable_options[0].id}
                            disabled={approveLetterChoice.mode !== 'reusable'}
                            onChange={(e) =>
                              setApproveLetterChoice({ mode: 'reusable', poolId: e.target.value })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white disabled:opacity-50"
                          >
                            {letterRegistry.reusable_options.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.nomor_surat}
                                {opt.last_event_name ? ` (eks: ${opt.last_event_name})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer p-2 rounded-lg bg-slate-950/60 border border-slate-800">
                        <input
                          type="radio"
                          name="approveLetterMode"
                          checked={approveLetterChoice.mode === 'new'}
                          onChange={() => setApproveLetterChoice({ mode: 'new', poolId: '' })}
                          className="accent-blue-500"
                        />
                        <span className="text-slate-300">
                          Terbitkan Nomor Urut Baru:{' '}
                          <strong className="font-mono text-white">
                            {letterRegistry.next_new_nomor_surat}
                          </strong>
                        </span>
                      </label>
                    </div>
                  ) : (
                    <p className="text-slate-300">
                      Nomor Surat yang akan diterbitkan:{' '}
                      <strong className="font-mono text-blue-300">
                        {letterRegistry.next_new_nomor_surat}
                      </strong>
                    </p>
                  )}
                </div>
              )}

              {confirmApproveBooking.conflicting_bookings && confirmApproveBooking.conflicting_bookings.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-1">
                  <p className="font-semibold">⚠️ Perhatian: Ada pengajuan lain yang bersinggungan:</p>
                  {confirmApproveBooking.conflicting_bookings.map((c: any) => (
                    <p key={c.id}>
                      • {c.booking_code} — {c.event_name} ({formatBookingStatusLabel(c.status)})
                    </p>
                  ))}
                </div>
              )}
            </div>
            <div className="p-6 border-t border-slate-700/50 bg-slate-900/70 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmApproveBooking(null)}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-300 hover:bg-slate-800 transition-colors"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = confirmApproveBooking;
                  setConfirmApproveBooking(null);
                  setReviewBooking(target);
                }}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-slate-800 hover:bg-slate-700 text-blue-300 border border-blue-500/30 transition-colors"
              >
                Review Dokumen Dulu
              </button>
              <button
                type="button"
                disabled={approvingId === confirmApproveBooking.id}
                onClick={() =>
                  handleApprove(confirmApproveBooking.id, {
                    reusePoolId:
                      approveLetterChoice.mode === 'reusable' ? approveLetterChoice.poolId : undefined,
                    preferNew: approveLetterChoice.mode === 'new',
                  })
                }
                className="premium-gradient px-5 py-2 rounded-xl text-sm font-semibold text-white shadow-lg hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {approvingId === confirmApproveBooking.id ? 'Menyetujui...' : 'Ya, Setujui & Terbitkan Surat'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Notes (Rejected / Revoked) Modal */}
      {adminNotesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="glass-card max-w-md w-full rounded-2xl overflow-hidden border border-slate-700 shadow-2xl">
            <div className="p-5 border-b border-slate-700/50 bg-slate-900/80 flex justify-between items-start gap-3">
              <div>
                <h3 className="text-lg font-bold text-white">
                  {adminNotesModal.status === 'revoked'
                    ? 'Catatan Pencabutan Jadwal'
                    : adminNotesModal.status === 'canceled'
                      ? 'Catatan Pembatalan Pemohon'
                      : 'Catatan Penolakan'}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {adminNotesModal.eventName} · <span className="font-mono text-blue-400">{adminNotesModal.bookingCode}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdminNotesModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="p-5">
              <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-700/60 text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                {adminNotesModal.notes}
              </div>
            </div>
            <div className="p-4 border-t border-slate-700/50 bg-slate-900/60 flex justify-between items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(adminNotesModal.notes);
                  showToast('Catatan berhasil disalin.');
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
              >
                📋 Salin Catatan
              </button>
              <button
                type="button"
                onClick={() => setAdminNotesModal(null)}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-slate-800 hover:bg-slate-700 text-white transition-colors cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KYC Document Preview Modal */}
      <KycDocPreviewModal
        user={kycPreviewUser}
        processing={kycPreviewUser ? kycProcessingId === kycPreviewUser.id : false}
        onClose={() => setKycPreviewUser(null)}
        onVerify={(id) => handleVerifyKyc(id, 'VERIFIED')}
        onDownloadError={(msg) => showToast(msg, 'error')}
        onRequestReject={(targetUser) => {
          setKycPreviewUser(null);
          setKycRejectModal({ user: targetUser, reason: '' });
        }}
      />

      {/* KYC Reject Reason Modal */}
      {kycRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="glass-card max-w-md w-full rounded-2xl overflow-hidden border border-red-500/30 shadow-2xl">
            <div className="p-6 border-b border-slate-700/50 bg-slate-900/80">
              <h3 className="text-lg font-bold text-white">
                {kycRejectModal.user.kyc_status === 'VERIFIED' ? 'Cabut & Tolak Verifikasi Akun' : 'Tolak Verifikasi Akun'} (
                {getApplicantRoleConfig(kycRejectModal.user.role).shortLabel})
              </h3>
              <p className="text-xs text-slate-300 mt-1">
                {kycRejectModal.user.name} ({kycRejectModal.user.email})
              </p>
              {kycRejectModal.user.department_or_faculty && (
                <p className="text-xs text-slate-400 mt-0.5">
                  {getApplicantRoleConfig(kycRejectModal.user.role).deptShortLabel}:{' '}
                  {kycRejectModal.user.department_or_faculty}
                </p>
              )}
              {kycRejectModal.user.kyc_status === 'VERIFIED' && (
                <div className="mt-3 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                  ⚠️ Akun ini saat ini berstatus <strong>Terverifikasi</strong>. Menolak/mencabut verifikasi akan langsung memblokir akun ini dari pengajuan baru hingga pemohon mengunggah ulang dokumen.
                </div>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!kycRejectModal.reason.trim()) return;
                handleVerifyKyc(kycRejectModal.user.id, 'REJECTED', kycRejectModal.reason.trim());
              }}
              className="p-6 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-2">
                  Pilih Alasan Cepat (Opsional):
                </label>
                <div className="flex flex-wrap gap-1.5 mb-3">
                  {[
                    'Foto/scan dokumen identitas buram atau tidak terbaca',
                    'Dokumen tidak sesuai kategori pemohon yang dipilih',
                    'Nama penanggung jawab atau asal unit/organisasi tidak sesuai dokumen',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setKycRejectModal((prev) => (prev ? { ...prev, reason: preset } : null))
                      }
                      className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-left transition-colors cursor-pointer"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
                <label className="block text-sm font-medium text-slate-300 mb-2">
                  Alasan Penolakan (Wajib)
                </label>
                <textarea
                  required
                  rows={3}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-sm text-white focus:ring-2 focus:ring-red-500 outline-none"
                  placeholder={`Misal: ${getApplicantRoleConfig(kycRejectModal.user.role).docShortLabel} buram atau asal unit tidak sesuai...`}
                  value={kycRejectModal.reason}
                  onChange={(e) =>
                    setKycRejectModal((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                  }
                />
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setKycRejectModal(null)}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={!kycRejectModal.reason.trim() || kycProcessingId === kycRejectModal.user.id}
                  className="bg-red-600 hover:bg-red-500 px-5 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-50 cursor-pointer"
                >
                  {kycProcessingId === kycRejectModal.user.id
                    ? 'Memproses...'
                    : kycRejectModal.user.kyc_status === 'VERIFIED'
                      ? 'Ya, Cabut & Tolak'
                      : 'Tolak Akun'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hubungi Panitia (Smart WhatsApp Composer) Modal */}
      {waModalState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="glass-card max-w-2xl w-full max-h-[90vh] rounded-2xl overflow-hidden flex flex-col border border-green-500/30 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex justify-between items-start gap-3">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <span className="text-green-400">💬</span> Hubungi Panitia via WhatsApp
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {waModalState.booking.event_name} ·{' '}
                  <span className="font-mono text-blue-400">{waModalState.booking.booking_code}</span> ·{' '}
                  <span className="font-mono text-green-300">+{waModalState.phone}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWaModalState(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {(waModalState.booking.status === 'pending' || waModalState.booking.status === 'pending_reschedule') && (
                <div>
                  <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    Pilih Topik Pesan (Otomatis sesuai Status Menunggu)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {PENDING_WA_TOPICS.map((t) => (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() =>
                          setWaModalState((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  topic: t.key,
                                  message: buildKasubditWaMessage(prev.context, t.key),
                                }
                              : null
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          waModalState.topic === t.key
                            ? 'bg-green-500/20 text-green-300 border-green-500/40'
                            : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="block text-xs font-semibold text-slate-300">
                    Pratinjau & Edit Pesan WhatsApp
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setWaModalState((prev) =>
                        prev
                          ? {
                              ...prev,
                              message: buildKasubditWaMessage(prev.context, prev.topic),
                            }
                          : null
                      )
                    }
                    className="text-xs text-blue-400 hover:text-blue-300"
                  >
                    Reset ke Template Awal
                  </button>
                </div>
                <textarea
                  rows={9}
                  value={waModalState.message}
                  onChange={(e) =>
                    setWaModalState((prev) => (prev ? { ...prev, message: e.target.value } : null))
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3.5 text-sm text-slate-100 leading-relaxed focus:ring-2 focus:ring-green-500 outline-none"
                />
              </div>
            </div>

            <div className="p-5 border-t border-slate-700/50 bg-slate-900/70 flex flex-wrap justify-between items-center gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(`+${waModalState.phone}`);
                    showToast('Nomor WhatsApp panitia disalin!');
                  }}
                  className="px-3 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  📋 Salin Nomor
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(waModalState.message);
                    showToast('Teks pesan WhatsApp disalin!');
                  }}
                  className="px-3 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  📋 Salin Pesan
                </button>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setWaModalState(null)}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-slate-300 hover:bg-slate-800"
                >
                  Tutup
                </button>
                <a
                  href={buildWaUrl(waModalState.phone, waModalState.message)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-green-600 hover:bg-green-500 px-5 py-2 rounded-xl text-sm font-semibold text-white shadow-lg shadow-green-600/20 inline-flex items-center gap-1.5"
                >
                  💬 Buka WhatsApp ↗
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Detail Lengkap & Timeline Audit Modal */}
      {detailBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="glass-card max-w-4xl w-full max-h-[90vh] rounded-2xl overflow-hidden flex flex-col border border-slate-700 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30">
                    {detailBooking.booking_code}
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-semibold">
                    {formatBookingStatusLabel(detailBooking.status)}
                  </span>
                  {detailBooking.is_quick_block && (
                    <span className="text-xs px-2 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30">
                      🏛️ Blokir Institusi
                    </span>
                  )}
                </div>
                <h3 className="text-xl font-bold text-white mt-2">{detailBooking.event_name}</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Nomor Surat: <span className="font-mono text-slate-200">{detailBooking.nomor_surat || 'Belum diterbitkan'}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailBooking(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-sm">
              {/* Pemohon & Organisasi */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Identitas Pemohon</div>
                  <p className="text-white font-semibold">{detailBooking.user?.name || '-'}</p>
                  <p className="text-xs text-slate-300">
                    {getRoleDisplayLabel(detailBooking.user?.role)} · {detailBooking.user?.department_or_faculty || '-'}
                  </p>
                  <p className="text-xs text-slate-400">Email: {detailBooking.user?.email || '-'}</p>
                  <p className="text-xs text-slate-400">WhatsApp: {detailBooking.whatsapp_number || '-'}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <span className={`text-[11px] px-2 py-0.5 rounded border font-medium ${getKycBadgeClass(detailBooking.user?.kyc_status)}`}>
                      KYC: {formatKycStatusLabel(detailBooking.user?.kyc_status)}
                    </span>
                    <span className={`text-[11px] px-2 py-0.5 rounded border font-medium ${getReputationBadgeClass(detailBooking.user?.reputation_flag)}`}>
                      Reputasi: {formatReputationLabel(detailBooking.user?.reputation_flag)}
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Deskripsi & Catatan</div>
                  <p className="text-slate-200 text-xs whitespace-pre-wrap leading-relaxed">
                    {getCleanEventDescription(detailBooking.event_description) || 'Tidak ada keterangan tambahan.'}
                  </p>
                  {detailBooking.admin_notes && (
                    <div className="mt-2 p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-amber-200">
                      <span className="font-semibold block text-amber-300">Catatan Kasubdit:</span>
                      {detailBooking.admin_notes}
                    </div>
                  )}
                </div>
              </div>

              {/* Jadwal Fasilitas */}
              <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Jadwal Ruangan & Status BAP ({detailBooking.schedules?.length || 0} slot)
                </div>
                {detailBooking.schedules && detailBooking.schedules.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-2 pr-3">Fasilitas</th>
                          <th className="py-2 pr-3">Jenis</th>
                          <th className="py-2 pr-3">Waktu (WITA)</th>
                          <th className="py-2 pr-3">Status Slot</th>
                          <th className="py-2">Status BAP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {detailBooking.schedules.map((s: any) => (
                          <tr key={s.id}>
                            <td className="py-2 pr-3 text-white font-medium">{s.venue?.name || '-'}</td>
                            <td className="py-2 pr-3 text-slate-300">{formatUsageTypeLabel(s.usage_type)}</td>
                            <td className="py-2 pr-3 text-slate-300">
                              {formatDetailSlotTime(s, detailBooking)}
                            </td>
                            <td className="py-2 pr-3 text-slate-300">{formatScheduleSlotStatusLabel(s.status)}</td>
                            <td className={`py-2 font-medium ${getBapBadgeClass(s.bap_status, detailBooking.status)}`}>
                              {formatBapStatusLabel(s.bap_status, detailBooking.status)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Tidak ada slot jadwal aktif.</p>
                )}
              </div>

              {/* Inventaris Ekstra & Laporan Inspeksi */}
              {(detailBooking.inventories?.length > 0 || detailBooking.inspectionReport) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {detailBooking.inventories?.length > 0 && (
                    <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800">
                      <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                        Alokasi Inventaris Ekstra
                      </div>
                      <ul className="space-y-1 text-xs text-slate-200">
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
                  {detailBooking.inspectionReport && (
                    <div className="p-4 rounded-xl bg-slate-900/70 border border-red-500/20">
                      <div className="text-xs font-semibold uppercase tracking-wider text-red-300 mb-2">
                        Laporan Inspeksi Lapangan
                      </div>
                      <p className="text-xs text-slate-200">
                        Kebersihan: <strong>{formatCleanlinessLabel(detailBooking.inspectionReport.cleanliness_status)}</strong>
                      </p>
                      {detailBooking.inspectionReport.facility_damage_details && (
                        <p className="text-xs text-red-200 mt-1">
                          {detailBooking.inspectionReport.facility_damage_details}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Timeline Aktivitas */}
              <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Timeline Aktivitas ({detailBooking.activityLogs?.length || 0})
                </div>
                {detailBooking.activityLogs && detailBooking.activityLogs.length > 0 ? (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {detailBooking.activityLogs.map((log: any) => (
                      <div key={log.id} className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs flex flex-col gap-0.5">
                        <div className="flex justify-between gap-2">
                          <span className="font-semibold text-blue-300">{formatActivityActionLabel(log.action_type)}</span>
                          <span className="text-slate-500">
                            {formatWitaDate(log.timestamp, 'short')} {formatWitaTime(log.timestamp)} WITA
                          </span>
                        </div>
                        <p className="text-slate-300">{log.details || '-'}</p>
                        <p className="text-[11px] text-slate-500">
                          Aktor: {formatActivityActor(log.actor)}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Belum ada catatan aktivitas.</p>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-slate-700/50 bg-slate-900/70 flex flex-wrap justify-between items-center gap-2">
              <div className="flex flex-wrap gap-2">
                {!(detailBooking.is_quick_block && !detailBooking.document_url) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailBooking;
                      setDetailBooking(null);
                      setReviewBooking(target);
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
                  >
                    📄 Lihat Dokumen
                  </button>
                )}
                {detailBooking.whatsapp_number && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailBooking;
                      setDetailBooking(null);
                      openWaModal(target);
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-green-500/15 hover:bg-green-500/25 text-green-300 border border-green-500/30 cursor-pointer"
                  >
                    💬 Hubungi Panitia
                  </button>
                )}
                {detailBooking.can_delete && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailBooking;
                      setDetailBooking(null);
                      setDeleteBookingModal({
                        booking: target,
                        reason: '',
                        recycleLetterNumber: Boolean(target.nomor_surat),
                      });
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-red-950/60 hover:bg-red-600 text-red-300 hover:text-white border border-red-500/30 cursor-pointer"
                  >
                    🗑️ Hapus Arsip Ini
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailBooking(null)}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Metadata Pengajuan Modal */}
      {editBookingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm">
          <div className="glass-card max-w-lg w-full rounded-2xl overflow-hidden border border-indigo-500/30 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex justify-between items-start gap-3">
              <div>
                <h3 className="text-lg font-bold text-white">Edit Detail Pengajuan</h3>
                <p className="text-xs font-mono text-blue-400 mt-0.5">{editBookingModal.booking_code}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditBookingModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveBookingEdit} className="p-5 space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Nama Kegiatan / Acara</label>
                <input
                  type="text"
                  required
                  value={editBookingModal.event_name}
                  onChange={(e) => setEditBookingModal({ ...editBookingModal, event_name: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Nomor Surat Resmi {editBookingModal.status === 'approved' ? '(Opsional)' : '(Terkunci)'}
                </label>
                <input
                  type="text"
                  readOnly={editBookingModal.status !== 'approved'}
                  disabled={editBookingModal.status !== 'approved'}
                  value={editBookingModal.nomor_surat}
                  onChange={(e) => setEditBookingModal({ ...editBookingModal, nomor_surat: e.target.value })}
                  placeholder={editBookingModal.status === 'approved' ? 'Kosongkan jika belum diterbitkan' : 'Belum diterbitkan'}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm font-mono disabled:opacity-60 disabled:cursor-not-allowed"
                />
                {editBookingModal.status !== 'approved' && (
                  <p className="text-[11px] text-slate-400 mt-1">
                    Nomor surat hanya dapat diubah pada pengajuan berstatus Disetujui untuk menjaga konsistensi Buku Register.
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Jam Mulai (WITA)</label>
                  <input
                    type="time"
                    value={editBookingModal.actual_event_start}
                    onChange={(e) => setEditBookingModal({ ...editBookingModal, actual_event_start: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm font-mono [color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Jam Selesai (WITA)</label>
                  <input
                    type="time"
                    value={editBookingModal.actual_event_end}
                    onChange={(e) => setEditBookingModal({ ...editBookingModal, actual_event_end: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm font-mono [color-scheme:dark]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Deskripsi Kegiatan</label>
                <textarea
                  rows={2}
                  value={editBookingModal.event_description}
                  onChange={(e) => setEditBookingModal({ ...editBookingModal, event_description: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Catatan Kasubdit</label>
                <textarea
                  rows={2}
                  value={editBookingModal.admin_notes}
                  onChange={(e) => setEditBookingModal({ ...editBookingModal, admin_notes: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditBookingModal(null)}
                  className="px-4 py-2 rounded-xl text-sm text-slate-300 hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingBookingEdit}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                >
                  {savingBookingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Booking Archive Confirmation Modal */}
      {deleteBookingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm">
          <div className="glass-card max-w-md w-full rounded-2xl overflow-hidden border border-red-500/40 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80">
              <h3 className="text-lg font-bold text-red-400">Hapus Arsip Pengajuan</h3>
              <p className="text-xs text-slate-300 mt-1">
                {deleteBookingModal.booking.event_name} ·{' '}
                <span className="font-mono text-blue-300">{deleteBookingModal.booking.booking_code}</span>
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Status saat ini:{' '}
                <strong className="text-slate-200">{formatBookingStatusLabel(deleteBookingModal.booking.status)}</strong>.
                Tindakan ini menghapus permanen pengajuan, slot jadwal, log aktivitas, dan lampiran terkait, serta mencatat snapshot ke <strong>Audit Log</strong>.
              </p>
              {(deleteBookingModal.booking.bap_overall_status === 'COMPLETED' ||
                deleteBookingModal.booking.inspectionReport) && (
                <div className="mt-2.5 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                  ⚠️ Pengajuan ini memiliki riwayat BAP / Laporan Inspeksi. Jika dihapus, snapshot riwayatnya tetap tersimpan di Audit Log.
                </div>
              )}
            </div>
            <form onSubmit={handleDeleteBooking} className="p-5 space-y-4">
              {deleteBookingModal.booking.nomor_surat && (
                <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 space-y-1.5">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deleteBookingModal.recycleLetterNumber}
                      onChange={(e) =>
                        setDeleteBookingModal((prev) =>
                          prev ? { ...prev, recycleLetterNumber: e.target.checked } : null
                        )
                      }
                      className="mt-0.5 w-4 h-4 accent-indigo-500 rounded"
                    />
                    <span className="text-xs text-indigo-100 leading-relaxed">
                      ♻️ Kembalikan nomor surat{' '}
                      <strong className="font-mono text-white">
                        {deleteBookingModal.booking.nomor_surat}
                      </strong>{' '}
                      ke antrean <strong>Pakai Ulang</strong> untuk pengajuan baru berikutnya
                    </span>
                  </label>
                  <p className="text-[11px] text-slate-400 pl-6">
                    {deleteBookingModal.recycleLetterNumber
                      ? 'Nomor ini akan otomatis diprioritaskan saat menyetujui pengajuan baru.'
                      : 'Jika tidak dicentang, nomor ini ditandai VOID (hangus permanen) di Buku Register.'}
                  </p>
                </div>
              )}

              <div>
                <div className="flex flex-wrap gap-1.5 mb-2.5">
                  {[
                    'Pembersihan data uji coba / dummy',
                    'Duplikat pengajuan dari pemohon yang sama',
                    'Arsip pengajuan batal / kedaluwarsa',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setDeleteBookingModal((prev) => (prev ? { ...prev, reason: preset } : null))
                      }
                      className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Alasan Penghapusan (Wajib min. 5 karakter)
                  </label>
                  <span
                    className={`text-[11px] font-mono ${
                      deleteBookingModal.reason.trim().length >= 5 ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {deleteBookingModal.reason.trim().length}/5 min.
                  </span>
                </div>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={deleteBookingModal.reason}
                  onChange={(e) =>
                    setDeleteBookingModal((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                  }
                  placeholder="Tuliskan alasan penghapusan untuk jejak audit..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteBookingModal(null)}
                  className="px-4 py-2 rounded-xl text-sm text-slate-300 hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={deletingBooking || deleteBookingModal.reason.trim().length < 5}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-red-600 hover:bg-red-500 text-white disabled:opacity-50"
                >
                  {deletingBooking ? 'Menghapus...' : 'Ya, Hapus Permanen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Buku Register Nomor Surat Modal */}
      {letterRegisterModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm">
          <div className="glass-card max-w-4xl w-full max-h-[88vh] rounded-2xl overflow-hidden flex flex-col border border-indigo-500/30 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  📖 Buku Register & Antrean Nomor Surat ({letterRegistry?.year || new Date().getFullYear()})
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Kelola nomor surat aktif, antrean pakai ulang dari arsip terhapus, dan nomor VOID permanen.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLetterRegisterModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {loadingLetterRegistry && !letterRegistry ? (
                <div className="py-10 text-center text-sm text-slate-400">Memuat Buku Register...</div>
              ) : letterRegistry ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800">
                      <p className="text-[11px] text-slate-400">Total Nomor</p>
                      <p className="text-lg font-bold text-white">{letterRegistry.summary.total}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                      <p className="text-[11px] text-emerald-300">Aktif Dipakai</p>
                      <p className="text-lg font-bold text-emerald-200">{letterRegistry.summary.active}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30">
                      <p className="text-[11px] text-indigo-300">Siap Pakai Ulang</p>
                      <p className="text-lg font-bold text-indigo-200">{letterRegistry.summary.reusable}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-800/70 border border-slate-700">
                      <p className="text-[11px] text-slate-400">VOID (Hangus)</p>
                      <p className="text-lg font-bold text-slate-200">{letterRegistry.summary.void}</p>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Nomor surat berikutnya saat Approve:{' '}
                      <strong className="font-mono text-white">
                        {letterRegistry.next_effective_nomor_surat}
                      </strong>{' '}
                      (
                      {letterRegistry.next_effective_source === 'reusable'
                        ? 'dari antrean Pakai Ulang'
                        : 'urutan counter baru'}
                      )
                    </span>
                    <button
                      type="button"
                      disabled={loadingLetterRegistry}
                      onClick={() => void fetchLetterRegistry()}
                      className="px-2.5 py-1 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-blue-100 border border-blue-500/30 disabled:opacity-50 cursor-pointer"
                    >
                      {loadingLetterRegistry ? '⏳ Menyegarkan...' : '🔄 Segarkan'}
                    </button>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-800">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-900/90 text-slate-400 border-b border-slate-800">
                          <th className="p-3">Urut</th>
                          <th className="p-3">Nomor Surat</th>
                          <th className="p-3">Status</th>
                          <th className="p-3">Pemegang / Riwayat</th>
                          <th className="p-3 text-right">Kontrol</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {letterRegistry.entries.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-6 text-center text-slate-500">
                              Belum ada nomor surat diterbitkan pada tahun {letterRegistry.year}.
                            </td>
                          </tr>
                        ) : (
                          letterRegistry.entries.map((entry) => (
                            <tr key={entry.id} className="hover:bg-slate-900/50">
                              <td className="p-3 font-mono text-slate-300">
                                {String(entry.sequence).padStart(3, '0')}
                              </td>
                              <td className="p-3 font-mono text-white">{entry.nomor_surat}</td>
                              <td className="p-3">
                                {entry.status === 'ACTIVE' ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                    AKTIF
                                  </span>
                                ) : entry.status === 'REUSABLE' ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-500/40">
                                    ♻️ PAKAI ULANG
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-700/60 text-slate-300 border border-slate-600">
                                    VOID
                                  </span>
                                )}
                              </td>
                              <td className="p-3 text-slate-300">
                                {entry.status === 'ACTIVE' && entry.active_booking ? (
                                  <div>
                                    <p className="font-medium text-white">
                                      {entry.active_booking.event_name}
                                    </p>
                                    <p className="text-[11px] font-mono text-slate-400">
                                      {entry.active_booking.booking_code} · {formatBookingStatusLabel(entry.active_booking.status)}
                                    </p>
                                  </div>
                                ) : (
                                  <div>
                                    <p className="text-slate-300">
                                      {entry.last_event_name || 'Slot nomor kosong / historis'}
                                      {entry.last_booking_code ? ` (${entry.last_booking_code})` : ''}
                                    </p>
                                    {entry.released_reason && (
                                      <p className="text-[11px] text-slate-500 mt-0.5">
                                        {entry.released_reason}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="p-3 text-right">
                                {entry.status === 'ACTIVE' ? (
                                  <span className="text-[11px] text-slate-500">Digunakan arsip</span>
                                ) : entry.status === 'REUSABLE' ? (
                                  <button
                                    type="button"
                                    disabled={updatingPoolId === entry.id}
                                    onClick={() => handleTogglePoolStatus(entry.id, 'VOID')}
                                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-red-950/70 text-slate-300 hover:text-red-300 border border-slate-700 disabled:opacity-50"
                                  >
                                    Hanguskan (VOID)
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={updatingPoolId === entry.id}
                                    onClick={() => handleTogglePoolStatus(entry.id, 'REUSABLE')}
                                    className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/35 text-indigo-200 border border-indigo-500/40 disabled:opacity-50"
                                  >
                                    ♻️ Aktifkan Pakai Ulang
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="py-8 text-center text-sm text-slate-400">
                  Gagal memuat data Register Nomor Surat.
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-700/60 bg-slate-900/70 flex justify-end">
              <button
                type="button"
                onClick={() => setLetterRegisterModalOpen(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-slate-800 hover:bg-slate-700 text-white"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
