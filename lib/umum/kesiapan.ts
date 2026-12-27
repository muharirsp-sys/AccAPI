/*
 * Tujuan: Kendaraan yang belum boleh dipakai jalan (owner Q513), dibaca Pengiriman sebelum menyusun dan memberangkatkan perjalanan. Kendaraan yang belum didaftarkan sebagai aset tidak ditahan.
 * Caller: lib/pengiriman/db, ./lihat, ./saya. Uji: ./umum-pg.test.ts. Dependensi: ./aturan. Main Functions: kesiapanKendaraan. Side Effects: hanya SELECT.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { kesiapan, type HasilCek, type Kondisi } from "./aturan";

/** Kunci = nomor kendaraan di Pengiriman. `halangan` null = boleh dipakai; `cek` = tanggal pemeriksaan terakhir. */
export async function kesiapanKendaraan(x: Pick<Tx, "execute"> = db, hanya: number | null = null): Promise<Map<number, { asetId: string; halangan: string | null; cek: string | null }>> {
    const r = (await x.execute(sql`SELECT k.id::float8 AS id, k.plat, s.id AS "asetId", s.kondisi, c.layak, to_char(c.tanggal, 'YYYY-MM-DD') AS tanggal, c.cek, (SELECT min(r.nomor) FROM umum_rusak r WHERE r.aset_id = s.id AND r.berhenti AND r.status IN ('dilapor', 'ditangani')) AS rusak
        FROM umum_aset s JOIN kirim_kendaraan k ON k.id = s.kendaraan_id LEFT JOIN LATERAL (SELECT layak, tanggal, cek FROM umum_kendaraan WHERE aset_id = s.id AND jenis = 'cek' AND batal_pada IS NULL ORDER BY urut DESC LIMIT 1) c ON true
        WHERE s.kondisi <> 'dilepas' ${hanya === null ? sql`` : sql`AND k.id = ${hanya}`}`)).rows as { id: number; plat: string; asetId: string; kondisi: Kondisi; layak: boolean | null; tanggal: string | null; cek: HasilCek[] | null; rusak: string | null }[];
    return new Map(r.map((k) => [k.id, { asetId: k.asetId, cek: k.tanggal, halangan: kesiapan({ plat: k.plat, kondisi: k.kondisi, rusak: k.rusak, cek: k.tanggal === null ? null : { layak: k.layak!, tanggal: k.tanggal, masalah: (k.cek ?? []).filter((h) => h.wajib && !h.baik).map((h) => `${h.nama} (${h.ket})`).join(", ") } }) }]));
}
