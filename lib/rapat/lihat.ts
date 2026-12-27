/*
 * Tujuan: Isi layar Rapat: jadwal, arsip, satu rapat beserta tindak lanjut rapat sebelumnya, usulan agenda, bahan angka, dan tugas dari keputusan (owner Q764-Q773).
 * Caller: app/api/rapat, lib/hr/saya. Uji: ./rapat-pg.test.ts. Dependensi: ./aturan, ./db, lib/persetujuan/db, lib/kasus/db, lib/manajemen/lihat. Main Functions: daftarRapat, rincianRapat, usulanAgenda, bahanRapat, tugasRapat, jumlahRapat, isianRapat. Side Effects: baca saja.
 */
import { sql, type SQL } from "drizzle-orm";
import { baris } from "@/lib/gudang/db";
import { ESKALASI, IZIN_KASUS } from "@/lib/kasus/aturan";
import { daftarKasus } from "@/lib/kasus/db";
import { akunManajemen } from "@/lib/manajemen/db";
import { perkiraan, ringkas } from "@/lib/manajemen/lihat";
import { HARI_LAMA, JENIS_SETUJU, hariTunggu } from "@/lib/persetujuan/aturan";
import { AKTIF, akunSetuju, untukAkun } from "@/lib/persetujuan/db";
import { IZIN_PROFIL_SEMUA } from "@/lib/profil-principal/aturan";
import { IZIN_RAPAT, hitungLanjut, keadaanKeputusan, peranRapat, type Agenda, type JenisRapat, type KeadaanKeputusan, type Notulen, type Peserta, type StatusKeputusanRapat, type StatusRapat } from "./aturan";
import type { AktorRapat } from "./db";

const iso = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`, hari = (k: SQL) => sql`to_char(${k}, 'YYYY-MM-DD')`;
/** Ketua dan notulis selalu ikut tercatat sebagai peserta. */
const boleh = (a: Pick<AktorRapat, "id" | "izin">) => (a.izin.has(IZIN_RAPAT.semua) ? sql`true` : sql`r.peserta @> ${JSON.stringify([{ id: a.id }])}::jsonb`);
const TEMPAT = sql`CASE WHEN p.status = 'dipesan' THEN g.nama ELSE r.tempat END`, SUMBER = sql`rapat r LEFT JOIN umum_pesan p ON p.id = r.pesan_id LEFT JOIN umum_ruang g ON g.id = p.ruang_id LEFT JOIN principal c ON c.code = r.principal`;

export type BarisPutusan = { id: string; rapatId: string; nomor: string; judul: string; urut: number; isi: string; picId: string; pic: string; ketuaId: string; ketua: string; batas: string; ukuran: string; dukungan: string; evaluasi: string | null; status: StatusKeputusanRapat; hasil: string; laporPada: string | null; periksa: string | null; periksaPada: string | null; periksaKet: string; dampak: string; dampakOleh: string | null; keadaan: KeadaanKeputusan; /** Yang bisa dilakukan akun ini sekarang. */ milik: boolean; memeriksa: boolean };
const putusan = async (a: Pick<AktorRapat, "id" | "izin">, hariIni: string, dimana: SQL) => (await baris<Omit<BarisPutusan, "keadaan" | "milik" | "memeriksa"> & { ketuaAda: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM "user" u WHERE u.id = r.ketua_id AND ${AKTIF}) AS "ketuaAda", k.id::text AS id, k.rapat_id::text AS "rapatId", r.nomor, r.judul, k.urut, k.isi, k.pic_id AS "picId", k.pic_nama AS pic, r.ketua_id AS "ketuaId", r.ketua_nama AS ketua, ${hari(sql`k.batas`)} AS batas, k.ukuran, k.dukungan, ${hari(sql`k.evaluasi`)} AS evaluasi, k.status, k.hasil, ${iso(sql`k.lapor_pada`)} AS "laporPada",
    k.periksa_nama AS periksa, ${iso(sql`k.periksa_pada`)} AS "periksaPada", k.periksa_ket AS "periksaKet", k.dampak, k.dampak_nama AS "dampakOleh" FROM rapat_keputusan k JOIN rapat r ON r.id = k.rapat_id WHERE ${dimana} ORDER BY k.batas, r.nomor, k.urut LIMIT 500`))
    .map(({ ketuaAda, ...k }): BarisPutusan => ({ ...k, keadaan: keadaanKeputusan(k, hariIni), milik: k.picId === a.id, memeriksa: k.ketuaId === a.id || (!ketuaAda && a.izin.has(IZIN_RAPAT.semua)) }));

