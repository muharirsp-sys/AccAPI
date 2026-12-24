/*
 * Tujuan: Kredit lintas principal di Postgres (0070; owner Q1025, Q1037, Q1038, Q1061-Q1063): keadaan piutang satu toko di semua divisinya, order antre yang tokonya berisiko di divisi lain,
 *   pengajuan pemeriksaan sampai diputus, dan pengecualian yang harus dikembalikan. Order hanya ditahan karena pengajuan orang, tidak pernah oleh hitungan ini.
 * Caller: app/api/kredit/**. Uji: ./kredit-pg.test.ts. Dependensi: ./aturan, lib/form-kontrol/peluang-db (kodeDasar, namaRapi, kunciPrincipal), lib/invoice-verify, lib/kasus/aturan (menitKerja), lib/kpi-sales-db (bacaKalender).
 * Main Functions: posisiToko, orderAntre, daftarToko, rinciToko, daftarPengajuan, daftarPengecualian, ajukan, teruskan, tindak, berkasBukti.
 * Side Effects: tulis kredit_periksa, kredit_periksa_jejak, dan invoice_outbox.tahan_kredit. Tidak memanggil Accurate dan tidak mengubah limit pelanggan.
 */
import { and, asc, desc, eq, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { invoiceOutbox, kreditPeriksa, kreditPeriksaJejak } from "@/db/schema";
import { hariIniWita } from "@/lib/accurate-baca";
import type { InvoicePayload } from "@/lib/accurate-invoice-write";
import { kodeDasar, kunciPrincipal, namaRapi } from "@/lib/form-kontrol/peluang-db";
import { pelangganHitlist } from "@/lib/gt-hitlist-npl";
import { nilaiPayload } from "@/lib/invoice-verify";
import { menitKerja } from "@/lib/kasus/aturan";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { polaLike, tolakCabangLain, type Cakupan, type GalatOrder } from "@/lib/order-cabang";
import { permissionMapForUser } from "@/lib/rbac";
import { IZIN_KREDIT, IZIN_RINCIAN, IZIN_VERIFIKASI, LEWAT_BERAT_HARI, MENAHAN, TARGET_MENIT, TERBUKA, berat, halangan, lebihLonggar, memenuhi, periksaAksi, periksaIsian, sebabDivisi, statusSesudah,
    type Aksi, type Batas, type IsiAksi, type Isian, type Pengajuan, type Posisi, type Sebab, type SebabDivisi, type Status } from "./aturan";

export type Aktor = { id: string; nama: string; izin: ReadonlySet<string> };
type Gagal = { galat: GalatOrder };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const gagal = (status: number, error: string, kode = "DITOLAK"): Gagal => ({ galat: { status, kode, error } });
const daftar = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
const baca = async <T>(q: SQL, tx: Pick<typeof db, "execute"> = db): Promise<T[]> => (await tx.execute(q)).rows as T[];
const K = kreditPeriksa, J = kreditPeriksaJejak, O = invoiceOutbox;
/** Batas panjang daftar pengajuan. */
export const MAKS_DAFTAR = 300;
export const lihatRincian = (izin: ReadonlySet<string>) => IZIN_RINCIAN.some((k) => izin.has(k));

// ---------------------------------------------------------------- keadaan piutang per divisi
const TOKO = kodeDasar(sql`c."customerNo"`), NM = namaRapi(sql`c.name`), DIVISI = kunciPrincipal(sql`coalesce(b.name, c.branch_name)`);
const TGL = (k: SQL) => sql`CASE WHEN ${k} ~ '^\\d{2}/\\d{2}/\\d{4}$' THEN to_date(${k}, 'DD/MM/YYYY') END`;
/** Batas yang dicentang tetapi angkanya kosong = 0 = ditahan, sama dengan lib/gt-hitlist-npl tokoHold. Kode kembar di salinan pelanggan dibaca sekali (yang aktif), supaya notanya tidak terhitung dua kali. */
const PELANGGAN = (syarat: SQL) => sql`SELECT DISTINCT ON (c."customerNo") c."customerNo" AS no, btrim(c.name) AS nama, ${TOKO} AS kode, ${NM} AS nm, ${DIVISI} AS divisi, c.category_name AS kategori, (coalesce(c.suspended, false) OR coalesce(b.suspended, false)) AS nonaktif,
        coalesce(g.keputusan = 'satu_toko' AND ${NM} = ANY(g.nama_sah), false) AS sah, coalesce(g.keputusan = 'beda_toko', false) AS beda,
        CASE WHEN c.credit_age_limit_enabled THEN coalesce(c.credit_age_limit_days, 0) END::int AS hari, CASE WHEN c.credit_limit_enabled THEN coalesce(c.credit_limit_amount, 0) END::float8 AS nominal
    FROM customer c LEFT JOIN branch b ON b.id = c.branch_id LEFT JOIN toko_grup g ON g.kode_toko = ${TOKO} WHERE ${syarat} ORDER BY c."customerNo", coalesce(c.suspended, false), c.id DESC`;
/** Kode toko dalam bentuk indeks idx_customer_kode_dasar / idx_customer_no_baku: saringan awal, jadi hanya toko yang ditanya yang dibaca. */
const SETOKO = (kode: SQL) => sql`(regexp_replace(upper(btrim(c."customerNo")), '-[^-]+$', '') = ANY(ARRAY(${kode})) OR upper(btrim(c."customerNo")) = ANY(ARRAY(${kode})))`;
/** Nota belum lunas. Hanya INV: tabel faktur juga menyimpan salinan retur. */
const NOTA = (hariIni: string) => sql`SELECT customer_no AS no, outstanding AS sisa, ${hariIni}::date - ${TGL(sql`trans_date`)} AS umur, number AS nomor, trans_date FROM sales_invoice WHERE number LIKE 'INV%' AND outstanding > 0.5`;

export type PosisiDivisi = Posisi & { no: string; nama: string; divisi: string; nonaktif: boolean; nota: number; /** Rupiah di nota yang sudah lewat batas hari. */ lewat: number; sebab: SebabDivisi[]; berat: boolean; /** Sebagian notanya bisa nota NPL yang tidak menahan order. */ npl: boolean };
/** `sah` = petugas sudah mengesahkan semua kode ini satu toko; selain itu hanya kode dan namanya yang sama. */
export type Kelompok = { kode: string; nama: string; kategori: string | null; sah: boolean; sendiri: PosisiDivisi; lain: PosisiDivisi[] };
type BarisPosisi = { asal: string; no: string; nama: string; kode: string; divisi: string; kategori: string | null; nonaktif: boolean; sah: boolean; hari: number | null; nominal: number | null; piutang: number; nota: number; umur: number | null; lewat: number };
/** Toko dari tiap kode pelanggan, beserta kode lain yang disahkan satu toko atau yang kode dan namanya sama. Kode nonaktif ikut bila masih punya nota. */
export async function posisiToko(nos: readonly string[], hariIni = hariIniWita(), tx: Pick<typeof db, "execute"> = db): Promise<Map<string, Kelompok>> {
    if (!nos.length) return new Map();
    const tanya = daftar([...new Set(nos)]), rows = await baca<BarisPosisi>(sql`WITH p AS MATERIALIZED (${PELANGGAN(SETOKO(sql`SELECT upper(btrim(${kodeDasar(sql`t.no`)})) FROM unnest(${tanya}) t(no)`))}), a AS (SELECT * FROM p WHERE no = ANY(${tanya})),
            c AS MATERIALIZED (SELECT a.no AS asal, p.* FROM a JOIN p ON p.kode = a.kode AND (p.no = a.no OR (p.sah AND a.sah) OR (p.nm = a.nm AND p.nm <> '' AND NOT p.beda))),
            n AS MATERIALIZED (${NOTA(hariIni)} AND customer_no IN (SELECT no FROM c))
        SELECT c.asal, c.no, c.nama, c.kode, c.divisi, c.kategori, c.nonaktif, c.sah, c.hari, c.nominal, coalesce(sum(n.sisa), 0)::float8 AS piutang, count(n.no)::int AS nota, max(n.umur)::int AS umur, coalesce(sum(n.sisa) FILTER (WHERE n.umur >= c.hari), 0)::float8 AS lewat
        FROM c LEFT JOIN n ON n.no = c.no GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 HAVING c.no = c.asal OR NOT c.nonaktif OR count(n.no) > 0 ORDER BY c.asal, 11 DESC, c.divisi, c.no`, tx);
    const hasil = new Map<string, Kelompok>(), per = new Map<string, BarisPosisi[]>();
    for (const r of rows) (per.get(r.asal) ?? per.set(r.asal, []).get(r.asal)!).push(r);
    for (const [asal, isi] of per) {
        const susun = (r: BarisPosisi): PosisiDivisi => {
            const p: Posisi = { piutang: r.piutang, umur: r.umur, batas: { hari: r.hari, nominal: r.nominal } };
            return { ...p, no: r.no, nama: r.nama, divisi: r.divisi, nonaktif: r.nonaktif, nota: r.nota, lewat: r.lewat, sebab: sebabDivisi(p), berat: berat(p), npl: r.nota > 0 && pelangganHitlist(r.no) };
        };
        const utama = isi.find((r) => r.no === asal)!;
        hasil.set(asal, { kode: utama.kode, nama: utama.nama, kategori: utama.kategori, sah: utama.sah, sendiri: susun(utama), lain: isi.filter((r) => r.no !== asal).map(susun) });
    }
    return hasil;
}
/** Hanya divisi lain; kode kedua di divisi yang sama bukan risiko lintas principal. */
const risikoLain = (k: Kelompok) => k.lain.filter((d) => d.berat && d.divisi !== k.sendiri.divisi);

// ---------------------------------------------------------------- order yang antre
type AcuanPeriksa = { id: number; status: Status };
/** Pengajuan terakhir per order; yang dibatalkan tidak dihitung. */
async function periksaPerOrder(refs: readonly string[]): Promise<Map<string, AcuanPeriksa>> {
    if (!refs.length) return new Map();
    const r = await db.select({ ref: K.orderRef, id: K.id, status: K.status }).from(K).where(and(inArray(K.orderRef, [...refs]), sql`${K.status} <> 'batal'`)).orderBy(asc(K.id));
    return new Map(r.map((x) => [x.ref, { id: x.id, status: x.status }]));
}
export type OrderBerisiko = { ref: string; customerNo: string; toko: string; divisi: string; tanggal: string; nilai: number; ditolak: boolean; memenuhi: boolean; sah: boolean; sendiri: PosisiDivisi; lain: PosisiDivisi[] };
/** Order yang belum dikirim: status pengajuannya, dan yang tokonya berisiko di divisi lain. ponytail: 500 order terlama; antrean normal puluhan sampai ratusan. */
export async function orderAntre(): Promise<{ periksa: Record<string, AcuanPeriksa>; berisiko: OrderBerisiko[] }> {
    const rows = await db.select({ ref: O.orderId, customerNo: O.customerNo, tanggal: O.orderDate, state: O.state, payload: O.payload }).from(O).where(inArray(O.state, ["queued", "rejected"])).orderBy(asc(O.createdAt), asc(O.orderId)).limit(500);
    const [periksa, toko] = await Promise.all([periksaPerOrder(rows.map((r) => r.ref)), posisiToko(rows.map((r) => r.customerNo))]);
    const berisiko: OrderBerisiko[] = [];
    for (const r of rows) {
        const k = toko.get(r.customerNo), lain = k ? risikoLain(k) : [];
        if (!k || !lain.length || periksa.has(r.ref)) continue;
        const nilai = nilaiPayload(r.payload as InvoicePayload).total;
        berisiko.push({ ref: r.ref, customerNo: r.customerNo, toko: k.nama, divisi: k.sendiri.divisi, tanggal: r.tanggal, nilai, ditolak: r.state === "rejected", memenuhi: r.state !== "rejected" && memenuhi(k.sendiri, nilai), sah: k.sah, sendiri: k.sendiri, lain });
    }
    return { periksa: Object.fromEntries(periksa), berisiko };
}
/** Satu order di Order Masuk. `customerNo` hanya dipakai membaca, jadi boleh dari layar. */
export async function cekOrder(ref: string, customerNo: string, cakupan: Cakupan): Promise<{ periksa: AcuanPeriksa | null; risiko: boolean }> {
    const luar = cakupan.semua ? null : tolakCabangLain(cakupan, (await pelangganSatu(db, customerNo))?.cabang ?? -1, "Pelanggan");
    if (luar) return { periksa: null, risiko: false };
    const [p, t] = await Promise.all([periksaPerOrder([ref]), posisiToko([customerNo])]), k = t.get(customerNo);
    return { periksa: p.get(ref) ?? null, risiko: Boolean(k && risikoLain(k).length) };
}

// ---------------------------------------------------------------- toko
export type BarisToko = { no: string; nama: string; kode: string; sah: boolean; /** Yang masih punya piutang. */ divisi: number; bermasalah: string[]; berat: number; /** Divisi dengan rupiah lewat batas paling besar. */ terbesar: number; divisiTerbesar: string; umur: number | null };
/**
 * Tanpa `cari`: toko yang salah satu divisinya melewati batas, yang berat dulu. Rupiah antardivisi tidak dijumlahkan di sini (Q1061: total hanya untuk kelompok yang disahkan).
 * Syaratnya kembaran ./aturan sebabDivisi dan berat; uji PG mencocokkan keduanya.
 */
export async function daftarToko(cari: string, hariIni = hariIniWita()): Promise<BarisToko[]> {
    const t = cari.trim().slice(0, 80);
    if (t && t.length < 3) return [];
    const TAHAN = sql`(coalesce(x.nominal <= 1, false) OR coalesce(x.hari <= 1, false))`;
    const siapa = t ? SETOKO(sql`SELECT upper(btrim(${kodeDasar(sql`y."customerNo"`)})) FROM customer y WHERE y.name ILIKE ${polaLike(t)} OR y."customerNo" ILIKE ${polaLike(t)}`) : sql`c."customerNo" IN (SELECT no FROM n)`;
    return baca<BarisToko>(sql`WITH n AS MATERIALIZED (${NOTA(hariIni)}), p AS MATERIALIZED (${PELANGGAN(siapa)}),
            x AS MATERIALIZED (SELECT p.no, p.nama, p.kode, p.nm, p.divisi, p.sah, p.beda, p.nonaktif, p.hari, p.nominal, coalesce(sum(n.sisa), 0)::float8 AS piutang, max(n.umur)::int AS umur, coalesce(sum(n.sisa) FILTER (WHERE n.umur >= p.hari), 0)::float8 AS lewat
                FROM p LEFT JOIN n ON n.no = p.no GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 HAVING NOT p.nonaktif OR count(n.no) > 0),
            s AS (SELECT x.*, x.piutang > 0 AND ${TAHAN} AS tahan, x.piutang > 0 AND NOT ${TAHAN} AND coalesce(x.umur >= x.hari, false) AS lhari, x.piutang > 0 AND NOT ${TAHAN} AND coalesce(x.piutang > x.nominal, false) AS lnominal FROM x),
            t AS (SELECT kode, CASE WHEN sah THEN '*' WHEN beda THEN no ELSE nm END AS nm, bool_and(sah) AS sah, (array_agg(no ORDER BY tahan DESC, lewat DESC, no))[1] AS no, (array_agg(nama ORDER BY lewat DESC, no))[1] AS nama, (count(DISTINCT divisi) FILTER (WHERE piutang > 0))::int AS divisi,
                    coalesce(array_agg(DISTINCT divisi) FILTER (WHERE tahan OR lhari OR lnominal), '{}') AS bermasalah, (count(*) FILTER (WHERE tahan OR (lhari AND umur >= hari + ${LEWAT_BERAT_HARI})))::int AS berat,
                    max(CASE WHEN tahan THEN piutang ELSE lewat END) AS terbesar, (array_agg(divisi ORDER BY CASE WHEN tahan THEN piutang ELSE lewat END DESC, divisi))[1] AS "divisiTerbesar", max(umur) FILTER (WHERE tahan OR lhari) AS umur,
                    bool_or(nama ILIKE ${polaLike(t)} OR no ILIKE ${polaLike(t)}) AS cocok
                FROM s GROUP BY 1, 2)
        SELECT no, nama, kode, sah, divisi, bermasalah, berat, terbesar, "divisiTerbesar", umur FROM t WHERE ${t ? sql`cocok` : sql`cardinality(bermasalah) > 0`} ORDER BY berat DESC, terbesar DESC, no LIMIT ${t ? 50 : 200}`);
}

export type NotaLewat = { nomor: string; divisi: string; tanggal: string; umur: number; sisa: number };
/** `hari` = rata-rata hari dari tanggal faktur sampai pelunasan terakhirnya, dari pelunasan yang tersimpan (sejak Oktober 2026). */
export type KebiasaanBayar = { divisi: string; faktur: number; hari: number };
export type RinciToko = { kode: string; nama: string; kategori: string | null; sah: boolean; divisi: PosisiDivisi[]; /** null = kelompok tokonya belum disahkan. */ total: { piutang: number; lewat: number } | null; nota: NotaLewat[]; bayar: KebiasaanBayar[]; riwayat: BarisPengajuan[] };
export async function rinciToko(no: string, a: Aktor): Promise<Gagal | { toko: RinciToko }> {
    const hariIni = hariIniWita(), k = (await posisiToko([no], hariIni)).get(no);
    if (!k) return gagal(404, "Toko tidak ditemukan.", "TOKO_TIDAK_ADA");
    const divisi = [k.sendiri, ...k.lain].sort((x, y) => Number(y.berat) - Number(x.berat) || y.sebab.length - x.sebab.length || y.piutang - x.piutang), nos = daftar(divisi.map((d) => d.no)), nama = new Map(divisi.map((d) => [d.no, d.divisi]));
    const [nota, bayar, riwayat] = await Promise.all([
        baca<NotaLewat & { no: string }>(sql`WITH n AS (${NOTA(hariIni)} AND customer_no = ANY(${nos})) SELECT n.no, n.nomor, to_char(${TGL(sql`n.trans_date`)}, 'YYYY-MM-DD') AS tanggal, n.umur::int AS umur, n.sisa FROM n JOIN (${PELANGGAN(sql`c."customerNo" = ANY(${nos})`)}) p ON p.no = n.no
            WHERE n.umur >= p.hari ORDER BY n.umur DESC, n.nomor LIMIT 60`),
        baca<{ no: string; faktur: number; hari: number }>(sql`WITH b AS (SELECT s.id, s.customer_no AS no, max(p.tanggal) - ${TGL(sql`min(s.trans_date)`)} AS hari FROM sales_invoice s JOIN kasir_pelunasan_faktur f ON f.faktur_id = s.id JOIN kasir_pelunasan p ON p.database_id = f.database_id AND p.pelunasan_id = f.pelunasan_id
            WHERE s.customer_no = ANY(${nos}) AND s.number LIKE 'INV%' AND coalesce(s.outstanding, 1) <= 0.5 GROUP BY 1, 2) SELECT no, count(*)::int AS faktur, round(avg(hari))::int AS hari FROM b WHERE hari IS NOT NULL GROUP BY 1`),
        bacaPengajuan(eq(K.kodeToko, k.kode), a, 20),
    ]);
    const jumlah = (f: (d: PosisiDivisi) => number) => divisi.reduce((n, d) => n + f(d), 0);
    return { toko: { kode: k.kode, nama: k.nama, kategori: k.kategori, sah: k.sah, divisi, total: k.sah || divisi.length === 1 ? { piutang: jumlah((d) => d.piutang), lewat: jumlah((d) => d.lewat) } : null,
        nota: nota.map(({ no: x, ...n }) => ({ ...n, divisi: nama.get(x)! })), bayar: bayar.map(({ no: x, ...b }) => ({ ...b, divisi: nama.get(x)! })), riwayat } };
}

// ---------------------------------------------------------------- pengajuan
export type BarisPengajuan = {
    id: number; sebab: Sebab; status: Status; customerNo: string; toko: string; divisi: string; orderRef: string; nilai: number | null; catatan: string; bukti: { ref: string; nominal: number | null; tanggal: string | null; berkas: boolean; hasil: "cocok" | "tidak_cocok" | null } | null;
    pengaju: string; pada: string; /** Menit kerja sejak langkah terakhir, hanya yang belum diputus; `lewat` = lebih dari target. */ menit: number | null; lewat: boolean; pesan: string; pemutus: string | null; diputusPada: string | null;
    /** '' untuk yang tidak boleh membaca rincian kredit. */ alasan: string; izin: { nilai: number; sampai: string } | null; milik: boolean; aksi: Aksi[];
};
const orangnya = (k: typeof K.$inferSelect): Pengajuan => ({ sebab: k.sebab, status: k.status, buktiHasil: k.buktiHasil, pengaju: k.diajukanOleh, pemeriksa: k.diperiksaOleh, verifikator: k.diverifikasiOleh, nilai: k.nilai });
const verifikator = (izin: ReadonlySet<string>) => IZIN_VERIFIKASI.some((k) => izin.has(k));
/** Yang boleh dibuka akun ini: Credit Control semua; pemeriksa bukti dan verifikator yang sedang menunggu langkahnya; selain itu miliknya sendiri. */
const terlihat = (a: Aktor): SQL | undefined => (lihatRincian(a.izin) ? undefined : or(eq(K.diajukanOleh, a.id), ...(a.izin.has(IZIN_KREDIT.bukti) ? [eq(K.status, "bukti")] : []), ...(verifikator(a.izin) ? [eq(K.status, "verifikasi")] : [])));
async function bacaPengajuan(syarat: SQL | undefined, a: Aktor, batas = MAKS_DAFTAR, urut: SQL[] = []): Promise<BarisPengajuan[]> {
    const kini = new Date(), [rows, ubahan] = await Promise.all([db.select().from(K).where(and(syarat, terlihat(a))).orderBy(...urut, desc(K.id)).limit(batas), bacaKalender(new Date(kini.getTime() - 60 * 86_400_000).toISOString().slice(0, 10), hariIniWita())]), rinci = lihatRincian(a.izin);
    return rows.map((k): BarisPengajuan => {
        const p = orangnya(k), jalan = (TERBUKA as readonly Status[]).includes(k.status), menit = jalan ? menitKerja(k.langkahPada, kini, { ubahan, principal: k.divisi }) : null;
        return { id: k.id, sebab: k.sebab, status: k.status, customerNo: k.customerNo, toko: k.toko, divisi: k.divisi, orderRef: k.orderRef, nilai: k.nilai, catatan: k.catatan,
            bukti: k.sebab === "sudah_bayar" ? { ref: k.buktiRef, nominal: k.buktiNominal, tanggal: k.buktiTanggal, berkas: Boolean(k.buktiBerkas), hasil: k.buktiHasil } : null,
            pengaju: k.diajukanNama, pada: k.diajukanPada.toISOString(), menit, lewat: (menit ?? 0) > TARGET_MENIT, pesan: k.pesan, pemutus: k.diputusNama, diputusPada: k.diputusPada?.toISOString() ?? null, alasan: rinci ? k.alasan : "",
            izin: k.izinNilai !== null && k.izinSampai ? { nilai: k.izinNilai, sampai: k.izinSampai } : null, milik: k.diajukanOleh === a.id, aksi: (["bukti", "verifikasi", "putus", "batal"] as const).filter((x) => halangan(x, p, a) === null) };
    });
}
export const daftarPengajuan = (selesai: boolean, a: Aktor) => bacaPengajuan(selesai ? and(inArray(K.status, ["diteruskan", "pengecualian", "batal"]), gte(K.langkahPada, new Date(Date.now() - 30 * 86_400_000))) : inArray(K.status, [...MENAHAN]), a, MAKS_DAFTAR,
    // Yang belum diputus dulu, terlama di atas: daftar yang panjang tidak pernah menyembunyikan yang paling lama menunggu.
    selesai ? [] : [sql`(${K.status} = 'ditahan')`, sql`CASE WHEN ${K.status} <> 'ditahan' THEN ${K.id} END`]);

export type Jejak = { aksi: string; status: Status; isi: string; nama: string; pada: string };
export type RinciPengajuan = { pengajuan: BarisPengajuan; jejak: Jejak[]; /** Hanya untuk Credit Control. */ posisi: Kelompok | null; memenuhi: boolean | null; /** Ordernya masih di antrean faktur. */ antre: boolean;
    /** Langkah terakhir yang dilihat; dikirim balik saat bertindak supaya putusan orang lain tidak tertimpa. */ versi: number; /** Bukti bernomor sama yang pernah diajukan toko ini. */ pernah: { id: number; status: Status; pada: string }[] };
export async function rinciPengajuan(id: number, a: Aktor): Promise<Gagal | RinciPengajuan> {
    // Jejak dibaca SEBELUM pengajuannya: langkah orang lain di sela keduanya membuat `versi` basi (ditolak saat disimpan), bukan sebaliknya.
    const jejak = await db.select().from(J).where(eq(J.periksaId, id)).orderBy(asc(J.id)), [p] = await bacaPengajuan(eq(K.id, id), a, 1);
    if (!p) return gagal(404, "Pengajuan tidak ditemukan.", "TIDAK_ADA");
    const rinci = lihatRincian(a.izin), [toko, order, pernah] = await Promise.all([rinci ? posisiToko([p.customerNo]) : null, p.orderRef ? db.select({ s: O.state, payload: O.payload }).from(O).where(eq(O.orderId, p.orderRef)) : [],
        // Bisa milik orang lain di divisi lain: hanya untuk yang memeriksa.
        p.bukti && (rinci || a.izin.has(IZIN_KREDIT.bukti) || verifikator(a.izin)) ? db.select({ id: K.id, status: K.status, pada: K.diajukanPada }).from(K).where(and(sql`${K.kodeToko} = (SELECT kode_toko FROM kredit_periksa WHERE id = ${id})`, sql`upper(${K.buktiRef}) = ${p.bukti.ref.toUpperCase()}`, sql`${K.status} <> 'batal'`, sql`${K.id} <> ${id}`)).orderBy(desc(K.id)).limit(5) : []]);
    const posisi = toko?.get(p.customerNo) ?? null;
    if (order[0] && MENAHAN.includes(p.status)) p.nilai = nilaiPayload(order[0].payload as InvoicePayload).total; // order yang dibuang lalu diantrekan ulang bisa berganti nilai
    // Isi langkah bisa memuat alasan kredit: selain Credit Control hanya membaca urutannya, dan kalimat yang ditulis pengaju sendiri.
    return { pengajuan: p, jejak: jejak.map((j) => ({ aksi: j.aksi, status: j.status, isi: rinci || j.oleh === a.id ? j.isi : "", nama: j.nama, pada: j.pada.toISOString() })), posisi, memenuhi: posisi && p.nilai !== null ? memenuhi(posisi.sendiri, p.nilai) : null,
        antre: order.some((o) => o.s === "queued" || o.s === "rejected"), versi: jejak.at(-1)?.id ?? 0, pernah: pernah.map((x) => ({ ...x, pada: x.pada.toISOString() })) };
}
/** Nama berkas bukti bila akun ini boleh membuka pengajuannya. */
export async function berkasBukti(id: number, a: Aktor): Promise<string | null> {
    const [k] = await db.select({ berkas: K.buktiBerkas }).from(K).where(and(eq(K.id, id), terlihat(a)));
    return k?.berkas ?? null;
}

// ---------------------------------------------------------------- pengecualian
export type BarisIzin = { id: number; customerNo: string; toko: string; divisi: string; orderRef: string; nilai: number; sampai: string; pemutus: string; alasan: string; asal: Batas; kini: Batas; /** belum_dibuka = batas Accurate masih seperti semula. */ keadaan: "belum_dibuka" | "berjalan" | "kembalikan" | "selesai" };
/** Batas pelanggan dibaca dari salinan yang disegarkan webhook. Yang lewat tanggal tetap tampil sampai batasnya kembali seperti semula. */
export async function daftarPengecualian(hariIni = hariIniWita()): Promise<BarisIzin[]> {
    const rows = await db.select().from(K).where(eq(K.status, "pengecualian")).orderBy(asc(K.izinSampai), asc(K.id)), batas = await batasPelanggan(rows.map((k) => k.customerNo));
    const urut = { kembalikan: 0, belum_dibuka: 1, berjalan: 2, selesai: 3 } as const;
    return rows.flatMap((k): BarisIzin[] => {
        const asal = k.batasAsal!, kini = batas.get(k.customerNo) ?? asal, longgar = lebihLonggar(kini, asal), lewat = k.izinSampai! < hariIni;
        if (lewat && !longgar && Date.parse(hariIni) - Date.parse(k.izinSampai!) > 30 * 86_400_000) return [];
        return [{ id: k.id, customerNo: k.customerNo, toko: k.toko, divisi: k.divisi, orderRef: k.orderRef, nilai: k.izinNilai!, sampai: k.izinSampai!, pemutus: k.diputusNama!, alasan: k.alasan, asal, kini, keadaan: lewat ? (longgar ? "kembalikan" : "selesai") : longgar ? "berjalan" : "belum_dibuka" }];
    }).sort((x, y) => urut[x.keadaan] - urut[y.keadaan]);
}
async function batasPelanggan(nos: readonly string[], tx: Pick<typeof db, "execute"> = db): Promise<Map<string, Batas>> {
    if (!nos.length) return new Map();
    const r = await baca<{ no: string; hari: number | null; nominal: number | null }>(sql`SELECT no, hari, nominal FROM (${PELANGGAN(sql`c."customerNo" = ANY(${daftar(nos)})`)}) p`, tx);
    return new Map(r.map((x) => [x.no, { hari: x.hari, nominal: x.nominal }]));
}

// ---------------------------------------------------------------- tulis
/** Pengajuan, putusan, dan masuknya order ke antrean bergiliran (antrekan memakai kunci yang sama, bersama): order yang diajukan sebelum antre tetap masuk antrean dalam keadaan ditahan. */
export const KUNCI_KREDIT = sql`hashtextextended('kredit:antrean', 0)`;
const giliran = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(${KUNCI_KREDIT})`);
const catat = (tx: Tx, periksaId: number, aksi: string, status: Status, isi: string, a: Aktor) => tx.insert(J).values({ periksaId, aksi, status, isi, oleh: a.id, nama: a.nama });
const tahan = (tx: Tx, ref: string, ya: boolean) => tx.update(O).set({ tahanKredit: ya }).where(and(eq(O.orderId, ref), inArray(O.state, ["queued", "rejected"])));
type Order = { customerNo: string; nilai: number };
/** Order di antrean, dikunci. `luar` = order web yang belum antre, dibaca rute dari sumbernya. */
async function orderUntuk(tx: Tx, ref: string, luar: Order | null): Promise<Gagal | Order> {
    const [o] = await tx.select({ customerNo: O.customerNo, state: O.state, payload: O.payload }).from(O).where(eq(O.orderId, ref)).for("update");
    if (!o) return luar ?? gagal(404, "Order tidak ditemukan. Muat ulang dulu.", "ORDER_TIDAK_ADA");
    if (o.state !== "queued" && o.state !== "rejected") return gagal(409, "Fakturnya sudah dikirim ke Accurate, jadi order ini tidak bisa ditahan lagi.", "SUDAH_DIKIRIM");
    return { customerNo: o.customerNo, nilai: nilaiPayload(o.payload as InvoicePayload).total };
}
const pelangganSatu = async (tx: Pick<typeof db, "execute">, no: string) => (await baca<{ no: string; nama: string; kode: string; divisi: string; cabang: number | null }>(sql`SELECT c."customerNo" AS no, btrim(c.name) AS nama, ${TOKO} AS kode, ${DIVISI} AS divisi, c.branch_id::int AS cabang FROM customer c LEFT JOIN branch b ON b.id = c.branch_id
    WHERE c."customerNo" = ${no} ORDER BY coalesce(c.suspended, false) LIMIT 1`, tx))[0];
const ganda = (e: unknown): boolean => { const x = e as { code?: string; cause?: unknown } | null; return x?.code === "23505" || (x?.cause !== undefined && ganda(x.cause)); };

/**
 * Order yang ditahan harus selalu punya jalan keluar: tiap langkah yang tersisa butuh orang yang berbeda, semuanya bukan pengajunya (Q1038). null = lengkap.
 * Izin dihitung seperti lib/rbac/resolve getUserPermissions: punya grup = izin grupnya, tanpa grup = izin role lama.
 */
async function kurangPemeriksa(tx: Tx, bayar: boolean, pengaju: string): Promise<string | null> {
    const orang = (await baca<{ id: string; role: string | null; permissions: string | null; grup: boolean; izin: string[] }>(sql`SELECT u.id, u.role, u.permissions, count(ug.group_id) > 0 AS grup, coalesce(array_agg(gp.permission_key) FILTER (WHERE gp.permission_key IS NOT NULL), '{}') AS izin
        FROM "user" u LEFT JOIN user_group ug ON ug.user_id = u.id LEFT JOIN group_permission gp ON gp.group_id = ug.group_id AND gp.permission_key = ANY(${daftar([IZIN_KREDIT.bukti, IZIN_KREDIT.putus, ...IZIN_VERIFIKASI])})
        WHERE u.id <> ${pengaju} AND NOT (coalesce(u.banned, false) AND (u."banExpires" IS NULL OR u."banExpires" > now())) GROUP BY u.id, u.role, u.permissions`, tx))
        .map((u) => ({ id: u.id, izin: new Set(u.grup ? u.izin : Object.entries(permissionMapForUser(u.role, u.permissions)).flatMap(([m, aksi]) => (aksi ?? []).map((k) => `${m}.${k}`))) }));
    const langkah = [...(bayar ? [["akun Admin Collection", [IZIN_KREDIT.bukti]], ["akun Kasir atau Finance", IZIN_VERIFIKASI]] as const : []), ["akun Credit Control", [IZIN_KREDIT.putus]] as const].map(([nama, izin]) => ({ nama, siapa: orang.filter((o) => izin.some((k) => o.izin.has(k))).map((o) => o.id) }));
    const kosong = langkah.find((l) => !l.siapa.length), cukup = (i: number, pakai: string[]): boolean => i === langkah.length || langkah[i].siapa.some((o) => !pakai.includes(o) && cukup(i + 1, [...pakai, o]));
    return kosong ? `${kosong.nama} selain Anda` : cukup(0, []) ? null : "orang yang berbeda untuk tiap langkah pemeriksaan";
}

export type MintaPeriksa = Isian & { customerNo: string; orderRef: string; berkas: string | null };
export async function ajukan(x: MintaPeriksa, luar: Order | null, cakupan: Cakupan, a: Aktor): Promise<Gagal | { id: number; status: Status }> {
    const hariIni = hariIniWita(), salah = periksaIsian(x, hariIni);
    if (salah) return gagal(400, salah, "ISI_KURANG");
    const sebab = x.sebab as Sebab, bayar = sebab === "sudah_bayar", petugas = a.izin.has("order.edit") || lihatRincian(a.izin);
    if (!petugas && (!bayar || x.orderRef)) return gagal(403, "Sales melaporkan toko yang sudah bayar. Pemeriksaan order diajukan Admin Order.");
    if (sebab === "lintas" && !x.orderRef) return gagal(400, "Pilih ordernya.", "ISI_KURANG");
    try {
        return await db.transaction(async (tx) => {
            await giliran(tx);
            const kurang = await kurangPemeriksa(tx, bayar, a.id);
            if (kurang) return gagal(409, `Belum ada ${kurang}, jadi pengajuan ini tidak akan selesai. Minta Admin membagikan izinnya dulu.`, "BELUM_ADA_PEMERIKSA");
            const order = x.orderRef ? await orderUntuk(tx, x.orderRef, luar) : null;
            if (order && "galat" in order) return order;
            const c = await pelangganSatu(tx, order?.customerNo ?? x.customerNo.trim());
            if (!c) return gagal(404, "Toko tidak ditemukan.", "TOKO_TIDAK_ADA");
            const luarCabang = tolakCabangLain(cakupan, c.cabang ?? -1, `Pelanggan ${c.no}`);
            if (luarCabang) return { galat: luarCabang };
            const status: Status = bayar ? "bukti" : "putusan", catatan = x.catatan.trim().slice(0, 500);
            const [k] = await tx.insert(K).values({ sebab, status, customerNo: c.no, kodeToko: c.kode, toko: c.nama, divisi: c.divisi, orderRef: x.orderRef, nilai: order?.nilai ?? null, catatan,
                ...(bayar ? { buktiRef: x.buktiRef.trim().slice(0, 100), buktiNominal: x.buktiNominal, buktiTanggal: x.buktiTanggal, buktiBerkas: x.berkas } : {}), diajukanOleh: a.id, diajukanNama: a.nama }).returning({ id: K.id });
            if (x.orderRef) await tahan(tx, x.orderRef, true);
            await catat(tx, k.id, "ajukan", status, catatan, a);
            return { id: k.id, status };
        });
    } catch (e) {
        if (ganda(e)) return gagal(409, x.orderRef ? "Order ini sudah diajukan. Muat ulang dulu." : "Bukti bayar ini sudah diajukan untuk toko itu.", "SUDAH_ADA");
        throw e;
    }
}

/** Q1062 "Teruskan sesuai aturan": order memenuhi aturan divisinya dan tidak pernah ditahan, jadi hanya peringatannya yang ditutup. */
export async function teruskan(ref: string, a: Aktor): Promise<Gagal | { id: number }> {
    if (!a.izin.has(IZIN_KREDIT.putus)) return gagal(403, "Hanya Credit Control yang bisa menutup peringatan ini.");
    try {
        return await db.transaction(async (tx) => {
            await giliran(tx);
            const o = await orderUntuk(tx, ref, null);
            if ("galat" in o) return o;
            const [ada] = await tx.select({ id: K.id }).from(K).where(and(eq(K.orderRef, ref), sql`${K.status} <> 'batal'`)).limit(1), k = (await posisiToko([o.customerNo], hariIniWita(), tx)).get(o.customerNo);
            if (ada) return gagal(409, "Order ini sudah diajukan atau sudah diputus. Muat ulang dulu.", "SUDAH_ADA");
            if (!k || !memenuhi(k.sendiri, o.nilai)) return gagal(409, "Order ini melewati batas divisinya sendiri. Ajukan pemeriksaan kredit.", "LEWAT_BATAS");
            const isi = "Order memenuhi aturan divisinya.";
            const [b] = await tx.insert(K).values({ sebab: "lintas", status: "diteruskan", customerNo: o.customerNo, kodeToko: k.kode, toko: k.nama, divisi: k.sendiri.divisi, orderRef: ref, nilai: o.nilai, catatan: isi, diajukanOleh: a.id, diajukanNama: a.nama,
                diputusOleh: a.id, diputusNama: a.nama, diputusPada: sql`now()`, alasan: isi }).returning({ id: K.id });
            await catat(tx, b.id, "teruskan", "diteruskan", isi, a);
            return { id: b.id };
        });
    } catch (e) { if (ganda(e)) return gagal(409, "Order ini sudah diajukan. Muat ulang dulu.", "SUDAH_ADA"); throw e; }
}

export async function tindak(id: number, aksi: Aksi, x: IsiAksi & { pesan?: string; versi: number }, a: Aktor): Promise<Gagal | { status: Status }> {
    return db.transaction(async (tx) => {
        await giliran(tx);
        const [k] = await tx.select().from(K).where(and(eq(K.id, id), terlihat(a))).for("update");
        if (!k) return gagal(404, "Pengajuan tidak ditemukan.", "TIDAK_ADA");
        const [akhir] = await tx.select({ id: sql<number>`max(${J.id})::float8` }).from(J).where(eq(J.periksaId, id));
        if (akhir.id !== x.versi) return gagal(409, "Pengajuan ini baru saja diubah orang lain. Tutup lalu periksa lagi sebelum memutuskan.", "SUDAH_BERUBAH");
        const [order] = aksi === "putus" && k.orderRef ? await tx.select({ payload: O.payload }).from(O).where(eq(O.orderId, k.orderRef)).for("update") : [], nilai = order ? nilaiPayload(order.payload as InvoicePayload).total : k.nilai;
        const tolak = periksaAksi(aksi, { ...orangnya(k), nilai }, x, a, hariIniWita());
        if (tolak) return gagal(409, tolak);
        const status = statusSesudah(aksi, x), alasan = x.alasan.trim().slice(0, 500), kini = sql`now()`, orang = { oleh: a.id, nama: a.nama };
        const asal = status === "pengecualian" ? (await batasPelanggan([k.customerNo], tx)).get(k.customerNo) : undefined;
        if (status === "pengecualian" && !asal) return gagal(409, "Batas pelanggan ini tidak terbaca. Coba lagi sesudah datanya disegarkan.", "BATAS_TIDAK_ADA");
        await tx.update(K).set({ status, langkahPada: kini, nilai,
            ...(aksi === "bukti" ? { diperiksaOleh: orang.oleh, diperiksaNama: orang.nama } : aksi === "verifikasi" ? { diverifikasiOleh: orang.oleh, diverifikasiNama: orang.nama } : {}),
            // Cocok hanya sesudah uangnya terbukti masuk (verifikasi); Admin Collection hanya bisa menyatakannya tidak cocok.
            ...(aksi === "verifikasi" || (aksi === "bukti" && !x.cocok) ? { buktiHasil: x.cocok ? "cocok" as const : "tidak_cocok" as const } : {}),
            ...(aksi === "putus" ? { diputusOleh: orang.oleh, diputusNama: orang.nama, diputusPada: kini, alasan, pesan: (x.pesan ?? "").trim().slice(0, 300) } : {}),
            ...(status === "pengecualian" ? { izinNilai: x.nilai!, izinSampai: x.sampai!, batasAsal: asal! } : {}) }).where(eq(K.id, id));
        if (k.orderRef) await tahan(tx, k.orderRef, MENAHAN.includes(status));
        await catat(tx, id, aksi, status, alasan, a);
        return { status };
    });
}
