/* Mengunci cek "sudah diinput di Accurate" (25 Nov 2026): pelunasan ada yang diinput sales, ada yang admin. Dengan kolom Saldo (Form Kerja
 * Inc "6_Saldo" = sisa piutang sebelum baris), sisa Accurate ≈ Saldo → dikirim; ≈ Saldo − bayar → dilewati; lainnya → PERLU_CEK.
 * Angka baris D & E dari berkas nyata 24 Nov 2026 (INV/2607/HZ01281, INV/2604/GD00274). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { alokasikan } from "./alokasi.ts";
import { rekonsiliasi, type BarisUnggah } from "../pelunasan-wizard.ts";

const PETA = { mapTunaiAutoNum: "", mapTunaiBank: "", mapTrfAutoNum: "", mapTrfBank: "", mapBgAutoNum: "", mapBgBank: "", mapPot1Account: "", mapPot2Account: "", mapPot3Account: "" };
const faktur = (no: string, sisa: number) => [no, { invoiceNo: no, customerNo: "C-X0001-SZ", branchId: 1, branchName: "B", outstanding: sisa }] as const;

test("sudah di Accurate: hanya baris yang belum diinput yang dikirim; sisanya dilewati atau ditahan dengan angka", () => {
    const rows = [
        { "Code Outlet": "C-X0001", "No. Nota": "INV/A", "Saldo": 1000000, "Tunai": 400000 },          // A belum (sisa = saldo)
        { "Code Outlet": "C-X0001", "No. Nota": "INV/B", "Saldo": 500000, "Tunai": 500000 },           // B sudah lunas
        { "Code Outlet": "C-X0001", "No. Nota": "INV/C", "Saldo": 300000, "Tunai": 100000 },           // C sudah (cicil oleh sales)
        { "Code Outlet": "C-X0001", "No. Nota": "INV/D", "Saldo": 1362317.31, "Tunai": 300000 },       // D lunas penuh di Accurate → cek
        { "Code Outlet": "C-X0001", "No. Nota": "INV/E", "Saldo": 16062.4, "Tunai": 16062.4 },         // E belum, beda Rp1,33 = selisih
        { "Code Outlet": "C-X0001", "No. Nota": "INV/F", "Tunai": 50000 },                             // F tanpa Saldo → seperti dulu
    ];
    const invoiceBranchMap = new Map<string, Record<string, unknown>>([
        faktur("INV/A", 1000000), faktur("INV/B", 0), faktur("INV/C", 200000), faktur("INV/D", 0), faktur("INV/E", 16061.07), faktur("INV/F", 80000),
    ]);
    const { groupedMap, dilewati } = alokasikan(rows, { trxDate: "2026-11-24", peta: PETA, returMap: new Map(), invoiceBranchMap, invoiceLookupDebugMap: new Map() });

    assert.deepEqual(dilewati.map((d) => [d.invoiceNo, d.reason]), [["INV/B", "SUDAH_DI_ACCURATE"], ["INV/C", "SUDAH_DI_ACCURATE"], ["INV/D", "PERLU_CEK"]]);
    assert.match(dilewati[2].detail ?? "", /Sisa piutang Accurate Rp 0; berkas: saldo Rp 1\.362\.317,31, bayar Rp 300\.000/);
    const sr = [...groupedMap.values()][0];
    assert.equal(sr.customerNo, "C-X0001-SZ", "pelanggan dari faktur Accurate (bersufiks divisi)");
    assert.deepEqual(sr.detailInvoice.map((d: { invoiceNo: string }) => d.invoiceNo), ["INV/A", "INV/E", "INV/F"]);
    const e = sr.detailInvoice[1];
    assert.equal(e.paymentAmount, 16061.07, "uang tetap 16.062,4; selisih -1,33 ke akun selisih");
    assert.deepEqual(e.detailDiscount, [{ amount: 16061.07 - 16062.4, accountNo: "600136" }]);
});

test("tanggal tidak sesuai: baris yang sudah diinput sales/admin bertanggal lain dari berkas dicatat, yang sama/kosong/belum diinput tidak", () => {
    // Bentuk nyata list.do (30 Nov 2026): INV/2610/HZ02233 lastPaymentDate "28/11/2026" untuk berkas P.27-11-2026.
    const rows = [
        { "Code Outlet": "C-X0001", "No. Nota": "INV/G", "Saldo": 700000, "Tunai": 700000 },   // sudah, 28/11 → beda
        { "Code Outlet": "C-X0001", "No. Nota": "INV/H", "Saldo": 500000, "Tunai": 500000 },   // sudah, 27/11 → sesuai
        { "Code Outlet": "C-X0001", "No. Nota": "INV/I", "Saldo": 400000, "Tunai": 400000 },   // sudah, tanpa tanggal → tidak dinilai
        { "Code Outlet": "C-X0001", "No. Nota": "INV/J", "Saldo": 300000, "Tunai": 300000 },   // belum diinput (bayar terakhir lama) → dikirim
    ];
    const tgl = (no: string, sisa: number, lastPaymentDate: string) => [no, { ...faktur(no, sisa)[1], lastPaymentDate }] as const;
    const invoiceBranchMap = new Map<string, Record<string, unknown>>([
        tgl("INV/G", 0, "28/11/2026"), tgl("INV/H", 0, "27/11/2026"), tgl("INV/I", 0, ""), tgl("INV/J", 300000, "01/11/2026"),
    ]);
    const out = alokasikan(rows, { trxDate: "2026-11-27", peta: PETA, returMap: new Map(), invoiceBranchMap, invoiceLookupDebugMap: new Map() });
    assert.deepEqual(out.tanggalBeda, [{ row: 1, invoiceNo: "INV/G", tanggalAccurate: "28/11/2026", hanyaRetur: false }]);
    assert.deepEqual([...out.groupedMap.values()].flatMap((s) => s.detailInvoice.map((d: { invoiceNo: string }) => d.invoiceNo)), ["INV/J"], "laporan saja: kiriman tidak berubah");
});

test("NKA: sisa RJN di Accurate lebih kecil dari retur di berkas → dilunasi sesuai Accurate, kekurangan dicatat (aturan pemilik 28 Nov), bukan retur manual", () => {
    // Faktur Rp33.982.123 = TF Rp8.356.714 + retur Rp25.625.409, tetapi RJN di daftar berkas hanya bersisa Rp57.043 (pelanggan/divisi lain).
    const rows = [{ "Code Outlet": "C-AL0063", "No. Nota": "INV/2608/M101032", "Trf": 8356714, "Ket. Trf": "TF MAYBANK (1) 23/10", "Pot. RT Gt": 25625409, "No.RJS RT Gt": "RJN/2609/M100201,M200073" }];
    const returMap = new Map<string, Record<string, unknown>>([["DOC|RJN/2609/M100201,M200073", {
        isArray: true, number: "RJN/2609/M100201", outstanding: 57043, customerNo: "C-AL0063-M2",
        returns: [{ number: "RJN/2609/M200073", primeOwing: 57043, customer: { customerNo: "C-AL0063-M2" }, branch: { id: 2, name: "MIX FOOD 2" } }],
    }]]);
    const invoiceBranchMap = new Map<string, Record<string, unknown>>([["INV/2608/M101032", { customerNo: "C-AL0063-M1", branchId: 1, outstanding: 33982123 }]]);
    const out = alokasikan(rows, { trxDate: "2026-10-23", peta: PETA, returMap, invoiceBranchMap, invoiceLookupDebugMap: new Map() });
    assert.deepEqual(out.unresolvedReturWarnings, [], "dokumen ADA di Accurate: bukan retur manual");
    assert.deepEqual(out.returIkutAccurate.map((r) => [r.invoiceNo, r.kurang, r.refs]), [["INV/2608/M101032", 25625409 - 57043, ["RJN/2609/M100201,M200073"]]],
        "kekurangan tetap tercatat (tidak hilang diam-diam)");
    const docs = [...out.groupedMap.values(), ...out.ayatSilangDocs];
    assert.equal(docs.find((d) => d.bankNo === "110105")?.chequeAmount, 8356714, "transfer tetap utuh");
    assert.deepEqual(out.ayatSilangDocs.map((d) => d.chequeAmount), [57043, -57043], "retur yang ada tetap dipakai lewat ayat silang");
});

test("retur ketemu tetapi sudah habis terpakai: tidak ada pelunasan sampah berisi selisih saja; dicatat sesuai Accurate (uji kering 24 Nov)", () => {
    // INV/2611/KN00063: Pot. Lain RJN/2611/KN00158 Rp364.600,47, sisa faktur Rp364.600, retur di Accurate sudah terpakai (sisa 0).
    const rows = [{ "Code Outlet": "C-RAN772", "No. Nota": "INV/2611/KN00063", "Pot. Lain": 364600.4687, "Ket. Pot": "RJN/2611/KN00158" }];
    const returMap = new Map<string, Record<string, unknown>>([["DOC|RJN/2611/KN00158", {
        isArray: true, number: "RJN/2611/KN00158", outstanding: 0, customerNo: "C-RAN772-KN",
        returns: [{ number: "RJN/2611/KN00158", primeOwing: 0, customer: { customerNo: "C-RAN772-KN" } }],
    }]]);
    const invoiceBranchMap = new Map<string, Record<string, unknown>>([["INV/2611/KN00063", { customerNo: "C-RAN772-KN", branchId: 1, outstanding: 364600 }]]);
    const out = alokasikan(rows, { trxDate: "2026-11-24", peta: PETA, returMap, invoiceBranchMap, invoiceLookupDebugMap: new Map() });
    assert.deepEqual([...out.groupedMap.values()].flatMap((s) => s.detailInvoice), [], "dulu: INV -0,47 dengan 600136 -0,47");
    assert.deepEqual(out.unresolvedReturWarnings, []);
    assert.equal(out.returIkutAccurate[0]?.kurang, 364600.4687);
});

/* 27 Nov 2026: bentuk NYATA Accurate — RJN Belum Lunas primeOwing NEGATIF (RJN/2610/CS00140 −118.300). Dulu dibaca "sudah terpakai",
 * jadi semua retur RJN berkas 26/11 jatuh ke retur manual dan 2 faktur NKA 25/11 (TF sudah, retur belum) tertahan PERLU_CEK. */
