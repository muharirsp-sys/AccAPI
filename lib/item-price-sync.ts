/*
 * Tujuan: Tarik `item.detailSellingPrice[]` + satuan dari Accurate ke `item_selling_price`/`item`.
 * Caller: scripts/sync-item-selling-price.ts (manual) dan app/api/cron/sync-item-prices (produksi).
 * Dependensi: lib/accurate-session (kredensial), lib/db, db/schema.
 * Main Functions: syncItemPrices — iterasi item, ambil detail, upsert harga + satuan, checkpoint.
 * Side Effects: Tulis `item_selling_price`, `item` (kolom satuan), `sync_state`. Accurate read-only.
 *
 * `item/list.do` tidak membawa priceCategory maupun nama satuan (dibuktikan live 2026-09-08 dan
 * 2026-09-09), jadi keduanya hanya bisa diambil lewat `item/detail.do` PER ITEM. Karena
 * panggilannya sudah terjadi di sini, satuan ikut terisi tanpa panggilan API tambahan.
 *
 * Aman diulang: checkpoint di `sync_state` (module `item_selling_price`) berisi item_id terakhir
 * yang selesai, jadi koneksi putus di tengah tidak memaksa mulai dari nol. `limit` membuat
 * pemanggil bisa memecah pekerjaan panjang menjadi beberapa panggilan pendek — dipakai jalur cron
 * supaya satu request HTTP tidak perlu hidup 21 menit.
 * Laju dibatasi di bawah batas resmi Accurate (8 request/detik).
 */
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { db } from "@/lib/db";
import { item, itemSellingPrice, syncState } from "@/db/schema";

const MODULE = "item_selling_price";
const DELAY_MS = Number(process.env.ACCURATE_DETAIL_DELAY_MS || 120);
// Batas resmi Accurate 8 serentak; 4 menyisakan ruang untuk trafik aplikasi lain.
const CONCURRENCY = Math.max(1, Math.min(6, Number(process.env.ACCURATE_DETAIL_CONCURRENCY || 4)));
const RETRIES = Math.max(1, Number(process.env.ACCURATE_DETAIL_RETRIES || 4));

function parseAccurateDate(value: unknown): string | null {
    // Accurate memakai dd/MM/yyyy pada effectiveDate.
    const found = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value ?? ""));
    return found ? `${found[3]}-${found[2]}-${found[1]}` : null;
}

type PriceRow = typeof itemSellingPrice.$inferInsert;
type UnitRow = { id: number } & Partial<typeof item.$inferInsert>;

/** Satuan item HANYA ada di detail.do — item/list.do mengabaikan unit1Name dkk diam-diam
 *  (dibuktikan probe live 2026-09-09). Karena detail.do memang sudah dipanggil per item di
 *  sini, satuan ikut terbawa tanpa satu pun panggilan API tambahan. `unitNId` inilah
 *  `itemUnitId` yang wajib dikirim pada baris faktur Accurate. */
function extractUnits(itemId: number, detail: Record<string, unknown>): UnitRow {
    const numOrNull = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : null);
    const nameOrNull = (value: unknown) => {
        const text = String(value ?? "").trim().toUpperCase();
        return text === "" ? null : text;
    };
    return {
        id: itemId,
        unit1Id: numOrNull(detail.unit1Id), unit1Name: nameOrNull(detail.unit1Name),
        unit2Id: numOrNull(detail.unit2Id), unit2Name: nameOrNull(detail.unit2Name),
        unit3Id: numOrNull(detail.unit3Id), unit3Name: nameOrNull(detail.unit3Name),
        unit4Id: numOrNull(detail.unit4Id), unit4Name: nameOrNull(detail.unit4Name),
        unit5Id: numOrNull(detail.unit5Id), unit5Name: nameOrNull(detail.unit5Name),
        ratio2: numOrNull(detail.ratio2), ratio3: numOrNull(detail.ratio3),
        ratio4: numOrNull(detail.ratio4), ratio5: numOrNull(detail.ratio5),
        hasMultiUnit: detail.hasMultiUnit === true,
    };
}

