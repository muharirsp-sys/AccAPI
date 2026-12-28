/*
 * Tujuan: Hitungan murni rekonsiliasi KPI (P0.6; owner Q285, Q286, Q291-Q294, Q1164): turunan nilai per principal, jumlah perusahaan, pemeriksaan silang antar
 *   sumber, pembanding hari kerja setara, dan beda laporan terbitan dengan angka terkini. Data yang belum ada tetap null, tidak pernah dianggap nol.
 * Caller: lib/kpi/db, app/(dashboard)/kamus-kpi. Dependensi: lib/kalender-kerja, lib/insentif-value-source. Main Functions: turunan, jumlahkan, pemeriksaan, tanggalSetara,
 *   bandingTerbitan. Side Effects: tidak ada (murni, aman di klien).
 */
import { progresBulan, type UbahanKalender } from "../kalender-kerja";
import { valueSourceForBranch } from "../insentif-value-source";

export type NilaiPrincipal = {
    /** "" = faktur yang rinciannya belum terbaca, jadi principalnya belum diketahui. */
    principal: string;
    faktur: number; tanpaRincian: number; nilaiTanpaRincian: number;
    dpp: number; total: number;
    /** Dari ringkasan rincian barang; null = belum dihitung sebagian atau seluruhnya. */
    bruto: number | null; dppBarang: number;
    retur: number; dokumenRetur: number;
    /** File closing; null = belum diunggah untuk principal ini. */
    realisasi: number | null;
    /** Faktur sampai tanggal terakhir di file closing, supaya keduanya dibandingkan pada rentang yang sama. `salesBelum` = Sales di file itu yang
     *  masih punya faktur sesudah tanggal terakhirnya; `lengkap` = tidak ada Sales seperti itu dan tidak ada penjualan sesudah `sampai`. */
    closing: { sampai: string; dpp: number; bruto: number | null; lengkap: boolean; salesBelum: number } | null;
    /** null = pelunasan periode ini belum lengkap dibaca. */
    penerimaan: number | null;
    bertarget: number; tanpaTarget: number; kantor: number;
    ao: number; aoSales: number; ec: number; outlet: number; outletPeriksa: number;
    setara: Setara | null;
};
export type Setara = { hariKe: number; sampai: string; nilai: number; penuh: boolean };
export type Kelengkapan = { faktur: number; /** Nomor faktur yang tersimpan lebih dari sekali: nilainya terhitung dobel. */ nomorGanda: number; tanpaRincian: number; nilaiTanpaRincian: number; hariBelum: number; hariKas: { terbaca: number; perlu: number };
    /** Baris pelunasan bermetode yang belum dikenal, dan baris closing yang nama cabangnya bukan divisi Accurate. */
    metodeAsing: number; closingAsing: number };
export type Rekonsiliasi = { periode: string; sampai: string; berjalan: boolean; targetDari: "resmi" | "jks" | "campuran" | null; baris: NilaiPrincipal[]; total: NilaiPrincipal; kelengkapan: Kelengkapan; nilaiJual: string[] };

const persen = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
export function turunan(b: NilaiPrincipal) {
    const diskon = b.bruto === null ? null : b.bruto - b.dppBarang;
    return {
        diskon, persenDiskon: diskon === null || !b.bruto ? null : persen(diskon, b.bruto), ppn: b.total - b.nilaiTanpaRincian - b.dpp, bersih: b.total - b.retur, persenRetur: persen(b.retur, b.total),
        rataTransaksi: b.ec > 0 ? b.dppBarang / b.ec : null, persenBertarget: persen(b.bertarget, b.bertarget + b.tanpaTarget + b.kantor),
        tumbuh: b.setara && b.setara.nilai > 0 ? Math.round((b.dppBarang / b.setara.nilai - 1) * 1000) / 10 : null,
    };
}

