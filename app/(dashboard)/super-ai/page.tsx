/*
 * Tujuan: Rute /super-ai (P1.3, owner Q31, Q697): percakapan lengkap, ingatan, SOP, dan pemakaian SuPer AI. `?lihat=ingatan|panduan|pemakaian`, `?percakapan=<id>`.
 * Caller: menu Operasional Sales, tautan "Buka lengkap" di panel. Guard: layout dashboard (lib/rbac HALAMAN_SEMUA_AKUN); isi dan tindakannya dijaga API.
 * Dependensi: FioriScope, SuperAi (klien), lib/super-ai/akun. Main Functions: SuperAiPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import SuperAi from "./SuperAi";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
export default async function SuperAiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const q = await searchParams;
    return <FioriScope><SuperAi lihatAwal={satu(q.lihat)} percakapanAwal={satu(q.percakapan)} /></FioriScope>;
}
