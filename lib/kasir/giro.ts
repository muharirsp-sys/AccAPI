/*
 * Tujuan: Daftar giro (P0.4 tahap 4A, owner 22 Des 2026; Q113, Q1088) — MURNI. Satu LEMBAR giro disatukan dari tiga sumber lewat nomornya: laporan
 *   Sales (Form Kontrol), setoran Kasir, pelunasan Accurate (satu lembar sering membayar banyak pelunasan). Tidak ada tabel lembar; yang disimpan
 *   hanya penandaan petugas (giro_event). Mesin status: diterima -> disetor -> cair | ditolak; `batal` mundur satu langkah.
 * Caller: lib/kasir/giro-db.ts, lib/form-kontrol/nota-db.ts (giroDitolak), app/(dashboard)/giro (tipe + aksiSah).
 * Dependensi: lib/kalender-kerja (hariKerja), ./rekonsiliasi (tipe Sen).
 * Main Functions: nomorGiro, pelipatNomor, statusGiro, rantaiBerlaku, kunciRantaiBaru, aksiSah, bolehAksi, susunGiro, lewatTempo, kunciDitolak, giroDitolak, pelunasanDitolak, tanpaGiroDitolak.
 * Side Effects: tidak ada.
 */
import { hariKerja, type UbahanKalender } from "../kalender-kerja.ts";
import type { Sen } from "./rekonsiliasi.ts";

/** Lembar berjatuh tempo mulai tanggal ini masuk daftar (diagnosis 22 Des §8); yang lebih lama dianggap sudah beres di bank. */
export const GIRO_MULAI = "2026-12-01";
/** Sumber dibaca sejak tanggal ini (giro mundur ±60 hari). ponytail: tanpa batas atas; jalan naik = buang lembar cair > 1 tahun dari kueri. */
export const GIRO_BACA_MULAI = "2026-10-01";
/** Hari kerja sesudah jatuh tempo tanpa kabar bank = peringatan. */
export const GIRO_TENGGANG = 3;
/** Beda nominal antarsumber sampai Rp 100 = pembulatan (sama dengan toleransi setoran). */
const TOLERANSI: Sen = 10_000;

export type AksiGiro = "disetor" | "cair" | "ditolak" | "batal";
export type StatusGiro = "diterima" | "disetor" | "cair" | "ditolak";
export const AKSI_GIRO: readonly AksiGiro[] = ["disetor", "cair", "ditolak", "batal"];

// ---------------------------------------------------------------------------------------------------------------------
// Nomor
// ---------------------------------------------------------------------------------------------------------------------

/** Nama bank (dan singkatannya) di teks nomor giro -> bank. */
const BANK_TEKS: Record<string, string> = { BCA: "BCA", BRI: "BRI", BNI: "BNI", BTN: "BTN", BSI: "BSI", MANDIRI: "MANDIRI", MNDR: "MANDIRI", MDR: "MANDIRI", MDRI: "MANDIRI", CIMB: "CIMB", NIAGA: "CIMB",
    OCBC: "OCBC", NISP: "OCBC", MEGA: "MEGA", BJB: "BJB", DANAMON: "DANAMON", DMN: "DANAMON", BDI: "DANAMON", PERMATA: "PERMATA", PMT: "PERMATA", PANIN: "PANIN", MAYBANK: "MAYBANK", MYB: "MAYBANK",
    BII: "MAYBANK", UOB: "UOB", HSBC: "HSBC", BPD: "BPD", BTPN: "BTPN", SINARMAS: "SINARMAS", BUKOPIN: "BUKOPIN" };
/** Kata lain di depan nomor yang bukan seri giro. */
const BUKAN_SERI = new Set(["BG", "CEK", "CH", "CQ", "NO", "TGL", "JT", "REK", "AC", "RP"]);

