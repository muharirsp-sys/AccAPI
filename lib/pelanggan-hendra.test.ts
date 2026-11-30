/* Owner 17 Nov 2026: tulis Konsol ke pelanggan bercatatan "Hendra" ditolak. Owner 30 Nov 2026: impor massal dipertahankan; edit satuan
 * + Hendra dibiarkan; edit satuan TANPA Hendra yang melonggarkan dikembalikan. Uji murni lib/pelanggan-hendra (tanpa jaringan/DB). */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    AMBANG_MASSAL, MAKS_TULIS, TUNGGU_MS, amatiSimpanan, balikLonggar, dikecualikanOwner, identitasTulis, isCatatanHendra, longgarPiutang, payloadPulih,
    periksaTulisPelangganHendra, pulihkanLimitHendra,
    type DepsPulih, type DetailLimit, type Limit, type PelangganAccurate, type Peristiwa, type SimpananLama,
} from "./pelanggan-hendra.ts";
import { parseAccurateDateTime } from "./accurate-invoice.ts";
import { GET as cronPulih } from "../app/api/cron/pulih-limit-hendra/route.ts";

const t = (s: string) => parseAccurateDateTime(s)!;
const L = (aktif: boolean, nilai: number, hariAktif: boolean, hari: number): Limit => ({ aktif, nilai, hariAktif, hari });

test("catatan Hendra: semua variasi yang dipakai tim; catatan lain tidak", () => {
    for (const n of ["Hendra", "hendra", "Hendra via Wa", "Hendra (Acc Pak Fahdar)", "Hold OD60 dibuka permanen ... Hendra", "LIMIT TURUN - PAK ADNANhendra"]) {
        assert.equal(isCatatanHendra(n), true, n);
    }
    for (const n of ["", null, undefined, "Toko Cash", "Acc Pak Haji"]) assert.equal(isCatatanHendra(n), false, String(n));
});

// ---------------- (1) penjaga tulis ----------------

test("identitasTulis: id/customerNo/no/number di atas dan data[n], semua bentuk; kontak bersarang bukan pelanggan", () => {
    assert.deepEqual(identitasTulis({ id: 7, name: "x" }), { ids: ["7"], kode: [], rusak: false });
    assert.deepEqual(identitasTulis({ ID: 7, id: 8 }).ids.sort(), ["7", "8"]);
    assert.deepEqual(identitasTulis({ id: [7, 8] }).ids, ["7", "8"]);
    assert.deepEqual(identitasTulis({ "data[0]": { id: 9 } }).ids, ["9"]);
    assert.deepEqual(identitasTulis({ "data[0][id]": 9 }).ids, ["9"]);
    assert.deepEqual(identitasTulis({ data: { id: 22001 } }).ids, ["22001"], "data sebagai objek (review 2 #7)");
    assert.deepEqual(identitasTulis({ number: "c-pel017-fr", customerNo: "X-1", no: "Y-2" }).kode.sort(), ["C-PEL017-FR", "X-1", "Y-2"]);
    assert.deepEqual(identitasTulis([{ id: 1 }, { number: "C-2", detailContact: [{ id: 99, name: "kontak" }] }]), { ids: ["1"], kode: ["C-2"], rusak: false });
    assert.deepEqual(identitasTulis({ data: [{ id: 3, detailShipAddress: [{ id: 98 }] }] }).ids, ["3"]);
    assert.equal(identitasTulis('{"id":1}').rusak, true, "payload teks = tak terbaca");
    assert.equal(identitasTulis(null).rusak, false);
});

const DATA: Record<string, PelangganAccurate> = {
    "22001": { customerNo: "C-PEL017-FR", notes: "Hendra" },
    "102": { customerNo: "C-ANE050-FR", notes: "" },
};
const NO: Record<string, PelangganAccurate> = { "C-ISR001-AB": { customerNo: "C-ISR001-AB", notes: "hendra" }, "C-PEL017-FR": DATA["22001"] };
const cariId = async (id: string) => DATA[id] ?? null;
const cariNo = async (no: string) => NO[no] ?? null;

