/*
 * Tujuan: Surat retur barang (SRB) di Postgres (owner Q983, Q1016, Q1077-Q1079, Q106): menelusuri faktur asal, menerbitkan izin ambil per toko dan divisi, mencatat pengambilan bertahap,
 *   pemeriksaan gudang, lalu nomor retur Accurate yang dibuat orang. Status barang terpisah dari pencatatan di Accurate.
 * Caller: app/api/retur/route.ts, app/api/pengiriman/hasil, app/api/form-kontrol/pengiriman. Uji: ../pengiriman/pengiriman-pg.test.ts.
 * Dependensi: ./aturan, lib/pengiriman/db (catat, Aktor, Tolak), lib/form-kontrol/{db,peluang-db,luring,saran-stok}, lib/retur-divisi.
 * Main Functions: antreanRetur, daftarSrb, telusurRetur, terbitSrb, ubahSrb, ambilRetur, periksaAmbil, catatReturAccurate, returToko, hitungRetur.
 * Side Effects: tulis srb, srb_ambil, retur_kunjungan.srb_id, kontrol_audit_log. Tidak memanggil dan tidak mengubah Accurate; sales_invoice dan sales_return hanya dibaca.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { kirimPerjalanan, returKunjungan, srb, srbAmbil } from "@/db/schema";
import { pelangganCabang } from "@/lib/form-kontrol/db";
import { waktuFoto } from "@/lib/form-kontrol/luring";
import { kodeDasar, kunciPrincipal } from "@/lib/form-kontrol/peluang-db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { catat, type Aktor, type Tolak } from "@/lib/pengiriman/db";
import { IZIN_KIRIM } from "@/lib/pengiriman/aturan";
import { divisiRetur } from "@/lib/retur-divisi";
import { HARI_BERLAKU, HARI_BERLAKU_MAKS, LABEL_PERIKSA, sisaAmbil, tahapRetur, tuntas, type HasilPeriksaRetur, type IsianAmbil, type KondisiAmbil, type StatusSrb } from "./aturan";

const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const R = returKunjungan, S = srb, M = srbAmbil;
const TIDAK_ADA = tolak(404, "TIDAK_ADA", "SRB ini tidak ditemukan. Muat ulang layar.");
const baris = async <T>(q: ReturnType<typeof sql>, x: Pick<typeof db, "execute"> = db) => (await x.execute(q)).rows as T[];
const teks = (v: string, n: number) => v.replace(/\s+/g, " ").trim().slice(0, n);
/** null = semua divisi (Admin, petugas pengiriman); selain itu hanya Sales dalam cakupannya. */
type Cakupan = string[] | null;
const dalam = (kolom: ReturnType<typeof sql>, kode: Cakupan) => (kode === null ? sql`true` : sql`${kolom} = ANY(${sql.param(kode)}::text[])`);

/** Permintaan yang menunggu putusan, dan yang disetujui tetapi belum masuk SRB. */
export async function antreanRetur(kode: Cakupan) {
    if (kode?.length === 0) return [];
    return db.select().from(R).where(and(kode === null ? undefined : inArray(R.salesCode, kode), sql`(${R.status} = 'diajukan' OR (${R.status} IN ('disetujui', 'sebagian') AND ${R.srbId} IS NULL))`)).orderBy(sql`(${R.status} = 'diajukan') DESC`, R.dibuatPada).limit(500);
}

export type AmbilSrb = { id: number; jumlah: number; kondisi: KondisiAmbil; catatan: string | null; foto: string; nama: string; pada: string; perjalananId: number | null; periksaHasil: HasilPeriksaRetur | null; periksaJumlah: number | null; periksaCatatan: string | null; periksaNama: string | null; periksaPada: string | null };
export type BarisSrb = { returId: string; kode: string; nama: string; satuan: string; kondisi: string; jumlahDisetujui: number; fakturAsal: string | null; ambil: AmbilSrb[] };
export type SrbRinci = { id: number; nomor: string; custCode: string; customerNo: string; toko: string; principle: string; salesCode: string; berlakuSampai: string; status: StatusSrb; alasan: string | null; perjalananId: number | null; driver: string | null; returAccurate: string | null;
    dibuatNama: string; dibuatPada: string; baris: BarisSrb[] };
