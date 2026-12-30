/*
 * Tujuan: Tipe, konstanta, dan helper bersama Form Kontrol (shell, tab tim, tab salesman, kunjungan).
 * Caller: form-kontrol/FormKontrol.tsx (shell), tabs/*, spv-dashboard/DashboardSpv.tsx, visit/[custCode]/*, supervisor-review/*.
 * Dependensi: React (context izin), components/fiori/interactive (tipe Load), lib/tampil (KOSONG, tanggalWita, waktuWita), header x-tersimpan
 *   dari public/sw.js.
 * Main Functions: TABS, hariIniWita, rentangWita, IzinFkCtx/useIzinFk/alasanIzinFk, ambilBertanda, dariSalinan, DataTersimpan, ambilFk, tulisFk,
 *   useNooMenunggu, principalAwal, penjelasanTanpaJks, labelPola, compareRoute, visitDurationMin, useDebounced, bulanTerakhir.
 * Side Effects: ambilFk/tulisFk melakukan HTTP ke /api/form-kontrol/*; sisanya pure.
 */
"use client";

import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useLoad, type Load } from "@/components/fiori/interactive";
import { Button, MessageStrip, StatusBadge } from "@/components/fiori/core";
import { lokasiPerkiraan, type StatusPelanggan } from "@/lib/form-kontrol/constants";
import type { StatusNoo } from "@/lib/form-kontrol/noo-aturan";
import { KOSONG, tanggalWita, waktuWita } from "@/lib/tampil";

// ── Types ──────────────────────────────────────────────────────────────────

export interface Scope {
    role: string;
    salesCode?: string;
    salesName?: string;
    /** Principal JKS AKTIF dalam cakupan (my-scope, FK-MSM butir 1); [] / tidak ada = belum ada JKS. */
    principles?: string[];
    /** FK-MSM2: salesman TANPA JKS — principal = nama cabang karyawan Accurate-nya (kunjungan luar rute); null = tidak ada (lihat alasanCabang). */
    principalCabang?: string | null;
    alasanCabang?: string | null;
    spvName?: string;
    smName?: string;
    allowedSalesCodes: string[] | null;
    allowedSpvIds?: string[] | null;
    /** Rute Sales lain yang sedang digantikan akun ini (pengganti sementara, 22 Des 2026). */
    menggantikan?: { salesCode: string; salesName: string; sampai: string; principles: string[] }[];
}

export interface JksRow {
    id: string;
    salesCode: string;
    salesName: string;
    custCode: string;
    custName: string;
    market: string;
    alamat: string;
    kota: string;
    hariKunjungan: string;
    mingguPattern: "ganjil" | "genap" | "all" | "m1" | "m2" | "m3" | "m4" | "m123" | "m124" | "m134" | "m234";
    area: string;
    rayon: string;
    principle: string;
    visitFrequency: number;
    isActive: boolean;
    /** JKS Web-LL (owner 13 Nov 2026); null = JKS berformat lama. */
    urutan?: number | null;
    kategori?: string | null;
    kelasA?: boolean | null;
    targetToko?: number | null;
    statusJks?: string | null;
    salesSebelum?: string | null;
    lokasiDari?: string | null;
    /** FK-MSM2: baris hasil konfirmasi kunjungan luar rute (siapa, kapan, dari kunjungan tanggal berapa); null = unggahan. */
    tambahanSalesman?: { oleh: string | null; pada: string; dariKunjungan: string } | null;
}

