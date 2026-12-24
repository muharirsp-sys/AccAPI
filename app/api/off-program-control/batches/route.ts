/*
 * Tujuan: API daftar dan pembuatan pengajuan OFF Program Control.
 * Caller: Halaman OFF Program Control tab overview/supervisor/claim/OM/finance.
 * Dependensi: Better Auth OFF session, Drizzle SQLite, Elasticsearch optional, helper workflow OFF.
 * Main Functions: GET daftar pengajuan dengan pencarian/filter, POST buat pengajuan.
 * Side Effects: DB read/write SQLite, audit log OFF, HTTP call Elasticsearch bila pencarian aktif dan env tersedia.
 */

import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { offBatch, offBatchItem, offPayment, claimWorkflow, claimSubmission } from "@/db/schema";
import { PESAN_ALASAN_LAINNYA, PESAN_CARA_BAYAR, bebanItem, buildSearchHaystack, catatanTipeLainnya, computeOffFinancePaymentSummary, computeOffPaymentSummary, findOffNoSuratConflicts, galatNominalItem, getNextOffBatchNumber, getPrincipleByCode, getPrincipleByName, matchesSearch, normalizeOffPaymentMethod, parseCurrency, publicBatch, publicPayment, requireOffSession, resolveProgramTypeForSave, searchOffBatchIdsWithElasticsearch, writeOffAudit, type OffSearchDocument } from "@/lib/off-program-control";
import { requirePermissionH } from "@/lib/rbac/resolve";

