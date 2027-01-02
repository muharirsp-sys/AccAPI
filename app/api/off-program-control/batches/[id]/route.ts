/*
 * Tujuan: API detail dan revisi pengajuan OFF Program Control.
 * Caller: Halaman OFF Program Control saat membuka detail atau menyimpan revisi.
 * Dependensi: Better Auth OFF session, Drizzle SQLite, helper workflow/data OFF.
 * Main Functions: GET detail pengajuan, PATCH revisi pengajuan.
 * Side Effects: DB read/write, audit log OFF; GET memeriksa ada tidaknya berkas bukti transfer (lib/off-program-control/bukti-bank).
 */

import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { offBatch, offBatchItem, offPayment } from "@/db/schema";
import { PESAN_ALASAN_LAINNYA, PESAN_CARA_BAYAR, bebanItem, catatanTipeLainnya, computeOffFinancePaymentSummary, computeOffPaymentSummary, findOffNoSuratConflicts, galatNominalItem, getNextOffBatchNumber, getPrincipleByCode, getPrincipleByName, getBatchWithItems, isOffPeriodClosedForBatch, nilaiKembar, normalizeOffPaymentMethod, parseCurrency, publicBatch, publicPayment, requireOffSession, resolveProgramTypeForSave, writeOffAudit } from "@/lib/off-program-control";
import { denganBuktiBank } from "@/lib/off-program-control/bukti-bank";
import { requirePermissionH, resolveRequestPermissionsH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ id: string }> };

function asNumber(value: unknown) {
    return parseCurrency(value);
}

