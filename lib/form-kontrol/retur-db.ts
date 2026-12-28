/*
 * Tujuan: Permintaan retur dari kunjungan (Q1076; owner 28 Des 2026: langsung diputuskan dari riwayat faktur dan retur, tanpa pemeriksaan Admin) dan daftar tindak lanjut toko (kondisi toko Q1048, cek outlet NKA Q1154) untuk SPV/Admin.
 * Caller: app/api/form-kontrol/retur/route.ts, app/api/form-kontrol/tindak-lanjut/route.ts.
 * Dependensi: ./db (galatBukanRute, pelangganCabang), ./stok-db (satuanBarang), lib/retur/{sisa,sisa-db}, ./saran-stok, ./uploads; tabel retur_kunjungan, ao_control_daily, cek_outlet_kunjungan.
 * Main Functions: ajukanRetur, putuskanRetur, daftarRetur, tindakLanjutToko.
 * Side Effects: INSERT/UPDATE retur_kunjungan; riwayat toko yang belum terbaca dilengkapi dari Accurate (baca). Tidak menulis Accurate, tidak membuat SRB, tidak mengubah status pelanggan.
 */
import { access } from "node:fs/promises";
import path from "node:path";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { aoControlDaily, cekOutletKunjungan, item, jksMaster, returKunjungan, salesProfile } from "@/db/schema";
import type { GalatOrder } from "@/lib/order-cabang";
import { galatBukanRute, pelangganCabang, type HasilTulisKunjungan, type KunciKunjungan } from "./db";
import { kodeDasar } from "./peluang-db";
import { satuanBarang } from "./stok-db";
import { namaSaja } from "@/lib/nama";
import { PEMUTUS_SISTEM, bagiPermintaan, kalimatSisa, riwayatBelum, untukDisimpan } from "@/lib/retur/sisa";
import { DASAR, bacaSisa, lengkapiRiwayat, type Pengambil } from "@/lib/retur/sisa-db";
import { KONDISI_TOKO, susunAlasan, tambahHari, type AlasanDicek, type BarisAlasan, type BarisTawaran, type CekOutlet, type IsianRetur } from "./saran-stok";
import { UPLOAD_DIR } from "./uploads";

const tolak = (status: number, kode: string, error: string): { galat: GalatOrder } => ({ galat: { status, kode, error } });

/**
 * Kirim ulang `id` yang sama tidak membuat baris kedua. Toko harus ada di rute. Disetujui sebanyak yang didukung faktur: semuanya, sebagian, atau ditolak dengan kalimat yang
 * dibaca Sales. Riwayat yang belum selesai dibaca = 409 RIWAYAT_BELUM_LENGKAP tanpa baris, supaya toko tidak ditolak karena data kita.
 */
