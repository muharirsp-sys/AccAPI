/*
 * Tujuan: Klien portal SIAPI ABC (https://siapi.id, menu Aplikasi Distributor › Accurate, App ID 012) — login lalu unggah CSV laporan
 *   ABCPI lewat alur 3 tahap layar "Upload Data Accurate": 1. Validasi & Preview, 2. Hapus Data Periode, 3. Simpan ke Temporary.
 *   Pengganti FTP ABC (owner 14 Des 2026: "abcpi sekarang kirim ke sini").
 * Caller: lib/abcpi/jalankan.ts; uji lib/abcpi/siapi.test.ts (fetch tiruan).
 * Dependensi: fetch/FormData bawaan Node. Main Functions: unggahSiapi, ujiLoginSiapi.
 * Side Effects: HTTP ke siapi.id — hapus + simpan data Temporary periode itu (= laporan masuk ke ABC), riwayat warning.
 * Bentuk portal (dibaca 14 Des 2026 dari static/js/auth.js, api.js, aplikasi/upload_helper.js, aplikasi/v_accurate.js):
 *   POST /api/v1/login JSON {username, password} → cookie sesi (HttpOnly); POST /api/v1/logout.
 *   GET /api/v1/aplikasi/v_accurate?srcidsap=dist&srctipe=012 → {rows:[{idsap, distnm}]} = distributor milik akun.
 *   POST /api/v1/aplikasi/v_accurate/upload?mode=preview multipart {appid, idsap, dedup_identical, files[]} → {upload_token, idsap,
 *   periods, valid_rows, error_count, errors[{row, field, value, message}], warnings[{invno, pcode, jumj_lama, jumj_baru, net_lama,
 *   net_baru}], stock_valid_rows}; mode=save_warnings {upload_token}; mode=delete_period {appid, thnprd, idsap, upload_token} diulang
 *   selama satu batch menghapus ≥ 10000 baris; mode=commit {upload_token, skip_delete=true} → {inserted, stock_inserted}.
 *   Jawaban bisa {data:{…}} atau langsung {…}; galat {message|error}.
 */
export type AkunSiapi = { username: string; password: string };
export type HasilSiapi = { idsap: string; distnm: string; periode: string; sales: number; stok: number; dihapus: number; peringatan: string[] };
type Obj = Record<string, unknown>;
type Opsi = { dasar?: string; fetch?: typeof fetch };

const APP_ID = "012";
const UPLOAD = "/api/v1/aplikasi/v_accurate/upload";
const BATCH_HAPUS = 10_000; // upload_helper.js: ulangi delete_period selama satu batch ≥ 10000 baris

const isi = (j: unknown): Obj => { const o = (j && typeof j === "object" ? j : {}) as Obj; return (o.data && typeof o.data === "object" ? o.data : o) as Obj; };
const angka = (v: unknown) => Number(v) || 0;

/** Sesi cookie: login → panggil → logout. Galat HTTP membawa pesan portal. */
function sesi(opsi: Opsi) {
    const { dasar = "https://siapi.id", fetch: f = fetch } = opsi;
    const kue = new Map<string, string>();
    return async function minta(jalur: string, init: { method?: string; json?: unknown; form?: FormData } = {}) {
        const res = await f(new URL(jalur, dasar), {
            method: init.method ?? "GET", redirect: "manual", signal: AbortSignal.timeout(300_000),
            headers: { "X-Requested-With": "XMLHttpRequest", ...(init.json ? { "Content-Type": "application/json" } : {}),
                ...(kue.size ? { cookie: [...kue].map(([k, v]) => `${k}=${v}`).join("; ") } : {}) },
            body: init.json ? JSON.stringify(init.json) : init.form,
        }).catch((e: Error & { cause?: { code?: string } }) => {
            throw new Error(`SIAPI: portal tidak bisa dihubungi (${e.cause?.code ?? e.name}), bukan masalah akun`);
        });
        for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); if (i > 0) kue.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
        const j = await res.json().catch(() => null) as Obj | null;
        if (!res.ok) throw new Error(`SIAPI ${jalur.split("?")[0]}: ${String(j?.message ?? j?.error ?? `HTTP ${res.status}`)}`.slice(0, 400));
        return isi(j);
    };
}

type Minta = ReturnType<typeof sesi>;

/** Login + distributor milik akun di aplikasi Accurate (012). Robot hanya untuk akun dengan TEPAT satu distributor. */
async function masuk(minta: Minta, akun: AkunSiapi) {
    await minta("/api/v1/login", { method: "POST", json: { username: akun.username, password: akun.password } });
    const rows = ((await minta(`/api/v1/aplikasi/v_accurate?srcidsap=dist&srctipe=${APP_ID}`)).rows ?? []) as Obj[];
    const idsap = String(rows[0]?.idsap ?? "").trim();
    if (rows.length !== 1 || !idsap) throw new Error(`SIAPI: akun ${akun.username} terdaftar di ${rows.length} distributor aplikasi Accurate (012)${idsap ? "" : " tanpa idsap"}; robot butuh tepat satu`);
    return { idsap, distnm: String(rows[0].distnm ?? "").trim() };
}