test("penjaga: tulis APA PUN ke pelanggan Hendra ditolak — lewat id, kode, number, bulk, data[n], kode di samping id lain", async () => {
    for (const payload of [
        { id: 22001, name: "PELITA LISTRIK" },
        { id: "22001", customerLimitAmountValue: 445000 },
        { number: "C-PEL017-FR", notes: "", customerLimitAmountValue: 1 },
        { data: [{ number: "C-PEL017-FR", notes: "" }] },
        { customerNo: "c-isr001-ab", billStreet: "JL. X" },
        [{ id: 102, name: "A" }, { id: 22001, notes: "Hendra" }],
        { "data[0].id": 22001, "data[0].name": "X" },
        { id: 102, number: "C-PEL017-FR" },
        { id: [102, 22001] },
    ]) {
        const r = await periksaTulisPelangganHendra(payload, cariId, cariNo);
        assert.equal(r.kode.length, 1, JSON.stringify(payload));
        assert.deepEqual(r.takTerbaca, [], JSON.stringify(payload));
    }
});

test("penjaga: pelanggan biasa & pelanggan baru lolos; id fiktif, gagal baca, payload teks = takTerbaca", async () => {
    assert.deepEqual(await periksaTulisPelangganHendra([{ id: 102, name: "A" }, { customerNo: "C-BARU-01" }], cariId, cariNo), { kode: [], takTerbaca: [] });
    assert.deepEqual(await periksaTulisPelangganHendra({ id: 999 }, cariId, cariNo), { kode: [], takTerbaca: ["id 999"] });
    const gagal = await periksaTulisPelangganHendra({ customerNo: "C-X" }, cariId, async () => { throw new Error("Accurate HTTP 429"); });
    assert.deepEqual(gagal.takTerbaca, ["C-X"]);
    assert.deepEqual((await periksaTulisPelangganHendra('{"id":22001}', cariId, cariNo)).takTerbaca, ["payload bukan objek/array"]);
});

// ---------------- (2) pengamat simpanan ----------------

const baris = (id: number, lastUpdate: string, l: Limit, notes = "Hendra", customerNo = `C-${id}`) => ({
    id, customerNo, notes, lastUpdate, customerLimitAmount: l.aktif, customerLimitAmountValue: l.nilai, customerLimitAge: l.hariAktif, customerLimitAgeValue: l.hari,
});

test("pengamat: simpanan baru dihitung per menit; jawaban ulang tidak; peristiwa untuk limit pelanggan MANA PUN yang berubah (30 Nov)", () => {
    const lama = new Map<number, SimpananLama>([
        [1, { lastUpdate: "10/11/2026 09:00:00", limit: L(true, 445000, true, 28) }],
        [2, { lastUpdate: "10/11/2026 09:00:00", limit: L(true, 1000, false, 28) }],
        [3, { lastUpdate: "10/11/2026 09:00:00", limit: L(true, 5000, false, 28) }],
        [4, { lastUpdate: "13/11/2026 10:22:40", limit: L(true, 200000, true, 28) }],
    ]);
    const { menit, ubah } = amatiSimpanan([
        baris(1, "13/11/2026 10:22:36", L(true, 200000, true, 28)),             // Hendra, limit turun -> peristiwa
        baris(2, "13/11/2026 10:22:50", L(true, 200000, false, 28), ""),        // bukan Hendra, limit naik -> peristiwa juga
        baris(3, "13/11/2026 10:23:01", L(true, 5000, false, 28)),              // Hendra, ganti alamat (limit sama) -> dihitung saja
        baris(4, "13/11/2026 10:22:40", L(true, 200000, true, 28)),             // jawaban ulang -> tidak dihitung
        baris(5, "13/11/2026 10:22:59", L(false, 0, false, 0)),                 // pelanggan baru -> dihitung
        baris(6, "2026-11-13T03:22:00.000Z", L(true, 1, true, 1)),              // lastUpdate ISO (cadangan sync) -> dilewati
    ], lama, new Map());
    assert.deepEqual([...menit], [["13/11/2026 10:22", 3], ["13/11/2026 10:23", 1]]);
    assert.deepEqual(ubah, [
        { customerId: 1, customerNo: "C-1", lastUpdate: "13/11/2026 10:22:36", lama: L(true, 445000, true, 28), baru: L(true, 200000, true, 28), status: "baru" },
        { customerId: 2, customerNo: "C-2", lastUpdate: "13/11/2026 10:22:50", lama: L(true, 1000, false, 28), baru: L(true, 200000, false, 28), status: "baru" },
    ]);
});

