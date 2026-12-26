/*
 * Tujuan: Data langkah Stok kunjungan (owner 22 Des 2026; Q1115–Q1121): barang yang diperiksa beserta kebutuhan harian, harga, stok gudang, program
 *   promo, dan jarak ke kunjungan berikutnya; simpan stok sebelum hasil kunjungan.
 * Caller: app/api/form-kontrol/stok/route.ts.
 * Dependensi: ./saran-stok (aturan murni), ./db (pelangganCabang, galatBukanRute), ./item-super-db, lib/item-price + lib/order-cabang (harga sah), lib/stok/db (sisa sesudah order berjalan),
 *   lib/principal-validation (channel + peserta promo); tabel omzet_barang_hari, item, promo_rule, promo_outlet, stok_toko_kunjungan, ao_control_daily.
 * Main Functions: bacaBarangStok, simpanStokKunjungan.
 * Side Effects: simpan = UPSERT stok_toko_kunjungan + UPDATE ao_control_daily (stok_dicatat_pada, stok_lewat). Tidak memanggil Accurate.
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { aoControlDaily, item, jksMaster, promoOutlet, promoRule, stokTokoKunjungan } from "@/db/schema";
import { resolvePrices } from "@/lib/item-price";
import { hargaSah } from "@/lib/order-cabang";
import { sebabGalat } from "@/lib/sebab-galat";
import { tersedia } from "@/lib/stok/db";
import { channelAllowed, channelOutlet, outletAllowed, outletListsOn, triggerGroupKey } from "@/lib/principal-validation";
import { BELUM_CHECKIN, galatBukanRute, pelangganCabang, type HasilTulisKunjungan, type KunciKunjungan } from "./db";
import { muatSaranKunjungan } from "./item-super-db";
import { BARANG_UTAMA, HARI_KIRIM, HARI_RIWAYAT, kebutuhanHarian, kunjunganBerikutnya, saranIdeal, satuanPesan, selisihHari, stokJanggal, tambahHari, terbanyakSebulan, type BarangStok, type ProgramStok,
    type Satuan, type TandaBarang } from "./saran-stok";

export type DataStok = {
    /** false = toko belum pelanggan cabang ini atau data omzet belum dihitung; stok tidak wajib (`alasan`). */
    siap: boolean; alasan: string | null;
    barang: BarangStok[]; program: ProgramStok[]; berikutnya: { hari: number; tanggal: string | null };
    dicatat: boolean; lewat: string | null; /** Kalimat bila `stokGudang` belum dikurangi semua order yang berjalan. */ peringatan: string | null;
};

const HARI_JENDELA = 90;

export function satuanBarang(m: { u1: string | null; u: (string | null)[]; r: (number | null)[] } | undefined): Satuan[] {
    const dasar = (m?.u1 ?? "").trim().toUpperCase() || "PCS";
    const lain = (m?.u ?? []).flatMap((nama, i) => { const isi = Number(m?.r[i]); return nama?.trim() && isi > 1 ? [{ nama: nama.trim().toUpperCase(), isi }] : []; });
    return [{ nama: dasar, isi: 1 }, ...lain.sort((a, b) => a.isi - b.isi)];
}

