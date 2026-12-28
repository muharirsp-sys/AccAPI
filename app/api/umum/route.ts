/*
 * Tujuan: Urusan Umum (owner Q468-Q543). GET ?bagian=permintaan|barang|gerak&id=|aset|rinci&id= atau &kode=|perbaikan|rusak&id=|hitung|hitungan&id=|tempat|rutin|pilihanRutin|pilihan, ?jumlah=1 untuk Beranda. POST { aksi, ... } atau multipart (data + berkas).
 * Caller: app/(dashboard)/umum, app/(dashboard)/page.tsx (ubin). Dependensi: lib/umum/*, lib/rbac/resolve. Izin: IZIN_UMUM. Permintaan dan laporan dari karyawan lewat /api/saya.
 * Main Functions: GET, POST. Side Effects: lihat lib/umum/{beli,aset,kendaraan,dasar}. Tidak memanggil Accurate.
 */
import { witaToday } from "@/lib/beranda";
import type { HakDokumen } from "@/lib/dokumen/aturan";
import { hakDokumen } from "@/lib/dokumen/db";
import { id, teks } from "@/lib/gudang/aturan";
import type { Isian } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { ajukanLepas, betulkanKm, bukaHitung, catatHitung, jawabSerah, langkahRusak, laporRusak, pasangBan, putusLepas, serahkan, simpanAset, tutupHitung } from "@/lib/umum/aset";
import type { HakUmum } from "@/lib/umum/aturan";
import { datangBeli, gerakBarang, langkahBeli, langkahMinta, putusGanti, simpanBarang, simpanBeli, simpanMinta } from "@/lib/umum/beli";
import { akunUmum, simpanSetelan, type AktorUmum } from "@/lib/umum/dasar";
import { batalCatat, catatKendaraan, selesaiKejadian } from "@/lib/umum/kendaraan";
import { daftarRutin, isiRutin, pilihanRutin, simpanRutin } from "@/lib/umum/rutin";
import { bukaPesan, isiCek, isiTempat, pesan, simpanCek, simpanRuang, tutupPesan } from "@/lib/umum/tempat";
import { isiAset, isiBarang, isiHitung, isiPermintaan, isiRusak, jumlahUmum, pilihanUmum, rinciAset, rinciBarang, rinciHitung, rinciRusak } from "@/lib/umum/lihat";

export const runtime = "nodejs";
export const maxDuration = 60;

const TERTUTUP = "Akun Anda belum diberi izin Urusan Umum. Permintaan dan laporan rusak ada di Halaman Saya.", boleh = (a: AktorUmum) => Object.values(a.hak).some(Boolean);
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = await akunUmum(gate.session, gate.perms), q = new URL(req.url).searchParams, hariIni = witaToday(), pilih = id(q.get("id")), hak = { ...a.hak, id: a.id, karyawanId: a.karyawan?.id ?? null };
        if (!boleh(a)) return galat(403, TERTUTUP);
        if (q.get("jumlah") === "1") return jawab(await jumlahUmum(a, hariIni));
        const satu = <T extends object>(r: T | null, apa: string) => (r ? jawab({ hariIni, hak, ...r }) : galat(404, `${apa} itu tidak ditemukan.`));
        switch (q.get("bagian") ?? "permintaan") {
            case "permintaan": return jawab({ hariIni, hak, ...await isiPermintaan(hariIni) });
            case "barang": return jawab({ hariIni, hak, rows: await isiBarang(hariIni) });
            case "gerak": return pilih ? jawab({ hariIni, rows: await rinciBarang(pilih) }) : galat(400, "Pilih barangnya.");
            case "aset": return jawab({ hariIni, hak, rows: await isiAset(hariIni) });
            case "rinci": { const kode = teks(q.get("kode"), 20).toUpperCase(); return pilih || kode ? satu(await rinciAset(pilih ? { id: pilih } : { kode }, hariIni, true), "Aset") : galat(400, "Pilih asetnya."); }
            case "perbaikan": return jawab({ hariIni, hak, rows: await isiRusak(hariIni) });
            case "rusak": return pilih ? satu(await rinciRusak(pilih), "Laporan") : galat(400, "Pilih laporannya.");
            case "hitung": return jawab({ hariIni, hak, rows: await isiHitung() });
            case "hitungan": return pilih ? satu(await rinciHitung(pilih), "Hitungan") : galat(400, "Pilih hitungannya.");
            case "tempat": return jawab({ hariIni, hak, ...await isiTempat(a, hariIni) });
            case "rutin": return jawab({ hariIni, hak, ...await daftarRutin(hariIni, a, hakDokumen(gate.perms)) });
            case "pilihanRutin": return a.hak.kelola ? jawab(await pilihanRutin(a, hakDokumen(gate.perms))) : galat(403, "Akun Anda belum diberi izin untuk tindakan ini.");
            case "pilihan": return jawab({ hariIni, hak, ...await pilihanUmum(hariIni) });
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[umum] baca", sebabGalat(e)); return galat(500, "Data Urusan Umum gagal dibaca."); }
}

