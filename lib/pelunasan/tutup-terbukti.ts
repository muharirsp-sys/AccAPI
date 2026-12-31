/*
 * Tujuan: menutup sendiri pelunasan TIDAK PASTI yang terbukti sudah masuk Accurate (audit 31 Des 2026, pilihan pemilik): satu penerimaan di
 *   salinan Accurate bertanggal sama, dengan himpunan faktur yang sama persis dan nilai tiap faktur yang sama. Hanya ke arah SUCCESS
 *   ("terposting"); tidak pernah menetapkan "tidak ada", karena itu membuka kirim ulang. Yang meragukan dibiarkan untuk Finance.
 * Caller: app/api/cron/kasir-pelunasan/route.ts, sesudah salinan disegarkan. Uji: ./tutup-terbukti.test.ts, ./tutup-terbukti-pg.test.ts.
 * Dependensi: lib/idempotency-resolve (bolehDiselesaikan, tetapkanPelunasan), ./pratinjau-ganda (normFaktur), tabel kasir_pelunasan(+_faktur, _baca), idempotency_log, idempotency_override,
 *   idempotency_resolution. Main Functions: nettoDariKunci, samaPersis, mungkinMilik (murni), tutupTerbukti.
 * Side Effects: SELECT, lalu per baris yang terbukti satu transaksi UPDATE idempotency_log + INSERT idempotency_resolution. TANPA panggilan ke Accurate.
 */
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { bolehDiselesaikan, tetapkanPelunasan } from "@/lib/idempotency-resolve";
import { normFaktur } from "./pratinjau-ganda.ts";

/** Pelaku di jejak idempotency_resolution. */
export const PELAKU_SISTEM = "sistem";
/** Beda per faktur yang masih dianggap sama: pecahan rupiah hasil pembulatan Accurate, bukan nominal lain. */
const PECAHAN = 1;

type Kunci = { key: string; customerNo: string | null; transDate: string | null; amount: number | null };
export type Penerimaan = { nomor: string; faktur: { no: string | null; nilai: number }[] };

/**
 * Uang bersih per faktur (bayar dikurangi potongan = `invoicePayment` Accurate) dari sidik jari kunci. Baris retur dan selisih pembulatan
 * bernilai negatif memang ada, jadi tidak ditolak. null = tidak terurai pasti (pemisah di dalam catatan, angka rusak, jumlah ≠ `amount`).
 */
export function nettoDariKunci(r: Kunci): Map<string, number> | null {
    const awalan = `PAY_${String(r.customerNo ?? "").trim()}_${String(r.transDate ?? "").trim()}_`;
    if (!r.key.startsWith(awalan)) return null;
    const netto = new Map<string, number>();
    let jumlah = 0;
    for (const segmen of r.key.slice(awalan.length).split(";")) {
        const [no, bayarTeks, ...sisa] = segmen.split("|");
        const bayar = angka(bayarTeks);
        if (!no.trim() || bayar === null || sisa.length !== 1) return null;
        let potongan = 0;
        for (const item of sisa[0] ? sisa[0].split("&") : []) {
            const bagian = item.split(":"), n = angka(bagian[2]);
            if (bagian.length !== 3 || n === null) return null;
            potongan += n;
        }
        const k = normFaktur(no);
        netto.set(k, (netto.get(k) ?? 0) + bayar - potongan);
        jumlah += bayar + potongan;
    }
    return r.amount !== null && Math.abs(jumlah - r.amount) < 0.005 ? netto : null;
}
const angka = (t: string | undefined) => (t?.trim() && Number.isFinite(Number(t)) ? Number(t) : null);

/** Himpunan faktur sama dan tiap faktur bernilai sama (selain pecahan rupiah). */
export function samaPersis(netto: ReadonlyMap<string, number>, p: Penerimaan): boolean {
    const nilai = new Map<string, number>();
    for (const f of p.faktur) nilai.set(normFaktur(f.no), (nilai.get(normFaktur(f.no)) ?? 0) + f.nilai);
    return netto.size > 0 && nilai.size === netto.size && [...netto].every(([no, n]) => Math.abs((nilai.get(no) ?? Infinity) - n) < PECAHAN);
}

type Baris = Kunci & { status: string; lockId: string | null; databaseId: string; updatedAt: Date | null; createdAt: Date | null; calon: Penerimaan[] };
type Lain = Kunci & { invoiceNo: string | null; databaseId: string | null };
const waktu = (v: unknown) => (v === null ? null : new Date(`${String(v)}Z`));

/**
 * Apakah penerimaan ini bisa saja milik kiriman lain. Yang terurai dibandingkan isinya; yang tidak terurai pasti dianggap mungkin bila menyentuh
 * faktur yang sama, karena "tidak terbaca" bukan bukti bahwa kiriman itu bukan pemiliknya.
 */
export function mungkinMilik(lain: Lain, p: Penerimaan): boolean {
    const netto = nettoDariKunci(lain);
    if (netto) return samaPersis(netto, p);
    const no = new Set(String(lain.invoiceNo ?? "").split(",").map(normFaktur));
    return p.faktur.some((f) => no.has(normFaktur(f.no)));
}

/**
 * Satu sapuan. Penerimaan calon dicari lewat faktur PERTAMA kiriman pada tanggal dan database yang sama (indeks database + tanggal), lalu isi
 * lengkapnya dibandingkan di sini. Hanya memakai salinan tanggal itu yang terbaca LENGKAP dan mulai dibaca sesudah kirimannya. Dibiarkan untuk
 * Finance bila: penerimaan yang cocok bukan tepat satu, penerimaan itu mungkin milik kiriman lain (mungkinMilik), nomornya sudah dipakai
 * menyelesaikan kiriman lain, atau kirimannya memang diizinkan dobel (satu penerimaan tidak membuktikan yang kedua sampai).
 * ponytail: baris yang tidak pernah terbukti dibandingkan lagi tiap putaran; jumlahnya kecil sesudah sapuan pertama.
 */
