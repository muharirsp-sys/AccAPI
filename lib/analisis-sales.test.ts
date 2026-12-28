/* Uji aturan analisis Sales (P1.4). Jalankan: npx tsx --test lib/analisis-sales.test.ts */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bandingUkuran, kalimatPerubahan, nilaiFrekuensi, nilaiPromo, periksaTindakan, proyeksi, simulasi, ukuranTemuan, type Potret } from "./analisis-sales.ts";
import { jumlahKunjungan, type Bukti } from "./kpi-sales.ts";

test("perkiraan: awal bulan tidak diperkirakan, kisaran menyempit, kebutuhan per hari", () => {
    assert.equal(proyeksi(10, 100, { lewat: 0, total: 26 }, "sales"), null);
    const awal = proyeksi(100, 1000, { lewat: 6, total: 26 }, "sales")!;
    assert.deepEqual([awal.nilai, awal.rendah, awal.persenTarget, awal.sisaHari, awal.perluPerHari], [null, null, null, 20, 45]);
    const p = proyeksi(700, 1000, { lewat: 18, total: 25 }, "sales")!;
    assert.deepEqual([p.nilai, p.rendah, p.tinggi, p.persenTarget], [972, 700, 1244, 97.2]); // batas bawah tidak pernah di bawah yang sudah terjadi
    assert.ok(proyeksi(700, 1000, { lewat: 18, total: 25 }, "tim")!.tinggi! < p.tinggi!);
    // Faktur hari ini sudah melewati perkiraan sampai kemarin: perkiraannya tidak boleh di bawah yang sudah terjadi.
    const lebih = proyeksi(700, 1000, { lewat: 24, total: 25 }, "sales", undefined, 900)!; assert.deepEqual([lebih.nilai, lebih.rendah, lebih.tinggi, lebih.persenTarget, lebih.perluPerHari], [900, 900, 900, 90, 100]);
    const habis = proyeksi(900, 1000, { lewat: 25, total: 25 }, "sales")!;
    assert.deepEqual([habis.nilai, habis.rendah, habis.tinggi, habis.perluPerHari], [900, 900, 900, null]);
    assert.deepEqual([proyeksi(1200, 1000, { lewat: 20, total: 25 }, "sales")!.perluPerHari, proyeksi(100, null, { lewat: 20, total: 25 }, "sales")!.persenTarget], [0, null]);
});

test("penyebab: sebab terbesar yang searah dengan perubahannya", () => {
    const k = kalimatPerubahan({ kini: 600, lalu: 1000, sebab: [{ jenis: "toko_baru", nilai: 500 }, { jenis: "toko_berhenti", nilai: -700 }, { jenis: "harga", nilai: -200 }] });
    assert.match(k, /turun Rp 400 \(40%\).*toko belum beli lagi, Rp 700/);
    assert.match(kalimatPerubahan({ kini: 10, lalu: 0, sebab: [] }), /Bulan lalu belum ada omzet/);
    assert.match(kalimatPerubahan({ kini: 10, lalu: 10, sebab: [] }), /sama dengan bulan lalu/);
});

test("simulasi: hanya sisa bulan yang berubah, sebulan penuh dipisah", () => {
    assert.deepEqual(simulasi({ nyata: 800, akhir: 1000 }, { ao: 10, beli: 0, nilai: 0 }), { bulanIni: 1020, sebulan: 1100, tambahan: 20 });
    assert.deepEqual(simulasi({ nyata: 800, akhir: 1000 }, { ao: 0, beli: 0, nilai: 0 }), { bulanIni: 1000, sebulan: 1000, tambahan: 0 });
    assert.equal(simulasi({ nyata: 0, akhir: 1000 }, { ao: 10, beli: 10, nilai: 10 }).sebulan, 1331);
});

test("promo: dibanding barang lain, dan tidak menilai tanpa pembanding", () => {
    const a = (kini: number, lalu: number, toko = 20, tokoLalu = 20) => ({ kini, lalu, toko, tokoLalu });
    const r = nilaiPromo(a(150, 100), a(120, 100));
    assert.deepEqual([r.hasil, r.persen, r.persenLain, r.efek], ["naik", 50, 20, 25]);
    // Semua barang naik sama besar: bukan karena promo.
    assert.equal(nilaiPromo(a(150, 100), a(150, 100)).hasil, "sama");
    assert.equal(nilaiPromo(a(100, 100), a(150, 100)).hasil, "turun");
    assert.equal(nilaiPromo(a(150, 100, 20, 2), a(120, 100)).hasil, "belum");
    assert.equal(nilaiPromo(a(150, 100), a(0, 0, 0, 0)).hasil, "belum");
});

