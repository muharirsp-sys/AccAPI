/*
 * Tujuan: Halaman Saya (owner Q356, Q432, Q433, Q438): kehadiran, pengajuan, sisa cuti, dokumen, surat, insentif, dan pengaduan milik akun yang membuka; atasan juga melihat timnya. Hanya memuat data orang itu sendiri dan yang memang ditugaskan kepadanya.
 * Caller: app/api/saya, app/api/karyawan/berkas. Uji: ./hr-pg.test.ts. Dependensi: ./dasar, ./hitung, ./lihat, ./ajuan, ./aduan. Main Functions: isiSaya, jumlahSaya, bolehBerkas. Side Effects: hanya SELECT.
 */
import { sql } from "drizzle-orm";
import type { StatusBayarInsentif } from "@/lib/insentif-payment-date";
import { geser, type Ikatan } from "./aturan";
import { daftarAduan, penerimaAduan } from "./aduan";
import { saldoCuti } from "./ajuan";
import { baris, luarMasa, masihBekerja, type Aktor, type Karyawan } from "./dasar";
import { daftarOrang, hitungKehadiran, type Hari } from "./hitung";
import { daftarAjuan, daftarBerkas, daftarSurat, dampakAjuan, isiRangkaian, ringkasHadir } from "./lihat";
import { muatSetelan } from "./setelan";
import { tungguKinerja } from "@/lib/kinerja/db";
import { hitungBelajar } from "@/lib/pelatihan/db";