export interface AoRow {
    id: string;
    salesCode: string;
    custCode: string;
    custName: string;
    principle: string;
    status: "ordered" | "active" | "not_order" | "not_visited" | "priority";
    orderValueDpp: number;
    isPriority: boolean;
    noOrderReasonCode?: string;
    noOrderNote?: string;
    monthlyOrderCount: number;
    needsAttention: boolean;
    checkinAt?: string | null;   // ISO — null = belum check-in hari ini
    checkoutAt?: string | null;  // ISO — non-null = kunjungan selesai
    /** cek_outlet = kunjungan outlet NKA, bukan "tidak order". */
    tujuan?: string | null;
    /** FK-MSM2: kunjungan luar rute (toko tidak di JKS hari ini). */
    luarRute?: boolean;
    /** Ada baris AO untuk toko ini (status apa pun, juga "tidak dikunjungi" dari Kirim status rute) — `status` default "not_visited" tidak membedakan. */
    adaStatus?: boolean;
    /** R4: status pengajuan toko baru untuk baris ber-kode NOO; null/tak ada = bukan NOO (atau server lama). */
    nooStatus?: StatusNoo | null;
    /** R4: alasan tolak SPV — hanya bila nooStatus = "ditolak". */
    nooAlasanTolak?: string | null;
    /** JKS Web-LL (owner 13 Nov 2026): urutan kunjungan hari itu + keterangan toko; null = JKS format lama / luar rute. */
    urutan?: number | null;
    kategori?: string | null;
    kelasA?: boolean | null;
    targetToko?: number | null;
    statusJks?: string | null;
    salesSebelum?: string | null;
    lokasiDari?: string | null;
    /** Jadwal harian (owner 14 Nov 2026): omzet rata-rata JKS, alamat, dan titik toko_koordinat untuk tombol Google Maps / bagikan / cetak. */
    omzetRata?: number | null;
    market?: string | null;
    alamat?: string | null;
    kota?: string | null;
    lat?: number | null;
    lng?: number | null;
    /** Realisasi faktur Accurate bulan berjalan s.d. tanggal rute (termasuk PPN) + jumlah faktur; null = server lama. */
    realisasiBulan?: number | null;
    fakturBulan?: number | null;
    /** Limit kredit toko (owner 14 Nov 2026); null = tidak diketahui (tidak tampil). limit.limit null = tidak diatur di Accurate. */
    limit?: { limit: number | null; piutang: number | null } | null;
    /** Order kunjungan tercatat (websales:<id>[,…] | principal); null = belum. */
    orderRef?: string | null;
    /** Nota belum lunas toko dari data sinkron (owner 16 Nov 2026); null = tidak diketahui (tidak tampil). */
    nota?: { jumlah: number; sisa: number; umurMaks: number; lewatTempo: number } | null;
    /** P0.2: identitas toko vs pelanggan Accurate divisi ini; null = NOO / server lama (tidak tampil). */
    statusPelanggan?: StatusPelanggan | null;
}

export interface Reason {
    id: string;
    reasonCode: string;
    label: string;
    category: string;
}

export interface FreqRow {
    custCode: string;
    custName: string;
    mingguPattern: string;
    visitFrequency: number;
    actualVisits: number;
    overVisit: boolean;
}

export type TabKey = "jks" | "koordinat" | "telepon" | "lokasi" | "item-super" | "ao" | "no-order" | "laporan" | "tindak-lanjut" | "kinerja" | "analisis" | "peluang" | "briefing" | "sm-control" | "frekuensi" | "hierarki" | "noo";

// ── Constants ──────────────────────────────────────────────────────────────

