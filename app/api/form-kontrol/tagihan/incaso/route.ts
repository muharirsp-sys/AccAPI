/*
 * Tujuan: Pembagian Incaso (owner 26 Des 2026) — GET -> { ok, bolehUbah, bagian: Bagian[] }. POST { aksi: "simpan", rows: [{ kode, incaso|null }] } atau
 *   { aksi: "ganti_nama", dari, ke } -> { ok, berubah }.
 * Caller: app/(dashboard)/tagihan-kunjungan/{TagihanKunjungan,PembagianIncaso}.tsx.
 * Dependensi: lib/rbac/resolve, lib/rbac (IZIN_TAGIHAN_KUNJUNGAN baca, IZIN_UBAH_FORM_TAGIHAN ubah), lib/form-kontrol/incaso-db.
 * Side Effects: tulis incaso_bagian (+ kontrol_audit_log). Tidak menulis ke Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_TAGIHAN_KUNJUNGAN, IZIN_UBAH_FORM_TAGIHAN } from "@/lib/rbac";
import { gantiNamaIncaso, muatPembagian, simpanPembagian } from "@/lib/form-kontrol/incaso-db";

const tolak = (status: number, kode: string, error: string) => NextResponse.json({ ok: false, kode, error }, { status });

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!IZIN_TAGIHAN_KUNJUNGAN.some((k) => gate.perms?.has(k))) return tolak(403, "TIDAK_DIIZINKAN", "Akun Anda belum punya izin membuka form tagihan.");
    try {
        return NextResponse.json({ ok: true, bolehUbah: IZIN_UBAH_FORM_TAGIHAN.some((k) => gate.perms?.has(k)), bagian: await muatPembagian() });
    } catch (e) {
        console.error("[incaso] GET", e);
        return tolak(500, "PEMBAGIAN_GAGAL", "Pembagian Incaso gagal dibaca.");
    }
}

export async function POST(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!IZIN_UBAH_FORM_TAGIHAN.some((k) => gate.perms?.has(k))) return tolak(403, "TIDAK_DIIZINKAN", "Pembagian Incaso hanya bisa diubah Admin Incaso dan Admin Sales.");
    const b = await req.json().catch(() => null) as { aksi?: unknown; rows?: unknown; dari?: unknown; ke?: unknown } | null;
    const oleh = { id: gate.session!.user.id, nama: gate.session!.user.name || gate.session!.user.id }, teks = (x: unknown) => x === null || typeof x === "string";
    try {
        let hasil: string | { berubah: number };
        if (b?.aksi === "simpan" && Array.isArray(b.rows) && b.rows.length <= 2000 && b.rows.every((r) => typeof r?.kode === "string" && teks(r.incaso))) hasil = await simpanPembagian(b.rows, oleh);
        else if (b?.aksi === "ganti_nama" && typeof b.dari === "string" && typeof b.ke === "string") hasil = await gantiNamaIncaso(b.dari, b.ke, oleh);
        else return tolak(400, "INPUT_TIDAK_VALID", "Isian pembagian Incaso tidak lengkap.");
        return typeof hasil === "string" ? tolak(409, "BELUM_DISIMPAN", hasil) : NextResponse.json({ ok: true, ...hasil });
    } catch (e) {
        console.error("[incaso] POST", e);
        return tolak(500, "PEMBAGIAN_GAGAL", "Pembagian Incaso gagal disimpan.");
    }
}
