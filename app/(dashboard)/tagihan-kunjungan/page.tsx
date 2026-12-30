/*
 * Tujuan: Rute /tagihan-kunjungan (owner 16 Nov 2026): Incaso melihat toko yang sudah dikunjungi salesman tetapi tidak tertagih dan tidak order.
 * Caller: menu Keuangan › Tagihan Kunjungan. Guard halaman: layout dashboard (pagePermissions /tagihan-kunjungan = IZIN_TAGIHAN_KUNJUNGAN, lib/rbac.ts).
 * Dependensi: FioriScope, todayWita, lib/form-kontrol/batas-form (form disiapkan H-1), TagihanKunjungan (klien).
 * Main Functions: TagihanKunjunganPage.
 * Side Effects: SELECT kalender kerja (data dimuat klien dari GET /api/form-kontrol/tagihan).
 */
import { FioriScope } from "@/components/fiori/Scope";
import { todayWita } from "@/lib/insentif-payment-date";
import { tanggalSah } from "@/lib/kasir/pembaca";
import { batasFormTagihan } from "@/lib/form-kontrol/batas-form";
import TagihanKunjungan from "./TagihanKunjungan";

export default async function TagihanKunjunganPage({ searchParams }: { searchParams: Promise<{ tanggal?: string | string[] }> }) {
    const { tanggal } = await searchParams, hariIni = todayWita(new Date());
    // Tautan dari Penutupan Hari membuka Form Tagihan tanggalnya.
    const tujuan = tanggalSah(tanggal) && tanggal <= hariIni ? tanggal : null;
    return <FioriScope><TagihanKunjungan hariIni={hariIni} batasForm={await batasFormTagihan(hariIni)} tujuan={tujuan} /></FioriScope>;
}
