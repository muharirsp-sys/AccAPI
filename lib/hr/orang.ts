/*
 * Tujuan: Data karyawan dan susunan organisasi (owner Q343-Q351, Q353, Q358, Q434): bagian, jabatan, pendaftaran, kode Accurate, masa kerja, penugasan, data pribadi, dan dokumen.
 *   Nomor karyawan tidak pernah berubah. Tidak ada yang digabung sendiri. Perubahan penugasan menutup yang lama dan membuka yang baru; yang salah catat ditandai batal, tidak dihapus. Penugasan tidak memberi izin aplikasi (Q345).
 * Caller: app/api/karyawan, ./ajuan (ubahan data yang disetujui). Uji: ./hr-pg.test.ts. Dependensi: ./dasar, ./aturan, ./rangkaian, lib/gudang/aturan.
 * Main Functions: simpanBagian, simpanJabatan, daftarkan(Satu, Banyak), ubahKaryawan, ubahPribadi, terapkanPribadi, aturKode, gabungkan, uraiMasa, catatMasa, mulaiMasa, akhiriMasa, batalMasa, uraiTugas, catatTugas, simpanTugas, akhiriTugas, batalTugas, simpanBerkas, tutupBerkas, simpanIsi.
 * Side Effects: tulis hr.bagian, jabatan, karyawan, kode, masa_kerja, tugas, berkas(_isi), jejak. Tidak menulis ke Accurate dan tidak mengubah akun atau izin aplikasi.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { hrBagian, hrBerkas, hrBerkasIsi, hrJabatan, hrKaryawan, hrKode, hrMasaKerja, hrTugas } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { tanggalWita } from "@/lib/tampil";
import { IKATAN, JENIS_BERKAS, JENIS_TUGAS, PRIBADI, geser, type Ikatan, type JenisBerkas, type JenisTugas, type Pribadi } from "./aturan";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, catat, isiSama, jalankan, kunci, muatKaryawan, tolak, type Aktor, type Isian, type Karyawan, type Tolak } from "./dasar";
import { susunRangkaian } from "./rangkaian";

type Oleh = { id: string; nama: string };
const bulat = (v: unknown, maks: number, min = 0) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= maks ? v : null);
const daftar = (v: unknown, maks: number, panjang = 80) => (Array.isArray(v) ? [...new Set(v.map((x) => teks(x, panjang)).filter(Boolean))].slice(0, maks) : []);
const DIGABUNG = tolak(404, "Karyawan itu tidak ditemukan.");
const SENDIRI = tolak(403, "Data Anda sendiri dan akun Anda diatur petugas lain.");

// ---------------------------------------------------------------- susunan (Q347)
export async function simpanBagian(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), nama = teks(v.nama, 80), indukId = v.indukId ? idSah(v.indukId) : null, aktif = v.aktif !== false;
    if (!id || (v.indukId && !indukId)) return ASING;
    if (!nama) return tolak(400, "Isi nama bagiannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const semua = await tx.select().from(hrBagian), lama = semua.find((x) => x.id === id);
        if (aktif && semua.some((x) => x.id !== id && x.aktif && x.nama.toUpperCase() === nama.toUpperCase())) return tolak(409, `Bagian ${nama} sudah ada.`);
        if (indukId && !semua.some((x) => x.id === indukId && x.aktif)) return BERUBAH;
        for (let x = indukId; x; x = semua.find((y) => y.id === x)?.indukId ?? null) if (x === id) return tolak(400, "Bagian tidak bisa berada di bawah dirinya sendiri.");
        if (!aktif && ((await baris(sql`SELECT 1 FROM hr.jabatan WHERE bagian_id = ${id}::uuid AND aktif LIMIT 1`, tx)).length || semua.some((x) => x.aktif && x.indukId === id))) return tolak(409, "Bagian ini masih punya jabatan atau bagian di bawahnya. Pindahkan atau nonaktifkan dulu.");
        const isi = { nama, indukId, aktif, olehNama: a.nama, pada: new Date() };
        if (lama) await tx.update(hrBagian).set(isi).where(eq(hrBagian.id, id)); else await tx.insert(hrBagian).values({ id, ...isi });
        await catat(tx, null, "bagian", `Bagian ${nama} ${lama ? (aktif ? "diubah" : "dinonaktifkan") : "ditambahkan"}`, a, { isi: { id, nama, indukId, aktif, dulu: lama?.nama } });
        return { id };
    });
}
export async function simpanJabatan(v: Isian, a: Aktor, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), nama = teks(v.nama, 80), bagianId = idSah(v.bagianId), tingkat = bulat(v.tingkat, 9, 1), posisi = bulat(v.posisi, 1000), minimalHadir = bulat(v.minimalHadir, 1000), aktif = v.aktif !== false;
    if (!id || !bagianId) return ASING;
    if (!nama || tingkat === null || posisi === null || minimalHadir === null) return tolak(400, "Isi nama, tingkat 1 sampai 9, jumlah posisi, dan jumlah minimal yang hadir.");
    if (minimalHadir > posisi && posisi > 0) return tolak(400, "Jumlah minimal yang hadir tidak bisa lebih banyak daripada posisinya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(hrJabatan).where(eq(hrJabatan.id, id)), [bagian] = await tx.select().from(hrBagian).where(eq(hrBagian.id, bagianId));
        if (!bagian?.aktif) return BERUBAH;
        if (aktif && (await baris(sql`SELECT 1 FROM hr.jabatan WHERE id <> ${id}::uuid AND aktif AND bagian_id = ${bagianId}::uuid AND upper(nama) = upper(${nama})`, tx)).length) return tolak(409, `Jabatan ${nama} sudah ada di bagian ${bagian.nama}.`);
        if (!aktif && (await baris(sql`SELECT 1 FROM hr.tugas t WHERE t.jabatan_id = ${id}::uuid AND t.batal_alasan = '' AND (t.selesai IS NULL OR t.selesai >= ${hariIni}::date) LIMIT 1`, tx)).length) return tolak(409, "Jabatan ini masih dipegang karyawan. Pindahkan dulu penugasannya.");
        const isi = { nama, bagianId, tingkat, posisi, minimalHadir, aktif, olehNama: a.nama, pada: new Date() };
        if (lama) await tx.update(hrJabatan).set(isi).where(eq(hrJabatan.id, id)); else await tx.insert(hrJabatan).values({ id, ...isi });
        await catat(tx, null, "jabatan", `Jabatan ${nama} ${lama ? (aktif ? "diubah" : "dinonaktifkan") : "ditambahkan"}`, a, { isi: { id, nama, bagianId, tingkat, posisi, minimalHadir, aktif, dulu: lama && { nama: lama.nama, posisi: lama.posisi } } });
        return { id };
    });
}

// ---------------------------------------------------------------- mendaftarkan (Q343, Q344, Q353)
const nomorBaru = async (tx: Tx) => (await baris<{ n: string }>(sql`SELECT lpad((coalesce(max(nomor::int), 0) + 1)::text, 6, '0') AS n FROM hr.karyawan`, tx))[0].n;
async function cekAkun(tx: Tx, userId: string, kecuali: string): Promise<Tolak | null> {
    if (!(await baris(sql`SELECT 1 FROM "user" WHERE id = ${userId}`, tx)).length) return BERUBAH;
    const [p] = await baris<{ nama: string }>(sql`SELECT nama FROM hr.karyawan WHERE user_id = ${userId} AND id <> ${kecuali}::uuid`, tx);
    return p ? tolak(409, `Akun itu sudah dipakai karyawan ${p.nama}.`) : null;
}
/** Kode harus ada di Accurate dan belum milik orang lain. */
async function cekKode(tx: Tx, kode: readonly string[], karyawanId: string): Promise<Tolak | null> {
    if (!kode.length) return null;
    const ada = await baris<{ kode: string; pemilik: string | null }>(sql`SELECT e.number AS kode, max(k.nama) FILTER (WHERE k.id IS NOT NULL AND k.id <> ${karyawanId}::uuid) AS pemilik FROM accurate_employee e LEFT JOIN hr.kode h ON h.kode = e.number LEFT JOIN hr.karyawan k ON k.id = h.karyawan_id WHERE e.number = ANY(${sql.param(kode)}::text[]) GROUP BY 1`, tx);
    const milik = ada.find((x) => x.pemilik);
    return milik ? tolak(409, `Kode ${milik.kode} sudah milik ${milik.pemilik}.`) : ada.length !== kode.length ? tolak(400, "Ada kode yang tidak ditemukan di data karyawan Accurate.") : null;
}
const pasangKode = async (tx: Tx, kode: readonly string[], karyawanId: string, a: Oleh) => { for (const k of kode) await tx.insert(hrKode).values({ kode: k, karyawanId, alasan: "", olehNama: a.nama, pada: new Date() }).onConflictDoUpdate({ target: hrKode.kode, set: { karyawanId, alasan: "", olehNama: a.nama, pada: new Date() } }); };
export const daftarkanSatu = async (tx: Tx, x: { id: string; nama: string; noHp: string; userId: string | null; kode: string[] }, a: Oleh): Promise<{ nomor: string } | Tolak> => {
    // Kode salesman membuka insentif dan kunjungan miliknya, jadi tidak ada yang memasangnya ke dirinya sendiri.
    const salah = (x.userId === a.id && x.kode.length ? SENDIRI : null) || (x.userId && await cekAkun(tx, x.userId, x.id)) || await cekKode(tx, x.kode, x.id);
    if (salah) return salah;
    const nomor = await nomorBaru(tx), pada = new Date();
    await tx.insert(hrKaryawan).values({ id: x.id, nomor, nama: x.nama, noHp: x.noHp, userId: x.userId, dibuatNama: a.nama, dibuatPada: pada, diubahPada: pada });
    await pasangKode(tx, x.kode, x.id, a);
    await catat(tx, x.id, "daftar", `Didaftarkan dengan nomor ${nomor}${x.kode.length ? `, kode ${x.kode.join(", ")}` : ""}`, a, { isi: { kode: x.kode, userId: x.userId } });
    return { nomor };
};
const uraiDaftar = (v: Isian) => ({ id: idSah(v.id), nama: teks(v.nama, 120), noHp: teks(v.noHp, 30), userId: teks(v.userId, 100) || null, kode: daftar(v.kode, 20, 60) });
/** Kiriman ulang yang kodenya sudah diganti di layar bukan kiriman yang sama. */
const kodeSama = async (tx: Tx, x: { id: string; kode: string[] }[]) => { const r = await tx.select({ kode: hrKode.kode, id: hrKode.karyawanId }).from(hrKode).where(inArray(hrKode.karyawanId, x.map((y) => y.id))); return x.every((y) => { const k = r.filter((z) => z.id === y.id).map((z) => z.kode); return k.length === y.kode.length && y.kode.every((z) => k.includes(z)); }); };
export const HP = /^[0-9+ -]{8,30}$/;
export async function daftarkan(v: Isian, a: Aktor): Promise<object | Tolak> {
    const x = uraiDaftar(v);
    if (!x.id) return ASING;
    if (!x.nama || (x.noHp && !HP.test(x.noHp))) return tolak(400, x.nama ? "Nomor ponsel hanya berisi angka." : "Isi nama karyawannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const lama = await muatKaryawan(x.id, tx);
        if (lama) return isiSama(lama, { nama: x.nama, noHp: x.noHp, userId: x.userId }) && await kodeSama(tx, [x]) ? { id: x.id, nomor: lama.nomor } : SUDAH_ADA;
        const r = await daftarkanSatu(tx, x, a);
        return "galat" in r ? r : { id: x.id, ...r };
    });
}
/** Yang sudah dicentang HRD di layar Cocokkan, sekali simpan. Satu yang bermasalah membatalkan semuanya, supaya yang dilihat dan yang tersimpan sama. */
export async function daftarkanBanyak(v: Isian, a: Aktor): Promise<object | Tolak> {
    const semua = (Array.isArray(v.orang) ? v.orang as Isian[] : []).map(uraiDaftar);
    if (!semua.length || semua.length > 300 || semua.some((x) => !x.id || !x.nama || !x.kode.length)) return tolak(400, "Centang orang yang akan didaftarkan, paling banyak 300 sekali simpan.");
    const pakai = (x: string[]) => new Set(x).size !== x.length;
    if (pakai(semua.flatMap((x) => x.kode)) || pakai(semua.flatMap((x) => (x.userId ? [x.userId] : [])))) return tolak(400, "Ada kode atau akun yang dipakai dua orang sekaligus.");
    try {
        return await db.transaction(async (tx) => {
            await kunci(tx);
            const ada = new Map((await tx.select().from(hrKaryawan).where(inArray(hrKaryawan.id, semua.map((x) => x.id)))).map((x) => [x.id, x]));
            if (ada.size) return semua.every((x) => { const y = ada.get(x.id); return y && isiSama(y, { nama: x.nama, noHp: x.noHp, userId: x.userId }); }) && await kodeSama(tx, semua) ? { jumlah: ada.size } : SUDAH_ADA;
            for (const x of semua) { const r = await daftarkanSatu(tx, x, a); if ("galat" in r) throw r; }
            return { jumlah: semua.length };
        });
    } catch (e) { if (e && typeof e === "object" && "galat" in e) return e as Tolak; throw e; }
}
/** Orang di laporan mesin yang belum dikenal: didaftarkan baru, atau nomornya dipasang ke karyawan yang dicentang petugas. Semua atau tidak sama sekali. */
export async function orangMesin(v: Isian, a: Aktor): Promise<object | Tolak> {
    const semua = (Array.isArray(v.orang) ? v.orang as Isian[] : []).map((x) => ({ id: idSah(x.id), pin: teks(x.pin, 40).replace(/^0+(?=.)/, ""), nama: teks(x.nama, 120), lama: x.lama === true }));
    if (!semua.length || semua.length > 500 || semua.some((x) => !x.id || !x.pin || !x.nama)) return tolak(400, "Centang orang yang akan didaftarkan, paling banyak 500 sekali simpan.");
    if (new Set(semua.map((x) => x.id)).size !== semua.length || new Set(semua.map((x) => x.pin)).size !== semua.length) return tolak(400, "Ada orang atau nomor mesin yang dipakai dua kali.");
    try {
        return await db.transaction(async (tx) => {
            await kunci(tx);
            const pemilik = new Map((await baris<{ id: string; nama: string; mesin: string }>(sql`SELECT id, nama, ltrim(nomor_mesin, '0') AS mesin FROM hr.karyawan WHERE ltrim(nomor_mesin, '0') = ANY(${sql.param(semua.map((x) => x.pin))}::text[])`, tx)).map((x) => [x.mesin, x]));
            let baru = 0, terhubung = 0;
            for (const x of semua) {
                const p = pemilik.get(x.pin);
                if (p?.id === x.id) continue; // kiriman ulang
                if (p) throw tolak(409, `Nomor mesin ${x.pin} sudah dipakai ${p.nama}.`);
                const k = await muatKaryawan(x.id!, tx);
                if (x.lama !== !!k) throw BERUBAH;
                if (k?.nomorMesin) throw tolak(409, `${k.nama} sudah punya nomor mesin ${k.nomorMesin}.`);
                if (k && k.userId === a.id) throw SENDIRI;
                if (!k) { const r = await daftarkanSatu(tx, { id: x.id!, nama: x.nama, noHp: "", userId: null, kode: [] }, a); if ("galat" in r) throw r; baru++; } else terhubung++;
                await tx.update(hrKaryawan).set({ nomorMesin: x.pin, diubahPada: new Date() }).where(eq(hrKaryawan.id, x.id!));
                await catat(tx, x.id!, "ubah", `Nomor mesin absensi ${x.pin} dipasang dari laporan mesin`, a, { isi: { nomorMesin: x.pin } });
            }
            return { baru, terhubung };
        });
    } catch (e) { if (e && typeof e === "object" && "galat" in e) return e as Tolak; throw e; }
}
/** Isi yang hanya boleh dibuka pemiliknya dan pemegang izin data pribadi. */
const adaPribadi = async (tx: Tx, k: Karyawan) => Object.keys(k.pribadi).length > 0 || (await baris<{ ya: boolean }>(sql`SELECT (EXISTS (SELECT 1 FROM hr.berkas WHERE karyawan_id = ${k.id}::uuid) OR EXISTS (SELECT 1 FROM hr.ajuan WHERE karyawan_id = ${k.id}::uuid AND (jenis = 'data' OR lampiran_id IS NOT NULL))) AS ya`, tx))[0].ya;
/** Akun menentukan siapa yang membuka data, dokumen, dan pengajuan orang ini di Halaman Saya. */
async function cekPindahAkun(tx: Tx, k: Karyawan, userId: string | null, a: Aktor): Promise<Tolak | null> {
    if (userId === k.userId) return null;
    if (k.userId === a.id || userId === a.id) return SENDIRI;
    if (userId && !a.pribadi && await adaPribadi(tx, k)) return tolak(403, `Data pribadi ${k.nama} sudah terisi, jadi akunnya hanya bisa dihubungkan petugas yang boleh melihat data pribadi.`);
    return userId ? cekAkun(tx, userId, k.id) : null;
}
export async function ubahKaryawan(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), nama = teks(v.nama, 120), noHp = teks(v.noHp, 30), userId = teks(v.userId, 100) || null, nomorMesin = teks(v.nomorMesin, 40) || null, versi = teks(v.versi, 40);
    if (!id) return ASING;
    if (!nama || (noHp && !HP.test(noHp))) return tolak(400, nama ? "Nomor ponsel hanya berisi angka." : "Isi nama karyawannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const k = await muatKaryawan(id, tx);
        if (!k) return DIGABUNG;
        if (k.diubahPada.toISOString() !== versi) return BERUBAH;
        const salah = await cekPindahAkun(tx, k, userId, a) ?? (nomorMesin !== k.nomorMesin && k.userId === a.id ? SENDIRI : null);
        if (salah) return salah;
        const [mesin] = nomorMesin ? await baris<{ nama: string }>(sql`SELECT nama FROM hr.karyawan WHERE ltrim(nomor_mesin, '0') = ltrim(${nomorMesin}, '0') AND id <> ${id}::uuid`, tx) : [];
        if (mesin) return tolak(409, `Nomor mesin ${nomorMesin} sudah dipakai ${mesin.nama}.`);
        await tx.update(hrKaryawan).set({ nama, noHp, userId, nomorMesin, diubahPada: new Date() }).where(eq(hrKaryawan.id, id));
        const beda = [nama !== k.nama && `nama dari ${k.nama} menjadi ${nama}`, noHp !== k.noHp && "nomor ponsel", userId !== k.userId && (userId ? "akun aplikasi" : "akun aplikasi dilepas"), nomorMesin !== k.nomorMesin && "nomor mesin absensi"].filter(Boolean);
        if (beda.length) await catat(tx, id, "ubah", `Diubah: ${beda.join(", ")}`, a, { isi: { dulu: { nama: k.nama, noHp: k.noHp, userId: k.userId, nomorMesin: k.nomorMesin } } });
        return { id };
    });
}
export const uraiPribadi = (v: unknown): Partial<Record<Pribadi, string>> => Object.fromEntries(Object.keys(PRIBADI).flatMap((k) => { const t = teks((v as Isian | null)?.[k], 300); return t ? [[k, t]] : []; }));
export const salahPribadi = (p: Partial<Record<Pribadi, string>>) => (p.ktp && !/^[0-9]{16}$/.test(p.ktp) ? "Nomor KTP berisi 16 angka." : p.lahir_tanggal && !tanggal(p.lahir_tanggal) ? "Tanggal lahirnya tidak dikenal." : null);
/** Dipakai HRD dan pengajuan perubahan data yang sudah disetujui. Yang dicatat hanya nama isiannya, bukan nilainya. */
export async function terapkanPribadi(tx: Tx, k: Karyawan, baru: Partial<Record<Pribadi, string>>, a: Oleh) {
    const beda = (Object.keys(PRIBADI) as Pribadi[]).filter((x) => (k.pribadi[x] ?? "") !== (baru[x] ?? ""));
    await tx.update(hrKaryawan).set({ pribadi: baru, diubahPada: new Date() }).where(eq(hrKaryawan.id, k.id));
    if (beda.length) await catat(tx, k.id, "pribadi", `Data pribadi diubah: ${beda.map((x) => PRIBADI[x].toLowerCase()).join(", ")}`, a, { pribadi: true, isi: { dulu: Object.fromEntries(beda.map((x) => [x, k.pribadi[x] ?? ""])) } });
}
export async function ubahPribadi(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), baru = uraiPribadi(v.pribadi), salah = salahPribadi(baru);
    if (!id) return ASING;
    if (salah) return tolak(400, salah);
    return db.transaction(async (tx) => {
        await kunci(tx);
        const k = await muatKaryawan(id, tx);
        if (!k) return DIGABUNG;
        if (k.diubahPada.toISOString() !== teks(v.versi, 40)) return BERUBAH;
        await terapkanPribadi(tx, k, baru, a);
        return { id };
    });
}
export async function aturKode(v: Isian, a: Aktor): Promise<object | Tolak> {
    const kode = daftar(v.kode, 60, 60), karyawanId = v.karyawanId ? idSah(v.karyawanId) : null, alasan = teks(v.alasan, 200);
    if (!kode.length || (v.karyawanId && !karyawanId)) return ASING;
    if (!karyawanId && !alasan) return tolak(400, "Tulis alasan kode ini bukan orang.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const k = karyawanId ? await muatKaryawan(karyawanId, tx) : null;
        if (karyawanId && !k) return DIGABUNG;
        if (k?.userId === a.id) return SENDIRI;
        const dulu = await baris<{ kode: string; id: string | null; nama: string | null }>(sql`SELECT e.number AS kode, k.id, k.nama FROM accurate_employee e LEFT JOIN hr.kode h ON h.kode = e.number LEFT JOIN hr.karyawan k ON k.id = h.karyawan_id WHERE e.number = ANY(${sql.param(kode)}::text[])`, tx);
        if (new Set(dulu.map((x) => x.kode)).size !== kode.length) return tolak(400, "Ada kode yang tidak ditemukan di data karyawan Accurate.");
        // Memindahkan kode dari orang lain harus disebut di layar, bukan terjadi diam-diam.
        const pindah = dulu.find((x) => x.id && x.id !== karyawanId);
        if (pindah && v.pindah !== true) return tolak(409, `Kode ${pindah.kode} sekarang milik ${pindah.nama}.`);
        if (k) await pasangKode(tx, kode, k.id, a);
        else for (const x of kode) await tx.insert(hrKode).values({ kode: x, karyawanId: null, alasan, olehNama: a.nama, pada: new Date() }).onConflictDoUpdate({ target: hrKode.kode, set: { karyawanId: null, alasan, olehNama: a.nama, pada: new Date() } });
        for (const lama of new Set(dulu.flatMap((x) => (x.id && x.id !== karyawanId ? [x.id] : [])))) await catat(tx, lama, "kode", `Kode ${dulu.filter((x) => x.id === lama).map((x) => x.kode).join(", ")} dilepas`, a);
        await catat(tx, karyawanId, "kode", k ? `Kode ${kode.join(", ")} dicocokkan` : `Kode ${kode.join(", ")} bukan orang: ${alasan}`, a);
        return { jumlah: kode.length };
    });
}
/** Dua pendaftaran untuk orang yang sama. Hanya boleh bila yang ditutup belum punya catatan; sesudah itu catatannya akan tercecer. */
export async function gabungkan(v: Isian, a: Aktor): Promise<object | Tolak> {
    const dari = idSah(v.dari), ke = idSah(v.ke), alasan = teks(v.alasan, 300);
    if (!dari || !ke || dari === ke) return ASING;
    if (!alasan) return tolak(400, "Tulis bagaimana Anda memastikan keduanya orang yang sama.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [d, k] = [await muatKaryawan(dari, tx), await muatKaryawan(ke, tx)];
        if (!d || !k) return DIGABUNG;
        if (d.userId === a.id || k.userId === a.id) return SENDIRI;
        if (!a.pribadi && (await adaPribadi(tx, d) || await adaPribadi(tx, k))) return tolak(403, "Data pribadinya sudah terisi, jadi hanya bisa digabungkan petugas yang boleh melihat data pribadi.");
        // Pengaduan tidak ikut dihitung: penolakannya akan memberi tahu HRD bahwa orang ini pernah mengadu.
        const [{ n }] = await baris<{ n: number }>(sql`SELECT ((SELECT count(*) FROM hr.hadir WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.hadir_tanya WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.ajuan WHERE ${dari}::uuid IN (karyawan_id, atasan_id, pengganti_id)) + (SELECT count(*) FROM hr.surat WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.cuti_ubah WHERE karyawan_id = ${dari}::uuid)
            + (SELECT count(*) FROM hr.berkas WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.tugas WHERE ${dari}::uuid IN (karyawan_id, atasan_id)) + (SELECT count(*) FROM hr.masa_kerja WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.rangkaian WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.pakai_pola WHERE lingkup_id = ${dari}::uuid)
            + (SELECT count(*) FROM hr.gaji_orang WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.gaji_isian WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.gaji_nilai WHERE lingkup_id = ${dari}::uuid) + (SELECT count(*) FROM hr.insentif_hak WHERE karyawan_id = ${dari}::uuid AND status <> 'lepas')
            + (SELECT count(*) FROM hr.kinerja_nilai WHERE ${dari}::uuid IN (karyawan_id, penilai_id)) + (SELECT count(*) FROM hr.kemampuan_orang WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM hr.rencana WHERE ${dari}::uuid IN (karyawan_id, mentor_id)) + (SELECT count(*) FROM hr.kandidat WHERE karyawan_id = ${dari}::uuid)
            + (SELECT count(*) FROM umum_minta WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM umum_gerak WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM umum_pegang WHERE ${dari}::uuid IN (dari_id, ke_id)) + (SELECT count(*) FROM umum_rusak WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM umum_ganti WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM umum_kendaraan WHERE karyawan_id = ${dari}::uuid)
            + (SELECT count(*) FROM umum_ruang WHERE pic_id = ${dari}::uuid) + (SELECT count(*) FROM umum_pesan WHERE karyawan_id = ${dari}::uuid) + (SELECT count(*) FROM umum_cek WHERE pic_id = ${dari}::uuid) + (SELECT count(*) FROM umum_rutin WHERE pic_id = ${dari}::uuid) + (SELECT count(*) FROM dokumen WHERE ${dari}::uuid IN (pic_id, pinjam_id)))::int AS n`, tx);
        if (n) return tolak(409, `${d.nama} (${d.nomor}) sudah punya catatan kerja. Gabungkan ke arah sebaliknya, atau akhiri masa kerjanya.`);
        if (d.userId && k.userId) return tolak(409, "Keduanya punya akun aplikasi. Lepas dulu akun yang tidak dipakai.");
        const userId = k.userId ?? d.userId, nomorMesin = k.nomorMesin ?? d.nomorMesin, pada = new Date();
        await tx.update(hrKaryawan).set({ digabungKe: ke, userId: null, nomorMesin: null, diubahPada: pada }).where(eq(hrKaryawan.id, dari));
        await tx.update(hrKaryawan).set({ userId, nomorMesin, noHp: k.noHp || d.noHp, pribadi: { ...d.pribadi, ...k.pribadi }, diubahPada: pada }).where(eq(hrKaryawan.id, ke));
        await tx.update(hrKode).set({ karyawanId: ke, olehNama: a.nama, pada }).where(eq(hrKode.karyawanId, dari));
        await tx.execute(sql`UPDATE hr.aduan SET karyawan_id = ${ke}::uuid WHERE karyawan_id = ${dari}::uuid`);
        // Pelatihan dikerjakan lewat akunnya, jadi kelulusannya ikut pindah bersama akun itu.
        await tx.execute(sql`UPDATE hr.belajar SET karyawan_id = ${ke}::uuid WHERE karyawan_id = ${dari}::uuid`);
        for (const [x, t] of [[ke, `Pendaftaran ${d.nomor} (${d.nama}) digabungkan ke sini: ${alasan}`], [dari, `Digabungkan ke ${k.nomor} (${k.nama}): ${alasan}`]]) await catat(tx, x, "gabung", t, a);
        return { id: ke };
    });
}

