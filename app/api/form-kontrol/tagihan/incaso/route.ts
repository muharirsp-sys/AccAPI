/*
 * Tujuan: Pembagian Incaso (owner 26 Des 2026) — GET -> { ok, bolehUbah, bagian: Bagian[], batas, akun? }. `batas` = nama Incaso akun ini (null = tidak dibatasi;
 *   yang dibatasi hanya menerima bagiannya dan tidak bisa mengubah). `akun` hanya untuk pemegang users.manage, begitu juga POST { aksi: "akun", userId, incaso|null }. POST { aksi: "simpan", rows: [{ kode, incaso|null }] } atau
 *   { aksi: "ganti_nama", dari, ke } -> { ok, berubah }.
 * Caller: app/(dashboard)/tagihan-kunjungan/{TagihanKunjungan,PembagianIncaso}.tsx.
 * Dependensi: lib/rbac/resolve, lib/rbac (IZIN_TAGIHAN_KUNJUNGAN baca, IZIN_UBAH_FORM_TAGIHAN ubah), lib/form-kontrol/{incaso-db,incaso-akun}.
 * Side Effects: tulis incaso_bagian (+ kontrol_audit_log). Tidak menulis ke Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_TAGIHAN_KUNJUNGAN, IZIN_UBAH_FORM_TAGIHAN } from "@/lib/rbac";
import { batasIncaso, muatAkunIncaso, simpanAkunIncaso } from "@/lib/form-kontrol/incaso-akun";
import { gantiNamaIncaso, muatPembagian, simpanPembagian } from "@/lib/form-kontrol/incaso-db";

const tolak = (status: number, kode: string, error: string) => NextResponse.json({ ok: false, kode, error }, { status });

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!IZIN_TAGIHAN_KUNJUNGAN.some((k) => gate.perms?.has(k))) return tolak(403, "TIDAK_DIIZINKAN", "Akun Anda belum punya izin membuka form tagihan.");
    try {
        const batas = await batasIncaso(gate.session!.user.id, gate.perms);
        const [bagian, akun] = await Promise.all([muatPembagian(), gate.perms?.has("users.manage") ? muatAkunIncaso() : undefined]);
        return NextResponse.json({ ok: true, bolehUbah: !batas && IZIN_UBAH_FORM_TAGIHAN.some((k) => gate.perms?.has(k)), batas: batas?.incaso ?? null,
            bagian: batas ? bagian.filter((b) => b.incaso === batas.incaso) : bagian, akun });
    } catch (e) {
        console.error("[incaso] GET", e);
        return tolak(500, "PEMBAGIAN_GAGAL", "Pembagian Incaso gagal dibaca.");
    }
}

export async function POST(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    const b = await req.json().catch(() => null) as { aksi?: unknown; rows?: unknown; dari?: unknown; ke?: unknown; userId?: unknown; incaso?: unknown } | null;
    // Mengaitkan akun = urusan pengelola user, bukan izin mengubah pembagian.
    if (b?.aksi === "akun" ? !gate.perms?.has("users.manage") : !IZIN_UBAH_FORM_TAGIHAN.some((k) => gate.perms?.has(k)))
        return tolak(403, "TIDAK_DIIZINKAN", b?.aksi === "akun" ? "Mengaitkan akun hanya untuk pengelola user." : "Pembagian Incaso hanya bisa diubah Admin Incaso dan Admin Sales.");
    const oleh = { id: gate.session!.user.id, nama: gate.session!.user.name || gate.session!.user.id }, teks = (x: unknown) => x === null || typeof x === "string";
    try {
        if (await batasIncaso(gate.session!.user.id, gate.perms)) return tolak(403, "TIDAK_DIIZINKAN", "Pembagian Incaso diatur Admin.");
        let hasil: string | { berubah: number };
        if (b?.aksi === "akun" && typeof b.userId === "string" && teks(b.incaso)) {
            hasil = await simpanAkunIncaso(b.userId, (b.incaso as string | null) || null, oleh);
        } else if (b?.aksi === "simpan" && Array.isArray(b.rows) && b.rows.length <= 2000 && b.rows.every((r) => typeof r?.kode === "string" && teks(r.incaso))) hasil = await simpanPembagian(b.rows, oleh);
        else if (b?.aksi === "ganti_nama" && typeof b.dari === "string" && typeof b.ke === "string") hasil = await gantiNamaIncaso(b.dari, b.ke, oleh);
        else return tolak(400, "INPUT_TIDAK_VALID", "Isian pembagian Incaso tidak lengkap.");
        return typeof hasil === "string" ? tolak(409, "BELUM_DISIMPAN", hasil) : NextResponse.json({ ok: true, ...hasil });
    } catch (e) {
        console.error("[incaso] POST", e);
        return tolak(500, "PEMBAGIAN_GAGAL", "Pembagian Incaso gagal disimpan.");
    }
}
