/*
 * Tujuan: Salinan Accurate yang dipakai layar gudang: barang LPB, pindah gudang, dan stok gudang selain gudang utama; lalu pekerjaan yang mengikutinya: sisa tiap tanggal kedaluwarsa
 *   turun mengikuti stok, barang datang dinilai menurut LPB-nya (juga saat LPB itu diubah atau dihapus), barang sementara yang sudah punya kode disambungkan, dan barang tidak layak yang sudah keluar ditutup.
 * Caller: app/api/webhook/accurate/route.ts (segarkanLpb, segarkanPindah, segarkanReturBeli, simpanStokGudang), ./jadwal, ./datang, ./hitung, ./db. Uji: ./cermin.test.ts, ./gudang-pg.test.ts.
 * Dependensi: lib/accurate-baca, lib/sync (fetchAccurate), lib/pemulihan/jejak, ./aturan. Main Functions: barisLpb, barisPindah, segarkanLpb, segarkanPindah, segarkanReturBeli, simpanStokGudang,
 *   cocokkanLpb, cocokkanPindah, bacaStokGudang, belumStokSql, koreksiSql, masalahDiStok, ikutiStok, ikutiSementara, rapikanDatang, nilaiLpb, ikutiLpb, ikutiPindah, tutupKeluar.
 * Side Effects: HTTP GET Accurate; tulis gudang_lpb, gudang_pindah, gudang_stok, gudang_isi, gudang_masalah, gudang_datang(_barang), kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { gudangDatang, gudangDatangBarang, gudangIsi, gudangLpb, gudangMasalah, gudangPindah } from "@/db/schema";
import { db } from "@/lib/db";
import { ambil, daftar, keAccurate, type Obj } from "@/lib/accurate-baca";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { GUDANG_STOK } from "@/lib/order-cabang";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { sebabGalat } from "@/lib/sebab-galat";
import { fetchAccurate, type AccurateCredentials } from "@/lib/sync";
import type { StokGudangWebhook } from "@/lib/accurate-webhook";
import { GUDANG_RUSAK, HARI, TANPA_DOKUMEN, bandingLpb, bulat, keluarDokumen, lpbCocok, pilihKeluar, pilihLpb, susut, type BarisPindah, type Lot, type StatusDatang, type TujuanMasalah } from "./aturan";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const iso = (d: unknown) => /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(d ?? ""))?.slice(1).reverse().join("-") ?? null;
const isi = (o: unknown, ...k: string[]) => { for (const x of k) { const t = String((o as Obj | null)?.[x] ?? "").trim(); if (t) return t; } return ""; };
/** Satu barang di satu gudang diubah bergiliran: sisa, hitungan, dan barang bermasalah saling memengaruhi. */
export const kunciBarang = (tx: Tx, gudang: string, itemNo: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gudang:' || ${gudang}::text), hashtext(${itemNo}::text))`);

// ---------------------------------------------------------------- LPB
type BarisLpb = Omit<typeof gudangLpb.$inferInsert, "dibacaPada" | "berubahPada">;
/** detail.do faktur pembelian -> barang per baris, satuan dasar. `harga` per satuan dasar sebelum PPN dan sesudah diskon (48 LPB Des 2026: jumlahnya sama persis dengan DPP). Uang muka dan baris jasa tidak punya gudang, jadi tidak ikut. null = bentuknya tidak dikenal. */
export function barisLpb(d: Obj): BarisLpb[] | null {
    const tanggal = iso(d.transDate), nomor = isi(d, "number"), lpbId = Number(d.id);
    if (!tanggal || !nomor || !(lpbId > 0) || !Array.isArray(d.detailItem)) return null;
    const hasil: BarisLpb[] = [];
    for (const L of d.detailItem as Obj[]) {
        const gudang = isi(L.warehouse, "name"), itemNo = isi(L.item, "no"), jumlah = typeof L.quantityDefault === "number" ? L.quantityDefault : typeof L.quantity === "number" && typeof L.unitRatio === "number" ? L.quantity * L.unitRatio : null;
        if (!itemNo || typeof L.id !== "number" || jumlah === null) return null;
        if (gudang) hasil.push({ lpbId, barisId: L.id, nomor, tanggal, pemasok: isi(d.vendor, "name"), divisi: isi(d.branch, "name") || isi(d, "branchName"), gudang, itemNo, nama: isi(L.item, "name") || isi(L, "detailName") || itemNo, jumlah: bulat(jumlah), po: isi(L.purchaseOrder, "number"), harga: typeof L.purchaseAmountBase === "number" && jumlah > 0 ? bulat(L.purchaseAmountBase / jumlah) : null });
    }
    return hasil;
}
/** `cabangId` = divisi LPB itu: Accurate hanya menyebut nomornya, bukan namanya. */
async function gantiLpb(id: number, baris: readonly BarisLpb[], dibaca: Date, cabangId?: unknown): Promise<void> {
    await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gudang_lpb'), ${id % 2_147_483_647}::int)`);
        const { rows: [baru] } = await tx.execute(sql`SELECT 1 FROM gudang_lpb WHERE lpb_id = ${id} AND dibaca_pada > ${dibaca.toISOString()}::timestamptz LIMIT 1`);
        if (baru) return;
        const lama = await tx.delete(gudangLpb).where(eq(gudangLpb.lpbId, id)).returning(), inti = (x: readonly BarisLpb[]) => x.map((b) => [b.barisId, b.nomor, b.tanggal, b.gudang, b.itemNo, b.jumlah].join("|")).sort().join(), sama = inti(lama) === inti(baris);
        const divisi = Number.isSafeInteger(cabangId) ? String((await tx.execute(sql`SELECT upper(btrim(name)) AS d FROM branch WHERE id = ${cabangId as number}`)).rows[0]?.d ?? "") : "";
        if (baris.length) await tx.insert(gudangLpb).values(baris.map((b) => ({ ...b, divisi: divisi || b.divisi, dibacaPada: dibaca, berubahPada: sama ? lama[0].berubahPada : dibaca })));
        if (sama) return;
        await kunciDatang(tx);
        const [d] = await tx.select().from(gudangDatang).where(eq(gudangDatang.lpbId, id)).for("update");
        if (d) await nilaiLpb(tx, d);
    });
}

