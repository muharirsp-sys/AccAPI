/*
 * Tujuan: Unduh berkas bulanan Accounting (owner Q576, Q585): GET ?bulan=YYYY-MM.
 * Caller: app/(dashboard)/tutup-buku. Dependensi: lib/buku/{masuk,berkas}. Main Functions: GET. Side Effects: DB read.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { BULAN, BULAN_AWAL } from "@/lib/buku/aturan";
import { berkasBulan } from "@/lib/buku/berkas";
import { masukBuku } from "@/lib/buku/masuk";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
    try {
        const { response } = masukBuku(await resolveRequestPermissions(req));
        if (response) return response;
        const bulan = new URL(req.url).searchParams.get("bulan") ?? "", hariIni = witaToday();
        if (!BULAN.test(bulan) || bulan < BULAN_AWAL || bulan > hariIni.slice(0, 7)) return NextResponse.json({ error: "Pilih bulan yang sudah tersalin." }, { status: 400 });
        return new Response(new Uint8Array(await berkasBulan(bulan, hariIni)), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="Tutup-Buku-${bulan}.xlsx"`, "Cache-Control": "private, no-store" } });
    } catch (e) { console.error("[buku] unduh", sebabGalat(e)); return NextResponse.json({ error: "Berkasnya gagal disusun. Coba lagi." }, { status: 500 }); }
}
