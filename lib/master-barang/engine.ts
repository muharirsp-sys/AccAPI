/*
 * Tujuan: Domain engine deterministik untuk normalisasi item, Kamus Kode kontekstual, Form Fix, QC, dan kemiripan principal.
 * Caller: lib/master-barang/service.ts, route API Master Barang, dan self-check CLI.
 *   Aturan kode dan nama mengikuti Form Master Barang owner (29 Des 2026): 14 karakter, SCH = kemasan, dan singkatan principal di depan nama
 *   hanya bila memang dipakai (nama merek saja sudah cukup bila mereknya dikenal).
 *   Barang yang namanya dibagi ./uraikan (`pola`) sudah membawa kodenya sendiri; di sini kode itu hanya dirangkai, dan kalah dari kode yang diubah orang di Kamus Kode.
 * Dependensi: node:crypto (hash revisi/challenge), lib/pusat-barang/aturan (uraiNama), ./nama; tanpa DB dan tanpa HTTP.
 * Main Functions: generateMasterBarang, bedaKata, findSimilarPrinciples, normalizePrincipleName, runMasterBarangSelfCheck.
 * Side Effects: Tidak ada pada flow normal; self-check hanya menulis hasil ke stdout.
 */
import { createHash } from "node:crypto";
import { uraiNama } from "@/lib/pusat-barang/aturan";
import { kataNomor, kataSama, perjelas } from "./nama";
import { breakdownByCode, isWinCode } from "./breakdown";

export type SourceItem = {
    sourceRow?: number;
    sourcePage?: number;
    kodePcpl?: string;
    // Kode Barang Win dari ekspor master lama; dipisah dari kodePcpl karena satu baris bisa punya
    // keduanya (KDBRG + KDPRC). Ini yang dibedah jadi struktur KLP/Sub/Aroma.
    kodeWin?: string;
    kelompokPcpl?: string;
    namaBarang: string;
    isiCtn?: string | number;
    ketTambahan?: string;
    satuan?: string;
    klp?: string;
    subKlp?: string;
    subKlp2?: string;
    aroma?: string;
    gramasi?: string;
    kemasan?: string;
    promo?: string;
    sachet?: string;
    golongan?: string;
    /** Tanda Kode Revisi di ujung kode; biasanya kosong. */
    revisi?: string;
    /** Singkatan di depan nama barang menurut formnya; tidak ada = memakai awalan master. */
    namaPcpl?: string;
    /** Kode 2 karakter principal menurut formnya: baris principal lain di form yang sama tidak ikut (lihat bacaFormFix). */
    kodePcplWin?: string;
    /** Kode bagian yang sudah ditulis di form; dipakai apa adanya selama nama bagiannya belum punya kode di Kamus Kode. */
    kode?: Partial<Record<CodebookLevel, string>>;
    /** Kode dan nama jadi menurut form, untuk dicocokkan dengan hasil hitungan. */
    hasilForm?: { kode: string; nama: string };
    /** Merek dan variannya dibaca dari nama karena sumbernya tidak punya kolom struktur; false = pembagiannya sudah diatur orang. */
    dariNama?: boolean;
    /** Pola kode yang diikuti barang hasil uraian nama (./uraikan). Bila ada, `kode` dipakai apa adanya dan bagian yang kosong memang kosong. */
    pola?: "form" | "lama";
    /** Ekor nama pola lama: "kode principal"KODE SINGKAT. */
    ekorNama?: string;
    /** Siapa yang membagi namanya; hilang sesudah pembagiannya diubah orang. */
    dibagi?: "ai" | "aturan";
    /** Isian yang tidak tertulis di nama principal, serta merek dan jenis bernomor baru: harus dipastikan orang sebelum finalisasi. */
    perluPasti?: string[];
    // Harga (dari price list principal) + margin. Distributor = harga beli MSM; BUJ = harga jual customer.
    hargaDistributorInclude?: number;
    hargaDistributorExclude?: number;
    hargaWholesalerInclude?: number;
    hargaWholesalerExclude?: number;
    hargaRetailerInclude?: number;
    hargaRetailerExclude?: number;
    hargaSupermarketInclude?: number;
    hargaSupermarketExclude?: number;
    hargaBujInclude?: number;
    hargaBujExclude?: number;
    marginPersen?: number; // % kategori (Note PDF): Sunco/Bumbue 9, Barsoap/Liquid Soap 10.
    confidence?: number;
    reviewNotes?: string[];
};

export type CodebookLevel = "klp" | "sub_klp" | "sub_klp2" | "aroma" | "gramasi" | "kemasan" | "promo" | "sachet" | "golongan";

export type CodebookEntry = {
    key: string;
    level: CodebookLevel;
    scope: string;
    sourceName: string;
    name: string;
    code: string;
    generated: boolean;
    /** Kodenya mengikuti barang Accurate; satu nomor di sana kadang memang dipakai dua nama, dan kode barang jadinya tetap diperiksa. */
    ikutAccurate?: boolean;
};

export type FormFixRow = {
    no: number;
    kodePcpl: string;
    kelompokPcpl: string;
    namaBarangPrinciple: string;
    isiCtn: string;
    ketTambahan: string;
    satuanFixWin: string;
    namaKelompokWin: string;
    kodeKelompokWin: string;
    kodeBarangWin2: string;
    len15: number;
    namaWin: string;
    len50: number;
    namaPcpl: string;
    kodePcplWin: string;
    namaKlp: string;
    kodeKlp: string;
    namaSubKlp: string;
    kodeSubKlp: string;
    namaSubKlp2: string;
    kodeSubKlp2: string;
    namaAroma: string;
    kodeAroma: string;
    namaGramasi: string;
    kodeGramasi: string;
    namaKemasan: string;
    kodeKemasan: string;
    namaPromo: string;
    kodePromo: string;
    namaSachet: string;
    kodeSachet: string;
    ketTambahan2: string;
    ketGolongan: string;
    kodeGolongan: string;
    kodeRevisi: string;
    hargaDistributorInclude: number;
    hargaDistributorExclude: number;
    hargaWholesalerInclude: number;
    hargaWholesalerExclude: number;
    hargaRetailerInclude: number;
    hargaRetailerExclude: number;
    hargaSupermarketInclude: number;
    hargaSupermarketExclude: number;
    hargaBujInclude: number;
    hargaBujExclude: number;
    marginPersen: number;
    sourceRow?: number;
    sourcePage?: number;
    confidence: number;
};

