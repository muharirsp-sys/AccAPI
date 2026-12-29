/*
 * Tujuan: Pintu ke pelanggan Accurate untuk toko baru (owner 29 Des 2026): mencari dan membaca pelanggan langsung, menulis SATU pelanggan, lalu memperbarui
 *   salinannya di `customer`. Memakai sesi sistem (sama dengan sinkron), jadi Sales, Tax, dan Admin tidak perlu masuk Accurate sendiri.
 * Caller: ./cek.ts, ./daftar.ts. Dependensi: lib/gt-hitlist-npl (sesiSistemBatas), lib/accurate-forward, lib/accurate-session, lib/sync (upsertMasterById).
 * Main Functions: bukaAccurate, ringkasJawaban, tidakTerbaca. Side Effects: `kirim` menulis customer/save.do; `segarkan` menulis tabel customer.
 *
 * DATA PRIBADI: jawaban Accurate memuat NIK. ringkasJawaban hanya meneruskan status, pesan, id, dan kode, dengan angka panjang disamarkan, karena teksnya disimpan
 * di accurate_write_attempt.
 */
import { bacaAccurate, forwardAccurate } from "@/lib/accurate-forward";
import { redactAccurateSecrets } from "@/lib/accurate-redact";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { sesiSistemBatas } from "@/lib/gt-hitlist-npl";
import type { GalatOrder } from "@/lib/order-cabang";
import { upsertMasterById } from "@/lib/sync";

export type PelangganTemuan = { id: number; customerNo: string; name: string; hp: string };
export type Accurate = {
    /** Id database Accurate yang terbuka; ikut dicatat pada tiap kiriman. */
    db: string;
    cari(kata: string): Promise<PelangganTemuan[]>;
    cariNik(nik: string): Promise<PelangganTemuan[]>;
    rinci(id: number): Promise<Record<string, unknown> | null>;
    kirim(payload: unknown): Promise<{ status: number; text: string }>;
    segarkan(id: number): Promise<void>;
};

export class AccurateTidakTerbaca extends Error {}
/** Untuk .catch: Accurate yang tidak menjawab saat dibaca menjadi 503 berkalimat; kesalahan lain diteruskan. */
export function tidakTerbaca(e: unknown): { galat: GalatOrder } {
    if (!(e instanceof AccurateTidakTerbaca)) throw e;
    return { galat: { status: 503, kode: "ACCURATE_TIDAK_TERBACA", error: "Accurate sedang tidak menjawab. Coba lagi sebentar lagi." } };
}

/** Jawaban customer/save.do tanpa data pribadi: {s, d bila ditolak, r:{id, number}}. Bukan JSON = 200 huruf pertama yang sudah disamarkan. */
export function ringkasJawaban(text: string): string {
    const samar = (s: string) => redactAccurateSecrets(s).replace(/\d{10,}/g, "[disamarkan]");
    let j: { s?: unknown; d?: unknown; r?: { id?: unknown; customerNo?: unknown; number?: unknown } | null };
    try { j = JSON.parse(text); } catch { return samar(text.slice(0, 200)); }
    if (!j || typeof j !== "object") return samar(text.slice(0, 200));
    // `d` hanya untuk penolakan: larik pesan pada jawaban berhasil terbaca sebagai daftar dokumen oleh classifyBulkSaveResponse.
    return samar(JSON.stringify({ s: j.s, d: j.s !== true && (typeof j.d === "string" || Array.isArray(j.d)) ? j.d : undefined, ...(j.r?.id ? { r: { id: j.r.id, number: String(j.r.customerNo ?? j.r.number ?? "") } } : {}) }));
}

/** Teks = sebab Accurate tidak bisa dibuka (sesi habis, database lain). */
export async function bukaAccurate(): Promise<Accurate | string> {
    const dbId = String(process.env.ACCURATE_INVOICE_DB_ID ?? "").trim();
    if (!dbId) return "database Accurate belum ditetapkan di server";
    const target = await sesiSistemBatas(dbId);
    if (typeof target === "string") return target;
    const asli = bacaAccurate(target), baca: typeof asli = (...isi) => asli(...isi).catch((e: unknown) => { throw new AccurateTidakTerbaca(e instanceof Error ? e.message : "galat"); });
    const daftar = async (filter: Record<string, unknown>) => {
        const r = await baca("/api/customer/list.do", "GET", { fields: "id,customerNo,name,mobilePhone", ...filter, "sp.pageSize": 100 });
        if (r?.s !== true || !Array.isArray(r.d)) throw new AccurateTidakTerbaca("customer/list.do gagal");
        return (r.d as Record<string, unknown>[]).map((x) => ({ id: Number(x.id), customerNo: String(x.customerNo ?? "").trim().toUpperCase(), name: String(x.name ?? ""), hp: String(x.mobilePhone ?? "") }));
    };
    return {
        db: dbId,
        cari: (kata) => daftar({ "filter.keywords.op": "CONTAIN", "filter.keywords.val[0]": kata }),
        cariNik: (nik) => daftar({ "filter.npwpNo.op": "EQUAL", "filter.npwpNo.val[0]": nik }),
        rinci: async (id) => { const r = await baca("/api/customer/detail.do", "GET", { id }); return r?.s === true && r.d && typeof r.d === "object" ? r.d as Record<string, unknown> : null; },
        kirim: async (payload) => { const r = await forwardAccurate(target, "/api/customer/save.do", "POST", payload); return { status: r.status, text: ringkasJawaban(r.text) }; },
        segarkan: async (id) => { const s = await resolveSyncCredentials(); if (!s.creds) throw new Error(s.error); await upsertMasterById("customer", id, s.creds, "toko-baru"); },
    };
}
