/*
 * Tujuan: Isi layar Tutup Buku yang hanya membaca (owner Q554, Q559-Q586): keadaan tiap masa, syaratnya, pencocokan saldo, daftar akun dan isinya, jurnal yang dibuat orang, dan perubahan sesudah bulannya ditutup. Semua dari salinan Accurate; tidak ada panggilan ke Accurate saat layar dibuka.
 * Caller: app/api/tutup-buku, ./berkas. Uji: ./buku-pg.test.ts. Dependensi: ./aturan, ./cocok, ./db, ./jurnal, ./setelan, ./syarat. Main Functions: masaAwal, isiMasa, isiCocok, isiAkun, rinciAkun, isiJurnal, isiUbahan, isiAtur, menunggu. Side Effects: SELECT saja.
 */
import { sql } from "drizzle-orm";
import { baris } from "@/lib/gudang/db";
import { BULAN, akhirBulan, bulanGeser, bulanMasa, masaAda, namaMasa, type BarisRancangan, type JenisJurnal, type StatusMasa } from "./aturan";
import { COCOK, cocokKas, muatCocok, muatPerantara, sebabBeda } from "./cocok";
import { muatAkunNama, riwayatMasa, statusSemua } from "./db";
import { muatJurnal } from "./jurnal";
import { muatSetelan } from "./setelan";
import { muatSyarat, sidikMasa } from "./syarat";

const ISO = (k: ReturnType<typeof sql>) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
export type Masa = { masa: string; nama: string; status: StatusMasa; oleh: string; pada: string; /** Masanya sudah lewat, jadi boleh diajukan. */ berakhir: boolean; /** Pengajuan yang sedang menunggu pengesahan. */ ajuan: string };
async function daftarMasa(hariIni: string): Promise<Masa[]> {
    const status = await statusSemua();
    return masaAda(hariIni).map((m) => { const e = status.get(m); return { masa: m, nama: namaMasa(m), status: e?.status ?? "terbuka", oleh: e?.olehNama ?? "", pada: e?.pada ?? "", berakhir: akhirBulan(bulanMasa(m).at(-1)!) < hariIni, ajuan: e?.status === "diajukan" ? e.id : "" }; });
}
/** Yang dibuka lebih dulu: bulan terakhir yang sudah berakhir dan belum ditutup. */
const pilihAwal = (d: readonly Masa[]) => d.find((m) => m.berakhir && m.status !== "ditutup" && BULAN.test(m.masa)) ?? d[0];
export const masaAwal = async (hariIni: string) => pilihAwal(await daftarMasa(hariIni)).masa;
const baca = async () => (await baris<{ jurnal: string | null; saldo: string | null; mulai: string | null; belum: number }>(sql`SELECT (SELECT ${ISO(sql`max(dibaca_pada)`)} FROM jurnal_daftar) AS jurnal, (SELECT ${ISO(sql`max(dibaca_pada)`)} FROM akun_saldo) AS saldo, (SELECT min(tanggal)::text FROM akun_saldo) AS mulai, (SELECT count(*)::int FROM jurnal_daftar WHERE jenis = 'tangan' AND isi_total IS NULL) AS belum`))[0];
export async function isiMasa(masa: string, hariIni: string) {
    const daftar = await daftarMasa(hariIni), kini = daftar.find((m) => m.masa === masa) ?? pilihAwal(daftar), satu = bulanMasa(kini.masa).length === 1;
    const [syarat, riwayat, dibaca, ubah] = await Promise.all([satu ? muatSyarat(kini.masa, hariIni, await muatSetelan()) : [], riwayatMasa(kini.masa), baca(), ubahanSesudah(bulanMasa(kini.masa), 0)]);
    return { kini, syarat, sidik: satu ? sidikMasa(syarat) : "", riwayat, dibaca, bulan: satu ? [] : bulanMasa(kini.masa).map((b) => daftar.find((m) => m.masa === b) ?? { masa: b, nama: namaMasa(b), status: "terbuka" as const, oleh: "", pada: "", berakhir: false, ajuan: "" }), ubahan: ubah.jumlah };
}
export async function isiCocok(bulan: string, hariIni: string) {
    const setelan = await muatSetelan(), akhir = akhirBulan(bulan), perantara = new Set(Object.keys(setelan.perantara)), cocok = await muatCocok(akhir, hariIni), tanggal = akhir < hariIni ? akhir : cocok.tanggal ?? hariIni;
    const [kas, sebab, lain] = await Promise.all([cocokKas(tanggal, hariIni, perantara), cocok.tanggal ? sebabBeda(cocok.tanggal, hariIni) : null, baris<{ akun: string; nama: string; jenis: string; saldo: number }>(sql`SELECT akun, nama, jenis, saldo::float8 AS saldo FROM akun_saldo WHERE tanggal = ${cocok.tanggal}::date AND saldo <> 0
        AND jenis IN ('OTHER_CURRENT_ASSET', 'OTHER_ASSET', 'FIXED_ASSET', 'ACCUMULATED_DEPRECIATION', 'ACCOUNT_RECEIVABLE', 'ACCOUNT_PAYABLE', 'OTHER_CURRENT_LIABILITY', 'LONG_TERM_LIABILITY', 'EQUITY') AND akun NOT IN (${COCOK.piutang.akun}, ${COCOK.utang.akun}) ORDER BY abs(saldo) DESC`)]);
    return { bulan, tanggal, cocok, sebab, kas, /** Saldonya ada di Accurate, tetapi rinciannya belum ada di AccAPI. */ lain: lain.filter((a) => !perantara.has(a.akun)) };
}

