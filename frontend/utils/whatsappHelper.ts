export type WaPendingTopic =
  | 'DEFAULT_VERIFICATION'
  | 'DOCUMENTS'
  | 'VENDOR_PENDING'
  | 'SCHEDULE_CONFLICT';

export interface WaBookingContext {
  status: string;
  eventName: string;
  bookingCode?: string | null;
  nomorSurat?: string | null;
  requesterName?: string | null;
  venueNames?: string[] | string | null;
  eventDateText?: string | null;
  adminNotes?: string | null;
}

export const PENDING_WA_TOPICS: Array<{
  key: WaPendingTopic;
  label: string;
}> = [
  { key: 'DEFAULT_VERIFICATION', label: '💼 Sponsor & Kelengkapan (Default)' },
  { key: 'DOCUMENTS', label: '📄 Revisi / Kelengkapan Berkas' },
  { key: 'VENDOR_PENDING', label: '🚚 Detail Vendor Eksternal' },
  { key: 'SCHEDULE_CONFLICT', label: '📅 Klarifikasi / Bentrok Jadwal' },
];

export function normalizeWaPhone(phone?: string | null): string {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith('8')) {
    return `62${digits}`;
  }
  return digits;
}

export function buildWaUrl(phone?: string | null, rawMessage?: string): string {
  const normalized = normalizeWaPhone(phone);
  if (!normalized) return '';
  const encoded = encodeURIComponent(rawMessage || '');
  return `https://wa.me/${normalized}?text=${encoded}`;
}

function formatVenueText(venueNames?: string[] | string | null): string {
  if (Array.isArray(venueNames)) {
    const clean = venueNames.filter((v) => typeof v === 'string' && v.trim().length > 0);
    return clean.length > 0 ? clean.join(', ') : 'Fasilitas Baruga Unhas';
  }
  if (typeof venueNames === 'string' && venueNames.trim().length > 0) {
    return venueNames.trim();
  }
  return 'Fasilitas Baruga Unhas';
}