// ---------------------------------------------------------------- masa kerja (Q349, Q358)
const masaTerbuka = async (tx: Tx, karyawanId: string) => (await tx.select().from(hrMasaKerja).where(and(eq(hrMasaKerja.karyawanId, karyawanId), isNull(hrMasaKerja.selesai), eq(hrMasaKerja.batalAlasan, ""))))[0];
const akhirMasa = async (tx: Tx, karyawanId: string) => (await baris<{ t: string | null }>(sql`SELECT to_char(max(coalesce(selesai, mulai)), 'YYYY-MM-DD') AS t FROM hr.masa_kerja WHERE karyawan_id = ${karyawanId}::uuid AND batal_alasan = ''`, tx))[0].t;
type IsiMasa = { id: string; karyawanId: string; ikatan: Ikatan; mulai: string; awalIsi: string; ikatanSampai: string | null; sebab: string };
export function uraiMasa(v: Isian): IsiMasa | Tolak {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId), ikatan = teks(v.ikatan, 20) as Ikatan, mulai = tanggal(v.mulai), awalIsi = v.awal ? tanggal(v.awal) : "", ikatanSampai = v.ikatanSampai ? tanggal(v.ikatanSampai) : null, sebab = teks(v.sebab, 300);
    if (!id || !karyawanId || !Object.hasOwn(IKATAN, ikatan)) return ASING;
    if (!mulai || (v.awal && !awalIsi) || (v.ikatanSampai && !ikatanSampai)) return tolak(400, "Isi tanggal mulainya.");
    if (ikatanSampai && ikatanSampai < mulai) return tolak(400, "Tanggal berakhir harus sesudah tanggal mulai.");
    if (["kontrak", "percobaan"].includes(ikatan) && !ikatanSampai) return tolak(400, `Isi tanggal berakhirnya ${IKATAN[ikatan].toLowerCase()}, supaya ada pengingatnya.`);
    return { id, karyawanId, ikatan, mulai, awalIsi, ikatanSampai, sebab };
}
/** `buka` = ikatan sebelumnya masih berjalan, jadi ini perubahan ikatan dan bukan orang yang baru masuk. */
export async function catatMasa(tx: Tx, { id, karyawanId, ikatan, mulai, awalIsi, ikatanSampai, sebab }: IsiMasa, a: Oleh): Promise<{ buka: boolean } | Tolak> {
    const buka = await masaTerbuka(tx, karyawanId), akhir = await akhirMasa(tx, karyawanId);
    if (akhir && mulai <= akhir) return tolak(409, `Tanggal mulainya harus sesudah ${tanggalWita(akhir)}, masa kerja yang terakhir tercatat.`);
    const awal = buka?.awal ?? (awalIsi || mulai);
    if (awal > mulai) return tolak(400, "Tanggal pertama bekerja harus sebelum atau sama dengan tanggal mulai ikatan ini.");
    if (buka) await tx.update(hrMasaKerja).set({ selesai: geser(mulai, -1) }).where(eq(hrMasaKerja.id, buka.id));
    await tx.insert(hrMasaKerja).values({ id, karyawanId, ikatan, awal, mulai, ikatanSampai, sebab, olehNama: a.nama, pada: new Date() });
    await catat(tx, karyawanId, "masa", `${buka ? "Ikatan kerja menjadi" : akhir ? "Bekerja kembali sebagai" : "Masa kerja dicatat:"} ${IKATAN[ikatan].toLowerCase()} mulai ${tanggalWita(mulai)}${ikatanSampai ? ` sampai ${tanggalWita(ikatanSampai)}` : ""}${sebab ? `. ${sebab}` : ""}`, a);
    return { buka: Boolean(buka) };
}
export async function mulaiMasa(v: Isian, a: Aktor): Promise<object | Tolak> {
    const x = uraiMasa(v);
    if ("galat" in x) return x;
    const { id, karyawanId, ikatan, mulai, ikatanSampai } = x;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(hrMasaKerja).where(eq(hrMasaKerja.id, id));
        if (ada) return isiSama(ada, { karyawanId, ikatan, mulai, ikatanSampai }) ? { id } : SUDAH_ADA;
        if (!await muatKaryawan(karyawanId, tx)) return DIGABUNG;
        const r = await catatMasa(tx, x, a);
        if ("galat" in r) return r;
        // Orang baru mendapat daftar pekerjaan masuk; data lama yang baru dicatat tidak.
        if (!r.buka && v.rangkaian === true) await susunRangkaian(tx, { karyawanId, jenis: "masuk", tanggal: mulai, keterangan: "" }, a);
        return { id };
    });
}
export async function akhiriMasa(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), selesai = tanggal(v.selesai), sebab = teks(v.sebab, 300);
    if (!id) return ASING;
    if (!selesai || !sebab) return tolak(400, "Isi hari terakhir bekerja dan sebabnya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [m] = await tx.select().from(hrMasaKerja).where(eq(hrMasaKerja.id, id));
        if (!m) return TIADA;
        if (m.selesai || m.batalAlasan) return BERUBAH;
        if (selesai < m.mulai) return tolak(400, "Hari terakhir harus sesudah tanggal mulainya.");
        await tx.update(hrMasaKerja).set({ selesai, sebab }).where(eq(hrMasaKerja.id, id));
        // Penugasannya ikut berakhir, termasuk yang baru akan dimulai sesudah hari terakhir.
        await tx.execute(sql`UPDATE hr.tugas SET batal_alasan = 'Karyawan keluar sebelum penugasan ini dimulai' WHERE karyawan_id = ${m.karyawanId}::uuid AND batal_alasan = '' AND mulai > ${selesai}::date`);
        await tx.execute(sql`UPDATE hr.tugas SET selesai = ${selesai}::date WHERE karyawan_id = ${m.karyawanId}::uuid AND batal_alasan = '' AND (selesai IS NULL OR selesai > ${selesai}::date)`);
        await susunRangkaian(tx, { karyawanId: m.karyawanId, jenis: "keluar", tanggal: selesai, keterangan: sebab }, a);
        await catat(tx, m.karyawanId, "keluar", `Hari terakhir bekerja ${tanggalWita(selesai)}. ${sebab}`, a);
        return { id };
    });
}
export async function batalMasa(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), alasan = teks(v.alasan, 300);
    if (!id) return ASING;
    if (!alasan) return tolak(400, "Tulis apa yang salah catat.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [m] = await tx.select().from(hrMasaKerja).where(eq(hrMasaKerja.id, id));
        if (!m) return TIADA;
        if (m.batalAlasan || (await baris(sql`SELECT 1 FROM hr.masa_kerja WHERE karyawan_id = ${m.karyawanId}::uuid AND batal_alasan = '' AND mulai > ${m.mulai}::date`, tx)).length) return tolak(409, "Hanya catatan masa kerja yang terakhir yang bisa dibatalkan.");
        await tx.update(hrMasaKerja).set({ batalAlasan: alasan }).where(eq(hrMasaKerja.id, id));
        // Ikatan sebelumnya berlaku lagi bila ia ditutup karena catatan ini.
        await tx.execute(sql`UPDATE hr.masa_kerja SET selesai = NULL WHERE karyawan_id = ${m.karyawanId}::uuid AND batal_alasan = '' AND selesai = ${geser(m.mulai, -1)}::date AND awal = ${m.awal}::date AND ${m.awal !== m.mulai}`);
        await catat(tx, m.karyawanId, "masa", `Catatan ${IKATAN[m.ikatan].toLowerCase()} mulai ${tanggalWita(m.mulai)} dibatalkan: ${alasan}`, a);
        return { id };
    });
}

