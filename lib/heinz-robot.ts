/*
 * Tujuan: Robot faktur Heinz (owner 1 Des 2026: "user cuma login, robot yang kerjakan semuanya … sampai masuk ke accurate, hanya
 *   kembalikan error seperti kino"). Satu putaran: Ekspor invoice Dome (invoice baru) -> simpan zip -> susun faktur -> Antrean Faktur
 *   -> kirim baris HEINZ saja dengan sesi Accurate akun robot -> catat hasil. Galat tampil seperti Kino: baris Ditolak / Tidak pasti
 *   di Antrean Faktur (sebab dari Accurate), invoice yang ditahan beserta alasannya di layar Robot Heinz.
 * Caller: app/api/cron/dome-pantau (terjadwal, sesudah pantauDome), app/api/principal-order/heinz (layar: pemetaan, akun Accurate,
 *   jalankan sekarang / uji satu faktur, saklar otomatis).
 * Dependensi: lib/dome651 (eksporInvoiceDome), lib/heinz-faktur (aturan), lib/order-branch, lib/accurate-units, lib/accurate-session,
 *   lib/invoice-outbox-actions (antrekan), lib/invoice-outbox-event (pernahDibuang), lib/invoice-search, lib/invoice-sender, db.
 * Main Functions: bacaFakturRobot, simpanPetaHeinz, hubungkanAkunAccurate, aturOtomatis, putaranFakturHeinz, namaBarangHeinz.
 * Side Effects: POST Ekspor invoice ke Dome (menandai invoice "sudah diekspor"); menulis data/heinz/ (pemetaan, akun Accurate robot,
 *   zip ekspor, hasil putaran); invoice_outbox + event (antrekan); MENULIS FAKTUR DI ACCURATE lewat lib/invoice-sender (hanya bila
 *   kirim otomatis diaktifkan, atau uji satu faktur dari layar).
 *
 * Aturan yang menentukan bentuk berkas ini:
 * - Zip ekspor DISIMPAN sebelum diolah, dan diolah ulang tiap putaran sampai SEMUA invoice-nya punya baris antrean (atau pernah
 *   dibuang manusia) — baru dipindah ke ekspor/selesai/. Dome tidak memberi invoice yang sama dua kali; tanpa simpanan, invoice yang
 *   gagal diantrekan (mapping belum ada, server mati di tengah) hilang dari robot. Tanpa batas umur: invoice yang ditahan tetap
 *   tampil sampai dibereskan. Mengolah ulang aman: kunci antrean HEINZ:<nomor invoice> menolak antre ganda.
 * - Invoice sebelum MULAI_ROBOT diurus admin (impor Heinz.xlsx) dan tidak pernah disentuh robot; ekspor selalu mulai dari tanggal
 *   itu, jadi robot yang berhenti berhari-hari tetap menyusul semua invoice yang belum diekspor.
 * - Pengiriman memakai sendQueuedInvoices — jalur yang sama dengan tombol Kirim Kino (klaim, tidak pasti tidak dikirim ulang, satu
 *   tidak pasti menghentikan sisa) — dibatasi orderIds HEINZ:%, jadi antrean Kino tidak pernah ikut terkirim.
 */
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray, like, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { accurateEmployee, invoiceOutbox, item, salesInvoiceCache } from "@/db/schema";
import { bacaEksporZip, bacaPetaXlsx, payloadHeinz, susunFakturHeinz, type DitahanHeinz, type PetaBerkas } from "@/lib/heinz-faktur";
import { eksporInvoiceDome } from "@/lib/dome651";
import { accurateUnits } from "@/lib/accurate-units";
import { resolveOrderBranch } from "@/lib/order-branch";
import { getAccurateSession } from "@/lib/accurate-session";
import { isAllowedAccurateHost } from "@/lib/api-security";
import { antrekan, pencariPenekan } from "@/lib/invoice-outbox-actions";
import { pernahDibuang } from "@/lib/invoice-outbox-event";
import { fakturLuarAntrean, lolosRegex } from "@/lib/invoice-search";
import { cekSesiBacaSaja, sendQueuedInvoices } from "@/lib/invoice-sender";

const DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "heinz");
const DIR_EKSPOR = path.join(DIR, "ekspor");
const DIR_SELESAI = path.join(DIR_EKSPOR, "selesai");
/** Tanggal peralihan: invoice Dome sebelum ini sudah diurus admin lewat impor Heinz.xlsx. */
export const MULAI_ROBOT = "2026-12-01";
/** Batas faktur per putaran (sama dengan batas cron post-invoices). */
const BATAS_KIRIM = 20;

type PetaSimpan = PetaBerkas & { diperbarui: string; oleh: string; berkas: string };
type AkunAccurate = { userId: string; nama: string; diperbarui: string; aktif: boolean; oleh: string };
export type HasilPutaran = {
    waktu: string; diekspor: number; diantrekan: number; terkirim: number; tidakPasti: number; ditolak: number;
    ditahan: DitahanHeinz[]; galat: string[]; berhenti?: string; faktur?: { orderId: string; state: string; number?: string; error?: string }[];
};

const bacaJson = async <T>(nama: string): Promise<T | null> => JSON.parse(await readFile(path.join(DIR, nama), "utf8").catch(() => "null"));
async function tulisJson(nama: string, isi: unknown) {
    await mkdir(DIR, { recursive: true });
    // Tulis-lalu-ganti: berkas setengah tertulis tidak pernah terbaca putaran yang berjalan bersamaan.
    await writeFile(path.join(DIR, `${nama}.tmp`), JSON.stringify(isi));
    await rename(path.join(DIR, `${nama}.tmp`), path.join(DIR, nama));
}
const pesanGalat = (error: unknown) => error instanceof Error ? error.message : String(error);
const hariWita = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);

