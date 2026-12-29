/*
 * Tujuan: Isi Beranda Sales (owner 22 Des 2026; Q1046, Q1109, Q1110): rute hari ini, tagihan, target bulan ini, toko berikutnya, dan persiapan rute hari kerja
 *   berikutnya. Semua dari cache (jks_master, ao_control_daily, sales_invoice, omzet_barang_hari); tidak memanggil Accurate.
 * Caller: app/api/form-kontrol/beranda/route.ts, ./pencapaian (targetBulan). Dependensi: ./db (getTodayRoute), ./nota-db (ringkasNotaRute), ./item-super-db, lib/program-toko/db (perluProgram), lib/kpi-sales-db, lib/kalender-kerja,
 *   noo_toko (kabar toko baru, owner 29 Des 2026).
 * Main Functions: muatBeranda, targetBulan. Side Effects: hanya SELECT (+ History Penjualan untuk satu toko berikutnya).
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { nooToko } from "@/db/schema";
import { db } from "@/lib/db";
import { getJksPrinciples, getTodayRoute } from "./db";
import { ringkasNotaRute } from "./nota-db";
import { muatSaranKunjungan } from "./item-super-db";
import type { Digantikan } from "./pengganti-db";
import { bacaKalender, kinerjaSales, polaToko, type BarisKinerja, type Kinerja } from "@/lib/kpi-sales-db";
import { hariKerjaBerikutnya } from "@/lib/kalender-kerja";
import { tambahHari } from "./saran-stok";
import { perluProgram } from "@/lib/program-toko/db";

export type TokoRute = { salesCode: string; custCode: string; custName: string; principle: string; alamat: string | null; lat: number | null; lng: number | null;
    /** null = nota tidak terbaca / toko tanpa pelanggan cabang. */
    nota: number | null; sisa: number | null; lewatTempo: number | null;
    terakhirBeli: string | null; rataBeli: number | null; repeat: boolean; turun: number | null;
    /** Program yang masih harus dikerjakan di toko ini (Q1110). */
    program: number };
export type TokoHariIni = TokoRute & { selesai: boolean; itemSuper: number | null };
export type BerandaSales = {
    tanggal: string; salesCode: string; salesName: string; menggantikan: { salesName: string; sampai: string }[];
    hariIni: { total: number; dikunjungi: number; order: number; tidakOrder: number; cekOutlet: number; nota: number; sisa: number; lewatTempo: number; notaTerbaca: boolean };
    berikutnya: TokoHariIni[];
    /** Toko baru yang selesai diproses tujuh hari terakhir: sudah bisa order, atau ditolak beserta alasannya. */
    tokoBaru: { id: string; namaToko: string; customerNo: string | null; alasanTolak: string | null }[];
    besok: { tanggal: string; toko: TokoRute[] };
    target: TargetBulan | null;
};
export type TargetBulan = Pick<BarisKinerja, "nyata" | "target" | "targetJks" | "laju" | "status"> & Pick<Kinerja, "sampai" | "jam" | "tuntas" | "hari">;
/** Target satu Sales dari hasil kinerjaSales; dipakai Beranda dan Laporan Kunjungan supaya angkanya sama. */
export function targetBulan(kinerja: Kinerja | null): TargetBulan | null {
    const k = kinerja?.baris[0];
    return k && kinerja ? { nyata: k.nyata, target: k.target, targetJks: k.targetJks, laju: k.laju, status: k.status, sampai: kinerja.sampai, jam: kinerja.jam, tuntas: kinerja.tuntas, hari: kinerja.hari } : null;
}

async function rute(kode: string, principle: string, tanggal: string, hariIni: string) {
    const baris = await getTodayRoute(kode, principle, tanggal);
    if (baris.length === 0) return [];
    const k = baris.map((b) => b.custCode), [nota, pola, program] = await Promise.all([ringkasNotaRute(k, principle, hariIni), polaToko(k, principle, hariIni).catch(() => () => null), perluProgram(k, principle, hariIni).catch(() => () => 0)]);
    return baris.map((b) => {
        const n = nota(b.custCode), p = pola(b.custCode);
        return { b, toko: { salesCode: kode, custCode: b.custCode, custName: b.custName, principle, alamat: b.alamat, lat: b.lat, lng: b.lng, nota: n?.jumlah ?? null, sisa: n?.sisa ?? null, lewatTempo: n?.lewatTempo ?? null,
            terakhirBeli: p?.terakhir ?? null, rataBeli: p?.kali ? p.rata : null, repeat: p?.repeat ?? false, turun: p?.turun ?? null, program: program(b.custCode) } satisfies TokoRute };
    });
}

