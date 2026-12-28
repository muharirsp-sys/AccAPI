/*
 * Tujuan: Halaman Saya (owner Q356, Q360, Q368-Q370, Q432, Q433, Q438). GET = data milik akun ini; ?jumlah=1 untuk Beranda; ?bagian=aduan = pengaduan yang ditujukan kepadanya; ?bagian=penghasilan = slip dan insentif milik sendiri (Q381, Q400); ?bagian=barang (&kode= satu aset dari label QR) = barang, permintaan, dan laporan rusaknya (Q468, Q498, Q524), ?bagian=ruang = pemesanan, pemeriksaan tempat, dan dokumen yang ia urus (Q537, Q541, Q543), ?bagian=kinerja = angka berjalan dan penilaiannya, ?bagian=nilai&id= satu penilaian (Q391, Q393); ?bagian=pelatihan = materi dan kemampuannya, ?bagian=materi&id= satu materi (Q415). POST { aksi, ... }; lampiran pengajuan dikirim sebagai form-data (data = JSON, berkas).
 * Caller: app/(dashboard)/saya, app/(dashboard)/page.tsx (ubin). Dependensi: lib/hr/*, lib/gaji/saya, lib/{kinerja,pelatihan}/db, lib/rbac/resolve. Izin: semua akun yang masuk; tiap tindakan hanya untuk dirinya, timnya, atau pekerjaan yang ditugaskan kepadanya.
 * Main Functions: GET, POST. Side Effects: tulis hr.hadir, hr.ajuan, hr.rangkaian_butir, hr.aduan, hr.gaji_tanya, hr.kinerja_nilai, hr.kinerja_keberatan, hr.belajar, dan umum_* lewat lib/umum. Tidak memanggil Accurate.
 */
import { witaToday } from "@/lib/beranda";
import { dokumenHabis, dokumenSaya } from "@/lib/dokumen/lihat";
import { isiPenghasilan, tanyaSlip } from "@/lib/gaji/saya";
import { absen } from "@/lib/hr/absen";
import { alihkanAduan, buatAduan, daftarAduan, tulisAduan } from "@/lib/hr/aduan";
import { ajukan, putuskan } from "@/lib/hr/ajuan";
import { akunHr, karyawanAkun, tolak, type Aktor, type Isian, type Karyawan } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { isiButir } from "@/lib/hr/rangkaian";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { jumlahTanya } from "@/lib/persetujuan/lihat";
import { IZIN_ALUR } from "@/lib/alur/aturan";
import { jumlahTugasAlur } from "@/lib/alur/lihat";
import { jumlahTugasAturan } from "@/lib/aturan/lihat";
import { jumlahUsulan } from "@/lib/perbaikan/lihat";
import { IZIN_RAPAT } from "@/lib/rapat/aturan";
import { jumlahRapat } from "@/lib/rapat/lihat";
import { isiSaya, jumlahSaya } from "@/lib/hr/saya";
import { akunKinerja, keberatan, kinerjaSaya, rinciNilai, tanggapi } from "@/lib/kinerja/db";
import { akunLatih, belajar, bukaMateri, materiSaya } from "@/lib/pelatihan/db";
import { id, teks } from "@/lib/gudang/aturan";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { jawabSerah, langkahRusak, laporRusak } from "@/lib/umum/aset";
import { ajukanGanti, langkahMinta, simpanMinta } from "@/lib/umum/beli";
import { akunUmum } from "@/lib/umum/dasar";
import { catatKendaraan } from "@/lib/umum/kendaraan";
import { asetSaya, barangSaya, jumlahBarangSaya } from "@/lib/umum/saya";
import { cekJatuh, isiCek, pesan, tempatSaya, tutupPesan } from "@/lib/umum/tempat";