export async function ajukanRetur(k: KunciKunjungan & { isi: IsianRetur; oleh: string; ambil?: Pengambil }): Promise<HasilTulisKunjungan> {
    const pel = (await pelangganCabang([k.custCode], k.principle))(k.custCode);
    if (!pel) return tolak(409, "PELANGGAN_TIDAK_ADA", "Toko ini belum terbaca sebagai pelanggan principal ini, jadi retur belum bisa diajukan dari sini.");
    const { isi } = k;
    const [[m], foto] = await Promise.all([
        db.select({ nama: item.name, u1: item.unit1Name, u2: item.unit2Name, u3: item.unit3Name, u4: item.unit4Name, u5: item.unit5Name, r2: item.ratio2, r3: item.ratio3, r4: item.ratio4, r5: item.ratio5 })
            .from(item).where(eq(item.no, isi.kodeBarang)).limit(1),
        access(path.join(UPLOAD_DIR, path.basename(isi.fotoUrl))).then(() => true, () => false),
    ]);
    if (!m) return tolak(400, "BARANG_TIDAK_ADA", "Barang ini tidak ada di master barang. Muat ulang layar.");
    const satuan = satuanBarang({ u1: m.u1, u: [m.u2, m.u3, m.u4, m.u5], r: [m.r2, m.r3, m.r4, m.r5] }), pilih = satuan.find((s) => s.nama === isi.satuan);
    if (!pilih) return tolak(400, "SATUAN_TIDAK_ADA", `Satuan ${isi.satuan} tidak ada untuk barang ini.`);
    if (!foto) return tolak(400, "FOTO_TIDAK_ADA", "Foto barang tidak ditemukan di server. Ambil ulang foto.");
    const bahan = { customerNo: pel.customerNo, custCode: k.custCode, principle: k.principle, kodeBarang: isi.kodeBarang, satuan, minta: isi.jumlah * pilih.isi, kondisi: isi.kondisi };
    await lengkapiRiwayat(bahan, k.ambil);
    return db.transaction(async (tx) => {
        const galat = await galatBukanRute(tx, k);
        if (galat) return { galat };
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('retur_kunjungan'), hashtext(${DASAR(sql`${k.custCode}::text`)} || ${`|${isi.kodeBarang}`}))`);
        const [sama] = await tx.select({ id: returKunjungan.id, salesCode: returKunjungan.salesCode, custCode: returKunjungan.custCode, kode: returKunjungan.kodeBarang }).from(returKunjungan).where(eq(returKunjungan.id, isi.id));
        if (sama) return sama.salesCode === k.salesCode && sama.custCode === k.custCode && sama.kode === isi.kodeBarang ? { id: sama.id } : tolak(409, "ID_DIPAKAI", "Permintaan retur tidak terbaca. Muat ulang layar.");
        const { hitung } = await bacaSisa(bahan, tx), bagi = bagiPermintaan(hitung, pilih);
        const [toko] = await tx.select({ nama: jksMaster.custName }).from(jksMaster).where(eq(jksMaster.custCode, k.custCode)).limit(1), custName = toko?.nama ?? k.custCode, nama = namaSaja(custName);
        if (riwayatBelum(hitung)) return tolak(409, "RIWAYAT_BELUM_LENGKAP", `Riwayat ${nama} belum selesai dibaca dari Accurate, masih ${hitung.returBelum + (hitung.sisa < hitung.minta ? hitung.fakturBelum : 0)} dokumen. Isiannya tetap di sini, ajukan ulang beberapa menit lagi.`);
        const setuju = bagi.boleh > 0;
        await tx.insert(returKunjungan).values({ ...isi, satuan: bagi.satuan, jumlah: bagi.minta, salesCode: k.salesCode, custCode: k.custCode, custName, principle: k.principle, tanggal: k.date, namaBarang: m.nama, dibuatOleh: k.oleh, hitung: untukDisimpan(hitung),
            status: !setuju ? "ditolak" : bagi.boleh < bagi.minta ? "sebagian" : "disetujui", jumlahDisetujui: bagi.boleh, catatanPutusan: kalimatSisa(hitung, nama), kandidatFaktur: hitung.asal.map((a) => a.nomor), fakturAsal: hitung.asal[0]?.nomor ?? null,
            diputusOleh: PEMUTUS_SISTEM, diputusPada: new Date() });
        return { id: isi.id };
    });
}

export type PutusanRetur = { id: string; putusan: "disetujui" | "sebagian" | "ditolak" | "dibatalkan"; jumlah: number | null; catatan: string | null; fakturAsal: string | null };
/** Hanya dari `diajukan` (permintaan sebelum 28 Des 2026); persetujuan sistem yang belum masuk SRB masih bisa dibatalkan Sales atau ditolak Admin. `salesCode` = pembatalan oleh Sales pemilik; null = pejabat (cakupan sudah diperiksa pemanggil). Faktur asal dipilih Admin; tanpa faktur asal, persetujuannya butuh catatan (Q1077). */
/** `salesCode` null = Admin; selain itu [kode sendiri, …rute yang digantikan]: di rute yang digantikan hanya ajuan sendiri yang bisa dibatalkan. */
export async function putuskanRetur(p: PutusanRetur & { oleh: string; salesCode: string[] | null }): Promise<HasilTulisKunjungan> {
    return db.transaction(async (tx) => {
        const [r] = await tx.select().from(returKunjungan).where(eq(returKunjungan.id, p.id)).for("update");
        if (!r || (p.salesCode !== null && !(p.salesCode[0] === r.salesCode || (p.salesCode.includes(r.salesCode) && r.dibuatOleh === p.oleh)))) return tolak(404, "RETUR_TIDAK_ADA", "Permintaan retur tidak ditemukan.");
        // Yang disetujui sistem masih bisa ditarik selama belum masuk SRB: Sales membatalkan (toko tidak jadi menyerahkan), Admin menolak dengan alasan.
        if (r.status !== "diajukan" && !((p.putusan === "dibatalkan" || p.putusan === "ditolak") && (r.status === "disetujui" || r.status === "sebagian") && r.diputusOleh === PEMUTUS_SISTEM && r.srbId === null)) return tolak(409, "RETUR_SUDAH_DIPUTUS", "Permintaan retur ini sudah diputuskan. Muat ulang daftar.");
        if (p.putusan !== "dibatalkan" && r.dibuatOleh === p.oleh) return tolak(409, "PEMUTUS_SAMA", "Anda tidak bisa memutuskan permintaan Anda sendiri. Minta Admin lain.");
        const setuju = p.putusan === "disetujui" ? r.jumlah : p.putusan === "sebagian" ? p.jumlah : p.putusan === "ditolak" ? 0 : null;
        if (p.putusan === "sebagian" && !(setuju !== null && Number.isInteger(setuju) && setuju > 0 && setuju < r.jumlah)) return tolak(400, "JUMLAH_TIDAK_VALID", `Jumlah disetujui harus 1 sampai ${r.jumlah - 1}.`);
        if (p.putusan === "ditolak" && (p.catatan ?? "").trim().length < 5) return tolak(400, "ALASAN_KOSONG", "Tulis alasan penolakan (minimal 5 huruf).");
        const setujui = p.putusan === "disetujui" || p.putusan === "sebagian", asal = setujui ? p.fakturAsal?.trim() || null : null;
        if (setujui && !asal && (p.catatan ?? "").trim().length < 10) return tolak(400, "FAKTUR_ASAL_KOSONG", "Pilih faktur asalnya, atau tulis alasan persetujuan tanpa faktur (minimal 10 huruf).");
        // Faktur sebelum Accurate tidak ada di sales_invoice; yang diterima hanya yang ada di hitungan server untuk permintaan ini.
        if (asal && !r.hitung?.faktur.some((f) => f.nomor === asal) && !(await tx.execute(sql`SELECT 1 FROM sales_invoice WHERE number = ${asal} AND ${kodeDasar(sql`upper(btrim(customer_no))`)} = ${kodeDasar(sql`upper(btrim(${r.custCode}::text))`)} LIMIT 1`)).rows.length) return tolak(400, "FAKTUR_ASAL_SALAH", `Faktur ${asal} bukan milik toko ini.`);
        await tx.update(returKunjungan).set({ status: p.putusan, fakturAsal: asal, jumlahDisetujui: setuju, catatanPutusan: p.catatan?.trim() || null, diputusOleh: p.oleh, diputusPada: new Date() }).where(eq(returKunjungan.id, p.id));
        return { id: p.id };
    });
}

const dalamCakupan = (kolom: typeof returKunjungan.salesCode | typeof aoControlDaily.salesCode | typeof cekOutletKunjungan.salesCode, kode: string[] | null) => kode === null ? undefined : inArray(kolom, kode);

/** Retur satu kunjungan, atau (tanpa kunci) semua yang menunggu + diputus 30 hari terakhir dalam cakupan. */
export async function daftarRetur(kode: string[] | null, k?: { salesCode: string; custCode: string; principle: string; date: string }, hariIni?: string) {
    if (kode?.length === 0) return [];
    const r = returKunjungan;
    return db.select().from(r).where(and(dalamCakupan(r.salesCode, kode), k ? and(eq(r.salesCode, k.salesCode), eq(r.custCode, k.custCode), eq(r.principle, k.principle), eq(r.tanggal, k.date))
        : and(sql`${r.status} <> 'dibatalkan'`, sql`(${r.status} = 'diajukan' OR ${r.tanggal} >= ${tambahHari(hariIni!, -30)})`)))
        .orderBy(sql`(${r.status} = 'diajukan') DESC`, desc(r.dibuatPada)).limit(300);
}

export type TokoDitinjau = { salesCode: string; salesName: string; custCode: string; custName: string; principle: string; kondisi: string; kali: number; terakhir: string; catatan: string | null };
/**
 * Toko untuk ditinjau SPV dan Admin JKS, 60 hari terakhir: kondisi yang mengubah jadwal (pindah, tutup permanen, …) langsung tampil; kondisi sementara
 * tampil sesudah dilaporkan 2 kali. Kunjungan berikutnya tanpa kondisi (toko normal lagi) menghapusnya dari daftar.
 */
export async function tindakLanjutToko(kode: string[] | null, hariIni: string): Promise<{ toko: TokoDitinjau[]; outlet: { salesCode: string; salesName: string; custCode: string; custName: string; principle: string; tanggal: string; isi: CekOutlet[] }[] }> {
    if (kode?.length === 0) return { toko: [], outlet: [] };
    const dari = tambahHari(hariIni, -60), a = aoControlDaily, c = cekOutletKunjungan;
    const nama = (sales: typeof a.salesCode | typeof c.salesCode, cust: typeof a.custCode | typeof c.custCode) => ({
        salesName: sql<string>`coalesce((SELECT ${salesProfile.salesName} FROM ${salesProfile} WHERE sales_profile.sales_code = ${sales} LIMIT 1), ${sales})`,
        custName: sql<string>`coalesce((SELECT ${jksMaster.custName} FROM ${jksMaster} WHERE jks_master.cust_code = ${cust} LIMIT 1), ${cust})` });
    const [ao, cek] = await Promise.all([
        db.select({ salesCode: a.salesCode, custCode: a.custCode, principle: a.principle, tanggal: a.date, kondisi: a.kondisiToko, catatan: a.kondisiCatatan, ...nama(a.salesCode, a.custCode) })
            .from(a).where(and(dalamCakupan(a.salesCode, kode), gte(a.date, dari), sql`${a.status} <> 'not_visited'`,
                sql`EXISTS (SELECT 1 FROM ao_control_daily x WHERE x.cust_code = ${a.custCode} AND x.date >= ${dari} AND x.kondisi_toko IS NOT NULL)`)).orderBy(desc(a.date)),
        db.select({ salesCode: c.salesCode, custCode: c.custCode, principle: c.principle, tanggal: c.tanggal, isi: c.isi, ...nama(c.salesCode, c.custCode) }).from(c)
            .where(and(dalamCakupan(c.salesCode, kode), gte(c.tanggal, dari), sql`${c.isi} @> '[{"hasil":"perlu_tindakan"}]'::jsonb`)).orderBy(desc(c.tanggal)).limit(200),
    ]);
    return { toko: susunTinjauan(ao), outlet: cek };
}

/** Alasan tidak order dan penawaran 30 hari terakhir untuk "Alasan perlu dicek" (Q1125). */
export async function alasanPerluDicek(kode: string[] | null, hariIni: string): Promise<AlasanDicek[]> {
    if (kode?.length === 0) return [];
    const dari = tambahHari(hariIni, -30), saring = kode === null ? sql`true` : sql`x.sales_code = ANY(${sql.param(kode)}::text[])`;
    const nama = sql`coalesce((SELECT s.sales_name FROM sales_profile s WHERE s.sales_code = x.sales_code LIMIT 1), x.sales_code) AS "salesName"`;
    const [a, t] = await Promise.all([
        db.execute(sql`SELECT x.sales_code AS "salesCode", ${nama}, coalesce((SELECT j.cust_name FROM jks_master j WHERE j.cust_code = x.cust_code LIMIT 1), x.cust_code) AS "custName", x.date AS tanggal, x.no_order_reason_code AS kode,
                coalesce(s.diisi, 0)::int AS diisi, coalesce(s.kosong, 0)::int AS kosong
            FROM ao_control_daily x LEFT JOIN LATERAL (SELECT count(*) AS diisi, count(*) FILTER (WHERE k.stok = 0) AS kosong FROM stok_toko_kunjungan k
                WHERE k.sales_code = x.sales_code AND k.cust_code = x.cust_code AND k.principle = x.principle AND k.tanggal = x.date) s ON true
            WHERE ${saring} AND x.date BETWEEN ${dari} AND ${hariIni} AND x.status = 'not_order' AND x.tujuan IS NULL AND x.no_order_reason_code IS NOT NULL ORDER BY x.sales_code, x.date DESC`),
        db.execute(sql`SELECT x.sales_code AS "salesCode", ${nama}, (count(*) FILTER (WHERE x.ditawarkan))::int AS ditawarkan, (count(*) FILTER (WHERE x.dipesan))::int AS dipesan FROM tawaran_item_super x
            WHERE ${saring} AND x.tanggal BETWEEN ${dari} AND ${hariIni} GROUP BY x.sales_code`),
    ]);
    return susunAlasan(a.rows as BarisAlasan[], t.rows as BarisTawaran[]);
}

type BarisKondisi = { salesCode: string; salesName: string; custCode: string; custName: string; principle: string; tanggal: string; kondisi: string | null; catatan: string | null };
/** Murni; `baris` urut tanggal terbaru dulu. */
export function susunTinjauan(baris: readonly BarisKondisi[]): TokoDitinjau[] {
    const per = new Map<string, BarisKondisi[]>();
    for (const b of baris) { const k = `${b.salesCode}|${b.custCode}|${b.principle}`; per.set(k, [...(per.get(k) ?? []), b]); }
    return [...per.values()].flatMap((r) => {
        const [akhir] = r;
        if (!akhir.kondisi) return [];
        const kali = r.filter((x) => x.kondisi).length;
        if (!KONDISI_TOKO.find((x) => x.kode === akhir.kondisi)?.tindak && kali < 2) return [];
        return [{ salesCode: akhir.salesCode, salesName: akhir.salesName, custCode: akhir.custCode, custName: akhir.custName, principle: akhir.principle, kondisi: akhir.kondisi, kali, terakhir: akhir.tanggal, catatan: akhir.catatan }];
    });
}
