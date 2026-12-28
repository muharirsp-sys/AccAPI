/*
 * Tujuan: Angka penjualan sudah siap SEBELUM layar dibuka (owner 24 Des 2026): sepanjang hari, faktur yang rinciannya kosong atau tertinggal diambil dari Accurate,
 *   begitu juga barang retur toko peserta target pembelian, retur 112 hari terakhir (angka principal), dan toko rute (sisa yang boleh diretur), lalu tanggal yang isinya berubah (termasuk hari ini) dihitung ulang. Hitungan malam (item-super-db) tetap ada untuk 6 bulan dan daftar Item Super.
 *   Sesudah itu faktur sejak tiap principal pindah ke Accurate dan retur yang belum berketerangan dibaca bertahap (owner 28 Des 2026) sampai semuanya terisi: dasar retur tanpa pemeriksaan Admin.
 * Caller: instrumentation.ts (mulaiJadwalOmzet).
 * Dependensi: lib/sync (upsertSalesInvoiceById, upsertSalesReturnById), lib/program-toko/db (returBelumTerbaca), lib/retur/sisa-db (returBaruBelumTerbaca, returRuteBelumTerbaca, fakturLamaBelumTerbaca, returTanpaKeterangan), lib/accurate-session, ./omzet-barang, lib/tgl-faktur.
 * Main Functions: isiRincianKosong, isiReturToko, isiFakturLama, isiReturLama, segarkanOmzet, mulaiJadwalOmzet.
 * Side Effects: GET Accurate detail.do (tidak menulis ke Accurate); UPSERT sales_invoice, sales_return, retur_barang; menulis ulang omzet_barang_hari dan omzet_hari_status.
 */
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import { salesInvoiceCache } from "@/db/schema";
import { db } from "@/lib/db";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { todayWita } from "@/lib/insentif-payment-date";
import { sebabGalat } from "@/lib/sebab-galat";
import { rangkai, terjadwal } from "@/lib/otomatis/catat";
import { returBelumTerbaca } from "@/lib/program-toko/db";
import { fakturLamaBelumTerbaca, returBaruBelumTerbaca, returRuteBelumTerbaca, returTanpaKeterangan } from "@/lib/retur/sisa-db";
import { AccurateInvoiceGoneError, upsertSalesInvoiceById, upsertSalesReturnById } from "@/lib/sync";
import { fakturDalamRentang } from "@/lib/tgl-faktur";
import { hitungHari, tanggalBasi } from "./omzet-barang";

const MENIT = 5;
/** detail.do per putaran (±20 detik): batas permintaan Accurate dipakai bersama sinkron dan webhook. */
const MAKS_TARIK = 40;
/** Faktur lama per putaran, sesudah angka hari ini selesai dihitung: ±28 ribu sehari. */
const MAKS_LAMA = 100;
/** Accurate sedang tidak menjawab: berhenti, bukan mencoba sisanya satu per satu. */
const GAGAL_BERUNTUN = 3;

/** Bulan lalu + bulan berjalan: yang dibaca Kinerja Sales, pembanding bulan lalunya, dan faktur akhir bulan yang masuk terlambat. */
const awalBulanLalu = (hariIni: string) => { const [y, m] = hariIni.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); };

// ponytail: jeda per dokumen di memori proses; proses baru mencoba semuanya lagi, paling banyak MAKS_TARIK per putaran.
const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Tunda = Map<number, { gagal: number; lagi: number }>;
const tunda: Tunda = new Map(), tundaRetur: Tunda = new Map();
type Kredensial = NonNullable<Awaited<ReturnType<typeof resolveSyncCredentials>>["creds"]>;
type Hasil = { kosong: number; terisi: number; dihapus: number; gagal: number };

