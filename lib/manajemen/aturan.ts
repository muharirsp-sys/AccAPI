/*
 * Tujuan: Aturan laba, biaya, kondisi divisi, anggaran, keputusan, dan simulasi (owner Q269-Q276, Q295-Q303, Q315-Q323), murni tanpa DB.
 *   Untung kotor = penjualan sesudah diskon dikurangi harga pokok menurut jurnal Accurate, lalu dikurangi untung yang ikut kembali bersama retur. Biaya hanya yang dicatat di Accurate, jadi hasil akhirnya bukan laba bersih.
 * Caller: ./cermin, ./hitung, ./lihat, ./db, app/(dashboard)/manajemen, lib/super-ai/keahlian. Uji: ./aturan.test.ts. Dependensi: tidak ada.
 * Main Functions: uangTeks, kelompokAkun, untung, marginLaba, sebabPerubahan, bagiBiaya, masalahDivisi, kondisiDivisi, hitungPos, kelebihan, rancangBulanan, simulasiHarga, simulasiEkspansi, tercapai. Side Effects: tidak ada.
 */
export const IZIN_MANAJEMEN = { lihat: "manajemen.lihat", catat: "manajemen.catat", setuju: "manajemen.setuju", atur: "manajemen.atur" } as const;
export const IZIN_MANAJEMEN_SEMUA: readonly string[] = Object.values(IZIN_MANAJEMEN);
/** Barang retur baru terbaca lengkap sejak bulan ini, jadi laba dihitung mulai dari sini. */
export const SEJAK = "2026-09-01";
export const BATAS = { teks: 500, uang: 1e13, /** Perubahan yang lebih kecil dari ini tidak disebut masalah. */ kecil: 1_000_000, /** Untung kotor turun sekian dari sebelumnya = merah. */ turunBerat: 0.25, turunRingan: 0.1, /** Retur sekian dari penjualan dianggap tinggi. */ retur: 0.05 } as const;
/** Tanda minus ditulis di depan Rp, dan ketiganya tidak pernah terpisah baris. */
export const uangTeks = (n: number) => { const b = Math.round(n); return `${b < 0 ? "\u2212" : ""}Rp\u00a0${Math.abs(b).toLocaleString("id-ID")}`; };
/** Nominal dan persen di dalam kalimat ditutup; "28 hari", "17 barang", tahun, tanggal, dan nomor kecil ("Divisi 2") tetap terbaca. */
export const samarkan = (t: string) => t.replace(/(?:Rp[ \u00a0.]*)?\d[\d.,]*(?:[a-z]+|[ \u00a0]?(?:%|(?:ribu|rb|juta|jt|mil[iy]ar|triliun)[a-z]*|(?:persen|k|m|t)\b))?(?: (?:hari|barang|faktur|toko)\b)?/gi, (x) => (/^(?:(?:[0-9]{1,3}|(?:19|20)[0-9]{2})[.,]?|(?:[0-9]{1,3}|[0-9]{1,2}\.?[0-9]{3}) (?:hari|barang|faktur|toko))$/i.test(x) ? x : "•••"));
const bulat = (n: number) => Math.round(n * 100) / 100;
const jumlah = <T>(x: readonly T[], f: (y: T) => number) => x.reduce((t, y) => t + f(y), 0);
export const bagi = (a: number, b: number) => (b > 0 ? a / b : null);

// ---------------------------------------------------------------- akun Accurate
export const KELOMPOK = { gudang: "Gudang dan pengiriman", pemasaran: "Pemasaran", administrasi: "Kantor dan administrasi", stok: "Penyesuaian stok", penjualan: "Koreksi penjualan di luar faktur", bebanLain: "Beban lain", dukungan: "Potongan dari principal", pendapatanLain: "Pendapatan lain" } as const;
export type Kelompok = keyof typeof KELOMPOK;
export const POKOK = "5101", DUKUNGAN = "710005";
/** Akun yang belum ada di daftar dikenali dari angka depannya menurut penomoran perusahaan. */
const jenisDariNomor = (no: string) => (no.startsWith("71") ? "OTHER_INCOME" : ({ 4: "REVENUE", 5: "COGS", 6: "EXPENSE", 7: "OTHER_EXPENSE" } as Record<string, string>)[no[0]] ?? "");
/** Akun Accurate -> kelompok biaya di layar. "aset" = pembelian aset tetap: masuk anggaran investasi, tidak mengurangi untung bulan itu. null = bukan akun laba rugi. */
export function kelompokAkun(no: string, jenis: string | null): Kelompok | "aset" | null {
    switch (jenis || jenisDariNomor(no)) {
        case "REVENUE": return "penjualan";
        case "COGS": return no === POKOK ? "stok" : "gudang";
        case "EXPENSE": return no.startsWith("6000") ? "pemasaran" : "administrasi";
        case "OTHER_INCOME": return no === DUKUNGAN ? "dukungan" : "pendapatanLain";
        case "OTHER_EXPENSE": return "bebanLain";
        case "FIXED_ASSET": return "aset";
        default: return null;
    }
}

