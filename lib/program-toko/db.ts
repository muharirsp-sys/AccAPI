/*
 * Tujuan: Kewajiban program per toko di Postgres (owner Q1092, Q217, Q1018, Q1110): buat program beserta tokonya, nilai tiap toko dari bukti atau faktur, terima atau tolak bukti, dan promo potongan yang berlaku.
 *   Target pembelian = faktur (omzet_barang_hari) dikurangi retur (sales_return + retur_barang) bertanggal selama program, keduanya hanya dari principal program itu. Retur yang barangnya belum terbaca disebut di layar.
 * Caller: app/api/program-toko/{route,foto/route}.ts, lib/form-kontrol/beranda-sales.ts, lib/pelanggan/db.ts, app/api/cron/cleanup-uploads, lib/form-kontrol/omzet-segar (returBelumTerbaca). Uji: ./program-toko-pg.test.ts.
 * Dependensi: ./aturan, db/schema, lib/pelanggan/db (cakupan divisi), lib/form-kontrol/{db,peluang-db,uploads,toko-kunjungan}, lib/principal-validation, sharp.
 * Main Functions: akunProgram, daftarProgram, rincianProgram, programToko, perluProgram, returBelumTerbaca, promoToko, suratPromo, isiSurat, buatProgram, ubahPeserta, hentikanProgram, kirimBukti, putusBukti, fotoBukti, sidikFoto.
 * Side Effects: INSERT/UPDATE program_toko, program_toko_peserta, program_toko_bukti; INSERT program_toko_event. Tidak memanggil Accurate dan tidak menulis promo_rule.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import sharp from "sharp";
import { db } from "@/lib/db";
import { programToko as PT, programTokoBukti as PB, programTokoEvent, programTokoPeserta as PP } from "@/db/schema";
import { pelangganCabang } from "@/lib/form-kontrol/db";
import { kodeDasar, kunciPrincipal as P } from "@/lib/form-kontrol/peluang-db";
import type { resolveScope } from "@/lib/form-kontrol/scope";
import type { KunciKunjungan, Toko } from "@/lib/form-kontrol/toko-kunjungan";
import { hariTeks } from "@/lib/form-kontrol/omzet-barang";
import { bacaFoto } from "@/lib/form-kontrol/uploads";
import { divisiRetur } from "@/lib/retur-divisi";
import { todayWita } from "@/lib/insentif-payment-date";
import { IZIN_PEL } from "@/lib/pelanggan/aturan";
import { cakupanPelanggan } from "@/lib/pelanggan/db";
import { channelOutlet, outletListsOn, PPN } from "@/lib/principal-validation";
import { ALASAN_MIN, IZIN_PT, PERLU_SALES, SIMPAN_HARI, SUSULAN_HARI, TOKO_MAKS, bolehKirim, daftarMasa, masaKini, periksaPutusan, ringkasPromo, statusToko, tambahHari, type AturanPromo, type IsianProgram, type JenisProgram, type PromoToko, type Satuan, type StatusBukti, type StatusToko } from "./aturan";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Tolak = { galat: { status: number; error: string } };
const tolak = (status: number, error: string): Tolak => ({ galat: { status, error } });
const TIDAK_ADA = "Program tidak ditemukan, atau bukan di divisi yang boleh Anda lihat.";
const larik = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
const baca = async <T>(q: SQL, x: Pick<typeof db, "execute"> = db): Promise<T[]> => (await x.execute(q)).rows as T[];
const teks = (v: unknown, maks = 500) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, maks) : "");
const TGL = (k: SQL) => sql`to_char(${k}, 'YYYY-MM-DD')`, JAM = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const sebut = (x: readonly string[]) => `${x.slice(0, 10).join(", ")}${x.length > 10 ? `, dan ${x.length - 10} lagi` : ""}`;
const PROGRAM_MAKS = 300, MIRIP_BIT = 5;

// ---- hak akun
/** `divisi` null = semua. Pengelola dan pemeriksa bekerja lintas principal; yang hanya melihat terkunci di divisinya. */
export type Akun = { id: string; nama: string; kelola: boolean; periksa: boolean; divisi: string[] | null };
export async function akunProgram(session: Parameters<typeof resolveScope>[0], izin: ReadonlySet<string>): Promise<Akun> {
    const kelola = izin.has(IZIN_PT.kelola), periksa = izin.has(IZIN_PT.periksa);
    const divisi = kelola || periksa ? null : izin.has(IZIN_PT.lihat) ? (await cakupanPelanggan(session, new Set([...izin, IZIN_PEL.lihat]))).divisi : [];
    return { id: session.user.id, nama: session.user.name ?? session.user.id, kelola, periksa, divisi };
}
const dalam = (divisi: readonly string[] | null) => (divisi === null ? sql`true` : sql`p.principal = ANY(${larik(divisi)})`);

// ---- menilai toko
export type Program = { id: string; nomor: string; jenis: JenisProgram; principal: string; surat: string; nama: string; kewajiban: string; manfaat: string; buktiMinta: string; tiapBulan: boolean; dari: string; sampai: string; target: number | null; satuan: Satuan | null;
    jumlahBarang: number; dihentikan: boolean };
