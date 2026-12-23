/*
 * Tujuan: SOP yang dipakai SuPer AI (P1.3, owner Q425, Q745-Q750). GET = SOP yang berlaku (semua akun), ditambah semua versi untuk pemegang super_ai.panduan. POST = simpan draf;
 *   PATCH { id, aksi: "terbit"|"cabut", dilihat } = sahkan draf yang baru dibaca, atau cabut.
 * Caller: app/(dashboard)/super-ai/Panduan.tsx. Dependensi: lib/super-ai/{akun,db}. Main Functions: GET, POST, PATCH. Side Effects: super_ai_panduan, kontrol_audit_log.
 */
import { NextResponse } from "next/server";
import { akunSuperAi } from "@/lib/super-ai/akun";
import { IZIN_SUPER_AI } from "@/lib/super-ai/aturan";
import { daftarPanduan, panduanBerlaku, putuskanPanduan, simpanPanduan } from "@/lib/super-ai/db";
import { sebabGalat } from "@/lib/sebab-galat";

const tolak = (status: number, error: string) => NextResponse.json({ error }, { status }), LARANG = "Menulis dan mengesahkan SOP hanya untuk penanggung jawab panduan.";
export async function GET(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    try {
        const kelola = akun.izin.has(IZIN_SUPER_AI.panduan), [berlaku, semua] = await Promise.all([panduanBerlaku(), kelola ? daftarPanduan() : null]);
        return NextResponse.json({ ok: true, berlaku: berlaku.map((a) => ({ id: a.id, judul: a.judul, isi: a.isi, sumber: a.sumber })), semua });
    } catch (e) { console.error("[super-ai] panduan", sebabGalat(e)); return tolak(500, "SOP gagal dimuat."); }
}
export async function POST(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    if (!akun.izin.has(IZIN_SUPER_AI.panduan)) return tolak(403, LARANG);
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    try { const h = await simpanPanduan(akun, b ?? {}); return "galat" in h ? tolak(h.galat.status, h.galat.error) : NextResponse.json({ ok: true, ...h }); }
    catch (e) { console.error("[super-ai] panduan", sebabGalat(e)); return tolak(500, "SOP gagal disimpan. Coba lagi."); }
}
export async function PATCH(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    if (!akun.izin.has(IZIN_SUPER_AI.panduan)) return tolak(403, LARANG);
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!Number.isSafeInteger(b?.id) || (b?.aksi !== "terbit" && b?.aksi !== "cabut")) return tolak(400, "Tindakan tidak dikenal.");
    try { const h = await putuskanPanduan(akun, b.id as number, b.aksi, b.dilihat); return "galat" in h ? tolak(h.galat.status, h.galat.error) : NextResponse.json({ ok: true }); }
    catch (e) { console.error("[super-ai] panduan", sebabGalat(e)); return tolak(500, "SOP gagal diputuskan. Coba lagi."); }
}