export const TABS: { key: TabKey; label: string; roles: string[] }[] = [
    { key: "jks", label: "Kontrol JKS", roles: ["admin", "manager", "admin_sales", "sm", "spv"] },
    // Supervisor Review (SR-3): titik koordinat toko untuk peta; sumbernya berkas yang diunggah admin, bukan JKS.
    { key: "koordinat", label: "Koordinat Toko", roles: ["admin", "manager", "admin_sales"] },
    // Owner 29 Des 2026: nomor telepon toko yang dipastikan Sales saat kunjungan pertama.
    { key: "telepon", label: "Telepon Toko", roles: ["admin", "manager", "admin_sales", "sm", "spv"] },
    // Validasi lokasi (owner 14 Nov 2026): radius check-in 100/150 m, pengajuan ke IT, antrean perbaikan titik toko.
    { key: "lokasi", label: "Validasi Lokasi", roles: ["admin", "manager", "admin_sales"] },
    // Item Super (owner 13 Nov 2026): daftar saran item per principal × channel; Admin mengunggah, SPV/SM melihat isinya.
    { key: "item-super", label: "Item Super", roles: ["admin", "manager", "admin_sales", "sm", "spv"] },
    { key: "ao", label: "Rute Hari Ini", roles: ["salesman", "spv", "staff", "admin", "manager"] },
    { key: "no-order", label: "Toko Tidak Order", roles: ["salesman", "spv", "sm", "staff", "admin", "manager"] },
    // Tab Merchandising lama dihapus (S5): merch bagian wizard kunjungan (ber-foto/GPS); SPV melihat hasilnya di Dashboard SPV.
    // Bukan modul Laporan Harian (email ekspor Accurate): ini laporan kunjungan salesman ke SPV.
    { key: "laporan", label: "Laporan Kunjungan", roles: ["salesman", "spv", "staff", "admin", "manager"] },
    // Owner 22 Des 2026: putusan retur kunjungan, toko perlu ditinjau, outlet NKA perlu tindakan.
    { key: "tindak-lanjut", label: "Tindak Lanjut", roles: ["spv", "sm", "admin", "manager", "admin_sales"] },
    // Owner 22 Des 2026: Value/AO/EC terhadap laju kalender kerja, bukti, usulan frekuensi.
    { key: "kinerja", label: "Kinerja Sales", roles: ["spv", "sm", "admin", "manager", "admin_sales"] },
    // P1.4: ringkasan per SPV/principal, penyebab omzet berubah, simulasi, hasil promo, tinjauan frekuensi.
    { key: "analisis", label: "Analisis Tim", roles: ["spv", "sm", "admin", "manager", "admin_sales"] },
    // Owner 22 Des 2026: toko aktif yang belum membeli principal ini; Sales mencatat hasil, BD memutus yang tanpa pemilik.
    { key: "peluang", label: "Peluang", roles: ["salesman", "spv", "sm", "admin", "manager", "admin_sales"] },
    { key: "briefing", label: "Briefing SPV", roles: ["spv", "sm", "admin", "manager"] },
    { key: "sm-control", label: "Kontrol SM", roles: ["sm", "admin", "manager"] },
    { key: "frekuensi", label: "Frekuensi Kunjungan", roles: ["admin", "manager", "admin_sales", "sm"] },
    { key: "hierarki", label: "Struktur Tim", roles: ["admin", "manager"] },
    // NOO (owner 13 Okt 2026): isi per hak dari server (pengajuan saya / persetujuan SPV-SM / antrean Admin).
    { key: "noo", label: "Toko Baru (NOO)", roles: ["salesman", "spv", "sm", "admin", "manager", "admin_sales"] },
];

/**
 * "Hari ini" (YYYY-MM-DD) dalam WITA (Asia/Makassar) — pengganti `new Date().toISOString().slice(0,10)` (UTC) yang
 * mencatat kemarin sebelum 08.00 WITA. Nilai ini yang DIKIRIM ke server (keputusan orkestrator S5, perubahan perilaku
 * disengaja). ponytail: tanggal tetap dari jam ponsel; penetapan oleh server = BL-28.
 */
export function hariIniWita(now: Date = new Date()): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(now);
}

/**
 * Rentang check-in–check-out dalam format lib/tampil: "06/10/2026 09.40–10.10" (tanggal sekali bila sama), beda tanggal → tanggal di kedua
 * ujung, ujung kosong → KOSONG. Satu waktu pakai `waktuWita`; jam tanpa tanggal tidak dipakai karena layar ini bisa membuka tanggal lain.
 */
export function rentangWita(mulai: string | null | undefined, selesai: string | null | undefined): string {
    const a = waktuWita(mulai), b = waktuWita(selesai);
    // "dd/mm/yyyy hh.mm": 10 karakter pertama = tanggal, sesudah spasi = jam.
    return a !== KOSONG && b !== KOSONG && a.slice(0, 10) === b.slice(0, 10) ? `${a}–${b.slice(11)}` : `${a}–${b}`;
}

