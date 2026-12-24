/**
 * Tujuan: kiriman massal Konsol ke Accurate selain pelunasan penjualan. Paket 100 baris; nasib tiap baris dibaca dari jawaban Accurate, sehingga
 *   baris yang sudah tersimpan tidak pernah dikirim dua kali (25 Des 2026: dulu paket berjawaban campuran dikirim ulang seluruhnya).
 * Caller: `executeBulkPayload` di page.tsx; uji lib/konsol-kirim-massal.test.ts.
 * Dependensi: accurateFetch, classifyBulkSaveResponse, classifyWriteError (lib/apiFetcher).
 * Main Functions: kirimMassal, nasibPerBaris.
 * Side Effects: POST tulis ke Accurate lewat `kirim` (bawaan accurateFetch); console.error per paket yang gagal.
 */
import { accurateFetch, classifyBulkSaveResponse, classifyWriteError } from "@/lib/apiFetcher";

export const UKURAN_PAKET = 100;

/** masuk = tersimpan; ditolak = Accurate menjawab menolak; tidak_pasti = mungkin tersimpan; tidak_terkirim = ditahan sebelum sampai ke Accurate. */
export type NasibBaris = { status: "masuk" | "ditolak" | "tidak_pasti" | "tidak_terkirim"; pesan: string; item?: unknown };
type Jawab = { s?: unknown; d?: unknown } | null | undefined;

const alasan = (x: Jawab, cadangan: string): string => {
  const d = Array.isArray(x?.d) ? x.d[0] : x?.d;
  if (d === undefined || d === null || d === "") return cadangan;
  return typeof d === "object" ? alasan(d as Jawab, JSON.stringify(d)) : String(d);
};

/**
 * Nasib `n` baris dari satu jawaban. Jawaban tanpa hasil per baris (mis. hanya pesan) = `utuh` untuk semua baris. `ketat` (amplop menolak):
 * baris ber-s:true baru dianggap masuk bila membawa id dokumen (classifyBulkSaveResponse), selain itu tidak pasti.
 */
export function nasibPerBaris(jawab: unknown, n: number, utuh: NasibBaris, ketat = false): NasibBaris[] {
  const d = Array.isArray(jawab) ? jawab : (jawab as Jawab)?.d;
  const daftar: Jawab[] = Array.isArray(d) ? d : [];
  const semua = (h: NasibBaris) => Array.from({ length: n }, () => ({ ...h }));
  if (!daftar.some((x) => typeof x?.s === "boolean")) return semua(utuh);
  // Satu penolakan untuk seluruh paket = semua ditolak. Jumlah lain yang tidak sama tidak menyebut nasib baris yang tidak dijawab.
  if (daftar.length !== n && !(daftar.length === 1 && daftar[0]?.s === false)) {
    return semua({ status: "tidak_pasti", pesan: `Accurate menjawab ${daftar.length} hasil untuk ${n} baris, jadi tidak jelas baris mana yang tersimpan.` });
  }
  return Array.from({ length: n }, (_, i): NasibBaris => {
    const x = daftar.length === n ? daftar[i] : daftar[0];
    if (x?.s === false) return { status: "ditolak", pesan: alasan(x, utuh.pesan || "Ditolak Accurate tanpa alasan.") };
    if (x?.s === true && (!ketat || classifyBulkSaveResponse([x]).kind === "posted")) return { status: "masuk", pesan: "", item: x };
    return { status: "tidak_pasti", pesan: "Jawaban Accurate untuk baris ini tidak jelas." };
  });
}

/**
 * Kirim semua baris, paket demi paket. Paket yang ditolak dikirim ulang satu per satu supaya satu baris salah tidak menahan yang lain, tetapi
 * HANYA baris yang jelas ditolak dan hanya bila tidak ada baris yang tidak pasti di paket itu. Penolakan sebelum sampai ke Accurate
 * (4xx + sent:false) menghentikan kiriman: paket itu dan sesudahnya tidak terkirim (`dihentikan` berisi sebabnya).
 */
export async function kirimMassal(rows: unknown[], route: { path: string; method: string }, lapor: (pesan: string) => void,
  kirim: (path: string, method: string, payload: unknown) => Promise<unknown> = accurateFetch): Promise<{ hasil: NasibBaris[]; dihentikan: string }> {
  const hasil: NasibBaris[] = [];
  const totalPaket = Math.ceil(rows.length / UKURAN_PAKET);
  const coba = async (baris: unknown[]) => {
    try {
      const data = await kirim(route.path, route.method, baris);
      return { nasib: nasibPerBaris(data, baris.length, { status: "masuk", pesan: "", item: data }), galat: false, terkirim: true };
    } catch (e) {
      const err = e as { message?: string; rawErrorObject?: { sent?: unknown } };
      const pesan = err?.message || "Accurate tidak memberi jawaban yang terbaca.";
      const ditolak = classifyWriteError(e).kind === "rejected";
      if (ditolak && err.rawErrorObject?.sent === false) {
        return { nasib: baris.map((): NasibBaris => ({ status: "tidak_terkirim", pesan })), galat: true, terkirim: false };
      }
      return { nasib: nasibPerBaris(err?.rawErrorObject, baris.length, { status: ditolak ? "ditolak" : "tidak_pasti", pesan }, true), galat: true, terkirim: true };
    }
  };

  for (let p = 0; p < totalPaket; p++) {
    const awal = p * UKURAN_PAKET;
    const paket = rows.slice(awal, awal + UKURAN_PAKET);
    lapor(`Tahap ${p + 1} dari ${totalPaket}: mengirim baris ${awal + 1} sampai ${awal + paket.length}…`);
    const { nasib, galat, terkirim } = await coba(paket);
    if (!terkirim) {
      const pesan = nasib[0].pesan;
      hasil.push(...rows.slice(awal).map((): NasibBaris => ({ status: "tidak_terkirim", pesan })));
      return { hasil, dihentikan: `Dihentikan di tahap ${p + 1}: ${pesan} Tahap ${p + 1} sampai ${totalPaket} TIDAK terkirim.` };
    }
    if (galat) console.error(`Kiriman massal tahap ${p + 1} gagal:`, nasib.find((h) => h.status !== "masuk")?.pesan);
    if (galat && paket.length > 1 && nasib.every((h) => h.status === "masuk" || h.status === "ditolak")) {
      lapor(`Tahap ${p + 1} ditolak. Mengirim ulang baris yang ditolak satu per satu…`);
      for (let i = 0; i < paket.length; i++) if (nasib[i].status === "ditolak") nasib[i] = (await coba([paket[i]])).nasib[0];
    }
    hasil.push(...nasib);
  }
  return { hasil, dihentikan: "" };
}
