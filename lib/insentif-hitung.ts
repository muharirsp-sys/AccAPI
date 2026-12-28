/*
 * Tujuan: Hitungan insentif Sales, SPV, dan SM satu periode di satu tempat, supaya layar Insentif Sales dan Gaji memakai angka yang sama. Rumusnya di lib/insentif-*-calc; berkas ini hanya mengumpulkan target, realisasi, support, dan setelannya.
 *   GT/TT memakai dua KPI (Value dan AO); mix dihitung per salesman lalu dibagi per principal. MT memakai empat KPI. SPV per principal, SM dari Value seluruh timnya.
 * Caller: app/api/insentif-sales/{dashboard,spv-dashboard,sm-dashboard}, lib/gaji/insentif. Dependensi: lib/insentif-sales, lib/insentif-*-calc, lib/insentif-settings, db/schema. Main Functions: hitungInsentifSales, hitungInsentifSpv, hitungInsentifSm. Side Effects: DB read only.
 *   `scope` null = tanpa pembatasan tim; non-null = hanya kode bawahan pemanggil (lib/insentif-hierarchy-scope).
 *   Status pembayaran dimuat satu kueri per periode (paymentMap), bukan per baris target.
 */
import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { incentivePayments, incentiveSupport, smSpvAssignment, spvSalesAssignment, spvSupport } from "@/db/schema";
import { computeMtdByPrinciple, getTargetsForPeriod, itemSuper, pct } from "@/lib/insentif-sales";
import { aoFileKey, getDaftar, getGtAoTargetMode, getKonstantaBerlabel, getSmBerhak, pasanganKey, spvIkutKey } from "@/lib/insentif-settings";
import { calculateInsentifSM, isOfficeRow, type SmSalesRow } from "@/lib/insentif-sm-calc";
import { calculateInsentifSPV, type SpvSalesRow } from "@/lib/insentif-spv-calc";
import { computeExclusive, computeMix, type MixLineDetail, type MixPrincipalInput, type StatusInsentif } from "@/lib/insentif-sales-calc";
import { computeMt, computeMtMix, type MtMixLineDetail, type MtMixPrincipalInput } from "@/lib/insentif-mt-calc";

type Scope = ReadonlySet<string> | null;

