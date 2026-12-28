/*
 * Tujuan: Menulis rancangan Alur Kerja (owner Q814-Q823): menyusun, mencoba di atas kertas, mengajukan, mengesahkan oleh orang lain, versi baru yang menutup versi lama, penghentian, dan langkah bersama yang dipakai berulang.
 *   Pekerjaan yang sedang berjalan tidak pernah ikut berubah; pemindahannya ada di ./kerja.
 * Caller: app/api/alur, lib/persetujuan/db. Uji: ./alur-pg.test.ts. Dependensi: ./{aturan,peran}, lib/aturan/aturan, lib/pemulihan/jejak. Main Functions: simpan, cobaRancangan, ajukan, tarik, batal, kembalikan, sahkan, henti, salin, simpanBersama. Side Effects: tulis alur, alur_bersama, kontrol_audit_log.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { accessGroup, alur, alurBersama, hrBagian, hrJabatan } from "@/db/schema";
import { bukaVersi, lihatAturan, teksMasa, tutupVersi } from "@/lib/aturan/aturan";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { AKTIF, ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import { paragraf } from "@/lib/hr/setelan";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { BATAS_ALUR as B, SIAPA_MULAI, bacaJam, bacaLangkah, bacaPetugas, kurangCoba, langkahVersi, namaPetugas, periksaAlur, punyaDaftar, telusuri, type AktorAlur, type LangkahVersi, type Pemulai, type Percobaan, type Petugas } from "./aturan";
import { PERAN, kunciPemulai, kunciPetugas, orangKunci } from "./peran";

const A = alur, M = alurBersama;
export const ALASAN = 5;
export type Alur = typeof alur.$inferSelect;
export type Bersama = typeof alurBersama.$inferSelect;
/** Riwayatnya menyatu untuk semua versi satu alur. */
export const ENTITAS = "alur", ENTITAS_BERSAMA = "alur_bersama";
const jejak = (tx: Tx, kode: string, ket: string, a: AktorAlur, isi: unknown = null) => tulisJejak(tx, ENTITAS, kode, ket, a, isi);
const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('alur'))`);
export const orangAktif = async (tx: Tx, id: string) => (id ? (await baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE u.id = ${id} AND ${AKTIF}`, tx))[0] : undefined);
const BUKAN = tolak(409, "Alur ini sudah berubah keadaannya, atau bukan bagian Anda untuk mengerjakannya. Muat ulang layar."), SUSUN = tolak(403, "Akun Anda belum diberi izin menyusun alur kerja. Hubungi Admin.");

/** Membaca alurnya dalam kunci, memastikan boleh dilihat, versinya sama, dan langkahnya tersedia. */
const ubah = <T extends object>(v: Isian, a: AktorAlur, hariIni: string, langkah: LangkahVersi, f: (tx: Tx, r: Alur) => Promise<T | Tolak>) => jalankan(async (tx) => {
    const id = idSah(v.id);
    if (!id) return ASING;
    await kunci(tx);
    const [r] = await tx.select().from(A).where(eq(A.id, id));
    if (!r || !lihatAturan(r, a)) return TIADA;
    if (r.versi !== v.versi) return BERUBAH;
    return langkahVersi(r, a, hariIni).includes(langkah) ? f(tx, r) : BUKAN;
});
const tulis = (tx: Tx, r: Alur, isi: Partial<Alur>) => tx.update(A).set({ ...isi, versi: r.versi + 1 }).where(eq(A.id, r.id));

