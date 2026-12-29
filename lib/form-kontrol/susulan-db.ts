/*
 * Tujuan: Kunjungan susulan di Postgres (owner 23 Des 2026; Q975, Q978): simpan kiriman ponsel utuh, daftar untuk Sales (kirimannya sendiri) dan SPV
 *   (yang menunggu diperiksa, dibandingkan dengan yang sudah ada di server), dan putusan SPV. Disahkan = kiriman terakhir tiap langkah ditulis lewat
 *   ./tulis.ts dengan jam ponsel; yang lebih baru di server tidak ditimpa. Gagal di tengah = tetap menunggu, hasil per langkah tersimpan, bisa diulang.
 *   Uang: SPV memilih pelunasan Accurate mana yang berasal dari uang ini (pelunasanSusulan); server memeriksanya lagi saat menulis.
 * Caller: app/api/form-kontrol/{susulan,nota}/route.ts, lib/pemulihan/db.ts (jumlah menunggu). Uji: lib/pemulihan/pemulihan-pg.test.ts.
 * Dependensi: ./susulan (murni), ./tulis, ./stok-db, ./nota-db, ./pengganti-db, ./db.
 * Main Functions: simpanSusulan, daftarSusulan, pelunasanSusulan, putuskanSusulan, uangSusulanMenunggu.
 * Side Effects: INSERT/UPDATE kunjungan_susulan; disahkan = tulisan kunjungan + kontrol_audit_log. Membaca faktur dari Accurate; tidak menulis Accurate.
 */
import { and, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { aoControlDaily, jksMaster, kunjunganSusulan, salesProfile, tawaranItemSuper } from "@/db/schema";
import type { GalatOrder } from "@/lib/order-cabang";
import { getAoForDate, getScopeForUser, writeKontrolAudit } from "./db";
import { bacaFakturBayar } from "./nota-db";
import type { NotaDibayar } from "./nota";
import { penggantiAktif } from "./pengganti-db";
import { tambahHari } from "./saran-stok";
import { simpanStokKunjungan } from "./stok-db";
import { gabungLangkah, kurangBukti, langkahAkhir, rencanaSusulan, uangLangkah, type FakturSusulan, type HasilLangkah, type IsianSusulan, type LangkahSusulan, type Nasib,
    type PilihanPelunasan, samaUang } from "./susulan";
import { tulisTelepon } from "./telepon-db";
import { tulisCheckin, tulisCheckout, tulisItemSuper, tulisStatus, type KonteksTulis } from "./tulis";
import { sebabGalat } from "../sebab-galat";

const t = kunjunganSusulan;
type Baris = typeof t.$inferSelect;
type Tolak = { galat: GalatOrder };
const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });
/** Putusan yang sedang dijalankan mengunci barisnya selama ini. ponytail: proses mati di tengah = bisa diulang sesudah 5 menit. */
const KLAIM_MS = 5 * 60_000;
const tidakDikerjakan = (kini: Date) => or(isNull(t.dikerjakanPada), lt(t.dikerjakanPada, new Date(kini.getTime() - KLAIM_MS)));

/**
 * Kirim ulang `id` yang sama (jawaban tidak pasti) = baris yang sama; id milik orang lain ditolak. Kunjungan yang sama dari pengirim yang sama yang masih
 * menunggu = langkahnya digabung ke baris itu, supaya koreksi Sales tidak terpisah dari isian pertamanya.
 */