const JAM = (k: ReturnType<typeof sql>) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const KOLOM_SRB = sql`s.id::float8 AS id, s.nomor, s.cust_code AS "custCode", s.customer_no AS "customerNo", s.toko, s.principle, s.sales_code AS "salesCode", s.berlaku_sampai::text AS "berlakuSampai", s.status, s.alasan, s.perjalanan_id::float8 AS "perjalananId",
    (SELECT p.driver_nama FROM kirim_perjalanan p WHERE p.id = s.perjalanan_id) AS driver, s.retur_accurate AS "returAccurate", s.dibuat_nama AS "dibuatNama", ${JAM(sql`s.dibuat_pada`)} AS "dibuatPada",
    coalesce((SELECT jsonb_agg(jsonb_build_object('returId', r.id, 'kode', r.kode_barang, 'nama', r.nama_barang, 'satuan', r.satuan, 'kondisi', r.kondisi, 'jumlahDisetujui', r.jumlah_disetujui::float8, 'fakturAsal', r.faktur_asal,
        'ambil', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'jumlah', m.jumlah::float8, 'kondisi', m.kondisi, 'catatan', m.catatan, 'foto', m.foto, 'nama', m.nama, 'pada', ${JAM(sql`m.kejadian_pada`)}, 'perjalananId', m.perjalanan_id,
            'periksaHasil', m.periksa_hasil, 'periksaJumlah', m.periksa_jumlah::float8, 'periksaCatatan', m.periksa_catatan, 'periksaNama', m.periksa_nama, 'periksaPada', ${JAM(sql`m.periksa_pada`)}) ORDER BY m.id)
            FROM srb_ambil m WHERE m.srb_id = s.id AND m.retur_id = r.id), '[]'::jsonb)) ORDER BY r.nama_barang) FROM retur_kunjungan r WHERE r.srb_id = s.id), '[]'::jsonb) AS baris`;
/** Yang belum selesai sampai Accurate, lalu yang selesai atau dibatalkan 30 hari terakhir. */
export const daftarSrb = (kode: Cakupan, hariIni: string) => baris<SrbRinci>(sql`SELECT ${KOLOM_SRB} FROM srb s WHERE ${dalam(sql`s.sales_code`, kode)}
    AND (s.status = 'terbit' OR (s.status = 'selesai' AND s.retur_accurate IS NULL AND EXISTS (SELECT 1 FROM srb_ambil m WHERE m.srb_id = s.id)) OR s.selesai_pada >= ${tambahHari(hariIni, -30)}::date)
    ORDER BY (s.status = 'terbit') DESC, s.berlaku_sampai, s.nomor LIMIT 500`);
export const bacaSrb = async (id: number, kode: Cakupan): Promise<SrbRinci | null> => (await baris<SrbRinci>(sql`SELECT ${KOLOM_SRB} FROM srb s WHERE s.id = ${id} AND ${dalam(sql`s.sales_code`, kode)}`))[0] ?? null;

export type Telusur = {
    /** Nama barang ini sekarang, nama lamanya, dan nama kemasan lain yang sudah disahkan. */
    nama: string[]; toko: { customerNo: string; nama: string; divisi: string }[];
    faktur: { nomor: string; tanggal: string; customerNo: string; divisi: string; nama: string; satuan: string; jumlah: number; diretur: number }[]; belumTerbaca: number;
    retur: { nomor: string; tanggal: string; divisi: string; nama: string; satuan: string; jumlah: number }[]; permintaan: { tanggal: string; jumlah: number; satuan: string; status: string; nomor: string | null }[];
};
const HARI_TELUSUR = 365;
const TGL = (k: ReturnType<typeof sql>) => sql`to_date(${k}, 'DD/MM/YYYY')`;
/**
 * Bahan Admin mencari faktur asal (Q1077): faktur barang itu di semua kode toko yang sama, termasuk divisi lain, dan nama kemasan lamanya. Sisa yang bisa diretur =
 * jumlah faktur dikurangi jumlah yang sudah diretur menurut Accurate. Tidak ada faktur yang ditebak: Admin yang memilih.
 */
