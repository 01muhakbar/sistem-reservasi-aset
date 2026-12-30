/**
 * Helpers for preserving active tab/filter state and safe role-aware post-login redirect targets.
 */

const AUTH_ROUTE_PREFIXES = [
  '/login',
  '/staff/login',
  '/register-public',
  '/forgot-password',
  '/reset-password',
];

const STAFF_ROLES = new Set(['kasubdit', 'pengelola', 'it_admin', 'auditor']);

export function getQueryParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get(key);
}

export function setQueryParams(params: Record<string, string | null | undefined>): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  Object.entries(params).forEach(([key, value]) => {
    if (value === null || value === undefined || value === '') {
      url.searchParams.delete(key);
    } else {
      url.searchParams.set(key, value);
    }
  });
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(null, '', next);
}

export function buildLoginRedirectUrl(loginPath: '/login' | '/staff/login'): string {
  if (typeof window === 'undefined') return loginPath;
  const currentPath = `${window.location.pathname}${window.location.search}`;
  const isAuthPath = AUTH_ROUTE_PREFIXES.some(
    (prefix) => window.location.pathname === prefix || window.location.pathname.startsWith(`${prefix}/`)
  );
  if (!currentPath || isAuthPath) {
    return loginPath;
  }
  return `${loginPath}?redirect=${encodeURIComponent(currentPath)}`;
}

export function getSafeRedirectPath(): string | null {
  const raw = getQueryParam('redirect');
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return null;
  }
  const pathname = raw.split('?')[0].split('#')[0];
  const isAuthPath = AUTH_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (isAuthPath) {
    return null;
  }
  return raw;
}

export function getDefaultDashboardForRole(role?: string | null): string {
  if (role === 'kasubdit') return '/admin';
  if (role === 'pengelola') return '/pengelola/dashboard';
  if (role === 'it_admin') return '/it-admin';
  if (role === 'auditor') return '/executive';
  return '/user/dashboard';
}

export function isRedirectAllowedForRole(path: string, role?: string | null): boolean {
  const pathname = path.split('?')[0].split('#')[0];
  const isStaff = Boolean(role && STAFF_ROLES.has(role));

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return role === 'kasubdit';
  }
  if (pathname === '/pengelola' || pathname.startsWith('/pengelola/')) {
    return role === 'pengelola';
  }
  if (pathname === '/it-admin' || pathname.startsWith('/it-admin/')) {
    return role === 'it_admin';
  }
  if (pathname === '/executive' || pathname.startsWith('/executive/')) {
    return role === 'auditor' || role === 'kasubdit' || role === 'it_admin';
  }
  if (pathname === '/booking' || pathname.startsWith('/booking/')) {
    return !isStaff;
  }
  if (pathname === '/user' || pathname.startsWith('/user/')) {
    return !isStaff;
  }
  return true;
}

export function getSafeRedirectPathForRole(role?: string | null): string {
  const safeRedirect = getSafeRedirectPath();
  if (safeRedirect && isRedirectAllowedForRole(safeRedirect, role)) {
    return safeRedirect;
  }
  return getDefaultDashboardForRole(role);
}
