/* Owner 17 Des 2026: Jurnal Umum kelebihan bayar dibuat server sesudah Purchase Payment terposting. Yang dijaga: nilai dari percobaan
 * pembayaran (bukan peramban), tanggal/rekening/pemasok/cabang dari pembayaran di Accurate, SATU jurnal per pembayaran, dan izin yang
 * belum ada = tidak ada kiriman. Sesi, izin, DB, dan jaringan dipalsukan (pola finance-purchase-payment-db-route.test.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { POST } from "../app/api/finance/jurnal-lebih-bayar/route.ts";
import { ACCURATE_SCOPE } from "./accurate-oauth.ts";
import { auth } from "./auth.ts";
import { db } from "./db.ts";
import { bacaLebihBayar, lebihTercatat, nomorJurnal, susunJurnal } from "./jurnal-lebih-bayar.ts";

const KUNCI = "kunci-uji-jurnal";
function enkripsi(value: string) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", createHash("sha256").update(KUNCI).digest(), iv);
    const isi = Buffer.concat([c.update(value, "utf8"), c.final()]);
    return `${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${isi.toString("base64")}`;
}

const BAYAR = { number: "1102.2026.12.00007", transDate: "16/12/2026", bankNo: "1102-03", vendorNo: "V-0012", branchId: 850 };

test("jurnal = debit utang usaha pemasok, kredit rekening pembayaran; tanggal dan cabang pembayaran; nomor diturunkan dari pembayarannya", () => {
    const j = susunJurnal(BAYAR, 0.85024, "DRAFT-1 - PRINCIPLE A");
    assert.ok("item" in j, JSON.stringify(j));
    assert.deepEqual(j.item, {
        number: "LB.1102.2026.12.00007", transDate: "16/12/2026", branchId: 850, description: "LEBIH BAYAR Rp 0,85024 atas 1102.2026.12.00007 | DRAFT-1 - PRINCIPLE A",
        detailJournalVoucher: [
            { accountNo: "210101", amount: 0.85024, amountType: "DEBIT", subsidiaryType: "VENDOR", vendorNo: "V-0012" },
            { accountNo: "1102-03", amount: 0.85024, amountType: "CREDIT" },
        ],
    });
    for (const rusak of [{ bankNo: "" }, { vendorNo: "" }, { branchId: 0 }, { transDate: "" }]) assert.ok("error" in susunJurnal({ ...BAYAR, ...rusak }, 1, ""), JSON.stringify(rusak));
    assert.ok("error" in susunJurnal(BAYAR, 0, ""));
});

test("kelebihan dari peramban dibatasi Rp 10.000 per faktur; percobaan lama tanpa catatan = tidak ada jurnal", () => {
    assert.deepEqual([bacaLebihBayar(undefined, 1), bacaLebihBayar(0, 1), bacaLebihBayar(0.004, 1), bacaLebihBayar(0.85024, 1), bacaLebihBayar(15_000, 2)], [0, 0, 0, 0.85024, 15_000]);
    for (const salah of [10_000.01, -1, Number.NaN, "1", Infinity]) assert.equal(bacaLebihBayar(salah, 1), undefined, String(salah));
    assert.deepEqual([lebihTercatat({ lebih_bayar: 88.22 }), lebihTercatat({}), lebihTercatat(null), lebihTercatat({ lebih_bayar: "x" })], [88.22, 0, 0, 0]);
});

test("izin resmi yang diminta saat masuk Accurate: jurnal (simpan + lihat) dan daftar akun, tanpa ganda", () => {
    const s = ACCURATE_SCOPE.split(" ");
    for (const x of ["journal_voucher_save", "journal_voucher_view", "glaccount_view", "purchase_payment_save"]) assert.ok(s.includes(x), x);
    assert.equal(new Set(s).size, s.length);
    assert.equal(s.some((x) => x.endsWith("_delete")), false);
});

type Percobaan = { state: string; accurateNumber?: string; stale?: boolean };
/** `jurnalAda` = nomor jurnal sudah ada di Accurate; `jurnal` = percobaan jurnal sebelumnya di DB; `izin` false = token tanpa izin jurnal. */
async function kirim(opsi: { keys?: string[]; dbSesi?: string; bayar?: Record<string, unknown> | null; ppAda?: boolean; izin?: boolean; jurnalAda?: boolean; jurnal?: Percobaan; jawab?: unknown } = {}) {
    const saved = [
        [auth.api, "getSession", Object.getOwnPropertyDescriptor(auth.api, "getSession")], [db, "select", Object.getOwnPropertyDescriptor(db, "select")],
        [db, "execute", Object.getOwnPropertyDescriptor(db, "execute")], [db, "update", Object.getOwnPropertyDescriptor(db, "update")],
        [globalThis, "fetch", Object.getOwnPropertyDescriptor(globalThis, "fetch")],
    ] as const;
    const env = { bypass: process.env.LOCAL_AUTH_BYPASS, kunci: process.env.ACCURATE_TOKEN_ENCRYPTION_KEY };
    delete process.env.LOCAL_AUTH_BYPASS;
    process.env.ACCURATE_TOKEN_ENCRYPTION_KEY = KUNCI;
    const dikirim: Array<Record<string, unknown>> = [];
    const ubah: Array<Record<string, unknown>> = [];
    let hidup = opsi.jurnal ? { id: "jv-1", targetDbId: "1001", outcome: {}, accurateNumber: "", stale: true, ...opsi.jurnal } : null;
    const perms = (opsi.keys ?? ["finance.update", "finance.post_accurate"]).map((key) => ({ groupId: "g1", key }));
    const sesi = { userId: "u-fin", accessToken: enkripsi("tok"), sessionHost: "https://zeus.accurate.id", sessionId: enkripsi("sid"), databaseId: opsi.dbSesi ?? "1001", databaseAlias: "PT CONTOH", createdAt: new Date(), updatedAt: new Date() };
    const bayar = opsi.bayar === null ? [] : [{ subjectKey: "LPB-A/1", state: "posted", stale: false, accurateNumber: BAYAR.number, targetDbId: "1001", clientRef: "DRAFT-1|-|PRINCIPLE A|LPB", outcome: { lebih_bayar: 0.85024 }, ...opsi.bayar }];
    const pasang = (o: object, k: string, value: unknown) => Object.defineProperty(o, k, { configurable: true, value });
    pasang(auth.api, "getSession", async () => ({ user: { id: "u-fin", role: "staff" }, session: { id: "s1" } }));
    // select().from().leftJoin().where() = izin, + .orderBy() = percobaan pembayaran; select().from().where() = generasi, + .limit() = sesi lalu percobaan jurnal hidup.
    pasang(db, "select", (kolom?: Record<string, unknown>) => ({ from: () => ({
        leftJoin: () => ({ where: () => Object.assign(Promise.resolve(perms), { orderBy: async () => bayar }) }),
        where: () => Object.assign(Promise.resolve([{ g: 0 }]), { limit: async () => (kolom && "stale" in kolom ? (hidup ? [hidup] : []) : [sesi]) }),
    }) }));
    pasang(db, "execute", async () => ({ rows: hidup ? [] : [{ id: "baru" }] }));
    pasang(db, "update", () => ({ set: (isi: Record<string, unknown>) => ({ where: () => {
        ubah.push(isi);
        const kena = hidup && hidup.stale && ["posted", "resolved_absent"].includes(String(isi.state)) ? [{ id: hidup.id }] : [];
        if (kena.length) hidup = isi.state === "posted" ? { ...hidup!, state: "posted" } : null;
        return Object.assign(Promise.resolve(), { returning: async () => kena });
    } }) }));
    const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });
    pasang(globalThis, "fetch", async (url: unknown, init?: { body?: string }) => {
        const u = String(url);
        if (u.includes("/api/purchase-payment/list.do")) return json({ s: true, d: opsi.ppAda === false ? [] : [{ number: BAYAR.number, transDate: BAYAR.transDate, bank: { no: BAYAR.bankNo }, vendor: { vendorNo: BAYAR.vendorNo }, branch: { id: BAYAR.branchId } }] });
        if (u.includes("/api/journal-voucher/list.do")) return opsi.izin === false ? json({ error: "insufficient_scope", scope: "journal_voucher_view" }, 403) : json({ s: true, d: opsi.jurnalAda ? [{ id: 5, number: nomorJurnal(BAYAR.number) }] : [] });
        if (u.includes("/api/journal-voucher/bulk-save.do")) { dikirim.push(JSON.parse(init?.body ?? "{}")); return json(opsi.jawab ?? { s: true, d: [{ s: true, r: { id: 77, number: nomorJurnal(BAYAR.number) } }] }); }
        throw new Error(`TIDAK BOLEH ke ${u}`);
    });
    try {
        const res = await POST(new NextRequest("http://app.test/api/finance/jurnal-lebih-bayar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invoiceNos: ["LPB-A/1"], expectedDatabaseId: "1001", lebihBayar: 9_999 }) }));
        return { status: res.status, body: await res.json() as Record<string, unknown>, dikirim, ubah };
    } finally {
        for (const [obj, k, d] of saved) if (d) Object.defineProperty(obj, k, d); else delete (obj as unknown as Record<string, unknown>)[k];
        if (env.bypass === undefined) delete process.env.LOCAL_AUTH_BYPASS; else process.env.LOCAL_AUTH_BYPASS = env.bypass;
        if (env.kunci === undefined) delete process.env.ACCURATE_TOKEN_ENCRYPTION_KEY; else process.env.ACCURATE_TOKEN_ENCRYPTION_KEY = env.kunci;
    }
}

test("rute: satu kiriman bernilai dari percobaan pembayaran, bukan dari peramban", async () => {
    const r = await kirim();
    assert.deepEqual([r.status, r.body.state, r.body.number, r.body.lebihBayar], [200, "posted", "LB.1102.2026.12.00007", 0.85024]);
    assert.equal(r.dikirim.length, 1);
    assert.equal(r.dikirim[0]["data[0].detailJournalVoucher[0].amount"], 0.85024);
    assert.equal(r.dikirim[0]["data[0].detailJournalVoucher[1].accountNo"], "1102-03");
    assert.equal(r.dikirim[0]["data[0].transDate"], "16/12/2026");
});

test("rute: ditolak SEBELUM kirim — izin aplikasi, database lain, pembayaran belum terposting / tidak ada di Accurate, token tanpa izin jurnal", async () => {
    const kasus: Array<[Parameters<typeof kirim>[0], number, RegExp]> = [
        [{ keys: ["finance.view", "finance.post_accurate"] }, 403, /./], [{ keys: ["finance.update"] }, 403, /finance\.post_accurate/],
        [{ dbSesi: "2002" }, 409, /berganti/], [{ bayar: null }, 409, /belum terposting/], [{ bayar: { state: "unknown" } }, 409, /belum terposting/],
        [{ bayar: { targetDbId: "2002" } }, 409, /database Accurate lain/], [{ ppAda: false }, 409, /tidak ditemukan di Accurate/], [{ izin: false }, 409, /Masuk ulang Accurate/],
    ];
    for (const [opsi, status, pola] of kasus) {
        const r = await kirim(opsi);
        assert.deepEqual([r.status, r.dikirim.length, r.ubah.length], [status, 0, 0], JSON.stringify(opsi));
        assert.match(JSON.stringify(r.body), pola, JSON.stringify(opsi));
    }
    const pas = await kirim({ bayar: { outcome: {} } });
    assert.deepEqual([pas.status, pas.body.state, pas.dikirim.length], [200, "tidak_perlu", 0]);
});

test("rute: satu jurnal per pembayaran — sudah ada di Accurate = tanpa kiriman; tidak pasti dan tidak ada = dibuka lalu dikirim sekali; yang pernah terposting tidak dibuat ulang", async () => {
    const ada = await kirim({ jurnalAda: true, jurnal: { state: "unknown" } });
    assert.deepEqual([ada.status, ada.body.state, ada.dikirim.length, ada.ubah[0]?.state], [200, "posted", 0, "posted"]);
    const hilang = await kirim({ jurnal: { state: "unknown" } });
    assert.deepEqual([hilang.status, hilang.body.state, hilang.dikirim.length, hilang.ubah.map((x) => x.state)], [200, "posted", 1, ["resolved_absent", "posted"]]);
    const baru = await kirim({ jurnal: { state: "sending", stale: false } });
    assert.deepEqual([baru.status, baru.body.code, baru.dikirim.length], [409, "sedang_dikirim", 0]);
    const dihapus = await kirim({ jurnal: { state: "posted", accurateNumber: "LB.1102.2026.12.00007" } });
    assert.equal(dihapus.status, 409);
    assert.match(String(dihapus.body.error), /tidak membuatnya dua kali/);
    assert.equal(dihapus.dikirim.length, 0);
    const tabLain = await kirim({ jurnal: { state: "posted", stale: false, accurateNumber: "LB.1102.2026.12.00007" } });
    assert.deepEqual([tabLain.status, tabLain.body.state, tabLain.body.number, tabLain.dikirim.length], [200, "posted", "LB.1102.2026.12.00007", 0], "dua tab: yang kalah klaim tidak disuruh membuat jurnal manual");
    const ditolak = await kirim({ jawab: { s: false, d: ["Akun tidak boleh dipakai"] } });
    assert.deepEqual([ditolak.status, ditolak.body.state, ditolak.dikirim.length], [200, "unknown", 1]);
});
