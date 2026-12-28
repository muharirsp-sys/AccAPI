/*
 * Tujuan: Persediaan yang perlu dilihat (owner Q158, Q159, Q192), saran barang yang dihitung (Q171, Q173), daftar kerja per gudang (Q148, Q149), dan riwayat satu barang (Q195).
 * Caller: app/api/gudang, ./jadwal (siapkanLaku). Uji: ./gudang-pg.test.ts. Dependensi: ./aturan, ./cermin, ./db. Main Functions: siapkanLaku, persediaan, saranHitung, tugasGudang, jumlahTugas, riwayatBarang.
 * Side Effects: tidak ada; hanya SELECT. Angka penjualan 90 hari disimpan di memori proses dan disiapkan jadwal, jadi layar tidak menunggunya (owner 24 Des 2026).
 */
import { sql } from "drizzle-orm";
import { GUDANG_STOK, rasioSatuan } from "@/lib/order-cabang";
import { HARI, URUT_PERSEDIAAN, aturanBarang, bulat, keadaanTanggal, nilaiPersediaan, prioritasHitung, type Aturan, type Lot, type Persediaan } from "./aturan";
import { koreksiSql, stokSql } from "./cermin";
import { baris, daftarAturan, daftarBarcode, isiGudang, muatBarang, teksJumlah, tolak, type Aktor, type BarisIsi, type Tolak } from "./db";

/** 90 hari terakhir; `laku30` dan `dpp30` = 30 hari terakhir, `kuadrat` = jumlah kuadrat penjualan harian (lib/pembelian memakainya untuk perkiraan dan stok pengaman). */
export type Laku = { laku: number; hari: number; akhir: string; dpp: number; laku30: number; dpp30: number; kuadrat: number };
let siap: { pada: number; isi: Promise<Map<string, Laku>> } | null = null;
const SEGAR_MS = 15 * 60_000;
const bacaLaku = async () => new Map((await baris<Laku & { no: string }>(sql`SELECT item_no AS no, sum(q)::float8 AS laku, count(*) FILTER (WHERE jual)::int AS hari, max(tanggal) FILTER (WHERE jual)::text AS akhir, sum(d)::float8 AS dpp, coalesce(sum(q) FILTER (WHERE tanggal > hariini - 30), 0)::float8 AS laku30,
        coalesce(sum(d) FILTER (WHERE tanggal > hariini - 30), 0)::float8 AS dpp30, sum(q * q)::float8 AS kuadrat
    FROM (SELECT item_no, tanggal, (now() AT TIME ZONE 'Asia/Makassar')::date AS hariini, sum(qty) AS q, sum(dpp) AS d, bool_or(qty > 0) AS jual FROM omzet_barang_hari WHERE tanggal > (now() AT TIME ZONE 'Asia/Makassar')::date - ${HARI.laku}::int GROUP BY 1, 2) x GROUP BY 1`)).map((r) => [r.no, r]));
/** Penjualan 90 hari tiap barang. Yang lama tetap dipakai sambil yang baru dihitung. */
export function siapkanLaku(paksa = false): Promise<Map<string, Laku>> {
    if (!paksa && siap && Date.now() - siap.pada < SEGAR_MS) return siap.isi;
    const lama = siap, isi = bacaLaku(), ini = { pada: Date.now(), isi: lama && !paksa ? lama.isi : isi };
    siap = ini;
    isi.then(() => { if (siap === ini) siap = { pada: Date.now(), isi }; }, () => { if (siap === ini) siap = lama; });
    return ini.isi;
}

