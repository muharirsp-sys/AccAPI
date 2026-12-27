/*
 * Tujuan: Absen yang ditekan saat tidak ada sinyal (owner Q360): disimpan di ponsel beserta jamnya, dikirim saat aplikasi terbuka dan sinyal kembali. Yang ditolak server ditahan untuk diperiksa.
 * Caller: ./Absen. Dependensi: POST /api/saya, localStorage. Main Functions: kirimLangsung, simpanAntre, buangAntre, useAntrean. Side Effects: localStorage "absen-antre", HTTP. `id` tetap sama saat dikirim ulang, jadi tidak tercatat dua kali.
 * ponytail: localStorage cukup karena isinya hanya beberapa baris tanpa foto. Absen akun lain di ponsel yang sama tidak dikirim dan tidak ditampilkan.
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

export type Absen = { id: string; oleh: string; arah: "masuk" | "pulang"; pada: string; lat: number | null; lng: number | null; akurasi: number | null; kegiatan: string; catatan: string };
/** `gagal` = ditolak server; `tunggu` = belum bisa dikirim karena hal selain sinyal, misalnya harus masuk ulang. */
export type AbsenAntre = Absen & { gagal?: string; luarKantor?: boolean; tunggu?: string };
const KUNCI = "absen-antre", BERUBAH = "absen:berubah";
const mentah = () => { try { return localStorage.getItem(KUNCI) ?? "[]"; } catch { return "[]"; } };
const urai = (s: string): AbsenAntre[] => { try { const v = JSON.parse(s) as unknown; return Array.isArray(v) ? v as AbsenAntre[] : []; } catch { return []; } };
function tulis(f: (x: AbsenAntre[]) => AbsenAntre[]) {
    try { localStorage.setItem(KUNCI, JSON.stringify(f(urai(mentah())))); } catch { throw new Error("Ponsel tidak bisa menyimpan absen ini. Kosongkan ruang penyimpanan, lalu coba lagi."); }
    window.dispatchEvent(new Event(BERUBAH));
}
export const buangAntre = (id: string) => tulis((x) => x.filter((y) => y.id !== id));
export const simpanAntre = (l: AbsenAntre) => tulis((x) => [...x.filter((y) => y.id !== l.id), l]);

type Jawaban = { jadi: { tanggal: string; pada: string; lokasi: string } } | { nanti: string } | { tolak: string; luarKantor: boolean };
/** `nanti` = belum pasti sampai di server: simpan lalu kirim lagi dengan id yang sama. */
async function kirimAbsen({ id, oleh, arah, pada, lat, lng, akurasi, kegiatan, catatan }: Absen, luring: boolean): Promise<Jawaban> {
    const r = await fetch("/api/saya", { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(20_000), body: JSON.stringify({ aksi: "absen", id, oleh, arah, pada, kirim: new Date().toISOString(), luring, lat, lng, akurasi, kegiatan, catatan }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) as { tanggal: string; pada: string; lokasi: string; error?: string } | null : null;
    if (r?.ok && j) return { jadi: j };
    if (r?.status === 401) return { nanti: j?.error && j.error !== "Unauthorized" ? j.error : "Sesi login berakhir. Masuk ulang supaya absennya terkirim." };
    if (!r || !j?.error || r.status === 429 || r.status >= 500) return { nanti: "" };
    return { tolak: j.error, luarKantor: r.status === 422 };
}
let berjalan = false;
/** Yang sedang dikirim langsung dari tombolnya, supaya pengirim antrean tidak mengirimnya bersamaan. */
const sedang = new Set<string>();
export async function kirimLangsung(l: Absen, luring: boolean): Promise<Jawaban> { sedang.add(l.id); try { return await kirimAbsen(l, luring); } finally { sedang.delete(l.id); } }
async function kirimSemua(oleh: string): Promise<number> {
    if (berjalan) return 0;
    berjalan = true;
    let n = 0;
    try {
        for (const l of urai(mentah()).filter((x) => x.oleh === oleh).sort((a, b) => a.pada.localeCompare(b.pada))) {
            // Absen yang menunggu pilihan kegiatan menahan yang sesudahnya, supaya pulang tidak mendahului masuknya.
            if (l.luarKantor || sedang.has(l.id)) break;
            if (l.gagal) continue;
            const r = await kirimAbsen(l, true);
            if ("nanti" in r) { if (r.nanti !== (l.tunggu ?? "")) simpanAntre({ ...l, tunggu: r.nanti || undefined }); break; }
            if ("jadi" in r) { buangAntre(l.id); n++; } else simpanAntre({ ...l, gagal: r.tolak, luarKantor: r.luarKantor });
        }
    } catch { /* penyimpanan penuh: dicoba lagi pada putaran berikutnya */ } finally { berjalan = false; }
    return n;
}
const pasang = (f: () => void) => { window.addEventListener(BERUBAH, f); window.addEventListener("storage", f); return () => { window.removeEventListener(BERUBAH, f); window.removeEventListener("storage", f); }; };
/** Antrean akun ini sekaligus pengirimnya: saat dibuka, saat sinyal kembali, dan tiap 30 detik. */
export function useAntrean(oleh: string, onTerkirim: () => void): AbsenAntre[] {
    const isi = useSyncExternalStore(pasang, mentah, () => "[]"), terkirim = useRef(onTerkirim);
    useEffect(() => { terkirim.current = onTerkirim; });
    useEffect(() => {
        let hidup = true;
        const kirim = () => void kirimSemua(oleh).then((n) => { if (hidup && n) terkirim.current(); });
        kirim();
        window.addEventListener("online", kirim);
        const t = setInterval(kirim, 30_000);
        return () => { hidup = false; window.removeEventListener("online", kirim); clearInterval(t); };
    }, [oleh]);
    return useMemo(() => urai(isi).filter((x) => x.oleh === oleh), [isi, oleh]);
}
