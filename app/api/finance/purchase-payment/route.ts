/**
 * Tujuan: Command server posting purchase-payment Finance ke Accurate (AM-014 / C.12, DRAFT
 *   zona Accurate write — butuh review manusia). Attempt diklaim di Postgres SEBELUM kirim.
 * Caller: app/(dashboard)/finance/posting.ts (postingPurchasePayment).
 * Dependensi: lib/accurate-write-attempt, lib/accurate-forward, lib/accurate-session, lib/rbac/resolve.
 * Main Functions: POST {clientRef, expectedDatabaseId, payload:[PurchasePaymentItem], lebihBayar?} (lebihBayar = transfer di atas nilai
 *   cek, disimpan di percobaan untuk /api/finance/jurnal-lebih-bayar) -> {state, attemptId, accurateId,
 *   accurateNumber, ...}; tanpa expectedDatabaseId = 400 {claimed:false}; database sesi ≠ expectedDatabaseId = 409
 *   {code: database_changed, claimed:false, live:null} (S6b A-1, sebelum klaim). Selain itu -> {state, attemptId, accurateId,
 *   accurateNumber, message, response, persisted}; 409 {live, generation, currentGeneration} bila attempt hidup
 *   sudah ada; 409 {code: reopened_use_repost, claimed:false} bila subjek sudah dibuka ulang (ADR-004 rilis B, belum ada di sini;
 *   tanpa klaim, tanpa kiriman).
 *   Gagal SEBELUM klaim (validasi, sesi, DB) = {claimed:false}: pasti tidak terkirim (UI tidak mengunci record).
 * Side Effects: INSERT/UPDATE accurate_write_attempt; POST purchase-payment/bulk-save.do ke Accurate.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/rbac/resolve";
import { getAccurateSession } from "@/lib/accurate-session";
import { isAllowedAccurateHost } from "@/lib/api-security";
import { bacaAccurate, forwardAccurate } from "@/lib/accurate-forward";
import {
    attemptStatus, latestAttemptsBySubject, normalizePurchasePaymentPayload, periksaTerhadapSisa, PURCHASE_PAYMENT_OPERATION, purchasePaymentSubject, runGuardedWrite,
} from "@/lib/accurate-write-attempt";
import { tandaCbd } from "@/lib/finance-ui";
import { bacaLebihBayar } from "@/lib/jurnal-lebih-bayar";

const ENDPOINT = "/api/purchase-payment/bulk-save.do";

/** Sisa tagihan + pemasok + cabang Faktur Pembelian (purchase-invoice/list.do bersaring nomor, 50 per permintaan; baca-saja, sesi Finance). */
async function bacaSisaFaktur(target: Parameters<typeof bacaAccurate>[0], nomor: string[]) {
    const baca = bacaAccurate(target);
    const out: Array<{ number: string; sisa: number; vendorNo: string; branchId: number; cbd: string }> = [];
    for (let i = 0; i < nomor.length; i += 50) {
        const payload: Record<string, unknown> = { fields: "id,number,primeOwing,vendor,branch,description", "sp.pageSize": 100, "filter.number.op": "EQUAL" };
        nomor.slice(i, i + 50).forEach((n, k) => { payload[`filter.number.val[${k}]`] = n; });
        const j = await baca("/api/purchase-invoice/list.do", "GET", payload);
        if (!j?.s || !Array.isArray(j.d)) throw new Error("jawaban list.do tidak sah");
        for (const x of j.d as Array<Record<string, unknown>>) {
            const sisa = typeof x.primeOwing === "number" ? x.primeOwing : Number.NaN;
            if (!Number.isFinite(sisa)) throw new Error(`sisa ${String(x.number)} tak terbaca`);
            out.push({ number: String(x.number ?? ""), sisa, vendorNo: String((x.vendor as { vendorNo?: unknown } | undefined)?.vendorNo ?? ""),
                branchId: Number((x.branch as { id?: unknown } | undefined)?.id) || 0, cbd: tandaCbd(x.description) });
        }
    }
    return out;
}