export function buildKasubditWaMessage(
  ctx: WaBookingContext,
  pendingTopic: WaPendingTopic = 'DEFAULT_VERIFICATION'
): string {
  const status = (ctx.status || 'PENDING').toUpperCase();
  const eventName = ctx.eventName || 'Kegiatan';
  const requester = ctx.requesterName ? ` (${ctx.requesterName})` : '';
  const bookingCode = ctx.bookingCode || '-';
  const nomorSurat = ctx.nomorSurat || 'Belum diterbitkan';
  const venueText = formatVenueText(ctx.venueNames);
  const eventDateText = ctx.eventDateText || '-';
  const adminNotes = ctx.adminNotes?.trim();

  if (status === 'PENDING') {
    switch (pendingTopic) {
      case 'DOCUMENTS':
        return (
          `Yth. Panitia *${eventName}*${requester},\n` +
          `Kami dari Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan Universitas Hasanuddin sedang memeriksa berkas pengajuan Anda:\n\n` +
          `• ID Tiket: ${bookingCode}\n` +
          `• Fasilitas: ${venueText}\n` +
          `• Jadwal Hari H: ${eventDateText}\n\n` +
          `Mohon konfirmasi/perbaikan terkait kelengkapan dokumen (Surat Permohonan / Surat Rekomendasi) agar pengajuan Anda dapat segera kami proses. Terima kasih.`
        );
      case 'VENDOR_PENDING':
        return (
          `Yth. Panitia *${eventName}*${requester},\n` +
          `Kami dari Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan Universitas Hasanuddin meninjau pengajuan Anda:\n\n` +
          `• ID Tiket: ${bookingCode}\n` +
          `• Fasilitas: ${venueText}\n` +
          `• Jadwal Hari H: ${eventDateText}\n\n` +
          `Terpantau pengisian *Detail Vendor Eksternal* pada pengajuan ini masih berstatus menyusul. Mohon konfirmasi perkiraan waktu pengisian manifest vendor/logistik (batas akhir H-3 acara) melalui Ruang Kerja Saya. Terima kasih.`
        );
      case 'SCHEDULE_CONFLICT':
        return (
          `Yth. Panitia *${eventName}*${requester},\n` +
          `Kami dari Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan Universitas Hasanuddin ingin berkoordinasi mengenai pengajuan Anda:\n\n` +
          `• ID Tiket: ${bookingCode}\n` +
          `• Fasilitas: ${venueText}\n` +
          `• Jadwal Hari H: ${eventDateText}\n\n` +
          `Mohon konfirmasi terkait jadwal pelaksanaan/gladi resik karena terdapat agenda lain yang berdekatan atau bersinggungan pada tanggal tersebut. Terima kasih.`
        );
      case 'DEFAULT_VERIFICATION':
      default:
        return (
          `Yth. Panitia *${eventName}*${requester},\n` +
          `Kami dari Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan Universitas Hasanuddin sedang memverifikasi pengajuan Anda:\n\n` +
          `• ID Tiket: ${bookingCode}\n` +
          `• Fasilitas: ${venueText}\n` +
          `• Jadwal Hari H: ${eventDateText}\n\n` +
          `Mohon konfirmasi apakah dalam acara tersebut terdapat pihak sponsor atau tidak? (Hal ini berkaitan dengan verifikasi kelengkapan pengajuan serta ketentuan tarif/PNBP penggunaan fasilitas). Mohon juga pastikan seluruh berkas permohonan sudah lengkap agar verifikasi dapat segera kami lanjutkan. Terima kasih.`
        );
    }
  }

  if (status === 'PENDING_RESCHEDULE') {
    return (
      `Yth. Panitia *${eventName}*${requester},\n` +
      `Kami dari Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan Unhas telah menerima pengajuan *Jadwal Pengganti (Reschedule)* Anda:\n\n` +
      `• ID Tiket: ${bookingCode}\n` +
      `• Fasilitas: ${venueText}\n` +
      `• Usulan Jadwal Baru: ${eventDateText}\n\n` +
      `Mohon konfirmasi kesiapan jadwal pengganti tersebut (serta informasi apakah terdapat perubahan logistik atau sponsor) agar dapat segera kami proses persetujuannya. Terima kasih.`
    );
  }

  if (status === 'APPROVED') {
    return (
      `Yth. Panitia *${eventName}*${requester},\n` +
      `Selamat! Pengajuan reservasi fasilitas Anda telah *DISETUJUI*.\n\n` +
      `• ID Tiket: ${bookingCode}\n` +
      `• Nomor Surat Izin: ${nomorSurat}\n` +
      `• Fasilitas: ${venueText}\n` +
      `• Jadwal Hari H: ${eventDateText}\n\n` +
      `Silakan login ke *Ruang Kerja Saya* di Baruga Reserve untuk mengunduh Surat Izin Penggunaan Fasilitas resmi dan melengkapi data vendor (jika ada) maksimal H-3 acara. Terima kasih.`
    );
  }

  if (status === 'REJECTED') {
    return (
      `Yth. Panitia *${eventName}*${requester},\n` +
      `Mohon maaf, pengajuan reservasi fasilitas Anda dengan rincian:\n\n` +
      `• ID Tiket: ${bookingCode}\n` +
      `• Fasilitas: ${venueText}\n` +
      `• Jadwal Diajukan: ${eventDateText}\n\n` +
      `Saat ini *BELUM DAPAT DISETUJUI (Ditolak)*` +
      `${adminNotes ? ` dengan catatan:\n"${adminNotes}"` : '.'}\n\n` +
      `Silakan perbaiki kendala tersebut dan ajukan kembali permohonan baru melalui portal Baruga Reserve. Jika memerlukan klarifikasi, silakan balas pesan ini. Terima kasih.`
    );
  }

  if (status === 'REVOKED') {
    return (
      `Yth. Panitia *${eventName}*${requester},\n` +
      `Mohon maaf, pengajuan Anda yang sebelumnya disetujui:\n\n` +
      `• ID Tiket: ${bookingCode}\n` +
      `• Nomor Surat: ${nomorSurat}\n` +
      `• Fasilitas: ${venueText} (${eventDateText})\n\n` +
      `Terpaksa kami *CABUT SEMENTARA (Force Majeure)*` +
      `${adminNotes ? ` dengan alasan:\n"${adminNotes}"` : '.'}\n\n` +
      `Hak reservasi Anda tetap kami prioritaskan. Silakan buka *Ruang Kerja Saya* atau halaman pelacakan tiket untuk memilih *Jadwal Pengganti (Reschedule Prioritas)*. Terima kasih.`
    );
  }

  if (status === 'CANCELED' || status === 'CANCELLED') {
    return (
      `Yth. Panitia *${eventName}*${requester},\n` +
      `Kami mengonfirmasi bahwa pengajuan dengan ID Tiket *${bookingCode}* untuk fasilitas ${venueText} (${eventDateText}) saat ini berstatus *DIBATALKAN*.\n\n` +
      `Jika membutuhkan penjadwalan ulang di tanggal lain, silakan ajukan kembali melalui portal Baruga Reserve. Terima kasih.`
    );
  }

  return (
    `Yth. Panitia *${eventName}*${requester},\n` +
    `Kami dari Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan Unhas menghubungi Anda terkait pengajuan dengan ID Tiket *${bookingCode}* (${venueText}, ${eventDateText}).\n\n` +
    `Mohon konfirmasi lanjutan mengenai pengajuan tersebut. Terima kasih.`
  );
}

