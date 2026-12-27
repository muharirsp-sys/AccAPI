/* Uji aturan rapat (Q764-Q773). Semua nama dan tanggal karangan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BATAS_RAPAT, IZIN_RAPAT, NOTULEN_KOSONG, TANYA_WIDGET, hitungLanjut, keadaanKeputusan, kurangTerbit, peranRapat, uraiAgenda, uraiNotulen, type DrafKeputusan, type KeputusanWaktu, type Notulen } from "./aturan.ts";

const H = "2026-12-28", ID = "11111111-1111-4111-8111-111111111111", orang = [{ id: "a", nama: "A" }, { id: "b", nama: "B" }, { id: "c", nama: "C" }];
const putusan = (x: Partial<DrafKeputusan> = {}): DrafKeputusan => ({ id: ID, isi: "Tambah stok", picId: "b", picNama: "", batas: "2027-01-10", ukuran: "", dukungan: "", evaluasi: "", ...x });
const waktu = (x: Partial<KeputusanWaktu> = {}): KeputusanWaktu => ({ status: "jalan", batas: "2027-01-10", evaluasi: null, dampak: "", ...x });

test("Q764: yang tidak diundang tidak melihat; ketua dan notulis yang menulis; izin melihat semua tidak ikut menulis", () => {
    const r = { ketuaId: "a", notulisId: "b", peserta: orang }, p = (u: string, ...izin: string[]) => { const x = peranRapat(r, u, new Set(izin)); return [x.ketua, x.notulis, x.tulis, x.lihat]; };
    assert.deepEqual([p("a"), p("b"), p("c"), p("d"), p("d", IZIN_RAPAT.semua), p("d", IZIN_RAPAT.buat)], [[true, false, true, true], [false, true, true, true], [false, false, false, true], [false, false, false, false], [false, false, false, true], [false, false, false, false]]);
});
test("Q765: agenda dirapikan, yang kembar dan yang terlalu banyak ditolak", () => {
    assert.deepEqual(uraiAgenda([{ judul: "  Stok \n kosong ", ref: "kasus:KS-1" }, { judul: " " }, "x", null]), [{ judul: "Stok kosong", ref: "kasus:KS-1" }]);
    assert.match(uraiAgenda([{ judul: "Stok" }, { judul: "STOK" }]) as string, /dua kali/); assert.match(uraiAgenda(Array.from({ length: BATAS_RAPAT.agenda + 1 }, (_, i) => ({ judul: `Butir ${i}` }))) as string, /paling banyak/); assert.deepEqual(uraiAgenda("bukan larik"), []);
});
test("Q767, Q769: isi notulen dibaca satu per satu; yang hadir hanya peserta; nama penanggung jawab tidak diambil dari kiriman", () => {
    const n = uraiNotulen({ hadir: ["a", "a", "z", 5], masalah: "Baris satu\r\n\r\n\r\n\r\nBaris   dua", beda: 7, widget: { w: "Stok telat", x: "asing" }, keputusan: [{ ...putusan(), picNama: "PALSU", ekstra: 1 }], asing: "x" }, orang) as Notulen;
    assert.deepEqual([n.hadir, n.masalah, n.beda, Object.keys(n).includes("asing")], [["a"], "Baris satu\n\nBaris dua", "", false]); assert.deepEqual(n.widget, { w: "Stok telat", i: "", d: "", g: "", e: "", t: "" }); assert.deepEqual(n.keputusan, [putusan()]);
    assert.deepEqual(uraiNotulen(null, orang), NOTULEN_KOSONG); assert.match(uraiNotulen({ keputusan: [putusan(), putusan()] }, orang) as string, /tidak dikenal/); assert.match(uraiNotulen({ keputusan: [{ isi: "x" }] }, orang) as string, /tidak dikenal/); assert.equal(Object.keys(TANYA_WIDGET).join(""), "widget");
});
test("Q769, Q770: belum bisa terbit sebelum agenda, yang hadir, dan setiap keputusan lengkap", () => {
    const n = (x: Partial<Notulen> = {}): Notulen => ({ ...NOTULEN_KOSONG, hadir: ["a"], masalah: "Stok", ...x }), agenda = [{ judul: "Stok", ref: "" }];
    assert.deepEqual(kurangTerbit(n(), agenda, H), []); assert.deepEqual(kurangTerbit(n({ keputusan: [putusan()] }), agenda, H), []); assert.equal(kurangTerbit(NOTULEN_KOSONG, [], H).length, 3);
    assert.deepEqual(kurangTerbit(n({ keputusan: [putusan(), putusan({ isi: "" }), putusan({ picId: "", batas: "2026-12-27" }), putusan({ evaluasi: "2027-01-09" })] }), agenda, H), ["Keputusan 2 belum berisi", "Keputusan 3 belum ada penanggung jawabnya", "Keputusan 3 batas waktunya kosong atau sudah lewat", "Keputusan 4 tanggal evaluasinya sebelum batas waktu"]);
    assert.deepEqual(kurangTerbit(n({ masalah: "", keputusan: [putusan({ batas: H, evaluasi: H })] }), agenda, H), [], "batas hari ini masih boleh");
});
test("Q771, Q773: keadaan keputusan dan ringkasannya; yang dibatalkan tidak dihitung, yang menunggu diperiksa belum selesai", () => {
    const k = [waktu(), waktu({ batas: "2026-12-27" }), waktu({ batas: H }), waktu({ status: "lapor", batas: "2026-12-01" }), waktu({ status: "selesai" }), waktu({ status: "selesai", evaluasi: H }), waktu({ status: "selesai", evaluasi: H, dampak: "Turun" }), waktu({ status: "selesai", evaluasi: "2026-12-29" }), waktu({ status: "batal", batas: "2026-01-01" })];
    assert.deepEqual(k.map((x) => keadaanKeputusan(x, H)), ["jalan", "terlambat", "jalan", "lapor", "selesai", "evaluasi", "selesai", "selesai", "batal"]); assert.deepEqual(hitungLanjut(k, H), { semua: 8, selesai: 4, proses: 3, terlambat: 1 });
});
