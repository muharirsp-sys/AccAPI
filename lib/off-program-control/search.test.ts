/* Setiap panggilan pencarian ke Elasticsearch membawa batas waktu: server pencarian yang diam tidak menggantung daftar pengajuan. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { searchOffBatchIdsWithElasticsearch } from "./search.ts";

test("semua panggilan pencarian punya batas waktu", async (t) => {
    process.env.ELASTICSEARCH_URL = "http://pencarian.test";
    t.after(() => { delete process.env.ELASTICSEARCH_URL; });
    const sinyal: unknown[] = [];
    t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
        sinyal.push(init?.signal);
        return Response.json({ hits: { hits: [] } });
    });
    await searchOffBatchIdsWithElasticsearch({ query: "uji", documents: [{ id: "b1" }] as never });
    assert.equal(sinyal.length, 3);
    assert.ok(sinyal.every((s) => s instanceof AbortSignal), "ada panggilan tanpa batas waktu");
});
