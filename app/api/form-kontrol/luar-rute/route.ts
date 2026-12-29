/*
 * Tujuan: Kunjungan LUAR RUTE (FK-MSM2, owner 12 Okt 2026). GET = daftar kunjungan luar rute salesman (tanggal itu + yang masih menunggu
 *   keputusan JKS) untuk konfirmasi di akhir sesi; POST = tambah pelanggan Accurate cabang salesman ke kunjungan HARI INI.
 * Caller: app/(dashboard)/form-kontrol/tabs/LuarRute.tsx (Rute hari ini: tambah; Laporan harian: daftar + konfirmasi).
 * Dependensi: lib/form-kontrol (resolveScope, canAccessSales, getJksPrinciples, tambahLuarRute, daftarLuarRute), lib/order-cabang
 *   (cakupanCabang, jawabGalat), lib/beranda (witaToday), lib/toko-baru/daftar (bacaTokoLain), db customer.
 * Main Functions: GET ?salesCode=&date=, POST { salesCode, principle, date, customerNo, divisiLain? }.
 * Side Effects: POST menulis kunjungan_luar_rute + kontrol_audit_log (lib/form-kontrol/luar-rute).
 *
 * Aturan POST (semua diperiksa server; galat = { ok:false, kode, error } berkalimat Indonesia):
 *   - izin form_kontrol.submit; HANYA akun salesman pemilik kode sales itu (SPV/admin baca-saja) → 403 BUKAN_PEMILIK;
 *   - tanggal = hari ini WITA menurut server (kunjungan luar rute tidak diisi mundur) → 400 TANGGAL_BUKAN_HARI_INI;
 *   - cabang = cakupan O1 (cabang karyawan Accurate salesman; galat tautan O1 diteruskan); pelanggan aktif di cabang itu, dicocokkan
 *     customerNo persis (tak peka huruf) → 404 PELANGGAN_TIDAK_DITEMUKAN;
 *   - divisiLain (owner 29 Des 2026): toko yang baru terdaftar di divisi lain boleh langsung dikunjungi dengan kode tokonya; didaftarkan saat membuat order;
 *   - principal = principal JKS aktif salesman; salesman TANPA JKS → nama cabang Accurate-nya → 403 PRINCIPAL_LUAR_CAKUPAN;
 *   - toko yang sudah di rute JKS hari ini → 409 SUDAH_DI_RUTE (tidak ganda); menambah ulang = baris yang sama.
 */