export async function POST(request: Request) {
    // S7-1c (PK-2 owner 12 Okt): posting = finance.update ∧ post_accurate, DAN kunci SELURUH alur dicek SEBELUM Accurate (tinjauan A):
    // bukti /payments/finance/proof (upload_proof) dan catatan ledger sesudahnya /payments/finance/update (transfer). Tanpa itu Accurate
    // bisa terposting lalu ledger 403 = jejak uang terbelah. Kunci diberikan lewat docs/handover/RBAC_S7_1C_KUNCI.sql SEBELUM image ini.
    // Ditolak sebelum klaim = pasti tidak terkirim.
    const gate = await requirePermission(request, "finance.update");
    if (gate.response) return gate.response;
    const kurang = ["finance.post_accurate", "finance.upload_proof", "finance.transfer"].filter((k) => !gate.perms!.has(k));
    if (kurang.length) {
        return NextResponse.json({ error: `Forbidden: butuh permission ${kurang.join(", ")}`, claimed: false }, { status: 403 });
    }

    const body = await request.json().catch(() => null) as { clientRef?: unknown; payload?: unknown; expectedDatabaseId?: unknown; lebihBayar?: unknown } | null;
    const normalized = normalizePurchasePaymentPayload(body?.payload);
    if ("error" in normalized) return NextResponse.json({ error: normalized.error, claimed: false }, { status: 400 });
    const lebihBayar = bacaLebihBayar(body?.lebihBayar, normalized.item.detailInvoice.length);
    if (lebihBayar === undefined) return NextResponse.json({ error: "Kelebihan bayar tidak sah. Muat ulang halaman Finance lalu ulangi. Tidak ada yang dikirim ke Accurate.", claimed: false }, { status: 400 });
    // Tinjauan S6b A-1: database yang DILIHAT Finance di dialog BL-03. Wajib — tanpa itu server tidak tahu database mana yang
    // disetujui (sesi bisa berganti di tab lain antara dialog dan kirim).
    const expectedDatabaseId = typeof body?.expectedDatabaseId === "string" || typeof body?.expectedDatabaseId === "number"
        ? String(body.expectedDatabaseId).trim() : "";
    if (!expectedDatabaseId) {
        return NextResponse.json({ error: "Database Accurate tujuan tidak disebut. Muat ulang halaman Finance lalu ulangi. Tidak ada yang dikirim ke Accurate.", claimed: false }, { status: 400 });
    }
    // Yang dikirim, di-hash dan dijadikan subjek = objek hasil allowlist, bukan kiriman browser.
    const payload = [normalized.item];
    const clientRef = String(body?.clientRef ?? "").slice(0, 300);

    // Semua pemeriksaan yang bisa gagal SEBELUM klaim: gagal di sini = pasti tidak terkirim.
    // Tinjauan S6-0a: galat membaca sesi (DB putus, dekripsi) dulu lolos sebagai 500 -> UI mengunci record sebagai
    // TIDAK PASTI padahal tidak ada yang dikirim.
    let session: Awaited<ReturnType<typeof getAccurateSession>>;
    try {
        session = await getAccurateSession(String(gate.session.user.id));
    } catch (err) {
        console.error("[finance/purchase-payment] baca sesi Accurate gagal:", err);
        return NextResponse.json({ error: "Gagal membaca sesi Accurate. Tidak ada yang dikirim ke Accurate.", claimed: false }, { status: 503 });
    }
    if (!session?.sessionHost || !session.sessionId || !session.accessToken || !session.databaseId) {
        return NextResponse.json({ error: "Sesi Accurate belum lengkap. Login dan open database Accurate dulu.", claimed: false }, { status: 400 });
    }
    if (!isAllowedAccurateHost(session.sessionHost)) {
        return NextResponse.json({ error: "Session host Accurate tidak diizinkan", claimed: false }, { status: 400 });
    }
    // Dicek di server SEBELUM klaim (cek klien saja menyisakan celah waktu): sesi berganti database sejak dialog = tolak.
    if (String(session.databaseId) !== expectedDatabaseId) {
        return NextResponse.json({
            code: "database_changed", claimed: false, live: null,
            error: `Database Accurate berganti sejak dialog dibuka (sekarang ${session.databaseAlias || `ID ${session.databaseId}`}). Tidak ada yang dikirim ke Accurate; muat ulang lalu periksa tujuan.`,
        }, { status: 409 });
    }
    const target = { sessionHost: session.sessionHost, sessionId: session.sessionId, accessToken: session.accessToken };
    // Tahap 3 (tinjauan): sisa tagihan dibaca SERVER sebelum klaim; kiriman yang melebihi sisa / beda pemasok / pembulatan besar
    // ditolak di sini (pasti tidak terkirim), tidak bergantung pada pemeriksaan peramban. Pengecualian: bila himpunan faktur ini
    // sudah punya percobaan yang MENAHAN (terposting / tidak pasti / sedang dikirim) — faktur yang sudah terposting tentu "sudah
    // lunas" — runGuardedWrite di bawah menjawab 409 seperti biasa tanpa mengirim, supaya rekonsiliasi hasil lama tetap jalan.
    let tolak: { status: number; error: string } | null = null;
    try {
        const faktur = await bacaSisaFaktur(target, normalized.item.detailInvoice.map((d) => d.invoiceNo));
        const salah = periksaTerhadapSisa(normalized.item, faktur, clientRef);
        if (salah) tolak = { status: 400, error: `${salah}. Tidak ada yang dikirim ke Accurate.` };
    } catch (err) {
        console.error("[finance/purchase-payment] baca sisa faktur gagal:", err);
        tolak = { status: 503, error: "Sisa tagihan faktur di Accurate tidak terbaca. Tidak ada yang dikirim ke Accurate." };
    }
    if (tolak) {
        let menahan = false;
        try {
            const sub = purchasePaymentSubject(payload[0]);
            const lama = (await latestAttemptsBySubject(db, PURCHASE_PAYMENT_OPERATION, [sub])).get(sub);
            menahan = Boolean(lama && attemptStatus(lama.state, lama.stale) !== "failed");
        } catch (err) {
            console.error("[finance/purchase-payment] baca attempt gagal:", err); // ragu = tolak (tidak ada yang dikirim)
        }
        if (!menahan) return NextResponse.json({ code: "sisa_tidak_cocok", error: tolak.error, claimed: false }, { status: tolak.status });
    }

    let result;
    try {
        result = await runGuardedWrite({
            db,
            operation: PURCHASE_PAYMENT_OPERATION,
            subjectKey: purchasePaymentSubject(payload[0]),
            clientRef,
            targetDbId: String(session.databaseId),
            actor: String(gate.session.user.id),
            payload,
            ...(lebihBayar ? { catatan: { lebih_bayar: lebihBayar } } : {}),
            send: () => forwardAccurate(target, ENDPOINT, "POST", payload),
        });
    } catch (err) {
        // Klaim gagal (DB) = belum ada yang dikirim.
        console.error("[finance/purchase-payment] klaim attempt gagal:", err);
        return NextResponse.json({ error: "Gagal mencatat attempt sebelum kirim. Tidak ada yang dikirim ke Accurate.", claimed: false }, { status: 503 });
    }

    if (!result.claimed) {
        if (result.reopened) {
            // claimed:false benar di jalur ini: INSERT klaim tidak menyisipkan apa pun (WHERE NOT EXISTS reopen) dan send() tidak
            // dipanggil (runGuardedWrite kembali sebelum kirim) — tidak ada yang diklaim/dikirim oleh permintaan ini (tinjauan B-6).
            return NextResponse.json({
                code: "reopened_use_repost", claimed: false,
                error: "Pembayaran untuk faktur ini sudah dibuka ulang untuk posting ulang (repost). Posting biasa ditolak: posting ulang belum tersedia di versi ini.",
                live: null, generation: result.generation, currentGeneration: result.currentGeneration,
            }, { status: 409 });
        }
        const live = result.live;
        // UI hanya boleh merekonsiliasi "posted" ke record yang SAMA pada database yang SAMA
        // (review sesi 2 M3); selain itu diperlakukan tidak pasti.
        return NextResponse.json({
            error: live?.state === "posted"
                ? `Himpunan faktur ini SUDAH diposting (${live.accurateNumber || live.accurateId}).`
                : "Ada attempt posting yang belum pasti untuk faktur ini. Periksa Accurate lalu selesaikan manual.",
            live: live && {
                attemptId: live.id, state: live.state, accurateId: live.accurateId, accurateNumber: live.accurateNumber,
                targetDbId: live.targetDbId, clientRef: live.clientRef, payloadHash: live.payloadHash,
                actor: live.actor, createdAt: live.createdAt, updatedAt: live.updatedAt,
                // Record yang sama = clientRef sama. payloadHash sengaja TIDAK dibandingkan: deskripsi
                // memuat nama file bukti (uuid baru tiap upload) dan tanggal diketik ulang setelah
                // reload — kasus "browser ditutup setelah kirim" tidak akan pernah cocok (re-review N1).
                sameRecord: live.clientRef === clientRef,
                sameTarget: live.targetDbId === String(session.databaseId),
                // Tinjauan N1: basi menurut jam DB (>= 2 menit) — 'sending' basi = tidak pasti, bukan "sedang diposting".
                stale: live.stale,
            },
            // ADR-004: UI merekonsiliasi "posted" hanya bila generasi kiriman = generasi terkini.
            generation: result.generation,
            currentGeneration: result.currentGeneration,
        }, { status: 409 });
    }

    return NextResponse.json({
        attemptId: result.attemptId,
        state: result.outcome.state,
        accurateId: result.outcome.id,
        accurateNumber: result.outcome.number,
        message: result.outcome.message,
        response: result.response,
        persisted: result.persisted,
    });
}
