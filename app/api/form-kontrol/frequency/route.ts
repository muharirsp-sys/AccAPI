import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { canAccessSales, getFrequencyData, resolveScope } from "@/lib/form-kontrol";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;

    try {
        const { searchParams } = new URL(req.url);
        const salesCode = searchParams.get("salesCode") ?? "";
        const principle = searchParams.get("principle") ?? "";
        const today = new Date();
        const periodMonth = parseInt(searchParams.get("month") ?? String(today.getMonth() + 1), 10);
        const periodYear  = parseInt(searchParams.get("year")  ?? String(today.getFullYear()), 10);
        // Baris frekuensi = baris JKS: cakupan sama dengan GET jks (FK-MSM butir 4).
        if (!canAccessSales(await resolveScope(gate.session), salesCode)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

        const result = await getFrequencyData(salesCode, principle, periodMonth, periodYear);
        return NextResponse.json(result);
    } catch (e) {
        return galatRute("frequency GET", e);
    }
}