test("pengamat: simpanan toko terlindungi (alat luar + pelepas AccAPI, 19 Nov) tidak dihitung ke menit ramai", () => {
    const rows = Array.from({ length: 24 }, (_, i) => baris(100 + i, "19/11/2026 09:18:" + String(10 + i), L(true, 1000, true, 28), "", i < 12 ? `C-IN0087-D${i}` : `C-IN0087-E${i}`));
    const { menit } = amatiSimpanan([...rows, baris(1, "19/11/2026 09:18:40", L(true, 5000, true, 28), "", "C-BIASA-KN")], new Map(), new Map());
    assert.equal(menit.get("19/11/2026 09:18"), 1);
});

test("pengamat: limit toko terlindungi dan motoris pengecualian owner berubah -> bukan peristiwa (diatur aturan lain)", () => {
    const lama = new Map<number, SimpananLama>([1, 2, 3].map((id) => [id, { lastUpdate: "29/11/2026 09:00:00", limit: L(true, 1000, true, 28) }]));
    const { ubah } = amatiSimpanan([
        baris(1, "30/11/2026 09:18:10", L(false, 1000, false, 28), "", "C-IN0087-KN"),
        baris(2, "30/11/2026 09:18:20", L(true, 1000, false, 28), "", "C-KRI007-HZ"),
        baris(3, "30/11/2026 09:18:30", L(true, 5000, true, 28), "", "C-BIASA-KN"),
    ], lama, new Map());
    assert.deepEqual(ubah.map((u) => u.customerNo), ["C-BIASA-KN"]);
});

test("pengamat: simpanan pemulih sendiri (berbalik persis dari pemulihan MANA PUN) = `sistem`, tidak dihitung ke menit ramai", () => {
    const lama = new Map<number, SimpananLama>([[1, { lastUpdate: "13/11/2026 10:22:36", limit: L(true, 200000, true, 28) }]]);
    const pulih = new Map([[1, [
        { baru: L(true, 300000, true, 28), ke: L(true, 100000, true, 28) },   // pemulihan lama, bukan yang ini
        { baru: L(true, 200000, true, 28), ke: L(true, 445000, true, 28) },
    ]]]);
    const { menit, ubah } = amatiSimpanan([baris(1, "17/11/2026 13:13:07", L(true, 445000, true, 28))], lama, pulih);
    assert.equal(menit.size, 0);
    assert.equal(ubah[0].status, "sistem");
    // Nilai lain (bukan balikan persis) = perubahan biasa.
    const lain = amatiSimpanan([baris(1, "17/11/2026 13:13:07", L(true, 500000, true, 28))], lama, pulih);
    assert.equal(lain.ubah[0].status, "baru");
    assert.equal(lain.menit.get("17/11/2026 13:13"), 1);
});

test("SQL: setiap ANY(...) memakai satu parameter array (sql.param), bukan array mentah yang dirender drizzle sebagai ($1, $2)", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile(new URL("./pelanggan-hendra.ts", import.meta.url), "utf8");
    const any = [...src.matchAll(/ANY\(\$\{([^}]*)\}/g)].map((m) => m[1]);
    assert.ok(any.length >= 3, "ada kueri ANY");
    for (const isi of any) assert.match(isi, /^sql\.param\(/, `ANY(\${${isi}}) harus sql.param(...)`);
});

// ---------------- (3) pemulih (aturan owner 30 Nov 2026) ----------------

const SEKARANG = t("17/11/2026 13:00:00");
const LAMA_TERAMATI = t("13/11/2026 12:00:00");
/** Masih < 2 hari sesudah simpanan: tak terbaca / tulis gagal diulang (sesudahnya berhenti, review 5). */
const MASIH_DIULANG = t("14/11/2026 09:00:00");
const P = (id: number, lastUpdate: string, lama: Limit, baru: Limit, customerId = 22001, customerNo = "C-PEL017-FR", dicatatPada = LAMA_TERAMATI): Peristiwa =>
    ({ id, customerId, customerNo, lastUpdate, lama, baru, dicatatPada });