export type QcIssue = {
    severity: "error" | "warning" | "info";
    code: string;
    row?: number;
    message: string;
};

export type MasterQc = {
    errors: number;
    warnings: number;
    over50: number;
    invalidCodeLength: number;
    lowConfidence: number;
    duplicateCodes: number;
    gramasiNearDup: number;
    /** Temuan nama dan kode yang harus dipastikan orang; diisi ./service sesudah dibandingkan dengan Accurate. */
    perluPasti?: number;
    issues: QcIssue[];
};

export type GeneratedMaster = {
    sourceItems: SourceItem[];
    codebook: CodebookEntry[];
    formRows: FormFixRow[];
    qc: MasterQc;
    revisionHash: string;
};

export const FORM_FIX_COLUMNS: Array<{ key: keyof FormFixRow; label: string }> = [
    { key: "no", label: "NO" },
    { key: "kodePcpl", label: "Kode Pcpl" },
    { key: "kelompokPcpl", label: "Klp Brg Pcpl" },
    { key: "namaBarangPrinciple", label: "Nama Barang Principle" },
    { key: "isiCtn", label: "ISI/CTN" },
    { key: "ketTambahan", label: "Ket. Tambahan / Pembantu" },
    { key: "satuanFixWin", label: "SATUAN Fix Win" },
    { key: "namaKelompokWin", label: "Nama Kelompok Win" },
    { key: "kodeKelompokWin", label: "Kode Kelompok Win" },
    // Label ekspor = "Kode Barang"/"Nama Barang" (sama seperti master legacy) supaya file
    // hasil ekspor langsung terbaca parser /summary. "Kode BARANG Win2"/"Nama Win" = nama lama.
    { key: "kodeBarangWin2", label: "Kode Barang" },
    { key: "len15", label: "Panjang Kode" },
    { key: "namaWin", label: "Nama Barang" },
    { key: "len50", label: "Panjang Nama" },
    { key: "namaPcpl", label: "Nama Pcpl" },
    { key: "kodePcplWin", label: "kode  2 Digit (hrf+No)" },
    { key: "namaKlp", label: "Nama KLP" },
    { key: "kodeKlp", label: "kode  2 Digit (Nomor)" },
    { key: "namaSubKlp", label: "Nama Sub KLP" },
    { key: "kodeSubKlp", label: "kode  1 Digit (Nomor)" },
    { key: "namaSubKlp2", label: "Nama Sub KLP2" },
    { key: "kodeSubKlp2", label: "kode  1 Digit (Nomor)5" },
    { key: "namaAroma", label: "Nama Aroma/Rasa" },
    { key: "kodeAroma", label: "kode  2 Digit (Nomor)2" },
    { key: "namaGramasi", label: "Nama Gramasi atau Jumlah Pack per CTN" },
    { key: "kodeGramasi", label: "kode  4 Digit (Nomor)" },
    { key: "namaKemasan", label: "Nama Jenis Kemasan" },
    { key: "kodeKemasan", label: "kode  1 Digit (Nomor)3" },
    { key: "namaPromo", label: "Nama Promo" },
    { key: "kodePromo", label: "kode  1 Digit (Nomor)4" },
    { key: "namaSachet", label: "Gunakan ini apabila item tersebut sachet" },
    { key: "kodeSachet", label: "kode  1 Digit (Nomor)32" },
    { key: "ketTambahan2", label: "KET TAMBAHAN2" },
    { key: "ketGolongan", label: "KET. GOLONGAN" },
    { key: "kodeGolongan", label: "kode  1 Digit (Nomor)" },
    { key: "kodeRevisi", label: "Tanda Kode Revisi" },
    { key: "hargaDistributorInclude", label: "Harga Distributor (Incl PPN)" },
    { key: "hargaDistributorExclude", label: "Harga Distributor (Excl PPN)" },
    { key: "hargaWholesalerInclude", label: "Harga Wholesaler (Incl PPN)" },
    { key: "hargaWholesalerExclude", label: "Harga Wholesaler (Excl PPN)" },
    { key: "hargaRetailerInclude", label: "Harga Retailer (Incl PPN)" },
    { key: "hargaRetailerExclude", label: "Harga Retailer (Excl PPN)" },
    { key: "hargaSupermarketInclude", label: "Harga Supermarket (Incl PPN)" },
    { key: "hargaSupermarketExclude", label: "Harga Supermarket (Excl PPN)" },
    { key: "hargaBujInclude", label: "Harga BUJ/Customer (Incl PPN)" },
    { key: "hargaBujExclude", label: "Harga BUJ/Customer (Excl PPN)" },
    { key: "marginPersen", label: "Margin % (kategori)" },
];

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
const upper = (value: unknown) => clean(value).toUpperCase();

// Batas panjang Nama Win. Dulu 50 (batas Win), lalu 55. Sejak nama ditulis dengan kata utuh (owner 29 Des 2026) menjadi 70; Accurate menampung 255.
// Ini ambang REVIEW, bukan pemotongan otomatis (lihat QC LEN50_REVIEW).
export const NAMA_WIN_MAX = 70;

export function normalizePrincipleName(value: string): string {
    return upper(value).replace(/\b(PT|CV|TBK|INDONESIA|INDO)\b/g, " ").replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeKey(value: string): string {
    return upper(value).replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function tokens(value: string): string[] {
    return normalizeKey(value).split(" ").filter(Boolean);
}

export function damerau(a: string, b: string): number {
    const rows = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i++) rows[i][0] = i;
    for (let j = 0; j <= b.length; j++) rows[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
            }
        }
    }
    return rows[a.length][b.length];
}

export function principalSimilarity(a: string, b: string): number {
    const na = normalizePrincipleName(a), nb = normalizePrincipleName(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    const edit = 1 - damerau(na, nb) / Math.max(na.length, nb.length);
    const ta = new Set(tokens(na)), tb = new Set(tokens(nb));
    const intersection = [...ta].filter((token) => tb.has(token)).length;
    const tokenScore = intersection / Math.max(ta.size, tb.size, 1);
    const contains = na.includes(nb) || nb.includes(na) ? 0.92 : 0;
    return Math.max(edit, tokenScore, contains);
}

export function findSimilarPrinciples(input: string, existing: Array<{ id: string; principleName: string }>, threshold = 0.72) {
    return existing
        .map((item) => ({ ...item, score: principalSimilarity(input, item.principleName) }))
        .filter((item) => item.score >= threshold)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);
}