export async function bacaBarangStok(k: { salesCode: string; custCode: string; principle: string; date: string }): Promise<DataStok> {
    const [cari, [ao], jadwal, saranIs] = await Promise.all([
        pelangganCabang([k.custCode], k.principle),
        db.select({ pada: aoControlDaily.stokDicatatPada, lewat: aoControlDaily.stokLewat }).from(aoControlDaily).where(kunciAo(k)).limit(1),
        db.select({ hariKunjungan: jksMaster.hariKunjungan, mingguPattern: jksMaster.mingguPattern }).from(jksMaster).where(and(eq(jksMaster.salesCode, k.salesCode),
            eq(jksMaster.custCode, k.custCode), eq(jksMaster.principle, k.principle), eq(jksMaster.isActive, true))).limit(1),
        muatSaranKunjungan({ salesCode: k.salesCode, custCode: k.custCode, principle: k.principle, tanggal: k.date }).catch(() => null),
    ]);
    const dasar = { program: [], berikutnya: kunjunganBerikutnya(jadwal[0] ?? null, k.date), dicatat: Boolean(ao?.pada), lewat: ao?.lewat ?? null, peringatan: null };
    const pel = cari(k.custCode);
    if (!pel) return { ...dasar, siap: false, alasan: "Toko ini belum terbaca sebagai pelanggan principal ini, jadi belum ada riwayat pembelian.", barang: [] };

    const awal = tambahHari(k.date, -HARI_RIWAYAT);
    const [beli, status, tersimpan] = await Promise.all([
        db.execute(sql`SELECT item_no AS kode, to_char(tanggal, 'YYYY-MM-DD') AS tanggal, sum(qty)::float8 AS qty, sum(dpp)::float8 AS dpp
            FROM omzet_barang_hari WHERE customer_no = ${pel.customerNo} AND tanggal >= ${awal}::date AND tanggal < ${k.date}::date AND qty > 0 GROUP BY 1, 2 ORDER BY 2`), // hari kunjungan tidak ikut: saran yang tampil = yang disimpan
        db.execute(sql`SELECT EXISTS (SELECT 1 FROM omzet_hari_status WHERE tanggal BETWEEN ${tambahHari(k.date, -HARI_JENDELA)}::date AND ${k.date}::date) AS ada`),
        // Baris lama yang tidak ikut simpanan terakhir (stok dikosongkan lagi, atau satuan cara lama) tidak dibaca: hak DELETE tabel ini dicabut.
        ao?.pada ? db.select({ kode: stokTokoKunjungan.kodeBarang, stok: stokTokoKunjungan.stok }).from(stokTokoKunjungan).where(and(eq(stokTokoKunjungan.salesCode, k.salesCode),
            eq(stokTokoKunjungan.custCode, k.custCode), eq(stokTokoKunjungan.principle, k.principle), eq(stokTokoKunjungan.tanggal, k.date),
            eq(stokTokoKunjungan.diperbaruiPada, ao.pada))) : [],
    ]);
    if (!(status.rows[0] as { ada: boolean }).ada) {
        return { ...dasar, siap: false, alasan: "Riwayat pembelian belum selesai dihitung dari faktur Accurate.", barang: [] };
    }
    const baris = beli.rows as { kode: string; tanggal: string; qty: number; dpp: number }[];
    const per = new Map<string, typeof baris>();
    for (const r of baris) per.set(r.kode, [...(per.get(r.kode) ?? []), r]);
    const superBelum = (saranIs?.wajib ?? []).filter((w) => ![w.kodeBarang, ...w.kodeLain].some((x) => per.has(x)));
    const kode = [...new Set([...per.keys(), ...superBelum.map((w) => w.kodeBarang)])];
    if (kode.length === 0) return { ...dasar, siap: true, alasan: null, barang: [] };

    const [master, program] = await Promise.all([
        db.select({ no: item.no, nama: item.name, qty: item.quantity, u1: item.unit1Name, u2: item.unit2Name, u3: item.unit3Name, u4: item.unit4Name, u5: item.unit5Name,
            r2: item.ratio2, r3: item.ratio3, r4: item.ratio4, r5: item.ratio5, suspended: item.suspended }).from(item).where(inArray(item.no, kode)),
        bacaProgram(k.principle, k.date, pel.customerNo, pel.kategori, kode),
    ]);
    // Q1065: yang ditawarkan ke toko = sisa sesudah order berjalan; tidak bisa dihitung = stok Accurate seperti semula.
    const sisa = await tersedia(kode, { semua: true }).catch((e) => { console.error("[stok kunjungan] sisa stok", sebabGalat(e)); return null; });
    const ada = new Map(master.map((m) => [m.no, m]));
    const satuan = new Map(kode.map((c) => { const m = ada.get(c); return [c, satuanBarang(m && { u1: m.u1, u: [m.u2, m.u3, m.u4, m.u5], r: [m.r2, m.r3, m.r4, m.r5] })]; }));
    // Harga daftar pelanggan yang sah (aturan order, hargaSah); satuan kecil dulu, bila tak ada = harga satuan besar ÷ isi.
    const minta = kode.flatMap((c) => satuan.get(c)!.map((s) => ({ code: c, unit: s.nama, isi: s.isi })));
    const harga = new Map<string, number>();
    if (pel.branchId !== null) {
        const hasil = await resolvePrices(minta.map(({ code, unit }) => ({ code, unit })), { orderDate: k.date, customerNo: pel.customerNo, branchId: pel.branchId });
        hasil.forEach((h, i) => { if (!harga.has(minta[i].code) && hargaSah(h, pel.branchId!)) harga.set(minta[i].code, h.price! / minta[i].isi); });
    }
    const pertama = baris[0]?.tanggal ?? k.date, mulai = tambahHari(k.date, 1 - HARI_JENDELA), kirim = tambahHari(k.date, -HARI_KIRIM);
    const stok = new Map(tersimpan.map((s) => [s.kode, s.stok]));
    const kodePromo = new Set(program.semua), kodeSuper = new Set((saranIs?.wajib ?? []).flatMap((w) => [w.kodeBarang, ...w.kodeLain]));
    const urut = kode.map((c) => {
        const h = per.get(c) ?? [], dalam = h.filter((r) => r.tanggal >= mulai), akhir = h[h.length - 1], m = ada.get(c);
        const harian = kebutuhanHarian(dalam.reduce((n, r) => n + r.qty, 0), pertama, k.date, HARI_JENDELA);
        const tanda: TandaBarang[] = [];
        // ponytail: "hampir habis" = perkiraan dari pembelian terakhir, sebelum stok dihitung; stok kunjungan lalu belum dipakai sampai datanya cukup.
        if (akhir && harian > 0 && harian * selisihHari(akhir.tanggal, k.date) >= akhir.qty) tanda.push("hampir_habis");
        if (kodePromo.has(c)) tanda.push("promo");
        if (kodeSuper.has(c)) tanda.push("item_super");
        if (akhir && h.length >= 2 && selisihHari(akhir.tanggal, k.date) > 60) tanda.push("lama_tidak_beli");
        return { omzet: dalam.reduce((n, r) => n + r.dpp, 0), b: { kode: c, nama: m?.nama ?? c, satuan: satuan.get(c)!, pesan: satuanPesan(satuan.get(c)!, h.map((r) => r.qty)),
            harian, terakhirBeli: akhir?.tanggal ?? "", utama: false, tanda, harga: harga.get(c) ?? null, stokGudang: sisa?.barang[c]?.bisa == null ? m?.qty ?? null : Math.max(0, sisa.barang[c].bisa!),
            perjalanan: h.filter((r) => r.tanggal >= kirim).reduce((n, r) => n + r.qty, 0), maksBulan: terbanyakSebulan(h), stok: stok.get(c) ?? null } satisfies BarangStok };
    // Barang nonaktif tetap tampil selama masih pernah dibeli (stoknya bisa ada di toko), tetapi bukan barang utama.
    }).sort((x, y) => y.omzet - x.omzet || y.b.tanda.length - x.b.tanda.length || x.b.nama.localeCompare(y.b.nama));
    let n = 0;
    const barang = urut.map(({ b, omzet }): BarangStok => ({ ...b, utama: omzet > 0 && ada.get(b.kode)?.suspended !== true && n++ < BARANG_UTAMA }));
    return { ...dasar, siap: true, alasan: null, barang, program: program.berambang, peringatan: sisa ? sisa.peringatan : "Stok gudang belum dikurangi order yang sedang berjalan." };
}

