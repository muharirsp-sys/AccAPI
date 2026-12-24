/*
 * Tujuan: Foto bukti pengiriman dan pengambilan retur (Q182): dikecilkan, dicap nomor dan jam, disimpan PRIVAT di volume data. Hanya dibuka lewat rute berizin.
 * Caller: app/api/pengiriman/{hasil,foto}, app/api/cron/cleanup-uploads. Dependensi: lib/form-kontrol/uploads (olahFoto), fs.
 * Main Functions: simpanFoto, hapusFoto, bacaFoto. Side Effects: tulis, baca, dan hapus berkas di data/private/pengiriman.
 * ponytail: ±100 KB per foto, disimpan HARI_FOTO hari di disk server; tidak ikut cadangan malam. Penyimpanan luar (S3) bila disknya mepet.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fotoTerbaca, labelWaktu, olahFoto } from "@/lib/form-kontrol/uploads";
import { waktuFoto } from "@/lib/form-kontrol/luring";

export const DIR_FOTO_KIRIM = path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "private", "pengiriman");
export const HARI_FOTO = 120, MAKS_FOTO = 6 * 1024 * 1024;
export const namaFotoSah = (n: unknown): n is string => typeof n === "string" && /^[0-9a-f-]{36}\.jpg$/.test(n);

/** null = berkasnya bukan foto yang bisa dibaca. Gangguan server tetap dilempar supaya ponsel mencoba lagi. */
export async function simpanFoto(isi: Buffer, judul: string, oleh: string, pada: string | null, titik: { lat: number | null; lng: number | null }): Promise<string | null> {
    const jam = waktuFoto(pada, new Date()) ?? new Date();
    const cap: [string, string] = [`${judul} | ${oleh}`.slice(0, 90), `${labelWaktu("Asia/Makassar", jam)} WITA | ${titik.lat !== null && titik.lng !== null ? `${titik.lat.toFixed(6)}, ${titik.lng.toFixed(6)}` : "Lokasi tidak terbaca"}`];
    const keluar = await olahFoto(isi, cap, 1280, 60).catch(async (e) => { if (await fotoTerbaca(isi)) throw e; return null; });
    if (!keluar) return null;
    const nama = `${randomUUID()}.jpg`;
    await mkdir(DIR_FOTO_KIRIM, { recursive: true });
    await writeFile(path.join(DIR_FOTO_KIRIM, nama), keluar, { flag: "wx" });
    return nama;
}
export const hapusFoto = async (nama: string | null) => { if (namaFotoSah(nama)) await unlink(path.join(DIR_FOTO_KIRIM, nama)).catch(() => undefined); };
export const bacaFoto = async (nama: string) => (namaFotoSah(nama) ? readFile(path.join(DIR_FOTO_KIRIM, nama)).catch((e: { code?: string }) => { if (e.code === "ENOENT") return null; throw e; }) : null);
