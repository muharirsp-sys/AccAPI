/*
 * Tujuan: Mencatat pembayaran item OFF Program oleh Keuangan, atau potong tagihan oleh Incaso (ZONA UANG). Bukti transfer dari bank yang dilampirkan ikut disimpan.
 * Caller: opc/peran/Keuangan.tsx dan opc/peran/Incaso.tsx (FormData).
 * Dependensi: lib/off-program-control (batch, PDF bukti, audit), ./bukti-bank (berkas bank), ./potong-tagihan(-db), lib/dana/db (periksaBayarDana), lib/rbac/resolve.
 * Main Functions: POST -> 200 { batch, payment, payments, paymentSummary } | 400 isian | 403 izin | 409 status berubah atau sudah dibayar | 500.
 * Side Effects: satu transaksi off_payment + off_potong_tagihan + off_batch_item + off_batch + off_audit_log; tulis PDF bukti dan berkas bank sebelum transaksi,
 *   dihapus lagi hanya bila transaksinya pasti batal. Tidak menulis ke Accurate.
 */
import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { db } from "@/lib/db";
import { offBatch, offBatchItem, offPayment, offPotongTagihan } from "@/db/schema";
import { PESAN_CARA_BAYAR, canProcessFinancePayment, computeOffFinancePaymentSummary, computeOffPaymentSummary, generateOffPaymentProofPdf, getBatchWithItems, isOffPeriodClosedForBatch, normalizeOffPaymentMethod, publicBatch, publicPayment, requireOffSession, writeOffAudit } from "@/lib/off-program-control";
import { denganBuktiBank, hapusBuktiBank, siapkanBuktiBank, simpanBuktiBank, type BuktiBank } from "@/lib/off-program-control/bukti-bank";
import { cariFakturPotong, kunciFakturPotong, potonganTerpakai } from "@/lib/off-program-control/potong-tagihan-db";
import { periksaBayarDana } from "@/lib/dana/db";
import { witaToday } from "@/lib/beranda";
import { bebanItem } from "@/lib/off-program-control/constants";
import { nomorFakturKunci, parseAlokasi, periksaAlokasi, type AlokasiPotong } from "@/lib/off-program-control/potong-tagihan";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";

const OFF_PAYMENT_CONFLICT = "AM023_OFF_PAYMENT_CONFLICT";
/** Awalan galat periksa ulang Potong Tagihan di dalam transaksi; sisanya = pesan untuk pengguna. */
const OFF_POTONG_INVALID = "OPC_POTONG_INVALID:";
const IZIN_BAYAR = "off_program_control.finance_payment";
const IZIN_POTONG = "off_program_control.potong_tagihan";

type Context = { params: Promise<{ id: string }> };

function proofMimeOk(type: string) {
    return ["application/pdf", "image/png", "image/jpeg", "image/jpg"].includes(type);
}

function parseItemIds(formData: FormData) {
    const rawValues = formData.getAll("itemIds").flatMap((value) => {
        const text = String(value || "").trim();
        if (!text) return [];
        if (text.startsWith("[")) {
            try {
                const parsed = JSON.parse(text);
                return Array.isArray(parsed) ? parsed.map((item) => String(item || "").trim()) : [];
            } catch {
                return [];
            }
        }
        return text.split(",").map((item) => item.trim());
    });
    return Array.from(new Set(rawValues.filter(Boolean)));
}

