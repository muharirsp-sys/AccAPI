/*
 * Tujuan: Ingatan SuPer AI milik akun itu sendiri (P1.3, owner Q17, Q20, Q887). POST { kunci, nilai, abaikan? } = simpan preferensi yang sudah dikonfirmasi, atau abaikan usulannya.
 *   DELETE ?preferensi=<kunci>|semua atau ?percakapan=<id>|semua.
 * Caller: components/super-ai/{Percakapan,Ingatan}.tsx. Dependensi: lib/super-ai/{akun,db}. Izin: cukup sesi, hanya data akun sendiri. Main Functions: POST, DELETE.
 * Side Effects: super_ai_preferensi, super_ai_percakapan (hapus permanen, dikonfirmasi di layar).
 */
import { NextResponse } from "next/server";
import { akunSuperAi } from "@/lib/super-ai/akun";
import { hapusPercakapan, hapusPreferensi, simpanPreferensi } from "@/lib/super-ai/db";
import { sebabGalat } from "@/lib/sebab-galat";

const gagal = (e: unknown) => { console.error("[super-ai] ingatan", sebabGalat(e)); return NextResponse.json({ error: "Perubahan gagal disimpan. Coba lagi." }, { status: 500 }); };
export async function POST(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    try {
        const h = await simpanPreferensi(akun, b?.kunci, b?.nilai, b?.abaikan === true ? "diabaikan" : "aktif");
        return "galat" in h ? NextResponse.json({ error: h.galat.error }, { status: h.galat.status }) : NextResponse.json({ ok: true });
    } catch (e) { return gagal(e); }
}
export async function DELETE(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    const q = new URL(req.url).searchParams, preferensi = q.get("preferensi"), percakapan = q.get("percakapan");
    if ((preferensi === null) === (percakapan === null)) return NextResponse.json({ error: "Pilih apa yang dihapus." }, { status: 400 });
    try {
        const n = preferensi !== null ? await hapusPreferensi(akun, preferensi === "semua" ? null : preferensi) : await hapusPercakapan(akun, percakapan === "semua" ? null : percakapan);
        return NextResponse.json({ ok: true, terhapus: n });
    } catch (e) { return gagal(e); }
}
