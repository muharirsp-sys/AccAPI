/*
 * Tujuan: Analisis Sales untuk SPV, SM, dan Admin dalam cakupannya (P1.4). GET ?lihat=tim = ringkasan per SPV/principal; ?lihat=omzet (&salesCode= atau &jenis=&kunci=) = penyebab omzet
 *   berubah; ?lihat=promo&periode= = hasil program; ?lihat=frekuensi = tinjauan usulan frekuensi. POST { id, putusan, catatan } = putusan sesudah satu putaran.
 * Caller: tabs/TabAnalisis.tsx, tabs/TabKinerja.tsx. Dependensi: lib/analisis-sales-db, lib/kpi-sales-db, lib/form-kontrol/scope, lib/rbac/resolve (form_kontrol.view / submit).
 * Main Functions: GET, POST. Side Effects: POST menulis putusan tinjauan di usulan_frekuensi + audit.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { canAccessSales, resolveScope, writeKontrolAudit } from "@/lib/form-kontrol";
import { bolehMenugaskan } from "@/lib/form-kontrol/scope";
import { kinerjaSales } from "@/lib/kpi-sales-db";
import { fakturTerakhir, hasilPromo, kunciKelompok, putuskanTinjauan, ringkasTim, tinjauanFrekuensi, uraiOmzet, type JenisKelompok } from "@/lib/analisis-sales-db";
import { jawabGalat } from "@/lib/order-cabang";
import { sebabGalat } from "@/lib/sebab-galat";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const DITOLAK = () => NextResponse.json({ kode: "FORBIDDEN", error: "Forbidden" }, { status: 403 });

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const scope = await resolveScope(gate.session), q = new URL(req.url).searchParams, hariIni = witaToday(), lihat = q.get("lihat"), kode = teks(q.get("salesCode"));
        if (!bolehMenugaskan(scope) || (kode && !canAccessSales(scope, kode))) return DITOLAK();
        if (lihat === "frekuensi") return NextResponse.json({ ok: true, rows: await tinjauanFrekuensi(scope.allowedSalesCodes, await fakturTerakhir(hariIni)) });
        const k = await kinerjaSales(kode ? [kode] : scope.allowedSalesCodes, hariIni), semua = [...k.baris, ...k.diam];
        if (lihat === "tim") return NextResponse.json({ ok: true, ...await ringkasTim(k, hariIni) });
        if (lihat === "omzet") {
            const jenis = q.get("jenis") as JenisKelompok | null, kunci = q.get("kunci") ?? "", baris = jenis === "spv" || jenis === "principal" ? semua.filter((b) => kunciKelompok(b, jenis) === kunci) : semua;
            return NextResponse.json({ ok: true, omzet: baris.length && k.tuntas && k.hari.lewat > 0 ? await uraiOmzet(baris, k.tuntas) : null });
        }
        if (lihat === "promo") {
            const periode = q.get("periode") ?? hariIni.slice(0, 7);
            if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periode) || periode > hariIni.slice(0, 7)) return NextResponse.json({ kode: "PERIODE_TIDAK_VALID", error: "Pilih bulan ini atau bulan sebelumnya." }, { status: 400 });
            return NextResponse.json({ ok: true, ...await hasilPromo(semua, periode, hariIni) });
        }
        return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Pilihan tampilan tidak dikenal. Muat ulang halaman." }, { status: 400 });
    } catch (e) {
        console.error("[analisis-sales] gagal membaca", sebabGalat(e));
        return NextResponse.json({ error: "Analisis Sales gagal dibaca." }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session), hariIni = witaToday();
        const d = { id: teks(b?.id), putusan: teks(b?.putusan), catatan: teks(b?.catatan) };
        if (!bolehMenugaskan(scope)) return DITOLAK();
        if (!d.id) return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Data yang diputuskan tidak terbaca. Muat ulang halaman." }, { status: 400 });
        const hasil = await putuskanTinjauan({ ...d, oleh: gate.session.user.id, kode: scope.allowedSalesCodes, sampai: await fakturTerakhir(hariIni) });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        await writeKontrolAudit("usulan_frekuensi", hasil.id, `tinjau_${d.putusan}`, gate.session.user.id, gate.session.user.name, { ...d, salesCode: hasil.salesCode });
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        console.error("[analisis-sales] gagal menyimpan", sebabGalat(e));
        return NextResponse.json({ kode: "GAGAL_DISIMPAN", error: "Keputusan belum tersimpan. Coba lagi." }, { status: 500 });
    }
}
