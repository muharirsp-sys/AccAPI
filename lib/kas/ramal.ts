/*
 * Tujuan: Perkiraan penerimaan dari kebiasaan bayar tiap toko (owner Q309), kebiasaannya sendiri, dan catatan modal kerja per divisi (Q313), dihitung di belakang layar dari salinan Accurate.
 *   Umur faktur saat dibayar dikumpulkan per toko (minimal MIN_FAKTUR pelunasan, selain itu memakai divisinya). Tagihan yang sudah berumur a hanya dibagi ke umur yang lebih tua dari a.
 *   Tagihan yang lebih tua daripada semua kebiasaan tidak diperkirakan, dan jumlahnya disebut di layar. Uji 26 Des 2026 dengan pelunasan nyata: jumlah 4 minggu meleset -7% dan +6%, satu minggu bisa -31% sampai +53% karena toko besar membayar sekaligus. Layar menampilkan ketepatannya sendiri.
 * Caller: ./jadwal, ./db. Uji: ./ramal.test.ts, ./kas-pg.test.ts. Dependensi: lib/db, lib/form-kontrol/saran-stok (tanggal).
 * Main Functions: susunRamal, hitungRamal, hitungKebiasaan, hitungModal. Side Effects: tulis kas_ramal, kas_kebiasaan, kas_modal, app_setting('kas_ramal').
 */
import { sql } from "drizzle-orm";
import { appSetting, kasRamal } from "@/db/schema";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { BATAS } from "./aturan";

/** Pelunasan sebelum ini belum tersimpan di sini. */
export const PELUNASAN_MULAI = "2026-10-10";
export const MIN_FAKTUR = 5;
/** Penjualan berikutnya dari rata-rata 90 hari, sama panjangnya dengan pembelian berikutnya (./db), supaya masuk dan keluar jangka panjang sebanding. */
const UMUR_MAKS = 150, JUAL_HARI = 90, BESAR = 10, SIMPAN_HARI = 120;
/** Satu toko memakai beberapa kode pelanggan, satu per divisi ("C-ABC001-HZ"). */
export const tokoSql = (k: ReturnType<typeof sql>) => sql`regexp_replace(upper(btrim(${k})), '^(.+-.+)-[^-]+$', '\\1')`;
/** Faktur penjualan; cabang kosong = divisinya belum terbaca. */
const fakturSql = sql`SELECT id, customer_no AS k, coalesce(nullif(upper(btrim(cabang_faktur)), ''), '?') AS c, to_date(trans_date, 'DD/MM/YYYY') AS t, to_date(nullif(due_date, ''), 'DD/MM/YYYY') AS jt,
    coalesce(total_amount, 0)::numeric AS v, greatest(coalesce(outstanding, 0), 0)::numeric AS o, customer_name AS nama FROM sales_invoice WHERE trans_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'`;
/** Uang yang benar diterima per faktur (retur dan potongan bukan uang). Giro dihitung pada tanggal cairnya; `r` = tanggal dicatat. */
const bayarSql = sql`SELECT CASE WHEN p.metode = 'BANK_CHEQUE' THEN coalesce(p.cheque_date, p.tanggal) ELSE p.tanggal END AS d, p.tanggal AS r, x.faktur_id AS id, x.invoice_payment AS v
    FROM kasir_pelunasan_faktur x JOIN kasir_pelunasan p USING (database_id, pelunasan_id) WHERE p.metode <> 'OTHERS' AND p.tanggal >= ${PELUNASAN_MULAI}::date AND x.invoice_payment > 0`;

