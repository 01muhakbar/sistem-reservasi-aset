import type { CookieOptions } from 'express';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const normalizeUrl = (url: string): string => url.trim().replace(/\/+$/, '');

/**
 * Primary frontend base URL used in generated links (BAP signing, password reset, CORS fallback).
 */
export const FRONTEND_URL = normalizeUrl(
  process.env.FRONTEND_URL || 'http://localhost:3000'
);

/**
 * Allowed CORS origins parsed from comma-separated `CORS_ORIGIN` or `FRONTEND_URL`.
 */
export const CORS_ORIGINS: string[] = (process.env.CORS_ORIGIN || FRONTEND_URL)
  .split(',')
  .map(normalizeUrl)
  .filter(Boolean);

/**
 * Resolves Express cookie options consistently for setting and clearing the auth cookie.
 */
export function getAuthCookieOptions(includeMaxAge = false): CookieOptions {
  const rawSameSite = (process.env.COOKIE_SAME_SITE || 'lax').toLowerCase();
  const sameSite: CookieOptions['sameSite'] =
    rawSameSite === 'none' || rawSameSite === 'strict' || rawSameSite === 'lax'
      ? rawSameSite
      : 'lax';

  const secure =
    sameSite === 'none'
      ? true
      : process.env.COOKIE_SECURE !== undefined
        ? process.env.COOKIE_SECURE === 'true'
        : process.env.NODE_ENV === 'production';

  const options: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite,
  };

  if (includeMaxAge) {
    options.maxAge = 24 * 60 * 60 * 1000; // 1 day
  }

  return options;
}
