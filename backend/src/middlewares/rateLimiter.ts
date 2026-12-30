import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { Request, Response } from 'express';

function sendRateLimitResponse(
  req: Request,
  res: Response,
  windowMs: number,
  buildMessage: (minutesLeft: number) => string
) {
  const resetTime = (req as any).rateLimit?.resetTime as Date | undefined;
  const retryAfterSeconds = resetTime
    ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
    : Math.ceil(windowMs / 1000);
  const minutesLeft = Math.max(1, Math.ceil(retryAfterSeconds / 60));

  res.status(429).json({
    error: buildMessage(minutesLeft),
    retryAfterSeconds,
  });
}

export const publicAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 menit
  max: 5, // Batas 5 permintaan
  standardHeaders: true, // Mengembalikan info batas di header `RateLimit-*`
  legacyHeaders: false, // Nonaktifkan header `X-RateLimit-*`
  handler: (req, res) => {
    sendRateLimitResponse(
      req,
      res,
      15 * 60 * 1000,
      (mins) => `Terlalu banyak percobaan. Silakan coba lagi dalam ${mins} menit.`
    );
  },
});

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 menit
  max: 8, // Batas 8 percobaan gagal per kombinasi IP + email agar tidak mengunci satu jaringan kampus
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const ipKey = ipKeyGenerator(req.ip || 'unknown');
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return rawEmail ? `${ipKey}:${rawEmail}` : ipKey;
  },
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    sendRateLimitResponse(
      req,
      res,
      15 * 60 * 1000,
      (mins) => `Terlalu banyak percobaan login gagal. Silakan coba lagi dalam ${mins} menit.`
    );
  },
});

export const publicTrackLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 menit
  max: 30, // Maksimal 30 pencarian tiket per 5 menit per IP
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    sendRateLimitResponse(
      req,
      res,
      5 * 60 * 1000,
      (mins) => `Terlalu banyak permintaan pelacakan tiket. Silakan coba lagi dalam ${mins} menit.`
    );
  },
});