const KETAT = L(true, 445000, true, 28);
const LONGGAR = L(true, 900000, true, 28);
/** Edit tangan 13 Nov 10:22 (menit sepi): limit dinaikkan 445rb -> 900rb tanpa Hendra. */
const NAIK = P(1, "13/11/2026 10:22:36", KETAT, LONGGAR);
const DET = (l: Limit, notes = "", gudang?: unknown): DetailLimit => ({ customerNo: "C-PEL017-FR", notes, lastUpdate: "13/11/2026 10:22:36", gudang, ...l });

type Detail = DetailLimit | null | ((ke: number) => DetailLimit | null);
function palsu(o: { daftar: Peristiwa[]; menit?: Record<string, number>; detail?: Detail; klaim?: boolean; tulisGagal?: boolean }) {
    const jejak: string[] = [];
    let baca = 0;
    const deps: DepsPulih = {
        daftar: async () => o.daftar,
        hitungMenit: async (m) => new Map(m.map((x) => [x, o.menit?.[x] ?? 0])),
        klaim: async (_c, ids) => { jejak.push(`klaim ${ids.join(",")}`); return o.klaim ?? true; },
        tandaiTarget: async (id, ke) => { jejak.push(`tandai ${id} ${ke.nilai}/${ke.hari}`); },
        selesai: async (id, status) => { jejak.push(`selesai ${id} ${status}`); },
        bacaDetail: async () => {
            baca++;
            jejak.push("baca");
            if (o.detail === undefined) return DET(LONGGAR);
            return typeof o.detail === "function" ? o.detail(baca) : o.detail;
        },
        tulisLimit: async (id, l, gudang) => {
            if (o.tulisGagal) throw new Error("save.do HTTP 504");
            jejak.push(`tulis ${id} ${l.aktif ? l.nilai : "-"}/${l.hariAktif ? l.hari : "-"}${gudang ? ` gudang ${gudang}` : ""}`);
        },
    };
    return { deps, jejak };
}

test("balikLonggar: hanya pasangan kolom yang melonggar kembali ke acuan; pengetatan tetap; hari dicentang 0 = tidak bekerja", () => {
    assert.equal(balikLonggar(KETAT, L(true, 200000, true, 28)), null, "limit diturunkan = pengetatan");
    assert.equal(balikLonggar(L(false, 0, false, 0), L(true, 1, true, 1)), null, "hold 1/1 = pengetatan");
    assert.equal(balikLonggar(KETAT, KETAT), null);
    assert.deepEqual(balikLonggar(KETAT, L(false, 445000, true, 28)), KETAT, "centang piutang dilepas");
    assert.deepEqual(balikLonggar(KETAT, L(true, 445000, true, 45)), KETAT, "hari dinaikkan");
    assert.deepEqual(balikLonggar(KETAT, L(true, 445000, true, 0)), KETAT, "hari dicentang 0 = terbuka");
    assert.deepEqual(balikLonggar(L(true, 445000, false, 28), L(true, 900000, true, 14)), L(true, 445000, true, 14),
        "piutang naik dikembalikan, hari yang baru dicentang tetap");
    assert.equal(balikLonggar(L(false, 445000, false, 0), L(false, 900000, false, 0)), null, "sudah terbuka, nilai di balik centang mati");
    assert.equal(longgarPiutang(KETAT, L(true, 445000.4, true, 28)), false, "selisih pembulatan");
});

test("pemulih: edit tangan tanpa Hendra menaikkan limit -> dikembalikan 445.000; target dicatat SEBELUM ditulis; gudang default ikut", async () => {
    const { deps, jejak } = palsu({ daftar: [NAIK], detail: DET(LONGGAR, "", 77) });
    const h = await pulihkanLimitHendra(deps, { sekarang: SEKARANG });
    assert.deepEqual(h.dipulihkan, ["C-PEL017-FR (13/11/2026 10:22:36)"]);
    assert.deepEqual(jejak, ["klaim 1", "baca", "tandai 1 445000/28", "tulis 22001 445000/28 gudang 77", "selesai 1 dipulihkan"]);
});

