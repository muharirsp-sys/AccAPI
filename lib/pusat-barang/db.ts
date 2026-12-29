/*
 * Tujuan: Data Pusat Barang (P1.2, owner Q94-Q94B, Q99-Q99A, Q155, Q160-Q160C, Q211, Q460, Q600, Q1157-Q1158): cek barang baru, mapping yang rusak, barang sementara,
 *   generasi kemasan, ganti nama sesudah stok lama habis, serta katalog dan hubungan antar produk.
 * Caller: app/api/pusat-barang/route.ts, app/api/pusat-barang/katalog/route.ts, instrumentation.ts (mulaiJadwalGantiNama). Uji: ./pusat-barang-pg.test.ts.
 * Dependensi: lib/db, db/schema, ./aturan, ./accurate (hanya ganti nama), ./katalog (tipe), lib/principal/pemakai (nama resmi).
 * Main Functions: ringkasan, cariKode, barangAccurate (juga dipakai lib/master-barang), cekBarang, mappingRusak, gantiKode, hapusMapping, buatSementara, putusSementara, buatKemasan, putusKemasan, usulGanti, putusGanti, catatSisa,
 *   jalankanGanti, periksaLagi, putaranGantiNama, imporKatalog, putusKelompok, putusRelasi.
 * Side Effects: tulis tabel barang_* dan principal_mapping (kind item); jalankanGanti menulis nama barang ke Accurate (zona bahaya AGENTS §3). Setiap perubahan dicatat di barang_log.
 */
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { appSetting, barangGantiNama, barangKemasan, barangSementara, barangSisaLama, item, principalMapping } from "@/db/schema";
import { tanggalSah } from "@/lib/kasir/pembaca";
import { muatDataResmi, wajibPrincipal } from "@/lib/principal/pemakai";
import { polaLike } from "@/lib/order-cabang";
import { pelangkah, terjadwal, type HasilPutaran } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { namaLain } from "./nama-lain";
import { isiSimpan, pintuAccurate, stokGudang, type Pintu } from "./accurate";
import { bedaRincian, bolehPindahGanti, cariMirip, CATATAN_MIN, periksaNamaBaru, RE_TRANSIT, rapiBarcode, rapiKode, syaratGanti,
    type BarangAda, type BarangBaru, type CekGudang, type HasilGanti, type StatusGanti, type StatusUsulan } from "./aturan";
import type { IsiKatalog } from "./katalog";

export type Aktor = { id: string; nama: string };
export type Tolak = { galat: { status: number; kode: string; error: string } };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });
const baris = async <T>(q: ReturnType<typeof sql>, x: Pick<Tx, "execute"> = db) => (await x.execute(q)).rows as T[];
const catat = (tx: Pick<Tx, "execute">, bagian: string, kunci: string, aksi: string, a: Aktor, x: { sebelum?: unknown; sesudah?: unknown; alasan?: string } = {}) => tx.execute(sql`
    INSERT INTO barang_log (bagian, kunci, aksi, sebelum, sesudah, alasan, oleh, nama)
    VALUES (${bagian}, ${kunci}, ${aksi}, ${x.sebelum === undefined ? null : JSON.stringify(x.sebelum)}::jsonb, ${x.sesudah === undefined ? null : JSON.stringify(x.sesudah)}::jsonb, ${x.alasan ?? ""}, ${a.id}, ${a.nama})`);
const teks = (s: string, maks = 200) => s.trim().replace(/\s+/g, " ").slice(0, maks);
const cukup = (s: string) => teks(s, 1000).length >= CATATAN_MIN;
const alasanKurang = tolak(400, "ALASAN_KURANG", `Tulis alasannya, minimal ${CATATAN_MIN} huruf.`);
const bentrok = (e: unknown) => [e, (e as { cause?: unknown })?.cause].some((x) => (x as { code?: string })?.code === "23505");
/** Nama principal disamakan huruf dan spasinya; berkas pesanan menulisnya sendiri. */
const P = (kolom: ReturnType<typeof sql>) => sql`upper(btrim(${kolom}))`;

export async function daftarPrincipal(): Promise<string[]> {
    const d = await muatDataResmi();
    return [...new Set([...d.principal.values()].map((p) => p.name).concat([...d.varian.values()].filter((v): v is string => Boolean(v))))].sort((a, b) => a.localeCompare(b));
}
/** Kode aktif di Accurate, atau penolakannya. */
async function barangAktif(x: Pick<Tx, "select">, no: string) {
    const [b] = await x.select({ id: item.id, no: item.no, name: item.name, suspended: item.suspended, unit1Name: item.unit1Name }).from(item).where(eq(item.no, no.trim())).limit(1);
    if (!b) return tolak(404, "BARANG_TIDAK_ADA", `Kode ${no.trim() || "(kosong)"} tidak ada di Accurate.`);
    return b.suspended ? tolak(409, "BARANG_NONAKTIF", `${b.no} ${b.name} nonaktif di Accurate.`) : b;
}

export type PilihanBarang = { no: string; nama: string; stok: string | null };
/** Barang aktif menurut kode atau nama, termasuk nama lama/baru pada rencana ganti nama dan nama kemasannya. */
export async function cariKode(q: string): Promise<PilihanBarang[]> {
    const pola = polaLike(q.trim().slice(0, 80));
    if (q.trim().length < 2) return [];
    return baris<PilihanBarang>(sql`SELECT i.no, i.name AS nama, i.quantity_in_all_unit AS stok FROM item i WHERE NOT i.suspended AND (i.no ILIKE ${pola} OR i.name ILIKE ${pola} OR ${namaLain(sql`i.no`, pola)}) ORDER BY (upper(i.no) = upper(${q.trim()})) DESC, i.name LIMIT 20`);
}

// ---- cek barang baru
/** Semua barang Accurate beserta barcode, kode principal yang sudah terhubung, dan isi kartonnya. */
export async function barangAccurate(principal: string): Promise<BarangAda[]> {
    const semua = await baris<Omit<BarangAda, "barcode" | "kodeResmi"> & { upc: string | null; kode: string[] | null; kodeKemasan: string[] | null; bcKemasan: string[] | null }>(sql`
        WITH m AS (SELECT target_code, array_agg(source_code) AS kode FROM principal_mapping WHERE kind = 'item' AND ${P(sql`principal`)} = ${P(sql`${principal}`)} GROUP BY 1),
            k AS (SELECT item_no, array_agg(kode_principal) FILTER (WHERE ${P(sql`principal`)} = ${P(sql`${principal}`)}) AS kode, array_agg(barcode) FILTER (WHERE barcode <> '') AS bc FROM barang_kemasan WHERE status = 'sah' GROUP BY 1)
        SELECT i.no, i.name AS nama, i.suspended AS nonaktif, i.quantity AS stok, nullif(i."unitPrice", 0) AS harga, CASE WHEN i.unit2_name = 'KRT' AND i.ratio2 > 0 THEN i.ratio2 END AS isi,
            i.upc_no AS upc, m.kode, k.kode AS "kodeKemasan", k.bc AS "bcKemasan"
        FROM item i LEFT JOIN m ON m.target_code = i.no LEFT JOIN k ON k.item_no = i.no`);
    return semua.map(({ upc, kode, kodeKemasan, bcKemasan, ...x }) => ({ ...x, kodeResmi: [...kode ?? [], ...kodeKemasan ?? []], barcode: [upc ?? "", ...bcKemasan ?? []].filter(Boolean) }));
}

