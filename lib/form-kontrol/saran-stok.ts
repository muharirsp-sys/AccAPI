/*
 * Tujuan: Aturan MURNI langkah Stok kunjungan (owner 22 Des 2026; Q1115–Q1125): satu barang satu baris (karton + satuan kecil), ketahanan stok,
 *   saran order sampai kunjungan berikutnya, nilai stok, tiga pilihan saran, kondisi toko, cek outlet NKA, dan saran alasan tidak order.
 * Caller: lib/form-kontrol/stok-db.ts (server), visit/[custCode]/{StokSaran,CekOutlet,Kunjungan}.tsx (klien). Uji: ./saran-stok.test.ts.
 * Dependensi: ./constants (terjadwalPada).
 * Main Functions: totalKecil, satuanPesan, kebutuhanHarian, ketahanan, saranIdeal, saranMinimum, pilihanSaran, nilaiStok, kunjunganBerikutnya,
 *   terbanyakSebulan, stokJanggal, saranAlasan, periksaAlasan, periksaCekOutlet.
 * Side Effects: tidak ada.
 *
 * Rumus (Q1120): saran = kebutuhan harian × (jarak kunjungan + hari kirim + hari pengaman) − stok − dalam perjalanan, minimal 0, dibulatkan ke atas
 * ke satuan pesan. Kebutuhan harian = pengambilan 90 hari ÷ hari teramati. Semua jumlah dalam SATUAN TERKECIL barang.
 */
import type { KreditToko } from "@/lib/kredit/aturan";
import { terjadwalPada } from "./constants";

export const HARI_KIRIM = 2;
export const HARI_PENGAMAN = 2;
/** Toko tanpa jadwal JKS (luar rute): jarak kunjungan yang dianggap. */
export const JARAK_BAWAAN = 14;
/** Jumlah barang utama yang stoknya wajib diisi (Q1116). */
export const BARANG_UTAMA = 10;
/** Pilihan promo tidak ditawarkan bila barang tambahannya baru habis sesudah sekian hari (Q1121: "masih masuk akal bagi toko"). */
export const MAKS_HARI_PROMO = 45;

export const STOK_LEWAT = [
    { kode: "toko_tutup", label: "Toko tutup" },
    { kode: "menolak", label: "Toko tidak mengizinkan" },
    { kode: "khusus_tagih", label: "Kunjungan khusus tagih" },
    /** Hanya outlet NKA (Q1154). */
    { kode: "cek_outlet", label: "Kunjungan cek outlet" },
] as const;
export const KODE_STOK_LEWAT: readonly string[] = STOK_LEWAT.map((x) => x.kode);

/** Q1048. `tindak` = ditinjau SPV dan Admin JKS; pelanggan tidak pernah dinonaktifkan otomatis. */
export const KONDISI_TOKO = [
    { kode: "tutup_sementara", label: "Tutup sementara", tindak: false },
    { kode: "libur_rutin", label: "Libur rutin", tindak: false },
    { kode: "pemilik_tidak_ada", label: "Pemilik tidak di tempat", tindak: false },
    { kode: "menolak_kunjungan", label: "Toko menolak kunjungan", tindak: true },
    { kode: "kendala_akses", label: "Kendala akses lokasi", tindak: false },
    { kode: "alamat_tidak_ditemukan", label: "Alamat tidak ditemukan", tindak: true },
    { kode: "pindah", label: "Toko pindah", tindak: true },
    { kode: "ganti_pemilik", label: "Ganti pemilik", tindak: true },
    { kode: "tutup_permanen", label: "Tutup permanen", tindak: true },
] as const;
export const KODE_KONDISI: readonly string[] = KONDISI_TOKO.map((x) => x.kode);
export const labelKondisi = (k: string | null | undefined) => KONDISI_TOKO.find((x) => x.kode === k)?.label ?? null;

