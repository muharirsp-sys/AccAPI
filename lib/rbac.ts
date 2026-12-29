/*
 * Tujuan: Definisi role, permission module/action, dan helper akses halaman untuk RBAC internal aktif.
 * Caller: Better Auth admin plugin, dashboard layout/sidebar, admin user management, dan API admin permission.
 * Dependensi: better-auth default access controller.
 * Main Functions: normalizeRole, normalizePermissionMap, permissionMapForUser, canAccess, canAccessPathWithKeys (kunci tunggal atau `anyOf`).
 * Side Effects: Tidak ada; hanya normalisasi data permission in-memory.
 */
import { defaultAc } from "better-auth/plugins/admin/access";
import { DIVISI, IZIN_KASUS } from "./kasus/aturan";
import { IZIN_KELUHAN } from "./keluhan/aturan";
import { IZIN_PB_SEMUA } from "./pusat-barang/aturan";
import { IZIN_PEL_SEMUA } from "./pelanggan/aturan";
import { IZIN_JALAN, IZIN_PENGIRIMAN } from "./pengiriman/aturan";
import { IZIN_RETUR } from "./retur/aturan";
import { IZIN_STOK_HALAMAN } from "./stok/aturan";
import { IZIN_KREDIT_HALAMAN } from "./kredit/aturan";
import { IZIN_PT_SEMUA } from "./program-toko/aturan";
import { IZIN_MJ_SEMUA } from "./keberatan/aturan";
import { IZIN_NKA_SEMUA } from "./nka/aturan";
import { IZIN_GUDANG_SEMUA } from "./gudang/aturan";
import { IZIN_BELI_SEMUA } from "./pembelian/aturan";
import { IZIN_KAS_SEMUA } from "./kas/aturan";
import { IZIN_DANA_SEMUA } from "./dana/aturan";
import { IZIN_PROFIL_SEMUA } from "./profil-principal/aturan";
import { IZIN_MANAJEMEN_SEMUA } from "./manajemen/aturan";
import { IZIN_BUKU_SEMUA } from "./buku/aturan";
import { IZIN_PERIKSA_SEMUA } from "./periksa/aturan";
import { IZIN_HR_SEMUA } from "./hr/aturan";
import { IZIN_GAJI_SEMUA } from "./gaji/aturan";
import { IZIN_KINERJA_SEMUA } from "./kinerja/aturan";
import { IZIN_DOKUMEN_SEMUA } from "./dokumen/aturan";
import { IZIN_PEMASOK_SEMUA } from "./pemasok/aturan";
import { IZIN_OTOMATIS_SEMUA } from "./otomatis/aturan";
import { IZIN_UMUM_SEMUA } from "./umum/aturan";
import { IZIN_REKRUT_SEMUA } from "./rekrutmen/aturan";
import { IZIN_LATIH_SEMUA } from "./pelatihan/aturan";
import { IZIN_LIHAT_PROMO } from "./promo-persetujuan";
import type { PermissionModule } from "./rbac/registry";
import { IZIN_HALAMAN as IZIN_LAPORAN_SALES } from "./laporan-sales/kontrak";

export const appRoles = ["admin", "manager", "finance", "staff", "viewer"] as const;
export type AppRole = (typeof appRoles)[number];

export const roleLabels: Record<AppRole, string> = {
    admin: "Admin",
    manager: "Manager",
    finance: "Finance",
    staff: "Staff",
    viewer: "Viewer",
};

export const appModules = [
    "dashboard",
    "order",
    "api_wrapper",
    "payments",
    "sppd",
    "finance",
    "principles",
    "master_barang",
    "summary",
    "off_program_control",
    "reconciliation",
    "claim_workflow",
    "users",
    "sales_history",
    "laporan_harian",
    "rekapan_nota",
    "insentif_sales",
    // Web Sales: izin TERPISAH dari `order`. Sales tidak boleh dapat `order.create`
    // karena POST /orders internal menerima harga dari klien; jalur sales hanya kirim
    // kode, satuan, jumlah dan uangnya dihitung server.
    "websales",
    // Pelunasan (S6e-2, owner #5 10 Okt 2026): kirim sales-receipt ke Accurate dari wizard; ditegakkan server.
    "pelunasan",
    // Kasir ↔ Incaso (K1a BL-59): setoran per orang per hari lawan pelunasan Accurate; kunci di lib/rbac/registry.ts.
    "kasir",
    // Supervisor Review (owner 16 Okt 2026): ringkasan harian per salesman; kunci di lib/rbac/registry.ts, preset grup = docs/handover/RBAC_PRESET_SUPERVISOR_REVIEW.sql.
    "supervisor_review",
] as const;
export type AppModule = (typeof appModules)[number];

// Label tampil saja (audit desain 001 No 88: diseragamkan dengan nama menu dan bahasa tugas); KUNCI modul/aksi tidak berubah.
export const moduleLabels: Record<AppModule, string> = {
    dashboard: "Beranda",
    order: "Order Masuk",
    api_wrapper: "Formulir Accurate (AOL)",
    payments: "Pembayaran",
    sppd: "SPPD",
    finance: "Finance",
    principles: "Master dan Data Principal",
    master_barang: "Master Barang",
    summary: "Summary Promo",
    off_program_control: "OFF Program Control",
    reconciliation: "Rekonsiliasi",
    claim_workflow: "Claim Workflow",
    users: "User dan Izin",
    sales_history: "History Penjualan",
    laporan_harian: "Laporan Harian",
    rekapan_nota: "Rekapan Nota",
    insentif_sales: "Insentif Sales",
    websales: "Order Sales",
    pelunasan: "Pelunasan",
    kasir: "Kasir dan Incaso",
    supervisor_review: "Supervisor Review",
};

