/*
 * Tujuan: Bagian bersama wizard Kunjungan dan halaman order kunjungan (owner 14 Nov 2026): langkah kunjungan (owner 28 Des 2026: Stok, lalu Item super,
 *   lalu Hasil kunjungan, supaya penawaran tercatat juga saat toko tidak order; owner 29 Des 2026: Telepon toko sesudah Stok, hanya bila nomornya belum dipastikan), alamat kedua layar, dan teks limit kredit toko.
 * Caller: ./Kunjungan.tsx, ./order/OrderKunjungan.tsx.
 * Dependensi: lib/form-kontrol/order-kunjungan (sisaLimit, LimitToko), lib/promo-ui (rupiah).
 * Main Functions: LANGKAH, labelAlur, urlKunjungan, urlOrderKunjungan, TeksLimit, bacaLimit, bacaKredit.
 * Side Effects: Tidak ada.
 */
import { rupiah } from "@/lib/promo-ui";
import { MERCHANDISING_AKTIF } from "@/lib/form-kontrol/constants";
import { sisaLimit, type LimitToko } from "@/lib/form-kontrol/order-kunjungan";
import type { KreditToko } from "@/lib/kredit/aturan";

/** Langkah kunjungan. Order hanya untuk hasil ORDER yang barangnya diinput di web (INPUT_WEB_JKS); selain itu selesai di Hasil kunjungan. */
export const LANGKAH = ["Check-in", "Stok", "Telepon toko", "Item super", "Hasil kunjungan", "Order", "Merchandising", "Check-out"] as const;
export const L = { checkin: 0, stok: 1, telepon: 2, super: 3, status: 4, order: 5, merch: 6, checkout: 7, selesai: 8 } as const;
/** Label di baris langkah: kata "kunjungan" terlalu lebar bila enam langkah berjajar di ponsel; nama lengkapnya tetap di teks "Langkah n dari m". */
export const labelAlur = (label: string) => (label === LANGKAH[L.status] ? "Hasil" : label);
/** Langkah yang tampil di halaman order (owner 16 Nov 2026: Merchandising nonaktif = tidak tampil; Telepon toko hanya di kunjungan pertama); indeks L tetap. */
export const LANGKAH_TAMPIL = LANGKAH.filter((_, i) => (MERCHANDISING_AKTIF || i !== L.merch) && i !== L.telepon);
/** Langkah sesudah Order kunjungan (teks tombol/penjelasan halaman order). */
export const SESUDAH_ORDER = MERCHANDISING_AKTIF ? "Merchandising" : "check-out";

type Kunci = { custCode: string; salesCode: string; principle: string; date: string };
const q = (k: Kunci) => new URLSearchParams({ salesCode: k.salesCode, principle: k.principle, date: k.date });
export const urlKunjungan = (k: Kunci) => `/form-kontrol/visit/${encodeURIComponent(k.custCode)}?${q(k)}`;
export const urlOrderKunjungan = (k: Kunci) => `/form-kontrol/visit/${encodeURIComponent(k.custCode)}/order?${q(k)}`;

/** Kredit toko dari GET visit; null = tidak diketahui (server lama, toko belum pelanggan). */
export function bacaKredit(v: unknown): KreditToko | null {
    const k = v as KreditToko | null;
    return k && typeof k.tahan === "boolean" && typeof k.teks === "string" ? k : null;
}
/** `limit` GET visit -> LimitToko; bentuk lain / null = tidak diketahui. */
export function bacaLimit(v: unknown): LimitToko | null {
    const o = v as { limit?: unknown; piutang?: unknown } | null;
    if (!o || typeof o !== "object") return null;
    const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() && Number.isFinite(Number(x)) ? Number(x) : null);
    return { limit: n(o.limit), piutang: n(o.piutang) };
}

/** "Rp 5.000.000 · sisa Rp 900.000" (sisa negatif = "lewat"), atau "Tidak diatur di Accurate". Warna peringatan hanya bila lewat limit. */
export function TeksLimit({ l }: { l: LimitToko }) {
    const sisa = sisaLimit(l);
    if (l.limit === null || sisa === null) return <span>Tidak diatur di Accurate</span>;
    return (
        <span className="fi-tnum">
            {rupiah(l.limit)} · {sisa < 0 ? <b style={{ color: "var(--neg)" }}>lewat {rupiah(-sisa)}</b> : <>sisa <b>{rupiah(sisa)}</b></>}
        </span>
    );
}
