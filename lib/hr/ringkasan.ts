/*
 * Tujuan: Ringkasan organisasi untuk pimpinan dan HRD (owner Q406, Q440, Q441): jumlah orang, posisi kosong, permintaan karyawan, kehadiran, lembur beserta sebabnya, pelatihan, pergantian karyawan, yang hampir habis masa berlakunya, dan biaya tenaga kerja.
 *   Semuanya jumlah per bagian, tanpa nama, kecuali daftar masa berlaku. Biaya hanya dihitung bagi pemegang izin gaji.
 * Caller: app/api/karyawan (?bagian=ringkasan). Uji: ./ringkasan.test.ts, ./kinerja-pg.test.ts. Dependensi: ./hitung, ./lihat, lib/pelatihan/db. Main Functions: isiRingkasan, saranLembur. Side Effects: hanya SELECT.
 */
import { sql } from "drizzle-orm";
import { wajibOrang } from "@/lib/pelatihan/db";
import { SEBAB_LEMBUR, geser, type SebabLembur } from "./aturan";
import { baris, type Aktor } from "./dasar";
import { daftarOrang } from "./hitung";
import { isiRekap, pengingat } from "./lihat";

export type Saran = { bagian: string; menit: number; proses: boolean; kalimat: string };
/** Menambah orang tidak menolong bila lemburnya karena menunggu, kendala sistem, atau pekerjaan diulang (Q441). Yang di bawah 5 jam sebulan tidak disebut. */
export function saranLembur(rows: readonly { bagian: string; sebab: SebabLembur; menit: number }[]): Saran[] {
    return [...new Set(rows.map((r) => r.bagian))].flatMap((bagian) => {
        const milik = rows.filter((r) => r.bagian === bagian), jumlah = (s: readonly SebabLembur[]) => milik.filter((r) => s.includes(r.sebab)).reduce((n, r) => n + r.menit, 0), menit = milik.reduce((n, r) => n + r.menit, 0), proses = jumlah(["tunggu", "sistem", "ulang", "jadwal"]), orang = jumlah(["banyak", "kurang_orang"]);
        if (menit < 300 || (proses * 2 <= menit && orang * 2 <= menit)) return [];
        const utama = [...milik].sort((a, b) => b.menit - a.menit)[0];
        return [{ bagian, menit, proses: proses * 2 > menit, kalimat: proses * 2 > menit ? `Sebagian besar lemburnya bukan karena kurang orang, terutama ${SEBAB_LEMBUR[utama.sebab].toLowerCase()}. Betulkan dulu cara kerjanya sebelum menambah karyawan.` : "Sebagian besar lemburnya karena pekerjaan banyak atau kekurangan orang. Pertimbangkan permintaan karyawan." }];
    }).sort((a, b) => b.menit - a.menit);
}

