/*
 * Tujuan: Katalog navigasi berkelompok yang sama untuk sidebar dan Beranda.
 * Caller: SidebarLayout (shell Fiori), DashboardLanding, pengujian navigasi.
 * Dependensi: lucide-react; caller menyaring href menggunakan RBAC.
 * Main Functions: WORKSPACE_GROUPS, HOME_ITEM, navigationForPermissions, ROLE_PROFILES, profileFor (★ grup utama), roleProfile, roleShortcuts.
 * Side Effects: Tidak ada; tidak mengubah hak akses.
 */
import {
    FileSpreadsheet, Home, TrendingUp, Tags, PackageCheck, Wallet, Users, Settings2, ReceiptText, History, CalendarCheck2, Percent, ClipboardCheck, DollarSign, FileText, GitCompareArrows, Trophy, Send, Database, Shield, ShieldCheck, Smartphone, MapPinned, PackageSearch, HandCoins, Banknote, ChartColumn,
    Inbox, LockKeyhole, FileCheck2, FileWarning, ChartPie, ListTodo, ShoppingBasket, Store, BadgePercent, ListChecks, MessageSquareText, MessageSquareWarning, UserRoundCheck, Building2, ArrowLeftRight, FileCog, ScanSearch, Warehouse, ClipboardList, Stamp, BookOpenText, Barcode, MessageCircleQuestionMark, Contact, Truck, Route, Undo2, Boxes, ShieldAlert, Megaphone, MessageCircleReply, ShoppingCart, Landmark, PiggyBank, Handshake, Scale, BookCheck, IdCard, CalendarClock, Coins, Award, UserPlus, GraduationCap, Wrench, Building, Factory, FolderOpen, FileCheck, Presentation, Lightbulb, CalendarSync, ScrollText, Workflow, type LucideIcon } from "lucide-react";

