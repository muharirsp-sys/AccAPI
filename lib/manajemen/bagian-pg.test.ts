/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) halaman Setiap bagian (owner Q275), HANYA MEMBACA skema public yang lengkap: tiap ukuran memakai hitungan modulnya sendiri, jadi perubahan tabel di modul lain ketahuan di sini. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
after(async () => { if (PG_URL) await (await import("../db.ts")).pool?.end?.(); });

test("semua ukuran di semua bagian terbaca dari skema yang lengkap", { skip }, async () => {
    Object.assign(process.env, { DATABASE_URL: PG_URL, NODE_ENV: "development" }); (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { setiapBagian, keadaan } = await import("./bagian.ts"), { bagian, buka } = await setiapBagian("2026-12-28", new Set(["manajemen.lihat"]));
    assert.deepEqual(bagian.filter((b) => b.gagal).map((b) => b.kunci), []); assert.equal(bagian.length, 12); assert.ok(bagian.every((b) => b.ukuran.length > 0 || b.kunci === "sales"));
    assert.ok(buka.every((u) => u.startsWith("/manajemen")));
    const u = (kondisi: "baik" | "lihat" | "tangani" | null) => ({ nama: "x", nilai: 1, ke: "/", kondisi });
    assert.deepEqual([keadaan([u("baik"), u("tangani"), u("lihat")], true), keadaan([u("baik"), u(null)], true), keadaan([u(null)], false), keadaan([u("lihat")], true)], ["tangani", "kurang", "baik", "lihat"]);
});