export async function cekBarang(baru: BarangBaru & { principal: string }) {
    if (teks(baru.nama).length < 3 && !rapiBarcode(baru.barcode) && !rapiKode(baru.kodePrincipal)) return tolak(400, "ISI_KURANG", "Isi nama barang, barcode, atau kode principal.");
    if (baru.barcode.trim() && !rapiBarcode(baru.barcode)) return tolak(400, "BARCODE_SALAH", "Barcode harus 8 sampai 14 angka.");
    const semua = await barangAccurate(baru.principal);
    return { diperiksa: semua.length, berbarcode: semua.filter((x) => x.barcode.length).length, hasil: cariMirip(baru, semua) };
}

// ---- mapping
export type MappingRusak = { principal: string; sourceCode: string; targetCode: string; unit: string | null; isi: number | null; masalah: "tidak_ada" | "nonaktif"; namaTarget: string | null; namaPesanan: string | null; dipakai: number; terakhir: string | null };
/** Kode tujuan yang tidak ada atau nonaktif di Accurate, dan berapa baris pesanan 90 hari terakhir yang memakainya (Q600: dampak diperlihatkan sebelum diubah). */
export const mappingRusak = () => baris<MappingRusak>(sql`
    WITH rusak AS (SELECT m.*, i.name AS nama_target FROM principal_mapping m LEFT JOIN item i ON i.no = m.target_code WHERE m.kind = 'item' AND (i.no IS NULL OR i.suspended)),
        pakai AS (SELECT ${P(sql`b.principal`)} AS p, l.product_code, max(l.product_name) AS nama, count(*)::int AS n, max(b.uploaded_at) AS akhir FROM principal_order_line l JOIN principal_order_batch b ON b.id = l.batch_id
            WHERE b.uploaded_at > now() - interval '90 days' AND l.product_code IN (SELECT source_code FROM rusak) GROUP BY 1, 2)
    SELECT r.principal, r.source_code AS "sourceCode", r.target_code AS "targetCode", r.unit, r.pack_size::float8 AS isi, CASE WHEN r.nama_target IS NULL THEN 'tidak_ada' ELSE 'nonaktif' END AS masalah,
        r.nama_target AS "namaTarget", p.nama AS "namaPesanan", coalesce(p.n, 0) AS dipakai, (p.akhir AT TIME ZONE 'Asia/Makassar')::date::text AS terakhir
    FROM rusak r LEFT JOIN pakai p ON p.p = ${P(sql`r.principal`)} AND p.product_code = r.source_code
    WHERE EXISTS (SELECT 1 FROM item) ORDER BY coalesce(p.n, 0) DESC, r.principal, r.source_code`);

export async function gantiKode(p: { principal: string; sourceCode: string; targetLama: string; itemNo: string; alasan: string }, a: Aktor): Promise<Tolak | { itemNo: string }> {
    if (!cukup(p.alasan)) return alasanKurang;
    return db.transaction(async (tx) => {
        const b = await barangAktif(tx, p.itemNo);
        if ("galat" in b) return b;
        const M = principalMapping, kunci = and(eq(M.principal, p.principal), eq(M.kind, "item"), eq(M.sourceCode, p.sourceCode));
        const [lama] = await tx.select().from(M).where(kunci).for("update");
        if (!lama || lama.targetCode !== p.targetLama) return tolak(409, "SUDAH_BERUBAH", "Mapping ini sudah diubah orang lain. Muat ulang dulu.");
        if (!("galat" in await barangAktif(tx, lama.targetCode))) return tolak(409, "MASIH_HIDUP", `${lama.targetCode} masih aktif di Accurate, jadi mapping ini tidak rusak. Bila memang salah, ubah di Mapping Principal.`);
        await tx.update(M).set({ targetCode: b.no, updatedBy: a.nama, updatedAt: new Date() }).where(kunci);
        await catat(tx, "mapping", `${p.principal}|${p.sourceCode}`, "ganti_kode", a, { sebelum: lama, sesudah: { targetCode: b.no }, alasan: teks(p.alasan, 500) });
        return { itemNo: b.no };
    });
}
/** Hanya mapping yang tujuannya memang sudah tidak ada di Accurate; isinya tersimpan utuh di barang_log. */
export async function hapusMapping(p: { principal: string; kode: string[]; alasan: string }, a: Aktor): Promise<Tolak | { dihapus: number }> {
    if (!cukup(p.alasan)) return alasanKurang;
    if (!p.kode.length || p.kode.length > 500) return tolak(400, "ISI_KURANG", "Pilih 1 sampai 500 kode.");
    return db.transaction(async (tx) => {
        const M = principalMapping, hapus = await tx.delete(M).where(and(eq(M.principal, p.principal), eq(M.kind, "item"), inArray(M.sourceCode, p.kode),
            sql`EXISTS (SELECT 1 FROM item) AND NOT EXISTS (SELECT 1 FROM item i WHERE i.no = ${M.targetCode})`)).returning();
        for (const h of hapus) await catat(tx, "mapping", `${h.principal}|${h.sourceCode}`, "hapus", a, { sebelum: h, alasan: teks(p.alasan, 500) });
        return { dihapus: hapus.length };
    });
}
/** Kode principal -> kode Accurate. Mapping yang sudah menunjuk barang hidup lain tidak pernah ditimpa. */
async function hubungkan(tx: Tx, p: { principal: string; kode: string; itemNo: string; unit: string; isi: number | null }, a: Aktor, alasan: string): Promise<Tolak | { baru: boolean; isi: number | null }> {
    const M = principalMapping, kunci = and(eq(M.principal, p.principal), eq(M.kind, "item"), eq(M.sourceCode, p.kode));
    const [lama] = await tx.select().from(M).where(kunci).for("update");
    if (lama?.targetCode === p.itemNo) return { baru: false, isi: lama.packSize === null ? null : Number(lama.packSize) };
    if (lama && !("galat" in await barangAktif(tx, lama.targetCode))) return tolak(409, "KODE_TERPAKAI", `Kode principal ${p.kode} sudah terhubung ke ${lama.targetCode}. Periksa dulu mana yang benar.`);
    if (!p.unit.trim() || !p.isi || p.isi <= 0) return tolak(400, "ISI_KURANG", "Isi satuan dan isi per karton: keduanya dipakai saat menghitung pesanan.");
    const isi = { targetCode: p.itemNo, unit: p.unit.trim().toUpperCase(), packSize: String(p.isi), updatedBy: a.nama, updatedAt: new Date() };
    if (lama) await tx.update(M).set(isi).where(kunci);
    // Baris baru tidak bisa dikunci lebih dulu: bila pengesahan lain mendahului, nilai dari awal lagi terhadap mapping yang ia buat, jangan ditimpa.
    else if (!(await tx.insert(M).values({ principal: p.principal, kind: "item", sourceCode: p.kode, ...isi }).onConflictDoNothing().returning({ k: M.sourceCode })).length) return hubungkan(tx, p, a, alasan);
    await catat(tx, "mapping", `${p.principal}|${p.kode}`, "hubungkan", a, { sebelum: lama, sesudah: isi, alasan });
    return { baru: true, isi: p.isi };
}

// ---- barang sementara
export type KodeAsing = { principal: string; kode: string; nama: string; baris: number; berkas: number; terakhir: string };
/** Kode di berkas pesanan 30 hari terakhir yang belum dipetakan dan belum dibuatkan barang sementara. */
export const kodeAsing = () => baris<KodeAsing>(sql`
    SELECT ${P(sql`b.principal`)} AS principal, l.product_code AS kode, max(l.product_name) AS nama, count(*)::int AS baris, count(DISTINCT b.id)::int AS berkas, max(b.uploaded_at AT TIME ZONE 'Asia/Makassar')::date::text AS terakhir
    FROM principal_order_line l JOIN principal_order_batch b ON b.id = l.batch_id
    WHERE b.uploaded_at > now() - interval '30 days' AND coalesce(l.product_code, '') <> ''
        AND NOT EXISTS (SELECT 1 FROM principal_mapping m WHERE m.kind = 'item' AND ${P(sql`m.principal`)} = ${P(sql`b.principal`)} AND m.source_code = l.product_code)
        AND NOT EXISTS (SELECT 1 FROM barang_sementara s WHERE s.status = 'menunggu' AND ${P(sql`s.principal`)} = ${P(sql`b.principal`)} AND s.kode_principal = l.product_code)
    GROUP BY 1, 2 ORDER BY 4 DESC, 1, 2 LIMIT 200`);
