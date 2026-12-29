/*
 * Tujuan: GET ?salesCode=&date=YYYY-MM-DD -> pencapaian satu Sales pada tanggal itu (kartu siap screenshot di Laporan Kunjungan). Baca saja, dari cache Accurate.
 * Caller: app/(dashboard)/form-kontrol/Pencapaian.tsx. Dependensi: lib/form-kontrol (resolveScope, canAccessSales), lib/form-kontrol/pencapaian, lib/kasir/pembaca (tanggalSah), lib/rbac/resolve.
 * Main Functions: GET. Side Effects: tidak ada.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { canAccessSales, resolveScope } from "@/lib/form-kontrol";
import { galatRute } from "@/lib/form-kontrol/galat-rute";
import { muatPencapaian } from "@/lib/form-kontrol/pencapaian";
import { tanggalSah } from "@/lib/kasir/pembaca";

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const q = new URL(req.url).searchParams, salesCode = q.get("salesCode")?.trim() ?? "", date = q.get("date")?.trim() ?? "";
        if (!salesCode || !tanggalSah(date)) return NextResponse.json({ error: "salesCode dan date (YYYY-MM-DD) wajib diisi." }, { status: 400 });
        if (!canAccessSales(await resolveScope(gate.session), salesCode)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        return NextResponse.json(await muatPencapaian(salesCode, date));
    } catch (e) {
        return galatRute("pencapaian GET", e);
    }
}
