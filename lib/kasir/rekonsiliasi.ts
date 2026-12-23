/*
 * Tujuan: Rekonsiliasi harian Kasir ↔ Incaso (K1a, BL-59) — lib MURNI tanpa I/O.
 *   (a) alokasi uang pelunasan (chequeAmount = nominal owner) ke ORANG salesman faktur: semua baris milik satu orang -> chequeAmount
 *       PENUH ke orang itu; multi-orang -> per baris invoicePayment, Σ ≠ chequeAmount -> selisihnya ke ember TAK TERALOKASI per
 *       pelunasan (membawa orang[] + arah; tidak pernah dibagi diam-diam); metode OTHERS dikeluarkan; cheque metode uang NEGATIF ->
 *       ember `nominal_negatif` penuh (owner 12 Okt, K-1 a), tidak mengurangi total orang;
 *   (b) masterSalesmanId -> kode (accurate_employee.number) -> ORANG (gabungan sales_code_merge per bulan);
 *   (c) rekonsiliasi per orang per hari: klop = sama persis ATAU setoran = total dibulatkan KE ATAS ke kelipatan Rp 100;
 *       Tutup hari terhalang sampai setiap selisih orang DAN setiap ember tak teralokasi dijelaskan (owner 11 Okt, T2);
 *       P0.4 tahap 3 (owner 22 Des): TIGA sumber per orang — laporan Sales (hasil tagih Form Kontrol) | setoran Kasir | pelunasan Accurate.
 *       Pelunasan sebuah nota ikut Sales yang MELAPOR menagihnya hari itu (mengganti keputusan 11 Okt "ikut salesman faktur"; tanpa laporan
 *       tetap salesman faktur). Status `metode_beda` dan `menunggu_posting` terlihat tetapi tidak menghalangi Tutup;
 *   (d) kunci hari: tutup/kunci tercatat ATAU ≥ 20.00 WITA; dibuka kembali hanya oleh event buka beralasan.
 * Keputusan owner: scratch/fiori-intake/OWNER-ANSWERS-S7-2026-10-10.md (C8 + Kasir 11 Okt). Kontrak: docs/handover/KASIR-KONTRAK.md.
 * Caller: K1b (pembaca Accurate, cache kasir_pelunasan*), K2 (route & UI /kasir), K3 (Beranda).
 * Dependensi: lib/insentif-payment-date (todayWita), lib/promo-ui (rupiah) — keduanya murni.
 * Main Functions: keSen, senKeTeks, alokasiPelunasan, orangDariKode, orangDariSalesmanId, orangFaktur, denganPenagih, klop, bulatkanKeAtas100,
 *   rekonsiliasiHari, menghalangi, tenggatPosting, rencanaSetoranOrang, penghalangTutup, snapshotHari, batasKunci, statusHari, bolehDiubah, hariKerja.
 * Side Effects: tidak ada.
 *
 * SEMUA nominal = SEN (bilangan bulat aman; Rp 1 = 100 sen) — tanpa galat floating. Nominal rusak = RangeError (gagal keras),
 * bukan 0 dan bukan dibulatkan.
 */
import { todayWita } from "../insentif-payment-date.ts";
import { rupiah } from "../promo-ui.ts";

/** Rupiah dalam sen (bilangan bulat aman). */
export type Sen = number;

const SEN_RP_100 = 100 * 100;

function wajibSen(v: number, apa: string): Sen {
    if (!Number.isSafeInteger(v)) throw new RangeError(`${apa} bukan sen bulat: ${String(v)}`);
    return v;
}

/**
 * Nominal desimal -> sen TEPAT. Masukan: angka JSON Accurate (108741.15) atau teks numeric Postgres ("108741.15").
 * Lebih dari 2 desimal, notasi e, pemisah ribuan, kosong, NaN/Infinity, di luar bilangan bulat aman -> RangeError.
 * (Teks isian manusia "Rp 1.250.000" BUKAN untuk fungsi ini — pakai parseLocaleNumber lib/insentif-sales-excel lalu keSen.)
 */
export function keSen(v: number | string): Sen {
    const t = typeof v === "number" ? (Number.isFinite(v) ? String(v) : "") : String(v).trim();
    const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(t);
    if (!m) throw new RangeError(`Nominal tidak sah: ${JSON.stringify(v)} (maks. 2 desimal, tanpa pemisah ribuan)`);
    const sen = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
    if (!Number.isSafeInteger(sen)) throw new RangeError(`Nominal di luar batas: ${JSON.stringify(v)}`);
    return m[1] && sen ? -sen : sen;
}

