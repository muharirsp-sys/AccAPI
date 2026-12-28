/*
 * Tujuan: Aturan MURNI stok yang bisa dipesan (owner Q168, Q169, Q1064, Q1065): stok Accurate dikurangi order berjalan, barang dalam pemeriksaan, dan cadangan;
 *   pembagian ke baris order; pilihan penyelesaian bila kurang. Accurate TIDAK mengurangi stok gudang dengan Sales Order (dibuktikan 24 Des 2026
 *   lewat get-stock.do), jadi pengurangannya hanya di sini. Begitu fakturnya jadi, stok Accurate sudah turun dan alokasinya hilang.
 * Caller: lib/stok/db, app/api/stok, components/order/KurangStok, app/(dashboard)/stok. Dependensi: tidak ada (aman diimpor klien).
 * Main Functions: hitungTersedia, bagiBaris, jumlahKurang. Side Effects: tidak ada.
 */
export const IZIN_STOK = { lihat: "stok.lihat", atur: "stok.atur" } as const;
/** Pembuka halaman: petugas stok, Admin Order, dan Sales. Sales hanya melihat barang divisinya dan kekurangan yang ia catat sendiri. */
export const IZIN_STOK_HALAMAN = [IZIN_STOK.lihat, IZIN_STOK.atur, "order.view", "order.create", "websales.create"] as const;

/**
 * Order yang belum difakturkan mengurangi stok selama ini, dihitung dari tanggal ordernya. Hampir semua faktur terbit dalam 14 hari
 * (diukur 24 Des 2026). Tanpa batas ini SO lama yang tidak pernah ditutup di Accurate membuat barang tampak habis.
 */
export const MASA_HARI = 14;

/** Cermin SO dicocokkan ke Accurate tiap jeda ini; waktu bacaan terakhirnya di sync_state modul MODUL_SO. */
export const MODUL_SO = "so_terbuka", JEDA_COCOK_MS = 3 * 3_600_000;

export const JENIS_DOK = { so: "Sales Order Accurate", permintaan: "Order Sales", order: "Order Masuk", antrean: "Antrean faktur" } as const;
export type JenisDok = keyof typeof JENIS_DOK;
/** Satu barang di satu dokumen order. `dokumen` = kunci tetapnya (mis. so:74890); `pada` = saat dokumen dibuat, penentu siapa lebih dulu;
 * `asal` = permintaan Order Sales yang menjadi order ini. */
export type Alokasi = { dokumen: string; asal?: string; jenis: JenisDok; nomor: string; tanggal: string; pada: string; toko: string; itemNo: string; qty: number };
export const JENIS_TAHAN = { pemeriksaan: "Dalam pemeriksaan", cadangan: "Cadangan" } as const;
export type JenisTahan = keyof typeof JENIS_TAHAN;

export type Tersedia = { stok: number | null; dipesan: number; pemeriksaan: number; cadangan: number; /** null = stok belum terbaca. Negatif = dipesan melebihi stok. */ bisa: number | null };
const bulat = (n: number) => Math.round(n * 1e4) / 1e4;
export function hitungTersedia(stok: number | null, alokasi: readonly Pick<Alokasi, "qty">[], tahan: readonly { jenis: JenisTahan; jumlah: number }[]): Tersedia {
    const jumlah = (j: JenisTahan) => bulat(tahan.filter((t) => t.jenis === j).reduce((n, t) => n + t.jumlah, 0));
    const dipesan = bulat(alokasi.reduce((n, a) => n + a.qty, 0)), pemeriksaan = jumlah("pemeriksaan"), cadangan = jumlah("cadangan");
    return { stok, dipesan, pemeriksaan, cadangan, bisa: stok === null ? null : bulat(stok - dipesan - pemeriksaan - cadangan) };
}