/** Riwayat yang dibaca (hari): barang yang berhenti dibeli dan pilihan barang retur. Pembelian sebelum itu tidak diketahui layar kunjungan. */
export const HARI_RIWAYAT = 200;
export type Satuan = { nama: string; isi: number };
export type TandaBarang = "hampir_habis" | "promo" | "item_super" | "lama_tidak_beli";
export type BarangStok = {
    kode: string; nama: string;
    /** Satuan terkecil dulu; terakhir = karton. */
    satuan: Satuan[];
    pesan: Satuan;
    harian: number; terakhirBeli: string; utama: boolean; tanda: TandaBarang[];
    /** Harga daftar pelanggan per satuan terkecil; null = belum ada harga (bukan nol). */
    harga: number | null;
    stokGudang: number | null; perjalanan: number;
    /** Pembelian terbanyak dalam 30 hari berturut-turut; 0 = tidak tercatat membeli. */
    maksBulan: number;
    /** Stok tersimpan kunjungan ini; null = belum diperiksa. */
    stok: number | null;
};
export type ProgramStok = { nama: string; kode: string[]; ambang: number; manfaat: string };

const bulat = (n: number) => Math.round(n * 100) / 100;

/** Isian karton + satuan kecil -> jumlah satuan kecil. Dua-duanya kosong = null (belum diperiksa); tidak sah = NaN. */
export function totalKecil(besar: string, kecil: string, isi: number): number | null {
    const baca = (v: string) => (v.trim() === "" ? null : /^\d{1,6}$/.test(v.trim()) ? Number(v.trim()) : NaN);
    const b = baca(besar), k = baca(kecil);
    return b === null && k === null ? null : (b ?? 0) * isi + (k ?? 0);
}
/** Jumlah satuan kecil -> isian dua kolom. */
export const pecahKarton = (n: number | null, isi: number) => (n === null ? { besar: "", kecil: "" }
    : isi > 1 ? { besar: String(Math.floor(n / isi)), kecil: String(bulat(n % isi)) } : { besar: "", kecil: String(n) });
/** "2 KRT 6 PCS". */
export function teksJumlah(n: number, satuan: readonly Satuan[]): string {
    let sisa = n;
    const bagian: string[] = [];
    for (const s of [...satuan].sort((a, b) => b.isi - a.isi)) {
        const j = s.isi === 1 ? bulat(sisa) : Math.floor(sisa / s.isi + 1e-9);
        if (j) bagian.push(`${j.toLocaleString("id-ID")} ${s.nama}`);
        sisa -= j * s.isi;
    }
    return bagian.join(" ") || `0 ${satuan[0]?.nama ?? ""}`.trim();
}

/** Satuan pesan = satuan terbesar yang selalu membagi habis pembelian toko ini (biasa beli karton -> KRT; pernah beli eceran -> satuan kecil). */
export function satuanPesan(satuan: readonly Satuan[], pembelian: readonly number[]): Satuan {
    const beli = pembelian.filter((q) => q > 0);
    return [...satuan].sort((a, b) => b.isi - a.isi).find((s) => beli.length > 0 && beli.every((q) => Math.abs(q / s.isi - Math.round(q / s.isi)) < 1e-6))
        ?? satuan.find((s) => s.isi === 1) ?? satuan[0];
}

const hariKe = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
export const tambahHari = (iso: string, n: number) => new Date((hariKe(iso) + n) * 86_400_000).toISOString().slice(0, 10);
export const selisihHari = (dari: string, sampai: string) => hariKe(sampai) - hariKe(dari);

/** Pengambilan `jendela` hari ÷ hari teramati (toko yang baru belanja 40 hari dibagi 40; paling sedikit 30). */
export function kebutuhanHarian(qty: number, pertamaBeli: string, tanggal: string, jendela = 90): number {
    return qty <= 0 ? 0 : qty / Math.min(jendela, Math.max(30, selisihHari(pertamaBeli, tanggal)));
}
/** Perkiraan hari stok bertahan; null = kebutuhan belum diketahui. */
export const ketahanan = (stok: number, harian: number) => (harian > 0 ? Math.floor(stok / harian + 1e-9) : null);

