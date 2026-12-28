/*
 * Tujuan: Kas dan Bank (owner Q109-Q112, Q141-Q142, Q304-Q314, Q576). GET ?bagian=hari|arus|coba|bayar|terima|toko|mutasi|calon|berkas|modal|telusur|atur|riwayat, ?jumlah=1 untuk Beranda. POST { aksi, ... }.
 * Caller: app/(dashboard)/kas-bank, app/(dashboard)/page.tsx (tile). Dependensi: lib/kas/*, lib/rbac/resolve. Izin: IZIN_KAS; tiap tindakan diperiksa di sini.
 * Main Functions: GET, POST. Side Effects: lihat lib/kas/db dan lib/kas/mutasi-db. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { id, teks } from "@/lib/gudang/aturan";
import { ISI_KEADAAN, uraiKeadaan } from "@/lib/kas/aturan";
import { akunKas, batalKonfirmasi, daftarRencana, muatAkun, muatSetelan, riwayatKonfirmasi, simpanKonfirmasi, simpanRencana, simpanSetelan, type Aktor } from "@/lib/kas/db";
import { arusKas, cobaKeadaan, hariIniKas, jumlahTugas, modalKerja, penerimaan, telusur, tokoIni, urutanBayar } from "@/lib/kas/lihat";
import { batalBerkas, cariCalon, daftarBerkas, daftarMutasi, lepaskan, pasangkan, periksaBerkas, simpanBerkas } from "@/lib/kas/mutasi-db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const CATAT = "Tindakan ini hanya untuk petugas Finance.", ATUR = "Pengaturan ini hanya untuk Kepala Finance.";
const nomor = (v: unknown) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };

type Masuk = { response: Response; a?: undefined; izin?: undefined } | { response?: undefined; a: Aktor; izin: ReadonlySet<string> };
async function masuk(req: Request): Promise<Masuk> {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const a = akunKas(gate.session, gate.perms);
    return a ? { a, izin: gate.perms } : { response: galat(403, "Akun Anda belum diberi izin Kas dan Bank. Hubungi Admin.") };
}

export async function GET(req: Request) {
    try {
        const { response, a, izin } = await masuk(req);
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday();
        if (q.get("jumlah") === "1") return jawab(await jumlahTugas(hariIni));
        switch (q.get("bagian") ?? "hari") {
            case "hari": return jawab({ ...await hariIniKas(hariIni, izin), hariIni, hak: { catat: a.catat, atur: a.atur } });
            case "arus": return jawab(await arusKas(hariIni, Number(q.get("hari"))));
            case "coba": return jawab(await cobaKeadaan(hariIni, uraiKeadaan(Object.fromEntries(Object.keys(ISI_KEADAAN).map((k) => [k, q.get(k)])))));
            case "bayar": return jawab(await urutanBayar(hariIni));
            case "terima": return jawab(await penerimaan(hariIni, teks(q.get("cari"), 80)));
            case "toko": return teks(q.get("kode"), 60) ? jawab(await tokoIni(teks(q.get("kode"), 60), hariIni)) : galat(400, "Pilih tokonya.");
            case "mutasi": return jawab(await daftarMutasi({ keadaan: teks(q.get("keadaan"), 20), akun: teks(q.get("akun"), 30) }));
            case "calon": return nomor(q.get("id")) ? jawab(await cariCalon(nomor(q.get("id")), teks(q.get("cari"), 60))) : galat(400, "Mutasinya tidak dikenal.");
            case "berkas": return jawab({ rows: await daftarBerkas() });
            case "modal": return jawab(await modalKerja());
            case "telusur": return jawab(await telusur(teks(q.get("cari"), 60)));
            case "riwayat": return jawab({ rows: await riwayatKonfirmasi(teks(q.get("akun"), 30)) });
            case "atur": { const s = await muatSetelan(); return jawab({ setelan: s, akun: (await muatAkun(hariIni, s)).map(({ akun, nama, jenis, buku }) => ({ akun, nama, jenis, buku })), rencana: await daftarRencana() }); }
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[kas] baca", sebabGalat(e)); return galat(500, "Data kas dan bank gagal dibaca."); }
}

type Tindakan = { boleh: (a: Aktor) => boolean; tolak: string; jalan: (b: Obj, a: Aktor, hariIni: string) => Promise<object> };
const petugas = { boleh: (a: Aktor) => a.catat, tolak: CATAT };
const TINDAKAN: Record<string, Tindakan> = {
    konfirmasi: { ...petugas, jalan: (b, a, h) => simpanKonfirmasi(b, h, a) },
    batal_konfirmasi: { ...petugas, jalan: (b, a) => batalKonfirmasi(id(b.id), a) },
    periksa_berkas: { ...petugas, jalan: (b, _a, h) => periksaBerkas(b, h) },
    simpan_berkas: { ...petugas, jalan: (b, a, h) => simpanBerkas(b, h, a) },
    batal_berkas: { ...petugas, jalan: (b, a) => batalBerkas(nomor(b.id), b.alasan, a) },
    pasang: { ...petugas, jalan: (b, a) => pasangkan(b, a) },
    lepas: { ...petugas, jalan: (b, a) => lepaskan(nomor(b.mutasiId), a) },
    rencana: { ...petugas, jalan: (b, a, h) => simpanRencana(b, h, a) },
    setelan: { boleh: (a) => a.atur, tolak: ATUR, jalan: (b, a) => simpanSetelan(b, a) },
};

export async function POST(req: Request) {
    try {
        const { response, a } = await masuk(req);
        if (response) return response;
        const b = await req.json().catch(() => null) as Obj | null, t = b && typeof b === "object" && typeof b.aksi === "string" && Object.hasOwn(TINDAKAN, b.aksi) ? TINDAKAN[b.aksi] : null;
        if (!b || !t) return galat(400, "Tindakan tidak dikenal.");
        if (!t.boleh(a)) return galat(403, t.tolak);
        return b.aksi === "batal_konfirmasi" && !id(b.id) ? galat(400, "Konfirmasinya tidak dikenal. Muat ulang layar.") : jawab(await t.jalan(b, a, witaToday()));
    } catch (e) { console.error("[kas] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
