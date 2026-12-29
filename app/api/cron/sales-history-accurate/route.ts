/*
 * Tujuan: Salin faktur Accurate (Postgres `sales_invoice`, rincian dari detail.do) ke History Penjualan (SQLite) — bertahap, idempoten.
 * Caller: cron VPS (Bearer CRON_SECRET), 05.45 dan 18.45 WITA (owner 29 Des 2026), sesudah sync-accurate / webhook-backfill.
 * Dependensi: lib/db (Postgres, baca saja), lib/sales-history/{db,accurate}.
 * Main Functions: GET.
 * Side Effects: Tulis sales-history-inv.db: invoice_map (INSERT OR REPLACE), sales_history_item source_file='accurate'
 *   (hapus+isi ulang per faktur), sync_cursor; satukan principal ADNA -> GUMINDO. TIDAK menulis ke Accurate.
 * Catatan: kursor keyset (synced_at, id) memakai idx_sales_invoice_synced_at. Faktur yang baru ditambal rinciannya atau
 *   disunting (lastUpdate berubah) tersalin ulang; yang lastUpdate-nya sama dengan tabel accurate_copy dilewati. Faktur yang sudah punya baris dari
 *   berkas closing / CSV e-Faktur dilewati (berkas itu otoritas). raw_data diambil lewat primary key per potongan
 *   (pola aman memori: lihat promo-recap). `?limit=` = batas faktur yang diperiksa per run (bawaan 150.000; faktur tak berubah dibandingkan di memori, tanpa menyentuh SQLite).
 *   ponytail: faktur yang DIHAPUS di Accurate tetap tinggal di History; tambahkan sapuan hapus bila itu jadi masalah.
 */
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { requireCronSecret } from "@/lib/api-security";
import { ensureSalesHistorySchema, salesClient } from "@/lib/sales-history/db";
import { ALIAS_PRINCIPAL, fakturKeHistory, HAPUS_SALINAN, SUMBER_ACCURATE } from "@/lib/sales-history/accurate";
import { rute } from "@/lib/otomatis/catat";

export const runtime = "nodejs";
export const maxDuration = 3600;

/** Kecil supaya satu tulisan SQLite singkat: selama menulis, seluruh web menunggu. */
const POTONG = 50;
/** Potongan tanpa data baru yang boleh lewat sebelum kursor ditulis (tiap tulis = satu fsync SQLite yang menahan proses). */
const KURSOR_TIAP = 200;
const GILIRAN_MAKS_MS = 250;
/** Lepas proses web selama `ms` (minimal satu putaran event loop) supaya permintaan pengguna dilayani di sela pekerjaan SQLite. */
const beriGiliran = (ms: number) => new Promise<void>((r) => (ms >= 1 ? setTimeout(r, Math.min(GILIRAN_MAKS_MS, ms)) : setImmediate(r)));
type Baris = Record<string, unknown>;

