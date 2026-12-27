/*
 * Tujuan: Membuka foto atau nota Urusan Umum. Caller: app/(dashboard)/{umum,saya}. Dependensi: lib/umum/{dasar,lihat}, lib/rbac/resolve. Izin: IZIN_UMUM, pengunggahnya, atau penerima dan pemegang barangnya (lib/umum/lihat bolehBerkas).
 * Main Functions: GET. Side Effects: hanya SELECT. Berkas dikirim dengan tipe yang sudah diperiksa saat disimpan; tidak pernah dijalankan sebagai halaman.
 */
import { eq } from "drizzle-orm";
import { umumBerkas } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah } from "@/lib/gudang/aturan";
import { galat } from "@/lib/hr/rute";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { akunUmum } from "@/lib/umum/dasar";
import { bolehBerkas } from "@/lib/umum/lihat";

export const runtime = "nodejs";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const id = idSah((await params).id), [x] = id && await bolehBerkas(id, await akunUmum(gate.session, gate.perms)) ? await db.select().from(umumBerkas).where(eq(umumBerkas.id, id)) : [];
        return x ? new Response(new Uint8Array(x.isi), { headers: { "content-type": x.tipe, "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(x.nama)}`, "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "private, no-store" } }) : galat(404, "Berkas itu tidak ditemukan.");
    } catch (e) { console.error("[umum] berkas", sebabGalat(e)); return galat(500, "Berkasnya gagal dibaca. Coba lagi."); }
}