// ---------------------------------------------------------------- laba
/** Penjualan sesudah diskon sebelum PPN, harga pokok, dan returnya. Semuanya positif. */
export type Angka = { bruto: number; dpp: number; pokok: number; retur: number; returPokok: number; faktur: number };
export const KOSONG: Angka = { bruto: 0, dpp: 0, pokok: 0, retur: 0, returPokok: 0, faktur: 0 };
export const tambah = (x: readonly Angka[]): Angka => ({ bruto: bulat(jumlah(x, (a) => a.bruto)), dpp: bulat(jumlah(x, (a) => a.dpp)), pokok: bulat(jumlah(x, (a) => a.pokok)), retur: bulat(jumlah(x, (a) => a.retur)), returPokok: bulat(jumlah(x, (a) => a.returPokok)), faktur: jumlah(x, (a) => a.faktur) });
export const bersih = (a: Angka) => bulat(a.dpp - a.retur);
export const untung = (a: Angka) => bulat(a.dpp - a.pokok - (a.retur - a.returPokok));
/** Untung kotor dibanding penjualan bersih. null = tidak ada penjualan. */
export const marginLaba = (a: Angka) => bagi(untung(a), bersih(a));
export type Biaya = Partial<Record<Kelompok, number>>;
export const totalBiaya = (b: Biaya) => bulat(jumlah(Object.values(b), (n) => n ?? 0));

export type Sebab = { kunci: string; nama: string; nilai: number; /** Divisi atau akun yang paling menentukan. */ isi: { nama: string; nilai: number }[] };
type PerDivisi = ReadonlyMap<string, Angka>;
/**
 * Selisih untung dua masa dipecah menjadi sebab yang jumlahnya selalu tepat sama dengan selisihnya (Q269): banyaknya penjualan, susunan divisi, untung tiap rupiah penjualan, retur, lalu tiap kelompok biaya.
 * Divisi yang dulu belum berjualan dianggap punya untung rata-rata, supaya kehadirannya terhitung sebagai tambahan penjualan. null = masa pembandingnya kosong.
 */
export function sebabPerubahan(dulu: PerDivisi, kini: PerDivisi, biayaDulu: Biaya = {}, biayaKini: Biaya = {}): Sebab[] | null {
    const a = tambah([...dulu.values()]), b = tambah([...kini.values()]), u = (x: Angka) => x.dpp - x.pokok;
    if (!(a.dpp > 0)) return null;
    // Harga pokok di divisi yang nilai jualnya nol tidak ikut rata-rata, supaya jumlah semua sebab tetap tepat.
    const M = jumlah([...dulu.values()], (x) => (x.dpp > 0 ? u(x) : 0)) / a.dpp, divisi = [...new Set([...dulu.keys(), ...kini.keys()])].map((nama) => {
        const x = dulu.get(nama) ?? KOSONG, y = kini.get(nama) ?? KOSONG, m = x.dpp > 0 ? u(x) / x.dpp : M;
        return { nama, volume: (y.dpp - x.dpp) * M, susunan: (y.dpp - b.dpp * x.dpp / a.dpp) * (m - M), margin: u(y) - y.dpp * m - (u(x) - x.dpp * m), retur: -((y.retur - y.returPokok) - (x.retur - x.returPokok)) };
    });
    const dari = (k: "volume" | "susunan" | "margin" | "retur", nama: string): Sebab => ({ kunci: k, nama, nilai: bulat(jumlah(divisi, (d) => d[k])), isi: divisi.map((d) => ({ nama: d.nama, nilai: bulat(d[k]) })).filter((d) => d.nilai !== 0).sort((x, y) => Math.abs(y.nilai) - Math.abs(x.nilai)) });
    const biaya = (Object.keys(KELOMPOK) as Kelompok[]).map((k): Sebab => ({ kunci: k, nama: KELOMPOK[k], nilai: bulat((biayaDulu[k] ?? 0) - (biayaKini[k] ?? 0)), isi: [] })).filter((s) => s.nilai !== 0);
    return [dari("volume", "Banyaknya penjualan"), dari("susunan", "Perpindahan penjualan antar divisi"), dari("margin", "Untung tiap rupiah penjualan"), dari("retur", "Retur"), ...biaya];
}

