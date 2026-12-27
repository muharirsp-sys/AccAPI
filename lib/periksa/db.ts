/*
 * Tujuan: Yang dicatat orang di Pemeriksaan (owner Q587-Q631): putusan atas hasil pemeriksaan otomatis, temuan beserta langkahnya, sampel dan pemeriksaan mendadak, risiko, kewajiban, batas pemeriksaan, dan laporan yang disahkan.
 *   Tidak ada catatan yang ditimpa: tiap langkah temuan menjadi catatan baru. Orang yang diperiksa tidak bisa memutus hasil atau temuan tentang dirinya (Q593). Temuan rahasia hanya terlihat pemegang izinnya, pembuatnya, dan penanggung jawab sesudah dinyatakan terbukti.
 * Caller: app/api/pemeriksaan, ./lihat, ./masuk. Uji: ./periksa-pg.test.ts. Dependensi: ./aturan, ./setelan, ./uji, lib/gudang/{aturan,db}, lib/pemulihan/jejak, lib/buku/aturan (JENIS_JURNAL).
 * Main Functions: akunPeriksa, terlihat, putusHasil, buatTemuan, langkahkan, ubahTemuan, catatTemuan, buatSampel, buatPeriksa, mulaiPeriksa, isiButir, tambahButir, akhiriPeriksa, simpanRisiko, simpanKewajiban, selesaikanKewajiban, simpanSetelan, terbitkanLaporan.
 * Side Effects: tulis uji_putusan, temuan(_event), periksa(_butir), risiko, kewajiban, laporan_periksa, app_setting('periksa'), kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { appSetting, kewajiban, laporanPeriksa, periksa, periksaButir, risiko, temuan, temuanEvent, ujiPutusan } from "@/db/schema";
import { BULAN } from "@/lib/buku/aturan";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { SUDAH_ADA, baris, isiSama, tolak, type Tolak } from "@/lib/gudang/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { tanggalWita } from "@/lib/tampil";
import { CARA_SAMPEL, IZIN_PERIKSA, JENIS_PERIKSA, KATEGORI_KEWAJIBAN, KATEGORI_RISIKO, LANGKAH, MAKS_SAMPEL, NILAI_TEMUAN, PUTUSAN, SUMBER_SAMPEL, UJI_SAH, UKURAN_RISIKO, ULANG, jatuhTempoBerikut, periksaLangkah, type CaraSampel, type KunciUji, type LangkahTemuan, type NilaiTemuan, type Putusan, type SumberSampel, type Ulang } from "./aturan";
import { KUNCI_SETELAN, muatSetelan, uraiSetelan } from "./setelan";
import { jalankanUji } from "./uji";

type Isian = Record<string, unknown>;
/** `lihat` = boleh membuka seluruh layar. Yang hanya punya izin menjawab cukup melihat temuan yang ditujukan kepadanya. */
export type Aktor = { id: string; nama: string; lihat: boolean; catat: boolean; tanggapi: boolean; rahasia: boolean; atur: boolean };
type Sesi = { user: { id: string; name?: string | null } };
export function akunPeriksa(session: Sesi, izin: ReadonlySet<string>): Aktor | null {
    const punya = (k: keyof typeof IZIN_PERIKSA) => izin.has(IZIN_PERIKSA[k]);
    if (!Object.values(IZIN_PERIKSA).some((k) => izin.has(k))) return null;
    return { id: session.user.id, nama: session.user.name ?? session.user.id, lihat: punya("lihat") || punya("catat") || punya("atur") || punya("rahasia"), catat: punya("catat"), tanggapi: punya("tanggapi"), rahasia: punya("rahasia"), atur: punya("atur") };
}
/** Temuan (alias t) yang boleh dilihat akun ini. */
export const terlihat = (a: Aktor): SQL => {
    const punyaku = sql`(t.pic_id = ${a.id} AND t.status NOT IN ('indikasi', 'bukan'))`;
    return a.lihat && a.rahasia ? sql`TRUE` : a.lihat ? sql`(NOT t.rahasia OR t.pemeriksa_id = ${a.id} OR ${punyaku})` : punyaku;
};
const BERUBAH = tolak(409, "Data ini baru saja berubah. Muat ulang layar, lalu periksa lagi."), ASING = tolak(400, "Isian ini tidak dikenal. Muat ulang layar."), TIADA = tolak(404, "Catatan itu tidak ditemukan.");
const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('periksa'))`);
const catat = (tx: Tx, entity: string, id: string, aksi: string, a: Aktor, isi: unknown) => tulisJejak(tx, `periksa_${entity}`, id, aksi, a, isi);
const uang = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e14 ? Math.round(v * 100) / 100 : null);
const daftarTeks = (v: unknown, maks: number, panjang = 160) => (Array.isArray(v) ? [...new Set(v.map((x) => teks(x, panjang)).filter(Boolean))].slice(0, maks + 1) : []);

/** Akun yang bisa menjawab temuan: tanpa izin di layar ini, ia tidak bisa membukanya. */
export const daftarPic = (x: Pick<Tx, "execute"> = db) => baris<{ id: string; nama: string }>(sql`SELECT u.id, u.name AS nama FROM "user" u WHERE NOT coalesce(u.banned, false) AND EXISTS (SELECT 1 FROM user_group g JOIN group_permission p ON p.group_id = g.group_id WHERE g.user_id = u.id AND p.permission_key LIKE 'periksa.%') ORDER BY u.name`, x);

// ---------------------------------------------------------------- putusan atas hasil pemeriksaan otomatis (Q611-Q613)
const hasilUji = (tx: Tx, uji: string, kode: string) => baris<{ sidik: string; judul: string; bagian: string }>(sql`SELECT sidik, judul, bagian FROM uji_hasil WHERE uji = ${uji} AND kunci = ${kode}`, tx);
/** Hasil tentang akun orang yang sedang memutus. */
const tentangDiri = (uji: string, kode: string, sidik: string, a: Aktor) => (["izin_ganda", "akun_diam", "pengecualian"].includes(uji) && kode === a.id) || (uji === "izin_sendiri" && sidik === a.id);
/** Temuan (alias t) yang dibuat dari hasil tentang akun ini; aturannya sama dengan `tentangDiri`. */
export const tentangSaya = (a: Aktor): SQL => sql`EXISTS (SELECT 1 FROM uji_putusan p WHERE p.temuan_id = t.id AND ((p.uji IN ('izin_ganda', 'akun_diam', 'pengecualian') AND p.kunci = ${a.id}) OR (p.uji = 'izin_sendiri' AND p.sidik = ${a.id})))`;
const DIRI = tolak(403, "Ini tentang akun Anda sendiri, jadi pemeriksa lain yang memutuskannya.");
type Asal = { uji: KunciUji; kunci: string; sidik: string };
const uraiAsal = (v: unknown): Asal | null => { const o = (v ?? {}) as Isian, uji = teks(o.uji, 40) as KunciUji, k = teks(o.kunci, 300), s = typeof o.sidik === "string" ? o.sidik : ""; return UJI_SAH.includes(uji) && k ? { uji, kunci: k, sidik: s } : null; };
async function cekAsal(tx: Tx, x: Asal, a: Aktor): Promise<Tolak | null> { const [r] = await hasilUji(tx, x.uji, x.kunci); return !r || r.sidik !== x.sidik ? BERUBAH : tentangDiri(x.uji, x.kunci, r.sidik, a) ? DIRI : null; }
export async function putusHasil(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), asal = uraiAsal(b), hasil = teks(b.hasil, 20) as Putusan, alasan = teks(b.alasan), temuanId = hasil === "temuan" ? idSah(b.temuanId) : null;
    if (!id || !asal || !Object.hasOwn(PUTUSAN, hasil)) return ASING;
    if (!alasan) return tolak(400, "Tulis dasar keputusannya.");
    if (hasil === "temuan" && !temuanId) return tolak(400, "Pilih temuannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const isi = { ...asal, hasil, alasan, temuanId: temuanId || null }, [lama] = await tx.select().from(ujiPutusan).where(eq(ujiPutusan.id, id));
        if (lama) return isiSama(lama, isi) ? { id } : SUDAH_ADA;
        const salah = await cekAsal(tx, asal, a);
        if (salah) return salah;
        if (temuanId && !(await baris(sql`SELECT 1 FROM temuan t WHERE t.id = ${temuanId}::uuid AND t.status NOT IN ('selesai', 'bukan') AND ${terlihat(a)}`, tx)).length) return tolak(400, "Temuan itu sudah ditutup atau tidak ditemukan.");
        await tx.insert(ujiPutusan).values({ id, ...isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
        if (temuanId) await tx.insert(temuanEvent).values({ id: crypto.randomUUID(), temuanId, jenis: "kaitkan", catatan: `${asal.kunci}: ${alasan}`, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "putusan", id, hasil, a, isi);
        return { id };
    });
}

// ---------------------------------------------------------------- temuan (Q592-Q595, Q626, Q629)
/** null = ada nilai yang bukan angka wajar. */
function uraiNilai(v: unknown): NilaiTemuan | null {
    const o = (v ?? {}) as Isian, h = {} as NilaiTemuan;
    for (const k of Object.keys(NILAI_TEMUAN) as (keyof NilaiTemuan)[]) { const x = o[k]; if (x === null || x === undefined) { h[k] = null; continue; } const n = uang(x); if (n === null) return null; h[k] = n; }
    return h;
}
const kolomNilai = (n: NilaiTemuan) => ({ nilaiTransaksi: n.transaksi, nilaiSelisih: n.selisih, kemungkinan: n.kemungkinan, terbukti: n.terbukti, kembali: n.kembali });
const KEMBALI_LEBIH = tolak(400, "Yang sudah kembali tidak bisa lebih besar daripada rugi yang terbukti."), lebih = (n: NilaiTemuan) => (n.kembali ?? 0) > (n.terbukti ?? 0);
const NILAI_SALAH = tolak(400, "Nilai rupiah harus angka nol atau lebih.");
const event = (tx: Tx, temuanId: string, jenis: string, catatan: string, a: Aktor, x: { id?: string; isi?: unknown; foto?: string | null } = {}) => tx.insert(temuanEvent).values({ id: x.id ?? crypto.randomUUID(), temuanId, jenis, catatan, isi: x.isi ?? null, foto: x.foto ?? null, olehId: a.id, olehNama: a.nama, pada: new Date() });

export async function buatTemuan(b: Isian, hariIni: string, foto: string | null, a: Aktor): Promise<{ id: string; nomor: string; ulang?: boolean } | Tolak> {
    const id = idSah(b.id), judul = teks(b.judul, 160), uraian = teks(b.uraian, 2000), bagian = teks(b.bagian, 80), terkait = daftarTeks(b.terkait, 30), nilai = uraiNilai(b.nilai), asal = b.asal ? uraiAsal(b.asal) : null, butir = b.butirId ? idSah(b.butirId) : null, sebelumId = b.sebelumId ? idSah(b.sebelumId) : null;
    if (!id || (b.asal && !asal) || (b.butirId && !butir) || (b.sebelumId && !sebelumId)) return ASING;
    if (!judul || !uraian || !bagian) return tolak(400, "Isi judul, uraian, dan bagian yang terkait.");
    if (terkait.length > 30) return tolak(400, "Paling banyak 30 dokumen terkait untuk satu temuan.");
    if (!nilai) return NILAI_SALAH;
    if (lebih(nilai)) return KEMBALI_LEBIH;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const sumber = asal ? `${asal.uji}|${asal.kunci}` : butir ? `butir|${butir}` : "", isi = { judul, uraian, bagian, terkait, rahasia: b.rahasia === true, sumber, sebelumId }, [lama] = await tx.select().from(temuan).where(eq(temuan.id, id));
        if (lama) return isiSama(lama, isi) ? { id, nomor: lama.nomor, ulang: true } : SUDAH_ADA;
        const salah = asal && await cekAsal(tx, asal, a);
        if (salah) return salah;
        if (butir && !(await baris(sql`SELECT 1 FROM periksa_butir WHERE id = ${butir}::uuid AND hasil = 'tidak'`, tx)).length) return BERUBAH;
        if (sebelumId && !(await baris(sql`SELECT 1 FROM temuan t WHERE t.id = ${sebelumId}::uuid AND t.status = 'selesai' AND ${terlihat(a)}`, tx)).length) return tolak(400, "Temuan sebelumnya harus yang sudah selesai.");
        const thn = hariIni.slice(0, 4), [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substring(nomor from 9)::int), 0) + 1 AS n FROM temuan WHERE nomor LIKE ${`TM-${thn}-%`}`, tx), nomor = `TM-${thn}-${String(n).padStart(4, "0")}`, pada = new Date();
        await tx.insert(temuan).values({ id, nomor, ...isi, ...kolomNilai(nilai), pemeriksaId: a.id, pemeriksaNama: a.nama, dibuatPada: pada, diubahPada: pada });
        await event(tx, id, "buat", uraian, a, { foto });
        if (asal) await tx.insert(ujiPutusan).values({ id: crypto.randomUUID(), ...asal, hasil: "temuan", alasan: nomor, temuanId: id, olehId: a.id, olehNama: a.nama, pada });
        await catat(tx, "temuan", id, "buat", a, { nomor, ...isi, nilai });
        return { id, nomor };
    });
}
async function muatTemuan(tx: Tx, id: string, a: Aktor) {
    const [r] = await baris<{ diri: boolean }>(sql`SELECT ${tentangSaya(a)} AS diri FROM temuan t WHERE t.id = ${id}::uuid AND ${terlihat(a)}`, tx);
    return r && { ...(await tx.select().from(temuan).where(eq(temuan.id, id)))[0], diri: r.diri };
}
const kejadian = (tx: Tx, id: string) => tx.select().from(temuanEvent).where(eq(temuanEvent.id, id));
export async function langkahkan(b: Isian, hariIni: string, foto: string | null, a: Aktor): Promise<{ id: string; ulang?: boolean } | Tolak> {
    const id = idSah(b.id), temuanId = idSah(b.temuanId), l = teks(b.langkah, 20) as LangkahTemuan, catatan = teks(b.catatan, 2000), picId = teks(b.picId, 80), target = tanggal(b.target);
    if (!id || !temuanId || !Object.hasOwn(LANGKAH, l)) return ASING;
    if (!catatan) return tolak(400, `Isi: ${LANGKAH[l].tulis.toLowerCase()}.`);
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await kejadian(tx, id);
        if (lama) return isiSama(lama, { temuanId, jenis: l, catatan }) ? { id, ulang: true } : SUDAH_ADA;
        const t = await muatTemuan(tx, temuanId, a);
        if (!t) return TIADA;
        const salah = periksaLangkah(t, l, a);
        if (salah) return tolak(t.status === LANGKAH[l].dari ? 403 : 409, salah);
        const pada = new Date(), ke = LANGKAH[l].ke, isi: Partial<typeof temuan.$inferInsert> = { status: ke, diubahPada: pada };
        if (l === "buktikan") {
            const pic = (await daftarPic(tx)).find((p) => p.id === picId);
            if (!pic || !target || target < hariIni) return tolak(400, "Pilih penanggung jawab dan target selesai mulai hari ini.");
            if (pic.id === a.id) return tolak(400, "Pilih orang lain. Pemeriksa tidak bisa menjawab temuannya sendiri.");
            Object.assign(isi, { picId: pic.id, picNama: pic.nama, target });
        }
        if (ke === "selesai" || ke === "bukan") Object.assign(isi, { hasil: catatan, ditutupPada: pada });
        await tx.update(temuan).set(isi).where(eq(temuan.id, temuanId));
        await event(tx, temuanId, l, catatan, a, { id, foto, isi: l === "buktikan" ? { pic: isi.picNama, target } : null });
        await catat(tx, "temuan", temuanId, l, a, { dari: t.status, ke, catatan });
        return { id };
    });
}
export async function ubahTemuan(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), temuanId = idSah(b.temuanId), catatan = teks(b.catatan, 2000), picId = teks(b.picId, 80), target = tanggal(b.target), bagian = teks(b.bagian, 80), terkait = daftarTeks(b.terkait, 30), nilai = uraiNilai(b.nilai);
    if (!id || !temuanId) return ASING;
    if (!catatan || !bagian) return tolak(400, "Isi bagian yang terkait dan alasan perubahannya.");
    if (terkait.length > 30) return tolak(400, "Paling banyak 30 dokumen terkait untuk satu temuan.");
    if (!nilai) return NILAI_SALAH;
    if (lebih(nilai)) return KEMBALI_LEBIH;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await kejadian(tx, id);
        if (lama) return isiSama(lama, { temuanId, jenis: "ubah", catatan }) ? { id } : SUDAH_ADA;
        const t = await muatTemuan(tx, temuanId, a);
        if (!t) return TIADA;
        if (t.diubahPada.toISOString() !== teks(b.versi, 40)) return BERUBAH;
        if (t.diri) return DIRI;
        if (t.picId === a.id) return tolak(403, "Anda penanggung jawab temuan ini, jadi pemeriksa lain yang mengubahnya.");
        // Yang sudah ditutup hanya nilai yang kembali yang masih bisa bertambah.
        const tutup = t.status === "selesai" || t.status === "bukan";
        if (tutup && (t.status === "bukan" || nilai.terbukti !== t.terbukti)) return tolak(409, "Temuan ini sudah ditutup. Yang masih bisa dicatat hanya uang yang kembali.");
        const pic = t.picId && !tutup ? (picId === t.picId ? { id: t.picId, nama: t.picNama } : (await daftarPic(tx)).find((p) => p.id === picId)) : null;
        if (t.picId && !tutup && (!pic || pic.id === a.id || !target || (target !== t.target && target < hariIni))) return tolak(400, "Pilih penanggung jawab lain dan target selesai mulai hari ini.");
        const baru = tutup ? { kembali: nilai.kembali } : { bagian, terkait, ...kolomNilai(nilai), ...(pic ? { picId: pic.id, picNama: pic.nama, target } : {}) }, semula = Object.fromEntries(Object.keys(baru).map((k) => [k, t[k as keyof typeof t]]));
        await tx.update(temuan).set({ ...baru, diubahPada: new Date() }).where(eq(temuan.id, temuanId));
        await event(tx, temuanId, "ubah", catatan, a, { id, isi: { semula, menjadi: baru } });
        await catat(tx, "temuan", temuanId, "ubah", a, { semula, menjadi: baru, catatan });
        return { id };
    });
}
export async function catatTemuan(b: Isian, foto: string | null, a: Aktor): Promise<{ id: string; ulang?: boolean } | Tolak> {
    const id = idSah(b.id), temuanId = idSah(b.temuanId), catatan = teks(b.catatan, 2000), dalam = b.dalam === true;
    if (!id || !temuanId) return ASING;
    if (!catatan) return tolak(400, "Tulis catatannya.");
    if (dalam && !a.catat) return tolak(403, "Catatan khusus pemeriksa hanya bisa ditulis pemeriksa.");
    return db.transaction(async (tx) => {
        const [lama] = await kejadian(tx, id);
        if (lama) return isiSama(lama, { temuanId, jenis: "catatan", catatan }) ? { id, ulang: true } : SUDAH_ADA;
        if (!await muatTemuan(tx, temuanId, a)) return TIADA;
        await event(tx, temuanId, "catatan", catatan, a, { id, foto, isi: dalam ? { dalam } : null });
        return { id };
    });
}

