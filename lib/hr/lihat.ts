/*
 * Tujuan: Data untuk layar Karyawan (owner Q344, Q347, Q350, Q351, Q353, Q354, Q359, Q365, Q369, Q371, Q434, Q440): daftar dan profil, kode Accurate yang belum dicocokkan, susunan dan posisi kosong, kehadiran, pengajuan beserta dampaknya, daftar pekerjaan, surat, dan pengingat.
 *   Data pribadi, dokumen, dan catatan pribadi hanya disertakan untuk pemegang izinnya. Yang belum diisi disebut belum diisi, bukan nol.
 * Caller: app/api/karyawan(/rekap). Uji: ./hr-pg.test.ts. Dependensi: ./aturan, ./dasar, ./hitung, ./ajuan (saldoCuti), ./setelan. Main Functions: isiKaryawan, isiProfil, isiCocokkan, isiSusunan, isiHadir, isiRekap, isiAjuan, isiRangkaian, isiSurat, isiAtur, pengingat, jumlahHr. Side Effects: hanya SELECT.
 */
import { asc, sql } from "drizzle-orm";
import { hrBagian, hrJabatan, hrPola } from "@/db/schema";
import { db } from "@/lib/db";
import { SEBAB_LEMBUR, bukanOrang, geser, ingatSaat, namaOrang, namaTampil, selisihHari, type Ikatan, type JenisAjuan, type JenisBerkas, type JenisRangkaian, type JenisSurat, type JenisTugas, type SebabLembur, type StatusAjuan } from "./aturan";
import { saldoCuti } from "./ajuan";
import { baris, muatKaryawan, type Aktor } from "./dasar";
import { daftarOrang, hitungKehadiran, type Hari } from "./hitung";
import { muatSetelan } from "./setelan";

const iso = (k: string) => sql.raw(`to_char(${k}, 'YYYY-MM-DD')`);
const PESAN = sql.raw(`to_char(date_trunc('second', pada) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);

/** Kontrak, masa percobaan, dan dokumen yang mendekati akhir (Q354). `sisa` negatif = sudah lewat. */
export type Ingat = { karyawanId: string; nama: string; jenis: "ikatan" | "berkas"; judul: string; tanggal: string; sisa: number; batas: number };
export async function pengingat(hariIni: string, denganBerkas: boolean): Promise<Ingat[]> {
    const { ingat } = await muatSetelan(), jauh = geser(hariIni, Math.max(...ingat));
    const rows = await baris<Omit<Ingat, "sisa" | "batas">>(sql`SELECT k.id AS "karyawanId", k.nama, 'ikatan' AS jenis, m.ikatan AS judul, ${iso("m.ikatan_sampai")} AS tanggal FROM hr.masa_kerja m JOIN hr.karyawan k ON k.id = m.karyawan_id WHERE m.batal_alasan = '' AND m.selesai IS NULL AND m.ikatan_sampai <= ${jauh}::date
        UNION ALL SELECT k.id, k.nama, 'berkas', b.judul, ${iso("b.berlaku_sampai")} FROM hr.berkas b JOIN hr.karyawan k ON k.id = b.karyawan_id WHERE ${denganBerkas} AND b.status = 'aktif' AND b.berlaku_sampai <= ${jauh}::date AND k.digabung_ke IS NULL AND NOT EXISTS (SELECT 1 FROM hr.masa_kerja x WHERE x.karyawan_id = k.id AND x.batal_alasan = '' HAVING count(*) > 0 AND bool_and(x.selesai IS NOT NULL)) ORDER BY 5`);
    return rows.map((r) => { const sisa = selisihHari(hariIni, r.tanggal); return { ...r, sisa, batas: ingatSaat(sisa, ingat)! }; });
}

export async function isiKaryawan(a: Aktor, hariIni: string) {
    const [aktif, semua, ingat, accurate] = await Promise.all([
        daftarOrang(hariIni),
        baris<{ id: string; ikatan: Ikatan | null; awal: string | null; mulai: string | null; selesai: string | null; ikatanSampai: string | null; kode: string[]; akun: string | null; nomor: string; nama: string }>(sql`SELECT k.id, k.nomor, k.nama, m.ikatan, ${iso("m.awal")} AS awal, ${iso("m.mulai")} AS mulai, ${iso("m.selesai")} AS selesai, ${iso("m.ikatan_sampai")} AS "ikatanSampai", u.name AS akun, coalesce((SELECT array_agg(h.kode ORDER BY h.kode) FROM hr.kode h WHERE h.karyawan_id = k.id), '{}') AS kode
            FROM hr.karyawan k LEFT JOIN LATERAL (SELECT * FROM hr.masa_kerja m WHERE m.karyawan_id = k.id AND m.batal_alasan = '' ORDER BY m.mulai DESC LIMIT 1) m ON true LEFT JOIN "user" u ON u.id = k.user_id WHERE k.digabung_ke IS NULL ORDER BY k.nama, k.nomor`),
        pengingat(hariIni, a.pribadi),
        baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM accurate_employee e WHERE NOT EXISTS (SELECT 1 FROM hr.kode h WHERE h.kode = e.number)`),
    ]);
    const kini = new Map(aktif.map((o) => [o.id, o]));
    return { ingat, belumCocok: accurate[0].n, rows: semua.map((k) => { const o = kini.get(k.id); return { ...k, bekerja: Boolean(o), akanMulai: Boolean(!o && k.mulai && k.mulai > hariIni), jabatan: o?.jabatan ?? "", bagian: o?.bagian ?? "", atasan: o?.atasan ?? "", divisi: o?.divisi ?? [] }; }) };
}

