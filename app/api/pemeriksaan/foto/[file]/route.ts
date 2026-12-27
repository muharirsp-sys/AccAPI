/*
 * Tujuan: Sajikan foto bukti temuan dan pemeriksaan kepada yang boleh melihat catatannya. Caller: app/(dashboard)/pemeriksaan.
 * Dependensi: lib/periksa/{lihat,masuk}, lib/pengiriman/foto, lib/rbac/resolve. Main Functions: GET. Side Effects: baca berkas dan DB.
 */
import { NextResponse } from "next/server";
import { bacaFoto, namaFotoSah } from "@/lib/pengiriman/foto";
import { fotoTerbuka } from "@/lib/periksa/lihat";
import { masukPeriksa } from "@/lib/periksa/masuk";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
const tidakAda = () => NextResponse.json({ error: "Foto tidak ditemukan." }, { status: 404 });

export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
    const { response, a } = masukPeriksa(await resolveRequestPermissions(req));
    if (response) return response;
    const { file } = await params;
    if (!namaFotoSah(file)) return tidakAda();
    try {
        const isi = await fotoTerbuka(file, a) ? await bacaFoto(file) : null;
        return isi ? new NextResponse(new Uint8Array(isi), { headers: { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "private, max-age=3600" } }) : tidakAda();
    } catch (e) { console.error("[periksa] foto", sebabGalat(e)); return NextResponse.json({ error: "Foto gagal dibaca." }, { status: 500 }); }
}
