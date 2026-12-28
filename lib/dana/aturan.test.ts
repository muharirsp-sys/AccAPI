/* Uji Buku Dana Marketing (lib/dana/aturan.ts, owner Q241-Q247): contoh angka owner, dana tidak terpotong dua kali, kekurangan per pengajuan, banding laporan, dan pilihan pemakaian. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bandingkanLaporan, hitungBuku, jumlahBuku, masaDana, nilaiOff, pilihanPakai, urutKekurangan, type BarangDorong, type StatusOff } from "./aturan.ts";

const JT = 1_000_000;
const s = (x: Partial<StatusOff> = {}): StatusOff => ({ status: "Submitted to SM", smStatus: "Waiting Review", claimStatus: "Not Started", omStatus: "Not Started", financeStatus: "Not Started", finalStatus: "Not Started", ...x });
const OM = { status: "OM Approved", smStatus: "Approved by SM", claimStatus: "Approved", omStatus: "Approved", financeStatus: "Waiting Payment" };

test("contoh Q242: diterima 100, direalisasikan 30, dicadangkan 20, menunggu 10 -> tersedia 50, proyeksi 40", () => {
    const b = hitungBuku([{ jenis: "masuk", nilai: 100 * JT }, { jenis: "realisasi", nilai: 30 * JT }, { jenis: "cadang", nilai: 20 * JT }, { jenis: "rencana", nilai: 10 * JT }]);
    assert.equal(b.tersedia, 50 * JT);
    assert.equal(b.proyeksi, 40 * JT);
    const dua = jumlahBuku([b, hitungBuku([{ jenis: "awal", nilai: 5 * JT }, { jenis: "koreksi", nilai: -2 * JT }, { jenis: "kembali", nilai: 1 * JT }])]);
    assert.equal(dua.tersedia, 52 * JT, "jumlah dua buku memuat saldo awal, koreksi, dan yang dikembalikan");
});
test("pengajuan: rencana, dicadangkan, direalisasikan; yang dibayar melepas cadangannya", () => {
    assert.deepEqual(nilaiOff(s(), 10, 0), { rencana: 10, cadang: 0, realisasi: 0 });
    for (const x of [{ status: "Draft" }, { status: "Returned by SM", smStatus: "Returned" }, { status: "Returned by Claim", claimStatus: "Returned" }]) assert.equal(nilaiOff(s(x), 10, 0).rencana, 0, `${x.status} belum menunggu persetujuan`);
    assert.deepEqual(nilaiOff(s(OM), 10, 0), { rencana: 0, cadang: 10, realisasi: 0 });
    assert.deepEqual(nilaiOff(s({ ...OM, status: "Partial Paid", financeStatus: "Partial Paid" }), 10, 4), { rencana: 0, cadang: 6, realisasi: 4 });
    assert.deepEqual(nilaiOff(s({ ...OM, status: "Paid", financeStatus: "Paid" }), 10, 10), { rencana: 0, cadang: 0, realisasi: 10 });
    assert.deepEqual(nilaiOff(s({ ...OM, status: "Paid", financeStatus: "Paid" }), 10, 10, 3), { rencana: 0, cadang: 0, realisasi: 7 }, "uang yang dikembalikan toko kembali tersedia");
    assert.deepEqual(nilaiOff(s({ ...OM, status: "Completed", finalStatus: "Completed" }), 10, 8), { rencana: 0, cadang: 0, realisasi: 8 }, "yang sudah selesai tidak menahan sisa");
    assert.deepEqual(nilaiOff(s({ status: "Cancelled by OM", omStatus: "Cancelled" }), 10, 0), { rencana: 0, cadang: 0, realisasi: 0 });
});
test("contoh Q243: tersedia 5, pengajuan 8 -> kurang 3; yang dananya cukup tidak ikut kurang", () => {
    const p = (id: string, cadang: number, rencana: number, pada: string) => ({ id, cadang, rencana, pada });
    assert.deepEqual([...urutKekurangan({ tersedia: 5 * JT, cadang: 0 }, [p("a", 0, 8 * JT, "2026-12-01")])], [["a", 3 * JT]]);
    // Dana 10: a sudah dicadangkan 6, b rencana 3, c rencana 5 -> hanya c yang kurang 4.
    assert.deepEqual([...urutKekurangan({ tersedia: 4, cadang: 6 }, [p("c", 0, 5, "2026-12-03"), p("b", 0, 3, "2026-12-02"), p("a", 6, 0, "2026-12-04")])], [["c", 4]]);
    assert.deepEqual([...urutKekurangan({ tersedia: -9, cadang: 6 }, [p("a", 6, 0, "1")])], [["a", 6]], "dana yang sudah minus: seluruh pengajuan kurang, tidak lebih dari nilainya");
});
test("masa pakai", () => {
    assert.equal(masaDana("2026-12-01", "2026-12-31", "2026-11-30"), "belum");
    assert.equal(masaDana("2026-01-01", "2027-06-30", "2026-12-27"), "berlaku");
    assert.equal(masaDana("2026-01-01", "2027-01-26", "2026-12-27"), "hampir");
    assert.equal(masaDana("2026-01-01", "2026-12-27", "2026-12-27"), "hampir", "hari terakhir masih boleh dipakai");
    assert.equal(masaDana("2026-01-01", "2026-12-26", "2026-12-27"), "lewat");
});
test("banding laporan principal: cocok, beda tanggal, beda nilai, ganda, dan yang hanya ada di satu pihak", () => {
    const kita = [["m1", "2026-11-02", "SRT/118/XI", 50 * JT], ["r1", "2026-11-10", "OPC-0021", -8 * JT], ["r2", "2026-11-12", "OPC-0022", -4 * JT], ["r3", "2026-11-20", "OPC-0023", -2 * JT], ["r4", "2026-11-25", "", -1 * JT]].map(([id, tanggal, nomor, nilai]) => ({ id: String(id), tanggal: String(tanggal), nomor: String(nomor), ket: "", nilai: Number(nilai) }));
    const h = bandingkanLaporan([
        { tanggal: "2026-11-02", ket: "ALOKASI SRT/118/XI", nilai: 50 * JT }, { tanggal: "2026-11-18", ket: "KLAIM opc 0021", nilai: -8 * JT }, { tanggal: "2026-11-12", ket: "OPC-0022", nilai: -4.5 * JT },
        { tanggal: "2026-11-20", ket: "OPC-0023", nilai: -2 * JT }, { tanggal: "2026-11-20", ket: "OPC-0023", nilai: -2 * JT }, { tanggal: "2026-11-28", ket: "BIAYA ADMIN", nilai: -300_000 },
    ], kita);
    assert.equal(h.cocok, 2);
    assert.deepEqual(h.bedaTanggal.map((x) => [x.kita.id, x.hari]), [["r1", 8]]);
    assert.deepEqual(h.bedaNilai.map((x) => [x.kita.id, x.selisih]), [["r2", -500_000]]);
    assert.equal(h.ganda.length, 1);
    assert.deepEqual(h.tidakDiKita.map((x) => x.ket), ["BIAYA ADMIN"]);
    assert.deepEqual(h.tidakDiPrincipal.map((x) => x.id), ["r4"]);
    const dua = bandingkanLaporan([{ tanggal: "2026-11-01", ket: "A", nilai: 5 }, { tanggal: "2026-11-01", ket: "A", nilai: 5 }], ["x", "y"].map((id) => ({ id, tanggal: "2026-11-01", nomor: "", ket: "", nilai: 5 })));
    assert.deepEqual([dua.cocok, dua.ganda.length], [2, 0], "dua transaksi yang memang sama tidak disebut ganda bila di catatan kita juga dua");
});
test("pilihan pemakaian menghitung penjualan yang sanggup dibiayai, tidak menebak kenaikannya", () => {
    const b = (itemNo: string, x: Partial<BarangDorong>): BarangDorong => ({ itemNo, nama: itemNo, dpp28: 28 * JT, stokNilai: 10 * JT, cukupHari: 60, margin: 0.08, tokoBerhenti: 0, ...x });
    const isi = [b("A", { cukupHari: 200, stokNilai: 90 * JT }), b("B", { margin: 0.2 }), b("C", { tokoBerhenti: 12, cukupHari: 10 }), b("D", { dpp28: 0, cukupHari: null, stokNilai: 5 * JT, margin: null })];
    const h = pilihanPakai(3 * JT, 5, 28, isi), per = new Map(h.map((x) => [x.cara, x]));
    assert.deepEqual(per.get("stok")!.barang.map((x) => x.itemNo), ["A", "D"]);
    assert.deepEqual([per.get("stok")!.biasa, per.get("stok")!.danaBiasa, per.get("stok")!.sanggup], [28 * JT, 1.4 * JT, 60 * JT]);
    assert.equal(per.get("stok")!.naik, 114.3);
    assert.ok(per.get("stok")!.risiko.some((x) => /tidak terserap/.test(x)) && per.get("stok")!.risiko.some((x) => /tidak terjual/.test(x)));
    assert.deepEqual(per.get("untung")!.barang.map((x) => x.itemNo), ["B"]);
    assert.equal(per.get("untung")!.untung, Math.round(32 * JT * 0.2));
    assert.ok(per.get("toko")!.risiko.some((x) => /Stok 1 dari 1 barang tidak cukup/.test(x)));
    assert.ok(pilihanPakai(1 * JT, 5, 28, isi).find((x) => x.cara === "stok")!.risiko.some((x) => /habis sebelum program selesai/.test(x)));
    assert.deepEqual(pilihanPakai(0, 5, 28, isi), []);
});

test("Q243: pembayaran OFF Program memeriksa dana DM sebelum menulis apa pun, dan berhenti bila ditahan", () => {
    const r = readFileSync("app/api/off-program-control/batches/[id]/finance-payment/route.ts", "utf8"), cek = r.indexOf("await periksaBayarDana(id, witaToday())");
    assert.ok(cek > r.indexOf("requireOffSession()") && cek < r.indexOf("db.transaction(") && cek < r.indexOf("generateOffPaymentProofPdf("));
    assert.match(r.slice(cek - 200, cek + 200), /bebanItem\(item\.beban\) === "DM"[\s\S]*if \(tahan\) return NextResponse\.json\([\s\S]*status: 409/);
});