/** Yang mengubah untung kotor; sebab yang lain (biaya) hanya mengubah untung sesudah biaya. */
export const sebabKotor = (x: readonly Sebab[]) => x.filter((s) => ["volume", "susunan", "margin", "retur"].includes(s.kunci));
/** Paling banyak enam batang: sisanya digabung, supaya jumlah yang tampak tetap sama dengan perubahannya. */
export function sebabRingkas(x: readonly Sebab[]): Sebab[] {
    const urut = x.filter((s) => Math.abs(s.nilai) >= 1).sort((a, b) => Math.abs(b.nilai) - Math.abs(a.nilai));
    return urut.length <= 6 ? urut : [...urut.slice(0, 5), { kunci: "lainnya", nama: "Lainnya", nilai: bulat(urut.slice(5).reduce((t, s) => t + s.nilai, 0)), isi: [] }];
}
/** Penyebab terbesar yang searah dengan perubahannya: untung kotor yang naik tidak dijelaskan dengan sesuatu yang menurunkannya. */
export const sebabUtama = (x: readonly Sebab[], beda: number) => sebabKotor(x).filter((s) => Math.abs(s.nilai) >= 1 && Math.sign(s.nilai) === Math.sign(beda)).sort((a, b) => Math.abs(b.nilai) - Math.abs(a.nilai))[0];

// ---------------------------------------------------------------- pembagian biaya bersama (Q297)
export const CARA_BAGI = { faktur: "Menurut jumlah faktur", penjualan: "Menurut nilai penjualan", tidak: "Tidak dibagi" } as const;
export type CaraBagi = keyof typeof CARA_BAGI;
export const BAGI_BAWAAN: Record<Kelompok, CaraBagi> = { gudang: "faktur", administrasi: "faktur", pemasaran: "penjualan", stok: "penjualan", penjualan: "penjualan", bebanLain: "penjualan", dukungan: "penjualan", pendapatanLain: "penjualan" };
/** Biaya yang dibukukan di divisi berjualan langsung menjadi biaya divisi itu; sisanya (kantor pusat) dibagi menurut caranya. `sisa` = yang tidak dibagi. */
export function bagiBiaya(biaya: readonly { divisi: string; kelompok: Kelompok; nilai: number }[], divisi: PerDivisi, cara: Record<Kelompok, CaraBagi>): { per: Map<string, Biaya>; sisa: Biaya } {
    const per = new Map<string, Biaya>([...divisi.keys()].map((d) => [d, {}])), sisa: Biaya = {}, isi = (b: Biaya, k: Kelompok, n: number) => { b[k] = (b[k] ?? 0) + n; };
    const bobot = (c: CaraBagi) => { const w = [...divisi].map(([d, a]) => [d, Math.max(0, c === "faktur" ? a.faktur : bersih(a))] as const), t = jumlah(w, ([, n]) => n); return t > 0 ? w.map(([d, n]) => [d, n / t] as const) : []; };
    const w = { faktur: bobot("faktur"), penjualan: bobot("penjualan"), tidak: [] };
    for (const b of biaya) {
        const langsung = per.get(b.divisi), rata = w[cara[b.kelompok]];
        if (langsung) isi(langsung, b.kelompok, b.nilai); else if (rata.length) for (const [d, p] of rata) isi(per.get(d)!, b.kelompok, b.nilai * p); else isi(sisa, b.kelompok, b.nilai);
    }
    return { per, sisa };
}