const daftarTugas = (hanya: ReturnType<typeof sql>) => baris<{ id: string; karyawanId: string; jenis: JenisTugas; jabatanId: string; jabatan: string; bagian: string; divisi: string[]; area: string; atasanId: string | null; atasan: string; pengarah: { id: string; nama: string }[]; mulai: string; selesai: string | null; alasan: string; batalAlasan: string; oleh: string }>(sql`SELECT t.id, t.karyawan_id AS "karyawanId", t.jenis, t.jabatan_id AS "jabatanId", j.nama AS jabatan, b.nama AS bagian, t.divisi, t.area, t.atasan_id AS "atasanId", coalesce(s.nama, '') AS atasan,
        coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'nama', p.nama) ORDER BY p.nama) FROM hr.karyawan p WHERE t.pengarah ? p.id::text), '[]') AS pengarah, ${iso("t.mulai")} AS mulai, ${iso("t.selesai")} AS selesai, t.alasan, t.batal_alasan AS "batalAlasan", t.oleh_nama AS oleh
    FROM hr.tugas t JOIN hr.jabatan j ON j.id = t.jabatan_id JOIN hr.bagian b ON b.id = j.bagian_id LEFT JOIN hr.karyawan s ON s.id = t.atasan_id WHERE ${hanya} ORDER BY t.mulai DESC, t.pada DESC`);
export const daftarBerkas = (karyawanId: string) => baris<{ id: string; jenis: JenisBerkas; judul: string; nomor: string; berlakuSampai: string | null; status: string; alasan: string; ada: boolean; oleh: string }>(sql`SELECT id, jenis, judul, nomor, ${iso("berlaku_sampai")} AS "berlakuSampai", status, alasan, isi_id IS NOT NULL AS ada, oleh_nama AS oleh FROM hr.berkas WHERE karyawan_id = ${karyawanId}::uuid ORDER BY status = 'aktif' DESC, pada DESC`);

