/*
 * Tujuan: Memisahkan kode yang ikut tertulis di dalam nama Accurate, supaya layar menampilkan nama dulu dan kodenya kecil di sampingnya.
 * Caller: components/fiori/core.tsx (Nama, ListItem, ResponsiveTable, KeyValues, ObjectPageHeader) dan layar yang menyusun kalimat dari nama.
 * Dependensi: tidak ada. Main Functions: pisahNama, namaSaja. Side Effects: tidak ada (murni, hanya untuk tampilan; data tidak diubah).
 */

/** Pelanggan "TOKO A {C-01}"; Sales "NAMA_ CS2" (pola baku pemilik: nama, garis bawah, spasi, kode berangka). */
const POLA = [/^(.*\S)\s*\{([^{}]+)\}\s*$/, /^(.*[^\s_])\s*_\s+([A-Z0-9_-]*\d[A-Z0-9_-]*)$/];

export function pisahNama(teks: string | null | undefined): { nama: string; kode: string } {
    const s = (teks ?? "").trim();
    for (const pola of POLA) {
        const m = pola.exec(s);
        if (m) return { nama: m[1], kode: m[2].trim() };
    }
    return { nama: s, kode: "" };
}

/** Untuk kalimat dan untuk tempat yang sudah menampilkan kodenya sendiri. */
export const namaSaja = (teks: string | null | undefined): string => pisahNama(teks).nama;
