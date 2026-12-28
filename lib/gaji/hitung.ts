/*
 * Tujuan: Mengumpulkan bahan gaji satu periode dari data karyawan (penugasan, kehadiran, lembur yang hasilnya sudah diterima), komponen yang sudah disahkan, isian bulanan, koreksi, angsuran, dan hak insentif, lalu menghitung dan memeriksa tiap orang (owner Q372-Q378).
 * Caller: ./periode, ./lihat, ./simulasi. Uji: ./gaji-pg.test.ts. Dependensi: ./aturan, ./dasar, lib/hr/hitung. Main Functions: muatBahan, hitungSatu, masalahBersama. Side Effects: hanya SELECT.
 */
import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { hariKerja } from "@/lib/kalender-kerja";
import { geser } from "@/lib/hr/aturan";
import { daftarOrang, hitungKehadiran, jadwalOrang, muatJadwal, type Orang } from "@/lib/hr/hitung";
import { tanggalWita } from "@/lib/tampil";
import { TERKUNCI, aturanPada, hitungOrang, lemburPerHari, periksaOrang, salahAturan, type Baris, type Cara, type HakGaji, type HariGaji, type Hasil, type Komponen, type KomponenPakai, type Koreksi, type Masalah, type Masukan, type NilaiKomponen, type VersiAturan } from "./aturan";
import { baris, kunciBulan, namaBulan, type Periode } from "./dasar";

type X = Pick<Tx, "execute">;
const uuids = (v: readonly string[]) => sql`${sql.param([...v])}::uuid[]`, terkunci = sql`${sql.param([...TERKUNCI])}::text[]`, kel = <T,>(rows: readonly T[], k: (r: T) => string) => { const m = new Map<string, T[]>(); for (const r of rows) { const l = m.get(k(r)); if (l) l.push(r); else m.set(k(r), [r]); } return m; };
export const muatKomponen = (x: X = db) => baris<Komponen>(sql`SELECT id, nama, golongan, posisi AS urut FROM hr.gaji_komponen ORDER BY posisi, nama`, x);
export const muatAturan = (x: X = db) => baris<VersiAturan>(sql`SELECT komponen_id AS "komponenId", cara, aturan, to_char(mulai, 'YYYY-MM-DD') AS mulai, urut::int FROM hr.gaji_aturan WHERE status = 'sah'`, x);
export const muatNilai = (sampai: string, x: X = db) => baris<NilaiKomponen>(sql`SELECT id, komponen_id AS "komponenId", lingkup, lingkup_id AS "lingkupId", nilai::float8 AS nilai, pokok::float8 AS pokok, pinjaman, to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai, urut::int FROM hr.gaji_nilai WHERE status = 'sah' AND mulai <= ${sampai}::date`, x);

