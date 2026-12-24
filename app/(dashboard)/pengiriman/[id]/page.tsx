/*
 * Tujuan: Rute /pengiriman/<id>: satu perjalanan dari susunan muatan sampai ditutup (owner Q174-Q190). Guard: layout dashboard (IZIN_PENGIRIMAN), API memeriksa ulang.
 * Caller: ../Pengiriman, ../Serah, /retur. Dependensi: FioriScope, Rincian (klien). Main Functions: PerjalananPage. Side Effects: tidak ada.
 */
import { notFound } from "next/navigation";
import { FioriScope } from "@/components/fiori/Scope";
import Rincian from "./Rincian";

export default async function PerjalananPage({ params }: { params: Promise<{ id: string }> }) {
    const id = Number((await params).id);
    if (!Number.isSafeInteger(id) || id <= 0) notFound();
    return <FioriScope><Rincian id={id} /></FioriScope>;
}
