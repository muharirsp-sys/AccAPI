/*
 * Tujuan: Tab Tindak Lanjut Form Kontrol: retur menunggu putusan, toko yang perlu ditinjau (kondisi toko), outlet NKA yang perlu tindakan, dan alasan tidak order yang perlu dicek. Baca saja.
 * Caller: tabs/TabTindakLanjut.tsx. Dependensi: lib/form-kontrol/retur-db, lib/form-kontrol/scope. Main Functions: GET. Side Effects: tidak ada.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { alasanPerluDicek, daftarRetur, tindakLanjutToko } from "@/lib/form-kontrol/retur-db";
import { witaToday } from "@/lib/beranda";

export async function GET() {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const scope = await resolveScope(gate.session), kode = scope.allowedSalesCodes, hariIni = witaToday();
        const [retur, t, alasan] = await Promise.all([daftarRetur(kode, undefined, hariIni), tindakLanjutToko(kode, hariIni), alasanPerluDicek(kode, hariIni)]);
        return NextResponse.json({ retur, ...t, alasan, bolehPutus: kode === null && gate.perms.has("form_kontrol.manage") });
    } catch (e) {
        console.error("[tindak-lanjut] gagal membaca", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Daftar tindak lanjut gagal dibaca." }, { status: 500 });
    }
}