// ---------------------------------------------------------------- kondisi tiap divisi (Q270, Q276, Q339)
export const KONDISI = { baik: "Baik", lihat: "Perlu dilihat", tangani: "Perlu ditangani", kurang: "Data belum lengkap" } as const;
/** Urutan beratnya, dari yang paling ringan. */
export const BERAT = { baik: 0, kurang: 1, lihat: 2, tangani: 3 } as const;
export type Kondisi = keyof typeof KONDISI;
export type Masalah = { jenis: "turun" | "margin" | "rugi" | "retur"; teks: string; /** Kira-kira rupiah yang hilang dalam 28 hari. */ rupiah: number };
export type BahanDivisi = { kini: Angka; dulu: Angka; /** Untung minimal yang ditetapkan, pecahan dari penjualan bersih; null = belum ditetapkan. */ batas: number | null; /** Barang yang terjual di bawah harga pokok, 28 hari. */ rugi: { barang: number; nilai: number } };
const persen = (n: number) => `${(n * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
/** Masalah satu divisi, yang rupiahnya paling besar lebih dulu. Satu divisi = satu daftar, supaya pimpinan tidak menerima banyak peringatan untuk satu sebab yang sama. */
export function masalahDivisi(x: BahanDivisi): Masalah[] {
    const h: Masalah[] = [], uk = untung(x.kini), ud = untung(x.dulu), m = marginLaba(x.kini), r = bagi(x.kini.retur, x.kini.dpp), rd = bagi(x.dulu.retur, x.dulu.dpp);
    if (ud > 0 && uk < ud * (1 - BATAS.turunRingan)) h.push({ jenis: "turun", teks: `Untung kotor turun ${persen(1 - uk / ud)} dibanding 28 hari sebelumnya`, rupiah: bulat(ud - uk) });
    if (x.batas !== null && m !== null && m < x.batas) h.push({ jenis: "margin", teks: `Untung ${persen(m)} dari penjualan, di bawah batas ${persen(x.batas)}`, rupiah: bulat((x.batas - m) * bersih(x.kini)) });
    if (x.rugi.nilai > 0) h.push({ jenis: "rugi", teks: `${x.rugi.barang} barang terjual di bawah harga pokok`, rupiah: bulat(x.rugi.nilai) });
    if (r !== null && r > BATAS.retur && r > (rd ?? 0) * 1.5) h.push({ jenis: "retur", teks: `Retur ${persen(r)} dari penjualan, sebelumnya ${persen(rd ?? 0)}`, rupiah: bulat(x.kini.retur - x.kini.returPokok) });
    return h.filter((y) => y.rupiah >= BATAS.kecil).sort((a, b) => b.rupiah - a.rupiah);
}
export function kondisiDivisi(x: BahanDivisi, masalah: readonly Masalah[], lengkap: boolean): Kondisi {
    if (!lengkap) return "kurang";
    if (!(x.kini.dpp > 0)) return x.dulu.dpp > 0 ? "tangani" : "kurang";
    const ud = untung(x.dulu), uk = untung(x.kini);
    if (uk <= 0 || (ud > 0 && uk < ud * (1 - BATAS.turunBerat) && ud - uk >= BATAS.kecil) || masalah.some((m) => m.jenis === "margin")) return "tangani";
    return masalah.length ? "lihat" : "baik";
}

// ---------------------------------------------------------------- anggaran (Q315-Q323)
export type Pos = { id: string; akun: string; divisi: string; jenis: "biaya" | "investasi"; awal: readonly number[] };
export type Ajuan = { id: string; anggaranId: string; jenis: "pakai" | "revisi" | "pindah"; bulan: number; nilai: number; keId: string | null; keBulan: number | null; status: "diajukan" | "disetujui" | "ditolak" | "selesai" | "batal" };
export type IsiPos = { /** Dua belas bulan sesudah revisi dan pemindahan. */ kini: number[]; realisasi: number[]; /** Disetujui tetapi belum tercatat di Accurate. */ komitmen: number[]; /** Menunggu persetujuan. */ rencana: number[] };
/** `nyata` = realisasi dari jurnal, dua belas bulan. Pemakaian yang sudah "selesai" tidak menjadi komitmen lagi karena jurnalnya sudah ikut di realisasi, jadi tidak terhitung dua kali. */
export function hitungPos(p: Pick<Pos, "id" | "awal">, ajuan: readonly Ajuan[], nyata: readonly number[]): IsiPos {
    const h: IsiPos = { kini: [...p.awal], realisasi: Array.from({ length: 12 }, (_, i) => bulat(nyata[i] ?? 0)), komitmen: Array(12).fill(0), rencana: Array(12).fill(0) };
    for (const a of ajuan) {
        const milik = a.anggaranId === p.id, i = a.bulan - 1;
        if (milik && a.jenis === "pakai" && a.status === "disetujui") h.komitmen[i] = bulat(h.komitmen[i] + a.nilai);
        if (milik && a.jenis === "pakai" && a.status === "diajukan") h.rencana[i] = bulat(h.rencana[i] + a.nilai);
        if (a.status !== "disetujui") continue;
        if (milik && a.jenis === "revisi") h.kini[i] = bulat(h.kini[i] + a.nilai);
        if (milik && a.jenis === "pindah") h.kini[i] = bulat(h.kini[i] - a.nilai);
        if (a.jenis === "pindah" && a.keId === p.id) h.kini[a.keBulan! - 1] = bulat(h.kini[a.keBulan! - 1] + a.nilai);
    }
    return h;
}
/** Sisa anggaran dari Januari sampai `bulan`: yang belum terpakai di bulan sebelumnya masih boleh dipakai. */
export const sisaSampai = (p: IsiPos, bulan: number) => bulat(p.kini.slice(0, bulan).reduce((t, n, i) => t + n - p.realisasi[i] - p.komitmen[i], 0)),
    jumlahBulan = (x: readonly number[]) => bulat(jumlah(x, (n) => n));
/** Jurnal yang menutup kurang dari bagian ini dari nilai yang disetujui hanya boleh dipasangkan oleh yang berwenang menyetujui, dengan alasan: memasangkannya melepas seluruh nilai yang dipesan. */
export const CUKUP_JURNAL = 0.9;
/** Yang masih boleh dipakai pada bulan itu: sisa terkecil dari bulan itu sampai Desember, supaya sisa yang sudah dipakai bulan sesudahnya tidak dipakai lagi dengan tanggal mundur. */
export const bisaDipakai = (p: IsiPos, bulan: number) => Math.min(...Array.from({ length: 13 - bulan }, (_, i) => sisaSampai(p, bulan + i)));
export const kelebihan = (p: IsiPos, bulan: number, nilai: number) => bulat(Math.max(0, nilai - Math.max(0, bisaDipakai(p, bulan))));
/** Bulan pertama (0 = Januari) yang pemakaiannya terbaca. Anggaran bulan sebelumnya akan selalu tampak utuh, jadi tidak dihitung. */
export const bulanMulai = (tahun: number) => (tahun === Number(SEJAK.slice(0, 4)) ? Number(SEJAK.slice(5, 7)) - 1 : 0);
/** Rancangan nilai sebulan dari realisasi bulan-bulan yang sudah lengkap: rata-ratanya, tanpa bulan yang lebih dari dua kali nilai tengah bulan lain. Bulan itu disebut supaya diperiksa dulu, tidak langsung diteruskan. */
export function rancangBulanan(nyata: readonly { bulan: string; nilai: number }[]): { nilai: number; janggal: { bulan: string; nilai: number }[] } {
    const tengah = (x: number[]) => { const s = [...x].sort((a, b) => a - b), i = s.length >> 1; return s.length ? (s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2) : 0; };
    const janggal = nyata.length < 3 ? [] : nyata.filter((x) => { const lain = tengah(nyata.filter((y) => y !== x).map((y) => y.nilai)); return x.nilai >= BATAS.kecil && x.nilai > 2 * Math.max(lain, 0); }), wajar = nyata.filter((x) => !janggal.includes(x));
    return { nilai: Math.max(0, Math.round(wajar.length ? jumlah(wajar, (x) => x.nilai) / wajar.length : 0)), janggal };
}

// ---------------------------------------------------------------- keputusan (Q272, Q273)
export const UKURAN = { untung: { nama: "Untung kotor 28 hari", satuan: "rupiah", naik: true }, penjualan: { nama: "Penjualan bersih 28 hari", satuan: "rupiah", naik: true }, margin: { nama: "Untung dari penjualan", satuan: "persen", naik: true }, retur: { nama: "Retur dari penjualan", satuan: "persen", naik: false }, faktur: { nama: "Jumlah faktur 28 hari", satuan: "jumlah", naik: true } } as const;
export type Ukuran = keyof typeof UKURAN;
/** Persen dikirim sebagai pecahan. null = belum bisa dihitung. */
export function nilaiUkuran(u: Ukuran, a: Angka | undefined): number | null {
    if (!a) return null;
    switch (u) { case "untung": return untung(a); case "penjualan": return bersih(a); case "margin": return marginLaba(a); case "retur": return bagi(a.retur, a.dpp); case "faktur": return a.faktur; }
}
export const tercapai = (u: Ukuran, target: number | null, hasil: number | null) => (target === null || hasil === null ? null : UKURAN[u].naik ? hasil >= target : hasil <= target);
export const HASIL = { berjalan: "Berjalan", berhasil: "Berhasil", sebagian: "Berhasil sebagian", gagal: "Tidak berhasil", batal: "Dibatalkan" } as const;
export type Hasil = keyof typeof HASIL;

// ---------------------------------------------------------------- simulasi (Q274, Q303). Tidak mengubah harga di Accurate.
export type Umpan = { /** Pecahan: 0,02 = harga naik 2%. */ harga: number; /** Tambahan potongan, pecahan dari penjualan sebelum potongan. */ potongan: number; /** Perubahan banyaknya barang terjual. */ jumlah: number; /** Perubahan harga beli. */ beli: number; biaya: number };
export type HasilSimulasi = { penjualan: number; pokok: number; untung: number; margin: number | null; biaya: number; akhir: number };
/** `biaya` = biaya yang sudah berjalan pada masa yang sama. Retur dianggap ikut sebanding dengan banyaknya barang. */
export function simulasiHarga(a: Angka, biaya: number, u: Umpan): { dulu: HasilSimulasi; nanti: HasilSimulasi; /** Banyaknya barang harus berubah sekian supaya untungnya sama seperti sekarang; null = dengan harga itu tiap barang sudah rugi. */ impas: number | null } {
    const susun = (penjualan: number, pokok: number, b: number): HasilSimulasi => ({ penjualan: bulat(penjualan), pokok: bulat(pokok), untung: bulat(penjualan - pokok), margin: bagi(penjualan - pokok, penjualan), biaya: bulat(b), akhir: bulat(penjualan - pokok - b) });
    const kotor = a.bruto > 0 ? a.bruto : a.dpp, p0 = bersih(a), c0 = a.pokok - a.returPokok, satu = (a.dpp * (1 + u.harga) - kotor * (1 + u.harga) * u.potongan) * (a.dpp > 0 ? p0 / a.dpp : 0), pokokSatu = c0 * (1 + u.beli), k = 1 + u.jumlah;
    const nanti = susun(satu * k, pokokSatu * k, biaya + u.biaya), dulu = susun(p0, c0, biaya);
    return { dulu, nanti, impas: satu - pokokSatu > 0 ? (dulu.akhir + biaya + u.biaya) / (satu - pokokSatu) - 1 : null };
}
export type UmpanEkspansi = { penjualan: number; margin: number; biaya: number; investasi: number; hariPiutang: number; hariStok: number; hariUtang: number; /** Bulan sampai penjualannya penuh. */ naik: number };
/** Rencana baru (cabang, principal, gudang, kendaraan, Sales): modal yang terpakai, untung sebulan sesudah penuh, penjualan supaya impas, dan bulan balik modal. */
export function simulasiEkspansi(u: UmpanEkspansi): { untung: number; modal: number; impas: number | null; balik: number | null; terendah: number; bulan: { bulan: number; penjualan: number; untung: number; kas: number }[] } {
    const modalPada = (jual: number) => (jual / 30) * u.hariPiutang + (jual * (1 - u.margin) / 30) * (u.hariStok - u.hariUtang), bulan: { bulan: number; penjualan: number; untung: number; kas: number }[] = [];
    let kas = -u.investasi, modal = 0, balik: number | null = null, terendah = kas;
    for (let i = 1; i <= 60; i++) {
        const penjualan = u.penjualan * Math.min(1, i / Math.max(1, u.naik)), untungIni = penjualan * u.margin - u.biaya, m = modalPada(penjualan);
        kas += untungIni - (m - modal); modal = m; terendah = Math.min(terendah, kas);
        if (balik === null && kas >= 0) balik = i; else if (kas < 0) balik = null;
        bulan.push({ bulan: i, penjualan: bulat(penjualan), untung: bulat(untungIni), kas: bulat(kas) });
    }
    return { untung: bulat(u.penjualan * u.margin - u.biaya), modal: bulat(u.investasi + modalPada(u.penjualan)), impas: u.margin > 0 ? bulat(u.biaya / u.margin) : null, balik, terendah: bulat(terendah), bulan: bulan.slice(0, 24) };
}
