/*
 * Tujuan: Hitung stok (owner Q167, Q171-Q173): daftar yang disarankan beserta alasannya, hitungan tanpa melihat stok, hitung ulang oleh orang lain, sebab selisih, persetujuan, dan nomor
 *   penyesuaian Accurate yang dicocokkan dengan dokumennya. Transaksi boleh berjalan selama menghitung: stok dibaca saat mulai dan saat menyimpan.
 * Caller: app/api/gudang, app/api/webhook/accurate/route.ts (segarkanPenyesuaian). Uji: ./gudang-pg.test.ts. Dependensi: ./aturan, ./cermin, ./db.
 * Main Functions: buatHitung, daftarHitung, rinciHitung, mulaiHitung, simpanHitungan, jelaskanSelisih, ulangiHitung, setujuiSelisih, catatPenyesuaian, segarkanPenyesuaian, selesaikanHitung.
 * Side Effects: tulis gudang_hitung(_barang, _catat), gudang_isi, gudang_masalah (penyesuaian), kontrol_audit_log; HTTP GET Accurate. Tidak menulis ke Accurate.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { gudangHitung, gudangHitungBarang as HB, gudangHitungCatat, gudangIsi, gudangMasalah, gudangRak } from "@/db/schema";
import { db } from "@/lib/db";
import type { Obj } from "@/lib/accurate-baca";
import { fetchAccurate, type AccurateCredentials } from "@/lib/sync";
import { MAKS, bulat, hitungTerbuka, id as uuid, nilaiHitung, susut, teks, uraiHitung, type RincianHitung, type StatusBarangHitung } from "./aturan";
import { kunciBarang, type Tx } from "./cermin";
import { barangDokumen, baris, daftarGudang, dokumenAccurate, isiSama, jejak, koreksiStok, muatBarang, rakSah, stokKini, SUDAH_ADA, teksJumlah, tolak, type Aktor, type Tolak } from "./db";

export async function buatHitung(v: { id?: unknown; gudang?: unknown; nama?: unknown; barang?: unknown }, a: Aktor): Promise<Tolak | { id: string }> {
    const isi = { id: uuid(v.id), gudang: teks(v.gudang, 60), nama: teks(v.nama, 120) }, barang = new Map((Array.isArray(v.barang) ? v.barang : []).map((b: Obj) => [teks(b?.itemNo, 60), teks(b?.dasar, 200) || "Dipilih Kepala Gudang"]));
    if (!isi.id || !(await daftarGudang()).includes(isi.gudang)) return tolak(400, "Isian tidak terbaca. Muat ulang layar.");
    if (isi.nama.length < 3) return tolak(400, "Beri nama hitungannya, misalnya rak atau divisinya.");
    if (!barang.size || barang.size > MAKS.hitung) return tolak(400, `Pilih 1 sampai ${MAKS.hitung} barang.`);
    if ((await muatBarang([...barang.keys()])).size !== barang.size) return tolak(400, "Ada barang yang tidak ditemukan. Muat ulang layar.");
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gudang_hitung'), hashtext(${isi.gudang}::text))`);
        const [ada] = await tx.select().from(gudangHitung).where(eq(gudangHitung.id, isi.id));
        if (ada) {
            const lama = (await tx.select({ no: HB.itemNo }).from(HB).where(eq(HB.hitungId, isi.id))).map((b) => b.no);
            return isiSama(ada, isi) && lama.length === barang.size && lama.every((no) => barang.has(no)) ? { id: isi.id } : SUDAH_ADA;
        }
        const sedang = await baris<{ no: string; nama: string }>(sql`SELECT b.item_no AS no, h.nama FROM gudang_hitung_barang b JOIN gudang_hitung h ON h.id = b.hitung_id WHERE h.gudang = ${isi.gudang} AND h.status = 'berjalan' AND b.status IN ('belum', 'ulang', 'beda', 'dijelaskan', 'disetujui')
            AND b.item_no = ANY(${sql.param([...barang.keys()])}::text[]) ORDER BY 1`, tx);
        if (sedang.length) return tolak(409, `${sedang.length} barang masih dihitung di "${sedang[0].nama}" (${sedang.slice(0, 3).map((s) => s.no).join(", ")}). Keluarkan dari daftar ini.`);
        await tx.insert(gudangHitung).values({ ...isi, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: new Date() });
        await tx.insert(HB).values([...barang].map(([itemNo, dasar]) => ({ hitungId: isi.id, itemNo, dasar })));
        await jejak(tx, "hitung", isi.id, "buat", a, { gudang: isi.gudang, nama: isi.nama, barang: barang.size });
        return { id: isi.id };
    });
}
export type BarisHitung = { id: string; nama: string; status: "berjalan" | "selesai"; dibuat: string; oleh: string; barang: number; belum: number; ulang: number; beda: number; dijelaskan: number; disetujui: number };
export const daftarHitung = (gudang: string) => baris<BarisHitung>(sql`SELECT h.id, h.nama, h.status, (h.dibuat_pada AT TIME ZONE 'Asia/Makassar')::date::text AS dibuat, h.dibuat_nama AS oleh, count(*)::int AS barang, ${sql.join((["belum", "ulang", "beda", "dijelaskan", "disetujui"] as const).map((s) => sql`(count(*) FILTER (WHERE b.status = ${s}))::int AS ${sql.identifier(s)}`), sql`, `)}
    FROM gudang_hitung h JOIN gudang_hitung_barang b ON b.hitung_id = h.id WHERE h.gudang = ${gudang} GROUP BY h.id ORDER BY (h.status = 'berjalan') DESC, h.dibuat_pada DESC LIMIT 100`);

export type BarangHitung = { itemNo: string; nama: string; divisi: string; rasio: Record<string, number>; dasar: string; status: StatusBarangHitung; putaran: number; /** Penghitung terakhir; ia tidak boleh mengulangnya sendiri. */ terakhir: string | null; terakhirSaya: boolean; sedang: string | null; rak: string[]; letak: { rakId: string | null; kedaluwarsa: string | null; batch: string }[];
    sebab: string | null; sebabNama: string | null; setujuNama: string | null; dokumen: string | null; /** Hanya sesudah hitungannya final, untuk yang boleh melihat stok. */ angka: { selisih: string; hitungan: { oleh: string; jumlah: string; disiapkan: string; seharusnya: string }[] } | null; bolehSetuju: boolean };
