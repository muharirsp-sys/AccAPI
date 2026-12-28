/*
 * Tujuan: Penutupan harian bertingkat (P0.4 tahap 4B). GET tanpa parameter = daftar hari kerja terakhir; ?jumlah=1 = jumlah pekerjaan akun ini (Beranda);
 *   ?tanggal=YYYY-MM-DD = rincian kelima bagian. POST { tanggal, bagian, aksi, sidik, alasan?, pernyataan?, pengecualian? } = satu tindakan.
 * Caller: app/(dashboard)/tutup-hari/TutupHari.tsx, lib/beranda.ts.
 * Dependensi: lib/kasir/tutup-hari-db, lib/kasir/hari (uraiTanggal, jawabanGalat), lib/rbac (IZIN_TUTUP_HARI), lib/rbac/resolve.
 * Main Functions: GET, POST -> 200 | 400 INPUT_SALAH | 401 | 403 | 409 (HARI_BERJALAN, BELUM_TUNTAS, ANGKA_BERUBAH, MEMBURUK, KEADAAN_BERUBAH) | 502 TIDAK_PASTI.
 * Side Effects: SELECT; POST = INSERT tutup_hari_event, atau kasir_hari_event `buka` saat permintaan Kasir disetujui. TANPA Accurate.
 */
import { NextRequest, NextResponse } from "next/server";
import { IZIN_TUTUP_HARI } from "@/lib/rbac";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { bawaanHari, jawabanGalat, uraiTanggal } from "@/lib/kasir/hari";
import { daftarTutupHari, muatTutupHari, tindakTutupHari, uraiTindakan } from "@/lib/kasir/tutup-hari-db";

export const runtime = "nodejs";

async function gerbang(request: NextRequest) {
    const gate = await resolveRequestPermissions(request);
    if (gate.response) return { response: gate.response };
    if (!IZIN_TUTUP_HARI.some((k) => gate.perms.has(k))) {
        return { response: NextResponse.json({ ok: false, kode: "TIDAK_DIIZINKAN", error: "Akun Anda tidak berhak melihat penutupan hari." }, { status: 403 }) };
    }
    return { response: null, aktor: { id: gate.session.user.id, izin: gate.perms } };
}
const gagal = (e: unknown, label: string, pesan?: string) => {
    const j = jawabanGalat(e, label);
    return NextResponse.json({ ...j.body, ...(j.http === 500 && pesan ? { error: pesan } : {}) }, { status: j.http });
};

export async function GET(request: NextRequest) {
    const g = await gerbang(request);
    if (g.response) return g.response;
    const p = request.nextUrl.searchParams;
    try {
        if (p.has("tanggal")) return NextResponse.json(await muatTutupHari(uraiTanggal(p.get("tanggal"), bawaanHari.sekarang()), g.aktor));
        const d = await daftarTutupHari(g.aktor);
        return NextResponse.json(p.has("jumlah") ? { ok: true, jumlah: d.jumlah } : d);
    } catch (e) {
        return gagal(e, "[TUTUP HARI GET]", "Penutupan hari gagal dimuat. Coba lagi.");
    }
}

export async function POST(request: NextRequest) {
    const g = await gerbang(request);
    if (g.response) return g.response;
    try {
        return NextResponse.json({ ok: true, ...(await tindakTutupHari(uraiTindakan(await request.json().catch(() => null), bawaanHari.sekarang()), g.aktor)) });
    } catch (e) {
        return gagal(e, "[TUTUP HARI POST]");
    }
}
