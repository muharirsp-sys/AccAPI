/*
 * Tujuan: SuPer AI menerjemahkan prosedur tertulis menjadi rancangan langkah (owner Q816). Hasilnya hanya mengisi formulir: petugas dicocokkan di sini dengan daftar jabatan, bagian, dan grup yang ada (daftarnya tidak pernah dikirim), lalu rancangannya tetap harus dicoba dan disahkan.
 *   Nama dan angka di teksnya disamarkan sebelum dikirim. Layanannya mati atau jawabannya menyimpang = null, dan orang mengisi sendiri.
 * Caller: app/api/alur. Uji: ./susun.test.ts. Dependensi: ./aturan, lib/super-ai/{akun,panduan,penyedia,samar}. Main Functions: bacaJawaban, susunAi. Side Effects: permintaan keluar ke layanan AI lewat lib/super-ai/penyedia (tercatat di sana).
 */
import { MENIT_HARI } from "@/lib/kasus/aturan";
import { peranAkun } from "@/lib/super-ai/akun";
import { kosakata } from "@/lib/super-ai/panduan";
import { panggil } from "@/lib/super-ai/penyedia";
import { adaAngkaKarangan, pasangKembali, samarkan, satukanAngka } from "@/lib/super-ai/samar";
import { BATAS_ALUR as B, TUNGGU, type Hasil, type JenisPetugas, type Tunggu } from "./aturan";