/** Pembelian terbanyak dalam 30 hari berturut-turut. `beli` urut tanggal terlama dulu. */
export function terbanyakSebulan(beli: readonly { tanggal: string; qty: number }[]): number {
    let maks = 0, jumlah = 0, awal = 0;
    for (const b of beli) {
        jumlah += b.qty;
        while (selisihHari(beli[awal].tanggal, b.tanggal) >= 30) jumlah -= beli[awal++].qty;
        maks = Math.max(maks, jumlah);
    }
    return bulat(maks);
}
/**
 * Owner 26 Des 2026: stok yang lebih banyak daripada yang pernah dibeli toko ini bisa salah isi, atau barang dari pihak lain yang kelak diminta retur tanpa riwayat.
 * ponytail: dilonggarkan 20% karena barang bonus tidak tercatat di riwayat pembelian.
 */
export const stokJanggal = (b: Pick<BarangStok, "maksBulan">, stok: number) => stok > Math.ceil(b.maksBulan * 1.2);
export const teksJanggal = (b: Pick<BarangStok, "maksBulan" | "satuan">) => (b.maksBulan > 0 ? `Toko ini paling banyak membeli ${teksJumlah(b.maksBulan, b.satuan)} dalam sebulan.` : "Toko ini tidak tercatat membeli barang ini dalam 6 bulan terakhir.");

/** Hasil pemeriksaan SPV atas stok yang tidak masuk akal. */
export const CEK_STOK = [{ kode: "memang_ada", label: "Stoknya memang ada" }, { kode: "salah_isi", label: "Salah isi" }] as const;
export type HasilCekStok = (typeof CEK_STOK)[number]["kode"];

const keSatuan = (n: number, isi: number) => (n <= 1e-6 ? 0 : Math.ceil(n / isi - 1e-6) * isi);
type Dasar = Pick<BarangStok, "harian" | "perjalanan" | "pesan">;
export const saranIdeal = (b: Dasar, stok: number, jarak: number) =>
    keSatuan(b.harian * (jarak + HARI_KIRIM + HARI_PENGAMAN) - stok - b.perjalanan, b.pesan.isi);
/** Paling mendesak: cukup sampai kiriman kunjungan berikutnya tiba, tanpa cadangan. */
export const saranMinimum = (b: Dasar, stok: number, jarak: number) => keSatuan(b.harian * (jarak + HARI_KIRIM) - stok - b.perjalanan, b.pesan.isi);

export type Pilihan = { jumlah: Record<string, number>; nilai: number; tanpaHarga: number };
export type PilihanPromo = Pilihan & { program: string; manfaat: string; barang: string; tambahan: number; hari: number };

function rangkum(barang: readonly BarangStok[], jumlah: Record<string, number>): Pilihan {
    const pakai = barang.filter((b) => (jumlah[b.kode] ?? 0) > 0);
    return { jumlah, nilai: Math.round(pakai.reduce((n, b) => n + (b.harga ?? 0) * jumlah[b.kode], 0)), tanpaHarga: pakai.filter((b) => b.harga === null).length };
}

/**
 * Tiga pilihan (Q1121). Hanya barang yang stoknya sudah diisi dan sah (salah ketik = NaN, sama dengan belum diisi). Minimum = barang utama saja. Optimal promo = ideal + tambahan satu barang supaya satu
 * program mencapai ambang terdekat; null bila tidak ada program yang stok gudangnya cukup dan tambahannya habis dalam MAKS_HARI_PROMO.
 */
