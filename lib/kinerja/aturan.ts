/*
 * Tujuan: Aturan murni penilaian kinerja (owner Q385-Q394): izin, ukuran dan sumber angkanya, nilai tiap ukuran, nilai akhir, masa penilaian, dan alur statusnya.
 *   Yang belum ada datanya tidak pernah dihitung nol, dan tidak ada akibat otomatis dari nilai (Q394): promosi, sanksi, dan gaji diputuskan orang.
 * Caller: lib/rbac, lib/kinerja/*, app/api/{penilaian,saya}, app/(dashboard)/{penilaian,saya}, db/schema (tipe). Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (selisihHari).
 * Main Functions: skorButir, selisihButir, nilaiAkhir, uraiUkuran, masa (bulanMasa, rentangMasa, namaMasa), rinciBahan, alurNilai, faktaNilai. Side Effects: tidak ada.
 */
import { selisihHari } from "../hr/aturan";

export const IZIN_KINERJA = { lihat: "kinerja.lihat", kelola: "kinerja.kelola", sahkan: "kinerja.sahkan" } as const;
export const IZIN_KINERJA_SEMUA: readonly string[] = Object.values(IZIN_KINERJA);

export const LINGKUP = { pribadi: "Hasil sendiri", tim: "Hasil tim", perusahaan: "Hasil perusahaan" } as const;
export type LingkupUkuran = keyof typeof LINGKUP;
export const ARAH = { naik: "Makin tinggi makin baik", turun: "Makin rendah makin baik" } as const;
export type Arah = keyof typeof ARAH;
/** Selain `isian`, angkanya dihitung dari catatan di aplikasi dan selalu berupa persen (Q386). `catatan` = apa yang dibandingkan dan apa yang sengaja tidak dihitung (Q388). */
export const SUMBER = {
    isian: { nama: "Diisi penilai", catatan: "Penilai mengisi angkanya beserta buktinya." },
    penjualan: { nama: "Penjualan terhadap target", catatan: "Dari faktur Accurate, sama dengan layar Kinerja Sales." },
    ao: { nama: "AO terhadap target", catatan: "Dari faktur Accurate. Hanya untuk Sales yang target AO-nya sudah diisi." },
    ec: { nama: "EC terhadap target", catatan: "Dari faktur Accurate. Hanya untuk Sales yang target EC-nya sudah diisi." },
    kunjungan: { nama: "Kunjungan sesuai jadwal", catatan: "Kunjungan yang terlaksana dibanding jadwal JKS, tanpa hari yang digantikan orang lain." },
    kirim_tepat: { nama: "Kiriman tepat waktu", catatan: "Nota yang sampai sebelum batas kirimnya. Nota yang baru diberangkatkan sesudah batasnya tidak dihitung." },
    bukti_terima: { nama: "Bukti terima lengkap", catatan: "Nota yang diterima toko dan ada fotonya." },
    nota_kembali: { nama: "Nota asli kembali", catatan: "Nota yang diterima toko dan aslinya sudah kembali. Nota yang ditahan toko tidak dihitung." },
    kasus_tepat: { nama: "Kasus selesai tepat waktu", catatan: "Kasus Antar Bagian yang ditangani orang itu. Yang terlambat karena menunggu pihak luar tidak dihitung." },
    hadir_tepat: { nama: "Hadir tepat waktu", catatan: "Hari hadir yang tidak terlambat. Cuti, izin, sakit, dan hari yang belum ada catatannya tidak dihitung." },
    latih_wajib: { nama: "Pelatihan wajib selesai", catatan: "Pelatihan wajib yang sudah lulus sampai akhir masa penilaian." },
} as const;
export type Sumber = keyof typeof SUMBER;
export const otomatis = (s: Sumber) => s !== "isian";