export async function bacaFakturRobot() {
    const peta = await bacaJson<PetaSimpan>("peta.json");
    const riwayat = (await readFile(path.join(DIR, "riwayat.jsonl"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean)
        .slice(-30).reverse().map((baris) => JSON.parse(baris) as HasilPutaran);
    return {
        peta: peta && { barang: peta.satuan.length, pelanggan: peta.pelanggan.length, sales: peta.sales.length, diperbarui: peta.diperbarui, oleh: peta.oleh, berkas: peta.berkas },
        akun: await bacaJson<AkunAccurate>("akun-accurate.json"),
        terakhir: await bacaJson<HasilPutaran>("terakhir.json"),
        riwayat,
        mulai: MULAI_ROBOT,
    };
}

/**
 * SKU principal Heinz (kolom SKU di tooltip "Kurang" layar Approve Dome = kodePcpl Heinz.xlsx) -> nama barang Accurate, untuk pesan WA
 * SO ditahan. SKU tanpa pemetaan / tanpa barang Accurate tidak ada di peta (pesan menampilkan SKU saja).
 */
export async function namaBarangHeinz(sku: string[]): Promise<Map<string, string>> {
    if (!sku.length) return new Map();
    const peta = await bacaJson<PetaSimpan>("peta.json");
    const keWin = new Map((peta?.satuan ?? []).filter((s) => sku.includes(s.kodePcpl)).map((s) => [s.kodePcpl, s.kdWin || s.kodeBarangWin]));
    if (!keWin.size) return new Map();
    const nama = new Map((await db.select({ no: item.no, name: item.name }).from(item).where(inArray(item.no, [...new Set(keWin.values())])))
        .map((row) => [row.no, row.name]));
    return new Map([...keWin].flatMap(([kode, win]) => nama.has(win) ? [[kode, nama.get(win)!] as [string, string]] : []));
}

export async function simpanPetaHeinz(bytes: Uint8Array, berkas: string, oleh: string) {
    await tulisJson("peta.json", { ...bacaPetaXlsx(bytes), diperbarui: new Date().toISOString(), oleh, berkas } satisfies PetaSimpan);
}

/** Sesi Accurate milik `userId` yang sah untuk MENULIS faktur: lengkap, host Accurate, database faktur, dan hidup (baca-saja). */
async function sesiRobot(userId: string): Promise<{ sesi?: { sessionHost: string; sessionId: string; accessToken: string }; targetDb: string; galat?: string }> {
    const targetDb = String(process.env.ACCURATE_INVOICE_DB_ID || "").trim();
    if (!targetDb) return { targetDb, galat: "Database faktur Accurate belum diatur di server. Minta IT mengaturnya" };
    const s = await getAccurateSession(userId).catch(() => null);
    if (!s?.accessToken || !s.sessionHost || !s.sessionId || !isAllowedAccurateHost(s.sessionHost)) {
        return { targetDb, galat: "Sesi Accurate akun robot tidak ada atau tidak lengkap. Masuk Accurate di halaman Sesi Accurate, lalu hubungkan lagi di Robot Heinz" };
    }
    if (String(s.databaseId ?? "") !== targetDb) {
        return { targetDb, galat: `Sesi Accurate akun robot terbuka pada database ${s.databaseId ?? "?"}, bukan database faktur. Masuk ulang di halaman Sesi Accurate dan pilih database faktur` };
    }
    const sesi = { sessionHost: s.sessionHost, sessionId: s.sessionId, accessToken: s.accessToken };
    const mati = await cekSesiBacaSaja(sesi);
    return mati ? { targetDb, galat: mati } : { sesi, targetDb };
}

/** Pengguna yang menekan = akun Accurate robot. Sesinya diuji dulu; kirim otomatis MATI sampai diaktifkan (uji satu faktur dulu). */
export async function hubungkanAkunAccurate(userId: string, nama: string) {
    const { galat } = await sesiRobot(userId);
    if (galat) throw new Error(galat);
    const lama = await bacaJson<AkunAccurate>("akun-accurate.json");
    await tulisJson("akun-accurate.json", { userId, nama, oleh: nama, diperbarui: new Date().toISOString(), aktif: lama?.userId === userId && lama.aktif } satisfies AkunAccurate);
}

export async function aturOtomatis(aktif: boolean, oleh: string) {
    const akun = await bacaJson<AkunAccurate>("akun-accurate.json");
    if (!akun) throw new Error("Hubungkan akun Accurate robot dulu");
    await tulisJson("akun-accurate.json", { ...akun, aktif, oleh, diperbarui: new Date().toISOString() });
}

/**
 * Satu zip -> antrean. Yang sudah di antrean dilewati diam-diam (zip diolah ulang tiap putaran); sisanya ditahan BERALASAN.
 * `selesai` = setiap invoice di zip sudah punya baris antrean atau pernah dibuang manusia: zip boleh dipindah ke selesai/.
 */
async function antrekanZip(nama: string, ekspor: ReturnType<typeof bacaEksporZip>, peta: PetaBerkas, akun: AkunAccurate) {
    const { calon: semua, ditahan } = susunFakturHeinz(ekspor, peta);
    // Tahanan tingkat susun (mapping, angka, jenis dokumen) menahan zip tetap aktif; tahanan tahap antre tercermin di cek baris antrean.
    const tahananSusun = ditahan.length;
    const calon = semua.filter((c) => c.orderDate >= MULAI_ROBOT);
    const tahan = (c: { invoiceNo: string; soNo: string }, reason: string) => ditahan.push({ invoiceNo: c.invoiceNo, soNo: c.soNo, reason });
    const bacaAda = async () => new Set((calon.length ? await db.select({ orderId: invoiceOutbox.orderId }).from(invoiceOutbox)
        .where(inArray(invoiceOutbox.orderId, calon.map((c) => c.key))) : []).map((row) => row.orderId));
    const dibuang = await pernahDibuang(db, calon.map((c) => c.key));
    const tuntas = (ada: Set<string>) => tahananSusun === 0 && calon.every((c) => ada.has(c.key) || dibuang.has(c.key));

    const ada = await bacaAda();
    const baru = calon.filter((c) => !ada.has(c.key));
    if (!baru.length) return { queued: 0, ditahan, selesai: tuntas(ada) };

    // Faktur buatan tangan admin (keterangan = IN-…, tanpa charField1) dikenali dari cache faktur pelanggan yang sama. Hanya nomor
    // INVOICE: keterangan admin memuat IN-…, bukan nomor SO, dan satu SO bisa punya beberapa invoice.
    // ponytail: cache hanya membawa keterangan untuk baris dari webhook (detail.do) — batas yang sama dengan jalur laporan principal.
    // Penjaga utama: invoice sebelum MULAI_ROBOT tidak pernah disentuh, dan invoice yang diekspor robot tidak ikut ekspor admin.
    const tgl = sql`substr(${salesInvoiceCache.transDate}, 7, 4) || substr(${salesInvoiceCache.transDate}, 4, 2) || substr(${salesInvoiceCache.transDate}, 1, 2)`;
    const faktur = await db.select({ number: salesInvoiceCache.number, customerNo: salesInvoiceCache.customerNo, raw: salesInvoiceCache.rawData })
        .from(salesInvoiceCache).where(and(
            inArray(salesInvoiceCache.customerNo, [...new Set(baru.map((c) => c.customerNo))]),
            sql`${tgl} >= ${baru.map((c) => c.orderDate.replace(/-/g, "")).sort()[0]}`,
            sql`${salesInvoiceCache.rawData}::text ~ ${baru.map((c) => lolosRegex(c.invoiceNo)).join("|")}`,
        ));
    const master = await accurateUnits();
    if (!master.units) throw new Error(master.error);
    const pegawai = new Map((await db.select({ number: accurateEmployee.number, id: accurateEmployee.id }).from(accurateEmployee)
        .where(and(inArray(accurateEmployee.number, [...new Set(baru.map((c) => c.salesman))]),
            eq(accurateEmployee.salesman, true), eq(accurateEmployee.suspended, false)))).map((row) => [row.number, row.id]));

    const entries = [];
    for (const c of baru) {
        if (dibuang.has(c.key)) { tahan(c, "pernah dibuang dari Antrean Faktur; robot tidak memasukkannya lagi"); continue; }
        const luar = faktur.filter((row) => row.customerNo === c.customerNo && fakturLuarAntrean(row.raw, c.invoiceNo, c.key))
            .map((row) => row.number || "(tanpa nomor)");
        if (luar.length) { tahan(c, `sudah difakturkan di Accurate di luar antrean: ${luar.join(", ")}`); continue; }
        const cabang = await resolveOrderBranch(c.customerNo);
        if (!cabang.branch) { tahan(c, cabang.error); continue; }
        try {
            const payload = payloadHeinz(c, { unitIds: master.units, branchId: cabang.branch.branchId, typeAutoNumber: cabang.branch.autoNumberId,
                masterSalesmanId: pegawai.get(c.salesman) });
            entries.push({ orderId: c.key, customerNo: c.customerNo, orderDate: c.orderDate, payload });
        } catch (error) {
            tahan(c, pesanGalat(error));
        }
    }
    if (!entries.length) return { queued: 0, ditahan, selesai: false };
    const pencari = await pencariPenekan(db, akun.userId);
    const hasil = await antrekan(db, { entries, actor: `robot-heinz:${akun.nama}`, targetDb: pencari.targetDb, cari: pencari.cari, detail: { sumber: "robot-heinz", berkas: nama } });
    for (const b of hasil.blocked) {
        const c = baru.find((satu) => satu.key === b.orderId);
        if (c) tahan(c, b.reason);
    }
    return { queued: hasil.queued.length, ditahan, selesai: tuntas(await bacaAda()) };
}

let berjalan: Promise<HasilPutaran> | null = null;

/** Satu putaran robot faktur. Satu proses = satu putaran pada satu waktu (cron dan tombol layar berbagi). */
export function putaranFakturHeinz(opsi: { kirimSatu?: boolean } = {}): Promise<HasilPutaran> {
    berjalan ??= jalankan(opsi).finally(() => { berjalan = null; });
    return berjalan;
}

async function jalankan(opsi: { kirimSatu?: boolean }): Promise<HasilPutaran> {
    const hasil: HasilPutaran = { waktu: new Date().toISOString(), diekspor: 0, diantrekan: 0, terkirim: 0, tidakPasti: 0, ditolak: 0, ditahan: [], galat: [] };
    const selesai = async (berhenti?: string) => {
        if (berhenti) hasil.berhenti = berhenti;
        await tulisJson("terakhir.json", hasil);
        await appendFile(path.join(DIR, "riwayat.jsonl"), `${JSON.stringify({ ...hasil, faktur: undefined })}\n`);
        return hasil;
    };
    const peta = await bacaJson<PetaSimpan>("peta.json");
    if (!peta) return selesai("Mapping Heinz.xlsx belum dimuat");
    const akun = await bacaJson<AkunAccurate>("akun-accurate.json");
    if (!akun) return selesai("Akun Accurate robot belum dihubungkan");
    // Sesi diperiksa SEBELUM ekspor: ekspor menandai invoice di Dome, jadi jangan mengekspor bila faktur pasti tidak bisa dikirim.
    const { sesi, targetDb, galat } = await sesiRobot(akun.userId);
    if (!sesi) return selesai(galat);

    // 1. Ekspor invoice baru (selalu sejak MULAI_ROBOT: Dome hanya memberi yang belum diekspor). Zip disimpan DULU; gagal di tahap
    //    mana pun sesudahnya tidak menghilangkan invoice.
    let zip: Uint8Array | null = null;
    try {
        zip = await eksporInvoiceDome(MULAI_ROBOT, hariWita());
    } catch (error) {
        hasil.galat.push(`Mengambil invoice Dome: ${pesanGalat(error)}`);
    }
    if (zip) {
        const isi = zip;
        try {
            await mkdir(DIR_EKSPOR, { recursive: true });
            await writeFile(path.join(DIR_EKSPOR, `${hasil.waktu.replace(/[-:.]/g, "")}.zip`), isi);
        } catch (error) {
            // Dome SUDAH menandai invoice-nya diekspor; tanpa zip robot tidak akan melihatnya lagi. Sebut nomornya agar bisa diekspor ulang.
            const nomor = (() => { try { return bacaEksporZip(isi).invoices.map((i) => i.invoice_number).join(", "); } catch { return "(zip tidak terbaca)"; } })();
            hasil.galat.push(`Zip ekspor tidak tersimpan (${pesanGalat(error)}). Invoice ${nomor} sudah ditandai diekspor di Dome: ekspor ulang `
                + "dengan centang \"Termasuk dokumen-dokumen yang di-ekspor sebelumnya\" lalu serahkan ke admin TI");
        }
    }

    // 2. Zip yang belum tuntas -> antrean (idempoten); yang tuntas dipindah ke selesai/, yang tidak terbaca ke rusak/ (disimpan,
    //    dilaporkan sekali; bukan galat tiap putaran).
    const pindah = async (nama: string, ke: string) => { await mkdir(ke, { recursive: true }); await rename(path.join(DIR_EKSPOR, nama), path.join(ke, nama)); };
    const zipList = (await readdir(DIR_EKSPOR).catch(() => [] as string[])).filter((nama) => nama.endsWith(".zip")).sort();
    for (const nama of zipList) {
        let ekspor: ReturnType<typeof bacaEksporZip>;
        try {
            ekspor = bacaEksporZip(await readFile(path.join(DIR_EKSPOR, nama)));
            if (nama.startsWith(hasil.waktu.replace(/[-:.]/g, ""))) hasil.diekspor = ekspor.invoices.length;
        } catch (error) {
            hasil.galat.push(`${nama} tidak terbaca (${pesanGalat(error)}); dipindah ke data/heinz/ekspor/rusak/ untuk diperiksa admin TI`);
            await pindah(nama, path.join(DIR_EKSPOR, "rusak")).catch(() => undefined);
            continue;
        }
        try {
            const r = await antrekanZip(nama, ekspor, peta, akun);
            hasil.diantrekan += r.queued;
            hasil.ditahan.push(...r.ditahan);
            if (r.selesai) await pindah(nama, DIR_SELESAI);
        } catch (error) {
            hasil.galat.push(`${nama}: ${pesanGalat(error)}`);
        }
    }

    // 3. Kirim baris HEINZ yang menunggu — hanya bila diaktifkan, atau uji satu faktur dari layar.
    if (!akun.aktif && !opsi.kirimSatu) return selesai();
    const antre = await db.select({ orderId: invoiceOutbox.orderId }).from(invoiceOutbox)
        .where(and(eq(invoiceOutbox.state, "queued"), eq(invoiceOutbox.tahanKredit, false), like(invoiceOutbox.orderId, "HEINZ:%")))
        .orderBy(asc(invoiceOutbox.createdAt)).limit(opsi.kirimSatu ? 1 : BATAS_KIRIM);
    if (antre.length) {
        const kirim = await sendQueuedInvoices(sesi, { targetDb, limit: antre.length, orderIds: antre.map((row) => row.orderId), actor: `robot-heinz:${akun.nama}` });
        hasil.terkirim = kirim.sent; hasil.tidakPasti = kirim.unknown; hasil.ditolak = kirim.rejected;
        if (kirim.error) hasil.galat.push(`Kirim ke Accurate: ${kirim.error}`);
        hasil.faktur = kirim.results.map((r) => ({ orderId: r.orderId, state: r.state, number: r.number, error: r.error }));
    }
    return selesai();
}
