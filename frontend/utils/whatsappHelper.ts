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

function cleanRevokeReason(rawNotes?: string | null): string {
  if (!rawNotes) return '';
  return rawNotes
    .trim()
    .replace(/^Dibatalkan paksa\s*\(Force Majeure\)\.?\s*(Alasan:\s*)?/i, '')
    .trim();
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
    const cleanReason = cleanRevokeReason(adminNotes);
    return (
      `Yth. Panitia *${eventName}*${requester},\n` +
      `Mohon maaf, pengajuan Anda yang sebelumnya disetujui:\n\n` +
      `• ID Tiket: ${bookingCode}\n` +
      `• Nomor Surat: ${nomorSurat}\n` +
      `• Fasilitas: ${venueText} (${eventDateText})\n\n` +
      `Terpaksa kami *CABUT (Force Majeure)*` +
      `${cleanReason ? ` dengan alasan:\n"${cleanReason}"` : '.'}\n\n` +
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
    case 'REVOKED': {
      const cleanReason = cleanRevokeReason(adminNotes);
      return (
        `Yth. Admin/Kasubdit Baruga Reserve Unhas,\n` +
        `Kami dari panitia *${eventName}* (ID Tiket: ${bookingCode}, No. Surat: ${nomorSurat}) menerima pemberitahuan pencabutan jadwal (Force Majeure)` +
        `${cleanReason ? ` dengan alasan: "${cleanReason}"` : '.'}\n\n` +
        `Mohon arahan mengenai pengajuan jadwal pengganti melalui jalur Reschedule Prioritas. Terima kasih.`
      );
    }
    default:
      return (
        `Halo Admin Baruga Reserve Unhas,\n` +
        `Saya *${requester}* ingin menanyakan status pengajuan *${eventName}* (ID Tiket: ${bookingCode}, ${venueText}, ${eventDateText}). Terima kasih.`
      );
  }
}

export type PengelolaPanitiaTopic =
  | 'PREP'
  | 'VENDOR_REMINDER'
  | 'LOADING'
  | 'INVENTORY'
  | 'BAP_CLEARANCE';

export type PengelolaVendorTopic =
  | 'VENDOR_ARRIVAL'
  | 'VENDOR_WINDOW_ALERT'
  | 'VENDOR_CHECKOUT';

export const PENGELOLA_PANITIA_TOPICS: Array<{
  key: PengelolaPanitiaTopic;
  label: string;
}> = [
  { key: 'PREP', label: '📋 Persiapan / Gladi' },
  { key: 'VENDOR_REMINDER', label: '⏳ Pengingat Data Vendor' },
  { key: 'LOADING', label: '📦 Koordinasi Loading' },
  { key: 'INVENTORY', label: '🪑 Inventaris Ekstra' },
  { key: 'BAP_CLEARANCE', label: '📝 Inspeksi Final (BAP)' },
];

export const PENGELOLA_VENDOR_TOPICS: Array<{
  key: PengelolaVendorTopic;
  label: string;
}> = [
  { key: 'VENDOR_ARRIVAL', label: '🚚 Konfirmasi Masuk & Gatepass' },
  { key: 'VENDOR_WINDOW_ALERT', label: '⏰ Pengingat Jendela Loading' },
  { key: 'VENDOR_CHECKOUT', label: '✅ Check-Out / Bongkar Selesai' },
];

export interface PengelolaWaContext {
  eventName: string;
  bookingCode?: string | null;
  nomorSurat?: string | null;
  requesterName?: string | null;
  venueName?: string | null;
  scheduleDateText?: string | null;
  scheduleTimeText?: string | null;
  vendorDeadlineText?: string | null;
  isGladi?: boolean;
}

export interface PengelolaVendorContext {
  vendorName: string;
  vendorCategory?: string | null;
  picName?: string | null;
  loadingStartText?: string | null;
  unloadingEndText?: string | null;
}

