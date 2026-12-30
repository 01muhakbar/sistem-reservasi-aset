import express from 'express';
import cors from 'cors';
import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import cookieParser from 'cookie-parser';
import { CORS_ORIGINS, PRIVATE_KYC_DIR, PRIVATE_PROPOSALS_DIR, PUBLIC_UPLOAD_DIR } from './config/env';
import { createBundledBooking, approveBooking, getBookings, finalizeBooking, cancelDraftBooking, rejectBooking, revokeBooking, getMyBookings, updateMyBookingVendors, getPdfBooking, getBookingDocument, trackBooking, rescheduleBooking, updateBookingByKasubdit, deleteBookingByKasubdit, cancelMyBooking, deleteMyBooking } from './controllers/booking.controller';
import { getActiveVenues, getSchedules, lockSchedule, checkQuickBlockConflicts, quickBlock, getQuickBlocks, updateQuickBlock, unblockQuickBlock } from './controllers/schedule.controller';
import { loginPublic, loginStaff, loginSSO, registerPublic, forgotPassword, resetPassword, getMe, logout } from './controllers/auth.controller';
import { getPendingKycUsers, getKycDocument, verifyKyc, resubmitKyc } from './controllers/user.controller';
import { getDailyRoster, getInventories, allocateInventory, submitBAP, updateVendorStatus, reportInventoryCondition } from './controllers/operations.controller';
import { getSettings, updateSettings, getAllSystemSettings, updateBrandingSettings, getBrandingLogo, deleteBrandingLogo } from './controllers/settings.controller';
import { streamNotifications, getNotifications, getUnreadCount, markAsRead, markAllAsRead, clearReadNotifications, deleteNotification } from './controllers/notification.controller';
import { initBap, getBapByToken, finalizeBap, downloadBapPdf, downloadBapPdfByToken } from './controllers/bap.controller';
import {
  listUsers,
  createStaffUser,
  updateUserAccess,
  resetUserPasswordByAdmin,
  getSmtpSettings,
  updateSmtpSettings,
  testSmtpConnection,
  listVenuesAdmin,
  createVenueAdmin,
  updateVenueAdmin,
  listInventoriesAdmin,
  createInventoryAdmin,
  updateInventoryAdmin,
  deleteInventoryAdmin,
} from './controllers/itAdmin.controller';
import {
  ensureBookingDocumentStorageSchema,
  ensureInventoryMetadataSchema,
  ensureLetterNumberPoolSchema,
  ensureNotificationRoleTargetSchema,
  ensureUserKycStorageSchema,
} from './services/schemaSync.service';
import { ALLOWED_KYC_EXTENSIONS, ALLOWED_KYC_MIMES, normalizeKycMime } from './utils/kycStorage';
import { isValidPdfBuffer, storeProposalDocInDb } from './utils/proposalStorage';
import {
  getLetterNumberRegistry,
  updateLetterNumberStatus,
} from './controllers/letterNumber.controller';
import { getAuditLogs, getExecutiveOverview } from './controllers/reports.controller';
import { optionalAuth, requireAuth, requireRole } from './middlewares/auth.middleware';
import { requireVerifiedKYC } from './middlewares/kyc.middleware';
import { publicAuthLimiter, loginLimiter, publicTrackLimiter } from './middlewares/rateLimiter';
import { startCronJobs } from './cron';

dotenv.config();

const app = express();
export const prisma = new PrismaClient();

// Validasi Lapis ke-3 (Prisma Middleware / Hook)
prisma.$use(async (params, next) => {
  if (params.model === 'Schedules' && (params.action === 'create' || params.action === 'createMany')) {
    const schedules = params.action === 'create' ? [params.args.data] : params.args.data;
    
    for (const schedule of schedules) {
      if (!schedule.start_time || !schedule.end_time || !schedule.venue_id) continue;
      
      const setup = schedule.setup_buffer_minutes || 0;
      const teardown = schedule.teardown_buffer_minutes || 0;
      
      const newAbsoluteStart = new Date(new Date(schedule.start_time).getTime() - setup * 60000);
      const newAbsoluteEnd = new Date(new Date(schedule.end_time).getTime() + teardown * 60000);
      
      const conflict: any = await prisma.$queryRaw`
        SELECT COUNT(*) as count 
        FROM Schedules 
        WHERE venue_id = ${schedule.venue_id}
          AND status IN ('locked', 'confirmed', 'locked_temporary')
          AND (DATE_SUB(start_time, INTERVAL setup_buffer_minutes MINUTE) < ${newAbsoluteEnd})
          AND (DATE_ADD(end_time, INTERVAL teardown_buffer_minutes MINUTE) > ${newAbsoluteStart})
      `;
      
      if (Number(conflict[0].count) > 0) {
        throw new Error('Validasi Lapis 3 (Prisma Hook): Terdeteksi jadwal bayangan / bentrokan waktu logistik.');
      }
    }
  }
  return next(params);
});