/** Pola minggu JKS dari server (ganjil, genap, all) dalam bahasa tugas; nilai di luar daftar tidak ditampilkan mentah. */
export const LABEL_MINGGU: Record<string, string> = { ganjil: "Minggu ganjil", genap: "Minggu genap", all: "Setiap minggu",
    m1: "Minggu ke-1 (M1)", m2: "Minggu ke-2 (M2)", m3: "Minggu ke-3 (M3)", m4: "Minggu ke-4 (M4)",
    // Toko F3 (owner 14 Nov 2026): tiga dari empat minggu siklus.
    m123: "Minggu ke-1, 2, 3 (M1+M2+M3)", m124: "Minggu ke-1, 2, 4 (M1+M2+M4)",
    m134: "Minggu ke-1, 3, 4 (M1+M3+M4)", m234: "Minggu ke-2, 3, 4 (M2+M3+M4)" };
export const labelPola = (m: string | null | undefined): string => LABEL_MINGGU[m ?? ""] ?? "Tidak dikenal";

/**
 * Keterangan toko JKS Web-LL (owner 13 Nov 2026) sebagai lencana: Kelas A, Outlet potensi / baru, lokasi perkiraan. JKS berformat lama (semua
 * null) = tanpa lencana. Owner 14 Nov 2026: status pindah sales ("Pindahan dari …" / "Baru ditugaskan", kolom STATUS + SALES SEKARANG berkas
 * Web-LL) TIDAK ditampilkan per toko; datanya tetap tersimpan (jks_master.status_jks / sales_sebelum).
 */
export function LencanaJks({ r }: { r: Pick<JksRow, "kategori" | "kelasA" | "lokasiDari"> }) {
    const ada = r.kelasA || r.kategori === "OUTLET POTENSI" || r.kategori === "OUTLET BARU" || lokasiPerkiraan(r.lokasiDari);
    if (!ada) return null;
    return (
        <span className="flex flex-wrap gap-1">
            {r.kelasA && <StatusBadge tone="pos">Kelas A</StatusBadge>}
            {r.kategori === "OUTLET POTENSI" && <StatusBadge tone="info">Outlet potensi</StatusBadge>}
            {r.kategori === "OUTLET BARU" && <StatusBadge tone="info">Outlet baru</StatusBadge>}
            {lokasiPerkiraan(r.lokasiDari) && <StatusBadge tone="neu">Lokasi perkiraan</StatusBadge>}
        </span>
    );
}

// ── Izin & HTTP (S5) ───────────────────────────────────────────────────────

/** Izin akun dari server (shell membaca resolveRequestPermissions); tab membaca lewat useIzinFk. */
export const IzinFkCtx = createContext<ReadonlySet<string>>(new Set());
/**
 * Alasan tombol nonaktif bila akun tidak punya izin `form_kontrol.<aksi>`; undefined = boleh.
 * Akun yang sampai ke layar ini lolos my-scope (butuh form_kontrol.view), jadi punya izin form_kontrol dari grup akses. Daftar izin
 * TANPA satu pun kunci form_kontrol (preset peran lama, D-17; admin LOCAL_AUTH_BYPASS kini memegang semua kunci registry) tidak bisa dipercaya → tombol tidak dikunci dan
 * server yang memutuskan (403 tampil di dialog). ponytail: tebakan ini hilang begitu preset lama diaudit (D-17).
 */
export function alasanIzinFk(izin: ReadonlySet<string>, aksi: "view" | "submit" | "manage"): string | undefined {
    if (izin.has(`form_kontrol.${aksi}`) || ![...izin].some((k) => k.startsWith("form_kontrol."))) return undefined;
    return "Akun Anda belum punya izin untuk ini. Minta admin menambahkannya di grup akses.";
}
export function useIzinFk(aksi: "view" | "submit" | "manage"): string | undefined {
    return alasanIzinFk(useContext(IzinFkCtx), aksi);
}

/** Kode sales yang diketik dipakai sesudah berhenti mengetik, supaya data tidak dimuat tiap huruf. */
export function useDebounced(value: string, ms: number) {
    const [v, setV] = useState(value);
    useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
    return v;
}

