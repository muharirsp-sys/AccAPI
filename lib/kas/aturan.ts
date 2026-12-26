/*
 * Tujuan: Aturan Kas dan Bank (owner Q110, Q304, Q308-Q314), murni tanpa DB: perkiraan kas harian, kekurangan dan penyebabnya, tujuh keadaan buruk,
 *   urutan pembayaran pemasok, usulan jadwal yang menjaga saldo minimum, dan umur modal kerja.
 *   Saldo `null` = belum dikonfirmasi: perkiraan tetap dihitung sebagai masuk dikurangi keluar, tetapi kekurangan tidak dinyatakan.
 * Caller: ./db, ./ramal, app/api/kas, app/(dashboard)/kas-bank. Uji: ./aturan.test.ts. Dependensi: lib/form-kontrol/saran-stok (tanggal).
 * Main Functions: jenisAkun, proyeksi, simulasi, penyebab, langkah, urutBayar, jadwalBayar, hariRencana, umurModal. Side Effects: tidak ada.
 */
import { selisihHari, tambahHari } from "../form-kontrol/saran-stok.ts";
import { rupiah } from "../laporan-harian/ui.ts";
import { tanggalWita } from "../tampil.ts";

export const IZIN_KAS = { lihat: "kas.lihat", catat: "kas.catat", atur: "kas.atur" } as const;
export const IZIN_KAS_SEMUA: readonly string[] = Object.values(IZIN_KAS);
export const BATAS = { /** Konfirmasi saldo lebih lama dari ini perlu diperbarui. */ konfirmasi: 3, /** Utang yang lewat lebih lama dari ini dipisahkan: kemungkinan sudah dibayar tetapi belum dibukukan. */ utangLama: 90, /** Usulan menunda paling lama sekian hari. */ tunda: 14, ramal: 365, teks: 300 } as const;
export const HORIZON = [{ hari: 1, label: "Hari ini" }, { hari: 7, label: "7 hari" }, { hari: 30, label: "30 hari" }, { hari: 91, label: "13 minggu" }, { hari: 365, label: "12 bulan" }] as const;

// ---------------------------------------------------------------- akun
export type JenisAkun = "bank" | "tunai" | "tidak";
export const LABEL_AKUN: Record<JenisAkun, string> = { bank: "Rekening bank", tunai: "Kas fisik", tidak: "Tidak dihitung" };
export const SUMBER_SALDO = { rekening_koran: "Rekening koran", lihat_bank: "Dilihat di bank", hitung_fisik: "Hitung fisik" } as const;
export type SumberSaldo = keyof typeof SUMBER_SALDO;
/** Bawaan dari namanya; yang bukan rekening bank atau kas fisik (penampungan, klaim, bon, cek dan BG) tidak dihitung sampai Kepala Finance memilihnya. */
export const jenisAkun = (nama: string): JenisAkun => (/^bank .*\d{4}/i.test(nama.trim()) ? "bank" : /^kas (besar|kecil|koin)$/i.test(nama.trim()) ? "tunai" : "tidak");

