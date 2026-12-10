/*
 * Tujuan: Penjadwal sinkron status lunas Faktur Pembelian (LPB) Accurate ke Pembayaran (owner 10 Des 2026: LPB yang sudah lunas di
 *   Accurate tidak bisa diajukan lagi; rekaman diajukan yang sudah lunas ditutup).
 * Caller: opsional — cron VPS (/etc/cron.d/accapi → accapi-cron.sh, Bearer CRON_SECRET). Jadwal utama sejak 10 Des 2026 = penjadwal
 *   internal FastAPI (routers/payments jadwal_sinkron_lpb); keduanya aman bersamaan (satu penyegaran pada satu waktu).
 * Dependensi: lib/api-security (requireCronSecret), FastAPI POST /payments/lpb/status-accurate (X-Cron-Secret), yang membaca Accurate
 *   lewat /api/internal/faktur-pembelian.
 * Main Functions: GET.
 * Side Effects: Tidak menulis DB di sisi ini; status dan penutupan dicatat FastAPI (payments.json).
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";

export const runtime = "nodejs";
export const maxDuration = 300;

const BACKEND = process.env.FASTAPI_BASE_URL || process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";

export async function GET(request: Request) {
    const gate = requireCronSecret(request);
    if (gate.response) return gate.response;
    let upstream: Response;
    try {
        upstream = await fetch(`${BACKEND}/payments/lpb/status-accurate`, {
            method: "POST",
            headers: { "X-Cron-Secret": process.env.CRON_SECRET as string },
            signal: AbortSignal.timeout(280_000),
        });
    } catch {
        return NextResponse.json({ ok: false, error: "Backend pembayaran tidak dapat dihubungi" }, { status: 502 });
    }
    const data = await upstream.json().catch(() => ({})) as Record<string, unknown>;
    return NextResponse.json(upstream.ok ? { ok: true, ...data } : { ok: false, error: String(data?.error || "Sinkron gagal") }, { status: upstream.status });
}
