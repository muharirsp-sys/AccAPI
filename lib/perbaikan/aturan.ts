/*
 * Tujuan: Aturan usulan perbaikan (owner Q854, Q856, Q858-Q863): perkiraan waktu yang bisa dihemat, usulan yang mirip, ukuran sebelum dan sesudah, dan syarat menilai hasilnya.
 * Caller: db/schema (tipe), ./{db,lihat,tahap}, app/(dashboard)/perbaikan. Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (geser, selisihHari). Main Functions: hematJam, mirip, sebanding, membaik, kurangNilai, langkahPerbaikan. Side Effects: tidak ada.
 */
import { geser } from "@/lib/hr/aturan";

export const IZIN_PERBAIKAN = { nilai: "perbaikan.nilai", semua: "perbaikan.semua" } as const;
export const IZIN_PERBAIKAN_SEMUA: readonly string[] = Object.values(IZIN_PERBAIKAN);
export const BATAS_PERBAIKAN = { judul: 120, masalah: 1000, usulan: 1000, jawaban: 500, widget: 1000, sumber: 200, kali: 10_000, menit: 480, orang: 300 } as const;
export const STATUS_PERBAIKAN = { usul: "Menunggu dinilai", jalan: "Sedang dikerjakan", terap: "Sudah diterapkan", selesai: "Sudah dinilai", tolak: "Tidak dilanjutkan", gabung: "Digabung", batal: "Ditarik" } as const;
export type StatusPerbaikan = keyof typeof STATUS_PERBAIKAN;
export const HASIL_PERBAIKAN = { terbukti: "Terbukti membaik", ulang: "Perlu ditinjau lagi", kurang: "Datanya belum cukup" } as const;
export type HasilPerbaikan = keyof typeof HASIL_PERBAIKAN;
export const hasilPerbaikan = (v: unknown): v is HasilPerbaikan => typeof v === "string" && Object.hasOwn(HASIL_PERBAIKAN, v);

export const PER = { hari: { label: "kali sehari", kali: 26, ket: "26 hari kerja" }, minggu: { label: "kali seminggu", kali: 52 / 12, ket: "4,33 minggu" }, bulan: { label: "kali sebulan", kali: 1, ket: "" } } as const;
export type Per = keyof typeof PER;
export const perSah = (v: unknown): v is Per => typeof v === "string" && Object.hasOwn(PER, v);
type Sering = { kali: number; per: Per; menit: number };
/** Jam sebulan, satu angka di belakang koma. Perkiraan dari isian pengusul, bukan uang yang sudah dihemat (Q856). */
export const hematJam = (x: Sering) => Math.round((x.kali * PER[x.per].kali * x.menit) / 6) / 10;
const n = (x: number) => x.toLocaleString("id-ID", { maximumFractionDigits: 1 });
export const rumusHemat = (x: Sering) => `${n(x.kali)} kali${PER[x.per].ket && ` × ${PER[x.per].ket}`} × ${n(x.menit)} menit ÷ 60 = ${n(hematJam(x))} jam sebulan`;

/** Panduan pilihan untuk perbaikan besar (Q860). */
export const WIDGET = {
    wonder: ["Memahami masalahnya", "Apa yang terjadi, seberapa sering, dan siapa yang terkena?"],
    invention: ["Pilihan perbaikan", "Cara apa saja yang bisa dipakai?"],
    discernment: ["Kelayakan dan risikonya", "Cara mana yang paling masuk akal, dan apa risikonya?"],
    galvanizing: ["Kesepakatan", "Siapa yang harus setuju, dan bagaimana tugasnya dibagi?"],
    enablement: ["Dukungan", "Bantuan, data, atau alat apa yang dibutuhkan?"],
    tenacity: ["Penyelesaian", "Bagaimana memastikan perbaikannya selesai dan tetap dipakai?"],
} as const;
export type KunciWidget = keyof typeof WIDGET;
export type Widget = Partial<Record<KunciWidget, string>>;
export const WIDGET_SAH = Object.keys(WIDGET) as KunciWidget[];

