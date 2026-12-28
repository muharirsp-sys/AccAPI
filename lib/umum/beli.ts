/*
 * Tujuan: Permintaan kebutuhan, pembelian beserta persetujuannya, barang kantor, dan penggantian uang pribadi (owner Q468-Q477, Q492-Q496, Q504).
 *   Aplikasi tidak membeli, tidak membayar, dan tidak menulis ke Accurate; nomor faktur dan bukti bayar hanya dicatat.
 * Caller: app/api/{umum,saya}, lib/umum/lihat (serupa). Uji: ./umum-pg.test.ts. Dependensi: ./aturan, ./dasar, ./aset (asetBaru, serahkanTx). Main Functions: simpanBarang, gerakBarang, simpanMinta, langkahMinta, simpanBeli, langkahBeli, datangBeli, ajukanGanti, putusGanti, serupa, sisaBarang.
 * Side Effects: tulis umum_barang, umum_gerak, umum_minta, umum_beli, umum_ganti, umum_aset, umum_pegang, umum_berkas, umum_jejak.
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { umumBarang, umumBeli, umumGanti, umumGerak, umumMinta, umumRusak } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { tahanBeli } from "@/lib/pemasok/aturan";
import { pemasokBeli, tolakPemasok } from "@/lib/pemasok/db";
import { asetBaru, serahkanTx } from "./aset";
import { HARI_SERUPA, JENIS_BARANG, JENIS_MINTA, KELOMPOK_ASET, LANGKAH_BELI, LANGKAH_MINTA, alurBeli, alurMinta, jumlahTawaran, periksaTawaran, tingkatSetuju, type JenisBarang, type JenisMinta, type KelompokAset, type LangkahBeli, type LangkahMinta, type Serupa, type Tawaran } from "./aturan";
import { HANYA_PETUGAS, catat, karyawanAktif, kunci, muatSetelan, nomorBaru, siapkanBerkas, simpanBerkas, type AktorUmum } from "./dasar";

type Minta = typeof umumMinta.$inferSelect;
type Beli = typeof umumBeli.$inferSelect;
export const angkaPlus = (v: unknown, maks = 1e6) => (typeof v === "number" && Number.isFinite(v) && v >= 0.01 && v <= maks ? Math.round(v * 100) / 100 : null);
export const uangPlus = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 1e12 ? v : null);
export const rp = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;
const jml = (n: number) => n.toLocaleString("id-ID");

// ---------------------------------------------------------------- barang kantor (Q492-Q496)
export const sisaBarang = async (tx: Pick<Tx, "execute">, barangId: string): Promise<number> => (await baris<{ n: number }>(sql`SELECT coalesce(sum(jumlah), 0)::float AS n FROM umum_gerak WHERE barang_id = ${barangId}::uuid`, tx))[0].n;
export async function simpanBarang(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), jenis = teks(v.jenis, 10) as JenisBarang, minimum = v.minimum === null || v.minimum === undefined ? null : v.minimum === 0 ? 0 : angkaPlus(v.minimum), awal = v.awal === null || v.awal === undefined || v.awal === 0 ? 0 : angkaPlus(v.awal), baru = v.baru === true;
    const isi = { nama: teks(v.nama, 80), jenis, satuan: teks(v.satuan, 20), lokasi: teks(v.lokasi, 60), minimum, ket: teks(v.ket, 300), aktif: v.aktif !== false };
    if (!id || !Object.hasOwn(JENIS_BARANG, jenis)) return id ? tolak(400, "Pilih jenis barangnya.") : ASING;
    if (!isi.nama || !isi.satuan) return tolak(400, isi.nama ? "Isi satuannya, misalnya rim, buah, atau botol." : "Isi nama barangnya.");
    if ((minimum === null && v.minimum !== null && v.minimum !== undefined) || awal === null) return tolak(400, "Jumlahnya harus angka, paling banyak dua angka di belakang koma.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumBarang).where(eq(umumBarang.id, id)), [kembar] = await tx.select({ id: umumBarang.id }).from(umumBarang).where(and(sql`upper(${umumBarang.nama}) = ${isi.nama.toUpperCase()}`, eq(umumBarang.aktif, true), ne(umumBarang.id, id)));
        if (ada && isiSama(ada, isi)) return { id };
        if (baru ? Boolean(ada) : !ada) return baru ? SUDAH_ADA : TIADA;
        if (kembar && isi.aktif) return tolak(409, `${isi.nama} sudah ada di daftar barang.`);
        if (ada && !isi.aktif && (await sisaBarang(tx, id)) !== 0) return tolak(409, "Sisanya belum nol. Keluarkan atau hitung dulu, baru dinonaktifkan.");
        if (ada?.aktif && !isi.aktif) { const [m] = await tx.select({ nomor: umumMinta.nomor }).from(umumMinta).where(and(eq(umumMinta.barangId, id), inArray(umumMinta.status, ["diajukan", "dibeli"]))).limit(1); if (m) return tolak(409, `Masih diminta di ${m.nomor}. Selesaikan dulu, baru dinonaktifkan.`); }
        if (ada && ada.satuan !== isi.satuan && (await sisaBarang(tx, id)) !== 0) return tolak(409, "Satuannya tidak bisa diganti selama masih ada sisanya.");
        const pada = new Date();
        if (ada) await tx.update(umumBarang).set(isi).where(eq(umumBarang.id, id)); else await tx.insert(umumBarang).values({ id, ...isi, olehNama: a.nama, pada });
        if (!ada && awal) await tx.insert(umumGerak).values({ id: crypto.randomUUID(), barangId: id, jenis: "hitung", jumlah: awal, ket: "Jumlah awal saat didaftarkan", olehId: a.id, olehNama: a.nama, pada });
        await catat(tx, id, ada ? `${isi.nama} diubah${ada.aktif !== isi.aktif ? isi.aktif ? " dan dipakai lagi" : " dan dinonaktifkan" : ""}` : `${isi.nama} didaftarkan${awal ? `, jumlah awal ${jml(awal)} ${isi.satuan}` : ""}`, a, isi);
        return { id };
    });
}
/** `jumlah` pada hitungan = yang ada menurut hitungan; yang disimpan selisihnya. */
export async function gerakBarang(v: Isian, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), barangId = idSah(v.barangId), jenis = teks(v.jenis, 10), karyawanId = idSah(v.karyawanId) || null, rusakId = idSah(v.rusakId) || null, ket = teks(v.ket, 300), jumlah = jenis === "hitung" && v.jumlah === 0 ? 0 : angkaPlus(v.jumlah);
    if (!id || !barangId || !["masuk", "keluar", "kembali", "hitung"].includes(jenis)) return ASING;
    if (jumlah === null) return tolak(400, "Isi jumlahnya.");
    if (jenis === "keluar" && !karyawanId && !rusakId) return tolak(400, "Pilih siapa yang mengambil, atau perbaikan yang memakainya.");
    if ((jenis === "masuk" || jenis === "kembali") && !ket) return tolak(400, jenis === "masuk" ? "Tulis asal barangnya. Yang dibeli lewat permintaan masuk sendiri saat kedatangannya dicatat." : "Tulis dari siapa dan sebabnya dikembalikan.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumGerak).where(eq(umumGerak.id, id));
        if (ada) return isiSama(ada, { barangId, jenis, karyawanId, rusakId, ket }) && (jenis === "hitung" || Math.abs(ada.jumlah) === jumlah) ? { id } : SUDAH_ADA;
        const [b] = await tx.select().from(umumBarang).where(eq(umumBarang.id, barangId)), sisa = await sisaBarang(tx, barangId);
        if (!b?.aktif) return BERUBAH;
        const orang = karyawanId ? await karyawanAktif(tx, karyawanId, hariIni) : null, [rusak] = rusakId ? await tx.select().from(umumRusak).where(eq(umumRusak.id, rusakId)) : [];
        if (karyawanId && !orang) return tolak(409, "Karyawan itu tidak ditemukan atau sudah tidak bekerja.");
        if (rusakId && rusak?.status !== "ditangani") return tolak(409, "Perbaikan itu tidak sedang ditangani.");
        if (jenis === "keluar" && jumlah > sisa) return tolak(409, `Sisa ${b.nama} hanya ${jml(sisa)} ${b.satuan}.`);
        const beda = jenis === "keluar" ? -jumlah : jenis === "hitung" ? Math.round((jumlah - sisa) * 100) / 100 : jumlah;
        if (jenis === "hitung" && beda !== 0 && !ket) return tolak(400, `Menurut catatan sisanya ${jml(sisa)} ${b.satuan}. Tulis sebab bedanya.`);
        const [h] = jenis === "keluar" ? await baris<{ harga: number | null }>(sql`SELECT harga::float AS harga FROM umum_gerak WHERE barang_id = ${barangId}::uuid AND harga IS NOT NULL ORDER BY urut DESC LIMIT 1`, tx) : [{ harga: null }];
        await tx.insert(umumGerak).values({ id, barangId, jenis: jenis as "keluar", jumlah: beda, harga: h?.harga ?? null, karyawanId, bagian: orang?.bagian ?? "", rusakId, ket, olehId: a.id, olehNama: a.nama, pada: new Date() });
        return { id, sisa: Math.round((sisa + beda) * 100) / 100 };
    });
}

