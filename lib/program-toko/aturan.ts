/*
 * Tujuan: Aturan MURNI kewajiban program per toko (owner Q1092, Q217, Q1018, Q1110): jenis program dan buktinya, status satu toko, siapa boleh memeriksa bukti, pemeriksaan isian,
 *   dan ringkasan promo potongan yang berlaku untuk satu toko. Tidak memberi potongan, tidak mengubah aturan promo, dan tidak membuat klaim.
 * Caller: ./db.ts, app/api/program-toko, app/(dashboard)/program-toko, kartu kunjungan, Beranda Sales, Pelanggan 360, lib/rbac.ts, db/schema.ts (tipe). Uji: ./aturan.test.ts.
 * Dependensi: lib/principal-validation (mesin peserta dan channel), lib/promo-ui (kalimat manfaat). Main Functions: masaKini, daftarMasa, statusToko, bolehKirim, periksaPutusan, uraiProgram, ringkasPromo.
 * Side Effects: tidak ada.
 */
import { aturanBerlaku, channelAllowed, outletAllowed } from "../principal-validation";
import { manfaat } from "../promo-ui";

/** `bukti` = yang diminta bila Admin tidak menulis sendiri (Q217); kosong = dinilai dari faktur. */
export const JENIS_PROGRAM = {
    display: { label: "Display", bukti: "Foto display di toko" }, listing: { label: "Listing", bukti: "Foto dokumen listing yang sudah disetujui toko" },
    pembelian: { label: "Target pembelian", bukti: "" }, sewa: { label: "Sewa tempat", bukti: "Foto perjanjian dan tempat yang disewa" }, event: { label: "Event", bukti: "Foto kegiatan" },
} as const satisfies Record<string, { label: string; bukti: string }>;
export type JenisProgram = keyof typeof JENIS_PROGRAM;
export const JENIS_PROGRAM_SAH = Object.keys(JENIS_PROGRAM) as JenisProgram[];
export const SATUAN = { RP: "Rupiah termasuk PPN", KRT: "Karton", PCS: "Satuan terkecil" } as const;
export type Satuan = keyof typeof SATUAN;

export const IZIN_PT = { lihat: "program_toko.lihat", kelola: "program_toko.kelola", periksa: "program_toko.periksa" } as const;
export const IZIN_PT_SEMUA: readonly string[] = Object.values(IZIN_PT);

export type StatusBukti = "menunggu" | "diterima" | "ditolak";
export type StatusToko = "belum_mulai" | "belum" | "menunggu" | "ulang" | "kurang" | "retur" | "terpenuhi" | "lewat" | "dihentikan";
export const STATUS_TOKO: Record<StatusToko, { label: string; tone: "pos" | "warn" | "neg" | "info" | "neu" }> = {
    ulang: { label: "Perlu diulang", tone: "neg" }, belum: { label: "Belum terlaksana", tone: "warn" }, kurang: { label: "Belum tercapai", tone: "warn" }, retur: { label: "Tercapai, retur belum lengkap", tone: "info" }, menunggu: { label: "Menunggu pemeriksaan", tone: "info" },
    lewat: { label: "Berakhir, belum terpenuhi", tone: "neg" }, belum_mulai: { label: "Belum mulai", tone: "neu" }, terpenuhi: { label: "Terpenuhi", tone: "pos" }, dihentikan: { label: "Dihentikan", tone: "neu" },
};
/** Yang menunggu foto bukti dari Sales, dan semua yang masih menunggu tindakan Sales di toko. */
export const PERLU_BUKTI: readonly StatusToko[] = ["ulang", "belum"], PERLU_SALES: readonly StatusToko[] = [...PERLU_BUKTI, "kurang"];
export const URUT_STATUS = Object.keys(STATUS_TOKO) as StatusToko[];