export const daftarSementara = () => db.select().from(barangSementara).orderBy(sql`(${barangSementara.status} = 'menunggu') DESC`, desc(barangSementara.id)).limit(300);
export type BarisSementara = Awaited<ReturnType<typeof daftarSementara>>[number];

export async function buatSementara(p: { principal: string; kodePrincipal: string; nama: string; barcode: string; satuan: string; isiKarton: number | null; harga: number | null; keterangan: string }, a: Aktor): Promise<Tolak | { kode: string }> {
    const kode = teks(p.kodePrincipal, 60), nama = teks(p.nama);
    if (!kode || nama.length < 3) return tolak(400, "ISI_KURANG", "Isi kode principal dan nama barang.");
    if (p.barcode.trim() && !rapiBarcode(p.barcode)) return tolak(400, "BARCODE_SALAH", "Barcode harus 8 sampai 14 angka.");
    if (p.isiKarton !== null && !(p.isiKarton > 0)) return tolak(400, "ISI_SALAH", "Isi per karton harus lebih dari nol.");
    const resmi = wajibPrincipal(p.principal, await muatDataResmi());
    try {
        return await db.transaction(async (tx) => {
            const [m] = await tx.select({ t: principalMapping.targetCode }).from(principalMapping).where(and(eq(principalMapping.principal, resmi.nama), eq(principalMapping.kind, "item"), eq(principalMapping.sourceCode, kode)));
            if (m && !("galat" in await barangAktif(tx, m.t))) return tolak(409, "SUDAH_TERHUBUNG", `Kode ${kode} sudah terhubung ke ${m.t}.`);
            const [s] = await baris<{ id: string; kode: string }>(sql`WITH n AS (SELECT nextval('barang_sementara_id_seq') AS id)
                INSERT INTO barang_sementara (id, kode, principal, kode_principal, nama, barcode, satuan, isi_karton, harga, keterangan, dibuat_oleh, dibuat_nama)
                SELECT id, 'TEMP-' || ${resmi.code}::text || '-' || lpad(id::text, 5, '0'), ${resmi.nama}, ${kode}, ${nama}, ${rapiBarcode(p.barcode)}, ${teks(p.satuan, 20).toUpperCase()}, ${p.isiKarton}, ${p.harga}, ${teks(p.keterangan, 500)}, ${a.id}, ${a.nama} FROM n
                RETURNING id, kode`, tx);
            await catat(tx, "sementara", s.kode, "buat", a, { sesudah: { principal: resmi.nama, kode, nama } });
            return { kode: s.kode };
        });
    } catch (e) { if (bentrok(e)) return tolak(409, "SUDAH_ADA", `Kode ${kode} sudah punya barang sementara yang menunggu.`); throw e; }
}
/** Berkas pesanan yang memuat kode ini dan perlu divalidasi ulang supaya kode finalnya terpakai. Fakturnya tetap lewat pemeriksaan biasa (Q99A). */
const berkasTerdampak = (tx: Pick<Tx, "execute">, principal: string, kode: string) => baris<{ id: string; berkas: string; baris: number }>(sql`
    SELECT b.id, b.file_name AS berkas, count(*)::int AS baris FROM principal_order_line l JOIN principal_order_batch b ON b.id = l.batch_id
    WHERE ${P(sql`b.principal`)} = ${P(sql`${principal}`)} AND l.product_code = ${kode} AND coalesce(l.item_code, '') = '' AND b.uploaded_at > now() - interval '30 days'
    GROUP BY 1, 2, b.uploaded_at ORDER BY b.uploaded_at DESC LIMIT 20`, tx);
export async function putusSementara(p: { id: number; keputusan: string; itemNo: string; satuan: string; isiKarton: number | null; catatan: string }, a: Aktor): Promise<Tolak | { kode: string; berkas: { id: string; berkas: string; baris: number }[] }> {
    const final = p.keputusan === "final";
    if (!final && p.keputusan !== "batal") return tolak(400, "KEPUTUSAN_SALAH", "Keputusan tidak dikenal.");
    if (!final && !cukup(p.catatan)) return alasanKurang;
    return db.transaction(async (tx): Promise<Tolak | { kode: string; berkas: { id: string; berkas: string; baris: number }[] }> => {
        const S = barangSementara, [s] = await tx.select().from(S).where(eq(S.id, p.id)).for("update");
        if (!s) return tolak(404, "TIDAK_ADA", "Barang sementara tidak ditemukan.");
        if (s.status !== "menunggu") return tolak(409, "SUDAH_DIPUTUS", `${s.kode} sudah diputus ${s.diputusNama}.`);
        let itemNo: string | null = null;
        if (final) {
            const b = await barangAktif(tx, p.itemNo);
            if ("galat" in b) return b;
            const h = await hubungkan(tx, { principal: s.principal, kode: s.kodePrincipal, itemNo: b.no, unit: p.satuan || s.satuan, isi: p.isiKarton ?? s.isiKarton }, a, `Barang sementara ${s.kode}`);
            if ("galat" in h) return h;
            itemNo = b.no;
        }
        const sesudah = { status: final ? "final" as const : "batal" as const, itemNo, catatan: teks(p.catatan, 500), diputusOleh: a.id, diputusNama: a.nama, diputusPada: new Date() };
        await tx.update(S).set(sesudah).where(eq(S.id, s.id));
        await catat(tx, "sementara", s.kode, sesudah.status, a, { sesudah: { itemNo }, alasan: sesudah.catatan });
        return { kode: s.kode, berkas: final ? await berkasTerdampak(tx, s.principal, s.kodePrincipal) : [] };
    });
}

// ---- kemasan
/** `satuanOrder` dan `isiOrder` = hitungan yang berlaku untuk order sesudah disahkan, dengan pilihan yang sama seperti putusKemasan: mapping kode ini sendiri, lalu mapping barang yang sama. */
export const daftarKemasan = () => baris<{ id: number; itemNo: string; namaBarang: string | null; principal: string; kodePrincipal: string; nama: string; barcode: string; isi: number | null; berlakuSejak: string; status: StatusUsulan; catatan: string; dibuatNama: string; diputusNama: string | null;
    satuanOrder: string | null; isiOrder: number | null }>(sql`
    SELECT k.id::int, k.item_no AS "itemNo", i.name AS "namaBarang", k.principal, k.kode_principal AS "kodePrincipal", k.nama, k.barcode, k.isi_karton::float8 AS isi, k.berlaku_sejak::text AS "berlakuSejak", k.status, k.catatan,
        k.dibuat_nama AS "dibuatNama", k.diputus_nama AS "diputusNama", coalesce(m.unit, i.unit1_name) AS "satuanOrder", (CASE WHEN m.source_code = k.kode_principal THEN m.pack_size ELSE coalesce(k.isi_karton, m.pack_size) END)::float8 AS "isiOrder"
    FROM barang_kemasan k LEFT JOIN item i ON i.no = k.item_no
        LEFT JOIN LATERAL (SELECT x.source_code, x.unit, x.pack_size FROM principal_mapping x WHERE x.principal = k.principal AND x.kind = 'item' AND x.target_code = k.item_no ORDER BY (x.source_code = k.kode_principal) DESC, x.source_code LIMIT 1) m ON true
    ORDER BY (k.status = 'usulan') DESC, k.item_no, k.berlaku_sejak DESC, k.id DESC LIMIT 500`);
