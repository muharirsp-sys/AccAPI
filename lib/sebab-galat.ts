/*
 * Tujuan: Sebab galat untuk log server TANPA isi kiriman: pesan galat Drizzle memuat kueri beserta parameternya (toko, nominal, koordinat), sebabnya tidak.
 * Caller: route + lib kunjungan susulan dan Pusat Pemulihan. Dependensi: tidak ada. Main Functions: sebabGalat. Side Effects: tidak ada.
 */
export const sebabGalat = (e: unknown): string | undefined => ((e as { cause?: Error } | null)?.cause ?? (e as Error | null))?.message;