const rjn = (number: string, primeOwing: number, customerNo: string) => ({ number, primeOwing, customer: { customerNo }, branch: { id: 9, name: "DIV" } });
const peta = (key: string, returns: ReturnType<typeof rjn>[]) => new Map<string, Record<string, unknown>>([[key, {
    isArray: true, number: returns[0].number, outstanding: returns.reduce((s, r) => s + Math.abs(r.primeOwing), 0), customerNo: returns[0].customer.customerNo, returns,
}]]);
const semua = (out: ReturnType<typeof alokasikan>) => [...out.groupedMap.values(), ...out.ayatSilangDocs];

/* 25 Des 2026: dokumen retur ketemu tetapi sisanya 0. Dulu nilai retur di berkas tetap mengambil jatah faktur, lalu dibuang, sehingga uang yang
 * diterima tercatat kurang (transfer 70.000 → 40.000). Uang harus utuh; kekurangan retur hanya dicatat bila fakturnya memang masih bersisa. */
const returHabis = (sisaFaktur: number, kolom: Record<string, unknown>) => alokasikan(
    [{ "Code Outlet": "C-X0001", "No. Nota": "INV/A", "Ket. Trf": "TF MAYBANK 24/12", "Pot. RT Gt": 30000, "No.RJS RT Gt": "RJN/1", ...kolom }],
    { trxDate: "2026-12-24", peta: PETA, returMap: peta("DOC|RJN/1", [rjn("RJN/1", 0, "C-X0001-SZ")]),
        invoiceBranchMap: new Map<string, Record<string, unknown>>([faktur("INV/A", sisaFaktur)]), invoiceLookupDebugMap: new Map() });