export const GET = rute("riwayat", async (req) => {
    const gate = requireCronSecret(req);
    if (gate.response) return gate.response;
    const limit = Math.min(Math.max(Number(new URL(req.url).searchParams.get("limit")) || 150_000, POTONG), 300_000);

    await ensureSalesHistorySchema();
    for (const [lama, baru] of ALIAS_PRINCIPAL) {
        await salesClient.execute({ sql: "UPDATE invoice_map SET principal = ? WHERE principal = ?", args: [baru, lama] });
    }
    const dikenal = new Set((await salesClient.execute("SELECT DISTINCT principal FROM invoice_map")).rows.map((r) => String(r.principal)));
    const barang = await db.execute(sql`SELECT no, CASE WHEN pg_input_is_valid(raw_data #>> '{}', 'jsonb')
        THEN (raw_data #>> '{}')::jsonb ->> 'charField1' END AS principal FROM item`);
    const principalBarang = new Map(barang.rows.map((r: Baris) => [String(r.no), String(r.principal ?? "").trim()]));

    const kursor = (await salesClient.execute("SELECT synced_at, last_id FROM sync_cursor WHERE name = 'accurate'")).rows[0];
    let at = String(kursor?.synced_at ?? "1970-01-01T00:00:00Z");
    let lastId = Number(kursor?.last_id ?? 0);
    let diperiksa = 0, disalin = 0, barisItem = 0, dilewatiBerkas = 0, takBerubah = 0, tanpaRincian = 0, tuntas = false;

    // SQLite History Penjualan itu lokal dan SINKRON: selama satu kuerinya berjalan, SELURUH proses web berhenti melayani permintaan lain.
    // Produksi 18 Des 2026 11.45 WITA: putaran ini memeriksa 134.477 faktur (131.001 tak berubah) dengan dua kueri SQLite + satu tulis per
    // 500 faktur selama ±5 menit, dan di rentang itu cek sesi login gagal "connection timeout" lima kali. Karena itu:
    //  1. last_update salinan dibaca SEKALI ke memori (±135 rb entri); faktur yang tidak berubah tidak menyentuh SQLite sama sekali.
    //  2. Kursor hanya ditulis bersama data, tiap KURSOR_TIAP potongan, dan di akhir (mengulang potongan tak berubah itu aman).
    //  3. Sesudah tiap sentuhan SQLite proses memberi giliran selama waktu yang sama (maks. GILIRAN_MAKS_MS), jadi permintaan pengguna
    //     tetap dilayani di sela-selanya.
    //  4. Satu potongan hanya 50 faktur. 29 Des 2026 17.45 WITA web berhenti 97, 113, dan 90 detik karena satu potongan 500 faktur ditulis sekaligus
    //     dan hapusnya membaca semua baris Accurate untuk tiap faktur (lihat HAPUS_SALINAN).
    const salinan = new Map((await salesClient.execute("SELECT referensi, last_update FROM accurate_copy")).rows
        .map((r) => [String(r.referensi), String(r.last_update)]));
    await beriGiliran(GILIRAN_MAKS_MS);
    let potonganTanpaKursor = 0;

    while (diperiksa < limit) {
        // synced_at sebagai TEKS: Date JS memotong mikrodetik, kursor bisa macet di satu milidetik.
        const potongan = (await db.execute(sql`SELECT id, number, synced_at::text AS at, coalesce(last_update, '') AS lu FROM sales_invoice
            WHERE number LIKE 'INV/%' AND (synced_at, id) > (${at}::timestamptz, ${lastId})
            ORDER BY synced_at, id LIMIT ${POTONG}`)).rows as Baris[];
        if (potongan.length === 0) { tuntas = true; break; }
        diperiksa += potongan.length;

        const luRef = new Map(potongan.map((r) => [String(r.number), String(r.lu)]));
        // Kandidat = belum pernah disalin atau last_update-nya berubah. Hanya kandidat yang ditanyakan ke SQLite (milik berkas?).
        const kandidat = potongan.filter((r) => salinan.get(String(r.number)) !== String(r.lu));
        takBerubah += potongan.length - kandidat.length;
        let sqliteMs = 0;
        let milikBerkas = new Set<string>();
        if (kandidat.length > 0) {
            const refs = kandidat.map((r) => String(r.number));
            const mulai = performance.now();
            milikBerkas = new Set((await salesClient.execute({
                sql: `SELECT DISTINCT referensi FROM sales_history_item WHERE source_file <> ? AND referensi IN (${refs.map(() => "?").join(",")})`,
                args: [SUMBER_ACCURATE, ...refs],
            })).rows.map((r) => String(r.referensi)));
            sqliteMs += performance.now() - mulai;
        }
        dilewatiBerkas += milikBerkas.size;
        const baru = kandidat.filter((r) => !milikBerkas.has(String(r.number)));
        const ids = baru.map((r) => Number(r.id));

        const tulis: Array<{ sql: string; args: Array<string | number> }> = [];
        const tersalin: string[] = [];
        if (ids.length > 0) {
            const mentah = (await db.execute(sql`SELECT raw_data #>> '{}' AS raw FROM sales_invoice
                WHERE id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`)).rows as Baris[];
            for (const { raw } of mentah) {
                let f;
                try { f = fakturKeHistory(raw, (kode) => principalBarang.get(kode) ?? "", dikenal); } catch { f = null; }
                if (!f) { tanpaRincian += 1; continue; }
                tulis.push({ sql: HAPUS_SALINAN, args: [f.referensi, SUMBER_ACCURATE] });
                tulis.push({ sql: "INSERT OR REPLACE INTO invoice_map (referensi, kode_cust, principal, tanggal) VALUES (?,?,?,?)", args: [f.referensi, f.kodeCust, f.principal, f.tanggal] });
                for (const i of f.items) {
                    tulis.push({
                        sql: `INSERT INTO sales_history_item (referensi, nomor_faktur, tanggal, customer_nama, customer_npwp, kode_objek, nama_produk,
                              qty, satuan, harga_satuan, harga_total, diskon_rp, dpp, ppn, source_file, keterangan) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                        args: [i.referensi, i.nomorFaktur, i.tanggal, i.customerNama, i.customerNpwp, i.kodeObjek, i.namaProduk,
                            i.qty, i.satuan, i.hargaSatuan, i.hargaTotal, i.diskonRp, i.dpp, i.ppn, i.sourceFile, i.keterangan],
                    });
                }
                tulis.push({ sql: "INSERT OR REPLACE INTO accurate_copy (referensi, last_update) VALUES (?, ?)", args: [f.referensi, luRef.get(f.referensi) ?? ""] });
                tersalin.push(f.referensi);
                disalin += 1;
                barisItem += f.items.length;
            }
        }
        const akhir = potongan[potongan.length - 1];
        at = String(akhir.at);
        lastId = Number(akhir.id);
        // Kursor maju dalam transaksi yang sama dengan datanya: run yang terputus mengulang potongan, tidak melompatinya.
        potonganTanpaKursor += 1;
        if (tulis.length > 0 || potonganTanpaKursor >= KURSOR_TIAP) {
            tulis.push({ sql: "INSERT OR REPLACE INTO sync_cursor (name, synced_at, last_id) VALUES ('accurate', ?, ?)", args: [at, lastId] });
            const mulai = performance.now();
            await salesClient.batch(tulis, "write");
            sqliteMs += performance.now() - mulai;
            potonganTanpaKursor = 0;
            for (const ref of tersalin) salinan.set(ref, luRef.get(ref) ?? "");
        }
        await beriGiliran(sqliteMs);
    }
    // Potongan terakhir yang belum menyimpan kursor (run tuntas menimpanya lagi di bawah dengan kursor mundur 5 menit).
    if (potonganTanpaKursor > 0) {
        await salesClient.execute({ sql: "INSERT OR REPLACE INTO sync_cursor (name, synced_at, last_id) VALUES ('accurate', ?, ?)", args: [at, lastId] });
    }

    // Hanya run yang TUNTAS menyimpan kursor mundur 5 menit: synced_at = now() saat transaksi sync MULAI, jadi baris yang
    // commit belakangan bisa bertanggal sebelum kursor. Run yang terpotong `limit` melanjutkan persis dari kursornya —
    // mundur di setiap run membuat kursor tak pernah maju saat lonjakan >limit baris dalam 5 menit (tinjauan PR #178).
    // diperiksa > 0: run kosong tidak boleh mundur lagi dari kursor yang sudah mundur (jendela akan melebar tiap run).
    if (tuntas && diperiksa > 0) {
        const mundur = String((await db.execute(sql`SELECT (${at}::timestamptz - interval '5 minutes')::text AS at`)).rows[0]?.at);
        await salesClient.execute({ sql: "INSERT OR REPLACE INTO sync_cursor (name, synced_at, last_id) VALUES ('accurate', ?, 0)", args: [mundur] });
    }
    const sisa = Number((await db.execute(sql`SELECT count(*)::int AS n FROM sales_invoice
        WHERE number LIKE 'INV/%' AND (synced_at, id) > (${at}::timestamptz, ${lastId})`)).rows[0]?.n ?? 0);
    console.log(`[SALES HISTORY ACCURATE] ${diperiksa} diperiksa, ${disalin} faktur (${barisItem} baris) disalin, ${takBerubah} tak berubah, ${dilewatiBerkas} milik berkas, ${tanpaRincian} tanpa rincian, ${sisa} sisa`);
    return NextResponse.json({ ok: true, diperiksa, disalin, barisItem, takBerubah, dilewatiBerkas, tanpaRincian, sisa, kursor: { at, lastId } });
});