// PPh masih HOLD. NOTE: PPh disiapkan nullable di level item/toko, tetapi
// perhitungan final ditahan karena masih terkait format kwitansi setelah pembayaran.
function nullableNumber(value: unknown) {
    if (value === undefined || value === null || value === "") return null;
    const parsed = parseCurrency(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function asNumber(value: unknown) {
    return parseCurrency(value);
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

function periodText(row: Record<string, unknown>) {
    const periodeAwal = String(row.periodeAwal || "").trim();
    const periodeAkhir = String(row.periodeAkhir || "").trim();
    if (periodeAwal && periodeAkhir) return `${periodeAwal} - ${periodeAkhir}`;
    return String(row.periode || periodeAwal || periodeAkhir || "");
}

function normalizeItems(items: unknown[]) {
    const now = new Date();
    return items.map((item, index) => {
        const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
        const resolvedType = resolveProgramTypeForSave(
            row.type ?? row.normalizedType,
            row.originalType,
        );
        const caraBayar = normalizeOffPaymentMethod(row.caraBayar);
        return {
            id: randomUUID(),
            itemNo: index + 1,
            rowNo: index + 1,
            noSurat: String(row.noSurat || "").trim(),
            namaProgram: String(row.namaProgram || row.program || `Program ${index + 1}`),
            periode: periodText(row),
            toko: String(row.toko || ""),
            barang: String(row.barang || ""),
            nominal: asNumber(row.nominal),
            caraBayar,
            noRekening: normalizeItemNoRekening(row.noRekening, caraBayar),
            type: resolvedType.normalizedType,
            normalizedType: resolvedType.normalizedType,
            originalType: resolvedType.originalType || resolvedType.normalizedType,
            typeIsLegacy: resolvedType.typeIsLegacy,
            typeNote: catatanTipeLainnya(resolvedType.normalizedType, row.typeNote, resolvedType.originalType, resolvedType.forcedToFallback),
            beban: bebanItem(row.beban),
            // PPh HOLD: nullable, tidak memblokir submit.
            pphExempt: bool(row.pphExempt),
            pphAmount: nullableNumber(row.pphAmount),
            adjustmentPph: nullableNumber(row.adjustmentPph),
            deadline: String(row.deadline || ""),
            kwt: bool(row.kwt),
            skp: bool(row.skp),
            fp: bool(row.fp),
            pc: bool(row.pc),
            foto: bool(row.foto),
            rekap: bool(row.rekap),
            others: bool(row.others),
            othersText: String(row.othersText || ""),
            createdAt: now,
            updatedAt: now,
        };
    });
}

// --- Filter periode (revisi C) ---
// periodType menentukan tanggal mana yang difilter:
//  - "program"   : periode program (item.periode, format "YYYY-MM-DD - YYYY-MM-DD")
//  - "pengajuan"  : tanggal pengajuan (batch.createdAt / submittedAt)
//  - "claim"      : tanggal diajukan Claim (batch.claimSubmittedDate)
//  - "bayar"      : tanggal bayar (payment.paymentDate / batch.paymentDate)
// Filter gabungan: month-year ATAU range dateFrom-dateTo.
type PeriodFilter = {
    periodType: string;
    month: string;
    year: string;
    dateFrom: string;
    dateTo: string;
};

function toIsoDate(value: unknown): string {
    if (!value) return "";
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    const raw = String(value).trim();
    const match = raw.match(/\d{4}-\d{2}-\d{2}/);
    return match ? match[0] : "";
}

function collectPeriodDates(
    batch: typeof offBatch.$inferSelect,
    items: Array<typeof offBatchItem.$inferSelect>,
    payments: Array<typeof offPayment.$inferSelect>,
    periodType: string,
): string[] {
    switch (periodType) {
        case "program": {
            const dates: string[] = [];
            for (const item of items) {
                const periode = String(item.periode || "");
                for (const part of periode.split(" - ")) {
                    const iso = toIsoDate(part);
                    if (iso) dates.push(iso);
                }
            }
            return dates;
        }
        case "claim":
            return [toIsoDate(batch.claimSubmittedDate)].filter(Boolean);
        case "bayar":
            return [
                ...payments.map((payment) => toIsoDate(payment.paymentDate)),
                toIsoDate(batch.paymentDate),
            ].filter(Boolean);
        case "pengajuan":
        default:
            return [toIsoDate(batch.submittedAt), toIsoDate(batch.createdAt)].filter(Boolean);
    }
}

function dateMatchesWindow(date: string, filter: PeriodFilter): boolean {
    if (filter.dateFrom || filter.dateTo) {
        if (filter.dateFrom && date < filter.dateFrom) return false;
        if (filter.dateTo && date > filter.dateTo) return false;
        return true;
    }
    if (filter.year || filter.month) {
        const [yy, mm] = date.split("-");
        if (filter.year && yy !== filter.year) return false;
        if (filter.month && mm !== String(filter.month).padStart(2, "0")) return false;
        return true;
    }
    return true;
}

function matchesPeriodFilter(
    batch: typeof offBatch.$inferSelect,
    items: Array<typeof offBatchItem.$inferSelect>,
    payments: Array<typeof offPayment.$inferSelect>,
    filter: PeriodFilter,
): boolean {
    const hasFilter = Boolean(filter.month || filter.year || filter.dateFrom || filter.dateTo);
    if (!hasFilter) return true;
    const dates = collectPeriodDates(batch, items, payments, filter.periodType);
    if (dates.length === 0) return false;
    return dates.some((date) => dateMatchesWindow(date, filter));
}

// Haystack pencarian batch termasuk item/toko nested (revisi D).
function buildBatchSearchText(
    batch: typeof offBatch.$inferSelect,
    items: Array<typeof offBatchItem.$inferSelect>,
): string {
    return buildSearchHaystack([
        batch.noPengajuan,
        batch.principleName,
        batch.principleCode,
        batch.supervisorName,
        batch.status,
        batch.smStatus,
        batch.claimStatus,
        batch.omStatus,
        batch.financeStatus,
        batch.finalStatus,
        batch.noClaim,
        ...items.flatMap((item) => [
            item.noSurat,
            item.noClaim,
            item.namaProgram,
            item.toko,
            item.barang,
            item.type,
            item.normalizedType,
            item.originalType,
        ]),
    ]);
}

function buildElasticsearchDocument(
    batch: typeof offBatch.$inferSelect,
    items: Array<typeof offBatchItem.$inferSelect>,
): OffSearchDocument {
    const itemPeriods = items.map((item) => item.periode).filter(Boolean).join(" ");
    const itemClaimNumbers = items.map((item) => item.noClaim).filter(Boolean).join(" ");
    const searchText = buildBatchSearchText(batch, items);

    return {
        id: batch.id,
        noPengajuan: batch.noPengajuan,
        noClaim: batch.noClaim || itemClaimNumbers,
        principal: batch.principleName,
        principalCode: batch.principleCode,
        status: batch.status,
        smStatus: batch.smStatus,
        claimStatus: batch.claimStatus,
        omStatus: batch.omStatus,
        financeStatus: batch.financeStatus,
        finalStatus: batch.finalStatus,
        period: `${batch.bulan}/${batch.tahun} ${itemPeriods}`.trim(),
        division: batch.supervisorName,
        actor: batch.supervisorName,
        searchText,
    };
}

export async function GET(request: Request) {
    const actor = await requireOffSession();
    if (!actor) return NextResponse.json({ ok: false, error: "Anda tidak memiliki akses untuk melakukan tindakan ini." }, { status: 401 });
    const gate = await requirePermissionH("off_program_control.view");
    if (gate.response) return gate.response;
    // Revisi C/D: filter periode + pencarian dilakukan di backend bila parameter dikirim.
    // Default tanpa parameter mengembalikan data seperti sebelumnya (tidak kosong tiba-tiba).
    const url = new URL(request.url);
    const search = url.searchParams.get("search") || "";
    const periodType = (url.searchParams.get("periodType") || "").trim();
    const month = (url.searchParams.get("month") || "").trim();
    const year = (url.searchParams.get("year") || "").trim();
    const dateFrom = (url.searchParams.get("dateFrom") || "").trim();
    const dateTo = (url.searchParams.get("dateTo") || "").trim();

    try {
        // Isolasi per-supervisor: SPV hanya melihat pengajuan yang dia buat sendiri
        // (createdBy = id user). Role lain (SM/Claim/OM/Finance/Admin) tetap melihat semua.
        const scopeWhere = actor.role === "supervisor" ? eq(offBatch.createdBy, actor.id) : undefined;
        const loadChildren = async (ids: string[]) => Promise.all([
            ids.length > 0 ? db.select().from(offBatchItem).where(inArray(offBatchItem.batchId, ids)) : Promise.resolve([]),
            ids.length > 0 ? db.select().from(offPayment).where(inArray(offPayment.batchId, ids)) : Promise.resolve([]),
        ]);

        // Audit F7: dulu LIMIT 200 dieksekusi SEBELUM filter periode/search sehingga batch
        // lama yang cocok tidak pernah muncul. Kini: tanpa filter = jalur lama persis;
        // dengan filter = paging per 400 batch, terapkan predikat yang SAMA, berhenti
        // begitu 200 hasil cocok terkumpul (early-exit, memori tetap terikat).
        const hasPeriodFilter = Boolean(month || year || dateFrom || dateTo);
        const hasActiveFilter = hasPeriodFilter || Boolean(search);
        let rows: Array<typeof offBatch.$inferSelect> = [];
        let items: Array<typeof offBatchItem.$inferSelect> = [];
        let payments: Array<typeof offPayment.$inferSelect> = [];

        if (!hasActiveFilter) {
            const baseQuery = db.select().from(offBatch);
            rows = scopeWhere
                ? await baseQuery.where(scopeWhere).orderBy(desc(offBatch.createdAt)).limit(200)
                : await baseQuery.orderBy(desc(offBatch.createdAt)).limit(200);
            const [loadedItems, loadedPayments] = await loadChildren(rows.map((r) => r.id));
            items = loadedItems;
            payments = loadedPayments;
        } else {
            const PAGE = 400;
            for (let pageOffset = 0; rows.length < 200; pageOffset += PAGE) {
                const baseQuery = db.select().from(offBatch);
                const page = scopeWhere
                    ? await baseQuery.where(scopeWhere).orderBy(desc(offBatch.createdAt)).limit(PAGE).offset(pageOffset)
                    : await baseQuery.orderBy(desc(offBatch.createdAt)).limit(PAGE).offset(pageOffset);
                if (page.length === 0) break;
                const [pageItems, pagePayments] = await loadChildren(page.map((r) => r.id));
                for (const row of page) {
                    const rowItems = pageItems.filter((x) => x.batchId === row.id);
                    const rowPayments = pagePayments.filter((x) => x.batchId === row.id);
                    if (!matchesPeriodFilter(row, rowItems, rowPayments, { periodType, month, year, dateFrom, dateTo })) continue;
                    // Pre-filter search lokal saat paging; Elasticsearch (bila aktif) tetap
                    // me-ranking ulang hasil di bawah — set kandidatnya kini benar.
                    if (search && !matchesSearch(buildBatchSearchText(row, rowItems), search)) continue;
                    rows.push(row);
                    items.push(...rowItems);
                    payments.push(...rowPayments);
                    if (rows.length >= 200) break;
                }
                if (page.length < PAGE) break;
            }
        }
        const summaries = new Map<string, { totalRows: number; totalNominal: number; transfer: number; tunai: number; potongTagihan: number; bebanDistributor: number }>();
        const paymentSummaries = new Map<string, { totalNominal: number; totalPaid: number; remainingAmount: number; isFullyPaid: boolean }>();
        const paymentsByBatch = new Map<string, Array<typeof offPayment.$inferSelect>>();
        const itemsByBatch = new Map<string, Array<typeof offBatchItem.$inferSelect>>();
        rows.forEach((row) => {
            const batchItems = items.filter((item) => item.batchId === row.id);
            const batchPayments = payments.filter((payment) => payment.batchId === row.id);
            const paymentSummary = computeOffPaymentSummary(batchItems);
            summaries.set(row.id, {
                totalRows: batchItems.length,
                totalNominal: paymentSummary.total,
                transfer: paymentSummary.transfer,
                tunai: paymentSummary.tunai,
                potongTagihan: paymentSummary.potongTagihan,
                bebanDistributor: paymentSummary.bebanDistributor,
            });
            itemsByBatch.set(row.id, batchItems);
            paymentsByBatch.set(row.id, batchPayments);
            paymentSummaries.set(row.id, computeOffFinancePaymentSummary(paymentSummary.total, batchPayments));
        });

        const periodFilteredRows = rows.filter((row) => {
            const batchItems = itemsByBatch.get(row.id) || [];
            const batchPayments = paymentsByBatch.get(row.id) || [];
            if (!matchesPeriodFilter(row, batchItems, batchPayments, { periodType, month, year, dateFrom, dateTo })) {
                return false;
            }
            return true;
        });
        let searchBackend: "elasticsearch" | "local" | "none" = search ? "local" : "none";
        let filteredRows = periodFilteredRows;

        if (search) {
            try {
                const documents = periodFilteredRows.map((row) =>
                    buildElasticsearchDocument(row, itemsByBatch.get(row.id) || []),
                );
                const elasticResult = await searchOffBatchIdsWithElasticsearch({
                    query: search,
                    documents,
                });
                if (elasticResult) {
                    searchBackend = elasticResult.backend;
                    const order = new Map(elasticResult.ids.map((id, index) => [id, index]));
                    filteredRows = periodFilteredRows
                        .filter((row) => order.has(row.id))
                        .sort((a, b) => Number(order.get(a.id)) - Number(order.get(b.id)));
                } else {
                    filteredRows = periodFilteredRows.filter((row) =>
                        matchesSearch(buildBatchSearchText(row, itemsByBatch.get(row.id) || []), search),
                    );
                }
            } catch (searchError) {
                console.warn("[OFF ELASTICSEARCH SEARCH FALLBACK]", searchError);
                filteredRows = periodFilteredRows.filter((row) =>
                    matchesSearch(buildBatchSearchText(row, itemsByBatch.get(row.id) || []), search),
                );
            }
        }

        // Enrich with Claim Workflow aggregate per batch (source-of-truth No Claim).
        const allBatchIds = filteredRows.map((r) => r.id);
        const claimAggregateMap = new Map<string, {
            claimWorkflowId: string | null;
            claimWorkflowStatus: string | null;
            activeSubmissionCount: number;
            noClaimCompletedCount: number;
            uniqueNoClaimList: string[];
            hasWorkflowDocuments: boolean;
            needsNoClaim: boolean;
        }>();
        if (allBatchIds.length > 0) {
            // Fetch claim_workflow only for the batches in view (not entire table)
            const workflows = await db
                .select({
                    id: claimWorkflow.id,
                    offBatchId: claimWorkflow.offBatchId,
                    status: claimWorkflow.status,
                })
                .from(claimWorkflow)
                .where(inArray(claimWorkflow.offBatchId, allBatchIds));
            const wfByBatch = new Map(workflows.map((w) => [w.offBatchId, w]));

            // Fetch ALL submissions for the relevant workflows in one query (no N+1)
            const wfIds = workflows.map((w) => w.id);
            const allSubs = wfIds.length > 0
                ? await db
                    .select({
                        id: claimSubmission.id,
                        claimWorkflowId: claimSubmission.claimWorkflowId,
                        noClaim: claimSubmission.noClaim,
                        totalClaim: claimSubmission.totalClaim,
                        claimLetterPdfPath: claimSubmission.claimLetterPdfPath,
                        summaryPdfPath: claimSubmission.summaryPdfPath,
                        receiptPdfPath: claimSubmission.receiptPdfPath,
                        itemCount: sql<number>`(SELECT COUNT(*) FROM claim_workflow_item WHERE claim_submission_id = ${claimSubmission.id})`,
                    })
                    .from(claimSubmission)
                    .where(inArray(claimSubmission.claimWorkflowId, wfIds))
                : [];
            const subsByWf = new Map<string, typeof allSubs>();
            for (const sub of allSubs) {
                const list = subsByWf.get(sub.claimWorkflowId) ?? [];
                list.push(sub);
                subsByWf.set(sub.claimWorkflowId, list);
            }

            for (const row of filteredRows) {
                const wf = wfByBatch.get(row.id);
                if (!wf) {
                    claimAggregateMap.set(row.id, {
                        claimWorkflowId: null,
                        claimWorkflowStatus: null,
                        activeSubmissionCount: 0,
                        noClaimCompletedCount: 0,
                        uniqueNoClaimList: [],
                        hasWorkflowDocuments: false,
                        needsNoClaim: false,
                    });
                    continue;
                }
                const subs = subsByWf.get(wf.id) ?? [];
                const activeSubs = subs.filter((s) => Number(s.totalClaim || 0) > 0 || Number(s.itemCount || 0) > 0);
                const noClaimFilled = activeSubs.filter((s) => String(s.noClaim || "").trim().length > 0);
                const uniqueNoClaims = [...new Set(noClaimFilled.map((s) => String(s.noClaim || "").trim()).filter(Boolean))];
                const hasDocs = activeSubs.length > 0 && activeSubs.every((s) => s.claimLetterPdfPath && s.summaryPdfPath && s.receiptPdfPath);
                claimAggregateMap.set(row.id, {
                    claimWorkflowId: wf.id,
                    claimWorkflowStatus: wf.status,
                    activeSubmissionCount: activeSubs.length,
                    noClaimCompletedCount: noClaimFilled.length,
                    uniqueNoClaimList: uniqueNoClaims,
                    hasWorkflowDocuments: hasDocs,
                    needsNoClaim: activeSubs.length > 0 && noClaimFilled.length < activeSubs.length,
                });
            }
        }

        return NextResponse.json({
            ok: true,
            searchBackend,
            batches: filteredRows.map((row) => {
                const batchItems = itemsByBatch.get(row.id) || [];
                const claimAgg = claimAggregateMap.get(row.id);
                // Source-of-truth No Claim: claim_submission first, fallback to legacy
                const resolvedNoClaim = (claimAgg?.uniqueNoClaimList?.length ?? 0) > 0
                    ? claimAgg!.uniqueNoClaimList.join(", ")
                    : String(row.noClaim || "").trim()
                        || batchItems.map((item) => String(item.noClaim || "").trim()).find((v) => v.length > 0)
                        || "";
                return {
                    ...publicBatch(row),
                    // No Rekening pindah ke level item. Field batch legacy tidak dipakai UI baru.
                    noRekening: null,
                    noClaim: resolvedNoClaim || null,
                    // Claim Workflow aggregate
                    claimWorkflowId: claimAgg?.claimWorkflowId ?? null,
                    claimWorkflowStatus: claimAgg?.claimWorkflowStatus ?? null,
                    activeSubmissionCount: claimAgg?.activeSubmissionCount ?? 0,
                    noClaimCompletedCount: claimAgg?.noClaimCompletedCount ?? 0,
                    hasWorkflowDocuments: claimAgg?.hasWorkflowDocuments ?? false,
                    needsNoClaim: claimAgg?.needsNoClaim ?? false,
                    payments: (paymentsByBatch.get(row.id) || []).map(publicPayment),
                    summary: summaries.get(row.id),
                    paymentSummary: paymentSummaries.get(row.id),
                    // Revisi D: searchText precomputed (termasuk item/toko) agar pencarian
                    // client bisa membaca isi pengajuan tanpa fetch tambahan.
                    searchText: buildBatchSearchText(row, batchItems),
                    // Revisi C: periodDates precomputed agar filter periode konsisten di
                    // semua monitor tanpa fetch tambahan per jenis tanggal.
                    periodDates: {
                        program: collectPeriodDates(row, batchItems, paymentsByBatch.get(row.id) || [], "program"),
                        pengajuan: collectPeriodDates(row, batchItems, paymentsByBatch.get(row.id) || [], "pengajuan"),
                        claim: collectPeriodDates(row, batchItems, paymentsByBatch.get(row.id) || [], "claim"),
                        bayar: collectPeriodDates(row, batchItems, paymentsByBatch.get(row.id) || [], "bayar"),
                    },
                };
            }),
        });
    } catch (error) {
        console.error("[OFF BATCH LIST ERROR]", error);
        return NextResponse.json({ ok: false, error: "Data pengajuan belum berhasil dimuat. Silakan coba lagi." }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const actor = await requireOffSession();
    if (!actor) return NextResponse.json({ ok: false, error: "Anda tidak memiliki akses untuk melakukan tindakan ini." }, { status: 401 });
    const gate = await requirePermissionH("off_program_control.create_batch");
    if (gate.response) return gate.response;

    try {
        const body = await request.json();
        const principle = getPrincipleByName(String(body.principleName || ""));
        if (!principle) return NextResponse.json({ ok: false, error: "Principal tidak valid." }, { status: 400 });
        const principleFromCode = body.principleCode ? getPrincipleByCode(String(body.principleCode)) : principle;
        if (!principleFromCode || principleFromCode.code !== principle.code) {
            return NextResponse.json({ ok: false, error: "Kode principal tidak sesuai dengan principal yang dipilih." }, { status: 400 });
        }

        const bulan = String(body.bulan || "").padStart(2, "0");
        const tahun = String(body.tahun || "");
        if (!bulan || !tahun) {
            return NextResponse.json({ ok: false, error: "Periode dan tahun wajib diisi." }, { status: 400 });
        }

        const galat = galatNominalItem(Array.isArray(body.items) ? body.items : []);
        if (galat) return NextResponse.json({ ok: false, error: galat }, { status: 400 });
        const items = normalizeItems(Array.isArray(body.items) ? body.items : []);
        if (items.length === 0) return NextResponse.json({ ok: false, error: "Minimal satu data pengajuan wajib diisi." }, { status: 400 });

        // Validasi duplikat No Surat (per principle, kecuali batch yang sudah Cancelled by OM).
        const force = body.forceDuplicateNoSurat === true || body.forceDuplicateNoSurat === "true";
        const candidateNoSurats = items
            .map((item) => String(item.noSurat || "").trim())
            .filter((value) => value.length > 0);

        // Catatan (#4): No Surat boleh sama DALAM satu pengajuan/batch.
        // Validasi duplikat intra-payload sengaja dilonggarkan sesuai kebutuhan bisnis.
        // Validasi lintas-batch (per principle) tetap dipertahankan dengan bypass `force`.

        if (!force && candidateNoSurats.length > 0) {
            const conflictMap = await findOffNoSuratConflicts({
                principleCode: principle.code,
                noSurats: candidateNoSurats,
            });
            if (conflictMap.size > 0) {
                const conflicts = Array.from(conflictMap.values()).flat();
                return NextResponse.json({
                    ok: false,
                    code: "DUPLICATE_NO_SURAT",
                    message: `Nomor surat berikut sudah pernah dipakai pada principal ${principle.name}: ${Array.from(conflictMap.keys()).join(", ")}. Konfirmasi ulang jika ingin tetap melanjutkan.`,
                    principleCode: principle.code,
                    principleName: principle.name,
                    conflicts,
                }, { status: 409 });
            }
        }

        const now = new Date();
        const batchId = randomUUID();
        // #1-3: pengajuan versi CLAIM mendapat prefix /CLM/ di No Pengajuan.
        const clmCreatedByRole = actor.role === "claim" ? "claim" : "supervisor";
        let noPengajuan = "";
        let gelombang = "";
        let inserted = false;
        let lastInsertError: unknown = null;
        for (let attempt = 0; attempt < 5; attempt += 1) {
            const nextNumber = await getNextOffBatchNumber({
                principleCode: principle.code,
                bulan,
                tahun,
                createdByRole: clmCreatedByRole,
            });
            noPengajuan = nextNumber.noPengajuan;
            gelombang = nextNumber.gelombang;
            try {
                await db.insert(offBatch).values({
                    id: batchId,
                    noPengajuan,
                    gelombang,
                    principleCode: principle.code,
                    principleName: principle.name,
                    bulan,
                    tahun,
                    supervisorName: String(body.supervisorName || actor.name || "Supervisor"),
                    noRekening: null,
                    // Penanda asal pengajuan (#1-3): "claim" bila dibuat oleh divisi Claim,
                    // "supervisor" untuk pengajuan normal SPV.
                    createdByRole: clmCreatedByRole,
                    status: "Draft",
                    smStatus: "Not Started",
                    claimStatus: "Not Started",
                    omStatus: "Not Started",
                    financeStatus: "Not Started",
                    finalStatus: "Not Started",
                    locked: false,
                    pdfStatus: "pending",
                    createdBy: actor.id,
                    createdAt: now,
                    updatedAt: now,
                });
                inserted = true;
                break;
            } catch (insertError) {
                lastInsertError = insertError;
                const message = insertError instanceof Error ? insertError.message.toLowerCase() : "";
                if (!message.includes("unique") && !message.includes("no_pengajuan")) throw insertError;
            }
        }
        if (!inserted) {
            console.error("[OFF CREATE BATCH NUMBER RETRY ERROR]", lastInsertError);
            return NextResponse.json({
                ok: false,
                code: "ALREADY_SUBMITTED",
                message: "No Pengajuan otomatis sedang dipakai. Silakan coba simpan ulang.",
            }, { status: 409 });
        }

        await db.insert(offBatchItem).values(items.map((item) => ({ ...item, batchId })));
        await writeOffAudit({ batchId, actor, action: "create_batch", toStatus: "Draft", metadata: { itemCount: items.length } });

        return NextResponse.json({ ok: true, batchId, noPengajuan, gelombang });
    } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (message === PESAN_CARA_BAYAR || message === PESAN_ALASAN_LAINNYA || message === "No Rekening wajib diisi untuk baris Transfer.") {
            return NextResponse.json({ ok: false, error: message }, { status: 400 });
        }
        if (message.toLowerCase().includes("unique") || message.toLowerCase().includes("no_pengajuan")) {
            return NextResponse.json({
                ok: false,
                code: "ALREADY_SUBMITTED",
                message: "Pengajuan ini sudah pernah disubmit.",
            }, { status: 409 });
        }
        console.error("[OFF CREATE BATCH ERROR]", error);
        return NextResponse.json({ ok: false, error: "Pengajuan belum berhasil dibuat. Silakan coba lagi." }, { status: 500 });
    }
}
