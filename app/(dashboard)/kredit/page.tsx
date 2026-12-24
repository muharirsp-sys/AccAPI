/*
 * Tujuan: Rute /kredit (owner Q1025, Q1061-Q1063): pengajuan pemeriksaan kredit, order yang tokonya menunggak di principal lain, piutang satu toko, dan pengecualian. `?bagian=` memilih bagian awal,
 *   `?id=` satu pengajuan, `?no=` satu toko, `?lapor=` formulir toko sudah bayar untuk kode itu.
 * Caller: menu Keuangan, kartu kunjungan, Order Masuk, Antrean Faktur. Guard: layout dashboard (lib/rbac pagePermissions IZIN_KREDIT_HALAMAN), API memeriksa ulang. Dependensi: FioriScope, Kredit (klien).
 * Main Functions: KreditPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Kredit from "./Kredit";

type Q = { [k in "bagian" | "id" | "no" | "lapor"]?: string | string[] };
export default async function KreditPage({ searchParams }: { searchParams: Promise<Q> }) {
    const q = await searchParams, t = (k: keyof Q) => String(q[k] ?? "");
    return <FioriScope><Kredit bagianAwal={t("bagian")} idAwal={t("id")} tokoAwal={t("no")} lapor={t("lapor")} /></FioriScope>;
}