export const permissionActions = [
    "view",
    "create",
    "edit",
    "update",
    "delete",
    "upload",
    "export",
    "submit",
    "execute",
    "edit_settings",
    "upload_excel",
    "generate",
    "download",
    "approve",
    "transfer",
    "upload_proof",
    "post_accurate",
    "retry_post",
    "resolve_unknown",
    "override_duplicate",
    "repost_payment",
    "run",
    "email",
    "send",
    "sync",
    "manage",
    "print",
    "approve_takeout",
    "catat",
    "tutup",
    "buka",
    "view_dashboard",
    "view_all",
    "upload_target",
    "upload_progress",
    "input_support",
    "manage_payment",
    "manage_hierarchy",
    "kirim",
    // Robot Heinz menulis di Dome (owner 3 Des 2026) — kunci kapabilitas registry order; label saja, preset role lama tidak berubah.
    "robot_dome",
    // NOO toko baru (owner 13 Okt 2026) — label saja (registry form_kontrol; form_kontrol bukan AppModule, preset role lama tidak berubah).
    "noo_setujui", "noo_ktp", "noo_tautkan", "noo_pajak",
    // Check-in/check-out di luar lokasi toko (owner 12 Des 2026) — label saja, kapabilitas grup Admin.
    "lokasi_bebas",
    // Aksi OPC granular (registry off_program_control, alur SPV→SM→Claim→OM→Finance). Hanya untuk LABEL (S7-1): moduleActions
    // legacy OPC tetap 5 aksi, jadi preset role lama tidak berubah.
    "create_batch", "edit_returned_batch", "submit_batch", "sm_approve", "sm_return", "claim_review", "claim_final",
    "om_approve", "om_cancel", "finance_payment", "submit_refund", "audit_read", "audit_export", "audit_correct",
    "period_close", "period_unlock", "discount_view", "discount_manage", "potong_tagihan", "pantau_sales",
    // Pusat Pemulihan (owner 23 Des 2026) — label saja (registry pemulihan; bukan AppModule, preset role lama tidak berubah).
    "isi", "periksa", "kelola",
    // Persetujuan promo (owner Q795) — label saja (registry persetujuan_promo; bukan AppModule).
    "sm", "accounting",
    // Penutupan harian bertingkat (P0.4 4B): label saja, kapabilitas registry kasir; preset role lama tidak berubah.
    "tutup_accounting",
    // Pemeriksaan Tax klaim (owner 6 Nov 2026): label saja, kapabilitas registry claim_workflow; preset role lama (termasuk admin) tidak mendapatkannya.
    "tax_review",
    // Kasus antarbagian (P1.5): label saja (registry kasus; bukan AppModule).
    "jks", "master", "order", "promo", "incaso", "finance", "atur",
    // Kamus KPI (P0.6): label saja (registry kpi; bukan AppModule).
    "lihat", "sahkan_finance", "sahkan_sales",
    // Pusat Barang (P1.2): label saja (registry pusat_barang; bukan AppModule).
    "usul", "sahkan", "relasi", "gudang", "ganti_nama",
    // SuPer AI (P1.3): label saja (registry super_ai; bukan AppModule). `kelola` dipakai bersama Pusat Pemulihan.
    "panduan",
    // Pelanggan 360 (P1.6): label saja (registry pelanggan; bukan AppModule).
    "semua_divisi", "sahkan_toko",
    // Materi Jualan (Q61): label saja (registry materi_jualan; bukan AppModule). `sahkan` dipakai bersama Pusat Barang.
    "tulis",
    // Pengiriman (Q174-Q190): label saja (registry pengiriman; bukan AppModule). `lihat`, `atur`, `gudang` dipakai bersama modul lain.
    "driver",
    // Pemeriksaan kredit: Admin Collection dan Credit Control (lib/kredit/aturan).
    "periksa_bukti", "putus",
    // Toko NKA (Q1154): petugas yang mengecek outlet dari ponsel (lib/nka/aturan).
    "cek",
    // Gudang (Q148-Q173): label saja (registry gudang; bukan AppModule). `lihat`, `catat`, dan `atur` dipakai bersama modul lain.
    "setuju",
    // Pembelian (Q442-Q467): label saja (registry pembelian dan kasus; bukan AppModule). `lihat`, `catat`, dan `atur` dipakai bersama modul lain.
    "harga", "pembelian",
    // Profil Principal (Q250, Q255): label saja (registry profil_principal; bukan AppModule). `lihat`, `catat`, dan `atur` dipakai bersama modul lain.
    "angka",
    // Pemeriksaan (Q587-Q633): label saja (registry periksa; bukan AppModule). `lihat`, `catat`, dan `atur` dipakai bersama modul lain.
    "tanggapi", "rahasia",
    // Dokumen (Q743): label saja (registry dokumen; bukan AppModule).
    "bagikan",
    // Rapat (Q764-Q773): label saja (registry rapat; bukan AppModule).
    "buat", "semua",
    // Karyawan (Q343-Q371): label saja (registry karyawan; bukan AppModule). `lihat`, `kelola`, dan `atur` dipakai bersama modul lain.
    "pribadi", "hadir", "aduan",
    // Gaji (Q372-Q384): label saja (registry gaji; bukan AppModule). `lihat`, `kelola`, `periksa`, dan `sahkan` dipakai bersama modul lain.
    "unduh", "bayar",
    // Rekrutmen (Q407): label saja (registry rekrutmen; bukan AppModule). `kelola` dan `sahkan` dipakai bersama modul lain, juga oleh Penilaian dan Pelatihan.
    "ajukan",
    // Urusan Umum (Q473): label saja (registry umum; bukan AppModule). `kelola`, `setuju`, `bayar`, dan `atur` dipakai bersama modul lain.
    "setuju_atas",
    // Usulan Perbaikan (Q854-Q863): label saja (registry perbaikan; bukan AppModule). `semua` dipakai bersama Rapat.
    "nilai",
    // Pusat Aturan (Q824-Q833) dan Alur Kerja (Q814-Q823): label saja (registry aturan dan alur; bukan AppModule). `view` dan `sahkan` dipakai bersama modul lain.
    "susun",
] as const;
export type PermissionAction = (typeof permissionActions)[number];

