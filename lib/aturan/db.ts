/*
 * Tujuan: Menulis Pusat Aturan (owner Q824-Q833, Q845-Q852): rancangan, percobaan, pengesahan oleh orang lain, versi baru yang menutup versi lama, penghentian, pengecualian, dan penanganan yang kena. Tidak pernah menahan transaksi.
 * Caller: app/api/aturan, lib/persetujuan/db. Uji: ./aturan-pg.test.ts. Dependensi: ./{aturan,mesin}, lib/pemulihan/jejak. Main Functions: simpan, cobaRancangan, ajukan, tarik, sahkan, kembalikan, batal, henti, salin, usulKecuali, putusKecuali, cabutKecuali, tangani. Side Effects: tulis aturan, aturan_kecuali, aturan_kena, kontrol_audit_log.
 */
import { and, eq, gte, isNull, ne, or, sql } from "drizzle-orm";
import { aturan, aturanKecuali, aturanKena } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { AKTIF, ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import { geser } from "@/lib/hr/aturan";
import { paragraf } from "@/lib/hr/setelan";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { tanggalWita } from "@/lib/tampil";
import { BATAS_ATURAN as B, bacaSyarat, bertemu, kelompokSah, keadaanAturan, kolomDari, kurangCoba, kurangContoh, langkahAturan, lihatAturan, objekSah, sumberSah, teksMasa, tindakanSah, type AktorAturan, type Contoh, type IsiCatatan, type LangkahAturan, type Objek, type Percobaan } from "./aturan";
import { TERLALU_LAMA, cariCatatan, coba, dalamBatas, kelamaan, type Aturan } from "./mesin";

const A = aturan, X = aturanKecuali, K = aturanKena, ALASAN = 5;
export type Kecuali = typeof aturanKecuali.$inferSelect;
/** Riwayatnya menyatu untuk semua versi satu aturan. */
export const ENTITAS = "aturan";
const jejak = (tx: Tx, kode: string, ket: string, a: AktorAturan, isi: unknown = null) => tulisJejak(tx, ENTITAS, kode, ket, a, isi);
const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('aturan'))`);
const orangAktif = async (tx: Tx, id: string) => (id ? (await baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE u.id = ${id} AND ${AKTIF}`, tx))[0] : undefined);
const BUKAN = tolak(409, "Aturan ini sudah berubah keadaannya, atau bukan bagian Anda untuk mengerjakannya. Muat ulang layar.");
/** Percobaan yang terlalu lama dihentikan Postgres; tidak ada yang tersimpan. */
const terukur = <T extends object>(f: (tx: Tx) => Promise<T | Tolak>) => jalankan(f).catch((e) => { if (kelamaan(e)) return TERLALU_LAMA; throw e; });

/** Membaca aturannya dalam kunci, memastikan boleh dilihat, versinya sama, dan langkahnya tersedia. */
const ubah = <T extends object>(v: Isian, a: AktorAturan, hariIni: string, langkah: LangkahAturan, f: (tx: Tx, r: Aturan) => Promise<T | Tolak>) => terukur(async (tx) => {
    const id = idSah(v.id);
    if (!id) return ASING;
    await kunci(tx);
    const [r] = await tx.select().from(A).where(eq(A.id, id));
    if (!r || !lihatAturan(r, a)) return TIADA;
    if (r.versi !== v.versi) return BERUBAH;
    return langkahAturan(r, a, hariIni).includes(langkah) ? f(tx, r) : BUKAN;
});
const tulis = (tx: Tx, r: Aturan, isi: Partial<Aturan>) => tx.update(A).set({ ...isi, versi: r.versi + 1 }).where(eq(A.id, r.id));