// PPh masih HOLD. NOTE: PPh disiapkan nullable di level item/toko, tetapi
// perhitungan final ditahan karena masih terkait format kwitansi setelah pembayaran.
function nullableNumber(value: unknown) {
    if (value === undefined || value === null || value === "") return null;
    const parsed = parseCurrency(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function bool(value: unknown) {
    return value === true || value === "true" || value === 1 || value === "1";
}

function normalizeItemNoRekening(value: unknown, caraBayar: string) {
    const noRekening = String(value || "").trim();
    if (caraBayar === "Transfer" && !noRekening) {
        throw new Error("No Rekening wajib diisi untuk baris Transfer.");
    }
    return caraBayar === "Transfer" ? noRekening : null;
}

function isSupervisorEditableBatch(batch: typeof offBatch.$inferSelect) {
    return !batch.locked && (
        batch.status === "Draft" ||
        batch.status === "Returned by SM" ||
        batch.status === "Returned by Claim" ||
        batch.smStatus === "Returned" ||
        batch.claimStatus === "Returned"
    );
}

function isPatchableStatus(batch: typeof offBatch.$inferSelect) {
    return ["Draft", "Returned by SM", "Returned by Claim"].includes(batch.status) || batch.smStatus === "Returned" || batch.claimStatus === "Returned";
}

const OFF_BATCH_EDIT_CONFLICT = "OFF_BATCH_EDIT_CONFLICT";
const OFF_BATCH_PAID_CONFLICT = "OFF_BATCH_PAID_CONFLICT";

function maskItemRekening(
    items: Array<typeof offBatchItem.$inferSelect>,
    canSeeRekening: boolean,
) {
    return items.map((item) => ({
        ...item,
        noRekening: canSeeRekening ? item.noRekening : null,
    }));
}

function periodText(item: Record<string, unknown>) {
    const periodeAwal = String(item.periodeAwal || "").trim();
    const periodeAkhir = String(item.periodeAkhir || "").trim();
    if (periodeAwal && periodeAkhir) return `${periodeAwal} - ${periodeAkhir}`;
    return String(item.periode || periodeAwal || periodeAkhir || "");
}

function batchSummary(items: Array<typeof offBatchItem.$inferSelect>) {
    const paymentSummary = computeOffPaymentSummary(items);
    return {
        totalRows: items.length,
        totalNominal: items.reduce((total, item) => total + Number(item.nominal || 0), 0),
        transfer: paymentSummary.transfer,
        tunai: paymentSummary.tunai,
        potongTagihan: paymentSummary.potongTagihan,
        bebanDistributor: paymentSummary.bebanDistributor,
    };
}

export async function GET(_request: Request, context: Context) {
    const actor = await requireOffSession();
    if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
    const access = await resolveRequestPermissionsH();
    if (access.response) return access.response;
    const perms = access.perms!;
    if (!perms.has("off_program_control.view")) {
        return NextResponse.json({ ok: false, error: "Akun Anda belum punya akses OFF Program Control." }, { status: 403 });
    }

    try {
        const { id } = await context.params;
        const data = await getBatchWithItems(id);
        if (!data) return NextResponse.json({ ok: false, error: "Batch tidak ditemukan." }, { status: 404 });
        // Isolasi per-supervisor: SPV tidak boleh membaca detail pengajuan milik SPV lain
        // (tutup celah akses langsung via API). Role lain tidak terpengaruh.
        if (actor.role === "supervisor" && data.batch.createdBy !== actor.id) {
            return NextResponse.json({ ok: false, error: "Batch tidak ditemukan." }, { status: 404 });
        }
        const summary = batchSummary(data.items);
        // No Rekening item hanya terlihat oleh Finance/Admin, atau Supervisor pemilik
        // saat batch masih editable. Field batch legacy tidak dipakai UI baru.
        const canSeeRekening =
            perms.has("off_program_control.finance_payment") ||
            (actor.role === "supervisor" && data.batch.createdBy === actor.id && isSupervisorEditableBatch(data.batch));
        return NextResponse.json({
            ok: true,
            batch: { ...publicBatch(data.batch), noRekening: null },
            items: maskItemRekening(data.items, canSeeRekening),
            payments: await denganBuktiBank(data.payments.map(publicPayment)),
            summary,
            paymentSummary: computeOffFinancePaymentSummary(summary.totalNominal, data.payments),
        });
    } catch (error) {
        console.error("[OFF BATCH DETAIL ERROR]", error);
        return NextResponse.json({ ok: false, error: "Gagal mengambil detail batch." }, { status: 500 });
    }
}

export async function PATCH(request: Request, context: Context) {
    try {
        const actor = await requireOffSession();
        if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
        const gate = await requirePermissionH("off_program_control.edit_returned_batch");
        if (gate.response) return gate.response;

        const { id } = await context.params;
        const data = await getBatchWithItems(id);
        if (!data) return NextResponse.json({ ok: false, error: "Pengajuan tidak ditemukan." }, { status: 404 });
        if (actor.role !== "admin" && await isOffPeriodClosedForBatch(data.batch)) {
            return NextResponse.json({ ok: false, error: "Periode ini sudah ditutup, jadi tidak bisa diubah." }, { status: 409 });
        }
        if (data.batch.locked) return NextResponse.json({ ok: false, error: "Batch sudah disetujui SM dan terkunci untuk Supervisor." }, { status: 409 });
        if (!isPatchableStatus(data.batch)) {
            return NextResponse.json({ ok: false, error: "Batch hanya bisa diedit saat berstatus Draf atau Dikembalikan dan belum terkunci." }, { status: 409 });
        }

        const body = await request.json().catch(() => ({}));
        const now = new Date();
        const nextPrinciple = body.principleName ? getPrincipleByName(String(body.principleName)) : getPrincipleByCode(data.batch.principleCode);
        if (!nextPrinciple) return NextResponse.json({ ok: false, error: "Principal tidak dikenali." }, { status: 400 });
        if (body.principleCode && String(body.principleCode) !== nextPrinciple.code) {
            return NextResponse.json({ ok: false, error: "Kode principal tidak sesuai dengan principal yang dipilih." }, { status: 400 });
        }

        const bulan = body.bulan ? String(body.bulan).padStart(2, "0") : data.batch.bulan;
        const tahun = body.tahun ? String(body.tahun) : data.batch.tahun;
        const numberScopeChanged =
            nextPrinciple.code !== data.batch.principleCode ||
            bulan !== data.batch.bulan ||
            tahun !== data.batch.tahun;
        let gelombang = data.batch.gelombang;
        let noPengajuan = data.batch.noPengajuan;
        if (numberScopeChanged) {
            const nextNumber = await getNextOffBatchNumber({
                principleCode: nextPrinciple.code,
                bulan,
                tahun,
                createdByRole: data.batch.createdByRole,
                excludeBatchId: id,
            });
            gelombang = nextNumber.gelombang;
            noPengajuan = nextNumber.noPengajuan;
        }

        const patch: Partial<typeof offBatch.$inferInsert> = {
            noPengajuan,
            gelombang,
            principleCode: nextPrinciple.code,
            principleName: nextPrinciple.name,
            bulan,
            tahun,
            supervisorName: body.supervisorName ? String(body.supervisorName) : data.batch.supervisorName,
            // Field batch legacy dipertahankan nullable, flow baru memakai item.noRekening.
            noRekening: data.batch.noRekening || null,
            updatedAt: now,
        };

        // AM-021 (H03): SEMUA validasi & normalisasi item terjadi sebelum menulis apa pun — dulu header
        // sudah di-update dan item sudah DIHAPUS saat baris ke-n ternyata invalid (400 + item hilang).
        let itemValues: Array<typeof offBatchItem.$inferInsert> | null = null;
        const legacyMigrations: Array<{ rowNo: number; originalType: string; normalizedType: string; forced: boolean }> = [];
        if (Array.isArray(body.items)) {
            if (body.items.length === 0) return NextResponse.json({ ok: false, error: "Isi minimal satu item." }, { status: 400 });
            const galat = galatNominalItem(body.items);
            if (galat) return NextResponse.json({ ok: false, error: galat }, { status: 400 });
            // Validasi duplikat No Surat (per principle, kecuali batch yang sudah Cancelled by OM).
            const force = body.forceDuplicateNoSurat === true || body.forceDuplicateNoSurat === "true";
            const candidateNoSurats = (body.items as Array<Record<string, unknown>>)
                .map((item) => String(item.noSurat || "").trim())
                .filter((value) => value.length > 0);

            // Catatan (#4): No Surat boleh sama DALAM satu pengajuan/batch.
            // Validasi duplikat intra-payload sengaja dilonggarkan sesuai kebutuhan bisnis.
            // Validasi lintas-batch (per principle) tetap dipertahankan dengan bypass `force`.

            if (!force && candidateNoSurats.length > 0) {
                const conflictMap = await findOffNoSuratConflicts({
                    principleCode: nextPrinciple.code,
                    noSurats: candidateNoSurats,
                    excludeBatchId: id,
                });
                if (conflictMap.size > 0) {
                    const conflicts = Array.from(conflictMap.values()).flat();
                    return NextResponse.json({
                        ok: false,
                        code: "DUPLICATE_NO_SURAT",
                        message: `No Surat berikut sudah pernah dipakai pada principal ${nextPrinciple.name}: ${Array.from(conflictMap.keys()).join(", ")}. Pastikan bukan pengajuan ganda sebelum melanjutkan.`,
                        principleCode: nextPrinciple.code,
                        principleName: nextPrinciple.name,
                        conflicts,
                    }, { status: 409 });
                }
            }

            itemValues = (body.items as Array<Record<string, unknown>>).map((item, index) => {
                const resolvedType = resolveProgramTypeForSave(
                    item.type ?? item.normalizedType,
                    item.originalType,
                );
                if (resolvedType.typeIsLegacy) {
                    legacyMigrations.push({
                        rowNo: index + 1,
                        originalType: resolvedType.originalType,
                        normalizedType: resolvedType.normalizedType,
                        forced: resolvedType.forcedToFallback,
                    });
                }
                return {
                    id: randomUUID(),
                    batchId: id,
                    itemNo: index + 1,
                    rowNo: index + 1,
                    noSurat: String(item.noSurat || "").trim(),
                    namaProgram: String(item.namaProgram || item.program || `Program ${index + 1}`),
                    periode: periodText(item),
                    toko: String(item.toko || ""),
                    barang: String(item.barang || ""),
                    nominal: asNumber(item.nominal),
                    caraBayar: normalizeOffPaymentMethod(item.caraBayar),
                    noRekening: normalizeItemNoRekening(item.noRekening, normalizeOffPaymentMethod(item.caraBayar)),
                    type: resolvedType.normalizedType,
                    normalizedType: resolvedType.normalizedType,
                    originalType: resolvedType.originalType || resolvedType.normalizedType,
                    typeIsLegacy: resolvedType.typeIsLegacy,
                    typeNote: catatanTipeLainnya(resolvedType.normalizedType, item.typeNote, resolvedType.originalType, resolvedType.forcedToFallback),
                    beban: bebanItem(item.beban),
                    // PPh HOLD: nullable, tidak memblokir submit.
                    pphExempt: bool(item.pphExempt),
                    pphAmount: nullableNumber(item.pphAmount),
                    adjustmentPph: nullableNumber(item.adjustmentPph),
                    deadline: String(item.deadline || ""),
                    kwt: bool(item.kwt),
                    skp: bool(item.skp),
                    fp: bool(item.fp),
                    pc: bool(item.pc),
                    foto: bool(item.foto),
                    rekap: bool(item.rekap),
                    others: bool(item.others),
                    othersText: String(item.othersText || ""),
                    createdAt: now,
                    updatedAt: now,
                };
            });
        }

        // Header + ganti item + audit = satu transaksi di bawah lock baris batch: tanpa lock, dua simpan
        // bersamaan sama-sama DELETE lalu INSERT dan item berlipat (DELETE kedua tak melihat item baru).
        await db.transaction(async (tx) => {
            const [fresh] = await tx.select().from(offBatch).where(eq(offBatch.id, id)).for("no key update");
            // Status bisa berubah (approve/lock SM, tutup periode) sejak cek di atas — cek ulang di bawah lock.
            if (!fresh || fresh.locked || !isPatchableStatus(fresh)
                || (actor.role !== "admin" && await isOffPeriodClosedForBatch(fresh, tx))) {
                throw new Error(OFF_BATCH_EDIT_CONFLICT);
            }
            // S6-0b: DELETE+INSERT item membuang kolom finance_* (status/ID/nominal bayar per item) — batch yang
            // sudah punya pembayaran Keuangan tidak boleh diedit lewat jalur ini (cek di bawah lock).
            const [payment] = await tx.select({ id: offPayment.id }).from(offPayment).where(eq(offPayment.batchId, id)).limit(1);
            if (payment || Number(fresh.paidAmount || 0) > 0) throw new Error(OFF_BATCH_PAID_CONFLICT);
            await tx.update(offBatch).set(patch).where(eq(offBatch.id, id));
            if (itemValues) {
                await tx.delete(offBatchItem).where(eq(offBatchItem.batchId, id));
                await tx.insert(offBatchItem).values(itemValues);
                if (legacyMigrations.length > 0) {
                    await writeOffAudit({
                        batchId: id,
                        actor,
                        action: "legacy_type_migrated",
                        fromStatus: fresh.status,
                        toStatus: fresh.status,
                        note: `Tipe program lama disesuaikan otomatis untuk ${legacyMigrations.length} item.`,
                        metadata: { migrations: legacyMigrations },
                    }, tx);
                }
            }
            await writeOffAudit({ batchId: id, actor, action: "update_batch", fromStatus: fresh.status, toStatus: fresh.status }, tx);
        });
        const updated = await getBatchWithItems(id);
        return NextResponse.json({
            ok: true,
            batch: updated ? publicBatch(updated.batch) : null,
            items: updated?.items || [],
            payments: updated?.payments.map(publicPayment) || [],
            summary: updated ? batchSummary(updated.items) : { totalRows: 0, totalNominal: 0 },
            paymentSummary: updated ? computeOffFinancePaymentSummary(batchSummary(updated.items).totalNominal, updated.payments) : { totalNominal: 0, totalPaid: 0, remainingAmount: 0, isFullyPaid: false },
        });
    } catch (error) {
        console.error("[OFF BATCH PATCH ERROR]", error);
        const message = error instanceof Error ? error.message : "";
        if (message === OFF_BATCH_PAID_CONFLICT) {
            // "terkunci" dicocokkan KONFLIK_STATUS di SpvForm.tsx (dialog muat ulang).
            return NextResponse.json({ ok: false, error: "Batch sudah dibayar Keuangan dan terkunci, jadi item tidak bisa diedit lagi. Muat ulang halaman." }, { status: 409 });
        }
        if (message === OFF_BATCH_EDIT_CONFLICT) {
            return NextResponse.json({ ok: false, error: "Status batch baru saja berubah (terkunci, diproses, atau periodenya ditutup). Muat ulang sebelum mengedit." }, { status: 409 });
        }
        if (message === PESAN_CARA_BAYAR || message === PESAN_ALASAN_LAINNYA || message === "No Rekening wajib diisi untuk baris Transfer.") {
            return NextResponse.json({ ok: false, error: message }, { status: 400 });
        }
        if (nilaiKembar(error, "no_pengajuan")) {
            return NextResponse.json({ ok: false, error: "Nomor pengajuan ini baru saja dipakai orang lain. Perubahan belum tersimpan. Simpan sekali lagi." }, { status: 409 });
        }
        return NextResponse.json({ ok: false, error: "Gagal menyimpan perubahan batch." }, { status: 500 });
    }
}
