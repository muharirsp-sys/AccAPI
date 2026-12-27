/*
 * Tujuan: Aturan murni rekrutmen (owner Q406-Q414): izin, tahap kandidat, uraian jabatan, alur permintaan dan kandidat, dan hasil rekrutmen per asal lamaran.
 *   Tidak ada kandidat yang gugur otomatis (Q410): aplikasi hanya mencatat putusan orang beserta alasannya.
 * Caller: lib/rbac, lib/rekrutmen/db, app/api/rekrutmen, app/(dashboard)/rekrutmen, db/schema (tipe). Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (selisihHari).
 * Main Functions: uraiUraian, alurButuh, alurKandidat, nilaiKandidat, hasilRekrutmen. Side Effects: tidak ada.
 */
import { selisihHari } from "../hr/aturan";

export const IZIN_REKRUT = { ajukan: "rekrutmen.ajukan", kelola: "rekrutmen.kelola", sahkan: "rekrutmen.sahkan" } as const;
export const IZIN_REKRUT_SEMUA: readonly string[] = Object.values(IZIN_REKRUT);

export const TAHAP = { lamaran: "Lamaran diterima", administrasi: "Pemeriksaan berkas", tes: "Tes", wawancara_hrd: "Wawancara HRD", wawancara_user: "Wawancara kepala bagian", persetujuan: "Persetujuan", penawaran: "Penawaran kerja", diterima: "Diterima" } as const;
export type Tahap = keyof typeof TAHAP;
export const URUTAN = Object.keys(TAHAP) as Tahap[];
/** Nama tahap di tengah kalimat. Singkatan HRD tetap huruf besar. */
export const tahapKecil = (t: Tahap) => TAHAP[t][0].toLowerCase() + TAHAP[t].slice(1);
/** Tahap yang dinilai dengan ukuran dari uraian jabatan. */
export const TAHAP_NILAI = ["administrasi", "tes", "wawancara_hrd", "wawancara_user"] as const satisfies readonly Tahap[];
export type TahapNilai = (typeof TAHAP_NILAI)[number];
export const berikutnya = (t: Tahap): Tahap | null => URUTAN[URUTAN.indexOf(t) + 1] ?? null;

export const STATUS_BUTUH = { diajukan: "Menunggu persetujuan", disetujui: "Sedang dicari", ditolak: "Ditolak", terpenuhi: "Terpenuhi", batal: "Dibatalkan" } as const;
export type StatusButuh = keyof typeof STATUS_BUTUH;
export const STATUS_KANDIDAT = { berjalan: "Sedang diproses", diterima: "Diterima", berhenti: "Tidak dilanjutkan", mundur: "Mengundurkan diri" } as const;
export type StatusKandidat = keyof typeof STATUS_KANDIDAT;
export type Putusan = "lanjut" | "berhenti" | "mundur" | "catatan";
export const ASAL = ["Lowongan di internet", "Media sosial", "Rekomendasi karyawan", "Datang sendiri", "Sekolah atau kampus", "Penyalur tenaga kerja", "Karyawan sendiri", "Lainnya"] as const;

/** `tanya` = soal tes atau pertanyaan wawancaranya. Ukurannya sama untuk semua kandidat jabatan itu (Q412). */
export type UkuranKandidat = { id: string; tahap: TahapNilai; nama: string; tanya: string };
export type Uraian = { tanggung: string; syarat: string; ukuran: UkuranKandidat[] };
export type NilaiUkuran = { id: string; nama: string; nilai: number; bukti: string };
const kata = (v: unknown, maks: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, maks) : ""), alinea = (v: unknown, maks: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, maks) : "");
export function uraiUraian(v: unknown): Uraian | string {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, tanggung = alinea(o.tanggung, 4000), syarat = alinea(o.syarat, 4000), ukuran = Array.isArray(o.ukuran) ? o.ukuran as Record<string, unknown>[] : [];
    if (!tanggung || !syarat) return tanggung ? "Isi syaratnya." : "Isi tanggung jawabnya.";
    if (!ukuran.length || ukuran.length > 30) return "Isi 1 sampai 30 hal yang dinilai dari kandidat.";
    const r = ukuran.map((u) => ({ id: kata(u?.id, 40), tahap: kata(u?.tahap, 20) as TahapNilai, nama: kata(u?.nama, 80), tanya: alinea(u?.tanya, 600) }));
    if (r.some((u) => !u.id || !u.nama || !TAHAP_NILAI.includes(u.tahap))) return "Lengkapi nama dan tahap tiap hal yang dinilai.";
    if (new Set(r.map((u) => u.id)).size !== r.length || new Set(r.map((u) => `${u.tahap} ${u.nama.toUpperCase()}`)).size !== r.length) return "Ada hal yang sama dinilai dua kali di satu tahap.";
    return { tanggung, syarat, ukuran: r };
}
/** Kalimat = penilaiannya belum lengkap. Tiap angka 1 sampai 5 wajib disertai yang dilihat atau dijawab kandidat. */
export function uraiNilai(v: unknown, ukuran: readonly UkuranKandidat[]): NilaiUkuran[] | string {
    const isi = new Map((Array.isArray(v) ? v as Record<string, unknown>[] : []).map((x) => [kata(x?.id, 40), x])), r: NilaiUkuran[] = [];
    for (const u of ukuran) {
        const x = isi.get(u.id), nilai = x?.nilai, bukti = alinea(x?.bukti, 600);
        if (typeof nilai !== "number" || !Number.isInteger(nilai) || nilai < 1 || nilai > 5) return `Beri nilai 1 sampai 5 untuk ${u.nama}.`;
        if (!bukti) return `Tulis dasar nilai ${u.nama}.`;
        r.push({ id: u.id, nama: u.nama, nilai, bukti });
    }
    return r;
}

