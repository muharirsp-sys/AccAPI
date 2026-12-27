/*
 * Tujuan: Pilihan tingkat dan urutan rincian laba, terpisah dari ./lihat supaya layar tidak ikut memuat kode basis data. Caller: ./lihat, app/api/manajemen, app/(dashboard)/manajemen/Laba. Dependensi: tidak ada. Main Functions: TINGKAT, URUT. Side Effects: tidak ada.
 */
export const TINGKAT = { divisi: "Divisi", principal: "Principal", kategori: "Kategori", merek: "Merek", barang: "Barang", toko: "Toko", sales: "Sales", kota: "Kota" } as const;
export type Tingkat = keyof typeof TINGKAT;
export const URUT = { penjualan: "Penjualan terbesar", untung: "Untung terbesar", margin: "Untung paling tipis", turun: "Untung paling turun", retur: "Retur terbesar" } as const;
export type Urut = keyof typeof URUT;
