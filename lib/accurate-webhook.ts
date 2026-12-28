/*
 * Tujuan: Parsing payload webhook Accurate (dipisah dari route supaya bisa diuji tanpa server).
 * Caller: app/api/webhook/accurate/route.ts, app/api/cron/webhook-backfill/route.ts, lib/form-kontrol/nota-db.ts (webhookTerakhir),
 *   app/(dashboard)/page.tsx (kabarBerhenti), tests/webhook-payload-parse.spec.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { parseAccurateDateTime } from "./accurate-invoice";

// Bentuk payload dibuktikan live 2026-08-11 (webhook_events.log production): array envelope
// { databaseId, type: "SALES_INVOICE", timestamp, uuid, data: [{ salesInvoiceId, salesInvoiceNo,
// isDownPayment, salesInvoiceTotalAmount, action: "WRITE" }] } — BUKAN { eventType, module, id }
// seperti tebakan awal. `data` adalah array (bisa >1 baris per envelope).
/**
 * Id dari envelope webhook bertipe `type`, dibaca dari salah satu `keys` yang ada.
 *
 * Bentuk pastinya baru TERBUKTI untuk SALES_INVOICE (`salesInvoiceId`, dari log produksi
 * 2026-08-11). Untuk CUSTOMER dan ITEM nama fieldnya belum pernah kita lihat, jadi beberapa
 * kemungkinan diterima sekaligus dan yang tidak dikenal DILEWATI — bukan ditebak jadi `id`
 * dari field lain, karena salah id berarti menimpa baris master yang salah.
 */
export function flattenEventIds(payload: unknown, type: string, keys: string[]): number[] {
    const envelopes = (Array.isArray(payload) ? payload : [payload]) as Array<{
        type?: string; data?: Array<Record<string, unknown>>;
    }>;
    const ids: number[] = [];
    for (const envelope of envelopes) {
        if (envelope?.type !== type) continue;
        for (const record of envelope?.data ?? []) {
            for (const key of keys) {
                const id = Number(record?.[key]);
                if (Number.isFinite(id) && id > 0) { ids.push(id); break; }
            }
        }
    }
    return [...new Set(ids)];
}

/** Pelanggan berubah di Accurate (kategori harga, limit, cabang) — cache kita wajib menyusul. */
export function flattenCustomerIds(payload: unknown): number[] {
    return flattenEventIds(payload, "CUSTOMER", ["customerId", "id"]);
}

/** appKey amplop CUSTOMER per id ('' = disimpan orang di layar Accurate) — untuk log siapa yang menyimpan (lib/pelanggan-terlindungi). */
export function appKeyPelanggan(payload: unknown): Map<number, string> {
    const hasil = new Map<number, string>();
    for (const envelope of (Array.isArray(payload) ? payload : [payload]) as Array<{ type?: string; appKey?: unknown; data?: Array<Record<string, unknown>> }>) {
        if (envelope?.type !== "CUSTOMER") continue;
        const appKey = typeof envelope.appKey === "string" ? envelope.appKey : "";
        for (const record of envelope.data ?? []) {
            const id = Number(record?.customerId ?? record?.id);
            if (Number.isFinite(id) && id > 0) hasil.set(id, appKey);
        }
    }
    return hasil;
}

/** Barang berubah (nama, satuan, status aktif). */
export function flattenItemIds(payload: unknown): number[] {
    return flattenEventIds(payload, "ITEM", ["itemId", "id"]);
}

type Amplop = { databaseId?: unknown; type?: string; timestamp?: unknown; appKey?: unknown; data?: Array<Record<string, unknown>> };
const amplopJenis = (payload: unknown, type: string) => ((Array.isArray(payload) ? payload : [payload]) as Array<Amplop | null | undefined>)
    .filter((e): e is Amplop => e?.type === type && Array.isArray(e.data));

/**
 * Faktur yang piutangnya berubah (SALES_INVOICE_OWING) TANPA kiriman SALES_INVOICE di payload yang sama. Produksi 24 Des 2026: 74 dari 74
 * datang berpasangan, jadi biasanya kosong; ini menjaga sisa tagihan bila Accurate hanya mengabarkan piutangnya.
 */
export function fakturDariPiutang(payload: unknown): SalesInvoiceEvent[] {
    const ada = new Set(flattenSalesInvoiceIds(payload)), hasil = new Map<number, SalesInvoiceEvent>();
    for (const e of amplopJenis(payload, "SALES_INVOICE_OWING")) {
        for (const r of e.data!) {
            const id = Number(r?.salesInvoiceId);
            if (Number.isFinite(id) && id > 0 && !ada.has(id)) hasil.set(id, { id, action: "WRITE", appKey: typeof e.appKey === "string" ? e.appKey : "", savedAt: parseAccurateDateTime(e.timestamp) });
        }
    }
    return [...hasil.values()];
}