export async function hitungInsentifSales(month: number, year: number, scope: Scope, { principle, branch }: { principle?: string; branch?: string } = {}) {
    const [rawTargets, realByPrinciple, supportRows, paymentRows, gtAoMode, { konstanta, konstantaSumber }, aoFileRows] = await Promise.all([
        getTargetsForPeriod(month, year),
        computeMtdByPrinciple(month, year),
        db
            .select()
            .from(incentiveSupport)
            .where(and(eq(incentiveSupport.periodMonth, month), eq(incentiveSupport.periodYear, year))),
        db
            .select({
                salesCode: incentivePayments.salesCode,
                principle: incentivePayments.principle,
                status: incentivePayments.paymentStatus,
            })
            .from(incentivePayments)
            .where(and(eq(incentivePayments.periodMonth, month), eq(incentivePayments.periodYear, year))),
        getGtAoTargetMode(),
        getKonstantaBerlabel(),
        getDaftar(aoFileKey(month, year), []),
    ]);
    const aoFileSet = new Set(aoFileRows);
    // scope null = tidak ada scoping (perilaku existing/default). Non-null = user SPV/SM
    // opt-in (lib/insentif-hierarchy-scope) — cuma lihat salesCode bawahannya sendiri.
    const scopedTargets = scope === null ? rawTargets : rawTargets.filter((t) => scope.has(t.salesCode));
    // Grup mix HARUS dibangun dari seluruh principal salesman itu, bukan dari daftar yang sudah
    // difilter untuk tampilan: konstanta pool mix ditentukan jumlah anggota grup, jadi filter
    // Principal/Cabang akan mengecilkan `n` dan MENAIKKAN nominal yang dibayar. Terukur: baris
    // A pada salesman 3 principal = Rp 400.000 tanpa filter vs Rp 1.000.000 dengan ?principle=A,
    // dan angka itulah yang ditulis Finance ke incentive_payments (audit 2026-08-28, C1).
    const groupTargets = scopedTargets.filter(
        (target) => !isOfficeRow(target.salesCode, target.salesName),
    );
    const targets = scopedTargets.filter((target) =>
        // Baris _OFFICE bukan salesman — pos target kantor, bukan orang. Tanpa filter ini,
        // baris itu ikut dihitung insentif dan bisa ditandai Lunas di tab Finance
        // (audit 2026-08-24, docs/handover/AUDIT_INSENTIF_SALES_2026-08-24.md, temuan C3).
        !isOfficeRow(target.salesCode, target.salesName)
        && (!principle || principle === "ALL" || target.principle === principle)
        && (!branch || branch === "ALL" || target.branch === branch),
    );
    const visibleProgress = [...realByPrinciple.values()].filter((row) => scope === null || scope.has(row.salesCode));
    const targetKeys = new Set(scopedTargets.map((row) => `${row.salesCode}|${row.principle}`));
    // Baris target yang nilainya 0 tidak dibayar sama sekali (keputusan user 2026-08-29), jadi
    // ia dihitung terpisah: "cocok dengan target" tapi tetap perlu ditindaklanjuti.
    const zeroTargetKeys = new Set(
        scopedTargets.filter((row) => !(row.targetValue > 0)).map((row) => `${row.salesCode}|${row.principle}`),
    );
    const matchedProgressKeys = visibleProgress.reduce(
        (count, row) => count + (targetKeys.has(`${row.salesCode}|${row.principle}`) ? 1 : 0),
        0,
    );
    const zeroTargetMatched = visibleProgress.reduce(
        (count, row) => count + (zeroTargetKeys.has(`${row.salesCode}|${row.principle}`) ? 1 : 0),
        0,
    );
    const progressFeed = {
        progressKeys: visibleProgress.length,
        targetKeys: targetKeys.size,
        matchedKeys: matchedProgressKeys,
        unmatchedKeys: visibleProgress.length - matchedProgressKeys,
        zeroTargetKeys: zeroTargetMatched,
        ready: targetKeys.size > 0 && matchedProgressKeys > 0,
    };

    // Ambang AO GT/TT. "fixed240" = ambang tetap 240 untuk semua (perilaku sejak awal);
    // "file" = target AO baris itu. Setelan ini MENGUBAH NOMINAL, jadi nilainya dibaca dari
    // app_setting dan defaultnya perilaku lama (lib/insentif-settings.ts).
    // Target AO 0 = kolom tidak diisi, BUKAN "ambangnya nol". Skema GT selama ini memakai
    // konstanta 240 sehingga kolom itu memang sering kosong; meneruskan 0 akan membuat pengali
    // AO nol dan menghapus komponen 70% (Rp 700.000/baris) hanya karena toggle dipindah.
    // Selain setelan global, satu baris bisa dipindah ke target file lewat tombol per baris
    // (aoFileKey, per periode).
    const aoFileOf = (t: { salesCode: string; principle: string }) =>
        aoFileSet.has(pasanganKey(t.salesCode, t.principle));
    const aoTargetOf = (t: { salesCode: string; principle: string; targetAo: number }) =>
        (gtAoMode === "file" || aoFileOf(t)) && t.targetAo > 0 ? t.targetAo : undefined;

    // Skema konstanta-bobot 2-KPI berlaku untuk GT/TT (sinonim); MT punya skema 4-KPI sendiri.
    const isSchemeChannel = (ch: string) => ch === "GT" || ch === "TT";
    const isMtChannel = (ch: string) => ch === "MT";
    const key = (salesCode: string, prin: string) => `${salesCode}|${prin}`;
    const supportMap = new Map(supportRows.map((s) => [key(s.salesCode, s.principle), s.supportAmount]));
    const paymentMap = new Map(paymentRows.map((p) => [key(p.salesCode, p.principle), p.status]));
    const realOf = (salesCode: string, prin: string) =>
        realByPrinciple.get(key(salesCode, prin)) ?? { realValue: 0, realEc: 0, realAo: 0, realIa: 0 };

    // Pra-hitung insentif GT-mix per salesman (value global → alokasi per principle).
    const mixLineMap = new Map<string, MixLineDetail>();
    const mixGroups = new Map<string, MixPrincipalInput[]>();
    for (const t of groupTargets) {
        if (!isSchemeChannel(t.channel) || t.tipeSales !== "mix") continue;
        const r = realOf(t.salesCode, t.principle);
        const arr = mixGroups.get(t.salesCode) ?? [];
        arr.push({
            nama: t.principle,
            status: t.statusInsentif as StatusInsentif,
            target_value: t.targetValue,
            target_ao: aoTargetOf(t),
            realisasi_value: r.realValue,
            realisasi_ao: r.realAo,
            nilai_support_principal: supportMap.get(key(t.salesCode, t.principle)) ?? 0,
        });
        mixGroups.set(t.salesCode, arr);
    }
    for (const [salesCode, arr] of mixGroups) {
        for (const line of computeMix(arr, konstanta).rincian) mixLineMap.set(key(salesCode, line.nama), line);
    }

    // Pra-hitung insentif MT-mix per salesman (pool dibagi rata per principle valid).
    const mtMixLineMap = new Map<string, MtMixLineDetail>();
    const mtMixGroups = new Map<string, MtMixPrincipalInput[]>();
    for (const t of groupTargets) {
        if (!isMtChannel(t.channel) || t.tipeSales !== "mix") continue;
        const r = realOf(t.salesCode, t.principle);
        const arr = mtMixGroups.get(t.salesCode) ?? [];
        arr.push({
            nama: t.principle,
            status: t.statusInsentif as StatusInsentif,
            target_value: t.targetValue,
            target_ec: t.targetEc,
            target_ao: t.targetAo,
            target_ia: t.targetIa,
            realisasi_value: r.realValue,
            realisasi_ec: r.realEc,
            realisasi_ao: r.realAo,
            realisasi_ia: r.realIa,
            nilai_support_principal: supportMap.get(key(t.salesCode, t.principle)) ?? 0,
        });
        mtMixGroups.set(t.salesCode, arr);
    }
    for (const [salesCode, arr] of mtMixGroups) {
        for (const line of computeMtMix(arr, konstanta).rincian) mtMixLineMap.set(key(salesCode, line.nama), line);
    }

    const rows = targets.map((t) => {
            const real = realOf(t.salesCode, t.principle);

            const pVal = pct(real.realValue, t.targetValue);
            const pEc = pct(real.realEc, t.targetEc);
            const pAo = pct(real.realAo, t.targetAo);
            const isqReal = itemSuper(real.realIa, real.realAo);
            // Target IA di file target SUDAH berupa item aktif PER OUTLET (rata-rata), bukan
            // total: lihat lib/insentif-mt-calc.ts yang membandingkan realisasi_ia/realisasi_ao
            // langsung ke target_ia. Membaginya lagi dengan target AO membuat penyebutnya
            // mengecil puluhan kali dan pencapaian ISQ tampil 6.103% (M-FN) atau 10.133% (M-RDR).
            // Jalur uang MT tidak terpengaruh — ini murni salah tampil (dilaporkan user 2026-08-26).
            const isqTgt = t.targetIa;
            const pIsq = pct(isqReal, isqTgt);
            // GT/TT hanya dibayar atas 2 KPI (Value 30% + AO 70%); merata-ratakan 4 KPI membuat
            // Total Pencapaian turun belasan poin karena EC dan ISQ yang tidak menghasilkan uang
            // sama sekali. MT memang 4 KPI (audit 2026-08-28, LOW-ISQ).
            const totalAchieve = isSchemeChannel(t.channel)
                ? Math.round(((pVal + pAo) / 2) * 10) / 10
                : Math.round(((pVal + pEc + pAo + pIsq) / 4) * 10) / 10;

            let incentive: { value: number; ec: number; ao: number; isq: number; total: number };

            if (isSchemeChannel(t.channel)) {
                if (t.tipeSales === "mix") {
                    const line = mixLineMap.get(key(t.salesCode, t.principle));
                    incentive = { value: line?.insentif_value ?? 0, ec: 0, ao: line?.insentif_ao ?? 0, isq: 0, total: line?.total ?? 0 };
                } else {
                    const ex = computeExclusive({
                        status: t.statusInsentif as StatusInsentif,
                        target_value: t.targetValue,
                        target_ao: aoTargetOf(t),
                        realisasi_value: real.realValue,
                        realisasi_ao: real.realAo,
                        nilai_support_principal: supportMap.get(key(t.salesCode, t.principle)) ?? 0,
                    }, konstanta);
                    incentive = { value: ex.insentif_value, ec: 0, ao: ex.insentif_ao, isq: 0, total: ex.total };
                }
            } else if (isMtChannel(t.channel)) {
                // MT: 4 KPI bobot nominal (Value 350rb, EC 150rb, OA 150rb, IA 350rb).
                const mt = t.tipeSales === "mix"
                    ? mtMixLineMap.get(key(t.salesCode, t.principle))
                    : computeMt({
                        status: t.statusInsentif as StatusInsentif,
                        target_value: t.targetValue,
                        target_ec: t.targetEc,
                        target_ao: t.targetAo,
                        target_ia: t.targetIa,
                        realisasi_value: real.realValue,
                        realisasi_ec: real.realEc,
                        realisasi_ao: real.realAo,
                        realisasi_ia: real.realIa,
                        nilai_support_principal: supportMap.get(key(t.salesCode, t.principle)) ?? 0,
                    }, konstanta);
                incentive = {
                    value: mt?.insentif_value ?? 0,
                    ec: mt?.insentif_ec ?? 0,
                    ao: mt?.insentif_ao ?? 0,
                    isq: mt?.insentif_ia ?? 0,
                    total: mt?.total ?? 0,
                };
            } else {
                // Channel lain (belum didefinisikan) → 0.
                incentive = { value: 0, ec: 0, ao: 0, isq: 0, total: 0 };
            }

            return {
                salesCode: t.salesCode,
                salesName: t.salesName,
                principle: t.principle,
                branch: t.branch,
                channel: t.channel,
                tipeSales: t.tipeSales,
                statusInsentif: t.statusInsentif,
                spvName: t.spvName,
                smName: t.smName,
                support: supportMap.get(key(t.salesCode, t.principle)) ?? 0,
                target: { value: t.targetValue, ec: t.targetEc, ao: t.targetAo, ia: t.targetIa, isq: isqTgt, splm: t.splmValue },
                real: { value: real.realValue, ec: real.realEc, ao: real.realAo, ia: real.realIa, isq: isqReal },
                pct: { value: pVal, ec: pEc, ao: pAo, isq: pIsq, total: totalAchieve },
                incentive,
                // Penyebut AO yang BENAR-BENAR dipakai membayar baris ini. Dikirim supaya layar
                // tidak menebak ulang dari setelan global dan membantah nominalnya sendiri.
                ambangAo: isSchemeChannel(t.channel) ? aoTargetOf(t) ?? konstanta.gt.aoAmbang : t.targetAo,
                aoFile: aoFileOf(t),
                paymentStatus: paymentMap.get(key(t.salesCode, t.principle)) ?? "belum",
            };
    });

    // Opsi filter dibangun dari groupTargets (SEBELUM filter tampilan), bukan dari `rows`.
    // Kalau dibangun dari hasil yang sudah difilter, memilih satu principle akan menyusutkan
    // daftarnya jadi satu dan tidak ada jalan kembali selain reset. Sumbernya juga bukan
    // daftar tertulis di klien (dulu PRINCIPLES/BRANCHES demo, dihapus di S4c).
    const daftarUnik = <T,>(nilai: (T | null | undefined)[]) =>
        [...new Set(nilai)].filter((v): v is T => Boolean(v)).sort();
    const opsiFilter = {
        principles: daftarUnik(groupTargets.map((t) => t.principle)),
        branches: daftarUnik(groupTargets.map((t) => t.branch)),
        sm: daftarUnik(groupTargets.map((t) => t.smName)),
    };

    return { rows, progressFeed, gtAoMode, konstanta, konstantaSumber, opsiFilter };
}

