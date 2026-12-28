/*
 * Tujuan: Mencatat kehadiran (owner Q360-Q367): absen dari ponsel di kantor atau di lapangan, absen yang tersimpan saat tidak ada sinyal, laporan mesin absensi, pembetulan oleh petugas, jawaban atas yang janggal, dan jam kerja.
 *   Absen tidak pernah diubah: pembetulan menjadi catatan baru dan hanya bisa dilakukan petugas, bukan untuk dirinya sendiri. Lokasi hanya dikirim saat tombol absen ditekan.
 * Caller: app/api/{karyawan,saya}. Uji: ./hr-pg.test.ts. Dependensi: ./aturan, ./dasar, ./hitung, ./mesin, ./setelan. Main Functions: absen, betulkan, jawabJanggal, imporMesin, simpanPola, pakaiPola, akhiriPakai. Side Effects: tulis hr.hadir, hadir_tanya, pola, pakai_pola, jejak.
 */
import { eq, sql } from "drizzle-orm";
import { hrBagian, hrHadir, hrHadirTanya, hrPakaiPola, hrPola } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { tanggalWita } from "@/lib/tampil";
import { JAM, KEGIATAN, geser, namaOrang, namaTampil, saat, tanggalKerja, type JamHari, type SudahMasuk } from "./aturan";
import { ASING, BERUBAH, SUDAH_ADA, baris, catat, isiSama, kunci, luarMasa, muatKaryawan, tolak, tolakMasa, type Aktor, type Isian, type Karyawan, type Tolak } from "./dasar";
import { BACAAN_AKHIR, BACAAN_TERBARU, hitungKehadiran, jadwalOrang, muatJadwal } from "./hitung";
import { bacaBukuMesin, urutkanKetukan } from "./mesin";
import { kantorTerdekat, muatSetelan } from "./setelan";

