/*
 * Tujuan: Daftar klaim (terbaru dulu) dengan ringkasan tiap berkasnya, dan antrean berkas yang menunggu Tax di semua klaim.
 * Caller: app/(dashboard)/claim-workflow/ClaimList.tsx, lib/beranda.ts (?status=Paid). Izin: claim_workflow.view.
 * Main Functions: GET → { workflows (+ berkas, documentStatus), taxMenunggu, pagination }.
 * Side Effects: Tidak ada (read-only).
 */
import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray, lt, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { claimWorkflow, offBatch, offPayment } from "@/db/schema";
import {
    claimWorkflowStatusList,
    requireClaimSession,
} from "@/lib/claim-workflow";
import { berkasAktif, muatBerkas } from "@/lib/claim-workflow/berkas-db";
import { berkasTerbuka } from "@/lib/claim-workflow/tax";
import { antreanTax } from "@/lib/claim-workflow/tax-db";
import { offFinanceStatuses } from "@/lib/off-program-control/constants";
import { labelStatus } from "@/lib/opc-ui";
import { requirePermissionH } from "@/lib/rbac/resolve";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function parseLimit(value: string | null): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
    return Math.min(Math.floor(parsed), MAX_LIMIT);
}

function parseCursor(value: string | null): Date | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

