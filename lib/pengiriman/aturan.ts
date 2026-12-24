/*
 * Tujuan: Aturan MURNI pengiriman (owner Q174-Q190, Q1071, Q1074, Q1075): status perjalanan, hasil kirim, nota asli, dan uang COD yang masing-masing berdiri sendiri (Q181);
 *   alasan resmi; pemeriksaan isian driver; batas kirim H+2 hari kerja; dan apa yang masih menahan sebuah perjalanan ditutup.
 * Caller: ./db.ts, app/api/pengiriman/**, app/(dashboard)/pengiriman/**, db/schema.ts (tipe), lib/rbac.ts, lib/beranda.ts. Uji: ./aturan.test.ts.
 * Dependensi: lib/kalender-kerja. Main Functions: uraiHasil, halanganTutup, batasKirim, kembaliBarang, bolehNota. Side Effects: tidak ada.
 */
import { hariKerjaBerikutnya, type UbahanKalender } from "../kalender-kerja";

export const IZIN_KIRIM = { lihat: "pengiriman.lihat", atur: "pengiriman.atur", driver: "pengiriman.driver", gudang: "pengiriman.gudang" } as const;
/** Kasir menerima uang COD dan Incaso menerima nota asli memakai kunci yang sudah dipegang grupnya. */
export const IZIN_COD = "kasir.catat", IZIN_NOTA_INCASO = "pelunasan.kirim";
export const IZIN_PENGIRIMAN = [IZIN_KIRIM.lihat, IZIN_KIRIM.atur, IZIN_KIRIM.gudang, IZIN_COD, IZIN_NOTA_INCASO] as const;
export const IZIN_JALAN = [IZIN_KIRIM.driver, IZIN_KIRIM.atur] as const;

/** disusun -> berangkat -> kembali -> ditutup; dibatalkan hanya dari disusun. */
export type StatusJalan = "disusun" | "berangkat" | "kembali" | "ditutup" | "dibatalkan";
export type HasilKirim = "menunggu" | "diterima" | "sebagian" | "gagal";
/** dibawa -> kembali (Gudang) -> incaso (Incaso, orang lain); dibawa <-> ditahan_toko / hilang selama belum kembali. */
export type NotaAsli = "dibawa" | "ditahan_toko" | "hilang" | "kembali" | "incaso";
export type MetodeCod = "tunai" | "transfer" | "giro";

export const LABEL_JALAN: Record<StatusJalan, string> = { disusun: "Sedang disusun", berangkat: "Di jalan", kembali: "Kembali, belum ditutup", ditutup: "Selesai", dibatalkan: "Dibatalkan" };
export const LABEL_HASIL: Record<HasilKirim, string> = { menunggu: "Belum ada hasil", diterima: "Diterima", sebagian: "Diterima sebagian", gagal: "Gagal kirim" };
export const LABEL_NOTA: Record<NotaAsli, string> = { dibawa: "Dibawa driver", ditahan_toko: "Ditahan toko", hilang: "Hilang", kembali: "Kembali di gudang", incaso: "Diterima Incaso" };
export const LABEL_COD: Record<MetodeCod, string> = { tunai: "Tunai", transfer: "Transfer", giro: "Giro atau cek" };
/** Q1074: alasan per barang yang tidak diterima. */
export const ALASAN_TOLAK: Record<string, string> = { salah_barang: "Salah barang", rusak: "Rusak", kedaluwarsa: "Kedaluwarsa terlalu dekat", jumlah_beda: "Jumlah berbeda", harga: "Harga tidak sesuai", ditolak_toko: "Toko menolak", lain: "Lainnya" };
/** Q184: alasan seluruh nota gagal dikirim. */
export const ALASAN_GAGAL: Record<string, string> = { toko_tutup: "Toko tutup", penerima_tidak_ada: "Penerima tidak ada", alamat: "Alamat bermasalah", jadwal: "Jadwal terima barang berbeda", akses: "Lokasi tidak bisa dimasuki",
    ditolak: "Seluruh barang ditolak", kendaraan: "Kendala kendaraan", lain: "Lainnya" };
export const HARI_KIRIM = 2;

