// Tujuan: Ringkas isi faktur dan retur yang SUDAH tersimpan (owner 28 Des 2026): `raw_data` tinggal isian yang dibaca aplikasi, beserta diskon dan keterangannya. Yang baru masuk sudah ringkas dari lib/sync.ts.
// Caller: IT Support sekali, sesudah cadangan malam dan sesudah versi berisi lib/isi-faktur.ts terpasang, di luar jam kerja. Uji: lib/isi-faktur-pg.test.ts. Di container frontend (Node 22 mengurai .ts):
//     docker cp scripts/ringkas-isi-faktur.mjs <frontend>:/app/scripts/ ; docker cp lib/isi-faktur.ts <frontend>:/app/lib/
//     docker exec <frontend> node --experimental-strip-types scripts/ringkas-isi-faktur.mjs --cek   (hitung saja, 2.000 baris pertama tiap tabel)
//     docker exec <frontend> node --experimental-strip-types scripts/ringkas-isi-faktur.mjs
// Dependensi: pg, DATABASE_URL (tidak pernah dicetak), lib/isi-faktur.ts (fungsi yang SAMA dengan sinkron). Main Functions: ringkas.
// Side Effects: UPDATE kolom raw_data saja; synced_at TIDAK diubah, jadi salinan lain (Web Sales, History Penjualan) tidak menyalin ulang. Isian yang dibuang hanya kembali dengan membaca ulang dari Accurate atau dari cadangan.
// Aman diulang: baris yang sudah ringkas dilewati. Baris yang berubah selagi diproses (webhook) tidak ditimpa: xmin-nya sudah lain. Ruang disk kembali sesudah VACUUM.
import pg from "pg";
import { pathToFileURL } from "node:url";
import * as modul from "../lib/isi-faktur.ts";

const { isiFaktur, isiRetur } = modul.default ?? modul;
const TABEL = [["sales_invoice", isiFaktur], ["sales_return", isiRetur]];
const PER_AMBIL = 100; // ±64 KB per faktur utuh -> ±6 MB per ambil

export async function ringkas(pool, { cek = false, jedaMs = 100, log = console.log } = {}) {
    const hasil = {};
    for (const [tabel, fungsi] of TABEL) {
        const h = { dibaca: 0, diringkas: 0, rusak: 0, berubah: 0, sebelum: 0, sesudah: 0 };
        for (let akhir = 0; ;) {
            // ORDER BY t.id, bukan id: nama kolom hasilnya teks, jadi urutannya bukan angka, indeksnya tidak terpakai, dan ada baris yang terlewat.
            const { rows } = await pool.query(`SELECT t.id::text AS id, t.xmin::text AS versi, t.raw_data #>> '{}' AS isi FROM ${tabel} t WHERE t.id > $1 AND t.raw_data IS NOT NULL ORDER BY t.id LIMIT ${PER_AMBIL}`, [akhir]);
            if (rows.length === 0) break;
            akhir = Number(rows.at(-1).id);
            const id = [], versi = [], isi = [];
            for (const r of rows) {
                h.dibaca++;
                let o; try { o = JSON.parse(r.isi); } catch { o = null; }
                if (!o || typeof o !== "object" || Array.isArray(o)) { h.rusak++; h.sebelum += r.isi.length; h.sesudah += r.isi.length; continue; }
                const baru = JSON.stringify(fungsi(o));
                h.sebelum += r.isi.length; h.sesudah += Math.min(baru.length, r.isi.length);
                if (baru.length < r.isi.length) { id.push(r.id); versi.push(r.versi); isi.push(baru); }
            }
            if (cek) h.diringkas += id.length;
            else if (id.length) {
                const u = await pool.query(`UPDATE ${tabel} t SET raw_data = to_jsonb(v.isi) FROM unnest($1::bigint[], $2::text[], $3::text[]) AS v(id, versi, isi) WHERE t.id = v.id AND t.xmin::text = v.versi`, [id, versi, isi]);
                h.diringkas += u.rowCount; h.berubah += id.length - u.rowCount;
            }
            if (cek && h.dibaca >= 2000) break;
            if (h.dibaca % 10_000 === 0) log(`${tabel}: ${h.dibaca} dibaca, ${h.diringkas} diringkas`);
            if (jedaMs) await new Promise((r) => setTimeout(r, jedaMs));
        }
        log(`${cek ? "CEK" : "SELESAI"} ${tabel}: ${h.dibaca} dibaca, ${h.diringkas} diringkas, ${h.berubah} berubah selagi diproses, ${h.rusak} tidak terbaca, ${Math.round(h.sebelum / 1e6)} MB menjadi ${Math.round(h.sesudah / 1e6)} MB teks.`);
        hasil[tabel] = h;
    }
    return hasil;
}

async function main() {
    const url = process.env.DATABASE_URL || "";
    if (!url.startsWith("postgres")) throw new Error("DATABASE_URL PostgreSQL wajib di-set.");
    const pool = new pg.Pool({ connectionString: url, max: 1 });
    try { await ringkas(pool, { cek: process.argv.includes("--cek") }); } finally { await pool.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => { console.error("[ringkas-isi-faktur] GAGAL:", String(e?.message || e)); process.exit(1); });
}
