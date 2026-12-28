/*
 * Tujuan: Penjaga harian laporan Unitama (lapdis) — robot di laptop owner wajib sudah melaporkan hasil final untuk kemarin; bila
 *   laptop mati / robot gagal / tidak melapor, admin diemail ("apa pun hasilnya tetap dilaporkan", owner 3 Des 2026).
 * Caller: cron VPS /etc/cron.d/accapi 12.30 WITA → accapi-cron.sh dengan Bearer CRON_SECRET.
 * Dependensi: lib/unitama/jalankan (pantauRobotUnitama). Side Effects: baca/tambah data/unitama/log.jsonl; email admin bila belum tuntas.
 */
import { NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/api-security";
import { pantauRobotUnitama } from "@/lib/unitama/jalankan";
import { rute } from "@/lib/otomatis/catat";

export const GET = rute("unitama", async (req) => {
    const gate = requireCronSecret(req);
    if (gate.response) return gate.response;
    try {
        return NextResponse.json(await pantauRobotUnitama());
    } catch (e) {
        return NextResponse.json({ ok: false, galat: [(e as Error).message] }, { status: 500 });
    }
});
