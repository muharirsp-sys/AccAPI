/*
 * Tujuan: Satu toko dari kodenya, juga bila baru terdaftar di divisi lain (owner 29 Des 2026: "sales sisa ketik kodenya di kunjungan luar rute").
 * Caller: app/(dashboard)/form-kontrol/tabs/LuarRute.tsx.
 * Dependensi: lib/toko-baru/daftar (bacaTokoLain), lib/order-cabang. Main Functions: GET ?kode=. Side Effects: tidak ada; hanya membaca.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { galatRute } from "@/lib/form-kontrol/galat-rute";
import { cakupanCabang, jawabGalat } from "@/lib/order-cabang";
import { bacaTokoLain } from "@/lib/toko-baru/daftar";

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const kode = (new URL(req.url).searchParams.get("kode") ?? "").trim().toUpperCase();
        if (!/^C-[A-Z0-9]{2,20}(-[A-Z0-9 ]{1,20})?$/.test(kode)) return jawabGalat({ status: 400, kode: "KODE_TIDAK_SAH", error: "Tulis kode toko lengkap, misalnya C-ABC001." });
        const c = await cakupanCabang(String(gate.session.user.id), gate.perms!, true);
        if ("galat" in c) return jawabGalat(c.galat);
        if (c.cakupan.semua) return jawabGalat({ status: 403, kode: "CABANG_TIDAK_DIKETAHUI", error: "Hanya untuk akun Sales yang punya divisi." });
        const toko = await bacaTokoLain(kode, c.cakupan.branchId);
        if (!toko) return jawabGalat({ status: 404, kode: "TOKO_TIDAK_DITEMUKAN", error: `${kode} tidak ada di divisi mana pun, atau sudah tidak aktif. Periksa kodenya, atau ajukan lewat Toko Baru.` });
        return NextResponse.json({ ok: true, toko }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (e) {
        return galatRute("luar-rute/toko GET", e, { ok: false, error: "Internal server error" });
    }
}
