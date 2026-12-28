/*
 * Tujuan: Aset yang dilacak satu per satu, serah terimanya, hitung aset, pelepasan, serta laporan rusak dan perbaikannya (owner Q497-Q509, Q524-Q534).
 *   Nilai buku dan penyusutan tetap di Accurate. Barang hilang atau rusak tidak memotong gaji siapa pun (Q501).
 * Caller: app/api/{umum,saya}, ./beli (asetBaru, serahkanTx), ./kendaraan. Uji: ./umum-pg.test.ts. Dependensi: ./aturan, ./dasar. Main Functions: asetBaru, simpanAset, serahkanTx, serahkan, jawabSerah, pasangBan, betulkanKm, ajukanLepas, putusLepas, bukaHitung, catatHitung, tutupHitung, laporRusak, langkahRusak.
 * Side Effects: tulis umum_aset, umum_pegang, umum_lepas, umum_hitung, umum_hitung_aset, umum_rusak, umum_berkas, umum_jejak; kirim_kendaraan (aktif saat kendaraannya dilepas).
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { kirimKendaraan, umumAset, umumHitung, umumHitungAset, umumKendaraan, umumLepas, umumPegang, umumRusak } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { CARA_LEPAS, HASIL_HITUNG, KELOMPOK_ASET, KONDISI, LANGKAH_RUSAK, MILIK, TERPAKAI, alurRusak, periksaKm, prioritas, type CaraLepas, type HasilHitung, type KelompokAset, type Kondisi, type LangkahRusak, type Milik, type TemuanHitung } from "./aturan";
import { HANYA_PETUGAS, catat, karyawanAktif, kunci, nomorBaru, siapkanBerkas, simpanBerkas, type AktorUmum } from "./dasar";

export type Aset = typeof umumAset.$inferSelect;
const uangAda = (v: unknown) => (v === null || v === undefined || v === "" ? null : typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e12 ? v : NaN);
const kmAda = (v: unknown) => (v === null || v === undefined || v === "" ? null : typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 5e6 ? v : NaN);
export const muatAset = async (tx: Pick<Tx, "select">, id: string): Promise<Aset | null> => (await tx.select().from(umumAset).where(eq(umumAset.id, id)))[0] ?? null;
/** Yang terakhir diterima. `id` kosong = di petugas umum. */
export const pemegang = async (tx: Pick<Tx, "execute">, asetId: string): Promise<{ id: string | null; nama: string } | null> => (await baris<{ id: string | null; nama: string }>(sql`SELECT p.ke_id AS id, coalesce(k.nama, '') AS nama FROM umum_pegang p LEFT JOIN hr.karyawan k ON k.id = p.ke_id WHERE p.aset_id = ${asetId}::uuid AND p.status = 'diterima' ORDER BY p.urut DESC LIMIT 1`, tx))[0] ?? null;
/** Banyaknya unit yang harus diterima sebelum permintaan `m` selesai: sebanyak yang dibeli, atau sebanyak yang diminta bila dipenuhi dari yang sudah ada. */
const butuh = sql`(CASE WHEN m.beli_id IS NULL THEN m.jumlah ELSE (SELECT count(*) FROM umum_aset s WHERE s.minta_id = m.id) END)`;
/** Kilometer catatan terdekat sebelum dan sesudah tanggal itu, dari semua catatan kendaraan dan serah terimanya. Catatan susulan (`samaHari` false) tidak dibandingkan dengan yang setanggal, karena urutan jamnya tidak diketahui. `kecuali` = catatan yang sedang dibetulkan; `jam` = saat ia dicatat, supaya dibandingkan juga dengan yang dicatat pada hari yang sama. */
export async function kmTerdekat(tx: Pick<Tx, "execute">, asetId: string, tgl: string, samaHari = true, kecuali: string | null = null, jam: string | null = null): Promise<{ sebelum: number | null; sesudah: number | null; akhir: number | null }> {
    const [r] = await baris<{ sebelum: number | null; sesudah: number | null; akhir: number | null }>(sql`WITH k AS (SELECT tanggal AS t, km, CASE WHEN (pada AT TIME ZONE 'Asia/Makassar')::date = tanggal THEN pada END AS p FROM umum_kendaraan WHERE aset_id = ${asetId}::uuid AND km IS NOT NULL AND batal_pada IS NULL AND id IS DISTINCT FROM ${kecuali}::uuid UNION ALL SELECT (pada AT TIME ZONE 'Asia/Makassar')::date, km, pada FROM umum_pegang WHERE aset_id = ${asetId}::uuid AND km IS NOT NULL AND status IN ('menunggu', 'diterima') AND id IS DISTINCT FROM ${kecuali}::uuid)
        SELECT max(km) FILTER (WHERE t < ${tgl}::date OR (t = ${tgl}::date AND (${samaHari} OR p < ${jam}::timestamptz))) AS sebelum, min(km) FILTER (WHERE t > ${tgl}::date OR (t = ${tgl}::date AND p > ${jam}::timestamptz)) AS sesudah, max(km) AS akhir FROM k`, tx);
    return r;
}
/** Yang boleh melaporkan dan mencatat aset ini selain petugas: pemegangnya, driver tetapnya, atau driver perjalanan yang memakainya hari itu (Q514). */
export async function pemakai(tx: Pick<Tx, "execute">, x: Pick<Aset, "id" | "kendaraanId">, a: AktorUmum, tgl: string): Promise<{ boleh: boolean; perjalananId: number | null }> {
    const pegang = a.karyawan ? (await pemegang(tx, x.id))?.id === a.karyawan.id : false;
    if (x.kendaraanId === null) return { boleh: pegang, perjalananId: null };
    const [r] = await baris<{ tetap: boolean; jalan: number | null }>(sql`SELECT coalesce(k.aktif AND k.driver_id = ${a.id}, false) AS tetap, (SELECT p.id::float8 FROM kirim_perjalanan p WHERE p.kendaraan_id = k.id AND p.driver_id = ${a.id} AND p.status <> 'dibatalkan' AND (p.tanggal = ${tgl}::date OR p.status = 'berangkat') ORDER BY p.status = 'berangkat' DESC, p.id DESC LIMIT 1) AS jalan FROM kirim_kendaraan k WHERE k.id = ${x.kendaraanId}`, tx);
    return { boleh: pegang || Boolean(r?.tetap) || (r?.jalan ?? null) !== null, perjalananId: r?.jalan ?? null };
}

