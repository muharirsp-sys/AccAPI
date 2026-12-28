/*
 * Tujuan: Rute /tutup-buku (owner Q552-Q586): syarat dan pengesahan tiap masa, pencocokan saldo, isi akun, jurnal yang dibuat sendiri, perubahan sesudah ditutup, dan pengaturannya. `?bagian=`, `?masa=`, dan `?akun=` membuka bagian tertentu.
 * Caller: menu Keuangan, tile Beranda, SuPer AI. Guard: layout dashboard (lib/rbac pagePermissions IZIN_BUKU_SEMUA). Dependensi: FioriScope, TutupBuku (klien), lib/buku/lihat masaAwal. Main Functions: TutupBukuPage. Side Effects: SELECT status masa.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { witaToday } from "@/lib/beranda";
import { masaAda } from "@/lib/buku/aturan";
import { masaAwal } from "@/lib/buku/lihat";
import TutupBuku from "./TutupBuku";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function TutupBukuPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, hariIni = witaToday(), daftar = masaAda(hariIni), masa = satu(p.masa);
    return <FioriScope><TutupBuku daftar={daftar} awal={{ bagian: satu(p.bagian), masa: daftar.includes(masa) ? masa : await masaAwal(hariIni).catch(() => daftar[0]), akun: satu(p.akun) }} /></FioriScope>;
}
