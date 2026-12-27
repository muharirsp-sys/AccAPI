/*
 * Tujuan: Satu gajian dari awal sampai terbayar (owner Q372, Q374-Q377, Q380): membuka periode, menghitung, menahan orang, menjelaskan yang perlu dilihat, memeriksa, mengesahkan, mencatat pembayaran, isian bulanan, koreksi atas periode lama, dan pernyataan bahwa hitungannya sudah sama dengan hitungan perusahaan.
 *   Hitungan selalu diulang di server saat diperiksa dan disahkan; bila datanya sudah berubah, langkahnya ditolak. Yang sudah disahkan tidak pernah dihitung ulang.
 * Caller: app/api/gaji, ./unggah, ./insentif. Uji: ./gaji-pg.test.ts. Dependensi: ./aturan, ./dasar, ./hitung, ./jalur. Main Functions: simpanPeriode, hitungPeriode, langkahGaji, tahanOrang, jelaskan, isiBulanan, koreksi, batalIsian, nyatakanSama.
 * Side Effects: tulis hr.gaji_periode, gaji_orang, gaji_isian, gaji_jejak; menandai terbayar juga menulis hr.insentif_hak dan incentive_payments. Tidak menulis ke Accurate dan tidak mengirim uang.
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { hrGajiIsian, hrGajiKomponen, hrGajiOrang, hrGajiPeriode, hrInsentifHak, incentivePayments } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { selisihHari } from "@/lib/hr/aturan";
import { karyawanAkun, muatKaryawan } from "@/lib/hr/dasar";
import { parsePaymentDate } from "@/lib/insentif-payment-date";
import { BULAN, LANGKAH, TERKUNCI, aturanPada, bolehLangkah, rupiah, tertahan, type Langkah } from "./aturan";
import { ASING, BERUBAH, SENDIRI, SUDAH_ADA, TIADA, catatGaji, isiSama, jalankan, kunciGaji, muatPeriode, namaBulan, tolak, type AktorGaji, type Isian, type Tolak } from "./dasar";
import { hitungSatu, masalahBersama, muatAturan, muatBahan, samaMasalah, usang, type Jadi } from "./hitung";
import { ringkasBanding } from "./banding";
import { kunciHak, kunciHakSama } from "./jalur";

const TERTUTUP = tolak(409, "Gajinya di periode ini sudah disahkan. Buat koreksi di periode berikutnya.");
const idBanyak = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(idSah))].filter(Boolean).slice(0, 2_000);
const sebut = (nama: readonly string[]) => (nama.length > 3 ? `${nama.slice(0, 3).join(", ")}, dan ${nama.length - 3} orang lain` : nama.join(", "));
export const orangGaji = async (tx: Pick<Tx, "select">, periodeId: string, karyawanId: string) => (await tx.select({ status: hrGajiOrang.status, nama: hrGajiOrang.nama }).from(hrGajiOrang).where(and(eq(hrGajiOrang.periodeId, periodeId), eq(hrGajiOrang.karyawanId, karyawanId))))[0] ?? null;

export async function simpanPeriode(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const id = idSah(v.id), bulan = teks(v.bulan, 7), absenDari = tanggal(v.absenDari), absenSampai = tanggal(v.absenSampai), lemburDari = tanggal(v.lemburDari), lemburSampai = tanggal(v.lemburSampai), bayar = tanggal(v.bayar), catatan = teks(v.catatan, 300);
    if (!id) return ASING;
    if (!BULAN.test(bulan)) return tolak(400, "Pilih bulan gajinya.");
    if (![absenDari, absenSampai, lemburDari, lemburSampai, bayar].every(Boolean)) return tolak(400, "Isi semua tanggalnya.");
    for (const [d, s, nama] of [[absenDari, absenSampai, "absensi"], [lemburDari, lemburSampai, "lembur"]] as const) if (s < d || selisihHari(d, s) > 61) return tolak(400, `Rentang ${nama} belum benar: akhirnya sebelum awalnya, atau lebih dari dua bulan.`);
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const ada = await muatPeriode(id, tx), isi = { bulan, absenDari, absenSampai, lemburDari, lemburSampai, bayar, catatan }, lain = (await tx.select().from(hrGajiPeriode)).filter((p) => p.id !== id);
        if (lain.some((p) => p.bulan === bulan)) return tolak(409, `Gaji ${namaBulan(bulan)} sudah ada.`);
        // Satu hari hanya dibayar satu kali.
        const kena = lain.find((p) => p.absenDari <= absenSampai && p.absenSampai >= absenDari), lembur = lain.find((p) => p.lemburDari <= lemburSampai && p.lemburSampai >= lemburDari);
        if (kena || lembur) return tolak(409, kena ? `Sebagian tanggal absensinya sudah masuk gaji ${namaBulan(kena.bulan)}.` : `Sebagian tanggal lemburnya sudah masuk gaji ${namaBulan(lembur!.bulan)}.`);
        if (ada && !isiSama(ada, { bulan, absenDari, absenSampai, lemburDari, lemburSampai }) && (await tx.select({ s: hrGajiOrang.status }).from(hrGajiOrang).where(and(eq(hrGajiOrang.periodeId, id), inArray(hrGajiOrang.status, [...TERKUNCI])))).length) return tolak(409, "Sebagian gajinya sudah disahkan, jadi bulan dan tanggalnya tidak bisa diubah lagi.");
        const kini = new Date();
        await tx.insert(hrGajiPeriode).values({ id, ...isi, olehNama: a.nama, pada: kini, diubahPada: kini }).onConflictDoUpdate({ target: hrGajiPeriode.id, set: { ...isi, diubahPada: kini } });
        await catatGaji(tx, a, "periode", `${ada ? "Mengubah" : "Membuka"} gaji ${namaBulan(bulan)}`, { periodeId: id, isi });
        return { id };
    });
}

/** Awal alasan tahan yang ditulis sistem untuk yang ternyata tidak bekerja di periode itu. */
const KELUAR = "Tidak ikut:";
/** Menulis hasil hitungan. Yang hasilnya tidak berubah tetap di statusnya; yang berubah kembali ke draf dan penjelasannya diminta lagi. */
async function tulisHasil(tx: Tx, periodeId: string, jadi: readonly Jadi[], a: AktorGaji) {
    const kini = new Date(), lama = new Map((await tx.select().from(hrGajiOrang).where(eq(hrGajiOrang.periodeId, periodeId))).map((r) => [r.karyawanId, r]));
    let berubah = 0;
    const rows = jadi.flatMap((j) => {
        const l = lama.get(j.orang.id), sama = l?.sidik === j.sidik && samaMasalah(l.masalah, j.masalah);
        if (l && TERKUNCI.includes(l.status)) return [];
        if (sama && !l!.tahan.startsWith(KELUAR)) return [];
        berubah++;
        const { hasil } = j;
        return [{ periodeId, karyawanId: j.orang.id, nomor: j.orang.nomor, nama: j.orang.nama, jabatan: j.orang.jabatan, bagian: j.orang.bagian, rekening: j.orang.rekening, baris: hasil.baris, kurang: hasil.kurang, masalah: j.masalah, hasil: hasil.hasil, potong: hasil.potong, beban: hasil.beban, bersih: hasil.bersih, sidik: j.sidik, status: "draf" as const, tahan: l?.tahan.startsWith(KELUAR) ? "" : l?.tahan ?? "", penjelasan: l && samaMasalah(l.masalah, j.masalah) ? l.penjelasan : "", hitungId: a.id, hitungNama: a.nama, hitungPada: kini, periksaId: null, periksaNama: null, periksaPada: null, diubahPada: kini }];
    });
    const x = (k: string) => sql.raw(`excluded.${k}`);
    for (let i = 0; i < rows.length; i += 200) await tx.insert(hrGajiOrang).values(rows.slice(i, i + 200)).onConflictDoUpdate({ target: [hrGajiOrang.periodeId, hrGajiOrang.karyawanId], set: { nomor: x("nomor"), nama: x("nama"), jabatan: x("jabatan"), bagian: x("bagian"), rekening: x("rekening"), baris: x("baris"), kurang: x("kurang"), masalah: x("masalah"), hasil: x("hasil"), potong: x("potong"), beban: x("beban"), bersih: x("bersih"), sidik: x("sidik"), status: "draf", tahan: x("tahan"), penjelasan: x("penjelasan"), hitungId: a.id, hitungNama: a.nama, hitungPada: kini, periksaId: null, periksaNama: null, periksaPada: null, diubahPada: kini } });
    return { berubah, lama };
}
export async function hitungPeriode(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const periodeId = idSah(v.periodeId);
    if (!periodeId) return ASING;
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const p = await muatPeriode(periodeId, tx);
        if (!p) return TIADA;
        const b = await muatBahan(p, tx), jadi = b.orang.map((o) => hitungSatu(b, o)), { berubah, lama } = await tulisHasil(tx, p.id, jadi, a), ikut = new Set(b.orang.map((o) => o.id));
        // Yang ternyata tidak bekerja lagi pada periode ini dikosongkan, bukan dihapus.
        const lepas = [...lama.values()].filter((l) => !ikut.has(l.karyawanId) && !TERKUNCI.includes(l.status) && l.baris.length).map((l) => l.karyawanId);
        if (lepas.length) await tx.update(hrGajiOrang).set({ baris: [], kurang: [], masalah: [], hasil: 0, potong: 0, beban: 0, bersih: 0, sidik: "", status: "draf", tahan: `${KELUAR} tidak bekerja pada periode ini`, penjelasan: "", hitungId: a.id, hitungNama: a.nama, hitungPada: new Date(), periksaId: null, periksaNama: null, periksaPada: null, diubahPada: new Date() }).where(and(eq(hrGajiOrang.periodeId, p.id), inArray(hrGajiOrang.karyawanId, lepas)));
        await catatGaji(tx, a, "hitung", `Menghitung gaji ${namaBulan(p.bulan)}: ${jadi.length} orang, ${berubah + lepas.length} berubah`, { periodeId: p.id });
        return { orang: jadi.length, berubah: berubah + lepas.length, terkunci: [...lama.values()].filter((l) => TERKUNCI.includes(l.status)).length };
    });
}