export async function simpanSusulan(isi: IsianSusulan, oleh: { id: string; nama: string }, lokasiBebas = false): Promise<Tolak | { id: string; baru: boolean }> {
    const kini = new Date();
    return db.transaction(async (tx) => {
        const [lama] = await tx.select({ oleh: t.dibuatOleh, sales: t.salesCode, toko: t.custCode, tanggal: t.tanggal }).from(t).where(eq(t.id, isi.id));
        if (lama) return lama.oleh === oleh.id && lama.sales === isi.salesCode && lama.toko === isi.custCode && lama.tanggal === isi.date ? { id: isi.id, baru: false }
            : tolak(409, "ID_DIPAKAI", "Kiriman ini tidak terbaca. Muat ulang layar lalu coba lagi.");
        const [sama] = await tx.select().from(t).where(and(eq(t.salesCode, isi.salesCode), eq(t.custCode, isi.custCode), eq(t.principle, isi.principle), eq(t.tanggal, isi.date),
            eq(t.dibuatOleh, oleh.id), eq(t.status, "menunggu"), tidakDikerjakan(kini))).orderBy(t.diterimaPada).limit(1).for("update");
        const langkah = sama ? gabungLangkah(sama.langkah, isi.langkah) : isi.langkah;
        if (sama && langkah.length <= 30) {
            const jam = [sama.kejadianPada, isi.kejadianPada].flatMap((x) => (x ? [x.getTime()] : []));
            if (langkah.length > sama.langkah.length) await tx.update(t).set({ langkah, diterimaPada: kini, kejadianPada: jam.length ? new Date(Math.min(...jam)) : null,
                // `hasil` percobaan lama tetap: uang yang sudah tertulis harus tetap diketahui. Koreksi punya jam sendiri, jadi tidak dianggap selesai.
                lokasiBebas: sama.lokasiBebas || lokasiBebas }).where(eq(t.id, sama.id));
            return { id: sama.id, baru: false };
        }
        const [toko] = await tx.select({ nama: jksMaster.custName }).from(jksMaster).where(eq(jksMaster.custCode, isi.custCode)).limit(1);
        await tx.insert(t).values({ id: isi.id, salesCode: isi.salesCode, custCode: isi.custCode, custName: toko?.nama ?? isi.custCode, principle: isi.principle, tanggal: isi.date, langkah: isi.langkah,
            sebab: isi.sebab, kejadianPada: isi.kejadianPada, diterimaPada: kini, dibuatOleh: oleh.id, dibuatNama: oleh.nama, lokasiBebas }).onConflictDoNothing({ target: t.id });
        return { id: isi.id, baru: true };
    });
}

/** `keadaan` = nasib langkah yang berlaku; "diganti" = ada kiriman sesudahnya untuk langkah yang sama. */
export type LangkahTampil = LangkahSusulan & { keadaan: Nasib | "diganti" };
export type BarisSusulan = {
    id: string; salesCode: string; salesName: string; custCode: string; custName: string; principle: string; tanggal: string; sebab: string; status: string;
    kejadianPada: string | null; diterimaPada: string; dibuatOleh: string; dibuatNama: string; catatan: string | null; diputusNama: string | null; diputusPada: string | null; hasil: HasilLangkah[] | null;
    langkah: LangkahTampil[];
    /** Uang yang akan dicatat bila disahkan (kiriman terakhir) per nota; kosong bila sudah ditulis atau tidak ada. */
    uang: { fakturId: number; nomor: string; nominal: number }[];
    /** Nominal tertagih kunjungan ini yang sekarang ada di server; null = belum ada. */
    uangServer: number | null;
    /** Bukti kehadiran yang kurang: SPV wajib menulis alasan. */
    kurang: string[];
};
const notaLangkah = (l: Pick<LangkahSusulan, "jalur" | "body"> | undefined) => (l && uangLangkah(l) > 0 ? (l.body.tagihan as { nota?: NotaDibayar[] }).nota ?? [] : [])
    .flatMap((n) => (Number.isSafeInteger(Number(n?.fakturId)) ? [{ fakturId: Number(n.fakturId), nomor: String(n.nomor ?? ""), nominal: Number(n.nominal) }] : []));