/** j: 'umur' = uang diterima pada umur n hari, 'buka' = tagihan berumur n hari (`sisa` = hari menuju jatuh tempo, null = sudah lewat), 'jual' = penjualan per hari. `kunci` = kode pelanggan, atau C:<divisi>. */
export type Baris = { j: "umur" | "buka" | "jual"; kunci: string; toko: string; n: number; sisa: number | null; v: number; f: number };
export type HariRamal = { siapa: string; hari: string; lama: number; tepat: number; baru: number };
export type Ramal = { hari: HariRamal[]; takFaktur: number; takNilai: number };
/** Tidak ada penerimaan di hari Minggu (7 dari 50.000 pelunasan), jadi bagian hari Minggu pindah ke Senin. */
export function susunRamal(rows: readonly Baris[], dasar: string): Ramal {
    const umur = new Map<string, { n: number; v: number; /** Jumlah untuk umur ini dan yang lebih tua. */ ekor: number }[]>();
    for (const r of rows) if (r.j === "umur") { const a = umur.get(r.kunci) ?? []; a.push({ n: r.n, v: r.v, ekor: 0 }); umur.set(r.kunci, a); }
    for (const a of umur.values()) { a.sort((x, y) => y.n - x.n); let t = 0; for (const x of a) { t += x.v; x.ekor = t; } a.reverse(); }
    const minggu = new Date(`${dasar}T00:00:00Z`).getUTCDay(), geser = (i: number) => ((minggu + i) % 7 === 0 ? i + 1 : i), per = new Map<string, Record<"lama" | "tepat" | "baru", number>[]>();
    const tambah = (siapa: string, i: number, kolom: "lama" | "tepat" | "baru", v: number) => {
        const k = geser(i);
        if (k < 1 || k > BATAS.ramal || !v) return;
        let a = per.get(siapa);
        if (!a) { a = Array.from({ length: BATAS.ramal + 1 }, () => ({ lama: 0, tepat: 0, baru: 0 })); per.set(siapa, a); }
        a[k][kolom] += v;
    };
    const bagi = rows.filter((r) => r.j === "buka").map((r) => ({ r, lanjut: (umur.get(r.kunci) ?? []).filter((x) => x.n > r.n) })), terkira = bagi.filter((b) => b.lanjut.length), tak = bagi.filter((b) => !b.lanjut.length);
    const perToko = new Map<string, number>();
    for (const { r } of terkira) perToko.set(r.toko, (perToko.get(r.toko) ?? 0) + r.v);
    const besar = new Set([...perToko].sort((a, b) => b[1] - a[1]).slice(0, BESAR).map(([t]) => t));
    for (const { r, lanjut } of terkira) {
        for (const x of lanjut) {
            const v = (r.v * x.v) / lanjut[0].ekor, i = x.n - r.n;
            tambah("", i, "lama", v);
            if (r.sisa === null) tambah("", i, "tepat", v);
            if (besar.has(r.toko)) { tambah(r.toko, i, "lama", v); tambah(r.toko, i, "tepat", v); }
        }
        if (r.sisa !== null) tambah("", r.sisa, "tepat", r.v);
    }
    // Penjualan tiap hari berikutnya dibayar menurut sebaran umur yang sama: pada hari ke-n sudah terkumpul semua umur di bawah n.
    const baru = new Array<number>(BATAS.ramal + 1).fill(0);
    for (const r of rows) if (r.j === "jual") { const a = umur.get(r.kunci); if (a) for (const x of a) if (x.n < baru.length) baru[x.n] += (r.v * x.v) / a[0].ekor; }
    let kumpul = 0;
    for (let n = 1; n <= BATAS.ramal; n++) { kumpul += baru[n - 1]; tambah("", n, "baru", kumpul); }
    return { hari: [...per].flatMap(([siapa, a]) => a.flatMap((h, i) => (h.lama || h.tepat || h.baru ? [{ siapa, hari: tambahHari(dasar, i), ...h }] : []))), takFaktur: tak.reduce((t, b) => t + b.r.f, 0), takNilai: tak.reduce((t, b) => t + b.r.v, 0) };
}
/** `bersih` = bagian penjualan yang akhirnya menjadi uang; sisanya retur dan potongan. Hanya untuk penjualan berikutnya: tagihan yang sudah ada sudah dipotong returnya.
 *  Hanya menjumlahkan; pembagiannya di susunRamal (di SQL makan 35-60 detik pada 306.000 faktur). */
