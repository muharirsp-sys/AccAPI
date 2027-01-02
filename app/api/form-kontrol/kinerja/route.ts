/*
 * Tujuan: Kinerja Sales bulan berjalan. GET = Value/AO/EC terhadap laju kalender kerja per Sales; GET ?salesCode= = bukti, toko perhatian, usulan frekuensi.
 *   POST { salesCode, custCode, principle, putusan, catatan } = putusan SPV/SM/Admin atas usulan frekuensi (JKS tidak diubah dari sini).
 * Caller: tabs/TabKinerja.tsx. Dependensi: lib/kpi-sales-db, lib/form-kontrol/scope, lib/rbac/resolve (form_kontrol.view / submit).
 * Main Functions: GET, POST. Side Effects: POST menulis usulan_frekuensi + audit.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { canAccessSales, resolveScope, writeKontrolAudit } from "@/lib/form-kontrol";
import { bolehMenugaskan } from "@/lib/form-kontrol/scope";
import { kinerjaSales, putuskanFrekuensi, rincianSales } from "@/lib/kpi-sales-db";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const DITOLAK = () => NextResponse.json({ kode: "FORBIDDEN", error: "Forbidden" }, { status: 403 });

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const scope = await resolveScope(gate.session), kode = teks(new URL(req.url).searchParams.get("salesCode")), hariIni = witaToday();
        if (!bolehMenugaskan(scope)) return DITOLAK();
        if (kode && !canAccessSales(scope, kode)) return DITOLAK();
        if (!kode) return NextResponse.json(await kinerjaSales(scope.allowedSalesCodes, hariIni));
        // Corong kunjungan (bacaan termahal) cukup untuk Sales yang dibuka; pembandingnya hanya butuh Value.
        const [k, tim] = await Promise.all([kinerjaSales([kode], hariIni), kinerjaSales(scope.allowedSalesCodes, hariIni, true)]);
        const b = k.baris[0];
        if (!b) return NextResponse.json({ error: "Sales ini belum punya data bulan ini." }, { status: 404 });
        // Pembanding = Sales LAIN di principal yang sama dalam cakupan pembuka; tanpa pembanding = tidak dinilai.
        const lain = tim.baris.filter((x) => x.principle === b.principle && x.salesCode !== kode && x.nyata.value > 0);
        return NextResponse.json({ salesCode: kode, ...await rincianSales(b, lain.length ? lain.reduce((n, x) => n + x.nyata.value, 0) / lain.length : null, hariIni, k.fakturTanpaRincian) });
    } catch (e) {
        console.error("[kinerja-sales] gagal membaca", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Kinerja Sales gagal dibaca." }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session);
        const d = { salesCode: teks(b?.salesCode), custCode: teks(b?.custCode), principle: teks(b?.principle), putusan: teks(b?.putusan), catatan: teks(b?.catatan) };
        if (!d.salesCode || !d.custCode || !d.principle) return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Data toko belum lengkap. Muat ulang halaman." }, { status: 400 });
        if (!bolehMenugaskan(scope) || !canAccessSales(scope, d.salesCode)) return DITOLAK();
        const hasil = await putuskanFrekuensi({ ...d, oleh: gate.session.user.id, hariIni: witaToday() });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        await writeKontrolAudit("usulan_frekuensi", hasil.id, d.putusan, gate.session.user.id, gate.session.user.name, d);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        console.error("[kinerja-sales] gagal menyimpan", e instanceof Error ? e.message : e);
        return NextResponse.json({ kode: "GAGAL_DISIMPAN", error: "Keputusan belum tersimpan. Coba lagi." }, { status: 500 });
    }
}
