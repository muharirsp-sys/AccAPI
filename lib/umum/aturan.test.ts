/* Uji aturan Urusan Umum (owner Q468-Q534). Angka dan nama karangan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CEK_AWAL, SETELAN_AWAL, alurBeli, alurMinta, alurRusak, jumlahTawaran, kesiapan, lewatTarget, naikPakai, pakaiBbm, periksaBbm, periksaTawaran, prioritas, rusakBerulang, saranBeli, tempuh, tingkatSetuju, uraiCek, uraiSetelan } from "./aturan.ts";

test("persetujuan: batas belum diisi = selalu tingkat atas; yang dipecah dijumlahkan; batas mendesak hanya untuk yang mendesak", () => {
    const b = (nilai: number, serupa: number[] = [], mendesak = false) => ({ nilai, mendesak, serupa: serupa.map((n, i) => ({ nomor: `BL-${i}`, nilai: n, sebab: "pemohon" as const })) }), s = { batas: 1_000_000, batasMendesak: 2_500_000 };
    assert.deepEqual(tingkatSetuju(b(1), { batas: null, batasMendesak: null }), { atas: true, dasar: 1, batas: null });
    assert.deepEqual([tingkatSetuju(b(1_000_000), s).atas, tingkatSetuju(b(1_000_001), s).atas, tingkatSetuju(b(600_000, [500_000]), s)], [false, true, { atas: true, dasar: 1_100_000, batas: 1_000_000 }]);
    assert.equal(tingkatSetuju({ ...b(1), terbatas: true }, s).atas, true, "pemasok terbatas selalu ke penyetuju nilai besar");
    assert.deepEqual([tingkatSetuju(b(2_000_000, [], true), s).atas, tingkatSetuju(b(2_600_000, [], true), s).atas, tingkatSetuju(b(900_000, [], true), { batas: 1_000_000, batasMendesak: null }).atas], [false, true, false]);
});

test("pembelian: hanya yang berwenang di tingkatnya yang memutus, milik sendiri harus beralasan, dan yang sudah datang tidak bisa dibatalkan", () => {
    const p = { kelola: true, setuju: true, setujuAtas: false, penyusun: false, atas: false };
    assert.equal(alurBeli("menunggu", "setuju", p, ""), null); assert.match(alurBeli("menunggu", "setuju", { ...p, atas: true }, "")!, /di atas batas/); assert.equal(alurBeli("menunggu", "setuju", { ...p, atas: true, setuju: false, setujuAtas: true }, ""), null);
    assert.match(alurBeli("menunggu", "setuju", { ...p, setuju: false }, "")!, /belum diberi izin/); assert.match(alurBeli("menunggu", "setuju", { ...p, penyusun: true }, "")!, /menyusun/); assert.match(alurBeli("menunggu", "tolak", p, "")!, /alasan/);
    assert.match(alurBeli("menunggu", "datang", p, "")!, /berstatus menunggu/); assert.equal(alurBeli("disetujui", "datang", p, ""), null); assert.match(alurBeli("datang", "batal", p, "x")!, /sudah datang/);
});

test("permintaan dan laporan rusak: pemohon menutup miliknya, petugas perlu alasan untuk menutupnya sendiri", () => {
    assert.equal(alurMinta("diserahkan", "terima", { pemohon: true, kelola: false }, ""), null); assert.match(alurMinta("diserahkan", "terima", { pemohon: false, kelola: true }, "")!, /tanpa konfirmasi/); assert.match(alurMinta("diserahkan", "terima", { pemohon: false, kelola: false }, "x")!, /pemohon/);
    assert.match(alurMinta("dibeli", "batal", { pemohon: true, kelola: false }, "x")!, /sedang dibelikan/); assert.match(alurMinta("diajukan", "serah", { pemohon: true, kelola: false }, "")!, /petugas/);
    assert.equal(alurRusak("selesai", "setuju", { pelapor: true, kelola: false }, ""), null); assert.match(alurRusak("selesai", "ulang", { pelapor: true, kelola: false }, "")!, /masih rusak/); assert.match(alurRusak("ditangani", "batal", { pelapor: true, kelola: false }, "x")!, /petugas umum/); assert.equal(alurRusak("dilapor", "batal", { pelapor: true, kelola: false }, "Salah lapor"), null);
});

test("penawaran: pilihan yang bukan termurah harus beralasan, dan pemasok tidak ditulis dua kali", () => {
    const t = [{ pemasok: "Toko A", harga: 100, ket: "" }, { pemasok: "Toko B", harga: 120, ket: "" }];
    assert.deepEqual([periksaTawaran(t, 0, ""), periksaTawaran(t, 1, "Garansi lebih lama")], [null, null]); assert.match(periksaTawaran(t, 1, "")!, /termurah/); assert.match(periksaTawaran([], 0, "")!, /satu pemasok/); assert.match(periksaTawaran([t[0], { ...t[0], pemasok: "toko a" }], 0, "")!, /dua kali/); assert.match(periksaTawaran([{ ...t[0], harga: 0 }], 0, "")!, /Lengkapi/);
    // Ongkos kirim ikut menentukan yang termurah, dan jumlah penawaran minimal hanya berlaku di atas nilainya (Q486, Q487).
    const o = [{ ...t[0], ongkir: t[1].harga }, t[1]], w = { dari: t[0].harga, jumlah: 3 }; assert.equal(jumlahTawaran(o[0]), t[0].harga + t[1].harga); assert.match(periksaTawaran(o, 0, "")!, /termurah/); assert.equal(periksaTawaran(o, 1, ""), null);
    assert.equal(periksaTawaran([t[0]], 0, "", w), null); assert.match(periksaTawaran([t[1]], 0, "", w)!, /paling sedikit 3 penawaran/); assert.equal(periksaTawaran([t[1]], 0, "Hanya satu yang menjual", w), null);
});

test("barang kantor: saran beli memakai pemakaian nyata, yang sudah dipesan ikut dihitung, dan tanpa pemakaian tidak menebak", () => {
    assert.deepEqual(saranBeli({ sisa: 5, pakai: 90, hari: 90, minimum: null, dipesan: 0 }), { perHari: 1, cukup: 5, kurang: 25 }); assert.equal(saranBeli({ sisa: 5, pakai: 90, hari: 90, minimum: null, dipesan: 25 }).kurang, 0); assert.equal(saranBeli({ sisa: 20, pakai: 90, hari: 90, minimum: null, dipesan: 0 }).kurang, 0);
    assert.deepEqual(saranBeli({ sisa: 0, pakai: 0, hari: 90, minimum: null, dipesan: 0 }), { perHari: 0, cukup: null, kurang: 0 }); assert.equal(saranBeli({ sisa: 2, pakai: 0, hari: 0, minimum: 3, dipesan: 0 }).kurang, 1);
    // Baru dipakai 10 hari: rata-ratanya dari 10 hari itu, bukan dari 90.
    assert.equal(saranBeli({ sisa: 0, pakai: 20, hari: 20, minimum: null, dipesan: 0 }).perHari, 1); assert.deepEqual(saranBeli({ sisa: 3, pakai: 7, hari: 1, minimum: 4, dipesan: 0 }), { perHari: 0, cukup: null, kurang: 1 }); assert.deepEqual([naikPakai(30, 40), naikPakai(5, 0)], [50, null]);
});

test("kerusakan: bahaya didahulukan, dan hari berhenti yang bertumpuk dihitung sekali", () => {
    assert.deepEqual([prioritas({ bahaya: true, berhenti: false, cadangan: true }), prioritas({ bahaya: false, berhenti: true, cadangan: false }), prioritas({ bahaya: false, berhenti: true, cadangan: true })], ["darurat", "tinggi", "biasa"]);
    const r = [{ mulai: "2026-12-01", selesai: "2026-12-03", berhenti: true }, { mulai: "2026-12-02", selesai: "2026-12-04", berhenti: true }, { mulai: "2026-12-20", selesai: null, berhenti: false }, { mulai: "2026-01-01", selesai: "2026-01-02", berhenti: true }];
    assert.deepEqual(rusakBerulang(r, "2026-12-28"), { kali: 3, hari: 4, berulang: true }); assert.deepEqual(rusakBerulang([{ mulai: "2026-12-26", selesai: null, berhenti: true }], "2026-12-28"), { kali: 1, hari: 3, berulang: false });
    assert.deepEqual([lewatTarget({ mulai: "2026-12-20", prioritas: "tinggi", status: "ditangani" }, SETELAN_AWAL, "2026-12-28"), lewatTarget({ mulai: "2026-12-20", prioritas: "tinggi", status: "selesai" }, SETELAN_AWAL, "2026-12-28")], [5, 0]);
});

test("kendaraan: satu hal wajib yang tidak baik membuatnya tidak layak, dan ditahan sampai dinyatakan siap", () => {
    const semua = CEK_AWAL.map((b) => ({ nama: b.nama, baik: true })), ubah = (nama: string, x: object) => semua.map((b) => (b.nama === nama ? { ...b, ...x } : b));
    assert.equal((uraiCek(semua, CEK_AWAL) as { layak: boolean }).layak, true); assert.equal((uraiCek(ubah("Rem", { baik: false, ket: "Blong" }), CEK_AWAL) as { layak: boolean }).layak, false); assert.equal((uraiCek(ubah("Klakson, kaca, dan penghapus kaca", { baik: false, ket: "Klakson mati" }), CEK_AWAL) as { layak: boolean }).layak, true);
    assert.match(uraiCek(ubah("Rem", { baik: false }), CEK_AWAL) as string, /masalah pada Rem/); assert.match(uraiCek(semua.slice(1), CEK_AWAL) as string, /Rem/);
    const k = { plat: "DD 1 AA", kondisi: "baik" as const, rusak: null, cek: null }; assert.equal(kesiapan(k), null); assert.match(kesiapan({ ...k, cek: { layak: false, tanggal: "2026-12-28", masalah: "Rem" } })!, /tidak layak jalan.*Rem/); assert.match(kesiapan({ ...k, rusak: "RK-2026-001" })!, /RK-2026-001/); assert.match(kesiapan({ ...k, kondisi: "hilang" })!, /hilang/);
});

test("BBM: liter kali harga harus sama dengan bayarnya, kilometer tidak mundur, dan yang menyimpang ditandai sesudah ada pembanding", () => {
    const b = { liter: 20, harga: 6_800, total: 136_000, km: 1_000 };
    assert.equal(periksaBbm(b, 900, 1_100), null); assert.equal(periksaBbm({ ...b, liter: 14.71, total: 100_000 }, null, null), null, "pembulatan pompa"); assert.match(periksaBbm({ ...b, total: 163_000 }, null, null)!, /tidak sama/); assert.match(periksaBbm(b, 1_001, null)!, /lebih kecil/); assert.match(periksaBbm(b, null, 999)!, /lebih besar/);
    const isi = [0, 200, 400, 600, 800, 1_000, 1_080].map((km, i) => ({ id: String(i), tanggal: `2026-12-0${i + 1}`, km, liter: 20 })), r = pakaiBbm(isi);
    assert.deepEqual([r.length, r[0].perLiter, r.filter((x) => x.periksa).map((x) => x.id)], [6, 10, ["6"]]); assert.equal(pakaiBbm(isi.slice(0, 4)).some((x) => x.periksa || x.biasa !== null), false); assert.deepEqual([tempuh([5]), tempuh([10, 30, 20])], [null, 20]);
});

test("setelan: batas mendesak tidak di bawah batas biasa, dan daftar periksanya tidak boleh kosong", () => {
    const s = { ...SETELAN_AWAL, batas: 1_000_000, batasMendesak: 2_000_000, lokasi: ["Kantor", "Gudang"] };
    assert.deepEqual(uraiSetelan(s), s); assert.deepEqual((uraiSetelan({ ...s, tawar: { dari: 500_000, jumlah: 3 } }) as typeof s).tawar, { dari: 500_000, jumlah: 3 }); for (const w of [{ dari: 1 }, { jumlah: 2 }, { dari: 1, jumlah: 1 }, { dari: 1, jumlah: 7 }]) assert.match(uraiSetelan({ ...s, tawar: w }) as string, /penawaran/); assert.match(uraiSetelan({ ...s, batasMendesak: 1 }) as string, /mendesak/); assert.match(uraiSetelan({ ...s, batas: null }) as string, /batas biasa/); assert.match(uraiSetelan({ ...s, cek: [] }) as string, /1 sampai 30/); assert.match(uraiSetelan({ ...s, lokasi: ["Kantor", "kantor"] }) as string, /sama/); assert.match(uraiSetelan({ ...s, targetHari: { darurat: 0, tinggi: 3, biasa: 14 } }) as string, /Target/); assert.match(uraiSetelan({ ...s, batas: 1.5 }) as string, /bulat/);
});
