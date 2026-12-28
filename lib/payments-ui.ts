/*
 * Tujuan: Helper murni layar Pembayaran & SPPD (Fiori S6a, it08): status rekaman untuk tile/badge, isian yang kurang sebelum
 *   diajukan (cermin validasi /payments/cart/create), izin aksi → alasan nonaktif, angka ketat, tanggal WITA, saringan rentang
 *   tanggal, dan pratinjau nomor SPPD. Tidak ada logic bisnis baru — server tetap penentu (kunci `locked_reason`, validasi, nomor).
 * Caller: app/(dashboard)/payments/**, payments-ui.test.ts.
 * Dependensi: lib/angka-lokal (parseLocaleNumber = cermin parse_number_strict), lib/dateFilter (parseAnyDate), lib/tampil (KOSONG).
 * Main Functions: statusRekaman, STATUS_REKAMAN, alasanHubungkanCbd, cbdBerjalan, kurangLengkap, bisaDiajukan, angka, ISIAN, nilaiAwal, galatIsian, izinPembayaran,
 *   tanggalTampil, keYmd, dalamRentang, hariIniWita, besokWita, namaAkun, pratinjauNomor, galatTemplat, statusFinance, transferPerVa.
 * Side Effects: Tidak ada.
 */
import type { Tone } from "@/components/fiori/core";
import { parseAnyDate } from "@/lib/dateFilter";
import { parseLocaleNumber } from "@/lib/angka-lokal";
import { KOSONG } from "@/lib/tampil";

/** Baris GET /payments/data (payments.json bagian lpb). Angka uang datang sebagai teks rupiah ("12.500.000") atau angka. */
export type Rekaman = {
    record_id: string;
    tipe_pengajuan?: string; no_lpb?: string; principle?: string;
    invoice_no?: string; invoice?: string; tgl_invoice?: string; jt_invoice?: string;
    jenis_dokumen?: string; nomor_dokumen?: string;
    nilai_invoice?: string | number; nilai_win?: string | number; nilai_win_display?: string; gap_nilai?: string | number;
    tgl_setor?: string; tgl_win?: string; tgl_jtempo_win?: string; jt_win?: string; tgl_terima_barang?: string;
    actual_date?: string; tgl_pembayaran?: string;
    status_pembayaran?: string; submission_id?: string; sppd_no?: string; target_payment_date?: string;
    accurate_post_status?: string; accurate_purchase_payment_number?: string;
    /** "" = boleh diubah/dihapus; selain itu alasan kunci dari server (BL-05/BL-49). UI tidak menebak dari status. */
    locked_reason?: string;
    updated_at?: string; created_by?: string;
    /** No. VA tujuan (jenis VA, diisi di keranjang saat diajukan). */
    nomor_va?: string;
    /** Status Faktur Pembelian (LPB) di Accurate dari sinkron/pemeriksaan terakhir (owner 10 Des 2026): lunas = tidak bisa diajukan. */
    accurate_status?: "lunas" | "belum_lunas" | "draf" | "tidak_ada" | "";
    accurate_lunas_tanggal?: string; accurate_status_at?: string; accurate_post_source?: string;
    /** Owner 16 Des 2026: "CBD TGL …" = ditandai barang bayar di muka di keterangan Accurate; cbd_* = sudah dihubungkan ke CBD itu. */
    accurate_cbd?: string; cbd_submission_id?: string; cbd_draft_id?: string;
    /** "accurate" = dibuat sinkron dari Faktur Pembelian Accurate (tahap 2); menunggu admin mengonfirmasi disetor. */
    sumber?: string; dilengkapi_at?: string;
};

/** Ringkasan sinkron status Accurate terakhir (GET /payments/data `status_accurate`). */
export type SinkronAccurate = { at?: string; by?: string; faktur?: number; lunas?: number; belum_lunas?: number; ditutup?: number; tidak_ada?: number; dibuat?: number };

export type StatusRekaman = "setor" | "cbd_lepas" | "draf" | "siap" | "diajukan" | "ulang" | "transfer" | "cbd" | "lunas";