// ---------------------------------------------------------------- rancangan
function bacaContoh(o: Objek, v: unknown): Contoh[] | string {
    if (!Array.isArray(v)) return [];
    if (v.length > B.contoh) return `Paling banyak ${B.contoh} contoh.`;
    const hasil: Contoh[] = [];
    for (const x of v as Isian[]) {
        const ket = teks(x?.ket, 120), isi: IsiCatatan = {}, mentah = x?.isi && typeof x.isi === "object" ? x.isi as Isian : {};
        if (!ket || typeof x.kena !== "boolean") return "Tulis nama tiap contoh dan hasil yang diharapkan.";
        if (hasil.some((h) => h.ket === ket)) return `Contoh "${ket}" ditulis dua kali.`;
        for (const [k, n] of Object.entries(mentah)) {
            const kolom = kolomDari(o, k);
            if (!kolom || !(n === null || (kolom.jenis === "teks" ? typeof n === "string" && n.length <= 100 : typeof n === "number" && Number.isFinite(n)))) return `Isi contoh "${ket}" belum benar.`;
            isi[k] = n as IsiCatatan[string];
        }
        hasil.push({ ket, isi, kena: x.kena });
    }
    return hasil;
}
/** Aturan umum yang boleh digantikan untuk sebagian catatan (Q828). Hanya satu tingkat, supaya jelas aturan mana yang dipakai. */
async function periksaGanti(tx: Tx, kode: string, objek: Objek, ganti: string | null, hariIni: string): Promise<string | null> {
    if (!ganti) return null;
    const [u] = await tx.select().from(A).where(and(eq(A.kode, ganti), eq(A.status, "sah"), or(isNull(A.sampai), gte(A.sampai, hariIni)))).orderBy(sql`${A.ke} DESC`).limit(1);
    if (!u || ganti === kode) return "Aturan umum yang digantikan tidak ditemukan atau sudah tidak berlaku.";
    if (u.objek !== objek) return `Aturan umum ${u.nomor} memeriksa data yang berbeda.`;
    if (!u.bolehGanti || u.ganti) return `Aturan umum ${u.nomor} tidak boleh digantikan aturan lain.`;
    const [anak] = await tx.select({ nomor: A.nomor }).from(A).where(and(eq(A.ganti, kode), eq(A.status, "sah"), or(isNull(A.sampai), gte(A.sampai, hariIni)))).limit(1);
    return anak ? `Aturan ini sendiri sudah digantikan ${anak.nomor}, jadi tidak bisa menggantikan aturan lain.` : null;
}
/** Membuat atau mengubah rancangan. Percobaan lama dibuang karena isinya sudah berbeda. */
export async function simpan(v: Isian, a: AktorAturan, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), objek = v.objek, nama = teks(v.nama, B.nama), pesan = paragraf(v.pesan, B.pesan), sumberKet = teks(v.sumberKet, B.sumber), mulai = tanggal(v.mulai), sampai = v.sampai ? tanggal(v.sampai) : null, ganti = v.ganti ? idSah(v.ganti) : null;
    if (!id || (v.ganti && !ganti)) return ASING;
    if (!a.susun) return tolak(403, "Akun Anda belum diberi izin menyusun aturan. Hubungi Admin.");
    if (!nama || !kelompokSah(v.kelompok)) return tolak(400, "Isi nama aturan dan pilih kelompoknya.");
    if (!objekSah(objek)) return tolak(400, "Pilih data yang diperiksa.");
    const syarat = bacaSyarat(objek, v.syarat), contoh = bacaContoh(objek, v.contoh);
    if (typeof syarat === "string") return tolak(400, syarat);
    if (typeof contoh === "string") return tolak(400, contoh);
    if (!tindakanSah(v.tindakan) || !pesan) return tolak(400, "Pilih tindakannya dan tulis yang harus dilakukan.");
    if (!sumberSah(v.sumberJenis) || !sumberKet) return tolak(400, "Isi dari mana aturan ini berasal, misalnya nomor surat atau nama SOP.");
    if (!mulai || (v.sampai && !sampai) || (sampai && sampai < mulai)) return tolak(400, "Isi tanggal mulai, dan tanggal selesai yang tidak lebih awal.");
    if (sampai && sampai < hariIni) return tolak(400, "Tanggal selesainya sudah lewat.");
    const kelompok = v.kelompok, tindakan = v.tindakan, sumberJenis = v.sumberJenis;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(A).where(eq(A.id, id)), pemilik = await orangAktif(tx, teks(v.pemilikId, 100)), penerima = tindakan === "tugas" ? await orangAktif(tx, teks(v.penerimaId, 100)) : null;
        if (!pemilik) return tolak(400, "Pilih penanggung jawab aturannya.");
        if (penerima === undefined) return tolak(400, "Pilih penerima tugasnya.");
        const isi = { nama, kelompok, objek, syarat, tindakan, pesan, sumberJenis, sumberKet, pemilikId: pemilik.id, pemilikNama: pemilik.nama, penerimaId: penerima?.id ?? null, penerimaNama: penerima?.nama ?? null, mulai, sampai, contoh, bolehKecuali: v.bolehKecuali === true, bolehGanti: v.bolehGanti === true && !ganti, ganti, ubahKet: teks(v.ubahKet, B.ket) };
        if (!r) {
            if (v.versi !== undefined && v.versi !== null) return TIADA;
            const salah = await periksaGanti(tx, id, objek, ganti, hariIni);
            if (salah) return tolak(400, salah);
            const bulan = hariIni.slice(0, 7).replace("-", ""), [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(split_part(nomor, '-', 3)::int), 0) + 1 AS n FROM aturan WHERE nomor LIKE ${`AT-${bulan}-%`}`, tx), nomor = `AT-${bulan}-${String(n).padStart(3, "0")}`;
            await tx.insert(A).values({ id, kode: id, ke: 1, nomor, ...isi, ubahKet: "", status: "draf", olehId: a.id, olehNama: a.nama, dibuatPada: new Date() });
            await jejak(tx, id, "Rancangan dibuat", a);
            return { id, versi: 1 };
        }
        if (!lihatAturan(r, a)) return TIADA;
        // Kiriman pertama yang terulang karena jaringan putus.
        if (v.versi === undefined || v.versi === null) return r.olehId === a.id && r.versi === 1 && isiSama(r, { ...isi, ubahKet: "" }) ? { id, versi: 1 } : SUDAH_ADA;
        if (r.versi !== v.versi) return BERUBAH;
        if (!langkahAturan(r, a, hariIni).includes("ubah")) return BUKAN;
        // Catatan yang kena dikenali dari kodenya, jadi versi baru harus memeriksa data yang sama.
        if (r.ke > 1 && r.objek !== objek) return tolak(400, "Versi baru harus memeriksa data yang sama. Buat aturan baru untuk data lain.");
        const salah = await periksaGanti(tx, r.kode, objek, ganti, hariIni);
        if (salah) return tolak(400, salah);
        await tulis(tx, r, { ...isi, ubahKet: r.ke > 1 ? isi.ubahKet : "", coba: null });
        return { id, versi: r.versi + 1 };
    });
}

// ---------------------------------------------------------------- percobaan dan pengesahan
export const cobaRancangan = (v: Isian, a: AktorAturan, hariIni: string): Promise<{ id: string; versi: number; coba: Percobaan } | Tolak> => terukur(async (tx) => {
    const id = idSah(v.id), [r] = id ? await tx.select().from(A).where(eq(A.id, id)) : [];
    if (!r || !lihatAturan(r, a)) return TIADA;
    if (r.versi !== v.versi) return BERUBAH;
    const langkah = langkahAturan(r, a, hariIni);
    if (!langkah.includes("ubah") && !langkah.includes("putus")) return BUKAN;
    const sibuk = await dalamBatas(tx);
    if (sibuk) return sibuk;
    const c = await coba(r, hariIni, tx), masuk = await tx.update(A).set({ coba: c, versi: r.versi + 1 }).where(and(eq(A.id, r.id), eq(A.versi, r.versi))).returning({ id: A.id });
    return masuk.length ? { id: r.id, versi: r.versi + 1, coba: c } : BERUBAH;
});
/** Dicoba lagi terhadap data saat ini. Yang menahan adalah hitungannya, bukan AI (Q830, Q850). */
async function ujiLagi(tx: Tx, r: Aturan, hariIni: string): Promise<{ coba: Percobaan } | Tolak> {
    const contoh = kurangContoh(r.contoh), ganti = await periksaGanti(tx, r.kode, r.objek, r.ganti, hariIni), sibuk = contoh || ganti ? null : await dalamBatas(tx);
    if (contoh || ganti) return tolak(400, (contoh ?? ganti)!);
    if (sibuk) return sibuk;
    if (r.sampai && r.sampai < hariIni) return tolak(400, "Tanggal selesainya sudah lewat.");
    // Aturan khusus yang sudah berlaku tidak boleh diam-diam kehilangan izinnya untuk menggantikan (Q828).
    const [anak] = r.bolehGanti ? [] : await tx.select({ nomor: A.nomor }).from(A).where(and(eq(A.ganti, r.kode), eq(A.status, "sah"), or(isNull(A.sampai), gte(A.sampai, r.mulai < hariIni ? hariIni : r.mulai)))).limit(1);
    if (anak) return tolak(409, `${anak.nomor} masih menggantikan aturan ini untuk sebagian data. Hentikan dulu aturan itu, atau biarkan aturan ini boleh digantikan.`);
    const c = await coba(r, hariIni, tx), kurang = kurangCoba(c, r.tindakan);
    return kurang.length ? tolak(409, kurang.join(" ")) : { coba: c };
}
export const ajukan = (v: Isian, a: AktorAturan, hariIni: string) => ubah(v, a, hariIni, "ajukan", async (tx, r) => {
    if (r.ke > 1 && r.ubahKet.length < ALASAN) return tolak(400, "Tulis apa yang berubah dari versi sebelumnya dan alasannya.");
    const c = await ujiLagi(tx, r, hariIni);
    if ("galat" in c) return c;
    await tulis(tx, r, { status: "ajukan", coba: c.coba, catatan: "", diajukanPada: new Date() });
    await jejak(tx, r.kode, `Versi ${r.ke} diajukan. Kena ${c.coba.kena} dari ${c.coba.diperiksa} catatan.`, a);
    return { id: r.id };
});
export const tarik = (v: Isian, a: AktorAturan, hariIni: string) => ubah(v, a, hariIni, "tarik", async (tx, r) => {
    await tulis(tx, r, { status: "draf" });
    await jejak(tx, r.kode, `Versi ${r.ke} ditarik penyusunnya`, a);
    return { id: r.id };
});
export const batal = (v: Isian, a: AktorAturan, hariIni: string) => ubah(v, a, hariIni, "batal", async (tx, r) => {
    await tulis(tx, r, { status: "batal" });
    await jejak(tx, r.kode, `Rancangan versi ${r.ke} dibatalkan`, a);
    return { id: r.id };
});
export const kembalikan = (v: Isian, a: AktorAturan, hariIni: string) => ubah(v, a, hariIni, "putus", async (tx, r) => {
    const catatan = teks(v.catatan, B.ket);
    if (catatan.length < ALASAN) return tolak(400, "Tulis yang harus dibetulkan penyusunnya.");
    await tulis(tx, r, { status: "draf", catatan });
    await jejak(tx, r.kode, `Versi ${r.ke} dikembalikan. ${catatan}`, a);
    return { id: r.id };
});
/** Versi yang sedang berlaku ditutup sehari sebelum versi baru mulai. Isinya tidak pernah diubah, dan tanggal selesainya semula disimpan supaya bisa dikembalikan bila versi baru dihentikan sebelum mulai. */
const mengesahkan = (v: Isian, a: AktorAturan, hariIni: string) => ubah(v, a, hariIni, "putus", async (tx, r) => {
    const c = await ujiLagi(tx, r, hariIni), catatan = teks(v.catatan, B.ket), kini = new Date(), telat = r.mulai < hariIni, mulai = telat ? hariIni : r.mulai;
    if ("galat" in c) return c;
    const lama = await tx.select().from(A).where(and(eq(A.kode, r.kode), eq(A.status, "sah"), ne(A.id, r.id)));
    const kena = (x: Aturan) => bertemu(x, { mulai, sampai: null }), diganti = new Set(lama.filter((x) => kena(x) && x.mulai >= mulai).map((x) => x.id));
    for (const l of lama) {
        if (diganti.has(l.id)) await tulis(tx, l, { status: "henti", hentiPada: kini, hentiNama: a.nama, hentiKet: `Digantikan versi ${r.ke}` });
        else if (kena(l) || (l.potongId && diganti.has(l.potongId))) await tulis(tx, l, { sampai: geser(mulai, -1), potongId: r.id, sampaiSemula: l.potongId ? l.sampaiSemula : l.sampai });
    }
    await tulis(tx, r, { status: "sah", mulai, coba: c.coba, catatan, diputusId: a.id, diputusNama: a.nama, diputusPada: kini });
    await jejak(tx, r.kode, `Versi ${r.ke} disahkan. ${teksMasa({ mulai, sampai: r.sampai })}.${telat ? " Tanggal mulainya sudah lewat, jadi berlaku sejak hari ini." : ""}${catatan ? ` ${catatan}` : ""}`, a, { syarat: r.syarat, coba: { kena: c.coba.kena, diperiksa: c.coba.diperiksa } });
    return { id: r.id };
});
/** Yang mulai berlaku hari ini langsung diperiksa, supaya tugas dan keterangannya tidak memakai versi lama sampai putaran berikutnya. */
export async function sahkan(v: Isian, a: AktorAturan, hariIni: string) {
    const h = await mengesahkan(v, a, hariIni);
    if (!("galat" in h)) await (await import("./jalan")).jalankanSegera(h.id, hariIni);
    return h;
}
/** Versi yang dihentikan sebelum mulai mengembalikan versi yang dipotongnya. Yang masih tampil kena ikut dibersihkan bila versi ini yang sedang berlaku. */
export const henti = (v: Isian, a: AktorAturan, hariIni: string) => ubah(v, a, hariIni, "henti", async (tx, r) => {
    const alasan = teks(v.alasan, B.ket), kini = new Date(), berjalan = keadaanAturan(r, hariIni) === "berlaku";
    if (alasan.length < ALASAN) return tolak(400, "Tulis alasan menghentikannya.");
    await tulis(tx, r, { status: "henti", hentiPada: kini, hentiNama: a.nama, hentiKet: alasan });
    if (berjalan) await tx.update(K).set({ hilangPada: kini }).where(and(eq(K.kode, r.kode), isNull(K.hilangPada)));
    const kembali = r.mulai > hariIni ? await tx.select().from(A).where(and(eq(A.potongId, r.id), eq(A.status, "sah"))) : [];
    // Bila versi ini sendiri sudah dipotong versi sesudahnya, yang dikembalikan berhenti di tanggal yang sama supaya tidak bertumpuk.
    for (const l of kembali) { const ikut = r.potongId !== null && (l.sampaiSemula === null || l.sampaiSemula > r.sampai!); await tulis(tx, l, { sampai: ikut ? r.sampai : l.sampaiSemula, potongId: ikut ? r.potongId : null, sampaiSemula: ikut ? l.sampaiSemula : null }); }
    await jejak(tx, r.kode, `Versi ${r.ke} dihentikan${kembali.length ? ` sebelum mulai, jadi versi ${kembali.map((l) => l.ke).join(" dan ")} tetap berlaku` : ""}. ${alasan}`, a);
    return { id: r.id };
});
/** Versi baru dari isi versi ini. Dipakai juga untuk kembali ke versi lama (Q852): tetap lewat percobaan dan pengesahan. */
export const salin = (v: Isian, a: AktorAturan, hariIni: string) => ubah(v, a, hariIni, "salin", async (tx, r) => {
    const baru = idSah(v.baru), versi = await tx.select({ id: A.id, ke: A.ke, status: A.status, contoh: A.contoh }).from(A).where(eq(A.kode, r.kode)), jalan = versi.find((x) => x.status === "draf" || x.status === "ajukan");
    if (!baru) return ASING;
    if (jalan) return tolak(409, `Versi ${jalan.ke} masih disusun atau menunggu pengesahan. Selesaikan dulu versi itu.`);
    const ke = Math.max(...versi.map((x) => x.ke)) + 1, terbaru = versi.filter((x) => x.status !== "batal").sort((x, y) => y.ke - x.ke)[0], kembali = terbaru && terbaru.id !== r.id;
    // Contoh dari kesalahan yang pernah terjadi ikut terus ke versi berikutnya (Q847).
    const contoh = [...r.contoh, ...(kembali ? terbaru.contoh.filter((c) => !r.contoh.some((x) => x.ket === c.ket)) : [])].slice(0, B.contoh);
    const { id: _id, versi: _v, jalan: _j, coba: _c, diajukanPada: _a, diputusId: _d, diputusNama: _n, diputusPada: _p, hentiNama: _h, hentiKet: _k, hentiPada: _t, potongId: _o, sampaiSemula: _s, ...isi } = r;
    void [_id, _v, _j, _c, _a, _d, _n, _p, _h, _k, _t, _o, _s];
    await tx.insert(A).values({ ...isi, id: baru, ke, contoh, mulai: hariIni, sampai: r.sampai && r.sampai >= hariIni ? r.sampai : null, status: "draf", catatan: "", ubahKet: kembali ? `Memakai lagi isi versi ${r.ke}.` : "", olehId: a.id, olehNama: a.nama, dibuatPada: new Date() });
    await jejak(tx, r.kode, `Rancangan versi ${ke} dibuat dari versi ${r.ke}`, a);
    return { id: baru };
});

// ---------------------------------------------------------------- pengecualian untuk satu catatan (Q832)
export const usulKecuali = (v: Isian, a: AktorAturan, hariIni: string) => ubah({ id: v.aturanId, versi: v.versi }, a, hariIni, "kecuali", async (tx, r) => {
    const id = idSah(v.id), alasan = teks(v.alasan, B.ket), bukti = teks(v.bukti, B.sumber), mulai = tanggal(v.mulai), sampai = tanggal(v.sampai);
    if (!id) return ASING;
    if (alasan.length < ALASAN || bukti.length < ALASAN) return tolak(400, "Tulis alasan dan buktinya, misalnya nomor surat.");
    if (!mulai || !sampai || mulai < hariIni || sampai < mulai || sampai >= geser(mulai, B.kecualiHari)) return tolak(400, "Isi masa berlakunya, mulai hari ini dan paling lama setahun.");
    const [c] = await cariCatatan(r.objek, teks(v.kunci, 200), hariIni, tx, true);
    if (!c) return tolak(404, "Catatan yang dikecualikan tidak ditemukan di data.");
    const isi = { kode: r.kode, kunci: c.kunci, alasan, bukti, mulai, sampai }, [ada] = await tx.select().from(X).where(eq(X.id, id));
    if (ada) return ada.olehId === a.id && isiSama(ada, isi) ? { id } : SUDAH_ADA;
    const [lain] = await tx.select().from(X).where(and(eq(X.kode, r.kode), eq(X.kunci, c.kunci), or(eq(X.status, "usul"), and(eq(X.status, "sah"), gte(X.sampai, mulai)))));
    if (lain) return tolak(409, lain.status === "usul" ? `${c.nama} sudah diusulkan dan menunggu persetujuan.` : `${c.nama} sudah dikecualikan sampai ${tanggalWita(lain.sampai)}.`);
    await tx.insert(X).values({ id, ...isi, nama: c.nama, status: "usul", olehId: a.id, olehNama: a.nama, pada: new Date() });
    await jejak(tx, r.kode, `Pengecualian diusulkan untuk ${c.nama}, ${teksMasa({ mulai, sampai })}. ${alasan}`, a, { kunci: c.kunci, bukti });
    return { id };
});
const ubahKecuali = <T extends object>(v: Isian, a: AktorAturan, f: (tx: Tx, x: Kecuali) => Promise<T | Tolak>) => jalankan(async (tx) => {
    const id = idSah(v.id);
    if (!id) return ASING;
    await kunci(tx);
    const [x] = a.lihat ? await tx.select().from(X).where(eq(X.id, id)) : [];
    return !x ? TIADA : x.versi !== v.versi ? BERUBAH : f(tx, x);
});
export const putusKecuali = (v: Isian, a: AktorAturan, hariIni: string) => ubahKecuali(v, a, async (tx, x) => {
    const setuju = v.setuju === true, catatan = teks(v.catatan, B.ket), kini = new Date();
    if (x.status !== "usul" || !a.sahkan || x.olehId === a.id) return tolak(409, x.olehId === a.id && x.status === "usul" ? "Pengecualian yang Anda usulkan harus diputuskan orang lain." : "Pengecualian ini sudah diputuskan, atau Anda tidak berwenang memutuskannya. Muat ulang layar.");
    if (!setuju && catatan.length < ALASAN) return tolak(400, "Tulis alasan menolaknya.");
    if (setuju && x.sampai < hariIni) return tolak(409, "Masa berlakunya sudah lewat. Tolak saja, lalu minta diusulkan lagi bila masih perlu.");
    await tx.update(X).set({ status: setuju ? "sah" : "tolak", catatan, diputusId: a.id, diputusNama: a.nama, diputusPada: kini, versi: x.versi + 1 }).where(eq(X.id, x.id));
    if (setuju && x.mulai <= hariIni) await tx.update(K).set({ hilangPada: kini }).where(and(eq(K.kode, x.kode), eq(K.kunci, x.kunci), isNull(K.hilangPada)));
    await jejak(tx, x.kode, `Pengecualian untuk ${x.nama} ${setuju ? "disetujui" : "ditolak"}.${catatan ? ` ${catatan}` : ""}`, a);
    return { id: x.id };
});
export const cabutKecuali = (v: Isian, a: AktorAturan) => ubahKecuali(v, a, async (tx, x) => {
    const catatan = teks(v.alasan, B.ket);
    if (!["usul", "sah"].includes(x.status) || !(a.sahkan || x.olehId === a.id)) return tolak(409, "Pengecualian ini sudah tidak berlaku, atau Anda tidak berwenang mencabutnya. Muat ulang layar.");
    if (catatan.length < ALASAN) return tolak(400, "Tulis alasan mencabutnya.");
    await tx.update(X).set({ status: "cabut", catatan, versi: x.versi + 1 }).where(eq(X.id, x.id));
    await jejak(tx, x.kode, `Pengecualian untuk ${x.nama} dicabut. ${catatan}`, a);
    return { id: x.id };
});

// ---------------------------------------------------------------- menangani yang kena
/** Tugas milik penerimanya; pemilik aturan ikut bisa, supaya tidak berhenti saat akun penerimanya sudah tidak aktif. */
export const tangani = (v: Isian, a: AktorAturan) => jalankan(async (tx) => {
    const kode = idSah(v.kode), k = typeof v.kunci === "string" ? v.kunci : "", ket = teks(v.ket, B.ket);
    if (!kode || !k) return ASING;
    if (ket.length < ALASAN) return tolak(400, "Tulis yang sudah Anda kerjakan.");
    const [x] = await tx.select({ k: K, r: { penerimaId: A.penerimaId, pemilikId: A.pemilikId, tindakan: A.tindakan } }).from(K).innerJoin(A, eq(A.id, K.aturanId)).where(and(eq(K.kode, kode), eq(K.kunci, k))).for("update", { of: K });
    if (!x || ![x.r.penerimaId, x.r.pemilikId].includes(a.id) || !["tugas", "ingat"].includes(x.r.tindakan)) return TIADA;
    if (x.k.ditanganiPada) return x.k.ditanganiId === a.id && x.k.ditanganiKet === ket ? { kode } : tolak(409, `Sudah ditangani ${x.k.ditanganiNama}. Muat ulang layar.`);
    if (x.k.hilangPada) return tolak(409, "Catatan ini sudah tidak kena aturannya lagi. Muat ulang layar.");
    await tx.update(K).set({ ditanganiId: a.id, ditanganiNama: a.nama, ditanganiKet: ket, ditanganiPada: new Date() }).where(and(eq(K.kode, kode), eq(K.kunci, k)));
    await jejak(tx, kode, `${x.k.nama} ditangani. ${ket}`, a, { kunci: k });
    return { kode };
});
/** Aturan yang berlaku pada tanggal itu. */
export const sedangBerlaku = (hariIni: string, x: Pick<Tx, "select"> = db) => x.select().from(A).where(and(eq(A.status, "sah"), sql`${A.mulai} <= ${hariIni}::date`, or(isNull(A.sampai), gte(A.sampai, hariIni)))).orderBy(A.nomor);