export type Lalu = { karyawanId: string; bulan: string; bersih: number; baris: Baris[]; rekening: string };
export type OrangGaji = Orang & { rekening: string; ktp: string; npwp: string; keluar: string | null };
export type Bahan = { periode: Periode; komponen: KomponenPakai[]; semuaKomponen: Komponen[]; versi: VersiAturan[]; nilai: NilaiKomponen[]; orang: OrangGaji[]; masuk: Map<string, Masukan>; lalu: Map<string, Lalu>; belumSelesai: Map<string, string>; lunas: Map<string, string[]>; lemburMenunggu: Map<string, number>; usul: Map<string, number>; usulUmum: number; tanpaJadwal: Set<string>; kembar: Map<string, string[]> };
/** `hanya` = hitung ulang sebagian orang saja; pencarian orang kembar tetap memakai semuanya. */
export async function muatBahan(p: Periode, x: X = db, hanya?: readonly string[], kini = new Date()): Promise<Bahan> {
    const { absenDari: dari, absenSampai: sampai } = p, pilih = (k: ReturnType<typeof sql>) => (hanya ? sql`${k} = ANY(${uuids(hanya)})` : sql`true`);
    // Yang sudah keluar tetapi masih punya isian, koreksi, atau insentif di periode ini ikut dihitung.
    const titipan = (await baris<{ id: string }>(sql`SELECT karyawan_id AS id FROM hr.gaji_isian WHERE periode_id = ${p.id}::uuid AND batal_alasan = '' UNION SELECT karyawan_id FROM hr.insentif_hak WHERE periode_id = ${p.id}::uuid AND status <> 'lepas'`, x)).map((r) => r.id);
    const [bekerja, tertinggal] = await Promise.all([daftarOrang(sampai, x, undefined, dari), titipan.length ? baris<Orang>(sql`SELECT k.id, k.nomor, k.nama, k.user_id AS "userId", j.bagian_id AS "bagianId", coalesce(b.nama, '') AS bagian, j.id AS "jabatanId", coalesce(j.nama, '') AS jabatan, u.jenis, NULL AS "atasanId", '' AS atasan, '[]'::jsonb AS divisi, '' AS area, true AS masa FROM hr.karyawan k LEFT JOIN LATERAL (SELECT t.* FROM hr.tugas t WHERE t.karyawan_id = k.id AND t.jenis = 'utama' AND t.batal_alasan = '' ORDER BY t.mulai DESC LIMIT 1) u ON true LEFT JOIN hr.jabatan j ON j.id = u.jabatan_id LEFT JOIN hr.bagian b ON b.id = j.bagian_id WHERE k.id = ANY(${uuids(titipan)}) AND k.digabung_ke IS NULL`, x) : Promise.resolve([])]);
    const semua = [...bekerja, ...tertinggal.filter((t) => !bekerja.some((b) => b.id === t.id))], dipilih = hanya ? semua.filter((o) => hanya.includes(o.id)) : semua, idn = dipilih.map((o) => o.id);
    const [semuaKomponen, versi, nilai, pribadi, masa, tugas, jadwal, hari, lembur, isian, angsur, hak, lalu, belum, usul] = await Promise.all([
        muatKomponen(x), muatAturan(x), muatNilai(sampai, x),
        baris<{ id: string; nama: string; nomor: string; rekening: string; ktp: string; npwp: string }>(sql`SELECT id, nama, nomor, coalesce(pribadi->>'rekening', '') AS rekening, coalesce(pribadi->>'ktp', '') AS ktp, coalesce(pribadi->>'npwp', '') AS npwp FROM hr.karyawan WHERE id = ANY(${uuids(semua.map((o) => o.id))})`, x),
        baris<{ id: string; mulai: string; selesai: string | null }>(sql`SELECT karyawan_id AS id, to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai FROM hr.masa_kerja WHERE batal_alasan = '' AND karyawan_id = ANY(${uuids(idn)}) ORDER BY mulai`, x),
        baris<{ id: string; jabatanId: string; bagianId: string; mulai: string; selesai: string | null }>(sql`SELECT t.karyawan_id AS id, t.jabatan_id AS "jabatanId", j.bagian_id AS "bagianId", to_char(t.mulai, 'YYYY-MM-DD') AS mulai, to_char(t.selesai, 'YYYY-MM-DD') AS selesai FROM hr.tugas t JOIN hr.jabatan j ON j.id = t.jabatan_id WHERE t.jenis = 'utama' AND t.batal_alasan = '' AND t.karyawan_id = ANY(${uuids(idn)}) ORDER BY t.mulai DESC`, x),
        muatJadwal(dari, sampai, x), idn.length ? hitungKehadiran({ dari, sampai, orang: idn, kini }, x) : Promise.resolve([]),
        // Hanya lembur yang hasilnya sudah diterima yang dibayar; selebihnya menunggu keputusan (Q375). Sehari sebelum rentangnya ikut dibaca, supaya jam lewat tengah malam yang sudah masuk periode sebelumnya tidak dibayar lagi.
        baris<{ id: string; status: string; tanggal: string; nyata: { mulai: string; selesai: string } | null }>(sql`SELECT karyawan_id AS id, status, to_char(dari, 'YYYY-MM-DD') AS tanggal, isi->'nyata' AS nyata FROM hr.ajuan WHERE jenis = 'lembur' AND status IN ('atasan', 'hrd', 'disetujui', 'dilaporkan', 'selesai') AND dari BETWEEN ${p.lemburDari}::date - 1 AND ${p.lemburSampai}::date AND karyawan_id = ANY(${uuids(idn)})`, x),
        baris<{ id: string; orang: string; komponenId: string | null; nama: string; nilai: number; asal: string | null; alasan: string }>(sql`SELECT i.id, i.karyawan_id AS orang, i.komponen_id AS "komponenId", i.nama, i.nilai::float8 AS nilai, a.bulan AS asal, i.alasan FROM hr.gaji_isian i LEFT JOIN hr.gaji_periode a ON a.id = i.asal_id WHERE i.periode_id = ${p.id}::uuid AND i.batal_alasan = '' AND ${pilih(sql`i.karyawan_id`)} ORDER BY i.pada, i.id`, x),
        baris<{ orang: string; pinjamanId: string; jumlah: number }>(sql`SELECT o.karyawan_id AS orang, b->>'pinjamanId' AS "pinjamanId", sum((b->>'nilai')::numeric)::float8 AS jumlah FROM hr.gaji_orang o, jsonb_array_elements(o.baris) b WHERE o.status = ANY(${terkunci}) AND o.periode_id <> ${p.id}::uuid AND o.karyawan_id = ANY(${uuids(idn)}) AND b->>'pinjamanId' IS NOT NULL GROUP BY 1, 2`, x),
        baris<{ id: string; orang: string; kode: string; principle: string; tahun: number; bulan: number; bruto: number; pph: number; lunas: boolean }>(sql`SELECT h.id, h.karyawan_id AS orang, h.sales_code AS kode, h.principle, h.tahun, h.bulan, h.bruto::float8 AS bruto, h.pph::float8 AS pph, h.status = 'gaji' AND EXISTS (SELECT 1 FROM incentive_payments b WHERE b.sales_code = h.sales_code AND b.principle = h.principle AND b.period_year = h.tahun AND b.period_month = h.bulan AND b.payment_status = 'lunas') AS lunas FROM hr.insentif_hak h WHERE h.periode_id = ${p.id}::uuid AND h.status <> 'lepas' AND ${pilih(sql`h.karyawan_id`)} ORDER BY h.tahun, h.bulan, h.sales_code, h.principle`, x),
        baris<Lalu>(sql`SELECT DISTINCT ON (o.karyawan_id) o.karyawan_id AS "karyawanId", q.bulan, o.bersih::float8 AS bersih, o.baris, o.rekening FROM hr.gaji_orang o JOIN hr.gaji_periode q ON q.id = o.periode_id WHERE q.bulan < ${p.bulan} AND o.status = ANY(${terkunci}) AND o.karyawan_id = ANY(${uuids(idn)}) ORDER BY o.karyawan_id, q.bulan DESC`, x),
        baris<{ orang: string; bulan: string }>(sql`SELECT o.karyawan_id AS orang, min(q.bulan) AS bulan FROM hr.gaji_orang o JOIN hr.gaji_periode q ON q.id = o.periode_id WHERE q.bulan < ${p.bulan} AND o.status IN ('draf', 'diperiksa') AND o.baris <> '[]'::jsonb AND o.karyawan_id = ANY(${uuids(idn)}) GROUP BY 1`, x),
        baris<{ orang: string | null; n: number }>(sql`SELECT CASE WHEN lingkup = 'orang' THEN lingkup_id END AS orang, count(*)::int AS n FROM hr.gaji_nilai WHERE status = 'usul' AND mulai <= ${sampai}::date GROUP BY 1`, x),
    ]);
    const komponen = semuaKomponen.flatMap((k): KomponenPakai[] => { const v = aturanPada(versi, k.id, sampai); return v && !v.aturan.berhenti ? [{ ...k, versi: v }] : []; });
    const P = new Map(pribadi.map((r) => [r.id, r])), M = kel(masa, (r) => r.id), T = kel(tugas, (r) => r.id), H = new Map(hari.map((h) => [`${h.karyawanId}|${h.tanggal}`, h])), L = kel(lembur, (r) => r.id), I = kel(isian, (r) => r.orang), G = kel(hak, (r) => r.orang), A = kel(angsur, (r) => r.orang);
    const tanggal: string[] = []; for (let t = dari; t <= sampai; t = geser(t, 1)) tanggal.push(t);
    const masuk = new Map<string, Masukan>(), tanpaJadwal = new Set<string>();
    for (const o of dipilih) {
        const jam = jadwalOrang(jadwal, o.id), kerjaHari = tanggal.map((t): HariGaji => {
            const j = jam(t), u = (T.get(o.id) ?? []).find((y) => y.mulai <= t && (!y.selesai || y.selesai >= t)), h = H.get(`${o.id}|${t}`);
            if (j === "belum") tanpaJadwal.add(o.id);
            return { karyawanId: o.id, jabatanId: u?.jabatanId ?? o.jabatanId, bagianId: u?.bagianId ?? o.bagianId, tanggal: t, kerja: j === "belum" ? hariKerja(t, jadwal.kalender) : j !== "libur", aktif: Boolean(h), status: h?.status ?? null, telat: h?.telat ?? 0 };
        });
        const isi = I.get(o.id) ?? [];
        masuk.set(o.id, {
            hari: kerjaHari, lembur: lemburPerHari((L.get(o.id) ?? []).flatMap((l) => (l.status === "selesai" && l.nyata ? [{ tanggal: l.tanggal, ...l.nyata }] : []))).filter((l) => l.tanggal >= p.lemburDari),
            isian: new Map(isi.flatMap((i) => (i.komponenId ? [[i.komponenId, i.nilai] as const] : []))), angsur: new Map((A.get(o.id) ?? []).map((r) => [r.pinjamanId, r.jumlah])),
            hak: (G.get(o.id) ?? []).map((h): HakGaji => ({ id: h.id, nama: h.principle === "-" ? h.kode.replace(":", " ") : h.principle, bulan: namaBulan(kunciBulan(h.tahun, h.bulan)), nilai: h.bruto, pph: h.pph })),
            koreksi: isi.flatMap((i): Koreksi[] => (i.komponenId ? [] : [{ id: i.id, nama: i.nama, nilai: i.nilai, asal: i.asal ? namaBulan(i.asal) : "", alasan: i.alasan }])),
        });
    }
    const kembar = new Map<string, string[]>(), sebut = (o: { nama: string; nomor: string }) => `${o.nama} (${o.nomor})`;
    for (const [kolom, label] of [["ktp", "Nomor KTP"], ["npwp", "NPWP"], ["rekening", "Rekening"], ["nama", "Nama"]] as const) for (const [k, l] of kel(pribadi, (r) => r[kolom].toUpperCase().replace(/[^A-Z0-9]/g, ""))) if (k && l.length > 1) for (const r of l) kembar.set(r.id, [...(kembar.get(r.id) ?? []), `${label} sama dengan ${l.filter((y) => y.id !== r.id).map(sebut).join(", ")}`]);
    const orang = dipilih.map((o): OrangGaji => { const m = M.get(o.id) ?? [], akhir = m.at(-1)?.selesai ?? null, r = P.get(o.id); return { ...o, rekening: r?.rekening ?? "", ktp: r?.ktp ?? "", npwp: r?.npwp ?? "", keluar: m.length && m.every((y) => y.selesai) && akhir && akhir < sampai ? akhir : null }; });
    return {
        periode: p, komponen, semuaKomponen, versi, nilai, orang, masuk, kembar, tanpaJadwal, lalu: new Map(lalu.map((r) => [r.karyawanId, r])), belumSelesai: new Map(belum.map((r) => [r.orang, namaBulan(r.bulan)])),
        lunas: new Map([...G].map(([id, l]) => [id, l.filter((h) => h.lunas).map((h) => `${h.principle === "-" ? h.kode : h.principle} ${namaBulan(kunciBulan(h.tahun, h.bulan))} sudah ditandai lunas di Insentif Sales`)])),
        lemburMenunggu: new Map([...L].map(([id, l]) => [id, l.filter((y) => y.status !== "selesai" && y.tanggal >= p.lemburDari).length])), usul: new Map(usul.flatMap((u) => (u.orang ? [[u.orang, u.n] as const] : []))), usulUmum: usul.find((u) => !u.orang)?.n ?? 0,
    };
}
export type Jadi = { orang: OrangGaji; hasil: Hasil; masalah: Masalah[]; sidik: string };
/** Hitungan yang isinya sama bersidik sama; dipakai menolak pengesahan atas hitungan yang datanya sudah berubah. */
export const sidikHasil = (h: Hasil, rekening: string) => createHash("sha256").update(JSON.stringify([h.baris, h.kurang, h.hasil, h.potong, h.beban, rekening])).digest("hex").slice(0, 32);
export function hitungSatu(b: Bahan, o: OrangGaji): Jadi {
    const m = b.masuk.get(o.id)!, hasil = hitungOrang(b.komponen, b.nilai, m), lalu = b.lalu.get(o.id), kerja = m.hari.filter((h) => h.aktif && h.kerja), nama = new Set(hasil.baris.map((r) => r.nama));
    const masalah = periksaOrang({
        hasil, lalu: lalu ? { bersih: lalu.bersih, baris: lalu.baris, rekening: lalu.rekening, nama: namaBulan(lalu.bulan) } : null, belumSelesai: b.belumSelesai.get(o.id) ?? "", rekening: o.rekening, keluar: o.keluar, ganda: b.kembar.get(o.id) ?? [], insentifLunas: b.lunas.get(o.id) ?? [], lemburMenunggu: b.lemburMenunggu.get(o.id) ?? 0, usulMenunggu: b.usul.get(o.id) ?? 0,
        tanpaJadwal: b.tanpaJadwal.has(o.id) && kerja.length > 0, absenKosong: kerja.filter((h) => h.status === "belum" || h.status === "menunggu").length,
        luarJabatan: b.komponen.filter((k) => k.versi.aturan.jabatan?.length && nama.has(k.nama) && !k.versi.aturan.jabatan.includes(m.hari.at(-1)?.jabatanId ?? "")).map((k) => `${k.nama} tidak lazim untuk ${o.jabatan || "orang tanpa jabatan"}`),
        tetapPenuh: b.komponen.filter((k) => k.golongan === "hasil" && k.versi.cara === "tetap" && !k.versi.aturan.bagi && nama.has(k.nama)).map((k) => k.nama),
    });
    return { orang: o, hasil, masalah, sidik: sidikHasil(hasil, o.rekening) };
}
/** Terpotong sejauh ini untuk satu pinjaman, dari gaji yang sudah disahkan. */
export const terpotongSql = (pinjaman: SQL, karyawan: SQL) => sql`(SELECT coalesce(sum((b->>'nilai')::numeric), 0)::float8 FROM hr.gaji_orang o, jsonb_array_elements(o.baris) b WHERE o.karyawan_id = ${karyawan} AND o.status = ANY(${terkunci}) AND b->>'pinjamanId' = ${pinjaman}::text)`;
/** Hasil atau masalahnya tidak lagi sama dengan yang tersimpan, jadi harus dihitung ulang sebelum dilanjutkan. */
export const usang = (j: Jadi | undefined, o: { sidik: string; masalah: readonly Masalah[] }) => !j || j.sidik !== o.sidik || !samaMasalah(j.masalah, o.masalah);
export const samaMasalah = (a: readonly Masalah[], b: readonly Masalah[]) => { const k = (m: readonly Masalah[]) => JSON.stringify(m.map((x) => [x.jenis, x.rinci])); return k(a) === k(b); };
/** Kesalahan yang mengenai semua orang menahan semuanya (Q376). */
export function masalahBersama(b: Bahan, hariIni: string): string[] {
    const r: string[] = [], cara = new Map(b.komponen.map((k) => [k.id, k.versi.cara] as [string, Cara])), p = b.periode;
    if (!b.komponen.some((k) => k.golongan === "hasil")) r.push("Belum ada komponen penghasilan yang disahkan.");
    for (const k of b.komponen) { const s = salahAturan(k.versi.cara, k.versi.aturan, new Map([...cara].filter(([id]) => id !== k.id))); if (s) r.push(`Aturan ${k.nama} tidak bisa dipakai. ${s}`); }
    for (const k of b.semuaKomponen) if (!cara.has(k.id) && !b.versi.some((v) => v.komponenId === k.id && v.aturan.berhenti) && b.nilai.some((n) => n.komponenId === k.id)) r.push(`${k.nama} punya nilai, tetapi cara hitungnya belum berlaku untuk periode ini.`);
    if (b.usulUmum) r.push(`${b.usulUmum} usulan nilai untuk banyak orang belum diputuskan.`);
    const insentif = b.komponen.filter((k) => k.versi.cara === "insentif");
    if (insentif.length > 1) r.push(`${insentif.map((k) => k.nama).join(" dan ")} sama-sama memakai Insentif Sales, jadi haknya terhitung dua kali. Hentikan salah satunya.`);
    if (!insentif.length && [...b.masuk.values()].some((m) => m.hak.length)) r.push("Ada insentif yang dibayar lewat gaji, tetapi komponen insentifnya belum ada.");
    const akhir = p.absenSampai > p.lemburSampai ? p.absenSampai : p.lemburSampai;
    if (akhir >= hariIni) r.push(`Absensi atau lemburnya baru ditutup ${tanggalWita(akhir)}, jadi hitungannya masih sementara.`);
    return r;
}