/** Yang harus diserahterimakan bila orang ini pindah atau keluar (Q359, Q752), dibaca dari data yang sedang berjalan. Jumlahnya saja: isi rapat dan kasus tetap mengikuti hak bacanya. */
export async function sisaPekerjaan(karyawanId: string) {
    const [r] = await baris<{ toko: number; nota: number; nilai: number; kasus: number; jalan: number; insentif: number; barang: number; rapat: number; pimpin: number; dokumen: number; cek: number; rutin: number; rusak: number }>(sql`WITH k AS (SELECT id, user_id FROM hr.karyawan WHERE id = ${karyawanId}::uuid), h AS (SELECT kode FROM hr.kode WHERE karyawan_id = ${karyawanId}::uuid)
        SELECT (SELECT count(DISTINCT cust_code)::int FROM jks_master WHERE is_active AND sales_code IN (SELECT kode FROM h)) AS toko, n.nota, n.nilai,
            (SELECT count(*)::int FROM kasus WHERE pic_id = (SELECT user_id FROM k) AND status <> 'selesai') AS kasus, (SELECT count(*)::int FROM kirim_perjalanan WHERE driver_id = (SELECT user_id FROM k) AND ditutup_pada IS NULL) AS jalan,
            (SELECT count(*)::int FROM incentive_payments WHERE payment_status <> 'lunas' AND total_incentive > 0 AND sales_code IN (SELECT kode FROM h)) AS insentif,
            (SELECT count(*)::int FROM (SELECT DISTINCT ON (aset_id) aset_id, ke_id FROM umum_pegang WHERE status = 'diterima' ORDER BY aset_id, urut DESC) p JOIN umum_aset s ON s.id = p.aset_id WHERE p.ke_id = ${karyawanId}::uuid AND s.kondisi NOT IN ('hilang', 'dilepas')) AS barang,
            (SELECT count(*)::int FROM rapat_keputusan WHERE pic_id = (SELECT user_id FROM k) AND status IN ('jalan', 'lapor')) AS rapat, (SELECT count(*)::int FROM rapat WHERE status = 'jadwal' AND (SELECT user_id FROM k) IN (ketua_id, notulis_id)) AS pimpin,
            (SELECT count(*)::int FROM dokumen WHERE pic_id = ${karyawanId}::uuid AND status = 'berlaku') AS dokumen, (SELECT count(*)::int FROM umum_cek WHERE pic_id = ${karyawanId}::uuid AND aktif) + (SELECT count(*)::int FROM umum_ruang WHERE pic_id = ${karyawanId}::uuid AND aktif) AS cek,
            (SELECT count(*)::int FROM umum_rutin WHERE pic_id = ${karyawanId}::uuid AND aktif) AS rutin, (SELECT count(*)::int FROM umum_rusak WHERE pic_id = (SELECT user_id FROM k) AND status IN ('dilapor', 'ditangani')) AS rusak
        FROM (SELECT count(*)::int AS nota, coalesce(sum(outstanding), 0)::float AS nilai FROM sales_invoice WHERE outstanding > 0 AND salesman_id IN (SELECT id FROM accurate_employee WHERE number IN (SELECT kode FROM h))) n`);
    return r;
}
export async function isiProfil(id: string, a: Aktor, hariIni: string) {
    const k = await muatKaryawan(id);
    if (!k) return null;
    const bulan = hariIni.slice(0, 7), [masa, tugas, kode, jejak, saldo, hari, bawahan, akun, rangkaian, berkas, sisa] = await Promise.all([
        baris<{ id: string; ikatan: Ikatan; awal: string; mulai: string; selesai: string | null; ikatanSampai: string | null; sebab: string; batalAlasan: string; oleh: string }>(sql`SELECT id, ikatan, ${iso("awal")} AS awal, ${iso("mulai")} AS mulai, ${iso("selesai")} AS selesai, ${iso("ikatan_sampai")} AS "ikatanSampai", sebab, batal_alasan AS "batalAlasan", oleh_nama AS oleh FROM hr.masa_kerja WHERE karyawan_id = ${id}::uuid ORDER BY mulai DESC, pada DESC`),
        daftarTugas(sql`t.karyawan_id = ${id}::uuid`),
        baris<{ kode: string; nama: string; nonaktif: boolean; divisi: string }>(sql`SELECT h.kode, coalesce(e.name, '') AS nama, coalesce(e.suspended, true) AS nonaktif, coalesce(b.name, '') AS divisi FROM hr.kode h LEFT JOIN accurate_employee e ON e.number = h.kode LEFT JOIN branch b ON b.id = e.branch_id WHERE h.karyawan_id = ${id}::uuid ORDER BY 1`),
        baris<{ id: string; jenis: string; keterangan: string; pribadi: boolean; oleh: string; pada: string }>(sql`SELECT id, jenis, keterangan, pribadi, oleh_nama AS oleh, ${PESAN} AS pada FROM hr.jejak WHERE karyawan_id = ${id}::uuid AND (NOT pribadi OR ${a.pribadi}) ORDER BY hr.jejak.pada DESC LIMIT 200`),
        saldoCuti(id, Number(hariIni.slice(0, 4))),
        hitungKehadiran({ dari: `${bulan}-01`, sampai: hariIni, orang: [id], kini: new Date() }),
        baris<{ id: string; nama: string; jabatan: string }>(sql`SELECT k.id, k.nama, j.nama AS jabatan FROM hr.tugas t JOIN hr.karyawan k ON k.id = t.karyawan_id JOIN hr.jabatan j ON j.id = t.jabatan_id WHERE t.atasan_id = ${id}::uuid AND t.jenis = 'utama' AND t.batal_alasan = '' AND t.mulai <= ${hariIni}::date AND (t.selesai IS NULL OR t.selesai >= ${hariIni}::date) ORDER BY 2`),
        k.userId ? baris<{ nama: string; email: string; nonaktif: boolean }>(sql`SELECT name AS nama, email, coalesce(banned, false) AS nonaktif FROM "user" WHERE id = ${k.userId}`) : Promise.resolve([]),
        isiRangkaian(id), a.pribadi ? daftarBerkas(id) : Promise.resolve(null), sisaPekerjaan(id),
    ]);
    return { karyawan: { id: k.id, nomor: k.nomor, nama: k.nama, noHp: k.noHp, userId: k.userId, nomorMesin: k.nomorMesin, versi: k.diubahPada.toISOString() }, pribadi: a.pribadi ? k.pribadi : null, masa, tugas, kode, jejak, saldo, hadir: ringkasHadir(hari), bawahan, akun: akun[0] ?? null, rangkaian, berkas, sisa, ajuan: tutupPribadi(await daftarAjuan(sql`a.karyawan_id = ${id}::uuid`), a) };
}

