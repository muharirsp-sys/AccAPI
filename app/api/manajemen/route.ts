/*
 * Tujuan: Laporan manajemen dan laba (owner Q267-Q284, Q295-Q342). GET ?bagian=ringkas|semua|laba|modal|rinci|telusur|biaya|perkiraan|ramalrinci|anggaran|jurnal|keputusan|simulasi|atur|favorit, ?jumlah=1 untuk Beranda. POST { aksi, ... }.
 * Caller: app/(dashboard)/manajemen, app/(dashboard)/page.tsx (ubin). Dependensi: lib/manajemen/*, lib/rbac/resolve. Izin: IZIN_MANAJEMEN; laba hanya untuk izin lihat, setuju, dan atur; petugas anggaran hanya membuka Anggaran.
 * Main Functions: GET, POST. Side Effects: lihat lib/manajemen/db. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { teks } from "@/lib/gudang/aturan";
import { setiapBagian } from "@/lib/manajemen/bagian";
import { ajukan, calonJurnal, daftarDivisi, menunggu, muatSetelan, putusAjuan, putusAnggaran, simpanKeputusan, simpanKoreksi, simpanSetelan, tautkanJurnal, tutupKeputusan, usulAnggaran, type Aktor } from "@/lib/manajemen/db";
import { daftarFavorit, hapusFavorit, simpanFavorit } from "@/lib/manajemen/favorit";
import { biayaRinci, isiAnggaran, isiKeputusan, isiSimulasi, laba, perkiraan, rinci, ringkas, telusur } from "@/lib/manajemen/lihat";
import { masukManajemen } from "@/lib/manajemen/masuk";
import { untungModal } from "@/lib/manajemen/modal";
import { TINGKAT, TINGKAT_RAMAL, URUT, type Tingkat, type Urut } from "@/lib/manajemen/pilihan";
import type { TingkatRamal } from "@/lib/manajemen/ramal";
import { pengaruh, perkiraanRinci } from "@/lib/manajemen/rinci";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const TIADA = "Angka untuk masa itu belum dihitung.";

export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req), { response, a } = masukManajemen(gate);
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday(), bagian = q.get("bagian") ?? "ringkas", periode = teks(q.get("periode"), 10), kunci = teks(q.get("kunci"), 120), tingkat = teks(q.get("tingkat"), 20), hak = { lihat: a.lihat, catat: a.catat, setuju: a.setuju, atur: a.atur, id: a.id };
        if (q.get("jumlah") === "1") { const m = await menunggu(hariIni), n = a.setuju ? m.anggaran + m.ajuan + m.evaluasi : 0; return jawab({ jumlah: n, mendesak: a.setuju ? m.ajuan + m.evaluasi : 0 }); }
        if (bagian === "anggaran") { const t = Number(q.get("tahun")) || Number(hariIni.slice(0, 4)); return !Number.isInteger(t) || t < 2026 || t > 2100 ? galat(400, "Tahunnya tidak dikenal.") : jawab({ hariIni, hak, ...await isiAnggaran(hariIni, t) }); }
        if (bagian === "jurnal") return jawab({ rows: await calonJurnal(kunci) });
        if (!a.lihat) return galat(403, "Akun Anda hanya bisa membuka bagian Anggaran.");
        switch (bagian) {
            case "ringkas": return jawab({ hariIni, hak, ...await ringkas(hariIni, gate.perms!) });
            case "semua": return jawab(await setiapBagian(hariIni, gate.perms!));
            case "favorit": return jawab({ rows: await daftarFavorit(a.id) });
            case "modal": return jawab(await untungModal());
            case "laba": return jawab({ hariIni, ...await laba(hariIni, periode) });
            case "rinci": {
                const urut = q.get("urut") ?? "penjualan";
                if (!Object.hasOwn(TINGKAT, tingkat) || !Object.hasOwn(URUT, urut)) return galat(400, "Pilihannya tidak dikenal.");
                const r = await rinci(hariIni, periode, tingkat as Tingkat, urut as Urut, teks(q.get("cari"), 80)); return r ? jawab(r) : galat(404, TIADA);
            }
            case "telusur": { if (!Object.hasOwn(TINGKAT, tingkat)) return galat(400, "Pilihannya tidak dikenal."); const r = await telusur(periode, tingkat as Tingkat, kunci); return r ? jawab(r) : galat(404, TIADA); }
            case "biaya": { const r = await biayaRinci(periode, kunci); return r ? jawab(r) : galat(404, TIADA); }
            case "perkiraan": {
                // Yang ikut memengaruhi hanya keterangan: gagal dibaca tidak menutup perkiraannya.
                const [isi, p] = await Promise.all([perkiraan(hariIni), pengaruh(hariIni).catch((e) => { console.error("[manajemen] pengaruh", sebabGalat(e)); return null; })]);
                return jawab({ hariIni, hak, ...isi, pengaruh: p });
            }
            case "ramalrinci": return !Object.hasOwn(TINGKAT_RAMAL, tingkat) || !/^\d{4}-\d{2}$/.test(periode) ? galat(400, "Pilihannya tidak dikenal.") : jawab(await perkiraanRinci(periode, tingkat as TingkatRamal, teks(q.get("cari"), 80)));
            case "keputusan": return jawab({ hariIni, hak, ...await isiKeputusan(hariIni) });
            case "simulasi": return jawab(await isiSimulasi());
            case "atur": { const [setelan, divisi] = await Promise.all([muatSetelan(), daftarDivisi()]); return jawab({ hak, setelan, divisi }); }
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[manajemen] baca", sebabGalat(e)); return galat(500, "Data manajemen gagal dibaca."); }
}

type Tindakan = { boleh: (a: Aktor) => boolean; tolak: string; jalan: (b: Obj, a: Aktor, hariIni: string) => Promise<object> };
const petugas = { boleh: (a: Aktor) => a.catat, tolak: "Tindakan ini hanya untuk petugas anggaran." }, pemutus = { boleh: (a: Aktor) => a.setuju, tolak: "Tindakan ini hanya untuk yang berwenang memutuskan." }, pembaca = { boleh: (a: Aktor) => a.lihat, tolak: "Favorit hanya untuk yang boleh melihat laba." }, pengatur = { boleh: (a: Aktor) => a.atur, tolak: "Tindakan ini hanya untuk yang berwenang mengatur batas dan perkiraan." };
const TINDAKAN: Record<string, Tindakan> = {
    usul: { ...petugas, jalan: (b, a, h) => usulAnggaran(b, h, a) }, putus: { ...pemutus, jalan: (b, a) => putusAnggaran(b, a) },
    ajukan: { ...petugas, jalan: (b, a) => ajukan(b, a) }, putusAjuan: { ...petugas, jalan: (b, a) => putusAjuan(b, a) }, tautkan: { ...petugas, jalan: (b, a) => tautkanJurnal(b, a) },
    keputusan: { ...pemutus, jalan: (b, a, h) => simpanKeputusan(b, h, a) }, evaluasi: { ...pemutus, jalan: (b, a) => tutupKeputusan(b, a) },
    koreksi: { ...pengatur, jalan: (b, a, h) => simpanKoreksi(b, h, a) }, setelan: { ...pengatur, jalan: (b, a) => simpanSetelan(b, a) },
    favorit: { ...pembaca, jalan: (b, a) => simpanFavorit(b, a) }, hapusFavorit: { ...pembaca, jalan: (b, a) => hapusFavorit(b, a) },
};

export async function POST(req: Request) {
    try {
        const { response, a } = masukManajemen(await resolveRequestPermissions(req));
        if (response) return response;
        const b = await req.json().catch(() => null) as Obj | null, t = b && typeof b === "object" && typeof b.aksi === "string" && Object.hasOwn(TINDAKAN, b.aksi) ? TINDAKAN[b.aksi] : null;
        if (!b || !t) return galat(400, "Tindakan tidak dikenal.");
        if (!t.boleh(a)) return galat(403, t.tolak);
        return jawab(await t.jalan(b, a, witaToday()));
    } catch (e) { console.error("[manajemen] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
