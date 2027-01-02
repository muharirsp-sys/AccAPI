/*
 * Tujuan: uji aturan daftar giro (P0.4 tahap 4A), termasuk jatuh tempo menurut kalender kerja. Nomor cek dan nama rekaan.
 * Caller: npm test (tsx --test). Dependensi: ./giro. Main Functions: - (kasus uji). Side Effects: Tidak ada.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { aksiSah, bolehAksi, giroDitolak, kunciDitolak, lewatTempo, nomorGiro, pelipatNomor, pelunasanDitolak, rantaiBerlaku, kunciRantaiBaru, statusGiro, susunGiro, tanpaGiroDitolak, type EventGiro, type IsiLembar,
    type PelunasanGiro, type SumberLapangan } from "./giro.ts";

const JT = 100_000_000;
const pel = (id: number, chequeNo: string | null, nilai: number, o: Partial<PelunasanGiro> = {}): PelunasanGiro => ({ id, nomor: `110104.${id}`, tanggal: "2026-12-05", nilai, chequeNo,
    chequeDate: "2026-12-05", faktur: [{ nomor: `INV/${id}`, nilai, pelanggan: "TOKO A" }], ...o });
const lap = (nomor: string, nilai: number, o: Partial<SumberLapangan> = {}): SumberLapangan => ({ orang: "KDA", tanggal: "2026-12-05", nomor, jatuhTempo: "2026-12-21", nilai, toko: null, ...o });
const susun = (o: Partial<Parameters<typeof susunGiro>[0]>) => susunGiro({ pelunasan: [], kasir: [], sales: [], event: [], hariIni: "2026-12-22", ...o });

test("nomor giro dari teks bebas: seri, nama bank, nominal kurung, tanggal, dua nomor, tanpa nomor", () => {
    for (const [teks, hasil] of [["BG BCA ZX 100200 (8,000,000) 21/12", ["ZX100200"]], ["BG MNDR ZY 300400 (2,500,000) 30/12", ["ZY300400"]], ["zx-100200", ["ZX100200"]], ["ZX100200", ["ZX100200"]],
        ["ZXA500602, ZXA500601", ["ZXA500602", "ZXA500601"]], ["ZX100200/ZX100201", ["ZX100200", "ZX100201"]], ["100200/100201", ["100200", "100201"]], ["BG 100200", ["100200"]],
        ["BILYET100200", ["100200"]], ["BG 21/12/2026", []], ["", []], [null, []], ["LUNAS", []], ["BG CIMB 100200", ["100200"]], ["CIMB100200", ["100200"]], ["BG MDR 100200", ["100200"]], ["ZX100200 21122026", ["ZX100200"]],
        ["ZX100200 8000000", ["ZX100200"]], ["100200 REK 12345678", ["100200"]]] as const) assert.deepEqual(nomorGiro(teks), hasil, String(teks));
    const lipat = pelipatNomor(["ZX100200", "100200", "AO700001", "BB700001"]);
    assert.deepEqual([lipat("100200"), lipat("700001"), lipat("ZX100200"), lipat("999999")], ["ZX100200", "700001", "ZX100200", "999999"]);
});

test("satu lembar: tiga sumber dan delapan pelunasan jadi satu baris; nilai dari kurung; jatuh tempo tertulis menang atas tanggal cek", () => {
    const pelunasan = Array.from({ length: 8 }, (_, i) => pel(i + 1, "BG BCA ZX 100200 (8,000,000) 21/12", JT));
    const [l, ...lain] = susun({ pelunasan, kasir: [lap("ZX100200", 8 * JT)], sales: [lap("100200", 8 * JT, { toko: "C-A1" })] });
    assert.equal(lain.length, 0);
    assert.deepEqual([l.kunci, l.nominal, l.jatuhTempo, l.jatuhTempoPasti, l.pelunasan.length, l.kasir.length, l.sales.length, l.periksa, l.status, l.lewat],
        ["ZX100200", 8 * JT, "2026-12-21", true, 8, 1, 1, [], "diterima", false]);
    assert.deepEqual(susun({ pelunasan: [pel(1, "ZX 100200 30/01", JT)] })[0].jatuhTempo, "2027-01-30", "tanpa tahun = kemunculan berikutnya");
    const [m] = susun({ pelunasan: [pel(1, "ZX 100200", JT)] });
    assert.deepEqual([m.jatuhTempo, m.jatuhTempoPasti, m.lewat], ["2026-12-05", false, false], "tanggal cek = tanggal pelunasan tidak dianggap jatuh tempo");
    assert.equal(susun({ pelunasan: [pel(1, "ZX 100200", JT, { tanggal: "2026-11-05", chequeDate: "2026-11-20" })] }).length, 0, "jatuh tempo sebelum 1 Des tidak dimuat");
    assert.equal(susun({ pelunasan: [pel(1, null, JT), pel(2, null, JT)] }).length, 2, "tanpa nomor tidak disatukan");
});

test("satu pelunasan dua giro: dua lembar tanpa nilai, ditandai; sumber yang berbeda ditandai", () => {
    const dua = susun({ pelunasan: [pel(1, "ZXA500602, ZXA500601", 5 * JT)] });
    assert.deepEqual(dua.map((l) => [l.kunci, l.nominal, l.pelunasan[0].gabungan, l.periksa.length]), [["ZXA500601", null, true, 1], ["ZXA500602", null, true, 1]]);
    const [l] = susun({ pelunasan: [pel(1, "ZX100200", 2 * JT)], kasir: [lap("ZX100200", 5 * JT)], sales: [lap("ZX100200", 4 * JT, { jatuhTempo: "2026-12-23" })] });
    assert.deepEqual(l.periksa, ["Nilai laporan Sales berbeda dari setoran Kasir", "Belum semua nilai giro diinput ke Accurate", "Tanggal jatuh tempo berbeda antara catatan Sales, Kasir, dan Accurate"]);
    assert.match(susun({ pelunasan: [pel(1, "ZX100200 (1,000,000)", 2 * JT)] })[0].periksa[0], /melebihi nilai giro/);
});

test("mesin status: langkah sah, batal mundur satu langkah, izin per langkah, lewat 3 hari kerja", () => {
    const st = (...j: EventGiro["jenis"][]) => statusGiro(j.map((jenis) => ({ jenis }))).status;
    assert.deepEqual([st(), st("disetor"), st("disetor", "cair"), st("disetor", "cair", "batal"), st("ditolak", "batal"), st("disetor", "batal", "ditolak")], ["diterima", "disetor", "cair", "disetor", "diterima", "ditolak"]);
    assert.deepEqual([aksiSah("diterima"), aksiSah("disetor"), aksiSah("cair"), aksiSah("ditolak")], [["disetor", "cair", "ditolak"], ["cair", "ditolak", "batal"], ["batal"], ["batal"]]);
    const kasir = new Set(["kasir.catat"]), finance = new Set(["finance.update"]), om = new Set(["kasir.buka"]);
    assert.deepEqual([bolehAksi("disetor", "diterima", kasir), bolehAksi("cair", "disetor", kasir), bolehAksi("batal", "disetor", kasir), bolehAksi("batal", "cair", kasir)], [true, false, true, false]);
    assert.deepEqual([bolehAksi("ditolak", "disetor", finance), bolehAksi("batal", "ditolak", finance), bolehAksi("disetor", "diterima", finance), bolehAksi("disetor", "diterima", om), bolehAksi("cair", "disetor", om)], [true, true, false, true, true]);
    // Jumat 18 Des + 3 hari kerja (Sabtu, Senin, Selasa) = 22 Des.
    assert.deepEqual([lewatTempo("2026-12-18", "2026-12-22"), lewatTempo("2026-12-18", "2026-12-23")], [false, true]);
    // 31 Des + 3 hari kerja, 1 dan 2 Januari libur di web (3 Januari Minggu) = 6 Jan.
    const libur = ["2027-01-01", "2027-01-02"].map((tanggal) => ({ tanggal, principle: "", kerja: false, keterangan: "Libur tahun baru" }));
    assert.deepEqual([lewatTempo("2026-12-31", "2027-01-06", libur), lewatTempo("2026-12-31", "2027-01-07", libur)], [false, true]);
});

test("giro ditolak: isi saat ditandai dipertahankan sesudah pelunasannya dihapus; event bernomor tanpa seri ikut lembar berseri", () => {
    const isi: IsiLembar = { kunci: "100200", nomor: "100200", nominal: 2 * JT, jatuhTempo: "2026-12-20", jatuhTempoPasti: true, kasir: [], sales: [],
        pelunasan: [{ id: 1, nomor: "110104.1", tanggal: "2026-12-05", nilai: 2 * JT, gabungan: false, faktur: [] }] };
    const event = [{ id: 7, kunci: "100200", jenis: "ditolak" as const, tanggal: "2026-12-21", bank: null, alasan: "Saldo tidak cukup di bank", oleh: "u", pada: "2026-12-21T02:00:00.000Z", lembar: isi }];
    const [a] = susun({ event, pelunasan: [pel(1, "ZX 100200", 2 * JT)] });
    assert.deepEqual([a.kunci, a.status, a.nominal, a.belumDibatalkan, a.event.length], ["ZX100200", "ditolak", 2 * JT, ["110104.1"], 1]);
    const [b] = susun({ event });
    assert.deepEqual([b.kunci, b.status, b.pelunasan.length, b.belumDibatalkan], ["100200", "ditolak", 1, []]);
});

test("Form Kontrol: hanya giro kunjungan itu yang dikeluarkan; toko lain berangka sama tidak; isian dua nomor menunggu semuanya ditolak", () => {
    const k = { orang: "KDA", toko: "C-A1", tanggal: "2026-12-05" };
    const isi = (nomor: string, toko = "C-A1", pelunasan: IsiLembar["pelunasan"] = [], kunci = nomor) => ({ kunci, sales: [lap(nomor, JT, { toko })], pelunasan });
    const event = [{ id: 1, kunci: "ZX100200", jenis: "ditolak" as const, lembar: isi("100200", "C-A1", [], "ZX100200") }, { id: 2, kunci: "ZY1", jenis: "ditolak" as const, lembar: isi("ZY1") },
        { id: 3, kunci: "ZY1", jenis: "batal" as const, lembar: isi("ZY1") }, { id: 4, kunci: "ZB900001", jenis: "cair" as const, lembar: isi("ZB900001") }];
    const tolak = kunciDitolak(event);
    assert.deepEqual(tolak.map((e) => e.id), [1]);
    const cek = (nomor: string | null, x: Partial<typeof k> = {}, t: Parameters<typeof giroDitolak>[2] = tolak) => giroDitolak(nomor, { ...k, ...x }, t);
    assert.deepEqual([cek("100200"), cek("100200", { toko: "C-B9" }), cek("zx 100200", { toko: "C-B9" }), cek("ZY100200"), cek(null), cek("100200", {}, [])], [true, false, true, false, false, false]);
    const dua = "ZX500601, ZX500602";
    const t1 = { lembar: isi(dua, "C-A1", [], "ZX500601") }, t2 = { lembar: isi(dua, "C-A1", [], "ZX500602") };
    assert.deepEqual([cek(dua, {}, [t1]), cek(dua, {}, [t1, t2])], [false, true]);
    const pembayaran = [{ id: "k1", cara: "giro", giroNomor: "ZX 100200" }, { id: "k2", cara: "giro", giroNomor: "ZB 900001" }, { id: "k3", cara: "tunai" }];
    const n = { nominal: 6, rincian: [{ komponen: "k1", cara: "giro", nominal: 1 }, { komponen: "k2", cara: "giro", nominal: 2 }, { komponen: "k3", cara: "tunai", nominal: 3 }] };
    assert.deepEqual([tanpaGiroDitolak(n, { ...k, pembayaran, cara: "giro", nomor: "ZX 100200" }, tolak), tanpaGiroDitolak(n, { ...k, pembayaran, cara: "giro", nomor: "ZX 100200" }, [])], [5, 6]);
    const lama = { ...k, pembayaran: null, cara: "giro", nomor: "ZX 100200" };
    assert.deepEqual([tanpaGiroDitolak({ nominal: 6 }, lama, tolak), tanpaGiroDitolak({ nominal: 6, rincian: [{ cara: "giro", nominal: 4 }, { cara: "tunai", nominal: 2 }] }, lama, tolak),
        tanpaGiroDitolak({ nominal: 6 }, { ...lama, cara: "tunai", nomor: null }, tolak)], [0, 2, 6]);
    assert.deepEqual([pelunasanDitolak({ id: 5, chequeNo: null }, tolak), pelunasanDitolak({ id: 5, chequeNo: "BG BCA ZX 100200" }, tolak), pelunasanDitolak({ id: 5, chequeNo: "ZB900001" }, tolak),
        pelunasanDitolak({ id: 5, chequeNo: null }, [{ lembar: isi("ZX1", "C-A1", [{ id: 5, nomor: "x", tanggal: "2026-12-05", nilai: 1, gabungan: false, faktur: [] }]) }])], [false, true, false, true]);
});

test("nomor sama beda bank = dua lembar bertanda; tanpa bank = lembar sendiri bertanda; penandaan lama tetap di bank yang benar", () => {
    const a = pel(1, "BG BCA 100200", 100 * JT), b = pel(2, "BG BRI 100200", 70 * JT, { faktur: [{ nomor: "INV/2", nilai: 70 * JT, pelanggan: "TOKO B" }] });
    const tanda = "Nomor yang sama tercatat untuk beberapa bank";
    assert.deepEqual(susun({ pelunasan: [a, b], sales: [lap("100200", 70 * JT, { toko: "C-B" })] }).map((l) => [l.kunci, l.nominal, l.periksa]).sort(),
        [["100200", 70 * JT, [tanda]], ["100200@BCA", 100 * JT, [tanda]], ["100200@BRI", 70 * JT, [tanda]]]);
    const [awal] = susun({ pelunasan: [a] });
    const event = [{ id: 1, kunci: awal.kunci, jenis: "ditolak" as const, tanggal: "2026-12-21", bank: null, alasan: "Saldo tidak cukup", oleh: "u", pada: "x", lembar: awal }];
    assert.deepEqual(susun({ pelunasan: [a, b], event }).map((l) => [l.kunci, l.status]).sort(), [["100200@BCA", "ditolak"], ["100200@BRI", "diterima"]]);
    assert.deepEqual(susun({ pelunasan: [pel(1, "BG CIMB NIAGA ZX 100200", JT), pel(2, "BG CIMB 100200", JT)], kasir: [lap("ZX100200", 2 * JT)] }).map((l) => [l.kunci, l.periksa]), [["ZX100200", []]]);
});

test("nomor dilengkapi serinya sesudah ditandai: penandaan mengikuti isinya, batal mengenai penolakannya, calon baru tidak memindahkannya", () => {
    const [awal] = susun({ sales: [lap("100200", JT, { toko: "C-A1" })] });
    const tolak = { id: 1, kunci: "100200", jenis: "ditolak" as const, tanggal: "2026-12-21", bank: null, alasan: "Saldo tidak cukup", oleh: "u", pada: "x", lembar: awal };
    const o = { sales: [lap("100200", JT, { toko: "C-A1" })], pelunasan: [pel(1, "ZX 100200", JT)] };
    const [l] = susun({ ...o, event: [tolak] });
    assert.deepEqual([l.kunci, l.status, rantaiBerlaku(l.event)[0].kunci], ["ZX100200", "ditolak", "100200"]);
    const batal = { ...tolak, id: 2, kunci: rantaiBerlaku(l.event)[0].kunci, jenis: "batal" as const, lembar: l };
    assert.equal(giroDitolak("ZX 100200", { orang: "KDA", toko: "C-Z", tanggal: "2026-12-09" }, [{ lembar: l }]), true, "laporan menyusul memakai nomor saat ditolak");
    assert.deepEqual([susun({ ...o, event: [tolak, batal] })[0].status, kunciDitolak([tolak, batal])], ["diterima", []]);
    const tiga = susun({ ...o, pelunasan: [...o.pelunasan, pel(2, "ZF 100200", JT)], event: [tolak] });
    assert.deepEqual(tiga.map((x) => [x.kunci, x.status]).sort(), [["100200", "ditolak"], ["ZF100200", "diterima"], ["ZX100200", "diterima"]]);
    // Dua rantai pada satu lembar: penolakan menang, sama dengan yang dibaca Form Kontrol.
    const setor = { ...tolak, id: 3, kunci: "ZX100200", jenis: "disetor" as const, bank: "BRI" };
    const [g] = susun({ ...o, event: [tolak, setor] });
    assert.deepEqual([g.status, kunciDitolak([tolak, setor]).length, g.periksa.length], ["ditolak", 1, 0]);
});

test("lembar yang belakangan bernomor sama tidak bisa menimpa penolakan: kunci baru, penolakan tetap", () => {
    const s = lap("100200", 100 * JT, { toko: "C-A1" }), a = pel(1, "BG BCA 100200", 100 * JT), b = pel(2, "BG BRI 100200", 70 * JT);
    const [awal] = susun({ pelunasan: [a], sales: [s] });
    const tolak = { id: 1, kunci: "100200", jenis: "ditolak" as const, tanggal: "2026-12-21", bank: null, alasan: "Saldo tidak cukup", oleh: "u", pada: "x", lembar: awal };
    const o = { pelunasan: [a, b], sales: [s] };
    const sendiri = susun({ ...o, event: [tolak] }).find((l) => l.kunci === "100200")!;
    assert.deepEqual([sendiri.status, sendiri.event.length], ["diterima", 0]);
    const kunci = kunciRantaiBaru(sendiri.kunci, new Set(["100200"]));
    assert.deepEqual([kunci, kunciRantaiBaru("100200", new Set(["100200", "100200~2"])), kunciRantaiBaru("ZX1", new Set(["100200"]))], ["100200~2", "100200~3", "ZX1"]);
    const setor = { ...tolak, id: 2, kunci, jenis: "disetor" as const, bank: "BRI", alasan: null, lembar: sendiri };
    assert.deepEqual(susun({ ...o, event: [tolak, setor] }).map((l) => [l.kunci, l.status]).sort(), [["100200", "disetor"], ["100200@BCA", "ditolak"], ["100200@BRI", "diterima"]]);
    assert.deepEqual(kunciDitolak([tolak, setor]).map((e) => e.id), [1]);
    // Bank kedua ternyata salah tulis dan hilang: kembali satu lembar, penolakan menang.
    assert.deepEqual(susun({ pelunasan: [a], sales: [s], event: [tolak, setor] }).map((l) => [l.kunci, l.status]), [["100200", "ditolak"]]);
});

test("isian tidak terbaca = lembar kunjungan itu saja: menolaknya tidak menyentuh toko lain", () => {
    const l = susun({ sales: [lap("BG", JT, { toko: "C-A1" }), lap("bg", 2 * JT, { toko: "C-B2" }), lap("-", 3 * JT, { toko: "C-B3" })] });
    assert.deepEqual(l.map((x) => [x.nominal, x.periksa.length]).sort(), [[JT, 1], [2 * JT, 1], [3 * JT, 1]].sort());
    const satu = l.find((x) => x.nominal === JT)!, s = satu.sales[0];
    const cek = (toko: string, tanggal = s.tanggal) => giroDitolak("BG", { orang: s.orang, toko, tanggal }, [{ lembar: satu }]);
    assert.deepEqual([cek("C-A1"), cek("C-B2"), cek("C-A1", "2026-12-20")], [true, false, false]);
});

test("tanpa seri + beberapa pelanggan = ditandai; berseri atau satu pelanggan = tidak", () => {
    const tanda = (n: string, toko2: string) => susun({ sales: [lap(n, JT, { toko: "C-A1" }), lap(n, JT, { toko: toko2 })] }).map((l) => l.periksa.length);
    assert.deepEqual([tanda("100200", "C-B2"), tanda("100200", "C-A1"), tanda("ZX100200", "C-B2")], [[1], [0], [0]]);
});