/** Akun aplikasi yang aktif, untuk dihubungkan ke karyawan dan untuk menunjuk petugas. `karyawanId` = sudah dipakai siapa. */
export const daftarAkun = () => baris<{ id: string; nama: string; karyawanId: string | null }>(sql`SELECT u.id, u.name AS nama, k.id AS "karyawanId" FROM "user" u LEFT JOIN hr.karyawan k ON k.user_id = u.id WHERE NOT coalesce(u.banned, false) ORDER BY u.name`);

// ---------------------------------------------------------------- mencocokkan dengan Accurate (Q344, Q353)
type KodeAccurate = { kode: string; nama: string; nonaktif: boolean; divisi: string; akunId: string | null; akun: string | null };
export async function isiCocokkan() {
    const [kode, orang, bukan, akun] = await Promise.all([
        baris<KodeAccurate>(sql`SELECT e.number AS kode, e.name AS nama, e.suspended AS nonaktif, coalesce(b.name, '') AS divisi, u.id AS "akunId", u.name AS akun FROM accurate_employee e LEFT JOIN branch b ON b.id = e.branch_id LEFT JOIN sales_profile s ON s.sales_code = e.number LEFT JOIN "user" u ON u.id = s.user_id AND NOT EXISTS (SELECT 1 FROM hr.karyawan k WHERE k.user_id = u.id)
            WHERE e.number <> '' AND NOT EXISTS (SELECT 1 FROM hr.kode h WHERE h.kode = e.number) ORDER BY e.name, e.number`),
        baris<{ id: string; nomor: string; nama: string }>(sql`SELECT id, nomor, nama FROM hr.karyawan WHERE digabung_ke IS NULL ORDER BY nama, nomor`),
        baris<{ kode: string; nama: string; alasan: string; oleh: string }>(sql`SELECT h.kode, coalesce(e.name, '') AS nama, h.alasan, h.oleh_nama AS oleh FROM hr.kode h LEFT JOIN accurate_employee e ON e.number = h.kode WHERE h.karyawan_id IS NULL ORDER BY 1`),
        baris<{ id: string; nama: string }>(sql`SELECT u.id, u.name AS nama FROM "user" u WHERE NOT coalesce(u.banned, false) AND NOT EXISTS (SELECT 1 FROM hr.karyawan k WHERE k.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM sales_profile s JOIN accurate_employee e ON e.number = s.sales_code WHERE s.user_id = u.id) ORDER BY u.name`),
    ]);
    const kel = new Map<string, KodeAccurate[]>(), sama = new Map<string, typeof orang>();
    for (const k of kode) { const n = bukanOrang(k.nama) ? "" : namaOrang(k.nama); kel.set(n, [...(kel.get(n) ?? []), k]); }
    for (const o of orang) { const n = namaOrang(o.nama); sama.set(n, [...(sama.get(n) ?? []), o]); }
    const bukanNama = kel.get("") ?? []; kel.delete("");
    return {
        /** Satu kelompok = nama yang sama. `mirip` = karyawan yang sudah terdaftar dengan nama itu. */
        kelompok: [...kel].map(([kunci, k]) => ({ kunci, nama: namaTampil(k.find((x) => !x.nonaktif)?.nama ?? k[0].nama), kode: k, akun: [...new Map(k.flatMap((x) => (x.akunId ? [[x.akunId, { id: x.akunId, nama: x.akun! }] as const] : []))).values()], mirip: sama.get(kunci) ?? [], aktif: k.some((x) => !x.nonaktif) })).sort((x, y) => Number(y.aktif) - Number(x.aktif) || x.nama.localeCompare(y.nama)),
        bukanNama, bukan, akunLain: akun.map((x) => ({ ...x, mirip: sama.get(namaOrang(x.nama)) ?? [] })), ganda: [...sama.values()].filter((x) => x.length > 1),
    };
}

