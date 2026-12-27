/*
 * Tujuan: GET agregat insentif SPV (strata Value, lib/insentif-spv-calc) per periode.
 * Caller: app/(dashboard)/insentif-sales/page.tsx (SpvIncentiveTable, view="spv").
 * Dependensi: lib/insentif-hitung (hitungInsentifSpv; rumusnya di lib/insentif-spv-calc),
 *   db/schema (spvSalesAssignment).
 * Main Functions: GET — group baris target per SPV, SUM realisasi per principal lintas sales
 *   bawahan & channel, lalu calculateInsentifSPV.
 *   Nama SPV per salesCode diambil dari spv_sales_assignment (Bagian C) kalau sudah di-assign,
 *   fallback ke sales_targets.spv_name (teks bebas) kalau belum. Assignment table masih additive/
 *   opsional — tidak breaking selama admin belum mengisi Kelola Hierarki.
 *   Support principle per SPV per principal dibaca dari spv_support: yang menutup penuh rate
 *   mengeluarkan principal itu dari hitungan jumlah principal (lihat lib/insentif-spv-calc).
 *   Principal yang semua sales-nya "principle" tetap dihitung kalau tombolnya dinyalakan
 *   (app_setting spvIkutKey, lewat /api/insentif-sales/spv-ikut).
 * Side Effects: DB read only.
 */

import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac/resolve";
import { getScopeForUser } from "@/lib/insentif-hierarchy-scope";
import { hitungInsentifSpv } from "@/lib/insentif-hitung";

export async function GET(req: NextRequest) {
    const gate = await requirePermission(req, "insentif_sales.view");
    if (gate.response) return gate.response;

    const { searchParams } = req.nextUrl;
    const now = new Date();
    const month = parseInt(searchParams.get("month") ?? String(now.getMonth() + 1), 10);
    const year = parseInt(searchParams.get("year") ?? String(now.getFullYear()), 10);

    const scope = await getScopeForUser(gate.session.user.id, { month, year }, gate.perms);
    const { rows, konstanta, konstantaSumber } = await hitungInsentifSpv(month, year, scope);

    return NextResponse.json({ month, year, rows, konstanta, konstantaSumber });
}