/** Baca detail.do untuk `semua`, paling banyak `maks`. Yang gagal ditunda; `ambil` kosong = sesi sinkron Accurate. */
async function tarik(jenis: string, semua: number[], tunda: Tunda, baca: (id: number, creds: Kredensial) => Promise<unknown>, ambil: ((id: number) => Promise<unknown>) | undefined, kini: number, jedaMs: number, maks = MAKS_TARIK): Promise<Hasil> {
    const hasil = { kosong: semua.length, terisi: 0, dihapus: 0, gagal: 0 }, ids = semua.filter((id) => (tunda.get(id)?.lagi ?? 0) <= kini).slice(0, maks);
    if (ids.length === 0) return hasil;
    if (!ambil) {
        const sesi = await resolveSyncCredentials(), creds = sesi.creds;
        if (!creds) throw new Error(sesi.error ?? "Sesi Accurate tidak tersedia");
        ambil = (id) => baca(id, creds);
    }
    let beruntun = 0;
    for (const id of ids) {
        try {
            await ambil(id);
            tunda.delete(id); hasil.terisi++; beruntun = 0;
        } catch (e) {
            if (e instanceof AccurateInvoiceGoneError) { tunda.delete(id); hasil.dihapus++; beruntun = 0; if (jedaMs) await tidur(jedaMs); continue; }
            const gagal = (tunda.get(id)?.gagal ?? 0) + 1;
            tunda.set(id, { gagal, lagi: kini + Math.min(MENIT * 2 ** gagal, 60) * 60_000 });
            console.warn(`[omzet] rincian ${jenis} ${id} belum terbaca (percobaan ${gagal}): ${sebabGalat(e)}`);
            hasil.gagal++;
            if (++beruntun >= GAGAL_BERUNTUN) break;
        }
        if (jedaMs) await tidur(jedaMs);
    }
    return hasil;
}

/** Total di daftar berbeda dari total di rincian yang tersimpan. Rinciannya baru dibuka (mahal) bila totalnya memang tidak sama dengan DPP, dengan atau tanpa PPN 11%. */
// ponytail: bila tarif PPN berubah, ubah 1.11 di sini; kalau tidak, semua faktur dibuka tiap putaran (tetap benar, tapi lambat).
const rincianTertinggal = sql`(${salesInvoiceCache.jumlahItem} is not null and case when abs(${salesInvoiceCache.totalAmount} - ${salesInvoiceCache.dpp} * 1.11) > 5 and abs(${salesInvoiceCache.totalAmount} - ${salesInvoiceCache.dpp}) > 5
    then abs(${salesInvoiceCache.totalAmount} - ((${salesInvoiceCache.rawData} #>> '{}')::jsonb ->> 'totalAmount')::numeric) > 1 else false end)`;

/**
 * Ambil ulang rincian faktur tersimpan yang barangnya kosong (sinkron daftar Accurate tidak membawa rincian), dan yang rinciannya tertinggal: faktur diubah selagi
 * kiriman Accurate mati, jadi totalnya sudah baru (dari daftar) tetapi barangnya masih yang lama. Tidak bergantung pada kiriman webhook. Yang gagal dicoba lagi 10 menit kemudian, lalu 20, 40, sampai paling jarang sejam sekali: sesudah Accurate pulih, angkanya lengkap dalam sejam.
 * Faktur yang sudah dihapus di Accurate dibuang salinannya oleh lib/sync dan bukan kegagalan.
 */
