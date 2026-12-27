/*
 * Tujuan: Salinan jurnal Accurate untuk Tutup Buku (owner Q559-Q584). Dua jalan: seluruh daftar satu tanggal (menemukan jurnal yang hilang), dan jurnal yang diubah di Accurate sejak bacaan terakhir (menemukan perubahan di tanggal mana pun, termasuk bulan yang sudah ditutup).
 *   Jurnal yang masuk, berubah, pindah tanggal, atau hilang pada bulan yang sudah ditutup dicatat di jurnal_ubah dan tidak pernah dihapus. Accurate tidak menyertakan siapa yang membuat jurnal, jadi namanya tidak ditampilkan di mana pun.
 * Caller: lib/manajemen/cermin (catatJurnal, sekali tiap tanggal dibaca), ./jadwal, ./isi, ./db. Uji: ./buku-pg.test.ts. Dependensi: lib/accurate-{baca,invoice}, lib/gudang/cermin (tandai), ./aturan.
 * Main Functions: bulanTutup, catatJurnal, salinUbahan, salinMendatang, salinSaldo, bacaPemasok. Side Effects: HTTP GET Accurate; tulis jurnal_daftar, jurnal_hari, jurnal_ubah, akun_saldo, sync_state('jurnal_ubahan'). Tidak menulis ke Accurate.
 */
import { sql } from "drizzle-orm";
import { daftar, keAccurate, type Obj } from "@/lib/accurate-baca";
import { keWaktuAccurate, parseAccurateDateTime, parseDiubahDokumen } from "@/lib/accurate-invoice";
import { db } from "@/lib/db";
import { tandai, type Tx } from "@/lib/gudang/cermin";
import { baris } from "@/lib/gudang/db";
import { keIso } from "@/lib/pembayaran/faktur-pembelian";
import type { AccurateCredentials } from "@/lib/sync";
import { BERBARIS, BULAN, jenisJurnal, rapi, statusMasa, type JenisEvent } from "./aturan";

const teks = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim(), larik = (x: readonly (string | number)[]) => `{${x.map((v) => JSON.stringify(String(v))).join(",")}}`;
const FIELDS = "id,number,transNumber,totalAmount,description,branch,createDate,lastUpdate", MODUL = "jurnal_ubahan", JAM = 3_600_000;

