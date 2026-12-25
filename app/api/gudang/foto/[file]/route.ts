/*
 * Tujuan: Sajikan foto barang bermasalah kepada yang punya izin gudang; hanya foto yang memang terikat ke catatan gudang. Caller: app/(dashboard)/gudang.
 * Dependensi: lib/gudang/db, lib/pengiriman/foto, lib/rbac/resolve. Main Functions: GET. Side Effects: baca berkas dan DB.
 */
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { akunGudang, baris } from "@/lib/gudang/db";
import { bacaFoto, namaFotoSah } from "@/lib/pengiriman/foto";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
const tidakAda = () => NextResponse.json({ error: "Foto tidak ditemukan. Foto bukti disimpan 120 hari." }, { status: 404 });

export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    const { file } = await params;
    if (!akunGudang(gate.session, gate.perms) || !namaFotoSah(file)) return tidakAda();
    try {
        const [ada] = await baris(sql`SELECT 1 FROM gudang_masalah WHERE foto = ${file}`), isi = ada ? await bacaFoto(file) : null;
        return isi ? new NextResponse(new Uint8Array(isi), { headers: { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "private, max-age=3600" } }) : tidakAda();
    } catch (e) { console.error("[gudang] foto", sebabGalat(e)); return NextResponse.json({ error: "Foto gagal dibaca." }, { status: 500 }); }
}
