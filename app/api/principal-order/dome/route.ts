/*
 * Tujuan: Lihat sales order Heinz yang ada di DOME untuk satu rentang tanggal — HANYA membaca.
 * Caller: petugas order (izin order.view); belum ada layar, dibuka langsung sebagai JSON.
 * Dependensi: lib/dome651 (tarikLaporan, ringkasSo), rbac.
 * Main Functions: GET ?dari=YYYY-MM-DD&sampai=YYYY-MM-DD (kosong = hari ini WITA).
 * Side Effects: GET ke Dome saja. Tidak menyimpan batch, tidak menulis ke Dome maupun Accurate.
 *
 * Sengaja BELUM menjadi batch Order Principal: aturan satuan, harga, diskon, dan status SO mana yang ditarik
 * untuk Heinz belum diputuskan owner. Menjadikannya faktur dari angka mentah Dome = menebak.
 */
import { NextRequest, NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { GalatDome, LAPORAN_SO, ringkasSo, tarikLaporan } from "@/lib/dome651";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAKS_HARI = 7;
const hariIni = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export async function GET(request: NextRequest) {
    const gate = await resolveRequestPermissions(request);
    if (gate.response) return gate.response;
    if (!gate.perms?.has("order.view")) {
        return NextResponse.json({ ok: false, error: "Akses order principal tidak diizinkan" }, { status: 403 });
    }
    const dari = (request.nextUrl.searchParams.get("dari") ?? "").trim() || hariIni();
    const sampai = (request.nextUrl.searchParams.get("sampai") ?? "").trim() || dari;
    const selisih = (Date.parse(sampai) - Date.parse(dari)) / 86400_000;
    if (!(selisih >= 0 && selisih < MAKS_HARI)) {
        return NextResponse.json({ ok: false, error: `Rentang tanggal tidak valid; paling lama ${MAKS_HARI} hari (YYYY-MM-DD)` }, { status: 400 });
    }
    try {
        const so = ringkasSo(await tarikLaporan({ ...LAPORAN_SO, dari, sampai }));
        const status: Record<string, number> = {};
        for (const satu of so) status[satu.status] = (status[satu.status] ?? 0) + 1;
        return NextResponse.json({
            ok: true, dari, sampai, jumlahSo: so.length,
            jumlahBaris: so.reduce((jumlah, satu) => jumlah + satu.baris.length, 0), status, so,
        });
    } catch (error) {
        if (error instanceof GalatDome) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
        throw error;
    }
}