/** Alasan menahan seseorang; kosong = tidak ditahan lagi. Yang ditahan tidak menghentikan orang lain (Q376). */
export async function tahanOrang(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const periodeId = idSah(v.periodeId), karyawanId = idSah(v.karyawanId), alasan = teks(v.alasan, 200);
    if (!periodeId || !karyawanId) return ASING;
    if (alasan.startsWith(KELUAR)) return tolak(400, "Tulis alasan yang lain.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const r = await orangGaji(tx, periodeId, karyawanId);
        if (!r) return TIADA;
        if (TERKUNCI.includes(r.status)) return TERTUTUP;
        await tx.update(hrGajiOrang).set({ tahan: alasan, ...(alasan ? { status: "draf" as const, periksaId: null, periksaNama: null, periksaPada: null } : {}), diubahPada: new Date() }).where(and(eq(hrGajiOrang.periodeId, periodeId), eq(hrGajiOrang.karyawanId, karyawanId)));
        await catatGaji(tx, a, "tahan", alasan ? `Menahan gaji ${r.nama}: ${alasan}` : `Melanjutkan gaji ${r.nama}`, { periodeId, karyawanId });
        return { karyawanId };
    });
}
export async function jelaskan(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const periodeId = idSah(v.periodeId), karyawanId = idSah(v.karyawanId), penjelasan = teks(v.penjelasan, 500);
    if (!periodeId || !karyawanId) return ASING;
    if (!penjelasan) return tolak(400, "Tulis penjelasannya.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const r = await orangGaji(tx, periodeId, karyawanId);
        if (!r) return TIADA;
        if (TERKUNCI.includes(r.status)) return TERTUTUP;
        await tx.update(hrGajiOrang).set({ penjelasan, diubahPada: new Date() }).where(and(eq(hrGajiOrang.periodeId, periodeId), eq(hrGajiOrang.karyawanId, karyawanId)));
        await catatGaji(tx, a, "jelaskan", `Menjelaskan gaji ${r.nama}: ${penjelasan}`, { periodeId, karyawanId });
        return { karyawanId };
    });
}

