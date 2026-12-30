'use client';
import { useEffect, useState, useCallback } from 'react';
import { getSafeRedirectPath } from './urlState';

export interface AuthErrorState {
  message: string;
  statusCode?: number;
  redirectPortal?: string;
}

const LOCKOUT_STORAGE_PREFIX = 'baruga_auth_lockout_v1:';

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function isRedirectAppropriateForPortal(
  portalPath: '/login' | '/staff/login',
  safeRedirect: string | null
): boolean {
  if (!safeRedirect) return false;
  const pathname = safeRedirect.split('?')[0].split('#')[0];
  if (portalPath === '/staff/login') {
    // Do not drag applicant-only redirects (/booking, /user/dashboard) into the Staff login portal
    if (
      pathname === '/booking' ||
      pathname.startsWith('/booking/') ||
      pathname === '/user' ||
      pathname.startsWith('/user/')
    ) {
      return false;
    }
    return true;
  }
  // Do not drag staff-only redirects into the Applicant login portal
  if (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/pengelola' ||
    pathname.startsWith('/pengelola/') ||
    pathname === '/it-admin' ||
    pathname.startsWith('/it-admin/') ||
    pathname === '/executive' ||
    pathname.startsWith('/executive/')
  ) {
    return false;
  }
  return true;
}

export function buildPortalHref(portalPath: '/login' | '/staff/login'): string {
  const safeRedirect = getSafeRedirectPath();
  if (safeRedirect && isRedirectAppropriateForPortal(portalPath, safeRedirect)) {
    return `${portalPath}?redirect=${encodeURIComponent(safeRedirect)}`;
  }
  return portalPath;
}

/**
 * Hydration-safe hook that resolves the portal switch link only on the client
 * and strips incompatible role redirects.
 */
export function usePortalHref(portalPath: '/login' | '/staff/login'): string {
  const [href, setHref] = useState<string>(portalPath);

  useEffect(() => {
    const resolved = buildPortalHref(portalPath);
    const id = requestAnimationFrame(() => setHref(resolved));
    return () => cancelAnimationFrame(id);
  }, [portalPath]);

  return href;
}

function readStoredLockoutSeconds(storageKey: string | null): number {
  if (typeof window === 'undefined' || !storageKey) return 0;
  try {
    const raw = window.sessionStorage.getItem(`${LOCKOUT_STORAGE_PREFIX}${storageKey}`);
    if (!raw) return 0;
    const expiresAt = Number(raw);
    if (!Number.isFinite(expiresAt)) {
      window.sessionStorage.removeItem(`${LOCKOUT_STORAGE_PREFIX}${storageKey}`);
      return 0;
    }
    const remaining = Math.ceil((expiresAt - Date.now()) / 1000);
    if (remaining <= 0) {
      window.sessionStorage.removeItem(`${LOCKOUT_STORAGE_PREFIX}${storageKey}`);
      return 0;
    }
    return remaining;
  } catch {
    return 0;
  }
}

function writeStoredLockoutSeconds(storageKey: string | null, seconds: number): void {
  if (typeof window === 'undefined' || !storageKey) return;
  try {
    if (seconds > 0) {
      const expiresAt = Date.now() + seconds * 1000;
      window.sessionStorage.setItem(`${LOCKOUT_STORAGE_PREFIX}${storageKey}`, String(expiresAt));
    } else {
      window.sessionStorage.removeItem(`${LOCKOUT_STORAGE_PREFIX}${storageKey}`);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * Shared hook managing auth error metadata and per-email persistent rate-limit cooldown countdown.
 */
export function useLoginFeedback(lockoutKey?: string) {
  const normalizedKey = lockoutKey ? lockoutKey.trim().toLowerCase() : null;
  const [authError, setAuthError] = useState<AuthErrorState | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);

  // Sync lockout countdown when switching email or restoring after page refresh
  useEffect(() => {
    const remaining = readStoredLockoutSeconds(normalizedKey);
    const id = requestAnimationFrame(() => {
      setLockoutSeconds(remaining);
      setAuthError((curr) => {
        if (remaining > 0) {
          return {
            message: `Terlalu banyak percobaan login gagal. Silakan tunggu ${formatCountdown(remaining)} sebelum mencoba lagi.`,
            statusCode: 429,
          };
        }
        return curr?.statusCode === 429 ? null : curr;
      });
    });
    return () => cancelAnimationFrame(id);
  }, [normalizedKey]);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds((prev) => {
        if (prev <= 1) {
          writeStoredLockoutSeconds(normalizedKey, 0);
          setAuthError((curr) => (curr?.statusCode === 429 ? null : curr));
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds, normalizedKey]);

  const clearFeedback = useCallback(() => {
    setAuthError((curr) => (curr?.statusCode === 429 && lockoutSeconds > 0 ? curr : null));
  }, [lockoutSeconds]);

  const applyResponseError = useCallback(
    (statusCode: number, data: { error?: string; redirectPortal?: string; retryAfterSeconds?: number } | null | undefined, fallbackMessage: string) => {
      setAuthError({
        message: data?.error || fallbackMessage,
        statusCode,
        redirectPortal: typeof data?.redirectPortal === 'string' ? data.redirectPortal : undefined,
      });
      if (statusCode === 429) {
        const seconds = Number(data?.retryAfterSeconds) > 0 ? Number(data?.retryAfterSeconds) : 15 * 60;
        writeStoredLockoutSeconds(normalizedKey, seconds);
        setLockoutSeconds(seconds);
      } else {
        setLockoutSeconds(0);
      }
    },
    [normalizedKey]
  );

  const setSimpleError = useCallback((message: string) => {
    setAuthError({ message });
  }, []);

  return {
    authError,
    lockoutSeconds,
    isLockedOut: lockoutSeconds > 0,
    clearFeedback,
    applyResponseError,
    setSimpleError,
  };
}
