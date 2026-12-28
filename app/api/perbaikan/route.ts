/*
 * Tujuan: Usulan Perbaikan (owner Q854-Q863). GET ?bagian=saya|nilai|jalan|selesai (daftar) | ?bagian=tahap (lama tiap tahap) | ?bagian=laporan&bulan= | ?id= (satu usulan) | ?jumlah=1. POST { aksi, ... }.
 * Caller: app/(dashboard)/perbaikan, app/(dashboard)/saya, lib/beranda. Dependensi: lib/perbaikan/{aturan,db,lihat,tahap}, lib/rbac/resolve. Main Functions: GET, POST.
 * Izin: mengusulkan dan melihat usulan sendiri terbuka untuk semua akun. Menilai: perbaikan.nilai. Semua usulan, lama tiap tahap, dan laporan: perbaikan.nilai atau perbaikan.semua. Mengerjakan: penanggung jawabnya.
 * Side Effects: lihat lib/perbaikan/db. Tidak menulis ke Accurate.
 */
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { IZIN_PERBAIKAN, type AktorPerbaikan } from "@/lib/perbaikan/aturan";
import { ajukan, atur, bukaLagi, gabung, nilaiHasil, tarik, terapkan, terima, tolakUsulan, tulisWidget } from "@/lib/perbaikan/db";
import { daftarUsulan, jumlahUsulan, laporanBulan, rincianUsulan } from "@/lib/perbaikan/lihat";
import { lamaTahap } from "@/lib/perbaikan/tahap";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { hariIniWita } from "@/lib/tampil";

export const runtime = "nodejs";
export const maxDuration = 60;

const aktor = (s: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): AktorPerbaikan => ({ id: s.user.id, nama: s.user.name ?? s.user.id, nilai: izin.has(IZIN_PERBAIKAN.nilai), semua: izin.has(IZIN_PERBAIKAN.semua) });
const TUTUP = () => galat(403, "Bagian ini untuk yang menilai usulan dan pimpinan. Hubungi Admin.");
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const q = new URL(req.url).searchParams, a = aktor(gate.session, gate.perms), hariIni = hariIniWita(), bagian = q.get("bagian") ?? "saya", akun = { hariIni, nilai: a.nilai, semua: a.semua };
        if (q.get("jumlah") === "1") return jawab(await jumlahUsulan(a));
        if (q.has("id")) { const r = /^[0-9a-f-]{36}$/i.test(q.get("id") ?? "") ? await rincianUsulan(a, q.get("id")!, hariIni) : null; return r ? jawab({ ...akun, ...r }) : galat(404, "Usulan itu tidak ditemukan, atau bukan untuk Anda."); }
        switch (bagian) {
            case "saya": case "nilai": case "jalan": case "selesai": { const r = await daftarUsulan(a, bagian); return r ? jawab({ ...akun, ...r }) : TUTUP(); }
            case "tahap": return a.nilai || a.semua ? jawab({ ...akun, ...await lamaTahap(hariIni) }) : TUTUP();
            case "laporan": { const bulan = q.get("bulan") ?? hariIni.slice(0, 7); return !(a.nilai || a.semua) ? TUTUP() : /^20\d{2}-(0[1-9]|1[0-2])$/.test(bulan) ? jawab({ ...akun, ...await laporanBulan(a, bulan) }) : galat(400, "Bulannya belum benar."); }
        }
        return galat(400, "Bagian itu tidak dikenal.");
    } catch (e) { console.error("[perbaikan] baca", sebabGalat(e)); return galat(500, "Data usulan perbaikan gagal dibaca."); }
}
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req), a = aktor(gate.session, gate.perms), hariIni = hariIniWita();
        if (k instanceof Response) return k;
        if (!k.berkas) switch (k.b.aksi) {
            case "ajukan": return jawab(await ajukan(k.b, a));
            case "tarik": return jawab(await tarik(k.b, a));
            case "terima": return jawab(await terima(k.b, a, hariIni));
            case "tolak": return jawab(await tolakUsulan(k.b, a));
            case "gabung": return jawab(await gabung(k.b, a));
            case "atur": return jawab(await atur(k.b, a, hariIni));
            case "terap": return jawab(await terapkan(k.b, a));
            case "widget": return jawab(await tulisWidget(k.b, a));
            case "nilai": return jawab(await nilaiHasil(k.b, a, hariIni));
            case "buka": return jawab(await bukaLagi(k.b, a, hariIni));
        }
        return galat(400, "Tindakan tidak dikenal.");
    } catch (e) { console.error("[perbaikan] tulis", sebabGalat(e)); return galat(500, "Belum pasti tersimpan. Muat ulang layar sebelum mencoba lagi."); }
}