const bayar = (out: ReturnType<typeof alokasikan>) => semua(out).filter((d) => d.detailInvoice.length > 0).map((d) => [d.bankNo, d.chequeAmount, d.detailInvoice]);

test("retur habis sudah memotong faktur (sisa 70.000): transfer 70.000 tercatat penuh, dengan atau tanpa kolom Saldo; pencocokan akhir = Cocok", () => {
    for (const saldo of [{}, { Saldo: 70000 }]) {
        const out = returHabis(70000, { Trf: 70000, ...saldo });
        assert.deepEqual(bayar(out), [["110105", 70000, [{ invoiceNo: "INV/A", paymentAmount: 70000 }]]], JSON.stringify(saldo));
        assert.deepEqual(out.returIkutAccurate, [], "faktur lunas oleh transfernya: tidak ada sisa piutang yang perlu dilaporkan");
        const [r] = rekonsiliasi([{ baris: 1, faktur: "INV/A", outlet: "C-X0001", saldo: 70000, total: 100000, status: "terposting" } as unknown as BarisUnggah],
            new Map([["INV/A", { sisa: 0, tanggal: "24/12/2026" }]]), { dilewati: [], manual: [], kurang: new Map(out.returIkutAccurate.map((x) => [x.row, x.kurang])) });
        assert.equal(r.status, "Cocok", r.keterangan);
    }
});

test("retur habis dipakai faktur lain (faktur utuh 100.000): transfer 70.000 penuh, sisa 30.000 tetap piutang dan tetap dilaporkan", () => {
    const out = returHabis(100000, { Trf: 70000 });
    assert.deepEqual(bayar(out), [["110105", 70000, [{ invoiceNo: "INV/A", paymentAmount: 70000 }]]]);
    assert.deepEqual(out.returIkutAccurate, [{ row: 1, invoiceNo: "INV/A", refs: ["RJN/1"], kurang: 30000 }]);
});

test("retur ketemu tetapi sisanya tidak terbaca: retur manual bertanda gagal dibaca, uang tetap utuh, bukan 'sesuai Accurate'", () => {
    for (const gagal of [true, false]) {
        const dok = { number: "RJN/1", customer: { customerNo: "C-X0001-SZ" }, branch: { id: 9, name: "DIV" }, ...(gagal ? { sisaGagalDibaca: true } : {}) };
        const out = alokasikan([{ "Code Outlet": "C-X0001", "No. Nota": "INV/A", "Trf": 70000, "Ket. Trf": "TF MAYBANK 24/12", "Pot. RT Gt": 30000, "No.RJS RT Gt": "RJN/1" }],
            { trxDate: "2026-12-24", peta: PETA, returMap: new Map<string, Record<string, unknown>>([["DOC|RJN/1", { isArray: true, number: "RJN/1", outstanding: 0, customerNo: "C-X0001-SZ", returns: [dok] }]]),
                invoiceBranchMap: new Map<string, Record<string, unknown>>([faktur("INV/A", 100000)]), invoiceLookupDebugMap: new Map() });
        assert.equal(semua(out).reduce((n, d) => n + d.chequeAmount, 0), 70000);
        assert.deepEqual(out.returIkutAccurate, []);
        assert.deepEqual(out.unresolvedReturWarnings.map((w) => [w.unresolvedRjsAmt, w.tidakTerbaca === true]), [[30000, gagal]]);
    }
});

test("uang sudah diinput admin dan sisa salah satu returnya tidak terbaca: barisnya perlu dicek, bukan tercatat 'hanya retur' tanpa kiriman", () => {
    const tanpaSisa = { number: "RJN/2", customer: { customerNo: "C-X0001-SZ" }, branch: { id: 9, name: "DIV" }, sisaGagalDibaca: true };
    const out = alokasikan([{ "Code Outlet": "C-X0001", "No. Nota": "INV/A", "Saldo": 100000, "Trf": 70000, "Ket. Trf": "TF MAYBANK 24/12", "Pot. RT Gt": 30000, "No.RJS RT Gt": "RJN/1,RJN/2" }],
        { trxDate: "2026-12-24", peta: PETA, returMap: peta("DOC|RJN/1,RJN/2", [rjn("RJN/1", -20000, "C-X0001-SZ"), tanpaSisa]),
            invoiceBranchMap: new Map<string, Record<string, unknown>>([faktur("INV/A", 30000)]), invoiceLookupDebugMap: new Map() });
    assert.deepEqual([semua(out), out.hanyaReturBaris, out.dilewati.map((d) => [d.row, d.reason])], [[], [], [[1, "PERLU_CEK"]]]);
    // Dua referensi, satu terbaca dan satu tidak (dokumen tanpa sisa, atau pencariannya gagal).
    for (const gelap of [{ isArray: true, number: "RJN/2", outstanding: 0, customerNo: "C-X0001-SZ", returns: [tanpaSisa] }, { number: "NOT_FOUND", tidakTerbaca: true }]) {
        const dua = alokasikan([{ "Code Outlet": "C-X0001", "No. Nota": "INV/A", "Saldo": 100000, "Trf": 70000, "Ket. Trf": "TF MAYBANK 24/12", "Pot. RT Gt": 20000, "No.RJS RT Gt": "RJN/1",
            "Pot.RT Ktr": 10000, "No.SRB Rt Ktr": "RJN/2" }],
            { trxDate: "2026-12-24", peta: PETA, returMap: new Map<string, Record<string, unknown>>([...peta("DOC|RJN/1", [rjn("RJN/1", -20000, "C-X0001-SZ")]), ["DOC|RJN/2", gelap]]),
                invoiceBranchMap: new Map<string, Record<string, unknown>>([faktur("INV/A", 30000)]), invoiceLookupDebugMap: new Map() });
        assert.deepEqual([semua(dua), dua.hanyaReturBaris, dua.returIkutAccurate, dua.dilewati.map((d) => [d.row, d.reason])], [[], [], [], [[1, "PERLU_CEK"]]]);
    }
});