const PROGRAM = sql`SELECT p.id::text AS id, p.nomor, p.jenis, p.principal, p.surat, p.nama, p.kewajiban, p.manfaat, p.bukti_minta AS "buktiMinta", p.tiap_bulan AS "tiapBulan", ${TGL(sql`p.dari`)} AS dari, ${TGL(sql`p.sampai`)} AS sampai, p.target::float8 AS target, p.satuan,
    cardinality(p.barang) AS "jumlahBarang", (p.dihentikan_pada IS NOT NULL) AS dihentikan`;
export type BuktiToko = { id: string; status: StatusBukti; dikirimNama: string; dikirimPada: string; keterangan: string; mirip: string; alasan: string; diperiksaNama: string | null; milikSaya: boolean };
export type TokoProgram = { programId: string; kode: string; nama: string; masa: string; status: StatusToko; bukti: BuktiToko | null;
    /** Dari faktur selama program: jumlah dalam satuan target, barang berbeda yang dibeli, dan tanggal faktur pertamanya. */
    realisasi: number; barangDibeli: number; pertama: string | null; tanpaIsi: number;
    /** Retur yang sudah dikurangkan dari `realisasi`, dan banyaknya retur yang barangnya belum terbaca sehingga belum dikurangkan. */
    retur: number; returBelum: number };
const KARTON = sql`('KRT', 'CTN', 'KARTON', 'DUS')`;
/** Retur `r` milik principal itu selama masa programnya. RSJ = retur barang bonus, tidak bernilai. `awal`..`akhir` = rentang semua program yang dihitung, supaya indeks tanggalnya terpakai. */
const RETUR_IKUT = (principal: SQL, dari: SQL, sampai: SQL, awal: string, akhir: string) => sql`r.trans_date = ANY(${hariTeks(awal, akhir)}) AND r.number NOT LIKE 'RSJ%' AND ${divisiRetur(sql`r.number`)} = ${principal} AND to_date(r.trans_date, 'DD/MM/YYYY') BETWEEN ${dari} AND ${sampai}`;
/** Barang retur `r` yang masih sesuai: retur yang nilainya diubah di Accurate dibaca lagi. */
const RETUR_ISI = sql`LEFT JOIN retur_barang b ON b.retur_id = r.id AND abs(b.total - coalesce(r.total_amount, 0)) < 0.01`;
const MASA_AKHIR = sql`least(p.sampai, (p.dihentikan_pada AT TIME ZONE 'Asia/Makassar')::date)`;
/** Status tiap toko peserta pada masa yang diminta. Dipakai semua layar supaya angkanya sama. */
async function nilai(program: readonly Program[], masa: (p: Program) => string, saya: string, hariIni: string, kode?: readonly string[]): Promise<TokoProgram[]> {
    if (program.length === 0 || kode?.length === 0) return [];
    const isi = JSON.stringify(program.map((p) => ({ id: p.id, masa: masa(p) }))), saring = kode ? sql`AND t.kode_toko = ANY(${larik(kode)})` : sql``, dariFaktur = program.filter((p) => p.jenis === "pembelian" || p.jenis === "listing"), awal = dariFaktur.map((p) => p.dari).sort()[0], akhir = dariFaktur.map((p) => p.sampai).sort().at(-1)!;
    type B = { programId: string; kode: string; nama: string; bukti: BuktiToko | null };
    type F = Pick<TokoProgram, "programId" | "kode" | "realisasi" | "pertama" | "tanpaIsi" | "retur" | "returBelum"> & { barang: number };
    const [toko, faktur] = await Promise.all([
        baca<B>(sql`SELECT t.program_id::text AS "programId", t.kode_toko AS kode, t.nama, CASE WHEN b.id IS NOT NULL THEN jsonb_build_object('id', b.id, 'status', b.status, 'dikirimNama', b.dikirim_nama, 'dikirimPada', ${JAM(sql`b.dikirim_pada`)}, 'keterangan', b.keterangan,
                'mirip', b.mirip, 'alasan', b.alasan, 'diperiksaNama', b.diperiksa_nama, 'milikSaya', b.dikirim_id = ${saya}) END AS bukti
            FROM jsonb_to_recordset(${isi}::jsonb) AS x(id uuid, masa text) JOIN program_toko_peserta t ON t.program_id = x.id AND t.dikeluarkan_pada IS NULL ${saring}
            LEFT JOIN LATERAL (SELECT * FROM program_toko_bukti b WHERE b.program_id = t.program_id AND b.kode_toko = t.kode_toko AND b.masa = x.masa ORDER BY b.dikirim_pada DESC LIMIT 1) b ON true ORDER BY t.nama, t.kode_toko`),
        dariFaktur.length === 0 ? [] : baca<F>(sql`WITH t AS MATERIALIZED (SELECT t.program_id, t.kode_toko, p.jenis, p.principal, p.dari, ${MASA_AKHIR} AS sampai, p.barang, p.satuan FROM program_toko_peserta t JOIN program_toko p ON p.id = t.program_id
                WHERE t.dikeluarkan_pada IS NULL AND t.program_id = ANY(${sql.param(dariFaktur.map((p) => p.id))}::uuid[]) ${saring}),
            c AS MATERIALIZED (SELECT DISTINCT "customerNo" AS no, ${kodeDasar(sql`"customerNo"`)} AS kode FROM customer WHERE ${kodeDasar(sql`"customerNo"`)} IN (SELECT kode_toko FROM t)),
            i AS MATERIALIZED (SELECT no, CASE WHEN upper(btrim(unit1_name)) IN ${KARTON} THEN 1 WHEN upper(btrim(unit2_name)) IN ${KARTON} THEN nullif(ratio2, 0) WHEN upper(btrim(unit3_name)) IN ${KARTON} THEN nullif(ratio3, 0)
                WHEN upper(btrim(unit4_name)) IN ${KARTON} THEN nullif(ratio4, 0) WHEN upper(btrim(unit5_name)) IN ${KARTON} THEN nullif(ratio5, 0) END AS isi FROM item),
            r AS MATERIALIZED (SELECT t.program_id, t.kode_toko, t.satuan, t.barang AS pilih, b.barang FROM t JOIN c ON c.kode = t.kode_toko JOIN sales_return r ON r.customer_no = c.no AND ${RETUR_IKUT(sql`t.principal`, sql`t.dari`, sql`t.sampai`, awal, akhir)} ${RETUR_ISI} WHERE t.jenis = 'pembelian'),
            o AS (SELECT t.program_id, t.kode_toko, t.satuan, o.item_no, o.dpp, o.qty, o.tanggal, false AS retur
                FROM t JOIN c ON c.kode = t.kode_toko JOIN omzet_barang_hari o ON o.customer_no = c.no AND o.tanggal BETWEEN t.dari AND t.sampai AND ${P(sql`o.cabang`)} = t.principal AND (cardinality(t.barang) = 0 OR o.item_no = ANY(t.barang))
                UNION ALL SELECT r.program_id, r.kode_toko, r.satuan, e.no, -e.dpp, -e.qty, NULL, true FROM r CROSS JOIN LATERAL jsonb_to_recordset(r.barang) AS e(no text, dpp numeric, qty numeric) WHERE cardinality(r.pilih) = 0 OR e.no = ANY(r.pilih)),
            v AS (SELECT o.*, i.isi, CASE o.satuan WHEN 'RP' THEN o.dpp * ${1 + PPN}::numeric WHEN 'KRT' THEN o.qty / i.isi::numeric ELSE o.qty END AS nilai FROM o LEFT JOIN i ON i.no = o.item_no),
            h AS (SELECT program_id, kode_toko, sum(nilai) AS realisasi, -sum(nilai) FILTER (WHERE retur) AS retur, count(DISTINCT item_no) FILTER (WHERE dpp > 0) AS barang, min(tanggal) FILTER (WHERE dpp > 0) AS pertama, count(DISTINCT item_no) FILTER (WHERE satuan = 'KRT' AND isi IS NULL) AS tanpa FROM v GROUP BY 1, 2),
            n AS (SELECT program_id, kode_toko, count(*) AS belum FROM r WHERE barang IS NULL GROUP BY 1, 2)
            SELECT program_id::text AS "programId", kode_toko AS kode, coalesce(h.realisasi, 0)::float8 AS realisasi, coalesce(h.retur, 0)::float8 AS retur, coalesce(h.barang, 0)::int AS barang, ${TGL(sql`h.pertama`)} AS pertama, coalesce(h.tanpa, 0)::int AS "tanpaIsi", coalesce(n.belum, 0)::int AS "returBelum"
            FROM h FULL JOIN n USING (program_id, kode_toko)`),
    ]);
    const per = new Map(program.map((p) => [p.id, p])), beli = new Map(faktur.map((f) => [`${f.programId}|${f.kode}`, f]));
    return toko.map((t) => {
        const p = per.get(t.programId)!, f = beli.get(`${t.programId}|${t.kode}`), m = masa(p);
        return { ...t, masa: m, realisasi: f?.realisasi ?? 0, barangDibeli: f?.barang ?? 0, pertama: f?.pertama ?? null, tanpaIsi: f?.tanpaIsi ?? 0, retur: f?.retur ?? 0, returBelum: f?.returBelum ?? 0, status: statusToko(p, m, { bukti: t.bukti?.status ?? null, realisasi: f?.realisasi, target: p.target, returBelum: f?.returBelum }, hariIni) };
    });
}