export const actionLabels: Record<PermissionAction, string> = {
    send: "Kirim Email",
    cek: "Cek Outlet",
    angka: "Lihat Untung, Utang, dan Harga Beli",
    print: "Cetak",
    approve_takeout: "Setujui Take-out",
    catat: "Catat Setoran & Jelaskan Selisih (Gudang: petugas barang datang, rak, dan hitung stok, tanpa melihat jumlah stok)",
    tutup: "Tutup Hari",
    buka: "Buka Kembali Hari",
    view_dashboard: "Lihat Dashboard",
    view_all: "Lihat Semua Tim",
    upload_target: "Unggah Target",
    upload_progress: "Unggah Closing",
    input_support: "Isi Support",
    manage_payment: "Kelola Pembayaran",
    manage_hierarchy: "Kelola Struktur Tim",
    view: "Lihat",
    create: "Buat",
    edit: "Ubah",
    update: "Perbarui",
    delete: "Hapus",
    upload: "Unggah",
    export: "Ekspor",
    submit: "Ajukan",
    execute: "Eksekusi",
    edit_settings: "Ubah Pengaturan",
    upload_excel: "Unggah Excel",
    generate: "Buat Dokumen",
    download: "Unduh",
    approve: "Setujui",
    transfer: "Transfer",
    upload_proof: "Unggah Bukti",
    post_accurate: "Posting ke Accurate",
    retry_post: "Ulangi Posting (sudah tidak dipakai)", // tinjauan K2 R-3: lib/rbac/registry.ts, tidak ditegakkan
    resolve_unknown: "Selesaikan Posting Tidak Pasti",
    override_duplicate: "Izinkan Kirim Ulang yang Terdeteksi Ganda",
    repost_payment: "Posting Ulang Pembayaran yang Dihapus/Void di Accurate", // D-15
    run: "Jalankan",
    email: "Email",
    sync: "Sinkronkan",
    manage: "Kelola",
    kirim: "Kirim ke Accurate",
    robot_dome: "Jalankan Robot Dome (menulis di Dome)",
    noo_setujui: "Setujui/Tolak NOO",
    noo_ktp: "Lihat KTP NOO",
    noo_tautkan: "Daftarkan Toko Baru ke Accurate",
    noo_pajak: "Periksa KTP Toko Baru",
    lokasi_bebas: "Check-in/out di Luar Lokasi Toko",
    create_batch: "Buat Batch",
    edit_returned_batch: "Ubah Batch yang Dikembalikan",
    submit_batch: "Ajukan Batch",
    sm_approve: "Setujui (SM)",
    sm_return: "Kembalikan (SM)",
    claim_review: "Tinjau Klaim",
    claim_final: "Verifikasi Final Klaim",
    om_approve: "Setujui (OM)",
    om_cancel: "Batalkan (OM)",
    finance_payment: "Bayar (Keuangan)",
    submit_refund: "Ajukan Pengembalian Selisih",
    audit_read: "Lihat Audit",
    audit_export: "Unduh Riwayat",
    audit_correct: "Koreksi Audit",
    period_close: "Tutup Periode",
    period_unlock: "Buka Kunci Periode",
    discount_view: "Lihat Diskon",
    discount_manage: "Kelola Diskon",
    potong_tagihan: "Catat Potong Tagihan (Incaso)",
    pantau_sales: "Pantau Pengajuan (Salesman)",
    isi: "Cetak Bernomor dan Catat Formulir",
    periksa: "Periksa (Pusat Pemulihan: formulir; Program Toko: bukti dari toko; Gaji: hitungan gaji dan memasukkan insentif)",
    kelola: "Kelola (Karyawan: petugas HRD; Gaji: penyusun gaji; Penilaian, Rekrutmen, dan Pelatihan: petugasnya; Pusat Pemulihan: gangguan; SuPer AI: kuota dan nyala/mati; Program Toko: buat program dan pesertanya; Toko NKA: jaringan, gudang, outlet, dan urusan kantor pusat; Urusan Umum, Pemasok, dan Dokumen: petugasnya)",
    sm: "Setujui sebagai Sales Manager",
    accounting: "Setujui sebagai Accounting dan Berlakukan",
    tutup_accounting: "Selesaikan Bagian Accounting di Penutupan Hari",
    tax_review: "Setujui atau Kembalikan Pajak Klaim (hanya tim Tax)",
    ...DIVISI,
    atur: "Kepala Bagian: bagi tugas, petugas, dan pemeriksaan (Gudang: rak, barang bermasalah, dan jadwal hitung; Pembelian: aturan beli, stok pengaman, dan target; Urusan Umum: batas nilai persetujuan dan daftar pemeriksaan kendaraan; Pekerjaan Otomatis: penanggung jawab dan jeda)",
    lihat: "Lihat (Gaji: nominal semua orang; Penilaian: nilai semua orang; Kamus KPI: angka seluruh perusahaan; Pelanggan 360 dan Toko NKA: divisi sesuai tugas; Gudang: jumlah stok dan tanggal kedaluwarsa; Pembelian: saran beli dan pesanan; Pemasok dan Dokumen: daftar dan isinya)",
    sahkan_finance: "Setujui Definisi Nilai Uang dan Terbitkan Laporan",
    sahkan_sales: "Setujui Definisi Distribusi dan Aktivitas",
    usul: "Usulkan Barang, Kemasan, dan Ganti Nama",
    sahkan: "Setujui (Gaji: cara hitung, nilai, dan gaji bulanan; Penilaian: ukuran tiap jabatan; Rekrutmen: permintaan karyawan, uraian jabatan, dan kandidat; Pelatihan: materi; Pusat Barang: identitas barang dan mapping; Materi Jualan: jawaban resmi untuk Sales; Toko NKA: hubungan kode Accurate; Pemasok: pemasok baru, rekening, penggabungan, dan keadaannya; Dokumen: dokumen berlaku; Pusat Aturan: aturan dan pengecualian yang disusun orang lain; Alur Kerja: alur yang disusun orang lain dan pemindahan pekerjaan ke versi baru)",
    tulis: "Tulis Materi Jualan dari Bahan Principal",
    relasi: "Setujui Katalog dan Hubungan Produk (BD)",
    gudang: "Catat Cek Fisik Kemasan Lama",
    ganti_nama: "Jalankan Ganti Nama di Accurate",
    panduan: "Tulis dan Setujui SOP, Periksa Laporan Jawaban",
    semua_divisi: "Lihat Pelanggan Semua Divisi dan Hasil Peluang (BD)",
    sahkan_toko: "Setujui Beberapa Kode sebagai Satu Toko",
    driver: "Driver: Bukti dari Toko",
    periksa_bukti: "Periksa Bukti Bayar (Admin Collection)",
    putus: "Credit Control: Putuskan Pengajuan dan Beri Pengecualian",
    setuju: "Setujui Pengajuan Orang Lain (Gudang: selisih hitung stok; Dana Marketing, Manajemen, dan Tutup Buku: usulan dan pengesahan; Urusan Umum: pembelian sampai batas nilai)",
    tanggapi: "Jawab Temuan yang Ditugaskan kepadanya",
    rahasia: "Lihat Temuan Sensitif dan Dokumen Rahasia (hanya yang ditunjuk)",
    bagikan: "Buat Tautan Dokumen untuk Pihak Luar",
    harga: "Lihat Harga Beli, Nilai Pesanan, dan Margin",
    pribadi: "Lihat dan Ubah Data Pribadi serta Dokumen Karyawan",
    hadir: "Petugas Kehadiran: Laporan Mesin, Pembetulan, dan Jam Kerja",
    aduan: "Terima Pengaduan Karyawan (hanya yang ditunjuk)",
    buat: "Buat Jadwal Rapat",
    semua: "Lihat Semua (Rapat: termasuk rapat direksi, hanya yang ditunjuk; Usulan Perbaikan: semua usulan dan laporannya)",
    nilai: "Menilai Usulan Perbaikan dan Hasilnya",
    susun: "Susun (Pusat Aturan: aturan dan usul pengecualian; Alur Kerja: alur dan langkah bersama)",
    unduh: "Unduh Excel Gaji",
    bayar: "Catat Pembayaran (Gaji: gaji karyawan; Urusan Umum: penggantian uang karyawan)",
    ajukan: "Ajukan Permintaan Karyawan (Kepala Bagian)",
    setuju_atas: "Setujui Pembelian di Atas Batas Nilai dan Pelepasan Aset",
};