test("baris hanya retur dengan retur habis: tidak ada pelunasan, tetapi barisnya tetap terlihat di laporan", () => {
    const out = returHabis(100000, {});
    assert.deepEqual(bayar(out), []);
    assert.deepEqual(out.returIkutAccurate, [{ row: 1, invoiceNo: "INV/A", refs: ["RJN/1"], kurang: 30000 }]);
});

test("RJN primeOwing negatif dipakai: divisi sama = baris negatif di pelunasan Kas, divisi lain = ayat silang 110120 (26/11 C-CIT036 & C-BA0003)", () => {
    const rows = [{ "Code Outlet": "C-CIT036", "No. Nota": "INV/2611/CS00066", "Saldo": 1640824.2, "Trf": 1509511.2, "Ket. Trf": "TF MAYBANK 26/11",
        "Pot. RT Gt": 118300, "No.RJS RT Gt": "RJN/2610/CS00140, RJN/2610/M100686" }];
    const returMap = peta("DOC|RJN/2610/CS00140, RJN/2610/M100686", [rjn("RJN/2610/CS00140", -100000, "C-CIT036-CS"), rjn("RJN/2610/M100686", -278228, "C-CIT036-M1")]);
    const invoiceBranchMap = new Map<string, Record<string, unknown>>([["INV/2611/CS00066", { customerNo: "C-CIT036-CS", branchId: 1, outstanding: 1640824.2 }]]);
    const out = alokasikan(rows, { trxDate: "2026-11-26", peta: PETA, returMap, invoiceBranchMap, invoiceLookupDebugMap: new Map() });
    assert.deepEqual(out.unresolvedReturWarnings, [], "dulu: seluruh 118.300 masuk retur manual");
    const kas = semua(out).find((d) => d.bankNo === "110102");
    assert.deepEqual(kas?.detailInvoice, [{ invoiceNo: "INV/2611/CS00066", paymentAmount: 100000 }, { invoiceNo: "RJN/2610/CS00140", paymentAmount: -100000 }]);
    assert.equal(kas?.chequeAmount, 0);
    assert.deepEqual(out.ayatSilangDocs.map((d) => [d.customerNo, d.chequeAmount, d.detailInvoice]), [
        ["C-CIT036-CS", 18300, [{ invoiceNo: "INV/2611/CS00066", paymentAmount: 18300 }]],
        ["C-CIT036-M1", -18300, [{ invoiceNo: "RJN/2610/M100686", paymentAmount: -18300 }]],
    ]);
    assert.equal(semua(out).find((d) => d.bankNo === "110105")?.chequeAmount, 1509511.2, "transfer utuh");
    assert.equal(returMap.get("DOC|RJN/2610/CS00140, RJN/2610/M100686")!.returns[1].primeOwing, -(278228 - 18300), "sisa tetap negatif untuk baris berikutnya");
});

