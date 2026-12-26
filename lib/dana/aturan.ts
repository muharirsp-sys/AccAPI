/*
 * Tujuan: Buku Dana Marketing (owner Q241-Q247), murni tanpa DB: saldo satu sumber dana, tahap pemakaian dari status OFF Program, kekurangan dana, banding laporan principal, dan pilihan pemakaian.
 *   Dana Marketing = dana principal yang sudah disimpan di distributor, yaitu item OFF Program berbeban DM (owner 5 Nov 2026, lib/off-program-control/constants OFF_BEBAN). Item CL ditagih ke principal, jadi tidak pernah memotong buku ini.
 * Caller: ./db, ./lihat, app/(dashboard)/dana-marketing (tipe dan label). Uji: ./aturan.test.ts. Dependensi: lib/form-kontrol/saran-stok (selisihHari).
 * Main Functions: nilaiOff, masihBisaDibayar, hitungBuku, urutKekurangan, masaDana, bandingkanLaporan, pilihanPakai. Side Effects: tidak ada.
 */
import { selisihHari } from "../form-kontrol/saran-stok";

export const IZIN_DANA = { lihat: "dana.lihat", catat: "dana.catat", setuju: "dana.setuju" } as const;
export const IZIN_DANA_SEMUA: readonly string[] = Object.values(IZIN_DANA);
export const BATAS = { /** Dana yang masa pakainya tinggal sekian hari diberi tahu. */ hampir: 30, teks: 500, laporan: 5000, /** Tanggal di laporan principal boleh berselisih sekian hari dari catatan kita. */ bedaHari: 45, /** Selisih rupiah yang dianggap sama. */ rupiah: 1 } as const;
export const JENIS_SUMBER = { anggaran: "Anggaran promo", perjanjian: "Perjanjian dagang", program: "Program khusus", kompensasi: "Kompensasi", lain: "Lainnya" } as const;
export type JenisSumber = keyof typeof JENIS_SUMBER;
export const JENIS_MUTASI = { saldo_awal: "Saldo awal", masuk: "Dana masuk", kembali: "Dikembalikan ke principal", koreksi: "Koreksi" } as const;
export type JenisMutasi = keyof typeof JENIS_MUTASI;
/** Koreksi boleh mengurangi, jadi hanya penyetuju yang mencatatnya. */
export const perluSetuju = (j: JenisMutasi) => j === "koreksi";

const bulat = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- pemakaian dari OFF Program
export type StatusOff = { status: string; smStatus: string; claimStatus: string; omStatus: string; financeStatus: string; finalStatus: string };
export type Pemakaian = { rencana: number; cadang: number; realisasi: number };
/**
 * Satu pengajuan -> rencana (menunggu persetujuan), dicadangkan (disetujui OM, belum dibayar), dan direalisasikan (sudah dibayar). Ketiganya dari satu baris yang sama, jadi begitu item dibayar cadangannya
 * lepas pada saat itu juga dan dana tidak terpotong dua kali (Q242). `dm` = jumlah item berbeban DM; `dibayar` = item DM yang sudah dibayar; `kembali` = uang yang dikembalikan toko dan sudah diperiksa.
 */
const dibatalkan = (s: StatusOff) => /^Cancelled/.test(s.status) || s.omStatus === "Cancelled";
/** Masih bisa dibayar, termasuk yang masih draf atau sedang dikembalikan untuk diperbaiki. */
export const masihBisaDibayar = (s: StatusOff & { dm: number; dibayar: number }) => s.dm > s.dibayar && !dibatalkan(s) && s.finalStatus !== "Completed";
export function nilaiOff(s: StatusOff, dm: number, dibayar: number, kembali = 0): Pemakaian {
    const realisasi = bulat(Math.max(0, dibayar - kembali));
    if (dibatalkan(s)) return { rencana: 0, cadang: 0, realisasi };
    if (s.omStatus === "Approved") return { rencana: 0, cadang: s.finalStatus === "Completed" ? 0 : bulat(Math.max(0, dm - dibayar)), realisasi };
    const diajukan = s.status !== "Draft" && !/^Returned/.test(s.status) && s.smStatus !== "Returned" && s.claimStatus !== "Returned";
    return { rencana: diajukan ? bulat(dm) : 0, cadang: 0, realisasi };
}

