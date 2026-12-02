'use client';
import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  const [logoLoadError, setLogoLoadError] = useState(false);

  useEffect(() => {
    setLogoLoadError(false);
  }, [settings.brand_logo]);

  return (
    <header suppressHydrationWarning className="glass-card sticky top-0 z-50 border-b border-slate-700">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        <div className="flex items-center gap-3">
          {settings.brand_logo && !logoLoadError ? (
            <img
              src={apiUrl(settings.brand_logo)}
              alt={`${settings.brand_primary} Logo`}
              onError={() => setLogoLoadError(true)}
              className="w-10 h-10 object-contain rounded-full bg-slate-900/70 border border-slate-700/60 p-0.5 shadow-lg"
            />
          ) : (
            <div className="w-10 h-10 rounded-full premium-gradient flex items-center justify-center font-bold shadow-lg">
              {settings.brand_primary.substring(0, 3).toUpperCase()}
            </div>
          )}
          <Link href="/">
            <h1 className="text-xl font-bold tracking-tight">{settings.brand_primary} <span className="premium-text-gradient">{settings.brand_secondary}</span></h1>
          </Link>
        </div>
        <nav className="hidden md:flex space-x-8 items-center">
          <Link href="/" className="text-sm font-medium text-slate-300 hover:text-white transition-colors">Kalender</Link>
          {(!isAuthenticated || !['pengelola', 'kasubdit', 'it_admin', 'auditor'].includes(user?.role || '')) && (
            <Link href="/booking" className="text-sm font-medium text-slate-300 hover:text-white transition-colors">Pengajuan</Link>
          )}
          
          {isAuthenticated && user?.role === 'kasubdit' && (
            <Link href="/admin" className="text-sm font-medium text-slate-300 hover:text-white transition-colors">Dashboard Kasubdit</Link>
          )}

          {isAuthenticated && user?.role === 'pengelola' && (
            <Link href="/pengelola/dashboard" className="text-sm font-medium text-slate-300 hover:text-white transition-colors">Dashboard Pengelola</Link>
          )}

          {isAuthenticated && user?.role === 'it_admin' && (
            <Link href="/it-admin" className="text-sm font-medium text-slate-300 hover:text-white transition-colors">Portal IT Admin</Link>
          )}

          {isAuthenticated && user?.role === 'auditor' && (
            <Link href="/executive" className="text-sm font-medium text-slate-300 hover:text-white transition-colors">Dashboard Eksekutif</Link>
          )}

          {isAuthenticated && ['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial'].includes(user?.role || '') && (
            <Link href="/user/dashboard" className="text-sm font-medium text-slate-300 hover:text-white transition-colors">Ruang Kerja Saya</Link>
          )}
        </nav>
        <div className="flex items-center gap-4">
          {isAuthenticated ? (
            <div className="flex items-center gap-3">
              <NotificationBell userId={user?.id} />
              <span className="text-sm text-slate-400 hidden sm:block">Halo, {user?.name.split(' ')[0]}</span>
              <button 
                onClick={logout}
                className="bg-red-500/10 text-red-500 border border-red-500/20 px-4 py-1.5 rounded-full text-sm font-medium hover:bg-red-500 hover:text-white transition-colors"
              >
                Keluar
              </button>
            </div>
          ) : (
            <Link href="/login" className="premium-gradient px-5 py-2 rounded-full text-sm font-medium hover:opacity-90 transition-opacity shadow-lg shadow-blue-500/20 inline-block">
              Masuk
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
