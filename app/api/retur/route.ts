/*
 * Tujuan: Pusat retur (owner Q983, Q1077-Q1079, Q106). GET = permintaan yang menunggu, SRB, dan izin akun ini; ?telusur=<id permintaan> = bahan mencari faktur asal; ?jumlah=1 = angka Beranda.
 *   POST { aksi: terbit | batal | tutup | perpanjang | periksa | catat_accurate, ... }. Putusan per barang tetap di /api/form-kontrol/retur.
 * Caller: app/(dashboard)/retur, form-kontrol/PutusanRetur.tsx. Dependensi: lib/retur/{aturan,db}, lib/form-kontrol (cakupan), lib/rbac/resolve.
 * Izin: terbit, ubah, dan catat = form_kontrol.manage dengan cakupan semua divisi; periksa = pengiriman.gudang/atur. Akun Form Kontrol terbatas hanya melihat Sales dalam cakupannya (retur dikunci per divisi).
 * Main Functions: GET, POST. Side Effects: tulis srb, srb_ambil, retur_kunjungan.srb_id, jejak audit. Tidak memanggil dan tidak mengubah Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { witaToday } from "@/lib/beranda";
import type { GalatOrder } from "@/lib/order-cabang";
import { IZIN_KIRIM } from "@/lib/pengiriman/aturan";
import { IZIN_RETUR, type HasilPeriksaRetur } from "@/lib/retur/aturan";
import * as retur from "@/lib/retur/db";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const galat = (status: number, error: string, kode = "DITOLAK") => NextResponse.json({ ok: false, kode, error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: GalatOrder }).galat; return g ? galat(g.status, g.error, g.kode) : NextResponse.json({ ok: true, ...h }); };
async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const izin = gate.perms as ReadonlySet<string>;
    if (!IZIN_RETUR.some((k) => izin.has(k))) return { response: galat(403, "Akun Anda belum diberi izin melihat retur. Hubungi Admin.") };
    const kelola = izin.has("form_kontrol.manage"), kode = kelola ? (await resolveScope(gate.session)).allowedSalesCodes : [];
    const petugas = [IZIN_KIRIM.lihat, IZIN_KIRIM.atur, IZIN_KIRIM.gudang].some((k) => izin.has(k)), u = gate.session.user;
    // Petugas pengiriman dan gudang bekerja lintas divisi, jadi melihat semua SRB; permintaan yang belum disetujui tetap mengikuti cakupan Form Kontrol.
    return { a: { id: u.id, nama: u.name ?? u.id, izin }, kode, srbKode: petugas ? null : kode, admin: kelola && kode === null, gudang: izin.has(IZIN_KIRIM.gudang) || izin.has(IZIN_KIRIM.atur) };
}

export async function GET(req: Request) {
    try {
        const g = await masuk(req);
        if (g.response) return g.response;
        const telusur = new URL(req.url).searchParams.get("telusur"), hariIni = witaToday();
        if (new URL(req.url).searchParams.get("jumlah") !== null) return jawab({ jumlah: await retur.hitungRetur(g.admin, g.gudang) });
        if (telusur !== null) return jawab(await retur.telusurRetur(telusur, g.kode, hariIni));
        const [antrean, srb] = await Promise.all([retur.antreanRetur(g.kode), retur.daftarSrb(g.srbKode, hariIni)]);
        return jawab({ hariIni, boleh: { admin: g.admin, gudang: g.gudang }, antrean, srb });
    } catch (e) { console.error("[retur] baca", sebabGalat(e)); return galat(500, "Data retur gagal dibaca.", "GAGAL"); }
}

const teks = (v: unknown) => (typeof v === "string" ? v : "");
export async function POST(req: Request) {
    try {
        const g = await masuk(req);
        if (g.response) return g.response;
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, aksi = teks(b?.aksi), id = Number.isSafeInteger(b?.id) ? b!.id as number : 0, hariIni = witaToday();
        if (!b || !["terbit", "batal", "tutup", "perpanjang", "periksa", "catat_accurate"].includes(aksi)) return galat(400, "Tindakan tidak dikenal.");
        if (aksi === "periksa" ? !g.gudang : !g.admin) return galat(403, aksi === "periksa" ? "Pemeriksaan barang retur hanya oleh Gudang." : "SRB hanya dikelola Admin yang memegang semua divisi.");
        if (aksi === "periksa") return jawab(await retur.periksaAmbil(id, { hasil: teks(b.hasil) as HasilPeriksaRetur, jumlah: typeof b.jumlah === "number" ? b.jumlah : NaN, catatan: teks(b.catatan) }, g.a));
        if (aksi === "terbit") return jawab(await retur.terbitSrb(Array.isArray(b.retur) ? b.retur.filter((x): x is string => typeof x === "string") : [], teks(b.sampai) || null, g.a, hariIni));
        if (aksi === "catat_accurate") return jawab(await retur.catatReturAccurate(id, teks(b.nomor), teks(b.keputusan), g.a));
        return jawab(await retur.ubahSrb(id, { aksi: aksi as "batal" | "tutup" | "perpanjang", alasan: teks(b.alasan), sampai: teks(b.sampai) }, g.a, hariIni));
    } catch (e) { console.error("[retur]", sebabGalat(e)); return galat(500, "Belum tersimpan. Coba lagi.", "GAGAL"); }
}