export function buildPengelolaPanitiaWaMessage(
  ctx: PengelolaWaContext,
  topic: PengelolaPanitiaTopic = 'LOADING'
): string {
  const eventName = ctx.eventName || 'Kegiatan';
  const requester = ctx.requesterName ? ` (${ctx.requesterName})` : '';
  const venue = ctx.venueName || 'Baruga A.P. Pettarani';
  const bookingCode = ctx.bookingCode || '-';
  const dateText = ctx.scheduleDateText || '-';
  const timeText = ctx.scheduleTimeText || '-';

  switch (topic) {
    case 'PREP':
      return (
        `Halo Panitia *${eventName}*${requester},\n` +
        `Kami dari Pengelola *${venue}* Universitas Hasanuddin bersiap menyambut jadwal ` +
        `${ctx.isGladi ? '*Gladi Resik*' : '*Pelaksanaan Acara*'} pada ${dateText} (${timeText}) [ID: ${bookingCode}].\n\n` +
        `Mohon konfirmasi jam kedatangan perwakilan panitia di lokasi serta kesiapan teknis/inventaris sebelum pintu fasilitas dibuka. Terima kasih.`
      );
    case 'VENDOR_REMINDER': {
      const deadlineNote = ctx.vendorDeadlineText ? `maks. ${ctx.vendorDeadlineText} / H-3 jadwal` : 'maks. H-3 acara';
      return (
        `Halo Panitia *${eventName}*${requester},\n` +
        `Kami dari Pengelola *${venue}* Unhas mencatat pengajuan Anda (${bookingCode}) berencana menggunakan vendor eksternal, namun data manifes vendor belum dilengkapi.\n\n` +
        `Mohon segera melengkapi data vendor, PIC, dan kategori di menu *Ruang Kerja Saya* (${deadlineNote}) lalu mengunduh ulang Surat Izin agar Gatepass Vendor terbit. Terima kasih.`
      );
    }
    case 'INVENTORY':
      return (
        `Halo Panitia *${eventName}*${requester},\n` +
        `Terkait penggunaan inventaris ekstra untuk kegiatan di *${venue}* (${dateText}) [ID: ${bookingCode}], mohon perwakilan panitia merapat ke Ruang Pengelola untuk pengecekan dan serah terima unit. Terima kasih.`
      );
    case 'BAP_CLEARANCE':
      return (
        `Halo Panitia *${eventName}*${requester},\n` +
        `Waktu penggunaan *${venue}* untuk acara *${eventName}* (${dateText}) telah selesai/memasuki penutupan.\n\n` +
        `Mohon Penanggung Jawab acara segera menemui Pengelola di lokasi untuk inspeksi final (*Clear Area*) dan penandatanganan digital *Berita Acara Pemeriksaan (BAP)*. Terima kasih.`
      );
    case 'LOADING':
    default:
      return (
        `Halo Panitia *${eventName}*${requester},\n` +
        `Mengingat jadwal di *${venue}* (${dateText}, ${timeText}) akan segera berlangsung, mohon bantuannya mengoordinasikan kedatangan tim logistik/vendor agar sesuai jendela waktu Gatepass dan Manifesto pada Surat Izin (${bookingCode}). Terima kasih.`
      );
  }
}

export function buildPengelolaVendorWaMessage(
  ctx: PengelolaWaContext,
  vendor: PengelolaVendorContext,
  topic: PengelolaVendorTopic = 'VENDOR_ARRIVAL'
): string {
  const eventName = ctx.eventName || 'Kegiatan';
  const venue = ctx.venueName || 'Baruga A.P. Pettarani';
  const bookingCode = ctx.bookingCode || '-';
  const picName = vendor.picName || 'PIC Vendor';
  const vendorName = vendor.vendorName || 'Vendor';
  const category = (vendor.vendorCategory || 'Logistik').replace(/_/g, ' ');
  const loadingStart = vendor.loadingStartText || '-';
  const unloadingEnd = vendor.unloadingEndText || '-';

  switch (topic) {
    case 'VENDOR_WINDOW_ALERT':
      return (
        `Halo ${picName} (*${vendorName}*),\n` +
        `Terkait pengangkutan logistik (${category}) untuk acara *${eventName}* di *${venue}*:\n` +
        `Sesuai jadwal sistem, jendela waktu Gatepass Anda adalah *${loadingStart} s/d ${unloadingEnd}*.\n\n` +
        `Mohon koordinasi apabila terdapat keterlambatan atau kedatangan lebih awal, karena Satpam & Pengelola melakukan check-in/check-out sesuai jendela waktu resmi Gatepass (${bookingCode}). Terima kasih.`
      );
    case 'VENDOR_CHECKOUT':
      return (
        `Halo ${picName} (*${vendorName}*),\n` +
        `Kami dari Pengelola *${venue}* Unhas mengonfirmasi proses pembongkaran (unloading) kategori *${category}* untuk acara *${eventName}* (${bookingCode}).\n\n` +
        `Mohon pastikan seluruh perlengkapan telah dikeluarkan dan area loading bersih kembali agar kami dapat melakukan verifikasi *Check-Out* vendor. Terima kasih.`
      );
    case 'VENDOR_ARRIVAL':
    default:
      return (
        `Halo ${picName} dari *${vendorName}* (${category}),\n` +
        `Kami dari Tim Pengelola *${venue}* Universitas Hasanuddin mengonfirmasi jadwal akses logistik untuk acara *${eventName}* (ID Tiket: ${bookingCode}):\n\n` +
        `• Jadwal Masuk (Loading): ${loadingStart}\n` +
        `• Batas Keluar (Unloading): ${unloadingEnd}\n\n` +
        `Mohon konfirmasi estimasi jam kedatangan armada di lokasi dan pastikan kru membawa identitas PIC sesuai daftar Gatepass. Terima kasih.`
      );
  }
}