export const STATUS_REKAMAN: Record<StatusRekaman, { label: string; tone: Tone; catatan: string }> = {
    setor: { label: "Belum disetor", tone: "neu", catatan: "konfirmasi dokumen LPB" },
    cbd_lepas: { label: "CBD · belum dihubungkan", tone: "warn", catatan: "sudah dibayar di muka; cari CBD-nya" },
    draf: { label: "Draf · belum lengkap", tone: "neu", catatan: "isian invoice kurang" },
    siap: { label: "Siap diajukan", tone: "info", catatan: "bisa dipilih" },
    diajukan: { label: "Diajukan · belum transfer", tone: "warn", catatan: "menunggu Finance" },
    ulang: { label: "Ajukan ulang", tone: "warn", catatan: "dikembalikan Finance" },
    transfer: { label: "Sudah transfer", tone: "pos", catatan: "terkunci" },
    cbd: { label: "Terhubung ke CBD", tone: "pos", catatan: "dilunasi lewat CBD-nya" },
    lunas: { label: "Lunas di Accurate", tone: "pos", catatan: "tidak bisa diajukan" },
};

const t = (v: unknown) => String(v ?? "").trim();
export const tipeRekaman = (r: Rekaman) => {
    const x = t(r.tipe_pengajuan).toUpperCase();
    return x === "CBD" || x === "NON_LPB" ? x : "LPB";
};

/**
 * Status untuk tile dan badge. "Diajukan" = Belum Transfer + nomor pengajuan (sama dengan `_already_submitted` server). "Lunas di
 * Accurate" = belum dibayar lewat Pembayaran tetapi fakturnya sudah lunas di Accurate (server menguncinya; yang sudah diajukan ditutup
 * sinkron menjadi Sudah transfer).
 */
export function statusRekaman(r: Rekaman): StatusRekaman {
    const st = t(r.status_pembayaran).toLowerCase();
    if (st === "sudah transfer" || t(r.accurate_post_status) === "posted") return "transfer";
    if (t(r.accurate_status) === "lunas") return "lunas";
    if (st === "belum transfer" && t(r.submission_id)) return "diajukan";
    // Barang CBD sudah dibayar di muka: tidak diajukan lagi (server menolak), dilunasi lewat CBD yang dihubungkan.
    if (tipeRekaman(r) === "LPB" && t(r.cbd_submission_id)) return "cbd";
    if (tipeRekaman(r) === "LPB" && t(r.accurate_cbd)) return "cbd_lepas";
    if (st === "ajukan ulang") return "ulang";
    // Tahap 2: LPB (terutama yang dibuat dari Accurate) baru bisa diajukan setelah admin mengonfirmasi dokumennya disetor.
    if (tipeRekaman(r) === "LPB" && !t(r.tgl_setor)) return "setor";
    return kurangLengkap(r).length ? "draf" : "siap";
}

/**
 * Angka ketat (AM-044): number apa adanya; teks lewat parseLocaleNumber (cermin parse_number_strict Python).
 * NaN = bukan angka — pemanggil WAJIB menolak, bukan menjadikannya 0. Kosong = 0.
 */
export function angka(v: unknown): number {
    if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
    return parseLocaleNumber(t(v));
}

/** Angka dari JAWABAN server (bukan isian): null/kosong/bukan angka = undefined (tidak terbaca), bukan 0 seperti `Number(null)`. */
export function angkaJawaban(v: unknown): number | undefined {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    return Number.isFinite(n) ? n : undefined;
}

/**
 * Isian yang masih kosong sebelum rekaman bisa diajukan — cermin urutan validasi POST /payments/cart/create
 * (python_backend/routers/payments.py). Server tetap memeriksa ulang (termasuk indikasi LPB ganda yang tidak bisa dicek di layar).
 */
export function kurangLengkap(r: Rekaman): string[] {
    const tipe = tipeRekaman(r);
    const kurang: string[] = [];
    if (!t(r.principle)) kurang.push("Principal");
    if (tipe === "LPB") {
        if (!t(r.no_lpb)) kurang.push("No. LPB");
        if (!t(r.tgl_setor)) kurang.push("Tanggal setor");
        if (!t(r.tgl_invoice)) kurang.push("Tanggal invoice");
        if (!t(r.jt_invoice)) kurang.push("Jatuh tempo invoice");
        if (!t(r.invoice_no)) kurang.push("No. invoice");
    }
    if (tipe === "CBD" && !t(r.invoice_no) && !t(r.no_lpb)) kurang.push("No. invoice");
    if (tipe === "NON_LPB") {
        if (!t(r.jenis_dokumen)) kurang.push("Jenis dokumen");
        if (!t(r.nomor_dokumen)) kurang.push("Nomor dokumen");
    }
    const nilai = angka(r.nilai_invoice);
    if (!(nilai > 0)) kurang.push("Nilai invoice");
    return kurang;
}

