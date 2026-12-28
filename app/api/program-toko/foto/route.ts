/*
 * Tujuan: Foto bukti program toko. GET ?id=<bukti> = tampilkan ke yang boleh melihat programnya atau yang mengirimnya; POST berkas = unggah dari kantor (foto kiriman toko atau Sales).
 * Caller: app/(dashboard)/program-toko. Dependensi: lib/program-toko/db, lib/form-kontrol/uploads, lib/rbac/resolve. Izin: IZIN_PT; mengunggah = program_toko.kelola.
 * Main Functions: GET, POST. Side Effects: baca/tulis berkas di UPLOAD_DIR. Foto bukti disimpan sampai 400 hari sesudah programnya berakhir (api/cron/cleanup-uploads).
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { bacaFoto, simpanFotoKantor } from "@/lib/form-kontrol/uploads";
import { akunProgram, fotoBukti } from "@/lib/program-toko/db";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const galat = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req), id = new URL(req.url).searchParams.get("id") ?? "";
        if (gate.response) return gate.response;
        const url = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? await fotoBukti(id, await akunProgram(gate.session, gate.perms)) : null, isi = url && await bacaFoto(url);
        return isi ? new NextResponse(new Uint8Array(isi), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" } }) : galat(404, "Foto tidak ada, atau bukan di divisi yang boleh Anda lihat.");
    } catch (e) { console.error("[program-toko] foto", sebabGalat(e)); return galat(500, "Foto gagal dibaca."); }
}

export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        if (!(await akunProgram(gate.session, gate.perms)).kelola) return galat(403, "Mengunggah bukti dari kantor hanya untuk yang diberi izin mengelola program toko.");
        const h = await simpanFotoKantor((await req.formData()).get("file"));
        return "error" in h ? galat(400, h.error) : NextResponse.json(h);
    } catch (e) { console.error("[program-toko] unggah foto", sebabGalat(e)); return galat(500, "Foto belum tersimpan. Coba lagi."); }
}
