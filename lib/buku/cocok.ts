/*
 * Tujuan: Saldo akun Accurate dibanding rinciannya (owner Q554, Q567-Q577): piutang dengan sisa faktur tiap toko, utang dengan sisa faktur pembelian tiap pemasok, kas dan bank dengan saldo yang dikonfirmasi, persediaan dengan stok dikali harga beli terakhir (perkiraan).
 *   Yang disimpan hanya jumlah dan baris yang berbeda. Penjelasan orang disimpan terpisah dan tidak berlaku lagi bila selisihnya berubah atau targetnya lewat. Sekaligus gerak akun perantara yang belum kembali ke nol (Q566).
 * Caller: ./jadwal, ./syarat, ./lihat. Uji: ./buku-pg.test.ts. Dependensi: ./aturan, ./cermin, ./setelan, lib/kas/{aturan,db,ramal}. Main Functions: hitungCocok, muatCocok, sebabBeda, cocokKas, muatPerantara.
 * Side Effects: tulis cocok_buku. Tidak memanggil Accurate.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { jenisAkun } from "@/lib/kas/aturan";
import { muatSetelan as setelanKas } from "@/lib/kas/db";
import { tokoSql } from "@/lib/kas/ramal";
import { namaSaja } from "@/lib/nama";
import { PEMBULATAN, pasangkan, rapi, type Gerak } from "./aturan";
import type { SaldoPemasok } from "./cermin";
import type { Setelan } from "./setelan";

export const COCOK = {
    piutang: { nama: "Piutang toko", rinci: "Jumlah sisa faktur", satuan: "toko", akun: "110301" }, utang: { nama: "Utang pemasok", rinci: "Jumlah sisa faktur pembelian", satuan: "pemasok", akun: "210101" },
    persediaan: { nama: "Persediaan", rinci: "Stok dikali harga beli terakhir (perkiraan)", satuan: "perhitungan", akun: "" }, kas: { nama: "Kas dan bank", rinci: "Saldo yang dikonfirmasi", satuan: "rekening", akun: "" },
} as const;
export type JenisCocok = keyof typeof COCOK;
/** Persediaan memakai harga beli terakhir, bukan harga pokok Accurate, jadi berubah sedikit tiap hari; penjelasannya tetap berlaku selama berubah kurang dari ini. */
const GOYANG_PERSEDIAAN = 0.01;
const PERSEDIAAN = sql`jenis = 'INVENTORY' AND nama !~* '(^|[^a-z])atk([^a-z]|$)'`;

