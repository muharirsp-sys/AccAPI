/*
 * Tujuan: Alur toko NKA (owner Q1154). GET = daftar jaringan toko; ?akun=<id> = satu jaringan; ?peluang=<id>, ?faktur=<titik>, ?riwayat=<urusan>; ?pilihan=1 dan ?principal=&barang= untuk isian.
 *   POST { akun } | { titik } | { ubahTitik } | { hubungkan } | { hubungan } | { urusan } | { ubahUrusan } | { cek }.
 * Caller: app/(dashboard)/nka. Dependensi: lib/nka/{aturan,db}, lib/rbac/resolve. Izin: IZIN_NKA; server memeriksa ulang tiap tindakan.
 * Main Functions: GET, POST. Side Effects: lihat lib/nka/db.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { AKSI_HUBUNGAN, AKSI_URUSAN, ID, teks, uraiAkun, uraiTitik, uraiUrusan, type AksiHubungan, type AksiUrusan } from "@/lib/nka/aturan";
import { akunNka, cariBarang, daftarAkun, fakturTitik, hubungkan, peluangListing, pilihanNka, putusHubungan, rincianAkun, riwayatUrusan, simpanAkun, simpanCek, simpanTitik, simpanUrusan, ubahTitik, ubahUrusan } from "@/lib/nka/db";
import { daftarDivisi } from "@/lib/pelanggan/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const id = (v: unknown) => { const t = teks(v).toLowerCase(); return ID.test(t) ? t : ""; };
const TIDAK_DIKENAL = () => galat(400, "Tindakan tidak dikenal.");

async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const a = await akunNka(gate.session, gate.perms);
    return a ? { a } : { response: galat(403, "Akun Anda belum diberi izin toko NKA. Hubungi Admin.") };
}

export async function GET(req: Request) {
    try {
        const { response, a } = await masuk(req);
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday(), ada = (k: string) => q.has(k), hak = { kelola: a.kelola, sahkan: a.sahkan, cek: a.cek };
        for (const k of ["akun", "peluang", "faktur", "riwayat"]) if (ada(k) && !id(q.get(k))) return galat(400, "Alamatnya tidak dikenal.");
        if (ada("akun")) return jawab({ ...await rincianAkun(id(q.get("akun")), a, hariIni), hak, principal: a.cek ? await daftarDivisi({ divisi: a.divisi, kode: null }) : [] });
        if (ada("peluang")) return jawab(await peluangListing(id(q.get("peluang")), a, hariIni));
        if (ada("faktur")) return jawab({ rows: await fakturTitik(id(q.get("faktur")), a, hariIni) });
        if (ada("riwayat")) return jawab(await riwayatUrusan(id(q.get("riwayat")), a));
        if (ada("pilihan") || ada("barang")) {
            if (!a.kelola) return galat(403, "Mengatur toko NKA hanya untuk pengelola NKA.");
            if (ada("pilihan")) return jawab(await pilihanNka());
            const cari = teks(q.get("barang"), 80);
            return jawab({ rows: cari.length < 3 ? [] : await cariBarang(teks(q.get("principal"), 80).toUpperCase(), cari) });
        }
        return jawab({ ...await daftarAkun(a, hariIni), hak });
    } catch (e) { console.error("[nka] baca", sebabGalat(e)); return galat(500, "Data toko NKA gagal dibaca."); }
}

export async function POST(req: Request) {
    try {
        const { response, a } = await masuk(req);
        if (response) return response;
        const b = await req.json().catch(() => null) as Obj | null, hariIni = witaToday(), isi = (k: string) => (b?.[k] && typeof b[k] === "object" ? b[k] as Obj : null);
        if (!b || typeof b !== "object") return galat(400, "Isian tidak terbaca.");
        const cek = isi("cek"), hub = isi("hubungan");
        if (cek) return a.cek ? jawab(await simpanCek(cek, a, hariIni)) : galat(403, "Mengecek outlet hanya untuk yang diberi izin mengecek.");
        // Mengesahkan dan melepas punya izinnya masing-masing (lib/nka/aturan periksaHubungan).
        if (hub) return Array.isArray(hub.ids) && hub.ids.every(id) && AKSI_HUBUNGAN.includes(teks(hub.aksi)) ? jawab(await putusHubungan(hub.ids.map(id), hub.aksi as AksiHubungan, hub.alasan, a)) : TIDAK_DIKENAL();
        if (!a.kelola) return galat(403, "Mengatur toko NKA hanya untuk pengelola NKA.");
        const akun = isi("akun"), titik = isi("titik"), ubah = isi("ubahTitik"), sambung = isi("hubungkan"), urusan = isi("urusan"), ganti = isi("ubahUrusan");
        if (akun) { const u = uraiAkun(akun); return "error" in u ? galat(400, u.error) : jawab(await simpanAkun(u.isi, akun.semula, a)); }
        if (titik) { const u = uraiTitik(titik); return "error" in u ? galat(400, u.error) : jawab(await simpanTitik(u.isi, a)); }
        if (ubah && id(ubah.id)) return jawab(await ubahTitik(id(ubah.id), { nama: ubah.nama, alamat: ubah.alamat, semula: ubah.semula, tutup: ubah.tutup === true, alasan: ubah.alasan }, a));
        if (sambung && id(sambung.titikId)) {
            const kodeToko = teks(sambung.kodeToko, 60).toUpperCase(), gudangId = id(sambung.gudangId);
            return kodeToko ? jawab(await hubungkan(id(sambung.titikId), { kodeToko }, a)) : gudangId ? jawab(await hubungkan(id(sambung.titikId), { gudangId }, a)) : galat(400, "Pilih kode Accurate atau gudangnya.");
        }
        if (urusan) { const u = uraiUrusan(urusan, hariIni); return "error" in u ? galat(400, u.error) : jawab(await simpanUrusan(u.isi, a)); }
        if (ganti && id(ganti.id) && AKSI_URUSAN.includes(teks(ganti.aksi))) return jawab(await ubahUrusan(id(ganti.id), ganti.aksi as AksiUrusan, ganti, teks(ganti.versi), a, hariIni));
        return TIDAK_DIKENAL();
    } catch (e) { console.error("[nka] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
