/*
 * Tujuan: GET { rows } materi jualan yang sudah disahkan untuk principal kunjungan Sales (owner Q61). Satu alamat per principal per hari, jadi cukup sekali disiapkan untuk seluruh rute dan tetap terbaca tanpa sinyal.
 * Caller: visit/[custCode]/JawabKeberatan.tsx, tabs/TabAo.tsx (siapkanLuring), public/sw.js. Dependensi: lib/keberatan/db, lib/form-kontrol/scope. Izin: form_kontrol.view dan principal Sales itu sendiri.
 * Main Functions: GET. Side Effects: hanya SELECT.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { resolveScope } from "@/lib/form-kontrol";
import { galatRute } from "@/lib/form-kontrol/galat-rute";
import { divisiSalesSah } from "@/lib/form-kontrol/scope";
import { materiSales } from "@/lib/keberatan/db";
import { requirePermission } from "@/lib/rbac/resolve";

export async function GET(req: Request) {
    const gate = await requirePermission(req, "form_kontrol.view");
    if (gate.response) return gate.response;
    const q = new URL(req.url).searchParams, salesCode = q.get("salesCode")?.trim() ?? "", principle = q.get("principle")?.trim() ?? "", date = q.get("date") ?? "";
    if (!salesCode || !principle || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "Data kunjungan belum lengkap. Muat ulang halaman." }, { status: 400 });
    try {
        if (!await divisiSalesSah(await resolveScope(gate.session), salesCode, principle, date)) return NextResponse.json({ error: "Principal ini bukan bagian Anda." }, { status: 403 });
        return NextResponse.json({ rows: await materiSales(principle, witaToday()) });
    } catch (e) { return galatRute("keberatan GET", e); }
}