// ---------------------------------------------------------------- penugasan (Q345, Q348, Q349, Q357)
type IsiTugas = { id: string; karyawanId: string; jenis: JenisTugas; jabatanId: string; divisi: string[]; area: string; atasanId: string | null; pengarah: string[]; mulai: string; selesai: string | null; alasan: string };
export function uraiTugas(v: Isian): IsiTugas | Tolak {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId), jenis = teks(v.jenis, 20) as JenisTugas, jabatanId = idSah(v.jabatanId), divisi = daftar(v.divisi, 40), area = teks(v.area, 120), atasanId = v.atasanId ? idSah(v.atasanId) : null, pengarah = (Array.isArray(v.pengarah) ? [...new Set(v.pengarah.map(idSah))] : []), mulai = tanggal(v.mulai), selesai = v.selesai ? tanggal(v.selesai) : null, alasan = teks(v.alasan, 300);
    if (!id || !karyawanId || !jabatanId || !Object.hasOwn(JENIS_TUGAS, jenis) || (v.atasanId && !atasanId) || pengarah.length > 6 || pengarah.includes("")) return ASING;
    if (!mulai || !alasan || (v.selesai && !selesai)) return tolak(400, "Isi tanggal mulai dan alasannya.");
    if (selesai && selesai < mulai) return tolak(400, "Tanggal selesai harus sesudah tanggal mulai.");
    if (jenis === "sementara" && !selesai) return tolak(400, "Tugas sementara harus punya tanggal selesai.");
    if (jenis === "utama" && selesai) return tolak(400, "Jabatan utama berlaku sampai diganti, jadi tidak punya tanggal selesai.");
    if (atasanId === karyawanId || pengarah.includes(karyawanId)) return tolak(400, "Atasan dan pemberi arahan harus orang lain.");
    return { id, karyawanId, jenis, jabatanId, divisi, area, atasanId, pengarah, mulai, selesai, alasan };
}
/** Belum diperiksa pemanggilnya: karyawannya ada, dan transaksinya harus dibatalkan bila hasilnya penolakan. */
export async function catatTugas(tx: Tx, x: IsiTugas, a: Oleh, hariIni: string): Promise<{ pindah: boolean } | Tolak> {
    const { karyawanId, jenis, jabatanId, divisi, atasanId, pengarah, mulai, selesai, alasan } = x;
    const [j] = await tx.select().from(hrJabatan).where(eq(hrJabatan.id, jabatanId)), orang = [atasanId, ...pengarah].filter(Boolean) as string[];
    if (!j?.aktif || (orang.length && (await tx.select({ id: hrKaryawan.id }).from(hrKaryawan).where(and(inArray(hrKaryawan.id, orang), isNull(hrKaryawan.digabungKe)))).length !== new Set(orang).size)) return BERUBAH;
    const [masa] = await baris<{ keluar: boolean }>(sql`SELECT bool_and(selesai IS NOT NULL) AS keluar FROM hr.masa_kerja WHERE karyawan_id = ${karyawanId}::uuid AND batal_alasan = '' HAVING count(*) > 0`, tx);
    if (masa?.keluar) return tolak(409, "Orang ini sudah keluar. Catat dulu masa kerja barunya.");
    // Rantai atasan tidak boleh kembali ke orang yang sama: persetujuannya akan berputar.
    for (let p = atasanId, n = 0; p && n < 30; n++) {
        if (p === karyawanId) return tolak(400, "Atasan yang dipilih berada di bawah orang ini.");
        p = (await baris<{ a: string | null }>(sql`SELECT atasan_id AS a FROM hr.tugas WHERE karyawan_id = ${p}::uuid AND jenis = 'utama' AND selesai IS NULL AND batal_alasan = ''`, tx))[0]?.a ?? null;
    }
    const [buka] = jenis === "utama" ? await tx.select().from(hrTugas).where(and(eq(hrTugas.karyawanId, karyawanId), eq(hrTugas.jenis, "utama"), isNull(hrTugas.selesai), eq(hrTugas.batalAlasan, ""))) : [];
    if (buka && mulai <= buka.mulai) return tolak(409, `Jabatan utama yang sekarang mulai ${tanggalWita(buka.mulai)}. Pakai tanggal sesudahnya, atau batalkan dulu catatan yang salah.`);
    if (buka) await tx.update(hrTugas).set({ selesai: geser(mulai, -1) }).where(eq(hrTugas.id, buka.id));
    await tx.insert(hrTugas).values({ ...x, olehNama: a.nama, pada: new Date() });
    await catat(tx, karyawanId, "tugas", `${JENIS_TUGAS[jenis]} ${j.nama}${divisi.length ? ` (${divisi.join(", ")})` : ""} mulai ${tanggalWita(mulai)}${selesai ? ` sampai ${tanggalWita(selesai)}` : ""}. ${alasan}`, a);
    // Q357: pindah jabatan atau divisi menghasilkan daftar pekerjaan. Koreksi catatan lama tidak.
    const pindah = buka && (buka.jabatanId !== jabatanId || [...buka.divisi].sort().join() !== [...divisi].sort().join()) && mulai >= geser(hariIni, -31);
    if (pindah) await susunRangkaian(tx, { karyawanId, jenis: "mutasi", tanggal: mulai, keterangan: alasan }, a);
    return { pindah: Boolean(pindah) };
}
export async function simpanTugas(v: Isian, a: Aktor, hariIni: string): Promise<object | Tolak> {
    const x = uraiTugas(v);
    if ("galat" in x) return x;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const { id, ...isi } = x, [ada] = await tx.select().from(hrTugas).where(eq(hrTugas.id, id));
        if (ada) return isiSama(ada, isi) ? { id } : SUDAH_ADA;
        if (!await muatKaryawan(x.karyawanId, tx)) return DIGABUNG;
        const r = await catatTugas(tx, x, a, hariIni);
        return "galat" in r ? r : { id, rangkaian: r.pindah };
    });
}
export async function akhiriTugas(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), selesai = tanggal(v.selesai), alasan = teks(v.alasan, 300);
    if (!id) return ASING;
    if (!selesai || !alasan) return tolak(400, "Isi tanggal selesai dan alasannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [t] = await tx.select().from(hrTugas).where(eq(hrTugas.id, id));
        if (!t) return TIADA;
        if (t.batalAlasan || (t.selesai && t.jenis === "utama")) return BERUBAH;
        if (selesai < t.mulai || (t.selesai && selesai > t.selesai && t.jenis !== "sementara")) return tolak(400, "Tanggal selesainya harus sesudah tanggal mulai.");
        await tx.update(hrTugas).set({ selesai }).where(eq(hrTugas.id, id));
        await catat(tx, t.karyawanId, "tugas", `${JENIS_TUGAS[t.jenis]} yang mulai ${tanggalWita(t.mulai)} berakhir ${tanggalWita(selesai)}. ${alasan}`, a);
        return { id };
    });
}
export async function batalTugas(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), alasan = teks(v.alasan, 300);
    if (!id) return ASING;
    if (!alasan) return tolak(400, "Tulis apa yang salah catat.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [t] = await tx.select().from(hrTugas).where(eq(hrTugas.id, id));
        if (!t) return TIADA;
        if (t.batalAlasan) return BERUBAH;
        if (t.jenis === "utama" && (await baris(sql`SELECT 1 FROM hr.tugas WHERE karyawan_id = ${t.karyawanId}::uuid AND jenis = 'utama' AND batal_alasan = '' AND mulai > ${t.mulai}::date`, tx)).length) return tolak(409, "Hanya jabatan utama yang terakhir yang bisa dibatalkan.");
        await tx.update(hrTugas).set({ batalAlasan: alasan }).where(eq(hrTugas.id, id));
        if (t.jenis === "utama" && !t.selesai) await tx.execute(sql`UPDATE hr.tugas SET selesai = NULL WHERE karyawan_id = ${t.karyawanId}::uuid AND jenis = 'utama' AND batal_alasan = '' AND selesai = ${geser(t.mulai, -1)}::date`);
        await catat(tx, t.karyawanId, "tugas", `${JENIS_TUGAS[t.jenis]} yang mulai ${tanggalWita(t.mulai)} dibatalkan: ${alasan}`, a);
        return { id };
    });
}

