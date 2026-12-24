/*
 * Tujuan: Hitungan KPI Sales dan diagnosis pencapaian (owner 22 Des 2026; Q1163–Q1168): laju, status warna, corong kunjungan, perubahan penugasan, dan delapan
 *   kombinasi matriks. Arti Value, AO, dan EC diambil dari kamus resmi (lib/kpi/kamus). Hasilnya hipotesis yang diperiksa SPV, bukan penilaian, dan tidak dipakai hitungan insentif.
 * Caller: lib/kpi-sales-db.ts, app/(dashboard)/form-kontrol/tabs/TabKinerja.tsx. Dependensi: lib/kpi/kamus. Main Functions: laju, statusLaju, teksSampai, diagnosis, periksaBukti,
 *   jumlahKunjungan, rasioKunjungan, perubahanPenugasan.
 * Side Effects: tidak ada (murni).
 */
import { cariDefinisi } from "./kpi/kamus";

export type Kpi = "value" | "ao" | "ec";
export const DEFINISI_KPI: Record<Kpi, string> = { value: cariDefinisi("value")!.arti, ao: cariDefinisi("ao_sales")!.arti, ec: cariDefinisi("ec")!.arti };
/** Umur angka Kinerja Sales. Penjualan termasuk hari ini; laju tidak, karena hari ini belum selesai. */
export const teksSampai = (k: { sampai: string; jam: string | null; tuntas: string | null; hari: { lewat: number; total: number } }, tgl: (t: string) => string) => {
    const kerja = `hari kerja ${k.hari.lewat} dari ${k.hari.total}`;
    if (!k.jam) return `Faktur sampai ${tgl(k.sampai)}, ${kerja}`;
    return `Faktur sampai ${tgl(k.sampai)} pukul ${k.jam}. ${k.tuntas ? `Laju dihitung sampai ${tgl(k.tuntas)}, ${kerja}` : "Laju mulai dihitung besok"}`;
};
export type Status = "sesuai" | "perhatian" | "tertinggal" | "belum";
export const LABEL_STATUS: Record<Status, string> = { sesuai: "Sesuai laju", perhatian: "Perlu perhatian", tertinggal: "Tertinggal", belum: "Belum dapat dinilai" };

/** Pencapaian terhadap laju yang seharusnya (persen); null = target atau hari kerja belum ada. */
export function laju(nyata: number, target: number | null, lewat: number, total: number): number | null {
    return target && target > 0 && lewat > 0 && total > 0 ? Math.round((nyata / (target * (lewat / total))) * 1000) / 10 : null;
}
export const statusLaju = (p: number | null): Status => (p === null ? "belum" : p >= 100 ? "sesuai" : p >= 80 ? "perhatian" : "tertinggal");

/** T = laju ≥ 100%, R = di bawahnya; urutan Value, AO, EC. */
const MATRIKS: Record<string, string> = {
    TTT: "Praktik kerja yang dapat dipelajari tim lain.",
    TTR: "Pembelian besar dengan frekuensi transaksi terbatas.",
    TRT: "Transaksi terkonsentrasi pada outlet tertentu.",
    TRR: "Bergantung pada sedikit transaksi bernilai besar.",
    RTT: "Nilai transaksi rata-rata rendah.",
    RTR: "Banyak outlet aktif dengan pembelian kecil atau jarang.",
    RRT: "Transaksi berulang pada cakupan outlet terbatas.",
    RRR: "Hambatan menyeluruh yang perlu ditelusuri.",
};
export function diagnosis(p: Record<Kpi, number | null>): { pola: string; hipotesis: string } | null {
    if (p.value === null || p.ao === null || p.ec === null) return null;
    const pola = ([p.value, p.ao, p.ec] as number[]).map((x) => (x >= 100 ? "T" : "R")).join("");
    return { pola, hipotesis: MATRIKS[pola] };
}