export type BarisRapat = { id: string; nomor: string; jenis: JenisRapat; judul: string; principal: string; mulai: string; menit: number; tempat: string; ketua: string; notulis: string; peserta: number; status: StatusRapat; statusKet: string; tulis: boolean; lewat: boolean; lanjut: ReturnType<typeof hitungLanjut> };
/** `datang` = belum terbit, termasuk yang sudah berlangsung tetapi notulennya belum terbit. */
export async function daftarRapat(a: AktorRapat, hariIni: string, v: { lalu: boolean; cari: string }): Promise<{ rows: BarisRapat[]; penuh: boolean; buat: boolean }> {
    const MAKS = 200, cari = `%${v.cari.replace(/[%_!]/g, "!$&")}%`, rows = await baris<Omit<BarisRapat, "lanjut">>(sql`SELECT r.id::text AS id, r.nomor, r.jenis, r.judul, coalesce(c.name, r.principal) AS principal, ${iso(sql`r.mulai`)} AS mulai, r.menit, ${TEMPAT} AS tempat, r.ketua_nama AS ketua, r.notulis_nama AS notulis, jsonb_array_length(r.peserta) AS peserta, r.status, r.status_ket AS "statusKet",
        ${a.id} IN (r.ketua_id, r.notulis_id) AS tulis, r.status = 'jadwal' AND r.mulai + r.menit * interval '1 minute' < now() AS lewat FROM ${SUMBER}
        WHERE ${boleh(a)} AND r.status ${v.lalu ? sql`<> 'jadwal'` : sql`= 'jadwal'`} AND ${v.cari ? sql`(r.judul ILIKE ${cari} ESCAPE '!' OR r.nomor ILIKE ${cari} ESCAPE '!' OR c.name ILIKE ${cari} ESCAPE '!')` : sql`true`} ORDER BY ${v.lalu ? sql`r.mulai DESC` : sql`r.mulai`}, r.nomor LIMIT ${MAKS + 1}`);
    const tampil = rows.slice(0, MAKS), k = v.lalu && tampil.length ? await putusan(a, hariIni, sql`k.rapat_id::text IN (${sql.join(tampil.map((r) => sql`${r.id}`), sql`, `)})`) : [];
    return { rows: tampil.map((r) => ({ ...r, lanjut: hitungLanjut(k.filter((x) => x.rapatId === r.id), hariIni) })), penuh: rows.length > MAKS, buat: a.izin.has(IZIN_RAPAT.buat) };
}