/** Nota yang uangnya masih akan ditulis saat disahkan. */
const uangRencana = (rencana: ReturnType<typeof rencanaSusulan>) => notaLangkah(rencana.find((l) => l.jalur === "ao-control" && l.selesai !== "tersimpan" && (l.nasib === "baru" || l.nasib === "ganti" || l.nasib === "uang_saja")));
/** Kapan penawaran item super kunjungan-kunjungan ini terakhir disimpan di server. */
const tawaranPada = (sales: string[], tanggal: string[]) => db.select({ salesCode: tawaranItemSuper.salesCode, custCode: tawaranItemSuper.custCode, principle: tawaranItemSuper.principle, tanggal: tawaranItemSuper.tanggal,
    pada: sql`max(${tawaranItemSuper.diperbaruiPada})`.mapWith(tawaranItemSuper.diperbaruiPada) }).from(tawaranItemSuper).where(and(inArray(tawaranItemSuper.salesCode, sales), inArray(tawaranItemSuper.tanggal, tanggal)))
    .groupBy(tawaranItemSuper.salesCode, tawaranItemSuper.custCode, tawaranItemSuper.principle, tawaranItemSuper.tanggal);
const aoKunjungan = async (r: Baris) => {
    const [ao, tawaran] = await Promise.all([getAoForDate(r.salesCode, r.principle, r.tanggal), tawaranPada([r.salesCode], [r.tanggal])]), milik = (x: { custCode: string; principle: string }) => x.custCode === r.custCode && x.principle === r.principle;
    const a = ao.find(milik);
    return a && { ...a, itemSuperPada: tawaran.find(milik)?.pada ?? null };
};

/** Yang menunggu (semua) + yang diputus 14 hari terakhir. `kode` null = semua Sales; `oleh` = hanya kiriman akun ini (layar Sales). */
export async function daftarSusulan(kode: string[] | null, hariIni: string, oleh?: string): Promise<BarisSusulan[]> {
    if (!oleh && kode?.length === 0) return [];
    const rows = await db.select().from(t).where(and(oleh ? eq(t.dibuatOleh, oleh) : kode === null ? undefined : inArray(t.salesCode, kode),
        sql`(${t.status} = 'menunggu' OR ${t.diputusPada} >= ${tambahHari(hariIni, -14)}::date)`)).orderBy(sql`(${t.status} = 'menunggu') DESC`, t.tanggal, desc(t.diterimaPada)).limit(200);
    if (rows.length === 0) return [];
    const sales = [...new Set(rows.map((r) => r.salesCode))];
    const nama = new Map((await db.select({ k: salesProfile.salesCode, n: salesProfile.salesName }).from(salesProfile).where(inArray(salesProfile.salesCode, sales))).map((x) => [x.k, x.n]));
    const ao = await db.select({ salesCode: aoControlDaily.salesCode, custCode: aoControlDaily.custCode, principle: aoControlDaily.principle, date: aoControlDaily.date, status: aoControlDaily.status,
        checkinAt: aoControlDaily.checkinAt, checkoutAt: aoControlDaily.checkoutAt, stokDicatatPada: aoControlDaily.stokDicatatPada, updatedAt: aoControlDaily.updatedAt, tagihStatus: aoControlDaily.tagihStatus,
        tagihNominal: aoControlDaily.tagihNominal, tagihNota: aoControlDaily.tagihNota }).from(aoControlDaily)
        .where(and(inArray(aoControlDaily.salesCode, sales), inArray(aoControlDaily.date, [...new Set(rows.map((r) => r.tanggal))])));
    const kunci = (x: { salesCode: string; custCode: string; principle: string }, d: string) => `${x.salesCode}|${x.custCode}|${x.principle}|${d}`;
    const tawaran = new Map((await tawaranPada(sales, [...new Set(rows.map((r) => r.tanggal))])).map((x) => [kunci(x, x.tanggal), x.pada]));
    const aoPer = new Map(ao.map((a) => [kunci(a, a.date), { ...a, itemSuperPada: tawaran.get(kunci(a, a.date)) ?? null }]));
    return rows.map((r) => {
        const a = aoPer.get(kunci(r, r.tanggal)), menunggu = r.status === "menunggu", rencana = rencanaSusulan(r, a);
        return { id: r.id, salesCode: r.salesCode, salesName: nama.get(r.salesCode) ?? r.salesCode, custCode: r.custCode, custName: r.custName, principle: r.principle, tanggal: r.tanggal, sebab: r.sebab,
            status: r.status, kejadianPada: r.kejadianPada?.toISOString() ?? null, diterimaPada: r.diterimaPada.toISOString(), dibuatOleh: r.dibuatOleh, dibuatNama: r.dibuatNama, catatan: r.catatan, diputusNama: r.diputusNama,
            diputusPada: r.diputusPada?.toISOString() ?? null, hasil: r.hasil, langkah: r.langkah.map((l, i) => ({ ...l, keadaan: rencana.find((x) => x.ke === i)?.nasib ?? "diganti" as const })),
            uang: menunggu ? uangRencana(rencana) : [], uangServer: menunggu && a?.tagihStatus === "tertagih" ? Number(a.tagihNominal ?? 0) : null, kurang: menunggu ? kurangBukti(rencana, r) : [] };
    });
}

