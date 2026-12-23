/*
 * Tujuan: Antrean luring kunjungan di ponsel (owner 12 Des 2026: "mode offline" — kunjungan saja, terkirim otomatis saat ada sinyal, WAJIB di
 *   hari yang sama; owner 23 Des 2026: yang lewat hari dikirim utuh ke SPV sebagai kunjungan susulan, bukan dibuang): IndexedDB (kiriman + foto), pengirim berurutan, hook layar, pratinjau foto luring, siapkan rute di service worker.
 * Caller: visit/[custCode]/{Kunjungan,FotoBukti}.tsx, tabs/TabAo.tsx, Susulan.tsx. Keluar akun membuang cache service worker: components/SidebarLayout.tsx.
 * Dependensi: lib/form-kontrol/luring (murni), ./lapangan (kirimFk, GagalKirim), ./shared (hariIniWita), public/sw.js (pesan hangatkan/bersihkan).
 * Main Functions: simpanFotoLuring, antreLuring, daftarLuring, jalankanAntrean, kirimSusulan, tanggalKunci, buangAntreanKunjungan, useAntreanLuring, useSrcFoto,
 *   siapkanLuring.
 * Side Effects: IndexedDB "fk-luring"; POST /api/upload/form-kontrol + /api/form-kontrol/{checkin,stok,ao-control,checkout,susulan} saat antrean dikirim;
 *   localStorage (URL yang sudah disiapkan hari itu); postMessage ke service worker.
 *
 * Urutan: kiriman dikirim satu per satu menurut waktu antre. Tanpa sinyal / jawaban tidak pasti / sesi berakhir (401) / 429 = berhenti, dicoba
 * lagi (30 dtk, saat online, saat layar dibuka). Kunjungan yang tanggalnya sudah lewat = seluruh langkahnya dikirim sekali sebagai kunjungan
 * susulan untuk diperiksa SPV; server bermasalah (500) = hanya kunjungan itu yang ditahan dan dicoba lagi. Ditolak server hari itu (mis. di luar radius) = ditandai gagal dan kiriman berikutnya untuk kunjungan itu ditahan;
 * salesman mengirimnya ke SPV, atau membuang antrean lalu mengulang (hanya hari ini dan tanpa uang, bolehBuangAntrean). Semua tulis = upsert per
 * kunjungan (lapangan.ts), jadi mengirim ulang sesudah jawaban tidak pasti tidak membuat baris dobel; foto yang sudah terunggah tidak diunggah lagi.
 * ponytail: tanpa Background Sync (tidak ada di iOS) — antrean hanya terkirim saat aplikasi terbuka; navigator.locks (bila ada) mencegah dua
 *   tab mengirim bersamaan.
 */
import { useEffect, useState } from "react";
import { SUSULAN_COBA_LAGI, adalahFotoLuring, fotoLuring, gantiFotoLuring, idFotoLuring, type ItemLuring } from "@/lib/form-kontrol/luring";
import type { LangkahSusulan } from "@/lib/form-kontrol/susulan";
import { GagalKirim, kirimFk } from "./lapangan";
import { hariIniWita } from "./shared";

const NAMA_DB = "fk-luring", ANTREAN = "antrean", FOTO = "foto";
/** Event window: antrean berubah (tambah, terkirim, gagal, dibuang). */
export const LURING_BERUBAH = "fk:luring-berubah";
type Foto = { id: string; blob: Blob; isian: Record<string, string>; dibuat: number; url?: string };

function buka(): Promise<IDBDatabase> {
    return new Promise((ok, gagal) => {
        const r = indexedDB.open(NAMA_DB, 1);
        r.onupgradeneeded = () => { r.result.createObjectStore(ANTREAN, { keyPath: "id" }); r.result.createObjectStore(FOTO, { keyPath: "id" }); };
        r.onsuccess = () => ok(r.result);
        r.onerror = () => gagal(r.error);
    });
}
async function jalan<T>(nama: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    const db = await buka();
    try {
        return await new Promise<T | undefined>((ok, gagal) => {
            const t = db.transaction(nama, mode);
            const req = f(t.objectStore(nama));
            t.oncomplete = () => ok(req ? req.result : undefined);
            t.onerror = () => gagal(t.error);
            t.onabort = () => gagal(t.error);
        });
    } finally { db.close(); }
}
const kabari = () => window.dispatchEvent(new Event(LURING_BERUBAH));
/** id = waktu (urut) + acak. */
const idBaru = () => `${Date.now().toString(36).padStart(10, "0")}-${crypto.randomUUID()}`;