test("pemulih: catatan Hendra (dibaca dari Accurate saat memutuskan) -> edit satuan dibiarkan, tanpa tulis", async () => {
    for (const notes of ["Hendra", "hendra", "Hendra via Wa"]) {
        const { deps, jejak } = palsu({ daftar: [NAIK], detail: DET(LONGGAR, notes) });
        await pulihkanLimitHendra(deps, { sekarang: SEKARANG });
        assert.deepEqual(jejak, ["klaim 1", "baca", "selesai 1 dibiarkan"], notes);
    }
});

test("pemulih: impor massal (menit itu atau sebelahnya ramai) DIPERTAHANKAN — juga di pelanggan Hendra; tanpa baca Accurate", async () => {
    for (const menit of [{ "13/11/2026 10:22": 339 }, { "13/11/2026 10:21": AMBANG_MASSAL }, { "13/11/2026 10:23": 58 }]) {
        const { deps, jejak } = palsu({ daftar: [NAIK], menit });
        await pulihkanLimitHendra(deps, { sekarang: SEKARANG });
        assert.deepEqual(jejak, ["klaim 1", "selesai 1 dibiarkan"], JSON.stringify(menit));
    }
    // Menit tetangga yang jauh / di bawah ambang = edit satuan.
    for (const menit of [{ "13/11/2026 10:24": 300 }, { "13/11/2026 10:22": AMBANG_MASSAL - 1 }]) {
        const { deps, jejak } = palsu({ daftar: [NAIK], menit });
        await pulihkanLimitHendra(deps, { sekarang: SEKARANG });
        assert.ok(jejak.includes("selesai 1 dipulihkan"), JSON.stringify(menit));
    }
    const jam = palsu({ daftar: [P(2, "13/11/2026 10:59:30", KETAT, LONGGAR)], menit: { "13/11/2026 11:00": 40 } });
    await pulihkanLimitHendra(jam.deps, { sekarang: SEKARANG });
    assert.deepEqual(jam.jejak, ["klaim 2", "selesai 2 dibiarkan"], "10:59 bersebelahan dengan 11:00");
});

test("pemulih: pengetatan (limit turun, hold 1/1, centang dipasang) dibiarkan TANPA baca Accurate", async () => {
    for (const baru of [L(true, 200000, true, 28), L(true, 1, true, 1), L(true, 445000, true, 14)]) {
        const { deps, jejak } = palsu({ daftar: [P(1, "13/11/2026 10:22:36", KETAT, baru)] });
        await pulihkanLimitHendra(deps, { sekarang: SEKARANG });
        assert.deepEqual(jejak, ["klaim 1", "selesai 1 dibiarkan"], JSON.stringify(baru));
    }
    const centang = palsu({ daftar: [P(1, "13/11/2026 10:22:36", L(false, 445000, false, 28), KETAT)] });
    await pulihkanLimitHendra(centang.deps, { sekarang: SEKARANG });
    assert.deepEqual(centang.jejak, ["klaim 1", "selesai 1 dibiarkan"]);
});

