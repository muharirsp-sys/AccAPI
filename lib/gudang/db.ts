/*
 * Tujuan: Isi gudang yang dicatat petugas (owner Q148-Q161, Q195): rak, letak dan tanggal kedaluwarsa barang, barang bermasalah, barcode, aturan per divisi, dan pencarian barang.
 * Caller: app/api/gudang/**, ./datang, ./hitung, ./pindah, ./persediaan. Uji: ./gudang-pg.test.ts. Dependensi: ./aturan, ./cermin, lib/order-cabang, lib/pemulihan/jejak, lib/pengiriman/foto.
 * Main Functions: akunGudang, daftarGudang, cariBarang, simpanRak, isiGudang, simpanLetak, pindahRak, laporMasalah, putusMasalah, selesaiMasalah, daftarMasalah, usulBarcode, putusBarcode, simpanAturan.
 *   jalankan = transaksi yang ikut batal bila ditolak, dipakai juga paket lain.
 *   Akun yang tidak melihat stok tidak bisa menebaknya dari penolakan: sesudah tiga kali ditolak untuk satu barang, Kepala Gudang yang mencatat (bolehCoba).
 * Side Effects: tulis gudang_rak, gudang_isi, gudang_masalah, gudang_barcode, gudang_aturan, kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, asc, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { gudangAturan, gudangBarcode, gudangDatang, gudangIsi, gudangMasalah, gudangRak, item } from "@/db/schema";
import { ambil, type Obj } from "@/lib/accurate-baca";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { db } from "@/lib/db";
import { selisihHari } from "@/lib/form-kontrol/saran-stok";
import { GUDANG_STOK, jumlahGetStock, polaLike, rasioSatuan, teksStok } from "@/lib/order-cabang";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { hapusFoto } from "@/lib/pengiriman/foto";
import { rapiBarcode } from "@/lib/pusat-barang/aturan";
import { DOKUMEN_TUJUAN, GUDANG_RUSAK, IZIN_GUDANG, IZIN_GUDANG_SEMUA, SEBAB_MASALAH, TANPA_DOKUMEN, TUJUAN_MASALAH, HARI, aturanBarang, bulat, id, jumlah, keluarDokumen, tanggal, teks, uraiAturan, urutKeluar, type Aturan, type SebabMasalah, type TujuanMasalah } from "./aturan";
import { belumStokSql, ikutiStok, iso, koreksiSql, kunciBarang, lpbLepasSql, rapikanDatang, stokSql, tanpaLpbSql, terpakaiSql, type Tx } from "./cermin";

/** `angka` = boleh melihat jumlah stok; petugas yang hanya mencatat tidak, supaya hitungannya tidak menyesuaikan stok komputer (Q167, Q171). */
export type Aktor = { id: string; nama: string; angka: boolean; catat: boolean; atur: boolean; setuju: boolean };
export type Tolak = { galat: { status: number; error: string } };
export const tolak = (status: number, error: string): Tolak => ({ galat: { status, error } });
class Batal extends Error { constructor(readonly jawab: Tolak) { super(jawab.galat.error); } }
/** Transaksi yang penolakannya membatalkan semua yang sudah ditulis sebelumnya. Dengan db.transaction biasa, `return tolak(...)` di tengah jalan tetap menyimpan bagian yang sudah ditulis. */
export const jalankan = <T extends object>(f: (tx: Tx) => Promise<T | Tolak>): Promise<T | Tolak> => db.transaction(async (tx) => { const r = await f(tx); if ("galat" in r) throw new Batal(r as Tolak); return r as T; }).catch((e: unknown) => { if (e instanceof Batal) return e.jawab; throw e; });
/** Kiriman ulang (sinyal putus sesudah tersimpan) dijawab berhasil hanya bila isinya memang sama; yang sudah diubah tidak boleh hilang diam-diam. */
export const isiSama = (ada: object, isi: object) => Object.entries(isi).every(([k, x]) => isDeepStrictEqual((ada as Obj)[k], x));
export const SUDAH_ADA = tolak(409, "Isian ini sudah tersimpan sebelum Anda mengubahnya. Muat ulang layar, lalu periksa yang tersimpan.");
export const baris = async <T>(q: SQL, x: Pick<Tx, "execute"> = db) => (await x.execute(q)).rows as T[];
type Sesi = { user: { id: string; name?: string | null } };
export function akunGudang(session: Sesi, izin: ReadonlySet<string>): Aktor | null {
    if (!IZIN_GUDANG_SEMUA.some((k) => izin.has(k))) return null;
    const [lihat, catat, atur, setuju] = [IZIN_GUDANG.lihat, IZIN_GUDANG.catat, IZIN_GUDANG.atur, IZIN_GUDANG.setuju].map((k) => izin.has(k));
    return { id: session.user.id, nama: session.user.name ?? session.user.id, angka: lihat || atur || setuju, catat, atur, setuju };
}
const jejak = (tx: Tx, entity: string, idEntity: string, aksi: string, a: { id: string; nama: string }, isi: unknown) => tulisJejak(tx, `gudang_${entity}`, idEntity, aksi, a, isi);
export { jejak };

// ---------------------------------------------------------------- gudang dan barang
/** ponytail: nama gudang diambil dari yang pernah dipakai; gudang yang selalu kosong tidak muncul karena tidak ada yang dikerjakan di sana. */
export const daftarGudang = async () => (await baris<{ n: string }>(sql`SELECT n FROM (SELECT ${GUDANG_STOK}::text AS n UNION SELECT gudang FROM gudang_stok WHERE jumlah <> 0 UNION SELECT gudang FROM gudang_rak UNION SELECT gudang FROM gudang_isi WHERE NOT tutup
    UNION SELECT asal FROM gudang_pindah WHERE status = 'SENDING' UNION SELECT tujuan FROM gudang_pindah WHERE status = 'SENDING') x ORDER BY (n = ${GUDANG_STOK}) DESC, n`)).map((x) => x.n);