// Backwards-compatible encoded wrapper
export const generateWAMessage = (
  status: string,
  eventName: string,
  extra?: Omit<WaBookingContext, 'status' | 'eventName'>
) => {
  return encodeURIComponent(
    buildKasubditWaMessage({
      status,
      eventName,
      ...extra,
    })
  );
};

export const generatePengelolaWAMessage = (type: string, eventName: string) => {
  switch (type.toUpperCase()) {
    case 'LOADING':
      return encodeURIComponent(
        `Halo Panitia *${eventName}*, kami dari Pengelola Baruga A.P. Pettarani. Mengingat jadwal akan segera dimulai, mohon konfirmasi estimasi waktu kedatangan tim logistik/vendor Anda. Harap pastikan barang yang masuk sesuai dengan Manifesto Logistik.`
      );
    case 'INVENTORY':
      return encodeURIComponent(
        `Halo Panitia *${eventName}*, dari pantauan kami terdapat permohonan penambahan fasilitas (Inventaris Ekstra). Mohon perwakilan panitia merapat ke Ruang Pengelola untuk menandatangani form penambahan inventaris sebelum barang kami keluarkan.`
      );
    case 'BAP_CLEARANCE':
      return encodeURIComponent(
        `Halo Panitia *${eventName}*, waktu penggunaan fasilitas telah selesai. Mohon Penanggung Jawab acara segera menemui Pengelola di lokasi untuk inspeksi final (Clear Area). Berita Acara Pemeriksaan (BAP) wajib diselesaikan sebelum tim meninggalkan area Baruga.`
      );
    default:
      return '';
  }
};