function extractRows(itemId: number, itemNo: string, detail: Record<string, unknown>): PriceRow[] {
    const list = Array.isArray(detail.detailSellingPrice) ? detail.detailSellingPrice : [];
    const seen = new Set<string>();
    const rows: PriceRow[] = [];
    for (const entry of list as Record<string, unknown>[]) {
        const category = (entry.priceCategory ?? {}) as Record<string, unknown>;
        const unit = (entry.unit ?? {}) as Record<string, unknown>;
        const branch = (entry.branch ?? {}) as Record<string, unknown>;
        const currency = (entry.currency ?? {}) as Record<string, unknown>;
        const effectiveDate = parseAccurateDate(entry.effectiveDate);
        const price = Number(entry.price);
        const categoryId = Number(category.id);
        const unitName = String(unit.name ?? "").trim().toUpperCase();
        // Baris tanpa kategori/satuan/tanggal/harga tidak bisa dipakai memilih harga — dilewati,
        // bukan ditambal dengan nilai karangan.
        if (!Number.isFinite(categoryId) || !unitName || !effectiveDate || !Number.isFinite(price)) continue;
        const branchId = Number.isFinite(Number(branch.id)) ? Number(branch.id) : 0;
        const key = `${categoryId}|${unitName}|${branchId}|${effectiveDate}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({
            itemNo, itemId, priceCategoryId: categoryId,
            priceCategoryName: String(category.name ?? ""),
            unitName, branchId, branchName: String(branch.name ?? ""),
            defaultBranch: Boolean(branch.defaultBranch), defaultCategory: Boolean(category.defaultCategory),
            price, effectiveDate, currencyCode: String(currency.code ?? "IDR"),
        });
    }
    return rows;
}

/**
 * Item yang dikerjakan sync lanjutan: id di atas kursor ATAU satuannya belum pernah terisi (unit1_name kosong).
 * Tanpa syarat kedua, item yang dijawab s:false/terlewat tidak pernah dicoba lagi karena kursor sudah melewatinya
 * (audit 9 Okt 2026; 24 Okt: 64 barang baru tanpa satuan -> exception "Isi per karton belum ada" di Rekapan Nota).
 * ponytail: item yang PERMANEN s:false ikut dicoba tiap putaran (beberapa panggilan detail.do); tandai gagal bila mengganggu.
 */
export async function itemTertunda(cursor: number): Promise<{ id: number; no: string }[]> {
    return db.select({ id: item.id, no: item.no }).from(item)
        .where(or(gt(item.id, cursor), isNull(item.unit1Name))).orderBy(asc(item.id));
}

export type SyncItemPricesOptions = {
    limit?: number;
    restart?: boolean;
    /**
     * Segarkan HANYA item ini (kode barang), abaikan kursor. Dipakai saat harga satu batch
     * laporan principal perlu diperbarui sekarang juga: sync penuh 4.182 item butuh ~21 menit,
     * dan menunggu selama itu berarti admin memilih menerka harga mana yang benar.
     * Checkpoint TIDAK disentuh — ini penyegaran bertarget, bukan kelanjutan sync penuh.
     */
    itemNos?: string[];
    log?: (message: string) => void;
};

export type SyncItemPricesResult = {
    ok: boolean;
    error?: string;
    processed: number;
    priceRows: number;
    skipped: number;
    remaining: number;
    cursor: number;
    done: boolean;
    durationMs: number;
};

export async function syncItemPrices(options: SyncItemPricesOptions = {}): Promise<SyncItemPricesResult> {
    const limit = options.limit ?? Infinity;
    const restart = options.restart === true;
    const log = options.log ?? (() => {});
    const started = Date.now();
    const empty = { processed: 0, priceRows: 0, skipped: 0, remaining: 0, cursor: 0, done: false };

    const resolved = await resolveSyncCredentials();
    if (!resolved.creds) {
        return { ok: false, error: resolved.error || "Kredensial Accurate tidak tersedia", ...empty, durationMs: Date.now() - started };
    }
    const { sessionHost, sessionId, apiKey } = resolved.creds;

    const wantedNos = [...new Set((options.itemNos ?? []).map((no) => String(no).trim()).filter(Boolean))];
    const targeted = wantedNos.length > 0;

    let cursor = 0;
    if (!restart && !targeted) {
        const [state] = await db.select().from(syncState).where(eq(syncState.module, MODULE));
        cursor = Number(state?.lastPage ?? 0) || 0;
    }
    log(targeted
        ? `Muat ulang harga tertentu: ${wantedNos.length} kode barang`
        : `Mulai dari item_id > ${cursor}${Number.isFinite(limit) ? ` (limit ${limit} item)` : ""}`);

    const pending = targeted
        ? await db.select({ id: item.id, no: item.no }).from(item)
            .where(inArray(item.no, wantedNos)).orderBy(asc(item.id))
        : await itemTertunda(cursor);
    const target = Number.isFinite(limit) ? pending.slice(0, limit) : pending;
    log(`Item yang akan diproses: ${target.length}`);

    let done = 0, priceRows = 0, skipped = 0;
    // ECONNRESET dari Accurate terjadi nyata pada sync panjang (2x terbukti 2026-09-08),
    // jadi tiap permintaan diulang dengan jeda menaik sebelum dianggap gagal.
    async function fetchOne(row: { id: number; no: string }, attempt = 1): Promise<{ prices: PriceRow[]; units: UnitRow } | null> {
        try {
            const res = await fetch(`${sessionHost}/accurate/api/item/detail.do?id=${row.id}`, {
                headers: { Authorization: `Bearer ${apiKey}`, "X-Session-ID": sessionId },
                signal: AbortSignal.timeout(60_000),
            });
            if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
            if (!res.ok) throw new Error(`item/detail.do id=${row.id} -> HTTP ${res.status}`);
            const body = await res.json();
            // Accurate bisa membalas 200 dengan s:false; itu bukan sukses.
            if (body?.s !== true || !body?.d) return null;
            const detail = body.d as Record<string, unknown>;
            return { prices: extractRows(row.id, String(row.no), detail), units: extractUnits(row.id, detail) };
        } catch (error) {
            if (attempt >= RETRIES) throw error;
            const wait = 500 * 2 ** (attempt - 1);
            log(`  ulang item ${row.id} (percobaan ${attempt + 1}/${RETRIES}) setelah ${wait}ms: ${(error as Error).message}`);
            await new Promise((resolve) => setTimeout(resolve, wait));
            return fetchOne(row, attempt + 1);
        }
    }

    // Batch berurutan: tiap batch ditunggu penuh sebelum checkpoint, jadi id di bawah
    // checkpoint pasti sudah selesai walau di dalam batch dikerjakan bersamaan.
    for (let start = 0; start < target.length; start += CONCURRENCY) {
        const batch = target.slice(start, start + CONCURRENCY);
        const results = await Promise.all(batch.map((row) => fetchOne({ id: row.id, no: String(row.no) })));
        const rows = results.flatMap((result) => result?.prices ?? []);
        // Satuan ditulis per item (UPDATE, bukan upsert): barisnya sudah pasti ada karena
        // daftar item inilah yang dipakai memilih id yang di-fetch.
        for (const result of results) {
            if (!result) continue;
            const { id, ...units } = result.units;
            await db.update(item).set(units).where(eq(item.id, id));
        }
        skipped += results.filter((result) => result === null).length;
        // Barang yang jawabannya memuat harga = daftar harganya yang BERLAKU di Accurate. Baris
        // cache yang tidak lagi dikirim (penyesuaian diubah/dihapus di Accurate) dibuang: sampai
        // 28 Sep 2026 baris basi menetap selamanya (K1470001006510 TT 6.801,8 per 1 Apr tertinggal
        // sesudah penyesuaiannya diubah), dan baris basi bertanggal terbaru akan dipilih gerbang.
        // Upsert + hapus satu transaksi: `now()` tetap sepanjang transaksi, jadi yang terhapus
        // tepat baris yang tidak ikut ditulis ulang. Gagal ambil / jawaban kosong = tidak disentuh.
        // ponytail: percaya penuh pada identitas sync (admin, PR #92 + ACCURATE_SYNC_USER_ID) —
        // akun yang hanya melihat sebagian cabang akan membuang harga cabang lain.
        const segar = [...new Set(rows.map((row) => row.itemNo))];
        await db.transaction(async (tx) => {
            for (let index = 0; index < rows.length; index += 1000) {
                const chunk = rows.slice(index, index + 1000);
                await tx.insert(itemSellingPrice).values(chunk).onConflictDoUpdate({
                    target: [itemSellingPrice.itemNo, itemSellingPrice.priceCategoryId,
                             itemSellingPrice.unitName, itemSellingPrice.branchId, itemSellingPrice.effectiveDate],
                    set: {
                        price: sql`excluded."price"`,
                        priceCategoryName: sql`excluded."price_category_name"`,
                        branchName: sql`excluded."branch_name"`,
                        defaultBranch: sql`excluded."default_branch"`,
                        defaultCategory: sql`excluded."default_category"`,
                        currencyCode: sql`excluded."currency_code"`,
                        itemId: sql`excluded."item_id"`,
                        syncedAt: sql`now()`,
                    },
                });
            }
            if (segar.length) {
                await tx.delete(itemSellingPrice)
                    .where(and(inArray(itemSellingPrice.itemNo, segar), lt(itemSellingPrice.syncedAt, sql`now()`)));
            }
        });
        priceRows += rows.length;
        done += batch.length;
        // Penyegaran bertarget TIDAK menggeser checkpoint: kalau digeser, sync penuh berikutnya
        // akan melompati item yang belum pernah disentuh hanya karena ada yang minta harga
        // satu batch diperbarui.
        if (!targeted) {
            // Item ulangan (id di bawah kursor) tidak boleh memundurkan kursor.
            const lastId = Math.max(cursor, batch.at(-1)!.id);
            await db.insert(syncState).values({ module: MODULE, lastPage: lastId, status: "running" })
                .onConflictDoUpdate({ target: syncState.module, set: { lastPage: lastId, status: "running", updatedAt: new Date() } });
        }
        if (done % 200 < CONCURRENCY) {
            const rate = done / ((Date.now() - started) / 1000);
            const left = ((target.length - done) / Math.max(rate, 0.01) / 60).toFixed(1);
            log(`  ${done}/${target.length} item | ${priceRows} baris harga | ${rate.toFixed(1)} item/detik | sisa ~${left} menit`);
        }
        if (DELAY_MS > 0) await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }

    const finalCursor = targeted ? cursor : Math.max(cursor, target.at(-1)?.id ?? cursor);
    const finished = target.length === pending.length;
    if (!targeted) {
        await db.insert(syncState).values({ module: MODULE, lastPage: finalCursor, status: finished ? "idle" : "running", lastSyncTimestamp: new Date().toISOString() })
            .onConflictDoUpdate({ target: syncState.module, set: { lastPage: finalCursor, status: finished ? "idle" : "running", lastSyncTimestamp: new Date().toISOString(), updatedAt: new Date() } });
    }

    return {
        ok: true, processed: done, priceRows, skipped,
        remaining: pending.length - target.length,
        cursor: finalCursor, done: finished, durationMs: Date.now() - started,
    };
}