export async function langkahGaji(v: Isian, a: AktorGaji, hariIni: string): Promise<object | Tolak> {
    const periodeId = idSah(v.periodeId), l = teks(v.langkah, 20) as Langkah, ids = idBanyak(v.ids), alasan = teks(v.alasan, 300), rujukan = teks(v.rujukan, 120), dibayar = tanggal(v.tanggal);
    if (!periodeId || !Object.hasOwn(LANGKAH, l) || !ids.length) return ASING;
    const x = LANGKAH[l];
    if (!a[x.izin]) return tolak(403, `Akun Anda tidak diberi izin untuk langkah "${x.nama}".`);
    if (l === "terbayar" && (!dibayar || dibayar > hariIni || !rujukan)) return tolak(400, !rujukan ? "Isi nomor bukti atau keterangan transfernya." : "Isi tanggal bayarnya, paling lambat hari ini.");
    if ((l === "gagal" || l === "kembalikan") && !alasan) return tolak(400, l === "gagal" ? "Tulis kenapa pembayarannya gagal." : "Tulis apa yang perlu dibetulkan.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const p = await muatPeriode(periodeId, tx), rows = await tx.select().from(hrGajiOrang).where(and(eq(hrGajiOrang.periodeId, periodeId), inArray(hrGajiOrang.karyawanId, ids)));
        if (!p) return TIADA;
        if (rows.length !== ids.length || rows.some((r) => !bolehLangkah(l, r.status))) return BERUBAH;
        if (l === "periksa" || l === "sahkan") {
            const b = await muatBahan(p, tx, ids), jadi = new Map(b.orang.map((o) => [o.id, hitungSatu(b, o)])), bersama = masalahBersama(b, hariIni);
            if (bersama.length) return tolak(409, `Belum bisa dilanjutkan untuk siapa pun. ${bersama[0]}`);
            const beda = rows.filter((r) => usang(jadi.get(r.karyawanId), r));
            if (beda.length) return tolak(409, `Data ${sebut(beda.map((r) => r.nama))} berubah sejak dihitung. Hitung ulang dulu, lalu periksa lagi.`);
            const henti = rows.filter((r) => r.tahan || tertahan(r.masalah)), belum = rows.filter((r) => r.masalah.length && !r.penjelasan);
            if (henti.length) return tolak(409, `${sebut(henti.map((r) => r.nama))} masih tertahan. Selesaikan dulu, atau lanjutkan yang lain tanpa mereka.`);
            if (belum.length) return tolak(409, `Tulis dulu penjelasan untuk ${sebut(belum.map((r) => r.nama))}.`);
        }
        if (l === "sahkan" && !alasan) {
            const saya = await karyawanAkun(a.id, tx), sendiri = rows.find((r) => r.karyawanId === saya?.id);
            if (sendiri) return tolak(400, "Gaji Anda sendiri ikut disahkan, jadi tulis alasannya.");
            if (rows.some((r) => r.hitungId === a.id || r.periksaId === a.id)) return tolak(400, "Anda sendiri yang menghitung atau memeriksanya, jadi tulis alasan mengesahkannya sendiri.");
        }
        if (l === "siapkan" && !(await tx.select({ id: hrGajiPeriode.id }).from(hrGajiPeriode).where(sql`${hrGajiPeriode.samaPada} IS NOT NULL`).limit(1)).length) return tolak(409, "Hitungannya masih dibandingkan. Nyatakan dulu hasilnya sudah sama dengan hitungan perusahaan.");
        const kini = new Date(), bayar = { bayarNama: a.nama, bayarCatatan: alasan };
        const set = l === "periksa" ? { periksaId: a.id, periksaNama: a.nama, periksaPada: kini } : l === "kembalikan" ? { periksaId: null, periksaNama: null, periksaPada: null } : l === "sahkan" ? { sahId: a.id, sahNama: a.nama, sahPada: kini, sahAlasan: alasan } : l === "siapkan" ? {} : l === "terbayar" ? { ...bayar, dibayarPada: dibayar, rujukan } : bayar;
        await tx.update(hrGajiOrang).set({ status: x.ke, ...set, diubahPada: kini }).where(and(eq(hrGajiOrang.periodeId, p.id), inArray(hrGajiOrang.karyawanId, ids)));
        if (l === "terbayar") await lunaskanHak(tx, p.id, ids, dibayar, a, kini);
        const jumlah = rows.reduce((s, r) => s + r.bersih, 0);
        await catatGaji(tx, a, l, `${x.nama}: ${rows.length} orang, ${rupiah(jumlah)}`, { periodeId: p.id, isi: { orang: ids, alasan, rujukan, dibayar: dibayar || null } });
        return { jumlah: rows.length, nilai: jumlah };
    }).catch((e: unknown) => { if (e instanceof HakBentrok) return tolak(409, e.message); throw e; });
}
/** Dilempar supaya seluruh langkahnya batal, termasuk status orang lain dalam kiriman yang sama. */
class HakBentrok extends Error {}
/** Hak insentif di gaji yang sudah terbayar ikut selesai. Yang semua bagiannya sudah terbayar dicatat lunas di Insentif Sales, supaya kedua layar sama (Q404). */
async function lunaskanHak(tx: Tx, periodeId: string, ids: readonly string[], dibayar: string, a: AktorGaji, kini: Date): Promise<void> {
    const hak = await tx.select().from(hrInsentifHak).where(and(eq(hrInsentifHak.periodeId, periodeId), inArray(hrInsentifHak.karyawanId, [...ids]), eq(hrInsentifHak.status, "gaji")));
    if (!hak.length) return;
    const per = new Map(hak.map((h) => { const k = { kode: h.salesCode, principle: h.principle, tahun: h.tahun, bulan: h.bulan }; return [kunciHakSama(k), k] as const; }));
    for (const [, k] of [...per].sort(([p], [q]) => (p < q ? -1 : 1))) await kunciHak(tx, k);
    await tx.update(hrInsentifHak).set({ status: "dibayar" }).where(inArray(hrInsentifHak.id, hak.map((h) => h.id)));
    for (const k of per.values()) {
        const semua = await tx.select().from(hrInsentifHak).where(and(eq(hrInsentifHak.salesCode, k.kode), eq(hrInsentifHak.principle, k.principle), eq(hrInsentifHak.tahun, k.tahun), eq(hrInsentifHak.bulan, k.bulan), sql`${hrInsentifHak.status} <> 'lepas'`));
        if (semua.some((h) => h.status === "gaji")) continue;
        const t = parsePaymentDate(dibayar, { periodMonth: k.bulan, periodYear: k.tahun }, kini);
        if ("error" in t) throw new HakBentrok(`Insentif ${k.kode} ${k.principle}: ${t.error}`);
        const isi = { totalIncentive: semua.reduce((s, h) => s + h.bruto, 0), paymentStatus: "lunas" as const, paymentDate: t.date, paidBy: a.id, paidByName: a.nama, updatedBy: a.id, updatedAt: kini };
        const r = await tx.insert(incentivePayments).values({ id: crypto.randomUUID(), salesCode: k.kode, salesName: semua[0].salesName, principle: k.principle, branch: semua[0].branch, periodMonth: k.bulan, periodYear: k.tahun, createdAt: kini, ...isi })
            .onConflictDoUpdate({ target: [incentivePayments.salesCode, incentivePayments.principle, incentivePayments.periodMonth, incentivePayments.periodYear], set: isi, setWhere: ne(incentivePayments.paymentStatus, "lunas") }).returning({ id: incentivePayments.id });
        if (!r.length) throw new HakBentrok(`Insentif ${k.kode} ${k.principle} ${k.bulan}/${k.tahun} sudah tercatat lunas di Insentif Sales. Cek dulu apakah sudah ditransfer dari sana.`);
    }
}