const NAMA_BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
/** Pilihan bulan dari bulan `hari` (yyyy-mm-dd) mundur `n` bulan, terbaru dulu: melewati pergantian tahun. */
export function bulanTerakhir(hari: string, n = 13): { nilai: string; label: string }[] {
    const [tahun, bulan] = hari.split("-").map(Number);
    return Array.from({ length: n }, (_, i) => {
        const ke = tahun * 12 + bulan - 1 - i, t = Math.floor(ke / 12), b = ke % 12;
        return { nilai: `${t}-${String(b + 1).padStart(2, "0")}`, label: `${NAMA_BULAN[b]} ${t}` };
    });
}

/** Alamat data yang terakhir dijawab dari salinan ponsel (public/sw.js): jam simpannya dan layar yang memintanya. */
const salinan = new Map<string, { waktu: string; layar: string }>();
const pendengar = new Set<() => void>();
const layarIni = () => globalThis.location?.href ?? "";

/** fetch untuk baca data layar; jawaban dari salinan ponsel dicatat supaya DataTersimpan menyebut jamnya. */
export async function ambilBertanda(url: string, init?: RequestInit): Promise<Response> {
    const layar = layarIni();
    const res = await fetch(url, init);
    const waktu = res.headers.get("x-tersimpan");
    if (waktu) salinan.set(url, { waktu, layar });
    if (waktu || salinan.delete(url)) pendengar.forEach((f) => f());
    return res;
}
/** true = bacaan terakhir alamat ini berasal dari salinan ponsel, bukan dari server. */
export const dariSalinan = (url: string) => salinan.has(url);

/** Strip "Data tersimpan jam 08.12" bila ada data layar ini yang berasal dari salinan ponsel (paling lama yang disebut). */
export function DataTersimpan() {
    const waktu = useSyncExternalStore(
        (f) => { pendengar.add(f); return () => { pendengar.delete(f); }; },
        () => [...salinan.values()].filter((s) => s.layar === layarIni()).map((s) => s.waktu).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? "",
        () => "",
    );
    if (!waktu) return null;
    const [tanggal, jam] = waktuWita(waktu).split(" ");
    return (
        <MessageStrip tone="warn" title={`Data tersimpan ${tanggal === tanggalWita(new Date()) ? "" : `${tanggal} `}jam ${jam}.`}>
            Server belum menjawab, jadi isinya bisa sudah berubah. Muat ulang saat sinyal membaik.{" "}
            <Button variant="tertiary" onClick={() => window.location.reload()}>Muat ulang</Button>
        </MessageStrip>
    );
}

