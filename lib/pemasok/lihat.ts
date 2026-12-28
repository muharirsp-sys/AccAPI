/*
 * Tujuan: Isi layar Pemasok (owner Q478-Q491): daftar beserta yang menunggu diperiksa dan dugaan pemasok yang sama; rincian satu pemasok dengan hubungan Accurate, rekening, riwayat harga, pembelian kantor, penilaian yang bisa ditelusuri, dan dokumennya.
 * Caller: app/api/pemasok, lib/beranda (lewat rute). Uji: ./pemasok-pg.test.ts. Dependensi: ./aturan, ./db (muatCiri), lib/pembelian/db (ketepatan pesanan). Main Functions: isiPemasok, rinciPemasok, jumlahPemasok, pilihanPemasok.
 * Side Effects: hanya SELECT.
 */
import { sql, type SQL } from "drizzle-orm";
import { geser } from "@/lib/hr/aturan";
import { baris } from "@/lib/hr/dasar";
import { kirimPesanan } from "@/lib/pembelian/db";
import type { Tawaran } from "@/lib/umum/aturan";
import { dugaanSama, nilaiHarga, samarRekening, syaratPemasok, type BankAccurate, type Bentuk, type IsiUsul, type JenisUsul, type KelompokPemasok, type StatusPemasok, type StatusUsul, type TitikHarga, type Ukuran } from "./aturan";
import { PIHAK, muatCiri, type AktorPemasok } from "./db";

const iso = (k: SQL) => sql`to_char(${k}, 'YYYY-MM-DD')`, jam = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
/** Riwayat harga setahun; salinan LPB sendiri baru ada sejak akhir September 2026. */
const HARI_RIWAYAT = 365;
type BarisUsul = { id: string; pemasokId: string; kode: string; nama: string; jenis: JenisUsul; isi: IsiUsul; alasan: string; berkasId: string | null; status: StatusUsul; /** Yang tidak boleh mengesahkannya. */ pihak: string[]; oleh: string; pada: string; putus: string | null; putusPada: string | null; putusKet: string };
const daftarUsul = (hanya: SQL) => baris<BarisUsul>(sql`SELECT u.id, u.pemasok_id AS "pemasokId", p.kode, p.nama, u.jenis, u.isi, u.alasan, u.berkas_id AS "berkasId", u.status, ${PIHAK} AS pihak, u.oleh_nama AS oleh, ${jam(sql`u.pada`)} AS pada, u.putus_nama AS putus, ${jam(sql`u.putus_pada`)} AS "putusPada", u.putus_ket AS "putusKet" FROM pemasok_usul u JOIN pemasok p ON p.id = u.pemasok_id WHERE ${hanya} ORDER BY u.status = 'menunggu' DESC, u.pada DESC LIMIT 200`);
/** Rekening penuh hanya untuk yang mengurus atau mengesahkan. */
const samarkan = (u: BarisUsul, penuh: boolean): BarisUsul => (penuh || !u.isi.rekening ? u : { ...u, isi: { rekening: { ...u.isi.rekening, nomor: samarRekening(u.isi.rekening.nomor), pastikan: "" } } });

