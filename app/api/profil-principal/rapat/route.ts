/*
 * Tujuan: Unduh bahan rapat principal sebagai PowerPoint (owner Q254). GET ?code=&slide=ringkas,target,... Slide yang memuat hal internal hanya ikut bila kodenya diminta dan akunnya berizin angka.
 * Caller: app/(dashboard)/profil-principal (Rapat). Dependensi: lib/profil-principal/{masuk,rapat}. Main Functions: GET. Side Effects: DB read.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { teks } from "@/lib/gudang/aturan";
import { masukProfil } from "@/lib/profil-principal/masuk";
import { berkasRapat, susunRapat } from "@/lib/profil-principal/rapat";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
    try {
        const { response, hak } = masukProfil(await resolveRequestPermissions(req));
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday(), r = await susunRapat(teks(q.get("code"), 20), hariIni, hak);
        if (!r) return NextResponse.json({ error: "Principalnya tidak ditemukan, atau belum punya barang di Accurate." }, { status: 404 });
        const isi = berkasRapat(r, (q.get("slide") ?? "").split(","), hariIni);
        if (!isi) return NextResponse.json({ error: "Pilih minimal satu slide." }, { status: 400 });
        return new Response(new Uint8Array(isi), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation", "Content-Disposition": `attachment; filename="Rapat-${r.code.replace(/[^A-Za-z0-9-]+/g, "-")}-${hariIni}.pptx"`, "Cache-Control": "private, no-store" } });
    } catch (e) { console.error("[profil principal] rapat", sebabGalat(e)); return NextResponse.json({ error: "Bahan rapatnya gagal disusun. Coba lagi." }, { status: 500 }); }
}
