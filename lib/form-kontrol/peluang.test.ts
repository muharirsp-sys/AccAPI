import { test } from "node:test";
import assert from "node:assert/strict";
import { MAKS_PER_SALES, kalimatPeluang, skorPeluang, susunPeluang, type BarisToko } from "./peluang.ts";
import { susunAlasan } from "./saran-stok.ts";
import { angkaSah, faktaDiagnosis, faktaSaran, jelaskan } from "../super-ai/jelaskan.ts";

const b = (toko: string, principle: string, hari90: number, x: Partial<BarisToko> = {}): BarisToko => ({ toko, nama: `TOKO ${toko}`, kategori: "TT", principle, customerNo: `${toko}-${principle}`, hari90, dpp90: hari90 * 100, terakhir: hari90 ? "2026-12-10" : null, sales: null, ...x });
const bahan = () => ({ stok: 100, program: false, barang: [{ kode: "X", nama: "SABUN" }] });

test("skor: faktor tanpa data dikeluarkan dan dinormalkan", () => {
    const f = { kategori: null, pola: 100, sejenis: 100, kapasitas: 100, stok: 100, program: null, waktu: 100 };
    assert.equal(skorPeluang(f), 100);
    assert.equal(skorPeluang({ ...f, pola: 0 }), 69); // 45 dari 65
    assert.equal(skorPeluang({ kategori: null, pola: null, sejenis: null, kapasitas: null, stok: null, program: null, waktu: null }), 0);
});
test("peluang: hanya toko ≥2 principal, principal yang lazim dibeli, cabang MT, batas per Sales, dan kalimat tanpa principal lain", () => {
    const baris = [1, 2, 3, 4, 5, 6].flatMap((n) => [b(`T${n}`, "A", 5), b(`T${n}`, "B", 5), b(`T${n}`, "C", 5), b(`T${n}`, "D", n === 1 ? 1 : 0)]);
    baris.push(b("U", "A", 5), b("U", "B", 5), b("U", "C", 0, { terakhir: "2026-08-01", sales: "S1" }), b("U", "D", 0), b("V", "A", 5), b("V", "C", 0));
    const p = susunPeluang(baris, bahan);
    assert.deepEqual(p.map((x) => [x.kodeToko, x.principle, x.jenis, x.salesCode]), [["U", "C", "berhenti", "S1"]]); // D hanya dibeli 1 toko; V hanya 1 principal
    assert.equal(susunPeluang(baris, bahan, new Set(["U|C"])).length, 0);
    assert.equal(susunPeluang(baris, () => ({ stok: null, program: false, barang: [] })).length, 0);
    assert.doesNotMatch(kalimatPeluang(p[0], "01/08/2026"), /Rp|\bA\b|\bB\b/);
    const mt = [1, 2, 3, 4, 5, 6].flatMap((n) => [b(`M${n}`, "A", 5), b(`M${n}`, "FO", n > 1 ? 5 : 0), b(`M${n}`, "FO - MT", 0), b(`M${n}`, "Z", 5)]);
    assert.deepEqual(susunPeluang(mt, bahan).map((x) => x.principle), ["FO"]); // toko TT tidak ditawari cabang MT, dan FO sudah dibeli T2–T6
    const banyak = [...Array(40).keys()].flatMap((n) => [b(`K${n}`, "A", 5), b(`K${n}`, "B", 5), b(`K${n}`, "C", n < 10 ? 5 : 0, { sales: "S1" })]);
    assert.equal(susunPeluang(banyak, bahan).length, MAKS_PER_SALES);
    const sudah = [...Array(8).keys()].map((n) => ({ toko: `Z${n}`, principle: "C", sales: "S1" }));
    assert.equal(susunPeluang(banyak, bahan, new Set(), sudah).length, MAKS_PER_SALES - 8); // melengkapi daftar tidak melewati batas
    assert.equal(susunPeluang(baris, bahan, new Set(), [{ toko: "U", principle: "Y", sales: "S2" }, { toko: "U", principle: "Z", sales: "S2" }]).length, 0);
});
test("kesesuaian kebutuhan: contoh owner Q67, toko pembeli sampo didahulukan untuk vitamin rambut bila BD mengesahkan hubungannya", () => {
    // V dan W sama persis kecuali kebutuhannya; faktor yang belum ada datanya tidak menurunkan skor siapa pun.
    const baris = [1, 2, 3, 4, 5, 6].flatMap((n) => [b(`T${n}`, "SAMPO", 5), b(`T${n}`, "SABUN", 5), b(`T${n}`, "VITAMIN", 5)]);
    for (const t of ["V", "W"]) baris.push(b(t, "SAMPO", 5), b(t, "SABUN", 5), b(t, "VITAMIN", 0));
    const skor = (kecocokan?: Parameters<typeof susunPeluang>[4]) => Object.fromEntries(susunPeluang(baris, bahan, new Set(), [], kecocokan).map((x) => [x.kodeToko, [x.skor, x.faktor.kategori]]));
    const tanpa = skor(); assert.deepEqual(tanpa.V, tanpa.W); assert.equal(tanpa.V[1], null);
    const h = skor((toko) => (toko === "V" ? 100 : 0)); assert.deepEqual([h.V[1], h.W[1]], [100, 0]); assert.ok(h.V[0]! > h.W[0]!);
});
test("alasan perlu dicek: empat pola, dan yang wajar tidak muncul", () => {
    const a = (kode: string, x = {}) => ({ salesCode: "S", salesName: "S", custName: "TOKO", tanggal: "2026-12-21", kode, diisi: 0, kosong: 0, ...x });
    assert.deepEqual(susunAlasan([a("R01", { diisi: 4, kosong: 0 }), a("R15"), a("R15"), a("R14")], [{ salesCode: "S", salesName: "S", ditawarkan: 9, dipesan: 0 }]), []);
    const h = susunAlasan([a("R01", { diisi: 4, kosong: 2 }), a("R15"), a("R15"), a("R15"), ...Array(5).fill(a("R14"))], [{ salesCode: "S", salesName: "S", ditawarkan: 10, dipesan: 0 }]);
    assert.deepEqual(h.map((x) => x.jenis), ["Stok cukup, tetapi barang kosong", "Banyak toko tutup di satu hari", "Alasan Lainnya terlalu sering", "Item Super selalu ditolak"]);
});
const UNTUK = { fitur: "saran", keahlian: "saran_order", pemakai: { id: "u1", peran: "Sales" } } as const, PINTU = { kunci: "k", pintu: { tahan: async () => null, catat: async () => {} } };
test("SuPer AI: yang dikirim tersamarkan, angka karangan ditolak, tanpa kunci memakai aturan", async () => {
    const barang = [{ kode: "KD-9", nama: "SABUN RAHASIA", satuan: [{ nama: "PCS", isi: 1 }, { nama: "KRT", isi: 12 }], pesan: { nama: "KRT", isi: 12 }, harian: 2, terakhirBeli: "2026-12-01", utama: true, tanda: [], harga: 54321, stokGudang: 100, perjalanan: 0, stok: 4 }];
    const f = faktaSaran(barang, 7)!;
    let kirim = "", n = 0;
    const layanan = (isi: string) => (async (_u: string, o: RequestInit) => { kirim = String(o.body); n++; return new Response(JSON.stringify({ choices: [{ message: { content: isi } }] })); }) as unknown as typeof fetch;
    assert.equal((await jelaskan(f, UNTUK, { ...PINTU, kunci: "" })).sumber, "aturan");
    assert.match(f.cadangan[0], /SABUN RAHASIA: stok cukup ±2 hari, kunjungan berikutnya 7 hari lagi/);
    assert.equal((await jelaskan(f, UNTUK, { ...PINTU, ambil: layanan('{"poin":["B1 habis 99 hari lagi."]}') })).sumber, "aturan");
    assert.equal((await jelaskan(f, UNTUK, { ...PINTU, ambil: layanan('{"poin":["B2 perlu ditawarkan."]}') })).sumber, "aturan");
    assert.equal((await jelaskan(f, UNTUK, { ...PINTU, ambil: layanan("maaf") })).sumber, "aturan");
    const ok = await jelaskan(f, UNTUK, { ...PINTU, ambil: layanan('{"poin":["Tawarkan B1, stoknya cukup 2 hari."]}') });
    assert.deepEqual(ok, { sumber: "ai", poin: ["Tawarkan SABUN RAHASIA, stoknya cukup 2 hari."] });
    assert.doesNotMatch(kirim, /RAHASIA|KD-9|54321/);
    const lama = n; await jelaskan(f, UNTUK, { ...PINTU, ambil: layanan("x") }); assert.equal(n, lama); // fakta sama = tidak dibayar lagi
    assert.equal(angkaSah(["naik 7,5%"], { a: 7.5 }), true);
    const d = faktaDiagnosis({ salesCode: "M-RHS", salesName: "NAMA RAHASIA", spvName: "SPV R", principle: "PRIN R", nyata: { value: 987654, ao: 1, ec: 1 }, target: { value: 1, ao: 1, ec: 1 }, laju: { value: 72.2, ao: 90, ec: 80 }, status: { value: "tertinggal", ao: "perhatian", ec: "perhatian" }, diagnosis: null, kunjungan: null }, []);
    assert.doesNotMatch(JSON.stringify(d.fakta), /RAHASIA|RHS|987654|PRIN|SPV/);
});
