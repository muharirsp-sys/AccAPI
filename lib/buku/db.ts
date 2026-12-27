/*
 * Tujuan: Yang dicatat orang di Tutup Buku (owner Q559-Q586): setelan, penjelasan selisih, pernyataan dan pengecualian syarat, pengajuan dan pengesahan masa, pemeriksaan jurnal, rancangan jurnal koreksi, dan aturan akun.
 *   Tidak ada catatan yang ditimpa atau dihapus; perubahan ditambahkan sebagai catatan baru. Mengesahkan pengajuan sendiri boleh asal beralasan (BL-10). Rancangan jurnal dibukukan orang di Accurate, lalu nomornya dicocokkan di sini.
 * Caller: app/api/tutup-buku, ./lihat. Uji: ./buku-pg.test.ts. Dependensi: ./aturan, ./cocok, ./setelan, ./syarat, lib/gudang/{aturan,db}, lib/pemulihan/jejak.
 * Main Functions: akunBuku, simpanSetelan, jelaskanSelisih, isiSyarat, ajukan, putuskan, bukaLagi, periksaJurnal, rancangJurnal, putusRancangan, bukukan, usulAturan, putusAturan, statusSemua.
 * Side Effects: tulis app_setting('buku'), cocok_catatan, tutup_isi, tutup_buku_event, jurnal_periksa, jurnal_rancang, akun_aturan, kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { and, eq, sql } from "drizzle-orm";
import { akunAturan, appSetting, cocokCatatan, jurnalPeriksa, jurnalRancang, tutupBukuEvent, tutupIsi } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { SUDAH_ADA, baris, isiSama, tolak, type Tolak } from "@/lib/gudang/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { BULAN, BULAN_AWAL, IZIN_BUKU, IZIN_BUKU_SEMUA, MASA, PEMBULATAN, SYARAT, akhirBulan, bulanMasa, daftarAkun, namaMasa, sidikJurnal, statusMasa, uraiBarisJurnal, type JenisEvent, type StatusMasa } from "./aturan";
import { COCOK, cocokKas, muatCocok, type JenisCocok } from "./cocok";
import { KUNCI_SETELAN, muatSetelan, uraiSetelan } from "./setelan";
import { muatSyarat, penghalang, ringkasSyarat, sidikMasa } from "./syarat";

type Isian = Record<string, unknown>;
export type Aktor = { id: string; nama: string; catat: boolean; setuju: boolean; atur: boolean };
type Sesi = { user: { id: string; name?: string | null } };
export function akunBuku(session: Sesi, izin: ReadonlySet<string>): Aktor | null {
    if (!IZIN_BUKU_SEMUA.some((k) => izin.has(k))) return null;
    return { id: session.user.id, nama: session.user.name ?? session.user.id, catat: izin.has(IZIN_BUKU.catat), setuju: izin.has(IZIN_BUKU.setuju), atur: izin.has(IZIN_BUKU.atur) };
}
const BERUBAH = tolak(409, "Data ini baru saja berubah. Muat ulang layar, lalu periksa lagi."), ASING = tolak(400, "Isian ini tidak dikenal. Muat ulang layar."), SENDIRI = tolak(400, "Ini usulan Anda sendiri. Tulis alasan menyetujuinya.");
const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('tutup_buku'))`);
const catat = (tx: Tx, entity: string, id: string, aksi: string, a: Aktor, isi: unknown) => tulisJejak(tx, `buku_${entity}`, id, aksi, a, isi);
const uang = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e14 ? Math.round(v * 100) / 100 : null);

// ---------------------------------------------------------------- setelan
export async function simpanSetelan(b: Isian, a: Aktor): Promise<object | Tolak> {
    return db.transaction(async (tx) => {
        await kunci(tx);
        const lama = await muatSetelan(tx), isi = uraiSetelan(b, new Set((await baris<{ a: string }>(sql`SELECT DISTINCT akun AS a FROM akun_saldo`, tx)).map((r) => r.a))), pada = new Date();
        if (lama.versi !== teks(b.versi, 40)) return BERUBAH;
        if (!isi) return tolak(400, "Ada isian yang belum benar. Batas hari syarat 1 sampai 28, umur akun perantara 1 sampai 365 hari, dan tiap syarat harus bernama.");
        const nilai = { value: JSON.stringify({ ...isi, olehNama: a.nama }), updatedBy: a.id, updatedAt: pada };
        await tx.insert(appSetting).values({ key: KUNCI_SETELAN, ...nilai }).onConflictDoUpdate({ target: appSetting.key, set: nilai });
        await catat(tx, "setelan", KUNCI_SETELAN, "ubah", a, { lama, baru: isi });
        return { versi: pada.toISOString() };
    });
}

// ---------------------------------------------------------------- penjelasan selisih (Q554)
export async function jelaskanSelisih(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), jenis = teks(b.jenis, 20) as JenisCocok, kode = teks(b.kunci, 120), bulan = teks(b.bulan, 7), selisih = uang(b.selisih), sebab = teks(b.sebab), pic = teks(b.pic, 80), target = tanggal(b.target), bukti = teks(b.bukti);
    if (!id || !Object.hasOwn(COCOK, jenis) || !kode || selisih === null || !BULAN.test(bulan)) return ASING;
    if (!sebab || !pic || !target || target < hariIni) return tolak(400, "Isi sebabnya, penanggung jawab, dan target selesai mulai hari ini.");
    const akhir = akhirBulan(bulan), setelan = await muatSetelan();
    const kini = jenis === "kas" ? (await cocokKas(akhir, hariIni, new Set(Object.keys(setelan.perantara)))).find((r) => r.akun === kode && r.buku !== null && r.saldo !== null) : (await muatCocok(akhir, hariIni)).beda.find((r) => r.jenis === jenis && r.kunci === kode);
    const ada = kini && Math.round(("selisih" in kini ? kini.selisih : kini.buku! - kini.saldo!) * 100) / 100;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(cocokCatatan).where(eq(cocokCatatan.id, id));
        if (lama) return isiSama({ ...lama, selisih: Number(lama.selisih) }, { jenis, kunci: kode, selisih, sebab, pic, target, bukti }) ? { id } : SUDAH_ADA;
        if (ada === undefined || Math.abs(ada - selisih) >= PEMBULATAN) return BERUBAH;
        await tx.insert(cocokCatatan).values({ id, jenis, kunci: kode, selisih, sebab, pic, target, bukti, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "selisih", id, "jelaskan", a, { jenis, kunci: kode, selisih, sebab, pic, target, bukti });
        return { id };
    });
}

// ---------------------------------------------------------------- syarat dan masa (Q578-Q585)
export type Kejadian = { id: string; masa: string; jenis: JenisEvent; alasan: string; olehId: string; olehNama: string; pada: string; sidik: string };
const EVENT = sql`id::text AS id, masa, jenis, alasan, oleh_id AS "olehId", oleh_nama AS "olehNama", to_char(pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pada, coalesce(isi ->> 'sidik', '') AS sidik`;
export const riwayatMasa = (masa: string, x: Pick<Tx, "execute"> = db) => baris<Kejadian>(sql`SELECT ${EVENT} FROM tutup_buku_event WHERE masa = ${masa} ORDER BY tutup_buku_event.pada DESC`, x);
export async function statusSemua(x: Pick<Tx, "execute"> = db): Promise<Map<string, Kejadian & { status: StatusMasa }>> {
    return new Map((await baris<Kejadian>(sql`SELECT DISTINCT ON (masa) ${EVENT} FROM tutup_buku_event ORDER BY masa, tutup_buku_event.pada DESC`, x)).map((e) => [e.masa, { ...e, status: statusMasa(e.jenis) }]));
}
export async function isiSyarat(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), bulan = teks(b.bulan, 7), kode = teks(b.syarat, 40), hasil = teks(b.hasil, 20), sidik = teks(b.sidik, 200), penjelasan = teks(b.penjelasan), risiko = teks(b.risiko), bukti = teks(b.bukti), pic = teks(b.pic, 80), target = tanggal(b.target) || null, nilai = b.nilai === null || b.nilai === undefined ? null : uang(b.nilai);
    if (!id || !BULAN.test(bulan) || bulan < BULAN_AWAL || bulan > hariIni.slice(0, 7) || (hasil !== "selesai" && hasil !== "dikecualikan" && hasil !== "dicabut")) return ASING;
    if (!penjelasan) return tolak(400, "Tulis penjelasannya.");
    if (hasil === "dikecualikan" && (!risiko || !pic || !target || target < hariIni)) return tolak(400, "Pengecualian harus memuat risikonya, penanggung jawab, dan target selesai mulai hari ini.");
    const otomatis = Object.hasOwn(SYARAT, kode);
    if (otomatis && hasil === "selesai") return tolak(400, "Syarat ini dihitung dari data dan beres sendiri. Yang bisa ditulis hanya pengecualiannya.");
    const kini = (await muatSyarat(bulan, hariIni, await muatSetelan())).find((s) => s.kunci === kode);
    if (!kini) return ASING;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(tutupIsi).where(eq(tutupIsi.id, id));
        if (lama) return isiSama({ ...lama, nilai: lama.nilai === null ? null : Number(lama.nilai) }, { bulan, syarat: kode, hasil, penjelasan, risiko, bukti, pic, target, nilai }) ? { id } : SUDAH_ADA;
        if (((await statusSemua(tx)).get(bulan)?.status ?? "terbuka") !== "terbuka") return tolak(409, `${namaMasa(bulan)} sudah diajukan atau ditutup, jadi syaratnya tidak bisa diubah.`);
        if (hasil === "dicabut" ? !kini.pernyataan : otomatis && kini.keadaan!.jumlah === 0) return BERUBAH;
        if (hasil === "dikecualikan" && otomatis && kini.keadaan!.sidik !== sidik) return tolak(409, "Isinya baru saja berubah. Muat ulang layar, lalu periksa lagi sebelum mengecualikan.");
        await tx.insert(tutupIsi).values({ id, bulan, syarat: kode, hasil, sidik: hasil === "dikecualikan" ? sidik : "", nilai, penjelasan, risiko, bukti, pic, target, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "syarat", `${bulan}:${kode}`, hasil, a, { penjelasan, risiko, bukti, pic, target, nilai });
        return { id };
    });
}
export async function ajukan(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), masa = teks(b.masa, 7), alasan = teks(b.alasan);
    if (!id || !MASA.test(masa) || bulanMasa(masa)[0] < BULAN_AWAL) return ASING;
    const bulan = bulanMasa(masa), nama = namaMasa(masa);
    if (hariIni <= akhirBulan(bulan.at(-1)!)) return tolak(409, `${nama} belum berakhir.`);
    const satu = BULAN.test(masa), s = satu ? await muatSyarat(masa, hariIni, await muatSetelan()) : [], tahan = penghalang(s);
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(tutupBukuEvent).where(eq(tutupBukuEvent.id, id));
        if (lama) return lama.masa === masa && lama.jenis === "ajukan" ? { id } : SUDAH_ADA;
        const status = await statusSemua(tx);
        if ((status.get(masa)?.status ?? "terbuka") !== "terbuka") return BERUBAH;
        const belum = satu ? [] : bulan.filter((m) => status.get(m)?.status !== "ditutup");
        if (belum.length) return tolak(409, `Bulan yang belum ditutup: ${belum.map(namaMasa).join(", ")}.`);
        if (tahan.length) return tolak(409, `${tahan.length} syarat belum beres: ${tahan.slice(0, 3).map((x) => x.nama).join("; ")}${tahan.length > 3 ? "; dan lainnya" : ""}.`);
        if (satu && sidikMasa(s) !== teks(b.sidik, 40)) return BERUBAH;
        await tx.insert(tutupBukuEvent).values({ id, masa, jenis: "ajukan", alasan, isi: { sidik: satu ? sidikMasa(s) : "", syarat: s.map(ringkasSyarat) }, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "masa", masa, "ajukan", a, { alasan, syarat: s.map(ringkasSyarat) });
        return { id };
    });
}
/** Mengesahkan atau mengembalikan pengajuan yang tampil di layar (`ajuan`); pengajuan ulang yang belum dilihat tidak ikut. Yang disahkan harus sama dengan yang diajukan; bila datanya berubah sesudah diajukan, pengajuannya dikembalikan dulu. */
export async function putuskan(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), ajuan = idSah(b.ajuan), masa = teks(b.masa, 7), setuju = b.setuju, alasan = teks(b.alasan);
    if (!id || !ajuan || !MASA.test(masa) || typeof setuju !== "boolean") return ASING;
    if (!setuju && !alasan) return tolak(400, "Tulis yang harus dibetulkan.");
    const jenis = setuju ? "sahkan" as const : "tolak" as const, satu = BULAN.test(masa), s = satu && setuju ? await muatSyarat(masa, hariIni, await muatSetelan()) : [];
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(tutupBukuEvent).where(eq(tutupBukuEvent.id, id));
        if (lama) return lama.masa === masa && lama.jenis === jenis && lama.alasan === alasan ? { id } : SUDAH_ADA;
        const semua = await statusSemua(tx), e = semua.get(masa);
        if (e?.status !== "diajukan" || e.id !== ajuan) return BERUBAH;
        if (setuju && e.olehId === a.id && !alasan) return tolak(400, "Ini pengajuan Anda sendiri. Tulis alasan mengesahkannya.");
        if (setuju && !satu && bulanMasa(masa).some((m) => semua.get(m)?.status !== "ditutup")) return tolak(409, "Salah satu bulannya dibuka kembali sesudah diajukan. Kembalikan pengajuan ini dulu.");
        if (setuju && satu && sidikMasa(s) !== e.sidik) return tolak(409, `Datanya berubah sesudah diajukan${penghalang(s).length ? `: ${penghalang(s)[0].nama.toLowerCase()} belum beres` : ""}. Kembalikan pengajuan ini supaya diperiksa lagi.`);
        // Saldo akhir masa ikut disimpan, supaya perubahan sesudah ditutup bisa dibandingkan.
        const saldo = setuju ? await baris<{ akun: string; nama: string; saldo: number }>(sql`SELECT akun, nama, saldo::float8 AS saldo FROM akun_saldo WHERE tanggal = ${akhirBulan(bulanMasa(masa).at(-1)!)}::date AND saldo <> 0 ORDER BY akun`, tx) : [];
        await tx.insert(tutupBukuEvent).values({ id, masa, jenis, alasan, isi: setuju ? { sidik: e.sidik, syarat: s.map(ringkasSyarat), saldo } : null, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "masa", masa, jenis, a, { alasan });
        return { id };
    });
}
export async function bukaLagi(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), masa = teks(b.masa, 7), alasan = teks(b.alasan);
    if (!id || !MASA.test(masa)) return ASING;
    if (!alasan) return tolak(400, "Tulis alasan membukanya kembali.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(tutupBukuEvent).where(eq(tutupBukuEvent.id, id));
        if (lama) return lama.masa === masa && lama.jenis === "buka" && lama.alasan === alasan ? { id } : SUDAH_ADA;
        const semua = await statusSemua(tx), atas = BULAN.test(masa) ? [...semua.values()].find((e) => !BULAN.test(e.masa) && e.status !== "terbuka" && bulanMasa(e.masa).includes(masa)) : undefined;
        if (semua.get(masa)?.status !== "ditutup") return BERUBAH;
        if (atas) return tolak(409, `${namaMasa(atas.masa)} sudah diajukan atau ditutup. Buka itu dulu.`);
        await tx.insert(tutupBukuEvent).values({ id, masa, jenis: "buka", alasan, isi: null, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "masa", masa, "buka", a, { alasan });
        return { id };
    });
}

