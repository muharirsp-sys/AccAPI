/*
 * Tujuan: Aturan MURNI keluhan pelanggan (owner Q1080, Q777): jenis dan bagian yang menangani, urutan status, siapa boleh melakukan apa, pemeriksaan isian, dan bentuknya sebagai
 *   kasus antar bagian. Penanggung jawab, batas waktu, dan bantuan divisi lain dipakai dari lib/kasus; di sini hanya isi keluhannya.
 * Caller: ./db.ts, lib/kasus/sumber.ts, app/api/keluhan, app/(dashboard)/keluhan, kartu kunjungan, lib/rbac.ts, db/schema.ts (tipe). Uji: ./aturan.test.ts.
 * Dependensi: lib/kasus/aturan. Main Functions: uraiKeluhan, periksaAksi, masalahKeluhan. Side Effects: tidak ada.
 */
import { IZIN_KASUS, type Divisi, type Masalah } from "../kasus/aturan";

/** Sebelas jenis dari Q1080. ponytail: pembagian ke bagian = usulan awal, belum ditetapkan owner; penanggung jawab bisa menyerahkan kasusnya ke divisi lain. */
export const JENIS_KELUHAN = {
    barang_kurang: { label: "Barang kurang", divisi: "distribusi" }, barang_rusak: { label: "Barang rusak", divisi: "distribusi" }, salah_kirim: { label: "Salah kirim", divisi: "distribusi" },
    harga_beda: { label: "Harga berbeda", divisi: "order" }, promo_tidak_diterima: { label: "Promo tidak diterima", divisi: "promo" }, bonus_kurang: { label: "Bonus kurang", divisi: "promo" },
    kirim_terlambat: { label: "Pengiriman terlambat", divisi: "distribusi" }, retur_belum_selesai: { label: "Retur belum selesai", divisi: "distribusi" }, pelunasan_belum_tercatat: { label: "Pelunasan belum tercatat", divisi: "incaso" },
    pelayanan_sales: { label: "Pelayanan Sales", divisi: "sales" }, lainnya: { label: "Keluhan lainnya", divisi: "sales" },
} as const satisfies Record<string, { label: string; divisi: Divisi }>;
export type JenisKeluhan = keyof typeof JENIS_KELUHAN;
export const JENIS_KELUHAN_SAH = Object.keys(JENIS_KELUHAN) as JenisKeluhan[];
export const DIVISI_JENIS = Object.fromEntries(JENIS_KELUHAN_SAH.map((j) => [j, JENIS_KELUHAN[j].divisi])) as Record<JenisKeluhan, Divisi>;

/** diterima -> diputuskan -> dilaksanakan -> selesai (toko menyatakan beres) atau kembali ke diterima (belum beres). dibatalkan hanya dari diterima. */
export type StatusKeluhan = "diterima" | "diputuskan" | "dilaksanakan" | "selesai" | "dibatalkan";
export const STATUS_KELUHAN: Record<StatusKeluhan, { label: string; tone: "info" | "warn" | "pos" | "neu" }> = {
    diterima: { label: "Sedang diperiksa", tone: "warn" }, diputuskan: { label: "Sudah diputuskan", tone: "info" }, dilaksanakan: { label: "Menunggu jawaban toko", tone: "info" },
    selesai: { label: "Selesai", tone: "pos" }, dibatalkan: { label: "Dibatalkan", tone: "neu" },
};
export const TERBUKA: readonly StatusKeluhan[] = ["diterima", "diputuskan", "dilaksanakan"];
export const SUMBER_KELUHAN = { kunjungan: "Saat kunjungan", telepon: "Lewat telepon", pesan: "Lewat pesan", datang: "Datang ke kantor" } as const;
export type SumberKeluhan = keyof typeof SUMBER_KELUHAN;
export type DokumenKeluhan = "faktur" | "retur" | "tanpa";
export const DOKUMEN_KELUHAN: Record<DokumenKeluhan, string> = { faktur: "Faktur", retur: "Retur", tanpa: "Tidak terkait faktur atau retur" };
export type HasilKeluhan = "dipenuhi" | "sebagian" | "tidak_dipenuhi";
export const HASIL_KELUHAN: Record<HasilKeluhan, string> = { dipenuhi: "Dipenuhi", sebagian: "Dipenuhi sebagian", tidak_dipenuhi: "Tidak dipenuhi" };

/** Pembuka halaman dan API. Yang terlihat tetap disaring per akun (./db `terlihat`). */
export const IZIN_KELUHAN: readonly string[] = ["form_kontrol.view", "pelanggan.lihat", "pelanggan.semua_divisi", ...IZIN_KASUS];
export const URAIAN_MIN = 10, TEKS_MIN = 5, TEKS_MAKS = 1000;