test("uang sudah diinput admin, retur belum: hanya bagian retur yang dikirim (25NKA INV/2609/UN00142); sebagian RJN terpakai: hanya yang tersisa", () => {
    const rows = [
        // UN00142: TF 11.145.130,95 sudah di Accurate, sisa 3.456.085 = seluruh RT Gt.
        { "Code Outlet": "C-ALF052", "No. Nota": "INV/2609/UN00142", "Saldo": 14601215.95, "Trf": 11145130.95, "Ket. Trf": "TF MAYBANK 20/11", "Total.Trx": 14601215.95,
            "Pot. RT Gt": 3456085, "No.RJS RT Gt": "RJN/2611/DL00084,UN00071" },
        // M101092: TF + biaya + sebagian RJN sudah; RJN A terpakai (0), B & C tersisa 700.000 = sisa faktur.
        { "Code Outlet": "C-AL0063", "No. Nota": "INV/2609/M101092", "Saldo": 2010000, "Trf": 1000000, "Ket. Trf": "TF MAYBANK 20/11", "BiayaTrf/BG": 10000,
            "Pot. RT Gt": 1000000, "No.RJS RT Gt": "RJN/2610/M100433,KN00061,AB00266" },
        // Retur tersisa (200.000) lebih besar dari sisa faktur (120.000): ada pembayaran lain yang tak jelas → tetap PERLU_CEK.
        { "Code Outlet": "C-ALF052", "No. Nota": "INV/2609/UN00999", "Saldo": 500000, "Trf": 300000, "Ket. Trf": "TF MAYBANK 20/11",
            "Pot. RT Gt": 200000, "No.RJS RT Gt": "RJN/2611/UN00999" },
    ];
    const returMap = new Map([
        ...peta("DOC|RJN/2611/DL00084,UN00071", [rjn("RJN/2611/DL00084", -1445515, "C-ALF052-DLP"), rjn("RJN/2611/UN00071", -2000000, "C-ALF052-UN")]), // kurang 10.570
        ...peta("DOC|RJN/2610/M100433,KN00061,AB00266", [rjn("RJN/2610/M100433", 0, "C-AL0063-M1"), rjn("RJN/2610/KN00061", -400000, "C-AL0063-KN"), rjn("RJN/2610/AB00266", -300000, "C-AL0063-AB")]),
        ...peta("DOC|RJN/2611/UN00999", [rjn("RJN/2611/UN00999", -200000, "C-ALF052-UN")]),
    ]);
    const invoiceBranchMap = new Map<string, Record<string, unknown>>([
        ["INV/2609/UN00142", { customerNo: "C-ALF052-UN", branchId: 1, outstanding: 3456085 }],
        ["INV/2609/M101092", { customerNo: "C-AL0063-M1", branchId: 1, outstanding: 700000 }],
        ["INV/2609/UN00999", { customerNo: "C-ALF052-UN", branchId: 1, outstanding: 120000 }],
    ]);
    const out = alokasikan(rows, { trxDate: "2026-11-25", peta: PETA, returMap, invoiceBranchMap, invoiceLookupDebugMap: new Map() });
    assert.deepEqual(out.hanyaReturBaris, [1, 2]);
    assert.deepEqual(out.dilewati.map((d) => [d.invoiceNo, d.reason]), [["INV/2609/UN00999", "PERLU_CEK"]]);
    assert.equal(semua(out).some((d) => d.bankNo === "110105"), false, "transfer TIDAK dikirim ulang");
    assert.deepEqual(out.trxTakCocok, [], "Total.Trx tidak berlaku untuk baris hanya-retur");
    assert.deepEqual(out.unresolvedReturWarnings, [], "aturan pemilik 28 Nov: dokumen ada → sesuai Accurate, bukan retur manual");
    assert.deepEqual(out.returIkutAccurate.map((r) => [r.invoiceNo, r.kurang]), [["INV/2609/UN00142", 10570]],
        "kekurangan RJN (nomor salah tulis) tercatat; transfer tidak diproses ulang");
    const kas = semua(out).filter((d) => d.bankNo === "110102" && d.detailInvoice.length > 0); // kelompok kosong dibuang finalisasiPayload
    assert.deepEqual(kas.map((d) => [d.customerNo, d.chequeAmount, d.detailInvoice]), [
        ["C-ALF052-UN", 0, [{ invoiceNo: "INV/2609/UN00142", paymentAmount: 2000000 }, { invoiceNo: "RJN/2611/UN00071", paymentAmount: -2000000 }]],
    ], "divisi sama = baris negatif; potongan biaya TF tidak ikut");
    assert.match(String(kas[0].description), /^Retur RJN\/2611\/DL00084,UN00071/);
    const pasangan = out.ayatSilangDocs.map((d) => [d.customerNo, d.chequeAmount, d.detailInvoice.map((x: { invoiceNo: string; paymentAmount: number }) => `${x.invoiceNo}:${x.paymentAmount}`).join(" ")]);
    assert.deepEqual(pasangan, [
        ["C-ALF052-UN", 1445515, "INV/2609/UN00142:1445515"], ["C-ALF052-DLP", -1445515, "RJN/2611/DL00084:-1445515"],
        ["C-AL0063-M1", 400000, "INV/2609/M101092:400000"], ["C-AL0063-KN", -400000, "RJN/2610/KN00061:-400000"],
        ["C-AL0063-M1", 300000, "INV/2609/M101092:300000"], ["C-AL0063-AB", -300000, "RJN/2610/AB00266:-300000"],
    ], "RJN yang sudah terpakai (M100433, sisa 0) tidak disentuh");
});

test("keterangan ayat silang dengan ratusan RJN dipotong (NKA ±2.600 huruf)", () => {
    const daftar = `RJN/2610/${Array.from({ length: 200 }, (_, i) => `KN${String(i).padStart(5, "0")}`).join(",")}`;
    const rows = [{ "Code Outlet": "C-AL0063", "No. Nota": "INV/X", "Pot. RT Gt": 1000, "No.RJS RT Gt": daftar }];
    const out = alokasikan(rows, { trxDate: "2026-11-25", peta: PETA, returMap: peta(`DOC|${daftar}`, [rjn("RJN/2610/KN00000", -1000, "C-AL0063-KN")]),
        invoiceBranchMap: new Map([["INV/X", { customerNo: "C-AL0063-M1", branchId: 1, outstanding: 1000 }]]), invoiceLookupDebugMap: new Map() });
    assert.equal(out.ayatSilangDocs.length, 2);
    for (const d of out.ayatSilangDocs) assert.ok(String(d.description).length <= 160, String(d.description).length);
});

