/*
 * Tujuan: Menulis usulan perbaikan (owner Q854-Q862): diajukan siapa saja, dinilai kepala bagian, dikerjakan penanggung jawabnya, lalu dinilai dari angkanya. Pengusul selalu mendapat jawaban.
 * Caller: app/api/perbaikan. Uji: ./perbaikan-pg.test.ts. Dependensi: ./{aturan,tahap}, lib/pemulihan/jejak, config/workspace-navigation (menu yang sah). Main Functions: ajukan, tarik, terima, tolakUsulan, gabung, atur, terapkan, tulisWidget, nilaiHasil, bukaLagi. Side Effects: tulis perbaikan, kontrol_audit_log.
 */
import { eq, sql } from "drizzle-orm";
import { WORKSPACE_GROUPS } from "@/config/workspace-navigation";
import { perbaikan } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import { geser } from "@/lib/hr/aturan";
import { paragraf } from "@/lib/hr/setelan";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { AKTIF } from "@/lib/persetujuan/db";
import { hariIniWita, tanggalWita } from "@/lib/tampil";
import { BATAS_PERBAIKAN as B, HARI_MIN, HASIL_PERBAIKAN, UKURAN, WIDGET, WIDGET_SAH, bolehLihat, hasilPerbaikan, kodeUkuran, kurangNilai, langkahPerbaikan, masaSebelum, masaSesudah, perSah, perubahan, type AktorPerbaikan, type Langkah, type Nilai, type Ukur, type Widget } from "./aturan";
import { ukurAplikasi } from "./tahap";

const P = perbaikan, ENTITAS = "perbaikan";
export type Usulan = typeof perbaikan.$inferSelect;
export const MENU_SAH: ReadonlySet<string> = new Set(["/", "/saya", ...WORKSPACE_GROUPS.flatMap((g) => g.items.map((i) => i.href))]);
const angka = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const jejak = (tx: Tx, id: string, ket: string, a: AktorPerbaikan, isi: unknown = null) => tulisJejak(tx, ENTITAS, id, ket, a, isi);
const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('perbaikan'))`);
const orangAktif = async (tx: Tx, id: string) => (id ? (await baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE u.id = ${id} AND ${AKTIF}`, tx))[0] : undefined);
const BUKAN = tolak(409, "Usulan ini sudah berubah keadaannya, atau bukan bagian Anda untuk mengerjakannya. Muat ulang layar.");

/** Membaca usulannya dalam kunci, memastikan boleh dilihat, versinya sama, dan langkahnya tersedia. */
const ubah = <T extends object>(v: Isian, a: AktorPerbaikan, langkah: Langkah, f: (tx: Tx, r: Usulan) => Promise<T | Tolak>) => jalankan(async (tx) => {
    const id = idSah(v.id);
    if (!id) return ASING;
    await kunci(tx);
    const [r] = await tx.select().from(P).where(eq(P.id, id));
    if (!r || !bolehLihat(r, a)) return TIADA;
    if (r.versi !== v.versi) return BERUBAH;
    return langkahPerbaikan(r, a).includes(langkah) ? f(tx, r) : BUKAN;
});
const simpan = (tx: Tx, r: Usulan, isi: Partial<Usulan>) => tx.update(P).set({ ...isi, versi: r.versi + 1 }).where(eq(P.id, r.id));