type Oleh = { id: string; nama: string };
const angka = (v: unknown, maks: number) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= maks ? v : null), JAM_MS = 3_600_000;
const jamWita = (d: Date) => new Date(d.getTime() + 8 * JAM_MS).toISOString().slice(11, 16).replace(":", ".");
/** Tiap orang antre sendiri-sendiri: ratusan orang absen pada menit yang sama tidak saling menunggu. */
const kunciOrang = (tx: Tx, id: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('hr-hadir'), hashtext(${id}))`);
async function sudahMasuk(tx: Tx, karyawanId: string, hari: string): Promise<SudahMasuk> {
    const [r] = await baris<{ pada: string | null; lagi: boolean | null }>(sql`SELECT min(pada) FILTER (WHERE tanggal < ${hari}::date) AS pada, bool_or(tanggal = ${hari}::date) AS lagi FROM hr.hadir h WHERE karyawan_id = ${karyawanId}::uuid AND arah = 'masuk' AND tanggal BETWEEN ${geser(hari, -1)}::date AND ${hari}::date AND ${BACAAN_TERBARU}`, tx);
    return { kemarin: r.pada ? new Date(r.pada) : null, hariIni: r.lagi === true };
}

/** `luring` = ditekan saat tidak ada sinyal: jamnya memakai jam ponsel yang sudah dikoreksi terhadap jam server saat terkirim. */
export async function absen(v: Isian, k: Karyawan, a: Oleh, kini = new Date()): Promise<object | Tolak> {
    const id = idSah(v.id), arah = v.arah === "masuk" || v.arah === "pulang" ? v.arah : null, ditekan = Date.parse(teks(v.pada, 40)), dikirim = Date.parse(teks(v.kirim, 40)), luring = v.luring === true, kegiatan = teks(v.kegiatan, 60), catatan = teks(v.catatan, 300);
    const lat = angka(v.lat, 90), lng = angka(v.lng, 180), titik = lat !== null && lng !== null && !(lat === 0 && lng === 0) ? { lat, lng } : null;
    // Halaman yang tersimpan di ponsel bisa milik akun lain: absennya menunggu sampai pemiliknya masuk lagi.
    if (v.oleh !== undefined && v.oleh !== a.id) return tolak(401, "Absen ini ditekan dengan akun lain. Masuk dengan akun itu supaya terkirim.");
    if (!id || !arah || !Number.isFinite(ditekan) || !Number.isFinite(dikirim) || (kegiatan && !(KEGIATAN as readonly string[]).includes(kegiatan))) return ASING;
    const beda = dikirim - kini.getTime(), pada = luring ? new Date(Math.min(ditekan - beda, kini.getTime())) : kini;
    return db.transaction(async (tx) => {
        await kunciOrang(tx, k.id);
        const [lama] = await tx.select().from(hrHadir).where(eq(hrHadir.id, id));
        if (lama) return lama.karyawanId === k.id && lama.arah === arah ? { id, tanggal: lama.tanggal, pada: lama.pada.toISOString(), lokasi: lama.lokasi } : SUDAH_ADA;
        if (kini.getTime() - pada.getTime() > 72 * JAM_MS) return tolak(409, "Absen ini sudah lewat tiga hari. Sampaikan ke petugas kehadiran.");
        const hari = new Date(pada.getTime() + 8 * JAM_MS).toISOString().slice(0, 10), luar = await luarMasa(k.id, hari, tx);
        if (luar) return tolakMasa(luar);
        const s = await muatSetelan(tx), kantor = titik && kantorTerdekat(s.kantor, titik);
        if (titik && !kantor && s.kantor.length && !kegiatan) return tolak(422, "Anda berada di luar kantor. Pilih kegiatannya, lalu absen lagi.");
        const tgl = tanggalKerja(arah, pada, await sudahMasuk(tx, k.id, hari), jadwalOrang(await muatJadwal(geser(hari, -1), geser(hari, 1), tx), k.id));
        const [sudah] = await baris<{ pada: string }>(sql`SELECT pada FROM hr.hadir WHERE karyawan_id = ${k.id}::uuid AND tanggal = ${tgl}::date AND arah = 'masuk' AND sumber = 'aplikasi' ORDER BY pada LIMIT 1`, tx);
        if (arah === "masuk" && sudah) return tolak(409, `Anda sudah absen masuk pukul ${jamWita(new Date(sudah.pada))} WITA.`);
        const lokasi = !titik ? "Lokasi tidak terbaca" : kantor ? kantor.nama : s.kantor.length ? "Di luar kantor" : "Titik kantor belum diatur";
        await tx.insert(hrHadir).values({ id, karyawanId: k.id, tanggal: tgl, arah, sumber: "aplikasi", pada, diterimaPada: kini, selisihJam: Math.round(beda / 60_000), lat: titik?.lat ?? null, lng: titik?.lng ?? null, akurasi: angka(v.akurasi, 1e6), lokasi, kegiatan: kantor ? "" : kegiatan, catatan, olehId: a.id, olehNama: a.nama });
        return { id, tanggal: tgl, pada: pada.toISOString(), lokasi };
    });
}

export async function betulkan(v: Isian, a: Aktor, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId), tgl = tanggal(v.tanggal), arah = v.arah === "masuk" || v.arah === "pulang" ? v.arah : null, jam = teks(v.jam, 5), catatan = teks(v.catatan, 300), besok = v.besok === true;
    if (!id || !karyawanId || !tgl || !arah) return ASING;
    if (!JAM.test(jam) || !catatan) return tolak(400, "Isi jam dan dasar pembetulannya.");
    if (tgl > hariIni || tgl < geser(hariIni, -62)) return tolak(400, "Yang bisa dibetulkan paling lama 62 hari terakhir.");
    const pada = new Date(saat(besok ? geser(tgl, 1) : tgl, jam));
    if (pada.getTime() > Date.now()) return tolak(400, "Jam itu belum lewat.");
    return db.transaction(async (tx) => {
        await kunciOrang(tx, karyawanId);
        const k = await muatKaryawan(karyawanId, tx), [ada] = await tx.select().from(hrHadir).where(eq(hrHadir.id, id));
        if (ada) return isiSama(ada, { karyawanId, tanggal: tgl, arah, catatan }) && ada.pada.getTime() === pada.getTime() ? { id } : SUDAH_ADA;
        if (!k) return tolak(404, "Karyawan itu tidak ditemukan.");
        // Q367: tidak ada yang membetulkan absennya sendiri, termasuk petugasnya.
        if (k.userId === a.id) return tolak(403, "Absen Anda sendiri dibetulkan petugas lain.");
        const [h] = await hitungKehadiran({ dari: tgl, sampai: tgl, orang: [karyawanId], kini: new Date() }, tx);
        if (arah === "pulang" && h?.masuk && pada < h.masuk) return tolak(400, `Jam itu lebih awal daripada jam masuknya, ${jamWita(h.masuk)} WITA. Centang lewat tengah malam bila pulangnya keesokan hari, atau betulkan dulu jam masuknya.`);
        if (arah === "masuk" && h?.pulang && pada > h.pulang) return tolak(400, `Jam itu sesudah jam pulangnya, ${jamWita(h.pulang)} WITA. Betulkan dulu jam pulangnya.`);
        await tx.insert(hrHadir).values({ id, karyawanId, tanggal: tgl, arah, sumber: "petugas", pada, diterimaPada: new Date(), lokasi: "", catatan, olehId: a.id, olehNama: a.nama });
        await catat(tx, karyawanId, "hadir", `Absen ${arah} ${tanggalWita(tgl)} dibetulkan menjadi ${jam.replace(":", ".")} WITA${besok ? " keesokan harinya" : ""}: ${catatan}`, a);
        return { id };
    });
}
/** Penjelasan sesudah ditanyakan ke orangnya. Yang sudah dijawab tidak muncul lagi untuk hari itu. */
export async function jawabJanggal(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId), tgl = tanggal(v.tanggal), jenis = teks(v.jenis, 40), catatan = teks(v.catatan, 300);
    if (!id || !karyawanId || !tgl) return ASING;
    if (!catatan) return tolak(400, "Tulis penjelasannya.");
    const k = await muatKaryawan(karyawanId);
    if (k?.userId === a.id) return tolak(403, "Catatan tentang Anda sendiri dijawab petugas lain.");
    return db.transaction(async (tx) => {
        await kunciOrang(tx, karyawanId);
        const [ada] = await tx.select().from(hrHadirTanya).where(eq(hrHadirTanya.id, id));
        if (ada) return ada.karyawanId === karyawanId && ada.jenis === jenis ? { id } : SUDAH_ADA;
        const j = (await hitungKehadiran({ dari: tgl, sampai: tgl, orang: [karyawanId], titik: true, kini: new Date() }, tx))[0]?.janggal.find((x) => x.jenis === jenis);
        if (!j) return BERUBAH;
        await tx.insert(hrHadirTanya).values({ id, karyawanId, tanggal: tgl, jenis: j.jenis, rinci: j.rinci, catatan, olehNama: a.nama, pada: new Date() });
        await catat(tx, karyawanId, "hadir", `${tanggalWita(tgl)}: ${j.rinci} Penjelasan: ${catatan}`, a);
        return { id };
    });
}

/** Absen mesin milik pengunggahnya sendiri tidak ikut tersimpan (Q367): petugas lain yang memasukkannya. `simpan` = false hanya memperlihatkan isinya. Mengirim laporan yang sama dua kali tidak menambah catatan; bila jam kerjanya sudah berubah, bacaan barunya ditambahkan dan yang lama tidak dipakai lagi. */
export async function imporMesin(v: Isian, isi: Buffer | null, a: Aktor, hariIni: string): Promise<object | Tolak> {
    if (!isi) return tolak(400, "Pilih berkas laporan mesinnya.");
    const h = bacaBukuMesin(isi);
    if (typeof h === "string") return tolak(400, h);
    const urut = h.ketukan.map((k) => k.tanggal).sort(), dari = urut[0], sampai = urut[urut.length - 1];
    if (sampai > hariIni) return tolak(400, `Ada absen bertanggal ${tanggalWita(sampai)}, padahal belum terjadi. Periksa bentuk tanggal di laporannya.`);
    if (dari < geser(sampai, -62)) return tolak(400, `Laporan ini memuat ${tanggalWita(dari)} sampai ${tanggalWita(sampai)}. Kirim paling banyak 62 hari sekaligus.`);
    const orang = await baris<{ id: string; nomor: string; nama: string; mesin: string | null; userId: string | null }>(sql`SELECT id, nomor, nama, ltrim(nomor_mesin, '0') AS mesin, user_id AS "userId" FROM hr.karyawan WHERE digabung_ke IS NULL`), milik = new Map(orang.flatMap((o) => (o.mesin ? [[o.mesin, o] as const] : [])));
    let sendiri = 0; const jumlah = new Map<string, number>(), per = new Map<string, typeof h.ketukan>();
    for (const k of h.ketukan) { const o = milik.get(k.pin); if (!o) jumlah.set(k.pin, (jumlah.get(k.pin) ?? 0) + 1); else if (o.userId === a.id) sendiri++; else per.set(o.id, [...(per.get(o.id) ?? []), k]); }
    // `mirip` = karyawan bernama sama yang belum punya nomor mesin; `terpasang` = karyawan bernama sama yang sudah punya nomor mesin lain; `kembar` = nama itu dipakai dua nomor mesin. Yang memutuskan orangnya tetap petugas (Q353).
    const nama = h.orang.map((o) => namaOrang(o.nama)), kenal = orang.map((o) => ({ id: o.id, nomor: o.nomor, nama: o.nama, mesin: o.mesin, kunci: namaOrang(o.nama) }));
    const asing = h.orang.flatMap((o, i) => (milik.has(o.pin) ? [] : [{ pin: o.pin, nama: namaTampil(o.nama), bagian: o.bagian, n: jumlah.get(o.pin) ?? 0, kembar: !!nama[i] && nama.indexOf(nama[i]) !== nama.lastIndexOf(nama[i]), mirip: kenal.filter((t) => !t.mesin && t.kunci && t.kunci === nama[i]).map(({ id, nomor, nama }) => ({ id, nomor, nama })), terpasang: kenal.find((t) => t.mesin && t.kunci && t.kunci === nama[i])?.nomor ?? null }])).sort((p, q) => p.nama.localeCompare(q.nama));
    const jadwal = await muatJadwal(geser(dari, -2), geser(sampai, 2)), rows = [...per].flatMap(([id, k]) => urutkanKetukan(k, jadwalOrang(jadwal, id)).map((x) => ({ ...x, karyawanId: id })));
    const tanpaJadwal = new Set(rows.filter((r) => jadwalOrang(jadwal, r.karyawanId)(r.tanggal) === "belum").map((r) => r.karyawanId)).size, ringkas = { dari, sampai, orang: per.size, catatan: rows.length, tanpaJadwal, sendiri, lewat: h.lewat, alasan: h.alasan.slice(0, 12), asing };
    if (v.simpan !== true) return { ...ringkas, disimpan: false };
    if (!rows.length) return tolak(400, sendiri ? "Laporan ini hanya memuat absen Anda sendiri. Minta petugas lain yang memasukkannya." : "Belum ada nomor mesin yang cocok dengan karyawan. Isi dulu nomor mesin di data karyawannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const tersimpan = await baris<{ karyawanId: string; pada: string; isi: string }>(sql`SELECT karyawan_id AS "karyawanId", pada, to_char(tanggal, 'YYYY-MM-DD') || arah AS isi FROM hr.hadir h WHERE sumber = 'mesin' AND karyawan_id = ANY(${sql.param([...per.keys()])}::uuid[]) AND tanggal BETWEEN ${geser(dari, -2)}::date AND ${geser(sampai, 2)}::date AND ${BACAAN_AKHIR}`, tx);
        const sama = new Map(tersimpan.map((t) => [`${t.karyawanId}|${+new Date(t.pada)}`, t.isi])), tulis: { karyawanId: string; tanggal: string; arah: "masuk" | "pulang" | "dilewati"; pada: Date }[] = rows.filter((r) => sama.get(`${r.karyawanId}|${+r.pada}`) !== r.tanggal + r.arah), pada = new Date(), baru = tulis.length;
        const dipakai = new Set(rows.map((r) => `${r.karyawanId}|${+r.pada}`));
        for (const [k, x] of per) for (const y of x) { const waktu = saat(y.tanggal, y.jam), nama = `${k}|${waktu}`, lama = sama.get(nama); if (lama && !lama.endsWith("dilewati") && !y.harian && !dipakai.has(nama)) { dipakai.add(nama); tulis.push({ karyawanId: k, tanggal: lama.slice(0, 10), arah: "dilewati", pada: new Date(waktu) }); } }
        for (let i = 0; i < tulis.length; i += 500) await tx.insert(hrHadir).values(tulis.slice(i, i + 500).map((r) => ({ id: crypto.randomUUID(), karyawanId: r.karyawanId, tanggal: r.tanggal, arah: r.arah, sumber: "mesin" as const, pada: r.pada, diterimaPada: pada, lokasi: "Mesin absensi", olehId: a.id, olehNama: a.nama })));
        const ganti = new Map<string, string[]>(), sebut = (t: string, arah: string) => (arah === "dilewati" ? "tidak dipakai" : `${arah} ${tanggalWita(t)}`);
        for (const r of tulis) { const lama = sama.get(`${r.karyawanId}|${+r.pada}`); if (lama) ganti.set(r.karyawanId, [...(ganti.get(r.karyawanId) ?? []), `${jamWita(r.pada)} WITA, dari ${sebut(lama.slice(0, 10), lama.slice(10))} menjadi ${sebut(r.tanggal, r.arah)}`]); }
        for (const [k, x] of ganti) await catat(tx, k, "hadir", `Laporan mesin dibaca ulang. ${x.slice(0, 10).join("; ")}${x.length > 10 ? `; dan ${x.length - 10} lainnya` : ""}`, a, { isi: x });
        await catat(tx, null, "mesin", `Laporan mesin ${tanggalWita(dari)} sampai ${tanggalWita(sampai)}: ${baru} catatan baru untuk ${per.size} orang`, a);
        return { ...ringkas, disimpan: true, baru };
    });
}

// ---------------------------------------------------------------- jam kerja (Q364)
export async function simpanPola(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), nama = teks(v.nama, 80), toleransi = typeof v.toleransi === "number" && Number.isInteger(v.toleransi) && v.toleransi >= 0 && v.toleransi <= 120 ? v.toleransi : null, aktif = v.aktif !== false;
    const jam = (Array.isArray(v.jam) ? v.jam : []).map((j): JamHari | undefined => { if (j === null) return null; const m = teks((j as Isian).masuk, 5), p = teks((j as Isian).pulang, 5); return JAM.test(m) && JAM.test(p) && m !== p ? { masuk: m, pulang: p } : undefined; });
    if (!id) return ASING;
    if (!nama || toleransi === null || jam.length !== 7 || jam.includes(undefined) || jam.every((j) => j === null)) return tolak(400, "Isi nama, jam masuk dan pulang tiap hari kerja, dan toleransi terlambat 0 sampai 120 menit.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(hrPola).where(eq(hrPola.id, id)), isi = { nama, jam: jam as JamHari[], toleransi, aktif, olehNama: a.nama, pada: new Date() };
        const dipakai = lama && (await baris(sql`SELECT 1 FROM hr.pakai_pola WHERE pola_id = ${id}::uuid LIMIT 1`, tx)).length > 0;
        // Mengubah jam yang sudah dipakai akan mengubah penilaian hari yang sudah lewat.
        if (dipakai && (JSON.stringify(lama.jam) !== JSON.stringify(isi.jam) || lama.toleransi !== toleransi)) return tolak(409, "Jam kerja ini sudah dipakai. Buat jam kerja baru, lalu tetapkan mulai tanggal perubahannya.");
        if (!aktif && (await baris(sql`SELECT 1 FROM hr.pakai_pola WHERE pola_id = ${id}::uuid AND selesai IS NULL LIMIT 1`, tx)).length) return tolak(409, "Jam kerja ini masih berlaku. Akhiri dulu pemakaiannya.");
        if (lama) await tx.update(hrPola).set(isi).where(eq(hrPola.id, id)); else await tx.insert(hrPola).values({ id, ...isi });
        await catat(tx, null, "jadwal", `Jam kerja ${nama} ${lama ? (aktif ? "diubah" : "dinonaktifkan") : "ditambahkan"}`, a);
        return { id };
    });
}
export async function pakaiPola(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), lingkup = teks(v.lingkup, 10) as "semua" | "bagian" | "orang", lingkupId = lingkup === "semua" ? null : idSah(v.lingkupId), polaId = idSah(v.polaId), mulai = tanggal(v.mulai), selesai = v.selesai ? tanggal(v.selesai) : null, alasan = teks(v.alasan, 300);
    if (!id || !polaId || !["semua", "bagian", "orang"].includes(lingkup) || lingkupId === "") return ASING;
    if (!mulai || (v.selesai && !selesai) || (selesai && selesai < mulai)) return tolak(400, "Isi tanggal mulai, dan tanggal selesai sesudahnya bila ada.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(hrPakaiPola).where(eq(hrPakaiPola.id, id)), [p] = await tx.select().from(hrPola).where(eq(hrPola.id, polaId));
        if (ada) return isiSama(ada, { lingkup, lingkupId, polaId, mulai, selesai, alasan }) ? { id } : SUDAH_ADA;
        const k = lingkup === "orang" ? await muatKaryawan(lingkupId!, tx) : null, [b] = lingkup === "bagian" ? await tx.select().from(hrBagian).where(eq(hrBagian.id, lingkupId!)) : [];
        if (!p?.aktif || (lingkup === "orang" && !k) || (lingkup === "bagian" && !b?.aktif)) return BERUBAH;
        if (k?.userId === a.id) return tolak(403, "Jam kerja Anda sendiri diatur petugas lain.");
        await tx.insert(hrPakaiPola).values({ id, lingkup, lingkupId, polaId, mulai, selesai, alasan, olehNama: a.nama, pada: new Date() });
        await catat(tx, k?.id ?? null, "jadwal", `Jam kerja ${p.nama} untuk ${k ? "orang ini" : b ? `bagian ${b.nama}` : "semua karyawan"} mulai ${tanggalWita(mulai)}${selesai ? ` sampai ${tanggalWita(selesai)}` : ""}${alasan ? `. ${alasan}` : ""}`, a);
        return { id };
    });
}
export async function akhiriPakai(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), selesai = tanggal(v.selesai);
    if (!id) return ASING;
    if (!selesai) return tolak(400, "Isi hari terakhir jam kerja ini berlaku.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [x] = await tx.select().from(hrPakaiPola).where(eq(hrPakaiPola.id, id));
        if (!x) return BERUBAH;
        if (selesai < x.mulai) return tolak(400, `Jam kerja ini mulai ${tanggalWita(x.mulai)}.`);
        if (x.lingkup === "orang" && (await muatKaryawan(x.lingkupId!, tx))?.userId === a.id) return tolak(403, "Jam kerja Anda sendiri diatur petugas lain.");
        await tx.update(hrPakaiPola).set({ selesai }).where(eq(hrPakaiPola.id, id));
        await catat(tx, x.lingkup === "orang" ? x.lingkupId : null, "jadwal", `Pemakaian jam kerja berakhir ${tanggalWita(selesai)}`, a);
        return { id };
    });
}
