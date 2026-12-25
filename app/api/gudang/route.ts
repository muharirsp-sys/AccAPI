/*
 * Tujuan: Isi gudang (owner Q148-Q161, Q170-Q173, Q192, Q195). GET ?bagian=ringkas|datang|datang_rinci|rak|isi|tanggal|masalah|hitung|hitung_rinci|saran|pindah|pindah_rinci|barcode|barang|cari|pilihan|aturan, ?jumlah=1 untuk Beranda.
 *   POST { aksi, ... } (JSON), atau multipart { data, foto? } untuk melaporkan barang bermasalah.
 * Caller: app/(dashboard)/gudang, app/(dashboard)/page.tsx (tile). Dependensi: lib/gudang/*, lib/rbac/resolve, lib/pengiriman/foto. Izin: IZIN_GUDANG; tiap tindakan diperiksa lagi di sini dan di lib/gudang.
 * Main Functions: GET, POST. Side Effects: lihat lib/gudang/*; berkas foto privat.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { ID, id, jumlah, teks } from "@/lib/gudang/aturan";
import { daftarDatang, lpbTanpaCatatan, pasangLpb, pilihanSementara, rinciDatang, simpanDatang, tuntasDatang } from "@/lib/gudang/datang";
import { akunGudang, buangFoto, cariBarang, daftarAturan, daftarBarcode, daftarGudang, daftarKategori, daftarMasalah, daftarRak, isiGudang, laporMasalah, pindahRak, putusBarcode, putusMasalah, segarkanSisa, selesaiMasalah, simpanAturan, simpanLetak, simpanRak, tutupRak, usulBarcode, type Aktor } from "@/lib/gudang/db";
import { buatHitung, catatPenyesuaian, daftarHitung, jelaskanSelisih, mulaiHitung, rinciHitung, selesaikanHitung, setujuiSelisih, simpanHitungan, ulangiHitung } from "@/lib/gudang/hitung";
import { jumlahTugas, persediaan, riwayatBarang, saranHitung, tugasGudang } from "@/lib/gudang/persediaan";
import { daftarPindah, rinciPindah, terimaPindah } from "@/lib/gudang/pindah";
import { BadanTerlaluBesar, bacaBadanTerbatas } from "@/lib/kasir/bukti";
import { GUDANG_STOK } from "@/lib/order-cabang";
import { daftarDivisi } from "@/lib/pelanggan/db";
import { MAKS_FOTO, simpanFoto } from "@/lib/pengiriman/foto";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const HANYA_LIHAT = "Jumlah stok hanya untuk yang diberi izin melihatnya.";

type Masuk = { response: Response; a?: undefined } | { response?: undefined; a: Aktor };
async function masuk(req: Request): Promise<Masuk> {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const a = akunGudang(gate.session, gate.perms);
    return a ? { a } : { response: galat(403, "Akun Anda belum diberi izin gudang. Hubungi Admin.") };
}

export async function GET(req: Request) {
    try {
        const { response, a } = await masuk(req);
        if (response) return response;
        const q = new URL(req.url).searchParams, bagian = q.get("bagian") ?? "ringkas", hariIni = witaToday(), gudang = teks(q.get("gudang"), 60) || GUDANG_STOK, ref = id(q.get("id")), nomor = Number(q.get("id"));
        if (q.get("jumlah") === "1") return jawab({ jumlah: await jumlahTugas(a) });
        switch (bagian) {
            case "ringkas": return jawab({ gudang: await daftarGudang(), untuk: gudang, tugas: await tugasGudang(gudang, a), hak: { angka: a.angka, catat: a.catat, atur: a.atur, setuju: a.setuju } });
            case "pilihan": return jawab({ rak: await daftarRak(gudang), divisi: await daftarDivisi({ divisi: null, kode: null }), sementara: await pilihanSementara() });
            case "cari": return jawab(await cariBarang(teks(q.get("cari"), 80)));
            case "datang": return jawab({ rows: await daftarDatang(gudang), lpb: await lpbTanpaCatatan(gudang) });
            case "datang_rinci": return ref ? jawab(await rinciDatang(ref)) : galat(400, "Alamatnya tidak dikenal.");
            case "rak": return jawab({ rak: await daftarRak(gudang) });
            case "isi": return jawab({ rows: await isiGudang(gudang, { cari: teks(q.get("cari"), 80), rakId: id(q.get("rak")) }, a) });
            case "tanggal": return a.angka ? jawab(await persediaan(gudang, hariIni)) : galat(403, HANYA_LIHAT);
            case "aturan": return jawab({ aturan: await daftarAturan(), divisi: await daftarDivisi({ divisi: null, kode: null }), kategori: await daftarKategori() });
            case "masalah": return jawab({ rows: (await daftarMasalah(gudang, q.get("selesai") === "1")).map((m) => ({ ...m, saya: m.laporId === a.id })) });
            case "hitung": return jawab({ rows: await daftarHitung(gudang) });
            case "hitung_rinci": return ref ? jawab(await rinciHitung(ref, a)) : galat(400, "Alamatnya tidak dikenal.");
            case "saran": return a.atur ? jawab(await saranHitung(gudang, teks(q.get("divisi"), 80), hariIni)) : galat(403, "Menyusun hitungan hanya untuk Kepala Gudang.");
            case "pindah": return jawab({ rows: await daftarPindah(gudang, hariIni) });
            case "pindah_rinci": return Number.isSafeInteger(nomor) && nomor > 0 ? jawab(await rinciPindah(nomor, hariIni)) : galat(400, "Alamatnya tidak dikenal.");
            case "barcode": return jawab({ rows: await daftarBarcode() });
            case "barang": return jawab(await riwayatBarang(teks(q.get("no"), 60), gudang, a));
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[gudang] baca", sebabGalat(e)); return galat(500, "Data gudang gagal dibaca."); }
}

const CATAT = "Mencatat barang hanya untuk petugas gudang.", ATUR = "Tindakan ini hanya untuk Kepala Gudang.", SETUJU = "Menyetujui selisih stok hanya untuk Accounting.";
/** `kunci` = kolom yang wajib berisi id catatan. */
type Tindakan = { kunci?: "id" | "hitungId"; boleh: (a: Aktor) => boolean; tolak: string; jalan: (b: Obj, a: Aktor, hariIni: string) => Promise<object> };
const daftarNo = (v: unknown) => (Array.isArray(v) ? v.map((x) => teks(x, 60)).filter(Boolean) : []);
const angkaPositif = (v: unknown) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
const petugas = (a: Aktor) => a.catat || a.atur, kepala = (a: Aktor) => a.atur;
const TINDAKAN: Record<string, Tindakan> = {
    datang: { boleh: (a) => a.catat, tolak: CATAT, jalan: (b, a, h) => simpanDatang(b.isi, h, a) },
    datang_lpb: { kunci: "id", boleh: kepala, tolak: ATUR, jalan: (b, a) => pasangLpb(id(b.id), angkaPositif(b.lpbId), b.dilihat, a) },
    datang_tuntas: { kunci: "id", boleh: kepala, tolak: ATUR, jalan: (b, a) => tuntasDatang(id(b.id), b, a) },
    rak: { boleh: kepala, tolak: ATUR, jalan: (b, a) => simpanRak(b, a) },
    rak_tutup: { kunci: "id", boleh: kepala, tolak: ATUR, jalan: (b, a) => tutupRak(id(b.id), a) },
    letak: { boleh: petugas, tolak: CATAT, jalan: (b, a, h) => simpanLetak(b, h, a) },
    pindah_rak: { boleh: petugas, tolak: CATAT, jalan: (b, a) => pindahRak(angkaPositif(b.id), id(b.rakId) || null, b.jumlah === undefined || b.jumlah === null ? null : jumlah(b.jumlah) ?? 0, id(b.kirimId), a) },
    aturan: { boleh: kepala, tolak: ATUR, jalan: (b, a) => simpanAturan(b, a) },
    masalah_putus: { kunci: "id", boleh: kepala, tolak: ATUR, jalan: async (b, a, h) => putusMasalah(id(b.id), b, h, a) },
    masalah_selesai: { kunci: "id", boleh: petugas, tolak: CATAT, jalan: (b, a) => selesaiMasalah(id(b.id), b.dokumen, b.dilihat, a) },
    barcode_usul: { boleh: petugas, tolak: CATAT, jalan: (b, a) => usulBarcode(b, a) },
    barcode_putus: { boleh: kepala, tolak: ATUR, jalan: (b, a) => putusBarcode(angkaPositif(b.id), b.sah === true, a) },
    hitung_buat: { boleh: kepala, tolak: ATUR, jalan: (b, a) => buatHitung(b, a) },
    hitung_mulai: { kunci: "hitungId", boleh: petugas, tolak: CATAT, jalan: (b, a) => mulaiHitung(id(b.hitungId), teks(b.itemNo, 60), a) },
    hitung_simpan: { boleh: petugas, tolak: CATAT, jalan: (b, a, h) => simpanHitungan(b, h, a) },
    hitung_sebab: { kunci: "hitungId", boleh: kepala, tolak: ATUR, jalan: (b, a) => jelaskanSelisih(id(b.hitungId), teks(b.itemNo, 60), b.sebab, a) },
    hitung_ulangi: { kunci: "hitungId", boleh: (a) => a.atur || a.setuju, tolak: ATUR, jalan: (b, a) => ulangiHitung(id(b.hitungId), teks(b.itemNo, 60), a) },
    hitung_setuju: { kunci: "hitungId", boleh: (a) => a.setuju, tolak: SETUJU, jalan: (b, a) => setujuiSelisih(id(b.hitungId), daftarNo(b.itemNo), b.setuju === true, a) },
    hitung_dokumen: { kunci: "hitungId", boleh: (a) => a.atur || a.setuju, tolak: SETUJU, jalan: (b, a) => catatPenyesuaian(id(b.hitungId), daftarNo(b.itemNo), b.dokumen, a) },
    hitung_selesai: { kunci: "id", boleh: kepala, tolak: ATUR, jalan: (b, a) => selesaikanHitung(id(b.id), a) },
    pindah_terima: { boleh: petugas, tolak: CATAT, jalan: (b, a) => terimaPindah(b, a) },
};
const TERPUTUS = "Belum tersimpan. Muat ulang sebelum mencoba lagi.";
/** Kolom id yang salah bentuk ditolak di sini, sebelum menyentuh database. */
const idSah = (b: Obj) => ["id", "hitungId", "kirimId"].every((k) => typeof b[k] !== "string" || ID.test(b[k]));

