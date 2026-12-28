/*
 * Tujuan: Status pengiriman dan retur satu toko di satu divisi untuk Sales (owner Q1026, Q1070). Baca saja; tanpa driver, foto, dan uang COD.
 * Caller: visit/[custCode]/PengirimanToko.tsx. Dependensi: lib/pengiriman/db, lib/retur/db, lib/form-kontrol/{db,scope}. Main Functions: GET. Side Effects: tidak ada.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { witaToday } from "@/lib/beranda";
import { resolveScope } from "@/lib/form-kontrol";
import { pelangganCabang } from "@/lib/form-kontrol/db";
import { divisiSalesSah } from "@/lib/form-kontrol/scope";
import { kirimToko } from "@/lib/pengiriman/db";
import { returToko } from "@/lib/retur/db";
import { sebabGalat } from "@/lib/sebab-galat";

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const p = new URL(req.url).searchParams, k = (n: string) => p.get(n)?.trim() ?? "", salesCode = k("salesCode"), custCode = k("custCode"), principle = k("principle"), date = k("date"), hariIni = witaToday();
        if (!salesCode || !custCode || !principle || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "Data kunjungan belum lengkap. Muat ulang halaman." }, { status: 400 });
        if (!await divisiSalesSah(await resolveScope(gate.session), salesCode, principle, date)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        const pel = (await pelangganCabang([custCode], principle))(custCode);
        const [kirim, retur] = await Promise.all([pel ? kirimToko(pel.customerNo, hariIni) : [], returToko(custCode, principle, hariIni)]);
        return NextResponse.json({ kirim, retur, hariIni });
    } catch (e) {
        console.error("[pengiriman-toko]", sebabGalat(e));
        return NextResponse.json({ error: "Status pengiriman gagal dibaca." }, { status: 500 });
    }
}
