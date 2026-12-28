/**
 * Tujuan: Cegah pengiriman ganda ke Accurate secara server-side (AM-014 / C.12–C.16): attempt
 *   diklaim atomik di Postgres SEBELUM request keluar, hasil dicatat per tahap, attempt yang
 *   tidak pasti tidak pernah dibuka ulang otomatis.
 * Caller: app/api/finance/purchase-payment/route.ts, .../resolve/route.ts, .../attempts/route.ts (baca-saja).
 * Dependensi: tabel accurate_write_attempt + accurate_write_attempt_reopen (db/schema.ts,
 *   scripts/migrate-pg.mjs; bentuk final ADR-004 rev 3.1 rilis A), classifyBulkSaveResponse (lib/apiFetcher.ts).
 * Main Functions: purchasePaymentSubject, validatePurchasePaymentPayload, classifyProviderReply,
 *   runGuardedWrite, resolveAttempt, latestAttemptsBySubject + attemptStatus (baca-saja).
 * Side Effects: INSERT/UPDATE accurate_write_attempt; `send` (jaringan) dipanggil TANPA
 *   transaksi DB terbuka — klaim sudah commit sendiri sebelum kirim.
 */
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns, inArray, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { accurateWriteAttempt, accurateWriteAttemptReopen, user } from "@/db/schema";
import { classifyBulkSaveResponse } from "@/lib/apiFetcher";
import { AKUN_DISKON_SAH, AKUN_PEMBULATAN, BATAS_PEMBULATAN, alasanBertandaCbd, nilaiCek } from "@/lib/finance-ui";

export const PURCHASE_PAYMENT_OPERATION = "purchase-payment/bulk-save";

export type AttemptState = "sending" | "posted" | "rejected" | "unknown" | "not_sent" | "resolved_absent";
/** Attempt HIDUP memblokir attempt baru untuk subjek yang sama (uq_accurate_write_attempt_live). */
const LIVE_STATES: AttemptState[] = ["sending", "posted", "unknown"];
/** Attempt belum-pasti yang lebih muda dari ini MUNGKIN masih diproses Accurate (fetch timeout 30 s).
 * Diukur dengan jam DB (`now()`), sama dengan jam penulisan `updated_at`. */
const STALE_SQL = sql`now() - interval '2 minutes'`;

export type Attempt = typeof accurateWriteAttempt.$inferSelect;
export type ProviderReply = { status: number; text: string } | { error: unknown };
export type Classified = { state: "posted" | "rejected" | "unknown" | "not_sent"; message: string; id: string; number: string };

export type PurchasePaymentItem = {
    bankNo: string;
    vendorNo: string;
    /** Cabang Faktur Pembelian: Accurate menolak tulis tanpa cabang bila pengguna punya akses ke lebih dari satu cabang. */
    branchId: number;
    chequeAmount: number;
    transDate: string;
    chequeDate: string;
    paymentMethod: string;
    description: string;
    /** paymentAmount = yang MELUNASI faktur (bayar + diskon); detailDiscount hanya ke akun AKUN_DISKON_SAH (tahap 3, owner 10 Des 2026). */
    detailInvoice: { invoiceNo: string; paymentAmount: number; detailDiscount?: { accountNo: string; amount: number; discountNotes: string }[] }[];
};

const isPositive = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
const isText = (v: unknown) => typeof v === "string" && v.trim() !== "";
const DMY = /^\d{2}\/\d{2}\/\d{4}$/;

/**
 * Batas kepercayaan: payload dari browser DIBANGUN ULANG dari allowlist (review sesi 2 M2) —
 * kunci tambahan (`id`, `number`, `detailInvoice[5].invoiceNo` rata) tidak ikut terkirim, jadi
 * yang dikirim, di-hash dan dijadikan subjek adalah objek yang sama.
 */
