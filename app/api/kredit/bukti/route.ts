/*
 * Tujuan: Foto atau PDF bukti bayar satu pengajuan kredit (owner Q1063). GET ?id=<kredit_periksa.id>: hanya untuk akun yang boleh membuka pengajuannya; nama berkasnya tidak pernah dari input.
 * Caller: app/(dashboard)/kredit. Dependensi: lib/kredit/db (berkasBukti), lib/kasir/bukti. Main Functions: GET. Side Effects: baca berkas dari volume data.
 */
import { NextResponse } from "next/server";
import { MIME_BUKTI, bacaBukti } from "@/lib/kasir/bukti";
import { berkasBukti } from "@/lib/kredit/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    const id = Number(new URL(req.url).searchParams.get("id")), u = gate.session.user, tidakAda = () => NextResponse.json({ ok: false, kode: "TIDAK_ADA", error: "Bukti tidak ditemukan." }, { status: 404 });
    if (!Number.isSafeInteger(id) || id <= 0) return tidakAda();
    try {
        const f = await bacaBukti(await berkasBukti(id, { id: u.id, nama: u.name ?? u.id, izin: gate.perms as ReadonlySet<string> }));
        return f ? new NextResponse(new Uint8Array(f.isi), { headers: { "content-type": MIME_BUKTI[f.jenis], "content-disposition": `${f.jenis === "pdf" ? "attachment" : "inline"}; filename="bukti-${id}.${f.jenis}"`, "x-content-type-options": "nosniff",
            "content-security-policy": "sandbox", "cache-control": "private, no-store" } }) : tidakAda();
    } catch (e) { console.error("[kredit] bukti", sebabGalat(e)); return NextResponse.json({ ok: false, kode: "GAGAL", error: "Bukti gagal dibaca. Coba lagi." }, { status: 500 }); }
}
