/*
 * Tujuan: Adaptor DMS PZ Cussons (Accenture NewsPage) — baca antrean order Open, dan (mode nyata) tekan Proses Order.
 * Caller: robot/robot.ts.
 * Dependensi: robot/peramban, robot/tabel.
 * Main Functions: jalankan.
 * Side Effects: mode kering = hanya membaca. Mode nyata = mencentang order lalu menekan "Proses Order" di DMS principal.
 *
 * Bentuk halamannya dibaca langsung 28 Nov 2026: satu alamat (Default.aspx) untuk semua layar, navigasi lewat menu
 * Transaksi > Order, daftar order berjudul kolom "No Order … Status", tombol Tambah Order / Proses Order / Dikirim Oleh /
 * Batalkan Order / Print. Semuanya dicari lewat TEKS, bukan id atau posisi.
 *
 * YANG BELUM DIKETAHUI: bentuk konfirmasi sesudah "Proses Order" (kata owner: ada tombol konfirmasi). Sampai bentuk itu
 * terekam, mode nyata berhenti TEPAT di konfirmasi — mencatat apa yang muncul, memotret, dan membiarkan petugas yang menekan.
 */
import type { BrowserContext } from "@playwright/test";
import { catat, halamanUntuk, jagaDialog, klikMenu, potret, tautanMenu, tungguLogin } from "./peramban";
import { angkaId, bacaTabel, tampakDiLayar } from "./tabel";

const SITUS = "cussons";
const ALAMAT = process.env.ROBOT_CUSSONS_URL || "https://pzcussons-dms-id.np.accenture.com/PZCUSSONS_ID/Default.aspx";
const KOLOM = ["No Order", "Tanggal Order", "Kode Outlet", "Nama Outlet", "Nama Rute", "Tanggal Pengiriman", "Total Jumlah Net", "Status"];

export type Opsi = { nyata: boolean; maks: number; order: string[] };

export async function jalankan(context: BrowserContext, opsi: Opsi) {
    const page = await halamanUntuk(context, new URL(ALAMAT).host);
    const lepasDialog = jagaDialog(page, SITUS);
    try {
        if (!page.url().startsWith(ALAMAT)) await page.goto(ALAMAT, { waitUntil: "domcontentloaded" });
        await tungguLogin(page, SITUS, async () => (await tautanMenu(page, "Transaksi").count()) > 0);

        await klikMenu(page, ["Transaksi", "Order"]);
        const proses = page.getByRole("button", { name: "Proses Order", exact: true }).first();
        await proses.waitFor({ state: "visible" });

        // Saringan status dipastikan "P - Open" lewat TEKS pilihannya, lalu daftar dimuat ulang.
        const status = page.locator("select").filter({ has: page.locator("option", { hasText: /^\s*P - Open/ }) }).first();
        const nilai = await status.locator("option", { hasText: /^\s*P - Open/ }).first().getAttribute("value");
        if (nilai === null) throw new Error('Pilihan status "P - Open" tidak ditemukan');
        if ((await status.inputValue()) !== nilai) await status.selectOption(nilai);
        await page.getByRole("button", { name: "Cari", exact: true }).first().click();
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await proses.waitFor({ state: "visible" });

        const baris = await bacaTabel(page, KOLOM, true).catch((galat: Error) => {
            // Daftar kosong: NewsPage tidak menggambar baris judul sama sekali.
            if (/Tidak ada tabel/.test(galat.message)) return [];
            throw galat;
        });
        const order = baris.map((satu, index) => ({
            index, noOrder: satu["No Order"], tanggal: satu["Tanggal Order"], kodeOutlet: satu["Kode Outlet"], namaOutlet: satu["Nama Outlet"],
            rute: satu["Nama Rute"], kirim: satu["Tanggal Pengiriman"], net: angkaId(satu["Total Jumlah Net"]), status: satu.Status,
        })).filter((satu) => satu.noOrder && /open/i.test(satu.status));

        // ponytail: hanya halaman pertama daftar yang dibaca. Jumlah total dibandingkan supaya sisanya tidak hilang
        // diam-diam; penjelajahan halaman berikutnya ditambahkan saat antrean memang pernah melebihi satu halaman.
        const total = await page.evaluate(() => /Record\(s\)\s*:?\s*\d+\s*-\s*\d+\s*of\s*(\d+)/i.exec(document.body.innerText)?.[1] ?? null);
        const adaHalamanLain = total !== null && Number(total) > order.length;

        const dipilih = (opsi.order.length ? order.filter((satu) => opsi.order.includes(satu.noOrder)) : order).slice(0, opsi.maks);
        const tidakAda = opsi.order.filter((nomor) => !order.some((satu) => satu.noOrder === nomor));
        catat(SITUS, "antrean terbaca", { open: order.length, totalDiDms: total, dipilih: dipilih.map((satu) => satu.noOrder) });
        const ringkas = { situs: SITUS, mode: opsi.nyata ? "nyata" : "kering", open: order, adaHalamanLain, dipilih: dipilih.map((satu) => satu.noOrder), tidakAda };
        if (!opsi.nyata || !dipilih.length) return { ...ringkas, hasil: opsi.nyata ? "tidak ada order yang dipilih" : "tidak ada yang diubah" };

        for (const satu of dipilih) {
            const centang = page.locator(`[data-robot-baris="${satu.index}"] input[type=checkbox]`).first();
            // Baris diperiksa ulang tepat sebelum dicentang: yang dicentang harus order yang dipilih, bukan baris yang bergeser.
            const teksBaris = await page.locator(`[data-robot-baris="${satu.index}"]`).innerText();
            if (!teksBaris.includes(satu.noOrder)) throw new Error(`Baris ${satu.index} bukan lagi ${satu.noOrder}; daftar berubah, robot berhenti`);
            await centang.check();
        }
        await proses.click();
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await page.waitForTimeout(2500);
        const tampak = await tampakDiLayar(page);
        const layar = await potret(page, SITUS, "sesudah-proses-order");
        catat(SITUS, "Proses Order ditekan — konfirmasi belum dikenal, robot BERHENTI di sini", { order: dipilih.map((satu) => satu.noOrder), ...tampak, layar });
        return { ...ringkas, hasil: "Proses Order ditekan; konfirmasinya belum dikenal robot — selesaikan di jendela Chrome, bentuknya sudah dicatat", tampak, layar };
    } catch (galat) {
        catat(SITUS, "GALAT", { pesan: (galat as Error).message, layar: await potret(page, SITUS, "galat") });
        throw galat;
    } finally {
        lepasDialog();
    }
}
