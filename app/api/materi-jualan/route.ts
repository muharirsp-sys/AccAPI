/*
 * Tujuan: Materi jualan yang sah untuk menjawab keberatan toko (owner Q61). GET = yang berlaku dan yang menunggu disahkan; ?lama=1 = ditolak, dicabut, atau berakhir. POST { baru } = tulis materi; { id, aksi, alasan, semula } = sahkan, tolak, atau cabut.
 * Caller: app/(dashboard)/materi-jualan. Dependensi: lib/keberatan/{aturan,db}, lib/pelanggan/db (daftarDivisi), lib/rbac/resolve. Izin: IZIN_MJ (penulis tidak mengesahkan tulisannya sendiri).
 * Main Functions: GET, POST. Side Effects: lihat lib/keberatan/db.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { ID_MATERI, IZIN_MJ, uraiMateri, type AksiMateri } from "@/lib/keberatan/aturan";
import { daftarMateri, putusMateri, simpanMateri } from "@/lib/keberatan/db";
import { daftarDivisi } from "@/lib/pelanggan/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const AKSI: readonly string[] = ["sahkan", "tolak", "cabut"] satisfies AksiMateri[];

async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const tulis = gate.perms.has(IZIN_MJ.tulis), sahkan = gate.perms.has(IZIN_MJ.sahkan), u = gate.session.user;
    return tulis || sahkan ? { a: { id: u.id, nama: u.name ?? u.id, tulis, sahkan } } : { response: galat(403, "Akun Anda belum diberi izin materi jualan. Hubungi Admin.") };
}

export async function GET(req: Request) {
    const { response, a } = await masuk(req);
    if (response) return response;
    try {
        const [rows, principal] = await Promise.all([daftarMateri(new URL(req.url).searchParams.get("lama") === "1", a.id, witaToday()), a.tulis ? daftarDivisi({ divisi: null, kode: null }) : []]);
        return jawab({ rows, principal, bisaTulis: a.tulis, bisaSahkan: a.sahkan });
    } catch (e) { console.error("[materi-jualan] baca", sebabGalat(e)); return galat(500, "Materi jualan gagal dibaca."); }
}

export async function POST(req: Request) {
    const { response, a } = await masuk(req);
    if (response) return response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!b || typeof b !== "object") return galat(400, "Isian tidak terbaca.");
    try {
        if (b.baru !== undefined) {
            if (!a.tulis) return galat(403, "Menulis materi hanya untuk yang diberi izin menulis materi jualan.");
            const u = uraiMateri(b.baru);
            return "error" in u ? galat(400, u.error) : jawab(await simpanMateri(u.isi, await daftarDivisi({ divisi: null, kode: null }), a));
        }
        const id = teks(b.id), aksi = teks(b.aksi);
        return ID_MATERI.test(id) && AKSI.includes(aksi) ? jawab(await putusMateri(id.toLowerCase(), aksi as AksiMateri, teks(b.alasan), teks(b.semula), a)) : galat(400, "Tindakan tidak dikenal.");
    } catch (e) { console.error("[materi-jualan] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