type Bahan = { no: string; nama: string; divisi: string; kategori: string; rasio: Record<string, number>; stok: number; koreksi: number; baru: boolean; lot: Lot[]; terakhir: string | null; selisih: boolean; dihitung: boolean };
/** Semua barang yang berstok, minus, atau punya catatan di gudang ini. */
async function bahan(gudang: string): Promise<Bahan[]> {
    const no = sql.raw("brg.no"); // bukan "i": stokSql memakai nama itu di dalamnya
    const rows = await baris<Omit<Bahan, "rasio" | "lot"> & { lot: Lot[] | null } & Parameters<typeof rasioSatuan>[0]>(sql`WITH s AS (SELECT DISTINCT ON (brg.no) brg.no, brg.name AS nama, brg.branch_id, ${stokSql(gudang, no)} AS stok, brg.unit1_name AS "unit1Name", brg.unit2_name AS "unit2Name", brg.unit3_name AS "unit3Name", brg.unit4_name AS "unit4Name", brg.unit5_name AS "unit5Name", brg.ratio2, brg.ratio3, brg.ratio4, brg.ratio5
            FROM item brg WHERE brg.branch_id IS NOT NULL ORDER BY brg.no, brg.suspended),
        l AS (SELECT item_no, jsonb_agg(jsonb_build_object('id', id, 'sisa', sisa, 'kedaluwarsa', kedaluwarsa, 'masuk', masuk)) AS lot FROM gudang_isi WHERE gudang = ${gudang} AND NOT tutup AND sisa > 0 GROUP BY 1),
        h AS (SELECT DISTINCT ON (b.item_no) b.item_no, (SELECT max(c.pada) FROM gudang_hitung_catat c WHERE c.hitung_id = b.hitung_id AND c.item_no = b.item_no) AS pada, coalesce(b.selisih, 0) <> 0 AS selisih FROM gudang_hitung_barang b JOIN gudang_hitung x ON x.id = b.hitung_id
            WHERE x.gudang = ${gudang} AND b.status IN ('cocok', 'beda', 'dijelaskan', 'disetujui', 'tercatat') ORDER BY b.item_no, 2 DESC NULLS LAST)
        SELECT s.*, upper(btrim(coalesce(b.name, ''))) AS divisi, upper(btrim(coalesce(k.kategori, ''))) AS kategori, l.lot, ${koreksiSql(gudang, sql.raw("s.no"))} AS koreksi, (h.pada AT TIME ZONE 'Asia/Makassar')::date::text AS terakhir, coalesce(h.selisih, false) AS selisih,
            EXISTS (SELECT 1 FROM gudang_lpb p WHERE p.item_no = s.no AND p.gudang = ${gudang} AND p.tanggal > (now() AT TIME ZONE 'Asia/Makassar')::date - ${HARI.baru}::int) AS baru,
            EXISTS (SELECT 1 FROM gudang_hitung_barang y JOIN gudang_hitung x ON x.id = y.hitung_id WHERE x.gudang = ${gudang} AND x.status = 'berjalan' AND y.item_no = s.no) AS dihitung
        FROM s LEFT JOIN branch b ON b.id = s.branch_id LEFT JOIN barang_katalog k ON k.item_no = s.no LEFT JOIN l ON l.item_no = s.no LEFT JOIN h ON h.item_no = s.no WHERE s.stok <> 0 OR l.lot IS NOT NULL`);
    return rows.map((r) => ({ ...r, stok: r.stok ?? 0, lot: r.lot ?? [], rasio: rasioSatuan(r) }));
}
const nilaiBarang = (b: Bahan, laku: ReadonlyMap<string, Laku>, aturan: readonly Aturan[], gudang: string, hariIni: string) => {
    const l = laku.get(b.no), utama = gudang === GUDANG_STOK;
    // Penjualan hanya keluar dari gudang utama; di gudang lain barang tidak dinilai dari lakunya.
    return nilaiPersediaan({ stok: bulat(b.stok), laku: utama ? l?.laku ?? 0 : 0, baru: !utama || b.baru, lot: b.lot }, aturanBarang(aturan, b.divisi, b.kategori), hariIni);
};
export type BarisPersediaan = { itemNo: string; nama: string; divisi: string; masalah: Persediaan[]; stok: string; cukupHari: number | null; akhir: string | null; tanggal: string | null; jumlahTanggal: string; takHabis: string };
export type HasilPersediaan = { rows: BarisPersediaan[]; jumlah: Record<Persediaan, number>; /** Barang berstok yang wajib bertanggal tetapi belum tercatat seluruhnya (Q157). */ belumTanggal: { itemNo: string; nama: string; divisi: string; kurang: string }[] };
export async function persediaan(gudang: string, hariIni: string): Promise<HasilPersediaan> {
    const [semua, laku, aturan] = await Promise.all([bahan(gudang), siapkanLaku(), daftarAturan()]), rows: BarisPersediaan[] = [], belumTanggal: HasilPersediaan["belumTanggal"] = [];
    for (const b of semua) {
        const n = nilaiBarang(b, laku, aturan, gudang, hariIni), t = (x: number) => teksJumlah(x, b)!;
        if (n.masalah.length) rows.push({ itemNo: b.no, nama: b.nama, divisi: b.divisi, masalah: n.masalah, stok: t(b.stok), cukupHari: n.cukupHari, akhir: laku.get(b.no)?.akhir ?? null, tanggal: n.tanggal, jumlahTanggal: n.jumlahTanggal ? t(n.jumlahTanggal) : "", takHabis: n.takHabis ? t(n.takHabis) : "" });
        const kurang = bulat(b.stok + b.koreksi - b.lot.filter((l) => l.kedaluwarsa).reduce((x, l) => x + l.sisa, 0));
        if (aturanBarang(aturan, b.divisi, b.kategori).wajibTanggal && kurang > 0) belumTanggal.push({ itemNo: b.no, nama: b.nama, divisi: b.divisi, kurang: t(kurang) });
    }
    const urut = (r: BarisPersediaan) => Math.min(...r.masalah.map((m) => URUT_PERSEDIAAN.indexOf(m)));
    return { belumTanggal: belumTanggal.sort((x, y) => x.nama.localeCompare(y.nama)), jumlah: Object.fromEntries(URUT_PERSEDIAAN.map((k) => [k, rows.filter((r) => r.masalah.includes(k)).length])) as Record<Persediaan, number>,
        rows: rows.sort((x, y) => urut(x) - urut(y) || (x.tanggal ?? "9").localeCompare(y.tanggal ?? "9") || (y.cukupHari ?? 0) - (x.cukupHari ?? 0) || x.nama.localeCompare(y.nama)) };
}