/** SATU sumber label modul untuk layar grup/izin (S7a): semua modul registry, termasuk `form_kontrol` dan `pemulihan` yang bukan AppModule. */
export const permissionModuleLabels: Record<PermissionModule, string> = {
    ...moduleLabels,
    form_kontrol: "Form Kontrol",
    pemulihan: "Pusat Pemulihan",
    persetujuan_promo: "Persetujuan Promo",
    kasus: "Kasus Antar Bagian",
    kpi: "Kamus KPI",
    pusat_barang: "Pusat Barang",
    super_ai: "SuPer AI",
    pelanggan: "Pelanggan 360",
    pengiriman: "Pengiriman",
    stok: "Stok",
    kredit: "Pemeriksaan Kredit",
    program_toko: "Program Toko",
    materi_jualan: "Materi Jualan",
    nka: "Toko NKA",
    gudang: "Isi Gudang",
    pembelian: "Pembelian",
    kas: "Kas dan Bank",
    dana: "Dana Marketing",
    profil_principal: "Profil Principal",
    manajemen: "Manajemen",
    buku: "Tutup Buku",
    periksa: "Pemeriksaan",
    karyawan: "Karyawan",
    gaji: "Gaji",
    kinerja: "Penilaian Kinerja",
    rekrutmen: "Rekrutmen",
    pelatihan: "Pelatihan",
    umum: "Urusan Umum",
    pemasok: "Pemasok",
    dokumen: "Dokumen",
    rapat: "Rapat",
    otomatis: "Pekerjaan Otomatis",
    perbaikan: "Usulan Perbaikan",
    aturan: "Pusat Aturan",
    alur: "Alur Kerja",
};

/** Label kunci izin "module.action" -> "Modul · Aksi" (kunci tak dikenal dikembalikan apa adanya). */
export function permissionKeyLabel(key: string): string {
    const [mod, action] = key.split(".");
    const m = (permissionModuleLabels as Record<string, string>)[mod];
    const a = (actionLabels as Record<string, string>)[action];
    return m && a ? `${m} · ${a}` : key;
}

/** Label aksi audit permission_audit_log (riwayat S7-1; kontrak §5.10). */
export const auditActionLabels: Record<string, string> = {
    "user.create": "User dibuat",
    "user.password_set": "Sandi diatur admin",
    "user.deactivate": "User dinonaktifkan",
    "user.activate": "User diaktifkan",
    "user_group.assign": "Ditambahkan ke grup",
    "user_group.remove": "Dikeluarkan dari grup",
    "user_group.star": "Grup utama ditandai",
    "user_group.unstar": "Grup utama dilepas",
    "user_group.set_primary": "Grup diganti (lama)",
    "group.create": "Grup dibuat",
    "group.update": "Grup diubah",
    "group.delete": "Grup dihapus",
    "group_permission.sync": "Izin grup diubah",
    // O1 (owner 12 Okt 2026): tautan akun salesman <-> karyawan salesman Accurate (app/api/admin/users/[id]/salesman).
    "salesman.link": "Dihubungkan ke karyawan Accurate",
    "salesman.unlink": "Dilepas dari karyawan Accurate",
};