export type BarisProgram = Program & { toko: number; jumlah: Partial<Record<StatusToko, number>>; /** Bukti di masa mana pun yang menunggu pemeriksaan. */ antrean: number };
/** `lama` = yang dihentikan atau sudah lewat masa susulan, selama datanya masih disimpan. */
export async function daftarProgram(a: Akun, lama = false, hariIni = todayWita(new Date())): Promise<BarisProgram[]> {
    const kini = sql`(p.dihentikan_pada IS NULL AND p.sampai >= ${hariIni}::date - ${SUSULAN_HARI}::int)`;
    const p = await baca<Program & { antrean: number }>(sql`${PROGRAM}, (SELECT count(*) FROM program_toko_bukti b WHERE b.program_id = p.id AND b.status = 'menunggu')::int AS antrean FROM program_toko p WHERE ${lama ? sql`NOT ${kini} AND p.sampai >= ${hariIni}::date - ${SIMPAN_HARI}::int` : kini} AND ${dalam(a.divisi)}
        ORDER BY antrean DESC, p.sampai ${lama ? sql`DESC` : sql`ASC`}, p.nomor LIMIT ${PROGRAM_MAKS}`);
    const t = Map.groupBy(await nilai(p, (x) => masaKini(x, hariIni), a.id, hariIni), (x) => x.programId);
    return p.map((x) => { const rows = t.get(x.id) ?? [], jumlah: BarisProgram["jumlah"] = {}; for (const r of rows) jumlah[r.status] = (jumlah[r.status] ?? 0) + 1; return { ...x, toko: rows.length, jumlah }; });
}
export async function rincianProgram(id: string, masa: string | null, a: Akun, hariIni = todayWita(new Date())) {
    const [p] = await baca<Program & { barang: string[]; dibuatNama: string; dibuatPada: string; dihentikanNama: string | null; dihentikanSebab: string }>(sql`${PROGRAM}, p.barang, p.dibuat_nama AS "dibuatNama", ${JAM(sql`p.dibuat_pada`)} AS "dibuatPada",
        p.dihentikan_nama AS "dihentikanNama", p.dihentikan_sebab AS "dihentikanSebab" FROM program_toko p WHERE p.id = ${id}::uuid AND ${dalam(a.divisi)}`);
    if (!p) return tolak(404, TIDAK_ADA);
    const semua = daftarMasa(p, hariIni), pakai = masa !== null && semua.includes(masa) ? masa : masaKini(p, hariIni);
    const [toko, riwayat, tunggu, awal] = await Promise.all([
        nilai([p], () => pakai, a.id, hariIni),
        baca<{ id: number; aksi: string; kode: string; isi: string; nama: string; pada: string }>(sql`SELECT id::int AS id, aksi, kode_toko AS kode, isi, nama, ${JAM(sql`pada`)} AS pada FROM program_toko_event WHERE program_id = ${id}::uuid ORDER BY program_toko_event.id DESC LIMIT 100`),
        baca<{ masa: string; n: number }>(sql`SELECT masa, count(*)::int AS n FROM program_toko_bukti WHERE program_id = ${id}::uuid AND status = 'menunggu' GROUP BY 1`),
        p.jenis !== "pembelian" ? [] : baca<{ t: string | null }>(sql`SELECT ${TGL(sql`min(tanggal)`)} AS t FROM omzet_hari_status`),
    ]);
    return { program: p, masa: pakai, semuaMasa: semua.map((m) => ({ masa: m, menunggu: tunggu.find((t) => t.masa === m)?.n ?? 0 })), toko: toko.map((t) => ({ ...t, bisaKirim: a.kelola && bolehKirim(p, pakai, t.bukti?.status ?? null, "kantor", hariIni) === null,
        bisaPeriksa: t.bukti?.status === "menunggu" && a.periksa && !t.bukti.milikSaya, bisaTolak: t.bukti !== null && t.bukti.status !== "ditolak" && a.periksa && !t.bukti.milikSaya })), riwayat,
        /** Tanggal faktur paling awal yang terhitung, bila sesudah programnya mulai (hari tanpa faktur, atau datanya belum dilengkapi hitungan malam). */
        fakturDari: awal[0]?.t && awal[0].t > p.dari ? awal[0].t : null, bisaKelola: a.kelola && !p.dihentikan };
}
export type RincianProgram = Exclude<Awaited<ReturnType<typeof rincianProgram>>, Tolak>;

