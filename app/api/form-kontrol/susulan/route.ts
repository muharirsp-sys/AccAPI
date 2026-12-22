/*
 * Tujuan: Kunjungan susulan (owner 23 Des 2026; Q975). GET = daftar (Sales: kirimannya sendiri; SPV/SM/Admin: timnya). POST { id, …kunci, langkah } = ponsel
 *   mengirim kunjungan yang lewat hari atau ditolak server; POST { id, putusan, catatan?, tanpaTagih? } = SPV/SM/Admin mengesahkan atau menolak.
 * Caller: app/(dashboard)/form-kontrol/luring.ts (kirim), ../../(dashboard)/form-kontrol/Susulan.tsx. Dependensi: lib/form-kontrol/{susulan,susulan-db,scope}.
 * Izin: form_kontrol.view (GET), form_kontrol.submit (POST); putusan juga menuntut bolehMenugaskan (SPV, SM, atau cakupan semua), bukan akun Sales.
 * Main Functions: GET, POST. Side Effects: kunjungan_susulan; disahkan = tulisan kunjungan. Tidak menulis Accurate.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { resolveScope } from "@/lib/form-kontrol";
import { bolehMenugaskan, divisiSalesSah } from "@/lib/form-kontrol/scope";
import { periksaSusulan } from "@/lib/form-kontrol/susulan";
import { daftarSusulan, putuskanSusulan, simpanSusulan } from "@/lib/form-kontrol/susulan-db";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";

export async function GET() {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const scope = await resolveScope(gate.session), pemeriksa = bolehMenugaskan(scope);
        return NextResponse.json({ rows: await daftarSusulan(scope.allowedSalesCodes, witaToday(), pemeriksa ? undefined : gate.session.user.id),
            bolehPutus: pemeriksa && gate.perms.has("form_kontrol.submit"), saya: gate.session.user.id });
    } catch (e) {
        console.error("[susulan] gagal membaca", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Kunjungan susulan gagal dibaca." }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const body = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session);
        const oleh = { id: gate.session.user.id, nama: gate.session.user.name ?? gate.session.user.id }, hariIni = witaToday();
        if (!body) return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Isian tidak terbaca." });
        if (body.putusan !== undefined) {
            if ((body.putusan !== "disahkan" && body.putusan !== "ditolak") || typeof body.id !== "string") return jawabGalat({ status: 400, kode: "INPUT_TIDAK_VALID", error: "Putusan tidak dikenal." });
            if (!bolehMenugaskan(scope)) return jawabGalat({ status: 403, kode: "FORBIDDEN", error: "Kunjungan susulan diperiksa SPV, SM, atau Admin." });
            const h = await putuskanSusulan({ id: body.id, putusan: body.putusan, catatan: typeof body.catatan === "string" ? body.catatan.slice(0, 300) : null, tanpaTagih: body.tanpaTagih === true },
                { kode: scope.allowedSalesCodes, oleh, hariIni, cookie: req.headers.get("cookie") });
            return "galat" in h ? jawabGalat(h.galat) : NextResponse.json({ success: true, ...h });
        }
        const cek = periksaSusulan(body, hariIni, new Date());
        if ("error" in cek) return jawabGalat({ status: cek.kode === "INPUT_TIDAK_VALID" ? 400 : 409, kode: cek.kode, error: cek.error });
        // Hak dinilai pada TANGGAL kunjungan: pengganti sementara hanya untuk hari penugasannya.
        if (!await divisiSalesSah(scope, cek.isi.salesCode, cek.isi.principle, cek.isi.date)) return jawabGalat({ status: 403, kode: "FORBIDDEN", error: "Akun Anda tidak berhak atas rute Sales ini pada tanggal itu." });
        const h = await simpanSusulan(cek.isi, oleh);
        return "galat" in h ? jawabGalat(h.galat) : NextResponse.json({ success: true, id: h.id });
    } catch (e) {
        console.error("[susulan] gagal menyimpan", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "Kunjungan susulan belum tersimpan." }, { status: 500 });
    }
}
