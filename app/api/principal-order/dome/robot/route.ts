/*
 * Tujuan: Layar Robot Heinz: akun Dome robot yang diisi admin, potret antrean Dome per langkah, dan proses tulis Dome
 *   (kredit -> despatch: saklar, jam putaran, jalankan sekarang, uji tanpa simpan).
 * Caller: app/(dashboard)/principal-order/robot-heinz.
 * Dependensi: lib/dome651 (simpanAkunDome, pantauDome, bacaPantauan), lib/dome651-proses, rbac.
 * Main Functions: GET (order.view) potret + akun tanpa password + proses; POST (order.create) {aksi:"akun", user, pass, userServer?,
 *   passServer?} uji dua lapis login Dome lalu simpan terenkripsi, {aksi:"baca"} satu putaran pantau sekarang,
 *   {aksi:"proses-atur", aktif?, jam?} saklar/jam, {aksi:"proses-jalankan", kering?} satu putaran 1–8 sekarang.
 * Side Effects: "proses-jalankan" tanpa `kering` MENULIS DI DOME (kredit, alokasi, approve, load plan, pick list, despatch);
 *   lainnya GET ke Dome saja; menulis data/dome-robot/. Password tidak pernah dijawab balik dan tidak dicatat ke log.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { bacaPantauan, GalatDome, pantauDome, simpanAkunDome } from "@/lib/dome651";
import { aturProses, bacaProses, putaranProsesDome } from "@/lib/dome651-proses";

export const runtime = "nodejs";
export const maxDuration = 600;

async function gateOf(perlu: "order.view" | "order.create") {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return { response: gate.response };
    if (!gate.perms?.has(perlu)) return { response: NextResponse.json({ ok: false, error: "Akses Robot Heinz tidak diizinkan" }, { status: 403 }) };
    return { oleh: String(gate.session?.user?.name || gate.session?.user?.email || "") };
}

const semua = async () => ({ ok: true, ...(await bacaPantauan()), proses: await bacaProses() });

export async function GET() {
    const gate = await gateOf("order.view");
    if (gate.response) return gate.response;
    return NextResponse.json(await semua());
}

export async function POST(request: Request) {
    const gate = await gateOf("order.create");
    if (gate.response) return gate.response;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const teks = (nilai: unknown) => typeof nilai === "string" ? nilai : "";
    try {
        if (body?.aksi === "akun") {
            await simpanAkunDome({ user: teks(body.user), pass: teks(body.pass), userServer: teks(body.userServer), passServer: teks(body.passServer) }, gate.oleh);
            return NextResponse.json(await semua());
        }
        if (body?.aksi === "baca") {
            await pantauDome();
            return NextResponse.json(await semua());
        }
        if (body?.aksi === "proses-atur") {
            await aturProses({
                ...(typeof body.aktif === "boolean" ? { aktif: body.aktif } : {}),
                ...(typeof body.jam === "string" ? { jam: body.jam.split(/[,\s]+/).filter(Boolean) } : {}),
            }, gate.oleh);
            return NextResponse.json(await semua());
        }
        if (body?.aksi === "proses-jalankan") {
            const hasil = await putaranProsesDome({ paksa: true, kering: body.kering === true });
            await pantauDome().catch(() => undefined); // potret antrean sesudahnya; galatnya sudah tercatat di potret itu sendiri
            return NextResponse.json({ ...(await semua()), hasil });
        }
        return NextResponse.json({ ok: false, error: "Aksi tidak dikenal" }, { status: 400 });
    } catch (error) {
        if (error instanceof GalatDome) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
        throw error;
    }
}
