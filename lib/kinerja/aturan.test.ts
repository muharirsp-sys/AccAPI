/* Tujuan: Uji aturan penilaian kinerja. Caller: npm test. Dependensi: ./aturan. Main Functions: test. Side Effects: tidak ada. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { alurNilai, bulanMasa, faktaNilai, jumlahBahan, mulaiTunggu, namaMasa, nilaiAkhir, persenBahan, rataBulan, rentangMasa, rinciBahan, selisihButir, skorButir, uraiUkuran, type ButirNilai } from "./aturan";

const butir = (x: Partial<ButirNilai>): ButirNilai => ({ id: "a", nama: "Ukuran", lingkup: "pribadi", sumber: "isian", arah: "naik", satuan: "", target: 100, bobot: 50, ket: "", nyata: 100, asli: null, dasar: "", keluar: "", catatan: "", ...x });
test("nilai ukuran: tidak lebih dari 100, tidak kurang dari 0, dan yang belum ada angkanya bukan nol", () => {
    assert.equal(skorButir(butir({ nyata: 80 })), 80);
    assert.equal(skorButir(butir({ nyata: 150 })), 100);
    assert.equal(skorButir(butir({ nyata: -20 })), 0);
    assert.equal(skorButir(butir({ nyata: null })), null);
    assert.equal(skorButir(butir({ arah: "turun", target: 2, nyata: 1 })), 100);
    assert.equal(skorButir(butir({ arah: "turun", target: 2, nyata: 4 })), 50);
    assert.equal(skorButir(butir({ arah: "turun", target: 0, nyata: 3 })), 0);
    assert.equal(skorButir(butir({ arah: "turun", target: 0, nyata: 0 })), 100);
});
test("nilai akhir dibagi bobot yang ada angkanya, dan yang dikeluarkan tidak ikut", () => {
    assert.deepEqual(nilaiAkhir([butir({ nyata: 80, bobot: 60 }), butir({ nyata: null, bobot: 40 })]), { nilai: 80, terhitung: 60 });
    assert.deepEqual(nilaiAkhir([butir({ nyata: 100, bobot: 25 }), butir({ nyata: 60, bobot: 75 })]), { nilai: 70, terhitung: 100 });
    assert.deepEqual(nilaiAkhir([butir({ nyata: 100, bobot: 25 }), butir({ nyata: 10, bobot: 75, keluar: "Gudang tutup" })]), { nilai: 100, terhitung: 25 });
    assert.deepEqual(nilaiAkhir([butir({ nyata: null })]), { nilai: null, terhitung: 0 });
});
test("susunan ukuran harus berbobot 100, bertarget, dan tidak kembar", () => {
    const u = (x: object) => ({ id: "1", nama: "Selisih kas", lingkup: "pribadi", sumber: "isian", arah: "turun", satuan: "kali", target: 0, bobot: 100, ket: "", ...x });
    assert.equal(typeof uraiUkuran([u({})]), "object");
    assert.equal(uraiUkuran([u({ bobot: 90 })]), "Jumlah bobotnya 90. Harus 100.");
    assert.equal(uraiUkuran([u({ arah: "naik" })]), "Isi target Selisih kas.");
    assert.match(uraiUkuran([u({ bobot: 50 }), u({ id: "2", bobot: 50 })]) as string, /nama yang sama/);
    assert.match(uraiUkuran([]) as string, /1 sampai 12/);
    const [p] = uraiUkuran([u({ nama: "", sumber: "penjualan", target: 100, arah: "turun", satuan: "Rp" })]) as { nama: string; arah: string; satuan: string }[];
    assert.deepEqual([p.nama, p.arah, p.satuan], ["Penjualan terhadap target", "naik", "%"]);
});
test("masa bulan, kuartal, dan tahun", () => {
    assert.deepEqual(bulanMasa("2026-K4"), ["2026-10", "2026-11", "2026-12"]);
    assert.deepEqual(rentangMasa("2028-02"), { dari: "2028-02-01", sampai: "2028-02-29" });
    assert.deepEqual(rentangMasa("2026"), { dari: "2026-01-01", sampai: "2026-12-31" });
    assert.deepEqual(["2026-12", "2026-K1", "2026"].map(namaMasa), ["Desember 2026", "Kuartal 1 2026", "Tahun 2026"]);
    assert.equal(rataBulan([{ nilai: 80 }, { nilai: null }, { nilai: 91 }]), 85.5);
    assert.equal(rataBulan([]), null);
});
test("angka dari aplikasi dijumlah dulu baru dibagi, dan asalnya tertulis", () => {
    const b = jumlahBahan([{ atas: 9, bawah: 10, luar: 1 }, undefined, { atas: 1, bawah: 10, luar: 0 }]);
    assert.equal(persenBahan(b), 50);
    assert.equal(rinciBahan("kirim_tepat", b), "10 dari 20 nota sampai sebelum batasnya. 1 nota tidak dihitung karena berangkat sesudah batasnya atau gagal diterima toko.");
    assert.equal(rinciBahan("penjualan", { atas: 1_500_000, bawah: 2_000_000, luar: 0, berjalan: true }), "Rp 1.500.000 dari target Rp 2.000.000 sampai kemarin.");
    assert.equal(persenBahan({ atas: 0, bawah: 0, luar: 3 }), null);
    assert.equal(rinciBahan("kasus_tepat", undefined), "Belum ada datanya di aplikasi.");
});
test("alur: tidak menilai diri sendiri, menunggu tanggapan 7 hari, dan keberatan dijawab dulu", () => {
    const n = { status: "dikirim" as const, nilai: 80, hasil: "Baik", dikirim: "2026-12-20", ditanggapi: false, keberatan: 0 }, penilai = { penilai: true, hrd: false, sendiri: false };
    assert.match(alurNilai(n, "selesai", penilai, "2026-12-24", "")!, /3 hari lagi/);
    assert.equal(alurNilai(n, "selesai", penilai, "2026-12-27", ""), null);
    assert.equal(alurNilai({ ...n, ditanggapi: true }, "selesai", penilai, "2026-12-21", ""), null);
    // Keberatan yang dijawab hari ke-10 memberi waktu tujuh hari lagi untuk menanggapi jawabannya.
    assert.equal(mulaiTunggu("2026-12-20", [null, "2026-12-30"]), "2026-12-30");
    assert.equal(mulaiTunggu("2026-12-20", []), "2026-12-20");
    assert.equal(mulaiTunggu(null, []), null);
    assert.match(alurNilai({ ...n, dikirim: mulaiTunggu(n.dikirim, ["2026-12-30"]) }, "selesai", penilai, "2026-12-31", "")!, /6 hari lagi/);
    assert.match(alurNilai({ ...n, ditanggapi: true, keberatan: 2 }, "selesai", penilai, "2026-12-30", "")!, /2 keberatan/);
    assert.match(alurNilai({ ...n, status: "draf" }, "kirim", { penilai: true, hrd: true, sendiri: true }, "2026-12-24", "")!, /Anda sendiri/);
    assert.match(alurNilai({ ...n, status: "draf", nilai: null }, "kirim", penilai, "2026-12-24", "")!, /Belum ada satu pun/);
    assert.match(alurNilai(n, "batal", penilai, "2026-12-24", "salah orang")!, /HRD/);
    assert.match(alurNilai({ ...n, status: "selesai" }, "batal", { ...penilai, hrd: true }, "2026-12-24", "x")!, /selesai/);
});
test("selisih ke target dalam satuannya sendiri; yang sudah tercapai nol, yang belum ada angkanya kosong", () => {
    assert.equal(selisihButir({ nyata: 82.5, target: 100, arah: "naik" }), 17.5);
    assert.equal(selisihButir({ nyata: 5, target: 2, arah: "turun" }), 3);
    assert.equal(selisihButir({ nyata: 120, target: 100, arah: "naik" }), 0);
    assert.equal(selisihButir({ nyata: null, target: 100, arah: "naik" }), null);
});
test("fakta disusun dari angkanya saja", () => {
    const f = faktaNilai([butir({ nama: "Penjualan", nyata: 60 }), butir({ nama: "Kunjungan", nyata: 100, bobot: 30 }), butir({ nama: "Kasus", nyata: null, bobot: 20 })], { masa: "2026-11", nilai: 80 });
    assert.deepEqual(f, ["Mencapai target: Kunjungan.", "Paling jauh dari target: Penjualan (60).", "Turun 5 dibanding November 2026.", "Belum ada angkanya: Kasus.", "Nilainya memakai 80 dari 100 bobot."]);
});