test("selisih pembulatan tidak tertinggal sendirian di pelunasan Kas saat semua retur pindah ke ayat silang (putar ulang 26/11 CL00085, GD01905)", () => {
    const rows = [
        { "Code Outlet": "C-CIT040", "No. Nota": "INV/2611/CL00085", "Pot. RT Gt": 55150, "No.RJS RT Gt": "RJN/2611/M100187" },   // RJN 55.150,10 > sisa 55.150
        { "Code Outlet": "C-BA0003", "No. Nota": "INV/2607/GD01905", "Pot. RT Gt": 3000, "No.RJS RT Gt": "RJN/2610/CL00034" },    // sisa faktur 3.000,28
    ];
    const returMap = new Map([
        ...peta("DOC|RJN/2611/M100187", [rjn("RJN/2611/M100187", -55150.1, "C-CIT040-M1")]),
        ...peta("DOC|RJN/2610/CL00034", [rjn("RJN/2610/CL00034", -3000, "C-BA0003-CL")]),
    ]);
    const invoiceBranchMap = new Map<string, Record<string, unknown>>([
        ["INV/2611/CL00085", { customerNo: "C-CIT040-CL", branchId: 1, outstanding: 55150 }],
        ["INV/2607/GD01905", { customerNo: "C-BA0003-GD", branchId: 1, outstanding: 3000.28 }],
    ]);
    const out = alokasikan(rows, { trxDate: "2026-11-26", peta: PETA, returMap, invoiceBranchMap, invoiceLookupDebugMap: new Map() });
    assert.deepEqual([...out.groupedMap.values()].flatMap((s) => s.detailInvoice), [], "tidak ada baris faktur Kas berisi selisih saja");
    const faktur = out.ayatSilangDocs.filter((d) => d.chequeAmount > 0).map((d) => [d.chequeAmount, d.detailInvoice[0]]);
    assert.equal(faktur.length, 2);
    assert.equal(faktur[0][0], 55150.1);
    assert.ok(Math.abs(faktur[0][1].paymentAmount - 55150) < 1e-6, "faktur terbayar tepat sisanya");
    assert.ok(Math.abs(faktur[0][1].detailDiscount[0].amount + 0.1) < 1e-6 && faktur[0][1].detailDiscount[0].accountNo === "600136");
    assert.ok(Math.abs(faktur[1][1].paymentAmount - 3000.28) < 1e-6 && Math.abs(faktur[1][1].detailDiscount[0].amount - 0.28) < 1e-6);
    assert.deepEqual(out.ayatSilangDocs.filter((d) => d.chequeAmount < 0).map((d) => d.chequeAmount), [-55150.1, -3000], "RJN habis terpakai");
});

/* Celah 4A (27 Nov 2026): Tinjau 25NKA 15.45 bersamaan penyegaran kasir → pencarian 3 faktur galat (sisa Accurate 0 = sudah diinput admin)
 * → dulu baris jalan terus TANPA cek "sudah di Accurate" dan disiapkan kirim sesuai berkas (atas pelanggan C-ALF052 tanpa sufiks). */
test("4A: berkas ber-Saldo + faktur gagal dibaca → ditahan FAKTUR_TAK_TERBACA, tidak dikirim; tanpa Saldo tetap perilaku lama", async () => {
    const { parsePelunasan } = await import("./parser.ts");
    const { buatEmulator } = await import("./uji/emulator-accurate.ts");
    const { barisUnggah, AKUN_AWAL } = await import("../pelunasan-wizard.ts");
    const fk = (number: string, primeOwing: number) => ({ id: Number(number.slice(-3)), number, primeOwing, branch: { id: 1, name: "B" }, customer: { customerNo: "C-ALF052-M2" } });
    const emu = buatEmulator({
        salesInvoice: [fk("INV/2608/M200309", 0), fk("INV/2608/M200400", 300000), fk("INV/2608/M200305", 80000)],
        salesReturn: [], galat: ["M200309", "M200305"],
    });
    const rows = [
        { "Code Outlet": "C-ALF052", "No. Nota": "INV/2608/M200309", "Saldo": 500000, "Trf": 500000, "Ket. Trf": "TF MAYBANK 25/11" }, // galat, sudah lunas
        { "Code Outlet": "C-ALF052", "No. Nota": "INV/2608/M200400", "Saldo": 300000, "Trf": 300000, "Ket. Trf": "TF MAYBANK 25/11" }, // terbaca, belum
        { "Code Outlet": "C-ALF052", "No. Nota": "INV/2608/M200305", "Trf": 80000, "Ket. Trf": "TF MAYBANK 25/11" },                    // galat, tanpa Saldo
    ];
    const out = await parsePelunasan(rows, { trxDate: "2026-11-25", isKeySaved: true, peta: PETA, accurateFetch: emu.accurateFetch as never });
    assert.deepEqual(out.counts.skipped.map((d) => [d.row, d.reason, d.invoiceNo]), [[1, "FAKTUR_TAK_TERBACA", "INV/2608/M200309"]]);
    assert.match(out.counts.skipped[0].detail ?? "", /tidak terbaca dari Accurate \(gagal saat membaca\).*Ulangi pratinjau/);
    const faktur = out.payload.flatMap((s) => s.detailInvoice.map((d: { invoiceNo: string }) => d.invoiceNo));
    assert.deepEqual(faktur.sort(), ["INV/2608/M200305", "INV/2608/M200400"], "dulu: M200309 ikut dikirim Rp500.000 atas C-ALF052");
    // Jejak Hermes: perlu_cek (dinilai Hermes), bukan "dilewati" (diabaikan Hermes).
    assert.deepEqual(barisUnggah(rows, out, AKUN_AWAL).map((b) => b.status), ["perlu_cek", "diproses", "diproses"]);

    // 429 (proxy sudah mengulang 4×): petunjuk "Accurate sibuk" — teks galat mentah TIDAK disalin ke detail (bisa memuat isi jawaban proxy).
    const sibuk = alokasikan([rows[0]], { trxDate: "2026-11-25", peta: PETA, returMap: new Map(), invoiceBranchMap: new Map(),
        invoiceLookupDebugMap: new Map([["INV/2608/M200309", { found: false, lookupSource: "ERROR", error: "HTTP 429 melebihi toleransi 8 request per detik token=rahasia" }]]) });
    assert.match(sibuk.dilewati[0].detail ?? "", /Accurate sibuk/);
    assert.doesNotMatch(sibuk.dilewati[0].detail ?? "", /rahasia/);
    // Faktur terbaca tetapi primeOwing kosong = sama-sama tak terbaca (fail-closed).
    const tanpaSisa = alokasikan([rows[0]], { trxDate: "2026-11-25", peta: PETA, returMap: new Map(), invoiceLookupDebugMap: new Map(),
        invoiceBranchMap: new Map([["INV/2608/M200309", { customerNo: "C-ALF052-M2", branchId: 1, outstanding: null }]]) });
    assert.deepEqual(tanpaSisa.dilewati.map((d) => d.reason), ["FAKTUR_TAK_TERBACA"]);
    assert.equal(tanpaSisa.groupedMap.size, 0);
});

