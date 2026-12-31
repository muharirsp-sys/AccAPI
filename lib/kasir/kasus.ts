/*
 * Tujuan: Kasus selisih Kasir bernomor (P0.4 tahap 3C, owner 22 Des 2026; Q123) — kapan dibuat, kapan selesai sendiri, siapa penanggung jawab.
 *   Dibuat saat Tutup hari (selisih yang sudah dijelaskan, metode/bank berbeda, uang tak teralokasi) atau saat `menunggu_posting` melewati
 *   tenggat (hari kerja berikutnya menurut kalender kerja, 20.00 WITA). Selesai otomatis bila angka akhirnya cocok, laporan Sales sama, dan pelunasan tidak berkurang sejak kasus dibuat
 *   (Sales bisa mengubah laporannya sendiri, jadi perubahan itu bukan bukti); selain itu diselesaikan penanggung jawab beralasan.
 *   Kunci otomatis 20.00 TIDAK membuat kasus (bukan Tutup).
 * Caller: lib/kasir/hari.ts (muatDalam, tutupHari, perbaruiKasus), lib/kasir/kasus-db.ts.
 * Dependensi: ./rekonsiliasi (murni), db/schema. Tabel append-only: status kasus dibaca dari kasir_kasus_event.
 * Main Functions: rencanaKasus (murni), muatKasus, nomorKasus, terapkanKasus.
 * Side Effects: SELECT/INSERT kasir_kasus, kasir_kasus_event di transaksi pemanggil. TANPA Accurate.
 */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { kasirKasus, kasirKasusEvent } from "@/db/schema";
import { todayWita } from "../insentif-payment-date.ts";
import type { UbahanKalender } from "../kalender-kerja.ts";
import { keSen, menghalangi, orangDariKode, senKeTeks, tenggatPosting, type BarisOrang, type HasilRekonsiliasi, type PetaOrang, type Sen } from "./rekonsiliasi.ts";

type Db = NodePgDatabase<Record<string, unknown>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type JenisKasus = "selisih_setoran" | "posting_terlambat" | "metode_beda" | "tak_teralokasi" | "giro_ditolak";
export type Pic = "incaso" | "finance";
/** Penanggung jawab (owner 22 Des). */
export const PIC_KASUS: Record<JenisKasus, Pic> = { selisih_setoran: "incaso", posting_terlambat: "incaso", metode_beda: "finance", tak_teralokasi: "finance",
    giro_ditolak: "incaso" };

export interface KasusHari {
    id: number;
    nomor: string;
    orang: string;
    pelunasanId: number | null;
    jenis: JenisKasus;
    nominal: Sen;
    pic: Pic;
    rincian: Record<string, unknown>;
    /** null = masih terbuka. */
    selesai: "selesai" | "selesai_otomatis" | null;
}
export type KasusBaru = Pick<KasusHari, "orang" | "pelunasanId" | "jenis" | "nominal"> & { rincian: Record<string, unknown> };

const teksPeta = (r: Record<string, Sen>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, senKeTeks(v)]));
/** Tiga angka saat kasus dibuat (jejak; angka terbaru ada di layar Kasir). */
function rincianBaris(b: BarisOrang) {
    return { status: b.status, laporan: b.laporan ? senKeTeks(b.laporan.total) : null, setoran: b.setoran ? senKeTeks(b.setoran.total) : null,
        pelunasan: senKeTeks(b.pelunasan),
        laporanPerMetode: b.laporan ? teksPeta({ tunai: b.laporan.tunai, transfer: b.laporan.transfer, giro: b.laporan.giro }) : null,
        setoranPerMetode: b.setoran ? teksPeta({ tunai: b.setoran.tunai, transfer: b.setoran.transfer, giro: b.setoran.giro }) : null,
        pelunasanPerMetode: teksPeta(b.pelunasanPerMetode),
        bank: { laporan: teksPeta(b.laporan?.bank ?? {}), setoran: teksPeta(b.setoranPerBank), pelunasan: teksPeta(b.pelunasanPerBank) } };
}

/** Laporan Sales di rincian kasus (total, metode, bank) sebagai teks banding; urutan kunci jsonb tidak berarti. */
function sidikLaporan(r: Record<string, unknown>): string {
    const isi = (x: unknown) => Object.entries((x ?? {}) as Record<string, string>).sort(([a], [b]) => (a < b ? -1 : 1));
    return JSON.stringify([r.laporan ?? null, isi(r.laporanPerMetode), isi((r.bank as Record<string, unknown> | undefined)?.laporan)]);
}