export async function GET(request: NextRequest) {
    const actor = await requireClaimSession();
    if (!actor) {
        return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    }
    const gate = await requirePermissionH("claim_workflow.view");
    if (gate.response) return gate.response;

    try {
        const { searchParams } = new URL(request.url);
        const limit = parseLimit(searchParams.get("limit"));
        const cursor = parseCursor(searchParams.get("cursor"));
        const statusFilter = searchParams.get("status");
        const principleCode = searchParams.get("principleCode");

        const conditions: SQL[] = [];
        if (statusFilter && claimWorkflowStatusList.includes(statusFilter as typeof claimWorkflowStatusList[number])) {
            conditions.push(eq(claimWorkflow.status, statusFilter));
        }
        if (principleCode) {
            conditions.push(eq(claimWorkflow.principleCode, principleCode));
        }
        if (cursor) {
            conditions.push(lt(claimWorkflow.createdAt, cursor));
        }

        const baseQuery = db
            .select({
                workflow: claimWorkflow,
                offNoPengajuan: offBatch.noPengajuan,
                offFinanceStatus: offBatch.financeStatus,
                offStatus: offBatch.status,
                offTotalNominal: offBatch.totalNominal,
            })
            .from(claimWorkflow)
            .leftJoin(offBatch, eq(claimWorkflow.offBatchId, offBatch.id));
        const filtered = conditions.length > 0
            ? baseQuery.where(and(...conditions))
            : baseQuery;
        const rows = await filtered
            .orderBy(desc(claimWorkflow.createdAt))
            .limit(limit + 1);

        const hasMore = rows.length > limit;
        const visibleRows = hasMore ? rows.slice(0, limit) : rows;
        const nextCursor = hasMore
            ? visibleRows[visibleRows.length - 1]?.workflow.createdAt?.toISOString() ?? null
            : null;

        // Batch queries to avoid N+1:
        // 1. Batch load off_payment totals per offBatchId
        // 2. Berkas aktif per klaim (muatBerkas)
        const offBatchIds = [...new Set(visibleRows.map((r) => r.workflow.offBatchId).filter(Boolean))];
        const workflowIds = visibleRows.map((r) => r.workflow.id);

        // Batch offPayment: sum paidAmount per batchId
        const paymentRows = offBatchIds.length > 0
            ? await db
                .select({
                    batchId: offPayment.batchId,
                    paidAmount: offPayment.paidAmount,
                })
                .from(offPayment)
                .where(inArray(offPayment.batchId, offBatchIds))
            : [];
        const paymentSumByBatch = new Map<string, number>();
        for (const p of paymentRows) {
            paymentSumByBatch.set(
                p.batchId,
                (paymentSumByBatch.get(p.batchId) ?? 0) + Number(p.paidAmount || 0),
            );
        }

        const berkasKlaim = Map.groupBy((await muatBerkas(db, workflowIds)).filter(berkasAktif), (b) => b.claimWorkflowId);

        // Enrich rows using pre-fetched batch data (no N+1)
        const enrichedWorkflows = visibleRows.map((row) => {
            const totalNominal = Number(row.offTotalNominal || 0);
            const totalPaid = paymentSumByBatch.get(row.workflow.offBatchId) ?? 0;
            const financeStatus = row.offFinanceStatus || "Not Started";
            const financeStatusIsPaid = financeStatus === offFinanceStatuses.paid;
            const isFullyPaid = totalPaid === totalNominal && totalNominal > 0;
            const isPaid = financeStatusIsPaid && isFullyPaid;

            const activeSubs = berkasKlaim.get(row.workflow.id) ?? [];
            const adaTerbuka = activeSubs.some((b) => berkasTerbuka(b.status));
            const activeSubsMissingNoClaim = activeSubs.filter((b) => berkasTerbuka(b.status) && !b.noClaim?.trim());

            const dokumen = activeSubs.map((b) => [b.claimLetterPdfPath, b.summaryPdfPath, b.receiptPdfPath].filter(Boolean).length);
            const documentStatus = dokumen.length && dokumen.every((n) => n === 3) ? "complete" : dokumen.some((n) => n > 0) ? "partial" : "none";
            const canGenerateNoClaim = isPaid && activeSubsMissingNoClaim.length > 0;

            let noClaimGateReason: string | null = null;
            if (!isPaid) {
                noClaimGateReason = `No Claim baru bisa dibuat setelah Keuangan melunasi pengajuan OFF ini. Status saat ini: ${labelStatus(financeStatus)}.`;
            } else if (!adaTerbuka) {
                noClaimGateReason = "Semua berkas sudah ditandai siap atau dikirim, jadi No Claim tidak bisa diubah.";
            } else if (activeSubsMissingNoClaim.length === 0) {
                noClaimGateReason = "Semua berkas aktif sudah punya No Claim.";
            }

            return {
                ...row.workflow,
                offNoPengajuan: row.offNoPengajuan,
                offFinanceStatus: financeStatus,
                offStatus: row.offStatus || "Unknown",
                offPaymentSummary: {
                    totalNominal,
                    totalPaid,
                    isFullyPaid,
                },
                activeSubmissionCount: activeSubs.length,
                activeSubmissionMissingNoClaimCount: activeSubsMissingNoClaim.length,
                noClaimList: activeSubs
                    .map((s) => s.noClaim)
                    .filter((v): v is string => typeof v === "string" && v.length > 0),
                berkas: activeSubs.map((b) => ({ status: b.status, tahap: b.tahap, sisa: Number(b.remainingAmount || 0) })),
                documentStatus,
                canGenerateNoClaim,
                noClaimGateReason,
            };
        });

        // Antrean Tax selalu lengkap: tidak ikut terpotong oleh `limit`.
        const taxMenunggu = (await antreanTax(db)).map((b) => {
            const kirim = b.riwayat.at(-1)!;
            return {
                workflowId: b.claimWorkflowId, submissionId: b.id, claimWorkflowNo: b.claimWorkflowNo, principleName: b.isi.principal.nama, noClaim: b.noClaim,
                totalPpn: Number(b.totalPpn || 0), totalPph: Number(b.totalPph || 0), totalClaim: Number(b.totalClaim || 0), dikirimPada: kirim.pada, dikirimOleh: kirim.olehNama,
            };
        });

        return NextResponse.json({
            ok: true,
            workflows: enrichedWorkflows,
            taxMenunggu,
            pagination: {
                limit,
                hasMore,
                nextCursor,
            },
        });
    } catch (error) {
        console.error("[CLAIM WORKFLOW LIST ERROR]", error);
        return NextResponse.json({ ok: false, error: "Daftar klaim gagal dimuat." }, { status: 500 });
    }
}