export const runtime = "nodejs";
/** Pemeriksaan tempat yang jatuh waktunya dan dokumen yang perlu diurus olehnya. */
const jumlahRuang = async (k: Karyawan | null, hariIni: string) => { if (!k) return 0; const [cek, dokumen] = await Promise.all([cekJatuh(k.id, hariIni), dokumenHabis(k.id, hariIni)]); return cek + dokumen; };
/** Tugas dari rapat (Q770), pertanyaan tentang pengajuannya (Q796), perbaikan yang dikerjakannya (Q858), tugas dari aturan usaha (Q825), dan langkah pada alur kerja (Q817); dikerjakan di layarnya masing-masing. */
const jumlahLuar = async (id: string, hariIni: string, izin: ReadonlySet<string>) => { const [rapat, tanya, usulan, aturan, alur] = await Promise.all([jumlahRapat(id, hariIni, izin.has(IZIN_RAPAT.semua)), jumlahTanya(id, hariIni), jumlahUsulan({ id, nama: "", nilai: false, semua: false }), jumlahTugasAturan(id), jumlahTugasAlur({ id, sahkan: izin.has(IZIN_ALUR.sahkan) }, hariIni)]); return { rapat, tanya, perbaikan: usulan.kerja, aturan, alur: alur.jumlah, alurLewat: alur.lewat }; };
const BELUM = tolak(409, "Akun Anda belum dihubungkan ke data karyawan. Hubungi HRD.");
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const a = akunHr(gate.session, gate.perms), q = new URL(req.url).searchParams, hariIni = witaToday();
        if (q.get("bagian") === "aduan") return a.aduan ? jawab({ hariIni, rows: await daftarAduan(a, "penerima") }) : galat(403, "Akun Anda tidak menerima pengaduan.");
        const k = await karyawanAkun(a.id);
        // Dibaca tersendiri supaya membuka Halaman Saya tidak menunggu hitungan insentif.
        if (q.get("bagian") === "penghasilan") return jawab({ hariIni, ...k ? await isiPenghasilan(k, hariIni) : { slip: [], insentif: [] } });
        if (q.get("bagian") === "kinerja" || q.get("bagian") === "nilai") {
            if (!k) return galat(409, BELUM.galat.error);
            const x = await akunKinerja(gate.session, gate.perms);
            if (q.get("bagian") === "kinerja") return jawab({ hariIni, ...await kinerjaSaya(k, hariIni) });
            const r = await rinciNilai(id(q.get("id")), x);
            return r?.hak.sendiri ? jawab({ hariIni, ...r }) : galat(404, "Penilaian itu tidak ditemukan.");
        }
        if (q.get("bagian") === "pelatihan" || q.get("bagian") === "materi") {
            if (!k) return galat(409, BELUM.galat.error);
            const r = q.get("bagian") === "pelatihan" ? await materiSaya(k, hariIni) : await bukaMateri(id(q.get("id")), k, hariIni);
            return r ? jawab({ hariIni, ...r }) : galat(404, "Materi itu tidak ditemukan atau sudah berganti versi.");
        }
        if (q.get("bagian") === "barang") {
            const u = await akunUmum(gate.session, gate.perms), kode = teks(q.get("kode"), 20).toUpperCase();
            if (!kode) return jawab({ hariIni, ...await barangSaya(u, hariIni) });
            const r = await asetSaya(kode, u, hariIni);
            return r ? jawab({ hariIni, petugas: Object.values(u.hak).some(Boolean), ...r }) : galat(404, `${kode} bukan barang yang tercatat Anda pegang atau pakai.`);
        }
        if (q.get("bagian") === "ruang") { if (!k) return galat(409, BELUM.galat.error); const [tempat, dokumen] = await Promise.all([akunUmum(gate.session, gate.perms).then((u) => tempatSaya(u, hariIni)), dokumenSaya(k.id)]); return jawab({ hariIni, ...tempat, dokumen }); }
        if (q.get("jumlah") === "1") { const [n, barang, ruang, luar] = await Promise.all([jumlahSaya(a, k, hariIni), akunUmum(gate.session, gate.perms).then(jumlahBarangSaya), jumlahRuang(k, hariIni), jumlahLuar(a.id, hariIni, gate.perms)]); return jawab({ terdaftar: Boolean(k), jumlah: n.ajuan + n.pekerjaan + n.aduan + n.nilai + n.materi + barang + ruang + luar.rapat + luar.tanya + luar.perbaikan + luar.aturan + luar.alur, ...n, barang, ruang, ...luar }); }
        const [saya, barang, ruang, luar] = await Promise.all([isiSaya(a, k, hariIni), akunUmum(gate.session, gate.perms).then(jumlahBarangSaya), jumlahRuang(k, hariIni), jumlahLuar(a.id, hariIni, gate.perms)]);
        return jawab({ hariIni, kini: new Date().toISOString(), terimaAduan: a.aduan, barang, ruang, ...luar, ...saya });
    } catch (e) { console.error("[saya] baca", sebabGalat(e)); return galat(500, "Data Anda gagal dibaca."); }
}

