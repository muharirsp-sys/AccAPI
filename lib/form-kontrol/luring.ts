/*
 * Tujuan: Mode luring kunjungan Form Kontrol (owner 12 Des 2026: "mode offline", cakupan KUNJUNGAN saja — check-in, stok, telepon toko, item super, hasil + tagih per nota,
 *   check-out + foto/GPS — terkirim otomatis saat ada sinyal; order tetap butuh sinyal; kiriman WAJIB di hari yang sama) — bagian MURNI yang
 *   dipakai server dan peramban: waktu perangkat yang sah, penanda foto yang belum terunggah, antrean -> keadaan kunjungan di layar.
 * Caller: app/api/form-kontrol/{checkin,checkout}/route.ts lewat ./tulis.ts (waktuLuring; jamSusulan untuk kunjungan susulan) + app/api/upload/form-kontrol/route.ts (waktuFoto);
 *   app/(dashboard)/form-kontrol/luring.ts (antrean IndexedDB), visit/[custCode]/{Kunjungan,FotoBukti}.tsx. Uji: ./luring.test.ts.
 * Dependensi: ./order-kunjungan (INPUT_WEB_JKS).
 * Main Functions: waktuLuring, jamSusulan, waktuFoto, fotoLuring, idFotoLuring, gantiFotoLuring, kunciKunjungan, perluTindakan, terapkanAntrean, tungguPelengkap.
 * Side Effects: tidak ada.
 */

import { INPUT_WEB_JKS } from "./order-kunjungan";

const ZONA = "Asia/Makassar";
const tanggalWita = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(d);

/**
 * Waktu perangkat kiriman luring (ISO) yang dipercaya server: tanggal WITA-nya = tanggal kunjungan dan tidak di masa depan (toleransi jam
 * ponsel 2 menit). Selain itu null -> server memakai jam server (kunjungan tetap tercatat dan tetap ditandai luring).
 */
export function waktuLuring(v: unknown, tanggal: string, kini: Date): Date | null {
    if (typeof v !== "string" || !v) return null;
    const t = new Date(v);
    if (Number.isNaN(t.getTime()) || t.getTime() > kini.getTime() + 2 * 60_000) return null;
    return tanggalWita(t) === tanggal ? t : null;
}

/**
 * Jam ponsel kunjungan susulan (owner 23 Des 2026): sejak awal tanggal kunjungan sampai 06.00 keesokan harinya (check-out lewat tengah malam tetap
 * sah) dan tidak sesudah kiriman tiba di server. Selain itu null -> dipakai jam tiba, dan SPV wajib menulis alasan.
 */
export function jamSusulan(v: unknown, tanggal: string, tiba: Date): Date | null {
    const t = typeof v === "string" && v ? new Date(v) : null, awal = Date.parse(`${tanggal}T00:00:00+08:00`);
    return t && t.getTime() >= awal && t.getTime() < awal + 30 * 3_600_000 && t.getTime() <= tiba.getTime() + 2 * 60_000 ? t : null;
}

/**
 * Jam ponsel untuk cap foto: tidak di masa depan dan paling lama 31 hari (kunjungan susulan, owner 23 Des 2026). Cap selalu menyebut tanggal kejadian
 * dan jam tiba, jadi foto kemarin tidak tampak seperti foto hari ini.
 */
export function waktuFoto(v: unknown, kini: Date): Date | null {
    const t = typeof v === "string" && v ? new Date(v) : null;
    return t && !Number.isNaN(t.getTime()) && kini.getTime() - t.getTime() <= 32 * 86_400_000 ? waktuLuring(v, tanggalWita(t), kini) : null;
}

/** Foto yang belum terunggah (tersimpan di ponsel) ditulis sebagai "luring:<id>" di isian; diganti url unggahan saat antrean dikirim. */
const AWALAN = "luring:";
export const fotoLuring = (id: string) => `${AWALAN}${id}`;
export const adalahFotoLuring = (v: unknown): v is string => typeof v === "string" && v.startsWith(AWALAN);
/** Semua id foto luring di dalam isian (urut, tanpa kembar). */
export function idFotoLuring(isi: unknown): string[] {
    const keluar: string[] = [];
    const jalan = (v: unknown) => {
        if (adalahFotoLuring(v)) { const id = v.slice(AWALAN.length); if (!keluar.includes(id)) keluar.push(id); }
        else if (Array.isArray(v)) v.forEach(jalan);
        else if (v && typeof v === "object") Object.values(v).forEach(jalan);
    };
    jalan(isi);
    return keluar;
}
/** Salinan isian dengan setiap "luring:<id>" diganti `url[id]`. */
export function gantiFotoLuring<T>(isi: T, url: Record<string, string>): T {
    const ganti = (v: unknown): unknown => adalahFotoLuring(v) ? url[v.slice(AWALAN.length)] ?? v
        : Array.isArray(v) ? v.map(ganti) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ganti(x)])) : v;
    return ganti(isi) as T;
}

export type KunciKunjungan = { salesCode: string; custCode: string; principle: string; date: string };
export const kunciKunjungan = (k: KunciKunjungan) => [k.salesCode, k.custCode, k.principle, k.date].join("|");