function inferGramasi(item: SourceItem): string {
    const explicit = upper(item.gramasi);
    if (explicit) return explicit;
    const name = upper(item.namaBarang);
    const matches = [...name.matchAll(/(?:\b|X)(\d+(?:[.,]\d+)?)\s*(KG|GR|G|ML|LTR|LT|L)\b/g)];
    if (!matches.length) return item.isiCtn ? `${clean(item.isiCtn)} PCS` : "1 PCS";
    const match = matches[matches.length - 1];
    const unit = match[2] === "G" ? "GR" : match[2] === "LTR" || match[2] === "LT" ? "L" : match[2];
    return `${match[1].replace(",", ".")} ${unit}`;
}

export function gramasiCode(value: string): string {
    const normalized = upper(value);
    const match = normalized.match(/(\d+(?:[.,]\d+)?)\s*(KG|GR|G|ML|LTR|LT|L|PCS)/);
    if (!match) return "0001";
    const number = Number(match[1].replace(",", "."));
    const unit = match[2];
    // Kebiasaan di Accurate: pecahan dibuang (4,5 GR = 0004), kecuali di bawah satu (0,3 GR = 0003).
    const bulat = number < 1 ? Math.round(number * 10) : Math.floor(number);
    if (unit === "KG" || unit === "L" || unit === "LTR" || unit === "LT") return `1${String(bulat).padStart(3, "0")}`.slice(-4);
    return String(bulat).padStart(4, "0").slice(-4);
}

function inferKemasan(item: SourceItem): string {
    if (clean(item.kemasan)) return upper(item.kemasan);
    const name = upper(item.namaBarang);
    const choices: Array<[RegExp, string]> = [
        [/\b(SACHET|SCH)\b/, "SCH"], [/\b(POUCH|PCH|REFILL)\b/, "PCH"], [/\b(BOTTLE|BOTOL|BTL)\b/, "BTL"],
        [/\b(CAN|KALENG)\b/, "CAN"], [/\b(JAR)\b/, "JAR"], [/\b(CUP)\b/, "CUP"], [/\b(BAG)\b/, "BAG"],
    ];
    return choices.find(([pattern]) => pattern.test(name))?.[1] ?? "PCS";
}

function inferKlp(item: SourceItem): string {
    if (clean(item.klp)) return upper(item.klp);
    if (clean(item.kelompokPcpl)) return upper(item.kelompokPcpl);
    // Item ber-kode Win sudah dibedah dari kodenya; KLP kosong berarti memang kosong. Tebakan
    // "2 kata pertama" di bawah malah menaruh nama principal jadi KLP ("KNF OVALE").
    if (isWinCode(item.kodeWin || item.kodePcpl || "")) return "";
    const name = upper(item.namaBarang);
    const category = ["SABUN", "LOTION", "SHAMPOO", "DETERGENT", "KECAP", "SAMBAL", "MINUMAN", "MAKANAN", "PARFUM", "TISSUE"]
        .find((word) => name.includes(word));
    return category ?? (tokens(name).slice(0, 2).join(" ") || "LAINNYA");
}

function golonganFor(gramasi: string): string {
    if (/\b(KG|GR|G)\b/.test(upper(gramasi))) return "GRAM";
    if (/\b(ML|L|LTR|LT)\b/.test(upper(gramasi))) return "LITER";
    return "PACK";
}

/** Baris form hanya dianggap kembar bila seluruh isinya sama: satu kode principal bisa dipakai beberapa varian atau ukuran. */
export const kunciForm = (item: SourceItem) => JSON.stringify({ ...item, namaBarang: upper(item.namaBarang), sourceRow: 0 });

/** `tersimpan` barang pertama sudah ada di master dan tidak pernah dibuang; yang kembar hanya dibuang dari berkas yang baru dibaca. */
function canonicalSource(items: SourceItem[], tersimpan: number): SourceItem[] {
    const seen = new Set<string>();
    return items.map((item) => ({ ...item, namaBarang: upper(item.namaBarang) }))
        .filter((item, urutan) => {
            if (!item.namaBarang) return false;
            // Keputusan user 2026-07-20: bila Kode Barang principal ada, dedup pakai kode+isi saja.
            // Nama sengaja DIBUANG dari kunci — hasil ekstraksi legacy sering kotor untuk baris yang
            // sama (ABC PI: "ABC BV NU ..." vs "ABC> BV NU ...") sehingga kembar lolos. Isi tetap
            // ikut karena satu kode principal bisa punya kemasan berbeda (FON: isi 12 vs 120).
            // Tanpa kode (banyak master hasil OCR), jatuh ke kunci nama lama.
            // Gramasi dinormalkan di kunci ("70 GR" == "70GR"): penyelaras menulis format donor
            // ke item tersimpan, jadi kiriman ulang item yang sama harus tetap terdeteksi kembar.
            // Kode Win menang atas kode principal: satu KDPRC bisa punya dua KDBRG yang memang
            // beda item (mis. "...010" vs "...010B" untuk baris bonus "B>"), jangan dilebur.
            const kode = upper(item.kodeWin) || upper(item.kodePcpl);
            const gram = inferGramasi(item);
            const umum = kode
                ? `${kode}|${clean(item.isiCtn)}`
                : `|${item.namaBarang}|${clean(item.isiCtn)}|${normGram(gram) || gram}`;
            const key = item.kode ? kunciForm(item) : umum;
            if (urutan >= tersimpan && seen.has(key)) return false;
            seen.add(key).add(umum); // daftar harga tidak menambah barang yang sudah ada dari form
            return true;
        });
}

