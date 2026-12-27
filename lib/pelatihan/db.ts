/*
 * Tujuan: Pelatihan dan kemampuan (owner Q415-Q431, Q435, Q436): materi per versi, siapa yang wajib dan sudah lulus, kemampuan tiap orang beserta buktinya, rencana pengembangan, dan pelatihan yang disyaratkan izin aplikasi.
 *   SOP tetap satu tempat (super_ai_panduan); materi hanya menautkannya. Kunci jawaban tidak pernah dikirim sebelum soalnya dijawab.
 * Caller: app/api/pelatihan, lib/kinerja/sumber (wajibOrang), lib/hr/ringkasan. Uji: lib/hr/kinerja-pg.test.ts. Dependensi: ./aturan, lib/hr/{dasar,hitung,usulan,orang}, lib/rbac/registry.
 * Main Functions: akunLatih, simpanMateri, putusMateri, hitungBelajar, wajibOrang, materiSaya, bukaMateri, belajar, isiPelatihan, rinciMateri, simpanKemampuan, catatKemampuan, isiKemampuan, simpanRencana, tutupRencana, syaratIzin.
 * Side Effects: tulis hr.materi, belajar, kemampuan(_orang), rencana, berkas_isi, jejak. Tidak mengubah izin aplikasi dan tidak menulis ke Accurate.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { hrBelajar, hrKemampuan, hrKemampuanOrang, hrMateri, hrRencana, superAiPanduan } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, berlakuPada, catat, isiSama, jalankan, karyawanAkun, kunci, muatKaryawan, tolak, type Isian, type Karyawan, type Tolak } from "@/lib/hr/dasar";
import { daftarOrang } from "@/lib/hr/hitung";
import { simpanIsi, type BerkasMasuk } from "@/lib/hr/orang";
import { paragraf } from "@/lib/hr/setelan";
import { bacaPutusan, isiPutusan, periksaPutusan, timHr } from "@/lib/hr/usulan";
import { isValidPermissionKey } from "@/lib/rbac/registry";
import { tanggalWita } from "@/lib/tampil";
import { IZIN_LATIH, keadaanBelajar, periksaJawaban, satuOrang, tanpaKunci, untukJabatan, uraiSoal, usulMentor, versiMinimal, type Keadaan, type MilikKemampuan } from "./aturan";

/** `karyawan` = data karyawan milik akun ini; atasan mengurus kemampuan timnya tanpa izin tambahan. */
export type AktorLatih = { id: string; nama: string; kelola: boolean; sahkan: boolean; karyawan: Karyawan | null };
export async function akunLatih(session: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): Promise<AktorLatih> {
    return { id: session.user.id, nama: session.user.name ?? session.user.id, kelola: izin.has(IZIN_LATIH.kelola), sahkan: izin.has(IZIN_LATIH.sahkan), karyawan: await karyawanAkun(session.user.id) };
}
const daftarId = (v: unknown, maks: number) => [...new Set((Array.isArray(v) ? v : []).map(idSah))].filter(Boolean).slice(0, maks);
const bulat = (v: unknown, dari: number, sampai: number) => (typeof v === "number" && Number.isInteger(v) && v >= dari && v <= sampai ? v : null);
const T = (k: string) => sql.raw(`to_char(${k} AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD')`);