// ---------------------------------------------------------------- data aset (Q497, Q502-Q504)
async function kodeBaru(tx: Tx): Promise<string> {
    const [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substr(kode, 5)::int), 0) + 1 AS n FROM umum_aset`, tx);
    return `AST-${String(n).padStart(4, "0")}`;
}
/** Dari pembelian yang datang. Merek dan nomor serinya dilengkapi petugas sesudahnya. */
export async function asetBaru(tx: Tx, x: { nama: string; kelompok: KelompokAset; harga: number; perolehan: string; pemasok: string; fakturNo: string; mintaId: string }, a: AktorUmum): Promise<string> {
    const id = crypto.randomUUID(), kode = await kodeBaru(tx), pada = new Date();
    await tx.insert(umumAset).values({ id, kode, ...x, milik: "sendiri", dibuatNama: a.nama, dibuatPada: pada, diubahPada: pada });
    await catat(tx, id, `${kode} ${x.nama} didaftarkan dari pembelian ${x.fakturNo}`, a);
    return id;
}
export async function simpanAset(v: Isian, f: BerkasMasuk | null, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), baru = v.baru === true, kelompok = teks(v.kelompok, 20) as KelompokAset, milik = teks(v.milik, 20) as Milik, kondisi = teks(v.kondisi, 20) as Kondisi, harga = uangAda(v.harga), kendaraanId = typeof v.kendaraanId === "number" && Number.isInteger(v.kendaraanId) ? v.kendaraanId : null, perolehan = v.perolehan ? tanggal(v.perolehan) : null, garansiSampai = v.garansiSampai ? tanggal(v.garansiSampai) : null;
    const isi = { nama: teks(v.nama, 120), kelompok, merek: teks(v.merek, 80), seri: teks(v.seri, 80), milik, pemilik: milik === "sendiri" ? "" : teks(v.pemilik, 100), lokasi: teks(v.lokasi, 60), kondisi, kelengkapan: teks(v.kelengkapan, 300), perolehan, harga, pemasok: teks(v.pemasok, 100), fakturNo: teks(v.fakturNo, 60), asetAccurate: teks(v.asetAccurate, 60), garansiSampai, ket: teks(v.ket, 600), kendaraanId };
    if (!id) return ASING;
    if (!isi.nama) return tolak(400, "Isi nama asetnya.");
    if (!Object.hasOwn(KELOMPOK_ASET, kelompok) || !Object.hasOwn(MILIK, milik)) return tolak(400, "Pilih kelompok dan pemiliknya.");
    if (!TERPAKAI.includes(kondisi) && kondisi !== "rusak") return tolak(400, "Pilih kondisinya. Aset hilang atau dilepas diajukan lewat Lepas aset.");
    if (milik !== "sendiri" && !isi.pemilik) return tolak(400, "Isi siapa pemiliknya.");
    if (Number.isNaN(harga) || perolehan === "" || garansiSampai === "") return tolak(400, Number.isNaN(harga) ? "Harga harus angka bulat, atau kosong." : "Tanggalnya belum benar.");
    if (perolehan && perolehan > hariIni) return tolak(400, "Tanggal diperoleh tidak boleh sesudah hari ini.");
    if ((kelompok === "kendaraan") !== (kendaraanId !== null)) return tolak(400, kelompok === "kendaraan" ? "Pilih kendaraannya dari daftar Pengiriman, supaya kesiapannya ikut terbaca di sana." : "Hanya kelompok Kendaraan yang dihubungkan ke daftar Pengiriman.");
    const berkas = await siapkanBerkas(f);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const ada = await muatAset(tx, id);
        if (ada && !berkas && isiSama(ada, isi)) return { id, kode: ada.kode };
        if (baru ? Boolean(ada) : !ada) return baru ? SUDAH_ADA : TIADA;
        if (ada && ada.diubahPada.toISOString() !== teks(v.versi, 40)) return BERUBAH;
        if (ada && !TERPAKAI.includes(ada.kondisi) && ada.kondisi !== "rusak") return tolak(409, `Aset ini sudah tercatat ${KONDISI[ada.kondisi].toLowerCase()}.`);
        if (ada && ada.kelompok !== kelompok && (ada.kelompok === "kendaraan" || ada.kelompok === "ban")) return tolak(409, "Kendaraan dan ban tidak bisa diganti kelompoknya, karena catatannya mengikuti.");
        if (isi.seri) { const [k] = await tx.select({ kode: umumAset.kode }).from(umumAset).where(and(sql`upper(${umumAset.seri}) = ${isi.seri.toUpperCase()}`, ne(umumAset.id, id))); if (k) return tolak(409, `Nomor seri ${isi.seri} sudah dipakai ${k.kode}.`); }
        if (kendaraanId !== null) {
            const [k] = await tx.select({ id: kirimKendaraan.id }).from(kirimKendaraan).where(eq(kirimKendaraan.id, kendaraanId)), [d] = await tx.select({ kode: umumAset.kode }).from(umumAset).where(and(eq(umumAset.kendaraanId, kendaraanId), ne(umumAset.id, id)));
            if (!k) return BERUBAH;
            if (d) return tolak(409, `Kendaraan itu sudah terdaftar sebagai ${d.kode}.`);
        }
        const kode = ada?.kode ?? (await kodeBaru(tx)), pada = new Date(), fotoId = await simpanBerkas(tx, berkas, a);
        if (ada) {
            await tx.update(umumAset).set({ ...isi, ...(fotoId ? { fotoId } : {}), diubahPada: pada }).where(eq(umumAset.id, id));
            const beda = (Object.keys(isi) as (keyof typeof isi)[]).filter((k) => !isiSama(ada, { [k]: isi[k] }));
            await catat(tx, id, beda.includes("kondisi") ? `Kondisi diubah menjadi ${KONDISI[kondisi].toLowerCase()}` : "Data aset diubah", a, Object.fromEntries(beda.map((k) => [k, [ada[k], isi[k]]])));
        } else {
            await tx.insert(umumAset).values({ id, kode, ...isi, fotoId, dibuatNama: a.nama, dibuatPada: pada, diubahPada: pada });
            await catat(tx, id, `${kode} ${isi.nama} didaftarkan`, a);
        }
        return { id, kode };
    });
}

// ---------------------------------------------------------------- serah terima (Q498, Q499, Q512)
export async function serahkanTx(tx: Tx, v: { id: string; asetId: string; keId: string | null; ket: string; kondisi?: Kondisi; kelengkapan?: string; lokasi?: string; km?: number | null; bbm?: string; kembali?: string | null; fotoId?: string | null; mintaId?: string }, a: AktorUmum, hariIni: string): Promise<{ id: string } | Tolak> {
    const x = await muatAset(tx, v.asetId), dari = x ? await pemegang(tx, x.id) : null;
    if (!x) return TIADA;
    if (!TERPAKAI.includes(x.kondisi) && v.keId) return tolak(409, `${x.kode} tercatat ${KONDISI[x.kondisi].toLowerCase()}, jadi belum bisa diserahkan.`);
    if (x.kondisi === "hilang" || x.kondisi === "dilepas") return tolak(409, `${x.kode} sudah tercatat ${KONDISI[x.kondisi].toLowerCase()}.`);
    if (x.indukId) return tolak(409, `${x.kode} terpasang di kendaraan. Lepas dulu dari kendaraannya.`);
    if ((dari?.id ?? null) === v.keId) return tolak(409, v.keId ? `${x.kode} sudah dipegang orang itu.` : `${x.kode} sudah ada di petugas umum.`);
    const [tunggu] = await tx.select({ id: umumPegang.id }).from(umumPegang).where(and(eq(umumPegang.asetId, x.id), eq(umumPegang.status, "menunggu"))), [lepas] = await tx.select({ id: umumLepas.id }).from(umumLepas).where(and(eq(umumLepas.asetId, x.id), inArray(umumLepas.status, ["menunggu", "disetujui"])));
    if (tunggu) return tolak(409, `Serah terima ${x.kode} yang sebelumnya belum dijawab.`);
    if (lepas) return tolak(409, `${x.kode} sedang diajukan untuk dilepas.`);
    const orang = v.keId ? await karyawanAktif(tx, v.keId, hariIni) : null;
    if (v.keId && !orang) return tolak(409, "Karyawan itu tidak ditemukan atau sudah tidak bekerja.");
    if (orang && !orang.userId) return tolak(409, `${orang.nama} belum punya akun aplikasi, jadi belum bisa menekan Terima. Hubungkan akunnya di menu Karyawan.`);
    if (v.km !== null && v.km !== undefined) { const k = await kmTerdekat(tx, x.id, hariIni), salah = periksaKm(v.km, k.sebelum, null); if (salah) return tolak(409, salah); }
    // Unit dari satu permintaan yang diserahkan belakangan, diserahkan ulang sesudah ditolak, atau menggantikan unit sejenis yang ditolak, tetap menutup permintaannya.
    const [m] = v.mintaId || !v.keId ? [] : await baris<{ id: string }>(sql`SELECT m.id FROM umum_minta m WHERE m.jenis = 'aset' AND m.status = 'diserahkan' AND m.karyawan_id = ${v.keId}::uuid 
        AND (m.id IN (SELECT minta_id FROM umum_aset WHERE id = ${x.id}::uuid UNION ALL SELECT minta_id FROM umum_pegang WHERE aset_id = ${x.id}::uuid) OR (EXISTS (SELECT 1 FROM umum_pegang g JOIN umum_aset s ON s.id = g.aset_id WHERE g.minta_id = m.id AND g.status IN ('ditolak', 'batal') AND s.kelompok = ${x.kelompok})
            AND (SELECT count(DISTINCT g.aset_id) FROM umum_pegang g WHERE g.minta_id = m.id AND g.status IN ('menunggu', 'diterima')) < ${butuh})) ORDER BY m.id IN (SELECT minta_id FROM umum_aset WHERE id = ${x.id}::uuid UNION ALL SELECT minta_id FROM umum_pegang WHERE aset_id = ${x.id}::uuid) DESC, m.pada LIMIT 1`, tx);
    // Kembali ke petugas umum: yang mencatatnya petugas itu sendiri, jadi langsung diterima.
    const pada = new Date(), langsung = !v.keId;
    await tx.insert(umumPegang).values({ id: v.id, asetId: x.id, dariId: dari?.id ?? null, keId: v.keId, kondisi: v.kondisi ?? x.kondisi, kelengkapan: v.kelengkapan ?? x.kelengkapan, ket: v.ket, lokasi: v.lokasi ?? "", km: v.km ?? null, bbm: v.bbm ?? "", fotoId: v.fotoId ?? null, kembali: v.kembali ?? null, mintaId: v.mintaId ?? m?.id ?? null, status: langsung ? "diterima" : "menunggu", olehId: a.id, olehNama: a.nama, pada, ...(langsung ? { diterimaNama: a.nama, diterimaPada: pada } : {}) });
    if (langsung) await tx.update(umumAset).set({ kondisi: v.kondisi ?? x.kondisi, ...(v.lokasi ? { lokasi: v.lokasi } : {}), diubahPada: pada }).where(eq(umumAset.id, x.id));
    await catat(tx, x.id, langsung ? `Dikembalikan${dari?.nama ? ` oleh ${dari.nama}` : ""}, kondisi ${KONDISI[v.kondisi ?? x.kondisi].toLowerCase()}${v.ket ? `. ${v.ket}` : ""}` : `Diserahkan ke ${orang!.nama}, menunggu diterima`, a);
    return { id: v.id };
}
export async function serahkan(v: Isian, f: BerkasMasuk | null, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), asetId = idSah(v.asetId), keId = v.keId ? idSah(v.keId) : null, kondisi = teks(v.kondisi, 20) as Kondisi, km = kmAda(v.km), kembali = v.kembali ? tanggal(v.kembali) : null;
    if (!id || !asetId || keId === "") return ASING;
    if (!TERPAKAI.includes(kondisi) && kondisi !== "rusak") return tolak(400, "Pilih kondisi barangnya saat diserahkan.");
    if (keId && kondisi === "rusak") return tolak(400, "Barang rusak tidak diserahkan untuk dipakai. Laporkan rusaknya dulu.");
    if (Number.isNaN(km)) return tolak(400, "Kilometer harus angka bulat.");
    if (kembali === "" || (kembali && kembali < hariIni)) return tolak(400, "Tanggal kembalinya paling cepat hari ini.");
    const berkas = await siapkanBerkas(f);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumPegang).where(eq(umumPegang.id, id)), x = await muatAset(tx, asetId);
        if (ada) return isiSama(ada, { asetId, keId, kondisi, km, kembali, ket: teks(v.ket, 300) }) ? { id } : SUDAH_ADA;
        if (x?.kelompok === "kendaraan" && km === null) return tolak(400, "Isi kilometer kendaraannya saat diserahkan.");
        return serahkanTx(tx, { id, asetId, keId, ket: teks(v.ket, 300), kondisi, kelengkapan: teks(v.kelengkapan, 300), lokasi: teks(v.lokasi, 60), km, bbm: teks(v.bbm, 40), kembali, fotoId: await simpanBerkas(tx, berkas, a) }, a, hariIni);
    });
}
/** `terima` dan `tolak` oleh penerimanya; `batal` oleh petugas. */
export async function jawabSerah(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), jawab = teks(v.jawab, 10), ket = teks(v.ket, 300);
    if (!id || !["terima", "tolak", "batal"].includes(jawab)) return ASING;
    if (jawab !== "terima" && !ket) return tolak(400, jawab === "tolak" ? "Tulis yang tidak sesuai." : "Tulis alasan pembatalannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [p] = await tx.select().from(umumPegang).where(eq(umumPegang.id, id)), milik = Boolean(p && a.karyawan && p.keId === a.karyawan.id);
        if (!p || (!milik && !a.hak.kelola)) return TIADA;
        if (jawab === "batal" ? !a.hak.kelola : !milik) return jawab === "batal" ? HANYA_PETUGAS : tolak(403, "Yang menekan ini penerimanya sendiri.");
        if (p.status !== "menunggu") return tolak(409, "Serah terima ini sudah dijawab. Muat ulang layar.");
        const x = (await muatAset(tx, p.asetId))!, pada = new Date(), status = jawab === "terima" ? "diterima" as const : jawab === "tolak" ? "ditolak" as const : "batal" as const;
        await tx.update(umumPegang).set({ status, diterimaNama: a.karyawan?.nama ?? a.nama, diterimaPada: pada, jawab: ket }).where(eq(umumPegang.id, id));
        // Yang dilaporkan rusak selagi menunggu diterima tetap tercatat rusak.
        if (status === "diterima") await tx.update(umumAset).set({ kondisi: TERPAKAI.includes(x.kondisi) ? p.kondisi : x.kondisi, ...(p.lokasi ? { lokasi: p.lokasi } : {}), diubahPada: pada }).where(eq(umumAset.id, p.asetId));
        // Permintaan aset selesai begitu semua unitnya diterima, tanpa ditekan sekali lagi.
        if (status === "diterima" && p.mintaId) {
            const [m] = await baris<{ id: string }>(sql`UPDATE umum_minta m SET status = 'selesai', tutup_nama = ${a.karyawan?.nama ?? a.nama}, tutup_pada = ${pada.toISOString()}::timestamptz WHERE m.id = ${p.mintaId}::uuid AND m.status = 'diserahkan' AND (SELECT count(DISTINCT g.aset_id) FROM umum_pegang g WHERE g.minta_id = m.id AND g.status = 'diterima') >= ${butuh} RETURNING m.id`, tx);
            if (m) await catat(tx, m.id, "Diterima pemohon", a);
        }
        await catat(tx, p.asetId, `${{ diterima: `Diterima ${a.karyawan?.nama ?? a.nama}`, ditolak: `${a.karyawan?.nama ?? a.nama} tidak menerima`, batal: "Penyerahan dibatalkan" }[status]}${ket ? `. ${ket}` : ""}`, a);
        return { id };
    });
}
/** Ban dipasang atau dilepas dari kendaraan; kilometernya dihitung dari selisihnya (Q530). */
export async function pasangBan(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const asetId = idSah(v.asetId), indukId = v.indukId ? idSah(v.indukId) : null, km = kmAda(v.km), ket = teks(v.ket, 200);
    if (!asetId || indukId === "") return ASING;
    if (km === null || Number.isNaN(km)) return tolak(400, "Isi kilometer kendaraannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const x = await muatAset(tx, asetId), induk = await muatAset(tx, indukId ?? x?.indukId ?? asetId);
        if (!x || x.kelompok !== "ban") return TIADA;
        if (indukId ? x.indukId !== null : x.indukId === null) return tolak(409, indukId ? `${x.kode} masih terpasang di kendaraan lain. Lepas dulu.` : `${x.kode} tidak sedang terpasang.`);
        if (indukId && (induk?.kelompok !== "kendaraan" || !TERPAKAI.includes(x.kondisi) || induk.kondisi === "hilang" || induk.kondisi === "dilepas")) return tolak(409, induk?.kelompok !== "kendaraan" ? "Pilih kendaraan yang dipasangi." : `${x.kode} atau kendaraannya tidak bisa dipakai.`);
        if (indukId && (await pemegang(tx, x.id))?.id) return tolak(409, `${x.kode} masih dipegang karyawan. Catat pengembaliannya dulu.`);
        if (!indukId && km < x.kmPasang!) return tolak(409, `Kilometernya lebih kecil dari saat dipasang (${x.kmPasang!.toLocaleString("id-ID")}).`);
        const pakai = indukId ? 0 : km - x.kmPasang!;
        await tx.update(umumAset).set({ indukId, kmPasang: indukId ? km : null, kmTotal: x.kmTotal + pakai, diubahPada: new Date() }).where(eq(umumAset.id, asetId));
        const kalimat = indukId ? `dipasang di ${induk!.nama} (${induk!.kode}) pada km ${km.toLocaleString("id-ID")}` : `dilepas dari ${induk!.nama} (${induk!.kode}) sesudah ${pakai.toLocaleString("id-ID")} km`;
        await catat(tx, asetId, `${kalimat[0].toUpperCase()}${kalimat.slice(1)}${ket ? `. ${ket}` : ""}`, a);
        await catat(tx, induk!.id, `Ban ${x.kode} ${kalimat.replace(/ (di|dari) .*?\)/, "")}${ket ? `. ${ket}` : ""}`, a);
        return { id: asetId };
    });
}

/** Salah ketik kilometer dibetulkan petugas; angka lamanya tetap di riwayat. Tanpa ini satu angka yang terlalu besar menolak semua catatan sesudahnya. `untuk` = catatan kendaraan, serah terima, ban yang terpasang, atau jarak tempuh ban yang sudah dilepas. */
export async function betulkanKm(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), untuk = teks(v.untuk, 10), km = kmAda(v.km), ket = teks(v.ket, 300), angka = (n: number) => n.toLocaleString("id-ID");
    if (!id || !["catat", "serah", "ban", "tempuh"].includes(untuk)) return ASING;
    if (km === null || Number.isNaN(km)) return tolak(400, "Isi kilometer yang benar.");
    if (!ket) return tolak(400, "Tulis alasan membetulkannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        if (untuk === "ban" || untuk === "tempuh") {
            const x = await muatAset(tx, id), akhir = x?.indukId ? (await kmTerdekat(tx, x.indukId, "9999-12-31")).akhir : null;
            if (!x || x.kelompok !== "ban") return TIADA;
            if ((x.kmPasang === null) !== (untuk === "tempuh")) return BERUBAH;
            if (x.kmPasang === null) {
                if (x.kmTotal === km) return { id };
                await tx.update(umumAset).set({ kmTotal: km, diubahPada: new Date() }).where(eq(umumAset.id, id));
                await catat(tx, id, `Jarak tempuhnya dibetulkan dari ${angka(x.kmTotal)} km menjadi ${angka(km)} km. ${ket}`, a);
                return { id };
            }
            if (x.kmPasang === km) return { id };
            if (akhir !== null && km > akhir) return tolak(409, `Kilometernya lebih besar dari catatan terakhir kendaraannya (${angka(akhir)}).`);
            await tx.update(umumAset).set({ kmPasang: km, diubahPada: new Date() }).where(eq(umumAset.id, id));
            await catat(tx, id, `Kilometer saat dipasang dibetulkan dari ${angka(x.kmPasang)} menjadi ${angka(km)}. ${ket}`, a);
            return { id };
        }
        const [c] = untuk === "catat" ? await tx.select({ asetId: umumKendaraan.asetId, km: umumKendaraan.km, tanggal: umumKendaraan.tanggal, jam: sql<string | null>`CASE WHEN (${umumKendaraan.pada} AT TIME ZONE 'Asia/Makassar')::date = ${umumKendaraan.tanggal} THEN ${umumKendaraan.pada}::text END`, batal: sql<boolean>`${umumKendaraan.batalPada} IS NOT NULL` }).from(umumKendaraan).where(eq(umumKendaraan.id, id))
            : await tx.select({ asetId: umumPegang.asetId, km: umumPegang.km, tanggal: sql<string>`to_char(${umumPegang.pada} AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD')`, jam: sql<string | null>`${umumPegang.pada}::text`, batal: sql<boolean>`${umumPegang.status} IN ('ditolak', 'batal')` }).from(umumPegang).where(eq(umumPegang.id, id));
        if (!c || c.km === null) return TIADA;
        if (c.km === km) return { id };
        if (c.batal) return BERUBAH;
        const dekat = await kmTerdekat(tx, c.asetId, c.tanggal, false, id, c.jam), salah = periksaKm(km, dekat.sebelum, dekat.sesudah);
        if (salah) return tolak(409, salah);
        await (untuk === "catat" ? tx.update(umumKendaraan).set({ km }).where(eq(umumKendaraan.id, id)) : tx.update(umumPegang).set({ km }).where(eq(umumPegang.id, id)));
        await catat(tx, c.asetId, `Kilometer ${untuk === "catat" ? "catatan" : "serah terima"} ${c.tanggal.split("-").reverse().join("/")} dibetulkan dari ${angka(c.km)} menjadi ${angka(km)}. ${ket}`, a);
        return { id };
    });
}

