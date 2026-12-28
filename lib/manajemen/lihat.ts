/*
 * Tujuan: Isi layar Manajemen dari angka yang sudah dihitung (owner Q267-Q276, Q283, Q295-Q302, Q324-Q332): ringkasan, laba dan penyebab perubahannya, rincian sampai ke dokumennya, perkiraan penjualan, serta anggaran.
 * Caller: app/api/manajemen, ./berkas, lib/super-ai/keahlian. Uji: ./manajemen-pg.test.ts. Dependensi: ./aturan, ./db, ./hitung, lib/kas/lihat, lib/stok/db (penjualan hilang).
 * Main Functions: kepala, ringkas, laba, rinci, telusur, biayaRinci, perkiraan, isiAnggaran, isiKeputusan. Side Effects: DB read.
 */
import { sql, type SQL } from "drizzle-orm";
import { selisihHari, tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { hariIniKas } from "@/lib/kas/lihat";
import { sebabGalat } from "@/lib/sebab-galat";
import { penjualanHilang } from "@/lib/stok/db";
import { KOSONG, POKOK, SEJAK, UKURAN, bagiBiaya, bersih, kelompokAkun, kondisiDivisi, marginLaba, masalahDivisi, nilaiUkuran, rancangBulanan, sebabPerubahan, tambah, totalBiaya, untung, type Angka, type Biaya, type Kelompok, type Kondisi, type Masalah, type Sebab } from "./aturan";
import { akunAnggaran, daftarDivisi, daftarKeputusan, menunggu, muatAnggaran, muatSetelan, type BarisAjuan, type BarisKeputusan } from "./db";
import { TITIK, geserBulan } from "./hitung";
import type { Tingkat, Urut } from "./pilihan";

const ISO = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`, bulat = (n: number) => Math.round(n * 100) / 100;
const ANGKA = sql`bruto::float8 AS bruto, dpp::float8 AS dpp, pokok::float8 AS pokok, retur::float8 AS retur, retur_pokok::float8 AS "returPokok", faktur`;
type BarisAngka = Angka & { kunci: string; nama: string; qty: number };
const muat = (periode: string, tingkat: string) => baris<BarisAngka>(sql`SELECT kunci, nama, qty::float8 AS qty, ${ANGKA} FROM laba_angka WHERE periode = ${periode} AND tingkat = ${tingkat}`);
const peta = (r: readonly BarisAngka[]) => new Map(r.map((x) => [x.kunci, x as Angka]));

export type Cocok = { akun: string; accurate: number; kita: number };
export type Kepala = { /** Hari terakhir yang ikut dihitung. */ sampai: string | null; pada: string | null; /** Tanggal sejak September yang belum terbaca seluruhnya. */ belumHari: number; /** Faktur yang rinciannya belum tersimpan. */ belumFaktur: number; cocok: { dari: string; sampai: string; akun: Cocok[] } | null };
export async function kepala(hariIni: string): Promise<Kepala> {
    const dasar = tambahHari(hariIni, -1), [[h], [a], c] = await Promise.all([
        baris<{ n: number; belum: number }>(sql`SELECT (count(*) FILTER (WHERE kurang = 0))::int AS n, coalesce(sum(belum), 0)::int AS belum FROM laba_hari WHERE tanggal BETWEEN ${SEJAK}::date AND ${dasar}::date`),
        baris<{ sampai: string | null; pada: string | null }>(sql`SELECT max(sampai)::text AS sampai, ${ISO(sql`max(dihitung_pada)`)} AS pada FROM laba_angka`),
        baris<{ tanggal: string; akun: string; accurate: number; kita: number }>(sql`SELECT tanggal::text AS tanggal, akun, accurate::float8 AS accurate, kita::float8 AS kita FROM laba_cocok WHERE tanggal > ${hariIni}::date - 10 ORDER BY tanggal`)]);
    const awal = c[0]?.tanggal, akhir = c.at(-1)?.tanggal, pada = (t: string, no: string) => c.find((x) => x.tanggal === t && x.akun === no);
    const akun = awal && akhir && awal < akhir ? ["400001", "400002", "400003", POKOK].flatMap((no) => { const x = pada(awal, no), y = pada(akhir, no); return x && y ? [{ akun: no, accurate: bulat(y.accurate - x.accurate), kita: bulat(y.kita - x.kita) }] : []; }) : [];
    return { ...a, belumHari: Math.max(0, selisihHari(SEJAK, dasar) + 1 - h.n), belumFaktur: h.belum, // Tanpa keempat akunnya, "sama dengan Accurate" belum terbukti.
        cocok: akun.length === 4 ? { dari: awal!, sampai: akhir!, akun } : null };
}

type BarisBiaya = { divisi: string; akun: string; nama: string; kelompok: Kelompok; nilai: number };
/** Biaya dari jurnal pada masa itu, tiap akun dan divisi. Positif = mengurangi untung. */
async function biayaMasa(dari: string, sampai: string): Promise<BarisBiaya[]> {
    return (await baris<{ divisi: string; akun: string; nama: string | null; jenis: string | null; nilai: number }>(sql`SELECT b.divisi, b.akun, max(a.nama) AS nama, max(a.jenis) AS jenis, sum(b.nilai)::float8 AS nilai FROM laba_baris b LEFT JOIN laba_akun a ON a.no = b.akun WHERE b.tanggal BETWEEN ${dari}::date AND ${sampai}::date GROUP BY 1, 2`))
        .flatMap((r) => { const k = kelompokAkun(r.akun, r.jenis); return k && k !== "aset" ? [{ divisi: r.divisi, akun: r.akun, nama: r.nama ?? r.akun, kelompok: k, nilai: bulat(r.nilai) }] : []; });
}
const jumlahBiaya = (x: readonly BarisBiaya[]) => x.reduce<Biaya>((h, b) => ({ ...h, [b.kelompok]: bulat((h[b.kelompok] ?? 0) + b.nilai) }), {});
type MasaIni = { periode: string; dari: string; sampai: string };
const daftarMasa = () => baris<MasaIni>(sql`SELECT periode, dari::text AS dari, sampai::text AS sampai FROM laba_angka WHERE tingkat = 'total' ORDER BY periode DESC`);
/** Pembanding satu bulan: bulan berjalan dibandingkan dengan bulan lalu sampai hari kerja yang sama, bulan yang sudah selesai dengan bulan sebelumnya. */
const banding = (periode: string, masa: readonly MasaIni[], berjalan: string) => masa.find((m) => m.periode === (periode === "28" ? "28-1" : geserBulan(periode, -1) + (periode === berjalan ? "~" : ""))) ?? null;

export type Susunan = Angka & { bersih: number; untung: number; margin: number | null; biaya: Biaya; akhir: number };
const susun = (a: Angka, biaya: Biaya): Susunan => ({ ...a, bersih: bersih(a), untung: untung(a), margin: marginLaba(a), biaya, akhir: bulat(untung(a) - totalBiaya(biaya)) });
async function bandingkan(kini: MasaIni, dulu: MasaIni | null) {
    const [k, d, bk, bd] = await Promise.all([muat(kini.periode, "divisi"), dulu ? muat(dulu.periode, "divisi") : [], biayaMasa(kini.dari, kini.sampai), dulu ? biayaMasa(dulu.dari, dulu.sampai) : []]), pk = peta(k), pd = peta(d), jk = jumlahBiaya(bk), jd = jumlahBiaya(bd);
    return { pk, pd, bk, bd, kini: susun(tambah(k), jk), dulu: dulu ? susun(tambah(d), jd) : null, sebab: dulu ? sebabPerubahan(pd, pk, jd, jk) : null };
}

// ---------------------------------------------------------------- ringkasan (Q267, Q270, Q333, Q339)
export type BarisDivisi = { divisi: string; kondisi: Kondisi; masalah: Masalah[]; /** Keputusan yang sedang dikerjakan untuk divisi ini. */ ditangani: string[]; kini: { bersih: number; untung: number; margin: number | null }; dulu: { bersih: number; untung: number; margin: number | null } };
const rugiDivisi = (dari: string, sampai: string) => baris<{ divisi: string; barang: number; nilai: number }>(sql`SELECT divisi, count(*)::int AS barang, sum(rugi)::float8 AS nilai FROM (SELECT divisi, item_no, sum(pokok) - sum(dpp) AS rugi FROM laba_barang WHERE item_no <> '' AND tanggal BETWEEN ${dari}::date AND ${sampai}::date GROUP BY 1, 2 HAVING sum(dpp) > 0 AND sum(pokok) > sum(dpp)) x GROUP BY 1`);
export async function ringkas(hariIni: string, izin: ReadonlySet<string>) {
    const dasar = tambahHari(hariIni, -1), [k, masa, setelan, tunggu, putusan, hilang, kas, ramal] = await Promise.all([kepala(hariIni), daftarMasa(), muatSetelan(), menunggu(hariIni), daftarKeputusan(), penjualanHilang(),
        // Layar Kas yang gagal dibaca tidak menutup ringkasannya; bagiannya ditulis belum terbaca.
        hariIniKas(hariIni, izin).then((x) => ({ tersedia: x.tersedia, belum: x.belum, minimum: x.minimum, mendesak: x.tugas.filter((t) => t.mendesak).length })).catch((e) => { console.error("[manajemen] kas", sebabGalat(e)); return null; }), perkiraanBulan(hariIni.slice(0, 7))]);
    const bulan = masa.find((m) => m.periode === dasar.slice(0, 7)) ?? null, kini = masa.find((m) => m.periode === "28") ?? null;
    const [b, d28, d56, rugi, [hari], [baca]] = await Promise.all([bulan ? bandingkan(bulan, banding(bulan.periode, masa, dasar.slice(0, 7))) : null, muat("28", "divisi"), muat("28-1", "divisi"), kini ? rugiDivisi(kini.dari, kini.sampai) : [],
        baris<Angka>(sql`SELECT coalesce(sum(bruto) FILTER (WHERE jenis = 'jual'), 0)::float8 AS bruto, coalesce(sum(dpp) FILTER (WHERE jenis = 'jual'), 0)::float8 AS dpp, coalesce(sum(pokok) FILTER (WHERE jenis = 'jual'), 0)::float8 AS pokok, coalesce(sum(dpp) FILTER (WHERE jenis = 'retur'), 0)::float8 AS retur, coalesce(sum(pokok) FILTER (WHERE jenis = 'retur'), 0)::float8 AS "returPokok", (count(*) FILTER (WHERE jenis = 'jual'))::int AS faktur FROM laba_faktur WHERE tanggal = ${dasar}::date`),
        baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM laba_hari WHERE kurang = 0 AND tanggal > ${dasar}::date - 28 AND tanggal <= ${dasar}::date`)]);
    const lama = peta(d56), lengkap = baca.n === 28 && Boolean(kini), inti = (a: Angka) => ({ bersih: bersih(a), untung: untung(a), margin: marginLaba(a) });
    // Divisi yang berhenti berjualan tetap tampil; justru itu penurunan yang paling besar.
    const divisi = [...d28, ...d56.filter((x) => x.dpp > 0 && !d28.some((y) => y.kunci === x.kunci)).map((x) => ({ ...KOSONG, kunci: x.kunci }))].map((x): BarisDivisi => {
        const bahan = { kini: x, dulu: lama.get(x.kunci) ?? KOSONG, batas: setelan.batas[x.kunci] ?? setelan.batas[""] ?? null, rugi: rugi.find((r) => r.divisi === x.kunci) ?? { barang: 0, nilai: 0 } }, masalah = masalahDivisi(bahan);
        return { divisi: x.kunci, kondisi: kondisiDivisi(bahan, masalah, lengkap), masalah, ditangani: putusan.filter((p) => p.status === "berjalan" && p.divisi === x.kunci).map((p) => p.putusan), kini: inti(x), dulu: inti(bahan.dulu) };
    }).sort((x, y) => (y.masalah[0]?.rupiah ?? 0) - (x.masalah[0]?.rupiah ?? 0) || y.kini.bersih - x.kini.bersih);
    return {
        kepala: k, kemarin: { tanggal: dasar, ...inti(hari), faktur: hari.faktur, terbaca: k.sampai === dasar && hari.faktur > 0 }, bulan: bulan && b ? { ...bulan, kini: b.kini, dulu: b.dulu, sebab: b.sebab } : null, ramal, kas, divisi, batasAda: Object.keys(setelan.batas).length > 0,
        hilang: { sejak: hilang.sejak, nilai: hilang.rows.reduce((t, r) => t + r.perkiraanRp, 0), barang: hilang.rows.filter((r) => r.kini).length, teratas: hilang.rows.slice(0, 3).map((r) => r.nama) }, tunggu, lewat: putusan.filter((p) => p.status === "berjalan" && p.evaluasi <= hariIni).map((p) => ({ id: p.id, masalah: p.masalah, evaluasi: p.evaluasi })),
    };
}

