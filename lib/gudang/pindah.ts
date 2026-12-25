/*
 * Tujuan: Pindah gudang dipantau sampai diterima (owner Q170): kiriman Accurate yang masih di jalan, berapa lama, dan hitungan fisik penerimanya.
 * Caller: app/api/gudang. Uji: ./gudang-pg.test.ts. Dependensi: ./aturan, ./db. Main Functions: daftarPindah, rinciPindah, terimaPindah. Side Effects: tulis gudang_pindah_terima, kontrol_audit_log. Penerimaan resminya tetap di Accurate.
 */
import { desc, eq, sql } from "drizzle-orm";
import { gudangPindah, gudangPindahTerima } from "@/db/schema";
import { db } from "@/lib/db";
import { MAKS, id as uuid, jumlah, keadaanPindah, lamaDiJalan, teks, terimaCocok, type BarisTerima, type KeadaanPindah } from "./aturan";
import { baris, isiSama, jejak, muatBarang, SUDAH_ADA, teksJumlah, tolak, type Aktor, type Tolak } from "./db";

export type BarisDaftarPindah = { id: number; nomor: string; tanggal: string; asal: string; tujuan: string; keterangan: string; barang: number; keadaan: KeadaanPindah; hari: number; penerima: string | null };
export async function daftarPindah(gudang: string, hariIni: string): Promise<BarisDaftarPindah[]> {
    const rows = await baris<Omit<BarisDaftarPindah, "keadaan" | "hari"> & { status: string; cocok: boolean | null }>(sql`SELECT p.id::float8 AS id, p.nomor, p.tanggal::text AS tanggal, p.asal, p.tujuan, p.keterangan, p.status, jsonb_array_length(p.barang) AS barang, t.cocok, t.oleh_nama AS penerima
        FROM gudang_pindah p LEFT JOIN LATERAL (SELECT cocok, oleh_nama FROM gudang_pindah_terima t WHERE t.pindah_id = p.id ORDER BY t.pada DESC LIMIT 1) t ON true
        WHERE ${gudang} IN (p.asal, p.tujuan) AND (p.status <> 'FULL_RECEIVED' OR p.tanggal > ${hariIni}::date - 60) ORDER BY (p.status <> 'FULL_RECEIVED') DESC, CASE WHEN p.status <> 'FULL_RECEIVED' THEN p.tanggal END, p.tanggal DESC, p.id DESC LIMIT 200`);
    return rows.map(({ status, cocok, ...r }) => ({ ...r, keadaan: keadaanPindah(status, cocok), hari: lamaDiJalan(r.tanggal, hariIni) }));
}
export type RinciPindah = { p: Omit<BarisDaftarPindah, "barang" | "penerima">; barang: { itemNo: string; nama: string; rasio: Record<string, number>; jumlah: number; teks: string; sampai: string | null }[]; terima: { oleh: string; pada: string; cocok: boolean; catatan: string }[] };
export async function rinciPindah(idPindah: number, hariIni: string): Promise<Tolak | RinciPindah> {
    const [p] = await db.select().from(gudangPindah).where(eq(gudangPindah.id, idPindah));
    if (!p) return tolak(404, "Kiriman ini tidak ditemukan.");
    const terima = await db.select().from(gudangPindahTerima).where(eq(gudangPindahTerima.pindahId, idPindah)).orderBy(desc(gudangPindahTerima.pada)), m = await muatBarang(p.barang.map((b) => b.itemNo)), akhir = terima[0];
    // Barang yang sama di beberapa baris dihitung penerima sekali.
    const per = new Map<string, { itemNo: string; nama: string; jumlah: number }>();
    for (const b of p.barang) per.set(b.itemNo, { itemNo: b.itemNo, nama: b.nama, jumlah: (per.get(b.itemNo)?.jumlah ?? 0) + b.jumlah });
    return {
        p: { id: p.id, nomor: p.nomor, tanggal: p.tanggal, asal: p.asal, tujuan: p.tujuan, keterangan: p.keterangan, keadaan: keadaanPindah(p.status, akhir?.cocok ?? null), hari: lamaDiJalan(p.tanggal, hariIni) },
        barang: [...per.values()].map((b) => { const t = akhir?.barang.find((x) => x.itemNo === b.itemNo); return { ...b, rasio: m.get(b.itemNo)?.rasio ?? {}, teks: teksJumlah(b.jumlah, m.get(b.itemNo))!, sampai: akhir ? teksJumlah(t?.jumlah ?? 0, m.get(b.itemNo)) : null }; }).sort((x, y) => x.nama.localeCompare(y.nama)),
        terima: terima.map((t) => ({ oleh: t.olehNama, pada: t.pada.toISOString(), cocok: t.cocok, catatan: t.catatan })),
    };
}
export async function terimaPindah(v: { id?: unknown; pindahId?: unknown; barang?: unknown; catatan?: unknown }, a: Aktor): Promise<Tolak | { cocok: boolean }> {
    const isi = { id: uuid(v.id), pindahId: Number(v.pindahId) }, catatan = teks(v.catatan), mentah = Array.isArray(v.barang) ? v.barang as { itemNo?: unknown; jumlah?: unknown }[] : [];
    if (!isi.id || !Number.isSafeInteger(isi.pindahId) || !mentah.length || mentah.length > MAKS.hitung) return tolak(400, "Isian tidak terbaca. Muat ulang layar.");
    const barang: BarisTerima[] = [];
    for (const b of mentah) { const n = jumlah(b?.jumlah), itemNo = teks(b?.itemNo, 60); if (n === null || !itemNo) return tolak(400, "Isi jumlah yang sampai untuk tiap barang. Tulis 0 bila tidak ada."); barang.push({ itemNo, jumlah: n }); }
    return db.transaction(async (tx) => {
        const [p] = await tx.select().from(gudangPindah).where(eq(gudangPindah.id, isi.pindahId)).for("update");
        if (!p) return tolak(404, "Kiriman ini tidak ditemukan.");
        const [ada] = await tx.select().from(gudangPindahTerima).where(eq(gudangPindahTerima.id, isi.id));
        if (ada) return isiSama(ada, { ...isi, barang, catatan }) ? { cocok: ada.cocok } : SUDAH_ADA;
        if (p.status === "FULL_RECEIVED") return tolak(409, "Kiriman ini sudah diterima di Accurate.");
        if (new Set(barang.map((b) => b.itemNo)).size !== new Set(p.barang.map((b) => b.itemNo)).size || !barang.every((b) => p.barang.some((x) => x.itemNo === b.itemNo))) return tolak(409, "Isi kirimannya sudah berubah. Muat ulang layar.");
        const cocok = terimaCocok(p.barang, barang);
        if (!cocok && catatan.length < 5) return tolak(400, "Jumlah yang sampai berbeda dengan yang dikirim. Tulis keterangannya.");
        await tx.insert(gudangPindahTerima).values({ ...isi, barang, cocok, catatan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await jejak(tx, "pindah", String(p.id), "terima", a, { nomor: p.nomor, cocok, catatan });
        return { cocok };
    });
}
