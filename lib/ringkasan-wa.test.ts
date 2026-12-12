/* Uji murni ringkasan WA 16.30 (owner 12 Des 2026): jadwal Senin–Sabtu sejak 16.30 WITA, susunan pesan SPV/SM, urai daftar grup WAHA. */
import assert from "node:assert/strict";
import test from "node:test";
import { bacaGrupWa, pukulWita, susunPesanSm, susunPesanSpv, waktunyaKirim, type BarisSales } from "./ringkasan-wa";

test("waktunyaKirim: Senin–Sabtu sejak 16.30 WITA (UTC+8); Minggu dan sebelum 16.30 = null", () => {
    assert.equal(waktunyaKirim(new Date("2026-12-12T08:29:00Z")), null, "Sabtu 16.29 WITA");
    assert.equal(waktunyaKirim(new Date("2026-12-12T08:30:00Z")), "2026-12-12", "Sabtu 16.30 WITA");
    assert.equal(waktunyaKirim(new Date("2026-12-12T15:59:00Z")), "2026-12-12", "Sabtu 23.59 WITA");
    assert.equal(waktunyaKirim(new Date("2026-12-13T09:00:00Z")), null, "Minggu 17.00 WITA");
    assert.equal(waktunyaKirim(new Date("2026-12-13T16:00:00Z")), null, "Senin 00.00 WITA belum 16.30");
    assert.equal(waktunyaKirim(new Date("2026-12-14T08:31:00Z")), "2026-12-14", "Senin 16.31 WITA");
    assert.equal(pukulWita(new Date("2026-12-14T01:05:00Z")), "09.05");
});

const b = (x: Partial<BarisSales>): BarisSales => ({ salesCode: "M-A", salesName: "ABC3_RATNASARI", spvName: "SPV_ZULKARNAIN", smName: "IRMAN", rute: 21,
    dikunjungi: 18, order: 7, tidakOrder: 11, tertagih: 1_200_000, notaTertagih: 3, tidakTertagih: 2, formNota: 11, formSisa: 4_336_338.24, laporan: true, ...x });

test("susunPesanSpv: per salesman, total tim, belum kunjungan / belum lapor", () => {
    const p = susunPesanSpv("2026-12-11", "SPV_ZULKARNAIN", [b({}), b({ salesCode: "M-B", salesName: "ABC5_JALANI", dikunjungi: 0, order: 0, tidakOrder: 0,
        tertagih: 0, notaTertagih: 0, tidakTertagih: 0, formNota: 0, laporan: false }), b({ salesCode: "M-C", salesName: "ABC4_ABD. MUNIR", laporan: false })]);
    assert.match(p, /Jumat, 11 Desember 2026 · keadaan pukul 16\.30 WITA/);
    assert.match(susunPesanSpv("2026-12-11", "X", [b({})], "09.05"), /keadaan pukul 09\.05 WITA/);
    assert.match(p, /Tim SPV_ZULKARNAIN · SM IRMAN/);
    assert.match(p, /1\. ABC3_RATNASARI\n {3}Kunjungan 18\/21 · order 7 · tidak order 11\n {3}Tagih Rp 1\.200\.000 \(3 nota\) dari form 11 nota Rp 4\.336\.338 · 2 toko tidak tertagih/);
    assert.match(p, /Total tim: kunjungan 36\/63 \(57%\) · order 14 · tertagih Rp 2\.400\.000/);
    assert.match(p, /Belum ada kunjungan: ABC5_JALANI/);
    assert.match(p, /Laporan belum dikirim: ABC4_ABD\. MUNIR\n?$/);
    assert.ok(!/ABC5_JALANI\n {3}Kunjungan 0\/21 · order 0 · tidak order 0\n {3}Tagih/.test(p), "tanpa form & tanpa tagih = baris tagih tidak ditulis");
});

test("susunPesanSm: satu baris per SPV + total", () => {
    const p = susunPesanSm("2026-12-11", "IRMAN", [b({}), b({ salesCode: "M-D", salesName: "KN2_X", spvName: "SPV_DARMAN", dikunjungi: 10, rute: 15, laporan: false })]);
    assert.match(p, /SM IRMAN/);
    assert.match(p, /SPV_DARMAN: 1 salesman · kunjungan 10\/15 \(67%\) · order 7 · tertagih Rp 1\.200\.000 · laporan 0\/1/);
    assert.match(p, /SPV_ZULKARNAIN: 1 salesman · kunjungan 18\/21 \(86%\)/);
    assert.match(p, /Total: kunjungan 28\/36 \(78%\) · order 14 · tertagih Rp 2\.400\.000/);
    const q = susunPesanSm("2026-12-11", "IRMAN", [b({}), b({ salesCode: "M-E", spvName: "spv_zulkarnain " })]);
    assert.match(q, /SPV_ZULKARNAIN: 2 salesman/, "huruf besar/kecil & spasi = satu tim");
});

test("bacaGrupWa: larik ber-id teks / _serialized, objek ber-kunci id; hanya @g.us; urut nama", () => {
    assert.deepEqual(bacaGrupWa([{ id: "1@g.us", name: "Tim B" }, { id: { _serialized: "2@g.us" }, subject: "Tim A" }, { id: "628@c.us", name: "Orang" }]),
        [{ id: "2@g.us", nama: "Tim A" }, { id: "1@g.us", nama: "Tim B" }]);
    assert.deepEqual(bacaGrupWa({ "3@g.us": { subject: "Tim C" } }), [{ id: "3@g.us", nama: "Tim C" }]);
    assert.deepEqual(bacaGrupWa([{ JID: "4@g.us", Name: "Tim D" }]), [{ id: "4@g.us", nama: "Tim D" }]);
    assert.deepEqual(bacaGrupWa(null), []);
});
