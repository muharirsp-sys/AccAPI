/*
 * Tujuan: Isi Beranda akun Sales (rute hari ini, tagihan, target, toko berikutnya, rute hari kerja berikutnya). Baca saja, dari cache.
 * Caller: app/(dashboard)/BerandaSales.tsx. Dependensi: lib/form-kontrol/{scope,beranda-sales}, lib/rbac/resolve (form_kontrol.view).
 * Main Functions: GET. Side Effects: tidak ada.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { muatBeranda } from "@/lib/form-kontrol/beranda-sales";
import { witaToday } from "@/lib/beranda";

export async function GET() {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const s = await resolveScope(gate.session);
        if (!s.salesCode) return NextResponse.json({ sales: false });
        return NextResponse.json({ sales: true, ...await muatBeranda({ salesCode: s.salesCode, salesName: s.salesName ?? s.salesCode, menggantikan: s.menggantikan ?? [] }, witaToday()) });
    } catch (e) {
        console.error("[beranda-sales] gagal membaca", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Beranda Sales gagal dibaca." }, { status: 500 });
    }
}