// ---------------------------------------------------------------- pindah gudang
type Pindah = Omit<typeof gudangPindah.$inferInsert, "dibacaPada">;
/** Hanya dokumen pengirimannya (TRANSFER_OUT); penerimaan mengubah status dan jumlah diterima di dokumen itu. "masuk" = dokumen penerimaan, `dari` = nomor kirimannya bila disebut. */
export function barisPindah(d: Obj): Pindah | "masuk" | null {
    const tanggal = iso(d.transDate), nomor = isi(d, "number"), id = Number(d.id), jenis = isi(d, "itemTransferType");
    if (jenis === "TRANSFER_IN") return "masuk";
    const asal = isi(d.warehouse, "name"), tujuan = isi(d.referenceWarehouse, "name"), status = isi(d, "itemTransferOutStatus");
    if (jenis !== "TRANSFER_OUT" || !tanggal || !nomor || !(id > 0) || !asal || !tujuan || !status || !Array.isArray(d.detailItem)) return null;
    const barang: BarisPindah[] = [];
    for (const L of d.detailItem as Obj[]) {
        const itemNo = isi(L.item, "no"), n = L.quantity, isiSatuan = typeof L.unitRatio === "number" && L.unitRatio > 0 ? L.unitRatio : 1;
        if (!itemNo || typeof n !== "number") return null;
        barang.push({ itemNo, nama: isi(L.item, "name") || isi(L, "detailName") || itemNo, jumlah: bulat(n * isiSatuan), diterima: bulat((typeof L.receivedQuantity === "number" ? L.receivedQuantity : 0) * isiSatuan) });
    }
    return { id, nomor, tanggal, asal, tujuan, status, keterangan: isi(d, "description").slice(0, 300), barang };
}
const simpanPindah = (p: Pindah, dibaca: Date) => db.insert(gudangPindah).values({ ...p, dibacaPada: dibaca })
    .onConflictDoUpdate({ target: gudangPindah.id, set: { ...p, dibacaPada: dibaca }, setWhere: sql`${gudangPindah.dibacaPada} <= ${dibaca.toISOString()}::timestamptz` });

export async function bacaDokumen(creds: AccurateCredentials, jalur: string, id: number): Promise<Obj> {
    const res = await fetchAccurate(creds, `/${jalur}/detail.do?id=${id}`);
    const body = res.ok ? await res.json().catch(() => null) as { s?: unknown; d?: unknown } | null : null;
    if (body?.s !== true || !body.d) throw new Error(`detail.do ${jalur} ${id}: HTTP ${res.status}, jawaban tidak terbaca`);
    return body.d as Obj;
}
/** Satu dokumen dari webhook. Gagal = pencocokan terjadwal yang mengisi. */
export async function segarkanLpb(id: number, dihapus: boolean, creds: AccurateCredentials): Promise<{ kind: "lpb"; id: number; code: string }> {
    const mulai = new Date();
    if (dihapus) { await gantiLpb(id, [], mulai); return { kind: "lpb", id, code: "dihapus" }; }
    const d = await bacaDokumen(creds, "purchase-invoice", id), baris = barisLpb(d);
    if (!baris) throw new Error(`LPB ${id}: bentuk tidak dikenal`);
    await gantiLpb(id, baris, mulai, d.branchId);
    if (baris.length) await ikutiLpb();
    return { kind: "lpb", id, code: isi(d, "number") };
}
export async function segarkanPindah(id: number, dihapus: boolean, creds: AccurateCredentials): Promise<{ kind: "pindah"; id: number; code: string }> {
    const mulai = new Date();
    if (dihapus) { await db.delete(gudangPindah).where(eq(gudangPindah.id, id)); return { kind: "pindah", id, code: "dihapus" }; }
    const d = await bacaDokumen(creds, "item-transfer", id), p = barisPindah(d);
    if (!p) throw new Error(`pindah gudang ${id}: bentuk tidak dikenal`);
    if (p !== "masuk") { await simpanPindah(p, mulai); await ikutiPindah(); }
    // Dokumen penerimaan mengubah status kirimannya: kiriman yang masih di jalan antara dua gudang yang sama dibaca ulang.
    else for (const k of await db.select({ id: gudangPindah.id }).from(gudangPindah).where(and(ne(gudangPindah.status, "FULL_RECEIVED"), eq(gudangPindah.tujuan, isi(d.warehouse, "name")), eq(gudangPindah.asal, isi(d.referenceWarehouse, "name"))))) {
        const kirim = barisPindah(await bacaDokumen(creds, "item-transfer", k.id));
        if (kirim && kirim !== "masuk") await simpanPindah(kirim, mulai);
    }
    return { kind: "pindah", id, code: isi(d, "number") };
}

