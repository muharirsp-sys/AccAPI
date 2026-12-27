/*
 * Tujuan: GET list + POST create payment records Insentif Sales.
 * Caller: app/(dashboard)/insentif-sales/page.tsx untuk tabel insentif.
 * Dependensi: db/schema (incentivePayments), lib/rbac/resolve (requirePermission).
 * Main Functions: GET list payments per periode (month opsional — tanpa month = seluruh tahun,
 *   dipakai strip "Rekap Pembayaran Tahunan"); POST create/update payment record.
 *   Baris SPV & SM ikut di tabel yang sama, ditandai sales_code berprefiks "SPV:"/"SM:"
 *   (lihat lib/insentif-payee.ts) — tanpa migrasi DB.
 *   Hak yang dimasukkan ke gaji ditolak (409, lib/gaji/jalur). Nominal baris yang sudah lunas tidak bisa ditimpa (409); nominal baris yang belum lunas boleh berubah dan jejaknya dicatat.
 * Side Effects: DB read + write, kontrol_audit_log (relunas, ubah_nominal).
 */

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { incentivePayments, kontrolAuditLog, salesTargets } from "@/db/schema";
import { requirePermission } from "@/lib/rbac/resolve";
import { getScopeForUser, getUserHierarchyIdentity, payeeInScope } from "@/lib/insentif-hierarchy-scope";
import { parsePayee } from "@/lib/insentif-payee";
import { isOfficeRow } from "@/lib/insentif-sm-calc";
import { STATUS_BAYAR_INSENTIF, perubahanLunas, resolvePaidAt, tolakMundurLunas, tolakUbahNominalLunas } from "@/lib/insentif-payment-date";
import { tolakLunasTanpaKonstanta } from "@/lib/insentif-settings";
import { tolakJalurGaji } from "@/lib/gaji/jalur";

export async function GET(req: NextRequest) {
    const gate = await requirePermission(req, "insentif_sales.view");
    if (gate.response) return gate.response;

    const { searchParams } = req.nextUrl;
    const now = new Date();
    // month OPSIONAL. Dulu absen → default bulan berjalan, sehingga strip 12 bulan yang cuma
    // mengirim ?year= selalu balik 1 bulan saja dan 11 bulan lain tampak "belum ada data".
    const monthParam = searchParams.get("month");
    const month = monthParam === null ? null : parseInt(monthParam, 10);
    const year = parseInt(searchParams.get("year") ?? String(now.getFullYear()), 10);
    const principle = searchParams.get("principle") ?? undefined;
    const branch = searchParams.get("branch") ?? undefined;

    const conditions = [eq(incentivePayments.periodYear, year)];
    if (month !== null) conditions.push(eq(incentivePayments.periodMonth, month));
    if (principle) conditions.push(eq(incentivePayments.principle, principle));
    if (branch) conditions.push(eq(incentivePayments.branch, branch));

    // Filter kepemilikan setara Finance. Ini endpoint REKAP — celah paling umum adalah filter
    // benar di /dashboard tapi lupa di sini, dan isinya justru nominal uang 12 bulan untuk
    // semua sales, semua SPV, dan semua SM (audit 2026-08-28, H1).
    // Scope dihitung per bulan yang diminta; untuk rekap tahunan dipakai bulan berjalan sebagai
    // acuan keanggotaan tim (kepemilikan salesCode bisa berpindah antar bulan).
    const acuan = month ?? new Date().getMonth() + 1;
    const [allRows, scope, identity] = await Promise.all([
        db.select().from(incentivePayments).where(and(...conditions)),
        getScopeForUser(gate.session.user.id, { month: acuan, year }, gate.perms),
        getUserHierarchyIdentity(gate.session.user.id),
    ]);
    const rows = allRows.filter((r) => payeeInScope(scope, identity, r.salesCode));

    return NextResponse.json({ month, year, rows });
}

interface PaymentInput {
    salesCode: string;
    salesName: string;
    principle: string;
    branch: string;
    periodMonth: number;
    periodYear: number;
    totalIncentive: number;
    paymentStatus?: "belum" | "lunas" | "tunggakan";
    paymentProofUrl?: string;
    /** "YYYY-MM-DD" tanggal WITA, opsional; hanya dipakai saat paymentStatus "lunas". */
    paymentDate?: string;
}