const hariUntuk = (h: Hari) => ({ tanggal: h.tanggal, status: h.status, masuk: h.masuk?.toISOString() ?? null, pulang: h.pulang?.toISOString() ?? null, telat: h.telat, jadwal: h.jadwal, dari: h.dari, catatan: h.catatan });
/** Atasan yang sudah keluar tidak lagi memutuskan; pengajuannya diputuskan HRD. */
const menungguAtasan = (kid: string, hariIni: string) => sql`a.atasan_id = ${kid}::uuid AND a.status IN ('atasan', 'dilaporkan') AND ${masihBekerja(sql`${kid}::uuid`, hariIni)}`;
/** `nilai` = penilaiannya yang belum ditanggapi, `nilaiTim` = penilaian timnya yang sudah ditanggapi atau dipersoalkan, `materi` = pelatihan wajib yang belum lulus. */
async function tungguSaya(k: Karyawan, hariIni: string) {
    const [n, b] = await Promise.all([tungguKinerja(k), hitungBelajar([k.id], hariIni)]);
    return { nilai: n.sendiri, nilaiTim: n.tim, materi: (b.per.get(k.id) ?? []).filter((s) => s.wajib && s.keadaan !== "lulus").length };
}
export async function isiSaya(a: Aktor, k: Karyawan | null, hariIni: string, kini = new Date()) {
    const pekerjaan = await isiRangkaian(undefined, a.id);
    if (!k) return { karyawan: null, pekerjaan };
    const bulan = `${hariIni.slice(0, 7)}-01`, dari = geser(hariIni, -13) < bulan ? geser(hariIni, -13) : bulan;
    const [tunggu, orang, hari, saldo, ajuan, berkas, surat, insentif, aduan, penerima, tim, menunggu, setelan, [masa]] = await Promise.all([
        tungguSaya(k, hariIni), daftarOrang(hariIni), hitungKehadiran({ dari, sampai: hariIni, orang: [k.id], kini }), saldoCuti(k.id, Number(hariIni.slice(0, 4))), daftarAjuan(sql`a.karyawan_id = ${k.id}::uuid`, 60), daftarBerkas(k.id), daftarSurat(sql`s.karyawan_id = ${k.id}::uuid AND s.status = 'terbit'`),
        // Yang dicatat Finance di Insentif Sales untuk kode milik orang ini. Yang dibayar lewat gaji memakai bagiannya sendiri, karena haknya bisa dibagi dengan orang lain.
        baris<{ tahun: number; bulan: number; principal: string; nilai: number; status: StatusBayarInsentif; dibayar: string | null }>(sql`SELECT period_year AS tahun, period_month AS bulan, principle AS principal, total_incentive::float AS nilai, payment_status AS status, to_char(payment_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS dibayar FROM incentive_payments b WHERE sales_code IN (SELECT kode FROM hr.kode WHERE karyawan_id = ${k.id}::uuid) AND NOT EXISTS (SELECT 1 FROM hr.insentif_hak h WHERE h.sales_code = b.sales_code AND h.principle = b.principle AND h.tahun = b.period_year AND h.bulan = b.period_month AND h.status = 'dibayar') UNION ALL SELECT h.tahun, h.bulan, h.principle, h.bruto::float, 'lunas', to_char(g.dibayar_pada, 'YYYY-MM-DD') FROM hr.insentif_hak h JOIN hr.gaji_orang g ON g.periode_id = h.periode_id AND g.karyawan_id = h.karyawan_id WHERE h.karyawan_id = ${k.id}::uuid AND h.status = 'dibayar' ORDER BY 1 DESC, 2 DESC, 3 LIMIT 36`),
        daftarAduan(a, "pelapor"), penerimaAduan(a.id),
        baris<{ id: string }>(sql`SELECT t.karyawan_id AS id FROM hr.tugas t WHERE t.atasan_id = ${k.id}::uuid AND t.jenis = 'utama' AND t.batal_alasan = '' AND t.mulai <= ${hariIni}::date AND (t.selesai IS NULL OR t.selesai >= ${hariIni}::date)`),
        daftarAjuan(menungguAtasan(k.id, hariIni)), muatSetelan(), baris<{ ikatan: Ikatan; awal: string }>(sql`SELECT ikatan, to_char(awal, 'YYYY-MM-DD') AS awal FROM hr.masa_kerja WHERE karyawan_id = ${k.id}::uuid AND batal_alasan = '' AND mulai <= ${hariIni}::date ORDER BY mulai DESC LIMIT 1`),
    ]);
    const saya = orang.find((o) => o.id === k.id), anggota = saya && tim.length ? await hitungKehadiran({ dari: hariIni, sampai: hariIni, orang: tim.map((x) => x.id), kini }) : [], nama = new Map(orang.map((o) => [o.id, o]));
    return {
        karyawan: { id: k.id, nomor: k.nomor, nama: k.nama, noHp: k.noHp, jabatan: saya?.jabatan ?? "", bagian: saya?.bagian ?? "", divisi: saya?.divisi ?? [], atasan: saya?.atasan ?? "", ikatan: masa?.ikatan ?? null, awal: masa?.awal ?? null, bekerja: Boolean(saya), akanMulai: saya ? null : (await luarMasa(k.id, hariIni))?.mulai ?? null }, pribadi: k.pribadi,
        hari: hari.map(hariUntuk).reverse(), bulanIni: ringkasHadir(hari.filter((h) => h.tanggal >= bulan)), saldo, ajuan, berkas: berkas.filter((b) => b.status === "aktif"), surat: surat.map(({ id, nomor, judul, tanggal }) => ({ id, nomor, judul, tanggal })), insentif, aduan, penerima, pekerjaan, adaKantor: setelan.kantor.length > 0,
        rekan: orang.filter((o) => o.id !== k.id && (saya?.bagianId ? o.bagianId === saya.bagianId : false)).map((o) => ({ id: o.id, nama: o.nama })),
        tim: anggota.map((h) => ({ ...hariUntuk(h), id: h.karyawanId, nama: nama.get(h.karyawanId)?.nama ?? "", jabatan: nama.get(h.karyawanId)?.jabatan ?? "" })).filter((x) => x.nama).sort((p, q) => p.nama.localeCompare(q.nama)), menunggu, dampak: await dampakAjuan(menunggu, hariIni), tunggu,
    };
}
/** Pengajuan tim yang menunggu keputusannya, pekerjaan yang ditugaskan, pengaduan yang ditujukan kepadanya, penilaian yang menunggunya, dan pelatihan wajib yang belum lulus. */
export async function jumlahSaya(a: Aktor, k: Karyawan | null, hariIni: string) {
    const [t, [r]] = await Promise.all([k ? tungguSaya(k, hariIni) : null, baris<{ ajuan: number; pekerjaan: number; aduan: number }>(sql`SELECT (SELECT count(*)::int FROM hr.ajuan a WHERE ${k ? menungguAtasan(k.id, hariIni) : sql`false`}) AS ajuan, (SELECT count(*)::int FROM hr.rangkaian_butir b JOIN hr.rangkaian r ON r.id = b.rangkaian_id WHERE b.pj_id = ${a.id} AND b.hasil IS NULL AND r.status = 'berjalan') AS pekerjaan, (SELECT count(*)::int FROM hr.aduan WHERE ${a.aduan} AND penerima_id = ${a.id} AND status = 'baru') AS aduan`)]);
    return { ...r, nilai: (t?.nilai ?? 0) + (t?.nilaiTim ?? 0), materi: t?.materi ?? 0 };
}
/** Dokumen milik sendiri, pemegang izin data pribadi, atau lampiran pengajuan bagi pemohon dan HRD; lampiran perubahan data biasanya KTP, jadi ikut izin data pribadi. Atasan tidak membuka lampiran karena bisa berisi keterangan kesehatan. */
export async function bolehBerkas(id: string, jenis: "berkas" | "lampiran", a: Aktor, k: Karyawan | null): Promise<string | null> {
    const [r] = jenis === "berkas" ? await baris<{ isi: string | null; pemilik: string; aktif: boolean; pribadi: boolean }>(sql`SELECT isi_id AS isi, karyawan_id AS pemilik, status = 'aktif' AS aktif, true AS pribadi FROM hr.berkas WHERE id = ${id}::uuid`) : await baris<{ isi: string | null; pemilik: string; aktif: boolean; pribadi: boolean }>(sql`SELECT lampiran_id AS isi, karyawan_id AS pemilik, true AS aktif, jenis = 'data' AS pribadi FROM hr.ajuan WHERE id = ${id}::uuid`);
    return r?.isi && ((k?.id === r.pemilik && r.aktif) || (r.pribadi ? a.pribadi : a.kelola)) ? r.isi : null;
}