/** Ukuran yang dihitung dari catatan aplikasi. `isi` = diisi orang beserta sumbernya. */
export const UKURAN = {
    antre: { nama: "Lama order dari diunggah sampai masuk antrean faktur", satuan: "menit", sumber: "Nilai tengah order yang masuk antrean" },
    accurate: { nama: "Lama faktur dari antrean sampai tercatat di Accurate", satuan: "menit", sumber: "Nilai tengah faktur yang tercatat" },
    ditolak: { nama: "Faktur yang pernah ditolak Accurate", satuan: "persen", sumber: "Dari semua faktur yang dikirim" },
    kasus: { nama: "Lama kasus sampai selesai", satuan: "jam", sumber: "Nilai tengah kasus yang selesai" },
} as const;
export type KodeUkuran = keyof typeof UKURAN;
export const kodeUkuran = (v: unknown): v is KodeUkuran => typeof v === "string" && Object.hasOwn(UKURAN, v);
/** `jumlah` = banyaknya pekerjaan yang diukur; null = diisi orang tanpa jumlahnya. */
export type Nilai = { nilai: number; jumlah: number | null; dari: string; sampai: string; sumber: string };
export type Ukur = { kode: KodeUkuran | "isi"; nama: string; satuan: string; arah: "turun" | "naik"; sebelum: Nilai; sesudah?: Nilai };
export const HARI_UKUR = 28, HARI_MIN = 7;
/** Sebelum: 28 hari yang berakhir kemarin. */
export const masaSebelum = (hariIni: string) => ({ dari: geser(hariIni, -HARI_UKUR), sampai: geser(hariIni, -1) });
/** Sesudah: mulai sehari sesudah diterapkan sampai kemarin, paling banyak 28 hari terakhir. null = belum cukup lama. */
export function masaSesudah(diterapkan: string, hariIni: string) {
    const dari = [geser(diterapkan, 1), geser(hariIni, -HARI_UKUR)].sort()[1], sampai = geser(hariIni, -1);
    return geser(dari, HARI_MIN - 1) > sampai ? null : { dari, sampai };
}
const hariNilai = (x: Nilai) => Math.max(1, Math.round((Date.parse(x.sampai) - Date.parse(x.dari)) / 86_400_000) + 1);
/** Banyaknya pekerjaan per hari tidak berbeda lebih dari dua kali (Q861). null = jumlahnya tidak diketahui. */
export function sebanding(u: Ukur): boolean | null {
    if (!u.sesudah || u.sebelum.jumlah === null || u.sesudah.jumlah === null) return null;
    const a = u.sebelum.jumlah / hariNilai(u.sebelum), b = u.sesudah.jumlah / hariNilai(u.sesudah);
    return a > 0 && b > 0 && b / a >= 0.5 && b / a <= 2;
}
export const membaik = (u: Ukur) => Boolean(u.sesudah) && (u.arah === "turun" ? u.sesudah!.nilai < u.sebelum.nilai : u.sesudah!.nilai > u.sebelum.nilai);
export function perubahan(u: Ukur): string {
    if (!u.sesudah) return "Belum diukur";
    const beda = u.sesudah.nilai - u.sebelum.nilai, kata = beda < 0 ? "Turun" : "Naik";
    if (Math.abs(beda) < 0.05) return "Tetap";
    return u.satuan === "persen" || u.sebelum.nilai === 0 ? `${kata} ${n(Math.abs(beda))} ${u.satuan === "persen" ? "poin persen" : u.satuan}` : `${kata} ${n(Math.abs(beda / u.sebelum.nilai) * 100)}%`;
}
/** Sebab hasil itu belum bisa dipilih; null = boleh. Terbukti harus didukung angkanya (Q861, Q862). */
export function kurangNilai(hasil: HasilPerbaikan, u: Ukur): string | null {
    if (hasil !== "terbukti") return null;
    if (!u.sesudah) return `Angka sesudahnya belum ada. Tunggu paling sedikit ${HARI_MIN} hari sejak diterapkan.`;
    if (u.sesudah.jumlah === 0) return "Belum ada pekerjaan yang bisa diukur sesudah diterapkan.";
    if (sebanding(u) === false) return "Banyaknya pekerjaan sebelum dan sesudahnya berbeda lebih dari dua kali, jadi belum bisa dibandingkan.";
    return membaik(u) ? null : "Angkanya tidak membaik, jadi belum bisa dinilai terbukti.";
}

const UMUM = new Set("yang dan atau dari pada untuk dengan tidak bisa harus sudah belum saat kalau karena jadi juga agar supaya ada ini itu lagi setiap tiap sering kali ketika oleh dalam akan perlu lebih saja masih sama satu menu layar data".split(" "));
const kata = (t: string) => new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter((k) => k.length > 2 && !UMUM.has(k)));
/** Bagian kata yang sama, 0 sampai 1. Dihitung di sini, tidak dikirim ke mana pun. */
export function kesamaan(a: string, b: string): number {
    const x = kata(a), y = kata(b), sama = [...x].filter((k) => y.has(k)).length, semua = x.size + y.size - sama;
    return semua ? sama / semua : 0;
}
type Teks = { menu: string; judul: string; masalah: string; usulan: string };
const gabungTeks = (x: Teks) => `${x.judul} ${x.masalah} ${x.usulan}`;
/** Disarankan digabung (Q859): menu yang sama cukup mirip sebagian, menu lain harus hampir sama. */
export function mirip<T extends Teks & { id: string }>(x: Teks & { id: string }, lain: readonly T[], maks = 5): T[] {
    return lain.filter((y) => y.id !== x.id).map((y) => ({ y, s: kesamaan(gabungTeks(x), gabungTeks(y)) })).filter(({ y, s }) => s >= (y.menu === x.menu ? 0.3 : 0.6)).sort((p, q) => q.s - p.s).slice(0, maks).map(({ y }) => y);
}

export type AktorPerbaikan = { id: string; nama: string; nilai: boolean; semua: boolean };
type Baris = { status: StatusPerbaikan; pengusulId: string; picId: string | null };
export const bolehLihat = (r: Baris, a: AktorPerbaikan) => a.nilai || a.semua || r.pengusulId === a.id || r.picId === a.id;
export const LANGKAH = ["tarik", "putus", "atur", "terap", "widget", "nilai", "buka"] as const;
export type Langkah = (typeof LANGKAH)[number];
/** Tindakan yang tersedia bagi akun itu sekarang; dipakai layar dan diperiksa lagi saat menyimpan. */
export const langkahPerbaikan = (r: Baris, a: AktorPerbaikan): Langkah[] => LANGKAH.filter((l) => ({
    tarik: r.status === "usul" && r.pengusulId === a.id, putus: r.status === "usul" && a.nilai, atur: r.status === "jalan" && a.nilai, terap: r.status === "jalan" && (a.nilai || r.picId === a.id),
    widget: ["usul", "jalan"].includes(r.status) && (a.nilai || r.picId === a.id || r.pengusulId === a.id), nilai: r.status === "terap" && a.nilai, buka: r.status === "selesai" && a.nilai,
})[l]);