export function normalizePurchasePaymentPayload(payload: unknown): { item: PurchasePaymentItem } | { error: string } {
    if (!Array.isArray(payload) || payload.length !== 1) return { error: "payload wajib array berisi tepat 1 purchase-payment" };
    const p = (payload[0] ?? {}) as Record<string, unknown>;
    if (!isText(p.bankNo) || !isText(p.vendorNo)) return { error: "bankNo dan vendorNo wajib teks" };
    if (!isPositive(p.branchId) || !Number.isInteger(p.branchId)) return { error: "cabang faktur belum terbaca; muat ulang halaman Finance" };
    if (!isPositive(p.chequeAmount)) return { error: "chequeAmount wajib angka > 0" };
    if (typeof p.transDate !== "string" || !DMY.test(p.transDate) || typeof p.chequeDate !== "string" || !DMY.test(p.chequeDate)) {
        return { error: "transDate/chequeDate wajib dd/mm/yyyy" };
    }
    if (p.paymentMethod !== "BANK_TRANSFER") return { error: "paymentMethod wajib BANK_TRANSFER" };
    if (typeof p.description !== "string") return { error: "description wajib teks" };
    if (!Array.isArray(p.detailInvoice) || !p.detailInvoice.length) return { error: "detailInvoice wajib diisi" };
    const detailInvoice: PurchasePaymentItem["detailInvoice"] = [];
    const dilihat = new Set<string>();
    for (const raw of p.detailInvoice as Record<string, unknown>[]) {
        const invoiceNo = raw?.invoiceNo;
        if (typeof invoiceNo !== "string" || !invoiceNo.trim() || invoiceNo.trim().toUpperCase() === "BELUM ADA") {
            return { error: "invoiceNo wajib teks, bukan kosong/BELUM ADA" };
        }
        if (dilihat.has(invoiceNo.trim().toUpperCase())) return { error: `faktur ${invoiceNo.trim()} ganda dalam satu pembayaran` };
        dilihat.add(invoiceNo.trim().toUpperCase());
        if (!isPositive(raw.paymentAmount)) return { error: `paymentAmount ${invoiceNo} wajib angka > 0` };
        const baris: PurchasePaymentItem["detailInvoice"][number] = { invoiceNo: invoiceNo.trim(), paymentAmount: raw.paymentAmount as number };
        // Tahap 3: diskon pelunasan (potongan pengajuan + selisih pembulatan) — akun dibatasi di batas kepercayaan, bukan dari peramban.
        let diskon = 0;
        if (raw.detailDiscount !== undefined) {
            if (!Array.isArray(raw.detailDiscount) || raw.detailDiscount.length > 5) return { error: `detailDiscount ${invoiceNo} wajib array ≤ 5` };
            baris.detailDiscount = [];
            for (const d of raw.detailDiscount as Record<string, unknown>[]) {
                if (typeof d?.accountNo !== "string" || !AKUN_DISKON_SAH.includes(d.accountNo)) return { error: `akun diskon ${invoiceNo} hanya ${AKUN_DISKON_SAH.join("/")}` };
                if (!isPositive(d.amount)) return { error: `diskon ${invoiceNo} wajib angka > 0` };
                const notes = typeof d.discountNotes === "string" ? d.discountNotes.trim().slice(0, 50) : "";
                baris.detailDiscount.push({ accountNo: d.accountNo, amount: d.amount as number, discountNotes: notes });
                diskon += d.amount as number;
            }
            if (!baris.detailDiscount.length) delete baris.detailDiscount;
        }
        if (!(baris.paymentAmount - diskon > 0)) return { error: `diskon ${invoiceNo} wajib lebih kecil dari paymentAmount` };
        detailInvoice.push(baris);
    }
    // Harus PERSIS: lebih Rp 0,00024 saja ditolak Accurate sesudah percobaan diklaim, jadi pengajuan terkunci TIDAK PASTI (16 Des 2026).
    const cek = nilaiCek(detailInvoice);
    if (p.chequeAmount !== cek) return { error: `chequeAmount ${p.chequeAmount} ≠ Σ(paymentAmount − diskon) ${cek}` };
    return {
        item: {
            bankNo: (p.bankNo as string).trim(),
            vendorNo: (p.vendorNo as string).trim(),
            branchId: p.branchId as number,
            chequeAmount: p.chequeAmount as number,
            transDate: p.transDate,
            chequeDate: p.chequeDate,
            paymentMethod: "BANK_TRANSFER",
            description: p.description,
            detailInvoice,
        },
    };
}

/**
 * Tahap 3 (tinjauan): kiriman dibandingkan dengan SISA TAGIHAN yang dibaca server sendiri dari Accurate (bukan angka peramban):
 * tiap faktur ada, milik pemasok dan cabang kiriman, paymentAmount (yang dilunasi) ≤ sisa, dan selisih pembulatan ≤ BATAS_PEMBULATAN.
 * undefined = sah. ponytail: potongan 110507/710005 dibatasi peramban (rencana = potongan pengajuan) dan oleh paymentAmount ≤ sisa;
 * pencocokan dengan potongan pengajuan di server menunggu jalur Next → FastAPI untuk data pengajuan.
 * Owner 16 Des 2026: faktur bertanda CBD di Accurate hanya dilunasi pengajuan CBD (`clientRef` = recordKey berakhiran "|CBD").
 */
