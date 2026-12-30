export type ApplicantRoleKey =
  | 'mahasiswa'
  | 'fakultas'
  | 'internal_institusi'
  | 'umum_komersial';

export interface ApplicantRoleConfig {
  key: ApplicantRoleKey;
  label: string;
  shortLabel: string;
  subtitle: string;
  nameLabel: string;
  namePlaceholder: string;
  deptLabel: string;
  deptShortLabel: string;
  deptPlaceholder: string;
  emailPlaceholder: string;
  emailHint: string;
  docLabel: string;
  docShortLabel: string;
  docHint: string;
  bookingNote: string;
}

export const APPLICANT_ROLES: ApplicantRoleConfig[] = [
  {
    key: 'mahasiswa',
    label: 'Mahasiswa / Ormawa',
    shortLabel: 'Mahasiswa',
    subtitle: 'UKM, BEM, Himpunan, atau Panitia Mahasiswa Unhas',
    nameLabel: 'Nama Lengkap Penanggung Jawab / Ketua Panitia',
    namePlaceholder: 'Mis. Andi Muh. Akbar',
    deptLabel: 'Nama Organisasi (UKM / BEM / Himpunan) & Fakultas',
    deptShortLabel: 'Organisasi / Fakultas',
    deptPlaceholder: 'Mis. BEM KM Unhas / HMJ Teknik Sipil',
    emailPlaceholder: 'nama@student.unhas.ac.id',
    emailHint: 'Disarankan menggunakan email @student.unhas.ac.id (email aktif lain juga diperbolehkan).',
    docLabel: 'Unggah KTM Penanggung Jawab atau SK Kepengurusan Ormawa',
    docShortLabel: 'KTM / SK Ormawa',
    docHint: 'PDF, JPG, atau PNG (maks. 5 MB) untuk verifikasi identitas mahasiswa/ormawa.',
    bookingNote:
      'Saat mengajukan pemesanan nanti, akun Mahasiswa wajib melampirkan Surat Permohonan dan Surat Rekomendasi Kemahasiswaan/Fakultas (batas jadwal maks. H+3 bulan).',
  },
  {
    key: 'fakultas',
    label: 'Fakultas / Departemen',
    shortLabel: 'Fakultas / Unit',
    subtitle: 'Kegiatan resmi Fakultas, Sekolah Pascasarjana, atau Prodi',
    nameLabel: 'Nama PIC / Dosen / Tenaga Kependidikan',
    namePlaceholder: 'Mis. Dr. Ahmad Fauzi, S.T., M.T.',
    deptLabel: 'Nama Fakultas / Departemen / Program Studi',
    deptShortLabel: 'Fakultas / Prodi',
    deptPlaceholder: 'Mis. Fakultas Ekonomi dan Bisnis Unhas',
    emailPlaceholder: 'pic.fakultas@unhas.ac.id',
    emailHint: 'Disarankan menggunakan email resmi @unhas.ac.id (diperbolehkan email aktif panitia/unit).',
    docLabel: 'Unggah Kartu Pegawai (Karpeg/NIDN) atau Surat Tugas Dekanat',
    docShortLabel: 'Karpeg / Surat Tugas',
    docHint: 'PDF, JPG, atau PNG (maks. 5 MB) sebagai bukti perwakilan resmi fakultas/departemen.',
    bookingNote:
      'Akun Fakultas dapat mengajukan jadwal hingga 6 bulan ke depan dengan melampirkan Surat Permohonan resmi fakultas/unit.',
  },
  {
    key: 'internal_institusi',
    label: 'Internal Institusi',
    shortLabel: 'Internal Institusi',
    subtitle: 'Direktorat, Biro, Lembaga, UPT, atau Unit Kerja Rektorat Unhas',
    nameLabel: 'Nama PIC / Pejabat Penghubung Unit',
    namePlaceholder: 'Mis. Nurul Hidayah, S.Sos.',
    deptLabel: 'Nama Biro / Direktorat / Lembaga / Unit Kerja',
    deptShortLabel: 'Unit Kerja',
    deptPlaceholder: 'Mis. Direktorat Kemahasiswaan / LPPM Unhas',
    emailPlaceholder: 'unitkerja@unhas.ac.id',
    emailHint: 'Disarankan menggunakan email resmi @unhas.ac.id (diperbolehkan email aktif unit/panitia).',
    docLabel: 'Unggah Kartu Pegawai / Surat Penugasan Resmi Unit Kerja',
    docShortLabel: 'Karpeg / Penugasan Unit',
    docHint: 'PDF, JPG, atau PNG (maks. 5 MB) untuk verifikasi perwakilan unit kerja Unhas.',
    bookingNote:
      'Akun Internal Institusi dapat mengajukan jadwal hingga 6 bulan ke depan dengan melampirkan Surat Permohonan resmi unit.',
  },
  {
    key: 'umum_komersial',
    label: 'Eksternal / EO / Umum',
    shortLabel: 'Eksternal / EO',
    subtitle: 'Perusahaan, Event Organizer, Instansi Luar, atau Masyarakat Umum',
    nameLabel: 'Nama Penanggung Jawab (PIC)',
    namePlaceholder: 'Mis. Budi Santoso',
    deptLabel: 'Nama Perusahaan / Instansi / Event Organizer',
    deptShortLabel: 'Perusahaan / Instansi',
    deptPlaceholder: 'Mis. PT Media Kreasi Sulsel',
    emailPlaceholder: 'pic@perusahaan.com',
    emailHint: 'Gunakan alamat email aktif perusahaan, EO, atau penanggung jawab acara.',
    docLabel: 'Unggah KTP Penanggung Jawab atau NIB Perusahaan',
    docShortLabel: 'KTP / NIB Perusahaan',
    docHint: 'PDF, JPG, atau PNG (maks. 5 MB) untuk verifikasi KYC entitas eksternal.',
    bookingNote:
      'Setelah disetujui KYC oleh Kasubdit, akun Eksternal dapat mengajukan jadwal hingga 6 bulan ke depan dan mendaftarkan vendor logistik jika diperlukan.',
  },
];

export function getApplicantRoleConfig(role?: string | null): ApplicantRoleConfig {
  return APPLICANT_ROLES.find((r) => r.key === role) || APPLICANT_ROLES[3];
}
