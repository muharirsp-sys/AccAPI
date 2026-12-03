/*
 * Tujuan: Layar Robot Heinz: akun Dome robot yang diisi admin, potret antrean Dome per langkah, dan proses tulis Dome
 *   (kredit -> despatch: saklar, jam putaran, jalankan sekarang, uji tanpa simpan, lanjutkan sesudah macet).
 * Caller: app/(dashboard)/principal-order/robot-heinz.
 * Dependensi: lib/dome651 (simpanAkunDome, pantauDome, bacaPantauan), lib/dome651-proses, rbac.
 * Main Functions: GET (order.view) potret + akun tanpa password + proses + `bolehRobot`; POST {aksi:"akun", user, pass, userServer?,
 *   passServer?} (order.create) uji dua lapis login Dome lalu simpan terenkripsi, {aksi:"baca"} (order.create) satu putaran pantau,
 *   {aksi:"proses-uji"} (order.create) satu putaran 1–8 TANPA menyimpan, {aksi:"proses-atur", aktif?, jam?} / {aksi:"proses-jalankan"} /
 *   {aksi:"proses-lanjut"} (kunci kapabilitas order.robot_dome — menulis di Dome).
 * Side Effects: "proses-jalankan" dan saklar aktif MENULIS DI DOME (kredit, alokasi, approve, load plan, pick list, despatch);
 *   lainnya GET ke Dome saja; menulis data/dome-robot/. Password tidak pernah dijawab balik dan tidak dicatat ke log.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { bacaPantauan, GalatDome, pantauDome, simpanAkunDome } from "@/lib/dome651";
import { aturProses, bacaProses, putaranProsesDome } from "@/lib/dome651-proses";

export const runtime = "nodejs";
export const maxDuration = 600;

const ROBOT = "order.robot_dome";

async function gateOf(perlu: "order.view" | "order.create" | typeof ROBOT) {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return { response: gate.response };
    if (!gate.perms?.has(perlu)) return { response: NextResponse.json({ ok: false, error: perlu === ROBOT ? "Hanya pemegang izin Jalankan Robot Dome yang boleh mengatur atau menjalankan robot yang menulis di Dome" : "Akses Robot Heinz tidak diizinkan" }, { status: 403 }) };
    return { oleh: String(gate.session?.user?.name || gate.session?.user?.email || ""), bolehRobot: gate.perms.has(ROBOT) };
}

const semua = async (bolehRobot: boolean) => ({ ok: true, ...(await bacaPantauan()), proses: await bacaProses(), bolehRobot });

export async function GET() {
    const gate = await gateOf("order.view");
    if (gate.response) return gate.response;
    return NextResponse.json(await semua(gate.bolehRobot));
}

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const aksi = typeof body?.aksi === "string" ? body.aksi : "";
    const gate = await gateOf(["proses-atur", "proses-jalankan", "proses-lanjut"].includes(aksi) ? ROBOT : "order.create");
    if (gate.response) return gate.response;
    const teks = (nilai: unknown) => typeof nilai === "string" ? nilai : "";
    try {
        if (aksi === "akun") {
            await simpanAkunDome({ user: teks(body?.user), pass: teks(body?.pass), userServer: teks(body?.userServer), passServer: teks(body?.passServer) }, gate.oleh);
            return NextResponse.json(await semua(gate.bolehRobot));
        }
        if (aksi === "baca") {
            await pantauDome();
            return NextResponse.json(await semua(gate.bolehRobot));
        }
        if (aksi === "proses-atur" || aksi === "proses-lanjut") {
            await aturProses(aksi === "proses-lanjut" ? { lanjut: true } : {
                ...(typeof body?.aktif === "boolean" ? { aktif: body.aktif } : {}),
                ...(typeof body?.jam === "string" ? { jam: body.jam.split(/[,\s]+/).filter(Boolean) } : {}),
            }, gate.oleh);
            return NextResponse.json(await semua(gate.bolehRobot));
        }
        if (aksi === "proses-jalankan" || aksi === "proses-uji") {
            const hasil = await putaranProsesDome({ paksa: aksi === "proses-jalankan", kering: aksi === "proses-uji" });
            await pantauDome().catch(() => undefined); // potret antrean sesudahnya; galatnya sudah tercatat di potret itu sendiri
            return NextResponse.json({ ...(await semua(gate.bolehRobot)), hasil });
        }
        return NextResponse.json({ ok: false, error: "Aksi tidak dikenal" }, { status: 400 });
    } catch (error) {
        if (error instanceof GalatDome) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
        throw error;
    }
}