export type RinciHitung = { h: typeof gudangHitung.$inferSelect; rows: BarangHitung[] };
export async function rinciHitung(idHitung: string, a: Aktor): Promise<Tolak | RinciHitung> {
    const [h] = await db.select().from(gudangHitung).where(eq(gudangHitung.id, idHitung));
    if (!h) return tolak(404, "Hitungan ini tidak ditemukan.");
    const isi = await db.select().from(HB).where(eq(HB.hitungId, idHitung)), kode = isi.map((b) => b.itemNo);
    const [catat, barang, lot] = await Promise.all([db.select().from(gudangHitungCatat).where(eq(gudangHitungCatat.hitungId, idHitung)).orderBy(asc(gudangHitungCatat.putaran)), muatBarang(kode),
        db.select({ itemNo: gudangIsi.itemNo, rakId: gudangIsi.rakId, rak: gudangRak.kode, kedaluwarsa: gudangIsi.kedaluwarsa, batch: gudangIsi.batch }).from(gudangIsi).leftJoin(gudangRak, eq(gudangRak.id, gudangIsi.rakId)).where(and(eq(gudangIsi.gudang, h.gudang), eq(gudangIsi.tutup, false), inArray(gudangIsi.itemNo, kode)))]);
    const rows = isi.map((b): BarangHitung => {
        const m = barang.get(b.itemNo), c = catat.filter((x) => x.itemNo === b.itemNo), akhir = c[c.length - 1], l = lot.filter((x) => x.itemNo === b.itemNo), n = (x: number) => teksJumlah(x, m)!;
        const letak = [...new Map(l.map((x) => [`${x.rakId}|${x.kedaluwarsa}|${x.batch}`, { rakId: x.rakId, kedaluwarsa: x.kedaluwarsa, batch: x.batch }])).values()];
        return {
            itemNo: b.itemNo, nama: m?.nama ?? b.itemNo, divisi: m?.divisi ?? "", rasio: m?.rasio ?? {}, dasar: b.dasar, status: b.status, putaran: c.length, terakhir: akhir?.olehNama ?? null, terakhirSaya: akhir?.olehId === a.id, sedang: b.mulaiNama, letak,
            rak: [...new Set(l.flatMap((x) => (x.rak ? [x.rak] : [])))].sort(), sebab: b.sebab, sebabNama: b.sebabNama, setujuNama: b.setujuNama, dokumen: b.dokumen,
            angka: a.angka && c.length && !["belum", "ulang"].includes(b.status) ? { selisih: b.selisih ? (b.selisih > 0 ? "Lebih " : "Kurang ") + n(Math.abs(b.selisih)) : "Tidak ada selisih", hitungan: c.map((x) => ({ oleh: x.olehNama, jumlah: n(x.jumlah), disiapkan: x.disiapkan ? n(x.disiapkan) : "", seharusnya: n(x.stok) })) } : null,
            bolehSetuju: a.setuju && b.status === "dijelaskan" && b.sebabId !== a.id && !c.some((x) => x.olehId === a.id),
        };
    });
    const urut: StatusBarangHitung[] = ["ulang", "belum", "beda", "dijelaskan", "disetujui", "tercatat", "cocok", "dilewati"];
    return { h, rows: rows.sort((x, y) => urut.indexOf(x.status) - urut.indexOf(y.status) || (x.rak[0] ?? "~").localeCompare(y.rak[0] ?? "~") || x.nama.localeCompare(y.nama)) };
}

