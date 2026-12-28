/*
 * Tujuan: Pekerjaan yang berjalan mengikuti Alur Kerja (owner Q817-Q823): memulai, menyelesaikan langkah, mengalihkan langkah ke orang lain, menghentikan, dan memindahkan ke versi baru secara resmi.
 *   Langkah berikutnya ditentukan `maju` di ./aturan, mesin yang sama dengan percobaannya. Tidak menulis ke Accurate dan tidak mengubah dokumen modul lain.
 * Caller: app/api/alur. Uji: ./alur-pg.test.ts. Dependensi: ./{aturan,db,peran}, lib/kasus/aturan (jam kerja), lib/kpi-sales-db (kalender). Main Functions: mulaiKerja, selesaikan, alihkan, hentikan, pindahVersi. Side Effects: tulis alur_kerja, alur_tugas, kontrol_audit_log.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { alur, alurKerja, alurTugas } from "@/db/schema";
import { keadaanAturan } from "@/lib/aturan/aturan";
import { id as idSah, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import { geser } from "@/lib/hr/aturan";
import { paragraf } from "@/lib/hr/setelan";
import { tambahKerja, type Kalender } from "@/lib/kasus/aturan";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { BATAS_ALUR as B, kembaliKe, lanjut, maju, masihJalan, mulaiAlur, tahanPindah, type AktorAlur, type Langkah, type Tugas } from "./aturan";
import { ALASAN, orangAktif, type Alur } from "./db";
import { kunciPemulai, kunciPetugas, orangKunci, peranAkun, type Orang } from "./peran";

const A = alur, K = alurKerja, T = alurTugas;
export type Kerja = typeof alurKerja.$inferSelect;
export type TugasKerja = typeof alurTugas.$inferSelect;
export const ENTITAS_KERJA = "alur_kerja";
const jejak = (tx: Tx, id: string, ket: string, a: AktorAlur, isi: unknown = null) => tulisJejak(tx, ENTITAS_KERJA, id, ket, a, isi);
/** Batas langkah terpanjang (720 jam kerja) masih muat dalam rentang ini. */
const kalender = async (hariIni: string): Promise<Kalender> => ({ ubahan: await bacaKalender(hariIni, geser(hariIni, 200)), principal: "" });
const SELESAI = tolak(409, "Pekerjaan ini sudah selesai atau dihentikan. Muat ulang layar.");

/** Menulis keadaan baru hasil mesin: yang berubah status diperbarui, yang baru ditambahkan. */
async function tulisTugas(tx: Tx, k: Pick<Kerja, "id" | "pemulaiId" | "pemulaiNama">, semua: readonly Langkah[], lama: readonly TugasKerja[], baru: readonly Tugas[], kini: Date, kal: Kalender) {
    const p = new Map(semua.map((l) => [l.kode, l]));
    for (const t of baru) {
        const ada = lama[t.urut - 1] as TugasKerja | undefined, l = p.get(t.langkah), terbuka = t.status === "buka" && ada?.status !== "buka" ? { dibukaPada: kini, batas: tambahKerja(kini, l!.jam * 60, kal) } : {};
        if (!ada) {
            const o = kunciPetugas(l!.petugas, { id: k.pemulaiId, nama: k.pemulaiNama });
            await tx.insert(T).values({ kerjaId: k.id, urut: t.urut, langkah: t.langkah, nama: l!.nama, putaran: t.putaran, status: t.status, dari: t.dari, penerima: o.kunci, penerimaNama: o.nama, ...terbuka });
        } else if (ada.status !== t.status || ada.dari.length !== t.dari.length) await tx.update(T).set({ status: t.status, dari: t.dari, ...terbuka }).where(and(eq(T.kerjaId, k.id), eq(T.urut, t.urut)));
    }
}
const muatTugas = (tx: Pick<Tx, "select">, id: string) => tx.select().from(T).where(eq(T.kerjaId, id)).orderBy(asc(T.urut));
/** Pekerjaannya dikunci sampai selesai ditulis, supaya dua orang yang menyelesaikan langkah bersamaan tidak saling menimpa. */
const ubahKerja = <T2 extends object>(v: Isian, f: (tx: Tx, k: Kerja, r: Alur) => Promise<T2 | Tolak>) => jalankan(async (tx) => {
    const id = idSah(v.id);
    if (!id) return ASING;
    const [k] = await tx.select().from(K).where(eq(K.id, id)).for("update");
    if (!k) return TIADA;
    const [r] = await tx.select().from(A).where(eq(A.id, k.alurId));
    return f(tx, k, r);
});