import { NextResponse } from "next/server";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { customer } from "@/db/schema";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { canAccessSales, daftarLuarRute, getJksPrinciples, resolveScope, tambahLuarRute } from "@/lib/form-kontrol";
import { periksaAlasanLuarRute } from "@/lib/form-kontrol/constants";
import { cakupanCabang, jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";
import { galatRute } from "@/lib/form-kontrol/galat-rute";
import { bacaTokoLain } from "@/lib/toko-baru/daftar";

const TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const { searchParams } = new URL(req.url);
        const salesCode = searchParams.get("salesCode") ?? "";
        const date = searchParams.get("date") || witaToday();
        if (!salesCode || !TANGGAL.test(date)) return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Pilih salesman dan tanggalnya dulu." });
        if (!canAccessSales(await resolveScope(gate.session), salesCode)) return jawabGalat({ status: 403, kode: "LUAR_CAKUPAN", error: "Kode sales ini bukan yang Anda pegang." });
        return NextResponse.json({ ok: true, rows: await daftarLuarRute(salesCode, date), date });
    } catch (e) {
        return galatRute("luar-rute GET", e, { ok: false, error: "Internal server error" });
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    const session = gate.session;
    try {
        const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
        const teks = (k: string) => (typeof body?.[k] === "string" ? (body[k] as string).trim() : "");
        const salesCode = teks("salesCode"), principle = teks("principle"), date = teks("date"), customerNo = teks("customerNo");
        if (!salesCode || !principle || !TANGGAL.test(date) || !customerNo || customerNo.length > 80) {
            return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Data kunjungan belum lengkap. Muat ulang halaman." });
        }
        // Owner 19 Des 2026: kunjungan luar rute wajib beralasan (pilihan; "Lainnya" wajib ditulis).
        const alasan = periksaAlasanLuarRute(body?.alasan, body?.alasanCatatan);
        if ("error" in alasan) return jawabGalat({ status: 400, kode: "ALASAN_WAJIB", error: alasan.error });
        const scope = await resolveScope(session);
        if (scope.salesCode !== salesCode) {
            return jawabGalat({ status: 403, kode: "BUKAN_PEMILIK", error: "Kunjungan luar rute hanya bisa ditambahkan salesman pemilik rute, dari akunnya sendiri." });
        }
        const hariIni = witaToday();
        if (date !== hariIni) {
            return jawabGalat({ status: 400, kode: "TANGGAL_BUKAN_HARI_INI", error: `Kunjungan luar rute hanya untuk hari ini (${hariIni}). Muat ulang Rute hari ini.` });
        }
        const c = await cakupanCabang(String(session.user.id), gate.perms!, true);
        if ("galat" in c) return jawabGalat(c.galat);
        const cakupan = c.cakupan;
        const jks = await getJksPrinciples([salesCode]);
        const boleh = jks.length ? jks : !cakupan.semua && cakupan.branchName ? [cakupan.branchName] : [];
        if (!boleh.includes(principle)) {
            return jawabGalat({ status: 403, kode: "PRINCIPAL_LUAR_CAKUPAN",
                error: `Principal ${principle} bukan principal Anda (${boleh.join(", ") || "belum ada JKS maupun cabang Accurate"}).` });
        }
        const rows = await db.select({ id: customer.id, customerNo: customer.customerNo, name: customer.name, alamat: customer.alamat })
            .from(customer).where(and(sql`upper(trim(${customer.customerNo})) = ${customerNo.toUpperCase()}`, eq(customer.suspended, false),
                isNotNull(customer.branchId), cakupan.semua ? undefined : eq(customer.branchId, cakupan.branchId))).limit(2);
        let pelanggan: Parameters<typeof tambahLuarRute>[0]["pelanggan"] | null = rows.length === 1 ? { ...rows[0], id: Number(rows[0].id) } : null;
        if (!pelanggan && body?.divisiLain === true && !cakupan.semua) {
            const t = await bacaTokoLain(customerNo, cakupan.branchId);
            if (t?.disini) return jawabGalat({ status: 409, kode: "SUDAH_DI_DIVISI", error: `${t.nama} sudah terdaftar di divisi Anda sebagai ${t.disini}. Cari dengan kode itu.` });
            if (t?.sebab) return jawabGalat({ status: 409, kode: "TOKO_KHUSUS", error: t.sebab });
            if (t) pelanggan = { id: null, customerNo: t.kode, name: t.nama, alamat: t.alamat };
        }
        if (!pelanggan) {
            return jawabGalat({ status: 404, kode: "PELANGGAN_TIDAK_DITEMUKAN",
                error: `Pelanggan ${customerNo} tidak ditemukan sebagai pelanggan aktif${cakupan.semua ? "" : ` cabang Anda (${cakupan.branchName || cakupan.branchId})`}.` });
        }
        const hasil = await tambahLuarRute({ salesCode, principle, tanggal: date, pelanggan,
            aktorId: String(session.user.id), aktorNama: session.user.name ?? null, alasan: alasan.alasan, alasanCatatan: alasan.catatan });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        return NextResponse.json({ ok: true, baru: hasil.baru, row: hasil.row }, { status: hasil.baru ? 201 : 200 });
    } catch (e) {
        return galatRute("luar-rute POST", e, { ok: false, error: "Internal server error" });
    }
}
