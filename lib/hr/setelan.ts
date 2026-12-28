/*
 * Tujuan: Setelan HRD di app_setting('hrd'): lokasi kantor untuk absen, jatah cuti, hari pengingat, contoh surat, dan daftar pekerjaan karyawan masuk/pindah/keluar (owner Q354, Q355, Q357, Q359, Q366, Q368, Q414).
 *   Jatah cuti dan lokasi kantor kosong sampai HRD mengisinya; layar menyebutnya belum diatur, bukan memakai angka karangan.
 * Caller: ./{absen,ajuan,surat,rangkaian,lihat,saya}, app/api/karyawan. Uji: ./hr-pg.test.ts. Dependensi: ./aturan, lib/supervisor-review/ringkasan. Main Functions: muatSetelan, uraiSetelan, simpanSetelan, kantorTerdekat. Side Effects: SELECT dan tulis app_setting('hrd'), hr.jejak.
 */
import { eq } from "drizzle-orm";
import { appSetting } from "@/db/schema";
import { db } from "@/lib/db";
import { teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { haversineM } from "@/lib/supervisor-review/ringkasan";
import { JENIS_RANGKAIAN, JENIS_SURAT, type JenisRangkaian, type JenisSurat } from "./aturan";
import { BERUBAH, catat, kunci, tolak, type Aktor, type Isian, type Tolak } from "./dasar";

export const KUNCI_SETELAN = "hrd";
export type Kantor = { nama: string; lat: number; lng: number; radiusM: number };
export type ButirContoh = { bagian: string; isi: string };
/** Kepala dan penanda tangan surat; kosong = surat belum bisa diterbitkan. */
export type Kop = { perusahaan: string; alamat: string; kota: string; penanda: string; jabatan: string };
export type Setelan = { kop: Kop; kantor: Kantor[]; jatahCuti: number | null; cutiBulanMulai: number; ingat: number[]; kodeSurat: string; surat: Record<JenisSurat, { judul: string; isi: string }>; rangkaian: Record<JenisRangkaian, ButirContoh[]>; olehNama: string; versi: string };

const b = (bagian: string, ...isi: string[]): ButirContoh[] => isi.map((x) => ({ bagian, isi: x }));
const PENUTUP = "Demikian surat ini dibuat untuk dipergunakan sebagaimana mestinya.", ORANG = "Nama: {nama}\nNomor karyawan: {nomor}\nJabatan: {jabatan}\nBagian: {bagian}";
const surat = (judul: string, inti: string) => ({ judul, isi: `${inti}\n\n${PENUTUP}` });
/** Bawaan sampai HRD menggantinya dengan contoh resmi perusahaan. */
const AWAL: Omit<Setelan, "olehNama" | "versi"> = {
    kop: { perusahaan: "", alamat: "", kota: "", penanda: "", jabatan: "" }, kantor: [], jatahCuti: null, cutiBulanMulai: 12, ingat: [90, 60, 30, 7], kodeSurat: "HRD",
    surat: {
        keterangan: surat("Surat Keterangan Bekerja", `Yang bertanda tangan di bawah ini menerangkan bahwa:\n\n${ORANG}\n\nadalah benar karyawan perusahaan kami sejak {mulai_kerja} dengan status {ikatan}.\n\n{isi}`),
        pengangkatan: surat("Surat Pengangkatan", `Terhitung mulai {tanggal}, perusahaan mengangkat:\n\n${ORANG}\n\n{isi}`), mutasi: surat("Surat Mutasi", `Terhitung mulai {tanggal}, perusahaan memindahkan:\n\n${ORANG}\n\n{isi}`),
        promosi: surat("Surat Promosi", `Terhitung mulai {tanggal}, perusahaan menaikkan jabatan:\n\n${ORANG}\n\n{isi}`), penugasan: surat("Surat Perubahan Penugasan", `Terhitung mulai {tanggal}, penugasan karyawan berikut diubah:\n\n${ORANG}\n\n{isi}`),
        perpanjangan: surat("Surat Perpanjangan Kontrak", `Perusahaan memperpanjang kontrak kerja:\n\n${ORANG}\n\n{isi}`), tugas: surat("Surat Tugas", `Perusahaan menugaskan:\n\n${ORANG}\n\nuntuk melaksanakan:\n{isi}`),
        serah_terima: surat("Surat Serah Terima", `Pada {tanggal} telah dilakukan serah terima oleh:\n\n${ORANG}\n\nberupa:\n{isi}`), peringatan: surat("Surat Peringatan", `Berdasarkan pemeriksaan yang sudah disahkan, perusahaan memberikan peringatan kepada:\n\n${ORANG}\n\n{isi}`),
    },
    rangkaian: {
        masuk: [...b("HRD", "Periksa data pribadi dan dokumen", "Kenalkan perusahaan dan susunan bagian", "Atur jadwal kerja"), ...b("IT", "Buat akun aplikasi dan bagi izinnya"), ...b("Atasan", "Kenalkan pekerjaan dan aplikasinya", "Praktik dengan pendamping", "Nilai kesiapan bekerja sendiri")],
        mutasi: [...b("HRD", "Perbarui penugasan dan terbitkan surat"), ...b("IT", "Tinjau ulang izin aplikasi"), ...b("Atasan lama", "Serah terima pelanggan, target, dan pekerjaan yang tertunda", "Serah terima barang perusahaan yang dipegang"), ...b("Atasan baru", "Tetapkan target dan pekerjaan baru"), ...b("Finance", "Perbarui komponen penghasilan yang sudah disetujui")],
        keluar: [...b("Atasan", "Serah terima pekerjaan yang belum selesai", "Serah terima pelanggan yang ditangani"), ...b("Finance", "Periksa nota dan tagihan yang masih dipegang", "Periksa kasbon dan pertanggungjawaban", "Selesaikan insentif dan penghasilan terakhir"), ...b("Umum", "Terima kembali kendaraan dan barang perusahaan"), ...b("HRD", "Terima kembali dokumen perusahaan"), ...b("IT", "Nonaktifkan akun aplikasi sesuai tanggal keluar")],
    },
};
export async function muatSetelan(x: Pick<Tx, "select"> = db): Promise<Setelan> {
    const [r] = await x.select().from(appSetting).where(eq(appSetting.key, KUNCI_SETELAN)), o = (r ? JSON.parse(r.value) : {}) as Partial<Setelan>;
    return { ...AWAL, ...o, kop: { ...AWAL.kop, ...o.kop }, surat: { ...AWAL.surat, ...o.surat }, rangkaian: { ...AWAL.rangkaian, ...o.rangkaian }, olehNama: o.olehNama ?? "", versi: r?.updatedAt.toISOString() ?? "" };
}
/** Kantor yang radiusnya memuat titik ini; yang terdekat bila lebih dari satu. */
export const kantorTerdekat = (kantor: readonly Kantor[], t: { lat: number; lng: number }): Kantor | null =>
    kantor.map((k) => ({ k, m: haversineM(k, t) })).filter((x) => x.m <= x.k.radiusM).sort((p, q) => p.m - q.m)[0]?.k ?? null;

const bulat = (v: unknown, min: number, maks: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= maks ? v : null);
/** Teks panjang yang baris barunya tetap. */
export const paragraf = (v: unknown, maks: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, maks) : "");
type Isi = Omit<Setelan, "olehNama" | "versi">;
export function uraiSetelan(v: Isian): Isi | string {
    const kantor = (Array.isArray(v.kantor) ? v.kantor as Isian[] : []).map((k) => ({ nama: teks(k.nama, 80), lat: Number(k.lat), lng: Number(k.lng), radiusM: Number(k.radiusM) }));
    if (kantor.length > 30 || kantor.some((k) => !k.nama || !(Math.abs(k.lat) <= 90) || !(Math.abs(k.lng) <= 180) || (k.lat === 0 && k.lng === 0) || !(k.radiusM >= 20 && k.radiusM <= 2000))) return "Lengkapi nama dan titik tiap kantor. Jaraknya 20 sampai 2.000 meter.";
    if (new Set(kantor.map((k) => k.nama.toUpperCase())).size !== kantor.length) return "Ada dua kantor bernama sama.";
    const jatahCuti = v.jatahCuti === null ? null : bulat(v.jatahCuti, 0, 60), cutiBulanMulai = bulat(v.cutiBulanMulai, 0, 36), ingat = (Array.isArray(v.ingat) ? [...new Set(v.ingat)] : []).map((n) => bulat(n, 1, 365));
    if ((jatahCuti === null && v.jatahCuti !== null) || cutiBulanMulai === null) return "Jatah cuti 0 sampai 60 hari, dan mulai berhak 0 sampai 36 bulan.";
    if (!ingat.length || ingat.length > 6 || ingat.includes(null)) return "Isi 1 sampai 6 hari pengingat, masing-masing 1 sampai 365 hari.";
    const k = (v.kop ?? {}) as Isian, kop: Kop = { perusahaan: teks(k.perusahaan, 120), alamat: teks(k.alamat, 240), kota: teks(k.kota, 60), penanda: teks(k.penanda, 120), jabatan: teks(k.jabatan, 80) };
    const kodeSurat = teks(v.kodeSurat, 20).toUpperCase(), s = (v.surat ?? {}) as Record<string, Isian>, r = (v.rangkaian ?? {}) as Record<string, unknown>;
    if (!/^[A-Z0-9.-]{1,20}$/.test(kodeSurat)) return "Kode nomor surat hanya huruf, angka, titik, dan tanda hubung.";
    const surat = Object.fromEntries(Object.keys(JENIS_SURAT).map((k) => [k, { judul: teks(s[k]?.judul, 120), isi: paragraf(s[k]?.isi, 6000) }])) as Isi["surat"];
    if (Object.values(surat).some((x) => !x.judul || !x.isi)) return "Judul dan isi tiap contoh surat harus terisi.";
    const rangkaian = Object.fromEntries(Object.keys(JENIS_RANGKAIAN).map((k) => [k, (Array.isArray(r[k]) ? r[k] as Isian[] : []).map((x) => ({ bagian: teks(x.bagian, 60), isi: teks(x.isi, 300) }))])) as Isi["rangkaian"];
    if (Object.values(rangkaian).some((x) => !x.length || x.length > 60 || x.some((y) => !y.bagian || !y.isi))) return "Tiap daftar pekerjaan berisi 1 sampai 60 baris, dan tiap baris menyebut bagian serta pekerjaannya.";
    return { kop, kantor, jatahCuti, cutiBulanMulai, ingat: (ingat as number[]).sort((p, q) => q - p), kodeSurat, surat, rangkaian };
}
export async function simpanSetelan(v: Isian, a: Aktor): Promise<object | Tolak> {
    const isi = uraiSetelan(v);
    if (typeof isi === "string") return tolak(400, isi);
    return db.transaction(async (tx) => {
        await kunci(tx);
        const lama = await muatSetelan(tx);
        if (lama.versi !== teks(v.versi, 40)) return BERUBAH;
        const updatedAt = new Date(), value = JSON.stringify({ ...isi, olehNama: a.nama });
        await tx.insert(appSetting).values({ key: KUNCI_SETELAN, value, updatedAt }).onConflictDoUpdate({ target: appSetting.key, set: { value, updatedAt } });
        await catat(tx, null, "setelan", "Setelan HRD diubah", a, { isi: { kop: isi.kop, kantor: isi.kantor, jatahCuti: isi.jatahCuti, cutiBulanMulai: isi.cutiBulanMulai, ingat: isi.ingat, kodeSurat: isi.kodeSurat } });
        return { versi: updatedAt.toISOString() };
    });
}