export type SaranHitung = { itemNo: string; nama: string; divisi: string; alasan: string[] };
/** Yang paling perlu dihitung lebih dulu; barang yang sedang dihitung tidak diusulkan lagi. Kepala Gudang yang memilih dan menjadwalkan. */
export async function saranHitung(gudang: string, divisi: string, hariIni: string): Promise<{ rows: SaranHitung[]; divisi: string[] }> {
    const [semua, laku, aturan] = await Promise.all([bahan(gudang), siapkanLaku(), daftarAturan()]);
    const rows = semua.filter((b) => !b.dihitung && (!divisi || b.divisi === divisi)).map((b) => {
        const l = gudang === GUDANG_STOK ? laku.get(b.no) : undefined, harga = l && l.laku > 0 ? l.dpp / l.laku : 0, dekat = b.lot.some((x) => ["lewat", "dekat"].includes(keadaanTanggal(x.kedaluwarsa, hariIni, aturanBarang(aturan, b.divisi, b.kategori).ingatHari) ?? ""));
        return { itemNo: b.no, nama: b.nama, divisi: b.divisi, nilai: b.stok * harga, ...prioritasHitung({ stok: b.stok, nilai: b.stok * harga, hariLaku: l?.hari ?? 0, terakhirHitung: b.terakhir, selisihTerakhir: b.selisih, dekat }, hariIni) };
    }).sort((x, y) => y.skor - x.skor || y.nilai - x.nilai || x.nama.localeCompare(y.nama)).slice(0, 200);
    return { divisi: [...new Set(semua.map((b) => b.divisi).filter(Boolean))].sort(), rows: rows.map(({ itemNo, nama, divisi, alasan }) => ({ itemNo, nama, divisi, alasan })) };
}