/** `materi` = kode materi pelatihan yang membantu ukuran ini (Q392), dipilih saat menyusun ukurannya. */
export type Ukuran = { id: string; nama: string; lingkup: LingkupUkuran; sumber: Sumber; arah: Arah; satuan: string; target: number; bobot: number; ket: string; materi?: string };
/** `nyata` kosong = datanya belum ada. `asli` = angka dari aplikasi sebelum dibetulkan penilai. `keluar` berisi = tidak dihitung karena sebab di luar kendali orangnya. `dasar` = dari mana angkanya. */
export type ButirNilai = Ukuran & { nyata: number | null; asli: number | null; dasar: string; keluar: string; catatan: string };
export const MAKS_UKURAN = 12;
const satu = (n: number) => Math.round(n * 10) / 10;
/** 0 sampai 100. Hasil yang melampaui target tetap 100, supaya satu ukuran tidak menutupi ukuran lain; angka aslinya tetap tampil. */
export function skorButir(b: Pick<ButirNilai, "nyata" | "target" | "arah">): number | null {
    if (b.nyata === null) return null;
    const p = b.arah === "naik" ? (b.target > 0 ? (b.nyata / b.target) * 100 : 100) : b.nyata <= b.target ? 100 : (b.target / b.nyata) * 100;
    return satu(Math.max(0, Math.min(100, p)));
}
/** Jarak ke target dalam satuannya sendiri; 0 = sudah tercapai (Q391). */
export const selisihButir = (b: Pick<ButirNilai, "nyata" | "target" | "arah">): number | null => (b.nyata === null ? null : Math.round(Math.max(0, b.arah === "naik" ? b.target - b.nyata : b.nyata - b.target) * 100) / 100);
/** `terhitung` = jumlah bobot yang punya angka dan tidak dikeluarkan. Nilai dibagi bobot itu, bukan 100. */
export function nilaiAkhir(butir: readonly ButirNilai[]): { nilai: number | null; terhitung: number } {
    const h = butir.filter((b) => !b.keluar && b.nyata !== null), terhitung = h.reduce((n, b) => n + b.bobot, 0);
    return { nilai: terhitung ? satu(h.reduce((n, b) => n + b.bobot * skorButir(b)!, 0) / terhitung) : null, terhitung };
}

const kata = (v: unknown, maks: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, maks) : "");
const angka = (v: unknown, dari: number, sampai: number) => (typeof v === "number" && Number.isFinite(v) && v >= dari && v <= sampai ? v : null);
/** Kalimat = isiannya belum benar. */
export function uraiUkuran(v: unknown): Ukuran[] | string {
    const r: Ukuran[] = [];
    if (!Array.isArray(v) || !v.length || v.length > MAKS_UKURAN) return `Isi 1 sampai ${MAKS_UKURAN} ukuran.`;
    for (const [i, x] of (v as Record<string, unknown>[]).entries()) {
        const sumber = kata(x?.sumber, 20) as Sumber, lingkup = kata(x?.lingkup, 20) as LingkupUkuran, no = `Ukuran ke-${i + 1}`;
        if (!Object.hasOwn(SUMBER, sumber) || !Object.hasOwn(LINGKUP, lingkup)) return `${no} belum lengkap.`;
        const auto = otomatis(sumber), nama = kata(x.nama, 80) || (auto ? SUMBER[sumber].nama : ""), arah = auto ? "naik" : kata(x.arah, 10) as Arah, target = angka(x.target, 0, auto ? 200 : 1e12), bobot = angka(x.bobot, 1, 100), id = kata(x.id, 40), materi = kata(x.materi, 30);
        if (!nama) return `${no} belum bernama.`;
        if (!id || !Object.hasOwn(ARAH, arah)) return `${nama} belum lengkap.`;
        if (target === null || (arah === "naik" && target === 0)) return `Isi target ${nama}.`;
        if (bobot === null || !Number.isInteger(bobot)) return `Bobot ${nama} harus angka bulat 1 sampai 100.`;
        r.push({ id, nama, lingkup, sumber, arah, satuan: auto ? "%" : kata(x.satuan, 20), target, bobot, ket: kata(x.ket, 300), ...(materi ? { materi } : {}) });
    }
    if (new Set(r.map((x) => x.nama.toUpperCase())).size !== r.length || new Set(r.map((x) => x.id)).size !== r.length) return "Ada dua ukuran dengan nama yang sama.";
    const bobot = r.reduce((n, x) => n + x.bobot, 0);
    return bobot === 100 ? r : `Jumlah bobotnya ${bobot}. Harus 100.`;
}

