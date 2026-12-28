/*
 * Tujuan: Foto atau pindaian formulir manual (owner 23 Des 2026; Q1144). POST multipart { nomor, file } menyimpan; GET ?nomor= menampilkan.
 * Caller: app/(dashboard)/pemulihan/Pemulihan.tsx. Dependensi: lib/form-kontrol/uploads (olahFoto), lib/pemulihan/db (fotoDokumen, simpanFoto).
 * Izin: POST pemulihan.isi; GET salah satu kunci pemulihan. Main Functions: GET, POST.
 * Side Effects: tulis/baca berkas di data/private/pemulihan (tidak pernah dihapus; foto lama tetap ada bila diganti), UPDATE dokumen_manual.foto.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { olahFoto } from "@/lib/form-kontrol/uploads";
import { fotoDokumen, simpanFoto } from "@/lib/pemulihan/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { jawabGalat } from "@/lib/order-cabang";
import { sebabGalat } from "@/lib/sebab-galat";

const DIR = path.join(process.cwd(), "data", "private", "pemulihan");
const MAKS = 8 * 1024 * 1024;

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!["pemulihan.isi", "pemulihan.periksa", "pemulihan.kelola"].some((k) => gate.perms.has(k))) return new NextResponse("Forbidden", { status: 403 });
    const foto = await fotoDokumen(new URL(req.url).searchParams.get("nomor") ?? "");
    const isi = foto && /^[\w-]+\.jpg$/.test(foto) ? await readFile(path.join(DIR, foto)).catch(() => null) : null;
    return isi ? new NextResponse(new Uint8Array(isi), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" } }) : new NextResponse("Not found", { status: 404 });
}

export async function POST(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!gate.perms.has("pemulihan.isi")) return jawabGalat({ status: 403, kode: "FORBIDDEN", error: "Akun Anda belum diberi izin mencatat formulir." });
    try {
        const fd = await req.formData(), file = fd.get("file"), nomor = String(fd.get("nomor") ?? "");
        if (!(file instanceof File) || !file.type.startsWith("image/") || file.size > MAKS) return jawabGalat({ status: 400, kode: "FOTO_TIDAK_VALID", error: "Unggah foto formulir (gambar, paling besar 8 MB)." });
        const jpg = await olahFoto(Buffer.from(await file.arrayBuffer())).catch(() => null);
        if (!jpg) return jawabGalat({ status: 400, kode: "FOTO_TIDAK_VALID", error: "Foto tidak terbaca. Ambil ulang." });
        const nama = `${randomUUID()}.jpg`;
        await mkdir(DIR, { recursive: true });
        await writeFile(path.join(DIR, nama), jpg);
        const h = await simpanFoto(nomor, nama, { id: gate.session.user.id, nama: gate.session.user.name ?? gate.session.user.id });
        return "galat" in h ? jawabGalat(h.galat) : NextResponse.json({ success: true });
    } catch (e) {
        console.error("[pemulihan foto]", sebabGalat(e));
        return NextResponse.json({ error: "Foto belum tersimpan." }, { status: 500 });
    }
}
