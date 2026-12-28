/*
 * Tujuan: Isi antrean faktur Accurate — yang menunggu, yang ditolak, dan yang TIDAK PASTI —
 *         beserta umur masalahnya, plus tindakan kirim ulang / batalkan antrean.
 * Caller: halaman Antrean Faktur (/antrean-faktur).
 * Dependensi: db invoice_outbox + principal_order_line (sales & outlet), lib/invoice-outbox-actions.
 * Main Functions: GET (ringkasan + daftar), POST (aksi `resend` atau `discard`).
 * Side Effects: POST mengubah/menghapus satu baris antrean + SATU event riwayat dalam transaksi yang
 *   sama (BL-17, lib/invoice-outbox-actions): Buang = DELETE baris + event `buang` berisi salinan
 *   barisnya, jadi kunci SO bebas diantre ulang tetapi jejaknya tidak hilang.
 *
 * Aturan yang tidak boleh dilanggar:
 * - `unknown` TIDAK PERNAH boleh dikirim ulang maupun dihapus dari sini. Tidak ada jawaban
 *   dari Accurate berarti fakturnya MUNGKIN sudah terbentuk, dan faktur ganda di sana tidak
 *   bisa dibatalkan. Penyelesaiannya /api/invoice-outbox/resolve (pencarian + alasan).
 * - `resend` (Antre ulang) SELALU didahului pencarian faktur (owner E2): ketemu = terposting,
 *   tidak dikirim; pencarian gagal = ditolak, tidak ada yang berubah.
 * - Batch yang barisnya masih perlu ditinjau IKUT dihitung eskalasinya. Masalah yang belum
 *   sampai ke antrean bukan berarti tidak ada masalah — justru itu masalah yang diabaikan,
 *   dan itulah yang paling sering menggantung sampai lewat hari (keputusan pengguna 2026-09-11).
 * - Umur masalah dihitung sejak `created_at` — saat faktur masuk antrean dan BELUM sampai ke
 *   Accurate — bukan sejak percobaan terakhir. Kalau dihitung dari `updated_at`, menekan
 *   "Kirim ulang" akan me-reset jam eskalasi, dan masalah yang berumur sehari bisa terlihat
 *   baru semenit. Yang lewat 2 jam adalah bahan eskalasi ke OM (keputusan pengguna).
 */
import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { invoiceOutbox, principalOrderBatch, principalOrderLine } from "@/db/schema";
import { OUTBOX_STATES, type OutboxState } from "@/lib/accurate-invoice-write";
import { aksiAntrean, pencariPenekan } from "@/lib/invoice-outbox-actions";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { salesmanDariPayload } from "@/lib/order-salesman";

export const runtime = "nodejs";

/** Keputusan pengguna 2026-09-11: masalah yang sudah berumur 2 jam tembus ke OM. */
export const ESCALATE_AFTER_MINUTES = 120;

const STATES = OUTBOX_STATES;

/** Kunci jalur laporan principal berbentuk `PRINCIPAL:NO-SO`; order internal memakai uuid. */
function soNoOf(orderId: string): string | null {
    const at = orderId.indexOf(":");
    return at > 0 ? orderId.slice(at + 1) : null;
}