type Pilihan = Record<"jabatan" | "bagian" | "grup", { id: string; nama: string }[]>;
/** `petugas` null dan `jam` null = harus diisi orang. `sebut` = sebutan petugasnya di teks asli. */
export type LangkahUsul = { kode: string; nama: string; tugas: string; petugas: { jenis: JenisPetugas; id: string; nama: string } | null; sebut: string; jam: number | null; tunggu: Tunggu; hasil: Hasil[] };
export type RancanganAlur = { nama: string; tujuan: string; langkah: LangkahUsul[]; /** Bagian prosedur yang tidak bisa dibuat menjadi langkah. */ luar: string[] };
const SISTEM = `Ubah prosedur kerja perusahaan menjadi rancangan langkah. Jawab HANYA satu objek JSON tanpa kalimat lain:
{"nama":"...","tujuan":"...","langkah":[{"nama":"...","tugas":"...","petugas":"...","waktu":"[K1]","satuan":"jam|hari","tunggu":"semua|satu","hasil":[{"nama":"...","ke":[2],"tutup":false}]}],"luar":["..."]}
Langkah diberi nomor urut mulai 1 menurut susunannya, dan langkah pertama adalah tempat pekerjaan dimulai. "ke" berisi nomor langkah berikutnya; lebih dari satu nomor berarti dikerjakan bersamaan; kosong berarti jalur itu selesai. "tutup" true berarti seluruh pekerjaan berakhir. Hasil yang meminta perbaikan menuju nomor langkah yang harus mengulang. Hasil yang biasa ditulis lebih dulu.
"petugas" ditulis persis seperti di teks, atau "atasan" untuk atasan orang yang memulai, atau "pemulai" untuk orang yang memulai. "tunggu" adalah syarat membuka langkah yang dituju beberapa langkah: semua selesai, atau salah satu cukup.
Angka di teks ditulis sebagai [K1], [K2], dan seterusnya, dan nama ditulis sebagai [N1]. Tulis kembali seperti itu. Jangan mengarang langkah, petugas, batas waktu, atau nama yang tidak disebut; bila batas waktunya tidak disebut, tulis "waktu":"".
"nama" langkah paling banyak 60 huruf dan berupa kata kerja. "tugas" adalah satu atau dua kalimat yang harus dikerjakan. "luar" berisi bagian prosedur yang tidak bisa dijadikan langkah.`;
const rata = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
const AWALAN: Record<string, keyof Pilihan> = { JABATAN: "jabatan", BAGIAN: "bagian", GRUP: "grup" };
/** Hanya nama yang sama persis, boleh didahului jenisnya ("bagian pembelian"). "Kepala Gudang" bukan bagian Gudang, jadi selain itu dikosongkan, bukan ditebak. */
export function cocokPetugas(sebut: string, p: Pilihan): LangkahUsul["petugas"] {
    const s = rata(sebut), semua = (["jabatan", "bagian", "grup"] as const).flatMap((jenis) => p[jenis].map((o) => ({ jenis, ...o, r: rata(o.nama) })));
    if (s === "ATASAN" || s === "PEMULAI") return { jenis: s === "ATASAN" ? "atasan" : "pemulai", id: "", nama: "" };
    const persis = semua.filter((o) => o.r === s), [awal, ...sisa] = s.split(" "), sama = persis.length ? persis : semua.filter((o) => o.jenis === AWALAN[awal] && o.r === sisa.join(" "));
    // Jabatan dan grup sering bernama sama; jabatan didahulukan karena mengikuti penugasan karyawan.
    const pilih = sama.filter((o) => o.jenis === sama[0].jenis);
    return pilih.length === 1 ? { jenis: pilih[0].jenis, id: pilih[0].id, nama: pilih[0].nama } : null;
}
/** null = menyimpang dari bentuk yang diminta. */
export function bacaJawaban(mentah: string, ganti: Record<string, string>, pilihan: Pilihan): RancanganAlur | null {
    let o: Record<string, unknown>;
    try { o = JSON.parse(mentah.slice(mentah.indexOf("{"), mentah.lastIndexOf("}") + 1)) as Record<string, unknown>; } catch { return null; }
    if (!o || !Array.isArray(o.langkah) || !o.langkah.length || o.langkah.length > B.langkah) return null;
    const kata = (v: unknown, n: number) => (typeof v === "string" && !adaAngkaKarangan(v, ganti) ? pasangKembali(v, ganti).replace(/\s+/g, " ").trim().slice(0, n) : ""), n = o.langkah.length, kode = (i: number) => `l${i}`;
    /** Batas waktu hanya boleh berasal dari teks prosedurnya sendiri. */
    const jam = (v: unknown, satuan: unknown) => { const asli = typeof v === "string" ? ganti[v.trim()] : undefined, x = asli && /^\s*\d{1,3}\s*$/.test(asli) ? Number(asli) * (satuan === "hari" ? MENIT_HARI / 60 : 1) : 0; return x >= 1 && x <= B.jam ? x : null; };
    const langkah = (o.langkah as Record<string, unknown>[]).map((l, i): LangkahUsul | null => {
        const nama = kata(l?.nama, B.nama), tugas = kata(l?.tugas, B.tugas), sebut = kata(l?.petugas, 120), hasil = Array.isArray(l?.hasil) ? (l.hasil as Record<string, unknown>[]).slice(0, B.hasil).map((h): Hasil | null => { const ke = Array.isArray(h?.ke) ? h.ke : [], hn = kata(h?.nama, B.namaHasil); return !hn || ke.some((k) => !Number.isInteger(k) || k < 1 || k > n) ? null : { nama: hn, ke: h.tutup === true ? [] : [...new Set(ke.map((k) => kode(k as number)))], tutup: h.tutup === true }; }) : [];
        return !nama || !hasil.length || hasil.some((h) => !h) ? null : { kode: kode(i + 1), nama, tugas, petugas: cocokPetugas(sebut, pilihan), sebut, jam: jam(l.waktu, l.satuan), tunggu: { jenis: Object.hasOwn(TUNGGU, String(l.tunggu)) && l.tunggu !== "jumlah" ? l.tunggu as Tunggu["jenis"] : "semua", n: 0 }, hasil: hasil as Hasil[] };
    });
    return langkah.some((l) => !l) ? null : { nama: kata(o.nama, B.nama), tujuan: kata(o.tujuan, B.tujuan), langkah: langkah as LangkahUsul[], luar: (Array.isArray(o.luar) ? o.luar : []).slice(0, 5).map((x) => kata(x, 200)).filter(Boolean) };
}
export async function susunAi(teks: string, u: { id: string; name?: string | null; role?: string | null }, pilihan: Pilihan): Promise<RancanganAlur | null> {
    const { teks: aman, ganti } = samarkan(satukanAngka(teks), kosakata);
    return panggil({ fitur: "asisten", keahlian: "aturan", pemakai: { id: u.id, peran: await peranAkun(u) }, sistem: SISTEM, isi: aman, rahasia: [...Object.values(ganti), ...(u.name ? [u.name] : [])], baca: (t) => bacaJawaban(t, ganti, pilihan) });
}
