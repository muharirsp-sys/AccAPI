/*
 * Tujuan: Baris akun jurnal yang dibuat orang (jurnal sendiri, pengeluaran, pindah rekening, penyesuaian stok, retur pemasok). Dibuka sedikit demi sedikit di belakang layar; yang nilainya dan waktu ubahnya sama tidak dibuka lagi.
 * Caller: ./jadwal. Uji: ./buku-pg.test.ts. Dependensi: lib/manajemen/cermin (buka). Main Functions: lengkapiIsi. Side Effects: HTTP GET Accurate; tulis jurnal_isi, jurnal_daftar.isi_total. Tidak menulis ke Accurate.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { baris } from "@/lib/gudang/db";
import { buka } from "@/lib/manajemen/cermin";
import type { AccurateCredentials } from "@/lib/sync";
import { BERBARIS, rapi } from "./aturan";

const larik = (x: readonly (string | number)[]) => `{${x.map((v) => JSON.stringify(String(v))).join(",")}}`, /** Yang gagal dibuka dicoba lagi sesudah enam jam. */ tunda = new Map<number, number>();
type Calon = { id: number; nomor: string; total: number; ket: string; diubah: string | null };
export async function lengkapiIsi(creds: AccurateCredentials, maks = 60, kini = Date.now()): Promise<{ jadi: number; gagal: number }> {
    const nanti = [...tunda].flatMap(([k, t]) => (t > kini ? [k] : []));
    const calon = await baris<Calon>(sql`SELECT id::float8 AS id, nomor, total::float8 AS total, ket, diubah_pada::text AS diubah FROM jurnal_daftar WHERE isi_total IS NULL AND jenis = ANY(${larik(BERBARIS)}::text[]) AND id::text <> ALL(${larik(nanti)}::text[]) ORDER BY jenis <> 'tangan', tanggal DESC, id LIMIT ${maks}`);
    if (!calon.length) return { jadi: 0, gagal: 0 };
    const isi = new Map<number, { akun: string; nilai: number }[]>();
    const { gagal, sebab } = await buka(creds, calon, (x, _d, b) => isi.set(x.id, b.map((y) => ({ akun: y.akun, nilai: rapi(y.nilai) }))));
    await db.transaction(async (tx) => {
        const jadi = calon.filter((c) => isi.has(c.id));
        if (!jadi.length) return;
        // Yang berubah lagi selagi dibuka dibiarkan, supaya barisnya dibaca ulang.
        const sah = (await tx.execute(sql`UPDATE jurnal_daftar d SET isi_total = d.total FROM jsonb_to_recordset(${JSON.stringify(jadi)}::jsonb) AS x(id bigint, total numeric, diubah text) WHERE d.id = x.id AND d.total = x.total AND d.diubah_pada IS NOT DISTINCT FROM x.diubah::timestamptz RETURNING d.id::float8 AS id`)).rows.map((r) => Number(r.id));
        await tx.execute(sql`DELETE FROM jurnal_isi WHERE jurnal_id::text = ANY(${larik(sah)}::text[])`);
        await tx.execute(sql`INSERT INTO jurnal_isi (jurnal_id, urut, akun, nilai) SELECT * FROM jsonb_to_recordset(${JSON.stringify(sah.flatMap((id) => isi.get(id)!.map((b, urut) => ({ jurnal_id: id, urut, ...b }))))}::jsonb) AS x(jurnal_id bigint, urut int, akun text, nilai numeric)`);
    });
    for (const c of calon) if (isi.has(c.id)) tunda.delete(c.id); else tunda.set(c.id, kini + 6 * 3_600_000);
    if (gagal === calon.length) throw new Error(`${gagal} jurnal belum terbaca: ${sebab}`);
    return { jadi: isi.size, gagal };
}