// ---------------------------------------------------------------- isian bulanan dan koreksi (Q377)
export type IsianMasuk = { periodeId: string; karyawanId: string; komponenId: string; nama: string; nilai: number | null };
/** null = isiannya dikosongkan. Dipanggil di dalam transaksi yang sudah memegang kunciGaji. */
export async function tulisIsian(tx: Tx, i: IsianMasuk, a: AktorGaji) {
    await tx.update(hrGajiIsian).set({ batalAlasan: i.nilai === null ? "Dikosongkan" : "Diganti" }).where(and(eq(hrGajiIsian.periodeId, i.periodeId), eq(hrGajiIsian.karyawanId, i.karyawanId), eq(hrGajiIsian.komponenId, i.komponenId), eq(hrGajiIsian.batalAlasan, "")));
    if (i.nilai !== null) await tx.insert(hrGajiIsian).values({ id: crypto.randomUUID(), periodeId: i.periodeId, karyawanId: i.karyawanId, komponenId: i.komponenId, nama: i.nama, nilai: i.nilai, olehId: a.id, olehNama: a.nama, pada: new Date() });
}
export async function isiBulanan(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const periodeId = idSah(v.periodeId), karyawanId = idSah(v.karyawanId), komponenId = idSah(v.komponenId), nilai = v.nilai === null ? null : v.nilai;
    if (!periodeId || !karyawanId || !komponenId) return ASING;
    if (nilai !== null && !(typeof nilai === "number" && Number.isInteger(nilai) && nilai >= 0 && nilai <= 1e12)) return tolak(400, "Isi nilainya dengan angka bulat.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const p = await muatPeriode(periodeId, tx), k = await muatKaryawan(karyawanId, tx), [m] = await tx.select().from(hrGajiKomponen).where(eq(hrGajiKomponen.id, komponenId)), r = await orangGaji(tx, periodeId, karyawanId);
        if (!p || !k || !m) return TIADA;
        if (k.userId === a.id) return SENDIRI;
        if (r && TERKUNCI.includes(r.status)) return TERTUTUP;
        if (aturanPada(await muatAturan(tx), komponenId, p.absenSampai)?.cara !== "isian") return tolak(409, `${m.nama} bukan komponen yang diisi tiap bulan.`);
        await tulisIsian(tx, { periodeId, karyawanId, komponenId, nama: m.nama, nilai }, a);
        await catatGaji(tx, a, "isian", `${nilai === null ? "Mengosongkan" : "Mengisi"} ${m.nama} ${k.nama}`, { periodeId, karyawanId, isi: { nilai } });
        return { karyawanId };
    });
}
export type KoreksiMasuk = { id: string; periodeId: string; karyawanId: string; nama: string; nilai: number; asalId: string | null; alasan: string; hak?: string; hakBruto?: number };
export async function tulisKoreksi(tx: Tx, i: KoreksiMasuk, a: AktorGaji): Promise<object | Tolak> {
    const [ada] = await tx.select().from(hrGajiIsian).where(eq(hrGajiIsian.id, i.id)), isi = { periodeId: i.periodeId, karyawanId: i.karyawanId, nama: i.nama, nilai: i.nilai, asalId: i.asalId, alasan: i.alasan };
    if (ada) return isiSama(ada, isi) ? { id: i.id } : SUDAH_ADA;
    const p = await muatPeriode(i.periodeId, tx), k = await muatKaryawan(i.karyawanId, tx), r = await orangGaji(tx, i.periodeId, i.karyawanId), asal = i.asalId ? await muatPeriode(i.asalId, tx) : null;
    if (!p || !k || (i.asalId && !asal)) return TIADA;
    if (k.userId === a.id) return SENDIRI;
    if (r && TERKUNCI.includes(r.status)) return TERTUTUP;
    if (asal && asal.bulan >= p.bulan) return tolak(400, "Periode asalnya harus sebelum periode ini.");
    const dulu = asal ? await orangGaji(tx, asal.id, i.karyawanId) : null;
    if (asal && !(dulu && TERKUNCI.includes(dulu.status))) return tolak(409, `Gaji ${namaBulan(asal.bulan)} orang ini belum disahkan. Betulkan langsung di sana.`);
    await tx.insert(hrGajiIsian).values({ id: i.id, ...isi, hak: i.hak ?? null, hakBruto: i.hakBruto ?? null, olehId: a.id, olehNama: a.nama, pada: new Date() });
    await catatGaji(tx, a, "koreksi", `Koreksi ${k.nama}: ${i.nama} ${rupiah(i.nilai)}${asal ? `, asal ${namaBulan(asal.bulan)}` : ""}`, { periodeId: i.periodeId, karyawanId: i.karyawanId, isi: { ...isi, hak: i.hak ?? null } });
    return { id: i.id };
}
export async function koreksi(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const id = idSah(v.id), periodeId = idSah(v.periodeId), karyawanId = idSah(v.karyawanId), asalId = v.asalId ? idSah(v.asalId) : null, nama = teks(v.nama, 60), alasan = teks(v.alasan, 300), nilai = v.nilai;
    if (!id || !periodeId || !karyawanId || asalId === "") return ASING;
    if (!(typeof nilai === "number" && Number.isInteger(nilai) && nilai !== 0 && Math.abs(nilai) <= 1e12)) return tolak(400, "Isi selisihnya dengan angka bulat selain nol.");
    if (!nama || !alasan) return tolak(400, nama ? "Tulis alasan koreksinya." : "Isi nama koreksinya.");
    return jalankan(async (tx) => { await kunciGaji(tx); return tulisKoreksi(tx, { id, periodeId, karyawanId, nama, nilai, asalId, alasan }, a); });
}
export async function batalIsian(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const id = idSah(v.id), alasan = teks(v.alasan, 200);
    if (!id) return ASING;
    if (!alasan) return tolak(400, "Tulis alasan membatalkannya.");
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const [i] = await tx.select().from(hrGajiIsian).where(eq(hrGajiIsian.id, id)), r = i ? await orangGaji(tx, i.periodeId, i.karyawanId) : null;
        if (!i) return TIADA;
        if (i.batalAlasan) return BERUBAH;
        if ((await muatKaryawan(i.karyawanId, tx))?.userId === a.id) return SENDIRI;
        if (r && TERKUNCI.includes(r.status)) return TERTUTUP;
        await tx.update(hrGajiIsian).set({ batalAlasan: alasan }).where(eq(hrGajiIsian.id, id));
        await catatGaji(tx, a, "batal_isian", `Membatalkan ${i.nama}: ${alasan}`, { periodeId: i.periodeId, karyawanId: i.karyawanId, isi: { id, nilai: i.nilai } });
        return { id };
    });
}

