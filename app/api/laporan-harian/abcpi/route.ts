/*
 * Tujuan: Laporan ABCPI dari layar Laporan Harian — riwayat putaran, unduh pratinjau (tanpa kirim), kirim manual (closing akhir bulan
 *   atau kirim ulang). Tarik data Accurate saat itu juga.
 * Caller: app/(dashboard)/laporan-harian/AbcpiKirim.tsx.
 * Dependensi: requirePermission (laporan_harian.view / .send), lib/abcpi/jalankan.
 * Main Functions: GET (?pratinjau=YYYY-MM-DD → xlsx; tanpa parameter → riwayat + akun SIAPI tanpa password),
 *   POST { tanggal, confirm: true, hanyaSiapi? } → unggah SIAPI + email; POST { aksi: "akun", username, password } → uji login SIAPI, simpan.
 * Side Effects: GET baca Accurate; POST hapus + simpan data periode di SIAPI, email penerima ABCPI dan admin, arsip data/abcpi;
 *   akun → data/abcpi/siapi-akun.json (password terenkripsi).
 */
import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac/resolve";
import { infoAkunSiapi, jalankanAbcpi, riwayatAbcpi, simpanAkunSiapi } from "@/lib/abcpi/jalankan";

export const runtime = "nodejs";
export const maxDuration = 900;

export async function GET(req: NextRequest) {
    const gate = await requirePermission(req, "laporan_harian.view");
    if (gate.response) return gate.response;
    const tanggal = req.nextUrl.searchParams.get("pratinjau");
    if (!tanggal) return NextResponse.json({ riwayat: await riwayatAbcpi(), akunSiapi: await infoAkunSiapi() });
    try {
        const hasil = await jalankanAbcpi({ tanggal, kirim: false, sumber: "manual" });
        if (!hasil.xlsx) return NextResponse.json(hasil, { status: 502 });
        return new NextResponse(new Uint8Array(hasil.xlsx), { headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="PRATINJAU_ABCPI_SP_${tanggal.replaceAll("-", "")}.xlsx"`,
            "X-Abcpi-Galat": encodeURIComponent(hasil.galat.join(" | ")).slice(0, 2000),
        } });
    } catch (e) {
        return NextResponse.json({ status: "gagal", galat: [(e as Error).message] }, { status: 409 });
    }
}

export async function POST(req: NextRequest) {
    const gate = await requirePermission(req, "laporan_harian.send");
    if (gate.response) return gate.response;
    const body = await req.json().catch(() => ({})) as { tanggal?: unknown; confirm?: unknown; hanyaSiapi?: unknown; aksi?: unknown; username?: unknown; password?: unknown };
    if (body.aksi === "akun") {
        try {
            return NextResponse.json({ akunSiapi: await simpanAkunSiapi({ username: String(body.username ?? ""), password: String(body.password ?? "") }, String(gate.session?.user?.name || gate.session?.user?.email || "")) });
        } catch (e) {
            return NextResponse.json({ galat: (e as Error).message }, { status: 400 });
        }
    }
    if (body.confirm !== true || typeof body.tanggal !== "string") {
        return NextResponse.json({ status: "gagal", galat: ["Pengiriman belum dikonfirmasi. Pilih tanggal lalu kirim lagi."] }, { status: 400 });
    }
    try {
        const hasil = await jalankanAbcpi({ tanggal: body.tanggal, kirim: true, sumber: "manual", hanyaSiapi: body.hanyaSiapi === true });
        return NextResponse.json(hasil, { status: hasil.status === "terkirim" ? 200 : 502 });
    } catch (e) {
        return NextResponse.json({ status: "gagal", galat: [(e as Error).message] }, { status: 409 });
    }
}
