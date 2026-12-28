/*
 * Tujuan: Menulis pusat dokumen (owner Q521, Q541, Q542, Q734-Q742): mencatat, memperbarui sebagai versi baru, mengesahkan, mengakhiri, dan melacak dokumen fisiknya. Versi lama tetap berlaku sampai versi barunya disahkan, dan berkas aslinya tidak pernah ditimpa.
 * Caller: app/api/dokumen, ./luar. Uji: ../pemasok/pemasok-pg.test.ts. Dependensi: ./aturan, ./berkas, lib/umum/dasar (kunci, catat), lib/hr/dasar. Main Functions: akunDokumen, simpanDokumen, langkahDokumen, aturDokumen, pinjamDokumen, terimaLagi.
 * Side Effects: tulis dokumen, dokumen_berkas, umum_jejak (ref_id = rangkai).
 */
import { and, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { dokumen, dokumenTautan, dokumenTautanHalaman, pemasok, umumAset } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, karyawanAkun, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { tanggalWita } from "@/lib/tampil";
import { catat, karyawanAktif, kunci } from "@/lib/umum/dasar";
import { BERMASA, IZIN_DOKUMEN, JENIS_DOKUMEN, KE_STATUS, STATUS_DOKUMEN, alurDokumen, bolehBuka, uraiRingkas, type HakDokumen, type JenisDokumen, type LangkahDokumen } from "./aturan";
import { siapkanAsli, simpanAsli } from "./berkas";

export type AktorDokumen = { id: string; nama: string; karyawanId: string | null; hak: HakDokumen };
type Dokumen = typeof dokumen.$inferSelect;
export const hakDokumen = (izin: ReadonlySet<string>): HakDokumen => ({ lihat: izin.has(IZIN_DOKUMEN.lihat), kelola: izin.has(IZIN_DOKUMEN.kelola), sahkan: izin.has(IZIN_DOKUMEN.sahkan), rahasia: izin.has(IZIN_DOKUMEN.rahasia), bagikan: izin.has(IZIN_DOKUMEN.bagikan) });
export const akunDokumen = async (session: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): Promise<AktorDokumen> => ({ id: session.user.id, nama: session.user.name ?? session.user.id, karyawanId: (await karyawanAkun(session.user.id))?.id ?? null, hak: hakDokumen(izin) });
const PETUGAS = tolak(403, "Dokumen dicatat petugas dokumen.");
/** null = tidak ada, atau akun ini tidak boleh membukanya. */
export async function muatDokumen(tx: Pick<Tx, "select">, id: string, a: AktorDokumen): Promise<Dokumen | null> {
    const [d] = await tx.select().from(dokumen).where(eq(dokumen.id, id));
    return d && bolehBuka(d, a) ? d : null;
}
export const sebutDokumen = (d: Pick<Dokumen, "nomor" | "versi">) => `${d.nomor}${d.versi > 1 ? ` versi ${d.versi}` : ""}`;
/** Setiap catatan membawa versi yang dibicarakannya, supaya catatan versi rahasia bisa disembunyikan dari yang tidak boleh membukanya. */
export const catatVersi = (tx: Tx, d: Pick<Dokumen, "id" | "rangkai">, ket: string, a: { id: string; nama: string }, isi: object | null = null) => catat(tx, d.rangkai, ket, a, { versi: d.id, ...isi });
const tglAda = (v: unknown) => (v ? tanggal(v) : null);
/** Versi lain yang kerahasiaannya berbeda. Yang ditolak atau dibatalkan tidak ikut dibuka: isinya tidak pernah berlaku. */
const rahasiaLain = (rangkai: string, rahasia: boolean) => and(eq(dokumen.rangkai, rangkai), ne(dokumen.rahasia, rahasia), rahasia ? undefined : notInArray(dokumen.status, ["ditolak", "batal"]));
/** Membuka dokumen rahasia untuk umum hanya oleh yang mencatat semua versinya atau yang diberi izin dokumen rahasia. */
async function bolehDibuka(tx: Tx, rangkai: string, rahasia: boolean, a: AktorDokumen): Promise<Tolak | null> {
    if (rahasia || a.hak.rahasia) return null;
    const lain = await tx.select({ olehId: dokumen.olehId }).from(dokumen).where(rahasiaLain(rangkai, false));
    return lain.some((d) => d.olehId !== a.id) ? tolak(403, "Yang membuka dokumen rahasia untuk umum hanya pencatatnya atau yang diberi izin dokumen rahasia.") : null;
}
/** Kerahasiaannya satu untuk semua versi, supaya versi lama tidak membuka isi yang sudah dirahasiakan. Versi yang belum disahkan hanya menutup dirinya sendiri, jadi catatan yang batal tidak menyembunyikan dokumen yang berlaku. */
async function samakanRahasia(tx: Tx, rangkai: string, rahasia: boolean, a: AktorDokumen, pada: Date): Promise<string> {
    const n = (await tx.update(dokumen).set({ rahasia, diubahNama: a.nama, diubahPada: pada }).where(rahasiaLain(rangkai, rahasia)).returning({ id: dokumen.id })).length;
    if (rahasia) {
        // Dicabut, bukan sekadar tertutup: tautan yang sudah di tangan orang luar tidak boleh hidup lagi saat kerahasiaannya dibuka.
        const cabut = await tx.update(dokumenTautan).set({ cabutNama: a.nama, cabutPada: pada, cabutKet: "Dokumennya dijadikan rahasia" }).where(and(isNull(dokumenTautan.cabutPada), sql`${dokumenTautan.dokumenId} IN (SELECT id FROM dokumen WHERE rangkai = ${rangkai}::uuid)`)).returning({ id: dokumenTautan.id });
        if (cabut.length) await tx.delete(dokumenTautanHalaman).where(inArray(dokumenTautanHalaman.tautanId, cabut.map((t) => t.id)));
    }
    return !n ? "" : rahasia ? " Semua versinya dijadikan rahasia." : " Semua versinya tidak lagi rahasia.";
}

/** Catatan baru, versi baru (`gantiId` = versi yang berlaku), atau membetulkan yang belum diperiksa. */
export async function simpanDokumen(v: Isian, f: BerkasMasuk | null, a: AktorDokumen, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), gantiId = idSah(v.gantiId), baru = v.baru === true, jenis = teks(v.jenis, 20) as JenisDokumen, picId = idSah(v.picId) || null, pemasokId = idSah(v.pemasokId) || null, asetId = idSah(v.asetId) || null, beda = teks(v.beda, 300);
    const isi = { jenis, judul: teks(v.judul, 160), nomorAsli: teks(v.nomorAsli, 80), dari: teks(v.dari, 120), untuk: teks(v.untuk, 120), tanggal: tanggal(v.tanggal), mulai: tglAda(v.mulai), sampai: tglAda(v.sampai), tanpaBatas: v.tanpaBatas === true, bagian: teks(v.bagian, 80), picId, rahasia: v.rahasia === true, nilai: typeof v.nilai === "number" ? v.nilai : null, evaluasi: tglAda(v.evaluasi), ket: teks(v.ket, 1000), pemasokId, asetId, simpanDi: teks(v.simpanDi, 120) };
    if (!id || !Object.hasOwn(JENIS_DOKUMEN, jenis)) return id ? tolak(400, "Pilih jenis dokumennya.") : ASING;
    if (!a.hak.kelola) return PETUGAS;
    if (!isi.judul) return tolak(400, "Isi judul dokumennya.");
    if (!isi.tanggal || isi.tanggal > hariIni) return tolak(400, "Isi tanggal dokumennya, paling lambat hari ini.");
    if (isi.mulai === "" || isi.sampai === "" || isi.evaluasi === "") return tolak(400, "Tanggal berlakunya belum benar.");
    if (isi.mulai && isi.sampai && isi.sampai < isi.mulai) return tolak(400, "Tanggal berakhirnya harus sesudah tanggal mulai.");
    if (isi.tanpaBatas && isi.sampai) return tolak(400, "Pilih salah satu: ada tanggal berakhirnya, atau tanpa batas waktu.");
    if (isi.nilai !== null && !(Number.isInteger(isi.nilai) && isi.nilai >= 0 && isi.nilai <= 1e13)) return tolak(400, "Nilainya harus angka bulat, atau kosong.");
    const berkas = siapkanAsli(f), ringkas = uraiRingkas(jenis, v.ringkas);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(dokumen).where(eq(dokumen.id, id)), pada = new Date(), semua = { ...isi, ringkas };
        if (baru && ada) return ada.olehId === a.id && isiSama(ada, semua) ? { id, nomor: ada.nomor } : SUDAH_ADA;
        if (!baru && (!ada || !bolehBuka(ada, a))) return TIADA;
        if (ada && ada.status !== "diterima") return tolak(409, `${sebutDokumen(ada)} sudah ${STATUS_DOKUMEN[ada.status].toLowerCase()}. Perubahan isinya dicatat sebagai versi baru.`);
        if (ada && ada.diubahPada.toISOString() !== v.versi) return BERUBAH;
        const lama = gantiId ? await muatDokumen(tx, gantiId, a) : null;
        if (gantiId && !lama) return TIADA;
        if (lama && lama.status !== "berlaku") return BERUBAH;
        const rangkai = ada?.rangkai ?? lama?.rangkai ?? id;
        if (lama) { const [tunggu] = await tx.select({ versi: dokumen.versi }).from(dokumen).where(and(eq(dokumen.rangkai, rangkai), eq(dokumen.status, "diterima"))); if (tunggu) return tolak(409, `Versi ${tunggu.versi} masih menunggu diperiksa. Selesaikan itu dulu.`); }
        if (picId && picId !== ada?.picId && !(await karyawanAktif(tx, picId, hariIni))) return tolak(409, "Penanggung jawabnya tidak ditemukan atau sudah tidak bekerja.");
        if (pemasokId) { const [p] = await tx.select({ ke: pemasok.gabungKe }).from(pemasok).where(eq(pemasok.id, pemasokId)); if (!p || p.ke) return tolak(409, "Pemasoknya tidak ditemukan. Pilih lagi."); }
        if (asetId && !(await tx.select({ id: umumAset.id }).from(umumAset).where(eq(umumAset.id, asetId))).length) return tolak(409, "Asetnya tidak ditemukan. Pilih lagi.");
        // Dokumen yang sama bisa datang dari beberapa jalan (Q738). Berkas yang sama persis, atau nomor surat dan pengirim yang sama.
        const [kembar] = await baris<{ nomor: string; versi: number; rahasia: boolean; picId: string | null; olehId: string; berkas: boolean; satu: boolean }>(sql`SELECT d.nomor, d.versi, d.rahasia, d.pic_id AS "picId", d.oleh_id AS "olehId", coalesce(b.sidik = ${berkas?.sidik ?? null}, false) AS berkas, d.rangkai = ${rangkai}::uuid AS satu FROM dokumen d LEFT JOIN dokumen_berkas b ON b.id = d.berkas_id
            WHERE d.id <> ${id}::uuid AND d.status NOT IN ('ditolak', 'batal') AND (b.sidik = ${berkas?.sidik ?? null} OR (d.rangkai <> ${rangkai}::uuid AND ${isi.nomorAsli} <> '' AND upper(d.nomor_asli) = ${isi.nomorAsli.toUpperCase()} AND upper(d.dari) = ${isi.dari.toUpperCase()})) ORDER BY berkas DESC, d.pada DESC LIMIT 1`, tx), terlihat = kembar && bolehBuka(kembar, a);
        // Dokumen rahasia tidak disebut nomornya kepada yang tidak boleh membukanya.
        if (kembar && !beda) return tolak(409, `${kembar.berkas ? "Berkasnya sama persis" : "Nomor surat dan pengirimnya sama"} dengan ${terlihat ? sebutDokumen(kembar) : "dokumen yang tidak bisa Anda buka"}. ${!terlihat ? "Tanyakan ke yang diberi izin dokumen rahasia, atau tulis bedanya." : kembar.satu ? "Lampirkan berkas versi barunya, atau tulis bedanya." : "Kalau suratnya memang sama, catat \"Diterima lagi\" di sana. Kalau berbeda, tulis bedanya."}`);
        const tertutup = (ada ?? lama)?.rahasia ?? isi.rahasia, tolakRahasia = await bolehDibuka(tx, rangkai, isi.rahasia, a);
        if (tolakRahasia) return tolakRahasia;
        const berkasId = await simpanAsli(tx, berkas, a), tambah = { ...semua, tanggal: isi.tanggal, diubahNama: a.nama, diubahPada: pada, ...(berkasId ? { berkasId } : {}) }, akhiran = `${tertutup === isi.rahasia ? "" : isi.rahasia ? " Versi ini rahasia." : " Versi ini tidak rahasia."}${beda ? ` Mirip dengan ${terlihat && !kembar.rahasia ? sebutDokumen(kembar) : "dokumen lain"}: ${beda}` : ""}`;
        if (ada) {
            await tx.update(dokumen).set(tambah).where(eq(dokumen.id, id));
            await catatVersi(tx, ada, `Catatan ${sebutDokumen(ada)} dibetulkan.${berkasId ? " Berkasnya diganti, yang lama tetap tersimpan." : ""}${akhiran}`, a, { lama: Object.fromEntries(Object.keys(semua).map((k) => [k, ada[k as keyof typeof semua]])), berkasLama: berkasId ? ada.berkasId : undefined });
            return { id, nomor: ada.nomor };
        }
        const versi = lama ? (await baris<{ n: number }>(sql`SELECT max(versi) + 1 AS n FROM dokumen WHERE rangkai = ${rangkai}::uuid`, tx))[0].n : 1, nomor = lama?.nomor ?? await nomorDokumen(tx, hariIni);
        await tx.insert(dokumen).values({ id, rangkai, versi, nomor, ...tambah, olehId: a.id, olehNama: a.nama, pada });
        await catatVersi(tx, { id, rangkai }, lama ? `Versi ${versi} dicatat. Versi ${lama.versi} tetap berlaku sampai versi ini disahkan.${akhiran}` : `${nomor} dicatat: ${JENIS_DOKUMEN[jenis].toLowerCase()}${isi.dari ? ` dari ${isi.dari}` : ""}.${akhiran}`, a);
        return { id, nomor };
    });
}
async function nomorDokumen(tx: Tx, hariIni: string): Promise<string> {
    const awal = `DK-${hariIni.slice(0, 4)}-`, [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substr(nomor, 9)::int), 0) + 1 AS n FROM dokumen WHERE nomor LIKE ${`${awal}%`}`, tx);
    return awal + String(n).padStart(3, "0");
}
/** Disahkan, ditolak, dibatalkan, atau diakhiri. Mengesahkan versi baru sekaligus mengganti versi yang berlaku. */
export async function langkahDokumen(v: Isian, a: AktorDokumen, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = teks(v.langkah, 10) as LangkahDokumen, ket = teks(v.ket, 600);
    if (!id || !Object.hasOwn(KE_STATUS, langkah)) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const d = await muatDokumen(tx, id, a), pada = new Date();
        let tutup = "";
        if (!d) return TIADA;
        const salah = alurDokumen(d.status, langkah, { pencatat: d.olehId === a.id, kelola: a.hak.kelola, sahkan: a.hak.sahkan }, ket);
        if (salah) return tolak(409, salah);
        if (d.diubahPada.toISOString() !== v.versi) return BERUBAH;
        if (langkah === "sah") {
            if (BERMASA.includes(d.jenis) && !d.sampai && !d.tanpaBatas) return tolak(409, "Isi tanggal berakhirnya, atau nyatakan tanpa batas waktu, sebelum disahkan.");
            if (d.sampai && d.sampai < hariIni && !ket) return tolak(400, `Masa berlakunya sudah lewat sejak ${tanggalWita(d.sampai)}. Tulis alasan mengesahkannya.`);
            const [lama] = await tx.select().from(dokumen).where(and(eq(dokumen.rangkai, d.rangkai), eq(dokumen.status, "berlaku"), ne(dokumen.id, id)));
            // Dua versi tidak pernah berlaku bersamaan, dan versi lama tidak berhenti sebelum waktunya.
            if (lama && d.mulai && d.mulai > hariIni) return tolak(409, `Versi ini baru mulai ${tanggalWita(d.mulai)}. Sahkan pada tanggal itu, supaya versi ${lama.versi} tetap berlaku sampai saat itu.`);
            const tolakRahasia = await bolehDibuka(tx, d.rangkai, d.rahasia, a);
            if (tolakRahasia) return tolakRahasia;
            if (lama) await tx.update(dokumen).set({ status: "diganti", statusKet: `Diganti versi ${d.versi}`, diubahPada: pada, diubahNama: a.nama }).where(eq(dokumen.id, lama.id));
            tutup = await samakanRahasia(tx, d.rangkai, d.rahasia, a, pada);
        }
        await tx.update(dokumen).set({ status: KE_STATUS[langkah], statusKet: ket, putusId: a.id, putusNama: a.nama, putusPada: pada, diubahPada: pada, diubahNama: a.nama }).where(eq(dokumen.id, id));
        await catatVersi(tx, d, `${sebutDokumen(d)} ${{ sah: "disahkan dan berlaku", tolak: "ditolak", batal: "dibatalkan", akhiri: "diakhiri" }[langkah]}${ket ? `. ${ket}` : ""}${tutup && !/[.!?]$/.test(ket) ? "." : ""}${tutup}`, a);
        return { id };
    });
}
/** Yang mengurusnya boleh berubah tanpa versi baru: penanggung jawab, bagian, tempat simpan, tanggal ditinjau, catatan, dan kerahasiaannya. */
export async function aturDokumen(v: Isian, a: AktorDokumen, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), isi = { picId: idSah(v.picId) || null, bagian: teks(v.bagian, 80), simpanDi: teks(v.simpanDi, 120), evaluasi: tglAda(v.evaluasi), ket: teks(v.ket, 1000), rahasia: v.rahasia === true };
    if (!id) return ASING;
    if (!a.hak.kelola) return PETUGAS;
    if (isi.evaluasi === "") return tolak(400, "Tanggal ditinjaunya belum benar.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const d = await muatDokumen(tx, id, a);
        if (!d) return TIADA;
        if (d.status !== "berlaku" || d.diubahPada.toISOString() !== v.versi) return BERUBAH;
        const orang = isi.picId && isi.picId !== d.picId ? await karyawanAktif(tx, isi.picId, hariIni) : null;
        if (isi.picId && isi.picId !== d.picId && !orang) return tolak(409, "Penanggung jawabnya tidak ditemukan atau sudah tidak bekerja.");
        const ubah = [isi.picId !== d.picId && (orang ? `penanggung jawab menjadi ${orang.nama}` : "penanggung jawab dikosongkan"), isi.bagian !== d.bagian && `bagian menjadi ${isi.bagian || "kosong"}`, isi.simpanDi !== d.simpanDi && `tempat simpan menjadi ${isi.simpanDi || "kosong"}`, isi.evaluasi !== d.evaluasi && (isi.evaluasi ? `ditinjau lagi ${tanggalWita(isi.evaluasi)}` : "tanggal ditinjau dikosongkan"), isi.rahasia !== d.rahasia && (isi.rahasia ? "semua versinya dijadikan rahasia" : "semua versinya tidak lagi rahasia"), isi.ket !== d.ket && "catatan diubah"].filter((x): x is string => Boolean(x));
        if (!ubah.length) return { id };
        const pada = new Date(), tolakRahasia = isi.rahasia === d.rahasia ? null : await bolehDibuka(tx, d.rangkai, isi.rahasia, a);
        if (tolakRahasia) return tolakRahasia;
        if (isi.rahasia !== d.rahasia) await samakanRahasia(tx, d.rangkai, isi.rahasia, a, pada);
        await tx.update(dokumen).set({ ...isi, diubahNama: a.nama, diubahPada: pada }).where(eq(dokumen.id, id));
        await catatVersi(tx, d, `${sebutDokumen(d)}: ${ubah.join(", ")}`, a, isi.ket !== d.ket ? { ketLama: d.ket } : null);
        return { id };
    });
}
/** Dokumen fisik dipinjam (`karyawanId` diisi) atau dikembalikan (Q742). */
export async function pinjamDokumen(v: Isian, a: AktorDokumen, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId) || null, ket = teks(v.ket, 300), simpanDi = teks(v.simpanDi, 120), pada = new Date();
    if (!id) return ASING;
    if (!a.hak.kelola) return PETUGAS;
    if (karyawanId ? !ket : !simpanDi) return tolak(400, karyawanId ? "Tulis untuk apa dokumennya dipinjam." : "Isi tempat dokumennya disimpan lagi.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const d = await muatDokumen(tx, id, a);
        if (!d) return TIADA;
        if (karyawanId) {
            if (d.pinjamId) return d.pinjamId === karyawanId && d.pinjamKet === ket ? { id } : tolak(409, "Dokumen aslinya masih dipinjam. Catat dulu pengembaliannya.");
            if (!d.simpanDi) return tolak(409, "Tempat dokumen aslinya belum diisi, jadi belum bisa dipinjamkan.");
            const orang = await karyawanAktif(tx, karyawanId, hariIni);
            if (!orang) return tolak(409, "Karyawan itu tidak ditemukan atau sudah tidak bekerja.");
            await tx.update(dokumen).set({ pinjamId: karyawanId, pinjamPada: pada, pinjamKet: ket, diubahPada: pada, diubahNama: a.nama }).where(eq(dokumen.id, id));
            await catatVersi(tx, d, `Dokumen asli ${sebutDokumen(d)} dipinjam ${orang.nama} dari ${d.simpanDi}. ${ket}`, a);
            return { id };
        }
        if (!d.pinjamId) return d.simpanDi === simpanDi ? { id } : tolak(409, "Dokumen aslinya tidak sedang dipinjam. Muat ulang layar.");
        await tx.update(dokumen).set({ pinjamId: null, pinjamPada: null, pinjamKet: "", simpanDi, diubahPada: pada, diubahNama: a.nama }).where(eq(dokumen.id, id));
        await catatVersi(tx, d, `Dokumen asli ${sebutDokumen(d)} kembali, disimpan di ${simpanDi}${ket ? `. ${ket}` : ""}`, a);
        return { id };
    });
}
/** Dokumen yang sama datang lagi lewat jalan lain: riwayatnya bertambah, dokumennya tetap satu (Q738). */
export async function terimaLagi(v: Isian, a: AktorDokumen, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), lewat = teks(v.lewat, 60), dari = teks(v.dari, 120), tgl = tanggal(v.tanggal), ket = teks(v.ket, 300);
    if (!id) return ASING;
    if (!a.hak.kelola) return PETUGAS;
    if (!lewat || !dari) return tolak(400, lewat ? "Isi pengirimnya." : "Isi lewat apa dokumennya datang, misalnya email atau diantar.");
    if (!tgl || tgl > hariIni) return tolak(400, "Isi tanggal diterimanya, paling lambat hari ini.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const d = await muatDokumen(tx, id, a), kalimat = `Diterima lagi ${tanggalWita(tgl)} lewat ${lewat} dari ${dari}${ket ? `. ${ket}` : ""}`;
        if (!d) return TIADA;
        if (!(await baris(sql`SELECT 1 FROM umum_jejak WHERE ref_id = ${d.rangkai}::uuid AND ket = ${kalimat} LIMIT 1`, tx)).length) await catatVersi(tx, d, kalimat, a);
        return { id };
    });
}
