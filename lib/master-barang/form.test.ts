/* Uji Form Master Barang yang sudah diisi (owner 29 Des 2026) dengan data rekaan: kode dan nama dipakai apa adanya, baris principal lain dilewati, beda nama terlihat. Caller: npm test. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as XLSX from "xlsx";
import { bedaKata, generateMasterBarang, runMasterBarangSelfCheck } from "./engine";
import { bacaFormFix } from "./legacy";

const KEPALA = ["NO", "Kode Pcpl", "Klp Brg Pcpl", "Nama Barang Principle", "ISI/CTN", "Ket. Tambahan / Pembantu", "SATUAN Fix Win", "Kode BARANG Win2", "Nama Win", "Nama Pcpl", "kode 2 Digit (hrf+No)", "Nama KLP", "kode 2 Digit (Nomor)",
    "Nama Sub KLP", "kode 1 Digit (Nomor)", "Nama Sub KLP2", "kode 1 Digit (Nomor)", "Nama Aroma/Rasa", "kode 2 Digit (Nomor)", "Nama Gramasi atau Jumlah Pack per CTN", "kode 4 Digit (Nomor)", "Nama Jenis Kemasan", "kode 1 Digit (Nomor)", "Nama Promo", "kode 1 Digit (Nomor)"];
const baris = (o: { pcpl: string; asli: string; kode: string; nama: string; milik?: string; sub: string; kodeSub: string; aroma: string; kodeAroma: string }) =>
    [1, o.pcpl, "", o.asli, 144, "8990000011122", "SCH", o.kode, o.nama, "", o.milik ?? "Z1", "MELATIKU", "01", o.sub, o.kodeSub, "", "0", o.aroma, o.kodeAroma, "7 ML", "0007", "SCH", "1", "", "0"];
const FW = baris({ pcpl: "77001", asli: "MELATIKU FW BRIGHT 7ML", kode: "Z1011001000710", nama: "MELATIKU FW BRIGHT 7 ML X 144 SCH", sub: "FW", kodeSub: "1", aroma: "BRIGHT", kodeAroma: "01" });
const SALAH = baris({ pcpl: "77002", asli: "MELATIKU FW ACNE 7ML", kode: "Z1012001000710", nama: "MELATIKU TONER ACNE 7 ML X 144 SCH", sub: "TONER", kodeSub: "2", aroma: "ACNE", kodeAroma: "01" });
const buku = (rows: unknown[][], lembar = "Form Fix") => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["FORM MASTER BARANG"], [], KEPALA, ...rows]), lembar); return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer; };
const hitung = (rows: unknown[][]) => { const f = bacaFormFix(buku(rows), "Z1")!; return { f, g: generateMasterBarang("MELATIKU", "Z1", f.items) }; };
const kode = (g: ReturnType<typeof generateMasterBarang>) => g.qc.issues.map((x) => x.code);

test("form terisi: kode dan nama persis seperti form, barcode di kolom pembantu tidak ikut nama, baris contoh principal lain dilewati", () => {
    const { f, g } = hitung([FW, [...FW.slice(0, 10), "C1", ...FW.slice(11)]]);
    assert.deepEqual([f.items.length, f.lain], [1, { C1: 1 }]);
    assert.deepEqual([g.formRows[0].kodeBarangWin2, g.formRows[0].namaWin], ["Z1011001000710", "MELATIKU FW BRIGHT 7 ML X 144 SCH"]);
    assert.deepEqual(kode(g), []);
});
test("nama yang tertukar di form terlihat: kata yang hilang dan kata yang tidak ada di nama principal", () => {
    const { g } = hitung([FW, SALAH]);
    const x = g.qc.issues.find((i) => i.code === "NAMA_BEDA");
    assert.equal(x?.row, 2);
    assert.match(x!.message, /Tidak ikut: FW\. Tidak ada di nama principal: TONER/);
    assert.deepEqual(bedaKata("MELATIKU SHAMPOO 70ML", "MELATIKU SHMP 70 ML X 48 BTL"), { hilang: [], tambahan: [] });
});
test("kode di form yang tidak cocok dengan pembagiannya, kode ganda, dan nama ganda tidak lolos diam-diam", () => {
    const tukar = [...FW]; tukar[7] = "Z1019001000710";
    assert.deepEqual(kode(hitung([tukar]).g), ["FORM_BEDA"]);
    const kembar = [...FW]; kembar[1] = "77009";
    assert.ok(["DUPLICATE_CODE", "DUPLICATE_NAME"].every((k) => kode(hitung([FW, kembar]).g).includes(k)));
});
test("satu kode principal untuk beberapa varian: semuanya terbaca, \"-\" dianggap kosong, dan hanya baris yang sama persis dihitung sekali", () => {
    const ganti = (x: unknown[], pcpl: string) => x.map((v, i) => (i === 1 ? pcpl : v));
    const { f, g } = hitung([ganti(FW, "-"), ganti(SALAH, "-"), ganti(FW, "-")]);
    assert.deepEqual([f.items.map((x) => x.kodePcpl), f.kembar, g.formRows.length], [["", ""], 1, 2]);
    const { g: keluarga } = hitung([ganti(FW, "77"), ganti(SALAH, "77")]);
    assert.equal(keluarga.formRows.length, 2);
    assert.match(keluarga.qc.issues.find((x) => x.code === "KODE_PCPL_GANDA")!.message, /Kode principal 77 dipakai baris 1, 2/);
});
test("kode yang dibetulkan di form menggantikan hitungan lama; yang diubah orang di Kamus Kode tetap", () => {
    const lama = hitung([FW]).g, betul = FW.map((v, i) => (i === 18 ? "07" : i === 7 ? "Z1011007000710" : v)), f = bacaFormFix(buku([betul]), "Z1")!;
    const ulang = (kamus: typeof lama.codebook) => generateMasterBarang("MELATIKU", "Z1", f.items, kamus);
    assert.deepEqual([ulang(lama.codebook).formRows[0].kodeAroma, kode(ulang(lama.codebook))], ["07", []]);
    const manual = ulang(lama.codebook.map((x) => (x.level === "aroma" ? { ...x, code: "09", generated: false } : x)));
    assert.deepEqual([manual.formRows[0].kodeAroma, kode(manual)], ["09", ["FORM_BEDA"]]);
});
test("berkas tanpa lembar Form Fix bukan form; awalan master hanya untuk barang yang formnya tidak menulis awalan", () => {
    assert.equal(bacaFormFix(buku([FW], "Daftar Harga"), "Z1"), null);
    const nama = (item: object) => generateMasterBarang("MELATIKU", "Z1", [{ namaBarang: "MELATIKU FW 7 ML", klp: "MELATIKU", subKlp: "FW", kemasan: "SCH", isiCtn: 12, ...item }], [], "MLT").formRows[0].namaWin;
    assert.deepEqual([nama({}), nama({ namaPcpl: "" })], ["MLT MELATIKU FW 7 ML X 12 SCH", "MELATIKU FW 7 ML X 12 SCH"]);
});
test("pemeriksaan mandiri mesin", () => runMasterBarangSelfCheck());
