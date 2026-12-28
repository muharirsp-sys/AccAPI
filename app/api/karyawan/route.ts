/*
 * Tujuan: Karyawan (owner Q343-Q371, Q414, Q434, Q440). GET ?bagian=karyawan|ringkasan&bulan=|profil|cocokkan|susunan|hadir|ajuan|rangkaian|surat|rancang|akun|atur, ?jumlah=1 untuk Beranda. POST { aksi, ... }; dokumen dan laporan mesin dikirim sebagai form-data (data = JSON, berkas).
 * Caller: app/(dashboard)/karyawan, app/(dashboard)/page.tsx (ubin). Dependensi: lib/hr/*, lib/rbac/resolve. Izin: IZIN_HR; data pribadi dan dokumen hanya untuk `pribadi`, pengaduan tidak lewat rute ini.
 * Main Functions: GET, POST. Side Effects: lihat lib/hr/*. Tidak memanggil Accurate.
 */
import { witaToday } from "@/lib/beranda";
import { id, tanggal, teks } from "@/lib/gudang/aturan";
import { akhiriPakai, betulkan, imporMesin, jawabJanggal, pakaiPola, simpanPola } from "@/lib/hr/absen";
import { ajukan, putuskan, ubahCuti } from "@/lib/hr/ajuan";
import { JENIS_SURAT, type JenisSurat } from "@/lib/hr/aturan";
import { IZIN_GAJI } from "@/lib/gaji/aturan";
import { TIADA, karyawanAkun, masukHr, muatKaryawan, type Aktor, type Isian } from "@/lib/hr/dasar";
import { daftarAkun, isiAjuan, isiAtur, isiCocokkan, isiHadir, isiKaryawan, isiProfil, isiRangkaian, isiSurat, isiSusunan, jumlahHr } from "@/lib/hr/lihat";
import { akhiriMasa, akhiriTugas, aturKode, batalMasa, batalTugas, daftarkan, daftarkanBanyak, gabungkan, mulaiMasa, orangMesin, simpanBagian, simpanBerkas, simpanJabatan, simpanTugas, tutupBerkas, ubahKaryawan, ubahPribadi, type BerkasMasuk } from "@/lib/hr/orang";
import { aturPj, buatRangkaian, isiButir, tambahButir, tutupRangkaian } from "@/lib/hr/rangkaian";
import { isiRingkasan } from "@/lib/hr/ringkasan";
import { simpanSetelan } from "@/lib/hr/setelan";
import { batalSurat, rancangSurat, simpanSurat, terbitkanSurat } from "@/lib/hr/surat";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req), { response, a } = masukHr(gate);
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday(), hak = { id: a.id, karyawanId: (await karyawanAkun(a.id))?.id ?? null, kelola: a.kelola, pribadi: a.pribadi, hadir: a.hadir, atur: a.atur };
        if (q.get("jumlah") === "1") { if (!a.kelola) return jawab({ jumlah: 0, mendesak: 0 }); const n = await jumlahHr(a, hariIni); return jawab({ jumlah: n.ajuan + n.rangkaian + n.dekat, mendesak: n.rangkaian, ...n }); }
        if (!a.lihat) return galat(403, "Akun Anda belum diberi izin melihat data karyawan.");
        switch (q.get("bagian") ?? "karyawan") {
            case "karyawan": return jawab({ hariIni, hak, ...await isiKaryawan(a, hariIni) });
            case "ringkasan": { const b = teks(q.get("bulan"), 7) || hariIni.slice(0, 7); return /^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(b) && b <= hariIni.slice(0, 7) ? jawab({ hariIni, hak, ...await isiRingkasan(b, a, hariIni, !gate.response && gate.perms.has(IZIN_GAJI.lihat)) }) : galat(400, "Pilih bulan yang sudah berjalan."); }
            case "profil": { const k = id(q.get("id")), r = k ? await isiProfil(k, a, hariIni) : null; return r ? jawab({ hariIni, hak, ...r }) : galat(404, "Karyawan itu tidak ditemukan."); }
            case "cocokkan": return jawab({ hariIni, hak, ...await isiCocokkan() });
            case "susunan": return jawab({ hariIni, hak, ...await isiSusunan(hariIni) });
            case "hadir": { const t = tanggal(q.get("tanggal")) || hariIni; return t <= hariIni ? jawab({ hariIni, hak, ...await isiHadir(t) }) : galat(400, "Tanggal itu belum terjadi."); }
            case "ajuan": return jawab({ hariIni, hak, ...await isiAjuan(a, hariIni, q.get("semua") === "1") });
            case "rangkaian": return jawab({ hariIni, hak, rows: await isiRangkaian() });
            case "surat": return a.kelola ? jawab({ hariIni, hak, ...await isiSurat() }) : galat(403, "Surat karyawan hanya untuk petugas HRD.");
            case "rancang": {
                const j = teks(q.get("jenis"), 20), k = id(q.get("karyawanId")), t = tanggal(q.get("tanggal")) || hariIni;
                return !a.kelola ? galat(403, "Surat karyawan hanya untuk petugas HRD.") : k && Object.hasOwn(JENIS_SURAT, j) ? jawab(await rancangSurat(j as JenisSurat, k, t, "")) : galat(400, "Pilih jenis surat dan karyawannya.");
            }
            case "akun": return a.kelola ? jawab({ rows: await daftarAkun() }) : galat(403, "Daftar akun hanya untuk petugas HRD.");
            case "atur": return jawab({ hariIni, hak, ...await isiAtur() });
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[hrd] baca", sebabGalat(e)); return galat(500, "Data karyawan gagal dibaca."); }
}

