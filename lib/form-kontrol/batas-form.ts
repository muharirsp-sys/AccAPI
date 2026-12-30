/*
 * Tujuan: Tanggal paling jauh Form Tagihan boleh disiapkan (owner 30 Des 2026: "tagihan sales disiapkan dan diprint saat H-1").
 * Caller: app/(dashboard)/tagihan-kunjungan/page.tsx, app/api/form-kontrol/tagihan/form/route.ts. Uji: ./siap-h1-pg.test.ts.
 * Dependensi: lib/kpi-sales-db (bacaKalender), lib/kalender-kerja. Main Functions: batasFormTagihan. Side Effects: SELECT kalender_kerja.
 */
import { hariKerjaBerikutnya } from "@/lib/kalender-kerja";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { tambahHari } from "./saran-stok";

/**
 * DUA hari kerja ke depan, bukan satu: libur yang belum tercatat di kalender (mis. 1 Januari tahun yang daftarnya belum diisi) terbaca sebagai
 * hari kerja, dan dengan satu hari saja Incaso tidak bisa menyiapkan hari sesudah libur itu. Kalender gagal dibaca = dasar Senin-Sabtu.
 */
export async function batasFormTagihan(hariIni: string): Promise<string> {
    const ubahan = await bacaKalender(hariIni, tambahHari(hariIni, 62)).catch(() => []);
    return hariKerjaBerikutnya(hariKerjaBerikutnya(hariIni, ubahan), ubahan);
}