export async function telusurRetur(id: string, kode: Cakupan, hariIni: string): Promise<Tolak | Telusur> {
    const [r] = await db.select().from(R).where(and(eq(R.id, id), kode === null ? undefined : inArray(R.salesCode, kode.length ? kode : ["-"])));
    if (!r) return tolak(404, "RETUR_TIDAK_ADA", "Permintaan retur tidak ditemukan.");
    const dari = tambahHari(hariIni, -HARI_TELUSUR), [dasar] = await baris<{ d: string }>(sql`SELECT ${kodeDasar(sql`upper(btrim(${r.custCode}::text))`)} AS d`);
    const [toko, nama] = await Promise.all([
        // Kode divisi memakai indeks kode dasar; kode tanpa akhiran divisi dicari langsung. Akun terbatas hanya melihat divisi permintaannya sendiri.
        baris<Telusur["toko"][number]>(sql`SELECT c."customerNo" AS "customerNo", c.name AS nama, coalesce(c.branch_name, '') AS divisi FROM customer c WHERE (regexp_replace(upper(btrim(c."customerNo")), '-[^-]+$', '') = ${dasar.d} OR c."customerNo" = ${dasar.d})
            AND ${kode === null ? sql`true` : sql`${kunciPrincipal(sql`c.branch_name`)} = ${kunciPrincipal(sql`${r.principle}::text`)}`} ORDER BY c."customerNo" LIMIT 60`),
        baris<{ nama: string }>(sql`SELECT DISTINCT x.nama FROM (SELECT name AS nama FROM item WHERE no = ${r.kodeBarang} UNION ALL SELECT nama_lama FROM barang_ganti_nama WHERE item_no = ${r.kodeBarang} AND status <> 'ditolak'
            UNION ALL SELECT nama FROM barang_kemasan WHERE item_no = ${r.kodeBarang} AND status = 'sah') x WHERE btrim(x.nama) <> '' LIMIT 10`),
    ]);
    const nos = sql`${sql.param(toko.map((t) => t.customerNo))}::text[]`;
    const [faktur, belum, retur, permintaan] = await Promise.all([
        // ponytail: hanya hari yang memuat barang itu menurut omzet harian, jadi rincian JSON yang dibuka sedikit.
        baris<Telusur["faktur"][number]>(sql`WITH h AS MATERIALIZED (SELECT DISTINCT customer_no, to_char(tanggal, 'DD/MM/YYYY') AS t FROM omzet_barang_hari WHERE customer_no = ANY(${nos}) AND item_no = ${r.kodeBarang} AND tanggal BETWEEN ${dari}::date AND ${hariIni}::date)
            SELECT f.number AS nomor, to_char(${TGL(sql`f.trans_date`)}, 'YYYY-MM-DD') AS tanggal, f.customer_no AS "customerNo", coalesce(f.cabang_faktur, '') AS divisi, coalesce(nullif(d.x ->> 'detailName', ''), d.x #>> '{item,name}', '') AS nama,
                coalesce(d.x #>> '{itemUnit,name}', '') AS satuan, (d.x ->> 'quantity')::float8 AS jumlah, coalesce((d.x ->> 'returnQuantity')::float8, 0) AS diretur
            FROM h JOIN sales_invoice f ON f.customer_no = h.customer_no AND f.trans_date = h.t AND f.number LIKE 'INV%'
            CROSS JOIN LATERAL jsonb_array_elements(CASE jsonb_typeof((f.raw_data #>> '{}')::jsonb -> 'detailItem') WHEN 'array' THEN (f.raw_data #>> '{}')::jsonb -> 'detailItem' ELSE '[]' END) d(x)
            WHERE d.x #>> '{item,no}' = ${r.kodeBarang} ORDER BY 2 DESC, 1 DESC LIMIT 40`),
        baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM sales_invoice f WHERE f.customer_no = ANY(${nos}) AND f.number LIKE 'INV%' AND f.jumlah_item IS NULL AND ${TGL(sql`f.trans_date`)} >= ${dari}::date`),
        baris<Telusur["retur"][number]>(sql`SELECT f.number AS nomor, to_char(${TGL(sql`f.trans_date`)}, 'YYYY-MM-DD') AS tanggal, coalesce(${divisiRetur(sql`f.number`)}, '') AS divisi, coalesce(nullif(d.x ->> 'detailName', ''), d.x #>> '{item,name}', '') AS nama, coalesce(d.x #>> '{itemUnit,name}', '') AS satuan, (d.x ->> 'quantity')::float8 AS jumlah
            FROM sales_return f CROSS JOIN LATERAL jsonb_array_elements(CASE jsonb_typeof((f.raw_data #>> '{}')::jsonb -> 'detailItem') WHEN 'array' THEN (f.raw_data #>> '{}')::jsonb -> 'detailItem' ELSE '[]' END) d(x)
            WHERE f.customer_no = ANY(${nos}) AND d.x #>> '{item,no}' = ${r.kodeBarang} AND ${TGL(sql`f.trans_date`)} >= ${dari}::date
                AND ${kode === null ? sql`true` : sql`${divisiRetur(sql`f.number`)} = ${kunciPrincipal(sql`${r.principle}::text`)}`} ORDER BY 2 DESC LIMIT 20`),
        baris<Telusur["permintaan"][number]>(sql`SELECT x.tanggal, coalesce(x.jumlah_disetujui, x.jumlah)::float8 AS jumlah, x.satuan, x.status, (SELECT s.nomor FROM srb s WHERE s.id = x.srb_id) AS nomor FROM retur_kunjungan x WHERE x.id <> ${r.id} AND x.cust_code = ${r.custCode} AND x.kode_barang = ${r.kodeBarang}
            AND x.status <> 'dibatalkan' AND x.tanggal >= ${dari} AND ${dalam(sql`x.sales_code`, kode)} ORDER BY x.tanggal DESC LIMIT 20`),
    ]);
    return { nama: nama.map((x) => x.nama), toko, faktur, belumTerbaca: belum[0].n, retur, permintaan };
}

/** Satu SRB = satu toko, satu divisi, satu Sales. Barang di luar SRB butuh permintaan baru (Q1078). */
export async function terbitSrb(returIds: readonly string[], sampai: string | null, a: Aktor, hariIni: string): Promise<Tolak | { id: number; nomor: string }> {
    const ids = [...new Set(returIds)], berlaku = sampai ?? tambahHari(hariIni, HARI_BERLAKU);
    if (!ids.length || ids.length > 100) return tolak(400, "INPUT_SALAH", "Pilih barang retur yang akan diterbitkan SRB-nya.");
    const g = tanggalSah(berlaku, hariIni);
    if (g) return g;
    const [awal] = await db.select().from(R).where(eq(R.id, ids[0]));
    const pel = awal && (await pelangganCabang([awal.custCode], awal.principle))(awal.custCode);
    if (!awal || !pel) return tolak(409, "PELANGGAN_TIDAK_ADA", "Toko ini belum terbaca sebagai pelanggan aktif di divisi itu, jadi SRB belum bisa diterbitkan.");
    return db.transaction(async (tx) => {
        const r = await tx.select().from(R).where(inArray(R.id, ids)).orderBy(R.id).for("update");
        if (r.length !== ids.length || r.some((x) => !["disetujui", "sebagian"].includes(x.status) || x.srbId !== null)) return tolak(409, "SUDAH_BERUBAH", "Sebagian barang belum disetujui atau sudah masuk SRB lain. Muat ulang daftarnya.");
        if (r.some((x) => x.custCode !== awal.custCode || x.principle !== awal.principle || x.salesCode !== awal.salesCode)) return tolak(400, "BEDA_TOKO", "Satu SRB hanya untuk satu toko, satu divisi, dan satu Sales.");
        const awalan = `SRB/${hariIni.slice(2, 4)}${hariIni.slice(5, 7)}/`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('srb'), hashtext(${awalan}))`);
        const [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substr(nomor, ${awalan.length + 1})::int), 0) + 1 AS n FROM srb WHERE nomor LIKE ${`${awalan}%`}`, tx);
        const [s] = await tx.insert(S).values({ nomor: `${awalan}${String(n).padStart(5, "0")}`, custCode: awal.custCode, customerNo: pel.customerNo, toko: awal.custName, principle: awal.principle, salesCode: awal.salesCode, berlakuSampai: berlaku, dibuatOleh: a.id, dibuatNama: a.nama }).returning({ id: S.id, nomor: S.nomor });
        await tx.update(R).set({ srbId: s.id }).where(inArray(R.id, ids));
        await catat(tx, "srb", s.id, "terbit", a, { nomor: s.nomor, berlaku, retur: r.map((x) => ({ id: x.id, barang: x.kodeBarang, jumlah: x.jumlahDisetujui })) });
        return s;
    });
}
const tanggalSah = (t: string, hariIni: string): Tolak | null => (/^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && t >= hariIni && t <= tambahHari(hariIni, HARI_BERLAKU_MAKS) ? null : tolak(400, "TANGGAL_TIDAK_SAH", `Masa berlaku harus hari ini sampai ${HARI_BERLAKU_MAKS} hari ke depan.`));

const isiSrb = async (tx: Tx, id: number) => {
    const r = await tx.select({ id: R.id, nama: R.namaBarang, jumlahDisetujui: R.jumlahDisetujui }).from(R).where(eq(R.srbId, id)), m = await tx.select().from(M).where(eq(M.srbId, id));
    return r.map((x) => ({ ...x, ambil: m.filter((y) => y.returId === x.id) }));
};
export type UbahSrb = { aksi: "batal" | "tutup" | "perpanjang"; alasan: string; sampai: string };
/** Batal = belum ada yang diambil, barangnya bisa diterbitkan lagi. Tutup = sebagian sudah diambil dan sisanya tidak jadi; perjalanan yang belum mengambil apa pun darinya tidak membawanya lagi. Perpanjang = tanggal baru (Q1078). */
export async function ubahSrb(id: number, u: UbahSrb, a: Aktor, hariIni: string, kini = new Date()): Promise<Tolak | { id: number }> {
    const alasan = teks(u.alasan, 300);
    if (u.aksi !== "perpanjang" && alasan.length < 5) return tolak(400, "ALASAN_KOSONG", "Tulis alasannya (minimal 5 huruf).");
    const g = u.aksi === "perpanjang" ? tanggalSah(u.sampai, hariIni) : null;
    if (g) return g;
    return db.transaction(async (tx) => {
        const [s] = await tx.select().from(S).where(eq(S.id, id)).for("update");
        if (!s) return TIDAK_ADA;
        if (s.status !== "terbit") return tolak(409, "SUDAH_SELESAI", "SRB ini sudah selesai atau dibatalkan. Muat ulang layar.");
        const isi = await isiSrb(tx, id), diambil = isi.some((b) => b.ambil.length > 0);
        if (u.aksi === "batal" && diambil) return tolak(409, "SUDAH_DIAMBIL", "Sebagian barangnya sudah diambil. Pakai Tutup sisa.");
        if (u.aksi === "tutup" && !diambil) return tolak(409, "BELUM_DIAMBIL", "Belum ada barang yang diambil. Pakai Batalkan.");
        if (u.aksi === "tutup" && isi.some((b) => b.ambil.some((x) => !x.periksaPada))) return tolak(409, "BELUM_DIPERIKSA", "Gudang belum memeriksa semua barang yang sudah diambil.");
        if (u.aksi === "batal") await tx.update(R).set({ srbId: null }).where(eq(R.srbId, id));
        await tx.update(S).set(u.aksi === "perpanjang" ? { berlakuSampai: u.sampai } : { status: u.aksi === "batal" ? "dibatalkan" : "selesai", alasan, selesaiNama: a.nama, selesaiPada: kini, ...(u.aksi === "batal" || !isi.some((b) => b.ambil.some((x) => x.perjalananId === s.perjalananId)) ? { perjalananId: null } : {}) }).where(eq(S.id, id));
        await catat(tx, "srb", id, u.aksi, a, { nomor: s.nomor, sebelum: s.berlakuSampai, ...(u.aksi === "perpanjang" ? { sampai: u.sampai } : { alasan, barang: isi.map((b) => b.id) }) });
        return { id };
    });
}

/** Pengambilan di toko oleh driver perjalanan itu (atau dicatatkan petugas). Totalnya tidak pernah melebihi jumlah yang disetujui, juga saat dua kiriman datang bersamaan. */
export async function ambilRetur(isi: IsianAmbil, foto: string, a: Aktor, hariIni: string, kini = new Date()): Promise<Tolak | { id: number; ulang: boolean }> {
    return db.transaction(async (tx) => {
        const [letak] = await tx.select({ p: S.perjalananId }).from(S).where(eq(S.id, isi.srbId)), pid = letak?.p ?? null;
        const [p] = pid === null ? [] : await tx.select().from(kirimPerjalanan).where(eq(kirimPerjalanan.id, pid)).for("update"), [s] = await tx.select().from(S).where(eq(S.id, isi.srbId)).for("update"), atur = a.izin.has(IZIN_KIRIM.atur);
        const [sama] = await tx.select({ oleh: M.oleh }).from(M).where(and(eq(M.kiriman, isi.kiriman), eq(M.srbId, isi.srbId))).limit(1);
        if (sama && (sama.oleh === a.id || atur)) return { id: isi.srbId, ulang: true };
        if (!s || (p?.driverId !== a.id && !atur)) {
            // SRB-nya sudah dilepas dari perjalanan driver ini sebelum laporannya sampai: katakan apa yang harus dilakukan dengan barangnya.
            const [milik] = s && isi.perjalananId !== null ? await tx.select({ id: kirimPerjalanan.id }).from(kirimPerjalanan).where(and(eq(kirimPerjalanan.id, isi.perjalananId), eq(kirimPerjalanan.driverId, a.id))) : [];
            return milik ? tolak(409, "TIDAK_DI_PERJALANAN", "SRB ini sudah dilepas dari perjalanan Anda, jadi laporannya tidak tercatat. Bila barangnya sudah Anda ambil, serahkan ke gudang dan hubungi petugas distribusi.") : TIDAK_ADA;
        }
        if (s.status !== "terbit") return tolak(409, "SUDAH_SELESAI", "SRB ini sudah selesai atau dibatalkan. Jangan ambil barangnya.");
        if (!p || s.perjalananId !== p.id || (isi.perjalananId !== null && isi.perjalananId !== p.id) || (p.status !== "berangkat" && p.status !== "kembali")) return tolak(409, "TIDAK_DI_PERJALANAN", "SRB ini tidak sedang dibawa perjalanan yang berjalan. Hubungi petugas distribusi.");
        const jam = waktuFoto(isi.pada, kini), pada = jam && p.berangkatPada && jam >= p.berangkatPada ? jam : kini, hari = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(pada);
        if (s.berlakuSampai < (hari < hariIni ? hari : hariIni)) return tolak(409, "LEWAT_MASA", "SRB ini sudah lewat masa berlaku. Minta Admin memperpanjangnya.");
        const barang = new Map((await isiSrb(tx, s.id)).map((b) => [b.id, b]));
        for (const b of isi.baris) {
            const x = barang.get(b.returId);
            if (!x) return tolak(409, "DI_LUAR_SRB", "Ada barang yang tidak tertulis di SRB ini. Barang di luar SRB jangan diambil.");
            if (b.jumlah > sisaAmbil(x)) return tolak(409, "LEBIH_DARI_IZIN", `${x.nama}: sisa yang boleh diambil ${sisaAmbil(x)}. Kelebihannya jangan diambil.`);
        }
        await tx.insert(M).values(isi.baris.map((b) => ({ kiriman: isi.kiriman, srbId: s.id, returId: b.returId, jumlah: b.jumlah, kondisi: b.kondisi, catatan: isi.catatan, foto, perjalananId: p.id, oleh: a.id, nama: a.nama, kejadianPada: pada, masukPada: kini })));
        await catat(tx, "srb", s.id, "ambil", a, { nomor: s.nomor, ...isi, foto });
        return { id: s.id, ulang: false };
    });
}

/** Pemeriksaan di gudang (Q1079). Yang mengambil barang tidak memeriksanya sendiri, termasuk driver yang pengambilannya dicatatkan petugas. SRB selesai otomatis bila semuanya sudah diambil dan diperiksa. */
export async function periksaAmbil(ambilId: number, d: { hasil: HasilPeriksaRetur; jumlah: number; catatan: string }, a: Aktor, kini = new Date()): Promise<Tolak | { id: number; selesai: boolean }> {
    const catatan = teks(d.catatan, 300);
    if (!Object.hasOwn(LABEL_PERIKSA, d.hasil) || !Number.isFinite(d.jumlah) || d.jumlah < 0) return tolak(400, "INPUT_SALAH", "Pilih hasil pemeriksaan dan isi jumlahnya.");
    if (d.hasil !== "sesuai" && catatan.length < 5) return tolak(400, "CATATAN_KOSONG", "Tulis apa yang berbeda (minimal 5 huruf).");
    return db.transaction(async (tx) => {
        const [x] = await tx.select({ srbId: M.srbId }).from(M).where(eq(M.id, ambilId)), [s] = x ? await tx.select().from(S).where(eq(S.id, x.srbId)).for("update") : [];
        if (!s) return TIDAK_ADA;
        const [m] = await tx.select().from(M).where(eq(M.id, ambilId)).for("update");
        if (m.periksaPada) return tolak(409, "SUDAH_DIPERIKSA", `Barang ini sudah diperiksa oleh ${m.periksaNama}. Muat ulang layar.`);
        const [jalan] = m.perjalananId === null ? [] : await tx.select({ driverId: kirimPerjalanan.driverId }).from(kirimPerjalanan).where(eq(kirimPerjalanan.id, m.perjalananId));
        if (m.oleh === a.id || jalan?.driverId === a.id) return tolak(403, "PEMERIKSA_SAMA", "Yang mengambil barang tidak boleh memeriksanya sendiri.");
        const beda = d.hasil === "sesuai" ? d.jumlah !== m.jumlah : d.hasil === "kurang" ? d.jumlah >= m.jumlah : d.hasil === "lebih" ? d.jumlah <= m.jumlah : false;
        if (beda) return tolak(400, "JUMLAH_TIDAK_COCOK", `Driver mencatat ${m.jumlah}. Jumlah yang dihitung tidak cocok dengan pilihan ${LABEL_PERIKSA[d.hasil]}.`);
        await tx.update(M).set({ periksaHasil: d.hasil, periksaJumlah: d.jumlah, periksaCatatan: catatan || null, periksaOleh: a.id, periksaNama: a.nama, periksaPada: kini }).where(eq(M.id, ambilId));
        const selesai = s.status === "terbit" && tuntas(await isiSrb(tx, s.id));
        if (selesai) await tx.update(S).set({ status: "selesai", selesaiNama: a.nama, selesaiPada: kini }).where(eq(S.id, s.id));
        await catat(tx, "srb", s.id, "periksa", a, { nomor: s.nomor, ambilId, hasil: d.hasil, jumlah: d.jumlah, catatan });
        return { id: s.id, selesai };
    });
}

/**
 * Nomor retur yang sudah dibuat orang di Accurate. Diterima hanya bila nomor itu ada di salinan Accurate untuk toko dan divisi yang sama, dan belum dipakai SRB lain. Hasil periksa yang
 * tidak sesuai menahan pencatatan sampai Admin menulis keputusannya (Q1079).
 */
export async function catatReturAccurate(id: number, nomor: string, keputusan: string, a: Aktor, kini = new Date()): Promise<Tolak | { id: number }> {
    const no = nomor.trim().toUpperCase().slice(0, 60), alasan = teks(keputusan, 300);
    if (!no) return tolak(400, "INPUT_SALAH", "Isi nomor retur Accurate.");
    return db.transaction(async (tx) => {
        const [s] = await tx.select().from(S).where(eq(S.id, id)).for("update");
        if (!s) return TIDAK_ADA;
        if (s.status !== "selesai" || s.returAccurate) return tolak(409, "BELUM_SELESAI", s.returAccurate ? `SRB ini sudah memakai ${s.returAccurate}.` : "Barangnya belum selesai diambil dan diperiksa.");
        const isi = (await isiSrb(tx, id)).flatMap((b) => b.ambil), selisih = isi.filter((x) => x.periksaHasil !== "sesuai").length;
        if (!isi.length) return tolak(409, "TIDAK_ADA_BARANG", "Tidak ada barang yang diambil dengan SRB ini.");
        if (selisih && alasan.length < 10) return tolak(400, "PERLU_KEPUTUSAN", `${selisih} hasil periksa gudang tidak sesuai. Tulis keputusannya dulu (minimal 10 huruf).`);
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('srb_retur'), hashtext(${no}))`);
        const [f] = await baris<{ customerNo: string; sama: boolean; status: string | null }>(sql`SELECT customer_no AS "customerNo", ${divisiRetur(sql`number`)} IS NOT DISTINCT FROM ${kunciPrincipal(sql`${s.principle}::text`)} AS sama, status FROM sales_return WHERE upper(number) = ${no} LIMIT 1`, tx);
        if (!f) return tolak(409, "RETUR_TIDAK_ADA", `Nomor ${no} belum terbaca dari Accurate. Periksa nomornya, atau coba lagi sesudah data Accurate masuk.`);
        if (f.customerNo !== s.customerNo || !f.sama) return tolak(409, "RETUR_BEDA", `Nomor ${no} bukan milik toko dan divisi SRB ini.`);
        const [pakai] = await tx.select({ nomor: S.nomor }).from(S).where(eq(S.returAccurate, no)).limit(1);
        if (pakai) return tolak(409, "RETUR_TERPAKAI", `Nomor ${no} sudah dipakai ${pakai.nomor}.`);
        await tx.update(S).set({ returAccurate: no, returAccurateNama: a.nama, returAccuratePada: kini, ...(alasan ? { alasan: s.alasan ? `${s.alasan}. ${alasan}` : alasan } : {}) }).where(eq(S.id, id));
        await catat(tx, "srb", id, "catat_accurate", a, { nomor: s.nomor, retur: no, keputusan: alasan || null });
        return { id };
    });
}

export type ReturToko = { id: string; tanggal: string; nama: string; satuan: string; jumlah: number; jumlahDisetujui: number | null; diambil: number; catatan: string | null; srb: string | null; berlakuSampai: string | null; tahap: ReturnType<typeof tahapRetur> };
/** Untuk Sales di kunjungan (Q1026): retur satu toko di satu divisi, 90 hari terakhir, beserta tahapnya. */
export async function returToko(custCode: string, principle: string, hariIni: string): Promise<ReturToko[]> {
    const r = await db.select({ r: R, s: S }).from(R).leftJoin(S, eq(S.id, R.srbId)).where(and(eq(R.custCode, custCode), eq(R.principle, principle), sql`${R.status} <> 'dibatalkan'`, sql`${R.tanggal} >= ${tambahHari(hariIni, -90)}`)).orderBy(sql`${R.dibuatPada} DESC`).limit(30);
    const m = r.length ? await db.select().from(M).where(inArray(M.returId, r.map((x) => x.r.id))) : [];
    return r.map(({ r: x, s }) => {
        const ambil = m.filter((y) => y.returId === x.id);
        return { id: x.id, tanggal: x.tanggal, nama: x.namaBarang, satuan: x.satuan, jumlah: x.jumlah, jumlahDisetujui: x.jumlahDisetujui, diambil: ambil.reduce((n, y) => n + y.jumlah, 0), catatan: x.catatanPutusan, srb: s?.nomor ?? null, berlakuSampai: s?.berlakuSampai ?? null, tahap: tahapRetur({ ...x, ambil }, s, hariIni) };
    });
}

/** Pekerjaan retur untuk Beranda: Admin (putusan, terbit SRB, catat Accurate) dan gudang (periksa). */
export async function hitungRetur(admin: boolean, gudang: boolean): Promise<number> {
    const [x] = await baris<{ n: number }>(sql`SELECT ((SELECT count(*) FROM retur_kunjungan WHERE ${admin} AND (status = 'diajukan' OR (status IN ('disetujui', 'sebagian') AND srb_id IS NULL)))
        + (SELECT count(*) FROM srb s WHERE ${admin} AND s.status = 'selesai' AND s.retur_accurate IS NULL AND EXISTS (SELECT 1 FROM srb_ambil m WHERE m.srb_id = s.id)) + (SELECT count(*) FROM srb_ambil WHERE ${gudang} AND periksa_pada IS NULL))::int AS n`);
    return x.n;
}
