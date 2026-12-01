import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';
import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';
import { FRONTEND_URL } from '../config/env';
import { recordAuditLog } from '../services/audit.service';

const prisma = new PrismaClient();

// POST /api/bap/init
export const initBap = async (req: Request, res: Response): Promise<void> => {
  try {
    const { schedule_id, bap_checklist, signature_pengelola } = req.body;

    if (!schedule_id || !signature_pengelola) {
      res.status(400).json({ error: 'Data tidak lengkap.' });
      return;
    }

    const pengelolaUser = await prisma.users.findUnique({ where: { id: (req as any).user.id } });
    if (pengelolaUser) {
      bap_checklist.pengelola_name = pengelolaUser.name;
    }

    const token = uuidv4();

    const schedule = await prisma.schedules.update({
      where: { id: schedule_id },
      data: {
        bap_status: 'IN_PROGRESS',
        bap_checklist,
        signature_pengelola,
        bap_token: token
      },
      include: {
        booking: true
      }
    });

    const signUrl = `${FRONTEND_URL}/bap/sign/${token}`;
    const waMessage = encodeURIComponent(`Halo Panitia, inspeksi fasilitas telah kami lakukan. Mohon klik tautan berikut untuk meninjau hasil inspeksi dan membubuhkan tanda tangan digital Anda sebagai bukti serah terima (Clear Area): ${signUrl}. Tautan ini kedaluwarsa dalam 2 jam.`);
    
    // We expect the frontend to open this URL
    const waUrl = schedule.booking.whatsapp_number ? `https://wa.me/${schedule.booking.whatsapp_number}?text=${waMessage}` : null;

    res.status(200).json({
      message: 'BAP diinisialisasi',
      data: {
        token,
        waUrl,
        signUrl
      }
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
      res.status(400).json({ error: 'BAP ini sudah selesai dan ditandatangani.' });
      return;
    }

    res.status(200).json({ data: schedule });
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

      await recordAuditLog(tx, {
        actorId: updated.booking.user_id,
        action: 'SIGN_BAP',
        targetEntity: 'Schedule',
        targetId: updated.id,
        oldValue: { bap_status: 'IN_PROGRESS' },
        newValue: { bap_status: 'COMPLETED', booking_id: updated.booking_id },
        req,
      });

      return updated;
    });

    // Notify via WhatsApp (Mock)
    console.log(`[WhatsApp Mock] Sending BAP completion to ${updatedSchedule.booking.whatsapp_number || updatedSchedule.booking.user.email}. Download endpoint: /api/bap/${updatedSchedule.id}/download`);

    res.status(200).json({ message: 'BAP Berhasil diselesaikan.', downloadUrl: `/api/bap/${updatedSchedule.id}/download` });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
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
          include: { user: true }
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
    } else if (user.role !== 'pengelola' && user.role !== 'kasubdit') {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }

    if (bapData.bap_status !== 'COMPLETED') {
      res.status(403).json({ error: 'BAP belum diselesaikan atau ditandatangani.' });
      return;
    }

    const doc = new PDFDocument({ margin: 50 });
    
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="BAP_${bapData.booking.booking_code}.pdf"`);
    
    doc.pipe(res);

    const startY = 50;
    const marginX = 50;
    const docWidth = 595.28; // Lebar A4
    const endX = docWidth - marginX;

    const logoPath = path.join(__dirname, '../../assets/images/logo-unhas.png');
    if (fs.existsSync(logoPath)) {
      doc.image(logoPath, marginX, startY, { width: 60 });
    }

    const textStartX = marginX + 70 + 15; // 135
    const textStartY = startY + 18; // Turun agar sejajar tengah dengan logo dan merapatkan space bawah
    
    doc.font('Helvetica').fontSize(11).fillColor('#000000');
    doc.text('KEMENTERIAN PENDIDIKAN TINGGI, SAINS,', textStartX, textStartY, { width: 300, align: 'left' });
    doc.text('DAN TEKNOLOGI', textStartX, doc.y, { width: 300, align: 'left' });
    
    doc.font('Helvetica-Bold').fontSize(15);
    doc.text('UNIVERSITAS HASANUDDIN', textStartX, doc.y, { width: 300, align: 'left' });

    const addressStartX = 350;
    const addressWidth = endX - addressStartX; // 195.28
    
    doc.font('Helvetica').fontSize(9);
    doc.text('Jalan Perintis Kemerdekaan Km. 10', addressStartX, textStartY, { width: addressWidth, align: 'right' });
    doc.text('Tamalanrea, Makassar 90245', addressStartX, doc.y, { width: addressWidth, align: 'right' });
    doc.text('e-mail: office@unhas.ac.id', addressStartX, doc.y, { width: addressWidth, align: 'right' });
    doc.text('Laman: www.unhas.ac.id', addressStartX, doc.y, { width: addressWidth, align: 'right' });

    const lineY = startY + 75; // Menurun dari elemen terbawah
    doc.moveTo(marginX, lineY)
       .lineTo(endX, lineY)
       .lineWidth(2)
       .stroke();

    doc.moveTo(marginX, lineY + 3)
       .lineTo(endX, lineY + 3)
       .lineWidth(1)
       .stroke();

    doc.lineWidth(1);
    doc.x = 50;
    doc.y = lineY + 30;

    doc.font('Helvetica-Bold').fontSize(12).text('BERITA ACARA PEMERIKSAAN', 50, doc.y, { align: 'center', width: 495 });
    doc.font('Helvetica').fontSize(10).text(`Nomor: ${bapData.booking.nomor_surat || bapData.booking.booking_code}`, 50, doc.y, { align: 'center', width: 495 });
    doc.moveDown(2);

    const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const signedDate = bapData.bap_signed_at ? new Date(bapData.bap_signed_at) : new Date();
    const formatHari = days[signedDate.getDay()];
    const formatTanggal = signedDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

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
        const penggunaBuffer = Buffer.from(bapData.signature_pengguna.replace(/^data:image\/\w+;base64,/, ""), 'base64');
        doc.image(penggunaBuffer, 50, signatureY, { width: 100, height: 75 });
      } catch (e) {}
    }

    if (bapData.signature_pengelola) {
      try {
        const pengelolaBuffer = Buffer.from(bapData.signature_pengelola.replace(/^data:image\/\w+;base64,/, ""), 'base64');
        doc.image(pengelolaBuffer, 350, signatureY, { width: 100, height: 75 });
      } catch (e) {}
    }

    doc.font('Helvetica-Bold').fontSize(10);
    doc.text(panitiaName, 50, signatureY + 80, { width: 150, align: 'left' });
    doc.font('Helvetica').text('Penanggung Jawab Acara', 50, signatureY + 95, { width: 150, align: 'left' });

    doc.font('Helvetica-Bold').text(pengelolaName, 350, signatureY + 80, { width: 150, align: 'left' });
    doc.font('Helvetica').text('Pengelola Fasilitas', 350, signatureY + 95, { width: 150, align: 'left' });

    doc.moveDown(4);
    doc.font('Helvetica-Oblique').fontSize(8)
       .text(`Ditandatangani digital pada: ${signedDate.toLocaleString('id-ID')}`, 50, doc.y, { align: 'center', width: 495 });

    doc.end();
  } catch (error: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: error.message });
    }
  }
};