// ---------------------------------------------------------------- jurnal (Q560-Q565)
export async function periksaJurnal(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), jurnalId = Number(b.jurnalId), sidik = teks(b.sidik, 80), hasil = teks(b.hasil, 10), catatan = teks(b.catatan);
    if (!id || !Number.isSafeInteger(jurnalId) || (hasil !== "sesuai" && hasil !== "salah")) return ASING;
    if (hasil === "salah" && !catatan) return tolak(400, "Tulis apa yang salah dan bagaimana membetulkannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(jurnalPeriksa).where(eq(jurnalPeriksa.id, id));
        if (lama) return isiSama(lama, { jurnalId, sidik, hasil, catatan }) ? { id } : SUDAH_ADA;
        const [j] = await baris<{ nomor: string; total: number; diubah: string | null; isi: boolean }>(sql`SELECT nomor, total::float8 AS total, to_char(diubah_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS diubah, isi_total IS NOT NULL AS isi FROM jurnal_daftar WHERE id = ${jurnalId}`, tx);
        if (!j) return tolak(404, "Jurnalnya sudah tidak ada di Accurate. Muat ulang layar.");
        if (sidikJurnal(j.total, j.diubah) !== sidik) return tolak(409, "Jurnal ini baru saja diubah di Accurate. Muat ulang layar, lalu periksa lagi.");
        if (!j.isi) return tolak(409, "Akun jurnal ini belum terbaca. Tunggu beberapa menit, lalu periksa.");
        await tx.insert(jurnalPeriksa).values({ id, jurnalId, nomor: j.nomor, sidik, hasil, catatan, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await catat(tx, "jurnal", String(jurnalId), hasil, a, { nomor: j.nomor, catatan });
        return { id };
    });
}
export const muatAkunNama = async (x: Pick<Tx, "execute"> = db) => new Map((await baris<{ akun: string; nama: string }>(sql`SELECT akun, nama FROM akun_saldo WHERE tanggal = (SELECT max(tanggal) FROM akun_saldo) ORDER BY akun`, x)).map((r) => [r.akun, r.nama]));
export async function rancangJurnal(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), tgl = tanggal(b.tanggal), divisi = teks(b.divisi, 80).toUpperCase(), keterangan = teks(b.keterangan, 300), alasan = teks(b.alasan), bukti = teks(b.bukti), asal = teks(b.asal, 120);
    if (!id || !tgl) return tolak(400, "Isi tanggal jurnalnya.");
    if (!divisi || !keterangan || !alasan) return tolak(400, "Isi divisi, keterangan jurnal, dan alasannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const u = uraiBarisJurnal(b.baris, await muatAkunNama(tx));
        if ("error" in u) return tolak(400, u.error);
        const [lama] = await tx.select().from(jurnalRancang).where(eq(jurnalRancang.id, id));
        if (lama) return isiSama({ ...lama, nilai: Number(lama.nilai) }, { tanggal: tgl, divisi, keterangan, alasan, bukti, asal, baris: u.baris }) ? { id } : SUDAH_ADA;
        if (!(await baris(sql`SELECT 1 FROM branch WHERE upper(btrim(name)) = ${divisi} LIMIT 1`, tx)).length) return tolak(400, "Pilih divisi yang ada di Accurate.");
        if ((await statusSemua(tx)).get(tgl.slice(0, 7))?.status === "ditutup") return tolak(409, `${namaMasa(tgl.slice(0, 7))} sudah ditutup. Pakai tanggal di bulan yang masih terbuka, atau buka bulannya dulu.`);
        await tx.insert(jurnalRancang).values({ id, asal, tanggal: tgl, divisi, keterangan, alasan, bukti, baris: u.baris, nilai: u.nilai, usulId: a.id, usulNama: a.nama, usulPada: new Date() });
        await catat(tx, "rancangan", id, "usul", a, { tanggal: tgl, divisi, keterangan, alasan, baris: u.baris });
        return { id };
    });
}
export async function putusRancangan(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), setuju = b.setuju, alasan = teks(b.alasan);
    if (!id || typeof setuju !== "boolean") return ASING;
    if (!setuju && !alasan) return tolak(400, "Tulis alasan menolaknya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(jurnalRancang).where(eq(jurnalRancang.id, id));
        if (!r) return ASING;
        if (r.status !== "usulan") return BERUBAH;
        if (setuju && r.usulId === a.id && !alasan) return SENDIRI;
        await tx.update(jurnalRancang).set({ status: setuju ? "disetujui" : "ditolak", putusNama: a.nama, putusPada: new Date(), putusAlasan: alasan }).where(eq(jurnalRancang.id, id));
        await catat(tx, "rancangan", id, setuju ? "setujui" : "tolak", a, { alasan });
        return { id };
    });
}
/** Rancangan yang sudah ditulis orang di Accurate: jurnalnya harus sudah terbaca di sini dan akun serta nilainya sama. Tanpa nomor = dibatalkan pengusulnya. */
export async function bukukan(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), nomor = teks(b.nomor, 60).toUpperCase(), alasan = teks(b.alasan);
    if (!id || (!nomor && !alasan)) return tolak(400, "Isi nomor jurnalnya di Accurate, atau alasan membatalkan rancangan ini.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(jurnalRancang).where(eq(jurnalRancang.id, id));
        if (!r) return ASING;
        if (r.status !== "disetujui" && !(r.status === "usulan" && !nomor)) return BERUBAH;
        if (!nomor) {
            if (r.usulId !== a.id && !a.setuju) return tolak(403, "Hanya pengusul atau yang menyetujui yang bisa membatalkan rancangan ini.");
            await tx.update(jurnalRancang).set({ status: "batal", putusAlasan: alasan }).where(eq(jurnalRancang.id, id));
            await catat(tx, "rancangan", id, "batal", a, { alasan });
            return { id };
        }
        const [j] = await baris<{ id: number; tanggal: string; isi: { akun: string; nilai: number }[] | null; dipakai: boolean }>(sql`SELECT d.id::float8 AS id, d.tanggal::text AS tanggal, CASE WHEN d.isi_total IS NOT NULL THEN (SELECT jsonb_agg(jsonb_build_object('akun', akun, 'nilai', nilai::float8)) FROM jurnal_isi WHERE jurnal_id = d.id) END AS isi,
            EXISTS (SELECT 1 FROM jurnal_rancang x WHERE x.nomor_jurnal = d.nomor AND x.status = 'dibukukan') AS dipakai FROM jurnal_daftar d WHERE upper(d.nomor) = ${nomor} AND d.jenis = 'tangan' ORDER BY d.id DESC LIMIT 1`, tx);
        if (!j) return tolak(404, "Jurnal itu belum terbaca dari Accurate. Yang baru dibuat terbaca paling lama sekitar 10 menit di luar jam sinkron.");
        if (j.dipakai) return tolak(409, "Nomor jurnal itu sudah dipakai rancangan lain.");
        if (!j.isi) return tolak(409, "Akun jurnal itu belum terbaca. Coba lagi beberapa menit lagi.");
        const jumlah = (x: readonly { akun: string; nilai: number }[]) => { const m = new Map<string, number>(); for (const y of x) m.set(y.akun, (m.get(y.akun) ?? 0) + y.nilai); return m; }, rencana = jumlah(r.baris), nyata = jumlah(j.isi);
        const beda = [...new Set([...rencana.keys(), ...nyata.keys()])].filter((k) => Math.abs((rencana.get(k) ?? 0) - (nyata.get(k) ?? 0)) >= 0.01);
        if (beda.length) return tolak(409, `Jurnal itu berbeda dengan rancangannya di akun ${beda.slice(0, 3).join(", ")}. Betulkan di Accurate, atau batalkan rancangan ini.`);
        if (j.tanggal !== r.tanggal) return tolak(409, "Tanggal jurnal itu berbeda dengan rancangannya. Betulkan di Accurate, atau batalkan rancangan ini.");
        await tx.update(jurnalRancang).set({ status: "dibukukan", nomorJurnal: nomor, bukuNama: a.nama, bukuPada: new Date() }).where(and(eq(jurnalRancang.id, id), eq(jurnalRancang.status, "disetujui")));
        await catat(tx, "rancangan", id, "bukukan", a, { nomor });
        return { id };
    });
}
/** Aturan akun (Q563): kata di keterangan jurnal dan akun yang seharusnya dipakai, dengan masa berlaku. */
export async function usulAturan(b: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), kata = teks(b.kata, 80), divisi = teks(b.divisi, 80).toUpperCase(), akun = daftarAkun(teks(b.akun, 200)), alasan = teks(b.alasan), mulai = tanggal(b.mulai), sampai = b.sampai ? tanggal(b.sampai) : null;
    if (!id || (b.sampai && !sampai)) return ASING;
    if (kata.length < 3 || !akun.length || !alasan || !mulai || (sampai && sampai < mulai)) return tolak(400, "Isi kata kunci sedikitnya 3 huruf, akunnya, alasan, dan masa berlaku yang benar.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const nama = await muatAkunNama(tx), isi = { kata, divisi, akun: akun.join(","), alasan, mulai, sampai };
        if (akun.some((x) => !nama.has(x))) return tolak(400, "Pilih akun yang ada di Accurate.");
        const [lama] = await tx.select().from(akunAturan).where(eq(akunAturan.id, id));
        if (lama) return isiSama(lama, isi) ? { id } : SUDAH_ADA;
        await tx.insert(akunAturan).values({ id, ...isi, usulId: a.id, usulNama: a.nama, usulPada: new Date() });
        await catat(tx, "aturan", id, "usul", a, isi);
        return { id };
    });
}
export async function putusAturan(b: Isian, hariIni: string, a: Aktor): Promise<object | Tolak> {
    const id = idSah(b.id), aksi = teks(b.putusan, 10), alasan = teks(b.alasan);
    if (!id || !["setuju", "tolak", "akhiri"].includes(aksi)) return ASING;
    if (aksi !== "setuju" && !alasan) return tolak(400, "Tulis alasannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [r] = await tx.select().from(akunAturan).where(eq(akunAturan.id, id));
        if (!r) return ASING;
        if (r.status !== (aksi === "akhiri" ? "berlaku" : "usulan")) return BERUBAH;
        if (aksi === "setuju" && r.usulId === a.id && !alasan) return SENDIRI;
        await tx.update(akunAturan).set(aksi === "akhiri" ? { sampai: hariIni < r.mulai ? r.mulai : hariIni } : { status: aksi === "setuju" ? "berlaku" : "ditolak", putusNama: a.nama, putusPada: new Date(), putusAlasan: alasan }).where(eq(akunAturan.id, id));
        await catat(tx, "aturan", id, aksi, a, { alasan });
        return { id };
    });
}