// ---------------------------------------------------------------- laba (Q269, Q295-Q299)
export type BarisLabaDivisi = Susunan & { divisi: string; dulu: { bersih: number; untung: number } | null };
export async function laba(hariIni: string, pilih: string) {
    const [k, masa, setelan] = await Promise.all([kepala(hariIni), daftarMasa(), muatSetelan()]), bulan = masa.filter((m) => /^\d{4}-\d{2}$/.test(m.periode)), berjalan = tambahHari(hariIni, -1).slice(0, 7), kini = masa.find((m) => m.periode === pilih && !m.periode.endsWith("~") && m.periode !== "28-1") ?? bulan[0] ?? null;
    if (!kini) return { kepala: k, bulan: [], masa: null };
    const dulu = banding(kini.periode, masa, berjalan), [b, urut] = await Promise.all([bandingkan(kini, dulu), Promise.all(bulan.slice(0, 13).map(async (m) => { const [[t], by] = await Promise.all([muat(m.periode, "total"), biayaMasa(m.dari, m.sampai)]); return { ...m, ...susun(t ?? KOSONG, jumlahBiaya(by)) }; }))]);
    const bagi = bagiBiaya(b.bk, b.pk, setelan.bagi);
    const divisi = [...b.pk].map(([d, a]): BarisLabaDivisi => ({ divisi: d, ...susun(a, bagi.per.get(d) ?? {}), dulu: b.dulu ? { bersih: bersih(b.pd.get(d) ?? KOSONG), untung: untung(b.pd.get(d) ?? KOSONG) } : null })).sort((x, y) => y.akhir - x.akhir);
    const akun = new Map<string, { akun: string; nama: string; kelompok: Kelompok; nilai: number; dulu: number }>();
    for (const [rows, f] of [[b.bk, "nilai"], [b.bd, "dulu"]] as const) for (const r of rows) { const x = akun.get(r.akun) ?? { akun: r.akun, nama: r.nama, kelompok: r.kelompok, nilai: 0, dulu: 0 }; x[f] = bulat(x[f] + r.nilai); akun.set(r.akun, x); }
    return { kepala: k, bulan: urut, masa: kini, banding: dulu, kini: b.kini, dulu: b.dulu, sebab: b.sebab, divisi, sisaBagi: bagi.sisa, bagi: setelan.bagi, akun: [...akun.values()].sort((x, y) => Math.abs(y.nilai) - Math.abs(x.nilai)) };
}
const polaCari = (t: string) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
export type BarisRinci = { kunci: string; nama: string; bersih: number; untung: number; margin: number | null; retur: number; faktur: number; qty: number; dulu: { bersih: number; untung: number } | null };
/** Daftar satu tingkat. "margin" hanya memuat yang penjualannya di atas nilai tengah, supaya toko besar yang untungnya kecil terlihat lebih dulu (Q299). */
export async function rinci(hariIni: string, periode: string, tingkat: Tingkat, urut: Urut, cari: string, batas = 200): Promise<{ rows: BarisRinci[]; semua: number } | null> {
    const masa = await daftarMasa(), kini = masa.find((m) => m.periode === periode);
    if (!kini) return null;
    const dulu = banding(kini.periode, masa, tambahHari(hariIni, -1).slice(0, 7)), B = sql`(k.dpp - k.retur)`, U = sql`(k.dpp - k.pokok - k.retur + k.retur_pokok)`, UD = sql`coalesce(d.dpp - d.pokok - d.retur + d.retur_pokok, 0)`;
    const urutan = { penjualan: sql`${B} DESC`, untung: sql`${U} DESC`, margin: sql`${U} / nullif(${B}, 0) ASC NULLS LAST`, turun: sql`${U} - ${UD} ASC`, retur: sql`k.retur DESC` }[urut];
    const r = await baris<BarisAngka & { db: number; du: number; semua: number }>(sql`WITH k AS (SELECT * FROM laba_angka WHERE periode = ${kini.periode} AND tingkat = ${tingkat} AND (${cari === ""} OR nama ILIKE ${polaCari(cari)} OR kunci ILIKE ${polaCari(cari)})), t AS (SELECT coalesce(percentile_cont(0.5) WITHIN GROUP (ORDER BY dpp - retur), 0) AS v FROM k WHERE dpp > retur)
        SELECT k.kunci, k.nama, k.qty::float8 AS qty, k.bruto::float8 AS bruto, k.dpp::float8 AS dpp, k.pokok::float8 AS pokok, k.retur::float8 AS retur, k.retur_pokok::float8 AS "returPokok", k.faktur, coalesce(d.dpp - d.retur, 0)::float8 AS db, ${UD}::float8 AS du, count(*) OVER ()::int AS semua
        FROM k CROSS JOIN t LEFT JOIN laba_angka d ON d.periode = ${dulu?.periode ?? ""} AND d.tingkat = k.tingkat AND d.kunci = k.kunci WHERE ${urut !== "margin"} OR ${B} > t.v ORDER BY ${urutan}, k.kunci LIMIT ${batas}`);
    return { semua: r[0]?.semua ?? 0, rows: r.map((x) => ({ kunci: x.kunci, nama: x.nama, bersih: bersih(x), untung: untung(x), margin: marginLaba(x), retur: x.retur, faktur: x.faktur, qty: x.qty, dulu: dulu ? { bersih: x.db, untung: x.du } : null })) };
}
export type BarisTelusur = { kunci: string; judul: string; ket: string; bersih: number; untung: number };
/** Isi satu baris rincian: faktur dan returnya, atau barang di dalam principal, kategori, dan merek. */
export async function telusur(periode: string, tingkat: Tingkat, kunci: string): Promise<{ jenis: "dokumen" | "barang" | "hari"; rows: BarisTelusur[]; semua: number } | null> {
    const m = (await daftarMasa()).find((x) => x.periode === periode);
    if (!m) return null;
    const masa = sql`tanggal BETWEEN ${m.dari}::date AND ${m.sampai}::date`;
    if (tingkat === "barang") { const r = await baris<BarisTelusur & { semua: number }>(sql`SELECT tanggal::text || '|' || divisi AS kunci, tanggal::text AS judul, divisi AS ket, (dpp - retur)::float8 AS bersih, (dpp - pokok - retur + retur_pokok)::float8 AS untung, count(*) OVER ()::int AS semua FROM laba_barang WHERE ${masa} AND item_no = ${kunci} ORDER BY tanggal DESC, divisi LIMIT 200`); return { jenis: "hari", rows: r, semua: r[0]?.semua ?? 0 }; }
    if (tingkat === "principal" || tingkat === "kategori" || tingkat === "merek") {
        const { milikSql, muatPeta } = await import("@/lib/profil-principal/peta"), saring = tingkat === "principal" ? sql`coalesce((SELECT min(principal) FROM milik WHERE milik.item_no = b.item_no), CASE WHEN b.item_no = '' THEN '-' ELSE '' END) = ${kunci}` : tingkat === "kategori" ? sql`EXISTS (SELECT 1 FROM barang_katalog k WHERE k.item_no = b.item_no AND upper(btrim(k.kategori)) = ${kunci})` : sql`EXISTS (SELECT 1 FROM barang_katalog k WHERE k.item_no = b.item_no AND upper(btrim(k.merek)) = ${kunci})`;
        const r = await baris<BarisTelusur & { semua: number }>(sql`WITH ${milikSql(await muatPeta())} SELECT b.kunci, b.nama AS judul, b.kunci AS ket, (b.dpp - b.retur)::float8 AS bersih, (b.dpp - b.pokok - b.retur + b.retur_pokok)::float8 AS untung, count(*) OVER ()::int AS semua FROM (SELECT kunci AS item_no, * FROM laba_angka WHERE periode = ${periode} AND tingkat = 'barang') b WHERE ${saring} ORDER BY abs(b.dpp - b.retur) DESC, b.kunci LIMIT 200`);
        return { jenis: "barang", rows: r, semua: r[0]?.semua ?? 0 };
    }
    const { tokoSql } = await import("@/lib/kas/ramal"), toko = tokoSql(sql`f.customer_no`), milik = { divisi: sql`f.divisi = ${kunci}`, sales: sql`f.salesman_id::text = ${kunci}`, toko: sql`${toko} = ${kunci}`,
        kota: sql`coalesce((SELECT upper(btrim(j.kota)) FROM jks_master j WHERE j.is_active AND btrim(coalesce(j.kota, '')) <> '' AND ${tokoSql(sql`j.cust_code`)} = ${toko} ORDER BY j.updated_at DESC LIMIT 1), '') = ${kunci}` }[tingkat];
    const r = await baris<BarisTelusur & { semua: number }>(sql`SELECT f.nomor AS kunci, f.nomor AS judul, to_char(f.tanggal, 'DD/MM/YYYY') || ', ' || coalesce((SELECT c.name FROM customer c WHERE c."customerNo" = f.customer_no LIMIT 1), nullif(f.customer_no, ''), 'toko belum terbaca') AS ket,
        (CASE jenis WHEN 'jual' THEN dpp ELSE -dpp END)::float8 AS bersih, (CASE jenis WHEN 'jual' THEN dpp - pokok ELSE pokok - dpp END)::float8 AS untung, count(*) OVER ()::int AS semua FROM laba_faktur f WHERE f.${masa} AND ${milik} ORDER BY abs(dpp) DESC, nomor LIMIT 200`);
    return { jenis: "dokumen", rows: r, semua: r[0]?.semua ?? 0 };
}
/** Jurnal di balik satu akun biaya. */
export async function biayaRinci(periode: string, akun: string): Promise<{ rows: { nomor: string; tanggal: string; divisi: string; ket: string; nilai: number }[]; semua: number } | null> {
    const m = (await daftarMasa()).find((x) => x.periode === periode);
    if (!m) return null;
    const r = await baris<{ nomor: string; tanggal: string; divisi: string; ket: string; nilai: number; semua: number }>(sql`SELECT nomor, tanggal::text AS tanggal, divisi, ket, nilai::float8 AS nilai, count(*) OVER ()::int AS semua FROM laba_baris WHERE akun = ${akun} AND tanggal BETWEEN ${m.dari}::date AND ${m.sampai}::date ORDER BY abs(nilai) DESC, nomor LIMIT 200`);
    return { rows: r, semua: r[0]?.semua ?? 0 };
}