/** Dokumen yang disimpan/dihapus: { <kunci>, action }. Aksi terakhir per dokumen yang berlaku. */
const dokumenDariWebhook = (payload: unknown, jenis: string, kunci: string): Array<{ id: number; dihapus: boolean }> => [...amplopJenis(payload, jenis)
    .flatMap((e) => e.data!).reduce((m, r) => {
        const id = Number(r?.[kunci]);
        return Number.isFinite(id) && id > 0 ? m.set(id, r.action === "DELETE") : m;
    }, new Map<number, boolean>())].map(([id, dihapus]) => ({ id, dihapus }));
/** Retur penjualan: { salesReturnId, salesReturnNo, action } (bentuk nyata 24 Des 2026). */
export const returDariWebhook = (payload: unknown) => dokumenDariWebhook(payload, "SALES_RETURN", "salesReturnId");
/** Sales Order: { salesOrderId, salesOrderNo, action } (bentuk nyata 24 Des 2026). Accurate juga mengirimnya saat SO itu difakturkan, jadi sisanya ikut segar. */
export const soDariWebhook = (payload: unknown) => dokumenDariWebhook(payload, "SALES_ORDER", "salesOrderId");

/** Retur Pembelian: bentuknya mengikuti jenis lain di bawah; belum pernah ada kirimannya sampai 25 Des 2026, jadi pencocokan terjadwal tetap menjaganya. */
export const returBeliDariWebhook = (payload: unknown) => dokumenDariWebhook(payload, "PURCHASE_RETURN", "purchaseReturnId");
/** LPB (faktur pembelian), pindah gudang, dan penyesuaian stok: { purchaseInvoiceId | itemTransferId | itemAdjustmentId, ...No, action } (bentuk nyata 25 Des 2026). */
export const lpbDariWebhook = (payload: unknown) => dokumenDariWebhook(payload, "PURCHASE_INVOICE", "purchaseInvoiceId");
/** PO pembelian: bentuknya mengikuti jenis lain; pencocokan terjadwal menjaganya bila berbeda. */
export const poDariWebhook = (payload: unknown) => dokumenDariWebhook(payload, "PURCHASE_ORDER", "purchaseOrderId");
export const pindahDariWebhook = (payload: unknown) => dokumenDariWebhook(payload, "ITEM_TRANSFER", "itemTransferId");
export const penyesuaianDariWebhook = (payload: unknown) => dokumenDariWebhook(payload, "ITEM_ADJUSTMENT", "itemAdjustmentId");

/** Stok satu barang di satu gudang sesudah transaksi; `pada` = jam simpan Accurate (ms). */
export type StokWebhook = { id: number; qty: number; pada: number };
export type StokGudangWebhook = StokWebhook & { gudang: string; itemNo: string };
/**
 * ITEM_QUANTITY -> stok barang di `gudang`. `quantity` = SISA stok gudang itu (satuan dasar) sesudah transaksi, bukan selisih: produksi 24 Des 2026,
 * 34 dari 34 = stok kiriman sebelumnya + mutasinya, dan 59 dari 85 barang sama persis dengan `item.quantity` hasil sync 05.15.
 * Nilainya ditulis langsung (tanpa membaca Accurate), jadi hanya amplop dari database `databaseId` yang dipakai, dan hanya yang baru: kiriman
 * lebih tua dari STOK_BASI_MS (ulangan) bisa kalah baru dari hasil sync. Produksi 24 Des 2026: 65 kiriman stok tiba paling lama 2 detik sesudah disimpan.
 */
export const STOK_BASI_MS = 5 * 60_000;
export const stokDariWebhook = (payload: unknown, gudang: string, databaseId: string, kini = Date.now()): StokWebhook[] =>
    stokSemuaGudang(payload, databaseId, kini).filter((s) => s.gudang === gudang).map(({ id, qty, pada }) => ({ id, qty, pada }));