export const moduleActions: Record<AppModule, readonly PermissionAction[]> = {
    dashboard: ["view"],
    // resolve_unknown: kunci kapabilitas S6-0d (lib/rbac/registry.ts) — tidak ada di preset selain admin.
    order: ["view", "create", "edit", "export", "resolve_unknown"],
    api_wrapper: ["view", "execute"],
    payments: ["view", "create", "edit", "update", "delete", "upload", "export", "submit"],
    sppd: ["view", "edit_settings", "upload_excel", "generate", "download"],
    finance: ["view", "approve", "transfer", "upload_proof", "post_accurate", "retry_post", "export", "update", "resolve_unknown", "override_duplicate", "repost_payment"],
    principles: ["view", "upload", "delete"],
    master_barang: ["view", "create", "upload", "edit", "generate", "export", "manage"],
    summary: ["view", "upload", "generate", "email", "export", "edit", "update"],
    // S7-1b: create/update/export dipensiunkan (KUNCI_PENSIUN, lib/rbac/registry.ts); S7-3: approve ikut.
    off_program_control: ["view"],
    reconciliation: ["view", "run", "manage"],
    claim_workflow: ["view", "create", "edit", "update", "submit", "approve", "export"],
    users: ["view", "manage"],
    sales_history: ["view", "export", "manage"],
    laporan_harian: ["view", "upload", "send", "manage"],
    rekapan_nota: ["view", "manage", "print", "approve_takeout"],
    // Sengaja dipecah halus: Finance cuma butuh view + manage_payment + input_support,
    // dan TIDAK boleh dapat view_dashboard/upload_* (permintaan user 2026-08-29).
    insentif_sales: [
        "view", "view_dashboard", "view_all", "manage", "upload_target", "upload_progress",
        "input_support", "manage_payment", "manage_hierarchy",
    ],
    websales: ["view", "create"],
    pelunasan: ["kirim"],
    // buka = kunci kapabilitas (lib/rbac/registry.ts CAPABILITY_KEYS) — hanya preset admin (semua) yang memuatnya.
    kasir: ["view", "catat", "tutup", "buka"],
    supervisor_review: ["view"],
};

export type PermissionMap = Partial<Record<AppModule, PermissionAction[]>>;
export type PermissionProfile = {
    custom: boolean;
    permissions: PermissionMap;
};

export const roleAccess = {
    admin: defaultAc.newRole({
        user: ["create", "list", "set-role", "ban", "delete", "set-password", "get", "update"],
        session: ["list", "revoke", "delete"],
    }),
    manager: defaultAc.newRole({
        user: [],
        session: [],
    }),
    finance: defaultAc.newRole({
        user: [],
        session: [],
    }),
    staff: defaultAc.newRole({
        user: [],
        session: [],
    }),
    viewer: defaultAc.newRole({
        user: [],
        session: [],
    }),
};

export const defaultRole: AppRole = "viewer";

const appModuleSet = new Set<string>(appModules);
const permissionActionSet = new Set<string>(permissionActions);

function allPermissions(): PermissionMap {
    return Object.fromEntries(
        appModules.map((moduleName) => [moduleName, [...moduleActions[moduleName]]])
    ) as PermissionMap;
}

function pick(module: AppModule, actions: PermissionAction[]): PermissionMap {
    return { [module]: actions };
}

function mergePermissionMaps(...maps: PermissionMap[]): PermissionMap {
    const merged: PermissionMap = {};
    for (const map of maps) {
        for (const moduleName of appModules) {
            const actions = map[moduleName] || [];
            if (!actions.length) continue;
            const current = new Set<PermissionAction>(merged[moduleName] || []);
            for (const action of actions) {
                if (moduleActions[moduleName].includes(action)) current.add(action);
            }
            merged[moduleName] = [...current];
        }
    }
    return merged;
}

export const rolePermissionPresets: Record<AppRole, PermissionMap> = {
    admin: allPermissions(),
    manager: mergePermissionMaps(
        pick("dashboard", ["view"]),
        pick("order", ["view", "create", "edit", "export"]),
        pick("api_wrapper", ["view", "execute"]),
        // S7-1c (PK-2): pemegang kunci lama juga memegang kunci barunya (lib/rbac/nasib-kunci.test.ts PASANGAN_1C).
        pick("payments", ["view", "export", "submit", "edit", "update", "create", "upload"]),
        pick("sppd", ["view", "generate", "download"]),
        pick("finance", ["view", "approve", "export", "update", "post_accurate", "upload_proof", "transfer"]),
        pick("principles", ["view"]),
        pick("summary", ["view", "export"]),
        pick("off_program_control", ["view"]),
        pick("reconciliation", ["view"]),
        pick("claim_workflow", ["view", "approve", "export"]),
        pick("sales_history", ["view", "export", "manage"]),
        pick("rekapan_nota", ["view", "manage", "print", "approve_takeout"])
    ),
    finance: mergePermissionMaps(
        pick("dashboard", ["view"]),
        pick("payments", ["view", "export"]),
        pick("sppd", ["view", "download"]),
        pick("finance", ["view", "approve", "transfer", "upload_proof", "post_accurate", "retry_post", "export", "update", "resolve_unknown", "override_duplicate", "repost_payment"]),
        pick("off_program_control", ["view"]),
        pick("claim_workflow", ["view", "update", "export"]),
        pick("principles", ["view"]),
        pick("sales_history", ["view", "export"])
    ),
    staff: mergePermissionMaps(
        pick("dashboard", ["view"]),
        pick("order", ["view", "create"]),
        pick("payments", ["view", "create", "edit", "upload", "submit", "export"]),
        pick("sppd", ["view", "generate", "download"]),
        pick("principles", ["view"]),
        pick("summary", ["view", "upload", "generate", "export", "edit", "update", "email"]),
        pick("off_program_control", ["view"]),
        pick("reconciliation", ["view", "run"]),
        // Claim Workflow guardrail: staff hanya boleh membaca daftar / detail
        // sebatas yang diizinkan policy. Pembuatan, edit pajak, dan submit
        // ke principal harus tetap eksklusif role admin/claim.
        pick("claim_workflow", ["view"]),
        pick("sales_history", ["view"])
    ),
    viewer: mergePermissionMaps(
        pick("dashboard", ["view"]),
        pick("order", ["view"]),
        pick("payments", ["view", "export"]),
        pick("sppd", ["view"]),
        pick("finance", ["view", "export"]),
        pick("off_program_control", ["view"]),
        pick("claim_workflow", ["view"]),
        pick("summary", ["view", "export"]),
        pick("sales_history", ["view"])
    ),
};