/**
 * Program promo yang berlaku untuk toko ini pada tanggal itu: channel dan daftar peserta diperiksa dengan aturan Validator Diskon (tidak diketahui =
 * ditahan). `berambang` = ambang beli dalam satuan kecil; ambang rupiah tidak dipakai sebagai pilihan promo.
 */
async function bacaProgram(principle: string, tanggal: string, customerNo: string, kategori: string | null, kode: string[]): Promise<{ semua: string[]; berambang: ProgramStok[] }> {
    const rules = await db.select().from(promoRule).where(and(eq(promoRule.active, true), eq(promoRule.firstPo, false), inArray(promoRule.itemCode, kode),
        sql`upper(btrim(${promoRule.principal})) = ${principle.trim().toUpperCase()}`,
        sql`coalesce(${promoRule.periodStart}, ${tanggal}::date) <= ${tanggal}::date AND coalesce(${promoRule.periodEnd}, ${tanggal}::date) >= ${tanggal}::date`));
    if (rules.length === 0) return { semua: [], berambang: [] };
    const daftar = outletListsOn(await db.select().from(promoOutlet).where(eq(promoOutlet.active, true)), tanggal);
    const dasar = customerNo.trim().toUpperCase().replace(/-[^-]+$/, ""), channel = channelOutlet(kategori);
    const sah = rules.filter((r) => (!r.customerCode || r.customerCode.trim().toUpperCase() === dasar) && channelAllowed(r, channel) && outletAllowed(r, customerNo, daftar));
    const grup = new Map<string, ProgramStok>();
    for (const r of sah) {
        const ambang = Number(r.triggerQty);
        if (r.triggerUnit !== "PCS" || !(ambang > 0)) continue;
        const kunci = `${triggerGroupKey(r)}|${ambang}`;
        const g = grup.get(kunci) ?? { nama: r.promoLabel || r.promoGroup || r.suratProgram, kode: [], ambang,
            manfaat: r.benefitType === "DISC_PCT" ? `Diskon ${r.benefitValue}%` : r.benefitType === "BONUS_QTY" ? `Bonus ${r.benefitValue} ${r.benefitUnit}`.trim()
                : r.benefitType === "DISC_RP" ? `Potongan Rp ${Number(r.benefitValue).toLocaleString("id-ID")}` : r.benefitValue };
        if (!g.kode.includes(r.itemCode)) g.kode.push(r.itemCode);
        grup.set(kunci, g);
    }
    return { semua: [...new Set(sah.map((r) => r.itemCode))], berambang: [...grup.values()] };
}

