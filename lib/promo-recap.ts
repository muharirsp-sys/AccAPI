/*
 * Tujuan: Membongkar diskon NYATA dari faktur Accurate (hasil webhook) dan menyandingkannya
 *         dengan aturan promo terbit, jadi rekap per program untuk akhir bulan.
 * Caller: app/api/promo-recap.
 * Dependensi: lib/principal-validation (pecahan diskon per posisi). Murni — tanpa DB/jaringan.
 * Main Functions: invoiceLines, recap.
 * Side Effects: Tidak ada.
 *
 * Kenapa dari webhook: `sales_invoice.raw_data` adalah jawaban Accurate sendiri (detail.do),
 * bukan hitungan kita. Rekap yang dibangun dari angka kita sendiri hanya membuktikan bahwa
 * kita konsisten dengan diri sendiri — bukan bahwa fakturnya benar.
 *
 * Dua hal yang TIDAK boleh dianggap nol tanpa dihitung:
 * - diskon posisi 6+ (TAK BERTUAN), dan
 * - klaim principal yang tidak punya aturan terbit.
 * Gerbang kita memang menahan keduanya sebelum faktur naik, tetapi faktur juga bisa dibuat
 * langsung di Accurate di luar jalur ini. Angka nol harus DIBUKTIKAN, bukan diasumsikan.
 */
import { bonusQuota, isBonusLine, JARINGAN_POSISI_BEBAS, matchBonusRule, matchTariff, outletAllowed, outletListsOn, OWNER,
    splitDiscounts, TOLERANCE, TOLERANSI_NOTA, type BonusQuota, type DiscountAt, type OutletMember } from "@/lib/principal-validation";

export type PromoRule = {
    /** `promo_rule.id`. Rujukan keputusan Normalisasi Diskon; aturan tanpa id tidak bisa dirujuk. */
    id?: number;
    principal: string;
    suratProgram: string;
    promoLabel: string;
    promoGroup: string;
    /** Kosong = aturan tingkat FAKTUR (berlaku semua barang), mis. program MSG. */
    itemCode: string;
    /** Kosong = berlaku semua pelanggan. Terisi = tarif Discount Reguler milik satu outlet. */
    customerCode: string;
    periodStart: string | null;
    periodEnd: string | null;
    benefitType: string;
    benefitValue: string;
    benefitUnit: string;
    /** PRINCIPAL (bisa ditagihkan) atau DISTRIBUTOR (tanggungan sendiri). */
    benefitBeban: string;
    tierNo: number;
    /** Ambang pemicu; `triggerUnit` RP = nilai belanja. */
    triggerQty: number;
    triggerUnit: string;
    /** Daftar outlet peserta (`promo_outlet.list_name`); kosong = berlaku semua outlet. */
    outletList?: string;
    /** INCLUDE = hanya peserta daftar; EXCLUDE = semua kecuali peserta. */
    outletListMode?: string;
    /** Hanya PO pertama per outlet per barang (`promo_rule.first_po`). Lihat `pemberianPertama`. */
    firstPo?: boolean;
};


export type InvoiceLine = {
    invoiceNo: string;
    invoiceId: string;
    transDate: string;
    customerNo: string;
    /** Cabang faktur = principal pemiliknya; ruang nama yang sama dengan `promo_rule.principal`. */
    branchName: string;
    customerName: string;
    itemCode: string;
    itemName: string;
    quantity: number;
    /**
     * Jumlah dalam SATUAN TERKECIL. Faktur mencampur BTL dan KRT pada barang yang sama
     * (INV/2609/KN00453: beli 12 KRT isi 72, bonus 28 BTL), jadi kuota bonus tidak bisa
     * dihitung dari `quantity` mentah — 12 akan dibandingkan dengan ambang 30 pcs.
     */
    baseQuantity: number;
    unitPrice: number;
    gross: number;
    discounts: DiscountAt[];
    cashDiscount: number;
    /** `detailItem[].id` Accurate: kunci baris yang tetap walau urutan baris faktur berubah. */
    lineId: string;
    /** Nama satuan baris (`detailItem[].itemUnit.name`), mis. KRT; kosong bila Accurate tidak mengirimnya. */
    unit?: string;
};

const cents = (value: number) => Math.round(value * 100) / 100;
/** Principal yang kolom diskonnya tetap menyatakan penanggung (1-3 distributor, 4-5 principal); sama dengan `POSISI_LAMA` di summary_rules.py. */
const POSISI_KETAT = /KINO|DAHLIA|FORISA/i;
/** Satuan karton: ambang bonus di surat ("beli 3 DUS") dibandingkan dalam karton, bukan satuan terkecil. */
const KARTON = new Set(["KRT", "CTN", "DUS", "BOX"]);

function safeParse(raw: string): unknown {
    try {
        const once = JSON.parse(raw);
        // Bisa berlapis dua kalau suatu saat disimpan ulang; urai sekali lagi, lalu berhenti.
        return typeof once === "string" ? JSON.parse(once) : once;
    } catch {
        return null;
    }
}
const num = (value: unknown) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};

/** Accurate menulis tanggal faktur dd/MM/yyyy; rekap butuh yyyy-MM-dd untuk dibandingkan. */
export function isoDate(raw: string): string {
    const value = String(raw ?? "").trim();
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
    return match ? `${match[3]}-${match[2]}-${match[1]}` : value.slice(0, 10);
}

/**
 * `raw_data` satu faktur -> baris barang beserta diskonnya.
 *
 * Rantai persen Accurate ("4+2.25") dibaca APA ADANYA dan urutannya = POSISI diskon, karena
 * posisi itulah yang menentukan siapa menanggung. Menjumlahkannya lebih dulu menghapus
 * informasi yang justru dicari rekap ini.
 */
export function invoiceLines(raw: unknown): InvoiceLine[] {
    // `sales_invoice.raw_data` bertipe jsonb tetapi ISINYA STRING: lib/sync menyimpannya
    // lewat JSON.stringify, jadi yang tersimpan adalah teks JSON, bukan objek (dibuktikan di
    // produksi 2026-09-12: `jsonb_typeof(raw_data)` = "string"). Tanpa penguraian ini rekap
    // membaca NOL baris dan melaporkan "tidak ada diskon" untuk faktur yang penuh diskon —
    // jawaban salah yang terlihat menenangkan.
    const parsed = typeof raw === "string" ? safeParse(raw) : raw;
    const invoice = (parsed ?? {}) as Record<string, unknown>;
    const details = Array.isArray(invoice.detailItem) ? invoice.detailItem : [];
    const invoiceNo = String(invoice.number ?? "");
    const invoiceId = String(invoice.id ?? "");
    const transDate = isoDate(String(invoice.transDate ?? ""));
    const customer = (invoice.customer ?? {}) as Record<string, unknown>;
    const customerNo = String(customer.customerNo ?? invoice.customerNo ?? "");
    const customerName = String(customer.name ?? "");
    const branchName = String(invoice.branchName ?? "");

    return details.map((entry) => {
        const detail = (entry ?? {}) as Record<string, unknown>;
        const item = (detail.item ?? {}) as Record<string, unknown>;
        const quantity = num(detail.quantity);
        const unitPrice = num(detail.unitPrice);
        // POSISI diambil dari urutan ASLI pada rantai, baru nol dibuang. Menyaring lebih dulu
        // menggeser posisi: "4+0+0+3" akan membuat 3% (klaim principal, posisi 4) terbaca
        // sebagai posisi 2 alias tanggungan distributor — salah beban, salah uang.
        const percents = String(detail.itemDiscPercent ?? "")
            .split("+")
            .map((part, index) => ({ position: index + 1, percent: Number(String(part).trim().replace(",", ".")) }))
            .filter((entry) => Number.isFinite(entry.percent) && entry.percent !== 0);
        return {
            invoiceNo, invoiceId, transDate, customerNo, customerName, branchName,
            itemCode: String(detail.itemNo ?? item.no ?? ""),
            itemName: String(item.name ?? detail.detailName ?? ""),
            quantity,
            // `quantityDefault` adalah jumlah satuan terkecil menurut Accurate sendiri;
            // `unitRatio` jadi cadangan bila suatu saat field itu tidak terkirim.
            baseQuantity: num(detail.quantityDefault) || cents(quantity * (num(detail.unitRatio) || 1)),
            unitPrice,
            gross: cents(quantity * unitPrice),
            discounts: percents,
            cashDiscount: num(detail.itemCashDiscount),
            lineId: String(detail.id ?? ""),
            unit: String(((detail.itemUnit ?? {}) as Record<string, unknown>).name ?? "").trim().toUpperCase(),
        };
    });
}

export type Bucket = "principal" | "distributor" | "sellin" | "unowned";

/**
 * Satu potongan yang sudah digolongkan — bahan kartu, rincian layar, DAN unduhan CSV sekaligus.
 * Satu bentuk untuk ketiganya supaya angka di kartu tidak mungkin berbeda dari rinciannya.
 */
export type DetailRow = {
    bucket: Bucket;
    invoiceNo: string;
    /** Id faktur Accurate; dipakai memisahkan faktur yang terbit lewat web dari yang tidak. */
    invoiceId: string;
    /**
     * Kunci baris faktur untuk keputusan normalisasi: id baris Accurate, atau `<faktur>#faktur`
     * untuk potongan tingkat faktur. Lihat `kunciNormalisasi`.
     */
    lineKey: string;
    transDate: string;
    branchName: string;
    customerNo: string;
    customerName: string;
    itemCode: string;
    itemName: string;
    /** Posisi kolom diskon yang menyumbang, mis. "4" atau "1+2"; "faktur" untuk potongan MSG. */
    positions: string;
    percent: number;
    amount: number;
    suratProgram: string;
    promoGroup: string;
    /** Kosong bila tidak ada yang perlu dijelaskan; terisi kalau tak bertuan. */
    reason: string;
    /** Baris tak bertuan: id aturan yang BOLEH jadi dasar normalisasi, per golongan. Lihat `alasanTakBerlaku`. */
    calonAturan?: Record<Golongan, number[]>;
    /** Baris yang dinormalisasi: id aturan dasarnya. */
    aturanId?: number;
    /** Baris tak bertuan yang PERNAH dinormalisasi tetapi keputusannya tidak dipakai: golongannya dulu. */
    bekasNormalisasi?: Golongan;
};