export function pilihanSaran(barang: readonly BarangStok[], stok: Readonly<Record<string, number | null>>, jarak: number, program: readonly ProgramStok[]):
    { minimum: Pilihan; ideal: Pilihan; promo: PilihanPromo | null } {
    const isi = barang.filter((b) => Number.isFinite(stok[b.kode]));
    const jumlah = (f: typeof saranIdeal, hanyaUtama: boolean) => Object.fromEntries(isi.filter((b) => !hanyaUtama || b.utama)
        .map((b) => [b.kode, f(b, stok[b.kode]!, jarak)]).filter(([, n]) => (n as number) > 0)) as Record<string, number>;
    const ideal = jumlah(saranIdeal, false);
    let promo: PilihanPromo | null = null;
    for (const p of [...program].sort((a, b) => a.ambang - b.ambang)) {
        const calon = isi.filter((b) => p.kode.includes(b.kode) && b.harian > 0);
        const kini = calon.reduce((n, b) => n + (ideal[b.kode] ?? 0), 0);
        if (calon.length === 0 || kini >= p.ambang) continue;
        const hariSesudah = (b: BarangStok, tambah: number) => Math.round((stok[b.kode]! + b.perjalanan + (ideal[b.kode] ?? 0) + tambah) / b.harian);
        for (const b of [...calon].sort((x, y) => hariSesudah(x, 0) - hariSesudah(y, 0))) {
            const tambahan = keSatuan(p.ambang - kini, b.pesan.isi), total = (ideal[b.kode] ?? 0) + tambahan, hari = hariSesudah(b, tambahan);
            if (hari > MAKS_HARI_PROMO || b.stokGudang === null || b.stokGudang < total) continue;
            const r = { ...rangkum(barang, { ...ideal, [b.kode]: total }), program: p.nama, manfaat: p.manfaat, barang: b.nama, tambahan, hari };
            if (!promo || r.tambahan < promo.tambahan) promo = r;
            break;
        }
    }
    return { minimum: rangkum(barang, jumlah(saranMinimum, true)), ideal: rangkum(barang, ideal), promo };
}

/** Nilai stok menurut harga daftar pelanggan (Q1118) + cakupannya. Barang tanpa harga tidak dihitung nol: disebut terpisah. */
export function nilaiStok(barang: readonly BarangStok[], stok: Readonly<Record<string, number | null>>) {
    const isi = barang.filter((b) => Number.isFinite(stok[b.kode]));
    return { nilai: Math.round(isi.reduce((n, b) => n + (b.harga ?? 0) * stok[b.kode]!, 0)), diperiksa: isi.length, total: barang.length,
        tanpaHarga: isi.filter((b) => b.harga === null && stok[b.kode]! > 0).length };
}

/** Kunjungan JKS berikutnya sesudah `tanggal` (maks. 8 minggu ke depan); toko tanpa jadwal = JARAK_BAWAAN, tanggal null. */
export function kunjunganBerikutnya(jks: { hariKunjungan: string | null; mingguPattern: string | null } | null, tanggal: string): { hari: number; tanggal: string | null } {
    if (jks) for (let n = 1; n <= 56; n++) { const t = tambahHari(tanggal, n); if (terjadwalPada(t)(jks)) return { hari: n, tanggal: t }; }
    return { hari: JARAK_BAWAAN, tanggal: null };
}

/** Bahan pemeriksaan alasan: jumlah barang utama yang diperiksa, cukup sampai kunjungan berikutnya, kosong, dan nota lewat jatuh tempo (null = tak terbaca). */
export type BahanAlasan = { diperiksa: number; cukup: number; kosong: number; /** null = kredit toko tidak diketahui. */ kredit: KreditToko | null };
export function bahanAlasan(barang: readonly BarangStok[], stok: Readonly<Record<string, number | null>>, jarak: number, kredit: KreditToko | null): BahanAlasan {
    const isi = barang.filter((b) => b.utama && typeof stok[b.kode] === "number");
    return { diperiksa: isi.length, cukup: isi.filter((b) => stok[b.kode]! > 0 && saranMinimum(b, stok[b.kode]!, jarak) === 0).length,
        kosong: isi.filter((b) => stok[b.kode] === 0).length, kredit };
}
/** Saran alasan tidak order (Q1124); Sales yang memilih. Nota lewat tempo didahulukan karena menahan order. */
export function saranAlasan(d: BahanAlasan): { kode: "R01" | "R07"; kalimat: string } | null {
    if (d.kredit?.tahan) return { kode: "R07", kalimat: d.kredit.teks };
    if (d.diperiksa >= 3 && d.cukup / d.diperiksa >= 0.7) return { kode: "R01", kalimat: `${d.cukup} dari ${d.diperiksa} barang utama cukup sampai kunjungan berikutnya.` };
    return null;
}
/** Alasan yang tidak sesuai data (Q1125): kalimat untuk diperiksa Sales, tidak menahan simpan dan bukan penilaian. */
export function periksaAlasan(kode: string, d: BahanAlasan): string | null {
    if (kode === "R01" && d.diperiksa >= 3 && d.kosong / d.diperiksa >= 0.3) return `${d.kosong} dari ${d.diperiksa} barang utama kosong. Pastikan stok memang masih cukup.`;
    if (kode === "R07" && d.kredit && !d.kredit.tahan) return `${d.kredit.teks} Order masih bisa diinput. Pilih alasan lain.`;
    return null;
}

