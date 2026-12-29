/*
 * Tujuan: Helper bersama layar lapangan salesman (Fiori S5, it05): baca/tulis endpoint Form Kontrol dengan pesan yang membedakan
 *   tanpa sinyal, jawaban tidak pasti, dan penolakan server; normalisasi baris rute; daftar toko rute untuk Order Sales.
 * Caller: tabs/TabAo.tsx, tabs/TabNoOrder.tsx, tabs/TabLaporan.tsx, visit/[custCode]/Kunjungan.tsx, visit/[custCode]/FotoBukti.tsx,
 *   app/(dashboard)/sales/OrderSales.tsx (hanya RUTE_TERSIMPAN + bacaRuteTersimpan).
 * Dependensi: components/fiori/interactive (tipe Load), ./shared (AoRow, ambilBertanda).
 * Main Functions: ambilJson, bacaFk, kirimFk, GagalKirim, ditolakBukanRute, keBarisRute, useHariBeku, kemarinDari, simpanRute, bacaRuteTersimpan.
 * Side Effects: fetch (ambilJson/bacaFk/kirimFk); sessionStorage (simpanRute/bacaRuteTersimpan) — hanya tab peramban ini; interval 30 dtk
 *   + pendengar focus/visibilitychange (useHariBeku) untuk mendeteksi pergantian hari.
 *
 * Endpoint dan payload TIDAK berubah; yang baru hanya kalimat galat. Tulis yang dipakai layar salesman — ao-control, checkin,
 * merchandising, checkout, reports — adalah upsert/UPDATE per (salesman, toko, principal, tanggal), jadi mengulang setelah jawaban tidak
 * pasti tidak membuat baris dobel (pemanggil menandainya dengan `ulangAman`). Itu TIDAK berlaku untuk semua tulis Form Kontrol
 * (briefing, sm-control menambah baris) dan tidak untuk unggah foto (berkas baru tiap kirim).
 */
import { useEffect, useRef, useState } from "react";
import type { Load } from "@/components/fiori/interactive";
import { LABEL_STATUS_NOO, type StatusNoo } from "@/lib/form-kontrol/noo-aturan";
import { bacaStatusPelanggan } from "@/lib/form-kontrol/constants";
import { ambilBertanda, hariIniWita, type AoRow } from "./shared";

export const PESAN_SINYAL = "Ponsel tidak tersambung ke server (tanpa sinyal).";

/** status 0 = permintaan tidak sampai/tidak berjawab (tanpa sinyal); data null = badan bukan JSON (mis. halaman galat proxy). */
export type Jawaban = { status: number; data: Record<string, unknown> | null };

export async function ambilJson(url: string, init?: RequestInit): Promise<Jawaban> {
    try {
        const res = await ambilBertanda(url, { cache: "no-store", ...init });
        const text = await res.text();
        let data: Record<string, unknown> | null = null;
        try {
            const j: unknown = text ? JSON.parse(text) : {};
            data = j && typeof j === "object" ? (j as Record<string, unknown>) : null;
        } catch { /* bukan JSON → data null */ }
        return { status: res.status, data };
    } catch {
        return { status: 0, data: null };
    }
}

/** Kalimat untuk status gagal — tanpa kode status mentah, tanpa nama endpoint. */
export function sebabGagal(status: number): string {
    if (status === 0) return PESAN_SINYAL;
    if (status === 401) return "Sesi login berakhir; masuk ulang lalu coba lagi.";
    if (status === 403) return "Akun Anda tidak berhak atas data salesman ini.";
    if (status === 404) return "Data tidak ditemukan.";
    if (status === 400) return "Isian belum lengkap. Periksa lagi, lalu kirim ulang.";
    return "Server gagal memproses permintaan.";
}

const sukses = (j: Jawaban): j is { status: number; data: Record<string, unknown> } => j.status >= 200 && j.status < 300 && j.data !== null;

/** GET → Load. Galat TIDAK PERNAH jadi data kosong; tanpa sinyal disebut sinyal. */
export async function bacaFk<T>(url: string, pick: (data: Record<string, unknown>) => T): Promise<Load<T>> {
    const j = await ambilJson(url);
    if (sukses(j)) return { status: "siap", data: pick(j.data) };
    if (j.status === 0) return { status: "galat", error: `${PESAN_SINYAL} Coba lagi saat ada sinyal.` };
    // Penolakan berkode membawa kalimat server, sama dengan kirimFk.
    if (j.status >= 400 && j.status < 500 && typeof j.data?.kode === "string" && typeof j.data.error === "string" && j.data.error) return { status: "galat", error: j.data.error };
    return { status: "galat", error: j.status >= 200 && j.status < 300 ? "Jawaban server tidak terbaca." : sebabGagal(j.status) };
}

/**
 * Galat tulis. `tidakPasti` = koneksi putus / status ≥ 502 / badan bukan JSON: mungkin sudah tersimpan, mungkin belum.
 * `kode` = kode penolakan server (`{ kode, error }`), bila ada.
 */
