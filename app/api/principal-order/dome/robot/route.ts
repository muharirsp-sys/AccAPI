/*
 * Tujuan: Layar Robot Heinz (mode baca): akun Dome robot yang diisi admin, dan potret antrean Dome per langkah.
 * Caller: app/(dashboard)/principal-order/robot-heinz.
 * Dependensi: lib/dome651 (simpanAkunDome, pantauDome, bacaPantauan), rbac.
 * Main Functions: GET (order.view) potret + akun tanpa password; POST (order.create) {aksi:"akun", user, pass, userServer?, passServer?}
 *   uji dua lapis login Dome lalu simpan terenkripsi, atau {aksi:"baca"} satu putaran pantau sekarang.
 * Side Effects: GET ke Dome saja; menulis data/dome-robot/. Tidak menulis ke Dome maupun Accurate. Password tidak pernah dijawab balik
 *   dan tidak dicatat ke log.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { bacaPantauan, GalatDome, pantauDome, simpanAkunDome } from "@/lib/dome651";

export const runtime = "nodejs";
export const maxDuration = 300;

async function gateOf(perlu: "order.view" | "order.create") {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return { response: gate.response };
    if (!gate.perms?.has(perlu)) return { response: NextResponse.json({ ok: false, error: "Akses Robot Heinz tidak diizinkan" }, { status: 403 }) };
    return { oleh: String(gate.session?.user?.name || gate.session?.user?.email || "") };
}

export async function GET() {
    const gate = await gateOf("order.view");
    if (gate.response) return gate.response;
    return NextResponse.json({ ok: true, ...(await bacaPantauan()) });
}

export async function POST(request: Request) {
    const gate = await gateOf("order.create");
    if (gate.response) return gate.response;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const teks = (nilai: unknown) => typeof nilai === "string" ? nilai : "";
    try {
        if (body?.aksi === "akun") {
            await simpanAkunDome({ user: teks(body.user), pass: teks(body.pass), userServer: teks(body.userServer), passServer: teks(body.passServer) }, gate.oleh);
            return NextResponse.json({ ok: true, ...(await bacaPantauan()) });
        }
        if (body?.aksi === "baca") {
            await pantauDome();
            return NextResponse.json({ ok: true, ...(await bacaPantauan()) });
        }
        return NextResponse.json({ ok: false, error: "Aksi tidak dikenal" }, { status: 400 });
    } catch (error) {
        if (error instanceof GalatDome) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
        throw error;
    }
}