const SELESAI_PADA = sql<Date>`coalesce(${nooToko.ditautkanPada}, ${nooToko.ditolakPada})`;
const kabarTokoBaru = (salesCode: string) => db.select({ id: nooToko.id, namaToko: nooToko.namaToko, customerNo: nooToko.customerNo, alasanTolak: nooToko.alasanTolak }).from(nooToko)
    .where(and(eq(nooToko.salesCode, salesCode), inArray(nooToko.status, ["terdaftar", "ditolak"]), gte(SELESAI_PADA, sql`now() - interval '7 days'`))).orderBy(desc(SELESAI_PADA)).limit(5);

export async function muatBeranda(sales: { salesCode: string; salesName: string; menggantikan: Digantikan[] }, hariIni: string): Promise<BerandaSales> {
    const [sendiri, ubahan, kinerja, tokoBaru] = await Promise.all([getJksPrinciples([sales.salesCode]), bacaKalender(hariIni, tambahHari(hariIni, 31)), kinerjaSales([sales.salesCode], hariIni, true).catch(() => null), kabarTokoBaru(sales.salesCode)]);
    const sumber = [...sendiri.map((p) => [sales.salesCode, p] as const), ...sales.menggantikan.flatMap((g) => g.principles.map((p) => [g.salesCode, p] as const))];
    const besok = hariKerjaBerikutnya(hariIni, ubahan, sendiri.length === 1 ? sendiri[0] : "");
    // Pengganti yang masanya habis sebelum hari kerja berikutnya tidak menyiapkan rute itu.
    const masihBesok = (kode: string) => kode === sales.salesCode || sales.menggantikan.some((g) => g.salesCode === kode && g.sampai >= besok);
    const [kini, nanti] = await Promise.all([
        Promise.all(sumber.map(([k, p]) => rute(k, p, hariIni, hariIni))).then((x) => x.flat()),
        Promise.all(sumber.filter(([k]) => masihBesok(k)).map(([k, p]) => rute(k, p, besok, hariIni))).then((x) => x.flat()),
    ]);
    const dikunjungi = kini.filter((x) => x.b.checkinAt), sisa = kini.filter((x) => !x.b.checkoutAt && !["ordered", "active", "not_order"].includes(x.b.aoStatus ?? ""));
    // Toko yang sudah check-in tetapi belum selesai didahulukan; urutan JKS dipakai bila ada. Jarak dihitung di ponsel.
    const urut = sisa.sort((a, z) => Number(Boolean(z.b.checkinAt)) - Number(Boolean(a.b.checkinAt)) || (a.b.urutan ?? 9999) - (z.b.urutan ?? 9999));
    const itemSuper = urut[0] ? await muatSaranKunjungan({ salesCode: urut[0].toko.salesCode, custCode: urut[0].toko.custCode, principle: urut[0].toko.principle, tanggal: hariIni }).then((s) => s.wajib.length).catch(() => null) : null;
    const jumlah = (f: (t: TokoRute) => number | null) => kini.reduce((n, x) => n + (f(x.toko) ?? 0), 0);
    return {
        tanggal: hariIni, salesCode: sales.salesCode, salesName: sales.salesName, menggantikan: sales.menggantikan.map((g) => ({ salesName: g.salesName, sampai: g.sampai })),
        hariIni: { total: kini.length, dikunjungi: dikunjungi.length, order: kini.filter((x) => ["ordered", "active"].includes(x.b.aoStatus ?? "")).length,
            tidakOrder: kini.filter((x) => x.b.aoStatus === "not_order" && !x.b.tujuan).length, cekOutlet: kini.filter((x) => x.b.tujuan === "cek_outlet").length,
            nota: jumlah((t) => t.nota), sisa: jumlah((t) => t.sisa), lewatTempo: jumlah((t) => t.lewatTempo), notaTerbaca: kini.length === 0 || kini.some((x) => x.toko.nota !== null) },
        berikutnya: urut.map((x, i) => ({ ...x.toko, selesai: false, itemSuper: i === 0 ? itemSuper : null })),
        tokoBaru, besok: { tanggal: besok, toko: nanti.map((x) => x.toko) },
        target: targetBulan(kinerja),
    };
}
