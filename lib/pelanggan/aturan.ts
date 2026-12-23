/*
 * Tujuan: Aturan MURNI Pelanggan 360 (P1.6; owner Q10, Q63-Q66): kondisi toko dibanding kebiasaan toko itu sendiri, tanda tindak lanjut, kemungkinan sebab, dan jenis catatan
 *   lapangan. Kondisi hanya untuk urutan tindak lanjut penjualan; bukan penilaian kredit (Q64).
 * Caller: ./db.ts, app/api/pelanggan, app/(dashboard)/pelanggan. Uji: ./aturan.test.ts. Dependensi: lib/form-kontrol/pola-beli, saran-stok (selisihHari). Main Functions: kondisiToko, sebabMungkin, periksaCatatan.
 * Side Effects: tidak ada.
 */
import { polaBeli, type HariBeli, type PolaBeli } from "../form-kontrol/pola-beli";
import { selisihHari } from "../form-kontrol/saran-stok";
import { periksaKeluar } from "../super-ai/samar";

/** lihat = divisi menurut penugasan akun; semua = seluruh divisi (BD, Owner, Finance); sahkan = petugas yang mengesahkan kelompok toko (Q10). */
export const IZIN_PEL = { lihat: "pelanggan.lihat", semua: "pelanggan.semua_divisi", sahkan: "pelanggan.sahkan_toko" } as const;
export const IZIN_PEL_SEMUA: readonly string[] = Object.values(IZIN_PEL);

export const KONDISI = {
    berisiko: { label: "Berisiko berhenti", arti: "Sudah jauh melewati jarak belanja biasanya." },
    perhatian: { label: "Perlu perhatian", arti: "Nilai atau jenis barang yang dibeli turun." },
    tidak_aktif: { label: "Tidak aktif", arti: "Sudah lama tidak membeli." },
    berkembang: { label: "Berkembang", arti: "Pembelian naik dan jenis barangnya tidak berkurang." },
    stabil: { label: "Stabil", arti: "Pembelian sesuai kebiasaan." },
    kurang: { label: "Data belum cukup", arti: "Riwayat pembelian belum cukup untuk dibandingkan." },
} as const;
export type Kondisi = keyof typeof KONDISI;

/** Batas "berisiko": dua kali jarak belanja biasa, sedikitnya seminggu lebih lama. Batas "tidak aktif": 90 hari atau tiga kali jarak biasa, mana yang lebih lama. */
export const HARI_TIDAK_AKTIF = 90, NAIK_BERKEMBANG = 20, TURUN_BARANG = 30;
export const batasRisiko = (interval: number) => Math.max(interval * 2, interval + 7);
export type BahanKondisi = { hari: readonly HariBeli[]; hariIni: string; /** jenis barang berbeda 30 hari terakhir, dan rata-rata per 30 hari pada 90 hari sebelumnya */ barangKini?: number; barangDulu?: number };
export type HasilKondisi = { kondisi: Kondisi; alasan: string; /** baru membeli lagi sesudah lama berhenti */ kembali: boolean; pola: PolaBeli; /** perubahan nilai 30 hari terakhir terhadap rata-rata sebelumnya (persen) */ ubah: number | null };

export function kondisiToko(b: BahanKondisi): HasilKondisi {
    const pola = polaBeli(b.hari, b.hariIni), h = b.hari.filter((x) => x.dpp > 0 && x.tanggal <= b.hariIni), sejak = pola.hariSejak, iv = pola.interval;
    const umur = (x: HariBeli) => selisihHari(x.tanggal, b.hariIni), jumlah = (a: number, z: number) => h.reduce((n, x) => (umur(x) >= a && umur(x) < z ? n + x.dpp : n), 0), dasar = jumlah(30, 120) / 3;
    // Pembandingnya 90 hari penuh: toko yang baru mulai membeli belum punya kebiasaan, jadi tidak disebut naik.
    const ubah = dasar > 0 && umur(h[0]) >= 90 && h.filter((x) => umur(x) >= 30 && umur(x) < 120).length >= 2 ? Math.round((jumlah(0, 30) / dasar - 1) * 100) : null;
    // Jeda terakhir sebelum pembelian terbaru: kembali aktif bila jedanya melewati batas tidak aktif dan pembelian terbarunya masih baru.
    const kembali = h.length >= 2 && sejak !== null && sejak < 30 && h.some((x, i) => i > 0 && umur(x) < 30 && selisihHari(h[i - 1].tanggal, x.tanggal) >= HARI_TIDAK_AKTIF);
    const jadi = (kondisi: Kondisi, alasan: string): HasilKondisi => ({ kondisi, alasan, kembali, pola, ubah });
    if (sejak === null) return jadi("kurang", "Belum ada pembelian dalam 6 bulan terakhir.");
    const biasa = iv === null ? "" : `Biasanya membeli tiap ±${Math.round(iv)} hari. `;
    if (sejak >= Math.max(HARI_TIDAK_AKTIF, (iv ?? 0) * 3)) return jadi("tidak_aktif", `${biasa}Sudah ${sejak} hari tidak membeli.`);
    if (kembali) return jadi("stabil", `Membeli lagi sesudah lebih dari ${HARI_TIDAK_AKTIF} hari berhenti.`);
    if (iv === null) return jadi("kurang", `Baru ${pola.kali} kali membeli dalam 6 bulan terakhir, terakhir ${sejak} hari lalu.`);
    if (sejak > batasRisiko(iv)) return jadi("berisiko", `${biasa}Sekarang sudah ${sejak} hari.`);
    const barangTurun = (b.barangDulu ?? 0) >= 3 ? Math.round((1 - (b.barangKini ?? 0) / b.barangDulu!) * 100) : 0;
    if (pola.turun !== null) return jadi("perhatian", `Nilai pembelian 30 hari terakhir turun ${pola.turun}% dari kebiasaannya.`);
    if (barangTurun >= TURUN_BARANG) return jadi("perhatian", `Jenis barang yang dibeli turun ${barangTurun}% dari kebiasaannya.`);
    if (ubah !== null && ubah >= NAIK_BERKEMBANG && (b.barangKini ?? 0) >= (b.barangDulu ?? 0)) return jadi("berkembang", `Nilai pembelian 30 hari terakhir naik ${ubah}% dari kebiasaannya.`);
    return jadi("stabil", `${biasa}Terakhir ${sejak} hari lalu.`);
}

