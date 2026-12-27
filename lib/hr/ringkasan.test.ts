/* Tujuan: Uji saran lembur di Ringkasan (Q441). Caller: npm test. Dependensi: ./ringkasan. Main Functions: test. Side Effects: tidak ada. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { saranLembur } from "./ringkasan";

test("Q441: lembur karena menunggu menyarankan membetulkan cara kerja, bukan menambah orang", () => {
    const s = saranLembur([{ bagian: "Gudang", sebab: "tunggu", menit: 400 }, { bagian: "Gudang", sebab: "banyak", menit: 200 }, { bagian: "Kirim", sebab: "kurang_orang", menit: 900 }, { bagian: "Kasir", sebab: "sistem", menit: 299 }, { bagian: "Admin", sebab: "tunggu", menit: 300 }, { bagian: "Admin", sebab: "banyak", menit: 300 }]);
    assert.deepEqual(s.map((x) => [x.bagian, x.menit, x.proses]), [["Kirim", 900, false], ["Gudang", 600, true]]);
    assert.match(s[1].kalimat, /menunggu bagian lain\. Betulkan dulu cara kerjanya/);
});