/** Baca ulang satu daftar dokumen sejak tanggal tertentu; yang tidak ada lagi di Accurate dibuang. Yang gagal dibaca dibiarkan seperti semula dan dihitung. */
async function cocokkan(creds: AccurateCredentials, jalur: string, ids: readonly number[], simpan: (d: Obj, dibaca: Date) => Promise<boolean>): Promise<{ dokumen: number; gagal: number }> {
    let gagal = 0;
    for (const id of ids) {
        const dibaca = new Date();
        try { if (!await simpan((await ambil(creds, `/${jalur}/detail.do`, { id: String(id) })).d as Obj, dibaca)) throw new Error("bentuk tidak dikenal"); }
        catch (e) { gagal++; console.error(`[gudang] ${jalur} ${id} gagal dibaca: ${sebabGalat(e)}`); }
    }
    return { dokumen: ids.length, gagal };
}
const sejak = (dari: string) => ({ "filter.transDate.op": "GREATER_EQUAL_THAN", "filter.transDate.val": keAccurate(dari) });
export async function cocokkanLpb(creds: AccurateCredentials, dari: string) {
    const mulai = new Date(), ids = (await daftar(creds, "/purchase-invoice/list.do", { fields: "id,number,transDate", ...sejak(dari) })).map((r) => Number(r.id));
    const h = await cocokkan(creds, "purchase-invoice", ids, async (d, dibaca) => { const b = barisLpb(d); if (b) await gantiLpb(Number(d.id), b, dibaca, d.branchId); return b !== null; });
    const { rows: hilang } = await db.execute(sql`SELECT DISTINCT lpb_id::float8 AS id FROM gudang_lpb WHERE tanggal >= ${dari}::date AND dibaca_pada < ${mulai.toISOString()}::timestamptz AND NOT (lpb_id = ANY(${sql.param(ids)}::bigint[]))`);
    for (const r of hilang) await gantiLpb(Number(r.id), [], mulai);
    return h;
}
/** Yang masih di jalan dibaca ulang berapa pun umurnya. */
export async function cocokkanPindah(creds: AccurateCredentials, dari: string) {
    const mulai = new Date(), jalan = (await db.select({ id: gudangPindah.id }).from(gudangPindah).where(ne(gudangPindah.status, "FULL_RECEIVED"))).map((r) => r.id);
    const rows = await daftar(creds, "/item-transfer/list.do", { fields: "id,number,transDate,itemTransferType", ...sejak(dari) }), baru = rows.filter((r) => r.itemTransferType !== "TRANSFER_IN").map((r) => Number(r.id));
    const h = await cocokkan(creds, "item-transfer", [...new Set([...jalan, ...baru])], async (d, dibaca) => { const p = barisPindah(d); if (p && p !== "masuk") await simpanPindah(p, dibaca); return p !== null; });
    await db.execute(sql`DELETE FROM gudang_pindah WHERE tanggal >= ${dari}::date AND dibaca_pada < ${mulai.toISOString()}::timestamptz AND NOT (id = ANY(${sql.param(rows.map((r) => Number(r.id)))}::bigint[]))`);
    return h;
}

// ---------------------------------------------------------------- stok gudang selain gudang utama
/** Nilai dari kiriman Accurate; yang lebih lama dari bacaan tersimpan tidak menimpa. Nol disimpan supaya kiriman lama tidak menghidupkannya lagi. */
export async function simpanStokGudang(stok: readonly StokGudangWebhook[]): Promise<number> {
    let berubah = 0;
    for (const s of stok) {
        const r = await db.execute(sql`INSERT INTO gudang_stok (gudang, item_no, jumlah, dibaca_pada) VALUES (${s.gudang}, ${s.itemNo}, ${s.qty}, ${new Date(s.pada).toISOString()}::timestamptz)
            ON CONFLICT (gudang, item_no) DO UPDATE SET jumlah = excluded.jumlah, dibaca_pada = excluded.dibaca_pada WHERE gudang_stok.dibaca_pada <= excluded.dibaca_pada`);
        berubah += r.rowCount ?? 0;
    }
    return berubah;
}
export const tandai = (modul: string, mulai: string, x: Pick<Tx, "execute"> = db) => x.execute(sql`INSERT INTO sync_state (module, last_sync_timestamp, status, updated_at) VALUES (${modul}, ${mulai}, 'idle', now())
    ON CONFLICT (module) DO UPDATE SET last_sync_timestamp = excluded.last_sync_timestamp, status = 'idle', updated_at = now()`);
/** Semua gudang aktif selain gudang utama, sekali semalam (±45 halaman per gudang). Satu gudang yang gagal tidak menahan yang lain; tandanya tidak maju (jadi catatannya belum dipotong) dan ia dibaca lagi malam berikutnya. */
export async function bacaStokGudang(creds: AccurateCredentials): Promise<{ gudang: number; barang: number; gagal: number }> {
    const semua = (await daftar(creds, "/warehouse/list.do", { fields: "id,name,suspended" })).filter((g) => g.suspended !== true).map((g) => isi(g, "name")).filter((n) => n && n !== GUDANG_STOK);
    let barang = 0, gagal = 0;
    for (const gudang of semua) try {
        const mulai = new Date().toISOString(), rows = (await daftar(creds, "/item/list-stock.do", { fields: "id,no,quantity", warehouseName: gudang })).filter((r) => typeof r.quantity === "number" && r.quantity !== 0 && isi(r, "no"));
        await db.transaction(async (tx) => {
            await tx.execute(sql`INSERT INTO gudang_stok (gudang, item_no, jumlah, dibaca_pada) SELECT ${gudang}, x.no, x.n, ${mulai}::timestamptz FROM jsonb_to_recordset(${JSON.stringify(rows.map((r) => ({ no: isi(r, "no"), n: r.quantity })))}::jsonb) AS x(no text, n numeric)
                ON CONFLICT (gudang, item_no) DO UPDATE SET jumlah = excluded.jumlah, dibaca_pada = excluded.dibaca_pada WHERE gudang_stok.dibaca_pada <= excluded.dibaca_pada`);
            await tx.execute(sql`DELETE FROM gudang_stok WHERE gudang = ${gudang} AND dibaca_pada < ${mulai}::timestamptz`);
            await tandai(`gudang_stok:${gudang}`, mulai, tx);
        });
        barang += rows.length;
    } catch (e) { gagal++; console.error(`[gudang] stok ${gudang} gagal dibaca: ${sebabGalat(e)}`); }
    if (semua.length && gagal === semua.length) throw new Error("stok gudang lain tidak bisa dibaca");
    return { gudang: semua.length, barang, gagal };
}

