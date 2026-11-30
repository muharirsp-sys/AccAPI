/*
 * Tujuan: Baris "invoice items" hasil Ekspor invoice DOME (Heinz) -> baris faktur ternormalisasi untuk Accurate.
 * Caller: belum ada — baru aturannya; penyambungan ke Order Principal menunggu keputusan owner.
 * Dependensi: tidak ada. Main Functions: siapkanPeta, fixBarisHeinz, parseInvoiceHeinz.
 * Side Effects: Tidak ada — murni, tanpa DB dan tanpa jaringan.
 *
 * Aturannya BUKAN karangan: disalin kolom demi kolom dari workbook yang dipakai admin Heinz selama ini
 * (`Integrasi\Heinz\Heinz.xlsx`, sheet "Detail", kolom Disc. 1 … FixB Harga Win, dibaca 28 Nov 2026).
 * Menyimpang dari situ berarti faktur hasil sistem tidak akan sama dengan faktur yang selama ini terbit.
 *
 * Mapping-nya satu tabel (sheet "Mapping Satuan"), dibaca DUA arah, dan keduanya "yang pertama ketemu" seperti VLOOKUP:
 *   SKU distributor -> satuan terkecil + kode barang Accurate ("Kd Win")
 *   kode barang Accurate -> kode principal acuan + ISI karton (baris PERTAMA untuk kode barang itu)
 * Karena itu ISI yang dipakai bisa bukan ISI di baris SKU-nya sendiri — sengaja, begitulah workbook-nya.
 */

export type BarisMapping = { kodeBarangWin: string; kodePcpl: string; satuan: string; isi: number; kdWin: string };
export type PetaHeinz = {
    sku: Map<string, { satuan: string; kodeWin: string }>;
    win: Map<string, { kodePcpl: string; isi: number }>;
};

const text = (value: unknown) => String(value ?? "").trim();
const num = (value: unknown) => {
    if (typeof value === "number") return value;
    const raw = text(value);
    return raw === "" ? Number.NaN : Number(raw);
};

/** Baris mapping apa adanya -> dua peta "pertama ketemu". Baris tanpa kode dilewati. */
export function siapkanPeta(rows: BarisMapping[]): PetaHeinz {
    const peta: PetaHeinz = { sku: new Map(), win: new Map() };
    for (const row of rows) {
        const kodePcpl = text(row.kodePcpl);
        const kodeBarangWin = text(row.kodeBarangWin);
        if (kodePcpl && !peta.sku.has(kodePcpl)) peta.sku.set(kodePcpl, { satuan: text(row.satuan), kodeWin: text(row.kdWin) });
        if (kodeBarangWin && !peta.win.has(kodeBarangWin)) peta.win.set(kodeBarangWin, { kodePcpl, isi: Number(row.isi) });
    }
    return peta;
}

export type ItemDome = Record<string, unknown>;
export type BarisHeinz = {
    rowNumber: number;
    invoiceNo: string;
    lineNumber: string;
    sku: string;
    itemNo: string;
    /** Apa adanya dari ekspor. */
    reportUnit: string;
    reportQty: number;
    reportPrice: number;
    /** Hasil FixB Qty Win / FixB Sat Win; harga = FixB Harga Win DIBULATKAN 1 desimal (lihat satuDesimal). */
    qty: number;
    unit: string;
    price: number;
    /** Disc. 1–3 dari "a+b+c"; yang nol tidak ikut. Disc. 4–5 di workbook selalu 0. */
    discounts: { position: number; percent: number }[];
};

/** Kode principal yang oleh workbook selalu ditulis PCS, apa pun hasil pembagiannya. */
const SELALU_PCS = "900053";

/**
 * Verbatim dari workbook (kolom Dummy Qty 1 … FixB Harga Win):
 *   Dummy 1   = eaches bila satuan mapping "KRT", selain itu eaches / ISI
 *   FixB Qty  = Dummy 1 bila bulat, selain itu eaches
 *   FixB Sat  = "PCS" bila kode acuan 900053; "JRG" bila satuan mapping JRG; "KRT" bila Dummy 1 bulat; selain itu satuan mapping
 *   FixB Harga= harga apa adanya bila unit ekspor CTN & hasil KRT; ISI × harga bila unit bukan CTN & hasil KRT; selain itu harga apa adanya
 * Urutan cabang FixB Sat sengaja TIDAK dirapikan: JRG yang pembagiannya bulat tetap ditulis JRG dengan qty hasil bagi.
 */
