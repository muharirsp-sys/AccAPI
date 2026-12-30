/*
 * Tujuan: Robot DMS principal — satu perintah untuk membaca antrean (dan, bila diminta, memproses) di Cussons dan Bizom.
 * Caller: petugas di PC robot, atau penjadwal Windows.
 * Dependensi: robot/peramban, adaptor per situs.
 * Main Functions: main.
 * Side Effects: lihat adaptor. Tanpa `--nyata` tidak ada yang diubah di sistem principal.
 *
 * Pakai:
 *   npx tsx robot/robot.ts cussons                      mode kering: daftar order Open
 *   npx tsx robot/robot.ts bizom                        mode kering: order Accepted + cukup/tidaknya stok
 *   npx tsx robot/robot.ts cussons --nyata --order SOSP1M-GN022672
 *   npx tsx robot/robot.ts bizom --nyata --maks 1
 *
 * Mode nyata sengaja pelit: tanpa `--maks` hanya SATU order. Robot tidak pernah login — bila sesi habis ia menunggu
 * petugas login di jendela Chrome robot (ROBOT_TUNGGU_LOGIN_MENIT, bawaan 10), lalu berhenti dengan kode keluar 2.
 */
import { GalatLogin, catat, sambung } from "./peramban";
import * as bizom from "./bizom";
import * as cussons from "./cussons";

const ADAPTOR = { cussons, bizom } as const;

async function main() {
    const [situs, ...argumen] = process.argv.slice(2);
    const sesudah = (bendera: string) => {
        const at = argumen.indexOf(bendera);
        return at >= 0 ? argumen[at + 1] ?? "" : "";
    };
    if (!(situs in ADAPTOR)) {
        console.error(`Pakai: robot <${Object.keys(ADAPTOR).join("|")}> [--nyata] [--maks N] [--order A,B]`);
        process.exit(64);
    }
    const nyata = argumen.includes("--nyata");
    const maks = Number(sesudah("--maks") || (nyata ? 1 : 500));
    if (!Number.isInteger(maks) || maks < 1) throw new Error("--maks harus bilangan bulat ≥ 1");
    const order = sesudah("--order").split(",").map((nomor) => nomor.trim()).filter(Boolean);

    catat(situs, "mulai", { mode: nyata ? "nyata" : "kering", maks, order });
    const { browser, context } = await sambung();
    try {
        const hasil = await ADAPTOR[situs as keyof typeof ADAPTOR].jalankan(context, { nyata, maks, order });
        console.log(JSON.stringify(hasil, null, 2));
        catat(situs, "selesai", { hasil: hasil.hasil });
    } finally {
        // Melepas sambungan saja; Chrome robot dan sesi loginnya tetap hidup untuk putaran berikutnya.
        await browser.close().catch(() => undefined);
    }
}

main().catch((galat: unknown) => {
    console.error((galat as Error).message);
    process.exit(galat instanceof GalatLogin ? 2 : 1);
});