/** Boleh dicentang untuk keranjang: Siap (atau dikembalikan Finance dan sudah lengkap) dan tidak dikunci server. */
export function bisaDiajukan(r: Rekaman): boolean {
    const st = statusRekaman(r);
    return (st === "siap" || st === "ulang") && !t(r.locked_reason) && kurangLengkap(r).length === 0;
}

/** Status satu rekaman di jalur Finance (detail pengajuan). Posting menang atas status transfer. */
export function statusFinance(statusPembayaran: string, posting: string): { label: string; tone: Tone } {
    if (posting === "posted") return { label: "Terposting", tone: "pos" };
    if (posting === "unknown") return { label: "Posting tidak pasti", tone: "warn" };
    if (posting === "failed") return { label: "Posting gagal", tone: "neg" };
    const st = t(statusPembayaran).toLowerCase();
    if (st === "sudah transfer") return { label: "Sudah transfer", tone: "pos" };
    if (st === "ajukan ulang") return { label: "Dikembalikan Finance", tone: "warn" };
    if (st === "belum transfer") return { label: "Belum transfer", tone: "info" };
    return { label: "Belum diajukan", tone: "neu" };
}

// ── Isian yang boleh diubah dari layar Rekaman ──
export type Isian = "tgl_setor" | "tgl_terima_barang" | "principle" | "invoice_no" | "tgl_invoice" | "jt_invoice" | "jenis_dokumen" | "nomor_dokumen" | "nilai_invoice" | "actual_date" | "tgl_pembayaran";
/** Isian yang boleh diubah di jalur Pembayaran (sama dengan grid lama; No. LPB dan tipe tidak pernah bisa diubah dari layar). */
export const ISIAN: Array<{ key: Isian; label: string; jenis: "teks" | "tanggal" | "angka" }> = [
    // Tahap 2: kosong = belum disetor (LPB tidak bisa diajukan). Hanya LPB.
    { key: "tgl_setor", label: "Tanggal setor", jenis: "tanggal" },
    // Owner 14 Des 2026: tampil sebagai kolom di Rekaman; LPB dari Accurate tidak membawanya (Accurate tidak menyimpan tanggal terima).
    { key: "tgl_terima_barang", label: "Tanggal terima barang", jenis: "tanggal" },
    { key: "principle", label: "Principal", jenis: "teks" },
    { key: "invoice_no", label: "No. invoice", jenis: "teks" },
    { key: "tgl_invoice", label: "Tanggal invoice", jenis: "tanggal" },
    { key: "jt_invoice", label: "Jatuh tempo invoice", jenis: "tanggal" },
    { key: "nilai_invoice", label: "Nilai invoice", jenis: "angka" },
    { key: "jenis_dokumen", label: "Jenis dokumen", jenis: "teks" },
    { key: "nomor_dokumen", label: "Nomor dokumen", jenis: "teks" },
    { key: "actual_date", label: "Actual date", jenis: "tanggal" },
    // Label tampilan saja (owner 13 Okt: "pusat" → "pabrik"); kunci data & kolom Excel "Tgl Pembayaran" tetap.
    { key: "tgl_pembayaran", label: "Tanggal bayar pabrik", jenis: "tanggal" },
];
export type Draf = Record<string, Partial<Record<Isian, string>>>;

/** Nilai isian seperti tersimpan, dalam bentuk form (tanggal YYYY-MM-DD). */
export function nilaiAwal(r: Rekaman, k: Isian): string {
    const jenis = ISIAN.find((i) => i.key === k)?.jenis;
    const v = k === "invoice_no" ? r.invoice_no ?? r.invoice : r[k];
    return jenis === "tanggal" ? keYmd(v) : String(v ?? "");
}

/** Galat isian di layar (angka ketat: NaN = blok, minus ditolak). */
export function galatIsian(k: Isian, v: string): string | undefined {
    if (k !== "nilai_invoice") return undefined;
    const n = angka(v);
    if (Number.isNaN(n)) return `“${v}” bukan angka rupiah. Contoh: 12.500.000`;
    if (n < 0) return "Nilai invoice tidak boleh minus.";
    return undefined;
}

// ── Izin (BL-31): tombol tulis mengikuti izin endpoint-nya; tanpa izin = nonaktif dengan alasan terlihat ──
export type AksiPembayaran =
    | "lihat" | "ubah" | "hapus" | "unggah" | "manual" | "keranjang"
    | "lihatSppd" | "setelan" | "restore" | "excelSppd" | "gantiNama" | "unduhSppd" | "buatUlangSppd" | "ekspor" | "segarkanAccurate";