export function periksaTerhadapSisa(item: PurchasePaymentItem, faktur: Array<{ number: string; sisa: number; vendorNo: string; branchId: number; cbd?: string }>, clientRef = ""): string | undefined {
    const peta = new Map(faktur.map((f) => [f.number.trim().toUpperCase(), f]));
    for (const d of item.detailInvoice) {
        const no = d.invoiceNo.trim();
        const f = peta.get(no.toUpperCase());
        if (!f) return `Faktur ${no} tidak ditemukan di Accurate`;
        if (f.vendorNo !== item.vendorNo) return `Faktur ${no} milik pemasok ${f.vendorNo || "(tak terbaca)"}, bukan ${item.vendorNo}`;
        if (f.branchId !== item.branchId) return `Faktur ${no} milik cabang ID ${f.branchId || "(tak terbaca)"}, bukan ${item.branchId}`;
        if (!(f.sisa > 0.5)) return `Faktur ${no} sudah lunas di Accurate`;
        const bertanda = clientRef.endsWith("|CBD") ? undefined : alasanBertandaCbd(no, f.cbd);
        if (bertanda) return bertanda.replace(/\.$/, "");
        if (d.paymentAmount > f.sisa + 0.01) return `Pelunasan ${no} (${d.paymentAmount}) melebihi sisa tagihan di Accurate (${f.sisa})`;
        const bulat = (d.detailDiscount ?? []).filter((x) => x.accountNo === AKUN_PEMBULATAN.no).reduce((a, x) => a + x.amount, 0);
        if (bulat > BATAS_PEMBULATAN) return `Selisih pembulatan ${no} melebihi Rp ${BATAS_PEMBULATAN.toLocaleString("id-ID")}`;
    }
    return undefined;
}

/**
 * Identitas bisnis attempt, diturunkan SERVER dari payload (bukan dari kunci kiriman browser):
 * himpunan nomor faktur pembelian Accurate. Membayar himpunan yang sama dua kali = bayar dobel,
 * apa pun draft/tab/user/mapping vendor asalnya — vendor sengaja TIDAK ikut agar ganti mapping
 * tidak membuka kirim ulang. Target DB juga TIDAK ikut: himpunan yang sama di database lain
 * diblok (fail-closed, H11) dan 409 memberi tahu targetDbId-nya. ponytail: tumpang-tindih
 * sebagian tidak tertangkap — klaim per faktur bila cicilan parsial dipastikan tidak ada.
 */
export function purchasePaymentSubject(item: Pick<PurchasePaymentItem, "detailInvoice">): string {
    const key = [...new Set(item.detailInvoice.map((it) => String(it.invoiceNo).trim().toUpperCase()))].sort().join(",");
    // Batas baris btree (~2.7 KB): himpunan faktur sangat panjang disimpan sebagai hash.
    return key.length > 1000 ? `sha256:${createHash("sha256").update(key).digest("hex")}` : key;
}

export const payloadHash = (payload: unknown) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");

// Kode yang membuktikan koneksi TCP tidak pernah terbentuk -> request tidak pernah sampai.
const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

/**
 * Klasifikasi jawaban host Accurate untuk request INI (C.16). Angka status saja bukan bukti
 * "belum diproses": 401/403/429/3xx/5xx = unknown.
 * C11 (owner 8 Okt 2026, tanpa sandbox): penolakan Accurate (amplop `{s:false, d}` atau semua item
 * `s:false`) BELUM TERBUKTI berarti tidak tersimpan -> unknown (Finance menyelesaikan lewat resolve),
 * bukan `rejected` yang membuka kirim ulang. Hanya `not_sent` (koneksi tak pernah terbentuk) yang
 * boleh diulang tanpa penyelesaian.
 */
