/*
 * Tujuan: Detail satu klaim: klaim, item, pembayaran, dan setiap berkas dengan status, tahap Tax, riwayat Tax, dan alasan tertahannya.
 * Caller: app/(dashboard)/claim-workflow/[id]/ClaimDetail.tsx. Izin: claim_workflow.view (riwayat Tax ikut terbaca).
 * Main Functions: GET. Gerbang item, No Claim, dokumen, dan pembayaran mengikuti status tiap berkas (owner 24 Des 2026, Q236).
 * Side Effects: Tidak ada (read-only).
 */
import { NextResponse } from "next/server";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
    claimPayment,
    claimWorkflow,
    claimWorkflowItem,
    offBatch,
    offBatchItem,
    offPayment,
    user,
} from "@/db/schema";
import {
    claimWorkflowStatuses,
    getOffFinanceGateForNoClaim,
    isSubmissionPaymentAllowedStatus,
    recalcPaymentTotals,
    requireClaimSession,
} from "@/lib/claim-workflow";
import { alasanDokumen, alasanIsi, alasanSiap, berkasAktif, muatBerkas } from "@/lib/claim-workflow/berkas-db";
import { alasanBukanPemeriksa, berkasTerbuka } from "@/lib/claim-workflow/tax";
import { pelakuBerkas } from "@/lib/claim-workflow/tax-db";
import { requirePermissionH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ id: string }> };

// Normalisasi label metode pembayaran Finance ke bentuk tampilan yang
// konsisten ("Transfer" / "Tunai"). Nilai lain dipertahankan apa adanya
// (mis. "Giro"); null/empty → "-".
function normalizeFinancePaymentMethod(value: string | null | undefined): string {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) return "-";
    const lower = trimmed.toLowerCase();
    if (lower === "transfer") return "Transfer";
    if (lower === "tunai" || lower === "cash") return "Tunai";
    if (lower === "potong tagihan") return "Potong Tagihan";
    return trimmed;
}

