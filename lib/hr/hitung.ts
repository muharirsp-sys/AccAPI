/*
 * Tujuan: Menghitung kehadiran tiap orang tiap hari dari absen, laporan mesin, kunjungan toko (ao_control_daily), dan perjalanan driver (kirim_perjalanan), dibandingkan dengan jadwal dan pengajuan yang disetujui (owner Q360-Q366). Kunjungan dan perjalanan dibaca langsung, tidak disalin.
 * Caller: ./lihat, ./saya, ./ajuan, ./absen. Uji: ./hr-pg.test.ts. Dependensi: ./aturan, ./dasar, tabel kalender_kerja. Main Functions: muatJadwal, daftarOrang, hitungKehadiran, jadwalOrang. Side Effects: hanya SELECT.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { hariKerja, type UbahanKalender } from "../kalender-kerja";
import { geser, jamHari, janggal, nilaiHari, polaHari, type BuktiKerja, type Catatan, type JamHari, type JenisJanggal, type JenisTugas, type NilaiHari, type Pakai, type Pola, type Titik } from "./aturan";
import { baris, berlakuPada, masihBekerja } from "./dasar";

type X = Pick<Tx, "execute">;
const uuids = (v: readonly string[]) => sql`${sql.param([...v])}::uuid[]`, teksArr = (v: readonly string[]) => sql`${sql.param([...v])}::text[]`;

export type Jadwal = { pola: Map<string, Pola>; pakai: Pakai[]; kalender: UbahanKalender[]; tugas: { karyawanId: string; bagianId: string; mulai: string; selesai: string | null }[] };
export async function muatJadwal(dari: string, sampai: string, x: X = db): Promise<Jadwal> {
    const [pola, pakai, kalender, tugas] = await Promise.all([
        baris<{ id: string; jam: JamHari[]; toleransi: number }>(sql`SELECT id, jam, toleransi FROM hr.pola`, x),
        baris<Pakai>(sql`SELECT lingkup, lingkup_id AS "lingkupId", pola_id AS "polaId", to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai, urut::int FROM hr.pakai_pola WHERE mulai <= ${sampai}::date AND (selesai IS NULL OR selesai >= ${dari}::date)`, x),
        baris<UbahanKalender>(sql`SELECT to_char(tanggal, 'YYYY-MM-DD') AS tanggal, principle, kerja, keterangan FROM kalender_kerja WHERE principle = '' AND tanggal BETWEEN ${dari}::date AND ${sampai}::date ORDER BY id`, x),
        baris<Jadwal["tugas"][number]>(sql`SELECT t.karyawan_id AS "karyawanId", j.bagian_id AS "bagianId", to_char(t.mulai, 'YYYY-MM-DD') AS mulai, to_char(t.selesai, 'YYYY-MM-DD') AS selesai FROM hr.tugas t JOIN hr.jabatan j ON j.id = t.jabatan_id WHERE t.jenis = 'utama' AND t.batal_alasan = '' AND t.mulai <= ${sampai}::date AND (t.selesai IS NULL OR t.selesai >= ${dari}::date)`, x),
    ]);
    return { pola: new Map(pola.map((p) => [p.id, p])), pakai, kalender, tugas };
}
/** Jam kerja orang itu pada satu tanggal, memakai bagiannya pada tanggal tersebut. */
export const jadwalOrang = (j: Jadwal, karyawanId: string) => (t: string) => jamHari(t, polaHari(t, { id: karyawanId, bagianId: j.tugas.find((x) => x.karyawanId === karyawanId && x.mulai <= t && (!x.selesai || x.selesai >= t))?.bagianId ?? null }, j.pakai, j.pola), j.kalender);

