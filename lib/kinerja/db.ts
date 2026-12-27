/*
 * Tujuan: Penilaian kinerja (owner Q385-Q394): susunan ukuran per jabatan yang bertanggal dan disahkan, penilaian per bulan, kuartal, atau tahun, tanggapan dan keberatan karyawan, serta angka berjalan untuk Halaman Saya.
 *   Angka otomatis disalin saat penilaian dibuat atau dihitung ulang; sejak dikirim hanya berubah lewat jawaban keberatan. Tidak ada promosi, sanksi, atau gaji yang bergerak karena nilainya (Q394).
 * Caller: app/api/{penilaian,saya}. Uji: lib/hr/kinerja-pg.test.ts. Dependensi: ./aturan, ./sumber, lib/hr/{dasar,hitung,usulan}. Main Functions: akunKinerja, isiSusunan, simpanSusunan, putusSusunan, buatNilai, simpanNilai, hitungUlang, langkahNilai, tanggapi, keberatan, jawabKeberatan, isiKinerja, rinciNilai, kinerjaSaya, tungguKinerja, jumlahKinerja.
 * Side Effects: tulis hr.kinerja_susunan, kinerja_nilai, kinerja_keberatan, jejak. Tidak menulis ke Accurate.
 */
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { hrJabatan, hrKaryawan, hrKinerjaKeberatan, hrKinerjaNilai, hrKinerjaSusunan } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, catat, isiSama, jalankan, karyawanAkun, kunci, tolak, type Isian, type Karyawan, type Tolak } from "@/lib/hr/dasar";
import { daftarOrang } from "@/lib/hr/hitung";
import { paragraf } from "@/lib/hr/setelan";
import { bacaPutusan, isiPutusan, periksaPutusan, terakhirDitolak, timHr } from "@/lib/hr/usulan";
import { progresBulan } from "@/lib/kalender-kerja";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { hitungBelajar } from "@/lib/pelatihan/db";
import { tanggalWita } from "@/lib/tampil";
import { IZIN_KINERJA, LANGKAH_NILAI, MASA, STATUS_NILAI, alurNilai, bulanMasa, faktaNilai, jenisMasa, mulaiTunggu, namaMasa, nilaiAkhir, otomatis, rataBulan, rentangMasa, skorButir, uraiUkuran, type ButirNilai, type LangkahNilai, type StatusNilai, type Ukuran } from "./aturan";
import { muatAngka } from "./sumber";

/** `karyawan` = data karyawan milik akun ini. Atasan menilai timnya tanpa izin tambahan. */
export type AktorKinerja = { id: string; nama: string; lihat: boolean; kelola: boolean; sahkan: boolean; karyawan: Karyawan | null };
export async function akunKinerja(session: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): Promise<AktorKinerja> {
    const punya = (k: keyof typeof IZIN_KINERJA) => izin.has(IZIN_KINERJA[k]);
    return { id: session.user.id, nama: session.user.name ?? session.user.id, lihat: punya("lihat") || punya("kelola") || punya("sahkan"), kelola: punya("kelola"), sahkan: punya("sahkan"), karyawan: await karyawanAkun(session.user.id) };
}
type Nilai = typeof hrKinerjaNilai.$inferSelect;
type Susunan = typeof hrKinerjaSusunan.$inferSelect;
const bulanAwal = (t: string) => `${t.slice(0, 7)}-01`;