/**
 * Satu kiriman yang menunggu sinyal. `gagal` = ditolak server (bukan sinyal): tidak diulang otomatis, kiriman sesudahnya untuk kunjungan itu ditahan.
 * Kode SUSULAN_* = pengiriman ke SPV yang gagal; `asal` = kalimat penolakan kiriman biasa sebelum itu.
 */
export type ItemLuring = {
    id: string; kunci: string; jalur: "checkin" | "stok" | "telepon" | "tawaran" | "ao-control" | "checkout"; body: Record<string, unknown>; dibuatPada: string;
    namaToko?: string; gagal?: { pesan: string; kode?: string; asal?: string };
    /** Hasil Order di toko yang baru terdaftar di divisi lain: sesudah terkirim, tokonya didaftarkan ke divisi Sales. */
    daftarDivisi?: true;
};
/** Pengiriman ke SPV gagal karena server sedang bermasalah (bukan ditolak): dicoba lagi otomatis. */
export const SUSULAN_COBA_LAGI = "SUSULAN_COBA_LAGI";
/** Kiriman yang butuh tindakan Sales (ditolak), bukan yang masih dicoba lagi sendiri. */
export const perluTindakan = (x: Pick<ItemLuring, "gagal">) => Boolean(x.gagal) && x.gagal?.kode !== SUSULAN_COBA_LAGI;

const TAGIH_KOSONG = { tagihStatus: null, tagihNominal: null, tagihAlasan: null, tagihCatatan: null, tagihNota: null, tagihCara: null, tagihFotoUrl: null,
    tagihGiroNomor: null, tagihGiroJatuhTempo: null };

/**
 * Keadaan kunjungan dari server (bisa dari cache luring) + antrean kunjungan itu (urut), supaya layar yang dibuka ulang tanpa sinyal
 * menampilkan langkah yang sudah diisi. Tidak mengubah `ao` masukan.
 */
export function terapkanAntrean<T extends { status: string }>(ao: T | null, antrean: readonly ItemLuring[]): T | null {
    type Ao = Record<string, unknown>;
    let x: Ao | null = ao ? { ...ao } : null;
    const dasar = (): Ao => x ?? { id: "", status: "not_visited", noOrderReasonCode: null, noOrderNote: null, checkinAt: null, checkinPhotoUrl: null,
        checkoutAt: null, checkoutPhotoUrl: null };
    for (const it of antrean) {
        const b = it.body;
        if (it.jalur === "checkin") x = { ...dasar(), checkinAt: b.waktuPerangkat ?? it.dibuatPada, checkinPhotoUrl: b.photoUrl ?? null };
        else if (it.jalur === "checkout") x = { ...dasar(), checkoutAt: b.waktuPerangkat ?? it.dibuatPada, checkoutPhotoUrl: b.photoUrl ?? null };
        else if (it.jalur === "stok") x = { ...dasar(), stokDicatatPada: it.dibuatPada, stokLewat: b.lewat ?? null, stokIsi: b.stok ?? [] };
        else if (it.jalur === "telepon") x = { ...dasar(), teleponIsi: { nomor: b.nomor ?? null, belum: b.belum ?? null } };
        else if (it.jalur === "tawaran") x = { ...dasar(), itemSuperIsi: b.itemSuper ?? [] };
        else {
            const t = b.tagihan as Record<string, unknown> | null | undefined;
            const tagih = t === undefined ? {} : !t ? TAGIH_KOSONG : t.status === "tertagih"
                ? { ...TAGIH_KOSONG, tagihStatus: "tertagih", tagihNominal: t.nominal, tagihNota: t.nota, tagihCara: t.cara, tagihFotoUrl: t.fotoUrl,
                    tagihGiroNomor: t.giroNomor ?? null, tagihGiroJatuhTempo: t.giroJatuhTempo ?? null, tagihCatatan: t.catatan ?? null }
                : { ...TAGIH_KOSONG, tagihStatus: "tidak_tertagih", tagihAlasan: t.alasan, tagihCatatan: t.catatan ?? null };
            x = { ...dasar(), status: String(b.status), noOrderReasonCode: b.noOrderReasonCode ?? null, noOrderNote: b.noOrderNote ?? null, ...tagih,
                // Hasil Order selesai di langkah itu juga, kecuali barangnya diinput di web (halaman order butuh sinyal).
                orderDicatatPada: b.status === "ordered" && !INPUT_WEB_JKS ? it.dibuatPada : null, ...(b.nomorOrderPrincipal === undefined ? {} : { invoiceNumber: b.nomorOrderPrincipal }),
                tujuan: b.cekOutlet ? "cek_outlet" : null, ...(b.cekOutlet ? { cekOutletIsi: b.cekOutlet } : {}), ...(b.kondisiToko === undefined ? {} : { kondisiToko: b.kondisiToko, kondisiCatatan: b.kondisiCatatan ?? null }) };
        }
    }
    return x as unknown as T | null;
}

/** Data pelengkap (saran, stok) tidak boleh menahan layar kunjungan: sesudah data wajib tiba, ditunggu paling lama `ms`, lalu dianggap belum terbaca. */
export const tungguPelengkap = <T, B>(wajib: Promise<unknown>, pelengkap: Promise<T>, belum: B, ms = 5000): Promise<T | B> =>
    Promise.race([pelengkap, wajib.then(() => new Promise<B>((ok) => setTimeout(() => ok(belum), ms)))]);
