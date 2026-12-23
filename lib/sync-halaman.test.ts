/* P0.1 (owner 21 Des 2026): satu halaman list.do yang timeout dulu menggagalkan seluruh sapuan ±3.000 halaman (produksi 21 Des 11.46 WITA,
 * halaman 1087). Accurate dipalsukan lewat globalThis.fetch; `tunggu` disuntik supaya jeda coba ulang terukur tanpa menunggu sungguhan.
 * Juga pagar calon hantu (calonHantuSisa) dan selisih sisa tagihan (selisihSisa). Tanpa DB. */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { AccuratePaginator, ULANG_HALAMAN_MS, calonHantuSisa, selisihSisa, sisaBelumLunasAccurate } from "./sync.ts";

const CREDS = { sessionHost: "http://accurate.uji", sessionId: "s", apiKey: "k" };
const fetchAsli = globalThis.fetch;
const warnAsli = console.warn;
afterEach(() => { globalThis.fetch = fetchAsli; console.warn = warnAsli; });

type Jawab = () => Response | Promise<Response>;
const halaman = (page: number, pageCount: number, ids: number[]) => () => new Response(JSON.stringify({
    s: true, d: ids.map((id) => ({ id })), sp: { page, pageCount, pageSize: 100, rowCount: pageCount * ids.length } }),
    { status: 200, headers: { "content-type": "application/json" } });
const http = (status: number, headers: Record<string, string> = {}, badan = "{}") => () => new Response(badan, { status, headers });
const timeout = () => () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); };

/** Jawaban per halaman berurutan; mencatat halaman yang diminta. */
function palsukan(per: Record<number, Jawab[]>) {
    const diminta: number[] = [];
    console.warn = () => {};
    globalThis.fetch = (async (url: string | URL) => {
        const page = Number(new URL(String(url)).searchParams.get("sp.page"));
        diminta.push(page);
        const antre = per[page];
        assert.ok(antre?.length, `halaman ${page} diminta melebihi skenario`);
        return antre.shift()!();
    }) as typeof fetch;
    return diminta;
}

async function sapu(tunggu: number[]) {
    const ids: number[] = [];
    for await (const h of AccuratePaginator("/sales-invoice/list.do", CREDS, 1, "id", async (ms) => { tunggu.push(ms); })) {
        ids.push(...h.data.map((r) => Number(r.id)));
    }
    return ids;
}

test("timeout sekali di halaman 2: diulang, sapuan tuntas", async () => {
    const diminta = palsukan({ 1: [halaman(1, 2, [1, 2])], 2: [timeout(), halaman(2, 2, [3])] });
    const tunggu: number[] = [];
    assert.deepEqual(await sapu(tunggu), [1, 2, 3]);
    assert.deepEqual(diminta, [1, 2, 2]);
    assert.deepEqual(tunggu, [150, ULANG_HALAMAN_MS[0]]);
});

test("HTTP 503 tiga kali lalu pulih: jeda bertingkat", async () => {
    palsukan({ 1: [http(503), http(502), http(500), halaman(1, 1, [7])] });
    const tunggu: number[] = [];
    assert.deepEqual(await sapu(tunggu), [7]);
    assert.deepEqual(tunggu, ULANG_HALAMAN_MS);
});

test("gagal terus: galat menyebut halaman dan jumlah percobaan", async () => {
    palsukan({ 1: [halaman(1, 2, [1])], 2: [timeout(), http(503), timeout(), http(504)] });
    await assert.rejects(sapu([]), /halaman 2 gagal 4x berturut-turut \(terakhir: HTTP 504\)/);
});

test("429 dengan Retry-After dihormati (dibatasi 30 dtk)", async () => {
    palsukan({ 1: [http(429, { "retry-after": "5" }), http(429, { "retry-after": "999" }), halaman(1, 1, [1])] });
    const tunggu: number[] = [];
    await sapu(tunggu);
    assert.deepEqual(tunggu, [5_000, 30_000]);
});

test("penolakan batas laju berbentuk s:false diulang; s:false lain tidak", async () => {
    const laju = http(200, {}, JSON.stringify({ s: false, d: ["Anda melebihi toleransi 8 request per detik"] }));
    palsukan({ 1: [laju, halaman(1, 1, [1])] });
    assert.deepEqual(await sapu([]), [1]);

    const diminta = palsukan({ 1: [http(200, {}, JSON.stringify({ s: false, m: "Data tidak ditemukan" }))] });
    await assert.rejects(sapu([]), /logical error: Data tidak ditemukan/);
    assert.deepEqual(diminta, [1], "s:false biasa tidak diulang");
});

test("HTTP 4xx dan token mati tidak diulang", async () => {
    let diminta = palsukan({ 1: [http(400)] });
    await assert.rejects(sapu([]), /HTTP 400/);
    assert.deepEqual(diminta, [1]);

    diminta = palsukan({ 1: [http(401, {}, JSON.stringify({ error: "invalid_token" }))] });
    await assert.rejects(sapu([]), (e: Error) => e.name === "TokenAccurateMati");
    assert.deepEqual(diminta, [1]);
});

test("calonHantuSisa: selisih cache vs Accurate, pagar daftar terpotong", () => {
    const acc = new Set([1, 2, 4]);
    assert.deepEqual(calonHantuSisa([1, 2, 3, 4], acc), { calon: [3], batas: 50, terlaluBanyak: false });
    const cache = Array.from({ length: 10_000 }, (_, i) => i + 1);
    const r = calonHantuSisa(cache, new Set(cache.slice(0, 9_700)));
    assert.equal(r.batas, 200, "2 % dari 10.000");
    assert.equal(r.terlaluBanyak, true, "300 calon > 200: daftar Accurate dicurigai terpotong");
});

test("sisaBelumLunasAccurate + selisihSisa: beda sisa, dianggap lunas, belum ada; pembulatan <= 0,50 bukan beda", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ s: true, sp: { page: 1, pageCount: 1, rowCount: 6 },
        d: [[1, 100], [2, 80.4], [3, 50], [4, 10], [5, 0.5], [6, "70"]].map(([id, primeOwing]) => ({ id, primeOwing })) }), { status: 200 })) as typeof fetch;
    const { sisa, rowCount } = await sisaBelumLunasAccurate(CREDS, async () => {});
    assert.deepEqual([[...sisa], rowCount], [[[1, 100], [2, 80.4], [3, 50], [4, 10], [6, 70]], 6], "sisa <= 0,50 = lunas; angka teks tetap angka");
    assert.deepEqual(selisihSisa(new Map([[1, 100], [2, 80], [3, 90], [6, 70], [9, 5]]), sisa), [3, 4], "9 = urusan calonHantuSisa");
});