export async function GET(_request: Request, context: Context) {
    const actor = await requireClaimSession();
    if (!actor) {
        return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    }
    const gate = await requirePermissionH("claim_workflow.view");
    if (gate.response) return gate.response;

    try {
        const { id } = await context.params;
        const [row] = await db
            .select({
                workflow: claimWorkflow,
                offNoPengajuan: offBatch.noPengajuan,
            })
            .from(claimWorkflow)
            .leftJoin(offBatch, eq(claimWorkflow.offBatchId, offBatch.id))
            .where(eq(claimWorkflow.id, id));

        if (!row) {
            return NextResponse.json({ ok: false, error: "Klaim tidak ditemukan." }, { status: 404 });
        }

        const items = await db
            .select()
            .from(claimWorkflowItem)
            .where(eq(claimWorkflowItem.claimWorkflowId, id))
            .orderBy(asc(claimWorkflowItem.createdAt), asc(claimWorkflowItem.id));

        // Jenis Pembayaran (Finance) per item. Sumber prioritas:
        //   1. off_payment.payment_method via off_batch_item.financePaymentId
        //   2. fallback off_batch_item.caraBayar
        //   3. "-" bila tidak ada keduanya
        // Tidak ada perubahan schema; hanya enrich response detail.
        const offBatchItemIds = Array.from(
            new Set(
                items
                    .map((it) => it.offBatchItemId)
                    .filter((v): v is string => typeof v === "string" && v.length > 0),
            ),
        );
        const offBatchItemMethodMap = new Map<string, string | null>();
        if (offBatchItemIds.length > 0) {
            const offItems = await db
                .select({
                    id: offBatchItem.id,
                    caraBayar: offBatchItem.caraBayar,
                    financePaymentId: offBatchItem.financePaymentId,
                    paymentMethod: offPayment.paymentMethod,
                })
                .from(offBatchItem)
                .leftJoin(offPayment, eq(offBatchItem.financePaymentId, offPayment.id))
                .where(inArray(offBatchItem.id, offBatchItemIds));
            for (const oi of offItems) {
                const raw =
                    (oi.paymentMethod && String(oi.paymentMethod).trim()) ||
                    (oi.caraBayar && String(oi.caraBayar).trim()) ||
                    null;
                offBatchItemMethodMap.set(oi.id, normalizeFinancePaymentMethod(raw));
            }
        }
        const itemsWithFinanceMethod = items.map((it) => ({
            ...it,
            financePaymentMethodLabel: it.offBatchItemId
                ? offBatchItemMethodMap.get(it.offBatchItemId) ?? "-"
                : "-",
        }));
        const payments = await db
            .select()
            .from(claimPayment)
            .where(eq(claimPayment.claimWorkflowId, id))
            .orderBy(asc(claimPayment.paymentDate), asc(claimPayment.createdAt));
        const berkas = await muatBerkas(db, [id]);
        const bukanPemeriksa = alasanBukanPemeriksa(actor.role, gate.perms!);
        const submissions = [];
        for (const b of berkas) {
            const { items: itemBerkas, ...baris } = b;
            submissions.push({
                ...baris,
                itemCount: itemBerkas.length,
                alasan: { isi: alasanIsi(b), dokumen: alasanDokumen(b), siap: alasanSiap(b) },
                // null = tidak ada yang perlu diputus; "" = akun ini boleh memutus; selain itu = alasan ia tidak boleh.
                alasanPutus: b.tahap !== "menunggu" || !berkasTerbuka(b.status) ? null
                    : bukanPemeriksa || ((await pelakuBerkas(db, b)).has(actor.id) ? "Anda mengirim atau mengubah isi berkas ini, jadi yang memutuskan harus anggota Tax lain." : ""),
            });
        }
        const aktif = new Set(berkas.filter(berkasAktif).map((b) => b.id));
        // Berkas kosong (bawaan per pengajuan tanpa item) tidak ikut dihitung.
        const activeSubmissions = submissions.filter((s) => aktif.has(s.id));

        // noClaimList hanya dari submission aktif
        const noClaimList = activeSubmissions
            .map((s) => s.noClaim)
            .filter((value): value is string => typeof value === "string" && value.length > 0);
        // Resolve display name untuk No Claim assignor agar UI tidak harus
        // join sendiri. Aman: kalau noClaimAssignedBy NULL, lewati query.
        let noClaimAssignedByName: string | null = null;
        if (row.workflow.noClaimAssignedBy) {
            const [assignor] = await db
                .select({ name: user.name })
                .from(user)
                .where(eq(user.id, row.workflow.noClaimAssignedBy));
            noClaimAssignedByName = assignor?.name ?? null;
        }
        const canManageClaim = actor.role === "admin" || actor.role === "claim";
        const adaTerbuka = activeSubmissions.some((s) => berkasTerbuka(s.status));
        const canGenerateDocuments = canManageClaim && adaTerbuka;

        // Phase R3 — Principal Payment + Outstanding:
        // Hitung totals payment dari list aktif/non-voided supaya UI dan
        // gating tombol payment selalu konsisten dengan perhitungan
        // backend (tidak bergantung pada nilai cache di kolom workflow
        // yang mungkin sedikit lag dari list payment terbaru).
        const totalClaim = Number(row.workflow.totalClaim || 0);
        const paymentTotals = recalcPaymentTotals(totalClaim, payments);
        const activePayments = payments.filter((p) => p.voidedAt === null);
        const voidedPayments = payments.filter((p) => p.voidedAt !== null);
        const activePaymentCountBySubmission = new Map<string, number>();
        for (const payment of activePayments) {
            if (!payment.claimSubmissionId) continue;
            activePaymentCountBySubmission.set(
                payment.claimSubmissionId,
                (activePaymentCountBySubmission.get(payment.claimSubmissionId) ?? 0) + 1,
            );
        }
        const canAssignNoClaim = canManageClaim && row.workflow.status !== claimWorkflowStatuses.closed;

        // OFF Finance gate for No Claim generation
        const offFinanceGate = await getOffFinanceGateForNoClaim(db, row.workflow.offBatchId);
        const activeSubsMissingNoClaim = activeSubmissions.filter((s) => berkasTerbuka(s.status) && !s.noClaim?.trim());
        const canGenerateNoClaim = canManageClaim && offFinanceGate.isPaid && activeSubsMissingNoClaim.length > 0;
        const noClaimGateReason = !canManageClaim
            ? "Akun Anda belum punya izin mengisi No Claim."
            : !offFinanceGate.isPaid
                ? offFinanceGate.reason || "No Claim baru bisa dibuat setelah Keuangan melunasi pengajuan OFF ini."
                : !adaTerbuka
                    ? "Semua berkas sudah ditandai siap atau dikirim, jadi No Claim tidak bisa diubah."
                    : activeSubsMissingNoClaim.length === 0
                        ? "Semua berkas aktif sudah punya No Claim."
                        : null;
        const canRecordPayment = canManageClaim && activeSubmissions.some((s) => isSubmissionPaymentAllowedStatus(s.status) && Number(s.remainingAmount || 0) > 0);
        const canVoidPayment = canManageClaim && row.workflow.status !== claimWorkflowStatuses.closed;

        // Phase R4 — Close Claim Workflow:
        // Bangun closeBlockers terurut sesuai prioritas user-facing.
        // canClose hanya true bila tidak ada blocker dan actor admin/claim.
        const closeBlockers: string[] = [];
        if (activeSubmissions.length === 0) {
            closeBlockers.push("Belum ada berkas klaim yang aktif.");
        }
        const closeableSubmissions = activeSubmissions.filter((submission) => {
            if (submission.status === claimWorkflowStatuses.closed) return false;
            const submissionTotalClaim = Number(submission.totalClaim || 0);
            const submissionTotalPaid = Number(submission.totalPaid || 0);
            const submissionRemaining = Number(submission.remainingAmount || 0);
            const activePaymentCount = activePaymentCountBySubmission.get(submission.id) ?? 0;
            return (
                submission.status === claimWorkflowStatuses.paid &&
                String(submission.noClaim || "").trim() !== "" &&
                submissionTotalClaim > 0 &&
                activePaymentCount > 0 &&
                submissionTotalPaid >= submissionTotalClaim &&
                submissionRemaining === 0 &&
                Boolean(submission.claimLetterPdfPath) &&
                Boolean(submission.summaryPdfPath) &&
                Boolean(submission.receiptPdfPath)
            );
        });
        const openSubmissions = activeSubmissions.filter(
            (submission) => submission.status !== claimWorkflowStatuses.closed,
        );
        if (row.workflow.status === claimWorkflowStatuses.cancelled) {
            closeBlockers.push("Klaim ini sudah dibatalkan, jadi tidak bisa ditutup.");
        }
        if (openSubmissions.length > 0 && closeableSubmissions.length === 0) {
            closeBlockers.push("Belum ada berkas klaim yang memenuhi syarat ditutup.");
        }
        const canClose = canManageClaim && closeableSubmissions.length > 0;

        return NextResponse.json({
            ok: true,
            workflow: {
                ...row.workflow,
                offNoPengajuan: row.offNoPengajuan,
                noClaimAssignedByName,
                // Cache totals tetap dibaca oleh UI lama; juga override dengan
                // hasil recalc agar konsisten.
                totalPaid: paymentTotals.totalPaid,
                remainingAmount: paymentTotals.remainingAmount,
            },
            offBatch: {
                id: row.workflow.offBatchId,
                noPengajuan: row.offNoPengajuan,
            },
            items: itemsWithFinanceMethod,
            payments,
            activePayments,
            voidedPayments,
            paymentSummary: {
                totalClaim,
                totalPaid: paymentTotals.totalPaid,
                remainingAmount: paymentTotals.remainingAmount,
                paymentStatus: row.workflow.status,
                paymentCount: payments.length,
                activePaymentCount: activePayments.length,
                voidedPaymentCount: voidedPayments.length,
            },
            submissions,
            submissionCount: activeSubmissions.length,
            hasMultipleSubmissions: activeSubmissions.length > 1,
            activeSubmissionCount: activeSubmissions.length,
            noClaimList,
            noClaimDisplay: activeSubmissions.length === 0
                ? row.workflow.noClaim ?? null
                : activeSubmissions.length === 1
                    ? noClaimList[0] ?? null
                    : noClaimList.length > 0
                        ? `Beberapa No Claim (${noClaimList.length})`
                        : null,
            canEditItems: canManageClaim,
            isReadOnly: !canManageClaim,
            canGenerateDocuments,
            canAssignNoClaim,
            canGenerateNoClaim,
            noClaimGateReason,
            offFinanceStatus: offFinanceGate.financeStatus,
            offStatus: offFinanceGate.offStatus,
            offPaymentSummary: {
                totalNominal: offFinanceGate.totalNominal,
                totalPaid: offFinanceGate.totalPaid,
                isFullyPaid: offFinanceGate.isFullyPaid,
            },
            activeSubmissionMissingNoClaimCount: activeSubsMissingNoClaim.length,
            canRecordPayment,
            canVoidPayment,
            canClose,
            closeBlockers,
        });
    } catch (error) {
        console.error("[CLAIM WORKFLOW DETAIL ERROR]", error);
        return NextResponse.json({ ok: false, error: "Detail klaim gagal dimuat." }, { status: 500 });
    }
}
