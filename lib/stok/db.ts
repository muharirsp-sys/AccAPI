/*
 * Tujuan: Stok yang bisa dipesan (owner Q168, Q169, Q326, Q1023, Q1064, Q1065): mengumpulkan order yang belum difakturkan dari tiga tempat (Sales Order Accurate,
 *   order web, antrean faktur), menghitung sisa yang bisa dipesan, dan mencatat kekurangan. Tidak menahan order dan tidak menulis ke Accurate.
 * Caller: app/api/stok/**, app/api/items/search, lib/super-ai/keahlian, lib/form-kontrol/stok-db. Uji: ./stok-pg.test.ts.
 * Dependensi: ./aturan, ./so, lib/order-cabang, lib/item-price, FastAPI GET /orders/berjalan, lib/pusat-barang/accurate (stok gudang lain).
 * Main Functions: tersedia, daftarBarang, rinciBarang, gudangLain, catatKurang, daftarKurang, tutupKurang, tambahTahan, lepasTahan, aturLepas, penjualanHilang.
 * Side Effects: tulis stok_tahan, stok_lepas, stok_kurang; HTTP GET FastAPI dan (gudangLain) Accurate.
 */
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { branch, customer, gudangMasalah, invoiceOutbox, item, stokKurang, stokLepas, stokSo, stokTahan, syncState } from "@/db/schema";
import { hariIniWita } from "@/lib/accurate-baca";
import { SEBAB_MASALAH } from "@/lib/gudang/aturan";
import { resolvePrices } from "@/lib/item-price";
import { GUDANG_STOK, hargaSah, polaLike, rasioSatuan, teksStok, tolakCabangLain, type Cakupan, type GalatOrder } from "@/lib/order-cabang";
import { pintuAccurate, stokGudang } from "@/lib/pusat-barang/accurate";
import { namaLain } from "@/lib/pusat-barang/nama-lain";
import { sebabGalat } from "@/lib/sebab-galat";
import { JEDA_COCOK_MS, JENIS_TAHAN, MASA_HARI, MODUL_SO, PILIHAN, bolehTutup, hitungTersedia, pilihanSah, type Alokasi, type BarisMinta, type StatusKurang, type Tersedia } from "./aturan";

export type Aktor = { id: string; nama: string; izin: ReadonlySet<string> };
type Gagal = { galat: GalatOrder };
const gagal = (status: number, error: string, kode = "DITOLAK"): Gagal => ({ galat: { status, kode, error } });
const mundur = (tanggal: string, n: number) => new Date(Date.parse(tanggal) - n * 86_400_000).toISOString().slice(0, 10);
const satuan = { unit1Name: item.unit1Name, unit2Name: item.unit2Name, unit3Name: item.unit3Name, unit4Name: item.unit4Name, unit5Name: item.unit5Name, ratio2: item.ratio2, ratio3: item.ratio3, ratio4: item.ratio4, ratio5: item.ratio5 };

// ---------------------------------------------------------------- order yang belum difakturkan
const BACKEND = process.env.FASTAPI_BASE_URL || process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";
type OrderWeb = { id: string; jenis: "order" | "permintaan"; outlet: string; order_date: string; created_at: string; /** Permintaan asalnya dan jam permintaan itu dikirim. */ minta?: string; pada?: string; lines: BarisMinta[] };
/** Order yang sudah tersimpan tidak pernah berubah, jadi disimpan di memori dan hanya yang baru diminta. Tumpang tindih semenit: jam dibuat bisa mendahului jam tersimpan. */
let web: { order: Map<string, OrderWeb>; dari: string; sampai: string } | null = null;
async function orderWeb(dari: string): Promise<OrderWeb[]> {
    const lama = web && web.dari <= dari ? web : { order: new Map<string, OrderWeb>(), dari, sampai: "" };
    const sesudah = lama.sampai ? new Date(Date.parse(lama.sampai) - 60_000).toISOString() : "";
    const r = await fetch(`${BACKEND}/orders/berjalan?${new URLSearchParams({ sejak: dari, sesudah })}`, { headers: { "X-Cron-Secret": process.env.CRON_SECRET ?? "" }, cache: "no-store", signal: AbortSignal.timeout(3_000) });
    const d = await r.json().catch(() => null) as { ok?: boolean; orders?: OrderWeb[] } | null;
    if (!r.ok || d?.ok !== true || !Array.isArray(d.orders)) throw new Error(`order berjalan: HTTP ${r.status}`);
    const order = new Map([...lama.order].filter(([, o]) => o.order_date >= dari));
    for (const o of d.orders) if (o.jenis === "order") order.set(o.id, o);
    web = { order, dari, sampai: [...order.values()].reduce((m, o) => (o.created_at > m ? o.created_at : m), "") };
    return [...order.values(), ...d.orders.filter((o) => o.jenis === "permintaan")];
}

