/*
 * Tujuan: Pekerjaan Otomatis (owner Q834-Q843). GET (daftar) | ?kode= (hasil 14 hari dan riwayat) | ?jumlah=1. POST { aksi: pemilik|jeda|lanjut, ... }.
 * Caller: app/(dashboard)/otomatis, lib/beranda. Dependensi: lib/otomatis/{aturan,db}, lib/rbac/resolve. Main Functions: GET, POST.
 * Izin: otomatis.view atau otomatis.atur. Menetapkan pemilik: otomatis.atur. Menjeda: otomatis.atur, pemilik, atau penanggung jawabnya; hanya pekerjaan yang aman dijeda.
 * Side Effects: lihat lib/otomatis/db. Tidak menjalankan pekerjaannya dan tidak menulis ke Accurate.
 */
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { IZIN_OTOMATIS_SEMUA, kodeKerja } from "@/lib/otomatis/aturan";
import { aktorOtomatis, daftarKerja, jeda, jumlahPerlu, lanjutkan, rincianKerja, simpanPemilik } from "@/lib/otomatis/db";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { hariIniWita } from "@/lib/tampil";

export const runtime = "nodejs";
export const maxDuration = 60;

const TUTUP = () => galat(403, "Akun Anda belum diberi izin Pekerjaan Otomatis. Hubungi Admin.");
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        if (!IZIN_OTOMATIS_SEMUA.some((k) => gate.perms.has(k))) return TUTUP();
        const q = new URL(req.url).searchParams, a = aktorOtomatis(gate.session, gate.perms), kini = new Date(), hariIni = hariIniWita(kini);
        if (q.get("jumlah") === "1") return jawab(await jumlahPerlu(a, hariIni));
        if (!q.has("kode")) return jawab({ hariIni, ...await daftarKerja(a, hariIni, kini) });
        const kode = kodeKerja(q.get("kode"));
        return kode ? jawab({ hariIni, ...await rincianKerja(kode, hariIni) }) : galat(404, "Pekerjaan itu tidak ada di daftar.");
    } catch (e) { console.error("[otomatis] baca", sebabGalat(e)); return galat(500, "Data pekerjaan otomatis gagal dibaca."); }
}
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        if (!IZIN_OTOMATIS_SEMUA.some((k) => gate.perms.has(k))) return TUTUP();
        const k = await bacaKiriman(req), a = aktorOtomatis(gate.session, gate.perms), hariIni = hariIniWita();
        if (k instanceof Response) return k;
        if (!k.berkas) switch (k.b.aksi) {
            case "pemilik": return jawab(await simpanPemilik(k.b, a));
            case "jeda": return jawab(await jeda(k.b, a, hariIni));
            case "lanjut": return jawab(await lanjutkan(k.b, a, hariIni));
        }
        return galat(400, "Tindakan tidak dikenal.");
    } catch (e) { console.error("[otomatis] tulis", sebabGalat(e)); return galat(500, "Belum pasti tersimpan. Muat ulang layar sebelum mencoba lagi."); }
}
