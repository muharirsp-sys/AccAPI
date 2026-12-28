/*
 * Tujuan: Tambal faktur yang event webhook-nya PERNAH TIBA tapi barisnya tidak ada di DB.
 *   Dibuktikan live 2026-08-21: INV/2608/VI00275 (id 314414) dan INV/2608/M200655 (id 314662)
 *   tercatat di webhook_events.log tapi tidak pernah tersimpan. Tanpa ini, faktur seperti itu
 *   baru muncul saat cron sync menyapu seluruh 2.000 halaman — bisa berjam-jam kemudian.
 * Caller: cron VPS (Bearer CRON_SECRET). `?check=1` hanya melaporkan, tidak mengubah apa pun.
 * Dependensi: webhook_events.log, lib/accurate-webhook (ekstraksi id), lib/sync (upsert), RBAC cron.
 * Main Functions: GET memilih log runtime, menemukan invoice hilang, dan menambalnya dengan batas per run.
 * Side Effects: upsert baris sales_invoice yang hilang, tersimpan tanpa rincian baris (`detailItem`), ATAU yang penyegaran webhook-nya
 *   gagal (penanda GAGAL di log; hasilnya dicatat PULIH/DELETE). Idempoten — aman diulang. `?from=&to=` (yyyy-MM-dd) menyapu yang tanpa rincian per tanggal faktur.
 *   `?hantu=1` / `?hantu=sisa` memeriksa calon faktur hantu (detail.do); yang terbukti tiada di Accurate dibuang dari cache.
 *   `?hantu=sisa` juga menyamakan sisa tagihan cache dengan Accurate dan, bila tuntas, mencatat jamnya di sync_state (`sisa_tagihan`),
 *   lalu membandingkan jumlah faktur, retur, pelanggan, dan barang dengan Accurate (lib/cocok-accurate; sendiri lewat `?hantu=semua`).
 *
 * Kenapa berbasis log, bukan menyapu Accurate: log sudah menyimpan TEPAT id mana yang pernah
 * dikirim Accurate, jadi penambalan ini hanya menyentuh faktur yang benar-benar hilang. Jauh
 * lebih murah daripada sync penuh, sehingga boleh dijalankan tiap jam.
 */