// ---------------------------------------------------------------- daftar kerja
export type BagianGudang = "datang" | "rak" | "tanggal" | "masalah" | "hitung" | "pindah" | "barcode";
export type Tugas = { kunci: string; judul: string; jumlah: number; ket: string; bagian: BagianGudang; mendesak: boolean };
type Hitungan = Record<"datangBeda" | "datangTunggu" | "lpbSendiri" | "periksa" | "keluarkan" | "lewat" | "hitung" | "selisih" | "setuju" | "sesuaikan" | "jalan" | "pindahBeda", number>;
const hitungKerja = async (gudang: string | null) => {
    const di = (kolom: string) => (gudang ? sql`${sql.raw(kolom)} = ${gudang}` : sql`true`), hariIni = sql`(now() AT TIME ZONE 'Asia/Makassar')::date`;
    const status = (s: string) => sql`(SELECT count(*) FROM gudang_hitung_barang b JOIN gudang_hitung h ON h.id = b.hitung_id WHERE h.status = 'berjalan' AND ${di("h.gudang")} AND b.status IN (${sql.raw(s)}))::int`;
    return (await baris<Hitungan>(sql`SELECT (SELECT count(*) FROM gudang_datang d WHERE ${di("d.gudang")} AND d.status = 'beda')::int AS "datangBeda", (SELECT count(*) FROM gudang_datang d WHERE ${di("d.gudang")} AND d.status = 'tunggu' AND d.tanggal < ${hariIni} - 2)::int AS "datangTunggu",
        (SELECT count(DISTINCT l.lpb_id) FROM gudang_lpb l WHERE ${di("l.gudang")} AND l.tanggal < ${hariIni} AND l.tanggal >= (SELECT min(d.tanggal) FROM gudang_datang d WHERE d.gudang = l.gudang) AND NOT EXISTS (SELECT 1 FROM gudang_datang d WHERE d.lpb_id = l.lpb_id))::int AS "lpbSendiri",
        (SELECT count(*) FROM gudang_masalah m WHERE ${di("m.gudang")} AND m.status = 'menunggu')::int AS periksa, (SELECT count(*) FROM gudang_masalah m WHERE ${di("m.gudang")} AND m.status = 'tidak_layak')::int AS keluarkan,
        (SELECT count(DISTINCT g.item_no) FROM gudang_isi g WHERE ${di("g.gudang")} AND NOT g.tutup AND g.sisa > 0 AND g.kedaluwarsa < ${hariIni})::int AS lewat, ${status("'belum', 'ulang'")} AS hitung, ${status("'beda'")} AS selisih, ${status("'dijelaskan'")} AS setuju, ${status("'disetujui'")} AS sesuaikan,
        (SELECT count(*) FROM gudang_pindah p WHERE ${gudang ? sql`${gudang} IN (p.asal, p.tujuan)` : sql`true`} AND p.status <> 'FULL_RECEIVED' AND p.tanggal < ${hariIni} - ${HARI.dijalan - 1}::int)::int AS jalan,
        (SELECT count(*) FROM gudang_pindah p WHERE ${gudang ? sql`${gudang} IN (p.asal, p.tujuan)` : sql`true`} AND p.status <> 'FULL_RECEIVED' AND (SELECT NOT t.cocok FROM gudang_pindah_terima t WHERE t.pindah_id = p.id ORDER BY t.pada DESC LIMIT 1))::int AS "pindahBeda"`))[0];
};
/** Yang menjadi bagian akun ini menurut izinnya; satu orang boleh punya beberapa peran. */
const susunTugas = (h: Hitungan, barcode: number, a: Aktor): Tugas[] => {
    const t = (boleh: boolean, kunci: string, judul: string, jumlah: number, ket: string, bagian: BagianGudang, mendesak = false) => (boleh && jumlah > 0 ? [{ kunci, judul, jumlah, ket, bagian, mendesak }] : []);
    return [
        ...t(a.angka && (a.atur || a.catat), "lewat", "Barang lewat tanggal kedaluwarsa", h.lewat, "Tandai sebagai barang bermasalah supaya tidak terjual.", "tanggal", true),
        ...t(a.atur, "periksa", "Barang bermasalah menunggu diperiksa", h.periksa, "Tentukan layak dijual atau tidak. Selama menunggu, barangnya tidak bisa dipesan.", "masalah", true),
        ...t(a.atur, "datang_beda", "Barang datang berbeda dengan LPB", h.datangBeda, "Cari sebabnya, lalu tulis penyelesaiannya.", "datang", true),
        ...t(a.atur || a.catat, "pindah_beda", "Pindah gudang yang jumlahnya berbeda", h.pindahBeda, "Cocokkan dengan gudang pengirim.", "pindah", true),
        ...t(a.setuju, "setuju", "Selisih stok menunggu persetujuan", h.setuju, "Periksa sebabnya sebelum menyetujui.", "hitung", true),
        ...t(a.atur, "selisih", "Selisih stok belum ada sebabnya", h.selisih, "Dua orang menghitung angka yang sama. Tulis sebabnya.", "hitung"),
        ...t(a.catat, "hitung", "Barang perlu dihitung", h.hitung, "Hitung barangnya, lalu isi jumlahnya per rak.", "hitung"),
        ...t(a.atur || a.setuju, "sesuaikan", "Selisih disetujui, belum dicatat di Accurate", h.sesuaikan, "Buat Penyesuaian Persediaan di Accurate. Nomornya dipasangkan otomatis.", "hitung"),
        ...t(a.atur || a.catat, "keluarkan", "Barang tidak layak belum dikeluarkan", h.keluarkan, "Buat dokumennya di Accurate.", "masalah"),
        ...t(a.atur || a.catat, "jalan", "Pindah gudang belum diterima", h.jalan, "Lebih dari sehari sejak dikirim. Stoknya sudah keluar dari gudang asal.", "pindah"),
        ...t(a.atur, "datang_tunggu", "Barang datang belum punya LPB", h.datangTunggu, "Lebih dari dua hari. Tanyakan LPB-nya ke Pembelian.", "datang"),
        ...t(a.atur || a.catat, "lpb_sendiri", "LPB yang barangnya belum dicatat petugas", h.lpbSendiri, "Barangnya sudah masuk stok, tetapi hitungan fisiknya belum ada.", "datang"),
        ...t(a.atur, "barcode", "Barcode menunggu disahkan", barcode, "Berlaku untuk semua gudang.", "barcode"),
    ];
};
export const tugasGudang = async (gudang: string, a: Aktor): Promise<Tugas[]> => susunTugas(await hitungKerja(gudang), a.atur ? (await daftarBarcode()).length : 0, a);
/** Seluruh pekerjaan gudang tanpa melihat siapa yang membuka, untuk halaman Setiap bagian di Manajemen. */
export const tugasSemua = async (): Promise<Tugas[]> => susunTugas(await hitungKerja(null), (await daftarBarcode()).length, { id: "", nama: "", angka: true, catat: true, atur: true, setuju: true });
/** Angka untuk Beranda: banyaknya pekerjaan akun ini di semua gudang. */
export const jumlahTugas = async (a: Aktor): Promise<number> => susunTugas(await hitungKerja(null), a.atur ? (await daftarBarcode()).length : 0, a).reduce((n, t) => n + t.jumlah, 0);