// Item yang datang cuma sebagai "Kode Barang Win + Nama Win" (mis. master hasil ekspor To Win)
// dibedah dulu jadi kolom struktur. Hanya kolom KOSONG yang diisi — struktur yang sudah ada di
// sumber tetap menang, karena bisa jadi hasil kurasi manual.
function enrichFromWinCode(items: SourceItem[], namePcpl: string): SourceItem[] {
    const winCode = (item: SourceItem) => item.kodeWin || item.kodePcpl || "";
    const targets = items.filter((item) => !item.pola && isWinCode(winCode(item)));
    if (!targets.length) return items;
    // Dibedah sekaligus satu batch: batas kata KLP/aroma hanya bisa disimpulkan lintas baris.
    const parsed = breakdownByCode(targets.map((item) => ({ kode: winCode(item), nama: item.namaBarang })), namePcpl);
    const byItem = new Map(targets.map((item, i) => [item, parsed[i]]));
    return items.map((item) => {
        const hit = byItem.get(item);
        if (!hit) return item;
        // Label struktur (klp/sub/sub2/aroma) = SATU PAKET. Menambal sebagian saja membuat dua
        // pembagian berbeda atas nama yang sama bercampur dan kata jadi dobel
        // ("KECAP MANIS" + aroma "MANIS PCH" -> "KECAP MANIS MANIS PCH").
        const adaLabel = [item.klp, item.subKlp, item.subKlp2, item.aroma].some((value) => clean(value));
        return {
            ...item,
            klp: adaLabel ? item.klp : hit.klp,
            subKlp: adaLabel ? item.subKlp : hit.subKlp,
            subKlp2: adaLabel ? item.subKlp2 : hit.subKlp2,
            aroma: adaLabel ? item.aroma : hit.aroma,
            gramasi: clean(item.gramasi) || hit.gramasi,
            isiCtn: clean(item.isiCtn) || hit.isiCtn,
            kemasan: clean(item.kemasan) || hit.kemasan,
            reviewNotes: hit.notes.length ? [...(item.reviewNotes ?? []), ...hit.notes] : item.reviewNotes,
        };
    });
}

/** "+" ikut dibedakan: PA+ dan PA+++ adalah dua nama dengan dua kode. */
const kunciNama = (nama: string) => kataNomor(nama).join(" ");
export function codebookKey(level: CodebookLevel, scope: string, sourceName: string): string {
    return `${level}|${kunciNama(scope)}|${kunciNama(sourceName)}`;
}

// ---- Penyelaras item baru terhadap master yang sudah ada (deterministik, tanpa AI) ----
// Item input manual biasanya cuma bawa nama ("HARMONY SABUN MANDI BUAH 70 GR (NEW) - PEACH
// SAKURA"). Tanpa penyelaras, inferKlp jatuh ke kata kunci generik ("SABUN") dan struktur
// kode menyimpang dari 144 item MSM yang sudah benar. Penyelaras mencari "donor": item lama
// dengan batang nama sama (nama minus ekor aroma, gramasi, dan "(NEW)"), lalu mewarisi
// KLP/sub/kemasan/isi/format-gramasi donor; ekor " - X" menjadi aroma, disingkat memakai
// pasangan (ekor -> aroma) yang ditambang dari master itu sendiri.
const GRAM_RE = /(?:\b|X)(\d+(?:[.,]\d+)?)\s*(KG|GR|G|ML|LTR|LT|L)\b/g;

function normGram(value: string): string {
    const match = upper(value).match(/(\d+(?:[.,]\d+)?)\s*(KG|GR|G|ML|LTR|LT|L)\b/);
    if (!match) return "";
    const unit = match[2] === "G" ? "GR" : match[2] === "LTR" || match[2] === "LT" ? "L" : match[2];
    return `${Number(match[1].replace(",", "."))}${unit}`;
}

function stemOf(name: string): string {
    const head = upper(name).split(/\s+-\s+/)[0];
    return normalizeKey(head.replace(/\(NEW\)/g, " ").replace(GRAM_RE, " "));
}

function tailOf(name: string): string {
    const parts = upper(name).split(/\s+-\s+/);
    return parts.length > 1 ? normalizeKey(parts[parts.length - 1].replace(GRAM_RE, " ")) : "";
}

function alignSourceItems(items: SourceItem[]): SourceItem[] {
    const donors = new Map<string, SourceItem>();
    const abbrev = new Map<string, string>();
    for (const item of items) {
        if (!clean(item.klp) && !clean(item.kelompokPcpl)) continue;
        const stem = stemOf(item.namaBarang);
        if (stem && !donors.has(stem)) donors.set(stem, item);
        // Tambang singkatan kata dari pasangan sejajar: "STRAWBERRY ALPINE" vs "STRAW ALP".
        const tailWords = tailOf(item.namaBarang).split(" ").filter(Boolean);
        const aromaWords = normalizeKey(String(item.aroma ?? "")).split(" ").filter(Boolean);
        if (tailWords.length && tailWords.length === aromaWords.length) {
            tailWords.forEach((word, index) => {
                if (word.startsWith(aromaWords[index]) && !abbrev.has(word)) abbrev.set(word, aromaWords[index]);
            });
        }
    }
    if (!donors.size) return items;
    return items.map((item) => {
        if (clean(item.klp) || clean(item.kelompokPcpl)) return item;
        const donor = donors.get(stemOf(item.namaBarang));
        if (!donor) return item;
        const aligned: SourceItem = { ...item };
        aligned.kelompokPcpl = clean(donor.kelompokPcpl);
        aligned.klp = clean(item.klp) || clean(donor.klp);
        aligned.subKlp = clean(item.subKlp) || clean(donor.subKlp);
        aligned.subKlp2 = clean(item.subKlp2) || clean(donor.subKlp2);
        aligned.kemasan = clean(item.kemasan) || clean(donor.kemasan);
        aligned.satuan = clean(item.satuan) || clean(donor.satuan);
        aligned.isiCtn = clean(item.isiCtn) || clean(donor.isiCtn);
        // Format gramasi ikut donor bila nilainya sama ("70 GR" -> "70GR") agar kode dipakai ulang.
        const gram = normGram(inferGramasi(aligned));
        if (gram && gram === normGram(inferGramasi(donor))) aligned.gramasi = clean(donor.gramasi) || inferGramasi(donor);
        if (!clean(aligned.aroma)) {
            const tail = tailOf(item.namaBarang);
            // ponytail: kata ekor tak dikenal dibiarkan utuh (LEN50 review yang menangkap bila
            // kepanjangan); singkatan AI bisa menyusul kalau kamus tambang terbukti kurang.
            if (tail) aligned.aroma = tail.split(" ").map((word) => abbrev.get(word) ?? word).join(" ");
        }
        return aligned;
    });
}

const RE_ISI_KRT = /\bX\s*\d+\b/g;
const KATA_KEMASAN = /\b(SACHET|SCH|POUCH|PCH|BOTTLE|BOTOL|BTL|CAN|KALENG|KLG|JAR|CUP|BAG|BOX|TUBE|PACK|PCS|KRT|CTN)\b/g;
/**
 * Daftar principal yang hanya punya nama barang: tanpa ini semua varian mendapat kode yang sama dan katanya hilang dari nama. Merek = kata pertama
 * (atau kelompok principal), variannya = sisa katanya. Ditandai `dariNama` supaya pembagiannya diperiksa orang.
 */
