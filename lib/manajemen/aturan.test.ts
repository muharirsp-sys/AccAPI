/* Uji aturan laba, anggaran, simulasi, dan perkiraan penjualan. Semua angkanya karangan. */
import test from "node:test";
import assert from "node:assert/strict";
import { BAGI_BAWAAN, KOSONG, bagiBiaya, bisaDipakai, bulanMulai, hitungPos, kelebihan, kelompokAkun, kondisiDivisi, marginLaba, masalahDivisi, rancangBulanan, samarkan, sebabPerubahan, sebabRingkas, sebabUtama, simulasiEkspansi, simulasiHarga, sisaSampai, tambah, tercapai, totalBiaya, untung, type Ajuan, type Angka, type Sebab } from "./aturan.ts";
import { ramalBulan, ramalRinci, susunBulan } from "./ramal.ts";
import { uraiJurnal, uraiRetur } from "./cermin.ts";
import { bulanDisebut } from "../super-ai/keahlian.ts";

const a = (dpp: number, pokok: number, retur = 0, returPokok = 0, faktur = 1): Angka => ({ bruto: dpp * 1.1, dpp, pokok, retur, returPokok, faktur });
const dekat = (x: number, y: number, pesan?: string) => assert.ok(Math.abs(x - y) < 0.1, `${pesan ?? ""} ${x} ≠ ${y}`);

test("akun Accurate masuk kelompok yang benar, juga akun baru yang belum ada di daftar", () => {
    assert.deepEqual([["5101", "COGS"], ["51010101", "COGS"], ["600001", "EXPENSE"], ["600126", "EXPENSE"], ["710005", "OTHER_INCOME"], ["710001", "OTHER_INCOME"], ["720001", "OTHER_EXPENSE"], ["400001", "REVENUE"], ["120001", "FIXED_ASSET"], ["110101", "CASH_BANK"]].map(([n, j]) => kelompokAkun(n, j)),
        ["stok", "gudang", "pemasaran", "administrasi", "dukungan", "pendapatanLain", "bebanLain", "penjualan", "aset", null]);
    assert.deepEqual(["600199", "51010199", "710099", "720099", "110199", "210101"].map((n) => kelompokAkun(n, null)), ["administrasi", "gudang", "pendapatanLain", "bebanLain", null, null]);
});

test("rincian jurnal retur: penjualan kembali, diskon yang batal, dan harga pokok yang kembali ke stok", () => {
    const b = (no: string, amountType: string, primeAmount: number) => ({ glAccount: { no }, amountType, primeAmount });
    const isi = uraiJurnal({ detailJournalVoucher: [b("400002", "DEBIT", 1000), b("400003", "CREDIT", 100), b("210201", "DEBIT", 99), b("110301", "CREDIT", 999), b("110401", "DEBIT", 700), b("5101", "CREDIT", 700)] })!;
    assert.deepEqual(uraiRetur(isi), { bruto: 1000, dpp: 900, pokok: 700 });
    assert.equal(uraiJurnal({ detailJournalVoucher: [{ glAccount: { no: "5101" }, amountType: "LAIN", primeAmount: 1 }] }), null, "bentuk yang tidak dikenal tidak ditebak");
    assert.equal(uraiJurnal(null), null);
});

test("jumlah semua sebab selalu tepat sama dengan perubahan untung", () => {
    let benih = 7; const acak = () => (benih = (benih * 16807) % 2147483647) / 2147483647, rp = (maks: number) => Math.round(acak() * maks * 100) / 100;
    for (let i = 0; i < 200; i++) {
        const buat = () => new Map(["A", "B", "C", "D"].flatMap((d) => (acak() < 0.25 ? [] : [[d, acak() < 0.1 ? a(0, rp(50)) : a(rp(1e6), rp(1e6), rp(1e5), rp(8e4))] as const])));
        const x = buat(), y = buat(), bx = { gudang: rp(1e5), dukungan: -rp(1e4) }, by = { gudang: rp(1e5), administrasi: rp(1e5) }, s = sebabPerubahan(x, y, bx, by);
        if (!(tambah([...x.values()]).dpp > 0)) { assert.equal(s, null); continue; }
        dekat(s!.reduce((t, z) => t + z.nilai, 0), untung(tambah([...y.values()])) - totalBiaya(by) - untung(tambah([...x.values()])) + totalBiaya(bx), `ke-${i}`);
    }
    const s = sebabPerubahan(new Map([["A", a(100, 80)], ["B", a(100, 90)]]), new Map([["A", a(200, 160)], ["B", a(100, 90)]]))!;
    assert.deepEqual(s.map((z) => [z.kunci, z.nilai]), [["volume", 15], ["susunan", 5], ["margin", 0], ["retur", 0]]);
});

