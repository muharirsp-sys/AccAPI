/* Tujuan: Uji sisa barang yang boleh diretur (./sisa). Caller: npm test. Side Effects: tidak ada. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bagiPermintaan, hitungSisa, kalimatSisa, perluRiwayat, riwayatBelum, tanpaRiwayat, untukDisimpan } from "./sisa";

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
test("satuan semula dipakai hanya bila yang diminta dan yang boleh sama-sama bulat", () => {
    assert.deepEqual(bagiPermintaan(hitung(48), satuan[1]), { satuan: "PCS", minta: 48, boleh: 32 });
    assert.deepEqual(bagiPermintaan(hitung(48, { diretur: 24, berjalan: 0 }), satuan[1]), { satuan: "KRT", minta: 2, boleh: 1 });
    assert.deepEqual(bagiPermintaan(hitung(24), satuan[1]), { satuan: "KRT", minta: 1, boleh: 1 });
    assert.deepEqual(bagiPermintaan(hitung(24, { diretur: 99 }), satuan[1]), { satuan: "KRT", minta: 1, boleh: 0 });
});
test("kalimat untuk Sales: sebagian, habis, dan belum pernah diambil; kosong bila cukup", () => {
    assert.equal(kalimatSisa(hitung(40), "TOKO A"), "Hanya 1 KRT 8 PCS yang bisa diretur, sesuai riwayat pengambilan dan retur TOKO A.");
    assert.equal(kalimatSisa(hitung(40, { diretur: 48 }), "TOKO A"), "Tidak ada yang bisa diretur lagi, sesuai riwayat pengambilan dan retur TOKO A.");
    assert.equal(kalimatSisa(hitung(40, { faktur: [], diretur: 0, berjalan: 0 }), "TOKO A"), "TOKO A belum pernah mengambil barang ini, jadi tidak bisa diretur.");
    assert.equal(kalimatSisa(hitung(32), "TOKO A"), null);
});
test("riwayat yang belum selesai dibaca belum diputuskan: retur selalu, faktur hanya bila barangnya kurang", () => {
    assert.deepEqual([hitung(5, { returBelum: 1 }), hitung(5, { fakturBelum: 3 }), hitung(40, { fakturBelum: 3 }), hitung(40)].map(riwayatBelum), [true, false, true, false]);
    assert.equal(hitung(5, { ditolak: true }).boleh, 5, "penolakan Admin dulu hanya keterangan");
});
test("riwayat hanya untuk barang yang kurang; retur yang belum terbaca tidak menyetujui apa pun", () => {
    const retur = [{ nomor: "RJN/1", tanggal: "2026-11-05", jumlah: 10 }], cukup = hitung(5, { retur }), kurang = hitung(40, { retur }), belum = hitung(5, { returBelum: 2 });
    assert.deepEqual([cukup, kurang, belum].map(perluRiwayat), [false, true, false]);
    assert.deepEqual([belum.boleh, bagiPermintaan(belum, satuan[0])], [0, { satuan: "PCS", minta: 5, boleh: 0 }]);
    const baris = (h: typeof cukup) => tanpaRiwayat({ hitung: h, kandidatFaktur: ["INV/1"], fakturAsal: "INV/1" });
    assert.deepEqual([baris(cukup).hitung!.faktur, baris(cukup).hitung!.sisa, baris(cukup).fakturAsal, baris(cukup).kandidatFaktur], [[], 0, null, []]);
    assert.deepEqual([baris(kurang).hitung!.faktur.length, baris(kurang).hitung!.retur, baris(cukup).hitung!.retur, untukDisimpan(cukup).retur], [2, retur, [], []]);
    // Disimpan: barang yang cukup hanya membawa faktur asalnya, jumlah totalnya tetap.
    assert.deepEqual([untukDisimpan(cukup).faktur.map((f) => f.nomor), untukDisimpan(cukup).diambil, untukDisimpan(kurang).faktur.length], [["INV/1"], 48, 2]);
    assert.equal(baris(hitung(5, { lama: { diambil: 24, diretur: 0 } })).hitung!.lama, undefined, "bagian sebelum Accurate juga riwayat");
});