/**
 * Nomor giro di dalam teks bebas Accurate / isian petugas: "BG BCA ZX 100200 (8,000,000) 21/12" -> ["ZX100200"]; "ZXA100201, ZXA100202" -> dua.
 * Isi kurung (nominal) dan tanggal dibuang. Seri = 1 sampai 3 huruf; tanpa seri = angka saja. Tidak ada nomor = [].
 */
export function nomorGiro(teks: string | null | undefined): string[] {
    const t = (teks ?? "").toUpperCase().replace(/\([^)]*\)/g, " ").replace(/(?<!\d)\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?(?!\d)/g, " ");
    const hasil = new Set<string>();
    for (const m of t.matchAll(/(?:(?<![A-Z0-9])([A-Z]{1,3})?[\s.\-]*|(?<=[A-Z]{4}))(\d{5,8})(?!\d)/g)) hasil.add(`${m[1] && !BUKAN_SERI.has(m[1]) && !BANK_TEKS[m[1]] ? m[1] : ""}${m[2]}`);
    // Nomor giro 6 angka; angka lebih panjang tanpa seri di sebelahnya = tanggal, nominal, atau rekening.
    const semua = [...hasil];
    return semua.some((n) => /^[A-Z]*\d{6}$/.test(n)) ? semua.filter((n) => !/^\d{7,}$/.test(n)) : semua;
}
/** Satu-satunya bank yang disebut teks; tidak ada atau lebih dari satu = null. */
function bankTeks(teks: string | null): string | null {
    const b = new Set((teks ?? "").toUpperCase().split(/[^A-Z]+/).map((k) => BANK_TEKS[k]).filter(Boolean));
    return b.size === 1 ? [...b][0] : null;
}
/** Isian nomor Kasir/Sales; yang tidak terbaca ("-", "BG") = lembar milik kunjungan itu saja, tidak pernah disatukan dengan toko lain. */
const kunciIsian = (s: { orang: string; toko: string | null; tanggal: string; nomor: string }): string[] => {
    const n = nomorGiro(s.nomor);
    return n.length ? n : [`#T${s.orang}|${s.toko ?? ""}|${s.tanggal}|${s.nomor.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 60)}`];
};
/** Kunci rantai penandaan "100200~2" -> kunci lembarnya "100200". */
const kunciLembar = (rantai: string) => rantai.split("~")[0];
/** Kunci untuk penandaan pertama satu lembar; yang sudah dipakai rantai lain (lembar yang dulu bernomor sama) tidak pernah dipakai ulang. */
export function kunciRantaiBaru(lembar: string, terpakai: ReadonlySet<string>): string {
    let k = lembar;
    for (let i = 2; terpakai.has(k); i++) k = `${lembar}~${i}`;
    return k;
}
/** Angka satu kunci ("ZX100200", "100200@BCA" -> "100200"); kunci tanpa nomor = null. */
const angka = (n: string) => /^[A-Z]*(\d+)(?:@[A-Z]+)?$/.exec(n)?.[1] ?? null;

/** Nomor tanpa seri ("100200") dilipat ke nomor berseri ("ZX100200") bila hanya ada SATU yang cocok; dua calon = dibiarkan terpisah (dan ditandai). */
export function pelipatNomor(semua: Iterable<string>): (n: string) => string {
    const per = new Map<string, Set<string>>();
    for (const n of semua) {
        const a = angka(n);
        if (a && a !== n) per.set(a, (per.get(a) ?? new Set()).add(n));
    }
    return (n) => (per.get(n)?.size === 1 ? [...per.get(n)!][0] : n);
}

// ---------------------------------------------------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------------------------------------------------

export interface EventGiro {
    id: number;
    kunci: string;
    jenis: AksiGiro;
    tanggal: string;
    bank: string | null;
    alasan: string | null;
    oleh: string;
    pada: string;
}