import { fakturDalamRentang } from "@/lib/tgl-faktur";
import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { and, asc, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { salesInvoiceCache } from "@/db/schema";
import { requireCronSecret } from "@/lib/api-security";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { cocokkanAccurate } from "@/lib/cocok-accurate";
import { bacaEntriLogWebhook, barisPenandaFaktur, folderLogWebhook, idFakturDariEntriLog, idFakturGagal, uraiLogWebhook } from "@/lib/accurate-webhook";
import { AccurateInvoiceGoneError, SISA_MIN, calonHantuSisa, catatSapuanSisa, selisihSisa, sisaBelumLunasAccurate, upsertSalesInvoiceById } from "@/lib/sync";
import { rute } from "@/lib/otomatis/catat";

export const runtime = "nodejs";
export const maxDuration = 3600;

// Batas per panggilan supaya satu run tidak menghabiskan rate limit Accurate. Sisanya tertangani
// panggilan berikutnya (id yang sudah masuk otomatis tidak terhitung hilang lagi).
const DEFAULT_LIMIT = 200;
/** Sapuan sisa tagihan: detail.do per putaran (±6 menit). Lebih dari ini = sapuan tidak dicatat tuntas, layar tetap membaca Accurate langsung. */
const LIMIT_SAPUAN_SISA = 1000;
/** Sapuan berhenti sesudah sekian detail.do gagal berturut-turut (Accurate sedang mati), bukan menunggu 1.000 timeout. */
const GAGAL_BERUNTUN_MAKS = 5;

// Hanya event beberapa hari terakhir. Log menyimpan seluruh riwayat dan mayoritas id lama sudah
// DIHAPUS di Accurate (1.189 dari 15.436 per 2026-08-21, semuanya balas "respons tanpa data"),
// jadi tanpa batas ini penambal membakar panggilan API untuk faktur yang tidak akan pernah ada.
// Faktur lama yang benar-benar hilang tetap tertangani cron sync penuh 4x/hari.
const DEFAULT_HOURS = 48;
/** Entri log yang disimpan di memori proses untuk pembacaan bertahap; jendela `hours` di atas ini membaca berkas utuh. */
const SIMPAN_JAM = 72;

export const GET = rute((q) => (q.has("hantu") ? "cocok" : "tambal"), async (req) => {
    const gate = requireCronSecret(req);
    if (gate.response) return gate.response;

    const { searchParams } = new URL(req.url);
    const checkOnly = searchParams.get("check") === "1";
    const hours = Math.min(Math.max(Number(searchParams.get("hours")) || DEFAULT_HOURS, 1), 24 * 365);
    const limit = Math.min(Math.max(Number(searchParams.get("limit")) || DEFAULT_LIMIT, 1), 2000);
    // `?jeda=` ms antar panggilan detail.do (0..2000, bawaan 150): perlambat untuk tambalan massal di jam kerja.
    const jedaParam = Number(searchParams.get("jeda"));
    const jedaMs = Number.isFinite(jedaParam) && searchParams.has("jeda") ? Math.min(Math.max(jedaParam, 0), 2000) : 150;

    // `?from=2026-09-01&to=2026-09-30`: faktur TERSIMPAN tanpa rincian baris pada rentang tanggal
    // faktur itu, semua principal — tidak lewat log. Sebelum penjagaan di lib/sync (2026-09-12
    // 09:19), sync cron menimpa `raw_data` hasil webhook dengan jawaban list.do yang tidak membawa
    // `detailItem`. Rinciannya hilang, barisnya tetap ada, jadi penambal "yang hilang" di bawah tidak
    // pernah menyentuhnya: 280 faktur KINO bertanggal 1-11 Sep 2026 (Rp 1,46 miliar, diukur 25 Sep) tak terbaca
    // Rekap Promo, dan 57 di antaranya tidak tercatat di log webhook sama sekali.
    // ponytail: rentang dibatasi 93 hari; faktur lama banyak yang sudah dihapus di Accurate dan
    // hanya membakar panggilan API. Perlebar bila memang perlu menambal satu kuartal lebih.
    // `?hantu=1`: periksa ulang calon faktur hantu — semua yang bukan INV/ (draf DFT.*, RJN/) dan
    // nomor INV yang tersimpan di lebih dari satu id (dihapus lalu dibuat ulang dengan nomor sama).
    // detail.do per id; yang terbukti tiada dibuang oleh upsertSalesInvoiceById, yang hidup disegarkan.
    // Probe 15 Okt 2026: 164 baris (55 DFT Agu–Sep + 6 id INV lama), sisa ±Rp 86 jt. Jalankan `?check=1` dulu.
    // ponytail: calon dipilih dari pola, bukan dari selisih sapuan list.do penuh — paging offset Accurate
    // bisa melompati baris saat data berubah, jadi "tidak terlihat di sync" bukan bukti terhapus.
    // Calon yang hidup (RJN, draf aktif) tetap calon di setiap run -> `?after=<id>` (dari `nextAfter`) melanjutkan.
    //
    // `?hantu=sisa` (P0.1, owner 21 Des 2026): faktur INV yang dihapus di Accurate tanpa webhook tertangkap tidak terjangkau pola di atas,
    // dan sync list.do tidak pernah menghapus baris. Sampel produksi 21 Des: 3 faktur dihapus (30 Sep–3 Okt, sisa Rp 27,6 jt) masih
    // "Belum Lunas" di cache -> bisa masuk Form Tagihan. Calon = belum lunas di cache tetapi tidak ada di daftar belum lunas Accurate
    // (lib/sync sisaBelumLunasAccurate, ±400 halaman). Vonis tetap detail.do per faktur (tambal): yang tiada dibuang, yang hidup disegarkan
    // (lunas tanpa webhook, atau terlewat paging). Pagar calonHantuSisa menolak calon > 2 % / > 50 tanpa detail.do. Jalankan `?check=1` dulu.
    // Owner 22 Des 2026 ("tarik semuanya di pagi hari"): sapuan yang sama juga membandingkan NILAI sisa. Yang beda / belum ada di cache
    // (selisihSisa) ikut disegarkan detail.do. Tuntas (tanpa gagal, tanpa sisa antrean) = jamnya dicatat (catatSapuanSisa) dan layar
    // kunjungan membaca nota dari cache (lib/form-kontrol/nota-db bacaNotaToko); tidak tuntas = jam lama basi, layar kembali ke Accurate.
    if (searchParams.get("hantu") === "semua") {
        const accurate = await resolveSyncCredentials();
        if (!accurate.creds) return NextResponse.json({ ok: false, error: accurate.error }, { status: 503 });
        const hasil = await cocokkanAccurate(accurate.creds, { cekSaja: checkOnly }).catch((e) => ({ cocok: false, error: e instanceof Error ? e.message : String(e) }));
        return NextResponse.json({ ok: hasil.cocok, checkOnly, ...hasil }, { status: hasil.cocok || checkOnly ? 200 : 503 });
    }
    if (searchParams.get("hantu") === "sisa") {
        const accurate = await resolveSyncCredentials();
        if (!accurate.creds) return NextResponse.json({ ok: false, error: accurate.error }, { status: 503 });
        // Wajib cocok di depan (env kosong = tolak): tanpa ini sapuan database lain menjadikan ±2 % faktur calon dan membakar detail.do.
        const dbFaktur = String(process.env.ACCURATE_INVOICE_DB_ID || "").trim();
        if (!dbFaktur || String(accurate.creds.databaseId ?? "") !== dbFaktur) {
            return NextResponse.json({ ok: false, error: `Database sesi sinkron ${accurate.creds.databaseId ?? "?"} bukan database faktur ${dbFaktur || "(ACCURATE_INVOICE_DB_ID kosong)"}` }, { status: 409 });
        }
        const mulai = new Date();
        const acc = await sisaBelumLunasAccurate(accurate.creds);
        const cache = new Map((await db.execute(sql`SELECT id, outstanding AS sisa FROM sales_invoice WHERE outstanding > ${SISA_MIN} ORDER BY id`)).rows
            .map((row) => { const r = row as { id: number | string; sisa: number | string }; return [Number(r.id), Number(r.sisa)] as const; }));
        const { calon, batas, terlaluBanyak } = calonHantuSisa([...cache.keys()], acc.sisa);
        const beda = selisihSisa(cache, acc.sisa);
        const ringkas = { hantu: "sisa", sisaAccurate: acc.sisa.size, rowCountAccurate: acc.rowCount, sisaCache: cache.size, calon: calon.length, batas, beda: beda.length };
        if (terlaluBanyak) {
            console.error(`[BACKFILL] hantu=sisa DIHENTIKAN: ${calon.length} calon > batas ${batas} (daftar Accurate terpotong/beda database?)`);
            return NextResponse.json({ ok: false, error: "Calon hantu terlalu banyak; periksa manual, tidak ada detail.do", ...ringkas, calonIds: calon.slice(0, 200) }, { status: 409 });
        }
        if (checkOnly) return NextResponse.json({ ok: true, checkOnly, ...ringkas, calonIds: calon.slice(0, 200), bedaIds: beda.slice(0, 200) });
        const batasSapuan = searchParams.has("limit") ? limit : LIMIT_SAPUAN_SISA;
        const hasil = await tambal([...calon, ...beda], batasSapuan, jedaMs, GAGAL_BERUNTUN_MAKS);
        if ("error" in hasil) return NextResponse.json({ ...ringkas, ...hasil, tuntas: false }, { status: 503 });
        // Satu putaran ulang untuk yang gagal (timeout sesaat): satu faktur tidak menggugurkan sapuan sehari.
        const ulang = hasil.failed.length > 0 && hasil.remaining === 0 ? await tambal(hasil.failed.map((f) => f.id), batasSapuan, jedaMs, GAGAL_BERUNTUN_MAKS) : hasil;
        const failed = "error" in ulang ? hasil.failed : ulang.failed;
        const tuntas = failed.length === 0 && hasil.remaining === 0;
        if (tuntas) await catatSapuanSisa(mulai);
        else console.error(`[BACKFILL] hantu=sisa TIDAK TUNTAS: ${failed.length} gagal, ${hasil.remaining} belum diperiksa; jam sapuan tidak dimajukan`);
        // Sesudah jam sapuan dicatat: gagal di sini tidak menggugurkan sapuan sisa tagihan (`tuntas`), tetapi kode jawabannya 503 supaya terlihat di log cron.
        const cocok = await cocokkanAccurate(accurate.creds).catch((e) => ({ cocok: false, error: e instanceof Error ? e.message : String(e) }));
        // `processed` hanya jumlah + 20 contoh: log cron tidak perlu ratusan nama pelanggan.
        return NextResponse.json({ ...ringkas, ...hasil, ok: tuntas && cocok.cocok, tuntas, failed, processed: hasil.processed.slice(0, 20), disegarkan: hasil.processed.length, cocok },
            { status: tuntas && cocok.cocok ? 200 : 503 }); // 503 = skrip cron mencatat kode gagal
    }
    if (searchParams.get("hantu") === "1") {
        const after = Math.max(Number(searchParams.get("after")) || 0, 0);
        const rows = await db.execute(sql`SELECT id FROM sales_invoice
            WHERE id > ${after} AND (number IS NULL OR number NOT LIKE 'INV/%'
               OR number IN (SELECT number FROM sales_invoice WHERE number LIKE 'INV/%' GROUP BY number HAVING count(*) > 1))
            ORDER BY id`);
        const ids = (rows.rows as Array<{ id: number | string }>).map((row) => Number(row.id));
        if (checkOnly || ids.length === 0) return NextResponse.json({ ok: true, checkOnly, hantu: true, after, calon: ids.length, calonIds: ids.slice(0, 200) });
        const hasil = await tambal(ids, limit, jedaMs);
        const nextAfter = ids.length > limit ? ids[limit - 1] : null;
        return NextResponse.json({ hantu: true, after, nextAfter, ...hasil }, { status: "error" in hasil ? 503 : 200 });
    }

    const from = searchParams.get("from") ?? "";
    const to = searchParams.get("to") ?? "";
    if (from || to) {
        const iso = /^\d{4}-\d{2}-\d{2}$/;
        const hari = (Date.parse(to) - Date.parse(from)) / 86_400_000;
        if (!iso.test(from) || !iso.test(to) || !(hari >= 0 && hari <= 93)) {
            return NextResponse.json({ ok: false, error: "from dan to wajib yyyy-MM-dd, from <= to, paling lebar 93 hari" }, { status: 400 });
        }
        const rows = await db.select({ id: salesInvoiceCache.id }).from(salesInvoiceCache)
            .where(and(
                fakturDalamRentang(from, to),
                sql`(${salesInvoiceCache.jumlahItem} is null and ${salesInvoiceCache.rawData}::text not like '%detailItem%')`,
            ))
            .orderBy(asc(salesInvoiceCache.id));
        const ids = rows.map((row) => row.id);
        if (checkOnly || ids.length === 0) return NextResponse.json({ ok: true, checkOnly, from, to, missing: ids.length });
        const hasil = await tambal(ids, limit, jedaMs);
        return NextResponse.json({ from, to, ...hasil }, { status: "error" in hasil ? 503 : 200 });
    }

    const logDir = folderLogWebhook();
    const files = [path.join(logDir, "webhook_events.log"), path.join(logDir, "webhook_events.log.1")]
        .filter((f) => fs.existsSync(/* turbopackIgnore: true */ f));
    if (files.length === 0) {
        return NextResponse.json({ ok: false, error: `webhook_events.log tidak ditemukan di ${logDir}` }, { status: 404 });
    }

    // Batasi ke jendela `hours`: log menyimpan seluruh riwayat dan mayoritas id lama sudah
    // dihapus di Accurate, jadi tanpa batas ini penambal mengejar faktur yang tidak ada lagi.
    const sinceMs = Date.now() - hours * 60 * 60 * 1000;
    // Jendela biasa (<= SIMPAN_JAM): berkas dibaca BERTAHAP dari cache proses (lib/accurate-webhook bacaEntriLogWebhook), berkas rotasi
    // (.1, lebih tua) dulu supaya aksi yang lebih baru menang. Jendela lebih lebar (jalan manual) membaca berkas utuh seperti semula.
    const urut = [...files].reverse();
    const entri = hours <= SIMPAN_JAM ? urut.flatMap((f) => bacaEntriLogWebhook(f, Date.now() - SIMPAN_JAM * 60 * 60 * 1000, fs))
        : uraiLogWebhook(urut.map((f) => fs.readFileSync(f, "utf8")).join("\n"));
    const loggedIds = idFakturDariEntriLog(entri, sinceMs);
    if (loggedIds.length === 0) {
        return NextResponse.json({ ok: true, hours, loggedIds: 0, missing: 0, processed: [], failed: [] });
    }

    // Chunk 1000 id per query — batas parameter Postgres, bukan pilihan gaya.
    // "Ada" = tersimpan DENGAN rincian baris. Baris tanpa `detailItem` sama saja hilang bagi Rekap
    // Promo dan verifikasi balik. Itu bisa terjadi bila detail.do gagal saat webhook lalu sync cron
    // menyimpan barisnya dari list.do — tanpa ini ia tidak pernah diambil ulang.
    const present = new Set<number>();
    for (let i = 0; i < loggedIds.length; i += 1000) {
        const rows = await db
            .select({ id: salesInvoiceCache.id })
            .from(salesInvoiceCache)
            // `jumlah_item` terisi = pasti ber-rincian (lib/sync upsertSalesInvoiceRows; produksi 19 Des 2026: 104.395 dari 104.395), jadi
            // raw_data hanya dibongkar untuk baris tanpa `jumlah_item`. Sebelumnya tiap menit ribuan raw_data dibongkar (1–1,8 dtk per 1.000 id).
            .where(and(inArray(salesInvoiceCache.id, loggedIds.slice(i, i + 1000)),
                sql`(${salesInvoiceCache.jumlahItem} is not null or ${salesInvoiceCache.rawData}::text like '%detailItem%')`));
        for (const r of rows) present.add(r.id);
    }

    // Barisnya ada, tetapi penyegaran webhook terakhirnya gagal: sisa tagihannya bisa tertinggal (owner 22 Des 2026, nota dibaca dari cache).
    const gagalWebhook = new Set(idFakturGagal(entri, sinceMs));
    const missing = loggedIds.filter((id) => !present.has(id) || gagalWebhook.has(id));
    if (checkOnly || missing.length === 0) {
        return NextResponse.json({
            ok: true,
            checkOnly,
            hours,
            loggedIds: loggedIds.length,
            missing: missing.length,
            missingIds: missing.slice(0, 50),
        });
    }

    const hasil = await tambal(missing, limit, jedaMs);
    if (!("error" in hasil)) {
        const pulih = hasil.processed.map((p) => p.id).filter((id) => gagalWebhook.has(id)), tiada = hasil.gone.filter((id) => gagalWebhook.has(id));
        const penanda = (pulih.length ? barisPenandaFaktur(pulih, "PULIH") : "") + (tiada.length ? barisPenandaFaktur(tiada, "DELETE") : "");
        if (penanda) fs.appendFileSync(files[0], penanda, "utf8");
    }
    return NextResponse.json({ hours, loggedIds: loggedIds.length, ...hasil }, { status: "error" in hasil ? 503 : 200 });
});

const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Satu panggilan detail.do dengan jeda sesudahnya, dan coba ulang bila Accurate membalas 429.
 * Tanpa jeda, penambal beruntun ±5 permintaan/detik pada token sinkron dan Accurate menolak sebagian
 * (14 Okt 2026: 8 dari 2.000 saat jam kerja). Batas resmi Accurate tak terdokumentasi — jeda 150 ms
 * sama dengan lib/sync. ponytail: backoff tetap 2/4/8 dtk, tidak membaca Retry-After.
 */
async function denganJeda<T>(fn: () => Promise<T>, jedaMs: number): Promise<T> {
    for (let coba = 0; ; coba++) {
        try {
            const hasil = await fn();
            await tidur(jedaMs);
            return hasil;
        } catch (e) {
            if (coba >= 3 || !/HTTP 429/.test(e instanceof Error ? e.message : String(e))) throw e;
            await tidur(2000 * 2 ** coba);
        }
    }
}

/** Ambil ulang `detail.do` untuk `ids` (paling banyak `limit`) dan simpan; berhenti sesudah `gagalMaks` kegagalan berturut-turut. */
async function tambal(ids: number[], limit: number, jedaMs: number, gagalMaks = Infinity) {
    const accurate = await resolveSyncCredentials();
    if (!accurate.creds) return { ok: false, error: accurate.error, missing: ids.length };

    const processed: Awaited<ReturnType<typeof upsertSalesInvoiceById>>[] = [];
    const gone: number[] = [];
    const failed: Array<{ id: number; error: string }> = [];
    let diperiksa = 0, beruntun = 0;
    for (const id of ids.slice(0, limit)) {
        if (beruntun >= gagalMaks) break;
        diperiksa++;
        try {
            const summary = await denganJeda(() => upsertSalesInvoiceById(id, accurate.creds), jedaMs);
            console.log(`[BACKFILL] Faktur ditambal: ${summary.number ?? id} | ${summary.customerName ?? "-"} | total ${summary.totalAmount} | sisa ${summary.outstanding}`);
            processed.push(summary);
            beruntun = 0;
        } catch (e) {
            // Faktur yang sudah dihapus di Accurate BUKAN kegagalan — kondisi normal, dan
            // menghitungnya sebagai error membuat cron berisik setiap jam tanpa ada yang bisa
            // diperbaiki. Dipisah supaya `ok` hanya false kalau ada masalah sungguhan.
            if (e instanceof AccurateInvoiceGoneError) {
                gone.push(id);
                beruntun = 0;
                continue;
            }
            const message = e instanceof Error ? e.message : String(e);
            console.error(`[BACKFILL] Gagal menambal faktur ${id}: ${message}`);
            failed.push({ id, error: message });
            beruntun++;
        }
    }

    console.log(`[BACKFILL] ${processed.length} ditambal, ${gone.length} sudah dihapus di Accurate, ${failed.length} gagal, ${ids.length - diperiksa} sisa`);
    return {
        ok: failed.length === 0,
        missing: ids.length,
        remaining: ids.length - diperiksa,
        processed,
        gone,
        failed,
    };
}