/** `short` = label navigasi bawah ponsel (≤ 10 huruf, unik di katalog); bawaan kata pertama `name`. */
export type WorkspaceItem = { name: string; href: string; icon: LucideIcon; short?: string };
export type WorkspaceGroup = { id: string; name: string; description: string; icon: LucideIcon; items: WorkspaceItem[] };
export const HOME_ITEM: WorkspaceItem = { name: "Beranda", href: "/", icon: Home };
export const WORKSPACE_GROUPS: WorkspaceGroup[] = [
    { id: "sales", name: "Penjualan", description: "Telusuri faktur dan riwayat transaksi pelanggan.", icon: TrendingUp, items: [
        { name: "Order Masuk", href: "/orders", icon: Inbox, short: "Ord. Masuk" },
        { name: "Order Principal", href: "/principal-order", icon: FileSpreadsheet },
        // Robot Heinz (owner 30 Nov 2026): akun Dome robot + antrean gudang Dome yang dibaca robot (ikon gudang, bukan ikon robot
        // generik: audit anti-slop 001 no. 5); prefix /principal-order = order.view.
        { name: "Robot Heinz", href: "/principal-order/robot-heinz", icon: Warehouse, short: "Robot" },
        // Halaman sales di lapangan; hanya tampil untuk akun berizin `websales.create`.
        { name: "Order Sales", href: "/sales", icon: Smartphone, short: "Sales" },
        { name: "Faktur Penjualan", href: "/faktur", icon: ReceiptText },
        { name: "Antrean Faktur", href: "/antrean-faktur", icon: Send },
        { name: "History Penjualan", href: "/sales-history", icon: History },
    ] },
    { id: "promo", name: "Promo & Klaim", description: "Susun program, periksa diskon, dan kelola klaim.", icon: Tags, items: [
        { name: "Summary Promo", href: "/summary", icon: CalendarCheck2 },
        // Persetujuan promo Admin Promo -> SM -> Accounting (owner Q795); dibuka IZIN_LIHAT_PROMO (lib/promo-persetujuan).
        { name: "Persetujuan Promo", href: "/persetujuan-promo", icon: Stamp, short: "Persetujuan" },
        { name: "OFF Program Control", href: "/off-program-control", icon: ClipboardCheck, short: "OPC" },
        // Pantau Pengajuan Promo (owner 3 Nov 2026): salesman melihat progres pengajuan principalnya; dibuka `off_program_control.pantau_sales`.
        { name: "Pantau Pengajuan", href: "/off-program-control/pantau", icon: ScanSearch, short: "Pantau" },
        { name: "Claim Workflow", href: "/claim-workflow", icon: FileCheck2, short: "Klaim" },
        // Dana Marketing (owner Q241-Q247): saldo dana titipan principal dan pemakaiannya; dibuka IZIN_DANA_SEMUA (lib/dana/aturan).
        { name: "Dana Marketing", href: "/dana-marketing", icon: PiggyBank, short: "Dana" },
        // Profil Principal (owner Q248-Q258): dua belas bagian tiap principal, perbandingan, ringkasan jabatan, bahan rapat, dan kesepakatan; dibuka IZIN_PROFIL_SEMUA (lib/profil-principal/aturan).
        { name: "Profil Principal", href: "/profil-principal", icon: Handshake, short: "Profil" },
        { name: "Aturan Promo", href: "/aturan-promo", icon: Percent },
        // Kewajiban program per toko (owner Q1092): display, listing, target pembelian, dan buktinya; dibuka IZIN_PT_SEMUA (lib/program-toko/aturan).
        { name: "Program Toko", href: "/program-toko", icon: Megaphone, short: "Program" },
        // Materi jualan (owner Q61): jawaban resmi untuk keberatan toko, dibaca Sales di layar kunjungan; dibuka IZIN_MJ_SEMUA (lib/keberatan/aturan).
        { name: "Materi Jualan", href: "/materi-jualan", icon: MessageCircleReply, short: "Materi" },
        { name: "Rekap Promo", href: "/rekap-promo", icon: ChartPie },
        { name: "Normalisasi Diskon", href: "/normalisasi-diskon", icon: BadgePercent },
    ] },
    { id: "warehouse", name: "Gudang", description: "Beli dan siapkan barang, kirim ke toko, dan terima retur.", icon: PackageCheck, items: [
        { name: "Rekapan Nota", href: "/rekapan-nota", icon: PackageCheck },
        // Stok yang bisa dipesan (owner Q168, Q1064, Q1065): sisa sesudah order berjalan, barang kurang, penjualan hilang; dibuka IZIN_STOK_HALAMAN (lib/stok/aturan).
        { name: "Stok", href: "/stok", icon: Boxes },
        // Isi gudang (owner Q148-Q173): barang datang, rak, tanggal kedaluwarsa, barang bermasalah, hitung stok, dan pindah gudang; dibuka IZIN_GUDANG_SEMUA (lib/gudang/aturan).
        { name: "Isi Gudang", href: "/gudang", icon: Warehouse, short: "Gudang" },
        // Pembelian (owner Q442-Q467): saran beli, pesanan ke principal, harga beli, dan target; dibuka IZIN_BELI_SEMUA (lib/pembelian/aturan).
        { name: "Pembelian", href: "/pembelian", icon: ShoppingCart, short: "Beli" },
        // Pengiriman (owner Q174-Q190): perjalanan, bukti terima, nota asli, dan COD; dibuka IZIN_PENGIRIMAN (lib/pengiriman/aturan).
        { name: "Pengiriman", href: "/pengiriman", icon: Truck, short: "Kirim" },
        // Layar ponsel driver; hanya tampil untuk pemegang pengiriman.driver atau pengiriman.atur.
        { name: "Jalan Hari Ini", href: "/pengiriman/jalan", icon: Route, short: "Jalan" },
        // Pusat retur (owner Q1077-Q1079): permintaan, SRB, pemeriksaan gudang, sampai nomor retur Accurate.
        { name: "Retur dan SRB", href: "/retur", icon: Undo2, short: "Retur" },
    ] },
    { id: "finance", name: "Keuangan", description: "Kelola pembayaran, perjalanan, dan rekonsiliasi.", icon: Wallet, items: [
        { name: "Finance", href: "/finance", icon: DollarSign },
        // Manajemen (owner Q267-Q342): laba, perkiraan penjualan, anggaran, dan keputusan pimpinan; dibuka IZIN_MANAJEMEN_SEMUA (lib/manajemen/aturan).
        { name: "Manajemen", href: "/manajemen", icon: Scale, short: "Manajemen" },
        // Tutup Buku (owner Q552-Q586): syarat tutup bulan, pencocokan saldo, jurnal, dan akun; dibuka IZIN_BUKU_SEMUA (lib/buku/aturan).
        { name: "Tutup Buku", href: "/tutup-buku", icon: BookCheck, short: "Tutup Buku" },
        // Pemeriksaan (owner Q587-Q633): transaksi yang perlu diperiksa, temuan, risiko, dan kewajiban; dibuka IZIN_PERIKSA_SEMUA (lib/periksa/aturan).
        { name: "Pemeriksaan", href: "/pemeriksaan", icon: ClipboardCheck, short: "Periksa" },
        // Kas dan Bank (owner Q109, Q304-Q314): posisi uang, arus kas, mutasi bank, dan modal kerja; dibuka IZIN_KAS_SEMUA (lib/kas/aturan).
        { name: "Kas dan Bank", href: "/kas-bank", icon: Landmark, short: "Kas" },
        // Wizard Pelunasan (S6e-2): kirim sales-receipt ke Accurate; dibuka pemegang `pelunasan.kirim` (Admin Incaso, Finance).
        { name: "Pelunasan", href: "/pelunasan", icon: HandCoins },
        // Kasir dan Incaso (K2b, BL-59): setoran Kasir per orang per hari lawan pelunasan Incaso; dibuka pemegang `kasir.view` (Kasir, OM, Admin).
        { name: "Kasir dan Incaso", href: "/kasir", icon: Banknote, short: "Kasir" },
        // Tagihan kunjungan (owner 16 Nov 2026): toko dikunjungi tetapi tidak tertagih / tidak order; dibuka IZIN_TAGIHAN_KUNJUNGAN (lib/rbac).
        { name: "Tagihan Kunjungan", href: "/tagihan-kunjungan", icon: Store, short: "Tagihan" },
        // Pemeriksaan kredit (owner Q1062, Q1063): piutang satu toko di semua principal, bukti bayar, dan pengecualian; dibuka IZIN_KREDIT_HALAMAN (lib/kredit/aturan).
        { name: "Pemeriksaan Kredit", href: "/kredit", icon: ShieldAlert, short: "Kredit" },
        // Kasus selisih bernomor (P0.4 3C, owner 22 Des 2026): ditindak Admin Incaso / Finance; dibuka IZIN_KASUS_KASIR (lib/rbac).
        { name: "Kasus Kasir", href: "/kasus-kasir", icon: FileWarning, short: "Ks. Kasir" },
        // Daftar giro (P0.4 4A, owner 22 Des 2026): per lembar, disetor ke bank / cair / ditolak; pembaca = IZIN_KASUS_KASIR.
        { name: "Giro", href: "/giro", icon: ReceiptText },
        // Penutupan harian bertingkat (P0.4 4B): lima bagian per hari; pembaca = IZIN_TUTUP_HARI (lib/rbac).
        { name: "Penutupan Hari", href: "/tutup-hari", icon: LockKeyhole, short: "Tutup Hari" },
        { name: "Pembayaran dan SPPD", href: "/payments", icon: Wallet, short: "Pembayaran" },
        { name: "Format SPPD", href: "/payments/sppd", icon: FileText },
        { name: "Rekonsiliasi", href: "/reconciliation", icon: GitCompareArrows },
    ] },
    { id: "karyawan", name: "Karyawan", description: "Kehadiran, pengajuan, data karyawan, gaji, penilaian, dan pelatihan.", icon: IdCard, items: [
        // Halaman Saya (owner Q356, Q432): absen, pengajuan, cuti, dan dokumen milik sendiri; terbuka untuk semua akun (HALAMAN_SEMUA_AKUN).
        { name: "Halaman Saya", href: "/saya", icon: CalendarClock, short: "Saya" },
        // Karyawan (owner Q343-Q371): data, susunan, kehadiran, pengajuan, dan surat; dibuka IZIN_HR_SEMUA (lib/hr/aturan).
        { name: "Karyawan", href: "/karyawan", icon: IdCard, short: "Karyawan" },
        // Gaji (owner Q372-Q384, Q395-Q404): komponen, hitungan bulanan, dan insentif yang dibayar lewat gaji; dibuka IZIN_GAJI_SEMUA (lib/gaji/aturan).
        { name: "Gaji", href: "/gaji", icon: Coins, short: "Gaji" },
        // Penilaian (owner Q385-Q394), Rekrutmen (Q406-Q414), dan Pelatihan (Q415-Q436); dibuka IZIN_KINERJA_SEMUA, IZIN_REKRUT_SEMUA, dan IZIN_LATIH_SEMUA.
        { name: "Penilaian Kinerja", href: "/penilaian", icon: Award, short: "Penilaian" },
        { name: "Rekrutmen", href: "/rekrutmen", icon: UserPlus, short: "Rekrutmen" },
        { name: "Pelatihan", href: "/pelatihan", icon: GraduationCap, short: "Pelatihan" },
    ] },
    { id: "kantor", name: "Kantor", description: "Persetujuan, rapat, aturan usaha, alur kerja, usulan perbaikan, permintaan barang, aset, kendaraan, ruangan, pemasok, dan dokumen.", icon: Building, items: [
        // Pusat Persetujuan (owner Q794-Q803) dan Rapat (Q764-Q773): terbuka untuk semua akun (HALAMAN_SEMUA_AKUN); isinya menurut izin dan undangan.
        { name: "Pusat Persetujuan", href: "/persetujuan", icon: FileCheck, short: "Setuju" },
        { name: "Rapat", href: "/rapat", icon: Presentation, short: "Rapat" },
        // Pusat Aturan (owner Q824-Q833): tugas dari aturan terbuka untuk semua akun; membaca, menyusun, dan mengesahkan menurut izin (lib/aturan/aturan).
        { name: "Pusat Aturan", href: "/aturan", icon: ScrollText, short: "Kebijakan" },
        // Alur Kerja (owner Q814-Q823): tugas dan pekerjaan yang diikuti terbuka untuk semua akun; membaca semuanya, menyusun, dan mengesahkan menurut izin (lib/alur/aturan).
        { name: "Alur Kerja", href: "/alur", icon: Workflow, short: "Alur" },
        // Usulan Perbaikan (owner Q854-Q863): terbuka untuk semua akun; penilaian dan laporannya menurut izin (lib/perbaikan/aturan).
        { name: "Usulan Perbaikan", href: "/perbaikan", icon: Lightbulb, short: "Usulan" },
        // Urusan Umum (owner Q468-Q534): permintaan, pembelian, barang kantor, aset, dan perbaikan; dibuka IZIN_UMUM_SEMUA (lib/umum/aturan).
        { name: "Urusan Umum", href: "/umum", icon: Wrench, short: "Umum" },
        // Pemasok (owner Q478-Q491) dibuka IZIN_PEMASOK_SEMUA (lib/pemasok/aturan); Dokumen (Q521, Q541, Q542, Q734-Q742) dibuka IZIN_DOKUMEN_SEMUA (lib/dokumen/aturan).
        { name: "Pemasok", href: "/pemasok", icon: Factory, short: "Pemasok" },
        { name: "Dokumen", href: "/dokumen", icon: FolderOpen, short: "Dokumen" },
    ] },
    { id: "operations", name: "Operasional Sales", description: "Pantau aktivitas tim, insentif, dan laporan harian.", icon: Users, items: [
        { name: "Form Kontrol", href: "/form-kontrol", icon: ListChecks, short: "Kontrol" },
        // Pelanggan 360 (P1.6, owner Q63-Q67): seluruh riwayat satu toko, toko yang perlu ditindaklanjuti, dan pengesahan kelompok toko; dibuka IZIN_PEL_SEMUA (lib/pelanggan/aturan).
        { name: "Pelanggan 360", href: "/pelanggan", icon: Contact, short: "Pelanggan" },
        // Toko NKA (owner Q1154): kantor pusat, gudang pusat, dan outlet tiap jaringan toko; dibuka IZIN_NKA_SEMUA (lib/nka/aturan).
        { name: "Toko NKA", href: "/nka", icon: ShoppingBasket, short: "NKA" },
        // Supervisor Review (owner 16 Okt 2026): ringkasan harian per salesman + peta kunjungan; dibuka pemegang `supervisor_review.view`.
        { name: "Supervisor Review", href: "/supervisor-review", icon: MapPinned, short: "Supervisor" },
        // Laporan Sales (owner 20 Okt 2026): Top 30, Monitoring Harian, Target vs Realisasi, Drop Size, Coverage Ganda, Tidak Order.
        { name: "Laporan Sales", href: "/laporan-sales", icon: ChartColumn, short: "Lap. Sales" },
        { name: "Insentif Sales", href: "/insentif-sales", icon: Trophy },
        { name: "Laporan Harian", href: "/laporan-harian", icon: MessageSquareText, short: "Lap. Harian" },
        { name: "Penerima laporan", href: "/laporan-harian/mapping", icon: UserRoundCheck, short: "Penerima" },
        // Kasus antarbagian (P1.5, owner Q37-Q53): masalah yang ditemukan sistem, dikerjakan divisi penanggung jawabnya; dibuka IZIN_KASUS (lib/kasus/aturan).
        { name: "Kasus Antar Bagian", href: "/kasus", icon: ListTodo, short: "Kasus" },
        // Keluhan pelanggan (Q1080): dicatat Sales saat kunjungan atau kantor; penanggung jawabnya lewat kasus di atas.
        { name: "Keluhan Pelanggan", href: "/keluhan", icon: MessageSquareWarning, short: "Keluhan" },
        // Kamus KPI (P0.6, owner Q285-Q294): arti resmi indikator untuk semua akun; angka rekonsiliasinya dijaga `kpi.lihat`.
        { name: "Kamus KPI", href: "/kamus-kpi", icon: BookOpenText, short: "KPI" },
        // SuPer AI (P1.3, owner Q31): percakapan lengkap, ingatan, SOP, dan pemakaian; terbuka untuk semua akun, datanya mengikuti izin akun itu.
        { name: "SuPer AI", href: "/super-ai", icon: MessageCircleQuestionMark, short: "SuPer AI" },
        // Cara manual dan Pusat Pemulihan (owner 23 Des 2026): terbuka untuk semua akun (lib/rbac HALAMAN_SEMUA_AKUN).
        { name: "Cara Manual", href: "/pemulihan", icon: ClipboardList, short: "Manual" },
    ] },
    { id: "settings", name: "Pengaturan", description: "Atur integrasi Accurate, master data, dan akses.", icon: Settings2, items: [
        { name: "Formulir Accurate (AOL)", href: "/api-wrapper", icon: FileCog, short: "AOL" },
        { name: "Master Barang", href: "/master-barang", icon: PackageSearch, short: "Barang" },
        // Pusat Barang (P1.2, owner Q94, Q99, Q160, Q1157): cek barang baru, barang sementara, ganti nama kemasan, dan hubungan antar produk.
        { name: "Pusat Barang", href: "/pusat-barang", icon: Barcode, short: "Pusat" },
        { name: "Master Principal", href: "/principles", icon: Database, short: "Master" },
        // Data Principal (S7b): daftar resmi principal + varian + alias; dibuka pemegang `principles.view`, tulis `principles.upload`.
        { name: "Data Principal", href: "/data-principal", icon: Building2, short: "Principal" },
        { name: "Mapping Principal", href: "/principal-mapping", icon: ArrowLeftRight },
        // Pekerjaan Otomatis (owner Q834-Q843): pekerjaan terjadwal, hasil, dan penanggung jawabnya; dibuka IZIN_OTOMATIS_SEMUA (lib/otomatis/aturan).
        { name: "Pekerjaan Otomatis", href: "/otomatis", icon: CalendarSync, short: "Otomatis" },
        { name: "User dan Izin", href: "/admin/users", icon: Shield, short: "User" },
        { name: "Kelola Akses Grup", href: "/admin/groups", icon: ShieldCheck, short: "Akses" },
    ] },
];

