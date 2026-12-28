/*
 * Tujuan: Ubah nilai pajak satu item klaim (DPP, PPN, PPh) dan catatannya. Izin: claim_workflow.edit. Versi item wajib (409 CONFLICT bila sudah berubah).
 * Caller: app/(dashboard)/claim-workflow/[id]/ClaimDetail.tsx.
 * Main Functions: PATCH. Hanya item di berkas Draft / Need Revision (409 CLAIM_SUBMISSION_LOCKED); berkas lain di klaim yang sama tidak ikut terkunci.
 * Side Effects: UPDATE item, total berkas dan klaim, jejak update_item_tax; PDF berkas itu dilepas dan persetujuan Tax-nya tidak berlaku lagi (sidik berubah).
 */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { claimSubmission, claimWorkflow, claimWorkflowItem } from "@/db/schema";
import {
    calculateClaimAmount,
    getOrCreateDefaultSubmission,
    recalcSubmissionTotals,
    recalcWorkflowAggregateWithPayments,
    requireClaimSession,
    writeClaimAudit,
    lockClaimWorkflow,
} from "@/lib/claim-workflow";
import { hapusBerkasPdf, kosongkanDokumenBerkas } from "@/lib/claim-workflow/berkas-db";
import { berkasTerbuka } from "@/lib/claim-workflow/tax";
import { requirePermissionH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ id: string; itemId: string }> };

// Optimistic locking: dilempar saat versi item (updatedAt) sudah berubah → ditangkap jadi 409.
class OptimisticLockError extends Error {}
// Berkas item ini sudah ditandai siap atau dikirim → 409, tanpa menulis.
class BerkasTerkunciError extends Error {}

function numericField(
    body: Record<string, unknown>,
    key: "dpp" | "ppnRate" | "pphRate",
    fallback: number,
): number | null {
    if (body[key] === undefined) return fallback;
    const input = body[key];
    if (input === null || (typeof input === "string" && input.trim() === "")) return null;
    const value = Number(input);
    return Number.isFinite(value) ? value : null;
}

