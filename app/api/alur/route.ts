/*
 * Tujuan: Alur Kerja (owner Q814-Q823, Q849). GET ?bagian=tugas|kerja|alur|bersama|bentuk|mulai | ?id= (satu versi alur) | ?kerja= (satu pekerjaan) | ?banding= (rancangan dijalankan pada pekerjaan lama). POST { aksi, ... }.
 * Caller: app/(dashboard)/alur. Dependensi: lib/alur/*, lib/rbac/resolve. Main Functions: GET, POST.
 * Izin: tugasnya, pekerjaan yang diikutinya, dan alur yang boleh dimulainya terbuka untuk semua akun. Membaca semuanya: alur.view, alur.susun, atau alur.sahkan. Menyusun: alur.susun. Mengesahkan dan memindahkan pekerjaan ke versi baru: alur.sahkan, bukan penyusunnya. Mengalihkan: alur.sahkan atau penanggung jawab alurnya.
 * Side Effects: lihat lib/alur/{db,kerja}. `susunAi` mengirim teks tersamar ke layanan AI. Tidak menulis ke Accurate.
 */
import { IZIN_ALUR, aktorAlur, type AktorAlur } from "@/lib/alur/aturan";
import { ajukan, batal, cobaRancangan, henti, kembalikan, pilihanPetugas, sahkan, salin, simpan, simpanBersama, tarik } from "@/lib/alur/db";
import { alihkan, hentikan, mulaiKerja, pindahVersi, selesaikan } from "@/lib/alur/kerja";
import { bandingAlur, bentukAlur, daftarAlur, daftarBersama, daftarKerja, daftarMulai, rincianAlur, rincianKerja, tugasSaya } from "@/lib/alur/lihat";
import { susunAi } from "@/lib/alur/susun";
import { db } from "@/lib/db";
import { id as idSah } from "@/lib/gudang/aturan";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { paragraf } from "@/lib/hr/setelan";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { hariIniWita } from "@/lib/tampil";

export const runtime = "nodejs";
export const maxDuration = 60;

const TUTUP = () => galat(403, "Akun Anda belum diberi izin Alur Kerja. Hubungi Admin."), SUSUN = () => galat(403, "Akun Anda belum diberi izin menyusun alur kerja. Hubungi Admin.");
const HILANG = (apa: string) => galat(404, `${apa} itu tidak ditemukan, atau bukan untuk Anda.`);
const hak = (a: AktorAlur) => ({ id: a.id, lihat: a.lihat, susun: a.susun, sahkan: a.sahkan });
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const q = new URL(req.url).searchParams, a = aktorAlur(gate.session.user, gate.perms), hariIni = hariIniWita(), akun = { hariIni, hak: hak(a) };
        if (q.has("id")) { const i = idSah(q.get("id")), r = i ? await rincianAlur(a, i, hariIni) : null; return r ? jawab({ ...akun, ...r }) : HILANG("Alur"); }
        if (q.has("kerja")) { const i = idSah(q.get("kerja")), r = i ? await rincianKerja(a, i, hariIni) : null; return r ? jawab({ ...akun, ...r }) : HILANG("Pekerjaan"); }
        if (q.has("banding")) { const i = idSah(q.get("banding")), r = i ? await bandingAlur(a, i) : null; return r ? jawab(r) : HILANG("Alur"); }
        switch (q.get("bagian") ?? "tugas") {
            case "tugas": return jawab({ ...akun, ...await tugasSaya(a.id, hariIni) });
            case "kerja": return jawab({ ...akun, ...await daftarKerja(a, hariIni, q.get("selesai") === "1") });
            case "mulai": return jawab({ ...akun, rows: await daftarMulai(a, hariIni) });
            case "alur": return jawab({ ...akun, rows: await daftarAlur(a, hariIni) });
            case "bersama": return a.lihat ? jawab({ ...akun, rows: await daftarBersama(hariIni) }) : TUTUP();
            // Pemilihan orang untuk mengalihkan juga dipakai penanggung jawab alur, yang belum tentu punya izin menyusun.
            case "bentuk": return a.susun ? jawab({ ...akun, ...await bentukAlur(hariIni) }) : SUSUN();
        }
        return galat(400, "Bagian itu tidak dikenal.");
    } catch (e) { console.error("[alur] baca", sebabGalat(e)); return galat(500, "Alur Kerja gagal dibaca."); }
}
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req), a = aktorAlur(gate.session.user, gate.perms), hariIni = hariIniWita();
        if (k instanceof Response) return k;
        if (!k.berkas) switch (k.b.aksi) {
            case "mulai": return jawab(await mulaiKerja(k.b, a, hariIni));
            case "selesaikan": return jawab(await selesaikan(k.b, a, hariIni));
            case "alihkan": return jawab(await alihkan(k.b, a));
            case "hentikan": return jawab(await hentikan(k.b, a));
            case "pindah": return jawab(await pindahVersi(k.b, a, hariIni));
            case "simpan": return jawab(await simpan(k.b, a, hariIni));
            case "coba": return jawab(await cobaRancangan(k.b, a, hariIni));
            case "ajukan": return jawab(await ajukan(k.b, a, hariIni));
            case "tarik": return jawab(await tarik(k.b, a, hariIni));
            case "batal": return jawab(await batal(k.b, a, hariIni));
            case "sahkan": return jawab(await sahkan(k.b, a, hariIni));
            case "kembalikan": return jawab(await kembalikan(k.b, a, hariIni));
            case "henti": return jawab(await henti(k.b, a, hariIni));
            case "salin": return jawab(await salin(k.b, a, hariIni));
            case "bersama": return jawab(await simpanBersama(k.b, a));
            case "susunAi": {
                if (!gate.perms.has(IZIN_ALUR.susun)) return SUSUN();
                const isi = paragraf(k.b.teks, 3000);
                return isi.length < 20 ? galat(400, "Tulis prosedurnya lebih lengkap.") : jawab({ rancangan: await susunAi(isi, gate.session.user, await pilihanPetugas(db)) });
            }
        }
        return galat(400, "Tindakan tidak dikenal.");
    } catch (e) { console.error("[alur] tulis", sebabGalat(e)); return galat(500, "Belum pasti tersimpan. Muat ulang layar sebelum mencoba lagi."); }
}
