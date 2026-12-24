/*
 * Tujuan: Bukti dari toko (Q182, Q186): hasil kirim satu nota, atau pengambilan barang retur satu SRB, beserta fotonya. Aman dikirim ulang dari ponsel yang sempat luring.
 *   POST multipart { data: JSON { jenis: "nota" | "srb", kiriman, ... }, foto? }.
 * Caller: app/(dashboard)/pengiriman/jalan (antrean ponsel), app/(dashboard)/pengiriman/[id] (petugas mencatatkan). Dependensi: lib/pengiriman/{aturan,db,foto}, lib/retur/{aturan,db}, lib/kasir/bukti.
 * Izin: pengiriman.driver untuk perjalanannya sendiri, atau pengiriman.atur. Main Functions: POST. Side Effects: berkas foto privat, kirim_nota, kirim_barang, srb_ambil, jejak audit.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { witaToday } from "@/lib/beranda";
import { BadanTerlaluBesar, bacaBadanTerbatas } from "@/lib/kasir/bukti";
import { IZIN_JALAN, fotoWajib, titik, uraiHasil } from "@/lib/pengiriman/aturan";
import { catatHasil } from "@/lib/pengiriman/db";
import { MAKS_FOTO, hapusFoto, simpanFoto } from "@/lib/pengiriman/foto";
import { uraiAmbil } from "@/lib/retur/aturan";
import { ambilRetur } from "@/lib/retur/db";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const galat = (status: number, error: string, kode = "DITOLAK") => NextResponse.json({ ok: false, kode, error }, { status });
export async function POST(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    const izin = gate.perms as ReadonlySet<string>, a = { id: gate.session.user.id, nama: gate.session.user.name ?? gate.session.user.id, izin };
    if (!IZIN_JALAN.some((k) => izin.has(k))) return galat(403, "Akun Anda belum diberi izin Driver. Hubungi Admin.");
    let foto: string | null = null;
    try {
        const isi = await bacaBadanTerbatas(req, MAKS_FOTO + 200_000);
        const fd = await new Response(isi as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData().catch(() => null), mentah = fd?.get("data"), berkas = fd?.get("foto");
        let x: Record<string, unknown> | null = null;
        try { x = typeof mentah === "string" ? JSON.parse(mentah) as Record<string, unknown> : null; } catch { /* ditolak di bawah */ }
        if (!x || typeof x !== "object") return galat(400, "Laporan tidak terbaca. Muat ulang layar.");
        const nota = x.jenis === "srb" ? null : uraiHasil(x), ambil = x.jenis === "srb" ? uraiAmbil(x) : null, salah = [nota, ambil].find((v) => v && "error" in v) as { error: string } | undefined;
        if (salah) return galat(400, salah.error, "ISIAN_SALAH");
        const ada = berkas instanceof File && berkas.size > 0;
        if (!ada && (ambil || (nota && "isi" in nota && fotoWajib(nota.isi)))) return galat(400, ambil ? "Foto barang retur wajib." : "Foto bukti wajib.", "FOTO_WAJIB");
        if (ada) {
            foto = await simpanFoto(Buffer.from(await berkas.arrayBuffer()), typeof x.judul === "string" ? x.judul.slice(0, 60) : "Pengiriman", a.nama, typeof x.pada === "string" ? x.pada : null, titik(x.lat, x.lng));
            if (!foto) return galat(400, "Foto tidak bisa dibaca. Ambil ulang fotonya.", "FOTO_RUSAK");
        }
        const h = nota && "isi" in nota ? await catatHasil(nota.isi, foto, a) : await ambilRetur((ambil as { isi: Parameters<typeof ambilRetur>[0] }).isi, foto!, a, witaToday());
        // Ditolak atau kiriman ulang: foto yang baru diunggah tidak terikat ke catatan mana pun.
        if ("galat" in h || h.ulang) await hapusFoto(foto);
        return "galat" in h ? galat(h.galat.status, h.galat.error, h.galat.kode) : NextResponse.json({ ok: true, ...h });
    } catch (e) {
        if (e instanceof BadanTerlaluBesar) return galat(413, "Foto terlalu besar. Ambil ulang fotonya.", "TERLALU_BESAR");
        // Fotonya sengaja tidak dihapus: bila galat terjadi sesudah tersimpan, catatannya memakai foto ini. Yang yatim disapu bersama foto lama.
        console.error("[pengiriman] hasil", sebabGalat(e));
        return galat(500, "Belum tersimpan. Coba lagi.", "GAGAL");
    }
}