/** Yang memulai hanya bisa memakai versi yang berlaku hari ini, dan ditolak bila ada langkah yang belum ada petugasnya. */
export async function mulaiKerja(v: Isian, a: AktorAlur, hariIni: string): Promise<{ id: string; nomor: string } | Tolak> {
    const id = idSah(v.id), alurId = idSah(v.alurId), judul = teks(v.judul, B.judul), uraian = paragraf(v.uraian, B.uraian), rujukan = teks(v.rujukan, B.rujukan), kal = await kalender(hariIni);
    if (!id || !alurId) return ASING;
    if (judul.length < ALASAN) return tolak(400, "Tulis judul pekerjaannya, paling sedikit lima huruf.");
    return jalankan(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('alur_kerja'))`);
        const [ada] = await tx.select().from(K).where(eq(K.id, id));
        if (ada) return ada.pemulaiId === a.id && isiSama(ada, { judul, uraian, rujukan }) ? { id, nomor: ada.nomor } : SUDAH_ADA;
        const [r] = await tx.select().from(A).where(eq(A.id, alurId)).for("share"), peran = await peranAkun(a.id, hariIni, tx), boleh = r ? kunciPemulai(r.pemulai) : null;
        if (!r || (boleh && !peran.has(boleh))) return tolak(404, "Alur itu tidak ditemukan, atau bukan untuk Anda.");
        if (keadaanAturan(r, hariIni) !== "berlaku") return tolak(409, "Versi alur itu sudah tidak berlaku. Muat ulang layar, lalu pilih lagi.");
        const saya: Orang = { id: a.id, nama: a.nama }, kunci = r.langkah.map((l) => ({ l, ...kunciPetugas(l.petugas, saya) })), orang = await orangKunci(kunci.map((x) => x.kunci), hariIni, tx), kosong = kunci.filter((x) => !orang.has(x.kunci));
        if (kosong.length) return tolak(409, `Belum bisa dimulai. ${kosong.map((x) => (x.l.petugas.jenis === "atasan" ? `Langkah "${x.l.nama}" untuk atasan Anda, tetapi atasan Anda belum tercatat di data karyawan atau belum punya akun` : `Langkah "${x.l.nama}" belum ada petugasnya (${x.nama})`)).join(". ")}.`);
        const bulan = hariIni.slice(0, 7).replace("-", ""), [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(split_part(nomor, '-', 3)::int), 0) + 1 AS n FROM alur_kerja WHERE nomor LIKE ${`KJ-${bulan}-%`}`, tx), nomor = `KJ-${bulan}-${String(n).padStart(4, "0")}`, kini = new Date();
        await tx.insert(K).values({ id, nomor, alurId: r.id, kode: r.kode, judul, uraian, rujukan, pemulaiId: a.id, pemulaiNama: a.nama, dibuatPada: kini });
        await tulisTugas(tx, { id, pemulaiId: a.id, pemulaiNama: a.nama }, r.langkah, [], mulaiAlur(r.langkah), kini, kal);
        await jejak(tx, id, `Dimulai memakai ${r.nomor} versi ${r.ke}`, a);
        return { id, nomor };
    });
}
/** Menyelesaikan satu langkah. Mengulang langkah yang sudah dikerjakan wajib disertai catatan, supaya yang mengulang tahu yang harus dibetulkan. */
export async function selesaikan(v: Isian, a: AktorAlur, hariIni: string): Promise<{ id: string; selesai: boolean; lanjut: string[] } | Tolak> {
    const kal = await kalender(hariIni);
    return ubahKerja(v, async (tx, k, r) => {
        const lama = await muatTugas(tx, k.id), t = lama.find((x) => x.urut === v.urut), hasil = teks(v.hasil, B.namaHasil), catatan = paragraf(v.catatan, B.catatan), peran = await peranAkun(a.id, hariIni, tx);
        if (!t) return TIADA;
        const jadi = (x: readonly Pick<Tugas, "status" | "langkah">[]) => ({ id: k.id, selesai: !masihJalan(x), lanjut: r.langkah.filter((l) => x.some((y) => y.langkah === l.kode && y.status === "buka")).map((l) => l.nama) });
        // Kiriman yang terulang karena jaringan putus.
        if (t.status === "selesai" && t.olehId === a.id && t.hasil === hasil && t.catatan === catatan) return jadi(lama);
        if (!peran.has(t.penerima)) return TIADA;
        if (k.status !== "jalan") return SELESAI;
        const baru = maju(r.langkah, lama, t.urut, hasil), kini = new Date();
        if (typeof baru === "string") return tolak(409, baru);
        const tujuan = r.langkah.find((l) => l.kode === t.langkah)!.hasil.find((x) => x.nama === hasil)!.ke, ulang = baru.slice(lama.length).some((x) => x.putaran > 1) && kembaliKe(r.langkah, t.langkah, tujuan);
        if (ulang && catatan.length < ALASAN) return tolak(400, "Langkah sebelumnya akan dikerjakan ulang. Tulis yang harus dibetulkan.");
        await tx.update(T).set({ status: "selesai", hasil, catatan, olehId: a.id, olehNama: a.nama, selesaiPada: kini }).where(and(eq(T.kerjaId, k.id), eq(T.urut, t.urut)));
        await tulisTugas(tx, k, r.langkah, lama.map((x) => (x.urut === t.urut ? { ...x, status: "selesai" } : x)), baru, kini, kal);
        const s = jadi(baru);
        await tx.update(K).set({ versi: k.versi + 1, ...(s.selesai ? { status: "selesai" as const, selesaiPada: kini } : {}) }).where(eq(K.id, k.id));
        await jejak(tx, k.id, `${t.nama}: ${hasil}${s.selesai ? ". Pekerjaan selesai" : ""}`, a, catatan ? { catatan } : null);
        return s;
    });
}
const mengurus = (r: Pick<Alur, "pemilikId">, a: AktorAlur) => a.sahkan || r.pemilikId === a.id;
/** Dipakai saat petugasnya berhalangan atau sudah tidak ada. Alasannya tercatat. */
export const alihkan = (v: Isian, a: AktorAlur) => ubahKerja(v, async (tx, k, r) => {
    if (!mengurus(r, a)) return TIADA;
    if (k.versi !== v.versi) return BERUBAH;
    if (k.status !== "jalan") return SELESAI;
    const [t] = await tx.select().from(T).where(and(eq(T.kerjaId, k.id), eq(T.urut, Number(v.urut) || 0))), ke = await orangAktif(tx, teks(v.keId, 100)), alasan = teks(v.alasan, B.catatan);
    if (!t || t.status !== "buka") return tolak(409, "Langkah ini sudah selesai atau belum terbuka. Muat ulang layar.");
    if (!ke) return tolak(400, "Pilih orang yang akan mengerjakannya.");
    if (alasan.length < ALASAN) return tolak(400, "Tulis alasan mengalihkannya.");
    if (t.penerima === `akun:${ke.id}`) return tolak(409, `Langkah ini memang sudah untuk ${ke.nama}.`);
    await tx.update(T).set({ penerima: `akun:${ke.id}`, penerimaNama: ke.nama }).where(and(eq(T.kerjaId, k.id), eq(T.urut, t.urut)));
    await tx.update(K).set({ versi: k.versi + 1 }).where(eq(K.id, k.id));
    await jejak(tx, k.id, `${t.nama} dialihkan dari ${t.penerimaNama} ke ${ke.nama}. ${alasan}`, a);
    return { id: k.id };
});
export const hentikan = (v: Isian, a: AktorAlur) => ubahKerja(v, async (tx, k, r) => {
    const alasan = teks(v.alasan, B.catatan), kini = new Date();
    if (!mengurus(r, a) && k.pemulaiId !== a.id) return TIADA;
    if (k.versi !== v.versi) return BERUBAH;
    if (k.status !== "jalan") return SELESAI;
    if (alasan.length < ALASAN) return tolak(400, "Tulis alasan menghentikannya.");
    await tx.update(T).set({ status: "lewat" }).where(and(eq(T.kerjaId, k.id), inArray(T.status, ["buka", "tunggu"])));
    await tx.update(K).set({ status: "henti", selesaiPada: kini, hentiNama: a.nama, hentiKet: alasan, versi: k.versi + 1 }).where(eq(K.id, k.id));
    await jejak(tx, k.id, `Dihentikan. ${alasan}`, a);
    return { id: k.id };
});

