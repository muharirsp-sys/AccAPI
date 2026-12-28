/*
 * Tujuan: Menulis daftar pemasok (owner Q478-Q482, Q491): pendaftaran, perubahan, keadaan, dan usulan yang diputuskan orang lain (pemasok baru, rekening, penggabungan).
 *   Rekening di sini tidak mengubah rekening pembayaran SPPD maupun Accurate.
 * Caller: app/api/pemasok, lib/umum/beli (pemasokBeli). Uji: ./pemasok-pg.test.ts. Dependensi: ./aturan, ./cermin (kodeBaru), lib/dokumen/berkas, lib/umum/dasar (kunci, catat).
 * Main Functions: akunPemasok, simpanPemasok, statusPemasok, ajukanUlang, usulRekening, usulGabung, bedakan, putusUsul, pemasokBeli. Side Effects: tulis pemasok, pemasok_accurate (hubungannya), pemasok_usul, pemasok_rekening, dokumen_berkas, umum_jejak; penggabungan juga memindahkan dokumen dan biaya rutin.
 */
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { dokumen, pemasok, pemasokAccurate, pemasokRekening, pemasokUsul, umumRutin } from "@/db/schema";
import { siapkanAsli, simpanAsli } from "@/lib/dokumen/berkas";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { catat, kunci } from "@/lib/umum/dasar";
import { BENTUK, IZIN_PEMASOK, KELOMPOK_PEMASOK, STATUS_PEMASOK, alurUsul, cariNama, dugaanSama, lebihKetat, normaNama, perluPeriksa, syaratKurang, syaratPemasok, tahanBeli, type Bentuk, type Ciri, type HakPemasok, type IsiGabung, type IsiRekening, type JenisUsul, type KelompokPemasok, type LangkahUsul, type StatusPemasok } from "./aturan";
import { kodeBaru } from "./cermin";

const DIUBAH = "Data pemasok diubah";
export type AktorPemasok = { id: string; nama: string; hak: HakPemasok };
export const hakPemasok = (izin: ReadonlySet<string>): HakPemasok => ({ lihat: izin.has(IZIN_PEMASOK.lihat), kelola: izin.has(IZIN_PEMASOK.kelola), sahkan: izin.has(IZIN_PEMASOK.sahkan) });
export const akunPemasok = (session: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): AktorPemasok => ({ id: session.user.id, nama: session.user.name ?? session.user.id, hak: hakPemasok(izin) });

/** Akun yang tidak boleh mengesahkan usulan `u`: pengusulnya. Untuk pendaftaran juga setiap orang yang pernah mengajukannya atau mengubah datanya sejak didaftarkan, supaya selalu ada orang kedua (Q482). Penggabungan pendaftaran yang belum disahkan ikut aturan yang sama. */
export const PIHAK = sql`(CASE WHEN u.jenis = 'periksa' OR (u.jenis = 'gabung' AND EXISTS (SELECT 1 FROM pemasok b WHERE b.id = u.pemasok_id AND b.sah_pada IS NULL)) THEN ARRAY(SELECT u.oleh_id UNION SELECT s.oleh_id FROM pemasok_usul s WHERE s.pemasok_id = u.pemasok_id AND s.jenis = 'periksa' UNION SELECT j.oleh_id FROM umum_jejak j WHERE j.ref_id = u.pemasok_id AND j.ket = ${DIUBAH}) ELSE ARRAY[u.oleh_id] END)`;
/** Ciri tiap pemasok yang masih berdiri sendiri, untuk mencari yang sama. */
export async function muatCiri(x?: Pick<Tx, "execute">): Promise<(Ciri & { kode: string })[]> {
    return baris<Ciri & { kode: string }>(sql`SELECT p.id, p.kode, p.nama, coalesce(nullif(p.npwp, ''), (SELECT max(npwp) FROM pemasok_accurate a WHERE a.pemasok_id = p.id), '') AS npwp, coalesce(nullif(p.telepon, ''), (SELECT max(telepon) FROM pemasok_accurate a WHERE a.pemasok_id = p.id), '') AS telepon,
        ARRAY(SELECT nomor FROM pemasok_rekening r WHERE r.pemasok_id = p.id AND r.selesai IS NULL UNION SELECT b ->> 'nomor' FROM pemasok_accurate a, jsonb_array_elements(a.bank) b WHERE a.pemasok_id = p.id) AS rekening FROM pemasok p WHERE p.gabung_ke IS NULL ORDER BY p.kode`, x);
}
const muat = async (tx: Pick<Tx, "select">, id: string) => (await tx.select().from(pemasok).where(eq(pemasok.id, id)))[0] ?? null;