export type Bukti = {
    /** Bagian omzet 3 toko terbesar (0–1); null = belum ada omzet. */
    konsentrasi: number | null; tokoRepeat: number; tokoAktif: number; tokoTurun: number; tokoLewatTempo: number; tokoJks: number; tokoJksBelumBeli: number;
    kunjungan: Kunjungan; alasanTeratas: { label: string; jumlah: number } | null; retur: number | null; /** Nilai faktur Sales ini termasuk PPN: dasar yang sama dengan nilai retur. */ nilaiFaktur: number | null; value: number; rataTim: number | null; fakturTanpaRincian: number;
};
/**
 * Corong kunjungan satu Sales (Q1165). `terlaksana` hanya toko terjadwal; `luarJadwal` = toko luar rute atau kunjungan di hari libur; `cekOutlet` = kunjungan NKA yang
 * tujuannya bukan order. `digantikan` = hari yang ditugaskan ke pengganti, dipisah dari KPI pribadi (Q398). `tanpaKunjungan` = EC transaksi tanpa check-in 7 hari sebelumnya.
 */
export type Kunjungan = { terjadwal: number; terlaksana: number; luarJadwal: number; cekOutlet: number; menghasilkanOrder: number; ditemukan: number; difakturkan: number;
    tanpaKunjungan: number; digantikan: { terjadwal: number; terlaksana: number }; /** Sebagian rencana memakai JKS sekarang karena belum tercatat harian. */ perkiraan: boolean };
export type HariKunjungan = { kerja: boolean; ganti: boolean; terjadwal: number; perkiraan: boolean; datang: number; luar: number; cek: number; pesan: number; ditemukan: number; difakturkan: number };
export function jumlahKunjungan(hari: readonly HariKunjungan[], tanpaKunjungan = 0): Kunjungan {
    const k: Kunjungan = { terjadwal: 0, terlaksana: 0, luarJadwal: 0, cekOutlet: 0, menghasilkanOrder: 0, ditemukan: 0, difakturkan: 0, tanpaKunjungan, digantikan: { terjadwal: 0, terlaksana: 0 }, perkiraan: false };
    for (const h of hari) {
        const rencana = h.kerja ? h.terjadwal : 0, sesuai = h.kerja ? h.datang - h.luar : 0;
        if (h.kerja && h.perkiraan) k.perkiraan = true;
        if (h.ganti) { k.digantikan.terjadwal += rencana; k.digantikan.terlaksana += h.datang; continue; }
        k.terjadwal += rencana; k.terlaksana += sesuai; k.luarJadwal += h.datang - sesuai; k.cekOutlet += h.cek;
        k.menghasilkanOrder += h.pesan; k.ditemukan += h.ditemukan; k.difakturkan += h.difakturkan;
    }
    return k;
}
const persen = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
/** Kunjungan yang tujuannya jualan: pembagi konversi. */
export const kunjunganJualan = (k: Kunjungan) => k.terlaksana + k.luarJadwal - k.cekOutlet;
/** Tiga rasio terpisah (Q1165); penyebut nol = null, bukan 0%. */
export const rasioKunjungan = (k: Kunjungan) => ({ cakupan: persen(k.terlaksana, k.terjadwal), konversi: persen(k.menghasilkanOrder, kunjunganJualan(k)), orderKeFaktur: persen(k.difakturkan, k.menghasilkanOrder) });

export type Perubahan = { sejak: string; toko: [number, number]; target: [number, number] };
/** Penugasan yang berubah sejak catatan pertama bulan ini (Q390, Q398): keadaan awal, keadaan sekarang, dan tanggal perubahan terakhir. `hari` urut tanggal. */
export function perubahanPenugasan(hari: readonly { tanggal: string; toko: number; target: number }[]): Perubahan | null {
    const awal = hari[0], kini = hari.at(-1), sama = (a: { toko: number; target: number }, b: { toko: number; target: number }) => a.toko === b.toko && Math.abs(a.target - b.target) < 1;
    if (!awal || !kini || sama(awal, kini)) return null;
    let i = hari.length - 1;
    while (sama(hari[i - 1], kini)) i--;
    return { sejak: hari[i].tanggal, toko: [awal.toko, kini.toko], target: [awal.target, kini.target] };
}