/** Simpan foto yang belum terunggah; kembali "luring:<id>" untuk ditulis di isian. `isian` = kolom FormData unggahan (salesName, lat, …). */
export async function simpanFotoLuring(blob: Blob, isian: Record<string, string>): Promise<string> {
    const id = crypto.randomUUID();
    await jalan(FOTO, "readwrite", (s) => s.put({ id, blob, isian, dibuat: Date.now() } satisfies Foto));
    return fotoLuring(id);
}

export async function antreLuring(it: Omit<ItemLuring, "id" | "dibuatPada">) {
    await jalan(ANTREAN, "readwrite", (s) => s.put({ ...it, id: idBaru(), dibuatPada: new Date().toISOString() } satisfies ItemLuring));
    kabari();
    void jalankanAntrean();
}

export async function daftarLuring(kunci?: string): Promise<ItemLuring[]> {
    if (typeof indexedDB === "undefined") return [];
    const semua = (await jalan<ItemLuring[]>(ANTREAN, "readonly", (s) => s.getAll())) ?? [];
    return semua.filter((x) => !kunci || x.kunci === kunci).sort((a, b) => a.id.localeCompare(b.id));
}

/** Buang semua kiriman satu kunjungan (setelah ditolak server): layar kembali ke keadaan di server, salesman mengulang langkahnya. */
export async function buangAntreanKunjungan(kunci: string) {
    for (const it of await daftarLuring(kunci)) await jalan(ANTREAN, "readwrite", (s) => s.delete(it.id));
    await bersihkanFoto();
    kabari();
}

async function unggah(id: string): Promise<string> {
    const f = await jalan<Foto>(FOTO, "readonly", (s) => s.get(id));
    if (!f) throw new GagalKirim("Foto kunjungan ini tidak ada lagi di ponsel.", false, 0, "FOTO_HILANG");
    if (f.url) return f.url;
    const fd = new FormData();
    fd.append("file", new File([f.blob], "kunjungan.jpg", { type: f.blob.type || "image/jpeg" }));
    for (const [k, v] of Object.entries(f.isian)) fd.append(k, v);
    const d = await kirimFk("/api/upload/form-kontrol", fd).catch((e: unknown) => {
        if (cobaNanti(e) || (e as GagalKirim).status >= 500) throw e;
        throw new GagalKirim("Foto tidak diterima server (harus gambar, paling besar 5 MB). Fotonya masih ada di ponsel.", false, (e as GagalKirim).status, "FOTO_DITOLAK");
    });
    const url = typeof d.url === "string" ? d.url : "";
    if (!url) throw new GagalKirim("Server tidak mengembalikan alamat foto.", true);
    await jalan(FOTO, "readwrite", (s) => s.put({ ...f, url }));
    return url;
}

/** Foto tanpa kiriman: dibuang bila sudah terunggah, atau tersimpan > 1 hari (foto yang baru diambil untuk isian yang belum disimpan tetap). */
async function bersihkanFoto() {
    const dipakai = new Set((await daftarLuring()).flatMap((x) => idFotoLuring(x.body)));
    const semua = (await jalan<Foto[]>(FOTO, "readonly", (s) => s.getAll())) ?? [];
    for (const f of semua) {
        if (!dipakai.has(f.id) && (f.url || Date.now() - f.dibuat > 86_400_000)) await jalan(FOTO, "readwrite", (s) => s.delete(f.id));
    }
}

export const tanggalKunci = (kunci: string) => kunci.slice(kunci.lastIndexOf("|") + 1);
/** Berhenti dan coba lagi nanti (urutan tetap): sinyal, jawaban tidak pasti, sesi berakhir, terlalu sering, IndexedDB galat. */
const cobaNanti = (e: unknown) => !(e instanceof GagalKirim) || e.tidakPasti || e.status === 401 || e.status === 429;

