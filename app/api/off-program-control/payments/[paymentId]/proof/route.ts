import { NextResponse } from "next/server";
import fs from "node:fs";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { offBatch, offPayment } from "@/db/schema";
import { requireOffSession } from "@/lib/off-program-control";
import { requirePermissionH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ paymentId: string }> };

export async function GET(_request: Request, context: Context) {
    const actor = await requireOffSession();
    if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    const gate = await requirePermissionH("off_program_control.view");
    if (gate.response) return gate.response;

    try {
        const { paymentId } = await context.params;
        const [payment] = await db.select().from(offPayment).where(eq(offPayment.id, paymentId));
        if (!payment) return NextResponse.json({ ok: false, error: "Bukti pembayaran tidak ditemukan." }, { status: 404 });
        // Isolasi per-supervisor: SPV hanya boleh membuka bukti bayar batch miliknya sendiri.
        if (actor.role === "supervisor") {
            const [batch] = await db.select({ createdBy: offBatch.createdBy }).from(offBatch).where(eq(offBatch.id, payment.batchId));
            if (!batch || batch.createdBy !== actor.id) {
                return NextResponse.json({ ok: false, error: "Bukti pembayaran tidak ditemukan." }, { status: 404 });
            }
        }
        if (!payment.paymentProofPath) return NextResponse.json({ ok: false, error: "Pembayaran ini belum punya bukti pembayaran." }, { status: 404 });
        if (!fs.existsSync(payment.paymentProofPath)) return NextResponse.json({ ok: false, error: "Berkas bukti pembayaran tidak ditemukan." }, { status: 404 });
        const stats = fs.statSync(payment.paymentProofPath);
        if (stats.size <= 0) return NextResponse.json({ ok: false, error: "Berkas bukti pembayaran kosong." }, { status: 404 });
        const bytes = fs.readFileSync(payment.paymentProofPath);
        const fileName = (payment.paymentProofName || "bukti-pembayaran").replace(/"/g, "");
        return new NextResponse(bytes, {
            headers: {
                "Content-Type": payment.paymentProofMime || "application/octet-stream",
                "Content-Disposition": `inline; filename="${fileName}"`,
                "Cache-Control": "no-store",
            },
        });
    } catch (error) {
        console.error("[OFF PAYMENT PROOF ERROR]", error);
        return NextResponse.json({ ok: false, error: "Gagal membuka bukti pembayaran." }, { status: 500 });
    }
}