export type BarisAlasan = { salesCode: string; salesName: string; custName: string; tanggal: string; kode: string; diisi: number; kosong: number };
export type BarisTawaran = { salesCode: string; salesName: string; ditawarkan: number; dipesan: number };
export type AlasanDicek = { salesCode: string; salesName: string; jenis: string; kalimat: string };
/** Pola 30 hari yang perlu dicek bersama Sales (Q1125). Tanda untuk ditanyakan, bukan pelanggaran dan tanpa sanksi. */
export function susunAlasan(baris: readonly BarisAlasan[], tawaran: readonly BarisTawaran[]): AlasanDicek[] {
    const per = new Map<string, BarisAlasan[]>(), hasil: AlasanDicek[] = [];
    for (const b of baris) { const a = per.get(b.salesCode); if (a) a.push(b); else per.set(b.salesCode, [b]); }
    for (const b of per.values()) {
        const { salesCode, salesName } = b[0], tambah = (jenis: string, kalimat: string) => hasil.push({ salesCode, salesName, jenis, kalimat });
        const cukup = b.filter((x) => x.kode === "R01" && x.diisi >= 3 && x.kosong / x.diisi >= 0.3);
        if (cukup.length) tambah("Stok cukup, tetapi barang kosong", `${cukup.length} kunjungan, misalnya ${cukup[0].custName} (${cukup[0].kosong} dari ${cukup[0].diisi} barang kosong).`);
        const tutup = new Map<string, number>(); for (const x of b) if (x.kode === "R15") tutup.set(x.tanggal, (tutup.get(x.tanggal) ?? 0) + 1);
        const [hari, n] = [...tutup].sort((a, z) => z[1] - a[1])[0] ?? ["", 0];
        if (n >= 3) tambah("Banyak toko tutup di satu hari", `${n} toko pada ${hari.split("-").reverse().join("/")}. Cocokkan dengan foto dan jam kunjungan.`);
        const lain = b.filter((x) => x.kode === "R14").length;
        if (lain >= 5 && lain / b.length >= 0.3) tambah("Alasan Lainnya terlalu sering", `${lain} dari ${b.length} kunjungan tanpa order. Bantu pilih alasan yang lebih tepat.`);
    }
    for (const t of tawaran) if (t.ditawarkan >= 10 && t.dipesan === 0) hasil.push({ salesCode: t.salesCode, salesName: t.salesName, jenis: "Item Super selalu ditolak", kalimat: `${t.ditawarkan} penawaran belum menghasilkan pesanan. Cek cara menawarkan, harga, dan stok toko.` });
    return hasil;
}

