/*
 * Tujuan: API submit pengajuan OFF Program Control ke Sales Manager dan generate PDF.
 * Caller: Form pengajuan Supervisor.
 * Dependensi: Better Auth OFF session, Drizzle SQLite, helper PDF/workflow OFF.
 * Main Functions: POST submit_batch.
 * Side Effects: DB write SQLite, audit log OFF, file I/O PDF.
 */

import { NextResponse } from "next/server";
import { stat } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { offBatch } from "@/db/schema";
import { canSubmitBatch, computeOffPaymentSummary, generateOffBatchPdf, getBatchWithItems, isOffPeriodClosedForBatch, publicBatch, requireOffSession, writeOffAudit } from "@/lib/off-program-control";
import { requirePermissionH } from "@/lib/rbac/resolve";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: Request, context: Context) {
    try {
        const actor = await requireOffSession();
        if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
        const gate = await requirePermissionH("off_program_control.submit_batch");
        if (gate.response) return gate.response;

        const { id } = await context.params;
        const data = await getBatchWithItems(id);
        if (!data) return NextResponse.json({ ok: false, error: "Pengajuan tidak ditemukan." }, { status: 404 });
        // Isolasi per-supervisor: SPV hanya boleh submit pengajuan miliknya sendiri (cegah IDOR).
        if (actor.role === "supervisor" && data.batch.createdBy !== actor.id) {
            return NextResponse.json({ ok: false, error: "Pengajuan tidak ditemukan." }, { status: 404 });
        }
        if (actor.role !== "admin" && await isOffPeriodClosedForBatch(data.batch)) {
            return NextResponse.json({ ok: false, error: "Periode ini sudah ditutup, jadi tidak bisa diubah." }, { status: 409 });
        }
        if (data.batch.locked) return NextResponse.json({ ok: false, error: "Pengajuan ini sudah dikirim dan terkunci." }, { status: 409 });
        if (!canSubmitBatch(data.batch)) {
            return NextResponse.json({ ok: false, error: "Batch hanya bisa dikirim saat berstatus Draf atau Dikembalikan dan belum terkunci." }, { status: 409 });
        }
        if (data.items.length === 0) return NextResponse.json({ ok: false, error: "PDF surat tidak bisa dibuat karena batch belum punya item." }, { status: 400 });
        const summary = computeOffPaymentSummary(data.items);

        const now = new Date();
        await db.update(offBatch).set({
            status: "Submitted to SM",
            smStatus: "Waiting Review",
            claimStatus: "Not Started",
            omStatus: "Not Started",
            financeStatus: "Not Started",
            finalStatus: "Not Started",
            locked: false,
            // Timestamp tahap submit untuk deteksi SLA "Bermasalah" (#16).
            submittedAt: now,
            updatedAt: now,
        }).where(eq(offBatch.id, id));
        await writeOffAudit({ batchId: id, actor, action: "submit_to_sm", fromStatus: data.batch.status, toStatus: "Submitted to SM" });

        const pdfPath = await generateOffBatchPdf(id);
        const pdfStats = await stat(pdfPath);
        if (pdfStats.size <= 0) {
            return NextResponse.json({ ok: false, error: "PDF surat gagal dibuat karena hasilnya kosong. Coba lagi." }, { status: 500 });
        }
        const pdfGeneratedAt = new Date();
        await db.update(offBatch).set({
            pdfPath,
            pdfStatus: "generated",
            pdfGeneratedAt,
            updatedAt: pdfGeneratedAt,
        }).where(eq(offBatch.id, id));
        await writeOffAudit({ batchId: id, actor, action: "pdf_generated", fromStatus: data.batch.pdfStatus, toStatus: "generated", metadata: { pdfPath } });

        const updated = await getBatchWithItems(id);
        const batch = updated ? publicBatch(updated.batch) : publicBatch(data.batch);
        return NextResponse.json({
            ok: true,
            batchId: id,
            noPengajuan: data.batch.noPengajuan,
            pdfUrl: batch.pdfUrl,
            summary,
            batch,
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Gagal mengirim batch.";
        console.error("[OFF SUBMIT ERROR]", error);
        return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
}
