/*
 * Tujuan: Ubahan kalender kerja (libur perusahaan dan hari kerja pengganti yang diisi di Form Kontrol) untuk hitungan Kasir, Giro, dan Penutupan Hari, dibaca di transaksi pemanggil supaya satu potret dengan datanya.
 * Caller: ./hari (muatDalam), ./ringkasan, ./giro-db, ./tutup-hari-db, app/api/cron/kasir-pelunasan. Dependensi: lib/kalender-kerja (bentuk ubahan). Main Functions: ubahanKalender, geserHari. Side Effects: SELECT kalender_kerja.
 */
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { UbahanKalender } from "../kalender-kerja.ts";

export const geserHari = (t: string, n: number) => new Date(Date.parse(`${t}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Urut lama ke baru: hariKerja memakai yang terakhir. */
export const ubahanKalender = async (tx: Pick<NodePgDatabase<Record<string, unknown>>, "execute">, dari: string, sampai: string) => (await tx.execute(sql`SELECT to_char(tanggal, 'YYYY-MM-DD') AS tanggal, principle, kerja, keterangan FROM kalender_kerja
    WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date ORDER BY id`)).rows as unknown as UbahanKalender[];