export async function hitungInsentifSpv(month: number, year: number, scope: Scope) {
    const [rawTargets, realByPrinciple, assignments, supportRows, { konstanta, konstantaSumber }, spvIkut] = await Promise.all([
        getTargetsForPeriod(month, year),
        computeMtdByPrinciple(month, year),
        db.select().from(spvSalesAssignment),
        db
            .select({ spvName: spvSupport.spvName, principle: spvSupport.principle, amount: spvSupport.supportAmount })
            .from(spvSupport)
            .where(and(eq(spvSupport.periodMonth, month), eq(spvSupport.periodYear, year))),
        getKonstantaBerlabel(),
        getDaftar(spvIkutKey(month, year), []),
    ]);
    const spvIkutSet = new Set(spvIkut);
    // support[spvName][principle] — dipakai calculateInsentifSPV utk mengeluarkan principal
    // yang sudah ditanggung penuh principle.
    const supportBySpv = new Map<string, Map<string, number>>();
    for (const r of supportRows) {
        const inner = supportBySpv.get(r.spvName) ?? new Map<string, number>();
        inner.set(r.principle, r.amount);
        supportBySpv.set(r.spvName, inner);
    }
    const assignedSpvOf = new Map(assignments.map((a) => [a.salesCode, a.spvName]));
    // scope null = tidak ada scoping (default). Non-null = user SPV/SM opt-in — grouping
    // SPV di bawah otomatis cuma berisi timnya sendiri (SPV: 1 grup; SM: SPV bawahannya saja).
    const targets = scope === null ? rawTargets : rawTargets.filter((t) => scope.has(t.salesCode));

    const bySpv = new Map<string, SpvSalesRow[]>();
    for (const t of targets) {
        // Baris _OFFICE bukan salesman — pos target kantor. Kalau ikut, principal bisa nyangkut ke
        // SPV yang tidak membawahinya: MTS1/MTS2_OFFICE (SPV=ANI di file target Juli 2026) membuat
        // MOTASA masuk hitungan ANI padahal 10 salesman MOTASA semuanya di bawah MARTEN.
        if (isOfficeRow(t.salesCode, t.salesName)) continue;
        const spvName = assignedSpvOf.get(t.salesCode) ?? t.spvName;
        if (!spvName) continue;
        const real = realByPrinciple.get(`${t.salesCode}|${t.principle}`);
        const arr = bySpv.get(spvName) ?? [];
        arr.push({
            principle: t.principle,
            targetValue: t.targetValue,
            realisasiValue: real?.realValue ?? 0,
            statusInsentif: t.statusInsentif as StatusInsentif,
        });
        bySpv.set(spvName, arr);
    }

    const rows = [...bySpv.entries()].map(([spvName, spvRows]) => ({
        spvName,
        // Principal yang tetap dihitung walau semua sales-nya "principle" (tombol per SPV × principal).
        ...calculateInsentifSPV(spvRows, supportBySpv.get(spvName), konstanta,
            new Set(spvRows.map((r) => r.principle).filter((p) => spvIkutSet.has(pasanganKey(spvName, p))))),
    }));

    return { rows, konstanta, konstantaSumber };
}