// ---------------------------------------------------------------- buku
export type Buku = { awal: number; masuk: number; koreksi: number; pindahMasuk: number; pindahKeluar: number; kembali: number; realisasi: number; cadang: number; rencana: number;
    /** Dana yang masih boleh dipakai. Negatif = kurang. */ tersedia: number; /** Bila semua rencana disetujui. */ proyeksi: number };
export type Catatan = { jenis: Exclude<keyof Buku, "tersedia" | "proyeksi">; nilai: number };
export function hitungBuku(catatan: readonly Catatan[]): Buku {
    const b: Buku = { awal: 0, masuk: 0, koreksi: 0, pindahMasuk: 0, pindahKeluar: 0, kembali: 0, realisasi: 0, cadang: 0, rencana: 0, tersedia: 0, proyeksi: 0 };
    for (const c of catatan) b[c.jenis] = bulat(b[c.jenis] + c.nilai);
    b.tersedia = bulat(b.awal + b.masuk + b.koreksi + b.pindahMasuk - b.pindahKeluar - b.kembali - b.realisasi - b.cadang);
    b.proyeksi = bulat(b.tersedia - b.rencana);
    return b;
}
export const jumlahBuku = (b: readonly Buku[]): Buku => hitungBuku(b.flatMap((x) => (["awal", "masuk", "koreksi", "pindahMasuk", "pindahKeluar", "kembali", "realisasi", "cadang", "rencana"] as const).map((jenis) => ({ jenis, nilai: x[jenis] }))));

/** Kekurangan dana tiap pengajuan (Q243): yang sudah disetujui OM didahulukan, lalu yang lebih dulu diajukan. Pengajuan yang dananya cukup tidak ikut disebut kurang karena pengajuan sesudahnya. */
export function urutKekurangan<T extends { id: string; cadang: number; rencana: number; pada: string }>(b: Pick<Buku, "tersedia" | "cadang">, pakai: readonly T[]): Map<string, number> {
    const hasil = new Map<string, number>();
    let sisa = b.tersedia + b.cadang;
    for (const p of [...pakai].filter((x) => x.cadang + x.rencana > 0).sort((a, z) => Number(z.cadang > 0) - Number(a.cadang > 0) || a.pada.localeCompare(z.pada) || a.id.localeCompare(z.id))) {
        const n = p.cadang + p.rencana, kurang = bulat(n - Math.max(0, Math.min(n, sisa)));
        if (kurang > 0) hasil.set(p.id, kurang);
        sisa -= n;
    }
    return hasil;
}

export type Masa = "belum" | "berlaku" | "hampir" | "lewat";
export const MASA: Record<Masa, { label: string; tone: "pos" | "warn" | "neg" | "neu" }> = { belum: { label: "Belum mulai", tone: "neu" }, berlaku: { label: "Berlaku", tone: "pos" }, hampir: { label: "Hampir berakhir", tone: "warn" }, lewat: { label: "Lewat masa pakai", tone: "neg" } };
export function masaDana(mulai: string, berakhir: string, hariIni: string): Masa {
    if (hariIni < mulai) return "belum";
    if (hariIni > berakhir) return "lewat";
    return selisihHari(hariIni, berakhir) <= BATAS.hampir ? "hampir" : "berlaku";
}

