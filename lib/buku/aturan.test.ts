import { test } from "node:test";
import assert from "node:assert/strict";
import { akhirBulan, batasSyarat, bulanGeser, bulanMasa, jenisJurnal, namaMasa, nilaiSyarat, pasangkan, tandaJurnal, uraiBarisJurnal, type BarisAkun, type Keadaan, type Pernyataan } from "./aturan.ts";

const kosong = new Set<string>();

test("nomor jurnal menentukan jenisnya; seri kas dibedakan dari daftar pembayaran dan penerimaan", () => {
    assert.deepEqual(["INV/X/1", "RSN/1", "LPB1", "PRT/1", "EXP.1", "BT.1", "IA.1", "JV1", "LB.1", "XX"].map((n) => jenisJurnal(n, null, kosong)), ["faktur", "retur", "beli", "retur_beli", "beban", "transfer", "sesuai", "tangan", "lebih", "lain"]);
    const n = "110106.2026.12.00001"; assert.equal(jenisJurnal(n, null, kosong), "terima"); assert.equal(jenisJurnal(n, new Set([n]), kosong), "terima"); assert.equal(jenisJurnal(n, kosong, new Set([n])), "bayar"); assert.equal(jenisJurnal(n, kosong, kosong), "lain");
});

test("masa bulanan, triwulan, dan tahunan", () => {
    assert.deepEqual([bulanMasa("2026-K4"), bulanMasa("2026-11"), bulanMasa("2026").length], [["2026-10", "2026-11", "2026-12"], ["2026-11"], 12]); assert.deepEqual(["2026-11", "2026-K4", "2026"].map(namaMasa), ["November 2026", "Triwulan 4 2026", "Tahun 2026"]);
    assert.equal(akhirBulan("2028-02"), "2028-02-29"); assert.equal(bulanGeser("2026-01", -1), "2025-12"); assert.equal(batasSyarat("2027-01", 28), "2027-02-28"); assert.equal(batasSyarat("2026-12", 3), "2027-01-03");
});

test("Q580, Q585: pengecualian hanya berlaku untuk masalah yang sama, dan syarat data tidak bisa dinyatakan beres", () => {
    const k = (jumlah: number | null, sidik = "a"): Keadaan => ({ jumlah, nilai: null, rinci: [], sidik }), p = (hasil: Pernyataan["hasil"], sidik = "a") => ({ hasil, sidik } as Pernyataan);
    assert.deepEqual([nilaiSyarat(k(0), null), nilaiSyarat(k(2), p("dikecualikan")), nilaiSyarat(k(2, "b"), p("dikecualikan")), nilaiSyarat(k(2), p("selesai")), nilaiSyarat(k(null), null), nilaiSyarat(k(null), p("dikecualikan"))], ["beres", "dikecualikan", "belum", "belum", "belum_terbaca", "dikecualikan"]);
    assert.deepEqual([nilaiSyarat(null, null), nilaiSyarat(null, p("selesai")), nilaiSyarat(null, p("dicabut")), nilaiSyarat(null, p("dikecualikan"))], ["belum", "beres", "belum", "dikecualikan"]);
});

test("Q566: yang berpasangan dibuang, yang tersisa disebut dari yang paling lama", () => {
    const g = (tanggal: string, nilai: number, nomor = `${tanggal}${nilai}`, kelompok?: string) => ({ tanggal, nilai, nomor, kelompok });
    assert.deepEqual(pasangkan([g("2026-12-03", -100), g("2026-12-01", 100), g("2026-12-02", 100), g("2026-12-05", 0.1 + 0.2), g("2026-12-06", -0.3)]).map((x) => x.tanggal), ["2026-12-02"]);
    assert.deepEqual(pasangkan([g("2026-12-01", 60, "a", "T"), g("2026-12-01", 40, "b", "T"), g("2026-12-01", -100, "c", "T"), g("2026-12-02", 5)]).map((x) => x.nomor), ["2026-12-025"]);
});

test("Q561, Q563: tanda jurnal menyebut alasannya", () => {
    const b = (akun: string, nilai: number, jenis = "EXPENSE"): BarisAkun => ({ akun, nama: akun, jenis, nilai }), j = (x: object = {}) => ({ tanggal: "2026-12-10", dibuat: "2026-12-10", divisi: "A", ket: "Pembebanan listrik kantor", baris: [b("600101", 10), b("600102", -10)], ...x });
    assert.deepEqual(tandaJurnal(j(), null, [], kosong), []); assert.equal(tandaJurnal(j({ ket: "-", baris: null }), null, [], kosong).length, 1);
    assert.match(tandaJurnal(j({ dibuat: "2026-12-20" }), null, [], kosong)[0], /10 hari/); assert.match(tandaJurnal(j({ dibuat: "2026-12-09" }), null, [], kosong)[0], /sesudah hari dicatat/);
    const kas = j({ baris: [b("110106", 10, "CASH_BANK"), b("110301", -10, "ACCOUNT_RECEIVABLE")] }); assert.equal(tandaJurnal(kas, null, [], kosong).length, 2); assert.equal(tandaJurnal(kas, null, [], new Set(["110106"])).length, 1);
    const lewat = (...x: BarisAkun[]) => tandaJurnal(j({ baris: x }), null, [], kosong);
    assert.deepEqual(lewat(b("600112", 500000), b("110106", -500000, "CASH_BANK")), [], "biaya kantor yang dibayar dari kas itu wajar");
    assert.deepEqual(lewat(b("210101", 6653, "ACCOUNT_PAYABLE"), b("110115", -6653, "CASH_BANK")), [], "kelebihan transfer kecil itu wajar"); assert.match(lewat(b("210101", 25000, "ACCOUNT_PAYABLE"), b("110115", -25000, "CASH_BANK"))[0], /utang/);
    assert.match(lewat(b("300001", 100, "EQUITY"), b("110101", -100, "CASH_BANK"))[0], /modal/);
    assert.match(tandaJurnal(j(), new Set(["600101"]), [], kosong)[0], /600102/); const at = { kata: "Listrik", divisi: "", akun: "600109, 600110", mulai: "2026-12-01", sampai: null };
    assert.match(tandaJurnal(j(), null, [at], kosong)[0], /600109 atau 600110/); assert.deepEqual(tandaJurnal(j(), null, [{ ...at, sampai: "2026-12-05" }, { ...at, divisi: "B" }], kosong), []);
});

test("Q562: rancangan jurnal harus seimbang dan memakai akun yang ada", () => {
    const akun = new Map([["1", "Satu"], ["2", "Dua"]]), u = (v: unknown) => uraiBarisJurnal(v, akun);
    assert.deepEqual(u([{ akun: "1", nilai: 10.1 }, { akun: "2", nilai: -10.1 }]), { baris: [{ akun: "1", nama: "Satu", nilai: 10.1 }, { akun: "2", nama: "Dua", nilai: -10.1 }], nilai: 10.1 });
    for (const x of [[{ akun: "1", nilai: 1 }], [{ akun: "1", nilai: 1 }, { akun: "3", nilai: -1 }], [{ akun: "1", nilai: 1 }, { akun: "2", nilai: -2 }], [{ akun: "1", nilai: 1 }, { akun: "1", nilai: -1 }], [{ akun: "1", nilai: 0 }, { akun: "2", nilai: 0 }], "x"]) assert.ok("error" in u(x), JSON.stringify(x));
});
