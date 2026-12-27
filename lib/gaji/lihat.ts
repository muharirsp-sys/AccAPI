/*
 * Tujuan: Data untuk layar Gaji (owner Q372-Q377, Q380, Q383): daftar periode, isi satu periode beserta yang berubah sejak dihitung, rincian satu orang, komponen dan nilainya, dan hitungan yang menunggu. Yang membuka nominal orang lain dicatat.
 * Caller: app/api/gaji, app/api/gaji/unduh. Uji: ./gaji-pg.test.ts. Dependensi: ./hitung, ./banding, ./insentif. Main Functions: isiDaftar, isiPeriode, isiOrang, isiKomponen, isiTanya, isiInsentif, jumlahGaji, catatBuka, berkasGaji. Side Effects: catatBuka menulis hr.gaji_jejak; selebihnya hanya SELECT.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { geser } from "@/lib/hr/aturan";
import { tanggalWita } from "@/lib/tampil";
import { GOLONGAN, STATUS_GAJI, TERKUNCI, aturanPada, bedaSlip, statusPeriode, type Aturan, type Baris, type Cara, type Kurang, type Lingkup, type Masalah, type StatusGaji } from "./aturan";
import { muatBanding, ringkasBanding } from "./banding";
import { baris, catatGaji, kunciBulan, muatPeriode, namaBulan, type AktorGaji, type Periode } from "./dasar";
import { hitungSatu, masalahBersama, muatAturan, muatBahan, muatKomponen, terpotongSql, usang } from "./hitung";
import { muatInsentif } from "./insentif";
import { usulSendiri } from "./komponen";
import { bukuExcel } from "./unggah";

/** `sekali` = paling banyak satu catatan per orang per hari, untuk daftar yang sering dibuka. */
export async function catatBuka(a: AktorGaji, jenis: string, keterangan: string, r: { periodeId?: string; karyawanId?: string; sekali?: boolean } = {}) {
    if (r.sekali) { const [x] = await baris<{ ada: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM hr.gaji_jejak WHERE jenis = ${jenis} AND oleh_id = ${a.id} AND periode_id IS NOT DISTINCT FROM ${r.periodeId ?? null}::uuid AND (pada AT TIME ZONE 'Asia/Makassar')::date = (now() AT TIME ZONE 'Asia/Makassar')::date) AS ada`); if (x.ada) return; }
    await catatGaji(db, a, jenis, keterangan, r);
}
export async function isiDaftar() {
    const [p, s] = await Promise.all([
        baris<Pick<Periode, "id" | "bulan" | "absenDari" | "absenSampai" | "lemburDari" | "lemburSampai" | "bayar" | "catatan" | "samaNama"> & { sama: boolean }>(sql`SELECT id, bulan, to_char(absen_dari, 'YYYY-MM-DD') AS "absenDari", to_char(absen_sampai, 'YYYY-MM-DD') AS "absenSampai", to_char(lembur_dari, 'YYYY-MM-DD') AS "lemburDari", to_char(lembur_sampai, 'YYYY-MM-DD') AS "lemburSampai", to_char(bayar, 'YYYY-MM-DD') AS bayar, catatan, sama_nama AS "samaNama", sama_pada IS NOT NULL AS sama FROM hr.gaji_periode ORDER BY bulan DESC`),
        baris<{ id: string; status: StatusGaji; n: number; bersih: number }>(sql`SELECT periode_id AS id, status, count(*)::int AS n, sum(bersih)::float8 AS bersih FROM hr.gaji_orang WHERE baris <> '[]'::jsonb GROUP BY 1, 2`),
    ]);
    return { adaSama: p.some((x) => x.sama), periode: p.map((x) => { const r = s.filter((y) => y.id === x.id), per = Object.fromEntries(r.map((y) => [y.status, y.n])) as Partial<Record<StatusGaji, number>>; return { ...x, nama: namaBulan(x.bulan), orang: r.reduce((n, y) => n + y.n, 0), bersih: r.reduce((n, y) => n + y.bersih, 0), per, status: statusPeriode(per) }; }) };
}
type BarisOrang = { karyawanId: string; nomor: string; nama: string; jabatan: string; bagian: string; status: StatusGaji; hasil: number; potong: number; beban: number; bersih: number; masalah: Masalah[]; tahan: string; penjelasan: string; sidik: string; rekening: string; rekeningKini: string; hitungNama: string; periksaNama: string | null; sahNama: string | null; dibayarPada: string | null; rujukan: string; bayarCatatan: string; tanya: number; kosong: boolean };
const muatOrang = (periodeId: string) => baris<BarisOrang>(sql`SELECT o.karyawan_id AS "karyawanId", o.nomor, o.nama, o.jabatan, o.bagian, o.status, o.hasil::float8 AS hasil, o.potong::float8 AS potong, o.beban::float8 AS beban, o.bersih::float8 AS bersih, o.masalah, o.tahan, o.penjelasan, o.sidik, o.rekening, coalesce(k.pribadi->>'rekening', '') AS "rekeningKini", o.hitung_nama AS "hitungNama", o.periksa_nama AS "periksaNama", o.sah_nama AS "sahNama", to_char(o.dibayar_pada, 'YYYY-MM-DD') AS "dibayarPada", o.rujukan, o.bayar_catatan AS "bayarCatatan", (SELECT count(*)::int FROM hr.gaji_tanya t WHERE t.periode_id = o.periode_id AND t.karyawan_id = o.karyawan_id AND t.jawab IS NULL) AS tanya, o.baris = '[]'::jsonb AND o.tahan <> '' AS kosong FROM hr.gaji_orang o JOIN hr.karyawan k ON k.id = o.karyawan_id WHERE o.periode_id = ${periodeId}::uuid ORDER BY o.nama`);
/** Hitungan sistem pernah dinyatakan sama dengan hitungan perusahaan (Q372). */
const sudahSama = () => baris<{ ada: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM hr.gaji_periode WHERE sama_pada IS NOT NULL) AS ada`);
export async function isiPeriode(id: string, hariIni: string) {
    const p = await muatPeriode(id);
    if (!p) return null;
    const [b, orang, banding, [sama], [lalu], hak] = await Promise.all([
        muatBahan(p), muatOrang(id), ringkasBanding(id), sudahSama(),
        baris<{ absen: string; lembur: string }>(sql`SELECT to_char(absen_sampai, 'YYYY-MM-DD') AS absen, to_char(lembur_sampai, 'YYYY-MM-DD') AS lembur FROM hr.gaji_periode WHERE bulan < ${p.bulan} ORDER BY bulan DESC LIMIT 1`),
        baris<{ tahun: number; bulan: number }>(sql`SELECT DISTINCT tahun, bulan FROM hr.insentif_hak WHERE periode_id = ${id}::uuid AND status = 'gaji'`),
    ]);
    const kini = new Map(b.orang.map((o) => [o.id, hitungSatu(b, o)])), perhatian: string[] = [], celah = (akhir: string | undefined, awal: string, nama: string) => { if (akhir && geser(akhir, 1) < awal) perhatian.push(`${nama} ${tanggalWita(geser(akhir, 1))} sampai ${tanggalWita(geser(awal, -1))} tidak masuk periode mana pun.`); };
    celah(lalu?.absen, p.absenDari, "Absensi"); celah(lalu?.lembur, p.lemburDari, "Lembur");
    // Nilai insentif yang berubah sesudah dimasukkan ke gaji tidak ikut berubah sendiri.
    const ubah = (await Promise.all(hak.map((h) => muatInsentif(h.tahun, h.bulan, hariIni)))).flatMap((x) => x.rows.filter((r) => r.status === "koreksi" && r.bagian.some((y) => y.status === "gaji" && y.periode === p.bulan)));
    if (ubah.length) perhatian.push(`${ubah.length} insentif berubah nilainya sesudah dimasukkan ke gaji ini: ${ubah.slice(0, 3).map((r) => `${r.nama}${r.principle === "-" ? "" : ` ${r.principle}`}`).join(", ")}${ubah.length > 3 ? ", dan lainnya" : ""}. Lihat di Insentif.`);
    const rows = orang.map(({ sidik, rekening, rekeningKini, ...o }) => { const j = kini.get(o.karyawanId), kunci = TERKUNCI.includes(o.status); return { ...o, adaRekening: Boolean(kunci ? rekening : rekeningKini), usang: !kunci && (o.kosong ? Boolean(j) : usang(j, { sidik, masalah: o.masalah })), rekeningBeda: kunci && o.status !== "terbayar" && rekening !== rekeningKini }; }), dihitung = new Set(orang.map((o) => o.karyawanId)), isi = rows.filter((r) => !r.kosong), per: Partial<Record<StatusGaji, number>> = {};
    for (const r of isi) per[r.status] = (per[r.status] ?? 0) + 1;
    const jumlah = (k: "hasil" | "potong" | "beban" | "bersih") => isi.reduce((n, r) => n + r[k], 0);
    return { periode: { ...p, nama: namaBulan(p.bulan) }, adaSama: sama.ada, bersama: masalahBersama(b, hariIni), perhatian, banding, belumDihitung: b.orang.filter((o) => !dihitung.has(o.id)).length, per, status: statusPeriode(per), total: { orang: isi.length, hasil: jumlah("hasil"), potong: jumlah("potong"), beban: jumlah("beban"), bersih: jumlah("bersih") }, rows };
}

export type SlipIsi = { baris: Baris[]; hasil: number; potong: number; beban: number; bersih: number };
export async function isiOrang(periodeId: string, karyawanId: string, hariIni: string) {
    const p = await muatPeriode(periodeId);
    if (!p) return null;
    const [[o], [lalu], isian, tanya, jejak, banding, komponen, versi, [k], b, [sama], asal] = await Promise.all([
        baris<SlipIsi & { nomor: string; nama: string; jabatan: string; bagian: string; status: StatusGaji; kurang: Kurang[]; masalah: Masalah[]; sidik: string; tahan: string; penjelasan: string; rekening: string; hitungNama: string; hitungPada: string; periksaNama: string | null; sahNama: string | null; sahAlasan: string; dibayarPada: string | null; rujukan: string; bayarCatatan: string }>(sql`SELECT nomor, nama, jabatan, bagian, status, baris, kurang, masalah, sidik, hasil::float8 AS hasil, potong::float8 AS potong, beban::float8 AS beban, bersih::float8 AS bersih, tahan, penjelasan, rekening, hitung_nama AS "hitungNama", hitung_pada AS "hitungPada", periksa_nama AS "periksaNama", sah_nama AS "sahNama", sah_alasan AS "sahAlasan", to_char(dibayar_pada, 'YYYY-MM-DD') AS "dibayarPada", rujukan, bayar_catatan AS "bayarCatatan" FROM hr.gaji_orang WHERE periode_id = ${periodeId}::uuid AND karyawan_id = ${karyawanId}::uuid`),
        baris<{ bulan: string; baris: Baris[]; bersih: number }>(sql`SELECT p.bulan, o.baris, o.bersih::float8 AS bersih FROM hr.gaji_orang o JOIN hr.gaji_periode p ON p.id = o.periode_id WHERE o.karyawan_id = ${karyawanId}::uuid AND p.bulan < ${p.bulan} AND o.baris <> '[]'::jsonb ORDER BY p.bulan DESC LIMIT 1`),
        baris<{ id: string; komponenId: string | null; nama: string; nilai: number; alasan: string; asal: string | null; olehNama: string }>(sql`SELECT i.id, i.komponen_id AS "komponenId", i.nama, i.nilai::float8 AS nilai, i.alasan, a.bulan AS asal, i.oleh_nama AS "olehNama" FROM hr.gaji_isian i LEFT JOIN hr.gaji_periode a ON a.id = i.asal_id WHERE i.periode_id = ${periodeId}::uuid AND i.karyawan_id = ${karyawanId}::uuid AND i.batal_alasan = '' ORDER BY i.pada`),
        baris<{ id: string; tanya: string; pada: string; jawab: string | null; jawabNama: string | null }>(sql`SELECT id, tanya, pada, jawab, jawab_nama AS "jawabNama" FROM hr.gaji_tanya WHERE periode_id = ${periodeId}::uuid AND karyawan_id = ${karyawanId}::uuid ORDER BY pada DESC`),
        baris<{ jenis: string; keterangan: string; oleh: string; pada: string }>(sql`SELECT jenis, keterangan, oleh_nama AS oleh, pada FROM hr.gaji_jejak WHERE periode_id = ${periodeId}::uuid AND (karyawan_id = ${karyawanId}::uuid OR isi->'orang' ? ${karyawanId}) ORDER BY id DESC LIMIT 60`),
        muatBanding(periodeId), muatKomponen(), muatAturan(), baris<{ nama: string; nomor: string }>(sql`SELECT nama, nomor FROM hr.karyawan WHERE id = ${karyawanId}::uuid`),
        muatBahan(p, undefined, [karyawanId]), sudahSama(),
        baris<{ id: string; bulan: string }>(sql`SELECT p.id, p.bulan FROM hr.gaji_orang o JOIN hr.gaji_periode p ON p.id = o.periode_id WHERE o.karyawan_id = ${karyawanId}::uuid AND p.bulan < ${p.bulan} AND o.status = ANY(${sql.param([...TERKUNCI])}::text[]) ORDER BY p.bulan DESC`),
    ]);
    if (!k) return null;
    const diisi = komponen.flatMap((x) => { const v = aturanPada(versi, x.id, p.absenSampai); return v?.cara === "isian" && !v.aturan.berhenti ? [{ id: x.id, nama: x.nama, golongan: x.golongan, wajib: Boolean(v.aturan.wajib), nilai: isian.find((i) => i.komponenId === x.id)?.nilai ?? null }] : []; });
    return { periode: { id: p.id, bulan: p.bulan, nama: namaBulan(p.bulan) }, karyawan: { id: karyawanId, ...k }, gaji: o ?? null, usang: Boolean(o && !TERKUNCI.includes(o.status) && (b.orang.length ? usang(hitungSatu(b, b.orang[0]), o) : o.baris.length)), adaSama: sama.ada, bersama: masalahBersama(b, hariIni), terkunci: Boolean(o && TERKUNCI.includes(o.status)), lalu: lalu && o ? { nama: namaBulan(lalu.bulan), bersih: lalu.bersih, beda: bedaSlip(o.baris, lalu.baris) } : null, asal: asal.map((x) => ({ id: x.id, nama: namaBulan(x.bulan) })), diisi, koreksi: isian.filter((i) => !i.komponenId).map((i) => ({ ...i, asal: i.asal ? namaBulan(i.asal) : "" })), tanya, jejak, banding: banding.find((x) => x.karyawanId === karyawanId) ?? null };
}

export async function isiKomponen(hariIni: string, akun: string) {
    const [komponen, aturan, nilai, orang, jabatan, bagian] = await Promise.all([
        muatKomponen(),
        baris<{ id: string; komponenId: string; cara: Cara; aturan: Aturan; mulai: string; alasan: string; status: "usul" | "sah"; olehNama: string; olehId: string; putusNama: string | null; urut: number }>(sql`SELECT id, komponen_id AS "komponenId", cara, aturan, to_char(mulai, 'YYYY-MM-DD') AS mulai, alasan, status, oleh_nama AS "olehNama", oleh_id AS "olehId", putus_nama AS "putusNama", urut::int FROM hr.gaji_aturan WHERE status IN ('usul', 'sah') ORDER BY mulai DESC, urut DESC`),
        baris<{ id: string; komponenId: string; lingkup: Lingkup; lingkupId: string | null; nilai: number | null; pokok: number | null; mulai: string; selesai: string | null; alasan: string; status: "usul" | "sah"; olehNama: string; olehId: string; urut: number; terpotong: number; sendiri: boolean }>(sql`SELECT id, komponen_id AS "komponenId", lingkup, lingkup_id AS "lingkupId", nilai::float8 AS nilai, pokok::float8 AS pokok, to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai, alasan, status, oleh_nama AS "olehNama", oleh_id AS "olehId", urut::int, CASE WHEN pinjaman IS NULL THEN 0 ELSE ${terpotongSql(sql`n.pinjaman`, sql`n.lingkup_id`)} END AS terpotong, status = 'usul' AND ${usulSendiri(akun)} AS sendiri FROM hr.gaji_nilai n WHERE status = 'usul' OR (status = 'sah' AND (selesai IS NULL OR selesai >= ${hariIni}::date - 62 OR lingkup = 'orang')) ORDER BY mulai DESC, urut DESC`),
        baris<{ id: string; nama: string; nomor: string }>(sql`SELECT id, nama, nomor FROM hr.karyawan WHERE digabung_ke IS NULL ORDER BY nama`), baris<{ id: string; nama: string; bagian: string }>(sql`SELECT j.id, j.nama, b.nama AS bagian FROM hr.jabatan j JOIN hr.bagian b ON b.id = j.bagian_id WHERE j.aktif ORDER BY b.nama, j.nama`), baris<{ id: string; nama: string }>(sql`SELECT id, nama FROM hr.bagian WHERE aktif ORDER BY nama`),
    ]);
    const nama = new Map([...orang, ...jabatan, ...bagian].map((x) => [x.id, x.nama])), terbaru = new Set<string>();
    // Di tiap lingkup hanya yang sedang berlaku dan yang akan berlaku; yang sudah diganti tetap ada di catatan.
    const berlaku = nilai.filter((n) => { if (n.status === "usul" || n.mulai > hariIni) return true; const k = `${n.komponenId}|${n.lingkup}|${n.lingkupId}`; if (terbaru.has(k) || (n.selesai && n.selesai < hariIni)) return false; terbaru.add(k); return n.nilai !== null; });
    const versi = aturan.filter((a) => a.status === "sah").map(({ komponenId, cara, aturan: x, mulai, urut }) => ({ komponenId, cara, aturan: x, mulai, urut }));
    return { komponen: komponen.map((k) => { const v = aturanPada(versi, k.id, hariIni), sedang = v ? aturan.find((a) => a.komponenId === k.id && a.status === "sah" && a.urut === v.urut) ?? null : null; return { ...k, sedang, nanti: aturan.filter((a) => a.komponenId === k.id && a.status === "sah" && a.mulai > hariIni), usul: aturan.find((a) => a.komponenId === k.id && a.status === "usul") ?? null }; }), /** Semua angsuran per orang yang sudah disahkan, termasuk yang sudah lewat, supaya layar melihat pinjaman yang sama dengan server. */ angsuran: nilai.filter((n) => n.status === "sah" && n.lingkup === "orang" && nilai.some((x) => x.komponenId === n.komponenId && x.pokok !== null)).map(({ komponenId, lingkupId, mulai, selesai, urut, nilai: n, pokok, terpotong }) => ({ komponenId, lingkupId, mulai, selesai, urut, nilai: n, pokok, terpotong })), nilai: berlaku.map((n) => ({ ...n, untuk: n.lingkupId ? nama.get(n.lingkupId) ?? "Tidak ditemukan" : "Semua karyawan" })), orang, jabatan, bagian };
}

export async function jumlahGaji(a: AktorGaji) {
    const [r] = await baris<{ usul: number; periksa: number; sahkan: number; tanya: number }>(sql`SELECT (SELECT count(*)::int FROM hr.gaji_aturan WHERE status = 'usul') + (SELECT count(*)::int FROM hr.gaji_nilai WHERE status = 'usul') AS usul, (SELECT count(*)::int FROM hr.gaji_orang WHERE status = 'draf' AND tahan = '' AND baris <> '[]'::jsonb) AS periksa, (SELECT count(*)::int FROM hr.gaji_orang WHERE status = 'diperiksa') AS sahkan, (SELECT count(*)::int FROM hr.gaji_tanya WHERE jawab IS NULL) AS tanya`);
    const n = { usul: a.sahkan ? r.usul : 0, periksa: a.periksa ? r.periksa : 0, sahkan: a.sahkan ? r.sahkan : 0, tanya: a.kelola ? r.tanya : 0 };
    return { ...n, jumlah: n.usul + n.periksa + n.sahkan + n.tanya };
}

/** Rincian semua orang dan daftar untuk pembayaran di bank. Angkanya sama dengan layar. */
export async function berkasGaji(periodeId: string): Promise<{ nama: string; isi: Buffer } | null> {
    const p = await muatPeriode(periodeId);
    if (!p) return null;
    const rows = await baris<SlipIsi & { nomor: string; nama: string; jabatan: string; bagian: string; status: StatusGaji; rekening: string; tahan: string; dibayarPada: string | null; rujukan: string }>(sql`SELECT nomor, nama, jabatan, bagian, status, rekening, tahan, baris, hasil::float8 AS hasil, potong::float8 AS potong, beban::float8 AS beban, bersih::float8 AS bersih, to_char(dibayar_pada, 'YYYY-MM-DD') AS "dibayarPada", rujukan FROM hr.gaji_orang WHERE periode_id = ${periodeId}::uuid AND baris <> '[]'::jsonb ORDER BY bagian, nama`);
    const kolom = new Map<string, Baris["golongan"]>(); for (const r of rows) for (const b of r.baris) if (!kolom.has(`${b.golongan}|${b.nama}`)) kolom.set(`${b.golongan}|${b.nama}`, b.golongan);
    const urut = [...kolom].sort((x, y) => Object.keys(GOLONGAN).indexOf(x[1]) - Object.keys(GOLONGAN).indexOf(y[1])).map(([k]) => k), isi = (r: SlipIsi, k: string) => r.baris.reduce((n, b) => n + (`${b.golongan}|${b.nama}` === k ? b.nilai : 0), 0) || null;
    return { nama: `Gaji ${namaBulan(p.bulan)}.xlsx`, isi: bukuExcel([
        { nama: "Rincian", atas: [`Gaji ${namaBulan(p.bulan)}`, `Absensi ${tanggalWita(p.absenDari)} sampai ${tanggalWita(p.absenSampai)}`], kolom: ["Nomor", "Nama", "Jabatan", "Bagian", "Keadaan", ...urut.map((k) => { const [g, n] = [k.slice(0, k.indexOf("|")) as Baris["golongan"], k.slice(k.indexOf("|") + 1)]; return g === "hasil" ? n : `${n} (${GOLONGAN[g].toLowerCase()})`; }), "Jumlah penghasilan", "Jumlah potongan", "Yang diterima", "Ditanggung perusahaan"], rows: rows.map((r) => [r.nomor, r.nama, r.jabatan, r.bagian, r.tahan ? `Ditahan: ${r.tahan}` : STATUS_GAJI[r.status], ...urut.map((k) => isi(r, k)), r.hasil, r.potong, r.bersih, r.beban]) },
        { nama: "Pembayaran", kolom: ["Nomor", "Nama", "Rekening gaji", "Yang diterima", "Keadaan", "Tanggal bayar", "Bukti"], rows: rows.filter((r) => TERKUNCI.includes(r.status) && r.status !== "disetujui").map((r) => [r.nomor, r.nama, r.rekening, r.bersih, STATUS_GAJI[r.status], r.dibayarPada ? tanggalWita(r.dibayarPada) : "", r.rujukan]) },
    ]) };
}

/** Pertanyaan slip: yang belum dijawab lebih dulu, lalu yang terakhir dijawab. */
export const isiTanya = async () => (await baris<{ id: string; periodeId: string; bulan: string; karyawanId: string; nama: string; tanya: string; pada: string; jawab: string | null; jawabNama: string | null }>(sql`SELECT t.id, t.periode_id AS "periodeId", p.bulan, t.karyawan_id AS "karyawanId", k.nama, t.tanya, t.pada, t.jawab, t.jawab_nama AS "jawabNama" FROM hr.gaji_tanya t JOIN hr.gaji_periode p ON p.id = t.periode_id JOIN hr.karyawan k ON k.id = t.karyawan_id ORDER BY t.jawab IS NOT NULL, t.pada DESC LIMIT 200`)).map((t) => ({ ...t, bulan: namaBulan(t.bulan) }));
/** Orang yang bisa dipilih tidak memuat pemakainya sendiri: penghasilannya diputuskan orang lain. */
export async function isiInsentif(tahun: number, bulan: number, hariIni: string, akun: string) {
    const [{ rows, gagal, sisaHari }, periode, orang] = await Promise.all([
        muatInsentif(tahun, bulan, hariIni), baris<{ id: string; bulan: string }>(sql`SELECT id, bulan FROM hr.gaji_periode ORDER BY bulan DESC LIMIT 12`), baris<{ id: string; nama: string; nomor: string }>(sql`SELECT id, nama, nomor FROM hr.karyawan WHERE digabung_ke IS NULL AND user_id IS DISTINCT FROM ${akun} ORDER BY nama`),
    ]);
    return { tahun, bulan, nama: namaBulan(kunciBulan(tahun, bulan)), gagal, sisaHari, rows, periode: periode.map((p) => ({ ...p, nama: namaBulan(p.bulan) })), orang };
}
