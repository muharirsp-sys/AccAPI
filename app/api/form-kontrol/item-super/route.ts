/*
 * Tujuan: Item Super Form Kontrol (owner 13 Nov 2026; 22 Des 2026 dihitung dari faktur Accurate) — GET ringkasan + keadaan hitungan, atau daftar
 *   satu principal; POST = hitung ulang sekarang di latar (jadwal malam tetap berjalan sendiri).
 * Caller: app/(dashboard)/form-kontrol/tabs/TabItemSuper.tsx.
 * Dependensi: lib/form-kontrol/item-super-db, lib/rbac/resolve (form_kontrol.view / form_kontrol.manage), writeKontrolAudit.
 * Side Effects: POST menulis kontrol_audit_log lalu, di latar, omzet_barang_hari + item_super. Tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { writeKontrolAudit } from "@/lib/form-kontrol";
import { daftarItemSuper, hitungUlangItemSuper, ringkasanItemSuper, statusHitung } from "@/lib/form-kontrol/item-super-db";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const principle = new URL(req.url).searchParams.get("principle")?.trim();
        if (principle) return NextResponse.json({ rows: await daftarItemSuper(principle) });
        const [ringkasan, status] = await Promise.all([ringkasanItemSuper(), statusHitung()]);
        return NextResponse.json({ ringkasan, status });
    } catch (e) {
        return galatRute("item-super GET", e, { error: "Data item super belum berhasil dimuat." });
    }
}

export async function POST() {
    const gate = await requirePermissionH("form_kontrol.manage");
    if (gate.response) return gate.response;
    try {
        const s = await statusHitung();
        if (s.kerja?.berjalan) return NextResponse.json({ kode: "SEDANG_BERJALAN", error: "Hitungan sedang berjalan. Tunggu sampai selesai." }, { status: 409 });
        await writeKontrolAudit("item_super", s.periode, "hitung_ulang", gate.session.user.id, gate.session.user.name ?? null, { periode: s.periode });
        void hitungUlangItemSuper(gate.session.user.id);
        return NextResponse.json({ success: true, periode: s.periode }, { status: 202 });
    } catch (e) {
        return galatRute("item-super POST", e, { error: "Hitungan belum bisa dimulai. Coba lagi." });
    }
}