/** Sen -> teks numeric 2 desimal untuk kolom numeric(18,2) ("108741.15"). */
export function senKeTeks(sen: Sen): string {
    wajibSen(sen, "senKeTeks");
    const a = Math.abs(sen);
    return `${sen < 0 ? "-" : ""}${Math.trunc(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// (a) Alokasi uang pelunasan ke salesman
// ---------------------------------------------------------------------------------------------------------------------

/** Pelunasan retur / ayat silang (bukan uang masuk) — dikeluarkan dari rekonsiliasi, ditampilkan sebagai info non-kas. */
export const METODE_NON_KAS = "OTHERS";

/** Daftar putih metode UANG (owner: Tunai + Transfer + Giro), dicocokkan PERSIS. Metode lain (CREDIT_CARD, huruf/spasi beda) ->
 * ember tak teralokasi `metode_tak_dikenal` yang terlihat — tidak pernah dihitung tunai diam-diam. */
export const METODE_UANG: readonly string[] = ["CASH_OTHER", "BANK_TRANSFER", "BANK_CHEQUE"];

/** Satu baris faktur dalam pelunasan (sales-receipt detailInvoice[]). */
export interface PelunasanFaktur {
    fakturId: number;
    nomorFaktur?: string | null;
    /** detailInvoice[].invoice.masterSalesmanId; null = tidak ada. */
    masterSalesmanId: number | null;
    invoicePayment: Sen;
}

/** Satu pelunasan (sales-receipt) — bentuk cache kasir_pelunasan + kasir_pelunasan_faktur. */
export interface Pelunasan {
    id: number;
    nomor: string;
    /** transDate, YYYY-MM-DD. */
    tanggal: string;
    /** paymentMethod Accurate: CASH_OTHER | BANK_TRANSFER | BANK_CHEQUE | OTHERS | … */
    metode: string;
    chequeAmount: Sen;
    faktur: readonly PelunasanFaktur[];
}

/** Bagian uang satu pelunasan untuk satu ORANG. */
export interface BagianOrang {
    pelunasanId: number;
    nomor: string;
    metode: string;
    orang: string;
    /** Kode salesman baris faktur yang terlipat ke orang ini, urut. */
    kode: string[];
    /** masterSalesmanId tanpa kode di accurate_employee (orang = TANPA_SALESMAN). */
    salesmanIdTakDikenal: number[];
    jumlahFaktur: number;
    sen: Sen;
}

export type AlasanTakTeralokasi = "jumlah_invoice_payment_beda" | "tanpa_baris_faktur" | "metode_tak_dikenal" | "nominal_negatif";

export interface TakTeralokasi {
    pelunasanId: number;
    nomor: string;
    metode: string;
    chequeAmount: Sen;
    /** Σ invoicePayment yang DIALOKASIKAN (0 untuk metode_tak_dikenal / nominal_negatif: tidak ada yang dialokasikan). */
    jumlahInvoicePayment: Sen;
    /** chequeAmount − jumlahInvoicePayment: > 0 = uang lebih / lebih bayar, < 0 = kredit / non-kas (mis. useCredit). */
    sisa: Sen;
    arah: "lebih_bayar" | "kredit";
    alasan: AlasanTakTeralokasi;
    /** Orang pemilik baris faktur pelunasan itu (TANPA_SALESMAN = ""), urut kemunculan. */
    orang: string[];
}

/**
 * Owner 11 Okt: nominal = uang pelunasan (chequeAmount). Pelunasan yang SEMUA baris fakturnya milik SATU orang -> chequeAmount
 * PENUH ke orang itu (lebih bayar / kredit ikut orangnya, tanpa ember). Pelunasan multi-orang -> per baris invoicePayment; bila
 * Σ invoicePayment ≠ chequeAmount, baris tetap utuh dan SELISIHNYA masuk ember tak teralokasi berisi orang[] + arah (tidak dibagi
 * diam-diam). Tanpa baris faktur -> seluruh chequeAmount ke ember. Invarian: Σ bagian + Σ sisa = Σ chequeAmount metode uang.
 * Metode OTHERS -> `nonKas`, tidak dialokasikan. Cheque metode uang < 0 -> ember `nominal_negatif` penuh (K-1 a). Orang dihitung dengan peta
 * gabungan bulan `tanggal` pelunasan.
 */
export function alokasiPelunasan(daftar: readonly Pelunasan[], peta: PetaOrang) {
    const bagian: BagianOrang[] = [];
    const takTeralokasi: TakTeralokasi[] = [];
    const nonKas: Pelunasan[] = [];
    const sudah = new Set<number>();
    for (const p of daftar) {
        if (sudah.has(p.id)) throw new Error(`Pelunasan ganda di masukan: id ${p.id} (${p.nomor})`);
        sudah.add(p.id);
        wajibSen(p.chequeAmount, `chequeAmount ${p.nomor}`);
        for (const f of p.faktur) wajibSen(f.invoicePayment, `invoicePayment ${p.nomor}/${f.fakturId}`);
        if (p.metode === METODE_NON_KAS) {
            nonKas.push(p);
            continue;
        }
        if (!METODE_UANG.includes(p.metode)) {
            // K1b RENDAH 5a: cheque 0 = tak ada uang yang tak teralokasi; ember sisa 0 tak bisa dijelaskan (CHECK sisa <> 0) -> lewati.
            if (p.chequeAmount === 0) continue;
            takTeralokasi.push({ pelunasanId: p.id, nomor: p.nomor, metode: p.metode, chequeAmount: p.chequeAmount, jumlahInvoicePayment: 0,
                sisa: p.chequeAmount, arah: p.chequeAmount > 0 ? "lebih_bayar" : "kredit", alasan: "metode_tak_dikenal",
                orang: [...new Set(p.faktur.map((f) => orangFaktur(f, p.tanggal, peta).orang))] });
            continue;
        }
        // K-1 (owner 12 Okt, pilihan a): cheque metode UANG < 0 -> SELURUH nominal ke ember `nominal_negatif` (wajib dijelaskan sebelum
        // Tutup, meniru metode_tak_dikenal), TIDAK mengurangi total orang. Dulu dinetkan ke orang -> total < 0 -> klop() melempar ->
        // rekonsiliasiHari gagal untuk SEMUA orang.
        if (p.chequeAmount < 0) {
            takTeralokasi.push({ pelunasanId: p.id, nomor: p.nomor, metode: p.metode, chequeAmount: p.chequeAmount, jumlahInvoicePayment: 0,
                sisa: p.chequeAmount, arah: "kredit", alasan: "nominal_negatif",
                orang: [...new Set(p.faktur.map((f) => orangFaktur(f, p.tanggal, peta).orang))] });
            continue;
        }
        const per = new Map<string, BagianOrang>();
        let jumlah = 0;
        for (const f of p.faktur) {
            const { orang, kode } = orangFaktur(f, p.tanggal, peta);
            let b = per.get(orang);
            if (!b) per.set(orang, b = { pelunasanId: p.id, nomor: p.nomor, metode: p.metode, orang, kode: [], salesmanIdTakDikenal: [], jumlahFaktur: 0, sen: 0 });
            if (kode && !b.kode.includes(kode)) b.kode.push(kode);
            if (!kode && f.masterSalesmanId !== null && !b.salesmanIdTakDikenal.includes(f.masterSalesmanId)) b.salesmanIdTakDikenal.push(f.masterSalesmanId);
            b.jumlahFaktur++;
            b.sen += f.invoicePayment;
            jumlah += f.invoicePayment;
        }
        const daftarOrang = [...per.values()];
        for (const b of daftarOrang) {
            b.kode.sort();
            b.salesmanIdTakDikenal.sort((x, y) => x - y);
        }
        if (daftarOrang.length === 1) {
            daftarOrang[0].sen = p.chequeAmount; // satu orang: uang pelunasan utuh miliknya (cheque >= 0 di sini)
        } else {
            // K-1 (a) juga PER ORANG (tinjauan K1b): bagian orang yang negatif (Σ invoicePayment < 0) -> ember nominal_negatif, bagian orang
            // itu 0 — total orang tidak pernah negatif, jadi klop() tidak pernah melempar karena data Accurate.
            const negatif = daftarOrang.filter((b) => b.sen < 0);
            if (negatif.length) {
                takTeralokasi.push({ pelunasanId: p.id, nomor: p.nomor, metode: p.metode, chequeAmount: p.chequeAmount, jumlahInvoicePayment: 0,
                    sisa: negatif.reduce((a, b) => a + b.sen, 0), arah: "kredit", alasan: "nominal_negatif", orang: negatif.map((b) => b.orang) });
                for (const b of negatif) b.sen = 0;
            }
            // ponytail: satu pelunasan bisa punya dua ember (nominal_negatif + jumlah_invoice_payment_beda); penjelasan berkunci (pelunasan, sisa)
            // sehingga dua ember bersisa SAMA dijelaskan sekali. Plafon: kunci penjelasan + alasan bila kasus itu muncul.
            if (jumlah !== p.chequeAmount) {
                const sisa = p.chequeAmount - jumlah;
                takTeralokasi.push({ pelunasanId: p.id, nomor: p.nomor, metode: p.metode, chequeAmount: p.chequeAmount, jumlahInvoicePayment: jumlah,
                    sisa, arah: sisa > 0 ? "lebih_bayar" : "kredit", alasan: p.faktur.length ? "jumlah_invoice_payment_beda" : "tanpa_baris_faktur",
                    orang: daftarOrang.map((b) => b.orang) });
            }
        }
        bagian.push(...daftarOrang);
    }
    return { bagian, takTeralokasi, nonKas };
}

// ---------------------------------------------------------------------------------------------------------------------
// (b) salesman id -> kode -> ORANG
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Kunci orang untuk uang yang salesman-nya tidak dikenal (id null / id tanpa kode). String kosong SENGAJA: kolom
 * kasir_setoran.salesman_kode wajib tidak kosong (CHECK), jadi kunci ini tidak pernah bertabrakan dengan kode nyata.
 */
export const TANPA_SALESMAN = "";

export interface PetaOrang {
    /** accurate_employee: id (= masterSalesmanId) -> number (kode salesman). */
    kodeSalesman: ReadonlyMap<number, string>;
    /** sales_code_merge decision 'merge' per bulan "YYYY-MM": from_sales_code -> to_sales_code. */
    gabunganPerBulan: ReadonlyMap<string, Map<string, string>>;
    /** P0.4: faktur id -> ORANG yang melapor menagihnya hari itu (denganPenagih). Tanpa entri = salesman faktur. */
    penagih?: ReadonlyMap<number, string>;
}

/** Kode salesman -> kode ORANG pada bulan `tanggal` (rantai gabungan diikuti; tanpa gabungan / peta ke diri sendiri = orang sendiri).
 * Rantai siklik (A->B->C->A) = data gabungan rusak -> galat, bukan rotasi diam-diam ke salah satu kode. */
export function orangDariKode(kode: string, tanggal: string, peta: Pick<PetaOrang, "gabunganPerBulan">): string {
    let k = kode.trim();
    if (!k) return TANPA_SALESMAN;
    const g = peta.gabunganPerBulan.get(tanggal.slice(0, 7));
    const lewat = new Set([k]);
    for (let n = g?.get(k); n !== undefined && n !== k; n = g?.get(k)) {
        if (lewat.has(n)) throw new Error(`Gabungan kode siklik bulan ${tanggal.slice(0, 7)}: ${[...lewat, n].join(" -> ")}`);
        lewat.add(n);
        k = n;
    }
    return k;
}

export function orangDariSalesmanId(id: number | null, tanggal: string, peta: PetaOrang): { orang: string; kode: string | null } {
    const kode = id === null ? "" : (peta.kodeSalesman.get(id) ?? "").trim();
    return kode ? { orang: orangDariKode(kode, tanggal, peta), kode } : { orang: TANPA_SALESMAN, kode: null };
}

/** Pemilik uang satu baris faktur: Sales yang melapor menagih nota itu hari ini, selain itu salesman faktur. */
export function orangFaktur(f: Pick<PelunasanFaktur, "fakturId" | "masterSalesmanId">, tanggal: string, peta: PetaOrang) {
    const penagih = peta.penagih?.get(f.fakturId);
    return penagih === undefined ? orangDariSalesmanId(f.masterSalesmanId, tanggal, peta) : { orang: penagih, kode: penagih };
}

export type Cara = "tunai" | "transfer" | "giro";
export type PerCara = Record<Cara, Sen>;
const CARA: readonly Cara[] = ["tunai", "transfer", "giro"];
export const METODE_CARA: Record<Cara, string> = { tunai: "CASH_OTHER", transfer: "BANK_TRANSFER", giro: "BANK_CHEQUE" };

/** Hasil tagih satu kunjungan (ao_control_daily tertagih): instrumen bayar + nota yang ditagih. */
export interface LaporanSales {
    /** Kode salesman (= nomor karyawan Accurate). */
    kode: string;
    bagian: readonly { cara: Cara; sen: Sen; bank: string | null }[];
    nota: readonly { fakturId: number; sen: Sen }[];
}

/**
 * Peta + penagih dari laporan hari itu. ponytail: satu nota dilaporkan DUA orang di hari yang sama -> seluruhnya ke pelapor nominal terbesar
 * (seri: kode terkecil), tidak dibagi; plafon: bagi menurut nominal laporan bila kasus itu nyata.
 */
export function denganPenagih(peta: PetaOrang, laporan: readonly LaporanSales[], tanggal: string): PetaOrang {
    const per = new Map<number, Map<string, Sen>>();
    for (const l of laporan) {
        const orang = orangDariKode(l.kode, tanggal, peta);
        if (orang === TANPA_SALESMAN) continue;
        for (const n of l.nota) {
            if (n.sen <= 0) continue;
            const x = per.get(n.fakturId) ?? new Map<string, Sen>();
            per.set(n.fakturId, x.set(orang, (x.get(orang) ?? 0) + n.sen));
        }
    }
    return { ...peta, penagih: new Map([...per].map(([id, x]) => [id, [...x].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]])) };
}

/** Rekening bank perusahaan dari awalan nomor pelunasan (110105.2026.12.01293). Bank lain/tak dikenal = null (tidak dibandingkan). */
const BANK_AWALAN: Record<string, string> = { "110105": "Maybank", "110106": "Permata", "110107": "Permata", "110108": "BRI" };
export const BANK_LAIN = "Bank lain";
const BANK_PERUSAHAAN = new Set(Object.values(BANK_AWALAN));
export const bankDariNomor = (nomor: string) => BANK_AWALAN[nomor.slice(0, nomor.indexOf("."))] ?? BANK_LAIN;
/** Nama bank pilihan Kasir/Sales menurut yang bisa dikenali dari nomor pelunasan (BCA, Mandiri, BNI, BSI = Bank lain). */
export const bankPelunasan = (bank: string) => (BANK_PERUSAHAAN.has(bank) ? bank : BANK_LAIN);

// ---------------------------------------------------------------------------------------------------------------------
// (c) Rekonsiliasi per orang per hari
// ---------------------------------------------------------------------------------------------------------------------

/** ⌈sen / Rp 100⌉ × Rp 100 — aritmetika bulat (tepat untuk semua bilangan bulat aman, juga negatif). */
export function bulatkanKeAtas100(sen: Sen): Sen {
    wajibSen(sen, "bulatkanKeAtas100");
    const sisa = ((sen % SEN_RP_100) + SEN_RP_100) % SEN_RP_100;
    return sisa === 0 ? sen : sen - sisa + SEN_RP_100;
}

/** Owner 6–7 Okt + C8: klop = setoran sama persis ATAU = total dibulatkan ke atas ke kelipatan Rp 100. Nilai negatif = galat. */
export function klop(pelunasan: Sen, setoran: Sen): boolean {
    if (wajibSen(pelunasan, "klop pelunasan") < 0 || wajibSen(setoran, "klop setoran") < 0) {
        throw new RangeError(`klop: nilai negatif ditolak (pelunasan ${pelunasan}, setoran ${setoran})`);
    }
    return setoran === pelunasan || setoran === bulatkanKeAtas100(pelunasan);
}

/** Satu revisi setoran (kasir_setoran). Hanya revisi TERBESAR per kode yang berlaku. */
export interface SetoranRevisi {
    salesmanKode: string;
    revisi: number;
    tunai: Sen;
    transfer: Sen;
    giro: Sen;
    /** Transfer per bank (dari rincian kejadian); tanpa isian = tidak dibandingkan. */
    bank?: Record<string, Sen>;
}

/** Penjelasan selisih (kasir_selisih_catatan): angka saat dijelaskan; angka berubah = penjelasan tidak berlaku. */
export interface CatatanSelisih {
    salesmanKode: string;
    pelunasan: Sen;
    setoran: Sen;
    /** Laporan Sales saat dijelaskan; null = tanpa laporan. */
    laporan?: Sen | null;
}

/** Penjelasan uang tak teralokasi (kasir_tak_teralokasi_catatan, sudah disaring ke database Accurate yang dibaca):
 * berlaku untuk pelunasan itu selama `sisa` sama. */
export interface CatatanTakTeralokasi {
    pelunasanId: number;
    sisa: Sen;
}

export type StatusOrang = "klop" | "selisih" | "belum_setor" | "setoran_tanpa_pelunasan" | "metode_beda" | "menunggu_posting";
/** Status yang wajib dijelaskan sebelum Tutup. `metode_beda` (total cocok) dan `menunggu_posting` (setoran = laporan, Accurate belum) tidak. */
export const menghalangi = (s: StatusOrang) => s === "selisih" || s === "belum_setor" || s === "setoran_tanpa_pelunasan";

/** Revisi TERAKHIR satu rantai kode setoran yang terlipat ke seorang orang. */
export interface SetoranKode {
    kode: string;
    revisi: number;
    tunai: Sen;
    transfer: Sen;
    giro: Sen;
    total: Sen;
}

export interface BarisOrang {
    /** Kode orang (kode kanonik sesudah gabungan); TANPA_SALESMAN = "". */
    orang: string;
    /** Kode salesman (faktur & setoran) yang terlipat ke orang ini, urut. */
    kode: string[];
    pelunasan: Sen;
    pelunasanPerMetode: Record<string, Sen>;
    /** Pelunasan BANK_TRANSFER per bank (awalan nomor). */
    pelunasanPerBank: Record<string, Sen>;
    jumlahFaktur: number;
    /** Dilaporkan Sales (Form Kontrol, tertagih); null = tidak ada laporan. */
    laporan: (PerCara & { total: Sen; kunjungan: number; bank: Record<string, Sen> }) | null;
    /** Transfer yang diterima Kasir per bank (rincian kejadian). */
    setoranPerBank: Record<string, Sen>;
    /** null = belum ada setoran tercatat. Setoran 0 yang tercatat BUKAN null. Jumlah dari `setoranPerKode`. */
    setoran: { tunai: Sen; transfer: Sen; giro: Sen; total: Sen } | null;
    /** Revisi terakhir tiap rantai kode milik orang ini (urut kode) — dasar `rencanaSetoranOrang`. */
    setoranPerKode: SetoranKode[];
    /** setoran.total − pelunasan; null bila belum setor. */
    selisih: Sen | null;
    /** Nominal yang dipersoalkan status ini (bertanda; klop = 0): selisih = setoran − laporan (atau − pelunasan), menunggu_posting = setoran −
     * pelunasan, metode_beda = beda terbesar per metode/bank. */
    beda: Sen;
    status: StatusOrang;
    /** Total cocok (sejauh yang sudah ada) tetapi metode/bank berbeda antarsumber. */
    metodeBeda: boolean;
    dijelaskan: boolean;
    /** masterSalesmanId yang tidak dikenal accurate_employee (hanya untuk baris TANPA_SALESMAN). */
    salesmanIdTakDikenal: number[];
}

export interface MasukanRekonsiliasi {
    tanggal: string;
    pelunasan: readonly Pelunasan[];
    setoran: readonly SetoranRevisi[];
    laporan?: readonly LaporanSales[];
    catatan?: readonly CatatanSelisih[];
    catatanTakTeralokasi?: readonly CatatanTakTeralokasi[];
    peta: PetaOrang;
}

export interface HasilRekonsiliasi {
    tanggal: string;
    baris: BarisOrang[];
    takTeralokasi: (TakTeralokasi & { dijelaskan: boolean })[];
    nonKas: Pelunasan[];
    total: { laporan: Sen; pelunasan: Sen; setoran: Sen; takTeralokasi: Sen; nonKas: Sen };
}

type Sumber = { cara: PerCara; bank: Record<string, Sen> };
const NOL: PerCara = { tunai: 0, transfer: 0, giro: 0 };

/** Beda terbesar per metode (setoran boleh dibulatkan ke atas Rp 100) dan per bank (hanya bila kedua sisi seluruhnya bank perusahaan); 0 = sama. */
function bedaMetode(a: Sumber, setoran: Sumber): Sen {
    const cara = CARA.filter((k) => !klop(a.cara[k], setoran.cara[k])).map((k) => Math.abs(a.cara[k] - setoran.cara[k]));
    if (cara.length) return Math.max(...cara);
    const banks = [...new Set([...Object.keys(a.bank), ...Object.keys(setoran.bank)])];
    if (!Object.keys(a.bank).length || !Object.keys(setoran.bank).length || banks.some((b) => !BANK_PERUSAHAAN.has(b))) return 0;
    return Math.max(...banks.filter((b) => !klop(a.bank[b] ?? 0, setoran.bank[b] ?? 0)).map((b) => Math.abs((a.bank[b] ?? 0) - (setoran.bank[b] ?? 0))), 0);
}

/** Status satu orang dari tiga sumber (P0.4). Tanpa laporan Sales = aturan lama (setoran lawan pelunasan). */
function nilaiOrang(pelunasan: Sen, adaPelunasan: boolean, setoran: Sen | null, laporan: Sen | null, s: { lapor: Sumber | null; pel: Sumber; setor: Sumber }):
    { status: StatusOrang; beda: Sen; metodeBeda: boolean } {
    const hasil = (status: StatusOrang, beda: Sen, metodeBeda = false) => ({ status, beda, metodeBeda });
    if (setoran === null) {
        const wajib = Math.max(pelunasan, laporan ?? 0);
        return wajib === 0 ? hasil("klop", 0) : hasil("belum_setor", -wajib);
    }
    if (laporan !== null && !klop(laporan, setoran)) return hasil("selisih", setoran - laporan);
    const bedaLapor = s.lapor ? bedaMetode(s.lapor, s.setor) : 0;
    if (!klop(pelunasan, setoran)) {
        if (laporan === null) return adaPelunasan ? hasil("selisih", setoran - pelunasan) : hasil("setoran_tanpa_pelunasan", setoran);
        if (pelunasan > setoran) return hasil("selisih", setoran - pelunasan);
        // Belum semua diposting: metode hanya bisa dinilai dari laporan, atau bila yang diposting sudah MELEBIHI setoran metode itu.
        return hasil("menunggu_posting", setoran - pelunasan, bedaLapor > 0 || CARA.some((k) => s.pel.cara[k] > s.setor.cara[k]));
    }
    const beda = Math.max(bedaLapor, adaPelunasan ? bedaMetode(s.pel, s.setor) : 0);
    return beda > 0 ? hasil("metode_beda", beda, true) : hasil("klop", 0);
}

/**
 * Rekonsiliasi satu hari. `pelunasan` = semua pelunasan bertanggal `tanggal` (lain tanggal = galat pemanggil); `setoran` = semua
 * revisi hari itu (revisi terbesar per kode berlaku; kode setoran juga dilipat lewat gabungan bulan itu, jadi gabungan yang
 * diputuskan belakangan tetap menyatukan setoran orang yang sama). Baris = setiap orang yang punya laporan Sales, pelunasan, ATAU setoran.
 */
export function rekonsiliasiHari(m: MasukanRekonsiliasi): HasilRekonsiliasi {
    wajibTanggal(m.tanggal);
    for (const p of m.pelunasan) {
        if (p.tanggal !== m.tanggal) throw new Error(`Pelunasan ${p.nomor} bertanggal ${p.tanggal}, bukan ${m.tanggal}`);
    }
    const laporan = m.laporan ?? [];
    const { bagian, takTeralokasi, nonKas } = alokasiPelunasan(m.pelunasan, denganPenagih(m.peta, laporan, m.tanggal));

    type Kerja = { kode: Set<string>; pelunasan: Sen; perMetode: Record<string, Sen>; faktur: number; adaPelunasan: boolean;
        setoran: BarisOrang["setoran"]; perKode: SetoranKode[]; takDikenal: Set<number>; perBank: Record<string, Sen>; bankSetor: Record<string, Sen>;
        laporan: BarisOrang["laporan"] };
    const per = new Map<string, Kerja>();
    const ambil = (orang: string) => {
        let k = per.get(orang);
        if (!k) per.set(orang, k = { kode: new Set(), pelunasan: 0, perMetode: {}, faktur: 0, adaPelunasan: false, setoran: null, perKode: [], takDikenal: new Set(),
            perBank: {}, bankSetor: {}, laporan: null });
        return k;
    };

    const tambah = (r: Record<string, Sen>, kunci: string, sen: Sen) => { r[kunci] = (r[kunci] ?? 0) + sen; };

    for (const l of laporan) {
        const orang = orangDariKode(l.kode, m.tanggal, m.peta);
        const k = ambil(orang);
        if (orang !== TANPA_SALESMAN) k.kode.add(l.kode.trim());
        const x = k.laporan ??= { ...NOL, total: 0, kunjungan: 0, bank: {} };
        x.kunjungan++;
        for (const b of l.bagian) {
            if (wajibSen(b.sen, `laporan Sales ${l.kode}`) < 0) throw new RangeError(`Laporan Sales ${l.kode} negatif: ${b.sen}`);
            x[b.cara] += b.sen;
            x.total += b.sen;
            if (b.cara === "transfer" && b.sen) tambah(x.bank, b.bank ?? BANK_LAIN, b.sen);
        }
    }

    for (const b of bagian) {
        const k = ambil(b.orang);
        b.kode.forEach((x) => k.kode.add(x));
        b.salesmanIdTakDikenal.forEach((x) => k.takDikenal.add(x));
        k.pelunasan += b.sen;
        k.perMetode[b.metode] = (k.perMetode[b.metode] ?? 0) + b.sen;
        if (b.metode === METODE_CARA.transfer && b.sen) tambah(k.perBank, bankDariNomor(b.nomor), b.sen);
        k.faktur += b.jumlahFaktur;
        k.adaPelunasan = true;
    }

    // Lib memeriksa sendiri (tidak hanya mengandalkan CHECK DB): nominal >= 0, revisi bulat 1..n tanpa lubang & tanpa ganda per kode.
    const terakhir = new Map<string, SetoranRevisi>();
    const revisiPerKode = new Map<string, Set<number>>();
    for (const s of m.setoran) {
        for (const v of [s.tunai, s.transfer, s.giro]) {
            if (wajibSen(v, `setoran ${s.salesmanKode} revisi ${s.revisi}`) < 0) throw new RangeError(`Setoran ${s.salesmanKode} revisi ${s.revisi} negatif: ${v}`);
        }
        if (!Number.isSafeInteger(s.revisi) || s.revisi < 1) throw new Error(`Setoran ${s.salesmanKode}: revisi ${s.revisi} tidak sah (bulat ≥ 1)`);
        const rs = revisiPerKode.get(s.salesmanKode) ?? new Set<number>();
        if (rs.has(s.revisi)) throw new Error(`Setoran ${s.salesmanKode} revisi ${s.revisi} ganda`);
        revisiPerKode.set(s.salesmanKode, rs.add(s.revisi));
        const lama = terakhir.get(s.salesmanKode);
        if (!lama || s.revisi > lama.revisi) terakhir.set(s.salesmanKode, s);
    }
    for (const [kode, s] of terakhir) {
        if (revisiPerKode.get(kode)!.size !== s.revisi) throw new Error(`Setoran ${kode}: urutan revisi berlubang (terakhir ${s.revisi}, ada ${revisiPerKode.get(kode)!.size})`);
    }
    for (const s of terakhir.values()) {
        const k = ambil(orangDariKode(s.salesmanKode, m.tanggal, m.peta));
        k.kode.add(s.salesmanKode.trim());
        const a = k.setoran ?? { tunai: 0, transfer: 0, giro: 0, total: 0 };
        const total = s.tunai + s.transfer + s.giro;
        k.setoran = { tunai: a.tunai + s.tunai, transfer: a.transfer + s.transfer, giro: a.giro + s.giro, total: a.total + total };
        for (const [bank, sen] of Object.entries(s.bank ?? {})) tambah(k.bankSetor, bank, sen);
        k.perKode.push({ kode: s.salesmanKode.trim(), revisi: s.revisi, tunai: s.tunai, transfer: s.transfer, giro: s.giro, total });
    }

    const dijelaskan = new Set((m.catatan ?? []).map((c) => `${orangDariKode(c.salesmanKode, m.tanggal, m.peta)}|${c.pelunasan}|${c.setoran}|${c.laporan ?? ""}`));
    const baris: BarisOrang[] = [...per].map(([orang, k]) => {
        const total = k.setoran?.total ?? null;
        const caraPel = Object.fromEntries(CARA.map((c) => [c, k.perMetode[METODE_CARA[c]] ?? 0])) as PerCara;
        const n = nilaiOrang(k.pelunasan, k.adaPelunasan, total, k.laporan?.total ?? null, { lapor: k.laporan && { cara: k.laporan, bank: k.laporan.bank },
            pel: { cara: caraPel, bank: k.perBank }, setor: { cara: k.setoran ?? NOL, bank: k.bankSetor } });
        return {
            orang, kode: [...k.kode].sort(), pelunasan: k.pelunasan, pelunasanPerMetode: k.perMetode, pelunasanPerBank: k.perBank,
            jumlahFaktur: k.faktur, laporan: k.laporan, setoranPerBank: k.bankSetor,
            setoran: k.setoran, setoranPerKode: k.perKode.sort((x, y) => x.kode.localeCompare(y.kode)),
            selisih: total === null ? null : total - k.pelunasan, ...n,
            dijelaskan: dijelaskan.has(`${orang}|${k.pelunasan}|${total ?? 0}|${k.laporan?.total ?? ""}`), salesmanIdTakDikenal: [...k.takDikenal].sort((x, y) => x - y),
        };
    }).sort((a, b) => (a.orang === TANPA_SALESMAN ? 1 : 0) - (b.orang === TANPA_SALESMAN ? 1 : 0) || a.orang.localeCompare(b.orang));

    const embJelas = new Set((m.catatanTakTeralokasi ?? []).map((c) => `${c.pelunasanId}|${c.sisa}`));
    const jumlah = (xs: Sen[]) => xs.reduce((s, x) => s + x, 0);
    return {
        tanggal: m.tanggal, baris, nonKas,
        takTeralokasi: takTeralokasi.map((t) => ({ ...t, dijelaskan: embJelas.has(`${t.pelunasanId}|${t.sisa}`) })),
        total: {
            laporan: jumlah(baris.map((b) => b.laporan?.total ?? 0)),
            pelunasan: jumlah(baris.map((b) => b.pelunasan)),
            setoran: jumlah(baris.map((b) => b.setoran?.total ?? 0)),
            takTeralokasi: jumlah(takTeralokasi.map((t) => t.sisa)),
            nonKas: jumlah(nonKas.map((p) => p.chequeAmount)),
        },
    };
}

/** Satu baris kasir_setoran yang harus disisipkan (revisiSebelumnya = kolom revisi_sebelumnya). */
export interface RevisiBaru {
    salesmanKode: string;
    revisi: number;
    revisiSebelumnya: number | null;
    tunai: Sen;
    transfer: Sen;
    giro: Sen;
}

/**
 * RENCANA catat/koreksi setoran satu ORANG (K2 menulis SEMUA barisnya dalam SATU transaksi, diserialkan per tanggal):
 * kode utama (= `orang`, kode kanonik sesudah gabungan) mendapat revisi baru bernominal baru; setiap rantai kode LAIN yang terlipat
 * ke orang itu dan masih ≠ 0 mendapat revisi baru bernilai 0. Tanpa ini koreksi di satu rantai meninggalkan rantai lain dan total
 * orang terhitung dobel (gabungan sales_code_merge bisa diputuskan SESUDAH setoran dicatat per kode). Rantai yang sudah 0 tidak
 * ditulis ulang. `baris.setoranPerKode` = revisi terakhir tiap rantai (rekonsiliasiHari).
 */
export function rencanaSetoranOrang(baris: Pick<BarisOrang, "orang" | "setoranPerKode">, nominal: { tunai: Sen; transfer: Sen; giro: Sen }): RevisiBaru[] {
    if (baris.orang === TANPA_SALESMAN) throw new Error("Setoran tidak bisa dicatat untuk Tanpa salesman");
    for (const v of [nominal.tunai, nominal.transfer, nominal.giro]) {
        if (wajibSen(v, "nominal setoran") < 0) throw new RangeError(`Nominal setoran negatif: ${v}`);
    }
    const lanjut = (kode: string) => {
        const lama = baris.setoranPerKode.find((x) => x.kode === kode);
        return { salesmanKode: kode, revisi: (lama?.revisi ?? 0) + 1, revisiSebelumnya: lama?.revisi ?? null };
    };
    return [
        { ...lanjut(baris.orang), ...nominal },
        ...baris.setoranPerKode.filter((x) => x.kode !== baris.orang && x.total !== 0)
            .map((x) => ({ ...lanjut(x.kode), tunai: 0, transfer: 0, giro: 0 })),
    ];
}

const rp = (sen: Sen) => rupiah(senKeTeks(sen));

function alasanBaris(b: BarisOrang): string {
    const siapa = namaOrang(b.orang);
    const L = b.laporan?.total ?? null;
    if (b.status === "belum_setor" && L !== null) {
        return `${siapa} belum setor dan belum dijelaskan: Sales melapor menagih ${rp(L)}, pelunasan ${rp(b.pelunasan)}.`;
    }
    if (b.status === "belum_setor") return `${siapa} belum setor dan belum dijelaskan: pelunasan ${rp(b.pelunasan)}.`;
    const setoran = b.setoran?.total ?? 0;
    if (b.status === "setoran_tanpa_pelunasan") return `Setoran ${siapa} tanpa pelunasan belum dijelaskan: ${rp(setoran)}.`;
    if (L !== null && !klop(L, setoran)) return `Selisih ${siapa} belum dijelaskan: setoran ${rp(setoran)} lawan laporan Sales ${rp(L)} (${rp(setoran - L)}).`;
    return `Selisih ${siapa} belum dijelaskan: setoran ${rp(setoran)} lawan pelunasan ${rp(b.pelunasan)} (${rp(setoran - b.pelunasan)}).`;
}

const namaOrang = (orang: string) => (orang === TANPA_SALESMAN ? "Tanpa salesman" : orang);

function alasanEmber(t: TakTeralokasi): string {
    if (t.alasan === "metode_tak_dikenal") {
        return `Uang tak teralokasi ${t.nomor} belum dijelaskan: ${rp(t.sisa)} (metode ${JSON.stringify(t.metode)} tak dikenal; tidak dihitung ke orang).`;
    }
    if (t.alasan === "nominal_negatif") {
        const asal = t.chequeAmount < 0 ? "pelunasan Tunai/Transfer/Giro bernominal negatif" : "baris faktur bernominal negatif (invoicePayment)";
        return `Uang tak teralokasi ${t.nomor} belum dijelaskan: ${rp(t.sisa)} (${asal}; tidak dihitung ke `
            + `orang${t.orang.length ? ` ${t.orang.map(namaOrang).join(", ")}` : ""}).`;
    }
    if (t.alasan === "tanpa_baris_faktur") return `Uang tak teralokasi ${t.nomor} belum dijelaskan: ${rp(t.sisa)} (pelunasan tanpa baris faktur).`;
    const arah = t.arah === "lebih_bayar" ? "uang lebih / lebih bayar" : "kredit / non-kas";
    return `Uang tak teralokasi ${t.nomor} belum dijelaskan: ${rp(t.sisa)} ${arah} (pelunasan ${rp(t.chequeAmount)}, faktur `
        + `${rp(t.jumlahInvoicePayment)}; orang ${t.orang.map(namaOrang).join(", ")}).`;
}

/**
 * Syarat Tutup hari (spec it11 + owner 11 Okt T2): SETIAP baris orang yang menghalangi (menghalangi()) dijelaskan DAN SETIAP ember tak teralokasi
 * dijelaskan. `alasan` = kalimat siap tampil (urut: orang, lalu ember). Kunci otomatis 20.00 tidak memakai syarat ini (kunci ≠ tutup).
 */
export function penghalangTutup(h: HasilRekonsiliasi) {
    const baris = h.baris.filter((b) => menghalangi(b.status) && !b.dijelaskan);
    const takTeralokasi = h.takTeralokasi.filter((t) => !t.dijelaskan);
    const alasan = [...baris.map(alasanBaris), ...takTeralokasi.map(alasanEmber)];
    return { bisaDitutup: alasan.length === 0, alasan, baris, takTeralokasi };
}

/**
 * Snapshot angka untuk kasir_hari_event (tutup / kunci) — JSON murni, sen bulat. Banding dengan snapshot baru = "berubah sejak
 * ditutup". `terhalang` = alasan penghalangTutup SAAT itu: Tutup hanya sah bila kosong (CHECK kasir_hari_event_tutup_tuntas);
 * snapshot KUNCI otomatis boleh berisi — mencatat selisih/ember yang belum dijelaskan saat hari terkunci (menjelaskannya
 * sesudah itu butuh buka kembali, kasir.buka).
 */
export function snapshotHari(h: HasilRekonsiliasi) {
    return {
        versi: 2 as const, // 2 = + laporan Sales per orang (P0.4)
        tanggal: h.tanggal,
        total: { ...h.total },
        baris: h.baris.map((b) => ({ orang: b.orang, laporan: b.laporan?.total ?? null, pelunasan: b.pelunasan, setoran: b.setoran?.total ?? null, status: b.status, dijelaskan: b.dijelaskan })),
        takTeralokasi: h.takTeralokasi.map((t) => ({ pelunasanId: t.pelunasanId, nomor: t.nomor, sisa: t.sisa, alasan: t.alasan, arah: t.arah,
            orang: t.orang, dijelaskan: t.dijelaskan })),
        terhalang: penghalangTutup(h).alasan,
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// (d) Kunci hari 20.00 WITA
// ---------------------------------------------------------------------------------------------------------------------

/** Jejak kasir_hari_event. Urutan = id (urutan sisip), bukan urutan masukan. */
export interface EventHari {
    id: number;
    jenis: "tutup" | "kunci" | "buka";
    pada: Date | string;
    alasan?: string | null;
}

/** Alasan buka kembali minimal (sama dengan CHECK kasir_hari_event_alasan_buka dan pola idempotency_resolution). */
export const ALASAN_BUKA_MIN = 15;

const ISO_BEROFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/** `pada` event: Date sah atau teks ISO BEROFSET (Z / ±hh:mm). Teks tanpa ofset ditolak — zona tebakan menggeser kunci 20.00. */
function waktuPada(pada: Date | string): Date {
    const t = pada instanceof Date ? pada : ISO_BEROFSET.test(pada) ? new Date(pada) : null;
    if (t === null) throw new Error(`Waktu event bukan ISO berofset: ${JSON.stringify(pada)}`);
    if (Number.isNaN(t.getTime())) throw new Error(`Waktu event tidak sah: ${String(pada)}`);
    return t;
}

function wajibTanggal(tanggal: string) {
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(tanggal) ? Date.parse(`${tanggal}T00:00:00Z`) : NaN;
    if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== tanggal) throw new Error(`Format tanggal salah: ${tanggal} (YYYY-MM-DD)`);
}

/** 20.00 WITA (UTC+8 tetap) pada `tanggal`. */
export function batasKunci(tanggal: string): Date {
    wajibTanggal(tanggal);
    return new Date(`${tanggal}T20:00:00+08:00`);
}

/** 20.00 WITA pertama SESUDAH-atau-pada `t` belum lewat: hari WITA `t` bila t < 20.00, selain itu besoknya. */
function kunciSesudah(t: Date): Date {
    const hari = todayWita(t);
    const b = batasKunci(hari);
    return t < b ? b : batasKunci(todayWita(new Date(b.getTime() + 24 * 60 * 60 * 1000)));
}

export interface StatusHari {
    terkunci: boolean;
    sebab: "tutup" | "kunci" | "otomatis_20" | null;
    /** Kapan terbuka-nya berakhir otomatis (null bila sudah terkunci). */
    kunciBerikutnya: Date | null;
}

/**
 * Event terakhir (menurut id) yang sah menentukan: tutup/kunci -> terkunci. Tanpa event -> terkunci sejak 20.00 WITA hari itu.
 * Buka beralasan (≥ 15 huruf) -> terbuka sampai 20.00 WITA berikutnya sesudah waktu buka, lalu terkunci otomatis lagi
 * (owner 11 Okt, T1). Buka tanpa alasan sah diabaikan. `sekarang` disuntikkan (tanpa jam sistem).
 */
export function statusHari(tanggal: string, events: readonly EventHari[], sekarang: Date): StatusHari {
    const batasHari = batasKunci(tanggal);
    for (const e of events) waktuPada(e.pada);
    const sah = events.filter((e) => e.jenis !== "buka" || (e.alasan ?? "").trim().length >= ALASAN_BUKA_MIN);
    const akhir = [...sah].sort((a, b) => a.id - b.id).at(-1);
    if (akhir && akhir.jenis !== "buka") return { terkunci: true, sebab: akhir.jenis, kunciBerikutnya: null };
    // Buka tidak pernah memperpendek jendela hari itu sendiri (buka bertanggal lebih awal tetap sampai 20.00 hari itu).
    const sesudahBuka = akhir ? kunciSesudah(waktuPada(akhir.pada)) : batasHari;
    const batas = sesudahBuka > batasHari ? sesudahBuka : batasHari;
    return sekarang >= batas ? { terkunci: true, sebab: "otomatis_20", kunciBerikutnya: null } : { terkunci: false, sebab: null, kunciBerikutnya: batas };
}

/** Setoran / penjelasan hari `tanggal` boleh dicatat: tidak terkunci dan bukan hari yang belum tiba (WITA). */
export function bolehDiubah(tanggal: string, events: readonly EventHari[], sekarang: Date): boolean {
    return !statusHari(tanggal, events, sekarang).terkunci && tanggal <= todayWita(sekarang);
}

/** Tenggat posting Accurate (owner 22 Des): hari kerja BERIKUTNYA sesudah `tanggal`, pukul 20.00 WITA. */
export function tenggatPosting(tanggal: string): Date {
    let t = tanggal;
    do t = new Date(Date.parse(`${t}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10); while (!hariKerja(t));
    return batasKunci(t);
}

/** Hari kerja Senin–Sabtu (owner 11 Okt). */
export function hariKerja(tanggal: string): boolean {
    wajibTanggal(tanggal);
    return new Date(`${tanggal}T00:00:00Z`).getUTCDay() !== 0;
}