/** Golongan keputusan Normalisasi Diskon: Disc Claim (principal) atau Disc Distributor. */
export type Golongan = "principal" | "distributor";

/**
 * Keputusan manusia atas satu potongan tak bertuan (tabel `discount_normalization`).
 * `ruleKey` = `kunciAturan` dasar keputusannya (rujukan utama); `ruleId` = id saat diputuskan (jejak,
 * dan cadangan bila kunci kosong). Keduanya kosong = keputusan sebelum aturan wajib, TIDAK dipakai rekap.
 */
export type Putusan = { bucket: Golongan; amount: number; by: string; ruleId?: number | null; ruleKey?: string | null };

/**
 * Kunci ALAMI aturan — kolom yang sama dengan indeks unik `idx_promo_rule_key`. Impor Summary / Excel
 * MENGGANTI baris aturan (hapus + sisip, id baru); kunci ini tetap sama selama surat, kelompok,
 * barang, outlet, dan tingkatnya sama. Karena itu keputusan normalisasi merujuk lewat kunci, bukan id
 * (keputusan pengguna 2 Okt 2026). Isi aturannya tetap dinilai ulang tiap rekap (`alasanTakBerlaku`).
 * Akhiran "[s.d. TANGGAL]" milik versi lama (lib/promo-persetujuan-db.ts `muat`) dibuang supaya keputusan atas faktur lama tidak gugur.
 */
export const kunciAturan = (rule: Pick<PromoRule, "principal" | "suratProgram" | "promoGroup" | "itemCode" | "customerCode" | "tierNo">) =>
    JSON.stringify([rule.principal, rule.suratProgram, rule.promoGroup.replace(/ \[s\.d\. [0-9-]{10}\]$/, ""), rule.itemCode, rule.customerCode, rule.tierNo]);

/**
 * Kunci satu potongan: baris faktur + posisi. Satu baris bisa punya dua potongan tak bertuan
 * (posisi 1-3 dan 4-5) yang diputuskan berbeda, jadi posisinya ikut.
 */
export const kunciNormalisasi = (row: { lineKey: string; positions: string }) => `${row.lineKey}|${row.positions}`;

/** PPN yang dipakai mengembalikan potongan tingkat faktur ke nilai surat programnya. */
export const PPN = 0.11;

const inPeriod = (rule: { periodStart?: string | null; periodEnd?: string | null }, date: string) =>
    (!rule.periodStart || rule.periodStart <= date) && (!rule.periodEnd || date <= rule.periodEnd);

/**
 * Aturan per BARANG yang membenarkan potongan sebesar `percent` atas beban `beban`.
 *
 * Beban IKUT dicocokkan: aturan principal tidak boleh membenarkan potongan yang duduk di posisi
 * distributor, dan sebaliknya. Posisi menyatakan siapa yang DIMAKSUD menanggung; aturan
 * menyatakan apakah maksud itu sah.
 */
export function ruleFor(line: InvoiceLine, rules: PromoRule[], beban: string | string[], percent: number): PromoRule | null {
    if (percent <= 0) return null;
    const boleh = Array.isArray(beban) ? beban : [beban];
    return rules.find((rule) => rule.itemCode === line.itemCode && !rule.customerCode
        && boleh.includes(rule.benefitBeban)
        && rule.benefitType === "DISC_PCT"
        && inPeriod(rule, line.transDate)
        && Math.abs(cents(Number(rule.benefitValue) - percent)) <= 0.01) ?? null;
}

/**
 * Tarif Discount Reguler outlet ini (butir 4.10) yang menjelaskan SELURUH potongan distributor
 * pada baris faktur. Tarifnya melekat pada OUTLET dan berlaku semua barang, jadi tidak pernah
 * ketemu lewat `ruleFor` yang mencocokkan per barang.
 *
 * Kode outlet pada faktur Accurate membawa akhiran cabang (`C-MA0056-KN`) sedangkan tarifnya
 * tercetak dengan kode internal (`C-MA0056`), jadi dicocokkan dengan awalan — bukan sama persis.
 */
export function tariffFor(line: InvoiceLine, rules: PromoRule[], owner: "distributor" | "principal" = "distributor"): PromoRule[] | null {
    if (!line.customerNo) return null;
    const tarif = rules.filter((rule) => rule.customerCode && inPeriod(rule, line.transDate) && milikOutlet(rule, line.customerNo));
    return tarif.length ? matchTariff(line.discounts, tarif, owner) : null;
}

/** `C-MA0056-KN` (faktur) milik tarif `C-MA0056`: kodenya sama, atau berawalan kode + "-". */
function milikOutlet(rule: PromoRule, customerNo: string) {
    const no = customerNo.toUpperCase();
    const code = rule.customerCode.toUpperCase();
    return Boolean(code) && (no === code || no.startsWith(`${code}-`));
}

/**
 * Masa berlaku aturan BERSINGGUNGAN dengan rentang `dari`..`sampai` (saringan Periode di Aturan
 * Promo). Ujung yang kosong = tak terbatas, di aturan maupun di saringan: surat 15 Sep - 15 Okt
 * ikut tampil untuk saringan September, dan aturan tanpa tanggal akhir tampil di periode mana pun.
 */
export const bersinggungan = (rule: { periodStart?: string | null; periodEnd?: string | null }, dari = "", sampai = "") =>
    (!sampai || !rule.periodStart || rule.periodStart <= sampai) && (!dari || !rule.periodEnd || dari <= rule.periodEnd);

/** Baris rekap yang dibaca penjaga normalisasi — bentuk `DetailRow`, atau isian layar yang sama. */
export type KonteksPotongan = Pick<DetailRow, "branchName" | "transDate" | "customerNo" | "itemCode" | "invoiceId" | "invoiceNo" | "positions">;

/**
 * Kenapa `rule` TIDAK bisa menjadi dasar normalisasi `golongan` atas satu potongan tak bertuan;
 * `null` = bisa. Satu fungsi untuk tiga tempat — calon di layar, penjaga simpan di API, dan
 * penerapan di `recap` — supaya ketiganya tidak pernah menjawab berbeda.
 *
 * "Berlaku" memakai dimensi yang SUDAH dipakai rekap ini: principal (= cabang faktur), tanggal
 * faktur di dalam periode, outlet (daftar peserta; tarif milik outlet itu), BENTUK potongan
 * (potongan rupiah tingkat faktur hanya oleh aturan tingkat faktur — `fakturRuleFor`; potongan
 * per barang hanya oleh aturan barang itu atau tarif outlet — `ruleFor`/`tariffFor`), PO
 * pertama, dan BEBAN: Disc Claim butuh aturan PRINCIPAL, Disc Distributor butuh DISTRIBUTOR.
 * NILAI dan POSISI sengaja tidak dicocokkan — kalau cocok, potongannya tidak akan tak bertuan.
 * Selisih itulah yang diputuskan manusia, dengan aturan ini sebagai dasarnya.
 */
export function alasanTakBerlaku(
    rule: PromoRule, row: KonteksPotongan, golongan: Golongan, lists: Map<string, Set<string>>,
    /** Pemberian PO pertama. Penjaga simpan tidak punya riwayatnya; syarat itu lalu dinilai `recap`. */
    pertama?: Map<string, Pemberian>,
): string | null {
    const beban = golongan === "principal" ? "PRINCIPAL" : "DISTRIBUTOR";
    if (rule.benefitBeban !== beban) {
        return `aturan beban ${rule.benefitBeban.toLowerCase()}, sedangkan ${golongan === "principal" ? "Disc Claim" : "Disc Distributor"} `
            + `butuh aturan beban ${beban.toLowerCase()}`;
    }
    if (rule.principal.trim().toUpperCase() !== row.branchName.trim().toUpperCase()) {
        return `aturan milik ${rule.principal}, faktur milik ${row.branchName || "(cabang kosong)"}`;
    }
    if (!inPeriod(rule, row.transDate)) {
        return `tanggal faktur ${row.transDate} di luar periode aturan ${rule.periodStart ?? "awal"} s/d ${rule.periodEnd ?? "dicabut"}`;
    }
    if (!outletAllowed(rule, row.customerNo, lists)) {
        return `outlet ${row.customerNo} ${rule.outletListMode === "EXCLUDE" ? "peserta" : "bukan peserta"} daftar ${rule.outletList}`;
    }
    const aturanFaktur = !rule.itemCode && !rule.customerCode;
    if (row.positions === "faktur" && !aturanFaktur) return "potongan tingkat faktur hanya bisa didasari aturan tingkat faktur (seluruh nota)";
    if (row.positions !== "faktur" && aturanFaktur) return "aturan tingkat faktur (seluruh nota) tidak mendasari potongan per barang";
    if (rule.customerCode && !milikOutlet(rule, row.customerNo)) return `tarif milik outlet ${rule.customerCode}, bukan ${row.customerNo}`;
    if (!rule.customerCode && rule.itemCode && rule.itemCode !== row.itemCode) {
        return `aturan untuk barang ${rule.itemCode}, bukan ${row.itemCode || "potongan tingkat faktur"}`;
    }
    if (rule.firstPo && pertama) {
        const grant = pertama.get(kunciPertama(row.customerNo, row.itemCode, rule.suratProgram));
        if (grant?.invoiceId !== (row.invoiceId || row.invoiceNo)) {
            return `hanya untuk PO pertama; outlet ini sudah mendapatkannya di ${grant?.invoiceNo ?? "faktur lain"}`;
        }
    }
    return null;
}

/** Faktur yang PERTAMA memberi potongan aturan first-PO kepada satu outlet untuk satu barang. */
export type Pemberian = { invoiceId: string; invoiceNo: string; transDate: string };

export const kunciPertama = (customerNo: string, itemCode: string, suratProgram: string) =>
    `${customerNo.toUpperCase()}|${itemCode}|${suratProgram}`;