type Isi = { id: string; nomor: string; jenis: JenisRapat; judul: string; kodePrincipal: string; principal: string; mulai: string; menit: number; tempat: string; ruangId: string | null; ruangBatal: string | null; ketuaId: string; ketua: string; notulisId: string; notulis: string; peserta: Peserta[]; tamu: string; agenda: Agenda[]; notulen: Partial<Notulen>; status: StatusRapat; statusKet: string; olehId: string; oleh: string; versi: string; terbit: string | null; terbitOleh: string | null };
const satu = async (a: Pick<AktorRapat, "id" | "izin">, id: string) => (await baris<Isi>(sql`SELECT r.id::text AS id, r.nomor, r.jenis, r.judul, r.principal AS "kodePrincipal", coalesce(c.name, r.principal) AS principal, ${iso(sql`r.mulai`)} AS mulai, r.menit, ${TEMPAT} AS tempat, CASE WHEN p.status = 'dipesan' THEN p.ruang_id::text END AS "ruangId", CASE WHEN p.status <> 'dipesan' AND r.status = 'jadwal' THEN g.nama || CASE WHEN p.tutup_ket <> '' THEN ': ' || p.tutup_ket ELSE '' END END AS "ruangBatal",
    r.ketua_id AS "ketuaId", r.ketua_nama AS ketua, r.notulis_id AS "notulisId", r.notulis_nama AS notulis, r.peserta, r.tamu, r.agenda, r.notulen, r.status, r.status_ket AS "statusKet", r.oleh_id AS "olehId", r.oleh_nama AS oleh, ${iso(sql`r.diubah_pada`)} AS versi, ${iso(sql`r.terbit_pada`)} AS terbit, r.terbit_nama AS "terbitOleh"
    FROM ${SUMBER} WHERE r.id = ${id}::uuid AND ${boleh(a)}`))[0] ?? null;
/** Rapat sebelumnya yang sejenis (dan principal yang sama), hanya yang juga boleh dilihat akun ini: semua keputusan rapat terakhirnya, dan yang belum selesai dari rapat yang lebih lama (Q771). */
async function tindakLanjut(a: AktorRapat, r: Isi, hariIni: string) {
    const seri = sql`r.status = 'terbit' AND r.jenis = ${r.jenis} AND r.principal = ${r.kodePrincipal} AND r.mulai < ${r.mulai}::timestamptz AND ${boleh(a)}`, [dari] = await baris<{ id: string; nomor: string; judul: string; mulai: string }>(sql`SELECT r.id::text AS id, r.nomor, r.judul, ${iso(sql`r.mulai`)} AS mulai FROM rapat r WHERE ${seri} ORDER BY r.mulai DESC, r.nomor DESC LIMIT 1`);
    if (!dari) return null;
    const rows = await putusan(a, hariIni, sql`${seri} AND (r.id = ${dari.id}::uuid OR k.status IN ('jalan', 'lapor') OR (k.status = 'selesai' AND k.evaluasi <= ${hariIni}::date AND k.dampak = ''))`), urut: Record<KeadaanKeputusan, number> = { terlambat: 0, evaluasi: 1, lapor: 2, jalan: 3, selesai: 4, batal: 5 };
    return { dari, hitung: hitungLanjut(rows, hariIni), rows: rows.sort((x, y) => urut[x.keadaan] - urut[y.keadaan] || x.batas.localeCompare(y.batas)) };
}
export async function rincianRapat(a: AktorRapat, id: string, hariIni: string) {
    const r = await satu(a, id);
    if (!r) return null;
    const peran = peranRapat(r, a.id, a.izin), [keputusan, lanjut, jejak] = await Promise.all([r.status === "terbit" ? putusan(a, hariIni, sql`k.rapat_id = ${id}::uuid`) : [], tindakLanjut(a, r, hariIni),
        baris<{ id: string; ket: string; ralat: string | null; oleh: string; pada: string }>(sql`SELECT id::text AS id, ket, isi->>'ralat' AS ralat, oleh_nama AS oleh, ${iso(sql`pada`)} AS pada FROM umum_jejak WHERE ref_id = ${id}::uuid ORDER BY urut DESC LIMIT 200`)]);
    // Rancangan notulen hanya untuk yang menulisnya sampai diterbitkan.
    return { rapat: { ...r, notulen: r.status === "terbit" || peran.tulis ? r.notulen : null }, peran: { ...peran, batal: peran.tulis || r.olehId === a.id }, buat: a.izin.has(IZIN_RAPAT.buat), keputusan: keputusan.sort((x, y) => x.urut - y.urut), lanjut, jejak, mulaiSudah: Date.parse(r.mulai) <= Date.now(), lewat: r.status === "jadwal" && Date.parse(r.mulai) + r.menit * 60_000 < Date.now() };
}
export type IsiRapat = NonNullable<Awaited<ReturnType<typeof rincianRapat>>>;

