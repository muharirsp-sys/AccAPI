/*
 * Tujuan: Buat surat klaim, ringkasan, dan kwitansi untuk setiap berkas klaim yang sudah boleh (lengkap dan lolos Tax). Satu-satunya pintu pembuatan
 *   dokumen klaim; berkas yang tertahan dilaporkan dengan alasannya, berkas lain tetap jalan.
 * Caller: app/(dashboard)/claim-workflow/[id]/ClaimDetail.tsx. Izin: claim_workflow.update.
 * Main Functions: POST → { dibuat: id berkas[], tertahan: [{ submissionId, alasan }] }.
 * Side Effects: buatDokumenBerkas: tulis PDF, UPDATE jalur dokumen berkas, jejak audit; PDF lama dihapus.
 */
import { NextResponse } from "next/server";
import { jawabGalatKlaim, requireClaimSession } from "@/lib/claim-workflow";
import { buatDokumenBerkas } from "@/lib/claim-workflow/berkas-db";
import { db } from "@/lib/db";
import { requirePermissionH } from "@/lib/rbac/resolve";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: Request, context: Context) {
    const actor = await requireClaimSession();
    if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    const gate = await requirePermissionH("claim_workflow.update");
    if (gate.response) return gate.response;
    try {
        return NextResponse.json({ ok: true, success: true, ...await buatDokumenBerkas(db, { workflowId: (await context.params).id, aktor: actor }) });
    } catch (error) {
        return jawabGalatKlaim(error, "Gagal membuat dokumen klaim.");
    }
}
