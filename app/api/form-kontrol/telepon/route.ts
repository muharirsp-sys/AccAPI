/*
 * Tujuan: Nomor telepon toko (owner 29 Des 2026). POST { id, salesCode, custCode, principle, date, nomor } atau { …, belum: alasan } = jawaban langkah Telepon kunjungan;
 *   `tertunda` = kiriman antrean ponsel. GET = daftar toko JKS beserta nomornya dalam cakupan akun (Sales: tokonya sendiri; SPV/SM: timnya; Admin: semua).
 * Caller: visit/[custCode]/Kunjungan.tsx, antrean ponsel (jalur "telepon"), tabs/TabTelepon.tsx. Dependensi: lib/form-kontrol (cakupan), lib/form-kontrol/telepon-db.
 * Main Functions: GET, POST. Side Effects: INSERT toko_telepon. Tidak menulis Accurate.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { galatTanggalSalesman, resolveScope } from "@/lib/form-kontrol";
import { divisiSalesSah, sedangMenggantikan } from "@/lib/form-kontrol/scope";
import { daftarTelepon, tulisTelepon } from "@/lib/form-kontrol/telepon-db";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function GET() {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        return NextResponse.json({ rows: await daftarTelepon((await resolveScope(gate.session)).allowedSalesCodes) });
    } catch (e) {
        return galatRute("telepon GET", e);
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const body = await req.json().catch(() => null) as Record<string, unknown> | null;
        const k = { salesCode: teks(body?.salesCode), custCode: teks(body?.custCode), principle: teks(body?.principle), date: teks(body?.date) };
        if (!body || !k.salesCode || !k.custCode || !k.principle || !/^\d{4}-\d{2}-\d{2}$/.test(k.date)) return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Data kunjungan belum lengkap. Muat ulang halaman." }, { status: 400 });
        const scope = await resolveScope(gate.session);
        if (!await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return NextResponse.json({ kode: "FORBIDDEN", error: "Toko ini bukan di rute Anda." }, { status: 403 });
        const mundur = galatTanggalSalesman(scope, k.date, witaToday());
        if (mundur) return jawabGalat(mundur);
        const hasil = await tulisTelepon({ ...body, ...k }, { petugas: { id: gate.session.user.id, nama: gate.session.user.name ?? gate.session.user.id }, hariIni: witaToday(),
            pemilik: scope.salesCode === k.salesCode, menggantikan: sedangMenggantikan(scope, k.salesCode) });
        return "galat" in hasil ? jawabGalat(hasil.galat) : NextResponse.json({ success: true, telepon: hasil });
    } catch (e) {
        return galatRute("telepon POST", e);
    }
}
