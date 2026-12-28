/*
 * Tujuan: Rapat (owner Q764-Q773). GET ?bagian=datang|lalu(&cari)|tugas|isian, ?bagian=rapat|usulan|bahan&id=. POST { aksi, ... }.
 * Caller: app/(dashboard)/rapat. Dependensi: lib/rapat/{db,lihat}, lib/rbac/resolve. Main Functions: GET, POST.
 * Izin: terbuka untuk setiap akun yang masuk; hanya rapat yang diikutinya yang terbaca, kecuali rapat.semua. Membuat jadwal: rapat.buat. Mengubah: ketua dan notulis. Menerbitkan dan memeriksa hasil: ketua.
 * Side Effects: lihat lib/rapat/db. Tidak menulis ke Accurate.
 */
import { witaToday } from "@/lib/beranda";
import { id as idSah, teks } from "@/lib/gudang/aturan";
import type { Isian } from "@/lib/hr/dasar";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { batalkan, langkahKeputusan, ralat, simpanNotulen, simpanRapat, terbitkan, type AktorRapat } from "@/lib/rapat/db";
import { bahanRapat, daftarRapat, isianRapat, rincianRapat, tugasRapat, usulanAgenda } from "@/lib/rapat/lihat";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { akunUmum } from "@/lib/umum/dasar";

export const runtime = "nodejs";
export const maxDuration = 60;

const TIADA = () => galat(404, "Rapat itu tidak ditemukan, atau Anda tidak diundang.");
const aktor = async (session: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): Promise<AktorRapat> => ({ id: session.user.id, nama: session.user.name ?? session.user.id, izin, umum: await akunUmum(session, izin) });
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const hariIni = witaToday(), a = await aktor(gate.session, gate.perms), q = new URL(req.url).searchParams, id = idSah(q.get("id")), bagian = q.get("bagian") ?? "datang", isi = (x: object | null) => (x ? jawab({ hariIni, ...x }) : TIADA());
        switch (bagian) {
            case "datang": case "lalu": return isi(await daftarRapat(a, hariIni, { lalu: bagian === "lalu", cari: teks(q.get("cari"), 80) }));
            case "tugas": return isi(await tugasRapat(a, hariIni));
            case "isian": { const x = await isianRapat(a); return x ? isi(x) : galat(403, "Akun Anda belum diberi izin membuat jadwal rapat."); }
            case "rapat": return isi(id ? await rincianRapat(a, id, hariIni) : null);
            case "usulan": return isi(id ? await usulanAgenda(a, id, hariIni) : null);
            case "bahan": return isi(id ? await bahanRapat(a, id, hariIni) : null);
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[rapat] baca", sebabGalat(e)); return galat(500, "Data rapat gagal dibaca."); }
}

const TINDAKAN: Record<string, (b: Isian, a: AktorRapat, hariIni: string) => Promise<object>> = { simpan: simpanRapat, notulen: simpanNotulen, terbit: terbitkan, batal: batalkan, ralat, keputusan: langkahKeputusan };
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null;
        if (!t || k.berkas) return galat(400, "Tindakan tidak dikenal.");
        return jawab(await t(k.b, await aktor(gate.session, gate.perms), witaToday()));
    } catch (e) { console.error("[rapat] tulis", sebabGalat(e)); return galat(500, "Belum pasti tersimpan. Muat ulang layar sebelum mencoba lagi."); }
}