export function fixBarisHeinz(input: { eaches: number; unit: string; price: number; satuan: string; isi: number; kodeAcuan: string }) {
    const dummy = input.satuan === "KRT" ? input.eaches : input.eaches / input.isi;
    const bulat = Number.isInteger(dummy);
    const unit = input.kodeAcuan === SELALU_PCS ? "PCS" : input.satuan === "JRG" ? "JRG" : bulat ? "KRT" : input.satuan;
    const price = unit === "KRT" && input.unit !== "CTN" ? input.isi * input.price : input.price;
    return { qty: bulat ? dummy : input.eaches, unit, price };
}

/**
 * Harga satuan yang masuk Accurate = `Number.Round(FixB Harga, 1, RoundingMode.AwayFromZero)` di Power Query `ToAccurateNew`
 * (69.189,12 → 69.189,1; 17.156,25 → 17.156,3). Terbukti 30 Nov 2026: 137/137 baris faktur HZ02762–02778 sama persis.
 * ponytail: +1e-6 menyerap galat biner hasil kali (1441.44 × 48); harga Dome paling banyak 4 desimal, jadi tidak menggeser nilai sah.
 */
export const satuDesimal = (nilai: number) => Math.sign(nilai) * Math.round(Math.abs(nilai) * 10 + 1e-6) / 10;

/** "0+23.68+0" -> [0, 23.68, 0]; kosong -> tanpa diskon; bentuk lain -> null (ditahan, bukan ditebak). */
function diskon(raw: string): number[] | null {
    if (raw === "") return [0, 0, 0];
    const bagian = raw.split("+").map((satu) => Number(satu.trim()));
    return bagian.length === 3 && bagian.every((nilai) => Number.isFinite(nilai) && nilai >= 0 && nilai <= 100) ? bagian : null;
}

/**
 * Baris ekspor -> baris ternormalisasi. Gagal tertutup: SKU tanpa mapping, ISI ≤ 0, angka tak terbaca, atau diskon
 * berbentuk lain menahan INVOICE-nya utuh — faktur yang terbit kurang baris tidak bisa ditambal (aturan yang sama
 * dengan Kino dan Godrej).
 */
export function parseInvoiceHeinz(items: ItemDome[], peta: PetaHeinz) {
    const lines: BarisHeinz[] = [];
    const unmapped = new Set<string>();
    const held = new Map<string, string[]>();
    const tahan = (invoiceNo: string, sebab: string) => held.set(invoiceNo, [...(held.get(invoiceNo) ?? []), sebab]);

    items.forEach((item, index) => {
        const rowNumber = index + 2;
        const invoiceNo = text(item.invoice_number);
        if (!invoiceNo) return;
        const sku = text(item.distributor_stock_keeping_unit);
        const dariSku = peta.sku.get(sku);
        const dariWin = dariSku ? peta.win.get(dariSku.kodeWin) : undefined;
        if (!dariSku?.satuan || !dariSku.kodeWin || !dariWin) {
            unmapped.add(sku);
            tahan(invoiceNo, `baris ${rowNumber}: SKU ${sku} belum lengkap di mapping (satuan / kode barang / ISI)`);
            return;
        }
        const eaches = num(item.eaches_quantity);
        const price = num(item.unit_price);
        if (!Number.isFinite(eaches) || !Number.isFinite(price) || eaches <= 0 || price < 0 || !(dariWin.isi > 0)) {
            tahan(invoiceNo, `baris ${rowNumber} (${sku}): kuantitas, harga, atau ISI tidak terbaca atau tidak wajar`);
            return;
        }
        const persen = diskon(text(item.discount_percentage));
        if (!persen) {
            tahan(invoiceNo, `baris ${rowNumber} (${sku}): diskon "${text(item.discount_percentage).slice(0, 30)}" bukan bentuk a+b+c`);
            return;
        }
        const reportUnit = text(item.unit);
        const fixed = fixBarisHeinz({ eaches, unit: reportUnit, price, satuan: dariSku.satuan, isi: dariWin.isi, kodeAcuan: dariWin.kodePcpl });
        lines.push({
            rowNumber, invoiceNo, lineNumber: text(item.line_number), sku, itemNo: dariSku.kodeWin,
            reportUnit, reportQty: eaches, reportPrice: price,
            qty: fixed.qty, unit: fixed.unit, price: satuDesimal(fixed.price),
            discounts: persen.map((percent, at) => ({ position: at + 1, percent })).filter((entry) => entry.percent > 0),
        });
    });

    const issues = [...held].map(([invoiceNo, sebab]) =>
        `Invoice ${invoiceNo} ditahan utuh (${lines.filter((line) => line.invoiceNo === invoiceNo).length} baris lain ikut ditahan): ${sebab.join("; ")}.`);
    const kept = lines.filter((line) => !held.has(line.invoiceNo));
    if (items.length && kept.length === 0) issues.push("Tidak ada satu pun baris yang bisa dipakai dari ekspor ini.");
    return { lines: kept, issues, unmappedProducts: [...unmapped].sort() };
}