/** Lipatan event (urut id): `batal` membuang langkah terakhir yang masih berlaku. `akhir` = event yang menentukan status sekarang. */
export function statusGiro<T extends { jenis: AksiGiro }>(event: readonly T[]): { status: StatusGiro; akhir: T | null } {
    const tumpuk: T[] = [];
    for (const e of event) if (e.jenis === "batal") tumpuk.pop(); else tumpuk.push(e);
    const akhir = tumpuk.at(-1) ?? null;
    return { status: akhir ? akhir.jenis as StatusGiro : "diterima", akhir };
}

/** Langkah sah. cair/ditolak langsung dari `diterima` boleh: penyetoran ke bank belum tentu dicatat. */
export const aksiSah = (s: StatusGiro): AksiGiro[] => (s === "diterima" ? ["disetor", "cair", "ditolak"] : s === "disetor" ? ["cair", "ditolak", "batal"] : ["batal"]);

/** Izin: penyetoran ke bank = Kasir (kasir.catat); kabar bank = Finance (finance.update); OM/Admin (kasir.buka) semua. Batal = izin langkah itu. */
export function bolehAksi(aksi: AksiGiro, status: StatusGiro, izin: ReadonlySet<string>): boolean {
    const langkah = aksi === "batal" ? status : aksi;
    return izin.has("kasir.buka") || izin.has(langkah === "disetor" ? "kasir.catat" : "finance.update");
}

// ---------------------------------------------------------------------------------------------------------------------
// Lembar
// ---------------------------------------------------------------------------------------------------------------------

export interface PelunasanGiro {
    id: number;
    nomor: string;
    tanggal: string;
    nilai: Sen;
    chequeNo: string | null;
    chequeDate: string | null;
    faktur: { nomor: string; nilai: Sen; pelanggan: string | null }[];
}
export interface SumberLapangan {
    /** Kode sales. */
    orang: string;
    tanggal: string;
    nomor: string;
    jatuhTempo: string | null;
    nilai: Sen;
    /** Kode toko (hanya laporan Sales). */
    toko: string | null;
}
/** Isi satu lembar; disimpan apa adanya di giro_event.lembar saat ditandai. */
export interface IsiLembar {
    kunci: string;
    /** Teks nomor seperti tertulis di sumbernya. */
    nomor: string;
    /** null = tidak bisa ditentukan (satu pelunasan memuat beberapa giro dan tidak ada nominal per lembar). */
    nominal: Sen | null;
    jatuhTempo: string | null;
    /** false = hanya dari tanggal cek Accurate, yang sering diisi tanggal pelunasan. */
    jatuhTempoPasti: boolean;
    pelunasan: (Omit<PelunasanGiro, "chequeNo" | "chequeDate"> & { gabungan: boolean })[];
    kasir: SumberLapangan[];
    sales: SumberLapangan[];
}
export interface Lembar extends IsiLembar {
    status: StatusGiro;
    event: EventGiro[];
    lewat: boolean;
    periksa: string[];
    /** Status ditolak: pelunasan yang masih ada di Accurate menurut bacaan terakhir (harus dibatalkan Incaso). */
    belumDibatalkan: string[];
}

const jumlah = (xs: readonly { nilai: Sen }[]) => xs.reduce((a, x) => a + x.nilai, 0);
const iso = (y: number, m: number, d: number) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
/** "… 21/12" / "21/12/26" di teks cek -> tanggal; tanpa tahun = kemunculan pertama sejak 60 hari sebelum pelunasan. */
function tempoTeks(teks: string | null, tanggal: string): string | null {
    const m = /(?<!\d)(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?(?!\d)/.exec((teks ?? "").replace(/\([^)]*\)/g, " "));
    if (!m) return null;
    if (m[3]) return iso(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1]));
    const awal = new Date(Date.parse(`${tanggal}T00:00:00Z`) - 60 * 86_400_000).toISOString().slice(0, 10);
    const y = Number(awal.slice(0, 4));
    return [y, y + 1].map((x) => iso(x, Number(m[2]), Number(m[1]))).find((x) => x !== null && x >= awal) ?? null;
}
/** Nominal lembar di dalam kurung: "(8,000,000)" -> sen; hanya bila teks memuat satu nomor. */
function nominalTeks(teks: string | null): Sen | null {
    const m = nomorGiro(teks).length === 1 ? /\(\s*(?:RP\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{5,12})(?:[.,]\d{1,2})?\s*\)/i.exec(teks ?? "") : null;
    return m ? Number(m[1].replace(/[.,]/g, "")) * 100 : null;
}

