/*
 * Tujuan: Accurate tiruan untuk uji toko baru: pelanggan disimpan di memori, dibaca dan ditulis lewat alamat yang sama dengan aslinya (list.do, detail.do, save.do), jadi yang diuji adalah
 *   kiriman sungguhan dari lib/accurate-forward dan lib/sync. Caller: lib/form-kontrol/noo-pg.test.ts. Dependensi: lib/accurate-session (encryptSecret), pg.
 * Main Functions: pasangAccurate. Side Effects: mengganti globalThis.fetch dan env Accurate di proses uji; menolak semua alamat lain. Bukan untuk produksi.
 */
import type { Pool } from "pg";

type Obj = Record<string, unknown>;
/** `tolak` = Accurate menolak isian; `masuk-putus` = tersimpan tetapi jawabannya tidak sampai; `putus` = tidak sampai dan tidak tersimpan; `mati` = semua bacaan gagal. */
export type Ulah = "normal" | "tolak" | "masuk-putus" | "putus" | "mati";
const ASAL = "https://uji.accurate.id", DB = "999001";

export async function pasangAccurate(pool: Pool, userId: string, cabang: Record<string, number>) {
    Object.assign(process.env, { ACCURATE_SYNC_USER_ID: userId, ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-toko-baru", ACCURATE_INVOICE_DB_ID: DB });
    const { encryptSecret } = await import("../accurate-session.ts"), asli = globalThis.fetch;
    await pool.query(`INSERT INTO accurate_oauth_session (user_id, access_token, session_host, session_id, database_id, created_at, updated_at) VALUES ($1, $2, $3, $5, $4, now(), now())`,
        [userId, encryptSecret("token-uji"), ASAL, DB, encryptSecret("sesi-uji")]);
    const pelanggan: Obj[] = [], kiriman: Obj[] = [];
    let nomor = 5000;
    /** `sebelum` = dijalankan sebelum tiap permintaan dijawab, untuk menyisipkan tindakan orang lain di tengah pengiriman. */
    const palsu = { ulah: "normal" as Ulah, sebelum: null as ((jalur: string) => Promise<void> | void) | null, pelanggan, kiriman, lepas: () => { globalThis.fetch = asli; } };
    const simpan = (p: Obj) => {
        const r: Obj = { ...p, id: ++nomor, customerBranchName: p.branchName, branchId: cabang[String(p.branchName)], category: { id: 1, name: p.categoryName }, priceCategory: { id: 1, name: p.priceCategoryName }, term: { name: p.termName },
            detailContact: [{ name: p["detailContact[0].name"], mobilePhone: p["detailContact[0].mobilePhone"] }], suspended: false };
        pelanggan.push(r);
        return r;
    };
    globalThis.fetch = (async (alamat: string | URL, init?: RequestInit) => {
        const u = new URL(String(alamat)), k = u.searchParams, balas = (x: unknown) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
        if (u.origin !== ASAL) throw new Error(`uji tidak boleh keluar: ${u.origin}`);
        const jalur = u.pathname.replace("/accurate/api/", "");
        await palsu.sebelum?.(jalur);
        if (palsu.ulah === "mati") throw new TypeError("fetch failed");
        if (jalur === "customer/list.do") {
            const kata = k.get("filter.keywords.val[0]")?.toUpperCase(), nik = k.get("filter.npwpNo.val[0]");
            if (!kata && !nik) throw new Error("uji: list.do tanpa penyaring");
            return balas({ s: true, d: pelanggan.filter((c) => (nik ? c.npwpNo === nik : [c.customerNo, c.name, c.mobilePhone].some((x) => String(x ?? "").toUpperCase().includes(kata!)))).map(({ id, customerNo, name, mobilePhone }) => ({ id, customerNo, name, mobilePhone })) });
        }
        if (jalur === "customer/detail.do") { const d = pelanggan.find((c) => String(c.id) === k.get("id")); return balas(d ? { s: true, d } : { s: false, d: ["Data tidak ditemukan"] }); }
        if (jalur !== "customer/save.do" || init?.method !== "POST") throw new Error(`uji: ${jalur} tidak dikenal`);
        const isi = JSON.parse(String(init.body)) as Obj;
        kiriman.push(isi);
        if (palsu.ulah === "putus") throw new TypeError("fetch failed");
        if (palsu.ulah === "tolak" || pelanggan.some((c) => c.customerNo === isi.customerNo)) return balas({ s: false, d: [palsu.ulah === "tolak" ? "Termin tidak ditemukan" : `Sudah ada data lain dengan nomor ${String(isi.customerNo)}`] });
        const r = simpan(isi);
        if (palsu.ulah === "masuk-putus") throw new TypeError("fetch failed");
        return balas({ s: true, d: ["Pelanggan berhasil disimpan"], r });
    }) as typeof fetch;
    return palsu;
}
