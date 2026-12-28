/*
 * Tujuan: Memutuskan pengajuan dari Pusat Persetujuan (owner Q796-Q799, Q802, Q1136), menunjuk pengganti, dan meminta penjelasan ke pengaju.
 *   Putusannya dijalankan fungsi milik bagiannya, dengan aktor yang hanya memegang izin yang dibutuhkan baris itu. Buktinya ditulis lebih dulu, hasilnya sesudahnya.
 * Caller: app/api/persetujuan, ./lihat. Uji: ./persetujuan-pg.test.ts. Dependensi: ./aturan, ./sumber, fungsi putusan tiap bagian, lib/rbac/resolve. Main Functions: akunSetuju, untukAkun, putus, putusBanyak, minta, jawabTanya, tunjukWakil, cabutWakil. Side Effects: tulis persetujuan_*, dan tabel bagian lewat fungsinya.
 */
import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { persetujuanPutus, persetujuanTanya, persetujuanWakil } from "@/db/schema";
import { aktorAlur } from "@/lib/alur/aturan";
import { kembalikan as kembalikanAlur, sahkan as sahkanAlur } from "@/lib/alur/db";
import { aktorAturan } from "@/lib/aturan/aturan";
import { kembalikan, putusKecuali, sahkan } from "@/lib/aturan/db";
import { akunBuku, putusAturan, putusRancangan } from "@/lib/buku/db";
import { akunDana, putusPindah } from "@/lib/dana/db";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import { SUDAH_ADA, akunGudang, baris, isiSama, jalankan, putusBarcode, tolak, type Tolak } from "@/lib/gudang/db";
import { AKTIF, berlakuPada } from "@/lib/hr/dasar";
import { akunManajemen, putusAjuan, putusAnggaran } from "@/lib/manajemen/db";
import { akunPemasok, putusUsul } from "@/lib/pemasok/db";
import { putusKemasan } from "@/lib/pusat-barang/db";
import { getUserPermissions } from "@/lib/rbac/resolve";
import { akunRekrut, langkahButuh } from "@/lib/rekrutmen/db";
import { sebabGalat } from "@/lib/sebab-galat";
import { putusLepas } from "@/lib/umum/aset";
import { langkahBeli } from "@/lib/umum/beli";
import { akunUmum } from "@/lib/umum/dasar";
import { JENIS_SETUJU, MAKS_MASSAL, MASSAL, SEMUA_JENIS, TOLAK_MIN, bolehPutus, isiBukti, jenisSah, periksaWakil, type BarisTunggu, type JenisSetuju, type Wakil } from "./aturan";
import { muatTunggu } from "./sumber";

type Isian = Record<string, unknown>;
type Sesi = { user: { id: string; name?: string | null } };
export type AktorSetuju = { id: string; nama: string; izin: ReadonlySet<string>; wakil: { w: Wakil; izin: ReadonlySet<string> }[] };
export { AKTIF };
const KOLOM_WAKIL = sql`w.id::text AS id, w.dari_id AS "dariId", w.dari_nama AS "dariNama", w.ke_id AS "keId", w.ke_nama AS "keNama", w.jenis, w.batas::float8 AS batas, to_char(w.mulai, 'YYYY-MM-DD') AS mulai, to_char(w.sampai, 'YYYY-MM-DD') AS sampai, w.cabut_pada IS NOT NULL AS dicabut`;
export type BarisWakil = Wakil & { alasan: string; pada: string; cabutNama: string | null };
export const daftarWakil = (akunId: string) => baris<BarisWakil>(sql`SELECT ${KOLOM_WAKIL}, w.alasan, to_char(w.pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS pada, w.cabut_nama AS "cabutNama" FROM persetujuan_wakil w WHERE w.dari_id = ${akunId} OR w.ke_id = ${akunId} ORDER BY w.cabut_pada IS NOT NULL, w.sampai DESC, w.pada DESC LIMIT 100`);
/** Izin yang diwakili dihitung ulang setiap kali, jadi penunjukannya gugur sendiri saat izin aslinya dicabut atau akunnya dinonaktifkan (Q799). */
export async function akunSetuju(session: Sesi, izin: ReadonlySet<string>, hariIni: string): Promise<AktorSetuju> {
    const w = await baris<Wakil>(sql`SELECT ${KOLOM_WAKIL} FROM persetujuan_wakil w JOIN "user" u ON u.id = w.dari_id WHERE w.ke_id = ${session.user.id} AND w.cabut_pada IS NULL AND ${hariIni}::date BETWEEN w.mulai AND w.sampai AND ${AKTIF} ORDER BY w.pada`), asal = new Map(await Promise.all([...new Set(w.map((x) => x.dariId))].map(async (d) => [d, await getUserPermissions(d)] as const)));
    return { id: session.user.id, nama: session.user.name ?? session.user.id, izin, wakil: w.map((x) => ({ w: x, izin: asal.get(x.dariId)! })) };
}
const adaIzin = (j: JenisSetuju, izin: ReadonlySet<string>) => JENIS_SETUJU[j].izin.some((k) => izin.has(k));
export const jenisSendiri = (izin: ReadonlySet<string>) => SEMUA_JENIS.filter((j) => adaIzin(j, izin));
/** Jenis yang mungkin diputuskan akun ini, sendiri atau mewakili; yang lain tidak dibaca sama sekali. */
const jenisAkun = (a: AktorSetuju) => SEMUA_JENIS.filter((j) => adaIzin(j, a.izin) || a.wakil.some((x) => x.w.jenis.includes(j) && adaIzin(j, x.izin)));