/** Jumlah perusahaan. Outlet unik TIDAK dijumlahkan dari principal (satu toko bisa membeli tiga principal), jadi diisi pemanggil. */
export function jumlahkan(baris: readonly NilaiPrincipal[], outlet: { outlet: number; outletPeriksa: number }): NilaiPrincipal {
    const n = (f: (b: NilaiPrincipal) => number) => baris.reduce((s, b) => s + f(b), 0);
    const semua = (f: (b: NilaiPrincipal) => number | null, perlu: (b: NilaiPrincipal) => boolean) => (baris.some((b) => perlu(b) && f(b) === null) ? null : n((b) => f(b) ?? 0));
    const s = baris.flatMap((b) => (b.setara ? [b.setara] : [])), acuan = s.sort((a, z) => z.nilai - a.nilai)[0];
    return {
        principal: "Semua principal", faktur: n((b) => b.faktur), tanpaRincian: n((b) => b.tanpaRincian), nilaiTanpaRincian: n((b) => b.nilaiTanpaRincian), dpp: n((b) => b.dpp), total: n((b) => b.total),
        bruto: semua((b) => b.bruto, (b) => b.dppBarang !== 0), dppBarang: n((b) => b.dppBarang), retur: n((b) => b.retur), dokumenRetur: n((b) => b.dokumenRetur),
        // Sebagian principal belum mengunggah closing atau baru sebagian bulan: jumlahnya bukan realisasi perusahaan.
        closing: null, realisasi: semua((b) => (b.closing?.lengkap ? b.realisasi : null), (b) => b.dppBarang > 0), penerimaan: semua((b) => b.penerimaan, () => true),
        bertarget: n((b) => b.bertarget), tanpaTarget: n((b) => b.tanpaTarget), kantor: n((b) => b.kantor), ao: n((b) => b.ao), aoSales: n((b) => b.aoSales), ec: n((b) => b.ec), ...outlet,
        setara: acuan ? { ...acuan, nilai: s.reduce((x, y) => x + y.nilai, 0) } : null,
    };
}

/** Tanggal di bulan sebelumnya yang jumlah hari kerja lewatnya sama; `penuh` = bulan itu lebih pendek, dipakai sampai akhir. null = belum ada hari kerja. */
export function tanggalSetara(sampai: string, ubahan: readonly UbahanKalender[], principal: string): { hariKe: number; sampai: string; penuh: boolean } | null {
    const hariKe = progresBulan(sampai, ubahan, principal).lewat;
    if (hariKe === 0) return null;
    const [y, m] = sampai.split("-").map(Number), n = new Date(Date.UTC(y, m - 1, 0)).getUTCDate(), awalan = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 8);
    for (let i = 1; i <= n; i++) {
        const t = `${awalan}${String(i).padStart(2, "0")}`;
        if (progresBulan(t, ubahan, principal).lewat === hariKe) return { hariKe, sampai: t, penuh: false };
    }
    return { hariKe, sampai: `${awalan}${n}`, penuh: true };
}

