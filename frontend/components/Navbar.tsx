'use client';
import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '../contexts/AuthContext';
import { useBranding } from '../contexts/BrandingContext';
import { apiUrl } from '@/utils/api';

function formatNotifTime(value?: string): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  return `${d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', timeZone: 'Asia/Makassar' })} · ${d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Makassar' })} WITA`;
}

function NotificationBell({ userId }: { userId?: string }) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const router = useRouter();
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!userId) return;

    fetch(apiUrl('/api/notifications'), { credentials: 'include', cache: 'no-store' })
      .then(res => res.json())
      .then(data => {
        if (data.data) {
          setNotifications(data.data);
          setUnreadCount(data.data.filter((n: any) => !n.is_read).length);
        }
      })
      .catch(err => console.error(err));

    const eventSource = new EventSource(apiUrl('/api/notifications/stream'), { withCredentials: true });
    
    eventSource.onmessage = (event) => {
      try {
        const notif = JSON.parse(event.data);
        if (notif.connected) return;
        setNotifications(prev => [notif, ...prev.filter(p => p.id !== notif.id)]);
        setUnreadCount(prev => prev + 1);

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('systemDataUpdated'));
        }
      } catch (e) {
        console.error(e);
      }
    };

    return () => eventSource.close();
  }, [userId]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleRead = async (notif: any) => {
    try {
      if (!notif.is_read) {
        await fetch(apiUrl(`/api/notifications/${notif.id}/read`), {
          method: 'PATCH',
          credentials: 'include'
        });
        setNotifications(prev => prev.map(n => n.id === notif.id ? { ...n, is_read: true } : n));
        setUnreadCount(prev => Math.max(0, prev - 1));
      }
      setOpen(false);
      if (notif.action_url) {
        router.push(notif.action_url);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('notifNavigate', { detail: notif.action_url }));
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string, isRead: boolean) => {
    e.stopPropagation();
    try {
      await fetch(apiUrl(`/api/notifications/${id}`), {
        method: 'DELETE',
        credentials: 'include'
      });
      setNotifications(prev => prev.filter(n => n.id !== id));
      if (!isRead) {
        setUnreadCount(prev => Math.max(0, prev - 1));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    setUnreadCount(0);
    setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    try {
      await fetch(apiUrl('/api/notifications/read-all'), {
        method: 'PATCH',
        credentials: 'include'
      });
    } catch (e) {
      console.error(e);
    }
  };

  const handleClearRead = async () => {
    const readCount = notifications.filter(n => n.is_read).length;
    if (readCount === 0) return;
    setNotifications(prev => prev.filter(n => !n.is_read));
    try {
      await fetch(apiUrl('/api/notifications/clear-read'), {
        method: 'DELETE',
        credentials: 'include'
      });
    } catch (e) {
      console.error(e);
    }
  };

  const visibleNotifications =
    filterMode === 'unread' ? notifications.filter(n => !n.is_read) : notifications;
  const hasReadItems = notifications.some(n => n.is_read);

  return (
    <div className="relative" ref={dropdownRef}>
      <button 
        type="button"
        onClick={() => setOpen(prev => !prev)} 
        className="relative p-2 text-slate-300 hover:text-white transition-colors rounded-full hover:bg-slate-800 focus:outline-none"
        aria-label="Notifikasi"
      >
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"></path></svg>
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 w-4 h-4 bg-red-500 text-white text-[10px] font-bold flex items-center justify-center rounded-full border-2 border-slate-900 shadow-[0_0_8px_rgba(239,68,68,0.6)]">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-1.5rem)] bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-hidden z-50">
          <div className="p-3 border-b border-slate-700 bg-slate-900/70 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">Notifikasi</h3>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-[11px] font-medium text-blue-400 hover:text-blue-300 transition-colors"
                  >
                    Tandai Dibaca
                  </button>
                )}
                {hasReadItems && (
                  <button
                    type="button"
                    onClick={handleClearRead}
                    className="text-[11px] font-medium text-slate-400 hover:text-red-300 transition-colors"
                  >
                    Bersihkan
                  </button>
                )}
              </div>
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                  filterMode === 'all' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                Semua ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('unread')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                  filterMode === 'unread' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                Belum Dibaca ({unreadCount})
              </button>
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto custom-scrollbar">
            {visibleNotifications.length === 0 ? (
              <div className="p-5 text-center text-slate-400 text-sm">
                {filterMode === 'unread' ? 'Semua notifikasi sudah dibaca.' : 'Tidak ada notifikasi baru.'}
              </div>
            ) : (
              visibleNotifications.map((n) => (
                <div 
                  key={n.id} 
                  onClick={() => handleRead(n)}
                  className={`p-3.5 border-b border-slate-700/50 hover:bg-slate-700/50 cursor-pointer transition-colors ${!n.is_read ? 'bg-slate-800/95' : 'bg-slate-900/35 opacity-85'}`}
                >
                  <div className="flex justify-between items-start mb-1 gap-2">
                    <span className={`text-sm font-medium leading-snug ${n.urgency === 'HIGH' ? 'text-red-400' : n.urgency === 'MEDIUM' ? 'text-yellow-400' : 'text-blue-400'}`}>{n.title}</span>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {!n.is_read && <span className="w-2 h-2 rounded-full bg-blue-500"></span>}
                      <button 
                        type="button"
                        onClick={(e) => handleDelete(e, n.id, n.is_read)}
                        className="text-slate-500 hover:text-red-400 transition-colors p-1 rounded hover:bg-slate-700/50"
                        title="Hapus Notifikasi"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{n.message}</p>
                  {n.created_at && (
                    <span className="block text-[10px] text-slate-500 mt-1.5">
                      {formatNotifTime(n.created_at)}
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function Navbar() {
  const { user, isAuthenticated, logout } = useAuth();
  const { settings } = useBranding();
  const pathname = usePathname();
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);
  const [openMenuPath, setOpenMenuPath] = useState<string | null>(null);
  const headerRef = useRef<HTMLElement>(null);

  const logoLoadError = Boolean(settings.brand_logo && failedLogoSrc === settings.brand_logo);
  const mobileMenuOpen = openMenuPath === pathname;

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuPath(null);
    };
    const handleOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenMenuPath(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [mobileMenuOpen]);

  const isStaffRole = Boolean(
    isAuthenticated && ['pengelola', 'kasubdit', 'it_admin', 'auditor'].includes(user?.role || '')
  );

  const navItems: Array<{ href: string; label: string }> = [
    { href: '/', label: 'Kalender' },
    ...(!isStaffRole ? [{ href: '/booking', label: 'Pengajuan' }] : []),
    ...(isAuthenticated && user?.role === 'kasubdit' ? [{ href: '/admin', label: 'Dashboard Kasubdit' }] : []),
    ...(isAuthenticated && user?.role === 'pengelola' ? [{ href: '/pengelola/dashboard', label: 'Dashboard Pengelola' }] : []),
    ...(isAuthenticated && user?.role === 'it_admin' ? [{ href: '/it-admin', label: 'Portal IT Admin' }] : []),
    ...(isAuthenticated && user?.role === 'auditor' ? [{ href: '/executive', label: 'Dashboard Eksekutif' }] : []),
    ...(isAuthenticated && ['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial'].includes(user?.role || '')
      ? [{ href: '/user/dashboard', label: 'Ruang Kerja Saya' }]
      : []),
  ];

  const isLinkActive = (href: string) => {
    if (href === '/') return pathname === '/';
    return pathname === href || pathname?.startsWith(`${href}/`);
  };

  return (
    <header ref={headerRef} suppressHydrationWarning className="glass-card sticky top-0 z-50 border-b border-slate-700">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
        <Link
          href="/"
          className="flex items-center gap-2.5 sm:gap-3 min-w-0 group focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-xl"
        >
          {settings.brand_logo && !logoLoadError ? (
            <img
              src={apiUrl(settings.brand_logo)}
              alt={`${settings.brand_primary} Logo`}
              onError={() => setFailedLogoSrc(settings.brand_logo || null)}
              className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 object-contain rounded-full bg-slate-900/70 border border-slate-700/60 p-0.5 shadow-lg group-hover:border-blue-500/50 transition-colors"
            />
          ) : (
            <div className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-full premium-gradient flex items-center justify-center text-sm font-bold shadow-lg">
              {settings.brand_primary.substring(0, 3).toUpperCase()}
            </div>
          )}
          <span className="text-base sm:text-xl font-bold tracking-tight truncate">
            {settings.brand_primary} <span className="premium-text-gradient">{settings.brand_secondary}</span>
          </span>
        </Link>

        <nav className="hidden md:flex space-x-6 lg:space-x-8 items-center" aria-label="Navigasi Utama">
          {navItems.map((item) => {
            const active = isLinkActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`text-sm font-medium transition-colors relative py-1 ${
                  active ? 'text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute left-0 right-0 -bottom-1 h-0.5 rounded-full bg-blue-400" />
                )}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {isAuthenticated ? (
            <div className="flex items-center gap-2 sm:gap-3">
              <NotificationBell userId={user?.id} />
              <span className="text-sm text-slate-400 hidden lg:block">Halo, {user?.name.split(' ')[0]}</span>
              <button
                type="button"
                onClick={logout}
                className="bg-red-500/10 text-red-400 border border-red-500/25 px-3 sm:px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium hover:bg-red-500 hover:text-white transition-colors cursor-pointer"
              >
                Keluar
              </button>
            </div>
          ) : pathname === '/login' ? (
            <Link
              href="/register-public"
              className="bg-slate-800 hover:bg-slate-700 text-white border border-slate-600/80 px-4 sm:px-5 py-2 rounded-full text-xs sm:text-sm font-medium transition-colors inline-block"
            >
              Daftar Akun
            </Link>
          ) : pathname === '/staff/login' ? (
            <Link
              href="/login"
              className="bg-slate-800 hover:bg-slate-700 text-white border border-slate-600/80 px-4 sm:px-5 py-2 rounded-full text-xs sm:text-sm font-medium transition-colors inline-block"
            >
              Portal Pemohon
            </Link>
          ) : (
            <Link
              href="/login"
              className="premium-gradient px-4 sm:px-5 py-2 rounded-full text-xs sm:text-sm font-medium hover:opacity-90 transition-opacity shadow-lg shadow-blue-500/20 inline-block"
            >
              Masuk
            </Link>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setOpenMenuPath((prev) => (prev === pathname ? null : pathname))}
            aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
            aria-expanded={mobileMenuOpen}
            className="md:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/90 border border-slate-700/70 transition-colors"
          >
            {mobileMenuOpen ? (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            ) : (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-slate-700/80 bg-slate-900/95 backdrop-blur-xl px-4 py-3 space-y-1.5 shadow-2xl">
          {isAuthenticated && user?.name && (
            <div className="px-3 py-2 mb-1 rounded-xl bg-slate-800/70 border border-slate-700/60 text-xs text-slate-300">
              Masuk sebagai <strong className="text-white">{user.name}</strong>
            </div>
          )}
          <nav className="flex flex-col space-y-1" aria-label="Navigasi Mobile">
            {navItems.map((item) => {
              const active = isLinkActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpenMenuPath(null)}
                  aria-current={active ? 'page' : undefined}
                  className={`px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors flex items-center justify-between ${
                    active
                      ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <span>{item.label}</span>
                  {active && <span className="w-2 h-2 rounded-full bg-blue-400" />}
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </header>
  );
}