export type BarisKemasan = Awaited<ReturnType<typeof daftarKemasan>>[number];
export async function buatKemasan(p: { itemNo: string; principal: string; kodePrincipal: string; nama: string; barcode: string; isiKarton: number | null; berlakuSejak: string; catatan: string }, a: Aktor): Promise<Tolak | { id: number }> {
    const kode = teks(p.kodePrincipal, 60), nama = teks(p.nama);
    if (!kode || nama.length < 3 || !tanggalSah(p.berlakuSejak)) return tolak(400, "ISI_KURANG", "Isi kode principal, nama kemasan, dan tanggal mulainya.");
    if (p.barcode.trim() && !rapiBarcode(p.barcode)) return tolak(400, "BARCODE_SALAH", "Barcode harus 8 sampai 14 angka.");
    if (p.isiKarton !== null && !(p.isiKarton > 0)) return tolak(400, "ISI_SALAH", "Isi per karton harus lebih dari nol.");
    const resmi = wajibPrincipal(p.principal, await muatDataResmi());
    try {
        return await db.transaction(async (tx) => {
            const b = await barangAktif(tx, p.itemNo);
            if ("galat" in b) return b;
            const nilai = { itemNo: b.no, principal: resmi.nama, kodePrincipal: kode, nama, barcode: rapiBarcode(p.barcode), isiKarton: p.isiKarton, berlakuSejak: p.berlakuSejak, catatan: teks(p.catatan, 500), dibuatOleh: a.id, dibuatNama: a.nama };
            const [k] = await tx.insert(barangKemasan).values(nilai).returning({ id: barangKemasan.id });
            await catat(tx, "kemasan", String(k.id), "buat", a, { sesudah: nilai });
            return k;
        });
    } catch (e) { if (bentrok(e)) return tolak(409, "SUDAH_ADA", "Kemasan dengan kode dan tanggal ini sudah tercatat."); throw e; }
}
/** Sesudah disahkan, kode principal kemasan ini ikut menunjuk barang yang sama, jadi pesanan dan promo kedua kemasan terbaca sebagai satu barang (Q198, Q833). */
export async function putusKemasan(p: { id: number; keputusan: string; catatan: string }, a: Aktor): Promise<Tolak | { terhubung: boolean; isiMapping: number | null }> {
    if (p.keputusan !== "sah" && p.keputusan !== "ditolak") return tolak(400, "KEPUTUSAN_SALAH", "Keputusan tidak dikenal.");
    if (p.keputusan === "ditolak" && !cukup(p.catatan)) return alasanKurang;
    return db.transaction(async (tx): Promise<Tolak | { terhubung: boolean; isiMapping: number | null }> => {
        const K = barangKemasan, [k] = await tx.select().from(K).where(eq(K.id, p.id)).for("update");
        if (!k) return tolak(404, "TIDAK_ADA", "Kemasan tidak ditemukan.");
        if (k.status !== "usulan") return tolak(409, "SUDAH_DIPUTUS", `Kemasan ini sudah diputus ${k.diputusNama}.`);
        let terhubung = false, isiMapping: number | null = null;
        if (p.keputusan === "sah") {
            const b = await barangAktif(tx, k.itemNo);
            if ("galat" in b) return b;
            const [saudara] = await tx.select({ unit: principalMapping.unit, isi: principalMapping.packSize }).from(principalMapping).where(and(eq(principalMapping.principal, k.principal), eq(principalMapping.kind, "item"), eq(principalMapping.targetCode, k.itemNo))).orderBy(principalMapping.sourceCode).limit(1);
            const h = await hubungkan(tx, { principal: k.principal, kode: k.kodePrincipal, itemNo: k.itemNo, unit: saudara?.unit || b.unit1Name || "", isi: k.isiKarton ?? (Number(saudara?.isi) || null) }, a, `Kemasan ${k.nama}`);
            if ("galat" in h) return h;
            terhubung = h.baru;
            // Kode yang sama dengan isi karton lain: konversi di mapping dipakai semua order, jadi tidak diganti diam-diam (Q211).
            if (!h.baru && k.isiKarton && h.isi !== k.isiKarton) isiMapping = h.isi;
        }
        await tx.update(K).set({ status: p.keputusan as StatusUsulan, catatan: teks(p.catatan, 500) || k.catatan, diputusOleh: a.id, diputusNama: a.nama, diputusPada: new Date() }).where(eq(K.id, k.id));
        await catat(tx, "kemasan", String(k.id), p.keputusan, a, { alasan: teks(p.catatan, 500) });
        return { terhubung, isiMapping };
    });
}