/** Kunci izin per aksi = yang ditegakkan FastAPI (routers/payments.py, routers/sppd.py, main.py); daftar = SEMUA wajib (S7-1c: lama ∧ baru). */
const KUNCI: Record<AksiPembayaran, [string | string[], string]> = {
    lihat: ["payments.view", "melihat rekaman pembayaran"],
    ubah: ["payments.update", "mengubah isian rekaman pembayaran"],
    hapus: ["payments.delete", "menghapus rekaman pembayaran"],
    unggah: [["payments.edit", "payments.upload"], "mengunggah LPB"],
    manual: [["payments.edit", "payments.create"], "menambah pengajuan manual"],
    keranjang: [["payments.edit", "payments.create", "payments.submit"], "membuat dan mengajukan keranjang"],
    lihatSppd: ["sppd.view", "melihat Format SPPD dan data rekening"],
    setelan: ["sppd.edit_settings", "mengubah setelan dan nomor SPPD"],
    restore: ["sppd.edit_settings", "memulihkan cadangan (ikut menaikkan nomor SPPD)"],
    excelSppd: ["sppd.upload_excel", "mengunggah Excel data SPPD"],
    gantiNama: ["payments.edit", "mengganti nama principal di rekaman"],
    unduhSppd: ["sppd.download", "mengunduh dokumen SPPD"],
    buatUlangSppd: [["payments.edit", "sppd.download"], "membuat ulang Word SPPD"],
    ekspor: [["payments.view", "payments.export"], "mengunduh cadangan pembayaran"],
    segarkanAccurate: ["payments.edit", "memuat ulang status lunas dari Accurate"],
};

/** Alasan nonaktif per aksi (undefined = boleh). Kalimat tugas, tanpa nama kunci mentah. */
export function izinPembayaran(permKeys: Iterable<string>): Record<AksiPembayaran, string | undefined> {
    const punya = new Set(permKeys);
    const out = {} as Record<AksiPembayaran, string | undefined>;
    for (const [aksi, [kunci, kalimat]] of Object.entries(KUNCI) as [AksiPembayaran, [string | string[], string]][]) {
        out[aksi] = [kunci].flat().every((k) => punya.has(k)) ? undefined : `Akun Anda belum punya izin ${kalimat}. Minta admin menambahkannya ke grup Anda.`;
    }
    return out;
}

/** Owner 16 Des 2026: Finance DAN admin pengelola SPPD boleh menghubungkan CBD ke LPB (server: finance.update ATAU payments.update). */
export function alasanHubungkanCbd(permKeys: Iterable<string>): string | undefined {
    const punya = new Set(permKeys);
    return punya.has("finance.update") || punya.has("payments.update") ? undefined
        : "Akun Anda belum punya izin menghubungkan CBD ke LPB. Minta admin menambahkan izin ubah Finance atau ubah Pembayaran ke grup Anda.";
}

/** CBD di Finance yang masih bisa dihubungkan: sudah diajukan (belum / sudah ditransfer), belum terposting, tidak dikembalikan. */
export const cbdBerjalan = (r: Rekaman): boolean => tipeRekaman(r) === "CBD" && Boolean(t(r.submission_id))
    && t(r.status_pembayaran).toLowerCase() !== "ajukan ulang" && t(r.accurate_post_status) !== "posted";

// ── Tanggal (WITA) ──
/** dd/mm/yyyy dari tanggal tersimpan (YYYY-MM-DD, dd/mm/yyyy, dll.); teks lain apa adanya; kosong = KOSONG. */
export function tanggalTampil(v: unknown): string {
    const p = parseAnyDate(v);
    return p ? `${p.d}/${p.m}/${p.y}` : t(v) || KOSONG;
}

/** Nilai <input type="date"> (YYYY-MM-DD) dari tanggal tersimpan; "" bila tidak terbaca. */
export function keYmd(v: unknown): string {
    const p = parseAnyDate(v);
    return p ? `${p.y}-${p.m}-${p.d}` : "";
}

/**
 * Saringan rentang tanggal (Actual date / Tanggal bayar pabrik): `dari`/`sampai` = YYYY-MM-DD dari <input type="date">, kosong = terbuka.
 * Tidak aktif = semua lolos. Aktif = tanggal tersimpan harus terbaca DAN dari ≤ tgl ≤ sampai (inklusif); baris tanpa tanggal, teks
 * bukan tanggal, atau tanggal mustahil tidak lolos. Dibandingkan sebagai tanggal kalender YYYY-MM-DD (bukan teks mentah "15/10/2026");
 * tanggal tanpa jam, jadi tidak ada geser zona waktu (WITA tidak berperan).
 * Format KETAT (bukan keYmd/parseAnyDate, yang jatuh ke `new Date`: "0" → 2000, "12" → 2001, "10/15/26" → 15 Okt): hanya
 * YYYY-MM-DD (boleh diikuti jam) dan DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY. keYmd/tanggalTampil tidak diubah (dipakai layar lain).
 */
