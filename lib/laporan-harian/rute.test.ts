/*
 * Tujuan: Rute Laporan Harian memakai tanggal WITA (dulu UTC: unggahan sebelum pukul 08.00 bertanggal kemarin) dan tidak menunggu FastAPI
 *   tanpa batas; batas waktu yang habis dijawab dengan kalimat yang jelas. Termasuk penjaga pola tanggal UTC di rute lain yang pernah salah.
 * Caller: npm test. Dependensi: rute asli; sesi, DB, jam, dan fetch dipalsukan. Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test, { mock } from "node:test";
import { NextRequest } from "next/server";
import { GET as preview } from "../../app/api/laporan-harian/[runId]/preview/route.ts";
import { POST as send } from "../../app/api/laporan-harian/[runId]/send/route.ts";
import { POST as upload } from "../../app/api/laporan-harian/upload/route.ts";
import { reportRun } from "../../db/schema.ts";
import { auth } from "../auth.ts";
import { db } from "../db.ts";

type Baris = Record<string, unknown>;
/** Query palsu yang bisa ditunggu di titik mana pun rantainya. */
const rantai = (hasil: unknown): unknown => new Proxy(() => {}, { get: (_, k) => (k === "then" ? (ok: (v: unknown) => void) => ok(hasil) : () => rantai(hasil)) });

async function dengan<T>(o: { izin: string; run?: Baris; penerima?: Baris[]; fetch: typeof fetch }, jalan: (ubah: Baris[]) => Promise<T>): Promise<T> {
    const ubah: Baris[] = [], env = process.env.LOCAL_AUTH_BYPASS;
    delete process.env.LOCAL_AUTH_BYPASS;
    const asli = [[auth.api, "getSession"], [db, "select"], [db, "update"], [globalThis, "fetch"]].map(([obj, k]) => [obj, k, Object.getOwnPropertyDescriptor(obj, k as string)] as const);
    const ganti = (obj: object, k: string, value: unknown) => Object.defineProperty(obj, k, { configurable: true, writable: true, value });
    ganti(auth.api, "getSession", async () => ({ user: { id: "u1", role: "staff" }, session: { id: "s1" } }));
    ganti(db, "select", () => ({ from: (tabel: unknown) => ({ leftJoin: () => rantai([{ groupId: "g", key: o.izin }]), where: () => rantai(tabel === reportRun ? [o.run] : o.penerima ?? []) }) }));
    ganti(db, "update", () => ({ set: (v: Baris) => { ubah.push(v); return rantai({ rowCount: 1 }); } }));
    ganti(globalThis, "fetch", o.fetch);
    try { return await jalan(ubah); } finally {
        for (const [obj, k, d] of asli) { if (d) Object.defineProperty(obj, k as string, d); else delete (obj as Record<string, unknown>)[k as string]; }
        if (env !== undefined) process.env.LOCAL_AUTH_BYPASS = env;
    }
}
const habis = () => new DOMException("habis", "TimeoutError");
const RUN = { id: "r1", reportDate: "2026-12-25", status: "dry_run", note: null, createdAt: new Date() };
const ctx = { params: Promise.resolve({ runId: "r1" }) };

test("unggah pukul 07.30 WITA bertanggal hari itu; FastAPI yang tidak menjawab = 504 dengan kalimat, bukan menunggu selamanya", async () => {
    mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-24T23:30:00Z") });
    try {
        let kirim: RequestInit | undefined;
        const form = new FormData();
        form.append("penjualan", new File(["x"], "penjualan.xlsx"));
        const res = await dengan({ izin: "laporan_harian.upload", penerima: [{ keyword: "A", email: "a@contoh.test", active: true }], fetch: async (_, init) => { kirim = init; throw habis(); } },
            () => upload(new NextRequest("http://app.test/api/laporan-harian/upload", { method: "POST", body: form })));
        assert.equal((kirim?.body as FormData).get("report_date"), "2026-12-25");
        assert.ok(kirim?.signal, "ada batas waktu");
        assert.equal(res.status, 504);
        assert.match((await res.json()).error, /belum selesai diproses/);
    } finally { mock.timers.reset(); }
});

test("pratinjau: backend diam 60 detik = 504 dengan kalimat; unduhan yang sudah mulai tidak diputus", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
        const minta = () => preview(new NextRequest("http://app.test/api/laporan-harian/r1/preview?file=2026-12-25_A.xlsx&download=1"), ctx);
        let sinyal: AbortSignal | null | undefined;
        const diam = dengan({ izin: "laporan_harian.view", run: RUN, fetch: (_, init) => new Promise((_ok, tolak) => { sinyal = init?.signal; sinyal?.addEventListener("abort", () => tolak(sinyal?.reason)); setImmediate(() => mock.timers.tick(60_000)); }) }, minta);
        const res = await diam;
        assert.equal(res.status, 504);
        assert.match((await res.json()).error, /tidak menjawab/);
        const jalan = await dengan({ izin: "laporan_harian.view", run: RUN, fetch: async (_, init) => { sinyal = init?.signal; return new Response("isi"); } }, minta);
        mock.timers.tick(600_000);
        assert.equal(sinyal?.aborted, false);
        assert.equal(await jalan.text(), "isi");
    } finally { mock.timers.reset(); }
});

test("kirim email: berkas yang tidak sempat terambil dicatat dengan sebab sebenarnya, bukan 'tidak ditemukan'", async () => {
    let sinyal: AbortSignal | null | undefined;
    await dengan({ izin: "laporan_harian.send", run: RUN, penerima: [{ id: "p1", fileName: "2026-12-25_A.xlsx", email: "a@contoh.test", sendStatus: "pending" }], fetch: async (_, init) => { sinyal = init?.signal; throw habis(); } }, async (ubah) => {
        await send(new NextRequest("http://app.test/api/laporan-harian/r1/send", { method: "POST", body: JSON.stringify({ confirm: true }) }), ctx);
        assert.match(String(ubah.find((u) => u.sendStatus)?.error), /tidak menjawab/);
    });
    assert.ok(sinyal, "ada batas waktu");
});

test("penjaga: 'hari ini' di rute-rute ini tidak memakai tanggal UTC", () => {
    for (const f of globSync("app/api/{laporan-harian,rekapan-nota,principal-order,promo-outlet,master-barang,pelanggan}/**/route.ts")) {
        assert.doesNotMatch(readFileSync(f, "utf8"), /new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/, f);
    }
});
