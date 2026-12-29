/* Uji ./uraikan (tanpa jaringan dan basis data, layanan AI tiruan, nama rekaan): jawaban AI hanya dipakai bila katanya memang ada di nama, kodenya dihitung sistem, yang dikirim tidak memuat kode dan barcode,
 * dan barang tetap jadi saat AI tidak menjawab. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CatatanPakai } from "@/lib/super-ai/penyedia";
import { bandingAccurate } from "./banding.ts";
import { generateMasterBarang } from "./engine.ts";
import { pelajariStruktur, type Barang } from "./struktur.ts";
import { uraikan, type BarangMasuk } from "./uraikan.ts";

const ADA: Barang[] = [
    { no: "Z1011001010010", nama: "MELATIKU SHMP ROSE 100ML X 24 BTL" }, { no: "Z1011002010010", nama: "MELATIKU SHMP LILY 100ML X 24 BTL" },
    { no: "Z1012001008020", nama: "MELATIKU SOAP ROSE 80GR X 48 PCS" }, { no: "Z1012002008020", nama: "MELATIKU SOAP MINT 80GR X 48 PCS" },
];
const barang = (namaBarang: string, kodePcpl = "PCPL-77", barcode = "8990001112223"): BarangMasuk => ({ kodePcpl, barcode, namaBarang });
type Isi = { kelompok: Record<string, { merek: string; jenis: string }>; barang: { n: number; nama: string; pilihan: string[] }[] };
/** `jawab` menerima isi yang dikirim ke AI dan mengembalikan jawabannya; null = layanan tidak menjawab. */
function layanan(jawab: (isi: Isi) => unknown) {
    const kirim: { isi: Isi; teks: string; badan: Record<string, unknown> }[] = [], catat: CatatanPakai[] = [];
    const ambil = (async (_u: string, o: RequestInit) => {
        const badan = JSON.parse(String(o.body)), teks = badan.messages[1].content as string, isi = JSON.parse(teks) as Isi; kirim.push({ isi, teks, badan });
        const j = jawab(isi); if (j === null) return new Response("", { status: 503 });
        return Response.json({ choices: [{ message: { content: JSON.stringify(j) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    }) as unknown as typeof fetch;
    return { kirim, catat, l: { kunci: "k", ambil, pintu: { tahan: async () => null, catat: async (c: CatatanPakai) => { catat.push(c); } } } };
}
const ORANG = { id: "u1", peran: "Admin" }, sandi = (isi: Isi, jenis: string) => Object.entries(isi.kelompok).find(([, k]) => k.jenis === jenis)![0];

test("AI membagi nama, sistem memberi kode; kode, barcode, dan kode principal tidak ikut dikirim", async () => {
    const t = layanan((isi) => ({ "1": { k: sandi(isi, "SHAMPOO"), v: "ALOE VERA", u: "100ML", i: "24", s: "BTL" }, "2": { m: "CEMPAKA", j: "BODY MIST", v: "MUSK", u: "60ML" } }));
    const { items, ai } = await uraikan(pelajariStruktur(ADA, "Z1"), [barang("Melatiku Shampoo Aloe Vera 100ml x 24 btl"), barang("CEMPAKA BODY MIST MUSK 60ML", "PCPL-78", "8990001112230")], ORANG, "", t.l);
    assert.equal(ai, 2);
    const g = generateMasterBarang("MELATIKU", "Z1", items), [a, b] = g.formRows;
    assert.deepEqual([a.kodeBarangWin2, a.namaWin, a.kodePcpl, a.ketTambahan], ["Z1011003010010", "MELATIKU SHAMPOO ALOE VERA 100ML X 24 BTL", "PCPL-77", "8990001112223"]);
    assert.deepEqual([b.kodeBarangWin2.slice(0, 12), b.namaKlp, b.namaSubKlp, b.namaAroma], ["Z10210010060", "CEMPAKA", "BODY MIST", "MUSK"]);
    assert.ok(items[1].perluPasti!.some((x) => /Merek CEMPAKA belum ada/.test(x)) && items[1].perluPasti!.some((x) => /Isi per karton tidak tertulis/.test(x)), "yang tidak tertulis di nama diminta dipastikan");
    assert.equal(t.kirim.length, 1);
    assert.doesNotMatch(t.kirim[0].teks, /Z10|PCPL|8990001/);
    assert.deepEqual([t.kirim[0].badan.reasoning_effort, t.catat.map((c) => [c.fitur, c.keahlian, c.hasil])], ["none", [["master_barang", "urai_nama", "ai"]]]);
});

test("kata atau angka karangan AI dibuang per barang; barang lain di jawaban yang sama tetap dipakai", async () => {
    const t = layanan((isi) => ({ "1": { k: sandi(isi, "SHAMPOO"), v: "KARANGAN", u: "100ML" }, "2": { k: sandi(isi, "SOAP"), v: "HONEY", u: "999GR", i: "77" }, "3": { k: "J99", v: "ROSE" } }));
    const { items, ai } = await uraikan(pelajariStruktur(ADA, "Z1"), [barang("MELATIKU SHMP HONEY 100ML X 24 BTL"), barang("MELATIKU SOAP HONEY 80GR X 48 PCS", "B"), barang("MELATIKU SHMP MINT 100ML X 24 BTL", "C")], ORANG, "", t.l);
    assert.deepEqual([ai, items.map((x) => x.dibagi)], [1, ["aturan", "ai", "aturan"]]);
    assert.deepEqual(items.map((x) => [x.klp, x.subKlp, x.aroma, x.gramasi, x.isiCtn]), [["MELATIKU", "SHAMPOO", "HONEY", "100ML", "24"], ["MELATIKU", "SOAP", "HONEY", "80GR", "48"], ["MELATIKU", "SHAMPOO", "MINT", "100ML", "24"]]);
});

test("AI tidak menjawab: barang tetap jadi dari aturan, isi dan kemasan yang tidak tertulis meniru barang sejenis dan ditandai", async () => {
    const t = layanan(() => null), { items, ai } = await uraikan(pelajariStruktur(ADA, "Z1"), [barang("MELATIKU SHMP HONEY 100ML")], ORANG, "", t.l);
    assert.deepEqual([ai, items[0].isiCtn, items[0].kemasan, items[0].perluPasti], [0, "24", "BTL", ["Kemasan tidak tertulis di nama principal, diisi BTL seperti barang sejenis.", "Isi per karton tidak tertulis di nama principal, diisi 24 seperti barang sejenis."]]);
    assert.equal(generateMasterBarang("MELATIKU", "Z1", items).formRows[0].kodeBarangWin2, "Z1011003010010");
    assert.deepEqual(t.catat.map((c) => c.hasil), ["gagal"]);
});

test("banyak barang dibagi per 12, dan semua kodenya berbeda", async () => {
    const t = layanan(() => null), warna = Array.from({ length: 30 }, (_, i) => barang(`MELATIKU SHMP TIPE${String.fromCharCode(65 + (i % 26), 65 + Math.floor(i / 26))} 100ML X 24 BTL`, `P${i}`));
    const { items } = await uraikan(pelajariStruktur(ADA, "Z1"), warna, ORANG, "", t.l), g = generateMasterBarang("MELATIKU", "Z1", items);
    assert.deepEqual([t.kirim.length, new Set(g.formRows.map((r) => r.kodeBarangWin2)).size, g.qc.errors], [3, 30, 0]);
    assert.ok(g.formRows.every((r) => !ADA.some((x) => x.no === r.kodeBarangWin2)));
});

test("barang bonus memakai tanda revisi, dan principal pola lama menutup nama dengan kode principal serta kode singkat", async () => {
    const t = layanan(() => null), lama: Barang[] = [{ no: "77011010100010", nama: 'ANGGREK KRIM MINT 24 PCS X 100GR "900111"KM01' }, { no: "77011020100010", nama: 'ANGGREK KRIM ROSE 24 PCS X 100GR "900112"KM02' }];
    const bonus = await uraikan(pelajariStruktur(ADA, "Z1"), [barang("B> MELATIKU SHMP HONEY 100ML X 24 BTL")], ORANG, "", t.l), g = generateMasterBarang("MELATIKU", "Z1", bonus.items).formRows[0];
    assert.deepEqual([g.kodeBarangWin2, g.namaWin], ["Z1011003010010B", "B> MELATIKU SHAMPOO HONEY 100ML X 24 BTL"]);
    const l = generateMasterBarang("ANGGREK", "77", (await uraikan(pelajariStruktur(lama, "77"), [barang("ANGGREK KRIM ALOE 100GR X 24 PCS", "900114")], ORANG, "", t.l)).items);
    assert.deepEqual([l.formRows[0].kodeBarangWin2, l.formRows[0].namaWin, l.qc.errors], ["77011030100010", 'ANGGREK KRIM ALOE 100GR X 24 PCS "900114"KM03', 0]);
});

test("beberapa barang pola lama sekaligus: kode singkatnya berurutan, tidak ada yang ganda", async () => {
    const t = layanan(() => null), lama: Barang[] = [{ no: "77011010100010", nama: 'ANGGREK KRIM MINT 24 PCS X 100GR "900111"KM01' }, { no: "77011020100010", nama: 'ANGGREK KRIM ROSE 24 PCS X 100GR "900112"KM02' }];
    const { items } = await uraikan(pelajariStruktur(lama, "77"), ["ALOE", "HONEY", "PLUM"].map((v, i) => barang(`ANGGREK KRIM ${v} 100GR X 24 PCS`, `90020${i}`)), ORANG, "", t.l);
    assert.deepEqual(items.map((x) => x.ekorNama), ['"900200"KM03', '"900201"KM04', '"900202"KM05']);
});

test("principal bervarian banyak tetap memakai AI: isinya dikecilkan sampai muat, varian yang disebut di nama didahulukan", async () => {
    const huruf = (n: number) => String.fromCharCode(65 + (n % 26), 65 + Math.floor(n / 26)), banyak: Barang[] = [];
    for (const [m, merek] of ["MELATIKU", "KENANGA", "CEMPAKA"].entries()) for (let j = 0; j < 9; j++) for (let v = 0; v < 40; v++)
        banyak.push({ no: `Z1${`0${m + 1}`}${j + 1}0${String(v + 1).padStart(2, "0")}010010`, nama: `${merek} JENIS${huruf(j)} WANGI BUNGA ${huruf(v)}${huruf(j)} PANJANG 100ML X 24 BTL` });
    const t = layanan((isi) => Object.fromEntries(isi.barang.map((b) => [String(b.n), { k: b.pilihan[0], v: "", u: "100ML", i: "24", s: "BTL" }])));
    const masuk = Array.from({ length: 12 }, (_, i) => barang(`${["MELATIKU", "KENANGA", "CEMPAKA"][i % 3]} JENIS${huruf(i % 9)} WANGI BUNGA ${huruf(0)}${huruf(i % 9)} BARU 100ML X 24 BTL`, `P${i}`));
    const { ai } = await uraikan(pelajariStruktur(banyak, "Z1"), masuk, ORANG, "", t.l);
    assert.deepEqual([ai, t.catat.map((c) => c.hasil)], [12, ["ai"]]);
    assert.ok(t.kirim[0].teks.length <= 12_000 && Object.keys(t.kirim[0].isi.kelompok).length > 0);
});

test("angka yang ditahan pemeriksaan isi keluar tidak menahan barang lain, dan kode barang itu sendiri tidak ikut dikirim", async () => {
    const ada: Barang[] = [...ADA, { no: "Z1011003010010", nama: "MELATIKU SHMP SERI 123456 100ML X 24 BTL" }], t = layanan((isi) => ({ "1": { k: sandi(isi, "SHAMPOO"), v: "HONEY", u: "1000ML", i: "12" }, "2": { k: sandi(isi, "SOAP"), v: "PLUM" }, "3": { k: sandi(isi, "SOAP"), v: "HONEY" } }));
    const { items, ai } = await uraikan(pelajariStruktur(ada, "Z1"), [barang("MELATIKU SHMP HONEY 1.000ML X 12"), barang("AB12-77 MELATIKU SOAP PLUM 80GR X 48 PCS", "AB12-77"), barang("MELATIKU SOAP HONEY 80GR X 48 PCS 8990 0011 12223", "C", "8990001112223")], ORANG, "", t.l);
    assert.deepEqual([ai, t.catat.map((c) => c.hasil)], [3, ["ai"]]);
    assert.doesNotMatch(t.kirim[0].teks, /AB12|8990|12223|123456|1\.000/);
    assert.deepEqual(items.map((x) => [x.aroma, x.gramasi, x.isiCtn]), [["HONEY", "1000ML", "12"], ["PLUM", "80GR", "48"], ["HONEY", "80GR", "48"]]);
    assert.ok(items[0].perluPasti!.includes("Nama principal memuat angka 1.000. Pastikan ukurannya 1000ML dan isi per kartonnya 12."), "titik bisa berarti ribuan atau koma, jadi dipastikan orang");
});

test("varian yang hanya mirip tidak dipasang ke barang lama, dan AI yang memilih varian lain dibetulkan atau ditandai", async () => {
    const ada: Barang[] = [...ADA, { no: "Z1011003010010", nama: "MELATIKU SHMP ROSEMARY 100ML X 24 BTL" }, { no: "Z1011004010010", nama: "MELATIKU SHMP COCONUT 100ML X 24 BTL" }];
    const t = layanan((isi) => ({ "1": { k: sandi(isi, "SHAMPOO"), v: "ROSEMARY", u: "100ML" }, "2": { k: sandi(isi, "SHAMPOO"), v: "COCONUT", u: "100ML" } })), nama = [barang("MELATIKU SHMP ROSE 100ML X 24 BTL"), barang("MELATIKU SHMP COCO 100ML X 24 BTL", "B", "8990001112230")];
    const g = generateMasterBarang("MELATIKU", "Z1", (await uraikan(pelajariStruktur(ada, "Z1"), nama, ORANG, "", t.l)).items), beda = g.qc.issues.filter((x) => x.code === "NAMA_BEDA");
    assert.deepEqual(g.formRows.map((r) => [r.namaAroma, r.kodeBarangWin2]), [["ROSE", "Z1011001010010"], ["COCONUT", "Z1011004010020"]], "kode COCONUT yang sudah ada tidak dipakai kembali untuk COCO");
    assert.deepEqual(beda.map((x) => [x.row, /COCO\b/.test(x.message)]), [[2, true]], "COCO yang dibaca COCONUT harus dipastikan orang");
    const mati = layanan(() => null), h = generateMasterBarang("MELATIKU", "Z1", (await uraikan(pelajariStruktur(ada, "Z1"), nama, ORANG, "", mati.l)).items);
    assert.deepEqual(h.formRows.map((r) => [r.namaAroma, r.kodeBarangWin2]), [["ROSE", "Z1011001010010"], ["COCO", "Z1011005010010"]]);
});

test("angka pada nama kelompok harus tertulis di nama barang", async () => {
    const ada: Barang[] = [{ no: "Z1011001000010", nama: "KENANGA LILIN 10H GREEN X 60 PCS" }, { no: "Z1011002000010", nama: "KENANGA LILIN 10H BLUE X 60 PCS" }, { no: "Z1012001000010", nama: "KENANGA LILIN 12H GREEN X 60 PCS" }, { no: "Z1012002000010", nama: "KENANGA LILIN 12H BLUE X 60 PCS" }];
    const g = generateMasterBarang("KENANGA", "Z1", (await uraikan(pelajariStruktur(ada, "Z1"), [barang("KENANGA LILIN 8H GREEN X 60 PCS")], ORANG, "", layanan(() => null).l)).items).formRows[0];
    assert.ok(/8H/.test(g.namaWin) && !/10H|12H/.test(g.namaWin) && !ada.some((x) => x.no === g.kodeBarangWin2), `${g.kodeBarangWin2} ${g.namaWin}`);
});

test("kode principal pendek tidak ikut dikirim, dan ukuran di sebelah barcode tidak ikut terbuang", async () => {
    const t = layanan(() => null);
    await uraikan(pelajariStruktur(ADA, "Z1"), [barang("AB12 MELATIKU SHMP HONEY 899-0000-000017 100ML", "AB12", "")], ORANG, "", t.l);
    assert.equal(t.kirim[0].isi.barang[0].nama, "MELATIKU SHAMPOO HONEY 100ML");
});

test("singkatan baru dipanjangkan AI dan diminta dipastikan; kata yang dipendekkan atau diganti AI kembali ke kata aslinya", async () => {
    const t = layanan((isi) => ({ "1": { m: "MELATIKU", j: "BODY MIST", v: "LAVENDER", u: "60ML" }, "2": { k: sandi(isi, "SOAP"), v: "HNY", u: "80GR" }, "3": { k: sandi(isi, "SOAP"), v: "ROSE" } }));
    const { items } = await uraikan(pelajariStruktur(ADA, "Z1"), [barang("MELATIKU BDY MIST LAVNDR 60ML X 24 BTL"), barang("MELATIKU SOAP HONEY 80GR X 48 PCS", "B"), barang("MELATIKU SOAP ROSE 80GR X 48 PCS", "C")], ORANG, "", t.l);
    assert.deepEqual(items.map((x) => [x.subKlp, x.aroma]), [["BODY MIST", "LAVENDER"], ["SOAP", "HONEY"], ["SOAP", "ROSE"]]);
    assert.deepEqual(items.map((x) => (x.perluPasti ?? []).filter((p) => p.startsWith("Singkatan"))), [["Singkatan dipanjangkan: BDY = BODY, LAVNDR = LAVENDER. Pastikan artinya benar."], [], []]);
});

test("AI yang menukar huruf, angka, atau tanda tambah dibatalkan: barang baru tidak mendapat kode barang lama, dengan maupun tanpa AI", async () => {
    const lama = ["VITAMIN E", "NOMOR 1", "SPF 30 PA+", "VITAMIN"], baru = ["VITAMIN C", "NOMOR 2", "SPF 30 PA+++", "VITAMIN D"], tulis = (v: string) => `MELATIKU SHAMPOO ${v} 100ML X 24 BTL`;
    const ada: Barang[] = [...ADA, ...lama.map((v, i) => ({ no: `Z10110${i + 11}010010`, nama: tulis(v) }))], masuk = baru.map((v, i) => barang(tulis(v), `B${i}`, `899000111230${i}`));
    for (const jawab of [(isi: Isi) => Object.fromEntries(lama.map((v, i) => [i + 1, { k: sandi(isi, "SHAMPOO"), v, u: "100ML", i: "24", s: "BTL" }])), () => null]) {
        const g = generateMasterBarang("MELATIKU", "Z1", (await uraikan(pelajariStruktur(ada, "Z1"), masuk, ORANG, "", layanan(jawab).l)).items);
        assert.deepEqual(g.formRows.map((r) => r.namaAroma), baru);
        assert.equal(new Set([...ada.map((x) => x.no), ...g.formRows.map((r) => r.kodeBarangWin2)]).size, ada.length + baru.length, "semua kodenya baru dan berbeda");
    }
});

test("dua barang baru yang hanya beda tanda tambah tetap dua nama di Kamus Kode", async () => {
    const g = generateMasterBarang("MELATIKU", "Z1", (await uraikan(pelajariStruktur(ADA, "Z1"), ["PA+", "PA+++"].map((v, i) => barang(`MELATIKU SHAMPOO SPF 30 ${v} 50ML X 24 BTL`, `B${i}`, `899000111240${i}`)), ORANG, "", layanan(() => null).l)).items);
    assert.deepEqual(g.formRows.map((r) => r.namaAroma), ["SPF 30 PA+", "SPF 30 PA+++"]);
    assert.deepEqual(g.qc.issues.filter((x) => x.severity === "error").map((x) => x.code), []);
});

test("kelompok lama yang angka atau tanda tambahnya berbeda ditandai, bukan diam-diam dipakai", async () => {
    const ada: Barang[] = ["ROSE", "MINT"].flatMap((v, i) => [{ no: `Z10110${i + 11}010010`, nama: `KENANGA PROTEIN ${v} 175GR X 24 BOX` }]);
    const { items } = await uraikan(pelajariStruktur(ada, "Z1"), [barang("KENANGA PROTEIN+ ROSE 175GR X 24 BOX")], ORANG, "", layanan(() => null).l), r = generateMasterBarang("KENANGA", "Z1", items).formRows[0];
    assert.ok(!ada.some((x) => x.no === r.kodeBarangWin2) || (items[0].perluPasti ?? []).some((p) => p.includes("PROTEIN+")), `${r.kodeBarangWin2} ${r.namaWin}`);
});

test("ukuran yang tertulis dua kali tidak menjadi varian, dan deret kemasan yang dilewatkan AI hanya dicatat", async () => {
    const t = layanan((isi) => ({ "1": { k: sandi(isi, "SHAMPOO"), v: "ROSE", u: "100ML" }, "2": { k: sandi(isi, "SHAMPOO"), v: "ROSE", u: "15ML", i: "30" } }));
    const { items } = await uraikan(pelajariStruktur(ADA, "Z1"), [barang("MELATIKU SHMP ROSE 100 ML 100 ml"), barang("MELATIKU SHMP ROSE 30X10X15ML2405", "B", "8990001112247")], ORANG, "", t.l), catatan = items.map((x) => (x.perluPasti ?? []).filter((p) => p.startsWith("Angka, huruf")));
    assert.deepEqual(items.map((x) => x.aroma), ["ROSE", "ROSE"]);
    assert.deepEqual([catatan[0].length, /30X10X15ML2405/.test(catatan[1].join())], [0, true]);
});

test("varian pilihan AI yang katanya berbeda tidak pernah memakai kode barang lama, dan ditahan karena namanya sudah ada", async () => {
    const tulis = (v: string) => `MELATIKU SHAMPOO ${v} 100ML X 24 BTL`, ada: Barang[] = [...ADA, { no: "Z1011021010010", nama: tulis("FOR MEN") }, { no: "Z1011022010010", nama: tulis("LILY") }], pilih = ["FOR MEN", "LILY", "LILY"];
    const t = layanan((isi) => Object.fromEntries(pilih.map((v, i) => [i + 1, { k: sandi(isi, "SHAMPOO"), v, u: "100ML", i: "24", s: "BTL" }])));
    const g = generateMasterBarang("MELATIKU", "Z1", (await uraikan(pelajariStruktur(ada, "Z1"), ["FOR WOMEN", "LILY MINT", "LILY"].map((v, i) => barang(tulis(v), `B${i}`, `899000111250${i}`)), ORANG, "", t.l)).items), kode = g.formRows.map((r) => r.kodeBarangWin2);
    assert.deepEqual(kode.map((k) => ada.some((x) => x.no === k)), [false, false, true], "hanya LILY yang memang barang yang sama");
    const temuan = await bandingAccurate(g.formRows.slice(0, 2), ada.map((x) => ({ ...x, nonaktif: false, kodeResmi: [] })));
    assert.deepEqual(temuan.filter((x) => x.severity === "error").map((x) => [x.row, x.code]), [[1, "NAMA_KEMBAR"], [2, "NAMA_KEMBAR"]]);
});

test("barang yang sudah ada memakai ujung namanya sendiri apa adanya; kode principal tidak tertulis dua kali", async () => {
    const t = layanan(() => null), ujung = ['"900111"KM01', '"900112"', '"KM03', "", '"900115"KM05'], varian = ["MINT", "ROSE", "ALOE", "HONEY", "PLUM"];
    const lama: Barang[] = varian.map((v, i) => ({ no: `770110${i + 1}0100010`, nama: `ANGGREK KRIM ${v} 24 PCS X 100GR ${ujung[i]}`.trim() }));
    const g = generateMasterBarang("ANGGREK", "77", (await uraikan(pelajariStruktur(lama, "77"), varian.map((v, i) => barang(`ANGGREK KRIM ${v} 100GR X 24 PCS`, `90011${i + 1}`)), ORANG, "", t.l)).items);
    assert.deepEqual(g.formRows.map((r) => [r.kodeBarangWin2, r.namaWin]), lama.map((x, i) => [x.no, `ANGGREK KRIM ${varian[i]} 100GR X 24 PCS ${ujung[i]}`.trim()]));
});