export const sidik = (b: BarisTunggu) => createHash("sha256").update(isiBukti(b)).digest("hex");
/** `sendiri` = pengajuannya sendiri, jadi menyetujuinya harus beralasan (BL-10). `mewakili` = atas nama siapa. */
export type BarisAkun = BarisTunggu & { sidik: string; sendiri: boolean; mewakili: { id: string; nama: string } | null };
/** Izinnya sendiri didahulukan; penunjukan sebagai pengganti hanya dipakai untuk yang tidak bisa diputuskannya sendiri. */
function caraPutus(b: BarisTunggu, a: AktorSetuju, hariIni: string): { w: AktorSetuju["wakil"][number] | null } | { sebab: string } {
    const sebab = bolehPutus(b, a.id, a.izin, null, hariIni);
    if (!sebab) return { w: null };
    let lain = "";
    // Mewakili dua orang tidak membuat pengajuan yang satu bisa diputuskan lewat yang lain.
    if (a.wakil.some((x) => b.milik.includes(x.w.dariId))) return { sebab: "Pengajuan Anda atau yang Anda wakili harus diputuskan orang lain." };
    for (const w of a.wakil) { const s = bolehPutus(b, a.id, w.izin, w.w, hariIni); if (!s) return { w }; if (w.w.jenis.includes(b.jenis)) lain ||= s; }
    return { sebab: lain || sebab };
}
export async function untukAkun(a: AktorSetuju, hariIni: string): Promise<BarisAkun[]> {
    return (await muatTunggu(jenisAkun(a), hariIni)).flatMap((b) => { const c = caraPutus(b, a, hariIni); return "sebab" in c ? [] : [{ ...b, sidik: sidik(b), sendiri: !c.w && b.milik.includes(a.id), mewakili: c.w && { id: c.w.w.dariId, nama: c.w.w.dariNama } }]; });
}

