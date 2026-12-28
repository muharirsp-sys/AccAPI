/*
 * Tujuan: Rute /pelanggan (P1.6, owner Q10, Q63-Q67): cari toko, riwayat satu toko (`?no=`), yang perlu ditindaklanjuti, kelompok toko, dan hasil peluang (`?lihat=`).
 * Caller: menu Operasional Sales, tautan dari daftar toko. Guard: layout dashboard (lib/rbac pagePermissions IZIN_PEL_SEMUA), API memeriksa ulang dan menyaring divisi.
 * Dependensi: FioriScope, Pelanggan (klien, membaca alamat sendiri supaya tombol Kembali memulihkan pencarian). Main Functions: PelangganPage. Side Effects: tidak ada.
 */
import { Suspense } from "react";
import { FioriScope } from "@/components/fiori/Scope";
import Pelanggan from "./Pelanggan";

export default function PelangganPage() {
    return <FioriScope><Suspense><Pelanggan /></Suspense></FioriScope>;
}
