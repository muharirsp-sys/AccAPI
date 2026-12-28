/* Uji bahasa Pusat Aturan (owner Q825-Q850). Yang dijaga: syarat yang bertentangan ditolak, batas masuk hitungan, data kosong tidak pernah kena, masa berlaku tepat di tepinya, dan penyusun tidak bisa mengesahkan sendiri. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bacaSyarat, berlakuPada, bertemu, contohBatas, kalimat, keadaanAturan, kurangCoba, kurangContoh, langkahAturan, penuhi, samaSyarat, ujiTanggal, type AktorAturan, type Percobaan, type Syarat } from "./aturan";

const S = (v: unknown[], o: "toko" | "barang" = "toko") => { const h = bacaSyarat(o, v); assert.ok(typeof h !== "string", String(h)); return h; };
test("syarat dirapikan, dan yang tidak masuk akal ditolak dengan sebabnya", () => {
    assert.deepEqual(S([{ kolom: "divisi", op: "salah", nilai: [" heinz", "GODREJ", "Heinz "] }]), [{ kolom: "divisi", op: "salah", nilai: ["GODREJ", "HEINZ"] }]);
    for (const [v, pesan] of [[[], /satu syarat/], [[{ kolom: "rahasia", op: "min", nilai: 1 }], /tidak dikenal/], [[{ kolom: "__proto__", op: "min", nilai: 1 }], /tidak dikenal/], [[{ kolom: "piutang", op: "salah", nilai: 1 }], /Isi angka/], [[{ kolom: "piutang", op: "min", nilai: "1" }], /Isi angka/], [[{ kolom: "divisi", op: "salah", nilai: [] }], /Pilih isi/],
        [[{ kolom: "umur", op: "min", nilai: 30 }, { kolom: "umur", op: "min", nilai: 40 }], /dua kali/], [[{ kolom: "umur", op: "min", nilai: 30 }, { kolom: "umur", op: "maks", nilai: 20 }], /bertentangan/], [[{ kolom: "umur", op: "min", nilai: 30 }, { kolom: "umur", op: "sama", nilai: 20 }], /bertentangan/],
        [[{ kolom: "divisi", op: "salah", nilai: ["A"] }, { kolom: "divisi", op: "bukan", nilai: ["a", "b"] }], /bertentangan/], [Array.from({ length: 9 }, () => ({ kolom: "umur", op: "min", nilai: 1 })), /Paling banyak 8/]] as const) assert.match(String(bacaSyarat("toko", v)), pesan);
    assert.ok(Array.isArray(bacaSyarat("toko", [{ kolom: "umur", op: "min", nilai: 30 }, { kolom: "umur", op: "maks", nilai: 30 }])));
});
test("tepat di batas ikut kena, dan data yang kosong tidak pernah kena syarat angka", () => {
    const s = S([{ kolom: "umur", op: "min", nilai: 30 }, { kolom: "divisi", op: "bukan", nilai: ["HEINZ"] }]);
    assert.equal(penuhi(s, { umur: 30, divisi: "Godrej" }), true); assert.equal(penuhi(s, { umur: 29, divisi: "Godrej" }), false); assert.equal(penuhi(s, { umur: 45, divisi: " heinz " }), false); assert.equal(penuhi(s, { umur: null, divisi: "Godrej" }), false); assert.equal(penuhi(s, { divisi: "Godrej" }), false); assert.equal(penuhi(s, { umur: 30, divisi: null }), true);
    assert.deepEqual(contohBatas("toko", s), [{ ket: "Umur nota tertua 30 hari, syarat lain terpenuhi", kena: true }, { ket: "Umur nota tertua 29 hari, syarat lain terpenuhi", kena: false }]);
    // Dua batas pada data yang sama: masing-masing diuji di tepinya sendiri.
    assert.deepEqual(contohBatas("toko", S([{ kolom: "umur", op: "min", nilai: 30 }, { kolom: "umur", op: "maks", nilai: 60 }])).map((c) => c.kena), [true, false, true, false]);
});
test("syaratnya terbaca sebagai kalimat", () => {
    const k = (v: Syarat) => kalimat("toko", v);
    assert.equal(k({ kolom: "piutang", op: "min", nilai: 5_000_000 }), "Piutang belum lunas paling sedikit Rp 5.000.000"); assert.equal(k({ kolom: "divisi", op: "salah", nilai: ["HEINZ"] }), "Divisi HEINZ");
    assert.equal(k({ kolom: "divisi", op: "salah", nilai: ["GODREJ", "HEINZ"] }), "Divisi salah satu dari GODREJ atau HEINZ"); assert.equal(k({ kolom: "kategori", op: "bukan", nilai: ["MT", "NKA"] }), "Jenis pelanggan selain MT dan NKA"); assert.equal(k({ kolom: "pakai", op: "maks", nilai: 80 }), "Batas piutang terpakai paling banyak 80%");
    assert.equal(samaSyarat(S([{ kolom: "umur", op: "min", nilai: 3 }, { kolom: "nota", op: "maks", nilai: 2 }]), S([{ kolom: "nota", op: "maks", nilai: 2 }, { kolom: "umur", op: "min", nilai: 3 }])), true);
});
test("masa berlaku: sehari sebelum, hari pertama, hari terakhir, sehari sesudah, dan bulan yang sama tahun lain", () => {
    const m = { mulai: "2028-02-01", sampai: "2028-02-29" };
    assert.deepEqual(ujiTanggal(m), [{ tanggal: "2028-01-31", berlaku: false }, { tanggal: "2028-02-01", berlaku: true }, { tanggal: "2028-02-29", berlaku: true }, { tanggal: "2028-03-01", berlaku: false }]);
    assert.equal(berlakuPada({ ...m, status: "sah" }, "2027-02-10"), false); assert.equal(berlakuPada({ ...m, status: "ajukan" }, "2028-02-10"), false); assert.equal(ujiTanggal({ mulai: "2028-02-01", sampai: null }).length, 2);
    assert.equal(bertemu(m, { mulai: "2028-02-29", sampai: null }), true); assert.equal(bertemu(m, { mulai: "2028-03-01", sampai: null }), false);
    assert.deepEqual((["2028-01-01", "2028-02-10", "2028-03-05"] as const).map((t) => keadaanAturan({ ...m, status: "sah" }, t)), ["nanti", "berlaku", "habis"]);
});
test("pengajuan ditahan selama contohnya salah, bertabrakan, atau terlalu banyak yang kena", () => {
    const c: Percobaan = { pada: "", hariIni: "2028-02-01", diperiksa: 10, kena: 3, kosong: 0, dikecualikan: 0, contoh: [], lama: null, bentrok: [], salah: [] };
    assert.deepEqual(kurangCoba(c, "tugas"), []); assert.match(kurangCoba(null, "info")[0], /belum dicoba/); assert.match(kurangCoba({ ...c, salah: ["Toko kecil"] }, "info")[0], /Toko kecil/); assert.equal(kurangCoba({ ...c, kena: 201 }, "tugas").length, 1); assert.equal(kurangCoba({ ...c, kena: 201 }, "ingat").length, 0); assert.equal(kurangCoba({ ...c, kena: 2001 }, "ingat").length, 1);
    assert.match(kurangCoba({ ...c, bentrok: [{ nomor: "AT-1", nama: "X", kena: 4, persis: false }] }, "saran")[0], /Bertabrakan dengan AT-1/); assert.match(kurangContoh([{ ket: "a", isi: {}, kena: true }]) ?? "", /tidak boleh kena/); assert.equal(kurangContoh([{ ket: "a", isi: {}, kena: true }, { ket: "b", isi: {}, kena: false }]), null);
});
test("penyusun tidak bisa mengesahkan rancangannya sendiri, dan pemilik bisa menghentikan aturannya", () => {
    const r = { status: "ajukan" as const, mulai: "2028-02-01", sampai: null, olehId: "ani", pemilikId: "budi", bolehKecuali: true }, a = (id: string, x: Partial<AktorAturan> = {}): AktorAturan => ({ id, nama: id, lihat: true, susun: true, sahkan: true, ...x });
    assert.deepEqual(langkahAturan(r, a("ani"), "2028-02-10"), ["tarik"]); assert.deepEqual(langkahAturan(r, a("citra"), "2028-02-10"), ["putus"]); assert.deepEqual(langkahAturan({ ...r, status: "sah" }, a("budi", { susun: false, sahkan: false }), "2028-02-10"), ["henti"]); assert.deepEqual(langkahAturan({ ...r, status: "sah", pemilikId: "ani", bolehKecuali: false }, a("ani", { sahkan: false }), "2028-02-10"), ["salin"], "penyusun yang juga penanggung jawab tidak bisa menghentikannya sendiri");
    assert.deepEqual(langkahAturan({ ...r, status: "sah" }, a("ani", { sahkan: false }), "2028-02-10"), ["kecuali", "salin"]); assert.deepEqual(langkahAturan({ ...r, status: "sah", sampai: "2028-02-05" }, a("ani"), "2028-02-10"), ["salin"]); assert.deepEqual(langkahAturan({ ...r, status: "draf" }, a("citra"), "2028-02-10"), []);
});
