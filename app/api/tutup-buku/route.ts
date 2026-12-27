/*
 * Tujuan: Tutup buku bulanan, triwulan, dan tahunan (owner Q552-Q586). GET ?bagian=masa|cocok|akun|rinci|jurnal|ubahan|atur, ?jumlah=1 untuk Beranda. POST { aksi, ... }.
 * Caller: app/(dashboard)/tutup-buku, app/(dashboard)/page.tsx (ubin). Dependensi: lib/buku/*, lib/rbac/resolve. Izin: IZIN_BUKU; semua yang membuka layar ini melihat saldo akun perusahaan.
 * Main Functions: GET, POST. Side Effects: lihat lib/buku/db. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { BULAN, BULAN_AWAL, MASA, bulanMasa } from "@/lib/buku/aturan";
import { ajukan, bukaLagi, bukukan, isiSyarat, jelaskanSelisih, periksaJurnal, putusAturan, putusRancangan, putuskan, rancangJurnal, simpanSetelan, usulAturan, type Aktor } from "@/lib/buku/db";
import { isiAkun, isiAtur, isiCocok, isiJurnal, isiMasa, isiUbahan, menunggu, rinciAkun } from "@/lib/buku/lihat";
import { masukBuku } from "@/lib/buku/masuk";
import { teks } from "@/lib/gudang/aturan";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };

export async function GET(req: Request) {
    try {
        const { response, a } = masukBuku(await resolveRequestPermissions(req));
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday(), bagian = q.get("bagian") ?? "masa", masa = teks(q.get("masa"), 10), hak = { catat: a.catat, setuju: a.setuju, atur: a.atur, id: a.id };
        if (q.get("jumlah") === "1") { const m = await menunggu(), n = a.setuju ? m.masa + m.usulan : 0; return jawab({ jumlah: n, mendesak: a.setuju ? m.masa : 0 }); }
        if (masa && (!MASA.test(masa) || bulanMasa(masa)[0] < BULAN_AWAL || bulanMasa(masa)[0] > hariIni.slice(0, 7))) return galat(400, "Masa itu tidak bisa dibuka.");
        if (bagian === "masa") return jawab({ hariIni, hak, ...await isiMasa(masa, hariIni) });
        if (bagian === "atur") return jawab({ hak, ...await isiAtur() });
        const bulan = masa || hariIni.slice(0, 7);
        if (!BULAN.test(bulan)) return galat(400, "Pilih satu bulan.");
        switch (bagian) {
            case "cocok": return jawab({ hariIni, hak, ...await isiCocok(bulan, hariIni) });
            case "akun": return jawab({ hariIni, ...await isiAkun(bulan, hariIni) });
            case "rinci": { const r = await rinciAkun(teks(q.get("akun"), 40), bulan, hariIni); return r ? jawab(r) : galat(404, "Akun itu tidak ada di Accurate."); }
            case "jurnal": return jawab({ hariIni, hak, ...await isiJurnal(bulan) });
            case "ubahan": return jawab(await isiUbahan(bulan));
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[buku] baca", sebabGalat(e)); return galat(500, "Data tutup buku gagal dibaca."); }
}

type Tindakan = { boleh: (a: Aktor) => boolean; tolak: string; jalan: (b: Obj, a: Aktor, hariIni: string) => Promise<object> };
const petugas = { boleh: (a: Aktor) => a.catat, tolak: "Tindakan ini hanya untuk petugas yang mencatat tutup buku." }, pengesah = { boleh: (a: Aktor) => a.setuju, tolak: "Tindakan ini hanya untuk yang berwenang mengesahkan." };
const TINDAKAN: Record<string, Tindakan> = {
    jelaskan: { ...petugas, jalan: (b, a, h) => jelaskanSelisih(b, h, a) }, syarat: { ...petugas, jalan: (b, a, h) => isiSyarat(b, h, a) }, ajukan: { ...petugas, jalan: (b, a, h) => ajukan(b, h, a) },
    putuskan: { ...pengesah, jalan: (b, a, h) => putuskan(b, h, a) }, buka: { ...pengesah, jalan: (b, a) => bukaLagi(b, a) },
    periksa: { ...petugas, jalan: (b, a) => periksaJurnal(b, a) }, rancang: { ...petugas, jalan: (b, a) => rancangJurnal(b, a) }, putusRancangan: { ...pengesah, jalan: (b, a) => putusRancangan(b, a) }, bukukan: { ...petugas, jalan: (b, a) => bukukan(b, a) },
    usulAturan: { ...petugas, jalan: (b, a) => usulAturan(b, a) }, putusAturan: { ...pengesah, jalan: (b, a, h) => putusAturan(b, h, a) },
    setelan: { boleh: (a) => a.atur, tolak: "Tindakan ini hanya untuk yang mengatur Tutup Buku.", jalan: (b, a) => simpanSetelan(b, a) },
};

export async function POST(req: Request) {
    try {
        const { response, a } = masukBuku(await resolveRequestPermissions(req));
        if (response) return response;
        const b = await req.json().catch(() => null) as Obj | null, t = b && typeof b === "object" && typeof b.aksi === "string" && Object.hasOwn(TINDAKAN, b.aksi) ? TINDAKAN[b.aksi] : null;
        if (!b || !t) return galat(400, "Tindakan tidak dikenal.");
        if (!t.boleh(a)) return galat(403, t.tolak);
        return jawab(await t.jalan(b, a, witaToday()));
    } catch (e) { console.error("[buku] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