export class GagalKirim extends Error {
    constructor(message: string, readonly tidakPasti: boolean, readonly status = 0, readonly kode?: string) { super(message); }
}

/**
 * FK-MSM3: server menolak tulis kunjungan karena toko tidak (lagi) di rute tanggal itu — kunjungan luar rute sudah dibatalkan, atau toko
 * bukan JKS hari itu. Layar memuat ulang rute (bukan mengulang kiriman yang sama).
 */
export const ditolakBukanRute = (e: unknown): e is GagalKirim =>
    e instanceof GagalKirim && (e.kode === "KUNJUNGAN_DIBATALKAN" || e.kode === "BUKAN_RUTE_HARI_INI");

/**
 * POST JSON (objek) atau FormData apa adanya. Berhasil → data JSON; gagal → GagalKirim berkalimat Indonesia.
 * `ulangAman` = endpoint upsert: kalimat galat tidak pasti boleh menyebut bahwa mengulang aman.
 */
export async function kirimFk(url: string, body: Record<string, unknown> | FormData, opsi: { ulangAman?: boolean } = {}): Promise<Record<string, unknown>> {
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;
    const j = await ambilJson(url, {
        method: "POST",
        headers: isForm ? undefined : { "Content-Type": "application/json" },
        body: isForm ? body : JSON.stringify(body),
    });
    if (sukses(j)) return j.data;
    const ulang = opsi.ulangAman ? "; aman diulang, isian yang sama tidak tercatat dua kali" : "";
    if (j.status === 0) throw new GagalKirim(`${PESAN_SINYAL} Isian belum tentu tersimpan; tekan Coba lagi saat ada sinyal${ulang}.`, true);
    if (j.status >= 502 || j.data === null) throw new GagalKirim(`Jawaban server tidak jelas, jadi isian belum tentu tersimpan. Coba lagi${ulang}.`, true, j.status);
    // Penolakan BERKODE (`{ kode, error }`, mis. luar rute FK-MSM2) membawa kalimat Indonesia dari server — diteruskan apa adanya.
    if (j.status < 500 && typeof j.data.kode === "string" && typeof j.data.error === "string" && j.data.error) throw new GagalKirim(j.data.error, false, j.status, j.data.kode);
    throw new GagalKirim(sebabGagal(j.status), false, j.status);
}

const angkaAtauNull = (v: unknown) => {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
    return Number.isFinite(n) ? n : null;
};

/** Baris GET ao-control → AoRow (pemetaan sama dengan kode lama TabAo). */
export function keBarisRute(rows: unknown, principle: string): AoRow[] {
    return (Array.isArray(rows) ? rows as Record<string, unknown>[] : []).map((r) => ({
        id: r.id as string,
        salesCode: r.salesCode as string,
        custCode: r.custCode as string,
        custName: r.custName as string,
        principle: (r.principle as string) ?? principle,
        status: ((r.aoStatus ?? "not_visited") as AoRow["status"]),
        orderValueDpp: 0,
        isPriority: r.aoStatus === "priority",
        noOrderReasonCode: r.noOrderReasonCode as string | undefined,
        noOrderNote: r.noOrderNote as string | undefined,
        tujuan: (r.tujuan as string) ?? null,
        monthlyOrderCount: (r.monthlyOrderCount as number) ?? 0,
        needsAttention: (r.needsAttention as boolean) ?? false,
        checkinAt: (r.checkinAt as string) ?? null,
        checkoutAt: (r.checkoutAt as string) ?? null,
        luarRute: r.luarRute === true,
        adaStatus: r.aoStatus != null,
        // R4: status pengajuan NOO dari server (nilai tak dikenal / server lama = null → kartu seperti semula); alasan hanya bila ditolak.
        nooStatus: typeof r.nooStatus === "string" && Object.keys(LABEL_STATUS_NOO).includes(r.nooStatus) ? r.nooStatus as StatusNoo : null,
        nooAlasanTolak: r.nooStatus === "ditolak" && typeof r.nooAlasanTolak === "string" && r.nooAlasanTolak.trim() ? r.nooAlasanTolak : null,
        // JKS Web-LL (owner 13 Nov 2026): keterangan toko; server lama / JKS format lama = null.
        urutan: typeof r.urutan === "number" ? r.urutan : null,
        kategori: typeof r.kategori === "string" ? r.kategori : null,
        kelasA: r.kelasA === true,
        targetToko: typeof r.targetToko === "number" ? r.targetToko : null,
        statusJks: typeof r.statusJks === "string" ? r.statusJks : null,
        salesSebelum: typeof r.salesSebelum === "string" ? r.salesSebelum : null,
        lokasiDari: typeof r.lokasiDari === "string" ? r.lokasiDari : null,
        // Jadwal harian (owner 14 Nov 2026): omzet, alamat, titik toko untuk Google Maps; numeric Postgres bisa tiba sebagai teks.
        omzetRata: angkaAtauNull(r.omzetRata),
        market: typeof r.market === "string" ? r.market : null,
        alamat: typeof r.alamat === "string" ? r.alamat : null,
        kota: typeof r.kota === "string" ? r.kota : null,
        lat: angkaAtauNull(r.lat),
        lng: angkaAtauNull(r.lng),
        // Realisasi faktur Accurate bulan berjalan (owner 14 Nov 2026); server lama = null (tidak tampil).
        realisasiBulan: angkaAtauNull(r.realisasiBulan),
        fakturBulan: angkaAtauNull(r.fakturBulan),
        // Limit kredit toko (owner 14 Nov 2026); server lama / toko tanpa pelanggan cabang = null (tidak tampil).
        limit: r.adaLimit === true ? { limit: angkaAtauNull(r.limitKredit), piutang: angkaAtauNull(r.piutang) } : null,
        orderRef: typeof r.orderRef === "string" && r.orderRef ? r.orderRef : null,
        // Nota belum lunas (owner 16 Nov 2026; cache sinkron, kunjungan membaca Accurate langsung); server lama / tanpa pelanggan = null.
        nota: r.nota && typeof r.nota === "object" && typeof (r.nota as { jumlah?: unknown }).jumlah === "number" ? (() => {
            const n = r.nota as Record<string, unknown>;
            return { jumlah: Number(n.jumlah), sisa: angkaAtauNull(n.sisa) ?? 0, umurMaks: angkaAtauNull(n.umurMaks) ?? 0, lewatTempo: angkaAtauNull(n.lewatTempo) ?? 0 };
        })() : null,
        statusPelanggan: bacaStatusPelanggan(r.statusPelanggan),
    }));
}