// ---------------------------------------------------------------- materi
export async function simpanMateri(v: Isian, f: BerkasMasuk | null, a: AktorLatih, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), kode = teks(v.kode, 30).toUpperCase(), judul = teks(v.judul, 120), isi = paragraf(v.isi, 12_000), tautan = teks(v.tautan, 500), sopKode = teks(v.sopKode, 30).toUpperCase(), jabatan = daftarId(v.jabatan, 200), perubahan = teks(v.perubahan, 500);
    const akses = [...new Set((Array.isArray(v.akses) ? v.akses : []).map((x) => teks(x, 80)))].filter(Boolean), soal = uraiSoal(v.soal ?? []), lulus = bulat(v.lulus, 1, 100), batasHari = bulat(v.batasHari, 1, 365), ulangBulan = v.ulangBulan === null || v.ulangBulan === undefined ? null : bulat(v.ulangBulan, 1, 60) ?? -1;
    if (!id) return ASING;
    if (!/^[A-Z0-9-]{2,30}$/.test(kode) || !judul) return tolak(400, judul ? "Kode materi hanya huruf, angka, dan tanda hubung." : "Isi judul materinya.");
    if (tautan && !/^https:\/\/[^\s]+$/.test(tautan)) return tolak(400, "Tautan harus diawali https://");
    if (typeof soal === "string") return tolak(400, soal);
    if (lulus === null || batasHari === null || ulangBulan === -1) return tolak(400, lulus === null ? "Nilai lulus 1 sampai 100." : batasHari === null ? "Batas mengerjakan 1 sampai 365 hari." : "Diulang tiap 1 sampai 60 bulan, atau kosongkan.");
    if (akses.some((k) => !isValidPermissionKey(k))) return tolak(400, "Ada izin aplikasi yang tidak dikenal.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(hrMateri).where(eq(hrMateri.id, id)), semua = await tx.select({ id: hrMateri.id, versi: hrMateri.versi, status: hrMateri.status }).from(hrMateri).where(eq(hrMateri.kode, kode));
        if (ada && (ada.status !== "draf" || ada.kode !== kode)) return ada.kode === kode ? BERUBAH : tolak(409, "Kode materi tidak bisa diganti. Buat materi baru.");
        if (!ada && semua.some((m) => m.status === "draf")) return tolak(409, `Materi ${kode} sudah punya rancangan yang belum disahkan. Ubah rancangan itu.`);
        if (ada && v.dilihat && ada.pada.toISOString() !== teks(v.dilihat, 40)) return tolak(409, "Rancangan ini sudah diubah sejak Anda membukanya. Muat ulang, lalu periksa isinya.");
        const versi = ada?.versi ?? Math.max(0, ...semua.map((m) => m.versi)) + 1, berganti = semua.some((m) => m.status === "terbit");
        if (berganti && !ada && !v.dariId) return tolak(409, `Kode ${kode} sudah dipakai materi yang berlaku. Buka materi itu untuk membuat versi barunya.`);
        // Rancangan yang ditolak atau ditarik tidak pernah dipelajari siapa pun, jadi tidak ada perubahan yang perlu dijelaskan.
        if (berganti && !perubahan) return tolak(400, "Tulis apa yang berubah dari versi sebelumnya.");
        const [sop] = sopKode ? await tx.select({ versi: superAiPanduan.versi }).from(superAiPanduan).where(and(eq(superAiPanduan.kode, sopKode), eq(superAiPanduan.status, "terbit"), sql`${superAiPanduan.berlakuMulai} <= ${hariIni} AND coalesce(${superAiPanduan.berlakuSampai}, ${hariIni}) >= ${hariIni}`)).orderBy(desc(superAiPanduan.versi)).limit(1) : [];
        if (sopKode && !sop) return tolak(409, `SOP ${sopKode} belum ada yang berlaku.`);
        const baru = f ? await simpanIsi(tx, f, a) : null;
        if (baru && "galat" in baru) return baru;
        const berkasId = baru ? baru.id : v.tanpaBerkas === true ? null : ada?.berkasId ?? (idSah(v.dariId) ? (await tx.select({ b: hrMateri.berkasId }).from(hrMateri).where(and(eq(hrMateri.id, idSah(v.dariId)), eq(hrMateri.kode, kode))))[0]?.b ?? null : null);
        if (!isi && !tautan && !berkasId && !sopKode) return tolak(400, "Isi bahannya: tulisan, tautan, berkas, atau SOP.");
        const nilai = { judul, isi, tautan, berkasId, sopKode, sopVersi: sop?.versi ?? null, jabatan, wajib: v.wajib === true, akses, soal, lulus, ulangBulan, perubahan, ulangi: !berganti || v.ulangi !== false, batasHari, olehId: a.id, olehNama: a.nama, pada: new Date() };
        if (ada) await tx.update(hrMateri).set(nilai).where(eq(hrMateri.id, id)); else await tx.insert(hrMateri).values({ id, kode, versi, ...nilai });
        return { id, versi };
    });
}
/** `dilihat` = waktu simpan rancangan yang dibaca pengesah, supaya yang disahkan memang yang dibacanya. */
export async function putusMateri(v: Isian, a: AktorLatih): Promise<object | Tolak> {
    const id = idSah(v.id), cabut = v.putusan === "cabut", p = cabut ? { putus: "tolak" as const, alasan: teks(v.alasan, 300) } : bacaPutusan(v);
    if (!id || !p) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [m] = await tx.select().from(hrMateri).where(eq(hrMateri.id, id));
        if (!m) return TIADA;
        if (cabut) {
            if (!a.sahkan) return tolak(403, "Akun Anda belum diberi izin mengesahkan.");
            if (m.status !== "terbit") return BERUBAH;
            if (!p.alasan) return tolak(400, "Tulis alasan materi ini tidak dipakai lagi.");
        } else {
            const salah = periksaPutusan(m, p.putus, a, p.alasan);
            if (salah) return salah;
            if (p.putus === "sah") {
                if (m.pada.toISOString() !== teks(v.dilihat, 40)) return tolak(409, "Rancangannya berubah sejak Anda membukanya. Muat ulang, baca lagi, lalu putuskan.");
                await tx.update(hrMateri).set({ status: "diganti" }).where(and(eq(hrMateri.kode, m.kode), eq(hrMateri.status, "terbit")));
            }
        }
        await tx.update(hrMateri).set({ status: p.putus === "sah" ? "terbit" : "dicabut", ...isiPutusan(a, p.alasan || (p.putus === "batal" ? "Rancangan ditarik penyusunnya" : "")) }).where(eq(hrMateri.id, id));
        await catat(tx, null, "materi", `${p.putus === "sah" ? "Mengesahkan" : cabut ? "Mencabut" : p.putus === "tolak" ? "Menolak" : "Menarik"} materi ${m.judul} versi ${m.versi}${p.alasan ? `. ${p.alasan}` : ""}`, a, { isi: { materiId: id } });
        return { id };
    });
}