export function classifyProviderReply(reply: ProviderReply): Classified {
    const result = (state: Classified["state"], message: string, id = "", number = ""): Classified =>
        ({ state, message: message.slice(0, 500), id, number });
    if ("error" in reply) {
        const err = reply.error as { name?: string; message?: string; cause?: { code?: string } } | undefined;
        const code = err?.cause?.code ?? "";
        return NEVER_CONNECTED.has(code)
            ? result("not_sent", `tidak terhubung ke Accurate (${code})`)
            : result("unknown", `tanpa jawaban (${err?.name ?? "Error"}: ${err?.message ?? String(reply.error)})`);
    }
    const { status, text } = reply;
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        return result("unknown", `jawaban Accurate tidak terbaca (HTTP ${status})`);
    }
    const top = data as { s?: unknown; d?: unknown } | null;
    if (!Array.isArray(data) && top?.s === false && top.d !== undefined) {
        return result("unknown", `Accurate menolak (HTTP ${status}), belum terbukti tidak tersimpan: ${JSON.stringify(top.d)}`);
    }
    if (status < 200 || status >= 300) return result("unknown", `HTTP ${status} tanpa alasan penolakan: ${text.slice(0, 200)}`);
    const o = classifyBulkSaveResponse(data);
    if (o.kind === "posted") return result("posted", "", o.id, o.number);
    return result("unknown", o.kind === "rejected" ? `Accurate menolak, belum terbukti tidak tersimpan: ${o.message}` : o.message);
}

type GuardedWriteInput = {
    db: NodePgDatabase;
    operation: string;
    subjectKey: string;
    clientRef: string;
    targetDbId: string;
    actor: string;
    payload: unknown;
    /** Catatan yang ikut disimpan di `outcome` sejak klaim (mis. lebih_bayar Purchase Payment untuk jurnalnya). */
    catatan?: Record<string, unknown>;
    send: () => Promise<{ status: number; text: string }>;
};

/** Tidak diklaim. `reopened` = subjek sudah dibuka ulang (repost, ADR-004 rilis B): kiriman biasa (generasi 0)
 * ditolak tanpa `live`. Selain itu `live` = attempt hidup generasi terkini; UI hanya boleh merekonsiliasi
 * `posted` bila `generation === currentGeneration`. */
/** Attempt hidup + `stale`: belum berubah >= 2 menit menurut jam DB (ambang yang sama dengan resolve "tidak ada"). */
export type LiveAttempt = Attempt & { stale: boolean };
export type GuardedWriteResult =
    | { claimed: false; live: LiveAttempt | null; generation: number; currentGeneration: number; reopened: boolean }
    | { claimed: true; attemptId: string; outcome: Classified; response: unknown; persisted: boolean };

/** Generasi terkini subjek (ADR-004): `coalesce(max(to_generation), 0)` dari catatan reopen. Rilis A tidak punya
 * jalur reopen (D-15 = rilis B), jadi nyatanya selalu 0 — dibaca agar data rilis B tidak disalahartikan. */
async function currentGeneration(db: NodePgDatabase, operation: string, subjectKey: string): Promise<number> {
    const [row] = await db.select({ g: sql<number>`coalesce(max(${accurateWriteAttemptReopen.toGeneration}), 0)::int` })
        .from(accurateWriteAttemptReopen)
        .where(and(eq(accurateWriteAttemptReopen.operation, operation), eq(accurateWriteAttemptReopen.subjectKey, subjectKey)));
    return Number(row?.g ?? 0);
}

async function findLive(db: NodePgDatabase, operation: string, subjectKey: string, generation: number): Promise<LiveAttempt | null> {
    const [live] = await db.select({
        ...getTableColumns(accurateWriteAttempt),
        // Tinjauan N1: 'sending' yang tertinggal (proses mati setelah klaim) harus terlihat basi oleh UI.
        stale: sql<boolean>`${accurateWriteAttempt.updatedAt} < ${STALE_SQL}`,
    }).from(accurateWriteAttempt).where(and(
        eq(accurateWriteAttempt.operation, operation),
        eq(accurateWriteAttempt.subjectKey, subjectKey),
        eq(accurateWriteAttempt.generation, generation),
        inArray(accurateWriteAttempt.state, LIVE_STATES),
    )).limit(1);
    return live ?? null;
}

/**
 * Klaim -> kirim -> catat. Klaim = SATU `INSERT … SELECT` generasi 0 yang (a) tidak menyisipkan apa pun bila
 * subjek sudah dibuka ulang (reopen, ADR-004) dan (b) ditolak unique partial index per generasi bila sudah ada
 * attempt hidup — dua tab / dua user / reload hanya menghasilkan SATU pengiriman.
 * Gagal mencatat hasil setelah kirim membiarkan baris `sending` — tetap memblokir (C.16).
 * ponytail: kiriman generasi > 0 (repost membawa reopenId, finance.repost_payment) = rilis B, belum dibangun.
 */