// ---------------------------------------------------------------- perkiraan penjualan (Q324-Q332)
export type Perkiraan = { bulan: string; divisi: string; dasar: string; nilai: number; rendah: number; tinggi: number; sederhana: number; target: number | null; /** Divisi yang ada penjualannya tetapi belum punya target; hanya di baris seluruh perusahaan. */ tanpaTarget: number; berjalan: number; hari: number; sisa: number; koreksi: { nilai: number; semula: number; alasan: string; oleh: string; pada: string } | null };
const ramalSql = (syarat: SQL) => sql`SELECT r.bulan, r.divisi, r.dasar::text AS dasar, r.nilai::float8 AS nilai, r.rendah::float8 AS rendah, r.tinggi::float8 AS tinggi, r.sederhana::float8 AS sederhana, r.target::float8 AS target, r.berjalan::float8 AS berjalan, r.hari, r.sisa,
    CASE WHEN r.divisi = '' THEN (SELECT count(*) FROM (SELECT DISTINCT ON (y.divisi) y.target, y.nilai FROM ramal_jual y WHERE y.bulan = r.bulan AND y.divisi <> '' ORDER BY y.divisi, y.dasar DESC) z WHERE z.target IS NULL AND z.nilai > 0) ELSE 0 END::int AS "tanpaTarget",
    (SELECT jsonb_build_object('nilai', k.nilai::float8, 'semula', k.semula::float8, 'alasan', k.alasan, 'oleh', k.oleh_nama, 'pada', ${ISO(sql`k.pada`)}) FROM ramal_koreksi k WHERE k.bulan = r.bulan AND k.divisi = r.divisi ORDER BY k.pada DESC LIMIT 1) AS koreksi
    FROM (SELECT DISTINCT ON (bulan, divisi) * FROM ramal_jual WHERE ${syarat} ORDER BY bulan, divisi, dasar DESC) r ORDER BY r.bulan, r.nilai DESC`;
