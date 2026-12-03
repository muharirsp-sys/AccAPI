/*
 * Tujuan: Laporan Unitama (lapdis) — layar Laporan Harian (riwayat + unduh pratinjau) dan jalur robot laptop owner (ambil Excel
 *   siap unggah, laporkan hasil unggah). Server tidak mengunggah: lapdis mewajibkan sertifikat klien yang ada di laptop.
 * Caller: app/(dashboard)/laporan-harian/KirimPrincipal.tsx (kode "unitama"); scripts/robot-lapdis/unitama.mjs (Bearer token robot).
 * Dependensi: requirePermission (laporan_harian.view), lib/unitama/jalankan.
 * Main Functions: GET (sesi: tanpa parameter → riwayat, ?pratinjau=YYYY-MM-DD → xlsx; robot: ?tanggal=YYYY-MM-DD → xlsx),
 *   POST (robot) { tanggal, status, baris, dpp, portal, galat, peringatan } → catat + email admin.
 * Side Effects: GET baca Accurate; POST tulis data/unitama/log.jsonl dan kirim email admin.
 */
import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac/resolve";
import { catatUnitama, riwayatUnitama, susunUnitama, tokenRobotSah } from "@/lib/unitama/jalankan";

export const runtime = "nodejs";
export const maxDuration = 1800;

const tolak = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

async function excel(tanggal: string, awalan: string) {
    try {
        const h = await susunUnitama(tanggal);
        return new NextResponse(new Uint8Array(h.xlsx), { headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="${awalan}Laporan Unitama Sari Mas ${tanggal.split("-").reverse().join("-")}.xlsx"`,
            "X-Unitama-Baris": String(h.baris), "X-Unitama-Dpp": String(h.dpp),
            "X-Unitama-Dokumen": `${h.dokumen.faktur}/${h.dokumen.retur}`,
            // potong SEBELUM dikodekan: memotong "%XX" membuat decodeURIComponent robot gagal
            "X-Unitama-Galat": encodeURIComponent(h.galat.join(" | ").slice(0, 600)),
        } });
    } catch (e) {
        return NextResponse.json({ status: "gagal", galat: [(e as Error).message] }, { status: 409 });
    }
}

export async function GET(req: NextRequest) {
    const auth = req.headers.get("authorization");
    if (auth) return (await tokenRobotSah(auth)) ? excel(req.nextUrl.searchParams.get("tanggal") ?? "", "") : tolak();
    const gate = await requirePermission(req, "laporan_harian.view");
    if (gate.response) return gate.response;
    const tanggal = req.nextUrl.searchParams.get("pratinjau");
    return tanggal ? excel(tanggal, "PRATINJAU ") : NextResponse.json({ riwayat: await riwayatUnitama() });
}

export async function POST(req: NextRequest) {
    if (!(await tokenRobotSah(req.headers.get("authorization")))) return tolak();
    try {
        return NextResponse.json(await catatUnitama(await req.json()));
    } catch (e) {
        return NextResponse.json({ status: "gagal", galat: [(e as Error).message] }, { status: 400 });
    }
}