/** Masalah kasus itu sudah tidak ada pada angka sekarang. */
function beres(k: KasusHari, b: BarisOrang | undefined): boolean {
    // Pelunasan berkurang / baris hilang = uangnya pindah ke Sales lain atau dihapus, bukan disetor -> penanggung jawab yang memutuskan.
    if (!b || b.pelunasan < keSen(String(k.rincian.pelunasan ?? "0")) || sidikLaporan(k.rincian) !== sidikLaporan(rincianBaris(b))) return false;
    if (b.status === "klop") return true;
    if (menghalangi(b.status)) return false;
    if (k.jenis === "selisih_setoran") return true;
    return k.jenis === "posting_terlambat" ? b.status === "metode_beda" : !b.metodeBeda;
}

/**
 * Apa yang harus dibuat / diselesaikan menurut angka `h`. `ditutup` = hari sedang atau sudah ditutup Kasir; `menutup` = tepat saat Tutup.
 * Selisih yang baru muncul SESUDAH Tutup tidak membuat kasus sendiri (pelunasan susulan tanpa setoran ±89 orang per hari = kasus palsu); layar
 * menandainya "berubah sejak ditutup". Kasus yang diselesaikan manual tidak dibuat ulang selama nominalnya sama.
 * ponytail: satu pelunasan dengan dua ember = satu kasus (ember pertama); selesai bila semua ember pelunasan itu hilang
 * (juga bila atribusi laporan menjadikannya milik satu orang: uangnya lalu tampak di baris orang itu).
 */
export function rencanaKasus(h: HasilRekonsiliasi, ada: readonly KasusHari[], o: { menutup: boolean; ditutup: boolean; sekarang: Date; lipat: (kode: string) => string; ubahan: readonly UbahanKalender[] }) {
    const baris = new Map(h.baris.map((b) => [b.orang, b]));
    const selesai = ada.filter((k) => k.selesai === null && (k.jenis === "tak_teralokasi"
        ? !h.takTeralokasi.some((t) => t.pelunasanId === k.pelunasanId) : beres(k, baris.get(o.lipat(k.orang))))).map((k) => k.id);
    const lewat = o.sekarang >= tenggatPosting(h.tanggal, o.ubahan);
    const calon: KasusBaru[] = [];
    for (const b of h.baris) {
        const jenis: JenisKasus | null = menghalangi(b.status) ? (o.menutup ? "selisih_setoran" : null)
            : b.status === "metode_beda" ? (o.ditutup ? "metode_beda" : null)
                : b.status === "menunggu_posting" && lewat ? "posting_terlambat" : null;
        if (jenis) calon.push({ orang: b.orang, pelunasanId: null, jenis, nominal: b.beda, rincian: rincianBaris(b) });
    }
    if (o.menutup) {
        for (const t of h.takTeralokasi) {
            if (calon.some((c) => c.pelunasanId === t.pelunasanId)) continue;
            calon.push({ orang: t.orang.length === 1 ? t.orang[0] : "", pelunasanId: t.pelunasanId, jenis: "tak_teralokasi", nominal: t.sisa,
                rincian: { nomor: t.nomor, metode: t.metode, alasan: t.alasan, arah: t.arah, chequeAmount: senKeTeks(t.chequeAmount), orang: t.orang } });
        }
    }
    const baru = calon.filter((c) => {
        const akhir = ada.filter((k) => k.jenis === c.jenis && (c.pelunasanId === null ? o.lipat(k.orang) === c.orang : k.pelunasanId === c.pelunasanId)).at(-1);
        if (!akhir || selesai.includes(akhir.id) || akhir.selesai === "selesai_otomatis") return true;
        return akhir.selesai === "selesai" && akhir.nominal !== c.nominal;
    });
    return { selesai, baru };
}

