/*
 * Tujuan: Cara membuka panel SuPer AI dari mana saja (tombol atas, Cari menu, menu profil, tombol di halaman) tanpa saling mengimpor komponen.
 * Caller: components/SidebarLayout.tsx, ./Tombol.tsx, layar yang punya tombol Tanya. Dependensi: tidak ada. Main Functions: bukaSuperAi. Side Effects: satu CustomEvent di window.
 */
export const BUKA_SUPER_AI = "accapi:super-ai";
/** `tanya` langsung dikirim sebagai pertanyaan; `kembali` = tempat fokus kembali saat panel ditutup. */
export type BukaSuperAi = { tanya?: string; kembali?: HTMLElement | null };
export const bukaSuperAi = (detail: BukaSuperAi = {}) => { window.dispatchEvent(new CustomEvent<BukaSuperAi>(BUKA_SUPER_AI, { detail })); };
/** Tingkat keaktifan disalin di peramban supaya halaman lain tidak perlu bertanya ke server hanya untuk tahu tandanya mati. */
export const kunciKeaktifan = (userId: string) => `super-ai:keaktifan:${userId}`;
