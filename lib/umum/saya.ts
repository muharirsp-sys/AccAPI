/*
 * Tujuan: Bagian Barang di Halaman Saya (owner Q468, Q476, Q498, Q514, Q524): yang dipegang, yang menunggu diterima, permintaan, laporan rusak, penggantian uang, dan kendaraan yang dipakai. Hanya milik akun yang membuka.
 * Caller: app/api/saya. Uji: ./umum-pg.test.ts. Dependensi: ./lihat, ./aset (pemakai), ./kesiapan. Main Functions: barangSaya, asetSaya, jumlahBarangSaya. Side Effects: hanya SELECT.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { geser } from "@/lib/hr/aturan";
import { baris } from "@/lib/hr/dasar";
import { pemakai } from "./aset";
import type { Kondisi } from "./aturan";
import { muatSetelan, type AktorUmum } from "./dasar";
import { kesiapanKendaraan } from "./kesiapan";
import { daftarGanti, daftarMinta, daftarRusak, rinciAset, tanpaBiaya } from "./lihat";

const milik = (a: AktorUmum, k: string): SQL => sql`(${sql.raw(k)}.oleh_id = ${a.id} OR ${sql.raw(k)}.karyawan_id = ${a.karyawan?.id ?? null}::uuid)`;
export async function barangSaya(a: AktorUmum, hariIni: string) {
    const kid = a.karyawan?.id ?? null, sejak = geser(hariIni, -180), [pegang, minta, rusak, ganti, barang, kendaraan, setelan, siap] = await Promise.all([
        baris<{ id: string; asetId: string; kode: string; nama: string; merek: string; seri: string; kelompok: string; kondisi: Kondisi; kelengkapan: string; ket: string; km: number | null; bbm: string; kembali: string | null; fotoId: string | null; status: "menunggu" | "diterima"; dari: string; oleh: string; pada: string; rusak: string | null }>(sql`SELECT p.id, s.id AS "asetId", s.kode, s.nama, s.merek, s.seri, s.kelompok, p.kondisi, p.kelengkapan, p.ket, p.km, p.bbm, to_char(p.kembali, 'YYYY-MM-DD') AS kembali, p.foto_id AS "fotoId", p.status, coalesce(d.nama, '') AS dari, p.oleh_nama AS oleh, to_char(p.pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada, (SELECT min(r.nomor) FROM umum_rusak r WHERE r.aset_id = s.id AND r.status IN ('dilapor', 'ditangani')) AS rusak
            FROM umum_pegang p JOIN umum_aset s ON s.id = p.aset_id LEFT JOIN hr.karyawan d ON d.id = p.dari_id WHERE p.ke_id = ${kid}::uuid AND s.kondisi NOT IN ('hilang', 'dilepas') AND (p.status = 'menunggu' OR (p.status = 'diterima' AND NOT EXISTS (SELECT 1 FROM umum_pegang n WHERE n.aset_id = p.aset_id AND n.status = 'diterima' AND n.urut > p.urut))) ORDER BY p.status = 'menunggu' DESC, s.kode`),
        daftarMinta(sql`${milik(a, "m")} AND (m.status IN ('diajukan', 'dibeli', 'diserahkan') OR m.pada >= ${sejak}::date)`, 60), daftarRusak(sql`${milik(a, "r")} AND (r.status IN ('dilapor', 'ditangani', 'selesai') OR r.pada >= ${sejak}::date)`, 60), daftarGanti(sql`${milik(a, "g")} AND (g.status = 'diajukan' OR g.pada >= ${sejak}::date)`),
        baris<{ id: string; nama: string; satuan: string; ada: boolean }>(sql`SELECT b.id, b.nama, b.satuan, coalesce((SELECT sum(jumlah) FROM umum_gerak g WHERE g.barang_id = b.id), 0) > 0 AS ada FROM umum_barang b WHERE b.aktif ORDER BY upper(b.nama)`),
        // Kendaraan yang ia pegang, yang ia driver tetapnya, atau yang dipakai perjalanannya hari ini.
        baris<{ asetId: string; kode: string; nama: string; plat: string; kendaraanId: number; km: number | null; cekHariIni: boolean }>(sql`SELECT s.id AS "asetId", s.kode, s.nama, k.plat, k.id::float8 AS "kendaraanId", greatest((SELECT max(km) FROM umum_kendaraan c WHERE c.aset_id = s.id AND c.batal_pada IS NULL), (SELECT max(km) FROM umum_pegang q WHERE q.aset_id = s.id AND q.status = 'diterima')) AS km, EXISTS (SELECT 1 FROM umum_kendaraan c WHERE c.aset_id = s.id AND c.jenis = 'cek' AND c.batal_pada IS NULL AND c.tanggal = ${hariIni}::date) AS "cekHariIni"
            FROM umum_aset s JOIN kirim_kendaraan k ON k.id = s.kendaraan_id WHERE s.kondisi NOT IN ('hilang', 'dilepas') AND ((k.aktif AND k.driver_id = ${a.id}) OR (SELECT p.ke_id FROM umum_pegang p WHERE p.aset_id = s.id AND p.status = 'diterima' ORDER BY p.urut DESC LIMIT 1) = ${kid}::uuid OR EXISTS (SELECT 1 FROM kirim_perjalanan j WHERE j.kendaraan_id = k.id AND j.driver_id = ${a.id} AND j.status <> 'dibatalkan' AND (j.tanggal = ${hariIni}::date OR j.status = 'berangkat'))) ORDER BY k.plat`),
        muatSetelan(), kesiapanKendaraan(),
    ]);
    return { terdaftar: kid !== null, pegang, minta, rusak: rusak.map(tanpaBiaya), ganti, barang, kendaraan: kendaraan.map((k) => ({ ...k, halangan: siap.get(k.kendaraanId)?.halangan ?? null })), cek: setelan.cek };
}
/** Dibuka dari label QR. null = bukan barang yang dipegang atau dipakainya. */
export async function asetSaya(kode: string, a: AktorUmum, hariIni: string) {
    const [s] = await baris<{ id: string; kendaraanId: number | null }>(sql`SELECT id, kendaraan_id::float8 AS "kendaraanId" FROM umum_aset WHERE kode = ${kode}`), penuh = Object.values(a.hak).some(Boolean);
    if (!s) return null;
    const menunggu = a.karyawan ? (await baris(sql`SELECT 1 FROM umum_pegang WHERE aset_id = ${s.id}::uuid AND ke_id = ${a.karyawan.id}::uuid AND status = 'menunggu'`)).length > 0 : false;
    return penuh || menunggu || (await pemakai(db, s, a, hariIni)).boleh ? rinciAset({ id: s.id }, hariIni, penuh) : null;
}
/** Barang yang menunggu ditekan Terima, permintaan yang sudah diserahkan (permintaan aset selesai lewat Terima), dan perbaikan yang menunggu kepastiannya. */
export const jumlahBarangSaya = async (a: AktorUmum): Promise<number> => (await baris<{ n: number }>(sql`SELECT ((SELECT count(*) FROM umum_pegang WHERE ke_id = ${a.karyawan?.id ?? null}::uuid AND status = 'menunggu') + (SELECT count(*) FROM umum_minta m WHERE ${milik(a, "m")} AND m.status = 'diserahkan' AND m.jenis <> 'aset') + (SELECT count(*) FROM umum_rusak r WHERE ${milik(a, "r")} AND r.status = 'selesai'))::int AS n`))[0].n;
