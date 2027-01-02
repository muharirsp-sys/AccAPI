/*
 * Tujuan: Katalog tile tugas dan kartu pantauan Beranda per peran, dari endpoint yang SUDAH ada (tanpa logic baru).
 * Caller: app/(dashboard)/Beranda.tsx; lib/beranda.test.ts.
 * Dependensi: lib/rbac (izin halaman tujuan); endpoint GET yang dibaca di browser (lihat SOURCES).
 * Main Functions: SOURCES, sourceValid, TILES (termasuk 3 tile Kasir, K3), tilesFor, CARDS (incaso: perDatabase + database aktif + baris ?rows=1), cardFor, linksFor, witaToday.
 * Side Effects: Tidak ada; fungsi murni atas JSON respons.
 */

import { IZIN_PEJABAT, IZIN_TUGAS } from "@/lib/kasir/tutup-hari";
import { IZIN_ATUR, IZIN_KASUS } from "@/lib/kasus/aturan";
import { canAccessPathWithKeys } from "@/lib/rbac";
import { IZIN_COD, IZIN_KIRIM, IZIN_NOTA_INCASO } from "@/lib/pengiriman/aturan";
import { IZIN_RETUR } from "@/lib/retur/aturan";
import { IZIN_GUDANG } from "@/lib/gudang/aturan";
import { IZIN_BELI } from "@/lib/pembelian/aturan";
import { IZIN_KAS } from "@/lib/kas/aturan";
import { IZIN_DANA } from "@/lib/dana/aturan";
import { IZIN_MANAJEMEN } from "@/lib/manajemen/aturan";
import { IZIN_BUKU } from "@/lib/buku/aturan";
import { IZIN_PERIKSA } from "@/lib/periksa/aturan";
import { IZIN_HR } from "@/lib/hr/aturan";
import { IZIN_GAJI } from "@/lib/gaji/aturan";
import { IZIN_KINERJA } from "@/lib/kinerja/aturan";
import { IZIN_DOKUMEN } from "@/lib/dokumen/aturan";
import { IZIN_PEMASOK } from "@/lib/pemasok/aturan";
import { IZIN_OTOMATIS } from "@/lib/otomatis/aturan";
import { IZIN_PERBAIKAN } from "@/lib/perbaikan/aturan";
import { IZIN_UMUM } from "@/lib/umum/aturan";
import { IZIN_LATIH } from "@/lib/pelatihan/aturan";
import { IZIN_REKRUT } from "@/lib/rekrutmen/aturan";
import { IZIN_PROFIL } from "@/lib/profil-principal/aturan";

export type Tone = "pos" | "neg" | "warn" | "info" | "neu";
/**
 * `more` = daftar sumber terpotong (batas endpoint): angka tampil "N+" dan tidak pernah "semua beres".
 * `value: null` = BELUM TERBACA (K3: Incaso belum lengkap) — bukan nol; tampil "—" dan tidak pernah "semua beres".
 */
export type TileValue = { value: number | null; unit: string; tone: Tone; footer: string; more?: boolean;
    /** Alamat menurut isi angkanya, bila satu kotak merangkum lebih dari satu daftar; kosong = alamat kotaknya. */
    href?: string };
type Row = Record<string, unknown>;