// ---------------------------------------------------------------- permintaan (Q468-Q472, Q475, Q477)
export async function simpanMinta(v: Isian, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), jenis = teks(v.jenis, 10) as JenisMinta, barangId = idSah(v.barangId) || null, rusakId = idSah(v.rusakId) || null, jumlah = angkaPlus(v.jumlah, 1e5), sebelum = tanggal(v.sebelum), stok = v.stok === true;
    const isi = { jenis, barangId, rusakId, nama: teks(v.nama, 120), spek: teks(v.spek, 600), jumlah: jumlah ?? 0, satuan: teks(v.satuan, 20), alasan: teks(v.alasan, 600), sebelum, mendesak: teks(v.mendesak, 300), stok };
    if (!id || !Object.hasOwn(JENIS_MINTA, jenis)) return id ? tolak(400, "Pilih yang dibutuhkan.") : ASING;
    if (!a.hak.kelola && !a.karyawan) return tolak(403, "Akun Anda belum dihubungkan ke data karyawan. Hubungi HRD.");
    if ((stok || rusakId) && !a.hak.kelola) return HANYA_PETUGAS;
    if ((barangId && jenis !== "barang") || (rusakId && jenis !== "jasa") || (stok && jenis !== "barang")) return ASING;
    if (!jumlah || (jenis === "aset" && !Number.isInteger(jumlah))) return tolak(400, "Isi jumlahnya.");
    if (!isi.alasan) return tolak(400, "Tulis untuk apa barang atau jasanya.");
    if (!sebelum || sebelum < hariIni) return tolak(400, "Isi tanggal dibutuhkannya, paling cepat hari ini.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [b] = barangId ? await tx.select().from(umumBarang).where(eq(umumBarang.id, barangId)) : [], tulis = b ? { ...isi, nama: b.nama, satuan: b.satuan } : isi, [ada] = await tx.select().from(umumMinta).where(eq(umumMinta.id, id));
        if (ada) return ada.olehId === a.id && isiSama(ada, tulis) ? { id, nomor: ada.nomor } : SUDAH_ADA;
        if (barangId && !b?.aktif) return BERUBAH;
        if (!tulis.nama) return tolak(400, "Isi nama barang atau pekerjaannya.");
        const orang = a.karyawan ? await karyawanAktif(tx, a.karyawan.id, hariIni) : null;
        if (!orang && !a.hak.kelola) return tolak(409, "Masa kerja Anda belum atau sudah tidak berjalan. Hubungi HRD.");
        if (rusakId) { const [r] = await tx.select({ status: umumRusak.status }).from(umumRusak).where(eq(umumRusak.id, rusakId)); if (r?.status !== "ditangani") return tolak(409, "Perbaikan itu tidak sedang ditangani."); }
        const nomor = await nomorBaru(tx, "umum_minta", hariIni);
        await tx.insert(umumMinta).values({ id, nomor, ...tulis, karyawanId: orang?.id ?? null, bagian: orang?.bagian ?? "", olehId: a.id, olehNama: orang?.nama ?? a.nama, pada: new Date() });
        await catat(tx, id, `Permintaan ${nomor}: ${jml(jumlah)} ${tulis.satuan} ${tulis.nama}`.replace(/\s+/g, " "), a);
        if (rusakId) await catat(tx, rusakId, `Biaya diajukan lewat ${nomor}: ${tulis.nama}`, a);
        return { id, nomor };
    });
}
const pemohonnya = (m: Pick<Minta, "olehId" | "karyawanId">, a: AktorUmum) => m.olehId === a.id || (m.karyawanId !== null && m.karyawanId === a.karyawan?.id);
export async function langkahMinta(v: Isian, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = teks(v.langkah, 10) as LangkahMinta, ket = teks(v.ket, 600), barangId = idSah(v.barangId), asetIds = (Array.isArray(v.asetIds) ? v.asetIds : []).map(idSah);
    if (!id || !Object.hasOwn(LANGKAH_MINTA, langkah)) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [m] = await tx.select().from(umumMinta).where(eq(umumMinta.id, id)), pemohon = m ? pemohonnya(m, a) : false;
        if (!m || (!pemohon && !a.hak.kelola)) return TIADA;
        const salah = alurMinta(m.status, langkah, { pemohon, kelola: a.hak.kelola }, ket), pada = new Date();
        if (salah) return tolak(409, salah);
        let nama = m.nama;
        if (langkah === "serah") {
            if (m.jenis === "barang") {
                const pakai = barangId || m.barangId, [b] = pakai ? await tx.select().from(umumBarang).where(eq(umumBarang.id, pakai)) : [], sisa = pakai ? await sisaBarang(tx, pakai) : 0;
                if (!b?.aktif) return tolak(400, "Pilih barang mana yang diserahkan.");
                if (m.stok) return tolak(409, "Permintaan ini untuk menambah persediaan, jadi dipenuhi lewat pembelian.");
                if (m.jumlah > sisa) return tolak(409, `Sisa ${b.nama} hanya ${jml(sisa)} ${b.satuan}.`);
                const [h] = await baris<{ harga: number | null }>(sql`SELECT harga::float AS harga FROM umum_gerak WHERE barang_id = ${b.id}::uuid AND harga IS NOT NULL ORDER BY urut DESC LIMIT 1`, tx); nama = b.nama;
                await tx.insert(umumGerak).values({ id: crypto.randomUUID(), barangId: b.id, jenis: "keluar", jumlah: -m.jumlah, harga: h?.harga ?? null, karyawanId: m.karyawanId, bagian: m.bagian, mintaId: id, ket: m.nomor, olehId: a.id, olehNama: a.nama, pada });
                await tx.update(umumMinta).set({ barangId: b.id }).where(eq(umumMinta.id, id));
            } else if (m.jenis === "aset") {
                if (!m.karyawanId) return tolak(400, "Pemohonnya belum terdaftar sebagai karyawan, jadi tidak bisa menerima aset.");
                if (asetIds.some((x) => !x) || new Set(asetIds).size !== m.jumlah || asetIds.length !== m.jumlah) return tolak(400, `Pilih ${jml(m.jumlah)} aset yang diserahkan.`);
                for (const asetId of asetIds) { const r = await serahkanTx(tx, { id: crypto.randomUUID(), asetId, keId: m.karyawanId, ket: m.nomor, mintaId: id }, a, hariIni); if ("galat" in r) return r; }
            } else if (!ket) return tolak(400, "Tulis cara memenuhinya.");
        }
        const tutup = langkah !== "serah";
        await tx.update(umumMinta).set({ status: LANGKAH_MINTA[langkah].ke, ...(ket ? { ket } : {}), ...(tutup ? { tutupNama: a.nama, tutupPada: pada } : { serahNama: a.nama, serahPada: pada }) }).where(eq(umumMinta.id, id));
        await catat(tx, id, `${{ serah: `${nama} diserahkan`, terima: "Diterima pemohon", tolak: "Tidak dipenuhi", batal: "Dibatalkan" }[langkah]}${ket ? `. ${ket}` : ""}`, a);
        return { id };
    });
}