/** Bagian aturan yang dibaca penjaga first PO; `PromoRule` maupun `PublishedRule` gerbang memenuhinya. */
export type AturanPertama = {
    firstPo?: boolean; itemCode: string; benefitType: string; benefitValue: string; suratProgram: string;
    periodStart?: string | null; periodEnd?: string | null;
    outletList?: string; outletListMode?: string; channel?: string;
};

/**
 * Outlet ini PESERTA aturan itu pada tanggal itu: saringan yang sama dengan pencocokan aturan
 * biasa pemanggilnya (gerbang: daftar + channel; Rekap: daftar). Wajib, bukan opsional: tanpa
 * saringan ini surat listing Indomaret BP2609008707 (daftar peserta 9 outlet Indomaret) menahan
 * Lotte Mart C-LO0013, dan tarif 3% outlet itu tercatat sebagai "PO pertama sudah dipakai"
 * (INV/2610/KN01059, laporan pengguna 23 Nov 2026).
 */
export type BerhakAturan = (rule: AturanPertama, customerNo: string, date: string) => boolean;

/** `BerhakAturan` dari daftar outlet peserta saja (cara Rekap Promo menyaring aturan per outlet). */
export function berhakDaftar(members: OutletMember[]): BerhakAturan {
    const perTanggal = new Map<string, Map<string, Set<string>>>();
    return (rule, customerNo, date) => {
        if (!perTanggal.has(date)) perTanggal.set(date, outletListsOn(members, date));
        return outletAllowed(rule, customerNo, perTanggal.get(date)!);
    };
}

/**
 * Outlet yang MUNGKIN berhak atas aturan first-PO (gabungan anggota semua daftarnya, tanggal berapa pun), supaya riwayat faktur dibaca
 * untuk mereka saja. Hanya penyaring awal: `berhak` tetap penentunya per tanggal. Aturan tanpa daftar, atau EXCLUDE (berlaku untuk semua
 * SELAIN anggota), tidak bisa dibatasi -> semua outlet lolos.
 */
