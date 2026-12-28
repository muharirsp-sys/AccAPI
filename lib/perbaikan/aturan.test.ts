import test from "node:test";
import assert from "node:assert/strict";
import { bolehLihat, hematJam, kurangNilai, langkahPerbaikan, masaSebelum, masaSesudah, membaik, mirip, perubahan, rumusHemat, sebanding, type AktorPerbaikan, type StatusPerbaikan, type Ukur } from "./aturan.ts";

const ukur = (a: number, b: number | null, x: Partial<Ukur> = {}, jumlah: [number | null, number | null] = [100, 100]): Ukur => ({ kode: "isi", nama: "Lama rekap", satuan: "menit", arah: "turun", sebelum: { nilai: a, jumlah: jumlah[0], dari: "2026-12-01", sampai: "2026-12-28", sumber: "Catatan" }, ...(b !== null && { sesudah: { nilai: b, jumlah: jumlah[1], dari: "2027-01-02", sampai: "2027-01-29", sumber: "Catatan" } }), ...x });
test("Q856: perkiraan waktu memakai 26 hari kerja dan disebut rumusnya", () => {
    assert.deepEqual([hematJam({ kali: 10, per: "hari", menit: 6 }), hematJam({ kali: 6, per: "minggu", menit: 30 }), hematJam({ kali: 1, per: "bulan", menit: 90 })], [26, 13, 1.5]);
    assert.equal(rumusHemat({ kali: 10, per: "hari", menit: 6 }), "10 kali × 26 hari kerja × 6 menit ÷ 60 = 26 jam sebulan"); assert.equal(rumusHemat({ kali: 1, per: "bulan", menit: 90 }), "1 kali × 90 menit ÷ 60 = 1,5 jam sebulan");
});
test("Q859: usulan yang mirip ditemukan; menu lain harus hampir sama", () => {
    const u = (id: string, menu: string, judul: string, masalah: string) => ({ id, menu, judul, masalah, usulan: "" }), a = u("a", "/orders", "Unggah order lambat", "Unggah berkas order Heinz lambat saat pagi");
    const rows = [u("b", "/orders", "Unggah berkas lambat", "Berkas order lambat diunggah pagi hari"), u("c", "/kasir", "Unggah berkas lambat", "Setoran selisih"), u("d", "/kasir", "Unggah order lambat", "Unggah berkas order Heinz lambat saat pagi"), a];
    assert.deepEqual(mirip(a, rows).map((x) => x.id), ["d", "b"]); assert.deepEqual(mirip(u("z", "/orders", "yang dan", "untuk"), rows), [], "kata umum saja tidak dianggap mirip");
});
test("Q861: angka sesudah dihitung mulai besoknya, minimal tujuh hari, dan harus sebanding", () => {
    assert.deepEqual(masaSebelum("2026-12-28"), { dari: "2026-11-30", sampai: "2026-12-27" }); assert.equal(masaSesudah("2026-12-20", "2026-12-27"), null); assert.deepEqual(masaSesudah("2026-12-20", "2026-12-28"), { dari: "2026-12-21", sampai: "2026-12-27" }); assert.deepEqual(masaSesudah("2026-01-01", "2026-12-28"), { dari: "2026-11-30", sampai: "2026-12-27" });
    assert.deepEqual([sebanding(ukur(10, 5)), sebanding(ukur(10, 5, {}, [100, 49])), sebanding(ukur(10, 5, {}, [100, 201])), sebanding(ukur(10, 5, {}, [null, 100])), sebanding(ukur(10, null))], [true, false, false, null, null]);
    assert.deepEqual([membaik(ukur(10, 5)), membaik(ukur(10, 12)), membaik(ukur(10, 12, { arah: "naik" })), membaik(ukur(10, null))], [true, false, true, false]); assert.deepEqual([perubahan(ukur(10, 5)), perubahan(ukur(10, 10.01)), perubahan(ukur(4, 1.5, { satuan: "persen" })), perubahan(ukur(0, 3)), perubahan(ukur(1, null))], ["Turun 50%", "Tetap", "Turun 2,5 poin persen", "Naik 3 menit", "Belum diukur"]);
});
test("Q861, Q862: terbukti hanya bila angkanya mendukung; hasil lain selalu boleh", () => {
    assert.equal(kurangNilai("terbukti", ukur(10, 5)), null); assert.match(kurangNilai("terbukti", ukur(10, null))!, /belum ada/); assert.match(kurangNilai("terbukti", ukur(10, 12))!, /tidak membaik/); assert.match(kurangNilai("terbukti", ukur(10, 5, {}, [100, 10]))!, /lebih dari dua kali/); assert.match(kurangNilai("terbukti", ukur(10, 0, {}, [100, 0]))!, /Belum ada pekerjaan/);
    for (const h of ["ulang", "kurang"] as const) assert.equal(kurangNilai(h, ukur(10, null)), null);
});
test("Q854, Q858: tindakan menurut keadaan dan orangnya", () => {
    const a = (id: string, nilai = false, semua = false): AktorPerbaikan => ({ id, nama: id, nilai, semua }), r = (status: StatusPerbaikan) => ({ status, pengusulId: "usul", picId: status === "usul" ? null : "pic" }), l = (s: StatusPerbaikan, x: AktorPerbaikan) => langkahPerbaikan(r(s), x);
    assert.deepEqual([l("usul", a("usul")), l("usul", a("nilai", true)), l("jalan", a("pic")), l("jalan", a("nilai", true)), l("jalan", a("usul")), l("terap", a("pic")), l("terap", a("nilai", true)), l("selesai", a("nilai", true)), l("usul", a("om", false, true)), l("gabung", a("nilai", true))], [["tarik", "widget"], ["putus", "widget"], ["terap", "widget"], ["atur", "terap", "widget"], ["widget"], [], ["nilai"], ["buka"], [], []]);
    assert.deepEqual([bolehLihat(r("jalan"), a("lain")), bolehLihat(r("jalan"), a("pic")), bolehLihat(r("usul"), a("usul")), bolehLihat(r("usul"), a("om", false, true))], [false, true, true, true]);
});