export function navigationForPermissions(canAccess: (href: string) => boolean): WorkspaceGroup[] {
    return WORKSPACE_GROUPS.map(group => ({ ...group, items: group.items.filter(item => canAccess(item.href)) })).filter(group => group.items.length > 0);
}

// Profil Beranda. `when` = tebakan dari izin (fallback, profil pertama yang cocok menang); profil tanpa `when` hanya lewat ★ grup utama.
// S7-3 (owner 17 Okt): `when` sm = sm_approve (kunci approve OPC lama dipensiunkan); spv/om/kasir baru, hanya lewat grup utama.
export const ROLE_PROFILES: Array<{ id: string; label: string; when?: string; shortcuts: string[] }> = [
    { id: "admin", label: "Admin", when: "users.manage", shortcuts: ["/admin/groups", "/api-wrapper", "/principles"] },
    { id: "finance", label: "Finance", when: "finance.transfer", shortcuts: ["/finance", "/payments", "/kas-bank", "/off-program-control"] },
    { id: "salesman", label: "Salesman", when: "websales.create", shortcuts: ["/form-kontrol", "/sales", "/insentif-sales"] },
    { id: "sm", label: "Sales Manager", when: "off_program_control.sm_approve", shortcuts: ["/off-program-control", "/form-kontrol", "/insentif-sales", "/supervisor-review"] },
    { id: "claim", label: "Claim", when: "claim_workflow.create", shortcuts: ["/off-program-control", "/claim-workflow", "/rekap-promo"] },
    { id: "fakturist", label: "Fakturist", when: "order.create", shortcuts: ["/principal-order", "/antrean-faktur", "/faktur"] },
    { id: "gudang", label: "Admin Gudang", when: "rekapan_nota.manage", shortcuts: ["/rekapan-nota", "/gudang", "/pengiriman", "/retur"] },
    { id: "pembelian", label: "Pembelian", when: "pembelian.catat", shortcuts: ["/pembelian", "/gudang", "/stok"] },
    { id: "hrd", label: "HRD", when: "karyawan.kelola", shortcuts: ["/karyawan", "/gaji", "/rekrutmen", "/penilaian"] },
    { id: "umum", label: "Urusan Umum", when: "umum.kelola", shortcuts: ["/umum", "/pemasok", "/dokumen"] },
    { id: "driver", label: "Driver", when: "pengiriman.driver", shortcuts: ["/pengiriman/jalan"] },
    // TERAKHIR (susulan S6e, tinjauan 2b): pelunasan.kirim juga diberikan ke Finance (owner #1) dan bisa ke peran lain; profil
    // utama mereka menang, Admin Incaso hanya bila tidak ada peran lain yang cocok.
    { id: "incaso", label: "Admin Incaso", when: "pelunasan.kirim", shortcuts: ["/pelunasan", "/tagihan-kunjungan"] },
    { id: "spv", label: "Supervisor", shortcuts: ["/supervisor-review", "/form-kontrol", "/insentif-sales"] },
    { id: "om", label: "Operational Manager", shortcuts: ["/kasir", "/pelunasan", "/finance"] },
    { id: "kasir", label: "Kasir", shortcuts: ["/kasir"] },
];

