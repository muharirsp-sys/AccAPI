/*
 * Tujuan: API verifikasi final Klaim setelah pembayaran Keuangan.
 * Caller: Halaman OFF Program Control tab Klaim.
 * Dependensi: Better Auth OFF session, Drizzle SQLite, checklist dokumen final, helper pembayaran OFF.
 * Main Functions: POST final-claim complete/remind; item + batch + audit satu transaksi di bawah kunci baris batch.
 * Side Effects: DB write SQLite dan audit log OFF.
 */

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { offBatch, offBatchItem } from "@/db/schema";
import {
  bebanItem,
  canOpenFinalClaim,
  computeOffFinancePaymentSummary,
  computeOffPaymentSummary,
  getBatchWithItems,
  hasMinimalFinalChecklist,
  isOffPeriodClosedForBatch,
  paymentsHaveProofs,
  publicBatch,
  requireOffSession,
  resolveAlasanSendiri,
  writeOffAudit,
} from "@/lib/off-program-control";
import { requirePermissionH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ id: string }> };

const OFF_FINAL_CONFLICT = "OPC_FINAL_CONFLICT";

/** Kunci baris batch lalu periksa ulang: pengajuan yang sudah selesai atau periodenya ditutup tidak tertulis ulang oleh layar lama. */
async function kunciFinal(tx: Pick<typeof db, "select">, id: string, admin: boolean) {
  const [fresh] = await tx.select().from(offBatch).where(eq(offBatch.id, id)).for("no key update");
  if (!fresh || !canOpenFinalClaim(fresh) || (!admin && await isOffPeriodClosedForBatch(fresh, tx)))
    throw new Error(OFF_FINAL_CONFLICT);
}

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireOffSession();
    if (!actor)
      return NextResponse.json(
        { ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." },
        { status: 401 },
      );
    const gate = await requirePermissionH("off_program_control.claim_final");
    if (gate.response) return gate.response;
    const { id } = await context.params;
    const data = await getBatchWithItems(id);
    if (!data)
      return NextResponse.json(
        { ok: false, error: "Pengajuan tidak ditemukan." },
        { status: 404 },
      );
    if (actor.role !== "admin" && await isOffPeriodClosedForBatch(data.batch)) {
      return NextResponse.json(
        { ok: false, error: "Periode ini sudah ditutup, jadi tidak bisa diubah." },
        { status: 409 },
      );
    }
    const itemSummary = computeOffPaymentSummary(data.items);
    const paymentSummary = computeOffFinancePaymentSummary(
      itemSummary.total,
      data.payments,
    );
    if (!canOpenFinalClaim(data.batch)) {
      return NextResponse.json(
        { ok: false, error: "Pengajuan belum dibayar Keuangan." },
        { status: 409 },
      );
    }
    if (!paymentSummary.isFullyPaid) {
      return NextResponse.json(
        {
          ok: false,
          error: "Pembayaran belum lunas, jadi belum bisa disetujui Klaim.",
        },
        { status: 409 },
      );
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || body.decision || "complete");
    const note = String(body.note || body.finalClaimNote || "").trim();
    const claimRefs = Array.isArray(body.claimRefs) ? body.claimRefs : [];
    const inputVerifiedAmount = body.verifiedAmount !== undefined && body.verifiedAmount !== null
      ? Number(body.verifiedAmount)
      : null;
    const now = new Date();

    if (action === "remind_incomplete_documents") {
      if (!note)
        return NextResponse.json(
          {
            ok: false,
            error:
              "Catatan verifikasi final wajib diisi untuk mengirim pengingat kelengkapan belum lengkap.",
          },
          { status: 400 },
        );
      await db.transaction(async (tx) => {
        await kunciFinal(tx, id, actor.role === "admin");
        await tx
          .update(offBatch)
          .set({
            status: "Paid",
            financeStatus: "Paid",
            finalStatus: "Incomplete Documents",
            finalClaimNote: note,
            locked: true,
            updatedAt: now,
          })
          .where(eq(offBatch.id, id));
        await writeOffAudit({
          batchId: id,
          actor,
          action: "final_remind_incomplete_documents",
          fromStatus: data.batch.finalStatus,
          toStatus: "Incomplete Documents",
          note,
          metadata: {
            totalPaid: paymentSummary.totalPaid,
            totalNominal: paymentSummary.totalNominal,
          },
        }, tx);
      });
      const updated = await getBatchWithItems(id);
      return NextResponse.json({
        ok: true,
        message:
          "Pengingat kelengkapan tampil di aplikasi untuk Sales Manager dan Supervisor. Batch tetap menunggu verifikasi final Klaim.",
        batch: updated ? publicBatch(updated.batch) : null,
      });
    }

    if (action !== "complete")
      return NextResponse.json(
        { ok: false, error: "Tindakan tidak dikenali." },
        { status: 400 },
      );
    const sendiri = resolveAlasanSendiri(data.batch.createdBy, actor.id, body.alasanSendiri);
    if (!sendiri.ok)
      return NextResponse.json({ ok: false, error: sendiri.error }, { status: 400 });
    if (data.payments.length === 0)
      return NextResponse.json(
        {
          ok: false,
          error: "Pembayaran belum lunas, jadi belum bisa disetujui Klaim.",
        },
        { status: 409 },
      );
    if (!paymentsHaveProofs(data.payments)) {
      return NextResponse.json(
        {
          ok: false,
          error: "Semua pembayaran wajib memiliki bukti pembayaran.",
        },
        { status: 400 },
      );
    }
    if (paymentSummary.totalPaid !== paymentSummary.totalNominal) {
      return NextResponse.json(
        {
          ok: false,
          error: "Pembayaran belum lunas, jadi belum bisa disetujui Klaim.",
        },
        { status: 409 },
      );
    }

    type ClaimRef = {
      itemId: string;
      noSurat: string;
      noClaim: string;
      finalKwt: boolean;
      finalSkp: boolean;
      finalFp: boolean;
      finalPc: boolean;
      finalFoto: boolean;
      finalRekap: boolean;
      finalOthers: boolean;
      finalOthersText: string;
      finalCompletenessNote: string;
    };

    const sanitizedClaimRefs: ClaimRef[] = claimRefs.map(
      (ref: Record<string, unknown>) => ({
        itemId: String(ref.itemId || "").trim(),
        noSurat: String(ref.noSurat || "").trim(),
        noClaim: String(ref.noClaim || "").trim(),
        finalKwt: ref.finalKwt === true || ref.finalKwt === "true",
        finalSkp: ref.finalSkp === true || ref.finalSkp === "true",
        finalFp: ref.finalFp === true || ref.finalFp === "true",
        finalPc: ref.finalPc === true || ref.finalPc === "true",
        finalFoto: ref.finalFoto === true || ref.finalFoto === "true",
        finalRekap: ref.finalRekap === true || ref.finalRekap === "true",
        finalOthers: ref.finalOthers === true || ref.finalOthers === "true",
        finalOthersText: String(ref.finalOthersText || "").trim(),
        finalCompletenessNote: String(ref.finalCompletenessNote || "").trim(),
      }),
    );

    const claimRefMap = new Map<string, ClaimRef>(
      sanitizedClaimRefs.map((ref): [string, ClaimRef] => [ref.itemId, ref]),
    );

    // Validasi: setiap item yang punya noSurat wajib punya noClaim, kecuali item DM (dananya sudah di distributor, tidak diklaim).
    const missingNoClaim = data.items
      .filter((item) => String(item.noSurat || "").trim())
      .filter((item) => bebanItem(item.beban) === "CL")
      .filter((item) => !claimRefMap.get(item.id)?.noClaim)
      .map((item) => String(item.noSurat || "").trim());

    if (missingNoClaim.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          error: `No Claim wajib diisi untuk No Surat: ${missingNoClaim.join(", ")}`,
        },
        { status: 400 },
      );
    }

    // Validasi: setiap item minimal harus punya checklist final yang dianggap cukup
    const missingChecklist = data.items
      .filter((item) => String(item.noSurat || "").trim())
      .filter((item) => {
        const ref = claimRefMap.get(item.id);
        if (!ref) return true;
        return !hasMinimalFinalChecklist(ref);
      })
      .map((item) => String(item.noSurat || "").trim());

    if (missingChecklist.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          error: `Centang minimal satu kelengkapan final untuk No Surat: ${missingChecklist.join(", ")}`,
        },
        { status: 400 },
      );
    }

    // Hitung selisih dana: jika Claim reviewer input verifiedAmount < totalPaid,
    // maka ada selisih yang perlu dikembalikan (refund).
    const effectiveVerifiedAmount = (inputVerifiedAmount !== null && Number.isFinite(inputVerifiedAmount) && inputVerifiedAmount >= 0)
      ? inputVerifiedAmount
      : paymentSummary.totalPaid;
    const overpaidAmount = Math.max(0, paymentSummary.totalPaid - effectiveVerifiedAmount);

    await db.transaction(async (tx) => {
      await kunciFinal(tx, id, actor.role === "admin");
      for (const item of data.items) {
        const ref = claimRefMap.get(item.id);
        if (!ref) continue;

        await tx
          .update(offBatchItem)
          .set({
            noClaim: ref.noClaim,
            finalKwt: ref.finalKwt,
            finalSkp: ref.finalSkp,
            finalFp: ref.finalFp,
            finalPc: ref.finalPc,
            finalFoto: ref.finalFoto,
            finalRekap: ref.finalRekap,
            finalOthers: ref.finalOthers,
            finalOthersText: ref.finalOthersText || null,
            finalCompletenessNote: ref.finalCompletenessNote || null,
            updatedAt: now,
          })
          .where(eq(offBatchItem.id, item.id));
      }

      await tx
        .update(offBatch)
        .set({
          status: overpaidAmount > 0 ? "Overpaid - Pending Refund" : "Completed",
          finalStatus: overpaidAmount > 0 ? "Pending Refund" : "Completed",
          verifiedAmount: effectiveVerifiedAmount,
          refundStatus: overpaidAmount > 0 ? "Pending Refund" : "Not Applicable",
          refundAmount: overpaidAmount > 0 ? overpaidAmount : null,
          totalRefunded: 0,
          finalClaimNote: note,
          locked: true,
          updatedAt: now,
        })
        .where(eq(offBatch.id, id));

      await writeOffAudit({
        batchId: id,
        actor,
        action: overpaidAmount > 0 ? "final_claim_overpaid" : "complete",
        fromStatus: data.batch.finalStatus,
        toStatus: overpaidAmount > 0 ? "Pending Refund" : "Completed",
        note: overpaidAmount > 0
          ? `Realisasi klaim Rp ${effectiveVerifiedAmount.toLocaleString("id-ID")} lebih kecil dari dana keluar Rp ${paymentSummary.totalPaid.toLocaleString("id-ID")}. Selisih Rp ${overpaidAmount.toLocaleString("id-ID")} perlu dikembalikan. ${note}`.trim()
          : note,
        metadata: {
          totalPaid: paymentSummary.totalPaid,
          verifiedAmount: effectiveVerifiedAmount,
          overpaidAmount,
          paymentCount: data.payments.length,
          claimRefs: sanitizedClaimRefs,
          alasanSendiri: sendiri.alasanSendiri,
          sendiriTanpaAlasan: sendiri.sendiriTanpaAlasan ?? false,
        },
      }, tx);
    });
    const updated = await getBatchWithItems(id);
    return NextResponse.json({
      ok: true,
      message: overpaidAmount > 0
        ? `Verifikasi selesai. Selisih dana Rp ${overpaidAmount.toLocaleString("id-ID")} perlu dikembalikan sebelum batch bisa ditutup sebagai Selesai.`
        : "Verifikasi final selesai. Status batch sekarang Selesai.",
      overpaidAmount,
      refundRequired: overpaidAmount > 0,
      batch: updated ? publicBatch(updated.batch) : null,
    });
  } catch (error) {
    if (error instanceof Error && error.message === OFF_FINAL_CONFLICT)
      return NextResponse.json(
        { ok: false, error: "Pengajuan ini baru saja berubah (sudah diverifikasi atau periodenya ditutup). Muat ulang halaman ini." },
        { status: 409 },
      );
    console.error("[OFF FINAL CLAIM ERROR]", error);
    return NextResponse.json(
      { ok: false, error: "Gagal memproses verifikasi final Klaim." },
      { status: 500 },
    );
  }
}