function uraiDariNama(items: SourceItem[]): SourceItem[] {
    return items.map((item) => {
        if (item.kode || item.dariNama === false || isWinCode(item.kodeWin || item.kodePcpl || "") || [item.subKlp, item.subKlp2, item.aroma].some((x) => clean(x))) return item;
        const kata = upper(item.namaBarang).replace(GRAM_RE, " ").replace(RE_ISI_KRT, " ").replace(KATA_KEMASAN, " ").replace(/\s+/g, " ").trim().split(" ").filter((x) => /[A-Z0-9]/.test(x) || x === "+" || x === "&");
        const klp = upper(item.klp) || upper(item.kelompokPcpl) || kata[0] || "", milik = new Set(klp.split(" "));
        return klp ? { ...item, klp, aroma: kata.filter((x) => !milik.has(x)).join(" "), dariNama: true } : item;
    });
}

function makeAssigner(seed: CodebookEntry[]) {
    const entries = new Map(seed.map((entry) => [entry.key, { ...entry }])), dipakai = new Set<string>();
    return {
        /** `form` = kode yang tertulis di form, `bawaan` = kode tetap bila form tidak menulisnya. */
        get(level: CodebookLevel, scope: string, sourceName: string, width: number, form?: string, bawaan?: string) {
            const raw = upper(sourceName);
            const key = codebookKey(level, scope, raw), pertama = !dipakai.has(key);
            dipakai.add(key);
            const current = entries.get(key);
            // Kode yang dibetulkan di form menggantikan hitungan lama. Yang diubah orang di Kamus Kode (generated false) tetap, dan bedanya terlihat di Pemeriksaan.
            if (current && pertama && form && current.generated && current.code !== form) current.code = form;
            if (current) return current;
            const used = [...entries.values()].filter((entry) => entry.level === level && kunciNama(entry.scope) === kunciNama(scope));
            const max = used.reduce((value, entry) => Math.max(value, Number.parseInt(entry.code, 10) || 0), 0);
            const code = form || bawaan || String(max + 1).padStart(width, "0");
            const created = { key, level, scope: upper(scope), sourceName: raw, name: raw, code, generated: true } satisfies CodebookEntry;
            entries.set(key, created);
            return created;
        },
        // Kode yang barangnya sudah dibagi ulang atau dibuang tidak ikut, supaya nomornya bisa dipakai lagi.
        values: () => [...entries.values()].filter((entry) => dipakai.has(entry.key)).sort((a, b) => `${a.level}|${a.scope}|${a.code}`.localeCompare(`${b.level}|${b.scope}|${b.code}`)),
    };
}

const LABEL_TINGKAT_KODE: Record<CodebookLevel, string> = { klp: "KLP", sub_klp: "Sub KLP", sub_klp2: "Sub KLP2", aroma: "aroma", gramasi: "gramasi", kemasan: "kemasan", promo: "promo", sachet: "sachet", golongan: "golongan" };
/** Kode barang: principal 2, KLP 2, sub 1, sub kedua 1, varian 2, ukuran 4, kemasan 1, promo atau sachet 1. Huruf revisi menambah satu. */
export const KODE_PANJANG = 14;

/** Kata yang ada di satu nama saja; singkatan (SHMP dan SHAMPOO) dihitung sama, ROSE dan ROSEMARY tidak. Ukuran, isi, dan satuan kemasan tidak ikut dibandingkan. */
export function bedaKata(principal: string, barang: string): { hilang: string[]; tambahan: string[] } {
    const kata = (nama: string) => uraiNama(nama).kata.filter((x) => !/^X?\d+$/.test(x)), a = kata(principal), b = kata(barang), pasang = (x: string, daftar: string[]) => daftar.some((y) => kataSama(x, y));
    return { hilang: a.filter((x) => !pasang(x, b)), tambahan: b.filter((x) => !pasang(x, a)) };
}

