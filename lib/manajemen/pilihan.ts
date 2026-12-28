/*
 * Tujuan: Pilihan tingkat dan urutan rincian laba serta perkiraan, terpisah dari ./lihat supaya layar tidak ikut memuat kode basis data. Caller: ./lihat, app/api/manajemen, app/(dashboard)/manajemen/Laba. Dependensi: tidak ada. Main Functions: TINGKAT, URUT. Side Effects: tidak ada.
 */
export const TINGKAT = { divisi: "Divisi", principal: "Principal", kategori: "Kategori", merek: "Merek", barang: "Barang", toko: "Toko", sales: "Sales", kota: "Kota" } as const;
export type Tingkat = keyof typeof TINGKAT;
export const URUT = { penjualan: "Penjualan terbesar", untung: "Untung terbesar", margin: "Untung paling tipis", turun: "Untung paling turun", retur: "Retur terbesar" } as const;
export type Urut = keyof typeof URUT;
/** Tingkat perkiraan rinci (Q324). Nilainya sama dengan TingkatRamal di ./ramal. */
export const TINGKAT_RAMAL = { principal: "Principal", kategori: "Kategori", barang: "Barang", toko: "Toko", kota: "Kota" } as const;