// ---------------------------------------------------------------- menjalankan putusan
const TUTUP = tolak(403, "Akun Anda belum diberi izin memutuskan ini.");
const jalan: Record<JenisSetuju, (b: BarisTunggu, setuju: boolean, alasan: string, s: Sesi, izin: ReadonlySet<string>, hariIni: string) => Promise<object>> = {
    beli: async (b, y, ket, s, izin) => langkahBeli({ id: b.id, langkah: y ? "setuju" : "tolak", ket, dilihat: b.cek }, await akunUmum(s, izin)),
    lepas: async (b, y, ket, s, izin) => putusLepas({ id: b.id, putusan: y ? "setuju" : "tolak", ket }, await akunUmum(s, izin)),
    anggaran: async (b, y, alasan, s, izin) => { const a = akunManajemen(s, izin); return a ? putusAnggaran({ id: [b.id], putusan: y ? "berlaku" : "ditolak", alasan }, a) : TUTUP; },
    ajuan: async (b, y, alasan, s, izin) => { const a = akunManajemen(s, izin); return a ? putusAjuan({ id: b.id, putusan: y ? "disetujui" : "ditolak", alasan, lebih: b.cek ?? 0 }, a) : TUTUP; },
    pindah: async (b, y, catatan, s, izin, hariIni) => { const a = akunDana(s, izin); return a ? putusPindah({ id: b.id, putusan: y ? "disetujui" : "ditolak", catatan }, hariIni, a) : TUTUP; },
    jurnal: async (b, y, alasan, s, izin) => { const a = akunBuku(s, izin); return a ? putusRancangan({ id: b.id, setuju: y, alasan }, a) : TUTUP; },
    aturan: async (b, y, alasan, s, izin, hariIni) => { const a = akunBuku(s, izin); return a ? putusAturan({ id: b.id, putusan: y ? "setuju" : "tolak", alasan }, hariIni, a) : TUTUP; },
    pemasok: async (b, y, ket, s, izin, hariIni) => putusUsul({ id: b.id, langkah: y ? "sah" : "ditolak", ket }, akunPemasok(s, izin), hariIni),
    butuh: async (b, y, alasan, s, izin) => langkahButuh({ id: b.id, langkah: y ? "setuju" : "tolak", alasan }, akunRekrut(s, izin)),
    kemasan: async (b, y, catatan, s) => putusKemasan({ id: Number(b.id), keputusan: y ? "sah" : "ditolak", catatan }, { id: s.user.id, nama: s.user.name ?? s.user.id }),
    barcode: async (b, y, _alasan, s, izin) => { const a = akunGudang(s, izin); return a ? putusBarcode(Number(b.id), y, a) : TUTUP; },
    aturan_usaha: async (b, y, catatan, s, izin, hariIni) => (y ? sahkan : kembalikan)({ id: b.id, versi: b.cek, catatan }, aktorAturan(s.user, izin), hariIni),
    kecuali: async (b, y, catatan, s, izin, hariIni) => putusKecuali({ id: b.id, versi: b.cek, setuju: y, catatan }, aktorAturan(s.user, izin), hariIni),
    alur: async (b, y, catatan, s, izin, hariIni) => (y ? sahkanAlur : kembalikanAlur)({ id: b.id, versi: b.cek, catatan }, aktorAlur(s.user, izin), hariIni),
};
const jabatanAkun = async (akunId: string, hariIni: string) => (await baris<{ jabatan: string }>(sql`SELECT j.nama AS jabatan FROM hr.karyawan k JOIN hr.tugas t ON t.karyawan_id = k.id AND t.jenis = 'utama' AND ${berlakuPada(hariIni)} JOIN hr.jabatan j ON j.id = t.jabatan_id WHERE k.user_id = ${akunId} AND k.digabung_ke IS NULL LIMIT 1`))[0]?.jabatan ?? "";
const HILANG = tolak(409, "Pengajuan ini sudah diputuskan atau ditarik. Muat ulang layar."), P = persetujuanPutus;
/** Isinya dibaca ulang dan sidiknya dicocokkan, supaya yang diputuskan sama dengan yang tadi dilihat (Q798, Q802). */
export async function putus(v: Isian, a: AktorSetuju, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), jenis = v.jenis, objekId = teks(v.objekId, 40), alasan = teks(v.alasan, 300), setuju = v.putusan === "setuju", dilihat = teks(v.sidik, 64);
    if (!id || !jenisSah(jenis) || !objekId || (!setuju && v.putusan !== "tolak")) return tolak(400, "Isian ini tidak dikenal. Muat ulang layar.");
    if (!setuju && alasan.length < TOLAK_MIN) return tolak(400, `Tulis alasan menolaknya, minimal ${TOLAK_MIN} huruf.`);
    const [lama] = await db.select().from(P).where(eq(P.id, id));
    if (lama) {
        if (!isiSama(lama, { jenis, objekId, putusan: setuju ? "setuju" : "tolak", alasan, olehId: a.id })) return SUDAH_ADA;
        return lama.hasil === "selesai" ? { id, pesan: lama.pesan } : tolak(409, lama.hasil === "gagal" ? lama.pesan : "Putusan ini belum diketahui hasilnya. Muat ulang layar, lalu periksa di bagian Riwayat.");
    }
    const [b] = await muatTunggu([jenis], hariIni, objekId);
    if (!b) return HILANG;
    const cara = caraPutus(b, a, hariIni);
    if ("sebab" in cara) return tolak(403, cara.sebab);
    if (sidik(b) !== dilihat) return tolak(409, "Isinya berubah sejak Anda membacanya. Muat ulang layar, lalu periksa lagi.");
    if (setuju && !alasan && !cara.w && b.milik.includes(a.id)) return tolak(400, "Anda yang mengajukan ini. Tulis alasan menyetujuinya.");
    if (setuju && !alasan && b.wajib) return tolak(400, b.wajib);
    const w = cara.w?.w ?? null, bukti = { rinci: b.rinci, perhatian: b.perhatian, pengaju: b.pengaju, diajukan: b.diajukan };
    const masuk = await db.insert(P).values({ id, jenis, objekId, judul: b.judul, nilai: b.nilai, isi: bukti, sidik: dilihat, putusan: setuju ? "setuju" : "tolak", alasan, izin: b.izin, jabatan: await jabatanAkun(a.id, hariIni), olehId: a.id, olehNama: a.nama, wakilId: w?.id ?? null, wakilDariId: w?.dariId ?? null, wakilDariNama: w?.dariNama ?? null, pada: new Date() }).onConflictDoNothing().returning({ id: P.id });
    if (!masuk.length) return tolak(409, "Putusan ini sedang dijalankan. Muat ulang layar.");
    const tutup = (hasil: "selesai" | "gagal", pesan = "") => db.update(P).set({ hasil, pesan }).where(eq(P.id, id));
    try {
        const r = await jalan[jenis](b, setuju, alasan, { user: { id: a.id, name: w ? `${a.nama} (mewakili ${w.dariNama})` : a.nama } }, new Set([b.izin]), hariIni) as Partial<Tolak> & { isiMapping?: number | null };
        if (r.galat) { await tutup("gagal", r.galat.error); return tolak(r.galat.status, r.galat.error); }
        // Kemasan disahkan, tetapi kode yang sama masih dihitung dengan isi karton lama (Q211).
        const pesan = typeof r.isiMapping === "number" ? `Kode ini masih dihitung ${r.isiMapping} per karton saat memproses order. Ubah isinya di Mapping Principal bila memang sudah berganti.` : "";
        await tutup("selesai", pesan);
        return { id, pesan };
    } catch (e) {
        // Masih menunggu = pasti batal. Selain itu hasilnya belum pasti, jadi catatannya dibiarkan `mulai`.
        if ((await muatTunggu([jenis], hariIni, objekId)).length) await tutup("gagal", "Gagal dijalankan. Belum ada yang berubah.");
        console.error("[persetujuan] putus", jenis, sebabGalat(e));
        throw e;
    }
}
/** Hanya menyetujui, dan hanya jenis yang tidak menyangkut uang. Yang gagal disebutkan satu per satu; yang lain tetap jalan (Q797). */
export async function putusBanyak(v: Isian, a: AktorSetuju, hariIni: string): Promise<object | Tolak> {
    const rows = Array.isArray(v.rows) ? v.rows as Isian[] : [];
    if (!rows.length || rows.length > MAKS_MASSAL) return tolak(400, `Pilih 1 sampai ${MAKS_MASSAL} pengajuan.`);
    if (rows.some((r) => !jenisSah(r?.jenis) || !MASSAL.includes(r.jenis))) return tolak(400, "Jenis ini harus diputuskan satu per satu.");
    const gagal: { objekId: string; sebab: string }[] = [];
    for (const r of rows) {
        const h = await putus({ id: r.id, jenis: r.jenis, objekId: r.objekId, sidik: r.sidik, putusan: "setuju", alasan: "" }, a, hariIni).catch(() => tolak(500, "Gagal dijalankan.")) as Partial<Tolak>;
        if (h.galat) gagal.push({ objekId: teks(r.objekId, 40), sebab: h.galat.error });
    }
    return { berhasil: rows.length - gagal.length, gagal };
}

