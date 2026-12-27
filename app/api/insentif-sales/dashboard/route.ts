/*
 * Tujuan: GET aggregated dashboard data Insentif Sales per periode.
 * Caller: app/(dashboard)/insentif-sales/page.tsx via fetch("/api/insentif-sales/dashboard").
 * Dependensi: lib/insentif-hitung (hitungan dan progres feed), lib/insentif-hierarchy-scope, lib/rbac/resolve.
 * Main Functions: GET, menggabungkan hitungan periode itu dengan cakupan tim, hari kerja berjalan, dan izin pemanggil.
 * Side Effects: DB read only.
 */

import { NextRequest, NextResponse } from "next/server";
import { getWorkdayProgress } from "@/lib/insentif-sales";
import { requirePermission } from "@/lib/rbac/resolve";
import { getScopeForUser, getUserHierarchyIdentity } from "@/lib/insentif-hierarchy-scope";
import { hitungInsentifSales } from "@/lib/insentif-hitung";

export async function GET(req: NextRequest) {
    const gate = await requirePermission(req, "insentif_sales.view");
    if (gate.response) return gate.response;

    const { searchParams } = req.nextUrl;
    const now = new Date();
    const month = parseInt(searchParams.get("month") ?? String(now.getMonth() + 1), 10);
    const year = parseInt(searchParams.get("year") ?? String(now.getFullYear()), 10);
    const principle = searchParams.get("principle") ?? undefined;
    const branch = searchParams.get("branch") ?? undefined;

    const scope = await getScopeForUser(gate.session.user.id, { month, year }, gate.perms);
    const { rows, progressFeed, gtAoMode, konstanta, konstantaSumber, opsiFilter } = await hitungInsentifSales(month, year, scope, { principle, branch });
    const timeGone = getWorkdayProgress(new Date());

    // Layar harus bisa membedakan "tidak ada datanya" dari "bukan cakupan Anda". Keduanya
    // sekarang menghasilkan tabel kosong yang identik, dan itu tidak bisa dibedakan dari
    // "target belum diunggah" (audit 2026-08-28, M13).
    const cakupan = scope === null
        ? { dibatasi: false as const }
        : {
            dibatasi: true as const,
            jumlahKode: scope.size,
            identitas: await getUserHierarchyIdentity(gate.session.user.id),
        };

    // Izin pemanggil (khusus modul ini) dikirim balik supaya layar bisa menyembunyikan tab yang
    // memang tidak boleh dibuka. Ini MURNI UX — setiap endpoint tetap menjaga dirinya sendiri;
    // menyembunyikan tab tanpa guard server bukan keamanan, cuma tebal-tipis basa-basi.
    const izin = [...(gate.perms ?? [])].filter((k) => k.startsWith("insentif_sales."));

    // konstanta ikut dikirim supaya rincian di layar (ambang AO, strata, PPh) memakai angka
    // yang SAMA dengan yang dipakai server saat menghitung — bukan salinan hardcode di UI.
    return NextResponse.json({ month, year, timeGone, rows, progressFeed, gtAoMode, konstanta, konstantaSumber, cakupan, opsiFilter, izin });
}
