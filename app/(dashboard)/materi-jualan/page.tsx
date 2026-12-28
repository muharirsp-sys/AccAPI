/*
 * Tujuan: Rute /materi-jualan (owner Q61): jawaban resmi untuk keberatan toko, ditulis dari materi principal dan disahkan orang lain.
 * Caller: menu Promo & Klaim. Guard: layout dashboard (lib/rbac pagePermissions IZIN_MJ_SEMUA); API memeriksa ulang.
 * Dependensi: FioriScope, Materi (klien). Main Functions: MateriJualanPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Materi from "./Materi";

export default function MateriJualanPage() {
    return <FioriScope><Materi /></FioriScope>;
}
