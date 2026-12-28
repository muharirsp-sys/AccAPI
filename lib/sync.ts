/*
 * Tujuan: Sync terjadwal data Accurate -> cache SQLite lokal (item, customer, sales_invoice, sales_return).
 * Caller: app/api/cron/sync-accurate/route.ts (dipicu scheduler eksternal, bukan request user).
 * Dependensi: Drizzle, sync_state, program-realization-store untuk jejak benefit faktur aktual.
 * Main Functions: syncModule (kunci per modul, coba ulang per halaman, log galat), upsertSalesInvoiceById, upsertMasterById, upsertSalesReturnById dan
 *   simpanStokWebhook (webhook Accurate), sisaBelumLunasAccurate + calonHantuSisa + selisihSisa + catatSapuanSisa/bacaSapuanSisa (sapuan sisa tagihan, webhook-backfill ?hantu=sisa).
 * Side Effects: HTTP baca, cache (faktur/retur yang terbukti dihapus di Accurate ikut dibuang) dan verifikasi realisasi.
 * Catatan Audit F3: dulu onConflictDoNothing (data lama tak pernah ter-update) — kini upsert penuh; faktur, pelanggan, dan retur
 *   yang isinya sama tidak ditulis ulang.
 * Faktur (baca penuh lebih dari satu jam): satu putaran PENUH per hari, putaran sesudahnya hanya yang berubah sejak itu
 *   (sejakSapuanPenuh). Modul lain selalu penuh; semuanya di bawah 5 menit.
 */