export async function tutupTerbukti(db: NodePgDatabase, now = new Date()): Promise<{ diperiksa: number; ditutup: number }> {
    // Tanggal dirakit dari angkanya (bukan to_date): satu baris bertanggal mustahil, mis. 31/02, tidak menggagalkan seluruh sapuan.
    const { rows } = await db.execute<Record<string, unknown>>(sql`WITH k AS MATERIALIZED (
            SELECT l.key, l.status, l."customerNo", l."transDate", l.amount, l."lockId", l."databaseId", l."updatedAt"::text AS u, l."createdAt"::text AS c, coalesce(l."updatedAt", l."createdAt") AT TIME ZONE 'UTC' AS kirim,
                make_date(substr(l."transDate", 7, 4)::int, substr(l."transDate", 4, 2)::int, 1) + substr(l."transDate", 1, 2)::int - 1 AS t, upper(btrim(split_part(l."invoiceNo", ',', 1))) AS no
            FROM idempotency_log l WHERE l.status IN ('UNKNOWN', 'SENDING', 'PROCESSING') AND l."databaseId" IS NOT NULL AND l."transDate" ~ '^(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])/20[0-9]{2}$'
                AND NOT EXISTS (SELECT 1 FROM idempotency_override o WHERE o.key = l.key AND o.action = 'allow_duplicate')),
        calon AS MATERIALIZED (SELECT DISTINCT k.key, p.database_id, p.pelunasan_id, p.nomor FROM k
            JOIN kasir_pelunasan_baca b ON b.database_id = k."databaseId" AND b.tanggal = k.t AND b.status = 'lengkap' AND b.mulai_pada >= k.kirim
            JOIN kasir_pelunasan p ON p.database_id = k."databaseId" AND p.tanggal = k.t
            JOIN kasir_pelunasan_faktur f ON f.database_id = p.database_id AND f.pelunasan_id = p.pelunasan_id AND upper(btrim(f.nomor_faktur)) = k.no
            WHERE to_char(k.t, 'DD/MM/YYYY') = k."transDate"),
        isi AS (SELECT c.key, c.pelunasan_id, jsonb_build_object('nomor', c.nomor, 'faktur', jsonb_agg(jsonb_build_object('no', f.nomor_faktur, 'nilai', f.invoice_payment))) AS penerimaan
            FROM calon c JOIN kasir_pelunasan_faktur f ON f.database_id = c.database_id AND f.pelunasan_id = c.pelunasan_id GROUP BY c.key, c.pelunasan_id, c.nomor)
        SELECT k.key, k.status, k."customerNo", k."transDate", k.amount, k."lockId", k."databaseId", k.u, k.c, jsonb_agg(isi.penerimaan) AS calon
        FROM k JOIN isi ON isi.key = k.key GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9`);
    const terbuka = rows.map((r) => ({ ...r, updatedAt: waktu(r.u), createdAt: waktu(r.c) }) as unknown as Baris);

    const bukti = terbuka.flatMap((baris) => {
        const netto = bolehDiselesaikan(baris, now) ? nettoDariKunci(baris) : null, sama = netto ? baris.calon.filter((p) => samaPersis(netto, p)) : [];
        return sama.length === 1 ? [{ baris, penerimaan: sama[0] }] : [];
    });
    if (!bukti.length) return { diperiksa: terbuka.length, ditutup: 0 };

    const teks = (x: readonly (string | null)[]) => sql.join([...new Set(x)].map((v) => sql`${v}`), sql`, `);
    const [dipakai, lain] = await Promise.all([
        db.execute<{ db: string; nomor: string }>(sql`SELECT DISTINCT database_id AS db, accurate_number AS nomor FROM idempotency_resolution WHERE decision = 'terposting' AND accurate_number IN (${teks(bukti.map((x) => x.penerimaan.nomor))})`),
        // Semua kiriman lain bertanggal sama yang mungkin sampai (hanya FAILED yang pasti tidak), termasuk yang lama tanpa catatan database.
        db.execute<Lain & Record<string, unknown>>(sql`SELECT key, "invoiceNo", "customerNo", "transDate", amount, "databaseId" FROM idempotency_log WHERE status <> 'FAILED' AND "transDate" IN (${teks(bukti.map((x) => x.baris.transDate))})`),
    ]);
    const terpakai = new Set(dipakai.rows.map((r) => `${r.db}|${r.nomor}`)), perTanggal = Map.groupBy(lain.rows, (r) => r.transDate);

    let ditutup = 0;
    for (const { baris, penerimaan } of bukti) {
        const pemilikLain = (perTanggal.get(baris.transDate) ?? []).some((x) => x.key !== baris.key && (x.databaseId === null || x.databaseId === baris.databaseId) && mungkinMilik(x, penerimaan));
        if (pemilikLain || terpakai.has(`${baris.databaseId}|${penerimaan.nomor}`)) continue;
        if (await tetapkanPelunasan(db, baris, { decision: "terposting", accurateNumber: penerimaan.nomor, databaseId: baris.databaseId, actor: PELAKU_SISTEM,
            checkedSource: "Salinan penerimaan Accurate di web", reason: "Ditutup sistem: tanggal, semua faktur, dan nilai tiap faktur sama dengan satu penerimaan di Accurate." }, now)) ditutup++;
    }
    return { diperiksa: terbuka.length, ditutup };
}
