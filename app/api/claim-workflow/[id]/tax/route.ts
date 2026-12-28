/*
 * Tujuan: Pemeriksaan Tax per berkas klaim (owner 6 Nov dan 24 Des 2026; Q236, Q237): Claim mengirim, tim Tax menyetujui atau mengembalikan dengan catatan.
 * Caller: app/(dashboard)/claim-workflow/[id]/ClaimDetail.tsx.
 * Izin: kirim = claim_workflow.update + peran admin/claim; setujui dan kembalikan = claim_workflow.tax_review, hanya tim Tax (aksiTax menolak Admin, pengelola
 *   klaim, dan siapa pun yang mengirim atau mengubah isi berkasnya).
 * Main Functions: POST { action, berkas: [{ id, sidik }], note? }: sidik = isi yang dilihat pelaku; semua berkas berhasil atau tidak satu pun.
 * Side Effects: aksiTax: INSERT claim_tax_review + claim_audit_log.
 */
import { NextResponse } from "next/server";
import { jawabGalatKlaim, requireClaimSession } from "@/lib/claim-workflow";
import { AKSI_TAX, type JenisTax } from "@/lib/claim-workflow/tax";
import { aksiTax } from "@/lib/claim-workflow/tax-db";
import { db } from "@/lib/db";
import { requirePermissionH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ id: string }> };

const isAksi = (v: unknown): v is JenisTax => typeof v === "string" && Object.hasOwn(AKSI_TAX, v);
const isBerkas = (v: unknown): v is Array<{ id: string; sidik: string }> => Array.isArray(v) && v.length > 0 && v.every((b) => typeof b?.id === "string" && typeof b?.sidik === "string");

export async function POST(request: Request, context: Context) {
    const actor = await requireClaimSession();
    if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    const body = (await request.json().catch(() => null)) as { action?: unknown; berkas?: unknown; note?: unknown } | null;
    const aksi = body?.action;
    if (!isAksi(aksi)) return NextResponse.json({ ok: false, code: "CLAIM_TAX_INVALID_ACTION", error: `Aksi tidak dikenal. Pilih salah satu: ${Object.keys(AKSI_TAX).join(", ")}.` }, { status: 400 });
    const gate = aksi === "kirim" ? await requirePermissionH("claim_workflow.update") : await requirePermissionH("claim_workflow.tax_review");
    if (gate.response) return gate.response;
    if (aksi === "kirim" && actor.role !== "admin" && actor.role !== "claim") {
        return NextResponse.json({ ok: false, code: "CLAIM_TAX_FORBIDDEN", error: "Hanya tim Klaim yang bisa mengirim berkas ke Tax." }, { status: 403 });
    }
    if (!isBerkas(body?.berkas)) return NextResponse.json({ ok: false, code: "CLAIM_TAX_BERKAS_REQUIRED", error: "Pilih berkas yang diproses." }, { status: 400 });
    if (body.note != null && typeof body.note !== "string") return NextResponse.json({ ok: false, code: "CLAIM_TAX_INVALID_NOTE", error: "Catatan tidak terbaca. Tulis ulang." }, { status: 400 });
    try {
        await aksiTax(db, { workflowId: (await context.params).id, aksi, berkas: body.berkas, catatan: body.note?.trim() ?? "", aktor: { id: actor.id, name: actor.name, role: actor.role, izin: gate.perms! } });
        return NextResponse.json({ ok: true, success: true });
    } catch (error) {
        return jawabGalatKlaim(error, "Gagal menyimpan pemeriksaan Tax.");
    }
}
