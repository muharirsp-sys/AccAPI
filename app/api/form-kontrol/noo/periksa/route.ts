/*
 * Tujuan: Mencari toko yang sama sebelum Sales mengisi KTP (owner 29 Des 2026): "kamu validasi apakah tidak ada toko yang sama, jika ada, langsung berikan tokonya ke
 *   sales". Pelanggan semua divisi + pengajuan yang masih berjalan. POST karena isiannya memuat nomor HP (tidak boleh di alamat URL).
 * Caller: app/(dashboard)/form-kontrol/tabs/NooFormulir.tsx.
 * Dependensi: lib/toko-baru/{accurate,cek}, lib/form-kontrol/{noo-aturan,scope}, lib/order-cabang. Main Functions: POST { salesCode, namaToko, alamat, kota, noHp, lat, lng, akurasi }.
 * Side Effects: tidak ada; hanya membaca.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { galatRute } from "@/lib/form-kontrol/galat-rute";
import { ISIAN_TOKO, galatIsianNoo, normalHp } from "@/lib/form-kontrol/noo-aturan";
import { resolveScope } from "@/lib/form-kontrol/scope";
import { cakupanCabang, jawabGalat } from "@/lib/order-cabang";
import { bukaAccurate } from "@/lib/toko-baru/accurate";
import { cariTokoSama } from "@/lib/toko-baru/cek";

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const b = (await req.json().catch(() => null)) as Record<string, unknown> | null, { galat } = galatIsianNoo((k) => b?.[k]), pertama = ISIAN_TOKO.find((k) => galat[k]);
        if (pertama) return jawabGalat({ status: 400, ...galat[pertama]! });
        const scope = await resolveScope(gate.session), salesCode = String(b?.salesCode ?? "");
        if (!salesCode || scope.salesCode !== salesCode) return jawabGalat({ status: 403, kode: "BUKAN_PEMILIK", error: "Toko baru hanya bisa diajukan Sales dari akunnya sendiri." });
        const c = await cakupanCabang(String(gate.session.user.id), gate.perms!);
        if ("galat" in c) return jawabGalat(c.galat);
        if (c.cakupan.semua) return jawabGalat({ status: 403, kode: "CABANG_TIDAK_DIKETAHUI", error: "Toko baru hanya bisa diajukan dari akun Sales yang punya divisi." });
        const acc = await bukaAccurate().catch(() => null), teks = (k: string) => String(b?.[k] ?? "").replace(/\s+/g, " ").trim();
        const sama = await cariTokoSama({ nama: teks("namaToko"), alamat: teks("alamat"), lat: Number(b?.lat), lng: Number(b?.lng), hp: normalHp(b?.noHp), branchId: c.cakupan.branchId, salesCode }, typeof acc === "string" ? null : acc);
        return NextResponse.json({ ok: true, ...sama }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (e) {
        return galatRute("noo/periksa POST", e, { ok: false, error: "Internal server error" });
    }
}