export function dalamRentang(v: unknown, { dari, sampai }: { dari: string; sampai: string }): boolean {
    if (!dari && !sampai) return true;
    const x = String(v ?? "").trim();
    const a = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]|$)/.exec(x);
    const b = a ? null : /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/.exec(x);
    const [y, m, d] = a ? [a[1], a[2], a[3]] : b ? [b[4], b[3], b[1]] : ["", "", ""];
    const ymd = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    const t = Date.parse(`${ymd}T00:00:00Z`); // tak dikenal / bulan 13 / hari 45 = NaN; 30 Feb bergulir ke Maret → ditolak bolak-balik
    const nyata = Boolean(y) && Number.isFinite(t) && new Date(t).toISOString().startsWith(ymd);
    return nyata && (!dari || ymd >= dari) && (!sampai || ymd <= sampai);
}

export const hariIniWita = (now: Date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(now);
/** "Besok" menurut WITA (bawaan tanggal bayar Finance di cart/create), dihitung di klien dan dikirim eksplisit. */
export const besokWita = (now: Date = new Date()) => hariIniWita(new Date(now.getTime() + 864e5));

/** "betterauth|staff|a@x" → "a@x" (identitas sesi FastAPI). */
export const namaAkun = (id: unknown) => t(id).split("|").filter(Boolean).pop() ?? "";

// ── Nomor SPPD ──
const ROMAWI = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
const PLACEHOLDER = /\{(seq(?::0\d+d)?|seq3|roman_month|month|year|yy)\}/g;

/** Templat ditolak bila tanpa nomor urut (semua surat bernomor sama) atau berisi kurung kurawal yang tidak dikenal server. */
export function galatTemplat(template: string): string | undefined {
    const x = t(template);
    if (!x) return "Format nomor wajib diisi.";
    if (!/\{seq(?::0\d+d)?\}|\{seq3\}/.test(x)) return "Format nomor wajib memuat nomor urut, mis. {seq:03d}.";
    if (/[{}]/.test(x.replace(PLACEHOLDER, ""))) return "Format nomor berisi isian yang tidak dikenal. Pakai {seq:03d}, {roman_month}, {year}, {month}, {yy}.";
    return undefined;
}

/** Uang yang ditransfer per No. VA: invoice ber-VA sama = satu transfer. Potongan (`total` − `bayar`) dibagi menurut nilai invoice,
 *  sama dengan cart/submit (python_backend/routers/payments.py). `bayar` NaN = potongannya belum sah, jumlahnya ikut NaN. */
export function transferPerVa(invoice: ReadonlyArray<{ va: string; nilai: number }>, total: number, bayar: number) {
    const bagian = total > 0 ? bayar / total : 0;
    const per = new Map<string, { va: string; invoice: number; jumlah: number }>();
    for (const { va, nilai } of invoice) {
        if (!va) continue;
        const x = per.get(va) ?? { va, invoice: 0, jumlah: 0 };
        per.set(va, { va, invoice: x.invoice + 1, jumlah: x.jumlah + nilai * bagian });
    }
    return [...per.values()].map((x) => ({ ...x, jumlah: Math.round(x.jumlah * 100) / 100 }));
}

/** Cermin format_sppd_number_with_template (python_backend/shared.py) untuk pratinjau; tanggal = YYYY-MM-DD WITA. */
export function pratinjauNomor(template: string, seq: number, ymd: string): string {
    const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(ymd);
    if (!m || galatTemplat(template)) return "";
    const bulan = Number(m[2]);
    return t(template).replace(PLACEHOLDER, (_, kunci: string) => {
        if (kunci.startsWith("seq:")) return String(seq).padStart(Number(kunci.slice(4, -1)), "0");
        if (kunci === "seq") return String(seq);
        if (kunci === "seq3") return String(seq).padStart(3, "0");
        if (kunci === "roman_month") return ROMAWI[bulan - 1] ?? "";
        if (kunci === "month") return String(bulan);
        if (kunci === "year") return m[1];
        return m[1].slice(-2);
    });
}