type Terbit = { id: string; kode: string; versi: number; judul: string; wajib: boolean; jabatan: string[]; akses: string[]; ulangi: boolean; ulangBulan: number | null; batasHari: number; terbit: string };
export type Status = { materiId: string; kode: string; judul: string; wajib: boolean; keadaan: Keadaan; batas: string; berlaku: string | null };
/** Keadaan tiap orang untuk tiap materi yang memang untuk jabatannya pada tanggal `t`. Versi dan kelulusan sesudah `t` tidak ikut, supaya penilaian bulan lalu tidak berubah. Kode yang sudah tidak dipakai lagi tidak dihitung sama sekali; versi lamanya tidak hidup kembali. */
export async function hitungBelajar(orang: readonly string[] | null, t: string, x: Pick<Tx, "execute"> = db): Promise<{ materi: Terbit[]; per: Map<string, Status[]> }> {
    const pilih = (k: string) => (orang ? sql`${sql.raw(k)} = ANY(${sql.param([...orang])}::uuid[])` : sql`true`);
    const [versi, tugas, awal, coba] = await Promise.all([
        baris<Terbit>(sql`SELECT id, kode, versi, judul, wajib, jabatan, akses, ulangi, ulang_bulan::int AS "ulangBulan", batas_hari::int AS "batasHari", ${T("putus_pada")} AS terbit FROM hr.materi m WHERE status IN ('terbit', 'diganti') AND ${T("putus_pada")} <= ${t} AND EXISTS (SELECT 1 FROM hr.materi k WHERE k.kode = m.kode AND k.status = 'terbit') ORDER BY kode, versi`, x),
        baris<{ id: string; jabatanId: string; mulai: string }>(sql`SELECT t.karyawan_id AS id, t.jabatan_id AS "jabatanId", to_char(t.mulai, 'YYYY-MM-DD') AS mulai FROM hr.tugas t WHERE ${pilih("t.karyawan_id")} AND ${berlakuPada(t)}`, x),
        daftarOrang(t, x, orang ?? undefined),
        baris<{ id: string; kode: string; versi: number; lulus: boolean; tanggal: string }>(sql`SELECT b.karyawan_id AS id, m.kode, m.versi, b.lulus, ${T("b.pada")} AS tanggal FROM hr.belajar b JOIN hr.materi m ON m.id = b.materi_id WHERE ${pilih("b.karyawan_id")} AND ${T("b.pada")} <= ${t}`, x),
    ]);
    const masuk = new Map((await baris<{ id: string; awal: string }>(sql`SELECT t.karyawan_id AS id, to_char(min(t.awal), 'YYYY-MM-DD') AS awal FROM hr.masa_kerja t WHERE ${pilih("t.karyawan_id")} AND ${berlakuPada(t)} GROUP BY 1`, x)).map((r) => [r.id, r.awal]));
    const kode = [...new Set(versi.map((v) => v.kode))], kini = kode.map((k) => versi.filter((v) => v.kode === k).at(-1)!), per = new Map<string, Status[]>();
    for (const o of awal) {
        const punya = tugas.filter((y) => y.id === o.id), milik = coba.filter((c) => c.id === o.id);
        per.set(o.id, kini.filter((m) => untukJabatan(m.jabatan, punya.map((y) => y.jabatanId))).map((m) => {
            const min = versiMinimal(versi.filter((v) => v.kode === m.kode), m.versi) ?? m, sejak = m.jabatan.length ? punya.filter((y) => m.jabatan.includes(y.jabatanId)).map((y) => y.mulai).sort()[0] ?? null : masuk.get(o.id) ?? null;
            return { materiId: m.id, kode: m.kode, judul: m.judul, wajib: m.wajib, ...keadaanBelajar({ versi: m.versi, versiMin: min.versi, terbitMin: min.terbit, batasHari: m.batasHari, ulangBulan: m.ulangBulan }, milik.filter((c) => c.kode === m.kode), sejak, t) };
        }));
    }
    return { materi: kini, per };
}
/** Yang belum lewat batas waktunya tidak dihitung kurang. */
export async function wajibOrang(orang: readonly string[] | null, t: string, x: Pick<Tx, "execute"> = db): Promise<Map<string, { wajib: number; lulus: number }>> {
    const { per } = await hitungBelajar(orang, t, x);
    return new Map([...per].map(([id, s]) => { const w = s.filter((y) => y.wajib && (y.keadaan === "lulus" || y.keadaan === "lewat")); return [id, { wajib: w.length, lulus: w.filter((y) => y.keadaan === "lulus").length }]; }));
}