export type ProgramDiToko = Program & { toko: TokoProgram };
/** Program satu toko; bukti toko lain yang mirip hanya untuk pemeriksa, jadi dikosongkan di sini. `divisi` null = semua. `lewat` = sekian hari sesudah berakhir masih ikut. Yang dihentikan tidak ikut. */
export async function programToko(kode: string, divisi: readonly string[] | null, saya: string, hariIni: string, lewat = 0): Promise<ProgramDiToko[]> {
    const p = await baca<Program>(sql`${PROGRAM} FROM program_toko p JOIN program_toko_peserta t ON t.program_id = p.id AND t.kode_toko = ${kode} AND t.dikeluarkan_pada IS NULL
        WHERE p.dihentikan_pada IS NULL AND ${dalam(divisi)} AND p.sampai >= ${hariIni}::date - ${lewat}::int AND p.dari <= ${hariIni}::date + 7 ORDER BY p.sampai, p.nomor LIMIT 50`);
    const t = new Map((await nilai(p, (x) => masaKini(x, hariIni), saya, hariIni, [kode])).map((x) => [x.programId, x]));
    return p.flatMap((x) => { const toko = t.get(x.id); return toko ? [{ ...x, toko: { ...toko, bukti: toko.bukti && { ...toko.bukti, mirip: "" } } }] : []; });
}
/** Retur toko peserta target pembelian yang barangnya belum terbaca atau sudah berubah nilainya, terbaru dulu. Diisi lib/form-kontrol/omzet-segar. */
export async function returBelumTerbaca(hariIni: string): Promise<number[]> {
    const dihitung = sql`p.jenis = 'pembelian' AND p.sampai >= ${hariIni}::date - ${SIMPAN_HARI}::int`, [m] = await baca<{ awal: string | null; akhir: string }>(sql`SELECT ${TGL(sql`min(p.dari)`)} AS awal, ${TGL(sql`max(p.sampai)`)} AS akhir FROM program_toko p WHERE ${dihitung}`);
    if (!m.awal) return [];
    return (await baca<{ id: number }>(sql`SELECT DISTINCT r.id::float8 AS id FROM program_toko p JOIN program_toko_peserta t ON t.program_id = p.id AND t.dikeluarkan_pada IS NULL JOIN customer c ON ${kodeDasar(sql`c."customerNo"`)} = t.kode_toko
        JOIN sales_return r ON r.customer_no = c."customerNo" AND ${RETUR_IKUT(sql`p.principal`, sql`p.dari`, MASA_AKHIR, m.awal, m.akhir)} ${RETUR_ISI} WHERE ${dihitung} AND b.retur_id IS NULL ORDER BY 1 DESC`)).map((x) => x.id);
}
/** Berapa program yang masih menunggu tindakan Sales di tiap toko rute (Q1110). Sekali baca untuk seluruh rute. */
export async function perluProgram(custCodes: readonly string[], principle: string, hariIni: string): Promise<(custCode: string) => number> {
    const p = await baca<Program>(sql`${PROGRAM} FROM program_toko p WHERE p.dihentikan_pada IS NULL AND p.principal = ${P(sql`${principle}::text`)} AND ${hariIni}::date BETWEEN p.dari AND p.sampai ORDER BY p.sampai LIMIT ${PROGRAM_MAKS}`);
    if (p.length === 0 || custCodes.length === 0) return () => 0;
    const cabang = await pelangganCabang([...custCodes], principle), no = custCodes.map((c) => cabang(c)?.customerNo ?? c);
    const dasar = new Map((await baca<{ no: string; kode: string }>(sql`SELECT no, ${kodeDasar(sql`no`)} AS kode FROM unnest(${larik(no)}) AS x(no)`)).map((r) => [r.no, r.kode])), n = new Map<string, number>();
    for (const t of await nilai(p, (x) => masaKini(x, hariIni), "", hariIni, [...new Set(dasar.values())])) if (PERLU_SALES.includes(t.status)) n.set(t.kode, (n.get(t.kode) ?? 0) + 1);
    const per = new Map(custCodes.map((c, i) => [c, n.get(dasar.get(no[i])!) ?? 0]));
    return (c) => per.get(c) ?? 0;
}