const PORT = process.env.PORT || 5000;

if (process.env.NODE_ENV === 'production' || process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

app.use(cors({
  origin: CORS_ORIGINS,
  credentials: true,
}));
app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());
const uploadDir = PUBLIC_UPLOAD_DIR;
const bapUploadDir = path.join(uploadDir, 'bap');
const brandingUploadDir = path.join(uploadDir, 'branding');

app.use('/uploads', express.static(uploadDir));
app.use('/uploads/bap', express.static(bapUploadDir));

// Ensure public and isolated private upload directories exist
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
if (!fs.existsSync(brandingUploadDir)) {
  fs.mkdirSync(brandingUploadDir, { recursive: true });
}
if (!fs.existsSync(PRIVATE_KYC_DIR)) {
  fs.mkdirSync(PRIVATE_KYC_DIR, { recursive: true });
}
if (!fs.existsSync(PRIVATE_PROPOSALS_DIR)) {
  fs.mkdirSync(PRIVATE_PROPOSALS_DIR, { recursive: true });
}

const proposalUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.pdf' || file.mimetype !== 'application/pdf') {
      cb(new Error('Dokumen surat permohonan wajib berformat PDF.'));
      return;
    }
    cb(null, true);
  }
});

const handleProposalUpload: express.RequestHandler = (req, res, next) => {
  proposalUpload.single('file')(req, res, (err: any) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'Ukuran dokumen PDF maksimal 10 MB.' });
        return;
      }
      res.status(400).json({ error: err.message || 'Gagal mengunggah dokumen permohonan.' });
      return;
    }
    next();
  });
};

const brandingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowedExt = ['.png', '.svg', '.jpg', '.jpeg', '.webp'];
    const allowedMimes = ['image/png', 'image/svg+xml', 'image/jpeg', 'image/jpg', 'image/webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowedExt.includes(ext) || !allowedMimes.includes(file.mimetype)) {
      cb(new Error('Format logo harus PNG, SVG, JPG, atau WebP.'));
      return;
    }
    cb(null, true);
  }
});

const handleBrandingUpload: express.RequestHandler = (req, res, next) => {
  brandingUpload.single('file')(req, res, (err: any) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'Ukuran logo maksimal 2 MB.' });
        return;
      }
      res.status(400).json({ error: err.message || 'Gagal mengunggah file logo.' });
      return;
    }
    next();
  });
};

const kycUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = normalizeKycMime(file.mimetype);
    if (!ALLOWED_KYC_EXTENSIONS.has(ext) || !ALLOWED_KYC_MIMES.has(mime)) {
      cb(new Error('Format dokumen identitas harus PDF, JPG, JPEG, atau PNG.'));
      return;
    }
    cb(null, true);
  }
});

const handleKycUpload: express.RequestHandler = (req, res, next) => {
  kycUpload.single('file')(req, res, (err: any) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'Ukuran dokumen identitas maksimal 5 MB.' });
        return;
      }
      res.status(400).json({ error: err.message || 'Gagal mengunggah dokumen KYC.' });
      return;
    }
    next();
  });
};

// Upload Endpoint (Authenticated for booking proposals/recommendation documents stored permanently in MySQL)
app.post('/api/upload', requireAuth, handleProposalUpload, async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      res.status(400).json({ error: 'File dokumen PDF wajib dilampirkan.' });
      return;
    }
    if (!isValidPdfBuffer(req.file.buffer)) {
      res.status(400).json({ error: 'Isi file bukan berkas PDF yang valid (header %PDF tidak ditemukan).' });
      return;
    }
    const actorId = (req as any).user?.id || null;
    const stored = await storeProposalDocInDb(prisma, {
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      uploadedBy: actorId,
    });
    res.json({
      url: stored.storageKey,
      filename: stored.filename,
    });
  } catch (err: any) {
    console.error('[Upload Proposal Error]', err);
    res.status(500).json({ error: 'Gagal menyimpan berkas PDF ke database server.' });
  }
});

// Basic health check route
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date() });
});

// Jalankan Garbage Collection (Cron Jobs)
startCronJobs();

// Routes
// Auth Routes
app.post('/api/auth/login-public', loginLimiter, loginPublic);
app.post('/api/auth/staff/login', loginLimiter, loginStaff);
app.post('/api/auth/login-sso', publicAuthLimiter, loginSSO);
app.post('/api/auth/register-public', publicAuthLimiter, handleKycUpload, registerPublic);
app.post('/api/auth/forgot-password', publicAuthLimiter, forgotPassword);
app.post('/api/auth/reset-password', publicAuthLimiter, resetPassword);
app.get('/api/auth/me', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
}, requireAuth, getMe);
app.post('/api/auth/logout', logout);