// ---------------------------------------------------------------- yang mengikuti
/** Stok tiap barang di satu gudang menurut Accurate; null = belum terbaca. Gudang lain yang tidak punya baris = nol. */
export const stokSql = (gudang: string, itemNo: ReturnType<typeof sql>) => (gudang === GUDANG_STOK ? sql`(SELECT max(i.quantity) FROM item i WHERE i.no = ${itemNo})` : sql`coalesce((SELECT s.jumlah FROM gudang_stok s WHERE s.gudang = ${gudang} AND s.item_no = ${itemNo}), 0)::float8`);
/** Satu barang di satu barang datang (`d` = gudang_datang): yang melebihi LPB-nya, yang sudah keluar tanpa dokumen, dan yang masih bermasalah. */
const angkaDatang = (no: ReturnType<typeof sql>, d = sql.raw("d")) => ({
    lebih: sql`greatest(0, coalesce((SELECT sum(b1.baik + b1.masalah) FROM gudang_datang_barang b1 WHERE b1.datang_id = ${d}.id AND b1.item_no = ${no}), 0) - coalesce((SELECT sum(l1.jumlah) FROM gudang_lpb l1 WHERE l1.lpb_id = ${d}.lpb_id AND l1.gudang = ${d}.gudang AND l1.item_no = ${no}), 0))`,
    tanpa: sql`coalesce((SELECT sum(m1.jumlah) FROM gudang_masalah m1 WHERE m1.datang_id = ${d}.id AND m1.item_no = ${no} AND m1.dokumen = ${TANPA_DOKUMEN}), 0)`,
    buka: sql`coalesce((SELECT sum(m2.jumlah) FROM gudang_masalah m2 WHERE m2.datang_id = ${d}.id AND m2.item_no = ${no} AND m2.status IN ('menunggu', 'tidak_layak')), 0)`,
});
/** LPB `l3` berisi barang ini, belum dipasangkan, dan tanggalnya di sekitar barang datang `d` (jendelanya sama dengan lpbSekitar): isinya mungkin barang datang itu, jadi mungkin sudah masuk stok. */
const lpbLepas = (no: ReturnType<typeof sql>, d = sql.raw("d")) => sql`l3.gudang = ${d}.gudang AND l3.item_no = ${no} AND l3.tanggal BETWEEN ${d}.tanggal - ${HARI.lpbSebelum}::int AND ${d}.tanggal + ${HARI.lpbSesudah}::int AND NOT EXISTS (SELECT 1 FROM gudang_datang d3 WHERE d3.lpb_id = l3.lpb_id)`;
/** Bagian catatan bermasalah `x` (gudang_masalah) dari barang datang `d` yang boleh ditutup tanpa dokumen Accurate: tidak tertulis di LPB-nya, dan tidak mungkin tertulis di LPB lain yang belum dipasangkan. */
export const tanpaLpbSql = () => { const no = sql.raw("x.item_no"), a = angkaDatang(no); return sql`(CASE WHEN d.status IN ('beda', 'tuntas') THEN least(x.jumlah, greatest(0, ${a.lebih} - ${a.tanpa} - coalesce((SELECT sum(l3.jumlah) FROM gudang_lpb l3 WHERE ${lpbLepas(no)}), 0))) ELSE 0 END)::float8`; };
/** Nomor LPB yang membuat catatan `x` belum boleh ditutup tanpa dokumen; kosong = tidak ada. */
export const lpbLepasSql = () => { const no = sql.raw("x.item_no"), a = angkaDatang(no); return sql`coalesce((SELECT string_agg(DISTINCT l3.nomor, ', ') FROM gudang_lpb l3 WHERE d.status IN ('beda', 'tuntas') AND ${a.lebih} > ${a.tanpa} AND ${lpbLepas(no)}), '')`; };
/**
 * Barang yang ada di gudang tetapi belum ada di stok Accurate: yang datang melebihi LPB-nya, atau seluruhnya bila LPB-nya belum ada. Selalu dihitung dari catatan datang dan LPB, jadi ikut berubah
 * sendiri saat LPB dibuat, diubah, atau dihapus. Barang datang yang sudah diselesaikan: hanya yang bermasalah dan belum keluar.
 * LPB sudah menambah stok walau belum dipasangkan orang (jumlahnya berbeda, atau satu kiriman dibuatkan dua LPB), jadi LPB lain berisi barang yang sama dikurangkan dulu. `terbanyak` = tanpa
 * pengurangan itu.
 */
