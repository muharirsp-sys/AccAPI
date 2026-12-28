/*
 * Tujuan: PDF label QR aset (owner Q497). ?kode=AST-0001,AST-0002, paling banyak 240 label. Caller: layar Aset. Dependensi: lib/umum/label, lib/umum/dasar, lib/rbac/resolve. Izin: IZIN_UMUM.kelola. Main Functions: GET. Side Effects: hanya SELECT.
 */
import { inArray } from "drizzle-orm";
import { umumAset } from "@/db/schema";
import { db } from "@/lib/db";
import { galat } from "@/lib/hr/rute";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";
import { hakUmum } from "@/lib/umum/dasar";
import { labelAset } from "@/lib/umum/label";

export const runtime = "nodejs";
const MAKS = 240;
export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req);
        if (gate.response) return gate.response;
        if (!hakUmum(gate.perms).kelola) return galat(403, "Label dicetak petugas umum.");
        const url = new URL(req.url), kode = [...new Set((url.searchParams.get("kode") ?? "").split(",").filter((k) => /^AST-\d{4,6}$/.test(k)))];
        if (!kode.length || kode.length > MAKS) return galat(400, kode.length ? `Paling banyak ${MAKS} label sekali cetak.` : "Pilih aset yang dicetak labelnya.");
        const rows = await db.select({ kode: umumAset.kode, nama: umumAset.nama, ket: umumAset.lokasi }).from(umumAset).where(inArray(umumAset.kode, kode)).orderBy(umumAset.kode);
        if (!rows.length) return galat(404, "Asetnya tidak ditemukan.");
        // Alamat tetap aplikasi, supaya label yang ditempel tidak berisi alamat komputer yang mencetaknya.
        const asal = new URL(process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL || url.origin).origin;
        return new Response(new Uint8Array(await labelAset(rows, (k) => `${asal}/saya?bagian=barang&kode=${k}`)), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="Label aset.pdf"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
    } catch (e) { console.error("[umum] label", sebabGalat(e)); return galat(500, "Labelnya gagal disusun. Coba lagi."); }
}