export function roleProfile(permKeys: ReadonlySet<string>) {
    return ROLE_PROFILES.find(profile => profile.when && permKeys.has(profile.when));
}

/** Nama grup preset (huruf kecil, tanpa spasi) -> profil (owner 17 Okt). Staff, Viewer, grup custom: tidak ada = tebakan kunci. */
const PROFIL_GRUP: Record<string, string> = {
    admin: "admin", finance: "finance", salesman: "salesman", sm: "sm", manager: "sm", spv: "spv", om: "om", kasir: "kasir", claim: "claim",
    fakturist: "fakturist", adminsales: "fakturist", admingudang: "gudang", adminincaso: "incaso",
};

/** BL-63 (owner 11 Okt): ★ grup utama menentukan Beranda; tanpa grup utama / grup di luar peta = tebakan dari izin. */
export function profileFor(primaryGroup: string | null | undefined, permKeys: ReadonlySet<string>) {
    const id = PROFIL_GRUP[(primaryGroup ?? "").replace(/\s+/g, "").toLowerCase()];
    return ROLE_PROFILES.find(profile => profile.id === id) ?? roleProfile(permKeys);
}

/** Pintasan peran yang boleh dibuka (bawaan 3 untuk navigasi bawah); kekurangan diisi item lain sesuai urutan katalog. */
export function roleShortcuts(permKeys: ReadonlySet<string>, allowed: WorkspaceItem[], count = 3, profile = roleProfile(permKeys)): WorkspaceItem[] {
    const preferred = (profile?.shortcuts ?? []).map(href => allowed.find(item => item.href === href)).filter((item): item is WorkspaceItem => Boolean(item));
    return [...preferred, ...allowed.filter(item => !preferred.includes(item))].slice(0, count);
}

export function activeNavigationItem(pathname: string, items: WorkspaceItem[]): WorkspaceItem | undefined {
    return items.filter(item => pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`)))
        .sort((a, b) => b.href.length - a.href.length)[0];
}