// ---------------------------------------------------------------- susunan (Q347, Q350)
export async function isiSusunan(hariIni: string) {
    const [divisi, bagian, jabatan, orang, lain] = await Promise.all([baris<{ nama: string }>(sql`SELECT name AS nama FROM branch WHERE NOT suspended ORDER BY 1`), db.select().from(hrBagian).orderBy(asc(hrBagian.nama)), db.select().from(hrJabatan).orderBy(asc(hrJabatan.tingkat), asc(hrJabatan.nama)), daftarOrang(hariIni), daftarTugas(sql`t.jenis <> 'utama' AND t.batal_alasan = '' AND t.mulai <= ${hariIni}::date AND (t.selesai IS NULL OR t.selesai >= ${hariIni}::date)`)]);
    const nama = new Map(orang.map((o) => [o.id, o.nama])), bawahan = new Map<string, number>();
    for (const o of orang) if (o.atasanId) bawahan.set(o.atasanId, (bawahan.get(o.atasanId) ?? 0) + 1);
    return {
        /** Nama divisi memakai cabang yang aktif di Accurate. */
        divisi: divisi.map((d) => d.nama),
        bagian: bagian.map((b) => ({ id: b.id, nama: b.nama, indukId: b.indukId, aktif: b.aktif })),
        jabatan: jabatan.map((j) => { const isi = orang.filter((o) => o.jabatanId === j.id); return { id: j.id, nama: j.nama, bagianId: j.bagianId, tingkat: j.tingkat, posisi: j.posisi, minimalHadir: j.minimalHadir, aktif: j.aktif, terisi: isi.length, kosong: Math.max(0, j.posisi - isi.length) }; }),
        orang: orang.map((o) => ({ id: o.id, nama: o.nama, berakun: o.userId !== null, jabatan: o.jabatan, jabatanId: o.jabatanId, bagianId: o.bagianId, divisi: o.divisi, atasanId: o.atasanId && nama.has(o.atasanId) ? o.atasanId : null, bawahan: bawahan.get(o.id) ?? 0 })),
        tambahan: lain.filter((t) => nama.has(t.karyawanId)).map((t) => ({ id: t.id, karyawanId: t.karyawanId, nama: nama.get(t.karyawanId)!, jenis: t.jenis, jabatan: t.jabatan, divisi: t.divisi, selesai: t.selesai })),
    };
}

// ---------------------------------------------------------------- kehadiran (Q360-Q366)
export function ringkasHadir(h: readonly Hari[]) {
    const n = (f: (x: Hari) => boolean) => h.filter(f).length;
    return { hadir: n((x) => x.status === "hadir" || x.status === "telat"), telat: n((x) => x.status === "telat"), menitTelat: h.reduce((s, x) => s + x.telat, 0), cuti: n((x) => x.status === "cuti"), izin: n((x) => x.status === "izin"), sakit: n((x) => x.status === "sakit"), belum: n((x) => x.status === "belum"), libur: n((x) => x.status === "libur") };
}
const muatHari = (h: Hari) => ({ ...h, masuk: h.masuk?.toISOString() ?? null, pulang: h.pulang?.toISOString() ?? null });
export async function isiHadir(tanggal: string, kini = new Date()) {
    const [orang, hari, [t]] = await Promise.all([daftarOrang(tanggal, undefined, undefined, geser(tanggal, -6)), hitungKehadiran({ dari: geser(tanggal, -6), sampai: tanggal, titik: true, kini }), baris<{ mesin: string | null; jadwal: number }>(sql`SELECT (SELECT ${iso("max(tanggal)")} FROM hr.hadir WHERE sumber = 'mesin') AS mesin, (SELECT count(*)::int FROM hr.pakai_pola) AS jadwal`)]);
    const siapa = new Map(orang.map((o) => [o.id, o])), rows = hari.filter((h) => siapa.has(h.karyawanId)), info = (id: string) => { const o = siapa.get(id)!; return { nama: o.nama, nomor: o.nomor, jabatan: o.jabatan, bagian: o.bagian }; };
    const kini7 = rows.filter((h) => h.tanggal === tanggal);
    return { tanggal, mesinTerakhir: t.mesin, adaJadwal: t.jadwal > 0, ringkas: ringkasHadir(kini7), hari: kini7.map((h) => ({ ...muatHari(h), ...info(h.karyawanId) })).sort((a, b) => a.nama.localeCompare(b.nama)), janggal: rows.flatMap((h) => h.janggal.map((j) => ({ ...j, karyawanId: h.karyawanId, tanggal: h.tanggal, ...info(h.karyawanId) }))).sort((a, b) => b.tanggal.localeCompare(a.tanggal) || a.nama.localeCompare(b.nama)) };
}
/** Satu baris per orang untuk satu bulan, termasuk yang keluar di bulan itu; juga bahan lembur per bagian (Q371). */
export async function isiRekap(bulan: string, hariIni: string, kini = new Date()) {
    const akhir = geser(`${geser(`${bulan}-28`, 7).slice(0, 7)}-01`, -1), sampai = akhir < hariIni ? akhir : hariIni, dari = `${bulan}-01`;
    const [orang, hari, lembur] = await Promise.all([daftarOrang(sampai, undefined, undefined, dari), hitungKehadiran({ dari, sampai, kini }), baris<{ karyawanId: string; status: StatusAjuan; isi: { mulai: string; selesai: string; sebab: SebabLembur; nyata?: { mulai: string; selesai: string } } }>(sql`SELECT karyawan_id AS "karyawanId", status, isi FROM hr.ajuan WHERE jenis = 'lembur' AND status IN ('disetujui', 'dilaporkan', 'selesai') AND dari BETWEEN ${dari}::date AND ${sampai}::date`)]);
    const lama = (m: string, s: string) => { const j = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)); return (j(s) - j(m) + 1440) % 1440; }, per = new Map<string, Hari[]>(); for (const h of hari) per.set(h.karyawanId, [...(per.get(h.karyawanId) ?? []), h]);
    // Hanya lembur yang hasilnya sudah diterima yang dihitung jamnya.
    const jam = new Map<string, number>(), sebab = new Map<string, { bagian: string; sebab: SebabLembur; kali: number; menit: number }>(), siapa = new Map(orang.map((o) => [o.id, o]));
    for (const l of lembur) if (l.status === "selesai" && l.isi.nyata) { const m = lama(l.isi.nyata.mulai, l.isi.nyata.selesai), b = siapa.get(l.karyawanId)?.bagian || "Bagian belum diisi", k = `${b}|${l.isi.sebab}`, x = sebab.get(k) ?? { bagian: b, sebab: l.isi.sebab, kali: 0, menit: 0 }; jam.set(l.karyawanId, (jam.get(l.karyawanId) ?? 0) + m); sebab.set(k, { ...x, kali: x.kali + 1, menit: x.menit + m }); }
    return { bulan, sampai, rows: orang.map((o) => ({ id: o.id, nomor: o.nomor, nama: o.nama, bagian: o.bagian, jabatan: o.jabatan, ...ringkasHadir(per.get(o.id) ?? []), lembur: jam.get(o.id) ?? 0 })), sebabLembur: [...sebab.values()].map((x) => ({ ...x, label: SEBAB_LEMBUR[x.sebab] })).sort((p, q) => q.menit - p.menit), lemburBelumSelesai: lembur.filter((l) => l.status !== "selesai").length };
}