type Gate = { session: Parameters<typeof akunKinerja>[0]; perms: ReadonlySet<string> };
type Tindakan = { berkas?: true; jalan: (b: Isian, a: Aktor, k: Karyawan | null, hariIni: string, f: BerkasMasuk | null, g: Gate) => Promise<object> };
const TINDAKAN: Record<string, Tindakan> = {
    absen: { jalan: async (b, a, k) => (k ? absen(b, k, a) : BELUM) }, ajukan: { berkas: true, jalan: async (b, a, k, h, f) => (k ? ajukan(b, f, k, a, h) : BELUM) }, putus: { jalan: (b, a, k, h) => putuskan(b, a, k, h) },
    butir: { jalan: (b, a) => isiButir(b, a) }, aduan: { jalan: async (b, a, k, h) => (k ? buatAduan(b, k, a, h) : BELUM) }, tulisAduan: { jalan: (b, a) => tulisAduan(b, a) }, alihkanAduan: { jalan: (b, a) => alihkanAduan(b, a) },
    tanyaSlip: { jalan: async (b, _a, k) => (k ? tanyaSlip(b, k) : BELUM) },
    tanggapi: { jalan: async (b, _a, _k, _h, _f, g) => tanggapi(b, await akunKinerja(g.session, g.perms)) }, keberatan: { jalan: async (b, _a, _k, _h, _f, g) => keberatan(b, await akunKinerja(g.session, g.perms)) }, belajar: { jalan: async (b, _a, _k, h, _f, g) => belajar(b, await akunLatih(g.session, g.perms), h) },
    minta: { jalan: async (b, _a, _k, h, _f, g) => simpanMinta(b, await akunUmum(g.session, g.perms), h) }, langkahMinta: { jalan: async (b, _a, _k, h, _f, g) => langkahMinta(b, await akunUmum(g.session, g.perms), h) }, ganti: { berkas: true, jalan: async (b, _a, _k, h, f, g) => ajukanGanti(b, f, await akunUmum(g.session, g.perms), h) },
    jawabSerah: { jalan: async (b, _a, _k, _h, _f, g) => jawabSerah(b, await akunUmum(g.session, g.perms)) }, lapor: { berkas: true, jalan: async (b, _a, _k, h, f, g) => laporRusak(b, f, await akunUmum(g.session, g.perms), h) }, langkahRusak: { jalan: async (b, _a, _k, h, _f, g) => langkahRusak(b, await akunUmum(g.session, g.perms), h) },
    kendaraan: { berkas: true, jalan: async (b, _a, _k, h, f, g) => catatKendaraan(b, f, await akunUmum(g.session, g.perms), h) },
    pesan: { jalan: async (b, _a, _k, h, _f, g) => pesan(b, await akunUmum(g.session, g.perms), h) }, tutupPesan: { jalan: async (b, _a, _k, _h, _f, g) => tutupPesan(b, await akunUmum(g.session, g.perms)) }, isiCek: { berkas: true, jalan: async (b, _a, _k, h, f, g) => isiCek(b, f, await akunUmum(g.session, g.perms), h) },
};
export async function POST(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        const x = await bacaKiriman(req);
        if (x instanceof Response) return x;
        const aksi = x.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null, a = akunHr(gate.session, gate.perms);
        if (!t || (x.berkas && !t.berkas)) return galat(400, "Tindakan tidak dikenal.");
        return jawab(await t.jalan(x.b, a, await karyawanAkun(a.id), witaToday(), x.berkas, gate));
    } catch (e) { console.error("[saya] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