const ambilBaris = async (tx: Tx, idHitung: string, itemNo: string) => {
    const [h] = await tx.select().from(gudangHitung).where(eq(gudangHitung.id, idHitung));
    if (h) await kunciBarang(tx, h.gudang, itemNo);
    const [b] = h ? await tx.select().from(HB).where(and(eq(HB.hitungId, idHitung), eq(HB.itemNo, itemNo))).for("update") : [];
    return h && b ? { h, b } : null;
};
const kunciBaris = (idHitung: string, itemNo: string) => and(eq(HB.hitungId, idHitung), eq(HB.itemNo, itemNo));
const TIDAK_ADA = tolak(404, "Barang ini tidak ada di hitungan itu.");
const BOLEH_HITUNG: readonly StatusBarangHitung[] = ["belum", "ulang"];
async function bolehMenghitung(tx: Pick<Tx, "select">, b: typeof HB.$inferSelect, a: Aktor): Promise<Tolak | (typeof gudangHitungCatat.$inferSelect)[]> {
    if (!BOLEH_HITUNG.includes(b.status)) return tolak(409, "Barang ini sudah selesai dihitung. Muat ulang layar.");
    const c = await tx.select().from(gudangHitungCatat).where(and(eq(gudangHitungCatat.hitungId, b.hitungId), eq(gudangHitungCatat.itemNo, b.itemNo))).orderBy(asc(gudangHitungCatat.putaran));
    return c.at(-1)?.olehId === a.id ? tolak(403, "Barang ini perlu dihitung ulang oleh orang lain.") : c;
}
/** Dipanggil saat isian hitungan dibuka: stok saat itu menjadi patokan bila ada transaksi di tengah hitungan (Q172). */
export async function mulaiHitung(idHitung: string, itemNo: string, a: Aktor): Promise<Tolak | { mulai: true }> {
    const [h] = await db.select({ gudang: gudangHitung.gudang }).from(gudangHitung).where(eq(gudangHitung.id, idHitung));
    if (!h) return TIDAK_ADA;
    const stok = await stokKini(h.gudang, itemNo);
    if (stok === null) return tolak(503, "Stok barang ini belum bisa dibaca dari Accurate. Hitung barang lain dulu.");
    return db.transaction(async (tx) => {
        const x = await ambilBaris(tx, idHitung, itemNo);
        if (!x) return TIDAK_ADA;
        const boleh = await bolehMenghitung(tx, x.b, a);
        if ("galat" in boleh) return boleh;
        await tx.update(HB).set({ mulaiId: a.id, mulaiNama: a.nama, mulaiPada: new Date(), mulaiStok: bulat(stok + await koreksiStok(h.gudang, itemNo, tx)) }).where(kunciBaris(idHitung, itemNo));
        return { mulai: true as const };
    });
}
/** Hitungan final menggantikan catatan tanggal dan rak barang ini. Yang sudah difaktur dikeluarkan dari yang tanggalnya paling dekat; yang LPB-nya belum ada tetap di catatan barang datangnya. */
async function gantiIsi(tx: Tx, gudang: string, itemNo: string, rincian: readonly RincianHitung[], keluar: number, idHitung: string, hariIni: string, a: Aktor): Promise<void> {
    const lama = await tx.select().from(gudangIsi).where(and(eq(gudangIsi.gudang, gudang), eq(gudangIsi.itemNo, itemNo), eq(gudangIsi.tutup, false))), adaRak = rincian.some((r) => r.rakId && r.jumlah > 0);
    let lot = rincian.filter((r) => r.jumlah > 0).map((r, i) => ({ ...r, id: i, sisa: r.jumlah, masuk: hariIni }));
    for (const l of lama.filter((x) => !x.resmi && x.sisa)) {
        let n = l.sisa!;
        for (const r of [...lot].sort((x, y) => Number(y.kedaluwarsa === l.kedaluwarsa && y.batch === l.batch) - Number(x.kedaluwarsa === l.kedaluwarsa && x.batch === l.batch))) { const ambil = Math.min(n, r.sisa); r.sisa = bulat(r.sisa - ambil); n = bulat(n - ambil); }
    }
    const sisa = new Map(susut(lot, bulat(lot.reduce((t, l) => t + l.sisa, 0) - keluar)).map((u) => [u.id, u.sisa]));
    lot = lot.map((l) => ({ ...l, sisa: sisa.get(l.id) ?? l.sisa })).filter((l) => l.sisa > 0);
    const tutup = lama.filter((l) => l.resmi && (l.jumlah !== null || adaRak)).map((l) => l.id);
    if (tutup.length) await tx.update(gudangIsi).set({ tutup: true }).where(inArray(gudangIsi.id, tutup));
    if (lot.length) await tx.insert(gudangIsi).values(lot.map((l) => ({ gudang, itemNo, rakId: l.rakId, kedaluwarsa: l.kedaluwarsa, batch: l.batch, jumlah: l.sisa, sisa: l.sisa, masuk: hariIni, sumber: "hitung" as const, sumberId: idHitung, olehId: a.id, olehNama: a.nama, pada: new Date() })));
}
export async function simpanHitungan(v: unknown, hariIni: string, a: Aktor): Promise<Tolak | { status: StatusBarangHitung; nama: string }> {
    const u = uraiHitung(v);
    if ("error" in u) return tolak(400, u.error);
    const { isi, jumlah } = u, [h] = await db.select().from(gudangHitung).where(eq(gudangHitung.id, isi.hitungId));
    if (!h) return TIDAK_ADA;
    const stok = await stokKini(h.gudang, isi.itemNo);
    if (stok === null) return tolak(503, "Stok barang ini belum bisa dibaca dari Accurate. Simpan lagi sebentar lagi.");
    return db.transaction(async (tx): Promise<Tolak | { status: StatusBarangHitung; nama: string }> => {
        const x = await ambilBaris(tx, isi.hitungId, isi.itemNo), nama = (await muatBarang([isi.itemNo], tx)).get(isi.itemNo)?.nama ?? isi.itemNo;
        if (!x) return TIDAK_ADA;
        const [ulang] = await tx.select().from(gudangHitungCatat).where(eq(gudangHitungCatat.id, isi.id));
        if (ulang) return isiSama(ulang, { ...isi, jumlah }) ? { status: x.b.status, nama } : SUDAH_ADA;
        const lalu = await bolehMenghitung(tx, x.b, a);
        if ("galat" in lalu) return lalu;
        if (x.b.mulaiId !== a.id || x.b.mulaiStok === null) return tolak(409, x.b.mulaiNama && x.b.mulaiId !== a.id ? `Barang ini sedang dihitung ${x.b.mulaiNama}. Tutup isian ini.` : "Buka lagi isian hitungan barang ini, lalu simpan.");
        if (!(await rakSah(tx, h.gudang, isi.rincian.map((r) => r.rakId)))) return tolak(400, "Ada rak yang tidak ada di gudang ini.");
        const seharusnya = bulat(stok + await koreksiStok(h.gudang, isi.itemNo, tx)), baru = { olehId: a.id, jumlah, disiapkan: isi.disiapkan, stok: seharusnya, bergerak: bulat(seharusnya - x.b.mulaiStok) };
        await tx.insert(gudangHitungCatat).values({ id: isi.id, hitungId: isi.hitungId, itemNo: isi.itemNo, putaran: lalu.length + 1, ...baru, rincian: isi.rincian, olehNama: a.nama, pada: new Date() });
        const n = nilaiHitung([...lalu, baru]);
        await tx.update(HB).set({ status: n.status, selisih: n.status === "beda" ? n.selisih : null, mulaiId: null, mulaiNama: null, mulaiPada: null, mulaiStok: null }).where(kunciBaris(isi.hitungId, isi.itemNo));
        if (n.status !== "ulang") await gantiIsi(tx, h.gudang, isi.itemNo, isi.rincian, isi.disiapkan, isi.hitungId, hariIni, a);
        return { status: n.status, nama };
    });
}