// ---------------------------------------------------------------- pembelian (Q471, Q473, Q475, Q504)
/** Pembelian lain 14 hari terakhir yang belum batal, dengan pemohon atau barang yang sama. Yang disetujui ulang juga dibandingkan dengan yang disusun sesudahnya, karena yang itu dinilai memakai harga lamanya. */
export async function serupa(b: Pick<Beli, "id" | "pada">, x: Pick<Tx, "execute">): Promise<Serupa[]> {
    return baris<Serupa>(sql`WITH ini AS (SELECT coalesce(karyawan_id::text, oleh_id) AS orang, barang_id, upper(nama) AS nama, stok FROM umum_minta WHERE beli_id = ${b.id}::uuid)
        SELECT l.nomor, coalesce(l.datang_nilai, l.nilai)::float AS nilai, CASE WHEN bool_or(EXISTS (SELECT 1 FROM ini WHERE ini.barang_id = m.barang_id OR ini.nama = upper(m.nama))) THEN 'barang' ELSE 'pemohon' END AS sebab
        FROM umum_beli l JOIN umum_minta m ON m.beli_id = l.id WHERE l.id <> ${b.id}::uuid AND l.status IN ('menunggu', 'disetujui', 'datang') AND l.pada > ${b.pada.toISOString()}::timestamptz - make_interval(days => ${HARI_SERUPA}) AND (l.pada <= ${b.pada.toISOString()}::timestamptz OR (l.pada < ${b.pada.toISOString()}::timestamptz + make_interval(days => ${HARI_SERUPA}) AND EXISTS (SELECT 1 FROM umum_beli u WHERE u.id = ${b.id}::uuid AND u.ulang <> '')))
            AND EXISTS (SELECT 1 FROM ini WHERE ini.barang_id = m.barang_id OR ini.nama = upper(m.nama) OR (NOT ini.stok AND NOT m.stok AND ini.orang = coalesce(m.karyawan_id::text, m.oleh_id)))
        GROUP BY l.nomor, l.datang_nilai, l.nilai ORDER BY l.nomor`, x);
}
const uraiTawaran = (v: unknown): Tawaran[] => (Array.isArray(v) ? v as Isian[] : []).slice(0, 10).map((t) => ({ pemasok: teks(t?.pemasok, 100), harga: uangPlus(t?.harga) ?? 0, ongkir: uangPlus(t?.ongkir) ?? 0, garansi: teks(t?.garansi, 60), lama: teks(t?.lama, 60), termin: teks(t?.termin, 60), ket: teks(t?.ket, 200) }));
export async function simpanBeli(v: Isian, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), isian = uraiTawaran(v.tawaran), pilih = typeof v.pilih === "number" && Number.isInteger(v.pilih) ? v.pilih : -1, alasan = teks(v.alasan, 600), minta = (Array.isArray(v.minta) ? v.minta as Isian[] : []).map((m) => ({ id: idSah(m?.id), nilai: uangPlus(m?.nilai) ?? 0, barangId: idSah(m?.barangId) || null }));
    if (!id || !minta.length || minta.length > 50 || minta.some((m) => !m.id) || new Set(minta.map((m) => m.id)).size !== minta.length) return ASING;
    const salah = periksaTawaran(isian, pilih, alasan), nilai = minta.reduce((n, m) => n + m.nilai, 0);
    if (salah) return tolak(400, salah);
    if (minta.some((m) => !m.nilai)) return tolak(400, "Isi nilai tiap permintaan yang dibelikan.");
    if (nilai !== jumlahTawaran(isian[pilih])) return tolak(400, `Jumlah nilai permintaannya ${rp(nilai)}, tidak sama dengan harga dan ongkos kirim pemasok yang dipilih, ${rp(jumlahTawaran(isian[pilih]))}.`);
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumBeli).where(eq(umumBeli.id, id)), kenal = await pemasokBeli(tx, isian), tawaran = isian.map((t, i): Tawaran => ({ ...t, pemasokId: kenal[i]?.id ?? null })), belum = periksaTawaran(isian, pilih, alasan, (await muatSetelan(tx)).tawar);
        if (ada) return ada.olehId === a.id && isiSama(ada, { tawaran, pilih, alasan, nilai }) ? { id, nomor: ada.nomor } : SUDAH_ADA;
        if (belum) return tolak(400, belum);
        const ragu = kenal.findIndex((p) => p && p.mirip.length > 0);
        if (ragu >= 0) return tolak(400, `${isian[ragu].pemasok} cocok dengan beberapa pemasok: ${kenal[ragu]!.mirip.slice(0, 4).join(", ")}. Tulis nama lengkapnya seperti di daftar.`);
        const kena = kenal.findIndex((p, i) => p && kenal.findIndex((q) => q?.id === p.id) !== i), dipilih = kenal[pilih];
        if (kena >= 0) return tolak(400, `${isian[kena].pemasok} dan ${isian[kenal.findIndex((q) => q?.id === kenal[kena]!.id)].pemasok} pemasok yang sama. Tulis satu kali.`);
        if (dipilih && tahanBeli(dipilih.status)) return tolakPemasok(dipilih);
        const rows = await tx.select().from(umumMinta).where(inArray(umumMinta.id, minta.map((m) => m.id)));
        if (rows.length !== minta.length || rows.some((r) => r.status !== "diajukan")) return tolak(409, "Salah satu permintaannya sudah diproses. Muat ulang layar.");
        const barang = new Set((await tx.select({ id: umumBarang.id }).from(umumBarang).where(eq(umumBarang.aktif, true))).map((b) => b.id));
        for (const r of rows) if (r.jenis === "barang") { const pakai = minta.find((m) => m.id === r.id)!.barangId ?? r.barangId; if (!pakai || !barang.has(pakai)) return tolak(400, `Pilih ${r.nama} di daftar barang, atau daftarkan dulu.`); }
        const nomor = await nomorBaru(tx, "umum_beli", hariIni), mendesak = rows.every((r) => r.mendesak !== ""); // satu yang mendesak tidak menaikkan batas untuk barang lain yang ikut dibeli
        await tx.insert(umumBeli).values({ id, nomor, nilai, tawaran, pilih, alasan, mendesak, olehId: a.id, olehNama: a.nama, pada: new Date() });
        for (const r of rows) { const m = minta.find((x) => x.id === r.id)!; await tx.update(umumMinta).set({ status: "dibeli", beliId: id, nilai: m.nilai, ...(r.jenis === "barang" ? { barangId: m.barangId ?? r.barangId } : {}) }).where(eq(umumMinta.id, r.id)); await catat(tx, r.id, `Dibelikan lewat ${nomor}, ${rp(m.nilai)}`, a); }
        await catat(tx, id, `Pembelian ${nomor} diajukan, ${rp(nilai)} dari ${tawaran[pilih].pemasok}`, a, { tawaran, pilih, alasan });
        return { id, nomor };
    });
}
/** Permintaannya kembali menunggu petugas, supaya bisa ditawar ulang atau dijawab tidak dipenuhi. */
async function lepaskanMinta(tx: Tx, beliId: string, ket: string, a: AktorUmum) {
    const r = await tx.update(umumMinta).set({ status: "diajukan", beliId: null, nilai: null }).where(eq(umumMinta.beliId, beliId)).returning({ id: umumMinta.id });
    for (const m of r) await catat(tx, m.id, ket, a);
}
export async function langkahBeli(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = teks(v.langkah, 10) as LangkahBeli, ket = teks(v.ket, 600);
    if (!id || langkah === "datang" || !Object.hasOwn(LANGKAH_BELI, langkah)) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [b] = await tx.select().from(umumBeli).where(eq(umumBeli.id, id)), minta = b ? await tx.select().from(umumMinta).where(eq(umumMinta.beliId, id)) : [];
        if (!b) return TIADA;
        const [pemasok] = await pemasokBeli(tx, [b.tawaran[b.pilih]]), t = tingkatSetuju({ nilai: b.nilai, mendesak: b.mendesak, serupa: await serupa(b, tx), terbatas: pemasok?.status === "terbatas" }, await muatSetelan(tx)), salah = alurBeli(b.status, langkah, { kelola: a.hak.kelola, setuju: a.hak.setuju, setujuAtas: a.hak.atas, penyusun: b.olehId === a.id || minta.some((m) => pemohonnya(m, a)), atas: t.atas }, ket);
        if (salah) return tolak(409, salah);
        if (langkah === "setuju" && pemasok && tahanBeli(pemasok.status)) return tolakPemasok(pemasok);
        // Yang dilihat penyetuju harus sama dengan yang diputuskan: nilainya, dan jumlah pembelian serupa.
        if (langkah !== "batal" && v.dilihat !== t.dasar) return BERUBAH;
        const ganti = langkah === "setuju" || !minta.length ? [] : await tx.select({ status: umumGanti.status }).from(umumGanti).where(and(inArray(umumGanti.mintaId, minta.map((m) => m.id)), ne(umumGanti.status, "ditolak")));
        if (ganti.length) return tolak(409, `Karyawan sudah membelinya dengan uang sendiri. ${langkah === "batal" ? "Catat kedatangannya, bukan membatalkan." : ganti.some((g) => g.status === "dibayar") ? "Uangnya sudah diganti, jadi setujui dengan catatan." : "Setujui dengan catatan, atau minta Finance menolak penggantiannya dulu."}`);
        await tx.update(umumBeli).set({ status: LANGKAH_BELI[langkah].ke, putusId: a.id, putusNama: a.nama, putusPada: new Date(), putusKet: ket, atas: t.atas }).where(eq(umumBeli.id, id));
        await catat(tx, id, `${{ setuju: "Disetujui", tolak: "Tidak disetujui", batal: "Dibatalkan" }[langkah]}${ket ? `. ${ket}` : ""}`, a, { dasar: t.dasar, batas: t.batas });
        if (langkah !== "setuju") await lepaskanMinta(tx, id, `${b.nomor} ${langkah === "tolak" ? "tidak disetujui" : "dibatalkan"}. ${ket}`, a);
        return { id };
    });
}
/** Lebih mahal dari yang disetujui = kembali ke penyetuju, belum ada yang dicatat datang. */
export async function datangBeli(v: Isian, f: BerkasMasuk | null, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), pada = tanggal(v.tanggal), fakturNo = teks(v.fakturNo, 60), alasan = teks(v.alasan, 600), isi = (Array.isArray(v.baris) ? v.baris as Isian[] : []).map((x) => ({ id: idSah(x?.id), jumlah: angkaPlus(x?.jumlah, 1e5) ?? 0, nilai: uangPlus(x?.nilai) ?? 0, kelompok: teks(x?.kelompok, 20) as KelompokAset, ket: teks(x?.ket, 600) }));
    if (!id || isi.some((x) => !x.id)) return ASING;
    if (!pada || pada > hariIni) return tolak(400, "Isi tanggal datangnya, paling lambat hari ini.");
    if (!fakturNo) return tolak(400, "Isi nomor faktur atau nota pembeliannya.");
    if (isi.some((x) => !x.jumlah || !x.nilai)) return tolak(400, "Isi jumlah dan nilai tiap baris.");
    const berkas = await siapkanBerkas(f);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [b] = await tx.select().from(umumBeli).where(eq(umumBeli.id, id)), minta = b ? await tx.select().from(umumMinta).where(eq(umumMinta.beliId, id)) : [];
        if (!b) return TIADA;
        const total = isi.reduce((n, x) => n + x.nilai, 0);
        if (b.status === "datang" && isiSama(b, { fakturNo, datangPada: pada, datangNilai: total })) return { id };
        const salah = alurBeli(b.status, "datang", { kelola: a.hak.kelola, setuju: false, setujuAtas: false, penyusun: false, atas: false }, "");
        if (salah) return tolak(409, salah);
        if (isi.length !== minta.length || new Set(isi.map((x) => x.id)).size !== isi.length || isi.some((x) => !minta.some((m) => m.id === x.id))) return BERUBAH;
        const kini = new Date(), pemasok = b.tawaran[b.pilih].pemasok;
        if (total > b.nilai) {
            if (!alasan) return tolak(400, `Nilainya ${rp(total)}, lebih besar dari yang disetujui, ${rp(b.nilai)}. Tulis alasannya untuk disetujui ulang.`);
            const ulang = `Disetujui ${rp(b.nilai)}, menjadi ${rp(total)}. ${alasan}`;
            await tx.update(umumBeli).set({ status: "menunggu", nilai: total, tawaran: b.tawaran.map((t, i) => (i === b.pilih ? { ...t, harga: total - (t.ongkir ?? 0) } : t)), ulang, putusId: null, putusNama: null, putusPada: null, putusKet: "", atas: null }).where(eq(umumBeli.id, id));
            for (const x of isi) await tx.update(umumMinta).set({ nilai: x.nilai }).where(eq(umumMinta.id, x.id));
            await catat(tx, id, `Dikembalikan ke penyetuju. ${ulang}`, a);
            return { id, ulang: true };
        }
        const [kembar] = await baris<{ nomor: string }>(sql`SELECT nomor FROM umum_beli WHERE id <> ${id}::uuid AND status = 'datang' AND upper(faktur_no) = ${fakturNo.toUpperCase()} AND upper(tawaran -> pilih::int ->> 'pemasok') = ${pemasok.toUpperCase()} LIMIT 1`, tx);
        if (kembar) return tolak(409, `Faktur ${fakturNo} dari ${pemasok} sudah dicatat di ${kembar.nomor}.`);
        const aset: string[] = [];
        for (const x of isi) {
            const m = minta.find((y) => y.id === x.id)!, harga = Math.round((x.nilai / x.jumlah) * 100) / 100;
            let status: Minta["status"] = m.stok || m.rusakId ? "selesai" : "diserahkan";
            if (m.jenis === "barang") {
                await tx.insert(umumGerak).values({ id: crypto.randomUUID(), barangId: m.barangId!, jenis: "masuk", jumlah: x.jumlah, harga, mintaId: m.id, ket: `${b.nomor}, faktur ${fakturNo}`, olehId: a.id, olehNama: a.nama, pada: kini });
                if (!m.stok) await tx.insert(umumGerak).values({ id: crypto.randomUUID(), barangId: m.barangId!, jenis: "keluar", jumlah: -Math.min(x.jumlah, m.jumlah), harga, karyawanId: m.karyawanId, bagian: m.bagian, mintaId: m.id, ket: m.nomor, olehId: a.id, olehNama: a.nama, pada: kini });
            } else if (m.jenis === "aset") {
                if (!Number.isInteger(x.jumlah) || x.jumlah > 100) return tolak(400, `Jumlah ${m.nama} harus angka bulat, paling banyak 100.`);
                if (!Object.hasOwn(KELOMPOK_ASET, x.kelompok) || x.kelompok === "kendaraan") return tolak(400, x.kelompok === "kendaraan" ? "Kendaraan didaftarkan sendiri di Aset, karena perlu nomor polisinya. Pilih kelompok lain atau catat sebagai permintaan lainnya." : `Pilih kelompok aset untuk ${m.nama}.`);
                for (let i = 0; i < x.jumlah; i++) aset.push(await asetBaru(tx, { nama: m.nama, kelompok: x.kelompok, harga, perolehan: pada, pemasok, fakturNo, mintaId: m.id }, a));
                // Satu unit untuk pemohon yang bisa menekan Terima langsung menunggu diterimanya; selebihnya diserahkan petugas satu per satu.
                if (x.jumlah === 1 && m.karyawanId && (await karyawanAktif(tx, m.karyawanId, hariIni))?.userId) { const r = await serahkanTx(tx, { id: crypto.randomUUID(), asetId: aset[aset.length - 1], keId: m.karyawanId, ket: m.nomor, mintaId: m.id }, a, hariIni); if ("galat" in r) return r; }
            } else if (!x.ket) return tolak(400, `Tulis hasil pekerjaan atau isi ${m.nama}.`);
            if (!m.karyawanId && status === "diserahkan" && m.olehId === a.id) status = "selesai"; // diajukan petugas untuk kantor: tidak ada pemohon lain yang ditunggu
            await tx.update(umumMinta).set({ status, nilai: x.nilai, ...(x.ket ? { ket: x.ket } : {}), serahNama: a.nama, serahPada: kini, ...(status === "selesai" ? { tutupNama: a.nama, tutupPada: kini } : {}) }).where(eq(umumMinta.id, m.id));
            await catat(tx, m.id, `Datang: ${jml(x.jumlah)} ${m.satuan}, ${rp(x.nilai)}, faktur ${fakturNo}`.replace(/\s+,/g, ","), a);
        }
        await tx.update(umumBeli).set({ status: "datang", datangPada: pada, datangNama: a.nama, datangNilai: total, fakturNo, notaId: await simpanBerkas(tx, berkas, a) }).where(eq(umumBeli.id, id));
        await catat(tx, id, `Datang ${pada.split("-").reverse().join("/")}, ${rp(total)}, faktur ${fakturNo}`, a, { baris: isi });
        return { id, aset };
    });
}

