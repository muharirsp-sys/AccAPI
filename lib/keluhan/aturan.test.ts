/* Aturan keluhan pelanggan (Q1080, Q777): isian, urutan status, siapa boleh melakukan apa, dan bentuk kasusnya. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DIVISI_SAH } from "../kasus/aturan.ts";
import { AKSI_KELUHAN_SAH, DIVISI_JENIS, JENIS_KELUHAN_SAH, masalahKeluhan, periksaAksi, uraiKeluhan, type AksiKeluhan, type KeluhanAksi } from "./aturan.ts";

const ID = "11111111-2222-4333-8444-555555555555", isian = { id: ID, jenis: "barang_kurang", uraian: "  Kurang dua   karton ", sumber: "telepon", notaUsulan: "", fotoUrl: "" };

test("sebelas jenis, semuanya punya bagian yang menangani", () => {
    assert.equal(JENIS_KELUHAN_SAH.length, 11);
    for (const j of JENIS_KELUHAN_SAH) assert.ok(DIVISI_SAH.includes(DIVISI_JENIS[j]), j);
});

test("isian: dirapikan, dan yang tidak lengkap ditolak", () => {
    assert.deepEqual(uraiKeluhan(isian), { isi: { ...isian, uraian: "Kurang dua karton", fotoUrl: null } });
    for (const [x, pola] of [[{ id: "bukan-uuid" }, /tidak terbaca/], [{ jenis: "toString" }, /jenis/], [{ sumber: "constructor" }, /dari mana/], [{ uraian: "kurang" }, /minimal 10/], [{ fotoUrl: "/api/uploads/form-kontrol/../x.jpg" }, /Foto/], [{ fotoUrl: "https://luar.test/a.jpg" }, /Foto/]] as const) {
        const h = uraiKeluhan({ ...isian, ...x });
        assert.match("error" in h ? h.error : "", pola, JSON.stringify(x));
    }
    assert.ok("error" in uraiKeluhan(null));
});

const k = (x: Partial<KeluhanAksi> = {}): KeluhanAksi => ({ status: "diterima", pelaporId: "sales", dokumenJenis: "faktur", dilaksanakanId: null, picId: "pic", bolehJawab: true, ...x });
const boleh = (x: Partial<KeluhanAksi>, id: string, atur = false) => AKSI_KELUHAN_SAH.filter((a: AksiKeluhan) => periksaAksi(k(x), a, { id, atur }) === null);

test("urutan: pastikan, putuskan, laksanakan, lalu jawaban toko dari orang lain", () => {
    assert.deepEqual(boleh({}, "pic"), ["pastikan", "putuskan", "catatan"]);
    assert.deepEqual(boleh({ dokumenJenis: null }, "pic"), ["pastikan", "catatan"], "belum diputuskan sebelum transaksinya dipastikan");
    assert.deepEqual(boleh({ status: "diputuskan" }, "pic"), ["pastikan", "laksanakan", "catatan"]);
    assert.deepEqual(boleh({ status: "dilaksanakan", dilaksanakanId: "pic" }, "pic"), ["catatan"], "yang melaksanakan tidak menjawab untuk toko");
    assert.deepEqual(boleh({ status: "dilaksanakan", dilaksanakanId: "bos" }, "bos", true), ["catatan"], "kepala bagian pun tidak");
    assert.deepEqual(boleh({ status: "dilaksanakan", dilaksanakanId: "pic" }, "sales"), ["konfirmasi", "catatan"]);
    assert.deepEqual(boleh({ status: "dilaksanakan", dilaksanakanId: "pic", bolehJawab: false }, "lain"), ["catatan"], "Sales lain yang tidak mengunjungi toko itu");
    for (const status of ["selesai", "dibatalkan"] as const) assert.deepEqual(boleh({ status }, "bos", true), ["catatan"]);
});

test("bukan penanggung jawab tidak memutuskan; pembatalan hanya pencatat atau kepala bagian sebelum diputuskan", () => {
    assert.deepEqual(boleh({}, "lain"), ["catatan"]);
    assert.deepEqual(boleh({}, "sales"), ["batalkan", "catatan"]);
    assert.deepEqual(boleh({ status: "diputuskan" }, "sales"), ["catatan"]);
    assert.deepEqual(boleh({ picId: null }, "bos", true), ["pastikan", "putuskan", "batalkan", "catatan"]);
    assert.match(periksaAksi(k({ picId: null }), "putuskan", { id: "x", atur: false })!.error, /Kerjakan dulu/);
});

test("satu keluhan satu kasus di bagian yang menangani", () => {
    const [m] = masalahKeluhan([{ id: ID, nomor: "KL-2026-00001", jenis: "harga_beda", toko: "TOKO A", divisi: "PRINSIPAL A", status: "diterima", uraian: "x".repeat(400), putaran: 2 }]);
    assert.deepEqual([m.kunci, m.judul, m.divisi, m.principal, m.dokumen.length], [ID, "Harga berbeda: TOKO A", "order", "PRINSIPAL A", 1]);
    assert.equal(m.dokumen[0].tautan, `/keluhan?id=${ID}`); assert.match(m.dokumen[0].rincian, /putaran 2/); assert.ok(m.dokumen[0].rincian.length < 220);
});