export function buildUserToAdminWaMessage(ctx: WaBookingContext): string {
  const status = (ctx.status || 'PENDING').toUpperCase();
  const eventName = ctx.eventName || 'Kegiatan';
  const requester = ctx.requesterName || 'Pemohon';
  const bookingCode = ctx.bookingCode || '-';
  const nomorSurat = ctx.nomorSurat || 'Belum diterbitkan';
  const venueText = formatVenueText(ctx.venueNames);
  const eventDateText = ctx.eventDateText || '-';
  const adminNotes = ctx.adminNotes?.trim();

  switch (status) {
    case 'DRAFT':
      return (
        `Halo Admin Baruga Reserve Unhas,\n` +
        `Saya *${requester}* sedang melengkapi pengajuan *${eventName}*:\n\n` +
        `• ID Tiket: ${bookingCode}\n` +
        `• Fasilitas: ${venueText}\n` +
        `• Jadwal Hari H: ${eventDateText}\n\n` +
        `Mohon arahan terkait proses unggah dokumen / finalisasi pengajuan agar dapat segera masuk antrean verifikasi. Terima kasih.`
      );
    case 'PENDING':
      return (
        `Yth. Admin/Kasubdit Baruga Reserve Unhas,\n` +
        `Saya *${requester}* ingin mengonfirmasi pengajuan *${eventName}* yang berstatus Menunggu Verifikasi:\n\n` +
        `• ID Tiket: ${bookingCode}\n` +
        `• Fasilitas: ${venueText}\n` +
        `• Jadwal Hari H: ${eventDateText}\n\n` +
        `Apakah seluruh berkas permohonan kami sudah sesuai, atau ada informasi tambahan (seperti data sponsor atau vendor) yang perlu kami lengkapi? Terima kasih.`
      );
    case 'PENDING_RESCHEDULE':
      return (
        `Yth. Admin/Kasubdit Baruga Reserve Unhas,\n` +
        `Saya *${requester}* telah mengajukan *Jadwal Pengganti (Reschedule)* untuk acara *${eventName}*:\n\n` +
        `• ID Tiket: ${bookingCode}\n` +
        `• Fasilitas: ${venueText}\n` +
        `• Usulan Jadwal Baru: ${eventDateText}\n\n` +
        `Mohon informasi perkembangan persetujuan jadwal pengganti tersebut. Terima kasih.`
      );
    case 'APPROVED':
      return (
        `Halo Admin/Pengelola Baruga Reserve Unhas,\n` +
        `Pengajuan kami untuk *${eventName}* telah *DISETUJUI*:\n\n` +
        `• ID Tiket: ${bookingCode}\n` +
        `• Nomor Surat: ${nomorSurat}\n` +
        `• Fasilitas: ${venueText}\n` +
        `• Jadwal Hari H: ${eventDateText}\n\n` +
        `Saya ingin berkonsultasi mengenai Surat Izin / persiapan teknis (gladi resik atau pengisian data vendor eksternal). Terima kasih.`
      );
    case 'REJECTED':
      return (
        `Yth. Admin/Kasubdit Baruga Reserve Unhas,\n` +
        `Saya *${requester}* dari acara *${eventName}* (ID Tiket: ${bookingCode}) telah menerima catatan penolakan` +
        `${adminNotes ? `: "${adminNotes}"` : '.'}\n\n` +
        `Mohon panduan bagian mana yang perlu kami perbaiki sebelum mengajukan permohonan ulang. Terima kasih.`
      );
    case 'REVOKED':
      return (
        `Yth. Admin/Kasubdit Baruga Reserve Unhas,\n` +
        `Kami dari panitia *${eventName}* (ID Tiket: ${bookingCode}, No. Surat: ${nomorSurat}) menerima pemberitahuan pencabutan jadwal (Force Majeure)` +
        `${adminNotes ? ` dengan alasan: "${adminNotes}"` : '.'}\n\n` +
        `Mohon arahan mengenai pengajuan jadwal pengganti melalui jalur Reschedule Prioritas. Terima kasih.`
      );
    default:
      return (
        `Halo Admin Baruga Reserve Unhas,\n` +
        `Saya *${requester}* ingin menanyakan status pengajuan *${eventName}* (ID Tiket: ${bookingCode}, ${venueText}, ${eventDateText}). Terima kasih.`
      );
  }
}