export async function runGuardedWrite(input: GuardedWriteInput): Promise<GuardedWriteResult> {
    const { db, operation, subjectKey } = input;
    const attemptId = randomUUID();
    const claimed = await db.execute(sql`
        INSERT INTO ${accurateWriteAttempt}
            (id, operation, subject_key, client_ref, target_db_id, payload_hash, actor, state, outcome, generation)
        SELECT ${attemptId}, ${operation}, ${subjectKey}, ${input.clientRef}, ${input.targetDbId},
               ${payloadHash(input.payload)}, ${input.actor}, 'sending', ${JSON.stringify(input.catatan ?? {})}::jsonb, 0
        WHERE NOT EXISTS (
            SELECT 1 FROM ${accurateWriteAttemptReopen} r WHERE r.operation = ${operation} AND r.subject_key = ${subjectKey})
        ON CONFLICT DO NOTHING
        RETURNING id`);
    if (!claimed.rows.length) {
        const g = await currentGeneration(db, operation, subjectKey);
        return g > 0
            ? { claimed: false, live: null, generation: 0, currentGeneration: g, reopened: true }
            : { claimed: false, live: await findLive(db, operation, subjectKey, 0), generation: 0, currentGeneration: 0, reopened: false };
    }

    let reply: ProviderReply;
    try {
        reply = await input.send();
    } catch (error) {
        reply = { error };
    }
    const outcome = classifyProviderReply(reply);
    let response: unknown = null;
    if ("text" in reply) {
        try { response = JSON.parse(reply.text); } catch { response = reply.text.slice(0, 2000); }
    }
    const stage = "error" in reply
        ? { transport: outcome.state === "not_sent" ? "not_connected" : "no_reply" }
        : { transport: "replied", http_status: reply.status, response_excerpt: reply.text.slice(0, 2000) };
    let persisted = true;
    try {
        await db.update(accurateWriteAttempt).set({
            state: outcome.state,
            outcome: { ...input.catatan, ...stage, message: outcome.message },
            accurateId: outcome.id,
            accurateNumber: outcome.number,
            updatedAt: sql`now()`,
        }).where(and(eq(accurateWriteAttempt.id, attemptId), eq(accurateWriteAttempt.state, "sending")));
    } catch (err) {
        persisted = false;
        console.error("[accurate-write-attempt] hasil tidak tercatat, attempt tetap sending:", attemptId, err);
    }
    return { claimed: true, attemptId, outcome, response, persisted };
}

/** Status attempt untuk layar Finance (S6-0e butir 6). `stale` = `sending` yang belum berubah >= 2 menit menurut jam DB
 * (ambang yang sama dengan resolve); `failed` = ditolak/tak terhubung/diatestasi tidak ada (boleh dikirim ulang). */
export type AttemptStatus = "sending" | "stale" | "posted" | "unknown" | "failed";
export function attemptStatus(state: string, stale: boolean): AttemptStatus {
    if (state === "sending") return stale ? "stale" : "sending";
    if (state === "posted" || state === "unknown") return state;
    return "failed";
}

export type AttemptView = LiveAttempt & { ageSeconds: number; actorName: string | null };

/**
 * BACA-SAJA (S6-0e butir 6): attempt TERBARU per subjek (generasi tertinggi, lalu terbaru) untuk banyak subjek sekaligus.
 * Umur & basi dihitung jam DB. Subjek = purchasePaymentSubject (format kunci tidak berubah — rekonsiliasi lama).
 */
export async function latestAttemptsBySubject(db: NodePgDatabase, operation: string, subjectKeys: string[]): Promise<Map<string, AttemptView>> {
    const out = new Map<string, AttemptView>();
    if (!subjectKeys.length) return out;
    const rows = await db.select({
        ...getTableColumns(accurateWriteAttempt),
        stale: sql<boolean>`${accurateWriteAttempt.updatedAt} < ${STALE_SQL}`,
        ageSeconds: sql<number>`floor(extract(epoch from now() - ${accurateWriteAttempt.createdAt}))::int`,
        actorName: user.name,
    }).from(accurateWriteAttempt)
        .leftJoin(user, eq(user.id, accurateWriteAttempt.actor))
        .where(and(eq(accurateWriteAttempt.operation, operation), inArray(accurateWriteAttempt.subjectKey, subjectKeys)))
        .orderBy(desc(accurateWriteAttempt.generation), desc(accurateWriteAttempt.createdAt));
    for (const row of rows) if (!out.has(row.subjectKey)) out.set(row.subjectKey, row);
    return out;
}

