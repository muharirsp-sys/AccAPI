/*
 * Tujuan: Langkah Stok kunjungan (owner 22 Des 2026; Q1115–Q1121). GET ?salesCode&custCode&principle&date = barang yang diperiksa + bahan saran.
 *   POST { …kunci, stok: [{ kode, stok }], lewat? } = stok tersimpan SEBELUM hasil kunjungan; `lewat` = jalur singkat beralasan.
 * Caller: visit/[custCode]/StokSaran.tsx, antrean luring (jalur "stok"), order/OrderKunjungan.tsx.
 * Dependensi: lib/form-kontrol (cakupan), lib/form-kontrol/stok-db, lib/form-kontrol/saran-stok.
 * Main Functions: GET, POST. Side Effects: POST menulis stok_toko_kunjungan + ao_control_daily. Tidak menulis Accurate.
 */
import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { galatTanggalSalesman, resolveScope } from "@/lib/form-kontrol";
import { divisiSalesSah } from "@/lib/form-kontrol/scope";
import { bacaBarangStok, simpanStokKunjungan } from "@/lib/form-kontrol/stok-db";
import { KODE_STOK_LEWAT } from "@/lib/form-kontrol/saran-stok";
import { jawabGalat } from "@/lib/order-cabang";
import { witaToday } from "@/lib/beranda";

const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const kunci = (f: (k: string) => unknown) => ({ salesCode: teks(f("salesCode")), custCode: teks(f("custCode")), principle: teks(f("principle")), date: teks(f("date")) });
const sah = (k: ReturnType<typeof kunci>) => Boolean(k.salesCode && k.custCode && k.principle && /^\d{4}-\d{2}-\d{2}$/.test(k.date));
const tolak = (status: number, kode: string, error: string) => NextResponse.json({ kode, error }, { status });

export async function GET(req: Request) {
    const gate = await requirePermissionH("form_kontrol.view");
    if (gate.response) return gate.response;
    try {
        const p = new URL(req.url).searchParams, k = kunci((x) => p.get(x));
        if (!sah(k)) return tolak(400, "INPUT_TIDAK_VALID", "Data kunjungan belum lengkap. Muat ulang halaman.");
        if (!await divisiSalesSah(await resolveScope(gate.session), k.salesCode, k.principle, k.date)) return tolak(403, "FORBIDDEN", "Forbidden");
        return NextResponse.json(await bacaBarangStok(k));
    } catch (e) {
        console.error("[kunjungan-stok] gagal membaca", e instanceof Error ? e.message : e);
        return tolak(500, "STOK_GAGAL_DIBACA", "Daftar barang toko gagal dibaca. Coba lagi.");
    }
}

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;
    try {
        const body = await req.json().catch(() => null) as Record<string, unknown> | null, k = kunci((x) => body?.[x]);
        if (!body || !sah(k)) return tolak(400, "INPUT_TIDAK_VALID", "Data kunjungan belum lengkap. Muat ulang halaman.");
        const scope = await resolveScope(gate.session);
        if (!await divisiSalesSah(scope, k.salesCode, k.principle, k.date)) return tolak(403, "FORBIDDEN", "Forbidden");
        const mundur = galatTanggalSalesman(scope, k.date, witaToday());
        if (mundur) return jawabGalat(mundur);
        const lewat = teks(body.lewat) || null;
        if (lewat && !KODE_STOK_LEWAT.includes(lewat)) return tolak(400, "INPUT_TIDAK_VALID", "Alasan melewati stok tidak dikenal.");
        const isi = new Map<string, number>();
        for (const x of (Array.isArray(body.stok) ? body.stok : []) as Record<string, unknown>[]) {
            const kode = teks(x?.kode), n = x?.stok;
            if (!kode || typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 10_000_000 || isi.has(kode) || isi.size >= 400) {
                return tolak(400, "STOK_TIDAK_VALID", `Stok ${kode || "barang"} harus angka bulat 0 atau lebih.`);
            }
            isi.set(kode, n);
        }
        const hasil = await simpanStokKunjungan({ ...k, isi: lewat ? new Map() : isi, lewat, oleh: gate.session.user.id,
            penulis: { pemilik: scope.salesCode === k.salesCode, hariIni: witaToday() } });
        if ("galat" in hasil) return jawabGalat(hasil.galat);
        return NextResponse.json({ success: true, id: hasil.id });
    } catch (e) {
        console.error("[kunjungan-stok] gagal menyimpan", e instanceof Error ? e.message : e);
        return tolak(500, "STOK_GAGAL_DISIMPAN", "Stok belum tersimpan. Coba lagi.");
    }
}
