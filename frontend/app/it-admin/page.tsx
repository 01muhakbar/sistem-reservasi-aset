'use client';
import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useBranding } from '../../contexts/BrandingContext';
import { useRouter } from 'next/navigation';
import { apiUrl } from '@/utils/api';
import { buildLoginRedirectUrl, getQueryParam, setQueryParams } from '@/utils/urlState';
import { normalizeWaPhone } from '../../utils/whatsappHelper';
import {
  INVENTORY_CATEGORIES,
  INVENTORY_UNIT_OPTIONS,
} from '../../utils/inventoryCategories';
import KycDocPreviewModal, { KycUserItem } from '../../components/KycDocPreviewModal';
import { APPLICANT_ROLES, getApplicantRoleConfig } from '../../utils/applicantRoles';

const STAFF_ROLE_LABELS: Record<string, string> = {
  kasubdit: 'Kasubdit Pengelola',
  pengelola: 'Pengelola Lapangan',
  it_admin: 'IT Admin',
  auditor: 'Auditor SPI',
};

const isApplicantRole = (role: string) =>
  APPLICANT_ROLES.some((r) => r.key === role);

const getUserRoleDisplayLabel = (role: string) => {
  if (STAFF_ROLE_LABELS[role]) return `${STAFF_ROLE_LABELS[role]} (${role})`;
  if (isApplicantRole(role)) return `${getApplicantRoleConfig(role).label} (${role})`;
  return role;
};

const getUserNameDisplayLabel = (role: string) =>
  isApplicantRole(role) ? getApplicantRoleConfig(role).nameLabel : 'Nama Lengkap';

const getUserDeptDisplayLabel = (role: string) =>
  isApplicantRole(role) ? getApplicantRoleConfig(role).deptLabel : 'Unit Kerja / Bagian';

