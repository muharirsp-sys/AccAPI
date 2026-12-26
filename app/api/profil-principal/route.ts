/*
 * Tujuan: Profil Principal (owner Q248-Q258). GET ?bagian=daftar|profil|banding|wilayah|ringkasan|rapat|kesepakatan|atur, ?jumlah=1 untuk Beranda. POST { aksi, ... }.
 * Caller: app/(dashboard)/profil-principal, app/(dashboard)/page.tsx (ubin). Dependensi: lib/profil-principal/*, lib/dana/aturan (izin), lib/rbac/resolve. Izin: IZIN_PROFIL; harga beli, untung, dan utang hanya untuk izin angka.
 * Main Functions: GET, POST. Side Effects: lihat lib/profil-principal/db. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { teks } from "@/lib/gudang/aturan";
import { JABATAN, JANGKA, susunKesepakatan, type Jabatan, type Jangka } from "@/lib/profil-principal/aturan";
import { daftarKesepakatan, janjiTerbuka, muatBiaya, putusKesepakatan, simpanBiaya, simpanKesepakatan, tandaiJanji, type Aktor } from "@/lib/profil-principal/db";
import { bandingkan, daftarPrincipal, muatSemua, profilPrincipal, ringkasan, wilayah } from "@/lib/profil-principal/lihat";
import { masukProfil } from "@/lib/profil-principal/masuk";
import { muatPeta } from "@/lib/profil-principal/peta";
import { susunRapat } from "@/lib/profil-principal/rapat";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

type Obj = Record<string, unknown>;
const galat = (status: number, error: string) => NextResponse.json({ error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: { status: number; error: string } }).galat; return g ? galat(g.status, g.error) : NextResponse.json({ ok: true, ...h }); };
const TIADA = "Principalnya tidak ditemukan, atau belum punya barang di Accurate.";

export async function GET(req: Request) {
    try {
        const { response, hak } = masukProfil(await resolveRequestPermissions(req));
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday(), code = teks(q.get("code"), 20);
        if (q.get("jumlah") === "1") { const j = await janjiTerbuka(hariIni); return jawab({ jumlah: j.length, mendesak: j.filter((x) => x.lewat).length }); }
        const kepala = (s: Awaited<ReturnType<typeof muatSemua>>) => ({ sampai: s.sampai, pada: s.pada, klaim: s.klaim });
        switch (q.get("bagian") ?? "daftar") {
            case "daftar": { const s = await muatSemua(hariIni); return jawab({ ...kepala(s), rows: daftarPrincipal(s, hak), janji: await janjiTerbuka(hariIni), hak, hariIni }); }
            case "profil": { const p = await profilPrincipal(code, hariIni, hak); return p ? jawab({ profil: p }) : galat(404, TIADA); }
            case "banding": { const s = await muatSemua(hariIni); return jawab({ ...kepala(s), rows: bandingkan(s, hak), wilayah: (await wilayah(s)).rows }); }
            case "ringkasan": {
                const j = q.get("jabatan") ?? "", k = q.get("jangka") ?? "";
                if (!Object.hasOwn(JABATAN, j) || !Object.hasOwn(JANGKA, k)) return galat(400, "Pilih jabatan dan jangka waktunya.");
                const s = await muatSemua(hariIni);
                return jawab({ ...kepala(s), ...await ringkasan(s, j as Jabatan, k as Jangka, hariIni, hak) });
            }
            case "rapat": { const r = await susunRapat(code, hariIni, hak); return r ? jawab(r) : galat(404, TIADA); }
            case "kesepakatan": { const [rows, peta] = await Promise.all([daftarKesepakatan(hariIni), muatPeta()]); return jawab({ rows, principal: [...peta.principal.values()].sort((x, y) => x.nama.localeCompare(y.nama)) }); }
            case "atur": return hak.angka ? jawab({ biaya: await muatBiaya() }) : galat(403, "Cara membagi biaya hanya untuk akun yang boleh melihat angka keuntungan.");
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[profil principal] baca", sebabGalat(e)); return galat(500, "Data principal gagal dibaca."); }
}

type Tindakan = { boleh: (a: Aktor) => boolean; tolak: string; jalan: (b: Obj, a: Aktor, hariIni: string) => Promise<object> };
const petugas = { boleh: (a: Aktor) => a.catat, tolak: "Tindakan ini hanya untuk petugas yang mencatat kesepakatan." };
const TINDAKAN: Record<string, Tindakan> = {
    // Hanya menyusun usulan dari catatan; tidak menyimpan apa pun.
    susun: { ...petugas, jalan: async (b, _a, h) => { const nama = (await muatPeta()).principal.get(teks(b.principal, 20))?.nama; return { janji: susunKesepakatan(typeof b.notulen === "string" ? b.notulen.slice(0, 20_000) : "", /^\d{4}-\d{2}-\d{2}$/.test(String(b.tanggal)) ? String(b.tanggal) : h, nama ? [nama] : []) }; } },
    kesepakatan: { ...petugas, jalan: (b, a, h) => simpanKesepakatan(b, h, a) },
    putus: { ...petugas, jalan: (b, a) => putusKesepakatan(b, a) },
    janji: { ...petugas, jalan: (b, a, h) => tandaiJanji(b, h, a) },
    biaya: { boleh: (a) => a.atur, tolak: "Cara membagi biaya hanya disahkan Kepala Finance.", jalan: (b, a) => simpanBiaya(b, a) },
};

export async function POST(req: Request) {
    try {
        const { response, a } = masukProfil(await resolveRequestPermissions(req));
        if (response) return response;
        const b = await req.json().catch(() => null) as Obj | null, t = b && typeof b === "object" && typeof b.aksi === "string" && Object.hasOwn(TINDAKAN, b.aksi) ? TINDAKAN[b.aksi] : null;
        if (!b || !t) return galat(400, "Tindakan tidak dikenal.");
        if (!t.boleh(a)) return galat(403, t.tolak);
        return jawab(await t.jalan(b, a, witaToday()));
    } catch (e) { console.error("[profil principal] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