// ---------------------------------------------------------------- uang pribadi (Q476)
export async function ajukanGanti(v: Isian, f: BerkasMasuk | null, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), mintaId = idSah(v.mintaId), tgl = tanggal(v.tanggal), notaNo = teks(v.notaNo, 60), nilai = uangPlus(v.nilai), ket = teks(v.ket, 300);
    if (!id || !mintaId) return ASING;
    if (!a.karyawan) return tolak(403, "Akun Anda belum dihubungkan ke data karyawan. Hubungi HRD.");
    if (!tgl || tgl > hariIni) return tolak(400, "Isi tanggal notanya, paling lambat hari ini.");
    if (!notaNo || !nilai) return tolak(400, nilai ? "Isi nomor notanya. Bila tidak bernomor, tulis nama toko dan jamnya." : "Isi jumlah yang dibayar.");
    if (!f) return tolak(400, "Lampirkan foto notanya.");
    const berkas = await siapkanBerkas(f);
    if (!berkas || "galat" in berkas) return berkas ?? ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumGanti).where(eq(umumGanti.id, id)), [x] = await tx.select({ m: umumMinta, b: umumBeli }).from(umumMinta).innerJoin(umumBeli, eq(umumBeli.id, umumMinta.beliId)).where(eq(umumMinta.id, mintaId));
        if (ada) return ada.olehId === a.id && isiSama(ada, { mintaId, tanggal: tgl, notaNo, nilai }) ? { id } : SUDAH_ADA;
        if (!x || !pemohonnya(x.m, a)) return TIADA;
        if (x.b.status !== "disetujui" && x.b.status !== "datang") return tolak(409, "Pembeliannya belum disetujui, jadi belum bisa diganti.");
        const [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(sum(nilai), 0)::float AS n FROM umum_ganti WHERE minta_id = ${mintaId}::uuid AND status <> 'ditolak'`, tx), sisa = (x.m.nilai ?? 0) - n;
        if (nilai > sisa) return tolak(409, `Yang disetujui untuk permintaan ini tinggal ${rp(Math.max(sisa, 0))}.`);
        const salah = await notaGanda(tx, notaNo, tgl, nilai);
        if (salah) return salah;
        await tx.insert(umumGanti).values({ id, mintaId, karyawanId: a.karyawan!.id, tanggal: tgl, notaNo, nilai, notaId: (await simpanBerkas(tx, berkas, a))!, ket, olehId: a.id, olehNama: a.karyawan!.nama, pada: new Date() });
        await catat(tx, mintaId, `Dibayar dulu dengan uang ${a.karyawan!.nama}, ${rp(nilai)}, nota ${notaNo}`, a);
        return { id };
    });
}
/** Nota yang sama tidak bisa dipakai dua kali, juga antara penggantian dan catatan kendaraan. */
export async function notaGanda(tx: Pick<Tx, "execute">, notaNo: string, tgl: string, nilai: number): Promise<Tolak | null> {
    const [r] = await baris<{ siapa: string }>(sql`SELECT oleh_nama AS siapa FROM umum_ganti WHERE status <> 'ditolak' AND upper(nota_no) = ${notaNo.toUpperCase()} AND tanggal = ${tgl}::date AND nilai = ${nilai} UNION ALL SELECT oleh_nama FROM umum_kendaraan WHERE batal_pada IS NULL AND upper(nota_no) = ${notaNo.toUpperCase()} AND tanggal = ${tgl}::date AND nilai = ${nilai} LIMIT 1`, tx);
    return r ? tolak(409, `Nota ${notaNo} dengan tanggal dan jumlah yang sama sudah dicatat ${r.siapa}.`) : null;
}
export async function putusGanti(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), putus = teks(v.putusan, 10), buktiNo = teks(v.buktiNo, 60), ket = teks(v.ket, 300);
    if (!id || (putus !== "bayar" && putus !== "tolak")) return ASING;
    if (putus === "bayar" ? !buktiNo : !ket) return tolak(400, putus === "bayar" ? "Isi nomor bukti bayarnya." : "Tulis alasan tidak menggantinya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [g] = await tx.select().from(umumGanti).where(eq(umumGanti.id, id));
        if (!g) return TIADA;
        if (g.status !== "diajukan") return tolak(409, "Penggantian ini sudah diputuskan. Muat ulang layar.");
        if (g.karyawanId === a.karyawan?.id || g.olehId === a.id) return tolak(403, "Penggantian untuk Anda sendiri diputuskan orang Finance yang lain.");
        if (putus === "bayar" && g.mintaId) { const [b] = await tx.select({ status: umumBeli.status }).from(umumMinta).innerJoin(umumBeli, eq(umumBeli.id, umumMinta.beliId)).where(eq(umumMinta.id, g.mintaId)); if (b?.status !== "disetujui" && b?.status !== "datang") return tolak(409, "Pembeliannya sedang menunggu persetujuan ulang, jadi uangnya belum bisa diganti."); }
        await tx.update(umumGanti).set({ status: putus === "bayar" ? "dibayar" : "ditolak", buktiNo: putus === "bayar" ? buktiNo : "", putusKet: ket, putusNama: a.nama, putusPada: new Date() }).where(eq(umumGanti.id, id));
        await catat(tx, g.mintaId ?? g.catatId!, putus === "bayar" ? `Uang ${g.olehNama} diganti, ${rp(g.nilai)}, bukti ${buktiNo}` : `Uang ${g.olehNama} tidak diganti. ${ket}`, a);
        return { id };
    });
}
