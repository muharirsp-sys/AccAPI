/*
 * Tujuan: Membuka bukti pembayaran OFF Program: PDF ringkasan buatan sistem (bawaan) atau, dengan `?berkas=bank`, berkas bukti transfer yang dilampirkan Keuangan.
 *   Supervisor hanya bisa membuka milik pengajuannya sendiri; yang bukan miliknya dijawab 404 yang sama.
 * Caller: opc/ObjectPageBatch (kolom Bukti), opc/peran/Keuangan, opc/peran/Incaso. Dependensi: lib/off-program-control/bukti-bank, lib/rbac/resolve (off_program_control.view).
 * Main Functions: GET. Side Effects: DB read + baca berkas. Tidak menulis.
 */
import { NextResponse } from "next/server";
import fs from "node:fs";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { offBatch, offPayment } from "@/db/schema";
import { requireOffSession } from "@/lib/off-program-control";
import { bacaBuktiBank } from "@/lib/off-program-control/bukti-bank";
import { MIME_BUKTI } from "@/lib/kasir/bukti";
import { requirePermissionH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ paymentId: string }> };

export async function GET(request: Request, context: Context) {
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
        if (new URL(request.url).searchParams.get("berkas") === "bank") {
            const bank = await bacaBuktiBank(payment.id);
            if (!bank) return NextResponse.json({ ok: false, error: "Berkas bukti transfer tidak ditemukan." }, { status: 404 });
            return new NextResponse(new Uint8Array(bank.isi), {
                headers: {
                    "Content-Type": MIME_BUKTI[bank.jenis],
                    "Content-Disposition": `inline; filename="bukti-transfer-ke${payment.paymentNo}.${bank.jenis}"`,
                    "X-Content-Type-Options": "nosniff",
                    // Berkas unggahan: gambar dikurung sandbox; PDF tidak, karena penampil PDF Chrome jadi kosong (sama dengan bukti di Pantau).
                    ...(bank.jenis === "pdf" ? {} : { "Content-Security-Policy": "sandbox" }),
                    "Cache-Control": "private, no-store",
                },
            });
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