type Perubahan = Partial<typeof HB.$inferInsert>;
/** Satu langkah untuk beberapa barang sekaligus; satu saja tidak bisa = semuanya batal. */
async function langkah(idHitung: string, itemNo: readonly string[], aksi: string, a: Aktor, ubah: (tx: Tx, b: typeof HB.$inferSelect) => Promise<Tolak | Perubahan>): Promise<Tolak | { barang: number }> {
    const kode = [...new Set(itemNo)].filter(Boolean).sort();
    if (!kode.length) return tolak(400, "Pilih barangnya.");
    class Batal extends Error { constructor(readonly h: Tolak) { super(h.galat.error); } }
    try {
        return await db.transaction(async (tx) => {
            for (const no of kode) {
                const x = await ambilBaris(tx, idHitung, no), u = !x ? TIDAK_ADA : x.h.status === "selesai" ? tolak(409, "Hitungan ini sudah ditutup. Buat hitungan baru untuk barang ini.") : await ubah(tx, x.b);
                if ("galat" in u) throw new Batal(u as Tolak);
                await tx.update(HB).set(u as Perubahan).where(kunciBaris(idHitung, no));
                await jejak(tx, "hitung", idHitung, aksi, a, { itemNo: no, ...u });
            }
            return { barang: kode.length };
        });
    } catch (e) { if (e instanceof Batal) return e.h; throw e; }
}
const sudahBerubah = tolak(409, "Barang ini sudah diubah orang lain. Muat ulang layar.");
/** Kepala Gudang menulis sebab selisih sesudah memeriksanya. */
export async function jelaskanSelisih(idHitung: string, itemNo: string, sebab: unknown, a: Aktor) {
    const s = teks(sebab);
    if (s.length < 10) return tolak(400, "Tulis sebab selisihnya, minimal 10 huruf.");
    return langkah(idHitung, [itemNo], "jelaskan", a, async (_, b) => (b.status === "beda" || b.status === "dijelaskan" ? { status: "dijelaskan", sebab: s, sebabId: a.id, sebabNama: a.nama } : sudahBerubah));
}
/** Hasilnya diragukan: dihitung dari awal lagi. Hitungan lama tetap tersimpan. */
export const ulangiHitung = (idHitung: string, itemNo: string, a: Aktor) => langkah(idHitung, [itemNo], "ulangi", a, async (_, b) => (["beda", "dijelaskan", "disetujui", "cocok"].includes(b.status)
    ? { status: "ulang", selisih: null, sebab: null, sebabId: null, sebabNama: null, setujuId: null, setujuNama: null, setujuPada: null, mulaiId: null, mulaiNama: null, mulaiPada: null, mulaiStok: null } : sudahBerubah));
