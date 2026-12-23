/*
 * Tujuan: Definisi KPI Sales dan diagnosis pencapaian (owner 22 Des 2026; Q1163–Q1168). Satu tempat untuk arti Value, AO, EC, laju, status warna, dan delapan
 *   kombinasi matriks. Hasilnya hipotesis yang diperiksa SPV, bukan penilaian, dan tidak dipakai hitungan insentif.
 * Caller: lib/kpi-sales-db.ts, app/(dashboard)/form-kontrol/tabs/TabKinerja.tsx. Dependensi: tidak ada. Main Functions: laju, statusLaju, diagnosis, periksaBukti, rasioKunjungan.
 * Side Effects: tidak ada (murni).
 */
export const DEFINISI_KPI = {
    value: "Nilai faktur Accurate (DPP) bulan ini, sesudah diskon, belum dikurangi retur.",
    ao: "Jumlah toko berbeda yang difakturkan bulan ini pada principal itu.",
    ec: "Jumlah kunjungan toko yang menghasilkan faktur: satu toko pada satu tanggal dihitung satu.",
} as const;
export type Kpi = "value" | "ao" | "ec";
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
    kunjungan: Kunjungan; alasanTeratas: { label: string; jumlah: number } | null; retur: number | null; value: number; rataTim: number | null; fakturTanpaRincian: number;
};
export type Kunjungan = { terjadwal: number; terlaksana: number; menghasilkanOrder: number; difakturkan: number };
const persen = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
/** Tiga rasio terpisah (Q1165); penyebut nol = null, bukan 0%. */
export const rasioKunjungan = (k: Kunjungan) => ({ cakupan: persen(k.terlaksana, k.terjadwal), konversi: persen(k.menghasilkanOrder, k.terlaksana), orderKeFaktur: persen(k.difakturkan, k.menghasilkanOrder) });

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
    ada(b.kunjungan.terlaksana >= 10 && (r.konversi ?? 100) < 30, "konversi", "Kunjungan jarang jadi order", `${r.konversi}% kunjungan menghasilkan order.`, "Dampingi beberapa kunjungan dan cek alasan tidak order.");
    ada(Boolean(b.alasanTeratas && b.alasanTeratas.jumlah >= 5), "alasan", "Alasan tidak order terbanyak", `${b.alasanTeratas?.label} (${b.alasanTeratas?.jumlah} kali).`, "Cocokkan alasan ini dengan stok, harga, dan nota toko.");
    ada(b.retur !== null && b.value > 0 && b.retur / b.value >= 0.05, "retur", "Retur tinggi", `Retur ${Math.round(((b.retur ?? 0) / b.value) * 1000) / 10}% dari nilai faktur.`, "Periksa barang dan kondisi yang paling sering diretur.");
    ada(b.rataTim !== null && b.rataTim > 0 && b.value < b.rataTim * 0.7, "tim", "Di bawah rata-rata tim", `Value ${Math.round((b.value / (b.rataTim || 1)) * 100)}% dari rata-rata Sales principal yang sama.`, "Bandingkan jumlah toko dan rata-rata nilai per faktur.");
    return x;
}