/**
 * Halaman Sesi Accurate (owner D-01 Q2, 11 Okt): masuk Accurate + pilih database tanpa Konsol. Dibuka pemegang SALAH SATU kunci ini;
 * route sesi (/api/auth/accurate-session, db-list, open-db, accurate-login, callback) cukup sesi app — tidak ada route tulis yang dibuka.
 */
export const SESI_ACCURATE_KEYS = ["api_wrapper.view", "order.edit", "pelunasan.kirim", "finance.update", "finance.resolve_unknown"] as const;

/**
 * Halaman Incaso "Tagihan kunjungan" (owner 16 Nov 2026; baca-saja): Admin Incaso (pelunasan.kirim), Kasir/OM/Admin (kasir.view), Manager/Admin
 * Sales (form_kontrol.manage). ponytail: memakai kunci yang sudah dipegang grup-grup itu supaya layar terbuka tanpa SQL preset baru; bila
 * kelak perlu dipisah, tambah kunci baru di registry + preset grup.
 */
export const IZIN_TAGIHAN_KUNJUNGAN = ["pelunasan.kirim", "kasir.view", "form_kontrol.manage"] as const;
/**
 * Kasus selisih Kasir (P0.4 tahap 3C, owner 22 Des 2026): Kasir/OM/Admin (kasir.view), Admin Incaso (pelunasan.kirim), Finance (finance.view).
 * Menindak = penanggung jawab kasus itu saja (lib/kasir/kasus-db bolehTindak). Juga membuka bukti transfer kasus.
 */
export const IZIN_KASUS_KASIR = ["kasir.view", "pelunasan.kirim", "finance.view"] as const;
/** Penutupan harian bertingkat (P0.4 4B): Kasir/OM/Admin, Admin Incaso, Finance, dan Accounting. Tindakan per bagian: lib/kasir/tutup-hari aksiBagian. */
export const IZIN_TUTUP_HARI = [...IZIN_KASUS_KASIR, "kasir.tutup_accounting"] as const;
/** Mengubah Form Tagihan (owner 11 Des 2026: buang/tambah nota, nota kembali): Admin Incaso + Manager/Admin Sales; Kasir hanya melihat. */
export const IZIN_UBAH_FORM_TAGIHAN = ["pelunasan.kirim", "form_kontrol.manage"] as const;