test("penyebab terbesar untung kotor: bukan biaya, dan searah dengan perubahannya", () => {
    const s = (kunci: string, nilai: number) => ({ kunci, nama: kunci, nilai, isi: [] }) as unknown as Sebab, x = [s("volume", 40), s("margin", -10), s("retur", -5), s("gudang", -900), s("administrasi", 700)];
    assert.deepEqual([sebabUtama(x, 25)?.kunci, sebabUtama(x, -25)?.kunci, sebabUtama([s("volume", 40), s("gudang", -900)], -1), sebabUtama(x, 0)], ["volume", "margin", undefined, undefined]);
    const banyak = [...x, s("susunan", 3), s("pemasaran", -2), s("dukungan", 0.4)], r = sebabRingkas(banyak);
    assert.deepEqual([r.length, r[0].kunci, r[5].nama, r.reduce((t, y) => t + y.nilai, 0)], [6, "gudang", "Lainnya", -174]); assert.equal(sebabRingkas(x).length, 5);
});

test("samaran menutup nominal dan persen di dalam kalimat, tetapi jumlah hari dan barang tetap terbaca", () => {
    for (const [t, h] of [["Retur Rp 1.250.000 dalam 28 hari", "Retur ••• dalam 28 hari"], ["Untung 7,5% dari 17 barang", "Untung ••• dari 17 barang"], ["Potong 50 ribu, lalu 1,2 miliar", "Potong •••, lalu •••"], ["Rp50rb", "•••"], ["Tidak ada angkanya", "Tidak ada angkanya"], ["Rp 5 hari", "•••"], ["Divisi 2, tahun 2026, tanggal 25/12/2026.", "Divisi 2, tahun 2026, tanggal 25/12/2026."], ["Sekitar 2500000 atau 290.000.000", "Sekitar ••• atau •••"], ["2.500 faktur, 1200 toko", "2.500 faktur, 1200 toko"], ["Bayar 500.000 toko Melati, 5 juta toko Mawar", "Bayar ••• Melati, ••• Mawar"],
        ["750k, 300K, 5M, 3 T, 40 jutaan, 500 ribuan, 500rban per toko, 12 %, 7 persen, 1,5 milyaran", "•••, •••, •••, •••, •••, •••, ••• per toko, •••, •••, •••"]]) assert.equal(samarkan(t), h);
});