// ---------------------------------------------------------------- akun (Q559, Q566)
export type BarisSaldoAkun = { akun: string; nama: string; jenis: string; saldo: number; /** Saldo pada akhir bulan sebelumnya; null = belum tersalin. */ dulu: number | null; jurnal: number };
export async function isiAkun(bulan: string, hariIni: string) {
    const akhir = akhirBulan(bulan), setelan = await muatSetelan(), dulu = akhirBulan(bulanGeser(bulan, -1));
    const [rows, perantara] = await Promise.all([baris<BarisSaldoAkun & { tanggal: string }>(sql`WITH t AS (SELECT max(tanggal) AS kini FROM akun_saldo WHERE tanggal <= ${akhir}::date), j AS (SELECT i.akun, count(DISTINCT i.jurnal_id)::int AS n FROM jurnal_isi i JOIN jurnal_daftar d ON d.id = i.jurnal_id WHERE d.tanggal BETWEEN ${`${bulan}-01`}::date AND ${akhir}::date GROUP BY 1)
        SELECT s.akun, s.nama, s.jenis, s.saldo::float8 AS saldo, l.saldo::float8 AS dulu, coalesce(j.n, 0) AS jurnal, s.tanggal::text AS tanggal FROM akun_saldo s JOIN t ON t.kini = s.tanggal LEFT JOIN akun_saldo l ON l.akun = s.akun AND l.tanggal = ${dulu}::date LEFT JOIN j ON j.akun = s.akun WHERE s.saldo <> 0 OR coalesce(l.saldo, 0) <> 0 OR j.n > 0 ORDER BY s.akun`), muatPerantara(setelan, akhir < hariIni ? akhir : hariIni, hariIni)]);
    return { bulan, tanggal: rows[0]?.tanggal ?? null, rows: rows.map(({ akun, nama, jenis, saldo, dulu, jurnal }) => ({ akun, nama, jenis, saldo, dulu, jurnal })), perantara: perantara.map(({ sisa, lama, ...p }) => ({ ...p, sisa: sisa.length, lama: lama.length, tertua: lama[0]?.tanggal ?? null })) };
}
export async function rinciAkun(akun: string, bulan: string, hariIni: string) {
    const akhir = akhirBulan(bulan), setelan = await muatSetelan(), atur = setelan.perantara[akun];
    const [nama, saldo, jurnal, perantara] = await Promise.all([baris<{ nama: string; jenis: string }>(sql`SELECT nama, jenis FROM akun_saldo WHERE akun = ${akun} ORDER BY tanggal DESC LIMIT 1`),
        baris<{ tanggal: string; saldo: number }>(sql`SELECT tanggal::text AS tanggal, saldo::float8 AS saldo FROM akun_saldo WHERE akun = ${akun} AND tanggal BETWEEN ${`${bulan}-01`}::date AND ${akhir}::date ORDER BY akun_saldo.tanggal DESC`),
        baris<{ id: number; tanggal: string; nomor: string; jenis: JenisJurnal; divisi: string; ket: string; nilai: number }>(sql`SELECT d.id::float8 AS id, d.tanggal::text AS tanggal, d.nomor, d.jenis, d.divisi, d.ket, sum(i.nilai)::float8 AS nilai FROM jurnal_isi i JOIN jurnal_daftar d ON d.id = i.jurnal_id WHERE i.akun = ${akun} AND d.tanggal BETWEEN ${`${bulan}-01`}::date AND ${akhir}::date GROUP BY d.id ORDER BY abs(sum(i.nilai)) DESC LIMIT 200`),
        atur ? muatPerantara({ ...setelan, perantara: { [akun]: atur } }, akhir < hariIni ? akhir : hariIni, hariIni) : []]);
    return nama[0] ? { akun, ...nama[0], bulan, saldo, jurnal, perantara: perantara[0] ? { ...perantara[0], sisa: perantara[0].sisa.slice(0, 300), jumlahSisa: perantara[0].sisa.length } : null } : null;
}