// ---------------------------------------------------------------- masa penilaian
export const MASA = /^[0-9]{4}(-(0[1-9]|1[0-2]|K[1-4]))?$/;
export type JenisMasa = "bulan" | "kuartal" | "tahun";
export const jenisMasa = (m: string): JenisMasa => (m.length === 4 ? "tahun" : m[5] === "K" ? "kuartal" : "bulan");
export function bulanMasa(m: string): string[] {
    const j = jenisMasa(m), y = m.slice(0, 4), awal = j === "bulan" ? Number(m.slice(5)) : j === "kuartal" ? (Number(m[6]) - 1) * 3 + 1 : 1;
    return Array.from({ length: j === "bulan" ? 1 : j === "kuartal" ? 3 : 12 }, (_, i) => `${y}-${String(awal + i).padStart(2, "0")}`);
}
export function rentangMasa(m: string): { dari: string; sampai: string } {
    const b = bulanMasa(m), [y, n] = b[b.length - 1].split("-").map(Number);
    return { dari: `${b[0]}-01`, sampai: new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10) };
}
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
export const namaMasa = (m: string) => { const j = jenisMasa(m), y = m.slice(0, 4); return j === "tahun" ? `Tahun ${y}` : j === "kuartal" ? `Kuartal ${m[6]} ${y}` : `${BULAN[Number(m.slice(5)) - 1]} ${y}`; };
/** Kuartal dan tahun = rata-rata bulan yang penilaiannya sudah selesai (Q387). */
export const rataBulan = (b: readonly { nilai: number | null }[]): number | null => { const n = b.flatMap((x) => (x.nilai === null ? [] : [x.nilai])); return n.length ? satu(n.reduce((p, q) => p + q, 0) / n.length) : null; };

// ---------------------------------------------------------------- angka dari aplikasi
/** `atas` dibagi `bawah` = hasilnya; `luar` = yang tidak dihitung karena di luar kendali orangnya. `berjalan` = bulannya belum selesai, jadi target penjualan sudah dikurangi menurut hari kerja yang lewat. `jks` = target resminya belum diunggah, jadi memakai target JKS. */
export type Bahan = { atas: number; bawah: number; luar: number; berjalan?: boolean; jks?: boolean };
export const persenBahan = (b: Bahan | undefined) => (b && b.bawah > 0 ? satu((b.atas / b.bawah) * 100) : null);
export const jumlahBahan = (b: readonly (Bahan | undefined)[]): Bahan | undefined => { const ada = b.filter((x): x is Bahan => Boolean(x)); return ada.length ? ada.reduce((n, x) => ({ atas: n.atas + x.atas, bawah: n.bawah + x.bawah, luar: n.luar + x.luar, berjalan: n.berjalan || x.berjalan, jks: n.jks || x.jks })) : undefined; };
const tulis = (n: number) => Math.round(n).toLocaleString("id-ID");
const SATUAN: Record<Exclude<Sumber, "isian">, { benda: string; hasil: string; luar?: string }> = {
    penjualan: { benda: "", hasil: "" }, ao: { benda: "toko", hasil: "" }, ec: { benda: "transaksi", hasil: "" },
    kunjungan: { benda: "kunjungan terjadwal", hasil: "terlaksana" }, kirim_tepat: { benda: "nota", hasil: "sampai sebelum batasnya", luar: "nota tidak dihitung karena berangkat sesudah batasnya atau gagal diterima toko" },
    bukti_terima: { benda: "nota yang diterima", hasil: "ada fotonya" }, nota_kembali: { benda: "nota yang diterima", hasil: "aslinya sudah kembali", luar: "nota tidak dihitung karena ditahan toko" },
    kasus_tepat: { benda: "kasus", hasil: "selesai sebelum batas waktunya", luar: "kasus terlambat tidak dihitung karena menunggu pihak luar" }, hadir_tepat: { benda: "hari hadir", hasil: "tidak terlambat", luar: "hari belum ada catatannya dan tidak dihitung" }, latih_wajib: { benda: "pelatihan wajib", hasil: "sudah lulus" },
};
/** Kalimat asal angkanya, supaya orangnya bisa memeriksa sendiri (Q393). */
export function rinciBahan(s: Sumber, b: Bahan | undefined): string {
    if (s === "isian") return "";
    if (!b || b.bawah <= 0) return "Belum ada datanya di aplikasi.";
    const k = SATUAN[s], uang = s === "penjualan" ? "Rp " : "", ekor = k.benda ? ` ${k.benda}` : "";
    const utama = k.hasil ? `${tulis(b.atas)} dari ${tulis(b.bawah)} ${k.benda} ${k.hasil}.` : `${uang}${tulis(b.atas)}${ekor} dari target ${uang}${tulis(b.bawah)}${ekor}${b.berjalan ? " sampai kemarin" : ""}.${b.jks ? " Targetnya dari JKS karena target resmi bulan itu belum diunggah." : ""}`;
    return `${utama}${b.luar && k.luar ? ` ${tulis(b.luar)} ${k.luar}.` : ""}`;
}