// ---------------------------------------------------------------- perkiraan
/** Penerimaan satu hari. `lama` = tagihan yang sudah ada menurut kebiasaan toko, `tepat` = bila yang belum jatuh tempo dibayar tepat waktu, `baru` = dari penjualan berikutnya. */
export type RamalHari = { hari: string; lama: number; tepat: number; baru: number };
export type Keluar = { id: string; siapa: string; hari: string; nilai: number; jenis: "utang" | "rencana" };
export type Bahan = {
    /** Hari pertama perkiraan. */ mulai: string; saldo: number | null; minimum: number;
    masuk: readonly RamalHari[]; /** Penerimaan tagihan yang sudah ada dari pelanggan terbesar; bagian dari `masuk`. */ besar: readonly { kode: string; nama: string; perHari: Readonly<Record<string, number>> }[];
    /** Giro yang sudah dipegang, pada tanggal cairnya, dan penerimaan lain yang dicatat Finance. */ pasti: readonly { hari: string; nilai: number }[];
    keluar: readonly Keluar[]; /** Pembayaran untuk pembelian yang belum terjadi, hari ke-0 dan seterusnya. */ beli: readonly number[];
};
export type Keadaan = { mundur: number; jualTurun: number; termin: number; stokNaik: number; klaim: number; biayaNaik: number; gagal: number; tepat: boolean };
export const NORMAL: Keadaan = { mundur: 0, jualTurun: 0, termin: 0, stokNaik: 0, klaim: 0, biayaNaik: 0, gagal: 0, tepat: false };
/** Q110. Hati-hati memakai batas paling ringan dari Q314. */
export const SKENARIO = {
    hati: { label: "Hati-hati", ket: "Penerimaan mundur 7 hari dan penjualan turun 10%", keadaan: { ...NORMAL, mundur: 7, jualTurun: 10 } },
    utama: { label: "Utama", ket: "Toko membayar menurut kebiasaannya", keadaan: NORMAL },
    baik: { label: "Baik", ket: "Tagihan yang belum jatuh tempo dibayar tepat waktu", keadaan: { ...NORMAL, tepat: true } },
} as const;
export type KodeSkenario = keyof typeof SKENARIO;
/** Q314: batas isian tiap keadaan. */
export const ISI_KEADAAN = {
    mundur: { label: "Penerimaan pelanggan mundur", satuan: "hari", maks: 30 }, jualTurun: { label: "Penjualan turun", satuan: "%", maks: 30 },
    termin: { label: "Principal memperpendek jatuh tempo", satuan: "hari", maks: 60 }, stokNaik: { label: "Pembelian stok naik", satuan: "%", maks: 100 },
    klaim: { label: "Klaim tertunda", satuan: "Rp", maks: 100_000_000_000 }, biayaNaik: { label: "Biaya rutin naik", satuan: "%", maks: 100 },
    gagal: { label: "Pelanggan terbesar gagal bayar", satuan: "toko", maks: 10 },
} as const satisfies Record<Exclude<keyof Keadaan, "tepat">, { label: string; satuan: string; maks: number }>;
export function uraiKeadaan(v: unknown): Keadaan {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, h = { ...NORMAL };
    for (const k of Object.keys(ISI_KEADAAN) as (keyof typeof ISI_KEADAAN)[]) { const n = Number(o[k]); h[k] = Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 0), ISI_KEADAAN[k].maks) : 0; }
    return h;
}

export type HariKas = { hari: string; masuk: number; keluar: number; saldo: number };
export type Proyeksi = { hari: HariKas[]; masuk: number; keluar: number; terendah: HariKas; /** Hari pertama saldo di bawah minimum. null = cukup, atau saldonya belum dikonfirmasi. */ kurang: { mulai: string; nilai: number; pada: string } | null };
export function proyeksi(b: Bahan, panjang: number, k: Keadaan = NORMAL): Proyeksi {
    const masuk = new Array<number>(panjang).fill(0), keluar = new Array<number>(panjang).fill(0), ke = (h: string) => Math.max(selisihHari(b.mulai, h), 0);
    const tambah = (a: number[], i: number, n: number) => { if (i >= 0 && i < panjang) a[i] += n; };
    const batal = b.besar.slice(0, k.gagal);
    for (const r of b.masuk) {
        const i = ke(r.hari), hilang = batal.reduce((t, x) => t + (x.perHari[r.hari] ?? 0), 0);
        tambah(masuk, i + k.mundur, Math.max((k.tepat ? r.tepat : r.lama) - hilang, 0));
        // Penjualan yang turun baru terasa pada tagihan yang belum terbit.
        tambah(masuk, i + k.mundur, r.baru * (1 - k.jualTurun / 100));
    }
    for (const p of b.pasti) tambah(masuk, ke(p.hari), p.nilai);
    for (const x of b.keluar) tambah(keluar, x.jenis === "utang" ? Math.max(ke(x.hari) - k.termin, 0) : ke(x.hari), x.jenis === "rencana" ? x.nilai * (1 + k.biayaNaik / 100) : x.nilai);
    b.beli.forEach((n, i) => tambah(keluar, Math.max(i - k.termin, 0), n * (1 + k.stokNaik / 100)));
    // Klaim biasanya memotong pembayaran ke principal; bila tertunda, bagian itu dibayar penuh, merata 30 hari.
    if (k.klaim) for (let i = 0; i < 30; i++) tambah(keluar, i, k.klaim / 30);
    let s = b.saldo ?? 0;
    const hari = masuk.map((m, i): HariKas => { s += m - keluar[i]; return { hari: tambahHari(b.mulai, i), masuk: m, keluar: keluar[i], saldo: s }; });
    const terendah = hari.reduce((a, x) => (x.saldo < a.saldo ? x : a)), awal = b.saldo === null ? undefined : hari.find((x) => x.saldo < b.minimum);
    return { hari, masuk: masuk.reduce((a, x) => a + x, 0), keluar: keluar.reduce((a, x) => a + x, 0), terendah, kurang: awal ? { mulai: awal.hari, nilai: b.minimum - terendah.saldo, pada: terendah.hari } : null };
}
/** Q314: tambahan kas dibanding keadaan utama. Dihitung dari titik terendah, jadi tetap berarti walau saldo belum dikonfirmasi. */
export function simulasi(b: Bahan, panjang: number, k: Keadaan) {
    const awal = proyeksi(b, panjang), hasil = proyeksi(b, panjang, k);
    return { awal, hasil, tambahan: Math.max(awal.terendah.saldo - hasil.terendah.saldo, 0) };
}