/** Untuk uji: buang semua yang diingat modul ini. */
export const lupakan = () => { web = null; simpanan = null; };

export type Dilepas = Alokasi & { alasan: string; nama: string };
type Semua = { alokasi: Alokasi[]; dilepas: Dilepas[]; /** Id order, dan id permintaan asalnya, yang fakturnya sudah jadi. */ faktur: ReadonlySet<string>; /** Kalimat bila ada order yang tidak ikut dihitung. */ peringatan: string | null };
async function bacaAlokasi(): Promise<Semua> {
    const dari = mundur(hariIniWita(), MASA_HARI), kurang: string[] = [];
    const [so, antre, dibuang, lepas, [cocok], pesanan] = await Promise.all([
        // Gudang kosong di SO = gudang utama: faktur dari sini selalu keluar dari gudang itu.
        db.select().from(stokSo).where(and(gte(stokSo.tanggal, dari), inArray(stokSo.gudang, [GUDANG_STOK, ""]))),
        db.select({ id: invoiceOutbox.orderId, status: invoiceOutbox.state, tanggal: invoiceOutbox.orderDate, pada: invoiceOutbox.createdAt, toko: invoiceOutbox.customerNo,
            isi: sql<unknown>`CASE WHEN ${invoiceOutbox.state} = 'posted' THEN NULL ELSE ${invoiceOutbox.payload}->'detailItem' END` }).from(invoiceOutbox).where(gte(invoiceOutbox.orderDate, dari)),
        db.execute(sql`SELECT DISTINCT order_id AS id FROM invoice_outbox_event WHERE jenis = 'buang' AND created_at >= ${dari}::date`),
        db.select().from(stokLepas).where(eq(stokLepas.aktif, true)),
        db.select({ t: syncState.lastSyncTimestamp }).from(syncState).where(eq(syncState.module, MODUL_SO)).limit(1),
        orderWeb(dari).catch((e) => { console.error("[stok] order web tidak terbaca", sebabGalat(e)); kurang.push("Order Sales belum terbaca, jadi belum ikut mengurangi stok."); return [] as OrderWeb[]; }),
    ]);
    // Sejam sesudah jadwalnya belum juga berhasil (sesi Accurate mati, atau server baru hidup): SO yang terlewat tidak boleh diam-diam dianggap tidak ada.
    if (!(Date.now() - Date.parse(cocok?.t ?? "") < JEDA_COCOK_MS + 3_600_000)) kurang.push("Sales Order Accurate belum terbaca lengkap, jadi sisa sebenarnya bisa lebih kecil.");
    // Faktur yang sudah jadi sudah menurunkan stok Accurate; yang dibuang dari antrean tidak akan jadi faktur.
    const diAntrean = new Map(antre.map((a) => [a.id, a])), buang = new Set((dibuang.rows as { id: string }[]).map((r) => r.id)), idWeb = new Set(pesanan.map((o) => o.id));
    const hidup = pesanan.filter((o) => (diAntrean.has(o.id) ? diAntrean.get(o.id)!.status !== "posted" : !buang.has(o.id)));
    const jadi = new Set(antre.filter((a) => a.status === "posted").map((a) => a.id)), faktur = new Set([...jadi, ...pesanan.flatMap((o) => (o.minta && jadi.has(o.id) ? [o.minta] : []))]);
    const antrean = antre.filter((a) => a.status !== "posted" && !idWeb.has(a.id) && Array.isArray(a.isi));
    const kode = [...new Set([...hidup.flatMap((o) => o.lines.map((l) => l.code)), ...antrean.flatMap((a) => (a.isi as { itemNo?: string }[]).map((l) => String(l.itemNo ?? "")))])].filter(Boolean);
    const barang = new Map((kode.length ? await db.select({ no: item.no, ...satuan, id1: item.unit1Id, id2: item.unit2Id, id3: item.unit3Id, id4: item.unit4Id, id5: item.unit5Id }).from(item).where(inArray(item.no, kode)) : []).map((b) => [b.no, b]));
    const semua: Alokasi[] = so.map((s) => ({ dokumen: `so:${s.soId}`, jenis: "so", nomor: s.soNo, tanggal: s.tanggal, pada: `${s.tanggal}T00:00:00+08:00`, toko: s.toko || s.customerNo, itemNo: s.itemNo, qty: s.sisa }));
    let asing = 0;
    const tambah = (kepala: Omit<Alokasi, "itemNo" | "qty">, itemNo: string, isi: number | null | undefined, jumlah: number) => {
        if (isi && Number.isFinite(jumlah) && jumlah > 0) semua.push({ ...kepala, itemNo, qty: jumlah * isi });
        else if (itemNo && jumlah !== 0) asing++;
    };
    for (const o of hidup) for (const l of o.lines) tambah({ dokumen: `web:${o.id}`, ...(o.minta ? { asal: o.minta } : {}), jenis: o.jenis, nomor: o.id.slice(0, 8), tanggal: o.order_date, pada: o.pada || o.created_at, toko: o.outlet },
        l.code, barang.has(l.code) ? rasioSatuan(barang.get(l.code)!)[l.unit.trim().toUpperCase()] : null, Number(l.quantity));
    for (const a of antrean) for (const l of a.isi as { itemNo?: string; quantity?: number; itemUnitId?: number }[]) {
        const b = barang.get(String(l.itemNo ?? "")), isi = b && ([[b.id1, 1], [b.id2, b.ratio2], [b.id3, b.ratio3], [b.id4, b.ratio4], [b.id5, b.ratio5]] as const).find(([id]) => id !== null && id === l.itemUnitId)?.[1];
        tambah({ dokumen: `web:${a.id}`, jenis: "antrean", nomor: a.id, tanggal: a.tanggal, pada: a.pada.toISOString(), toko: a.toko }, String(l.itemNo ?? ""), isi, Number(l.quantity));
    }
    if (asing) kurang.push(`${asing} baris order bersatuan tidak dikenal, jadi belum ikut mengurangi stok.`);
    const off = new Map(lepas.map((l) => [l.dokumen, l]));
    return { faktur, alokasi: semua.filter((a) => !off.has(a.dokumen)), dilepas: semua.flatMap((a) => { const l = off.get(a.dokumen); return l ? [{ ...a, alasan: l.alasan, nama: l.nama }] : []; }), peringatan: kurang.join(" ") || null };
}
/** Bacaan yang sama dipakai bersama selama 3 detik: ratusan Sales mengetik order tidak menjadi ratusan pembacaan. */
let simpanan: { pada: number; isi: Promise<Semua> } | null = null;
export function alokasiBerjalan(segar = false): Promise<Semua> {
    if (segar || !simpanan || Date.now() - simpanan.pada > 3_000) {
        const isi = bacaAlokasi(), ini = { pada: Date.now(), isi };
        simpanan = ini;
        isi.catch(() => { if (simpanan === ini) simpanan = null; });
    }
    return simpanan.isi;
}