// ---------------------------------------------------------------- riwayat satu barang
export type Kejadian = { pada: string; jenis: string; teks: string; oleh: string };
export type RiwayatBarang = { no: string; nama: string; divisi: string; stok: { gudang: string; jumlah: string }[] | null; isi: BarisIsi[]; bulan: { bulan: string; jumlah: string }[]; barcode: { barcode: string; satuan: string | null }[]; kejadian: Kejadian[] };
export async function riwayatBarang(no: string, gudang: string, a: Aktor): Promise<Tolak | RiwayatBarang> {
    const b = (await muatBarang([no])).get(no), t = (n: number) => teksJumlah(n, b)!;
    if (!b) return tolak(404, "Barang tidak ditemukan.");
    const tgl = (k: string) => sql.raw(`to_char(${k} AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD')`);
    const [stok, isi, bulan, barcode, k] = await Promise.all([
        a.angka ? baris<{ gudang: string; n: number }>(sql`SELECT ${GUDANG_STOK}::text AS gudang, coalesce(${stokSql(GUDANG_STOK, sql`${no}`)}, 0)::float8 AS n UNION ALL SELECT gudang, jumlah::float8 FROM gudang_stok WHERE item_no = ${no} AND jumlah <> 0 ORDER BY 1`) : null,
        isiGudang(gudang, { itemNo: no }, a),
        a.angka ? baris<{ bulan: string; n: number }>(sql`SELECT to_char(tanggal, 'YYYY-MM') AS bulan, sum(qty)::float8 AS n FROM omzet_barang_hari WHERE item_no = ${no} AND tanggal >= date_trunc('month', (now() AT TIME ZONE 'Asia/Makassar')::date - interval '5 months') GROUP BY 1 ORDER BY 1 DESC`) : [],
        baris<{ barcode: string; satuan: string | null }>(sql`SELECT barcode, max(satuan) AS satuan FROM (SELECT barcode, satuan FROM gudang_barcode WHERE item_no = ${no} AND status = 'sah' UNION ALL SELECT upc_no, NULL FROM item WHERE no = ${no} AND upc_no <> '' UNION ALL SELECT barcode, NULL FROM barang_kemasan WHERE item_no = ${no} AND status = 'sah' AND barcode <> '') x GROUP BY 1 ORDER BY 1`),
        baris<{ pada: string; jenis: string; n: number; ket: string; oleh: string }>(sql`SELECT * FROM (
            SELECT tanggal::text AS pada, 'LPB' AS jenis, sum(jumlah)::float8 AS n, nomor || ' dari ' || pemasok || ' ke ' || gudang AS ket, '' AS oleh FROM gudang_lpb WHERE item_no = ${no} GROUP BY tanggal, nomor, pemasok, gudang
            UNION ALL SELECT d.tanggal::text, 'Barang datang', sum(x.baik + x.masalah)::float8, 'di ' || d.gudang || coalesce(', ' || d.lpb_no, ''), d.oleh_nama FROM gudang_datang_barang x JOIN gudang_datang d ON d.id = x.datang_id WHERE x.item_no = ${no} GROUP BY d.id
            UNION ALL SELECT p.tanggal::text, 'Pindah gudang', sum((e ->> 'jumlah')::numeric)::float8, p.nomor || ', ' || p.asal || ' ke ' || p.tujuan || CASE WHEN p.status = 'FULL_RECEIVED' THEN '' ELSE ' (belum diterima)' END, '' FROM gudang_pindah p CROSS JOIN LATERAL jsonb_array_elements(p.barang) e WHERE p.barang @> ${JSON.stringify([{ itemNo: no }])}::jsonb AND e ->> 'itemNo' = ${no} GROUP BY p.id
            UNION ALL SELECT ${tgl("lapor_pada")}, 'Barang bermasalah', jumlah::float8, gudang || ', ' || status || coalesce(', ' || dokumen, ''), lapor_nama FROM gudang_masalah WHERE item_no = ${no}
            UNION ALL SELECT ${tgl("c.pada")}, 'Hitung stok', c.jumlah::float8, h.nama || ' di ' || h.gudang, c.oleh_nama FROM gudang_hitung_catat c JOIN gudang_hitung h ON h.id = c.hitung_id WHERE c.item_no = ${no}
            UNION ALL SELECT to_char(to_date(r.trans_date, 'DD/MM/YYYY'), 'YYYY-MM-DD'), 'Retur toko', sum((e ->> 'qty')::numeric)::float8, r.number, '' FROM retur_barang rb JOIN sales_return r ON r.id = rb.retur_id CROSS JOIN LATERAL jsonb_array_elements(rb.barang) e WHERE rb.barang @> ${JSON.stringify([{ no }])}::jsonb AND e ->> 'no' = ${no} GROUP BY r.id, r.trans_date, r.number
        ) x WHERE pada IS NOT NULL ORDER BY pada DESC, jenis LIMIT 100`),
    ]);
    const STATUS: Record<string, string> = { menunggu: "menunggu diperiksa", layak: "layak dijual", tidak_layak: "tidak layak", selesai: "sudah dikeluarkan" };
    // Hitungan orang lain tidak diperlihatkan ke petugas yang hanya mencatat: ia bisa jadi penghitung berikutnya.
    const kejadian = k.map((x) => ({ pada: x.pada, jenis: x.jenis, oleh: x.oleh, teks: x.jenis === "Hitung stok" && !a.angka ? x.ket : `${t(x.n)}, ${x.jenis === "Barang bermasalah" ? x.ket.replace(/(?<=, )(menunggu|layak|tidak_layak|selesai)/, (s) => STATUS[s]) : x.ket}` }));
    return { no, nama: b.nama, divisi: b.divisi, stok: stok?.map((s) => ({ gudang: s.gudang, jumlah: t(s.n) })) ?? null, isi, bulan: bulan.map((x) => ({ bulan: x.bulan, jumlah: t(x.n) })), barcode, kejadian };
}
