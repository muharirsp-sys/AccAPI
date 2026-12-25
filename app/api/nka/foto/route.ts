/*
 * Tujuan: Foto cek outlet NKA (owner Q1154). GET ?sumber=cek|kunjungan&id=&butir= = tampilkan ke yang boleh melihat principalnya; POST berkas + outlet + lokasi = unggah dari ponsel petugas, dengan cap nama, waktu, dan lokasi.
 * Caller: app/(dashboard)/nka. Dependensi: lib/nka/db, lib/form-kontrol/uploads, lib/rbac/resolve. Izin: melihat = IZIN_NKA menurut divisi; mengunggah = nka.cek.
 * Main Functions: GET, POST. Side Effects: baca/tulis berkas di UPLOAD_DIR. Disimpan 90 hari seperti foto kunjungan (api/cron/cleanup-uploads).
 */
import { NextResponse } from "next/server";
import { bacaFoto, labelWaktu, simpanFotoKantor } from "@/lib/form-kontrol/uploads";
import { teks } from "@/lib/nka/aturan";
import { akunNka, fotoCek } from "@/lib/nka/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const galat = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req), q = new URL(req.url).searchParams;
        if (gate.response) return gate.response;
        const a = await akunNka(gate.session, gate.perms), url = a && await fotoCek(teks(q.get("sumber")), teks(q.get("id")), teks(q.get("butir")), a), isi = url && await bacaFoto(url);
        return isi ? new NextResponse(new Uint8Array(isi), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" } }) : galat(404, "Foto tidak ada, sudah lewat 90 hari, atau bukan di divisi yang boleh Anda lihat.");
    } catch (e) { console.error("[nka] foto", sebabGalat(e)); return galat(500, "Foto gagal dibaca."); }
}

export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = await akunNka(gate.session, gate.perms);
        if (!a?.cek) return galat(403, "Mengunggah foto outlet hanya untuk yang diberi izin mengecek.");
        const f = await req.formData(), [lat, lng] = ["lat", "lng"].map((k) => Number(teks(f.get(k)) || NaN)), lokasi = Number.isFinite(lat) && Number.isFinite(lng) ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : "Lokasi tidak terbaca";
        const h = await simpanFotoKantor(f.get("file"), [`${a.nama} | ${teks(f.get("outlet"), 120) || "Outlet"}`, `${labelWaktu("Asia/Makassar")} WITA | ${lokasi}`]);
        return "error" in h ? galat(400, h.error) : NextResponse.json(h);
    } catch (e) { console.error("[nka] unggah foto", sebabGalat(e)); return galat(500, "Foto belum tersimpan. Coba lagi."); }
}