test("pemulih: rangkaian — dilepas orang lalu dicentang ulang tutup.mjs = tidak ada yang melonggar; impor memutus rangkaian", async () => {
    const lepas = P(1, "13/11/2026 10:22:36", KETAT, L(false, 445000, false, 28));
    const centang = P(2, "13/11/2026 10:33:10", L(false, 445000, false, 28), KETAT);
    const a = palsu({ daftar: [lepas, centang] });
    await pulihkanLimitHendra(a.deps, { sekarang: SEKARANG });
    assert.deepEqual(a.jejak, ["klaim 1,2", "selesai 1 dibiarkan", "selesai 2 dibiarkan"]);
    // Dua edit melonggar beruntun: kembali ke keadaan sebelum yang PERTAMA.
    const naik2 = P(2, "13/11/2026 11:05:10", LONGGAR, L(true, 1500000, true, 45));
    const b = palsu({ daftar: [NAIK, naik2], detail: DET(L(true, 1500000, true, 45)) });
    await pulihkanLimitHendra(b.deps, { sekarang: SEKARANG });
    assert.deepEqual(b.jejak, ["klaim 1,2", "baca", "tandai 2 445000/28", "tulis 22001 445000/28", "selesai 1 dilewati", "selesai 2 dipulihkan"]);
    // Impor menetapkan acuan baru: edit sesudahnya kembali ke nilai IMPOR, bukan ke sebelum impor.
    const impor = P(1, "13/11/2026 10:22:36", KETAT, L(true, 600000, true, 28));
    const edit = P(2, "13/11/2026 11:05:10", L(true, 600000, true, 28), LONGGAR);
    const c = palsu({ daftar: [impor, edit], menit: { "13/11/2026 10:22": 339 } });
    await pulihkanLimitHendra(c.deps, { sekarang: SEKARANG });
    assert.deepEqual(c.jejak, ["klaim 1,2", "baca", "tandai 2 600000/28", "tulis 22001 600000/28", "selesai 1 dibiarkan", "selesai 2 dipulihkan"]);
    // Edit lalu impor: impor terakhir = sah, tidak ada yang dikembalikan.
    const imporAkhir = P(2, "13/11/2026 11:05:10", LONGGAR, L(true, 300000, true, 28));
    const d = palsu({ daftar: [NAIK, imporAkhir], menit: { "13/11/2026 11:05": 120 } });
    await pulihkanLimitHendra(d.deps, { sekarang: SEKARANG });
    assert.deepEqual(d.jejak, ["klaim 1,2", "selesai 1 dibiarkan", "selesai 2 dibiarkan"]);
});

test("pemulih: pengetatan di tengah rangkaian = acuan sah baru; pelonggaran sesudahnya kembali ke situ (review 30 Nov #3)", async () => {
    for (const [langkah, harap] of [
        [[5000000, 1000000, 4000000], "tulis 22001 1000000/28"],   // diketatkan lalu dilonggarkan -> ke 1 jt, bukan dibiarkan
        [[10000000, 20000000, 15000000], "tulis 22001 10000000/28"], // dilonggarkan lalu sedikit diturunkan -> tetap ke 10 jt
    ] as const) {
        const [a, b, c] = langkah;
        const e1 = P(1, "13/11/2026 10:22:36", L(true, a, true, 28), L(true, b, true, 28));
        const e2 = P(2, "13/11/2026 11:05:10", L(true, b, true, 28), L(true, c, true, 28));
        const { deps, jejak } = palsu({ daftar: [e1, e2], detail: DET(L(true, c, true, 28)) });
        await pulihkanLimitHendra(deps, { sekarang: SEKARANG });
        assert.ok(jejak.includes(harap), `${langkah.join(" -> ")}: ${jejak.join(" | ")}`);
    }
    // Hanya diketatkan dua kali -> dibiarkan tanpa baca.
    const t1 = P(1, "13/11/2026 10:22:36", L(true, 5000000, true, 28), L(true, 3000000, true, 28));
    const t2 = P(2, "13/11/2026 11:05:10", L(true, 3000000, true, 28), L(true, 1000000, true, 14));
    const b = palsu({ daftar: [t1, t2] });
    await pulihkanLimitHendra(b.deps, { sekarang: SEKARANG });
    assert.deepEqual(b.jejak, ["klaim 1,2", "selesai 1 dibiarkan", "selesai 2 dibiarkan"]);
});

test("pemulih: celah (simpanan Konsol/sistem di antara peristiwa) memulai rangkaian baru — acuan = sesudah simpanan sah", async () => {
    // NAIK 445rb -> 900rb, lalu Konsol (sistem, tidak di daftar) 900rb -> 2jt, lalu edit tangan 2jt -> 3jt.
    const sesudahKonsol = P(2, "13/11/2026 11:05:10", L(true, 2000000, true, 28), L(true, 3000000, true, 28));
    const { deps, jejak } = palsu({ daftar: [NAIK, sesudahKonsol], detail: DET(L(true, 3000000, true, 28)) });
    await pulihkanLimitHendra(deps, { sekarang: SEKARANG });
    assert.ok(jejak.includes("tulis 22001 2000000/28"), jejak.join(" | "));
});

