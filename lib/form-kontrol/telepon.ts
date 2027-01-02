/*
 * Tujuan: Nomor telepon toko di kunjungan (owner 29 Des 2026), bagian MURNI: kunjungan pertama ke toko wajib memastikan nomornya, supaya kantor bisa menghubungi toko sendiri
 *   (pengambilan barang, tagihan, pesanan). Sekali per toko untuk semua divisi; yang belum dapat nomornya ditanya lagi pada kunjungan berikutnya.
 *   Toko yang kodenya sama sekali lain di divisi lain ditawarkan nomornya (`sama`, owner 2 Jan 2027), Sales di toko yang memastikan tokonya memang sama.
 * Caller: ./telepon-db.ts, ./tulis.ts, visit/[custCode]/{Kunjungan,TeleponToko}.tsx, tabs/TabTelepon.tsx, Susulan.tsx. Uji: ./telepon.test.ts. Dependensi: ./noo-aturan (normalHp).
 * Main Functions: periksaNomor, teksTelepon, kodeToko, labelAlasanTelepon. Side Effects: tidak ada.
 */
import { normalHp } from "./noo-aturan";

/** Jalan keluar yang jujur: Sales terkunci di kunjungan sampai check-out, jadi tanpa pilihan ini ia terpaksa mengarang nomor. */
export const ALASAN_TELEPON = [
    { kode: "pemilik_tidak_ada", label: "Pemilik tidak di toko" },
    { kode: "tidak_mau", label: "Toko tidak mau memberi nomor" },
    { kode: "tidak_punya", label: "Toko tidak punya telepon" },
] as const;
export const labelAlasanTelepon = (kode: unknown) => ALASAN_TELEPON.find((x) => x.kode === kode)?.label ?? String(kode ?? "");
/** Alasan stok dilewati yang membuat nomor tidak mungkin ditanyakan. */
export const STOK_TANPA_TELEPON: readonly string[] = ["toko_tutup", "menolak"];

/** Keadaan nomor satu toko di layar kunjungan. `sudah` = tidak perlu ditanya pada kunjungan ini; `belum` = alasan yang dicatat hari ini. */
export type TeleponToko = { nomor: string | null; asal: "kunjungan" | "accurate" | null; sudah: boolean; belum: string | null; sama?: Kembaran | null };
/** Toko berkode lain yang tampaknya toko ini juga, dan nomornya sudah dipastikan Sales. */
export type Kembaran = { kode: string; nama: string; alamat: string | null; nomor: string };

/** Kode toko tanpa akhiran divisi (kembaran ./peluang-db kodeDasar). */
export const kodeToko = (kode: string) => (/^[^-]+-[^-]+-.+$/.test(kode) ? kode.replace(/-[^-]*$/, "") : kode);

/** Tujuh angka kembar berderet, atau deretan 123456789: hampir pasti isian asal supaya langkahnya lewat. */
const KARANGAN = /(\d)\1{6}|123456789|987654321/;
/** Nomor seluler (08…) atau telepon kantor/rumah (0 + kode kota) dalam bentuk baku; +62, angka 0 yang tidak ditulis, dan tanda pisah dirapikan. */
export function periksaNomor(v: unknown): { nomor: string } | { error: string } {
    const teks = String(v ?? "").trim();
    if (!teks) return { error: "Isi nomor telepon toko." };
    const angka = teks.replace(/[\s.\-()]/g, "").replace(/^\+?62/, "0").replace(/^8(?=\d{8,11}$)/, "08"), nomor = normalHp(angka) ?? (/^0[2-79][0-9]{7,10}$/.test(angka) ? angka : null);
    if (!nomor) return { error: "Nomor belum lengkap. Nomor HP diawali 08, telepon kantor diawali kode kota, misalnya 0411." };
    return KARANGAN.test(nomor) ? { error: "Ini bukan nomor yang bisa dihubungi. Minta nomor yang sebenarnya ke toko." } : { nomor };
}
/** 081298765432 -> 0812-9876-5432; telepon kantor tetap apa adanya. */
export const teksTelepon = (n: string) => n.replace(/^(08\d{2})(\d{4})(\d{2,5})$/, "$1-$2-$3");