// ---------------------------------------------------------------- susunan ukuran per jabatan (Q385, Q390)
export async function isiSusunan(hariIni: string) {
    const [jabatan, rows, materi] = await Promise.all([baris<{ id: string; nama: string; bagian: string; orang: number }>(sql`SELECT j.id, j.nama, b.nama AS bagian, (SELECT count(DISTINCT t.karyawan_id)::int FROM hr.tugas t WHERE t.jabatan_id = j.id AND t.jenis = 'utama' AND t.batal_alasan = '' AND t.mulai <= ${hariIni}::date AND (t.selesai IS NULL OR t.selesai >= ${hariIni}::date)) AS orang FROM hr.jabatan j JOIN hr.bagian b ON b.id = j.bagian_id WHERE j.aktif ORDER BY b.nama, j.nama`),
        db.select().from(hrKinerjaSusunan).where(inArray(hrKinerjaSusunan.status, ["sah", "usul", "tolak", "batal"])).orderBy(desc(hrKinerjaSusunan.mulai), desc(hrKinerjaSusunan.urut)),
        baris<{ kode: string; judul: string; jabatan: string[] }>(sql`SELECT kode, judul, jabatan FROM hr.materi WHERE status = 'terbit' ORDER BY judul`)]);
    const ringkas = (s: Susunan) => ({ id: s.id, mulai: s.mulai, butir: s.butir, status: s.status, alasan: s.alasan, olehId: s.olehId, olehNama: s.olehNama, pada: s.pada.toISOString(), putusNama: s.putusNama, putusPada: s.putusPada?.toISOString() ?? null, putusAlasan: s.putusAlasan });
    return { materi, jabatan: jabatan.map((j) => { const punya = rows.filter((s) => s.jabatanId === j.id), milik = punya.map(ringkas); return { ...j, usul: milik.find((s) => s.status === "usul") ?? null, sah: milik.filter((s) => s.status === "sah"), ditolak: terakhirDitolak(punya, ringkas) }; }) };
}
/** Berlaku mulai awal bulan, karena penilaiannya per bulan. */
export async function simpanSusunan(v: Isian, a: AktorKinerja): Promise<object | Tolak> {
    const id = idSah(v.id), jabatanId = idSah(v.jabatanId), mulai = bulanAwal(tanggal(`${teks(v.bulan, 7)}-01`) || ""), butir = uraiUkuran(v.butir), alasan = teks(v.alasan, 300);
    if (!id || !jabatanId) return ASING;
    if (mulai.length !== 10) return tolak(400, "Pilih bulan mulai berlakunya.");
    if (typeof butir === "string") return tolak(400, butir);
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(hrKinerjaSusunan).where(eq(hrKinerjaSusunan.id, id));
        if (ada) return isiSama(ada, { jabatanId, mulai, butir, alasan }) ? { id } : SUDAH_ADA;
        const [j] = await tx.select().from(hrJabatan).where(eq(hrJabatan.id, jabatanId)), lain = await tx.select({ status: hrKinerjaSusunan.status }).from(hrKinerjaSusunan).where(and(eq(hrKinerjaSusunan.jabatanId, jabatanId), inArray(hrKinerjaSusunan.status, ["usul", "sah"])));
        if (!j?.aktif) return BERUBAH;
        if (lain.some((x) => x.status === "usul")) return tolak(409, `Masih ada usulan ukuran ${j.nama} yang belum diputuskan. Tarik dulu usulan itu.`);
        if (lain.length && !alasan) return tolak(400, "Tulis alasan mengganti ukuran yang sudah ada.");
        await tx.insert(hrKinerjaSusunan).values({ id, jabatanId, mulai, butir, alasan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        return { id };
    });
}
export async function putusSusunan(v: Isian, a: AktorKinerja): Promise<object | Tolak> {
    const id = idSah(v.id), p = bacaPutusan(v);
    if (!id || !p) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [s] = await tx.select({ s: hrKinerjaSusunan, jabatan: hrJabatan.nama }).from(hrKinerjaSusunan).innerJoin(hrJabatan, eq(hrJabatan.id, hrKinerjaSusunan.jabatanId)).where(eq(hrKinerjaSusunan.id, id)), salah = s ? periksaPutusan(s.s, p.putus, a, p.alasan) : TIADA;
        if (salah) return salah;
        await tx.update(hrKinerjaSusunan).set({ status: p.putus, ...isiPutusan(a, p.alasan) }).where(eq(hrKinerjaSusunan.id, id));
        await catat(tx, null, "susunan_nilai", `${{ sah: "Mengesahkan", tolak: "Menolak", batal: "Menarik" }[p.putus]} susunan penilaian ${s.jabatan} mulai ${tanggalWita(s.s.mulai)}${p.alasan ? `. ${p.alasan}` : ""}`, a, { isi: { susunanId: id } });
        return { id };
    });
}
/** Yang mulai berlakunya paling baru menang; dua yang sama bulannya, yang disahkan belakangan. */
const susunanPada = async (t: string, x: Pick<Tx, "execute"> = db) => new Map((await baris<{ jabatanId: string; id: string; butir: Ukuran[] }>(sql`SELECT DISTINCT ON (jabatan_id) jabatan_id AS "jabatanId", id, butir FROM hr.kinerja_susunan WHERE status = 'sah' AND mulai <= ${t}::date ORDER BY jabatan_id, mulai DESC, putus_pada DESC, urut DESC`, x)).map((s) => [s.jabatanId, s]));