/** Sama, untuk semua gudang sekaligus. */
export function stokSemuaGudang(payload: unknown, databaseId: string, kini = Date.now()): StokGudangWebhook[] {
    const hasil = new Map<string, StokGudangWebhook>();
    for (const e of amplopJenis(payload, "ITEM_QUANTITY")) {
        if (!databaseId || String(e.databaseId ?? "") !== databaseId) continue;
        const pada = parseAccurateDateTime(e.timestamp)?.getTime();
        if (pada == null || kini - pada > STOK_BASI_MS) {
            console.warn(`[WEBHOOK] ${e.data!.length} stok diabaikan: disimpan ${String(e.timestamp)}, lebih dari ${STOK_BASI_MS / 60_000} menit lalu`);
            continue;
        }
        for (const r of e.data!) {
            const id = Number(r?.itemId);
            if (typeof r?.warehouseName !== "string" || typeof r.quantity !== "number" || !Number.isFinite(r.quantity) || !(id > 0)) continue;
            const kunci = `${r.warehouseName}\n${id}`;
            if ((hasil.get(kunci)?.pada ?? 0) <= pada) hasil.set(kunci, { id, qty: r.quantity, pada, gudang: r.warehouseName, itemNo: String(r.itemNo ?? "") });
        }
    }
    return [...hasil.values()];
}

/**
 * Payload untuk webhook_events.log: tiga jenis yang besar dan bisa dihitung ulang (stok, mutasi, piutang) hanya dicatat jumlah barisnya. Tanpa ini
 * log tumbuh ±5x sejak semua jenis dicentang (24 Des 2026), dan rotasinya bisa membuang jejak faktur 48 jam yang dipakai penambal.
 */
const RINGKAS_DI_LOG = new Set(["ITEM_QUANTITY", "STOCK_MUTATION", "SALES_INVOICE_OWING"]);
export const payloadUntukLog = (payload: unknown): unknown => Array.isArray(payload) ? payload.map(payloadUntukLog)
    : RINGKAS_DI_LOG.has(String((payload as Amplop | null)?.type)) ? { ...(payload as Amplop), data: undefined, jumlah: (payload as Amplop).data?.length ?? 0 } : payload;

/** Satu event faktur dari amplop webhook. `appKey` '' = disimpan orang di layar Accurate (amplop tanpa appKey). */
export type SalesInvoiceEvent = { id: number; action: string; appKey: string; savedAt: Date | null };

/**
 * Amplop SALES_INVOICE -> satu event per baris `data`, membawa appKey dan `timestamp` amplopnya — dipakai pencatat
 * perubahan rincian (spec docs/superpowers/specs/2026-10-23-perubahan-rincian-faktur-design.md §7).
 * `timestamp` = WIB (UTC+7), sama dengan yang dibaca parseAccurateDateTime.
 */
export function salesInvoiceEvents(payload: unknown): SalesInvoiceEvent[] {
    const envelopes = (Array.isArray(payload) ? payload : [payload]) as Array<{
        type?: string; appKey?: unknown; timestamp?: unknown;
        data?: Array<{ salesInvoiceId?: unknown; action?: unknown }>;
    }>;
    const events: SalesInvoiceEvent[] = [];
    for (const envelope of envelopes) {
        if (envelope?.type !== "SALES_INVOICE") continue;
        const appKey = typeof envelope.appKey === "string" ? envelope.appKey : "";
        const savedAt = parseAccurateDateTime(envelope.timestamp);
        for (const record of envelope.data ?? []) {
            const id = Number(record?.salesInvoiceId);
            if (Number.isFinite(id) && id > 0) events.push({ id, action: String(record?.action ?? "WRITE"), appKey, savedAt });
        }
    }
    return events;
}

export function flattenSalesInvoiceIds(payload: unknown): number[] {
    return salesInvoiceEvents(payload).map((e) => e.id);
}

// ponytail: regex global, BUKAN JSON.parse per baris. Alasannya bukan kemalasan — route webhook
// memotong payload jumbo di 100.000 karakter, jadi sebagian baris memang JSON tidak lengkap dan
// JSON.parse akan membuangnya utuh. Regex tetap menemukan id di baris terpotong.
// Ceiling: seluruh isi log dibaca ke memori; kalau nanti melewati beberapa ratus MB, ganti ke
// pembacaan per baris (readline).
export function extractLoggedInvoiceIds(logText: string): number[] {
    const ids = new Set<number>();
    for (const m of logText.matchAll(/"salesInvoiceId":\s*(\d+)/g)) {
        const id = Number(m[1]);
        if (Number.isFinite(id) && id > 0) ids.add(id);
    }
    return [...ids];
}

