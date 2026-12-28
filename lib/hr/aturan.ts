/*
 * Tujuan: Aturan murni Karyawan dan kehadiran (owner Q343-Q371, Q414, Q432-Q434, Q438): izin, jenis dan status, jam kerja, penilaian satu hari, hari cuti, dan nama yang mungkin orang yang sama.
 *   Karyawan tidak bisa meminta koreksi absensi (Q367); yang tidak punya catatan tidak pernah otomatis dicap mangkir (Q365).
 * Caller: lib/rbac, lib/hr/*, app/api/{karyawan,saya}, app/(dashboard)/{karyawan,saya}. Uji: ./aturan.test.ts. Dependensi: lib/kalender-kerja, lib/off-program-control/holidays, lib/salesman-name, lib/supervisor-review/ringkasan (haversineM).
 * Main Functions: jamHari, tanggalKerja, nilaiHari, janggal, hariTerpakai, jatahCuti, alurAjuan, namaOrang, isiContoh. Side Effects: tidak ada.
 */
import { hariKerja, type UbahanKalender } from "../kalender-kerja";
import { isNationalHoliday } from "../off-program-control/holidays";
import { keKodeNama } from "../salesman-name";
import { haversineM } from "../supervisor-review/ringkasan";

export const IZIN_HR = { lihat: "karyawan.lihat", kelola: "karyawan.kelola", pribadi: "karyawan.pribadi", hadir: "karyawan.hadir", aduan: "karyawan.aduan", atur: "karyawan.atur" } as const;
export const IZIN_HR_SEMUA: readonly string[] = [IZIN_HR.lihat, IZIN_HR.kelola, IZIN_HR.pribadi, IZIN_HR.hadir, IZIN_HR.aduan, IZIN_HR.atur];

export const IKATAN = { tetap: "Tetap", kontrak: "Kontrak", percobaan: "Masa percobaan", harian: "Harian" } as const;
export type Ikatan = keyof typeof IKATAN;
export const JENIS_TUGAS = { utama: "Jabatan utama", tambahan: "Tugas tambahan", sementara: "Tugas sementara" } as const;
export type JenisTugas = keyof typeof JENIS_TUGAS;
export const JENIS_BERKAS = { kontrak: "Kontrak kerja", identitas: "Identitas", sertifikat: "Sertifikat", sim: "SIM", ijazah: "Ijazah", kesehatan: "Kesehatan", lain: "Lainnya" } as const;
export type JenisBerkas = keyof typeof JENIS_BERKAS;
export const JENIS_RANGKAIAN = { masuk: "Karyawan masuk", mutasi: "Pindah jabatan atau tugas", keluar: "Karyawan keluar" } as const;
export type JenisRangkaian = keyof typeof JENIS_RANGKAIAN;
export const JENIS_AJUAN = { cuti: "Cuti", izin: "Izin", sakit: "Sakit", lembur: "Lembur", data: "Perubahan data", surat: "Permintaan surat" } as const;
export type JenisAjuan = keyof typeof JENIS_AJUAN;
/** Yang membuat orang tidak bekerja pada tanggal itu. */
export const TIDAK_MASUK: readonly JenisAjuan[] = ["cuti", "izin", "sakit"];
export const STATUS_AJUAN = { atasan: "Menunggu atasan", hrd: "Menunggu HRD", disetujui: "Disetujui", dilaporkan: "Menunggu pemeriksaan hasil", selesai: "Selesai", ditolak: "Ditolak", batal: "Dibatalkan" } as const;
export type StatusAjuan = keyof typeof STATUS_AJUAN;
export const JENIS_SURAT = { keterangan: "Keterangan bekerja", pengangkatan: "Pengangkatan", mutasi: "Mutasi", promosi: "Promosi", penugasan: "Perubahan penugasan", perpanjangan: "Perpanjangan kontrak", tugas: "Surat tugas", serah_terima: "Serah terima", peringatan: "Peringatan" } as const;
export type JenisSurat = keyof typeof JENIS_SURAT;
export const KATEGORI_ADUAN = { atasan: "Atasan atau pimpinan", rekan: "Rekan kerja", keselamatan: "Keselamatan kerja", penghasilan: "Penghasilan", pelanggaran: "Dugaan pelanggaran", lain: "Lainnya" } as const;
export type KategoriAduan = keyof typeof KATEGORI_ADUAN;
export const STATUS_ADUAN = { baru: "Belum dibaca", diproses: "Sedang ditangani", selesai: "Selesai" } as const;
export type StatusAduan = keyof typeof STATUS_ADUAN;
/** Data pribadi yang perlu untuk administrasi (Q351): hanya pemegang izinnya dan orangnya sendiri yang melihat. */
export const PRIBADI = { ktp: "Nomor KTP", lahir_tempat: "Tempat lahir", lahir_tanggal: "Tanggal lahir", alamat: "Alamat tinggal", keluarga: "Status keluarga", darurat: "Kontak darurat", npwp: "NPWP", bpjs_kesehatan: "Nomor BPJS Kesehatan", bpjs_kerja: "Nomor BPJS Ketenagakerjaan", rekening: "Rekening gaji" } as const;
export type Pribadi = keyof typeof PRIBADI;
/** Pekerjaan resmi yang membuat orang absen di luar kantor (Q362). */
export const KEGIATAN = ["Rapat", "Pelatihan", "Penagihan", "Kunjungan toko", "Pengiriman", "Tugas luar lainnya"] as const;
/** Sebab lembur, dipilih supaya bisa dihitung per bagian (Q371). */
export const SEBAB_LEMBUR = { banyak: "Pekerjaan sedang banyak", tunggu: "Menunggu bagian lain", kurang_orang: "Kekurangan orang", sistem: "Kendala sistem", ulang: "Pekerjaan diulang", jadwal: "Jadwal kurang sesuai", lain: "Sebab lain" } as const;
export type SebabLembur = keyof typeof SEBAB_LEMBUR;

