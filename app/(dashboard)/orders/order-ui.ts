/*
 * Tujuan: Bagian bersama layar Order Masuk Fiori (it06): tipe order FastAPI + antrean, panggilan FastAPI ber-CSRF, status order
 *   "sampai faktur" (status order FastAPI ditimpa status Antrean Faktur bila sudah antre), dan teks sumber/nomor order.
 * Caller: ./OrderMasuk.tsx (List Report), ./OrderBaru.tsx (form), ./OrderDetail.tsx (Object Page + dialog Antrekan), ../sales/OrderSales.tsx (fastapi).
 * Dependensi: lib/apiBase (FastAPI), lib/promo-ui (rupiah), lib/tampil (KOSONG), ../form-kontrol/lapangan (ambilJson, Jawaban),
 *   components/fiori/core (Tone).
 * Main Functions: fastapi, fastapiForm, nextApi, sukses, tidakPasti, pesanJawaban (+ kode O1), nomorOrder, sumberOrder, statusOrder, STATUS_ANTREAN, nilai,
 *   BELUM_PASTI, JEDA_TARIK_MENIT.
 * Side Effects: fetch ke FastAPI (/api/me untuk token CSRF, /orders…).
 */
import type { Tone } from "@/components/fiori/core";
import type { OutboxState } from "@/lib/accurate-invoice-write";
import { galatDariJawaban, kalimatPenolakan, kodeDikenal, type Result } from "@/components/order/order-cabang";
import { resolveApiBase } from "@/lib/apiBase";
import { rupiah } from "@/lib/promo-ui";
import { KOSONG } from "@/lib/tampil";
import { ambilJson, type Jawaban } from "../form-kontrol/lapangan";

export const API_BASE = resolveApiBase();

export type { ResultLine, Bonus, Result } from "@/components/order/order-cabang";
export type OrderLine = { code: string; unit: string; quantity: string; price: string };
/** Baris daftar FastAPI GET /orders (100 terbaru). */
export type OrderRow = {
    id: string; owner: string; outlet: string; channel: string; order_date: string; status: string;
    result: Result; request_id: string | null; customer_no: string; created_at: string;
};
/** FastAPI GET /orders/{id}: baris daftar + isi beku. */
export type OrderFull = OrderRow & { note: string; lines: OrderLine[]; rules: { id: string; name: string }[]; sources: { draft_id: string; revision: number }[] };
export type { OutboxState };
export type OutboxRow = { orderId?: string; state: OutboxState; accurateNumber: string | null; lastError: string | null; updatedAt: string | null };
export type { PriceInfo } from "@/components/order/order-cabang";

let cachedCsrf = "";
async function csrfHeader(segar = false): Promise<Record<string, string>> {
    if (!cachedCsrf || segar) {
        cachedCsrf = "";
        try {
            const res = await fetch(`${API_BASE}/api/me`, { credentials: "include", signal: AbortSignal.timeout(15_000) });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.csrf_token) cachedCsrf = String(data.csrf_token);
        } catch { /* backend masih memeriksa same-origin bila token tidak tersedia */ }
    }
    return cachedCsrf ? { "X-CSRF-Token": cachedCsrf } : {};
}

/**
 * Tulis ditolak 403 tanpa `kode` = diulang SEKALI dengan token baru: token kedaluwarsa sesudah 2 jam, dan FastAPI menolak token/izin
 * sebelum menyimpan apa pun. Masih 403 = memang soal izin. Tulis tanpa jawaban pasti TIDAK diulang (order bisa dobel).
 */
async function kirimToken(path: string, init: RequestInit): Promise<Jawaban> {
    const kirim = async (segar = false) => ambilJson(`${API_BASE}${path}`, { ...init, credentials: "include", headers: { ...init.headers, ...(await csrfHeader(segar)) } });
    const j = await kirim();
    return j.status === 403 && !j.data?.kode && init.method !== "GET" ? kirim(true) : j;
}

/** FastAPI order. status 0 = tidak sampai/tidak berjawab; data null = badan bukan JSON (mis. halaman galat proxy). */
export async function fastapi(method: "GET" | "POST", path: string, body?: unknown): Promise<Jawaban> {
    return kirimToken(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "Content-Type": "application/json" } });
}

/** FastAPI dengan unggahan berkas (multipart); browser yang menulis batas multipart, jadi tanpa Content-Type. */
export async function fastapiForm(path: string, form: FormData): Promise<Jawaban> {
    return kirimToken(path, { method: "POST", body: form });
}