export async function POST(request: Request, context: Context) {
    try {
        const actor = await requireOffSession();
        if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
        // Owner 3 Nov 2026: Potong Tagihan dicatat Incaso (potong_tagihan), cara bayar lain oleh Keuangan (finance_payment).
        // Di sini cukup salah satu; kunci yang tepat dicek setelah cara bayar item terpilih diketahui.
        const gate = await resolveRequestPermissionsH();
        if (gate.response) return gate.response;
        if (!gate.perms.has(IZIN_BAYAR) && !gate.perms.has(IZIN_POTONG)) return NextResponse.json({ error: "Akun Anda belum punya izin untuk tindakan ini." }, { status: 403 });
        const { id } = await context.params;
        const data = await getBatchWithItems(id);
        if (!data) return NextResponse.json({ ok: false, error: "Batch tidak ditemukan." }, { status: 404 });
        if (actor.role !== "admin" && await isOffPeriodClosedForBatch(data.batch)) {
            return NextResponse.json({ ok: false, error: "Periode ini sudah ditutup, jadi tidak bisa diubah." }, { status: 409 });
        }
        if (data.batch.smStatus !== "Approved by SM" || data.batch.claimStatus !== "Approved") {
            return NextResponse.json({ ok: false, error: "Batch belum disetujui SM dan Klaim." }, { status: 409 });
        }
        if (data.batch.omStatus !== "Approved") {
            return NextResponse.json({ ok: false, error: "Batch belum disetujui OM." }, { status: 409 });
        }
        if (!canProcessFinancePayment(data.batch)) {
            return NextResponse.json({ ok: false, error: "Batch tidak sedang menunggu pembayaran Keuangan." }, { status: 409 });
        }

        const formData = await request.formData();
        const paymentDate = String(formData.get("paymentDate") || "").trim();
        const senderBank = String(formData.get("senderBank") || "").trim();
        const note = String(formData.get("note") || formData.get("financeNote") || "").trim();
        const proof = formData.get("paymentProof");
        const itemIds = parseItemIds(formData);

        if (!paymentDate) return NextResponse.json({ ok: false, error: "Tanggal bayar wajib diisi." }, { status: 400 });
        if (itemIds.length === 0) return NextResponse.json({ ok: false, error: "Pilih item yang akan dibayar." }, { status: 400 });

        const selectedItems = data.items.filter((item) => itemIds.includes(item.id));
        if (selectedItems.length !== itemIds.length) {
            return NextResponse.json({ ok: false, error: "Ada item yang bukan dari batch ini. Muat ulang, lalu pilih lagi." }, { status: 400 });
        }
        const alreadyPaid = selectedItems.filter((item) => item.financePaymentStatus === "paid" || item.financePaymentId);
        if (alreadyPaid.length > 0) {
            return NextResponse.json({ ok: false, error: "Item yang sudah dibayar tidak boleh dipilih lagi." }, { status: 409 });
        }
        const methods = Array.from(new Set(selectedItems.map((item) => normalizeOffPaymentMethod(item.caraBayar))));
        if (methods.length !== 1) {
            return NextResponse.json({ ok: false, error: "Pilih item dengan cara bayar yang sama." }, { status: 400 });
        }
        const paymentMethod = methods[0];
        const potong = paymentMethod === "Potong Tagihan";
        if (!gate.perms.has(potong ? IZIN_POTONG : IZIN_BAYAR)) {
            return NextResponse.json({ ok: false, error: potong ? "Item Potong Tagihan dicatat oleh Incaso." : "Item ini dibayar oleh Keuangan. Incaso hanya mencatat Potong Tagihan." }, { status: 403 });
        }
        let alokasi: AlokasiPotong[] = [];
        let nomorResmi = new Map<string, string>(); // kunci nomor -> nomor faktur resmi (huruf sesuai Accurate) untuk PDF
        const itemPotong = selectedItems.map((item) => ({ id: item.id, itemNo: item.itemNo, toko: item.toko, nominal: Number(item.nominal || 0) }));
        if (potong) {
            try { alokasi = parseAlokasi(formData.get("alokasi")); } catch { return NextResponse.json({ ok: false, error: "Rincian faktur tidak terbaca. Periksa lagi, lalu coba lagi." }, { status: 400 }); }
            const nomor = alokasi.map((a) => a.nomorFaktur);
            const faktur = await cariFakturPotong(nomor);
            const hasil = periksaAlokasi({ items: itemPotong, alokasi, faktur, terpakai: await potonganTerpakai(nomor) });
            if (!hasil.ok) return NextResponse.json({ ok: false, error: hasil.error }, { status: 400 });
            nomorResmi = new Map([...faktur].map(([kunci, f]) => [kunci, f[0].number]));
        }
        const paidAmount = selectedItems.reduce((total, item) => total + Number(item.nominal || 0), 0);
        if (paidAmount <= 0) return NextResponse.json({ ok: false, error: "Total item yang dipilih wajib lebih dari 0." }, { status: 400 });

        const hasProof = proof instanceof File && proof.size > 0;
        let uploadedProofName: string | null = null;
        let buktiBank: BuktiBank | null = null;
        if (hasProof) {
            const proofFile = proof as File;
            if (!proofMimeOk(proofFile.type)) return NextResponse.json({ ok: false, error: "Bukti pembayaran harus PDF, PNG, JPG, atau JPEG." }, { status: 400 });
            if (proofFile.size > 5 * 1024 * 1024) return NextResponse.json({ ok: false, error: "Ukuran berkas maksimal 5 MB." }, { status: 400 });
            // Isi berkasnya yang menentukan, bukan jenis yang disebut browser.
            buktiBank = await siapkanBuktiBank(proofFile);
            if (!buktiBank) return NextResponse.json({ ok: false, error: "Lampiran bank tidak bisa dibaca. Pakai PDF, PNG, atau JPG yang utuh." }, { status: 400 });
            uploadedProofName = proofFile.name;
        }

        // Q243: item yang memakai Dana Marketing menunggu sumber dananya dipilih dan cukup, atau izin penyetujunya. Diperiksa paling akhir, supaya isian yang salah disebut lebih dulu. Principal yang belum memakai buku dana tidak ditahan.
        if (selectedItems.some((item) => bebanItem(item.beban) === "DM")) {
            const tahan = await periksaBayarDana(id, witaToday());
            if (tahan) return NextResponse.json({ ok: false, error: tahan }, { status: 409 });
        }

        const totalNominal = computeOffPaymentSummary(data.items).total;
        const existingPayments = data.payments;
        const itemPaidBefore = data.items.reduce((total, item) => total + (item.financePaymentStatus === "paid" ? Number(item.financePaidAmount || item.nominal || 0) : 0), 0);
        const totalPaidAfter = itemPaidBefore + paidAmount;
        const paymentNo = existingPayments.reduce((maxNo, payment) => Math.max(maxNo, Number(payment.paymentNo || 0)), 0) + 1;
        const remainingAmount = totalNominal - totalPaidAfter;
        const isFullyPaid = remainingAmount === 0;
        const now = new Date();
        const paymentId = randomUUID();
        const generatedProof = await generateOffPaymentProofPdf({
            batch: data.batch,
            paymentId,
            paymentNo,
            paymentDate,
            paymentMethod,
            paidAmount,
            senderBank,
            note,
            items: selectedItems,
            totalNominal,
            totalPaidAfter,
            remainingAmount,
            isFullyPaid,
            uploadedProofName,
            potongTagihan: potong ? alokasi.map((a) => ({ itemNo: selectedItems.find((item) => item.id === a.itemId)?.itemNo ?? 0, nomorFaktur: nomorResmi.get(nomorFakturKunci(a.nomorFaktur)) ?? a.nomorFaktur, nominal: a.nominal })) : undefined,
        });
        // Berkas dulu, baru pembayaran: kalau berkas gagal ditulis, tidak ada pembayaran yang tercatat tanpa buktinya.
        if (buktiBank) await simpanBuktiBank(paymentId, buktiBank).catch(async (e: unknown) => { await unlink(generatedProof.filePath).catch(() => undefined); throw e; });
        let auditGagal = false;
        const [payment] = await db.transaction(async (tx) => {
            // AM-023 (H12): baca & cek di atas terjadi DI LUAR transaksi — dua pembayaran bersamaan
            // atas item yang sama sama-sama lolos "alreadyPaid". Kunci batch, lalu cek ulang snapshot
            // yang dipakai (item terpilih belum dibayar, nomor pembayaran & total bayar sama).
            // Berubah = 409, tanpa menulis apa pun; bukti PDF di atas memuat angka snapshot itu.
            const [freshBatch] = await tx.select().from(offBatch).where(eq(offBatch.id, id)).for("no key update");
            // Review AM-022/023 M2: status/approval bisa berubah (return/reject) antara cek di atas dan
            // transaksi ini — cek ulang di bawah lock, bukan dari data.batch yang basi.
            if (!freshBatch || !canProcessFinancePayment(freshBatch) || freshBatch.financeStatus !== data.batch.financeStatus
                || (actor.role !== "admin" && await isOffPeriodClosedForBatch(freshBatch, tx))) {
                throw new Error(OFF_PAYMENT_CONFLICT);
            }
            const freshItems = await tx.select({
                id: offBatchItem.id,
                status: offBatchItem.financePaymentStatus,
                paymentRef: offBatchItem.financePaymentId,
                paidAmount: offBatchItem.financePaidAmount,
                nominal: offBatchItem.nominal,
            }).from(offBatchItem).where(eq(offBatchItem.batchId, id)).orderBy(asc(offBatchItem.itemNo));
            const freshPayments = await tx.select({ paymentNo: offPayment.paymentNo }).from(offPayment).where(eq(offPayment.batchId, id));
            const freshPaidBefore = freshItems.reduce((total, item) => total + (item.status === "paid" ? Number(item.paidAmount || item.nominal || 0) : 0), 0);
            const freshNo = freshPayments.reduce((maxNo, p) => Math.max(maxNo, Number(p.paymentNo || 0)), 0) + 1;
            const selectedTaken = freshItems.some((item) => itemIds.includes(item.id) && (item.status === "paid" || item.paymentRef));
            // Review M3: bandingkan sen, bukan float (urutan penjumlahan bisa beda 1 ULP).
            const cents = (n: number) => Math.round(n * 100);
            const selectedGone = itemIds.some((itemId) => !freshItems.some((item) => item.id === itemId));
            if (selectedTaken || selectedGone || cents(freshPaidBefore) !== cents(itemPaidBefore) || freshNo !== paymentNo) {
                throw new Error(OFF_PAYMENT_CONFLICT);
            }
            // Potong Tagihan: kunci per faktur lalu periksa ulang sisa tagihan — dua pencatatan bersamaan (batch lain) atas faktur
            // yang sama tidak boleh sama-sama memakai sisa yang sama.
            let fakturTx: Awaited<ReturnType<typeof cariFakturPotong>> | null = null;
            if (potong) {
                const nomor = alokasi.map((a) => a.nomorFaktur);
                await kunciFakturPotong(tx, nomor);
                fakturTx = await cariFakturPotong(nomor, tx);
                const ulang = periksaAlokasi({ items: itemPotong, alokasi, faktur: fakturTx, terpakai: await potonganTerpakai(nomor, tx) });
                if (!ulang.ok) throw new Error(OFF_POTONG_INVALID + ulang.error);
            }
            const [createdPayment] = await tx.insert(offPayment).values({
            id: paymentId,
            batchId: id,
            paymentNo,
            paymentDate,
            paymentMethod,
            paidAmount,
            senderBank,
            paymentProofName: generatedProof.fileName,
            paymentProofPath: generatedProof.filePath,
            paymentProofMime: generatedProof.mime,
            paymentProofSize: generatedProof.size,
            note,
            createdBy: actor.id,
            createdAt: now,
            updatedAt: now,
            }).returning();
            if (fakturTx) {
                const peta = fakturTx;
                await tx.insert(offPotongTagihan).values(alokasi.map((a) => {
                    const f = peta.get(nomorFakturKunci(a.nomorFaktur))![0];
                    return { id: randomUUID(), batchId: id, itemId: a.itemId, paymentId, invoiceId: f.id, invoiceNo: f.number, customerNo: f.customerNo, customerName: f.customerName, amount: a.nominal, createdBy: actor.id, createdAt: now };
                }));
            }
            for (const item of selectedItems) {
                await tx.update(offBatchItem).set({
                    financePaymentStatus: "paid",
                    financePaidAt: now,
                    financePaymentId: paymentId,
                    financePaidAmount: Number(item.nominal || 0),
                    updatedAt: now,
                }).where(eq(offBatchItem.id, item.id));
            }
            await tx.update(offBatch).set({
            status: isFullyPaid ? "Paid" : "Partial Paid",
            financeStatus: isFullyPaid ? "Paid" : "Partial Paid",
            finalStatus: isFullyPaid ? "Waiting Claim Final Verification" : "Not Started",
            financeNote: note,
            paymentDate,
            paidAmount: totalPaidAfter,
            // Timestamp lunas penuh untuk deteksi SLA verifikasi final "Bermasalah" (#16).
            ...(isFullyPaid ? { paidAt: now } : {}),
            updatedAt: now,
            }).where(eq(offBatch.id, id));
            // S6-0b: audit ikut transaksi — galat audit = seluruh pembayaran di-rollback (dulu pembayaran
            // tersimpan tanpa jejak audit). Penanda: galat di dalam callback = rollback pasti, bukti PDF boleh dibuang.
            await writeOffAudit({
                batchId: id,
                actor,
                action: potong ? "potong_tagihan_added" : "finance_payment_added",
                fromStatus: data.batch.financeStatus,
                toStatus: isFullyPaid ? "Paid" : "Partial Paid",
                note,
                metadata: { paymentNo, itemIds, selectedItemCount: itemIds.length, selectedTotal: paidAmount, paymentMethod, proofName: generatedProof.fileName, uploadedProofName, hasUploadedProof: hasProof, totalPaidAfter, remainingAmount, ...(potong ? { potongTagihan: alokasi } : {}) },
            }, tx).catch((error: unknown) => { auditGagal = true; throw error; });
            return [createdPayment];
        }).catch(async (error: unknown) => {
            // Konflik & galat audit terjadi DI DALAM transaksi (rollback pasti) -> bukti tanpa pembayaran dibuang.
            // Galat lain (mis. saat COMMIT) bisa ambigu: bukti dibiarkan agar pembayaran tersimpan tak kehilangan berkas.
            if (auditGagal || (error instanceof Error && (error.message === OFF_PAYMENT_CONFLICT || error.message.startsWith(OFF_POTONG_INVALID)))) {
                await unlink(generatedProof.filePath).catch(() => undefined); // bukti tanpa pembayaran
                if (buktiBank) await hapusBuktiBank(paymentId);
            }
            throw error;
        });
        const updated = await getBatchWithItems(id);
        const [payments, [dicatat]] = await Promise.all([denganBuktiBank(updated?.payments.map(publicPayment) || []), denganBuktiBank([publicPayment(payment)])]);
        return NextResponse.json({
            ok: true,
            message: potong
                ? (isFullyPaid ? "Potong tagihan dicatat. Pengajuan lunas dan dikirim ke verifikasi final Klaim." : "Potong tagihan dicatat. Item lain pengajuan ini masih menunggu pembayaran.")
                : isFullyPaid
                ? "Pembayaran lunas dan dikirim ke verifikasi final Klaim."
                : "Pembayaran tercatat. Pengajuan masih dibayar sebagian di Keuangan.",
            batch: updated ? publicBatch(updated.batch) : null,
            payment: dicatat,
            payments,
            paymentSummary: updated ? computeOffFinancePaymentSummary(totalNominal, updated.payments) : { totalNominal, totalPaid: totalPaidAfter, remainingAmount, isFullyPaid },
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (message === OFF_PAYMENT_CONFLICT) {
            // Review AM-022/023 LOW: konflik juga bisa dari status/periode yang berubah, bukan hanya pembayaran lain.
            return NextResponse.json({ ok: false, error: "Pengajuan ini baru saja berubah karena ada pembayaran lain, atau status dan periodenya berubah. Muat ulang, lalu pilih item lagi." }, { status: 409 });
        }
        if (message.startsWith(OFF_POTONG_INVALID)) {
            return NextResponse.json({ ok: false, error: message.slice(OFF_POTONG_INVALID.length) }, { status: 409 });
        }
        if (message === PESAN_CARA_BAYAR) {
            return NextResponse.json({ ok: false, error: message }, { status: 400 });
        }
        console.error("[OFF FINANCE PAYMENT ERROR]", error);
        return NextResponse.json({ ok: false, error: "Gagal mencatat pembayaran Keuangan." }, { status: 500 });
    }
}