export function belumStokSql(gudang: string, no: ReturnType<typeof sql>, terbanyak = false) {
    const ada = (d = sql.raw("d")) => { const a = angkaDatang(no, d), n = sql`greatest(0, ${a.lebih} - ${a.tanpa})`; return sql`CASE ${d}.status WHEN 'tuntas' THEN least(${n}, ${a.buka}) ELSE ${n} END`; };
    const dari = (d: ReturnType<typeof sql>) => sql`gudang_datang ${d} WHERE ${d}.gudang = ${gudang} AND ${d}.status <> 'cocok' AND ${d}.id IN (SELECT b0.datang_id FROM gudang_datang_barang b0 WHERE b0.item_no = ${no})`, d4 = sql.raw("d4");
    const lpbLain = terbanyak ? sql`0` : sql`coalesce((SELECT sum(l3.jumlah) FROM gudang_lpb l3 WHERE l3.gudang = ${gudang} AND l3.item_no = ${no} AND EXISTS (SELECT 1 FROM ${dari(d4)} AND ${lpbLepas(no, d4)} AND ${ada(d4)} > 0)), 0)`;
    return sql`(SELECT greatest(0, coalesce(sum(${ada()}), 0) - ${lpbLain}) FROM ${dari(sql.raw("d"))})::float8`;
}
/** Dari stok Accurate ke barang layak jual yang seharusnya ada di gudang. */
export const koreksiSql = (gudang: string, no: ReturnType<typeof sql>) => sql`(${belumStokSql(gudang, no)} - coalesce((SELECT sum(m0.jumlah) FROM gudang_masalah m0 WHERE m0.gudang = ${gudang} AND m0.item_no = ${no} AND m0.status IN ('menunggu', 'tidak_layak')), 0)::float8)`;
/** Barang bermasalah yang memakan stok Accurate. Yang bermasalah lebih dulu dianggap berasal dari barang yang belum ada di stok, jadi yang bisa dipesan hanya berkurang bila barang baiknya memang tidak cukup. */
export async function masalahDiStok(gudang: string, kode?: readonly string[]): Promise<(typeof gudangMasalah.$inferSelect)[]> {
    const rows = await db.select().from(gudangMasalah).where(and(eq(gudangMasalah.gudang, gudang), inArray(gudangMasalah.status, ["menunggu", "tidak_layak"]), kode ? inArray(gudangMasalah.itemNo, [...kode]) : undefined)).orderBy(desc(gudangMasalah.laporPada));
    if (!rows.length) return [];
    const belum = new Map((await db.execute(sql`SELECT y.no, ${belumStokSql(gudang, sql.raw("y.no"))} AS n FROM unnest(${sql.param([...new Set(rows.map((m) => m.itemNo))])}::text[]) AS y(no)`)).rows.map((r) => [String(r.no), Number(r.n)]));
    return rows.flatMap((m) => { const n = Math.min(belum.get(m.itemNo) ?? 0, m.jumlah), jumlah = bulat(m.jumlah - n); belum.set(m.itemNo, bulat((belum.get(m.itemNo) ?? 0) - n)); return jumlah > 0 ? [{ ...m, jumlah }] : []; });
}

/** Saat terakhir seluruh stok gudang itu dibaca, dikurangi waktu tunggu; null = belum pernah. */
const terbaca = (gudang: string) => sql`(SELECT max(s0.last_sync_timestamp::timestamptz) - interval '10 minutes' FROM sync_state s0 WHERE s0.module = ${gudang === GUDANG_STOK ? "item_stock" : `gudang_stok:${gudang}`})`;
/** Catatan (`g` = gudang_isi) yang boleh dipotong: stoknya sudah dibaca ulang sesudah catatan itu dibuat dan sesudah LPB barang itu terakhir berubah (LPB terbaca lebih dulu daripada stoknya). */
const bolehDipotong = (gudang: string) => sql`g.gudang = ${gudang} AND NOT g.tutup AND g.sisa > 0 AND g.pada < ${terbaca(gudang)}
    AND NOT EXISTS (SELECT 1 FROM gudang_lpb l9 WHERE l9.gudang = ${gudang} AND l9.item_no = g.item_no AND l9.berubah_pada >= ${terbaca(gudang)})`;
/** Paling banyak yang bisa ada di gudang: stok Accurate, yang belum masuk stok, dan kelebihan hitungan yang menunggu dicatat. Barang bermasalah tidak dikurangkan: stoknya turun sendiri begitu dokumennya dibuat. */
const batasSql = (gudang: string, no: ReturnType<typeof sql>) => sql`(${stokSql(gudang, no)} + ${belumStokSql(gudang, no, true)} + coalesce((SELECT max(h0.selisih) FROM gudang_hitung_barang h0 JOIN gudang_hitung x0 ON x0.id = h0.hitung_id
    WHERE x0.gudang = ${gudang} AND h0.item_no = ${no} AND h0.status IN ('beda', 'dijelaskan', 'disetujui') AND h0.selisih > 0), 0)::float8)`;
/** Sisa tiap tanggal kedaluwarsa turun mengikuti stok. Pemotongannya tidak pernah dikembalikan, jadi hanya dilakukan bila pasti (bolehDipotong). */
export async function ikutiStok(gudang?: string, itemNo?: string): Promise<number> {
    const semua = gudang ? [gudang] : (await db.execute(sql`SELECT DISTINCT gudang FROM gudang_isi WHERE NOT tutup AND sisa > 0`)).rows.map((r) => String(r.gudang)), kolom = sql.raw("g.item_no");
    let turun = 0;
    for (const gd of semua) for (const { no } of (await db.execute(sql`SELECT g.item_no AS no FROM gudang_isi g WHERE ${bolehDipotong(gd)} ${itemNo ? sql`AND g.item_no = ${itemNo}` : sql``} GROUP BY g.item_no HAVING sum(g.sisa)::float8 > ${batasSql(gd, kolom)}`)).rows as { no: string }[])
        turun += await db.transaction(async (tx) => {
            await kunciBarang(tx, gd, no);
            const { rows: [k] } = await tx.execute(sql`SELECT ${batasSql(gd, sql`${no}`)} AS n`);
            if (k.n === null) return 0;
            const { rows: lot } = await tx.execute(sql`SELECT g.id::float8 AS id, g.sisa::float8 AS sisa, g.kedaluwarsa::text AS kedaluwarsa, g.masuk::text AS masuk FROM gudang_isi g WHERE ${bolehDipotong(gd)} AND g.item_no = ${no}`), ubah = susut(lot as unknown as Lot[], Number(k.n));
            for (const u of ubah) await tx.update(gudangIsi).set({ sisa: u.sisa, tutup: u.sisa === 0 }).where(eq(gudangIsi.id, u.id));
            return ubah.length;
        });
    return turun;
}