/**
 * Kirim seluruh langkah satu kunjungan ke SPV (POST susulan), lalu hapus dari ponsel. Hanya foto yang memang sudah tidak ada di ponsel yang dilewati;
 * foto yang ditolak server menahan kiriman sampai Sales memilih `tanpaFoto`. id = kiriman TERAKHIR: mengulang aman, langkah yang ditambah sesudahnya
 * digabung server. Gagal = tersimpan di antrean (SUSULAN_*), lalu dilempar.
 */
export async function kirimSusulan(kunci: string, tanpaFoto = false): Promise<void> {
    const items = await daftarLuring(kunci);
    if (items.length === 0) return;
    try { await kirimSemua(kunci, items, tanpaFoto); } catch (e) {
        if (!cobaNanti(e)) {
            const g = e as GagalKirim, dulu = items[0].gagal, kode = g.status >= 500 ? SUSULAN_COBA_LAGI : `SUSULAN_${g.kode ?? "DITOLAK"}`;
            await jalan(ANTREAN, "readwrite", (s) => s.put({ ...items[0], gagal: { pesan: g.message, kode, asal: tolakAsal(dulu) } } satisfies ItemLuring));
            kabari();
        }
        throw e;
    }
    for (const it of items) await jalan(ANTREAN, "readwrite", (s) => s.delete(it.id));
    await bersihkanFoto();
    kabari();
}
/** Kalimat penolakan kiriman biasa, juga sesudah pengiriman ke SPV sempat gagal. */
const tolakAsal = (g: ItemLuring["gagal"]) => (g?.kode?.startsWith("SUSULAN_") ? g.asal : g?.pesan);

async function kirimSemua(kunci: string, items: ItemLuring[], tanpaFoto: boolean) {
    const langkah: LangkahSusulan[] = [];
    for (const it of items) {
        const url: Record<string, string> = {};
        let hilang = false;
        for (const id of idFotoLuring(it.body)) {
            try { url[id] = await unggah(id); } catch (e) {
                const kode = e instanceof GagalKirim ? e.kode : undefined;
                if (kode !== "FOTO_HILANG" && !(tanpaFoto && kode === "FOTO_DITOLAK")) throw e;
                url[id] = "";
                hilang = true;
            }
        }
        const tolak = tolakAsal(it.gagal);
        langkah.push({ jalur: it.jalur, body: gantiFotoLuring(it.body, url), dibuatPada: it.dibuatPada, ...(tolak ? { tolak } : {}), ...(hilang ? { fotoHilang: true } : {}) });
    }
    const { salesCode, custCode, principle } = items[0].body;
    await kirimFk("/api/form-kontrol/susulan", { id: items[items.length - 1].id, salesCode, custCode, principle, date: tanggalKunci(kunci), langkah }, { ulangAman: true });
}

async function proses() {
    const tahan = new Set<string>(), hariIni = hariIniWita();
    for (const it of await daftarLuring()) {
        if (tahan.has(it.kunci)) continue;
        // Lewat hari (menurut ponsel atau server): seluruh kunjungan sekaligus ke SPV. SUSULAN_* = server menolak menerimanya; tidak diulang otomatis,
        // kecuali servernya sedang bermasalah.
        const kode = it.gagal?.kode;
        if (kode === SUSULAN_COBA_LAGI || ((tanggalKunci(it.kunci) < hariIni || kode === "TANGGAL_BUKAN_HARI_INI") && !kode?.startsWith("SUSULAN_"))) {
            tahan.add(it.kunci);
            try { await kirimSusulan(it.kunci); } catch (e) { if (cobaNanti(e)) return; }
            continue;
        }
        if (it.gagal) { tahan.add(it.kunci); continue; }
        try {
            const url: Record<string, string> = {};
            for (const id of idFotoLuring(it.body)) url[id] = await unggah(id);
            await kirimFk(`/api/form-kontrol/${it.jalur}`, gantiFotoLuring(it.body, url), { ulangAman: true });
            await jalan(ANTREAN, "readwrite", (s) => s.delete(it.id));
            await bersihkanFoto();
        } catch (e) {
            if (cobaNanti(e)) return;
            const g = e as GagalKirim;
            await jalan(ANTREAN, "readwrite", (s) => s.put({ ...it, gagal: { pesan: g.message, kode: g.kode } } satisfies ItemLuring));
            tahan.add(it.kunci);
        } finally { kabari(); }
    }
}