test("4D: akun Accurate tanpa hak Lihat Retur Penjualan → peringatan jelas di Tinjau, bukan sekadar 'retur belum ditemukan'", async () => {
    const { parsePelunasan } = await import("./parser.ts");
    const pesan: string[] = [];
    const fetchTanpaHak = async (path: string) => {
        if (path.includes("sales-return")) throw new Error("Anda tidak memiliki hak Aktif / Buat / Ubah / Hapus / Lihat Retur Penjualan");
        return { s: true, d: [], sp: { pageCount: 1 } };
    };
    const rows = [{ "Code Outlet": "C-X0001", "No. Nota": "INV/2611/CS00001", "Tunai": 90000, "No.SRB Rt Ktr": "SRB 2676.01", "Pot.RT Ktr": 10000 }];
    await parsePelunasan(rows, { trxDate: "2026-11-26", isKeySaved: true, peta: PETA, accurateFetch: fetchTanpaHak as never,
        lapor: (jenis, p) => { if (jenis === "warning") pesan.push(p); } });
    assert.ok(pesan.some((p) => /1 referensi retur tidak bisa dicari: akun Accurate yang sedang dipakai belum punya izin Lihat Retur Penjualan/.test(p)), pesan.join(" | "));
    // Galat lain (mis. jaringan) tidak memicu kalimat hak akses.
    const lain: string[] = [];
    await parsePelunasan(rows, { trxDate: "2026-11-26", isKeySaved: true, peta: PETA, accurateFetch: (async () => { throw new Error("HTTP 502"); }) as never,
        lapor: (jenis, p) => { if (jenis === "warning") lain.push(p); } });
    assert.ok(!lain.some((p) => /izin Lihat Retur/.test(p)));
});

test("PERLU_CEK: keterangan memuat riwayat pelunasan FAKTUR itu (tanggal berapa pun, tanpa kode pelanggan) + tanda dugaan input dobel (P.27-11-2026 INV/2610/HZ02233)", async () => {
    const { parsePelunasan } = await import("./parser.ts");
    // Bentuk nyata sales-invoice/detail.do (5 Des 2026): receiptHistory per faktur. 15105 = cicilan nilai lain (bukan dobel); 16019/16020 = dobel.
    const h = (historyNumber: string, historyDate: string, historyAmount: number, batal = false) => ({ historyNumber, historyDate, historyAmount,
        historyPaymentName: "Tunai", historyPaymentId: "CASH_OTHER", historyIsVoidReceipt: batal, approvalStatus: "APPROVED", id: 1 });
    const riwayat = [h("110102.2026.07.00001", "01/07/2026", 800000), h("110102.2026.11.15105", "25/11/2026", 800000),
        h("110102.2026.11.16019", "28/11/2026", 700000), h("110102.2026.11.16020", "28/11/2026", 700000), h("110102.2026.11.16021", "28/11/2026", 700000, true)];
    const kueri: string[] = [];
    const fetch = async (path: string, _m: string, q?: unknown) => {
        const p = (q ?? {}) as Record<string, unknown>;
        kueri.push(path);
        if (path === "/api/sales-invoice/detail.do") return p.number === "INV/2610/HZ02233" ? { s: true, d: { number: p.number, receiptHistory: riwayat } } : { s: false, d: ["Faktur Penjualan tidak tepat"] };
        if (p["filter.number.val[0]"] === "INV/2610/HZ02233") return { s: true, d: [{ number: "INV/2610/HZ02233", primeOwing: 6396469.83, customer: { customerNo: "C-SI0054-HZ" }, branch: { id: 1, name: "B" } }] };
        return { s: true, d: [] };
    };
    const rows = [{ "Code Outlet": "C-SI0054", "No. Nota": "INV/2610/HZ02233", "Saldo": 7796470.06, "Tunai": 700000 }];
    const out = await parsePelunasan(rows, { trxDate: "2026-11-27", isKeySaved: true, peta: PETA, accurateFetch: fetch as never });
    assert.equal(out.payload.length, 0, "tetap tidak dikirim");
    const d = out.counts.skipped[0];
    assert.equal(d.reason, "PERLU_CEK");
    assert.match(d.detail ?? "", /Riwayat pelunasan faktur di Accurate: 110102\.2026\.07\.00001 \(01\/07\/2026, Tunai\) Rp 800\.000; .*110102\.2026\.11\.16019 \(28\/11\/2026, Tunai\) Rp 700\.000; 110102\.2026\.11\.16020 \(28\/11\/2026, Tunai\) Rp 700\.000\. Dugaan diinput dua kali: 110102\.2026\.11\.16019, 110102\.2026\.11\.16020 \(tanggal & nilai sama\)\./,
        "dulu hanya 60 hari: pelunasan Juli tidak tampak");
    assert.doesNotMatch(d.detail ?? "", /16021/, "pelunasan batal tidak ditulis");
    assert.doesNotMatch((d.detail ?? "").split("dua kali:")[1] ?? "", /15105|00001/, "nilai sama beda tanggal (cicilan) bukan dobel");
    assert.ok(!kueri.includes("/api/sales-receipt/list.do"), "tidak lagi mencari lewat pelanggan");
    // Galat baca riwayat: Tinjau tetap jalan, keterangan menyebutnya.
    const galat = await parsePelunasan(rows, { trxDate: "2026-11-27", isKeySaved: true, peta: PETA,
        accurateFetch: (async (path: string, m: string, q?: unknown) => (path.endsWith("/detail.do") ? Promise.reject(new Error("429")) : fetch(path, m, q))) as never });
    assert.match(galat.counts.skipped[0].detail ?? "", /Riwayat pelunasan faktur tidak terbaca \(429\)/);
    // Bentuk tak dikenal (receiptHistory hilang — field tidak terdokumentasi resmi) = tidak terbaca, BUKAN "belum ada".
    const tanpa = await parsePelunasan(rows, { trxDate: "2026-11-27", isKeySaved: true, peta: PETA,
        accurateFetch: (async (path: string, m: string, q?: unknown) => (path.endsWith("/detail.do") ? { s: true, d: { number: "INV/2610/HZ02233" } } : fetch(path, m, q))) as never });
    assert.match(tanpa.counts.skipped[0].detail ?? "", /tidak terbaca \(isi riwayat pelunasan tidak dikenali\)/);
});