export async function isiPemasok(a: AktorPemasok, hariIni: string) {
    const penuh = a.hak.kelola || a.hak.sahkan, [rows, usul, ciri, putus, [baca], tunggal] = await Promise.all([
        baris<{ id: string; kode: string; nama: string; kelompok: KelompokPemasok; bentuk: Bentuk; status: StatusPemasok; statusKet: string; sah: string | null; accurate: { no: string; nama: string; berhenti: boolean; hilang: boolean }[]; lpb: number; lpbAkhir: string | null; kantor: number; kantorAkhir: string | null }>(sql`SELECT p.id, p.kode, p.nama, p.kelompok, p.bentuk, p.status, p.status_ket AS "statusKet", p.sah_nama AS sah,
                coalesce((SELECT jsonb_agg(jsonb_build_object('no', x.no, 'nama', x.nama, 'berhenti', x.berhenti, 'hilang', x.hilang) ORDER BY x.no) FROM pemasok_accurate x WHERE x.pemasok_id = p.id), '[]'::jsonb) AS accurate, coalesce(l.n, 0)::int AS lpb, ${iso(sql`l.akhir`)} AS "lpbAkhir", coalesce(b.n, 0)::int AS kantor, ${iso(sql`b.akhir`)} AS "kantorAkhir"
            FROM pemasok p LEFT JOIN (SELECT x.pemasok_id, count(DISTINCT g.lpb_id) AS n, max(g.tanggal) AS akhir FROM pemasok_accurate x JOIN gudang_lpb g ON g.pemasok = x.nama GROUP BY 1) l ON l.pemasok_id = p.id
                LEFT JOIN (SELECT coalesce(q.gabung_ke, q.id) AS id, count(*) AS n, max(b.datang_pada) AS akhir FROM umum_beli b JOIN pemasok q ON q.id::text = b.tawaran -> b.pilih::int ->> 'pemasokId' WHERE b.status = 'datang' GROUP BY 1) b ON b.id = p.id
            WHERE p.gabung_ke IS NULL ORDER BY p.status IN ('tahan', 'mati'), upper(p.nama) LIMIT 3000`),
        daftarUsul(sql`u.status = 'menunggu'`), muatCiri(), baris<{ a: string; b: string }>(sql`SELECT pemasok_id AS a, isi -> 'gabung' ->> 'keId' AS b FROM pemasok_usul WHERE jenis = 'gabung'`), baris<{ pada: string | null }>(sql`SELECT ${jam(sql`max(dibaca_pada)`)} AS pada FROM pemasok_accurate`), satuPemasok(hariIni),
    ]);
    const sudah = new Set(putus.flatMap((x) => [`${x.a}|${x.b}`, `${x.b}|${x.a}`])), nama = new Map(ciri.map((c) => [c.id, `${c.kode} ${c.nama}`]));
    return { rows, usul: usul.map((u) => samarkan(u, penuh)), dugaan: dugaanSama(ciri).filter((d) => !sudah.has(`${d.a}|${d.b}`)).map((d) => ({ ...d, namaA: nama.get(d.a)!, namaB: nama.get(d.b)! })), tunggal, dibaca: baca?.pada ?? null };
}
export const jumlahPemasok = async (a: AktorPemasok) => { const [r] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM pemasok_usul u WHERE u.status = 'menunggu' AND NOT ${a.id} = ANY(${PIHAK})`); return { jumlah: a.hak.sahkan ? r.n : 0 }; };
export type PilihPemasok = { id: string; kode: string; nama: string; kelompok: KelompokPemasok; status: StatusPemasok };
export const pilihanPemasok = () => baris<PilihPemasok>(sql`SELECT id, kode, nama, kelompok, status FROM pemasok WHERE gabung_ke IS NULL AND status <> 'mati' ORDER BY upper(nama)`);

/** Tanpa izin harga, harga beli barang dagangan tidak ikut dikirim. */
export async function rinciPemasok(id: string, a: AktorPemasok, harga: boolean, hariIni: string) {
    const [p] = await baris<{ id: string; kode: string; nama: string; kelompok: KelompokPemasok; bentuk: Bentuk; npwp: string; alamat: string; kontak: string; telepon: string; email: string; ket: string; status: StatusPemasok; statusKet: string; syarat: string[]; sah: string | null; sahPada: string | null; gabungKe: string | null; gabungNama: string | null; asal: string[]; versi: string }>(sql`SELECT p.id, p.kode, p.nama, p.kelompok, p.bentuk, p.npwp, p.alamat, p.kontak, p.telepon, p.email, p.ket, p.status, p.status_ket AS "statusKet", p.syarat, p.sah_nama AS sah, ${jam(sql`p.sah_pada`)} AS "sahPada", p.gabung_ke AS "gabungKe", g.kode || ' ' || g.nama AS "gabungNama", ARRAY(SELECT q.kode || ' ' || q.nama FROM pemasok q WHERE q.gabung_ke = p.id ORDER BY q.kode) AS asal, ${jam(sql`p.diubah_pada`)} AS versi FROM pemasok p LEFT JOIN pemasok g ON g.id = p.gabung_ke WHERE p.id = ${id}::uuid`);
    if (!p) return null;
    const penuh = a.hak.kelola || a.hak.sahkan, sejak = geser(hariIni, -HARI_RIWAYAT), milik = sql`(SELECT ${id}::text UNION SELECT q.id::text FROM pemasok q WHERE q.gabung_ke = ${id}::uuid)`;
    const [accurate, rekening, usul, lpb, beli, aset, jejak] = await Promise.all([
        baris<{ no: string; nama: string; kategori: string; cabang: string; npwp: string; alamat: string; telepon: string; hariBayar: number | null; berhenti: boolean; hilang: boolean; bank: BankAccurate[] }>(sql`SELECT no, nama, kategori, cabang, npwp, alamat, telepon, hari_bayar AS "hariBayar", berhenti, hilang, bank FROM pemasok_accurate WHERE pemasok_id = ${id}::uuid ORDER BY no`),
        baris<{ id: string; bank: string; nomor: string; atasNama: string; mulai: string; selesai: string | null; pengusul: string; pemeriksa: string | null }>(sql`SELECT r.id, r.bank, r.nomor, r.atas_nama AS "atasNama", ${iso(sql`r.mulai`)} AS mulai, ${iso(sql`r.selesai`)} AS selesai, u.oleh_nama AS pengusul, u.putus_nama AS pemeriksa FROM pemasok_rekening r JOIN pemasok_usul u ON u.id = r.usul_id WHERE r.pemasok_id = ${id}::uuid ORDER BY r.selesai IS NOT NULL, r.mulai DESC`),
        daftarUsul(sql`u.pemasok_id::text IN ${milik}`),
        harga ? baris<{ no: string; barang: string; tanggal: string; nomor: string; harga: number }>(sql`SELECT g.item_no AS no, max(g.nama) AS barang, ${iso(sql`g.tanggal`)} AS tanggal, g.nomor, (sum(g.jumlah * g.harga) / sum(g.jumlah))::float8 AS harga FROM gudang_lpb g JOIN pemasok_accurate x ON x.nama = g.pemasok AND x.pemasok_id = ${id}::uuid WHERE g.tanggal >= ${sejak}::date AND g.harga > 0 AND g.jumlah > 0 GROUP BY g.item_no, g.tanggal, g.nomor`) : [],
        baris<{ id: string; nomor: string; status: string; nilai: number; disetujui: number; tawaran: Tawaran[]; pilih: number; ulang: string; pada: string; datang: string | null; perlu: string | null; barang: string }>(sql`SELECT b.id, b.nomor, b.status, coalesce(b.datang_nilai, b.nilai)::float8 AS nilai, b.nilai::float8 AS disetujui, b.tawaran, b.pilih, b.ulang, ${jam(sql`b.pada`)} AS pada, ${iso(sql`b.datang_pada`)} AS datang, (SELECT ${iso(sql`max(m.sebelum)`)} FROM umum_minta m WHERE m.beli_id = b.id) AS perlu, coalesce((SELECT string_agg(m.nama, ', ' ORDER BY m.nomor) FROM umum_minta m WHERE m.beli_id = b.id), '') AS barang FROM umum_beli b WHERE b.tawaran -> b.pilih::int ->> 'pemasokId' IN ${milik} ORDER BY b.pada DESC LIMIT 100`),
        baris<{ kode: string; nama: string; rusak: number }>(sql`SELECT s.kode, s.nama, (SELECT count(*)::int FROM umum_rusak r WHERE r.aset_id = s.id AND r.status <> 'batal') AS rusak FROM umum_aset s WHERE upper(s.pemasok) IN (SELECT upper(q.nama) FROM pemasok q WHERE q.id::text IN ${milik}) AND s.kondisi <> 'dilepas' ORDER BY rusak DESC, s.kode LIMIT 100`),
        // Riwayat pemasok yang digabung ke sini ikut tampil, dengan kode asalnya (Q480).
        baris<{ id: string; ket: string; oleh: string; pada: string }>(sql`SELECT j.id, CASE WHEN q.id = ${id}::uuid THEN '' ELSE q.kode || ': ' END || j.ket AS ket, j.oleh_nama AS oleh, ${jam(sql`j.pada`)} AS pada FROM umum_jejak j JOIN pemasok q ON q.id = j.ref_id WHERE q.id = ${id}::uuid OR q.gabung_ke = ${id}::uuid ORDER BY j.urut DESC LIMIT 100`),
    ]);
    const perBarang = new Map<string, { barang: string; titik: TitikHarga[] }>();
    for (const l of lpb) { const x = perBarang.get(l.no) ?? { barang: l.barang, titik: [] }; x.titik.push({ tanggal: l.tanggal, harga: l.harga, nomor: l.nomor }); perBarang.set(l.no, x); }
    const daftarHarga = [...perBarang].flatMap(([no, x]) => { const n = nilaiHarga(x.titik); return n ? [{ no, nama: x.barang, ...n, kali: x.titik.length, terakhir: x.titik.sort((s, t) => t.tanggal.localeCompare(s.tanggal)).slice(0, 6) }] : []; }).sort((s, t) => (t.naik ?? -Infinity) - (s.naik ?? -Infinity) || s.nama.localeCompare(t.nama)).slice(0, 300);
    const kirim = accurate.length ? await kirimPesanan(hariIni, new Set(accurate.map((x) => x.nama))) : { waktu: [], jumlah: [] }, datang = beli.filter((b) => b.status === "datang"), tepat = datang.filter((b) => b.perlu);
    const semua: Ukuran[] = [
        { kunci: "waktu", label: "Datang tepat waktu", baik: kirim.waktu.filter((x) => x.baik).length + tepat.filter((b) => b.datang! <= b.perlu!).length, semua: kirim.waktu.length + tepat.length, ket: "Pesanan principal yang ada tanggal janjinya, dan pembelian kantor dibanding tanggal dibutuhkannya." },
        { kunci: "jumlah", label: "Jumlahnya terpenuhi", baik: kirim.jumlah.filter((x) => x.baik).length, semua: kirim.jumlah.length, ket: "Pesanan principal yang sudah selesai atau ditutup." },
        { kunci: "harga", label: "Harga sesuai yang disetujui", baik: datang.filter((b) => b.ulang === "").length, semua: datang.length, ket: "Pembelian kantor yang datang tanpa kembali ke penyetuju karena lebih mahal." },
        { kunci: "rusak", label: "Barang tanpa kerusakan", baik: aset.filter((x) => !x.rusak).length, semua: aset.length, ket: "Aset dari pemasok ini yang belum pernah dilaporkan rusak." },
    ];
    return {
        p: { ...p, daftarSyarat: syaratPemasok(p.kelompok, p.bentuk) }, accurate: accurate.map((x) => ({ ...x, bank: x.bank.map((b) => ({ ...b, nomor: penuh ? b.nomor : samarRekening(b.nomor) })) })),
        rekening: rekening.map((r) => ({ ...r, nomor: penuh ? r.nomor : samarRekening(r.nomor), /** null = Accurate tidak mencatat rekening pemasok ini. */ diAccurate: accurate.some((x) => x.bank.length) ? accurate.some((x) => x.bank.some((b) => b.nomor === r.nomor)) : null })),
        usul: usul.map((u) => samarkan(u, penuh)), harga: harga ? daftarHarga : null, beli: beli.map(({ tawaran, pilih, ...b }) => ({ ...b, tawaran: tawaran.length, ket: tawaran[pilih]?.ket ?? "" })), ukuran: semua.filter((u) => u.semua > 0), telusur: { kirim, aset: aset.filter((x) => x.rusak > 0) }, jejak,
    };
}
/** Barang kantor yang setahun terakhir dibeli paling sedikit dua kali, selalu dari pemasok yang sama (Q489). */
const satuPemasok = (hariIni: string) => baris<{ barang: string; pemasok: string; kali: number }>(sql`SELECT upper(m.nama) AS barang, min(b.tawaran -> b.pilih::int ->> 'pemasok') AS pemasok, count(DISTINCT b.id)::int AS kali FROM umum_beli b JOIN umum_minta m ON m.beli_id = b.id WHERE b.status = 'datang' AND b.datang_pada >= ${geser(hariIni, -HARI_RIWAYAT)}::date
    GROUP BY upper(m.nama) HAVING count(DISTINCT b.id) >= 2 AND count(DISTINCT upper(b.tawaran -> b.pilih::int ->> 'pemasok')) = 1 ORDER BY kali DESC, barang LIMIT 50`);
