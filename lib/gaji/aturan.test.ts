/* Uji aturan murni Gaji: nilai yang berlaku, tiap cara hitung, pemeriksaan sebelum disahkan, perbandingan, pembagian insentif, dan simulasi. Semua angka di sini karangan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LANGKAH, andaikan, aturanPada, bagiHak, bandingkan, bedaSlip, bolehLangkah, hitungOrang, jamTerhitung, lemburPerHari, nilaiPada, periksaOrang, pinjamanJalan, salahAturan, statusHak, statusPeriode, tertahan, type Aturan, type Cara, type DataPeriksa, type Golongan, type HariGaji, type KomponenPakai, type Masukan, type NilaiKomponen } from "./aturan.ts";

const O = { karyawanId: "a", bagianId: "b1", jabatanId: "j1" };
let urut = 0;
const nilai = (komponenId: string, n: number | null, x: Partial<NilaiKomponen> = {}): NilaiKomponen => ({ id: `n${++urut}`, komponenId, lingkup: "semua", lingkupId: null, nilai: n, pokok: null, pinjaman: null, mulai: "2030-01-01", selesai: null, urut, ...x });
const kom = (id: string, golongan: Golongan, cara: Cara, aturan: Aturan = {}, u = ++urut): KomponenPakai => ({ id, nama: id, golongan, urut: u, versi: { komponenId: id, cara, aturan, mulai: "2030-01-01", urut: 1 } });
/** Sepuluh hari kerja mulai 2030-03-01. */
const hari = (ubah: (i: number) => Partial<HariGaji> = () => ({})): HariGaji[] => Array.from({ length: 10 }, (_, i) => ({ ...O, tanggal: `2030-03-${String(i + 1).padStart(2, "0")}`, kerja: true, aktif: true, status: "hadir", telat: 0, ...ubah(i) }));
const masuk = (x: Partial<Masukan> = {}): Masukan => ({ hari: hari(), lembur: [], isian: new Map(), angsur: new Map(), hak: [], koreksi: [], ...x });
const hitung = (k: KomponenPakai[], n: NilaiKomponen[], x: Partial<Masukan> = {}) => hitungOrang(k, n, masuk(x)), satu = (k: KomponenPakai, n: NilaiKomponen[], x: Partial<Masukan> = {}) => hitung([k], n, x).baris[0]?.nilai ?? 0;