// ---------------------------------------------------------------- pengajuan (Q356, Q368, Q369)
export type Ajuan = { id: string; nomor: string; karyawanId: string; nama: string; berakun: boolean; jenis: JenisAjuan; dari: string | null; sampai: string | null; hari: number | null; alasan: string; isi: Record<string, unknown>; pengganti: string; lampiran: boolean; atasanId: string | null; atasan: string; status: StatusAjuan; dibuatPada: string; kejadian: { langkah: string; catatan: string; oleh: string; pada: string }[] };
export const daftarAjuan = (hanya: ReturnType<typeof sql>, batas = 200) => baris<Ajuan>(sql`SELECT a.id, a.nomor, a.karyawan_id AS "karyawanId", k.nama, k.user_id IS NOT NULL AS berakun, a.jenis, ${iso("a.dari")} AS dari, ${iso("a.sampai")} AS sampai, a.hari, a.alasan, a.isi, coalesce(g.nama, '') AS pengganti, a.lampiran_id IS NOT NULL AS lampiran, a.atasan_id AS "atasanId", coalesce(s.nama, '') AS atasan, a.status, to_char(a.dibuat_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "dibuatPada",
        coalesce((SELECT jsonb_agg(jsonb_build_object('langkah', e.langkah, 'catatan', e.catatan, 'oleh', e.oleh_nama, 'pada', e.pada) ORDER BY e.pada) FROM hr.ajuan_event e WHERE e.ajuan_id = a.id), '[]') AS kejadian
    FROM hr.ajuan a JOIN hr.karyawan k ON k.id = a.karyawan_id LEFT JOIN hr.karyawan g ON g.id = a.pengganti_id LEFT JOIN hr.karyawan s ON s.id = a.atasan_id WHERE ${hanya} ORDER BY a.status IN ('atasan', 'hrd', 'dilaporkan') DESC, a.dibuat_pada DESC LIMIT ${batas}`);
/** Usulan data pribadi hanya disebut nama isiannya bagi yang tidak berizin melihat isinya, dan di layar Karyawan alasan sakit beserta catatan keputusannya hanya untuk petugas HRD. Atasan yang memutuskan melihatnya di Halaman Saya. */
export const tutupPribadi = (rows: Ajuan[], a: Aktor): Ajuan[] => rows.map((r) => (r.jenis === "data" && !a.pribadi ? { ...r, lampiran: false, isi: { ...r.isi, lampiranTertutup: r.lampiran, pribadi: Object.fromEntries(Object.keys((r.isi.pribadi ?? {}) as object).map((k) => [k, null])) } }
    : r.jenis === "sakit" && !a.kelola ? { ...r, alasan: "", kejadian: r.kejadian.map((e) => ({ ...e, catatan: "" })) } : r));