// ---- promo potongan dan surat dari Aturan Promo
const ATURAN = sql`SELECT surat_program AS surat, promo_label AS label, btrim(item_code) AS barang, btrim(customer_code) AS pelanggan, ${TGL(sql`period_start`)} AS dari, ${TGL(sql`period_end`)} AS sampai, trigger_qty::float8 AS batas, upper(btrim(trigger_unit)) AS satuan,
    benefit_type AS jenis, benefit_value AS nilai, benefit_unit AS "unitBonus", channel, outlet_list AS "outletList", outlet_list_mode AS "outletListMode", first_po AS "poPertama" FROM promo_rule`;
const ANGGOTA = sql`SELECT list_name AS "listName", customer_code AS "customerCode", ${TGL(sql`period_start`)} AS "periodStart", ${TGL(sql`period_end`)} AS "periodEnd", active FROM promo_outlet`;
type Anggota = Parameters<typeof outletListsOn>[0][number];
/** Promo potongan dari surat yang berlaku untuk toko ini hari ini. Info saja: potongannya tetap dinilai saat order dan faktur. */
export async function promoToko(t: Toko, hariIni: string): Promise<PromoToko[]> {
    const aturan = await baca<AturanPromo>(sql`${ATURAN} WHERE active AND ${P(sql`principal`)} = ${t.divisi} AND ${hariIni}::date BETWEEN period_start AND period_end`);
    if (aturan.length === 0) return [];
    const [anggota, [c]] = await Promise.all([baca<Anggota>(sql`${ANGGOTA} WHERE active`), baca<{ kategori: string | null }>(sql`SELECT category_name AS kategori FROM customer WHERE "customerNo" = ${t.no} ORDER BY coalesce(suspended, false) LIMIT 1`)]);
    return ringkasPromo(aturan, { kode: t.no, channel: channelOutlet(c?.kategori) }, outletListsOn(anggota, hariIni), hariIni);
}
export type SuratPromo = { surat: string; principal: string; label: string; dari: string; sampai: string };
export const suratPromo = (hariIni = todayWita(new Date())): Promise<SuratPromo[]> => baca<SuratPromo>(sql`SELECT surat_program AS surat, ${P(sql`principal`)} AS principal, max(promo_label) AS label, ${TGL(sql`min(period_start)`)} AS dari, ${TGL(sql`max(period_end)`)} AS sampai FROM promo_rule
    WHERE active AND btrim(surat_program) <> '' AND btrim(customer_code) = '' AND period_start IS NOT NULL AND period_end >= ${hariIni}::date GROUP BY 1, 2 ORDER BY 2, 5, 1 LIMIT 500`);
/** Isian awal dari satu surat: barang dan toko peserta yang berlaku hari itu. Daftar yang berupa pengecualian tidak bisa dijadikan peserta. */
export async function isiSurat(surat: string, principal: string, hariIni = todayWita(new Date())): Promise<Tolak | SuratPromo & { barang: string[]; toko: string[]; poPertama: boolean }> {
    const s = (await suratPromo(hariIni)).find((x) => x.surat === surat && x.principal === principal);
    if (!s) return tolak(404, "Surat itu tidak ditemukan di Aturan Promo yang masih berlaku.");
    const [aturan, anggota] = await Promise.all([baca<AturanPromo>(sql`${ATURAN} WHERE active AND surat_program = ${surat} AND ${P(sql`principal`)} = ${principal} AND btrim(customer_code) = ''`), baca<Anggota>(sql`${ANGGOTA} WHERE active`)]);
    const daftar = outletListsOn(anggota, hariIni), nama = new Set(aturan.filter((r) => r.outletListMode.toUpperCase() !== "EXCLUDE").flatMap((r) => r.outletList.toUpperCase().split(",").map((x) => x.trim()).filter(Boolean)));
    return { ...s, barang: [...new Set(aturan.map((r) => r.barang).filter(Boolean))].sort(), toko: [...new Set([...nama].flatMap((n) => [...(daftar.get(n) ?? [])]))].sort(), poPertama: aturan.length > 0 && aturan.every((r) => r.poPertama) };
}