/** Untuk form akun: login diterima dan distributornya terbaca, lalu keluar. */
export async function ujiLoginSiapi(akun: AkunSiapi, opsi: Opsi = {}) {
    const minta = sesi(opsi);
    try { return await masuk(minta, akun); } finally { await minta("/api/v1/logout", { method: "POST" }).catch(() => undefined); }
}

/**
 * Seperti tombol 1-2-3 di layar Upload Data Accurate untuk periode `thnprd` (YYYYMM). Galat validasi, periode/distributor tak cocok
 * = berhenti SEBELUM hapus (data SIAPI tidak tersentuh). Galat sesudah hapus = periode kosong sampai unggah ulang (pesannya bilang begitu).
 */
export async function unggahSiapi(akun: AkunSiapi, berkas: Array<{ nama: string; isi: Buffer }>, thnprd: string, opsi: Opsi = {}): Promise<HasilSiapi> {
    const minta = sesi(opsi);
    try {
        const { idsap, distnm } = await masuk(minta, akun);
        const form = (isian: Record<string, string>) => { const fd = new FormData(); for (const [k, v] of Object.entries(isian)) fd.append(k, v); return fd; };

        const uji = form({ appid: APP_ID, idsap, dedup_identical: "false" }); // baris kembar sudah digabung laporan.ts (aturan owner 7 Des)
        for (const b of berkas) uji.append("files", new Blob([new Uint8Array(b.isi)], { type: "text/csv" }), b.nama);
        const pv = await minta(`${UPLOAD}?mode=preview`, { method: "POST", form: uji });
        const galat = (pv.errors ?? []) as Obj[];
        if (angka(pv.error_count) || galat.length) {
            throw new Error(`SIAPI menolak ${angka(pv.error_count) || galat.length} baris (data SIAPI tidak diubah): `
                + galat.slice(0, 10).map((e) => `baris ${e.row} ${e.field} ${e.value}: ${e.message}`).join("; "));
        }
        const token = String(pv.upload_token ?? "");
        const periode = ((pv.periods ?? []) as unknown[]).map(String);
        if (!token) throw new Error("SIAPI: validasi tidak memberi upload_token (data SIAPI tidak diubah)");
        if (periode.join() !== thnprd) throw new Error(`SIAPI: periode berkas ${periode.join(", ") || "-"} ≠ ${thnprd} (data SIAPI tidak diubah)`);
        if (String(pv.idsap ?? "").trim() !== idsap) throw new Error(`SIAPI: distributor terbaca ${String(pv.idsap)} ≠ ${idsap} (data SIAPI tidak diubah)`);

        const warn = (pv.warnings ?? []) as Obj[];
        const peringatan = warn.slice(0, 20).map((w) => `${w.invno} ${w.pcode}: JumJ ${w.jumj_lama}→${w.jumj_baru}, Net ${w.net_lama}→${w.net_baru}`);
        if (warn.length > 20) peringatan.push(`dan ${warn.length - 20} warning lagi`);
        // Owner 14 Des: warning penyesuaian harga = simpan riwayatnya (tombol "Cetak PDF Warning") lalu lanjut, dilaporkan ke admin.
        if (warn.length) await minta(`${UPLOAD}?mode=save_warnings`, { method: "POST", form: form({ upload_token: token }) });

        let dihapus = 0;
        const sudahDihapus = (e: Error) => new Error(`${e.message}. Data periode ${thnprd} di SIAPI SUDAH DIHAPUS (${dihapus} baris) tetapi data baru belum tersimpan: kirim ulang`);
        if (angka(pv.valid_rows) > 0) { // berkas tanpa sales (stok saja): layar langsung Simpan tanpa hapus periode
            for (let i = 0; ; i++) {
                if (i === 100) throw sudahDihapus(new Error("SIAPI: hapus periode belum selesai sesudah 100 batch"));
                const n = angka((await minta(`${UPLOAD}?mode=delete_period`, { method: "POST", form: form({ appid: APP_ID, thnprd, idsap, upload_token: token }) })
                    .catch((e: Error) => { throw dihapus ? sudahDihapus(e) : e; })).deleted_rows);
                dihapus += n;
                if (n < BATCH_HAPUS) break;
            }
        }
        const simpan = await minta(`${UPLOAD}?mode=commit`, { method: "POST", form: form({ upload_token: token, skip_delete: "true" }) }).catch((e: Error) => { throw sudahDihapus(e); });
        const sales = angka(simpan.inserted), stok = angka(simpan.stock_inserted);
        if (sales !== angka(pv.valid_rows)) peringatan.push(`SIAPI menyimpan ${sales} baris sales, validasi ${angka(pv.valid_rows)}`);
        if (stok !== angka(pv.stock_valid_rows)) peringatan.push(`SIAPI menyimpan ${stok} baris stok, validasi ${angka(pv.stock_valid_rows)}`);
        return { idsap, distnm, periode: thnprd, sales, stok, dihapus, peringatan };
    } finally {
        await minta("/api/v1/logout", { method: "POST" }).catch(() => undefined);
    }
}