type Masa = { tiapBulan: boolean; dari: string; sampai: string };
const akhirBulan = (b: string) => new Date(Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)), 0)).toISOString().slice(0, 10);
const kecil = (a: string, b: string) => (a < b ? a : b), besar = (a: string, b: string) => (a > b ? a : b);
/** Masa bukti yang berjalan: '' bila cukup sekali, 'YYYY-MM' bila diminta tiap bulan. Sebelum mulai = bulan pertama; sesudah berakhir = bulan terakhir. */
export const masaKini = (p: Masa, hariIni: string) => (p.tiapBulan ? besar(kecil(hariIni, p.sampai), p.dari).slice(0, 7) : "");
/** Semua masa yang sudah mulai, terbaru dulu. */
export function daftarMasa(p: Masa, hariIni: string): string[] {
    const h = [masaKini(p, hariIni)];
    while (h[h.length - 1] > p.dari.slice(0, 7)) { const d = new Date(`${h[h.length - 1]}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); h.push(d.toISOString().slice(0, 7)); }
    return h;
}
export const rentangMasa = (p: Masa, masa: string): { dari: string; sampai: string } => (masa ? { dari: besar(`${masa}-01`, p.dari), sampai: kecil(akhirBulan(masa), p.sampai) } : { dari: p.dari, sampai: p.sampai });

export type Dinilai = Masa & { jenis: JenisProgram; dihentikan: boolean };
/** Status satu toko pada satu masa. `realisasi` dan `target` hanya untuk target pembelian. */
export function statusToko(p: Dinilai, masa: string, x: { bukti: StatusBukti | null; realisasi?: number; target?: number | null; returBelum?: number }, hariIni: string): StatusToko {
    const r = rentangMasa(p, masa), beli = p.jenis === "pembelian";
    if (beli ? (x.target ?? 0) > 0 && (x.realisasi ?? 0) >= x.target! : x.bukti === "diterima") return x.returBelum ? "retur" : "terpenuhi"; // retur yang belum terbaca masih bisa mengurangi hasilnya
    if (p.dihentikan) return "dihentikan";
    if (hariIni < r.dari) return "belum_mulai";
    if (x.bukti === "menunggu") return "menunggu";
    if (hariIni > r.sampai) return "lewat";
    return beli ? "kurang" : x.bukti === "ditolak" ? "ulang" : "belum";
}

type Tolak = { status: number; error: string };
const tolak = (status: number, error: string): Tolak => ({ status, error });
/** Foto dari toko sering menyusul ke kantor sesudah masanya berakhir. */
export const SUSULAN_HARI = 30;
/** Foto bukti dan angka fakturnya disimpan sekian hari sesudah program berakhir, untuk pemeriksaan klaim. */
export const SIMPAN_HARI = 400;
export const tambahHari = (t: string, n: number) => { const d = new Date(`${t}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** null = boleh mengirim bukti. Sales hanya untuk masa yang sedang berjalan; kantor boleh menyusulkan sampai SUSULAN_HARI hari sesudahnya. */
export function bolehKirim(p: Dinilai, masa: string, ada: StatusBukti | null, dari: "kunjungan" | "kantor", hariIni: string): Tolak | null {
    if (p.jenis === "pembelian") return tolak(409, "Target pembelian dihitung dari faktur, jadi tidak perlu bukti.");
    if (p.dihentikan) return tolak(409, "Program ini sudah dihentikan.");
    if (!daftarMasa(p, hariIni).includes(masa)) return tolak(400, "Bulan buktinya tidak termasuk program ini.");
    const r = rentangMasa(p, masa);
    if (hariIni < r.dari) return tolak(409, "Program ini belum mulai.");
    if (hariIni > (dari === "kantor" ? tambahHari(r.sampai, SUSULAN_HARI) : r.sampai)) return tolak(409, dari === "kantor" ? `Bukti hanya bisa disusulkan sampai ${SUSULAN_HARI} hari sesudah masanya berakhir.` : "Masa buktinya sudah berakhir. Kirim fotonya ke Admin Promo.");
    return ada === "menunggu" ? tolak(409, "Bukti sebelumnya masih menunggu pemeriksaan.") : ada === "diterima" ? tolak(409, "Bukti toko ini sudah diterima.") : null;
}
export const ALASAN_MIN = 5, TEKS_MAKS = 1000;
/** `semula` = status yang dilihat pemeriksa saat menekan tombolnya; layar yang sudah basi tidak boleh membatalkan penerimaan orang lain.
 * null = boleh. Bukti yang sudah diterima masih bisa ditolak bila belakangan ternyata salah; yang mengirim tidak memeriksa buktinya sendiri. */
export function periksaPutusan(b: { status: StatusBukti; dikirimId: string }, terima: boolean, alasan: string, a: { id: string; periksa: boolean }, semula: string = "menunggu"): Tolak | null {
    if (!a.periksa) return tolak(403, "Akun Anda belum diberi izin memeriksa bukti program. Hubungi Admin.");
    if (b.dikirimId === a.id) return tolak(403, "Bukti yang Anda kirim sendiri diperiksa orang lain.");
    if (b.status !== semula || b.status === "ditolak" || (terima && b.status === "diterima")) return tolak(409, "Bukti ini sudah diperiksa. Muat ulang halaman.");
    return !terima && alasan.trim().length < ALASAN_MIN ? tolak(400, `Tulis apa yang harus diperbaiki, minimal ${ALASAN_MIN} huruf.`) : null;
}

export type IsianProgram = { id: string; jenis: JenisProgram; principal: string; surat: string; nama: string; kewajiban: string; manfaat: string; buktiMinta: string; tiapBulan: boolean; dari: string; sampai: string;
    target: number | null; satuan: Satuan | null; barang: string[]; toko: string[] };
const teks = (v: unknown, maks = TEKS_MAKS) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, maks) : "");
const tanggal = (v: unknown) => { const t = teks(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().slice(0, 10) === t ? t : ""; };
export const TOKO_MAKS = 2000, BARANG_MAKS = 1000, HARI_MAKS = 400;
/** Kode yang ditempel dari Excel atau diketik: dipisah baris, koma, titik koma, atau tab. */
export const bacaKode = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,;]+/) : []).map((x) => String(x).trim().toUpperCase()).filter(Boolean))];
export function uraiProgram(v: unknown): { isi: IsianProgram } | { error: string } {
    const x = (v ?? {}) as Record<string, unknown>, jenis = String(x.jenis) as JenisProgram, dari = tanggal(x.dari), sampai = tanggal(x.sampai), barang = bacaKode(x.barang), toko = bacaKode(x.toko), target = Math.round(Number(x.target) * 100) / 100;
    if (typeof x.id !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x.id)) return { error: "Isian program tidak terbaca. Muat ulang layar." };
    if (!Object.hasOwn(JENIS_PROGRAM, jenis)) return { error: "Pilih jenis programnya." };
    const isi = { id: x.id.toLowerCase(), jenis, principal: teks(x.principal, 80).toUpperCase(), surat: teks(x.surat, 80), nama: teks(x.nama, 200), kewajiban: teks(x.kewajiban), manfaat: teks(x.manfaat), dari, sampai, barang, toko };
    if (!isi.principal) return { error: "Pilih principalnya." };
    if (isi.surat.length < 3) return { error: "Tulis nomor suratnya, atau dasar programnya bila tidak bersurat." };
    if (isi.nama.length < 5) return { error: "Tulis nama programnya, minimal 5 huruf." };
    if (!dari || !sampai) return { error: "Isi tanggal mulai dan berakhirnya." };
    if (dari > sampai) return { error: "Tanggal mulai lebih akhir dari tanggal berakhirnya." };
    if (tambahHari(dari, HARI_MAKS) < sampai) return { error: `Masa program paling lama ${HARI_MAKS} hari. Buat program baru untuk masa berikutnya.` };
    if (isi.kewajiban.length < 10) return { error: "Tulis apa yang harus dilakukan toko, minimal 10 huruf." };
    if (barang.length > BARANG_MAKS || toko.length > TOKO_MAKS) return { error: `Paling banyak ${BARANG_MAKS} barang dan ${TOKO_MAKS} toko dalam satu program.` };
    if (toko.length === 0) return { error: "Isi sedikitnya satu kode toko." };
    if (jenis === "listing" && barang.length === 0) return { error: "Isi kode barang yang harus masuk ke toko." };
    if (jenis !== "pembelian") return { isi: { ...isi, buktiMinta: teks(x.buktiMinta, 200) || JENIS_PROGRAM[jenis].bukti, tiapBulan: x.tiapBulan === true, target: null, satuan: null } };
    if (!Object.hasOwn(SATUAN, String(x.satuan))) return { error: "Pilih satuan targetnya." };
    if (!Number.isFinite(target) || target <= 0 || target > 1e12) return { error: "Isi target pembelian tiap toko, lebih dari nol." };
    return { isi: { ...isi, buktiMinta: "", tiapBulan: false, target, satuan: x.satuan as Satuan } };
}