export const ramalSql = (dasar: string) => sql`WITH f AS MATERIALIZED (${fakturSql}), p AS MATERIALIZED (${bayarSql}),
    h AS MATERIALIZED (SELECT f.k, f.c, least(p.d - f.t, ${UMUR_MAKS}) AS u, sum(p.v) AS v, count(*) AS n FROM p JOIN f USING (id) WHERE p.d <= ${dasar}::date AND p.d >= f.t GROUP BY 1, 2, 3),
    cukup AS MATERIALIZED (SELECT k FROM h GROUP BY k HAVING sum(n) >= ${MIN_FAKTUR}),
    sesudah AS MATERIALIZED (SELECT id, sum(v) AS v FROM p WHERE r > ${dasar}::date GROUP BY id),
    g AS MATERIALIZED (SELECT f.*, CASE WHEN q.k IS NOT NULL THEN f.k ELSE 'C:' || f.c END AS kunci FROM f LEFT JOIN cukup q ON q.k = f.k WHERE f.t <= ${dasar}::date),
    bersih AS MATERIALIZED (SELECT coalesce(1 - sum(greatest(g.v - g.o - coalesce(s.v, 0), 0)) / nullif(sum(g.v), 0), 1) AS uang FROM g LEFT JOIN (SELECT id, sum(v) AS v FROM p GROUP BY id) s USING (id) WHERE g.t >= ${PELUNASAN_MULAI}::date AND g.t BETWEEN ${dasar}::date - 90 AND ${dasar}::date - 30)
    SELECT j, kunci, toko, n::int AS n, sisa::int AS sisa, v::float8 AS v, f::int AS f FROM (
        SELECT 'umur' AS j, k AS kunci, '' AS toko, u AS n, NULL::int AS sisa, sum(v) AS v, 0 AS f FROM h JOIN cukup USING (k) GROUP BY k, u UNION ALL SELECT 'umur', 'C:' || c, '', u, NULL, sum(v), 0 FROM h GROUP BY c, u
        UNION ALL SELECT 'buka', g.kunci, ${tokoSql(sql`g.k`)}, ${dasar}::date - g.t, CASE WHEN g.jt > ${dasar}::date THEN g.jt - ${dasar}::date END, sum(g.o + coalesce(s.v, 0)), count(*) FROM g LEFT JOIN sesudah s USING (id) WHERE g.o > 0 OR s.v IS NOT NULL GROUP BY 2, 3, 4, 5
        UNION ALL SELECT 'jual', kunci, '', 0, NULL, sum(v) / ${JUAL_HARI} * (SELECT uang FROM bersih), 0 FROM g WHERE t > ${dasar}::date - ${JUAL_HARI}::int GROUP BY kunci) x`;
/** Yang tidak ikut diperkirakan, dan kapan dihitung. */
export type InfoRamal = { dasar: string; pada: string; takFaktur: number; takNilai: number };
export const KUNCI_RAMAL = "kas_ramal";
/** `kini` = false: hanya untuk dibandingkan dengan kenyataan, tidak menggantikan keterangan perkiraan yang sedang dipakai. */
export async function hitungRamal(dasar: string, kini = true): Promise<InfoRamal> {
    // JIT memakan sepertiga waktunya untuk kueri yang hanya jalan sekali sejam.
    const rows = await db.transaction(async (tx) => { await tx.execute(sql`SET LOCAL jit = off`); return (await tx.execute(ramalSql(dasar))).rows as Baris[]; });
    const { hari: hasil, takFaktur, takNilai } = susunRamal(rows, dasar), pada = new Date(), info: InfoRamal = { dasar, pada: pada.toISOString(), takFaktur, takNilai };
    await db.transaction(async (tx) => {
        await tx.execute(sql`DELETE FROM kas_ramal WHERE dasar = ${dasar}::date OR dasar < ${dasar}::date - ${SIMPAN_HARI}::int`);
        for (let i = 0; i < hasil.length; i += 1000) await tx.insert(kasRamal).values(hasil.slice(i, i + 1000).map((h) => ({ ...h, dasar, lama: Math.round(h.lama), tepat: Math.round(h.tepat), baru: Math.round(h.baru) })));
        const isi = { value: JSON.stringify(info), updatedBy: "jadwal", updatedAt: pada };
        if (kini) await tx.insert(appSetting).values({ key: KUNCI_RAMAL, ...isi }).onConflictDoUpdate({ target: appSetting.key, set: isi });
    });
    return info;
}

/** Umur faktur saat dibayar (hari) tiap kode pelanggan, dan hari lewat jatuh tempo yang biasa. */
export async function hitungKebiasaan(dasar: string): Promise<number> {
    return db.transaction(async (tx) => {
        await tx.execute(sql`DELETE FROM kas_kebiasaan`);
        const r = await tx.execute(sql`WITH f AS MATERIALIZED (${fakturSql}), p AS MATERIALIZED (${bayarSql})
            INSERT INTO kas_kebiasaan (customer_no, faktur, umur_awal, umur, umur_akhir, lewat, dihitung_pada)
            SELECT f.k, count(DISTINCT f.id), percentile_disc(0.1) WITHIN GROUP (ORDER BY p.d - f.t), percentile_disc(0.5) WITHIN GROUP (ORDER BY p.d - f.t), percentile_disc(0.9) WITHIN GROUP (ORDER BY p.d - f.t),
                percentile_disc(0.5) WITHIN GROUP (ORDER BY p.d - coalesce(f.jt, f.t)), now() FROM p JOIN f USING (id) WHERE p.d <= ${dasar}::date AND p.d >= f.t AND f.k IS NOT NULL GROUP BY f.k HAVING count(DISTINCT f.id) >= ${MIN_FAKTUR}`);
        return r.rowCount ?? 0;
    });
}

