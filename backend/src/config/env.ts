import type { CookieOptions } from 'express';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const normalizeUrl = (url: string): string => url.trim().replace(/\/+$/, '');
const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable must be set in production.');
}

export const JWT_SECRET = process.env.JWT_SECRET || 'baruga_secret_key_123';
export const JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || (isProduction ? JWT_SECRET : 'baruga_reset_secret_321');
export const ENABLE_MOCK_SSO = !isProduction && process.env.ENABLE_MOCK_SSO === 'true';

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
 * Public upload directory (event proposals, branding assets) and isolated private KYC directory.
 */
export const PUBLIC_UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : isProduction
    ? path.resolve(process.cwd(), 'uploads')
    : path.resolve(__dirname, '../../../uploads');

export const PRIVATE_UPLOAD_DIR = process.env.PRIVATE_UPLOAD_DIR
  ? path.resolve(process.env.PRIVATE_UPLOAD_DIR)
  : path.resolve(PUBLIC_UPLOAD_DIR, '..', 'uploads_private');

export const PRIVATE_KYC_DIR = path.join(PRIVATE_UPLOAD_DIR, 'kyc');
export const PRIVATE_PROPOSALS_DIR = path.join(PRIVATE_UPLOAD_DIR, 'proposals');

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
        : isProduction;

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
