/*
 * Tujuan: Pelanggan 360 (P1.6, owner Q10, Q63-Q67, Q1159-Q1162). GET = izin, divisi, dan tanggal data; ?q= cari toko; ?no= satu toko; ?daftar=<divisi> yang perlu ditindaklanjuti;
 *   ?grup=1 kelompok toko; ?hasil=1 hasil peluang; ?principal=1 pilihan principal untuk usulan. POST { aksi, ... } = satu tindakan.
 * Caller: app/(dashboard)/pelanggan. Dependensi: lib/pelanggan/{aturan,db}, lib/program-toko/db, lib/form-kontrol/peluang-db, lib/rbac/resolve. Izin: IZIN_PEL; divisi menurut cakupanPelanggan.
 * Main Functions: GET, POST. Side Effects: tulis toko_grup, toko_catatan, peluang_jual (usulan), dan jejak audit. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { witaToday } from "@/lib/beranda";
import { writeKontrolAudit } from "@/lib/form-kontrol/db";
import { hasilPeluang } from "@/lib/form-kontrol/peluang-db";
import { IZIN_PEL, IZIN_PEL_SEMUA } from "@/lib/pelanggan/aturan";
import * as pel from "@/lib/pelanggan/db";
import { programToko } from "@/lib/program-toko/db";
import type { GalatOrder } from "@/lib/order-cabang";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const galat = (status: number, error: string, kode = "DITOLAK") => NextResponse.json({ ok: false, kode, error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: GalatOrder }).galat; return g ? galat(g.status, g.error, g.kode) : NextResponse.json({ ok: true, ...h }); };
const SEMUA: pel.Cakupan = { divisi: null, kode: null };

async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    if (!IZIN_PEL_SEMUA.some((k) => gate.perms.has(k))) return { response: galat(403, "Akun Anda belum diberi izin Pelanggan 360. Hubungi Admin.") };
    const u = gate.session.user;
    return { perms: gate.perms as ReadonlySet<string>, session: gate.session, aktor: { id: u.id, nama: u.name ?? u.id } };
}

export async function GET(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const q = new URL(req.url).searchParams, hariIni = witaToday();
    try {
        if (q.get("grup") !== null) return g.perms.has(IZIN_PEL.sahkan) ? jawab(await pel.daftarGrup()) : galat(403, "Anda belum diberi izin menyetujui kelompok toko.");
        if (q.get("hasil") !== null) return g.perms.has(IZIN_PEL.semua) ? jawab(await hasilPeluang(hariIni)) : galat(403, "Hasil peluang hanya untuk yang punya izin semua divisi.");
        const c = await pel.cakupanPelanggan(g.session, g.perms), cari = q.get("q"), no = q.get("no"), daftar = q.get("daftar");
        if (q.get("principal") !== null) return jawab({ rows: (await pel.daftarDivisi(SEMUA)).filter((d) => !c.divisi?.includes(d)) }); // principal lain, bukan tugasnya sendiri
        if (cari !== null) return jawab({ rows: await pel.cariToko(cari, c) });
        if (no !== null) {
            const h = await pel.bacaToko(no, c, hariIni, g.aktor);
            // Program hanya dari divisi yang tampil di halaman ini, termasuk yang berakhir 90 hari terakhir. Gagal dibaca = null; halamannya tetap tampil.
            return jawab("galat" in h ? h : { ...h, program: await programToko(h.toko.kodeToko, [...new Set(h.toko.anggota.map((a) => a.divisi))], g.aktor.id, hariIni, 90).catch((e) => { console.error("[pelanggan] program", sebabGalat(e)); return null; }) });
        }
        if (daftar !== null) return jawab(await pel.tindakLanjut(daftar, c, hariIni));
        const [divisi, sampai] = await Promise.all([pel.daftarDivisi(c), pel.sampaiData(hariIni)]);
        return jawab({ izin: IZIN_PEL_SEMUA.filter((k) => g.perms.has(k)), divisi, sampai });
    } catch (e) { console.error("[pelanggan] baca", sebabGalat(e)); return galat(500, "Data pelanggan gagal dibaca.", "GAGAL"); }
}

const teks = (v: unknown) => (typeof v === "string" ? v : "");
export async function POST(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null, aksi = teks(b?.aksi), sahkan = g.perms.has(IZIN_PEL.sahkan);
    const id = typeof b?.id === "number" && Number.isSafeInteger(b.id) ? b.id : 0;
    if (!b || !["catatan_tambah", "catatan_tarik", "peluang_usul", "grup_putus", "grup_cocok"].includes(aksi)) return galat(400, "Tindakan tidak dikenal.");
    if (aksi.startsWith("grup_") && !sahkan) return galat(403, "Anda belum diberi izin menyetujui kelompok toko.");
    try {
        // Kelompok toko: jejaknya ditulis bersama putusannya (lib/pelanggan/db). Di sini datanya sudah tersimpan dan barisnya sendiri menyimpan siapa dan kapan,
        // jadi jejak tambahan yang gagal hanya masuk log, bukan dilaporkan sebagai "belum tersimpan".
        const catat = async (h: object, apa: string, isi: object) => {
            if (!("galat" in h)) await writeKontrolAudit(aksi === "peluang_usul" ? "peluang_jual" : "toko_catatan", apa, aksi, g.aktor.id, g.aktor.nama, isi).catch((e) => console.error("[pelanggan] jejak audit gagal", aksi, apa, sebabGalat(e)));
            return jawab(h);
        };
        if (aksi === "grup_cocok") return jawab(await pel.sahkanCocok(typeof b.jumlah === "number" ? b.jumlah : -1, g.aktor));
        if (aksi === "grup_putus") {
            const toko = (Array.isArray(b.toko) ? b.toko : []).flatMap((t: { kode?: unknown; nama?: unknown } | null) => (typeof t?.kode === "string" && Array.isArray(t.nama) && t.nama.every((n) => typeof n === "string") ? [{ kode: t.kode, nama: t.nama as string[] }] : []));
            return jawab(await pel.putusGrup({ toko, keputusan: teks(b.keputusan), catatan: teks(b.catatan) }, g.aktor));
        }
        if (aksi === "catatan_tarik") return catat(await pel.tarikCatatan(id, sahkan, g.aktor), String(id), {});
        const no = teks(b.no).trim(), c = await pel.cakupanPelanggan(g.session, g.perms);
        if (aksi === "catatan_tambah") { const h = await pel.tambahCatatan({ no, jenis: teks(b.jenis), isi: teks(b.isi), sumber: teks(b.sumber) }, c, g.aktor); return catat(h, no, { jenis: b.jenis, ...h }); }
        // Jawabannya sama walau toko dan principal itu sudah ada di daftar; yang membedakan hanya jejak audit.
        const h = await pel.usulPeluang({ no, principle: teks(b.principle), alasan: teks(b.alasan) }, c, g.aktor, witaToday());
        return catat("galat" in h ? h : {}, no, { principle: b.principle, ...h });
    } catch (e) { console.error("[pelanggan] tulis", aksi, sebabGalat(e)); return galat(500, "Perubahan belum tersimpan. Coba lagi.", "GAGAL"); }
}