const teks = (v: unknown, maks = TEKS_MAKS) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, maks) : "");
export type IsianKeluhan = { id: string; jenis: JenisKeluhan; uraian: string; sumber: SumberKeluhan; notaUsulan: string; fotoUrl: string | null };
export function uraiKeluhan(v: unknown): { isi: IsianKeluhan } | { error: string } {
    const x = (v ?? {}) as Record<string, unknown>, uraian = teks(x.uraian), foto = teks(x.fotoUrl, 200);
    if (typeof x.id !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x.id)) return { error: "Isian keluhan tidak terbaca. Muat ulang layar." };
    if (!Object.hasOwn(JENIS_KELUHAN, String(x.jenis))) return { error: "Pilih jenis keluhannya." };
    if (!Object.hasOwn(SUMBER_KELUHAN, String(x.sumber))) return { error: "Pilih dari mana keluhan ini diterima." };
    if (uraian.length < URAIAN_MIN) return { error: `Tulis keluhannya, minimal ${URAIAN_MIN} huruf.` };
    if (foto && !/^\/api\/uploads\/form-kontrol\/[\w-]+\.jpg$/.test(foto)) return { error: "Foto tidak terbaca. Ambil ulang fotonya." };
    return { isi: { id: x.id.toLowerCase(), jenis: x.jenis as JenisKeluhan, uraian, sumber: x.sumber as SumberKeluhan, notaUsulan: teks(x.notaUsulan, 80), fotoUrl: foto || null } };
}

export const AKSI_KELUHAN = { pastikan: "Pastikan transaksinya", putuskan: "Putuskan", laksanakan: "Catat pelaksanaan", konfirmasi: "Catat jawaban toko", batalkan: "Batalkan keluhan", catatan: "Tambah catatan" } as const;
export type AksiKeluhan = keyof typeof AKSI_KELUHAN;
export const AKSI_KELUHAN_SAH = Object.keys(AKSI_KELUHAN) as AksiKeluhan[];
type Tolak = { status: number; error: string };
const tolak = (status: number, error: string): Tolak => ({ status, error });
export type KeluhanAksi = { status: StatusKeluhan; pelaporId: string; dokumenJenis: DokumenKeluhan | null; dilaksanakanId: string | null; /** Kasusnya sedang dikerjakan orang ini. */ picId: string | null;
    /** Akun ini pencatatnya, Sales rutenya, sedang mengunjungi tokonya, atau dari bagian yang menangani. */ bolehJawab: boolean };

/** null = boleh. Pemanggil sudah memastikan akun ini boleh melihat keluhannya. Yang melaksanakan tidak mencatat jawaban toko atas pekerjaannya sendiri. */
export function periksaAksi(k: KeluhanAksi, aksi: AksiKeluhan, a: { id: string; atur: boolean }): Tolak | null {
    if (aksi === "catatan") return null;
    if (!TERBUKA.includes(k.status)) return tolak(409, "Keluhan ini sudah ditutup. Bila masalahnya muncul lagi, catat keluhan baru.");
    if (aksi === "konfirmasi") {
        if (k.status !== "dilaksanakan") return tolak(409, "Penyelesaiannya belum dicatat, jadi jawaban toko belum bisa diisi.");
        if (k.dilaksanakanId === a.id) return tolak(403, "Jawaban toko dicatat orang lain, bukan yang melaksanakan penyelesaiannya.");
        return a.atur || k.bolehJawab ? null : tolak(403, "Jawaban toko dicatat pencatatnya, Sales yang mengunjungi toko itu, atau bagian yang menangani.");
    }
    if (aksi === "batalkan") {
        if (k.status !== "diterima") return tolak(409, "Keluhan yang sudah diputuskan tidak bisa dibatalkan.");
        return a.atur || k.pelaporId === a.id ? null : tolak(403, "Hanya pencatatnya atau kepala bagian yang bisa membatalkan.");
    }
    if (!a.atur && k.picId !== a.id) return tolak(403, k.picId ? "Hanya penanggung jawab keluhan ini yang bisa melakukannya." : "Kerjakan dulu kasusnya di halaman Kasus Antar Bagian.");
    if (aksi === "pastikan") return k.status === "dilaksanakan" ? tolak(409, "Penyelesaiannya sudah dilaksanakan.") : null;
    if (aksi === "putuskan") return k.status !== "diterima" ? tolak(409, "Keluhan ini sudah diputuskan.") : k.dokumenJenis === null ? tolak(409, "Pastikan dulu transaksi yang dimaksud.") : null;
    return k.status === "diputuskan" ? null : tolak(409, k.status === "diterima" ? "Putuskan dulu penyelesaiannya." : "Pelaksanaannya sudah dicatat.");
}

export type BarisSumber = { id: string; nomor: string; jenis: JenisKeluhan; toko: string; divisi: string; status: StatusKeluhan; uraian: string; putaran: number };
/** Satu keluhan = satu kasus. Kasusnya tertutup sendiri begitu keluhannya selesai atau dibatalkan. */
export const masalahKeluhan = (rows: readonly BarisSumber[]): Masalah[] => rows.map((r) => ({ kunci: r.id, judul: `${JENIS_KELUHAN[r.jenis].label}: ${r.toko}`, divisi: DIVISI_JENIS[r.jenis], principal: r.divisi, dasar: "normal",
    dokumen: [{ ref: r.nomor, label: r.nomor, rincian: `${STATUS_KELUHAN[r.status].label}${r.putaran > 1 ? `, putaran ${r.putaran}` : ""}. ${r.uraian.slice(0, 160)}`, tautan: `/keluhan?id=${r.id}` }] }));