export type IsianHasil = { kiriman: string; notaId: number; hasil: Exclude<HasilKirim, "menunggu">; alasan: string | null; catatan: string | null; penerima: string | null;
    barang: { baris: number; diterima: number; alasan: string | null }[]; nota: "dibawa" | "ditahan_toko"; notaCatatan: string | null; cod: { nominal: number; metode: MetodeCod } | null;
    tiba: string | null; pada: string | null; lat: number | null; lng: number | null };

export const ID_KIRIMAN = /^[A-Za-z0-9-]{8,60}$/;
const teks = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const iso = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);
export const titik = (lat: unknown, lng: unknown) => (typeof lat === "number" && typeof lng === "number" && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : { lat: null, lng: null });
/** Foto wajib sebagai bukti, kecuali barangnya tidak pernah sampai karena kendaraan. */
export const fotoWajib = (x: Pick<IsianHasil, "hasil" | "alasan">) => !(x.hasil === "gagal" && x.alasan === "kendaraan");

/** Isian satu nota dari ponsel driver atau petugas. Jumlah per barang dibandingkan dengan muatannya di ./db. */
export function uraiHasil(v: unknown): { isi: IsianHasil } | { error: string } {
    const x = (v ?? {}) as Record<string, unknown>, kiriman = teks(x.kiriman, 60), hasil = teks(x.hasil, 20) as IsianHasil["hasil"], catatan = teks(x.catatan, 500) || null;
    if (!ID_KIRIMAN.test(kiriman) || !Number.isSafeInteger(x.notaId)) return { error: "Laporan pengiriman tidak terbaca. Muat ulang layar." };
    if (!["diterima", "sebagian", "gagal"].includes(hasil)) return { error: "Pilih hasil pengirimannya." };
    const penerima = hasil === "gagal" ? null : teks(x.penerima, 100), alasan = hasil === "gagal" ? teks(x.alasan, 30) : null;
    if (penerima !== null && penerima.length < 2) return { error: "Tulis nama penerima di toko." };
    if (alasan !== null && !Object.hasOwn(ALASAN_GAGAL, alasan)) return { error: "Pilih alasan gagal kirim." };
    if (alasan === "lain" && (catatan ?? "").length < 5) return { error: "Tulis catatannya (minimal 5 huruf)." };
    const barang: IsianHasil["barang"] = [];
    if (hasil === "sebagian") for (const b of Array.isArray(x.barang) ? x.barang as Record<string, unknown>[] : []) {
        const alasanB = teks(b?.alasan, 30) || null;
        if (!Number.isSafeInteger(b?.baris) || typeof b.diterima !== "number" || !Number.isFinite(b.diterima) || b.diterima < 0) return { error: "Jumlah barang yang diterima tidak terbaca." };
        if (alasanB !== null && !Object.hasOwn(ALASAN_TOLAK, alasanB)) return { error: "Alasan penolakan barang tidak dikenal." };
        barang.push({ baris: b.baris as number, diterima: b.diterima, alasan: alasanB });
    }
    if (hasil === "sebagian" && (barang.length === 0 || barang.some((b) => b.alasan === "lain")) && (catatan ?? "").length < 5) return { error: "Tulis catatannya (minimal 5 huruf)." };
    const nota = hasil !== "gagal" && x.nota === "ditahan_toko" ? "ditahan_toko" as const : "dibawa" as const, notaCatatan = nota === "ditahan_toko" ? teks(x.notaCatatan, 300) || "Ditinggal di toko" : null;
    const c = (x.cod ?? null) as { nominal?: unknown; metode?: unknown } | null;
    if (c && (hasil === "gagal" || typeof c.nominal !== "number" || !Number.isFinite(c.nominal) || c.nominal < 0 || c.nominal > 1e12 || !Object.hasOwn(LABEL_COD, String(c.metode)))) return { error: "Nominal atau cara bayar COD tidak terbaca." };
    return { isi: { kiriman, notaId: x.notaId as number, hasil, alasan, catatan, penerima, barang, nota, notaCatatan, cod: c ? { nominal: Math.round((c.nominal as number) * 100) / 100, metode: c.metode as MetodeCod } : null, tiba: iso(x.tiba), pada: iso(x.pada), ...titik(x.lat, x.lng) } };
}