/** Cek outlet NKA (Q1154): order NKA lewat kantor pusat, jadi outlet dinilai dari pemeriksaannya. */
export const BUTIR_OUTLET = [
    { kode: "ketersediaan", label: "Ketersediaan barang", foto: false },
    { kode: "display", label: "Display", foto: true },
    { kode: "harga", label: "Harga di rak", foto: false },
    { kode: "promo", label: "Pelaksanaan promo", foto: true },
] as const;
export const HASIL_OUTLET = [
    { kode: "sesuai", label: "Sesuai" },
    { kode: "perlu_tindakan", label: "Perlu tindakan" },
    { kode: "tidak_dicek", label: "Tidak bisa dicek" },
] as const;
export type CekOutlet = { butir: string; hasil: string; catatan: string | null; fotoUrl: string | null };
/** Keempat butir wajib; selain Sesuai butuh catatan ≥ 5 huruf; butir berfoto butuh foto kecuali tidak bisa dicek. */
export function periksaCekOutlet(v: unknown): { baris: CekOutlet[] } | { error: string } {
    if (!Array.isArray(v)) return { error: "Hasil cek outlet tidak terbaca." };
    const baris: CekOutlet[] = [];
    for (const b of BUTIR_OUTLET) {
        const x = v.find((r) => r?.butir === b.kode) as Record<string, unknown> | undefined;
        const hasil = String(x?.hasil ?? ""), catatan = String(x?.catatan ?? "").trim().slice(0, 300) || null;
        const fotoUrl = typeof x?.fotoUrl === "string" && x.fotoUrl ? x.fotoUrl : null;
        if (!HASIL_OUTLET.some((h) => h.kode === hasil)) return { error: `Pilih hasil ${b.label.toLowerCase()}.` };
        if (hasil !== "sesuai" && (catatan ?? "").length < 5) return { error: `Tulis catatan ${b.label.toLowerCase()} (minimal 5 huruf).` };
        if (b.foto && hasil !== "tidak_dicek" && !fotoUrl) return { error: `Ambil foto ${b.label.toLowerCase()}.` };
        baris.push({ butir: b.kode, hasil, catatan, fotoUrl });
    }
    return { baris };
}

export const KONDISI_RETUR = [
    { kode: "rusak", label: "Rusak" },
    { kode: "kedaluwarsa", label: "Kedaluwarsa" },
    { kode: "hampir_kedaluwarsa", label: "Hampir kedaluwarsa" },
    { kode: "salah_kirim", label: "Salah kirim" },
    { kode: "tidak_laku", label: "Tidak laku" },
    { kode: "salah_order", label: "Salah order" },
    { kode: "kemasan", label: "Kemasan bermasalah" },
    { kode: "program_berubah", label: "Program berubah" },
    { kode: "ditarik_principal", label: "Ditarik principal" },
    { kode: "lainnya", label: "Lainnya (tulis keterangan)" },
] as const;
export const labelKondisiRetur = (k: string) => KONDISI_RETUR.find((x) => x.kode === k)?.label.replace(/ \(.*/, "") ?? k;
export type IsianRetur = { id: string; kodeBarang: string; satuan: string; jumlah: number; kondisi: string; keterangan: string | null; batch: string | null;
    kedaluwarsa: string | null; fotoUrl: string };
export function periksaRetur(v: unknown): { isi: IsianRetur } | { error: string } {
    const x = (v ?? {}) as Record<string, unknown>;
    const teks = (k: string, n: number) => String(x[k] ?? "").trim().slice(0, n);
    const id = teks("id", 60), kodeBarang = teks("kodeBarang", 80), satuan = teks("satuan", 30).toUpperCase(), kondisi = teks("kondisi", 30), fotoUrl = teks("fotoUrl", 300);
    const jumlah = Number(x.jumlah), keterangan = teks("keterangan", 300) || null, batch = teks("batch", 60) || null, kedaluwarsa = teks("kedaluwarsa", 10) || null;
    if (!/^[A-Za-z0-9-]{8,60}$/.test(id)) return { error: "Permintaan retur tidak terbaca. Muat ulang layar." };
    if (!kodeBarang || !satuan) return { error: "Pilih barang dan satuannya." };
    if (!Number.isInteger(jumlah) || jumlah <= 0 || jumlah > 1_000_000) return { error: "Jumlah retur harus angka bulat lebih dari 0." };
    if (!KONDISI_RETUR.some((k) => k.kode === kondisi)) return { error: "Pilih kondisi barang." };
    if (kondisi === "lainnya" && (keterangan ?? "").length < 5) return { error: "Tulis keterangan (minimal 5 huruf)." };
    if (kedaluwarsa && !/^\d{4}-\d{2}-\d{2}$/.test(kedaluwarsa)) return { error: "Tanggal kedaluwarsa tidak sah." };
    if (/kedaluwarsa/.test(kondisi) && !kedaluwarsa) return { error: "Isi tanggal kedaluwarsa di kemasan." };
    if (!fotoUrl) return { error: "Foto barang wajib." };
    return { isi: { id, kodeBarang, satuan, jumlah, kondisi, keterangan, batch, kedaluwarsa, fotoUrl } };
}