test("bulan yang disebut di pertanyaan SuPer AI", () => {
    assert.deepEqual(["Jelaskan laba November 2026", "laba bulan lalu", "laba september", "laba januari", "Kenapa untung kotor turun dibanding bulan lalu?", "berapa laba"].map((t) => bulanDisebut(t, "2026-12")), ["2026-11", "2026-11", "2026-09", "2026-01", null, null]);
    // Bulan pembanding bukan bulan yang ditanyakan.
    for (const t of ["Kenapa untung kotor turun dari bulan lalu?", "kenapa untung kotor bulan ini turun dari bulan lalu", "kenapa laba lebih kecil daripada bulan lalu", "untung kotor bulan ini vs bulan lalu", "bandingkan untung kotor dengan bulan lalu", "untung bulan ini dibandingkan bulan lalu", "dibanding dengan bulan lalu, laba naik?", "laba bulan ini dibanding november", "untung turun jauh dari November 2026, kenapa", "laba lebih baik dari untung bulan lalu?", "apakah laba sama dengan bulan lalu", "selisih untung kotor dengan november", "selisih bulan lalu dengan bulan ini", "apa bedanya laba bulan lalu dengan bulan ini"]) assert.equal(bulanDisebut(t, "2026-12"), null, t);
    for (const [t, b] of [["laba november dibanding oktober", "2026-11"], ["kenapa laba november turun dari bulan oktober", "2026-11"], ["bandingkan laba oktober dengan september", "2026-10"], ["berapa laba dari bulan lalu", "2026-11"], ["dibanding oktober, kenapa laba november naik", "2026-11"], ["perbandingan laba november dengan oktober", "2026-11"], ["Bagaimana dengan laba November?", "2026-11"], ["Untung kotor bagaimana dengan bulan lalu?", "2026-11"], ["untung kotor sampai dengan November", "2026-11"], ["ada apa dengan untung bulan lalu", "2026-11"],
        ["Bagaimana dengan November?", "2026-11"], ["kalau dengan bulan lalu bagaimana", "2026-11"], ["untung November dibanding bulan ini", "2026-11"], ["bandingkan untung November dengan bulan ini", "2026-11"], ["kenapa beda, bagaimana dengan oktober", "2026-10"]]) assert.equal(bulanDisebut(t, "2026-12"), b, t);
    assert.deepEqual(["perkiraan bulan depan dibanding bulan ini", "perkiraan januari", "perkiraan bulan depan"].map((t) => bulanDisebut(t, "2026-12", "2027-01")), ["2027-01", "2027-01", "2027-01"]);
});

test("biaya kantor pusat dibagi habis, biaya divisi tidak ikut dibagi", () => {
    const d = new Map([["A", a(300, 200, 0, 0, 1)], ["B", a(100, 80, 0, 0, 3)]]), h = bagiBiaya([{ divisi: "PUSAT", kelompok: "gudang", nilai: 400 }, { divisi: "PUSAT", kelompok: "pemasaran", nilai: 400 }, { divisi: "A", kelompok: "gudang", nilai: 50 }], d, BAGI_BAWAAN);
    assert.deepEqual(h.per.get("A"), { gudang: 150, pemasaran: 300 });
    assert.deepEqual(h.per.get("B"), { gudang: 300, pemasaran: 100 });
    assert.deepEqual(bagiBiaya([{ divisi: "PUSAT", kelompok: "gudang", nilai: 400 }], d, { ...BAGI_BAWAAN, gudang: "tidak" }).sisa, { gudang: 400 });
    assert.deepEqual(bagiBiaya([{ divisi: "PUSAT", kelompok: "gudang", nilai: 9 }], new Map([["A", KOSONG]]), BAGI_BAWAAN).sisa, { gudang: 9 }, "tanpa faktur tidak ada yang bisa menanggung");
});

test("kondisi divisi: data kurang tidak pernah disebut baik, di bawah batas selalu perlu ditangani", () => {
    const J = 1e6, bahan = { kini: a(1000 * J, 900 * J), dulu: a(1000 * J, 850 * J), batas: null, rugi: { barang: 0, nilai: 0 } }, m = masalahDivisi(bahan);
    assert.deepEqual(m.map((x) => [x.jenis, x.rupiah]), [["turun", 50 * J]]);
    assert.equal(kondisiDivisi(bahan, m, true), "tangani", "turun lebih dari seperempat");
    assert.equal(kondisiDivisi(bahan, m, false), "kurang");
    assert.equal(kondisiDivisi({ ...bahan, dulu: a(1000 * J, 890 * J) }, [], true), "baik");
    const batas = { ...bahan, dulu: bahan.kini, batas: 0.12 }, n = masalahDivisi(batas);
    assert.deepEqual(n.map((x) => [x.jenis, x.rupiah]), [["margin", 20 * J]]);
    assert.equal(kondisiDivisi(batas, n, true), "tangani");
    assert.deepEqual([kondisiDivisi({ ...bahan, kini: KOSONG }, [], true), kondisiDivisi({ ...bahan, kini: KOSONG, dulu: KOSONG }, [], true)], ["tangani", "kurang"], "divisi yang berhenti berjualan perlu ditangani");
    assert.equal(masalahDivisi({ ...bahan, kini: a(1000, 900), dulu: a(1000, 100) }).length, 0, "nilai kecil tidak menjadi peringatan");
});