const SATUAN = { unit1Name: item.unit1Name, unit2Name: item.unit2Name, unit3Name: item.unit3Name, unit4Name: item.unit4Name, unit5Name: item.unit5Name, ratio2: item.ratio2, ratio3: item.ratio3, ratio4: item.ratio4, ratio5: item.ratio5 };
export type Barang = { no: string; nama: string; divisi: string; kategori: string; rasio: Record<string, number>; aktif: boolean };
export async function muatBarang(kode: readonly string[], x: Pick<Tx, "select"> = db): Promise<Map<string, Barang>> {
    if (!kode.length) return new Map();
    const rows = await x.select({ no: item.no, nama: item.name, divisi: sql<string>`coalesce((SELECT upper(btrim(b.name)) FROM branch b WHERE b.id = ${item.branchId}), '')`, kategori: sql<string>`coalesce((SELECT upper(btrim(k.kategori)) FROM barang_katalog k WHERE k.item_no = ${item.no}), '')`, suspended: item.suspended, ...SATUAN })
        .from(item).where(inArray(item.no, [...new Set(kode)]));
    return new Map(rows.map((r) => [r.no, { no: r.no, nama: r.nama, divisi: r.divisi, kategori: r.kategori, rasio: rasioSatuan(r), aktif: !r.suspended }]));
}
/** Jumlah bersatuan ("2 KRT 3 PCS"); null = belum diketahui. */
export const teksJumlah = (n: number | null, b: Pick<Barang, "rasio"> | undefined) => (n === null ? null : (n < 0 ? "minus " : "") + teksStok(Math.abs(n), b?.rasio ?? {}));

export const daftarAturan = () => db.select({ divisi: gudangAturan.divisi, kategori: gudangAturan.kategori, wajibTanggal: gudangAturan.wajibTanggal, wajibBatch: gudangAturan.wajibBatch, ingatHari: gudangAturan.ingatHari, tumpukHari: gudangAturan.tumpukHari }).from(gudangAturan)
    .orderBy(asc(gudangAturan.divisi), asc(gudangAturan.kategori)) as Promise<Aturan[]>;
/** Kategori yang sudah terisi di katalog Pusat Barang. */
export const daftarKategori = async () => (await baris<{ k: string }>(sql`SELECT DISTINCT upper(btrim(kategori)) AS k FROM barang_katalog WHERE btrim(kategori) <> '' ORDER BY 1`)).map((x) => x.k);
export async function simpanAturan(v: unknown, a: Aktor): Promise<Tolak | { aturan: Aturan }> {
    const u = uraiAturan(v);
    if ("error" in u) return tolak(400, u.error);
    return db.transaction(async (tx) => {
        const kunci = and(eq(gudangAturan.divisi, u.isi.divisi), eq(gudangAturan.kategori, u.isi.kategori)), [lama] = await tx.select().from(gudangAturan).where(kunci).for("update");
        const isi = { ...u.isi, diubahNama: a.nama, diubahPada: new Date() };
        await tx.insert(gudangAturan).values(isi).onConflictDoUpdate({ target: [gudangAturan.divisi, gudangAturan.kategori], set: isi });
        await jejak(tx, "aturan", `${u.isi.divisi}/${u.isi.kategori}`, "simpan", a, { sebelum: lama ?? null, sesudah: u.isi });
        return { aturan: u.isi };
    });
}

export type Temuan = Barang & { wajibTanggal: boolean; wajibBatch: boolean; /** Satuan yang tertulis di barcode yang dipindai. */ satuan: string | null };
/** Barcode dulu (persis), lalu kode, lalu nama. `barcode` true = kata carinya barcode yang dikenal; lebih dari satu barang = barcode ganda yang harus dibereskan pembuat master (Q154). */
export async function cariBarang(cari: string): Promise<{ rows: Temuan[]; barcode: boolean }> {
    const q = teks(cari, 80), kode = /^\d{8,14}$/.test(q) ? rapiBarcode(q) : "";
    if (q.length < 3) return { rows: [], barcode: false };
    const [aturan, dari] = await Promise.all([daftarAturan(), kode ? baris<{ no: string; satuan: string | null }>(sql`SELECT item_no AS no, max(satuan) AS satuan FROM (SELECT item_no, satuan FROM gudang_barcode WHERE barcode = ${kode} AND status = 'sah'
        UNION ALL SELECT no, NULL FROM item WHERE upc_no = ${kode} UNION ALL SELECT item_no, NULL FROM barang_kemasan WHERE barcode = ${kode} AND status = 'sah') x GROUP BY 1 ORDER BY 1`) : []]);
    const pola = polaLike(q), rows = dari.length ? dari : (await baris<{ no: string }>(sql`SELECT no FROM item WHERE NOT suspended AND branch_id IS NOT NULL AND (no ILIKE ${pola} OR name ILIKE ${pola}) ORDER BY (upper(no) = ${q.toUpperCase()}) DESC, name LIMIT 30`)).map((r) => ({ ...r, satuan: null }));
    const barang = await muatBarang(rows.map((r) => r.no));
    return { barcode: dari.length > 0, rows: rows.flatMap((r) => { const b = barang.get(r.no); if (!b) return []; const w = aturanBarang(aturan, b.divisi, b.kategori); return [{ ...b, wajibTanggal: w.wajibTanggal, wajibBatch: w.wajibBatch, satuan: r.satuan }]; }) };
}
/** Stok satu barang di satu gudang langsung dari Accurate; bila tidak menjawab, dari salinan yang disegarkan webhook. null = belum pernah terbaca. */
export async function stokKini(gudang: string, itemNo: string): Promise<number | null> {
    const langsung = (async () => { const s = await resolveSyncCredentials(); return s.creds ? jumlahGetStock((await ambil(s.creds, "/item/get-stock.do", { no: itemNo, warehouseName: gudang })).d) : null; })().catch(() => null);
    const n = await Promise.race([langsung, new Promise<null>((r) => setTimeout(() => r(null), 8_000))]);
    return n ?? (await baris<{ n: number | null }>(sql`SELECT ${stokSql(gudang, sql`${itemNo}`)} AS n`))[0].n;
}
/** Yang seharusnya terhitung sebagai barang layak jual: stok Accurate ditambah koreksi ini (yang sudah datang tetapi belum di LPB, dikurangi yang bermasalah). */
export async function koreksiStok(gudang: string, itemNo: string, x: Pick<Tx, "execute"> = db): Promise<number> {
    const [k] = await baris<{ n: number }>(sql`SELECT ${koreksiSql(gudang, sql`${itemNo}`)} AS n`, x);
    return bulat(k.n);
}
/** Barang ini ada di barang datang yang belum jelas LPB-nya, sedangkan ada LPB lain yang mungkin miliknya: yang seharusnya ada di gudang belum pasti, jadi belum bisa dihitung. */
export const belumPasti = async (gudang: string, itemNo: string, x: Pick<Tx, "execute"> = db) => { const no = sql`${itemNo}`; return (await baris<{ ya: boolean }>(sql`SELECT ${belumStokSql(gudang, no)} <> ${belumStokSql(gudang, no, true)} AS ya`, x))[0].ya; };

