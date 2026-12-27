/*
 * Tujuan: Pengajuan karyawan (owner Q356, Q368-Q371): cuti, izin, sakit, lembur beserta laporan hasilnya, perubahan data, dan permintaan surat; serta jatah cuti. Atasan memutuskan dulu, lalu HRD; tanpa atasan yang punya akun langsung ke HRD. Menyetujui pengajuan sendiri harus beralasan.
 * Caller: app/api/{karyawan,saya}, ./lihat, ./saya. Uji: ./hr-pg.test.ts. Dependensi: ./aturan (alurAjuan, hariTerpakai, jatahCuti), ./dasar, ./hitung, ./orang (terapkanPribadi, simpanIsi), ./setelan.
 * Main Functions: ajukan, putuskan, ubahCuti, saldoCuti. Side Effects: tulis hr.ajuan(_event), berkas_isi, cuti_ubah, jejak; perubahan data yang disetujui ditulis ke hr.karyawan.
 */
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { hrAjuan, hrAjuanEvent, hrCutiUbah, hrKaryawan } from "@/db/schema";
import { db } from "@/lib/db";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { tanggalWita } from "@/lib/tampil";
import { JAM, JENIS_AJUAN, LANGKAH_AJUAN, PRIBADI, SEBAB_LEMBUR, STATUS_AJUAN, TIDAK_MASUK, alurAjuan, geser, hariTerpakai, jatahCuti, selisihHari, type JenisAjuan, type LangkahAjuan, type Pribadi, type StatusAjuan } from "./aturan";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, atasanPada, baris, catat, isiSama, kunci, luarMasa, masihBekerja, muatKaryawan, tolak, tolakMasa, type Aktor, type Isian, type Karyawan, type Tolak } from "./dasar";
import { jadwalOrang, muatJadwal } from "./hitung";
import { salahPribadi, simpanIsi, terapkanPribadi, uraiPribadi, type BerkasMasuk } from "./orang";
import { muatSetelan } from "./setelan";

type Oleh = { id: string; nama: string };
export type Saldo = { tahun: number; jatah: number; mulai: string; ubahan: number; terpakai: number; menunggu: number; sisa: number };
/** `null` = jatahnya atau tanggal masuknya belum diisi HRD, jadi sisanya tidak bisa dihitung. */
export async function saldoCuti(karyawanId: string, tahun: number, x: Pick<Tx, "select" | "execute"> = db): Promise<Saldo | null> {
    const s = await muatSetelan(x), [m] = await baris<{ awal: string }>(sql`SELECT to_char(awal, 'YYYY-MM-DD') AS awal FROM hr.masa_kerja WHERE karyawan_id = ${karyawanId}::uuid AND batal_alasan = '' ORDER BY mulai DESC LIMIT 1`, x), j = m && jatahCuti(tahun, m.awal, { jatah: s.jatahCuti, bulanMulai: s.cutiBulanMulai });
    if (!j) return null;
    const [r] = await baris<{ pakai: number; tunggu: number; ubah: number }>(sql`SELECT coalesce(sum(n) FILTER (WHERE status = 'disetujui'), 0)::int AS pakai, coalesce(sum(n) FILTER (WHERE status IN ('atasan', 'hrd')), 0)::int AS tunggu, (SELECT coalesce(sum(hari), 0)::int FROM hr.cuti_ubah WHERE karyawan_id = ${karyawanId}::uuid AND tahun = ${tahun}) AS ubah
        FROM (SELECT status, (SELECT count(*) FROM jsonb_array_elements_text(isi -> 'tanggal') t WHERE left(t, 4) = ${String(tahun)}) AS n FROM hr.ajuan WHERE karyawan_id = ${karyawanId}::uuid AND jenis = 'cuti') a`, x);
    return { tahun, ...j, ubahan: r.ubah, terpakai: r.pakai, menunggu: r.tunggu, sisa: j.jatah + r.ubah - r.pakai - r.tunggu };
}
const event = (tx: Tx, ajuanId: string, langkah: string, catatan: string, a: Oleh, isi: unknown = null) => tx.insert(hrAjuanEvent).values({ id: crypto.randomUUID(), ajuanId, langkah, catatan, isi, olehId: a.id, olehNama: a.nama, pada: new Date() });