type Pemeriksa = { kode: string[] | null; oleh: { id: string; nama: string } };
/** Baris yang boleh diputus akun ini: dalam cakupan, masih menunggu, dan bukan kirimannya sendiri. */
async function barisDiperiksa(id: string, o: Pemeriksa): Promise<Tolak | { r: Baris }> {
    const [r] = await db.select().from(t).where(eq(t.id, id));
    if (!r || (o.kode !== null && !o.kode.includes(r.salesCode))) return tolak(404, "SUSULAN_TIDAK_ADA", "Kunjungan susulan tidak ditemukan.");
    if (r.status !== "menunggu") return tolak(409, "SUDAH_DIPUTUS", "Kunjungan ini sudah diputuskan. Muat ulang daftar.");
    return r.dibuatOleh === o.oleh.id ? tolak(409, "PEMERIKSA_SAMA", "Kunjungan ini kiriman Anda sendiri. Pemeriksanya harus orang lain.") : { r };
}
/** Pelunasan yang sudah diakui kunjungan susulan lain -> "TOKO 2026-12-22". */
async function pelunasanDiakui(kunci: string[], kecuali: string): Promise<Map<string, string>> {
    if (!kunci.length) return new Map();
    const rows = await db.select({ toko: t.custName, tanggal: t.tanggal, hasil: t.hasil }).from(t).where(and(ne(t.id, kecuali),
        or(...kunci.map((k) => sql`${t.hasil} @> ${JSON.stringify([{ ditulis: { pelunasan: [k] } }])}::jsonb`))));
    return new Map(rows.flatMap((r) => (r.hasil ?? []).flatMap((h) => (h.ditulis?.pelunasan ?? []).map((k) => [k, `${r.toko} ${r.tanggal}`] as const))));
}
/** Pelunasan sejak hari kunjungan untuk nota yang uangnya akan dicatat, langsung dari Accurate: SPV menandai mana yang berasal dari uang ini. */
export async function pelunasanSusulan(id: string, o: Pemeriksa): Promise<Tolak | { faktur: FakturSusulan[] }> {
    const h = await barisDiperiksa(id, o);
    if ("galat" in h) return h;
    const { r } = h, uang = uangRencana(rencanaSusulan(r, await aoKunjungan(r)));
    try {
        const faktur = await bacaFakturBayar({ custCode: r.custCode, principle: r.principle, sejak: r.tanggal, fakturId: uang.map((n) => n.fakturId) });
        const dipakai = await pelunasanDiakui(faktur.flatMap((f) => f.pelunasan.map((x) => x.kunci)), r.id);
        return { faktur: faktur.map((f) => ({ fakturId: f.id, nomor: f.nomor, sisa: f.sisa, pelunasan: f.pelunasan.map((x) => (dipakai.has(x.kunci) ? { ...x, dipakai: dipakai.get(x.kunci) } : x)),
            nominal: uang.find((n) => n.fakturId === f.id)?.nominal ?? 0 })) };
    } catch {
        return tolak(503, "NOTA_TIDAK_TERBACA", "Pelunasan nota ini tidak terbaca dari Accurate. Coba lagi sebentar.");
    }
}