/** Pemindahan resmi ke versi yang berlaku (Q823): dipilih satu per satu dari daftar yang terdampak, oleh pengesah yang tidak menyusun versi itu, dengan alasan. Semua pindah atau tidak ada yang pindah. */
export async function pindahVersi(v: Isian, a: AktorAlur, hariIni: string): Promise<{ jumlah: number } | Tolak> {
    const id = idSah(v.id), pilih = Array.isArray(v.kerja) ? [...new Set(v.kerja.map(idSah))] : [], alasan = teks(v.alasan, B.catatan), kal = await kalender(hariIni);
    if (!id || pilih.some((x) => !x)) return ASING;
    if (!pilih.length || pilih.length > B.pindah) return tolak(400, `Pilih 1 sampai ${B.pindah} pekerjaan.`);
    return jalankan(async (tx) => {
        const kerja = await tx.select().from(K).where(inArray(K.id, pilih as string[])).orderBy(asc(K.id)).for("update"), [r] = a.sahkan ? await tx.select().from(A).where(eq(A.id, id)).for("share") : [];
        if (!r || kerja.length < pilih.length || kerja.some((k) => k.kode !== r.kode)) return TIADA;
        if (r.olehId === a.id) return tolak(403, "Versi ini Anda yang menyusun, jadi pemindahannya harus dilakukan pengesah lain.");
        if (keadaanAturan(r, hariIni) !== "berlaku") return tolak(409, "Versi ini tidak sedang berlaku.");
        if (alasan.length < ALASAN) return tolak(400, "Tulis alasan memindahkannya.");
        const lamaAlur = new Map((await tx.select().from(A).where(eq(A.kode, r.kode))).map((x) => [x.id, x])), kini = new Date();
        for (const k of kerja) {
            const tugas = await muatTugas(tx, k.id), tahan = k.status !== "jalan" ? "Pekerjaannya sudah selesai atau dihentikan." : k.alurId === r.id ? "Sudah memakai versi ini." : tahanPindah(tugas, r.langkah);
            if (tahan) return tolak(409, `${k.nomor} tidak bisa dipindah. ${tahan}`);
            const dulu = lamaAlur.get(k.alurId)!, saya: Orang = { id: k.pemulaiId, nama: k.pemulaiNama };
            for (const t of tugas) {
                const l = r.langkah.find((x) => x.kode === t.langkah), asal = dulu.langkah.find((x) => x.kode === t.langkah);
                if (!l || (t.status !== "buka" && t.status !== "tunggu")) continue;
                // Yang sudah dialihkan ke orang tertentu tetap pada orang itu.
                const o = kunciPetugas(l.petugas, saya), tetap = !asal || kunciPetugas(asal.petugas, saya).kunci !== t.penerima;
                await tx.update(T).set({ nama: l.nama, ...(tetap ? {} : { penerima: o.kunci, penerimaNama: o.nama }) }).where(and(eq(T.kerjaId, k.id), eq(T.urut, t.urut)));
            }
            const baru = lanjut(r.langkah, tugas), habis = !masihJalan(baru);
            await tulisTugas(tx, k, r.langkah, tugas, baru, kini, kal);
            await tx.update(K).set({ alurId: r.id, versi: k.versi + 1, ...(habis ? { status: "selesai" as const, selesaiPada: kini } : {}) }).where(eq(K.id, k.id));
            await jejak(tx, k.id, `Pindah dari versi ${dulu.ke} ke versi ${r.ke}. ${alasan}`, a);
        }
        await tulisJejak(tx, "alur", r.kode, `${kerja.length} pekerjaan dipindah ke versi ${r.ke}. ${alasan}`, a, { kerja: kerja.map((k) => k.nomor) });
        return { jumlah: kerja.length };
    });
}
