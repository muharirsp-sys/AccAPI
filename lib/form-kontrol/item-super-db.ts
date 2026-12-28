/*
 * Tujuan: Item Super di Postgres (owner 13 Nov 2026; 22 Des 2026 dihitung dari faktur Accurate): hitung ulang bulanan, ringkasan untuk Admin, saran
 *   per kunjungan (riwayat beli toko dari History Penjualan SQLite), dan baca penawaran.
 * Caller: app/api/form-kontrol/item-super/** , app/api/form-kontrol/{merchandising,order-kunjungan}/route.ts, lib/supervisor-review/kontrol-db.ts,
 *   instrumentation.ts (mulaiJadwalItemSuper).
 * Dependensi: lib/db, db/schema (itemSuper, tawaranItemSuper, jksMaster, kunjunganLuarRute, salesProfile), ./omzet-barang, ./item-super (murni),
 *   ./constants (kodeJksUntuk), lib/sales-history/db (dimuat saat dipakai).
 * Main Functions: hitungUlangItemSuper, statusHitung, mulaiJadwalItemSuper, ringkasanItemSuper, daftarItemSuper, riwayatBeliToko, muatSaranKunjungan.
 * Side Effects: hitungUlangItemSuper menulis omzet_barang_hari, omzet_hari_status, item_super (DELETE + INSERT satu transaksi); riwayatBeliToko
 *   membaca SQLite History Penjualan. Tidak memanggil Accurate.
 */
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { itemSuper, jksMaster, kunjunganLuarRute, salesProfile, tawaranItemSuper } from "@/db/schema";
import { kodeJksUntuk } from "./constants";
import { RIWAYAT_HARI, channelToko, hitungItemSuper, kunciDaftar, pilihSaran, type Channel, type OmzetKelompok, type SaranItemSuper } from "./item-super";
import { segarkanPeluang } from "./peluang-db";
import { BULAN_ITEM_SUPER, awalSimpan, buangLama, hitungHari, jendelaBulan, kelengkapan, tanggalBasi } from "./omzet-barang";
import { todayWita } from "@/lib/insentif-payment-date";
import { catatRencana } from "@/lib/kpi/rencana-db";
import { rangkai, terjadwal } from "@/lib/otomatis/catat";
import { catatFrekuensiDiterapkan } from "@/lib/analisis-sales-db";
import { sebabGalat } from "@/lib/sebab-galat";

/** Hasil hitung menggantikan SELURUH daftar. Hasil kosong ditolak: sumber yang gagal dibaca tidak boleh menghapus daftar yang dipakai Sales. */
async function gantiItemSuper(saran: readonly SaranItemSuper[], periode: string, oleh: string) {
    if (saran.length === 0) throw new Error("Hitungan item super kosong; daftar lama tidak diganti.");
    await db.transaction(async (tx) => {
        await tx.delete(itemSuper);
        for (let i = 0; i < saran.length; i += 500) {
            await tx.insert(itemSuper).values(saran.slice(i, i + 500).map((s) => ({ id: randomUUID(), ...s, periode, diunggahOleh: oleh })));
        }
    });
}