let berjalan: Promise<void> | null = null;
/** Kirim antrean (sekali jalan per tab; antar-tab dijaga navigator.locks bila ada). Tidak pernah melempar. */
export function jalankanAntrean(): Promise<void> {
    if (typeof window === "undefined" || typeof indexedDB === "undefined") return Promise.resolve();
    berjalan ??= (async () => {
        try {
            const kunci = navigator.locks;
            await (kunci ? kunci.request("fk-luring", { ifAvailable: true }, (l) => (l ? proses() : undefined)) : proses());
        } catch { /* IndexedDB tidak tersedia / galat: dicoba lagi nanti */ }
        finally { berjalan = null; }
    })();
    return berjalan;
}

/** Antrean (semua, atau satu kunjungan) + menjalankan pengirim: saat dipasang, saat online, tiap 30 dtk. */
export function useAntreanLuring(kunci?: string): ItemLuring[] {
    const [items, setItems] = useState<ItemLuring[]>([]);
    useEffect(() => {
        let hidup = true;
        const muat = () => void daftarLuring(kunci).then((x) => { if (hidup) setItems(x); }).catch(() => {});
        const coba = () => void jalankanAntrean();
        muat();
        coba();
        window.addEventListener(LURING_BERUBAH, muat);
        window.addEventListener("online", coba);
        const t = setInterval(coba, 30_000);
        return () => { hidup = false; window.removeEventListener(LURING_BERUBAH, muat); window.removeEventListener("online", coba); clearInterval(t); };
    }, [kunci]);
    return items;
}

/** src gambar untuk url foto: "luring:<id>" -> object URL dari ponsel (dicabut saat berganti); lainnya apa adanya. */
export function useSrcFoto(url: string | null | undefined): string | null {
    const [src, setSrc] = useState<{ url: string; src: string } | null>(null);
    useEffect(() => {
        if (!adalahFotoLuring(url)) return;
        let hidup = true, u: string | null = null;
        void jalan<Foto>(FOTO, "readonly", (s) => s.get(url.slice("luring:".length))).then((f) => {
            if (!hidup || !f) return;
            u = URL.createObjectURL(f.blob);
            setSrc({ url, src: u });
        }).catch(() => {});
        return () => { hidup = false; if (u) URL.revokeObjectURL(u); };
    }, [url]);
    return adalahFotoLuring(url) ? (src?.url === url ? src.src : null) : url ?? null;
}

/**
 * Siapkan rute hari ini di ponsel (owner 12 Des 2026): service worker menyimpan halaman kunjungan + data tiap toko supaya bisa dibuka tanpa
 * sinyal. Hanya URL yang belum disiapkan hari ini; yang berhasil dicatat di localStorage (dibalas service worker).
 */
const disiapkan = new Set<string>();
export function siapkanLuring(urls: string[]) {
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker?.controller : null;
    if (!sw || !navigator.onLine) return;
    const kunci = `fk-luring-siap-${hariIniWita()}`;
    let sudah: string[] = [];
    try { sudah = JSON.parse(localStorage.getItem(kunci) ?? "[]") as string[]; } catch { /* rusak = mulai lagi */ }
    const baru = [...new Set(urls)].filter((u) => !sudah.includes(u) && !disiapkan.has(u));
    if (baru.length === 0) return;
    baru.forEach((u) => disiapkan.add(u));
    const lepas = () => baru.forEach((u) => disiapkan.delete(u));
    const batas = setTimeout(lepas, 180_000);
    const ch = new MessageChannel();
    ch.port1.onmessage = (e: MessageEvent<{ ok?: string[] }>) => {
        clearTimeout(batas);
        lepas();
        try {
            for (const k of Object.keys(localStorage)) if (k.startsWith("fk-luring-siap-") && k !== kunci) localStorage.removeItem(k);
            const kini = JSON.parse(localStorage.getItem(kunci) ?? "[]") as string[];
            localStorage.setItem(kunci, JSON.stringify([...new Set([...kini, ...(e.data.ok ?? [])])]));
        } catch { /* penyimpanan penuh: disiapkan ulang lain kali */ }
    };
    sw.postMessage({ tipe: "hangatkan", urls: baru }, [ch.port2]);
}

