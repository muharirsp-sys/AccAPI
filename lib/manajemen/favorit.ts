/*
 * Tujuan: Laporan favorit tiap akun di layar Manajemen (owner Q284): nama dan pilihan layarnya, bukan angkanya, jadi yang dibuka selalu data terbaru.
 * Caller: app/api/manajemen. Uji: ./manajemen-pg.test.ts. Dependensi: app_setting. Main Functions: daftarFavorit, simpanFavorit, hapusFavorit. Side Effects: tulis app_setting('manajemen_favorit:<akun>').
 */
import { eq } from "drizzle-orm";
import { appSetting } from "@/db/schema";
import { db } from "@/lib/db";
import { teks } from "@/lib/gudang/aturan";
import { tolak, type Tolak } from "@/lib/gudang/db";
import { kunci, type Aktor, type Tx } from "./db";

export type Favorit = { nama: string; bagian: string; periode?: string; tingkat?: string; cari?: string };
const MAKS = 20, alamat = (id: string) => `manajemen_favorit:${id}`;
export async function daftarFavorit(id: string, x: Pick<Tx, "select"> = db): Promise<Favorit[]> {
    const [r] = await x.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.key, alamat(id)));
    try { const d = JSON.parse(r?.value ?? "[]"); return Array.isArray(d) ? d : []; } catch { return []; }
}
const ubah = (a: Pick<Aktor, "id">, f: (lama: Favorit[]) => Favorit[] | Tolak): Promise<object | Tolak> => db.transaction(async (tx) => {
    await kunci(tx, alamat(a.id));
    const baru = f(await daftarFavorit(a.id, tx));
    if (!Array.isArray(baru)) return baru;
    const isi = { value: JSON.stringify(baru), updatedBy: a.id, updatedAt: new Date() };
    await tx.insert(appSetting).values({ key: alamat(a.id), ...isi }).onConflictDoUpdate({ target: appSetting.key, set: isi });
    return { rows: baru };
});
/** Nama yang sama menggantikan yang lama. `periode` kosong = selalu masa terbaru. */
export async function simpanFavorit(b: Record<string, unknown>, a: Pick<Aktor, "id">): Promise<object | Tolak> {
    const x = { nama: teks(b.nama, 60), bagian: teks(b.bagian, 20), periode: teks(b.periode, 10), tingkat: teks(b.tingkat, 20), cari: teks(b.cari, 80) };
    if (!x.nama) return tolak(400, "Beri nama favoritnya.");
    if (!/^[a-z]+$/.test(x.bagian) || !/^(\d{4}-\d{2}|28)?$/.test(x.periode) || !/^[a-z]*$/.test(x.tingkat)) return tolak(400, "Pilihan layarnya tidak dikenal.");
    const isi = Object.fromEntries(Object.entries(x).filter(([, v]) => v)) as Favorit;
    return ubah(a, (lama) => { const lain = lama.filter((f) => f.nama.toLowerCase() !== x.nama.toLowerCase()); return lain.length >= MAKS ? tolak(400, `Paling banyak ${MAKS} favorit. Hapus yang tidak dipakai lagi.`) : [...lain, isi]; });
}
export const hapusFavorit = (b: Record<string, unknown>, a: Pick<Aktor, "id">) => ubah(a, (lama) => lama.filter((f) => f.nama !== b.nama));