/** Pernyataan owner bahwa hasil sistem sudah sama dengan hitungan perusahaan (Q372). Tanpa itu tidak ada yang bisa dinyatakan siap dibayarkan. */
export async function nyatakanSama(v: Isian, a: AktorGaji): Promise<object | Tolak> {
    const periodeId = idSah(v.periodeId), cabut = v.cabut === true, alasan = teks(v.alasan, 300);
    if (!periodeId) return ASING;
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const p = await muatPeriode(periodeId, tx);
        if (!p) return TIADA;
        if (cabut !== Boolean(p.samaPada)) return BERUBAH;
        if (cabut && !alasan) return tolak(400, "Tulis alasan mencabutnya.");
        if (!cabut) {
            const { selisih, dibanding, tanpa } = await ringkasBanding(periodeId, tx);
            if (!dibanding) return tolak(409, "Unggah dulu hitungan perusahaan untuk bulan ini, supaya ada yang dibandingkan.");
            if ((selisih || tanpa) && !alasan) return tolak(400, `Masih ada ${selisih ? `${selisih} orang yang berbeda` : ""}${selisih && tanpa ? " dan " : ""}${tanpa ? `${tanpa} orang tanpa pembanding` : ""}. Tulis alasan tetap menyatakannya sama.`);
        }
        const kini = new Date();
        await tx.update(hrGajiPeriode).set(cabut ? { samaId: null, samaNama: null, samaPada: null, samaAlasan: "", diubahPada: kini } : { samaId: a.id, samaNama: a.nama, samaPada: kini, samaAlasan: alasan, diubahPada: kini }).where(eq(hrGajiPeriode.id, periodeId));
        await catatGaji(tx, a, "sama", cabut ? `Mencabut pernyataan hitungan ${namaBulan(p.bulan)} sudah sama: ${alasan}` : `Menyatakan hitungan ${namaBulan(p.bulan)} sudah sama dengan hitungan perusahaan${alasan ? `: ${alasan}` : ""}`, { periodeId });
        return { periodeId };
    });
}