/** Yang ditahan petugas stok, ditambah barang bermasalah di gudang utama yang belum diputus atau belum dikeluarkan (lib/gudang, owner Q161). `id` null = dilepas lewat layar Gudang. */
type Tahan = Omit<typeof stokTahan.$inferSelect, "id"> & { id: number | null };
async function tahanAktif(kode?: readonly string[]): Promise<Tahan[]> {
    const [tahan, masalah] = await Promise.all([
        db.select().from(stokTahan).where(and(isNull(stokTahan.dilepasPada), or(isNull(stokTahan.sampai), gte(stokTahan.sampai, hariIniWita())), kode ? inArray(stokTahan.itemNo, [...kode]) : undefined)).orderBy(desc(stokTahan.dibuatPada)),
        db.select().from(gudangMasalah).where(and(eq(gudangMasalah.gudang, GUDANG_STOK), eq(gudangMasalah.resmi, true), inArray(gudangMasalah.status, ["menunggu", "tidak_layak"]), kode ? inArray(gudangMasalah.itemNo, [...kode]) : undefined)).orderBy(desc(gudangMasalah.laporPada)),
    ]);
    return [...tahan, ...masalah.map((m): Tahan => ({ id: null, itemNo: m.itemNo, jenis: "pemeriksaan", jumlah: m.jumlah, alasan: `Barang bermasalah di gudang: ${SEBAB_MASALAH[m.sebab].toLowerCase()}`, sampai: null, dibuatOleh: m.laporId, dibuatNama: m.laporNama, dibuatPada: m.laporPada, dilepasNama: null, dilepasAlasan: null, dilepasPada: null }))];
}

// ---------------------------------------------------------------- yang bisa dipesan
export type StokBarang = Tersedia & { no: string; nama: string; divisi: string; rasio: Record<string, number>; /** `bisa` bersatuan, tidak pernah negatif; null = belum terbaca atau satuannya belum diketahui. */ teks: string | null };
const lengkapi = (b: { no: string; nama: string; divisi: string | null; stok: number | null } & Parameters<typeof rasioSatuan>[0], alokasi: readonly Alokasi[], tahan: readonly Tahan[]): StokBarang => {
    const t = hitungTersedia(b.stok, alokasi.filter((a) => a.itemNo === b.no), tahan.filter((x) => x.itemNo === b.no)), rasio = rasioSatuan(b);
    return { ...t, no: b.no, nama: b.nama, divisi: b.divisi ?? "", rasio, teks: t.bisa === null || !Object.keys(rasio).length ? null : teksStok(Math.max(0, t.bisa), rasio) };
};
const dariBarang = () => db.select({ no: item.no, nama: item.name, divisi: branch.name, stok: item.quantity, ...satuan }).from(item).leftJoin(branch, eq(branch.id, item.branchId));
const cabang = (c: Cakupan) => (c.semua ? undefined : eq(item.branchId, c.branchId));

