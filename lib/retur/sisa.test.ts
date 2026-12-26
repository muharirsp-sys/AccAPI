/* Tujuan: Uji sisa barang yang boleh diretur (./sisa). Caller: npm test. Side Effects: tidak ada. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bagiPermintaan, hitungSisa, perluRiwayat, tanpaRiwayat, untukDisimpan } from "./sisa";

const satuan = [{ nama: "PCS", isi: 1 }, { nama: "KRT", isi: 24 }];
const faktur = [{ nomor: "INV/2", tanggal: "2026-11-02", jumlah: 24 }, { nomor: "INV/1", tanggal: "2026-08-01", jumlah: 24 }];
const hitung = (minta: number, x: Partial<Parameters<typeof hitungSisa>[0]> = {}) => hitungSisa({ satuan, minta, kondisi: "rusak", faktur, diretur: 10, berjalan: 6, returBelum: 0, fakturBelum: 0, ...x });

test("sisa = diambil dikurangi retur dan permintaan berjalan, faktur terlama dulu", () => {
    const h = hitung(20);
    assert.deepEqual([h.diambil, h.sisa, h.boleh], [48, 32, 20]);
    assert.deepEqual(h.faktur.map((f) => [f.nomor, f.dikurangi]), [["INV/1", 16], ["INV/2", 0]]);
    assert.deepEqual(h.asal, [{ nomor: "INV/1", jumlah: 8 }, { nomor: "INV/2", jumlah: 12 }]);
    assert.deepEqual(hitung(5, { kondisi: "salah_kirim" }).asal, [{ nomor: "INV/2", jumlah: 5 }], "salah kirim berasal dari faktur terbaru");
    assert.deepEqual([hitung(1, { diretur: 60 }).sisa, hitung(1, { diretur: 60 }).asal], [0, []], "retur melebihi faktur tidak jadi angka minus");
});
test("yang kurang dipisah; satuan semula dipakai hanya bila kedua bagiannya bulat", () => {
    assert.deepEqual(bagiPermintaan(hitung(48), satuan[1]), { satuan: "PCS", boleh: 32, kurang: 16 });
    assert.deepEqual(bagiPermintaan(hitung(48, { diretur: 24, berjalan: 0 }), satuan[1]), { satuan: "KRT", boleh: 1, kurang: 1 });
    assert.deepEqual(bagiPermintaan(hitung(24), satuan[1]), { satuan: "KRT", boleh: 1, kurang: 0 });
});
test("riwayat hanya untuk barang yang kurang; retur yang belum terbaca tidak menyetujui apa pun", () => {
    const cukup = hitung(5), kurang = hitung(40), belum = hitung(5, { returBelum: 2 });
    assert.deepEqual([cukup, kurang, belum].map(perluRiwayat), [false, true, false]);
    assert.deepEqual([belum.boleh, bagiPermintaan(belum, satuan[0])], [0, { satuan: "PCS", boleh: 0, kurang: 5 }]);
    const baris = (h: typeof cukup) => tanpaRiwayat({ hitung: h, kandidatFaktur: ["INV/1"], fakturAsal: "INV/1" });
    assert.deepEqual([baris(cukup).hitung!.faktur, baris(cukup).hitung!.sisa, baris(cukup).fakturAsal, baris(cukup).kandidatFaktur], [[], 0, null, []]);
    assert.equal(baris(kurang).hitung!.faktur.length, 2);
    // Disimpan: barang yang cukup hanya membawa faktur asalnya, jumlah totalnya tetap.
    assert.deepEqual([untukDisimpan(cukup).faktur.map((f) => f.nomor), untukDisimpan(cukup).diambil, untukDisimpan(kurang).faktur.length], [["INV/1"], 48, 2]);
    assert.equal(baris(hitung(5, { lama: { diambil: 24, diretur: 0 } })).hitung!.lama, undefined, "bagian sebelum Accurate juga riwayat");
});
