import { ukurJks } from "@/lib/form-kontrol/pantau";
import { divisiSalesSah } from "@/lib/form-kontrol/scope";
/*
 * Tujuan: Nota belum lunas toko kunjungan (owner 16 Nov 2026) — GET ?salesCode=&custCode=&principle=[&sumber=sinkron|accurate] -> { ok, nota: NotaToko | null, diForm: fakturId[],
 *   menunggu: { [fakturId]: rupiah } } (P0.4: uang kunjungan lain yang sudah diterima tetapi belum diposting; dasar tagih = sisa − menunggu).
 *   Bawaan = data kita yang sudah dicocokkan dengan Accurate (sumber "data", owner 22 Des 2026); sapuan basi atau ?sumber=accurate = LANGSUNG dari
 *   Accurate (sisa sesudah pelunasan Incaso), cadangan cache bila Accurate tidak terbaca (sumber "sinkron").
 * Caller: app/(dashboard)/form-kontrol/visit/[custCode]/Nota.tsx (panel kunjungan + pertanyaan tagihan di langkah Hasil kunjungan).
 * Dependensi: lib/rbac/resolve (form_kontrol.view), lib/form-kontrol (resolveScope, canAccessSales), lib/form-kontrol/nota-db, lib/beranda witaToday.
 * Side Effects: SELECT cache, GET Accurate (baca-saja) bila perlu. Terpisah dari GET visit supaya kunjungan tetap terbuka cepat bila Accurate lambat.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { bacaNotaToko, fakturDiForm, menungguPostingFaktur } from "@/lib/form-kontrol/nota-db";
import { uangSusulanMenunggu } from "@/lib/form-kontrol/susulan-db";
import { witaToday } from "@/lib/beranda";

export async function GET(req: Request) {
    return ukurJks("nota", req, proses);
}

async function proses(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const q = new URL(req.url).searchParams;
        const salesCode = q.get("salesCode")?.trim() ?? "", custCode = q.get("custCode")?.trim() ?? "", principle = q.get("principle")?.trim() ?? "";
        if (!salesCode || !custCode || !principle) {
            return NextResponse.json({ ok: false, kode: "INPUT_TIDAK_VALID", error: "Data toko belum lengkap. Muat ulang halaman." }, { status: 400 });
        }
        if (!await divisiSalesSah(await resolveScope(gate.session), salesCode, principle)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        // diForm (owner 11 Des 2026): faktur di Form Tagihan salesman hari ini = nota yang dibawa; gagal dibaca = tanpa penanda.
        // Mode luring (owner 12 Des 2026): ?sumber=sinkron = data sinkron saja (tanpa Accurate) untuk disiapkan di ponsel sebelum berangkat;
        // tagih yang dikirim tetap dicocokkan server dengan nota terbaru (ao-control cocokNotaToko).
        const minta = q.get("sumber"), baca = minta === "sinkron" || minta === "accurate" ? minta : undefined;
        const [nota, diForm] = await Promise.all([bacaNotaToko(custCode, principle, witaToday(), { baca }), fakturDiForm(witaToday(), salesCode).catch(() => [])]);
        // P0.4 tiga saldo: kunjungan ini sendiri tidak mengurangi dirinya; gagal dibaca = tanpa angka menunggu (server tetap menjaga saat simpan).
        const menunggu = nota ? await menungguPostingFaktur(new Map(nota.nota.map((n) => [n.id, n.sisa])), witaToday(),
            { salesCode, custCode, principle, date: witaToday() }).catch(() => new Map<number, number>()) : new Map<number, number>();
        // Uang di kunjungan susulan yang belum diperiksa SPV: peringatan saja, dasar tagih tidak dikurangi sebelum disahkan.
        const susulan = nota ? await uangSusulanMenunggu(custCode, principle).catch(() => ({})) : {};
        return NextResponse.json({ ok: true, nota, diForm, menunggu: Object.fromEntries(menunggu), susulan });
    } catch {
        return NextResponse.json({ ok: false, kode: "NOTA_TIDAK_TERBACA", error: "Nota belum lunas toko ini gagal dibaca. Coba lagi sebentar lagi." }, { status: 503 });
    }
}
