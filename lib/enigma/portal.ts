/*
 * Tujuan: Klien portal Enigma (https://enigma.enesis.com, "Sistem Pelaporan Sales Distributor") — login ID distributor + password
 *   (tanpa captcha), unggah xlsx, tunggu status di Riwayat Upload, baca Detail log bila validation_error.
 * Caller: scripts/robot-enigma/enigma.mjs (laptop owner, disalin sebagai portal.mts); lib/enigma/jalankan.ts; uji
 *   lib/enigma/portal.test.ts (server tiruan lokal).
 * Dependensi: fetch/FormData bawaan Node, tanpa impor lain: robot menjalankannya langsung dengan Node (type stripping), jadi hanya
 *   sintaks TypeScript yang bisa dihapus (tanpa enum/namespace). Main Functions: unggahEnigma, cekMasukEnigma, uraiRiwayat, uraiDetail,
 *   isianTersembunyi.
 * Side Effects: HTTP ke portal Enigma (login, POST berkas = laporan masuk ke Enesis).
 * Bentuk portal (dibaca 26 Okt 2026): POST /login {subdist_id, password}; form unggah POST / multipart `excel_file` + hidden
 *   `__ncforminfo` (disisipkan firewall NetScaler di HTML); baris riwayat `/upload_detail/<id>` + status; Detail "Status : …",
 *   "Keterangan : …", "Detail log:" berisi "<pesan> pada baris | <n>".
 */
export type HasilUnggah = { id: number; status: string; keterangan: string; log: string[] };
export type BarisRiwayat = { id: number; tanggal: string; berkas: string; status: string };

const tanpaTag = (html: string) => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, "\n")
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, "\"");

/** Baris Riwayat Upload (tabel di beranda), terbaru dulu sesuai urutan portal. */
export function uraiRiwayat(html: string): BarisRiwayat[] {
    return [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].flatMap(([, tr]) => {
        const id = /\/upload_detail\/(\d+)/.exec(tr)?.[1];
        const sel = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => tanpaTag(m[1]).replace(/\s+/g, " ").trim());
        return id && sel.length >= 4 ? [{ id: Number(id), tanggal: sel[0], berkas: sel[1], status: sel[2] }] : [];
    });
}

/** Halaman Detail upload → status, keterangan, dan baris log (pesan validasi). */
export function uraiDetail(html: string) {
    const teks = tanpaTag(html).split("\n").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    const nilai = (label: string) => { const i = teks.indexOf(label); return i >= 0 && teks[i + 1] === ":" ? teks[i + 2] ?? "" : ""; };
    const awalLog = teks.indexOf("Detail log:");
    return { status: nilai("Status"), keterangan: nilai("Keterangan"), log: awalLog >= 0 ? teks.slice(awalLog + 1) : [] };
}