export async function hitungInsentifSm(month: number, year: number, scope: Scope) {
    const [rawTargets, realByPrinciple, spvAssignments, smAssignments, smBerhak, { konstanta, konstantaSumber }] = await Promise.all([
        getTargetsForPeriod(month, year),
        computeMtdByPrinciple(month, year),
        db.select().from(spvSalesAssignment),
        db.select().from(smSpvAssignment),
        // Daftar SM yang ikut skema kini setelan, bukan konstanta — pergantian SM tidak
        // perlu deploy. Gagal baca jatuh ke bawaan, bukan ke daftar kosong.
        getSmBerhak(),
        getKonstantaBerlabel(),
    ]);

    const assignedSpvOf = new Map(spvAssignments.map((a) => [a.salesCode, a.spvName]));
    const smOfSpv = new Map(smAssignments.map((a) => [a.spvName, a.smName]));
    // scope null = tidak ada scoping (default). Non-null = user SPV/SM opt-in — hanya timnya.
    const targets = scope === null ? rawTargets : rawTargets.filter((t) => scope.has(t.salesCode));

    const bySm = new Map<string, SmSalesRow[]>();
    for (const t of targets) {
        const spvName = assignedSpvOf.get(t.salesCode) ?? t.spvName;
        const smName = (spvName ? smOfSpv.get(spvName) : undefined) ?? t.smName;
        if (!smName) continue;
        const real = realByPrinciple.get(`${t.salesCode}|${t.principle}`);
        const arr = bySm.get(smName) ?? [];
        arr.push({
            salesCode: t.salesCode,
            salesName: t.salesName,
            targetValue: t.targetValue,
            realisasiValue: real?.realValue ?? 0,
            statusInsentif: t.statusInsentif as StatusInsentif,
        });
        bySm.set(smName, arr);
    }

    const rows = [...bySm.entries()].map(([smName, smRows]) => ({
        smName,
        ...calculateInsentifSM(smName, smRows, smBerhak, konstanta),
    }));

    return { rows, konstanta, konstantaSumber };
}