export async function POST(req: NextRequest) {
    const gate = await requirePermission(req, "insentif_sales.manage_payment");
    if (gate.response) return gate.response;

    let body: PaymentInput;
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Data yang dikirim tidak terbaca. Muat ulang halaman, lalu coba lagi." }, { status: 400 });
    }

    if (!body.salesCode || !body.periodMonth || !body.periodYear) {
        return NextResponse.json({ error: "Kode sales dan periode wajib diisi." }, { status: 400 });
    }
    // Periode ikut menentukan batas awal tanggal bayar; bulan -1 atau 13 tidak boleh lolos.
    if (!Number.isInteger(body.periodMonth) || body.periodMonth < 1 || body.periodMonth > 12
        || !Number.isInteger(body.periodYear) || body.periodYear < 2020 || body.periodYear > 2100) {
        return NextResponse.json({ error: "Periode salah. Bulan 1–12, tahun 2020–2100." }, { status: 400 });
    }
    // Nominal adalah uang yang akan dibayarkan — tolak NaN/Infinity/negatif di trust boundary.
    if (!Number.isFinite(Number(body.totalIncentive)) || Number(body.totalIncentive) < 0) {
        return NextResponse.json({ error: "Nominal insentif salah. Muat ulang halaman, lalu coba lagi." }, { status: 400 });
    }
    // Dibulatkan ke rupiah: transfer bank tidak bisa berisi sen, dan total rekap yang
    // dijumlahkan dari nilai pecahan tidak akan sama dengan jumlah baris yang ditampilkan.
    const totalIncentive = Math.round(Number(body.totalIncentive));

    // Status ditolak kalau nilainya asing, bukan dijatuhkan ke default: "Lunas" berkapital
    // tersimpan apa adanya lalu dibaca sebagai "belum" di tiga tempat berbeda — satu baris uang
    // dengan tiga tafsir (audit 2026-08-28, M5).
    const STATUS_SAH = STATUS_BAYAR_INSENTIF;
    if (body.paymentStatus !== undefined && !STATUS_SAH.includes(body.paymentStatus)) {
        return NextResponse.json(
            { error: `Status pembayaran harus salah satu dari: ${STATUS_SAH.join(", ")}.` },
            { status: 400 },
        );
    }

    // Konstanta tersimpan tak terbaca = nominal dashboard dari bawaan → tidak boleh ditandai lunas (lib/insentif-settings).
    const tolakKonstanta = body.paymentStatus === "lunas" ? await tolakLunasTanpaKonstanta() : null;
    if (tolakKonstanta) return tolakKonstanta;

    // Penerima harus SAH untuk periode itu. Sebelumnya `salesCode` adalah teks bebas: penerima
    // fiktif, baris _OFFICE (pos kantor, bukan orang), atau kode di luar cakupan bisa dicatat
    // lunas dengan nominal karangan (audit 2026-08-28, H4).
    const payee = parsePayee(body.salesCode);
    if (payee.role === "sales") {
        if (isOfficeRow(body.salesCode, body.salesName ?? "")) {
            return NextResponse.json(
                { error: `${body.salesCode} adalah baris _OFFICE, bukan penerima insentif.` },
                { status: 400 },
            );
        }
        const [target] = await db
            .select({ id: salesTargets.id })
            .from(salesTargets)
            .where(and(
                eq(salesTargets.salesCode, body.salesCode),
                eq(salesTargets.principle, body.principle),
                eq(salesTargets.periodMonth, body.periodMonth),
                eq(salesTargets.periodYear, body.periodYear),
            ))
            .limit(1);
        if (!target) {
            return NextResponse.json(
                { error: `${body.salesCode}/${body.principle}: tidak punya target di periode ini, jadi tidak bisa dicatat sebagai penerima.` },
                { status: 400 },
            );
        }
    }

    const scope = await getScopeForUser(
        gate.session.user.id,
        { month: body.periodMonth, year: body.periodYear },
        gate.perms,
    );
    const identity = await getUserHierarchyIdentity(gate.session.user.id);
    if (!payeeInScope(scope, identity, body.salesCode)) {
        return NextResponse.json(
            { error: `${body.salesCode}: tidak termasuk tim Anda.` },
            { status: 403 },
        );
    }

    const now = new Date();
    const actor = gate.session.user.id;
    const actorName = gate.session.user.name ?? null;
    const markingLunas = body.paymentStatus === "lunas";
    // Tanggal bayar boleh dipilih (owner 8 Okt 2026, S4c-2); tanpa field = hari ini seperti dulu.
    // Hanya dibaca saat menandai lunas — sama dengan PATCH.
    const tanggal = resolvePaidAt(body.paymentStatus, body.paymentDate, body, now);
    if ("error" in tanggal) return NextResponse.json({ error: tanggal.error }, { status: 400 });
    const paidAt = tanggal.date;
    const kunci = and(
        eq(incentivePayments.salesCode, body.salesCode),
        eq(incentivePayments.principle, body.principle),
        eq(incentivePayments.periodMonth, body.periodMonth),
        eq(incentivePayments.periodYear, body.periodYear),
    );

    // Kunci = salesCode + principle + period (mix → 1 payment per principle), ditegakkan oleh
    // uq_incentive_payments_key di DB sejak 2026-08-24. Ini penting justru karena UI menembak
    // satu POST PER BARIS secara paralel (Promise.allSettled di handleMarkLunas): dengan pola
    // SELECT-cek-lalu-INSERT yang lama, dua request untuk key yang sama bisa lolos berbarengan
    // dan menghasilkan DUA baris pembayaran untuk satu orang (audit temuan C2 + H3).
    // Transaksi: baris yang SUDAH lunas lalu dilunasi lagi menimpa tanggal/pencatat — nilai lamanya
    // dicatat di kontrol_audit_log bersama penimpaannya (tinjauan PR #134).
    const row = await db.transaction(async (tx) => {
        // Satu hak satu jalur: yang sudah dimasukkan ke gaji tidak dibayar lagi di sini (owner Q378).
        const lewatGaji = await tolakJalurGaji(tx, { kode: body.salesCode, principle: body.principle, tahun: body.periodYear, bulan: body.periodMonth });
        if (lewatGaji) return { tolak: lewatGaji };
        // Baris selalu dikunci: yang SUDAH lunas tidak boleh mundur (tolakMundurLunas) dan nominalnya tidak boleh ditimpa.
        const [lama] = await tx.select({
            paymentStatus: incentivePayments.paymentStatus,
            totalIncentive: incentivePayments.totalIncentive,
            paymentDate: incentivePayments.paymentDate,
            paidBy: incentivePayments.paidBy,
        }).from(incentivePayments).where(kunci).for("update");
        const tolak = tolakMundurLunas(lama?.paymentStatus, body.paymentStatus) ?? tolakUbahNominalLunas(lama, totalIncentive);
        if (tolak) return { tolak };
        const [hasil] = await tx
            .insert(incentivePayments)
            .values({
                id: randomUUID(),
                salesCode: body.salesCode,
                salesName: body.salesName,
                principle: body.principle,
                branch: body.branch,
                periodMonth: body.periodMonth,
                periodYear: body.periodYear,
                totalIncentive,
                paymentStatus: body.paymentStatus ?? "belum",
                paymentProofUrl: body.paymentProofUrl ?? null,
                paymentDate: markingLunas ? paidAt : null,
                paidBy: markingLunas ? actor : null,
                paidByName: markingLunas ? actorName : null,
                updatedBy: actor,
                createdAt: now,
                updatedAt: now,
            })
            .onConflictDoUpdate({
                target: [incentivePayments.salesCode, incentivePayments.principle, incentivePayments.periodMonth, incentivePayments.periodYear],
                set: {
                    salesName: body.salesName,
                    totalIncentive,
                    // HANYA ditimpa kalau memang dikirim. Sebelumnya `?? "belum"` dan `?? null` ada di
                    // dalam blok UPDATE, jadi satu POST tanpa field itu (skrip rekap, retry, pemakaian
                    // ulang endpoint upsert) MERESET baris yang sudah lunas jadi "belum" dan menghapus
                    // bukti bayarnya — uang yang sudah ditransfer muncul kembali sebagai utang
                    // (audit 2026-08-28, M5).
                    ...(body.paymentStatus !== undefined ? { paymentStatus: body.paymentStatus } : {}),
                    ...(body.paymentProofUrl !== undefined ? { paymentProofUrl: body.paymentProofUrl } : {}),
                    // Diisi hanya saat menandai lunas — dulu cabang UPDATE tidak mengisinya sama
                    // sekali (berbeda dari PATCH), jadi pembayaran bisa jadi "lunas" tanpa jejak.
                    ...(markingLunas ? { paymentDate: paidAt, paidBy: actor, paidByName: actorName } : {}),
                    updatedBy: actor,
                    updatedAt: now,
                    // createdAt sengaja TIDAK di-set.
                },
                // Baris yang belum ada tidak bisa dikunci di atas: kiriman bersamaan yang melunasi duluan tidak boleh ditimpa.
                setWhere: lama ? undefined : ne(incentivePayments.paymentStatus, "lunas"),
            })
            .returning({ id: incentivePayments.id, createdAt: incentivePayments.createdAt });
        if (!hasil) return { tolak: "Pembayaran ini baru saja ditandai lunas oleh orang lain. Muat ulang halaman ini." };
        const relunas = markingLunas && paidAt ? perubahanLunas(lama, { paymentDate: paidAt, paidBy: actor }) : null;
        // Baris lunas bernominal lain sudah ditolak di atas, jadi keduanya tidak pernah terisi bersamaan.
        const ubah = relunas ?? (lama && lama.paymentStatus !== "lunas" && lama.totalIncentive !== totalIncentive
            ? { totalIncentive: { lama: lama.totalIncentive, baru: totalIncentive } } : null);
        if (ubah) {
            await tx.insert(kontrolAuditLog).values({
                id: randomUUID(), entity: "insentif_sales.payment", entityId: hasil.id, action: relunas ? "relunas" : "ubah_nominal",
                actorId: actor, actorName, payload: ubah, createdAt: now,
            });
        }
        return hasil;
    });
    if ("tolak" in row) return NextResponse.json({ error: row.tolak }, { status: 409 });

    const action = row.createdAt.getTime() === now.getTime() ? "created" : "updated";
    return NextResponse.json({ id: row.id, action }, { status: action === "created" ? 201 : 200 });
}