const perkiraanBulan = async (bulan: string): Promise<Perkiraan | null> => (await baris<Perkiraan>(ramalSql(sql`bulan = ${bulan} AND divisi = ''`)))[0] ?? null;
export type Ketepatan = { hari: number; n: number; selisih: number; condong: number; sederhana: number };
export async function perkiraan(hariIni: string) {
    const kini = hariIni.slice(0, 7), depan = geserBulan(kini, 1), [rows, nilai, lalu, nyata] = await Promise.all([baris<Perkiraan>(ramalSql(sql`bulan IN (${kini}, ${depan})`)),
        // Ketepatan dinilai dari perkiraan yang dibuat pada hari kerja tertentu, dibandingkan dengan penjualan bulan itu sesudah selesai.
        baris<{ hari: number; divisi: boolean; n: number; selisih: number; condong: number; sederhana: number }>(sql`WITH n AS (SELECT to_char(tanggal, 'YYYY-MM') AS bulan, upper(btrim(cabang)) AS divisi, sum(dpp)::float8 AS v FROM omzet_barang_hari WHERE tanggal < ${`${kini}-01`}::date GROUP BY 1, 2),
            m AS (SELECT * FROM n UNION ALL SELECT bulan, '', sum(v) FROM n GROUP BY 1), r AS (SELECT DISTINCT ON (r.bulan, r.divisi, t.k) r.*, t.k FROM ramal_jual r JOIN (VALUES ${sql.join(TITIK.map((t) => sql`(${t}::int)`), sql`, `)}) t(k) ON r.hari = t.k WHERE r.bulan < ${kini} AND (t.k > 0 OR r.dasar < (r.bulan || '-01')::date) ORDER BY r.bulan, r.divisi, t.k, r.dasar DESC)
            SELECT r.k AS hari, r.divisi <> '' AS divisi, count(*)::int AS n, avg(abs(r.nilai / m.v - 1))::float8 AS selisih, avg(r.nilai / m.v - 1)::float8 AS condong, avg(abs(r.sederhana / m.v - 1))::float8 AS sederhana FROM r JOIN m ON m.bulan = r.bulan AND m.divisi = r.divisi AND m.v > 0 GROUP BY 1, 2 ORDER BY 1`),
        baris<{ bulan: string; divisi: string; v: number }>(sql`SELECT to_char(tanggal, 'YYYY-MM') AS bulan, divisi, sum(nilai)::float8 AS v FROM (SELECT tanggal, divisi, nilai FROM jual_lama UNION ALL SELECT tanggal, upper(btrim(cabang)), dpp FROM omzet_barang_hari WHERE tanggal >= date '2026-06-01') x WHERE to_char(tanggal, 'YYYY-MM') IN (${geserBulan(kini, -12)}, ${geserBulan(depan, -12)}) GROUP BY 1, 2`),
        baris<{ bulan: string; divisi: string; v: number }>(sql`SELECT to_char(tanggal, 'YYYY-MM') AS bulan, upper(btrim(cabang)) AS divisi, sum(dpp)::float8 AS v FROM omzet_barang_hari WHERE tanggal >= ${`${geserBulan(kini, -5)}-01`}::date AND tanggal < ${`${kini}-01`}::date GROUP BY 1, 2`)]);
    const tahunLalu = (b: string, d: string) => { const x = lalu.filter((y) => y.bulan === geserBulan(b, -12) && (!d || y.divisi === d)); return x.length ? bulat(x.reduce((t, y) => t + y.v, 0)) : null; }, riwayat = (d: string) => [-5, -4, -3, -2, -1].map((i) => geserBulan(kini, i)).map((b) => ({ bulan: b, nilai: bulat(nyata.filter((y) => y.bulan === b && (!d || y.divisi === d)).reduce((t, y) => t + y.v, 0)) }));
    const tepat = (divisi: boolean): Ketepatan[] => nilai.filter((x) => x.divisi === divisi).map(({ hari, n, selisih, condong, sederhana }) => ({ hari, n, selisih, condong, sederhana }));
    return { kini, depan, rows: rows.map((r) => ({ ...r, tahunLalu: tahunLalu(r.bulan, r.divisi) })), riwayat: riwayat(""), ketepatan: { perusahaan: tepat(false), divisi: tepat(true) } };
}