export type Periksa = { kode: string; judul: string; hasil: "cocok" | "selisih" | "belum"; isi: string; beda: number | null };
const rp = (x: number) => `Rp ${new Intl.NumberFormat("id-ID").format(Math.round(x))}`;
/** Pembulatan rupiah penuh per faktur di kepala faktur; selisih di bawah itu bukan perbedaan data. */
const TOLERANSI_FAKTUR = 1;
export function pemeriksaan(r: Rekonsiliasi): Periksa[] {
    const t = r.total, k = r.kelengkapan, x: Periksa[] = [];
    const bedaBarang = t.dppBarang - t.dpp;
    x.push({ kode: "barang", judul: "Rincian barang dibanding total faktur", hasil: k.hariBelum > 0 ? "belum" : Math.abs(bedaBarang) <= TOLERANSI_FAKTUR * Math.max(1, t.faktur) ? "cocok" : "selisih", beda: bedaBarang,
        isi: k.hariBelum > 0 ? `${k.hariBelum} tanggal berubah sesudah dihitung dan dihitung ulang malam ini.` : `Beda ${rp(Math.abs(bedaBarang))} dari ${t.faktur.toLocaleString("id-ID")} faktur.` });
    x.push({ kode: "rincian", judul: "Faktur tanpa rincian", hasil: k.tanpaRincian > 0 ? "belum" : "cocok", beda: k.nilaiTanpaRincian,
        isi: k.tanpaRincian > 0 ? `${k.tanpaRincian} faktur senilai ${rp(k.nilaiTanpaRincian)} termasuk PPN belum masuk Value.` : "Semua faktur sudah terbaca rinciannya." });
    x.push({ kode: "ganda", judul: "Nomor faktur ganda", hasil: k.nomorGanda > 0 ? "selisih" : "cocok", beda: null,
        isi: k.nomorGanda > 0 ? `${k.nomorGanda} nomor faktur tersimpan lebih dari sekali, jadi nilainya terhitung dobel.` : "Setiap nomor faktur tersimpan sekali." });
    x.push({ kode: "kas", judul: "Pelunasan terbaca", hasil: k.hariKas.terbaca < k.hariKas.perlu || k.metodeAsing > 0 ? "belum" : "cocok", beda: null,
        isi: `${k.hariKas.terbaca} dari ${k.hariKas.perlu} tanggal lengkap dibaca dari Accurate.${k.metodeAsing > 0 ? ` ${k.metodeAsing} pembayaran memakai cara bayar yang belum dikenal.` : ""}` });
    for (const b of r.baris) if (b.realisasi !== null && b.closing) {
        const c = b.closing, jual = valueSourceForBranch(b.principal, r.nilaiJual) === "nilai_jual", dasar = jual ? c.bruto : c.dpp, [, bln, tgl] = c.sampai.split("-");
        const beda = dasar === null ? null : b.realisasi - dasar;
        x.push({ kode: `closing:${b.principal}`, judul: `File closing ${b.principal}`, hasil: beda === null ? "belum" : Math.abs(beda) >= 1 ? "selisih" : c.lengkap ? "cocok" : "belum", beda,
            isi: (c.lengkap ? "" : `File closing belum lengkap, terakhir tanggal ${tgl}/${bln}${c.salesBelum > 0 ? `, dan ${c.salesBelum} Sales masih punya faktur sesudah isi filenya` : ""}. Faktur dibandingkan sampai tanggal itu. `) + (beda === null ? "Penjualan bruto belum dihitung." : `Closing ${rp(b.realisasi)}, faktur ${jual ? "bruto" : "Value"} ${rp(dasar!)}. File closing sudah mengurangi retur; retur bulan ini ${rp(b.retur)} termasuk PPN.`) });
    }
    if (k.closingAsing) x.push({ kode: "closing-asing", judul: "Baris closing tanpa nama divisi", hasil: "belum", beda: null, isi: `${k.closingAsing} baris memakai nama yang bukan divisi Accurate, misalnya nama supervisor dari Laporan Harian. Realisasi principalnya belum dapat dinilai.` });
    const belum = r.baris.filter((b) => b.dppBarang > 0 && b.realisasi === null).length;
    if (belum) x.push({ kode: "closing", judul: "File closing belum tersedia", hasil: "belum", beda: null, isi: `${belum} principal belum punya file closing yang bisa dinilai bulan ini, jadi realisasi targetnya belum dapat dinilai.` });
    return x;
}
export const persenLengkap = (k: Kelengkapan) => persen(k.faktur - k.tanpaRincian, k.faktur);

/** Kolom yang dibandingkan antara laporan terbit dan angka terkini. */
export const KOLOM_BANDING = { dpp: "Value", total: "Nilai faktur", retur: "Retur", realisasi: "Realisasi target", penerimaan: "Penerimaan kas", ao: "AO", ec: "EC transaksi" } as const;
export type KolomBanding = keyof typeof KOLOM_BANDING;
export type Beda = { principal: string; kolom: KolomBanding; lama: number | null; kini: number | null };
/** Hanya yang berubah. Principal yang hilang atau baru dibanding nol faktur, bukan disembunyikan. */
export function bandingTerbitan(lama: Rekonsiliasi, kini: Rekonsiliasi): Beda[] {
    const a = new Map(lama.baris.map((b) => [b.principal, b])), z = new Map(kini.baris.map((b) => [b.principal, b]));
    return [...new Set([...a.keys(), ...z.keys()])].sort().flatMap((principal) => (Object.keys(KOLOM_BANDING) as KolomBanding[]).flatMap((kolom) => {
        const ada = a.has(principal) && z.has(principal), x = a.has(principal) ? a.get(principal)![kolom] : 0, y = z.has(principal) ? z.get(principal)![kolom] : 0;
        return x === y || (!ada && (x === null || y === null)) || (x !== null && y !== null && Math.abs(x - y) < 1) ? [] : [{ principal, kolom, lama: x, kini: y }];
    }));
}
