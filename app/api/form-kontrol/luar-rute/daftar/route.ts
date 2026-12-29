/*
 * Tujuan: Mendaftarkan toko dari divisi lain ke divisi Sales di Accurate, saat Sales membuat ordernya (owner 29 Des 2026: "sales bisa langsung kunjungan, setelah
 *   kunjungan dan order, langsung toko tersebut terdaftar di accurate"). Tanpa persetujuan: tokonya sudah terdaftar, KTP-nya sudah ada di Accurate.
 * Caller: app/(dashboard)/form-kontrol/visit/[custCode]/DaftarkanToko.tsx.
 * Dependensi: lib/toko-baru/{accurate,daftar}, lib/form-kontrol/scope, lib/order-cabang, db (ao_control_daily, kunjungan_luar_rute).
 * Main Functions: POST { salesCode, custCode, principle, date }. Side Effects: menulis satu pelanggan di Accurate; mengulang aman (lib/toko-baru/daftar).
 * Aturan: akun Sales itu sendiri, hari ini, sudah check-in di toko itu, dan hasil kunjungannya Order.
 */
import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { aoControlDaily, kunjunganLuarRute } from "@/db/schema";
import { witaToday } from "@/lib/beranda";
import { db } from "@/lib/db";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { galatRute } from "@/lib/form-kontrol/galat-rute";
import { isKodeNoo } from "@/lib/form-kontrol/noo-aturan";
import { resolveScope } from "@/lib/form-kontrol/scope";
import { cakupanCabang, jawabGalat } from "@/lib/order-cabang";
import { bukaAccurate, tidakTerbaca } from "@/lib/toko-baru/accurate";
import { daftarkanDiDivisi } from "@/lib/toko-baru/daftar";

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const b = (await req.json().catch(() => null)) as Record<string, unknown> | null, teks = (k: string) => (typeof b?.[k] === "string" ? (b[k] as string).trim() : "");
        const salesCode = teks("salesCode"), custCode = teks("custCode"), principle = teks("principle"), date = teks("date"), hariIni = witaToday(), aktorId = String(gate.session.user.id);
        if (!salesCode || !custCode || !principle || isKodeNoo(custCode)) return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Data kunjungan belum lengkap. Muat ulang halaman." });
        if ((await resolveScope(gate.session)).salesCode !== salesCode) return jawabGalat({ status: 403, kode: "BUKAN_PEMILIK", error: "Toko hanya bisa didaftarkan Sales yang mengunjunginya, dari akunnya sendiri." });
        if (date !== hariIni) return jawabGalat({ status: 400, kode: "TANGGAL_BUKAN_HARI_INI", error: "Toko hanya bisa didaftarkan dari kunjungan hari ini." });
        const c = await cakupanCabang(aktorId, gate.perms!, true);
        if ("galat" in c) return jawabGalat(c.galat);
        if (c.cakupan.semua) return jawabGalat({ status: 403, kode: "CABANG_TIDAK_DIKETAHUI", error: "Hanya untuk akun Sales yang punya divisi." });
        const [[ao], [luar]] = await Promise.all([
            db.select({ checkinAt: aoControlDaily.checkinAt, status: aoControlDaily.status }).from(aoControlDaily).where(and(eq(aoControlDaily.salesCode, salesCode), eq(aoControlDaily.custCode, custCode), eq(aoControlDaily.principle, principle), eq(aoControlDaily.date, date))).limit(1),
            db.select({ id: kunjunganLuarRute.id }).from(kunjunganLuarRute).where(and(eq(kunjunganLuarRute.salesCode, salesCode), eq(kunjunganLuarRute.custCode, custCode), eq(kunjunganLuarRute.principle, principle), eq(kunjunganLuarRute.tanggal, date),
                isNull(kunjunganLuarRute.dibatalkanPada))).limit(1),
        ]);
        if (!ao?.checkinAt || (ao.status !== "ordered" && ao.status !== "active")) return jawabGalat({ status: 409, kode: "BELUM_ORDER", error: "Check-in dulu, lalu simpan hasil kunjungannya sebagai Order. Sesudah itu toko bisa didaftarkan." });
        const acc = await bukaAccurate();
        if (typeof acc === "string") return jawabGalat({ status: 503, kode: "ACCURATE_TIDAK_TERBUKA", error: "Accurate belum bisa dibuka, jadi tokonya belum didaftarkan. Coba lagi sebentar lagi, atau hubungi Admin." });
        const h = await daftarkanDiDivisi({ kunjunganId: luar?.id ?? null, kode: custCode, branchId: c.cakupan.branchId, tanggal: hariIni, aktorId, aktorNama: gate.session.user.name ?? null, salesCode, acc }).catch(tidakTerbaca);
        return "galat" in h ? jawabGalat(h.galat) : NextResponse.json({ ok: true, customerNo: h.customerNo, baru: h.baru }, { status: h.baru ? 201 : 200 });
    } catch (e) {
        return galatRute("luar-rute/daftar POST", e, { ok: false, error: "Internal server error" });
    }
}
