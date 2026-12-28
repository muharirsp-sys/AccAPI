import { divisiSalesSah } from "@/lib/form-kontrol/scope";
/*
 * Tujuan: Saran item super satu kunjungan (owner 13 Nov 2026) — GET ?salesCode&custCode&principle&date -> { channel, wajib, lain, tersimpan,
 *   riwayatTerbaca, adaDaftar }. Dipakai langkah Merchandising di wizard Kunjungan.
 * Caller: app/(dashboard)/form-kontrol/visit/[custCode]/Kunjungan.tsx.
 * Dependensi: lib/form-kontrol (resolveScope, canAccessSales), lib/form-kontrol/item-super-db (muatSaranKunjungan).
 * Side Effects: baca Postgres + SQLite History Penjualan.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { muatSaranKunjungan } from "@/lib/form-kontrol/item-super-db";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const p = new URL(req.url).searchParams;
        const salesCode = p.get("salesCode") ?? "", custCode = p.get("custCode") ?? "", principle = p.get("principle") ?? "", tanggal = p.get("date") ?? "";
        if (!salesCode || !custCode || !principle || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
            return NextResponse.json({ error: "Data kunjungan belum lengkap. Muat ulang halaman." }, { status: 400 });
        }
        if (!await divisiSalesSah(await resolveScope(gate.session), salesCode, principle, tanggal)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        return NextResponse.json(await muatSaranKunjungan({ salesCode, custCode, principle, tanggal }));
    } catch (e) {
        return galatRute("item-super/saran GET", e, { error: "Saran item super belum berhasil dimuat." });
    }
}