function buildQc(rows: FormFixRow[], codebook: CodebookEntry[], source: SourceItem[]): MasterQc {
    const issues: QcIssue[] = [];
    const codeWidths: Record<CodebookLevel, number> = { klp: 2, sub_klp: 1, sub_klp2: 1, aroma: 2, gramasi: 4, kemasan: 1, promo: 1, sachet: 1, golongan: 1 };
    const codes = new Map<string, number[]>();
    rows.forEach((row) => {
        if (!row.namaBarangPrinciple) issues.push({ severity: "error", code: "NAME_REQUIRED", row: row.no, message: "Nama Barang Principle kosong." });
        if (row.len50 > NAMA_WIN_MAX) issues.push({ severity: "warning", code: "LEN50_REVIEW", row: row.no, message: `Nama barang ${row.len50} karakter, lebih dari ${NAMA_WIN_MAX}. Singkatkan, atau setujui sekaligus.` });
        if (row.len15 !== KODE_PANJANG + row.kodeRevisi.length) issues.push({ severity: "error", code: "CODE_LENGTH", row: row.no, message: `Kode barang ${row.len15} karakter, seharusnya ${KODE_PANJANG}. Perbaiki kode bagiannya di Kamus Kode.` });
        if (row.confidence < 0.8) issues.push({ severity: "warning", code: "LOW_CONFIDENCE", row: row.no, message: "Hasil ekstraksi dokumen perlu review." });
        const same = codes.get(row.kodeBarangWin2) ?? [];
        same.push(row.no); codes.set(row.kodeBarangWin2, same);
    });
    for (const [code, rowNos] of codes) {
        if (code && rowNos.length > 1) issues.push({ severity: "error", code: "DUPLICATE_CODE", row: rowNos[0], message: `Kode ${code} dipakai baris ${rowNos.join(", ")}.` });
    }
    const names = new Map<string, number[]>();
    rows.forEach((row) => names.set(row.namaWin, [...names.get(row.namaWin) ?? [], row.no]));
    for (const [name, rowNos] of names) if (name && rowNos.length > 1) issues.push({ severity: "error", code: "DUPLICATE_NAME", row: rowNos[0], message: `Nama "${name}" dipakai baris ${rowNos.join(", ")}.` });
    const pcpl = new Map<string, number[]>();
    rows.forEach((row) => pcpl.set(upper(row.kodePcpl), [...pcpl.get(upper(row.kodePcpl)) ?? [], row.no]));
    for (const [kode, rowNos] of pcpl) if (kode && rowNos.length > 1) issues.push({ severity: "warning", code: "KODE_PCPL_GANDA", row: rowNos[0], message: `Kode principal ${kode} dipakai baris ${rowNos.join(", ")}. Pastikan barangnya memang berbeda, bukan barang lama yang sudah diganti.` });
    const cbCodes = new Map<string, CodebookEntry>();
    for (const entry of codebook) {
        const scoped = `${entry.level}|${kunciNama(entry.scope)}|${entry.code}`;
        const previous = cbCodes.get(scoped);
        if (previous && previous.key !== entry.key && !(previous.ikutAccurate && entry.ikutAccurate)) issues.push({ severity: "error", code: "CODEBOOK_COLLISION", message: `Kode ${LABEL_TINGKAT_KODE[entry.level]} ${entry.code} dipakai dua nama: "${previous.name}" dan "${entry.name}". Ganti salah satunya di Kamus Kode.` });
        cbCodes.set(scoped, entry);
        if (entry.code.length !== codeWidths[entry.level]) issues.push({ severity: "error", code: "CODEBOOK_WIDTH", message: `Kode ${LABEL_TINGKAT_KODE[entry.level]} "${entry.name}" ${entry.code ? `tertulis ${entry.code}` : "masih kosong"}, seharusnya ${codeWidths[entry.level]} angka.` });
    }
    source.forEach((item, index) => {
        const row = rows[index], nama = item.ekorNama ? row.namaWin.replace(item.ekorNama, "") : row.namaWin, beda = bedaKata(perjelas(row.namaBarangPrinciple, row.kodePcplWin), perjelas(row.namaPcpl ? nama.slice(row.namaPcpl.length) : nama, row.kodePcplWin));
        // Nama pada form dibuat dengan tangan: kata yang tertukar di sini menjadi nama yang salah di Accurate dan di faktur.
        if (beda.hilang.length || beda.tambahan.length) issues.push({ severity: "warning", code: "NAMA_BEDA", row: row.no, message: `Nama barang berbeda dari nama principal. ${[
            beda.hilang.length ? `Tidak ikut: ${beda.hilang.join(", ")}` : "", beda.tambahan.length ? `Tidak ada di nama principal: ${beda.tambahan.join(", ")}` : ""].filter(Boolean).join(". ")}.` });
        const form = item.hasilForm;
        if (form?.kode && form.kode !== row.kodeBarangWin2) issues.push({ severity: "warning", code: "FORM_BEDA", row: row.no, message: `Kode di form ${form.kode}, hasil hitungan ${row.kodeBarangWin2}.` });
        if (form?.nama && upper(form.nama) !== row.namaWin) issues.push({ severity: "warning", code: "FORM_BEDA", row: row.no, message: `Nama di form "${upper(form.nama)}", hasil hitungan "${row.namaWin}".` });
    });
    source.forEach((item, index) => (item.perluPasti ?? []).forEach((message) => issues.push({ severity: "warning", code: "URAIAN", row: index + 1, message })));
    const dariNama = source.filter((item) => item.dariNama).length;
    if (dariNama) issues.push({ severity: "warning", code: "DARI_NAMA", message: `${dariNama} barang dibagi dari namanya karena sumbernya tidak menulis merek dan variannya. Periksa pembagiannya di Form Fix.` });
    source.forEach((item, index) => (item.reviewNotes ?? []).forEach((message) => issues.push({ severity: "warning", code: "SOURCE_REVIEW", row: index + 1, message })));
    // Deteksi item nama sama dengan gramasi mirip (beda <30%), mis. 850 vs 825 GR / 75 vs 68 GR.
    // Perubahan gramasi produk lama sering terjadi; minta konfirmasi supaya bukan duplikat tak sengaja.
    // Beda jauh (>=30%) dianggap SKU berbeda -> tidak diflag.
    const gramUnit = /(\d+(?:[.,]\d+)?)\s*(KG|GR|G|ML|LTR|LT|L)\b/;
    const gramValue = (value: string) => {
        const m = upper(value).match(gramUnit);
        if (!m) return null;
        const n = Number(m[1].replace(",", "."));
        if (!Number.isFinite(n) || n <= 0) return null;
        const u = m[2];
        if (u === "KG") return { n: n * 1000, fam: "W" };
        if (u === "L" || u === "LTR" || u === "LT") return { n: n * 1000, fam: "V" };
        if (u === "ML") return { n, fam: "V" };
        return { n, fam: "W" }; // GR / G
    };
    const baseName = (value: string) => upper(value).replace(new RegExp(gramUnit, "g"), " ").replace(/\s+/g, " ").trim();
    const gramGroups = new Map<string, Array<{ no: number; n: number; fam: string }>>();
    for (const row of rows) {
        const g = gramValue(String(row.namaGramasi ?? ""));
        const base = baseName(String(row.namaBarangPrinciple ?? ""));
        if (!g || !base) continue;
        const key = `${normalizeKey(String(row.namaKlp ?? ""))}|${normalizeKey(base)}`;
        const arr = gramGroups.get(key) ?? [];
        arr.push({ no: row.no, n: g.n, fam: g.fam });
        gramGroups.set(key, arr);
    }
    for (const arr of gramGroups.values()) {
        for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
            const a = arr[i], b = arr[j];
            if (a.fam !== b.fam || a.n === b.n) continue;
            const diff = Math.abs(a.n - b.n) / Math.max(a.n, b.n);
            if (diff > 0 && diff < 0.30) issues.push({ severity: "warning", code: "GRAMASI_NEAR_DUP", row: a.no, message: `Baris ${a.no} & ${b.no}: gramasi beda ${Math.round(diff * 100)}% (mirip); konfirmasi apakah ini perubahan gramasi produk yang sama.` });
        }
    }
    return {
        errors: issues.filter((issue) => issue.severity === "error").length,
        warnings: issues.filter((issue) => issue.severity === "warning").length,
        over50: issues.filter((issue) => issue.code === "LEN50_REVIEW").length,
        invalidCodeLength: issues.filter((issue) => issue.code === "CODE_LENGTH").length,
        lowConfidence: issues.filter((issue) => issue.code === "LOW_CONFIDENCE").length,
        duplicateCodes: issues.filter((issue) => issue.code === "DUPLICATE_CODE").length,
        gramasiNearDup: issues.filter((issue) => issue.code === "GRAMASI_NEAR_DUP").length,
        issues,
    };
}

