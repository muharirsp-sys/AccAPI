/*
 * Tujuan: Tanda untung rendah untuk satu order yang sudah tersimpan (owner Q301), dari harga dan promo yang sudah ditetapkan di order itu.
 * Caller: components/order/UntungTipis (OrderDetail). Dependensi: FastAPI GET /orders/{id} (yang memeriksa boleh tidaknya order itu dibaca), lib/manajemen/untung-order, lib/rbac/resolve.
 * Izin: sama dengan membaca ordernya; angka untung hanya untuk manajemen.lihat. Main Functions: GET. Side Effects: DB read; satu panggilan HTTP ke FastAPI.
 */
import { NextResponse } from "next/server";
import { IZIN_MANAJEMEN } from "@/lib/manajemen/aturan";
import { untungTipis } from "@/lib/manajemen/untung-order";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const BACKEND = process.env.FASTAPI_BASE_URL || process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";
const galat = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status });
type Isi = { order?: { result?: { lines?: Parameters<typeof untungTipis>[0] } }; dukungan?: Record<string, string>; detail?: string };

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
    const gate = await resolveRequestPermissions(request);
    if (gate.response) return gate.response;
    try {
        const cookie = request.headers.get("cookie"), r = await fetch(`${BACKEND}/orders/${encodeURIComponent((await context.params).id)}`, { headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(20_000) }), j = await r.json().catch(() => ({})) as Isi;
        if (!r.ok) return galat(r.status, String(j.detail || "Order gagal dibaca. Coba lagi."));
        return NextResponse.json({ ok: true, rows: await untungTipis(j.order?.result?.lines ?? [], j.dukungan ?? {}, gate.perms!.has(IZIN_MANAJEMEN.lihat)) });
    } catch (e) { console.error("[order] untung", sebabGalat(e)); return galat(502, "Untung order ini belum bisa diperiksa."); }
}
