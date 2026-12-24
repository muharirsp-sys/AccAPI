/*
 * Tujuan: Helper kalkulasi & akses data untuk modul Insentif Sales.
 * Caller: API routes app/api/insentif-sales/**.
 * Dependensi: Drizzle, db/schema.
 * Main Functions: getWorkdayProgress, computeMtdProgress, computeMtdByPrinciple,
 *   getTargetsForPeriod, getMergeMap.
 * Side Effects: DB read only dari helper; write dilakukan di route handler.
 */

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { salesCodeMerge, salesDailyProgress, salesTargets } from "@/db/schema";
import { applyMergeMap } from "./sales-code-merge";

export function getWorkdayProgress(ref: Date) {
    const year = ref.getFullYear();
    const month = ref.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    let total = 0, passed = 0;
    for (let d = 1; d <= daysInMonth; d++) {
        const day = new Date(year, month, d).getDay();
        if (day === 0 || day === 6) continue;
        total++;
        if (d <= ref.getDate()) passed++;
    }
    return { passed, total, pct: total > 0 ? Math.round((passed / total) * 100) : 0 };
}

export function pct(real: number, target: number): number {
    if (!target) return 0;
    return Math.round((real / target) * 1000) / 10;
}

export function itemSuper(ia: number, ao: number): number {
    if (!ao) return 0;
    return Math.round((ia / ao) * 100) / 100;
}

/**
 * Peta penggabungan kode sales yang sudah dikonfirmasi user utk satu periode (from → to).
 * Dipakai agar pencapaian orang yang digantikan di tengah bulan terhitung pada kode penggantinya.
 */
export async function getMergeMap(month: number, year: number): Promise<Map<string, string>> {
    const rows = await db
        .select({ from: salesCodeMerge.fromSalesCode, to: salesCodeMerge.toSalesCode })
        .from(salesCodeMerge)
        .where(
            and(
                eq(salesCodeMerge.periodMonth, month),
                eq(salesCodeMerge.periodYear, year),
                eq(salesCodeMerge.decision, "merge"),
            ),
        );
    return new Map(rows.filter((r) => r.to).map((r) => [r.from, r.to as string]));
}

/** Gabungkan baris hasil agregasi yang kode-nya dilipat oleh mergeMap. */
function foldMerged<T extends { salesCode: string }>(
    rows: T[],
    mergeMap: Map<string, string>,
    keyOf: (r: T) => string,
    add: (into: T, from: T) => void,
): T[] {
    if (mergeMap.size === 0) return rows;
    const out = new Map<string, T>();
    for (const r of rows) {
        const merged = { ...r, salesCode: applyMergeMap(r.salesCode, mergeMap) };
        const k = keyOf(merged);
        const existing = out.get(k);
        if (existing) add(existing, merged);
        else out.set(k, merged);
    }
    return [...out.values()];
}

export interface MtdProgress {
    salesCode: string;
    realValue: number;
    realEc: number;
    realAo: number;
    realIa: number;
}

/**
 * Aggregate daily_progress MTD untuk satu periode. SEMUA KPI dijumlahkan (SUM).
 *
 * Dulu AO & IA memakai MAX dengan alasan "snapshot harian, bukan kumulatif". Itu benar untuk
 * bentuk input lama di mana tiap baris harian membawa angka kumulatif. Sejak ingesti file
 * closing, AO/EC/Item Aktif adalah FLAG 0/1 per baris transaksi yang diagregasi per hari saat
 * upload — sehingga MAX mengembalikan puncak satu hari, bukan total bulan.
 * Buktinya ada di skala: target AO GT = 240 dan realisasi hasil SUM berkisar 150–256,
 * sedangkan puncak harian hanya belasan. Dengan MAX, pengali AO nol dan komponen 70% hangus
 * untuk hampir semua sales.
 */
