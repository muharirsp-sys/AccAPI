/*
 * Tujuan: Isi layar Pusat Persetujuan: yang menunggu, pertanyaan, riwayat beserta pelaksanaannya, dan pengganti (owner Q794-Q803).
 * Caller: app/api/{persetujuan,saya}. Uji: ./persetujuan-pg.test.ts. Dependensi: ./aturan, ./db, ./sumber. Main Functions: isiTunggu, jumlahTunggu, jumlahTanya, isiTanya, isiRiwayat, isiWakil. Side Effects: baca saja.
 */
import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { baris } from "@/lib/gudang/db";
import { JENIS_SETUJU, isiBukti, urutkan, type BarisTunggu, type IsiBaris, type JenisSetuju } from "./aturan";
import { AKTIF, daftarWakil, jenisSendiri, untukAkun, type AktorSetuju } from "./db";
import { muatBuka, muatTunggu } from "./sumber";

const iso = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`, larik = (x: readonly string[]) => sql`ARRAY[${sql.join(x.map((y) => sql`${y}`), sql`, `)}]::text[]`;
export type BarisTanya = { id: string; jenis: JenisSetuju; objekId: string; judul: string; isi: string; olehId: string; oleh: string; pada: string; kepadaId: string; kepada: string; jawab: string; jawabPada: string | null };
const tanya = (dimana: SQL) => baris<BarisTanya>(sql`SELECT id::text AS id, jenis, objek_id AS "objekId", judul, isi, oleh_id AS "olehId", oleh_nama AS oleh, ${iso(sql`pada`)} AS pada, kepada_id AS "kepadaId", kepada_nama AS kepada, jawab, ${iso(sql`jawab_pada`)} AS "jawabPada" FROM persetujuan_tanya WHERE ${dimana} ORDER BY jawab_pada IS NOT NULL, pada DESC LIMIT 200`);
/** Yang pengajuannya sudah diputuskan tidak perlu dijawab lagi. */
async function belumDijawab(akunId: string, hariIni: string): Promise<BarisTanya[]> {
    const rows = await tanya(sql`kepada_id = ${akunId} AND jawab_pada IS NULL`);
    if (!rows.length) return [];
    const ada = new Set((await muatTunggu([...new Set(rows.map((r) => r.jenis))], hariIni)).map((b) => `${b.jenis}:${b.id}`));
    return rows.filter((r) => ada.has(`${r.jenis}:${r.objekId}`));
}
export async function isiTunggu(a: AktorSetuju, hariIni: string) {
    const [rows, buka] = await Promise.all([untukAkun(a, hariIni), muatBuka(a.id, a.izin)]), t = rows.length ? await tanya(sql`objek_id = ANY(${larik([...new Set(rows.map((r) => r.id))])})`) : [];
    // `milik`, `terlarang`, dan `cek` hanya untuk pemeriksaan di server.
    return { buka, rows: urutkan(rows).map(({ jenis, id, judul, nilai, rinci, perhatian, pengaju, pengajuId, diajukan, izin, wajib, sidik, sendiri, mewakili }) => ({ jenis, id, judul, nilai, rinci, perhatian, pengaju, pengajuId, diajukan, izin, wajib, sidik, sendiri, mewakili, tanya: t.filter((x) => x.jenis === jenis && x.objekId === id) })) };
}
export type BarisLayar = Awaited<ReturnType<typeof isiTunggu>>["rows"][number];
export async function jumlahTunggu(a: AktorSetuju, hariIni: string) {
    const [rows, t] = await Promise.all([untukAkun(a, hariIni), belumDijawab(a.id, hariIni)]);
    return { jumlah: rows.length + t.length, perhatian: rows.filter((r) => r.perhatian.length).length, tanya: t.length };
}
export const jumlahTanya = async (akunId: string, hariIni: string) => (await belumDijawab(akunId, hariIni)).length;
export async function isiTanya(a: AktorSetuju, hariIni: string) {
    const [perlu, semua] = await Promise.all([belumDijawab(a.id, hariIni), tanya(sql`kepada_id = ${a.id} OR oleh_id = ${a.id}`)]), id = new Set(perlu.map((x) => x.id));
    return { perlu, lain: semua.filter((x) => !id.has(x.id)) };
}

// ---------------------------------------------------------------- riwayat (Q802, Q803)
/** Disetujui belum berarti dilaksanakan. `terbukti` = nomornya sudah dicocokkan dengan dokumen di Accurate oleh bagian asalnya. */
export type Laksana = { tahap: "langsung" | "belum" | "jalan" | "terbukti" | "batal"; ket: string };
const LAKSANA: Partial<Record<JenisSetuju, (id: SQL) => SQL>> = {
    beli: (id) => sql`SELECT id::text AS id, CASE status WHEN 'datang' THEN 'jalan' WHEN 'disetujui' THEN 'belum' ELSE 'batal' END AS tahap, CASE WHEN status = 'datang' THEN 'Datang ' || to_char(datang_pada, 'DD/MM/YYYY') || ', faktur ' || faktur_no ELSE '' END AS ket FROM umum_beli WHERE id::text = ANY(${id})`,
    lepas: (id) => sql`SELECT id::text AS id, CASE status WHEN 'selesai' THEN 'jalan' WHEN 'disetujui' THEN 'belum' ELSE 'batal' END AS tahap, CASE WHEN status = 'selesai' THEN dokumen ELSE '' END AS ket FROM umum_lepas WHERE id::text = ANY(${id})`,
    ajuan: (id) => sql`SELECT id::text AS id, CASE WHEN jenis <> 'pakai' AND status = 'disetujui' THEN 'langsung' WHEN status = 'selesai' THEN 'terbukti' WHEN status = 'disetujui' THEN 'belum' ELSE 'batal' END AS tahap, jurnal AS ket FROM anggaran_ajuan WHERE id::text = ANY(${id})`,
    jurnal: (id) => sql`SELECT id::text AS id, CASE status WHEN 'dibukukan' THEN 'terbukti' WHEN 'disetujui' THEN 'belum' ELSE 'batal' END AS tahap, nomor_jurnal AS ket FROM jurnal_rancang WHERE id::text = ANY(${id})`,
    butuh: (id) => sql`SELECT id::text AS id, CASE status WHEN 'terpenuhi' THEN 'jalan' WHEN 'disetujui' THEN 'belum' ELSE 'batal' END AS tahap, '' AS ket FROM hr.butuh WHERE id::text = ANY(${id})`,
};
export type BarisRiwayat = { id: string; jenis: JenisSetuju; objekId: string; judul: string; nilai: number | null; isi: IsiBaris; sidik: string; utuh: boolean; putusan: "setuju" | "tolak"; alasan: string; oleh: string; jabatan: string; izin: string; mewakili: string | null; pada: string; hasil: "mulai" | "selesai" | "gagal"; pesan: string; laksana: Laksana | null };
/** Yang diputuskan akun ini, yang diputuskan penggantinya, dan yang jenisnya boleh diputuskannya. */
export async function isiRiwayat(a: AktorSetuju, v: { jenis: string; cari: string }): Promise<{ rows: BarisRiwayat[]; penuh: boolean }> {
    const MAKS = 200, boleh = jenisSendiri(a.izin), cari = `%${v.cari.replace(/[%_!]/g, "!$&")}%`;
    const r = await baris<Omit<BarisRiwayat, "utuh" | "laksana">>(sql`SELECT id::text AS id, jenis, objek_id AS "objekId", judul, nilai::float8 AS nilai, isi, sidik, putusan, alasan, oleh_nama AS oleh, jabatan, izin, wakil_dari_nama AS mewakili, ${iso(sql`pada`)} AS pada, hasil, pesan FROM persetujuan_putus
        WHERE (oleh_id = ${a.id} OR wakil_dari_id = ${a.id}${boleh.length ? sql` OR (jenis = ANY(${larik(boleh)}) AND izin = ANY(${larik([...a.izin])}))` : sql``}) AND ${v.jenis ? sql`jenis = ${v.jenis}` : sql`true`} AND ${v.cari ? sql`(judul ILIKE ${cari} ESCAPE '!' OR oleh_nama ILIKE ${cari} ESCAPE '!')` : sql`true`} ORDER BY pada DESC, id LIMIT ${MAKS + 1}`);
    const rows = r.slice(0, MAKS), tahap = new Map<string, Laksana>();
    await Promise.all((Object.keys(LAKSANA) as JenisSetuju[]).map(async (j) => { const x = rows.filter((y) => y.jenis === j && y.putusan === "setuju" && y.hasil === "selesai").map((y) => y.objekId); if (x.length) for (const l of await baris<Laksana & { id: string }>(LAKSANA[j]!(larik([...new Set(x)])))) tahap.set(`${j}:${l.id}`, { tahap: l.tahap, ket: l.ket }); }));
    return { penuh: r.length > MAKS, rows: rows.map((x) => ({ ...x, utuh: createHash("sha256").update(isiBukti({ ...x.isi, jenis: x.jenis, id: x.objekId, judul: x.judul, nilai: x.nilai, izin: x.izin } as BarisTunggu)).digest("hex") === x.sidik,
        laksana: x.putusan !== "setuju" || x.hasil !== "selesai" ? null : tahap.get(`${x.jenis}:${x.objekId}`) ?? { tahap: "langsung", ket: "" } })) };
}

export async function isiWakil(a: AktorSetuju) {
    const jenis = jenisSendiri(a.izin);
    return { rows: (await daftarWakil(a.id)).map((w) => ({ ...w, saya: w.dariId === a.id })), jenis: jenis.map((j) => ({ kode: j, nama: JENIS_SETUJU[j].nama, uang: JENIS_SETUJU[j].uang })), akun: jenis.length ? await baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE u.id <> ${a.id} AND ${AKTIF} ORDER BY 2, 1 LIMIT 2000`) : [] };
}