// ---------------------------------------------------------------- dilepas atau hilang (Q501, Q509)
export async function ajukanLepas(v: Isian, f: BerkasMasuk | null, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), asetId = idSah(v.asetId), cara = teks(v.cara, 10) as CaraLepas, alasan = teks(v.alasan, 1000), taksiran = uangAda(v.taksiran);
    if (!id || !asetId || !Object.hasOwn(CARA_LEPAS, cara)) return id && asetId ? tolak(400, "Pilih caranya.") : ASING;
    if (!alasan) return tolak(400, cara === "hilang" ? "Tulis kapan terakhir terlihat dan kronologinya." : "Tulis alasan melepasnya.");
    if (Number.isNaN(taksiran)) return tolak(400, "Perkiraan nilai harus angka bulat, atau kosong.");
    const berkas = await siapkanBerkas(f);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumLepas).where(eq(umumLepas.id, id)), x = await muatAset(tx, asetId);
        if (ada) return ada.asetId === asetId && isiSama(ada, { cara, alasan }) ? { id } : SUDAH_ADA;
        if (!x) return TIADA;
        if (x.kondisi === "hilang" || x.kondisi === "dilepas") return tolak(409, `${x.kode} sudah tercatat ${KONDISI[x.kondisi].toLowerCase()}.`);
        if (cara === "kembali" ? x.milik === "sendiri" : x.milik !== "sendiri" && cara !== "hilang") return tolak(409, x.milik === "sendiri" ? "Aset milik perusahaan tidak dikembalikan ke pihak lain." : `Aset ini milik ${x.pemilik}, jadi hanya bisa dikembalikan atau dinyatakan hilang.`);
        const [jalan] = await tx.select({ id: umumLepas.id }).from(umumLepas).where(and(eq(umumLepas.asetId, asetId), inArray(umumLepas.status, ["menunggu", "disetujui"]))), [tunggu] = await tx.select({ id: umumPegang.id }).from(umumPegang).where(and(eq(umumPegang.asetId, asetId), eq(umumPegang.status, "menunggu")));
        if (jalan || tunggu) return tolak(409, jalan ? `${x.kode} sudah diajukan untuk dilepas.` : `Serah terima ${x.kode} belum dijawab.`);
        await tx.insert(umumLepas).values({ id, asetId, cara, alasan, taksiran, fotoId: await simpanBerkas(tx, berkas, a), olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, asetId, `Diajukan: ${CARA_LEPAS[cara].toLowerCase()}. ${alasan}`, a);
        return { id };
    });
}
/** `setuju`/`tolak` = yang berwenang untuk nilai besar; `batal` dan `selesai` = petugas umum. */
export async function putusLepas(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), putusan = teks(v.putusan, 10), ket = teks(v.ket, 600), nilai = uangAda(v.nilai), dokumen = teks(v.dokumen, 100);
    if (!id || !["setuju", "tolak", "batal", "selesai"].includes(putusan)) return ASING;
    if ((putusan === "tolak" || putusan === "batal") && !ket) return tolak(400, "Tulis alasannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [l] = await tx.select().from(umumLepas).where(eq(umumLepas.id, id)), x = l ? await muatAset(tx, l.asetId) : null, pada = new Date();
        if (!l || !x) return TIADA;
        if (putusan === "setuju" || putusan === "tolak" ? !a.hak.atas : !a.hak.kelola) return tolak(403, putusan === "batal" || putusan === "selesai" ? "Langkah ini dikerjakan petugas umum." : "Pelepasan aset diputuskan yang berwenang untuk nilai besar.");
        if (l.status !== (putusan === "selesai" ? "disetujui" : "menunggu") && !(putusan === "batal" && l.status === "disetujui")) return tolak(409, "Pengajuan ini sudah berubah. Muat ulang layar.");
        if (putusan === "setuju" && l.olehId === a.id && !ket) return tolak(400, "Anda yang mengajukan ini. Tulis alasannya.");
        if (putusan === "selesai") {
            if (l.cara === "jual" && !nilai) return tolak(400, "Isi hasil penjualannya.");
            if (Number.isNaN(nilai) || (l.cara !== "hilang" && !dokumen)) return tolak(400, Number.isNaN(nilai) ? "Nilai harus angka bulat." : "Isi nomor bukti atau berita acaranya.");
            if (l.cara !== "hilang" && (await pemegang(tx, x.id))?.id) return tolak(409, `${x.kode} masih dipegang karyawan. Catat pengembaliannya dulu.`);
            const [ban] = await tx.select({ kode: umumAset.kode }).from(umumAset).where(eq(umumAset.indukId, x.id));
            if (ban || x.indukId) return tolak(409, ban ? `Ban ${ban.kode} masih terpasang di kendaraan ini. Lepas dulu.` : `${x.kode} masih terpasang di kendaraan. Lepas dulu.`);
            await tx.update(umumLepas).set({ status: "selesai", nilai, dokumen, selesaiNama: a.nama, selesaiPada: pada }).where(eq(umumLepas.id, id));
            await tx.update(umumAset).set({ kondisi: l.cara === "hilang" ? "hilang" : "dilepas", diubahPada: pada }).where(eq(umumAset.id, x.id));
            if (x.kendaraanId !== null) await tx.update(kirimKendaraan).set({ aktif: false }).where(eq(kirimKendaraan.id, x.kendaraanId));
        } else await tx.update(umumLepas).set({ status: putusan === "setuju" ? "disetujui" : putusan === "tolak" ? "ditolak" : "batal", putusId: a.id, putusNama: a.nama, putusPada: pada, putusKet: ket }).where(eq(umumLepas.id, id));
        await catat(tx, x.id, `${{ setuju: "Pelepasan disetujui", tolak: "Pelepasan tidak disetujui", batal: "Pelepasan dibatalkan", selesai: `${CARA_LEPAS[l.cara]}${nilai ? `, Rp ${nilai.toLocaleString("id-ID")}` : ""}${dokumen ? `, bukti ${dokumen}` : ""}` }[putusan as "setuju"]}${ket ? `. ${ket}` : ""}`, a);
        return { id };
    });
}