const getKycBadgeStyle = (kycStatus: string) => {
  switch (kycStatus) {
    case 'VERIFIED':
      return { label: 'VERIFIED', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    case 'PENDING':
      return { label: 'PENDING', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    case 'REJECTED':
      return { label: 'REJECTED', cls: 'bg-red-500/15 text-red-300 border-red-500/30' };
    default:
      return { label: 'NONE', cls: 'bg-slate-800 text-slate-400 border-slate-700' };
  }
};

const ROLE_OPTIONS = [
  'mahasiswa',
  'fakultas',
  'internal_institusi',
  'umum_komersial',
  'pengelola',
  'kasubdit',
  'it_admin',
  'auditor',
];

const STAFF_CREATE_ROLES = ['kasubdit', 'pengelola', 'it_admin', 'auditor'];

export default function ItAdminPage() {
  const { user, isAuthenticated } = useAuth();
  const { updateSettings: updateBrandingContext } = useBranding();
  const router = useRouter();

  const [tab, setTab] = useState<'settings' | 'assets' | 'users' | 'audit'>(() => {
    const q = getQueryParam('tab');
    return q === 'users' || q === 'audit' || q === 'assets' ? q : 'settings';
  });
  const [settingsTab, setSettingsTab] = useState<'sop' | 'branding' | 'tata_naskah' | 'smtp'>(() => {
    const q = getQueryParam('sub');
    return q === 'branding' || q === 'tata_naskah' || q === 'smtp' ? q : 'sop';
  });

  const handleTabChange = (nextTab: 'settings' | 'assets' | 'users' | 'audit') => {
    setTab(nextTab);
    setQueryParams({
      tab: nextTab,
      sub: nextTab === 'settings' ? settingsTab : null,
    });
  };

  const handleSettingsSubTabChange = (nextSub: 'sop' | 'branding' | 'tata_naskah' | 'smtp') => {
    setSettingsTab(nextSub);
    setQueryParams({ tab: 'settings', sub: nextSub });
  };

  useEffect(() => {
    const syncFromNav = (e: Event) => {
      const detailUrl = (e as CustomEvent<string>).detail || window.location.search;
      const queryPart = detailUrl.includes('?') ? detailUrl.split('?')[1] : detailUrl;
      const params = new URLSearchParams(queryPart);
      const t = params.get('tab');
      const s = params.get('sub');
      if (t === 'settings' || t === 'assets' || t === 'users' || t === 'audit') {
        setTab(t);
      }
      if (s === 'sop' || s === 'branding' || s === 'tata_naskah' || s === 'smtp') {
        setSettingsTab(s);
      }
    };
    window.addEventListener('notifNavigate', syncFromNav);
    return () => window.removeEventListener('notifNavigate', syncFromNav);
  }, []);
  const [toast, setToast] = useState<{ show: boolean; message: string; type: 'success' | 'error' }>({
    show: false,
    message: '',
    type: 'success',
  });

  // Settings states
  const [sopText, setSopText] = useState('');
  const [savingSop, setSavingSop] = useState(false);
  const [brandingPrimary, setBrandingPrimary] = useState('Baruga');
  const [brandingSecondary, setBrandingSecondary] = useState('Reserve');
  const [brandingLogo, setBrandingLogo] = useState<File | null>(null);
  const [brandingPreviewLogo, setBrandingPreviewLogo] = useState<string | null>(null);
  const [brandingLogoError, setBrandingLogoError] = useState(false);
  const [resettingBrandingLogo, setResettingBrandingLogo] = useState(false);
  const [savingBranding, setSavingBranding] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const logoObjectUrlRef = useRef<string | null>(null);
  const [kodeKlasifikasi, setKodeKlasifikasi] = useState('UN.4.1.6.3/BRG.TA.03.06');
  const [savingKlasifikasi, setSavingKlasifikasi] = useState(false);
  const [adminWhatsappNumber, setAdminWhatsappNumber] = useState('');
  const [savingAdminWa, setSavingAdminWa] = useState(false);
  const [smtpConfig, setSmtpConfig] = useState({
    host: '',
    port: 465,
    secure: true,
    user: '',
    pass: '',
    from: '',
    has_password: false,
    source: 'none',
  });
  const [savingSmtp, setSavingSmtp] = useState(false);
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [testingSmtp, setTestingSmtp] = useState(false);

  // Assets (Venues & Inventories) states
  const [venuesList, setVenuesList] = useState<any[]>([]);
  const [inventoriesList, setInventoriesList] = useState<any[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [newVenue, setNewVenue] = useState({ name: '', capacity: 500, status: 'active' });
  const [creatingVenue, setCreatingVenue] = useState(false);
  const [newInventory, setNewInventory] = useState({
    item_name: '',
    category: 'MEBEL',
    unit: 'unit',
    venue_id: '',
    total_quantity: 10,
    status: 'available',
    maintenance_notes: '',
  });
  const [creatingInventory, setCreatingInventory] = useState(false);
  const [invDrafts, setInvDrafts] = useState<
    Record<
      string,
      {
        item_name: string;
        category: string;
        unit: string;
        venue_id: string;
        total_quantity: number;
        status: string;
        maintenance_notes: string;
      }
    >
  >({});
  const [invSearch, setInvSearch] = useState('');
  const [invCategoryFilter, setInvCategoryFilter] = useState('ALL');
  const [savingInvId, setSavingInvId] = useState<string | null>(null);
  const [deletingInvId, setDeletingInvId] = useState<string | null>(null);

  // User management states
  const [usersList, setUsersList] = useState<any[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userKycFilter, setUserKycFilter] = useState<'all' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'NONE'>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [kycPreviewUser, setKycPreviewUser] = useState<KycUserItem | null>(null);
  const [processingKycAction, setProcessingKycAction] = useState(false);
  const [rejectKycModal, setRejectKycModal] = useState<{ user: KycUserItem; reason: string } | null>(null);
  const [editUserModal, setEditUserModal] = useState<{
    user: any;
    name: string;
    department_or_faculty: string;
    role: string;
    kyc_status: string;
    reputation_flag: string;
    is_active: boolean;
  } | null>(null);
  const [savingUserEdit, setSavingUserEdit] = useState(false);
  const [resetPwdModal, setResetPwdModal] = useState<{ user: any; newPassword: string } | null>(null);
  const [resettingPwd, setResettingPwd] = useState(false);
  const [newStaff, setNewStaff] = useState({
    name: '',
    email: '',
    password: '',
    role: 'pengelola',
    department_or_faculty: '',
  });
  const [creatingStaff, setCreatingStaff] = useState(false);

  // Audit log states
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const [debouncedAuditSearch, setDebouncedAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [selectedAuditLog, setSelectedAuditLog] = useState<any | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast((prev) => ({ ...prev, show: false })), 3500);
  };

  useEffect(() => {
    if (!isAuthenticated) {
      router.push(buildLoginRedirectUrl('/staff/login'));
      return;
    }
    if (user?.role !== 'it_admin') {
      router.push(
        user?.role === 'kasubdit'
          ? '/admin'
          : user?.role === 'pengelola'
            ? '/pengelola/dashboard'
            : user?.role === 'auditor'
              ? '/executive'
              : '/user/dashboard'
      );
    }
  }, [isAuthenticated, user, router]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedAuditSearch(auditSearch), 300);
    return () => clearTimeout(timer);
  }, [auditSearch]);

  const fetchSettingsData = async () => {
    try {
      const [sopRes, brandRes, kodeRes, waRes, smtpRes] = await Promise.all([
        fetch(apiUrl('/api/settings/sop_text')),
        fetch(apiUrl('/api/settings'), { cache: 'no-store' }),
        fetch(apiUrl('/api/settings/kode_klasifikasi_surat')),
        fetch(apiUrl('/api/settings/admin_whatsapp_number')),
        fetch(apiUrl('/api/it-admin/smtp'), { credentials: 'include' }),
      ]);
      const sopJson = await sopRes.json();
      if (sopJson.data?.value) setSopText(sopJson.data.value);

      const brandJson = await brandRes.json();
      if (brandJson.data) {
        setBrandingPrimary(brandJson.data.brand_primary || 'Baruga');
        setBrandingSecondary(brandJson.data.brand_secondary || 'Reserve');
        setBrandingLogoError(false);
        setBrandingPreviewLogo(brandJson.data.brand_logo ? apiUrl(brandJson.data.brand_logo) : null);
      }

      const kodeJson = await kodeRes.json();
      if (kodeJson.data?.value) setKodeKlasifikasi(kodeJson.data.value);

      const waJson = await waRes.json().catch(() => ({}));
      if (waRes.ok && waJson.data?.value !== undefined) {
        setAdminWhatsappNumber(String(waJson.data.value || ''));
      }

      if (smtpRes.ok) {
        const smtpJson = await smtpRes.json();
        if (smtpJson.data) {
          setSmtpConfig((prev) => ({
            ...prev,
            host: smtpJson.data.host || '',
            port: smtpJson.data.port || 465,
            secure: smtpJson.data.secure ?? true,
            user: smtpJson.data.user || '',
            from: smtpJson.data.from || '',
            has_password: Boolean(smtpJson.data.has_password),
            source: smtpJson.data.source || 'none',
            pass: '',
          }));
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchAssets = async () => {
    setLoadingAssets(true);
    try {
      const [vRes, iRes] = await Promise.all([
        fetch(apiUrl('/api/it-admin/venues'), { credentials: 'include', cache: 'no-store' }),
        fetch(apiUrl('/api/it-admin/inventories'), { credentials: 'include', cache: 'no-store' }),
      ]);
      const vData = await vRes.json().catch(() => ({}));
      const iData = await iRes.json().catch(() => ({}));
      if (vRes.ok) setVenuesList(vData.data || []);
      else showToast(vData.error || 'Gagal memuat daftar fasilitas.', 'error');
      if (iRes.ok) {
        const items = iData.data || [];
        setInventoriesList(items);
        const draftMap: Record<
          string,
          {
            item_name: string;
            category: string;
            unit: string;
            venue_id: string;
            total_quantity: number;
            status: string;
            maintenance_notes: string;
          }
        > = {};
        for (const inv of items) {
          draftMap[inv.id] = {
            item_name: inv.item_name || '',
            category: inv.category || 'LAINNYA',
            unit: inv.unit || 'unit',
            venue_id: inv.venue_id || '',
            total_quantity: Number(inv.total_quantity ?? 0),
            status: inv.status || 'available',
            maintenance_notes: inv.maintenance_notes || '',
          };
        }
        setInvDrafts(draftMap);
      } else showToast(iData.error || 'Gagal memuat daftar inventaris.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan saat memuat aset.', 'error');
    }
    setLoadingAssets(false);
  };

  const fetchUsers = async () => {
    setLoadingUsers(true);
    try {
      const res = await fetch(apiUrl('/api/it-admin/users'), { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setUsersList(data.data || []);
      else showToast(data.error || 'Gagal memuat daftar pengguna.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan saat memuat pengguna.', 'error');
    }
    setLoadingUsers(false);
  };

  const fetchAuditLogs = async () => {
    setLoadingLogs(true);
    try {
      const query = new URLSearchParams({ limit: '100' });
      if (debouncedAuditSearch.trim()) query.append('search', debouncedAuditSearch.trim());
      if (auditActionFilter) query.append('action', auditActionFilter);
      const res = await fetch(apiUrl(`/api/reports/audit-logs?${query.toString()}`), {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setAuditLogs(data.data || []);
      else showToast(data.error || 'Gagal memuat audit log.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan saat memuat audit log.', 'error');
    }
    setLoadingLogs(false);
  };

  useEffect(() => {
    if (!isAuthenticated || user?.role !== 'it_admin') return;
    if (tab === 'settings') fetchSettingsData();
    if (tab === 'assets') fetchAssets();
    if (tab === 'users') fetchUsers();
    if (tab === 'audit') fetchAuditLogs();
  }, [tab, isAuthenticated, user, debouncedAuditSearch, auditActionFilter]);

  const handleSaveSop = async () => {
    setSavingSop(true);
    try {
      const res = await fetch(apiUrl('/api/settings/sop_text'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: sopText }),
        credentials: 'include',
      });
      if (res.ok) showToast('SOP berhasil diperbarui.');
      else showToast('Gagal memperbarui SOP.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingSop(false);
  };

  useEffect(() => {
    return () => {
      if (logoObjectUrlRef.current) {
        URL.revokeObjectURL(logoObjectUrlRef.current);
      }
    };
  }, []);

  const handleSelectBrandingLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowedExt = ['.png', '.svg', '.jpg', '.jpeg', '.webp'];
    const lowerName = file.name.toLowerCase();
    if (!allowedExt.some((ext) => lowerName.endsWith(ext))) {
      showToast('Format logo harus PNG, SVG, JPG, atau WebP.', 'error');
      e.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showToast('Ukuran logo maksimal 2 MB.', 'error');
      e.target.value = '';
      return;
    }

    if (logoObjectUrlRef.current) {
      URL.revokeObjectURL(logoObjectUrlRef.current);
    }
    const objectUrl = URL.createObjectURL(file);
    logoObjectUrlRef.current = objectUrl;
    setBrandingLogo(file);
    setBrandingLogoError(false);
    setBrandingPreviewLogo(objectUrl);
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBranding(true);
    try {
      const formData = new FormData();
      formData.append('brand_primary', brandingPrimary);
      formData.append('brand_secondary', brandingSecondary);
      if (brandingLogo) formData.append('file', brandingLogo);

      const res = await fetch(apiUrl('/api/settings/branding'), {
        method: 'PUT',
        credentials: 'include',
        body: formData,
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        const savedLogo = json.data?.brand_logo as string | undefined;
        if (savedLogo) {
          if (logoObjectUrlRef.current) {
            URL.revokeObjectURL(logoObjectUrlRef.current);
            logoObjectUrlRef.current = null;
          }
          setBrandingPreviewLogo(apiUrl(savedLogo));
          setBrandingLogoError(false);
        }
        setBrandingLogo(null);
        if (logoInputRef.current) {
          logoInputRef.current.value = '';
        }
        updateBrandingContext({
          brand_primary: brandingPrimary.trim() || 'Baruga',
          brand_secondary: brandingSecondary.trim() || 'Reserve',
          ...(savedLogo ? { brand_logo: savedLogo } : {}),
        });
        showToast('Jenama berhasil diperbarui!');
      } else {
        showToast(json.error || 'Gagal memperbarui identitas jenama.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingBranding(false);
  };

  const handleResetBrandingLogo = async () => {
    setResettingBrandingLogo(true);
    try {
      const res = await fetch(apiUrl('/api/settings/branding/logo'), {
        method: 'DELETE',
        credentials: 'include',
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        if (logoObjectUrlRef.current) {
          URL.revokeObjectURL(logoObjectUrlRef.current);
          logoObjectUrlRef.current = null;
        }
        setBrandingLogo(null);
        setBrandingPreviewLogo(null);
        setBrandingLogoError(false);
        if (logoInputRef.current) {
          logoInputRef.current.value = '';
        }
        updateBrandingContext({ brand_logo: '' });
        showToast('Logo dikembalikan ke badge inisial default.');
      } else {
        showToast(json.error || 'Gagal mereset logo jenama.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setResettingBrandingLogo(false);
  };

  const handleSaveKlasifikasi = async () => {
    setSavingKlasifikasi(true);
    try {
      const res = await fetch(apiUrl('/api/settings/kode_klasifikasi_surat'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: kodeKlasifikasi }),
        credentials: 'include',
      });
      if (res.ok) showToast('Kode klasifikasi berhasil disimpan.');
      else showToast('Gagal menyimpan kode klasifikasi.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingKlasifikasi(false);
  };

  const handleSaveAdminWhatsapp = async () => {
    setSavingAdminWa(true);
    try {
      const normalized = adminWhatsappNumber.trim() ? normalizeWaPhone(adminWhatsappNumber.trim()) : '';
      const res = await fetch(apiUrl('/api/settings/admin_whatsapp_number'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: normalized }),
        credentials: 'include',
      });
      if (res.ok) {
        setAdminWhatsappNumber(normalized);
        showToast('Nomor WhatsApp layanan admin berhasil disimpan.');
      } else {
        showToast('Gagal menyimpan nomor WhatsApp admin.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingAdminWa(false);
  };

  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSmtp(true);
    try {
      const res = await fetch(apiUrl('/api/it-admin/smtp'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          host: smtpConfig.host,
          port: Number(smtpConfig.port),
          secure: smtpConfig.secure,
          user: smtpConfig.user,
          pass: smtpConfig.pass,
          from: smtpConfig.from,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Konfigurasi SMTP berhasil disimpan.');
        setSmtpConfig((prev) => ({
          ...prev,
          pass: '',
          has_password: Boolean(data.data?.has_password),
          source: data.data?.source || 'database',
        }));
      } else {
        showToast(data.error || 'Gagal menyimpan konfigurasi SMTP.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingSmtp(false);
  };

  const handleTestSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingSmtp(true);
    try {
      const res = await fetch(apiUrl('/api/it-admin/test-smtp'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ to_email: smtpTestEmail }),
      });
      const data = await res.json();
      if (res.ok) showToast(data.message || 'Email uji SMTP berhasil dikirim.');
      else showToast(data.error || 'Gagal mengirim email uji SMTP.', 'error');
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setTestingSmtp(false);
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingStaff(true);
    try {
      const res = await fetch(apiUrl('/api/it-admin/users/staff'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(newStaff),
      });
      const data = await res.json();
      if (res.ok) {
        showToast('Akun staf berhasil dibuat.');
        setNewStaff({ name: '', email: '', password: '', role: 'pengelola', department_or_faculty: '' });
        fetchUsers();
      } else {
        showToast(data.error || 'Gagal membuat akun staf.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setCreatingStaff(false);
  };

  const handleUpdateUser = async (
    targetId: string,
    patch: {
      name?: string;
      role?: string;
      is_active?: boolean;
      department_or_faculty?: string | null;
      reputation_flag?: string;
      kyc_status?: string;
      kyc_reason?: string;
    }
  ): Promise<boolean> => {
    try {
      const res = await fetch(apiUrl(`/api/it-admin/users/${targetId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Akses pengguna diperbarui.');
        fetchUsers();
        return true;
      } else {
        showToast(data.error || 'Gagal memperbarui akses.', 'error');
        return false;
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
      return false;
    }
  };

  const handleSaveUserDetailEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUserModal) return;
    setSavingUserEdit(true);
    const isSelf = editUserModal.user.id === user?.id;
    const ok = await handleUpdateUser(editUserModal.user.id, {
      name: editUserModal.name,
      department_or_faculty: editUserModal.department_or_faculty,
      ...(!isSelf ? { role: editUserModal.role, is_active: editUserModal.is_active } : {}),
      kyc_status: editUserModal.kyc_status,
      reputation_flag: editUserModal.reputation_flag,
    });
    setSavingUserEdit(false);
    if (ok) setEditUserModal(null);
  };

  const handleVerifyKycFromModal = async (userId: string) => {
    setProcessingKycAction(true);
    const ok = await handleUpdateUser(userId, { kyc_status: 'VERIFIED' });
    setProcessingKycAction(false);
    if (ok) setKycPreviewUser(null);
  };

  const handleRejectKycSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectKycModal) return;
    setProcessingKycAction(true);
    const ok = await handleUpdateUser(rejectKycModal.user.id, {
      kyc_status: 'REJECTED',
      kyc_reason: rejectKycModal.reason.trim() || 'Dokumen identitas perlu diperbarui.',
    });
    setProcessingKycAction(false);
    if (ok) setRejectKycModal(null);
  };

  const handleResetUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPwdModal) return;
    setResettingPwd(true);
    try {
      const res = await fetch(apiUrl(`/api/it-admin/users/${resetPwdModal.user.id}/reset-password`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ new_password: resetPwdModal.newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Kata sandi pengguna berhasil direset.');
        setResetPwdModal(null);
      } else {
        showToast(data.error || 'Gagal mereset kata sandi.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setResettingPwd(false);
  };

  const handleCreateVenue = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingVenue(true);
    try {
      const res = await fetch(apiUrl('/api/it-admin/venues'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(newVenue),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Fasilitas baru berhasil ditambahkan.');
        setNewVenue({ name: '', capacity: 500, status: 'active' });
        fetchAssets();
      } else {
        showToast(data.error || 'Gagal menambah fasilitas.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setCreatingVenue(false);
  };

  const handleUpdateVenue = async (
    id: string,
    patch: { name?: string; capacity?: number; status?: string }
  ) => {
    try {
      const res = await fetch(apiUrl(`/api/it-admin/venues/${id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast('Data fasilitas diperbarui.');
        fetchAssets();
      } else {
        showToast(data.error || 'Gagal memperbarui fasilitas.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
  };

  const handleCreateInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingInventory(true);
    try {
      const payload = {
        ...newInventory,
        venue_id: newInventory.venue_id || null,
      };
      const res = await fetch(apiUrl('/api/it-admin/inventories'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Inventaris baru berhasil ditambahkan.');
        setNewInventory({
          item_name: '',
          category: 'MEBEL',
          unit: 'unit',
          venue_id: '',
          total_quantity: 10,
          status: 'available',
          maintenance_notes: '',
        });
        fetchAssets();
      } else {
        showToast(data.error || 'Gagal menambah inventaris.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setCreatingInventory(false);
  };

  const handleUpdateInventory = async (
    id: string,
    patch: {
      item_name?: string;
      category?: string;
      unit?: string;
      venue_id?: string | null;
      total_quantity?: number;
      status?: string;
      maintenance_notes?: string | null;
    }
  ) => {
    setSavingInvId(id);
    try {
      const res = await fetch(apiUrl(`/api/it-admin/inventories/${id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast('Data inventaris diperbarui.');
        await fetchAssets();
      } else {
        showToast(data.error || 'Gagal memperbarui inventaris.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setSavingInvId(null);
  };

  const handleDeleteInventory = async (inv: any) => {
    if (!window.confirm(`Hapus barang "${inv.item_name}" dari katalog inventaris?`)) return;
    setDeletingInvId(inv.id);
    try {
      const res = await fetch(apiUrl(`/api/it-admin/inventories/${inv.id}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(data.message || 'Barang inventaris berhasil dihapus.');
        await fetchAssets();
      } else {
        showToast(data.error || 'Gagal menghapus inventaris.', 'error');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan.', 'error');
    }
    setDeletingInvId(null);
  };

  const userKycCounts = {
    pending: usersList.filter((u) => u.kyc_status === 'PENDING').length,
    verified: usersList.filter((u) => u.kyc_status === 'VERIFIED').length,
    rejected: usersList.filter((u) => u.kyc_status === 'REJECTED').length,
    none: usersList.filter((u) => !u.kyc_status || u.kyc_status === 'NONE').length,
  };

  const filteredUsers = usersList.filter((u) => {
    const q = userSearch.trim().toLowerCase();
    const matchesQuery =
      !q ||
      [u.name, u.email, u.department_or_faculty, u.role].some(
        (field) => typeof field === 'string' && field.toLowerCase().includes(q)
      );
    const matchesRole = userRoleFilter === 'all' || u.role === userRoleFilter;
    const kycVal = u.kyc_status || 'NONE';
    const matchesKyc = userKycFilter === 'all' || kycVal === userKycFilter;
    const matchesStatus =
      userStatusFilter === 'all' ||
      (userStatusFilter === 'active' ? u.is_active : !u.is_active);
    return matchesQuery && matchesRole && matchesKyc && matchesStatus;
  });

  if (!isAuthenticated || user?.role !== 'it_admin') {
    return null;
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      {toast.show && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-5 py-3 rounded-xl shadow-2xl border text-sm font-medium ${
            toast.type === 'success'
              ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-300'
              : 'bg-red-950/90 border-red-500/40 text-red-300'
          }`}
        >
          {toast.message}
        </div>
      )}

      <div className="mb-8">
        <h1 className="text-3xl font-bold text-white mb-2">Portal IT Admin</h1>
        <p className="text-slate-400">
          Konfigurasi sistem, manajemen fasilitas & inventaris, akses staf/pengguna, serta pemantauan audit log.
        </p>
      </div>

      <div className="flex flex-wrap gap-3 mb-6">
        <button
          onClick={() => handleTabChange('settings')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${
            tab === 'settings' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
          }`}
        >
          Pengaturan Sistem
        </button>
        <button
          onClick={() => handleTabChange('assets')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${
            tab === 'assets' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
          }`}
        >
          Aset & Inventaris
        </button>
        <button
          onClick={() => handleTabChange('users')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${
            tab === 'users' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
          }`}
        >
          Manajemen Pengguna & Staf
        </button>
        <button
          onClick={() => handleTabChange('audit')}
          className={`px-4 py-2 rounded-lg font-medium transition-all ${
            tab === 'audit' ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
          }`}
        >
          Audit Log Tata Kelola
        </button>
      </div>

      {tab === 'settings' && (
        <div className="glass-card rounded-2xl p-6">
          <div className="flex gap-4 mb-6 border-b border-slate-700 pb-2">
            <button
              onClick={() => handleSettingsSubTabChange('sop')}
              className={`pb-2 font-bold ${settingsTab === 'sop' ? 'text-blue-400 border-b-2 border-blue-400' : 'text-slate-400 hover:text-white'}`}
            >
              Pengaturan SOP
            </button>
            <button
              onClick={() => handleSettingsSubTabChange('branding')}
              className={`pb-2 font-bold ${settingsTab === 'branding' ? 'text-blue-400 border-b-2 border-blue-400' : 'text-slate-400 hover:text-white'}`}
            >
              Identitas Jenama (Branding)
            </button>
            <button
              onClick={() => handleSettingsSubTabChange('tata_naskah')}
              className={`pb-2 font-bold ${settingsTab === 'tata_naskah' ? 'text-blue-400 border-b-2 border-blue-400' : 'text-slate-400 hover:text-white'}`}
            >
              Tata Naskah Dinas
            </button>
            <button
              onClick={() => handleSettingsSubTabChange('smtp')}
              className={`pb-2 font-bold ${settingsTab === 'smtp' ? 'text-blue-400 border-b-2 border-blue-400' : 'text-slate-400 hover:text-white'}`}
            >
              Konfigurasi & Uji SMTP
            </button>
          </div>

          {settingsTab === 'sop' && (
            <div>
              <textarea
                value={sopText}
                onChange={(e) => setSopText(e.target.value)}
                className="w-full h-80 bg-slate-900 border border-slate-700 rounded-xl p-4 text-slate-200 focus:ring-2 focus:ring-blue-500 mb-4"
                placeholder="Ketik SOP di sini (Markdown didukung)..."
              />
              <div className="flex justify-end">
                <button
                  onClick={handleSaveSop}
                  disabled={savingSop}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                >
                  {savingSop ? 'Menyimpan...' : 'Simpan SOP'}
                </button>
              </div>
            </div>
          )}

          {settingsTab === 'branding' && (
            <form onSubmit={handleSaveBranding} className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-slate-900/70 border border-slate-700/80">
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 shrink-0 rounded-2xl bg-slate-950/90 border border-slate-700 flex items-center justify-center overflow-hidden p-1.5 shadow-inner">
                    {brandingPreviewLogo && !brandingLogoError ? (
                      <img
                        src={brandingPreviewLogo}
                        alt="Logo Jenama"
                        onError={() => setBrandingLogoError(true)}
                        className="w-full h-full object-contain rounded-xl"
                      />
                    ) : (
                      <div className="w-full h-full rounded-xl premium-gradient flex items-center justify-center font-bold text-white text-sm tracking-wide">
                        {(brandingPrimary || 'BAR').substring(0, 3).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-white">Pratinjau Logo Jenama</div>
                    {brandingLogo ? (
                      <p className="text-xs text-amber-300">
                        File baru dipilih: <span className="font-medium">{brandingLogo.name}</span> — klik Simpan Branding untuk menerapkan.
                      </p>
                    ) : brandingPreviewLogo && !brandingLogoError ? (
                      <p className="text-xs text-emerald-400">
                        Logo aktif tersimpan di database (aman terhadap redeploy).
                      </p>
                    ) : brandingLogoError ? (
                      <p className="text-xs text-amber-300">
                        File logo lama tidak ditemukan; menampilkan badge inisial default. Silakan unggah ulang logo baru.
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400">
                        Menggunakan badge inisial default ({(brandingPrimary || 'BAR').substring(0, 3).toUpperCase()}).
                      </p>
                    )}
                  </div>
                </div>
                {(brandingPreviewLogo || brandingLogo) && (
                  <button
                    type="button"
                    onClick={handleResetBrandingLogo}
                    disabled={resettingBrandingLogo || savingBranding}
                    className="self-start sm:self-center shrink-0 px-3.5 py-2 rounded-xl border border-slate-600 hover:border-red-500/60 hover:bg-red-500/10 text-xs font-medium text-slate-300 hover:text-red-300 transition-colors disabled:opacity-50"
                  >
                    {resettingBrandingLogo ? 'Mereset...' : 'Reset ke Default'}
                  </button>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">Teks Jenama Utama</label>
                <input
                  type="text"
                  required
                  value={brandingPrimary}
                  onChange={(e) => setBrandingPrimary(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">Teks Jenama Sekunder</label>
                <input
                  type="text"
                  required
                  value={brandingSecondary}
                  onChange={(e) => setBrandingSecondary(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1.5">Logo Jenama (PNG/SVG/JPG/WebP)</label>
                <input
                  ref={logoInputRef}
                  id="branding-logo-input"
                  type="file"
                  accept=".png,.svg,.jpg,.jpeg,.webp"
                  onChange={handleSelectBrandingLogo}
                  className="sr-only"
                />
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900 border border-dashed border-slate-600 hover:border-blue-500/70 rounded-xl px-4 py-3 transition-colors">
                  <div className="flex items-center gap-3 min-w-0">
                    <label
                      htmlFor="branding-logo-input"
                      className="cursor-pointer shrink-0 px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-white transition-colors"
                    >
                      {brandingLogo ? 'Ganti File' : 'Pilih File Logo'}
                    </label>
                    <span className="text-xs text-slate-300 truncate">
                      {brandingLogo
                        ? `${brandingLogo.name} (${(brandingLogo.size / 1024).toFixed(1)} KB)`
                        : brandingPreviewLogo && !brandingLogoError
                          ? 'Logo tersimpan aktif — pilih file jika ingin mengganti'
                          : 'Belum ada file dipilih'}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    PNG / SVG / JPG / WebP • Maks. 2 MB • Rasio 1:1
                  </span>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingBranding || resettingBrandingLogo}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                >
                  {savingBranding ? 'Menyimpan...' : 'Simpan Branding'}
                </button>
              </div>
            </form>
          )}

          {settingsTab === 'tata_naskah' && (
            <div className="space-y-6">
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-2">Kode Klasifikasi Institusi</label>
                  <input
                    type="text"
                    value={kodeKlasifikasi}
                    onChange={(e) => setKodeKlasifikasi(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-white"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    onClick={handleSaveKlasifikasi}
                    disabled={savingKlasifikasi}
                    className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                  >
                    {savingKlasifikasi ? 'Menyimpan...' : 'Simpan Kode'}
                  </button>
                </div>
              </div>

              <div className="border-t border-slate-800 pt-6 space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-1">
                    Nomor WhatsApp Layanan Admin / Kasubdit
                  </label>
                  <p className="text-xs text-slate-400 mb-2">
                    Digunakan oleh tombol &quot;💬 Tanya Admin&quot; di Ruang Kerja Saya (`/user/dashboard`) agar pemohon dapat langsung menghubungi admin dengan template pesan otomatis.
                  </p>
                  <input
                    type="text"
                    value={adminWhatsappNumber}
                    onChange={(e) => setAdminWhatsappNumber(e.target.value)}
                    placeholder="Cth: 081234567890 atau 6281234567890"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-white"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveAdminWhatsapp}
                    disabled={savingAdminWa}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                  >
                    {savingAdminWa ? 'Menyimpan...' : 'Simpan Nomor WhatsApp Admin'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'smtp' && (
            <div className="space-y-8">
              <form onSubmit={handleSaveSmtp} className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-white">Pengaturan Server SMTP Email</h3>
                    <p className="text-slate-400 text-xs mt-1">
                      Simpan konfigurasi SMTP langsung di database (password dienkripsi AES-256-GCM) tanpa perlu redeploy Hostinger.
                    </p>
                  </div>
                  <span
                    className={`self-start px-3 py-1 rounded-full text-xs font-semibold ${
                      smtpConfig.source === 'database'
                        ? 'bg-green-500/15 text-green-400 border border-green-500/30'
                        : smtpConfig.source === 'env'
                          ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {smtpConfig.source === 'database'
                      ? 'Aktif: Database (Terenkripsi)'
                      : smtpConfig.source === 'env'
                        ? 'Aktif: Environment Hostinger'
                        : 'Belum Dikonfigurasi'}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setSmtpConfig((prev) => ({ ...prev, host: 'smtp.hostinger.com', port: 465, secure: true }))
                    }
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                  >
                    Preset Hostinger (smtp.hostinger.com:465)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSmtpConfig((prev) => ({ ...prev, host: 'smtp.gmail.com', port: 465, secure: true }))
                    }
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                  >
                    Preset Gmail (smtp.gmail.com:465)
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-slate-300 mb-1.5">SMTP Host</label>
                    <input
                      type="text"
                      required
                      value={smtpConfig.host}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, host: e.target.value })}
                      placeholder="smtp.hostinger.com"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-1.5">SMTP Port</label>
                    <input
                      type="number"
                      required
                      min={1}
                      max={65535}
                      value={smtpConfig.port}
                      onChange={(e) => {
                        const portVal = Number(e.target.value || 465);
                        setSmtpConfig({ ...smtpConfig, port: portVal, secure: portVal === 465 });
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-1.5">SMTP User (Email Pengirim)</label>
                    <input
                      type="email"
                      required
                      value={smtpConfig.user}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, user: e.target.value })}
                      placeholder="noreply@domainanda.com"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-1.5">
                      SMTP Password / App Password
                      {smtpConfig.has_password && (
                        <span className="ml-2 text-xs text-green-400 font-normal">(Tersimpan)</span>
                      )}
                    </label>
                    <input
                      type="password"
                      required={!smtpConfig.has_password}
                      value={smtpConfig.pass}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, pass: e.target.value })}
                      placeholder={
                        smtpConfig.has_password
                          ? 'Kosongkan jika tidak ingin mengubah password'
                          : 'Masukkan password email / app password'
                      }
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-1.5">Sender Header (SMTP From)</label>
                    <input
                      type="text"
                      value={smtpConfig.from}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, from: e.target.value })}
                      placeholder="Baruga Reserve <noreply@domainanda.com>"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                    />
                  </div>
                  <div className="flex items-center gap-3 pt-6">
                    <input
                      id="smtp_secure"
                      type="checkbox"
                      checked={smtpConfig.secure}
                      onChange={(e) => setSmtpConfig({ ...smtpConfig, secure: e.target.checked })}
                      className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-blue-500"
                    />
                    <label htmlFor="smtp_secure" className="text-sm text-slate-300 cursor-pointer">
                      Gunakan SSL/TLS (centang untuk port 465, matikan untuk port 587)
                    </label>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingSmtp}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50"
                  >
                    {savingSmtp ? 'Menyimpan...' : 'Simpan Konfigurasi SMTP'}
                  </button>
                </div>
              </form>

              <form onSubmit={handleTestSmtp} className="space-y-4 border-t border-slate-800 pt-6">
                <div>
                  <h3 className="text-base font-bold text-white">Uji Pengiriman Email</h3>
                  <p className="text-slate-400 text-xs mt-1">
                    Kirim email percobaan menggunakan konfigurasi SMTP aktif di atas untuk memastikan Lupa Kata Sandi berjalan lancar.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="email"
                    required
                    value={smtpTestEmail}
                    onChange={(e) => setSmtpTestEmail(e.target.value)}
                    placeholder="emailanda@gmail.com"
                    className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
                  />
                  <button
                    type="submit"
                    disabled={testingSmtp || !smtpTestEmail}
                    className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl font-medium disabled:opacity-50 shrink-0"
                  >
                    {testingSmtp ? 'Mengirim...' : 'Kirim Email Tes SMTP'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {tab === 'assets' && (
        <div className="space-y-8">
          {/* Manajemen Fasilitas / Gedung */}
          <div className="glass-card rounded-2xl p-6 space-y-5">
            <div>
              <h2 className="text-lg font-bold text-white">Manajemen Fasilitas & Gedung (Venues)</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Kelola ruangan/gedung yang dapat dipesan pengguna dan status pemeliharaannya.
              </p>
            </div>

            <form onSubmit={handleCreateVenue} className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <input
                type="text"
                required
                placeholder="Nama Fasilitas / Gedung"
                value={newVenue.name}
                onChange={(e) => setNewVenue({ ...newVenue, name: e.target.value })}
                className="md:col-span-2 bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <input
                type="number"
                required
                min={1}
                placeholder="Kapasitas"
                value={newVenue.capacity}
                onChange={(e) => setNewVenue({ ...newVenue, capacity: Number(e.target.value || 1) })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <button
                type="submit"
                disabled={creatingVenue}
                className="bg-blue-600 hover:bg-blue-500 text-white rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
              >
                {creatingVenue ? 'Menyimpan...' : '+ Tambah Fasilitas'}
              </button>
            </form>

            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-800/60 border-b border-slate-700">
                    <th className="p-3.5 text-slate-300">Nama Fasilitas</th>
                    <th className="p-3.5 text-slate-300">Kapasitas</th>
                    <th className="p-3.5 text-slate-300">Status</th>
                    <th className="p-3.5 text-slate-300">Riwayat Jadwal</th>
                    <th className="p-3.5 text-slate-300 text-right">Simpan Perubahan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {loadingAssets ? (
                    <tr><td colSpan={5} className="p-6 text-center text-slate-400">Memuat data fasilitas...</td></tr>
                  ) : venuesList.length === 0 ? (
                    <tr><td colSpan={5} className="p-6 text-center text-slate-500">Belum ada fasilitas terdaftar.</td></tr>
                  ) : venuesList.map((v) => (
                    <tr key={`${v.id}-${v.name}-${v.capacity}-${v.status}`} className="hover:bg-slate-800/30">
                      <td className="p-3.5">
                        <form
                          id={`venue-form-${v.id}`}
                          onSubmit={(e) => {
                            e.preventDefault();
                            const fd = new FormData(e.currentTarget);
                            handleUpdateVenue(v.id, {
                              name: String(fd.get('name') || v.name),
                              capacity: Number(fd.get('capacity') || v.capacity),
                            });
                          }}
                        >
                          <input
                            name="name"
                            type="text"
                            required
                            defaultValue={v.name}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-sm"
                          />
                        </form>
                      </td>
                      <td className="p-3.5">
                        <input
                          form={`venue-form-${v.id}`}
                          name="capacity"
                          type="number"
                          min={1}
                          required
                          defaultValue={v.capacity}
                          className="w-28 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-sm"
                        />
                      </td>
                      <td className="p-3.5">
                        <select
                          value={v.status}
                          onChange={(e) => handleUpdateVenue(v.id, { status: e.target.value })}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold border ${
                            v.status === 'active'
                              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                              : 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                          }`}
                        >
                          <option value="active">Aktif</option>
                          <option value="under_maintenance">Pemeliharaan</option>
                        </select>
                      </td>
                      <td className="p-3.5 text-xs text-slate-400">
                        {v._count?.schedules ?? 0} slot jadwal
                      </td>
                      <td className="p-3.5 text-right">
                        <button
                          type="submit"
                          form={`venue-form-${v.id}`}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-blue-600 text-xs font-medium text-white border border-slate-700 transition-colors"
                        >
                          Simpan
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Manajemen Inventaris Master */}
          <div className="glass-card rounded-2xl p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white">Manajemen Inventaris Master (Add-ons)</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Atur katalog barang, kategori, satuan, lokasi gedung, serta pantau stok yang sedang dialokasikan Pengelola Lapangan.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  placeholder="Cari nama barang..."
                  value={invSearch}
                  onChange={(e) => setInvSearch(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
                <select
                  value={invCategoryFilter}
                  onChange={(e) => setInvCategoryFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  <option value="ALL">Semua Kategori</option>
                  {INVENTORY_CATEGORIES.map((cat) => (
                    <option key={cat.key} value={cat.key}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <form
              onSubmit={handleCreateInventory}
              className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 rounded-xl bg-slate-900/50 border border-slate-800"
            >
              <div className="md:col-span-4">
                <label className="block text-[11px] font-medium text-slate-400 mb-1">Nama Barang</label>
                <input
                  type="text"
                  required
                  placeholder="Mis. Proyektor Epson 5000L"
                  value={newInventory.item_name}
                  onChange={(e) => setNewInventory({ ...newInventory, item_name: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-white text-sm"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-400 mb-1">Kategori</label>
                <select
                  value={newInventory.category}
                  onChange={(e) => setNewInventory({ ...newInventory, category: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-sm"
                >
                  {INVENTORY_CATEGORIES.map((cat) => (
                    <option key={cat.key} value={cat.key}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-400 mb-1">Lokasi Gedung</label>
                <select
                  value={newInventory.venue_id}
                  onChange={(e) => setNewInventory({ ...newInventory, venue_id: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-sm"
                >
                  <option value="">Gudang Pusat (Semua)</option>
                  {venuesList.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-1">
                <label className="block text-[11px] font-medium text-slate-400 mb-1">Satuan</label>
                <select
                  value={newInventory.unit}
                  onChange={(e) => setNewInventory({ ...newInventory, unit: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-white text-sm"
                >
                  {INVENTORY_UNIT_OPTIONS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-1">
                <label className="block text-[11px] font-medium text-slate-400 mb-1">Stok Total</label>
                <input
                  type="number"
                  required
                  min={0}
                  value={newInventory.total_quantity}
                  onChange={(e) =>
                    setNewInventory({ ...newInventory, total_quantity: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-sm"
                />
              </div>
              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={creatingInventory}
                  className="w-full bg-blue-600 hover:bg-blue-500 text-white rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50 transition-colors"
                >
                  {creatingInventory ? 'Menyimpan...' : '+ Tambah Barang'}
                </button>
              </div>
            </form>

            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-800/60 border-b border-slate-700">
                    <th className="p-3.5 text-slate-300">Nama Barang &amp; Catatan</th>
                    <th className="p-3.5 text-slate-300">Kategori &amp; Satuan</th>
                    <th className="p-3.5 text-slate-300">Lokasi</th>
                    <th className="p-3.5 text-slate-300">Stok &amp; Pemakaian Aktif</th>
                    <th className="p-3.5 text-slate-300">Status</th>
                    <th className="p-3.5 text-slate-300 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {loadingAssets ? (
                    <tr><td colSpan={6} className="p-6 text-center text-slate-400">Memuat data inventaris...</td></tr>
                  ) : inventoriesList.length === 0 ? (
                    <tr><td colSpan={6} className="p-6 text-center text-slate-500">Belum ada inventaris terdaftar.</td></tr>
                  ) : (
                    inventoriesList
                      .filter((inv) => {
                        const q = invSearch.trim().toLowerCase();
                        const matchSearch = !q || inv.item_name.toLowerCase().includes(q);
                        const matchCat = invCategoryFilter === 'ALL' || (inv.category || 'LAINNYA') === invCategoryFilter;
                        return matchSearch && matchCat;
                      })
                      .map((inv) => {
                        const draft = invDrafts[inv.id] || {
                          item_name: inv.item_name || '',
                          category: inv.category || 'LAINNYA',
                          unit: inv.unit || 'unit',
                          venue_id: inv.venue_id || '',
                          total_quantity: Number(inv.total_quantity ?? 0),
                          status: inv.status || 'available',
                          maintenance_notes: inv.maintenance_notes || '',
                        };
                        const isDirty =
                          draft.item_name !== (inv.item_name || '') ||
                          draft.category !== (inv.category || 'LAINNYA') ||
                          draft.unit !== (inv.unit || 'unit') ||
                          draft.venue_id !== (inv.venue_id || '') ||
                          draft.total_quantity !== Number(inv.total_quantity ?? 0) ||
                          draft.status !== (inv.status || 'available') ||
                          draft.maintenance_notes !== (inv.maintenance_notes || '');
                        const activeAllocated = Number(inv.active_allocated ?? 0);
                        const canDelete = Number(inv.total_allocated_ever ?? 0) === 0;

                        return (
                          <tr key={inv.id} className="hover:bg-slate-800/30 align-top">
                            <td className="p-3.5 space-y-1.5 min-w-[210px]">
                              <input
                                type="text"
                                required
                                value={draft.item_name}
                                onChange={(e) =>
                                  setInvDrafts((prev) => ({
                                    ...prev,
                                    [inv.id]: { ...draft, item_name: e.target.value },
                                  }))
                                }
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-sm"
                              />
                              <input
                                type="text"
                                placeholder="Catatan kondisi / pemeliharaan (opsional)..."
                                value={draft.maintenance_notes}
                                onChange={(e) =>
                                  setInvDrafts((prev) => ({
                                    ...prev,
                                    [inv.id]: { ...draft, maintenance_notes: e.target.value },
                                  }))
                                }
                                className="w-full bg-slate-950/60 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300 placeholder:text-slate-600"
                              />
                            </td>
                            <td className="p-3.5 space-y-1.5 min-w-[165px]">
                              <select
                                value={draft.category}
                                onChange={(e) =>
                                  setInvDrafts((prev) => ({
                                    ...prev,
                                    [inv.id]: { ...draft, category: e.target.value },
                                  }))
                                }
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                              >
                                {INVENTORY_CATEGORIES.map((cat) => (
                                  <option key={cat.key} value={cat.key}>
                                    {cat.label}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={draft.unit}
                                onChange={(e) =>
                                  setInvDrafts((prev) => ({
                                    ...prev,
                                    [inv.id]: { ...draft, unit: e.target.value },
                                  }))
                                }
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-300"
                              >
                                {INVENTORY_UNIT_OPTIONS.map((u) => (
                                  <option key={u} value={u}>
                                    Satuan: {u}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-3.5 min-w-[170px]">
                              <select
                                value={draft.venue_id}
                                onChange={(e) =>
                                  setInvDrafts((prev) => ({
                                    ...prev,
                                    [inv.id]: { ...draft, venue_id: e.target.value },
                                  }))
                                }
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                              >
                                <option value="">Gudang Pusat (Semua)</option>
                                {venuesList.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-3.5 min-w-[160px]">
                              <input
                                type="number"
                                min={activeAllocated}
                                required
                                value={draft.total_quantity}
                                onChange={(e) =>
                                  setInvDrafts((prev) => ({
                                    ...prev,
                                    [inv.id]: {
                                      ...draft,
                                      total_quantity: Math.max(0, Number(e.target.value) || 0),
                                    },
                                  }))
                                }
                                className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-sm"
                              />
                              <p className="text-[11px] text-slate-400 mt-1">
                                Dipakai aktif:{' '}
                                <span className={activeAllocated > 0 ? 'text-blue-300 font-semibold' : 'text-slate-400'}>
                                  {activeAllocated} {draft.unit}
                                </span>
                                {inv.upcoming_booking_count > 0 ? ` (${inv.upcoming_booking_count} jadwal)` : ''}
                              </p>
                            </td>
                            <td className="p-3.5">
                              <select
                                value={draft.status}
                                onChange={(e) =>
                                  setInvDrafts((prev) => ({
                                    ...prev,
                                    [inv.id]: { ...draft, status: e.target.value },
                                  }))
                                }
                                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold border ${
                                  draft.status === 'available'
                                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                                    : 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                                }`}
                              >
                                <option value="available">Tersedia</option>
                                <option value="maintenance">Pemeliharaan</option>
                              </select>
                            </td>
                            <td className="p-3.5 text-right space-y-1.5 min-w-[130px]">
                              {isDirty && (
                                <span className="block text-[10px] text-amber-300 font-medium">
                                  • Belum disimpan
                                </span>
                              )}
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingInvId === inv.id}
                                  onClick={() =>
                                    handleUpdateInventory(inv.id, {
                                      item_name: draft.item_name,
                                      category: draft.category,
                                      unit: draft.unit,
                                      venue_id: draft.venue_id || null,
                                      total_quantity: draft.total_quantity,
                                      status: draft.status,
                                      maintenance_notes: draft.maintenance_notes || null,
                                    })
                                  }
                                  className={`px-3 py-1.5 rounded-lg text-xs font-medium text-white border transition-colors disabled:opacity-50 ${
                                    isDirty
                                      ? 'bg-blue-600 hover:bg-blue-500 border-blue-500'
                                      : 'bg-slate-800 hover:bg-blue-600 border-slate-700'
                                  }`}
                                >
                                  {savingInvId === inv.id ? '...' : 'Simpan'}
                                </button>
                                <button
                                  type="button"
                                  disabled={!canDelete || deletingInvId === inv.id}
                                  title={
                                    canDelete
                                      ? 'Hapus barang dari katalog'
                                      : 'Sudah memiliki riwayat peminjaman — gunakan status Pemeliharaan'
                                  }
                                  onClick={() => handleDeleteInventory(inv)}
                                  className="px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-xs font-medium text-red-300 border border-red-500/30 transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
                                >
                                  Hapus
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-6">
          <form onSubmit={handleCreateStaff} className="glass-card rounded-2xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">Tambah Akun Staf Internal</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <input
                type="text"
                required
                placeholder="Nama Lengkap"
                value={newStaff.name}
                onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <input
                type="email"
                required
                placeholder="Email Staf"
                value={newStaff.email}
                onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Kata Sandi (min. 8 karakter)"
                value={newStaff.password}
                onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <select
                value={newStaff.role}
                onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              >
                {STAFF_CREATE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {getUserRoleDisplayLabel(r)}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Unit Kerja / Bagian"
                value={newStaff.department_or_faculty}
                onChange={(e) => setNewStaff({ ...newStaff, department_or_faculty: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-sm"
              />
              <button
                type="submit"
                disabled={creatingStaff}
                className="bg-blue-600 hover:bg-blue-500 text-white rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
              >
                {creatingStaff ? 'Membuat...' : '+ Tambah Staf'}
              </button>
            </div>
          </form>

          {/* Ringkasan KYC & Sinkronisasi Pendaftar */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { key: 'all' as const, label: 'Semua Akun', count: usersList.length, tone: 'border-slate-700 text-slate-200 bg-slate-900/70' },
              { key: 'PENDING' as const, label: 'Menunggu KYC', count: userKycCounts.pending, tone: 'border-amber-500/30 text-amber-300 bg-amber-500/10' },
              { key: 'VERIFIED' as const, label: 'KYC Verified', count: userKycCounts.verified, tone: 'border-emerald-500/30 text-emerald-300 bg-emerald-500/10' },
              { key: 'REJECTED' as const, label: 'KYC Ditolak', count: userKycCounts.rejected, tone: 'border-red-500/30 text-red-300 bg-red-500/10' },
              { key: 'NONE' as const, label: 'Staf / Non-KYC', count: userKycCounts.none, tone: 'border-slate-700 text-slate-400 bg-slate-900/40' },
            ].map((chip) => {
              const active = userKycFilter === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => setUserKycFilter(chip.key)}
                  className={`rounded-xl border px-3.5 py-2.5 text-left transition-all ${chip.tone} ${
                    active ? 'ring-2 ring-blue-500/70 shadow-lg shadow-blue-950/30' : 'opacity-85 hover:opacity-100'
                  }`}
                >
                  <div className="text-[11px] uppercase tracking-wider opacity-80">{chip.label}</div>
                  <div className="text-xl font-bold mt-0.5">{chip.count}</div>
                </button>
              );
            })}
          </div>

          {/* Filter & Search Users */}
          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">
                  Daftar Akun Pemohon & Staf ({filteredUsers.length} dari {usersList.length})
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Tersinkronisasi dengan pendaftaran publik (`/register-public`) dan hasil verifikasi Kasubdit (`/admin?view=kyc`).
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  placeholder="Cari nama, email, organisasi/unit..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white w-56"
                />
                <select
                  value={userRoleFilter}
                  onChange={(e) => setUserRoleFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="all">Semua Role</option>
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>{getUserRoleDisplayLabel(r)}</option>
                  ))}
                </select>
                <select
                  value={userKycFilter}
                  onChange={(e) => setUserKycFilter(e.target.value as 'all' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'NONE')}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="all">Semua Status KYC</option>
                  <option value="PENDING">Menunggu KYC (PENDING)</option>
                  <option value="VERIFIED">Terverifikasi (VERIFIED)</option>
                  <option value="REJECTED">Ditolak (REJECTED)</option>
                  <option value="NONE">Tanpa KYC (NONE)</option>
                </select>
                <select
                  value={userStatusFilter}
                  onChange={(e) => setUserStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="all">Semua Status</option>
                  <option value="active">Aktif</option>
                  <option value="inactive">Nonaktif</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-800/50 border-b border-slate-700">
                    <th className="p-4 text-slate-300">Identitas & Organisasi / Unit</th>
                    <th className="p-4 text-slate-300">Email & Daftar</th>
                    <th className="p-4 text-slate-300">Role</th>
                    <th className="p-4 text-slate-300">KYC & Berkas</th>
                    <th className="p-4 text-slate-300">Reputasi</th>
                    <th className="p-4 text-slate-300">Status</th>
                    <th className="p-4 text-slate-300">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {loadingUsers ? (
                    <tr><td colSpan={7} className="p-6 text-center text-slate-400">Memuat data pengguna...</td></tr>
                  ) : filteredUsers.length === 0 ? (
                    <tr><td colSpan={7} className="p-6 text-center text-slate-500">Tidak ada pengguna yang sesuai filter.</td></tr>
                  ) : filteredUsers.map((u) => {
                    const kycBadge = getKycBadgeStyle(u.kyc_status);
                    const applicant = isApplicantRole(u.role);
                    const roleCfg = applicant ? getApplicantRoleConfig(u.role) : null;
                    return (
                    <tr key={u.id} className="hover:bg-slate-800/30 align-top">
                      <td className="p-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-white">{u.name}</span>
                          {roleCfg ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/30">
                              {roleCfg.shortLabel}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/15 text-purple-300 border border-purple-500/30">
                              {STAFF_ROLE_LABELS[u.role] || u.role}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 mt-1">
                          <span className="text-slate-500">{getUserDeptDisplayLabel(u.role)}: </span>
                          {u.department_or_faculty ? (
                            <span className="text-slate-300">{u.department_or_faculty}</span>
                          ) : (
                            <span className="italic text-slate-500">Belum diisi</span>
                          )}
                        </div>
                      </td>
                      <td className="p-4 text-slate-400 text-xs">
                        <div className="text-slate-300">{u.email}</div>
                        {u.created_at && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Daftar: {new Date(u.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                          </div>
                        )}
                      </td>
                      <td className="p-4">
                        <select
                          value={u.role}
                          disabled={u.id === user.id}
                          onChange={(e) => handleUpdateUser(u.id, { role: e.target.value })}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white disabled:opacity-50 max-w-[180px]"
                        >
                          {ROLE_OPTIONS.map((r) => (
                            <option key={r} value={r}>{getUserRoleDisplayLabel(r)}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-4 text-xs">
                        <div className="flex flex-col items-start gap-1.5">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${kycBadge.cls}`}>
                            {kycBadge.label}
                          </span>
                          {u.identity_doc_url ? (
                            <button
                              type="button"
                              onClick={() => setKycPreviewUser(u)}
                              className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-[11px] font-medium whitespace-nowrap"
                            >
                              Tinjau Dokumen ({u.identity_doc_type === 'pdf' ? 'PDF' : 'Img'})
                            </button>
                          ) : applicant ? (
                            <span className="text-[11px] text-slate-500 italic">Belum ada dokumen</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="p-4">
                        <select
                          value={u.reputation_flag || 'clear'}
                          onChange={(e) => handleUpdateUser(u.id, { reputation_flag: e.target.value })}
                          className={`border rounded-lg px-2 py-1 text-xs font-medium ${
                            u.reputation_flag === 'blacklisted'
                              ? 'bg-red-950/60 border-red-500/40 text-red-300'
                              : u.reputation_flag === 'warning'
                                ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                                : 'bg-slate-900 border-slate-700 text-slate-300'
                          }`}
                        >
                          <option value="clear">clear</option>
                          <option value="warning">warning</option>
                          <option value="blacklisted">blacklisted</option>
                        </select>
                      </td>
                      <td className="p-4">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${u.is_active ? 'bg-green-500/15 text-green-400' : 'bg-red-500/15 text-red-400'}`}>
                          {u.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setEditUserModal({
                                user: u,
                                name: u.name || '',
                                department_or_faculty: u.department_or_faculty || '',
                                role: u.role || 'umum_komersial',
                                kyc_status: u.kyc_status || 'NONE',
                                reputation_flag: u.reputation_flag || 'clear',
                                is_active: Boolean(u.is_active),
                              })
                            }
                            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30"
                          >
                            Kelola
                          </button>
                          <button
                            type="button"
                            disabled={u.id === user.id}
                            onClick={() => handleUpdateUser(u.id, { is_active: !u.is_active })}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
                          >
                            {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setResetPwdModal({ user: u, newPassword: '' })}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/25"
                          >
                            Reset Sandi
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <h2 className="text-base font-bold text-white">Log Aktivitas Tata Kelola (100 Terbaru)</h2>
            <div className="flex flex-wrap gap-2">
              <select
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="">Semua Aksi</option>
                {[
                  'APPROVE_BOOKING',
                  'REJECT_BOOKING',
                  'REVOKE_BOOKING',
                  'UPDATE_BOOKING_ADMIN',
                  'DELETE_BOOKING',
                  'CANCEL_BOOKING_BY_USER',
                  'DELETE_BOOKING_BY_USER',
                  'APPROVE_KYC',
                  'REJECT_KYC',
                  'RESUBMIT_KYC',
                  'INIT_BAP',
                  'SIGN_BAP',
                  'CREATE_STAFF_ACCOUNT',
                  'UPDATE_USER_ACCESS',
                  'RESET_USER_PASSWORD',
                  'CREATE_VENUE',
                  'UPDATE_VENUE',
                  'CREATE_INVENTORY',
                  'UPDATE_INVENTORY',
                  'DELETE_INVENTORY',
                  'REPORT_INVENTORY_CONDITION',
                  'UPDATE_SMTP_CONFIG',
                  'TEST_SMTP',
                ].map((act) => (
                  <option key={act} value={act}>{act}</option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Cari aktor, entitas, ID, IP..."
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white w-56"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-800/50 border-b border-slate-700">
                  <th className="p-4 text-slate-300">Waktu (WITA)</th>
                  <th className="p-4 text-slate-300">Aktor</th>
                  <th className="p-4 text-slate-300">Aksi</th>
                  <th className="p-4 text-slate-300">Target</th>
                  <th className="p-4 text-slate-300">IP</th>
                  <th className="p-4 text-slate-300 text-right">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {loadingLogs ? (
                  <tr><td colSpan={6} className="p-6 text-center text-slate-400">Memuat audit log...</td></tr>
                ) : auditLogs.length === 0 ? (
                  <tr><td colSpan={6} className="p-6 text-center text-slate-500">Belum ada catatan audit log.</td></tr>
                ) : auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="p-4 text-slate-400 whitespace-nowrap text-xs">
                      {new Date(log.created_at).toLocaleString('id-ID', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                        timeZone: 'Asia/Makassar',
                      })}{' '}
                      WITA
                    </td>
                    <td className="p-4 text-white">
                      <div>{log.actor?.name}</div>
                      <div className="text-xs text-slate-400">{log.actor?.email} ({log.actor?.role})</div>
                    </td>
                    <td className="p-4 font-mono text-xs text-blue-300">{log.action}</td>
                    <td className="p-4 text-slate-300 text-xs font-mono">{log.target_entity}: {log.target_id}</td>
                    <td className="p-4 text-slate-400 text-xs">{log.ip_address || '-'}</td>
                    <td className="p-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedAuditLog(log)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700"
                      >
                        Lihat Diff
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetPwdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-card max-w-md w-full rounded-2xl overflow-hidden border border-slate-700 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80">
              <h3 className="text-lg font-bold text-white">Reset Kata Sandi Pengguna</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {resetPwdModal.user.name} ({resetPwdModal.user.email})
              </p>
            </div>
            <form onSubmit={handleResetUserPassword} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                  Kata Sandi Baru (min. 8 karakter)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetPwdModal.newPassword}
                  onChange={(e) =>
                    setResetPwdModal((prev) => (prev ? { ...prev, newPassword: e.target.value } : null))
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-white"
                  placeholder="Masukkan kata sandi baru..."
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetPwdModal(null)}
                  className="px-4 py-2 rounded-xl text-sm text-slate-300 hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={resettingPwd || resetPwdModal.newPassword.length < 8}
                  className="bg-blue-600 hover:bg-blue-500 px-5 py-2 rounded-xl text-sm font-semibold text-white disabled:opacity-50"
                >
                  {resettingPwd ? 'Menyimpan...' : 'Simpan Kata Sandi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Audit Detail Diff Modal */}
      {selectedAuditLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-card max-w-2xl w-full rounded-2xl overflow-hidden border border-slate-700 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex justify-between items-center">
              <div>
                <h3 className="text-lg font-bold text-white">Detail Perubahan Audit</h3>
                <p className="text-xs font-mono text-blue-300 mt-0.5">
                  {selectedAuditLog.action} · {selectedAuditLog.target_entity}: {selectedAuditLog.target_id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAuditLog(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>
            <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 max-h-[70vh] overflow-y-auto text-xs">
              <div>
                <span className="block font-semibold text-slate-400 mb-1.5">Nilai Sebelumnya (`old_value`)</span>
                <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 overflow-x-auto">
                  {selectedAuditLog.old_value ? JSON.stringify(selectedAuditLog.old_value, null, 2) : '—'}
                </pre>
              </div>
              <div>
                <span className="block font-semibold text-emerald-400 mb-1.5">Nilai Baru (`new_value`)</span>
                <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-emerald-200 overflow-x-auto">
                  {selectedAuditLog.new_value ? JSON.stringify(selectedAuditLog.new_value, null, 2) : '—'}
                </pre>
              </div>
            </div>
            <div className="p-4 border-t border-slate-700/50 bg-slate-900/60 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedAuditLog(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-medium text-white"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Detail Akun & Sinkronisasi KYC Modal */}
      {editUserModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-card max-w-xl w-full rounded-2xl overflow-hidden border border-slate-700 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-white">Kelola Detail Pengguna & KYC</h3>
                <p className="text-xs text-slate-400 mt-0.5">{editUserModal.user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditUserModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveUserDetailEdit} className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {getUserNameDisplayLabel(editUserModal.role)}
                </label>
                <input
                  type="text"
                  required
                  value={editUserModal.name}
                  onChange={(e) =>
                    setEditUserModal((prev) => (prev ? { ...prev, name: e.target.value } : null))
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {getUserDeptDisplayLabel(editUserModal.role)}
                </label>
                <input
                  type="text"
                  value={editUserModal.department_or_faculty}
                  onChange={(e) =>
                    setEditUserModal((prev) =>
                      prev ? { ...prev, department_or_faculty: e.target.value } : null
                    )
                  }
                  placeholder={
                    isApplicantRole(editUserModal.role)
                      ? getApplicantRoleConfig(editUserModal.role).deptPlaceholder
                      : 'Contoh: Manajemen Fasilitas'
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Role Akun</label>
                  <select
                    value={editUserModal.role}
                    disabled={editUserModal.user.id === user.id}
                    onChange={(e) =>
                      setEditUserModal((prev) => (prev ? { ...prev, role: e.target.value } : null))
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white disabled:opacity-50"
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {getUserRoleDisplayLabel(r)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Status Verifikasi KYC</label>
                  <select
                    value={editUserModal.kyc_status}
                    onChange={(e) =>
                      setEditUserModal((prev) => (prev ? { ...prev, kyc_status: e.target.value } : null))
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white"
                  >
                    <option value="NONE">NONE (Tanpa KYC)</option>
                    <option value="PENDING">PENDING (Menunggu Verifikasi)</option>
                    <option value="VERIFIED">VERIFIED (Disetujui)</option>
                    <option value="REJECTED">REJECTED (Ditolak)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Flag Reputasi</label>
                  <select
                    value={editUserModal.reputation_flag}
                    onChange={(e) =>
                      setEditUserModal((prev) =>
                        prev ? { ...prev, reputation_flag: e.target.value } : null
                      )
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white"
                  >
                    <option value="clear">clear</option>
                    <option value="warning">warning</option>
                    <option value="blacklisted">blacklisted</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Status Login Akun</label>
                  <select
                    value={editUserModal.is_active ? 'active' : 'inactive'}
                    disabled={editUserModal.user.id === user.id}
                    onChange={(e) =>
                      setEditUserModal((prev) =>
                        prev ? { ...prev, is_active: e.target.value === 'active' } : null
                      )
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white disabled:opacity-50"
                  >
                    <option value="active">Aktif (Dapat Login)</option>
                    <option value="inactive">Nonaktif (Diblokir)</option>
                  </select>
                </div>
              </div>

              {editUserModal.user.identity_doc_url && (
                <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-3">
                  <div className="text-xs text-slate-300">
                    <div className="font-semibold text-white">Dokumen Identitas Terlampir</div>
                    <div className="text-slate-400 mt-0.5">
                      {isApplicantRole(editUserModal.role)
                        ? getApplicantRoleConfig(editUserModal.role).docLabel
                        : 'Dokumen Legalitas / Identitas'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const target = editUserModal.user;
                      setEditUserModal(null);
                      setKycPreviewUser(target);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/30 text-xs font-semibold shrink-0"
                  >
                    Tinjau Dokumen
                  </button>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditUserModal(null)}
                  className="px-4 py-2 rounded-xl text-sm text-slate-300 hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingUserEdit}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                >
                  {savingUserEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Preview Dokumen KYC Modal */}
      {kycPreviewUser && (
        <KycDocPreviewModal
          user={kycPreviewUser}
          processing={processingKycAction}
          onClose={() => setKycPreviewUser(null)}
          onVerify={handleVerifyKycFromModal}
          onRequestReject={(u) => {
            setKycPreviewUser(null);
            setRejectKycModal({ user: u, reason: '' });
          }}
        />
      )}

      {/* Modal Alasan Penolakan KYC */}
      {rejectKycModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-card max-w-md w-full rounded-2xl overflow-hidden border border-red-500/30 shadow-2xl">
            <div className="p-5 border-b border-slate-700/60 bg-slate-900/80">
              <h3 className="text-lg font-bold text-red-400">Tolak Verifikasi KYC</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {rejectKycModal.user.name} ({rejectKycModal.user.email})
              </p>
            </div>
            <form onSubmit={handleRejectKycSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1.5">
                  Alasan Penolakan (dikirim ke pendaftar)
                </label>
                <textarea
                  rows={3}
                  required
                  value={rejectKycModal.reason}
                  onChange={(e) =>
                    setRejectKycModal((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                  }
                  placeholder="Contoh: Dokumen KTM buram atau Surat Tugas belum ditandatangani..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-white"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectKycModal(null)}
                  className="px-4 py-2 rounded-xl text-sm text-slate-300 hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={processingKycAction || !rejectKycModal.reason.trim()}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-red-600 hover:bg-red-500 text-white disabled:opacity-50"
                >
                  {processingKycAction ? 'Memproses...' : 'Tolak KYC'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
