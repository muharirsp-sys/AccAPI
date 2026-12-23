/*
 * Tujuan: Kamus KPI (P0.6, owner Q285, Q287, Q678). GET = semua definisi beserta status pengesahannya, untuk semua akun yang masuk; POST { kode, versi, keputusan, catatan } =
 *   putusan penanggung jawab definisi itu (kpi.sahkan_finance / kpi.sahkan_sales, diperiksa lib/kpi/kamus periksaPengesahan).
 * Caller: app/(dashboard)/kamus-kpi. Dependensi: lib/kpi/{kamus,db}, lib/rbac/resolve. Main Functions: GET, POST. Side Effects: INSERT kpi_pengesahan.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { jawabGalat } from "@/lib/order-cabang";
import { IZIN_KPI, IZIN_KPI_SEMUA } from "@/lib/kpi/kamus";
import { bacaKamus, sahkan } from "@/lib/kpi/db";
import { sebabGalat } from "@/lib/sebab-galat";

const teks = (v: unknown) => (typeof v === "string" ? v : "");
export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    try {
        return NextResponse.json({ ok: true, rows: await bacaKamus(), izin: IZIN_KPI_SEMUA.filter((k) => gate.perms.has(k)) });
    } catch (e) { console.error("[kpi] kamus", sebabGalat(e)); return NextResponse.json({ error: "Kamus KPI gagal dibaca." }, { status: 500 }); }
}

export async function POST(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!gate.perms.has(IZIN_KPI.finance) && !gate.perms.has(IZIN_KPI.sales)) return NextResponse.json({ kode: "FORBIDDEN", error: "Akun Anda belum diberi izin mengesahkan definisi." }, { status: 403 });
    const b = await req.json().catch(() => null) as Record<string, unknown> | null, u = gate.session.user;
    try {
        const h = await sahkan({ kode: teks(b?.kode), versi: Number(b?.versi), keputusan: teks(b?.keputusan), catatan: teks(b?.catatan) }, gate.perms, { id: u.id, nama: u.name ?? u.id });
        return "galat" in h ? jawabGalat(h.galat) : NextResponse.json(h);
    } catch (e) { console.error("[kpi] sahkan", sebabGalat(e)); return NextResponse.json({ error: "Putusan belum tersimpan. Coba lagi." }, { status: 500 }); }
}
