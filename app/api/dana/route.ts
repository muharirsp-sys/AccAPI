/*
 * Tujuan: Dana Marketing (owner Q241-Q247). GET ?bagian=ringkas|rincian|dokumen|pindah|pilihan, ?jumlah=1 untuk Beranda. POST { aksi, ... }.
 * Caller: app/(dashboard)/dana-marketing, app/(dashboard)/page.tsx (ubin). Dependensi: lib/dana/*, lib/rbac/resolve. Izin: IZIN_DANA; tiap tindakan diperiksa di sini dan di lib/dana/db.
 * Main Functions: GET, POST. Side Effects: lihat lib/dana/db. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { akunDana, batalLaporan, batalMutasi, catatMutasi, izinkanBayar, mintaPindah, pilihSumber, putusPindah, simpanLaporan, simpanSumber, type Aktor } from "@/lib/dana/db";
import { JENIS_DOKUMEN, daftarDana, daftarPindah, dokumenDana, jumlahTugasDana, pilihanDana, rincianDana } from "@/lib/dana/lihat";
import { id, teks } from "@/lib/gudang/aturan";
import { IZIN_PROFIL } from "@/lib/profil-principal/aturan";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const angka = (v: string | null, min: number, maks: number) => { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) && n >= min && n <= maks ? n : null; };

type Masuk = { response: Response; a?: undefined; izin?: undefined } | { response?: undefined; a: Aktor; izin: ReadonlySet<string> };
async function masuk(req: Request): Promise<Masuk> {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const a = akunDana(gate.session, gate.perms);
    return a ? { a, izin: gate.perms } : { response: galat(403, "Akun Anda belum diberi izin Dana Marketing. Hubungi Admin.") };
}

export async function GET(req: Request) {
    try {
        const { response, a, izin } = await masuk(req);
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday();
        if (q.get("jumlah") === "1") return jawab(await jumlahTugasDana(hariIni));
        switch (q.get("bagian") ?? "ringkas") {
            case "ringkas": return jawab({ ...await daftarDana(hariIni), hariIni, hak: { catat: a.catat, setuju: a.setuju, id: a.id } });
            case "rincian": { const r = id(q.get("id")) ? await rincianDana(id(q.get("id")), hariIni) : null; return r ? jawab(r) : galat(404, "Sumber dananya tidak ditemukan. Muat ulang layar."); }
            case "dokumen": { const j = q.get("jenis") ?? "off"; return Object.hasOwn(JENIS_DOKUMEN, j) ? jawab(await dokumenDana(j as keyof typeof JENIS_DOKUMEN, hariIni, { principal: teks(q.get("principal"), 20), belum: q.get("belum") !== "0" })) : galat(400, "Jenis dokumennya tidak dikenal."); }
            case "pindah": return jawab(await daftarPindah(hariIni));
            case "pilihan": {
                const dana = angka(q.get("dana"), 1, 1e13), potongan = angka(q.get("potongan"), 0.1, 100), hari = angka(q.get("hari"), 1, 180);
                if (!teks(q.get("principal"), 20) || dana === null || potongan === null || hari === null) return galat(400, "Isi principal, dana, potongan 0,1 sampai 100 persen, dan lama program 1 sampai 180 hari.");
                return jawab(await pilihanDana(teks(q.get("principal"), 20), dana, potongan, Math.round(hari), izin.has(IZIN_PROFIL.angka) || izin.has(IZIN_PROFIL.atur)));
            }
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[dana] baca", sebabGalat(e)); return galat(500, "Data Dana Marketing gagal dibaca."); }
}

type Tindakan = { boleh: (a: Aktor) => boolean; tolak: string; jalan: (b: Obj, a: Aktor, hariIni: string) => Promise<object> };
const petugas = { boleh: (a: Aktor) => a.catat, tolak: "Tindakan ini hanya untuk petugas Dana Marketing." }, penyetuju = { boleh: (a: Aktor) => a.setuju, tolak: "Tindakan ini hanya untuk penyetuju Dana Marketing." }, salahSatu = { boleh: (a: Aktor) => a.catat || a.setuju, tolak: petugas.tolak };
const TINDAKAN: Record<string, Tindakan> = {
    sumber: { ...salahSatu, jalan: (b, a, h) => simpanSumber(b, h, a) },
    // Koreksi khusus penyetuju; diperiksa lib/dana/db menurut jenis catatannya.
    mutasi: { ...salahSatu, jalan: (b, a, h) => catatMutasi(b, h, a) },
    batal_mutasi: { ...salahSatu, jalan: (b, a) => batalMutasi(id(b.id), b.alasan, a) },
    pilih_sumber: { ...salahSatu, jalan: (b, a, h) => pilihSumber(b, h, a) },
    izinkan: { ...penyetuju, jalan: (b, a, h) => izinkanBayar(b, h, a) },
    minta_pindah: { ...petugas, jalan: (b, a, h) => mintaPindah(b, h, a) },
    putus_pindah: { ...salahSatu, jalan: (b, a, h) => putusPindah(b, h, a) },
    laporan: { ...petugas, jalan: (b, a, h) => simpanLaporan(b, h, a) },
    batal_laporan: { ...petugas, jalan: (b, a) => batalLaporan(id(b.id), a) },
};

export async function POST(req: Request) {
    try {
        const { response, a } = await masuk(req);
        if (response) return response;
        const b = await req.json().catch(() => null) as Obj | null, t = b && typeof b === "object" && typeof b.aksi === "string" && Object.hasOwn(TINDAKAN, b.aksi) ? TINDAKAN[b.aksi] : null;
        if (!b || !t) return galat(400, "Tindakan tidak dikenal.");
        if (!t.boleh(a)) return galat(403, t.tolak);
        return (b.aksi === "batal_mutasi" || b.aksi === "batal_laporan") && !id(b.id) ? galat(400, "Catatannya tidak dikenal. Muat ulang layar.") : jawab(await t.jalan(b, a, witaToday()));
    } catch (e) { console.error("[dana] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
