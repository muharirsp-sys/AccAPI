/*
 * Tujuan: Adaptor Bizom (DMS Godrej) — baca order Accepted, periksa stoknya, dan (mode nyata) tekan Fulfill And Create Invoice.
 * Caller: robot/robot.ts.
 * Dependensi: robot/peramban, robot/tabel.
 * Main Functions: jalankan, cukupStok.
 * Side Effects: mode kering = hanya membuka halaman. Mode nyata = menekan "Fulfill And Create Invoice" pada order yang stoknya cukup.
 *
 * Bentuk halamannya dibaca langsung 27 Nov 2026: daftar di /orders/newindex (kolom "ORDER ID … Order State"), rincian +
 * form fulfill di /orders/view/<id> dengan stok tersedia di samping kuantitas pesanan. Login Bizom ber-reCAPTCHA:
 * robot tidak pernah login, ia menunggu petugas.
 *
 * YANG BELUM DIKETAHUI: apa yang muncul sesudah tombol fulfill ditekan (form-nya menuju pemeriksaan anggaran dulu).
 * Sampai terekam, mode nyata menekan tombol itu untuk SATU order lalu berhenti dan mencatat apa yang tampak.
 */
import type { BrowserContext } from "@playwright/test";
import { catat, halamanUntuk, jagaDialog, potret, tungguLogin } from "./peramban";
import { angkaId, bacaTabel, tampakDiLayar, type Baris } from "./tabel";
import type { Opsi } from "./cussons";

const SITUS = "bizom";
const ASAL = (process.env.ROBOT_BIZOM_URL || "https://godrejindo.bizom.in").replace(/\/+$/, "");
const KOLOM_DAFTAR = ["ORDER ID", "Amount", "Order Date", "Order State", "User", "CUSTOMER", "CUSTOMER Erp Id"];
const KOLOM_RINCI = ["Sku Code", "Sku Name", "Unitspercase", "Innerpercase",
    "Available Inventory (CRT)", "Available Inventory (Inner)", "Available Inventory (Pcs)", "Ordered CRT", "Ordered Inner", "Ordered Pcs"];
const MAKS_PERIKSA = 40;

/** Stok dan pesanan disamakan ke pcs: karton × isi karton + inner × isi inner + pcs. Angka tak terbaca = tidak cukup. */
export function cukupStok(baris: Baris[]): { cukup: boolean; kurang: string[] } {
    const kurang: string[] = [];
    const data = baris.filter((satu) => satu["Sku Code"]);
    if (!data.length) return { cukup: false, kurang: ["rincian order kosong"] };
    for (const satu of data) {
        const pcs = (crt: string, inner: string, lepas: string) =>
            angkaId(satu[crt]) * angkaId(satu.Unitspercase) + angkaId(satu[inner]) * angkaId(satu.Innerpercase) + angkaId(satu[lepas]);
        const tersedia = pcs("Available Inventory (CRT)", "Available Inventory (Inner)", "Available Inventory (Pcs)");
        const dipesan = pcs("Ordered CRT", "Ordered Inner", "Ordered Pcs");
        if (!Number.isFinite(tersedia) || !Number.isFinite(dipesan)) kurang.push(`${satu["Sku Code"]}: angka tidak terbaca`);
        else if (dipesan <= 0) kurang.push(`${satu["Sku Code"]}: kuantitas pesanan ${dipesan}`);
        else if (tersedia < dipesan) kurang.push(`${satu["Sku Code"]}: pesan ${dipesan} pcs, stok ${tersedia} pcs`);
    }
    return { cukup: kurang.length === 0, kurang };
}

