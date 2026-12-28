/*
 * Tujuan: Pusat pengelolaan SuPer AI (P1.3, owner Q697, Q702, Q909, Q911, Q950). GET = kuota, pemakaian, dan sebab panggilan yang tidak jadi; POST { fitur, aktif } atau
 *   { total, hari, mulai, batasAkun, saldo? } = ubah sakelar atau kuota. Hanya angka per fitur dan per peran, tanpa isi percakapan (Q439).
 * Caller: app/(dashboard)/super-ai/Pemakaian.tsx. Dependensi: lib/super-ai/{akun,db}. Izin: super_ai.kelola. Main Functions: GET, POST. Side Effects: app_setting 'super_ai', kontrol_audit_log.
 */
import { NextResponse } from "next/server";
import { akunSuperAi } from "@/lib/super-ai/akun";
import { IZIN_SUPER_AI } from "@/lib/super-ai/aturan";
import { ringkasPemakaian, simpanSetelan } from "@/lib/super-ai/db";
import { sebabGalat } from "@/lib/sebab-galat";

const tolak = (status: number, error: string) => NextResponse.json({ error }, { status }), LARANG = "Pengelolaan SuPer AI hanya untuk pemegang izinnya.";
export async function GET(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    if (!akun.izin.has(IZIN_SUPER_AI.kelola)) return tolak(403, LARANG);
    try { return NextResponse.json({ ok: true, ...await ringkasPemakaian() }); } catch (e) { console.error("[super-ai] pemakaian", sebabGalat(e)); return tolak(500, "Pemakaian gagal dimuat."); }
}
export async function POST(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    if (!akun.izin.has(IZIN_SUPER_AI.kelola)) return tolak(403, LARANG);
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    try { const h = await simpanSetelan(b ?? {}, akun); return "galat" in h ? tolak(h.galat.status, h.galat.error) : NextResponse.json({ ok: true }); }
    catch (e) { console.error("[super-ai] setelan", sebabGalat(e)); return tolak(500, "Setelan gagal disimpan. Coba lagi."); }
}