export async function ajukan(v: Isian, a: AktorPerbaikan): Promise<object | Tolak> {
    const id = idSah(v.id), menu = teks(v.menu, 100), judul = teks(v.judul, B.judul), masalah = paragraf(v.masalah, B.masalah), usulan = paragraf(v.usulan, B.usulan), kali = angka(v.kali), menit = angka(v.menit), per = v.per;
    if (!id) return ASING;
    if (!MENU_SAH.has(menu)) return tolak(400, "Pilih menunya.");
    if (!judul || !masalah) return tolak(400, "Isi judul dan masalahnya.");
    if (!perSah(per) || kali === null || !Number.isInteger(kali) || kali < 1 || kali > B.kali) return tolak(400, "Isi seberapa sering masalah ini terjadi, minimal sekali.");
    if (menit === null || menit < 0.1 || menit > B.menit) return tolak(400, `Isi berapa menit yang terpakai tiap kali, paling banyak ${B.menit} menit.`);
    return jalankan(async (tx) => {
        await kunci(tx);
        const isi = { menu, judul, masalah, usulan, kali, per, menit: Math.round(menit * 10) / 10 }, [ada] = await tx.select().from(P).where(eq(P.id, id));
        if (ada) return ada.pengusulId === a.id && isiSama(ada, isi) ? { id, nomor: ada.nomor } : SUDAH_ADA;
        const bulan = hariIniWita().slice(0, 7).replace("-", ""), [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(split_part(nomor, '-', 3)::int), 0) + 1 AS n FROM perbaikan WHERE nomor LIKE ${`UP-${bulan}-%`}`, tx), nomor = `UP-${bulan}-${String(n).padStart(3, "0")}`;
        await tx.insert(P).values({ id, nomor, ...isi, pengusulId: a.id, pengusulNama: a.nama, diajukanPada: new Date() });
        await jejak(tx, id, "Diajukan", a);
        return { id, nomor };
    });
}
export const tarik = (v: Isian, a: AktorPerbaikan) => ubah(v, a, "tarik", async (tx, r) => {
    // Usulan orang lain yang sudah digabung ke sini ikut hilang dari penilaian bila yang ini ditarik.
    if ((await tx.select({ id: P.id }).from(P).where(eq(P.gabungKe, r.id)).limit(1)).length) return tolak(409, "Usulan orang lain sudah digabung ke sini, jadi tidak bisa ditarik. Sampaikan ke penilainya bila sudah tidak perlu.");
    await simpan(tx, r, { status: "batal" });
    await jejak(tx, r.id, "Ditarik pengusulnya", a);
    return { id: r.id };
});

function bacaBatas(v: Isian, hariIni: string): string | Tolak {
    const batas = tanggal(v.batas);
    return batas && batas >= hariIni && batas <= geser(hariIni, 366) ? batas : tolak(400, "Pilih batas selesainya, mulai hari ini sampai setahun ke depan.");
}
/** Ukuran dan angka sebelumnya ditetapkan sebelum dikerjakan (Q861), supaya hasilnya bisa dinilai. */
async function bacaUkur(v: Isian, hariIni: string): Promise<Ukur | Tolak> {
    const masa = masaSebelum(hariIni);
    if (kodeUkuran(v.ukuran)) {
        const u = UKURAN[v.ukuran], sebelum = await ukurAplikasi(v.ukuran, masa);
        return sebelum.jumlah ? { kode: v.ukuran, nama: u.nama, satuan: u.satuan, arah: "turun", sebelum } : tolak(409, "Belum ada catatan untuk ukuran itu dalam 28 hari terakhir. Pilih ukuran lain, atau isi angkanya sendiri.");
    }
    const nama = teks(v.ukurNama, 120), satuan = teks(v.ukurSatuan, 30), nilai = angka(v.ukurNilai), sumber = teks(v.ukurSumber, B.sumber), jumlah = v.ukurJumlah === null || v.ukurJumlah === undefined ? null : angka(v.ukurJumlah), arah = v.ukurArah;
    if (v.ukuran !== "isi") return tolak(400, "Pilih ukuran keberhasilannya.");
    if (!nama || !satuan || nilai === null || nilai < 0 || nilai > 1e12 || (arah !== "turun" && arah !== "naik")) return tolak(400, "Isi nama ukuran, satuan, angka sekarang, dan arah yang diharapkan.");
    if (!sumber) return tolak(400, "Tulis dari mana angka itu diambil.");
    return { kode: "isi", nama, satuan, arah, sebelum: { nilai, jumlah: jumlah !== null && Number.isInteger(jumlah) && jumlah > 0 ? jumlah : null, ...masa, sumber } };
}
export async function terima(v: Isian, a: AktorPerbaikan, hariIni: string): Promise<object | Tolak> {
    const jawaban = teks(v.jawaban, B.jawaban), batas = bacaBatas(v, hariIni);
    if (!jawaban) return tolak(400, "Tulis jawaban untuk pengusulnya.");
    if (typeof batas !== "string") return batas;
    const ukur = await bacaUkur(v, hariIni);
    if ("galat" in ukur) return ukur;
    return ubah(v, a, "putus", async (tx, r) => {
        const pic = await orangAktif(tx, teks(v.picId, 100));
        if (!pic) return tolak(400, "Pilih penanggung jawabnya.");
        await simpan(tx, r, { status: "jalan", picId: pic.id, picNama: pic.nama, batas, jawaban, ukur, diputusNama: a.nama, diputusPada: new Date() });
        await jejak(tx, r.id, `Diterima. Penanggung jawab ${pic.nama}, batas ${tanggalWita(batas)}. ${jawaban}`, a, { ukur });
        return { id: r.id };
    });
}
export const tolakUsulan = (v: Isian, a: AktorPerbaikan) => ubah(v, a, "putus", async (tx, r) => {
    const jawaban = teks(v.jawaban, B.jawaban);
    if (jawaban.length < 5) return tolak(400, "Tulis alasannya supaya pengusul tahu.");
    await simpan(tx, r, { status: "tolak", jawaban, diputusNama: a.nama, diputusPada: new Date() });
    await jejak(tx, r.id, `Tidak dilanjutkan. ${jawaban}`, a);
    return { id: r.id };
});
/** Tulisan aslinya tetap ada (Q859); jawabannya mengikuti usulan tujuannya. */
export const gabung = (v: Isian, a: AktorPerbaikan) => ubah(v, a, "putus", async (tx, r) => {
    const tuju = idSah(v.ke), [t] = tuju && tuju !== r.id ? await tx.select().from(P).where(eq(P.id, tuju)) : [];
    if (!t || !["usul", "jalan", "terap"].includes(t.status)) return tolak(409, "Usulan tujuannya tidak ditemukan atau sudah selesai. Pilih usulan lain.");
    const kini = new Date(), jawaban = `Digabung ke ${t.nomor}: ${t.judul}`;
    // Yang sudah digabung ke usulan ini ikut pindah, supaya tidak ada gabungan bertingkat.
    await tx.update(P).set({ gabungKe: t.id, versi: sql`${P.versi} + 1` }).where(eq(P.gabungKe, r.id));
    await simpan(tx, r, { status: "gabung", gabungKe: t.id, jawaban, diputusNama: a.nama, diputusPada: kini });
    await jejak(tx, r.id, jawaban, a, { ke: t.id });
    await jejak(tx, t.id, `Menerima gabungan ${r.nomor}: ${r.judul}`, a, { dari: r.id });
    return { id: t.id };
});
export async function atur(v: Isian, a: AktorPerbaikan, hariIni: string): Promise<object | Tolak> {
    const batas = bacaBatas(v, hariIni), alasan = teks(v.alasan, B.jawaban);
    if (typeof batas !== "string") return batas;
    if (alasan.length < 5) return tolak(400, "Tulis alasan mengubahnya.");
    return ubah(v, a, "atur", async (tx, r) => {
        const pic = await orangAktif(tx, teks(v.picId, 100));
        if (!pic) return tolak(400, "Pilih penanggung jawabnya.");
        await simpan(tx, r, { picId: pic.id, picNama: pic.nama, batas });
        await jejak(tx, r.id, `Penanggung jawab ${pic.nama}, batas ${tanggalWita(batas)}. ${alasan}`, a, { dari: { pic: r.picNama, batas: r.batas } });
        return { id: r.id };
    });
}
export const terapkan = (v: Isian, a: AktorPerbaikan) => ubah(v, a, "terap", async (tx, r) => {
    const ket = teks(v.ket, B.jawaban);
    if (ket.length < 5) return tolak(400, "Tulis apa yang sudah diubah.");
    await simpan(tx, r, { status: "terap", terapKet: ket, diterapkanPada: new Date() });
    await jejak(tx, r.id, `Sudah diterapkan. ${ket}`, a);
    return { id: r.id };
});
export const tulisWidget = (v: Isian, a: AktorPerbaikan) => ubah(v, a, "widget", async (tx, r) => {
    const x = v.widget && typeof v.widget === "object" ? v.widget as Record<string, unknown> : {}, widget: Widget = Object.fromEntries(WIDGET_SAH.map((k) => [k, paragraf(x[k], B.widget)] as const).filter(([, t]) => t)), beda = WIDGET_SAH.filter((k) => (widget[k] ?? "") !== (r.widget[k] ?? ""));
    if (!beda.length) return tolak(400, "Belum ada yang diubah.");
    await simpan(tx, r, { widget });
    await jejak(tx, r.id, `Panduan diisi: ${beda.map((k) => WIDGET[k][0]).join(", ")}`, a, { lama: r.widget });
    return { id: r.id };
});

/** Angka sesudahnya: dihitung dari aplikasi, atau diisi orang bila ukurannya diisi orang. null = belum cukup lama. */
export async function ukurSesudah(r: Pick<Usulan, "ukur" | "diterapkanPada">, hariIni: string): Promise<Nilai | null> {
    const masa = r.diterapkanPada && masaSesudah(hariIniWita(r.diterapkanPada), hariIni);
    return masa && r.ukur && r.ukur.kode !== "isi" ? ukurAplikasi(r.ukur.kode, masa) : null;
}
export async function nilaiHasil(v: Isian, a: AktorPerbaikan, hariIni: string): Promise<object | Tolak> {
    const hasil = v.hasil, ket = teks(v.ket, B.jawaban), uang = v.uang === null || v.uang === undefined ? null : angka(v.uang), dasar = teks(v.uangDasar, B.sumber);
    if (!hasilPerbaikan(hasil)) return tolak(400, "Pilih hasilnya.");
    if (ket.length < 5) return tolak(400, "Tulis penjelasan penilaiannya.");
    if ((v.uang !== null && v.uang !== undefined && (uang === null || uang <= 0 || uang > 1e13)) || (uang !== null && !dasar)) return tolak(400, "Isi uang yang benar-benar dihemat beserta dasarnya, atau kosongkan keduanya.");
    return ubah(v, a, "nilai", async (tx, r) => {
        const ukur: Ukur = { ...r.ukur! }, masa = masaSesudah(hariIniWita(r.diterapkanPada!), hariIni);
        if (ukur.kode !== "isi") ukur.sesudah = await ukurSesudah(r, hariIni) ?? undefined;
        else if (v.sesudah !== null && v.sesudah !== undefined) {
            const nilai = angka(v.sesudah), sumber = teks(v.sumber, B.sumber), jumlah = v.jumlah === null || v.jumlah === undefined ? null : angka(v.jumlah);
            if (nilai === null || nilai < 0 || nilai > 1e12 || !sumber) return tolak(400, "Isi angka sesudahnya beserta sumbernya.");
            if (!masa) return tolak(409, `Tunggu paling sedikit ${HARI_MIN} hari sejak diterapkan sebelum mengisi angka sesudahnya.`);
            ukur.sesudah = { nilai, jumlah: jumlah !== null && Number.isInteger(jumlah) && jumlah > 0 ? jumlah : null, ...masa, sumber };
        }
        if (!ukur.sesudah) delete ukur.sesudah;
        // Angka yang dinilai harus angka yang dilihat penilainya.
        if (ukur.kode !== "isi" && (ukur.sesudah?.nilai ?? null) !== (v.dilihat ?? null)) return tolak(409, "Angka ukurannya baru saja berubah. Muat ulang layar, lalu periksa lagi.");
        const kurang = kurangNilai(hasil, ukur);
        if (kurang) return tolak(409, kurang);
        if (uang !== null && hasil !== "terbukti") return tolak(400, "Uang yang dihemat hanya diisi untuk perbaikan yang terbukti.");
        await simpan(tx, r, { status: "selesai", ukur, hasil, hasilKet: ket, hematUang: uang, hematDasar: uang === null ? "" : dasar, dinilaiNama: a.nama, dinilaiPada: new Date() });
        await jejak(tx, r.id, `Hasil: ${HASIL_PERBAIKAN[hasil]}. ${ukur.nama}: ${perubahan(ukur)}. ${ket}`, a, { ukur });
        return { id: r.id };
    });
}
/** Dikerjakan lagi (Q862). Penilaian lamanya tetap ada di riwayat. */
export async function bukaLagi(v: Isian, a: AktorPerbaikan, hariIni: string): Promise<object | Tolak> {
    const batas = bacaBatas(v, hariIni), alasan = teks(v.alasan, B.jawaban);
    if (typeof batas !== "string") return batas;
    if (alasan.length < 5) return tolak(400, "Tulis apa yang masih harus diperbaiki.");
    return ubah(v, a, "buka", async (tx, r) => {
        const pic = await orangAktif(tx, teks(v.picId, 100)), ukur = { ...r.ukur! };
        if (!pic) return tolak(400, "Pilih penanggung jawabnya.");
        delete ukur.sesudah;
        await simpan(tx, r, { status: "jalan", picId: pic.id, picNama: pic.nama, batas, ukur, terapKet: "", diterapkanPada: null, hasil: null, hasilKet: "", hematUang: null, hematDasar: "", dinilaiNama: null, dinilaiPada: null });
        await jejak(tx, r.id, `Dikerjakan lagi. Penanggung jawab ${pic.nama}, batas ${tanggalWita(batas)}. ${alasan}`, a, { hasil: r.hasil, ukur: r.ukur, uang: r.hematUang });
        return { id: r.id };
    });
}
