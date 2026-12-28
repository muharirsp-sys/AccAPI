/*
 * Tujuan: Uji basis HRD berjalan dengan peran yang haknya sama seperti peran aplikasi di server, bukan sebagai pemilik tabel, supaya UPDATE pada tabel yang hanya boleh ditambah ketahuan saat uji.
 * Caller: lib/hr/{hr,kinerja}-pg.test.ts, lib/gaji/gaji-pg.test.ts. Dependensi: pg, db/migrations. Main Functions: migrasiUji, buatPeran, buangPeran.
 * Side Effects: membuat dan membuang satu peran NOLOGIN dan urutan nomor di skema uji. Hanya untuk basis evaluasi.
 */
import { readFile } from "node:fs/promises";
import type pg from "pg";

/** Migrasi yang tabelnya ikut dibaca Halaman Saya; yang baru cukup ditambah di sini. */
export const HALAMAN_SAYA = ["0089_persetujuan_rapat", "0090_otomatis_perbaikan", "0091_pusat_aturan", "0092_alur_kerja", "0093_dokumen_luar"] as const;
/** Hak di berkas migrasi diberikan ke peran uji. */
export const migrasiUji = async (nama: string, peran: string) => (await readFile(new URL(`../../db/migrations/${nama}.sql`, import.meta.url), "utf8")).replaceAll("accapi_app", peran);
/** Di tabel public peran ini boleh semuanya; haknya di skema hr hanya dari migrasi. Panggil sebelum migrasinya. */
export async function buatPeran(admin: pg.Pool, skema: string, peran: string) {
    await admin.query(`CREATE ROLE ${peran} NOLOGIN`);
    // Nomor urut tabel salinan masih milik public. Dibuatkan sendiri, supaya hak di public tidak ikut diubah.
    const urut = (await admin.query(`SELECT table_name AS t, column_name AS k FROM information_schema.columns WHERE table_schema = $1 AND column_default LIKE 'nextval(%'`, [skema])).rows as { t: string; k: string }[];
    for (const [i, { t, k }] of urut.entries()) { await admin.query(`CREATE SEQUENCE ${skema}.urut_${i}`); await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" SET DEFAULT nextval('${skema}.urut_${i}')`); }
    await admin.query(`GRANT USAGE ON SCHEMA ${skema} TO ${peran}`); await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${skema} TO ${peran}`); await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${skema} TO ${peran}`);
}
export async function buangPeran(admin: pg.Pool, peran: string) { await admin.query(`DROP OWNED BY ${peran}`); await admin.query(`DROP ROLE ${peran}`); }
