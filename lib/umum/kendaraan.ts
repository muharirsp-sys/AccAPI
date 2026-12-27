/*
 * Tujuan: Catatan kendaraan (owner Q514-Q519, Q522): pemeriksaan sebelum jalan, isi BBM, biaya lain, dan kejadian. Penyimpangan hanya ditandai untuk diperiksa, tidak pernah menyimpulkan kesalahan driver.
 * Caller: app/api/{umum,saya}. Uji: ./umum-pg.test.ts. Dependensi: ./aturan, ./aset, ./beli (notaGanda), ./dasar. Main Functions: catatKendaraan, batalCatat, selesaiKejadian.
 * Side Effects: tulis umum_kendaraan, umum_ganti (bila dibayar dengan uang sendiri; ikut ditolak bila catatannya dibatalkan), umum_rusak (masalah dari pemeriksaan), umum_aset (kondisi), umum_berkas, umum_jejak.
 */
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { umumAset, umumGanti, umumKendaraan, umumRusak } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { kmTerdekat, muatAset, pemakai, type Aset } from "./aset";
import { JENIS_BIAYA, JENIS_CATAT, KONDISI, TERPAKAI, periksaBbm, periksaKm, uraiCek, type HasilCek, type JenisCatat } from "./aturan";
import { angkaPlus, notaGanda, rp, uangPlus } from "./beli";
import { catat, kunci, muatSetelan, nomorBaru, siapkanBerkas, simpanBerkas, type AktorUmum } from "./dasar";

