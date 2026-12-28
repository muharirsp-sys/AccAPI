/*
 * Tujuan: Aturan MURNI operasional manual dan pemulihan (owner 23 Des 2026; Q962, Q971, Q974, Q976, Q979, Q1096, Q1099, Q1142): tujuh jenis gangguan
 *   dengan cara kerja penggantinya, nomor formulir, status dokumen manual, syarat menutup gangguan, dan formulir yang cocok per halaman.
 * Caller: ./db.ts, ./formulir-pdf.ts, app/api/pemulihan/route.ts, app/(dashboard)/pemulihan/Pemulihan.tsx, lib/supervisor-review/kontrol.ts, db/schema.ts (tipe).
 * Dependensi: ./formulir. Main Functions: JENIS_GANGGUAN, STATUS_DOKUMEN, bolehKe, nomorFormulir, formulirUntuk, galatTutup, gangguanOrder, tanggalWita. Uji: ./aturan.test.ts.
 * Side Effects: tidak ada.
 */
import { FORMULIR } from "./formulir";

/** Tujuh jenis gangguan (Q1096). `cara` = pekerjaan pengganti selama gangguan. */
export const JENIS_GANGGUAN = {
    ai: { label: "DeepSeek mati", cara: "Pakai aturan bawaan aplikasi, hasilnya diperiksa petugas." },
    internet_sales: { label: "Internet Sales terputus", cara: "Isi kunjungan seperti biasa; ponsel menyimpannya. Bila ponsel mati, pakai F01, F02, dan F17." },
    accapi: { label: "AccAPI mati", cara: "Petugas berwenang memakai Accurate langsung. Pekerjaan lain ditulis di formulir bernomor." },
    accurate: { label: "Accurate mati", cara: "AccAPI dipakai untuk mencatat dan menyiapkan. Jangan kirim ulang yang hasilnya belum pasti." },
    dms: { label: "DMS principal mati", cara: "Tulis order di F03. Cocokkan dengan DMS sebelum diinput ulang." },
    internet_kantor: { label: "Internet kantor mati", cara: "Pakai koneksi cadangan yang disetujui, atau formulir manual." },
    total: { label: "Gangguan total", cara: "Formulir cetak dan buku register. Barang keluar hanya dengan F11 yang disetujui Sales dan Finance." },
} as const;
export type JenisGangguan = keyof typeof JENIS_GANGGUAN;
export const labelGangguan = (j: string) => JENIS_GANGGUAN[j as JenisGangguan]?.label ?? j;
/** Langkah sesudah layanan pulih (Q979, Q1099). */
export const LANGKAH_PEMULIHAN = ["IT memastikan layanan stabil dan mengisi jam pulih.", "Kumpulkan semua formulir, termasuk yang batal, rusak, dan hilang.",
    "Catat tiap formulir dengan jam kejadian aslinya.", "Cari dulu di Accurate dan AccAPI sebelum menginput ulang.", "Petugas lain memeriksa dan menulis nomor hasilnya.", "Tutup gangguan sesudah semua formulir selesai."] as const;

type Nada = "neu" | "info" | "warn" | "pos" | "neg";
/** Mesin status dokumen manual (docs/MESIN_STATUS.md). `ke` = perpindahan yang sah; kosong = selesai. */
export const STATUS_DOKUMEN = {
    dicetak: { label: "Dicetak", nada: "neu", ke: ["dicatat", "batal", "rusak", "hilang"] },
    dicatat: { label: "Belum diperiksa", nada: "warn", ke: ["sudah_ada", "diproses", "tidak_pasti"] },
    tidak_pasti: { label: "Belum pasti", nada: "neg", ke: ["sudah_ada", "diproses", "tidak_pasti"] },
    sudah_ada: { label: "Sudah ada", nada: "pos", ke: [] },
    diproses: { label: "Diinput ulang", nada: "pos", ke: [] },
    batal: { label: "Batal", nada: "neu", ke: [] },
    rusak: { label: "Rusak", nada: "neu", ke: [] },
    hilang: { label: "Hilang", nada: "neg", ke: ["dicatat"] },
} as const satisfies Record<string, { label: string; nada: Nada; ke: readonly string[] }>;
export type StatusDokumen = keyof typeof STATUS_DOKUMEN;
export const bolehKe = (dari: StatusDokumen, ke: string): ke is StatusDokumen => (STATUS_DOKUMEN[dari].ke as readonly string[]).includes(ke);
/** Menahan penutupan gangguan. */
export const BELUM_SELESAI: readonly StatusDokumen[] = ["dicatat", "tidak_pasti"];
export const PUTUSAN = ["sudah_ada", "diproses", "tidak_pasti"] as const;
export const TANPA_ISI = ["batal", "rusak", "hilang"] as const;