export function generateMasterBarang(principleName: string, principleCode: string, incoming: SourceItem[], seedCodebook: CodebookEntry[] = [], awalan = "", tersimpan = 0): GeneratedMaster {
    const namePcpl = upper(principleName), depan = upper(awalan);
    const codePcpl = upper(principleCode);
    if (!namePcpl) throw new Error("Nama Principle wajib diisi.");
    if (!/^[A-Z0-9]{2}$/.test(codePcpl)) throw new Error("Kode Principle Win wajib tepat 2 karakter huruf/angka.");
    const sourceItems = uraiDariNama(alignSourceItems(enrichFromWinCode(canonicalSource(incoming, tersimpan), depan || namePcpl)));
    const assigner = makeAssigner(seedCodebook);
    const formRows: FormFixRow[] = sourceItems.map((item, index) => {
        const klpSource = inferKlp(item);
        const k = item.kode ?? {}, urai = item.pola ? k : null, lama = item.pola === "lama";
        // Barang hasil uraian nama membawa kode yang sudah dicocokkan dengan Accurate: kodenya hanya kalah dari yang diubah orang di Kamus Kode. Ukuran, kemasan, dan promonya
        // milik barang itu sendiri (satu kemasan bisa berangka beda bila isinya beda), jadi tidak masuk Kamus Kode.
        const ambil = (level: "klp" | "sub_klp" | "sub_klp2" | "aroma", scope: string, nama: string, lebar: number, bawaan?: string) => { const e: CodebookEntry = assigner.get(level, scope, nama, lebar, k[level], bawaan); if (!urai?.[level] || !e.generated) return e; e.ikutAccurate = true; return { ...e, code: urai[level] }; };
        const sendiri = (level: "gramasi" | "kemasan" | "promo", nama: unknown, bawaan: string) => ({ name: upper(nama), sourceName: upper(nama), code: urai?.[level] ?? bawaan });
        const klp = ambil("klp", namePcpl, klpSource, 2);
        const sub = ambil("sub_klp", klp.sourceName, upper(item.subKlp), 1, clean(item.subKlp) ? undefined : "0");
        const sub2 = lama ? { name: "", sourceName: "", code: "" } : ambil("sub_klp2", `${klp.sourceName}|${sub.sourceName}`, upper(item.subKlp2), 1, clean(item.subKlp2) ? undefined : "0");
        const aroma = ambil("aroma", `${klp.sourceName}|${sub.sourceName}|${sub2.sourceName}`, upper(item.aroma), 2, clean(item.aroma) ? undefined : "00");
        const gramasiSource = inferGramasi(item);
        const gramasi = urai ? sendiri("gramasi", item.gramasi, "0000") : assigner.get("gramasi", `${klp.sourceName}|${sub.sourceName}|${sub2.sourceName}|${aroma.sourceName}`, gramasiSource, 4, k.gramasi, gramasiCode(gramasiSource));
        // Sesuai instruksi: nomor kemasan kontekstual per KLP, selalu mulai 1; bukan kamus global.
        const kemasan = urai ? sendiri("kemasan", item.kemasan, "1") : assigner.get("kemasan", klp.sourceName, inferKemasan(item), 1, k.kemasan);
        const promo = urai ? sendiri("promo", item.promo, "0") : assigner.get("promo", klp.sourceName, upper(item.promo), 1, k.promo, clean(item.promo) ? undefined : "0");
        // SCH biasa ditulis sebagai kemasan. Kolom sachet hanya untuk barang yang memang diisi di sana, dan kodenya menggantikan kode promo.
        const sachet = clean(item.sachet) ? assigner.get("sachet", klp.sourceName, upper(item.sachet), 1, k.sachet) : { name: "", code: "" };
        const golonganName = upper(item.golongan) || golonganFor(gramasi.name);
        const golongan = assigner.get("golongan", namePcpl, golonganName, 1, clean(item.golongan) ? k.golongan : undefined);
        const revisi = upper(item.revisi).replace(/[^A-Z0-9]/g, "").slice(0, 1), awalan = item.namaPcpl === undefined ? depan : upper(item.namaPcpl), awal = item.pola ? perjelas(awalan, codePcpl) : awalan;
        const kodeBarang = `${codePcpl}${klp.code}${sub.code}${sub2.code}${aroma.code}${gramasi.code}${lama ? "0" : ""}${kemasan.code}${sachet.code || promo.code}${revisi}`;
        const isi = clean(item.isiCtn) || "1";
        // Barang dari ./uraikan ditulis dengan kata utuh. Nama yang ejaannya diganti orang di Kamus Kode dipakai apa adanya.
        const utuh = (x: { name: string; sourceName: string }) => (item.pola && x.name === x.sourceName ? perjelas(x.name, codePcpl) : x.name);
        // Kolom pembantu sering berisi barcode; angka sepanjang itu tidak pernah menjadi bagian nama.
        const namaWin = [awal, utuh(klp), utuh(sub), utuh(sub2), utuh(aroma), gramasi.name, "X", isi, sachet.name, kemasan.name, utuh(promo), item.ekorNama, /^\d{8,}$/.test(clean(item.ketTambahan)) ? "" : upper(item.ketTambahan)]
            .filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
        return {
            no: index + 1,
            kodePcpl: upper(item.kodePcpl), kelompokPcpl: upper(item.kelompokPcpl), namaBarangPrinciple: upper(item.namaBarang),
            isiCtn: isi, ketTambahan: upper(item.ketTambahan), satuanFixWin: upper(item.satuan) || kemasan.name,
            namaKelompokWin: [klp.name, sub.name].filter(Boolean).join(" "), kodeKelompokWin: `${codePcpl}${klp.code}${sub.code}`,
            kodeBarangWin2: kodeBarang, len15: kodeBarang.length, namaWin, len50: namaWin.length,
            namaPcpl: awal, kodePcplWin: codePcpl, namaKlp: klp.name, kodeKlp: klp.code,
            namaSubKlp: sub.name, kodeSubKlp: sub.code, namaSubKlp2: sub2.name, kodeSubKlp2: sub2.code,
            namaAroma: aroma.name, kodeAroma: aroma.code, namaGramasi: gramasi.name, kodeGramasi: gramasi.code,
            namaKemasan: kemasan.name, kodeKemasan: kemasan.code, namaPromo: promo.name, kodePromo: promo.code,
            namaSachet: sachet.name, kodeSachet: sachet.code, ketTambahan2: upper(item.ketTambahan),
            ketGolongan: golongan.name, kodeGolongan: golongan.code, kodeRevisi: revisi,
            hargaDistributorInclude: Number(item.hargaDistributorInclude ?? 0) || 0,
            hargaDistributorExclude: Number(item.hargaDistributorExclude ?? 0) || 0,
            hargaWholesalerInclude: Number(item.hargaWholesalerInclude ?? 0) || 0,
            hargaWholesalerExclude: Number(item.hargaWholesalerExclude ?? 0) || 0,
            hargaRetailerInclude: Number(item.hargaRetailerInclude ?? 0) || 0,
            hargaRetailerExclude: Number(item.hargaRetailerExclude ?? 0) || 0,
            hargaSupermarketInclude: Number(item.hargaSupermarketInclude ?? 0) || 0,
            hargaSupermarketExclude: Number(item.hargaSupermarketExclude ?? 0) || 0,
            hargaBujInclude: Number(item.hargaBujInclude ?? 0) || 0,
            hargaBujExclude: Number(item.hargaBujExclude ?? 0) || 0,
            // Margin % kategori dari Note price list MSM: Sunco/Bumbue 9%, sisanya (Barsoap/Liquid Soap) 10%.
            // ponytail: aturan kategori dari keterangan PDF; kalau sumber sudah kasih margin eksplisit, pakai itu.
            marginPersen: Number(item.marginPersen ?? 0) || (/\b(SUNCO|BUMBOE|BUMBUE|BUMBU)\b/.test(upper(`${item.namaBarang} ${item.klp ?? ""} ${item.kelompokPcpl ?? ""}`)) ? 9 : 10),
            sourceRow: item.sourceRow, sourcePage: item.sourcePage, confidence: Number(item.confidence ?? 1),
        };
    });
    const codebook = assigner.values();
    const qc = buildQc(formRows, codebook, sourceItems);
    const revisionHash = createHash("sha256").update(JSON.stringify({ principleName: namePcpl, principleCode: codePcpl, sourceItems, codebook, formRows })).digest("hex");
    return { sourceItems, codebook, formRows, qc, revisionHash };
}

