/* Tujuan: Uji aturan rekrutmen. Caller: npm test. Dependensi: ./aturan. Main Functions: test. Side Effects: tidak ada. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { alurButuh, alurKandidat, berikutnya, hasilRekrutmen, nilaiKandidat, uraiNilai, uraiUraian, type UkuranKandidat } from "./aturan";

const ukuran: UkuranKandidat[] = [{ id: "a", tahap: "tes", nama: "Berhitung", tanya: "" }, { id: "b", tahap: "tes", nama: "Teliti", tanya: "" }];
test("uraian jabatan lengkap dan tidak menilai hal yang sama dua kali", () => {
    assert.equal(typeof uraiUraian({ tanggung: "Menagih", syarat: "SIM C", ukuran }), "object");
    assert.match(uraiUraian({ tanggung: "Menagih", syarat: "", ukuran }) as string, /syarat/);
    assert.match(uraiUraian({ tanggung: "Menagih", syarat: "SIM C", ukuran: [ukuran[0], { ...ukuran[0], id: "c" }] }) as string, /dua kali/);
    assert.match(uraiUraian({ tanggung: "Menagih", syarat: "SIM C", ukuran: [{ ...ukuran[0], tahap: "penawaran" }] }) as string, /tahap/);
});
test("nilai tanpa dasar tertulis ditolak", () => {
    assert.match(uraiNilai([{ id: "a", nilai: 4, bukti: "" }], ukuran) as string, /dasar nilai Berhitung/);
    assert.match(uraiNilai([{ id: "a", nilai: 4, bukti: "9 dari 10 benar" }], ukuran) as string, /Teliti/);
    assert.match(uraiNilai([{ id: "a", nilai: 6, bukti: "x" }], ukuran) as string, /1 sampai 5/);
    assert.equal((uraiNilai([{ id: "a", nilai: 4, bukti: "x" }, { id: "b", nilai: 2, bukti: "y" }, { id: "lain", nilai: 5, bukti: "z" }], ukuran) as unknown[]).length, 2);
    assert.deepEqual(nilaiKandidat([{ id: "a", nama: "", nilai: 5, bukti: "" }, { id: "a", nama: "", nilai: 3, bukti: "" }, { id: "b", nama: "", nilai: 2, bukti: "" }]), { rata: 3, jumlah: 2 });
});
test("permintaan: yang menyetujui punya izin, dan permintaan sendiri perlu alasan", () => {
    const p = { pemohon: true, kelola: false, sahkan: true }, b = { status: "diajukan" as const, berjalan: 0 };
    assert.match(alurButuh(b, "setuju", p, "")!, /Anda sendiri/);
    assert.equal(alurButuh(b, "setuju", p, "Direktur berhalangan"), null);
    assert.match(alurButuh(b, "setuju", { ...p, sahkan: false }, "x")!, /izin/);
    assert.match(alurButuh({ status: "disetujui", berjalan: 2 }, "batal", p, "x")!, /2 kandidat/);
    assert.match(alurButuh({ status: "terpenuhi", berjalan: 0 }, "batal", p, "x")!, /terpenuhi/);
});
test("kandidat: tiap tahap diputus pihaknya, dan tidak dilanjutkan wajib beralasan", () => {
    const hrd = { kelola: true, sahkan: false, pemohon: false }, kepala = { kelola: false, sahkan: false, pemohon: true };
    assert.equal(berikutnya("tes"), "wawancara_hrd"); assert.equal(berikutnya("diterima"), null);
    assert.match(alurKandidat({ tahap: "tes", status: "berjalan", kurang: 1 }, "lanjut", hrd, "")!, /1 hal/);
    assert.equal(alurKandidat({ tahap: "tes", status: "berjalan", kurang: 0 }, "lanjut", hrd, ""), null);
    assert.match(alurKandidat({ tahap: "tes", status: "berjalan", kurang: 0 }, "lanjut", kepala, "")!, /HRD/);
    assert.equal(alurKandidat({ tahap: "wawancara_user", status: "berjalan", kurang: 0 }, "lanjut", kepala, ""), null);
    assert.match(alurKandidat({ tahap: "persetujuan", status: "berjalan", kurang: 0 }, "lanjut", hrd, "")!, /berwenang/);
    assert.match(alurKandidat({ tahap: "tes", status: "berjalan", kurang: 2 }, "berhenti", hrd, "kurang")!, /15 huruf/);
    assert.equal(alurKandidat({ tahap: "tes", status: "berjalan", kurang: 2 }, "berhenti", hrd, "Belum bisa menghitung kembalian"), null);
    assert.match(alurKandidat({ tahap: "penawaran", status: "berjalan", kurang: 0 }, "lanjut", hrd, "")!, /Terima sebagai karyawan/);
    assert.match(alurKandidat({ tahap: "tes", status: "mundur", kurang: 0 }, "lanjut", hrd, "")!, /mengundurkan diri/);
});
test("hasil per asal lamaran hanya jumlah", () => {
    const x = { melamar: "2026-11-05", diminta: "2026-11-01", wajib: 0, lulus: 0 };
    assert.deepEqual(hasilRekrutmen([{ ...x, asal: "Media sosial", status: "diterima", diterima: "2026-11-21", biaya: 200_000, wajib: 4, lulus: 3 }, { ...x, asal: "Media sosial", status: "berhenti", diterima: null, biaya: 100_000 }, { ...x, asal: "Datang sendiri", status: "berjalan", diterima: null, biaya: 0 }]),
        [{ asal: "Media sosial", pelamar: 2, diterima: 1, hari: 20, biaya: 300_000, perOrang: 300_000, lulus: 75 }, { asal: "Datang sendiri", pelamar: 1, diterima: 0, hari: null, biaya: 0, perOrang: null, lulus: null }]);
});