type Datang = typeof gudangDatang.$inferSelect;
const OTOMATIS = { id: "sistem", nama: "Otomatis" };
/** Barang datang yang sudah punya kode Accurate: dicatat sebagai isi gudang dan barang bermasalah. */
export async function catatIsiDatang(tx: Tx, d: Datang, barang: readonly (typeof gudangDatangBarang.$inferSelect)[]): Promise<void> {
    for (const b of barang) {
        if (!b.itemNo) continue;
        const sama = { gudang: d.gudang, itemNo: b.itemNo, rakId: b.rakId, kedaluwarsa: b.kedaluwarsa, batch: b.batch, datangId: d.id };
        if (b.baik > 0) await tx.insert(gudangIsi).values({ ...sama, jumlah: b.baik, sisa: b.baik, masuk: d.tanggal, sumber: "datang", olehId: d.olehId, olehNama: d.olehNama, pada: d.pada });
        if (b.masalah > 0) await tx.insert(gudangMasalah).values({ ...sama, id: crypto.randomUUID(), jumlah: b.masalah, sebab: b.sebab!, catatan: `Barang datang${d.suratJalan ? `, surat jalan ${d.suratJalan}` : ""}`, laporId: d.olehId, laporNama: d.olehNama, laporPada: d.pada });
    }
}
/** Barang sementara yang kodenya sudah final (Q155): kode itu dipakai di catatan barang datang, dan isinya baru dicatat sekarang. */
export async function ikutiSementara(): Promise<number> {
    const { rows } = await db.execute(sql`SELECT b.datang_id AS "datangId", b.baris, s.item_no AS "itemNo" FROM gudang_datang_barang b JOIN barang_sementara s ON s.id = b.sementara_id WHERE b.item_no IS NULL AND s.status = 'final' AND s.item_no IS NOT NULL`);
    let n = 0;
    for (const r of rows as { datangId: string; baris: number; itemNo: string }[]) await db.transaction(async (tx) => {
        const [d] = await tx.select().from(gudangDatang).where(eq(gudangDatang.id, r.datangId)).for("update");
        const [b] = await tx.update(gudangDatangBarang).set({ itemNo: r.itemNo }).where(and(eq(gudangDatangBarang.datangId, r.datangId), eq(gudangDatangBarang.baris, r.baris), sql`${gudangDatangBarang.itemNo} IS NULL`)).returning();
        if (b) { n++; await catatIsiDatang(tx, d, [b]); await nilaiLpb(tx, d); }
    });
    return n;
}
/** Kunci pemasangan LPB. Urutan kunci di seluruh modul: LPB, pemasangan, baris barang datang, lalu barang. */
export const kunciDatang = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gudang_datang_lpb'))`);
/**
 * Catatan yang mengikuti selisih barang datang dengan LPB-nya, untuk satu barang (di bawah kunciBarang):
 * - barang bermasalah yang pernah ditutup tanpa dokumen, tetapi ternyata tertulis di LPB, dibuka lagi: ia ada di stok Accurate, jadi perlu dokumen keluar;
 * - barang datang yang diselesaikan: yang tidak tertulis di LPB dilepas dari isi gudang (`lepas`), dan dikembalikan bila LPB-nya kemudian menyebutnya, kecuali barangnya sudah dihitung ulang sejak itu.
 */