/**
 * Stok yang bisa dipesan untuk tiap kode. `untuk` = dokumen order yang sudah tersimpan: hanya order yang lebih dulu darinya yang mengurangi, jadi dua order yang
 * berebut stok terakhir tidak saling menyalahkan. Order itu sudah difakturkan atau dilepas = hasil kosong. Barang di luar cakupan tidak disebut.
 */
export async function tersedia(kode: readonly string[], cakupan: Cakupan, untuk?: string): Promise<{ barang: Record<string, StokBarang>; peringatan: string | null }> {
    const dicari = [...new Set(kode)].filter(Boolean);
    const { alokasi, peringatan } = await alokasiBerjalan(), ini = untuk ? alokasi.find((a) => a.dokumen === untuk) : undefined;
    if (!dicari.length || (untuk && !ini)) return { barang: {}, peringatan };
    const urut = (a: Alokasi) => Date.parse(a.pada), dulu = ini ? alokasi.filter((a) => a.dokumen !== ini.dokumen && (urut(a) - urut(ini) || a.dokumen.localeCompare(ini.dokumen)) < 0) : alokasi;
    const [rows, tahan] = await Promise.all([dariBarang().where(and(cabang(cakupan), inArray(item.no, dicari))), tahanAktif(dicari)]);
    return { barang: Object.fromEntries(rows.map((b) => [b.no, lengkapi(b, dulu, tahan)])), peringatan };
}

export type BarisStok = StokBarang & { stokTeks: string | null; dipesanTeks: string; tahanTeks: string };
const barisStok = (s: StokBarang): BarisStok => ({ ...s, stokTeks: s.stok === null ? null : teksStok(s.stok, s.rasio), dipesanTeks: s.dipesan ? teksStok(s.dipesan, s.rasio) : "", tahanTeks: s.pemeriksaan + s.cadangan ? teksStok(s.pemeriksaan + s.cadangan, s.rasio) : "" });
/** Tanpa kata cari = barang yang sedang dipesan atau ditahan, yang paling kurang lebih dulu. */
export async function daftarBarang(cari: string, cakupan: Cakupan): Promise<{ rows: BarisStok[]; peringatan: string | null }> {
    const [{ alokasi, peringatan }, tahan] = await Promise.all([alokasiBerjalan(), tahanAktif()]), q = cari.trim().slice(0, 80), pola = polaLike(q);
    const kode = [...new Set([...alokasi.map((a) => a.itemNo), ...tahan.map((t) => t.itemNo)])];
    const rows = q ? await dariBarang().where(and(cabang(cakupan), eq(item.suspended, false), isNotNull(item.branchId), or(ilike(item.no, pola), ilike(item.name, pola), namaLain(item.no, pola)))).orderBy(asc(item.name)).limit(50)
        : kode.length ? await dariBarang().where(and(cabang(cakupan), inArray(item.no, kode))) : [];
    const hasil = rows.map((b) => barisStok(lengkapi(b, alokasi, tahan)));
    // ponytail: paling banyak 300 baris tanpa kata cari. Lewat itu, cari namanya.
    return { rows: q ? hasil : hasil.sort((a, b) => (a.bisa ?? 0) - (b.bisa ?? 0) || a.nama.localeCompare(b.nama)).slice(0, 300), peringatan };
}

export type RinciStok = { barang: BarisStok; /** Kosong untuk Sales: ia hanya melihat jumlahnya, bukan toko pemesan lain. */ order: (Alokasi & { teks: string })[]; dilepas: (Dilepas & { teks: string })[];
    tahan: { /** null = barang bermasalah, dilepas di layar Gudang. */ id: number | null; jenis: string; teks: string; alasan: string; sampai: string | null; nama: string; pada: string }[]; peringatan: string | null };
export async function rinciBarang(no: string, cakupan: Cakupan, petugas: boolean): Promise<RinciStok | Gagal> {
    const [{ alokasi, dilepas, peringatan }, tahan, [b]] = await Promise.all([alokasiBerjalan(), tahanAktif([no]), dariBarang().where(and(cabang(cakupan), eq(item.no, no))).limit(1)]);
    if (!b) return gagal(404, "Barang ini tidak ada di divisi Anda.", "TIDAK_ADA");
    const s = barisStok(lengkapi(b, alokasi, tahan)), teks = (qty: number) => teksStok(qty, s.rasio);
    const isi = <T extends Alokasi>(x: readonly T[]) => (petugas ? x.filter((a) => a.itemNo === no).sort((a, z) => a.pada.localeCompare(z.pada)).map((a) => ({ ...a, teks: teks(a.qty) })) : []);
    return { barang: s, order: isi(alokasi), dilepas: isi(dilepas), peringatan,
        tahan: petugas ? tahan.map((t) => ({ id: t.id, jenis: JENIS_TAHAN[t.jenis], teks: teks(t.jumlah), alasan: t.alasan, sampai: t.sampai, nama: t.dibuatNama, pada: t.dibuatPada.toISOString() })) : [] };
}