export async function POST(req: Request) {
    try {
        const { response, a } = await masuk(req);
        if (response) return response;
        const hariIni = witaToday();
        if (req.headers.get("content-type")?.startsWith("multipart/form-data")) return a.catat || a.atur ? await laporBerfoto(req, a) : galat(403, CATAT);
        const b = await req.json().catch(() => null) as Obj | null, t = b && typeof b === "object" && typeof b.aksi === "string" && Object.hasOwn(TINDAKAN, b.aksi) ? TINDAKAN[b.aksi] : null;
        if (!b || !t || !idSah(b)) return galat(400, "Tindakan tidak dikenal.");
        if (!t.boleh(a)) return galat(403, t.tolak);
        return t.kunci && !id(b[t.kunci]) ? galat(400, "Catatannya tidak dikenal. Muat ulang layar.") : jawab(await t.jalan(b, a, hariIni));
    } catch (e) { console.error("[gudang] tulis", sebabGalat(e)); return galat(500, TERPUTUS); }
}

async function laporBerfoto(req: Request, a: Aktor): Promise<Response> {
    let foto: string | null = null;
    try {
        const isi = await bacaBadanTerbatas(req, MAKS_FOTO + 200_000), fd = await new Response(isi as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData().catch(() => null), mentah = fd?.get("data"), berkas = fd?.get("foto");
        let x: Obj | null = null;
        try { x = typeof mentah === "string" ? JSON.parse(mentah) as Obj : null; } catch { /* ditolak di bawah */ }
        if (!x || typeof x !== "object") return galat(400, "Laporan tidak terbaca. Muat ulang layar.");
        if (berkas instanceof File && berkas.size > 0) {
            foto = await simpanFoto(Buffer.from(await berkas.arrayBuffer()), `Barang bermasalah ${teks(x.itemNo, 40)}`, a.nama, null, { lat: null, lng: null });
            if (!foto) return galat(400, "Foto tidak bisa dibaca. Ambil ulang fotonya.");
        }
        const h = await laporMasalah(x, foto, a);
        if ("galat" in h || h.ulang) await buangFoto(foto);
        if (!("galat" in h)) await segarkanSisa(teks(x.gudang, 60), teks(x.itemNo, 60)).catch((e) => console.error("[gudang] sisa", sebabGalat(e)));
        return jawab(h);
    } catch (e) {
        if (e instanceof BadanTerlaluBesar) return galat(413, "Foto terlalu besar. Ambil ulang fotonya.");
        console.error("[gudang] lapor", sebabGalat(e));
        return galat(500, TERPUTUS);
    }
}
