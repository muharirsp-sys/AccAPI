/* Uji aturan murni kunjungan susulan (Q974, Q975, Q978). Caller: npm test. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bolehBuangAntrean, langkahSudahAda, periksaSusulan, uangLangkah, type LangkahSusulan } from "./susulan";
import { waktuFoto } from "./luring";
import { sisaSaatKunjungan } from "./nota";

const KINI = new Date("2026-12-23T01:00:00Z"); // 23 Des 09.00 WITA
const K = { salesCode: "S-01", custCode: "C-01", principle: "CABANG A", date: "2026-12-22" };
const langkah = (jalur: string, body: object = {}) => ({ jalur, body, dibuatPada: "2026-12-22T08:00:00.000Z" });
const kirim = (o: object = {}) => periksaSusulan({ id: "0abc-123456", ...K, langkah: [langkah("checkin", { waktuPerangkat: "2026-12-22T08:00:00.000Z", salesCode: "S-99", photoUrl: "/api/uploads/form-kontrol/a.jpg" })], ...o }, "2026-12-23", KINI);

test("periksaSusulan: kunci per langkah ditimpa, jam ponsel jadi jam kejadian, sebab menurut tanggal", () => {
    const h = kirim();
    assert.ok("isi" in h);
    assert.equal(h.isi.langkah[0].body.salesCode, "S-01");
    assert.equal(h.isi.kejadianPada?.toISOString(), "2026-12-22T08:00:00.000Z");
    assert.equal(h.isi.sebab, "lewat_hari");
    const kini = kirim({ date: "2026-12-23" });
    assert.ok("isi" in kini && kini.isi.sebab === "ditolak" && kini.isi.kejadianPada === null, "jam ponsel hari lain tidak dipakai");
});
test("periksaSusulan: tanggal depan, terlalu lama, langkah asing, dan foto belum terunggah ditolak", () => {
    const kode = (o: object) => { const h = kirim(o); return "kode" in h ? h.kode : "sah"; };
    assert.equal(kode({ date: "2026-12-24" }), "SUSULAN_TANGGAL");
    assert.equal(kode({ date: "2026-11-01" }), "SUSULAN_TERLALU_LAMA");
    assert.equal(kode({ langkah: [] }), "INPUT_TIDAK_VALID");
    assert.equal(kode({ langkah: [langkah("hapus")] }), "INPUT_TIDAK_VALID");
    assert.equal(kode({ langkah: [langkah("checkin", { photoUrl: "luring:x" })] }), "FOTO_BELUM_TERUNGGAH");
    assert.equal(kode({ id: "x" }), "INPUT_TIDAK_VALID");
});
test("langkahSudahAda: yang tercatat tidak ditimpa; hasil tagih baru tetap diterapkan", () => {
    const ao = { status: "not_order", checkinAt: new Date(), checkoutAt: null, stokDicatatPada: null, tagihStatus: null as string | null };
    const l = (jalur: LangkahSusulan["jalur"], body = {}) => ({ jalur, body });
    assert.equal(langkahSudahAda(l("checkin"), null), false);
    assert.equal(langkahSudahAda(l("checkin"), ao), true);
    assert.equal(langkahSudahAda(l("checkout"), ao), false);
    assert.equal(langkahSudahAda(l("ao-control"), ao), true);
    assert.equal(langkahSudahAda(l("ao-control", { tagihan: { status: "tertagih", nominal: 1 } }), ao), false);
    assert.equal(langkahSudahAda(l("ao-control", { tagihan: { status: "tertagih", nominal: 1 } }), { ...ao, tagihStatus: "tertagih" }), true);
    assert.equal(langkahSudahAda(l("ao-control"), { ...ao, status: "not_visited" }), false);
});
test("antrean berisi uang atau hari lain tidak boleh dibuang Sales", () => {
    const uang = { jalur: "ao-control" as const, body: { tagihan: { status: "tertagih", nominal: 500_000 } } }, biasa = { jalur: "checkin" as const, body: {} };
    assert.equal(uangLangkah(uang), 500_000);
    assert.equal(bolehBuangAntrean([biasa], "2026-12-23", "2026-12-23"), true);
    assert.equal(bolehBuangAntrean([biasa, uang], "2026-12-23", "2026-12-23"), false);
    assert.equal(bolehBuangAntrean([biasa], "2026-12-22", "2026-12-23"), false);
});
test("sisaSaatKunjungan: pelunasan sejak hari itu dikembalikan, tidak melebihi nilai faktur", () => {
    assert.equal(sisaSaatKunjungan({ nilai: 1000, sisaKini: 0, dipostingSejak: 400, sisaForm: null }), 400);
    assert.equal(sisaSaatKunjungan({ nilai: 1000, sisaKini: 300, dipostingSejak: 0, sisaForm: 700 }), 700);
    assert.equal(sisaSaatKunjungan({ nilai: 1000, sisaKini: 900, dipostingSejak: 400, sisaForm: null }), 1000);
});
test("waktuFoto: jam ponsel kemarin sah untuk cap foto, masa depan dan terlalu lama tidak", () => {
    assert.equal(waktuFoto("2026-12-22T08:00:00.000Z", KINI)?.toISOString(), "2026-12-22T08:00:00.000Z");
    assert.equal(waktuFoto("2026-12-23T03:00:00.000Z", KINI), null);
    assert.equal(waktuFoto("2026-10-01T03:00:00.000Z", KINI), null);
});