export type Dampak = { jabatan: string; orang: number; minimal: number; paling: { tanggal: string; sisa: number } | null; bersamaan: { nama: string; dari: string; sampai: string; menunggu: boolean }[]; calon: string[] };
/** Berapa orang sejabatan yang tersisa tiap hari bila pengajuan ini disetujui, dan siapa yang bisa menggantikan. */
export async function dampakAjuan(daftar: readonly Pick<Ajuan, "id" | "karyawanId" | "jenis" | "dari" | "sampai" | "isi">[], hariIni: string): Promise<Record<string, Dampak>> {
    const perlu = daftar.filter((a) => (a.jenis === "cuti" || a.jenis === "izin") && a.dari && a.sampai! >= hariIni);
    if (!perlu.length) return {};
    const [orang, jabatan, lain] = await Promise.all([daftarOrang(hariIni), db.select().from(hrJabatan), baris<{ id: string; karyawanId: string; nama: string; dari: string; sampai: string; tanggal: string[]; menunggu: boolean }>(sql`SELECT a.id, a.karyawan_id AS "karyawanId", k.nama, ${iso("a.dari")} AS dari, ${iso("a.sampai")} AS sampai, coalesce(a.isi -> 'tanggal', '[]') AS tanggal, a.status <> 'disetujui' AS menunggu FROM hr.ajuan a JOIN hr.karyawan k ON k.id = a.karyawan_id WHERE a.jenis IN ('cuti', 'izin', 'sakit') AND a.status IN ('atasan', 'hrd', 'disetujui') AND a.sampai >= ${hariIni}::date`)]);
    const siapa = new Map(orang.map((o) => [o.id, o]));
    return Object.fromEntries(perlu.flatMap((a) => {
        const o = siapa.get(a.karyawanId), j = jabatan.find((x) => x.id === o?.jabatanId);
        if (!o || !j) return [];
        const rekan = orang.filter((x) => x.jabatanId === j.id), absen = lain.filter((l) => l.id !== a.id && l.karyawanId !== a.karyawanId && siapa.get(l.karyawanId)?.jabatanId === j.id && l.dari <= a.sampai! && l.sampai >= a.dari!), hari = Array.isArray(a.isi.tanggal) ? a.isi.tanggal as string[] : [];
        const sisa = hari.map((t) => ({ tanggal: t, sisa: rekan.length - 1 - absen.filter((l) => l.tanggal.includes(t)).length })).sort((p, q) => p.sisa - q.sisa || p.tanggal.localeCompare(q.tanggal));
        return [[a.id, { jabatan: j.nama, orang: rekan.length, minimal: j.minimalHadir, paling: sisa[0] ?? null, bersamaan: absen.map(({ nama, dari, sampai, menunggu }) => ({ nama, dari, sampai, menunggu })), calon: rekan.filter((x) => x.id !== a.karyawanId && !absen.some((l) => l.karyawanId === x.id)).map((x) => x.nama).slice(0, 8) } satisfies Dampak]];
    }));
}
export async function isiAjuan(a: Aktor, hariIni: string, semua: boolean) {
    const rows = tutupPribadi(await daftarAjuan(semua ? sql`true` : sql`(a.status IN ('atasan', 'hrd', 'dilaporkan') OR (a.status = 'disetujui' AND (a.sampai >= ${hariIni}::date OR a.jenis IN ('lembur', 'surat'))) OR a.diubah_pada > now() - interval '7 days')`, semua ? 500 : 300), a);
    return { rows, dampak: await dampakAjuan(rows.filter((r) => r.status === "atasan" || r.status === "hrd"), hariIni) };
}