const jumlah = (x: readonly { nilai: number }[]) => x.reduce((t, y) => t + y.nilai, 0);
export type Sebab = { jenis: "bayar" | "telat" | "lewat"; teks: string; nilai: number };
export type Telat = { nama: string; nilai: number; /** Hari lewat jatuh tempo yang biasa. */ hari: number };
/** Q310: pembayaran yang jatuh bersamaan sebelum kas kurang, dan pelanggan besar yang biasanya terlambat. */
export function penyebab(b: Bahan, sampai: string, telat: readonly Telat[]): Sebab[] {
    const per = new Map<string, { n: number; nilai: number }>();
    for (const x of b.keluar) if (x.hari <= sampai) { const y = per.get(x.siapa) ?? { n: 0, nilai: 0 }; per.set(x.siapa, { n: y.n + 1, nilai: y.nilai + x.nilai }); }
    const bayar = [...per].sort((a, c) => c[1].nilai - a[1].nilai).slice(0, 3).map(([siapa, x]): Sebab => ({ jenis: "bayar", teks: `${siapa}: ${x.n} pembayaran jatuh sebelum tanggal itu`, nilai: x.nilai }));
    return [...bayar, ...telat.filter((t) => t.hari > 0).slice(0, 2).map((t): Sebab => ({ jenis: "telat", teks: `${t.nama} biasanya membayar ${t.hari} hari lewat jatuh tempo`, nilai: t.nilai }))];
}
/** Q314: pilihan langkah menurut besarnya. Hanya usulan; keputusan dan pembayaran tetap di pejabatnya. */
export function langkah(kurang: number, b: Bahan, telat: readonly Telat[], bisaTunda: number): { teks: string; nilai: number }[] {
    if (kurang <= 0) return [];
    const beli = b.beli.slice(0, 30).reduce((a, x) => a + x, 0), lewat = jumlah(telat.slice(0, 5));
    return [
        ...(lewat > 0 ? [{ teks: `Tagih ${Math.min(telat.length, 5)} toko dengan tagihan lewat terbesar`, nilai: lewat }] : []),
        ...(bisaTunda > 0 ? [{ teks: `Mundurkan pembayaran yang belum mendesak, paling lama ${BATAS.tunda} hari`, nilai: bisaTunda }] : []),
        ...(beli > 0 ? [{ teks: "Tahan pembelian barang yang stoknya masih cukup", nilai: beli }] : []),
    ];
}

// ---------------------------------------------------------------- pembayaran pemasok (Q312)
export type Utang = { id: string; nomor: string; pemasok: string; divisi: string; jatuhTempo: string; nilai: number; /** Tanggal transfer pada pengajuan yang sudah masuk. */ diajukan: string | null; /** Barang divisinya yang stoknya kosong. */ kosong: number; /** Bagian fakturnya yang sudah dibayar lewat CBD; `nilai` tinggal sisanya. */ muka?: number; /** Tercatat sudah ditransfer pada tanggal ini, tetapi fakturnya masih terbuka di Accurate. */ ditransfer?: string };
export type UrutanBayar = Utang & { tingkat: 1 | 2 | 3 | 4; alasan: string[] };
export function urutBayar(utang: readonly Utang[], hariIni: string): UrutanBayar[] {
    return utang.map((u): UrutanBayar => {
        const lewat = selisihHari(u.jatuhTempo, hariIni), alasan = [
            ...(u.diajukan ? [`Sudah diajukan untuk ditransfer ${u.diajukan <= hariIni ? "dan tanggalnya sudah tiba" : `dalam ${selisihHari(hariIni, u.diajukan)} hari`}`] : []),
            lewat > 0 ? `Lewat jatuh tempo ${lewat} hari` : lewat === 0 ? "Jatuh tempo hari ini" : `Jatuh tempo ${-lewat} hari lagi`,
            ...(u.ditransfer ? [`Tercatat sudah ditransfer ${tanggalWita(u.ditransfer)}, periksa sebelum dibayar lagi`] : []),
            ...(u.muka ? [`Sisa sesudah bayar di muka ${rupiah(u.muka)}`] : []),
            ...(u.kosong > 0 ? [`${u.kosong} barang ${u.divisi} sedang kosong, kiriman berikutnya bisa tertahan`] : [])];
        return { ...u, alasan, tingkat: u.diajukan ? 1 : lewat > 0 && u.kosong > 0 ? 2 : lewat >= 0 ? 3 : 4 };
    }).sort((a, b) => a.tingkat - b.tingkat || (a.diajukan ?? a.jatuhTempo).localeCompare(b.diajukan ?? b.jatuhTempo) || b.nilai - a.nilai || a.id.localeCompare(b.id));
}
export type JadwalBayar = { id: string; semula: string; usul: string; /** Kas belum cukup sampai batas penundaan. */ takCukup: boolean };
/**
 * Usulan tanggal bayar yang menjaga saldo minimum: menurut urutan, dibayar pada tanggalnya; bila kas belum cukup, digeser ke hari terdekat yang cukup, paling lama BATAS.tunda hari.
 * Yang sudah diajukan tidak digeser. `sisaHari` = saldo tiap hari tanpa satu pun pembayaran di daftar ini.
 */