// ---------------------------------------------------------------- yang belajar
export async function materiSaya(k: Karyawan, hariIni: string) {
    const [{ per }, milik, rencana] = await Promise.all([hitungBelajar([k.id], hariIni), kemampuanAkhir([k.id]), daftarRencana(sql`r.karyawan_id = ${k.id}::uuid`)]);
    return { materi: per.get(k.id) ?? [], kemampuan: milik.map((m) => ({ nama: m.kemampuan, tingkat: m.tingkat, bukti: m.bukti })), rencana };
}
const SOP = (kode: string, versi: number) => db.select({ kode: superAiPanduan.kode, versi: superAiPanduan.versi, judul: superAiPanduan.judul, isi: superAiPanduan.isi, pemilik: superAiPanduan.pemilik, pengecualian: superAiPanduan.pengecualian, dokumen: superAiPanduan.dokumen }).from(superAiPanduan).where(and(eq(superAiPanduan.kode, kode), eq(superAiPanduan.versi, versi)));
const milikku = async (materiId: string, k: Karyawan, hariIni: string) => (await hitungBelajar([k.id], hariIni)).per.get(k.id)?.find((s) => s.materiId === materiId) ?? null;
export async function bukaMateri(id: string, k: Karyawan, hariIni: string) {
    const s = id ? await milikku(id, k, hariIni) : null, [m] = s ? await db.select().from(hrMateri).where(and(eq(hrMateri.id, id), eq(hrMateri.status, "terbit"))) : [];
    if (!s || !m) return null;
    const riwayat = await baris<{ nilai: number; lulus: boolean; pada: string; versi: number }>(sql`SELECT b.nilai::int AS nilai, b.lulus, to_char(b.pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada, m.versi FROM hr.belajar b JOIN hr.materi m ON m.id = b.materi_id WHERE b.karyawan_id = ${k.id}::uuid AND m.kode = ${m.kode} ORDER BY b.pada DESC LIMIT 10`);
    return { status: s, materi: { id: m.id, kode: m.kode, versi: m.versi, judul: m.judul, isi: m.isi, tautan: m.tautan, berkas: Boolean(m.berkasId), perubahan: m.perubahan, lulus: m.lulus, soal: tanpaKunci(m.soal) }, sop: m.sopVersi === null ? null : (await SOP(m.sopKode, m.sopVersi))[0] ?? null, riwayat };
}
export async function belajar(v: Isian, a: AktorLatih, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), materiId = idSah(v.materiId), k = a.karyawan, isian = (v.jawaban && typeof v.jawaban === "object" ? v.jawaban : {}) as Record<string, number>;
    if (!id || !materiId) return ASING;
    if (!k) return tolak(409, "Akun Anda belum dihubungkan ke data karyawan. Hubungi HRD.");
    if (!await milikku(materiId, k, hariIni)) return tolak(404, "Materi ini tidak ditujukan untuk jabatan Anda, atau sudah berganti versi. Muat ulang layar.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [m] = await tx.select().from(hrMateri).where(and(eq(hrMateri.id, materiId), eq(hrMateri.status, "terbit")));
        if (!m) return BERUBAH;
        const [ada] = await tx.select().from(hrBelajar).where(eq(hrBelajar.id, id));
        if (ada && (ada.karyawanId !== k.id || ada.materiId !== materiId)) return ASING;
        const h = periksaJawaban(m.soal, ada ? Object.fromEntries(ada.jawaban.map((j) => [j.id, j.pilih])) : isian, m.lulus);
        if (!h) return tolak(400, "Masih ada soal yang belum dijawab.");
        if (!ada) await tx.insert(hrBelajar).values({ id, materiId, karyawanId: k.id, jawaban: h.rinci.map((r) => ({ id: r.id, pilih: isian[r.id], benar: r.benar })), nilai: h.nilai, lulus: h.lulus, pada: new Date() });
        return { id, ...h };
    });
}

