/*
 * Tujuan: Berapa barang yang masih boleh diretur toko (owner 26 Des 2026): yang pernah diambil dikurangi yang sudah diretur dan yang masih diajukan, beserta faktur yang mendukungnya.
 * Caller: ./sisa-db, lib/form-kontrol/retur-db, form-kontrol/visit/[custCode]/ReturKunjungan.tsx, form-kontrol/PutusanRetur.tsx, db/schema (tipe). Uji: ./sisa.test.ts.
 * Dependensi: lib/form-kontrol/saran-stok (Satuan). Main Functions: hitungSisa, bagiPermintaan, untukDisimpan, perluRiwayat, tanpaRiwayat. Side Effects: tidak ada.
 */
import type { Satuan } from "@/lib/form-kontrol/saran-stok";

/** Pemutus permintaan yang seluruhnya didukung faktur. */
export const PEMUTUS_SISTEM = "sistem";
export const AKHIRAN_SISA = "-sisa";
export type FakturBarang = { nomor: string; tanggal: string; jumlah: number };
/** Semua jumlah dalam satuan terkecil. `dikurangi` = bagian faktur yang sudah terpakai retur lain; `asal` = faktur untuk permintaan ini. */
export type HitungRetur = { satuan: Satuan[]; minta: number; boleh: number; diambil: number; diretur: number; berjalan: number; sisa: number;
    faktur: (FakturBarang & { dikurangi: number })[]; /** Bagian `diambil` dan `diretur` dari sistem sebelum Accurate. */ lama?: { diambil: number; diretur: number }; asal: { nomor: string; jumlah: number }[]; /** Dokumen Accurate toko ini yang belum terbaca saat dihitung. */ returBelum: number; fakturBelum: number;
    /** Admin pernah menolak persetujuan sistem untuk barang ini di toko ini, dan belum menyetujuinya lagi. */ ditolak?: boolean };

/** Barang salah kirim atau salah order berasal dari pengiriman terakhir; selain itu barang terlama dulu. */
const DARI_TERBARU = ["salah_kirim", "salah_order"];
/** Retur di Accurate umumnya tidak menunjuk faktur asal, jadi yang sudah diretur dikurangkan dari faktur terlama dulu. `faktur` boleh tidak urut. */
export function hitungSisa(d: { satuan: Satuan[]; minta: number; kondisi: string; faktur: readonly FakturBarang[]; diretur: number; berjalan: number; returBelum: number; fakturBelum: number; ditolak?: boolean; lama?: HitungRetur["lama"] }): HitungRetur {
    const urut = [...d.faktur].sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.nomor.localeCompare(b.nomor)), diambil = urut.reduce((n, f) => n + f.jumlah, 0);
    let pakai = d.diretur + d.berjalan;
    const faktur = urut.map((f) => { const dikurangi = Math.min(f.jumlah, pakai); pakai -= dikurangi; return { ...f, dikurangi }; });
    const sisa = Math.max(0, Math.floor(diambil - d.diretur - d.berjalan + 1e-6)), boleh = d.returBelum > 0 || d.ditolak ? 0 : Math.min(d.minta, sisa), asal: HitungRetur["asal"] = [];
    let perlu = boleh;
    for (const f of DARI_TERBARU.includes(d.kondisi) ? [...faktur].reverse() : faktur) {
        const n = Math.min(perlu, f.jumlah - f.dikurangi);
        if (n > 0) { asal.push({ nomor: f.nomor, jumlah: n }); perlu -= n; }
    }
    return { satuan: d.satuan, minta: d.minta, boleh, diambil, diretur: d.diretur, berjalan: d.berjalan, sisa, faktur, asal, returBelum: d.returBelum, fakturBelum: d.fakturBelum, ...(d.lama ? { lama: d.lama } : {}), ...(d.ditolak ? { ditolak: true } : {}) };
}
/** Bagian yang boleh langsung disetujui, dan kekurangannya untuk Admin. Satuan semula dipakai selama kedua bagiannya bulat. */
export function bagiPermintaan(h: HitungRetur, satuan: Satuan): { satuan: string; boleh: number; kurang: number } {
    const kurang = h.minta - h.boleh, bulat = h.boleh % satuan.isi === 0 && kurang % satuan.isi === 0;
    return bulat ? { satuan: satuan.nama, boleh: h.boleh / satuan.isi, kurang: kurang / satuan.isi } : { satuan: h.satuan[0].nama, boleh: h.boleh, kurang };
}
/** Yang disimpan bersama permintaan: toko besar bisa punya ratusan faktur, jadi bila barangnya cukup hanya faktur asalnya. */
export const untukDisimpan = (h: HitungRetur): HitungRetur => (h.boleh < h.minta ? h : { ...h, faktur: h.faktur.filter((f) => h.asal.some((a) => a.nomor === f.nomor)) });
/** Owner: riwayat hanya diperlihatkan bila barangnya kurang, supaya tidak dipakai mencari celah retur. */
export const perluRiwayat = (h: HitungRetur) => h.returBelum === 0 && !h.ditolak && h.boleh < h.minta;
/** Bentuk yang boleh dilihat Sales. */
export const tanpaRiwayat = <T extends { hitung: HitungRetur | null; kandidatFaktur: string[]; fakturAsal: string | null }>({ hitung: h, ...r }: T) => ({ ...r, kandidatFaktur: [], fakturAsal: null,
    hitung: !h ? null : perluRiwayat(h) ? h : { ...h, diambil: 0, diretur: 0, berjalan: 0, sisa: 0, faktur: [], lama: undefined, asal: [] } });