// ---------------------------------------------------------------- menyusun penilaian
const masaSah = (v: unknown) => { const m = teks(v, 7); return MASA.test(m) && m >= "2020" ? m : ""; };
const lengkapi = (u: readonly Ukuran[], angka: Map<string, { nyata: number | null; dasar: string }> | undefined): ButirNilai[] => u.map((x) => { const n = angka?.get(x.id); return { ...x, nyata: n?.nyata ?? null, asli: n?.nyata ?? null, dasar: n?.dasar ?? "", keluar: "", catatan: "" }; });
const bulanan = async (karyawanId: readonly string[], masa: string, x: Pick<Tx, "select">) => { const r = await x.select({ karyawanId: hrKinerjaNilai.karyawanId, masa: hrKinerjaNilai.masa, nilai: hrKinerjaNilai.nilai, terhitung: hrKinerjaNilai.terhitung }).from(hrKinerjaNilai).where(and(inArray(hrKinerjaNilai.karyawanId, [...karyawanId]), inArray(hrKinerjaNilai.masa, bulanMasa(masa)), eq(hrKinerjaNilai.status, "selesai"))); return new Map(karyawanId.map((k) => [k, r.filter((y) => y.karyawanId === k).map(({ masa: m, nilai, terhitung }) => ({ masa: m, nilai, terhitung })).sort((p, q) => p.masa.localeCompare(q.masa))])); };
const hitungBulanan = (b: readonly { nilai: number | null; terhitung: number }[]) => ({ nilai: rataBulan(b), terhitung: b.length ? Math.round(b.reduce((n, y) => n + y.terhitung, 0) / b.length) : 0 });
/** Atasan membuat untuk timnya, HRD untuk siapa saja; tidak ada yang membuat atau mengisi penilaiannya sendiri. Yang sudah ada dilewati. */
export async function buatNilai(v: Isian, a: AktorKinerja, hariIni: string): Promise<object | Tolak> {
    const masa = masaSah(v.masa), ids = [...new Set((Array.isArray(v.orang) ? v.orang : []).map(idSah))].filter(Boolean);
    if (!masa || !ids.length || ids.length > 300) return tolak(400, masa ? "Pilih karyawan yang dinilai." : "Pilih masa penilaiannya.");
    const { sampai } = rentangMasa(masa), jenis = jenisMasa(masa);
    if (sampai >= hariIni) return tolak(409, `${namaMasa(masa)} belum selesai. Penilaiannya bisa dibuat sesudah ${tanggalWita(sampai)}.`);
    if (a.karyawan && ids.includes(a.karyawan.id)) return tolak(403, "Penilaian Anda sendiri dibuat atasan atau HRD.");
    if (!a.kelola) { const tim = a.karyawan ? await timHr(a.karyawan.id, hariIni) : []; if (ids.some((k) => !tim.includes(k))) return tolak(403, "Anda hanya bisa menilai orang di tim Anda."); }
    const [orang, susunan] = await Promise.all([daftarOrang(sampai, db, ids, rentangMasa(masa).dari), susunanPada(sampai)]);
    const pakai = orang.map((o) => ({ o, s: o.jabatanId ? susunan.get(o.jabatanId) : undefined })), tanpa = jenis === "bulan" ? pakai.filter((p) => !p.s).map((p) => p.o.nama) : [];
    if (tanpa.length) return tolak(409, `Ukuran penilaian untuk jabatan ${tanpa.slice(0, 5).join(", ")}${tanpa.length > 5 ? ` dan ${tanpa.length - 5} orang lain` : ""} belum disahkan untuk ${namaMasa(masa)}.`);
    if (orang.length !== ids.length) return BERUBAH;
    // Angkanya dibaca sebelum transaksi, supaya hitungan yang lama tidak menahan pekerjaan HRD lain.
    const angka = jenis === "bulan" ? await muatAngka(pakai.map((p) => ({ karyawanId: p.o.id, ukuran: p.s!.butir })), masa, hariIni) : new Map<string, Map<string, { nyata: number | null; dasar: string }>>();
    return jalankan(async (tx) => {
        await kunci(tx);
        const ada = new Set((await tx.select({ k: hrKinerjaNilai.karyawanId }).from(hrKinerjaNilai).where(and(eq(hrKinerjaNilai.masa, masa), inArray(hrKinerjaNilai.karyawanId, ids), ne(hrKinerjaNilai.status, "batal")))).map((r) => r.k)), bulan = jenis === "bulan" ? null : await bulanan(ids, masa, tx), kosong = bulan ? orang.filter((o) => !bulan.get(o.id)!.length && !ada.has(o.id)).map((o) => o.nama) : [];
        if (kosong.length) return tolak(409, `Belum ada penilaian bulanan yang selesai di ${namaMasa(masa)} untuk ${kosong.slice(0, 5).join(", ")}${kosong.length > 5 ? ` dan ${kosong.length - 5} orang lain` : ""}.`);
        const baru = pakai.filter((p) => !ada.has(p.o.id)), pada = new Date();
        for (const { o, s } of baru) {
            const butir = bulan ? [] : lengkapi(s!.butir, angka.get(o.id)), b = bulan?.get(o.id) ?? [];
            await tx.insert(hrKinerjaNilai).values({ id: crypto.randomUUID(), karyawanId: o.id, jenis, masa, jabatanId: o.jabatanId, jabatan: o.jabatan, susunanId: bulan ? null : s!.id, penilaiId: a.kelola ? o.atasanId : a.karyawan!.id, butir, bulanan: b, ...(bulan ? hitungBulanan(b) : nilaiAkhir(butir)), olehId: a.id, olehNama: a.nama, pada, diubahPada: pada });
        }
        return { jumlah: baru.length, dilewati: ada.size };
    });
}