// ---------------------------------------------------------------- yang mengelola
export async function isiPelatihan(hariIni: string) {
    const [{ materi, per }, semua, jabatan] = await Promise.all([hitungBelajar(null, hariIni),
        db.select({ id: hrMateri.id, kode: hrMateri.kode, versi: hrMateri.versi, judul: hrMateri.judul, status: hrMateri.status, wajib: hrMateri.wajib, sopKode: hrMateri.sopKode, sopVersi: hrMateri.sopVersi, jabatan: hrMateri.jabatan, akses: hrMateri.akses, olehNama: hrMateri.olehNama, pada: hrMateri.pada, putusNama: hrMateri.putusNama, putusPada: hrMateri.putusPada, putusAlasan: hrMateri.putusAlasan, soal: sql<number>`jsonb_array_length(${hrMateri.soal})::int` }).from(hrMateri).where(inArray(hrMateri.status, ["draf", "terbit", "dicabut"])).orderBy(hrMateri.kode, hrMateri.versi),
        baris<{ id: string; nama: string; bagian: string }>(sql`SELECT j.id, j.nama, b.nama AS bagian FROM hr.jabatan j JOIN hr.bagian b ON b.id = j.bagian_id WHERE j.aktif ORDER BY b.nama, j.nama`)]);
    const sop = await baris<{ kode: string; versi: number; judul: string }>(sql`SELECT DISTINCT ON (kode) kode, versi, judul FROM super_ai_panduan WHERE status = 'terbit' AND berlaku_mulai <= ${hariIni}::date AND (berlaku_sampai IS NULL OR berlaku_sampai >= ${hariIni}::date) ORDER BY kode, versi DESC`), versiSop = new Map(sop.map((s) => [s.kode, s.versi]));
    const hitung = new Map(materi.map((m) => { const s = [...per.values()].flatMap((x) => x.filter((y) => y.materiId === m.id)); return [m.id, { orang: s.length, lulus: s.filter((y) => y.keadaan === "lulus").length, lewat: s.filter((y) => y.keadaan === "lewat").length }]; }));
    /** Yang ditolak, ditarik, atau tidak dipakai lagi dan belum ada versi sesudahnya, supaya penyusunnya membaca alasannya dan bisa melanjutkannya. */
    const lama = semua.filter((m) => m.status === "dicabut" && !semua.some((x) => x.kode === m.kode && x.versi > m.versi)).map((m) => ({ id: m.id, kode: m.kode, versi: m.versi, judul: m.judul, alasan: m.putusAlasan, oleh: m.putusNama, pada: m.putusPada?.toISOString() ?? null }));
    return { jabatan, sop, lama, rows: semua.filter((m) => m.status !== "dicabut").map((m) => ({ ...m, pada: m.pada.toISOString(), putusPada: m.putusPada?.toISOString() ?? null, hitung: hitung.get(m.id) ?? null, /** SOP-nya sudah berganti versi sejak materi ini disahkan (Q428). */ sopBaru: m.sopKode && (versiSop.get(m.sopKode) ?? 0) > (m.sopVersi ?? 0) ? versiSop.get(m.sopKode)! : null })) };
}
/** Isi lengkap beserta kunci jawabannya, siapa yang belum lulus, dan soal yang paling sering salah. Hanya untuk pengelola dan pengesah. */
export async function rinciMateri(id: string, hariIni: string) {
    const [m] = id ? await db.select().from(hrMateri).where(eq(hrMateri.id, id)) : [];
    if (!m) return null;
    const [{ per }, orang, salah, versi] = await Promise.all([m.status === "terbit" ? hitungBelajar(null, hariIni) : { per: new Map<string, Status[]>() }, daftarOrang(hariIni),
        baris<{ id: string; dijawab: number; salah: number }>(sql`SELECT j->>'id' AS id, count(*)::int AS dijawab, count(*) FILTER (WHERE NOT (j->>'benar')::boolean)::int AS salah FROM hr.belajar b, jsonb_array_elements(b.jawaban) j WHERE b.materi_id = ${id}::uuid GROUP BY 1`),
        baris<{ versi: number; status: string; perubahan: string; oleh: string | null; pada: string | null }>(sql`SELECT versi, status, perubahan, putus_nama AS oleh, ${T("putus_pada")} AS pada FROM hr.materi WHERE kode = ${m.kode} ORDER BY versi DESC`)]);
    const nama = new Map(orang.map((o) => [o.id, o]));
    return { materi: { ...m, pada: m.pada.toISOString(), putusPada: m.putusPada?.toISOString() ?? null, berkas: Boolean(m.berkasId) }, sop: m.sopVersi === null ? null : (await SOP(m.sopKode, m.sopVersi))[0] ?? null, salah, versi,
        orang: [...per].flatMap(([k, s]) => { const x = s.find((y) => y.materiId === id), o = nama.get(k); return x && o ? [{ id: k, nama: o.nama, jabatan: o.jabatan, bagian: o.bagian, keadaan: x.keadaan, batas: x.batas, berlaku: x.berlaku }] : []; }).sort((p, q) => p.nama.localeCompare(q.nama)) };
}
/** Yang membuka berkas materi: pengelola, pengesah, atau orang yang materinya memang untuk jabatannya. */
export async function berkasMateri(id: string, a: AktorLatih, hariIni: string): Promise<string | null> {
    const [m] = id ? await db.select({ berkasId: hrMateri.berkasId, status: hrMateri.status }).from(hrMateri).where(eq(hrMateri.id, id)) : [];
    return m?.berkasId && (a.kelola || a.sahkan || (m.status === "terbit" && a.karyawan && await milikku(id, a.karyawan, hariIni))) ? m.berkasId : null;
}

// ---------------------------------------------------------------- kemampuan dan rencana (Q421, Q422, Q435, Q436)
const kemampuanAkhir = (orang: readonly string[] | null, x: Pick<Tx, "execute"> = db) => baris<{ karyawanId: string; kemampuanId: string; kemampuan: string; tingkat: number; mentor: boolean; bukti: string; oleh: string; pada: string }>(sql`SELECT * FROM (SELECT DISTINCT ON (o.karyawan_id, o.kemampuan_id) o.karyawan_id AS "karyawanId", o.kemampuan_id AS "kemampuanId", k.nama AS kemampuan, o.tingkat::int AS tingkat, o.mentor, o.bukti, o.oleh_nama AS oleh, ${T("o.pada")} AS pada
    FROM hr.kemampuan_orang o JOIN hr.kemampuan k ON k.id = o.kemampuan_id WHERE k.aktif AND ${orang ? sql`o.karyawan_id = ANY(${sql.param([...orang])}::uuid[])` : sql`true`} ORDER BY o.karyawan_id, o.kemampuan_id, o.urut DESC) z WHERE z.tingkat > 0 ORDER BY kemampuan`, x);