test("pemulih: satu peristiwa pelanggan belum matang (simpan < 15 menit ATAU baru teramati) -> SEMUA peristiwa pelanggan itu ditunda", async () => {
    const segar = P(2, "17/11/2026 12:50:00", LONGGAR, L(true, 1500000, true, 28));
    assert.ok(t(segar.lastUpdate).getTime() > SEKARANG.getTime() - TUNGGU_MS);
    const a = palsu({ daftar: [NAIK, segar] });
    assert.equal((await pulihkanLimitHendra(a.deps, { sekarang: SEKARANG })).ditunda, 2);
    assert.deepEqual(a.jejak, [], "peristiwa lama tidak difinalkan sendirian (rantai antar-jalan, review 3 A)");
    // Simpanan lama yang baru teramati sync: hitungan menitnya mungkin belum lengkap (bisa ternyata impor).
    const baruTeramati = P(1, "13/11/2026 10:22:36", KETAT, LONGGAR, 22001, "C-PEL017-FR", t("17/11/2026 12:55:00"));
    const b = palsu({ daftar: [baruTeramati] });
    assert.equal((await pulihkanLimitHendra(b.deps, { sekarang: SEKARANG })).ditunda, 1);
    assert.deepEqual(b.jejak, [], "tidak menyimpulkan 'edit satuan' dari hitungan yang belum lengkap (review 3 B)");
});

test("pemulih: Accurate sudah diketatkan lagi -> dibiarkan tanpa tulis; berubah lain / tak terbaca -> diulang < 2 hari, lalu dilewati", async () => {
    const sudah = palsu({ daftar: [NAIK], detail: DET(KETAT) });
    await pulihkanLimitHendra(sudah.deps, { sekarang: SEKARANG });
    assert.deepEqual(sudah.jejak, ["klaim 1", "baca", "selesai 1 dibiarkan"]);
    const SEGAR = t("13/11/2026 12:00:00");
    const naik = P(1, "13/11/2026 10:22:36", KETAT, LONGGAR, 22001, "C-PEL017-FR", t("13/11/2026 10:30:00"));
    for (const [detail, sekarang, harap] of [
        [null, SEGAR, "selesai 1 baru"],
        [DET(L(true, 1200000, true, 28)), SEGAR, "selesai 1 baru"],
        [null, SEKARANG, "selesai 1 dilewati"],
        [DET(L(true, 1200000, true, 28)), SEKARANG, "selesai 1 dilewati"],
    ] as const) {
        const { deps, jejak } = palsu({ daftar: [naik], detail });
        await pulihkanLimitHendra(deps, { sekarang });
        assert.deepEqual(jejak, ["klaim 1", "baca", harap], `${JSON.stringify(detail)} ${sekarang.toISOString()}`);
    }
});

test("pemulih: klaim direbut jalan lain = dilompati; tulis tak pasti dicek ke Accurate; ditolak terus > 2 hari -> berhenti", async () => {
    const b = palsu({ daftar: [NAIK], klaim: false });
    await pulihkanLimitHendra(b.deps, { sekarang: SEKARANG });
    assert.deepEqual(b.jejak, ["klaim 1"]);
    const masuk = palsu({ daftar: [NAIK], tulisGagal: true, detail: (n) => DET(n === 1 ? LONGGAR : KETAT) });
    const h1 = await pulihkanLimitHendra(masuk.deps, { sekarang: SEKARANG });
    assert.deepEqual([h1.dipulihkan.length, h1.gagal.length], [1, 0]);
    assert.deepEqual(masuk.jejak, ["klaim 1", "baca", "tandai 1 445000/28", "baca", "selesai 1 dipulihkan"]);
    const belum = palsu({ daftar: [NAIK], tulisGagal: true });
    assert.equal((await pulihkanLimitHendra(belum.deps, { sekarang: MASIH_DIULANG })).gagal.length, 1);
    assert.deepEqual(belum.jejak, ["klaim 1", "baca", "tandai 1 445000/28", "baca", "selesai 1 baru"]);
    const ditolak = palsu({ daftar: [NAIK], tulisGagal: true });
    await pulihkanLimitHendra(ditolak.deps, { sekarang: SEKARANG }); // SEKARANG = 4 hari sesudah simpanan
    assert.deepEqual(ditolak.jejak, ["klaim 1", "baca", "tandai 1 445000/28", "baca", "selesai 1 dilewati"]);
    const gelap = palsu({ daftar: [NAIK], tulisGagal: true, detail: (n) => (n === 1 ? DET(LONGGAR) : null) });
    await pulihkanLimitHendra(gelap.deps, { sekarang: SEKARANG });
    assert.deepEqual(gelap.jejak, ["klaim 1", "baca", "tandai 1 445000/28", "baca"], "tetap diproses, diklaim ulang setelah basi");
});