const TANPA = "Bagian belum diisi";
export async function isiRingkasan(bulan: string, a: Aktor, hariIni: string, biaya: boolean) {
    const awal = `${bulan}-01`, akhir = geser(`${geser(`${bulan}-28`, 7).slice(0, 7)}-01`, -1), t = akhir < hariIni ? akhir : hariIni, setahun = new Date(Date.UTC(Number(bulan.slice(0, 4)), Number(bulan.slice(5)) - 12, 1)).toISOString().slice(0, 7);
    const [rekap, orang, posisi, butuh, ganti, [{ n: dulu }], latih, dekat, gaji] = await Promise.all([
        isiRekap(bulan, hariIni), daftarOrang(t),
        baris<{ jabatanId: string; jabatan: string; bagian: string; posisi: number }>(sql`SELECT j.id AS "jabatanId", j.nama AS jabatan, b.nama AS bagian, j.posisi::int AS posisi FROM hr.jabatan j JOIN hr.bagian b ON b.id = j.bagian_id WHERE j.aktif AND j.posisi > 0 ORDER BY b.nama, j.nama`),
        baris<{ status: "diajukan" | "disetujui"; permintaan: number; orang: number; mendesak: number }>(sql`SELECT b.status, count(*)::int AS permintaan, sum(b.jumlah - (SELECT count(*) FROM hr.kandidat k WHERE k.butuh_id = b.id AND k.status = 'diterima'))::int AS orang, count(*) FILTER (WHERE b.mendesak)::int AS mendesak FROM hr.butuh b WHERE b.status IN ('diajukan', 'disetujui') GROUP BY 1`),
        // Masa kerja yang diganti karena kontraknya diperpanjang bukan masuk dan bukan keluar.
        baris<{ bulan: string; masuk: number; keluar: number }>(sql`SELECT b AS bulan, (SELECT count(DISTINCT m.karyawan_id)::int FROM hr.masa_kerja m WHERE m.batal_alasan = '' AND to_char(m.mulai, 'YYYY-MM') = b AND m.awal = m.mulai) AS masuk,
            (SELECT count(DISTINCT m.karyawan_id)::int FROM hr.masa_kerja m WHERE m.batal_alasan = '' AND to_char(m.selesai, 'YYYY-MM') = b AND m.selesai <= ${t}::date AND NOT EXISTS (SELECT 1 FROM hr.masa_kerja n WHERE n.karyawan_id = m.karyawan_id AND n.batal_alasan = '' AND n.mulai > m.mulai AND n.mulai <= m.selesai + 1)) AS keluar
            FROM (SELECT to_char(g, 'YYYY-MM') AS b FROM generate_series(${`${setahun}-01`}::date, ${awal}::date, interval '1 month') g) z ORDER BY 1`),
        // Dari masa kerjanya, bukan dari daftar orang: yang masa kerjanya belum dicatat bukan bukti ia sudah bekerja setahun lalu.
        baris<{ n: number }>(sql`SELECT count(DISTINCT karyawan_id)::int AS n FROM hr.masa_kerja WHERE batal_alasan = '' AND mulai < ${`${setahun}-01`}::date AND (selesai IS NULL OR selesai >= ${`${setahun}-01`}::date - 1)`), wajibOrang(null, t), pengingat(hariIni, a.pribadi),
        biaya ? baris<{ bagian: string; orang: number; hasil: number; beban: number }>(sql`SELECT coalesce(nullif(g.bagian, ''), ${TANPA}) AS bagian, count(*)::int AS orang, sum(g.hasil)::float AS hasil, sum(g.beban)::float AS beban FROM hr.gaji_orang g JOIN hr.gaji_periode p ON p.id = g.periode_id WHERE p.bulan = ${bulan} AND g.status NOT IN ('draf', 'diperiksa') GROUP BY 1 ORDER BY 3 DESC`) : null,
    ]);
    const nama = (b: string) => b || TANPA, bagian = [...new Set([...orang.map((o) => nama(o.bagian)), ...rekap.rows.map((r) => nama(r.bagian))])].sort();
    const rows = bagian.map((b) => {
        const o = orang.filter((x) => nama(x.bagian) === b), r = rekap.rows.filter((x) => nama(x.bagian) === b), jumlah = (f: (x: typeof r[number]) => number) => r.reduce((n, x) => n + f(x), 0), w = o.map((x) => latih.get(x.id) ?? { wajib: 0, lulus: 0 });
        return { bagian: b, orang: o.length, hadir: jumlah((x) => x.hadir), telat: jumlah((x) => x.telat), absen: jumlah((x) => x.cuti + x.izin + x.sakit), belum: jumlah((x) => x.belum), lembur: jumlah((x) => x.lembur), wajib: w.reduce((n, x) => n + x.wajib, 0), lulus: w.reduce((n, x) => n + x.lulus, 0) };
    });
    const kosong = posisi.map((p) => ({ jabatan: p.jabatan, bagian: p.bagian, posisi: p.posisi, isi: orang.filter((o) => o.jabatanId === p.jabatanId).length })).filter((p) => p.isi < p.posisi), keluar = ganti.reduce((n, g) => n + g.keluar, 0), rata = (dulu + orang.length) / 2;
    return { bulan, sampai: t, orang: orang.length, rows, kosong, butuh: { diajukan: butuh.find((x) => x.status === "diajukan") ?? null, dicari: butuh.find((x) => x.status === "disetujui") ?? null }, ganti, /** Keluar dalam 12 bulan dibanding rata-rata jumlah karyawan; kosong bila setahun lalu belum ada datanya. */ pergantian: dulu ? Math.round((keluar / rata) * 1000) / 10 : null,
        lembur: rekap.sebabLembur, lemburBelumSelesai: rekap.lemburBelumSelesai, saran: saranLembur(rekap.sebabLembur), dekat: dekat.filter((x) => x.sisa <= 60), biaya: gaji };
}
export type Ringkasan = Awaited<ReturnType<typeof isiRingkasan>>;