/** Stok gudang selain gudang utama, langsung dari Accurate (owner Q169). Sales hanya tahu ada atau tidak; memindahkan barang tetap keputusan petugas gudang. */
export async function gudangLain(no: string, cakupan: Cakupan, petugas: boolean, pintu = pintuAccurate): Promise<{ ada: boolean; gudang: { nama: string; teks: string }[] } | Gagal> {
    const [b] = await db.select({ id: item.id, ...satuan }).from(item).where(and(cabang(cakupan), eq(item.no, no))).limit(1);
    if (!b) return gagal(404, "Barang ini tidak ada di divisi Anda.", "TIDAK_ADA");
    const stok = await pintu().then((p) => p.rinci(b.id)).then(stokGudang).catch((e) => { console.error("[stok] gudang lain", sebabGalat(e)); return null; });
    if (!stok) return gagal(502, "Stok gudang lain belum bisa dibaca dari Accurate. Coba lagi.", "GAGAL");
    const lain = stok.filter((g) => g.gudang !== GUDANG_STOK && g.jumlah > 0), rasio = rasioSatuan(b);
    return { ada: lain.length > 0, gudang: petugas ? lain.map((g) => ({ nama: g.gudang, teks: teksStok(g.jumlah, rasio) })) : [] };
}

// ---------------------------------------------------------------- tahan dan lepas
export async function tambahTahan(x: { itemNo: string; jenis: string; jumlah: number | null; satuan: string; alasan: string; sampai: string }, a: Aktor): Promise<{ id: number } | Gagal> {
    if (!Object.hasOwn(JENIS_TAHAN, x.jenis)) return gagal(400, "Pilih dalam pemeriksaan atau cadangan.");
    if (x.alasan.trim().length < 5) return gagal(400, "Tulis alasannya, minimal 5 huruf.");
    if (x.sampai && (!/^\d{4}-\d{2}-\d{2}$/.test(x.sampai) || Number.isNaN(Date.parse(x.sampai)) || x.sampai < hariIniWita())) return gagal(400, "Tanggal akhirnya sudah lewat atau tidak benar.");
    const [b] = await dariBarang().where(eq(item.no, x.itemNo)).limit(1), isi = b && rasioSatuan(b)[x.satuan.trim().toUpperCase()];
    if (!b || !isi) return gagal(400, "Pilih barang dan satuannya.");
    if (!x.jumlah || x.jumlah <= 0 || x.jumlah * isi > 1e9) return gagal(400, "Jumlahnya harus lebih dari nol.");
    const [r] = await db.insert(stokTahan).values({ itemNo: b.no, jenis: x.jenis as keyof typeof JENIS_TAHAN, jumlah: x.jumlah * isi, alasan: x.alasan.trim(), sampai: x.sampai || null, dibuatOleh: a.id, dibuatNama: a.nama }).returning({ id: stokTahan.id });
    return r;
}
export async function lepasTahan(id: number, alasan: string, a: Aktor): Promise<{ id: number } | Gagal> {
    if (alasan.trim().length < 5) return gagal(400, "Tulis alasannya, minimal 5 huruf.");
    const [r] = await db.update(stokTahan).set({ dilepasNama: a.nama, dilepasAlasan: alasan.trim(), dilepasPada: new Date() }).where(and(eq(stokTahan.id, id), isNull(stokTahan.dilepasPada))).returning({ id: stokTahan.id });
    return r ?? gagal(409, "Sudah dilepas orang lain.", "SUDAH");
}
/** aktif = order ini berhenti mengurangi stok; false = mengurangi lagi. Ordernya sendiri tidak dibatalkan. */
export async function aturLepas(x: { dokumen: string; aktif: boolean; alasan: string }, a: Aktor): Promise<{ dokumen: string } | Gagal> {
    if (x.alasan.trim().length < 5) return gagal(400, "Tulis alasannya, minimal 5 huruf.");
    const s = await alokasiBerjalan(true), d = (x.aktif ? s.alokasi : s.dilepas).find((o) => o.dokumen === x.dokumen);
    if (!d) return gagal(409, x.aktif ? "Order ini sudah tidak mengurangi stok." : "Order ini sudah mengurangi stok lagi.", "SUDAH");
    // Dalam hitungan menit permintaan ini menjadi order dengan nomor lain; pelepasannya tidak akan ikut.
    if (d.jenis === "permintaan") return gagal(409, "Order Sales ini belum masuk Order Masuk. Coba lagi beberapa menit lagi.", "BELUM_MASUK");
    const isi = { nomor: d.nomor, aktif: x.aktif, alasan: x.alasan.trim(), oleh: a.id, nama: a.nama, pada: new Date() };
    await db.insert(stokLepas).values({ dokumen: d.dokumen, ...isi }).onConflictDoUpdate({ target: stokLepas.dokumen, set: isi });
    simpanan = null;
    return { dokumen: d.dokumen };
}

