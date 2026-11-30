/*
 * Tujuan: Putaran terjadwal Robot Heinz MODE BACA — membuka delapan layar antrean Dome dan menyimpan potretnya.
 * Caller: cron VPS (/etc/cron.d/accapi → accapi-cron.sh) dengan Bearer CRON_SECRET; usul tiap 10 menit 07–21 WITA.
 * Dependensi: lib/api-security (gate), lib/dome651 (pantauDome).
 * Main Functions: GET. Env DOME_ROBOT=mati = saklar darurat.
 * Side Effects: GET ke Dome saja; menulis data/dome-robot/. Tidak menekan apa pun di Dome, tidak menulis ke Accurate.
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { GalatDome, pantauDome } from "@/lib/dome651";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
    const gate = requireCronSecret(request);
    if (gate.response) return gate.response;
    if (String(process.env.DOME_ROBOT || "").trim().toLowerCase() === "mati") {
        return NextResponse.json({ ok: true, mati: true, pesan: "DOME_ROBOT=mati: robot Heinz dimatikan" });
    }
    try {
        const hasil = await pantauDome();
        const galat = hasil.langkah.filter((satu) => satu.galat);
        console.log(`[DOME PANTAU] ${hasil.langkah.map((satu) => `${satu.kode}=${satu.menunggu ?? "galat"}`).join(" ")}`);
        return NextResponse.json({ ok: galat.length === 0, ...hasil }, { status: galat.length === 0 ? 200 : 502 });
    } catch (error) {
        if (error instanceof GalatDome) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
        throw error;
    }
}