/** Rute Next (/api/orders/…) dengan JSON; bentuk jawaban sama dengan `fastapi`. */
export function nextApi(path: string, body?: unknown): Promise<Jawaban> {
    return ambilJson(path, body === undefined ? { credentials: "include" } : {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
}

export const sukses = (j: Jawaban): j is { status: number; data: Record<string, unknown> } =>
    j.status >= 200 && j.status < 300 && j.data !== null && j.data.ok !== false;

/**
 * Jawaban tulis yang TIDAK PASTI: koneksi putus, status ≥ 502 tanpa kode, badan bukan JSON, atau LAYANAN_TIDAK_PASTI — aksinya mungkin sudah
 * tersimpan. 503 KONFIGURASI_SERVER (kontrak O1) = PASTI tidak tersimpan: tampil sebagai "konfigurasi server", bukan "belum pasti".
 */
export const tidakPasti = (j: Jawaban) => galatDariJawaban(j).tidakPasti;

export const BELUM_PASTI = "Jawaban server tidak jelas, jadi hasilnya belum pasti. Data dimuat ulang; periksa dulu sebelum mengulang.";

/** Jeda penjadwal tarik otomatis Order Sales (cron 5 menit, python_backend/routers/orders.py); hanya untuk teks layar. */
export const JEDA_TARIK_MENIT = 5;

/**
 * Pesan server apa adanya (FastAPI `detail`, Next `error`); tanpa kode status mentah. Kode penolakan Order per cabang (O1: BARANG_BEDA_CABANG,
 * SALESMAN_BELUM_TERHUBUNG, …) dijadikan kalimat + tindakan oleh components/order/order-cabang.
 */
export function pesanJawaban(j: Jawaban, umum: string): string {
    const g = galatDariJawaban(j, "petugas");
    if (kodeDikenal(g.kode)) return kalimatPenolakan(g);
    if (j.status === 0) return `${umum} Server tidak menjawab. Periksa sinyal, lalu coba lagi.`;
    if (j.status === 401) return "Sesi login berakhir. Masuk ulang, lalu coba lagi.";
    const d = j.data ?? {};
    const teks = typeof d.detail === "string" ? d.detail : typeof d.error === "string" ? d.error : "";
    if (j.status === 403) return teks || "Akun Anda tidak berhak melakukan ini.";
    return teks || umum;
}

/** Nomor tampilan = 8 karakter awal id — sama dengan penanda `order …` di catatan tiap baris faktur. */
export const nomorOrder = (id: string) => `Order ${id.slice(0, 8)}`;

export function sumberOrder(o: Pick<OrderRow, "request_id" | "owner">): string {
    return o.request_id ? `Order Sales #${o.request_id.slice(0, 8)}` : `Petugas · ${o.owner || KOSONG}`;
}

export const STATUS_ANTREAN: Record<OutboxState, { label: string; tone: Tone; busy?: boolean }> = {
    queued: { label: "Di antrean", tone: "info" },
    sending: { label: "Sedang dikirim", tone: "info", busy: true },
    posted: { label: "Difakturkan", tone: "pos" },
    unknown: { label: "Tidak pasti di Accurate", tone: "warn" },
    rejected: { label: "Ditolak Accurate", tone: "neg" },
};

export type StatusKey = "butuh" | "siap" | "belum" | "antre" | "faktur" | "masalah" | "lain";
export type StatusOrder = { key: StatusKey; label: string; tone: Tone; busy?: boolean };

/**
 * Status "sampai faktur": begitu order punya baris Antrean Faktur, status antrean yang berlaku (Di antrean → Difakturkan / Tidak pasti /
 * Ditolak). Tanpa baris antrean: status FastAPI (needs_price = Butuh harga, draft = Siap masuk antrean). `outbox` undefined = status antrean
 * BELUM TERBACA (memuat / gagal) — kunci "belum", dipisahkan dari null (memang belum antre) dan TIDAK dihitung "Siap masuk antrean",
 * supaya order yang sudah difakturkan tidak pernah tampil siap masuk antrean.
 */
export function statusOrder(o: Pick<OrderRow, "status" | "result">, outbox: OutboxRow | null | undefined, memuat = false): StatusOrder {
    if (outbox) {
        const s = STATUS_ANTREAN[outbox.state];
        const key: StatusKey = outbox.state === "posted" ? "faktur" : outbox.state === "queued" || outbox.state === "sending" ? "antre" : "masalah";
        return { key, ...s };
    }
    if (o.status === "needs_price" || o.result?.pending_price) return { key: "butuh", label: "Butuh harga", tone: "warn" };
    if (o.status === "draft") {
        if (outbox === null) return { key: "siap", label: "Siap masuk antrean", tone: "info" };
        return memuat ? { key: "belum", label: "Memeriksa Antrean Faktur…", tone: "neu", busy: true } : { key: "belum", label: "Tersimpan · status antrean belum terbaca", tone: "neu" };
    }
    return { key: "lain", label: "Status tidak dikenal", tone: "neu" };
}

/** Rupiah dari angka/teks beku FastAPI; kosong/bukan angka → KOSONG (bukan Rp 0 yang terbaca seperti nilai). */
export const nilai = (raw: string | number | null | undefined) =>
    raw === null || raw === undefined || raw === "" || !Number.isFinite(Number(raw)) ? KOSONG : rupiah(raw);