/**
 * Posisi modal kerja per divisi sampai `dasar`, disimpan per bulan (bulan berjalan terus diperbarui). Piutang, penjualan, utang, dan pembelian termasuk PPN; persediaan dan pokok sebelum PPN,
 * jadi tiap umur membandingkan dua angka yang sama dasarnya. Persediaan memakai harga beli LPB terakhir; barang tanpa harga LPB tidak ikut di kedua sisinya.
 */
export async function hitungModal(dasar: string): Promise<number> {
    return db.transaction(async (tx) => {
        const bulan = dasar.slice(0, 7);
        await tx.execute(sql`DELETE FROM kas_modal WHERE bulan = ${bulan}`);
        const r = await tx.execute(sql`WITH f AS MATERIALIZED (${fakturSql}), sejak AS (SELECT ${dasar}::date - 90 AS d),
            harga AS (SELECT DISTINCT ON (item_no) item_no, harga FROM gudang_lpb WHERE harga > 0 ORDER BY item_no, tanggal DESC, lpb_id DESC),
            barang AS (SELECT i.no, upper(btrim(b.name)) AS divisi, h.harga, greatest(coalesce(i.quantity, 0), 0)::numeric + coalesce((SELECT sum(greatest(g.jumlah, 0)) FROM gudang_stok g WHERE g.item_no = i.no), 0) AS stok
                FROM item i JOIN branch b ON b.id = i.branch_id JOIN harga h ON h.item_no = i.no),
            jual AS (SELECT item_no, sum(qty) AS qty FROM omzet_barang_hari, sejak WHERE tanggal > sejak.d AND tanggal <= ${dasar}::date GROUP BY 1),
            lpb AS (SELECT DISTINCT ON (lpb_id) lpb_id AS id, upper(btrim(divisi)) AS divisi FROM gudang_lpb WHERE btrim(divisi) <> ''),
            pemasok AS (SELECT DISTINCT ON (pemasok) pemasok, upper(btrim(divisi)) AS divisi FROM gudang_lpb WHERE btrim(divisi) <> '' GROUP BY 1, 2 ORDER BY 1, count(DISTINCT lpb_id) DESC),
            u AS (SELECT coalesce(l.divisi, p.divisi, '?') AS divisi, a.sisa, a.nilai, a.tanggal, a.jatuh_tempo FROM kas_utang a LEFT JOIN lpb l USING (id) LEFT JOIN pemasok p USING (pemasok)),
            isi AS (SELECT c AS divisi, sum(o) AS piutang, sum(v) FILTER (WHERE t > sejak.d AND t <= ${dasar}::date) AS penjualan, 0 AS persediaan, 0 AS pokok, 0 AS utang, 0 AS pembelian FROM f, sejak GROUP BY 1
                UNION ALL SELECT b.divisi, 0, 0, sum(b.stok * b.harga), sum(coalesce(j.qty, 0) * b.harga), 0, 0 FROM barang b LEFT JOIN jual j ON j.item_no = b.no GROUP BY 1
                UNION ALL SELECT u.divisi, 0, 0, 0, 0, sum(greatest(u.sisa, 0)) FILTER (WHERE u.jatuh_tempo >= ${dasar}::date - ${BATAS.utangLama}::int), sum(u.nilai) FILTER (WHERE u.tanggal > sejak.d AND u.tanggal <= ${dasar}::date) FROM u, sejak GROUP BY 1)
            INSERT INTO kas_modal (bulan, divisi, piutang, penjualan, persediaan, pokok, utang, pembelian, dihitung_pada)
            SELECT ${bulan}, divisi, coalesce(sum(piutang), 0), coalesce(sum(penjualan), 0), coalesce(sum(persediaan), 0), coalesce(sum(pokok), 0), coalesce(sum(utang), 0), coalesce(sum(pembelian), 0), now() FROM isi GROUP BY divisi
            HAVING coalesce(sum(piutang), 0) + coalesce(sum(penjualan), 0) + coalesce(sum(persediaan), 0) + coalesce(sum(utang), 0) + coalesce(sum(pembelian), 0) > 0`);
        return r.rowCount ?? 0;
    });
}