// ---- ganti nama
const G = barangGantiNama;
export const KUNCI_OTOMATIS = "pusat_barang.ganti_nama_otomatis";
export const otomatisNyala = async (x: Pick<Tx, "select"> = db) => (await x.select({ v: appSetting.value }).from(appSetting).where(eq(appSetting.key, KUNCI_OTOMATIS)))[0]?.v === "nyala";
export async function aturOtomatis(nyala: boolean, alasan: string, a: Aktor): Promise<Tolak | { nyala: boolean }> {
    if (!cukup(alasan)) return alasanKurang;
    const nilai = { value: nyala ? "nyala" : "mati", updatedBy: a.id, updatedAt: new Date() };
    await db.transaction(async (tx) => {
        await tx.insert(appSetting).values({ key: KUNCI_OTOMATIS, ...nilai }).onConflictDoUpdate({ target: appSetting.key, set: nilai });
        await catat(tx, "setelan", KUNCI_OTOMATIS, nilai.value, a, { alasan: teks(alasan, 500) });
    });
    return { nyala };
}
export async function usulGanti(p: { itemNo: string; namaBaru: string; alasan: string }, a: Aktor): Promise<Tolak | { id: number }> {
    if (!cukup(p.alasan)) return alasanKurang;
    const baru = teks(p.namaBaru, 300).toUpperCase();
    try {
        return await db.transaction(async (tx) => {
            const b = await barangAktif(tx, p.itemNo);
            if ("galat" in b) return b;
            const salah = periksaNamaBaru(b.name, baru);
            if (salah) return tolak(400, "NAMA_DITOLAK", salah);
            const [kembar] = await baris<{ no: string }>(sql`SELECT no FROM item WHERE id <> ${b.id} AND upper(regexp_replace(btrim(name), '\\s+', ' ', 'g')) = ${baru} LIMIT 1`, tx);
            if (kembar) return tolak(409, "NAMA_TERPAKAI", `Nama itu sudah dipakai ${kembar.no}.`);
            const nilai = { itemId: b.id, itemNo: b.no, namaLama: b.name, namaBaru: baru, alasan: teks(p.alasan, 500), dibuatOleh: a.id, dibuatNama: a.nama };
            const [g] = await tx.insert(G).values(nilai).returning({ id: G.id });
            await catat(tx, "ganti_nama", String(g.id), "usul", a, { sesudah: nilai, alasan: nilai.alasan });
            return g;
        });
    } catch (e) { if (bentrok(e)) return tolak(409, "SUDAH_ADA", "Barang ini masih punya rencana ganti nama yang berjalan."); throw e; }
}
const KEPUTUSAN_GANTI: Record<string, StatusGanti> = { sah: "menunggu_stok", ditolak: "ditolak", batal: "batal", selesai: "selesai" };
/** Accurate paling lama menahan satu klaim: tulis 60 detik + baca ulang 6 kali 60 detik + jeda dan masuk ulang sesi. Dilebihkan jauh. */
const TUNGGU_KLAIM = 20 * 60_000;
/** Kiriman yang belum dijawab bisa masih diproses Accurate, jadi rencananya belum boleh diantre ulang atau dibatalkan. */
const belumDijawab = (g: { hasil: HasilGanti | null; dijalankanPada: Date | null }, kini: Date) => !/^HTTP 200\b/.test(g.hasil?.jawaban ?? "") && +kini - +g.dijalankanPada! < TUNGGU_KLAIM;
const TUNGGU_DULU = `Kiriman terakhir belum dijawab Accurate dan masih bisa masuk. Tunggu ${TUNGGU_KLAIM / 60_000} menit sejak dijalankan`;
/** Pengesahan, penolakan, pembatalan, dan penutupan rencana yang perlu diperiksa. "Selesai" dibuktikan dengan nama di Accurate. Mengembalikan ke antrean = periksaLagi. */
export async function putusGanti(p: { id: number; keputusan: string; catatan: string }, a: Aktor, buka: () => Promise<Pintu> = pintuAccurate, kini = new Date()): Promise<Tolak | { status: StatusGanti }> {
    const ke = KEPUTUSAN_GANTI[p.keputusan];
    if (!ke) return tolak(400, "KEPUTUSAN_SALAH", "Keputusan tidak dikenal.");
    if (ke !== "menunggu_stok" && !cukup(p.catatan)) return alasanKurang;
    let klaimDibaca: Date | null = null;
    if (ke === "selesai") {
        const [x] = await db.select().from(G).where(eq(G.id, p.id));
        if (x?.status !== "periksa") return x ? tolak(409, "STATUS_BERUBAH", "Status rencana ini sudah berubah. Muat ulang dulu.") : tolak(404, "TIDAK_ADA", "Rencana ganti nama tidak ditemukan.");
        let nama: string;
        try { nama = String((await (await buka()).rinci(x.itemId)).name ?? ""); } catch (e) { return tolak(502, "ACCURATE_GAGAL", `Accurate belum terbaca, jadi belum bisa ditutup: ${sebabGalat(e)}`); }
        if (nama !== x.namaBaru) return tolak(409, "NAMA_BELUM_BERUBAH", `Nama di Accurate masih "${nama}", jadi belum bisa ditandai beres. Pakai Periksa lagi, atau batalkan rencananya.`);
        klaimDibaca = x.dijalankanPada;
    }
    return db.transaction(async (tx) => {
        const [g] = await tx.select().from(G).where(eq(G.id, p.id)).for("update");
        if (!g) return tolak(404, "TIDAK_ADA", "Rencana ganti nama tidak ditemukan.");
        if (!bolehPindahGanti(g.status, ke) || (ke === "menunggu_stok" && g.status !== "usulan") || (ke === "selesai" && (g.status !== "periksa" || +g.dijalankanPada! !== +klaimDibaca!))) return tolak(409, "STATUS_BERUBAH", "Status rencana ini sudah berubah. Muat ulang dulu.");
        if (ke === "batal" && g.status === "periksa" && belumDijawab(g, kini)) return tolak(409, "TUNGGU_ACCURATE", `${TUNGGU_DULU}.`);
        if (ke === "selesai") await tx.update(item).set({ name: g.namaBaru, syncedAt: new Date() }).where(eq(item.id, g.itemId));
        await tx.update(G).set({ status: ke, catatan: teks(p.catatan, 500) || g.catatan, diubahPada: new Date(), ...(ke === "menunggu_stok" ? { disahkanOleh: a.id, disahkanNama: a.nama, disahkanPada: new Date() } : {}) }).where(eq(G.id, g.id));
        await catat(tx, "ganti_nama", String(g.id), p.keputusan, a, { sebelum: { status: g.status }, sesudah: { status: ke }, alasan: teks(p.catatan, 500) });
        return { status: ke };
    });
}
/** Hasil cek fisik. Tetap boleh dicatat sesudah namanya berganti: kemasan lama yang kembali lewat retur didahulukan (Q160C). */
export async function catatSisa(p: { id: number; gudang: string; sisa: number; bersih: boolean; catatan: string }, a: Aktor): Promise<Tolak | { id: number }> {
    const gudang = teks(p.gudang, 60);
    if (!gudang || !Number.isFinite(p.sisa) || p.sisa < 0) return tolak(400, "ISI_KURANG", "Isi gudang dan jumlah kemasan lama (0 bila habis).");
    if (RE_TRANSIT.test(gudang)) return tolak(400, "GUDANG_SALAH", "Barang dalam perjalanan tidak dicek fisik. Terima dulu pindah gudangnya di Accurate.");
    return db.transaction(async (tx) => {
        const [g] = await tx.select({ status: G.status }).from(G).where(eq(G.id, p.id)).for("update");
        if (!g) return tolak(404, "TIDAK_ADA", "Rencana ganti nama tidak ditemukan.");
        // Temuan gudang tidak ditolak hanya karena nama sedang ditulis atau perlu diperiksa.
        if (g.status === "usulan") return tolak(409, "STATUS_BERUBAH", "Cek gudang dicatat sesudah rencananya disetujui.");
        if (g.status === "ditolak" || g.status === "batal") return tolak(409, "STATUS_BERUBAH", "Rencana ini sudah ditutup. Muat ulang dulu.");
        const [r] = await tx.insert(barangSisaLama).values({ gantiId: p.id, gudang, sisa: p.sisa, bersih: p.bersih, catatan: teks(p.catatan, 500), oleh: a.id, nama: a.nama }).returning({ id: barangSisaLama.id });
        return r;
    });
}
export type BarisGanti = { id: number; itemNo: string; namaSekarang: string | null; namaLama: string; namaBaru: string; alasan: string; status: StatusGanti; catatan: string; hasil: HasilGanti | null; dibuatNama: string; dibuatPada: string; disahkanNama: string | null; dijalankanNama: string | null;
    dijalankanPada: string | null; cek: { gudang: string; sisa: number; bersih: boolean; catatan: string; nama: string; pada: string }[]; terjual: number | null };
/** `terjual` = terjual sejak pengecekan terakhir (semua kemasan): petunjuk kapan perlu dicek lagi, bukan bukti kemasan lama habis. */
export const daftarGanti = () => baris<BarisGanti>(sql`
    SELECT g.id::int, g.item_no AS "itemNo", (SELECT i.name FROM item i WHERE i.id = g.item_id) AS "namaSekarang", g.nama_lama AS "namaLama", g.nama_baru AS "namaBaru", g.alasan, g.status, g.catatan, g.hasil, g.dibuat_nama AS "dibuatNama", to_json(g.dibuat_pada) AS "dibuatPada", g.disahkan_nama AS "disahkanNama",
        g.dijalankan_nama AS "dijalankanNama", to_json(g.dijalankan_pada) AS "dijalankanPada", coalesce(c.cek, '[]') AS cek,
        (SELECT sum(o.qty)::float8 FROM omzet_barang_hari o WHERE o.item_no = g.item_no AND o.tanggal > (c.akhir AT TIME ZONE 'Asia/Makassar')::date) AS terjual
    FROM barang_ganti_nama g LEFT JOIN LATERAL (SELECT json_agg(json_build_object('gudang', x.gudang, 'sisa', x.sisa::float8, 'bersih', x.bersih, 'catatan', x.catatan, 'nama', x.nama, 'pada', x.pada) ORDER BY x.gudang) AS cek, max(x.pada) AS akhir
        FROM (SELECT DISTINCT ON (upper(gudang)) * FROM barang_sisa_lama s WHERE s.ganti_id = g.id ORDER BY upper(gudang), s.id DESC) x) c ON true
    ORDER BY (g.status IN ('usulan', 'menunggu_stok', 'dijalankan', 'periksa')) DESC, g.id DESC LIMIT 200`);