test("frekuensi: kunjungan yang tidak benar-benar bertambah tidak dinilai gagal", () => {
    const n = (kunjungan: number, nilai: number) => ({ kunjungan, beli: 1, nilai });
    assert.equal(nilaiFrekuensi(true, n(2, 100), n(4, 130)).saran, "pertahankan");
    assert.equal(nilaiFrekuensi(true, n(2, 100), n(2, 100)).saran, "pantau");
    assert.equal(nilaiFrekuensi(true, n(2, 100), n(4, 100)).saran, "kembalikan");
    assert.equal(nilaiFrekuensi(false, n(4, 100), n(2, 95)).saran, "pertahankan");
    assert.equal(nilaiFrekuensi(false, n(4, 100), n(2, 80)).saran, "pantau");
    assert.equal(nilaiFrekuensi(false, n(4, 100), n(2, 60)).saran, "kembalikan");
    assert.equal(nilaiFrekuensi(false, n(4, 0), n(2, 0)).saran, "pertahankan");
});

const BUKTI: Bukti = { konsentrasi: 0.62, tokoRepeat: 4, tokoAktif: 10, tokoTurun: 3, tokoLewatTempo: 2, tokoJks: 20, tokoJksBelumBeli: 12, kunjungan: jumlahKunjungan([]), alasanTeratas: null, retur: 5, nilaiFaktur: 100, value: 50, rataTim: 100, fakturTanpaRincian: 0 };
test("ukuran temuan: arah membaik, dan angka bulanan tidak dibandingkan lintas bulan", () => {
    assert.deepEqual(ukuranTemuan(BUKTI, "retur"), { nilai: 5, satuan: "%", baik: "turun", bulanan: true });
    assert.equal(ukuranTemuan(BUKTI, "cakupan"), null); // belum pernah check-in
    assert.equal(ukuranTemuan(BUKTI, "tidak-ada"), null);
    const p = (periode: string, kode: string, x: Partial<Bukti> = {}): Potret => ({ periode, laju: { value: null, ao: null, ec: null }, ukuran: ukuranTemuan({ ...BUKTI, ...x }, kode) });
    assert.equal(bandingUkuran(p("2026-12", "kredit"), p("2026-12", "kredit", { tokoLewatTempo: 0 })), "membaik");
    assert.equal(bandingUkuran(p("2026-12", "tim"), p("2026-12", "tim", { value: 40 })), "memburuk");
    assert.equal(bandingUkuran(p("2026-12", "jks"), p("2027-01", "jks", { tokoJksBelumBeli: 2 })), "belum_sebanding");
    assert.equal(bandingUkuran(p("2026-12", "kredit"), p("2027-01", "kredit")), "tetap");
    assert.equal(bandingUkuran(null, p("2026-12", "kredit")), "belum_sebanding");
});

test("tindakan: PIC melapor, atasan meninjau, status akhir tidak dibuka lagi", () => {
    const t = { status: "terbuka" as const, picId: "sales", dibuatOleh: "spv" }, sales = { id: "sales", atasan: false }, spv = { id: "spv", atasan: true }, sm = { id: "sm", atasan: true };
    assert.equal(periksaTindakan(t, "lapor", sales), null);
    assert.equal(periksaTindakan(t, "lapor", spv), null);
    assert.equal(periksaTindakan(t, "lapor", sm)?.kode, "FORBIDDEN");
    assert.equal(periksaTindakan({ ...t, status: "dikerjakan" }, "berhasil", sales)?.kode, "FORBIDDEN");
    assert.equal(periksaTindakan({ ...t, status: "dikerjakan" }, "berhasil", sm), null);
    assert.equal(periksaTindakan(t, "berhasil", spv)?.kode, "STATUS_BERUBAH");
    for (const s of ["selesai", "dibatalkan"] as const) for (const a of ["lapor", "berhasil", "lanjutkan", "batalkan"] as const) assert.equal(periksaTindakan({ ...t, status: s }, a, spv)?.kode, "STATUS_BERUBAH");
});
