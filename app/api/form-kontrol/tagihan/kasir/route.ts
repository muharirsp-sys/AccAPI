/*
 * Tujuan: Cocok Kasir (owner 11 Des 2026) — GET ?tanggal -> { ok, tanggal, rows } per orang: tertagih lapangan (Form Kontrol, per cara bayar)
 *   vs setoran Kasir (revisi terakhir), selisih + status. Baca-saja; aturan klop/Tutup hari Kasir tidak disentuh.
 *   Akun yang dikaitkan ke Incaso hanya menerima orang yang salesnya ia pegang; angkanya tetap utuh per orang karena setoran tidak terbagi per nota.
 * Caller: app/(dashboard)/tagihan-kunjungan/CocokKasir.tsx.
 * Dependensi: lib/rbac/resolve, lib/rbac (IZIN_TAGIHAN_KUNJUNGAN), lib/form-kontrol/nota-db (cocokKasirHari), lib/beranda witaToday.
 * Side Effects: SELECT saja.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_TAGIHAN_KUNJUNGAN } from "@/lib/rbac";
import { cocokKasirHari } from "@/lib/form-kontrol/nota-db";
import { batasIncaso } from "@/lib/form-kontrol/incaso-akun";
import { witaToday } from "@/lib/beranda";

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!IZIN_TAGIHAN_KUNJUNGAN.some((k) => gate.perms?.has(k))) {
        return NextResponse.json({ ok: false, kode: "TIDAK_DIIZINKAN", error: "Akun Anda belum punya izin membuka cocok kasir." }, { status: 403 });
    }
    const tanggal = new URL(req.url).searchParams.get("tanggal")?.trim() || witaToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return NextResponse.json({ ok: false, kode: "INPUT_TIDAK_VALID", error: "Tanggal tidak terbaca. Pilih lagi tanggalnya." }, { status: 400 });
    try {
        const batas = await batasIncaso(gate.session!.user.id, gate.perms), rows = await cocokKasirHari(tanggal);
        return NextResponse.json({ ok: true, tanggal, rows: batas ? rows.filter((r) => r.kode.some((k) => batas.milik(null, k))) : rows });
    } catch (e) {
        console.error("[cocok-kasir] GET", e);
        return NextResponse.json({ ok: false, kode: "KASIR_GAGAL", error: "Data cocok kasir gagal dibaca." }, { status: 500 });
    }
}