const cekTerbaru = (x: Pick<Tx, "execute">, id: number) => baris<CekGudang>(sql`SELECT gudang, sisa::float8 AS sisa, bersih, pada FROM barang_sisa_lama WHERE ganti_id = ${id} ORDER BY id`, x);

/** Keadaan langsung dari Accurate untuk satu rencana: nama sekarang, stok per gudang, dan yang masih menahan. */
export async function keadaanGanti(id: number, buka: () => Promise<Pintu> = pintuAccurate, kini = new Date()) {
    const [g] = await db.select().from(G).where(eq(G.id, id));
    if (!g) return tolak(404, "TIDAK_ADA", "Rencana ganti nama tidak ditemukan.");
    try {
        const d = await (await buka()).rinci(g.itemId), stok = stokGudang(d);
        return { namaSekarang: String(d.name ?? ""), stok: stok?.filter((s) => s.jumlah !== 0) ?? null, ...syaratGanti(stok, await cekTerbaru(db, id), kini) };
    } catch (e) { return tolak(502, "ACCURATE_GAGAL", `Stok Accurate belum terbaca: ${sebabGalat(e)}`); }
}
/**
 * Menulis nama baru ke Accurate, tepat satu kali per klaim. Urutannya: baca (nama, stok) -> klaim di DB beserta pemeriksaan ulang cek gudang -> tulis -> baca ulang.
 * Yang menentukan hasil adalah bacaan ulang, bukan jawaban penulisannya. Selain "nama berubah dan kolom lain utuh" = `periksa`, diputus manusia; tidak pernah dikirim ulang sendiri.
 * Hasil hanya disimpan bila klaimnya masih milik panggilan ini, jadi jawaban yang terlambat tidak menimpa keputusan orang.
 */