export type Rangkaian = { id: string; karyawanId: string; nama: string; jenis: JenisRangkaian; tanggal: string; keterangan: string; status: "berjalan" | "selesai" | "batal"; alasan: string; butir: { id: string; urut: number; bagian: string; isi: string; pjId: string | null; pjNama: string; hasil: "selesai" | "tidak_perlu" | null; catatan: string; oleh: string | null }[] };
/** `pj` = hanya pekerjaan milik akun itu. Keterangannya bisa berisi sebab seseorang keluar, jadi tidak ikut dikirim kepada petugasnya. */
export const isiRangkaian = (karyawanId?: string, pj?: string) => baris<Rangkaian>(sql`SELECT r.id, r.karyawan_id AS "karyawanId", k.nama, r.jenis, ${iso("r.tanggal")} AS tanggal, ${pj ? sql`''` : sql`r.keterangan`} AS keterangan, r.status, r.alasan,
        coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'urut', b.urut, 'bagian', b.bagian, 'isi', b.isi, 'pjId', b.pj_id, 'pjNama', b.pj_nama, 'hasil', b.hasil, 'catatan', b.catatan, 'oleh', b.oleh_nama) ORDER BY b.urut) FROM hr.rangkaian_butir b WHERE b.rangkaian_id = r.id AND ${pj ? sql`b.pj_id = ${pj}` : sql`true`}), '[]') AS butir
    FROM hr.rangkaian r JOIN hr.karyawan k ON k.id = r.karyawan_id WHERE ${karyawanId ? sql`r.karyawan_id = ${karyawanId}::uuid` : pj ? sql`r.status = 'berjalan' AND EXISTS (SELECT 1 FROM hr.rangkaian_butir b WHERE b.rangkaian_id = r.id AND b.pj_id = ${pj} AND b.hasil IS NULL)` : sql`(r.status = 'berjalan' OR r.ditutup_pada > now() - interval '60 days')`} ORDER BY r.status = 'berjalan' DESC, r.tanggal LIMIT 300`);

export type SuratBaris = { id: string; nomor: string | null; jenis: JenisSurat; karyawanId: string; nama: string; ajuanId: string | null; judul: string; isi: string; tanggal: string; status: "draf" | "terbit" | "batal"; alasanBatal: string; dibuatNama: string; terbitNama: string | null; versi: string };
export const daftarSurat = (hanya: ReturnType<typeof sql>) => baris<SuratBaris>(sql`SELECT s.id, s.nomor, s.jenis, s.karyawan_id AS "karyawanId", k.nama, s.ajuan_id AS "ajuanId", s.judul, s.isi, ${iso("s.tanggal")} AS tanggal, s.status, s.alasan_batal AS "alasanBatal", s.dibuat_nama AS "dibuatNama", s.terbit_nama AS "terbitNama", to_char(s.diubah_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS versi FROM hr.surat s JOIN hr.karyawan k ON k.id = s.karyawan_id WHERE ${hanya} ORDER BY s.status = 'draf' DESC, s.tanggal DESC, s.dibuat_pada DESC LIMIT 300`);
export const isiSurat = async () => ({ rows: await daftarSurat(sql`true`), minta: await daftarAjuan(sql`a.jenis = 'surat' AND a.status = 'disetujui' AND NOT EXISTS (SELECT 1 FROM hr.surat s WHERE s.ajuan_id = a.id AND s.status <> 'batal')`) });

export async function isiAtur() {
    const [setelan, pola, pakai] = await Promise.all([muatSetelan(), db.select().from(hrPola).orderBy(asc(hrPola.nama)), baris<{ id: string; lingkup: "semua" | "bagian" | "orang"; untuk: string; polaId: string; pola: string; mulai: string; selesai: string | null; alasan: string }>(sql`SELECT p.id, p.lingkup, coalesce(b.nama, k.nama, '') AS untuk, p.pola_id AS "polaId", l.nama AS pola, ${iso("p.mulai")} AS mulai, ${iso("p.selesai")} AS selesai, p.alasan FROM hr.pakai_pola p JOIN hr.pola l ON l.id = p.pola_id LEFT JOIN hr.bagian b ON p.lingkup = 'bagian' AND b.id = p.lingkup_id LEFT JOIN hr.karyawan k ON p.lingkup = 'orang' AND k.id = p.lingkup_id ORDER BY p.selesai IS NULL DESC, p.urut DESC LIMIT 300`)]);
    return { setelan, pola: pola.map(({ id, nama, jam, toleransi, aktif }) => ({ id, nama, jam, toleransi, aktif })), pakai };
}
/** Untuk ubin Beranda: yang menunggu keputusan HRD, dan pekerjaan pada karyawan masuk, pindah, atau keluar yang sudah lewat tanggalnya. */
export async function jumlahHr(a: Aktor, hariIni: string) {
    const [r] = await baris<{ ajuan: number; rangkaian: number }>(sql`SELECT (SELECT count(*)::int FROM hr.ajuan WHERE status IN ('hrd', 'dilaporkan')) AS ajuan, (SELECT count(*)::int FROM hr.rangkaian WHERE status = 'berjalan' AND tanggal < ${hariIni}::date) AS rangkaian`), dekat = (await pengingat(hariIni, a.pribadi)).filter((x) => x.sisa <= 7).length;
    return { ...r, dekat };
}
