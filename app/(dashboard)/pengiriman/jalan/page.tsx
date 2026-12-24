/*
 * Tujuan: Rute /pengiriman/jalan: layar ponsel driver (owner Q179-Q186). Guard: layout dashboard (lib/rbac pagePermissions IZIN_JALAN), API memeriksa ulang.
 * Caller: menu dan Beranda driver. Dependensi: FioriScope, JalanHariIni (klien). Main Functions: JalanPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import JalanHariIni from "./JalanHariIni";

export default function JalanPage() {
    return <FioriScope><JalanHariIni /></FioriScope>;
}
