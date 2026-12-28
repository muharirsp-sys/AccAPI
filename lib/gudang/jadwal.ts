/*
 * Tujuan: Jadwal gudang: tiap 10 menit sisa per tanggal mengikuti stok dan barang datang dicarikan LPB-nya; tiap 3 jam LPB, pindah gudang, serta penyesuaian dan retur pembelian yang ditunggu dibaca ulang; semalam sekali stok gudang lain.
 * Caller: instrumentation.ts. Uji: ./gudang-pg.test.ts (putaranGudang). Dependensi: ./cermin, ./hitung, ./persediaan, lib/accurate-session. Main Functions: putaranGudang, mulaiJadwalGudang.
 *   PO pembelian yang belum selesai ikut dibaca (lib/pembelian/cermin).
 * Side Effects: lihat ./cermin; sync_state('gudang_dokumen', 'gudang_lpb_harga', 'gudang_stok'; per gudang 'gudang_stok:<nama>' ditulis ./cermin).
 */
import { sql } from "drizzle-orm";
import { hariIniWita } from "@/lib/accurate-baca";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { cocokkanPo } from "@/lib/pembelian/cermin";
import { HARI } from "./aturan";
import { bacaStokGudang, cocokkanLpb, cocokkanPindah, ikutiLpb, ikutiPindah, ikutiSementara, ikutiStok, tandai } from "./cermin";
import { cocokkanDokumen } from "./hitung";
import { siapkanLaku } from "./persediaan";

const JEDA_MS = 10 * 60_000, JEDA_COCOK_MS = 3 * 3_600_000;
const terakhir = async (modul: string) => { const { rows: [s] } = await db.execute(sql`SELECT last_sync_timestamp AS t FROM sync_state WHERE module = ${modul}`); return Date.parse(String(s?.t ?? "")) || 0; };
/** Mengembalikan nama langkah yang gagal. */
export async function putaranGudang(kini = Date.now()): Promise<string[]> {
    const gagal: string[] = [];
    await ikutiSementara();
    await ikutiLpb();
    await ikutiPindah();
    await ikutiStok();
    await siapkanLaku();
    const [dokumen, stok] = await Promise.all([terakhir("gudang_dokumen"), terakhir("gudang_stok")]), jam = new Date(kini + 8 * 3_600_000).getUTCHours();
    // Stok gudang lain cukup sekali semalam (01.00-02.59, di luar jam sinkron); di antaranya webhook yang menyegarkan. Pertama kali langsung dibaca.
    const bacaStok = !stok || (kini - stok > 20 * 3_600_000 && jam >= 1 && jam < 3);
    if (kini - dokumen < JEDA_COCOK_MS && !bacaStok) return gagal;
    const a = await resolveSyncCredentials();
    if (!a.creds) { console.error(`[gudang] pencocokan dilewati: ${a.error}`); return ["masuk Accurate"]; }
    if (kini - dokumen >= JEDA_COCOK_MS) {
        // Sekali saja sesudah 0077: LPB 90 hari dibaca ulang supaya harga beli dan divisinya terisi.
        const harga = await terakhir("gudang_lpb_harga"), dari = tambahHari(hariIniWita(), -(dokumen && harga ? HARI.lpb : HARI.lpbAwal)), lpb = await cocokkanLpb(a.creds, dari), pindah = await cocokkanPindah(a.creds, dokumen ? dari : tambahHari(hariIniWita(), -365));
        console.log(`[gudang] ${lpb.dokumen} LPB (${lpb.gagal} gagal) dan ${pindah.dokumen} pindah gudang (${pindah.gagal} gagal) dicocokkan`);
        if (lpb.gagal <= lpb.dokumen / 2 && pindah.gagal <= pindah.dokumen / 2) { await tandai("gudang_dokumen", new Date(kini).toISOString()); if (!harga && lpb.gagal * 20 <= lpb.dokumen) await tandai("gudang_lpb_harga", new Date(kini).toISOString()); } else gagal.push("LPB dan pindah gudang");
        await ikutiLpb();
        await ikutiPindah();
        const dok = await cocokkanDokumen(a.creds);
        if (dok.dokumen) console.log(`[gudang] ${dok.dokumen} penyesuaian dan retur pembelian dicocokkan (${dok.gagal} gagal)`);
        const po = await cocokkanPo(a.creds).catch((e) => { gagal.push("PO pembelian"); console.error("[pembelian] PO gagal dicocokkan", sebabGalat(e)); return null; });
        if (po) console.log(`[pembelian] ${po.dokumen} PO yang belum selesai dicocokkan (${po.gagal} gagal)`);
    }
    if (bacaStok) { const h = await bacaStokGudang(a.creds); await tandai("gudang_stok", new Date(kini).toISOString()); console.log(`[gudang] stok ${h.gudang} gudang lain dibaca (${h.gagal} gagal): ${h.barang} barang berisi`); if (h.gagal) gagal.push("stok gudang lain"); }
    return gagal;
}
const g = globalThis as { __jadwalGudang?: ReturnType<typeof setInterval>; __gudangJalan?: boolean };
/** Tiap 10 menit: sisa mengikuti stok dan pasangan LPB dicari; dokumen Accurate dibaca ulang tiap 3 jam. */
export function mulaiJadwalGudang() {
    if (g.__jadwalGudang) return;
    g.__jadwalGudang = setInterval(() => {
        if (g.__gudangJalan) return;
        g.__gudangJalan = true;
        void terjadwal("gudang", () => putaranGudang()).catch((e) => console.error("[gudang] jadwal gagal", sebabGalat(e))).finally(() => { g.__gudangJalan = false; });
    }, JEDA_MS);
    g.__jadwalGudang.unref?.();
}
