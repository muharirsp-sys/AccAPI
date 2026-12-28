// Uji balasan 500 rute Form Kontrol. Jalan: npx tsx --test lib/form-kontrol/galat-rute.test.ts
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { galatRute } from "./galat-rute.ts";

test("galat rute: sebab dan nama rute masuk log tanpa isi kiriman; balasannya tetap", async (t) => {
    const log = t.mock.method(console, "error", () => undefined);
    const kueri = Object.assign(new Error("Failed query: insert ... params: TOKO CONTOH,125000"), { cause: new Error("deadlock detected") });
    const r = galatRute("checkin POST", kueri);
    assert.deepEqual([r.status, await r.json()], [500, { error: "Internal server error" }]);
    let bukanJson: unknown;
    try { JSON.parse("TOKO CONTOH"); } catch (e) { bukanJson = e; }
    assert.deepEqual(await galatRute("noo POST", bukanJson, { ok: false, error: "Gagal." }).json(), { ok: false, error: "Gagal." });
    const catatan = log.mock.calls.map((c) => c.arguments.join(" "));
    assert.deepEqual(catatan[0], "[form-kontrol] checkin POST deadlock detected");
    assert.ok(catatan[1].startsWith("[form-kontrol] noo POST ") && !catatan.join().includes("TOKO CONTOH"));
});

test("galat rute: tidak ada rute Form Kontrol yang membalas 500 tanpa catatan di log", () => {
    const bisu = globSync(["app/api/form-kontrol/**/route.ts", "app/api/upload/form-kontrol/route.ts"])
        .filter((p) => /catch \{\s*return NextResponse\.json\([^\n]*status: 500/.test(readFileSync(p, "utf8")));
    assert.deepEqual(bisu, []);
});
