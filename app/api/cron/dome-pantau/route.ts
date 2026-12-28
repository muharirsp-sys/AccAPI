/*
 * Tujuan: Putaran terjadwal Robot Heinz — (1) proses Dome kredit -> despatch bila diaktifkan (lib/dome651-proses), (2) robot faktur:
 *   Ekspor invoice baru -> Antrean Faktur -> kirim ke Accurate bila diaktifkan (lib/heinz-robot), lalu (3) membuka delapan layar
 *   antrean Dome dan menyimpan potretnya (sisa yang menunggu sesudah robot bekerja).
 * Caller: cron VPS (/etc/cron.d/accapi → accapi-cron.sh) dengan Bearer CRON_SECRET; tiap 10 menit 07–21 WITA.
 * Dependensi: lib/api-security (gate), lib/dome651 (pantauDome), lib/dome651-proses (putaranProsesDome), lib/heinz-robot (putaranFakturHeinz).
 * Main Functions: GET. Env DOME_ROBOT=mati = saklar darurat (ketiganya berhenti).
 * Side Effects: TULIS di Dome bila proses diaktifkan di layar Robot Heinz; Ekspor invoice (menandai invoice di Dome); menulis
 *   data/dome-robot/ dan data/heinz/; antrean faktur; faktur Accurate HANYA bila kirim otomatis diaktifkan.
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { pantauDome } from "@/lib/dome651";
import { bacaProses, putaranProsesDome } from "@/lib/dome651-proses";
import { putaranFakturHeinz } from "@/lib/heinz-robot";
import { rute } from "@/lib/otomatis/catat";

export const runtime = "nodejs";
export const maxDuration = 600;

const pesan = (error: unknown) => error instanceof Error ? error.message : String(error);

export const GET = rute("dome", async (request) => {
    const gate = requireCronSecret(request);
    if (gate.response) return gate.response;
    if (String(process.env.DOME_ROBOT || "").trim().toLowerCase() === "mati") {
        return NextResponse.json({ ok: true, mati: true, pesan: "DOME_ROBOT=mati: robot Heinz dimatikan" });
    }
    // Tiga pekerjaan berurutan (Dome = satu sesi per user; lib/dome651 menggilirkannya), masing-masing tidak menghentikan yang lain.
    const proses = await putaranProsesDome().catch((error) => ({ berhenti: pesan(error) }));
    const faktur = await putaranFakturHeinz().catch((error) => ({ galat: [pesan(error)], berhenti: undefined }));
    const pantau = await pantauDome().catch((error) => ({ galat: pesan(error) }));
    if (proses && "langkah" in proses) {
        console.log(`[DOME PROSES] ${proses.semua ? `penuh${proses.slot ? ` ${proses.slot}` : ""}` : "gudang"} `
            + `${proses.langkah.map((satu) => `${satu.kode}=${satu.galat ? "galat" : satu.dokumen.length}`).join(" ")}${proses.berhenti ? ` berhenti=${proses.berhenti}` : ""}`);
    }
    const galatPantau = "galat" in pantau ? pantau.galat : pantau.langkah.filter((satu) => satu.galat).map((satu) => `${satu.kode}: ${satu.galat}`).join("; ");
    if ("langkah" in pantau) console.log(`[DOME PANTAU] ${pantau.langkah.map((satu) => `${satu.kode}=${satu.menunggu ?? "galat"}`).join(" ")}`);
    if ("waktu" in faktur) {
        console.log(`[HEINZ FAKTUR] ekspor=${faktur.diekspor} antre=${faktur.diantrekan} kirim=${faktur.terkirim} tidakpasti=${faktur.tidakPasti} `
            + `tolak=${faktur.ditolak} tahan=${faktur.ditahan.length}${faktur.berhenti ? ` berhenti=${faktur.berhenti}` : ""}`);
    }
    // Robot macet diam (tidak menyentuh Dome) tetapi TIAP putaran tetap dilaporkan gagal, supaya log cron tidak tampak sehat.
    const macet = (await bacaProses().catch(() => null))?.atur.macet;
    if (macet) console.log(`[DOME PROSES] MACET sejak ${macet.waktu}: ${macet.pesan} (menunggu Lanjutkan di layar Robot Heinz)`);
    const ok = !galatPantau && !faktur.galat.length && !proses?.berhenti && !macet;
    return NextResponse.json({ ok, proses, macet, faktur, pantau }, { status: ok ? 200 : 502 });
});
