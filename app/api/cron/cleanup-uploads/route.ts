import { NextResponse } from "next/server";
import { readdir, stat, unlink } from "fs/promises";
import path from "path";
import { isNull } from "drizzle-orm";
import { keluhan } from "@/db/schema";
import { db } from "@/lib/db";
import { UPLOAD_DIR } from "@/lib/form-kontrol/uploads";
import { fotoDisimpan } from "@/lib/program-toko/db";
import { DIR_FOTO_KIRIM, HARI_FOTO } from "@/lib/pengiriman/foto";
import { fotoBukti } from "@/lib/periksa/lihat";
import { requireCronSecret } from "@/lib/api-security";
import { rute } from "@/lib/otomatis/catat";

// ponytail: 90-day retention, turunkan jika disk mepet
const RETENTION_DAYS = 90;

/** Hapus berkas yang lebih tua dari `hari`, kecuali yang masih `dipakai`. Folder yang belum ada = belum ada unggahan. */
async function sapu(dir: string, hari: number, dipakai: ReadonlySet<string> = new Set()) {
    const cutoff = Date.now() - hari * 24 * 60 * 60 * 1000;
    let deleted = 0, errors = 0;
    await Promise.all((await readdir(dir).catch(() => [])).filter((file) => !dipakai.has(file)).map(async (file) => {
        const filePath = path.join(dir, file);
        try {
            if ((await stat(filePath)).mtimeMs < cutoff) {
                await unlink(filePath);
                deleted++;
            }
        } catch {
            errors++;
        }
    }));
    return { deleted, errors };
}

export const GET = rute("foto", async (req) => {
    const gate = requireCronSecret(req);
    if (gate.response) return gate.response;
    // Bukti temuan dan pemeriksaan tidak ikut dihapus (Q592). Daftarnya tidak bergantung pada daftar bukti di bawah.
    const pengiriman = await sapu(DIR_FOTO_KIRIM, HARI_FOTO, await fotoBukti());
    // Foto keluhan yang belum ditutup dan bukti program toko adalah buktinya; gagal membaca daftarnya = tidak ada foto kunjungan yang dihapus.
    const [terbuka, program] = await Promise.all([db.select({ url: keluhan.fotoUrl }).from(keluhan).where(isNull(keluhan.ditutupPada)), fotoDisimpan()]);
    const bukti = new Set([...terbuka.map((k) => k.url), ...program].flatMap((url) => (url ? [path.basename(url)] : [])));
    const kunjungan = await sapu(UPLOAD_DIR, RETENTION_DAYS, bukti);
    return NextResponse.json({ ...kunjungan, retentionDays: RETENTION_DAYS, pengiriman: { ...pengiriman, retentionDays: HARI_FOTO } });
});