/** Omzet per principal × channel × (semua | salesman) × kelompok varian, dan jumlah transaksi (toko × tanggal) per daftar salesman. */
async function bacaOmzet(dari: string, sampai: string): Promise<{ baris: OmzetKelompok[]; transaksi: Map<string, number> }> {
    // Aturan channel = channelToko (item-super.ts): akun kantor dulu, lalu kategori pelanggan.
    const dasar = sql`SELECT o.cabang AS principle, o.tanggal, o.customer_no, o.item_no, o.dpp, coalesce(e.number, '') AS sales,
            CASE WHEN e.name ~* '(^|[^a-z0-9])office([^a-z0-9]|$)' OR upper(btrim(c.category_name)) = 'NKA' THEN 'OFFICE'
                WHEN upper(btrim(c.category_name)) = 'MT' THEN 'MT' ELSE 'GT' END AS channel
        FROM omzet_barang_hari o LEFT JOIN accurate_employee e ON e.id = o.salesman_id LEFT JOIN customer c ON c."customerNo" = o.customer_no
        WHERE o.tanggal BETWEEN ${dari}::date AND ${sampai}::date`;
    const [k, t] = await Promise.all([
        db.execute(sql`WITH b AS MATERIALIZED (
                SELECT principle, channel, sales, customer_no, item_no, CASE WHEN length(item_no) >= 14 THEN left(item_no, 13) || '*' ELSE item_no END AS kelompok,
                    sum(dpp) AS dpp FROM (${dasar}) d GROUP BY 1, 2, 3, 4, 5
            ), l AS (SELECT principle, channel, '' AS sales, customer_no, item_no, kelompok, dpp FROM b
                UNION ALL SELECT principle, channel, sales, customer_no, item_no, kelompok, dpp FROM b WHERE sales <> ''
            ), i AS (SELECT principle, channel, sales, kelompok, item_no, sum(dpp) AS dpp FROM l GROUP BY 1, 2, 3, 4, 5
            ), tk AS (SELECT principle, channel, sales, kelompok, count(DISTINCT customer_no) FILTER (WHERE dpp > 0) AS toko FROM l GROUP BY 1, 2, 3, 4
            ), m AS (SELECT no, max(name) AS nama, bool_or(NOT suspended) AS aktif FROM item GROUP BY no)
            SELECT i.principle, i.channel, i.sales, sum(i.dpp)::float8 AS omzet, max(tk.toko)::int AS toko,
                jsonb_agg(jsonb_build_object('kode', i.item_no, 'nama', coalesce(m.nama, i.item_no), 'aktif', coalesce(m.aktif, false)) ORDER BY i.dpp DESC, i.item_no) AS kode
            FROM i JOIN tk USING (principle, channel, sales, kelompok) LEFT JOIN m ON m.no = i.item_no
            GROUP BY i.principle, i.channel, i.sales, i.kelompok`),
        db.execute(sql`SELECT principle, channel, sales, count(DISTINCT (customer_no, tanggal))::int AS n FROM (${dasar}) d WHERE sales <> '' GROUP BY 1, 2, 3`),
    ]);
    return {
        baris: (k.rows as { principle: string; channel: Channel; sales: string; omzet: number; toko: number; kode: OmzetKelompok["kode"] }[])
            .map(({ sales, ...r }) => ({ ...r, salesCode: sales })),
        transaksi: new Map((t.rows as { principle: string; channel: string; sales: string; n: number }[])
            .map((r) => [kunciDaftar({ ...r, salesCode: r.sales }), r.n])),
    };
}

type Kerja = { mulai: string; total: number; selesai: number; galat: string | null; berjalan: boolean };
// ponytail: keadaan pekerjaan di memori proses (satu kontainer web). Dua proses paling buruk menghitung dua kali: tiap tanggal dan penggantian
// daftar masing-masing satu transaksi, jadi hasilnya tetap sama.
const g = globalThis as { __kerjaItemSuper?: Kerja; __jadwalItemSuper?: NodeJS.Timeout };

/**
 * Lengkapi ringkasan omzet 6 bulan (lebih panjang bila dipakai program toko) + bulan berjalan sampai kemarin, lalu ganti daftar item super. false = sudah ada yang berjalan.
 * `gantiDaftar` false = hanya ringkasan omzet yang dilengkapi (daftar bulan ini sudah dihitung).
 */