export const LANGKAH_BUTUH = { setuju: { dari: ["diajukan"], ke: "disetujui" }, tolak: { dari: ["diajukan"], ke: "ditolak" }, batal: { dari: ["diajukan", "disetujui"], ke: "batal" } } as const satisfies Record<string, { dari: readonly StatusButuh[]; ke: StatusButuh }>;
export type LangkahButuh = keyof typeof LANGKAH_BUTUH;
/** null = boleh. Mengesahkan permintaan sendiri boleh asal beralasan. */
export function alurButuh(b: { status: StatusButuh; berjalan: number }, l: LangkahButuh, p: { pemohon: boolean; kelola: boolean; sahkan: boolean }, alasan: string): string | null {
    const x: { dari: readonly StatusButuh[] } = LANGKAH_BUTUH[l];
    if (!x.dari.includes(b.status)) return `Permintaan ini sudah berstatus ${STATUS_BUTUH[b.status].toLowerCase()}. Muat ulang layar.`;
    if (l === "batal") return !p.pemohon && !p.kelola ? "Hanya pemohon atau HRD yang bisa membatalkan." : b.berjalan ? `Masih ada ${b.berjalan} kandidat yang diproses. Putuskan dulu mereka.` : alasan ? null : "Tulis alasan pembatalannya.";
    if (!p.sahkan) return "Akun Anda belum diberi izin menyetujui permintaan karyawan.";
    return l === "tolak" && !alasan ? "Tulis alasan penolakannya." : l === "setuju" && p.pemohon && !alasan ? "Ini permintaan Anda sendiri. Tulis alasannya." : null;
}
export type PihakRekrut = { kelola: boolean; sahkan: boolean; pemohon: boolean };
/** Siapa yang memutus di tahap itu: kepala bagian pada wawancaranya, yang berwenang pada persetujuan, dan HRD pada selebihnya. */
export const bolehTahap = (t: Tahap, p: PihakRekrut) => (t === "wawancara_user" ? p.pemohon || p.kelola : t === "persetujuan" ? p.sahkan : p.kelola);
/** null = boleh. `kurang` = hal di tahap ini yang belum dinilai siapa pun. */
export function alurKandidat(k: { tahap: Tahap; status: StatusKandidat; kurang: number }, putusan: Putusan, p: PihakRekrut, alasan: string): string | null {
    if (putusan === "catatan") return !(p.kelola || p.sahkan || p.pemohon) ? "Akun Anda tidak menangani kandidat ini." : alasan ? null : "Tulis catatannya.";
    if (k.status !== "berjalan") return `Kandidat ini sudah berstatus ${STATUS_KANDIDAT[k.status].toLowerCase()}. Muat ulang layar.`;
    if (putusan === "mundur") return !p.kelola ? "Pengunduran diri dicatat HRD." : alasan ? null : "Tulis alasan kandidat mengundurkan diri.";
    if (!bolehTahap(k.tahap, p)) return `Tahap ${TAHAP[k.tahap].toLowerCase()} diputuskan ${k.tahap === "persetujuan" ? "yang berwenang menyetujui" : k.tahap === "wawancara_user" ? "kepala bagian yang meminta atau HRD" : "HRD"}.`;
    if (putusan === "berhenti") return alasan.length >= 15 ? null : "Tulis alasannya, minimal 15 huruf, dan hanya tentang pekerjaannya.";
    if (k.tahap === "penawaran") return "Selesaikan lewat Terima sebagai karyawan.";
    return k.kurang ? `Masih ada ${k.kurang} hal yang belum dinilai di tahap ini.` : null;
}
/** Rata-rata per hal dulu, baru rata-rata semuanya, supaya hal yang dinilai banyak orang tidak lebih berat. */
export function nilaiKandidat(nilai: readonly NilaiUkuran[]): { rata: number | null; jumlah: number } {
    const per = new Map<string, number[]>();
    for (const n of nilai) per.set(n.id, [...(per.get(n.id) ?? []), n.nilai]);
    const rata = [...per.values()].map((x) => x.reduce((a, b) => a + b, 0) / x.length);
    return { rata: rata.length ? Math.round((rata.reduce((a, b) => a + b, 0) / rata.length) * 10) / 10 : null, jumlah: rata.length };
}
export type BahanHasil = { asal: string; melamar: string; status: StatusKandidat; diterima: string | null; diminta: string; biaya: number; wajib: number; lulus: number };
export type HasilAsal = { asal: string; pelamar: number; diterima: number; hari: number | null; biaya: number; perOrang: number | null; lulus: number | null };
/** Hanya jumlah, tanpa nama (Q413). `hari` = rata-rata sejak permintaannya diajukan sampai kandidatnya diterima. */
export function hasilRekrutmen(k: readonly BahanHasil[]): HasilAsal[] {
    const per = new Map<string, BahanHasil[]>();
    for (const x of k) per.set(x.asal, [...(per.get(x.asal) ?? []), x]);
    return [...per].map(([asal, x]) => {
        const t = x.filter((y) => y.status === "diterima" && y.diterima), biaya = x.reduce((n, y) => n + y.biaya, 0), wajib = t.reduce((n, y) => n + y.wajib, 0);
        return { asal, pelamar: x.length, diterima: t.length, hari: t.length ? Math.round(t.reduce((n, y) => n + selisihHari(y.diminta, y.diterima!), 0) / t.length) : null, biaya, perOrang: t.length ? Math.round(biaya / t.length) : null, lulus: wajib ? Math.round((t.reduce((n, y) => n + y.lulus, 0) / wajib) * 100) : null };
    }).sort((a, b) => b.diterima - a.diterima || b.pelamar - a.pelamar || a.asal.localeCompare(b.asal));
}