/** `versi` = diterimaPada baris yang dilihat SPV; kiriman yang bertambah sesudah itu harus dibaca dulu. `pelunasan` = pilihan SPV atas pelunasanSusulan. */
export type PutusanSusulan = { id: string; putusan: "disahkan" | "ditolak"; versi: string; catatan: string | null; tanpaTagih?: boolean; pelunasan?: PilihanPelunasan | null };
type HasilPutusan = Tolak | { id: string; status: string; hasil: HasilLangkah[] };
/**
 * SPV/SM/Admin dalam cakupan (`kode`, null = semua). Pemeriksa bukan pengirim. Baris dikunci selama putusan dijalankan, jadi sahkan dan tolak dari dua
 * orang tidak bisa berjalan bersamaan. `tanpaTagih` = kunjungan disahkan tanpa uangnya (alasan wajib); uangnya tetap tercatat di kiriman untuk ditelusuri
 * bersama Kasir dan Incaso.
 */
export async function putuskanSusulan(p: PutusanSusulan, o: Pemeriksa & { hariIni: string; cookie: string | null }): Promise<HasilPutusan> {
    const h = await barisDiperiksa(p.id, o);
    if ("galat" in h) return h;
    const klaim = new Date();
    const [r] = await db.update(t).set({ dikerjakanPada: klaim }).where(and(eq(t.id, p.id), eq(t.status, "menunggu"), tidakDikerjakan(klaim))).returning();
    if (!r) return tolak(409, "SEDANG_DIPROSES", "Kunjungan ini sedang atau baru saja diputuskan orang lain. Muat ulang daftar.");
    try {
        if (r.diterimaPada.toISOString() !== p.versi) return tolak(409, "SUSULAN_BERUBAH", "Sales menambah langkah sesudah Anda membuka daftar. Muat ulang, periksa lagi, lalu putuskan.");
        return await jalankanPutusan(r, p, o);
    } finally {
        await db.update(t).set({ dikerjakanPada: null }).where(and(eq(t.id, r.id), eq(t.dikerjakanPada, klaim)));
    }
}

