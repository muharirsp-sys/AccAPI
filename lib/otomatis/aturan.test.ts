import test from "node:test";
import assert from "node:assert/strict";
import { DI_SERVER, KERJA, KERJA_SAH, harusSejak, keadaanKerja, kerja, type Kerja } from "./aturan.ts";
import { jawabanGagal, pelangkah, rapikanSebab, sebabJawaban } from "./catat.ts";

const w = (t: string) => new Date(`${t}:00+08:00`), jam = (d: Date) => new Date(d.getTime() + 28_800_000).toISOString().slice(0, 16), K = (waktu: Kerja["waktu"]): Kerja => ({ nama: "Uji", guna: "", jadwal: "", risiko: "rendah", waktu });
test("Q834, Q841: tiap pekerjaan punya nama, guna, jadwal, dan risiko; yang mengubah Accurate berisiko tinggi", () => {
    for (const k of KERJA_SAH) { const x = kerja(k); assert.ok(x.nama && x.guna && x.jadwal && x.waktu.longgar > 0, k); }
    assert.equal(new Set(KERJA_SAH.map((k) => kerja(k).nama)).size, KERJA_SAH.length, "nama kembar"); assert.deepEqual(KERJA_SAH.filter((k) => kerja(k).risiko === "tinggi"), ["limit", "dome", "barang"]);
    // Yang menjaga data tetap benar tidak bisa dijeda dari layar.
    for (const k of ["sinkron", "tambal", "cocok", "webhook", "limit", "kasir", "buku", "periksa"] as const) assert.equal(kerja(k).jeda, undefined, k);
    assert.ok(DI_SERVER.every((s) => s.nama && s.guna && s.jadwal)); assert.equal(KERJA.abcpi.jeda, true);
});
test("Q837: pekerjaan yang berhenti diam-diam disebut terlambat, menurut jam dan hari kerjanya", () => {
    const pagi = { dari: 5.5, sampai: 5.5, longgar: 240 }, siang = { dari: 7, sampai: 21, longgar: 60, minggu: false as const };
    // Sebelum 09.30 yang dituntut masih putaran kemarin.
    assert.deepEqual([harusSejak(pagi, w("2026-12-28T09:00")), harusSejak(pagi, w("2026-12-28T09:31"))].map(jam), ["2026-12-27T01:30", "2026-12-28T01:30"]);
    // 28 Desember 2026 = Senin: pagi sebelum 08.00 yang dituntut Sabtu malam, bukan Minggu.
    assert.equal(jam(harusSejak(KERJA.ringkasan.waktu, w("2026-12-27T20:00"))), "2026-12-26T13:30", "ringkasan tidak dikirim hari Minggu"); assert.deepEqual([harusSejak(siang, w("2026-12-28T07:30")), harusSejak(siang, w("2026-12-28T10:00")), harusSejak(siang, w("2026-12-28T23:00"))].map(jam), ["2026-12-26T20:00", "2026-12-28T09:00", "2026-12-28T20:00"]);
});
test("Q837, Q842: keadaan mengikuti putaran terakhirnya", () => {
    const k = K({ dari: 0, sampai: 24, longgar: 60 }), kini = w("2026-12-28T10:00"), x = (y: object) => keadaanKerja(k, { berhasilPada: null, gagalPada: null, dijedaPada: null, mati: false, jeda: false, sejak: null, ...y }, kini), t = (s: string) => w(`2026-12-28T${s}`).toISOString();
    assert.deepEqual([x({ berhasilPada: t("09:30") }), x({ berhasilPada: t("09:30"), gagalPada: t("09:40") }), x({ berhasilPada: t("09:50"), gagalPada: t("09:40") }), x({ berhasilPada: t("08:30") }), x({ gagalPada: t("08:30") })], ["sehat", "gagal", "sehat", "telat", "gagal"], "yang gagal tetap gagal sampai ada yang berhasil");
    assert.deepEqual([x({}), x({ sejak: t("09:30") }), x({ sejak: t("08:00") }), x({ jeda: true, gagalPada: t("09:40") }), x({ mati: true, dijedaPada: t("09:30"), berhasilPada: t("01:00") })], ["belum", "belum", "telat", "jeda", "mati"], "yang belum pernah tercatat baru disebut terlambat sesudah jadwalnya lewat");
    // Sesudah jeda selesai: panggilan terakhir yang dilewati dihitung sebagai masih hidup, tetapi tidak menutupi pekerjaan yang lalu berhenti.
    assert.deepEqual([x({ dijedaPada: t("09:30"), berhasilPada: t("01:00") }), x({ dijedaPada: t("08:30"), berhasilPada: t("01:00") }), x({ mati: true, dijedaPada: t("08:30") }), x({ dijedaPada: t("09:30"), gagalPada: t("01:00") }), x({ mati: true, dijedaPada: t("08:30"), berhasilPada: t("09:30") })], ["sehat", "telat", "telat", "gagal", "sehat"]);
});
test("Q843: putaran yang tidak mengulang langkah gagal tidak menghapus tandanya, dan jawaban 200 yang gagal tetap gagal", async (t) => {
    t.mock.method(console, "error", () => {}); const putar = pelangkah("uji"), sekali = async (langkah: [string, boolean][]) => { const p = putar(); for (const [n, baik] of langkah) await p.langkah(n, async () => { if (!baik) throw new Error("x"); return 1; }); return p.hasil(); };
    assert.deepEqual([await sekali([["saldo", true]]), await sekali([["saldo", false], ["jurnal 2028-02-01", false], ["jurnal 2028-02-02", true]]), await sekali([]), await sekali([["saldo", true]]), await sekali([["jurnal 2028-02-01", true]])], [[], ["saldo", "jurnal 2028-02-01"], null, null, []]);
    assert.deepEqual([[{ ok: true }, true], [null, true], [{ ok: false, failed: [{ id: 1, error: "putus" }] }, true], [{ status: "validation_error", portal: "ditolak", galat: [] }, true], [{ status: "dilewati", galat: [] }, true], [{ status: "dilewati", galat: ["Belum diterima portal"] }, true], [{ ok: true }, false]].map(([isi, ok]) => jawabanGagal(isi, ok as boolean)), [false, false, true, true, false, true, true]);
});
test("Q843: sebab gagal terbaca, tanpa kunci dan token", () => {
    assert.equal(rapikanSebab(`Gagal\n  masuk  ${"ab12".repeat(10)}`), "Gagal masuk [disamarkan]"); assert.equal(rapikanSebab("Authorization: Bearer rahasia123 ditolak").includes("rahasia123"), false); assert.equal(rapikanSebab("x ".repeat(400)).length <= 300, true);
    assert.deepEqual([sebabJawaban({ error: "Login ditolak" }, 502), sebabJawaban({ results: { barang: { success: true }, faktur: { success: false, error: "waktu habis" } } }, 502), sebabJawaban({ galat: ["satu", "dua"] }, 500), sebabJawaban(null, 503), sebabJawaban({ failed: [{ id: 1, error: "putus" }] }, 200), sebabJawaban({ status: "validation_error", portal: "ditolak", galat: [] }, 200)], ["Login ditolak", "faktur: waktu habis", "satu", "Selesai dengan kode 503.", "putus", "ditolak"]);
});
