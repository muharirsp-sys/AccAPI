/*
 * Tujuan: Penjelasan SuPer AI. POST { jenis: "saran", salesCode, custCode, principle, date } (Sales, stok sudah tersimpan), { jenis: "keberatan", keberatan, …kunjungan } (cara bicara saat toko keberatan), atau { jenis: "diagnosis", salesCode } (SPV ke atas).
 *   Fakta dihitung ulang di server; isi dari klien tidak pernah diteruskan ke AI.
 * Caller: app/(dashboard)/form-kontrol/SuperAi.tsx. Dependensi: lib/super-ai/{jelaskan,akun}, lib/keberatan/aturan, lib/form-kontrol/{scope,stok-db}, lib/kpi-sales-db. Main Functions: POST.
 * Side Effects: HTTPS ke Ariaseta dan satu catatan token (lib/super-ai/penyedia).
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { canAccessSales, resolveScope } from "@/lib/form-kontrol";
import { bolehMenugaskan, divisiSalesSah } from "@/lib/form-kontrol/scope";
import { bacaBarangStok } from "@/lib/form-kontrol/stok-db";
import { kinerjaSales, rincianSales } from "@/lib/kpi-sales-db";
import { keberatanSah } from "@/lib/keberatan/aturan";
import { faktaDiagnosis, faktaKeberatan, faktaSaran, jelaskan } from "@/lib/super-ai/jelaskan";
import { peranAkun } from "@/lib/super-ai/akun";
import { sebabGalat } from "@/lib/sebab-galat";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const tolak = (status: number, kode: string, error: string) => NextResponse.json({ kode, error }, { status });
export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const b = await req.json().catch(() => null) as Record<string, unknown> | null, scope = await resolveScope(gate.session), pemakai = { id: gate.session.user.id, peran: await peranAkun(gate.session.user) }, salesCode = teks(b?.salesCode), hariIni = witaToday();
        if (b?.jenis === "saran" || b?.jenis === "keberatan") {
            const k = { salesCode, custCode: teks(b.custCode), principle: teks(b.principle), date: teks(b.date) };
            if (!k.salesCode || !k.custCode || !k.principle || !/^\d{4}-\d{2}-\d{2}$/.test(k.date)) return tolak(400, "INPUT_TIDAK_VALID", "Data kunjungan belum lengkap. Muat ulang halaman.");
            if (!await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return tolak(403, "FORBIDDEN", "Forbidden");
            if (b.jenis === "keberatan" && !keberatanSah(b.keberatan)) return tolak(400, "INPUT_TIDAK_VALID", "Pilih dulu yang dikatakan toko.");
            const d = await bacaBarangStok(k), f = keberatanSah(b.keberatan) && b.jenis === "keberatan" ? faktaKeberatan(b.keberatan, d.barang, d.berikutnya.hari) : faktaSaran(d.barang, d.berikutnya.hari);
            return f ? NextResponse.json(await jelaskan(f, { fitur: "saran", keahlian: "saran_order", pemakai })) : tolak(409, "STOK_BELUM_ADA", "Simpan stok toko dulu.");
        }
        if (b?.jenis === "diagnosis") {
            if (!bolehMenugaskan(scope) || !salesCode || !canAccessSales(scope, salesCode)) return tolak(403, "FORBIDDEN", "Forbidden");
            const k = await kinerjaSales([salesCode], hariIni), baris = k.baris[0];
            if (!baris) return tolak(404, "TIDAK_ADA", "Sales ini belum punya data bulan ini.");
            return NextResponse.json(await jelaskan(faktaDiagnosis(baris, (await rincianSales(baris, null, hariIni, k.fakturTanpaRincian)).temuan), { fitur: "diagnosis", keahlian: "kinerja", pemakai }));
        }
        return tolak(400, "INPUT_TIDAK_VALID", "Jenis penjelasan tidak dikenal.");
    } catch (e) {
        console.error("[super-ai] gagal", sebabGalat(e));
        return tolak(500, "GAGAL", "Penjelasan belum bisa dibuat. Coba lagi.");
    }
}