// ---------------------------------------------------------------- alur
export const STATUS_NILAI = { draf: "Sedang disusun", dikirim: "Menunggu tanggapan", selesai: "Selesai", batal: "Dibatalkan" } as const;
export type StatusNilai = keyof typeof STATUS_NILAI;
export const LANGKAH_NILAI = { kirim: { dari: ["draf"], ke: "dikirim" }, selesai: { dari: ["dikirim"], ke: "selesai" }, batal: { dari: ["draf", "dikirim"], ke: "batal" } } as const satisfies Record<string, { dari: readonly StatusNilai[]; ke: StatusNilai }>;
export type LangkahNilai = keyof typeof LANGKAH_NILAI;
/** Hari yang diberikan kepada karyawan untuk menanggapi sebelum penilaiannya bisa diselesaikan tanpa tanggapan. */
export const TUNGGU_TANGGAPAN = 7;
/** Hitungannya dimulai lagi sesudah keberatan dijawab, supaya jawabannya juga sempat ditanggapi. Semua tanggal WITA. */
export const mulaiTunggu = (dikirim: string | null, dijawab: readonly (string | null)[]): string | null => (dikirim ? [dikirim, ...dijawab.filter((t) => t !== null)].sort().at(-1)! : null);
export type Pihak = { penilai: boolean; hrd: boolean; sendiri: boolean };
/** null = boleh. */
export function alurNilai(n: { status: StatusNilai; nilai: number | null; hasil: string; dikirim: string | null; ditanggapi: boolean; keberatan: number }, l: LangkahNilai, p: Pihak, hariIni: string, alasan: string): string | null {
    const x: { dari: readonly StatusNilai[] } = LANGKAH_NILAI[l];
    if (p.sendiri) return "Penilaian Anda sendiri diurus penilai atau HRD lain.";
    if (!p.penilai && !p.hrd) return "Langkah ini hanya untuk penilainya atau HRD.";
    if (!x.dari.includes(n.status)) return `Penilaian ini sudah berstatus ${STATUS_NILAI[n.status].toLowerCase()}. Muat ulang layar.`;
    if (l === "batal") return !p.hrd ? "Pembatalan hanya oleh HRD." : alasan ? null : "Tulis alasan pembatalannya.";
    if (l === "kirim") return n.nilai === null ? "Belum ada satu pun ukuran yang punya angka." : n.hasil ? null : "Isi ringkasan hasilnya dulu.";
    if (n.keberatan) return `Masih ada ${n.keberatan} keberatan yang belum dijawab.`;
    const sisa = n.dikirim ? TUNGGU_TANGGAPAN - selisihHari(n.dikirim, hariIni) : TUNGGU_TANGGAPAN;
    return n.ditanggapi || sisa <= 0 ? null : `Karyawan belum menanggapi. Bisa diselesaikan ${sisa} hari lagi bila tetap tidak ada tanggapan.`;
}
/** Bahan pembicaraan yang disusun dari angkanya dengan aturan tetap (Q394). Bukan kesimpulan dan bukan usulan promosi, sanksi, atau gaji. */
export function faktaNilai(butir: readonly ButirNilai[], sebelumnya: { masa: string; nilai: number | null } | null): string[] {
    const { nilai, terhitung } = nilaiAkhir(butir), h = butir.filter((b) => !b.keluar && b.nyata !== null).map((b) => ({ nama: b.nama, skor: skorButir(b)! })), r: string[] = [], daftar = (x: { nama: string }[]) => x.map((b) => b.nama).join(", ");
    const penuh = h.filter((b) => b.skor >= 100), kurang = h.filter((b) => b.skor < 80).sort((a, b) => a.skor - b.skor), keluar = butir.filter((b) => b.keluar), kosong = butir.filter((b) => !b.keluar && b.nyata === null);
    if (penuh.length) r.push(`Mencapai target: ${daftar(penuh)}.`);
    if (kurang.length) r.push(`Paling jauh dari target: ${kurang.map((b) => `${b.nama} (${b.skor.toLocaleString("id-ID")})`).join(", ")}.`);
    if (nilai !== null && sebelumnya?.nilai != null) { const d = satu(nilai - sebelumnya.nilai); r.push(d === 0 ? `Sama dengan ${namaMasa(sebelumnya.masa)}.` : `${d > 0 ? "Naik" : "Turun"} ${Math.abs(d).toLocaleString("id-ID")} dibanding ${namaMasa(sebelumnya.masa)}.`); }
    if (keluar.length) r.push(`Tidak dihitung karena sebab dari luar: ${daftar(keluar)}.`);
    if (kosong.length) r.push(`Belum ada angkanya: ${daftar(kosong)}.`);
    if (terhitung < 100) r.push(`Nilainya memakai ${terhitung} dari 100 bobot.`);
    return r;
}