export async function jalankan(context: BrowserContext, opsi: Opsi) {
    const page = await halamanUntuk(context, new URL(ASAL).host);
    const lepasDialog = jagaDialog(page, SITUS);
    const sudahLogin = async () => !/\/users\/login/i.test(new URL(page.url()).pathname) && new URL(page.url()).origin === ASAL;
    try {
        await page.goto(`${ASAL}/orders/newindex`, { waitUntil: "domcontentloaded" });
        await tungguLogin(page, SITUS, sudahLogin);
        if (!/\/orders\/newindex/.test(page.url())) await page.goto(`${ASAL}/orders/newindex`, { waitUntil: "domcontentloaded" });
        // Daftarnya dimuat belakangan; "Showing x to y of z entries" adalah tanda isinya sudah datang.
        await page.waitForFunction(() => /Showing\s+[\d,.]+\s+to\s+[\d,.]+\s+of\s+[\d,.]+\s+entries/i.test(document.body.innerText), undefined, { timeout: 45_000 });
        const total = await page.evaluate(() => /Showing\s+[\d,.]+\s+to\s+([\d,.]+)\s+of\s+([\d,.]+)\s+entries/i.exec(document.body.innerText)?.slice(1, 3) ?? null);
        const daftar = total && angkaId(total[1]) === 0 ? [] : await bacaTabel(page, KOLOM_DAFTAR);
        const adaHalamanLain = !!total && angkaId(total[1]) > angkaId(total[0]);
        const semua = daftar.map((satu) => ({
            id: satu["ORDER ID"], nilai: angkaId(satu.Amount), tanggal: satu["Order Date"], status: satu["Order State"],
            sales: satu.User, outlet: satu.CUSTOMER, erpId: satu["CUSTOMER Erp Id"],
        })).filter((satu) => /^\d+$/.test(satu.id));
        const hitung: Record<string, number> = {};
        for (const satu of semua) hitung[satu.status] = (hitung[satu.status] ?? 0) + 1;
        const accepted = semua.filter((satu) => satu.status === "Accepted");
        const calon = (opsi.order.length ? accepted.filter((satu) => opsi.order.includes(satu.id)) : accepted).slice(0, MAKS_PERIKSA);
        const tidakAda = opsi.order.filter((nomor) => !accepted.some((satu) => satu.id === nomor));
        catat(SITUS, "daftar terbaca", { status: hitung, accepted: accepted.length, diperiksa: calon.length });

        const periksa: { id: string; outlet: string; nilai: number; cukup: boolean; kurang: string[] }[] = [];
        let ditekan: { id: string; tampak: Awaited<ReturnType<typeof tampakDiLayar>>; layar: string } | null = null;
        for (const satu of calon) {
            await page.goto(`${ASAL}/orders/view/${satu.id}`, { waitUntil: "domcontentloaded" });
            const rinci = await bacaTabel(page, KOLOM_RINCI);
            // Status dibaca ULANG di halaman rinciannya: order bisa sudah di-fulfill orang lain sejak daftar dibuka.
            const masihAccepted = await page.evaluate(() => /Orderstate\s+Accepted/i.test(document.body.innerText.replace(/\s+/g, " ")));
            const stok = masihAccepted ? cukupStok(rinci) : { cukup: false, kurang: ["status bukan lagi Accepted"] };
            periksa.push({ id: satu.id, outlet: satu.outlet, nilai: satu.nilai, ...stok });
            const giliran = periksa.filter((hasil) => hasil.cukup).length;
            if (opsi.nyata && stok.cukup && !ditekan && giliran <= opsi.maks) {
                await page.getByRole("button", { name: "Fulfill And Create Invoice", exact: true }).first().click();
                await page.waitForLoadState("networkidle").catch(() => undefined);
                await page.waitForTimeout(2500);
                ditekan = { id: satu.id, tampak: await tampakDiLayar(page), layar: await potret(page, SITUS, `sesudah-fulfill-${satu.id}`) };
                catat(SITUS, "Fulfill And Create Invoice ditekan — lanjutannya belum dikenal, robot BERHENTI di sini", ditekan);
                break;
            }
        }
        const layak = periksa.filter((hasil) => hasil.cukup).map((hasil) => hasil.id);
        catat(SITUS, "pemeriksaan stok selesai", { layak, ditahan: periksa.filter((hasil) => !hasil.cukup).map((hasil) => `${hasil.id}: ${hasil.kurang.join("; ")}`) });
        return {
            situs: SITUS, mode: opsi.nyata ? "nyata" : "kering", status: hitung, adaHalamanLain, periksa, layak, tidakAda,
            hasil: ditekan ? `Tombol fulfill ditekan untuk order ${ditekan.id}; lanjutannya belum dikenal robot — selesaikan di jendela Chrome, bentuknya sudah dicatat`
                : opsi.nyata ? "tidak ada order Accepted yang stoknya cukup" : "tidak ada yang diubah",
            ditekan,
        };
    } catch (galat) {
        catat(SITUS, "GALAT", { pesan: (galat as Error).message, layar: await potret(page, SITUS, "galat") });
        throw galat;
    } finally {
        lepasDialog();
    }
}
