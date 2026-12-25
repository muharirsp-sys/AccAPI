/* Uji aturan alur toko NKA (owner Q1154, Q1162): isian, pengesahan oleh orang lain, hasil urusan wajib berdokumen, pantauan listing, dan yang perlu ditindaklanjuti. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pantauListing, periksaHubungan, periksaUrusan, perluDitindak, uraiAkun, uraiTitik, uraiUrusan, urutPerlu, type RingkasAkun } from "./aturan";

const U = (n: number) => `11111111-2222-4333-8444-55555555555${n}`, HARI = "2026-12-25";
const galat = (h: object) => (h as { error?: string }).error ?? (h as { galat?: { error: string } }).galat?.error ?? "";
const status = (h: object) => (h as { galat?: { status: number } }).galat?.status;

test("isian jaringan dan titik: satu kode untuk satu titik, nama tidak kembar, gudang tidak punya pemasok", () => {
    assert.match(galat(uraiAkun({ id: U(1), nama: "ab", pjId: "x" })), /minimal 3 huruf/); assert.match(galat(uraiAkun({ id: "x", nama: "JARINGAN", pjId: "x" })), /Muat ulang/);
    assert.deepEqual(uraiAkun({ id: U(1), nama: "  jaringan  satu ", pjId: "x" }), { isi: { id: U(1), nama: "JARINGAN SATU", pjId: "x" } });
    const titik = (n: number, nama: string) => ({ id: U(n), nama, alamat: "" }), dasar = { akunId: U(9), jenis: "outlet", titik: [titik(1, "Outlet A")] };
    assert.ok("isi" in uraiTitik({ ...dasar, titik: [titik(1, "Outlet A"), titik(2, "Outlet B")], gudangId: U(8) }));
    assert.match(galat(uraiTitik({ ...dasar, titik: [titik(1, "Outlet A"), titik(2, " outlet  a ")] })), /dua kali/);
    assert.match(galat(uraiTitik({ ...dasar, kodeToko: "C-01", titik: [titik(1, "Outlet A"), titik(2, "Outlet B")] })), /Satu kode/);
    assert.match(galat(uraiTitik({ ...dasar, jenis: "gudang", gudangId: U(8) })), /hanya diisi untuk outlet/);
    for (const jenis of ["toString", "", null]) assert.match(galat(uraiTitik({ ...dasar, jenis })), /gudang pusat atau outlet/);
    assert.match(galat(uraiTitik({ ...dasar, titik: [] })), /sedikitnya satu/); assert.match(galat(uraiTitik({ ...dasar, titik: [null] })), /Muat ulang/);
});

test("hubungan diperiksa orang lain; melepas hanya pengelola", () => {
    const h = { status: "menunggu" as const, dibuatId: "a", gantiId: null }, a = { id: "a", kelola: true, sahkan: true }, b = { id: "b", kelola: false, sahkan: true };
    assert.equal(periksaHubungan(h, "sahkan", "", a)?.status, 403); assert.equal(periksaHubungan(h, "tolak", "salah toko", a)?.status, 403);
    assert.equal(periksaHubungan(h, "sahkan", "", b), null); assert.equal(periksaHubungan(h, "tolak", "", b)?.status, 400);
    assert.equal(periksaHubungan({ ...h, gantiId: b.id }, "sahkan", "", b)?.status, 403, "yang mengganti namanya juga tidak mengesahkan");
    assert.equal(periksaHubungan({ ...h, status: "sah" }, "sahkan", "", b)?.status, 409); assert.equal(periksaHubungan({ ...h, status: "sah" }, "lepas", "kode berganti", b)?.status, 403);
    assert.equal(periksaHubungan({ ...h, status: "sah" }, "lepas", "kode berganti", a), null); assert.equal(periksaHubungan({ ...h, status: "dilepas" }, "lepas", "kode berganti", a)?.status, 409);
});

test("urusan: listing butuh barang dan principal; hasil butuh dokumen; kontrak butuh tanggal berakhir", () => {
    const dasar = { id: U(1), akunId: U(9), jenis: "negosiasi", principal: "", judul: "Kenaikan harga beli", barang: [], pjId: "x", batas: HARI };
    assert.ok("isi" in uraiUrusan(dasar, HARI)); assert.match(galat(uraiUrusan({ ...dasar, batas: "2026-12-24" }, HARI)), /sudah lewat/); assert.match(galat(uraiUrusan({ ...dasar, batas: "2026-02-31" }, HARI)), /Isi batas/);
    assert.match(galat(uraiUrusan({ ...dasar, jenis: "listing", barang: ["B-1"] }, HARI)), /Pilih principal/); assert.match(galat(uraiUrusan({ ...dasar, jenis: "listing", principal: "SATU" }, HARI)), /sedikitnya satu barang/);
    assert.match(galat(uraiUrusan({ ...dasar, barang: ["B-1"] }, HARI)), /hanya diisi untuk urusan listing/);
    const u = { status: "dikerjakan" as const, jenis: "kontrak" as const, batas: "2026-12-20" }, setujui = { dokumen: "PKS-01", tanggal: HARI, berlakuSampai: "2027-12-31" };
    assert.match(galat(periksaUrusan(u, "setujui", { ...setujui, dokumen: "" }, HARI)), /dokumennya/); assert.match(galat(periksaUrusan(u, "setujui", { ...setujui, berlakuSampai: "" }, HARI)), /berakhir kontraknya/);
    assert.match(galat(periksaUrusan(u, "setujui", { ...setujui, tanggal: "2026-12-26" }, HARI)), /belum terjadi/); assert.match(galat(periksaUrusan(u, "setujui", { ...setujui, berlakuSampai: HARI }, HARI)), /sesudah tanggal disetujui/);
    assert.deepEqual(periksaUrusan(u, "setujui", setujui, HARI), { ubah: { status: "disetujui", catatan: "", dokumen: "PKS-01", putusTanggal: HARI, berlakuSampai: "2027-12-31" } });
    assert.ok("ubah" in periksaUrusan({ ...u, jenis: "listing" }, "setujui", { ...setujui, berlakuSampai: "" }, HARI));
    // Batas yang sudah lewat boleh dibiarkan saat menulis perkembangan, tetapi tidak boleh diganti ke tanggal lewat yang lain.
    assert.ok("ubah" in periksaUrusan(u, "catat", { catatan: "Sudah dihubungi", batas: u.batas, pjId: "x", status: "menunggu" }, HARI)); assert.match(galat(periksaUrusan(u, "catat", { catatan: "Sudah dihubungi", batas: "2026-12-21", pjId: "x" }, HARI)), /sudah lewat/);
    assert.equal(status(periksaUrusan({ ...u, status: "disetujui" }, "catat", { catatan: "Sudah dihubungi", batas: HARI, pjId: "x" }, HARI)), 409); assert.equal(status(periksaUrusan(u, "buka", { catatan: "Salah catat", batas: HARI, pjId: "x" }, HARI)), 409);
    assert.deepEqual(periksaUrusan({ ...u, status: "disetujui" }, "buka", { catatan: "Salah catat", batas: HARI, pjId: "x" }, HARI), { ubah: { status: "dikerjakan", catatan: "Salah catat", batas: HARI, pjId: "x", putusTanggal: null, dokumen: "", berlakuSampai: null } });
    assert.match(galat(periksaUrusan(u, "tolak", { catatan: " " }, HARI)), /alasannya/);
});

test("listing dipantau 30, 60, dan 90 hari; pembelian di tanggal yang sama dihitung sekali", () => {
    const p = (beli: string[], kini = HARI) => pantauListing("2026-09-01", beli, kini).label;
    assert.equal(p([], "2026-09-20"), "Belum dibeli"); assert.equal(pantauListing("2026-09-01", [], "2026-10-15").tone, "neg"); assert.equal(pantauListing("2026-09-01", [], "2026-10-01").tone, "warn");
    assert.equal(p(["2026-08-30"], "2026-09-20"), "Belum dibeli", "pembelian sebelum disetujui tidak dihitung");
    assert.equal(p(["2026-09-10", "2026-09-10"], "2026-09-20"), "Menunggu pembelian ulang"); assert.equal(p(["2026-09-10"], "2026-12-09"), "Menunggu pembelian ulang"); assert.equal(p(["2026-09-10"], "2026-12-10"), "Tidak dibeli lagi dalam 90 hari");
    for (const [t, n] of [["2026-10-10", 30], ["2026-10-11", 60], ["2026-11-09", 60], ["2026-11-10", 90], ["2026-12-09", 90]] as const) assert.equal(p([t, "2026-09-10"]), `Dibeli lagi dalam ${n} hari`, t);
    assert.equal(p(["2026-09-10", "2026-12-10"]), "Tidak dibeli lagi dalam 90 hari");
});

test("yang merah didahulukan; jaringan tanpa masalah tidak menampilkan apa pun", () => {
    const nol: RingkasAkun = { outlet: 5, gudang: 1, belumCek: 0, temuan: 0, urusan: 2, urusanLewat: 0, kontrakHabis: 0, hubunganMenunggu: 0, tanpaFaktur: 0, listingBelum: 0 };
    assert.deepEqual(perluDitindak(nol), []); assert.equal(urutPerlu(nol), 0);
    assert.ok(urutPerlu({ ...nol, temuan: 1 }) > urutPerlu({ ...nol, belumCek: 5, kontrakHabis: 1, hubunganMenunggu: 3, tanpaFaktur: 1, listingBelum: 1 }));
    assert.deepEqual(perluDitindak({ ...nol, belumCek: 2, temuan: 1 }).map((x) => x.teks), ["1 temuan outlet belum beres", "2 outlet belum dicek 30 hari terakhir"]);
});