// Varian dengan batas waktu: hanya id dari entri log yang receivedAt-nya >= sinceMs.
// Perlu karena log menyimpan SELURUH riwayat, dan mayoritas id lama sudah dihapus di Accurate
// (1.189 dari 15.436 per 2026-08-21) — tanpa batas ini penambal mengejar hantu tiap jam.
// Per baris, bukan seluruh teks: satu baris log = satu event dengan satu receivedAt.
//
// Faktur yang aksi TERAKHIRNYA "DELETE" dilewati: ia sudah dihapus di Accurate, jadi detail.do
// hanya menjawab kosong. Penambal dijadwalkan tiap menit (keputusan pengguna 2026-09-25); tanpa
// ini setiap faktur yang dihapus diminta ulang tiap menit selama jendela 48 jamnya. Log urut waktu, jadi aksi yang
// terbaca belakangan menang — WRITE sesudah DELETE tidak terjadi pada id yang sama.
export function extractLoggedInvoiceIdsSince(logText: string, sinceMs: number): number[] {
    return idFakturDariEntriLog(uraiLogWebhook(logText), sinceMs);
}

/** Satu penyebutan faktur di log webhook: jam terima (NaN = tak terbaca), id, aksi. */
export type EntriLogWebhook = { at: number; id: number; aksi: string };

/**
 * Teks log (baris utuh) -> entri berurutan seperti di berkas. Aturan per baris sama dengan uraian di atas. Hanya amplop SALES_INVOICE dan penanda
 * kita: SALES_INVOICE_OWING juga memuat salesInvoiceId (tanpa aksi), dan bila ikut terbaca ia menimpa GAGAL (faktur tidak dicoba lagi) atau
 * DELETE (faktur terhapus diminta ulang tiap menit).
 */
export function uraiLogWebhook(logText: string): EntriLogWebhook[] {
    const entri: EntriLogWebhook[] = [];
    for (const line of logText.split("\n")) {
        if (!line) continue;
        const stamp = line.match(/"receivedAt":"([^"]+)"/)?.[1];
        const at = stamp ? new Date(stamp).getTime() : NaN;
        // `action` ada di objek yang sama dengan id-nya; `[^{}]` menjaga agar tidak meminjam
        // aksi milik objek berikutnya. Baris terpotong tanpa aksi dianggap WRITE (dicoba).
        // `type` selalu mendahului `data` di amplop Accurate, jadi jenis yang terakhir terbaca = jenis baris itu.
        let jenis = "SALES_INVOICE";
        for (const m of line.matchAll(/"type":"([A-Z_]+)"|"salesInvoiceId":\s*(\d+)(?:[^{}]*?"action":\s*"([A-Z_]+)")?/g)) {
            if (m[1]) { jenis = m[1]; continue; }
            const id = Number(m[2]);
            if ((jenis === "SALES_INVOICE" || jenis === "PENANDA_ACCAPI") && Number.isFinite(id) && id > 0) entri.push({ at, id, aksi: m[3] ?? "WRITE" });
        }
    }
    return entri;
}

/**
 * Id faktur yang perlu diperiksa penambal: entri sejak `sinceMs` (jam tak terbaca ikut — lebih baik mencoba sekali daripada melewatkan
 * faktur yang benar-benar hilang), aksi yang terbaca BELAKANGAN menang, dan yang aksi terakhirnya DELETE dilewati.
 */
export function idFakturDariEntriLog(entri: Iterable<EntriLogWebhook>, sinceMs: number): number[] {
    const aksi = new Map<number, string>();
    for (const e of entri) {
        if (Number.isFinite(e.at) && e.at < sinceMs) continue;
        aksi.set(e.id, e.aksi);
    }
    return [...aksi].filter(([, terakhir]) => terakhir !== "DELETE").map(([id]) => id);
}

/**
 * Baris log penanda hasil penyegaran faktur (bukan kiriman Accurate; bentuknya sama supaya terbaca uraiLogWebhook). GAGAL ditulis webhook yang
 * tidak sempat menyimpan; sesudah penambal berhasil: PULIH, atau DELETE bila faktur ternyata sudah tidak ada. Penanda terakhir yang berlaku.
 */
export const barisPenandaFaktur = (ids: readonly number[], aksi: "GAGAL" | "PULIH" | "DELETE", pada = new Date()) => `${JSON.stringify({
    receivedAt: pada.toISOString(), payload: [{ type: "PENANDA_ACCAPI", data: ids.map((id) => ({ salesInvoiceId: id, action: aksi })) }] })}\n`;

/** Faktur yang penyegaran terakhirnya gagal: sisa tagihannya di cache bisa tertinggal walau barisnya lengkap. */
export function idFakturGagal(entri: Iterable<EntriLogWebhook>, sinceMs: number): number[] {
    const aksi = new Map<number, string>();
    for (const e of entri) if (!(e.at < sinceMs)) aksi.set(e.id, e.aksi);
    return [...aksi].filter(([, terakhir]) => terakhir === "GAGAL").map(([id]) => id);
}