export async function GET(request: NextRequest) {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return gate.response;
    if (!gate.perms?.has("order.view")) {
        return NextResponse.json({ ok: false, error: "Akses antrean faktur tidak diizinkan" }, { status: 403 });
    }

    const wanted = (request.nextUrl.searchParams.get("state") ?? "")
        .split(",").map((value) => value.trim()).filter((value): value is OutboxState => (STATES as readonly string[]).includes(value));
    const onlyOverdue = request.nextUrl.searchParams.get("overdue") === "1";

    // Bawaan: semua yang BELUM selesai. Faktur yang sudah `posted` bukan pekerjaan siapa pun.
    const stateFilter = wanted.length ? inArray(invoiceOutbox.state, wanted) : ne(invoiceOutbox.state, "posted");
    // Yang menunggu putusan Credit Control bukan antrean yang macet: lama tunggunya dihitung di Pemeriksaan Kredit.
    const overdueFilter = sql`${invoiceOutbox.createdAt} < now() - make_interval(mins => ${ESCALATE_AFTER_MINUTES}) AND NOT (${invoiceOutbox.state} = 'queued' AND ${invoiceOutbox.tahanKredit})`;

    const rows = await db.select({
        orderId: invoiceOutbox.orderId, customerNo: invoiceOutbox.customerNo, orderDate: invoiceOutbox.orderDate,
        state: invoiceOutbox.state, attempts: invoiceOutbox.attempts, lastError: invoiceOutbox.lastError,
        accurateNumber: invoiceOutbox.accurateNumber, queuedBy: invoiceOutbox.queuedBy, salesmanPayload: salesmanDariPayload(invoiceOutbox.payload),
        createdAt: invoiceOutbox.createdAt, updatedAt: invoiceOutbox.updatedAt, tahanKredit: invoiceOutbox.tahanKredit,
        ageMinutes: sql<number>`floor(extract(epoch from (now() - ${invoiceOutbox.createdAt})) / 60)::int`,
    }).from(invoiceOutbox)
        .where(onlyOverdue ? and(stateFilter, ne(invoiceOutbox.state, "posted"), overdueFilter) : stateFilter)
        // Yang paling lama menggantung lebih dulu: itulah yang paling dekat ke eskalasi.
        .orderBy(asc(invoiceOutbox.createdAt)).limit(300);

    // Sales dan nama outlet tidak ada di antrean; untuk jalur laporan principal keduanya
    // diambil dari baris batch lewat nomor SO. Laporan OM wajib menyebut salesnya.
    const soNos = [...new Set(rows.map((row) => soNoOf(row.orderId)).filter(Boolean) as string[])];
    const context = new Map<string, { salesman: string; outlet: string }>();
    if (soNos.length) {
        const lines = await db.selectDistinct({
            soNo: principalOrderLine.soNo,
            salesman: principalOrderLine.salesmanInternal,
            outlet: principalOrderLine.customerName,
        }).from(principalOrderLine).where(inArray(principalOrderLine.soNo, soNos));
        for (const line of lines) {
            if (!context.has(line.soNo)) context.set(line.soNo, { salesman: line.salesman ?? "", outlet: line.outlet ?? "" });
        }
    }

    // Batch yang sudah divalidasi tetapi masih menyisakan baris "review": belum jadi faktur,
    // belum masuk antrean, dan karena itu tidak akan pernah muncul di daftar di atas.
    const batches = await db.select({
        id: principalOrderBatch.id, fileName: principalOrderBatch.fileName,
        principal: principalOrderBatch.principal, uploadedAt: principalOrderBatch.uploadedAt,
        uploadedBy: principalOrderBatch.uploadedBy, reviewCount: principalOrderBatch.reviewCount,
        lineCount: principalOrderBatch.lineCount,
        ageMinutes: sql<number>`floor(extract(epoch from (now() - ${principalOrderBatch.uploadedAt})) / 60)::int`,
    }).from(principalOrderBatch)
        .where(sql`${principalOrderBatch.reviewCount} > 0`)
        .orderBy(asc(principalOrderBatch.uploadedAt)).limit(100);

    const pending = batches.map((row) => ({
        ...row,
        overdue: row.ageMinutes >= ESCALATE_AFTER_MINUTES,
    }));

    const counts = await db.select({ state: invoiceOutbox.state, total: sql<number>`count(*)::int` })
        .from(invoiceOutbox).groupBy(invoiceOutbox.state);
    const [ditahan] = await db.select({ total: sql<number>`count(*)::int` }).from(invoiceOutbox).where(and(eq(invoiceOutbox.state, "queued"), eq(invoiceOutbox.tahanKredit, true)));
    const [overdue] = await db.select({ total: sql<number>`count(*)::int` }).from(invoiceOutbox)
        .where(and(ne(invoiceOutbox.state, "posted"), overdueFilter));

    const batchOverdue = pending.filter((row) => row.overdue);
    return NextResponse.json({
        ok: true,
        escalateAfterMinutes: ESCALATE_AFTER_MINUTES,
        summary: Object.fromEntries(counts.map((row) => [row.state, row.total])),
        // Antre tetapi menunggu putusan Credit Control: tidak ikut terkirim.
        ditahanKredit: ditahan?.total ?? 0,
        // Eskalasi = yang menggantung di ANTREAN + yang masih tertahan di BATCH.
        overdue: (overdue?.total ?? 0) + batchOverdue.length,
        overdueQueue: overdue?.total ?? 0,
        overdueBatches: batchOverdue.length,
        pendingBatches: pending,
        reviewLinesOverdue: batchOverdue.reduce((total, row) => total + row.reviewCount, 0),
        rows: rows.map((row) => {
            const soNo = soNoOf(row.orderId);
            return {
                ...row,
                soNo,
                source: soNo ? "laporan principal" : "order internal",
                // Jalur Heinz (Ekspor invoice Dome) tidak punya baris batch: salesnya dari payload, seperti order internal.
                salesman: (soNo ? context.get(soNo)?.salesman : undefined) ?? row.salesmanPayload ?? "",
                outlet: soNo ? context.get(soNo)?.outlet ?? "" : "",
                overdue: row.state !== "posted" && !(row.state === "queued" && row.tahanKredit) && row.ageMinutes >= ESCALATE_AFTER_MINUTES,
            };
        }),
    });
}

export async function POST(request: NextRequest) {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return gate.response;
    if (!gate.perms?.has("order.edit")) {
        return NextResponse.json({ ok: false, error: "Hanya petugas yang boleh melepas ulang faktur" }, { status: 403 });
    }
    const body = await request.json().catch(() => ({}));
    const orderId = String(body?.orderId ?? "").trim();
    const action = String(body?.action ?? "").trim();
    if (!orderId) return NextResponse.json({ ok: false, error: "orderId wajib diisi" }, { status: 400 });
    if (action !== "resend" && action !== "discard") {
        return NextResponse.json({ ok: false, error: "action harus `resend` atau `discard`" }, { status: 400 });
    }

    // E2: antre ulang selalu didahului pencarian faktur dengan sesi Accurate PENEKAN (baca saja).
    const pencari = action === "resend" ? await pencariPenekan(db, String(gate.session?.user?.id ?? "")) : null;
    const result = await aksiAntrean(db, {
        orderId, action,
        actor: String(gate.session?.user?.email ?? gate.session?.user?.id ?? ""),
        // Alasan dicatat bila dikirim (dialog Buang S6c mewajibkannya di layar).
        reason: String(body?.reason ?? "").trim().slice(0, 1000),
        ...(pencari ? { cari: pencari.cari, targetDb: pencari.targetDb } : {}),
    });
    return NextResponse.json(result.body, { status: result.status });
}