test("anggaran: komitmen lepas sesudah jurnalnya tercatat, dan pemindahan tidak mengubah jumlah semuanya", () => {
    const awal = Array(12).fill(100), x = (o: Partial<Ajuan>): Ajuan => ({ id: "1", anggaranId: "p", jenis: "pakai", bulan: 2, nilai: 30, keId: null, keBulan: null, status: "disetujui", ...o }), nyata = [40, 0];
    const h = hitungPos({ id: "p", awal }, [x({}), x({ status: "diajukan", nilai: 5 }), x({ status: "selesai", nilai: 999 }), x({ status: "batal", nilai: 999 }), x({ jenis: "revisi", nilai: -10 }), x({ jenis: "pindah", nilai: 20, keId: "q", keBulan: 5 })], nyata);
    assert.deepEqual([h.kini[1], h.komitmen[1], h.rencana[1], h.realisasi[0]], [70, 30, 5, 40]);
    assert.equal(sisaSampai(h, 2), 100 + 70 - 40 - 30);
    assert.deepEqual([kelebihan(h, 2, 100), kelebihan(h, 2, 130)], [0, 30]);
    assert.equal(hitungPos({ id: "q", awal }, [x({ jenis: "pindah", nilai: 20, keId: "q", keBulan: 5 })], []).kini[4], 120);
});

test("anggaran: sisa yang sudah dipakai bulan sesudahnya tidak bisa dipakai lagi dengan tanggal mundur", () => {
    const awal = [100, 100, ...Array(10).fill(0)], h = hitungPos({ id: "p", awal }, [], [0, 200]);
    assert.deepEqual([sisaSampai(h, 1), bisaDipakai(h, 1), kelebihan(h, 1, 50)], [100, 0, 50]); assert.equal(bisaDipakai(hitungPos({ id: "p", awal }, [], [0, 50]), 1), 100);
    assert.deepEqual([bulanMulai(2026), bulanMulai(2027)], [8, 0]);
});

test("rancangan anggaran menyisihkan bulan yang janggal dan menyebutnya", () => {
    const J = 1e6, b = (n: number[]) => n.map((nilai, i) => ({ bulan: `2026-0${i + 6}`, nilai }));
    assert.deepEqual(rancangBulanan(b([10 * J, 12 * J, 50 * J, 11 * J])), { nilai: 11 * J, janggal: [{ bulan: "2026-08", nilai: 50 * J }] });
    assert.deepEqual(rancangBulanan(b([10 * J, 50 * J])), { nilai: 30 * J, janggal: [] }, "dua bulan belum cukup untuk menyebut janggal");
    assert.deepEqual(rancangBulanan([]), { nilai: 0, janggal: [] });
});

test("keputusan: target retur tercapai bila turun, target untung tercapai bila naik", () => {
    assert.deepEqual([tercapai("untung", 100, 120), tercapai("retur", 0.03, 0.05), tercapai("retur", 0.05, 0.03), tercapai("margin", null, 1), tercapai("margin", 1, null)], [true, false, true, null, null]);
});

test("simulasi harga: jumlah impas mengembalikan untung semula, dan tanpa perubahan hasilnya sama", () => {
    const x = a(1000, 850, 50, 42), nol = { harga: 0, potongan: 0, jumlah: 0, beli: 0, biaya: 0 }, d = simulasiHarga(x, 20, nol);
    dekat(d.nanti.akhir, d.dulu.akhir); dekat(d.impas!, 0); dekat(d.dulu.untung, untung(x));
    const p = simulasiHarga(x, 20, { ...nol, potongan: 0.02 }), q = simulasiHarga(x, 20, { ...nol, potongan: 0.02, jumlah: p.impas! });
    assert.ok(p.nanti.untung < p.dulu.untung && p.impas! > 0); dekat(q.nanti.akhir, q.dulu.akhir);
    assert.equal(simulasiHarga(x, 0, { ...nol, harga: -0.5 }).impas, null, "tiap barang sudah rugi");
    dekat(marginLaba(x)!, untung(x) / 950);
});