/** Owner Q1071: sampai di toko paling lambat dua hari kerja sesudah tanggal faktur. */
export function batasKirim(tanggalFaktur: string, ubahan: readonly UbahanKalender[] = []): string {
    let t = tanggalFaktur;
    for (let i = 0; i < HARI_KIRIM; i++) t = hariKerjaBerikutnya(t, ubahan);
    return t;
}

export type BarangTutup = { kode: string; nama: string; satuan: string; dikirim: number; diterima: number | null; fisik: number | null };
export type NotaTutup = { nomor: string; hasil: HasilKirim; nota: NotaAsli; cod: boolean; codNominal: number | null; codKasirPada: unknown; barang: readonly BarangTutup[] };
/** Yang seharusnya kembali ke gudang; null = driver belum melaporkan per barang. */
export const kembaliBarang = (b: Pick<BarangTutup, "dikirim" | "diterima">) => (b.diterima === null ? null : Math.round((b.dikirim - b.diterima) * 10_000) / 10_000);
export type Halangan = { kunci: "hasil" | "rincian" | "hitung" | "selisih" | "nota" | "cod" | "ambil" | "retur"; label: string; jumlah: number; contoh: string[] };
export type PengecualianTutup = { penanggungJawab: string; alasan: string; halangan: Halangan[] };

/** Q189/Q1075: semua yang harus beres sebelum perjalanan ditutup biasa. `returBelumDiperiksa` = barang retur yang diambil tetapi belum diperiksa gudang;
 * `srbTanpaCatatan` = SRB yang dibawa tetapi belum ada catatan pengambilannya (laporannya bisa masih tertahan di ponsel driver). */
export function halanganTutup(nota: readonly NotaTutup[], returBelumDiperiksa: readonly string[] = [], srbTanpaCatatan: readonly string[] = []): Halangan[] {
    const w = new Map<Halangan["kunci"], Halangan>();
    const LABEL: Record<Halangan["kunci"], string> = { hasil: "Nota belum ada hasil pengirimannya", rincian: "Jumlah diterima per barang belum terbaca", hitung: "Barang kembali belum dihitung gudang", selisih: "Barang kembali tidak sama dengan yang seharusnya",
        nota: "Nota asli belum kembali", cod: "Uang COD belum diterima Kasir", ambil: "SRB belum ada catatan pengambilannya", retur: "Barang retur belum diperiksa gudang" };
    const isi = (kunci: Halangan["kunci"], contoh: string) => { const h = w.get(kunci) ?? { kunci, label: LABEL[kunci], jumlah: 0, contoh: [] }; h.jumlah++; if (h.contoh.length < 5) h.contoh.push(contoh); w.set(kunci, h); };
    for (const n of nota) {
        if (n.hasil === "menunggu") isi("hasil", n.nomor);
        if (n.hasil === "sebagian" || n.hasil === "gagal") {
            if (n.barang.length === 0 || n.barang.some((b) => b.diterima === null)) isi("rincian", n.nomor);
            for (const b of n.barang) {
                const k = kembaliBarang(b);
                if (!k) continue;
                if (b.fisik === null) isi("hitung", `${n.nomor}: ${b.nama}`);
                else if (Math.abs(b.fisik - k) > 0.0001) isi("selisih", `${n.nomor}: ${b.nama}, seharusnya ${k}, dihitung ${b.fisik} ${b.satuan}`);
            }
        }
        if (n.nota === "dibawa") isi("nota", n.nomor);
        if (n.cod && (n.hasil === "diterima" || n.hasil === "sebagian") && n.codNominal !== 0 && !n.codKasirPada) isi("cod", n.nomor);
    }
    for (const s of srbTanpaCatatan) isi("ambil", s);
    for (const r of returBelumDiperiksa) isi("retur", r);
    return [...w.values()];
}

const NOTA_DARI: Partial<Record<NotaAsli, readonly NotaAsli[]>> = { kembali: ["dibawa", "ditahan_toko", "hilang"], ditahan_toko: ["dibawa", "hilang"], hilang: ["dibawa", "ditahan_toko"], incaso: ["kembali"] };
export const bolehNota = (dari: NotaAsli, ke: NotaAsli) => NOTA_DARI[ke]?.includes(dari) === true;
