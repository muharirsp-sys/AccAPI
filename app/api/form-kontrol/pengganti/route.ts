/*
 * Tujuan: Pengganti sementara rute Sales. GET = penugasan berjalan/mendatang + daftar Sales tim. POST { salesCode, petugasKode, dari, sampai, alasan } = tugaskan;
 *   POST { id, akhiri: true } = akhiri sekarang.
 * Caller: tabs/PenggantiSementara.tsx. Dependensi: lib/form-kontrol/{scope,pengganti-db}, lib/rbac/resolve (form_kontrol.view / submit).
 * Main Functions: GET, POST. Side Effects: tulis pengganti_kunjungan + audit Form Kontrol.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope, writeKontrolAudit } from "@/lib/form-kontrol";
import { bolehMenugaskan } from "@/lib/form-kontrol/scope";
import { cabutPengganti, calonPengganti, daftarPengganti, tugaskanPengganti } from "@/lib/form-kontrol/pengganti-db";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const DITOLAK = () => NextResponse.json({ kode: "FORBIDDEN", error: "Pengganti sementara diatur oleh SPV, SM, atau Admin." }, { status: 403 });

export async function GET() {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const scope = await resolveScope(gate.session);
        if (!bolehMenugaskan(scope)) return DITOLAK();
        const [rows, sales] = await Promise.all([daftarPengganti(scope.allowedSalesCodes, witaToday()), calonPengganti(scope.allowedSalesCodes)]);
        return NextResponse.json({ rows, sales, hariIni: witaToday() });
    } catch (e) {
        console.error("[pengganti] gagal membaca", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Daftar pengganti gagal dibaca." }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session), oleh = gate.session.user.id;
        if (!bolehMenugaskan(scope)) return DITOLAK();
        if (!b) return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Isian tidak terbaca." }, { status: 400 });
        const hasil = b.akhiri === true ? await cabutPengganti(teks(b.id), scope.allowedSalesCodes, oleh)
            : await tugaskanPengganti({ salesCode: teks(b.salesCode), petugasKode: teks(b.petugasKode), dari: teks(b.dari), sampai: teks(b.sampai), alasan: teks(b.alasan),
                cakupan: scope.allowedSalesCodes, oleh, hariIni: witaToday() });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        await writeKontrolAudit("pengganti", hasil.id, b.akhiri === true ? "akhiri" : "tugaskan", oleh, gate.session.user.name, b);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        console.error("[pengganti] gagal menyimpan", e instanceof Error ? e.message : e);
        return NextResponse.json({ kode: "GAGAL_DISIMPAN", error: "Pengganti belum tersimpan. Coba lagi." }, { status: 500 });
    }
}