// ---------------------------------------------------------------- hitung aset (Q500)
export async function bukaHitung(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), judul = teks(v.judul, 100), lokasi = teks(v.lokasi, 60);
    if (!id) return ASING;
    if (!judul) return tolak(400, "Isi nama hitungannya, misalnya Hitung aset Januari.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumHitung).where(eq(umumHitung.id, id)), [buka] = await tx.select({ judul: umumHitung.judul }).from(umumHitung).where(and(sql`${umumHitung.ditutupPada} IS NULL`, sql`(${umumHitung.lokasi} = '' OR ${lokasi} = '' OR ${umumHitung.lokasi} = ${lokasi})`));
        if (ada) return isiSama(ada, { judul, lokasi }) ? { id } : SUDAH_ADA;
        if (buka) return tolak(409, `${buka.judul} untuk tempat yang sama belum ditutup.`);
        await tx.insert(umumHitung).values({ id, judul, lokasi, olehNama: a.nama, pada: new Date() });
        const r = await baris<{ id: string }>(sql`INSERT INTO umum_hitung_aset (hitung_id, aset_id, lokasi, pegang_id) SELECT ${id}::uuid, s.id, s.lokasi, (SELECT p.ke_id FROM umum_pegang p WHERE p.aset_id = s.id AND p.status = 'diterima' ORDER BY p.urut DESC LIMIT 1) FROM umum_aset s WHERE s.kondisi NOT IN ('hilang', 'dilepas') AND (${lokasi} = '' OR s.lokasi = ${lokasi}) RETURNING aset_id AS id`, tx);
        return r.length ? { id, jumlah: r.length } : tolak(409, lokasi ? `Belum ada aset yang tercatat di ${lokasi}.` : "Belum ada aset yang didaftarkan.");
    });
}
export async function catatHitung(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const hitungId = idSah(v.hitungId), asetId = idSah(v.asetId), hasil = teks(v.hasil, 10) as HasilHitung, ket = teks(v.ket, 300), temuan = v.temuan as Isian | undefined;
    if (!hitungId || (!temuan && (!asetId || !Object.hasOwn(HASIL_HITUNG, hasil)))) return ASING;
    if (!temuan && hasil !== "ada" && !ket) return tolak(400, "Tulis keterangannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [h] = await tx.select().from(umumHitung).where(eq(umumHitung.id, hitungId));
        if (!h) return TIADA;
        if (h.ditutupPada) return tolak(409, "Hitungan ini sudah ditutup.");
        if (temuan) {
            const isi: TemuanHitung = { nama: teks(temuan.nama, 120), lokasi: teks(temuan.lokasi, 60), ket: teks(temuan.ket, 300), oleh: a.nama };
            if (!isi.nama || !isi.lokasi) return tolak(400, "Isi nama barang dan tempat ditemukannya.");
            if (h.temuan.length >= 500) return tolak(409, "Terlalu banyak barang tidak terdaftar. Daftarkan sebagian dulu.");
            if (!h.temuan.some((t) => t.nama === isi.nama && t.lokasi === isi.lokasi && t.ket === isi.ket)) await tx.update(umumHitung).set({ temuan: [...h.temuan, isi] }).where(eq(umumHitung.id, hitungId));
            return { id: hitungId };
        }
        const r = await tx.update(umumHitungAset).set({ hasil, ket, olehNama: a.nama, pada: new Date() }).where(and(eq(umumHitungAset.hitungId, hitungId), eq(umumHitungAset.asetId, asetId))).returning({ id: umumHitungAset.asetId });
        return r.length ? { id: hitungId } : tolak(409, "Aset itu tidak termasuk hitungan ini. Catat sebagai barang tidak terdaftar bila memang ditemukan di sini.");
    });
}
/** Menutup hitungan tidak mengubah data aset; tindak lanjutnya dikerjakan satu per satu di asetnya. */
export async function tutupHitung(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id);
    if (!id) return ASING;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [h] = await tx.select().from(umumHitung).where(eq(umumHitung.id, id));
        if (!h) return TIADA;
        if (h.ditutupPada) return { id };
        const r = await baris<{ asetId: string; hasil: HasilHitung | null; ket: string }>(sql`SELECT aset_id AS "asetId", hasil, ket FROM umum_hitung_aset WHERE hitung_id = ${id}::uuid`, tx), belum = r.filter((x) => !x.hasil).length;
        if (belum) return tolak(409, `${belum} aset belum dihitung. Yang tidak ditemukan dipilih Tidak ditemukan.`);
        await tx.update(umumHitung).set({ ditutupNama: a.nama, ditutupPada: new Date() }).where(eq(umumHitung.id, id));
        for (const x of r) await catat(tx, x.asetId, `${h.judul}: ${HASIL_HITUNG[x.hasil!].toLowerCase()}${x.ket ? `. ${x.ket}` : ""}`, a);
        return { id };
    });
}