// ---------------------------------------------------------------- anggaran dan keputusan
export type BarisRancangan = { akun: string; nama: string; kelompok: Kelompok | "aset"; bulan: { bulan: string; nilai: number }[]; usul: number; janggal: { bulan: string; nilai: number }[] };
export async function isiAnggaran(hariIni: string, tahun: number) {
    const [a, akun, divisi, nyata, k] = await Promise.all([muatAnggaran(tahun), akunAnggaran(), daftarDivisi(),
        // Hanya bulan yang sudah selesai; bulan berjalan akan membuat rancangannya terlalu kecil.
        baris<{ akun: string; bulan: string; n: number }>(sql`SELECT akun, to_char(tanggal, 'YYYY-MM') AS bulan, sum(nilai)::float8 AS n FROM laba_baris WHERE tanggal < ${`${hariIni.slice(0, 7)}-01`}::date AND tanggal >= ${`${geserBulan(hariIni.slice(0, 7), -12)}-01`}::date GROUP BY 1, 2`), kepala(hariIni)]);
    const bulan = [...new Set(nyata.map((x) => x.bulan))].sort();
    const rancangan = akun.flatMap((x): BarisRancangan[] => { if (x.kelompok === "aset") return []; const b = bulan.map((t) => ({ bulan: t, nilai: bulat(nyata.find((y) => y.akun === x.no && y.bulan === t)?.n ?? 0) })), r = rancangBulanan(b); return b.some((y) => y.nilai > 0) ? [{ akun: x.no, nama: x.nama, kelompok: x.kelompok, bulan: b, usul: r.nilai, janggal: r.janggal }] : []; }).sort((x, y) => y.usul - x.usul);
    // Petugas anggaran tidak melihat laba, jadi pencocokan saldo penjualan dan harga pokok tidak ikut dikirim.
    return { kepala: { belumHari: k.belumHari }, tahun, ...a, akun, divisi, rancangan };
}
export type KeputusanKini = BarisKeputusan & { /** Angka 28 hari terakhir saat ini. */ kini: number | null; lewat: boolean };
export async function isiKeputusan(hariIni: string) {
    const [rows, total, divisi] = await Promise.all([daftarKeputusan(), muat("28", "total"), muat("28", "divisi")]), p = peta(divisi);
    return { rows: rows.map((r): KeputusanKini => ({ ...r, kini: nilaiUkuran(r.ukuran, r.divisi ? p.get(r.divisi) : total[0]), lewat: r.status === "berjalan" && r.evaluasi <= hariIni })), divisi: [...p.keys()].sort(), angka: Object.fromEntries([["", total[0]] as const, ...p].map(([d, a]) => [d, Object.fromEntries((Object.keys(UKURAN) as (keyof typeof UKURAN)[]).map((u) => [u, nilaiUkuran(u, a)]))])) };
}
/** Bahan simulasi: 28 hari terakhir seluruh perusahaan dan tiap divisi, beserta biaya yang ditanggungnya. */
export async function isiSimulasi() {
    const masa = (await daftarMasa()).find((m) => m.periode === "28");
    if (!masa) return { masa: null, rows: [] };
    const [d, by, s] = await Promise.all([muat("28", "divisi"), biayaMasa(masa.dari, masa.sampai), muatSetelan()]), p = peta(d), b = bagiBiaya(by, p, s.bagi), inti = ({ bruto, dpp, pokok, retur, returPokok, faktur }: Angka) => ({ bruto, dpp, pokok, retur, returPokok, faktur });
    return { masa, rows: [{ divisi: "", angka: inti(tambah(d)), biaya: totalBiaya(jumlahBiaya(by)) }, ...[...p].map(([divisi, a]) => ({ divisi, angka: inti(a), biaya: totalBiaya(b.per.get(divisi) ?? {}) })).sort((x, y) => y.angka.dpp - x.angka.dpp)] };
}
export type IsiRingkas = Awaited<ReturnType<typeof ringkas>>;
export type IsiLaba = Awaited<ReturnType<typeof laba>>;
export type IsiPerkiraan = Awaited<ReturnType<typeof perkiraan>>;
export type IsiAnggaran = Awaited<ReturnType<typeof isiAnggaran>>;
export type IsiKeputusan = Awaited<ReturnType<typeof isiKeputusan>>;
export type IsiSimulasi = Awaited<ReturnType<typeof isiSimulasi>>;
export type { BarisAjuan, Sebab };