// ---------------------------------------------------------------- rancangan
/** Jabatan, bagian, dan grup yang bisa dipilih. Namanya selalu dari sini, bukan dari kiriman layar. */
export async function pilihanPetugas(x: Pick<Tx, "select">): Promise<Record<"jabatan" | "bagian" | "grup", { id: string; nama: string }[]>> {
    const [j, b, g] = [await x.select({ id: hrJabatan.id, nama: hrJabatan.nama, bagian: hrBagian.nama }).from(hrJabatan).innerJoin(hrBagian, eq(hrBagian.id, hrJabatan.bagianId)).where(eq(hrJabatan.aktif, true)).orderBy(hrJabatan.tingkat, hrJabatan.nama), await x.select({ id: hrBagian.id, nama: hrBagian.nama }).from(hrBagian).where(eq(hrBagian.aktif, true)).orderBy(hrBagian.nama), await x.select({ id: accessGroup.id, nama: accessGroup.name }).from(accessGroup).orderBy(accessGroup.name)];
    // Nama jabatan bisa sama di dua bagian.
    const ganda = new Set(j.map((r) => r.nama).filter((n, i, s) => s.indexOf(n) !== i));
    return { jabatan: j.map((r) => ({ id: r.id, nama: ganda.has(r.nama) ? `${r.nama} (${r.bagian})` : r.nama })), bagian: b, grup: g };
}
type Pilihan = Awaited<ReturnType<typeof pilihanPetugas>>;
const isiNama = (p: Petugas, ada: Pilihan): Petugas | null => { if (!punyaDaftar(p.jenis)) return p; const o = ada[p.jenis as keyof Pilihan].find((x) => x.id === p.id); return o ? { ...p, nama: o.nama } : null; };
function bacaPemulai(v: unknown, ada: Pilihan): Pemulai | null {
    const p = (v ?? {}) as Isian;
    if (p.jenis === "semua") return { jenis: "semua", id: "", nama: "" };
    const o = typeof p.jenis === "string" && Object.hasOwn(SIAPA_MULAI, p.jenis) ? ada[p.jenis as keyof Pilihan].find((x) => x.id === p.id) : undefined;
    return o ? { jenis: p.jenis as keyof Pilihan, id: o.id, nama: o.nama } : null;
}
/** Membuat atau mengubah rancangan. Percobaan lama dibuang karena isinya sudah berbeda. */
export async function simpan(v: Isian, a: AktorAlur, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), nama = teks(v.nama, B.nama), tujuan = paragraf(v.tujuan, B.tujuan), mulai = tanggal(v.mulai), sampai = v.sampai ? tanggal(v.sampai) : null, mentah = bacaLangkah(v.langkah);
    if (!id) return ASING;
    if (!a.susun) return SUSUN;
    if (!nama || !tujuan) return tolak(400, "Isi nama alur dan kegunaannya.");
    if (typeof mentah === "string") return tolak(400, mentah);
    if (!mulai || (v.sampai && !sampai) || (sampai && sampai < mulai)) return tolak(400, "Isi tanggal mulai, dan tanggal selesai yang tidak lebih awal.");
    if (sampai && sampai < hariIni) return tolak(400, "Tanggal selesainya sudah lewat.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(A).where(eq(A.id, id)), pemilik = await orangAktif(tx, teks(v.pemilikId, 100)), ada = await pilihanPetugas(tx), pemulai = bacaPemulai(v.pemulai, ada), langkah = [];
        if (!pemilik) return tolak(400, "Pilih penanggung jawab alurnya.");
        if (!pemulai) return tolak(400, "Pilih siapa yang boleh memulai.");
        for (const l of mentah) {
            const petugas = isiNama(l.petugas, ada);
            if (!petugas) return tolak(400, `Petugas langkah "${l.nama}" sudah tidak ada. Pilih lagi.`);
            langkah.push({ ...l, petugas });
        }
        const isi = { nama, tujuan, langkah, pemulai, pemilikId: pemilik.id, pemilikNama: pemilik.nama, mulai, sampai, ubahKet: teks(v.ubahKet, B.catatan) };
        if (!r) {
            if (v.versi !== undefined && v.versi !== null) return TIADA;
            const bulan = hariIni.slice(0, 7).replace("-", ""), [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(split_part(nomor, '-', 3)::int), 0) + 1 AS n FROM alur WHERE nomor LIKE ${`AL-${bulan}-%`}`, tx), nomor = `AL-${bulan}-${String(n).padStart(3, "0")}`;
            await tx.insert(A).values({ id, kode: id, ke: 1, nomor, ...isi, ubahKet: "", status: "draf", olehId: a.id, olehNama: a.nama, dibuatPada: new Date() });
            await jejak(tx, id, "Rancangan dibuat", a);
            return { id, versi: 1 };
        }
        if (!lihatAturan(r, a)) return TIADA;
        // Kiriman pertama yang terulang karena jaringan putus.
        if (v.versi === undefined || v.versi === null) return r.olehId === a.id && r.versi === 1 && isiSama(r, { ...isi, ubahKet: "" }) ? { id, versi: 1 } : SUDAH_ADA;
        if (r.versi !== v.versi) return BERUBAH;
        if (!langkahVersi(r, a, hariIni).includes("ubah")) return BUKAN;
        await tulis(tx, r, { ...isi, ubahKet: r.ke > 1 ? isi.ubahKet : "", coba: null });
        return { id, versi: r.versi + 1 };
    });
}

// ---------------------------------------------------------------- percobaan dan pengesahan
/** Mencoba semua pilihan hasil di atas kertas dan mencari siapa yang akan menerima tiap langkah hari ini. Tidak membuat pekerjaan. */
export async function coba(r: Pick<Alur, "langkah" | "pemulai">, hariIni: string, tx: Pick<Tx, "execute">): Promise<Percobaan> {
    const salah = periksaAlur(r.langkah), mulai = kunciPemulai(r.pemulai), per = (p: Petugas) => kunciPetugas(p, { id: "", nama: "" }).kunci;
    const orang = await orangKunci([...r.langkah.filter((l) => punyaDaftar(l.petugas.jenis)).map((l) => per(l.petugas)), ...(mulai ? [mulai] : [])], hariIni, tx);
    const [tanpa] = r.langkah.some((l) => l.petugas.jenis === "atasan") ? await baris<{ semua: number; tanpa: number }>(sql`${PERAN(hariIni)} SELECT count(*)::int AS semua, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM peran b WHERE b.kunci = 'atasan:' || p.id))::int AS tanpa FROM peran p WHERE p.kunci = ${mulai ?? sql`'akun:' || p.id`}`, tx) : [];
    if (mulai && !orang.has(mulai)) salah.push(`Belum ada orang yang bisa memulai: ${SIAPA_MULAI[r.pemulai.jenis]} ${r.pemulai.nama} belum dipegang akun yang aktif.`);
    const petugas = r.langkah.map((l) => {
        if (!punyaDaftar(l.petugas.jenis)) return { langkah: l.nama, nama: [], jumlah: 0, ket: l.petugas.jenis === "pemulai" ? "Orang yang memulai" : `Atasan orang yang memulai${tanpa?.tanpa ? `. ${tanpa.tanpa} dari ${tanpa.semua} orang yang boleh memulai belum punya atasan di data karyawan, jadi belum bisa memulai` : ""}` };
        const o = orang.get(per(l.petugas)) ?? [];
        if (!o.length) salah.push(`Langkah "${l.nama}" belum ada petugasnya: ${namaPetugas(l.petugas)} belum dipegang akun yang aktif.`);
        return { langkah: l.nama, nama: o.slice(0, 5).map((x) => x.nama), jumlah: o.length, ket: "" };
    });
    if (tanpa && tanpa.semua > 0 && tanpa.tanpa === tanpa.semua) salah.push("Semua orang yang boleh memulai belum punya atasan di data karyawan.");
    return { ...telusuri(r.langkah), pada: new Date().toISOString(), petugas, salah };
}
export const cobaRancangan = (v: Isian, a: AktorAlur, hariIni: string): Promise<{ id: string; versi: number; coba: Percobaan } | Tolak> => jalankan(async (tx) => {
    const id = idSah(v.id), [r] = id ? await tx.select().from(A).where(eq(A.id, id)) : [];
    if (!r || !lihatAturan(r, a)) return TIADA;
    if (r.versi !== v.versi) return BERUBAH;
    const langkah = langkahVersi(r, a, hariIni);
    if (!langkah.includes("ubah") && !langkah.includes("putus")) return BUKAN;
    const c = await coba(r, hariIni, tx), masuk = await tx.update(A).set({ coba: c, versi: r.versi + 1 }).where(and(eq(A.id, r.id), eq(A.versi, r.versi))).returning({ id: A.id });
    return masuk.length ? { id: r.id, versi: r.versi + 1, coba: c } : BERUBAH;
});
/** Dicoba lagi terhadap petugas saat ini. Yang menahan adalah hitungannya, bukan AI. */
async function ujiLagi(tx: Tx, r: Alur, hariIni: string): Promise<{ coba: Percobaan } | Tolak> {
    if (r.sampai && r.sampai < hariIni) return tolak(400, "Tanggal selesainya sudah lewat.");
    const c = await coba(r, hariIni, tx), kurang = kurangCoba(c);
    return kurang.length ? tolak(409, kurang.join(" ")) : { coba: c };
}
export const ajukan = (v: Isian, a: AktorAlur, hariIni: string) => ubah(v, a, hariIni, "ajukan", async (tx, r) => {
    if (r.ke > 1 && r.ubahKet.length < ALASAN) return tolak(400, "Tulis apa yang berubah dari versi sebelumnya dan alasannya.");
    const c = await ujiLagi(tx, r, hariIni);
    if ("galat" in c) return c;
    await tulis(tx, r, { status: "ajukan", coba: c.coba, catatan: "", diajukanPada: new Date() });
    await jejak(tx, r.kode, `Versi ${r.ke} diajukan`, a);
    return { id: r.id };
});
export const tarik = (v: Isian, a: AktorAlur, hariIni: string) => ubah(v, a, hariIni, "tarik", async (tx, r) => {
    await tulis(tx, r, { status: "draf" });
    await jejak(tx, r.kode, `Versi ${r.ke} ditarik penyusunnya`, a);
    return { id: r.id };
});
export const batal = (v: Isian, a: AktorAlur, hariIni: string) => ubah(v, a, hariIni, "batal", async (tx, r) => {
    await tulis(tx, r, { status: "batal" });
    await jejak(tx, r.kode, `Rancangan versi ${r.ke} dibatalkan`, a);
    return { id: r.id };
});
export const kembalikan = (v: Isian, a: AktorAlur, hariIni: string) => ubah(v, a, hariIni, "putus", async (tx, r) => {
    const catatan = teks(v.catatan, B.catatan);
    if (catatan.length < ALASAN) return tolak(400, "Tulis yang harus dibetulkan penyusunnya.");
    await tulis(tx, r, { status: "draf", catatan });
    await jejak(tx, r.kode, `Versi ${r.ke} dikembalikan. ${catatan}`, a);
    return { id: r.id };
});
/** Versi yang sedang berlaku ditutup sehari sebelum versi baru mulai. Pekerjaan yang sudah berjalan tetap memakai versi lamanya (Q823). */
export const sahkan = (v: Isian, a: AktorAlur, hariIni: string) => ubah(v, a, hariIni, "putus", async (tx, r) => {
    const c = await ujiLagi(tx, r, hariIni), catatan = teks(v.catatan, B.catatan), kini = new Date(), telat = r.mulai < hariIni, mulai = telat ? hariIni : r.mulai;
    if ("galat" in c) return c;
    const lama = await tx.select().from(A).where(and(eq(A.kode, r.kode), eq(A.status, "sah"), ne(A.id, r.id)));
    for (const l of tutupVersi(lama, r.id, mulai)) await tulis(tx, l.r, l.isi ?? { status: "henti", hentiPada: kini, hentiNama: a.nama, hentiKet: `Digantikan versi ${r.ke}` });
    await tulis(tx, r, { status: "sah", mulai, coba: c.coba, catatan, diputusId: a.id, diputusNama: a.nama, diputusPada: kini });
    await jejak(tx, r.kode, `Versi ${r.ke} disahkan. ${teksMasa({ mulai, sampai: r.sampai })}.${telat ? " Tanggal mulainya sudah lewat, jadi berlaku sejak hari ini." : ""}${catatan ? ` ${catatan}` : ""}`, a, { langkah: r.langkah });
    return { id: r.id };
});
/** Menghentikan alur hanya mencegah pekerjaan baru. Yang sudah berjalan diselesaikan atau dihentikan satu per satu. Versi yang dihentikan sebelum mulai mengembalikan versi yang ditutupnya. */
export const henti = (v: Isian, a: AktorAlur, hariIni: string) => ubah(v, a, hariIni, "henti", async (tx, r) => {
    const alasan = teks(v.alasan, B.catatan);
    if (alasan.length < ALASAN) return tolak(400, "Tulis alasan menghentikannya.");
    await tulis(tx, r, { status: "henti", hentiPada: new Date(), hentiNama: a.nama, hentiKet: alasan });
    const sah = r.mulai > hariIni ? await tx.select().from(A).where(and(eq(A.kode, r.kode), eq(A.status, "sah"), ne(A.id, r.id))) : [], kembali = sah.filter((l) => l.potongId === r.id);
    for (const l of kembali) await tulis(tx, l, bukaVersi(l, sah));
    await jejak(tx, r.kode, `Versi ${r.ke} dihentikan${kembali.length ? ` sebelum mulai, jadi versi ${kembali.map((l) => l.ke).join(" dan ")} tetap berlaku` : ""}. ${alasan}`, a);
    return { id: r.id };
});
/** Versi baru dari isi versi ini, juga untuk kembali ke versi lama: tetap lewat percobaan dan pengesahan. */
export const salin = (v: Isian, a: AktorAlur, hariIni: string) => ubah(v, a, hariIni, "salin", async (tx, r) => {
    const baru = idSah(v.baru), versi = await tx.select({ id: A.id, ke: A.ke, status: A.status, olehId: A.olehId }).from(A).where(eq(A.kode, r.kode)), jalan = versi.find((x) => x.status === "draf" || x.status === "ajukan");
    if (!baru) return ASING;
    // Kiriman yang terulang karena jaringan putus.
    if (versi.some((x) => x.id === baru && x.olehId === a.id)) return { id: baru };
    if (jalan) return tolak(409, `Versi ${jalan.ke} masih disusun atau menunggu pengesahan. Selesaikan dulu versi itu.`);
    // Tanggal selesai yang terpotong versi sesudahnya bukan tanggal yang dipilih penyusunnya.
    const sampai = r.potongId ? r.sampaiSemula : r.sampai, ke = Math.max(...versi.map((x) => x.ke)) + 1, terbaru = versi.filter((x) => x.status !== "batal").sort((x, y) => y.ke - x.ke)[0], kembali = terbaru && terbaru.id !== r.id;
    await tx.insert(A).values({ id: baru, kode: r.kode, ke, nomor: r.nomor, nama: r.nama, tujuan: r.tujuan, langkah: r.langkah, pemulai: r.pemulai, pemilikId: r.pemilikId, pemilikNama: r.pemilikNama, mulai: hariIni, sampai: sampai && sampai >= hariIni ? sampai : null, status: "draf", ubahKet: kembali ? `Memakai lagi isi versi ${r.ke}.` : "", olehId: a.id, olehNama: a.nama, dibuatPada: new Date() });
    await jejak(tx, r.kode, `Rancangan versi ${ke} dibuat dari versi ${r.ke}`, a);
    return { id: baru };
});

// ---------------------------------------------------------------- langkah bersama (Q821)
/** Membuat, mengubah, atau menutup langkah bersama. Alur yang sudah menyalinnya tidak ikut berubah; daftarnya tampil di layar supaya penyusunnya bisa membuat versi baru. */
export async function simpanBersama(v: Isian, a: AktorAlur): Promise<object | Tolak> {
    const id = idSah(v.id), nama = teks(v.nama, B.nama), tugas = paragraf(v.tugas, B.tugas), mentah = bacaPetugas(v.petugas), jam = bacaJam(v.jam), hasil = Array.isArray(v.hasil) ? v.hasil.map((x) => teks(x, B.namaHasil)) : [], aktif = v.aktif !== false;
    if (!id) return ASING;
    if (!a.susun) return SUSUN;
    if (!nama || !tugas) return tolak(400, "Isi nama langkah dan yang harus dikerjakan.");
    if (!mentah || !jam) return tolak(400, `Pilih petugasnya dan isi batas waktunya, 1 sampai ${B.jam} jam kerja.`);
    if (!hasil.length || hasil.length > B.hasil || hasil.some((h) => !h) || new Set(hasil.map((h) => h.toUpperCase())).size < hasil.length) return tolak(400, `Tulis 1 sampai ${B.hasil} pilihan hasil yang berbeda.`);
    return jalankan(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(M).where(eq(M.id, id)), petugas = isiNama(mentah, await pilihanPetugas(tx)), isi = { nama, tugas, petugas: petugas!, jam, hasil, aktif };
        if (!petugas) return tolak(400, "Petugasnya sudah tidak ada. Pilih lagi.");
        if (aktif && (await tx.select({ id: M.id }).from(M).where(and(sql`upper(${M.nama}) = upper(${nama})`, eq(M.aktif, true), ne(M.id, id)))).length) return tolak(409, `Langkah bersama "${nama}" sudah ada.`);
        if (!r) {
            if (v.versi !== undefined && v.versi !== null) return TIADA;
            await tx.insert(M).values({ id, ...isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
            await tulisJejak(tx, ENTITAS_BERSAMA, id, "Langkah bersama dibuat", a, isi);
            return { id, versi: 1 };
        }
        if (v.versi === undefined || v.versi === null) return r.olehId === a.id && r.versi === 1 && isiSama(r, isi) ? { id, versi: 1 } : SUDAH_ADA;
        if (r.versi !== v.versi) return BERUBAH;
        await tx.update(M).set({ ...isi, olehId: a.id, olehNama: a.nama, pada: new Date(), versi: r.versi + 1 }).where(eq(M.id, id));
        await tulisJejak(tx, ENTITAS_BERSAMA, id, aktif ? "Langkah bersama diubah" : "Langkah bersama ditutup", a, isi);
        return { id, versi: r.versi + 1 };
    });
}