type Tindakan = { boleh: (a: Aktor) => boolean; tolak: string; berkas?: true; jalan: (b: Isian, a: Aktor, hariIni: string, f: BerkasMasuk | null) => Promise<object> };
const hrd = { boleh: (a: Aktor) => a.kelola, tolak: "Tindakan ini hanya untuk petugas HRD." }, pribadi = { boleh: (a: Aktor) => a.pribadi, tolak: "Data pribadi dan dokumen hanya untuk petugas yang diberi izin itu." };
const hadir = { boleh: (a: Aktor) => a.hadir, tolak: "Tindakan ini hanya untuk petugas kehadiran." }, jadwal = { boleh: (a: Aktor) => a.hadir || a.atur, tolak: "Tindakan ini hanya untuk petugas kehadiran atau yang mengatur bagian Karyawan." }, atur = { boleh: (a: Aktor) => a.atur, tolak: "Tindakan ini hanya untuk yang mengatur bagian Karyawan." };
/** Mengajukan untuk orang lain dipakai HRD bagi karyawan yang tidak punya akun atau sedang tidak bisa mengajukan sendiri. */
const ajukanUntuk: Tindakan["jalan"] = async (b, a, h, f) => { const k = await muatKaryawan(id(b.karyawanId)); return k ? ajukan(b, f, k, a, h) : TIADA; };
const TINDAKAN: Record<string, Tindakan> = {
    bagian: { ...hrd, jalan: simpanBagian }, jabatan: { ...hrd, jalan: simpanJabatan }, daftarkan: { ...hrd, jalan: daftarkan }, daftarkanBanyak: { ...hrd, jalan: daftarkanBanyak }, orangMesin: { ...hrd, jalan: orangMesin }, ubah: { ...hrd, jalan: ubahKaryawan }, kode: { ...hrd, jalan: aturKode }, gabungkan: { ...hrd, jalan: gabungkan },
    mulaiMasa: { ...hrd, jalan: mulaiMasa }, akhiriMasa: { ...hrd, jalan: akhiriMasa }, batalMasa: { ...hrd, jalan: batalMasa }, tugas: { ...hrd, jalan: simpanTugas }, akhiriTugas: { ...hrd, jalan: akhiriTugas }, batalTugas: { ...hrd, jalan: batalTugas },
    rangkaian: { ...hrd, jalan: buatRangkaian }, pj: { ...hrd, jalan: aturPj }, tambahButir: { ...hrd, jalan: tambahButir }, tutupRangkaian: { ...hrd, jalan: tutupRangkaian }, butir: { ...hrd, jalan: isiButir },
    ajukan: { ...hrd, berkas: true, jalan: ajukanUntuk }, putus: { ...hrd, jalan: async (b, a, h) => putuskan(b, a, await karyawanAkun(a.id), h) }, cuti: { ...hrd, jalan: ubahCuti },
    surat: { ...hrd, jalan: simpanSurat }, terbitkan: { ...hrd, jalan: terbitkanSurat }, batalSurat: { ...hrd, jalan: batalSurat },
    pribadi: { ...pribadi, jalan: ubahPribadi }, berkas: { ...pribadi, berkas: true, jalan: (b, a, _h, f) => simpanBerkas(b, f, a) }, tutupBerkas: { ...pribadi, jalan: tutupBerkas },
    betulkan: { ...hadir, jalan: betulkan }, tanya: { ...hadir, jalan: jawabJanggal }, mesin: { ...hadir, berkas: true, jalan: (b, a, h, f) => imporMesin(b, f?.isi ?? null, a, h) },
    pola: { ...jadwal, jalan: simpanPola }, pakaiPola: { ...jadwal, jalan: pakaiPola }, akhiriPakai: { ...jadwal, jalan: akhiriPakai }, setelan: { ...atur, jalan: simpanSetelan },
};
export async function POST(req: Request) {
    try {
        const { response, a } = masukHr(await resolveRequestPermissions(req));
        if (response) return response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null;
        if (!t || (k.berkas && !t.berkas)) return galat(400, "Tindakan tidak dikenal.");
        return t.boleh(a) ? jawab(await t.jalan(k.b, a, witaToday(), k.berkas)) : galat(403, t.tolak);
    } catch (e) { console.error("[hrd] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
