/* Kunci: klien SIAPI menjalankan login → validasi → (warning) → hapus periode berulang → simpan, membawa cookie sesi; validasi
 * bergalat atau periode lain = berhenti SEBELUM hapus. Portal tiruan lewat fetch suntikan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { unggahSiapi } from "./siapi.ts";

function portal(preview: Record<string, unknown>, hapus = [10_000, 7]) {
    const jejak: string[] = [];
    const f = (async (url: URL, init: RequestInit) => {
        const jalur = `${url.pathname}${url.search}`;
        const form: Record<string, string> = {};
        if (init.body instanceof FormData) for (const [k, v] of init.body.entries()) form[k] = [form[k], typeof v === "string" ? v : (v as File).name].filter(Boolean).join("+");
        const kue = (init.headers as Record<string, string>).cookie ?? "";
        jejak.push(`${init.method} ${jalur} ${JSON.stringify(form)} ${kue}`);
        const json = (b: unknown, status = 200, kepala: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...kepala } });
        if (jalur === "/api/v1/login") return json({ success: true }, 200, { "set-cookie": "sess=abc; Path=/; HttpOnly" });
        if (!kue.includes("sess=abc")) return json({ message: "Token missing" }, 401);
        if (jalur.startsWith("/api/v1/aplikasi/v_accurate?srcidsap=dist")) return json({ rows: [{ idsap: "0000124094", distnm: "CV. SURYA PERKASA" }], total: 1 });
        if (jalur.endsWith("mode=preview")) return json({ data: preview });
        if (jalur.endsWith("mode=save_warnings")) return json({ success: true });
        if (jalur.endsWith("mode=delete_period")) return json({ data: { deleted_rows: hapus.shift() ?? 0 } });
        if (jalur.endsWith("mode=commit")) return json({ data: { inserted: preview.valid_rows, stock_inserted: preview.stock_valid_rows, periods: ["202612"] } });
        if (jalur === "/api/v1/logout") return json({ success: true });
        return json({ message: "tidak dikenal" }, 404);
    }) as unknown as typeof fetch;
    return { f, jejak };
}
const akun = { username: "Adm-Suryaperkasa", password: "rahasia" };
const berkas = [{ nama: "SP_20261213_SALES.csv", isi: Buffer.from("a|b\r\n") }, { nama: "SP_20261213_STOCK.csv", isi: Buffer.from("c|d\r\n") }];
const bersih = { upload_token: "tok1", idsap: "0000124094", periods: ["202612"], valid_rows: 4161, stock_valid_rows: 40, error_count: 0, errors: [] };

test("alur 1-2-3: warning disimpan, hapus periode diulang sampai batch < 10000, simpan, logout; cookie ikut", async () => {
    const { f, jejak } = portal({ ...bersih, warnings: [{ invno: "INV/2612/AB00001", pcode: "BT103206", jumj_lama: 1, jumj_baru: 2, net_lama: 3, net_baru: 4 }] });
    const h = await unggahSiapi(akun, berkas, "202612", { fetch: f });
    assert.deepEqual({ ...h, peringatan: h.peringatan.length }, { idsap: "0000124094", distnm: "CV. SURYA PERKASA", periode: "202612", sales: 4161, stok: 40, dihapus: 10_007, peringatan: 1 });
    assert.match(h.peringatan[0], /INV\/2612\/AB00001 BT103206: JumJ 1→2, Net 3→4/);
    const langkah = jejak.map((j) => j.split(" ")[1].replace(/^.*mode=/, "").replace(/\?.*/, ""));
    assert.deepEqual(langkah, ["/api/v1/login", "/api/v1/aplikasi/v_accurate", "preview", "save_warnings", "delete_period", "delete_period", "commit", "/api/v1/logout"]);
    assert.match(jejak[2], /"appid":"012","idsap":"0000124094","dedup_identical":"false","files":"SP_20261213_SALES.csv\+SP_20261213_STOCK.csv"/);
    assert.match(jejak[4], /"thnprd":"202612","idsap":"0000124094","upload_token":"tok1"/);
    assert.match(jejak[6], /"upload_token":"tok1","skip_delete":"true"/);
});

test("galat validasi atau periode lain: berhenti sebelum hapus periode", async () => {
    const galat = portal({ ...bersih, upload_token: "", error_count: 3, errors: [{ row: 1959, field: "DUPLIKAT PRODUK", value: "Inv=INV/2611/AB00533", message: "Duplikat identik" }] });
    await assert.rejects(unggahSiapi(akun, berkas, "202612", { fetch: galat.f }), /menolak 3 baris \(data SIAPI tidak diubah\): baris 1959 DUPLIKAT PRODUK/);
    const lain = portal({ ...bersih, periods: ["202611"] });
    await assert.rejects(unggahSiapi(akun, berkas, "202612", { fetch: lain.f }), /periode berkas 202611 ≠ 202612/);
    for (const j of [...galat.jejak, ...lain.jejak]) assert.doesNotMatch(j, /delete_period|commit/);
});