type Hak = { penilai: boolean; hrd: boolean; sendiri: boolean };
const hakNilai = (n: Pick<Nilai, "karyawanId" | "penilaiId">, a: AktorKinerja): Hak => ({ penilai: Boolean(a.karyawan && n.penilaiId === a.karyawan.id), hrd: a.kelola, sendiri: a.karyawan?.id === n.karyawanId });
const muat = async (tx: Tx, id: string) => (await tx.select().from(hrKinerjaNilai).where(eq(hrKinerjaNilai.id, id)))[0];
const BUKAN = tolak(403, "Hanya penilainya atau HRD yang bisa mengubah penilaian ini."), SENDIRI = tolak(403, "Penilaian Anda sendiri diurus penilai atau HRD lain.");
/** null = boleh diubah. `dilihat` = waktu ubah terakhir yang dibaca layar, supaya dua orang tidak saling menimpa. */
function bolehUbah(n: Nilai | undefined, a: AktorKinerja, dilihat: string): Tolak | null {
    if (!n) return TIADA;
    const h = hakNilai(n, a);
    return h.sendiri ? SENDIRI : !h.penilai && !h.hrd ? BUKAN : n.status !== "draf" ? tolak(409, `Penilaian ini sudah berstatus ${STATUS_NILAI[n.status].toLowerCase()}. Muat ulang layar.`) : n.diubahPada.toISOString() !== dilihat ? BERUBAH : null;
}
const angkaIsi = (v: unknown): number | null | undefined => (v === null || v === "" ? null : typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e12 ? v : undefined);
/** Angka yang diisi atau dibetulkan orang wajib disertai buktinya; mengeluarkan satu ukuran wajib beralasan (Q388). */
export async function simpanNilai(v: Isian, a: AktorKinerja): Promise<object | Tolak> {
    const id = idSah(v.id), isi = new Map((Array.isArray(v.butir) ? v.butir as Isian[] : []).map((x) => [teks(x?.id, 40), x])), hasil = paragraf(v.hasil, 2000), hambatan = paragraf(v.hambatan, 2000), dukungan = paragraf(v.dukungan, 2000);
    if (!id) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const n = await muat(tx, id), salah = bolehUbah(n, a, teks(v.dilihat, 40));
        if (salah) return salah;
        const butir: ButirNilai[] = [];
        for (const b of n.butir) {
            const x = isi.get(b.id);
            if (!x) { butir.push(b); continue; }
            const nyata = angkaIsi(x.nyata), catatan = teks(x.catatan, 500), keluar = teks(x.keluar, 300);
            if (nyata === undefined) return tolak(400, `Angka ${b.nama} tidak dikenal.`);
            if (keluar && keluar.length < 10) return tolak(400, `Jelaskan sebab ${b.nama} tidak dihitung, minimal 10 huruf.`);
            if (nyata !== null && nyata !== b.asli && !catatan) return tolak(400, otomatis(b.sumber) ? `Tulis alasan membetulkan angka ${b.nama}.` : `Tulis bukti angka ${b.nama}.`);
            butir.push({ ...b, nyata: nyata === null && b.asli !== null ? b.asli : nyata, catatan, keluar });
        }
        const pada = new Date();
        await tx.update(hrKinerjaNilai).set({ butir, ...(n.jenis === "bulan" ? nilaiAkhir(butir) : {}), hasil, hambatan, dukungan, diubahPada: pada }).where(eq(hrKinerjaNilai.id, id));
        return { id, dilihat: pada.toISOString() };
    });
}
/** Mengambil lagi angka dari aplikasi. Angka yang sudah dibetulkan penilai tetap memakai pembetulannya. */
export async function hitungUlang(v: Isian, a: AktorKinerja, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), dilihat = teks(v.dilihat, 40), n = id ? await muat(db as unknown as Tx, id) : undefined, salah = bolehUbah(n, a, dilihat);
    if (salah || !n) return salah ?? TIADA;
    const angka = n.jenis === "bulan" ? (await muatAngka([{ karyawanId: n.karyawanId, ukuran: n.butir }], n.masa, hariIni)).get(n.karyawanId) : undefined;
    return jalankan(async (tx) => {
        await kunci(tx);
        const kini = await muat(tx, id), lagi = bolehUbah(kini, a, dilihat);
        if (lagi) return lagi;
        const pada = new Date();
        if (kini.jenis === "bulan") {
            const butir = kini.butir.map((b) => { const x = angka?.get(b.id); return x ? { ...b, asli: x.nyata, dasar: x.dasar, nyata: b.nyata === b.asli ? x.nyata : b.nyata } : b; });
            await tx.update(hrKinerjaNilai).set({ butir, ...nilaiAkhir(butir), diubahPada: pada }).where(eq(hrKinerjaNilai.id, id));
        } else { const b = (await bulanan([kini.karyawanId], kini.masa, tx)).get(kini.karyawanId)!; await tx.update(hrKinerjaNilai).set({ bulanan: b, ...hitungBulanan(b), diubahPada: pada }).where(eq(hrKinerjaNilai.id, id)); }
        return { id, dilihat: pada.toISOString() };
    });
}
const buka = (tx: Tx, id: string) => tx.select().from(hrKinerjaKeberatan).where(and(eq(hrKinerjaKeberatan.nilaiId, id), isNull(hrKinerjaKeberatan.jawab)));
export async function langkahNilai(v: Isian, a: AktorKinerja, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = teks(v.langkah, 10) as LangkahNilai, alasan = teks(v.alasan, 300);
    if (!id || !Object.hasOwn(LANGKAH_NILAI, langkah)) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const n = await muat(tx, id);
        if (!n) return TIADA;
        const kb = await tx.select({ jawab: hrKinerjaKeberatan.jawab, pada: hrKinerjaKeberatan.jawabPada }).from(hrKinerjaKeberatan).where(eq(hrKinerjaKeberatan.nilaiId, id));
        const salah = alurNilai({ status: n.status, nilai: n.nilai, hasil: n.hasil, dikirim: mulaiTunggu(n.dikirimPada && wita(n.dikirimPada), kb.map((k) => k.pada && wita(k.pada))), ditanggapi: Boolean(n.ditanggapiPada), keberatan: kb.filter((k) => k.jawab === null).length }, langkah, hakNilai(n, a), hariIni, alasan);
        if (salah) return tolak(409, salah);
        if (langkah !== "batal" && n.diubahPada.toISOString() !== teks(v.dilihat, 40)) return BERUBAH;
        const pada = new Date(), ke: StatusNilai = LANGKAH_NILAI[langkah].ke;
        await tx.update(hrKinerjaNilai).set({ status: ke, diubahPada: pada, ...(langkah === "kirim" ? { dikirimNama: a.nama, dikirimPada: pada } : langkah === "selesai" ? { selesaiNama: a.nama, selesaiPada: pada } : { alasan }) }).where(eq(hrKinerjaNilai.id, id));
        await catat(tx, n.karyawanId, "penilaian", `Penilaian ${namaMasa(n.masa)} ${{ kirim: "dikirim ke karyawan", selesai: "selesai", batal: `dibatalkan. ${alasan}` }[langkah]}`, a, { pribadi: true });
        return { id };
    });
}