export const jumlah = (n: number, s: Satuan) => { const t = (s === "RP" ? Math.round(n) : Math.round(n * 100) / 100).toLocaleString("id-ID"); return s === "RP" ? `Rp\u00a0${t}` : `${t} ${s === "KRT" ? "karton" : "satuan terkecil"}`; };

// ---- promo potongan yang berlaku untuk satu toko
export type AturanPromo = { surat: string; label: string; barang: string; pelanggan: string; dari: string | null; sampai: string | null; batas: number; satuan: string; jenis: string; nilai: string; unitBonus: string; channel: string; outletList: string; outletListMode: string; poPertama: boolean };
export type PromoToko = { surat: string; label: string; sampai: string; barang: number; poPertama: boolean; syarat: string[]; lain: number };
const SYARAT_MAKS = 3;
/** Satu baris per surat. Kelayakannya dinilai mesin yang sama dengan pemeriksaan faktur; potongan tetap milik satu toko (kolom pelanggan) bukan program, jadi tidak ikut. */
export function ringkasPromo(aturan: readonly AturanPromo[], toko: { kode: string; channel: string }, daftar: Map<string, Set<string>>, hariIni: string): PromoToko[] {
    const kena = aturan.filter((r) => !r.pelanggan && aturanBerlaku({ periodStart: r.dari, periodEnd: r.sampai }, hariIni) && channelAllowed(r, toko.channel) && outletAllowed(r, toko.kode, daftar));
    return [...Map.groupBy(kena, (r) => r.surat)].map(([surat, rows]) => {
        const syarat = [...new Set([...rows].sort((a, b) => a.batas - b.batas).map((r) => `${r.batas > 0 && r.satuan !== "SEMUA" ? (r.satuan === "RP" ? `Beli minimal Rp ${r.batas.toLocaleString("id-ID")}` : `Beli minimal ${r.batas.toLocaleString("id-ID")} ${r.satuan}`) : "Setiap pembelian"}: ${r.jenis === "DISC_PCT" ? `diskon ${manfaat(r.jenis, r.nilai)}` : r.jenis === "DISC_RP" ? `potongan ${manfaat(r.jenis, r.nilai)}` : `${manfaat(r.jenis, r.nilai)} ${r.unitBonus}`.trim()}`))];
        return { surat, label: rows.find((r) => r.label)?.label ?? "", sampai: rows.map((r) => r.sampai!).sort().at(-1)!, barang: new Set(rows.map((r) => r.barang).filter(Boolean)).size, poPertama: rows.every((r) => r.poPertama), syarat: syarat.slice(0, SYARAT_MAKS), lain: Math.max(0, syarat.length - SYARAT_MAKS) };
    }).sort((a, b) => a.sampai.localeCompare(b.sampai) || a.surat.localeCompare(b.surat));
}