export const FORMULIR_SAH: ReadonlySet<string> = new Set(FORMULIR.map((f) => f.kode));
export const JUMLAH_CETAK_MAKS = 50;
export const unitSah = (v: unknown): string | null => { const u = typeof v === "string" ? v.trim().toUpperCase() : ""; return /^[A-Z0-9]{2,12}$/.test(u) ? u : null; };
/** MAN-20261223-KINO-F03-00001; urut per tanggal, unit, dan formulir. */
export const awalanNomor = (tanggal: string, unit: string, formulir: string) => `MAN-${tanggal.replaceAll("-", "")}-${unit}-${formulir}-`;
export const nomorFormulir = (awalan: string, urut: number) => `${awalan}${String(urut).padStart(5, "0")}`;

/** Formulir pengganti per halaman (Q1142). Halaman tanpa padanan: hanya F20 (register gangguan). */
const PER_HALAMAN: [string, string[]][] = [
    ["/form-kontrol", ["F01", "F02", "F03", "F17", "F14"]], ["/supervisor-review", ["F01", "F02"]], ["/laporan-sales", ["F01", "F02"]],
    ["/sales", ["F03"]], ["/orders", ["F03", "F06", "F07", "F08"]], ["/principal-order", ["F03", "F06"]], ["/antrean-faktur", ["F09"]], ["/faktur", ["F09"]],
    ["/rekapan-nota", ["F10", "F11", "F12", "F13", "F15"]], ["/kasir", ["F17", "F18", "F19"]], ["/kasus-kasir", ["F19"]], ["/giro", ["F17", "F19"]], ["/tutup-hari", ["F18", "F19"]],
    ["/stok", ["F03"]], ["/gudang", ["F13", "F15"]], ["/kredit", ["F16", "F17"]], ["/pengiriman", ["F12", "F17"]], ["/retur", ["F14"]], ["/tagihan-kunjungan", ["F16", "F17"]], ["/pelunasan", ["F17", "F19"]], ["/reconciliation", ["F19"]], ["/principles", ["F04", "F05"]], ["/data-principal", ["F05"]],
    ["/principal-mapping", ["F05"]], ["/master-barang", ["F05"]], ["/summary", ["F08"]], ["/aturan-promo", ["F08"]], ["/rekap-promo", ["F08"]], ["/normalisasi-diskon", ["F08"]],
    ["/off-program-control", ["F08"]],
];
export const formulirUntuk = (path: string | null | undefined): string[] => PER_HALAMAN.find(([p]) => path === p || path?.startsWith(`${p}/`))?.[1] ?? [];
export const judulFormulir = (kode: string) => { const f = FORMULIR.find((x) => x.kode === kode); return f ? `${kode} ${f.judul}` : kode; };

/** Syarat menutup gangguan (Q979): sudah pulih, semua dokumennya selesai, kunjungan susulan pada masanya sudah diputus. null = boleh. */
export function galatTutup(i: { pulih: unknown; ditutupPada: unknown }, sisa: { dokumen: number; susulan: number }): string | null {
    if (i.ditutupPada) return "Gangguan ini sudah ditutup.";
    if (!i.pulih) return "Isi jam pulih dulu.";
    if (sisa.dokumen > 0) return `${sisa.dokumen} formulir belum selesai diperiksa.`;
    if (sisa.susulan > 0) return `${sisa.susulan} kunjungan susulan pada masa gangguan ini masih menunggu SPV.`;
    return null;
}

export type InsidenRingkas = { id: number; jenis: string; mulai: string; pulih: string | null; ditutupPada: string | null };
export const tanggalWita = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date(iso));
/**
 * Gangguan resmi yang membuat ORDER bisa belum berfaktur pada `tanggal` (Q976): semua jenis kecuali AI. Yang belum ditutup didahulukan, karena
 * ordernya masih menunggu pemulihan; sesudah ditutup, order tanpa faktur kembali menjadi temuan.
 */
export function gangguanOrder(tanggal: string, insiden: readonly InsidenRingkas[]): InsidenRingkas | null {
    const kena = insiden.filter((i) => i.jenis !== "ai" && tanggalWita(i.mulai) <= tanggal && (!i.pulih || tanggalWita(i.pulih) >= tanggal));
    return kena.find((i) => !i.ditutupPada) ?? kena[0] ?? null;
}