// Schedule & Venue Routes
app.get('/api/venues', getActiveVenues);
app.get('/api/schedules/availability', getSchedules);
app.post('/api/schedules/lock', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), requireVerifiedKYC, lockSchedule);
app.post('/api/schedules/quick-block/check', requireAuth, requireRole(['kasubdit']), checkQuickBlockConflicts);
app.post('/api/schedules/quick-block', requireAuth, requireRole(['kasubdit']), quickBlock);
app.get('/api/schedules/quick-blocks', requireAuth, requireRole(['kasubdit', 'pengelola', 'it_admin', 'auditor']), getQuickBlocks);
app.put('/api/schedules/quick-block/:id', requireAuth, requireRole(['kasubdit']), updateQuickBlock);
app.delete('/api/schedules/quick-block/:id', requireAuth, requireRole(['kasubdit']), unblockQuickBlock);

app.get('/api/bookings/my-bookings', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), getMyBookings);
app.get('/api/bookings/track', publicTrackLimiter, optionalAuth, trackBooking);
app.get('/api/bookings/track/:bookingCode', publicTrackLimiter, optionalAuth, trackBooking);
app.get('/api/bookings/:id/documents/:docType', requireAuth, getBookingDocument);
app.get('/api/bookings/:id/pdf', requireAuth, getPdfBooking);

app.get('/api/bookings', requireAuth, requireRole(['kasubdit']), getBookings);
app.post('/api/bookings', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), requireVerifiedKYC, createBundledBooking);
app.put('/api/bookings/:id/finalize', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), requireVerifiedKYC, finalizeBooking);
app.delete('/api/bookings/:id/draft', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), cancelDraftBooking);
app.put('/api/bookings/:id/cancel', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), cancelMyBooking);
app.delete('/api/bookings/:id/my-booking', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), deleteMyBooking);
app.put('/api/bookings/:id/vendors', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), requireVerifiedKYC, updateMyBookingVendors);
app.put('/api/bookings/:id/approve', requireAuth, requireRole(['kasubdit']), approveBooking);
app.put('/api/bookings/:id/reject', requireAuth, requireRole(['kasubdit']), rejectBooking);
app.put('/api/bookings/:id/revoke', requireAuth, requireRole(['kasubdit']), revokeBooking);
app.patch('/api/bookings/:id', requireAuth, requireRole(['kasubdit']), updateBookingByKasubdit);
app.delete('/api/bookings/:id', requireAuth, requireRole(['kasubdit']), deleteBookingByKasubdit);
app.post('/api/bookings/:id/reschedule', requireAuth, requireRole(['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial']), requireVerifiedKYC, rescheduleBooking);

// Letter Number Pool & Registry Routes (Kasubdit)
app.get('/api/letter-numbers', requireAuth, requireRole(['kasubdit']), getLetterNumberRegistry);
app.patch('/api/letter-numbers/:id/status', requireAuth, requireRole(['kasubdit']), updateLetterNumberStatus);

// Notification Routes

app.get('/api/notifications/stream', requireAuth, streamNotifications);
app.get('/api/notifications/unread-count', requireAuth, getUnreadCount);
app.get('/api/notifications', requireAuth, getNotifications);
app.patch('/api/notifications/read-all', requireAuth, markAllAsRead);
app.delete('/api/notifications/clear-read', requireAuth, clearReadNotifications);
app.patch('/api/notifications/:id/read', requireAuth, markAsRead);
app.delete('/api/notifications/:id', requireAuth, deleteNotification);

// KYC Routes
app.get('/api/users/kyc/pending', requireAuth, requireRole(['kasubdit']), getPendingKycUsers);
app.put('/api/users/kyc/:id/verify', requireAuth, requireRole(['kasubdit']), verifyKyc);
app.post('/api/users/kyc/resubmit', requireAuth, handleKycUpload, resubmitKyc);
app.get('/api/kyc/documents/:userId', requireAuth, getKycDocument);

// Operations & Inventory (Pengelola)
app.get('/api/operations/daily-roster', requireAuth, requireRole(['pengelola', 'kasubdit']), getDailyRoster);
app.get('/api/operations/inventories', requireAuth, requireRole(['pengelola']), getInventories);
app.post('/api/operations/inventories/allocate', requireAuth, requireRole(['pengelola']), allocateInventory);
app.patch('/api/operations/inventories/:id/status', requireAuth, requireRole(['pengelola']), reportInventoryCondition);
app.post('/api/operations/bap', requireAuth, requireRole(['pengelola']), submitBAP);
app.patch('/api/operations/vendors/:id/status', requireAuth, requireRole(['pengelola', 'kasubdit']), updateVendorStatus);

