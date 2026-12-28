// Tujuan: Isi `sales_invoice.cabang_faktur` (0051, Rekap Promo) untuk faktur yang tersimpan SEBELUM kolom itu ada. Sesudahnya lib/sync.ts mengisinya.
//   Tidak wajib untuk kebenaran: baris NULL dibaca Rekap Promo dari raw_data (lambat, hasil sama).
// Caller: IT Support sekali, SESUDAH image ber-0051 hidup, di luar jam sibuk. Di container frontend (tanpa tsx; Node 22 mengurai .ts):
//     docker cp scripts/backfill-cabang-faktur.mjs <frontend>:/app/scripts/
//     docker exec <frontend> mkdir -p /app/lib/supervisor-review
//     docker cp lib/supervisor-review/ringkas-faktur.ts <frontend>:/app/lib/supervisor-review/
//     docker exec <frontend> node --experimental-strip-types scripts/backfill-cabang-faktur.mjs --cek   (hitung saja)
//     docker exec <frontend> node --experimental-strip-types scripts/backfill-cabang-faktur.mjs
// Dependensi: pg, DATABASE_URL (tidak pernah dicetak), lib/supervisor-review/ringkas-faktur.ts (fungsi yang SAMA dengan sinkron).
// Main Functions: backfill. Side Effects: UPDATE cabang_faktur SAJA (synced_at dan kolom Supervisor Review tidak berubah -> feed delta dan
//   laporan lama tidak tersentuh). Idempoten dan bisa dihentikan kapan saja: hanya baris NULL, dari faktur terbaru, bertahap dengan jeda.
import pg from "pg";
import { pathToFileURL } from "node:url";
import * as modulRingkas from "../lib/supervisor-review/ringkas-faktur.ts";

// tsx memuat .ts sebagai CJS (ekspor di .default), node --experimental-strip-types sebagai ESM; fungsinya sama.
const { ringkasFaktur } = modulRingkas.default ?? modulRingkas;
const PER_AMBIL = 100; // ±60 KB teks per faktur ber-rincian -> ±6 MB per ambil

/** Kembali: { kosong, diisi, tanpaRincian }. `cek` = hanya menghitung baris NULL. */
export async function backfill(pool, { cek = false, jeda = 50, log = console.log } = {}) {
    const hasil = { kosong: (await pool.query(`SELECT count(*)::int n FROM sales_invoice WHERE cabang_faktur IS NULL`)).rows[0].n, diisi: 0, tanpaRincian: 0 };
    log(`${hasil.kosong} faktur belum bercabang`);
    let batas = null, dilihat = 0;
    while (!cek) {
        const { rows } = await pool.query(`SELECT id, raw_data #>> '{}' AS raw FROM sales_invoice
            WHERE cabang_faktur IS NULL AND ($1::bigint IS NULL OR id < $1::bigint) ORDER BY id DESC LIMIT ${PER_AMBIL}`, [batas]);
        if (!rows.length) break;
        batas = rows[rows.length - 1].id;
        const isi = rows.map((r) => [r.id, ringkasFaktur(r.raw).cabangFaktur]).filter(([, c]) => c !== null);
        if (isi.length) {
            const u = await pool.query(`UPDATE sales_invoice s SET cabang_faktur = v.c FROM unnest($1::bigint[], $2::text[]) v(id, c)
                WHERE s.id = v.id AND s.cabang_faktur IS NULL`, [isi.map((x) => x[0]), isi.map((x) => x[1])]);
            hasil.diisi += u.rowCount;
        }
        hasil.tanpaRincian += rows.length - isi.length;
        dilihat += rows.length;
        if (dilihat % 10_000 < PER_AMBIL) log(`${dilihat} dilihat, ${hasil.diisi} diisi, ${hasil.tanpaRincian} tanpa rincian`);
        if (jeda) await new Promise((r) => setTimeout(r, jeda));
    }
    log(`${cek ? "CEK" : "SELESAI"}: ${hasil.kosong} kosong, ${hasil.diisi} diisi, ${hasil.tanpaRincian} tanpa rincian.`);
    return hasil;
}

async function main() {
    const url = process.env.DATABASE_URL || "";
    if (!url.startsWith("postgres")) throw new Error("DATABASE_URL PostgreSQL wajib di-set.");
    const pool = new pg.Pool({ connectionString: url, max: 1 });
    try {
        await backfill(pool, { cek: process.argv.includes("--cek") });
    } finally {
        await pool.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => { console.error("[backfill-cabang-faktur] GAGAL:", String(e?.message || e)); process.exit(1); });
}