export async function PATCH(request: Request, context: Context) {
    const actor = await requireClaimSession();
    if (!actor) {
        return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    }
    const gate = await requirePermissionH("claim_workflow.edit");
    if (gate.response) return gate.response;

    try {
        const { id, itemId } = await context.params;
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const [workflow] = await db.select().from(claimWorkflow).where(eq(claimWorkflow.id, id));
        if (!workflow) {
            return NextResponse.json({ ok: false, error: "Klaim tidak ditemukan." }, { status: 404 });
        }

        const [item] = await db
            .select()
            .from(claimWorkflowItem)
            .where(and(eq(claimWorkflowItem.id, itemId), eq(claimWorkflowItem.claimWorkflowId, id)));
        if (!item) {
            return NextResponse.json({ ok: false, error: "Item klaim tidak ditemukan. Muat ulang halaman." }, { status: 404 });
        }

        // Optimistic locking (strict): client WAJIB mengirim versi item yang ia muat (expectedUpdatedAt).
        // Cegah dua editor saling timpa nilai DPP/PPN/PPh tanpa sadar.
        const expectedRaw = body.expectedUpdatedAt ?? body.updatedAt;
        if (expectedRaw === undefined || expectedRaw === null || String(expectedRaw).trim() === "") {
            return NextResponse.json({
                ok: false,
                error: "Data item di layar sudah lama. Muat ulang halaman, lalu coba lagi.",
                code: "VERSION_REQUIRED",
            }, { status: 400 });
        }
        const expectedMs = new Date(String(expectedRaw)).getTime();
        if (!Number.isFinite(expectedMs)) {
            return NextResponse.json({
                ok: false,
                error: "Data item di layar tidak terbaca. Muat ulang halaman, lalu coba lagi.",
                code: "VERSION_INVALID",
            }, { status: 400 });
        }
        if (!item.updatedAt || expectedMs !== item.updatedAt.getTime()) {
            return NextResponse.json({
                ok: false,
                error: "Item ini sudah diubah orang lain. Muat ulang halaman, lalu ubah lagi bila masih perlu.",
                code: "CONFLICT",
                currentUpdatedAt: item.updatedAt ?? null,
            }, { status: 409 });
        }
        const expectedDate = new Date(expectedMs);

        const dpp = numericField(body, "dpp", Number(item.dpp || 0));
        const ppnRate = numericField(body, "ppnRate", Number(item.ppnRate || 0));
        const pphRate = numericField(body, "pphRate", Number(item.pphRate || 0));
        if (dpp === null || dpp < 0) {
            return NextResponse.json({ ok: false, error: "DPP harus angka, paling kecil 0." }, { status: 400 });
        }
        if (ppnRate === null || ppnRate < 0 || ppnRate > 100) {
            return NextResponse.json({ ok: false, error: "PPN % harus angka 0 sampai 100." }, { status: 400 });
        }
        if (pphRate === null || pphRate < 0 || pphRate > 100) {
            return NextResponse.json({ ok: false, error: "PPh % harus angka 0 sampai 100." }, { status: 400 });
        }
        if (body.note !== undefined && body.note !== null && typeof body.note !== "string") {
            return NextResponse.json({ ok: false, error: "Catatan tidak terbaca. Tulis ulang." }, { status: 400 });
        }

        const amount = calculateClaimAmount(dpp, ppnRate, pphRate);
        const note = body.note === undefined ? item.note : body.note as string | null;
        const now = new Date();
        const isiBerubah = amount.dpp !== item.dpp || amount.ppnRate !== item.ppnRate || amount.pphRate !== item.pphRate
            || amount.ppnAmount !== item.ppnAmount || amount.pphAmount !== item.pphAmount || amount.nilaiKlaim !== item.nilaiKlaim;

        const { totals, submissionId, pdfLama } = await db.transaction(async (tx) => {
            // S6-0b: W dulu (WI/S sesudahnya) — urutan sama dengan route pembayaran/dokumen/submission.
            await lockClaimWorkflow(tx, id);
            // Item warisan tanpa berkas masuk ke berkas pertama (idempoten).
            const submissionId = item.claimSubmissionId ?? (await getOrCreateDefaultSubmission(tx, workflow, now)).id;
            const [berkas] = await tx.select().from(claimSubmission).where(eq(claimSubmission.id, submissionId));
            if (!berkas || !berkasTerbuka(berkas.status)) throw new BerkasTerkunciError();

            // UPDATE bersyarat pada updatedAt: bila ada penulis lain menyelip di antara
            // pre-check dan transaksi ini, rowsAffected=0 → batalkan (rollback) jadi 409.
            const updated = await tx
                .update(claimWorkflowItem)
                .set({ ...amount, note, claimSubmissionId: submissionId, updatedAt: now })
                .where(and(
                    eq(claimWorkflowItem.id, itemId),
                    eq(claimWorkflowItem.claimWorkflowId, id),
                    eq(claimWorkflowItem.updatedAt, expectedDate),
                ));
            // D4: pg driver pakai rowCount (libsql: rowsAffected)
            if (!updated.rowCount) throw new OptimisticLockError();

            await recalcSubmissionTotals(tx, submissionId, now);
            const totals = await recalcWorkflowAggregateWithPayments(tx, id, now);
            // Angka di surat klaim, ringkasan, dan kwitansi lama sudah tidak cocok.
            const pdfLama = isiBerubah ? await kosongkanDokumenBerkas(tx, [submissionId], now) : [];
            await writeClaimAudit({
                claimWorkflowId: id,
                claimSubmissionId: submissionId,
                auditScope: "submission",
                actor,
                action: "update_item_tax",
                fromStatus: berkas.status,
                toStatus: berkas.status,
                note,
                metadata: {
                    itemId, submissionId, noClaim: berkas.noClaim, dpp: amount.dpp, ppnRate: amount.ppnRate, pphRate: amount.pphRate,
                    dppLama: item.dpp, ppnRateLama: item.ppnRate, pphRateLama: item.pphRate, totals,
                    ...(pdfLama.length ? { invalidatedPdfPaths: pdfLama } : {}),
                },
            }, tx);
            return { totals, submissionId, pdfLama };
        });
        await hapusBerkasPdf(pdfLama);

        return NextResponse.json({
            ok: true,
            item: { ...item, ...amount, note, updatedAt: now, claimSubmissionId: submissionId },
            totals,
        });
    } catch (error) {
        if (error instanceof BerkasTerkunciError) {
            return NextResponse.json({ ok: false, code: "CLAIM_SUBMISSION_LOCKED", error: "Berkas item ini sudah ditandai siap atau dikirim. Pajaknya hanya bisa diubah saat Draf atau Perlu revisi." }, { status: 409 });
        }
        if (error instanceof OptimisticLockError) {
            return NextResponse.json({
                ok: false,
                error: "Item ini sudah diubah orang lain. Muat ulang halaman, lalu ubah lagi bila masih perlu.",
                code: "CONFLICT",
            }, { status: 409 });
        }
        console.error("[CLAIM WORKFLOW ITEM TAX UPDATE ERROR]", error);
        return NextResponse.json({ ok: false, error: "Pajak item gagal disimpan. Coba lagi." }, { status: 500 });
    }
}
