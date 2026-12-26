/*
 * Tujuan: Rute /kas-bank (owner Q109-Q112, Q141, Q304-Q314): posisi uang, arus kas, pembayaran, penerimaan, mutasi bank, dan modal kerja. `?bagian=` membuka satu bagian.
 * Caller: menu Keuangan, tile Beranda. Guard: layout dashboard (lib/rbac pagePermissions IZIN_KAS_SEMUA); API memeriksa tiap tindakan per akun.
 * Dependensi: FioriScope, KasBank (klien). Main Functions: KasBankPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import KasBank from "./KasBank";

export default async function KasBankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const { bagian } = await searchParams;
    return <FioriScope><KasBank bagianAwal={typeof bagian === "string" ? bagian : ""} /></FioriScope>;
}