export async function jalankanGanti(id: number, a: Aktor, buka: () => Promise<Pintu> = pintuAccurate, { otomatis = false, kini = new Date() } = {}): Promise<Tolak | { status: StatusGanti; pesan: string }> {
    const [g] = await db.select().from(G).where(eq(G.id, id));
    if (!g) return tolak(404, "TIDAK_ADA", "Rencana ganti nama tidak ditemukan.");
    if (g.status !== "menunggu_stok") return tolak(409, "STATUS_BERUBAH", "Rencana ini belum disetujui atau sudah dijalankan. Muat ulang dulu.");
    let pintu: Pintu, sebelum: Record<string, unknown>;
    try { pintu = await buka(); sebelum = await pintu.rinci(g.itemId); } catch (e) { return tolak(502, "ACCURATE_GAGAL", `Accurate belum terbaca, jadi tidak ada yang dikirim: ${sebabGalat(e)}`); }
    if (sebelum.no !== g.itemNo || sebelum.name !== g.namaLama) return tolak(409, "BARANG_BERUBAH", `Di Accurate barang ini sekarang bernama "${String(sebelum.name ?? "")}" (${String(sebelum.no ?? "")}). Batalkan rencana ini lalu ajukan yang baru.`);
    const stok = stokGudang(sebelum), isi = isiSimpan(sebelum, g.namaBaru);
    if (!isi) return tolak(502, "RINCIAN_KURANG", "Rincian barang dari Accurate tidak lengkap, jadi tidak ada yang dikirim.");
    const pada = new Date(), klaim = await db.transaction(async (tx) => {
        const [k] = await tx.select({ status: G.status }).from(G).where(eq(G.id, id)).for("update");
        if (k.status !== "menunggu_stok") return tolak(409, "STATUS_BERUBAH", "Rencana ini sedang dijalankan orang lain.");
        if (otomatis && await otomatisBerhenti(tx)) return tolak(409, "OTOMATIS_BERHENTI", "Ganti nama otomatis sedang berhenti.");
        const s = syaratGanti(stok, await cekTerbaru(tx, id), kini);
        if (!s.siap) return tolak(409, "BELUM_SIAP", `Belum bisa dijalankan. ${s.kurang.join("; ")}.`);
        await tx.update(G).set({ status: "dijalankan", hasil: null, dijalankanNama: a.nama, dijalankanPada: pada, diubahPada: pada }).where(eq(G.id, id));
        // Rincian utuh disimpan supaya pemeriksaan belakangan bisa membandingkan semua kolom walau bacaan ulangnya gagal.
        await catat(tx, "ganti_nama", String(id), "jalankan", a, { sebelum: sebelum, sesudah: isi });
        return null;
    });
    if (klaim) return klaim;
    const jawaban = await pintu.simpan(isi);
    const sesudah = await pintu.rinci(g.itemId).catch(() => null);
    const beda = sesudah ? bedaRincian(sebelum, sesudah) : [], berganti = sesudah?.name === g.namaBaru;
    const status: StatusGanti = berganti && !beda.length ? "selesai" : "periksa";
    const hasilnya = !sesudah ? "Hasilnya belum pasti: Accurate tidak terbaca sesudah nama dikirim." : !berganti ? `Nama di Accurate belum berubah (sekarang "${String(sesudah.name ?? "")}").`
        : beda.length ? `Nama sudah berubah, tetapi kolom lain ikut berubah: ${beda.join(", ")}.` : "Nama di Accurate sudah berubah dan kolom lain tetap sama.";
    const { tersimpan, pesan } = await db.transaction(async (tx) => {
        // Baris rencana dikunci lebih dulu supaya cek gudang yang masuk selagi menulis ikut terbaca dan disebut, bukan hilang diam-diam.
        await tx.select({ id: G.id }).from(G).where(eq(G.id, id)).for("update");
        const temuan = syaratGanti(stok, await cekTerbaru(tx, id), kini), pesan = hasilnya + (temuan.siap ? "" : ` Selagi dikirim ada temuan gudang: ${temuan.kurang.join("; ")}.`);
        const x = await tx.update(G).set({ status, hasil: { pesan, beda, jawaban, stok: stok ?? [], otomatis }, diubahPada: new Date() }).where(and(eq(G.id, id), eq(G.status, "dijalankan"), eq(G.dijalankanPada, pada))).returning({ id: G.id });
        if (berganti) await tx.update(item).set({ name: g.namaBaru, syncedAt: new Date() }).where(eq(item.id, g.itemId));
        // Nilai kolom yang ikut berubah disimpan supaya bisa dikembalikan dari catatan ini.
        await catat(tx, "ganti_nama", String(id), x.length ? status : "hasil_terlambat", a, { sebelum: Object.fromEntries(beda.map((k) => [k, sebelum[k] ?? null])), sesudah: Object.fromEntries(beda.map((k) => [k, sesudah?.[k] ?? null])), alasan: pesan });
        return { tersimpan: x.length > 0, pesan };
    });
    return tersimpan ? { status, pesan } : tolak(409, "HASIL_TERLAMBAT", `Rencana ini sudah diputus orang lain sebelum Accurate menjawab. ${pesan}`);
}
/** Rencana yang berhenti di tengah atau perlu diperiksa: bandingkan lagi dengan rincian sebelum ditulis. Nama baru dan kolom lain utuh = selesai; semuanya masih seperti semula = boleh diantre lagi; selain itu tetap `periksa`. */
export async function periksaLagi(id: number, a: Aktor, buka: () => Promise<Pintu> = pintuAccurate, kini = new Date()): Promise<Tolak | { status: StatusGanti; pesan: string }> {
    const [g] = await db.select().from(G).where(eq(G.id, id));
    if (!g) return tolak(404, "TIDAK_ADA", "Rencana ganti nama tidak ditemukan.");
    if (g.status !== "periksa" && g.status !== "dijalankan") return tolak(409, "STATUS_BERUBAH", "Rencana ini tidak sedang menunggu pemeriksaan.");
    const tunggu = belumDijawab(g, kini);
    if (g.status === "dijalankan" && tunggu) return tolak(409, "STATUS_BERUBAH", `Masih dijalankan. ${TUNGGU_DULU}.`);
    let d: Record<string, unknown> | null = null;
    // Klaim yang terputus tetap dipindah ke `periksa` walau Accurate gagal dibaca, supaya selalu ada jalan keluarnya (misalnya barangnya sudah dihapus).
    try { d = await (await buka()).rinci(g.itemId); } catch (e) { if (g.status === "periksa") return tolak(502, "ACCURATE_GAGAL", `Accurate belum terbaca: ${sebabGalat(e)}`); }
    const [awal] = await baris<{ sebelum: Record<string, unknown> }>(sql`SELECT sebelum FROM barang_log WHERE bagian = 'ganti_nama' AND kunci = ${String(id)} AND aksi = 'jalankan' ORDER BY id DESC LIMIT 1`);
    const nama = String(d?.name ?? ""), beda = awal && d ? bedaRincian(awal.sebelum, d) : [], utuh = Boolean(awal && d) && !beda.length;
    const status: StatusGanti = utuh && nama === g.namaBaru ? "selesai" : utuh && nama === g.namaLama && g.status === "periksa" && !tunggu ? "menunggu_stok" : "periksa";
    const pesan = !d ? "Pengirimannya terputus dan Accurate belum terbaca." : status === "selesai" ? "Nama di Accurate sudah berubah dan kolom lain tetap sama." : status === "menunggu_stok" ? "Nama di Accurate masih yang lama. Rencana kembali menunggu dan bisa dijalankan lagi."
        : `Nama di Accurate sekarang "${nama}".${beda.length ? ` Kolom lain yang berbeda dari sebelumnya: ${beda.join(", ")}.` : ""}${tunggu && nama === g.namaLama ? ` ${TUNGGU_DULU}, lalu periksa lagi.` : ""}`;
    // Bacaan yang lambat tidak boleh menilai klaim yang lebih baru, jadi klaimnya harus masih yang sama.
    const [ubah] = await db.transaction(async (tx) => {
        const x = await tx.update(G).set({ status, hasil: { ...(g.hasil ?? { jawaban: "", stok: [], otomatis: false }), beda, pesan }, diubahPada: kini }).where(and(eq(G.id, id), eq(G.status, g.status), eq(G.dijalankanPada, g.dijalankanPada!))).returning({ id: G.id });
        if (x.length && nama) await tx.update(item).set({ name: nama, syncedAt: new Date() }).where(eq(item.id, g.itemId));
        if (x.length) await catat(tx, "ganti_nama", String(id), "periksa_lagi", a, { sebelum: { status: g.status }, sesudah: { status, nama }, alasan: pesan });
        return x;
    });
    return ubah ? { status, pesan } : tolak(409, "STATUS_BERUBAH", "Status rencana ini sudah berubah. Muat ulang dulu.");
}
/** Sakelar mati, atau ada rencana yang sedang dijalankan / perlu diperiksa. Dibaca ulang tepat sebelum setiap kiriman otomatis. */
const otomatisBerhenti = async (x: Pick<Tx, "select"> = db) => !await otomatisNyala(x) || (await x.select({ id: G.id }).from(G).where(inArray(G.status, ["dijalankan", "periksa"])).limit(1)).length > 0;
/** Sapuan otomatis (Q160B), hanya bila dinyalakan. Berhenti selama ada satu saja yang perlu diperiksa, dan paling banyak lima barang per putaran. */
const diJam = (kini: Date) => { const jam = (kini.getUTCHours() + 8) % 24; return jam >= 7 && jam <= 20; };
export async function putaranGantiNama(buka: () => Promise<Pintu> = pintuAccurate, kini = new Date(), salah: (sebab: string) => void = () => {}): Promise<number> {
    if (!diJam(kini) || await otomatisBerhenti()) return 0;
    let n = 0;
    for (const g of await db.select({ id: G.id }).from(G).where(eq(G.status, "menunggu_stok")).orderBy(G.id)) {
        if (n >= 5 || await otomatisBerhenti()) break;
        // Saringan tanpa Accurate: cek gudangnya sendiri belum beres (stok kosong dipakai sebagai pengganti sementara).
        if (!syaratGanti([], await cekTerbaru(db, g.id), kini).siap) continue;
        const h = await jalankanGanti(g.id, { id: "sistem", nama: "Sistem" }, buka, { otomatis: true, kini });
        if (!("galat" in h)) n++;
        // Belum siap, sudah diambil orang lain, atau sakelarnya dimatikan bukan kegagalan.
        else if (!["BELUM_SIAP", "STATUS_BERUBAH", "OTOMATIS_BERHENTI"].includes(h.galat.kode ?? "")) salah(h.galat.error);
        if ("galat" in h && h.galat.kode === "HASIL_TERLAMBAT") break;
    }
    return n;
}
const putar = pelangkah("pusat-barang");
/** Untuk layar Pekerjaan Otomatis. Rencana yang hasilnya belum pasti, atau berhenti di tengah jalan lebih dari 15 menit, menghentikan sapuan, jadi tetap disebut gagal sampai diperiksa orang. */
export async function jadwalGantiNama(buka: () => Promise<Pintu> = pintuAccurate, kini = new Date()): Promise<HasilPutaran> {
    if (!await otomatisNyala()) return "mati";
    const { salah, baik, hasil } = putar(), sebab: string[] = [];
    await putaranGantiNama(buka, kini, (t) => sebab.push(t));
    if (sebab.length) salah("ganti nama barang", sebab.join("; ")); else if (diJam(kini)) baik("ganti nama barang");
    if ((await db.select({ id: G.id }).from(G).where(or(eq(G.status, "periksa"), and(eq(G.status, "dijalankan"), lt(G.dijalankanPada, new Date(kini.getTime() - 15 * 60_000))))).limit(1)).length) salah("hasil yang perlu diperiksa di Pusat Barang"); else baik("hasil yang perlu diperiksa di Pusat Barang");
    return hasil();
}
const w = globalThis as unknown as { __jadwalGantiNama?: ReturnType<typeof setInterval>; __gantiNamaJalan?: boolean };
export function mulaiJadwalGantiNama() {
    if (w.__jadwalGantiNama) return;
    w.__jadwalGantiNama = setInterval(() => {
        if (w.__gantiNamaJalan) return;
        w.__gantiNamaJalan = true;
        void terjadwal("barang", () => jadwalGantiNama()).catch((e) => console.error("[pusat-barang] ganti nama otomatis gagal", sebabGalat(e))).finally(() => { w.__gantiNamaJalan = false; });
    }, 30 * 60_000);
    w.__jadwalGantiNama.unref?.();
}