const kunciAo = (k: { salesCode: string; custCode: string; principle: string; date: string }) => and(eq(aoControlDaily.salesCode, k.salesCode),
    eq(aoControlDaily.custCode, k.custCode), eq(aoControlDaily.principle, k.principle), eq(aoControlDaily.date, k.date));

/** Hasil pemeriksaan SPV berlaku untuk jumlah yang diperiksanya; jumlahnya diganti = diperiksa lagi. */
const tetap = (kolom: string) => sql`CASE WHEN stok_toko_kunjungan.stok = excluded.stok AND excluded.maks_bulan IS NOT NULL THEN stok_toko_kunjungan.${sql.identifier(kolom)} END`;
const hapusCek = { cekHasil: tetap("cek_hasil"), cekCatatan: tetap("cek_catatan"), cekOleh: tetap("cek_oleh"), cekNama: tetap("cek_nama"), cekPada: tetap("cek_pada") };

/**
 * Langkah Stok selesai: `isi` = kode barang -> stok (satuan kecil); nama, harga, dan saran dihitung ulang dari server, bukan dari layar. `lewat` =
 * jalur singkat beralasan (tanpa stok). Kunjungan harus sudah check-in dan ada di rute. `lewatiAsing` (kunjungan susulan) = barang yang tidak ada di
 * riwayat toko tidak menahan yang lain; kodenya dikembalikan di `dilewati`.
 */