export async function hitungUlangItemSuper(oleh: string, hariIni = todayWita(new Date()), gantiDaftar = true, jedaMs = 200): Promise<boolean> {
    if (g.__kerjaItemSuper?.berjalan) return false;
    const kerja: Kerja = g.__kerjaItemSuper = { mulai: new Date().toISOString(), total: 0, selesai: 0, galat: null, berjalan: true };
    try {
        const j = jendelaBulan(hariIni), awal = await awalSimpan(j.dari, hariIni);
        const kemarin = new Date(Date.parse(`${hariIni}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
        const basi = await tanggalBasi(awal, kemarin);
        kerja.total = basi.length;
        for (const t of basi) {
            await hitungHari(t);
            kerja.selesai++;
            if (jedaMs) await new Promise((r) => setTimeout(r, jedaMs));
        }
        if (gantiDaftar) {
            const o = await bacaOmzet(j.dari, j.sampai);
            await gantiItemSuper(hitungItemSuper(o.baris, o.transaksi, BULAN_ITEM_SUPER), j.periode, oleh);
            await buangLama(awal);
        }
        return true;
    } catch (e) {
        kerja.galat = "Hitungan terhenti; daftar lama tetap dipakai.";
        console.error("[item-super] gagal", e);
        return true;
    } finally { kerja.berjalan = false; }
}

/** Keadaan hitungan untuk tab Item Super: periode seharusnya, kelengkapan omzet 6 bulan, dan pekerjaan yang berjalan / terakhir gagal. */
export async function statusHitung(hariIni = todayWita(new Date())) {
    const j = jendelaBulan(hariIni);
    const [k, [ada]] = await Promise.all([kelengkapan(j.dari, j.sampai), db.select({ periode: itemSuper.periode }).from(itemSuper).limit(1)]);
    return { periode: j.periode, periodeDaftar: ada?.periode ?? null, ...k, kerja: g.__kerjaItemSuper ?? null };
}

/**
 * Jadwal malam 01.00–04.59 WITA (instrumentation.ts), sekali per tanggal: ringkasan omzet dilengkapi tiap malam; daftar item super diganti bila
 * bulannya berganti dan selama tanggal 1–5 (faktur akhir bulan yang masuk terlambat). Lewat tanggal 5 daftar tetap sampai bulan berikutnya.
 */
export function mulaiJadwalItemSuper() {
    if (g.__jadwalItemSuper) return;
    let sudah = "";
    g.__jadwalItemSuper = setInterval(() => {
        const kini = new Date();
        const jam = (kini.getUTCHours() + 8) % 24, hari = todayWita(kini);
        if (jam < 1 || jam > 4 || hari === sudah) return;
        sudah = hari;
        void terjadwal("super", () => rangkai("item-super", [
            // hitungUlangItemSuper menyimpan sebab gagalnya sendiri, tidak melemparnya.
            ["Item Super", async () => { const s = await statusHitung(hari); await hitungUlangItemSuper("jadwal", hari, s.periodeDaftar !== s.periode || Number(hari.slice(8)) <= 5); if (g.__kerjaItemSuper?.galat) throw new Error(g.__kerjaItemSuper.galat); }],
            // Peluang memakai omzet dan daftar item super yang baru saja dihitung; bila gagal, yang lama tetap dipakai.
            ["peluang penjualan", () => segarkanPeluang(hari)],
            // Rute dan target kemarin dicatat walau hitungan omzet gagal (P0.6): tanpa catatan ini mutasi JKS mengubah rencana tanggal yang lewat.
            ["rencana kunjungan", () => catatRencana(hari)],
            // Hari JKS mulai memakai frekuensi yang disetujui = awal putaran yang ditinjau (P1.4).
            ["frekuensi kunjungan", () => catatFrekuensiDiterapkan(hari)],
        ])).catch((e) => console.error("[item-super] jadwal gagal", sebabGalat(e)));
    }, 10 * 60_000);
    g.__jadwalItemSuper.unref?.();
}

/** Ringkasan per principal × channel (+ jumlah daftar per salesman) untuk tab Item Super. */
export async function ringkasanItemSuper() {
    return (await db.execute(sql`SELECT principle, channel, count(*) FILTER (WHERE sales_code = '')::int AS "jumlahChannel",
            count(DISTINCT sales_code) FILTER (WHERE sales_code <> '')::int AS "jumlahSales", min(periode) AS periode, max(diunggah_pada) AS "diunggahPada"
        FROM ${itemSuper} GROUP BY principle, channel ORDER BY principle, channel`)).rows as {
            principle: string; channel: string; jumlahChannel: number; jumlahSales: number; periode: string; diunggahPada: string }[];
}

export async function daftarItemSuper(principle: string) {
    return db.select({ channel: itemSuper.channel, salesCode: itemSuper.salesCode, peringkat: itemSuper.peringkat, kodeBarang: itemSuper.kodeBarang,
        kodeLain: itemSuper.kodeLain, namaBarang: itemSuper.namaBarang, kontribusi: itemSuper.kontribusi, omzetRata: itemSuper.omzetRata,
        jumlahToko: itemSuper.jumlahToko }).from(itemSuper).where(eq(itemSuper.principle, principle))
        .orderBy(asc(itemSuper.channel), asc(itemSuper.salesCode), asc(itemSuper.peringkat));
}

/**
 * Kode barang -> tanggal beli terakhir toko (semua principal) dalam RIWAYAT_HARI SEBELUM `tanggal` (hari kunjungan tidak ikut: faktur hari itu
 * masuk History di tengah hari dan akan menggeser daftar saran wajib antara layar dibuka dan Simpan), dari History Penjualan
 * (invoice_map.kode_cust = kode toko tanpa akhiran divisi; indeks idx_im_kode_cust_tanggal). null = History tidak bisa dibaca (layar menyebutnya,
 * saran tetap tampil). Tanpa ensureSalesHistorySchema: janji yang gagal sekali tersimpan seumur proses, sedangkan kueri ini hanya membaca.
 */
export async function riwayatBeliToko(custCode: string, tanggal: string): Promise<Map<string, string> | null> {
    try {
        const { salesClient } = await import("@/lib/sales-history/db");
        const [y, m, d] = tanggal.split("-").map(Number);
        const dari = new Date(Date.UTC(y, m - 1, d) - RIWAYAT_HARI * 86_400_000).toISOString().slice(0, 10);
        const kode = [...new Set(kodeJksUntuk(custCode))];
        const r = await salesClient.execute({
            sql: `SELECT shi.kode_objek AS kode, MAX(shi.tanggal) AS terakhir FROM invoice_map im JOIN sales_history_item shi ON shi.referensi = im.referensi
                  WHERE im.kode_cust IN (${kode.map(() => "?").join(", ")}) AND im.tanggal >= ? AND im.tanggal < ? AND im.referensi LIKE 'INV/%'
                  GROUP BY shi.kode_objek`,
            args: [...kode, dari, tanggal],
        });
        return new Map(r.rows.map((x) => [String(x.kode), String(x.terakhir).slice(0, 10)]));
    } catch {
        return null;
    }
}

/**
 * Saran item super satu kunjungan + jawaban yang sudah tersimpan. Channel toko = jks_master (luar rute: channel profil sales). Dipakai GET saran
 * (layar) DAN POST merchandising (validasi server: daftar wajib dihitung ulang, bukan dipercaya dari layar).
 */
export async function muatSaranKunjungan(k: { salesCode: string; custCode: string; principle: string; tanggal: string }) {
    const [[jks], [luar], [profil]] = await Promise.all([
        db.select({ channel: jksMaster.channel }).from(jksMaster).where(and(eq(jksMaster.salesCode, k.salesCode), eq(jksMaster.custCode, k.custCode),
            eq(jksMaster.principle, k.principle))).limit(1),
        db.select({ id: kunjunganLuarRute.id }).from(kunjunganLuarRute).where(and(eq(kunjunganLuarRute.salesCode, k.salesCode),
            eq(kunjunganLuarRute.custCode, k.custCode), eq(kunjunganLuarRute.principle, k.principle), eq(kunjunganLuarRute.tanggal, k.tanggal),
            isNull(kunjunganLuarRute.dibatalkanPada))).limit(1),
        db.select({ channel: salesProfile.channel, nama: salesProfile.salesName }).from(salesProfile).where(eq(salesProfile.salesCode, k.salesCode)).limit(1),
    ]);
    const channel = channelToko(jks?.channel ?? (luar ? profil?.channel : null), profil?.nama);
    const [daftar, tersimpan, riwayat] = await Promise.all([
        db.select().from(itemSuper).where(and(eq(itemSuper.principle, k.principle), inArray(itemSuper.channel, channel === "OFFICE" ? ["OFFICE", "NKA"] : [channel]), // NKA = daftar lama sebelum hitungan pertama
            inArray(itemSuper.salesCode, ["", k.salesCode]))),
        db.select({ kodeBarang: tawaranItemSuper.kodeBarang, ditawarkan: tawaranItemSuper.ditawarkan, dipesan: tawaranItemSuper.dipesan,
            alasan: tawaranItemSuper.alasan, catatan: tawaranItemSuper.catatan }).from(tawaranItemSuper)
            .where(and(eq(tawaranItemSuper.salesCode, k.salesCode), eq(tawaranItemSuper.custCode, k.custCode), eq(tawaranItemSuper.principle, k.principle),
                eq(tawaranItemSuper.tanggal, k.tanggal))),
        riwayatBeliToko(k.custCode, k.tanggal),
    ]);
    const saran = pilihSaran(daftar.map((d) => ({ ...d, channel: channelToko(d.channel) })), { principle: k.principle, channel, salesCode: k.salesCode },
        riwayat ?? new Map());
    return { channel, ...saran, tersimpan, riwayatTerbaca: riwayat !== null, adaDaftar: daftar.length > 0 };
}

/** Saran per kunjungan bulan itu milik salesman (Supervisor Review kontrol): jumlah tawaran per status. */
export async function tawaranBulan(salesCodes: string[], dari: string, sampai: string) {
    if (salesCodes.length === 0) return [];
    return db.select({ salesCode: tawaranItemSuper.salesCode, custCode: tawaranItemSuper.custCode, tanggal: tawaranItemSuper.tanggal,
        kodeBarang: tawaranItemSuper.kodeBarang, ditawarkan: tawaranItemSuper.ditawarkan, dipesan: tawaranItemSuper.dipesan, alasan: tawaranItemSuper.alasan })
        .from(tawaranItemSuper).where(and(inArray(tawaranItemSuper.salesCode, salesCodes), gte(tawaranItemSuper.tanggal, dari),
            sql`${tawaranItemSuper.tanggal} <= ${sampai}`));
}
