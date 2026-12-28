/*
 * Tujuan: Berapa barang yang masih boleh diretur toko (owner 26 Des 2026): yang pernah diambil dikurangi yang sudah diretur dan yang masih diajukan, beserta faktur dan retur yang mendukungnya.
 *   Owner 28 Des 2026: hitungan ini sekaligus putusannya, tanpa pemeriksaan Admin. Riwayat yang belum selesai dibaca = belum bisa diputuskan, Sales mencoba lagi.
 * Caller: ./sisa-db, lib/form-kontrol/retur-db, form-kontrol/visit/[custCode]/ReturKunjungan.tsx, form-kontrol/PutusanRetur.tsx, db/schema (tipe). Uji: ./sisa.test.ts.
 * Dependensi: lib/form-kontrol/saran-stok (Satuan, teksJumlah). Main Functions: hitungSisa, riwayatBelum, bagiPermintaan, kalimatSisa, untukDisimpan, perluRiwayat, tanpaRiwayat. Side Effects: tidak ada.
 */
import { teksJumlah, type Satuan } from "@/lib/form-kontrol/saran-stok";

/** Pemutus semua permintaan sejak 28 Des 2026. */
export const PEMUTUS_SISTEM = "sistem";
/** Satu faktur atau retur yang memuat barang itu. `disc` = persen bertingkat apa adanya, `pot` = rupiah, `ket` = keterangan dokumennya. */
export type FakturBarang = { nomor: string; tanggal: string; jumlah: number; disc?: string | null; pot?: number | null; ket?: string | null };
/** Semua jumlah dalam satuan terkecil. `dikurangi` = bagian faktur yang sudah terpakai retur lain; `asal` = faktur untuk permintaan ini. */
export type HitungRetur = { satuan: Satuan[]; minta: number; boleh: number; diambil: number; diretur: number; berjalan: number; sisa: number;
    faktur: (FakturBarang & { dikurangi: number })[]; /** Kosong pada permintaan sebelum 28 Des 2026. */ retur?: FakturBarang[]; /** Bagian `diambil` dan `diretur` dari sistem sebelum Accurate. */ lama?: { diambil: number; diretur: number }; asal: { nomor: string; jumlah: number }[]; /** Dokumen Accurate toko ini yang belum terbaca saat dihitung. */ returBelum: number; fakturBelum: number;
    /** Admin pernah menolak barang ini di toko ini: keterangan untuk Admin sebelum menerbitkan SRB, tidak mengubah hitungan. */ ditolak?: boolean };

/** Barang salah kirim atau salah order berasal dari pengiriman terakhir; selain itu barang terlama dulu. */
const DARI_TERBARU = ["salah_kirim", "salah_order"];
/** Retur di Accurate umumnya tidak menunjuk faktur asal, jadi yang sudah diretur dikurangkan dari faktur terlama dulu. `faktur` boleh tidak urut. */
export function hitungSisa(d: { satuan: Satuan[]; minta: number; kondisi: string; faktur: readonly FakturBarang[]; diretur: number; berjalan: number; returBelum: number; fakturBelum: number; ditolak?: boolean; lama?: HitungRetur["lama"]; retur?: FakturBarang[] }): HitungRetur {
    const urut = [...d.faktur].sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.nomor.localeCompare(b.nomor)), diambil = urut.reduce((n, f) => n + f.jumlah, 0);
    let pakai = d.diretur + d.berjalan;
    const faktur = urut.map((f) => { const dikurangi = Math.min(f.jumlah, pakai); pakai -= dikurangi; return { ...f, dikurangi }; });
    const sisa = Math.max(0, Math.floor(diambil - d.diretur - d.berjalan + 1e-6)), boleh = d.returBelum > 0 ? 0 : Math.min(d.minta, sisa), asal: HitungRetur["asal"] = [];
    let perlu = boleh;
    for (const f of DARI_TERBARU.includes(d.kondisi) ? [...faktur].reverse() : faktur) {
        const n = Math.min(perlu, f.jumlah - f.dikurangi);
        if (n > 0) { asal.push({ nomor: f.nomor, jumlah: n }); perlu -= n; }
    }
    return { satuan: d.satuan, minta: d.minta, boleh, diambil, diretur: d.diretur, berjalan: d.berjalan, sisa, faktur, retur: d.retur ?? [], asal, returBelum: d.returBelum, fakturBelum: d.fakturBelum, ...(d.lama ? { lama: d.lama } : {}), ...(d.ditolak ? { ditolak: true } : {}) };
}
/** Belum bisa diputuskan: retur toko ini belum terbaca semua, atau barangnya kurang padahal masih ada faktur yang belum terbaca. */
export const riwayatBelum = (h: HitungRetur) => h.returBelum > 0 || (h.sisa < h.minta && h.fakturBelum > 0);
/** Satuan semula dipakai selama yang boleh dan yang diminta sama-sama bulat; selain itu satuan terkecil. */
export function bagiPermintaan(h: HitungRetur, satuan: Satuan): { satuan: string; minta: number; boleh: number } {
    return h.boleh % satuan.isi === 0 && h.minta % satuan.isi === 0 ? { satuan: satuan.nama, minta: h.minta / satuan.isi, boleh: h.boleh / satuan.isi } : { satuan: h.satuan[0].nama, minta: h.minta, boleh: h.boleh };
}
/** Kalimat putusan untuk Sales, SPV, dan Admin (owner 28 Des 2026); null = barangnya cukup. */
export function kalimatSisa(h: HitungRetur, toko: string): string | null {
    if (h.boleh >= h.minta) return null;
    if (h.boleh > 0) return `Hanya ${teksJumlah(h.boleh, h.satuan)} yang bisa diretur, sesuai riwayat pengambilan dan retur ${toko}.`;
    return h.diambil > 0 ? `Tidak ada yang bisa diretur lagi, sesuai riwayat pengambilan dan retur ${toko}.` : `${toko} belum pernah mengambil barang ini, jadi tidak bisa diretur.`;
}
/** Yang disimpan bersama permintaan: toko besar bisa punya ratusan faktur, jadi bila barangnya cukup hanya faktur asalnya. */
export const untukDisimpan = (h: HitungRetur): HitungRetur => (h.boleh < h.minta ? h : { ...h, faktur: h.faktur.filter((f) => h.asal.some((a) => a.nomor === f.nomor)), retur: [] });
/** Owner: riwayat hanya diperlihatkan bila barangnya kurang, supaya tidak dipakai mencari celah retur. */
export const perluRiwayat = (h: HitungRetur) => h.returBelum === 0 && h.boleh < h.minta;
/** Bentuk yang boleh dilihat Sales. */
export const tanpaRiwayat = <T extends { hitung: HitungRetur | null; kandidatFaktur: string[]; fakturAsal: string | null }>({ hitung: h, ...r }: T) => ({ ...r, kandidatFaktur: [], fakturAsal: null,
    hitung: !h ? null : perluRiwayat(h) ? h : { ...h, diambil: 0, diretur: 0, berjalan: 0, sisa: 0, faktur: [], retur: [], lama: undefined, asal: [] } });
