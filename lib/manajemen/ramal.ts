/*
 * Tujuan: Perkiraan penjualan satu bulan (owner Q324-Q332), murni tanpa DB. Penjualan selalu menumpuk di akhir bulan, jadi hari yang tersisa memakai rata-rata bagian akhir tiga bulan sebelumnya, bukan rata-rata hari yang sudah lewat;
 *   makin banyak hari berjalan, makin besar pengaruh bulan ini sendiri. Rumus dan kisarannya dipilih dari uji 51 bulan (Agustus 2021 sampai Oktober 2025) yang hanya memakai data yang sudah ada pada saat itu: rata-rata selisih 9,8% sebelum bulan mulai,
 *   7,1% di hari kerja ke-6, dan 4,6% di hari ke-20, sedangkan rata-rata harian dikali hari kerja meleset 26,3% dan 11,1%.
 * Caller: ./hitung. Uji: ./aturan.test.ts. Dependensi: tidak ada. Main Functions: susunBulan, ramalBulan. Side Effects: tidak ada.
 */
export type BulanJual = { bulan: string; /** Penjualan tiap hari kerja, urut tanggal. Hari tanpa penjualan berarti tidak ikut. */ hari: number[]; total: number };
/** Hari yang nilainya nyaris nol dibanding hari lain (Minggu, libur) bukan hari berjualan, tetapi nilainya tetap ikut di total. */
export function susunBulan(harian: readonly { tanggal: string; nilai: number }[]): BulanJual[] {
    const per = new Map<string, { tanggal: string; nilai: number }[]>();
    for (const h of harian) { const b = h.tanggal.slice(0, 7); per.set(b, [...(per.get(b) ?? []), h]); }
    return [...per].sort(([a], [b]) => a.localeCompare(b)).map(([bulan, x]) => {
        const s = x.map((h) => h.nilai).sort((a, b) => a - b), tengah = s[s.length >> 1] ?? 0;
        return { bulan, hari: [...x].sort((a, b) => a.tanggal.localeCompare(b.tanggal)).filter((h) => h.nilai > 0.02 * tengah).map((h) => h.nilai), total: x.reduce((t, h) => t + h.nilai, 0) };
    });
}
const rata = (x: readonly number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
/** Selisih yang pada uji hanya dilampaui satu dari sepuluh bulan, menurut hari kerja yang sudah lewat. Divisi jauh lebih sulit diperkirakan daripada seluruh perusahaan. */
const KISARAN = { perusahaan: [[0, 0.2], [3, 0.18], [6, 0.15], [10, 0.14], [15, 0.13], [20, 0.085], [23, 0.06]], divisi: [[0, 0.45], [3, 0.43], [6, 0.38], [10, 0.34], [15, 0.28], [20, 0.21], [23, 0.18]] } as const;
/** Bulan depan, dibuat selagi bulan ini masih berjalan. */
const DEPAN = { perusahaan: 0.23, divisi: 0.5 } as const;
const kisaran = (x: (typeof KISARAN)[keyof typeof KISARAN], k: number) => { const i = x.findIndex(([h]) => h >= k); if (i <= 0) return x[i < 0 ? x.length - 1 : 0][1]; const [a, p] = x[i - 1], [b, q] = x[i]; return p + (q - p) * (k - a) / (b - a); };
export type Ramalan = { nilai: number; rendah: number; tinggi: number; /** Cara sederhana, disimpan sebagai pembanding: bulan lalu apa adanya sebelum bulannya mulai, lalu rata-rata harian dikali hari kerja. */ sederhana: number; berjalan: number; hari: number; sisa: number };
/**
 * `lalu` = tiga bulan sebelumnya, urut lama ke baru; `berjalan` = penjualan yang sudah terjadi dan `hari` hari kerja yang sudah lewat; `total` = hari kerja sebulan menurut kalender. null = riwayatnya belum tiga bulan, jadi tidak ditebak.
 */
export function ramalBulan(lalu: readonly BulanJual[], berjalan: number, hari: number, total: number, tingkat: keyof typeof KISARAN = "perusahaan", depan = false): Ramalan | null {
    const x = lalu.slice(-3);
    if (x.length < 3 || x.some((b) => !b.hari.length) || total <= 0) return null;
    const sisa = Math.max(0, total - hari), awal: number[] = [], akhir: number[] = [];
    let nilai: number;
    if (hari <= 0) nilai = berjalan + rata(x.map((b) => b.total / b.hari.length)) * total;
    else {
        for (const b of x) { const q = Math.max(1, Math.round(hari * b.hari.length / total)); awal.push(rata(b.hari.slice(0, q))); akhir.push(rata(b.hari.slice(q))); }
        const harapan = rata(awal) * hari, w = hari / (hari + 20);
        nilai = berjalan + rata(akhir) * sisa * (harapan > 0 ? 1 + w * (berjalan / harapan - 1) : 1);
    }
    const lebar = !sisa ? 0 : depan ? DEPAN[tingkat] : kisaran(KISARAN[tingkat], hari);
    return { nilai: Math.round(nilai), rendah: Math.round(Math.max(berjalan, nilai * (1 - lebar))), tinggi: Math.round(nilai * (1 + lebar)), sederhana: Math.round(hari > 0 ? berjalan / hari * total : x.at(-1)!.total), berjalan: Math.round(berjalan), hari, sisa };
}