export type Rencana = { id: string; karyawanId: string; nama: string; kemampuanId: string; kemampuan: string; tingkat: number; langkah: string; materiKode: string; mentorId: string | null; mentor: string; batas: string; status: "berjalan" | "selesai" | "batal"; hasil: string; oleh: string };
const daftarRencana = (hanya: ReturnType<typeof sql>) => baris<Rencana>(sql`SELECT r.id, r.karyawan_id AS "karyawanId", k.nama, r.kemampuan_id AS "kemampuanId", m.nama AS kemampuan, r.tingkat::int AS tingkat, r.langkah, r.materi_kode AS "materiKode", r.mentor_id AS "mentorId", coalesce(p.nama, '') AS mentor, to_char(r.batas, 'YYYY-MM-DD') AS batas, r.status, r.hasil, r.oleh_nama AS oleh
    FROM hr.rencana r JOIN hr.karyawan k ON k.id = r.karyawan_id JOIN hr.kemampuan m ON m.id = r.kemampuan_id LEFT JOIN hr.karyawan p ON p.id = r.mentor_id WHERE ${hanya} ORDER BY (r.status = 'berjalan') DESC, r.batas, k.nama LIMIT 300`);
export async function simpanKemampuan(v: Isian, a: AktorLatih): Promise<object | Tolak> {
    const id = idSah(v.id), nama = teks(v.nama, 80), bagianId = idSah(v.bagianId), perlu = Object.fromEntries(Object.entries((v.perlu && typeof v.perlu === "object" ? v.perlu : {}) as Record<string, unknown>).flatMap(([k, t]) => { const n = bulat(t, 1, 4); return idSah(k) && n ? [[idSah(k), n]] : []; }));
    if (!id || !bagianId) return ASING;
    if (!nama) return tolak(400, "Isi nama kemampuannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [kembar] = await tx.select({ id: hrKemampuan.id }).from(hrKemampuan).where(sql`${hrKemampuan.bagianId} = ${bagianId}::uuid AND upper(${hrKemampuan.nama}) = upper(${nama}) AND ${hrKemampuan.aktif} AND ${hrKemampuan.id} <> ${id}::uuid`);
        if (kembar) return tolak(409, `Kemampuan ${nama} sudah ada di bagian itu.`);
        const isi = { nama, bagianId, penting: v.penting === true, perlu, aktif: v.aktif !== false, olehNama: a.nama, pada: new Date() };
        await tx.insert(hrKemampuan).values({ id, ...isi }).onConflictDoUpdate({ target: hrKemampuan.id, set: isi });
        return { id };
    });
}
/** HRD, atau atasan langsungnya. Tidak ada yang menilai kemampuannya sendiri. */
async function bolehAtas(tx: Pick<Tx, "execute">, karyawanId: string, a: AktorLatih, hariIni: string): Promise<Tolak | null> {
    if (a.karyawan?.id === karyawanId) return tolak(403, "Catatan tentang diri sendiri ditulis atasan atau HRD.");
    return a.kelola || (a.karyawan && (await timHr(a.karyawan.id, hariIni, tx)).includes(karyawanId)) ? null : tolak(403, "Hanya atasannya atau HRD yang bisa mencatat ini.");
}
export async function catatKemampuan(v: Isian, a: AktorLatih, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), kemampuanId = idSah(v.kemampuanId), karyawanId = idSah(v.karyawanId), tingkat = bulat(v.tingkat, 0, 4), bukti = teks(v.bukti, 500), mentor = v.mentor === true;
    if (!id || !kemampuanId || !karyawanId || tingkat === null) return ASING;
    if (bukti.length < 10) return tolak(400, "Tulis buktinya, minimal 10 huruf.");
    if (mentor && tingkat < 3) return tolak(400, "Yang membimbing harus sudah mandiri.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const salah = await bolehAtas(tx, karyawanId, a, hariIni);
        if (salah) return salah;
        const isi = { kemampuanId, karyawanId, tingkat, mentor, bukti }, [ada] = await tx.select().from(hrKemampuanOrang).where(eq(hrKemampuanOrang.id, id)), [m] = await tx.select().from(hrKemampuan).where(eq(hrKemampuan.id, kemampuanId));
        if (ada) return isiSama(ada, isi) ? { id } : SUDAH_ADA;
        if (!m?.aktif || !await muatKaryawan(karyawanId, tx)) return BERUBAH;
        await tx.insert(hrKemampuanOrang).values({ id, ...isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, karyawanId, "kemampuan", `Kemampuan ${m.nama} ${tingkat ? `tingkat ${tingkat} dari 4` : "dicabut"}. ${bukti}`, a, { pribadi: true });
        return { id };
    });
}
/** Pengelola melihat semua orang; atasan hanya timnya. Nama yang bisa membimbing tetap diambil dari semua bagian. */
export async function isiKemampuan(a: AktorLatih, hariIni: string) {
    const [orang, bagian, kemampuan, semua, jabatan, tim] = await Promise.all([daftarOrang(hariIni), baris<{ id: string; nama: string }>(sql`SELECT id, nama FROM hr.bagian WHERE aktif ORDER BY nama`), db.select().from(hrKemampuan).where(eq(hrKemampuan.aktif, true)).orderBy(hrKemampuan.nama), kemampuanAkhir(null),
        baris<{ id: string; nama: string; bagianId: string }>(sql`SELECT id, nama, bagian_id AS "bagianId" FROM hr.jabatan WHERE aktif ORDER BY nama`), a.karyawan ? timHr(a.karyawan.id, hariIni) : [] as string[]]);
    const boleh = a.kelola || a.sahkan ? orang : orang.filter((o) => tim.includes(o.id)), lihat = new Set(boleh.map((o) => o.id)), data = new Map(orang.map((o) => [o.id, o])), milik: MilikKemampuan[] = semua.flatMap((m) => { const o = data.get(m.karyawanId); return o ? [{ karyawanId: o.id, nama: o.nama, kemampuanId: m.kemampuanId, tingkat: m.tingkat, mentor: m.mentor, bagianId: o.bagianId }] : []; });
    const rencana = boleh.length ? await daftarRencana(sql`r.karyawan_id = ANY(${sql.param([...lihat])}::uuid[])`) : [], bimbing = new Map<string, number>();
    for (const r of await baris<{ id: string; n: number }>(sql`SELECT mentor_id AS id, count(*)::int AS n FROM hr.rencana WHERE status = 'berjalan' AND mentor_id IS NOT NULL GROUP BY 1`)) bimbing.set(r.id, r.n);
    const kurang = boleh.flatMap((o) => kemampuan.flatMap((k) => { const perlu = o.jabatanId ? k.perlu[o.jabatanId] ?? 0 : 0, kini = milik.find((m) => m.karyawanId === o.id && m.kemampuanId === k.id)?.tingkat ?? 0; return perlu > kini ? [{ karyawanId: o.id, nama: o.nama, jabatan: o.jabatan, kemampuanId: k.id, kemampuan: k.nama, kini, perlu, mentor: usulMentor(milik, { karyawanId: o.id, bagianId: o.bagianId, kemampuanId: k.id }, bimbing).slice(0, 3).map((m) => ({ id: m.karyawanId, nama: m.nama, bimbing: m.bimbing })) }] : []; }));
    const bagianLihat = new Set(boleh.map((o) => o.bagianId));
    return { orang: boleh.filter((o) => o.id !== a.karyawan?.id).map((o) => ({ id: o.id, nama: o.nama, jabatan: o.jabatan, bagianId: o.bagianId, /** Pembacanya boleh mencatat kemampuan dan rencana orang ini; sama dengan `bolehAtas`. */ boleh: a.kelola || tim.includes(o.id) })), bagian, jabatan, kemampuan: kemampuan.map(({ id, nama, bagianId, penting, perlu }) => ({ id, nama, bagianId, penting, perlu })), milik: semua.filter((m) => lihat.has(m.karyawanId)), kurang, rencana,
        sendirian: satuOrang(kemampuan.filter((k) => a.kelola || a.sahkan || bagianLihat.has(k.bagianId)), milik).map(({ id, nama, bisa }) => ({ id, nama, bisa })) };
}
export async function simpanRencana(v: Isian, a: AktorLatih, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId), kemampuanId = idSah(v.kemampuanId), tingkat = bulat(v.tingkat, 1, 4), langkah = teks(v.langkah, 600), batas = tanggal(v.batas), mentorId = v.mentorId ? idSah(v.mentorId) : null, materiKode = teks(v.materiKode, 30).toUpperCase();
    if (!id || !karyawanId || !kemampuanId || tingkat === null || (v.mentorId && !mentorId)) return ASING;
    if (mentorId === karyawanId) return tolak(400, "Pembimbingnya harus orang lain.");
    if (!langkah || !batas || batas < hariIni) return tolak(400, langkah ? "Isi batas waktunya, paling cepat hari ini." : "Tulis langkah yang akan dikerjakan.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const salah = await bolehAtas(tx, karyawanId, a, hariIni);
        if (salah) return salah;
        const isi = { karyawanId, kemampuanId, tingkat, langkah, materiKode, mentorId, batas }, [ada] = await tx.select().from(hrRencana).where(eq(hrRencana.id, id));
        if (ada) return isiSama(ada, isi) ? { id } : SUDAH_ADA;
        const [[m], [jalan], milik] = [await tx.select().from(hrKemampuan).where(eq(hrKemampuan.id, kemampuanId)), await tx.select({ id: hrRencana.id }).from(hrRencana).where(and(eq(hrRencana.karyawanId, karyawanId), eq(hrRencana.kemampuanId, kemampuanId), eq(hrRencana.status, "berjalan"))), await kemampuanAkhir([karyawanId, ...(mentorId ? [mentorId] : [])], tx)];
        if (!m?.aktif || !await muatKaryawan(karyawanId, tx)) return BERUBAH;
        if (jalan) return tolak(409, "Rencana untuk kemampuan ini masih berjalan. Tutup dulu yang lama.");
        if ((milik.find((y) => y.karyawanId === karyawanId && y.kemampuanId === kemampuanId)?.tingkat ?? 0) >= tingkat) return tolak(409, "Orang ini sudah mencapai tingkat itu.");
        const pembimbing = mentorId ? milik.find((y) => y.karyawanId === mentorId && y.kemampuanId === kemampuanId) : null;
        if (mentorId && !(pembimbing && pembimbing.mentor)) return tolak(409, "Pembimbing yang dipilih belum tercatat bersedia membimbing kemampuan ini.");
        if (materiKode && !(await tx.select({ id: hrMateri.id }).from(hrMateri).where(and(eq(hrMateri.kode, materiKode), eq(hrMateri.status, "terbit")))).length) return tolak(409, "Materi itu tidak berlaku lagi.");
        await tx.insert(hrRencana).values({ id, ...isi, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, karyawanId, "rencana", `Rencana pengembangan ${m.nama} sampai ${tanggalWita(batas)}`, a, { pribadi: true });
        return { id };
    });
}
export async function tutupRencana(v: Isian, a: AktorLatih, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), status = v.status === "selesai" ? "selesai" as const : v.status === "batal" ? "batal" as const : null, hasil = teks(v.hasil, 600);
    if (!id || !status) return ASING;
    if (!hasil) return tolak(400, status === "selesai" ? "Tulis hasilnya." : "Tulis alasan dihentikan.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(hrRencana).where(eq(hrRencana.id, id)), salah = r ? await bolehAtas(tx, r.karyawanId, a, hariIni) : TIADA;
        if (salah) return salah;
        if (r.status !== "berjalan") return BERUBAH;
        await tx.update(hrRencana).set({ status, hasil, ditutupNama: a.nama, ditutupPada: new Date() }).where(eq(hrRencana.id, id));
        await catat(tx, r.karyawanId, "rencana", `Rencana pengembangan ${status === "selesai" ? "selesai" : "dihentikan"}. ${hasil}`, a, { pribadi: true });
        return { id };
    });
}