/** Kasus satu tanggal (urut id) + status selesainya. giro_ditolak bukan selisih hari Kasir (tanggalnya = tanggal penolakan): diurus lib/kasir/giro-db. */
export async function muatKasus(tx: Db | Tx, tanggal: string, databaseId: string): Promise<KasusHari[]> {
    const rows = await tx.select({ k: kasirKasus, selesai: kasirKasusEvent.jenis }).from(kasirKasus)
        .leftJoin(kasirKasusEvent, and(eq(kasirKasusEvent.kasusId, kasirKasus.id), ne(kasirKasusEvent.jenis, "catatan")))
        .where(and(eq(kasirKasus.databaseId, databaseId), eq(kasirKasus.tanggal, tanggal), ne(kasirKasus.jenis, "giro_ditolak"))).orderBy(asc(kasirKasus.id));
    return rows.map(({ k, selesai }) => ({ id: Number(k.id), nomor: k.nomor, orang: k.orang, pelunasanId: k.pelunasanId === null ? null : Number(k.pelunasanId),
        jenis: k.jenis as JenisKasus, nominal: keSen(k.nominal), pic: k.pic as Pic, rincian: k.rincian as Record<string, unknown>, selesai: selesai as KasusHari["selesai"] }));
}

/** Pembuat nomor kasus berikutnya; memegang kunci `kasir:kasus` sampai transaksi pemanggil selesai. */
export async function nomorKasus(tx: Tx, sekarang: Date): Promise<(i: number) => string> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('kasir:kasus', 0))`);
    const awalan = `KASUS-${todayWita(sekarang).slice(0, 4)}-`;
    const x = await tx.execute(sql`SELECT coalesce(max(substr(nomor, 12)::int), 0) AS n FROM kasir_kasus WHERE left(nomor, 11) = ${awalan}`);
    return (i) => `${awalan}${String(Number(x.rows[0]?.n ?? 0) + i + 1).padStart(5, "0")}`;
}

/**
 * Jalankan rencanaKasus di transaksi hari pemanggil (kunci `kasir:<tanggal>` dipegang). Nomor urut per tahun WITA dibuat di bawah kunci
 * `kasir:kasus` (selalu diambil SESUDAH kunci hari, jadi tanpa deadlock) -> tanpa nomor ganda atau bolong.
 */
export async function terapkanKasus(tx: Tx, m: { tanggal: string; databaseId: string; hasil: HasilRekonsiliasi; kasus: KasusHari[]; peta: PetaOrang;
    catatan: readonly { salesmanKode: string; pelunasan: Sen; setoran: Sen; laporan: Sen | null; penjelasan: string }[];
    catatanTak: readonly { pelunasanId: number; penjelasan: string }[]; ubahan: readonly UbahanKalender[] }, o: { menutup: boolean; ditutup: boolean; sekarang: Date; oleh: string }) {
    const lipat = (kode: string) => (kode ? orangDariKode(kode, m.tanggal, m.peta) : "");
    const r = rencanaKasus(m.hasil, m.kasus, { ...o, lipat, ubahan: m.ubahan });
    if (r.selesai.length) {
        // Penanggung jawab bisa menyelesaikan kasus yang sama tepat saat ini -> indeks unik; yang lebih dulu menang.
        await tx.insert(kasirKasusEvent).values(r.selesai.map((id) => ({ kasusId: id, jenis: "selesai_otomatis", alasan: "Angka terbaru sudah cocok.",
            oleh: "sistem", pada: o.sekarang }))).onConflictDoNothing();
    }
    if (!r.baru.length) return { dibuat: [] as string[], selesai: r.selesai.length };
    const nomor = await nomorKasus(tx, o.sekarang);
    const penjelasan = (c: KasusBaru) => (c.pelunasanId !== null ? m.catatanTak.filter((t) => t.pelunasanId === c.pelunasanId)
        : c.jenis === "selisih_setoran" ? m.catatan.filter((t) => lipat(t.salesmanKode) === c.orang) : []).at(-1)?.penjelasan ?? null;
    const nilai = r.baru.map((c, i) => ({ nomor: nomor(i), tanggal: m.tanggal, databaseId: m.databaseId,
        orang: c.orang, pelunasanId: c.pelunasanId, jenis: c.jenis, nominal: senKeTeks(c.nominal), pic: PIC_KASUS[c.jenis],
        rincian: { ...c.rincian, penjelasan: penjelasan(c) }, dibuatOleh: o.oleh, dibuatPada: o.sekarang }));
    await tx.insert(kasirKasus).values(nilai);
    return { dibuat: nilai.map((n) => n.nomor), selesai: r.selesai.length };
}

/** Kasus + riwayatnya menurut id (dipakai kasus-db). */
export const riwayatKasus = (tx: Db | Tx, ids: number[]) => ids.length
    ? tx.select().from(kasirKasusEvent).where(inArray(kasirKasusEvent.kasusId, ids)).orderBy(asc(kasirKasusEvent.id)) : Promise.resolve([]);