export type BarisMinta = { code: string; unit: string; quantity: string };
/** Hasil satu baris: `muat` = jumlah dalam satuan baris itu yang masih kebagian; `kurang` = kekurangannya dalam satuan dasar. */
export type BagianBaris = { isi: number; minta: number; muat: number; kurang: number };
/**
 * Membagi stok yang bisa dipesan ke baris-baris order menurut urutannya; barang yang sama di dua baris berbagi stok yang sama. null = tidak dinilai (isian belum
 * lengkap, stok belum terbaca, atau isi satuannya tidak diketahui): stok tidak pernah ditebak.
 */
export function bagiBaris(baris: readonly BarisMinta[], barang: Readonly<Record<string, { bisa: number | null; rasio: Readonly<Record<string, number>> } | undefined>>): (BagianBaris | null)[] {
    const sisa = new Map<string, number>();
    return baris.map((b) => {
        const kode = b.code.trim(), t = barang[kode], isi = t?.rasio[b.unit.trim().toUpperCase()], n = /^\d+$/.test(b.quantity.trim()) ? Number(b.quantity) : 0;
        if (!t || t.bisa === null || !isi || n <= 0) return null;
        const ada = Math.max(0, sisa.get(kode) ?? t.bisa), minta = n * isi;
        sisa.set(kode, ada - minta);
        return { isi, minta, muat: Math.min(n, Math.floor(ada / isi + 1e-9)), kurang: bulat(Math.max(0, minta - ada)) };
    });
}

/** `utuh` = jumlah di order tidak berubah; selain itu order diturunkan ke jumlah yang ada dan sisanya dicatat. */
export const PILIHAN = {
    tunggu: { label: "Tunggu barang datang", singkat: "menunggu barang datang", utuh: true, status: "terbuka" },
    gudang: { label: "Minta cek gudang lain", singkat: "dicek di gudang lain", utuh: true, status: "terbuka" },
    menyusul: { label: "Kirim yang ada, sisanya menyusul", singkat: "menyusul", utuh: false, status: "terbuka" },
    ganti: { label: "Kirim yang ada, sisanya diganti barang lain", singkat: "diganti", utuh: false, status: "diganti" },
    batal: { label: "Kirim yang ada, sisanya batal", singkat: "batal", utuh: false, status: "batal" },
} as const satisfies Record<string, { label: string; singkat: string; utuh: boolean; status: StatusKurang }>;
export type Pilihan = keyof typeof PILIHAN;
/** Kata di pilihan; bila tidak ada satu pun yang bisa dikirim, "Kirim yang ada" menyesatkan. */
export const labelPilihan = (p: Pilihan, muat: number): string => (muat > 0 || PILIHAN[p].utuh ? PILIHAN[p].label : { menyusul: "Keluarkan dari order, kirim menyusul", ganti: "Ganti barang lain", batal: "Batalkan barang ini" }[p as "menyusul" | "ganti" | "batal"]);
export type StatusKurang = "terbuka" | "dipenuhi" | "batal" | "diganti";
export const LABEL_STATUS: Record<StatusKurang, string> = { terbuka: "Menunggu", dipenuhi: "Sudah dipenuhi", batal: "Batal", diganti: "Diganti barang lain" };
/** Yang dicatat (satuan dasar): order utuh = kekurangan stoknya; order diturunkan = seluruh yang tidak jadi dipesan, termasuk sisa yang tidak genap satu satuan. */
export const jumlahKurang = (p: Pilihan, b: BagianBaris): number => (PILIHAN[p].utuh ? b.kurang : bulat(b.minta - b.muat * b.isi));
export const pilihanSah = (v: unknown): v is Pilihan => typeof v === "string" && Object.hasOwn(PILIHAN, v);

/** Menutup kekurangan yang masih terbuka: petugas stok dan Admin Order untuk semua; Sales hanya yang ia catat sendiri. */
export const bolehTutup = (izin: ReadonlySet<string>, akunId: string, dibuatOleh: string): boolean => izin.has(IZIN_STOK.atur) || izin.has("order.edit") || akunId === dibuatOleh;
