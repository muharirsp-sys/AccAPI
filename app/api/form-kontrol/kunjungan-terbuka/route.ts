/*
 * Tujuan: Kunjungan hari ini yang belum check-out milik akun yang masuk, untuk mengunci layar Sales di kunjungan itu (owner 28 Des 2026).
 * Caller: app/(dashboard)/form-kontrol/KunciKunjungan.tsx.
 * Dependensi: requirePermissionH, resolveScope, lib/form-kontrol/terbuka-db.
 * Main Functions: GET.
 * Side Effects: tidak ada (baca saja). Hanya akun yang punya kode sales; SPV, SM, dan Admin tidak pernah terkunci.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { witaToday } from "@/lib/beranda";
import { galatRute } from "@/lib/form-kontrol/galat-rute";
import { kunjunganTerbuka } from "@/lib/form-kontrol/terbuka-db";

export async function GET() {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const scope = await resolveScope(gate.session);
        return NextResponse.json({ rows: scope.salesCode ? await kunjunganTerbuka(db, String(gate.session.user.id), witaToday()) : [] });
    } catch (e) {
        return galatRute("kunjungan-terbuka GET", e);
    }
}