export async function computeMtdProgress(
    month: number,
    year: number,
    filterPrinciple?: string,
    filterBranch?: string,
): Promise<MtdProgress[]> {
    const conditions = [
        eq(salesDailyProgress.periodMonth, month),
        eq(salesDailyProgress.periodYear, year),
    ];
    if (filterPrinciple && filterPrinciple !== "ALL") {
        conditions.push(eq(salesDailyProgress.principle, filterPrinciple));
    }
    if (filterBranch && filterBranch !== "ALL") {
        conditions.push(eq(salesDailyProgress.branch, filterBranch));
    }

    const rows = await db
        .select({
            salesCode: salesDailyProgress.salesCode,
            // Cast eksplisit: achievedEc/Ao/Ia adalah integer, SUM(integer) di Postgres
            // menghasilkan bigint (OID 20) yang tidak punya type parser di node-postgres —
            // tanpa cast, nilainya kembali sebagai STRING dan foldMerged() di bawah
            // mengonkatenasi bukan menjumlahkan.
            realValue: sql<number>`SUM(${salesDailyProgress.achievedValueDpp})::double precision`,
            realEc: sql<number>`SUM(${salesDailyProgress.achievedEc})::double precision`,
            realAo: sql<number>`SUM(${salesDailyProgress.achievedAo})::double precision`,
            realIa: sql<number>`SUM(${salesDailyProgress.achievedIa})::double precision`,
        })
        .from(salesDailyProgress)
        .where(and(...conditions))
        .groupBy(salesDailyProgress.salesCode);

    const mapped = rows.map((r) => ({
        salesCode: r.salesCode,
        realValue: r.realValue ?? 0,
        realEc: r.realEc ?? 0,
        realAo: r.realAo ?? 0,
        realIa: r.realIa ?? 0,
    }));

    // Lipat kode sales yang sudah dikonfirmasi user sebagai pergantian orang.
    return foldMerged(
        mapped,
        await getMergeMap(month, year),
        (r) => r.salesCode,
        (into, from) => {
            into.realValue += from.realValue;
            into.realEc += from.realEc;
            into.realAo += from.realAo;
            into.realIa += from.realIa;
        },
    );
}

/**
 * Aggregate MTD per salesCode+principle. Untuk insentif GT/MT (AO per principle).
 * Key: `${salesCode}|${principle}`. Semua KPI dijumlahkan — lihat alasan di computeMtdProgress.
 */
export async function computeMtdByPrinciple(
    month: number,
    year: number,
): Promise<Map<string, MtdProgress & { principle: string }>> {
    const rows = await db
        .select({
            salesCode: salesDailyProgress.salesCode,
            principle: salesDailyProgress.principle,
            // Cast — lihat komentar di computeMtdProgress di atas untuk alasannya.
            realValue: sql<number>`SUM(${salesDailyProgress.achievedValueDpp})::double precision`,
            realEc: sql<number>`SUM(${salesDailyProgress.achievedEc})::double precision`,
            realAo: sql<number>`SUM(${salesDailyProgress.achievedAo})::double precision`,
            realIa: sql<number>`SUM(${salesDailyProgress.achievedIa})::double precision`,
        })
        .from(salesDailyProgress)
        .where(and(eq(salesDailyProgress.periodMonth, month), eq(salesDailyProgress.periodYear, year)))
        .groupBy(salesDailyProgress.salesCode, salesDailyProgress.principle);

    const mapped = rows.map((r) => ({
        salesCode: r.salesCode, principle: r.principle,
        realValue: r.realValue ?? 0, realEc: r.realEc ?? 0, realAo: r.realAo ?? 0, realIa: r.realIa ?? 0,
    }));

    // Lipat per (kode-setelah-merge, principle) — penggabungan tidak melintasi principal.
    const folded = foldMerged(
        mapped,
        await getMergeMap(month, year),
        (r) => `${r.salesCode}|${r.principle}`,
        (into, from) => {
            into.realValue += from.realValue;
            into.realEc += from.realEc;
            into.realAo += from.realAo;
            into.realIa += from.realIa;
        },
    );

    return new Map(folded.map((r) => [`${r.salesCode}|${r.principle}`, r]));
}

/** Ambil targets untuk satu periode + filter opsional. */
export async function getTargetsForPeriod(
    month: number,
    year: number,
    filterPrinciple?: string,
    filterBranch?: string,
) {
    const conditions = [
        eq(salesTargets.periodMonth, month),
        eq(salesTargets.periodYear, year),
    ];
    if (filterPrinciple && filterPrinciple !== "ALL") {
        conditions.push(eq(salesTargets.principle, filterPrinciple));
    }
    if (filterBranch && filterBranch !== "ALL") {
        conditions.push(eq(salesTargets.branch, filterBranch));
    }
    return db.select().from(salesTargets).where(and(...conditions));
}