export async function simpanPemasok(v: Isian, a: AktorPemasok): Promise<object | Tolak> {
    const id = idSah(v.id), kelompok = teks(v.kelompok, 20) as KelompokPemasok, bentuk = teks(v.bentuk, 10) as Bentuk, baru = v.baru === true, beda = teks(v.beda, 300), alasan = teks(v.alasan, 600);
    if (!id || !Object.hasOwn(KELOMPOK_PEMASOK, kelompok) || !Object.hasOwn(BENTUK, bentuk)) return ASING;
    const boleh = new Set(syaratPemasok(kelompok, bentuk).map((s) => s.nama)), syarat = [...new Set((Array.isArray(v.syarat) ? v.syarat : []).map((s) => teks(s, 100)))].filter((s) => boleh.has(s));
    const isi = { nama: teks(v.nama, 100), bentuk, kelompok, npwp: teks(v.npwp, 40), alamat: teks(v.alamat, 300), kontak: teks(v.kontak, 80), telepon: teks(v.telepon, 40), email: teks(v.email, 100), ket: teks(v.ket, 600), syarat };
    if (!isi.nama) return tolak(400, "Isi nama pemasoknya.");
    if (!normaNama(isi.nama)) return tolak(400, "Nama pemasoknya belum lengkap.");
    if (isi.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(isi.email)) return tolak(400, "Alamat emailnya belum benar.");
    if (baru && !alasan) return tolak(400, "Tulis untuk apa pemasok ini didaftarkan.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const ada = await muat(tx, id), pada = new Date();
        if (baru && ada) return isiSama(ada, isi) ? { id, kode: ada.kode } : SUDAH_ADA;
        if (!baru && (!ada || ada.gabungKe)) return ada ? BERUBAH : TIADA;
        if (ada && ada.diubahPada.toISOString() !== v.versi) return BERUBAH;
        if (ada && ada.nama !== isi.nama && (await tx.select({ id: pemasokAccurate.id }).from(pemasokAccurate).where(eq(pemasokAccurate.pemasokId, id))).length) return tolak(409, "Nama pemasok yang ada di Accurate mengikuti Accurate. Ubah di sana, lalu tunggu paling lama tiga jam.");
        // Penahanan dan pembatasan mengikuti namanya saat pembelian diketik, jadi yang tidak bisa melepasnya juga tidak bisa mengganti namanya.
        if (ada && ada.nama !== isi.nama && (ada.status === "terbatas" || tahanBeli(ada.status)) && !a.hak.sahkan) return tolak(403, `Pemasok ini berstatus ${STATUS_PEMASOK[ada.status].toLowerCase()}. ${ada.status === "mati" && !ada.sahPada ? "Kalau namanya salah ketik, daftarkan lagi dengan nama yang benar." : "Namanya hanya bisa diganti petugas yang juga boleh mengesahkan pemasok."}`);
        const semua = (await muatCiri(tx)).filter((c) => c.id !== id), [kembar] = semua.filter((c) => c.nama.toUpperCase() === isi.nama.toUpperCase());
        if (kembar) return tolak(409, `${isi.nama} sudah terdaftar sebagai ${kembar.kode}.`);
        const mirip = dugaanSama([{ id, nama: isi.nama, npwp: isi.npwp, telepon: isi.telepon, rekening: [] }, ...semua]).filter((d) => d.a === id || d.b === id).map((d) => { const c = semua.find((s) => s.id === (d.a === id ? d.b : d.a))!; return `${c.kode} ${c.nama} (${d.sebab.join(" dan ")} sama)`; });
        if (baru && mirip.length && !beda) return tolak(409, `Mirip dengan ${mirip.slice(0, 3).join(", ")}. Pakai yang sudah ada, atau tulis bedanya untuk tetap mendaftarkan.`);
        if (ada) {
            await tx.update(pemasok).set({ ...isi, diubahNama: a.nama, diubahPada: pada }).where(eq(pemasok.id, id));
            await catat(tx, id, DIUBAH, a, { lama: Object.fromEntries(Object.keys(isi).map((k) => [k, ada[k as keyof typeof isi]])), baru: isi });
            return { id, kode: ada.kode };
        }
        const kode = await kodeBaru(tx), kurang = syaratKurang(kelompok, bentuk, syarat);
        await tx.insert(pemasok).values({ id, kode, ...isi, dibuatNama: a.nama, dibuatPada: pada, diubahNama: a.nama, diubahPada: pada });
        await tx.insert(pemasokUsul).values({ id: crypto.randomUUID(), pemasokId: id, jenis: "periksa", isi: { periksa: { kurang } }, alasan: beda ? `${alasan} Bedanya dengan yang mirip: ${beda}` : alasan, olehId: a.id, olehNama: a.nama, pada });
        await catat(tx, id, `${kode} ${isi.nama} didaftarkan. ${alasan}${beda ? ` Mirip dengan ${mirip.join(", ")}: ${beda}` : ""}`, a, isi);
        return { id, kode };
    });
}
/** Hanya menahan pembelian baru; transaksi berjalan dan pembayarannya tidak tersentuh (Q491). */
export async function statusPemasok(v: Isian, a: AktorPemasok): Promise<object | Tolak> {
    const id = idSah(v.id), status = teks(v.status, 10) as StatusPemasok, ket = teks(v.ket, 600);
    if (!id || !Object.hasOwn(STATUS_PEMASOK, status)) return ASING;
    if (!ket) return tolak(400, "Tulis alasannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const p = await muat(tx, id);
        if (!p) return TIADA;
        if (p.gabungKe || p.diubahPada.toISOString() !== v.versi) return BERUBAH;
        if (perluPeriksa({ status: p.status, sah: p.sahPada })) return tolak(409, "Pendaftarannya belum pernah disahkan. Ajukan pemeriksaan ulang dulu.");
        if (p.status === status) return tolak(409, `Keadaannya memang sudah ${STATUS_PEMASOK[status].toLowerCase()}.`);
        await tx.update(pemasok).set({ status, statusKet: status === "aktif" ? "" : ket, diubahNama: a.nama, diubahPada: new Date() }).where(eq(pemasok.id, id));
        await catat(tx, id, `Keadaan diubah dari ${STATUS_PEMASOK[p.status].toLowerCase()} menjadi ${STATUS_PEMASOK[status].toLowerCase()}. ${ket}`, a);
        return { id };
    });
}