// ---- mengelola
type Pelaku = { id: string; nama: string };
const catat = (tx: Tx, programId: string, kodeToko: string, aksi: string, isi: string, a: Pelaku, pada: Date) => tx.insert(programTokoEvent).values({ programId, kodeToko, aksi, isi, oleh: a.id, nama: a.nama, pada });
/** Kode dari surat atau Excel boleh dengan atau tanpa akhiran divisi. Hanya toko aktif di principal program itu. */
async function cariPeserta(kode: readonly string[], principal: string, x: Pick<typeof db, "execute">): Promise<Tolak | { toko: { kode: string; nama: string }[] }> {
    const K = kodeDasar(sql`c."customerNo"`), r = await baca<{ no: string; kode: string; nama: string }>(sql`SELECT DISTINCT ON (kode) * FROM (SELECT upper(c."customerNo") AS no, ${K} AS kode, btrim(c.name) AS nama FROM customer c LEFT JOIN branch b ON b.id = c.branch_id
        WHERE ${P(sql`coalesce(b.name, c.branch_name)`)} = ${principal} AND NOT coalesce(c.suspended, false) AND btrim(c.name) <> '' AND (upper(c."customerNo") = ANY(${larik(kode)}) OR upper(${K}) = ANY(${larik(kode)}))) x ORDER BY kode, no`, x);
    const ada = new Set(r.flatMap((t) => [t.no, t.kode.toUpperCase()])), hilang = kode.filter((k) => !ada.has(k) && !ada.has(k.replace(/^([^-]+-[^-]+)-[^-]*$/, "$1")));
    return hilang.length ? tolak(400, `${hilang.length} kode toko tidak ditemukan di ${principal}: ${sebut(hilang)}.`) : { toko: r.map(({ kode: k, nama }) => ({ kode: k, nama })) };
}
export async function buatProgram(isi: IsianProgram, a: Pelaku, kini = new Date()): Promise<Tolak | { id: string; nomor: string; toko: number }> {
    return db.transaction(async (tx): Promise<Tolak | { id: string; nomor: string; toko: number }> => {
        const awalan = `PRG-${todayWita(kini).slice(0, 4)}-`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`program_toko:nomor:${awalan}`}, 0))`);
        const [ada] = await tx.select().from(PT).where(eq(PT.id, isi.id));
        if (ada) {
            // Kirim ulang karena jaringan putus dijawab sama; isian yang sudah diubah tidak boleh dikira tersimpan.
            const t = await cariPeserta(isi.toko, isi.principal, tx), awal = (await tx.select({ kode: PP.kodeToko }).from(PP).where(and(eq(PP.programId, ada.id), eq(PP.ditambahPada, ada.dibuatPada)))).map((x) => x.kode).sort();
            const sama = ada.dibuatId === a.id && !("galat" in t) && JSON.stringify(t.toko.map((x) => x.kode).sort()) === JSON.stringify(awal) && Object.entries(isi).every(([k, v]) => k === "toko" || JSON.stringify(ada[k as keyof typeof ada]) === JSON.stringify(v));
            return sama ? { id: ada.id, nomor: ada.nomor, toko: awal.length } : tolak(409, `Program ini sudah tersimpan sebagai ${ada.nomor} dengan isi sebelumnya. Muat ulang halaman, lalu periksa isinya.`);
        }
        if (tambahHari(isi.sampai, SUSULAN_HARI) < todayWita(kini)) return tolak(400, `Program yang berakhir lebih dari ${SUSULAN_HARI} hari lalu tidak bisa dibuat lagi.`);
        if (!(await baca(sql`SELECT 1 FROM branch WHERE ${P(sql`name`)} = ${isi.principal} AND suspended IS NOT TRUE LIMIT 1`, tx)).length) return tolak(400, "Principal itu tidak ditemukan.");
        const dikenal = new Set((await baca<{ no: string }>(sql`SELECT upper(no) AS no FROM item WHERE upper(no) = ANY(${larik(isi.barang)})`, tx)).map((x) => x.no)), asing = isi.barang.filter((b) => !dikenal.has(b));
        if (asing.length) return tolak(400, `${asing.length} kode barang tidak ditemukan: ${sebut(asing)}.`);
        const t = await cariPeserta(isi.toko, isi.principal, tx);
        if ("galat" in t) return t;
        const [{ n }] = await baca<{ n: number }>(sql`SELECT coalesce(max(substr(nomor, 10)::int), 0)::int AS n FROM program_toko WHERE nomor LIKE ${`${awalan}%`}`, tx), nomor = `${awalan}${String(n + 1).padStart(5, "0")}`;
        await tx.insert(PT).values({ ...isi, nomor, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: kini });
        await tx.insert(PP).values(t.toko.map((x) => ({ programId: isi.id, kodeToko: x.kode, nama: x.nama, ditambahPada: kini })));
        await catat(tx, isi.id, "", "dibuat", `${t.toko.length} toko.`, a, kini);
        return { id: isi.id, nomor, toko: t.toko.length };
    });
}
/** Mengunci programnya supaya bukti, peserta, dan penghentian tidak saling mendahului. */
const kunciProgram = async (tx: Tx, id: string) => (await tx.select().from(PT).where(eq(PT.id, id)).for("update"))[0];
export async function ubahPeserta(id: string, tambah: readonly string[], keluar: readonly string[], a: Pelaku, kini = new Date()): Promise<Tolak | { nomor: string }> {
    return db.transaction(async (tx): Promise<Tolak | { nomor: string }> => {
        const p = await kunciProgram(tx, id);
        if (!p) return tolak(404, TIDAK_ADA);
        if (p.dihentikanPada) return tolak(409, "Program ini sudah dihentikan.");
        if (tambah.length) {
            const [{ n }] = await baca<{ n: number }>(sql`SELECT count(*)::int AS n FROM program_toko_peserta WHERE program_id = ${id}::uuid AND dikeluarkan_pada IS NULL`, tx);
            if (n + tambah.length > TOKO_MAKS) return tolak(400, `Paling banyak ${TOKO_MAKS} toko dalam satu program; sekarang sudah ${n}.`);
            const t = await cariPeserta(tambah, p.principal, tx);
            if ("galat" in t) return t;
            await tx.insert(PP).values(t.toko.map((x) => ({ programId: id, kodeToko: x.kode, nama: x.nama, ditambahPada: kini }))).onConflictDoUpdate({ target: [PP.programId, PP.kodeToko], set: { dikeluarkanPada: null, nama: sql`excluded.nama` } });
            await catat(tx, id, t.toko.length === 1 ? t.toko[0].kode : "", "tambah_toko", `${t.toko.length} toko: ${sebut(t.toko.map((x) => x.nama))}.`, a, kini);
        }
        for (const kode of keluar) {
            const r = await tx.update(PP).set({ dikeluarkanPada: kini }).where(and(eq(PP.programId, id), eq(PP.kodeToko, kode), sql`${PP.dikeluarkanPada} IS NULL`)).returning({ nama: PP.nama });
            if (r.length) await catat(tx, id, kode, "keluarkan_toko", r[0].nama, a, kini);
        }
        return { nomor: p.nomor };
    });
}
export async function hentikanProgram(id: string, sebab: string, a: Pelaku, kini = new Date()): Promise<Tolak | { nomor: string }> {
    const alasan = teks(sebab);
    if (alasan.length < ALASAN_MIN) return tolak(400, `Tulis alasannya, minimal ${ALASAN_MIN} huruf.`);
    return db.transaction(async (tx): Promise<Tolak | { nomor: string }> => {
        const p = await kunciProgram(tx, id);
        if (!p) return tolak(404, TIDAK_ADA);
        if (p.dihentikanPada) return tolak(409, "Program ini sudah dihentikan.");
        await tx.update(PT).set({ dihentikanPada: kini, dihentikanNama: a.nama, dihentikanSebab: alasan }).where(eq(PT.id, id));
        await catat(tx, id, "", "dihentikan", alasan, a, kini);
        return { nomor: p.nomor };
    });
}

// ---- bukti
/** Sidik gambar 64 bit: terang-gelap antar titik pada gambar 9x8. Foto yang disimpan ulang atau dikecilkan tetap bersidik hampir sama. */
export async function sidikFoto(isi: Buffer): Promise<string> {
    const p = await sharp(isi).rotate().greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
    let n = BigInt(0);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) n = (n << BigInt(1)) | BigInt(p[y * 9 + x] > p[y * 9 + x + 1] ? 1 : 0);
    return n.toString(16).padStart(16, "0");
}
export type IsianBukti = { id: string; programId: string; masa: string | null; fotoUrl: string; keterangan: string };
/** `kunjungan` null = dari kantor. Pada kunjungan rutenya sudah diperiksa pemanggil, Sales harus sudah check-in, dan masanya selalu yang sedang berjalan. */
export async function kirimBukti(b: IsianBukti, t: { kode: string; divisi: string | null }, kunjungan: KunciKunjungan | null, a: Pelaku, kini = new Date()): Promise<Tolak | { nomor: string; mirip: string }> {
    const hariIni = todayWita(kini), sumber = kunjungan ? "kunjungan" as const : "kantor" as const;
    if (kunjungan && !(await baca(sql`SELECT 1 FROM ao_control_daily WHERE sales_code = ${kunjungan.salesCode} AND cust_code = ${kunjungan.custCode} AND principle = ${kunjungan.principle} AND date = ${kunjungan.date} AND checkin_at IS NOT NULL LIMIT 1`)).length)
        return tolak(409, "Check-in dulu di toko ini, baru kirim buktinya.");
    const berkas = await bacaFoto(b.fotoUrl);
    if (!berkas) return tolak(400, "Foto buktinya tidak ada di server. Ambil ulang fotonya.");
    const sidik = await sidikFoto(berkas);
    return db.transaction(async (tx): Promise<Tolak | { nomor: string; mirip: string }> => {
        const p = await kunciProgram(tx, b.programId);
        if (!p || (t.divisi !== null && p.principal !== t.divisi)) return tolak(404, TIDAK_ADA);
        const [ulang] = await tx.select().from(PB).where(eq(PB.id, b.id));
        if (ulang) return ulang.dikirimId === a.id && ulang.programId === p.id && ulang.kodeToko === t.kode && ulang.fotoUrl === b.fotoUrl ? { nomor: p.nomor, mirip: kunjungan ? "" : ulang.mirip } : tolak(409, "Bukti ini sudah pernah dikirim dengan isi lain. Muat ulang layar.");
        const [peserta] = await tx.select().from(PP).where(and(eq(PP.programId, p.id), eq(PP.kodeToko, t.kode), sql`${PP.dikeluarkanPada} IS NULL`));
        if (!peserta) return tolak(409, "Toko ini bukan peserta program itu.");
        const dinilai = { jenis: p.jenis, tiapBulan: p.tiapBulan, dari: p.dari, sampai: p.sampai, dihentikan: p.dihentikanPada !== null }, masa = sumber === "kunjungan" ? masaKini(dinilai, hariIni) : b.masa ?? masaKini(dinilai, hariIni);
        const [ada] = await tx.select({ status: PB.status }).from(PB).where(and(eq(PB.programId, p.id), eq(PB.kodeToko, t.kode), eq(PB.masa, masa), sql`${PB.status} <> 'ditolak'`)), salah = bolehKirim(dinilai, masa, ada?.status ?? null, sumber, hariIni);
        if (salah) return { galat: salah };
        if ((await tx.select({ id: PB.id }).from(PB).where(eq(PB.fotoUrl, b.fotoUrl))).length) return tolak(409, "Foto ini sudah dipakai sebagai bukti lain. Ambil foto baru.");
        const [sama] = await baca<{ apa: string }>(sql`SELECT q.nomor || ', ' || s.nama || ', ' || to_char(x.dikirim_pada AT TIME ZONE 'Asia/Makassar', 'DD/MM/YYYY') AS apa FROM program_toko_bukti x JOIN program_toko q ON q.id = x.program_id
            JOIN program_toko_peserta s ON s.program_id = x.program_id AND s.kode_toko = x.kode_toko WHERE q.principal = ${p.principal} AND bit_count(('x' || x.sidik)::bit(64) # ('x' || ${sidik}::text)::bit(64)) <= ${MIRIP_BIT} ORDER BY x.dikirim_pada DESC LIMIT 1`, tx);
        await tx.insert(PB).values({ id: b.id, programId: p.id, kodeToko: t.kode, masa, fotoUrl: b.fotoUrl, sidik, mirip: sama?.apa ?? "", keterangan: teks(b.keterangan), sumber, salesCode: kunjungan?.salesCode ?? null, dikirimId: a.id, dikirimNama: a.nama, dikirimPada: kini });
        await catat(tx, p.id, t.kode, "bukti", [peserta.nama, masa].filter(Boolean).join(", "), a, kini);
        return { nomor: p.nomor, mirip: kunjungan ? "" : sama?.apa ?? "" };
    });
}
export async function putusBukti(id: string, terima: boolean, alasan: string, a: Akun, semula?: string, kini = new Date()): Promise<Tolak | { nomor: string; status: StatusBukti }> {
    return db.transaction(async (tx): Promise<Tolak | { nomor: string; status: StatusBukti }> => {
        const [b] = await tx.select().from(PB).where(eq(PB.id, id)).for("update");
        if (!b) return tolak(404, "Bukti tidak ditemukan.");
        const salah = periksaPutusan(b, terima, alasan, a, semula), status = terima ? "diterima" : "ditolak";
        if (salah) return { galat: salah };
        await tx.update(PB).set({ status, alasan: terima ? "" : teks(alasan), diperiksaId: a.id, diperiksaNama: a.nama, diperiksaPada: kini }).where(eq(PB.id, id));
        const [p] = await tx.select({ nomor: PT.nomor }).from(PT).where(eq(PT.id, b.programId)), [t] = await tx.select({ nama: PP.nama }).from(PP).where(and(eq(PP.programId, b.programId), eq(PP.kodeToko, b.kodeToko)));
        await catat(tx, b.programId, b.kodeToko, status, [t.nama, b.masa, terima ? "" : teks(alasan)].filter(Boolean).join(", "), a, kini);
        return { nomor: p.nomor, status };
    });
}
/** Alamat foto bukti yang boleh dilihat akun ini; null = tidak ada atau bukan haknya. */
export const fotoBukti = async (id: string, a: Akun): Promise<string | null> => (await baca<{ foto: string }>(sql`SELECT b.foto_url AS foto FROM program_toko_bukti b JOIN program_toko p ON p.id = b.program_id WHERE b.id = ${id}::uuid AND (b.dikirim_id = ${a.id} OR ${dalam(a.divisi)})`))[0]?.foto ?? null;
/** Foto bukti yang masih harus disimpan: sampai SIMPAN_HARI sesudah programnya berakhir. */
export const fotoDisimpan = async (hariIni = todayWita(new Date())): Promise<string[]> => (await baca<{ foto: string }>(sql`SELECT b.foto_url AS foto FROM program_toko_bukti b JOIN program_toko p ON p.id = b.program_id WHERE p.sampai >= ${hariIni}::date - ${SIMPAN_HARI}::int`)).map((x) => x.foto);
