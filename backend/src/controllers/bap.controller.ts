import { Request, Response } from 'express';
import { PrismaClient, ReputationFlag } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';
import PDFDocument from 'pdfkit';
import { FRONTEND_URL } from '../config/env';
import { recordAuditLog } from '../services/audit.service';
import { createNotification } from '../services/notification.service';
import { drawKopSurat } from './booking.controller';

const prisma = new PrismaClient();

function normalizeWaPhone(phone?: string | null): string {
  if (!phone) return '';
  let digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  }
  return digits;
}

function isValidSignatureDataUrl(sig: unknown): sig is string {
  if (typeof sig !== 'string') return false;
  const trimmed = sig.trim();
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return false;
  }
  return trimmed.length <= 2_000_000;
}

// POST /api/bap/init
export const initBap = async (req: Request, res: Response): Promise<void> => {
  try {
    const { schedule_id, bap_checklist, signature_pengelola, violating_vendor_name } = req.body;
    const actorId = (req as any).user.id;

    if (!schedule_id || !signature_pengelola || !bap_checklist) {
      res.status(400).json({ error: 'Data inspeksi BAP belum lengkap.' });
      return;
    }

    if (!isValidSignatureDataUrl(signature_pengelola)) {
      res.status(400).json({ error: 'Format tanda tangan Pengelola tidak valid atau melebihi batas ukuran.' });
      return;
    }

    const existingSchedule = await prisma.schedules.findUnique({
      where: { id: schedule_id },
      include: { booking: true },
    });

    if (!existingSchedule) {
      res.status(404).json({ error: 'Jadwal tidak ditemukan.' });
      return;
    }

    if (existingSchedule.bap_status === 'COMPLETED') {
      res.status(400).json({ error: 'BAP untuk jadwal ini sudah selesai dan ditandatangani.' });
      return;
    }

    if (existingSchedule.booking.booking_code.startsWith('VIP-')) {
      res.status(400).json({ error: 'Agenda blokir institusi tidak memerlukan BAP panitia.' });
      return;
    }

    const statusKerusakan = bap_checklist.status_kerusakan || 'AMAN';
    const cleanDetail =
      typeof bap_checklist.detail_kerusakan === 'string' ? bap_checklist.detail_kerusakan.trim() : '';

    if (statusKerusakan !== 'AMAN' && !cleanDetail) {
      res.status(400).json({ error: 'Detail kerusakan fisik wajib diisi jika kondisi tidak AMAN.' });
      return;
    }

    const cleanViolatingVendor =
      statusKerusakan !== 'AMAN' && typeof (violating_vendor_name || bap_checklist.violating_vendor_name) === 'string'
        ? String(violating_vendor_name || bap_checklist.violating_vendor_name).trim() || null
        : null;

    const pengelolaUser = await prisma.users.findUnique({ where: { id: actorId } });
    const enrichedChecklist = {
      ...bap_checklist,
      status_kerusakan: statusKerusakan,
      detail_kerusakan: statusKerusakan === 'AMAN' ? null : cleanDetail,
      violating_vendor_name: cleanViolatingVendor,
      pengelola_name: pengelolaUser?.name || 'Staf Lapangan',
      initialized_at: new Date().toISOString(),
    };

    const token = uuidv4();

    const schedule = await prisma.$transaction(async (tx) => {
      const updated = await tx.schedules.update({
        where: { id: schedule_id },
        data: {
          bap_status: 'IN_PROGRESS',
          bap_checklist: enrichedChecklist,
          signature_pengelola,
          bap_token: token,
        },
        include: {
          booking: true,
        },
      });

      await recordAuditLog(tx, {
        actorId,
        action: 'INIT_BAP',
        targetEntity: 'Schedule',
        targetId: updated.id,
        newValue: {
          booking_code: updated.booking.booking_code,
          status_kerusakan: statusKerusakan,
          violating_vendor_name: cleanViolatingVendor,
        },
        req,
      });

      return updated;
    });

    const signUrl = `${FRONTEND_URL}/bap/sign/${token}`;
    const waMessage = encodeURIComponent(
      `Halo Panitia ${schedule.booking.event_name}, inspeksi fasilitas telah kami lakukan. Mohon klik tautan berikut untuk meninjau hasil inspeksi dan membubuhkan tanda tangan digital Anda sebagai bukti serah terima (Clear Area): ${signUrl}. Tautan berlaku satu kali hingga BAP selesai ditandatangani.`
    );

    const normalizedWa = normalizeWaPhone(schedule.booking.whatsapp_number);
    const waUrl = normalizedWa
      ? `https://wa.me/${normalizedWa}?text=${waMessage}`
      : null;

    await createNotification({
      user_id: schedule.booking.user_id,
      role_target: 'PENGGUNA',
      title: 'Tanda Tangan BAP Diperlukan',
      message: `Inspeksi akhir acara ${schedule.booking.event_name} telah diisi Pengelola (Status: ${statusKerusakan}). Mohon bubuhkan tanda tangan digital Anda.`,
      action_url: `/bap/sign/${token}`,
      urgency: statusKerusakan === 'AMAN' ? 'MEDIUM' : 'HIGH',
      email: {
        subject: `Permintaan Tanda Tangan Digital BAP - ${schedule.booking.event_name}`,
        headline: 'Berita Acara Pemeriksaan (BAP) Menunggu Tanda Tangan Anda',
        badgeText: statusKerusakan === 'AMAN' ? 'KONDISI AMAN' : statusKerusakan,
        badgeTone: statusKerusakan === 'AMAN' ? 'emerald' : 'red',
        ctaLabel: 'Tanda Tangani BAP Sekarang',
        details: [
          { label: 'Nama Acara', value: schedule.booking.event_name },
          { label: 'Hasil Inspeksi', value: statusKerusakan },
          ...(cleanDetail ? [{ label: 'Catatan Kerusakan', value: cleanDetail }] : []),
        ],
      },
    });

    res.status(200).json({
      message: 'BAP diinisialisasi',
      data: {
        token,
        waUrl,
        signUrl,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /api/bap/verify/:token
export const getBapByToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = String(req.params.token);

    const schedule = await prisma.schedules.findUnique({
      where: { bap_token: token },
      include: {
        booking: {
          include: {
            user: { select: { name: true, department_or_faculty: true } }
          }
        },
        venue: true
      }
    });

    if (!schedule) {
      res.status(404).json({ error: 'Tautan tidak valid atau kedaluwarsa.' });
      return;
    }

    if (schedule.bap_status === 'COMPLETED') {
      res.status(200).json({
        data: schedule,
        completed: true,
        downloadUrl: `/api/bap/token/${encodeURIComponent(token)}/download`,
      });
      return;
    }

    res.status(200).json({ data: schedule, completed: false });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /api/bap/finalize/:token
export const finalizeBap = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = String(req.params.token);
    const { signature_pengguna } = req.body;

    if (!signature_pengguna) {
      res.status(400).json({ error: 'Tanda tangan pengguna wajib diisi.' });
      return;
    }

    if (!isValidSignatureDataUrl(signature_pengguna)) {
      res.status(400).json({ error: 'Format tanda tangan panitia tidak valid atau melebihi batas ukuran.' });
      return;
    }

    const schedule = await prisma.schedules.findUnique({
      where: { bap_token: token },
      include: {
        booking: { include: { user: true } },
        venue: true
      }
    });

    if (!schedule) {
      res.status(404).json({ error: 'Tautan tidak valid.' });
      return;
    }

    if (schedule.bap_status === 'COMPLETED') {
      res.status(400).json({ error: 'BAP ini sudah selesai dan ditandatangani.' });
      return;
    }

    const checklist: any = schedule.bap_checklist || {};
    const statusKerusakan = checklist.status_kerusakan || 'AMAN';
    const violatingVendor = checklist.violating_vendor_name || null;

    const updatedSchedule = await prisma.$transaction(async (tx) => {
      const updated = await tx.schedules.update({
        where: { bap_token: token },
        data: {
          bap_status: 'COMPLETED',
          signature_pengguna,
          bap_signed_at: new Date()
        },
        include: {
          booking: { include: { user: true } },
          venue: true
        }
      });

      // Reputation feedback loop: only flag user if damaged and not caused purely by external vendor
      if ((statusKerusakan === 'RUSAK BERAT' || statusKerusakan === 'RUSAK RINGAN') && !violatingVendor) {
        const nextFlag =
          statusKerusakan === 'RUSAK BERAT'
            ? ReputationFlag.blacklisted
            : updated.booking.user.reputation_flag === ReputationFlag.blacklisted
              ? ReputationFlag.blacklisted
              : ReputationFlag.warning;

        await tx.users.update({
          where: { id: updated.booking.user_id },
          data: { reputation_flag: nextFlag },
        });
      }

      await recordAuditLog(tx, {
        actorId: updated.booking.user_id,
        action: 'SIGN_BAP',
        targetEntity: 'Schedule',
        targetId: updated.id,
        oldValue: { bap_status: 'IN_PROGRESS' },
        newValue: {
          bap_status: 'COMPLETED',
          booking_id: updated.booking_id,
          status_kerusakan: statusKerusakan,
          violating_vendor_name: violatingVendor,
        },
        req,
      });

      return updated;
    });

    await createNotification({
      role_target: 'KASUBDIT',
      title: statusKerusakan === 'AMAN' ? 'BAP Selesai Ditandatangani' : `Temuan Kerusakan BAP (${statusKerusakan})`,
      message:
        statusKerusakan === 'AMAN'
          ? `BAP ${updatedSchedule.booking.event_name} (${updatedSchedule.venue?.name || 'Gedung'}) selesai dalam kondisi AMAN.`
          : `BAP ${updatedSchedule.booking.event_name} mencatat kondisi ${statusKerusakan}${violatingVendor ? ` (Vendor: ${violatingVendor})` : ''}.`,
      action_url: '/admin?view=bookings&status=approved',
      urgency: statusKerusakan === 'AMAN' ? 'LOW' : 'HIGH',
    });

    await createNotification({
      role_target: 'PENGELOLA',
      title: 'BAP Selesai Ditandatangani Panitia',
      message: `Panitia telah menandatangani BAP ${updatedSchedule.booking.event_name} (${updatedSchedule.venue?.name || 'Gedung'}). Dokumen PDF BAP kini siap diunduh.`,
      action_url: '/pengelola/dashboard?scope=completed_bap',
      urgency: statusKerusakan === 'AMAN' ? 'LOW' : 'MEDIUM',
      email: { skip: true },
    });

    if (statusKerusakan !== 'AMAN') {
      await createNotification({
        role_target: 'AUDITOR',
        title: `Alert Tata Kelola: Kerusakan BAP (${statusKerusakan})`,
        message: `Inspeksi akhir ${updatedSchedule.booking.event_name} (${updatedSchedule.venue?.name || 'Gedung'}) mencatat ${statusKerusakan}${violatingVendor ? ` (Vendor: ${violatingVendor})` : ''}.`,
        action_url: '/executive',
        urgency: 'HIGH',
        email: {
          subject: `Alert Temuan Kerusakan BAP (${statusKerusakan}) - ${updatedSchedule.booking.event_name}`,
          headline: 'Temuan Kerusakan Aset pada Berita Acara Pemeriksaan',
          badgeText: statusKerusakan,
          badgeTone: 'red',
          ctaLabel: 'Buka Dashboard Eksekutif',
          details: [
            { label: 'Nama Acara', value: updatedSchedule.booking.event_name },
            { label: 'Fasilitas', value: updatedSchedule.venue?.name || '-' },
            { label: 'Pihak Bertanggung Jawab', value: violatingVendor ? `Vendor: ${violatingVendor}` : updatedSchedule.booking.user.name },
          ],
        },
      });
    }

    res.status(200).json({
      message: 'BAP Berhasil diselesaikan.',
      downloadUrl: `/api/bap/token/${encodeURIComponent(token)}/download`,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

function streamBapPdfDocument(bapData: any, res: Response): void {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="BAP_${bapData.booking.booking_code}.pdf"`);

  doc.pipe(res);

  drawKopSurat(doc);
  doc.x = 50;
  doc.y += 10;

  doc.font('Helvetica-Bold').fontSize(12).text('BERITA ACARA PEMERIKSAAN', 50, doc.y, { align: 'center', width: 495 });
  doc.font('Helvetica').fontSize(10).text(`Nomor: ${bapData.booking.nomor_surat || bapData.booking.booking_code}`, 50, doc.y, { align: 'center', width: 495 });
  doc.moveDown(2);

  const signedDate = bapData.bap_signed_at ? new Date(bapData.bap_signed_at) : new Date();
  const formatHari = signedDate.toLocaleDateString('id-ID', { weekday: 'long', timeZone: 'Asia/Makassar' });
  const formatTanggal = signedDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Makassar' });

  const checklist: any = bapData.bap_checklist || {};
  const pengelolaName = checklist.pengelola_name || 'Staf Lapangan';
  const panitiaName = bapData.booking.user.name || 'Ketua Panitia';

  doc.font('Helvetica').fontSize(11).text(`Pada hari ini, ${formatHari}, tanggal ${formatTanggal}, telah dilakukan pemeriksaan aset bertempat di ${bapData.venue?.name || 'Gedung'} oleh ${pengelolaName} (selanjutnya disebut Pihak Kedua) bersama dengan ${panitiaName} mewakili panitia ${bapData.booking.event_name} (selanjutnya disebut Pihak Pertama).`, 50, doc.y, { align: 'justify', width: 495 });
  doc.moveDown();

  doc.text('Hasil pemeriksaan fisik adalah sebagai berikut:');
  doc.moveDown(0.5);

  const statusKerusakan = checklist.status_kerusakan || 'AMAN';
  const isDamaged = statusKerusakan !== 'AMAN';

  doc.text(`• Status Fasilitas: ${statusKerusakan}`, { indent: 20 });
  if (checklist.detail_kerusakan) {
    doc.text(`• Detail Kerusakan Fisik: ${checklist.detail_kerusakan}`, { indent: 20 });
  }
  if (checklist.violating_vendor_name) {
    doc.text(`• Pihak Penanggung Jawab Logistik: Vendor ${checklist.violating_vendor_name}`, { indent: 20 });
  }
  const borrowedInventories = bapData.booking?.inventories || [];
  if (borrowedInventories.length > 0) {
    const invLine = borrowedInventories
      .map((bi: any) => `${bi.quantity_borrowed} ${bi.inventory?.unit || 'unit'} ${bi.inventory?.item_name || '-'}`)
      .join(', ');
    doc.text(`• Verifikasi Pengembalian Inventaris Ekstra: ${invLine}`, { indent: 20 });
  }

  doc.moveDown(1.5);

  if (!isDamaged) {
    doc.font('Helvetica').text('Fasilitas dikembalikan dalam keadaan baik dan utuh seperti semula. Dengan ditandatanganinya berita acara ini, Pihak Pertama dinyatakan bebas dari klaim ganti rugi fisik.', 50, doc.y, { align: 'justify', width: 495 });
  } else {
    doc.font('Helvetica-Bold').fillColor('red').text('Ditemukan kerusakan/kekurangan sebagaimana tertera pada matriks inspeksi. Pihak Pertama bersedia mematuhi proses ganti rugi sesuai SOP Universitas Hasanuddin.', 50, doc.y, { align: 'justify', width: 495 });
    doc.fillColor('black');
  }

  const signatureY = doc.y + 40;

  if (bapData.signature_pengguna) {
    try {
      const penggunaBuffer = Buffer.from(bapData.signature_pengguna.replace(/^data:image\/\w+;base64,/, ''), 'base64');
      doc.image(penggunaBuffer, 50, signatureY, { width: 100, height: 75 });
    } catch {}
  }

  if (bapData.signature_pengelola) {
    try {
      const pengelolaBuffer = Buffer.from(bapData.signature_pengelola.replace(/^data:image\/\w+;base64,/, ''), 'base64');
      doc.image(pengelolaBuffer, 350, signatureY, { width: 100, height: 75 });
    } catch {}
  }

  doc.font('Helvetica-Bold').fontSize(10);
  doc.text(panitiaName, 50, signatureY + 80, { width: 150, align: 'left' });
  doc.font('Helvetica').text('Penanggung Jawab Acara', 50, signatureY + 95, { width: 150, align: 'left' });

  doc.font('Helvetica-Bold').text(pengelolaName, 350, signatureY + 80, { width: 150, align: 'left' });
  doc.font('Helvetica').text('Pengelola Fasilitas', 350, signatureY + 95, { width: 150, align: 'left' });

  doc.moveDown(4);
  doc.font('Helvetica-Oblique').fontSize(8)
    .text(`Ditandatangani digital pada: ${signedDate.toLocaleString('id-ID', { timeZone: 'Asia/Makassar' })} WITA`, 50, doc.y, { align: 'center', width: 495 });

  doc.end();
}

// GET /api/bap/token/:token/download (token-authorized PDF copy for signer/committee)
export const downloadBapPdfByToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = String(req.params.token);
    const bapData = await prisma.schedules.findUnique({
      where: { bap_token: token },
      include: {
        booking: {
          include: {
            user: true,
            inventories: {
              include: { inventory: true },
            },
          },
        },
        venue: true,
      },
    });

    if (!bapData) {
      res.status(404).json({ error: 'Tautan BAP tidak valid atau tidak ditemukan.' });
      return;
    }

    if (bapData.bap_status !== 'COMPLETED') {
      res.status(403).json({ error: 'BAP belum diselesaikan atau ditandatangani.' });
      return;
    }

    streamBapPdfDocument(bapData, res);
  } catch (error: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: error.message });
    }
  }
};

// GET /api/bap/:schedule_id/download
export const downloadBapPdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const schedule_id = String(req.params.schedule_id);

    const user = (req as any).user;

    const bapData = await prisma.schedules.findUnique({
      where: { id: schedule_id },
      include: {
        booking: {
          include: {
            user: true,
            inventories: {
              include: { inventory: true },
            },
          }
        },
        venue: true
      }
    });

    if (!bapData) {
      res.status(404).json({ error: 'Jadwal tidak ditemukan.' });
      return;
    }

    // Otorisasi Akses
    const isPengguna = ['mahasiswa', 'fakultas', 'internal_institusi', 'umum_komersial'].includes(user.role);
    if (isPengguna) {
      if (user.id !== bapData.booking.user_id) {
        res.status(403).json({ error: 'Akses ditolak. BAP ini bukan milik instansi Anda.' });
        return;
      }
    } else if (!['pengelola', 'kasubdit', 'auditor', 'it_admin'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }

    if (bapData.bap_status !== 'COMPLETED') {
      res.status(403).json({ error: 'BAP belum diselesaikan atau ditandatangani.' });
      return;
    }

    streamBapPdfDocument(bapData, res);
  } catch (error: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: error.message });
    }
  }
};