/**
 * "Hari ini" WITA DIBEKUKAN saat layar dibuka: lewat 00.00 layar tidak diam-diam memuat tanggal baru (isian tidak hilang).
 * `berganti` = jam sudah masuk hari lain; layar menawarkan `pakaiHariBaru` (pengguna yang memilih). `onGanti(baru, lama)` dipanggil sekali
 * tiap hari berganti (dari event, bukan render) untuk layar yang mengikuti hari aktual bila aman (Kasir, Finance; audit No 109).
 * `selisihMs` = jam server − jam peramban (Kasir/Finance: route menolak tanggal di atas hari server, tinjauan K2 R-1); bawaan 0 = jam perangkat.
 * ponytail: deteksi lewat interval 30 dtk + fokus/visibilitas; penetapan tanggal oleh server = BL-28.
 */
export function useHariBeku(onGanti?: (baru: string, lama: string) => void, selisihMs = 0) {
    const [hari, setHari] = useState(() => hariIniWita(new Date(Date.now() + selisihMs)));
    const [kini, setKini] = useState(hari);
    const onGantiRef = useRef(onGanti);
    useEffect(() => { onGantiRef.current = onGanti; });
    useEffect(() => {
        // Diperiksa berkala dan saat ponsel kembali ke layar ini (fokus/terlihat lagi) — saat paling mungkin hari sudah berganti.
        const sekarang = () => hariIniWita(new Date(Date.now() + selisihMs));
        let terakhir = sekarang();
        const cek = () => {
            const baru = sekarang();
            setKini(baru);
            if (baru !== terakhir) { const lama = terakhir; terakhir = baru; onGantiRef.current?.(baru, lama); }
        };
        const t = setInterval(cek, 30_000);
        window.addEventListener("focus", cek);
        document.addEventListener("visibilitychange", cek);
        return () => { clearInterval(t); window.removeEventListener("focus", cek); document.removeEventListener("visibilitychange", cek); };
    }, [selisihMs]);
    return { hari, berganti: kini !== hari, hariBaru: kini, pakaiHariBaru: () => setHari(kini) };
}

/** YYYY-MM-DD sehari sebelum `ymd` (aritmetika tanggal kalender, tanpa zona). */
export function kemarinDari(ymd: string): string {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
}

// ── Toko rute untuk pemilih pelanggan Order Sales ──────────────────────────────────────────────────────
// ponytail: daftar toko rute yang SUDAH dimuat Rute hari ini disimpan di sessionStorage tab ini (tanpa API baru); Order Sales
// menawarkannya sebagai pilihan. Batasnya: hanya rute terakhir yang dibuka di tab ini. Usulan pembatasan pelanggan ke JKS = BL-32.

export const RUTE_TERSIMPAN = "fk-rute-hari-ini";
export type TokoRute = { kode: string; nama: string };

export function simpanRute(tanggal: string, salesCode: string, toko: TokoRute[]) {
    try { sessionStorage.setItem(RUTE_TERSIMPAN, JSON.stringify({ tanggal, salesCode, toko })); } catch { /* penyimpanan tidak tersedia: pemilih tidak muncul */ }
}

export function bacaRuteTersimpan(raw: string | null, tanggal: string): TokoRute[] {
    if (!raw) return [];
    try {
        const v = JSON.parse(raw) as { tanggal?: string; toko?: TokoRute[] };
        return v.tanggal === tanggal && Array.isArray(v.toko) ? v.toko.filter((t) => t && typeof t.kode === "string" && t.kode) : [];
    } catch { return []; }
}