/** Sumber data: satu permintaan per sumber per muat halaman, dipakai bersama beberapa tile. Izin = penjaga endpoint-nya. */
export const SOURCES = {
    outbox: { perm: "order.view", url: () => "/api/invoice-outbox", label: "Antrean faktur" },
    verify: { perm: "order.view", url: () => "/api/invoice-verify", label: "Verifikasi balik faktur" },
    wave: { perm: "rekapan_nota.view", url: (today: string) => `/api/rekapan-nota/wave?tanggal=${today}`, label: "Wave hari ini" },
    kanvas: { perm: "rekapan_nota.view", url: (today: string) => `/api/rekapan-nota/kanvas?tanggal=${today}`, label: "Nota kanvas" },
    // ponytail: daftar OPC = 200 pengajuan terbaru (batas endpoint); hitungan di luar 200 itu tidak terlihat. Endpoint hitung khusus bila perlu.
    opc: { perm: "off_program_control.view", url: () => "/api/off-program-control/batches", label: "OFF Program Control" },
    // Persetujuan promo (owner Q795): sumber sama untuk dua langkah; `giliranSaya` dihitung server per pemakai.
    promoSm: { perm: "persetujuan_promo.sm", url: () => "/api/promo-rule/pengajuan", label: "Persetujuan promo", valid: (d: unknown) => Array.isArray(obj(d).rows) },
    promoAccounting: { perm: "persetujuan_promo.accounting", url: () => "/api/promo-rule/pengajuan", label: "Persetujuan promo", valid: (d: unknown) => Array.isArray(obj(d).rows) },
    // Tugas dari temuan Kinerja Sales (P1.4): yang jatuh tempo milik akun ini atau laporan yang menunggu tinjauannya.
    tindakanSales: { perm: "form_kontrol.view", url: () => "/api/form-kontrol/tindakan?hitung=1", label: "Tugas dan pendampingan", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Kasus antarbagian (P1.5): `perm` = kepala bagian, `anyOf` = petugas divisi mana pun; angkanya dihitung server per akun.
    kasus: { perm: IZIN_ATUR, anyOf: IZIN_KASUS, url: () => "/api/kasus?jumlah=1", label: "Kasus antar bagian", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Penutupan harian bertingkat (P0.4 4B): bagian milik akun ini yang sudah bisa dikerjakan, dan pengajuan yang menunggu putusannya.
    // Pengiriman (Q174-Q190) dan retur (Q1077-Q1079): angkanya dihitung server menurut izin akun.
    pengiriman: { perm: IZIN_KIRIM.atur, anyOf: [IZIN_KIRIM.gudang, IZIN_COD, IZIN_NOTA_INCASO], url: () => "/api/pengiriman?jumlah=1", label: "Pengiriman", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    jalan: { perm: IZIN_KIRIM.driver, url: () => "/api/pengiriman?jumlah=1", label: "Pengiriman hari ini", valid: (d: unknown) => typeof obj(d).jalan === "number" },
    retur: { perm: IZIN_KIRIM.gudang, anyOf: IZIN_RETUR, url: () => "/api/retur?jumlah=1", label: "Retur", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Isi gudang (Q148, Q149): pekerjaan akun ini di semua gudang.
    isiGudang: { perm: IZIN_GUDANG.atur, anyOf: [IZIN_GUDANG.catat, IZIN_GUDANG.setuju], url: () => "/api/gudang?jumlah=1", label: "Isi gudang", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Pembelian (Q442-Q467): pesanan yang lewat janji, berbeda, atau belum dikonfirmasi.
    pembelian: { perm: IZIN_BELI.catat, anyOf: [IZIN_BELI.atur], url: () => "/api/pembelian?jumlah=1", label: "Pembelian", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Kas dan Bank (Q109): yang perlu diputuskan hari ini.
    kas: { perm: IZIN_KAS.catat, anyOf: [IZIN_KAS.atur, IZIN_KAS.lihat], url: () => "/api/kas?jumlah=1", label: "Kas dan Bank", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Dana Marketing (Q241-Q247): dana kurang, permintaan pindah, pengajuan tanpa sumber, dan dana yang hampir berakhir. Profil Principal (Q256): janji yang lewat atau jatuh dalam 7 hari.
    dana: { perm: IZIN_DANA.catat, anyOf: [IZIN_DANA.setuju], url: () => "/api/dana?jumlah=1", label: "Dana Marketing", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    janji: { perm: IZIN_PROFIL.catat, url: () => "/api/profil-principal?jumlah=1", label: "Janji dengan principal", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Manajemen (Q272, Q319): anggaran dan keputusan yang menunggu pimpinan.
    manajemen: { perm: IZIN_MANAJEMEN.setuju, url: () => "/api/manajemen?jumlah=1", label: "Keputusan pimpinan", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Tutup Buku (Q579): masa dan usulan yang menunggu pengesahan. Pemeriksaan (Q594): langkah temuan yang menunggu akun ini.
    tutupBuku: { perm: IZIN_BUKU.setuju, url: () => "/api/tutup-buku?jumlah=1", label: "Tutup Buku", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    temuan: { perm: IZIN_PERIKSA.tanggapi, anyOf: [IZIN_PERIKSA.catat], url: () => "/api/pemeriksaan?jumlah=1", label: "Temuan pemeriksaan", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Karyawan (Q343-Q371): yang menunggu HRD. Halaman Saya (Q356): pengajuan tim, pekerjaan, dan pengaduan yang ditujukan ke akun ini; terbuka untuk semua akun.
    hrd: { perm: IZIN_HR.kelola, url: () => "/api/karyawan?jumlah=1", label: "Karyawan", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Gaji (Q374, Q382): usulan, gaji yang menunggu diperiksa atau disahkan, dan pertanyaan slip; angkanya menurut izin akun.
    gaji: { perm: IZIN_GAJI.kelola, anyOf: [IZIN_GAJI.periksa, IZIN_GAJI.sahkan], url: () => "/api/gaji?jumlah=1", label: "Gaji", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Penilaian (Q393), Rekrutmen (Q407, Q409), Pelatihan (Q428): yang menunggu petugas, pengesah, atau kepala bagian yang meminta; angkanya menurut izin akun.
    kinerja: { perm: IZIN_KINERJA.kelola, anyOf: [IZIN_KINERJA.sahkan], url: () => "/api/penilaian?jumlah=1", label: "Penilaian Kinerja", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    rekrutmen: { perm: IZIN_REKRUT.kelola, anyOf: [IZIN_REKRUT.ajukan, IZIN_REKRUT.sahkan], url: () => "/api/rekrutmen?jumlah=1", label: "Rekrutmen", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    latih: { perm: IZIN_LATIH.kelola, anyOf: [IZIN_LATIH.sahkan], url: () => "/api/pelatihan?jumlah=1", label: "Pelatihan", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Urusan Umum (Q468-Q534): permintaan, laporan rusak, pembelian, penggantian uang, dan pelepasan aset yang menunggu izin akun ini.
    umum: { perm: IZIN_UMUM.kelola, anyOf: [IZIN_UMUM.setuju, IZIN_UMUM.setujuAtas, IZIN_UMUM.bayar], url: () => "/api/umum?jumlah=1", label: "Urusan Umum", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Pemasok (Q480-Q482): usulan pemasok baru, rekening, dan penggabungan yang menunggu diperiksa akun ini.
    pemasok: { perm: IZIN_PEMASOK.sahkan, url: () => "/api/pemasok?jumlah=1", label: "Pemasok", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Dokumen (Q542, Q740): yang menunggu disahkan, dan yang masa berlakunya tinggal 60 hari atau sudah lewat.
    dokumen: { perm: IZIN_DOKUMEN.kelola, anyOf: [IZIN_DOKUMEN.sahkan], url: () => "/api/dokumen?jumlah=1", label: "Dokumen", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Pekerjaan Otomatis (Q834-Q843): yang gagal, terlambat, atau belum punya penanggung jawab.
    otomatis: { perm: IZIN_OTOMATIS.lihat, anyOf: [IZIN_OTOMATIS.atur], url: () => "/api/otomatis?jumlah=1", label: "Pekerjaan Otomatis", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    // Usulan Perbaikan (Q854-Q862): usulan baru dan hasil yang sudah bisa dinilai.
    perbaikan: { perm: IZIN_PERBAIKAN.nilai, url: () => "/api/perbaikan?jumlah=1", label: "Usulan Perbaikan", valid: (d: unknown) => typeof obj(d).dinilai === "number" },
    // Pusat Persetujuan (Q794): pengajuan dari semua bagian yang keputusannya milik akun ini, dan pertanyaan yang harus dijawabnya.
    setuju: { perm: IZIN_HR.kelola, semua: true, url: () => "/api/persetujuan?jumlah=1", label: "Pusat Persetujuan", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    saya: { perm: IZIN_HR.kelola, semua: true, url: () => "/api/saya?jumlah=1", label: "Halaman Saya", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    tutupHari: { perm: IZIN_PEJABAT, anyOf: IZIN_TUGAS, url: () => "/api/tutup-hari?jumlah=1", label: "Penutupan hari", valid: (d: unknown) => typeof obj(d).jumlah === "number" },
    claimOutstanding: { perm: "claim_workflow.view", url: () => "/api/claim-workflow/outstanding", label: "Klaim outstanding" },
    claimPaid: { perm: "claim_workflow.view", url: () => "/api/claim-workflow?status=Paid&limit=200", label: "Klaim lunas" },
    users: { perm: "users.manage", url: () => "/api/admin/users/permissions", label: "User dan Izin" },
    // BL-41 (S6e-2): ringkasan baca-saja idempotency sales-receipt + daftar baris (?rows=1, kontrak §6). Endpoint juga terbuka untuk
    // finance.resolve_unknown; Beranda memakainya hanya untuk profil Admin Incaso (pelunasan.kirim). `valid`: jawaban tanpa angka/daftar =
    // galat, tidak pernah dibaca nol.
    pelunasan: { perm: "pelunasan.kirim", url: () => "/api/idempotency/summary?rows=1", label: "Ringkasan pelunasan",
        valid: (d: unknown) => obj(d).ok === true && typeof obj(obj(d).uncertain).total === "number" && typeof obj(d).retryable === "number"
            && Array.isArray(obj(d).perDatabase) && Array.isArray(obj(d).rows) },
    // Database Accurate yang sedang terbuka (alias tidak disimpan di ringkasan): penanda "database aktif" di kartu Pelunasan.
    sesiAccurate: { perm: "pelunasan.kirim", url: () => "/api/auth/accurate-session", label: "Sesi Accurate", valid: (d: unknown) => obj(d).ok === true },
    // K3 (owner 17 Okt): ringkasan Kasir baca-saja (cache K1b + kasir_*, tanpa Accurate). `valid`: Incaso lengkap = angka WAJIB number; belum lengkap =
    // angka null ("belum terbaca"); jawaban tanpa bentuk itu = galat, tidak pernah dibaca nol.
    kasir: { perm: "kasir.view", url: (today: string) => `/api/kasir/ringkasan?tanggal=${today}`, label: "Ringkasan Kasir",
        valid: (d: unknown) => {
            const o = obj(d);
            const tutup = obj(o.hariBelumDitutup);
            if (o.ok !== true || typeof obj(o.incaso).lengkap !== "boolean" || typeof tutup.jumlah !== "number" || !Array.isArray(tutup.tanggal)) return false;
            return obj(o.incaso).lengkap === true
                ? typeof obj(o.selisih).jumlah === "number" && typeof obj(o.selisih).orang === "number" && typeof obj(o.selisih).takTeralokasi === "number"
                    && typeof obj(o.belumSetor).jumlah === "number" && typeof obj(o.belumSetor).belumDijelaskan === "number"
                : o.selisih === null && o.belumSetor === null;
        } },
} as const;
export type SourceKey = keyof typeof SOURCES;
/** Jawaban 2xx yang bentuknya salah = galat (bukan nol). Sumber tanpa `valid` cukup HTTP 2xx (perilaku lama). */
export const sourceValid = (key: SourceKey, data: unknown) => {
    const src = SOURCES[key];
    return !("valid" in src) || src.valid(data);
};

const bolehSumber = (key: SourceKey, permKeys: ReadonlySet<string>) => {
    const src = SOURCES[key];
    return "semua" in src || permKeys.has(src.perm) || ("anyOf" in src && src.anyOf.some((k) => permKeys.has(k)));
};

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((v): v is Row => Boolean(v) && typeof v === "object") : []);
const obj = (value: unknown): Row => (value && typeof value === "object" ? value as Row : {});
const str = (value: unknown) => (typeof value === "string" ? value : "");

/** Nol = "semua beres" (positif), bukan kosong tanpa makna — kecuali sumbernya terpotong. */
function count(value: number, unit: string, footer: string, tone: Tone, more = false): TileValue {
    if (more) return { value, unit, tone: tone === "pos" ? "info" : tone, footer: "Belum semua terhitung; buka layarnya untuk melihat semua", more };
    return value === 0 ? { value, unit, tone: "pos", footer: "Tidak ada yang tertunda" } : { value, unit, tone, footer };
}

// ponytail: predikat sama dengan isSmActionableBatch/isClaimActionableBatch/isFinanceActionableBatch di
// app/(dashboard)/off-program-control/page.tsx; pindahkan ke lib bersama saat S4 memecah halaman OPC.
const opcBatches = (data: unknown) => rows(obj(data).batches);
const OPC_LIMIT = 200; // batas daftar di app/api/off-program-control/batches
const opcCapped = (data: unknown) => opcBatches(data).length >= OPC_LIMIT;
const smActionable = (b: Row) => b.status === "Submitted to SM" && b.smStatus === "Waiting Review";
const claimActionable = (b: Row) => b.smStatus === "Approved by SM"
    && !["Approved", "Returned"].includes(str(b.claimStatus))
    && !["Cancelled", "Completed", "Claim Approved", "Returned by Claim"].includes(str(b.status));
const financeActionable = (b: Row) => b.omStatus === "Approved" && ["Waiting Payment", "Partial Paid", "Need Correction"].includes(str(b.financeStatus));

/** K3: Incaso belum lengkap / sesi sinkron tak ada -> "belum terbaca" (value null), BUKAN nol. */
const belumTerbaca = (d: Row): TileValue => ({ value: null, unit: "belum terbaca", tone: "neu",
    footer: obj(d.incaso).sebab === "SESI_SINKRON" ? "Sesi Accurate akun sinkron belum tersedia" : "Incaso belum lengkap; muat ulang di Kasir" });
const tanggalPendek = (iso: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export const rupiahRingkas = (value: number) => value >= 1_000_000
    ? `Rp ${(value / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} jt`
    : `Rp ${value.toLocaleString("id-ID")}`;

const promoMenunggu = (data: unknown): TileValue => count(rows(obj(data).rows).filter((p) => p.giliranSaya === true).length, "pengajuan", "Belum berlaku sampai diputuskan", "warn");

export type TileSpec = { title: string; subtitle: string; href: string; source: SourceKey; icon: string; pick: (data: unknown) => TileValue };

export const TILES = {
    antrean: { title: "Antrean belum terkirim", subtitle: "Faktur belum terposting di Accurate", href: "/antrean-faktur", source: "outbox", icon: "send", pick: (data) => {
        const d = obj(data);
        const summary = obj(d.summary);
        // Semua state selain posted: antre, mengirim, tidak pasti, ditolak — jangan sampai "semua beres" saat ada yang macet.
        const pending = Object.entries(summary).filter(([state]) => state !== "posted").reduce((total, [, value]) => total + num(value), 0);
        const stuck = num(summary.unknown) + num(summary.rejected);
        const late = num(d.overdueQueue);
        const hours = (num(d.escalateAfterMinutes) || 120) / 60;
        const footer = [late && `${late} lewat ${hours} jam`, num(summary.rejected) && `${num(summary.rejected)} ditolak`, num(summary.unknown) && `${num(summary.unknown)} tidak pasti`]
            .filter(Boolean).join(" · ") || `Belum ada yang lewat ${hours} jam`;
        return count(pending, "faktur", footer, late || stuck ? "warn" : "info");
    } },
    batchTinjau: { title: "Batch perlu tinjau", subtitle: "Order Principal", href: "/principal-order", source: "outbox", icon: "file", pick: (data) => {
        const batches = rows(obj(data).pendingBatches);
        return count(batches.length, "batch", `${batches.reduce((total, b) => total + num(b.reviewCount), 0)} baris perlu tinjau`, "info");
    } },
    selisih: { title: "Selisih verifikasi", subtitle: "Berbeda dengan Accurate, belum dijelaskan", href: "/antrean-faktur", source: "verify", icon: "alert", pick: (data) => {
        const d = obj(data);
        return count(num(obj(d.summary).selisih), "faktur", `Dari ${num(d.checked)} faktur terbaru`, "neg");
    } },
    wave: { title: "Wave hari ini", subtitle: "Rekapan Nota", href: "/rekapan-nota", source: "wave", icon: "box", pick: (data) => {
        const waves = rows(obj(data).wave);
        const nota = waves.reduce((total, w) => total + num(w.jumlah_nota), 0);
        return { value: waves.length, unit: "wave", tone: "info", footer: waves.length ? `${nota} nota di wave` : "Belum ada wave hari ini" };
    } },
    exception: { title: "Masalah terbuka", subtitle: "Wave hari ini", href: "/rekapan-nota", source: "wave", icon: "alert", pick: (data) =>
        count(rows(obj(data).wave).reduce((total, w) => total + num(w.exception_open), 0), "masalah", "Selesaikan sebelum konfirmasi wave", "warn") },
    kanvas: { title: "Nota kanvas", subtitle: "Ditandai hari ini", href: "/rekapan-nota/kanvas", source: "kanvas", icon: "cart", pick: (data) => {
        const d = obj(data);
        return { value: num(d.ditandai), unit: "nota", tone: "neu", footer: `Dari ${num(d.jumlahNota)} nota hari ini` };
    } },
    persetujuanOff: { title: "Persetujuan OFF", subtitle: "Menunggu Sales Manager", href: "/off-program-control?tab=sales", source: "opc", icon: "clipboard", pick: (data) =>
        count(opcBatches(data).filter(smActionable).length, "pengajuan", "Menunggu keputusan Anda", "warn", opcCapped(data)) },
    promoSm: { title: "Persetujuan promo", subtitle: "Menunggu Sales Manager", href: "/persetujuan-promo", source: "promoSm", icon: "clipboard", pick: promoMenunggu },
    promoAccounting: { title: "Persetujuan promo", subtitle: "Menunggu Accounting", href: "/persetujuan-promo", source: "promoAccounting", icon: "clipboard", pick: promoMenunggu },
    kasus: { title: "Kasus antar bagian", subtitle: "Milik Anda atau antrean divisi", href: "/kasus", source: "kasus", icon: "alert", pick: (data) => count(num(obj(data).jumlah), "kasus", "Menunggu tindakan Anda", "warn") },
    pengiriman: { title: "Pengiriman", subtitle: "Tindak lanjut, barang kembali, nota, dan COD", href: "/pengiriman", source: "pengiriman", icon: "truck", pick: (data) => count(num(obj(data).jumlah), "pekerjaan", "Menunggu Anda", "warn") },
    jalan: { title: "Jalan hari ini", subtitle: "Nota yang harus diantar", href: "/pengiriman/jalan", source: "jalan", icon: "truck", pick: (data) => count(num(obj(data).jalan), "nota", "Belum diantar", "warn") },
    retur: { title: "Retur", subtitle: "Putusan, SRB, dan pemeriksaan barang", href: "/retur", source: "retur", icon: "undo", pick: (data) => count(num(obj(data).jumlah), "barang", "Menunggu Anda", "warn") },
    pembelian: { title: "Pesanan ke principal", subtitle: "Lewat janji, berbeda, atau belum dikonfirmasi", href: "/pembelian", source: "pembelian", icon: "cart", pick: (data) => count(num(obj(data).jumlah), "pesanan", "Perlu ditindak", "warn") },
    kas: { title: "Kas dan bank", subtitle: "Saldo, kekurangan kas, dan mutasi yang perlu diputuskan", href: "/kas-bank", source: "kas", icon: "wallet", pick: (data) => count(num(obj(data).jumlah), "hal", "Perlu diputuskan", num(obj(data).mendesak) ? "neg" : "warn") },
    dana: { title: "Dana Marketing", subtitle: "Dana kurang, hampir berakhir, atau belum dipilih sumbernya", href: "/dana-marketing", source: "dana", icon: "wallet", pick: (data) => count(num(obj(data).jumlah), "hal", "Perlu diputuskan", num(obj(data).mendesak) ? "neg" : "warn") },
    manajemen: { title: "Keputusan pimpinan", subtitle: "Anggaran yang menunggu dan keputusan yang waktunya dievaluasi", href: "/manajemen", source: "manajemen", icon: "clock", pick: (data) => count(num(obj(data).jumlah), "hal", "Perlu diputuskan", num(obj(data).mendesak) ? "neg" : "warn") },
    tutupBuku: { title: "Tutup buku", subtitle: "Bulan dan usulan jurnal yang menunggu pengesahan", href: "/tutup-buku", source: "tutupBuku", icon: "clipboard", pick: (data) => count(num(obj(data).jumlah), "hal", "Menunggu Anda", num(obj(data).mendesak) ? "neg" : "warn") },
    hrd: { title: "Urusan karyawan", subtitle: "Pengajuan, pekerjaan yang lewat, dan masa berlaku yang hampir habis", href: "/karyawan?bagian=ajuan", source: "hrd", icon: "users", pick: (data) => {
        const d = obj(data), rinci = [num(d.ajuan) && `${num(d.ajuan)} pengajuan`, num(d.rangkaian) && `${num(d.rangkaian)} pekerjaan lewat`, num(d.dekat) && `${num(d.dekat)} masa berlaku`].filter(Boolean).join(", ");
        return count(num(d.jumlah), "hal", rinci || "Menunggu HRD", num(d.mendesak) ? "neg" : "warn");
    } },
    gaji: { title: "Gaji", subtitle: "Usulan, pemeriksaan, dan pertanyaan slip", href: "/gaji", source: "gaji", icon: "wallet", pick: (data) => {
        const d = obj(data), rinci = [num(d.usul) && `${num(d.usul)} usulan`, num(d.periksa) && `${num(d.periksa)} belum diperiksa`, num(d.sahkan) && `${num(d.sahkan)} belum disahkan`, num(d.tanya) && `${num(d.tanya)} pertanyaan`].filter(Boolean).join(", ");
        return count(num(d.jumlah), "hal", rinci || "Menunggu Anda", "warn");
    } },
    kinerja: { title: "Penilaian kinerja", subtitle: "Usulan ukuran, keberatan, dan tanggapan karyawan", href: "/penilaian", source: "kinerja", icon: "clipboard", pick: (data) => {
        const d = obj(data), rinci = [num(d.usul) && `${num(d.usul)} usulan`, num(d.keberatan) && `${num(d.keberatan)} keberatan`, num(d.tanggapan) && `${num(d.tanggapan)} sudah ditanggapi`].filter(Boolean).join(", ");
        return count(num(d.jumlah), "hal", rinci || "Menunggu Anda", "warn");
    } },
    rekrutmen: { title: "Rekrutmen", subtitle: "Permintaan karyawan dan kandidat yang gilirannya di Anda", href: "/rekrutmen", source: "rekrutmen", icon: "users", pick: (data) => count(num(obj(data).jumlah), "hal", "Menunggu Anda", "warn") },
    latih: { title: "Pelatihan", subtitle: "Materi yang belum disahkan atau SOP-nya sudah berganti", href: "/pelatihan", source: "latih", icon: "file", pick: (data) => count(num(obj(data).jumlah), "materi", "Perlu ditindak", "warn") },
    umum: { title: "Urusan Umum", subtitle: "Permintaan, pembelian, perbaikan, dan penggantian uang", href: "/umum", source: "umum", icon: "clipboard", pick: (data) => {
        const d = obj(data), rinci = [num(d.minta) && `${num(d.minta)} permintaan`, num(d.beli) && `${num(d.beli)} persetujuan`, num(d.rusak) && `${num(d.rusak)} laporan rusak`, num(d.ganti) && `${num(d.ganti)} penggantian uang`, num(d.lepas) && `${num(d.lepas)} pelepasan aset`, num(d.cek) && `${num(d.cek)} pemeriksaan tempat`].filter(Boolean).join(", ");
        return count(num(d.jumlah), "hal", rinci || "Menunggu Anda", "warn");
    } },
    pemasok: { title: "Pemasok", subtitle: "Pemasok baru, rekening, dan penggabungan yang menunggu diperiksa", href: "/pemasok?bagian=usulan", source: "pemasok", icon: "clipboard", pick: (data) => count(num(obj(data).jumlah), "usulan", "Menunggu diperiksa", "warn") },
    dokumen: { title: "Dokumen", subtitle: "Yang menunggu disahkan dan yang masa berlakunya hampir habis", href: "/dokumen?bagian=perlu", source: "dokumen", icon: "clipboard", pick: (data) => {
        const d = obj(data), rinci = [num(d.tunggu) && `${num(d.tunggu)} menunggu disahkan`, num(d.habis) && `${num(d.habis)} perlu diperpanjang atau ditinjau`].filter(Boolean).join(", ");
        return count(num(d.jumlah), "dokumen", rinci || "Menunggu Anda", "warn");
    } },
    otomatis: { title: "Pekerjaan otomatis", subtitle: "Pekerjaan terjadwal yang gagal atau terlambat", href: "/otomatis", source: "otomatis", icon: "clock", pick: (data) => { const d = obj(data); return count(num(d.jumlah), "pekerjaan", num(d.gagal) ? `${num(d.gagal)} gagal` : "Perlu dilihat", num(d.gagal) ? "neg" : "warn"); } },
    perbaikan: { title: "Usulan perbaikan", subtitle: "Usulan baru dan hasil yang bisa dinilai", href: "/perbaikan?bagian=nilai", source: "perbaikan", icon: "clipboard", pick: (data) => {
        const d = obj(data), rinci = [num(d.dinilai) && `${num(d.dinilai)} usulan baru`, num(d.hasil) && `${num(d.hasil)} hasil`].filter(Boolean).join(", ");
        return count(num(d.dinilai) + num(d.hasil), "hal", rinci || "Menunggu Anda", "warn");
    } },
    setuju: { title: "Pusat Persetujuan", subtitle: "Pengajuan dari semua bagian yang menunggu keputusan Anda", href: "/persetujuan", source: "setuju", icon: "clipboard", pick: (data) => { const d = obj(data); return count(num(d.jumlah), "pengajuan", num(d.perhatian) ? `${num(d.perhatian)} perlu diperhatikan` : "Menunggu Anda", "warn"); } },
    saya: { title: "Menunggu Anda", subtitle: "Pengajuan tim, pekerjaan, rapat, penilaian, pelatihan wajib, barang, dan dokumen", href: "/saya", source: "saya", icon: "clock", pick: (data) => count(num(obj(data).jumlah), "hal", "Menunggu Anda", "warn") },
    temuan: { title: "Pemeriksaan", subtitle: "Hasil yang belum diputuskan dan temuan yang menunggu Anda", href: "/pemeriksaan", source: "temuan", icon: "alert", pick: (data) => {
        const d = obj(data), temuan = num(d.temuan), hasil = num(d.hasil);
        // Temuan yang lewat batas waktu didahulukan; selebihnya dibuka daftar yang membentuk angkanya.
        return { ...count(num(d.jumlah), "hal", [hasil && `${hasil} perlu diperiksa`, temuan && `${temuan} temuan`].filter(Boolean).join(", ") || "Menunggu Anda", num(d.mendesak) ? "neg" : "warn"),
            href: `/pemeriksaan?bagian=${hasil && !num(d.mendesak) ? "perlu" : "temuan"}` };
    } },
    janji: { title: "Janji dengan principal", subtitle: "Lewat batas waktu atau jatuh dalam 7 hari", href: "/profil-principal?bagian=kesepakatan", source: "janji", icon: "clock", pick: (data) => count(num(obj(data).jumlah), "janji", "Belum selesai", num(obj(data).mendesak) ? "neg" : "warn") },
    isiGudang: { title: "Isi gudang", subtitle: "Barang datang, rak, barang bermasalah, dan hitung stok", href: "/gudang", source: "isiGudang", icon: "clipboard", pick: (data) => count(num(obj(data).jumlah), "pekerjaan", "Menunggu Anda", "warn") },
    tutupHari: { title: "Penutupan hari", subtitle: "Hari ini dan 7 hari kerja terakhir", href: "/tutup-hari", source: "tutupHari", icon: "clock", pick: (data) => count(num(obj(data).jumlah), "bagian", "Menunggu Anda", "warn") },
    tindakanSales: { title: "Tugas dan pendampingan", subtitle: "Jatuh tempo atau menunggu tinjauan Anda", href: "/form-kontrol?tab=tindak-lanjut", source: "tindakanSales", icon: "clipboard", pick: (data) => count(num(obj(data).jumlah), "tindakan", "Dari Kinerja Sales", "warn") },
    dikembalikan: { title: "Dikembalikan ke SPV", subtitle: "Menunggu perbaikan supervisor", href: "/off-program-control?tab=sales", source: "opc", icon: "undo", pick: (data) =>
        count(opcBatches(data).filter((b) => b.status === "Returned by SM").length, "pengajuan", "Belum dikirim ulang", "info", opcCapped(data)) },
    reviewKlaim: { title: "Review klaim OFF", subtitle: "Disetujui SM, belum direview Claim", href: "/off-program-control?tab=claim", source: "opc", icon: "file", pick: (data) =>
        count(opcBatches(data).filter(claimActionable).length, "pengajuan", "Periksa kelengkapan berkas", "info", opcCapped(data)) },
    pembayaranOff: { title: "Pembayaran OFF", subtitle: "Disetujui OM, belum lunas", href: "/off-program-control?tab=finance", source: "opc", icon: "wallet", pick: (data) =>
        count(opcBatches(data).filter(financeActionable).length, "pengajuan", "Termasuk bayar sebagian dan perlu koreksi", "info", opcCapped(data)) },
    outstanding: { title: "Klaim outstanding", subtitle: "Belum dibayar principal", href: "/claim-workflow", source: "claimOutstanding", icon: "clock", pick: (data) => {
        const summary = obj(obj(data).summary);
        return count(num(summary.submissionCount), "klaim", rupiahRingkas(num(summary.totalOutstanding)), "info");
    } },
    siapTutup: { title: "Siap ditutup", subtitle: "Sudah dibayar principal", href: "/claim-workflow", source: "claimPaid", icon: "check", pick: (data) =>
        count(rows(obj(data).workflows).length, "klaim", "Tutup klaim yang lunas", "info", obj(obj(data).pagination).hasMore === true) },
    pelunasanTidakPasti: { title: "Pelunasan tidak pasti", subtitle: "Menunggu Finance", href: "/pelunasan", source: "pelunasan", icon: "alert", pick: (data) => {
        const d = obj(data);
        const u = obj(d.uncertain);
        const macet = num(d.processingStale);
        // sendingStale = SENDING ≥ 2 mnt (ambang Selesaikan); staleMinutes hanya untuk kunci PROCESSING (kontrak §6).
        const footer = [num(u.unknown) && `${num(u.unknown)} tidak pasti`, num(u.sendingStale) && `${num(u.sendingStale)} kiriman macet`,
            macet && `${macet} proses terhenti lebih dari ${num(d.staleMinutes) || 15} menit (belum terkirim)`].filter(Boolean).join(" · ") || "Jangan unggah ulang; Finance menyelesaikan";
        return count(num(u.total) + macet, "baris", footer, "warn");
    } },
    pelunasanGagal: { title: "Gagal, boleh diulang", subtitle: "Tidak terkirim ke Accurate", href: "/pelunasan", source: "pelunasan", icon: "undo", pick: (data) =>
        count(num(obj(data).retryable), "baris", "Perbaiki lalu unggah ulang di Pelunasan", "neg") },
    // K3 (owner 17 Okt): tiga tile profil Kasir. Angka = angka layar /kasir (lib/kasir/ringkasan memakai rumus KPI layar yang sama).
    kasirSelisih: { title: "Selisih belum dijelaskan", subtitle: "Hari ini: orang dan uang tak teralokasi", href: "/kasir", source: "kasir", icon: "alert", pick: (data) => {
        const d = obj(data);
        const s = obj(d.selisih);
        return typeof s.jumlah !== "number" ? belumTerbaca(d)
            : count(s.jumlah, "hal", `${num(s.orang)} selisih orang · ${num(s.takTeralokasi)} uang tak teralokasi`, "neg");
    } },
    kasirBelumSetor: { title: "Salesman belum menyetor", subtitle: "Punya pelunasan hari ini, belum ada setoran", href: "/kasir", source: "kasir", icon: "wallet", pick: (data) => {
        const d = obj(data);
        const b = obj(d.belumSetor);
        return typeof b.jumlah !== "number" ? belumTerbaca(d)
            : count(b.jumlah, "orang", num(b.belumDijelaskan) ? `${num(b.belumDijelaskan)} belum dijelaskan` : "Semuanya sudah dijelaskan", "warn");
    } },
    kasirBelumTutup: { title: "Hari belum ditutup", subtitle: "Hari ini dan 7 hari kerja terakhir", href: "/kasir", source: "kasir", icon: "clock", pick: (data) => {
        const d = obj(data);
        const hari = obj(d.hariBelumDitutup);
        const tanggal = (Array.isArray(hari.tanggal) ? hari.tanggal : []).filter((t): t is string => typeof t === "string");
        const hariIni = tanggal.includes(str(d.tanggal));
        // Hanya hari ini yang terbuka itu normal (belum waktunya tutup): info. Ada hari lampau belum ditutup: warn.
        if (num(hari.jumlah) === 1 && hariIni) return { value: 1, unit: "hari", tone: "info", footer: "Hanya hari ini" };
        // Hari lampau terkunci otomatis 20.00 dan Kasir tidak bisa menutupnya sendiri: OM/Admin (kasir.buka) yang membuka kembali.
        const lampau = tanggal.some((t) => t !== str(d.tanggal));
        return count(num(hari.jumlah), "hari", `${hariIni ? "Termasuk hari ini · terlama" : "Terlama"} ${tanggal[0] ? tanggalPendek(tanggal[0]) : "-"}${lampau ? " · perlu dibuka OM/Admin" : ""}`, "warn");
    } },
    userTanpaGrup: { title: "User tanpa grup", subtitle: "Masih memakai hak akses lama", href: "/admin/users", source: "users", icon: "users", pick: (data) =>
        count(rows(obj(data).users).filter((u) => !u.groupId && !u.banned).length, "user", "Tetapkan grup akses", "info") },
} satisfies Record<string, TileSpec>;
export type TileId = keyof typeof TILES;

// ponytail: tile yang butuh logic baru di tracker AM tidak tampil sampai logic-nya di main: Posting/antrean tidak pasti
// (AM-014/015/047), Webhook & Kotak Tugas (BL-34), Capaian/Insentif (cakupan BL-26), rute & kunjungan salesman (BL-28),
// Transfer menunggu (FastAPI hanya per tanggal), Outlet tanpa area (kueri hitung baru), Sync Accurate (belum ada endpoint).
export const PROFILE_TILES: Record<string, TileId[]> = {
    admin: ["otomatis", "kasus", "temuan", "tutupHari", "retur", "perbaikan", "userTanpaGrup"],
    finance: ["setuju", "kas", "gaji", "umum", "pemasok", "tutupBuku", "temuan", "pembayaranOff", "promoAccounting", "kasus", "tutupHari"],
    salesman: [],
    sm: ["setuju", "persetujuanOff", "promoSm", "dikembalikan", "tindakanSales", "kasus", "janji", "saya"],
    hrd: ["hrd", "setuju", "gaji", "rekrutmen", "kinerja", "latih", "saya", "temuan", "kasus"],
    claim: ["reviewKlaim", "outstanding", "siapTutup", "dana", "kasus"],
    fakturist: ["antrean", "batchTinjau", "selisih", "kasus", "retur"],
    gudang: ["wave", "exception", "kanvas", "pengiriman", "retur", "isiGudang", "temuan"],
    pembelian: ["pembelian", "setuju", "isiGudang", "retur", "kasus", "janji", "temuan"],
    driver: ["jalan"],
    incaso: ["pelunasanTidakPasti", "pelunasanGagal", "kasus", "temuan", "tutupHari", "pengiriman"],
    // S7-3: profil dari grup utama; kosong (bukan gabungan) supaya tidak memuat tugas peran lain. Tile Kasir (K3) HANYA di profil kasir:
    // OM/Admin/Finance memegang kasir.view tetapi tidak mendapat tile ini (owner 17 Okt) — tanpa profil pun tidak masuk UNION_ORDER.
    spv: ["tindakanSales", "kasus", "saya"],
    umum: ["umum", "setuju", "dokumen", "pemasok", "saya", "temuan", "kasus"],
    om: ["setuju", "manajemen", "gaji", "umum", "pemasok", "dokumen", "rekrutmen", "tutupBuku", "temuan", "kasus", "dana", "tutupHari", "pengiriman", "perbaikan", "otomatis", "saya"],
    kasir: ["kasirSelisih", "kasirBelumSetor", "kasirBelumTutup", "pengiriman"],
};

/** Tile tanpa angka per peran (pintasan / aplikasi luar). Tanpa `href` = informasi saja (bukan tautan). */
export type LinkTile = { title: string; subtitle: string; href?: string; icon: string; footer: string };
export const PROFILE_LINKS: Record<string, LinkTile[]> = {
    incaso: [
        { title: "Unggah pelunasan", subtitle: "Langkah 1 di Pelunasan", href: "/pelunasan", icon: "upload", footer: "Format Pelunasan Internal ke Accurate" },
        { title: "Cek incaso", subtitle: "Aplikasi desktop", icon: "monitor", footer: "Buka AR Incaso Checker di komputer Anda; hasilnya berkas Excel" },
    ],
};
export const linksFor = (profileId: string | undefined, permKeys: ReadonlySet<string>) =>
    (profileId ? PROFILE_LINKS[profileId] ?? [] : []).filter((l) => !l.href || canAccessPathWithKeys(l.href, permKeys));
const UNION_ORDER: TileId[] = ["jalan", "kasus", "antrean", "batchTinjau", "selisih", "wave", "exception", "kanvas", "persetujuanOff", "promoSm", "promoAccounting", "reviewKlaim", "pembayaranOff", "outstanding", "siapTutup", "dikembalikan", "pengiriman", "retur", "isiGudang", "pembelian", "manajemen", "tutupBuku", "temuan", "kas", "dana", "janji", "tutupHari", "hrd", "gaji", "rekrutmen", "kinerja", "latih", "umum", "pemasok", "dokumen", "otomatis", "perbaikan", "userTanpaGrup"];

/** Tile peran yang sumber DAN halaman tujuannya boleh dibuka; tanpa profil = gabungan tugas dari izin (maks 6). */
export function tilesFor(profileId: string | undefined, permKeys: ReadonlySet<string>): TileId[] {
    const allowed = (id: TileId) => bolehSumber(TILES[id].source, permKeys) && canAccessPathWithKeys(TILES[id].href.split("?")[0], permKeys);
    if (profileId && PROFILE_TILES[profileId]) return PROFILE_TILES[profileId].filter(allowed);
    return UNION_ORDER.filter(allowed).slice(0, 6);
}

export type CardRow = { title: string; meta: string; badge?: [Tone, string] };
/** Muatan satu sumber di halaman (Beranda.tsx). */
export type SourceLoad = { status: "memuat" | "siap" | "galat"; data?: unknown };
/**
 * `extra` = sumber kedua (pelengkap, mis. sesi Accurate); gagal/memuat tidak menyembunyikan kartu — `notes`/`rows` menerima muatannya
 * dan menulis keadaannya. `notes` = kalimat ringkas di atas daftar.
 */
export type CardSpec = {
    title: string; subtitle: string; href: string; more: string; source: SourceKey; kind: "list" | "kv";
    rows: (data: unknown, extra?: SourceLoad) => CardRow[]; extra?: SourceKey; notes?: (data: unknown, extra?: SourceLoad) => string[];
};

/** Sesi Accurate (GET /api/auth/accurate-session) dari muatan sumber; undefined = belum/gagal terbaca. */
const sesiDari = (l?: SourceLoad) => (l?.status === "siap" ? { databaseId: obj(l.data).databaseId == null ? null : String(obj(l.data).databaseId), alias: str(obj(l.data).databaseAlias) } : undefined);
const labelDb = (id: unknown, sesi: ReturnType<typeof sesiDari>) => id == null ? "tidak tercatat"
    : sesi?.databaseId === String(id) ? `${sesi.alias || `id ${String(id)}`} (aktif)` : `database id ${String(id)}`;
const witaJam = (iso: unknown) => {
    const d = new Date(str(iso));
    return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Makassar", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
};

/** BL-41: database aktif + angka per database (perDatabase), lalu baris terbaru (?rows=1). */
const pelunasanNotes = (data: unknown, extra?: SourceLoad): string[] => {
    const sesi = sesiDari(extra);
    const aktif = extra?.status === "memuat" ? "Database aktif sedang dibaca."
        : !sesi ? "Database aktif tidak terbaca (sesi Accurate gagal dimuat)."
            : sesi.databaseId ? `Database aktif Anda: ${sesi.alias || "tanpa nama"} (id ${sesi.databaseId}).` : "Anda belum membuka database Accurate.";
    const perDb = rows(obj(data).perDatabase).map((d) => {
        const angka = [num(obj(d.uncertain).total) && `${num(obj(d.uncertain).total)} tidak pasti`, num(d.retryable) && `${num(d.retryable)} gagal`,
            num(d.processingStale) && `${num(d.processingStale)} proses terhenti`].filter(Boolean).join(" · ");
        return `${labelDb(d.databaseId, sesi)}: ${angka}`;
    });
    return [aktif, ...perDb];
};
const pelunasanRows = (data: unknown, extra?: SourceLoad): CardRow[] => {
    const sesi = sesiDari(extra);
    const daftar = rows(obj(data).rows);
    return [
        ...daftar.slice(0, 5).map((r): CardRow => ({
            title: `${str(r.invoiceNo) || "Tanpa faktur"} · ${str(r.customerNo) || "-"}`,
            meta: [rupiahRingkas(num(r.amount)), str(r.transDate), labelDb(r.databaseId, sesi), witaJam(r.updatedAt) && `${witaJam(r.updatedAt)} WITA`].filter(Boolean).join(" · "),
            badge: r.category === "retryable" ? ["neg", "Gagal · boleh diulang"] : ["warn", r.category === "processingStale" ? "Tidak pasti · proses terhenti" : "Tidak pasti"],
        })),
        ...(daftar.length > 5 ? [{ title: `${daftar.length - 5}${obj(data).rowsTruncated === true ? "+" : ""} baris lain`, meta: "Buka Pelunasan untuk daftar lengkap" }] : []),
    ];
};

const opcRows = (predicate: (b: Row) => boolean, label: string, tone: Tone) => (data: unknown): CardRow[] =>
    opcBatches(data).filter(predicate).slice(0, 3).map((b) => ({
        title: str(b.noPengajuan) || "Tanpa nomor",
        meta: [str(b.principleName) || str(b.principleCode), str(b.supervisorName) && `SPV ${str(b.supervisorName)}`].filter(Boolean).join(" · "),
        badge: [tone, label],
    }));

/** Satu kartu Pantauan per peran, dari sumber yang sama dengan tile-nya (tanpa permintaan tambahan). */
export const CARDS: Record<string, CardSpec> = {
    fakturist: { title: "Status antrean", subtitle: "Semua baris, per status", href: "/antrean-faktur", more: "Buka Antrean Faktur", source: "outbox", kind: "kv", rows: (data) => {
        const summary = obj(obj(data).summary);
        return [["Antre", "queued"], ["Mengirim", "sending"], ["Tidak pasti", "unknown"], ["Ditolak Accurate", "rejected"]]
            .map(([title, state]) => ({ title, meta: String(num(summary[state])) }));
    } },
    gudang: { title: "Wave hari ini", subtitle: "Urut jadwal", href: "/rekapan-nota", more: "Buka Rekapan Nota", source: "wave", kind: "list", rows: (data) =>
        rows(obj(data).wave).map((w) => ({
            title: str(w.nama) || `Wave #${num(w.id)}`,
            meta: `${num(w.jumlah_nota)} nota${num(w.exception_open) ? ` · ${num(w.exception_open)} masalah` : ""}`,
            badge: [num(w.exception_open) ? "warn" : "neu", str(w.status) || "-"],
        })) },
    sm: { title: "Persetujuan menunggu Anda", subtitle: "OFF Program Control", href: "/off-program-control?tab=sales", more: "Buka tab Sales Manager", source: "opc", kind: "list", rows: opcRows(smActionable, "Menunggu", "warn") },
    claim: { title: "Review klaim menunggu", subtitle: "OFF Program Control", href: "/off-program-control?tab=claim", more: "Buka tab Claim", source: "opc", kind: "list", rows: opcRows(claimActionable, "Review", "info") },
    finance: { title: "Pembayaran OFF menunggu", subtitle: "OFF Program Control", href: "/off-program-control?tab=finance", more: "Buka tab Finance", source: "opc", kind: "list", rows: opcRows(financeActionable, "Belum lunas", "info") },
    incaso: { title: "Pelunasan perlu tindakan", subtitle: "Tidak pasti dan gagal, terbaru dulu", href: "/pelunasan", more: "Buka Pelunasan", source: "pelunasan", extra: "sesiAccurate",
        kind: "list", notes: pelunasanNotes, rows: pelunasanRows },
};

export function cardFor(profileId: string | undefined, permKeys: ReadonlySet<string>): CardSpec | undefined {
    const card = profileId ? CARDS[profileId] : undefined;
    return card && bolehSumber(card.source, permKeys) ? card : undefined;
}

/** Tanggal hari ini di WITA (YYYY-MM-DD), bukan UTC: 00.00–07.59 WITA masih "kemarin" di UTC. */
export function witaToday(now = new Date()) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(now);
}
