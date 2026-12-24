/*
 * Tujuan: Laporan kesiapan identitas rute (P0.2, Q1042; owner 21 Des 2026) — penugasan JKS satu tanggal yang tokonya belum cocok dengan
 *   pelanggan Accurate di divisinya, atau salesman-nya berkaryawan Accurate nonaktif/tak tertaut. Untuk pemeriksaan H−1 dan pagi.
 * Caller: tab Kontrol JKS (app/(dashboard)/form-kontrol/tabs/TabJks.tsx).
 * Dependensi: lib/form-kontrol (kesiapanIdentitas, resolveScope), RBAC form_kontrol.view.
 * Side Effects: tidak ada (hanya membaca cache).
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { kesiapanIdentitas, resolveScope } from "@/lib/form-kontrol";
import { witaToday } from "@/lib/beranda";

/** Peran yang melihat tab Kontrol JKS (shared.tsx TABS "jks"); salesman tidak memakai laporan ini. */
const PERAN = new Set(["admin", "manager", "admin_sales", "sm", "spv"]);

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    const tanggal = new URL(req.url).searchParams.get("tanggal") ?? witaToday();
    const t = new Date(`${tanggal}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== tanggal) {
        return NextResponse.json({ ok: false, error: "Tanggal tidak terbaca. Pilih lagi tanggalnya." }, { status: 400 });
    }
    try {
        const scope = await resolveScope(gate.session);
        if (!PERAN.has(scope.role)) return NextResponse.json({ ok: false, error: "Laporan kesiapan hanya untuk Admin JKS, SPV, dan SM." }, { status: 403 });
        return NextResponse.json({ ok: true, ...await kesiapanIdentitas(tanggal, scope.allowedSalesCodes) });
    } catch (e) {
        console.error("[kesiapan] gagal", e instanceof Error ? e.message : e);
        return NextResponse.json({ ok: false, error: "Laporan kesiapan gagal dimuat." }, { status: 500 });
    }
}