/** Bulan yang sekarang tertutup beserta kapan disahkannya. */
export async function bulanTutup(x: Pick<Tx, "execute"> = db): Promise<Map<string, string>> {
    const r = await baris<{ masa: string; jenis: JenisEvent; pada: string }>(sql`SELECT DISTINCT ON (masa) masa, jenis, to_char(pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS pada FROM tutup_buku_event ORDER BY masa, tutup_buku_event.pada DESC`, x);
    return new Map(r.filter((e) => BULAN.test(e.masa) && statusMasa(e.jenis) === "ditutup").map((e) => [e.masa, e.pada]));
}
type Baru = { id: number; tanggal: string; nomor: string; jenis: string; divisi: string; total: number; ket: string; dibuat: string | null; diubah: string | null };
async function urai(rows: readonly Obj[], tanggal: string | null, terima: ReadonlySet<string> | null): Promise<Baru[]> {
    const bayar = new Set((await baris<{ n: string }>(sql`SELECT nomor AS n FROM kas_bayar`)).map((r) => r.n));
    return rows.map((r) => {
        const nomor = teks(r.transNumber) || teks(r.number), id = Number(r.id), t = tanggal ?? keIso(r.transDate);
        if (!Number.isSafeInteger(id) || !nomor || !t || typeof r.totalAmount !== "number") throw new Error("daftar jurnal Accurate tidak lengkap");
        return { id, tanggal: t, nomor, jenis: jenisJurnal(nomor, terima, bayar), divisi: teks((r.branch as Obj | null)?.name).toUpperCase(), total: rapi(r.totalAmount), ket: teks(r.description).slice(0, 300), dibuat: parseAccurateDateTime(r.createDate)?.toISOString() ?? null, diubah: parseDiubahDokumen(r.lastUpdate)?.toISOString() ?? null };
    });
}
/** `penuh` = daftar lengkap satu tanggal, `sesudah` = daftar lengkap semua tanggal sesudahnya: yang tidak ada di daftar berarti sudah dihapus atau dipindah di Accurate. */
async function simpan(rows: readonly Baru[], waktu: Date, penuh: string | null, sesudah: string | null = null): Promise<void> {
    const kini = sql`${waktu.toISOString()}::timestamptz`;
    await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('jurnal_daftar'))`);
        const tutup = larik([...(await bulanTutup(tx)).keys()]), ditutup = (k: ReturnType<typeof sql>) => sql`to_char(${k}, 'YYYY-MM') = ANY(${tutup}::text[])`;
        if (penuh || sesudah) {
            const hilang = sql`${penuh ? sql`tanggal = ${penuh}::date` : sql`tanggal > ${sesudah}::date`} AND dibaca_pada <= ${kini} AND id::text <> ALL(${larik(rows.map((r) => r.id))}::text[])`;
            await tx.execute(sql`INSERT INTO jurnal_ubah (jurnal_id, nomor, jenis, divisi, tanggal, semula, diubah_pada, dilihat_pada) SELECT id, nomor, 'hapus', divisi, tanggal, total, diubah_pada, ${kini} FROM jurnal_daftar WHERE ${hilang} AND ${ditutup(sql`tanggal`)}`);
            await tx.execute(sql`DELETE FROM jurnal_daftar WHERE ${hilang}`);
        }
        for (let i = 0; i < rows.length; i += 2000) {
            const n = sql`jsonb_to_recordset(${JSON.stringify(rows.slice(i, i + 2000))}::jsonb) AS n(id bigint, tanggal date, nomor text, jenis text, divisi text, total numeric, ket text, dibuat timestamptz, diubah timestamptz)`;
            // Yang tercatat sebagai baru hanya bila tanggalnya sudah pernah tersalin lengkap; bacaan pertama bukan perubahan.
            await tx.execute(sql`INSERT INTO jurnal_ubah (jurnal_id, nomor, jenis, divisi, tanggal, tanggal_baru, semula, menjadi, diubah_pada, dilihat_pada)
                SELECT n.id, n.nomor, CASE WHEN l.id IS NULL THEN 'masuk' WHEN l.tanggal <> n.tanggal THEN 'pindah' ELSE 'ubah' END, coalesce(nullif(n.divisi, ''), l.divisi, ''), coalesce(l.tanggal, n.tanggal), CASE WHEN l.tanggal <> n.tanggal THEN n.tanggal END, l.total, n.total, n.diubah, ${kini}
                FROM ${n} LEFT JOIN jurnal_daftar l ON l.id = n.id
                WHERE (${ditutup(sql`n.tanggal`)} OR ${ditutup(sql`l.tanggal`)}) AND (l.id IS NULL OR l.dibaca_pada <= ${kini})
                    AND CASE WHEN l.id IS NULL THEN EXISTS (SELECT 1 FROM jurnal_hari h WHERE h.tanggal = n.tanggal) ELSE l.tanggal <> n.tanggal OR abs(l.total - n.total) >= 0.01 OR (l.diubah_pada <> n.diubah AND n.jenis = ANY(${larik(BERBARIS)}::text[])) END`);
            await tx.execute(sql`INSERT INTO jurnal_daftar (id, tanggal, nomor, jenis, divisi, total, ket, dibuat_pada, diubah_pada, dibaca_pada) SELECT id, tanggal, nomor, jenis, divisi, total, ket, dibuat, diubah, ${kini} FROM ${n}
                ON CONFLICT (id) DO UPDATE SET tanggal = excluded.tanggal, nomor = excluded.nomor, jenis = CASE WHEN ${penuh === null} AND excluded.jenis = 'terima' THEN jurnal_daftar.jenis ELSE excluded.jenis END, divisi = coalesce(nullif(excluded.divisi, ''), jurnal_daftar.divisi), total = excluded.total, ket = excluded.ket,
                    dibuat_pada = coalesce(excluded.dibuat_pada, jurnal_daftar.dibuat_pada), diubah_pada = excluded.diubah_pada, isi_total = CASE WHEN jurnal_daftar.total = excluded.total AND jurnal_daftar.diubah_pada IS NOT DISTINCT FROM excluded.diubah_pada THEN jurnal_daftar.isi_total END, dibaca_pada = excluded.dibaca_pada
                WHERE jurnal_daftar.dibaca_pada <= excluded.dibaca_pada`);
        }
        if (penuh) await tx.execute(sql`INSERT INTO jurnal_hari (tanggal, jumlah, dibaca_pada) VALUES (${penuh}::date, ${rows.length}, ${kini}) ON CONFLICT (tanggal) DO UPDATE SET jumlah = excluded.jumlah, dibaca_pada = excluded.dibaca_pada`);
    });
}
/** Seluruh jurnal satu tanggal, dari daftar yang baru dibaca. */
export const catatJurnal = async (tanggal: string, semua: readonly Obj[], terima: ReadonlySet<string>, waktu: Date) => simpan(await urai(semua, tanggal, terima), waktu, tanggal);
/** Jurnal yang bertanggal sesudah hari ini: giro mundur, atau tanggal yang salah ketik. */
export async function salinMendatang(creds: AccurateCredentials, hariIni: string, kini = new Date()): Promise<number> {
    const pilih = { "filter.transDate.op": "GREATER_THAN", "filter.transDate.val": keAccurate(hariIni) }, rows = await daftar(creds, "/journal-voucher/list.do", { fields: `${FIELDS},transDate`, ...pilih });
    // Daftar penerimaannya ikut dibaca supaya kas keluar atau masuk lain tidak dianggap pelunasan toko.
    const terima = rows.length ? await daftar(creds, "/sales-receipt/list.do", { fields: "id,number", ...pilih }) : [];
    await simpan(await urai(rows, null, new Set(terima.map((r) => teks(r.number)))), kini, null, hariIni);
    return rows.length;
}
/** Jurnal di tanggal mana pun yang dibuat atau diubah sejak bacaan terakhir; dibaca mundur dua jam supaya tidak ada yang terlewat di sambungannya. */
export async function salinUbahan(creds: AccurateCredentials, kini = new Date()): Promise<number> {
    const [t] = await baris<{ t: string | null }>(sql`SELECT last_sync_timestamp AS t FROM sync_state WHERE module = ${MODUL}`), sejak = new Date((t?.t ? new Date(t.t).getTime() : kini.getTime() - 48 * JAM) - 2 * JAM);
    const rows = await daftar(creds, "/journal-voucher/list.do", { fields: `${FIELDS},transDate`, "filter.lastUpdate.op": "GREATER_THAN", "filter.lastUpdate.val": keWaktuAccurate(sejak) });
    if (rows.length) await simpan(await urai(rows, null, null), kini, null);
    await tandai(MODUL, kini.toISOString());
    return rows.length;
}

/** Saldo semua akun saat ini, disimpan sebagai saldo `tanggal`. Accurate tidak menyediakan saldo tanggal yang sudah lewat, jadi tiap hari harus disalin sendiri. */
export async function salinSaldo(creds: AccurateCredentials, tanggal: string, kini = new Date()): Promise<number> {
    const rows = (await daftar(creds, "/glaccount/list.do", { fields: "id,no,name,accountType,balance", "filter.leafOnly": "true" })).filter((r) => teks(r.no) && typeof r.balance === "number").map((r) => ({ akun: teks(r.no), nama: teks(r.name), jenis: teks(r.accountType), saldo: rapi(r.balance as number) }));
    if (!rows.length) throw new Error("daftar akun Accurate tanpa saldo");
    await db.execute(sql`INSERT INTO akun_saldo (tanggal, akun, nama, jenis, saldo, dibaca_pada) SELECT ${tanggal}::date, akun, nama, jenis, saldo, ${kini.toISOString()}::timestamptz FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(akun text, nama text, jenis text, saldo numeric)
        ON CONFLICT (tanggal, akun) DO UPDATE SET nama = excluded.nama, jenis = excluded.jenis, saldo = excluded.saldo, dibaca_pada = excluded.dibaca_pada WHERE akun_saldo.dibaca_pada <= excluded.dibaca_pada`);
    return rows.length;
}
export type SaldoPemasok = { nama: string; saldo: number };
/** Saldo utang tiap pemasok menurut Accurate. */
export const bacaPemasok = async (creds: AccurateCredentials): Promise<SaldoPemasok[]> => (await daftar(creds, "/vendor/list.do", { fields: "id,name,balance" })).filter((r) => typeof r.balance === "number").map((r) => ({ nama: teks(r.name), saldo: rapi(r.balance as number) }));
