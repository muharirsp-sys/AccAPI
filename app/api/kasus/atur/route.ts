/*
 * Tujuan: Pengaturan kasus oleh kepala bagian (P1.5, owner Q12, Q40, Q41, Q841, Q842). GET = petugas, calon petugas, dan keadaan tiap pemeriksaan; ?pratinjau=<jenis> =
 *   dampaknya tanpa menulis. POST { apa: "petugas" | "hapus_petugas" | "sapuan", ... }.
 * Caller: app/(dashboard)/kasus (tab Pengaturan). Dependensi: lib/kasus/db, lib/rbac/resolve. Izin: kasus.atur.
 * Main Functions: GET, POST. Side Effects: kasus_petugas, kasus_sapuan, kontrol_audit_log; menyalakan pemeriksaan = satu sapuan.
 */
import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac/resolve";
import { IZIN_ATUR, JENIS_SAH, type Aktor, type Jenis } from "@/lib/kasus/aturan";
import { aturSapuan, dataAtur, hapusPetugas, pratinjau, simpanPetugas } from "@/lib/kasus/db";
import { sebabGalat } from "@/lib/sebab-galat";

const jawab = (g: { status: number; error: string }) => NextResponse.json({ error: g.error }, { status: g.status });
const aktorDari = (g: { session: { user: { id: string; name?: string | null } }; perms: ReadonlySet<string> }): Aktor => ({ id: g.session.user.id, nama: g.session.user.name ?? g.session.user.id, punya: (k) => g.perms.has(k) });
const jenisDari = (v: unknown) => JENIS_SAH.find((j): j is Jenis => j === v);

export async function GET(req: Request) {
    const gate = await requirePermission(req, IZIN_ATUR);
    if (gate.response) return gate.response;
    const minta = new URL(req.url).searchParams.get("pratinjau"), jenis = jenisDari(minta);
    if (minta !== null && !jenis) return jawab({ status: 400, error: "Pemeriksaan tidak dikenal." });
    try { return NextResponse.json({ ok: true, ...(jenis ? await pratinjau(jenis) : await dataAtur(aktorDari(gate))) }); }
    catch (e) { console.error("[kasus] atur baca", sebabGalat(e)); return jawab({ status: 500, error: jenis ? "Pratinjau gagal: sumber datanya tidak terbaca." : "Pengaturan gagal dibaca." }); }
}

export async function POST(req: Request) {
    const gate = await requirePermission(req, IZIN_ATUR);
    if (gate.response) return gate.response;
    const a = aktorDari(gate), b = await req.json().catch(() => null) as Record<string, unknown> | null, jenis = jenisDari(b?.jenis);
    try {
        const h = b?.apa === "petugas" ? await simpanPetugas(b, a) : b?.apa === "hapus_petugas" && Number.isSafeInteger(b.id) ? await hapusPetugas(b.id as number, a)
            : b?.apa === "sapuan" && jenis && typeof b.aktif === "boolean" ? await aturSapuan(jenis, b.aktif, typeof b.alasan === "string" ? b.alasan.trim().slice(0, 300) : "", a, new Date(), Number.isSafeInteger(b.dilihat) ? Math.min(Number(b.dilihat), 5000) : 0) : null;
        return !h ? jawab({ status: 400, error: "Pengaturan tidak dikenal." }) : "galat" in h ? jawab(h.galat) : NextResponse.json({ ok: true, ...h });
    } catch (e) { console.error("[kasus] atur simpan", sebabGalat(e)); return jawab({ status: 500, error: "Belum tersimpan. Muat ulang sebelum mencoba lagi." }); }
}