// ---------------------------------------------------------------- laporan principal (Q246)
/** `nilai` positif = dana masuk, negatif = dana terpakai atau dikembalikan. */
export type BarisDana = { tanggal: string; ket: string; nilai: number };
export type BarisKita = BarisDana & { id: string; nomor: string };
export type Banding = {
    cocok: number; bedaTanggal: { laporan: BarisDana; kita: BarisKita; hari: number }[]; bedaNilai: { laporan: BarisDana; kita: BarisKita; selisih: number }[];
    /** Baris yang sama persis tertulis lebih dari sekali di laporan, sedangkan catatan kita hanya sekali. */ ganda: BarisDana[]; tidakDiKita: BarisDana[]; tidakDiPrincipal: BarisKita[];
};
const huruf = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]+/g, "");
/** Nomor dokumen yang cukup khas untuk dicari di keterangan laporan. */
const khas = (nomor: string) => { const n = huruf(nomor); return n.length >= 5 && /\d{3}/.test(n) ? n : ""; };
export function bandingkanLaporan(laporan: readonly BarisDana[], kita: readonly BarisKita[]): Banding {
    const h: Banding = { cocok: 0, bedaTanggal: [], bedaNilai: [], ganda: [], tidakDiKita: [], tidakDiPrincipal: [] }, sisaL = new Set(laporan.map((_, i) => i)), sisaK = new Map(kita.map((k) => [k.id, k]));
    const sama = (a: number, b: number) => Math.abs(a - b) <= BATAS.rupiah, jarak = (l: BarisDana, k: BarisKita) => Math.abs(selisihHari(k.tanggal, l.tanggal));
    const pasang = (l: number, k: BarisKita) => {
        sisaL.delete(l); sisaK.delete(k.id);
        const x = laporan[l], hari = jarak(x, k);
        if (!sama(x.nilai, k.nilai)) h.bedaNilai.push({ laporan: x, kita: k, selisih: bulat(x.nilai - k.nilai) });
        else if (hari > 0) h.bedaTanggal.push({ laporan: x, kita: k, hari });
        else h.cocok++;
    };
    const lewat = (cari: (l: BarisDana, k: BarisKita) => boolean) => { for (const i of [...sisaL]) { const k = [...sisaK.values()].filter((x) => cari(laporan[i], x)).sort((a, z) => jarak(laporan[i], a) - jarak(laporan[i], z))[0]; if (k) pasang(i, k); } };
    const bernomor = (l: BarisDana, k: BarisKita) => { const n = khas(k.nomor); return n !== "" && huruf(l.ket).includes(n); };
    lewat((l, k) => bernomor(l, k) && sama(l.nilai, k.nilai));
    lewat((l, k) => sama(l.nilai, k.nilai) && l.tanggal === k.tanggal);
    lewat((l, k) => bernomor(l, k) && Math.sign(l.nilai) === Math.sign(k.nilai));
    lewat((l, k) => sama(l.nilai, k.nilai) && jarak(l, k) <= BATAS.bedaHari);
    const kunci = (b: BarisDana) => `${b.tanggal}|${b.nilai.toFixed(2)}|${huruf(b.ket)}`, terpasang = new Set(laporan.filter((_, i) => !sisaL.has(i)).map(kunci));
    for (const i of sisaL) { const k = kunci(laporan[i]); if (terpasang.has(k)) h.ganda.push(laporan[i]); else { h.tidakDiKita.push(laporan[i]); terpasang.add(k); } }
    h.tidakDiPrincipal = [...sisaK.values()];
    return h;
}

// ---------------------------------------------------------------- pilihan pemakaian (Q244, Q247)
export type BarangDorong = { itemNo: string; nama: string; /** Penjualan 28 hari terakhir, sebelum PPN. */ dpp28: number; /** Harga beli stok yang ada. */ stokNilai: number; /** Stok cukup untuk sekian hari; null = tidak terjual. */ cukupHari: number | null;
    /** Untung kotor sebagai bagian dari penjualan (0,08 = 8%); null = harga belinya belum diketahui. */ margin: number | null; /** Toko yang dulu membeli dan 28 hari terakhir tidak. */ tokoBerhenti: number };
