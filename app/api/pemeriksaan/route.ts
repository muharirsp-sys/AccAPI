/*
 * Tujuan: Pemeriksaan internal (owner Q587-Q633). GET ?bagian=uji|hasil|temuan|rinci|jadwal|butir|risiko|laporan|telusuri, ?jumlah=1 untuk Beranda. POST { aksi, ... }; tindakan yang membawa foto dikirim sebagai form-data (data = JSON, foto = berkas).
 * Caller: app/(dashboard)/pemeriksaan, app/(dashboard)/page.tsx (ubin). Dependensi: lib/periksa/*, lib/pengiriman/foto, lib/rbac/resolve. Izin: IZIN_PERIKSA; yang hanya punya izin menjawab cuma bisa membuka temuan yang ditujukan kepadanya.
 * Main Functions: GET, POST. Side Effects: lihat lib/periksa/db; foto bukti disimpan di data/private/pengiriman. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { BadanTerlaluBesar, bacaBadanTerbatas } from "@/lib/kasir/bukti";
import { BULAN, BULAN_AWAL, bulanGeser } from "@/lib/buku/aturan";
import { id, teks } from "@/lib/gudang/aturan";
import { buangFoto } from "@/lib/gudang/db";
import { MAKS_FOTO, simpanFoto } from "@/lib/pengiriman/foto";
import { akhiriPeriksa, buatPeriksa, buatSampel, buatTemuan, catatTemuan, isiButir, langkahkan, mulaiPeriksa, putusHasil, selesaikanKewajiban, simpanKewajiban, simpanRisiko, simpanSetelan, tambahButir, terbitkanLaporan, ubahTemuan, type Aktor } from "@/lib/periksa/db";
import { daftarHasil, hitungLaporan, isiJadwal, isiLaporan, isiRisiko, isiTemuan, isiUji, jumlahPeriksa, rinciJadwal, rinciTemuan, sidikLaporan, telusuri } from "@/lib/periksa/lihat";
import { masukPeriksa } from "@/lib/periksa/masuk";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status }), TERPUTUS = "Belum tersimpan. Muat ulang sebelum mencoba lagi.", TIADA = "Catatan itu tidak ditemukan.";
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };

export async function GET(req: Request) {
    try {
        const { response, a } = masukPeriksa(await resolveRequestPermissions(req));
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday(), bagian = q.get("bagian") ?? "temuan", hak = { id: a.id, lihat: a.lihat, catat: a.catat, rahasia: a.rahasia, atur: a.atur };
        if (q.get("jumlah") === "1") { const n = await jumlahPeriksa(a, hariIni); return jawab({ jumlah: n.temuan + n.hasil, mendesak: n.lewat, ...n }); }
        if (bagian === "temuan") return jawab({ hariIni, hak, ...await isiTemuan(a, hariIni, q.get("semua") === "1") });
        if (bagian === "rinci") { const k = id(q.get("id")), r = k ? await rinciTemuan(k, a, hariIni) : null; return r ? jawab({ hariIni, hak, ...r }) : galat(404, TIADA); }
        if (!a.lihat) return galat(403, "Akun Anda hanya bisa membuka temuan yang ditujukan kepada Anda.");
        switch (bagian) {
            case "uji": return jawab({ hariIni, hak, ...await isiUji(hariIni) });
            case "hasil": { const r = await daftarHasil(teks(q.get("uji"), 40), a); return r ? jawab({ hariIni, hak, ...r }) : galat(404, "Pemeriksaan itu tidak dikenal."); }
            case "jadwal": return jawab({ hariIni, hak, ...await isiJadwal(a, hariIni) });
            case "butir": { const k = id(q.get("id")), r = k ? await rinciJadwal(k, a, hariIni) : null; return r ? jawab({ hariIni, hak, ...r }) : galat(404, TIADA); }
            case "risiko": return jawab({ hariIni, hak, ...await isiRisiko(hariIni) });
            case "laporan": { const bulan = teks(q.get("bulan"), 7) || bulanGeser(hariIni.slice(0, 7), -1); return BULAN.test(bulan) && bulan >= BULAN_AWAL && bulan <= hariIni.slice(0, 7) ? jawab({ hariIni, hak, ...await isiLaporan(bulan, id(q.get("id")) || null, a, hariIni) }) : galat(400, "Bulan itu tidak bisa dibuka."); }
            case "telusuri": { const t = teks(q.get("q"), 80); return t.length >= 4 ? jawab(await telusuri(t, a)) : galat(400, "Tulis nomor dokumen lengkap."); }
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[periksa] baca", sebabGalat(e)); return galat(500, "Data pemeriksaan gagal dibaca."); }
}

type Tindakan = { boleh: (a: Aktor) => boolean; tolak: string; judul?: string; jalan: (b: Obj, a: Aktor, hariIni: string, foto: string | null) => Promise<object> };
const pemeriksa = { boleh: (a: Aktor) => a.catat, tolak: "Tindakan ini hanya untuk pemeriksa." }, siapa = { boleh: () => true, tolak: "" }, pengatur = { boleh: (a: Aktor) => a.catat || a.atur, tolak: "Tindakan ini hanya untuk pemeriksa atau yang mengatur Pemeriksaan." };
/** `judul` = boleh membawa foto; dicapkan di fotonya. */
const TINDAKAN: Record<string, Tindakan> = {
    putus: { ...pemeriksa, jalan: (b, a) => putusHasil(b, a) }, temuan: { ...pemeriksa, judul: "Bukti temuan", jalan: (b, a, h, f) => buatTemuan(b, h, f, a) }, langkah: { ...siapa, judul: "Bukti temuan", jalan: (b, a, h, f) => langkahkan(b, h, f, a) },
    ubah: { ...pemeriksa, jalan: (b, a, h) => ubahTemuan(b, h, a) }, catatan: { ...siapa, judul: "Bukti temuan", jalan: (b, a, _h, f) => catatTemuan(b, f, a) },
    sampel: { ...pemeriksa, jalan: (b, a, h) => buatSampel(b, h, a) }, jadwal: { ...pemeriksa, jalan: (b, a, h) => buatPeriksa(b, h, a) }, mulai: { ...pemeriksa, jalan: (b, a, h) => mulaiPeriksa(b, h, a) },
    butir: { ...pemeriksa, judul: "Bukti pemeriksaan", jalan: (b, a, _h, f) => isiButir(b, f, a) }, tambah: { ...pemeriksa, jalan: (b, a) => tambahButir(b, a) }, akhiri: { ...pemeriksa, jalan: (b, a) => akhiriPeriksa(b, a) },
    risiko: { ...pengatur, jalan: (b, a, h) => simpanRisiko(b, h, a) }, kewajiban: { ...pengatur, jalan: (b, a) => simpanKewajiban(b, a) }, selesaiKewajiban: { ...pengatur, jalan: (b, a) => selesaikanKewajiban(b, a) },
    setelan: { boleh: (a) => a.atur, tolak: "Tindakan ini hanya untuk yang mengatur Pemeriksaan.", jalan: (b, a, h) => simpanSetelan(b, h, a) },
    laporan: { ...pemeriksa, jalan: async (b, a, h) => { const bulan = teks(b.bulan, 7); return BULAN.test(bulan) && bulan >= BULAN_AWAL && bulan < h.slice(0, 7) ? hitungLaporan(bulan, h).then((isi) => terbitkanLaporan(b, isi, sidikLaporan(isi) === teks(b.sidik, 40), a)) : { galat: { status: 400, error: "Laporan disahkan sesudah bulannya berakhir." } }; } },
};
const cari = (b: Obj | null) => (b && typeof b === "object" && typeof b.aksi === "string" && Object.hasOwn(TINDAKAN, b.aksi) ? TINDAKAN[b.aksi] : null);

