/*
 * Tujuan: Aturan murni pengganti sementara (dipakai layar dan server). Caller: ./pengganti-db.ts, tabs/PenggantiSementara.tsx. Dependensi: tidak ada.
 * Main Functions: ALASAN_PENGGANTI, MAKS_HARI_PENGGANTI. Side Effects: tidak ada.
 */
export const MAKS_HARI_PENGGANTI = 30;
export const ALASAN_PENGGANTI = [{ kode: "sakit", label: "Sakit" }, { kode: "cuti", label: "Cuti" }, { kode: "izin", label: "Izin" }, { kode: "kosong", label: "Posisi kosong" }] as const;
export const labelAlasanPengganti = (k: string) => ALASAN_PENGGANTI.find((a) => a.kode === k)?.label ?? k;