export async function simpanStokKunjungan(k: KunciKunjungan & { isi: ReadonlyMap<string, number>; lewat: string | null; oleh: string; lewatiAsing?: boolean }): Promise<Exclude<HasilTulisKunjungan, { id: string }> | { id: string; dilewati: string[] }> {
    const data = k.isi.size > 0 ? await bacaBarangStok(k) : null;
    const asing = [...k.isi.keys()].filter((c) => !data?.barang.some((b) => b.kode === c));
    if (asing.length > 0 && !k.lewatiAsing) return { galat: { status: 409, kode: "BARANG_BERUBAH", error: `Barang ${asing.slice(0, 3).join(", ")} tidak ada di riwayat toko ini. Muat ulang langkah Stok.` } };
    return db.transaction(async (tx) => {
        const galat = await galatBukanRute(tx, k);
        if (galat) return { galat };
        const pada = new Date();
        const [ao] = await tx.update(aoControlDaily).set({ stokDicatatPada: pada, stokLewat: k.lewat, updatedAt: pada })
            .where(and(kunciAo(k), sql`${aoControlDaily.checkinAt} IS NOT NULL`)).returning({ id: aoControlDaily.id });
        if (!ao) return { galat: { ...BELUM_CHECKIN, error: "Toko ini belum check-in hari ini. Check-in dulu, lalu isi stok." } };
        const t = stokTokoKunjungan;
        const isian = (data?.barang ?? []).flatMap((b) => { const n = k.isi.get(b.kode); return n === undefined ? [] : [{ id: randomUUID(), salesCode: k.salesCode, custCode: k.custCode,
            principle: k.principle, tanggal: k.date, kodeBarang: b.kode, namaBarang: b.nama, satuan: b.satuan[0].nama, stok: n, rataBulan: Math.round(b.harian * 3000) / 100,
            hargaSatuan: b.harga, saran: saranIdeal(b, n, data!.berikutnya.hari), maksBulan: stokJanggal(b, n) ? b.maksBulan : null, dibuatOleh: k.oleh, diperbaruiPada: pada }]; });
        if (isian.length > 0) await tx.insert(t).values(isian).onConflictDoUpdate({ target: [t.salesCode, t.custCode, t.principle, t.tanggal, t.kodeBarang, t.satuan],
            set: { namaBarang: sql`excluded.nama_barang`, stok: sql`excluded.stok`, rataBulan: sql`excluded.rata_bulan`, hargaSatuan: sql`excluded.harga_satuan`,
                saran: sql`excluded.saran`, maksBulan: sql`excluded.maks_bulan`, ...hapusCek, dibuatOleh: sql`excluded.dibuat_oleh`, diperbaruiPada: sql`excluded.diperbarui_pada` } });
        return { id: ao.id, dilewati: asing };
    });
}

/** Nomor faktur terakhir (maks. 5) toko ini yang memuat barang itu, untuk membantu Admin menelusuri retur. */
export async function kandidatFaktur(customerNo: string, kodeBarang: string, tanggal: string): Promise<string[]> {
    const hari = await db.execute(sql`SELECT DISTINCT tanggal FROM omzet_barang_hari WHERE customer_no = ${customerNo} AND item_no = ${kodeBarang}
        AND tanggal BETWEEN ${tambahHari(tanggal, -HARI_RIWAYAT)}::date AND ${tanggal}::date ORDER BY tanggal DESC LIMIT 5`);
    const teks = (hari.rows as { tanggal: string | Date }[]).map((r) => { const d = typeof r.tanggal === "string" ? r.tanggal.slice(0, 10) : r.tanggal.toISOString().slice(0, 10);
        return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`; });
    if (teks.length === 0) return [];
    const r = await db.execute(sql`SELECT number FROM sales_invoice WHERE customer_no = ${customerNo} AND trans_date = ANY(${sql.param(teks)}::text[]) AND number LIKE 'INV%'
        AND strpos(raw_data::text, ${kodeBarang}) > 0 ORDER BY to_date(trans_date, 'DD/MM/YYYY') DESC, number DESC LIMIT 5`);
    return (r.rows as { number: string }[]).map((x) => x.number);
}
