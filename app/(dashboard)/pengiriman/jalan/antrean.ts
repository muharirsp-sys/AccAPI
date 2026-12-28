/*
 * Tujuan: Antrean laporan driver di ponsel (owner Q186): disimpan dulu di IndexedDB beserta fotonya, dikirim berurutan saat ada sinyal, dan yang ditolak server ditahan untuk diperiksa.
 * Caller: ./JalanHariIni. Dependensi: form-kontrol/lapangan (kirimFk, GagalKirim), ../Bukti (Laporan, formLaporan), IndexedDB. Main Functions: antre, useAntrean, kirimAntrean, buang, cobaLagi.
 * Side Effects: IndexedDB "kirim-luring"; POST /api/pengiriman/hasil. `id` laporan = `kiriman`, jadi mengirim ulang sesudah jawaban tidak pasti tidak mencatat dua kali.
 * ponytail: tanpa Background Sync (tidak ada di iOS); antrean terkirim saat aplikasi terbuka. Laporan akun lain di ponsel yang sama tidak dikirim dan tidak ditampilkan.
 */
import { useEffect, useRef, useState } from "react";
import { GagalKirim, kirimFk } from "@/app/(dashboard)/form-kontrol/lapangan";
import { URL_KIRIM } from "../bersama";
import { formLaporan, type Laporan } from "../Bukti";

export type LaporanAntre = Laporan & { id: string; oleh: string; gagal?: string };
const BERUBAH = "kirim:antrean-berubah", ANTREAN = "antrean";

async function simpanan<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await new Promise<IDBDatabase>((ok, gagal) => { const r = indexedDB.open("kirim-luring", 1); r.onupgradeneeded = () => { r.result.createObjectStore(ANTREAN, { keyPath: "id" }); }; r.onsuccess = () => ok(r.result); r.onerror = () => gagal(r.error); });
    try { return await new Promise<T>((ok, gagal) => { const t = db.transaction(ANTREAN, mode), r = f(t.objectStore(ANTREAN)); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => gagal(t.error); }); } finally { db.close(); }
}
const kabari = () => window.dispatchEvent(new Event(BERUBAH));
/** Kunci diawali waktu, jadi urutannya sama dengan urutan dicatat. */
export const daftar = async (oleh: string) => (await simpanan<LaporanAntre[]>("readonly", (s) => s.getAll())).filter((x) => x.oleh === oleh);

export async function antre(l: Laporan, oleh: string) {
    await simpanan("readwrite", (s) => s.put({ ...l, oleh, id: `${Date.now().toString(36).padStart(10, "0")}-${crypto.randomUUID()}` } satisfies LaporanAntre))
        .catch(() => { throw new Error("Ponsel tidak bisa menyimpan laporan ini. Kosongkan ruang penyimpanan, lalu simpan lagi."); });
    kabari();
}
export async function buang(id: string) { await simpanan("readwrite", (s) => s.delete(id)); kabari(); }
export async function cobaLagi(l: LaporanAntre) { await simpanan("readwrite", (s) => s.put({ ...l, gagal: undefined })); kabari(); await kirimAntrean(l.oleh); }

/** Tanpa sinyal, jawaban tidak pasti, sesi berakhir, atau server bermasalah: berhenti dan dicoba lagi. Selain itu server menolak isinya. */
const nanti = (e: unknown) => !(e instanceof GagalKirim) || e.tidakPasti || e.status === 401 || e.status === 429 || e.status >= 500;
let berjalan: Promise<number> | null = null;
/** Mengembalikan jumlah laporan yang terkirim. Tidak pernah melempar; navigator.locks mencegah dua tab mengirim bersamaan. */
export function kirimAntrean(oleh: string): Promise<number> {
    const proses = async () => {
        let n = 0, bermasalah = 0;
        for (const l of await daftar(oleh)) {
            if (l.gagal) continue;
            try { await kirimFk(`${URL_KIRIM}/hasil`, formLaporan(l, l.id), { ulangAman: true }); await simpanan("readwrite", (s) => s.delete(l.id)); n++; bermasalah = 0; }
            catch (e) { if (e instanceof GagalKirim && e.status === 500 && ++bermasalah < 3) continue; /* satu laporan bermasalah tidak menahan yang lain; tiga berturut-turut = servernya, berhenti dulu */ if (nanti(e)) break; await simpanan("readwrite", (s) => s.put({ ...l, gagal: (e as Error).message })); }
            kabari();
        }
        return n;
    };
    berjalan ??= (async () => { try { return await (navigator.locks ? navigator.locks.request("kirim-luring", { ifAvailable: true }, (k) => (k ? proses() : 0)) : proses()); } catch { return 0; } finally { berjalan = null; } })();
    return berjalan;
}

/** Antrean akun ini, sekaligus pengirimnya: saat dipasang, saat sinyal kembali, dan tiap 30 detik. `onTerkirim` = saatnya memuat ulang daftar. */
export function useAntrean(oleh: string | undefined, onTerkirim: () => void): LaporanAntre[] {
    const [isi, setIsi] = useState<LaporanAntre[]>([]), terkirim = useRef(onTerkirim);
    useEffect(() => { terkirim.current = onTerkirim; });
    useEffect(() => {
        if (!oleh) return;
        let hidup = true;
        const muat = () => void daftar(oleh).then((x) => { if (hidup) setIsi(x); }).catch(() => {}), kirim = () => void kirimAntrean(oleh).then((n) => { if (hidup && n) terkirim.current(); });
        muat(); kirim();
        window.addEventListener(BERUBAH, muat);
        window.addEventListener("online", kirim);
        const t = setInterval(kirim, 30_000);
        return () => { hidup = false; window.removeEventListener(BERUBAH, muat); window.removeEventListener("online", kirim); clearInterval(t); };
    }, [oleh]);
    return isi;
}