async function jalankanPutusan(r: Baris, p: PutusanSusulan, o: Pemeriksa & { hariIni: string; cookie: string | null }): Promise<HasilPutusan> {
    const catatan = p.catatan?.trim() || null, beralasan = (catatan ?? "").length >= 5;
    if ((p.putusan === "ditolak" || p.tanpaTagih) && !beralasan) return tolak(400, "ALASAN_KOSONG", "Tulis alasannya (minimal 5 huruf).");
    const selesai = async (status: "disahkan" | "ditolak", hasil: HasilLangkah[]): Promise<HasilPutusan> => {
        const kena = await db.update(t).set({ status, hasil, catatan, diputusOleh: o.oleh.id, diputusNama: o.oleh.nama, diputusPada: new Date() })
            .where(and(eq(t.id, r.id), eq(t.status, "menunggu"), eq(t.dikerjakanPada, r.dikerjakanPada!))).returning({ id: t.id });
        if (!kena.length) return tolak(409, "SUDAH_DIPUTUS", "Kunjungan ini baru saja diputuskan orang lain. Muat ulang daftar.");
        await writeKontrolAudit("susulan", r.id, status, o.oleh.id, o.oleh.nama, { salesCode: r.salesCode, custCode: r.custCode, principle: r.principle, tanggal: r.tanggal, hasil, catatan, tanpaTagih: Boolean(p.tanpaTagih),
            pelunasan: p.pelunasan?.milik ?? [] });
        return { id: r.id, status, hasil };
    };
    if (p.putusan === "ditolak") {
        // Uangnya sudah tercatat pada percobaan sebelumnya: menolak tidak menghapusnya, jadi harus diselesaikan, bukan ditolak.
        return r.hasil?.some((x) => (x.ditulis?.uang ?? 0) > 0)
            ? tolak(409, "UANG_TERCATAT", "Uang kunjungan ini sudah tercatat pada percobaan sebelumnya, jadi tidak bisa ditolak. Tekan Setujui untuk menyelesaikan sisanya.") : selesai("ditolak", r.hasil ?? []);
    }

    const kunci = { salesCode: r.salesCode, custCode: r.custCode, principle: r.principle, date: r.tanggal };
    const ao = await aoKunjungan(r), rencana = rencanaSusulan(r, ao), kurang = kurangBukti(rencana, r);
    if (kurang.length && !beralasan) return tolak(400, "ALASAN_KOSONG", `Bukti kurang: ${kurang.join(", ")}. Tulis alasan Anda tetap menyetujuinya (minimal 5 huruf).`);
    const profil = await getScopeForUser(r.dibuatOleh);
    const susulan = { diterima: r.diterimaPada, pelunasan: p.pelunasan ?? null };
    const c: KonteksTulis = { petugas: { id: r.dibuatOleh, nama: r.dibuatNama }, hariIni: o.hariIni, pemilik: false, susulan, lokasiBebas: r.lokasiBebas,
        // Saat kunjungan terjadi, bukan sekarang: pengganti sementara tidak mencatat uang (Q1113).
        menggantikan: (await penggantiAktif(r.dibuatOleh, r.tanggal)).some((g) => g.salesCode === r.salesCode),
        wajah: profil ? { acuanSales: profil.salesCode, cookie: o.cookie } : undefined };
    const hasil: HasilLangkah[] = [];
    const simpanHasil = (isi: HasilLangkah[]) => db.update(t).set({ hasil: isi }).where(and(eq(t.id, r.id), eq(t.status, "menunggu")));
    let berhenti = false;
    for (const l of rencana) {
        const dulu = r.hasil?.find((x) => x.jalur === l.jalur);
        const catat = (x: HasilLangkah["hasil"], pesan?: string, ditulis = dulu?.ditulis) =>
            hasil.push({ jalur: l.jalur, hasil: x, pada: l.dibuatPada, ...(pesan ? { pesan } : {}), ...(x === "gagal" ? { nasib: l.nasib } : {}), ...(ditulis ? { ditulis } : {}) });
        const tanpa = Boolean(p.tanpaTagih) && (uangLangkah(l) > 0 || l.nasib === "beda_uang");
        // Sudah ditulis pada percobaan sebelumnya. Yang waktu itu disahkan tanpa uang boleh dilengkapi uangnya sekarang.
        if (l.selesai && (l.selesai === "tersimpan" || tanpa || uangLangkah(l) === 0)) { catat(l.selesai); continue; }
        if (berhenti) { catat("gagal", "Menunggu langkah sebelumnya."); continue; }
        if (l.nasib === "sudah_ada") { catat("sudah_ada"); continue; }
        if (tanpa && (l.nasib === "beda_uang" || l.nasib === "uang_saja")) { catat("tanpa_tagih"); continue; }
        if (l.nasib === "beda_uang") {
            catat("gagal", `Server sudah mencatat uang ${rp(Number(ao?.tagihNominal ?? 0))} untuk kunjungan ini, kiriman ini ${uangLangkah(l) > 0 ? rp(uangLangkah(l)) : "tidak tertagih"}. Cocokkan dengan Kasir, lalu tekan Setujui tanpa uang`);
            berhenti = true;
            continue;
        }
        const hanyaTagih = l.nasib === "uang_saja" && ao !== undefined;
        const body: Record<string, unknown> & typeof kunci = hanyaTagih ? { tagihan: l.body.tagihan, status: ao.status, noOrderReasonCode: ao.noOrderReasonCode, noOrderNote: ao.noOrderNote, ...kunci } : { ...l.body, ...kunci };
        if (tanpa) delete body.tagihan;
        const uang = uangLangkah(l);
        // Centang pelunasan hanya melekat pada langkah yang uangnya tertulis; check-in atau stok yang berhasil tidak mengakui pelunasan apa pun.
        const ditulis = { ...(tanpa ? { uang: 0, ...dulu?.ditulis } : { uang, ...(uang > 0 && p.pelunasan ? { pelunasan: p.pelunasan.milik } : {}) }), pada: l.dibuatPada };
        try {
            const h: Tolak | object = l.jalur === "checkin" ? await tulisCheckin(body, c) : l.jalur === "checkout" ? await tulisCheckout(body, c) : l.jalur === "tawaran" ? await tulisItemSuper(body, c) : l.jalur === "telepon" ? await tulisTelepon(body, c)
                : l.jalur === "ao-control" ? await tulisStatus(body, { ...c, susulan: { ...susulan, hanyaTagih } }, o.oleh) : await tulisStok(l, kunci, r.dibuatOleh, o.hariIni);
            if ("galat" in h) { catat("gagal", (h as Tolak).galat.error.replace(/\.$/, "")); berhenti = true; continue; }
            const asing = (h as { dilewati?: string[] }).dilewati ?? [];
            catat(tanpa ? "tanpa_tagih" : "tersimpan", asing.length ? `${asing.length} barang ${l.jalur === "tawaran" ? "bukan lagi item super toko ini, jawabannya" : "tidak ada di riwayat toko, stoknya"} tidak dicatat: ${asing.slice(0, 5).join(", ")}${asing.length > 5 ? ", …" : ""}` : undefined, ditulis);
        } catch (e) {
            // Galat bisa muncul SESUDAH uangnya tertulis (mis. jejak audit gagal): bila server kini memuat uang kiriman ini, itu tulisan baris ini.
            console.error("Kunjungan susulan: langkah gagal ditulis", l.jalur, sebabGalat(e));
            const kini = uang > 0 && !tanpa ? await aoKunjungan(r).catch(() => undefined) : undefined;
            catat("gagal", "Server bermasalah saat menyimpan langkah ini. Tekan Setujui lagi sebentar lagi", kini && samaUang(l, kini) ? ditulis : dulu?.ditulis);
            berhenti = true;
        }
        // Dicatat sesudah tiap langkah: bila proses mati di tengah, percobaan berikutnya tahu apa yang sudah tertulis.
        await simpanHasil([...hasil, ...(r.hasil ?? []).filter((x) => !hasil.some((y) => y.jalur === x.jalur))]);
    }
    if (!berhenti) return selesai("disahkan", hasil);
    // Server sesudah percobaan ini = patokan "tidak berubah lagi" untuk percobaan berikutnya (rencanaSusulan).
    const lanjut = (await aoKunjungan(r))?.updatedAt.toISOString();
    const simpan = hasil.map((x) => (lanjut ? { ...x, lanjut } : x));
    await simpanHasil(simpan);
    return { id: r.id, status: "menunggu", hasil: simpan };
}
const rp = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;