import { db, pool } from "./db";
import { syncState, branch, accurateAutoNumber, accurateUnit, accurateEmployee, item, customer, salesInvoiceCache, salesReturnCache, returBarang, salesInvoiceLineChange } from "../db/schema";
import { keWaktuAccurate, parseAccurateDateTime } from "./accurate-invoice";
import { matchBranchAutoNumbers } from "./branch-auto-number";
import { and, eq, getTableColumns, inArray, isNull, lt, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { recordInvoiceRealization } from "./program-realization-store";
import { diskonBaris, isiFaktur, isiRetur } from "./isi-faktur";
import { GUDANG_STOK, cabangDariTag, normalNama, petaCabang, rasioSatuan, teksStok } from "./order-cabang";
import { redactAccurateSecrets } from "./accurate-redact";
import { SesiAccurateHabis, galat401, tokenMati } from "./accurate-401";
import { ringkasFaktur } from "./supervisor-review/ringkas-faktur";
import { BACKFILL, deletedInvoiceLines, diffInvoiceLines, type ChangeContext, type LineChangeRow } from "./sales-invoice-change";
import { amatiHalamanPelanggan, bacaSalinanLama } from "./pelanggan-hendra";
import { lepasTerlindungi } from "./pelanggan-terlindungi";
import type { StokWebhook } from "./accurate-webhook";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface AccurateCredentials {
    databaseId?: string;
    sessionHost: string;
    sessionId: string;
    apiKey: string;
    /** Buka ulang X-Session-ID (kredensial sistem, lib/accurate-session); tanpa ini 401 sesi habis langsung jadi galat. */
    segarkanSesi?: () => Promise<AccurateCredentials | null>;
}

export const accurateHeaders = (creds: AccurateCredentials) => ({
    "Content-Type": "application/json",
    "Accept": "application/json",
    "User-Agent": "SmartERP-SyncAgent/1.0",
    "Authorization": `Bearer ${creds.apiKey}`,
    "X-Session-ID": creds.sessionId,
});

/**
 * Baca ke host data Accurate (`jalur` sesudah /accurate/api, boleh berquery). HTTP 401 dibedakan dari badannya (lib/accurate-401):
 * token mati -> TokenAccurateMati tanpa coba ulang (wajib masuk ulang manual); sesi habis -> creds.segarkanSesi() lalu diulang
 * sekali. `creds` DIPERBARUI di tempat, jadi halaman/rincian berikutnya (juga pekerja paralel) memakai sesi baru. Jawaban selain
 * 401 dikembalikan apa adanya. Badan 401 tidak pernah dibawa ke pesan (menggemakan token).
 */
export async function fetchAccurate(creds: AccurateCredentials, jalur: string, timeoutMs = 30_000): Promise<Response> {
    for (let diulang = false; ; diulang = true) {
        const dipakai = creds.sessionId;
        const res = await fetch(`${creds.sessionHost}/accurate/api${jalur}`, {
            headers: accurateHeaders(creds), signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.status !== 401) return res;
        const badan = await res.text().catch(() => "");
        if (tokenMati(badan) || diulang || !creds.segarkanSesi) throw galat401(badan);
        if (creds.sessionId === dipakai) { // pekerja paralel lain belum menyegarkan
            const baru = await creds.segarkanSesi();
            if (!baru) throw new SesiAccurateHabis();
            Object.assign(creds, { sessionHost: baru.sessionHost, sessionId: baru.sessionId, apiKey: baru.apiKey, databaseId: baru.databaseId });
        }
    }
}

/** Penulis customer/save.do untuk lepasTerlindungi (owner 19 Nov 2026), dengan kredensial sync/webhook. */
const tulisPelanggan = (creds: AccurateCredentials) => async (payload: Record<string, unknown>) => {
    const res = await fetch(`${creds.sessionHost}/accurate/api/customer/save.do`, {
        method: "POST", headers: accurateHeaders(creds), body: JSON.stringify(payload), signal: AbortSignal.timeout(30_000),
    });
    return { status: res.status, text: await res.text() };
};

/**
 * Jeda coba ulang SATU halaman list.do (P0.1, owner 21 Des 2026). Sapuan faktur ±3.000 halaman dulu gagal total karena satu halaman
 * timeout (produksi 21 Des 11.46 WITA, halaman 1087, saat webhook Accurate juga sepi 2,5 menit). Baca = GET idempoten, jadi aman diulang.
 */
export const ULANG_HALAMAN_MS = [2_000, 4_000, 8_000];
const RETRY_AFTER_MAKS_MS = 30_000;

type JawabanHalaman = { s?: unknown; d?: unknown; m?: unknown; sp?: { pageCount?: number; rowCount?: number } };

/**
 * Galat SEMENTARA yang boleh diulang: timeout/putus jaringan, badan JSON terpotong. 401 (TokenAccurateMati/SesiAccurateHabis dari
 * fetchAccurate) dan galat lain tidak: mengulangnya tidak mengubah apa pun, jadi langsung dilaporkan.
 */
const galatSementara = (e: unknown) => e instanceof Error
    && (e.name === "TimeoutError" || e.name === "AbortError" || e.name === "SyntaxError" || (e instanceof TypeError && /fetch failed|terminated/i.test(e.message)));

/** Satu halaman list.do dengan coba ulang untuk galat sementara, HTTP 429/5xx, dan penolakan batas laju Accurate (s:false). */
async function bacaHalaman(creds: AccurateCredentials, jalur: string, halaman: number, tunggu: (ms: number) => Promise<void>): Promise<JawabanHalaman> {
    for (let coba = 0; ; coba++) {
        let alasan: string;
        let tunda = ULANG_HALAMAN_MS[coba];
        try {
            const response = await fetchAccurate(creds, jalur, 60_000);
            if (response.ok) {
                const data = await response.json() as JawabanHalaman;
                if (data.s) return data;
                const pesan = redactAccurateSecrets(String(data.m || JSON.stringify(data)));
                // Bentuk penolakan batas laju yang sama dengan lib/accurate-forward (kenaBatasLaju); s:false lain = bukan sementara.
                if (!/melebihi toleransi|request per detik/i.test(pesan)) throw new Error(`Accurate API returned logical error: ${pesan}`);
                alasan = `Accurate membatasi jumlah permintaan: ${pesan.slice(0, 120)}`;
            } else {
                await response.body?.cancel().catch(() => {});
                if (response.status !== 429 && response.status < 500) throw new Error(`Accurate API Error: HTTP ${response.status}`);
                alasan = `HTTP ${response.status}`;
                const detik = Number(response.headers.get("retry-after"));
                if (tunda !== undefined && Number.isFinite(detik) && detik > 0) tunda = Math.max(tunda, Math.min(detik * 1000, RETRY_AFTER_MAKS_MS));
            }
        } catch (e) {
            if (!galatSementara(e)) throw e;
            // Pesan SyntaxError bisa menggemakan awal badan jawaban -> disaring seperti pesan galat lain.
            alasan = redactAccurateSecrets(`${(e as Error).name}: ${(e as Error).message}`).slice(0, 160);
        }
        if (tunda === undefined) throw new Error(`Accurate halaman ${halaman} gagal ${coba + 1}x berturut-turut (terakhir: ${alasan})`);
        console.warn(`[sync] halaman ${halaman}: ${alasan}; coba ulang ${coba + 1}/${ULANG_HALAMAN_MS.length} dalam ${tunda} ms`);
        await tunggu(tunda);
    }
}

// 1. AccuratePaginator: Generator asinkron pagination + throttle rate limit.
// Catatan: Accurate list.do TANPA parameter `fields` hanya mengembalikan { id } per baris
// (dibuktikan production 2026-07-13: raw_data == {"id":2331}) — fields wajib eksplisit.
// `tunggu` disuntik untuk uji (jeda antarhalaman dan coba ulang).
export async function* AccuratePaginator(
    endpoint: string,
    creds: AccurateCredentials,
    startPage: number = 1,
    fields?: string,
    tunggu: (ms: number) => Promise<void> = delay,
) {
    let currentPage = startPage;
    let pageCount = currentPage;

    while (currentPage <= pageCount) {
        const fieldsParam = fields ? `&fields=${encodeURIComponent(fields)}` : "";
        const data = await bacaHalaman(creds,
            `${endpoint}${endpoint.includes("?") ? "&" : "?"}sp.page=${currentPage}&sp.pageSize=100${fieldsParam}`, currentPage, tunggu);

        if (data.sp && data.sp.pageCount) {
            pageCount = data.sp.pageCount;
        }

        yield {
            data: data.d as Array<Record<string, unknown>>,
            page: currentPage,
            pageCount,
            totalRows: data.sp?.rowCount || 0,
        };

        currentPage++;
        if (currentPage <= pageCount) {
            await tunggu(150); // rate limit Accurate
        }
    }
}

// Helper null-safe: tidak mengarang angka — field absen jadi null, payload utuh tetap di rawData.
const num = (v: unknown): number | null => {
    if (v === undefined || v === null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (v === undefined || v === null ? null : String(v));
const bool = (v: unknown): boolean | null => (v === undefined || v === null ? null : Boolean(v));
const nested = (row: Record<string, unknown>, key: string): Record<string, unknown> =>
    (row[key] && typeof row[key] === "object" ? row[key] as Record<string, unknown> : {});

export type SyncModuleName = "branch" | "auto_number" | "unit" | "employee" | "item" | "item_stock" | "customer" | "sales_invoice" | "sales_return";

// Watermark delta feed ke Web Sales. Sync ini full-resync tiap run, jadi synced_at HANYA
// boleh maju kalau isi barisnya benar-benar berubah — kalau tidak, Web Sales menarik ulang
// seluruh tabel tiap siklus. raw_data dipakai sebagai proxy hash: payload Accurate utuh,
// jadi perubahan kolom apa pun ikut terdeteksi.
/**
 * Alamat customer dari Accurate: billStreet + billCity + billProvince, bagian kosong dibuang.
 * Bukan `shipStreet`: yang dipakai mesin usulan area adalah lokasi outletnya, dan alamat
 * kirim bisa berupa gudang/ekspedisi yang wilayahnya lain sama sekali.
 */
export function alamatAccurate(row: Record<string, unknown>): string | null {
    const bagian = [row.billStreet, row.billCity, row.billProvince]
        .map((v) => String(v ?? "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
    return bagian.length ? bagian.join(", ") : null;
}

const bumpSyncedAt = (table: string) =>
    sql.raw(`CASE WHEN ${table}.raw_data IS DISTINCT FROM excluded.raw_data THEN now() ELSE ${table}.synced_at END`);

/**
 * Pelanggan dan retur: baris hanya ditulis bila isinya berubah, seperti faktur di bawah (dulu ±80 ribu baris ditulis ulang tiap putaran).
 * Kolom turunan ikut dibandingkan, bukan raw_data saja, supaya pemetaan yang dibetulkan di sini tetap sampai ke baris lama. `last_update`
 * tidak dibandingkan: berisi jam simpan bila jawabannya tanpa lastUpdate, dan bila ada nilainya sudah termasuk raw_data.
 */
const barisBerubah = (tabel: typeof customer | typeof salesReturnCache, isi: Record<string, SQL>) => {
    const kolom: Record<string, AnyPgColumn> = getTableColumns(tabel);
    return or(sql`${tabel.rawData} IS DISTINCT FROM excluded."raw_data"`, ...Object.entries(isi).map(([k, v]) => sql`${kolom[k]} IS DISTINCT FROM ${v}`));
};

/**
 * Faktur BERUBAH = baris ditulis dan synced_at maju (P0.1, owner 21 Des 2026). Membandingkan raw_data utuh seperti bumpSyncedAt keliru
 * untuk faktur: list.do (cron) TIDAK membawa detailItem, sedangkan raw_data tersimpan dari detail.do (webhook) membawanya, jadi
 * keduanya SELALU beda. Produksi 21 Des: 389/392 faktur lunas ber-rincian "berubah" tiap putaran -> 303 rb baris ditulis ulang
 * (WAL ±1,8 GB/putaran, 6,4 GB/hari) dan History Penjualan memeriksa ±135 rb faktur tiap run. Kini:
 * - jawaban BER-rincian (detail.do: jumlah_item terisi) -> raw_data dibandingkan utuh (hanya jalur per faktur, murah), dan baris lama
 *   ber-rincian dengan kolom ringkas kosong (±55 rb faktur, jumlah_item NULL) tetap diisi walau isinya sama;
 * - semua jawaban -> kolom yang dipakai layar & feed Web Sales (api/ext/changes): nomor, tanggal, pelanggan, total, sisa, status,
 *   jatuh tempo, umur. `age` hanya bertambah harian untuk faktur BELUM lunas (lunas: beku), jadi itu yang naik sekali sehari;
 * - lastUpdate Accurate (last_update_at) bila jawaban membawanya; createDate pertama kali terisi.
 * Kolom teks `last_update` sengaja TIDAK dibandingkan: detail.do tidak membawa lastUpdate sehingga terisi jam simpan (berubah tiap panggil).
 * ponytail: kolom raw_data list-only yang tidak dipakai (mis. primeReceipt) ikut tertinggal bila kolom di atas sama — sisa sudah di `outstanding`.
 */
const fakturBerubah = sql.raw(`(
    (excluded.jumlah_item IS NOT NULL AND sales_invoice.raw_data IS DISTINCT FROM excluded.raw_data)
    OR (excluded.jumlah_item IS NOT NULL AND sales_invoice.jumlah_item IS NULL)
    OR (sales_invoice.number, sales_invoice.trans_date, sales_invoice.customer_no, sales_invoice.customer_name, sales_invoice.total_amount,
        sales_invoice.outstanding, sales_invoice.status, sales_invoice.due_date, sales_invoice.age)
       IS DISTINCT FROM (excluded.number, excluded.trans_date, excluded.customer_no, excluded.customer_name, excluded.total_amount,
        excluded.outstanding, excluded.status, excluded.due_date, excluded.age)
    OR (excluded.last_update_at IS NOT NULL AND excluded.last_update_at IS DISTINCT FROM sales_invoice.last_update_at)
    OR (sales_invoice.created_at IS NULL AND excluded.created_at IS NOT NULL))`);

// `suspended` hanya ditimpa bila jawaban Accurate MEMBAWA field itu: list.do memintanya eksplisit, tetapi detail.do (jalur webhook)
// bentuknya lain. Field absen = "tidak tahu", bukan "aktif" — pola yang sama dengan cabang pelanggan di bawah.
// raw_data bertipe jsonb tetapi ISINYA STRING JSON (lib/promo-recap, produksi 2026-09-12: jsonb_typeof = "string") -> diurai dulu
// (`#>> '{}'` lalu ::jsonb; berlaku juga bila suatu hari isinya objek).
const suspendedBila = (table: string) =>
    sql.raw(`CASE WHEN (excluded.raw_data #>> '{}')::jsonb -> 'suspended' IS NOT NULL THEN excluded."suspended" ELSE ${table}."suspended" END`);
// Tag divisi barang (cabang order) dengan aturan yang SAMA (O1 putaran 1, butir 10): list.do memintanya eksplisit dan detail.do webhook
// MEMBAWA charField1/2 (probe produksi 12 Okt 2026), tetapi bentuk jawaban tanpa key `charField2` = "tidak tahu" -> cabang lama
// DIPERTAHANKAN, bukan dikosongkan. Key ada (termasuk null/"") = ditimpa: tag dikosongkan di Accurate = tanpa cabang = tak bisa diorder.
const tagBila = (kolom: "branch_id" | "char_field2") =>
    sql.raw(`CASE WHEN (excluded.raw_data #>> '{}')::jsonb -> 'charField2' IS NOT NULL THEN excluded."${kolom}" ELSE item."${kolom}" END`);

/**
 * Satu baris item/list.do (atau detail.do webhook) -> kolom tabel `item`. Murni supaya pemetaan tag divisi bisa diuji tanpa DB.
 * O1 (owner 12 Okt 2026): `charField2` = tag divisi -> cabang (lib/order-cabang). Tag absen/kosong/tak dikenal = branch_id NULL =
 * barang TIDAK bisa diorder (gagal tertutup) — tak dikenal/kosong dihitung pemanggil supaya tidak diam.
 */
export function barisItem(row: Record<string, unknown>, peta: ReadonlyMap<string, number>) {
    const tag = cabangDariTag(row.charField2, peta);
    return {
        jenis: tag.jenis,
        // Key absen = jawaban tanpa tag (cabang lama dipertahankan saat upsert) — tidak dihitung "(kosong)".
        adaTag: "charField2" in row,
        tag: normalNama(row.charField2) || "(kosong)",
        payload: {
            id: Number(row.id),
            no: String(row.no ?? ""),
            name: String(row.name ?? ""),
            itemType: str(row.itemType),
            unitPrice: num(row.unitPrice),
            branchId: tag.branchId,
            suspended: row.suspended === true,
            charField2: str(row.charField2),
            // Barcode (P1.2; probe 23 Des 2026: list.do membawa key upcNo, null bila kosong). Key absen = belum diketahui.
            upcNo: "upcNo" in row ? String(row.upcNo ?? "").trim() : null,
            rawData: JSON.stringify(row),
            lastUpdate: str(row.lastUpdate) ?? new Date().toISOString(),
        },
    };
}

/** Hitungan tag yang membuat barang tak bisa diorder padahal bukan non-jual (tak dikenal / kosong). */
export type TagTakDikenal = Record<string, number>;

/**
 * Upsert baris faktur (list.do cron atau detail.do webhook) ke cache sales_invoice. `q` = transaksi pemanggil bila ada: jalur
 * webhook membaca isi lama, menimpa, dan mencatat perubahan rincian dalam satu transaksi (spec 2026-10-23 §5).
 */
async function upsertSalesInvoiceRows(rows: Array<Record<string, unknown>>, q: Pick<typeof db, "insert"> = db) {
    const payloads = rows.map((row) => ({
        // Supervisor Review (spec 2026-10-16 §3.2): salesman header, Σ qty satuan terkecil, jumlah baris, Σ DPP. list.do tanpa
        // detailItem -> semuanya null -> penjaga di set{} mempertahankan ringkasan dari detail.do.
        ...ringkasFaktur(row),
        id: Number(row.id),
        number: str(row.number ?? row.no),
        transDate: str(row.transDate),
        customerNo: str(nested(row, "customer").customerNo ?? row.customerNo),
        customerName: str(nested(row, "customer").name),
        totalAmount: num(row.totalAmount),
        outstanding: num(row.primeOwing),
        status: str(row.statusName),
        dueDate: str(row.dueDate),
        age: num(row.age),
        rawData: JSON.stringify(isiFaktur(row)),
        lastUpdate: str(row.lastUpdate) ?? new Date().toISOString(),
        lastUpdateAt: parseAccurateDateTime(row.lastUpdate),
        // createDate hanya dikirim detail.do (jalur webhook). Dari list.do nilainya null —
        // COALESCE di set{} menjaga agar cron tidak menghapus yang sudah benar.
        createdAt: parseAccurateDateTime(row.createDate),
    }));
    await q.insert(salesInvoiceCache).values(payloads).onConflictDoUpdate({
        target: salesInvoiceCache.id,
        set: {
            number: sql`excluded."number"`,
            transDate: sql`excluded."trans_date"`,
            customerNo: sql`excluded."customer_no"`,
            customerName: sql`excluded."customer_name"`,
            totalAmount: sql`excluded."total_amount"`,
            outstanding: sql`excluded."outstanding"`,
            status: sql`excluded."status"`,
            dueDate: sql`excluded."due_date"`,
            age: sql`excluded."age"`,
            // JANGAN menimpa rincian baris dengan jawaban yang tidak punya rincian.
            // `list.do` (cron) tidak mengirim `detailItem`; `detail.do` (webhook) iya.
            // Tanpa penjagaan ini, sync terjadwal menghapus satu-satunya salinan baris
            // faktur yang dipakai Rekap Promo DAN verifikasi balik (butir 4.30) — dan
            // keduanya lalu melaporkan "tidak ada apa-apa" dengan nada meyakinkan.
            // ponytail: cocokkan teksnya, karena raw_data tersimpan sebagai STRING JSON
            // di kolom jsonb sehingga operator `?` tidak bisa dipakai. Kalau suatu saat
            // penyimpanannya diperbaiki jadi objek, ganti dengan `raw_data ? 'detailItem'`.
            //
            // Percepatan 19 Des 2026 (hasil SAMA, lihat tabel kebenaran di uji): bentuk lama membongkar raw_data LAMA (±10 KB, TOAST)
            // untuk SETIAP baris yang disinkronkan — 302 rb faktur, 4x sehari, plus penambal tiap menit; log Postgres mencatat puluhan
            // kueri > 1 dtk per setengah jam darinya. `jumlah_item` terisi hanya dari jawaban ber-rincian (ringkasFaktur), dan di
            // produksi 19 Des 2026 SELURUH 104.395 faktur ber-`jumlah_item` terbukti memuat detailItem (0 pengecualian). Jadi baris lama
            // ber-`jumlah_item` pasti ber-rincian -> dipertahankan TANPA membongkar teksnya. Arah sebaliknya TIDAK berlaku (54.994 faktur
            // lama ber-rincian dengan `jumlah_item` kosong), karena itu baris tanpa `jumlah_item` tetap diperiksa teksnya seperti semula.
            rawData: sql`case when excluded."raw_data"::text like '%detailItem%' then excluded."raw_data"
                              when sales_invoice.jumlah_item is not null then sales_invoice.raw_data
                              when sales_invoice.raw_data::text not like '%detailItem%' then excluded."raw_data"
                              else sales_invoice.raw_data end`,
            lastUpdate: sql`excluded."last_update"`,
            // COALESCE: kalau Accurate tidak mengirim lastUpdate di satu panggilan,
            // jangan hapus nilai yang sudah benar (pelajaran dari raw_data yang tertimpa).
            lastUpdateAt: sql`coalesce(excluded."last_update_at", sales_invoice.last_update_at)`,
            createdAt: sql`coalesce(excluded."created_at", sales_invoice.created_at)`,
            // Ringkasan Supervisor Review mengikuti aturan raw_data di atas: jawaban TANPA rincian (list.do -> null) tidak
            // mengosongkan; jawaban BER-rincian (qty_total terisi) menang utuh — termasuk salesman yang dikosongkan di Accurate,
            // yang dengan coalesce polos akan tertinggal salesman lama.
            salesmanId: sql`case when excluded."qty_total" is not null then excluded."salesman_id" else sales_invoice.salesman_id end`,
            qtyTotal: sql`coalesce(excluded."qty_total", sales_invoice.qty_total)`,
            jumlahItem: sql`coalesce(excluded."jumlah_item", sales_invoice.jumlah_item)`,
            dpp: sql`coalesce(excluded."dpp", sales_invoice.dpp)`,
            // Hanya dari jawaban ber-rincian (ringkasFaktur), jadi selalu sejalan dengan raw_data yang dipertahankan di atas.
            cabangFaktur: sql`coalesce(excluded."cabang_faktur", sales_invoice.cabang_faktur)`,
            // Baris hanya ditulis bila fakturBerubah (setWhere), jadi setiap tulisan = perubahan nyata.
            syncedAt: sql`now()`,
        },
        setWhere: fakturBerubah,
    });
}

// 2. Registry modul sync: endpoint + fields (WAJIB — list.do tanpa `fields` hanya
// mengembalikan { id }, dibuktikan live production 2026-07-13) + upsert per halaman.
const SYNC_MODULES: Record<SyncModuleName, {
    endpoint: string;
    fields: string;
    upsertPage: (rows: Array<Record<string, unknown>>) => Promise<void | TagTakDikenal>;
}> = {
    // Cabang: 22 baris, satu halaman. Kecil tapi WAJIB — penomoran faktur Accurate berjalan
    // per cabang, jadi order tanpa branchId yang benar akan masuk urutan cabang default.
    // `defaultBranch`/`suspended` ikut diminta; kalau Accurate tidak mengenalnya, field itu
    // DIABAIKAN DIAM-DIAM (tidak error) dan kolomnya tetap default — periksa hasil sync
    // pertama, jangan asumsikan terisi.
    branch: {
        endpoint: "/branch/list.do",
        fields: "id,name,defaultBranch,suspended,lastUpdate",
        upsertPage: async (rows) => {
            const payloads = rows.map((row) => ({
                id: Number(row.id),
                name: String(row.name ?? ""),
                defaultBranch: row.defaultBranch === true,
                suspended: row.suspended === true,
                rawData: JSON.stringify(row),
                lastUpdate: str(row.lastUpdate) ?? new Date().toISOString(),
            }));
            await db.insert(branch).values(payloads).onConflictDoUpdate({
                target: branch.id,
                set: {
                    name: sql`excluded."name"`,
                    defaultBranch: sql`excluded."default_branch"`,
                    suspended: sql`excluded."suspended"`,
                    rawData: sql`excluded."raw_data"`,
                    lastUpdate: sql`excluded."last_update"`,
                    syncedAt: bumpSyncedAt("branch"),
                },
            });
        },
    },
    // Penomoran dokumen. Kecil (155 baris) tapi wajib: seri Faktur Penjualan (`SI`) inilah
    // yang dikirim sebagai `typeAutoNumber` supaya nomor faktur mengikuti cabangnya.
    // auto-number/list.do TIDAK punya rujukan cabang dan detail.do-nya 404 (probe 2026-09-09),
    // jadi pemetaan cabang->seri hidup di branch.si_auto_number_id, bukan di sini.
    auto_number: {
        endpoint: "/auto-number/list.do",
        fields: "id,name,transactionType,autoNumberType,counterDigit,suspended",
        upsertPage: async (rows) => {
            const payloads = rows.map((row) => ({
                id: Number(row.id),
                name: String(row.name ?? ""),
                transactionType: String(row.transactionType ?? ""),
                autoNumberType: String(row.autoNumberType ?? ""),
                counterDigit: row.counterDigit === null || row.counterDigit === undefined ? null : Number(row.counterDigit),
                suspended: row.suspended === true,
                rawData: JSON.stringify(row),
            }));
            await db.insert(accurateAutoNumber).values(payloads).onConflictDoUpdate({
                target: accurateAutoNumber.id,
                set: {
                    name: sql`excluded."name"`,
                    transactionType: sql`excluded."transaction_type"`,
                    autoNumberType: sql`excluded."auto_number_type"`,
                    counterDigit: sql`excluded."counter_digit"`,
                    suspended: sql`excluded."suspended"`,
                    rawData: sql`excluded."raw_data"`,
                    syncedAt: bumpSyncedAt("accurate_auto_number"),
                },
            });
        },
    },
    // Master satuan: 37 baris. Sumber `detailItem[].itemUnitId` saat membuat faktur, dan
    // ruang id-nya sama dengan item.unitNId (dibuktikan 2026-09-09).
    unit: {
        endpoint: "/unit/list.do",
        fields: "id,name,suspended",
        upsertPage: async (rows) => {
            const payloads = rows.map((row) => ({
                id: Number(row.id),
                name: String(row.name ?? "").trim().toUpperCase(),
                suspended: row.suspended === true,
                rawData: JSON.stringify(row),
            }));
            await db.insert(accurateUnit).values(payloads).onConflictDoUpdate({
                target: accurateUnit.id,
                set: {
                    name: sql`excluded."name"`,
                    suspended: sql`excluded."suspended"`,
                    rawData: sql`excluded."raw_data"`,
                    syncedAt: bumpSyncedAt("accurate_unit"),
                },
            });
        },
    },
    // Sumber `masterSalesmanId` baris faktur. `salesman/list.do` TIDAK ADA (404 "URL API tidak
    // tepat", diuji live 2026-09-12); salesman adalah pegawai bertanda `salesman: true`, dan
    // `number`-nya sama persis dengan kode salesman internal kita.
    employee: {
        endpoint: "/employee/list.do",
        fields: "id,number,name,branchId,salesman,suspended",
        upsertPage: async (rows) => {
            const payloads = rows.map((row) => ({
                id: Number(row.id),
                number: String(row.number ?? "").trim().toUpperCase(),
                name: String(row.name ?? "").trim(),
                branchId: num(row.branchId),
                salesman: row.salesman === true,
                suspended: row.suspended === true,
                rawData: JSON.stringify(row),
            }));
            await db.insert(accurateEmployee).values(payloads).onConflictDoUpdate({
                target: accurateEmployee.id,
                set: {
                    number: sql`excluded."number"`,
                    name: sql`excluded."name"`,
                    branchId: sql`excluded."branch_id"`,
                    salesman: sql`excluded."salesman"`,
                    suspended: sql`excluded."suspended"`,
                    rawData: sql`excluded."raw_data"`,
                    syncedAt: bumpSyncedAt("accurate_employee"),
                },
            });
        },
    },
    item: {
        endpoint: "/item/list.do",
        // "id" wajib eksplisit — Accurate TIDAK menyertakannya otomatis saat fields diisi
        // (dibuktikan live 2026-07-13: tanpa "id" → NaN saat insert, primary key gagal).
        // O1 (probe produksi 12 Okt 2026): charField2 = tag divisi (-> cabang), charField1 = perusahaan principal, preferedVendor =
        // pemasok utama (dua terakhir hanya di raw_data). itemCategory TIDAK dipakai (4.087 barang "Umum").
        fields: "id,no,name,unitPrice,itemType,charField1,charField2,suspended,preferedVendor,upcNo,lastUpdate",
        upsertPage: async (rows) => {
            // 22 baris; dibaca per halaman supaya cabang yang baru tersinkron langsung terpakai. Modul branch berjalan lebih dulu di cron.
            const peta = petaCabang(await db.select({ id: branch.id, name: branch.name }).from(branch));
            const takDikenal: TagTakDikenal = {};
            const payloads = rows.map((row) => {
                const b = barisItem(row, peta);
                if (b.adaTag && (b.jenis === "tak_dikenal" || b.jenis === "kosong")) takDikenal[b.tag] = (takDikenal[b.tag] ?? 0) + 1;
                return b.payload;
            });
            await db.insert(item).values(payloads).onConflictDoUpdate({
                target: item.id,
                set: {
                    no: sql`excluded."no"`,
                    name: sql`excluded."name"`,
                    itemType: sql`excluded."itemType"`,
                    unitPrice: sql`excluded."unitPrice"`,
                    // Tag divisi ditimpa bila jawaban MEMBAWA key charField2 (lihat tagBila); key absen = cabang lama tetap.
                    branchId: tagBila("branch_id"),
                    charField2: tagBila("char_field2"),
                    suspended: suspendedBila("item"),
                    upcNo: sql`COALESCE(excluded."upc_no", item."upc_no")`,
                    rawData: sql`excluded."raw_data"`,
                    lastUpdate: sql`excluded."last_update"`,
                    syncedAt: bumpSyncedAt("item"),
                },
            });
            return takDikenal;
        },
    },
    // Endpoint terpisah dari /item/list.do (dibuktikan live 2026-07-28) — tidak punya lastUpdate,
    // hanya mengembalikan item yang punya stok tercatat. Upsert HANYA kolom stok: item module
    // (di atas) tetap otoritas untuk name/unitPrice/itemType/rawData, supaya insert parsial dari
    // sini (name/no saja, tanpa unitPrice/itemType) tidak menimpa data lebih lengkap yang sudah ada.
    // Gudang GD01 saja (owner 31 Okt 2026: stok yang dilihat sales saat order), bukan agregat semua gudang (GD0BS = barang rusak dll).
    // Barang yang tidak muncul di daftar GD01 dinolkan di syncModule sesudah satu putaran penuh.
    item_stock: {
        endpoint: `/item/list-stock.do?warehouseName=${GUDANG_STOK}`,
        fields: "id,no,name,quantity,quantityInAllUnit",
        upsertPage: async (rows) => {
            const payloads = rows.map((row) => ({
                id: Number(row.id),
                no: String(row.no ?? ""),
                name: String(row.name ?? ""),
                quantity: num(row.quantity),
                quantityInAllUnit: str(row.quantityInAllUnit),
            }));
            await db.insert(item).values(payloads).onConflictDoUpdate({
                target: item.id,
                set: {
                    quantity: sql`excluded."quantity"`,
                    quantityInAllUnit: sql`excluded."quantity_in_all_unit"`,
                    syncedAt: sql`CASE WHEN "item"."quantity" IS DISTINCT FROM excluded."quantity" THEN now() ELSE "item"."synced_at" END`,
                },
            });
        },
    },
    customer: {
        endpoint: "/customer/list.do",
        // billStreet/City/Province ditambahkan 2026-09-03. Accurate PUNYA alamatnya sejak
        // dulu (ACCURATE_API_REFERENCE.md:281); kolomnya kosong bukan karena Accurate tidak
        // mengirim, tapi karena tidak pernah diminta di sini. Alamat = satu-satunya sinyal
        // mesin usulan area, dan tanpa itu cakupannya runtuh ~79% -> ~21%.
        // `category` = TIPE OUTLET, `branch` = cabang pemilik pelanggan; keduanya hanya datang
        // sebagai OBJEK. Varian datar (categoryId/branchId/salesman) diabaikan diam-diam oleh
        // list.do — dibuktikan probe live 2026-09-09.
        // `suspended` (O1, 12 Okt 2026): pelanggan suspended tidak bisa dipilih untuk order baru (lib/order-cabang).
        // `notes` (owner 17 Nov 2026): catatan "Hendra" = keputusan manual (lib/pelanggan-hendra). Tanpa ini pengamat di jalur sync
        // tidak mengenali pelanggan Hendra, dan sync menimpa raw_data webhook (detail.do, membawa notes) dengan jawaban tanpa notes.
        fields: "id,customerNo,name,balance,customerLimitAmount,customerLimitAmountValue,customerLimitAge,customerLimitAgeValue,billStreet,billCity,billProvince,priceCategory,category,branch,suspended,notes,lastUpdate",
        upsertPage: async (rows) => {
            // Owner 17 Nov 2026 (lib/pelanggan-hendra): salinan SEBELUM upsert, untuk mengamati simpanan baru (menit simpan) dan
            // perubahan limit pelanggan bercatatan Hendra. Jalur ini dipakai cron sync DAN webhook (upsertMasterById).
            const lamaHendra = await bacaSalinanLama(rows.map((r) => Number(r.id)).filter(Number.isFinite));
            const payloads = rows.map((row) => ({
                id: Number(row.id),
                customerNo: String(row.customerNo ?? ""),
                name: String(row.name ?? ""),
                balance: num(row.balance),
                creditLimitEnabled: bool(row.customerLimitAmount),
                creditLimitAmount: num(row.customerLimitAmountValue),
                creditAgeLimitEnabled: bool(row.customerLimitAge),
                creditAgeLimitDays: num(row.customerLimitAgeValue),
                alamat: alamatAccurate(row),
                // priceCategory datang sebagai objek {id,name} — penentu tier harga pelanggan.
                priceCategoryId: num((row.priceCategory as Record<string, unknown> | undefined)?.id),
                priceCategoryName: str((row.priceCategory as Record<string, unknown> | undefined)?.name),
                categoryId: num((row.category as Record<string, unknown> | undefined)?.id ?? row.categoryId),
                categoryName: str((row.category as Record<string, unknown> | undefined)?.name) || str(row.customerCategoryName),
                // DUA bentuk, dan keduanya nyata. `list.do` (cron) mengirim `branch` sebagai
                // OBJEK; `detail.do` (jalur webhook) mengirim `branchId` DATAR plus
                // `customerBranchName`, tanpa objek `branch` sama sekali. Membaca objeknya saja
                // membuat setiap pelanggan yang disegarkan webhook KEHILANGAN cabangnya —
                // dan cabang adalah penentu harga (satu baris harga per kategori x satuan x
                // CABANG). Akibatnya di produksi 2026-09-12: 84 pelanggan tanpa cabang, harga
                // jatuh ke cabang lain, dan 11 baris SATU SAMA ditahan sebagai "harga tidak
                // sesuai" padahal harga di Accurate sudah benar.
                branchId: num((row.branch as Record<string, unknown> | undefined)?.id ?? row.branchId),
                branchName: str((row.branch as Record<string, unknown> | undefined)?.name) || str(row.customerBranchName),
                suspended: row.suspended === true,
                rawData: JSON.stringify(row),
                lastUpdate: str(row.lastUpdate) ?? new Date().toISOString(),
            }));
            const isi = {
                customerNo: sql`excluded."customerNo"`,
                name: sql`excluded."name"`,
                balance: sql`excluded."balance"`,
                creditLimitEnabled: sql`excluded."credit_limit_enabled"`,
                creditLimitAmount: sql`excluded."credit_limit_amount"`,
                creditAgeLimitEnabled: sql`excluded."credit_age_limit_enabled"`,
                creditAgeLimitDays: sql`excluded."credit_age_limit_days"`,
                priceCategoryId: sql`excluded."price_category_id"`,
                categoryId: sql`excluded."category_id"`,
                categoryName: sql`excluded."category_name"`,
                // COALESCE, bukan timpa: jawaban yang tidak membawa cabang tidak boleh
                // MENGHAPUS cabang yang sudah benar. Bentuk jawaban Accurate berbeda antar
                // endpoint, dan pelajaran yang sama sudah dibayar dua kali hari ini —
                // raw_data faktur dan cabang pelanggan. Kosong berarti "tidak tahu",
                // bukan "tidak punya".
                branchId: sql`coalesce(excluded."branch_id", customer.branch_id)`,
                branchName: sql`coalesce(nullif(excluded."branch_name", ''), customer.branch_name)`,
                priceCategoryName: sql`excluded."price_category_name"`,
                suspended: suspendedBila("customer"),
                // ISI KALAU KOSONG, tidak pernah menimpa. Alamat dari `Master Area Heinz`
                // sudah dinormalkan tangan dan memuat `Kel./Kec.` yang dibaca parseKelKec();
                // yang dari Accurate mentah dan sering tanpa keduanya. Menimpa = menukar
                // sinyal bagus dengan sinyal buruk, diam-diam, 4x sehari.
                // nullif: alamat Accurate yang kosong tidak boleh "mengisi" apa pun.
                alamat: sql`CASE WHEN coalesce(customer.alamat, '') = ''
                                 THEN nullif(excluded."alamat", '')
                                 ELSE customer.alamat END`,
            };
            await db.insert(customer).values(payloads).onConflictDoUpdate({
                target: customer.id,
                set: { ...isi, rawData: sql`excluded."raw_data"`, lastUpdate: sql`excluded."last_update"`, syncedAt: sql`now()` },
                setWhere: barisBerubah(customer, isi),
            });
            await amatiHalamanPelanggan(rows, lamaHendra); // tidak pernah melempar
        },
    },
    sales_invoice: {
        endpoint: "/sales-invoice/list.do",
        // Verifikasi live 2026-07-28: outstanding/outstandingAmount/remainingAmount/paidAmount/
        // status/paymentTermName/customerName/branchName TIDAK ADA (diterima Accurate tapi selalu
        // kosong). Nama field yang benar: statusName, age, dueDate, customer (objek bersarang).
        // Verifikasi live 2026-08-19: sisa piutang ADA, namanya `primeOwing` (bukan `outstanding`)
        // — terbukti terisi di list.do, mis. 396000.945944. Bentuk yang sama juga ada di detail.do,
        // jadi jalur webhook (upsertSalesInvoiceById -> upsertPage ini) ikut mengisinya.
        fields: "id,number,customerNo,customer,totalAmount,transDate,dueDate,statusName,age,lastUpdate,primeOwing,primeReceipt",
        upsertPage: (rows) => upsertSalesInvoiceRows(rows),
    },
    sales_return: {
        endpoint: "/sales-return/list.do",
        // status/customerName: nama field belum diketahui (diuji live, tidak muncul) — TBD.
        fields: "id,number,customerNo,totalAmount,transDate,lastUpdate",
        upsertPage: async (rows) => {
            const payloads = rows.map((row) => ({
                id: Number(row.id),
                number: str(row.number ?? row.no),
                transDate: str(row.transDate),
                customerNo: str(nested(row, "customer").customerNo ?? row.customerNo),
                customerName: str(nested(row, "customer").name ?? row.customerName),
                totalAmount: num(row.totalAmount),
                status: str(row.status ?? row.statusName),
                rawData: JSON.stringify(isiRetur(row)),
                lastUpdate: str(row.lastUpdate) ?? new Date().toISOString(),
            }));
            const isi = {
                number: sql`excluded."number"`,
                transDate: sql`excluded."trans_date"`,
                customerNo: sql`excluded."customer_no"`,
                customerName: sql`excluded."customer_name"`,
                totalAmount: sql`excluded."total_amount"`,
                status: sql`excluded."status"`,
            };
            await db.insert(salesReturnCache).values(payloads).onConflictDoUpdate({
                target: salesReturnCache.id,
                set: { ...isi, rawData: sql`excluded."raw_data"`, lastUpdate: sql`excluded."last_update"`, syncedAt: sql`now()` },
                setWhere: barisBerubah(salesReturnCache, isi),
            });
        },
    },
};

export const SYNC_MODULE_NAMES = Object.keys(SYNC_MODULES) as SyncModuleName[];

/** Sisa di atas ini = belum lunas; ambang yang sama dengan Form Tagihan/nota (lib/form-kontrol/nota-db `outstanding > 0.5`). */
export const SISA_MIN = 0.5;

/**
 * Faktur BELUM LUNAS menurut Accurate, id -> sisa (> SISA_MIN): list.do `outstandingFilter=true` urut id, ±400 halaman (±4 menit, sampel
 * baca-saja produksi 21 Des 2026: 23.143 faktur, sama persis dengan cache kecuali 3 hantu). Dipakai sapuan sisa tagihan
 * (app/api/cron/webhook-backfill ?hantu=sisa). BUKAN bukti hapus: paging offset bisa melompati baris yang berubah saat sapuan,
 * jadi vonis tetap detail.do per faktur (fakturSudahTiada).
 */
export async function sisaBelumLunasAccurate(creds: AccurateCredentials, tunggu: (ms: number) => Promise<void> = delay) {
    const sisa = new Map<number, number>();
    let rowCount = 0;
    for await (const h of AccuratePaginator("/sales-invoice/list.do?outstandingFilter=true&sp.sort=id%7Casc", creds, 1, "id,primeOwing", tunggu)) {
        rowCount = h.totalRows;
        for (const r of h.data) if (Number(r.primeOwing) > SISA_MIN) sisa.set(Number(r.id), Number(r.primeOwing));
    }
    return { sisa, rowCount };
}

/**
 * Calon hantu = belum lunas di cache tetapi tidak ada di daftar belum lunas Accurate. Pagar: daftar Accurate yang terpotong/salah database
 * membuat hampir SEMUA faktur jadi calon -> `terlaluBanyak` (lebih dari 50 atau 2 % cache), pemanggil berhenti tanpa memanggil detail.do.
 */
export function calonHantuSisa(idCache: readonly number[], idAccurate: Pick<ReadonlySet<number>, "has">) {
    const calon = idCache.filter((id) => !idAccurate.has(id));
    const batas = Math.max(50, Math.ceil(idCache.length * 0.02));
    return { calon, batas, terlaluBanyak: calon.length > batas };
}

/**
 * Faktur belum lunas di Accurate yang sisanya di cache tidak sama (selisih > SISA_MIN), termasuk yang di cache sudah lunas atau belum ada.
 * `cache` = faktur belum lunas di cache (id -> sisa). Nilai sapuan TIDAK ditulis langsung: webhook bisa lebih baru daripada halaman yang
 * terbaca beberapa menit sebelumnya, jadi pemanggil menyegarkannya lewat detail.do.
 */
export function selisihSisa(cache: ReadonlyMap<number, number>, accurate: ReadonlyMap<number, number>): number[] {
    return [...accurate].flatMap(([id, sisa]) => (Math.abs(sisa - (cache.get(id) ?? 0)) > SISA_MIN ? [id] : []));
}

/** Baris sync_state untuk sapuan sisa tagihan (bukan modul syncModule). */
const MODUL_SAPUAN_SISA = "sisa_tagihan";

/** Catat sapuan sisa yang TUNTAS; yang disimpan = jam MULAI (halaman pertama dibaca saat itu, jadi tidak mengaku lebih baru). */
export async function catatSapuanSisa(mulai: Date) {
    const isi = { lastSyncTimestamp: mulai.toISOString(), status: "idle", updatedAt: new Date() };
    await db.insert(syncState).values({ module: MODUL_SAPUAN_SISA, ...isi }).onConflictDoUpdate({ target: syncState.module, set: isi });
}

/** Sapuan sisa tuntas terakhir, ISO: `mulai` = data cache sudah dicocokkan per jam ini; `selesai` = sejak jam ini hasilnya utuh di cache. */
export type SapuanSisa = { mulai: string; selesai: string };
export async function bacaSapuanSisa(): Promise<SapuanSisa | null> {
    const [s] = await db.select({ mulai: syncState.lastSyncTimestamp, selesai: syncState.updatedAt }).from(syncState)
        .where(eq(syncState.module, MODUL_SAPUAN_SISA)).limit(1);
    return s?.mulai && s.selesai ? { mulai: s.mulai, selesai: s.selesai.toISOString() } : null;
}

// 2b. Refresh SATU faktur dari webhook "Faktur Penjualan".
// detail.do terlalu mahal untuk sync massal (1 panggilan per faktur), tapi di jalur webhook
// justru pas: 1 event = 1 faktur yang memang baru berubah, plus baris item ikut terbawa.
// Sisa tagihan sendiri kini juga ada di list.do lewat `primeOwing`, jadi cron tidak lagi
// tertinggal soal itu (verifikasi live 2026-08-19).
// Idempoten: upsert by primary key, jadi retry webhook Accurate aman diulang.
// Dibedakan dari Error biasa supaya pemanggil bisa memisahkan "faktur sudah dihapus di Accurate"
// (kondisi normal, tidak perlu dicoba lagi) dari kegagalan nyata seperti timeout atau sesi mati.
export class AccurateInvoiceGoneError extends Error {
    constructor(public readonly invoiceId: number) {
        super(`Faktur ${invoiceId} tidak ada lagi di Accurate (detail.do)`);
        this.name = "AccurateInvoiceGoneError";
    }
}

/**
 * Jawaban detail.do faktur yang MEMBUKTIKAN fakturnya sudah tidak ada di Accurate. Dua bentuk:
 * - `s:true` dengan `d` kosong — dibuktikan live 2026-08-21 pada 20 id dari webhook_events.log.
 * - `s:false` dengan `d: ["Faktur Penjualan tidak tepat"]` — faktur dihapus (sebagian dibuat ulang
 *   dengan nomor sama, id baru), probe produksi 15 Okt 2026: 164 baris hantu, sisa ±Rp 86 jt.
 * Selain itu (sesi mati, galat lain, `s:false` tanpa pesan) BUKAN bukti: pemanggil menghapus baris
 * cache atas dasar ini, jadi yang ragu jatuh ke galat biasa dan dicoba lagi.
 * `jenis` = nama dokumen di pesan Accurate; "Retur Penjualan tidak tepat" dibaca live 24 Des 2026, "Pelanggan" dan "Barang & Jasa" 25 Des 2026.
 */
export function fakturSudahTiada(body: unknown, jenis: "Faktur Penjualan" | "Retur Penjualan" | "Pelanggan" | "Barang & Jasa" = "Faktur Penjualan"): boolean {
    const b = body as { s?: unknown; d?: unknown } | null;
    if (b?.s === true && !b.d) return true;
    return b?.s === false && Array.isArray(b.d)
        && b.d.some((m) => typeof m === "string" && m.trim().replace(/\.$/, "").toLowerCase() === `${jenis} tidak tepat`.toLowerCase());
}

/**
 * Satu pelanggan/barang yang diberitahukan webhook -> segarkan cache master kita.
 *
 * Kenapa perlu: master `customer` dan `item` adalah SALINAN hasil sync, bukan sambungan
 * langsung. Kategori harga pelanggan yang diubah di Accurate tidak terlihat sampai cron
 * berikutnya (4x sehari) — dan gerbang validasi memakai kategori itu untuk menentukan harga.
 * Nyata terjadi 2026-09-11: kategori HINDA MART diubah ke TT, tetapi 11 baris faktur tetap
 * tertahan karena cache masih MT.
 *
 * `detail.do` dipakai, sama seperti jalur faktur. Kalau field kunci (`customerNo`/`no`) tidak
 * ada pada jawabannya, barisnya TIDAK ditulis: menimpa master dengan nilai kosong jauh lebih
 * buruk daripada menunggu cron.
 *
 * Master yang dihapus di Accurate dibuang dari cache, dengan bukti yang sama dengan retur: pesan "… tidak tepat" pada database faktur.
 */
export async function upsertMasterById(
    kind: "customer" | "item", id: number, creds: AccurateCredentials, asal = "webhook",
): Promise<{ kind: string; id: number; code: string }> {
    const path = kind === "customer" ? "customer" : "item";
    const res = await fetchAccurate(creds, `/${path}/detail.do?id=${id}`);
    if (!res.ok) throw new Error(`detail.do ${kind} ${id}: HTTP ${res.status}`);
    const body = await res.json();
    const dbFaktur = String(process.env.ACCURATE_INVOICE_DB_ID || "").trim();
    if (body?.s === false && fakturSudahTiada(body, kind === "customer" ? "Pelanggan" : "Barang & Jasa") && dbFaktur && String(creds.databaseId ?? "") === dbFaktur) {
        const lama = kind === "customer" ? await db.delete(customer).where(eq(customer.id, id)).returning({ kode: customer.customerNo }) : await db.delete(item).where(eq(item.id, id)).returning({ kode: item.no });
        return { kind, id, code: `${lama[0]?.kode ?? id} dibuang` };
    }
    const row = body?.d as Record<string, unknown> | undefined;
    if (!row) throw new Error(`detail.do ${kind} ${id}: respons tanpa data`);

    const code = String((kind === "customer" ? row.customerNo : row.no) ?? "").trim();
    if (!code) throw new Error(`detail.do ${kind} ${id}: tanpa ${kind === "customer" ? "customerNo" : "no"}; tidak ditulis`);

    const takDikenal = await SYNC_MODULES[kind].upsertPage([row]);
    if (kind === "customer") await lepasTerlindungi([row], tulisPelanggan(creds), asal); // tidak pernah melempar
    if (takDikenal && Object.keys(takDikenal).length) {
        console.warn(`[sync] webhook item ${code}: tag charField2 tanpa cabang -> tidak bisa diorder: ${JSON.stringify(takDikenal)}`);
    }
    return { kind, id, code };
}

/**
 * Jam simpan Accurate dari stok terakhir yang dipakai, per barang: kiriman yang tiba terlambat tidak menimpa stok yang lebih baru.
 * ponytail: ingatan per proses (satu kontainer web); sesudah restart, kiriman lama ditahan STOK_BASI_MS. Tersisa: dua kiriman yang ditulis
 * bersamaan, atau halaman item_stock yang dibaca sesaat sebelum transaksi, bisa menang; transaksi atau sync berikutnya membetulkannya.
 */
const jamStok = new Map<number, number>();
/** Stok GD01 dari webhook -> `item` (kolom yang sama dengan modul item_stock). Barang yang belum ada di cache dilewati. Mengembalikan jumlah baris berubah. */
export async function simpanStokWebhook(stok: readonly StokWebhook[]): Promise<number> {
    const baru = stok.filter((s) => (jamStok.get(s.id) ?? 0) <= s.pada);
    if (!baru.length) return 0;
    const satuan = new Map((await db.select({ id: item.id, unit1Name: item.unit1Name, unit2Name: item.unit2Name, unit3Name: item.unit3Name, unit4Name: item.unit4Name, unit5Name: item.unit5Name,
        ratio2: item.ratio2, ratio3: item.ratio3, ratio4: item.ratio4, ratio5: item.ratio5 }).from(item).where(inArray(item.id, baru.map((s) => s.id)))).map((r) => [r.id, r]));
    let berubah = 0;
    // Satu UPDATE per barang: tidak pernah memegang kunci dua baris, jadi tidak saling kunci dengan sync atau kiriman lain.
    for (const { id, qty, pada } of baru) {
        const s = satuan.get(id);
        if (!s || (jamStok.get(id) ?? 0) > pada) continue;
        jamStok.set(id, pada);
        const r = await db.update(item).set({ quantity: qty, quantityInAllUnit: teksStok(qty, rasioSatuan(s)), syncedAt: new Date() })
            .where(and(eq(item.id, id), sql`${item.quantity} IS DISTINCT FROM ${qty}`)).returning({ id: item.id });
        berubah += r.length;
    }
    return berubah;
}

/**
 * Satu retur -> cache sales_return (kolom yang sama dengan list.do) dan barangnya ke retur_barang, untuk target program toko. Dipanggil webhook dan lib/form-kontrol/omzet-segar. Baris dibuang hanya dengan dua bukti: Accurate
 * mengabarkan DELETE DAN detail.do pada database faktur menyatakan retur itu tidak ada. Selain itu, tanpa data = galat biasa.
 * ponytail: retur tidak punya penanda coba-lagi seperti faktur. Simpan yang gagal diisi sync 4x sehari; hapus yang gagal meninggalkan barisnya
 * (seperti sebelum ada webhook retur). Tambah penanda bila baris sisa seperti itu benar-benar muncul.
 */
/** Barang satu retur beserta diskon dan keterangannya. Baris berharga nol = bonus: jumlahnya nol, sama dengan omzet_barang_hari. */
export const barangRetur = (rinci: readonly Record<string, unknown>[]) => rinci.flatMap((x) => {
    const no = String(nested(x, "item").no ?? "").trim(), harga = num(x.unitPrice) ?? 0;
    return no ? [{ no, dpp: num(x.dppAmount) ?? 0, qty: harga === 0 ? 0 : num(x.quantityDefault) || (num(x.quantity) ?? 0) * (num(x.unitRatio) || 1), ...diskonBaris(x) }] : [];
});
export async function upsertSalesReturnById(id: number, dihapus: boolean, creds: AccurateCredentials): Promise<{ kind: "sales_return"; id: number; code: string }> {
    const res = await fetchAccurate(creds, `/sales-return/detail.do?id=${id}`);
    if (!res.ok) throw new Error(`detail.do retur ${id}: HTTP ${res.status}`);
    const body = await res.json() as { s?: unknown; d?: unknown } | null;
    const row = body?.s === true && body.d ? body.d as Record<string, unknown> : null;
    if (!row) {
        const dbFaktur = String(process.env.ACCURATE_INVOICE_DB_ID || "").trim();
        if (!dihapus || !fakturSudahTiada(body, "Retur Penjualan") || !dbFaktur || String(creds.databaseId ?? "") !== dbFaktur) throw new Error(`detail.do retur ${id}: respons tanpa data`);
        const [lama] = await db.delete(salesReturnCache).where(eq(salesReturnCache.id, id)).returning({ number: salesReturnCache.number });
        return { kind: "sales_return", id, code: `${lama?.number ?? id} dibuang` };
    }
    const code = str(row.number);
    if (!code || !str(row.transDate) || num(row.totalAmount) == null) throw new Error(`detail.do retur ${id}: tanpa nomor, tanggal, atau nilai; tidak ditulis`);
    await SYNC_MODULES.sales_return.upsertPage([{ id, number: code, customer: row.customer, customerNo: row.customerNo, totalAmount: row.totalAmount, transDate: row.transDate, lastUpdate: row.lastUpdate }]);
    if (!Array.isArray(row.detailItem)) throw new Error(`detail.do retur ${id}: tanpa rincian barang`);
    const isi = { total: num(row.totalAmount)!, barang: barangRetur(row.detailItem), diskon: num(row.cashDiscount) ?? 0, keterangan: (str(row.description) ?? "").trim(), diambilPada: new Date() };
    await db.insert(returBarang).values({ returId: id, ...isi }).onConflictDoUpdate({ target: returBarang.returId, set: isi });
    return { kind: "sales_return", id, code };
}

/** Kunci per faktur di dalam transaksi: dua event untuk faktur yang sama tidak membaca isi lama yang sama (spec 2026-10-23 §8). */
const kunciFaktur = (tx: Tx, id: number) =>
    tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`sales_invoice:${id}`}, 0))`);

/** Alasan galat untuk log: cause (alasan Postgres) didahulukan, karena pesan Drizzle sendiri ("Failed query ... params:") memuat data faktur/pelanggan. */
const sebab = (e: unknown) => e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e);

/**
 * Simpan baris perubahan rincian di SAVEPOINT (drizzle tx.transaction bersarang). Gagal (tabel belum ada karena migrasi belum jalan,
 * data aneh) TIDAK membatalkan upsert cache di transaksi yang sama: pencatatan tidak boleh menahan faktur (spec 2026-10-23 §8).
 */
async function catatPerubahan(tx: Tx, id: number, hitung: () => LineChangeRow[]) {
    let baris: LineChangeRow[];
    try {
        baris = hitung();
    } catch (e) {
        console.error(`[perubahan-faktur] ${id}: pembanding gagal, tidak dicatat: ${e instanceof Error ? e.message : e}`);
        return;
    }
    if (!baris.length) return;
    try {
        await tx.transaction(async (sp) => {
            // DDL/kunci di masa depan pada tabel perubahan tidak boleh membuat webhook menunggu sampai statement_timeout sambil
            // memegang baris sales_invoice + kunci advisory (spec 2026-10-23 §8). Gagal -> ikut dibatalkan bersama SAVEPOINT;
            // berhasil -> hanya berlaku sampai akhir transaksi ini (tidak ada perintah lain sesudahnya).
            await sp.execute(sql`SET LOCAL lock_timeout = '2s'`);
            await sp.insert(salesInvoiceLineChange).values(baris);
        });
        console.log(`[perubahan-faktur] ${baris[0].invoiceNumber}: ${baris.length} baris (${[...new Set(baris.map((b) => b.kind))].join(", ")})`);
    } catch (e) {
        console.error(`[perubahan-faktur] ${id}: gagal dicatat, upsert dilanjutkan: ${sebab(e)}`);
    }
}

export async function upsertSalesInvoiceById(id: number, creds: AccurateCredentials, ctx: ChangeContext = BACKFILL) {
    const res = await fetchAccurate(creds, `/sales-invoice/detail.do?id=${id}`);
    if (!res.ok) throw new Error(`detail.do faktur ${id}: HTTP ${res.status}`);

    const body = await res.json();
    // Faktur yang sudah dihapus di Accurate: buang juga salinannya. list.do (cron) tidak pernah
    // menghapus baris, jadi tanpa ini faktur hantu tinggal selamanya — tampil ganda di /faktur
    // ("Belum Lunas"), ikut Rekap Promo, riwayat beli, dan feed Web Sales. Accurate sumber kebenaran;
    // baris yang ternyata masih hidup kembali lewat sync list.do berikutnya.
    // Pagar: hanya bila sesi terbuka pada database faktur (ACCURATE_INVOICE_DB_ID, pagar yang sama dengan kirim
    // faktur). Sesi di database lain juga menjawab "tidak tepat" untuk faktur sah — itu bukan bukti hapus.
    if (fakturSudahTiada(body)) {
        const dbFaktur = String(process.env.ACCURATE_INVOICE_DB_ID || "").trim();
        if (dbFaktur && String(creds.databaseId ?? "") === dbFaktur) {
            // Isi terakhir faktur dicatat (invoice_deleted) di transaksi yang sama sebelum barisnya dibuang (spec 2026-10-23 §5).
            const dibuang = await db.transaction(async (tx) => {
                await kunciFaktur(tx, id);
                const hapus = await tx.delete(salesInvoiceCache).where(eq(salesInvoiceCache.id, id))
                    .returning({ number: salesInvoiceCache.number, outstanding: salesInvoiceCache.outstanding, raw: salesInvoiceCache.rawData });
                if (hapus.length) await catatPerubahan(tx, id, () => deletedInvoiceLines(hapus[0].raw, ctx));
                return hapus;
            }, { isolationLevel: "read committed" }); // dipatok: baca sesudah kunci advisory harus melihat commit pemegang sebelumnya
            if (dibuang.length) console.log(`[sync] faktur ${id} ${dibuang[0].number ?? "-"} (sisa ${dibuang[0].outstanding ?? "-"}) tidak ada di Accurate -> cache dibuang`);
        } else {
            // Galat biasa, BUKAN Gone: webhook menganggap Gone sukses (200, tanpa kirim ulang), jadi env hilang saat deploy
            // atau sesi di database lain akan menelan diam-diam event faktur sah (tinjauan akhir PR #185, M1).
            throw new Error(`detail.do faktur ${id}: tidak ada di Accurate, tetapi database sesi ${creds.databaseId ?? "?"} bukan ACCURATE_INVOICE_DB_ID (${dbFaktur || "kosong"}), jadi cache tidak dibuang`);
        }
        if (creds.databaseId) await recordInvoiceRealization(creds.databaseId, String(id), null);
        throw new AccurateInvoiceGoneError(id);
    }
    // Accurate menaruh pesan galatnya di `d` (daftar kalimat), bukan di `m`: 31 faktur September
    // gagal ditambal 26 Sep 2026 dengan pesan kosong "respons gagal", sebabnya tidak terbaca.
    if (!body?.s) {
        const pesan = [body?.m, ...(Array.isArray(body?.d) ? body.d : [body?.d])]
            .filter((bagian): bagian is string => typeof bagian === "string" && bagian.trim() !== "").join("; ");
        throw new Error(`detail.do faktur ${id}: ${redactAccurateSecrets(pesan) || `respons gagal ${redactAccurateSecrets(JSON.stringify(body)).slice(0, 300)}`}`);
    }

    const row = body.d as Record<string, unknown>;
    // Isi lama dibaca, cache ditimpa, dan selisih baris dicatat dalam SATU transaksi berkunci per faktur (spec 2026-10-23 §5, §8).
    await db.transaction(async (tx) => {
        await kunciFaktur(tx, id);
        const [lama] = await tx.select({ raw: salesInvoiceCache.rawData }).from(salesInvoiceCache)
            .where(eq(salesInvoiceCache.id, id)).limit(1);
        await upsertSalesInvoiceRows([row], tx);
        if (lama) await catatPerubahan(tx, id, () => diffInvoiceLines(lama.raw, row, ctx));
    }, { isolationLevel: "read committed" }); // dipatok: SELECT sesudah kunci advisory harus melihat commit pemegang sebelumnya
    if (creds.databaseId) await recordInvoiceRealization(creds.databaseId, String(id), row);

    // Ringkasan untuk log/response — bukti cepat bahwa baris yang benar yang tersimpan.
    return {
        id,
        number: str(row.number),
        customerName: str(nested(row, "customer").name),
        totalAmount: num(row.totalAmount),
        // `outstanding` di detail.do itu BOOLEAN (true/false), bukan nominal — memakainya di sini
        // membuat log webhook menulis "sisa 1" untuk faktur bernilai jutaan. Nominalnya primeOwing.
        outstanding: num(row.primeOwing),
        status: str(row.statusName),
    };
}

/** Pasangkan cabang dengan seri Faktur Penjualan miliknya; kembalikan jumlah yang terpasang. */
async function linkBranchAutoNumbers() {
    const branches = await db.select({ id: branch.id, name: branch.name }).from(branch);
    const autoNumbers = await db.select({
        id: accurateAutoNumber.id, name: accurateAutoNumber.name,
        transactionType: accurateAutoNumber.transactionType, suspended: accurateAutoNumber.suspended,
    }).from(accurateAutoNumber);
    if (branches.length === 0 || autoNumbers.length === 0) return 0;

    let linked = 0;
    for (const row of matchBranchAutoNumbers(branches, autoNumbers)) {
        await db.update(branch).set({ siAutoNumberId: row.autoNumberId }).where(eq(branch.id, row.branchId));
        if (row.autoNumberId !== null) linked += 1;
    }
    return linked;
}

/**
 * Kunci advisory SESI per modul (P0.1, owner 21 Des 2026): cron 4x sehari berjalan tanpa flock dan panggilan manual `?modules=` bisa
 * menumpuk; dua putaran modul yang sama dulu saling menimpa lastPage/status. Pemegang kunci = satu koneksi pool selama putaran; proses
 * mati = koneksi putus = kunci lepas sendiri.
 */
const kunciModul = (moduleName: SyncModuleName) => `sync-modul:${moduleName}`;

/** Baris sync_state: jam MULAI sapuan penuh faktur terakhir; `idle` = sapuannya tuntas. Bukan modul syncModule. */
const MODUL_FAKTUR_PENUH = "sales_invoice_penuh";

/**
 * Batas bawah lastUpdate untuk putaran faktur yang hanya membaca perubahan, atau null = putaran ini harus penuh.
 * Putaran pertama sesudah pukul 05.00 WITA selalu penuh (jadwal 05.15), sisanya hanya perubahan (11.15, 17.15, 23.15). Umur faktur (age) dan
 * status yang bergeser karena tanggal ikut putaran penuh, karena lastUpdate-nya tidak maju.
 * Selalu dihitung dari awal sapuan penuh (bukan dari putaran terakhir) supaya putaran yang gagal di tengah tertutup putaran berikutnya.
 * −10 menit = selisih jam server Accurate, sama dengan jendelaCari (lib/invoice-search).
 */
export function sejakSapuanPenuh(penuh: { lastSyncTimestamp: string | null; status: string | null } | undefined, kini: Date): string | null {
    const mulai = Date.parse(penuh?.lastSyncTimestamp ?? "");
    const jam5 = kini.getTime() - ((kini.getTime() - 21 * 3_600_000) % 86_400_000); // pukul 05.00 WITA terakhir = 21.00 UTC
    if (penuh?.status !== "idle" || !(mulai >= jam5)) return null;
    return keWaktuAccurate(new Date(mulai - 10 * 60_000));
}

// 3. syncModule: orchestrator dengan checkpoint per halaman + watermark selesai. `tunggu` disuntik untuk uji.
export async function syncModule(moduleName: SyncModuleName, creds: AccurateCredentials, tunggu: (ms: number) => Promise<void> = delay) {
    const mod = SYNC_MODULES[moduleName];
    if (!mod) return { success: false, message: `Modul sync tidak dikenal: ${moduleName}` };

    const klien = await pool.connect();
    let dapat = false;
    let rusak: Error | undefined;
    try {
        try {
            dapat = (await klien.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok", [kunciModul(moduleName)]))
                .rows[0]?.ok === true;
        } catch (e) {
            rusak = e as Error; // kunci mungkin terambil tanpa sempat terbaca -> koneksi dibuang, jangan kembali ke pool memegangnya
            throw e;
        }
        if (!dapat) {
            // Bukan galat: putaran lain sedang mengerjakannya. Status/lastPage milik putaran itu tidak disentuh.
            console.warn(`[sync] ${moduleName} dilewati: putaran lain modul ini masih berjalan`);
            return { success: true, dilewati: true, message: `Sync ${moduleName} dilewati: putaran lain masih berjalan`, rows: 0, durationMs: 0 };
        }
        return await jalankanModul(moduleName, mod, creds, tunggu);
    } finally {
        // Kunci sesi menumpuk pada koneksi yang sama; gagal melepas = koneksi dibuang (release dengan galat), kuncinya ikut lepas.
        if (dapat) await klien.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [kunciModul(moduleName)]).catch((e) => { rusak = e; });
        klien.release(rusak);
    }
}

async function jalankanModul(moduleName: SyncModuleName, mod: (typeof SYNC_MODULES)[SyncModuleName], creds: AccurateCredentials,
    tunggu: (ms: number) => Promise<void>) {
    // D4: .get() sqlite-only — pg pakai destructure limit(1)
    let [state] = await db.select().from(syncState).where(eq(syncState.module, moduleName)).limit(1);
    if (!state) {
        await db.insert(syncState).values({ module: moduleName, lastPage: 1, status: "syncing", updatedAt: new Date() });
        state = { module: moduleName, lastSyncTimestamp: null, lastPage: 1, status: "syncing", updatedAt: new Date() };
    } else {
        await db.update(syncState).set({ status: "syncing", updatedAt: new Date() }).where(eq(syncState.module, moduleName));
    }

    const startedAt = Date.now();
    let totalRows = 0;
    // O1: tag barang yang tak bisa dipetakan ke cabang — dicatat (log + hasil), tidak diam.
    const tagTakDikenal: TagTakDikenal = {};
    // item_stock SELALU satu putaran penuh dari halaman 1 (±42 halaman), checkpoint diabaikan: run lanjutan dulu melewati halaman awal
    // dan sapuan nol, padahal lastSyncTimestamp tetap dicap baru — "per sinkron HH:MM" di pemilih barang lebih segar dari isinya (12 Nov 2026).
    // `terlihat` = id yang muncul di daftar GD01 putaran ini.
    const terlihat = moduleName === "item_stock" ? new Set<number>() : null;
    let mulai = terlihat ? 1 : state.lastPage ?? 1;
    let endpoint = mod.endpoint;
    let sejak: string | null = null;
    if (moduleName === "sales_invoice") {
        const [penuh] = await db.select().from(syncState).where(eq(syncState.module, MODUL_FAKTUR_PENUH)).limit(1);
        sejak = sejakSapuanPenuh(penuh, new Date(startedAt));
        if (sejak) {
            mulai = 1; // daftar perubahan selalu dibaca dari awal; nomor halaman tersimpan milik daftar lain
            endpoint += `?${new URLSearchParams({ "filter.lastUpdate.op": "GREATER_EQUAL_THAN", "filter.lastUpdate.val": sejak, "sp.sort": "id|asc" })}`;
        } else if (mulai === 1 || penuh?.status !== "syncing") {
            // Sapuan penuh baru. Lanjutan sapuan yang terputus tetap memakai jam mulai aslinya.
            mulai = 1;
            const isi = { lastSyncTimestamp: new Date(startedAt).toISOString(), status: "syncing", updatedAt: new Date() };
            await db.insert(syncState).values({ module: MODUL_FAKTUR_PENUH, ...isi }).onConflictDoUpdate({ target: syncState.module, set: isi });
        }
    }
    // Halaman yang sedang dibaca/diproses — dilaporkan bila gagal (dulu penyebab tidak tercatat di mana pun: cron `curl -f` membuang badan 502).
    let halaman = mulai;
    try {
        const paginator = AccuratePaginator(endpoint, creds, mulai, mod.fields, tunggu);
        for await (const chunk of paginator) {
            halaman = chunk.page;
            if (chunk.data.length > 0) {
                const catat = await mod.upsertPage(chunk.data);
                if (moduleName === "customer") await lepasTerlindungi(chunk.data, tulisPelanggan(creds), "sync"); // tidak pernah melempar
                for (const [tag, n] of Object.entries(catat ?? {})) tagTakDikenal[tag] = (tagTakDikenal[tag] ?? 0) + n;
                totalRows += chunk.data.length;
                for (const r of chunk.data) terlihat?.add(Number(r.id));
            }
            // Checkpoint per halaman — run terputus bisa dilanjutkan.
            await db.update(syncState).set({ lastPage: chunk.page + 1, updatedAt: new Date() }).where(eq(syncState.module, moduleName));
            halaman = chunk.page + 1;
        }
        // Barang yang tak lagi ada di daftar GD01 (atau dulu terisi agregat semua gudang) jangan menyimpan stok lama.
        // Yang berubah selama putaran ini (webhook stok) dibiarkan: barang itu bisa baru berstok sesudah halamannya dibaca.
        // ponytail: NOT IN satu parameter per id — batas Postgres 65.535; pakai `<> ALL($1::bigint[])` bila barang berstok mendekatinya.
        if (terlihat?.size) {
            await db.update(item).set({ quantity: 0, quantityInAllUnit: "0", syncedAt: new Date() })
                .where(and(ne(item.quantity, 0), notInArray(item.id, [...terlihat]), or(isNull(item.syncedAt), lt(item.syncedAt, new Date(startedAt)))));
        }

        // Pemasangan cabang <-> seri penomoran Faktur Penjualan dijalankan ulang setiap kali
        // salah satu sisinya tersegarkan, jadi cabang atau seri yang baru ditambahkan di
        // Accurate ikut terpasang tanpa langkah manual. Idempoten.
        const matched = moduleName === "branch" || moduleName === "auto_number"
            ? await linkBranchAutoNumbers()
            : 0;

        if (moduleName === "sales_invoice" && !sejak) {
            await db.update(syncState).set({ status: "idle", updatedAt: new Date() }).where(eq(syncState.module, MODUL_FAKTUR_PENUH));
        }
        await db.update(syncState).set({
            status: "idle",
            lastPage: 1,
            lastSyncTimestamp: new Date().toISOString(),
            updatedAt: new Date(),
        }).where(eq(syncState.module, moduleName));

        const takDikenal = Object.keys(tagTakDikenal).length ? { tagTakDikenal } : {};
        if (takDikenal.tagTakDikenal) console.warn(`[sync] ${moduleName}: tag charField2 tanpa cabang -> tidak bisa diorder: ${JSON.stringify(tagTakDikenal)}`);
        const durationMs = Date.now() - startedAt;
        // Putaran yang mulai di halaman > 1 menyambung putaran sebelumnya yang gagal: halaman awalnya dibaca pada putaran itu, bukan sekarang.
        console.log(`[sync] ${moduleName} selesai: halaman ${mulai}-${halaman - 1}, ${totalRows} baris, ${durationMs} ms${mulai > 1 ? " (lanjutan putaran sebelumnya)" : ""}${sejak ? ` (hanya yang berubah sejak ${sejak})` : ""}`);
        return { success: true, message: `Sync ${moduleName} selesai`, rows: totalRows, durationMs, ...(matched ? { branchAutoNumberLinked: matched } : {}), ...takDikenal };
    } catch (e) {
        // sebab(): alasan Postgres didahulukan — pesan Drizzle "Failed query ... params:" memuat data faktur/pelanggan.
        const pesan = redactAccurateSecrets(sebab(e));
        const durationMs = Date.now() - startedAt;
        console.error(`[sync] ${moduleName} GAGAL di halaman ${halaman} (mulai ${mulai}, ${totalRows} baris tersimpan, ${durationMs} ms): ${pesan}`);
        await db.update(syncState).set({ status: "error", updatedAt: new Date() }).where(eq(syncState.module, moduleName));
        return { success: false, message: pesan, page: halaman, rows: totalRows, durationMs };
    }
}
