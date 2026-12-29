/* Uji aturan murni kunjungan susulan (Q974, Q975, Q978). Caller: npm test. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bagianDiposting, bolehBuangAntrean, gabungLangkah, kurangBukti, langkahAkhir, nasibLangkah, periksaSusulan, rencanaSusulan, uangLangkah, type FakturSusulan, type LangkahSusulan } from "./susulan";
import { jamSusulan, waktuFoto } from "./luring";
import { menungguPosting } from "./nota";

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
const TIBA = new Date("2026-12-23T00:30:00Z"), jam = (h: string) => `2026-12-22T${h}:00.000Z`;
const l = (jalur: LangkahSusulan["jalur"], dibuat: string, body: Record<string, unknown> = {}): LangkahSusulan => ({ jalur, body, dibuatPada: jam(dibuat) });
const uang = (n: number) => ({ status: "tertagih", nominal: n, nota: [{ fakturId: 11, nomor: "INV/A", nominal: n }] });
test("langkahAkhir: koreksi menggantikan isian pertama, uang yang tidak dikirim ulang diwarisi, urutan tetap", () => {
    const x = langkahAkhir([l("checkin", "08:00"), l("ao-control", "08:05", { status: "not_order", tagihan: { status: "tidak_tertagih" } }), l("checkout", "08:20"), l("ao-control", "08:25", { status: "not_order", tagihan: uang(500) })]);
    assert.deepEqual(x.map((y) => [y.jalur, y.ke]), [["checkin", 0], ["ao-control", 3], ["checkout", 2]]);
    assert.equal(uangLangkah(x[1]), 500);
    const y = langkahAkhir([l("ao-control", "08:05", { status: "not_order", noOrderReasonCode: "R01", tagihan: uang(500), kondisiToko: "K" }), l("ao-control", "08:25", { status: "ordered" })]);
    assert.deepEqual([uangLangkah(y[0]), y[0].body.kondisiToko, y[0].body.noOrderReasonCode, y[0].body.status], [500, "K", undefined, "ordered"]);
});
test("nasibLangkah: lebih baru = mengganti, lebih lama = server menang, uang berbeda tidak pernah hilang diam-diam", () => {
    const ao = { status: "not_order", checkinAt: new Date(), checkoutAt: null, stokDicatatPada: new Date(jam("08:10")), updatedAt: new Date(jam("08:10")), tagihStatus: null as string | null, tagihNota: null as { fakturId: number; nominal: number }[] | null };
    const n = (x: LangkahSusulan, a: Parameters<typeof nasibLangkah>[1] = ao, tiba = TIBA) => nasibLangkah(x, a, tiba);
    assert.equal(n(l("checkin", "08:00"), null), "baru");
    assert.equal(n(l("checkin", "09:00")), "sudah_ada");
    assert.equal(n(l("checkout", "08:00")), "baru");
    assert.deepEqual([n(l("stok", "08:05")), n(l("stok", "08:15"))], ["sudah_ada", "ganti"]);
    const tawar = { ...ao, itemSuperPada: new Date(jam("08:10")) };
    assert.deepEqual([n(l("tawaran", "08:05")), n(l("tawaran", "08:05"), tawar), n(l("tawaran", "08:15"), tawar)], ["baru", "sudah_ada", "ganti"]);
    assert.equal(n(l("telepon", "08:05")), "baru", "kuncinya dari ponsel, jadi menulis ulang aman");
    assert.deepEqual([n(l("ao-control", "08:05")), n(l("ao-control", "08:15"))], ["sudah_ada", "ganti"]);
    assert.equal(n(l("ao-control", "08:05", { tagihan: uang(5) })), "uang_saja");
    assert.equal(n(l("ao-control", "08:05"), { ...ao, status: "not_visited" }), "baru");
    const bayar = { ...ao, tagihStatus: "tertagih", tagihNota: [{ fakturId: 11, nominal: 5 }] };
    assert.equal(n(l("ao-control", "08:05", { tagihan: uang(5) }), bayar), "sudah_ada");
    assert.equal(n(l("ao-control", "08:05", { tagihan: uang(9) }), bayar), "beda_uang");
    assert.equal(n(l("ao-control", "08:05", { tagihan: { status: "tidak_tertagih" } }), bayar), "beda_uang", "koreksi yang sampai belakangan tidak hilang");
    assert.equal(n(l("ao-control", "08:05", { tagihan: { status: "tidak_tertagih" } }), { ...ao, tagihStatus: "tidak_tertagih" }), "sudah_ada");
    assert.equal(n(l("ao-control", "08:15", { tagihan: uang(9) }), bayar), "ganti");
    assert.equal(n(l("ao-control", "08:15", { tagihan: uang(9) }), bayar, new Date(jam("08:09"))), "beda_uang", "jam ponsel maju dibatasi jam tiba");
    assert.equal(n({ ...l("ao-control", "08:15", { tagihan: uang(9) }), dibuatPada: "" }, bayar), "beda_uang", "jam tak terbaca bukan lebih baru");
});
test("rencanaSusulan: percobaan yang gagal tetap berlaku selama server tidak berubah; yang tersimpan tidak diulang", () => {
    const ao = { status: "not_order", checkinAt: new Date(), checkoutAt: null, updatedAt: new Date(jam("12:00")), tagihStatus: null };
    const r = (lanjut: string) => rencanaSusulan({ diterimaPada: TIBA, langkah: [l("checkin", "08:00"), l("ao-control", "08:15")],
        hasil: [{ jalur: "checkin", hasil: "tersimpan", pada: jam("08:00") }, { jalur: "ao-control", hasil: "gagal", pada: jam("08:15"), nasib: "ganti", lanjut }] }, ao);
    assert.deepEqual(r(jam("12:00")).map((x) => [x.nasib, x.selesai]), [["sudah_ada", "tersimpan"], ["ganti", undefined]]);
    assert.equal(r(jam("11:00"))[1].nasib, "sudah_ada", "server berubah sesudah percobaan");
    const k = (lanjut: string) => rencanaSusulan({ diterimaPada: TIBA, langkah: [l("ao-control", "08:15"), l("ao-control", "08:20")],
        hasil: [{ jalur: "ao-control", hasil: "tersimpan", pada: jam("08:15"), lanjut, ditulis: { pada: jam("08:15"), uang: 5 } }] }, ao)[0];
    assert.deepEqual([k(jam("12:00")).nasib, k(jam("12:00")).selesai], ["ganti", undefined], "koreksi atas tulisan baris ini sendiri");
    assert.equal(k(jam("11:00")).nasib, "sudah_ada", "server sudah diubah orang lain");
});
test("kurangBukti: foto, jam, dan lokasi check-in/check-out; akun lokasi bebas tidak ditagih lokasi", () => {
    const foto = "/api/uploads/form-kontrol/a.jpg", r = { tanggal: "2026-12-22", diterimaPada: TIBA, lokasiBebas: false };
    const k = (body: Record<string, unknown>, o = r) => kurangBukti(rencanaSusulan({ langkah: [l("checkin", "08:00", body)], hasil: null, diterimaPada: TIBA }, null), o);
    assert.deepEqual(k({ photoUrl: foto, waktuPerangkat: jam("08:00"), lat: 1, lng: 1 }), []);
    assert.deepEqual(k({ photoUrl: "", waktuPerangkat: "2026-12-25T00:00:00Z" }), ["foto check-in tidak ada", "jam check-in tidak terbaca", "lokasi check-in tidak ada"]);
    assert.deepEqual(k({ photoUrl: foto, waktuPerangkat: jam("08:00") }, { ...r, lokasiBebas: true }), []);
});
test("jamSusulan: lewat tengah malam sah, sesudah tiba atau hari lain tidak", () => {
    const j = (v: unknown, tiba = TIBA) => jamSusulan(v, "2026-12-22", tiba)?.toISOString() ?? null;
    assert.equal(j(jam("08:00")), jam("08:00"));
    assert.equal(j(jam("16:10")), jam("16:10"), "00.10 WITA keesokan harinya");
    assert.equal(j("2026-12-23T00:40:00.000Z"), null, "sesudah tiba");
    assert.equal(j("2026-12-24T00:00:00.000Z", new Date("2026-12-25T00:00:00Z")), null);
    assert.equal(j("2026-12-21T10:00:00.000Z"), null);
    assert.equal(j(undefined), null);
});
test("bagianDiposting: hanya yang dipilih SPV, paling banyak uangnya; daftar yang berubah harus dipilih ulang", () => {
    const f: FakturSusulan[] = [{ fakturId: 11, nomor: "INV/A", nominal: 300, sisa: 0, pelunasan: [{ kunci: "11|P1", nomor: "P1", tanggal: "2026-12-22", nilai: 500, cara: "" }, { kunci: "11|P2", nomor: "P2", tanggal: "2026-12-23", nilai: 100, cara: "" }] }];
    const b = (dilihat: string[], milik: string[]) => bagianDiposting(f, { dilihat, milik })?.get(11);
    assert.equal(b(["11|P1", "11|P2"], []), 0);
    assert.equal(b(["11|P2", "11|P1"], ["11|P2"]), 100);
    assert.equal(b(["11|P1", "11|P2"], ["11|P1"]), 300);
    assert.equal(b(["11|P1"], ["11|P1"]), undefined);
    assert.equal(bagianDiposting(f, null), null);
    assert.deepEqual(bagianDiposting([{ ...f[0], pelunasan: [] }], null), new Map([[11, 0]]));
});
test("menungguPosting: uang susulan yang sudah diposting tidak menunggu lagi, uang kunjungan lain tetap", () => {
    assert.equal(menungguPosting([{ nominal: 300, sisaAwal: 700, diposting: 300 }], 700), 0);
    assert.equal(menungguPosting([{ nominal: 300, sisaAwal: 900, diposting: 100 }], 900), 200);
    assert.equal(menungguPosting([{ nominal: 300, sisaAwal: 900, diposting: 100 }], 700), 0);
    assert.equal(menungguPosting([{ nominal: 300, sisaAwal: 500, diposting: 300 }, { nominal: 200, sisaAwal: 500, diposting: 200 }], 500), 0, "dua susulan sudah diposting");
    assert.equal(menungguPosting([{ nominal: 400, sisaAwal: 1000 }, { nominal: 300, sisaAwal: 700, diposting: 300 }], 700), 400, "uang kunjungan lebih awal belum diposting");
    assert.equal(menungguPosting([{ nominal: 400, sisaAwal: 1000 }, { nominal: 300, sisaAwal: 300, diposting: 300 }], 300), 0);
});
test("gabungLangkah: kiriman ulang tanpa kembar, urut jam ponsel", () => {
    const a = [l("checkin", "08:00"), l("stok", "08:05")], b = [...a, l("ao-control", "08:02")];
    assert.deepEqual(gabungLangkah(a, b).map((x) => x.jalur), ["checkin", "ao-control", "stok"]);
    assert.equal(gabungLangkah(b, b).length, 3);
});
test("antrean berisi uang atau hari lain tidak boleh dibuang Sales", () => {
    const beruang = { jalur: "ao-control" as const, body: { tagihan: { status: "tertagih", nominal: 500_000 } } }, biasa = { jalur: "checkin" as const, body: {} };
    assert.equal(uangLangkah(beruang), 500_000);
    assert.equal(bolehBuangAntrean([biasa], "2026-12-23", "2026-12-23"), true);
    assert.equal(bolehBuangAntrean([biasa, beruang], "2026-12-23", "2026-12-23"), false);
    assert.equal(bolehBuangAntrean([biasa], "2026-12-22", "2026-12-23"), false);
});
test("waktuFoto: jam ponsel kemarin sah untuk cap foto, masa depan dan terlalu lama tidak", () => {
    assert.equal(waktuFoto("2026-12-22T08:00:00.000Z", KINI)?.toISOString(), "2026-12-22T08:00:00.000Z");
    assert.equal(waktuFoto("2026-12-23T03:00:00.000Z", KINI), null);
    assert.equal(waktuFoto("2026-10-01T03:00:00.000Z", KINI), null);
});
