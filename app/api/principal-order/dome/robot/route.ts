/*
 * Tujuan: Layar Robot Heinz: akun Dome robot yang diisi admin, potret antrean Dome per langkah, proses tulis Dome
 *   (kredit -> despatch: saklar, jam putaran, jalankan sekarang, uji tanpa simpan, lanjutkan sesudah macet), dan SO DITAHAN menunggu
 *   jawaban sales (owner 3 Des 2026): dikelompokkan per sales + pesan WA siap kirim, keputusan Lanjutkan/Batalkan admin, No HP sales.
 * Caller: app/(dashboard)/principal-order/robot-heinz.
 * Dependensi: lib/dome651 (simpanAkunDome, pantauDome, bacaPantauan), lib/dome651-proses, lib/heinz-robot (namaBarangHeinz),
 *   lib/supervisor-review/ringkasan (waUrl), lib/form-kontrol/noo-aturan (normalHp), rbac.
 * Main Functions: GET (order.view) potret + akun tanpa password + proses + `bolehRobot`; POST {aksi:"akun", user, pass, userServer?,
 *   passServer?} (order.create) uji dua lapis login Dome lalu simpan terenkripsi, {aksi:"baca"} (order.create) satu putaran pantau,
 *   {aksi:"proses-uji"} (order.create) satu putaran 1–8 TANPA menyimpan, {aksi:"proses-atur", aktif?, jam?} / {aksi:"proses-jalankan"} /
 *   {aksi:"proses-lanjut"} / {aksi:"tahan-putus", soId, jenis, putusan:"lanjut"|"batal"|"urung"} / {aksi:"sales-hp", sales, hp}
 *   (kunci kapabilitas order.robot_dome — menulis di Dome atau memegang No HP sales). No HP + tautan WA hanya untuk pemegang kunci itu.
 * Side Effects: "proses-jalankan" dan saklar aktif MENULIS DI DOME (kredit, alokasi, approve, load plan, pick list, despatch);
 *   lainnya GET ke Dome saja; menulis data/dome-robot/. Password tidak pernah dijawab balik dan tidak dicatat ke log.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { bacaPantauan, GalatDome, pantauDome, simpanAkunDome } from "@/lib/dome651";
import { aturProses, bacaProses, kunciTahan, pesanWaSales, putaranProsesDome, putuskanTahanan, simpanHpSales, type Tahanan } from "@/lib/dome651-proses";
import { namaBarangHeinz } from "@/lib/heinz-robot";
import { waUrl } from "@/lib/supervisor-review/ringkasan";
import { normalHp } from "@/lib/form-kontrol/noo-aturan";

export const runtime = "nodejs";
export const maxDuration = 600;

const ROBOT = "order.robot_dome";

async function gateOf(perlu: "order.view" | "order.create" | typeof ROBOT) {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return { response: gate.response };
    if (!gate.perms?.has(perlu)) return { response: NextResponse.json({ ok: false, error: perlu === ROBOT ? "Hanya yang punya izin Jalankan Robot Dome yang boleh mengatur atau menjalankan robot ini" : "Akses Robot Heinz tidak diizinkan" }, { status: 403 }) };
    return { oleh: String(gate.session?.user?.name || gate.session?.user?.email || ""), bolehRobot: gate.perms.has(ROBOT) };
}

/**
 * SO ditahan dikelompokkan per sales Dome: nama barang kurang (Heinz.xlsx + master barang), keputusan yang menunggu dikerjakan robot,
 * dan (pemegang order.robot_dome saja) No HP + tautan wa.me berisi pesan siap kirim.
 */
async function kelompokDitahan(proses: Awaited<ReturnType<typeof bacaProses>>, bolehRobot: boolean) {
    const putusan = new Map(proses.putusan.map((k) => [kunciTahan(k.jenis, k.soId), k]));
    // Keputusan yang SO-nya sudah tidak di daftar ditahan terakhir (mis. dibaca ulang sesudah diputus) tetap tampil "menunggu robot"
    // dari potret saat diputus, sampai robot mengerjakannya atau kedaluwarsa.
    const ada = new Set(proses.tahanan.daftar.map((t) => kunciTahan(t.jenis, t.soId)));
    const daftar: Tahanan[] = [...proses.tahanan.daftar, ...proses.putusan.filter((k) => !ada.has(kunciTahan(k.jenis, k.soId)))
        .map((k) => ({ soId: k.soId, so: k.so, jenis: k.jenis, toko: k.toko ?? "", sales: k.sales ?? "", nilai: k.nilai ?? 0, rincian: ["(sudah diputus; menunggu robot)"] }))];
    const nama = await namaBarangHeinz([...new Set(daftar.flatMap((t) => (t.kurang ?? []).map((k) => k.sku)))]).catch(() => new Map<string, string>());
    const perSales = new Map<string, Tahanan[]>();
    for (const t of daftar) perSales.set(t.sales, [...(perSales.get(t.sales) ?? []), { ...t, kurang: t.kurang?.map((k) => ({ ...k, nama: nama.get(k.sku) })) }]);
    return [...perSales].sort(([a], [b]) => a.localeCompare(b)).map(([sales, isi]) => {
        const menunggu = isi.filter((t) => !putusan.has(kunciTahan(t.jenis, t.soId)));
        const hp = bolehRobot ? proses.salesHp[sales] ?? null : null;
        return { sales, hp, wa: bolehRobot && menunggu.length ? waUrl(hp, pesanWaSales(sales, menunggu, nama)) : null,
            daftar: isi.map((t) => ({ ...t, putusan: putusan.get(kunciTahan(t.jenis, t.soId)) ?? null })) };
    });
}

const semua = async (bolehRobot: boolean) => {
    const proses = await bacaProses();
    const ditahan = await kelompokDitahan(proses, bolehRobot);
    return { ok: true, ...(await bacaPantauan()), proses: { ...proses, salesHp: undefined }, ditahan, ditahanDibaca: proses.tahanan.waktu, bolehRobot };
};

export async function GET() {
    const gate = await gateOf("order.view");
    if (gate.response) return gate.response;
    return NextResponse.json(await semua(gate.bolehRobot));
}

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const aksi = typeof body?.aksi === "string" ? body.aksi : "";
    const gate = await gateOf(["proses-atur", "proses-jalankan", "proses-lanjut", "tahan-putus", "sales-hp"].includes(aksi) ? ROBOT : "order.create");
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
        if (aksi === "tahan-putus") {
            await putuskanTahanan({ soId: teks(body?.soId), jenis: teks(body?.jenis), aksi: teks(body?.putusan) }, gate.oleh);
            return NextResponse.json(await semua(gate.bolehRobot));
        }
        if (aksi === "sales-hp") {
            await simpanHpSales(teks(body?.sales), teks(body?.hp), normalHp);
            return NextResponse.json(await semua(gate.bolehRobot));
        }
        if (aksi === "proses-jalankan" || aksi === "proses-uji") {
            const hasil = await putaranProsesDome({ paksa: aksi === "proses-jalankan", kering: aksi === "proses-uji" });
            await pantauDome().catch(() => undefined); // potret antrean sesudahnya; galatnya sudah tercatat di potret itu sendiri
            return NextResponse.json({ ...(await semua(gate.bolehRobot)), hasil });
        }
        return NextResponse.json({ ok: false, error: "Tindakan tidak dikenal. Muat ulang halaman." }, { status: 400 });
    } catch (error) {
        if (error instanceof GalatDome) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
        throw error;
    }
}