// ---------------------------------------------------------------- jam kerja
export const HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"] as const;
export type JamHari = { masuk: string; pulang: string } | null;
export const JAM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const menit = (j: string) => Number(j.slice(0, 2)) * 60 + Number(j.slice(3));
/** 0 = Senin. */
export const urutHari = (t: string) => (new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7;
export const geser = (t: string, n: number) => { const d = new Date(`${t}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const selisihHari = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** Jam WITA pada tanggal itu sebagai waktu. */
export const saat = (t: string, jam: string) => Date.parse(`${t}T${jam}:00+08:00`);

export type Pakai = { lingkup: "semua" | "bagian" | "orang"; lingkupId: string | null; polaId: string; mulai: string; selesai: string | null; urut: number };
export type Pola = { id: string; jam: JamHari[]; toleransi: number };
const TINGKAT = { orang: 3, bagian: 2, semua: 1 } as const;
/** Jadwal orang mengalahkan jadwal bagiannya, lalu jadwal semua karyawan; di tingkat yang sama yang terakhir ditetapkan. `null` = jadwalnya belum ditetapkan. */
export function polaHari(t: string, orang: { id: string; bagianId: string | null }, pakai: readonly Pakai[], pola: ReadonlyMap<string, Pola>): Pola | null {
    const p = pakai.filter((x) => x.mulai <= t && (!x.selesai || x.selesai >= t) && (x.lingkup === "semua" || (x.lingkup === "orang" ? x.lingkupId === orang.id : x.lingkupId !== null && x.lingkupId === orang.bagianId)))
        .sort((a, b) => TINGKAT[b.lingkup] - TINGKAT[a.lingkup] || b.urut - a.urut)[0];
    return p ? pola.get(p.polaId) ?? null : null;
}
/** `libur` = bukan hari kerja menurut jadwalnya, libur nasional, atau diliburkan di kalender kerja; `belum` = jadwalnya belum ditetapkan. Minggu mengikuti jadwal, karena bagian tertentu bekerja hari itu. */
export function jamHari(t: string, pola: Pola | null, kalender: readonly UbahanKalender[]): { jam: NonNullable<JamHari>; toleransi: number } | "libur" | "belum" {
    if (!pola) return "belum";
    const jam = pola.jam[urutHari(t)], ubah = kalender.filter((u) => u.tanggal === t && !u.principle).at(-1);
    return jam && (ubah ? ubah.kerja : !isNationalHoliday(new Date(`${t}T12:00:00`))) ? { jam, toleransi: pola.toleransi } : "libur";
}

const lewatMalam = (j: { masuk: string; pulang: string }) => menit(j.pulang) <= menit(j.masuk);
const JAM_MS = 3_600_000, SEHARI_KERJA = 18 * JAM_MS, akhirKerja = (t: string, j: { masuk: string; pulang: string }) => saat(lewatMalam(j) ? geser(t, 1) : t, j.pulang), diWita = (ms: number) => new Date(ms + 8 * JAM_MS).toISOString();
type Jadwal = (t: string) => ReturnType<typeof jamHari>;
const DATANG_AWAL = 4 * JAM_MS, PULANG_AKHIR = 8 * JAM_MS;
/** Hari kerja pemilik satu waktu menurut jadwalnya saja: sejak 4 jam sebelum jam masuk sampai 8 jam sesudah jam pulang, dan hari yang lebih baru didahulukan. Bila jeda dari pulang kemarin pendek, misalnya saat berganti dari shift malam, batasnya di tengah jeda itu. `null` = di luar jam kerja mana pun.
 *  ponytail: yang selesai shift malam lalu bekerja lagi siangnya di hari libur, sebelum 8 jam itu lewat, terbaca sebagai lembur shift malamnya. Petugas membetulkannya di layar Kehadiran. */
export function hariJadwal(pada: Date, jadwal: Jadwal): string | null {
    const p = pada.getTime(), hari = diWita(p).slice(0, 10);
    return [geser(hari, 1), hari, geser(hari, -1)].find((t) => {
        const j = jadwal(t), k = jadwal(geser(t, -1)); if (typeof j !== "object") return false;
        const masuk = saat(t, j.jam.masuk), dibuka = Math.max(masuk - DATANG_AWAL, typeof k === "object" ? (masuk + akhirKerja(geser(t, -1), k.jam)) / 2 : 0);
        return p >= dibuka && p <= akhirKerja(t, j.jam) + PULANG_AKHIR;
    }) ?? null;
}
export type SudahMasuk = { kemarin: Date | null; hariIni: boolean };
/** Hari kerja pemilik satu absen (Q364). `sudah` = absen masuk yang tercatat kemarin dan hari ini.
 *  Pulang ikut absen masuk kemarin bila jaraknya masih wajar untuk satu hari kerja, jadi shift malam, kerja di hari libur, dan lembur lewat tengah malam tidak terpecah dua. Yang lupa absen masuk ikut jadwalnya.
 *  Masuk ikut hari yang jam mulainya paling dekat: yang terlambat sesudah tengah malam milik shift kemarin, yang datang menjelang shift pukul 00.00 milik besok. */
export function tanggalKerja(arah: "masuk" | "pulang", pada: Date, sudah: SudahMasuk, jadwal: Jadwal): string {
    const p = pada.getTime(), hari = diWita(p).slice(0, 10), kemarin = geser(hari, -1), besok = geser(hari, 1);
    if (arah === "pulang") return !sudah.hariIni && ((sudah.kemarin && p - sudah.kemarin.getTime() <= SEHARI_KERJA) || hariJadwal(pada, jadwal) === kemarin) ? kemarin : hari;
    const jarak = (t: string) => { const j = jadwal(t); return typeof j === "object" ? Math.abs(p - saat(t, j.jam.masuk)) : Infinity; }, k = jadwal(kemarin);
    if (!sudah.kemarin && typeof k === "object" && lewatMalam(k.jam) && p < akhirKerja(kemarin, k.jam) && jarak(kemarin) < jarak(hari)) return kemarin;
    return jarak(besok) <= DATANG_AWAL && jarak(besok) < jarak(hari) ? besok : hari;
}
/** Hari kerja pemilik ketukan mesin tanpa keterangan. Di luar jam kerja mana pun, ketukan dini hari menutup hari kemarin yang sudah dimulai, misalnya lembur di hari libur. */
export function hariKetukan(pada: Date, mulaiKemarin: Date | null, jadwal: Jadwal): string {
    const p = pada.getTime(), hari = diWita(p).slice(0, 10), menutup = mulaiKemarin && p - mulaiKemarin.getTime() <= SEHARI_KERJA && (typeof jadwal(hari) === "object" || p < saat(hari, "06:00"));
    return hariJadwal(pada, jadwal) ?? (menutup ? geser(hari, -1) : hari);
}
/** Satu-satunya ketukan tanpa keterangan pada satu hari kerja: masuk atau pulang, menurut jam kerja yang paling dekat. Tanpa jadwal dianggap masuk. */
export function arahTunggal(t: string, pada: Date, jadwal: Jadwal): "masuk" | "pulang" {
    const p = pada.getTime(), j = jadwal(t);
    return typeof j === "object" && Math.abs(p - akhirKerja(t, j.jam)) < Math.abs(p - saat(t, j.jam.masuk)) ? "pulang" : "masuk";
}

// ---------------------------------------------------------------- menilai satu hari (Q360-Q366)
export type Catatan = { arah: "masuk" | "pulang"; pada: Date; sumber: "aplikasi" | "mesin" | "petugas" };
/** Bukti kerja lapangan yang dibaca dari kunjungan toko dan perjalanan driver. */
export type BuktiKerja = { jenis: "kunjungan" | "pengiriman"; pertama: Date; terakhir: Date; jumlah: number };
export const STATUS_HARI = { hadir: "Hadir", telat: "Terlambat", cuti: "Cuti", izin: "Izin", sakit: "Sakit", libur: "Libur", menunggu: "Belum jam masuk", belum: "Belum ada catatan" } as const;
export type StatusHari = keyof typeof STATUS_HARI;
export type NilaiHari = { status: StatusHari; masuk: Date | null; pulang: Date | null; telat: number; jadwal: string; dari: string };
const selisihMenit = (a: number, b: number) => Math.floor((a - b) / 60_000);
/** Yang dicatat orang lebih kuat daripada bukti lapangan. Kunjungan terakhir bukan jam pulang, jadi hanya disebut sebagai buktinya. Catatan petugas menggantikan yang lain (Q367: hanya petugas yang membetulkan). */
export function nilaiHari(t: string, x: { jadwal: ReturnType<typeof jamHari>; catatan: readonly Catatan[]; bukti: readonly BuktiKerja[]; ajuan: "cuti" | "izin" | "sakit" | null; kini: Date }): NilaiHari {
    const ambil = (arah: Catatan["arah"]) => { const semua = x.catatan.filter((c) => c.arah === arah), p = semua.filter((c) => c.sumber === "petugas"), pakai = (p.length ? p.slice(-1) : semua).map((c) => c.pada.getTime()); return pakai.length ? (arah === "masuk" ? Math.min(...pakai) : Math.max(...pakai)) : null; };
    const m = ambil("masuk"), p = ambil("pulang"), buktiM = x.bukti.length ? Math.min(...x.bukti.map((b) => b.pertama.getTime())) : null, masuk = m ?? buktiM, kerja = typeof x.jadwal === "object" ? x.jadwal : null;
    const jadwal = kerja ? `${kerja.jam.masuk} sampai ${kerja.jam.pulang}` : x.jadwal === "libur" ? "Libur" : "Jadwal belum ditetapkan";
    const dari = m !== null ? "" : x.bukti.map((b) => `${b.jumlah} ${b.jenis === "kunjungan" ? "kunjungan toko" : "perjalanan kirim"}${b.terakhir > b.pertama ? `, terakhir ${diWita(b.terakhir.getTime()).slice(11, 16).replace(":", ".")}` : ""}`).join(", ");
    const dasar = { masuk: masuk === null ? null : new Date(masuk), pulang: p === null ? null : new Date(p), telat: 0, jadwal, dari };
    if (masuk !== null || p !== null) {
        // Bukti lapangan tidak dipakai menilai terlambat: kunjungan pertama bukan jam mulai kerja.
        const telat = kerja && m !== null ? selisihMenit(m, saat(t, kerja.jam.masuk)) : 0, lambat = kerja && telat > kerja.toleransi ? telat : 0;
        return { ...dasar, telat: lambat, status: lambat ? "telat" : "hadir" };
    }
    // Libur di tengah cuti atau sakit tetap libur, supaya rekapnya sama dengan jatah yang terpakai.
    if (x.jadwal === "libur") return { ...dasar, status: "libur" };
    if (x.ajuan) return { ...dasar, status: x.ajuan };
    return { ...dasar, status: kerja && x.kini.getTime() < saat(t, kerja.jam.masuk) + kerja.toleransi * 60_000 ? "menunggu" : "belum" };
}

export const JANGGAL = {
    tanpa_lokasi: "Lokasi tidak terbaca", jam_beda: "Jam ponsel berbeda dari jam server", dobel: "Absen lebih dari sekali", tanpa_pulang: "Masuk tanpa pulang", tanpa_masuk: "Pulang tanpa masuk", saat_tidak_masuk: "Absen pada hari cuti, izin, atau sakit", mesin_beda: "Mesin dan aplikasi berbeda", lompat: "Berpindah terlalu cepat",
} as const;
export type JenisJanggal = keyof typeof JANGGAL;
export type Titik = { pada: Date; lat: number; lng: number; nama: string };
export const BATAS_JANGGAL = { jamMenit: 10, mesinMenit: 30, kmJam: 150, jarakM: 3000 } as const;
/** Bahan untuk bertanya, bukan kesimpulan pelanggaran (Q365). `rinci` = kalimat yang tampil. */
export function janggal(x: { catatan: readonly (Catatan & { selisihJam: number | null; tanpaLokasi?: boolean })[]; ajuan: "cuti" | "izin" | "sakit" | null; titik: readonly Titik[]; tutup: boolean }): { jenis: JenisJanggal; rinci: string }[] {
    const h: { jenis: JenisJanggal; rinci: string }[] = [], beda = x.catatan.filter((c) => c.sumber === "aplikasi" && c.selisihJam !== null && Math.abs(c.selisihJam) > BATAS_JANGGAL.jamMenit);
    if (beda.length) h.push({ jenis: "jam_beda", rinci: `Jam ponsel ${beda[0].selisihJam! > 0 ? "lebih cepat" : "lebih lambat"} ${Math.abs(beda[0].selisihJam!)} menit.` });
    const gelap = x.catatan.filter((c) => c.tanpaLokasi).map((c) => c.arah);
    if (gelap.length) h.push({ jenis: "tanpa_lokasi", rinci: `Ponselnya tidak membagikan lokasi saat absen ${[...new Set(gelap)].join(" dan ")}.` });
    const dibetulkan = x.catatan.some((c) => c.sumber === "petugas");
    for (const arah of ["masuk", "pulang"] as const) {
        const app = x.catatan.filter((c) => c.arah === arah && c.sumber === "aplikasi"), mesin = x.catatan.filter((c) => c.arah === arah && c.sumber === "mesin");
        if (app.length > 1 && !dibetulkan) h.push({ jenis: "dobel", rinci: `${app.length} kali absen ${arah} dari ponsel.` });
        if (app.length && mesin.length && !dibetulkan) { const d = Math.abs(selisihMenit(app[0].pada.getTime(), mesin[0].pada.getTime())); if (d > BATAS_JANGGAL.mesinMenit) h.push({ jenis: "mesin_beda", rinci: `Absen ${arah} di mesin dan di ponsel berbeda ${d} menit.` }); }
    }
    const ada = (arah: Catatan["arah"]) => x.catatan.some((c) => c.arah === arah);
    if (x.tutup && ada("masuk") && !ada("pulang")) h.push({ jenis: "tanpa_pulang", rinci: "Tidak ada catatan pulang." });
    if (x.tutup && ada("pulang") && !ada("masuk")) h.push({ jenis: "tanpa_masuk", rinci: "Tidak ada catatan masuk." });
    if (x.ajuan && x.catatan.length) h.push({ jenis: "saat_tidak_masuk", rinci: `Ada absen, padahal ${JENIS_AJUAN[x.ajuan].toLowerCase()} pada hari itu sudah disetujui.` });
    const urut = [...x.titik].sort((a, b) => a.pada.getTime() - b.pada.getTime());
    for (let i = 1; i < urut.length; i++) {
        const [a, b] = [urut[i - 1], urut[i]], m = haversineM(a, b), jam = Math.max((b.pada.getTime() - a.pada.getTime()) / 3_600_000, 1 / 60);
        if (m > BATAS_JANGGAL.jarakM && m / 1000 / jam > BATAS_JANGGAL.kmJam) { h.push({ jenis: "lompat", rinci: `${a.nama} ke ${b.nama} berjarak ${(m / 1000).toFixed(1).replace(".", ",")} km dalam ${Math.round(jam * 60)} menit.` }); break; }
    }
    return h;
}

// ---------------------------------------------------------------- cuti (Q368, Q369)
/** Tanggal yang benar-benar memakai jatah: hari kerja menurut jadwalnya. `belum` = ada tanggal yang jadwalnya belum ditetapkan, jadi jumlahnya memakai kalender kerja. */
export function hariTerpakai(dari: string, sampai: string, jadwal: (t: string) => ReturnType<typeof jamHari>, kalender: readonly UbahanKalender[]): { hari: string[]; belum: boolean } {
    const hari: string[] = []; let belum = false;
    for (let t = dari; t <= sampai; t = geser(t, 1)) { const j = jadwal(t); if (j === "belum") { belum = true; if (hariKerja(t, kalender)) hari.push(t); } else if (j !== "libur") hari.push(t); }
    return { hari, belum };
}
/** `null` = jatahnya belum diatur HRD. Berhak sesudah `bulanMulai` bulan bekerja; tahun pertama tidak dihitung sebagian supaya aturannya sama dengan yang tertulis. */
export function jatahCuti(tahun: number, masukKerja: string, a: { jatah: number | null; bulanMulai: number }): { jatah: number; mulai: string } | null {
    if (a.jatah === null) return null;
    const [y, m, d] = masukKerja.split("-").map(Number), akhir = new Date(Date.UTC(y, m - 1 + a.bulanMulai + 1, 0)).getUTCDate(), mulai = new Date(Date.UTC(y, m - 1 + a.bulanMulai, Math.min(d, akhir))).toISOString().slice(0, 10);
    return { jatah: mulai <= `${tahun}-12-31` ? a.jatah : 0, mulai };
}

// ---------------------------------------------------------------- alur pengajuan (Q356, Q368, Q370)
/** Urutan di sini = urutan tombol di layar: yang meneruskan dulu, yang menghentikan terakhir. */
export const LANGKAH_AJUAN = {
    setuju_atasan: { dari: ["atasan"], ke: "hrd" }, setuju_hrd: { dari: ["hrd"], ke: "disetujui" }, lapor: { dari: ["disetujui"], ke: "dilaporkan" }, terima: { dari: ["dilaporkan"], ke: "selesai" }, kembalikan: { dari: ["dilaporkan"], ke: "disetujui" },
    tolak: { dari: ["atasan", "hrd"], ke: "ditolak" }, batal: { dari: ["atasan", "hrd", "disetujui"], ke: "batal" },
} as const satisfies Record<string, { dari: readonly StatusAjuan[]; ke: StatusAjuan }>;
export type LangkahAjuan = keyof typeof LANGKAH_AJUAN;
/** `wakil` = HRD yang mewakili karyawan tanpa akun. */
export type PihakAjuan = { pemohon: boolean; atasan: boolean; hrd: boolean; wakil?: boolean };
/** null = boleh. Pemohon hanya membatalkan sebelum tanggalnya dimulai; sesudah itu HRD yang membatalkan dengan alasan. */
export function alurAjuan(a: { jenis: JenisAjuan; status: StatusAjuan; dari: string | null }, l: LangkahAjuan, p: PihakAjuan, hariIni: string, catatan: string): string | null {
    const x: { dari: readonly StatusAjuan[] } = LANGKAH_AJUAN[l];
    if (!x.dari.includes(a.status)) return `Pengajuan ini sudah berstatus ${STATUS_AJUAN[a.status].toLowerCase()}. Muat ulang layar.`;
    if ((l === "lapor" || l === "terima" || l === "kembalikan") && a.jenis !== "lembur") return "Langkah ini hanya untuk lembur.";
    if (l === "lapor") return p.pemohon || p.wakil ? null : "Hasil lembur dilaporkan oleh yang mengerjakannya.";
    if (l === "batal") {
        if (a.jenis === "data" && a.status === "disetujui") return "Datanya sudah diubah, jadi tidak bisa dibatalkan. Betulkan lewat data karyawannya.";
        if (p.hrd) return catatan ? null : "Tulis alasan pembatalannya.";
        if (!p.pemohon) return "Hanya pemohon atau HRD yang bisa membatalkan.";
        return a.status === "disetujui" && (a.jenis === "surat" || (a.dari !== null && a.dari <= hariIni)) ? "Pengajuan ini sudah berjalan. Minta HRD membatalkannya." : null;
    }
    const boleh = l === "setuju_hrd" ? p.hrd : l === "tolak" ? (a.status === "atasan" ? p.atasan || p.hrd : p.hrd) : p.atasan || p.hrd;
    if (!boleh) return l === "setuju_hrd" || a.status === "hrd" ? "Tahap ini diputuskan HRD." : "Tahap ini diputuskan atasannya atau HRD.";
    if (!catatan && (p.pemohon || l === "tolak" || l === "kembalikan" || (l === "setuju_atasan" && !p.atasan))) return p.pemohon ? "Ini pengajuan Anda sendiri. Tulis alasan menyetujuinya." : l === "setuju_atasan" ? "Tulis alasan HRD menggantikan keputusan atasannya." : "Tulis alasannya.";
    return null;
}

// ---------------------------------------------------------------- nama yang mungkin orang yang sama (Q353)
/** Nama orang tanpa kode rute dan gelar, huruf besar, urut kata: "CONTOH UJI, MUH" dan "MUH. CONTOH UJI" sama. */
export function namaOrang(nama: string): string {
    const kn = nama.includes("_ ") ? nama.slice(0, nama.lastIndexOf("_ ")) : keKodeNama(nama).split("_").at(-1)!;
    return kn.toUpperCase().replace(/\b(S\.?E|S\.?KOM|S\.?H|S\.?SOS|S\.?PD|M\.?M|A\.?MD)\b\.?/g, " ").replace(/\b(MUH|MUHAMMAD|MUHAMAD|MOH|MOCH|MOHAMMAD|MUHD)\b\.?/g, "MUH").replace(/[^A-Z ]/g, " ").split(/\s+/).filter(Boolean).sort().join(" ");
}
/** Kode milik kantor atau kanvas, bukan nama orang. */
export const bukanOrang = (nama: string) => /^(OFFICE|MTR|SPV|KANTOR|MOTORIS)$/.test(namaOrang(nama)) || !namaOrang(nama);
// Dibaca tanpa titik dan spasi, supaya "S.Pd.I" dan "SPdI" sama. Ir., dr., dan H. tidak di sini: tempatnya memang di depan nama.
const GELAR = /^([sm](e|h|t|m|a|si|ak|ip|p|pd|pdi|pdk|ei|sy|kom|ikom|sos|sosi|ked|kep|keb|km|kes|farm|psi|hut|ag|sn|kn|ba|stat|gz|tp|pi|pt|ap|ab|ds|hi|th|tr(ak|ab|ap|t|m|p|kom|kes|kep|keb|gz|ds|pt|par)?)|amd(ak|ap|t|kom|kes|kep|keb|farm|gz|pd|par)?|sst(p|kes|keb|ft|par)?|apt|ns)$/;
const gelar = (s: string) => GELAR.test(s.replace(/[.\s]/g, "").toLowerCase());
/** Nama untuk ditampilkan: tanpa kode rute, "NAMA BELAKANG, DEPAN" dibalik. Gelar sesudah koma tetap di belakang seperti tertulis. */
export function namaTampil(nama: string): string {
    const dasar = (nama.includes("_ ") ? nama.slice(0, nama.lastIndexOf("_ ")) : nama).trim(), [b, ...sisa] = dasar.split(",").map((s) => s.trim()).filter(Boolean), akhiran = sisa.filter(gelar), depan = sisa.filter((s) => !gelar(s));
    return [[...depan, b ?? ""].join(" ").replace(/\s+/g, " ").toLowerCase().replace(/(^|[\s.'(-])([a-z])/g, (_, a: string, c: string) => a + c.toUpperCase()), ...akhiran].join(", ");
}

// ---------------------------------------------------------------- contoh surat (Q355)
export const ISIAN_SURAT = ["nama", "nomor", "jabatan", "bagian", "ikatan", "mulai_kerja", "tanggal", "isi"] as const;
/** `kurang` = isian yang disebut di contoh tetapi datanya kosong; suratnya tidak boleh disahkan. */
export function isiContoh(contoh: string, data: Readonly<Partial<Record<(typeof ISIAN_SURAT)[number], string>>>): { teks: string; kurang: string[] } {
    const kurang = new Set<string>();
    const teks = contoh.replace(/\{([a-z_]+)\}/g, (asli, k: string) => { const v = (data as Record<string, string | undefined>)[k]?.trim(); if (v) return v; kurang.add(k); return asli; });
    return { teks, kurang: [...kurang] };
}
/** Hari pengingat yang sudah tersentuh: 45 hari lagi dengan [90, 60, 30, 7] = 60. null = belum perlu diingatkan. */
export const ingatSaat = (sisaHari: number, ingat: readonly number[]): number | null => [...ingat].sort((a, b) => a - b).find((n) => sisaHari <= n) ?? null;