/** Uang per faktur di kunjungan susulan toko ini yang belum diperiksa SPV: penanda di daftar nota (bukan pengurang dasar tagih, belum disahkan). */
export async function uangSusulanMenunggu(custCode: string, principle: string): Promise<Record<number, number>> {
    const rows = await db.select({ langkah: t.langkah, hasil: t.hasil }).from(t).where(and(eq(t.custCode, custCode), eq(t.principle, principle), eq(t.status, "menunggu")));
    const per: Record<number, number> = {};
    for (const r of rows) {
        const l = langkahAkhir(r.langkah).find((x) => x.jalur === "ao-control");
        if (r.hasil?.some((h) => h.jalur === "ao-control" && h.hasil === "tersimpan" && h.pada === l?.dibuatPada)) continue;
        for (const n of notaLangkah(l)) per[n.fakturId] = (per[n.fakturId] ?? 0) + n.nominal;
    }
    return per;
}

/** Stok dari ponsel; hanya barang yang tidak ada di riwayat toko yang dilewati, dan kodenya ditulis di hasil langkah untuk SPV. */
function tulisStok(l: LangkahSusulan, k: { salesCode: string; custCode: string; principle: string; date: string }, oleh: string, hariIni: string) {
    const isi = new Map((Array.isArray(l.body.stok) ? l.body.stok as { kode?: unknown; stok?: unknown }[] : []).flatMap((x) =>
        typeof x?.kode === "string" && typeof x.stok === "number" && Number.isInteger(x.stok) && x.stok >= 0 && x.stok <= 10_000_000 ? [[x.kode, x.stok] as const] : []));
    return simpanStokKunjungan({ ...k, isi, lewat: typeof l.body.lewat === "string" ? l.body.lewat : null, oleh, lewatiAsing: true, penulis: { pemilik: false, hariIni } });
}