test("simulasi rencana baru: modal balik setelah untungnya menutup uang yang tertanam", () => {
    const u = { penjualan: 1000, margin: 0.1, biaya: 40, investasi: 120, hariPiutang: 0, hariStok: 0, hariUtang: 0, naik: 1 }, h = simulasiEkspansi(u);
    assert.deepEqual([h.untung, h.modal, h.impas, h.balik], [60, 120, 400, 2]);
    assert.equal(simulasiEkspansi({ ...u, biaya: 200 }).balik, null);
    assert.ok(simulasiEkspansi({ ...u, hariPiutang: 30 }).balik! > 2, "piutang menahan uang");
});

test("perkiraan: penjualan yang menumpuk di akhir bulan tidak dianggap tertinggal", () => {
    const harian = ["2026-06", "2026-07", "2026-08"].flatMap((b) => Array.from({ length: 24 }, (_, i) => ({ tanggal: `${b}-${String(i + 1).padStart(2, "0")}`, nilai: i < 12 ? 100 : 300 })).concat([{ tanggal: `${b}-30`, nilai: 1 }])), b = susunBulan(harian);
    assert.deepEqual(b.map((x) => [x.hari.length, x.total]), Array(3).fill([24, 4801]), "hari yang nyaris kosong bukan hari kerja");
    const r = ramalBulan(b, 1200, 12, 24)!;
    assert.equal(r.nilai, 4800); assert.equal(r.sederhana, 2400);
    assert.ok(r.rendah < 4800 && r.rendah >= 1200 && r.tinggi > 4800);
    const n = ramalBulan(b, 600, 12, 24)!; assert.ok(n.nilai > 600 + 1800 && n.nilai < 600 + 3600, "separuh jalan: bulan ini ikut menentukan, tidak seluruhnya");
    assert.deepEqual([ramalBulan(b, 0, 0, 24)!.nilai, ramalBulan(b, 5000, 24, 24)!.nilai, ramalBulan(b, 5000, 24, 24)!.tinggi], [4801, 5000, 5000]);
    assert.equal(ramalBulan(b.slice(1), 0, 0, 24), null, "riwayat kurang tidak ditebak");
});

test("Q324: perkiraan rinci hanya untuk yang cukup sering terjual, dan ramai tidaknya awal bulan tidak dipakai untuk toko", () => {
    const lalu = Array(3).fill({ total: 4800, hari: 24, awal: 1200, akhir: 3600, potong: 12 }), kini = (berjalan: number, lewat = 12) => ({ berjalan, lewat, total: 24, totalDepan: 20 });
    for (const t of ["barang", "toko"] as const) { const r = ramalRinci(t, lalu, kini(1200), 60); assert.deepEqual([r.kini.nilai, r.depan.nilai], [4800, 4000]); assert.ok(r.kini.rendah! >= 1200 && r.kini.rendah! < 4800 && r.kini.tinggi! > 4800); }
    assert.deepEqual([ramalRinci("barang", lalu, kini(600), 60).kini.nilai, ramalRinci("toko", lalu, kini(600), 60).kini.nilai], [3525, 4200]);
    assert.deepEqual([ramalRinci("barang", lalu, kini(1200), 39).kini.nilai, ramalRinci("toko", lalu, kini(1200), 11).depan.nilai, ramalRinci("toko", lalu, kini(1200), 12).kini.nilai], [null, null, 4800]);
    assert.equal(ramalRinci("kota", [lalu[0], lalu[1], { ...lalu[2], total: 0, awal: 0, akhir: 0 }], kini(1200), 60).kini.nilai, null, "sebulan tanpa penjualan tidak ditebak");
    assert.deepEqual(ramalRinci("principal", lalu.map((b) => ({ ...b, awal: 4800, akhir: 0, potong: 24 })), kini(5000, 24), 60).kini, { nilai: 5000, rendah: 5000, tinggi: 5000 }, "bulannya habis: sama dengan yang terjual");
    assert.equal(ramalRinci("principal", lalu.map((b) => ({ ...b, awal: 0, akhir: 4800, potong: 0 })), kini(0, 0), 60).kini.nilai, 4800, "bulannya belum mulai");
});