/** `izin` diperiksa di sini sebelum tindakannya berjalan. Persetujuan juga memeriksa tingkatnya sendiri. */
type Tindakan = { izin: (keyof HakUmum)[]; berkas?: true; jalan: (b: Isian, a: AktorUmum, hariIni: string, f: BerkasMasuk | null, dokumen: HakDokumen) => Promise<object> };
const TINDAKAN: Record<string, Tindakan> = {
    barang: { izin: ["kelola"], jalan: simpanBarang }, gerak: { izin: ["kelola"], jalan: gerakBarang }, minta: { izin: ["kelola"], jalan: simpanMinta }, langkahMinta: { izin: ["kelola"], jalan: langkahMinta },
    beli: { izin: ["kelola"], jalan: simpanBeli }, langkahBeli: { izin: ["kelola", "setuju", "atas"], jalan: langkahBeli }, datang: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => datangBeli(b, f, a, h) }, putusGanti: { izin: ["bayar"], jalan: putusGanti },
    aset: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => simpanAset(b, f, a, h) }, serahkan: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => serahkan(b, f, a, h) }, jawabSerah: { izin: ["kelola"], jalan: jawabSerah }, ban: { izin: ["kelola"], jalan: pasangBan },
    lepas: { izin: ["kelola"], berkas: true, jalan: (b, a, _h, f) => ajukanLepas(b, f, a) }, putusLepas: { izin: ["kelola", "atas"], jalan: putusLepas }, bukaHitung: { izin: ["kelola"], jalan: bukaHitung }, catatHitung: { izin: ["kelola"], jalan: catatHitung }, tutupHitung: { izin: ["kelola"], jalan: tutupHitung },
    lapor: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => laporRusak(b, f, a, h) }, langkahRusak: { izin: ["kelola"], jalan: langkahRusak }, kendaraan: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => catatKendaraan(b, f, a, h) }, batalCatat: { izin: ["kelola"], jalan: batalCatat }, betulkanKm: { izin: ["kelola"], jalan: betulkanKm }, selesaiKejadian: { izin: ["kelola"], jalan: selesaiKejadian },
    ruang: { izin: ["kelola"], jalan: simpanRuang }, bukaPesan: { izin: ["kelola"], jalan: bukaPesan }, pesan: { izin: ["kelola"], jalan: pesan }, tutupPesan: { izin: ["kelola"], jalan: tutupPesan }, cek: { izin: ["kelola"], jalan: simpanCek }, isiCek: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => isiCek(b, f, a, h) },
    rutin: { izin: ["kelola"], jalan: (b, a, h, _f, d) => simpanRutin(b, a, h, d) }, isiRutin: { izin: ["kelola"], berkas: true, jalan: (b, a, h, f) => isiRutin(b, f, a, h) }, setelan: { izin: ["atur"], jalan: simpanSetelan },
};
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null, a = await akunUmum(gate.session, gate.perms);
        if (!t || (k.berkas && !t.berkas)) return galat(400, "Tindakan tidak dikenal.");
        return t.izin.some((x) => a.hak[x]) ? jawab(await t.jalan(k.b, a, witaToday(), k.berkas, hakDokumen(gate.perms))) : galat(403, boleh(a) ? "Akun Anda belum diberi izin untuk tindakan ini." : TERTUTUP);
    } catch (e) { console.error("[umum] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
