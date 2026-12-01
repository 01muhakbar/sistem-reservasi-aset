export const generateWAMessage = (status: string, eventName: string) => { 
  switch (status.toUpperCase()) { 
    case 'PENDING': 
      return encodeURIComponent(`Halo, kami dari Subdirektorat Tata Usaha Rumah Tangga dan Keprotokolan Universitas Hasanuddin. Terkait pengajuan *${eventName}*, kami butuh konfirmasi lanjutan: Apakah kegiatan ini melibatkan pihak sponsor komersial luar? Hal ini berkaitan dengan skema tarif Pendapatan Negara Bukan Pajak (PNBP) untuk penggunaan fasilitas.`); 
    case 'APPROVED': 
      return encodeURIComponent(`Selamat, pengajuan fasilitas untuk *${eventName}* telah disetujui. Surat Izin Penggunaan Fasilitas sudah diterbitkan oleh sistem. Silakan login ke Ruang Kerja Anda di Baruga Reserve untuk mengunduh dokumen legalitas tersebut sebagai bukti serah terima kepada petugas lapangan.`); 
    case 'REVOKED': 
      return encodeURIComponent(`Mohon maaf, pengajuan *${eventName}* harus kami cabut sementara karena adanya benturan dengan agenda prioritas institusi (Force Majeure). Hak reservasi Anda tidak hilang. Silakan login kembali ke sistem Baruga Reserve untuk memilih jadwal pengganti melalui jalur prioritas di Ruang Kerja Anda.`); 
    default: 
      return ''; 
  } 
};

export const generatePengelolaWAMessage = (type: string, eventName: string) => {
  switch (type.toUpperCase()) {
    case 'LOADING':
      return encodeURIComponent(`Halo Panitia *${eventName}*, kami dari Pengelola Baruga A.P. Pettarani. Mengingat jadwal akan segera dimulai, mohon konfirmasi estimasi waktu kedatangan tim logistik/vendor Anda. Harap pastikan barang yang masuk sesuai dengan Manifesto Logistik.`);
    case 'INVENTORY':
      return encodeURIComponent(`Halo Panitia *${eventName}*, dari pantauan kami terdapat permohonan penambahan fasilitas (Inventaris Ekstra). Mohon perwakilan panitia merapat ke Ruang Pengelola untuk menandatangani form penambahan inventaris sebelum barang kami keluarkan.`);
    case 'BAP_CLEARANCE':
      return encodeURIComponent(`Halo Panitia *${eventName}*, waktu penggunaan fasilitas telah selesai. Mohon Penanggung Jawab acara segera menemui Pengelola di lokasi untuk inspeksi final (Clear Area). Berita Acara Pemeriksaan (BAP) wajib diselesaikan sebelum tim meninggalkan area Baruga.`);
    default:
      return '';
  }
};