export function jadwalBayar(urutan: readonly UrutanBayar[], sisaHari: readonly number[], mulai: string, minimum: number): JadwalBayar[] {
    const sisa = [...sisaHari], muat = (i: number, n: number) => sisa.slice(i).every((s) => s - n >= minimum), pakai = (i: number, n: number) => { for (let j = i; j < sisa.length; j++) sisa[j] -= n; };
    return urutan.map((u) => {
        const semula = u.diajukan ?? u.jatuhTempo, i = Math.max(selisihHari(mulai, semula), 0), akhir = Math.min(i + BATAS.tunda, sisa.length - 1);
        let k = i;
        if (!u.diajukan) while (k < akhir && !muat(k, u.nilai)) k++;
        const takCukup = i < sisa.length && !muat(k, u.nilai);
        pakai(takCukup ? i : k, u.nilai);
        return { id: u.id, semula, usul: tambahHari(mulai, takCukup ? i : k), takCukup };
    });
}

// ---------------------------------------------------------------- pengeluaran rutin
export const ULANG = { sekali: "Sekali", mingguan: "Tiap minggu", bulanan: "Tiap bulan" } as const;
export const JENIS_RENCANA = { gaji: "Gaji dan tunjangan", operasional: "Biaya operasional", distribusi: "Biaya distribusi", sewa: "Sewa", pajak: "Pajak", cicilan: "Cicilan dan bunga", lain: "Lain-lain" } as const;
export type Rencana = { mulai: string; ulang: keyof typeof ULANG; sampai: string | null };
/** Tanggal 31 pada bulan pendek jatuh di hari terakhir bulan itu. */
export function hariRencana(r: Rencana, dari: string, sampai: string): string[] {
    const akhir = r.sampai && r.sampai < sampai ? r.sampai : sampai, hasil: string[] = [];
    if (r.ulang === "sekali") return r.mulai >= dari && r.mulai <= akhir ? [r.mulai] : [];
    if (r.ulang === "mingguan") { for (let h = tambahHari(r.mulai, Math.max(Math.ceil(selisihHari(r.mulai, dari) / 7), 0) * 7); h <= akhir; h = tambahHari(h, 7)) hasil.push(h); return hasil; }
    const [y, m, d] = r.mulai.split("-").map(Number);
    for (let i = 0; i < 1200; i++) {
        const b = new Date(Date.UTC(y, m - 1 + i, 1)), h = `${b.toISOString().slice(0, 8)}${String(Math.min(d, new Date(Date.UTC(y, m + i, 0)).getUTCDate())).padStart(2, "0")}`;
        if (h > akhir) break;
        if (h >= dari) hasil.push(h);
    }
    return hasil;
}

// ---------------------------------------------------------------- modal kerja (Q313)
export type Modal = { piutang: number; /** Penjualan 90 hari. */ penjualan: number; persediaan: number; /** Harga beli barang yang terjual 90 hari. */ pokok: number; utang: number; /** Pembelian 90 hari. */ pembelian: number };
const umur = (posisi: number, arus: number) => (arus > 0 ? Math.round((posisi / arus) * 90) : null);
/** Hari. Siklus = umur persediaan + lama penagihan - jangka bayar pemasok; null bila salah satunya tidak bisa dihitung. */
export function umurModal(m: Modal) {
    const stok = umur(m.persediaan, m.pokok), tagih = umur(m.piutang, m.penjualan), bayar = umur(m.utang, m.pembelian);
    return { stok, tagih, bayar, siklus: stok === null || tagih === null || bayar === null ? null : stok + tagih - bayar };
}
