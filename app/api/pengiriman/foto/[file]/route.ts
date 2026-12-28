/*
 * Tujuan: Sajikan foto bukti pengiriman atau pengambilan retur kepada yang berhak: petugas pengiriman, Admin retur (foto pengambilan retur menurut cakupan Sales-nya), dan driver yang mencatatnya.
 * Caller: layar /pengiriman, /pengiriman/jalan, /retur. Dependensi: lib/pengiriman/{db,foto}, lib/rbac/resolve. Main Functions: GET. Side Effects: baca berkas dan DB.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { bolehFoto } from "@/lib/pengiriman/db";
import { bacaFoto, namaFotoSah } from "@/lib/pengiriman/foto";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
const tidakAda = () => NextResponse.json({ ok: false, error: "Foto tidak ditemukan. Foto bukti disimpan 120 hari." }, { status: 404 });

export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    const { file } = await params, izin = gate.perms as ReadonlySet<string>;
    if (!namaFotoSah(file)) return tidakAda();
    try {
        const kode = izin.has("form_kontrol.manage") ? (await resolveScope(gate.session)).allowedSalesCodes : [];
        if (kode !== null && !await bolehFoto(file, { id: gate.session.user.id, nama: "", izin }, kode)) return tidakAda();
        const isi = await bacaFoto(file);
        return isi ? new NextResponse(new Uint8Array(isi), { headers: { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "private, max-age=3600" } }) : tidakAda();
    } catch (e) { console.error("[pengiriman] foto", sebabGalat(e)); return NextResponse.json({ ok: false, error: "Foto gagal dibaca." }, { status: 500 }); }
}
