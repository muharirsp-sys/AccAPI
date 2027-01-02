/* Uji aturan murni nomor telepon toko (owner 29 Des 2026). Semua nomor rekaan. Caller: npm test. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { kodeToko, periksaNomor, teksTelepon } from "./telepon";
import { bacaTelepon, isiTeleponAwal, kirimanTelepon, kurangTelepon } from "@/app/(dashboard)/form-kontrol/visit/[custCode]/TeleponToko";

const n = (v: unknown) => { const h = periksaNomor(v); return "nomor" in h ? h.nomor : null; };
test("periksaNomor: seluler dan telepon kantor jadi bentuk baku; nomor karangan dan nomor kurang ditolak", () => {
    assert.deepEqual(["0812-3456-7801", "+62 812 3456 7801", "62812.3456.7801", "812 3456 7801"].map(n), Array(4).fill("081234567801"));
    assert.deepEqual(["(0411) 870-1234", "+62 411 8701234"].map(n), ["04118701234", "04118701234"]);
    for (const v of ["", null, "0812", "toko", "00812345678", "0800000000", "081111111111", "08123456789", "0812345678901234", "0411"]) assert.equal(n(v), null, String(v));
    // Bentuk yang lolos di sini harus lolos CHECK toko_telepon_isi (0096).
    for (const v of ["081234567801", "04118701234", "0218701234", "62411870123456"]) { const x = n(v); if (x) assert.match(x, /^0[1-9][0-9]{7,11}$/); }
});
test("kodeToko dan teksTelepon", () => {
    assert.deepEqual(["C-AA001-HZ", "C-AA001", "NOO", "C-IN0050-M1"].map(kodeToko), ["C-AA001", "C-AA001", "NOO", "C-IN0050"]);
    assert.deepEqual(["081234567801", "0812345678", "04118701234"].map(teksTelepon), ["0812-3456-7801", "0812-3456-78", "04118701234"]);
});
test("toko berkode lain yang nomornya sudah ada: dipastikan Sales dulu, baru isian biasa", () => {
    const sama = { kode: "C-B2", nama: "TOKO B", alamat: null, nomor: "081234567809" }, t = { nomor: null, asal: null, sudah: false, belum: null, sama }, awal = isiTeleponAwal(t);
    assert.equal(awal.cara, "kembar"); assert.equal(kurangTelepon(awal), "Pilih apakah ini toko yang sama");
    assert.equal(kurangTelepon({ ...awal, cara: "sama" }), undefined);
    assert.deepEqual(kirimanTelepon({ ...awal, cara: "sama" }, t), { nomor: "081234567809" });
    assert.deepEqual([isiTeleponAwal({ ...t, sama: null }).cara, isiTeleponAwal({ ...t, sama: null, nomor: "081234567801" }).cara, isiTeleponAwal({ ...t, sudah: true }).cara], ["isi", "", "isi"]);
});
test("isian layar: nomor yang tercatat wajib dijawab dulu, toko tanpa nomor langsung diminta, alasan wajib dipilih", () => {
    const ada = { nomor: "081234567801", asal: "accurate" as const, sudah: false, belum: null }, kosong = { ...ada, nomor: null, asal: null };
    assert.deepEqual([isiTeleponAwal(ada).cara, isiTeleponAwal(kosong).cara, isiTeleponAwal({ ...ada, sudah: true }).cara], ["", "isi", "isi"]);
    assert.ok(kurangTelepon(isiTeleponAwal(ada)) && kurangTelepon(isiTeleponAwal(kosong)) && kurangTelepon({ cara: "belum", nomor: "", belum: "" }));
    assert.equal(kurangTelepon({ cara: "lama", nomor: "", belum: "" }), undefined);
    assert.deepEqual(kirimanTelepon({ cara: "lama", nomor: "", belum: "" }, ada), { nomor: "081234567801" });
    assert.deepEqual(kirimanTelepon({ cara: "isi", nomor: "0812 3456 7802", belum: "" }, ada), { nomor: "081234567802" });
    assert.deepEqual(kirimanTelepon({ cara: "belum", nomor: "0812", belum: "tidak_mau" }, ada), { belum: "tidak_mau" });
    // Jawaban di antrean ponsel: tidak ditanya lagi walau belum terkirim. Server lama atau gagal dibaca = langkahnya tidak tampil.
    assert.deepEqual(bacaTelepon(ada, { nomor: null, belum: "tidak_mau" }), { ...ada, sudah: true, belum: "tidak_mau" });
    assert.equal(bacaTelepon(kosong, { nomor: "081234567802", belum: null })?.nomor, "081234567802");
    assert.equal(bacaTelepon(undefined), null);
});