// ---------------------------------------------------------------- laporan rusak (Q524-Q534)
export async function laporRusak(v: Isian, f: BerkasMasuk | null, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), asetId = idSah(v.asetId) || null, isi = { asetId, lokasi: teks(v.lokasi, 100), gejala: teks(v.gejala, 1000), bahaya: v.bahaya === true, berhenti: v.berhenti === true, cadangan: v.cadangan === true };
    if (!id) return ASING;
    if (!a.hak.kelola && !a.karyawan) return tolak(403, "Akun Anda belum dihubungkan ke data karyawan. Hubungi HRD.");
    if (!isi.gejala) return tolak(400, "Tulis apa yang rusak dan bagaimana keadaannya.");
    if (!asetId && !isi.lokasi) return tolak(400, "Pilih barangnya, atau tulis tempatnya.");
    const berkas = await siapkanBerkas(f);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumRusak).where(eq(umumRusak.id, id)), x = asetId ? await muatAset(tx, asetId) : null;
        if (ada) return ada.olehId === a.id && isiSama(ada, isi) ? { id, nomor: ada.nomor } : SUDAH_ADA;
        if (asetId && (!x || (!a.hak.kelola && !(await pemakai(tx, x, a, hariIni)).boleh))) return TIADA;
        if (x && (x.kondisi === "hilang" || x.kondisi === "dilepas")) return tolak(409, `${x.kode} sudah tercatat ${KONDISI[x.kondisi].toLowerCase()}.`);
        const [buka] = asetId ? await tx.select({ nomor: umumRusak.nomor }).from(umumRusak).where(and(eq(umumRusak.asetId, asetId), inArray(umumRusak.status, ["dilapor", "ditangani"]))) : [];
        if (buka) return tolak(409, `${x!.kode} sudah dilaporkan di ${buka.nomor}. Tambahkan keterangannya di sana.`);
        const r = await rusakBaru(tx, id, isi, await simpanBerkas(tx, berkas, a), a, hariIni);
        if (x && isi.berhenti && TERPAKAI.includes(x.kondisi)) await tx.update(umumAset).set({ kondisi: "rusak", diubahPada: new Date() }).where(eq(umumAset.id, x.id));
        if (x) await catat(tx, x.id, `Dilaporkan rusak (${r.nomor}): ${isi.gejala}`, a);
        return { id, ...r };
    });
}
/** Satu laporan baru beserta nomornya. Dipakai laporan karyawan dan pemeriksaan tempat (./tempat). Dipanggil di bawah `kunci`. */
export async function rusakBaru(tx: Tx, id: string, isi: Pick<typeof umumRusak.$inferInsert, "asetId" | "lokasi"> & { gejala: string; bahaya: boolean; berhenti: boolean; cadangan: boolean }, fotoId: string | null, a: AktorUmum, hariIni: string) {
    const nomor = await nomorBaru(tx, "umum_rusak", hariIni), p = prioritas(isi);
    await tx.insert(umumRusak).values({ id, nomor, ...isi, fotoId, karyawanId: a.karyawan?.id ?? null, olehId: a.id, olehNama: a.karyawan?.nama ?? a.nama, pada: new Date() });
    await catat(tx, id, `Dilaporkan: ${isi.gejala}`, a, { prioritas: p });
    return { nomor, prioritas: p };
}
export async function langkahRusak(v: Isian, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = teks(v.langkah, 10) as LangkahRusak | "catat", ket = teks(v.ket, 1000), pelaksana = teks(v.pelaksana, 100), janji = v.janji ? tanggal(v.janji) : null, sebab = teks(v.sebab, 600), tindakan = teks(v.tindakan, 1000), garansiSampai = v.garansiSampai ? tanggal(v.garansiSampai) : null, kondisi = teks(v.kondisi, 20) as Kondisi;
    if (!id || (langkah !== "catat" && !Object.hasOwn(LANGKAH_RUSAK, langkah))) return ASING;
    if (janji === "" || garansiSampai === "") return tolak(400, "Tanggalnya belum benar.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(umumRusak).where(eq(umumRusak.id, id)), pelapor = Boolean(r && (r.olehId === a.id || (r.karyawanId && r.karyawanId === a.karyawan?.id))), x = r?.asetId ? await muatAset(tx, r.asetId) : null, pada = new Date();
        if (!r || (!pelapor && !a.hak.kelola)) return TIADA;
        if (langkah === "catat") {
            if (!ket) return tolak(400, "Tulis catatannya.");
            if (r.status === "ditutup" || r.status === "batal") return tolak(409, "Laporan ini sudah ditutup.");
            await catat(tx, id, ket, a); return { id };
        }
        const salah = alurRusak(r.status, langkah, { pelapor, kelola: a.hak.kelola }, ket);
        if (salah) return tolak(409, salah);
        if (langkah === "tangani" && !pelaksana) return tolak(400, "Isi siapa yang mengerjakan, misalnya petugas sendiri atau nama bengkel.");
        if (langkah === "selesai") {
            if (!sebab || !tindakan) return tolak(400, "Isi penyebab dan yang dikerjakan.");
            if (x && !TERPAKAI.includes(kondisi) && kondisi !== "rusak") return tolak(400, "Pilih kondisi barangnya sesudah diperbaiki.");
            const [b] = await baris<{ nomor: string }>(sql`SELECT m.nomor FROM umum_minta m WHERE m.rusak_id = ${id}::uuid AND m.status IN ('diajukan', 'dibeli') LIMIT 1`, tx);
            if (b) return tolak(409, `${b.nomor} untuk perbaikan ini belum selesai. Catat kedatangannya atau batalkan dulu, supaya biayanya lengkap.`);
        }
        const LAIN = { tangani: { pelaksana, picId: a.id, picNama: a.nama, janji }, selesai: { sebab, tindakan, garansiSampai, selesaiPada: pada }, setuju: { ditutupNama: a.nama, ditutupPada: pada, tutupKet: ket }, ulang: { selesaiPada: null, garansiSampai: null, janji: null }, batal: { ditutupNama: a.nama, ditutupPada: pada, tutupKet: ket } }[langkah];
        await tx.update(umumRusak).set({ status: LANGKAH_RUSAK[langkah].ke, ...LAIN }).where(eq(umumRusak.id, id));
        // Kondisinya mengikuti hasil perbaikan; dibatalkan = kembali bisa dipakai hanya bila petugas menyatakannya di data aset.
        if (x && (langkah === "selesai" || langkah === "ulang") && x.kondisi !== "hilang" && x.kondisi !== "dilepas") await tx.update(umumAset).set({ kondisi: langkah === "ulang" ? (r.berhenti ? "rusak" : x.kondisi) : kondisi, diubahPada: pada }).where(eq(umumAset.id, x.id));
        const kalimat = { tangani: `Ditangani ${pelaksana}${janji ? `, diperkirakan selesai ${janji.split("-").reverse().join("/")}` : ""}`, selesai: `Selesai. ${tindakan}`, setuju: "Hasilnya dipastikan", ulang: "Dibuka lagi", batal: "Dibatalkan" }[langkah] + (ket ? `. ${ket}` : "");
        await catat(tx, id, kalimat, a);
        if (x) await catat(tx, x.id, `${r.nomor}: ${kalimat}`, a);
        return { id, hariIni };
    });
}