// ---------------------------------------------------------------- syarat izin aplikasi (Q419)
/** Anggota satu grup izin yang belum lulus materi yang disyaratkan izin grup itu. Bahan pertimbangan Admin; tidak mencabut dan tidak menahan apa pun. */
export async function syaratIzin(groupId: string, hariIni: string): Promise<{ materi: string; orang: string[] }[]> {
    const izin = new Set((await baris<{ k: string }>(sql`SELECT permission_key AS k FROM group_permission WHERE group_id = ${groupId}`)).map((r) => r.k)), anggota = await baris<{ id: string; nama: string }>(sql`SELECT k.id, k.nama FROM hr.karyawan k JOIN "user_group" g ON g.user_id = k.user_id WHERE g.group_id = ${groupId} AND k.digabung_ke IS NULL`);
    if (!izin.size || !anggota.length) return [];
    const { materi, per } = await hitungBelajar(anggota.map((o) => o.id), hariIni), perlu = materi.filter((m) => m.akses.some((k) => izin.has(k)));
    if (!perlu.length) return [];
    const lulus = await baris<{ id: string; kode: string; versi: number; pada: string }>(sql`SELECT b.karyawan_id AS id, m.kode, m.versi, ${T("b.pada")} AS pada FROM hr.belajar b JOIN hr.materi m ON m.id = b.materi_id WHERE b.lulus AND b.karyawan_id = ANY(${sql.param(anggota.map((o) => o.id))}::uuid[])`);
    const semua = await baris<{ kode: string; versi: number; ulangi: boolean; terbit: string }>(sql`SELECT kode, versi, ulangi, ${T("putus_pada")} AS terbit FROM hr.materi WHERE status IN ('terbit', 'diganti')`);
    return perlu.flatMap((m) => {
        const min = versiMinimal(semua.filter((s) => s.kode === m.kode), m.versi) ?? m;
        const belum = anggota.filter((o) => keadaanBelajar({ versi: m.versi, versiMin: min.versi, terbitMin: min.terbit, batasHari: m.batasHari, ulangBulan: m.ulangBulan }, lulus.filter((l) => l.id === o.id && l.kode === m.kode).map((l) => ({ versi: l.versi, lulus: true, tanggal: l.pada })), null, hariIni).keadaan !== "lulus").map((o) => { const s = per.get(o.id); return s && !s.some((y) => y.kode === m.kode) ? `${o.nama} (materinya belum ditujukan untuk jabatannya)` : o.nama; }).sort();
        return belum.length ? [{ materi: m.judul, orang: belum }] : [];
    });
}
/** Untuk Beranda: materi yang menunggu disahkan, dan materi yang SOP-nya sudah berganti versi. */
export async function jumlahLatih(a: AktorLatih, hariIni: string): Promise<number> {
    const [r] = await baris<{ n: number }>(sql`SELECT (SELECT count(*) FROM hr.materi WHERE status = 'draf' AND ${a.sahkan})::int + (SELECT count(*) FROM hr.materi m WHERE m.status = 'terbit' AND ${a.kelola} AND m.sop_kode <> '' AND NOT EXISTS (SELECT 1 FROM hr.materi d WHERE d.kode = m.kode AND d.status = 'draf')
        AND EXISTS (SELECT 1 FROM super_ai_panduan p WHERE p.kode = m.sop_kode AND p.status = 'terbit' AND p.versi > m.sop_versi AND p.berlaku_mulai <= ${hariIni}::date))::int AS n`);
    return r.n;
}
