/*
 * Tujuan: Kewajiban program per toko (owner Q1092, Q217, Q1018). GET = program yang boleh dilihat akun ini; ?lama=1 = yang sudah berakhir; ?id=&masa= = rincian; ?pilihan=1 = principal dan surat untuk membuat program;
 *   ?surat=&principal= = isian awal dari surat; ?salesCode&custCode&principle&date = program dan promo toko yang sedang dikunjungi.
 *   POST { bukti, kunjungan | kode } = kirim bukti; { baru } = buat program; { id, aksi: "peserta" | "hentikan" }; { putusan, terima, alasan, semula } = periksa bukti (semula = status yang dilihat pemeriksa).
 * Caller: app/(dashboard)/program-toko, visit/[custCode]/ProgramToko.tsx. Dependensi: lib/program-toko/{aturan,db}, lib/form-kontrol/toko-kunjungan (rute dan tanggal Sales), lib/pelanggan/db (daftarDivisi), lib/rbac/resolve.
 * Izin: IZIN_PT; dari kunjungan = rute Sales itu sendiri. Main Functions: GET, POST. Side Effects: lihat lib/program-toko/db. Tidak menulis Accurate dan tidak mengubah aturan promo.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { witaToday } from "@/lib/beranda";
import { kunciKunjungan, tokoDikunjungi } from "@/lib/form-kontrol/toko-kunjungan";
import { daftarDivisi } from "@/lib/pelanggan/db";
import { IZIN_PT_SEMUA, bacaKode, uraiProgram } from "@/lib/program-toko/aturan";
import * as pt from "@/lib/program-toko/db";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

/** `kode` membuat layar kunjungan menampilkan kalimatnya apa adanya (form-kontrol/lapangan kirimFk). */
const galat = (status: number, error: string) => NextResponse.json({ kode: "DITOLAK", error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, FOTO = /^\/api\/uploads\/form-kontrol\/[\w-]+\.jpg$/;
const TANPA_IZIN = "Akun Anda belum diberi izin program toko. Hubungi Admin.", KELOLA = "Membuat dan mengubah program hanya untuk yang diberi izin mengelola program toko.";

async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    return { perms: gate.perms as ReadonlySet<string>, session: gate.session, punya: IZIN_PT_SEMUA.some((k) => gate.perms.has(k)) };
}

export async function GET(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const q = new URL(req.url).searchParams, id = q.get("id"), surat = q.get("surat");
    try {
        if (q.has("custCode")) {
            const h = await tokoDikunjungi(g.session, g.perms, kunciKunjungan((x) => q.get(x)), false);
            if (!h.toko) return jawab(h);
            const hariIni = witaToday(), [rows, promo] = await Promise.all([pt.programToko(h.toko.kode, [h.toko.divisi], g.session.user.id, hariIni), pt.promoToko(h.toko, hariIni)]);
            return jawab({ rows, promo });
        }
        if (!g.punya) return galat(403, TANPA_IZIN);
        const a = await pt.akunProgram(g.session, g.perms);
        if (q.has("pilihan") || surat !== null) {
            if (!a.kelola) return galat(403, KELOLA);
            if (surat !== null) return jawab(await pt.isiSurat(surat, teks(q.get("principal"))));
            const [principal, daftar] = await Promise.all([daftarDivisi({ divisi: null, kode: null }), pt.suratPromo()]);
            return jawab({ principal, surat: daftar });
        }
        if (id === null) return jawab({ rows: await pt.daftarProgram(a, q.get("lama") === "1"), bisaKelola: a.kelola, bisaPeriksa: a.periksa });
        return ID.test(id) ? jawab(await pt.rincianProgram(id, q.get("masa"), a)) : galat(400, "Nomor program tidak valid.");
    } catch (e) { console.error("[program-toko] baca", sebabGalat(e)); return galat(500, "Program toko gagal dibaca."); }
}

export async function POST(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!b || typeof b !== "object") return galat(400, "Isian tidak terbaca.");
    const pelaku = { id: g.session.user.id, nama: g.session.user.name ?? g.session.user.id };
    try {
        const kunci = b.kunjungan ? kunciKunjungan((x) => (b.kunjungan as Record<string, unknown>)[x]) : null;
        if (!kunci && !g.punya) return galat(403, TANPA_IZIN);
        if (b.bukti !== undefined) {
            const x = (b.bukti ?? {}) as Record<string, unknown>, isi = { id: teks(x.id).toLowerCase(), programId: teks(x.programId).toLowerCase(), masa: typeof x.masa === "string" ? x.masa : null, fotoUrl: teks(x.fotoUrl), keterangan: teks(x.keterangan) };
            if (!ID.test(isi.id) || !ID.test(isi.programId)) return galat(400, "Bukti tidak terbaca. Muat ulang layar.");
            if (!FOTO.test(isi.fotoUrl)) return galat(400, "Ambil fotonya dulu.");
            if (!kunci) return (await pt.akunProgram(g.session, g.perms)).kelola ? jawab(await pt.kirimBukti(isi, { kode: teks(b.kode), divisi: null }, null, pelaku)) : galat(403, KELOLA);
            const h = await tokoDikunjungi(g.session, g.perms, kunci, true);
            return h.toko ? jawab(await pt.kirimBukti(isi, h.toko, kunci, pelaku)) : jawab(h);
        }
        const a = await pt.akunProgram(g.session, g.perms), id = teks(b.id);
        if (b.putusan !== undefined) return !ID.test(teks(b.putusan)) || typeof b.terima !== "boolean" ? galat(400, "Pilih terima atau tolak.") : jawab(await pt.putusBukti(teks(b.putusan), b.terima, teks(b.alasan), a, typeof b.semula === "string" ? b.semula : undefined));
        if (!a.kelola) return galat(403, KELOLA);
        if (b.baru !== undefined) { const u = uraiProgram(b.baru); return "error" in u ? galat(400, u.error) : jawab(await pt.buatProgram(u.isi, a)); }
        if (!ID.test(id)) return galat(400, "Tindakan tidak dikenal.");
        if (b.aksi === "hentikan") return jawab(await pt.hentikanProgram(id, teks(b.alasan), a));
        const tambah = bacaKode(b.tambah), keluar = Array.isArray(b.keluar) ? b.keluar.map(teks).filter(Boolean) : [];
        return b.aksi === "peserta" && (tambah.length || keluar.length) ? jawab(await pt.ubahPeserta(id, tambah, keluar, a)) : galat(400, "Isi kode tokonya.");
    } catch (e) { console.error("[program-toko] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
