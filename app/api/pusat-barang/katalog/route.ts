/*
 * Tujuan: Unggah berkas katalog dan hubungan produk (P1.2, owner Q1157-Q1158) sebagai usulan; yang sudah diputus BD tidak ditimpa.
 * Caller: app/(dashboard)/pusat-barang/Katalog. Dependensi: lib/pusat-barang/{katalog,db}, lib/rbac/resolve (izin pusat_barang.relasi). Main Functions: POST (FormData `file`).
 * Side Effects: tulis barang_katalog, barang_relasi, barang_log. Berkasnya sendiri tidak disimpan.
 */
import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac/resolve";
import { IZIN_PB } from "@/lib/pusat-barang/aturan";
import { imporKatalog } from "@/lib/pusat-barang/db";
import { bacaKatalog, type IsiKatalog } from "@/lib/pusat-barang/katalog";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
const MAKS = 15 * 1024 * 1024;
const galat = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status });

export async function POST(req: Request) {
    const gate = await requirePermission(req, IZIN_PB.relasi);
    if (gate.response) return gate.response;
    const file = (await req.formData().catch(() => null))?.get("file");
    if (!(file instanceof File) || !file.size) return galat(400, "Pilih berkas Excel katalognya dulu.");
    if (file.size > MAKS) return galat(413, "Berkas terlalu besar (paling banyak 15 MB).");
    let isi: IsiKatalog;
    try { isi = bacaKatalog(await file.arrayBuffer()); } catch (e) { return galat(400, e instanceof Error && e.message.startsWith("Lembar ") ? e.message : "Berkas ini bukan Excel yang bisa dibaca."); }
    if (!isi.barang.length && !isi.hubungan.length) return galat(400, "Tidak ada baris yang bisa dibaca dari berkas ini.");
    try {
        const u = gate.session.user;
        return NextResponse.json({ ok: true, ...await imporKatalog(isi, { id: u.id, nama: u.name ?? u.id }), lewat: isi.lewat });
    } catch (e) { console.error("[pusat-barang] impor katalog", sebabGalat(e)); return galat(500, "Katalog belum tersimpan. Tidak ada baris yang masuk."); }
}
