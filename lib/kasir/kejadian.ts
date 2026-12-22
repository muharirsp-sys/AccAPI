/*
 * Tujuan: Setoran per KEJADIAN (P0.4 tahap 3B, owner 22 Des 2026; Q121) — MURNI. Satu baris kasir_setoran = keadaan sesudah satu aksi; kolom
 *   `rincian` (jsonb) memuat semua kejadian setoran orang itu hari itu (waktu, petugas, nominal per metode, bank, Form Kasir, bukti, BG).
 *   Setoran kedua MENAMBAH kejadian, bukan menimpa; koreksi mengganti satu kejadian (`ganti`), revisi lama tetap tersimpan (append-only).
 * Caller: lib/kasir/hari.ts.
 * Dependensi: ./rekonsiliasi (keSen, senKeTeks, tipe Sen).
 * Main Functions: bacaRincian, tulisRincian, susunKejadian, jumlahKejadian, bankKejadian.
 * Side Effects: tidak ada.
 */
import { BANK_LAIN, keSen, senKeTeks, type Sen } from "./rekonsiliasi.ts";

export interface Kejadian {
    /** = nomor kiriman klien yang membuatnya (uuid); baris sebelum 0053 = `r<id>`. */
    id: string;
    /** Nomor kiriman koreksi terakhir: kiriman yang sama diulang (klik ganda / jawaban putus) dikenali, bukan ditebak dari nominal. */
    kiriman?: string | null;
    /** Waktu setoran diterima (ISO) + petugas pencatat; koreksi mempertahankan keduanya (siapa mengoreksi = dicatat_oleh revisi). */
    pada: string;
    oleh: string;
    tunai: Sen;
    transfer: Sen;
    giro: Sen;
    bank: string | null;
    noFormKasir: string | null;
    bukti: string | null;
    giroNomor: string | null;
    giroJatuhTempo: string | null;
    catatan: string | null;
}
export type IsiKejadian = Omit<Kejadian, "id" | "kiriman" | "pada" | "oleh">;
/** Penjaga ukuran baris (bukan batas operasional). */
export const KEJADIAN_MAKS = 50;

const total = (k: Pick<Kejadian, "tunai" | "transfer" | "giro">) => k.tunai + k.transfer + k.giro;
export function jumlahKejadian(xs: readonly Kejadian[]) {
    const j = { tunai: 0, transfer: 0, giro: 0 };
    for (const x of xs) { j.tunai += x.tunai; j.transfer += x.transfer; j.giro += x.giro; }
    return j;
}

export function bankKejadian(xs: readonly Kejadian[]): Record<string, Sen> {
    const r: Record<string, Sen> = {};
    for (const x of xs) if (x.transfer) r[x.bank ?? BANK_LAIN] = (r[x.bank ?? BANK_LAIN] ?? 0) + x.transfer;
    return r;
}

export const tulisRincian = (xs: readonly Kejadian[]) => xs.map((x) => ({ ...x, tunai: senKeTeks(x.tunai), transfer: senKeTeks(x.transfer), giro: senKeTeks(x.giro) }));

/** Kolom rincian -> kejadian; NULL (baris sebelum 0053) = satu kejadian dari kolom revisi itu. Jumlah ≠ kolom = RangeError (422, bukan diam). */
export function bacaRincian(rincian: unknown, s: IsiKejadian & { id: number; oleh: string; pada: Date }): Kejadian[] {
    if (rincian === null || rincian === undefined) {
        const { id, oleh, pada, ...isi } = s;
        return total(s) > 0 ? [{ ...isi, id: `r${id}`, oleh, pada: pada.toISOString() }] : [];
    }
    const xs = (rincian as Record<string, string | null>[]).map((x) => ({ ...x, tunai: keSen(x.tunai ?? ""), transfer: keSen(x.transfer ?? ""), giro: keSen(x.giro ?? "") }) as Kejadian);
    const j = jumlahKejadian(xs);
    if (j.tunai !== s.tunai || j.transfer !== s.transfer || j.giro !== s.giro) throw new RangeError(`rincian setoran id ${s.id} tidak sama dengan totalnya`);
    return xs;
}

/** Kejadian sesudah aksi: tambah (tanpa `ganti`) atau ganti satu kejadian (nominal 0 = kejadian itu dibatalkan). Urut waktu. */
export function susunKejadian(lama: readonly Kejadian[], isi: IsiKejadian, a: { id: string; pada: string; oleh: string; ganti: string | null }): Kejadian[] {
    if (a.ganti === null) return total(isi) > 0 ? [...lama, { ...isi, id: a.id, pada: a.pada, oleh: a.oleh }] : [...lama];
    return lama.flatMap((k) => (k.id !== a.ganti ? [k] : total(isi) > 0 ? [{ ...isi, id: k.id, kiriman: a.id, pada: k.pada, oleh: k.oleh }] : []));
}