export const CARA_PAKAI = {
    stok: { nama: "Habiskan stok yang menumpuk", untuk: "Barang yang stoknya lebih dari 90 hari penjualan." },
    untung: { nama: "Dorong barang yang untungnya paling besar", untuk: "Barang bermargin di atas rata-rata yang stoknya cukup selama program." },
    toko: { nama: "Ajak kembali toko yang berhenti membeli", untuk: "Barang yang paling banyak ditinggalkan toko." },
} as const;
export type CaraPakai = keyof typeof CARA_PAKAI;
export type Pilihan = { cara: CaraPakai; barang: BarangDorong[]; /** Penjualan barang itu selama program bila sama seperti 28 hari terakhir. */ biasa: number; /** Dana yang terpakai pada penjualan biasa. */ danaBiasa: number;
    /** Penjualan terbesar yang sanggup dibiayai dana ini. */ sanggup: number; /** sanggup dibanding biasa, dalam persen; null = tidak ada penjualan biasa. */ naik: number | null; /** Untung kotor tambahan bila penjualan mencapai `sanggup`; null = marginnya belum diketahui. */ untung: number | null; risiko: string[] };
export const MAKS_BARANG = 8;
/**
 * Tidak menebak berapa penjualan akan naik. Yang dihitung: berapa penjualan yang sanggup dibiayai dana ini pada potongan yang dipilih, dibanding penjualan biasa barang itu. `potongan` dan hasil `naik` dalam persen.
 */
export function pilihanPakai(dana: number, potongan: number, hari: number, barang: readonly BarangDorong[]): Pilihan[] {
    if (!(dana > 0) || !(potongan > 0) || !(hari > 0)) return [];
    const laku = barang.filter((b) => b.dpp28 > 0), bermargin = laku.filter((b) => b.margin !== null), rata = bermargin.reduce((t, b) => t + b.margin! * b.dpp28, 0) / (bermargin.reduce((t, b) => t + b.dpp28, 0) || 1);
    const pilih: Record<CaraPakai, BarangDorong[]> = {
        stok: barang.filter((b) => b.stokNilai > 0 && (b.cukupHari === null || b.cukupHari > 90)).sort((a, z) => z.stokNilai - a.stokNilai),
        untung: bermargin.filter((b) => b.margin! > rata && (b.cukupHari ?? 0) >= hari).sort((a, z) => z.margin! * z.dpp28 - a.margin! * a.dpp28),
        toko: laku.filter((b) => b.tokoBerhenti > 0).sort((a, z) => z.tokoBerhenti - a.tokoBerhenti || z.dpp28 - a.dpp28),
    };
    return (Object.keys(CARA_PAKAI) as CaraPakai[]).flatMap((cara): Pilihan[] => {
        const isi = pilih[cara].slice(0, MAKS_BARANG);
        if (!isi.length) return [];
        const biasa = Math.round(isi.reduce((t, b) => t + b.dpp28, 0) / 28 * hari), sanggup = Math.round(dana / (potongan / 100)), danaBiasa = Math.round(biasa * potongan / 100), naik = biasa > 0 ? Math.round((sanggup / biasa - 1) * 1000) / 10 : null;
        const m = isi.filter((b) => b.margin !== null && b.dpp28 > 0), berat = m.reduce((t, b) => t + b.dpp28, 0), margin = berat > 0 ? m.reduce((t, b) => t + b.margin! * b.dpp28, 0) / berat : null, risiko: string[] = [];
        if (danaBiasa > dana) risiko.push("Dananya habis sebelum program selesai walaupun penjualan tidak naik. Kecilkan potongan, persingkat, atau kurangi barangnya.");
        else if (naik !== null && naik > 100) risiko.push("Dananya baru habis bila penjualan lebih dari dua kali lipat, jadi kemungkinan besar tidak terserap. Tambah barang atau besarkan potongan.");
        const kurang = isi.filter((b) => b.cukupHari !== null && b.cukupHari < hari);
        if (kurang.length) risiko.push(`Stok ${kurang.length} dari ${isi.length} barang tidak cukup sampai program selesai.`);
        const diam = isi.filter((b) => b.cukupHari === null);
        if (diam.length) risiko.push(`${diam.length} dari ${isi.length} barang tidak terjual 28 hari terakhir, jadi potongan harga saja mungkin tidak cukup.`);
        if (m.length < isi.length) risiko.push(`Harga beli ${isi.length - m.length} barang belum diketahui.`);
        return [{ cara, barang: isi, biasa, danaBiasa, sanggup, naik, untung: margin === null ? null : Math.round(Math.max(0, sanggup - biasa) * margin), risiko }];
    });
}
