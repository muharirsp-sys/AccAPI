/*
 * Tujuan: Transisi status PER BERKAS klaim (owner 24 Des 2026, Q236): siap dikirim, kembali ke draf, kirim ke principal.
 * Caller: app/(dashboard)/claim-workflow/[id]/ClaimDetail.tsx. Izin: claim_workflow.approve.
 * Main Functions: POST { action, submissionIds, note? }. Aturannya di claimWorkflowTransitions; syarat Siap di lib/claim-workflow/berkas-db alasanSiap.
 * Side Effects: ubahStatusBerkas: UPDATE berkas + status klaim turunannya, jejak audit per berkas; kembali ke draf menghapus PDF berkas itu.
 */
import { NextResponse } from "next/server";
import { claimWorkflowTransitions, jawabGalatKlaim, requireClaimSession, type ClaimWorkflowAction } from "@/lib/claim-workflow";
import { ubahStatusBerkas } from "@/lib/claim-workflow/berkas-db";
import { db } from "@/lib/db";
import { requirePermissionH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ id: string }> };

const isAction = (v: unknown): v is ClaimWorkflowAction => typeof v === "string" && Object.hasOwn(claimWorkflowTransitions, v);

export async function POST(request: Request, context: Context) {
    const actor = await requireClaimSession();
    if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    const gate = await requirePermissionH("claim_workflow.approve");
    if (gate.response) return gate.response;

    const body = (await request.json().catch(() => null)) as { action?: unknown; submissionIds?: unknown; note?: unknown } | null;
    if (!isAction(body?.action)) {
        return NextResponse.json({ ok: false, code: "CLAIM_WORKFLOW_INVALID_ACTION", error: `Aksi tidak dikenal. Pilih salah satu: ${Object.keys(claimWorkflowTransitions).join(", ")}.` }, { status: 400 });
    }
    const ids = body.submissionIds;
    if (!Array.isArray(ids) || !ids.length || !ids.every((v) => typeof v === "string" && v)) {
        return NextResponse.json({ ok: false, code: "CLAIM_SUBMISSION_REQUIRED", error: "Pilih berkas klaim yang diproses." }, { status: 400 });
    }
    if (body.note != null && typeof body.note !== "string") {
        return NextResponse.json({ ok: false, code: "CLAIM_WORKFLOW_INVALID_NOTE", error: "Catatan tidak terbaca. Tulis ulang." }, { status: 400 });
    }
    try {
        await ubahStatusBerkas(db, { workflowId: (await context.params).id, action: body.action, submissionIds: ids, note: body.note?.trim() || null, aktor: actor });
        return NextResponse.json({ ok: true, success: true });
    } catch (error) {
        return jawabGalatKlaim(error, "Gagal mengubah status berkas klaim.");
    }
}
