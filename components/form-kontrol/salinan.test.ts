/*
 * Tujuan: data dari salinan ponsel dikenali sebagai salinan sampai server menjawab lagi (header x-tersimpan dari public/sw.js).
 * Caller: npm test. Dependensi: app/(dashboard)/form-kontrol/{shared,lapangan}. Main Functions: uji. Side Effects: fetch tiruan.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { bacaFk } from "@/app/(dashboard)/form-kontrol/lapangan";
import { ambilFk, dariSalinan } from "@/app/(dashboard)/form-kontrol/shared";

test("jawaban salinan bertanda sampai server menjawab; tanpa sinyal tidak menghapus tanda", async () => {
    let jawab = () => Response.json({ rows: [] }, { headers: { "x-tersimpan": "2026-12-25T00:12:00.000Z" } });
    globalThis.fetch = async () => jawab();
    const url = "/api/form-kontrol/ao-control?date=X";
    assert.equal((await bacaFk(url, (d) => d.rows)).status, "siap");
    assert.equal(dariSalinan(url), true);
    jawab = () => { throw new TypeError("Failed to fetch"); };
    assert.equal((await bacaFk(url, (d) => d.rows)).status, "galat");
    assert.equal(dariSalinan(url), true);
    jawab = () => Response.json({ rows: [] });
    assert.equal((await ambilFk(url, (d) => d.rows, "Gagal.")).status, "siap");
    assert.equal(dariSalinan(url), false);
});