/** `anyOf` = kunci alternatif: halaman terbuka bila `module.action` ATAU salah satu kunci ini dipegang. */
export const pagePermissions: Array<{ prefix: string; module: AppModule; action: PermissionAction; anyOf?: readonly string[] }> = [
    { prefix: "/admin/groups", module: "users", action: "manage" },
    // S7a (owner S7 10 Okt): halaman User dibuka users.view (baca-saja) ATAU users.manage (tulis, ditegakkan API); pemegang users.manage
    // saja lolos layout dan gerbang klien SidebarLayout. /admin/groups tetap users.manage (GET grup hanya menerima users.manage).
    { prefix: "/admin/users", module: "users", action: "view", anyOf: ["users.manage"] },
    { prefix: "/payments/sppd", module: "sppd", action: "view" },
    { prefix: "/payments", module: "payments", action: "view" },
    { prefix: "/finance", module: "finance", action: "view" },
    // Wizard Pelunasan (S6e-2b): halaman = kirim sales-receipt; kunci yang sama dengan penegakan server (owner #5).
    { prefix: "/pelunasan", module: "pelunasan", action: "kirim" },
    // Kasir ↔ Incaso (K1a BL-59; halaman = K2). Tanpa entri ini /kasir jatuh ke "/" = dashboard.view.
    { prefix: "/kasir", module: "kasir", action: "view" },
    // Kasus antarbagian (P1.5): tiap divisi melihat kasusnya. Pengelola akun juga bisa membuka halamannya, tetapi isinya tetap menurut izin kasus (API).
    { prefix: "/kasus", module: "users", action: "manage", anyOf: IZIN_KASUS },
    // Keluhan pelanggan (Q1080): dicatat Sales atau kantor. Isinya disaring per akun (API).
    { prefix: "/keluhan", module: "users", action: "manage", anyOf: IZIN_KELUHAN },
    { prefix: "/kasus-kasir", module: "kasir", action: "view", anyOf: IZIN_KASUS_KASIR },
    // Daftar giro (P0.4 4A): pembaca sama dengan kasus; menandai = lib/kasir/giro bolehAksi.
    { prefix: "/giro", module: "kasir", action: "view", anyOf: IZIN_KASUS_KASIR },
    { prefix: "/tutup-hari", module: "kasir", action: "view", anyOf: IZIN_TUTUP_HARI },
    // Tagihan kunjungan (owner 16 Nov 2026): kunjungan tidak tertagih / tidak order untuk Incaso.
    { prefix: "/tagihan-kunjungan", module: "kasir", action: "view", anyOf: IZIN_TAGIHAN_KUNJUNGAN },
    { prefix: "/principal-mapping", module: "principles", action: "view" },
    { prefix: "/master-barang", module: "master_barang", action: "view" },
    // Pusat Barang (P1.2). Pengelola akun bisa membuka halamannya; isi dan tindakannya tetap menurut izin pusat_barang (API).
    { prefix: "/pusat-barang", module: "users", action: "manage", anyOf: IZIN_PB_SEMUA },
    // Pelanggan 360 (P1.6). Pengelola akun bisa membuka halamannya; isinya tetap menurut izin pelanggan dan divisi tugasnya (API).
    { prefix: "/pelanggan", module: "users", action: "manage", anyOf: IZIN_PEL_SEMUA },
    // Pengiriman (Q174-Q190) dan pusat retur (Q1077-Q1079). /pengiriman/jalan HARUS sebelum /pengiriman (entri pertama menang).
    { prefix: "/pengiriman/jalan", module: "users", action: "manage", anyOf: IZIN_JALAN },
    { prefix: "/pengiriman", module: "users", action: "manage", anyOf: IZIN_PENGIRIMAN },
    { prefix: "/retur", module: "users", action: "manage", anyOf: IZIN_RETUR },
    // Stok yang bisa dipesan (Q1065): isinya menurut divisi dan izin akun (API).
    { prefix: "/stok", module: "users", action: "manage", anyOf: IZIN_STOK_HALAMAN },
    // Pemeriksaan kredit (Q1062, Q1063): piutang semua principal hanya Credit Control; yang lain melihat pengajuannya sendiri atau langkahnya (API).
    { prefix: "/kredit", module: "users", action: "manage", anyOf: IZIN_KREDIT_HALAMAN },
    { prefix: "/principles", module: "principles", action: "view" },
    // Data Principal (S7b). Tanpa entri ini /data-principal jatuh ke "/" = dashboard.view.
    { prefix: "/data-principal", module: "principles", action: "view" },
    // /sales sebelum /orders TIDAK relevan (prefix beda), tapi urutannya tetap dijaga:
    // pencocokan memakai prefix terpanjang.
    { prefix: "/sales", module: "websales", action: "create" },
    { prefix: "/principal-order", module: "order", action: "view" },
    { prefix: "/antrean-faktur", module: "order", action: "view" },
    { prefix: "/orders", module: "order", action: "view" },
    { prefix: "/aturan-promo", module: "summary", action: "view" },
    // Kewajiban program per toko (Q1092): isinya menurut divisi dan izin akun (API).
    { prefix: "/program-toko", module: "users", action: "manage", anyOf: IZIN_PT_SEMUA },
    // Materi jualan (Q61): penulis dan pengesah; Sales membacanya dari layar kunjungan.
    { prefix: "/materi-jualan", module: "users", action: "manage", anyOf: IZIN_MJ_SEMUA },
    // Toko NKA (Q1154): isinya menurut divisi dan izin akun (API).
    { prefix: "/nka", module: "users", action: "manage", anyOf: IZIN_NKA_SEMUA },
    // Isi gudang (Q148-Q173): isinya menurut izin akun (API).
    { prefix: "/gudang", module: "users", action: "manage", anyOf: IZIN_GUDANG_SEMUA },
    // Pembelian (Q442-Q467): isinya menurut izin akun (API); harga hanya untuk pemegang pembelian.harga.
    { prefix: "/pembelian", module: "users", action: "manage", anyOf: IZIN_BELI_SEMUA },
    // Kas dan Bank (Q109, Q304): isinya menurut izin akun (API).
    { prefix: "/kas-bank", module: "users", action: "manage", anyOf: IZIN_KAS_SEMUA },
    // Dana Marketing (Q241-Q247) dan Profil Principal (Q248-Q258): isinya menurut izin akun (API).
    { prefix: "/dana-marketing", module: "users", action: "manage", anyOf: IZIN_DANA_SEMUA },
    { prefix: "/profil-principal", module: "users", action: "manage", anyOf: IZIN_PROFIL_SEMUA },
    // Manajemen (Q267-Q342): laba hanya untuk izin lihat, setuju, dan atur; petugas anggaran hanya membuka Anggaran (API).
    { prefix: "/manajemen", module: "users", action: "manage", anyOf: IZIN_MANAJEMEN_SEMUA },
    // Tutup Buku (Q552-Q586) dan Pemeriksaan (Q587-Q633): isinya menurut izin akun (API); penanggung jawab temuan hanya melihat temuannya sendiri.
    { prefix: "/tutup-buku", module: "users", action: "manage", anyOf: IZIN_BUKU_SEMUA },
    { prefix: "/pemeriksaan", module: "users", action: "manage", anyOf: IZIN_PERIKSA_SEMUA },
    // Karyawan (Q343-Q371): isinya menurut izin akun (API); data pribadi hanya untuk pemegang karyawan.pribadi.
    { prefix: "/karyawan", module: "users", action: "manage", anyOf: IZIN_HR_SEMUA },
    // Gaji (Q372-Q384): isinya menurut izin akun (API); slip milik sendiri dibuka di Halaman Saya.
    { prefix: "/gaji", module: "users", action: "manage", anyOf: IZIN_GAJI_SEMUA },
    // Penilaian (Q385-Q394), Rekrutmen (Q406-Q414), Pelatihan (Q415-Q436): isinya menurut izin akun (API); penilaian tim, tanggapan, dan belajar ada di Halaman Saya.
    { prefix: "/penilaian", module: "users", action: "manage", anyOf: IZIN_KINERJA_SEMUA },
    { prefix: "/rekrutmen", module: "users", action: "manage", anyOf: IZIN_REKRUT_SEMUA },
    { prefix: "/pelatihan", module: "users", action: "manage", anyOf: IZIN_LATIH_SEMUA },
    // Urusan Umum (Q468-Q534): tindakannya menurut izin akun (API); permintaan dan laporan rusak dari karyawan ada di Halaman Saya.
    { prefix: "/umum", module: "users", action: "manage", anyOf: IZIN_UMUM_SEMUA },
    // Pemasok (Q478-Q491) dan Dokumen (Q521, Q541, Q542, Q734-Q742): tindakannya menurut izin akun (API); dokumen yang ia urus ada di Halaman Saya.
    { prefix: "/pemasok", module: "users", action: "manage", anyOf: IZIN_PEMASOK_SEMUA },
    { prefix: "/dokumen", module: "users", action: "manage", anyOf: IZIN_DOKUMEN_SEMUA },
    // Pekerjaan Otomatis (Q834-Q843): keadaan tiap pekerjaan terjadwal; tindakannya dijaga API.
    { prefix: "/otomatis", module: "users", action: "manage", anyOf: IZIN_OTOMATIS_SEMUA },
    { prefix: "/persetujuan-promo", module: "summary", action: "view", anyOf: IZIN_LIHAT_PROMO },
    { prefix: "/rekap-promo", module: "summary", action: "view" },
    { prefix: "/normalisasi-diskon", module: "summary", action: "view" },
    { prefix: "/summary", module: "summary", action: "view" },
    { prefix: "/api-wrapper", module: "api_wrapper", action: "view" },
    { prefix: "/sesi-accurate", module: "api_wrapper", action: "view", anyOf: SESI_ACCURATE_KEYS },
    // Pantau Pengajuan Promo (owner 3 Nov 2026): salesman tanpa off_program_control.view. HARUS sebelum /off-program-control (entri pertama menang).
    { prefix: "/off-program-control/pantau", module: "off_program_control", action: "pantau_sales" },
    { prefix: "/off-program-control", module: "off_program_control", action: "view" },
    { prefix: "/reconciliation", module: "reconciliation", action: "view" },
    { prefix: "/claim-workflow", module: "claim_workflow", action: "view" },
    { prefix: "/faktur", module: "sales_history", action: "view" },
    { prefix: "/sales-history", module: "sales_history", action: "view" },
    { prefix: "/laporan-harian", module: "laporan_harian", action: "view" },
    { prefix: "/rekapan-nota", module: "rekapan_nota", action: "view" },
    { prefix: "/insentif-sales", module: "insentif_sales", action: "view" },
    // Supervisor Review (owner 16 Okt 2026). Tanpa entri ini /supervisor-review jatuh ke "/" = dashboard.view.
    { prefix: "/supervisor-review", module: "supervisor_review", action: "view" },
    // Laporan Sales (owner 20 Okt 2026): tiap tab dijaga kuncinya sendiri (lib/laporan-sales/kontrak.ts TAB); halaman = salah satunya.
    { prefix: "/laporan-sales", module: "sales_history", action: "view", anyOf: IZIN_LAPORAN_SALES },
    { prefix: "/", module: "dashboard", action: "view" },
];

