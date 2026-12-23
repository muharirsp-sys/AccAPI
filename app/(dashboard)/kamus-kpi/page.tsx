/*
 * Tujuan: Rute /kamus-kpi (P0.6, owner Q285-Q287): arti resmi tiap indikator untuk semua akun; `?lihat=angka` = rekonsiliasi nilai (izin kpi.lihat, dijaga API).
 * Caller: menu Operasional Sales, tautan di Kinerja Sales. Guard: layout dashboard (lib/rbac HALAMAN_SEMUA_AKUN).
 * Dependensi: FioriScope, KamusKpi (klien). Main Functions: KamusKpiPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import KamusKpi from "./KamusKpi";

export default async function KamusKpiPage({ searchParams }: { searchParams: Promise<{ lihat?: string | string[] }> }) {
    return <FioriScope><KamusKpi angkaAwal={(await searchParams).lihat === "angka"} /></FioriScope>;
}
