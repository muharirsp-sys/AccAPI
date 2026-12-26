/*
 * Tujuan: Salinan untuk layar Kas dan Bank: saldo buku akun kas dan bank, faktur pembelian, dan pembayaran pembelian dari Accurate; pengajuan pembayaran dari layar Pembayaran (FastAPI);
 *   dan pelunasan toko yang pembacaannya pernah terputus. Yang gagal dibaca membiarkan salinan lama apa adanya.
 * Caller: ./jadwal, app/api/internal/faktur-pembelian (simpanUtang: status faktur yang sudah dibaca tiap 30 menit untuk Pembayaran). Uji: ./kas-pg.test.ts.
 * Dependensi: lib/accurate-baca, lib/pembayaran/faktur-pembelian, lib/kasir/baca-pelunasan, FastAPI GET /payments/kas/pengajuan (X-Cron-Secret).
 * Main Functions: bacaSaldo, bacaUtang, simpanUtang, bacaBayar, bacaAjuan, lengkapiPelunasan. Side Effects: HTTP GET Accurate; tulis kas_saldo, kas_utang, kas_bayar, kas_ajuan, kasir_pelunasan*. Tidak menulis ke Accurate.
 */
import { sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { kasAjuan, kasBayar, kasSaldo, kasUtang } from "@/db/schema";
import { daftar, giliran, hariIniWita, type Obj } from "@/lib/accurate-baca";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { bacaPelunasanHari, bawaan } from "@/lib/kasir/baca-pelunasan";
import { bacaStatusFaktur, keIso, type FakturStatus } from "@/lib/pembayaran/faktur-pembelian";
import type { AccurateCredentials } from "@/lib/sync";

const teks = (o: unknown, k: string) => String((o as Obj | null)?.[k] ?? "").trim(), rapi = (n: number) => Math.round(n * 100) / 100;
/** Seluruh isi diganti dalam satu transaksi, jadi layar tidak pernah melihat daftar yang setengah terisi. Bacaan yang lebih lama tidak menimpa yang lebih baru. */
async function ganti<T extends PgTable>(tabel: T, nama: string, rows: readonly T["$inferInsert"][], pada: Date): Promise<number> {
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${nama}))`);
        if ((await tx.execute(sql`SELECT 1 FROM ${tabel} WHERE dibaca_pada > ${pada.toISOString()}::timestamptz LIMIT 1`)).rows.length) return 0;
        await tx.execute(sql`DELETE FROM ${tabel}`);
        for (let i = 0; i < rows.length; i += 1000) await tx.insert(tabel).values(rows.slice(i, i + 1000) as T["$inferInsert"][]);
        return rows.length;
    });
}

/** Saldo buku semua akun kas dan bank yang aktif, satu baris per akun per hari. */
export async function bacaSaldo(creds: AccurateCredentials): Promise<number> {
    const pada = new Date(), tanggal = hariIniWita();
    const rows = (await daftar(creds, "/glaccount/list.do", { fields: "id,no,name,balance,suspended", "filter.accountType.op": "EQUAL", "filter.accountType.val[0]": "CASH_BANK", "filter.leafOnly": "true" }))
        .filter((r) => r.suspended !== true && teks(r, "no") && typeof r.balance === "number").map((r) => ({ tanggal, akun: teks(r, "no"), nama: teks(r, "name") || teks(r, "no"), saldo: rapi(r.balance as number), dibacaPada: pada }));
    if (rows.length) await db.insert(kasSaldo).values(rows).onConflictDoUpdate({ target: [kasSaldo.tanggal, kasSaldo.akun], set: { nama: sql`excluded.nama`, saldo: sql`excluded.saldo`, dibacaPada: sql`excluded.dibaca_pada` } });
    return rows.length;
}

/** Yang belum lunas, retur ke pemasok yang belum dipotongkan (sisanya minus), dan semua faktur 400 hari terakhir (untuk jangka bayar pemasok). */
export function simpanUtang(faktur: readonly FakturStatus[], pada: Date): Promise<number> {
    const sejak = tambahHari(hariIniWita(), -400);
    return ganti(kasUtang, "kas_utang", faktur.filter((f) => f.status !== "draf" && Number(f.id) > 0 && f.tanggal && (Math.abs(f.sisa) > 0.5 || f.tanggal >= sejak))
        .map((f) => ({ id: Number(f.id), nomor: f.number, tanggal: f.tanggal, jatuhTempo: f.jatuhTempo || f.tanggal, pemasok: f.vendorName.trim(), nilai: rapi(f.total), sisa: rapi(f.sisa), dibacaPada: pada })), pada);
}
export async function bacaUtang(creds: AccurateCredentials): Promise<number> { const pada = new Date(); return simpanUtang(await bacaStatusFaktur(creds, { semua: true }), pada); }

/** Nomor pembayaran selalu diawali nomor akunnya; dipakai bila Accurate tidak menyertakan akunnya. */
export async function bacaBayar(creds: AccurateCredentials): Promise<number> {
    const pada = new Date(), rows = await daftar(creds, "/purchase-payment/list.do", { fields: "id,number,transDate,totalPayment,bank,vendor" });
    return ganti(kasBayar, "kas_bayar", rows.flatMap((r) => { const tanggal = keIso(r.transDate), nilai = r.totalPayment, nomor = teks(r, "number"); return tanggal && typeof nilai === "number" ? [{ id: Number(r.id), nomor, tanggal, akun: teks(r.bank, "no") || (/^(\d{4,})\./.exec(nomor)?.[1] ?? ""), pemasok: teks(r.vendor, "name"), nilai: rapi(nilai), dibacaPada: pada }] : []; }), pada);
}

const BACKEND = process.env.FASTAPI_BASE_URL || process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";
type Ajuan = { id: string; nomor: string; jenis: string; principal: string; tanggal: string; nilai: number; ditransfer: boolean; sppd: string; bayar_nomor: string; dibukukan?: boolean; muka?: boolean };
export async function bacaAjuan(): Promise<number> {
    const pada = new Date(), sejak = tambahHari(hariIniWita(), -120);
    const r = await fetch(`${BACKEND}/payments/kas/pengajuan?sejak=${sejak}`, { headers: { "X-Cron-Secret": process.env.CRON_SECRET ?? "" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const d = await r.json().catch(() => null) as { ok?: boolean; pengajuan?: Ajuan[] } | null;
    if (!r.ok || d?.ok !== true || !Array.isArray(d.pengajuan)) throw new Error(`pengajuan pembayaran: HTTP ${r.status}`);
    return ganti(kasAjuan, "kas_ajuan", d.pengajuan.filter((x) => x.id && x.tanggal && x.nilai >= 0).map(({ bayar_nomor, ...x }) => ({ ...x, nilai: rapi(x.nilai), bayarNomor: bayar_nomor, dibukukan: x.dibukukan === true || bayar_nomor !== "", muka: x.muka === true, dibacaPada: pada })), pada);
}

/**
 * Tanggal pelunasan yang pembacaannya terputus (batas permintaan Accurate) dilanjutkan sampai lengkap, terbaru lebih dulu. Cron Kasir hanya mengulang 16 hari terakhir, jadi yang lebih lama tertinggal
 * dan perkiraan penerimaan kehilangan contohnya. Satu permintaan dalam satu waktu, di bawah jatah bersama `giliran`. Dua hari terakhir milik cron Kasir.
 */
export async function lengkapiPelunasan(maksPutaran = 6): Promise<{ tanggal: string; lengkap: boolean } | null> {
    const { rows: [t] } = await db.execute(sql`SELECT tanggal::text AS tanggal FROM kasir_pelunasan_baca WHERE status IN ('gagal', 'sebagian') AND coalesce(sebab, '') IN ('', 'batas_laju', 'accurate_5xx', 'jaringan', 'tidak_pasti')
        AND tanggal < ${tambahHari(hariIniWita(), -1)}::date AND mulai_pada < now() - interval '20 minutes' ORDER BY tanggal DESC LIMIT 1`);
    if (!t) return null;
    const tanggal = String(t.tanggal), deps = { ...bawaan, fetch: async (url: string, init: RequestInit) => { await giliran(); return bawaan.fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }); } };
    for (let i = 0; i < maksPutaran; i++) {
        const h = await bacaPelunasanHari({ tanggal, pemicu: "cron", konkurensi: 1 }, deps);
        if (h.jenis !== "selesai") return { tanggal, lengkap: h.jenis === "jeda_lengkap" };
        if (h.status.status === "lengkap") return { tanggal, lengkap: true };
        if (h.status.status === "gagal") break;
    }
    return { tanggal, lengkap: false };
}