export function isAppRole(value: string): value is AppRole {
    return appRoles.includes(value as AppRole);
}

// ponytail: synthetic roles (spv/salesman/sm) disimpan di DB tapi bukan AppRole —
// map ke AppRole terdekat agar dashboard auth guard tidak loop.
const syntheticRoleMap: Record<string, AppRole> = { salesman: "staff", spv: "staff", sm: "manager" };
export function normalizeRole(value?: string | null): AppRole {
    if (value && syntheticRoleMap[value]) return syntheticRoleMap[value];
    return value && isAppRole(value) ? value : defaultRole;
}

export function normalizePermissionMap(raw: unknown): PermissionMap {
    const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const permissions: PermissionMap = {};
    for (const [moduleKey, value] of Object.entries(source)) {
        if (!appModuleSet.has(moduleKey)) continue;
        const moduleName = moduleKey as AppModule;
        const rawActions = Array.isArray(value)
            ? value
            : typeof value === "string"
                ? value.split(/[,\s]+/)
                : [];
        const actions = new Set<PermissionAction>();
        for (const item of rawActions) {
            const action = String(item || "").trim() as PermissionAction;
            if (permissionActionSet.has(action) && moduleActions[moduleName].includes(action)) {
                actions.add(action);
            }
        }
        if (actions.size) permissions[moduleName] = [...actions];
    }
    return permissions;
}

export function parsePermissionProfile(raw: unknown): PermissionProfile {
    if (!raw) return { custom: false, permissions: {} };
    let parsed = raw;
    if (typeof raw === "string") {
        const text = raw.trim();
        if (!text) return { custom: false, permissions: {} };
        try {
            parsed = JSON.parse(text);
        } catch {
            return { custom: false, permissions: {} };
        }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { custom: false, permissions: {} };
    }
    const record = parsed as Record<string, unknown>;
    if (record.__custom === true) {
        return {
            custom: true,
            permissions: normalizePermissionMap(record.permissions),
        };
    }
    const map = normalizePermissionMap(record);
    return Object.keys(map).length
        ? { custom: true, permissions: map }
        : { custom: false, permissions: {} };
}

export function permissionMapForUser(roleValue?: string | null, rawPermissions?: unknown): PermissionMap {
    const profile = parsePermissionProfile(rawPermissions);
    if (profile.custom) return profile.permissions;
    return rolePermissionPresets[normalizeRole(roleValue)];
}

export function canAccess(module: AppModule, action: PermissionAction, roleValue?: string | null, rawPermissions?: unknown): boolean {
    const permissions = permissionMapForUser(roleValue, rawPermissions);
    return Boolean(permissions[module]?.includes(action));
}

/** Terbuka untuk setiap akun yang masuk: cara kerja manual (Q1142), arti resmi indikator (Q287), SuPer AI (Q31), Halaman Saya (Q432), Pusat Persetujuan (Q794; pengaju menjawab pertanyaan di sana), Rapat (Q764), Usulan Perbaikan (Q854), Pusat Aturan (Q825; tugas dari aturan dan aturan yang menjadi tanggung jawabnya), dan Alur Kerja (Q817; tugasnya dan pekerjaan yang diikutinya). Tindakan dan datanya tetap dijaga API. */
export const HALAMAN_SEMUA_AKUN = ["/pemulihan", "/kamus-kpi", "/super-ai", "/saya", "/persetujuan", "/rapat", "/perbaikan", "/aturan", "/alur"] as const;

export function getPagePermission(pathname: string) {
    const path = pathname || "/";
    return pagePermissions.find((item) => path === item.prefix || path.startsWith(`${item.prefix}/`)) || pagePermissions[pagePermissions.length - 1];
}

/**
 * Varian key-based: cek akses halaman dari Set/array permission key efektif
 * hasil getUserPermissions() (union group ∪ legacy). Dipakai layout/sidebar/landing
 * agar keputusan akses halaman konsisten dengan guard API.
 */
export function canAccessPathWithKeys(pathname: string, keys: ReadonlySet<string> | readonly string[]): boolean {
    if (HALAMAN_SEMUA_AKUN.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return true;
    const permission = getPagePermission(pathname);
    const set = keys instanceof Set ? keys : new Set(keys);
    return set.has(`${permission.module}.${permission.action}`) || Boolean(permission.anyOf?.some((key) => set.has(key)));
}
