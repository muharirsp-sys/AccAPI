/*
 * Tujuan: Kunjungan susulan (owner 23 Des 2026; Q974, Q975, Q978) — bagian MURNI: kunjungan tanpa sinyal yang baru sampai sesudah harinya lewat, atau
 *   ditolak server hari itu, tidak dibuang. Seluruh langkahnya dikirim utuh ke SPV; baru menjadi kunjungan sesudah disahkan. Jam ponsel tetap dipakai
 *   sebagai jam kejadian, jam tiba dan jam disahkan dicatat terpisah. Kiriman biasa tetap wajib di hari yang sama (owner 12 Des 2026).
 * Caller: app/api/form-kontrol/susulan/route.ts, ./susulan-db.ts, app/(dashboard)/form-kontrol/{luring.ts,Susulan.tsx}. Uji: ./susulan.test.ts.
 * Dependensi: ./luring (waktuLuring), ./constants (adaHasilKunjungan). Main Functions: periksaSusulan, uangLangkah, langkahSudahAda, bolehBuangAntrean. Side Effects: tidak ada.
 */
import { adaHasilKunjungan } from "./constants";
import { waktuLuring, type ItemLuring } from "./luring";

/** Kiriman lebih tua dari ini tidak diterima lewat ponsel; dicatat lewat formulir manual F02 dan F17. */
export const SUSULAN_MAKS_HARI = 31;
export type JalurKunjungan = ItemLuring["jalur"];
export const LABEL_JALUR: Record<JalurKunjungan, string> = { checkin: "Check-in", stok: "Stok", "ao-control": "Hasil kunjungan", checkout: "Check-out" };
/** `tolak` = kalimat penolakan server saat kiriman biasa; `fotoHilang` = foto langkah ini tidak ada lagi di ponsel. */
export type LangkahSusulan = { jalur: JalurKunjungan; body: Record<string, unknown>; dibuatPada: string; tolak?: string; fotoHilang?: boolean };
export type HasilLangkah = { jalur: JalurKunjungan; hasil: "tersimpan" | "sudah_ada" | "tanpa_tagih" | "gagal"; pesan?: string };
export type SebabSusulan = "lewat_hari" | "ditolak";

const JALUR = Object.keys(LABEL_JALUR) as JalurKunjungan[];
const obj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const selisih = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export type IsianSusulan = { id: string; salesCode: string; custCode: string; principle: string; date: string; sebab: SebabSusulan; kejadianPada: Date | null; langkah: LangkahSusulan[] };
/** Kiriman ponsel -> isian sah. Kunci kunjungan (sales, toko, principal, tanggal) di setiap langkah DITIMPA dengan kunci kiriman, tidak dipercaya per langkah. */
export function periksaSusulan(v: unknown, hariIni: string, kini: Date): { isi: IsianSusulan } | { kode: string; error: string } {
    const b = obj(v) ? v : {};
    const k = { salesCode: teks(b.salesCode), custCode: teks(b.custCode), principle: teks(b.principle), date: teks(b.date) }, id = teks(b.id);
    if (!/^[\w-]{8,80}$/.test(id) || !k.salesCode || !k.custCode || !k.principle || !/^\d{4}-\d{2}-\d{2}$/.test(k.date) || Number.isNaN(Date.parse(k.date))) {
        return { kode: "INPUT_TIDAK_VALID", error: "Kunjungan yang dikirim tidak terbaca." };
    }
    const umur = selisih(k.date, hariIni);
    if (umur < 0) return { kode: "SUSULAN_TANGGAL", error: "Tanggal kunjungan di ponsel lebih baru dari hari ini. Periksa tanggal ponsel." };
    if (umur > SUSULAN_MAKS_HARI) return { kode: "SUSULAN_TERLALU_LAMA", error: `Kunjungan ini sudah lebih dari ${SUSULAN_MAKS_HARI} hari. Catat lewat formulir manual F02 (dan F17 bila ada uang), lalu serahkan ke SPV.` };
    const mentah = Array.isArray(b.langkah) ? b.langkah : [];
    if (mentah.length < 1 || mentah.length > 30) return { kode: "INPUT_TIDAK_VALID", error: "Kunjungan yang dikirim tidak punya langkah." };
    const langkah: LangkahSusulan[] = [];
    for (const x of mentah) {
        if (!obj(x) || !JALUR.includes(x.jalur as JalurKunjungan) || !obj(x.body)) return { kode: "INPUT_TIDAK_VALID", error: "Ada langkah kunjungan yang tidak dikenal." };
        const isi = { ...x.body, ...k };
        if (JSON.stringify(isi).includes("\"luring:")) return { kode: "FOTO_BELUM_TERUNGGAH", error: "Foto belum terunggah; kirim ulang saat ada sinyal." };
        langkah.push({ jalur: x.jalur as JalurKunjungan, body: isi, dibuatPada: teks(x.dibuatPada).slice(0, 30), ...(teks(x.tolak) ? { tolak: teks(x.tolak).slice(0, 300) } : {}),
            ...(x.fotoHilang === true ? { fotoHilang: true } : {}) });
    }
    const jam = langkah.flatMap((l) => { const w = waktuLuring(l.body.waktuPerangkat, k.date, kini); return w ? [w.getTime()] : []; });
    return { isi: { id, ...k, sebab: umur > 0 ? "lewat_hari" : "ditolak", kejadianPada: jam.length ? new Date(Math.min(...jam)) : null, langkah } };
}

/** Uang yang dicatat Sales di satu langkah (0 = tidak ada). */
export const uangLangkah = (l: Pick<LangkahSusulan, "jalur" | "body">): number => {
    const t = l.jalur === "ao-control" ? l.body.tagihan : null;
    return obj(t) && t.status === "tertagih" && typeof t.nominal === "number" ? t.nominal : 0;
};

type AoSekarang = { status: string; checkinAt: unknown; checkoutAt: unknown; stokDicatatPada?: unknown; tagihStatus?: string | null } | null | undefined;
/** Langkah yang sudah ada di server tidak ditimpa kiriman lama. Hasil kunjungan tetap diterapkan bila membawa hasil tagih yang belum ada di server. */
export function langkahSudahAda(l: Pick<LangkahSusulan, "jalur" | "body">, ao: AoSekarang): boolean {
    if (!ao) return false;
    if (l.jalur === "checkin") return Boolean(ao.checkinAt);
    if (l.jalur === "checkout") return Boolean(ao.checkoutAt);
    if (l.jalur === "stok") return Boolean(ao.stokDicatatPada);
    return adaHasilKunjungan(ao.status) && (!l.body.tagihan || Boolean(ao.tagihStatus));
}

/** Antrean ponsel boleh dibuang Sales (diulang dari awal) hanya bila masih hari ini dan tidak memuat uang; selain itu dikirim ke SPV. */
export const bolehBuangAntrean = (antrean: readonly Pick<ItemLuring, "jalur" | "body">[], tanggal: string, hariIni: string) =>
    tanggal === hariIni && antrean.every((x) => uangLangkah(x) === 0);