export type Orang = { id: string; nomor: string; nama: string; userId: string | null; bagianId: string | null; bagian: string; jabatanId: string | null; jabatan: string; jenis: JenisTugas | null; atasanId: string | null; atasan: string; divisi: string[]; area: string; masa: boolean };
/** Karyawan yang masih bekerja pada tanggal itu beserta jabatan utamanya. `sejak` = ikutkan yang keluar di antara sejak dan t, dengan jabatan terakhirnya. `masa` = tanggal masuknya sudah dicatat. */
export const daftarOrang = (t: string, x: X = db, hanya?: readonly string[], sejak = t) => baris<Orang>(sql`SELECT k.id, k.nomor, k.nama, k.user_id AS "userId", j.bagian_id AS "bagianId", coalesce(b.nama, '') AS bagian, j.id AS "jabatanId", coalesce(j.nama, '') AS jabatan, u.jenis, u.atasan_id AS "atasanId", coalesce(s.nama, '') AS atasan, coalesce(u.divisi, '[]') AS divisi, coalesce(u.area, '') AS area,
        EXISTS (SELECT 1 FROM hr.masa_kerja m WHERE m.karyawan_id = k.id AND m.batal_alasan = '') AS masa
    FROM hr.karyawan k LEFT JOIN LATERAL (SELECT t.* FROM hr.tugas t WHERE t.karyawan_id = k.id AND t.jenis = 'utama' AND ${berlakuPada(t, sejak)} ORDER BY t.mulai DESC LIMIT 1) u ON true LEFT JOIN hr.jabatan j ON j.id = u.jabatan_id LEFT JOIN hr.bagian b ON b.id = j.bagian_id LEFT JOIN hr.karyawan s ON s.id = u.atasan_id
    WHERE k.digabung_ke IS NULL AND ${masihBekerja(sql`k.id`, t, sejak)} AND ${hanya ? sql`k.id = ANY(${uuids(hanya)})` : sql`true`} ORDER BY k.nama, k.nomor`, x);

