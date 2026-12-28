/*
 * Tujuan: Biaya rutin kantor (owner Q538, Q539): listrik, internet, kebersihan, sewa, dan langganan. Nilai tiap bulan dibaca dari jurnal biaya Accurate menurut akun dan kata di keterangannya; petugas hanya mencatat pemakaiannya. Yang belum dihubungkan ke akun dicatat dari tagihannya, dengan nomor buktinya.
 * Caller: app/api/umum. Uji: ../pemasok/pemasok-pg.test.ts. Dependensi: ./tempat-aturan, ./dasar, lib/dokumen/lihat (terbuka), lib/order-cabang (polaLike), laba_baris dan laba_hari (lib/manajemen/cermin). Main Functions: simpanRutin, isiRutin, daftarRutin, pilihanRutin.
 * Side Effects: tulis umum_rutin, umum_rutin_isi, umum_jejak, umum_berkas. Tidak menulis ke Accurate dan tidak membayar apa pun.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { pemasok, umumRutin, umumRutinIsi } from "@/db/schema";
import type { HakDokumen } from "@/lib/dokumen/aturan";
import type { AktorDokumen } from "@/lib/dokumen/db";
import { terbuka } from "@/lib/dokumen/lihat";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import { geser } from "@/lib/hr/aturan";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { polaLike } from "@/lib/order-cabang";
import { catat, karyawanAktif, kunci, siapkanBerkas, simpanBerkas, type AktorUmum } from "./dasar";
import { KELOMPOK_RUTIN, TIAP, awalPeriode, bulanJatuh, nilaiRutin, type BulanRutin, type KelompokRutin, type NilaiRutin } from "./tempat-aturan";

const jam = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const rupiah = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 1e12 ? v : null);
/** Akun beban di Accurate, untuk dipilih saat menghubungkan biaya rutin. */
const akunBiaya = () => baris<{ no: string; nama: string }>(sql`SELECT no, nama FROM laba_akun WHERE jenis IN ('EXPENSE', 'OTHER_EXPENSE') ORDER BY no`);
/** Perjanjian yang dihubungkan ke biaya rutin tetap mengikuti hak buka di menu Dokumen; izin Urusan Umum saja tidak cukup. */
const pembaca = (a: AktorUmum, hak: HakDokumen): AktorDokumen => ({ id: a.id, nama: a.nama, karyawanId: a.karyawan?.id ?? null, hak });
/** Versi yang mewakili perjanjiannya sekarang: yang berlaku, atau versi terakhir yang boleh dibuka akun ini. */
const versiKini = (dokumenId: SQL, a: AktorDokumen) => sql`(SELECT d.id, d.nomor, d.judul FROM dokumen x JOIN dokumen d ON d.rangkai = x.rangkai WHERE x.id = ${dokumenId} AND ${terbuka(a)} ORDER BY d.status = 'berlaku' DESC, d.versi DESC LIMIT 1)`;
/** Pilihan formulir biaya rutin. Dokumen yang tidak boleh dibuka dan daftar akun tidak dikirim ke yang tidak berhak. */
export async function pilihanRutin(a: AktorUmum, hak: HakDokumen) {
    const [pemasok, dokumen, akun] = await Promise.all([baris<{ id: string; nama: string }>(sql`SELECT id, nama FROM pemasok WHERE gabung_ke IS NULL AND status <> 'mati' ORDER BY upper(nama)`), baris<{ id: string; nama: string }>(sql`SELECT id, nomor || ' ' || judul AS nama FROM dokumen d WHERE status = 'berlaku' AND ${terbuka(pembaca(a, hak))} AND jenis IN ('kontrak', 'langganan', 'lain') ORDER BY nomor`), a.hak.atur ? akunBiaya() : []]);
    return { pemasok, dokumen, akun };
}