export async function isiRincianKosong(hariIni: string, ambil?: (id: number) => Promise<unknown>, kini = Date.now(), jedaMs = 300): Promise<Hasil> {
    const rows = await db.select({ id: salesInvoiceCache.id }).from(salesInvoiceCache).where(and(fakturDalamRentang(awalBulanLalu(hariIni), hariIni), like(salesInvoiceCache.number, "INV%"),
        or(sql`${salesInvoiceCache.jumlahItem} is null and ${salesInvoiceCache.rawData}::text not like '%detailItem%'`, rincianTertinggal))).orderBy(desc(salesInvoiceCache.id));
    return tarik("faktur", rows.map((r) => r.id), tunda, upsertSalesInvoiceById, ambil, kini, jedaMs);
}
/** Barang retur yang dibutuhkan target program toko, lalu angka principal, lalu toko rute, dan belum tersimpan (retur sebelum kabar Accurate dipakai, atau kabarnya terlewat). */
export const isiReturToko = async (hariIni: string, ambil?: (id: number) => Promise<unknown>, kini = Date.now(), jedaMs = 300): Promise<Hasil> =>
    tarik("retur", [...new Set([...await returBelumTerbaca(hariIni), ...await returBaruBelumTerbaca(hariIni), ...await returRuteBelumTerbaca()])], tundaRetur, (id, creds) => upsertSalesReturnById(id, false, creds), ambil, kini, jedaMs);

/** Faktur tanpa satu pun rincian di Accurate dicoba lagi paling cepat sejam kemudian, supaya tidak menahan antrean. */
async function bacaFakturLama(id: number, creds: Kredensial) {
    await upsertSalesInvoiceById(id, creds);
    const [x] = await db.select({ n: salesInvoiceCache.jumlahItem }).from(salesInvoiceCache).where(eq(salesInvoiceCache.id, id));
    if (x?.n == null) throw new Error("jawaban Accurate tanpa rincian barang");
}
export const isiFakturLama = async (ambil?: (id: number) => Promise<unknown>, kini = Date.now(), jedaMs = 300): Promise<Hasil> => tarik("faktur", await fakturLamaBelumTerbaca(), tunda, bacaFakturLama, ambil, kini, jedaMs, MAKS_LAMA);
export const isiReturLama = async (ambil?: (id: number) => Promise<unknown>, kini = Date.now(), jedaMs = 300): Promise<Hasil> => tarik("retur", await returTanpaKeterangan(), tundaRetur, (id, creds) => upsertSalesReturnById(id, false, creds), ambil, kini, jedaMs);

/** Hitung ulang tanggal yang isinya berubah sejak bulan lalu sampai HARI INI, terbaru dulu. Tanpa perubahan = satu bacaan ringan. */
export async function segarkanOmzet(hariIni: string): Promise<number> {
    const basi = await tanggalBasi(awalBulanLalu(hariIni), hariIni);
    for (const t of basi) await hitungHari(t);
    return basi.length;
}

const g = globalThis as { __jadwalOmzet?: NodeJS.Timeout };
/** Tiap 5 menit, siang dan malam. Rincian yang gagal diambil tidak menahan hitungan. */
export function mulaiJadwalOmzet() {
    if (g.__jadwalOmzet) return;
    let sibuk = false;
    g.__jadwalOmzet = setInterval(() => {
        if (sibuk) return;
        sibuk = true;
        const hari = todayWita(new Date());
        void terjadwal("omzet", () => rangkai("omzet", [
            ["rincian faktur", () => isiRincianKosong(hari).then((h) => { if (h.terisi) console.log(`[omzet] ${h.terisi} dari ${h.kosong} faktur dengan rincian kosong atau tertinggal terisi`); })],
            ["barang retur", () => isiReturToko(hari).then((h) => { if (h?.terisi) console.log(`[omzet] barang ${h.terisi} dari ${h.kosong} retur terisi`); })],
            ["hitungan penjualan", () => segarkanOmzet(hari)], // gagal = angka sebelumnya tetap dipakai
            ["faktur lama", () => isiFakturLama().then((h) => { if (h.terisi) console.log(`[omzet] barang ${h.terisi} faktur lama terisi`); })],
            ["retur lama", () => isiReturLama().then((h) => { if (h.terisi) console.log(`[omzet] diskon dan keterangan ${h.terisi} retur terisi`); })],
        ])).catch((e) => console.error("[omzet] jadwal gagal", sebabGalat(e)))
            .finally(() => { sibuk = false; });
    }, MENIT * 60_000);
    g.__jadwalOmzet.unref?.();
}
