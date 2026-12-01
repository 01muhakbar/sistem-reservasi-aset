const rawApiUrl = process.env.NEXT_PUBLIC_API_URL;

/**
 * Base URL for backend API requests.
 * - Unset (`undefined`): defaults to `http://localhost:5000` for local development.
 * - Empty string (`""`): uses relative paths (for single-domain reverse proxy setups).
 * - Full URL (e.g. `https://api.example.com`): strips trailing slashes.
 */
export const API_BASE_URL = (
  rawApiUrl === undefined ? 'http://localhost:5000' : rawApiUrl
).replace(/\/+$/, '');

/**
 * Resolves a backend API or uploaded asset path against `API_BASE_URL`.
 */
export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}