/** Lewat `GIRO_TENGGANG` hari kerja (kalender kerja) sesudah jatuh tempo. */
export function lewatTempo(jatuhTempo: string, hariIni: string, ubahan: readonly UbahanKalender[] = []): boolean {
    let t = jatuhTempo;
    for (let n = 0; n < GIRO_TENGGANG;) {
        t = new Date(Date.parse(`${t}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
        if (hariKerja(t, ubahan)) n++;
    }
    return hariIni > t;
}

/** Kunjungan / setoran yang mencatat satu giro. */
const tanda = (s: Pick<SumberLapangan, "orang" | "toko" | "tanggal" | "nomor">) => JSON.stringify([s.orang, s.toko, s.tanggal, s.nomor.trim()]);

/**
 * Rantai yang berlaku bila satu lembar punya beberapa (dua lembar yang ternyata satu nomor): yang ditolak menang — sama dengan yang dibaca Form
 * Kontrol (kunciDitolak, per rantai) — selain itu yang terakhir ditandai. Penandaan berikutnya melanjutkan rantai itu.
 */
export function rantaiBerlaku<T extends { id: number; kunci: string; jenis: AksiGiro }>(event: readonly T[]): T[] {
    const per = new Map<string, T[]>();
    for (const e of event) per.set(e.kunci, [...(per.get(e.kunci) ?? []), e]);
    return [...per.values()].sort((a, b) => Number(statusGiro(b).status === "ditolak") - Number(statusGiro(a).status === "ditolak") || b.at(-1)!.id - a.at(-1)!.id)[0] ?? [];
}

/** Semua lembar dari tiga sumber + penandaannya. Lembar yang pernah ditandai selalu ikut walau sumbernya sudah hilang (isi = saat ditandai). */
export function susunGiro(x: { pelunasan: readonly PelunasanGiro[]; kasir: readonly SumberLapangan[]; sales: readonly SumberLapangan[];
    event: readonly (EventGiro & { lembar: IsiLembar })[]; hariIni: string; ubahan?: readonly UbahanKalender[] }): Lembar[] {
    const P = x.pelunasan.map((p) => ({ p, n: nomorGiro(p.chequeNo) }));
    const K = x.kasir.map((s) => ({ s, n: kunciIsian(s) }));
    const S = x.sales.map((s) => ({ s, n: kunciIsian(s) }));
    const lipat = pelipatNomor([...P, ...K, ...S].flatMap((r) => r.n));
    type Bahan = { p: typeof P; k: typeof K; s: typeof S; e: (typeof x.event)[number][]; ragu: string[] };
    const per = new Map<string, Bahan>();
    const di = (kunci: string) => {
        const b = per.get(kunci) ?? { p: [], k: [], s: [], e: [], ragu: [] };
        per.set(kunci, b);
        return b;
    };
    const kunci = (n: string[]) => [...new Set(n.map(lipat))];
    // Nomor yang disebut bersama dua bank atau lebih = lembar berbeda per bank.
    const bank = new Map<string, Set<string>>();
    for (const [teks, n] of [...P.map((r) => [r.p.chequeNo, r.n] as const), ...[...K, ...S].map((r) => [r.s.nomor, r.n] as const)]) {
        const b = bankTeks(teks);
        if (b) for (const k of kunci(n)) bank.set(k, (bank.get(k) ?? new Set()).add(b));
    }
    const tempat = (teks: string | null, n: string[]) => kunci(n).map((k) => {
        const banyak = (bank.get(k)?.size ?? 0) > 1, b = bankTeks(teks);
        const l = di(banyak && b ? `${k}@${b}` : k);
        if (banyak && !l.ragu.length) l.ragu.push("Nomor yang sama tercatat untuk beberapa bank");
        return l;
    });
    for (const r of P) for (const l of r.n.length ? tempat(r.p.chequeNo, r.n) : [di(`#P${r.p.id}`)]) l.p.push(r);
    for (const r of K) for (const l of tempat(r.s.nomor, r.n)) l.k.push(r);
    for (const r of S) for (const l of tempat(r.s.nomor, r.n)) l.s.push(r);
    // Lembar tanpa seri yang cocok dengan beberapa nomor berseri tidak disatukan, hanya ditandai.
    for (const [k, l] of per) {
        const a = angka(k);
        if (a === null) l.ragu.push("Nomor giro tidak terbaca, jadi tidak bisa dicocokkan dengan catatan lain");
        if (a && k.split("@")[0] === a && [...per.keys()].some((q) => q !== k && angka(q) === a && q.split("@")[0] !== a)) l.ragu.push("Seri tidak tertulis, dan ada beberapa giro lain dengan angka yang sama");
    }
    // Rantai penandaan (satu kunci event) menempel ke lembar yang memuat isi saat ditandai; kunci hanya cadangan.
    const rantai = new Map<string, Bahan["e"]>();
    for (const e of [...x.event].sort((a, b) => a.id - b.id)) rantai.set(e.kunci, [...(rantai.get(e.kunci) ?? []), e]);
    for (const [nama, e] of rantai) {
        const asal = kunciLembar(nama);
        const isi = e.at(-1)!.lembar, a = angka(asal);
        const calon = [...per].filter(([k]) => k === asal || (a !== null && angka(k) === a)).map(([, l]) => l);
        const id = new Set(isi.pelunasan.map((p) => p.id)), lapangan = new Set([...isi.kasir, ...isi.sales].map(tanda));
        const l = calon.find((c) => c.p.some((r) => id.has(r.p.id))) ?? calon.find((c) => [...c.k, ...c.s].some((r) => lapangan.has(tanda(r.s)))) ?? per.get(asal) ?? per.get(lipat(asal)) ?? di(asal);
        l.e.push(...e);
    }

    const hasil: Lembar[] = [];
    for (const [k, b] of per) {
        const satu = <T extends { n: string[] }>(xs: T[]) => xs.filter((r) => r.n.length <= 1);
        const isianGabungan = [...b.k, ...b.s].some((r) => r.n.length > 1);
        const nilaiKasir = jumlah(satu(b.k).map((r) => r.s)), nilaiSales = jumlah(satu(b.s).map((r) => r.s));
        const adaGabungan = b.p.some((r) => r.n.length > 1);
        const nilaiAccurate = adaGabungan ? 0 : jumlah(b.p.map((r) => r.p));
        const tertulis = b.p.map((r) => nominalTeks(r.p.chequeNo)).filter((v): v is Sen => v !== null);
        const nominal = (tertulis.length ? Math.max(...tertulis) : 0) || nilaiKasir || nilaiSales || nilaiAccurate || null;
        const tempoLapangan = [...new Set([...b.k, ...b.s].map((r) => r.s.jatuhTempo).filter((t): t is string => t !== null))];
        const tempoTulis = [...new Set(b.p.map((r) => tempoTeks(r.p.chequeNo, r.p.tanggal)).filter((t): t is string => t !== null))];
        // Tanggal cek yang berbeda dari tanggal pelunasan jelas diisi orang; yang sama = isian bawaan, belum tentu jatuh tempo.
        const tempoCek = [...new Set(b.p.filter((r) => r.p.chequeDate && r.p.chequeDate !== r.p.tanggal).map((r) => r.p.chequeDate!))];
        const pasti = tempoLapangan[0] ?? tempoTulis[0] ?? tempoCek[0] ?? null;
        const kini: IsiLembar = { kunci: k, nomor: b.k[0]?.s.nomor ?? b.s[0]?.s.nomor ?? b.p.find((r) => r.n.length === 1)?.p.chequeNo?.trim() ?? (k.startsWith("#") ? "" : k),
            nominal, jatuhTempo: pasti ?? b.p.map((r) => r.p.chequeDate ?? r.p.tanggal).sort().at(-1) ?? null, jatuhTempoPasti: pasti !== null,
            pelunasan: b.p.map(({ p, n }) => ({ id: p.id, nomor: p.nomor, tanggal: p.tanggal, nilai: p.nilai, faktur: p.faktur, gabungan: n.length > 1 })),
            kasir: b.k.map((r) => r.s), sales: b.s.map((r) => r.s) };
        b.e.sort((p, q) => p.id - q.id);
        const { status, akhir } = statusGiro(rantaiBerlaku(b.e));
        // Ditolak, atau semua sumbernya sudah hilang: tampilkan isi saat ditandai (pelunasannya memang akan dibatalkan di Accurate).
        const simpanan = status === "ditolak" ? akhir : b.p.length + b.k.length + b.s.length === 0 ? b.e.at(-1) ?? null : null;
        const isi: IsiLembar = simpanan ? { ...simpanan.lembar, kunci: k } : kini;
        const idKini = new Set(b.p.map((r) => r.p.id));
        if (!b.e.length && (isi.jatuhTempo === null || isi.jatuhTempo < GIRO_MULAI)) continue;
        const beda = (p: Sen, q: Sen) => p > 0 && q > 0 && Math.abs(p - q) > TOLERANSI;
        const tempo = new Set([...tempoLapangan, ...tempoTulis]);
        // Tanpa seri, angka yang sama bisa milik dua giro berbeda. (Berseri: satu giro untuk beberapa pelanggan memang biasa.)
        const banyakToko = angka(k) === k.split("@")[0] && (new Set(b.s.map((r) => r.s.toko)).size > 1 || new Set(b.p.flatMap((r) => r.p.faktur.map((f) => f.pelanggan)).filter(Boolean)).size > 1);
        const ragu = [...b.ragu, ...(banyakToko ? ["Seri tidak tertulis dan ada beberapa pelanggan; pastikan ini memang satu giro"] : [])];
        const periksa = simpanan ? ragu : [
            ...ragu,
            ...(new Set(b.e.map((e) => e.kunci)).size > 1 ? ["Pernah ditandai di dua nomor yang ternyata satu giro"] : []),
            ...(isianGabungan ? ["Laporan Sales atau setoran Kasir mencatat beberapa giro sekaligus; pembagian nilainya tidak tercatat"] : []),
            ...(adaGabungan ? ["Ada pelunasan yang memuat beberapa giro sekaligus; pembagian nilainya tidak tercatat"] : []),
            ...(beda(nilaiKasir, nilaiSales) ? ["Nilai laporan Sales berbeda dari setoran Kasir"] : []),
            ...(nominal !== null && nilaiAccurate - nominal > TOLERANSI ? ["Pelunasan Accurate melebihi nilai giro"] : []),
            ...(nominal !== null && nilaiAccurate > 0 && nominal - nilaiAccurate > TOLERANSI ? ["Belum semua nilai giro diinput ke Accurate"] : []),
            ...(tempo.size > 1 ? ["Tanggal jatuh tempo berbeda antara catatan Sales, Kasir, dan Accurate"] : []),
        ];
        hasil.push({ ...isi, status, event: b.e.map((e) => ({ id: e.id, kunci: e.kunci, jenis: e.jenis, tanggal: e.tanggal, bank: e.bank, alasan: e.alasan, oleh: e.oleh, pada: e.pada })), periksa,
            lewat: (status === "diterima" || status === "disetor") && isi.jatuhTempoPasti && isi.jatuhTempo !== null && lewatTempo(isi.jatuhTempo, x.hariIni, x.ubahan),
            belumDibatalkan: status === "ditolak" ? isi.pelunasan.filter((p) => idKini.has(p.id)).map((p) => p.nomor) : [] });
    }
    return hasil.sort((p, q) => (p.jatuhTempo ?? "").localeCompare(q.jatuhTempo ?? "") || p.kunci.localeCompare(q.kunci));
}

// ---------------------------------------------------------------------------------------------------------------------
// Giro ditolak bukan uang diterima (Form Kontrol)
// ---------------------------------------------------------------------------------------------------------------------

/** Event penolakan yang masih berlaku, satu per rantai (event urut id). */
export function kunciDitolak<T extends { kunci: string; jenis: AksiGiro }>(event: readonly T[]): T[] {
    const per = new Map<string, T[]>();
    for (const e of event) per.set(e.kunci, [...(per.get(e.kunci) ?? []), e]);
    return [...per.values()].map((xs) => statusGiro(xs)).flatMap(({ status, akhir }) => (status === "ditolak" && akhir ? [akhir] : []));
}
/** Isi lembar saat ditolak (`lembar.kunci` = nomornya saat itu, bukan kunci rantainya). */
export type Tolakan = { lembar: Pick<IsiLembar, "kunci" | "sales" | "pelunasan"> };

/** Pelunasan Accurate (atas faktur yang sedang dihitung) dibayar giro yang ditolak: ada saat ditandai, atau diposting sesudahnya dengan nomor yang sama. */
export const pelunasanDitolak = (p: { id: number; chequeNo: string | null }, tolakan: readonly Tolakan[]) => tolakan.some((t) => t.lembar.pelunasan.some((x) => x.id === p.id)
    || nomorGiro(p.chequeNo).some((n) => angka(n) === angka(t.lembar.kunci)));

type NotaTagih = { nominal: number; rincian?: { komponen?: string; cara: string; nominal: number }[] };
export interface KunjunganGiro {
    orang: string;
    toko: string;
    tanggal: string;
    pembayaran: readonly { id?: string; cara: string; giroNomor?: string | null }[] | null;
    cara: string | null;
    /** Isian giro lama: satu per kunjungan. */
    nomor: string | null;
}
/**
 * Isian giro satu kunjungan sudah ditolak: kunjungan itu ada di lembar saat ditolak, atau (laporan yang menyusul) nomor berserinya sama persis. Angka
 * sama saja tidak cukup: bisa giro toko lain. Isian berisi beberapa nomor baru dianggap ditolak bila SEMUANYA ditolak (nilai per giro tidak tercatat).
 */
export function giroDitolak(nomor: string | null | undefined, k: Pick<KunjunganGiro, "orang" | "toko" | "tanggal">, tolakan: readonly Tolakan[]): boolean {
    if (!nomor?.trim() || !tolakan.length) return false;
    const ini = tanda({ ...k, nomor });
    return kunciIsian({ ...k, nomor }).every((n) => tolakan.some(({ lembar: t }) => (n === t.kunci && angka(n) !== n)
        || ((n === t.kunci || angka(n) === angka(t.kunci)) && t.sales.some((s) => tanda(s) === ini))));
}
/** Nominal satu nota tagih tanpa bagian yang dibayar giro ditolak. */
export function tanpaGiroDitolak(n: NotaTagih, k: KunjunganGiro, tolakan: readonly Tolakan[]): number {
    if (!tolakan.length) return Number(n.nominal);
    const tolak = (komponen?: string) => {
        const g = k.pembayaran?.find((b) => b.id !== undefined && b.id === komponen);
        return giroDitolak(g ? g.giroNomor : k.nomor, k, tolakan);
    };
    if (!n.rincian?.length) return k.cara === "giro" && tolak() ? 0 : Number(n.nominal);
    const sen = n.rincian.reduce((a, r) => a + (r.cara === "giro" && tolak(r.komponen) ? Math.round(r.nominal * 100) : 0), 0);
    return Math.max(0, Math.round(Number(n.nominal) * 100) - sen) / 100;
}