/** `pemasok` null = saldo pemasok belum terbaca, jadi utang tidak dihitung ulang. */
export async function hitungCocok(tanggal: string, pemasok: readonly SaldoPemasok[] | null, kini = new Date()): Promise<number> {
    const t = sql`${tanggal}::date`, pada = sql`${kini.toISOString()}::timestamptz`, akun = (no: string) => sql`(SELECT saldo FROM akun_saldo WHERE tanggal = ${t} AND akun = ${no})`;
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('cocok_buku'))`);
        const { rows: [ada] } = await tx.execute(sql`SELECT ${akun(COCOK.piutang.akun)} IS NOT NULL AS piutang, ${akun(COCOK.utang.akun)} IS NOT NULL AS utang, (SELECT count(*) FROM akun_saldo WHERE tanggal = ${t} AND ${PERSEDIAAN}) > 0 AND EXISTS (SELECT 1 FROM kas_modal WHERE persediaan > 0) AS persediaan`);
        const masuk = (q: ReturnType<typeof sql>) => tx.execute(sql`INSERT INTO cocok_buku (tanggal, jenis, kunci, nama, buku, rinci, dihitung_pada) ${q}`);
        let n = 0;
        const ulang = async (jenis: JenisCocok, isi: () => Promise<unknown>) => { await tx.execute(sql`DELETE FROM cocok_buku WHERE tanggal = ${t} AND jenis = ${jenis}`); await isi(); n++; };
        if (ada.piutang) await ulang("piutang", async () => {
            await masuk(sql`SELECT ${t}, 'piutang', '', ${COCOK.piutang.nama}, ${akun(COCOK.piutang.akun)}, coalesce(round(sum(outstanding)::numeric, 2), 0), ${pada} FROM sales_invoice`);
            await masuk(sql`SELECT ${t}, 'piutang', k, nama, buku, rinci, ${pada} FROM (SELECT coalesce(f.k, c.k) AS k, coalesce(c.nama, f.nama, '') AS nama, round(coalesce(c.b, 0)::numeric, 2) AS buku, round(coalesce(f.o, 0)::numeric, 2) AS rinci
                FROM (SELECT btrim(customer_no) AS k, max(customer_name) AS nama, sum(outstanding) AS o FROM sales_invoice WHERE outstanding <> 0 GROUP BY 1) f FULL JOIN (SELECT btrim("customerNo") AS k, max(name) AS nama, sum(balance) AS b FROM customer WHERE btrim(coalesce("customerNo", '')) <> '' GROUP BY 1) c ON c.k = f.k) x WHERE k <> '' AND abs(buku - rinci) >= ${PEMBULATAN}`);
        });
        if (ada.utang && pemasok) await ulang("utang", async () => {
            await masuk(sql`SELECT ${t}, 'utang', '', ${COCOK.utang.nama}, ${akun(COCOK.utang.akun)}, coalesce(sum(sisa), 0), ${pada} FROM kas_utang`);
            await masuk(sql`SELECT ${t}, 'utang', k, nama, buku, rinci, ${pada} FROM (SELECT coalesce(f.k, p.k) AS k, coalesce(p.nama, f.nama) AS nama, coalesce(p.b, 0) AS buku, coalesce(f.o, 0) AS rinci
                FROM (SELECT upper(btrim(pemasok)) AS k, max(pemasok) AS nama, sum(sisa) AS o FROM kas_utang GROUP BY 1) f FULL JOIN (SELECT upper(btrim(nama)) AS k, max(nama) AS nama, sum(saldo) AS b FROM jsonb_to_recordset(${JSON.stringify(pemasok)}::jsonb) AS x(nama text, saldo numeric) GROUP BY 1) p ON p.k = f.k) x WHERE k <> '' AND abs(buku - rinci) >= ${PEMBULATAN}`);
        });
        if (ada.persediaan) await ulang("persediaan", async () => { for (const k of ["", "semua"]) await masuk(sql`SELECT ${t}, 'persediaan', ${k}, ${COCOK.persediaan.nama}, (SELECT sum(saldo) FROM akun_saldo WHERE tanggal = ${t} AND ${PERSEDIAAN}), (SELECT sum(persediaan) FROM kas_modal WHERE bulan = (SELECT max(bulan) FROM kas_modal WHERE bulan <= ${tanggal.slice(0, 7)})), ${pada}`); });
        return n;
    });
}

export type Catatan = { selisih: number; sebab: string; pic: string; target: string; bukti: string; olehNama: string; pada: string };
export type BarisCocok = { jenis: JenisCocok; kunci: string; nama: string; buku: number; rinci: number; selisih: number; catatan: Catatan | null; /** Penjelasannya masih berlaku untuk selisih yang sekarang. */ dijelaskan: boolean };
const berlaku = (jenis: JenisCocok, r: { buku: number; rinci: number }, c: Catatan | null, hariIni: string) => c !== null && c.target >= hariIni && Math.abs(r.buku - r.rinci - c.selisih) < (jenis === "persediaan" ? Math.abs(r.buku) * GOYANG_PERSEDIAAN : PEMBULATAN);
const catatanSql = (jenis: ReturnType<typeof sql>, kunci: ReturnType<typeof sql>) => sql`LEFT JOIN LATERAL (SELECT jsonb_build_object('selisih', selisih::float8, 'sebab', sebab, 'pic', pic, 'target', target::text, 'bukti', bukti, 'olehNama', oleh_nama, 'pada', to_char(pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) AS c FROM cocok_catatan WHERE jenis = ${jenis} AND kunci = ${kunci} ORDER BY pada DESC LIMIT 1) n ON true`;
/** Tanggal hitungan yang dipakai untuk sebuah bulan: malam terakhir bulan itu, atau yang pertama sesudahnya bila malam itu belum pernah dihitung; bulan berjalan memakai yang terbaru. */
export async function tanggalCocok(akhir: string): Promise<string | null> {
    const [r] = await baris<{ t: string | null }>(sql`SELECT coalesce((SELECT min(tanggal) FROM cocok_buku WHERE tanggal >= ${akhir}::date), (SELECT max(tanggal) FROM cocok_buku))::text AS t`);
    return r.t;
}
export type Cocok = { tanggal: string | null; jumlah: BarisCocok[]; beda: BarisCocok[] };
export async function muatCocok(akhir: string, hariIni: string): Promise<Cocok> {
    const tanggal = await tanggalCocok(akhir);
    if (!tanggal) return { tanggal, jumlah: [], beda: [] };
    const rows = (await baris<Omit<BarisCocok, "selisih" | "dijelaskan">>(sql`SELECT b.jenis, b.kunci, b.nama, b.buku::float8 AS buku, b.rinci::float8 AS rinci, n.c AS catatan FROM cocok_buku b ${catatanSql(sql`b.jenis`, sql`b.kunci`)} WHERE b.tanggal = ${tanggal}::date ORDER BY abs(b.buku - b.rinci) DESC, b.kunci`))
        .map((r): BarisCocok => ({ ...r, nama: namaSaja(r.nama), selisih: rapi(r.buku - r.rinci), dijelaskan: berlaku(r.jenis, r, r.catatan, hariIni) }));
    return { tanggal, jumlah: rows.filter((r) => r.kunci === ""), beda: rows.filter((r) => r.kunci !== "" && Math.abs(r.selisih) >= PEMBULATAN) };
}
/** Yang membuat saldo akun wajar berbeda dari rinciannya: dokumen bertanggal sesudah hari hitungannya (sisa fakturnya sudah berubah, saldo akunnya belum), dan barang berstok yang harga belinya belum pernah terbaca. */
export type Sebab = { mendatang: { jenis: JenisCocok; n: number; nilai: number }[]; tanpaHarga: { barang: number; jual: number; sejak: string | null } };
export async function sebabBeda(tanggal: string, hariIni: string): Promise<Sebab> {
    const [mendatang, [harga]] = await Promise.all([
        baris<Sebab["mendatang"][number]>(sql`SELECT CASE jenis WHEN 'bayar' THEN 'utang' ELSE 'piutang' END AS jenis, count(*)::int AS n, sum(total)::float8 AS nilai FROM jurnal_daftar WHERE tanggal > ${tanggal}::date AND (dibuat_pada AT TIME ZONE 'Asia/Makassar')::date <= ${tanggal}::date AND jenis IN ('bayar', 'terima') GROUP BY 1`),
        // Stoknya dihitung sekarang, jadi tidak dipakai menjelaskan hitungan yang sudah lama.
        tanggal < tambahHari(hariIni, -7) ? [{ barang: 0, jual: 0, sejak: null }] : baris<Sebab["tanpaHarga"]>(sql`SELECT (count(*) FILTER (WHERE stok > 0))::int AS barang, coalesce(sum(stok * jual), 0)::float8 AS jual, (SELECT min(tanggal)::text FROM gudang_lpb) AS sejak
            FROM (SELECT coalesce(i."unitPrice", 0) AS jual, greatest(coalesce(i.quantity, 0), 0) + coalesce((SELECT sum(greatest(g.jumlah, 0)) FROM gudang_stok g WHERE g.item_no = i.no), 0)::float8 AS stok FROM item i WHERE i.branch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM gudang_lpb l WHERE l.item_no = i.no AND l.harga > 0)) x`),
    ]);
    return { mendatang, tanpaHarga: harga };
}
export type RekeningKas = { akun: string; nama: string; /** Saldo buku Accurate pada akhir tanggal itu; null = belum tersalin. */ buku: number | null; bukuPada: string | null; /** null = belum dikonfirmasi. */ saldo: number | null; oleh: string; catatan: Catatan | null; dijelaskan: boolean };
/** Tiap rekening dan kas yang dihitung di Kas dan Bank pada satu tanggal, dengan saldo yang dikonfirmasi petugas untuk tanggal itu. */
export async function cocokKas(tanggal: string, hariIni: string, perantara: ReadonlySet<string>): Promise<RekeningKas[]> {
    const { akun } = await setelanKas();
    const rows = await baris<Omit<RekeningKas, "dijelaskan">>(sql`WITH a AS (SELECT DISTINCT ON (akun) akun, nama FROM kas_saldo ORDER BY akun, tanggal DESC)
        SELECT a.akun, a.nama, s.saldo::float8 AS buku, to_char(s.dibaca_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "bukuPada", k.saldo::float8 AS saldo, coalesce(k.oleh_nama, '') AS oleh, n.c AS catatan
        FROM a LEFT JOIN akun_saldo s ON s.akun = a.akun AND s.tanggal = ${tanggal}::date LEFT JOIN kas_konfirmasi k ON k.akun = a.akun AND k.tanggal = ${tanggal}::date AND k.batal_pada IS NULL ${catatanSql(sql`'kas'`, sql`a.akun`)} ORDER BY a.akun`);
    return rows.filter((r) => (akun[r.akun] ?? jenisAkun(r.nama)) !== "tidak" && !perantara.has(r.akun)).map((r) => ({ ...r, dijelaskan: r.buku !== null && r.saldo !== null && berlaku("kas", { buku: r.buku, rinci: r.saldo }, r.catatan, hariIni) }));
}

// ---------------------------------------------------------------- akun perantara
export type GerakAkun = Gerak & { akun: string; ket: string };
export type Perantara = { akun: string; nama: string; pic: string; hari: number; /** Saldo Accurate terakhir yang tersalin. */ saldo: number | null; /** Yang belum berpasangan. */ sisa: GerakAkun[]; /** Yang belum berpasangan lebih lama dari batasnya. */ lama: GerakAkun[]; nilaiLama: number; /** Gerak yang tersalin mulai tanggal ini. */ sejak: string | null };
/** Gerak akun perantara dari pelunasan toko, pembayaran pemasok, dan baris jurnal yang dibuat orang. Pelunasan toko yang sama di hari yang sama dihitung bersama. */
export async function muatPerantara(setelan: Setelan, sampai: string, acuan = sampai): Promise<Perantara[]> {
    const akun = Object.keys(setelan.perantara);
    if (!akun.length) return [];
    const daftar = sql`${`{${akun.join(",")}}`}::text[]`, sebelum = sql`<= ${sampai}::date`;
    const [saldo, gerak] = await Promise.all([
        baris<{ akun: string; nama: string; saldo: number }>(sql`SELECT akun, nama, saldo::float8 AS saldo FROM akun_saldo WHERE tanggal = (SELECT max(tanggal) FROM akun_saldo) AND akun = ANY(${daftar})`),
        baris<GerakAkun>(sql`SELECT split_part(p.nomor, '.', 1) AS akun, p.tanggal::text AS tanggal, p.nomor, p.cheque_amount::float8 AS nilai, coalesce(t.toko, '') AS ket, CASE WHEN t.toko IS NOT NULL THEN t.toko || '|' || p.tanggal::text END AS kelompok
                FROM kasir_pelunasan p LEFT JOIN LATERAL (SELECT min(${tokoSql(sql`i.customer_no`)}) AS toko FROM kasir_pelunasan_faktur f JOIN sales_invoice i ON i.id = f.faktur_id WHERE f.database_id = p.database_id AND f.pelunasan_id = p.pelunasan_id) t ON true WHERE split_part(p.nomor, '.', 1) = ANY(${daftar}) AND p.tanggal ${sebelum}
            UNION ALL SELECT akun, tanggal::text, nomor, -nilai::float8, pemasok, NULL FROM kas_bayar WHERE akun = ANY(${daftar}) AND tanggal ${sebelum}
            UNION ALL SELECT i.akun, d.tanggal::text, d.nomor, i.nilai::float8, d.ket, NULL FROM jurnal_isi i JOIN jurnal_daftar d ON d.id = i.jurnal_id WHERE i.akun = ANY(${daftar}) AND d.tanggal ${sebelum}`)]);
    return akun.map((a): Perantara => {
        const s = saldo.find((x) => x.akun === a), semua = gerak.filter((g) => g.akun === a), atur = setelan.perantara[a], sisa = pasangkan(semua), batas = Date.parse(acuan) - atur.hari * 86_400_000, lama = sisa.filter((g) => Date.parse(g.tanggal) < batas);
        return { akun: a, nama: s?.nama ?? "", pic: atur.pic, hari: atur.hari, saldo: s?.saldo ?? null, sisa, lama, nilaiLama: rapi(lama.reduce((t, g) => t + g.nilai, 0)), sejak: semua.reduce<string | null>((t, g) => (t === null || g.tanggal < t ? g.tanggal : t), null) };
    });
}