// ---- katalog dan hubungan
export type HasilImpor = { barang: number; barangTakDikenal: number; hubungan: number; tetap: number };
/** Usulan diperbarui; yang sudah disahkan atau ditolak BD tidak ditimpa berkas. */
export async function imporKatalog(k: IsiKatalog, a: Aktor): Promise<HasilImpor> {
    return db.transaction(async (tx) => {
        const [b] = await baris<{ masuk: number; asing: number }>(sql`WITH x AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(k.barang)}::jsonb) AS r("itemNo" text, principal text, merek text, kategori text, subkategori text, jenis text, atribut text, kanal text)),
            t AS (INSERT INTO barang_katalog (item_no, principal, merek, kategori, subkategori, jenis, atribut, kanal, diubah_nama)
                SELECT x."itemNo", x.principal, x.merek, x.kategori, x.subkategori, x.jenis, x.atribut, x.kanal, ${a.nama} FROM x WHERE EXISTS (SELECT 1 FROM item i WHERE i.no = x."itemNo")
                ON CONFLICT (item_no) DO UPDATE SET principal = excluded.principal, merek = excluded.merek, kategori = excluded.kategori, subkategori = excluded.subkategori, jenis = excluded.jenis, atribut = excluded.atribut,
                    kanal = excluded.kanal, diubah_nama = excluded.diubah_nama, diubah_pada = now() WHERE barang_katalog.status = 'usulan' RETURNING 1)
            SELECT (SELECT count(*) FROM t)::int AS masuk, (SELECT count(*) FROM x WHERE NOT EXISTS (SELECT 1 FROM item i WHERE i.no = x."itemNo"))::int AS asing`, tx);
        const r = await baris<{ id: number }>(sql`INSERT INTO barang_relasi (principal_asal, jenis_asal, principal_tujuan, jenis_tujuan, hubungan, alasan)
            SELECT "principalAsal", "jenisAsal", "principalTujuan", "jenisTujuan", hubungan, alasan
            FROM jsonb_to_recordset(${JSON.stringify(k.hubungan)}::jsonb) AS r("principalAsal" text, "jenisAsal" text, "principalTujuan" text, "jenisTujuan" text, hubungan text, alasan text)
            ON CONFLICT ON CONSTRAINT uq_barang_relasi DO UPDATE SET alasan = excluded.alasan WHERE barang_relasi.status = 'usulan' RETURNING id`, tx);
        const hasil = { barang: b.masuk, barangTakDikenal: b.asing, hubungan: r.length, tetap: k.barang.length - b.masuk - b.asing + k.hubungan.length - r.length };
        await catat(tx, "katalog", "impor", "impor", a, { sesudah: hasil });
        return hasil;
    });
}
export type Kelompok = { principal: string; jenis: string; kategori: string; kanal: string; barang: number; usulan: number; ditolak: number; contoh: string };
export const daftarKelompok = () => baris<Kelompok>(sql`SELECT k.principal, k.jenis, max(k.kategori) AS kategori, max(k.kanal) AS kanal, count(*)::int AS barang, count(*) FILTER (WHERE k.status = 'usulan')::int AS usulan,
    count(*) FILTER (WHERE k.status = 'ditolak')::int AS ditolak, min(i.name) AS contoh FROM barang_katalog k JOIN item i ON i.no = k.item_no AND NOT i.suspended GROUP BY 1, 2 ORDER BY 1, 2`);
export type Relasi = { id: number; principalAsal: string; jenisAsal: string; principalTujuan: string; jenisTujuan: string; hubungan: "pelengkap" | "pengganti" | "kategori_sama"; alasan: string; status: StatusUsulan; catatan: string; diputusNama: string | null; barangAsal: number; barangTujuan: number };
export const daftarRelasi = () => baris<Relasi>(sql`WITH n AS (SELECT k.principal, k.jenis, count(*)::int AS n FROM barang_katalog k JOIN item i ON i.no = k.item_no AND NOT i.suspended WHERE k.status <> 'ditolak' GROUP BY 1, 2)
    SELECT r.id::int, r.principal_asal AS "principalAsal", r.jenis_asal AS "jenisAsal", r.principal_tujuan AS "principalTujuan", r.jenis_tujuan AS "jenisTujuan", r.hubungan, r.alasan, r.status, r.catatan, r.diputus_nama AS "diputusNama",
        coalesce(a.n, 0) AS "barangAsal", coalesce(t.n, 0) AS "barangTujuan"
    FROM barang_relasi r LEFT JOIN n a ON a.principal = r.principal_asal AND a.jenis = r.jenis_asal LEFT JOIN n t ON t.principal = r.principal_tujuan AND t.jenis = r.jenis_tujuan
    ORDER BY (r.status = 'usulan') DESC, r.principal_asal, r.jenis_asal, r.principal_tujuan, r.jenis_tujuan`);
const PUTUS_BD = ["sah", "ditolak", "usulan"];
export async function putusKelompok(p: { principal: string; jenis: string; keputusan: string; catatan: string }, a: Aktor): Promise<Tolak | { jumlah: number }> {
    if (!PUTUS_BD.includes(p.keputusan)) return tolak(400, "KEPUTUSAN_SALAH", "Keputusan tidak dikenal.");
    if (p.keputusan !== "sah" && !cukup(p.catatan)) return alasanKurang;
    return db.transaction(async (tx) => {
        const r = await baris(sql`UPDATE barang_katalog SET status = ${p.keputusan}, diubah_nama = ${a.nama}, diubah_pada = now() WHERE principal = ${p.principal} AND jenis = ${p.jenis} AND status <> ${p.keputusan} RETURNING item_no`, tx);
        if (r.length) await catat(tx, "katalog", `${p.principal}|${p.jenis}`, p.keputusan, a, { sesudah: { barang: r.length }, alasan: teks(p.catatan, 500) });
        return { jumlah: r.length };
    });
}
export async function putusRelasi(p: { id: number[]; keputusan: string; catatan: string }, a: Aktor): Promise<Tolak | { jumlah: number }> {
    if (!PUTUS_BD.includes(p.keputusan)) return tolak(400, "KEPUTUSAN_SALAH", "Keputusan tidak dikenal.");
    if (!p.id.length || p.id.length > 200 || !p.id.every(Number.isSafeInteger)) return tolak(400, "ISI_KURANG", "Pilih 1 sampai 200 hubungan.");
    if (p.keputusan !== "sah" && !cukup(p.catatan)) return alasanKurang;
    return db.transaction(async (tx) => {
        const r = await baris<{ id: number; lama: string }>(sql`WITH l AS (SELECT id, status FROM barang_relasi WHERE id = ANY(${sql.param(p.id)}::bigint[]) AND status <> ${p.keputusan} ORDER BY id FOR UPDATE)
            UPDATE barang_relasi r SET status = ${p.keputusan}, catatan = ${teks(p.catatan, 500)}, diputus_nama = ${a.nama}, diputus_pada = now() FROM l WHERE r.id = l.id RETURNING r.id::int, l.status AS lama`, tx);
        if (r.length) await catat(tx, "relasi", r.map((x) => x.id).join(",").slice(0, 200), p.keputusan, a, { sebelum: r, alasan: teks(p.catatan, 500) });
        return { jumlah: r.length };
    });
}

export type Ringkasan = Record<"mapping" | "asing" | "sementara" | "kemasan" | "ganti" | "relasi" | "tanpaKatalog" | "berbarcode" | "barang", number>;
export async function ringkasan(): Promise<Ringkasan> {
    const [r] = await baris<Ringkasan>(sql`SELECT (SELECT count(*) FROM principal_mapping m LEFT JOIN item i ON i.no = m.target_code WHERE m.kind = 'item' AND (i.no IS NULL OR i.suspended))::int AS mapping,
        (SELECT count(*) FROM barang_sementara WHERE status = 'menunggu')::int AS sementara, (SELECT count(*) FROM barang_kemasan WHERE status = 'usulan')::int AS kemasan,
        (SELECT count(*) FROM barang_ganti_nama WHERE status IN ('usulan', 'menunggu_stok', 'dijalankan', 'periksa'))::int AS ganti, (SELECT count(*) FROM barang_relasi WHERE status = 'usulan')::int AS relasi,
        count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM barang_katalog k WHERE k.item_no = item.no))::int AS "tanpaKatalog", count(*) FILTER (WHERE upc_no <> '')::int AS berbarcode, count(*)::int AS barang FROM item WHERE NOT suspended`);
    return { ...r, asing: (await kodeAsing()).length };
}
