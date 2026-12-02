'use client';
import { useEffect, useState } from 'react';
import { getSafeRedirectPath } from './urlState';

export interface AuthErrorState {
  message: string;
  statusCode?: number;
  redirectPortal?: string;
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildPortalHref(portalPath: '/login' | '/staff/login'): string {
  const safeRedirect = getSafeRedirectPath();
  return safeRedirect ? `${portalPath}?redirect=${encodeURIComponent(safeRedirect)}` : portalPath;
}

/**
 * Shared hook managing auth error metadata and live rate-limit cooldown countdown.
 */
export function useLoginFeedback() {
  const [authError, setAuthError] = useState<AuthErrorState | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds((prev) => {
        if (prev <= 1) {
          setAuthError((curr) => (curr?.statusCode === 429 ? null : curr));
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  const clearFeedback = () => {
    setAuthError(null);
  };

  const applyResponseError = (statusCode: number, data: any, fallbackMessage: string) => {
    setAuthError({
      message: data?.error || fallbackMessage,
      statusCode,
      redirectPortal: typeof data?.redirectPortal === 'string' ? data.redirectPortal : undefined,
    });
    if (statusCode === 429) {
      const seconds = Number(data?.retryAfterSeconds) > 0 ? Number(data.retryAfterSeconds) : 15 * 60;
      setLockoutSeconds(seconds);
    } else {
      setLockoutSeconds(0);
    }
  };

  const setSimpleError = (message: string) => {
    setAuthError({ message });
  };

  return {
    authError,
    lockoutSeconds,
    isLockedOut: lockoutSeconds > 0,
    clearFeedback,
    applyResponseError,
    setSimpleError,
  };
}