// ---------------------------------------------------------------- usulan (Q480, Q482)
const adaUsul = async (tx: Pick<Tx, "select">, pemasokId: string, jenis: JenisUsul) => (await tx.select({ id: pemasokUsul.id }).from(pemasokUsul).where(and(eq(pemasokUsul.pemasokId, pemasokId), eq(pemasokUsul.jenis, jenis), eq(pemasokUsul.status, "menunggu")))).length > 0;
/** Pendaftaran yang ditolak atau dibatalkan diperiksa lagi oleh orang lain. Sebelum disahkan, keadaannya tetap tidak dipakai. */
export async function ajukanUlang(v: Isian, a: AktorPemasok): Promise<object | Tolak> {
    const id = idSah(v.id), pemasokId = idSah(v.pemasokId), alasan = teks(v.alasan, 600);
    if (!id || !pemasokId) return ASING;
    if (!alasan) return tolak(400, "Tulis apa yang sudah dilengkapi atau berubah sejak ditolak.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(pemasokUsul).where(eq(pemasokUsul.id, id)), p = await muat(tx, pemasokId);
        if (ada) return ada.olehId === a.id && isiSama(ada, { pemasokId, jenis: "periksa", alasan }) ? { id } : SUDAH_ADA;
        if (!p) return TIADA;
        if (p.gabungKe || !perluPeriksa({ status: p.status, sah: p.sahPada })) return BERUBAH;
        if (await adaUsul(tx, pemasokId, "periksa")) return tolak(409, "Pemeriksaannya masih menunggu orang lain.");
        await tx.insert(pemasokUsul).values({ id, pemasokId, jenis: "periksa", isi: { periksa: { kurang: syaratKurang(p.kelompok, p.bentuk, p.syarat) } }, alasan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, pemasokId, `Diajukan untuk diperiksa ulang. ${alasan}`, a);
        return { id };
    });
}
export async function usulRekening(v: Isian, f: BerkasMasuk | null, a: AktorPemasok, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), pemasokId = idSah(v.pemasokId), alasan = teks(v.alasan, 600), isi: IsiRekening = { bank: teks(v.bank, 60).toUpperCase(), nomor: teks(v.nomor, 60).replace(/[\s.-]/g, ""), atasNama: teks(v.atasNama, 100), mulai: tanggal(v.mulai), gantiId: idSah(v.gantiId), pastikan: teks(v.pastikan, 300) };
    if (!id || !pemasokId) return ASING;
    if (!isi.bank || !isi.atasNama) return tolak(400, "Isi nama bank dan nama pemilik rekeningnya.");
    if (!/^[0-9]{5,30}$/.test(isi.nomor)) return tolak(400, "Nomor rekening 5 sampai 30 angka.");
    if (!isi.mulai || isi.mulai < hariIni) return tolak(400, "Isi tanggal mulai dipakainya, paling cepat hari ini.");
    if (!isi.pastikan) return tolak(400, "Tulis siapa yang dihubungi untuk memastikan, dan lewat nomor atau alamat yang mana. Pakai kontak lama, bukan yang ada di surat perubahan.");
    if (!alasan) return tolak(400, "Tulis alasannya.");
    const berkas = siapkanAsli(f);
    if (berkas && "galat" in berkas) return berkas;
    if (!berkas) return tolak(400, "Lampirkan surat atau bukti rekeningnya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(pemasokUsul).where(eq(pemasokUsul.id, id)), p = await muat(tx, pemasokId);
        if (ada) return ada.olehId === a.id && isiSama(ada, { pemasokId, isi: { rekening: isi }, alasan }) ? { id } : SUDAH_ADA;
        if (!p || p.gabungKe) return BERUBAH;
        if (await adaUsul(tx, pemasokId, "rekening")) return tolak(409, "Masih ada usulan rekening yang menunggu diperiksa.");
        const punya = await tx.select().from(pemasokRekening).where(and(eq(pemasokRekening.pemasokId, pemasokId), isNull(pemasokRekening.selesai)));
        if (isi.gantiId && !punya.some((r) => r.id === isi.gantiId)) return BERUBAH;
        if (punya.some((r) => r.nomor === isi.nomor && r.bank === isi.bank)) return tolak(409, "Rekening itu sudah dipakai untuk pemasok ini.");
        const [lain] = await baris<{ nama: string }>(sql`SELECT p.kode || ' ' || p.nama AS nama FROM pemasok p WHERE p.id <> ${pemasokId}::uuid AND p.gabung_ke IS NULL AND (EXISTS (SELECT 1 FROM pemasok_rekening r WHERE r.pemasok_id = p.id AND r.selesai IS NULL AND r.nomor = ${isi.nomor}) OR EXISTS (SELECT 1 FROM pemasok_accurate x, jsonb_array_elements(x.bank) b WHERE x.pemasok_id = p.id AND b ->> 'nomor' = ${isi.nomor})) LIMIT 1`, tx);
        if (lain && !teks(v.sama, 300)) return tolak(409, `Nomor rekening itu dipakai ${lain.nama}. Tulis sebabnya bila memang satu rekening untuk dua pemasok.`);
        await tx.insert(pemasokUsul).values({ id, pemasokId, jenis: "rekening", isi: { rekening: isi }, alasan: lain ? `${alasan} Rekening ini juga dipakai ${lain.nama}: ${teks(v.sama, 300)}` : alasan, berkasId: await simpanAsli(tx, berkas, a), olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, pemasokId, `Rekening ${isi.bank} berakhiran ${isi.nomor.slice(-4)} diusulkan. ${alasan}`, a);
        return { id };
    });
}
/** Yang ditahan tidak menjadi bebas dibeli hanya karena digabung ke pemasok yang aktif (Q491). */
const bedaKeadaan = (p: { nama: string; status: StatusPemasok }, ke: { nama: string; status: StatusPemasok }) => (lebihKetat(p.status, ke.status) ? tolak(409, `${p.nama} ${STATUS_PEMASOK[p.status].toLowerCase()}, sedangkan ${ke.nama} ${STATUS_PEMASOK[ke.status].toLowerCase()}. Samakan dulu keadaannya, supaya pembatasannya tidak hilang karena digabung.`) : null);
export async function usulGabung(v: Isian, a: AktorPemasok): Promise<object | Tolak> {
    const id = idSah(v.id), pemasokId = idSah(v.pemasokId), keId = idSah(v.keId), alasan = teks(v.alasan, 600);
    if (!id || !pemasokId || !keId || pemasokId === keId) return id && pemasokId && keId ? tolak(400, "Pilih pemasok lain sebagai tujuannya.") : ASING;
    if (!alasan) return tolak(400, "Tulis alasan keduanya dianggap pemasok yang sama.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(pemasokUsul).where(eq(pemasokUsul.id, id)), p = await muat(tx, pemasokId), ke = await muat(tx, keId);
        if (ada) return ada.olehId === a.id && ada.pemasokId === pemasokId && ada.isi.gabung?.keId === keId ? { id } : SUDAH_ADA;
        if (!p || !ke || p.gabungKe || ke.gabungKe) return BERUBAH;
        const beda = bedaKeadaan(p, ke);
        if (beda) return beda;
        if (await adaUsul(tx, pemasokId, "gabung")) return tolak(409, "Masih ada usulan penggabungan yang menunggu diperiksa.");
        const gabung: IsiGabung = { keId, keNama: `${ke.kode} ${ke.nama}` };
        await tx.insert(pemasokUsul).values({ id, pemasokId, jenis: "gabung", isi: { gabung }, alasan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, pemasokId, `Diusulkan digabung ke ${gabung.keNama}. ${alasan}`, a);
        return { id };
    });
}
/** Menyatakan dua pemasok yang mirip memang berbeda, supaya tidak ditanyakan lagi. */
export async function bedakan(v: Isian, a: AktorPemasok): Promise<object | Tolak> {
    const pemasokId = idSah(v.pemasokId), keId = idSah(v.keId), ket = teks(v.ket, 600), pada = new Date();
    if (!pemasokId || !keId || pemasokId === keId) return ASING;
    if (!ket) return tolak(400, "Tulis bedanya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const ke = await muat(tx, keId);
        if (!ke || !(await muat(tx, pemasokId))) return TIADA;
        await tx.insert(pemasokUsul).values({ id: crypto.randomUUID(), pemasokId, jenis: "gabung", isi: { gabung: { keId, keNama: `${ke.kode} ${ke.nama}` } }, alasan: "Dugaan pemasok yang sama", status: "batal", olehId: a.id, olehNama: a.nama, pada, putusId: a.id, putusNama: a.nama, putusPada: pada, putusKet: `Bukan pemasok yang sama. ${ket}` });
        await catat(tx, pemasokId, `Dipastikan berbeda dengan ${ke.kode} ${ke.nama}. ${ket}`, a);
        return { pemasokId };
    });
}
export async function putusUsul(v: Isian, a: AktorPemasok, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = teks(v.langkah, 10) as LangkahUsul, ket = teks(v.ket, 600);
    if (!id || !["sah", "ditolak", "batal"].includes(langkah)) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [u] = await tx.select().from(pemasokUsul).where(eq(pemasokUsul.id, id)), p = u ? await muat(tx, u.pemasokId) : null, pada = new Date();
        if (!u || !p) return TIADA;
        const [{ pihak }] = await baris<{ pihak: string[] }>(sql`SELECT ${PIHAK} AS pihak FROM pemasok_usul u WHERE u.id = ${id}::uuid`, tx);
        const salah = alurUsul(u.status, langkah, { pengusul: pihak.includes(a.id), kelola: a.hak.kelola, sahkan: a.hak.sahkan }, ket);
        if (salah) return tolak(409, salah);
        if (langkah === "sah" && u.jenis === "periksa") {
            const kurang = syaratKurang(p.kelompok, p.bentuk, p.syarat);
            if (kurang.length && !ket) return tolak(400, `Belum lengkap: ${kurang.join(", ")}. Tulis alasan mengesahkannya.`);
            await tx.update(pemasok).set({ sahNama: a.nama, sahPada: pada, diubahPada: pada, diubahNama: a.nama, ...(perluPeriksa({ status: p.status, sah: p.sahPada }) ? { status: "aktif" as const, statusKet: "" } : {}) }).where(eq(pemasok.id, p.id));
        }
        if (langkah !== "sah" && u.jenis === "periksa") await tx.update(pemasok).set({ status: "mati", statusKet: `Pendaftarannya ${langkah === "batal" ? "dibatalkan" : "ditolak"}. ${ket}`, diubahPada: pada, diubahNama: a.nama }).where(eq(pemasok.id, p.id));
        if (langkah === "sah" && u.jenis === "rekening") {
            const r = u.isi.rekening!, mulai = r.mulai < hariIni ? hariIni : r.mulai;
            if (r.gantiId) { const [g] = await tx.update(pemasokRekening).set({ selesai: mulai }).where(and(eq(pemasokRekening.id, r.gantiId), eq(pemasokRekening.pemasokId, p.id), isNull(pemasokRekening.selesai))).returning({ id: pemasokRekening.id }); if (!g) return BERUBAH; }
            await tx.insert(pemasokRekening).values({ id: crypto.randomUUID(), pemasokId: p.id, bank: r.bank, nomor: r.nomor, atasNama: r.atasNama, mulai, usulId: id });
        }
        if (langkah === "sah" && u.jenis === "gabung") {
            const ke = await muat(tx, u.isi.gabung!.keId);
            if (!ke || ke.gabungKe || p.gabungKe) return BERUBAH;
            const beda = bedaKeadaan(p, ke);
            if (beda) return beda;
            await tx.update(pemasok).set({ gabungKe: ke.id, diubahPada: pada, diubahNama: a.nama }).where(eq(pemasok.id, p.id));
            await tx.update(pemasok).set({ gabungKe: ke.id }).where(eq(pemasok.gabungKe, p.id));
            for (const t of [pemasokAccurate, pemasokRekening, dokumen, umumRutin]) await tx.update(t).set({ pemasokId: ke.id }).where(eq(t.pemasokId, p.id));
            await tx.update(pemasokUsul).set({ status: "batal", putusId: a.id, putusNama: a.nama, putusPada: pada, putusKet: `Digabung ke ${ke.kode}.` }).where(and(eq(pemasokUsul.pemasokId, p.id), eq(pemasokUsul.status, "menunggu"), ne(pemasokUsul.id, id)));
            await catat(tx, ke.id, `${p.kode} ${p.nama} digabung ke sini. ${u.alasan}`, a);
        }
        await tx.update(pemasokUsul).set({ status: langkah, putusId: a.id, putusNama: a.nama, putusPada: pada, putusKet: ket }).where(eq(pemasokUsul.id, id));
        const apa = u.jenis === "rekening" ? `Rekening ${u.isi.rekening!.bank} berakhiran ${u.isi.rekening!.nomor.slice(-4)}` : u.jenis === "gabung" ? `Penggabungan ke ${u.isi.gabung!.keNama}` : "Pendaftaran";
        await catat(tx, p.id, `${apa} ${{ sah: "disahkan", ditolak: "ditolak", batal: "dibatalkan" }[langkah]}${ket ? `. ${ket}` : ""}`, a);
        return { id };
    });
}