// ---------------------------------------------------------------- barang kurang
export type CatatBaris = { code: string; unit: string; quantity: string; kurang: number; pilihan: string; ganti?: string };
/**
 * Mencatat kekurangan sesudah ordernya terkirim (atau tanpa order bila semua barangnya kosong). `kunci` dibuat layar sekali per isian formulir: kiriman ulang tidak
 * dobel. Order yang hasil kirimnya belum pasti dicatat tanpa nomor, dan kiriman berikutnya dari isian yang sama MENGGANTI catatan itu seluruhnya: isinya bisa sudah
 * berubah, atau tidak ada lagi yang kurang (`baris` kosong). Yang sudah bernomor order atau sudah ditangani petugas tidak pernah diganti, dan tidak dicatat dua kali.
 * ponytail: `kurang` = angka yang dilihat pemakai saat memilih, bukan dihitung ulang di sini, karena ordernya sendiri sudah ikut mengurangi stok. Dibatasi jumlah pesanannya.
 */
export async function catatKurang(x: { kunci: string; orderRef: string; customerNo: string; tanggal: string; baris: CatatBaris[] }, cakupan: Cakupan, a: Aktor): Promise<{ dicatat: number } | Gagal> {
    if (!/^[\w-]{8,80}$/.test(x.kunci) || x.baris.length > 200 || !/^\d{4}-\d{2}-\d{2}$/.test(x.tanggal)) return gagal(400, "Data kekurangan tidak lengkap.");
    const [c] = await db.select({ nama: customer.name, no: customer.customerNo, branchId: customer.branchId }).from(customer).where(eq(customer.customerNo, x.customerNo)).limit(1);
    if (!c || c.branchId === null) return gagal(409, "Toko ini tidak ada di data Accurate.", "TOKO");
    const luar = tolakCabangLain(cakupan, c.branchId, `Pelanggan ${c.no}`);
    if (luar) return { galat: luar };
    const kode = [...new Set(x.baris.flatMap((b) => [b.code, b.ganti ?? ""]))].filter(Boolean);
    const barang = new Map((await dariBarang().where(and(inArray(item.no, kode), eq(item.branchId, c.branchId)))).map((b) => [b.no, { nama: b.nama, rasio: rasioSatuan(b) }]));
    const harga = new Map((await resolvePrices(x.baris.map(({ code, unit }) => ({ code, unit })), { orderDate: x.tanggal, customerNo: c.no, branchId: c.branchId })).filter((h) => hargaSah(h, c.branchId!)).map((h) => [`${h.code}|${h.unit}`, h.price!]));
    const isi: (typeof stokKurang.$inferInsert)[] = [];
    for (const [i, b] of x.baris.entries()) {
        const m = barang.get(b.code), rasio = m?.rasio[b.unit.trim().toUpperCase()], pesan = /^\d{1,9}$/.test(b.quantity) ? Number(b.quantity) * (rasio ?? 0) : 0;
        if (!m || !rasio || !pesan) return gagal(400, `Barang ${b.code} atau satuannya tidak dikenal.`);
        if (!(b.kurang > 0) || b.kurang > pesan) return gagal(400, `Jumlah kurang ${b.code} tidak benar.`);
        if (!pilihanSah(b.pilihan)) return gagal(400, `Pilih penyelesaian untuk ${m.nama}.`);
        if (b.pilihan === "ganti" && (!b.ganti || b.ganti === b.code || !barang.has(b.ganti))) return gagal(400, `Pilih barang pengganti untuk ${m.nama}.`);
        const p = harga.get(`${b.code}|${b.unit}`), status = PILIHAN[b.pilihan].status;
        isi.push({ kunci: x.kunci, baris: i + 1, itemNo: b.code, namaBarang: m.nama, branchId: c.branchId, customerNo: c.no, toko: c.nama, pesan, kurang: b.kurang, harga: p ? p / rasio : null, pilihan: b.pilihan,
            gantiItem: b.pilihan === "ganti" ? b.ganti : null, orderRef: x.orderRef, status, dibuatOleh: a.id, dibuatNama: a.nama, ...(status === "terbuka" ? {} : { ditutupNama: a.nama, ditutupPada: new Date() }) });
    }
    const K = stokKurang, isian = and(eq(K.kunci, x.kunci), eq(K.customerNo, c.no));
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stok_kurang'), hashtext(${x.kunci}))`);
        // Catatan "belum pasti" yang tiba sesudah ordernya pasti tersimpan: sudah terwakili.
        if (!x.orderRef && (await tx.select({ id: K.id }).from(K).where(and(isian, ne(K.orderRef, ""))).limit(1)).length) return { dicatat: 0 };
        await tx.delete(K).where(and(isian, eq(K.orderRef, ""), eq(K.dibuatOleh, a.id), ne(K.status, "dipenuhi"), eq(K.catatan, "")));
        const tetap = await tx.select({ baris: K.baris, itemNo: K.itemNo, pilihan: K.pilihan, pesan: K.pesan }).from(K).where(and(isian, eq(K.orderRef, "")));
        // Nomor baris yang belum pasti dilanjutkan dari catatan yang tetap; yang bernomor order memakai urutannya sendiri supaya kiriman ulang dikenali.
        const awal = x.orderRef ? 0 : Math.max(0, ...tetap.map((t) => t.baris));
        const baru = isi.filter((b) => !tetap.some((t) => t.itemNo === b.itemNo && t.pilihan === b.pilihan && t.pesan === b.pesan)).map((b) => ({ ...b, baris: b.baris + awal }));
        return { dicatat: baru.length ? (await tx.insert(K).values(baru).onConflictDoNothing().returning({ id: K.id })).length : 0 };
    });
}

