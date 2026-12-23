/*
 * Tujuan: Penilaian dan laporan jawaban SuPer AI (P1.3, owner Q884, Q898). POST = kirim (semua akun, atas namanya sendiri); GET dan PATCH { id, hasil } = pemeriksaan laporan (super_ai.panduan).
 * Caller: components/super-ai/Percakapan.tsx, app/(dashboard)/super-ai/Panduan.tsx. Dependensi: lib/super-ai/{akun,db}. Main Functions: GET, POST, PATCH. Side Effects: super_ai_umpan.
 */
import { NextResponse } from "next/server";
import { akunSuperAi } from "@/lib/super-ai/akun";
import { IZIN_SUPER_AI } from "@/lib/super-ai/aturan";
import { daftarUmpan, kirimUmpan, tutupUmpan } from "@/lib/super-ai/db";
import { sebabGalat } from "@/lib/sebab-galat";

const tolak = (status: number, error: string) => NextResponse.json({ error }, { status }), LARANG = "Laporan jawaban hanya untuk penanggung jawab panduan.";
export async function GET(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    if (!akun.izin.has(IZIN_SUPER_AI.panduan)) return tolak(403, LARANG);
    try { return NextResponse.json({ ok: true, rows: await daftarUmpan(akun) }); } catch (e) { console.error("[super-ai] umpan", sebabGalat(e)); return tolak(500, "Laporan gagal dimuat."); }
}
export async function POST(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    try { const h = await kirimUmpan(akun, b ?? {}); return "galat" in h ? tolak(h.galat.status, h.galat.error) : NextResponse.json({ ok: true }); }
    catch (e) { console.error("[super-ai] umpan", sebabGalat(e)); return tolak(500, "Penilaian gagal disimpan. Coba lagi."); }
}
export async function PATCH(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    if (!akun.izin.has(IZIN_SUPER_AI.panduan)) return tolak(403, LARANG);
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!Number.isSafeInteger(b?.id)) return tolak(400, "Laporan tidak dikenal.");
    try { const h = await tutupUmpan(akun, b!.id as number, b!.hasil); return "galat" in h ? tolak(h.galat.status, h.galat.error) : NextResponse.json({ ok: true }); }
    catch (e) { console.error("[super-ai] umpan", sebabGalat(e)); return tolak(500, "Laporan gagal ditutup. Coba lagi."); }
}