export type Hari = NilaiHari & { tanggal: string; karyawanId: string; janggal: { jenis: JenisJanggal; rinci: string }[]; catatan: { arah: "masuk" | "pulang"; pada: string; sumber: Catatan["sumber"]; lokasi: string; kegiatan: string; catatan: string; oleh: string; susulan: string | null }[] };
type BarisHadir = { karyawanId: string; tanggal: string; arah: "masuk" | "pulang"; sumber: Catatan["sumber"]; pada: string; selisihJam: number | null; diterima: string; lat: number | null; lng: number | null; lokasi: string; kegiatan: string; catatan: string; oleh: string };
/** Laporan mesin yang dimasukkan lagi sesudah jam kerjanya dibetulkan menggantikan bacaan lama untuk ketukan yang sama; `dilewati` = ketukan itu kini tidak dipakai, misalnya karena menempel dua kali. Dipakai dengan `hr.hadir h`. */
export const BACAAN_AKHIR = sql`NOT (h.sumber = 'mesin' AND EXISTS (SELECT 1 FROM hr.hadir b WHERE b.karyawan_id = h.karyawan_id AND b.sumber = 'mesin' AND b.pada = h.pada AND b.diterima_pada > h.diterima_pada AND b.tanggal BETWEEN h.tanggal - 2 AND h.tanggal + 2))`, BACAAN_TERBARU = sql`h.arah <> 'dilewati' AND ${BACAAN_AKHIR}`;
/** Satu baris per orang per tanggal, hanya pada tanggal ia bekerja. `titik` = ikut memeriksa perpindahan lokasi; dipakai untuk rentang pendek. */
export async function hitungKehadiran(q: { dari: string; sampai: string; orang?: readonly string[]; titik?: boolean; kini: Date }, x: X = db): Promise<Hari[]> {
    const { dari, sampai } = q, pilih = (kolom: ReturnType<typeof sql>) => (q.orang ? sql`${kolom} = ANY(${uuids(q.orang)})` : sql`true`);
    const orang = await baris<{ id: string; userId: string | null; kode: string[] }>(sql`SELECT k.id, k.user_id AS "userId", coalesce(array_agg(h.kode) FILTER (WHERE h.kode IS NOT NULL), '{}') AS kode FROM hr.karyawan k LEFT JOIN hr.kode h ON h.karyawan_id = k.id WHERE k.digabung_ke IS NULL AND ${pilih(sql`k.id`)} GROUP BY k.id`, x);
    if (!orang.length) return [];
    const akun = orang.flatMap((o) => (o.userId ? [o.userId] : [])), kode = orang.flatMap((o) => o.kode);
    // Kunjungan lama belum mencatat petugasnya: pemilik kodenya yang dianggap berkunjung.
    const milik = sql`(a.petugas_id = ANY(${teksArr(akun)}) OR (a.petugas_id IS NULL AND a.sales_code = ANY(${teksArr(kode)})))`, UTC = (k: string) => sql.raw(`(a.${k} AT TIME ZONE 'UTC')`);
    const [jadwal, hadir, ajuan, masa, tanya, kunjungan, jalan, titik] = await Promise.all([
        muatJadwal(dari, sampai, x),
        baris<BarisHadir>(sql`SELECT karyawan_id AS "karyawanId", to_char(tanggal, 'YYYY-MM-DD') AS tanggal, arah, sumber, pada, selisih_jam AS "selisihJam", diterima_pada AS diterima, lat, lng, lokasi, kegiatan, catatan, oleh_nama AS oleh FROM hr.hadir h WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date AND ${pilih(sql`karyawan_id`)} AND ${BACAAN_TERBARU} ORDER BY diterima_pada, pada`, x),
        baris<{ karyawanId: string; jenis: "cuti" | "izin" | "sakit"; dari: string; sampai: string }>(sql`SELECT karyawan_id AS "karyawanId", jenis, to_char(dari, 'YYYY-MM-DD') AS dari, to_char(sampai, 'YYYY-MM-DD') AS sampai FROM hr.ajuan WHERE status = 'disetujui' AND jenis IN ('cuti', 'izin', 'sakit') AND dari <= ${sampai}::date AND sampai >= ${dari}::date AND ${pilih(sql`karyawan_id`)}`, x),
        baris<{ karyawanId: string; mulai: string; selesai: string | null }>(sql`SELECT karyawan_id AS "karyawanId", to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai FROM hr.masa_kerja WHERE batal_alasan = '' AND ${pilih(sql`karyawan_id`)}`, x),
        baris<{ karyawanId: string; tanggal: string; jenis: string }>(sql`SELECT karyawan_id AS "karyawanId", to_char(tanggal, 'YYYY-MM-DD') AS tanggal, jenis FROM hr.hadir_tanya WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date AND ${pilih(sql`karyawan_id`)}`, x),
        baris<{ akun: string | null; kode: string; tanggal: string; pertama: string; terakhir: string; n: number }>(sql`SELECT a.petugas_id AS akun, a.sales_code AS kode, a.date AS tanggal, min(${UTC("checkin_at")}) AS pertama, max(coalesce(${UTC("checkout_at")}, ${UTC("checkin_at")})) AS terakhir, count(*)::int AS n FROM ao_control_daily a WHERE a.date BETWEEN ${dari} AND ${sampai} AND a.checkin_at IS NOT NULL AND ${milik} GROUP BY 1, 2, 3`, x),
        baris<{ akun: string; tanggal: string; pertama: string; terakhir: string; n: number }>(sql`SELECT driver_id AS akun, to_char(tanggal, 'YYYY-MM-DD') AS tanggal, min(berangkat_pada) AS pertama, max(coalesce(kembali_pada, berangkat_pada)) AS terakhir, count(*)::int AS n FROM kirim_perjalanan WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date AND berangkat_pada IS NOT NULL AND driver_id = ANY(${teksArr(akun)}) GROUP BY 1, 2`, x),
        q.titik ? baris<{ akun: string | null; kode: string; tanggal: string; pada: string; lat: number; lng: number; nama: string }>(sql`SELECT a.petugas_id AS akun, a.sales_code AS kode, a.date AS tanggal, ${UTC("checkin_at")} AS pada, a.checkin_lat AS lat, a.checkin_lng AS lng, coalesce((SELECT j.cust_name FROM jks_master j WHERE j.cust_code = a.cust_code LIMIT 1), a.cust_code) AS nama FROM ao_control_daily a WHERE a.date BETWEEN ${dari} AND ${sampai} AND a.checkin_at IS NOT NULL AND a.checkin_lat IS NOT NULL AND a.checkin_lng IS NOT NULL AND ${milik}`, x) : Promise.resolve([]),
    ]);
    const dariAkun = new Map(orang.flatMap((o) => (o.userId ? [[o.userId, o.id] as const] : []))), dariKode = new Map(orang.flatMap((o) => o.kode.map((k) => [k, o.id] as const))), siapa = (r: { akun: string | null; kode?: string }) => (r.akun ? dariAkun.get(r.akun) : dariKode.get(r.kode ?? ""));
    const kel = <T,>(rows: readonly T[], k: (r: T) => string) => { const m = new Map<string, T[]>(); for (const r of rows) { const x = k(r), l = m.get(x); if (l) l.push(r); else m.set(x, [r]); } return m; }, kunci = (id: string | undefined, t: string) => `${id}|${t}`;
    const H = kel(hadir, (r) => kunci(r.karyawanId, r.tanggal)), K = kel(kunjungan, (r) => kunci(siapa(r), r.tanggal)), J = kel(jalan, (r) => kunci(siapa(r), r.tanggal)), T = kel(titik, (r) => kunci(siapa(r), r.tanggal)), Q = new Set(tanya.map((r) => `${r.karyawanId}|${r.tanggal}|${r.jenis}`)), M = kel(masa, (r) => r.karyawanId);
    const hasil: Hari[] = [];
    for (const o of orang) {
        const jam = jadwalOrang(jadwal, o.id), m = M.get(o.id) ?? [];
        for (let t = dari; t <= sampai; t = geser(t, 1)) {
            if (m.length && !m.some((y) => y.mulai <= t && (!y.selesai || y.selesai >= t))) continue;
            const h = H.get(kunci(o.id, t)) ?? [], k = K.get(kunci(o.id, t)) ?? [], j = J.get(kunci(o.id, t)) ?? [], minta = ajuan.find((y) => y.karyawanId === o.id && y.dari <= t && y.sampai >= t)?.jenis ?? null;
            // Hari yang tidak memakai jatah cuti dihitung libur, sama dengan hariTerpakai: tanpa jam kerja, kalender kerja yang menentukan.
            const kerjanya = jam(t), jadwalnya = kerjanya === "belum" && minta && !hariKerja(t, jadwal.kalender) ? "libur" as const : kerjanya, aj = jadwalnya === "libur" ? null : minta;
            const catatan = h.map((c) => ({ arah: c.arah, sumber: c.sumber, pada: new Date(c.pada), selisihJam: c.selisihJam, tanpaLokasi: c.sumber === "aplikasi" && c.lat === null }));
            const gabung = (rows: { pertama: string; terakhir: string; n: number }[], jenis: BuktiKerja["jenis"]): BuktiKerja[] => (rows.length ? [{ jenis, pertama: new Date(Math.min(...rows.map((r) => +new Date(r.pertama)))), terakhir: new Date(Math.max(...rows.map((r) => +new Date(r.terakhir)))), jumlah: rows.reduce((n, r) => n + r.n, 0) }] : []);
            const nilai = nilaiHari(t, { jadwal: jadwalnya, catatan, bukti: [...gabung(k, "kunjungan"), ...gabung(j, "pengiriman")], ajuan: aj, kini: q.kini });
            const semua: Titik[] = q.titik ? [...h.flatMap((c) => (c.lat !== null && c.lng !== null ? [{ pada: new Date(c.pada), lat: c.lat, lng: c.lng, nama: c.lokasi || "tempat absen" }] : [])), ...(T.get(kunci(o.id, t)) ?? []).map((y) => ({ pada: new Date(y.pada), lat: y.lat, lng: y.lng, nama: y.nama }))] : [];
            // Pulang baru ditagih sesudah harinya lewat; shift malam selesai besok paginya.
            const tutup = +new Date(`${geser(t, 1)}T12:00:00+08:00`) < q.kini.getTime();
            hasil.push({ ...nilai, tanggal: t, karyawanId: o.id, janggal: janggal({ catatan, ajuan: aj, titik: semua, tutup }).filter((y) => !Q.has(`${o.id}|${t}|${y.jenis}`)), // Yang ditekan tanpa sinyal memakai jam ponsel, jadi kapan sampainya ikut ditampilkan.
                catatan: h.map((c) => ({ arah: c.arah, pada: new Date(c.pada).toISOString(), sumber: c.sumber, lokasi: c.lokasi, kegiatan: c.kegiatan, catatan: c.catatan, oleh: c.oleh, susulan: c.sumber === "aplikasi" && +new Date(c.diterima) - +new Date(c.pada) > 600_000 ? new Date(c.diterima).toISOString() : null })) });
        }
    }
    return hasil;
}
