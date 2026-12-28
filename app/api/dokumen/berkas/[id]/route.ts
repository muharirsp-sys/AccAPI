/*
 * Tujuan: Membuka berkas asli dokumen dan bukti pemasok. Caller: app/(dashboard)/{dokumen,pemasok,saya}. Dependensi: lib/dokumen/{db,lihat}, lib/pemasok/db (hakPemasok), lib/rbac/resolve. Izin: mengikuti dokumennya (lib/dokumen/lihat bolehBerkasDokumen).
 * Main Functions: GET. Side Effects: hanya SELECT. Dikirim dengan tipe yang sudah diperiksa saat disimpan; Word dan Excel selalu diunduh, tidak dibuka sebagai halaman.
 */
import { eq } from "drizzle-orm";
import { dokumenBerkas } from "@/db/schema";
import { db } from "@/lib/db";
import { akunDokumen } from "@/lib/dokumen/db";
import { bolehBerkasDokumen } from "@/lib/dokumen/lihat";
import { id as idSah } from "@/lib/gudang/aturan";
import { galat } from "@/lib/hr/rute";
import { hakPemasok } from "@/lib/pemasok/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const id = idSah((await params).id), p = hakPemasok(gate.perms), [x] = id && await bolehBerkasDokumen(id, await akunDokumen(gate.session, gate.perms), p.kelola || p.sahkan) ? await db.select().from(dokumenBerkas).where(eq(dokumenBerkas.id, id)) : [];
        const cara = x && /^(image\/|application\/pdf)/.test(x.tipe) ? "inline" : "attachment";
        return x ? new Response(new Uint8Array(x.isi), { headers: { "content-type": x.tipe, "content-disposition": `${cara}; filename*=UTF-8''${encodeURIComponent(x.nama)}`, "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "private, no-store" } }) : galat(404, "Berkas itu tidak ditemukan.");
    } catch (e) { console.error("[dokumen] berkas", sebabGalat(e)); return galat(500, "Berkasnya gagal dibaca. Coba lagi."); }
}