// ---------------------------------------------------------------- minta penjelasan (Q756, Q796)
export async function minta(v: Isian, a: AktorSetuju, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), jenis = v.jenis, objekId = teks(v.objekId, 40), isi = teks(v.isi, 500), T = persetujuanTanya;
    if (!id || !jenisSah(jenis)) return tolak(400, "Isian ini tidak dikenal. Muat ulang layar.");
    if (!isi) return tolak(400, "Tulis yang ingin Anda ketahui.");
    const [b] = await muatTunggu([jenis], hariIni, objekId);
    if (!b) return HILANG;
    const cara = caraPutus(b, a, hariIni);
    if ("sebab" in cara) return tolak(403, cara.sebab);
    if (b.pengajuId === a.id) return tolak(400, "Anda sendiri yang mengajukan ini.");
    const nilai = { jenis, objekId, isi, olehId: a.id }, masuk = await db.insert(T).values({ id, ...nilai, judul: b.judul, olehNama: a.nama, pada: new Date(), kepadaId: b.pengajuId, kepadaNama: b.pengaju }).onConflictDoNothing().returning({ id: T.id });
    if (masuk.length) return { id };
    const [lama] = await db.select().from(T).where(eq(T.id, id));
    return isiSama(lama, nilai) ? { id } : SUDAH_ADA;
}
export async function jawabTanya(v: Isian, a: AktorSetuju): Promise<object | Tolak> {
    const id = idSah(v.id), jawab = teks(v.jawab, 1000), T = persetujuanTanya;
    if (!id || !jawab) return tolak(400, "Tulis jawabannya.");
    const [t] = await db.update(T).set({ jawab, jawabPada: new Date() }).where(and(eq(T.id, id), eq(T.kepadaId, a.id), isNull(T.jawabPada))).returning({ id: T.id });
    if (t) return { id };
    const [lama] = await db.select().from(T).where(and(eq(T.id, id), eq(T.kepadaId, a.id)));
    return !lama ? tolak(404, "Pertanyaan itu tidak ditemukan.") : lama.jawab === jawab ? { id } : tolak(409, "Pertanyaan ini sudah Anda jawab. Muat ulang layar.");
}