export async function rapikanDatang(tx: Tx, d: Pick<Datang, "id" | "gudang" | "tuntasPada">, itemNo: string): Promise<void> {
    const no = sql`${itemNo}`, a = angkaDatang(no), { rows: [k] } = await tx.execute(sql`SELECT d.status, ${a.lebih}::float8 AS lebih, ${a.tanpa}::float8 AS tanpa, ${a.buka}::float8 AS buka FROM gudang_datang d WHERE d.id = ${d.id}`);
    let tanpa = Number(k.tanpa), buka = Number(k.buka);
    const lebih = Number(k.lebih);
    if (tanpa > lebih) for (const m of await tx.select().from(gudangMasalah).where(and(eq(gudangMasalah.datangId, d.id), eq(gudangMasalah.itemNo, itemNo), eq(gudangMasalah.dokumen, TANPA_DOKUMEN))).orderBy(desc(gudangMasalah.selesaiPada), gudangMasalah.id)) {
        if (tanpa <= lebih) break;
        await tx.update(gudangMasalah).set({ status: "tidak_layak", dokumen: null, selesaiNama: null, selesaiPada: null }).where(eq(gudangMasalah.id, m.id));
        await tulisJejak(tx, "gudang_masalah", m.id, "dibuka_lagi", OTOMATIS, { sebab: "tertulis di LPB" });
        tanpa = bulat(tanpa - m.jumlah); buka = bulat(buka + m.jumlah);
    }
    const lot = await tx.select().from(gudangIsi).where(and(eq(gudangIsi.datangId, d.id), eq(gudangIsi.itemNo, itemNo), or(eq(gudangIsi.lepas, true), and(eq(gudangIsi.tutup, false), sql`${gudangIsi.sisa} > 0`)))).orderBy(desc(gudangIsi.id));
    const beda = bulat((k.status === "tuntas" ? Math.max(0, lebih - tanpa - buka) : 0) - lot.reduce((t, l) => t + (l.lepas ? l.sisa! : 0), 0)), lepas = beda > 0;
    const { rows: [h] } = beda < 0 && d.tuntasPada ? await tx.execute(sql`SELECT 1 FROM gudang_isi WHERE gudang = ${d.gudang} AND item_no = ${itemNo} AND sumber = 'hitung' AND pada > ${d.tuntasPada.toISOString()}::timestamptz LIMIT 1`) : { rows: [] };
    let sisa = Math.abs(beda);
    for (const l of lot.filter((x) => x.lepas !== lepas)) {
        if (sisa <= 0) break;
        const n = Math.min(sisa, l.sisa!), tetap = bulat(l.sisa! - n), baru = { lepas, tutup: lepas || Boolean(h) };
        await tx.update(gudangIsi).set(tetap ? { jumlah: bulat(l.jumlah! - n), sisa: tetap } : baru).where(eq(gudangIsi.id, l.id));
        if (tetap) await tx.insert(gudangIsi).values({ ...l, id: undefined, kirimId: null, jumlah: n, sisa: n, ...baru });
        sisa = bulat(sisa - n);
    }
}
/** Keadaan barang datang menurut LPB-nya sekarang; dihitung ulang tiap LPB itu berubah. LPB yang dihapus (atau pindah gudang) = menunggu LPB lagi. Yang sudah diselesaikan tetap selesai selama LPB-nya yang itu juga. */
export async function nilaiLpb(tx: Tx, d: Datang, lpbId = d.lpbId): Promise<StatusDatang> {
    const barang = await tx.select().from(gudangDatangBarang).where(eq(gudangDatangBarang.datangId, d.id)), lpb = lpbId === null ? [] : await tx.select().from(gudangLpb).where(and(eq(gudangLpb.lpbId, lpbId), eq(gudangLpb.gudang, d.gudang)));
    const tuntas = d.status === "tuntas" && lpbId === d.lpbId && (lpb.length > 0 || lpbId === null), status: StatusDatang = tuntas ? "tuntas" : !lpb.length ? "tunggu" : lpbCocok(bandingLpb(barang, lpb)) ? "cocok" : "beda";
    await tx.update(gudangDatang).set({ status, lpbId: lpb[0]?.lpbId ?? null, lpbNo: lpb[0]?.nomor ?? null, ...(!tuntas && { penyebab: null, tuntasCatatan: null, tuntasNama: null, tuntasPada: null }) }).where(eq(gudangDatang.id, d.id));
    for (const no of [...new Set(barang.flatMap((b) => (b.itemNo ? [b.itemNo] : [])))].sort()) { await kunciBarang(tx, d.gudang, no); await rapikanDatang(tx, d, no); }
    if (d.status !== status && d.status !== "tunggu") await tulisJejak(tx, "gudang_datang", d.id, "lpb_berubah", OTOMATIS, { dari: d.status, ke: status, lpb: d.lpbNo, penyebab: d.penyebab, tuntas: d.tuntasCatatan });
    return status;
}
export type LpbRingkas = { lpbId: number; nomor: string; tanggal: string; pemasok: string; po: string; barang: { itemNo: string; nama: string; jumlah: number }[] };
/** LPB di gudang ini yang belum dipasangkan, sekitar tanggal barang datang. */
export async function lpbSekitar(gudang: string, tanggal: string, x: Pick<Tx, "execute"> = db): Promise<LpbRingkas[]> {
    const { rows } = await x.execute(sql`SELECT l.lpb_id::float8 AS "lpbId", max(l.nomor) AS nomor, max(l.tanggal)::text AS tanggal, max(l.pemasok) AS pemasok, coalesce(string_agg(DISTINCT nullif(l.po, ''), ', '), '') AS po,
            jsonb_agg(jsonb_build_object('itemNo', l.item_no, 'nama', l.nama, 'jumlah', l.jumlah) ORDER BY l.baris_id) AS barang
        FROM gudang_lpb l WHERE l.gudang = ${gudang} AND l.tanggal BETWEEN ${tambahHari(tanggal, -HARI.lpbSebelum)}::date AND ${tambahHari(tanggal, HARI.lpbSesudah)}::date AND NOT EXISTS (SELECT 1 FROM gudang_datang d WHERE d.lpb_id = l.lpb_id)
        GROUP BY l.lpb_id ORDER BY abs(max(l.tanggal) - ${tanggal}::date), max(l.nomor)`);
    return rows as unknown as LpbRingkas[];
}
/** Barang datang yang menunggu LPB (juga yang ditutup karena LPB-nya belum dibuat bagian Pembelian) dipasangkan bila tepat satu LPB sama persis; yang datang terakhir lebih dulu.
 * Yang berbeda dipasangkan orang, begitu juga kiriman yang seluruhnya ditolak lalu ditutup: LPB yang sama persis bisa jadi milik kiriman penggantinya. */
