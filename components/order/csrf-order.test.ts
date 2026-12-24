/* Order Sales + Order Masuk: token CSRF FastAPI basi sesudah 2 jam. 403 = ambil token baru lalu ulang SEKALI dengan isi yang sama (server menolak sebelum menyimpan). */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fastapi, fastapiForm } from "@/app/(dashboard)/orders/order-ui";

const asli = globalThis.fetch;
afterEach(() => { globalThis.fetch = asli; });

/** Server tiruan: tiap GET /api/me memberi token berikutnya; tulis diterima hanya bila tokennya `sah()`. */
let ke = 0;
function server(sah: (token: string) => boolean, tolak: object = { detail: "Akses order sales tidak diizinkan" }) {
    const tulis: { token: string; isi: unknown }[] = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/api/me")) return Response.json({ csrf_token: `t${++ke}` });
        const token = new Headers(init?.headers).get("X-CSRF-Token") ?? "";
        tulis.push({ token, isi: init?.body });
        return sah(token) ? Response.json({ ok: true }) : Response.json(tolak, { status: 403 });
    }) as typeof fetch;
    return tulis;
}

test("token basi: 403 diulang sekali dengan token baru dan isi yang sama; token baru dipakai seterusnya", async () => {
    let tulis = server(() => true);
    assert.equal((await fastapi("POST", "/websales/orders", { a: 1 })).status, 200);
    const lama = tulis[0].token;
    tulis = server((t) => t !== lama); // 2 jam kemudian: token pertama ditolak
    const isi = { sidik: "s", lines: [{ code: "A" }] };
    assert.equal((await fastapi("POST", "/websales/orders", isi)).status, 200);
    assert.deepEqual(tulis.map((x) => x.token), [lama, `t${ke}`]);
    assert.equal(tulis[0].isi, tulis[1].isi);
    assert.equal((await fastapi("POST", "/websales/orders", isi)).status, 200);
    assert.equal(tulis.length, 3, "token baru dipakai, tanpa 403 lagi");
    tulis = server((t) => t === `t${ke}` && tulis.length > 1);
    assert.equal((await fastapiForm("/orders/kuota/hitung", new FormData())).status, 200, "unggah berkas ikut diulang");
});

test("memang tidak berizin: berhenti sesudah satu ulangan; baca dan penolakan berkode tidak diulang", async () => {
    let tulis = server(() => false);
    const j = await fastapi("POST", "/orders", {});
    assert.equal(j.status, 403);
    assert.equal(tulis.length, 2);
    assert.equal((await fastapi("GET", "/orders")).status, 403);
    assert.equal(tulis.length, 3);
    tulis = server(() => false, { kode: "SALESMAN_BELUM_TERHUBUNG", detail: "x" });
    assert.equal((await fastapi("POST", "/websales/orders", {})).status, 403);
    assert.equal(tulis.length, 1);
});