// ---------------------------------------------------------------- rak
export type Rak = { id: string; gudang: string; zona: string; kode: string; barang: number };
export const daftarRak = (gudang: string) => baris<Rak>(sql`SELECT r.id, r.gudang, r.zona, r.kode, (SELECT count(DISTINCT g.item_no) FROM gudang_isi g WHERE g.rak_id = r.id AND NOT g.tutup)::int AS barang FROM gudang_rak r WHERE r.gudang = ${gudang} AND r.aktif ORDER BY r.zona, r.kode`);
/** Beberapa kode sekaligus untuk satu zona (Q150: zona dan rak dulu). Rak yang pernah ditutup dibuka lagi. */
export async function simpanRak(v: { gudang?: unknown; zona?: unknown; kode?: unknown }, a: Aktor): Promise<Tolak | { rak: number }> {
    const gudang = teks(v.gudang, 60), zona = teks(v.zona, 60).toUpperCase(), kode = [...new Set(teks(v.kode, 2000).toUpperCase().split(/[\s,;]+/).filter(Boolean))];
    if (!(await daftarGudang()).includes(gudang)) return tolak(400, "Gudang tidak dikenal.");
    if (!zona || !kode.length) return tolak(400, "Isi zona dan kode raknya.");
    if (kode.length > 200 || kode.some((k) => k.length > 20)) return tolak(400, "Paling banyak 200 rak sekali simpan, tiap kode paling panjang 20 huruf.");
    return db.transaction(async (tx) => {
        const pada = new Date();
        await tx.insert(gudangRak).values(kode.map((k) => ({ id: randomUUID(), gudang, zona, kode: k, diubahNama: a.nama, diubahPada: pada }))).onConflictDoUpdate({ target: [gudangRak.gudang, gudangRak.kode], set: { zona, aktif: true, diubahNama: a.nama, diubahPada: pada } });
        await jejak(tx, "rak", gudang, "simpan", a, { zona, kode });
        return { rak: kode.length };
    });
}
export async function tutupRak(rakId: string, a: Aktor): Promise<Tolak | { kode: string }> {
    return db.transaction(async (tx) => {
        const [r] = await tx.select().from(gudangRak).where(eq(gudangRak.id, rakId)).for("update");
        if (!r) return tolak(404, "Rak tidak ditemukan.");
        const [isi] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM gudang_isi WHERE rak_id = ${rakId} AND NOT tutup`, tx);
        if (isi.n) return tolak(409, "Rak ini masih berisi barang. Pindahkan dulu isinya.");
        const [m] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM gudang_masalah WHERE rak_id = ${rakId} AND status IN ('menunggu', 'tidak_layak')`, tx);
        if (m.n) return tolak(409, "Di rak ini masih ada barang bermasalah yang belum selesai.");
        await tx.update(gudangRak).set({ aktif: false, diubahNama: a.nama, diubahPada: new Date() }).where(eq(gudangRak.id, rakId));
        await jejak(tx, "rak", r.gudang, "tutup", a, { kode: r.kode });
        return { kode: r.kode };
    });
}
/** Rak yang dipakai harus aktif dan di gudang yang sama. */
export async function rakSah(tx: Pick<Tx, "select">, gudang: string, ids: readonly (string | null)[]): Promise<boolean> {
    const dicari = [...new Set(ids.filter((x): x is string => x !== null))];
    return !dicari.length || (await tx.select({ id: gudangRak.id }).from(gudangRak).where(and(inArray(gudangRak.id, dicari), eq(gudangRak.gudang, gudang), eq(gudangRak.aktif, true)))).length === dicari.length;
}

