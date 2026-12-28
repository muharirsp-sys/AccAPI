/*
 * Tujuan: Balasan 500 rute Form Kontrol yang selalu meninggalkan jejak di log server: nama rute dan sebabnya, tanpa isi kiriman (nama toko, nominal, koordinat).
 * Caller: app/api/form-kontrol/**, app/api/upload/form-kontrol/route.ts. Dependensi: ../sebab-galat. Main Functions: galatRute. Side Effects: console.error.
 */
import { NextResponse } from "next/server";
import { sebabGalat } from "../sebab-galat";

export function galatRute(rute: string, e: unknown, isi: Record<string, unknown> = { error: "Internal server error" }, init?: ResponseInit) {
    // Pesan SyntaxError mengutip potongan JSON kiriman, jadi tidak dicatat.
    console.error(`[form-kontrol] ${rute}`, e instanceof SyntaxError ? "kiriman bukan JSON yang utuh" : sebabGalat(e));
    return NextResponse.json(isi, { ...init, status: 500 });
}