export type BahanSebab = { hariData: number | null; barangKosong: number; barangRutin: number; retur60: number; beli60: number; kodeLain: string[]; notaLewat: number; kunjunganTanpaOrder: number; tertunda: number };
/** Hal yang perlu diperiksa sebelum toko disebut berhenti (Q65). Kemungkinan, bukan kesimpulan. */
export function sebabMungkin(b: BahanSebab): string[] {
    const s: string[] = [];
    if (b.hariData === null || b.hariData > 2) s.push(b.hariData === null ? "Data penjualan belum pernah dihitung." : `Data penjualan baru sampai ${b.hariData} hari lalu, jadi pembelian terbaru bisa belum terlihat.`);
    if (b.kodeLain.length) s.push(`Toko ini punya kode lain yang masih membeli: ${b.kodeLain.join(", ")}.`);
    if (b.tertunda > 0) s.push(`${b.tertunda} order belum menjadi faktur.`);
    if (b.barangKosong > 0) s.push(`${b.barangKosong} dari ${b.barangRutin} barang yang biasa dibeli sedang kosong.`);
    if (b.notaLewat > 0) s.push(`${b.notaLewat} nota sudah lewat jatuh tempo, order baru bisa tertahan.`);
    if (b.retur60 > 0 && b.retur60 >= Math.max(1, b.beli60) * 0.2) s.push("Retur 60 hari terakhir besar dibanding pembeliannya.");
    if (b.kunjunganTanpaOrder >= 3) s.push(`${b.kunjunganTanpaOrder} kunjungan terakhir berturut-turut tanpa order.`);
    return s;
}

// ── Catatan lapangan (Q66) ───────────────────────────────────────────────────
/** `bersama` = informasi operasional yang boleh dilihat semua divisi toko itu; sisanya hanya divisi pembuatnya. */
export const JENIS_CATATAN = {
    jam_kunjungan: { label: "Jam terbaik berkunjung", bersama: true }, hari_terima: { label: "Hari penerimaan barang", bersama: true }, kendala_kirim: { label: "Kendala pengiriman", bersama: true },
    jadwal_pesan: { label: "Jadwal pemesanan", bersama: false }, kemasan: { label: "Pilihan kemasan", bersama: false }, produk_dicari: { label: "Produk yang sering diminta", bersama: false },
    kesepakatan: { label: "Kesepakatan operasional", bersama: false }, lainnya: { label: "Lainnya", bersama: false },
} as const;
export type JenisCatatan = keyof typeof JENIS_CATATAN;
export const JENIS_BERSAMA = (Object.keys(JENIS_CATATAN) as JenisCatatan[]).filter((k) => JENIS_CATATAN[k].bersama);
export const SUMBER_CATATAN = { kunjungan: "Dilihat saat kunjungan", pemilik: "Kata pemilik atau penjaga toko", telepon: "Lewat telepon atau pesan", lainnya: "Lainnya" } as const;
/** null = boleh disimpan. Data pribadi dan nominal bukan isi catatan toko. */
export function periksaCatatan(c: { jenis: string; isi: string; sumber: string }): string | null {
    if (!Object.hasOwn(JENIS_CATATAN, c.jenis)) return "Pilih jenis catatan.";
    if (!Object.hasOwn(SUMBER_CATATAN, c.sumber)) return "Pilih sumber catatan.";
    const n = c.isi.trim().length;
    if (n < 5 || n > 300) return "Isi catatan 5 sampai 300 huruf.";
    if (periksaKeluar(c.isi, []) !== null || /\d(?:[\s.-]?\d){7,}/.test(c.isi)) return "Jangan tulis nomor telepon, KTP, rekening, email, atau nominal uang di catatan toko.";
    return null;
}

// ── Kelompok toko (Q10) ──────────────────────────────────────────────────────
export const KEPUTUSAN_GRUP = { satu_toko: "Satu toko", beda_toko: "Bukan toko yang sama" } as const;

/** Hasil peluang (Q1162): pembelian ulang hanya dinilai untuk toko yang umurnya sudah melewati jendelanya. */
export const JENDELA_ULANG = [30, 60, 90] as const;
