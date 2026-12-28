/*
 * Tujuan: Penilaian kinerja (owner Q385-Q394). GET ?bagian=daftar&masa=|rinci&id=|susunan, ?tim=1 untuk atasan, ?jumlah=1 untuk Beranda. POST { aksi, ... }.
 * Caller: app/(dashboard)/penilaian, app/(dashboard)/saya (penilaian tim), app/(dashboard)/page.tsx (ubin). Dependensi: lib/kinerja/*, lib/rbac/resolve. Izin: IZIN_KINERJA; atasan hanya melihat dan menilai timnya. Tanggapan karyawan lewat /api/saya.
 * Main Functions: GET, POST. Side Effects: lihat lib/kinerja/db. Tidak memanggil Accurate.
 */
import { witaToday } from "@/lib/beranda";
import { id, teks } from "@/lib/gudang/aturan";
import type { Isian } from "@/lib/hr/dasar";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { MASA } from "@/lib/kinerja/aturan";
import { akunKinerja, buatNilai, hitungUlang, isiKinerja, isiSusunan, jawabKeberatan, jumlahKinerja, langkahNilai, putusSusunan, rinciNilai, simpanNilai, simpanSusunan, type AktorKinerja } from "@/lib/kinerja/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

const TERTUTUP = "Akun Anda belum diberi izin melihat penilaian.";
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = await akunKinerja(gate.session, gate.perms), q = new URL(req.url).searchParams, hariIni = witaToday(), tim = q.get("tim") === "1", hak = { id: a.id, karyawanId: a.karyawan?.id ?? null, lihat: a.lihat, kelola: a.kelola, sahkan: a.sahkan };
        if (q.get("jumlah") === "1") return a.lihat ? jawab(await jumlahKinerja(a)) : galat(403, TERTUTUP);
        if (tim ? !a.karyawan : !a.lihat) return galat(403, TERTUTUP);
        switch (q.get("bagian") ?? "daftar") {
            case "daftar": { const m = teks(q.get("masa"), 7); return MASA.test(m) && m >= "2020" && m.slice(0, 4) <= hariIni.slice(0, 4) ? jawab({ hariIni, hak, ...await isiKinerja(m, a, hariIni, tim) }) : galat(400, "Pilih masa penilaiannya."); }
            case "rinci": { const { hak: boleh, ...r } = await rinciNilai(id(q.get("id")), a) ?? { hak: null }; return boleh ? jawab({ hariIni, hak: { ...hak, ...boleh }, ...r }) : galat(404, "Penilaian itu tidak ditemukan."); }
            case "susunan": return a.lihat ? jawab({ hariIni, hak, ...await isiSusunan(hariIni) }) : galat(403, TERTUTUP);
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[penilaian] baca", sebabGalat(e)); return galat(500, "Data penilaian gagal dibaca."); }
}

/** Tanpa `kelola`, tindakannya memeriksa sendiri siapa yang boleh, karena atasan mengerjakannya untuk timnya. */
type Tindakan = { kelola?: true; jalan: (b: Isian, a: AktorKinerja, hariIni: string) => Promise<object> };
const TINDAKAN: Record<string, Tindakan> = {
    susunan: { kelola: true, jalan: simpanSusunan }, putusSusunan: { jalan: putusSusunan }, buat: { jalan: buatNilai }, simpan: { jalan: simpanNilai }, hitung: { jalan: hitungUlang }, langkah: { jalan: langkahNilai }, jawabKeberatan: { jalan: jawabKeberatan },
};
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null, a = await akunKinerja(gate.session, gate.perms);
        if (!t || k.berkas) return galat(400, "Tindakan tidak dikenal.");
        return t.kelola && !a.kelola ? galat(403, "Tindakan ini hanya untuk petugas penilaian.") : jawab(await t.jalan(k.b, a, witaToday()));
    } catch (e) { console.error("[penilaian] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
