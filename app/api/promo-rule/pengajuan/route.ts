/*
 * Tujuan: Persetujuan promo (owner Q795A-C). GET = daftar pengajuan; ?id=<n> = rincian yang diperiksa. POST { id, aksi, catatan } = setujui | kembalikan | hentikan | lanjutkan.
 *   Mengajukan ada di POST /api/promo-rule/from-summary; bukti PDF di GET /api/promo-rule/approval.
 * Caller: app/(dashboard)/persetujuan-promo, lib/beranda. Dependensi: lib/promo-persetujuan-db, lib/rbac/resolve.
 * Izin: GET = summary.view atau salah satu izin persetujuan_promo; POST = lib/promo-persetujuan periksaAksi.
 * Main Functions: GET, POST. Side Effects: lihat putuskanPromo. Tidak menulis Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_LIHAT_PROMO, IZIN_PROMO, type AksiPengajuan } from "@/lib/promo-persetujuan";
import { daftarPengajuan, putuskanPromo, rincianPengajuan } from "@/lib/promo-persetujuan-db";
import { sebabGalat } from "@/lib/sebab-galat";

const AKSI: readonly string[] = ["setujui", "kembalikan", "hentikan", "lanjutkan"] satisfies AksiPengajuan[];
const jawab = (g: { status: number; error: string; rincian?: string[] }) => NextResponse.json({ error: g.error, rincian: g.rincian ?? [] }, { status: g.status });
async function aktor(req: Request, perlu: readonly string[]) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    if (!perlu.some((k) => gate.perms.has(k))) return { response: jawab({ status: 403, error: "Akun Anda belum diberi izin persetujuan promo. Hubungi Admin." }) };
    const u = gate.session.user;
    return { aktor: { id: u.id, nama: u.name ?? u.id, email: String(u.email ?? ""), punya: (k: string) => gate.perms.has(k) } };
}

export async function GET(req: Request) {
    const g = await aktor(req, IZIN_LIHAT_PROMO);
    if (g.response) return g.response;
    const id = new URL(req.url).searchParams.get("id");
    try {
        if (id === null) return NextResponse.json({ ok: true, rows: await daftarPengajuan(g.aktor) });
        if (!/^\d{1,15}$/.test(id)) return jawab({ status: 400, error: "Nomor pengajuan tidak valid." });
        const h = await rincianPengajuan(Number(id), g.aktor);
        return "galat" in h ? jawab(h.galat) : NextResponse.json({ ok: true, ...h });
    } catch (e) { console.error("[promo] baca pengajuan", sebabGalat(e)); return jawab({ status: 500, error: "Pengajuan promo gagal dibaca." }); }
}

export async function POST(req: Request) {
    const g = await aktor(req, Object.values(IZIN_PROMO));
    if (g.response) return g.response;
    const b = await req.json().catch(() => null) as { id?: unknown; aksi?: unknown; catatan?: unknown } | null;
    if (!b || typeof b.id !== "number" || !Number.isSafeInteger(b.id) || typeof b.aksi !== "string" || !AKSI.includes(b.aksi)) return jawab({ status: 400, error: "Tindakan tidak dikenal." });
    try {
        const h = await putuskanPromo(b.id, b.aksi as AksiPengajuan, typeof b.catatan === "string" ? b.catatan.slice(0, 1000) : "", g.aktor);
        return "galat" in h ? jawab(h.galat) : NextResponse.json({ ok: true, ...h });
    } catch (e) { console.error("[promo] putuskan", sebabGalat(e)); return jawab({ status: 500, error: "Belum tersimpan. Muat ulang daftar sebelum mencoba lagi." }); }
}