/** Menghubungkan ke akun Accurate hanya oleh pemegang izin Pengaturan: nilai satu akun bisa memuat biaya yang bukan urusan petugas umum. */
export async function simpanRutin(v: Isian, a: AktorUmum, hariIni: string, hak: HakDokumen): Promise<object | Tolak> {
    const id = idSah(v.id), mulai = tanggal(v.mulai), sampai = v.sampai ? tanggal(v.sampai) : null, isi = { nama: teks(v.nama, 80), kelompok: teks(v.kelompok, 20) as KelompokRutin, pemasokId: idSah(v.pemasokId) || null, dokumenId: idSah(v.dokumenId) || null, tiap: Number(v.tiap), tanggal: Number(v.tanggal), mulai, sampai, perkiraan: rupiah(v.perkiraan), akun: teks(v.akun, 30), kata: teks(v.kata, 60), satuan: teks(v.satuan, 20), picId: idSah(v.picId) || null, ket: teks(v.ket, 600), aktif: v.aktif !== false };
    if (!id) return ASING;
    if (!isi.nama || !Object.hasOwn(KELOMPOK_RUTIN, isi.kelompok)) return tolak(400, isi.nama ? "Pilih kelompoknya." : "Isi nama biayanya.");
    if (!mulai || sampai === "" || (sampai && sampai < mulai)) return tolak(400, "Isi tanggal mulainya. Tanggal berakhirnya boleh kosong, dan harus sesudah tanggal mulai.");
    if (!Object.hasOwn(TIAP, isi.tiap) || !(Number.isInteger(isi.tanggal) && isi.tanggal >= 1 && isi.tanggal <= 31)) return tolak(400, "Pilih berapa bulan sekali dan tanggal bayarnya.");
    if (v.perkiraan != null && isi.perkiraan === null) return tolak(400, "Perkiraannya harus angka bulat lebih dari nol, atau kosong.");
    if (isi.kata && !isi.akun) return tolak(400, "Pilih akun biayanya dulu.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumRutin).where(eq(umumRutin.id, id)), pada = { diubahNama: a.nama, diubahPada: new Date() };
        if (v.baru === true ? ada : !ada) return ada ? (isiSama(ada, isi) ? { id } : SUDAH_ADA) : TIADA;
        if (ada && ada.diubahPada.toISOString() !== v.versi) return BERUBAH;
        if ((isi.akun !== (ada?.akun ?? "") || isi.kata !== (ada?.kata ?? "")) && !a.hak.atur) return tolak(403, "Menghubungkan ke akun Accurate hanya oleh yang mengatur Urusan Umum.");
        if (isi.akun && isi.akun !== ada?.akun && !(await akunBiaya()).some((x) => x.no === isi.akun)) return tolak(409, "Akun itu tidak ada di daftar biaya Accurate.");
        if (isi.picId && isi.picId !== ada?.picId && !(await karyawanAktif(tx, isi.picId, hariIni))) return tolak(409, "Penanggung jawabnya tidak ditemukan atau sudah tidak bekerja.");
        if (isi.pemasokId && !(await tx.select({ id: pemasok.id }).from(pemasok).where(eq(pemasok.id, isi.pemasokId))).length) return tolak(409, "Pemasoknya tidak ditemukan. Pilih lagi.");
        const lihat = async (dokumenId: string) => (await baris<{ id: string }>(versiKini(sql`${dokumenId}::uuid`, pembaca(a, hak)), tx)).length > 0;
        if (isi.dokumenId && isi.dokumenId !== ada?.dokumenId && !(await lihat(isi.dokumenId))) return tolak(409, "Dokumennya tidak ditemukan. Pilih lagi.");
        // Yang tidak boleh melihat perjanjiannya tidak menghapus hubungannya tanpa sengaja.
        if (!isi.dokumenId && ada?.dokumenId && !(await lihat(ada.dokumenId))) isi.dokumenId = ada.dokumenId;
        // Jadwal yang digeser membuat catatan lama kehilangan bulannya.
        if (ada && (ada.tiap !== isi.tiap || ada.mulai !== isi.mulai || (isi.akun && !ada.akun))) {
            const lama = await baris<{ bulan: string; nilai: number | null }>(sql`SELECT bulan, nilai::float8 AS nilai FROM umum_rutin_isi WHERE rutin_id = ${id}::uuid`, tx);
            if (lama.some((x) => !bulanJatuh({ ...isi, sampai: null }, x.bulan))) return tolak(409, "Sudah ada catatan bulanan yang tidak cocok dengan jadwal baru ini. Hentikan biaya ini, lalu daftarkan yang baru.");
        }
        if (ada) await tx.update(umumRutin).set({ ...isi, perkiraan: isi.perkiraan, ...pada }).where(eq(umumRutin.id, id)); else await tx.insert(umumRutin).values({ id, ...isi, ...pada });
        await catat(tx, id, ada ? `Data biaya diubah${isi.aktif ? "" : ", dihentikan"}` : `Biaya ${isi.nama} didaftarkan`, a, ada ? { lama: Object.fromEntries(Object.keys(isi).map((k) => [k, ada[k as keyof typeof isi]])) } : null);
        return { id };
    });
}
/** Pemakaian satu bulan, dan nilainya bila biaya ini belum dihubungkan ke akun Accurate. */
export async function isiRutin(v: Isian, f: BerkasMasuk | null, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const rutinId = idSah(v.rutinId), bulan = teks(v.bulan, 7), nilai = rupiah(v.nilai), pakai = typeof v.pakai === "number" && v.pakai >= 0 && v.pakai <= 1e9 ? Math.round(v.pakai * 100) / 100 : null, bukti = teks(v.bukti, 80), ket = teks(v.ket, 300);
    if (!rutinId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) return ASING;
    if ((v.nilai != null && nilai === null) || (v.pakai != null && pakai === null)) return tolak(400, "Nilai dan pemakaiannya harus angka.");
    if (nilai === null && pakai === null) return tolak(400, "Isi nilai atau pemakaiannya.");
    if (nilai !== null && !bukti) return tolak(400, "Isi nomor tagihan atau bukti bayarnya.");
    if (bulan > hariIni.slice(0, 7)) return tolak(400, "Bulannya belum tiba.");
    const berkas = await siapkanBerkas(f);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(umumRutin).where(eq(umumRutin.id, rutinId));
        if (!r) return TIADA;
        if (!bulanJatuh(r, bulan)) return tolak(409, "Biaya ini tidak ditagih di bulan itu.");
        if (r.akun && nilai !== null) return tolak(409, "Nilainya sudah dibaca dari Accurate, jadi cukup isi pemakaiannya.");
        const [ada] = await tx.select().from(umumRutinIsi).where(and(eq(umumRutinIsi.rutinId, rutinId), eq(umumRutinIsi.bulan, bulan)));
        if ((ada?.pada.toISOString() ?? "") !== (typeof v.versi === "string" ? v.versi : "")) return ada && isiSama(ada, { nilai, pakai, bukti, ket }) ? { id: ada.id } : BERUBAH;
        const fotoId = await simpanBerkas(tx, berkas, a) ?? ada?.fotoId ?? null, isi = { nilai, pakai, bukti, ket, fotoId, olehId: a.id, olehNama: a.nama, pada: new Date() }, id = ada?.id ?? crypto.randomUUID();
        if (ada) await tx.update(umumRutinIsi).set(isi).where(eq(umumRutinIsi.id, id)); else await tx.insert(umumRutinIsi).values({ id, rutinId, bulan, ...isi });
        await catat(tx, rutinId, `Catatan ${bulan.slice(5)}/${bulan.slice(0, 4)} ${ada ? "dibetulkan" : "diisi"}`, a, ada ? { lama: { nilai: ada.nilai, pakai: ada.pakai, bukti: ada.bukti, ket: ada.ket } } : null);
        return { id };
    });
}

