import { NextResponse } from "next/server";
import { readdir, stat, unlink } from "fs/promises";
import path from "path";
import { UPLOAD_DIR } from "@/lib/form-kontrol/uploads";
import { DIR_FOTO_KIRIM, HARI_FOTO } from "@/lib/pengiriman/foto";
import { requireCronSecret } from "@/lib/api-security";

// ponytail: 90-day retention, turunkan jika disk mepet
const RETENTION_DAYS = 90;

/** Hapus berkas yang lebih tua dari `hari`. Folder yang belum ada = belum ada unggahan. */
async function sapu(dir: string, hari: number) {
    const cutoff = Date.now() - hari * 24 * 60 * 60 * 1000;
    let deleted = 0, errors = 0;
    await Promise.all((await readdir(dir).catch(() => [])).map(async (file) => {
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

export async function GET(req: Request) {
    const gate = requireCronSecret(req);
    if (gate.response) return gate.response;
    const [kunjungan, pengiriman] = await Promise.all([sapu(UPLOAD_DIR, RETENTION_DAYS), sapu(DIR_FOTO_KIRIM, HARI_FOTO)]);
    return NextResponse.json({ ...kunjungan, retentionDays: RETENTION_DAYS, pengiriman: { ...pengiriman, retentionDays: HARI_FOTO } });
}
