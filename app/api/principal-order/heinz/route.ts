/*
 * Tujuan: Layar Robot Heinz bagian "Faktur ke Accurate": status robot faktur + pengaturan yang hanya sekali (pemetaan Heinz.xlsx,
 *   akun Accurate robot, saklar kirim otomatis). Pekerjaannya sendiri dijalankan robot (lib/heinz-robot), bukan oleh pengguna.
 * Caller: app/(dashboard)/principal-order/robot-heinz/FakturHeinz.tsx.
 * Dependensi: lib/heinz-robot, rbac.
 * Main Functions: GET (order.view) status; POST (order.edit) multipart `file` Heinz.xlsx = pemetaan, atau JSON
 *   {aksi:"hubungkan"} (sesi Accurate penekan jadi akun robot), {aksi:"otomatis", aktif}, {aksi:"jalankan", uji?} (satu putaran
 *   sekarang; uji = kirim satu faktur saja).
 * Side Effects: lihat lib/heinz-robot — "jalankan" mengekspor invoice di Dome dan dapat menulis faktur di Accurate.
 */
import { NextRequest, NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { aturOtomatis, bacaFakturRobot, hubungkanAkunAccurate, putaranFakturHeinz, simpanPetaHeinz } from "@/lib/heinz-robot";

export const runtime = "nodejs";
export const maxDuration = 300;

async function gateOf(request: Request, perlu: "order.view" | "order.edit") {
    const gate = await resolveRequestPermissions(request);
    if (gate.response) return { response: gate.response };
    if (!gate.perms?.has(perlu)) return { response: NextResponse.json({ ok: false, error: "Hanya petugas faktur yang boleh mengatur robot faktur Heinz" }, { status: 403 }) };
    return { gate };
}

export async function GET(request: NextRequest) {
    const cek = await gateOf(request, "order.view");
    if (cek.response) return cek.response;
    return NextResponse.json({ ok: true, ...(await bacaFakturRobot()) });
}

export async function POST(request: NextRequest) {
    const cek = await gateOf(request, "order.edit");
    if (cek.response) return cek.response;
    const user = cek.gate.session?.user;
    const nama = String(user?.name || user?.email || "");
    try {
        if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
            const file = (await request.formData().catch(() => null))?.get("file");
            if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "Pilih Heinz.xlsx dulu" }, { status: 400 });
            if (file.size > 20 * 1024 * 1024) return NextResponse.json({ ok: false, error: "Berkas maksimal 20 MB" }, { status: 413 });
            try {
                await simpanPetaHeinz(new Uint8Array(await file.arrayBuffer()), file.name, nama);
            } catch (error) {
                return NextResponse.json({ ok: false, error: `Heinz.xlsx tidak terbaca: ${error instanceof Error ? error.message : "bentuk tidak dikenal"}` }, { status: 422 });
            }
            return NextResponse.json({ ok: true, ...(await bacaFakturRobot()) });
        }
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        if (body?.aksi === "hubungkan") await hubungkanAkunAccurate(String(user?.id ?? ""), nama);
        else if (body?.aksi === "otomatis") await aturOtomatis(body.aktif === true, nama);
        else if (body?.aksi === "jalankan") await putaranFakturHeinz({ kirimSatu: body.uji === true });
        else return NextResponse.json({ ok: false, error: "Tindakan tidak dikenal. Muat ulang halaman." }, { status: 400 });
        return NextResponse.json({ ok: true, ...(await bacaFakturRobot()) });
    } catch (error) {
        return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Gagal" }, { status: 409 });
    }
}