export type CatatanRutin = { bulan: string; nilai: number | null; pakai: number | null; bukti: string; ket: string; fotoId: string | null; versi: string };
export type BarisRutin = { id: string; nama: string; kelompok: KelompokRutin; pemasokId: string | null; pemasok: string | null; dokumenId: string | null; dokumen: string | null; /** Ada perjanjiannya, tetapi akun ini tidak boleh membukanya. */ dokumenTutup: boolean; tiap: number; tanggal: number; mulai: string; sampai: string | null; perkiraan: number | null; akun: string; akunNama: string | null; kata: string; satuan: string; picId: string | null; pic: string | null; ket: string; aktif: boolean; diubah: string };
const SEJAK_BULAN = 13;
export async function daftarRutin(hariIni: string, a: AktorUmum, hak: HakDokumen) {
    const kini = hariIni.slice(0, 7), dari = `${geser(`${kini}-01`, -31 * SEJAK_BULAN).slice(0, 7)}-01`;
    const [rows, isi, faktur, [masa]] = await Promise.all([
        baris<BarisRutin>(sql`SELECT r.id, r.nama, r.kelompok, r.pemasok_id AS "pemasokId", p.nama AS pemasok, d.id AS "dokumenId", d.nomor || ' ' || d.judul AS dokumen, r.dokumen_id IS NOT NULL AND d.id IS NULL AS "dokumenTutup", r.tiap, r.tanggal, to_char(r.mulai, 'YYYY-MM-DD') AS mulai, to_char(r.sampai, 'YYYY-MM-DD') AS sampai, r.perkiraan::float8 AS perkiraan, r.akun, a.nama AS "akunNama", r.kata, r.satuan, r.pic_id AS "picId", k.nama AS pic, r.ket, r.aktif, ${jam(sql`r.diubah_pada`)} AS diubah
            FROM umum_rutin r LEFT JOIN pemasok p ON p.id = r.pemasok_id LEFT JOIN LATERAL ${versiKini(sql`r.dokumen_id`, pembaca(a, hak))} d ON true LEFT JOIN laba_akun a ON a.no = r.akun LEFT JOIN hr.karyawan k ON k.id = r.pic_id ORDER BY r.aktif DESC, r.nama`),
        baris<CatatanRutin & { rutinId: string }>(sql`SELECT rutin_id AS "rutinId", bulan, nilai::float8 AS nilai, pakai::float8 AS pakai, bukti, ket, foto_id AS "fotoId", ${jam(sql`pada`)} AS versi FROM umum_rutin_isi WHERE bulan >= ${dari.slice(0, 7)}`),
        baris<{ bulan: string; n: number }>(sql`SELECT to_char(tanggal, 'YYYY-MM') AS bulan, sum(faktur)::float8 AS n FROM laba_hari WHERE tanggal >= ${dari}::date GROUP BY 1`),
        baris<{ dari: string | null; sampai: string | null }>(sql`SELECT to_char(min(tanggal), 'YYYY-MM') AS dari, to_char(max(tanggal), 'YYYY-MM-DD') AS sampai FROM laba_hari`),
    ]);
    const jual = new Map(faktur.map((f) => [f.bulan, f.n])), jurnal = new Map(await Promise.all([...new Map(rows.filter((r) => r.akun).map((r) => [`${r.akun}|${r.kata}`, r])).entries()].map(async ([k, r]) => [k, new Map((await baris<{ bulan: string; n: number }>(sql`SELECT to_char(tanggal, 'YYYY-MM') AS bulan, sum(nilai)::float8 AS n FROM laba_baris WHERE akun = ${r.akun} AND tanggal >= ${dari}::date AND (${r.kata} = '' OR ket ILIKE ${polaLike(r.kata)}) GROUP BY 1`)).map((x) => [x.bulan, x.n]))] as const)));
    const bulan: string[] = []; for (let t = dari; t.slice(0, 7) <= kini; t = `${geser(t, 32).slice(0, 7)}-01`) bulan.push(t.slice(0, 7));
    const hasil = rows.map((r) => {
        const catatan = isi.filter((x) => x.rutinId === r.id).map(({ bulan: b, nilai, pakai, bukti, ket, fotoId, versi }): CatatanRutin => ({ bulan: b, nilai, pakai, bukti, ket, fotoId, versi })), dariJurnal = jurnal.get(`${r.akun}|${r.kata}`), per = new Map<string, { nilai: number; faktur: number; ada: boolean }>();
        for (const b of bulan) { const p = awalPeriode(r, b); if (!p || p < bulan[0]) continue; const x = per.get(p) ?? { nilai: 0, faktur: 0, ada: true }; x.nilai += dariJurnal?.get(b) ?? 0; x.faktur += jual.get(b) ?? 0; x.ada &&= b < kini && jual.has(b); per.set(p, x); }
        // Jurnal yang belum terbaca bukan tagihan yang belum tercatat, jadi bulannya tidak ikut dinilai.
        const terbaca = (b: string) => !r.akun || (masa.dari !== null && b >= masa.dari), baris12: BulanRutin[] = [...per].filter(([b]) => terbaca(b)).map(([b, x]) => { const c = catatan.find((y) => y.bulan === b); return { bulan: b, nilai: r.akun ? (x.nilai > 0 ? Math.round(x.nilai) : null) : c?.nilai ?? null, pakai: c?.pakai ?? null, faktur: x.ada ? x.faktur : null }; });
        const sampai = r.akun && masa.sampai && masa.sampai < hariIni ? masa.sampai : hariIni, nilai: NilaiRutin = r.aktif ? nilaiRutin(r, baris12, sampai) : { akhir: null, biasa: null, naik: null, naikPakai: null, naikFaktur: null, periksa: false, belum: [] };
        return { ...r, catatan, bulan: baris12, nilai };
    });
    // Dua langganan dari pemasok yang sama: ajakan memeriksa, bukan kesimpulan (Q539).
    const dobel = (r: BarisRutin) => (r.aktif && r.kelompok === "langganan" && r.pemasokId ? hasil.filter((x) => x.aktif && x.id !== r.id && x.kelompok === "langganan" && x.pemasokId === r.pemasokId).map((x) => x.nama) : []);
    return { rows: hasil.map((r) => ({ ...r, dobel: dobel(r) })), bacaSampai: masa.sampai };
}
