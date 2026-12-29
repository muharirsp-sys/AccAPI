/* Uji pembanding Master Barang dengan Accurate (owner 29 Des 2026), data rekaan. Caller: npm test. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bandingAccurate } from "./banding";
import type { FormFixRow } from "./engine";

const r = (kode: string, nama: string, pcpl = "") => ({ no: 1, kodeBarangWin2: kode, namaWin: nama, kodePcpl: pcpl }) as FormFixRow;
const a = (no: string, nama: string, o: object = {}) => ({ no, nama, nonaktif: false, kodeResmi: [] as string[], ...o });
const NAMA = "MELATIKU FW NIACINAMIDE BRIGHT 7 ML X 144 SCH", KODE = "Z1011001000710";
const cek = async (ada: ReturnType<typeof a>[], lain: Parameters<typeof bandingAccurate>[2] = [], baris = r(KODE, NAMA, "77001")) => (await bandingAccurate([baris], ada, lain)).map((x) => `${x.severity}:${x.code}`);

test("kode yang dipakai barang lain dan nama yang sudah ada menghentikan finalisasi", async () => {
    assert.deepEqual(await cek([a(KODE, "BARANG LAIN 100 GR X 12 PCS")]), ["error:KODE_DIPAKAI"]);
    assert.deepEqual(await cek([a("Z1099001000710", NAMA)]), ["error:NAMA_KEMBAR"]);
    assert.deepEqual(await cek([], [{ kode: KODE, nama: "PUNYA LAIN", principal: "PRINSIP B" }]), ["error:KODE_MASTER_LAIN"]);
});
test("barang yang memang sudah ada hanya diberitahukan; yang mirip atau berkode principal sama minta dipastikan", async () => {
    assert.deepEqual(await cek([a(KODE, NAMA)]), ["info:SUDAH_ADA"]);
    assert.deepEqual(await cek([a("X1", "MELATIKU FW NIACINAMIDA BRIGHT 7ML X 144 SCH")]), ["warning:MIRIP_ACCURATE"]);
    assert.deepEqual(await cek([a("X2", "SABUN LAMA 80 GR X 72 PCS", { kodeResmi: ["77001"] })]), ["warning:KODE_PRINCIPAL_SAMA"]);
});
test("kode yang tinggal dipakai Mapping Principal minta dipastikan, kecuali kode principalnya memang barang ini", async () => {
    const peta = [{ no: KODE, sumber: "55009" }], temuan = async (ada: ReturnType<typeof a>[], sumber = "55009") => (await bandingAccurate([r(KODE, NAMA, "77001")], ada, [], [{ ...peta[0], sumber }])).map((x) => x.code);
    assert.deepEqual([await temuan([]), await temuan([], "77001"), await temuan([a(KODE, NAMA)])], [["KODE_MAPPING"], [], ["SUDAH_ADA"]]);
});
test("tiap kata mencari pasangannya sendiri, urutan kata di nama tidak menentukan", async () => {
    const pasangan = [["MELATIKU FRSH FRES WHITENING", "MELATIKU FRSH FRESH WHITENING"], ["MELATIKU WHITE WHITENING", "MELATIKU WHTNG WHITENING"], ["MELATIKU WHITENING WHTNG", "MELATIKU WHTNG WHITENING"]];
    for (const [x, y] of pasangan) for (const [p, q] of [[x, y], [y, x]]) assert.deepEqual(await cek([a("X4", `${p} 7 ML X 144 SCH`)], [], r(KODE, `${q} 7 ML X 144 SCH`)), ["warning:MIRIP_ACCURATE"], `${p} / ${q}`);
    // Banyak kata yang saling mirip tetap selesai seketika.
    const kata = Array.from({ length: 14 }, (_, i) => `MELATIK${String.fromCharCode(65 + i)}`), t = performance.now();
    assert.deepEqual(await cek([a("X5", `${kata.join(" ")} KENANGA 7 ML X 144 SCH`)], [], r(KODE, `${kata.join(" ")} FLAMBOYAN 7 ML X 144 SCH`)), []);
    assert.ok(performance.now() - t < 1000);
});
test("varian, ukuran, dan isi yang berbeda bukan barang mirip", async () => {
    for (const nama of ["MELATIKU TONER TRANEXAMIC BRIGHT 7ML X 144 SCH", "MELATIKU FW NIACINAMIDE BRIGHT 100ML X 144 SCH", "MELATIKU FW NIACINAMIDE BRIGHT 7ML X 24 SCH"]) assert.deepEqual(await cek([a("X3", nama)]), [], nama);
});
test("urutan barang dari database tidak mengubah temuan", async () => {
    const ada = ["A1", "A2", "A3", "A4"].map((no, i) => a(no, `MELATIKU FW NIACINAMID${"ABCD"[i]} BRIGHT 7ML X 144 SCH`)), baris = [r(KODE, NAMA)];
    assert.deepEqual(await bandingAccurate(baris, [...ada].reverse()), await bandingAccurate(baris, ada));
});
test("nama lama yang disingkat dan nama baru yang utuh adalah barang yang sama; isi yang berbeda tetap barang lain", async () => {
    const baru = r(KODE, "MELATIKU SHAMPOO MAWAR 100GR X 24 PCS"), lama = "MELATIKU SHMP MAWAR 24 PCS X 100G", pesan = (await bandingAccurate([baru], [a(KODE, lama)], [])).map((x) => `${x.code}: ${x.message}`);
    assert.equal(pesan.length, 1); assert.match(pesan[0], /^SUDAH_ADA: .*di sana tertulis "MELATIKU SHMP MAWAR 24 PCS X 100G"/);
    assert.deepEqual(await cek([a("Z1099001010010", lama)], [], baru), ["error:NAMA_KEMBAR"]);
    assert.deepEqual(await cek([a(KODE, lama.replace("24", "48"))], [], baru), ["error:KODE_DIPAKAI"]);
});
