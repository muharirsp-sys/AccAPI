/*
 * Tujuan: Toko dari layar kunjungan, sesudah rutenya dipastikan sah: rute hari itu, luar rute, atau pengganti sementara. Dipakai kartu kunjungan yang menulis di luar ao_control_daily.
 * Caller: app/api/keluhan, app/api/program-toko, lib/keluhan/db.ts. Dependensi: ./db (galatBukanRute, pelangganCabang), ./scope, ./peluang-db (kodeDasar, kunciPrincipal). Uji: lib/keluhan/keluhan-pg.test.ts, lib/program-toko/program-toko-pg.test.ts.
 * Main Functions: kunciKunjungan, tokoKunjungan, tokoDikunjungi. Side Effects: hanya SELECT.
 */
import { sql } from "drizzle-orm";
import { witaToday } from "@/lib/beranda";
import { db } from "@/lib/db";
import { galatTanggalSalesman, resolveScope } from "@/lib/form-kontrol";
import { galatBukanRute, pelangganCabang } from "./db";
import { kodeDasar, kunciPrincipal as P } from "./peluang-db";
import { divisiSalesSah } from "./scope";

/** `kode` = kode toko tanpa akhiran divisi; `divisi` = nama principal yang sudah dirapikan. */
export type Toko = { no: string; kode: string; nama: string; divisi: string };
/** Toko dari kunjungan. Kode rute yang belum cocok dengan Accurate tetap dikenali; transaksinya saja yang belum terbaca. */
export async function tokoKunjungan(custCode: string, principle: string): Promise<Toko> {
    const no = (await pelangganCabang([custCode], principle))(custCode)?.customerNo ?? custCode;
    return (await db.execute(sql`SELECT ${no}::text AS no, ${kodeDasar(sql`${no}::text`)} AS kode, ${P(sql`${principle}::text`)} AS divisi,
        coalesce((SELECT cust_name FROM jks_master WHERE cust_code = ${custCode} ORDER BY is_active DESC LIMIT 1), (SELECT btrim(name) FROM customer WHERE "customerNo" = ${no} LIMIT 1), ${custCode}::text) AS nama`)).rows[0] as Toko;
}

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export type KunciKunjungan = { salesCode: string; custCode: string; principle: string; date: string };
export const kunciKunjungan = (f: (k: string) => unknown): KunciKunjungan => ({ salesCode: teks(f("salesCode")), custCode: teks(f("custCode")), principle: teks(f("principle")), date: teks(f("date")) });
/** `tulis` = harus kunjungan hari yang boleh diisi akun ini, dengan izin mengisi. */
export async function tokoDikunjungi(session: Parameters<typeof resolveScope>[0], izin: ReadonlySet<string>, k: KunciKunjungan, tulis: boolean): Promise<{ galat: { status: number; error: string }; toko?: undefined } | { toko: Toko }> {
    if (!(k.salesCode && k.custCode && k.principle && /^\d{4}-\d{2}-\d{2}$/.test(k.date))) return { galat: { status: 400, error: "Data kunjungan belum lengkap. Muat ulang halaman." } };
    const scope = await resolveScope(session);
    if (!izin.has(tulis ? "form_kontrol.submit" : "form_kontrol.view") || !await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return { galat: { status: 403, error: "Toko ini bukan di rute Anda." } };
    const salah = (tulis ? galatTanggalSalesman(scope, k.date, witaToday()) : null) ?? await db.transaction((tx) => galatBukanRute(tx, k));
    return salah ? { galat: { status: salah.status, error: salah.error } } : { toko: await tokoKunjungan(k.custCode, k.principle) };
}
