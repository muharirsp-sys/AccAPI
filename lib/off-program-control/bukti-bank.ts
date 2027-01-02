/*
 * Tujuan: Berkas bukti transfer dari bank yang dilampirkan Keuangan saat mencatat pembayaran OFF Program. Dulu hanya namanya yang dicatat; sekarang berkasnya
 *   disimpan PRIVAT di volume data, bernama id pembayaran, jadi tidak butuh kolom baru. Gambar dikecilkan dan metadatanya dibuang; PDF disimpan apa adanya.
 * Caller: app/api/off-program-control/batches/[id]/finance-payment (simpan), batches/[id] (tautan), payments/[paymentId]/proof?berkas=bank (buka).
 * Dependensi: lib/kasir/bukti (jenisBukti, normalkanBukti: aturan berkas bukti uang yang sama), node:fs/promises.
 * Main Functions: siapkanBuktiBank, simpanBuktiBank, hapusBuktiBank, bacaBuktiBank, denganBuktiBank.
 * Side Effects: tulis, baca, dan hapus berkas di data/private/opc-bukti-bank. Disimpan selamanya (bukti uang); tidak disentuh jadwal bersih-bersih.
 */
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { BuktiRusak, jenisBukti, normalkanBukti, type JenisBukti } from "../kasir/bukti.ts";

/** Lokasi berkas (uji menggantinya dengan folder sementara). */
export const tempatBuktiBank = { dir: path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "private", "opc-bukti-bank") };

/** Jenis yang bisa tersimpan: gambar selalu menjadi jpg. */
const JENIS = ["pdf", "jpg"] as const satisfies readonly JenisBukti[];
const lokasi = (paymentId: string, jenis: JenisBukti) => {
    if (!/^[\w-]{1,64}$/.test(paymentId)) throw new Error("Id pembayaran tidak sah.");
    return path.join(/*turbopackIgnore: true*/ tempatBuktiBank.dir, `${paymentId}.${jenis}`);
};
const tidakAda = (e: unknown) => (e as NodeJS.ErrnoException | null)?.code === "ENOENT";

export type BuktiBank = { isi: Uint8Array; jenis: JenisBukti };

/** Periksa isi berkasnya, bukan nama atau jenis dari browser. null = bukan PDF, PNG, atau JPG yang bisa dibaca. */
export async function siapkanBuktiBank(berkas: Blob): Promise<BuktiBank | null> {
    const isi = new Uint8Array(await berkas.arrayBuffer()), jenis = jenisBukti(isi);
    if (!jenis) return null;
    return normalkanBukti(isi, jenis).catch((e) => { if (e instanceof BuktiRusak) return null; throw e; });
}

/** Tidak pernah menimpa berkas yang sudah ada. */
export async function simpanBuktiBank(paymentId: string, b: BuktiBank) {
    const tujuan = lokasi(paymentId, b.jenis);
    await mkdir(/*turbopackIgnore: true*/ tempatBuktiBank.dir, { recursive: true });
    await writeFile(/*turbopackIgnore: true*/ tujuan, b.isi, { flag: "wx" });
}

/** Hanya untuk pembayaran yang pasti batal tersimpan. */
export async function hapusBuktiBank(paymentId: string) {
    for (const j of JENIS) await unlink(/*turbopackIgnore: true*/ lokasi(paymentId, j)).catch((e) => { if (!tidakAda(e)) console.error("[OPC BUKTI BANK] gagal menghapus berkas", paymentId, e); });
}

export async function bacaBuktiBank(paymentId: string): Promise<BuktiBank | null> {
    for (const jenis of JENIS) {
        const isi = await readFile(/*turbopackIgnore: true*/ lokasi(paymentId, jenis)).catch((e) => { if (tidakAda(e)) return null; throw e; });
        if (isi) return { isi: new Uint8Array(isi), jenis };
    }
    return null;
}

/** Tambahkan tautan bukti bank untuk pembayaran yang berkasnya ada. ponytail: dua pemeriksaan berkas per pembayaran; dipakai di detail satu pengajuan, bukan di daftar. */
export function denganBuktiBank<T extends { id: string }>(pembayaran: readonly T[]): Promise<(T & { bankProofUrl: string | null })[]> {
    return Promise.all(pembayaran.map(async (p) => {
        const ada = (await Promise.all(JENIS.map((j) => access(/*turbopackIgnore: true*/ lokasi(p.id, j)).then(() => true, () => false)))).some(Boolean);
        return { ...p, bankProofUrl: ada ? `/api/off-program-control/payments/${p.id}/proof?berkas=bank` : null };
    }));
}
