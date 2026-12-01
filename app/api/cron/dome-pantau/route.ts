/*
 * Tujuan: Putaran terjadwal Robot Heinz — (1) membuka delapan layar antrean Dome dan menyimpan potretnya (mode baca), lalu
 *   (2) robot faktur: Ekspor invoice baru -> Antrean Faktur -> kirim ke Accurate bila diaktifkan (lib/heinz-robot).
 * Caller: cron VPS (/etc/cron.d/accapi → accapi-cron.sh) dengan Bearer CRON_SECRET; tiap 10 menit 07–21 WITA.
 * Dependensi: lib/api-security (gate), lib/dome651 (pantauDome), lib/heinz-robot (putaranFakturHeinz).
 * Main Functions: GET. Env DOME_ROBOT=mati = saklar darurat (keduanya berhenti).
 * Side Effects: GET ke Dome + Ekspor invoice (menandai invoice di Dome); menulis data/dome-robot/ dan data/heinz/; antrean faktur;
 *   faktur Accurate HANYA bila kirim otomatis diaktifkan di layar Robot Heinz.
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { pantauDome } from "@/lib/dome651";
import { putaranFakturHeinz } from "@/lib/heinz-robot";

export const runtime = "nodejs";
export const maxDuration = 600;

const pesan = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function GET(request: Request) {
    const gate = requireCronSecret(request);
    if (gate.response) return gate.response;
    if (String(process.env.DOME_ROBOT || "").trim().toLowerCase() === "mati") {
        return NextResponse.json({ ok: true, mati: true, pesan: "DOME_ROBOT=mati: robot Heinz dimatikan" });
    }
    // Dua pekerjaan berurutan (Dome = satu sesi per user), masing-masing tidak menghentikan yang lain.
    const pantau = await pantauDome().catch((error) => ({ galat: pesan(error) }));
    const faktur = await putaranFakturHeinz().catch((error) => ({ galat: [pesan(error)], berhenti: undefined }));
    const galatPantau = "galat" in pantau ? pantau.galat : pantau.langkah.filter((satu) => satu.galat).map((satu) => `${satu.kode}: ${satu.galat}`).join("; ");
    if ("langkah" in pantau) console.log(`[DOME PANTAU] ${pantau.langkah.map((satu) => `${satu.kode}=${satu.menunggu ?? "galat"}`).join(" ")}`);
    if ("waktu" in faktur) {
        console.log(`[HEINZ FAKTUR] ekspor=${faktur.diekspor} antre=${faktur.diantrekan} kirim=${faktur.terkirim} tidakpasti=${faktur.tidakPasti} `
            + `tolak=${faktur.ditolak} tahan=${faktur.ditahan.length}${faktur.berhenti ? ` berhenti=${faktur.berhenti}` : ""}`);
    }
    const ok = !galatPantau && !faktur.galat.length;
    return NextResponse.json({ ok, pantau, faktur }, { status: ok ? 200 : 502 });
}
