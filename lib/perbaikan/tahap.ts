/*
 * Tujuan: Lama tiap tahap order dan kasus dari catatan waktu yang tersimpan (owner Q855), juga dipakai sebagai ukuran sebelum dan sesudah perbaikan (Q861).
 * Caller: ./db, ./lihat. Uji: ./perbaikan-pg.test.ts. Dependensi: principal_order_batch, principal_order_line, invoice_outbox_event, kasus. Main Functions: lamaTahap, ukurAplikasi. Side Effects: baca saja.
 */
import { sql, type SQL } from "drizzle-orm";
import { baris } from "@/lib/gudang/db";
import { JENIS, type Jenis } from "@/lib/kasus/aturan";
import { geser } from "@/lib/hr/aturan";
import { HARI_UKUR, UKURAN, masaSebelum, type KodeUkuran, type Nilai } from "./aturan";

type Masa = { dari: string; sampai: string };
export type Ringkas = { jumlah: number; tengah: number; rata: number; lama: number };
/** Tanggal WITA, kedua ujungnya ikut. */
const dalam = (k: SQL, m: Masa) => sql`(${k} >= (${m.dari}::date)::timestamp AT TIME ZONE 'Asia/Makassar' AND ${k} < (${m.sampai}::date + 1)::timestamp AT TIME ZONE 'Asia/Makassar')`;
const menit = (akhir: SQL, awal: SQL) => sql`extract(epoch FROM ${akhir} - ${awal}) / 60`;
/** Kejadian pertama tiap order. Nomor antrean = PRINCIPAL:SO, ditambah /toko bila satu SO untuk beberapa toko. */
const KEJADIAN = sql`(SELECT order_id, min(created_at) FILTER (WHERE jenis = 'antre') AS antre, min(created_at) FILTER (WHERE jenis = 'posted') AS masuk, min(created_at) FILTER (WHERE jenis = 'kirim') AS kirim, bool_or(jenis = 'rejected') AS tolak FROM invoice_outbox_event GROUP BY order_id)`;
/** Unggahan pertama yang memuat SO itu. */
const UNGGAH = sql`(SELECT replace(upper(btrim(b.principal)), ' ', '-') || ':' || btrim(l.so_no) AS kunci, min(b.uploaded_at) AS pada FROM principal_order_batch b JOIN principal_order_line l ON l.batch_id = b.id GROUP BY 1)`;
const TAHAP = {
    periksa: { nama: "Berkas order: diunggah sampai selesai diperiksa sistem", satuan: "berkas", dari: sql`(SELECT uploaded_at AS awal, validated_at AS akhir FROM principal_order_batch)` },
    antre: { nama: "Order: diunggah sampai masuk antrean faktur", satuan: "order", dari: sql`(SELECT u.pada AS awal, k.antre AS akhir FROM ${KEJADIAN} k JOIN ${UNGGAH} u ON u.kunci = split_part(k.order_id, '/', 1))` },
    accurate: { nama: "Faktur: masuk antrean sampai tercatat di Accurate", satuan: "faktur", dari: sql`(SELECT antre AS awal, masuk AS akhir FROM ${KEJADIAN} k)` },
    respons: { nama: "Kasus: dibuka sampai mulai ditangani", satuan: "kasus", dari: sql`(SELECT dibuka_pada AS awal, direspons_pada AS akhir FROM kasus)` },
    kasus: { nama: "Kasus: dibuka sampai selesai", satuan: "kasus", dari: sql`(SELECT dibuka_pada AS awal, selesai_pada AS akhir FROM kasus)` },
} as const;
export type KodeTahap = keyof typeof TAHAP;
const HITUNG = sql`count(*)::int AS jumlah, coalesce(percentile_cont(0.5) WITHIN GROUP (ORDER BY menit), 0)::float8 AS tengah, coalesce(avg(menit), 0)::float8 AS rata, coalesce(percentile_cont(0.9) WITHIN GROUP (ORDER BY menit), 0)::float8 AS lama`;
/** Dikelompokkan menurut waktu tahap itu selesai. Yang belum selesai tidak ikut. */
const ukurTahap = async (k: KodeTahap, m: Masa): Promise<Ringkas> => (await baris<Ringkas>(sql`SELECT ${HITUNG} FROM (SELECT ${menit(sql`akhir`, sql`awal`)} AS menit FROM ${TAHAP[k].dari} t WHERE akhir >= awal AND ${dalam(sql`akhir`, m)}) x`))[0];

export type BarisTahap = { kode: string; nama: string; satuan: string; kini: Ringkas; lalu: Ringkas };
/** 28 hari terakhir dibandingkan 28 hari sebelumnya; kasus dirinci menurut jenisnya. */
export async function lamaTahap(hariIni: string): Promise<{ kini: Masa; lalu: Masa; rows: BarisTahap[]; jenis: BarisTahap[] }> {
    const kini = masaSebelum(hariIni), lalu = { dari: geser(kini.dari, -HARI_UKUR), sampai: geser(kini.dari, -1) };
    const per = async (m: Masa) => new Map((await baris<Ringkas & { jenis: Jenis }>(sql`SELECT jenis, ${HITUNG} FROM (SELECT jenis, ${menit(sql`selesai_pada`, sql`dibuka_pada`)} AS menit FROM kasus WHERE selesai_pada >= dibuka_pada AND ${dalam(sql`selesai_pada`, m)}) x GROUP BY jenis`)).map((r) => [r.jenis, r]));
    const kode = Object.keys(TAHAP) as KodeTahap[], KOSONG: Ringkas = { jumlah: 0, tengah: 0, rata: 0, lama: 0 };
    const [a, b, x, y] = await Promise.all([Promise.all(kode.map((k) => ukurTahap(k, kini))), Promise.all(kode.map((k) => ukurTahap(k, lalu))), per(kini), per(lalu)]);
    return { kini, lalu, rows: kode.map((k, i) => ({ kode: k, nama: TAHAP[k].nama, satuan: TAHAP[k].satuan, kini: a[i], lalu: b[i] })), jenis: [...new Set([...x.keys(), ...y.keys()])].map((j) => ({ kode: j, nama: JENIS[j]?.label ?? j, satuan: "kasus", kini: x.get(j) ?? KOSONG, lalu: y.get(j) ?? KOSONG })) };
}
export type LamaTahap = Awaited<ReturnType<typeof lamaTahap>>;

const satu = (x: number) => Math.round(x * 10) / 10;
export async function ukurAplikasi(kode: KodeUkuran, m: Masa): Promise<Nilai> {
    const dasar = { ...m, sumber: `${UKURAN[kode].sumber}, dihitung dari catatan aplikasi` };
    if (kode === "ditolak") {
        const [r] = await baris<{ jumlah: number; tolak: number }>(sql`SELECT count(*)::int AS jumlah, count(*) FILTER (WHERE tolak)::int AS tolak FROM ${KEJADIAN} k WHERE ${dalam(sql`k.kirim`, m)}`);
        return { ...dasar, jumlah: r.jumlah, nilai: r.jumlah ? satu((r.tolak / r.jumlah) * 100) : 0 };
    }
    const r = await ukurTahap(kode, m);
    return { ...dasar, jumlah: r.jumlah, nilai: satu(kode === "kasus" ? r.tengah / 60 : r.tengah) };
}