export type BarisKurang = { id: number; itemNo: string; nama: string; divisi: string; toko: string; pesan: string; kurang: string; pilihan: string; ganti: string | null; status: StatusKurang; oleh: string; pada: string;
    ditutup: string | null; catatan: string; /** Stok yang bisa dipesan sekarang cukup untuk kekurangannya. */ cukup: boolean;
    /** Order utuhnya: masih berjalan, sudah difakturkan, atau tidak diketahui nasibnya. null = yang kurang memang tidak ada di order mana pun, jadi perlu order baru. */ order: "berjalan" | "difakturkan" | "periksa" | null; bisa: string | null; bolehTutup: boolean };
/** Petugas melihat semua divisi; Sales hanya yang ia catat sendiri. */
export async function daftarKurang(terbuka: boolean, petugas: boolean, a: Aktor): Promise<{ rows: BarisKurang[]; peringatan: string | null }> {
    const K = stokKurang, syarat: (SQL | undefined)[] = [terbuka ? eq(K.status, "terbuka") : sql`${K.status} <> 'terbuka' AND ${K.dibuatPada} > now() - interval '30 days'`, petugas ? undefined : eq(K.dibuatOleh, a.id)];
    const rows = await db.select({ k: K, divisi: branch.name }).from(K).leftJoin(branch, eq(branch.id, K.branchId)).where(and(...syarat)).orderBy(terbuka ? asc(K.dibuatPada) : desc(K.ditutupPada)).limit(500);
    const [{ alokasi, faktur }, { barang, peringatan }] = await Promise.all([alokasiBerjalan(), tersedia(rows.flatMap(({ k }) => [k.itemNo, k.gantiItem ?? ""]), { semua: true })]);
    const berjalan = new Set(alokasi.flatMap((a) => [`${a.dokumen}|${a.itemNo}`, `web:${a.asal}|${a.itemNo}`]));
    return { peringatan, rows: rows.map(({ k, divisi }) => {
        const s = barang[k.itemNo], teks = (n: number) => teksStok(n, s?.rasio ?? {});
        const order = !PILIHAN[k.pilihan].utuh ? null : faktur.has(k.orderRef) ? "difakturkan" : berjalan.has(`web:${k.orderRef}|${k.itemNo}`) ? "berjalan" : "periksa";
        return { id: k.id, itemNo: k.itemNo, nama: k.namaBarang, divisi: divisi ?? "", toko: k.toko, pesan: teks(k.pesan), kurang: teks(k.kurang), pilihan: PILIHAN[k.pilihan].label, ganti: k.gantiItem && (barang[k.gantiItem]?.nama ?? k.gantiItem),
            status: k.status, oleh: k.dibuatNama, pada: k.dibuatPada.toISOString(), ditutup: k.ditutupNama, catatan: k.catatan,
            // Order utuh yang masih berjalan sudah ikut mengurangi, jadi cukup bila sisanya tidak minus lagi. Yang sudah lewat masanya, dilepas, atau batal tidak ikut mengurangi.
            cukup: order !== "difakturkan" && s?.bisa != null && s.bisa >= (order === "berjalan" ? 0 : k.kurang), order, bisa: s?.teks ?? null, bolehTutup: k.status === "terbuka" && bolehTutup(a.izin, a.id, k.dibuatOleh) };
    }) };
}
export async function tutupKurang(x: { id: number; status: string; catatan: string }, a: Aktor): Promise<{ id: number } | Gagal> {
    if (x.status !== "dipenuhi" && x.status !== "batal") return gagal(400, "Pilih sudah dipenuhi atau batal.");
    if (x.status === "batal" && x.catatan.trim().length < 5) return gagal(400, "Tulis alasan batalnya, minimal 5 huruf.");
    const [k] = await db.select({ oleh: stokKurang.dibuatOleh }).from(stokKurang).where(eq(stokKurang.id, x.id)).limit(1);
    if (!k || !bolehTutup(a.izin, a.id, k.oleh)) return gagal(403, "Hanya petugas atau Sales yang mencatatnya yang bisa menutup ini.");
    const [r] = await db.update(stokKurang).set({ status: x.status, catatan: x.catatan.trim(), ditutupNama: a.nama, ditutupPada: new Date() }).where(and(eq(stokKurang.id, x.id), eq(stokKurang.status, "terbuka"))).returning({ id: stokKurang.id });
    return r ?? gagal(409, "Sudah ditutup orang lain.", "SUDAH");
}