export type Temuan = { kode: string; judul: string; isi: string; tindakan: string };
/** Pemeriksaan bukti sesudah matriks (Q1168). Hanya yang datanya ada dan perlu diperiksa. */
export function periksaBukti(b: Bukti): Temuan[] {
    const r = rasioKunjungan(b.kunjungan), x: Temuan[] = [];
    const ada = (syarat: boolean, kode: string, judul: string, isi: string, tindakan: string) => { if (syarat) x.push({ kode, judul, isi, tindakan }); };
    ada(b.fakturTanpaRincian > 0, "data", "Data belum lengkap", `${b.fakturTanpaRincian} faktur bulan ini belum punya rincian barang.`, "Tunggu sinkron berikutnya sebelum mengambil kesimpulan.");
    ada((b.konsentrasi ?? 0) >= 0.5 && b.tokoAktif >= 4, "konsentrasi", "Omzet terpusat", `3 toko terbesar memegang ${Math.round((b.konsentrasi ?? 0) * 100)}% omzet.`, "Tawarkan ke toko JKS yang belum membeli bulan ini.");
    ada(b.tokoJks > 0 && b.tokoJksBelumBeli / b.tokoJks >= 0.5, "jks", "Banyak toko JKS belum membeli", `${b.tokoJksBelumBeli} dari ${b.tokoJks} toko JKS belum difakturkan bulan ini.`, "Tinjau rute dan toko yang tidak pernah membeli.");
    ada(b.tokoRepeat > 0, "repeat", "Waktunya beli lagi", `${b.tokoRepeat} toko sudah melewati jarak beli biasanya.`, "Dahulukan toko ini di rute berikutnya.");
    ada(b.tokoTurun > 0, "turun", "Pembelian menurun", `${b.tokoTurun} toko turun 30% atau lebih dibanding 3 bulan sebelumnya.`, "Tanyakan stok, harga, dan pesaing saat kunjungan.");
    ada(b.tokoLewatTempo > 0, "kredit", "Tertahan nota", `${b.tokoLewatTempo} toko punya nota lewat jatuh tempo.`, "Selesaikan penagihan dulu; order bisa tertahan batas kredit.");
    ada(b.kunjungan.terjadwal > 0 && (r.cakupan ?? 100) < 80, "cakupan", "Kunjungan belum penuh", `${b.kunjungan.terlaksana} dari ${b.kunjungan.terjadwal} kunjungan terjadwal terlaksana.`, "Periksa kendala rute atau pengganti Sales.");
    ada(kunjunganJualan(b.kunjungan) >= 10 && (r.konversi ?? 100) < 30, "konversi", "Kunjungan jarang jadi order", `${r.konversi}% kunjungan menghasilkan order.`, "Dampingi beberapa kunjungan dan cek alasan tidak order.");
    ada(Boolean(b.alasanTeratas && b.alasanTeratas.jumlah >= 5), "alasan", "Alasan tidak order terbanyak", `${b.alasanTeratas?.label} (${b.alasanTeratas?.jumlah} kali).`, "Cocokkan alasan ini dengan stok, harga, dan nota toko.");
    ada(b.retur !== null && (b.nilaiFaktur ?? 0) > 0 && b.retur / b.nilaiFaktur! >= 0.05, "retur", "Retur tinggi", `Retur ${persen(b.retur ?? 0, b.nilaiFaktur ?? 0)}% dari nilai faktur.`, "Periksa barang dan kondisi yang paling sering diretur.");
    ada(b.rataTim !== null && b.rataTim > 0 && b.value < b.rataTim * 0.7, "tim", "Di bawah rata-rata tim", `Value ${Math.round((b.value / (b.rataTim || 1)) * 100)}% dari rata-rata Sales principal yang sama.`, "Bandingkan jumlah toko dan rata-rata nilai per faktur.");
    return x;
}
