/*
 * Tujuan: Program Summary yang ada di gerbang faktur beserta masanya (disetujui SM dan Accounting, atau sudah di sana sebelum ada persetujuan).
 * Caller: FastAPI `python_backend/promo_disetujui.py` saat menghitung promo order (owner Q795B: yang dipakai = yang disetujui).
 * Dependensi: lib/promo-persetujuan-db, lib/api-security. Izin: CRON_SECRET saja (layanan ke layanan). Main Functions: GET. Side Effects: tidak ada.
 */
import { NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { masaProgram } from "@/lib/promo-persetujuan-db";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
    const auth = requireCronSecret(request);
    if (auth.response) return auth.response;
    return NextResponse.json({ ok: true, program: await masaProgram() });
}
