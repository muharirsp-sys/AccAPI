/*
 * Tujuan: Kasus selisih Kasir (P0.4 tahap 3C, owner 22 Des 2026). GET daftar (terbuka semua + selesai terbaru), POST tindak lanjut.
 * Caller: app/(dashboard)/kasus-kasir/KasusKasir.tsx.
 * Dependensi: lib/kasir/kasus-db, lib/kasir/hari (jawabanGalat), lib/rbac (IZIN_KASUS_KASIR), lib/rbac/resolve.
 * Main Functions: GET -> 200 DaftarKasus | 401 | 403. POST { id, aksi: "catatan"|"selesai", alasan } -> 200 { nomor } | 400 INPUT_SALAH |
 *   403 BUKAN_PENANGGUNG_JAWAB | 404 TIDAK_ADA | 409 KASUS_SELESAI.
 * Side Effects: SELECT; POST = INSERT kasir_kasus_event (append-only). TANPA Accurate.
 */
import { NextRequest, NextResponse } from "next/server";
import { IZIN_KASUS_KASIR } from "@/lib/rbac";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { jawabanGalat } from "@/lib/kasir/hari";
import { daftarKasus, tindakKasus, uraiTindakan } from "@/lib/kasir/kasus-db";

export const runtime = "nodejs";

async function gerbang(request: NextRequest) {
    const gate = await resolveRequestPermissions(request);
    if (gate.response) return { response: gate.response };
    if (!IZIN_KASUS_KASIR.some((k) => gate.perms.has(k))) {
        return { response: NextResponse.json({ ok: false, kode: "TIDAK_DIIZINKAN", error: "Akun Anda tidak berhak melihat kasus Kasir." }, { status: 403 }) };
    }
    return { response: null, userId: gate.session.user.id, izin: gate.perms };
}

export async function GET(request: NextRequest) {
    const g = await gerbang(request);
    if (g.response) return g.response;
    try {
        return NextResponse.json(await daftarKasus(g.izin));
    } catch (e) {
        const j = jawabanGalat(e, "[KASIR KASUS GET]");
        return NextResponse.json({ ...j.body, ...(j.http === 500 ? { error: "Daftar kasus gagal dimuat. Coba lagi." } : {}) }, { status: j.http });
    }
}

export async function POST(request: NextRequest) {
    const g = await gerbang(request);
    if (g.response) return g.response;
    try {
        const isian = uraiTindakan(await request.json().catch(() => null));
        return NextResponse.json({ ok: true, ...(await tindakKasus(isian, g.userId, g.izin)) });
    } catch (e) {
        const j = jawabanGalat(e, "[KASIR KASUS POST]");
        return NextResponse.json(j.body, { status: j.http });
    }
}