// BAP (Remote Signature) Routes
app.post('/api/bap/init', requireAuth, requireRole(['pengelola']), initBap);
app.get('/api/bap/verify/:token', getBapByToken);
app.put('/api/bap/finalize/:token', finalizeBap);
app.get('/api/bap/token/:token/download', downloadBapPdfByToken);
app.get('/api/bap/:schedule_id/download', requireAuth, downloadBapPdf);

// Settings (Public Read, IT_ADMIN Write - Segregation of Duties)
app.get('/api/settings', getAllSystemSettings);
app.get('/api/settings/branding/logo', getBrandingLogo);
app.put('/api/settings/branding', requireAuth, requireRole(['it_admin']), handleBrandingUpload, updateBrandingSettings);
app.delete('/api/settings/branding/logo', requireAuth, requireRole(['it_admin']), deleteBrandingLogo);
app.get('/api/settings/:key', getSettings);
app.put('/api/settings/:key', requireAuth, requireRole(['it_admin']), updateSettings);

// IT Admin Routes (Staff & User Access Management + Assets + SMTP Diagnostics)
app.get('/api/it-admin/users', requireAuth, requireRole(['it_admin']), listUsers);
app.post('/api/it-admin/users/staff', requireAuth, requireRole(['it_admin']), createStaffUser);
app.patch('/api/it-admin/users/:id', requireAuth, requireRole(['it_admin']), updateUserAccess);
app.post('/api/it-admin/users/:id/reset-password', requireAuth, requireRole(['it_admin']), resetUserPasswordByAdmin);
app.get('/api/it-admin/venues', requireAuth, requireRole(['it_admin']), listVenuesAdmin);
app.post('/api/it-admin/venues', requireAuth, requireRole(['it_admin']), createVenueAdmin);
app.patch('/api/it-admin/venues/:id', requireAuth, requireRole(['it_admin']), updateVenueAdmin);
app.get('/api/it-admin/inventories', requireAuth, requireRole(['it_admin']), listInventoriesAdmin);
app.post('/api/it-admin/inventories', requireAuth, requireRole(['it_admin']), createInventoryAdmin);
app.patch('/api/it-admin/inventories/:id', requireAuth, requireRole(['it_admin']), updateInventoryAdmin);
app.delete('/api/it-admin/inventories/:id', requireAuth, requireRole(['it_admin']), deleteInventoryAdmin);
app.get('/api/it-admin/smtp', requireAuth, requireRole(['it_admin']), getSmtpSettings);
app.put('/api/it-admin/smtp', requireAuth, requireRole(['it_admin']), updateSmtpSettings);
app.post('/api/it-admin/test-smtp', requireAuth, requireRole(['it_admin']), testSmtpConnection);

// Governance Reports & Audit Log Routes (IT_ADMIN & AUDITOR)
app.get('/api/reports/audit-logs', requireAuth, requireRole(['it_admin', 'auditor']), getAuditLogs);
app.get('/api/reports/overview', requireAuth, requireRole(['auditor', 'kasubdit', 'it_admin']), getExecutiveOverview);


// Helper for frontend to get default user and venue
app.get('/api/seed-data', async (req, res) => {
  try {
    const user = await prisma.users.findFirst({
      where: { role: 'mahasiswa' },
      select: {
        id: true,
        name: true,
        role: true,
        department_or_faculty: true,
      },
    });
    const venue = await prisma.venues.findFirst();
    res.json({ user, venue });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed', details: err.message });
  }
});

async function startServer() {
  await ensureInventoryMetadataSchema(prisma);
  await ensureNotificationRoleTargetSchema(prisma);
  await ensureLetterNumberPoolSchema(prisma);
  await ensureUserKycStorageSchema(prisma);
  await ensureBookingDocumentStorageSchema(prisma);
  const frontendDir = path.resolve(__dirname, '../../frontend');
  const hasFrontendBuild = fs.existsSync(path.join(frontendDir, '.next'));
  const shouldServeFrontend =
    process.env.SERVE_FRONTEND === 'true' ||
    (process.env.NODE_ENV === 'production' && process.env.SERVE_FRONTEND !== 'false' && hasFrontendBuild);

  if (shouldServeFrontend) {
    const nextModulePath = require.resolve('next', { paths: [frontendDir, process.cwd()] });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const createNextApp = require(nextModulePath);
    const nextApp = createNextApp({ dev: false, dir: frontendDir });
    const handle = nextApp.getRequestHandler();

    await nextApp.prepare();

    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found' });
    });

    app.use((req, res) => handle(req, res));
    console.log(`Serving Next.js frontend from ${frontendDir}`);
  }

  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