// ---------------------------------------------------------------- jurnal (Q560-Q565)
export type Rancangan = { id: string; asal: string; tanggal: string; divisi: string; keterangan: string; alasan: string; bukti: string; baris: BarisRancangan[]; nilai: number; status: "usulan" | "disetujui" | "ditolak" | "dibukukan" | "batal"; usulId: string; usulNama: string; usulPada: string; putusNama: string | null; putusAlasan: string; nomorJurnal: string };
export type Aturan = { id: string; kata: string; divisi: string; akun: string; alasan: string; mulai: string; sampai: string | null; status: "usulan" | "berlaku" | "ditolak"; usulId: string; usulNama: string; putusNama: string | null; putusAlasan: string };
export async function isiJurnal(bulan: string, maks = 200) {
    const setelan = await muatSetelan(), akhir = akhirBulan(bulan);
    const [jurnal, rancangan, aturan, akun, divisi] = await Promise.all([muatJurnal(`${bulan}-01`, akhir, ["tangan"], new Set(Object.keys(setelan.perantara))),
        baris<Rancangan>(sql`SELECT id::text AS id, asal, tanggal::text AS tanggal, divisi, keterangan, alasan, bukti, baris, nilai::float8 AS nilai, status, usul_id AS "usulId", usul_nama AS "usulNama", ${ISO(sql`usul_pada`)} AS "usulPada", putus_nama AS "putusNama", putus_alasan AS "putusAlasan", nomor_jurnal AS "nomorJurnal" FROM jurnal_rancang WHERE status IN ('usulan', 'disetujui') OR jurnal_rancang.tanggal BETWEEN ${`${bulan}-01`}::date AND ${akhir}::date ORDER BY status IN ('usulan', 'disetujui') DESC, usul_pada DESC LIMIT ${maks}`),
        baris<Aturan>(sql`SELECT id::text AS id, kata, divisi, akun, alasan, mulai::text AS mulai, sampai::text AS sampai, status, usul_id AS "usulId", usul_nama AS "usulNama", putus_nama AS "putusNama", putus_alasan AS "putusAlasan" FROM akun_aturan WHERE status <> 'ditolak' ORDER BY status = 'usulan' DESC, kata LIMIT 200`),
        muatAkunNama(), baris<{ d: string }>(sql`SELECT DISTINCT upper(btrim(name)) AS d FROM branch WHERE btrim(coalesce(name, '')) <> '' ORDER BY 1`)]);
    return { bulan, jurnal, rancangan, aturan, akun: [...akun].map(([no, nama]) => ({ no, nama })), divisi: divisi.map((x) => x.d) };
}

// ---------------------------------------------------------------- perubahan sesudah ditutup (Q582-Q584)
export type Ubahan = { id: number; nomor: string; jenis: "masuk" | "ubah" | "pindah" | "hapus"; divisi: string; tanggal: string; tanggalBaru: string | null; semula: number | null; menjadi: number | null; dilihat: string };
/** Hanya yang terlihat sesudah penutupan terakhir bulannya: yang sebelum itu sudah ikut disahkan. */
async function ubahanSesudah(bulan: readonly string[], maks: number) {
    const daftar = sql`${`{${bulan.join(",")}}`}::text[]`, isi = sql`WITH t AS (SELECT DISTINCT ON (masa) masa, jenis, pada FROM tutup_buku_event WHERE masa = ANY(${daftar}) ORDER BY masa, pada DESC),
        u AS (SELECT u.*, t.masa FROM jurnal_ubah u JOIN t ON t.jenis = 'sahkan' AND t.masa IN (to_char(u.tanggal, 'YYYY-MM'), to_char(u.tanggal_baru, 'YYYY-MM')) AND u.dilihat_pada > t.pada)`;
    const jumlah = (await baris<{ n: number; nilai: number }>(sql`${isi} SELECT count(DISTINCT id)::int AS n, coalesce(sum(abs(coalesce(menjadi, 0) - coalesce(semula, 0))), 0)::float8 AS nilai FROM u`))[0];
    return { jumlah, rows: !maks ? [] : await baris<Ubahan>(sql`${isi} SELECT DISTINCT ON (u.dilihat_pada, u.id) u.id::float8 AS id, nomor, jenis, divisi, tanggal::text AS tanggal, tanggal_baru::text AS "tanggalBaru", semula::float8 AS semula, menjadi::float8 AS menjadi, ${ISO(sql`dilihat_pada`)} AS dilihat FROM u ORDER BY u.dilihat_pada DESC, u.id DESC LIMIT ${maks}`) };
}
export async function isiUbahan(bulan: string, maks = 300) { const e = (await statusSemua()).get(bulan); return { bulan, status: e?.status ?? ("terbuka" as StatusMasa), pada: e?.pada ?? "", ...await ubahanSesudah([bulan], maks) }; }

export async function isiAtur() {
    const [setelan, akun] = await Promise.all([muatSetelan(), baris<{ no: string; nama: string; saldo: number }>(sql`SELECT akun AS no, nama, saldo::float8 AS saldo FROM akun_saldo WHERE tanggal = (SELECT max(tanggal) FROM akun_saldo) ORDER BY akun`)]);
    return { setelan, akun };
}
/** Untuk Beranda: masa yang menunggu pengesahan, dan usulan jurnal serta aturan akun yang menunggu persetujuan. */
export async function menunggu(): Promise<{ masa: number; usulan: number }> {
    const [r] = await baris<{ usulan: number }>(sql`SELECT ((SELECT count(*) FROM jurnal_rancang WHERE status = 'usulan') + (SELECT count(*) FROM akun_aturan WHERE status = 'usulan'))::int AS usulan`);
    return { masa: [...(await statusSemua()).values()].filter((e) => e.status === "diajukan").length, usulan: r.usulan };
}