/** Semua input hidden di HTML (NetScaler menyisipkan `__ncforminfo` yang wajib ikut dikirim). */
export function isianTersembunyi(html: string) {
    const isian: Record<string, string> = {};
    for (const [tag] of html.matchAll(/<input[^>]*type=["']hidden["'][^>]*>/gi)) {
        const nama = /name=["']([^"']+)["']/.exec(tag)?.[1];
        if (nama) isian[nama] = /value=["']([^"']*)["']/.exec(tag)?.[1] ?? "";
    }
    return isian;
}

export const FINAL = (status: string) => status === "success" || /error|gagal|fail/i.test(status);
const jeda = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sesi HTTP dengan cookie dan redirect manual (cookie sesi dikirim lewat 302 sesudah login). */
function sesi(dasar: string) {
    const kue = new Map<string, string>();
    /** dijawab: dipanggil sekali begitu permintaan PERTAMA dijawab < 400, sebelum redirect diikuti. */
    return async function minta(jalur: string, init: RequestInit = {}, dijawab?: () => Promise<void>) {
        let url = new URL(jalur, dasar), opsi = init;
        for (let lompat = 0; lompat < 6; lompat++) {
            // Portal tumbang (2 Nov 2026: 503, ECONNRESET, timeout) dilaporkan sebagai gangguan, bukan "login ditolak".
            const res = await fetch(url, { ...opsi, redirect: "manual", signal: AbortSignal.timeout(120_000),
                headers: { ...(opsi.headers as Record<string, string> | undefined), cookie: [...kue].map(([k, v]) => `${k}=${v}`).join("; ") } })
                .catch((e: Error & { cause?: { code?: string; errors?: Array<{ code?: string }> } }) => {
                    throw new Error(`Enigma: portal tidak bisa dihubungi (${e.cause?.code ?? e.cause?.errors?.[0]?.code ?? e.name}), bukan masalah ID/password`);
                });
            if (res.status >= 500) throw new Error(`Enigma: portal sedang gangguan (HTTP ${res.status}), bukan masalah ID/password`);
            for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); if (i > 0) kue.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
            const lokasi = res.headers.get("location");
            const pindah = res.status >= 300 && res.status < 400 && lokasi ? new URL(lokasi, url) : null;
            if (pindah && pindah.origin !== new URL(dasar).origin) throw new Error(`Enigma: redirect ke situs lain ditolak (${pindah.origin})`); // cookie sesi tidak boleh keluar
            if (lompat === 0 && res.status < 400) await dijawab?.();
            if (pindah) { url = pindah; opsi = { method: "GET" }; await res.arrayBuffer(); continue; }
            return { res, html: await res.text(), url };
        }
        throw new Error(`Enigma: redirect berputar di ${jalur}`);
    };
}

const DASAR = "https://enigma.enesis.com";

/** Login lalu buka beranda (form unggah + Riwayat Upload). */
async function masuk(minta: ReturnType<typeof sesi>, akun: { id: string; password: string }) {
    const halamanLogin = await minta("/login");
    // 18 Des 2026: portal menjawab 404 untuk VPS (Singapura) tetapi 200 dari laptop di Indonesia. Tanpa form login, sandi belum diuji.
    if (!/name=["']subdist_id["']/.test(halamanLogin.html)) throw new Error(`Enigma: halaman login tidak bisa dibuka dari komputer ini (HTTP ${halamanLogin.res.status}), bukan masalah ID/password`);
    await minta("/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...isianTersembunyi(halamanLogin.html), subdist_id: akun.id, password: akun.password }).toString() });
    const beranda = await minta("/");
    if (!/name=["']excel_file["']/.test(beranda.html)) throw new Error("Enigma: login ditolak atau halaman unggah tidak ditemukan (cek ID/password Enigma)");
    return beranda;
}

/** Uji login tanpa mengunggah → Riwayat Upload yang tampil di beranda. */
export async function cekMasukEnigma(akun: { id: string; password: string }, dasar = DASAR) {
    return uraiRiwayat((await masuk(sesi(dasar), akun)).html);
}

/** Login → unggah → tunggu status final (default ≤15 menit) → baca Detail. Galat = belum pasti terunggah, dilaporkan ke admin. */
export async function unggahEnigma(akun: { id: string; password: string }, berkas: Buffer, namaBerkas: string,
    opsi: { dasar?: string; tungguMs?: number; selaMs?: number; mengirim?: (sebelum: number) => Promise<void>; diterima?: () => Promise<void> } = {}): Promise<HasilUnggah> {
    const { dasar = DASAR, tungguMs = 15 * 60_000, selaMs = 15_000 } = opsi;
    const minta = sesi(dasar);
    const beranda = await masuk(minta, akun);
    const sebelum = Math.max(0, ...uraiRiwayat(beranda.html).map((r) => r.id));

    const form = new FormData();
    for (const [k, v] of Object.entries(isianTersembunyi(beranda.html))) form.append(k, v);
    form.append("excel_file", new Blob([new Uint8Array(berkas)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), namaBerkas);
    // POST dijawab < 400 (portal: 302 → /) = berkas diterima: tandai SEBELUM GET sesudah 302, agar putus di GET itu tidak membuat
    // cron mengunggah ulang (dobel). Putus sebelum ada jawaban = belum pasti terunggah.
    let diterima = false;
    // Tepat sebelum POST: penanda "mungkin sudah masuk" + nomor unggahan terakhir, agar jawaban yang hilang bisa dicocokkan di Riwayat.
    await opsi.mengirim?.(sebelum);
    const kirim = await minta("/", { method: "POST", body: form }, async () => { diterima = true; await opsi.diterima?.(); }).catch((e: Error) => {
        throw new Error(`${e.message}. ${diterima ? "Portal sudah menerima berkas: cek statusnya di Riwayat Upload, jangan unggah ulang"
            : "Berkas belum pasti terunggah: cek Riwayat Upload di portal sebelum unggah ulang"}`);
    });
    if (kirim.res.status >= 400) throw new Error(diterima ? `Enigma: halaman sesudah unggah HTTP ${kirim.res.status}. Portal sudah menerima berkas: cek statusnya di Riwayat Upload, jangan unggah ulang`
        : `Enigma: unggah ditolak HTTP ${kirim.res.status}`);

    // Galat jaringan sesaat saat menunggu tidak menggagalkan: berkas sudah diterima, terus baca sampai batas waktu.
    for (const batas = Date.now() + tungguMs; ;) {
        const beranda = await minta("/").catch(() => null);
        const baru = beranda ? uraiRiwayat(beranda.html).filter((r) => r.id > sebelum).sort((a, b) => b.id - a.id)[0] : undefined;
        if (baru && FINAL(baru.status)) {
            // Status final sudah terbaca; Detail hanya pelengkap — portal tersendat di sini tak boleh membuat unggahan tercatat gagal.
            const detail = uraiDetail((await minta(`/upload_detail/${baru.id}`).catch(() => null))?.html ?? "");
            return { id: baru.id, status: baru.status, keterangan: detail.keterangan, log: detail.log };
        }
        if (Date.now() > batas) throw new Error(baru ? `Enigma: unggahan ${baru.id} belum selesai diproses (status "${baru.status}")` : "Enigma: unggahan tidak muncul di Riwayat Upload");
        await jeda(selaMs);
    }
}