// ---------------------------------------------------------------- dokumen (Q351, Q354)
export type BerkasMasuk = { nama: string; isi: Buffer };
export const MAKS_BERKAS = 8 * 1024 * 1024;
/** Jenis berkas dibaca dari isinya, bukan dari namanya. */
export const tipeBerkas = (b: Buffer) => (b.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "image/png" : null);
export async function simpanIsi(tx: Tx, f: BerkasMasuk, a: Oleh): Promise<{ id: string } | Tolak> {
    const tipe = tipeBerkas(f.isi);
    if (!tipe) return tolak(400, "Berkas harus PDF, JPG, atau PNG.");
    if (f.isi.length > MAKS_BERKAS) return tolak(413, "Berkas paling besar 8 MB.");
    const id = crypto.randomUUID();
    await tx.insert(hrBerkasIsi).values({ id, nama: teks(f.nama, 160) || "berkas", tipe, ukuran: f.isi.length, isi: f.isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
    return { id };
}
export async function simpanBerkas(v: Isian, f: BerkasMasuk | null, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId), jenis = teks(v.jenis, 20) as JenisBerkas, judul = teks(v.judul, 160), nomor = teks(v.nomor, 80), berlakuSampai = v.berlakuSampai ? tanggal(v.berlakuSampai) : null, ganti = v.ganti ? idSah(v.ganti) : null;
    if (!id || !karyawanId || !Object.hasOwn(JENIS_BERKAS, jenis) || (v.ganti && !ganti)) return ASING;
    if (!judul || (v.berlakuSampai && !berlakuSampai)) return tolak(400, "Isi nama dokumennya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(hrBerkas).where(eq(hrBerkas.id, id));
        if (ada) {
            const [isi] = ada.isiId ? await tx.select({ isi: hrBerkasIsi.isi }).from(hrBerkasIsi).where(eq(hrBerkasIsi.id, ada.isiId)) : [];
            return isiSama(ada, { karyawanId, jenis, judul, nomor, berlakuSampai }) && (isi && f ? isi.isi.equals(f.isi) : !isi && !f) ? { id } : SUDAH_ADA;
        }
        if (!await muatKaryawan(karyawanId, tx)) return DIGABUNG;
        const isi = f ? await simpanIsi(tx, f, a) : null;
        if (isi && "galat" in isi) return isi;
        if (ganti && !(await tx.update(hrBerkas).set({ status: "diganti", alasan: `Diganti ${judul}` }).where(and(eq(hrBerkas.id, ganti), eq(hrBerkas.karyawanId, karyawanId), eq(hrBerkas.status, "aktif"))).returning({ id: hrBerkas.id })).length) return BERUBAH;
        await tx.insert(hrBerkas).values({ id, karyawanId, jenis, judul, nomor, berlakuSampai, isiId: isi?.id ?? null, olehNama: a.nama, pada: new Date() });
        await catat(tx, karyawanId, "berkas", `Dokumen ${judul} ${ganti ? "diperbarui" : "ditambahkan"}${berlakuSampai ? `, berlaku sampai ${tanggalWita(berlakuSampai)}` : ""}`, a, { pribadi: true });
        return { id };
    });
}
export async function tutupBerkas(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), alasan = teks(v.alasan, 300);
    if (!id) return ASING;
    if (!alasan) return tolak(400, "Tulis kenapa dokumen ini tidak dipakai lagi.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [x] = await tx.update(hrBerkas).set({ status: "batal", alasan }).where(and(eq(hrBerkas.id, id), eq(hrBerkas.status, "aktif"))).returning();
        if (!x) return BERUBAH;
        await catat(tx, x.karyawanId, "berkas", `Dokumen ${x.judul} tidak dipakai lagi: ${alasan}`, a, { pribadi: true });
        return { id };
    });
}