/** Diusulkan dari yang memang tertunda; ketua yang memilih (Q765). Kasus dan persetujuannya hanya yang boleh dilihat akun ini. */
export async function usulanAgenda(a: AktorRapat, id: string, hariIni: string, kini = new Date()): Promise<{ rows: (Agenda & { ket: string })[] } | null> {
    const r = await satu(a, id);
    if (!r || !peranRapat(r, a.id, a.izin).tulis) return null;
    const [lanjut, kasus, setuju] = await Promise.all([tindakLanjut(a, r, hariIni), IZIN_KASUS.some((k) => a.izin.has(k)) ? daftarKasus({ id: a.id, nama: a.nama, punya: (k) => a.izin.has(k) }, false, kini) : [], akunSetuju({ user: { id: a.id, name: a.nama } }, a.izin, hariIni).then((x) => untukAkun(x, hariIni))]);
    const pakai = new Set(r.agenda.map((x) => x.ref).filter(Boolean)), kepala = r.jenis === "principal" ? r.kodePrincipal.toUpperCase() : "";
    return { rows: [
        ...(lanjut?.rows ?? []).filter((k) => k.keadaan === "terlambat" || k.keadaan === "evaluasi" || k.keadaan === "lapor").map((k) => ({ ref: `putusan:${k.id}`, judul: `Tindak lanjut: ${k.isi}`.slice(0, 200), ket: `${k.nomor}. ${k.keadaan === "terlambat" ? `${k.pic} belum selesai, batas waktunya sudah lewat` : k.keadaan === "lapor" ? `Sudah dilaporkan ${k.pic}, belum diperiksa` : "Sudah waktunya menilai dampaknya"}` })),
        ...kasus.filter((k) => k.tingkat >= 2 && (!kepala || k.principal.toUpperCase() === kepala)).slice(0, 10).map((k) => ({ ref: `kasus:${k.nomor}`, judul: `Kasus ${k.nomor}: ${k.judul}`.slice(0, 200), ket: ESKALASI[k.tingkat] })),
        ...(kepala ? [] : setuju.map((s) => ({ s, n: hariTunggu(s.diajukan, kini.getTime()) })).filter((x) => x.n >= HARI_LAMA).sort((x, y) => y.n - x.n).slice(0, 10).map(({ s, n }) => ({ ref: `setuju:${s.jenis}:${s.id}`, judul: `Persetujuan: ${s.judul}`.slice(0, 200), ket: `${JENIS_SETUJU[s.jenis].nama}, menunggu ${n} hari` }))),
    ].filter((x) => !pakai.has(x.ref)) };
}

/** Angka penjualan dan laba dari Accurate, hanya untuk yang boleh membuka Manajemen; evaluasi principal memakai bahan rapat di Profil Principal (Q766). */
export async function bahanRapat(a: AktorRapat, id: string, hariIni: string) {
    const r = await satu(a, id);
    if (!r) return null;
    if (r.jenis === "principal") return { principal: IZIN_PROFIL_SEMUA.some((k) => a.izin.has(k)) ? { kode: r.kodePrincipal, nama: r.principal } : null, angka: null };
    // Sama dengan layar Manajemen: yang hanya mencatat anggaran tidak melihat laba.
    if (!akunManajemen({ user: a }, a.izin)?.lihat) return { principal: null, angka: null };
    const [x, p] = await Promise.all([ringkas(hariIni, a.izin), perkiraan(hariIni)]);
    return { principal: null, angka: { kepala: x.kepala, bulan: x.bulan && { periode: x.bulan.periode, dari: x.bulan.dari, sampai: x.bulan.sampai, kini: x.bulan.kini, dulu: x.bulan.dulu }, riwayat: p.riwayat, ramal: p.rows.find((y) => y.divisi === "" && y.bulan === p.kini) ?? null, divisi: x.divisi.filter((d) => d.masalah.length).slice(0, 8).map((d) => ({ divisi: d.divisi, kondisi: d.kondisi, masalah: d.masalah, ditangani: d.ditangani })), putusan: x.lewat } };
}
export type BahanRapat = NonNullable<Awaited<ReturnType<typeof bahanRapat>>>;