test("pemulih: coba=1 tidak mengklaim/menandai/menulis; lebih dari MAKS_TULIS perlu ditulis -> tidak ada yang ditulis", async () => {
    const a = palsu({ daftar: [NAIK] });
    const h = await pulihkanLimitHendra(a.deps, { sekarang: SEKARANG, coba: true });
    assert.deepEqual([h.coba, h.dipulihkan.length], [true, 1]);
    assert.deepEqual(a.jejak, ["baca"]);
    const banyak = Array.from({ length: MAKS_TULIS + 1 }, (_, i) => P(i + 1, "13/11/2026 10:22:36", KETAT, LONGGAR, 100 + i, `C-${i}`));
    const ketat = P(999, "13/11/2026 10:22:36", KETAT, L(true, 1, true, 1), 999, "C-HOLD");
    const b = palsu({ daftar: [...banyak, ketat] });
    const hb = await pulihkanLimitHendra(b.deps, { sekarang: SEKARANG });
    assert.equal(hb.gagal.length, 1);
    assert.match(hb.gagal[0], /^BERHENTI: 51 pelanggan/);
    assert.equal(hb.ditunda, MAKS_TULIS + 1);
    assert.deepEqual(b.jejak, ["klaim 999", "selesai 999 dibiarkan"], "hanya yang tanpa tulis yang diputuskan");
});

test("pemulih: toko terlindungi 13 Nov dan motoris pengecualian owner -> dilewati tanpa baca/tulis", async () => {
    for (const [id, no] of [[34996, "C-AL0063-KN"], [5001, "C-IBR007-HZ"], [5002, "C-KRI007-HZ"]] as const) {
        const e = P(9, "13/11/2026 10:22:36", KETAT, LONGGAR, id, no);
        const { deps, jejak } = palsu({ daftar: [e] });
        const h = await pulihkanLimitHendra(deps, { sekarang: SEKARANG });
        assert.equal(h.dilewati.length, 1, no);
        assert.deepEqual(jejak, ["klaim 9", "selesai 9 dilewati"], no);
    }
    assert.equal(dikecualikanOwner("C-IBR007-MSM"), false, "hanya divisi HZ untuk C-IBR007");
    assert.equal(dikecualikanOwner("c-kri007-mts"), true, "C-KRI007 semua divisi");
});

test("payloadPulih: id + 4 kolom limit (+ gudang default yang sudah ada), tidak ada kolom lain", () => {
    assert.deepEqual(payloadPulih(22001, L(true, 445000, true, 28)),
        { id: 22001, customerLimitAmount: true, customerLimitAmountValue: 445000, customerLimitAge: true, customerLimitAgeValue: 28 });
    assert.deepEqual(payloadPulih(22001, L(false, 0, true, 14), 77),
        { id: 22001, customerLimitAmount: false, customerLimitAmountValue: 0, customerLimitAge: true, customerLimitAgeValue: 14, defaultWarehouseId: 77 });
    assert.equal("defaultWarehouseId" in payloadPulih(1, KETAT, null), false);
});

test("cron pulih-limit-hendra: tanpa / salah Bearer CRON_SECRET -> 401 (tidak menyentuh Accurate)", async () => {
    const lama = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "rahasia-uji";
    try {
        for (const auth of [undefined, "Bearer salah", "rahasia-uji"]) {
            const res = await cronPulih(new Request("http://app.test/api/cron/pulih-limit-hendra?coba=1", { headers: auth ? { authorization: auth } : {} }));
            assert.equal(res.status, 401, String(auth));
        }
    } finally {
        if (lama === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = lama;
    }
});
