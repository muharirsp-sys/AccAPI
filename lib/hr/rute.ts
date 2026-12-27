/*
 * Tujuan: Membaca kiriman dan menyusun jawaban untuk rute Karyawan dan Halaman Saya. Caller: app/api/{karyawan,saya}. Dependensi: lib/kasir/bukti (batas ukuran badan), ./orang (MAKS_BERKAS).
 * Main Functions: galat, jawab, bacaKiriman, kirimBerkas. Side Effects: tidak ada.
 */
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { hrBerkasIsi } from "@/db/schema";
import { db } from "@/lib/db";
import { BadanTerlaluBesar, bacaBadanTerbatas } from "@/lib/kasir/bukti";
import type { Isian } from "./dasar";
import { MAKS_BERKAS, type BerkasMasuk } from "./orang";

export const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
export const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
export async function bacaKiriman(req: Request): Promise<{ b: Isian; berkas: BerkasMasuk | null } | Response> {
    const bentuk = req.headers.get("content-type") ?? "", salah = () => galat(400, "Kiriman tidak terbaca. Muat ulang layar.");
    // Karakter kosong (NUL) tidak bisa disimpan Postgres.
    const urai = (t: string) => { const b = t.includes("\\u0000") ? null : JSON.parse(t) as Isian | null; return b && typeof b === "object" && !Array.isArray(b) ? b : null; };
    try {
        if (!bentuk.startsWith("multipart/form-data")) { const b = urai(new TextDecoder().decode(await bacaBadanTerbatas(req, 500_000))); return b ? { b, berkas: null } : salah(); }
        const fd = await new Response(await bacaBadanTerbatas(req, MAKS_BERKAS + 200_000) as BodyInit, { headers: { "content-type": bentuk } }).formData(), data = fd.get("data"), f = fd.get("berkas"), b = typeof data === "string" ? urai(data) : null;
        if (!b) return salah();
        return { b, berkas: f instanceof File && f.size > 0 ? { nama: f.name, isi: Buffer.from(await f.arrayBuffer()) } : null };
    } catch (e) { return e instanceof BadanTerlaluBesar ? galat(413, "Berkasnya terlalu besar. Paling besar 8 MB.") : salah(); }
}
/** Berkas dikirim apa adanya dengan tipe yang sudah diperiksa saat disimpan; tidak pernah dijalankan sebagai halaman. */
export async function kirimBerkas(isiId: string): Promise<Response | null> {
    const [x] = await db.select().from(hrBerkasIsi).where(eq(hrBerkasIsi.id, isiId));
    return x ? new Response(new Uint8Array(x.isi), { headers: { "content-type": x.tipe, "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(x.nama)}`, "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "private, no-store" } }) : null;
}
