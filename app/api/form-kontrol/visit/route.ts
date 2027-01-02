/*
 * Tujuan: Rincian satu kunjungan toko untuk layar kunjungan dan order: toko, langkah yang sudah diisi, kredit, nomor telepon toko, dan apakah toko ada di rute tanggal itu.
 * Caller: app/(dashboard)/form-kontrol/visit/[custCode]/{Kunjungan,order/OrderKunjungan}.tsx, app/(dashboard)/form-kontrol/tabs/TabAo.tsx (disiapkan sebelum sinyal hilang).
 * Dependensi: lib/form-kontrol (getVisitDetail, cekRuteKunjungan, resolveScope), ./kredit-toko, ./telepon-db, ./scope, ./gps, izin form_kontrol.view.
 * Main Functions: GET. Side Effects: tidak ada tulisan; hanya membaca basis data.
 */
import { ukurJks } from "@/lib/form-kontrol/pantau";
import { divisiSalesSah, sedangMenggantikan } from "@/lib/form-kontrol/scope";
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { IZIN_LOKASI_BEBAS } from "@/lib/form-kontrol/gps";
import { getVisitDetail, resolveScope, cekRuteKunjungan } from "@/lib/form-kontrol";
import { kreditToko } from "@/lib/form-kontrol/kredit-toko";
import { isKodeNoo } from "@/lib/form-kontrol/noo-aturan";
import { nomorKembaran, teleponToko } from "@/lib/form-kontrol/telepon-db";
import { witaToday } from "@/lib/beranda";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

export async function GET(req: Request) {
    return ukurJks("kunjungan", req, proses);
}

async function proses(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    const session = gate.session;

    try {
        const { searchParams } = new URL(req.url);
        const salesCode = searchParams.get("salesCode") ?? "";
        const custCode  = searchParams.get("custCode") ?? "";
        const principle = searchParams.get("principle") ?? "";
        const date      = searchParams.get("date") ?? witaToday();

        if (!salesCode || !custCode || !principle) {
            return NextResponse.json({ error: "salesCode, custCode and principle are required" }, { status: 400 });
        }
        const scope = await resolveScope(session);
        if (!await divisiSalesSah(scope, salesCode, principle, date)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        const [detail, kredit, telepon] = await Promise.all([getVisitDetail(salesCode, custCode, principle, date), kreditToko(custCode, principle),
            // Nomor telepon toko (owner 29 Des 2026). Gagal dibaca = tidak ditanya di layar; hasil kunjungan memeriksanya lagi.
            isKodeNoo(custCode) ? null : teleponToko({ salesCode, custCode, principle, date }).then(async (t) => (t.sudah ? t : { ...t, sama: await nomorKembaran(custCode).catch(() => null) })).catch(() => null)]);
        if (!detail) return NextResponse.json({ error: "Store not found" }, { status: 404 });
        // FK-MSM3: toko tidak di rute tanggal ini (dan belum punya baris AO) → layar menampilkan penjelasan, bukan wizard check-in.
        const galat = await cekRuteKunjungan({ salesCode, custCode, principle, date, penulis: { pemilik: scope.salesCode === salesCode, hariIni: witaToday() } });
        // Owner 12 Des 2026: akun berizin lokasi_bebas (grup Admin) — layar tidak meminta GPS / radius; server check-in/out yang menegakkan.
        return NextResponse.json({ ...detail, kredit, telepon, bukanRute: galat ? { kode: galat.kode, error: galat.error } : null,
            // Pengganti sementara tidak mencatat tagihan: nota berpindah lewat Incaso (Q1114).
            pengganti: sedangMenggantikan(scope, salesCode),
            lokasiBebas: gate.perms?.has(IZIN_LOKASI_BEBAS) === true,
            // Owner 28 Des 2026: akun Sales tetap di kunjungan ini sampai check-out.
            satuPerSatu: Boolean(scope.salesCode) });
    } catch (e) {
        return galatRute("visit GET", e);
    }
}
