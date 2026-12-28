/*
 * Tujuan: Komponen gaji, cara hitung, dan nilainya (owner Q373). Cara hitung dan nilai bertanggal dan baru dipakai sesudah disahkan; mengesahkan usulan sendiri harus beralasan, dan nilai untuk diri sendiri selalu diputuskan orang lain.
 * Caller: app/api/gaji, ./unggah. Uji: ./gaji-pg.test.ts. Dependensi: ./aturan, ./dasar. Main Functions: simpanKomponen, usulAturan, usulNilai, sisipNilai, putusUsul. Side Effects: tulis hr.gaji_komponen, gaji_aturan, gaji_nilai, gaji_jejak.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { hrBagian, hrGajiAturan, hrGajiKomponen, hrGajiNilai, hrJabatan } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { muatKaryawan } from "@/lib/hr/dasar";
import { tanggalWita } from "@/lib/tampil";
import { CARA, GOLONGAN, HARI_HITUNG, LINGKUP, aturanPada, pinjamanJalan, rupiah, salahAturan, type Aturan, type Cara, type Golongan, type HariHitung, type Lingkup } from "./aturan";
import { ASING, BERUBAH, SENDIRI, SUDAH_ADA, TIADA, baris, catatGaji, isiSama, jalankan, kunciGaji, tolak, type AktorGaji, type Isian, type Tolak } from "./dasar";
import { muatAturan, terpotongSql } from "./hitung";

const daftarId = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(idSah))].filter(Boolean).slice(0, 500);
const angkaSah = (v: unknown, maks: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= maks ? v : null);
export async function simpanKomponen(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const id = idSah(v.id), nama = teks(v.nama, 60), golongan = teks(v.golongan, 10) as Golongan, posisi = angkaSah(v.urut, 1000);
    if (!id || !Object.hasOwn(GOLONGAN, golongan)) return ASING;
    if (!nama || posisi === null || !Number.isInteger(posisi)) return tolak(400, nama ? "Urutannya 0 sampai 1.000." : "Isi nama komponennya.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const [ada] = await tx.select().from(hrGajiKomponen).where(eq(hrGajiKomponen.id, id)), [kembar] = await tx.select({ id: hrGajiKomponen.id }).from(hrGajiKomponen).where(sql`upper(${hrGajiKomponen.nama}) = upper(${nama}) AND ${hrGajiKomponen.id} <> ${id}::uuid`);
        if (kembar) return tolak(409, `Sudah ada komponen bernama ${nama}.`);
        // Golongan menentukan ditambah atau dikurangi, jadi tidak bisa dibalik tanpa komponen baru.
        if (ada && ada.golongan !== golongan) return tolak(409, "Golongannya tidak bisa diganti. Buat komponen baru, lalu hentikan yang ini.");
        const isi = { nama, golongan, posisi, olehNama: a.nama, pada: new Date() };
        await tx.insert(hrGajiKomponen).values({ id, ...isi }).onConflictDoUpdate({ target: hrGajiKomponen.id, set: isi });
        await catatGaji(tx, a, "komponen", `${ada ? "Mengubah" : "Menambah"} komponen ${nama}`, { isi: { dulu: ada ?? null, kini: isi } });
        return { id };
    });
}

function uraiAturan(cara: Cara, v: unknown): Aturan | null {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, hari = (Array.isArray(o.hari) ? o.hari : []).filter((h): h is HariHitung => typeof h === "string" && Object.hasOwn(HARI_HITUNG, h)), jabatan = daftarId(o.jabatan);
    const kali = (Array.isArray(o.kali) ? o.kali as Isian[] : []).slice(0, 6).map((k) => ({ sampai: k.sampai === null ? null : angkaSah(k.sampai, 24), kali: angkaSah(k.kali, 10) }));
    if (o.berhenti === true) return { berhenti: true };
    if (kali.some((k, i) => k.kali === null || (k.sampai === null && i < kali.length - 1))) return null;
    const umum = jabatan.length ? { jabatan } : {};
    switch (cara) {
        case "tetap": return { ...umum, bagi: o.bagi === true };
        case "hari": return { ...umum, hari };
        case "telat": case "angsuran": case "insentif": return umum;
        case "lembur": { const dari = daftarId(o.dari); return { ...umum, dari, pembagi: dari.length ? angkaSah(o.pembagi, 1000) : null, kali: kali as Aturan["kali"] }; }
        case "persen": return { ...umum, dari: daftarId(o.dari), batas: o.batas === null || o.batas === undefined ? null : angkaSah(o.batas, 1e12) ?? -1 };
        case "isian": return { ...umum, wajib: o.wajib === true };
    }
}
/** Cara hitung komponen lain pada tanggal itu. `usul` = ikutkan yang masih diusulkan, supaya komponen baru bisa disusun sekaligus. */
async function caraLain(tx: Tx, kecuali: string, t: string, usul: boolean): Promise<Map<string, Cara>> {
    const sah = await muatAturan(tx), r = new Map<string, Cara>();
    for (const id of new Set(sah.map((v) => v.komponenId))) { const k = aturanPada(sah, id, t); if (k && !k.aturan.berhenti) r.set(id, k.cara); }
    if (usul) for (const u of await tx.select().from(hrGajiAturan).where(eq(hrGajiAturan.status, "usul"))) if (u.aturan.berhenti) r.delete(u.komponenId); else r.set(u.komponenId, u.cara);
    r.delete(kecuali);
    return r;
}
const DUA_INSENTIF = "Sudah ada komponen lain yang memakai Insentif Sales. Satu hak hanya boleh dibayar satu kali.";
export async function usulAturan(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const id = idSah(v.id), komponenId = idSah(v.komponenId), cara = teks(v.cara, 20) as Cara, mulai = tanggal(v.mulai), alasan = teks(v.alasan, 300);
    if (!id || !komponenId || !Object.hasOwn(CARA, cara)) return ASING;
    const aturan = uraiAturan(cara, v.aturan);
    if (!mulai || !alasan || !aturan) return tolak(400, !mulai ? "Isi mulai berlakunya." : !alasan ? "Tulis alasan atau dasar aturannya." : "Tingkat lemburnya belum lengkap.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const [k] = await tx.select().from(hrGajiKomponen).where(eq(hrGajiKomponen.id, komponenId)), [ada] = await tx.select().from(hrGajiAturan).where(eq(hrGajiAturan.id, id));
        if (ada) return isiSama(ada, { komponenId, cara, mulai, alasan }) ? { id } : SUDAH_ADA;
        if (!k) return TIADA;
        if (cara === "insentif" && !aturan.berhenti && k.golongan !== "hasil") return tolak(400, "Insentif Sales hanya untuk komponen penghasilan.");
        const lain = await caraLain(tx, komponenId, mulai, true), salah = salahAturan(cara, aturan, lain) ?? (cara === "insentif" && !aturan.berhenti && [...lain.values()].includes("insentif") ? DUA_INSENTIF : null);
        if (salah) return tolak(400, salah);
        if ((await tx.select({ id: hrGajiAturan.id }).from(hrGajiAturan).where(and(eq(hrGajiAturan.komponenId, komponenId), eq(hrGajiAturan.status, "usul")))).length) return tolak(409, "Usulan sebelumnya untuk komponen ini belum diputuskan.");
        await tx.insert(hrGajiAturan).values({ id, komponenId, cara, aturan, mulai, alasan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catatGaji(tx, a, "aturan", `Mengusulkan cara hitung ${k.nama}: ${aturan.berhenti ? "tidak dipakai lagi" : CARA[cara].toLowerCase()}, mulai ${tanggalWita(mulai)}`, { isi: { cara, aturan, alasan } });
        return { id };
    });
}

export type NilaiMasuk = { id: string; komponenId: string; lingkup: Lingkup; lingkupId: string | null; nilai: number | null; pokok: number | null; pinjaman?: string | null; mulai: string; selesai: string | null; alasan: string };
/** Dipanggil di dalam transaksi yang sudah memegang kunciGaji. */
export async function sisipNilai(tx: Tx, n: NilaiMasuk, nama: string, untuk: string, a: AktorGaji) {
    await tx.insert(hrGajiNilai).values({ ...n, olehId: a.id, olehNama: a.nama, pada: new Date() });
    await catatGaji(tx, a, "nilai", `Mengusulkan ${nama} untuk ${untuk}, mulai ${tanggalWita(n.mulai)}`, { karyawanId: n.lingkup === "orang" ? n.lingkupId : null, isi: { nilai: n.nilai, pokok: n.pokok, selesai: n.selesai, alasan: n.alasan } });
}
export async function usulNilai(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const id = idSah(v.id), komponenId = idSah(v.komponenId), lingkup = teks(v.lingkup, 10) as Lingkup, lingkupId = v.lingkupId ? idSah(v.lingkupId) : null, mulai = tanggal(v.mulai), selesai = v.selesai ? tanggal(v.selesai) : null, alasan = teks(v.alasan, 300);
    const nilai = v.nilai === null ? null : angkaSah(v.nilai, 1e12), pokok = v.pokok === null || v.pokok === undefined ? null : angkaSah(v.pokok, 1e12);
    if (!id || !komponenId || !Object.hasOwn(LINGKUP, lingkup) || (lingkup === "semua") !== (lingkupId === null) || lingkupId === "") return ASING;
    if ((v.nilai !== null && nilai === null) || (v.pokok != null && !pokok)) return tolak(400, "Isi nilainya dengan angka.");
    if (!mulai || selesai === "" || (selesai && selesai < mulai) || !alasan) return tolak(400, !alasan ? "Tulis alasan atau dasar nilainya." : "Isi tanggal berlakunya dengan benar.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const [ada] = await tx.select().from(hrGajiNilai).where(eq(hrGajiNilai.id, id)), [k] = await tx.select().from(hrGajiKomponen).where(eq(hrGajiKomponen.id, komponenId));
        if (ada) return isiSama(ada, { komponenId, lingkup, lingkupId, nilai, pokok, mulai, selesai, alasan }) ? { id } : SUDAH_ADA;
        if (!k) return TIADA;
        const usul = await tx.select().from(hrGajiAturan).where(and(eq(hrGajiAturan.komponenId, komponenId), eq(hrGajiAturan.status, "usul"))), cara = usul[0]?.cara ?? aturanPada(await muatAturan(tx), komponenId, mulai > (selesai ?? mulai) ? mulai : selesai ?? mulai)?.cara;
        if (!cara) return tolak(409, `Tentukan dulu cara hitung ${k.nama}.`);
        if (cara === "isian" || cara === "insentif") return tolak(400, cara === "isian" ? "Komponen ini diisi tiap bulan di periodenya, bukan di sini." : "Nilainya diambil dari Insentif Sales.");
        if (pokok !== null && (cara !== "angsuran" || lingkup !== "orang")) return tolak(400, "Jumlah seluruh angsuran hanya untuk angsuran satu orang.");
        if (cara === "persen" && (nilai ?? 0) > 100) return tolak(400, "Persennya paling besar 100.");
        const orang = lingkup === "orang" ? await muatKaryawan(lingkupId!, tx) : null, [b] = lingkup === "bagian" ? await tx.select().from(hrBagian).where(eq(hrBagian.id, lingkupId!)) : [], [j] = lingkup === "jabatan" ? await tx.select().from(hrJabatan).where(eq(hrJabatan.id, lingkupId!)) : [];
        const untuk = lingkup === "semua" ? "semua karyawan" : orang?.nama ?? b?.nama ?? j?.nama;
        if (!untuk) return TIADA;
        if (orang?.userId === a.id) return SENDIRI;
        let pinjaman: string | null = null;
        if (cara === "angsuran" && orang) {
            // Cicilan yang diganti di tengah jalan tetap satu pinjaman: yang sudah terpotong tidak terulang dari nol.
            const rows = await baris<{ status: string; mulai: string; selesai: string | null; urut: number; nilai: number | null; pokok: number | null; pinjaman: string | null; terpotong: number }>(sql`SELECT status, to_char(mulai, 'YYYY-MM-DD') AS mulai, to_char(selesai, 'YYYY-MM-DD') AS selesai, urut::int, nilai::float8 AS nilai, pokok::float8 AS pokok, pinjaman, ${terpotongSql(sql`n.pinjaman`, sql`n.lingkup_id`)} AS terpotong FROM hr.gaji_nilai n WHERE komponen_id = ${komponenId}::uuid AND lingkup_id = ${orang.id}::uuid AND status IN ('usul', 'sah')`, tx);
            if (rows.some((r) => r.status === "usul")) return tolak(409, `Usulan ${k.nama} untuk ${orang.nama} sebelumnya belum diputuskan.`);
            const jalan = pinjamanJalan(rows, mulai);
            if (nilai !== null && jalan && !(pokok !== null && pokok > jalan.terpotong)) return tolak(400, `Pinjaman ini masih berjalan, sudah terpotong ${rupiah(jalan.terpotong)} dari ${rupiah(jalan.pokok!)}. Isi jumlah seluruhnya, termasuk yang sudah terpotong.`);
            const sisa = nilai !== null && !jalan ? rows.find((r) => r.mulai > mulai && r.nilai !== null && r.pokok !== null && r.terpotong >= r.pokok) : undefined;
            if (sisa) return tolak(409, `Pinjaman sebelumnya sudah lunas, tetapi masih punya nilai yang mulai ${tanggalWita(sisa.mulai)}. Pilih mulai sesudah tanggal itu, supaya angsuran yang baru tidak tergantikan.`);
            if (nilai !== null && pokok !== null) pinjaman = jalan?.pinjaman ?? id;
        }
        await sisipNilai(tx, { id, komponenId, lingkup, lingkupId, nilai, pokok, pinjaman, mulai, selesai, alasan }, k.nama, untuk, a);
        return { id };
    });
}
/** Usulan nilai (alias `n`) yang menyangkut penghasilan akun itu sendiri: nilainya untuk dia, atau dia yang mengusulkannya untuk jabatan atau bagiannya sendiri. */
export const usulSendiri = (akun: string) => sql`EXISTS (SELECT 1 FROM hr.karyawan s WHERE s.user_id = ${akun} AND s.digabung_ke IS NULL AND ((n.lingkup = 'orang' AND n.lingkup_id = s.id) OR (n.oleh_id = ${akun} AND n.lingkup IN ('jabatan', 'bagian') AND EXISTS (SELECT 1 FROM hr.tugas t JOIN hr.jabatan j ON j.id = t.jabatan_id WHERE t.karyawan_id = s.id AND t.jenis = 'utama' AND t.batal_alasan = '' AND (t.selesai IS NULL OR t.selesai >= n.mulai) AND (n.selesai IS NULL OR t.mulai <= n.selesai) AND n.lingkup_id IN (t.jabatan_id, j.bagian_id)))))`;
/** sah dan tolak = pengesah; batal = ditarik penyusun. Yang menyangkut penghasilannya sendiri diputuskan orang lain. */
export async function putusUsul(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const jenis = teks(v.jenis, 10), hasil = teks(v.hasil, 10) as "sah" | "tolak" | "batal", ids = daftarId(v.ids), alasan = teks(v.alasan, 300);
    if (!ids.length || !["aturan", "nilai"].includes(jenis) || !["sah", "tolak", "batal"].includes(hasil)) return ASING;
    if (hasil === "batal" ? !a.kelola : !a.sahkan) return tolak(403, hasil === "batal" ? "Hanya penyusun gaji yang menarik usulan." : "Hanya yang diberi izin mengesahkan yang bisa memutuskannya.");
    if (hasil === "tolak" && !alasan) return tolak(400, "Tulis alasan menolaknya.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const putus = { status: hasil, putusId: a.id, putusNama: a.nama, putusPada: new Date(), putusAlasan: alasan };
        if (jenis === "aturan") {
            const rows = await tx.select().from(hrGajiAturan).where(inArray(hrGajiAturan.id, ids));
            if (rows.length !== ids.length || rows.some((r) => r.status !== "usul")) return BERUBAH;
            if (hasil === "sah" && !alasan && rows.some((r) => r.olehId === a.id)) return tolak(400, "Anda yang mengusulkannya, jadi tulis alasan mengesahkannya sendiri.");
            if (hasil === "sah") for (const r of rows) {
                const lain = await caraLain(tx, r.komponenId, r.mulai, false); for (const y of rows) if (y.id !== r.id) if (y.aturan.berhenti) lain.delete(y.komponenId); else lain.set(y.komponenId, y.cara);
                const salah = salahAturan(r.cara, r.aturan, lain) ?? (r.cara === "insentif" && !r.aturan.berhenti && [...lain.values()].includes("insentif") ? DUA_INSENTIF : null);
                if (salah) return tolak(409, `${salah} Sahkan dulu komponen yang menjadi dasarnya.`);
            }
            await tx.update(hrGajiAturan).set(putus).where(inArray(hrGajiAturan.id, ids));
        } else {
            const rows = await tx.select().from(hrGajiNilai).where(inArray(hrGajiNilai.id, ids));
            if (rows.length !== ids.length || rows.some((r) => r.status !== "usul")) return BERUBAH;
            if (hasil !== "batal" && (await baris(sql`SELECT 1 FROM hr.gaji_nilai n WHERE n.id = ANY(${sql.param(ids)}::uuid[]) AND ${usulSendiri(a.id)} LIMIT 1`, tx)).length) return SENDIRI;
            if (hasil === "sah" && !alasan && rows.some((r) => r.olehId === a.id)) return tolak(400, "Anda yang mengusulkannya, jadi tulis alasan mengesahkannya sendiri.");
            if (hasil === "sah") {
                const tanpa = await baris<{ nama: string }>(sql`SELECT DISTINCT k.nama FROM hr.gaji_nilai n JOIN hr.gaji_komponen k ON k.id = n.komponen_id WHERE n.id = ANY(${sql.param(ids)}::uuid[]) AND NOT EXISTS (SELECT 1 FROM hr.gaji_aturan r WHERE r.komponen_id = n.komponen_id AND r.status = 'sah')`, tx);
                if (tanpa.length) return tolak(409, `Sahkan dulu cara hitung ${tanpa.map((x) => x.nama).join(", ")}.`);
            }
            await tx.update(hrGajiNilai).set(putus).where(inArray(hrGajiNilai.id, ids));
        }
        const nama = await baris<{ nama: string; n: number }>(jenis === "aturan" ? sql`SELECT k.nama, count(*)::int AS n FROM hr.gaji_aturan r JOIN hr.gaji_komponen k ON k.id = r.komponen_id WHERE r.id = ANY(${sql.param(ids)}::uuid[]) GROUP BY 1 ORDER BY 1` : sql`SELECT k.nama, count(*)::int AS n FROM hr.gaji_nilai r JOIN hr.gaji_komponen k ON k.id = r.komponen_id WHERE r.id = ANY(${sql.param(ids)}::uuid[]) GROUP BY 1 ORDER BY 1`, tx);
        await catatGaji(tx, a, `putus_${jenis}`, `${{ sah: "Mengesahkan", tolak: "Menolak", batal: "Menarik" }[hasil]} ${jenis === "aturan" ? "cara hitung" : "nilai"} ${nama.map((x) => `${x.nama}${x.n > 1 ? ` (${x.n})` : ""}`).join(", ")}`, { isi: { ids, alasan } });
        return { jumlah: ids.length };
    });
}