/** Folder log webhook: hanya /app/data yang persisten (volume docker-compose); di luar kontainer = folder kerja. */
export const folderLogWebhook = () => (fs.existsSync("/app/data") ? "/app/data" : process.cwd());

/** Jam kiriman webhook terakhir (ms, dari jam ubah berkas log); null = belum ada log. */
export function webhookTerakhir(): number | null {
    const file = path.join(/*turbopackIgnore: true*/ folderLogWebhook(), "webhook_events.log");
    try { return fs.statSync(/*turbopackIgnore: true*/ file).mtimeMs; } catch { return null; }
}

/**
 * Peringatan Beranda admin: jam kerja (Senin-Sabtu 09.00-17.00 WITA) tetapi tidak ada kiriman lebih dari 45 menit. null = wajar.
 * Kiriman pernah berhenti 36 jam (22-24 Des 2026) tanpa ada yang tahu. Sela terlama pada jam kerja 21 Nov-22 Des 2026 = 8 menit.
 * ponytail: jamnya dari jam ubah log, yang juga maju saat penambal menandai faktur pulih; peringatan paling lama tertunda 45 menit karenanya.
 */
export function kabarBerhenti(terakhir: number | null, kini = Date.now()): string | null {
    const wita = new Date(kini + 8 * 3_600_000), jam = wita.getUTCHours();
    if (terakhir == null || wita.getUTCDay() === 0 || jam < 9 || jam >= 17) return null;
    const buka = Date.UTC(wita.getUTCFullYear(), wita.getUTCMonth(), wita.getUTCDate(), 1); // 09.00 WITA
    if (kini - Math.max(terakhir, buka) <= 45 * 60_000) return null;
    const sejak = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Makassar", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(terakhir);
    return `Kiriman terakhir ${sejak} WITA. Wajar bila kantor libur. Bila tidak, faktur, sisa tagihan, dan stok di aplikasi baru ikut berubah saat sinkron terjadwal; periksa halaman Webhook di Accurate.`;
}

type CacheLog = { ino: number; offset: number; sisa: Buffer; entri: EntriLogWebhook[] };
const cacheLog = new Map<string, CacheLog>();

/**
 * Entri satu berkas log webhook, dibaca BERTAHAP: hanya byte yang bertambah sejak panggilan sebelumnya yang dibaca dan diurai.
 * Penambal jalan tiap menit; membaca + mengurai ulang seluruh berkas (14–20 MB) tiap menit menahan proses web 1–2,5 dtk per putaran
 * (log `[loop]` produksi 19 Des 2026, selalu di detik ke-4). Berkas diganti/dirotasi (inode lain) atau mengecil = baca ulang dari awal.
 * Entri lebih tua dari `simpanSejakMs` dibuang dari memori; pemanggil dengan jendela lebih lebar harus membaca berkas utuh.
 * ponytail: cache per proses, per jalur berkas; baris terakhir yang belum lengkap ditahan sampai panggilan berikutnya.
 */
export function bacaEntriLogWebhook(file: string, simpanSejakMs: number,
    fs: Pick<typeof import("node:fs"), "statSync" | "openSync" | "readSync" | "closeSync">): EntriLogWebhook[] {
    const st = fs.statSync(file);
    let c = cacheLog.get(file);
    if (!c || c.ino !== st.ino || st.size < c.offset) c = { ino: st.ino, offset: 0, sisa: Buffer.alloc(0), entri: [] };
    if (st.size > c.offset) {
        const buf = Buffer.allocUnsafe(st.size - c.offset);
        const fd = fs.openSync(file, "r");
        let terbaca = 0;
        try { terbaca = fs.readSync(fd, buf, 0, buf.length, c.offset); } finally { fs.closeSync(fd); }
        const semua = Buffer.concat([c.sisa, buf.subarray(0, terbaca)]);
        const akhir = semua.lastIndexOf(0x0a);
        for (const e of uraiLogWebhook(semua.subarray(0, akhir + 1).toString("utf8"))) c.entri.push(e);
        c.sisa = Buffer.from(semua.subarray(akhir + 1));
        c.offset += terbaca;
    }
    if (c.entri.some((e) => e.at < simpanSejakMs)) c.entri = c.entri.filter((e) => !(e.at < simpanSejakMs));
    cacheLog.set(file, c);
    return c.entri;
}