// ---------------------------------------------------------------- karyawannya sendiri (Q391, Q393)
const milikSendiri = (n: Nilai | undefined, a: AktorKinerja): Tolak | null => (!n || n.status === "draf" || n.status === "batal" || n.karyawanId !== a.karyawan?.id ? TIADA : n.status !== "dikirim" ? tolak(409, "Penilaian ini sudah selesai.") : null);
export async function tanggapi(v: Isian, a: AktorKinerja): Promise<object | Tolak> {
    const id = idSah(v.id), tanggapan = paragraf(v.tanggapan, 2000);
    if (!id) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const n = await muat(tx, id), salah = milikSendiri(n, a);
        if (salah) return salah;
        const pada = new Date();
        await tx.update(hrKinerjaNilai).set({ tanggapan, ditanggapiPada: pada, diubahPada: pada }).where(eq(hrKinerjaNilai.id, id));
        await catat(tx, n!.karyawanId, "penilaian", `Penilaian ${namaMasa(n!.masa)} sudah dibaca${tanggapan ? " dan ditanggapi" : ""}`, a, { pribadi: true });
        return { id };
    });
}
export async function keberatan(v: Isian, a: AktorKinerja): Promise<object | Tolak> {
    const id = idSah(v.id), nilaiId = idSah(v.nilaiId), butir = teks(v.butir, 40), isi = paragraf(v.isi, 1000);
    if (!id || !nilaiId || !butir) return ASING;
    if (isi.length < 15) return tolak(400, "Jelaskan apa yang menurut Anda keliru, minimal 15 huruf.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(hrKinerjaKeberatan).where(eq(hrKinerjaKeberatan.id, id)), n = await muat(tx, nilaiId), salah = milikSendiri(n, a);
        if (ada) return isiSama(ada, { nilaiId, butir, isi }) ? { id } : SUDAH_ADA;
        if (salah) return salah;
        const b = n!.butir.find((x) => x.id === butir);
        if (!b) return BERUBAH;
        if ((await buka(tx, nilaiId)).some((x) => x.butir === butir)) return tolak(409, `Keberatan Anda untuk ${b.nama} masih menunggu jawaban.`);
        await tx.insert(hrKinerjaKeberatan).values({ id, nilaiId, butir, nama: b.nama, isi, pada: new Date() });
        await catat(tx, n!.karyawanId, "penilaian", `Keberatan atas ${b.nama} di penilaian ${namaMasa(n!.masa)}`, a, { pribadi: true });
        return { id };
    });
}
/** `nyata` atau `keluar` diisi bila keberatannya diterima; angka lamanya tetap tercatat. Ukuran yang tadinya dikeluarkan dihitung lagi begitu angkanya diisi. */
export async function jawabKeberatan(v: Isian, a: AktorKinerja): Promise<object | Tolak> {
    const id = idSah(v.id), jawab = paragraf(v.jawab, 1000), ubah = v.nyata === undefined ? null : angkaIsi(v.nyata), keluar = teks(v.keluar, 300);
    if (!id || ubah === undefined) return id ? tolak(400, "Angka pembetulannya tidak dikenal.") : ASING;
    if (!jawab) return tolak(400, "Tulis jawabannya.");
    if (keluar && keluar.length < 10) return tolak(400, "Jelaskan sebab ukuran ini tidak dihitung, minimal 10 huruf.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [k] = await tx.select().from(hrKinerjaKeberatan).where(eq(hrKinerjaKeberatan.id, id)), n = k ? await muat(tx, k.nilaiId) : undefined;
        if (!k || !n) return TIADA;
        const h = hakNilai(n, a), b = n.butir.find((x) => x.id === k.butir);
        if (h.sendiri || (!h.penilai && !h.hrd)) return h.sendiri ? SENDIRI : BUKAN;
        if (k.jawab !== null || n.status !== "dikirim" || !b) return BERUBAH;
        const ganti = (ubah !== null && (ubah !== b.nyata || Boolean(b.keluar))) || Boolean(keluar && keluar !== b.keluar), pada = new Date();
        await tx.update(hrKinerjaKeberatan).set({ jawab, ...(ubah !== null && ubah !== b.nyata ? { lama: b.nyata, baru: ubah } : {}), jawabId: a.id, jawabNama: a.nama, jawabPada: pada }).where(eq(hrKinerjaKeberatan.id, id));
        if (ganti) { const butir = n.butir.map((x) => (x.id === b.id ? { ...x, nyata: ubah ?? x.nyata, keluar: keluar || (ubah === null ? x.keluar : ""), catatan: ubah !== null && ubah !== x.nyata ? `Dibetulkan dari keberatan: ${jawab}`.slice(0, 500) : x.catatan } : x)); await tx.update(hrKinerjaNilai).set({ butir, ...nilaiAkhir(butir), diubahPada: pada }).where(eq(hrKinerjaNilai.id, n.id)); }
        await catat(tx, n.karyawanId, "penilaian", `Keberatan atas ${k.nama} di penilaian ${namaMasa(n.masa)} dijawab${ganti ? " dan nilainya dibetulkan" : ""}`, a, { pribadi: true });
        return { id, dibetulkan: ganti };
    });
}