// ---------------------------------------------------------------- letak dan tanggal kedaluwarsa
export type BarisIsi = { id: number; itemNo: string; nama: string; divisi: string; rakId: string | null; rak: string | null; kedaluwarsa: string | null; batch: string; masuk: string; /** Barang datang yang LPB-nya belum ada. */ belumLpb: boolean; sumber: string; oleh: string; /** null = hanya letaknya yang dicatat, atau akun ini tidak melihat jumlah. */ sisa: string | null; n: number | null; berjumlah: boolean; rasio: Record<string, number> };
export async function isiGudang(gudang: string, saring: { cari?: string; rakId?: string; itemNo?: string }, a: Aktor): Promise<BarisIsi[]> {
    const pola = polaLike(teks(saring.cari, 80));
    const rows = await baris<Omit<BarisIsi, "nama" | "divisi"> & { nama: string | null }>(sql`SELECT g.id::float8 AS id, g.item_no AS "itemNo", i.name AS nama, g.rak_id AS "rakId", r.kode AS rak, g.kedaluwarsa::text AS kedaluwarsa, g.batch, g.masuk::text AS masuk, EXISTS (SELECT 1 FROM gudang_datang d WHERE d.id = g.datang_id AND d.status = 'tunggu') AS "belumLpb", g.sumber, g.oleh_nama AS oleh, NULL AS sisa, g.sisa::float8 AS n
        FROM gudang_isi g LEFT JOIN gudang_rak r ON r.id = g.rak_id LEFT JOIN LATERAL (SELECT name FROM item WHERE no = g.item_no LIMIT 1) i ON true
        WHERE g.gudang = ${gudang} AND NOT g.tutup ${saring.rakId ? sql`AND g.rak_id = ${saring.rakId}` : sql``} ${saring.itemNo ? sql`AND g.item_no = ${saring.itemNo}` : sql``} ${saring.cari ? sql`AND (g.item_no ILIKE ${pola} OR i.name ILIKE ${pola} OR r.kode ILIKE ${pola} OR g.batch ILIKE ${pola})` : sql``}
        ORDER BY i.name, g.kedaluwarsa NULLS FIRST, g.masuk, g.id LIMIT 500`);
    const barang = await muatBarang(rows.map((r) => r.itemNo));
    return rows.map((r) => ({ ...r, nama: r.nama ?? r.itemNo, divisi: barang.get(r.itemNo)?.divisi ?? "", sisa: a.angka ? teksJumlah(r.n, barang.get(r.itemNo)) : null, n: a.angka ? r.n : null, berjumlah: r.n !== null, rasio: barang.get(r.itemNo)?.rasio ?? {} }));
}
const MAKS_TOLAK = 3;
/** null = boleh dicoba. Penolakan "melebihi stok" memberi tahu jumlah stok, padahal petugas yang mencatat tidak boleh tahu sebelum menghitung (Q167, Q171). */
async function bolehCoba(tx: Tx, itemNo: string, a: Aktor): Promise<Tolak | null> {
    if (a.angka) return null;
    const [t] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM kontrol_audit_log WHERE entity = 'gudang_isi' AND entity_id = ${itemNo} AND action = 'ditolak' AND actor_id = ${a.id} AND created_at > (now() AT TIME ZONE 'UTC') - interval '24 hours'`, tx);
    return t.n >= MAKS_TOLAK ? tolak(409, `Jumlah barang ini sudah ${MAKS_TOLAK} kali ditolak. Minta Kepala Gudang yang mencatatnya.`) : null;
}
async function catatTolak(tx: Tx, itemNo: string, a: Aktor, isi: object, kode: number, pesan: string): Promise<Tolak> {
    await jejak(tx, "isi", itemNo, "ditolak", a, isi);
    return tolak(kode, pesan);
}
/** Letak barang, atau letak beserta jumlah dan tanggalnya. Jumlah tidak boleh melewati stok yang belum tercatat. `id` = tanda kiriman, supaya kirim ulang tidak menggandakan. */
export async function simpanLetak(v: { id?: unknown; gudang?: unknown; itemNo?: unknown; rakId?: unknown; jumlah?: unknown; kedaluwarsa?: unknown; batch?: unknown }, hariIni: string, a: Aktor): Promise<Tolak | { nama: string }> {
    const gudang = teks(v.gudang, 60), itemNo = teks(v.itemNo, 60), rakId = id(v.rakId) || null, kedaluwarsa = tanggal(v.kedaluwarsa) || null, batch = teks(v.batch, 60).toUpperCase(), n = v.jumlah === undefined || v.jumlah === null ? null : jumlah(v.jumlah), kirimId = id(v.id);
    if (!kirimId) return tolak(400, "Isian tidak terbaca. Muat ulang layar.");
    if (teks(v.kedaluwarsa) && !kedaluwarsa) return tolak(400, "Tanggal kedaluwarsa tidak terbaca.");
    if (v.jumlah !== undefined && v.jumlah !== null && !n) return tolak(400, "Isi jumlahnya, atau kosongkan bila hanya mencatat letak.");
    if (n === null && !rakId) return tolak(400, "Pilih raknya.");
    if (n === null && (kedaluwarsa || batch)) return tolak(400, "Tanggal kedaluwarsa dan batch perlu jumlahnya.");
    return db.transaction(async (tx) => {
        const b = (await muatBarang([itemNo], tx)).get(itemNo);
        if (!b) return tolak(400, "Barang tidak ditemukan.");
        if (!(await rakSah(tx, gudang, [rakId]))) return tolak(400, "Rak itu tidak ada di gudang ini.");
        await kunciBarang(tx, gudang, itemNo);
        const isi = { gudang, itemNo, rakId, kedaluwarsa, batch, jumlah: n }, [lama] = await tx.select().from(gudangIsi).where(eq(gudangIsi.kirimId, kirimId));
        if (lama) return isiSama(lama, isi) ? { nama: b.nama } : SUDAH_ADA;
        const ada = await tx.select().from(gudangIsi).where(and(eq(gudangIsi.gudang, gudang), eq(gudangIsi.itemNo, itemNo), eq(gudangIsi.tutup, false)));
        if (n === null && ada.some((x) => x.rakId === rakId)) return { nama: b.nama };
        if (n !== null) {
            const tidak = await bolehCoba(tx, itemNo, a);
            if (tidak) return tidak;
            const [s] = await baris<{ n: number | null }>(sql`SELECT ${stokSql(gudang, sql`${itemNo}`)} AS n`, tx), tercatat = ada.reduce((t, x) => t + (x.sisa ?? 0), 0);
            if (s.n === null || bulat(tercatat + n) > bulat(s.n + await koreksiStok(gudang, itemNo, tx))) return catatTolak(tx, itemNo, a, isi, 409, "Jumlah ini melebihi stok yang belum tercatat tanggalnya. Hitung stok barang ini supaya catatannya benar.");
            const letak = ada.filter((x) => x.jumlah === null && x.rakId === rakId).map((x) => x.id);
            if (letak.length) await tx.update(gudangIsi).set({ tutup: true }).where(inArray(gudangIsi.id, letak));
        }
        await tx.insert(gudangIsi).values({ ...isi, sisa: n, masuk: hariIni, sumber: "letak", olehId: a.id, olehNama: a.nama, pada: new Date(), kirimId });
        await jejak(tx, "isi", itemNo, "letak", a, { gudang, rakId, jumlah: n, kedaluwarsa, batch });
        return { nama: b.nama };
    });
}
/** Pindah antar rak; `n` kosong = semuanya. Letak tanpa jumlah yang dipindah tanpa rak tujuan = dihapus. */
export async function pindahRak(isiId: number, tujuan: string | null, n: number | null, kirimId: string, a: Aktor): Promise<Tolak | { itemNo: string }> {
    return db.transaction(async (tx) => {
        const [l0] = await tx.select().from(gudangIsi).where(eq(gudangIsi.id, isiId));
        if (!l0) return tolak(404, "Catatan ini tidak ditemukan.");
        await kunciBarang(tx, l0.gudang, l0.itemNo);
        if (n !== null) {
            if (!kirimId) return tolak(400, "Isian tidak terbaca. Muat ulang layar.");
            const [lama] = await tx.select().from(gudangIsi).where(eq(gudangIsi.kirimId, kirimId));
            if (lama) return isiSama(lama, { gudang: l0.gudang, itemNo: l0.itemNo, rakId: tujuan, jumlah: n }) ? { itemNo: l0.itemNo } : SUDAH_ADA;
            const tidak = await bolehCoba(tx, l0.itemNo, a);
            if (tidak) return tidak;
        }
        const [l] = await tx.select().from(gudangIsi).where(eq(gudangIsi.id, isiId)).for("update");
        if (l.tutup) return tolak(409, "Barang di catatan ini sudah habis. Muat ulang layar.");
        if (!tujuan && l.jumlah !== null) return tolak(400, "Pilih rak tujuannya.");
        if (tujuan === l.rakId) return { itemNo: l.itemNo };
        if (!(await rakSah(tx, l.gudang, [tujuan]))) return tolak(400, "Rak itu tidak ada di gudang ini.");
        if (n !== null && (!l.sisa || n <= 0 || n > l.sisa)) return catatTolak(tx, l.itemNo, a, { gudang: l.gudang, isi: isiId, jumlah: n }, 400, "Jumlah yang dipindah melebihi isi rak ini.");
        if (!tujuan) await tx.update(gudangIsi).set({ tutup: true }).where(eq(gudangIsi.id, isiId));
        else if (n === null || n === l.sisa) await tx.update(gudangIsi).set({ rakId: tujuan }).where(eq(gudangIsi.id, isiId));
        else {
            await tx.update(gudangIsi).set({ jumlah: bulat(l.jumlah! - n), sisa: bulat(l.sisa! - n) }).where(eq(gudangIsi.id, isiId));
            await tx.insert(gudangIsi).values({ ...l, id: undefined, rakId: tujuan, jumlah: n, sisa: n, kirimId });
        }
        await jejak(tx, "isi", l.itemNo, tujuan ? "pindah_rak" : "hapus_letak", a, { gudang: l.gudang, dari: l.rakId, ke: tujuan, jumlah: n ?? l.sisa });
        return { itemNo: l.itemNo };
    });
}

// ---------------------------------------------------------------- barang bermasalah
export type BarisMasalah = Omit<typeof gudangMasalah.$inferSelect, "jumlah"> & { jumlah: number; nama: string; divisi: string; rak: string | null; teks: string; /** Dari barang datang yang LPB-nya belum ada: belum jelas masuk stok atau tidak. */ tungguLpb: boolean; /** Yang tidak tertulis di LPB, jadi dikeluarkan tanpa dokumen; kosong = semuanya perlu dokumen. */ tanpaDokumen: string; /** Hanya sebagian yang tanpa dokumen. */ sebagian: boolean; /** LPB yang belum dicocokkan dan mungkin memuat barang ini. */ lpbLepas: string; /** Keadaan yang dilihat orang di layar; dikirim balik supaya layar yang sudah lama tidak menimpa. */ versi: string };
/** Catatan bermasalah (`x`) yang berasal dari barang datang: LPB-nya sudah ada atau belum, dan berapa yang tidak tertulis di sana. */
const asalDatang = (syarat: SQL, x: Pick<Tx, "execute"> = db) => baris<{ id: string; tunggu: boolean; tanpa: number; lepas: string }>(sql`SELECT x.id, d.status = 'tunggu' AS tunggu, ${tanpaLpbSql()} AS tanpa, ${lpbLepasSql()} AS lepas FROM gudang_masalah x JOIN gudang_datang d ON d.id = x.datang_id WHERE ${syarat}`, x);
const versiMasalah = (m: { status: string; tujuan: string | null; jumlah: number }, x?: { tunggu: boolean; tanpa: number }) => [m.status, m.tujuan ?? "", m.jumlah, x?.tunggu ?? false, x?.tanpa ?? 0].join("|");
export const BERUBAH = tolak(409, "Catatan ini sudah berubah sejak daftarnya dimuat. Tekan Batal, lalu periksa lagi daftarnya.");
export async function daftarMasalah(gudang: string, selesai: boolean): Promise<BarisMasalah[]> {
    const rows = await db.select({ m: gudangMasalah, rak: gudangRak.kode }).from(gudangMasalah).leftJoin(gudangRak, eq(gudangRak.id, gudangMasalah.rakId))
        .where(and(eq(gudangMasalah.gudang, gudang), inArray(gudangMasalah.status, selesai ? ["layak", "selesai"] : ["menunggu", "tidak_layak"]))).orderBy(selesai ? desc(gudangMasalah.laporPada) : asc(gudangMasalah.laporPada)).limit(300);
    const barang = await muatBarang(rows.map((r) => r.m.itemNo)), asal = new Map((selesai ? [] : await asalDatang(sql`x.gudang = ${gudang} AND x.status IN ('menunggu', 'tidak_layak')`)).map((x) => [x.id, x]));
    return rows.map(({ m, rak }) => { const b = barang.get(m.itemNo), x = asal.get(m.id); return { ...m, rak, nama: b?.nama ?? m.itemNo, divisi: b?.divisi ?? "", teks: teksJumlah(m.jumlah, b)!, tungguLpb: x?.tunggu ?? false, tanpaDokumen: x && x.tanpa > 0 ? teksJumlah(x.tanpa, b)! : "", sebagian: Boolean(x && x.tanpa > 0 && x.tanpa < m.jumlah), lpbLepas: x && x.tanpa < m.jumlah ? x.lepas : "", versi: versiMasalah(m, x) }; });
}
export async function laporMasalah(v: Record<string, unknown>, foto: string | null, a: Aktor): Promise<Tolak | { nama: string; ulang?: true }> {
    const isi = { id: id(v.id), gudang: teks(v.gudang, 60), itemNo: teks(v.itemNo, 60), rakId: id(v.rakId) || null, jumlah: jumlah(v.jumlah), sebab: teks(v.sebab) as SebabMasalah, kedaluwarsa: tanggal(v.kedaluwarsa) || null, batch: teks(v.batch, 60).toUpperCase(), catatan: teks(v.catatan) };
    if (!isi.id || !isi.gudang) return tolak(400, "Isian tidak terbaca. Muat ulang layar.");
    if (!isi.jumlah) return tolak(400, "Isi jumlah barangnya.");
    if (!Object.hasOwn(SEBAB_MASALAH, isi.sebab)) return tolak(400, "Pilih masalahnya.");
    if (isi.sebab === "lain" && isi.catatan.length < 5) return tolak(400, "Tulis masalahnya.");
    const n = isi.jumlah;
    return db.transaction(async (tx) => {
        const b = (await muatBarang([isi.itemNo], tx)).get(isi.itemNo);
        if (!b) return tolak(400, "Barang tidak ditemukan.");
        if (!(await rakSah(tx, isi.gudang, [isi.rakId]))) return tolak(400, "Rak itu tidak ada di gudang ini.");
        await kunciBarang(tx, isi.gudang, isi.itemNo);
        const [ada] = await tx.select().from(gudangMasalah).where(eq(gudangMasalah.id, isi.id));
        if (ada) return isiSama(ada, isi) ? { nama: b.nama, ulang: true as const } : SUDAH_ADA;
        const tidak = await bolehCoba(tx, isi.itemNo, a);
        if (tidak) return tidak;
        const [s] = await baris<{ n: number | null }>(sql`SELECT ${stokSql(isi.gudang, sql`${isi.itemNo}`)} AS n`, tx), stok = s.n ?? 0, koreksi = await koreksiStok(isi.gudang, isi.itemNo, tx);
        if (n > bulat(stok + koreksi)) return catatTolak(tx, isi.itemNo, a, { gudang: isi.gudang, jumlah: n, masalah: isi.sebab }, 409, "Jumlahnya melebihi stok layak jual barang ini. Periksa lagi jumlahnya, atau minta barang ini dihitung.");
        const semua = await tx.select().from(gudangIsi).where(and(eq(gudangIsi.gudang, isi.gudang), eq(gudangIsi.itemNo, isi.itemNo), eq(gudangIsi.tutup, false), sql`${gudangIsi.sisa} > 0`));
        const mirip = (l: { kedaluwarsa: string | null; batch: string }) => l.kedaluwarsa === isi.kedaluwarsa && (!isi.batch || l.batch === isi.batch);
        const urut = urutKeluar(semua).sort((x, y) => Number(mirip(y)) - Number(mirip(x)) || Number(y.rakId === isi.rakId) - Number(x.rakId === isi.rakId));
        // Asalnya barang datang bila catatan yang paling mirip berasal dari sana, atau bila stok Accurate saja tidak cukup. Barang datang yang sudah diselesaikan: yang tersisa hanya yang tertulis di LPB, jadi sama dengan stok biasa.
        const terbuka = new Set((await tx.select({ id: gudangDatang.id }).from(gudangDatang).where(and(inArray(gudangDatang.id, [...new Set(semua.flatMap((l) => (l.datangId ? [l.datangId] : [])))]), ne(gudangDatang.status, "tuntas")))).map((d) => d.id));
        const pertama = n > bulat(stok + Math.min(0, koreksi)) ? urut.find((l) => l.datangId && terbuka.has(l.datangId)) : urut.find(mirip), datangId = pertama?.datangId && terbuka.has(pertama.datangId) ? pertama.datangId : null;
        await tx.insert(gudangMasalah).values({ ...isi, jumlah: n, foto, datangId, laporId: a.id, laporNama: a.nama, laporPada: new Date() });
        // Diambil dari catatan yang sama tanggal dan batchnya, lalu dari barang datang yang sama. Selebihnya mengikuti stok seperti biasa.
        let sisa = n;
        for (const l of urut.filter((x) => mirip(x) || (datangId && x.datangId === datangId)).sort((x, y) => Number(mirip(y)) - Number(mirip(x)) || Number(y.datangId === datangId) - Number(x.datangId === datangId))) {
            const ambilN = Math.min(sisa, l.sisa!), sisaLot = bulat(l.sisa! - ambilN);
            if (ambilN <= 0) break;
            await tx.update(gudangIsi).set({ sisa: sisaLot, tutup: !sisaLot }).where(eq(gudangIsi.id, l.id));
            sisa = bulat(sisa - ambilN);
        }
        await jejak(tx, "masalah", isi.id, "lapor", a, { ...isi, foto: foto !== null });
        return { nama: b.nama };
    });
}
/** Barang bermasalah berubah: yang dilepas dari barang datangnya dihitung ulang. */
async function rapikanAsal(tx: Tx, m: { datangId: string | null; itemNo: string }): Promise<void> {
    const [d] = m.datangId ? await tx.select().from(gudangDatang).where(eq(gudangDatang.id, m.datangId)) : [];
    if (d) await rapikanDatang(tx, d, m.itemNo);
}
/** Pemutus bukan pelapornya (juga di database). Layak = kembali ke stok jual dengan tanggal dan rak yang sama. Yang sudah diputus tidak layak boleh diganti (`ubah`) selama barangnya belum keluar. */
export async function putusMasalah(idMasalah: string, v: { layak?: unknown; tujuan?: unknown; catatan?: unknown; ubah?: unknown; dilihat?: unknown }, hariIni: string, a: Aktor): Promise<Tolak | { itemNo: string }> {
    const layak = v.layak === true, tujuan = teks(v.tujuan) as TujuanMasalah, catatan = teks(v.catatan);
    if (!layak && !Object.hasOwn(TUJUAN_MASALAH, tujuan)) return tolak(400, "Pilih barang ini diapakan.");
    if (layak && catatan.length < 5) return tolak(400, "Tulis alasan barang ini layak dijual.");
    return db.transaction(async (tx) => {
        const [m0] = await tx.select().from(gudangMasalah).where(eq(gudangMasalah.id, idMasalah));
        if (!m0) return tolak(404, "Catatan ini tidak ditemukan.");
        await kunciBarang(tx, m0.gudang, m0.itemNo);
        const [m] = await tx.select().from(gudangMasalah).where(eq(gudangMasalah.id, idMasalah)).for("update");
        if (m.status !== (v.ubah === true ? "tidak_layak" : "menunggu")) return m.status === "menunggu" ? tolak(409, "Barang ini belum diputus. Muat ulang layar.") : m.status === "selesai" ? tolak(409, "Barang ini sudah selesai dikeluarkan, jadi keputusannya tidak bisa diubah lagi.") : tolak(409, `Sudah diputus ${m.putusNama}. Tekan Batal untuk melihat keputusannya.`);
        if (m.laporId === a.id) return tolak(403, "Yang melaporkan tidak boleh memutusnya sendiri.");
        if (v.dilihat !== versiMasalah(m, (await asalDatang(sql`x.id = ${idMasalah}`, tx))[0])) return BERUBAH;
        await tx.update(gudangMasalah).set({ status: layak ? "layak" : "tidak_layak", tujuan: layak ? null : tujuan, putusCatatan: catatan, putusId: a.id, putusNama: a.nama, putusPada: new Date() }).where(eq(gudangMasalah.id, m.id));
        if (layak) await tx.insert(gudangIsi).values({ gudang: m.gudang, itemNo: m.itemNo, rakId: (await rakSah(tx, m.gudang, [m.rakId])) ? m.rakId : null, kedaluwarsa: m.kedaluwarsa, batch: m.batch, jumlah: m.jumlah, sisa: m.jumlah, masuk: hariIni, sumber: "periksa", datangId: m.datangId, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await rapikanAsal(tx, m);
        await jejak(tx, "masalah", m.id, layak ? "layak" : "tidak_layak", a, { tujuan: layak ? null : tujuan, catatan, ...(v.ubah === true && { sebelumnya: m.tujuan }) });
        return { itemNo: m.itemNo };
    });
}
const JALUR: Record<TujuanMasalah, string> = { pindah: "item-transfer", kembali: "purchase-return", musnah: "item-adjustment" };
/** Satu dokumen menurut nomornya. */
export async function dokumenAccurate(jalur: string, nomor: string): Promise<Tolak | { d: Obj }> {
    const s = await resolveSyncCredentials();
    if (!s.creds) return tolak(503, "Accurate belum tersambung. Coba lagi nanti.");
    try {
        const d = (await ambil(s.creds, `/${jalur}/detail.do`, { number: nomor })).d as Obj | null;
        return d && String(d.number ?? "") === nomor ? { d } : tolak(404, `Dokumen ${nomor} tidak ditemukan di Accurate.`);
    } catch (e) { console.warn(`[gudang] ${jalur} ${nomor}: ${e instanceof Error ? e.message : e}`); return tolak(404, `Dokumen ${nomor} tidak ditemukan di Accurate, atau Accurate sedang tidak bisa dibaca.`); }
}
/**
 * Barang sudah keluar. Dengan nomor dokumen: dokumennya dibaca dan jumlahnya dicocokkan; yang keluar baru sebagian memecah catatannya, sisanya tetap terbuka. Tanpa nomor: hanya untuk barang datang
 * yang tidak tertulis di LPB, karena tidak pernah masuk stok Accurate. `sisa` = yang masih harus dikeluarkan.
 */
export async function selesaiMasalah(idMasalah: string, nomorDok: unknown, dilihat: unknown, a: Aktor): Promise<Tolak | { itemNo: string; sisa: string }> {
    const nomor = teks(nomorDok, 60).toUpperCase(), [m0] = await db.select().from(gudangMasalah).where(eq(gudangMasalah.id, idMasalah)), bukan = tolak(409, "Barang ini tidak sedang menunggu dikeluarkan. Muat ulang layar.");
    if (!m0) return tolak(404, "Catatan ini tidak ditemukan.");
    if (m0.status !== "tidak_layak" || !m0.tujuan) return bukan;
    const tujuan = m0.tujuan, keluar = nomor ? await keluarMenurut(m0, tujuan, nomor) : { n: 0 };
    if ("galat" in keluar) return keluar;
    return db.transaction(async (tx) => {
        await kunciBarang(tx, m0.gudang, m0.itemNo);
        const [m] = await tx.select().from(gudangMasalah).where(eq(gudangMasalah.id, idMasalah)).for("update"), [asal] = await asalDatang(sql`x.id = ${idMasalah}`, tx), b = (await muatBarang([m.itemNo], tx)).get(m.itemNo);
        if (m.status !== "tidak_layak" || m.tujuan !== tujuan) return bukan;
        if (asal?.tunggu) return tolak(409, "LPB barang datang ini belum ada, jadi belum jelas barang ini masuk stok atau tidak. Tunggu LPB-nya, atau minta Kepala Gudang menutup catatan barang datangnya.");
        if (dilihat !== versiMasalah(m, asal)) return BERUBAH;
        let n = asal?.tanpa ?? 0;
        if (nomor) {
            // Satu dokumen boleh menutup beberapa catatan barang yang sama, asal jumlahnya cukup.
            const [pakai] = await baris<{ n: number }>(sql`SELECT ${terpakaiSql(m.gudang, m.itemNo, nomor)} AS n`, tx);
            n = Math.min(m.jumlah, bulat(keluar.n - pakai.n));
            if (n <= 0) return tolak(409, keluar.n > 0 ? `Barang ini di ${nomor} sudah dipakai menutup catatan lain.` : `Barang ini tidak keluar dari ${m.gudang} di ${nomor}.`);
        } else if (n <= 0) return tolak(400, `Isi nomor ${DOKUMEN_TUJUAN[tujuan]} di Accurate.${asal?.lepas ? ` Barang ini mungkin sudah masuk stok lewat ${asal.lepas}, yang belum dicocokkan. Cocokkan atau catat dulu barang datang untuk LPB itu.` : ""}`);
        const sisa = bulat(m.jumlah - n), tutup = { status: "selesai" as const, dokumen: nomor || TANPA_DOKUMEN, selesaiNama: a.nama, selesaiPada: new Date() };
        await tx.update(gudangMasalah).set(sisa ? { jumlah: sisa } : tutup).where(eq(gudangMasalah.id, m.id));
        if (sisa) await tx.insert(gudangMasalah).values({ ...m, id: randomUUID(), jumlah: n, ...tutup });
        await rapikanAsal(tx, m);
        await jejak(tx, "masalah", m.id, "selesai", a, { dokumen: tutup.dokumen, jumlah: n, sisa });
        return { itemNo: m.itemNo, sisa: sisa ? teksJumlah(sisa, b)! : "" };
    });
}
/** Berapa barang ini yang keluar dari gudangnya menurut dokumen `nomor`. */
async function keluarMenurut(m: typeof gudangMasalah.$inferSelect, tujuan: TujuanMasalah, nomor: string): Promise<Tolak | { n: number }> {
    const jalur = JALUR[tujuan], h = await dokumenAccurate(jalur, nomor);
    if ("galat" in h) return h;
    if (tujuan === "pindah" && String((h.d.referenceWarehouse as Obj | null)?.name ?? "") !== GUDANG_RUSAK) return tolak(409, `${nomor} bukan pindah barang ke ${GUDANG_RUSAK}.`);
    const tgl = iso(h.d.transDate), lapor = new Date(m.laporPada.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
    if (!tgl || selisihHari(tgl, lapor) > HARI.dokumenMundur) return tolak(409, `${nomor} jauh lebih lama dari laporan barang ini, jadi bukan bukti barang ini keluar.`);
    return { n: bulat(keluarDokumen(h.d, jalur).filter((b) => b.itemNo === m.itemNo && b.gudang === m.gudang).reduce((t, b) => t + b.n, 0)) };
}
/** Foto yang tidak jadi dipakai (kiriman ditolak atau terulang). */
export const buangFoto = hapusFoto;

// ---------------------------------------------------------------- barcode
export type BarisBarcode = { id: number; barcode: string; itemNo: string; nama: string; satuan: string; usul: string; usulPada: string; /** Barang lain yang memakai barcode ini. */ bentrok: string[] };
export const daftarBarcode = () => baris<BarisBarcode>(sql`SELECT b.id::float8 AS id, b.barcode, b.item_no AS "itemNo", coalesce((SELECT name FROM item WHERE no = b.item_no LIMIT 1), b.item_no) AS nama, b.satuan, b.usul_nama AS usul, b.usul_pada::text AS "usulPada",
        ARRAY(SELECT DISTINCT x.no FROM (SELECT item_no AS no FROM gudang_barcode WHERE barcode = b.barcode AND status <> 'ditolak' UNION SELECT no FROM item WHERE upc_no = b.barcode UNION SELECT item_no FROM barang_kemasan WHERE barcode = b.barcode AND status = 'sah') x WHERE x.no <> b.item_no) AS bentrok
    FROM gudang_barcode b WHERE b.status = 'menunggu' ORDER BY b.id LIMIT 300`);
export async function usulBarcode(v: { barcode?: unknown; itemNo?: unknown; satuan?: unknown }, a: Aktor): Promise<Tolak | { nama: string }> {
    const barcode = rapiBarcode(teks(v.barcode, 40)), satuan = teks(v.satuan, 20).toUpperCase(), b = (await muatBarang([teks(v.itemNo, 60)])).get(teks(v.itemNo, 60));
    if (!barcode) return tolak(400, "Barcode harus 8 sampai 14 angka.");
    if (!b) return tolak(400, "Barang tidak ditemukan.");
    if (!Object.hasOwn(b.rasio, satuan)) return tolak(400, "Pilih satuan yang ditempeli barcode ini.");
    return db.transaction(async (tx) => {
        const [baru] = await tx.insert(gudangBarcode).values({ barcode, itemNo: b.no, satuan, usulId: a.id, usulNama: a.nama, usulPada: new Date() }).onConflictDoNothing().returning({ id: gudangBarcode.id });
        if (baru) await jejak(tx, "barcode", barcode, "usul", a, { itemNo: b.no, satuan });
        return { nama: b.nama };
    });
}
export async function putusBarcode(idUsul: number, sah: boolean, a: Aktor): Promise<Tolak | { barcode: string }> {
    return db.transaction(async (tx) => {
        const [u] = await tx.select().from(gudangBarcode).where(eq(gudangBarcode.id, idUsul)).for("update");
        if (!u) return tolak(404, "Usulan ini tidak ditemukan.");
        if (u.status !== "menunggu") return tolak(409, `Sudah diputus ${u.putusNama}.`);
        if (u.usulId === a.id) return tolak(403, "Yang mengusulkan tidak boleh mengesahkannya sendiri.");
        await tx.update(gudangBarcode).set({ status: sah ? "sah" : "ditolak", putusId: a.id, putusNama: a.nama, putusPada: new Date() }).where(eq(gudangBarcode.id, idUsul));
        await jejak(tx, "barcode", u.barcode, sah ? "sah" : "tolak", a, { itemNo: u.itemNo, satuan: u.satuan });
        return { barcode: u.barcode };
    });
}
/** Dipakai layar sesudah menulis: sisa tiap tanggal langsung mengikuti stok barang ini. */
export const segarkanSisa = (gudang: string, itemNo: string) => ikutiStok(gudang, itemNo);
