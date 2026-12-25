/*
 * Tujuan: Salinan Accurate yang dipakai layar gudang: barang LPB, pindah gudang, dan stok gudang selain gudang utama; lalu pekerjaan yang mengikutinya: sisa tiap tanggal kedaluwarsa
 *   turun mengikuti stok, barang datang dinilai menurut LPB-nya (juga saat LPB itu diubah atau dihapus), barang sementara yang sudah punya kode disambungkan, dan barang tidak layak yang sudah keluar ditutup.
 * Caller: app/api/webhook/accurate/route.ts (segarkanLpb, segarkanPindah, segarkanReturBeli, simpanStokGudang), ./jadwal, ./datang, ./hitung, ./db. Uji: ./cermin.test.ts, ./gudang-pg.test.ts.
 * Dependensi: lib/accurate-baca, lib/sync (fetchAccurate), lib/pemulihan/jejak, ./aturan. Main Functions: barisLpb, barisPindah, segarkanLpb, segarkanPindah, segarkanReturBeli, simpanStokGudang,
 *   cocokkanLpb, cocokkanPindah, bacaStokGudang, ikutiStok, ikutiSementara, nilaiLpb, ikutiLpb, ikutiPindah, tutupKeluar.
 * Side Effects: HTTP GET Accurate; tulis gudang_lpb, gudang_pindah, gudang_stok, gudang_isi, gudang_masalah, gudang_datang(_barang), kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { gudangDatang, gudangDatangBarang, gudangIsi, gudangLpb, gudangMasalah, gudangPindah } from "@/db/schema";
import { db } from "@/lib/db";
import { ambil, daftar, keAccurate, type Obj } from "@/lib/accurate-baca";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { GUDANG_STOK } from "@/lib/order-cabang";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { sebabGalat } from "@/lib/sebab-galat";
import { fetchAccurate, type AccurateCredentials } from "@/lib/sync";
import type { StokGudangWebhook } from "@/lib/accurate-webhook";
import { GUDANG_RUSAK, bandingLpb, bulat, keluarDokumen, lpbCocok, pilihKeluar, pilihLpb, susut, type BarisPindah, type StatusDatang, type TujuanMasalah } from "./aturan";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const iso = (d: unknown) => /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(d ?? ""))?.slice(1).reverse().join("-") ?? null;
const isi = (o: unknown, ...k: string[]) => { for (const x of k) { const t = String((o as Obj | null)?.[x] ?? "").trim(); if (t) return t; } return ""; };
/** Satu barang di satu gudang diubah bergiliran: sisa, hitungan, dan barang bermasalah saling memengaruhi. */
export const kunciBarang = (tx: Tx, gudang: string, itemNo: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gudang:' || ${gudang}::text), hashtext(${itemNo}::text))`);

// ---------------------------------------------------------------- LPB
type BarisLpb = Omit<typeof gudangLpb.$inferInsert, "dibacaPada">;
/** detail.do faktur pembelian -> barang per baris, satuan dasar. Uang muka dan baris jasa tidak punya gudang, jadi tidak ikut. null = bentuknya tidak dikenal. */
export function barisLpb(d: Obj): BarisLpb[] | null {
    const tanggal = iso(d.transDate), nomor = isi(d, "number"), lpbId = Number(d.id);
    if (!tanggal || !nomor || !(lpbId > 0) || !Array.isArray(d.detailItem)) return null;
    const hasil: BarisLpb[] = [];
    for (const L of d.detailItem as Obj[]) {
        const gudang = isi(L.warehouse, "name"), itemNo = isi(L.item, "no"), jumlah = typeof L.quantityDefault === "number" ? L.quantityDefault : typeof L.quantity === "number" && typeof L.unitRatio === "number" ? L.quantity * L.unitRatio : null;
        if (!itemNo || typeof L.id !== "number" || jumlah === null) return null;
        if (gudang) hasil.push({ lpbId, barisId: L.id, nomor, tanggal, pemasok: isi(d.vendor, "name"), divisi: isi(d.branch, "name") || isi(d, "branchName"), gudang, itemNo, nama: isi(L.item, "name") || isi(L, "detailName") || itemNo, jumlah: bulat(jumlah), po: isi(L.purchaseOrder, "number") });
    }
    return hasil;
}
async function gantiLpb(id: number, baris: readonly BarisLpb[], dibaca: Date): Promise<void> {
    await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gudang_lpb'), ${id % 2_147_483_647}::int)`);
        const { rows: [baru] } = await tx.execute(sql`SELECT 1 FROM gudang_lpb WHERE lpb_id = ${id} AND dibaca_pada > ${dibaca.toISOString()}::timestamptz LIMIT 1`);
        if (baru) return;
        await tx.delete(gudangLpb).where(eq(gudangLpb.lpbId, id));
        if (baris.length) await tx.insert(gudangLpb).values(baris.map((b) => ({ ...b, dibacaPada: dibaca })));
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
    await gantiLpb(id, baris, mulai);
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
    const h = await cocokkan(creds, "purchase-invoice", ids, async (d, dibaca) => { const b = barisLpb(d); if (b) await gantiLpb(Number(d.id), b, dibaca); return b !== null; });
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
/** Semua gudang aktif selain gudang utama, sekali semalam (±45 halaman per gudang). Satu gudang yang gagal tidak menahan yang lain; ia dibaca lagi malam berikutnya, dan webhook tetap menyegarkannya. */
export async function bacaStokGudang(creds: AccurateCredentials): Promise<{ gudang: number; barang: number; gagal: number }> {
    const semua = (await daftar(creds, "/warehouse/list.do", { fields: "id,name,suspended" })).filter((g) => g.suspended !== true).map((g) => isi(g, "name")).filter((n) => n && n !== GUDANG_STOK);
    let barang = 0, gagal = 0;
    for (const gudang of semua) try {
        const mulai = new Date().toISOString(), rows = (await daftar(creds, "/item/list-stock.do", { fields: "id,no,quantity", warehouseName: gudang })).filter((r) => typeof r.quantity === "number" && r.quantity !== 0 && isi(r, "no"));
        await db.transaction(async (tx) => {
            await tx.execute(sql`INSERT INTO gudang_stok (gudang, item_no, jumlah, dibaca_pada) SELECT ${gudang}, x.no, x.n, ${mulai}::timestamptz FROM jsonb_to_recordset(${JSON.stringify(rows.map((r) => ({ no: isi(r, "no"), n: r.quantity })))}::jsonb) AS x(no text, n numeric)
                ON CONFLICT (gudang, item_no) DO UPDATE SET jumlah = excluded.jumlah, dibaca_pada = excluded.dibaca_pada WHERE gudang_stok.dibaca_pada <= excluded.dibaca_pada`);
            await tx.execute(sql`DELETE FROM gudang_stok WHERE gudang = ${gudang} AND dibaca_pada < ${mulai}::timestamptz`);
        });
        barang += rows.length;
    } catch (e) { gagal++; console.error(`[gudang] stok ${gudang} gagal dibaca: ${sebabGalat(e)}`); }
    if (semua.length && gagal === semua.length) throw new Error("stok gudang lain tidak bisa dibaca");
    return { gudang: semua.length, barang, gagal };
}

// ---------------------------------------------------------------- yang mengikuti
/** Stok tiap barang di satu gudang menurut Accurate; null = belum terbaca. Gudang lain yang tidak punya baris = nol. */
export const stokSql = (gudang: string, itemNo: ReturnType<typeof sql>) => (gudang === GUDANG_STOK ? sql`(SELECT max(i.quantity) FROM item i WHERE i.no = ${itemNo})` : sql`coalesce((SELECT s.jumlah FROM gudang_stok s WHERE s.gudang = ${gudang} AND s.item_no = ${itemNo}), 0)::float8`);
/** Barang bermasalah yang masih ada di gudang dan sudah masuk stok Accurate: bukan stok layak jual. */
export const masalahSql = (gudang: string, itemNo: ReturnType<typeof sql>) => sql`coalesce((SELECT sum(m.jumlah) FROM gudang_masalah m WHERE m.gudang = ${gudang} AND m.item_no = ${itemNo} AND m.resmi AND m.status IN ('menunggu', 'tidak_layak')), 0)::float8`;
/** Barang layak jual yang sudah datang tetapi belum masuk stok Accurate. */
export const belumResmiSql = (gudang: string, itemNo: ReturnType<typeof sql>) => sql`coalesce((SELECT sum(g.sisa) FROM gudang_isi g WHERE g.gudang = ${gudang} AND g.item_no = ${itemNo} AND NOT g.tutup AND NOT g.resmi), 0)::float8`;

/** Semua stok gudang itu sudah dibaca ulang sesudah catatan ini menjadi stok; sebelum itu salinan stoknya bisa belum memuat barangnya. `gudang` = kolom nama gudang. */
const sudahTerbaca = (gudang: string) => sql`coalesce(gudang_isi.resmi_pada, gudang_isi.pada) < (SELECT max(s.last_sync_timestamp::timestamptz) - interval '10 minutes' FROM sync_state s WHERE s.module = CASE WHEN ${sql.raw(gudang)} = ${GUDANG_STOK} THEN 'item_stock' ELSE 'gudang_stok' END)`;
/**
 * Sisa tiap tanggal kedaluwarsa turun mengikuti stok. Pemotongannya tidak pernah dikembalikan, jadi hanya dilakukan bila pasti: catatan yang baru menunggu stoknya dibaca ulang, kelebihan
 * yang sudah dihitung menunggu dicatat di Accurate, dan barang bermasalah tidak ikut dikurangkan (stoknya turun sendiri begitu dokumennya dibuat).
 */
export async function ikutiStok(gudang?: string, itemNo?: string): Promise<number> {
    const { rows } = await db.execute(sql`SELECT DISTINCT gudang, item_no AS "itemNo" FROM gudang_isi WHERE NOT tutup AND resmi AND sisa > 0 AND ${sudahTerbaca("gudang_isi.gudang")} ${gudang ? sql`AND gudang = ${gudang}` : sql``} ${itemNo ? sql`AND item_no = ${itemNo}` : sql``}`);
    let turun = 0;
    for (const b of rows as { gudang: string; itemNo: string }[]) {
        turun += await db.transaction(async (tx) => {
            await kunciBarang(tx, b.gudang, b.itemNo);
            const no = sql`${b.itemNo}`, { rows: [s] } = await tx.execute(sql`SELECT ${stokSql(b.gudang, no)} AS stok, coalesce((SELECT max(h.selisih) FROM gudang_hitung_barang h JOIN gudang_hitung x ON x.id = h.hitung_id
                WHERE x.gudang = ${b.gudang} AND h.item_no = ${b.itemNo} AND h.status IN ('beda', 'dijelaskan', 'disetujui') AND h.selisih > 0), 0)::float8 AS lebih`);
            const k = s as { stok: number | null; lebih: number };
            if (k.stok === null) return 0;
            const lot = await tx.select({ id: gudangIsi.id, sisa: gudangIsi.sisa, kedaluwarsa: gudangIsi.kedaluwarsa, masuk: gudangIsi.masuk }).from(gudangIsi)
                .where(and(eq(gudangIsi.gudang, b.gudang), eq(gudangIsi.itemNo, b.itemNo), eq(gudangIsi.tutup, false), eq(gudangIsi.resmi, true), sql`${gudangIsi.sisa} > 0`, sudahTerbaca("gudang_isi.gudang")));
            const ubah = susut(lot.map((l) => ({ ...l, sisa: l.sisa! })), k.stok + k.lebih);
            for (const u of ubah) await tx.update(gudangIsi).set({ sisa: u.sisa, tutup: u.sisa === 0 }).where(eq(gudangIsi.id, u.id));
            return ubah.length;
        });
    }
    return turun;
}

type Datang = typeof gudangDatang.$inferSelect;
/** Barang datang yang sudah punya kode Accurate: dicatat sebagai isi gudang dan barang bermasalah. Belum menjadi stok sampai LPB-nya menyebutnya (nilaiLpb). */
export async function catatIsiDatang(tx: Tx, d: Datang, barang: readonly (typeof gudangDatangBarang.$inferSelect)[]): Promise<void> {
    for (const b of barang) {
        if (!b.itemNo) continue;
        const sama = { gudang: d.gudang, itemNo: b.itemNo, rakId: b.rakId, kedaluwarsa: b.kedaluwarsa, batch: b.batch, resmi: false };
        if (b.baik > 0) await tx.insert(gudangIsi).values({ ...sama, jumlah: b.baik, sisa: b.baik, masuk: d.tanggal, sumber: "datang", sumberId: d.id, olehId: d.olehId, olehNama: d.olehNama, pada: d.pada });
        if (b.masalah > 0) await tx.insert(gudangMasalah).values({ ...sama, id: crypto.randomUUID(), jumlah: b.masalah, sebab: b.sebab!, catatan: `Barang datang${d.suratJalan ? `, surat jalan ${d.suratJalan}` : ""}`, datangId: d.id, laporId: d.olehId, laporNama: d.olehNama, laporPada: d.pada });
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
/** `n` dari catatan ini menjadi stok Accurate, atau ditarik kembali; selebihnya tetap seperti semula sebagai catatan sendiri. */
async function ubahResmi(tx: Tx, x: { isi: typeof gudangIsi.$inferSelect } | { masalah: typeof gudangMasalah.$inferSelect }, n: number, resmi: boolean): Promise<void> {
    if ("masalah" in x) {
        const m = x.masalah, tetap = bulat(m.jumlah - n);
        await tx.update(gudangMasalah).set(tetap ? { jumlah: tetap } : { resmi }).where(eq(gudangMasalah.id, m.id));
        if (tetap) await tx.insert(gudangMasalah).values({ ...m, id: crypto.randomUUID(), jumlah: n, resmi });
        return;
    }
    // Yang ditarik kembali dicatat utuh lagi: stok Accurate juga berkurang utuh, termasuk yang sudah terjual.
    const l = x.isi, tetap = bulat(l.jumlah! - n), baru = { jumlah: n, sisa: n, resmi, resmiPada: resmi ? new Date() : null, tutup: false };
    await tx.update(gudangIsi).set(tetap ? { jumlah: tetap, sisa: Math.min(l.sisa!, tetap) } : baru).where(eq(gudangIsi.id, l.id));
    if (tetap) await tx.insert(gudangIsi).values({ ...l, id: undefined, kirimId: null, ...baru });
}
/**
 * Keadaan barang datang menurut LPB-nya sekarang; dihitung ulang tiap LPB itu berubah. Yang masuk stok Accurate hanya sebanyak yang tertulis di LPB: yang baik dulu, lalu yang bermasalah.
 * LPB yang dihapus (atau pindah gudang) = menunggu LPB lagi. Yang sudah diselesaikan tetap selesai, dan barangnya yang tidak ada di LPB tidak dihitung lagi sebagai isi gudang.
 */
export async function nilaiLpb(tx: Tx, d: Datang): Promise<StatusDatang> {
    const barang = await tx.select().from(gudangDatangBarang).where(eq(gudangDatangBarang.datangId, d.id)), lpb = d.lpbId === null ? [] : await tx.select().from(gudangLpb).where(and(eq(gudangLpb.lpbId, d.lpbId), eq(gudangLpb.gudang, d.gudang)));
    const tuntas = d.status === "tuntas" && (lpb.length > 0 || d.lpbId === null), status: StatusDatang = tuntas ? "tuntas" : !lpb.length ? "tunggu" : lpbCocok(bandingLpb(barang, lpb)) ? "cocok" : "beda";
    await tx.update(gudangDatang).set({ status, lpbId: lpb[0]?.lpbId ?? null, lpbNo: lpb[0]?.nomor ?? null, ...(!tuntas && { penyebab: null, tuntasCatatan: null, tuntasNama: null, tuntasPada: null }) }).where(eq(gudangDatang.id, d.id));
    for (const no of [...new Set(barang.flatMap((b) => (b.itemNo ? [b.itemNo] : [])))].sort()) {
        await kunciBarang(tx, d.gudang, no);
        const isiRows = (await tx.select().from(gudangIsi).where(and(eq(gudangIsi.sumberId, d.id), eq(gudangIsi.itemNo, no))).orderBy(gudangIsi.id)).map((x) => ({ isi: x, n: x.jumlah!, resmi: x.resmi, buka: true }));
        const masalahRows = (await tx.select().from(gudangMasalah).where(and(eq(gudangMasalah.datangId, d.id), eq(gudangMasalah.itemNo, no), ne(gudangMasalah.status, "layak"))).orderBy(gudangMasalah.laporPada, gudangMasalah.id)).map((x) => ({ masalah: x, n: x.jumlah, resmi: x.resmi, buka: x.status !== "selesai" }));
        const semua = [...isiRows, ...masalahRows], sudah = semua.reduce((t, x) => t + (x.resmi ? x.n : 0), 0), tambah = bulat(lpb.reduce((t, l) => t + (l.itemNo === no ? l.jumlah : 0), 0) - sudah), naik = tambah > 0;
        let sisa = Math.abs(tambah);
        for (const x of (naik ? semua : semua.reverse()).filter((y) => y.buka && y.resmi !== naik)) {
            if (sisa <= 0) break;
            const n = Math.min(sisa, x.n);
            await ubahResmi(tx, x, n, naik);
            sisa = bulat(sisa - n);
        }
    }
    await tx.update(gudangIsi).set({ tutup: tuntas }).where(and(eq(gudangIsi.sumberId, d.id), eq(gudangIsi.resmi, false)));
    if (d.status !== status && d.status !== "tunggu") await tulisJejak(tx, "gudang_datang", d.id, "lpb_berubah", { id: "sistem", nama: "Otomatis" }, { dari: d.status, ke: status, lpb: d.lpbNo, penyebab: d.penyebab, tuntas: d.tuntasCatatan });
    return status;
}
export type LpbRingkas = { lpbId: number; nomor: string; tanggal: string; pemasok: string; po: string; barang: { itemNo: string; nama: string; jumlah: number }[] };
/** LPB di gudang ini yang belum dipasangkan, sekitar tanggal barang datang. */
export async function lpbSekitar(gudang: string, tanggal: string, x: Pick<Tx, "execute"> = db): Promise<LpbRingkas[]> {
    const { rows } = await x.execute(sql`SELECT l.lpb_id::float8 AS "lpbId", max(l.nomor) AS nomor, max(l.tanggal)::text AS tanggal, max(l.pemasok) AS pemasok, coalesce(string_agg(DISTINCT nullif(l.po, ''), ', '), '') AS po,
            jsonb_agg(jsonb_build_object('itemNo', l.item_no, 'nama', l.nama, 'jumlah', l.jumlah) ORDER BY l.baris_id) AS barang
        FROM gudang_lpb l WHERE l.gudang = ${gudang} AND l.tanggal BETWEEN ${tambahHari(tanggal, -7)}::date AND ${tambahHari(tanggal, 14)}::date AND NOT EXISTS (SELECT 1 FROM gudang_datang d WHERE d.lpb_id = l.lpb_id)
        GROUP BY l.lpb_id ORDER BY abs(max(l.tanggal) - ${tanggal}::date), max(l.nomor)`);
    return rows as unknown as LpbRingkas[];
}
/** Barang datang yang menunggu LPB dipasangkan bila tepat satu LPB sama persis. Yang berbeda dipasangkan orang. */
export async function ikutiLpb(hanya?: string): Promise<number> {
    const tunggu = await db.select({ id: gudangDatang.id }).from(gudangDatang).where(and(eq(gudangDatang.status, "tunggu"), hanya ? eq(gudangDatang.id, hanya) : undefined)).orderBy(gudangDatang.pada);
    let n = 0;
    for (const { id } of tunggu) n += await db.transaction(async (tx) => {
        await kunciDatang(tx);
        const [d] = await tx.select().from(gudangDatang).where(and(eq(gudangDatang.id, id), eq(gudangDatang.status, "tunggu"))).for("update");
        if (!d) return 0;
        const barang = await tx.select().from(gudangDatangBarang).where(eq(gudangDatangBarang.datangId, id)), l = pilihLpb(barang, await lpbSekitar(d.gudang, d.tanggal, tx));
        if (!l) return 0;
        await nilaiLpb(tx, { ...d, lpbId: l.lpbId });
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
        const buka = await tx.select().from(gudangMasalah).where(and(eq(gudangMasalah.gudang, b.gudang), eq(gudangMasalah.itemNo, b.itemNo), eq(gudangMasalah.status, "tidak_layak"), eq(gudangMasalah.tujuan, tujuan), eq(gudangMasalah.resmi, true),
            sql`(${gudangMasalah.laporPada} AT TIME ZONE 'Asia/Makassar')::date <= ${tanggal}::date`)).orderBy(gudangMasalah.laporPada, gudangMasalah.id);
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
    const { rows: [r] } = await db.execute(sql`SELECT (min(lapor_pada) AT TIME ZONE 'Asia/Makassar')::date::text AS t FROM gudang_masalah WHERE status = 'tidak_layak' AND tujuan = ${tujuan} AND resmi`);
    return r.t as string | null;
}
/** Retur Pembelian yang baru disimpan di Accurate menutup barang bermasalah yang dikembalikan ke principal. */
export async function segarkanReturBeli(id: number, dihapus: boolean, creds: AccurateCredentials): Promise<{ kind: "retur-beli"; id: number; code: string }> {
    if (dihapus || !await masalahSejak("kembali")) return { kind: "retur-beli", id, code: dihapus ? "dihapus" : "tidak ditunggu" };
    return { kind: "retur-beli", id, code: `${(await tutupReturBeli(await bacaDokumen(creds, "purchase-return", id))).length} barang ditutup` };
}
export const tutupReturBeli = async (d: Obj) => { const nomor = isi(d, "number"), tanggal = iso(d.transDate); return nomor && tanggal ? tutupKeluar("kembali", nomor, tanggal, keluarDokumen(d, "purchase-return")) : []; };