export async function ikutiLpb(hanya?: string): Promise<number> {
    const tanpaLpb = and(isNull(gudangDatang.lpbId), or(eq(gudangDatang.status, "tunggu"), and(eq(gudangDatang.penyebab, "pembelian"), sql`EXISTS (SELECT 1 FROM gudang_datang_barang b WHERE b.datang_id = ${gudangDatang.id} AND b.baik > 0)`, sql`${gudangDatang.tanggal} >= current_date - ${HARI.lpbSesudah}::int`)));
    const tunggu = await db.select({ id: gudangDatang.id }).from(gudangDatang).where(and(tanpaLpb, hanya ? eq(gudangDatang.id, hanya) : undefined)).orderBy(sql`${gudangDatang.status} = 'tuntas'`, desc(gudangDatang.tanggal), desc(gudangDatang.pada));
    let n = 0;
    for (const { id } of tunggu) n += await db.transaction(async (tx) => {
        await kunciDatang(tx);
        const [d] = await tx.select().from(gudangDatang).where(and(eq(gudangDatang.id, id), tanpaLpb)).for("update");
        if (!d) return 0;
        const barang = await tx.select().from(gudangDatangBarang).where(eq(gudangDatangBarang.datangId, id)), l = pilihLpb(barang, await lpbSekitar(d.gudang, d.tanggal, tx));
        if (!l) return 0;
        await nilaiLpb(tx, d, l.lpbId);
        return 1;
    });
    return n;
}
/** Yang sudah ditutup memakai dokumen ini, sebagai barang keluar: barang bermasalah, ditambah kekurangan hitung stok. */
export const terpakaiSql = (gudang: string, itemNo: string, nomor: string) => sql`(coalesce((SELECT sum(m.jumlah) FROM gudang_masalah m WHERE m.gudang = ${gudang} AND m.item_no = ${itemNo} AND m.dokumen = ${nomor}), 0)
    - coalesce((SELECT sum(b.selisih) FROM gudang_hitung_barang b JOIN gudang_hitung h ON h.id = b.hitung_id WHERE h.gudang = ${gudang} AND b.item_no = ${itemNo} AND b.dokumen = ${nomor}), 0))::float8`;
/** Barang tidak layak yang sudah keluar menurut satu dokumen Accurate ditutup sendiri bila jumlahnya tepat sama. Dokumen yang lebih lama dari laporannya bukan buktinya. */
export async function tutupKeluar(tujuan: TujuanMasalah, nomor: string, tanggal: string, keluar: readonly { itemNo: string; gudang: string; n: number }[], nama = "Otomatis"): Promise<string[]> {
    const per = keluar.reduce((m, b) => { const k = `${b.gudang}\n${b.itemNo}`; return m.set(k, { ...b, n: bulat((m.get(k)?.n ?? 0) + b.n) }); }, new Map<string, { itemNo: string; gudang: string; n: number }>()), jadi: string[] = [];
    for (const b of [...per.values()].filter((x) => x.n > 0)) await db.transaction(async (tx) => {
        await kunciBarang(tx, b.gudang, b.itemNo);
        const buka = await tx.select().from(gudangMasalah).where(and(eq(gudangMasalah.gudang, b.gudang), eq(gudangMasalah.itemNo, b.itemNo), eq(gudangMasalah.status, "tidak_layak"), eq(gudangMasalah.tujuan, tujuan),
            sql`NOT EXISTS (SELECT 1 FROM gudang_datang d WHERE d.id = ${gudangMasalah.datangId} AND d.status = 'tunggu') AND (${gudangMasalah.laporPada} AT TIME ZONE 'Asia/Makassar')::date <= ${tanggal}::date`)).orderBy(gudangMasalah.laporPada, gudangMasalah.id);
        if (!buka.length) return;
        const { rows: [p] } = await tx.execute(sql`SELECT ${terpakaiSql(b.gudang, b.itemNo, nomor)} AS n`), ids = pilihKeluar(buka, bulat(b.n - Number(p.n))).map((m) => m.id);
        if (!ids.length) return;
        await tx.update(gudangMasalah).set({ status: "selesai", dokumen: nomor, selesaiNama: nama, selesaiPada: new Date() }).where(inArray(gudangMasalah.id, ids));
        jadi.push(b.itemNo);
    });
    return jadi;
}
/** Barang tidak layak yang sudah dipindahkan ke gudang barang rusak. */
export async function ikutiPindah(): Promise<number> {
    const rows = await db.select().from(gudangPindah).where(and(eq(gudangPindah.tujuan, GUDANG_RUSAK), sql`${gudangPindah.tanggal} > current_date - 60 AND EXISTS (SELECT 1 FROM gudang_masalah m WHERE m.gudang = ${gudangPindah.asal} AND m.status = 'tidak_layak' AND m.tujuan = 'pindah')`)).orderBy(gudangPindah.tanggal, gudangPindah.id);
    let n = 0;
    for (const p of rows) n += (await tutupKeluar("pindah", p.nomor, p.tanggal, p.barang.map((b) => ({ itemNo: b.itemNo, gudang: p.asal, n: b.jumlah })))).length;
    return n;
}
/** Tanggal WITA laporan terlama yang menunggu dokumen jenis ini; null = tidak ada yang ditunggu. */
export async function masalahSejak(tujuan: TujuanMasalah): Promise<string | null> {
    const { rows: [r] } = await db.execute(sql`SELECT (min(lapor_pada) AT TIME ZONE 'Asia/Makassar')::date::text AS t FROM gudang_masalah WHERE status = 'tidak_layak' AND tujuan = ${tujuan}`);
    return r.t as string | null;
}
/** Retur Pembelian yang baru disimpan di Accurate menutup barang bermasalah yang dikembalikan ke principal. */
export async function segarkanReturBeli(id: number, dihapus: boolean, creds: AccurateCredentials): Promise<{ kind: "retur-beli"; id: number; code: string }> {
    if (dihapus || !await masalahSejak("kembali")) return { kind: "retur-beli", id, code: dihapus ? "dihapus" : "tidak ditunggu" };
    return { kind: "retur-beli", id, code: `${(await tutupReturBeli(await bacaDokumen(creds, "purchase-return", id))).length} barang ditutup` };
}
export const tutupReturBeli = async (d: Obj) => { const nomor = isi(d, "number"), tanggal = iso(d.transDate); return nomor && tanggal ? tutupKeluar("kembali", nomor, tanggal, keluarDokumen(d, "purchase-return")) : []; };
