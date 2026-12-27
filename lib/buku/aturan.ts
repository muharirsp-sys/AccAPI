/*
 * Tujuan: Aturan Tutup Buku (owner Q552-Q586): jenis jurnal, syarat menutup buku, masa bulan/triwulan/tahun, akun perantara, tanda jurnal yang perlu dilihat, dan rancangan jurnal koreksi.
 *   Accurate tetap satu-satunya pembukuan resmi; di sini hanya dicocokkan, dijelaskan, dan diingatkan. Tidak ada jurnal yang dikirim ke Accurate.
 * Caller: ./cermin, ./cocok, ./syarat, ./db, ./lihat, lib/periksa, app/(dashboard)/tutup-buku, lib/rbac. Uji: ./aturan.test.ts. Dependensi: tidak ada (aman untuk klien).
 * Main Functions: jenisJurnal, namaMasa, bulanMasa, akhirBulan, batasSyarat, statusMasa, pasangkan, tandaJurnal, nilaiSyarat, uraiBarisJurnal. Side Effects: tidak ada.
 */
export const IZIN_BUKU = { lihat: "buku.lihat", catat: "buku.catat", setuju: "buku.setuju", atur: "buku.atur" } as const;
export const IZIN_BUKU_SEMUA: readonly string[] = Object.values(IZIN_BUKU);
/** Selisih di bawah ini hanya pembulatan. */
export const PEMBULATAN = 1;
export const rapi = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- jurnal
export const JENIS_JURNAL = {
    faktur: "Faktur penjualan", retur: "Retur penjualan", terima: "Penerimaan dari toko", bayar: "Pembayaran ke pemasok", beli: "Faktur pembelian (LPB)", retur_beli: "Retur ke pemasok", beban: "Pengeluaran", transfer: "Pindah uang antarrekening",
    sesuai: "Penyesuaian persediaan", pindah: "Pindah barang", kirim: "Pengiriman barang", datang: "Penerimaan barang", tangan: "Jurnal yang dibuat sendiri", lebih: "Jurnal kelebihan bayar", lain: "Lainnya",
} as const;
export type JenisJurnal = keyof typeof JENIS_JURNAL;
/** Barisnya ikut disalin: yang akunnya dipilih orang, bukan yang terbentuk sendiri dari faktur atau pelunasan. */
export const BERBARIS: readonly JenisJurnal[] = ["tangan", "beban", "transfer", "sesuai", "retur_beli", "lebih", "lain"];
const AWALAN: readonly [RegExp, JenisJurnal][] = [[/^INV/, "faktur"], [/^R[JS][NJ]\//, "retur"], [/^LPB/, "beli"], [/^PRT/, "retur_beli"], [/^EXP/, "beban"], [/^BT\./, "transfer"], [/^IA\./, "sesuai"], [/^IT\./, "pindah"], [/^DO\./, "kirim"], [/^RI\./, "datang"], [/^LB\./, "lebih"], [/^JV/, "tangan"]];
/** Penerimaan toko, pembayaran pemasok, dan kas lain memakai seri nomor yang sama (akun.tahun.bulan.nomor); pembedanya daftar penerimaan dan daftar pembayaran. `terima` null = daftarnya tidak dibaca, jadi dianggap penerimaan sampai tanggalnya dibaca lengkap. */
export function jenisJurnal(nomor: string, terima: ReadonlySet<string> | null, bayar: ReadonlySet<string>): JenisJurnal {
    if (/^[0-9]{4,}\.[0-9]{4}\.[0-9]{2}\./.test(nomor)) return bayar.has(nomor) ? "bayar" : !terima || terima.has(nomor) ? "terima" : "lain";
    return AWALAN.find(([p]) => p.test(nomor))?.[1] ?? "lain";
}

// ---------------------------------------------------------------- akun
/** Jenis akun di Accurate, urut seperti neraca lalu laba rugi. */
export const JENIS_AKUN: Record<string, string> = {
    CASH_BANK: "Kas dan bank", ACCOUNT_RECEIVABLE: "Piutang usaha", INVENTORY: "Persediaan", OTHER_CURRENT_ASSET: "Aset lancar lainnya", FIXED_ASSET: "Aset tetap", ACCUMULATED_DEPRECIATION: "Akumulasi penyusutan", OTHER_ASSET: "Aset lainnya",
    ACCOUNT_PAYABLE: "Utang usaha", OTHER_CURRENT_LIABILITY: "Kewajiban lancar lainnya", LONG_TERM_LIABILITY: "Kewajiban jangka panjang", EQUITY: "Modal", REVENUE: "Penjualan", COGS: "Harga pokok penjualan", EXPENSE: "Biaya", OTHER_INCOME: "Pendapatan lain", OTHER_EXPENSE: "Biaya lain",
};
export const jenisAkunTeks = (j: string) => JENIS_AKUN[j] ?? "Lainnya";

// ---------------------------------------------------------------- masa
export const MASA = /^[0-9]{4}(-(0[1-9]|1[0-2])|-K[1-4])?$/, BULAN = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
/** Pembacaan jurnal dimulai September 2026; bulan sebelumnya tidak punya salinan yang lengkap. */
export const BULAN_AWAL = "2026-09";
const NAMA_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const dua = (n: number) => String(n).padStart(2, "0");
export function namaMasa(m: string): string {
    const [t, s] = m.split("-");
    return !s ? `Tahun ${t}` : s.startsWith("K") ? `Triwulan ${s[1]} ${t}` : `${NAMA_BULAN[Number(s) - 1]} ${t}`;
}
export function bulanMasa(m: string): string[] {
    const [t, s] = m.split("-"), dari = !s ? 1 : s.startsWith("K") ? Number(s[1]) * 3 - 2 : Number(s), n = !s ? 12 : s.startsWith("K") ? 3 : 1;
    return Array.from({ length: n }, (_, i) => `${t}-${dua(dari + i)}`);
}
export const akhirBulan = (b: string) => new Date(Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const bulanGeser = (b: string, n: number) => { const i = Number(b.slice(0, 4)) * 12 + Number(b.slice(5, 7)) - 1 + n; return `${Math.floor(i / 12)}-${dua((i % 12) + 1)}`; };
/** Semua bulan sejak jurnal disalin, yang terbaru dulu, lalu triwulan dan tahun yang bulannya lengkap tersalin dan sudah berakhir. */
export function masaAda(hariIni: string): string[] {
    const bulan: string[] = [];
    for (let b = hariIni.slice(0, 7); b >= BULAN_AWAL; b = bulanGeser(b, -1)) bulan.push(b);
    const lebih = [...new Set(bulan.flatMap((b) => [`${b.slice(0, 4)}-K${Math.ceil(Number(b.slice(5)) / 3)}`, b.slice(0, 4)]))].filter((m) => bulanMasa(m)[0] >= BULAN_AWAL && akhirBulan(bulanMasa(m).at(-1)!) < hariIni);
    return [...bulan, ...lebih];
}
/** Tanggal ke-`hari` bulan berikutnya. */
export const batasSyarat = (bulan: string, hari: number) => { const b = bulanGeser(bulan, 1); return `${b}-${dua(Math.min(hari, Number(akhirBulan(b).slice(8))))}`; };

export type StatusMasa = "terbuka" | "diajukan" | "ditutup";
export const STATUS_MASA: Record<StatusMasa, { label: string; tone: "neu" | "info" | "pos" }> = { terbuka: { label: "Belum ditutup", tone: "neu" }, diajukan: { label: "Menunggu pengesahan", tone: "info" }, ditutup: { label: "Sudah ditutup", tone: "pos" } };
export type JenisEvent = "ajukan" | "sahkan" | "tolak" | "buka";
export const LABEL_EVENT: Record<JenisEvent, string> = { ajukan: "Diajukan untuk ditutup", sahkan: "Disahkan dan ditutup", tolak: "Dikembalikan", buka: "Dibuka kembali" };
export const statusMasa = (terakhir: JenisEvent | null | undefined): StatusMasa => (terakhir === "ajukan" ? "diajukan" : terakhir === "sahkan" ? "ditutup" : "terbuka");

// ---------------------------------------------------------------- syarat menutup buku (Q579-Q582)
export const BAGIAN_BUKU = { accounting: "Accounting", finance: "Finance", incaso: "Incaso", gudang: "Gudang", pembelian: "Pembelian", promo: "Promo", tax: "Tax" } as const;
export type BagianBuku = keyof typeof BAGIAN_BUKU;
type AturanSyarat = { nama: string; bagian: BagianBuku; satuan: string; hari: number; tautan: string | null; /** Bagian layar Tutup Buku yang membukanya. */ buka?: "cocok" | "akun" | "jurnal" };
export const SYARAT = {
    salinan: { nama: "Semua jurnal bulan ini sudah terbaca", bagian: "accounting", satuan: "hari", hari: 2, tautan: null },
    hari: { nama: "Penutupan Hari Accounting selesai setiap hari", bagian: "accounting", satuan: "hari", hari: 3, tautan: "/tutup-hari" },
    pasti: { nama: "Pelunasan dan faktur yang dikirim ke Accurate sudah jelas hasilnya", bagian: "finance", satuan: "kiriman", hari: 3, tautan: "/pelunasan" },
    transfer: { nama: "Transfer ke pemasok sudah dibukukan, termasuk bayar di muka", bagian: "finance", satuan: "transfer", hari: 4, tautan: "/finance" },
    kas: { nama: "Saldo akhir bulan tiap rekening dan kas sudah dikonfirmasi", bagian: "finance", satuan: "rekening", hari: 4, tautan: "/kas-bank" },
    datang: { nama: "Barang yang datang sudah punya LPB", bagian: "gudang", satuan: "kedatangan", hari: 4, tautan: "/gudang" },
    piutang: { nama: "Piutang toko sama dengan Accurate atau sudah dijelaskan", bagian: "incaso", satuan: "toko", hari: 5, tautan: null, buka: "cocok" },
    utang: { nama: "Utang pemasok sama dengan Accurate atau sudah dijelaskan", bagian: "finance", satuan: "pemasok", hari: 5, tautan: null, buka: "cocok" },
    persediaan: { nama: "Selisih persediaan sudah dijelaskan", bagian: "gudang", satuan: "selisih", hari: 5, tautan: null, buka: "cocok" },
    perantara: { nama: "Akun perantara tidak menyimpan sisa yang lama", bagian: "accounting", satuan: "akun", hari: 6, tautan: null, buka: "akun" },
    jurnal: { nama: "Jurnal yang dibuat sendiri sudah diperiksa", bagian: "accounting", satuan: "jurnal", hari: 6, tautan: null, buka: "jurnal" },
    rancangan: { nama: "Jurnal koreksi yang diusulkan sudah dibukukan", bagian: "accounting", satuan: "rancangan", hari: 7, tautan: null, buka: "jurnal" },
    tanggal: { nama: "Tidak ada dokumen bulan ini yang bertanggal bulan lain", bagian: "accounting", satuan: "dokumen", hari: 7, tautan: null, buka: "jurnal" },
} as const satisfies Record<string, AturanSyarat>;
export type KunciSyarat = keyof typeof SYARAT;
/** Yang hanya bisa dinyatakan orang. Accounting boleh menambah atau mematikannya. */
export const SYARAT_ORANG_BAWAAN: readonly SyaratOrang[] = [
    { kunci: "biaya", nama: "Biaya bulan ini yang tagihannya belum datang sudah dicatat", bagian: "accounting", pic: "", hari: 7 }, { kunci: "klaim", nama: "Klaim principal bulan ini sudah diajukan", bagian: "promo", pic: "", hari: 7 },
    { kunci: "stok", nama: "Hitung stok akhir bulan sudah selesai", bagian: "gudang", pic: "", hari: 5 }, { kunci: "pajak", nama: "PPN bulan ini sudah dicocokkan", bagian: "tax", pic: "", hari: 10 },
];
export type SyaratOrang = { kunci: string; nama: string; bagian: BagianBuku; pic: string; hari: number };
export type Rinci = { nama: string; ket: string; nilai: number | null };
/** Keadaan satu syarat menurut data. `jumlah` null = belum bisa dibaca. `sidik` berubah bila isinya berubah, jadi pengecualian lama tidak berlaku untuk masalah baru. */
export type Keadaan = { jumlah: number | null; nilai: number | null; rinci: Rinci[]; sidik: string; ket?: string };
export type Pernyataan = { hasil: "selesai" | "dikecualikan" | "dicabut"; sidik: string; nilai: number | null; penjelasan: string; risiko: string; bukti: string; pic: string; target: string | null; olehNama: string; pada: string };
export type HasilSyarat = "beres" | "dikecualikan" | "belum" | "belum_terbaca";
export const HASIL_SYARAT: Record<HasilSyarat, { label: string; tone: "pos" | "warn" | "neg" | "neu" }> = { beres: { label: "Beres", tone: "pos" }, dikecualikan: { label: "Dikecualikan", tone: "warn" }, belum: { label: "Belum", tone: "neg" }, belum_terbaca: { label: "Belum terbaca", tone: "neu" } };
/** Syarat dari data beres hanya bila jumlahnya nol; orang tidak bisa menyatakannya beres, hanya mengecualikannya untuk keadaan yang sama persis. */
export function nilaiSyarat(k: Keadaan | null, p: Pernyataan | null): HasilSyarat {
    if (!k) return p?.hasil === "selesai" ? "beres" : p?.hasil === "dikecualikan" ? "dikecualikan" : "belum";
    if (k.jumlah === 0) return "beres";
    if (p?.hasil === "dikecualikan" && p.sidik === k.sidik) return "dikecualikan";
    return k.jumlah === null ? "belum_terbaca" : "belum";
}

// ---------------------------------------------------------------- akun perantara (Q566)
/** Akun yang mestinya kembali ke nol: uang atau nilai hanya lewat sebelum masuk akun aslinya. Accounting bisa menambah atau mengeluarkannya. */
export const PERANTARA_BAWAAN: readonly string[] = ["110116", "110118", "110119", "110120", "110122", "110131", "110132", "210208", "210209"];
export const UMUR_PERANTARA = 14;
export type Gerak = { tanggal: string; nomor: string; nilai: number; /** Yang bergerak bersama, misalnya toko yang sama di hari yang sama. */ kelompok?: string };
/** Buang yang saling meniadakan: kelompok yang jumlahnya nol, lalu pasangan bernilai sama berlawanan arah, yang tanggalnya paling awal lebih dulu. Sisanya yang belum selesai. */
export function pasangkan<T extends Gerak>(semua: readonly T[]): T[] {
    const sen = (n: number) => Math.round(n * 100), urut = [...semua].sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.nomor.localeCompare(b.nomor)), menunggu = new Map<number, T[]>();
    for (const g of urut) {
        const v = sen(g.nilai), lawan = menunggu.get(-v);
        if (!v) continue;
        if (lawan?.length) lawan.shift(); else menunggu.set(v, [...(menunggu.get(v) ?? []), g]);
    }
    const sisa = [...menunggu.values()].flat(), per = new Map<string, number>();
    for (const g of sisa) if (g.kelompok) per.set(g.kelompok, (per.get(g.kelompok) ?? 0) + sen(g.nilai));
    return sisa.filter((g) => !g.kelompok || per.get(g.kelompok) !== 0).sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.nomor.localeCompare(b.nomor));
}

// ---------------------------------------------------------------- pemeriksaan jurnal (Q561, Q563, Q564)
export type BarisAkun = { akun: string; nama: string; jenis: string; nilai: number };
export type AturanAkun = { kata: string; divisi: string; akun: string; mulai: string; sampai: string | null };
export type JurnalIni = { tanggal: string; dibuat: string | null; divisi: string; ket: string; baris: readonly BarisAkun[] | null };
/** Kelebihan transfer ke pemasok sampai Rp 10.000 per faktur memang dibukukan lewat jurnal (aturan owner), jadi utang yang berubah sekecil itu tidak perlu disebut. */
export const KET_MIN = 10, TELAT_CATAT = 7, LEBIH_WAJAR = 10_000;
const hariAntara = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
export const daftarAkun = (t: string) => t.split(",").map((x) => x.trim()).filter(Boolean);
/** Alasan sebuah jurnal perlu dilihat lebih teliti. Bukan tuduhan salah: semuanya bisa punya penjelasan yang sah. `biasa` = akun yang pernah dipakai jurnal sejenis di divisi yang sama. */
export function tandaJurnal(j: JurnalIni, biasa: ReadonlySet<string> | null, aturan: readonly AturanAkun[], perantara: ReadonlySet<string>): string[] {
    const h: string[] = [], telat = j.dibuat ? hariAntara(j.tanggal, j.dibuat) : 0;
    if (j.ket.replace(/[^\p{L}\p{N}]/gu, "").length < KET_MIN) h.push("Keterangannya kosong atau terlalu singkat");
    if (telat > TELAT_CATAT) h.push(`Baru dicatat ${telat} hari sesudah tanggalnya`);
    if (telat < 0) h.push("Tanggalnya sesudah hari dicatat");
    if (!j.baris) return h;
    if (Math.abs(j.baris.reduce((t, b) => t + b.nilai, 0)) >= PEMBULATAN) h.push("Debit dan kreditnya tidak sama");
    // Kas yang berkurang untuk biaya adalah cara Accounting mencatat biaya kantor sehari-hari, jadi hanya kas yang bertambah yang disebut.
    if (j.baris.some((b) => b.jenis === "CASH_BANK" && b.nilai > 0 && !perantara.has(b.akun))) h.push("Menambah saldo kas atau bank tanpa dokumen penerimaan");
    if (j.baris.some((b) => b.jenis === "REVENUE")) h.push("Mengubah nilai penjualan tanpa faktur atau retur");
    if (j.baris.some((b) => b.jenis === "ACCOUNT_RECEIVABLE")) h.push("Mengubah piutang tanpa faktur atau penerimaan");
    if (j.baris.some((b) => b.jenis === "ACCOUNT_PAYABLE" && Math.abs(b.nilai) > LEBIH_WAJAR)) h.push("Mengubah utang tanpa faktur atau pembayaran");
    if (j.baris.some((b) => b.jenis === "EQUITY")) h.push("Mengubah modal atau laba ditahan");
    if (biasa) for (const b of j.baris) if (!biasa.has(b.akun)) h.push(`Akun ${b.akun} ${b.nama} belum pernah dipakai di jurnal sejenis`);
    const ket = j.ket.toLowerCase();
    for (const a of aturan) if ((!a.divisi || a.divisi === j.divisi) && j.tanggal >= a.mulai && (!a.sampai || j.tanggal <= a.sampai) && ket.includes(a.kata.toLowerCase()) && !j.baris.some((b) => daftarAkun(a.akun).includes(b.akun))) h.push(`Menurut aturan, "${a.kata}" dicatat di akun ${daftarAkun(a.akun).join(" atau ")}`);
    return [...new Set(h)];
}
export const sidikJurnal = (total: number, diubah: string | null) => `${rapi(total)}|${diubah ?? ""}`;

// ---------------------------------------------------------------- rancangan jurnal koreksi (Q562, Q565)
export type BarisRancangan = { akun: string; nama: string; nilai: number };
export const MAKS_BARIS_JURNAL = 20;
/** Baris rancangan dari layar: `nilai` positif = debit. Akunnya harus dikenal dan debit sama dengan kredit. */
export function uraiBarisJurnal(v: unknown, akun: ReadonlyMap<string, string>): { baris: BarisRancangan[]; nilai: number } | { error: string } {
    if (!Array.isArray(v) || v.length < 2 || v.length > MAKS_BARIS_JURNAL) return { error: `Isi 2 sampai ${MAKS_BARIS_JURNAL} baris akun.` };
    const baris: BarisRancangan[] = [];
    for (const b of v as { akun?: unknown; nilai?: unknown }[]) {
        const no = typeof b?.akun === "string" ? b.akun.trim() : "", nama = akun.get(no), nilai = b?.nilai;
        if (nama === undefined) return { error: "Pilih akun yang ada di Accurate untuk semua baris." };
        if (typeof nilai !== "number" || !Number.isFinite(nilai) || Math.abs(nilai) < 0.01 || Math.abs(nilai) > 1e13) return { error: "Isi nilai debit atau kredit di semua baris." };
        baris.push({ akun: no, nama, nilai: rapi(nilai) });
    }
    if (new Set(baris.map((b) => b.akun)).size < 2) return { error: "Akun debit dan kreditnya tidak boleh sama." };
    if (Math.abs(baris.reduce((t, b) => t + b.nilai, 0)) >= 0.005) return { error: "Jumlah debit dan kredit belum sama." };
    return { baris, nilai: rapi(baris.reduce((t, b) => t + Math.max(b.nilai, 0), 0)) };
}
