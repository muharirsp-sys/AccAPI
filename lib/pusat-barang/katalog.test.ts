/* Pembaca berkas katalog (P1.2): letak kolom bebas, baris kurang lengkap dihitung, kunci ganda memakai baris terakhir. Data rekaan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { bacaKatalog } from "./katalog.ts";

const berkas = (lembar: Record<string, unknown[][]>) => {
    const wb = XLSX.utils.book_new();
    for (const [n, isi] of Object.entries(lembar)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(isi), n);
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
const MASTER = [["Katalog contoh"], ["Principal ringkas", "Kode Accurate", "Kategori", "Subkategori", "Jenis usulan", "Merek atau seri usulan", "Atribut atau kebutuhan", "Kanal potensial", "Catatan"]];
const RELASI = [["Principal asal", "Jenis asal", "Principal tujuan", "Jenis tujuan", "Jenis hubungan", "Alasan dan syarat"]];

test("membaca Master dan Relasi walau urutan kolom dan judulnya berbeda", () => {
    const h = bacaKatalog(berkas({
        Master: [...MASTER, ["PRINSIP A", "X01", "Perawatan", "Rambut", "Sampo", "MELATI", "—", "GT dan MT", ""], ["PRINSIP A", "X01", "Perawatan", "Rambut", "Kondisioner", "MELATI", "Halus", "GT", ""], ["PRINSIP A", "", "Perawatan", "", "Sampo", "", "", "", ""], []],
        Relasi: [...RELASI, ["PRINSIP A", "Sampo", "PRINSIP B", "Vitamin", "Pelengkap", "Dipakai  bersama"], ["PRINSIP A", "Sampo", "PRINSIP B", "Vitamin", "Teman baik", "x"], ["PRINSIP A", "Sampo", "PRINSIP C", "Sampo", "kategori sama", ""]],
    }));
    assert.deepEqual(h.barang, [{ itemNo: "X01", principal: "PRINSIP A", merek: "MELATI", kategori: "Perawatan", subkategori: "Rambut", jenis: "Kondisioner", atribut: "Halus", kanal: "GT" }]);
    assert.deepEqual(h.hubungan.map((x) => [x.principalTujuan, x.hubungan, x.alasan]), [["PRINSIP B", "pelengkap", "Dipakai bersama"], ["PRINSIP C", "kategori_sama", ""]]);
    assert.equal(h.lewat, 2);
});
test("lembar atau kolom yang hilang ditolak dengan sebab yang bisa dibaca", () => {
    assert.throws(() => bacaKatalog(berkas({ Lain: [["x"]] })), /Lembar "Master" tidak ada/);
    assert.throws(() => bacaKatalog(berkas({ Master: [["Kode Accurate"]], Relasi: RELASI })), /Lembar "Master" harus punya kolom: Kode Accurate, Principal ringkas/);
});