test("nilai satu orang mengalahkan jabatan, bagian, lalu semua; yang dihentikan kembali ke nilai umum", () => {
    const n = [nilai("g", 1), nilai("g", 2, { lingkup: "bagian", lingkupId: "b1" }), nilai("g", 3, { lingkup: "jabatan", lingkupId: "j1" }), nilai("g", 4, { lingkup: "orang", lingkupId: "a", mulai: "2030-02-01" }), nilai("g", 5, { lingkup: "orang", lingkupId: "lain" })];
    assert.equal(nilaiPada(n, "g", O, "2030-01-15")?.nilai, 3);
    assert.equal(nilaiPada(n, "g", O, "2030-02-15")?.nilai, 4);
    assert.equal(nilaiPada([...n, nilai("g", null, { lingkup: "orang", lingkupId: "a", mulai: "2030-03-01" })], "g", O, "2030-03-02")?.nilai, 3);
    // Pembetulan untuk masa lalu tidak menimpa nilai yang mulai sesudahnya.
    assert.equal(nilaiPada([nilai("g", 10, { mulai: "2030-03-01" }), nilai("g", 9, { mulai: "2030-01-01" })], "g", O, "2030-03-05")?.nilai, 10);
    assert.equal(nilaiPada([nilai("g", 1), nilai("g", 8, { mulai: "2030-02-01", selesai: "2030-02-28" })], "g", O, "2030-03-01")?.nilai, 1);
    assert.equal(nilaiPada(n, "x", O, "2030-03-01"), null);
});
test("aturan yang mulai sesudah absensi ditutup tidak menghitung gajian itu", () => {
    const v = [{ komponenId: "g", cara: "tetap" as const, aturan: {}, mulai: "2030-01-01", urut: 1 }, { komponenId: "g", cara: "hari" as const, aturan: {}, mulai: "2030-04-01", urut: 2 }];
    assert.equal(aturanPada(v, "g", "2030-03-31")?.cara, "tetap"); assert.equal(aturanPada(v, "g", "2030-04-01")?.cara, "hari"); assert.equal(aturanPada(v, "g", "2029-12-31"), null);
});
test("nilai tetap: utuh, dibagi hari kerja, dan berubah di tengah periode", () => {
    const g = kom("Gaji pokok", "hasil", "tetap"), bagi = kom("Gaji pokok", "hasil", "tetap", { bagi: true }), n = [nilai("Gaji pokok", 1_000_001)];
    assert.equal(satu(g, n, { hari: hari((i) => ({ aktif: i >= 5 })) }), 1_000_001);
    assert.equal(satu(bagi, n), 1_000_001);
    assert.equal(satu(bagi, n, { hari: hari((i) => ({ aktif: i >= 6 })) }), 400_000);
    assert.equal(satu(bagi, [nilai("Gaji pokok", 1_000_000), nilai("Gaji pokok", 2_000_000, { mulai: "2030-03-06" })]), 1_500_000);
    // Hari libur bukan pembagi.
    assert.equal(satu(bagi, n, { hari: hari((i) => ({ kerja: i < 5, aktif: i < 5 })) }), 1_000_001);
});
test("per hari, per menit terlambat, dan nilai yang berubah di tengah periode", () => {
    const makan = kom("Makan", "hasil", "hari", { hari: ["hadir", "telat"] }), h = hari((i) => ({ status: i === 0 ? "sakit" : i === 1 ? "telat" : "hadir", telat: i === 1 ? 12 : 0 }));
    assert.equal(satu(makan, [nilai("Makan", 20_000)], { hari: h }), 180_000);
    assert.equal(satu(makan, [nilai("Makan", 20_000), nilai("Makan", 25_000, { mulai: "2030-03-06" })]), 5 * 20_000 + 5 * 25_000);
    assert.equal(satu(kom("Telat", "potong", "telat"), [nilai("Telat", 1_000)], { hari: h }), 12_000);
    assert.equal(satu(kom("Mangkir", "potong", "hari", { hari: ["belum"] }), [nilai("Mangkir", 50_000)], { hari: hari((i) => ({ status: i > 7 ? "belum" : "hadir" })) }), 100_000);
});
test("lembur dari tarif atau dari komponen tetap, dengan jam berjenjang per hari", () => {
    const kali = [{ sampai: 1, kali: 1.5 }, { sampai: null, kali: 2 }];
    assert.equal(jamTerhitung(180, kali), 5.5); assert.equal(jamTerhitung(30, kali), 0.75); assert.equal(jamTerhitung(90, undefined), 1.5);
    const lembur = [{ tanggal: "2030-03-01", menit: 180 }, { tanggal: "2030-03-02", menit: 60 }], g = kom("Gaji", "hasil", "tetap", { bagi: true }), l = kom("Lembur", "hasil", "lembur", { dari: ["Gaji"], pembagi: 100, kali });
    // Upah per jam memakai gaji sebulan utuh walau orangnya baru masuk di tengah periode.
    const r = hitung([l, g], [nilai("Gaji", 1_000_000)], { lembur, hari: hari((i) => ({ aktif: i >= 5 })) });
    assert.equal(r.baris.find((b) => b.nama === "Lembur")?.nilai, 70_000); assert.equal(r.baris.find((b) => b.nama === "Gaji")?.nilai, 500_000);
    assert.equal(satu(kom("Lembur", "hasil", "lembur"), [nilai("Lembur", 15_000)], { lembur }), 60_000);
    assert.match(hitung([kom("Lembur", "hasil", "lembur")], [], { lembur }).kurang[0].sebab, /upah per jamnya belum diisi/);
});
test("lembur sehari: jam yang tumpang tindih dihitung sekali, dan yang lewat tengah malam tetap utuh", () => {
    const j = (mulai: string, selesai: string, tanggal = "2030-03-01") => ({ tanggal, mulai, selesai }), menitLembur = (l: ReturnType<typeof j>[]) => lemburPerHari(l).reduce((s, x) => s + x.menit, 0);
    assert.equal(menitLembur([j("17:00", "18:00"), j("18:00", "19:00")]), menitLembur([j("17:00", "19:00")])); assert.equal(menitLembur([j("17:00", "19:00"), j("18:00", "20:00")]), 180); assert.equal(menitLembur([j("17:00", "18:00"), j("20:00", "21:00")]), 120); assert.equal(menitLembur([j("22:00", "01:00")]), 180); assert.equal(menitLembur([]), 0);
    assert.deepEqual(lemburPerHari([j("22:00", "02:00"), j("00:00", "03:00", "2030-03-02"), j("17:00", "18:00", "2030-03-02")]), [{ tanggal: "2030-03-01", menit: 240 }, { tanggal: "2030-03-02", menit: 120 }]);
});
test("pinjaman yang masih berjalan dilihat pada tanggal nilai barunya mulai", () => {
    let u = 0; const n = (id: string | null, mulai: string, x: object = {}) => ({ id, mulai, selesai: null, urut: ++u, nilai: id ? 400 : null, pokok: id ? 1200 : null, terpotong: id === "lunas" ? 1200 : id ? 400 : 0, ...x }), cari = (rows: ReturnType<typeof n>[], t: string) => pinjamanJalan(rows, t)?.id ?? null;
    const henti = [n("a", "2030-01-01"), n(null, "2030-04-01")];
    assert.equal(cari(henti, "2030-02-01"), "a", "baru berhenti nanti, jadi masih pinjaman yang sama"); assert.equal(cari(henti, "2030-04-02"), null, "sudah berhenti"); assert.equal(cari(henti, "2030-04-01"), "a", "menggantikan penghentiannya"); assert.equal(cari([...henti, n("b", "2030-05-01")], "2030-06-01"), "b"); assert.equal(cari([...henti, n("b", "2030-05-01")], "2030-03-01"), "a");
    assert.equal(cari([n("a", "2030-02-01")], "2030-01-01"), "a", "mulainya dimajukan"); assert.equal(cari([n("a", "2030-01-01", { selesai: "2030-02-28" })], "2030-03-01"), "a"); assert.equal(cari([n("a", "2030-01-01"), n(null, "2030-02-01", { selesai: "2030-02-28" })], "2030-03-01"), "a", "berhenti sebulan lalu berlanjut"); assert.equal(cari([n("lunas", "2030-01-01")], "2030-02-01"), null);
    assert.equal(cari([n("lunas", "2030-01-01"), n("b", "2030-05-01")], "2030-04-01"), "b", "yang lama lunas, yang baru dimajukan"); assert.equal(cari([n("a", "2030-01-01"), n(null, "2030-02-01"), n("b", "2030-05-01")], "2030-04-01"), "b"); assert.equal(cari([n("a", "2030-01-01"), n(null, "2030-02-01", { selesai: "2030-03-31" })], "2030-02-15"), "a", "berhenti sementara");
    assert.equal(cari([n("lunas", "2030-01-01"), n("b", "2030-02-01", { selesai: "2030-02-28" })], "2030-03-01"), "b", "yang lama lunas, cicilan yang baru sudah lewat tanggal sampainya"); assert.equal(cari([n("lunas", "2030-01-01"), n(null, "2030-04-01"), n("b", "2030-05-01")], "2030-03-01"), "b", "penghentian yang belum berlaku tidak memisahkan"); assert.equal(cari([], "2030-01-01"), null);
});
test("persen dari komponen lain dengan batas atas, angsuran berhenti saat lunas, isian wajib", () => {
    const g = kom("Gaji", "hasil", "tetap"), iuran = kom("Iuran", "potong", "persen", { dari: ["Gaji"], batas: 800_000 }), bebanK = kom("Iuran perusahaan", "beban", "persen", { dari: ["Gaji"] }), n = [nilai("Gaji", 1_000_000), nilai("Iuran", 1), nilai("Iuran perusahaan", 3.7)];
    const r = hitung([iuran, bebanK, g], n);
    assert.deepEqual([r.hasil, r.potong, r.beban, r.bersih], [1_000_000, 8_000, 37_000, 992_000]);
    assert.match(r.baris.find((b) => b.nama === "Iuran")!.dasar, /batas atasnya/);
    const a = kom("Kasbon", "potong", "angsuran"), kas = nilai("Kasbon", 300_000, { lingkup: "orang", lingkupId: "a", pokok: 1_000_000, pinjaman: "p1" });
    assert.equal(satu(a, [kas], { angsur: new Map([["p1", 900_000]]) }), 100_000); assert.equal(satu(a, [kas], { angsur: new Map([["p1", 1_000_000]]) }), 0); assert.equal(satu(a, [kas]), 300_000);
    // Angsurannya diganti di tengah jalan: tetap satu pinjaman, jadi yang sudah terpotong tetap dihitung.
    assert.equal(satu(a, [kas, { ...kas, id: "baru", nilai: 500_000, mulai: "2030-02-01", urut: kas.urut + 1 }], { angsur: new Map([["p1", 900_000]]) }), 100_000);
    assert.equal(hitung([kom("Bonus", "hasil", "isian", { wajib: true })], []).kurang.length, 1); assert.equal(hitung([kom("Bonus", "hasil", "isian")], []).kurang.length, 0); assert.deepEqual(["j1", "lain"].map((j) => hitung([kom("Bonus", "hasil", "isian", { wajib: true, jabatan: [j] })], []).kurang.length), [1, 0]);
    assert.equal(satu(kom("Bonus", "hasil", "isian"), [], { isian: new Map([["Bonus", 75_000]]) }), 75_000);
});
test("insentif: rincian per principal tidak dilebur, PPh jadi potongan, dan yang sudah keluar tetap menerima haknya", () => {
    const k = [kom("Gaji", "hasil", "tetap"), kom("Insentif", "hasil", "insentif")], hak = [{ id: "1", nama: "PRINCIPAL A", bulan: "Februari 2030", nilai: 450_000, pph: 11_250 }, { id: "2", nama: "PRINCIPAL B", bulan: "Februari 2030", nilai: 375_000, pph: 9_375 }];
    const r = hitung(k, [nilai("Gaji", 1_000_000)], { hak });
    assert.equal(r.baris.find((b) => b.nama === "Insentif")?.rinci?.length, 2); assert.equal(r.hasil, 1_825_000); assert.equal(r.potong, 20_625); assert.equal(r.bersih, 1_804_375);
    const keluar = hitung(k, [nilai("Gaji", 1_000_000)], { hak, hari: hari(() => ({ aktif: false, status: null })) });
    assert.equal(keluar.hasil, 825_000);
});
test("koreksi masuk sebagai baris sendiri dan menyebut asalnya", () => {
    const r = hitung([kom("Gaji", "hasil", "tetap")], [nilai("Gaji", 1_000_000)], { koreksi: [{ id: "1", nama: "Kurang bayar", nilai: 50_000, asal: "Januari 2030", alasan: "Lembur tertinggal" }, { id: "2", nama: "Lebih bayar", nilai: -20_000, asal: "", alasan: "Salah hitung" }] });
    assert.equal(r.bersih, 1_030_000); assert.equal(r.baris.at(-1)?.golongan, "potong"); assert.match(r.baris.find((b) => b.nama === "Kurang bayar")!.dasar, /Koreksi Januari 2030\. Lembur tertinggal/);
});
test("pemeriksaan: yang menahan dan yang cukup dijelaskan", () => {
    const g = kom("Gaji", "hasil", "tetap"), hasil = hitung([g], [nilai("Gaji", 1_000_000)]), dasar: DataPeriksa = { hasil, lalu: null, belumSelesai: "", rekening: "123", keluar: null, ganda: [], insentifLunas: [], lemburMenunggu: 0, usulMenunggu: 0, tanpaJadwal: false, absenKosong: 0, luarJabatan: [], tetapPenuh: ["Gaji"] };
    const jenis = (x: Partial<DataPeriksa>) => periksaOrang({ ...dasar, ...x }).map((m) => m.jenis);
    assert.deepEqual(jenis({}), []);
    assert.deepEqual(jenis({ rekening: "" }), ["tanpaRekening"]); assert.deepEqual(jenis({ keluar: "2030-03-05" }), ["keluar"]); assert.deepEqual(jenis({ keluar: "2030-03-05", tetapPenuh: [] }), []);
    const lalu = (bersih: number, rekening = "123") => ({ bersih, rekening, nama: "Februari 2030", baris: [{ komponenId: "Gaji", nama: "Gaji", golongan: "hasil" as const, cara: "tetap" as const, nilai: bersih, dasar: "" }] });
    assert.deepEqual(jenis({ lalu: lalu(800_000) }), ["berubah"]); assert.deepEqual(jenis({ lalu: lalu(900_000) }), []); assert.deepEqual(jenis({ lalu: lalu(1_000_000, "999") }), ["rekening"]);
    assert.match(periksaOrang({ ...dasar, lalu: lalu(500_000) })[0].rinci, /Naik 100% dari Februari 2030: Gaji naik Rp 500\.000/);
    assert.equal(tertahan(periksaOrang({ ...dasar, belumSelesai: "Februari 2030" })), true); assert.equal(tertahan(periksaOrang({ ...dasar, rekening: "", ganda: ["x"], lemburMenunggu: 1 })), false);
    const minus = hitung([g, kom("Potong", "potong", "tetap")], [nilai("Gaji", 1), nilai("Potong", 2)]);
    assert.deepEqual(jenis({ hasil: minus }), ["minus"]); assert.deepEqual(jenis({ hasil: hitung([], []) }), ["kosong"]);
});
test("perbandingan dengan hitungan perusahaan dan dengan bulan lalu", () => {
    const g = hitung([kom("Gaji", "hasil", "tetap"), kom("Iuran", "potong", "tetap")], [nilai("Gaji", 1_000_000), nilai("Iuran", 10_000)]);
    assert.deepEqual(bandingkan(g.baris, g.bersih, { isi: { GAJI: 1_000_000, Iuran: 10_001 }, total: 990_000 }), []);
    assert.deepEqual(bandingkan(g.baris, g.bersih, { isi: { Gaji: 1_000_000, Bonus: 5_000 }, total: 995_000 }).map((x) => [x.nama, x.beda]), [["Bonus", -5_000], ["Yang diterima", -5_000]]);
    assert.deepEqual(bedaSlip(g.baris, [{ ...g.baris[0], nilai: 900_000 }]).map((x) => [x.nama, x.beda]), [["Gaji", 100_000], ["Iuran", -10_000]]);
});
test("pembagian insentif selalu berjumlah tepat sama dengan haknya", () => {
    assert.deepEqual(bagiHak(1_000_000, [15, 11]), [576_924, 423_076]); assert.deepEqual(bagiHak(100, [1, 1, 1]), [34, 33, 33]); assert.deepEqual(bagiHak(100, [0, 5]), [0, 100]); assert.equal(bagiHak(100, [0, 0]), null);
});
test("status hak insentif: yang berubah sesudah dibayar perlu koreksi, bukan dipotong", () => {
    const d = { nilai: 500_000, berjalan: false, lengkap: true, dukungan: false, lunas: null, hak: null, selesai: null }, s = (x: Partial<typeof d> | { hak: { bruto: number; dibayar: boolean; siap: boolean } } | { lunas: number; selesai?: number }) => statusHak({ ...d, ...x });
    assert.equal(s({}).status, "periksa"); assert.equal(s({ berjalan: true }).status, "sementara"); assert.equal(s({ nilai: 0 }).status, "tidak"); assert.equal(s({ dukungan: true, lengkap: false }).status, "dukungan"); assert.equal(s({ lengkap: false }).status, "tutup");
    assert.equal(s({ hak: { bruto: 500_000, dibayar: false, siap: false } }).status, "setuju"); assert.equal(s({ hak: { bruto: 500_000, dibayar: false, siap: true } }).status, "siap"); assert.equal(s({ hak: { bruto: 500_000, dibayar: true, siap: true } }).status, "dibayar");
    assert.deepEqual(s({ lunas: 450_000 }), { status: "koreksi", beda: 50_000 }); assert.equal(s({ lunas: 450_000, selesai: 500_000 }).status, "dibayar"); assert.equal(s({ lunas: 500_001 }).status, "dibayar");
});
test("urutan status: yang sudah disahkan tidak pernah kembali", () => {
    assert.equal(bolehLangkah("kembalikan", "disetujui"), false); assert.equal(bolehLangkah("bayar", "gagal"), true); assert.equal(bolehLangkah("terbayar", "siap"), false);
    for (const l of Object.values(LANGKAH)) if ((l.dari as readonly string[]).includes("disetujui")) assert.equal(l.ke, "siap");
    assert.equal(statusPeriode({ terbayar: 198, gagal: 2 }), "Sebagian terbayar"); assert.equal(statusPeriode({}), "Belum dihitung"); assert.equal(statusPeriode({ draf: 1 }), "Draf"); assert.equal(statusPeriode({ draf: 1, siap: 3 }), "Sebagian siap dibayarkan");
});
test("simulasi tidak mengubah masukannya", () => {
    const k = [kom("Gaji", "hasil", "tetap"), kom("Insentif", "hasil", "insentif"), kom("Iuran", "potong", "persen", { dari: ["Gaji"] })], n = [nilai("Gaji", 1_000_000), nilai("Iuran", 1)], m = masuk({ hak: [{ id: "1", nama: "A", bulan: "", nilai: 200_000, pph: 0 }] });
    const r = andaikan(k, n, m, [{ komponenId: "Gaji", jabatanId: "", jenis: "persen", nilai: 10 }, { komponenId: "Insentif", jabatanId: "j1", jenis: "persen", nilai: 50 }, { komponenId: "Gaji", jabatanId: "lain", jenis: "tambah", nilai: 9_999 }]);
    assert.deepEqual([r.hasil, r.potong], [1_400_000, 11_000]); assert.equal(hitungOrang(k, n, m).hasil, 1_200_000);
});
test("isian aturan yang salah ditolak", () => {
    const lain = new Map<string, Cara>([["Gaji", "tetap"], ["Iuran", "persen"], ["Makan", "hari"]]);
    assert.equal(salahAturan("persen", { dari: ["Gaji"], batas: 100 }, lain), null); assert.match(salahAturan("persen", { dari: ["Iuran"] }, lain)!, /persen lain/); assert.match(salahAturan("persen", {}, lain)!, /dasar persennya/);
    assert.match(salahAturan("lembur", { dari: ["Makan"], pembagi: 173 }, lain)!, /komponen tetap/); assert.match(salahAturan("lembur", { dari: ["Gaji"] }, lain)!, /pembagi/); assert.match(salahAturan("hari", {}, lain)!, /hari apa/);
    assert.match(salahAturan("lembur", { kali: [{ sampai: null, kali: 2 }, { sampai: 3, kali: 1 }] }, lain)!, /berurutan/); assert.match(salahAturan("persen", { dari: ["Tidak ada"] }, lain)!, /tidak dikenal/);
});
