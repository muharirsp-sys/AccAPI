/*
 * Tujuan: Penjaga harian laporan Enigma — robot di laptop owner wajib sudah menuntaskan laporan kemarin; bila laptop mati / robot
 *   gagal / tidak melapor, admin diemail (pola unitama-pantau).
 * Caller: cron VPS /etc/cron.d/accapi 12.30 WITA → accapi-cron.sh dengan Bearer CRON_SECRET.
 * Dependensi: lib/enigma/jalankan (pantauRobotEnigma). Side Effects: baca/tambah data/enigma/log.jsonl; email admin bila belum tuntas.
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { pantauRobotEnigma } from "@/lib/enigma/jalankan";

export async function GET(req: Request) {
    const gate = requireCronSecret(req);
    if (gate.response) return gate.response;
    try {
        return NextResponse.json(await pantauRobotEnigma());
    } catch (e) {
        return NextResponse.json({ ok: false, galat: [(e as Error).message] }, { status: 500 });
    }
}