type Bentuk = { dari: string | null; sampai: string | null; hari: number | null; isi: Record<string, unknown> };
async function bentuk(tx: Tx, jenis: JenisAjuan, v: Isian, k: Karyawan, hariIni: string): Promise<Bentuk | Tolak> {
    if (jenis === "surat") return { dari: null, sampai: null, hari: null, isi: {} };
    if (jenis === "data") {
        const noHp = teks(v.noHp, 30), usul = uraiPribadi(v.pribadi), salah = salahPribadi(usul), beda = Object.fromEntries((Object.keys(usul) as Pribadi[]).filter((x) => usul[x] !== k.pribadi[x]).map((x) => [x, usul[x]]));
        if (salah) return tolak(400, salah);
        if (noHp && !/^[0-9+ -]{8,30}$/.test(noHp)) return tolak(400, "Nomor ponsel hanya berisi angka.");
        if ((!noHp || noHp === k.noHp) && !Object.keys(beda).length) return tolak(400, "Belum ada yang berubah dari data yang tersimpan.");
        return { dari: null, sampai: null, hari: null, isi: { ...(noHp && noHp !== k.noHp ? { noHp } : {}), pribadi: beda } };
    }
    const dari = tanggal(v.dari), sampai = jenis === "lembur" ? dari : tanggal(v.sampai) || dari;
    if (!dari || sampai < dari) return tolak(400, "Isi tanggalnya dengan benar.");
    if (selisihHari(hariIni, sampai) > 366 || selisihHari(dari, sampai) > 180) return tolak(400, "Tanggalnya terlalu jauh.");
    if (jenis === "lembur") {
        const mulai = teks(v.mulai, 5), selesai = teks(v.selesai, 5), pekerjaan = teks(v.pekerjaan, 300), sebab = teks(v.sebab, 20);
        if (dari < geser(hariIni, -3)) return tolak(400, "Lembur diajukan paling lambat tiga hari sesudahnya.");
        if (!JAM.test(mulai) || !JAM.test(selesai) || mulai === selesai || !pekerjaan || !Object.hasOwn(SEBAB_LEMBUR, sebab)) return tolak(400, "Isi jam mulai, perkiraan jam selesai, pekerjaan, dan sebab lemburnya.");
        return { dari, sampai, hari: null, isi: { mulai, selesai, pekerjaan, sebab } };
    }
    if (jenis === "cuti" ? dari < hariIni : dari < geser(hariIni, -14)) return tolak(400, jenis === "cuti" ? "Cuti diajukan sebelum tanggalnya." : "Pengajuan untuk tanggal yang sudah lewat paling lama 14 hari.");
    const [bentrok] = await baris<{ nomor: string; jenis: JenisAjuan; dari: string; sampai: string }>(sql`SELECT nomor, jenis, to_char(dari, 'YYYY-MM-DD') AS dari, to_char(sampai, 'YYYY-MM-DD') AS sampai FROM hr.ajuan WHERE karyawan_id = ${k.id}::uuid AND jenis IN ('cuti', 'izin', 'sakit') AND status IN ('atasan', 'hrd', 'disetujui') AND dari <= ${sampai}::date AND sampai >= ${dari}::date LIMIT 1`, tx);
    if (bentrok) return tolak(409, `Tanggal itu sudah ada di ${bentrok.nomor}: ${JENIS_AJUAN[bentrok.jenis].toLowerCase()} ${tanggalWita(bentrok.dari)} sampai ${tanggalWita(bentrok.sampai)}.`);
    const jadwal = await muatJadwal(dari, sampai, tx), p = hariTerpakai(dari, sampai, jadwalOrang(jadwal, k.id), jadwal.kalender);
    if (!p.hari.length) return tolak(400, "Tidak ada hari kerja pada tanggal yang dipilih.");
    if (jenis === "cuti") for (const tahun of new Set(p.hari.map((t) => Number(t.slice(0, 4))))) {
        const s = await saldoCuti(k.id, tahun, tx), perlu = p.hari.filter((t) => t.startsWith(String(tahun))).length;
        if (s && p.hari.some((t) => t.startsWith(String(tahun)) && t < s.mulai)) return tolak(409, `Hak cutinya mulai ${tanggalWita(s.mulai)}. Sebelum itu ajukan sebagai izin.`);
        if (s && perlu > s.sisa) return tolak(409, `Sisa cuti ${tahun} tinggal ${Math.max(0, s.sisa)} hari, sedangkan pengajuan ini memakai ${perlu} hari. Selebihnya bisa diajukan sebagai izin.`);
    }
    return { dari, sampai, hari: p.hari.length, isi: { tanggal: p.hari, ...(p.belum ? { tanpaJadwal: true } : {}) } };
}
/** Sidik seluruh isian. Kiriman ulang yang sudah diubah tidak boleh dijawab "tersimpan" padahal yang tersimpan isi lamanya. */
const sidikAjuan = (v: Isian, f: BerkasMasuk | null) => createHash("sha256").update(JSON.stringify([...["jenis", "alasan", "penggantiId", "dari", "sampai", "mulai", "selesai", "pekerjaan", "sebab", "noHp"].map((x) => teks(v[x], 500)), uraiPribadi(v.pribadi)])).update(f?.isi ?? "").digest("hex");
export async function ajukan(v: Isian, f: BerkasMasuk | null, k: Karyawan, a: Oleh, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), jenis = teks(v.jenis, 20) as JenisAjuan, alasan = teks(v.alasan, 500), penggantiId = v.penggantiId ? idSah(v.penggantiId) : null, sidik = sidikAjuan(v, f);
    if (!id || !Object.hasOwn(JENIS_AJUAN, jenis) || (v.penggantiId && !penggantiId) || (f && (jenis === "lembur" || jenis === "surat"))) return ASING;
    // Mengajukannya untuk orang lain akan memberi tahu isian mana yang sama dengan data pribadinya.
    if (jenis === "data" && k.userId !== a.id) return tolak(400, "Data karyawan diubah langsung di profilnya, bukan lewat pengajuan.");
    if (!alasan) return tolak(400, jenis === "surat" ? "Tulis surat apa yang dibutuhkan dan untuk keperluan apa." : "Isi alasannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [lama] = await tx.select().from(hrAjuan).where(eq(hrAjuan.id, id));
        if (lama) {
            if (lama.karyawanId !== k.id) return SUDAH_ADA;
            const [e] = await tx.select({ isi: hrAjuanEvent.isi }).from(hrAjuanEvent).where(and(eq(hrAjuanEvent.ajuanId, id), eq(hrAjuanEvent.langkah, "ajukan")));
            return (e?.isi as { sidik?: string } | null)?.sidik === sidik ? { id, nomor: lama.nomor, status: lama.status } : tolak(409, `Pengajuan ini sudah terkirim dengan isi sebelumnya, nomor ${lama.nomor}. Tutup isian ini, lalu periksa di daftar pengajuan.`);
        }
        const luar = await luarMasa(k.id, hariIni, tx);
        if (luar) return tolakMasa(luar);
        if (penggantiId && (penggantiId === k.id || !await muatKaryawan(penggantiId, tx))) return BERUBAH;
        const b = await bentuk(tx, jenis, v, k, hariIni);
        if ("galat" in b) return b;
        const isi = f ? await simpanIsi(tx, f, a) : null;
        if (isi && "galat" in isi) return isi;
        const atasan = jenis === "data" || jenis === "surat" ? null : await atasanPada(tx, k.id, hariIni), status: StatusAjuan = atasan ? "atasan" : "hrd", thn = hariIni.slice(0, 4), pada = new Date();
        const [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substring(nomor from 9)::int), 0) + 1 AS n FROM hr.ajuan WHERE nomor LIKE ${`AJ-${thn}-%`}`, tx), nomor = `AJ-${thn}-${String(n).padStart(4, "0")}`;
        await tx.insert(hrAjuan).values({ id, nomor, karyawanId: k.id, jenis, ...b, alasan, penggantiId, lampiranId: isi?.id ?? null, atasanId: atasan?.id ?? null, status, dibuatPada: pada, diubahPada: pada });
        await event(tx, id, "ajukan", alasan, a, { sidik });
        return { id, nomor, status, hari: b.hari, atasan: atasan?.nama ?? "" };
    });
}

/** `saya` = karyawan milik akun yang memutuskan, bila ada. */
export async function putuskan(v: Isian, a: Aktor, saya: Karyawan | null, hariIni: string): Promise<object | Tolak> {
    const id = idSah(v.id), langkah = teks(v.langkah, 20) as LangkahAjuan, catatan = teks(v.catatan, 500);
    if (!id || !Object.hasOwn(LANGKAH_AJUAN, langkah)) return ASING;
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [x] = await tx.select().from(hrAjuan).where(eq(hrAjuan.id, id)), pihak = { pemohon: Boolean(saya && x?.karyawanId === saya.id), atasan: Boolean(saya && x?.atasanId === saya.id) && (await baris<{ ya: boolean }>(sql`SELECT ${masihBekerja(sql`${saya!.id}::uuid`, hariIni)} AS ya`, tx))[0].ya, hrd: a.kelola, wakil: a.kelola && langkah === "lapor" && Boolean(x) && !(await muatKaryawan(x.karyawanId, tx))?.userId };
        if (!x || !(pihak.pemohon || pihak.atasan || pihak.hrd)) return TIADA;
        const ke = LANGKAH_AJUAN[langkah].ke;
        // Ketukan kedua sesudah sinyal putus: sudah sampai di keadaan yang diminta.
        if (x.status === ke && (await tx.select({ id: hrAjuanEvent.id }).from(hrAjuanEvent).where(and(eq(hrAjuanEvent.ajuanId, id), eq(hrAjuanEvent.langkah, langkah), eq(hrAjuanEvent.olehId, a.id)))).length) return { id, status: ke };
        const salah = alurAjuan(x, langkah, pihak, hariIni, catatan);
        if (salah) return tolak(409, salah);
        let isi: Record<string, unknown> | null = null;
        if (langkah === "lapor") {
            const mulai = teks(v.mulai, 5), selesai = teks(v.selesai, 5), hasil = teks(v.hasil, 500);
            if (x.dari! > hariIni) return tolak(409, "Lemburnya belum berlangsung.");
            if (!JAM.test(mulai) || !JAM.test(selesai) || mulai === selesai || !hasil) return tolak(400, "Isi jam sebenarnya dan hasil pekerjaannya.");
            isi = { mulai, selesai, hasil };
        }
        if (langkah === "setuju_hrd" && x.jenis === "data") {
            const k = await muatKaryawan(x.karyawanId, tx), usul = (x.isi.pribadi ?? {}) as Partial<Record<Pribadi, string>>, ada = Object.keys(usul).length > 0, noHp = typeof x.isi.noHp === "string" ? x.isi.noHp : null;
            if (!k) return TIADA;
            if (ada && !a.pribadi) return tolak(403, `Pengajuan ini mengubah ${Object.keys(usul).map((u) => PRIBADI[u as Pribadi].toLowerCase()).join(", ")}. Hanya petugas yang boleh melihat data pribadi yang bisa menyetujuinya.`);
            if (noHp) await tx.update(hrKaryawan).set({ noHp, diubahPada: new Date() }).where(eq(hrKaryawan.id, k.id));
            if (ada) await terapkanPribadi(tx, k, { ...k.pribadi, ...usul }, a);
        }
        await tx.update(hrAjuan).set({ status: ke, diubahPada: new Date(), ...(isi ? { isi: { ...x.isi, nyata: isi } } : {}) }).where(eq(hrAjuan.id, id));
        await event(tx, id, langkah, catatan, a, isi);
        const rentang = x.dari ? ` ${tanggalWita(x.dari)}${x.sampai !== x.dari ? ` sampai ${tanggalWita(x.sampai)}` : ""}` : "";
        if (["disetujui", "ditolak", "selesai", "batal"].includes(ke) && langkah !== "kembalikan") await catat(tx, x.karyawanId, "ajuan", `${JENIS_AJUAN[x.jenis]}${rentang} (${x.nomor}) ${STATUS_AJUAN[ke].toLowerCase()}`, a);
        return { id, status: ke };
    });
}
export async function ubahCuti(v: Isian, a: Aktor): Promise<object | Tolak> {
    const id = idSah(v.id), karyawanId = idSah(v.karyawanId), tahun = Number(v.tahun), hari = Number(v.hari), alasan = teks(v.alasan, 300);
    if (!id || !karyawanId) return ASING;
    if (!Number.isInteger(tahun) || tahun < 2020 || tahun > 2100 || !Number.isInteger(hari) || !hari || Math.abs(hari) > 365 || !alasan) return tolak(400, "Isi tahun, jumlah hari yang ditambah atau dikurangi, dan alasannya.");
    return db.transaction(async (tx) => {
        await kunci(tx);
        const [ada] = await tx.select().from(hrCutiUbah).where(eq(hrCutiUbah.id, id)), isi = { karyawanId, tahun, hari, alasan }, k = await muatKaryawan(karyawanId, tx);
        if (ada) return isiSama(ada, isi) ? { id } : SUDAH_ADA;
        if (!k) return TIADA;
        if (k.userId === a.id) return tolak(403, "Jatah cuti Anda sendiri diubah petugas lain.");
        await tx.insert(hrCutiUbah).values({ id, ...isi, olehNama: a.nama, pada: new Date() });
        await catat(tx, karyawanId, "cuti", `Jatah cuti ${tahun} ${hari > 0 ? "ditambah" : "dikurangi"} ${Math.abs(hari)} hari: ${alasan}`, a);
        return { id };
    });
}
export const hariTidakMasuk = (j: JenisAjuan) => TIDAK_MASUK.includes(j);