export function outletPertama(rules: AturanPertama[], members: OutletMember[]): (customerNo: string) => boolean {
    const daftar = new Set<string>();
    for (const rule of rules) {
        const nama = String(rule.outletList ?? "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
        if (!nama.length || String(rule.outletListMode ?? "").trim().toUpperCase() === "EXCLUDE") return () => true;
        nama.forEach((x) => daftar.add(x));
    }
    const kode = [...new Set(members.filter((m) => daftar.has(m.listName.trim().toUpperCase())).map((m) => m.customerCode.trim().toUpperCase()).filter(Boolean))];
    return (customerNo) => {
        const no = customerNo.trim().toUpperCase();
        return kode.some((k) => no === k || no.startsWith(`${k}-`));
    };
}

const bawaPersen = (rule: AturanPertama, discounts: DiscountAt[]) =>
    discounts.some((entry) => entry.amount === undefined && Math.abs(cents(Number(rule.benefitValue) - entry.percent)) <= 0.01);

/**
 * PO PERTAMA per outlet x barang x surat untuk aturan `firstPo`: faktur paling awal (tanggal, lalu
 * nomor) yang baris barangnya MEMBAWA persen aturan itu, dalam periode aturannya. Posisinya tidak
 * dinilai di sini — "sudah pernah dapat" berarti potongannya sudah diberikan, di kolom mana pun.
 *
 * Satu fungsi untuk gerbang dan Rekap Promo, supaya keduanya tidak pernah menjawab berbeda tentang
 * faktur mana yang pertama. Batasnya: hanya faktur yang `raw_data`-nya memuat rincian baris yang
 * terlihat; faktur tanpa rincian (lihat webhook-backfill) tidak bisa dihitung sebagai pemberian.
 */
export function pemberianPertama(lines: InvoiceLine[], rules: AturanPertama[], berhak: BerhakAturan): Map<string, Pemberian> {
    const aturan = rules.filter((rule) => rule.firstPo && rule.itemCode && rule.benefitType === "DISC_PCT");
    const hasil = new Map<string, Pemberian>();
    if (!aturan.length) return hasil;
    const urut = [...lines].sort((a, b) => a.transDate.localeCompare(b.transDate) || a.invoiceNo.localeCompare(b.invoiceNo));
    for (const line of urut) {
        for (const rule of aturan) {
            if (rule.itemCode !== line.itemCode || !inPeriod(rule, line.transDate)) continue;
            // Outlet bukan peserta tidak pernah MENERIMA potongan surat ini: persen yang sama di
            // fakturnya milik aturan lain (mis. tarif outlet), bukan pemberian PO pertama.
            if (!berhak(rule, line.customerNo, line.transDate)) continue;
            if (!bawaPersen(rule, line.discounts)) continue;
            const key = kunciPertama(line.customerNo, line.itemCode, rule.suratProgram);
            if (!hasil.has(key)) hasil.set(key, { invoiceId: line.invoiceId || line.invoiceNo, invoiceNo: line.invoiceNo, transDate: line.transDate });
        }
    }
    return hasil;
}

/** Satu baris SO di gerbang, sebatas yang dibutuhkan penjaga first PO. */
export type BarisSo = { key: string; soNo: string; soDate: string; customerNo: string | null; itemCode: string | null; discounts: DiscountAt[] };

/**
 * Penjaga first PO di GERBANG: baris SO yang membawa potongan aturan first-PO padahal outlet itu
 * sudah mendapatkannya -> temuan (barisnya ditahan). "Sudah" berarti salah satu dari dua:
 * - faktur di `riwayat` (lihat `pemberianPertama`) yang BUKAN faktur SO ini sendiri
 *   (`milikSendiri` = id faktur Accurate hasil SO batch ini; validasi ulang sesudah terbit tidak
 *   boleh menahan dirinya sendiri);
 * - SO yang lebih awal (tanggal, lalu nomor) di batch yang sama — dua SO pertama sekaligus
 *   hanya satu yang pertama.
 */
export function temuanPoPertama(
    baris: BarisSo[], rules: AturanPertama[], riwayat: Map<string, Pemberian>, milikSendiri: Set<string>, berhak: BerhakAturan,
): Map<string, string> {
    const aturan = rules.filter((rule) => rule.firstPo && rule.itemCode && rule.benefitType === "DISC_PCT");
    const temuan = new Map<string, string>();
    const soPertama = new Map<string, string>();
    const urut = [...baris].sort((a, b) => a.soDate.localeCompare(b.soDate) || a.soNo.localeCompare(b.soNo));
    for (const line of urut) {
        if (!line.customerNo || !line.itemCode) continue;
        for (const rule of aturan) {
            if (rule.itemCode !== line.itemCode || !inPeriod(rule, line.soDate) || !bawaPersen(rule, line.discounts)) continue;
            // Outlet bukan peserta: surat ini tidak berlaku baginya, jadi tidak ada "PO pertama" yang bisa terlewati.
            if (!berhak(rule, line.customerNo, line.soDate)) continue;
            const key = kunciPertama(line.customerNo, line.itemCode, rule.suratProgram);
            const grant = riwayat.get(key);
            if (grant && !milikSendiri.has(grant.invoiceId)) {
                temuan.set(line.key, `Surat ${rule.suratProgram} hanya untuk PO PERTAMA: potongan ${rule.benefitValue}% `
                    + `untuk ${line.itemCode} sudah diberikan ke outlet ini di ${grant.invoiceNo} (${grant.transDate}).`);
                continue;
            }
            const lebihAwal = soPertama.get(key);
            if (lebihAwal && lebihAwal !== line.soNo) {
                temuan.set(line.key, `Surat ${rule.suratProgram} hanya untuk PO PERTAMA: potongan ${rule.benefitValue}% `
                    + `untuk ${line.itemCode} sudah dipakai SO ${lebihAwal} yang lebih awal di batch ini.`);
                continue;
            }
            soPertama.set(key, line.soNo);
        }
    }
    return temuan;
}

/** Satu posisi rantai persen beserta RUPIAH-nya, dihitung menurut urutan rantai faktur. */
type Potongan = { position: number; percent: number; rupiah: number };

/**
 * Rupiah tiap posisi, persis seperti `splitDiscounts` menghitungnya (tiap posisi memotong SISA),
 * hanya tidak digabung per beban. Urutan faktur yang dipakai, bukan urutan tarif: itulah angka
 * yang benar-benar dihitung Accurate.
 */
function perPosisi(gross: number, discounts: DiscountAt[]): Potongan[] {
    let remaining = gross;
    return [...discounts].sort((a, b) => a.position - b.position).map(({ position, percent }) => {
        const rupiah = cents(remaining * percent / 100);
        remaining -= rupiah;
        return { position, percent, rupiah };
    });
}

/**
 * Aturan tingkat FAKTUR (program MSG): tier tertinggi yang ambang belanjanya terlampaui.
 * Nominal surat TERMASUK PPN sedangkan faktur membawa DPP, jadi klaimnya dikembalikan dulu.
 */
export function fakturRuleFor(
    rules: PromoRule[], beban: string, transDate: string, gross: number, claim: number, lineCount: number,
): PromoRule | null {
    const tiers = rules
        .filter((rule) => !rule.itemCode && rule.benefitBeban === beban && rule.benefitType === "DISC_RP"
            && rule.triggerUnit.toUpperCase() === "RP" && inPeriod(rule, transDate))
        .sort((a, b) => b.triggerQty - a.triggerQty);
    // Ambang DAN manfaat sama-sama TERMASUK PPN; faktur membawa DPP, jadi keduanya
    // dikembalikan. Lihat checkSoPromo — bukti yang sama, 15 faktur September di produksi.
    const reached = tiers.find((tier) => cents(gross * (1 + PPN)) >= tier.triggerQty);
    if (!reached) return null;
    const expected = Number(reached.benefitValue);
    if (!Number.isFinite(expected)) return null;
    // Toleransi SAMA dengan gerbang (checkSoPromo): Rp 1 per baris, lantai Rp 100. Tanpa lantai
    // itu faktur yang lolos gerbang tercatat tak bertuan di sini — 8 faktur September 2026,
    // mis. IKSAN Rp 200.041,98 lawan tier Rp 200.000 atas 17 baris. Lihat `TOLERANSI_NOTA`.
    const tolerance = Math.max(TOLERANCE * Math.max(lineCount, 1), TOLERANSI_NOTA);
    return Math.abs(cents(claim * (1 + PPN)) - expected) <= tolerance ? reached : null;
}

export type ProgramRecap = {
    key: string;
    suratProgram: string;
    promoLabel: string;
    promoGroup: string;
    amount: number;
    lines: number;
    invoices: number;
    /** Bagian `amount` yang berasal dari Normalisasi Diskon (Disc Claim yang merujuk surat ini). */
    normalisasi: number;
    normalisasiBaris: number;
};

export type Recap = {
    invoices: number;
    lines: number;
    gross: number;
    /** Potongan yang COCOK aturan principal — inilah yang benar-benar bisa ditagihkan. */
    principal: number;
    /** Potongan yang COCOK aturan distributor — beban sendiri, dan memang seharusnya begitu. */
    distributor: number;
    /**
     * Potongan SELL-IN (aturan berbeban SELLIN, kolom distributor/depan): principal sudah menanggungnya lewat harga beli,
     * jadi TIDAK ditagihkan. Yang melewati kuota beli dipindah ke tak bertuan (owner 1 Nov 2026, MSM).
     */
    sellin: number;
    /** Kuota beli tidak bisa diperiksa (layanan order tak terbaca); kosong = diperiksa atau tidak ada sell-in. */
    kuotaGalat?: string;
    /** Rentang rekap mulai sesudah awal program sell-in: pemakaian kuota sebelumnya tidak ikut terhitung. */
    kuotaCatatan?: string;
    /**
     * Potongan yang TIDAK cocok aturan mana pun, di posisi mana pun. Bukan "posisi 6 ke atas":
     * keputusan pengguna 2026-09-12 — yang membuat sebuah potongan tak bertuan adalah TIDAK
     * SESUAINYA dengan promo yang berlaku, bukan letak kolomnya. Untuk Kino hari ini itu berarti
     * SELURUH potongan posisi 1-3 masuk ke sini, karena belum ada satu pun aturan berbeban
     * DISTRIBUTOR yang termuat. Uang ini wajib divalidasi dulu sebelum diakui beban siapa pun.
     */
    unowned: number;
    programs: ProgramRecap[];
    rows: DetailRow[];
    /** Pemeriksaan tarif: yang terdaftar tapi tidak pernah menjelaskan satu potongan pun. */
    tarifMenganggur: TarifMenganggur[];
    /** Pemeriksaan tarif: outlet yang potongannya belum punya aturan, diringkas per outlet. */
    outletTanpaAturan: OutletTanpaAturan[];
};

/**
 * Tarif yang terdaftar tetapi tidak pernah dipakai sepanjang periode.
 *
 * Bukan otomatis salah — outlet bisa saja memang tidak berbelanja. Tetapi tarif yang menganggur
 * berbulan-bulan biasanya berarti salah satu dari tiga hal: kode outletnya salah ketik, outletnya
 * sudah tutup, atau potongannya sebenarnya muncul di KOLOM LAIN sehingga tarifnya tidak pernah
 * cocok. Ketiganya hanya terlihat kalau dihitung.
 */
export type TarifMenganggur = {
    customerCode: string;
    tierNo: number;
    benefitValue: string;
    benefitBeban: string;
    suratProgram: string;
    promoLabel: string;
    /** Outlet ini muncul di faktur periode ini, tetapi tarifnya tetap tidak pernah cocok. */
    outletBertransaksi: boolean;
};

/** Outlet dengan potongan yang belum punya aturan, diringkas supaya lubangnya terlihat. */
export type OutletTanpaAturan = {
    customerNo: string;
    customerName: string;
    amount: number;
    lines: number;
    /** Kolom diskon yang terlibat, mis. "1" atau "4". */
    positions: string[];
    /** Persen yang muncul, supaya bisa langsung diadu dengan tabel tarifnya. */
    percents: number[];
};

/**
 * Rekap satu periode. Angka yang dilaporkan adalah angka Accurate; aturan hanya dipakai untuk
 * MENJELASKAN angka itu, tidak pernah untuk menggantinya.
 */
export function recap(
    lines: InvoiceLine[], rules: PromoRule[], members: OutletMember[] = [], normalisasi: Map<string, Putusan> = new Map(),
    /**
     * Pemberian pertama aturan first-PO, dihitung pemanggil atas RIWAYAT sejak awal periode
     * aturannya — bukan hanya rentang rekap ini. Tanpa riwayat, PO kedua di bulan berikutnya akan
     * terlihat "pertama" di rekap bulannya sendiri. Bawaannya hanya faktur rentang ini.
     */
    pertama: Map<string, Pemberian> = pemberianPertama(lines, rules, berhakDaftar(members)),
    /** Budget kuota beli per `SURAT|kode`, satuan terkecil (python_backend kuota_beli). Tanpa ini sell-in tidak dicek kuotanya. */
    kuotaBeli?: Map<string, number>,
): Recap {
    // Keanggotaan daftar berganti tiap kuartal sementara rekap membentang sebulan, jadi ia
    // disusun PER TANGGAL BARIS — bukan sekali untuk seluruh periode. Hasilnya disimpan
    // supaya sebulan faktur tidak menyusun ulang daftar yang sama ratusan kali.
    const listsByDate = new Map<string, Map<string, Set<string>>>();
    const listsOn = (date: string) => {
        const ada = listsByDate.get(date);
        if (ada) return ada;
        const baru = outletListsOn(members, date);
        listsByDate.set(date, baru);
        return baru;
    };
    // CALON ATURAN per baris. Semua pencocokan di bawah hanya bisa kena aturan barang itu atau tarif milik outlet itu; memeriksa SELURUH
    // aturan per baris (1.173 aturan x 7.200 baris, Desember 2026) menahan proses web 7 detik lebih. Ini penyaring awal saja: tiap
    // pencocokan tetap memakai syarat lengkapnya, dan urutan aturan dipertahankan karena yang PERTAMA cocok yang dipakai.
    const urutanAturan = new Map(rules.map((rule, index) => [rule, index]));
    const aturanBarang = new Map<string, PromoRule[]>();
    for (const rule of rules) {
        const ada = aturanBarang.get(rule.itemCode);
        if (ada) ada.push(rule); else aturanBarang.set(rule.itemCode, [rule]);
    }
    const aturanTarif = rules.filter((rule) => rule.customerCode);
    const tarifMilik = new Map<string, PromoRule[]>();
    const calonAturan = (itemCode: string, customerNo: string): PromoRule[] => {
        if (!itemCode) return rules; // barang tak terbaca: `matchBonusRule` menerima aturan barang mana pun
        let tarif = tarifMilik.get(customerNo);
        if (!tarif) tarifMilik.set(customerNo, tarif = aturanTarif.filter((rule) => milikOutlet(rule, customerNo)));
        const barang = aturanBarang.get(itemCode) ?? [];
        if (!tarif.length) return barang;
        return [...new Set([...barang, ...tarif])].sort((a, b) => urutanAturan.get(a)! - urutanAturan.get(b)!);
    };
    // Peserta daftar hanya bergantung pada daftar + arah + outlet + tanggal, sedangkan ratusan aturan menunjuk daftar yang sama.
    const pesertaDaftar = new Map<string, boolean>();
    const bolehOutlet = (rule: PromoRule, customerNo: string, date: string) => {
        if (!rule.outletList) return true;
        const key = JSON.stringify([rule.outletList, rule.outletListMode, customerNo, date]);
        let boleh = pesertaDaftar.get(key);
        if (boleh === undefined) pesertaDaftar.set(key, boleh = outletAllowed(rule, customerNo, listsOn(date)));
        return boleh;
    };
    const out: Recap = {
        invoices: 0, lines: lines.length, gross: 0,
        principal: 0, distributor: 0, sellin: 0, unowned: 0, programs: [], rows: [],
        tarifMenganggur: [], outletTanpaAturan: [],
    };
    // Aturan yang BENAR-BENAR menjelaskan sesuatu, dicatat saat dipakai — bukan ditebak ulang
    // di akhir dengan logika kedua yang bisa menjawab berbeda dari yang dipakai menggolongkan.
    const terpakai = new Set<string>();
    const kunci = (rule: PromoRule) => `${rule.customerCode}|${rule.suratProgram}|${rule.promoGroup}|${rule.itemCode}|${rule.tierNo}`;
    const outletBertransaksi = new Set(lines.map((line) => line.customerNo.toUpperCase()));
    const byProgram = new Map<string, ProgramRecap>();
    const programInvoices = new Map<string, Set<string>>();

    const add = (rule: Pick<PromoRule, "suratProgram" | "promoGroup" | "promoLabel">, amount: number, invoiceNo: string, manual = false) => {
        const key = `${rule.suratProgram}|${rule.promoGroup}`;
        const entry = byProgram.get(key) ?? {
            key, suratProgram: rule.suratProgram, promoLabel: rule.promoLabel,
            promoGroup: rule.promoGroup, amount: 0, lines: 0, invoices: 0, normalisasi: 0, normalisasiBaris: 0,
        };
        entry.amount = cents(entry.amount + amount);
        entry.lines += 1;
        if (manual) {
            entry.normalisasi = cents(entry.normalisasi + amount);
            entry.normalisasiBaris += 1;
        }
        byProgram.set(key, entry);
        if (!programInvoices.has(key)) programInvoices.set(key, new Set());
        programInvoices.get(key)!.add(invoiceNo);
    };

    // Pemakaian kuota beli oleh potongan sell-in; dinilai berurutan tanggal SESUDAH semua baris digolongkan.
    const catatSellin: { row: DetailRow; key: string; qty: number; lineKey: string }[] = [];
    // Golongan = BEBAN ATURANNYA. Untuk Kino/Dahlia/Forisa aturan yang cocok selalu sebeban dengan kolomnya, jadi sama saja;
    // principal lain menulis rantai menurut urutan surat (Amago 0+0+8+3+1.5), jadi kolom tidak lagi menyatakan penanggung.
    const golongan = (rule: PromoRule, _owner?: string) => rule.benefitBeban === "SELLIN" ? "sellin" as const
        : rule.benefitBeban === "PRINCIPAL" ? "principal" as const : "distributor" as const;
    const catat = (row: DetailRow, rule: PromoRule, line: InvoiceLine) => {
        if (row.bucket === "sellin") catatSellin.push({ row, key: `${rule.suratProgram.trim().toUpperCase()}|${line.itemCode}`,
            qty: line.baseQuantity || line.quantity, lineKey: row.lineKey });
    };

    // Potongan tingkat faktur tidak bisa dinilai per baris — nominalnya milik seluruh faktur.
    const perInvoice = new Map<string, { gross: number; leftover: number; lines: InvoiceLine[]; dilipat: DetailRow[] }>();

    // KUOTA BONUS, dihitung per FAKTUR sebelum baris mana pun digolongkan.
    //
    // Baris bonus adalah baris tersendiri berharga penuh lalu dipotong 100%; jumlah BELINYA ada
    // di baris lain. Memeriksa baris bonus sendirian sama saja tidak memeriksa apa pun — itulah
    // lubang yang membuat "beli 10 pcs dapat bonus 1 pcs" bisa lewat. Karena itu kuotanya
    // dihitung lebih dulu, per kelompok mix, atas seluruh baris faktur.
    const kunciBaris = (line: InvoiceLine, index: number) => `${line.invoiceId || line.invoiceNo}#${index}`;
    const lewatKuota = new Map<string, BonusQuota>();
    {
        const semuaBonus = rules.filter((rule) => rule.benefitType === "BONUS_QTY" && rule.itemCode);
        const perFaktur = new Map<string, { line: InvoiceLine; index: number }[]>();
        lines.forEach((line, index) => {
            const key = line.invoiceId || line.invoiceNo;
            perFaktur.set(key, [...(perFaktur.get(key) ?? []), { line, index }]);
        });
        for (const isi of perFaktur.values()) {
            const tanggal = isi[0].line.transDate;
            // Ambang/bonus ber-KARTON (Medicare "beli 3 DUS gratis 1 DUS") diubah ke SATUAN TERKECIL dengan isi karton dari
            // baris berunit karton pada faktur yang sama; baris tetap satuan terkecil (tanpa pecahan). Isi karton tak terbaca =
            // kuota 0, bonusnya ditahan sebagai tak bertuan (gagal tertutup), bukan diloloskan tanpa batas.
            const isiKarton = new Map<string, number>();
            for (const { line } of isi) {
                if (line.quantity > 0 && KARTON.has(line.unit ?? "")) isiKarton.set(line.itemCode, (line.baseQuantity || line.quantity) / line.quantity);
            }
            const aturanBonus = semuaBonus
                .filter((rule) => inPeriod(rule, tanggal) && bolehOutlet(rule, isi[0].line.customerNo, tanggal))
                .map((rule) => {
                    const ambangKarton = KARTON.has(String(rule.triggerUnit || "").toUpperCase());
                    const bonusKarton = KARTON.has(String(rule.benefitUnit || "").toUpperCase());
                    const isiItem = isiKarton.get(rule.itemCode);
                    const buta = (ambangKarton || bonusKarton) && !isiItem;
                    return {
                        itemCode: rule.itemCode, suratProgram: rule.suratProgram, promoGroup: rule.promoGroup,
                        triggerQty: buta ? Number.POSITIVE_INFINITY : (Number(rule.triggerQty) || 0) * (ambangKarton ? isiItem! : 1),
                        benefitValue: buta ? "1" : String((Number(rule.benefitValue) || 0) * (bonusKarton ? isiItem! : 1)),
                    };
                });
            if (!aturanBonus.length) continue;
            const kuota = bonusQuota(isi.map(({ line, index }) => ({
                key: kunciBaris(line, index), itemCode: line.itemCode,
                quantity: line.baseQuantity || line.quantity, bonus: isBonusLine(line.discounts),
            })), aturanBonus);
            for (const grup of kuota) for (const key of grup.overKeys) lewatKuota.set(key, grup);
        }
    }

    for (const [urutan, line] of lines.entries()) {
        const invoiceKey = line.invoiceId || line.invoiceNo;
        const bucketOf = perInvoice.get(invoiceKey) ?? { gross: 0, leftover: 0, lines: [], dilipat: [] };
        bucketOf.gross = cents(bucketOf.gross + line.gross);
        bucketOf.lines.push(line);
        out.gross = cents(out.gross + line.gross);

        const split = splitDiscounts(line.gross, line.discounts);
        const potongan = perPosisi(line.gross, line.discounts);
        // Aturan yang OUTLET ini memang jadi pesertanya. Disaring di sini sekali, lalu dipakai
        // semua pencocokan di bawah — supaya tidak ada satu pun jalur yang lupa menanyakannya.
        // Aturan first-PO hanya berlaku di faktur yang PERTAMA memberikannya (lihat `pemberianPertama`).
        // Tanpa catatan pemberian sama sekali juga tidak berlaku: gagal tertutup.
        const pemberianLain = (rule: PromoRule) => {
            if (!rule.firstPo) return null;
            const grant = pertama.get(kunciPertama(line.customerNo, line.itemCode, rule.suratProgram));
            return grant?.invoiceId === (line.invoiceId || line.invoiceNo) ? null : grant ?? { invoiceId: "", invoiceNo: "(tidak tercatat)", transDate: "" };
        };
        const bolehDiOutlet = calonAturan(line.itemCode, line.customerNo).filter((rule) => bolehOutlet(rule, line.customerNo, line.transDate));
        const berlakuDiOutlet = bolehDiOutlet.filter((rule) => !pemberianLain(rule));
        const percentAt = (owner: string) => cents(line.discounts
            .filter((entry) => (OWNER[entry.position] ?? "unowned") === owner)
            .reduce((total, entry) => total + entry.percent, 0));
        const positionsAt = (owner: string) => line.discounts
            .filter((entry) => (OWNER[entry.position] ?? "unowned") === owner)
            .map((entry) => String(entry.position)).join("+");

        // Selain Kino/Dahlia/Forisa, potongan boleh dijelaskan aturan beban lain bila aturan sebeban-kolom tidak ada (owner 1 Nov 2026).
        const kolomBebas = Boolean(line.branchName.trim()) && !POSISI_KETAT.test(line.branchName);
        const bebanLain = (owner: "distributor" | "principal") => owner === "distributor" ? ["PRINCIPAL"] : ["DISTRIBUTOR", "SELLIN"];

        const base = {
            invoiceNo: line.invoiceNo, invoiceId: line.invoiceId, lineKey: line.lineId || kunciBaris(line, urutan),
            transDate: line.transDate, branchName: line.branchName,
            customerNo: line.customerNo, customerName: line.customerName,
            itemCode: line.itemCode, itemName: line.itemName,
        };

        // Baris BONUS ("beli 30 gratis 1") diputuskan lebih dulu dan sekaligus: faktur
        // mencatatnya sebagai potongan 100% di posisi 1, jadi pencocokan persen per beban
        // tidak akan pernah menemukannya dan seluruh nilainya jatuh ke tak bertuan. Diakui
        // sebagai KLAIM PRINCIPAL sesuai bunyi suratnya (keputusan pengguna 2026-09-15).
        const bonusRule = matchBonusRule(line.discounts, berlakuDiOutlet.filter((rule) => inPeriod(rule, line.transDate)), line.itemCode);
        // Yang di posisi 1-5 saja; bonus di posisi di luar itu tetap jatuh ke blok tak
        // bertuan di bawah, seperti di gerbang — dan tidak boleh ikut dihitung dua kali.
        const bonusAmount = bonusRule ? cents(split.distributor + split.principal) : 0;
        // Bonus yang melewati kuota TIDAK diakui, meski aturannya ada dan barangnya benar.
        // Aturan menyatakan "setiap 30 pcs"; bonus ke-33 pada pembelian 60 pcs tidak punya
        // dasar, dan mengakuinya berarti membenarkan barang yang keluar gudang tanpa alasan.
        const kuota = lewatKuota.get(kunciBaris(line, urutan));
        if (bonusRule && bonusAmount > 0 && kuota) {
            out.unowned = cents(out.unowned + bonusAmount);
            out.rows.push({ ...base, bucket: "unowned", positions: positionsAt("distributor") || positionsAt("principal"),
                percent: 100, amount: bonusAmount, suratProgram: "", promoGroup: "",
                reason: `bonus melewati kuota ${kuota.promoGroup}: beli ${kuota.purchased} berhak ${kuota.entitled}, diberi ${kuota.given}` });
        } else if (bonusRule && bonusAmount > 0) {
            terpakai.add(kunci(bonusRule));
            const bucket = golongan(bonusRule as PromoRule, "principal");
            out[bucket] = cents(out[bucket] + bonusAmount);
            if (bucket === "principal") add(bonusRule, bonusAmount, line.invoiceNo);
            out.rows.push({ ...base, bucket, positions: positionsAt("distributor") || positionsAt("principal"),
                percent: 100, amount: bonusAmount, suratProgram: bonusRule.suratProgram,
                promoGroup: bonusRule.promoGroup, reason: "" });
            catat(out.rows.at(-1)!, bonusRule as PromoRule, line);
        }

        // Potongan yang tidak terjelaskan UTUH per beban, dinilai lagi per posisi di bawah.
        const sisa: Potongan[] = [];
        // Slot tarif yang sudah menjelaskan sesuatu di baris ini; satu slot hanya sekali.
        const slotTerpakai = new Set<PromoRule>();
        for (const owner of (bonusRule && bonusAmount > 0) ? [] : (["distributor", "principal"] as const)) {
            const amount = owner === "distributor" ? split.distributor : split.principal;
            if (amount <= 0) continue;
            const percent = percentAt(owner);
            // Kolom distributor (depan) juga tempat potongan sell-in: aturan SELLIN menjelaskannya, golongannya sell-in.
            const beban = owner === "distributor" ? ["DISTRIBUTOR", "SELLIN"] : "PRINCIPAL";
            // Tarif outlet dicoba setelah aturan per barang: yang per barang lebih sempit,
            // jadi kalau keduanya bisa menjelaskan, yang menyebut barangnya yang dipakai.
            // Kedua sisi, sama seperti gerbang: tabel tarif memuat posisi 4-5 PRINCIPAL juga.
            const cocokTarif = tariffFor(line, berlakuDiOutlet, owner);
            const matched = ruleFor(line, berlakuDiOutlet, beban, percent) ?? cocokTarif?.[0]
                ?? (kolomBebas ? ruleFor(line, berlakuDiOutlet, bebanLain(owner), percent) : null) ?? null;
            if (matched) {
                for (const dipakai of cocokTarif ?? [matched]) terpakai.add(kunci(dipakai));
                for (const slot of cocokTarif ?? []) slotTerpakai.add(slot);
                const bucket = golongan(matched, owner);
                out[bucket] = cents(out[bucket] + amount);
                if (bucket === "principal") add(matched, amount, line.invoiceNo);
                out.rows.push({ ...base, bucket, positions: positionsAt(owner), percent, amount,
                    suratProgram: matched.suratProgram, promoGroup: matched.promoGroup, reason: "" });
                catat(out.rows.at(-1)!, matched, line);
                continue;
            }
            sisa.push(...potongan.filter((entry) => OWNER[entry.position] === owner));
        }

        // PER POSISI. Gerbang menahan baris yang hanya separuh terjelaskan — sebelum faktur terbit,
        // memang harus semua-atau-tidak. Rekap menilai faktur yang SUDAH terbit: setiap rupiah
        // dicari pemiliknya, dan hanya yang tidak punya dasar yang tak bertuan. PT SUPRA BOGA
        // 21 Sep 2026: `3+0.5` di posisi 1-2, tarifnya 3% posisi 1 (distributor) dan 0,5% posisi 4
        // (principal). Digabung, 3,5% seluruhnya tak bertuan, padahal 3%-nya jelas milik tarif, dan
        // menu Normalisasi tidak bisa memutuskan 0,5%-nya sendiri.
        const penjelasan = new Map<Potongan, { rule: PromoRule; bucket: "distributor" | "principal" | "sellin"; note: string }>();
        const sama = (rule: PromoRule, entry: Potongan) => Math.abs(cents(Number(rule.benefitValue) - entry.percent)) <= 0.01;
        const slotTarif = (rule: PromoRule) => !rule.itemCode && rule.benefitType === "DISC_PCT" && !slotTerpakai.has(rule);
        const tarifOutlet = berlakuDiOutlet.filter((rule) => rule.customerCode && inPeriod(rule, line.transDate)
            && milikOutlet(rule, line.customerNo));
        for (const entry of sisa) {
            const beban = OWNER[entry.position] === "principal" ? "PRINCIPAL" : "DISTRIBUTOR";
            const rule = ruleFor(line, berlakuDiOutlet, beban === "DISTRIBUTOR" ? [beban, "SELLIN"] : beban, entry.percent)
                ?? tarifOutlet.find((slot) => slotTarif(slot) && slot.benefitBeban === beban && slot.tierNo === entry.position && sama(slot, entry))
                ?? (kolomBebas ? ruleFor(line, berlakuDiOutlet, bebanLain(OWNER[entry.position]), entry.percent) : null);
            if (!rule) continue;
            if (rule.customerCode) slotTerpakai.add(rule);
            penjelasan.set(entry, { rule, bucket: golongan(rule, OWNER[entry.position]), note: "" });
        }
        // Jaringan: posisi DIMAKLUMI, nilai tidak (keputusan pengguna 2026-09-24, sama dengan
        // `normalisasiJaringan` di gerbang). Posisi tepat didahulukan di atas, baru sisanya
        // dipasangkan ke slot tarif bernilai sama, lalu ke surat principal barang itu.
        // INV/2609/KN01059 (25 Sep 2026, dibuat langsung di Accurate) menulis 3% listing
        // BP2609008707 di kolom 2 — surat principal-nya tidak akan pernah terbaca bila kolomnya
        // ikut dinilai. Gerbang TIDAK dilonggarkan dengan cara ini: belum ada laporan Kino yang
        // menaruh potongan surat di kolom distributor, dan memindahkannya mengubah urutan hitung.
        if (JARINGAN_POSISI_BEBAS.test(line.customerName)) {
            for (const entry of sisa) {
                if (penjelasan.has(entry)) continue;
                const slot = tarifOutlet.find((rule) => slotTarif(rule) && sama(rule, entry));
                const surat = slot ? null : ruleFor(line, berlakuDiOutlet, "PRINCIPAL", entry.percent);
                const rule = slot ?? surat;
                if (!rule) continue;
                if (slot) slotTerpakai.add(slot);
                penjelasan.set(entry, { rule, bucket: rule.benefitBeban === "PRINCIPAL" ? "principal" : golongan(rule, "distributor"),
                    note: `posisi ${entry.position} dimaklumi (jaringan): ${slot ? `tarif posisi ${slot.tierNo}` : `surat ${rule.suratProgram}`}` });
            }
        }
        for (const entry of sisa) {
            const jelas = penjelasan.get(entry);
            if (jelas) {
                terpakai.add(kunci(jelas.rule));
                out[jelas.bucket] = cents(out[jelas.bucket] + entry.rupiah);
                if (jelas.bucket === "principal") add(jelas.rule, entry.rupiah, line.invoiceNo);
                out.rows.push({ ...base, bucket: jelas.bucket, positions: String(entry.position), percent: entry.percent,
                    amount: entry.rupiah, suratProgram: jelas.rule.suratProgram, promoGroup: jelas.rule.promoGroup, reason: jelas.note });
                catat(out.rows.at(-1)!, jelas.rule, line);
                continue;
            }
            const owner = OWNER[entry.position];
            const beban = owner === "principal" ? "PRINCIPAL" : "DISTRIBUTOR";
            out.unowned = cents(out.unowned + entry.rupiah);
            const adaAturan = berlakuDiOutlet.some((rule) => rule.itemCode === line.itemCode && !rule.customerCode && rule.benefitBeban === beban);
            const adaTarif = tarifOutlet.some((rule) => rule.benefitBeban === beban);
            // Nilai yang SAMA di tempat lain disebutkan: itulah bahan keputusan di menu Normalisasi.
            const serupa = [...tarifOutlet, ...berlakuDiOutlet.filter((rule) => rule.itemCode === line.itemCode && !rule.customerCode
                && rule.benefitType === "DISC_PCT" && inPeriod(rule, line.transDate))].find((rule) => sama(rule, entry));
            // Surat first-PO yang nilainya cocok tetapi sudah dipakai faktur lain: sebab yang sebenarnya.
            const bekasPertama = bolehDiOutlet.find((rule) => rule.firstPo && rule.itemCode === line.itemCode
                && rule.benefitType === "DISC_PCT" && inPeriod(rule, line.transDate) && sama(rule, entry) && pemberianLain(rule));
            if (bekasPertama) {
                const grant = pemberianLain(bekasPertama)!;
                out.rows.push({ ...base, bucket: "unowned", positions: String(entry.position), percent: entry.percent,
                    amount: entry.rupiah, suratProgram: "", promoGroup: "",
                    reason: `${entry.percent}% surat ${bekasPertama.suratProgram} hanya untuk PO PERTAMA; outlet ini sudah `
                        + `mendapatkannya untuk barang ini di ${grant.invoiceNo}${grant.transDate ? ` (${grant.transDate})` : ""}` });
                continue;
            }
            out.rows.push({ ...base, bucket: "unowned", positions: String(entry.position), percent: entry.percent,
                amount: entry.rupiah, suratProgram: "", promoGroup: "",
                reason: (adaAturan || adaTarif
                    ? `${entry.percent}% (posisi ${entry.position}) tidak sama dengan aturan ${beban.toLowerCase()} yang berlaku`
                    : `tidak ada aturan ${beban.toLowerCase()} untuk ${owner === "distributor" ? "outlet ini" : "barang ini"}`)
                    + (serupa ? `; ${entry.percent}% ada di ${serupa.customerCode ? `tarif outlet posisi ${serupa.tierNo}` : `surat ${serupa.suratProgram}`} `
                        + `(${serupa.benefitBeban.toLowerCase()})` : ""),
            });
            // Baris CAMPURAN (persen + rupiah) membawa rupiah D5-nya sebagai persen setara di posisi 5
            // (`percentChain`, INV/2609/KN01376): calon potongan tingkat faktur, dinilai per faktur di bawah.
            if (entry.position === 5 && line.discounts.length > 1) bucketOf.dilipat.push(out.rows.at(-1)!);
        }

        // Posisi di luar 1-5: tidak ada yang mengaku menanggung, jadi selalu tak bertuan.
        if (split.unowned > 0) {
            out.unowned = cents(out.unowned + split.unowned);
            out.rows.push({ ...base, bucket: "unowned", positions: positionsAt("unowned"),
                percent: percentAt("unowned"), amount: split.unowned, suratProgram: "", promoGroup: "",
                reason: "posisi di luar 1-5; tidak ada yang menyatakan menanggungnya" });
        }

        // Potongan rupiah yang TIDAK berasal dari rantai persen: calon potongan tingkat faktur.
        const leftover = cents(line.cashDiscount - split.total);
        if (leftover > TOLERANCE) bucketOf.leftover = cents(bucketOf.leftover + leftover);
        perInvoice.set(invoiceKey, bucketOf);
    }

    // Baris posisi 5 terlipat yang ternyata klaim tingkat faktur; dibuang dari rincian sekali di akhir.
    const dilepas = new Set<DetailRow>();
    for (const invoice of perInvoice.values()) {
        if (invoice.leftover <= 0 && !invoice.dilipat.length) continue;
        const first = invoice.lines[0];
        const aturanNota = (aturanBarang.get("") ?? []).filter((rule) => bolehOutlet(rule, first.customerNo, first.transDate)); // tingkat faktur = tanpa barang
        const cocok = (claim: number, lineCount: number) =>
            fakturRuleFor(aturanNota, "PRINCIPAL", first.transDate, invoice.gross, claim, lineCount);
        // D5 terlipat kembali jadi rupiah (`perPosisi`: netto sebelum D5 x persen) dan dinilai BERSAMA
        // rupiah tingkat faktur. Pelipatan meleset paling banyak Rp 1 per baris, jadi toleransinya ikut
        // bertambah Rp 1 per baris terlipat. Tidak cocok = tidak ada yang dipindahkan: posisi 5 tetap tak
        // bertuan per baris, dan rupiah murninya dinilai sendiri persis seperti sebelum pelipatan.
        const dilipat = cents(invoice.dilipat.reduce((total, row) => total + row.amount, 0));
        const gabungan = dilipat > 0
            ? cocok(cents(invoice.leftover + dilipat), invoice.lines.length + invoice.dilipat.length) : null;
        if (gabungan) {
            for (const row of invoice.dilipat) dilepas.add(row);
            out.unowned = cents(out.unowned - dilipat);
        } else if (invoice.leftover <= 0) continue;
        const amount = gabungan ? cents(invoice.leftover + dilipat) : invoice.leftover;
        const matched = gabungan ?? cocok(invoice.leftover, invoice.lines.length);
        const base = {
            invoiceNo: first.invoiceNo, invoiceId: first.invoiceId, lineKey: `${first.invoiceId || first.invoiceNo}#faktur`,
            transDate: first.transDate, branchName: first.branchName,
            customerNo: first.customerNo, customerName: first.customerName,
            itemCode: "", itemName: "(potongan tingkat faktur)", positions: "faktur", percent: 0,
            amount,
        };
        if (matched) {
            out.principal = cents(out.principal + amount);
            add(matched, amount, first.invoiceNo);
            out.rows.push({ ...base, bucket: "principal", suratProgram: matched.suratProgram,
                promoGroup: matched.promoGroup, reason: "" });
            continue;
        }
        out.unowned = cents(out.unowned + amount);
        out.rows.push({ ...base, bucket: "unowned", suratProgram: "", promoGroup: "",
            reason: "potongan rupiah tanpa aturan tingkat faktur yang cocok" });
    }
    if (dilepas.size) out.rows = out.rows.filter((row) => !dilepas.has(row));

    // NORMALISASI MANUAL: potongan tak bertuan pada faktur yang dibuat DI LUAR web, yang sudah
    // diputuskan manusia sebagai klaim principal atau tanggungan distributor (menu Normalisasi
    // Diskon). Diterapkan PALING AKHIR dan hanya pada baris tak bertuan: aturan terbit selalu
    // didahulukan, dan keputusan manusia tidak pernah menimpa baris yang sudah dijelaskan aturan.
    //
    // Nominalnya ikut dijaga. Keputusan diambil atas angka tertentu; kalau fakturnya diubah di
    // Accurate sesudahnya, keputusan itu bukan lagi tentang angka yang sama — barisnya tetap tak
    // bertuan dengan sebab yang disebut, bukan diam-diam ikut berpindah.
    //
    // Aturan dasarnya juga dijaga, dengan alasan yang sama: keputusan diambil atas aturan tertentu.
    // Aturan yang dihapus, dimuat ulang (id baru), dinonaktifkan, atau tidak lagi mencakup potongan
    // ini membuat keputusannya tidak dipakai. Keputusan LAMA tanpa aturan (sebelum 1 Okt 2026) juga
    // TIDAK dipakai — keputusan pengguna 2 Okt 2026: tanpa rujukan program, ia tidak sah.
    //
    // Keputusan yang tidak dipakai tetap MELEKAT di barisnya (`bekasNormalisasi` + sebabnya), supaya
    // operator bisa menemukannya dan merujukkannya ulang ke aturan; simpan ulang menimpa keputusan lama.
    // Disc Claim yang dipakai masuk ke PROGRAM SURAT yang dirujuk (bisa langsung ditagih per surat),
    // dengan bagian normalisasinya tetap terhitung terpisah di program itu (opsi C, 2 Okt 2026).
    const byId = new Map(rules.filter((rule) => rule.id !== undefined).map((rule) => [rule.id!, rule]));
    for (const row of out.rows) {
        if (row.bucket !== "unowned") continue;
        const lists = listsOn(row.transDate);
        // Potongan tingkat faktur hanya didasari aturan tanpa barang; potongan per barang oleh aturan barang itu / tarif outletnya.
        const kandidat = row.positions === "faktur" ? aturanBarang.get("") ?? [] : calonAturan(row.itemCode, row.customerNo);
        const calon = (golongan: Golongan) => kandidat
            .filter((rule) => rule.id !== undefined && !alasanTakBerlaku(rule, row, golongan, lists, pertama))
            .map((rule) => rule.id!);
        row.calonAturan = { principal: calon("principal"), distributor: calon("distributor") };
        const putusan = normalisasi.get(kunciNormalisasi(row));
        if (!putusan) continue;
        const golongan = putusan.bucket === "principal" ? "Disc Claim" : "Disc Distributor";
        const tolak = (sebab: string) => {
            row.bekasNormalisasi = putusan.bucket;
            row.reason = `${row.reason}; normalisasi ${golongan} oleh ${putusan.by} TIDAK dipakai: ${sebab}`;
        };
        if (Math.abs(cents(putusan.amount - row.amount)) > TOLERANCE) {
            tolak(`diputuskan atas Rp ${putusan.amount.toLocaleString("id-ID")}, fakturnya kini Rp ${row.amount.toLocaleString("id-ID")}`);
            continue;
        }
        if (!putusan.ruleKey && (putusan.ruleId ?? null) === null) {
            tolak("keputusan lama tanpa aturan promo dasar; putuskan ulang dengan aturan");
            continue;
        }
        const sama = (rule: PromoRule) => (putusan.ruleKey ? kunciAturan(rule) === putusan.ruleKey : rule.id === putusan.ruleId);
        const dasar = row.calonAturan[putusan.bucket].map((id) => byId.get(id)!).find(sama);
        if (!dasar) {
            const ada = rules.find(sama);
            const nama = putusan.ruleKey ? String(JSON.parse(putusan.ruleKey)[1]) : `#${putusan.ruleId}`;
            tolak(ada
                ? `aturan ${ada.suratProgram} #${ada.id} tidak berlaku (${alasanTakBerlaku(ada, row, putusan.bucket, lists, pertama)}); putuskan ulang`
                : `aturan ${nama} sudah tidak ada atau nonaktif (dihapus, atau dimuat ulang dengan surat/kelompok/barang/outlet/tingkat lain); putuskan ulang`);
            continue;
        }
        out.unowned = cents(out.unowned - row.amount);
        out[putusan.bucket] = cents(out[putusan.bucket] + row.amount);
        row.bucket = putusan.bucket;
        row.suratProgram = dasar.suratProgram;
        row.promoGroup = dasar.promoGroup;
        row.aturanId = dasar.id;
        row.reason = `dinormalisasi (${golongan}) oleh ${putusan.by}`;
        if (putusan.bucket === "principal") add(dasar, row.amount, row.invoiceNo, true);
    }

    for (const [key, program] of byProgram) program.invoices = programInvoices.get(key)?.size ?? 0;

    // KUOTA BELI sell-in, berurutan tanggal: baris yang membuat pemakaian melewati budget pindah SELURUHNYA ke tak bertuan
    // (sama dengan mesin order: baris melebihi sisa = tanpa diskon). Menangkap faktur yang diketik langsung di Accurate.
    if (kuotaBeli) {
        const dipakai = new Map<string, number>();
        const lewat = new Map<string, number>();
        const dihitung = new Set<string>();
        const urut = [...catatSellin].sort((a, b) => a.row.transDate.localeCompare(b.row.transDate) || a.row.invoiceNo.localeCompare(b.row.invoiceNo));
        for (const c of urut) {
            const tanda = `${c.lineKey}|${c.key}`;
            const budget = kuotaBeli.get(c.key) ?? 0;
            if (!dihitung.has(tanda)) {
                dihitung.add(tanda);
                const total = (dipakai.get(c.key) ?? 0) + c.qty;
                if (total > budget + 1e-6) lewat.set(tanda, budget);
                else dipakai.set(c.key, total);
            }
            if (!lewat.has(tanda)) continue;
            out.sellin = cents(out.sellin - c.row.amount);
            out.unowned = cents(out.unowned + c.row.amount);
            c.row.bucket = "unowned";
            c.row.reason = kuotaBeli.has(c.key)
                ? `sell-in melewati kuota beli ${c.key.split("|")[0]}: budget ${budget}, sudah terpakai ${dipakai.get(c.key) ?? 0}, baris ini ${c.qty}`
                : `sell-in tanpa kuota beli (${c.key.split("|")[0]} belum punya budget untuk barang ini)`;
        }
    }

    out.invoices = new Set(lines.map((line) => line.invoiceId || line.invoiceNo)).size;
    out.programs = [...byProgram.values()].sort((a, b) => b.amount - a.amount);
    out.rows.sort((a, b) => b.amount - a.amount);

    // Laporan 1 — tarif yang tidak pernah menjelaskan apa pun.
    out.tarifMenganggur = rules
        .filter((rule) => rule.customerCode && !rule.itemCode && !terpakai.has(kunci(rule)))
        .map((rule) => ({
            customerCode: rule.customerCode, tierNo: rule.tierNo, benefitValue: rule.benefitValue,
            benefitBeban: rule.benefitBeban, suratProgram: rule.suratProgram, promoLabel: rule.promoLabel,
            // Outlet yang TIDAK berbelanja wajar kalau tarifnya menganggur. Yang berbelanja
            // tetapi tarifnya tidak pernah cocok — itu yang patut dicurigai.
            outletBertransaksi: [...outletBertransaksi].some((no) =>
                no === rule.customerCode.toUpperCase() || no.startsWith(`${rule.customerCode.toUpperCase()}-`)),
        }))
        .sort((a, b) => Number(b.outletBertransaksi) - Number(a.outletBertransaksi)
            || a.customerCode.localeCompare(b.customerCode) || a.tierNo - b.tierNo);

    // Laporan 2 — potongan tanpa aturan, diringkas per outlet supaya lubangnya terlihat.
    const perOutlet = new Map<string, OutletTanpaAturan>();
    for (const row of out.rows) {
        if (row.bucket !== "unowned") continue;
        const entry = perOutlet.get(row.customerNo) ?? {
            customerNo: row.customerNo, customerName: row.customerName,
            amount: 0, lines: 0, positions: [], percents: [],
        };
        entry.amount = cents(entry.amount + row.amount);
        entry.lines += 1;
        for (const pos of row.positions.split("+").filter(Boolean)) {
            if (!entry.positions.includes(pos)) entry.positions.push(pos);
        }
        if (row.percent > 0 && !entry.percents.includes(row.percent)) entry.percents.push(row.percent);
        perOutlet.set(row.customerNo, entry);
    }
    out.outletTanpaAturan = [...perOutlet.values()]
        .map((entry) => ({ ...entry, positions: entry.positions.sort(), percents: entry.percents.sort((a, b) => a - b) }))
        .sort((a, b) => b.amount - a.amount);

    return out;
}

/** Rp 1 per baris, sama dengan gerbang validasi — hanya menyerap pembulatan. */
export const RECAP_TOLERANCE = TOLERANCE;

const text = (value: unknown) => String(value ?? "").trim();

/** Sheet tarif per outlet; namanya sama dengan judul tabel principalnya, bukan singkatan. */
export const TARIFF_SHEET = "Discount Reguler";
const TARIFF_PROGRAM = "DISCOUNT REGULER";
const TARIFF_GROUP = "TANGGUNGAN DISTRIBUTOR";

/**
 * Sebuah baris tarif hanya dimuat kalau peninjau MENYATAKAN posisinya sudah pasti (kolom
 * `PAKAI`). Keputusan pengguna 2026-09-13: yang posisinya belum terbukti jangan dimuat dulu.
 *
 * Kenapa dijaga di sini dan bukan di tangan penyusun sheetnya: tabel tarif ini diekstrak dari
 * FOTO, dan hanya baris ALFAMART yang posisinya pernah dibuktikan lawan data nyata. Aturan
 * tebakan yang lolos ke gerbang persis sama buruknya dengan tidak punya gerbang — bedanya
 * yang ini terlihat benar.
 */
const DIPAKAI = new Set(["YA", "Y", "YES", "TRUE", "1", "V", "X", "OK", "PASTI", "TERBUKTI", "✓", "√"]);

/**
 * Tabel **Discount Reguler** — butir 4.10 (dan 4.12).
 *
 * Bentuk sheetnya: satu BARIS per outlet, satu KOLOM per posisi (`POSISI 1` .. `POSISI 5`),
 * isinya persen. Itu bentuk tabel aslinya (dan tabel yang dicetak principal), jadi dibaca apa
 * adanya lalu dipecah menjadi satu aturan per (outlet x posisi) — posisi menentukan siapa
 * menanggung, jadi ia tidak boleh larut jadi satu angka gabungan.
 *
 * Isinya BUKAN tarif distributor saja: posisi 1-3 tanggungan distributor, posisi 4-5 klaim
 * principal — persis pembagian yang tercetak pada header tabelnya. Baris Alfamart 2,25% di
 * posisi 4 itulah diskon yang selama ini tidak punya surat (butir 4.12).
 *
 * Tanpa periode: berlaku sampai dicabut, dan baris tanpa tanggal memang dibaca gerbang sebagai
 * selalu berlaku. Yang dicabut hilang dengan memuat ulang berkasnya.
 *
 * Sel kosong BUKAN nol: outlet yang posisinya tidak diisi tidak mendapat tarif di posisi itu,
 * dan potongannya akan tertahan — itu yang diminta ("tidak ada potongan tembus tanpa aturan").
 */
export function parseTariff(
    raw: Record<string, unknown>[],
    ctx: { principal: string; importedBy: string; issues: string[] },
) {
    const out: {
        principal: string; suratProgram: string; promoLabel: string; promoGroupId: string; promoGroup: string;
        itemCode: string; itemName: string; customerCode: string;
        periodStart: string | null; periodEnd: string | null; active: boolean; tierNo: number;
        triggerQty: string; triggerUnit: string; benefitType: string; benefitValue: string;
        benefitUnit: string; benefitBeban: string; note: string; importedBy: string;
        source: string;
    }[] = [];
    raw.forEach((row, index) => {
        const keys = Object.keys(row);
        const pick = (...names: string[]) => {
            const hit = keys.find((key) => names.includes(key.trim().toUpperCase().replace(/\s+/g, " ")));
            return hit ? text(row[hit]) : "";
        };
        const customerCode = pick("KODE_OUTLET", "KODE OUTLET", "KODE INTERNAL", "CODE INTERNAL", "KODE PELANGGAN", "KODE").toUpperCase();
        const customerName = pick("PELANGGAN", "OUTLET", "NAMA OUTLET", "NAMA PELANGGAN", "CUSTOMER", "NAMA");
        const konfirmasi = pick("PAKAI", "TERBUKTI", "POSISI PASTI");
        // Tarif reguler punya masa berlaku sendiri (tulisan tangan pada tabelnya: 15/8-26 s/d
        // 31/12-26), lepas dari periode surat program. Kosong = berlaku sampai dicabut.
        const periodStart = pick("PERIOD_START", "PERIODE MULAI", "MULAI").slice(0, 10);
        const periodEnd = pick("PERIOD_END", "PERIODE SAMPAI", "SAMPAI").slice(0, 10);
        if (!DIPAKAI.has(konfirmasi.toUpperCase())) {
            const sebutan = customerCode || customerName || `baris ${index + 2}`;
            ctx.issues.push(`${TARIFF_SHEET} ${sebutan}: kolom PAKAI belum diisi: posisinya belum dinyatakan pasti, tarifnya tidak dimuat`);
            return;
        }
        if (!customerCode) {
            // Baris tanpa kode DILAPORKAN, tidak dilewati diam-diam: tiga baris pada tabel
            // aslinya memang tidak terbaca dari foto, dan itu harus terlihat sebagai lubang.
            if (customerName) ctx.issues.push(`${TARIFF_SHEET} baris ${index + 2}: "${customerName}" tanpa kode outlet, tarifnya tidak dimuat`);
            return;
        }
        let terisi = 0;
        for (let position = 1; position <= 5; position += 1) {
            const value = pick(`POSISI ${position}`, `POSISI_${position}`, `DISC_${position}`, `DISC ${position}`);
            if (value === "") continue;
            const percent = Number(value.replace(",", ".").replace("%", ""));
            if (!Number.isFinite(percent) || percent <= 0) {
                if (percent !== 0) ctx.issues.push(`${TARIFF_SHEET} baris ${index + 2} (${customerCode}) posisi ${position}: "${value}" bukan persen`);
                continue;
            }
            terisi += 1;
            // Beban DITURUNKAN dari posisinya, bukan diketik ulang. Header tabel principalnya
            // sendiri memisahkan "Distributor" (1-3) dari "Principle" (4-5), dan itu peta yang
            // sama dengan OWNER. Mengisinya tangan berarti satu tabel bisa menyatakan dua hal
            // berbeda tentang baris yang sama.
            const beban = OWNER[position] === "principal" ? "PRINCIPAL" : "DISTRIBUTOR";
            out.push({
                principal: ctx.principal, suratProgram: TARIFF_PROGRAM, promoLabel: customerName,
                promoGroupId: "", promoGroup: TARIFF_GROUP,
                itemCode: "", itemName: "", customerCode,
                periodStart: periodStart || null, periodEnd: periodEnd || null, active: true, tierNo: position,
                triggerQty: "0", triggerUnit: "PCS",
                benefitType: "DISC_PCT", benefitValue: String(percent), benefitUnit: "%",
                benefitBeban: beban,
                note: pick("CATATAN", "PERIKSA", "KETERANGAN"), importedBy: ctx.importedBy, source: "tarif",
            });
        }
        if (terisi === 0) ctx.issues.push(`${TARIFF_SHEET} baris ${index + 2} (${customerCode}): tidak ada satu posisi pun yang terisi`);
    });
    return dedupe(out, ctx.issues);
}

/**
 * Satu outlet bisa tertulis dua kali — daftar yang disusun tangan dari jaringan toko memang
 * begitu (SATU SAMA JAYA `C-SAT017` tertulis pada baris 27 dan 42). Kembarnya WAJIB diselesaikan
 * di sini: kunci uniknya sama persis, jadi menyerahkannya ke database berarti SELURUH muatan
 * gagal karena satu baris kembar — 90 aturan hilang gara-gara satu salah ketik.
 *
 * Kembar yang ISINYA SAMA digabung dan dihitung. Kembar yang isinya BERBEDA adalah pernyataan
 * yang saling bertentangan tentang outlet dan posisi yang sama; keduanya DIBUANG dan dilaporkan,
 * karena memilih salah satunya berarti menebak tarif mana yang benar.
 */
function dedupe<T extends { customerCode: string; tierNo: number; benefitValue: string; benefitBeban: string; suratProgram: string; promoGroup: string; itemCode: string }>(
    rows: T[], issues: string[],
): T[] {
    const byKey = new Map<string, T[]>();
    for (const row of rows) {
        const key = `${row.suratProgram}|${row.promoGroup}|${row.itemCode}|${row.customerCode}|${row.tierNo}`;
        byKey.set(key, [...(byKey.get(key) ?? []), row]);
    }
    const out: T[] = [];
    for (const [, kembar] of byKey) {
        const pertama = kembar[0];
        if (kembar.length === 1) { out.push(pertama); continue; }
        const beda = kembar.filter((row) => row.benefitValue !== pertama.benefitValue || row.benefitBeban !== pertama.benefitBeban);
        if (beda.length === 0) {
            issues.push(`${TARIFF_SHEET} ${pertama.customerCode} posisi ${pertama.tierNo}: tertulis ${kembar.length}x dengan isi yang sama, digabung jadi satu`);
            out.push(pertama);
            continue;
        }
        const nilai = [...new Set(kembar.map((row) => `${row.benefitValue}% ${row.benefitBeban}`))].join(" vs ");
        issues.push(`${TARIFF_SHEET} ${pertama.customerCode} posisi ${pertama.tierNo}: tertulis ${kembar.length}x dengan isi BERBEDA (${nilai}): tidak dimuat, tentukan dulu yang benar`);
    }
    return out;
}