/** Notulis yang sudah menulis tidak ditagih lagi; tinggal ketuanya yang menerbitkan. */
const NOTULEN_LEWAT = (akunId: string) => sql`r.status = 'jadwal' AND (r.ketua_id = ${akunId} OR (r.notulis_id = ${akunId} AND coalesce(r.notulen->>'masalah', '') = '' AND coalesce(jsonb_array_length(r.notulen->'keputusan'), 0) = 0)) AND r.mulai + r.menit * interval '1 minute' < now()`;
/** `semua` = yang punya izin melihat semua rapat ikut memeriksa milik ketua yang akunnya sudah tidak aktif. */
const PERIKSA = (akunId: string, hariIni: string, semua: boolean) => sql`(r.ketua_id = ${akunId}${semua ? sql` OR NOT EXISTS (SELECT 1 FROM "user" u WHERE u.id = r.ketua_id AND ${AKTIF})` : sql``}) AND (k.status = 'lapor' OR (k.status = 'selesai' AND k.evaluasi <= ${hariIni}::date AND k.dampak = ''))`;
/** Yang dikerjakan akun ini, yang menunggu diperiksanya sebagai ketua, dan notulen yang belum diterbitkan. */
export async function tugasRapat(a: Pick<AktorRapat, "id" | "izin">, hariIni: string) {
    const [milik, periksa, notulen] = await Promise.all([putusan(a, hariIni, sql`k.pic_id = ${a.id} AND k.status IN ('jalan', 'lapor')`), putusan(a, hariIni, PERIKSA(a.id, hariIni, a.izin.has(IZIN_RAPAT.semua))), baris<{ id: string; nomor: string; judul: string; mulai: string; ketua: boolean }>(sql`SELECT r.id::text AS id, r.nomor, r.judul, ${iso(sql`r.mulai`)} AS mulai, r.ketua_id = ${a.id} AS ketua FROM rapat r WHERE ${NOTULEN_LEWAT(a.id)} ORDER BY r.mulai LIMIT 100`)]);
    return { milik, periksa, notulen };
}
export const jumlahRapat = async (akunId: string, hariIni: string, semua = false): Promise<number> => (await baris<{ n: number }>(sql`SELECT ((SELECT count(*) FROM rapat_keputusan k JOIN rapat r ON r.id = k.rapat_id WHERE (k.pic_id = ${akunId} AND k.status = 'jalan') OR (${PERIKSA(akunId, hariIni, semua)})) + (SELECT count(*) FROM rapat r WHERE ${NOTULEN_LEWAT(akunId)}))::int AS n`))[0].n;

/** Pilihan di form jadwal: hanya untuk yang boleh membuat rapat atau sedang menjadi ketua atau notulis. */
export async function isianRapat(a: AktorRapat) {
    const [{ ada }] = await baris<{ ada: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM rapat r WHERE ${a.id} IN (r.ketua_id, r.notulis_id)) AS ada`);
    if (!ada && !a.izin.has(IZIN_RAPAT.buat) && !a.izin.has(IZIN_RAPAT.semua)) return null;
    const [akun, ruang, principal] = await Promise.all([baris<Peserta>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE ${AKTIF} ORDER BY 2, 1 LIMIT 2000`), baris<{ id: string; nama: string; kapasitas: number | null }>(sql`SELECT id::text AS id, nama, kapasitas FROM umum_ruang WHERE aktif AND bisa_dipesan ORDER BY nama`), baris<{ kode: string; nama: string }>(sql`SELECT code AS kode, name AS nama FROM principal WHERE is_active ORDER BY name`)]);
    return { akun, ruang: a.umum.karyawan ? ruang : [], principal };
}
export type IsianRapat = NonNullable<Awaited<ReturnType<typeof isianRapat>>>;