async function bacaJson(res: Response): Promise<Record<string, unknown> | null> {
    const text = await res.text();
    if (!text) return {};
    try {
        const j: unknown = JSON.parse(text);
        return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

/**
 * Pesan `error` route /api/form-kontrol/* yang dikenal → kalimat Indonesia. Pesan lain (Inggris/teknis, 500 "Internal server
 * error", e.message mentah) tidak diteruskan: layar cukup memakai kalimat umum pemanggil, tanpa kode status. Penolakan BERKODE 4xx
 * (`{ kode, error }`, mis. Hierarki SPV_TIDAK_DIKENAL / NAMA_GANDA) membawa kalimat Indonesia dari server — diteruskan apa adanya.
 */
const PESAN_SERVER: Record<string, string> = {
    "SPV name not found": "Akun Anda belum terhubung ke nama SPV di tab Struktur Tim.",
    "session must be pagi or sore": "Sesi briefing harus pagi atau sore.",
    "No file provided": "Berkas belum terkirim.",
    "Only image files allowed": "Hanya berkas gambar yang diterima.",
    "Store not found": "Toko tidak ditemukan.",
    "Upload failed": "Unggahan gagal.",
    "salesCode, custCode and principle are required": "Kode sales, kode toko, dan principal wajib diisi.",
    "File tidak ditemukan": "Berkas tidak ikut terkirim.",
    "Sheet kosong": "Lembar pertama berkas kosong.",
    "Tidak ada baris untuk diimport": "Berkas tidak berisi baris untuk diimpor.",
    "Tidak berhak atau laporan belum disubmit": "Anda tidak berhak atas laporan ini, atau laporan belum dikirim salesman.",
    "Ukuran file maksimal 5MB.": "Ukuran berkas maksimal 5 MB.",
};
function pesanServer(res: Response, data: Record<string, unknown> | null): string {
    const e = typeof data?.error === "string" ? data.error : "";
    if (res.status === 401) return " Sesi Anda berakhir; masuk ulang lalu coba lagi.";
    if (res.status === 403 && (!e || e === "Forbidden")) return " Akun Anda tidak punya izin untuk ini.";
    if (res.status >= 500) return "";
    if (typeof data?.kode === "string" && e) return ` ${e}`;
    if (e.startsWith("Missing")) return " Data wajib belum lengkap.";
    return PESAN_SERVER[e] ? ` ${PESAN_SERVER[e]}` : "";
}

/** GET → Load. Galat jaringan/HTTP/badan bukan JSON jadi status galat berkalimat Indonesia — tidak pernah tampil sebagai kosong. */
export async function ambilFk<T>(url: string, pick: (json: Record<string, unknown>) => T, umum: string): Promise<Load<T>> {
    try {
        const res = await ambilBertanda(url, { cache: "no-store" });
        const data = await bacaJson(res);
        if (!res.ok || data === null) return { status: "galat", error: `${umum}${pesanServer(res, data)}` };
        return { status: "siap", data: pick(data) };
    } catch {
        return { status: "galat", error: `${umum} Server tidak terjangkau. Periksa sinyal atau koneksi, lalu coba lagi.` };
    }
}

/** Event window: NOO berubah (setuju/tolak/tautkan) → lencana "N menunggu" dimuat ulang. */
export const NOO_BERUBAH = "fk:noo-berubah";

/**
 * Jumlah NOO (toko baru) yang menunggu tindakan AKUN INI (persetujuan SPV, pemeriksaan Tax, pendaftaran Admin; hak dari server) untuk lencana tab dan strip Dashboard SPV.
 * `aktif` false (salesman, Manager) = tanpa permintaan. null = belum dimuat atau tidak berlaku (tanpa lencana, bukan "0").
 * "galat" = jumlah gagal dimuat: layar menandainya supaya pengajuan tidak terlewat diam-diam (audit desain 001 No 69).
 * Dimuat sekali per buka halaman + setiap event NOO_BERUBAH (TabNoo sesudah aksi).
 */
export function useNooMenunggu(aktif: boolean): number | "galat" | null {
    const [load, muatUlang] = useLoad(useCallback(async (): Promise<Load<number | null>> => (aktif
        ? ambilFk("/api/form-kontrol/noo?status=menunggu_spv,menunggu_tax,disetujui",
            (j) => (Array.isArray(j.rows) ? j.rows as { boleh?: { putuskan?: boolean; pajak?: boolean; tautkan?: boolean } }[] : []).filter((r) => r.boleh?.putuskan || r.boleh?.pajak || r.boleh?.tautkan).length, "")
        : { status: "siap", data: null }), [aktif]));
    useEffect(() => {
        if (!aktif) return;
        window.addEventListener(NOO_BERUBAH, muatUlang);
        return () => window.removeEventListener(NOO_BERUBAH, muatUlang);
    }, [aktif, muatUlang]);
    if (aktif && load.status === "galat") return "galat";
    return load.status === "siap" ? load.data ?? null : null;
}

export const PESAN_TIDAK_PASTI = "Jawaban server tidak jelas, jadi hasilnya belum pasti. Muat ulang dan periksa dulu sebelum mengulang.";
/** Dilempar tulisFk bila hasil tulis TIDAK PASTI (koneksi putus, status ≥ 502, badan bukan JSON). */
export class TulisTidakPasti extends Error {}

/**
 * POST/PUT ke /api/form-kontrol/*. Objek → JSON; FormData apa adanya. 4xx/500 → throw Error(gagal + pesan server 4xx).
 * Jawaban tidak pasti → throw TulisTidakPasti(PESAN_TIDAK_PASTI), tidak pernah HTML mentah.
 */
export async function tulisFk(url: string, opsi: { method?: "POST" | "PUT"; body: Record<string, unknown> | FormData; gagal: string }) {
    const isForm = typeof FormData !== "undefined" && opsi.body instanceof FormData;
    let res: Response;
    let data: Record<string, unknown> | null;
    try {
        res = await fetch(url, {
            method: opsi.method ?? "POST",
            headers: isForm ? undefined : { "Content-Type": "application/json" },
            body: isForm ? (opsi.body as FormData) : JSON.stringify(opsi.body),
        });
        data = await bacaJson(res);
    } catch {
        throw new TulisTidakPasti(PESAN_TIDAK_PASTI);
    }
    if (res.status >= 502 || data === null) throw new TulisTidakPasti(PESAN_TIDAK_PASTI);
    // `status` ikut dibawa: 4xx = tidak ada yang ditulis; 500 bisa berarti sebagian sudah ditulis (mis. unggah koordinat).
    if (!res.ok) throw Object.assign(new Error(`${opsi.gagal}${pesanServer(res, data)}`), { status: res.status });
    return data;
}

export const HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

// ── Principal dari JKS (FK-MSM butir 1) ───────────────────────────────────

/** Principal bawaan: satu-satunya principal JKS di cakupan langsung terpilih; lebih dari satu = pengguna memilih (""). */
export const principalAwal = (scope: Scope) => (scope.principles?.length === 1 ? scope.principles[0] : "");

/** Penjelasan bila cakupan belum punya JKS aktif sama sekali — supaya rute kosong tidak tampil diam. null = ada JKS. */
export function penjelasanTanpaJks(scope: Scope): { title: string; message: string } | null {
    if (scope.principles?.length) return null;
    if (scope.salesCode) {
        return { title: "Belum ada JKS aktif untuk Anda", message: `Rute, toko tidak order, dan frekuensi dibaca dari JKS kode sales ${scope.salesCode}. `
            + `Minta Admin Sales mengimpor JKS Anda (kolom Kode Sales = ${scope.salesCode}); sebelum itu tidak ada toko yang tampil.` };
    }
    if (scope.allowedSalesCodes === null) return { title: "Belum ada JKS aktif", message: "Impor JKS di tab Kontrol JKS lebih dulu; rute, toko tidak order, dan frekuensi dibaca dari JKS." };
    return { title: "Belum ada JKS aktif untuk tim Anda", message: "Rute salesman tim dibaca dari JKS. Minta Admin Sales mengimpor JKS tim Anda di tab Kontrol JKS." };
}

export const BRIEFING_AGENDA: Record<"pagi" | "sore", string[]> = {
    pagi: [
        "JKS layak dijalankan hari ini",
        "Salesman paham area & rute",
        "Seluruh toko valid & terdaftar",
        "Target AO hari ini dikonfirmasi",
        "Kendala kemarin dibahas",
    ],
    sore: [
        "Toko tidak order diidentifikasi",
        "Toko tidak dikunjungi dicatat",
        "Penyebab utama dibahas",
        "Solusi tindak lanjut disepakati",
        "Laporan salesman di-acknowledge",
    ],
};

// ── Rute (TabAo) ───────────────────────────────────────────────────────────

// urgent-first: belum order naik ke atas, selesai turun ke bawah
function routeRank(r: AoRow): number {
    if (r.checkoutAt) return 4;
    if (r.status === "not_order") return 0;
    if (r.isPriority || r.needsAttention) return 1;
    if (r.status === "ordered" || r.status === "active") return 2;
    return 3;
}

/** Urutan JKS Web-LL (urutan kunjungan hari itu) di dalam kelompok status yang sama; tanpa urutan = di belakang, lalu nama. */
export function compareRoute(a: AoRow, b: AoRow): number {
    return routeRank(a) - routeRank(b) || (a.urutan ?? Infinity) - (b.urutan ?? Infinity) || a.custName.localeCompare(b.custName);
}

export function visitDurationMin(r: AoRow): number | null {
    if (!r.checkinAt || !r.checkoutAt) return null;
    return Math.max(0, Math.round((new Date(r.checkoutAt).getTime() - new Date(r.checkinAt).getTime()) / 60000));
}