export async function POST(req: Request) {
    let foto: string | null = null;
    try {
        const { response, a } = masukPeriksa(await resolveRequestPermissions(req));
        if (response) return response;
        const bentuk = req.headers.get("content-type") ?? "";
        let b: Obj | null = null, berkas: File | null = null;
        if (bentuk.startsWith("multipart/form-data")) {
            const fd = await new Response(await bacaBadanTerbatas(req, MAKS_FOTO + 200_000) as BodyInit, { headers: { "content-type": bentuk } }).formData().catch(() => null), mentah = fd?.get("data"), f = fd?.get("foto");
            try { b = typeof mentah === "string" ? JSON.parse(mentah) as Obj : null; } catch { /* ditolak di bawah */ }
            berkas = f instanceof File && f.size > 0 ? f : null;
        } else b = await req.json().catch(() => null) as Obj | null;
        const t = cari(b);
        if (!b || !t || (berkas && !t.judul)) return galat(400, "Tindakan tidak dikenal.");
        if (!t.boleh(a)) return galat(403, t.tolak);
        if (berkas) {
            foto = await simpanFoto(Buffer.from(await berkas.arrayBuffer()), t.judul!, a.nama, null, { lat: null, lng: null });
            if (!foto) return galat(400, "Foto tidak bisa dibaca. Ambil ulang fotonya.");
        }
        const h = await t.jalan(b, a, witaToday(), foto);
        if ("galat" in h || (h as { ulang?: boolean }).ulang) await buangFoto(foto);
        return jawab(h);
    } catch (e) {
        if (e instanceof BadanTerlaluBesar) return galat(413, "Foto terlalu besar. Ambil ulang fotonya.");
        await buangFoto(foto);
        console.error("[periksa] tulis", sebabGalat(e));
        return galat(500, TERPUTUS);
    }
}
