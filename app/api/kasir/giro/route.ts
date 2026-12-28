/*
 * Tujuan: Daftar giro (P0.4 tahap 4A, owner 22 Des 2026): GET semua lembar, POST tandai disetor / cair / ditolak / batal.
 * Caller: app/(dashboard)/giro/Giro.tsx.
 * Dependensi: lib/kasir/giro-db, lib/kasir/hari (jawabanGalat), lib/rbac (IZIN_KASUS_KASIR), lib/rbac/resolve.
 * Main Functions: GET -> 200 DaftarGiro | 401 | 403. POST { kunci, aksi, tanggal, bank, alasan, dasar } -> 200 { kasus } | 400 INPUT_SALAH |
 *   403 TIDAK_DIIZINKAN | 404 TIDAK_ADA | 409 STATUS_BERUBAH, AKSI_TIDAK_SAH | 503 SESI_SINKRON.
 * Side Effects: SELECT; POST = INSERT giro_event, kasir_kasus(_event) (append-only). TANPA Accurate.
 */
import { NextRequest, NextResponse } from "next/server";
import { IZIN_KASUS_KASIR } from "@/lib/rbac";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { daftarGiro, tandaiGiro, uraiTandai } from "@/lib/kasir/giro-db";
import { jawabanGalat } from "@/lib/kasir/hari";

export const runtime = "nodejs";

async function gerbang(request: NextRequest) {
    const gate = await resolveRequestPermissions(request);
    if (gate.response) return { response: gate.response };
    if (!IZIN_KASUS_KASIR.some((k) => gate.perms.has(k))) {
        return { response: NextResponse.json({ ok: false, kode: "TIDAK_DIIZINKAN", error: "Akun Anda tidak berhak melihat daftar giro." }, { status: 403 }) };
    }
    return { response: null, userId: gate.session.user.id, izin: gate.perms };
}

export async function GET(request: NextRequest) {
    const g = await gerbang(request);
    if (g.response) return g.response;
    try {
        return NextResponse.json(await daftarGiro(g.izin));
    } catch (e) {
        const j = jawabanGalat(e, "[KASIR GIRO GET]");
        return NextResponse.json({ ...j.body, ...(j.http === 500 ? { error: "Daftar giro gagal dimuat. Coba lagi." } : {}) }, { status: j.http });
    }
}

export async function POST(request: NextRequest) {
    const g = await gerbang(request);
    if (g.response) return g.response;
    try {
        const isian = uraiTandai(await request.json().catch(() => null), new Date());
        return NextResponse.json({ ok: true, ...(await tandaiGiro(isian, g.userId, g.izin)) });
    } catch (e) {
        const j = jawabanGalat(e, "[KASIR GIRO POST]");
        return NextResponse.json(j.body, { status: j.http });
    }
}