export function runMasterBarangSelfCheck(): void {
    const result = generateMasterBarang("MSM", "M9", [
        { namaBarang: "Harmony Sabun Mandi 75 GR Bottle", isiCtn: 72, klp: "SABUN", kemasan: "BTL" },
        { namaBarang: "Harmony Sabun Mandi 100 GR Pouch", isiCtn: 48, klp: "SABUN", kemasan: "PCH" },
        { namaBarang: "Medicare Handwash 600 ML Bottle", isiCtn: 12, klp: "HANDWASH", kemasan: "BTL" },
    ]);
    const ok = (condition: boolean, message: string) => { if (!condition) throw new Error(`FAIL: ${message}`); };
    ok(result.formRows.length === 3, "semua item terbentuk");
    ok(result.formRows[0].kodeKemasan === "1" && result.formRows[1].kodeKemasan === "2", "kemasan satu KLP berurutan dari 1");
    ok(result.formRows[2].kodeKemasan === "1", "kemasan KLP baru reset ke 1");
    ok(result.formRows.every((row) => row.kodeSachet === ""), "kode sachet kosong untuk item non-sachet");
    const sachet = generateMasterBarang("MSM", "M9", [{ namaBarang: "Minuman Sachet 20 GR", isiCtn: 12, klp: "MINUMAN", kemasan: "SCH" }]);
    ok(sachet.formRows[0].kodeSachet === "" && sachet.formRows[0].namaKemasan === "SCH", "SCH adalah kemasan, bukan kolom sachet");
    const overflow = generateMasterBarang("MSM", "M9", Array.from({ length: 10 }, (_, index) => ({ namaBarang: `Item ${index + 1} 10 GR`, klp: "TES", kemasan: `K${index + 1}` })));
    ok(overflow.qc.issues.some((issue) => issue.code === "CODEBOOK_WIDTH"), "kapasitas kode 1 digit diblokir QC");
    ok(result.formRows.every((row) => row.kodePcplWin === "M9"), "kode principal konsisten");
    ok(principalSimilarity("PT MSM Indonesia", "MSM") > 0.9, "kemiripan principal terdeteksi");
    // namaWin = "MSM <klp> 10 GR X 1 PCS" -> panjang tetap 18 + panjang klp; dipakai untuk
    // menguji batas NAMA_WIN_MAX persis di batasnya dan satu huruf sesudahnya, bukan sekadar pendek vs panjang.
    const lenRow = (klpChars: number) => generateMasterBarang("MSM", "M9", [{ namaBarang: "Item Tes 10 GR", klp: "A".repeat(klpChars), subKlp: "", aroma: "", kode: {}, kemasan: "PCS", isiCtn: 1 }], [], "MSM").formRows[0];
    const atLimit = lenRow(NAMA_WIN_MAX - 18), overLimit = lenRow(NAMA_WIN_MAX - 17);
    ok(atLimit.len50 === NAMA_WIN_MAX, `panjang batas harus ${NAMA_WIN_MAX}, dapat ${atLimit.len50}`);
    ok(overLimit.len50 === NAMA_WIN_MAX + 1, `panjang lewat batas harus ${NAMA_WIN_MAX + 1}, dapat ${overLimit.len50}`);
    ok(!generateMasterBarang("MSM", "M9", [{ namaBarang: "Item Tes 10 GR", klp: "A".repeat(NAMA_WIN_MAX - 18), subKlp: "", aroma: "", kode: {}, kemasan: "PCS", isiCtn: 1 }], [], "MSM").qc.issues.some((issue) => issue.code === "LEN50_REVIEW"), `nama tepat ${NAMA_WIN_MAX} karakter tidak diflag`);
    ok(generateMasterBarang("MSM", "M9", [{ namaBarang: "Item Tes 10 GR", klp: "A".repeat(NAMA_WIN_MAX - 17), subKlp: "", aroma: "", kode: {}, kemasan: "PCS", isiCtn: 1 }], [], "MSM").qc.issues.some((issue) => issue.code === "LEN50_REVIEW"), `nama ${NAMA_WIN_MAX + 1} karakter diflag LEN50_REVIEW`);
    console.log("master-barang self-check OK");
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}`) runMasterBarangSelfCheck();