// ---------------------------------------------------------------- pengganti (Q799)
export async function tunjukWakil(v: Isian, a: AktorSetuju, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), keId = teks(v.keId, 100), jenis = [...new Set(Array.isArray(v.jenis) ? v.jenis : [])].sort() as JenisSetuju[], batas = v.batas === null || v.batas === undefined || v.batas === "" ? null : typeof v.batas === "number" && Number.isFinite(v.batas) && v.batas < 1e13 ? Math.round(v.batas) : Number.NaN, mulai = tanggal(v.mulai), sampai = tanggal(v.sampai), alasan = teks(v.alasan, 300), W = persetujuanWakil;
    if (!id) return tolak(400, "Isian ini tidak dikenal. Muat ulang layar.");
    const [lama] = await db.select().from(W).where(eq(W.id, id));
    if (lama) return isiSama(lama, { dariId: a.id, keId, jenis, batas, mulai, sampai, alasan }) ? { id } : SUDAH_ADA;
    const salah = periksaWakil({ dariId: a.id, keId, jenis, batas, mulai, sampai, alasan }, a.izin, hariIni);
    if (salah) return tolak(400, salah);
    return jalankan(async (tx): Promise<object | Tolak> => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('persetujuan_wakil'))`);
        const [ke] = await baris<{ nama: string }>(sql`SELECT coalesce(u.name, u.id) AS nama FROM "user" u WHERE u.id = ${keId} AND ${AKTIF}`, tx);
        if (!ke) return tolak(409, "Akun penggantinya tidak ditemukan atau sudah dinonaktifkan.");
        const [ada] = await baris<{ sampai: string }>(sql`SELECT to_char(w.sampai, 'YYYY-MM-DD') AS sampai FROM persetujuan_wakil w WHERE w.dari_id = ${a.id} AND w.ke_id = ${keId} AND w.cabut_pada IS NULL AND w.mulai <= ${sampai}::date AND w.sampai >= ${mulai}::date LIMIT 1`, tx);
        if (ada) return tolak(409, `${ke.nama} sudah ditunjuk pada tanggal itu. Akhiri dulu penunjukan yang lama kalau ingin menggantinya.`);
        await tx.insert(W).values({ id, dariId: a.id, dariNama: a.nama, keId, keNama: ke.nama, jenis, batas, mulai, sampai, alasan, pada: new Date() });
        return { id };
    });
}
/** Yang menunjuk bisa mengakhirinya kapan saja; penggantinya juga bisa mengembalikannya. */
export async function cabutWakil(v: Isian, a: AktorSetuju): Promise<object | Tolak> {
    const id = idSah(v.id), W = persetujuanWakil, [w] = id ? await db.select().from(W).where(eq(W.id, id)) : [];
    if (!w || (w.dariId !== a.id && w.keId !== a.id)) return tolak(404, "Penunjukan itu tidak ditemukan.");
    if (!w.cabutPada) await db.update(W).set({ cabutNama: a.nama, cabutPada: new Date() }).where(and(eq(W.id, id), isNull(W.cabutPada)));
    return { id };
}
