/*
 * Tujuan: Tab Tindak Lanjut Form Kontrol: retur menunggu putusan, toko yang perlu ditinjau (kondisi toko), outlet NKA yang perlu tindakan, alasan tidak order yang perlu dicek, dan stok yang tidak masuk akal. POST { id, hasil, catatan } = hasil pemeriksaan stok oleh SPV, SM, atau Admin.
 * Caller: tabs/TabTindakLanjut.tsx. Dependensi: lib/form-kontrol/{retur-db,stok-cek-db,scope}, lib/retur/sisa. Main Functions: GET, POST. Side Effects: POST menulis stok_toko_kunjungan.cek_* + kontrol_audit_log.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope, writeKontrolAudit } from "@/lib/form-kontrol";
import { alasanPerluDicek, daftarRetur, tindakLanjutToko } from "@/lib/form-kontrol/retur-db";
import { periksaStok, stokPerluDicek } from "@/lib/form-kontrol/stok-cek-db";
import { jawabGalat } from "@/lib/order-cabang";
import { tanpaRiwayat } from "@/lib/retur/sisa";
import { witaToday } from "@/lib/beranda";

export async function GET() {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const scope = await resolveScope(gate.session), kode = scope.allowedSalesCodes, hariIni = witaToday();
        const [retur, t, alasan, stok] = await Promise.all([daftarRetur(kode, undefined, hariIni), tindakLanjutToko(kode, hariIni), alasanPerluDicek(kode, hariIni), stokPerluDicek(kode, hariIni)]);
        return NextResponse.json({ retur: scope.salesCode ? retur.map(tanpaRiwayat) : retur, ...t, alasan, stok, bolehCek: !scope.salesCode && gate.perms.has("form_kontrol.submit"), bolehPutus: kode === null && gate.perms.has("form_kontrol.manage") });
    } catch (e) {
        console.error("[tindak-lanjut] gagal membaca", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Daftar tindak lanjut gagal dibaca." }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const body = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session), { id: oleh, name } = gate.session.user, teks = (k: string) => (typeof body?.[k] === "string" ? body[k] : "");
        if (scope.salesCode) return NextResponse.json({ kode: "FORBIDDEN", error: "Stok ini diperiksa SPV." }, { status: 403 });
        const hasil = await periksaStok({ id: teks("id"), hasil: teks("hasil"), catatan: teks("catatan"), oleh, nama: name ?? oleh, kode: scope.allowedSalesCodes });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        await writeKontrolAudit("stok_toko", hasil.id, teks("hasil"), oleh, name ?? null, body);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        console.error("[tindak-lanjut] gagal menyimpan", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Hasil pemeriksaan belum tersimpan. Coba lagi." }, { status: 500 });
    }
}
