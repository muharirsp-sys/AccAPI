/*
 * Tujuan: Peluang jual antarprincipal bulan ini. GET = daftar dalam cakupan (Sales: miliknya; SPV/SM: timnya; Admin/BD: semua + pilihan Sales).
 *   POST { id, status, salesCode?, catatan? } = catat hasil atau putusan BD; POST { hitung: true } (Admin) = lengkapi daftar bulan ini.
 * Caller: tabs/TabPeluang.tsx. Dependensi: lib/form-kontrol/peluang-db, lib/form-kontrol/pengganti-db (daftar Sales), lib/rbac/resolve. Main Functions: GET, POST.
 * Side Effects: POST menulis peluang_jual + audit.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope, writeKontrolAudit } from "@/lib/form-kontrol";
import { daftarPeluang, segarkanPeluang, ubahPeluang } from "@/lib/form-kontrol/peluang-db";
import { getAllSalesProfiles } from "@/lib/form-kontrol/db";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export async function GET() {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const kode = (await resolveScope(gate.session)).allowedSalesCodes, bd = kode === null && gate.perms.has("form_kontrol.manage");
        const [rows, sales] = await Promise.all([daftarPeluang(kode, witaToday()), bd ? getAllSalesProfiles() : []]);
        return NextResponse.json({ rows, bd, sales: sales.map((s) => ({ kode: s.salesCode, nama: s.salesName })) });
    } catch (e) {
        console.error("[peluang] gagal membaca", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Daftar peluang gagal dibaca." }, { status: 500 });
    }
}
export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session);
        const bd = scope.allowedSalesCodes === null && gate.perms.has("form_kontrol.manage");
        if (b?.hitung === true) {
            if (!bd) return NextResponse.json({ kode: "FORBIDDEN", error: "Hanya Admin yang menghitung peluang." }, { status: 403 });
            return NextResponse.json({ success: true, ...await segarkanPeluang(witaToday(), true) });
        }
        const d = { id: teks(b?.id), status: teks(b?.status), salesCode: teks(b?.salesCode), catatan: teks(b?.catatan) };
        if (!d.id) return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Peluang tidak terbaca." }, { status: 400 });
        const hasil = await ubahPeluang({ ...d, oleh: gate.session.user.id, kode: bd ? null : scope.allowedSalesCodes ?? [] });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        await writeKontrolAudit("peluang_jual", hasil.id, d.status, gate.session.user.id, gate.session.user.name, d);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        console.error("[peluang] gagal menyimpan", e instanceof Error ? e.message : e);
        return NextResponse.json({ kode: "GAGAL_DISIMPAN", error: "Perubahan belum tersimpan. Coba lagi." }, { status: 500 });
    }
}
