/**
 * Helpers for preserving active tab/filter state and post-login redirect targets in URL query params.
 */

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
  if (!currentPath || currentPath === '/login' || currentPath === '/staff/login') {
    return loginPath;
  }
  return `${loginPath}?redirect=${encodeURIComponent(currentPath)}`;
}

export function getSafeRedirectPath(): string | null {
  const raw = getQueryParam('redirect');
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return null;
  }
  return raw;
}
