/*
 * Tujuan: Foto keluhan. GET ?id=<keluhan> = tampilkan ke yang boleh melihat keluhannya; POST berkas = unggah dari kantor (foto dari pesan toko), dikecilkan seperti foto kunjungan.
 * Caller: app/(dashboard)/keluhan. Dependensi: lib/keluhan/{aturan,db}, lib/form-kontrol/uploads, lib/rbac/resolve. Izin: IZIN_KELUHAN dan hak akun atas keluhannya.
 * Main Functions: GET, POST. Side Effects: baca/tulis berkas di UPLOAD_DIR. Foto keluhan yang masih terbuka tidak ikut dihapus api/cron/cleanup-uploads.
 */
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { UPLOAD_DIR, fotoTerbaca, olahFoto } from "@/lib/form-kontrol/uploads";
import { IZIN_KELUHAN } from "@/lib/keluhan/aturan";
import { akunKeluhan, fotoKeluhan } from "@/lib/keluhan/db";
import { sebabGalat } from "@/lib/sebab-galat";

const MAKS = 6 * 1024 * 1024;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    return IZIN_KELUHAN.some((k) => gate.perms.has(k)) ? { akun: await akunKeluhan(gate.session, gate.perms) } : { response: galat(403, "Akun Anda belum diberi izin keluhan pelanggan. Hubungi Admin.") };
}

export async function GET(req: Request) {
    try {
        const g = await masuk(req), id = new URL(req.url).searchParams.get("id") ?? "";
        if (g.response) return g.response;
        const url = /^[0-9a-f-]{36}$/i.test(id) ? await fotoKeluhan(id, g.akun) : null;
        const isi = url && await readFile(path.join(UPLOAD_DIR, path.basename(url))).catch((e: { code?: string }) => { if (e.code === "ENOENT") return null; throw e; });
        return isi ? new NextResponse(new Uint8Array(isi), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" } }) : galat(404, "Foto tidak ada, atau sudah dihapus karena lebih dari 90 hari.");
    } catch (e) { console.error("[keluhan] foto", sebabGalat(e)); return galat(500, "Foto gagal dibaca."); }
}

export async function POST(req: Request) {
    try {
        const g = await masuk(req);
        if (g.response) return g.response;
        if (g.akun.catat.divisi?.length === 0) return galat(403, "Akun Anda belum bisa mencatat keluhan.");
        const file = (await req.formData()).get("file");
        if (!(file instanceof File) || !file.type.startsWith("image/")) return galat(400, "Pilih berkas foto.");
        if (file.size > MAKS) return galat(400, "Ukuran foto paling besar 6 MB.");
        const masukan = Buffer.from(await file.arrayBuffer()), foto = await olahFoto(masukan).catch(async (e) => { if (await fotoTerbaca(masukan)) throw e; return null; });
        if (!foto) return galat(400, "Foto tidak bisa dibaca. Pilih foto lain.");
        const nama = `${randomUUID()}.jpg`;
        await mkdir(UPLOAD_DIR, { recursive: true });
        await writeFile(path.join(UPLOAD_DIR, nama), foto, { flag: "wx" });
        return NextResponse.json({ url: `/api/uploads/form-kontrol/${nama}` });
    } catch (e) { console.error("[keluhan] unggah foto", sebabGalat(e)); return galat(500, "Foto belum tersimpan. Coba lagi."); }
}
