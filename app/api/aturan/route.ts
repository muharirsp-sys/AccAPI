/*
 * Tujuan: Pusat Aturan (owner Q824-Q833, Q845-Q852). GET ?bagian=tugas|berlaku|buatan|bentuk | ?id= (satu versi aturan) | ?cari=<objek>&kata= (catatan untuk contoh dan pengecualian). POST { aksi, ... }.
 * Caller: app/(dashboard)/aturan. Dependensi: lib/aturan/*, lib/rbac/resolve. Main Functions: GET, POST.
 * Izin: tugas dari aturan dan aturan yang menjadi tanggung jawabnya terbuka untuk semua akun. Membaca: aturan.view, aturan.susun, atau aturan.sahkan. Menyusun dan mengusulkan pengecualian: aturan.susun. Mengesahkan: aturan.sahkan, bukan penyusunnya.
 * Side Effects: lihat lib/aturan/db. `susunAi` mengirim teks tersamar ke layanan AI. Tidak menulis ke Accurate dan tidak menahan transaksi.
 */
import { IZIN_ATURAN, aktorAturan, objekSah, type AktorAturan } from "@/lib/aturan/aturan";
import { daftarBerlaku } from "@/lib/aturan/berlaku";
import { ajukan, batal, cabutKecuali, cobaRancangan, henti, kembalikan, putusKecuali, sahkan, salin, simpan, tangani, tarik, usulKecuali } from "@/lib/aturan/db";
import { bentukAturan, daftarBuatan, rincianAturan, tugasAturan } from "@/lib/aturan/lihat";
import { cariCatatan } from "@/lib/aturan/mesin";
import { susunAi } from "@/lib/aturan/susun";
import { teks } from "@/lib/gudang/aturan";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { paragraf } from "@/lib/hr/setelan";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { hariIniWita } from "@/lib/tampil";

export const runtime = "nodejs";
export const maxDuration = 60;

const TUTUP = () => galat(403, "Akun Anda belum diberi izin Pusat Aturan. Hubungi Admin."), SUSUN = () => galat(403, "Akun Anda belum diberi izin menyusun aturan. Hubungi Admin.");
const hak = (a: AktorAturan) => ({ id: a.id, lihat: a.lihat, susun: a.susun, sahkan: a.sahkan });
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const q = new URL(req.url).searchParams, a = aktorAturan(gate.session.user, gate.perms), hariIni = hariIniWita(), akun = { hariIni, hak: hak(a) };
        if (q.has("id")) { const r = /^[0-9a-f-]{36}$/i.test(q.get("id") ?? "") ? await rincianAturan(a, q.get("id")!, hariIni) : null; return r ? jawab({ ...akun, ...r }) : galat(404, "Aturan itu tidak ditemukan, atau bukan untuk Anda."); }
        if (q.has("cari")) { const o = q.get("cari"), kata = teks(q.get("kata"), 100); return !a.susun ? SUSUN() : !objekSah(o) || kata.length < 3 ? galat(400, "Tulis paling sedikit tiga huruf.") : jawab({ rows: await cariCatatan(o, kata, hariIni) }); }
        switch (q.get("bagian") ?? "tugas") {
            case "tugas": return jawab({ ...akun, ...await tugasAturan(a) });
            case "berlaku": return a.lihat ? jawab({ ...akun, ...await daftarBerlaku(gate.perms, hariIni) }) : TUTUP();
            case "buatan": return jawab({ ...akun, rows: await daftarBuatan(a, hariIni) });
            case "bentuk": return a.susun ? jawab({ ...akun, ...await bentukAturan(hariIni) }) : SUSUN();
        }
        return galat(400, "Bagian itu tidak dikenal.");
    } catch (e) { console.error("[aturan] baca", sebabGalat(e)); return galat(500, "Pusat Aturan gagal dibaca."); }
}
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req), a = aktorAturan(gate.session.user, gate.perms), hariIni = hariIniWita();
        if (k instanceof Response) return k;
        if (!k.berkas) switch (k.b.aksi) {
            case "simpan": return jawab(await simpan(k.b, a, hariIni));
            case "coba": return jawab(await cobaRancangan(k.b, a, hariIni));
            case "ajukan": return jawab(await ajukan(k.b, a, hariIni));
            case "tarik": return jawab(await tarik(k.b, a, hariIni));
            case "batal": return jawab(await batal(k.b, a, hariIni));
            case "sahkan": return jawab(await sahkan(k.b, a, hariIni));
            case "kembalikan": return jawab(await kembalikan(k.b, a, hariIni));
            case "henti": return jawab(await henti(k.b, a, hariIni));
            case "salin": return jawab(await salin(k.b, a, hariIni));
            case "kecuali": return jawab(await usulKecuali(k.b, a, hariIni));
            case "putusKecuali": return jawab(await putusKecuali(k.b, a, hariIni));
            case "cabutKecuali": return jawab(await cabutKecuali(k.b, a));
            case "tangani": return jawab(await tangani(k.b, a));
            case "susunAi": {
                if (!gate.perms.has(IZIN_ATURAN.susun)) return SUSUN();
                const isi = paragraf(k.b.teks, 1500);
                return isi.length < 20 ? galat(400, "Tulis kebijakannya lebih lengkap.") : jawab({ rancangan: await susunAi(isi, gate.session.user) });
            }
        }
        return galat(400, "Tindakan tidak dikenal.");
    } catch (e) { console.error("[aturan] tulis", sebabGalat(e)); return galat(500, "Belum pasti tersimpan. Muat ulang layar sebelum mencoba lagi."); }
}