/** Masalah dari pemeriksaan langsung menjadi laporan rusak, atau ditambahkan ke laporan yang masih terbuka (Q514). */
async function teruskan(tx: Tx, x: Aset, hasil: HasilCek[], layak: boolean, a: AktorUmum, hariIni: string): Promise<string | null> {
    const masalah = hasil.filter((h) => !h.baik).map((h) => `${h.nama}: ${h.ket}`).join("; ");
    if (!masalah) return null;
    const [buka] = await tx.select().from(umumRusak).where(and(eq(umumRusak.asetId, x.id), inArray(umumRusak.status, ["dilapor", "ditangani"])));
    if (buka) {
        if (!layak && !buka.berhenti) await tx.update(umumRusak).set({ berhenti: true, bahaya: true }).where(eq(umumRusak.id, buka.id));
        await catat(tx, buka.id, `Pemeriksaan kendaraan: ${masalah}`, a);
        return buka.nomor;
    }
    const id = crypto.randomUUID(), nomor = await nomorBaru(tx, "umum_rusak", hariIni);
    await tx.insert(umumRusak).values({ id, nomor, asetId: x.id, gejala: masalah, bahaya: !layak, berhenti: !layak, karyawanId: a.karyawan?.id ?? null, olehId: a.id, olehNama: a.karyawan?.nama ?? a.nama, pada: new Date() });
    await catat(tx, id, `Dilaporkan dari pemeriksaan kendaraan: ${masalah}`, a);
    await catat(tx, x.id, `Dilaporkan rusak (${nomor}): ${masalah}`, a);
    return nomor;
}
export async function catatKendaraan(v: Isian, f: BerkasMasuk | null, a: AktorUmum, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), asetId = idSah(v.asetId), jenis = teks(v.jenis, 10) as JenisCatat, tgl = tanggal(v.tanggal), km = v.km === null || v.km === undefined || v.km === "" ? null : typeof v.km === "number" && Number.isInteger(v.km) && v.km >= 0 && v.km <= 5e6 ? v.km : NaN, sendiri = v.sendiri === true;
    const liter = jenis === "bbm" ? angkaPlus(v.liter, 500) : null, harga = jenis === "bbm" ? angkaPlus(v.harga, 1e6) : null, nilai = jenis === "bbm" || jenis === "biaya" || (jenis === "kejadian" && v.nilai) ? uangPlus(v.nilai) : null, notaNo = teks(v.notaNo, 60), biaya = teks(v.biaya, 40), ket = teks(v.ket, 1500);
    if (!id || !asetId || !Object.hasOwn(JENIS_CATAT, jenis)) return ASING;
    if (!tgl || tgl > hariIni) return tolak(400, "Isi tanggalnya, paling lambat hari ini.");
    if (Number.isNaN(km) || (km === null && jenis !== "biaya" && jenis !== "kejadian")) return tolak(400, "Isi angka kilometer di dasbor.");
    if (jenis === "bbm" && (!liter || !harga || !nilai)) return tolak(400, "Isi liter, harga per liter, dan jumlah bayarnya.");
    if (jenis === "biaya" && (!nilai || !(JENIS_BIAYA as readonly string[]).includes(biaya))) return tolak(400, nilai ? "Pilih jenis biayanya." : "Isi jumlahnya.");
    if (jenis === "biaya" && biaya === "Lainnya" && !ket) return tolak(400, "Tulis biaya untuk apa.");
    if (jenis === "kejadian" && (!ket || (v.nilai && !nilai))) return tolak(400, ket ? "Perkiraan biayanya harus angka bulat, atau kosong." : "Tulis kronologinya: di mana, kapan, dan apa yang terjadi.");
    if ((jenis === "bbm" || jenis === "biaya") && (!notaNo || (sendiri && !f))) return tolak(400, notaNo ? "Lampirkan foto notanya supaya bisa diganti." : "Isi nomor notanya. Bila tidak bernomor, tulis tempat dan jamnya.");
    if (sendiri && ((jenis !== "bbm" && jenis !== "biaya") || !a.karyawan)) return a.karyawan ? ASING : tolak(403, "Penggantian uang hanya untuk akun yang terhubung ke data karyawan.");
    const berkas = await siapkanBerkas(f);
    if (berkas && "galat" in berkas) return berkas;
    return jalankan(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(umumKendaraan).where(eq(umumKendaraan.id, id)), x = await muatAset(tx, asetId), isi = { asetId, jenis, tanggal: tgl, km, liter, harga, nilai, notaNo, biaya: jenis === "biaya" ? biaya : "", ket };
        if (ada) return ada.olehId === a.id && isiSama(ada, isi) ? { id } : SUDAH_ADA;
        const pakai = x?.kelompok === "kendaraan" ? await pemakai(tx, x, a, tgl) : null;
        if (!x || !pakai || (!pakai.boleh && !a.hak.kelola)) return TIADA;
        if (x.kondisi === "hilang" || x.kondisi === "dilepas") return tolak(409, `${x.kode} sudah tercatat ${KONDISI[x.kondisi].toLowerCase()}.`);
        const dekat = await kmTerdekat(tx, asetId, tgl, tgl === hariIni), salah = jenis === "bbm" ? periksaBbm({ liter: liter!, harga: harga!, total: nilai!, km: km! }, dekat.sebelum, dekat.sesudah) : km === null ? null : periksaKm(km, dekat.sebelum, dekat.sesudah);
        if (salah) return tolak(409, salah);
        if (notaNo && nilai) { const g = await notaGanda(tx, notaNo, tgl, nilai); if (g) return g; }
        let cek: HasilCek[] | null = null, layak: boolean | null = null, laporan: string | null = null;
        if (jenis === "cek") {
            const c = uraiCek(v.cek, (await muatSetelan(tx)).cek), [akhir] = await tx.select({ layak: umumKendaraan.layak }).from(umumKendaraan).where(and(eq(umumKendaraan.asetId, asetId), eq(umumKendaraan.jenis, "cek"), isNull(umumKendaraan.batalPada))).orderBy(sql`${umumKendaraan.urut} DESC`).limit(1);
            if (typeof c === "string") return tolak(400, c);
            if (tgl !== hariIni) return tolak(400, "Pemeriksaan dicatat pada hari yang sama.");
            // Yang ditahan hanya dibuka petugas umum sesudah ia memeriksanya sendiri (Q513).
            if (akhir?.layak === false && c.layak && !a.hak.kelola) return tolak(409, "Kendaraan ini sedang ditahan. Yang menyatakannya siap petugas umum.");
            ({ hasil: cek, layak } = c); laporan = await teruskan(tx, x, cek, layak, a, hariIni);
            if (!layak && TERPAKAI.includes(x.kondisi)) await tx.update(umumAset).set({ kondisi: "rusak", diubahPada: new Date() }).where(eq(umumAset.id, asetId));
        }
        const pada = new Date(), fotoId = await simpanBerkas(tx, berkas, a), nama = a.karyawan?.nama ?? a.nama;
        await tx.insert(umumKendaraan).values({ id, ...isi, layak, cek, fotoId, perjalananId: pakai.perjalananId, karyawanId: a.karyawan?.id ?? null, olehId: a.id, olehNama: nama, pada });
        if (sendiri) await tx.insert(umumGanti).values({ id: crypto.randomUUID(), catatId: id, karyawanId: a.karyawan!.id, tanggal: tgl, notaNo, nilai: nilai!, notaId: fotoId!, ket: jenis === "bbm" ? `BBM ${x.nama}` : `${biaya} ${x.nama}`, olehId: a.id, olehNama: nama, pada });
        await catat(tx, asetId, { cek: `Diperiksa: ${layak ? "layak jalan" : "tidak layak jalan"}`, bbm: `Isi BBM ${liter?.toLocaleString("id-ID")} liter, ${rp(nilai ?? 0)}`, biaya: `${biaya} ${rp(nilai ?? 0)}`, kejadian: `Kejadian: ${ket}` }[jenis], a);
        return { id, layak, laporan };
    });
}
/** Catatan yang salah nilai, salah kendaraan, atau notanya ditolak Finance dibatalkan petugas, lalu bisa dicatat ulang. Yang uangnya sudah diganti tidak bisa. Pemeriksaan yang menyatakan tidak layak juga tidak: kendaraan yang ditahan hanya lepas lewat pemeriksaan baru (Q513). */
export async function batalCatat(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), ket = teks(v.ket, 300), pada = new Date();
    if (!id) return ASING;
    if (!ket) return tolak(400, "Tulis alasan pembatalannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [c] = await tx.select().from(umumKendaraan).where(eq(umumKendaraan.id, id)), [g] = await tx.select().from(umumGanti).where(and(eq(umumGanti.catatId, id), ne(umumGanti.status, "ditolak")));
        if (!c) return TIADA;
        if (c.batalPada) return c.batalKet === ket ? { id } : tolak(409, "Catatan ini sudah dibatalkan. Muat ulang layar.");
        if (c.jenis === "cek" && !c.layak) return tolak(409, "Pemeriksaan yang menyatakan kendaraan tidak layak tidak bisa dibatalkan. Periksa lagi kendaraannya, lalu catat hasil yang baru.");
        if (g?.status === "dibayar") return tolak(409, `Uang ${g.olehNama} untuk nota ini sudah diganti, jadi catatannya tidak bisa dibatalkan.`);
        if (g) await tx.update(umumGanti).set({ status: "ditolak", putusKet: `Catatannya dibatalkan. ${ket}`, putusNama: a.nama, putusPada: pada }).where(eq(umumGanti.id, g.id));
        await tx.update(umumKendaraan).set({ batalKet: ket, batalNama: a.nama, batalPada: pada }).where(eq(umumKendaraan.id, id));
        await catat(tx, c.asetId, `${JENIS_CATAT[c.jenis]} ${c.tanggal.split("-").reverse().join("/")} dibatalkan. ${ket}`, a);
        return { id };
    });
}
export async function selesaiKejadian(v: Isian, a: AktorUmum): Promise<object | Tolak> {
    const id = idSah(v.id), ket = teks(v.ket, 1500);
    if (!id) return ASING;
    if (!ket) return tolak(400, "Tulis penyelesaiannya: biaya, asuransi, dan keputusannya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [c] = await tx.select().from(umumKendaraan).where(and(eq(umumKendaraan.id, id), eq(umumKendaraan.jenis, "kejadian")));
        if (!c) return TIADA;
        if (c.batalPada) return BERUBAH;
        if (c.selesaiPada) return c.selesaiKet === ket ? { id } : tolak(409, "Kejadian ini sudah diselesaikan. Muat ulang layar.");
        await tx.update(umumKendaraan).set({ selesaiKet: ket, selesaiNama: a.nama, selesaiPada: new Date() }).where(eq(umumKendaraan.id, id));
        await catat(tx, c.asetId, `Kejadian ${c.tanggal.split("-").reverse().join("/")} diselesaikan. ${ket}`, a);
        return { id };
    });
}
