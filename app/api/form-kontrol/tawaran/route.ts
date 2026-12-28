/*
 * Tujuan: Langkah Item super kunjungan (owner 28 Des 2026), sesudah Stok dan sebelum hasil kunjungan. POST { salesCode, custCode, principle, date, itemSuper: [{ kodeBarang, ditawarkan, dipesan, alasan, catatan }] }.
 *   Semua saran wajib dijawab; saran dihitung ulang di server. `tertunda` = kiriman antrean ponsel (barang yang bukan lagi saran dilewati).
 * Caller: visit/[custCode]/Kunjungan.tsx, antrean luring (jalur "tawaran"). Daftar sarannya: GET ../item-super/saran.
 * Dependensi: lib/form-kontrol (cakupan), lib/form-kontrol/tulis (tulisItemSuper). Main Functions: POST.
 * Side Effects: upsert tawaran_item_super. Tidak menulis Accurate dan tidak membuat order.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { galatTanggalSalesman, resolveScope } from "@/lib/form-kontrol";
import { divisiSalesSah, sedangMenggantikan } from "@/lib/form-kontrol/scope";
import { tulisItemSuper } from "@/lib/form-kontrol/tulis";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const body = await req.json().catch(() => null) as Record<string, unknown> | null;
        const k = { salesCode: teks(body?.salesCode), custCode: teks(body?.custCode), principle: teks(body?.principle), date: teks(body?.date) };
        if (!body || !k.salesCode || !k.custCode || !k.principle || !/^\d{4}-\d{2}-\d{2}$/.test(k.date)) return NextResponse.json({ kode: "INPUT_TIDAK_VALID", error: "Data kunjungan belum lengkap. Muat ulang halaman." }, { status: 400 });
        const scope = await resolveScope(gate.session);
        if (!await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return NextResponse.json({ kode: "FORBIDDEN", error: "Forbidden" }, { status: 403 });
        const mundur = galatTanggalSalesman(scope, k.date, witaToday());
        if (mundur) return jawabGalat(mundur);
        const hasil = await tulisItemSuper({ ...body, ...k }, { petugas: { id: gate.session.user.id, nama: gate.session.user.name ?? gate.session.user.id }, hariIni: witaToday(),
            pemilik: scope.salesCode === k.salesCode, menggantikan: sedangMenggantikan(scope, k.salesCode) });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        return galatRute("tawaran POST", e);
    }
}