type ResolveInput = {
    db: NodePgDatabase;
    operation: string;
    subjectKey: string;
    decision: "posted" | "absent";
    accurateNumber: string;
    reason: string;
    checkedSource: string;
    actor: string;
    /** Database Accurate sesi PENYELESAI — harus sama dengan target attempt (review sesi 2 M3). */
    resolverDbId: string;
};

export type ResolveResult =
    | { ok: true; attemptId: string; state: AttemptState }
    | { ok: false; code: "invalid" | "no_open_attempt" | "already_posted" | "wrong_database" | "in_flight" | "changed"; message: string; live?: Attempt };

/**
 * Penyelesaian manusia atas attempt `unknown` (atau `sending` basi) — C.15. Dicatat sebagai
 * atestasi manual (bukan verifikasi provider) dengan actor, waktu, alasan, sumber pemeriksaan
 * dan target DB; outcome lama dipertahankan di `resolution.previous_outcome`.
 * "Tidak ada" hanya setelah attempt basi 2 menit (Accurate mungkin masih memproses — M1);
 * "posted" dengan nomor boleh kapan saja untuk `unknown` (menutup kirim ulang, tidak membukanya).
 */
export async function resolveAttempt(input: ResolveInput): Promise<ResolveResult> {
    const { db, operation, subjectKey, decision } = input;
    if (input.reason.trim().length < 15) return { ok: false, code: "invalid", message: "alasan minimal 15 karakter" };
    if (!input.checkedSource.trim()) return { ok: false, code: "invalid", message: "tempat Anda memeriksa wajib diisi" };
    if (decision === "posted" && !input.accurateNumber.trim()) return { ok: false, code: "invalid", message: "nomor pembayaran di Accurate wajib diisi bila dinyatakan sudah terposting" };

    // D-14 per generasi (ADR-004): hanya attempt generasi terkini yang bisa diselesaikan; posted generasi lama tak tersentuh.
    const generation = await currentGeneration(db, operation, subjectKey);
    const live = await findLive(db, operation, subjectKey, generation);
    if (!live) return { ok: false, code: "no_open_attempt", message: "tidak ada posting yang perlu diselesaikan untuk faktur ini" };
    if (live.state === "posted") return { ok: false, code: "already_posted", message: `sudah terposting ${live.accurateNumber}`, live };
    if (live.targetDbId !== input.resolverDbId) {
        return { ok: false, code: "wrong_database", message: `percobaan ini dikirim ke database Accurate ${live.targetDbId}; buka database itu lalu periksa di sana`, live };
    }
    const needsStale = live.state === "sending" || decision === "absent";

    const next: AttemptState = decision === "posted" ? "posted" : "resolved_absent";
    const rows = await db.update(accurateWriteAttempt).set({
        state: next,
        accurateNumber: decision === "posted" ? input.accurateNumber.trim() : live.accurateNumber,
        resolution: {
            source: "manual_attestation",
            decision,
            by: input.actor,
            at: new Date().toISOString(),
            reason: input.reason.trim(),
            checked_source: input.checkedSource.trim(),
            target_db_id: live.targetDbId,
            accurate_number: input.accurateNumber.trim(),
            previous_state: live.state,
            resulting_state: next, // D-14: state sebelum & sesudah tercatat
            previous_outcome: live.outcome,
        },
        updatedAt: sql`now()`,
    }).where(and(
        eq(accurateWriteAttempt.id, live.id),
        eq(accurateWriteAttempt.state, live.state),
        ...(needsStale ? [lt(accurateWriteAttempt.updatedAt, STALE_SQL)] : []),
    )).returning({ id: accurateWriteAttempt.id });
    if (rows.length) return { ok: true, attemptId: live.id, state: next };
    const again = await findLive(db, operation, subjectKey, generation);
    return again?.id === live.id && again.state === live.state
        ? { ok: false, code: "in_flight", message: "percobaan ini baru saja dikirim. Accurate mungkin masih memproses; tunggu 2 menit lalu periksa lagi", live }
        : { ok: false, code: "changed", message: "percobaan ini berubah saat diselesaikan. Muat ulang" };
}
