/*
 * Tujuan: Kolom "Overdue NPL" Antrean Faktur (owner 30 Nov 2026) — nota belum lunas pelanggan Kino yang sudah mencapai batas hari,
 *   dipilah NPL murni / campur (sebut barang di luar kategori NPL) / biasa, supaya petugas tidak membuka Accurate tiap SO ditolak.
 * Caller: app/(dashboard)/antrean-faktur/AntreanFaktur.tsx (otomatis untuk baris Ditolak batas piutang pelanggan -KN).
 * Dependensi: lib/gt-hitlist-npl (pembaca Accurate yang SAMA dengan jalur kirim + overdueNpl), lib/invoice-outbox-actions (sesiCariSah),
 *   lib/accurate-session, rbac.
 * Main Functions: GET ?customerNo=C-XXX-KN → { outletHitlist, batasHari, ringkas, nota[] }.
 * Side Effects: BACA SAJA ke Accurate dengan sesi Accurate PEMBACA (customer, sales-invoice, sales-order list/detail). Tidak menulis apa pun.
 */
import { NextRequest, NextResponse } from "next/server";
import { getAccurateSession } from "@/lib/accurate-session";
import { MAKS_NOTA_BELUM_LUNAS, hariIniWita, overdueNpl, pelangganAccurate, pelangganHitlist } from "@/lib/gt-hitlist-npl";
import { sesiCariSah } from "@/lib/invoice-outbox-actions";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";

export const runtime = "nodejs";

const gagal = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

export async function GET(request: NextRequest) {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return gate.response;
    if (!gate.perms?.has("order.view")) return gagal("Akses antrean faktur tidak diizinkan", 403);
    const no = (request.nextUrl.searchParams.get("customerNo") ?? "").trim().toUpperCase();
    if (!/^C-[A-Z0-9]+-KN$/.test(no)) return gagal("customerNo harus pelanggan Kino (C-XXX-KN)", 400);

    const userId = String(gate.session?.user?.id ?? "");
    const sesi = userId ? await getAccurateSession(userId).catch(() => null) : null;
    const { session, catatan } = sesiCariSah(sesi, String(process.env.ACCURATE_INVOICE_DB_ID || "").trim());
    if (!session) return gagal(catatan, 409);

    const akses = pelangganAccurate(session);
    try {
        const p = await akses.baca(no);
        if (!p) return gagal("pelanggan tidak ditemukan tepat satu di Accurate", 404);
        const beban = await akses.beban(p.id);
        if (!beban) return gagal(`nota belum lunas lebih dari ${MAKS_NOTA_BELUM_LUNAS}; periksa di Accurate`, 422);
        return NextResponse.json({
            ok: true, customerNo: no, outletHitlist: pelangganHitlist(no), batasHari: p.umurAktif ? p.umur : null,
            ...overdueNpl(p, beban.nota, hariIniWita()),
        });
    } catch (e) {
        return gagal(`Accurate tidak terbaca: ${e instanceof Error ? e.message : String(e)}`, 502);
    }
}