// ---------------------------------------------------------------- sampel dan pemeriksaan mendadak (Q589-Q591)
type Butir = { rujukan: string; keterangan: string; nilai: number | null; alasan: string };
const simpanButir = (tx: Tx, periksaId: string, rows: Butir[], mulai = 0) => tx.insert(periksaButir).values(rows.map((r, i) => ({ id: crypto.randomUUID(), periksaId, urut: mulai + i + 1, ...r })));
/** Dipilih dari salinan Accurate. Urutan pengisian: nilai besar, yang punya hasil pemeriksaan otomatis, yang belum pernah diperiksa, lalu acak; satu dokumen hanya terpilih sekali. */
export async function buatSampel(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), judul = teks(b.judul, 160), sumber = teks(b.sumber, 20) as SumberSampel, dari = tanggal(b.dari), sampai = tanggal(b.sampai), divisi = teks(b.divisi, 80).toUpperCase(), minta = (b.jumlah ?? {}) as Isian;
    const cara = Object.keys(CARA_SAMPEL) as CaraSampel[], jumlah = cara.map((c) => minta[c] ?? 0), total = jumlah.reduce<number>((s, n) => s + (typeof n === "number" ? n : NaN), 0);
    if (!id || !Object.hasOwn(SUMBER_SAMPEL, sumber)) return ASING;
    if (!judul || !dari || !sampai || sampai < dari || sampai > hariIni) return tolak(400, "Isi judul dan rentang tanggal sampai hari ini.");
    if (!jumlah.every((n) => Number.isInteger(n) && (n as number) >= 0) || total < 1 || total > MAKS_SAMPEL) return tolak(400, `Jumlah sampel 1 sampai ${MAKS_SAMPEL}.`);
    return db.transaction(async (tx) => {
        await kunci(tx);
        const lingkup = `${SUMBER_SAMPEL[sumber]}${divisi ? ` ${divisi}` : ""}, ${tanggalWita(dari)} sampai ${tanggalWita(sampai)}`, [lama] = await tx.select().from(periksa).where(eq(periksa.id, id));
        if (lama) return isiSama(lama, { judul, lingkup }) ? { id } : SUDAH_ADA;
        const pilih: Butir[] = [], ambil = new Set<string>();
        for (const [i, c] of cara.entries()) {
            if (!jumlah[i]) continue;
            const syarat = c === "perlu" ? sql`EXISTS (SELECT 1 FROM uji_hasil h WHERE h.kunci IN (j.id::text, j.nomor) OR (h.uji IN ('bayar_sama', 'lintas_divisi') AND strpos(h.rincian, j.nomor) > 0))` : c === "belum" ? sql`NOT EXISTS (SELECT 1 FROM periksa_butir p WHERE p.rujukan = j.nomor)` : sql`TRUE`;
            const rows = await baris<{ nomor: string; t: string; divisi: string; ket: string; total: number }>(sql`SELECT j.nomor, j.tanggal::text AS t, j.divisi, j.ket, j.total::float8 AS total FROM jurnal_daftar j WHERE j.jenis = ${sumber} AND j.tanggal BETWEEN ${dari}::date AND ${sampai}::date AND (${divisi} = '' OR upper(btrim(j.divisi)) = ${divisi})
                AND NOT (j.nomor = ANY(ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify([...ambil])}::jsonb)))) AND ${syarat} ORDER BY ${c === "besar" ? sql`j.total DESC, j.id` : sql`random()`} LIMIT ${jumlah[i]}`, tx);
            for (const r of rows) { ambil.add(r.nomor); pilih.push({ rujukan: r.nomor, keterangan: [tanggalWita(r.t), r.divisi, r.ket].filter(Boolean).join(", ").slice(0, 300), nilai: r.total, alasan: CARA_SAMPEL[c] }); }
        }
        if (!pilih.length) return tolak(400, "Tidak ada transaksi seperti itu pada rentang tanggal ini.");
        await tx.insert(periksa).values({ id, jenis: "sampel", judul, lingkup, bagian: teks(b.bagian, 80) || SUMBER_SAMPEL[sumber], jadwal: hariIni, status: "berjalan", dibuatId: a.id, dibuatNama: a.nama, dibuatPada: new Date() });
        await simpanButir(tx, id, pilih);
        await catat(tx, "jadwal", id, "sampel", a, { judul, lingkup, jumlah: Object.fromEntries(cara.map((c, i) => [c, jumlah[i]])), terpilih: pilih.map((p) => p.rujukan) });
        return { id, terpilih: pilih.length };
    });
}
export async function buatPeriksa(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), jenis = teks(b.jenis, 20), judul = teks(b.judul, 160), lingkup = teks(b.lingkup), bagian = teks(b.bagian, 80), jadwal = tanggal(b.jadwal), butir = daftarTeks(b.butir, 100);
    if (!id || !Object.hasOwn(JENIS_PERIKSA, jenis) || jenis === "sampel") return ASING;
    if (!judul || !lingkup || !bagian || !jadwal || jadwal < hariIni) return tolak(400, "Isi judul, yang diperiksa, bagian, dan tanggal mulai hari ini.");
    if (!butir.length || butir.length > 100) return tolak(400, "Isi 1 sampai 100 hal yang harus diperiksa.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const isi = { jenis: jenis as "mendadak" | "rutin", judul, lingkup, bagian, jadwal }, [lama] = await tx.select().from(periksa).where(eq(periksa.id, id));
        if (lama) return isiSama(lama, isi) ? { id } : SUDAH_ADA;
        await tx.insert(periksa).values({ id, ...isi, dibuatId: a.id, dibuatNama: a.nama, dibuatPada: new Date() });
        await simpanButir(tx, id, butir.map((r) => ({ rujukan: r, keterangan: "", nilai: null, alasan: "Daftar pemeriksaan" })));
        await catat(tx, "jadwal", id, "buat", a, { ...isi, butir });
        return { id };
    });
}
export async function mulaiPeriksa(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id);
    return !id ? ASING : db.transaction(async (tx) => {
        const [p] = await tx.select().from(periksa).where(eq(periksa.id, id)).for("update");
        if (!p) return TIADA;
        if (p.status === "berjalan") return { id };
        if (p.status !== "rencana") return BERUBAH;
        if (p.jadwal > hariIni) return tolak(409, "Belum tanggalnya. Pemeriksaan ini dimulai sesuai jadwalnya.");
        await tx.update(periksa).set({ status: "berjalan" }).where(eq(periksa.id, id));
        await catat(tx, "jadwal", id, "mulai", a, null);
        return { id };
    });
}
export async function isiButir(b: Isian, foto: string | null, a: Aktor): Promise<{ id: string; ulang?: boolean } | Tolak> {
    const id = idSah(b.id), hasil = teks(b.hasil, 10), catatan = teks(b.catatan, 1000);
    if (!id || (hasil !== "sesuai" && hasil !== "tidak")) return ASING;
    if (hasil === "tidak" && !catatan) return tolak(400, "Tulis apa yang tidak sesuai.");
    return db.transaction(async (tx) => {
        const [r] = await tx.select().from(periksaButir).where(eq(periksaButir.id, id)).for("update");
        if (!r) return TIADA;
        // Kiriman ulang dari ponsel yang sinyalnya putus.
        if (r.hasil === hasil && r.catatan === catatan && r.olehId === a.id) { if (!foto || r.foto) return { id, ulang: true }; }
        else if (r.hasil !== teks(b.semula, 10)) return BERUBAH;
        const [p] = await tx.select().from(periksa).where(eq(periksa.id, r.periksaId));
        if (p.status !== "berjalan") return tolak(409, "Pemeriksaan ini belum dimulai atau sudah selesai.");
        await tx.update(periksaButir).set({ hasil, catatan, foto: foto ?? r.foto, olehId: a.id, olehNama: a.nama, pada: new Date() }).where(eq(periksaButir.id, id));
        await catat(tx, "butir", id, hasil, a, { semula: { hasil: r.hasil, catatan: r.catatan, foto: r.foto, oleh: r.olehNama }, catatan, foto });
        return { id };
    });
}
export async function tambahButir(b: Isian, a: Aktor): Promise<object | Tolak> {
    const periksaId = idSah(b.id), rujukan = teks(b.rujukan, 160), keterangan = teks(b.keterangan, 300);
    if (!periksaId) return ASING;
    if (!rujukan) return tolak(400, "Isi nomor dokumen, barcode, atau nama yang diperiksa.");
    return db.transaction(async (tx) => {
        const [p] = await tx.select().from(periksa).where(eq(periksa.id, periksaId)).for("update");
        if (!p) return TIADA;
        if (p.status !== "berjalan") return tolak(409, "Pemeriksaan ini belum dimulai atau sudah selesai.");
        const ada = await tx.select({ rujukan: periksaButir.rujukan }).from(periksaButir).where(eq(periksaButir.periksaId, periksaId));
        if (ada.some((x) => x.rujukan === rujukan)) return { id: periksaId, ulang: true };
        if (ada.length >= 200) return tolak(400, "Satu pemeriksaan paling banyak 200 baris. Buat pemeriksaan baru.");
        await simpanButir(tx, periksaId, [{ rujukan, keterangan, nilai: null, alasan: "Ditambahkan saat memeriksa" }], ada.length);
        await catat(tx, "jadwal", periksaId, "tambah", a, { rujukan });
        return { id: periksaId };
    });
}
export async function akhiriPeriksa(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), batal = b.batal === true, ringkasan = teks(b.ringkasan, 2000), status = batal ? "batal" as const : "selesai" as const;
    if (!id) return ASING;
    if (!ringkasan) return tolak(400, batal ? "Tulis alasan membatalkannya." : "Tulis ringkasan hasilnya.");
    return db.transaction(async (tx) => {
        const [p] = await tx.select().from(periksa).where(eq(periksa.id, id)).for("update");
        if (!p) return TIADA;
        if (p.status === status && p.ringkasan === ringkasan) return { id };
        if (p.status !== "berjalan" && !(batal && p.status === "rencana")) return BERUBAH;
        const [{ n }] = await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM periksa_butir WHERE periksa_id = ${id}::uuid AND hasil = 'belum'`, tx);
        if (!batal && n) return tolak(409, `Masih ada ${n} baris yang belum diperiksa.`);
        await tx.update(periksa).set({ status, ringkasan, selesaiNama: a.nama, selesaiPada: new Date() }).where(eq(periksa.id, id));
        await catat(tx, "jadwal", id, status, a, { ringkasan });
        return { id };
    });
}

// ---------------------------------------------------------------- risiko (Q614-Q618) dan kewajiban (Q621, Q624)
const satuLima = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5;
const angkaBatas = (v: unknown) => (v === null || v === undefined ? null : typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e6 ? v : NaN);
/** Simpan baris yang bisa diubah: `versi` kosong = baru, selain itu harus sama dengan yang tersimpan. */
async function simpanBaris(tabel: typeof risiko | typeof kewajiban, entity: string, id: string, versi: string, isi: Isian, a: Aktor, larang?: (lama: Isian | undefined) => Tolak | null): Promise<object | Tolak> {
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(tabel).where(eq(tabel.id, id)), pada = new Date();
        if (lama && !versi) return isiSama(lama, isi) ? { id } : SUDAH_ADA;
        if (versi && (!lama || lama.diubahPada.toISOString() !== versi)) return BERUBAH;
        const t = larang?.(lama as Isian | undefined);
        if (t) return t;
        const oleh = { diubahNama: a.nama, diubahPada: pada };
        if (lama) await tx.update(tabel).set({ ...isi, ...oleh }).where(eq(tabel.id, id));
        else await tx.insert(tabel).values({ id, ...isi, dibuatNama: a.nama, dibuatPada: pada, ...oleh } as never);
        await catat(tx, entity, id, lama ? "ubah" : "buat", a, lama ? { semula: Object.fromEntries(Object.keys(isi).map((k) => [k, (lama as Isian)[k]])), menjadi: isi } : isi);
        return { id, versi: pada.toISOString() };
    });
}
export async function simpanRisiko(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), kategori = teks(b.kategori, 40), uraian = teks(b.uraian), akibat = teks(b.akibat), pic = teks(b.pic, 80), tindakan = teks(b.tindakan), ukuran = teks(b.ukuran, 40), batas = angkaBatas(b.batas), tinjau = tanggal(b.tinjau), status = b.status === "selesai" ? "selesai" : "aktif", catatan = teks(b.catatan);
    const { peluang, dampak, sisaPeluang, sisaDampak } = b;
    if (!id || !(KATEGORI_RISIKO as readonly string[]).includes(kategori) || (ukuran && !Object.hasOwn(UKURAN_RISIKO, ukuran)) || ![peluang, dampak, sisaPeluang, sisaDampak].every(satuLima)) return ASING;
    if (!uraian || !akibat || !pic || !tindakan || !tinjau) return tolak(400, "Isi risikonya, akibatnya, satu penanggung jawab, tindakannya, dan tanggal ditinjau lagi.");
    if (status === "aktif" && !b.versi && tinjau < hariIni) return tolak(400, "Tanggal ditinjau lagi mulai hari ini.");
    if (Number.isNaN(batas) || Boolean(ukuran) !== (batas !== null)) return tolak(400, "Angka yang dipantau dan batasnya harus diisi keduanya, atau dikosongkan keduanya.");
    if (status === "selesai" && !catatan) return tolak(400, "Tulis kenapa risiko ini sudah tidak berlaku.");
    if ((sisaPeluang as number) * (sisaDampak as number) > (peluang as number) * (dampak as number)) return tolak(400, "Nilai sesudah tindakan tidak bisa lebih besar daripada sebelumnya.");
    return simpanBaris(risiko, "risiko", id, teks(b.versi, 40), { kategori, uraian, akibat, pic, peluang, dampak, tindakan, sisaPeluang, sisaDampak, ukuran, batas, tinjau, status, catatan }, a,
        (l) => (a.atur || ((l?.ukuran ?? "") === ukuran && (l?.batas ?? null) === batas) ? null : tolak(403, "Batas risiko ditetapkan oleh yang mengatur Pemeriksaan.")));
}
export async function simpanKewajiban(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), kategori = teks(b.kategori, 40), nama = teks(b.nama, 160), jatuhTempo = tanggal(b.jatuhTempo), ulang = teks(b.ulang, 10) as Ulang, ingatHari = b.ingatHari, pic = teks(b.pic, 80), rujukan = teks(b.rujukan), tahan = b.tahan === true, status = b.status === "selesai" ? "selesai" : "aktif", catatan = teks(b.catatan);
    if (!id || !(KATEGORI_KEWAJIBAN as readonly string[]).includes(kategori) || !Object.hasOwn(ULANG, ulang)) return ASING;
    if (!nama || !jatuhTempo || !pic) return tolak(400, "Isi nama kewajiban, tanggal jatuh tempo, dan satu penanggung jawab.");
    if (!Number.isInteger(ingatHari) || (ingatHari as number) < 0 || (ingatHari as number) > 365) return tolak(400, "Pengingat 0 sampai 365 hari sebelumnya.");
    return simpanBaris(kewajiban, "kewajiban", id, teks(b.versi, 40), { kategori, nama, jatuhTempo, ulang, ingatHari, pic, rujukan, tahan, status, catatan }, a);
}
/** Kewajiban berulang pindah ke jatuh tempo berikutnya; yang sekali saja ditutup. */
export async function selesaikanKewajiban(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), catatan = teks(b.catatan), rujukan = teks(b.rujukan);
    if (!id) return ASING;
    if (!catatan) return tolak(400, "Tulis bukti atau nomor dokumen penyelesaiannya.");
    return db.transaction(async (tx) => {
        const [k] = await tx.select().from(kewajiban).where(eq(kewajiban.id, id)).for("update");
        if (!k) return TIADA;
        if (k.status !== "aktif" || k.diubahPada.toISOString() !== teks(b.versi, 40)) return BERUBAH;
        const berikut = jatuhTempoBerikut(k.jatuhTempo, k.ulang), isi = { ...(berikut ? { jatuhTempo: berikut } : { status: "selesai" as const }), catatan, rujukan: rujukan || k.rujukan, diubahNama: a.nama, diubahPada: new Date() };
        await tx.update(kewajiban).set(isi).where(eq(kewajiban.id, id));
        await catat(tx, "kewajiban", id, "selesai", a, { jatuhTempo: k.jatuhTempo, berikut, catatan, rujukan });
        return { id, berikut };
    });
}

// ---------------------------------------------------------------- batas pemeriksaan (Q613, Q617) dan laporan (Q631)
export async function simpanSetelan(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const isi = uraiSetelan(b), alasan = teks(b.alasan);
    if (!isi) return tolak(400, "Ada batas yang belum benar. Isi angka di antara 1 dan batas paling besarnya.");
    if (!alasan) return tolak(400, "Tulis alasan mengubah batasnya.");
    const pada = new Date(), ubah: KunciUji[] = [], h = await db.transaction(async (tx): Promise<object | Tolak> => {
        await kunci(tx);
        const lama = await muatSetelan(tx), nilai = { value: JSON.stringify({ ...isi, olehNama: a.nama }), updatedBy: a.id, updatedAt: pada };
        if (lama.versi !== teks(b.versi, 40)) return BERUBAH;
        await tx.insert(appSetting).values({ key: KUNCI_SETELAN, ...nilai }).onConflictDoUpdate({ target: appSetting.key, set: nilai });
        ubah.push(...UJI_SAH.filter((k) => lama.batas[k] !== isi.batas[k] || lama.mati.includes(k) !== isi.mati.includes(k)));
        await catat(tx, "setelan", KUNCI_SETELAN, "ubah", a, { semula: { batas: lama.batas, mati: lama.mati }, menjadi: isi, alasan });
        return { versi: pada.toISOString() };
    });
    // Hasilnya langsung mengikuti batas baru; pemeriksaan yang gagal dijalankan lagi oleh jadwal.
    if (!("galat" in h)) await jalankanUji(hariIni, ubah);
    return h;
}
/** `sama` = angkanya masih sama dengan yang tampil di layar pengesah. */
export async function terbitkanLaporan(b: Isian, isi: object, sama: boolean, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), bulan = teks(b.bulan, 7), catatan = teks(b.catatan, 2000);
    if (!id || !BULAN.test(bulan)) return ASING;
    if (!catatan) return tolak(400, "Tulis kesimpulan pemeriksa.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(laporanPeriksa).where(and(eq(laporanPeriksa.id, id)));
        if (lama) return isiSama(lama, { bulan, catatan }) ? { id } : SUDAH_ADA;
        if (!sama) return tolak(409, "Angka laporannya baru saja berubah. Tutup kotak ini, periksa angka terbarunya, lalu sahkan lagi.");
        await tx.insert(laporanPeriksa).values({ id, bulan, isi, catatan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "laporan", id, "terbit", a, { bulan, catatan });
        return { id };
    });
}
