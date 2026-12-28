/*
 * Tujuan: Lihat detail run/penerima, preview JSON ringkas, atau stream unduhan file sebelum email dikirim.
 * Caller: UI Laporan Harian (review opsional sebelum Send).
 * Dependensi: requirePermission, db/schema, FastAPI preview/file endpoint, file-review.
 * Main Functions: GET (sample JSON, unduhan streaming, atau HTML Pak Fahdhar sandbox untuk screenshot).
 * Side Effects: DB read dan HTTP streaming/read; tidak mengubah data.
 */
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { reportRun, reportRunRecipient } from "@/db/schema";
import { requirePermission } from "@/lib/rbac/resolve";
import { buildReviewSample, isAllowedReviewFile } from "@/lib/laporan-harian/file-review";

export const runtime = "nodejs";

function fastapiBase(): string {
    return process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";
}

async function backendError(response: Response): Promise<string | null> {
    try {
        const payload = await response.json() as { error?: unknown; detail?: unknown };
        if (typeof payload.error === "string") return payload.error;
        return typeof payload.detail === "string" ? payload.detail : null;
    } catch {
        return null;
    }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ runId: string }> }) {
    const gate = await requirePermission(req, "laporan_harian.view");
    if (gate.response) return gate.response;

    const { runId } = await ctx.params;
    const [run] = await db.select().from(reportRun).where(eq(reportRun.id, runId)).limit(1);
    if (!run) return NextResponse.json({ error: "Laporan tidak ditemukan. Muat ulang halaman." }, { status: 404 });

    const fileName = req.nextUrl.searchParams.get("file");
    if (fileName) {
        if (!isAllowedReviewFile(fileName, run.reportDate)) {
            return NextResponse.json({ error: "Berkas ini tidak dikenali. Muat ulang halaman." }, { status: 400 });
        }
        const query = `run=${encodeURIComponent(runId)}&name=${encodeURIComponent(fileName)}`;
        const isDownload = req.nextUrl.searchParams.get("download") === "1";
        const isManagerHtml = fileName === `${run.reportDate}_Laporan_Pak_Fahdhar.html`;
        const endpoint = isDownload || isManagerHtml ? "file" : "preview";
        // FastAPI memeriksa sesi & izin pemakainya sendiri.
        const requestHeaders = new Headers({ cookie: req.headers.get("cookie") ?? "" });
        const range = req.headers.get("range");
        if (isDownload && range) requestHeaders.set("range", range);

        // Batasnya hanya sampai backend mulai menjawab: unduhan besar di koneksi lambat boleh berjalan lebih lama.
        const batas = new AbortController();
        const jam = setTimeout(() => batas.abort(new DOMException("Backend laporan tidak menjawab", "TimeoutError")), 60_000);
        try {
            const response = await fetch(
                `${fastapiBase()}/laporan-harian/${endpoint}?${query}`,
                { cache: "no-store", headers: requestHeaders, signal: batas.signal },
            ).finally(() => clearTimeout(jam));
            if (!response.ok) {
                const detail = await backendError(response);
                return NextResponse.json(
                    { error: detail || (response.status === 404 ? "Berkas hasil tidak ditemukan. Proses ulang laporannya." : "Server laporan sedang bermasalah. Coba lagi.") },
                    { status: response.status === 404 ? 404 : 502 },
                );
            }

            if (isDownload || isManagerHtml) {
                if (!response.body) {
                    return NextResponse.json({ error: "Berkasnya kosong dari server laporan. Coba lagi." }, { status: 502 });
                }
                const headers = new Headers({
                    "Content-Type": isManagerHtml ? "text/html; charset=utf-8" : fileName.endsWith(".zip")
                        ? "application/zip" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    "Content-Disposition": `${isManagerHtml && !isDownload ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff",
                });
                if (isManagerHtml) headers.set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
                for (const header of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
                    const value = response.headers.get(header);
                    if (value) headers.set(header, value);
                }
                return new NextResponse(response.body, { status: response.status, headers });
            }

            const payload = await response.json() as { fileName?: string; sheetName?: string; matrix?: unknown[][] };
            const matrix = Array.isArray(payload.matrix) ? payload.matrix : [];
            return NextResponse.json({
                fileName: payload.fileName || fileName,
                sheetName: payload.sheetName || "",
                ...buildReviewSample(matrix),
            });
        } catch (error) {
            console.error("[laporan-harian/preview] Backend request gagal", error);
            if ((error as Error)?.name === "TimeoutError") {
                return NextResponse.json({ error: "Berkas belum bisa dibuka karena server laporan tidak menjawab dalam 1 menit. Coba lagi sebentar lagi." }, { status: 504 });
            }
            return NextResponse.json(
                { error: "Berkas gagal dimuat dari server laporan. Coba lagi." },
                { status: 502 },
            );
        }
    }

    const recipients = await db.select().from(reportRunRecipient).where(eq(reportRunRecipient.runId, runId));
    return NextResponse.json({ run, recipients, totalRecipients: recipients.length });
}