/** Penyetuju bukan penulis sebabnya (juga di database) dan bukan penghitungnya. */
export async function setujuiSelisih(idHitung: string, itemNo: readonly string[], setuju: boolean, a: Aktor) {
    return langkah(idHitung, itemNo, setuju ? "setujui" : "kembalikan", a, async (tx, b) => {
        if (b.status !== "dijelaskan") return sudahBerubah;
        if (b.sebabId === a.id) return tolak(403, "Yang menulis sebabnya tidak boleh menyetujuinya.");
        const [saya] = await tx.select({ id: gudangHitungCatat.id }).from(gudangHitungCatat).where(and(eq(gudangHitungCatat.hitungId, idHitung), eq(gudangHitungCatat.itemNo, b.itemNo), eq(gudangHitungCatat.olehId, a.id))).limit(1);
        if (saya) return tolak(403, "Yang menghitung tidak boleh menyetujuinya.");
        return setuju ? { status: "disetujui", setujuId: a.id, setujuNama: a.nama, setujuPada: new Date() } : { status: "beda" };
    });
}
/** Selisih yang disetujui dan barang yang dimusnahkan di satu Penyesuaian Persediaan: hanya yang barang, gudang, dan jumlahnya tepat sama. */
async function pasangkanPenyesuaian(d: Obj, nama: string, hanya?: { hitungId: string; itemNo: readonly string[] }): Promise<string[]> {
    const nomor = String(d.number ?? "").trim(), n = new Map<string, number>();
    if (!nomor) return [];
    for (const b of barangDokumen(d, "item-adjustment")) n.set(`${b.gudang}\n${b.itemNo}`, bulat((n.get(`${b.gudang}\n${b.itemNo}`) ?? 0) + b.n));
    const kode = [...new Set([...n.keys()].map((k) => k.split("\n")[1]))];
    if (!kode.length) return [];
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gudang_penyesuaian'))`);
        const pakai = async (gudang: string, no: string) => (await baris<{ n: number }>(sql`SELECT coalesce((SELECT sum(b.selisih) FROM gudang_hitung_barang b JOIN gudang_hitung h ON h.id = b.hitung_id WHERE h.gudang = ${gudang} AND b.item_no = ${no} AND b.dokumen = ${nomor}), 0)::float8
            - coalesce((SELECT sum(jumlah) FROM gudang_masalah WHERE gudang = ${gudang} AND item_no = ${no} AND dokumen = ${nomor}), 0)::float8 AS n`, tx))[0].n;
        const buka = await tx.select({ b: HB, gudang: gudangHitung.gudang }).from(HB).innerJoin(gudangHitung, eq(gudangHitung.id, HB.hitungId)).where(and(eq(HB.status, "disetujui"), inArray(HB.itemNo, kode), hanya ? and(eq(HB.hitungId, hanya.hitungId), inArray(HB.itemNo, [...hanya.itemNo])) : undefined));
        const jadi: string[] = [];
        for (const { b, gudang } of buka) {
            const sisa = bulat((n.get(`${gudang}\n${b.itemNo}`) ?? 0) - await pakai(gudang, b.itemNo));
            if (sisa !== b.selisih) continue;
            await tx.update(HB).set({ status: "tercatat", dokumen: nomor, dokumenNama: nama, dokumenPada: new Date() }).where(and(kunciBaris(b.hitungId, b.itemNo), eq(HB.status, "disetujui")));
            jadi.push(b.itemNo);
        }
        if (!hanya) for (const m of await tx.select().from(gudangMasalah).where(and(eq(gudangMasalah.status, "tidak_layak"), eq(gudangMasalah.tujuan, "musnah"), inArray(gudangMasalah.itemNo, kode)))) {
            if (bulat((n.get(`${m.gudang}\n${m.itemNo}`) ?? 0) - await pakai(m.gudang, m.itemNo)) !== -m.jumlah) continue;
            await tx.update(gudangMasalah).set({ status: "selesai", dokumen: nomor, selesaiNama: nama, selesaiPada: new Date() }).where(and(eq(gudangMasalah.id, m.id), eq(gudangMasalah.status, "tidak_layak")));
            jadi.push(m.itemNo);
        }
        return jadi;
    });
}
export async function catatPenyesuaian(idHitung: string, itemNo: readonly string[], nomorDok: unknown, a: Aktor): Promise<Tolak | { barang: number; tidak: string[] }> {
    const nomor = teks(nomorDok, 60).toUpperCase(), kode = [...new Set(itemNo)].filter(Boolean);
    if (!nomor) return tolak(400, "Isi nomor Penyesuaian Persediaan di Accurate.");
    if (!kode.length) return tolak(400, "Pilih barangnya.");
    const h = await dokumenAccurate("item-adjustment", nomor);
    if ("galat" in h) return h;
    const jadi = await pasangkanPenyesuaian(h.d, a.nama, { hitungId: idHitung, itemNo: kode });
    if (!jadi.length) return tolak(409, `Barang dan jumlah di ${nomor} tidak sama dengan selisih yang disetujui.`);
    return { barang: jadi.length, tidak: kode.filter((k) => !jadi.includes(k)) };
}
/** Penyesuaian yang baru disimpan di Accurate langsung dipasangkan, tanpa petugas mengetik nomornya. */
export async function segarkanPenyesuaian(id: number, dihapus: boolean, creds: AccurateCredentials): Promise<{ kind: "penyesuaian"; id: number; code: string }> {
    if (dihapus) return { kind: "penyesuaian", id, code: "dihapus" };
    const [ada] = await baris<{ ada: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM gudang_hitung_barang WHERE status = 'disetujui') OR EXISTS (SELECT 1 FROM gudang_masalah WHERE status = 'tidak_layak' AND tujuan = 'musnah') AS ada`);
    if (!ada.ada) return { kind: "penyesuaian", id, code: "tidak ditunggu" };
    const res = await fetchAccurate(creds, `/item-adjustment/detail.do?id=${id}`), body = res.ok ? await res.json().catch(() => null) as { s?: unknown; d?: unknown } | null : null;
    if (body?.s !== true || !body.d) throw new Error(`detail.do item-adjustment ${id}: HTTP ${res.status}`);
    return { kind: "penyesuaian", id, code: `${(await pasangkanPenyesuaian(body.d as Obj, "Otomatis")).length} barang dipasangkan` };
}
/** Yang belum dihitung dilewati; selisih yang masih menunggu harus dibereskan dulu. */
export async function selesaikanHitung(idHitung: string, a: Aktor): Promise<Tolak | { dilewati: number }> {
    return db.transaction(async (tx) => {
        const [h] = await tx.select().from(gudangHitung).where(eq(gudangHitung.id, idHitung)).for("update");
        if (!h) return tolak(404, "Hitungan ini tidak ditemukan.");
        if (h.status === "selesai") return { dilewati: 0 };
        const isi = await tx.select().from(HB).where(eq(HB.hitungId, idHitung)).for("update"), tunggu = isi.filter((b) => hitungTerbuka(b.status) && !BOLEH_HITUNG.includes(b.status));
        if (tunggu.length) return tolak(409, `${tunggu.length} barang berselisih belum selesai. Bereskan dulu.`);
        const lewat = await tx.update(HB).set({ status: "dilewati", mulaiId: null, mulaiNama: null, mulaiPada: null, mulaiStok: null }).where(and(eq(HB.hitungId, idHitung), inArray(HB.status, [...BOLEH_HITUNG]))).returning({ no: HB.itemNo });
        await tx.update(gudangHitung).set({ status: "selesai", selesaiNama: a.nama, selesaiPada: new Date() }).where(eq(gudangHitung.id, idHitung));
        await jejak(tx, "hitung", idHitung, "selesai", a, { dilewati: lewat.length });
        return { dilewati: lewat.length };
    });
}
