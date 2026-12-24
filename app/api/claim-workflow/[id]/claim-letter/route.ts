/*
 * Tujuan: Unduh surat klaim gabungan semua berkas klaim yang dokumennya sudah dibuat; dirakit saat diunduh, jadi tidak pernah basi. Izin: claim_workflow.view.
 * Caller: app/(dashboard)/claim-workflow/[id]. Dokumen dibuat POST /api/claim-workflow/[id]/documents/generate-all.
 * Side Effects: Tidak ada (baca file PDF).
 */
import { NextResponse } from "next/server";
import { jawabGalatKlaim, jawabPdf, requireClaimSession } from "@/lib/claim-workflow";
import { bacaDokumen } from "@/lib/claim-workflow/berkas-db";
import { db } from "@/lib/db";
import { requirePermissionH } from "@/lib/rbac/resolve";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
    if (!await requireClaimSession()) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    const gate = await requirePermissionH("claim_workflow.view");
    if (gate.response) return gate.response;
    try {
        return jawabPdf(await bacaDokumen(db, (await context.params).id, "letter"));
    } catch (error) {
        return jawabGalatKlaim(error, "Gagal membuka surat klaim.");
    }
}
