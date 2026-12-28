/*
 * Tujuan: Pembelian barang dagangan (owner Q98-Q101, Q442-Q467). GET ?bagian=ringkas|divisi|saran|barang|pesanan|pesanan_rinci|harga|target|po|aturan|pilihan|cari, ?jumlah=1 untuk Beranda. POST { aksi, ... }.
 * Caller: app/(dashboard)/pembelian, app/(dashboard)/page.tsx (tile). Dependensi: lib/pembelian/*, lib/rbac/resolve. Izin: IZIN_BELI; tiap tindakan diperiksa di sini, dan harga dibuang di lib untuk akun tanpa izin harga.
 * Main Functions: GET, POST. Side Effects: lihat lib/pembelian/db. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { ID, id, teks } from "@/lib/gudang/aturan";
import { akunBeli, batalkanSisa, cariBarangBeli, daftarAturanBeli, daftarPesanan, kenaliTempelan, konfirmasiPesanan, pasangLpbBeli, pilihanBeli, rinciPesanan, sahkanPengaman, simpanAturanBeli, simpanPesanan, simpanTarget, tutupPesanan, type Aktor } from "@/lib/pembelian/db";
import { daftarPo, jumlahTugasBeli, perubahanHarga, ringkasanDivisi, saranBarang, saranBeli, targetBulan, tugasBeli } from "@/lib/pembelian/saran";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const HARGA = "Harga beli hanya untuk yang diberi izin melihatnya.", CATAT = "Mencatat pesanan hanya untuk petugas Pembelian.", ATUR = "Tindakan ini hanya untuk Kepala Pembelian.";

type Masuk = { response: Response; a?: undefined } | { response?: undefined; a: Aktor };
async function masuk(req: Request): Promise<Masuk> {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const a = akunBeli(gate.session, gate.perms);
    return a ? { a } : { response: galat(403, "Akun Anda belum diberi izin pembelian. Hubungi Admin.") };
}

export async function GET(req: Request) {
    try {
        const { response, a } = await masuk(req);
        if (response) return response;
        const q = new URL(req.url).searchParams, bagian = q.get("bagian") ?? "ringkas", hariIni = witaToday(), divisi = teks(q.get("divisi"), 80).toUpperCase();
        if (q.get("jumlah") === "1") return jawab({ jumlah: await jumlahTugasBeli(hariIni, a) });
        switch (bagian) {
            case "ringkas": return jawab({ tugas: await tugasBeli(hariIni, a), hak: { catat: a.catat, atur: a.atur, harga: a.harga } });
            case "divisi": return jawab({ rows: await ringkasanDivisi(hariIni, a) });
            case "pilihan": return jawab(await pilihanBeli());
            case "cari": return jawab(await cariBarangBeli(teks(q.get("cari"), 80), divisi));
            case "saran": return divisi ? jawab(await saranBeli(divisi, hariIni, a)) : galat(400, "Pilih divisinya.");
            case "barang": return jawab(await saranBarang(teks(q.get("no"), 60), hariIni, a));
            case "pesanan": return jawab(await daftarPesanan(hariIni, a));
            case "pesanan_rinci": return id(q.get("id")) ? jawab(await rinciPesanan(id(q.get("id")), hariIni, a)) : galat(400, "Alamatnya tidak dikenal.");
            case "po": return jawab(await daftarPo(hariIni));
            case "aturan": return a.atur ? jawab(await daftarAturanBeli(a)) : galat(403, ATUR);
            case "harga": return a.harga ? jawab(await perubahanHarga()) : galat(403, HARGA);
            case "target": return !a.harga ? galat(403, HARGA) : /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get("bulan") ?? "") ? jawab(await targetBulan(q.get("bulan")!, hariIni, a)) : galat(400, "Bulannya tidak dikenal.");
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[pembelian] baca", sebabGalat(e)); return galat(500, "Data pembelian gagal dibaca."); }
}

type Tindakan = { /** Kolom `id` wajib berisi id pesanan. */ pesanan?: true; boleh: (a: Aktor) => boolean; tolak: string; jalan: (b: Obj, a: Aktor, hariIni: string) => Promise<object> };
const petugas = (a: Aktor) => a.catat, kepala = (a: Aktor) => a.atur;
const TINDAKAN: Record<string, Tindakan> = {
    pesanan: { boleh: petugas, tolak: CATAT, jalan: (b, a, h) => simpanPesanan(b.isi, h, a) },
    tempel: { boleh: petugas, tolak: CATAT, jalan: (b) => kenaliTempelan(b.isi, teks(b.divisi, 80).toUpperCase()) },
    konfirmasi: { pesanan: true, boleh: petugas, tolak: CATAT, jalan: (b, a) => konfirmasiPesanan(id(b.id), b, a) },
    batal_sisa: { pesanan: true, boleh: petugas, tolak: CATAT, jalan: (b, a, h) => batalkanSisa(id(b.id), b, h, a) },
    tutup: { pesanan: true, boleh: petugas, tolak: CATAT, jalan: (b, a, h) => tutupPesanan(id(b.id), b, h, a) },
    lpb: { boleh: petugas, tolak: CATAT, jalan: (b, a) => pasangLpbBeli(b, a) },
    aturan: { boleh: kepala, tolak: ATUR, jalan: (b, a) => simpanAturanBeli(b, a) },
    pengaman: { boleh: kepala, tolak: ATUR, jalan: (b, a) => sahkanPengaman(b.isi, a) },
    target: { boleh: (a) => a.atur && a.harga, tolak: ATUR, jalan: (b, a) => simpanTarget(b, a) },
};

export async function POST(req: Request) {
    try {
        const { response, a } = await masuk(req);
        if (response) return response;
        const b = await req.json().catch(() => null) as Obj | null, t = b && typeof b === "object" && typeof b.aksi === "string" && Object.hasOwn(TINDAKAN, b.aksi) ? TINDAKAN[b.aksi] : null;
        if (!b || !t || ["id", "pesananId"].some((k) => typeof b[k] === "string" && b[k] && !ID.test(b[k]))) return galat(400, "Tindakan tidak dikenal.");
        if (!t.boleh(a)) return galat(403, t.tolak);
        return t.pesanan && !id(b.id) ? galat(400, "Pesanannya tidak dikenal. Muat ulang layar.") : jawab(await t.jalan(b, a, witaToday()));
    } catch (e) { console.error("[pembelian] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
