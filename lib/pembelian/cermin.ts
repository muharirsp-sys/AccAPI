/*
 * Tujuan: Salinan PO Accurate yang belum selesai (owner Q466): barang yang masih ditunggu, dan PO lama yang perlu ditutup di Accurate. LPB dan harganya ada di lib/gudang/cermin.
 * Caller: app/api/webhook/accurate/route.ts (segarkanPo), lib/gudang/jadwal (cocokkanPo). Uji: ./cermin.test.ts, ./pembelian-pg.test.ts. Dependensi: lib/accurate-baca, lib/gudang/cermin (bacaDokumen, iso).
 * Main Functions: barisPo, segarkanPo, cocokkanPo. Side Effects: HTTP GET Accurate; tulis beli_po. Tidak menulis ke Accurate.
 */
import { sql } from "drizzle-orm";
import { beliPo } from "@/db/schema";
import { daftar, type Obj } from "@/lib/accurate-baca";
import { db } from "@/lib/db";
import { bulat } from "@/lib/gudang/aturan";
import { bacaDokumen, iso } from "@/lib/gudang/cermin";
import { sebabGalat } from "@/lib/sebab-galat";
import type { AccurateCredentials } from "@/lib/sync";
import type { BarisPo } from "./aturan";

/** Status PO yang barangnya masih ditunggu (bentuk nyata 26 Des 2026: WAITING = sebagian diproses, ONPROCESS = menunggu diproses). */
const TERBUKA = ["WAITING", "ONPROCESS"];
type Po = Omit<typeof beliPo.$inferInsert, "dibacaPada">;
const huruf = (o: unknown, k: string) => String((o as Obj | null)?.[k] ?? "").trim();
/** detail.do PO -> barang yang masih ditunggu, satuan terkecil. "selesai" = tidak ada lagi yang ditunggu. null = bentuknya tidak dikenal. */
export function barisPo(d: Obj): Po | "selesai" | null {
    const id = Number(d.id), nomor = huruf(d, "number"), tanggal = iso(d.transDate), status = huruf(d, "status");
    if (!(id > 0) || !nomor || !tanggal || !status || !Array.isArray(d.detailItem)) return null;
    if (!TERBUKA.includes(status)) return "selesai";
    const barang: BarisPo[] = [];
    for (const L of d.detailItem as Obj[]) {
        const itemNo = huruf(L.item, "no"), jumlah = typeof L.quantityDefault === "number" ? L.quantityDefault : null;
        if (!itemNo || jumlah === null || typeof L.remainingQuantity !== "number") return null;
        barang.push({ itemNo, nama: huruf(L.item, "name") || huruf(L, "detailName") || itemNo, jumlah: bulat(jumlah), sisa: L.closed === true || L.manualClosed === true ? 0 : Math.max(0, bulat(L.remainingQuantity)) });
    }
    return barang.some((b) => b.sisa > 0) ? { id, nomor, tanggal, pemasok: huruf(d.vendor, "name"), status, keterangan: huruf(d, "description").slice(0, 300), barang } : "selesai";
}
async function simpan(id: number, p: Po | "selesai", dibaca: Date): Promise<void> {
    if (p === "selesai") { await db.execute(sql`DELETE FROM beli_po WHERE id = ${id} AND dibaca_pada <= ${dibaca.toISOString()}::timestamptz`); return; }
    await db.insert(beliPo).values({ ...p, dibacaPada: dibaca }).onConflictDoUpdate({ target: beliPo.id, set: { ...p, dibacaPada: dibaca }, setWhere: sql`${beliPo.dibacaPada} <= ${dibaca.toISOString()}::timestamptz` });
}
/** Satu PO dari webhook. Gagal = pencocokan terjadwal yang mengisi. */
export async function segarkanPo(id: number, dihapus: boolean, creds: AccurateCredentials): Promise<{ kind: "po"; id: number; code: string }> {
    const mulai = new Date(), d = dihapus ? null : await bacaDokumen(creds, "purchase-order", id), p = d ? barisPo(d) : "selesai";
    if (!p) throw new Error(`PO ${id}: bentuk tidak dikenal`);
    await simpan(id, p, mulai);
    return { kind: "po", id, code: d ? huruf(d, "number") : "dihapus" };
}
/** Semua PO yang belum selesai dibaca ulang; yang tidak lagi terbuka dibuang dari salinan. Yang gagal dibaca dibiarkan seperti semula. */
export async function cocokkanPo(creds: AccurateCredentials): Promise<{ dokumen: number; gagal: number }> {
    const mulai = new Date(), ids = (await daftar(creds, "/purchase-order/list.do", { fields: "id,number,status", "filter.status.op": "EQUAL", ...Object.fromEntries(TERBUKA.map((s, i) => [`filter.status.val[${i}]`, s])) }))
        .filter((r) => TERBUKA.includes(huruf(r, "status"))).map((r) => Number(r.id));
    let gagal = 0;
    for (const id of ids) {
        const dibaca = new Date();
        try { const p = barisPo(await bacaDokumen(creds, "purchase-order", id)); if (!p) throw new Error("bentuk tidak dikenal"); await simpan(id, p, dibaca); }
        catch (e) { gagal++; console.error(`[pembelian] PO ${id} gagal dibaca: ${sebabGalat(e)}`); }
    }
    await db.execute(sql`DELETE FROM beli_po WHERE dibaca_pada < ${mulai.toISOString()}::timestamptz AND NOT (id = ANY(${sql.param(ids)}::bigint[]))`);
    return { dokumen: ids.length, gagal };
}