// ---------------------------------------------------------------- membaca
const wita = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
/** `tim` = hanya orang yang dinilai pemilik akun ini, dipakai Halaman Saya. */
export async function isiKinerja(masa: string, a: AktorKinerja, hariIni: string, tim: boolean) {
    const { dari, sampai } = rentangMasa(masa), selesai = sampai < hariIni, t = selesai ? sampai : hariIni;
    const [semua, nilai, susunan, bawahan] = await Promise.all([daftarOrang(t, db, undefined, dari), db.select().from(hrKinerjaNilai).where(and(eq(hrKinerjaNilai.masa, masa), ne(hrKinerjaNilai.status, "batal"))), susunanPada(t), a.karyawan ? timHr(a.karyawan.id, hariIni) : [] as string[]]);
    const per = new Map(nilai.map((n) => [n.karyawanId, n])), tunggu = nilai.length ? await baris<{ id: string; n: number }>(sql`SELECT nilai_id AS id, count(*)::int AS n FROM hr.kinerja_keberatan WHERE jawab IS NULL AND nilai_id = ANY(${sql.param(nilai.map((n) => n.id))}::uuid[]) GROUP BY 1`) : [];
    const boleh = (k: string) => { const n = per.get(k); return !tim || (n ? n.penilaiId === a.karyawan?.id : bawahan.includes(k)); }, bulan = jenisMasa(masa) === "bulan", selesaiBulanan = bulan ? null : await bulanan(semua.map((o) => o.id), masa, db);
    const rows = semua.filter((o) => boleh(o.id) && !(tim && o.id === a.karyawan?.id)).map((o) => {
        // Nilai sendiri yang masih disusun tidak ditampilkan, juga kepada petugas HRD yang dinilai.
        const sendiri = o.id === a.karyawan?.id, y = per.get(o.id), n = sendiri && y?.status === "draf" ? undefined : y, s = o.jabatanId ? susunan.get(o.jabatanId) : undefined;
        return { karyawanId: o.id, nomor: o.nomor, nama: o.nama, jabatan: n?.jabatan || o.jabatan, bagian: o.bagian, atasan: o.atasan, id: n?.id ?? null, status: n?.status ?? null, nilai: n?.nilai ?? null, terhitung: n?.terhitung ?? 0, ditanggapi: Boolean(n?.ditanggapiPada), keberatan: tunggu.find((t) => t.id === n?.id)?.n ?? 0,
            /** Kenapa belum bisa dibuat; kosong = bisa. */
            kurang: n ? "" : sendiri ? "Penilaian Anda sendiri dibuat orang lain" : !o.jabatanId ? "Jabatannya belum dicatat" : bulan && !s ? "Ukuran penilaian jabatannya belum disahkan" : selesaiBulanan && !selesaiBulanan.get(o.id)?.length ? "Belum ada penilaian bulanan yang selesai" : "" };
    });
    const lain = !tim && !a.kelola ? [] : await baris<{ masa: string; jumlah: number }>(sql`SELECT n.masa, count(*)::int AS jumlah FROM hr.kinerja_nilai n WHERE n.status = 'dikirim' AND n.masa <> ${masa} AND n.karyawan_id IS DISTINCT FROM ${a.karyawan?.id ?? null}::uuid AND ${tim ? sql`n.penilai_id = ${a.karyawan?.id ?? null}::uuid` : sql`true`} AND (n.ditanggapi_pada IS NOT NULL OR EXISTS (SELECT 1 FROM hr.kinerja_keberatan b WHERE b.nilai_id = n.id AND b.jawab IS NULL)) GROUP BY 1 ORDER BY 1 DESC`);
    return { masa, nama: namaMasa(masa), selesai, rows, /** Masa lain yang tanggapan atau keberatannya menunggu pembaca ini. */ lain };
}
export async function rinciNilai(id: string, a: AktorKinerja) {
    const [r] = id ? await db.select({ n: hrKinerjaNilai, k: { nama: hrKaryawan.nama, nomor: hrKaryawan.nomor } }).from(hrKinerjaNilai).innerJoin(hrKaryawan, eq(hrKaryawan.id, hrKinerjaNilai.karyawanId)).where(eq(hrKinerjaNilai.id, id)) : [];
    if (!r) return null;
    const n = r.n, h = hakNilai(n, a), terbuka = n.status === "dikirim" || n.status === "selesai";
    if (!(h.sendiri ? terbuka : h.penilai || a.lihat)) return null;
    const [penilai] = n.penilaiId ? await db.select({ nama: hrKaryawan.nama }).from(hrKaryawan).where(eq(hrKaryawan.id, n.penilaiId)) : [];
    const [k, lalu] = await Promise.all([db.select().from(hrKinerjaKeberatan).where(eq(hrKinerjaKeberatan.nilaiId, n.id)).orderBy(hrKinerjaKeberatan.pada),
        db.select({ masa: hrKinerjaNilai.masa, nilai: hrKinerjaNilai.nilai, jabatan: hrKinerjaNilai.jabatan }).from(hrKinerjaNilai).where(and(eq(hrKinerjaNilai.karyawanId, n.karyawanId), eq(hrKinerjaNilai.jenis, n.jenis), eq(hrKinerjaNilai.status, "selesai"), sql`${hrKinerjaNilai.masa} < ${n.masa}`)).orderBy(desc(hrKinerjaNilai.masa)).limit(12)]);
    return { karyawan: r.k, nilai: { id: n.id, jenis: n.jenis, masa: n.masa, namaMasa: namaMasa(n.masa), jabatan: n.jabatan, status: n.status, butir: n.butir.map((b) => ({ ...b, skor: skorButir(b) })), bulanan: n.bulanan, nilai: n.nilai, terhitung: n.terhitung, hasil: n.hasil, hambatan: n.hambatan, dukungan: n.dukungan, tanggapan: n.tanggapan, ditanggapiPada: n.ditanggapiPada?.toISOString() ?? null, olehNama: n.olehNama, dikirimNama: n.dikirimNama, dikirimPada: n.dikirimPada?.toISOString() ?? null, selesaiNama: n.selesaiNama, selesaiPada: n.selesaiPada?.toISOString() ?? null, alasan: n.alasan, dilihat: n.diubahPada.toISOString(), penilai: penilai?.nama ?? "" },
        keberatan: k.map(({ id: kid, butir, nama, isi, pada, jawab, lama, baru, jawabNama, jawabPada }) => ({ id: kid, butir, nama, isi, pada: pada.toISOString(), jawab, lama, baru, jawabNama, jawabPada: jawabPada?.toISOString() ?? null })),
        riwayat: lalu, fakta: n.jenis === "bulan" ? faktaNilai(n.butir, lalu[0] ?? null) : [], hak: { ...h, ubah: n.status === "draf" && !h.sendiri && (h.penilai || h.hrd) } };
}
/** Angka bulan berjalan memakai susunan yang berlaku sekarang; belum menjadi penilaian (Q391). */
export async function kinerjaSaya(k: Karyawan, hariIni: string) {
    const bulan = hariIni.slice(0, 7), [[o], susunan, nilai, kalender] = await Promise.all([daftarOrang(hariIni, db, [k.id]), susunanPada(hariIni),
        db.select({ id: hrKinerjaNilai.id, jenis: hrKinerjaNilai.jenis, masa: hrKinerjaNilai.masa, nilai: hrKinerjaNilai.nilai, status: hrKinerjaNilai.status, ditanggapiPada: hrKinerjaNilai.ditanggapiPada }).from(hrKinerjaNilai).where(and(eq(hrKinerjaNilai.karyawanId, k.id), inArray(hrKinerjaNilai.status, ["dikirim", "selesai"]))).orderBy(desc(hrKinerjaNilai.dikirimPada)).limit(24),
        bacaKalender(`${bulan}-01`, rentangMasa(bulan).sampai)]);
    const s = o?.jabatanId ? susunan.get(o.jabatanId) : undefined, materi = s?.butir.some((b) => b.materi) ? (await hitungBelajar([k.id], hariIni)).per.get(k.id) ?? [] : [], angka = s ? (await muatAngka([{ karyawanId: k.id, ukuran: s.butir }], bulan, hariIni)).get(k.id) : undefined, hari = progresBulan(hariIni, kalender);
    return { bulan, namaBulan: namaMasa(bulan), jabatan: o?.jabatan ?? "", adaSusunan: Boolean(s), /** Hari kerja yang tersisa sesudah hari ini. */ sisaHari: hari.total - hari.lewat, butir: s ? lengkapi(s.butir, angka).map((b) => { const m = b.materi ? materi.find((x) => x.kode === b.materi) : undefined; return { ...b, skor: skorButir(b), /** Hanya materi yang memang untuk jabatannya. */ bantu: m ? { id: m.materiId, judul: m.judul, lulus: m.keadaan === "lulus" } : null }; }) : [],
        nilai: nilai.map((n) => ({ ...n, namaMasa: namaMasa(n.masa), ditanggapiPada: n.ditanggapiPada?.toISOString() ?? null })) };
}
/** Yang menunggu pemilik akun: penilaian barunya sendiri, dan keberatan atau tanggapan yang bisa diselesaikannya sebagai penilai. */
export async function tungguKinerja(k: Karyawan): Promise<{ sendiri: number; tim: number }> {
    const [r] = await baris<{ sendiri: number; tim: number }>(sql`SELECT (SELECT count(*) FROM hr.kinerja_nilai WHERE karyawan_id = ${k.id}::uuid AND status = 'dikirim' AND ditanggapi_pada IS NULL)::int AS sendiri, (SELECT count(*) FROM hr.kinerja_nilai n WHERE n.penilai_id = ${k.id}::uuid AND n.status = 'dikirim' AND (n.ditanggapi_pada IS NOT NULL OR EXISTS (SELECT 1 FROM hr.kinerja_keberatan b WHERE b.nilai_id = n.id AND b.jawab IS NULL)))::int AS tim`);
    return r;
}
/** Untuk Beranda petugas penilaian. */
export async function jumlahKinerja(a: AktorKinerja) {
    const [r] = await baris<{ usul: number; keberatan: number; tanggapan: number }>(sql`SELECT (SELECT count(*)::int FROM hr.kinerja_susunan WHERE status = 'usul' AND ${a.sahkan}) AS usul, (SELECT count(*)::int FROM hr.kinerja_keberatan b JOIN hr.kinerja_nilai n ON n.id = b.nilai_id WHERE b.jawab IS NULL AND n.status = 'dikirim' AND ${a.kelola} AND n.karyawan_id IS DISTINCT FROM ${a.karyawan?.id ?? null}::uuid) AS keberatan, (SELECT count(*)::int FROM hr.kinerja_nilai WHERE status = 'dikirim' AND ditanggapi_pada IS NOT NULL AND ${a.kelola} AND karyawan_id IS DISTINCT FROM ${a.karyawan?.id ?? null}::uuid) AS tanggapan`);
    return { jumlah: r.usul + r.keberatan + r.tanggapan, ...r };
}