// ---------------------------------------------------------------- dipakai pembelian kantor
/** `sah` = pendaftarannya sudah diperiksa. `mirip` terisi bila nama ketikannya cocok dengan beberapa pemasok; keadaan yang dipakai lalu yang paling ketat. */
export type PemasokBeli = { id: string; kode: string; nama: string; status: StatusPemasok; statusKet: string; sah: boolean; mirip: string[] };
/** Pemasok tiap penawaran: menurut yang tersimpan, atau menurut namanya bila diketik. Yang sudah digabung diganti tujuannya. */
export async function pemasokBeli(tx: Pick<Tx, "select" | "execute">, t: readonly { pemasok: string; pemasokId?: string | null }[]): Promise<(PemasokBeli | null)[]> {
    const semua = await baris<Omit<PemasokBeli, "mirip"> & { asal: string[]; nama2: string[] }>(sql`SELECT p.id, p.kode, p.nama, p.status, p.status_ket AS "statusKet", p.sah_pada IS NOT NULL AS sah, ARRAY(SELECT g.id::text FROM pemasok g WHERE g.gabung_ke = p.id) AS asal, ARRAY(SELECT g.nama FROM pemasok g WHERE g.gabung_ke = p.id UNION SELECT x.nama FROM pemasok_accurate x WHERE x.pemasok_id = p.id) AS nama2 FROM pemasok p WHERE p.gabung_ke IS NULL ORDER BY p.kode`, tx);
    return t.map((x) => {
        const cocok = x.pemasokId ? semua.filter((s) => s.id === x.pemasokId || s.asal.includes(x.pemasokId!)) : cariNama(semua, x.pemasok);
        if (!cocok.length) return null;
        const r = cocok.reduce((y, z) => (lebihKetat(z.status, y.status) ? z : y));
        return { id: r.id, kode: r.kode, nama: r.nama, status: r.status, statusKet: r.statusKet, sah: r.sah, mirip: cocok.length > 1 ? cocok.map((s) => `${s.kode} ${s.nama}`) : [] };
    });
}
export const tolakPemasok = (p: PemasokBeli) => tolak(409, `${p.nama} ${tahanBeli(p.status) ? `berstatus ${STATUS_PEMASOK[p.status].toLowerCase()}: ${p.statusKet}` : "tidak bisa dipilih"}`);
