/*
 * Tujuan: GET agregat insentif SM (strata flat Value, lib/insentif-sm-calc) per periode.
 * Caller: app/(dashboard)/insentif-sales/page.tsx (SmIncentiveTable, view="sm").
 * Dependensi: lib/insentif-hitung (hitungInsentifSm; rumusnya di lib/insentif-sm-calc),
 *   db/schema (spvSalesAssignment, smSpvAssignment).
 * Main Functions: GET — resolve nama SM per baris target, SUM target & realisasi Value seluruh
 *   sales di bawahnya, lalu calculateInsentifSM. Tidak ada support principle utk SM (belum ada
 *   aturannya). SEMUA status principal ikut dihitung (termasuk ENERGIZER/"principle"); yang
 *   dibuang hanya baris _OFFICE — filternya ada di dalam calc supaya ikut ke-test.
 *   Resolusi SM: sm_spv_assignment (via SPV baris itu) → fallback sales_targets.sm_name.
 * Side Effects: DB read only.
 */

import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac/resolve";
import { getScopeForUser } from "@/lib/insentif-hierarchy-scope";
import { hitungInsentifSm } from "@/lib/insentif-hitung";

export async function GET(req: NextRequest) {
    const gate = await requirePermission(req, "insentif_sales.view");
    if (gate.response) return gate.response;

    const { searchParams } = req.nextUrl;
    const now = new Date();
    const month = parseInt(searchParams.get("month") ?? String(now.getMonth() + 1), 10);
    const year = parseInt(searchParams.get("year") ?? String(now.getFullYear()), 10);

    const scope = await getScopeForUser(gate.session.user.id, { month, year }, gate.perms);
    const { rows, konstanta, konstantaSumber } = await hitungInsentifSm(month, year, scope);

    return NextResponse.json({ month, year, rows, konstanta, konstantaSumber });
}