// ---------------------------------------------------------------- penjualan yang hilang
export type BarisHilang = { itemNo: string; nama: string; divisi: string; hari: number; kini: boolean; perkiraan: string; perkiraanRp: number; catatan: string; catatanRp: number };
/**
 * Perkiraan 30 hari terakhir, bukan nilai pasti (owner Q326, Q1023). Perkiraan = hari kosong x rata-rata terjual per hari selama barangnya ada (90 hari terakhir);
 * catatan = kekurangan yang dibatalkan. Keduanya bisa menceritakan penjualan yang sama, jadi tidak dijumlahkan. Hari kosong baru tercatat sejak fitur ini hidup.
 */
export async function penjualanHilang(): Promise<{ rows: BarisHilang[]; sejak: string | null }> {
    const { rows } = await db.execute(sql`WITH laku AS (SELECT item_no, sum(qty)::float8 q, sum(dpp)::float8 d FROM omzet_barang_hari WHERE tanggal > ${mundur(hariIniWita(), 90)}::date AND qty > 0 GROUP BY 1),
        kosong AS (SELECT item_no, bool_or(selesai IS NULL) kini, sum(extract(epoch FROM coalesce(selesai, now()) - greatest(mulai, now() - interval '90 days')) / 86400)::float8 h90,
            sum(greatest(0, extract(epoch FROM coalesce(selesai, now()) - greatest(mulai, now() - interval '30 days')) / 86400))::float8 h30 FROM stok_kosong WHERE coalesce(selesai, now()) > now() - interval '90 days' GROUP BY 1),
        catat AS (SELECT item_no, sum(kurang)::float8 q, coalesce(sum(kurang * harga), 0)::float8 rp FROM stok_kurang WHERE status = 'batal' AND ditutup_pada > now() - interval '30 days' GROUP BY 1),
        -- Barang yang nyaris selalu kosong dihitung paling sedikit 14 hari ada, supaya satu penjualan besar tidak menjadi rata-rata harian.
        kira AS (SELECT k.item_no, k.h30, k.kini, k.h30 * l.q / greatest(90 - k.h90, 14) q, l.d / l.q harga FROM kosong k JOIN laku l USING (item_no) WHERE k.h30 >= 1)
        SELECT i.no, i.name nama, b.name divisi, i.unit1_name "unit1Name", i.unit2_name "unit2Name", i.unit3_name "unit3Name", i.unit4_name "unit4Name", i.unit5_name "unit5Name", i.ratio2, i.ratio3, i.ratio4, i.ratio5,
            coalesce(x.h30, 0) hari, coalesce(x.kini, false) kini, coalesce(x.q, 0) kq, coalesce(x.q * x.harga, 0) krp, coalesce(c.q, 0) cq, coalesce(c.rp, 0) crp
        FROM kira x FULL JOIN catat c USING (item_no) JOIN item i ON i.no = coalesce(x.item_no, c.item_no) LEFT JOIN branch b ON b.id = i.branch_id ORDER BY greatest(coalesce(x.q * x.harga, 0), coalesce(c.rp, 0)) DESC LIMIT 300`);
    const { rows: [m] } = await db.execute(sql`SELECT min(mulai) t FROM stok_kosong`);
    return { sejak: m?.t ? new Date(m.t as string).toISOString() : null, rows: (rows as (Parameters<typeof rasioSatuan>[0] & Record<string, unknown>)[]).map((r) => {
        const teks = (n: unknown) => (Number(n) > 0 ? teksStok(Math.round(Number(n)), rasioSatuan(r)) : "");
        return { itemNo: String(r.no), nama: String(r.nama), divisi: String(r.divisi ?? ""), hari: Math.floor(Number(r.hari)), kini: r.kini === true, perkiraan: teks(r.kq), perkiraanRp: Math.round(Number(r.krp)), catatan: teks(r.cq), catatanRp: Math.round(Number(r.crp)) };
    }) };
}
