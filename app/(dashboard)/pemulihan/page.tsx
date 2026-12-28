/*
 * Tujuan: Rute /pemulihan (owner 23 Des 2026; Q973, Q1142): cara kerja manual, formulir cetak, dan Pusat Pemulihan. `?dari=<halaman>` menyorot formulirnya.
 * Caller: menu profil "Cara manual", menu Pengaturan. Terbuka untuk semua akun masuk (lib/rbac HALAMAN_SEMUA_AKUN); tindakan dijaga API.
 * Dependensi: FioriScope, Pemulihan (klien). Main Functions: PemulihanPage. Side Effects: Tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Pemulihan from "./Pemulihan";

export default async function PemulihanPage({ searchParams }: { searchParams: Promise<{ dari?: string | string[] }> }) {
    const { dari } = await searchParams;
    return <FioriScope><Pemulihan dari={typeof dari === "string" ? dari : null} /></FioriScope>;
}
