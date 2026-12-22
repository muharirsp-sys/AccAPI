/*
 * Tujuan: Laporan Enigma — layar Laporan Harian (riwayat, unduh pratinjau) dan jalur robot laptop owner (ambil Excel siap unggah,
 *   laporkan hasil unggah). Portal menolak alamat VPS sejak 18 Des 2026, jadi unggah dari server (POST sesi) tidak lagi ada tombolnya.
 * Caller: app/(dashboard)/laporan-harian/KirimPrincipal.tsx (kode "enigma"); scripts/robot-enigma/enigma.mjs (Bearer token robot).
 * Dependensi: requirePermission (laporan_harian.view / .send), lib/enigma/jalankan, tokenRobotSah (satu token robot untuk laptop owner).
 * Main Functions: GET (sesi: ?pratinjau=YYYY-MM-DD → xlsx, tanpa parameter → riwayat; robot: ?tanggal=YYYY-MM-DD → xlsx),
 *   POST (robot: hasil putaran → catat + email admin; sesi: { tanggal, confirm: true } → unggah portal dari server).
 * Side Effects: GET baca Accurate; POST robot tulis data/enigma/log.jsonl + email admin; POST sesi unggah ke enigma.enesis.com.
 */
import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac/resolve";
import { catatRobotEnigma, jalankanEnigma, riwayatEnigma } from "@/lib/enigma/jalankan";
import { tokenRobotSah } from "@/lib/unitama/jalankan";

export const runtime = "nodejs";
export const maxDuration = 1800;

const tolak = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

export async function GET(req: NextRequest) {
    const auth = req.headers.get("authorization");
    if (auth) return (await tokenRobotSah(auth)) ? excel(req.nextUrl.searchParams.get("tanggal") ?? "", "") : tolak();
    const gate = await requirePermission(req, "laporan_harian.view");
    if (gate.response) return gate.response;
    const tanggal = req.nextUrl.searchParams.get("pratinjau");
    return tanggal ? excel(tanggal, "PRATINJAU_") : NextResponse.json({ riwayat: await riwayatEnigma() });
}

async function excel(tanggal: string, awalan: string) {
    try {
        const hasil = await jalankanEnigma({ tanggal, kirim: false, sumber: "manual" });
        if (!hasil.xlsx) return NextResponse.json(hasil, { status: 502 });
        return new NextResponse(new Uint8Array(hasil.xlsx), { headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="${awalan}ENIGMA_${tanggal.replaceAll("-", "")}.xlsx"`,
            "X-Enigma-Baris": [hasil.baris?.sales, hasil.baris?.faktur, hasil.baris?.retur].join("/"),
            // potong SEBELUM dikodekan: memotong "%XX" membuat decodeURIComponent robot gagal
            "X-Enigma-Galat": encodeURIComponent(hasil.galat.join(" | ").slice(0, 600)),
            "X-Enigma-Peringatan": encodeURIComponent(hasil.peringatan.join(" | ").slice(0, 2000)),
        } });
    } catch (e) {
        return NextResponse.json({ status: "gagal", galat: [(e as Error).message] }, { status: 409 });
    }
}

export async function POST(req: NextRequest) {
    const auth = req.headers.get("authorization");
    if (auth) {
        if (!(await tokenRobotSah(auth))) return tolak();
        try {
            return NextResponse.json(await catatRobotEnigma(await req.json()));
        } catch (e) {
            return NextResponse.json({ status: "gagal", galat: [(e as Error).message] }, { status: 400 });
        }
    }
    const gate = await requirePermission(req, "laporan_harian.send");
    if (gate.response) return gate.response;
    const body = await req.json().catch(() => ({})) as { tanggal?: unknown; confirm?: unknown };
    if (body.confirm !== true || typeof body.tanggal !== "string") {
        return NextResponse.json({ status: "gagal", galat: ["Konfirmasi wajib: { tanggal: 'YYYY-MM-DD', confirm: true }"], peringatan: [] }, { status: 400 });
    }
    try {
        const hasil = await jalankanEnigma({ tanggal: body.tanggal, kirim: true, sumber: "manual" });
        return NextResponse.json(hasil, { status: hasil.status === "terkirim" ? 200 : 502 });
    } catch (e) {
        return NextResponse.json({ status: "gagal", galat: [(e as Error).message], peringatan: [] }, { status: 409 });
    }
}