test("pelanggan dari faktur (5 Des 2026): Code Outlet salah tulis tetapi CUSTOMER {kode} cocok → pelanggan faktur; berspasi di Accurate → cocok; pelanggan lain → PERLU_CEK", async () => {
    const { nomorCek } = await import("./alokasi.ts");
    const f = (no: string, customerNo: string, customerName = "") => [no, { invoiceNo: no, customerNo, customerName, branchId: 1, branchName: "B", outstanding: 4412510 }] as const;
    const rows = [
        { "Code Outlet": "C-KRI007", "CUSTOMER": 'ANDIEKA ANUGRAH HASAL "MTR" {C-AND070}', "No. Nota": "INV/2612/HZ00077", "Saldo": 4412510, "Tunai": 2450000 },
        { "Code Outlet": "C-RS001", "CUSTOMER": "R SHOP KOSMETIK {C-RS001}", "No. Nota": "INV/2611/KN00737", "Saldo": 4412510, "Trf": 179900, "Ket.Trf": "TF MAYBANK (179,900) 3/12" },
        { "Code Outlet": "C-KRI007", "CUSTOMER": 'KRISTIANUS BAHARI "MTRS" {C-KRI007}', "No. Nota": "INV/2612/HZ00099", "Saldo": 4412510, "Tunai": 100000 },
        { "Code Outlet": "C-FIT017", "No. Nota": "INV/2611/MS00468", "Saldo": 4412510, "BG": 4400000,
            "Ket.BG": "BG CIMB NIAGA BAG564697 (28,400,000) 19/12 , BG CIMB NIAGA BAG564696 (28,400,000) 17/12" },
    ];
    const invoiceBranchMap = new Map<string, Record<string, unknown>>([f("INV/2612/HZ00077", "C-AND070-HZ"), f("INV/2611/KN00737", "C-R S001-KN"),
        f("INV/2612/HZ00099", "C-AND070-HZ", 'ANDIEKA ANUGRAH HASAL "MTR" {C-AND070}'), f("INV/2611/MS00468", "C-FIT017-MS")]);
    const { groupedMap, dilewati } = alokasikan(rows, { trxDate: "2026-12-04", peta: PETA, returMap: new Map(), invoiceBranchMap, invoiceLookupDebugMap: new Map() });
    const sr = [...groupedMap.values()];
    assert.deepEqual(sr.map((s) => [s.customerNo, s.detailInvoice[0].invoiceNo]),
        [["C-AND070-HZ", "INV/2612/HZ00077"], ["C-R S001-KN", "INV/2611/KN00737"], ["C-FIT017-MS", "INV/2611/MS00468"]],
        "dulu: C-KRI007 / C-RS001 polos → riwayat galat → 'potensi ganda'");
    assert.deepEqual(dilewati.map((d) => [d.invoiceNo, d.reason]), [["INV/2612/HZ00099", "PERLU_CEK"]]);
    assert.match(dilewati[0].detail ?? "", /Pelanggan berbeda: berkas Code Outlet C-KRI007, CUSTOMER \{C-KRI007\}; faktur di Accurate milik C-AND070-HZ \(ANDIEKA/);
    // No. Cek ≤ 50 huruf (Accurate menolak lebih): dua BG → nomornya saja.
    assert.equal(sr[2].chequeNo, "BAG564697, BAG564696");
    assert.equal(nomorCek("BG BCA EE 510434 (65,744,627) 4/12"), "BG BCA EE 510434 (65,744,627) 4/12", "≤ 50 huruf tetap apa adanya");
    assert.equal(nomorCek("x".repeat(80)).length, 50, "tanpa nomor: dipotong 50");
});
