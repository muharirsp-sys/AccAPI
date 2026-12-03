/* Robot tulis Dome. Bentuk HTML di bawah meniru layar Dome 0.6.11 yang dibaca 1 Des 2026 (nama isian, kelas, id, baris tooltip
   bertabel `hide`), dengan data karangan. Isian robot terhadap halaman NYATA hari itu sudah dicocokkan sekali dengan isian yang
   diterima Dome (42 kredit, 10 alokasi, 49 approve, LP-21263 251,8706 kg, pick list/slip/konfirmasi/despatch). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { aturProses, bacaProses, formatUang, isiAlokasi, isiApprove, isiKredit, isiLoadPlan, isianForm, pesanWaSales, prosesDome, putaranBerikut, putaranProsesDome, putuskanTahanan, simpanHpSales, slotJatuhTempo } from "./dome651-proses.ts";

const peta = (isian: [string, string][]) => Object.fromEntries(isian);

// ---------- pembentuk layar ----------
/** `kurang` = SO punya barang kurang/kosong (kolom "Kurang" layar Approve). */
type So = { id: number; so: string; idx: string; nilai: number; alokasi?: boolean; kurang?: boolean };
const rupiah = (n: number) => n.toLocaleString("en-US");

/** Bentuk baris layar Cek kredit 1 Des 2026: tr `<n>_first` (toko, SO, sales, nilai, radio), baris alasan tolak, tr `<toko>_second` (kredit). */
const layarKredit = (daftar: So[]) => `<form name="form" method="post" id="credit_check_list" action="/dome651.php/accountsApproval/creditCheckUpdate"><table>
<thead><tr><th>No.</th><th>Retailer/Outlet</th><th>Sales Order</th><th>Sales representatif</th></tr></thead><tbody id="table_list">
${daftar.map((s, n) => { const lc = s.idx.split("-")[0]; return `<tr id="${n + 1}_first" class="dataRowOdd"> <td>${n + 1}</td> <td>TOKO ${s.id}_C-T${s.id} (<a href="/dome651.php/maintenanceRetailer/retailerView/id/9">A${s.id}</a>)</td> <div class="so_list"> <td>SUPER</td> <td>PT Heinz ABC Indonesia</td>
<td><div id="so_number_${s.idx}"><a href="/dome651.php/administrationSales/soView/id/${s.id}">${s.so}</a></div></td> <td>SALES ${s.id}_M-S${s.id}</td> <td>03.12.2026</td> <td> <span id="so_list_${s.idx}_amount">${rupiah(s.nilai)}</span></td>
<td><input type="radio" class="approve" name="credit_check_${s.idx}" id="credit_check_${s.idx}_approve" value="approve" /></td>
<td><input type="radio" class="reject" name="credit_check_${s.idx}" value="reject" /></td>
<td><input type="radio" class="nothing" name="credit_check_${s.idx}" value="nothing" checked="checked" /></td></tr>
<tr class="dataRowOdd" style="display: none;"><td colspan="100%"><select name="rejection_reasons[sales_order][${s.id}]" disabled="disabled"><option value="3">803 (Outstanding Invoice)</option><option value="11">908 (AR Issue)</option></select></td></tr>
<input type="hidden" id="so_amount_${s.idx}" name="so_amount_${s.idx}" value="${rupiah(s.nilai)}">
<input type="hidden" id="${s.idx}_line_receivables" name="${s.idx}_line_receivables" value="0.00">
<input type="hidden" name="sales_orders[${s.idx}]" value="${s.id}">
<tr id="${lc}_second" class="dataRowOdd"><td colspan="9"><fieldset><span id="${lc}_credit_limit"> 2,000,000 </span>&nbsp;<span id="${lc}_overdue_amount"> 300,000&nbsp;&nbsp; </span>
<span id="${lc}_receivables"> 1,500,000 </span><span id="${lc}_credit_balance"> 500,000 </span></fieldset>
<input type="hidden" id="${lc}_retailer_receivables_sum" name="${lc}_retailer_receivables_sum" value="0">
<input type="hidden" id="${lc}_retailer_discretionary_credit_balance" name="${lc}_retailer_discretionary_credit_balance" value="-1,000">
<input type="hidden" id="${lc}_sell_precision" value="0"></td></tr>`; }).join("\n")}
</tbody></table><input type="submit" name="process" value="Proses" /></form>`;
const putus = (aksi: "lanjut" | "batal", jenis: "kredit" | "stok", ...id: number[]) =>
    id.map((satu) => [`${jenis}:${satu}`, { soId: String(satu), so: `SO-${satu}-HH`, jenis, aksi, oleh: "uji", waktu: "" }] as const);
const peta2 = (...isi: ReturnType<typeof putus>[]) => new Map(isi.flat());

const UOM = `<span id="unit_of_measurement_raw_quantities" class="hide">{"7":[{"2":1},{"1":12}]}</span>`;
const barisAlokasi = (line: number, so: string, pesan: number) => `<tr><td> ${so} <input type="hidden" name="sales_order_items[${line}][product_id]" id="sales_order_items_${line}_product_id" value="11" />
<input type="hidden" name="sales_order_items[${line}][packing_configuration_id]" id="sales_order_items_${line}_packing_configuration_id" value="7" /></td>
<td><input type="hidden" name="sales_order_items_${line}" id="sales_order_items_${line}" value="${pesan}" class="sales_order_items_ordered_quantity_11" /></td>
${[["1", "1"], ["2", "0"]].map(([uom, urutan]) => `<td><input type="text" name="sales_order_items[${line}][quantities][${uom}][quantity]" id="sales_order_items_${line}_quantities_${uom}_quantity" value="0" class="sales-order-items-unit-of-measurement-quantity-input" size="4" />
<input type="hidden" name="sales_order_items[${line}][quantities][${uom}][previous_quantity]" id="sales_order_items_${line}_quantities_${uom}_previous_quantity" value="0" />
<input type="hidden" name="sales_order_items[${line}][quantities][${uom}][unit_of_measurement_id]" id="sales_order_items_${line}_quantities_${uom}_unit_of_measurement_id" value="${uom}" />
<input type="hidden" name="sales_order_items[${line}][quantities][${uom}][unit_of_measurement_index_key]" id="sales_order_items_${line}_quantities_${uom}_unit_of_measurement_index_key" value="${urutan}" /></td>`).join("")}</tr>`;
/** Antrean kosong = seperti layar nyata 3 Des 2026: tanpa baris, tanpa stok, dan TANPA tombol "Alokasi". */
const layarAlokasi = (stok: number, baris: string[]) => `${UOM}<form method="post" action="/dome651.php/administrationSales/allocateSO"><table>
<input type="button" name="auto_allocate" id="auto_allocate" value="Auto Allocate" class="button-s" />
${baris.length ? `<input type="hidden" name="original_stock_quantity_on_hand[11]" id="original_stock_quantity_on_hand_11" value="${stok}" class="original_stock_quantity_elements" />
<input type="hidden" name="stock_quantity_on_hand[11]" id="stock_quantity_on_hand_11" value="${stok}" />` : ""}
${baris.join("\n")}</table><div align="center">${baris.length ? `<input type="submit" name="allocate" value="Alokasi" />` : " "}</div><input type="hidden" name="company_principal" value="1_1" /></form>`;

const layarApprove = (daftar: So[]) => `<form method="post" action="/dome651.php/administrationSales/approveSO"><input type="hidden" name="principal_id" id="principal_id" value="-1" />
<table><tr><th>No.</th><th>Perusahaan</th><th>Prinsipal</th><th>SO #</th><th>Sales representative</th><th>Tanggal SO Tgl delivery</th><th>Retailer/Outlet</th><th>Updated</th><th>Value</th><th>Alasan</th></tr>
${daftar.map((s, n) => `<tr class="dataRow${n % 2 ? "Odd" : "Even"}"><td>${n + 1}</td><td>SUPER</td><td>PT Heinz ABC Indonesia</td><td><a href="/dome651.php/administrationSales/soView/id/${s.id}">${s.so}</a></td><td>LILIS</td><td>03.12.2026<br>03.12.2026</td>
<td><div class="ToolText"><table class="hide"><tr><td>JL. CONTOH 1</td></tr></table> TOKO ${n}</div></td><td align="center">0</td><td align="right">${rupiah(s.nilai)} </td><td align="center">Active</td>
<td align="center">${s.kurang ? `<div class="ToolText"><table class="hide"><thead><tr><th>SKU</th><th>Asli</th><th>Order</th><th>Confirm</th></tr></thead><tbody><tr><td>612159</td><td>2</td><td>2</td><td>0</td></tr><tr><td>150350</td><td>3</td><td>3</td><td>1</td></tr></tbody></table> X</div>` : " "}</td>
<td><input type="radio" name="sales_orders[${s.id}]" id="sales_orders_${s.id}_approve" value="approve" class="approve" /></td>
<td><input type="radio" name="sales_orders[${s.id}]" id="sales_orders_${s.id}_reject" value="reject" class="reject" /></td>
<td><input type="radio" name="sales_orders[${s.id}]" id="sales_orders_${s.id}_do_nothing" value="do_nothing" class="nothing" checked="checked" /></td></tr>
<tr class="dataRowEven" style="display:none"><td colspan="100%"><select name="rejection_reasons[sales_order][${s.id}]" disabled="disabled"><option value="4">901 (Different Price)</option><option value="9">906 (Minimum invoice)</option><option value="10">907 (Out of stock)</option></select></td></tr>`).join("\n")}
</table><div align="center"><input type="submit" name="process" value="Proses" /></div></form>`;

const layarLoadPlan = (daftar: So[], to = false) => `<form method="post" action="/dome651.php/warehouseOutbound/outLoadplan">
<select name="principal_id" id="principal_id"><option value="1" selected="selected">PT Heinz ABC Indonesia</option></select>
<select name="sales_representative"><option value="-1" selected="selected">Semua</option><option value="5">A</option></select>
<input type="hidden" name="base_url" id="base_url" value="https://dome651.sites.lcalink.com/dome651.php/" /><input type="submit" name="refresh" value="Refresh" class="button-s" />
<input type="text" name="truck" id="truck" value="" /><select name="driver_code" id="driver_code"><option value="D001" title="Driver" type="2">D001</option></select>
<input type="hidden" name="driver_code_update" value="" /><input type="text" name="driver" id="driver" value="" /><input type="text" name="lpdate" id="lpdate" value="03.12.2026" />
<input type="checkbox" name="select_by_route" id="select_by_route" value="1" /><table>
${daftar.map((s, n) => `<tr class="dataRowOdd"><td><a href="/dome651.php/administrationSales/soView/id/${s.id}">${s.so}</a></td>
<td><input type="hidden" name="soWeight[${s.id}]" id="soWeight_${s.id}" value="${n ? "0.2" : "0.1"}" /></td><td><input type="hidden" name="soVolume[${s.id}]" id="soVolume_${s.id}" value="0.5" /></td>
<td><input type="checkbox" name="salesOrderDeliveryMethods[${s.id}][1]" id="salesOrderDeliveryMethods_${s.id}_1" value="1" class="checkbox" /></td></tr>`).join("\n")}
${to ? `<tr><td>TO-9-HH<input type="hidden" name="toWeight[9]" value="5" /><input type="checkbox" name="transferOrderDeliveryMethods[9][1]" value="1" class="checkbox" /></td></tr>` : ""}
</table><input type="hidden" name="totalWeight" id="totalWeight" value="0" /><input type="hidden" name="totalVolume" id="totalVolume" value="0" />
<input type="submit" name="create" value="Buat load plan" /></form>`;

type Lp = { id: number; heinz: boolean };
const layarPickRelease = (daftar: Lp[]) => `<form method="get" action="/dome651.php/warehouseOutbound/outPickrelease"><select name="principal_id"><option value="1">PT Heinz ABC Indonesia</option></select><input type="submit" name="Refresh" value="Refresh" /></form>
<form method="post" action="/dome651.php/warehouseOutbound/pickReleaseLP"><table id="data"><thead><tr><td>No. LP</td><td>Tanggal LP</td><td>Prinsipal</td><td>Rute #</td><td>Status</td></tr></thead>
${daftar.map((lp) => `<tr rowspan="2" class="dataRowOdd"><td><a href="/dome651.php/warehouseOutbound/lpView/id/${lp.id}">LP-${lp.id}</a></td><td>03.12.2026</td><td>${lp.heinz ? "PT Heinz ABC Indonesia" : ""}</td><td>${lp.heinz ? "404001-001" : "NONE"}</td>
<td align="center"><input type="checkbox" name="loadPlans[${lp.id}]" id="loadPlans_${lp.id}" value="${lp.id}" class="checkbox" /></td></tr>`).join("\n")}
</table><div align="center"><input type="submit" name="replenishForLoadPlans" value="Replenish" class="button_s" />
<select name="type" id="type"><option value="9">Tagihan</option><option value="8">Load plan masing-masing</option><option value="10">Load plan konsolidasi</option></select>
<input type="submit" name="pickStrategyConsolidatedPicks" value="Pick konsolidasi" class="button_s" /><input type="submit" name="pickStrategyInvoicePicks" value="Pick per tagihan" class="button_s" /></div></form>`;
const layarGudang = (aksi: string, metode: string, kotak: string, baris: { nilai: number; teks: string }[], tambahan = "", tombol = "confirm", label = "Konfirmasi") =>
    `<form method="${metode}" action="/dome651.php/warehouseOutbound/${aksi}">${tambahan}<table><tr><th>No</th></tr>
${baris.map((b) => `<tr class="dataRowOdd"><td>${b.teks}</td><td><input type="checkbox" name="${kotak}" id="x_${b.nilai}" value="${b.nilai}" class="checkbox" /></td></tr>`).join("\n")}
</table><input type="submit" name="${tombol}" value="${label}" /></form>`;

// ---------- fungsi murni ----------

test("isianForm: urutan DOM, radio/centang/select menurut aturan, disabled & tanpa nama dilewati, tombol hanya yang ditekan", () => {
    const form = `<form action="/x/y"><input type="hidden" name="a" value="1&amp;2"><input type="text" id="tanpa-nama" value="z">
<input type="radio" name="r" value="satu" checked="checked"><input type="radio" name="r" value="dua"><input type="checkbox" name="c" value="9" checked>
<input type="checkbox" name="d"><select name="s"><option value="p">P</option><option value="q" selected="selected">Q</option></select>
<select name="mati" disabled="disabled"><option value="1">1</option></select><input type="text" name="nonaktif" value="x" disabled>
<input type="submit" name="simpan" value="Simpan"><input type="submit" name="lain" value="Lain"><input type="button" name="tombol_js" value="JS"></form>`;
    assert.deepEqual(isianForm(form, { tombol: "simpan" }), [["a", "1&2"], ["r", "satu"], ["c", "9"], ["s", "q"], ["simpan", "Simpan"]]);
    assert.deepEqual(isianForm(form, { tombol: "lain", radio: () => "dua", centang: (n) => n === "d" ? true : n === "c" ? false : undefined, pilih: (n) => n === "mati" ? "1" : undefined }),
        [["a", "1&2"], ["r", "dua"], ["d", "on"], ["s", "q"], ["mati", "1"], ["lain", "Lain"]]);
    assert.throws(() => isianForm(form, { tombol: "tidak-ada" }), /Tombol tidak-ada tidak ada/);
    assert.throws(() => isianForm(form, { tombol: "simpan", radio: () => "tiga" }), /Pilihan "tiga" tidak ada di r/);
    assert.throws(() => isianForm(form, { tombol: "simpan", pilih: (n) => n === "s" ? "zz" : undefined }), /Pilihan "zz" tidak ada di s/);
});

const TIGA_KREDIT: So[] = [{ id: 1, so: "SO-1-HH", idx: "18_1-0", nilai: 300_000 }, { id: 2, so: "SO-2-HH", idx: "18_1-1", nilai: 400_000 },
    { id: 3, so: "SO-3", idx: "70_1-0", nilai: 100_000 }];

test("kredit tanpa keputusan: semua DITAHAN dengan rincian untuk capture ke sales, tidak ada yang dikirim", () => {
    const { isian, lanjut, batal, tahan } = isiKredit(layarKredit(TIGA_KREDIT));
    assert.deepEqual([isian, lanjut, batal], [[], [], []]);
    assert.deepEqual(tahan.map((t) => [t.soId, t.so, t.jenis, t.toko, t.sales, t.nilai]), [
        ["1", "SO-1-HH", "kredit", "TOKO 1_C-T1", "SALES 1_M-S1", 300000], ["2", "SO-2-HH", "kredit", "TOKO 2_C-T2", "SALES 2_M-S2", 400000],
        ["3", "SO-3", "kredit", "TOKO 3_C-T3", "SALES 3_M-S3", 100000], // nomor SO tanpa akhiran -HH (uji 3 Des)
    ]);
    assert.deepEqual(tahan[0].rincian, ["Batas kredit Rp2.000.000", "Piutang Rp1.500.000", "Terlambat Rp300.000", "Saldo kredit Rp500.000"]);
});

test("kredit diputus: lanjut = approve (JS layar), batal = tolak 803, sisanya tetap Biarkan", () => {
    const { isian, lanjut, batal, tahan } = isiKredit(layarKredit(TIGA_KREDIT), peta2(putus("lanjut", "kredit", 1), putus("batal", "kredit", 2)));
    const p = peta(isian);
    assert.deepEqual([lanjut.map((t) => t.so), batal.map((t) => t.so), tahan.map((t) => t.so)], [["SO-1-HH"], ["SO-2-HH"], ["SO-3"]]);
    assert.deepEqual([p["credit_check_18_1-0"], p["credit_check_18_1-1"], p["credit_check_70_1-0"], p["rejection_reasons[sales_order][2]"]], ["approve", "reject", "nothing", "3"]);
    assert.ok(!("rejection_reasons[sales_order][1]" in p) && !("rejection_reasons[sales_order][3]" in p));
    assert.deepEqual([p["18_1-0_line_receivables"], p["18_1-1_line_receivables"], p["70_1-0_line_receivables"]], ["300000", "0.00", "0.00"]);
    assert.equal(isian.find(([n]) => n === "18_1_retailer_discretionary_credit_balance")![1], "200000"); // 2jt − (1,5jt + 300rb)
});

test("kredit semua lanjut = Setujui Semua: jumlah berjalan per toko + saldo diskresi tanpa pemisah ribuan", () => {
    const { isian, lanjut } = isiKredit(layarKredit(TIGA_KREDIT), new Map(TIGA_KREDIT.map((s) => [`kredit:${s.id}`, { soId: String(s.id), so: s.so, jenis: "kredit" as const, aksi: "lanjut" as const, oleh: "uji", waktu: "" }])));
    const p = peta(isian);
    assert.deepEqual(lanjut.map((t) => t.soId), ["1", "2", "3"]);
    assert.deepEqual([p["credit_check_18_1-0"], p["credit_check_18_1-1"], p["credit_check_70_1-0"], p.process], ["approve", "approve", "approve", "Proses"]);
    assert.deepEqual([p["18_1-0_line_receivables"], p["18_1-1_line_receivables"], p["70_1-0_line_receivables"]], ["300000", "400000", "100000"]);
    // Nama kembar (satu blok per SO): jQuery('#id') menulis yang PERTAMA — jumlah berjalan 300rb lalu 700rb di isian pertama.
    const jumlah = isian.filter(([n]) => n === "18_1_retailer_receivables_sum").map(([, v]) => v);
    assert.deepEqual(jumlah, ["700000", "0"]);
    assert.equal(isian.find(([n]) => n === "18_1_retailer_discretionary_credit_balance")![1], "-200000"); // 2jt − (1,5jt + 700rb)
    assert.equal(p["70_1_retailer_discretionary_credit_balance"], "400000"); // 2jt − (1,5jt + 100rb)
    assert.ok(!isian.some(([n]) => n.startsWith("rejection_reasons")));
    assert.deepEqual([formatUang(-1234.5, 0), formatUang(1234.5, 2), formatUang(7, 2), formatUang(Number.NaN, 0)], ["-1234", "1234.50", "7.00", "0"]);
});

test("alokasi: Auto Allocate = FIFO per produk urut tampil, UOM terbesar dulu, stok & previous_quantity ikut seperti layar", () => {
    const html = layarAlokasi(30, [barisAlokasi(101, "SO-1-HH", 24), barisAlokasi(102, "SO-2-HH", 10)]);
    const { isian, so, kurang } = isiAlokasi(html, /<form[\s\S]*<\/form>/.exec(html)![0]);
    const p = peta(isian);
    assert.deepEqual(so, ["SO-1-HH", "SO-2-HH"]);
    assert.equal(kurang, 1);
    assert.deepEqual([p["sales_order_items[101][quantities][1][quantity]"], p["sales_order_items[101][quantities][2][quantity]"]], ["2", "0"]); // 24 = 2 CTN
    assert.deepEqual([p["sales_order_items[102][quantities][1][quantity]"], p["sales_order_items[102][quantities][2][quantity]"]], ["0", "6"]); // sisa 6 PC
    assert.deepEqual([p["sales_order_items[101][quantities][1][previous_quantity]"], p["sales_order_items[102][quantities][2][previous_quantity]"]], ["2", "6"]);
    assert.equal(p["stock_quantity_on_hand[11]"], "0");
    assert.equal(p["original_stock_quantity_on_hand[11]"], "30");
    assert.ok(!("auto_allocate" in p));
    assert.equal(p.allocate, "Alokasi");
    // Stok habis/negatif = semua 0 (IsInteger Dome membuang tanda minus), bukan angka negatif.
    const kosong = layarAlokasi(-5, [barisAlokasi(101, "SO-1-HH", 24)]);
    assert.deepEqual(isiAlokasi(kosong, /<form[\s\S]*<\/form>/.exec(kosong)![0]).isian.filter(([n]) => n.endsWith("[quantity]")).map(([, v]) => v), ["0", "0"]);
    assert.throws(() => isiAlokasi(html.replace(UOM, ""), /<form[\s\S]*<\/form>/.exec(html)![0]), /konfigurasi packing/);
});

test("approve: kolom Value dibaca lurus melewati tabel tooltip; < Rp75.000 ditolak (0 = stok kosong), alasan tepat sesudah pilihannya", () => {
    const { isian, setuju, tolak } = isiApprove(layarApprove([
        { id: 11, so: "SO-11-HH", idx: "", nilai: 75_000 }, { id: 12, so: "SO-12-HH", idx: "", nilai: 74_999 }, { id: 13, so: "SO-13-HH", idx: "", nilai: 0 },
    ]));
    assert.deepEqual(setuju.map((k) => [k.so, k.nilai]), [["SO-11-HH", 75000]]);
    assert.deepEqual(tolak.map((k) => [k.so, k.nilai, k.alasan]), [["SO-12-HH", 74999, "9"], ["SO-13-HH", 0, "10"]]);
    assert.deepEqual(isian, [["principal_id", "-1"], ["sales_orders[11]", "approve"], ["sales_orders[12]", "reject"],
        ["rejection_reasons[sales_order][12]", "9"], ["sales_orders[13]", "reject"], ["rejection_reasons[sales_order][13]", "10"], ["process", "Proses"]]);
    assert.throws(() => isiApprove(layarApprove([{ id: 1, so: "SO-1-HH", idx: "", nilai: 1 }]).replace("<th>Value</th>", "<th>Nilai</th>")), /Kolom Value/);
});

test("approve: SO dengan barang kurang DITAHAN sampai diputus; lanjut = aturan biasa (< Rp75.000 tetap ditolak), batal = 907", () => {
    const layar = layarApprove([
        { id: 14, so: "SO-14", idx: "", nilai: 120_000, kurang: true }, { id: 15, so: "SO-15-HH", idx: "", nilai: 90_000, kurang: true },
        { id: 16, so: "SO-16-HH", idx: "", nilai: 50_000, kurang: true }, { id: 17, so: "SO-17-HH", idx: "", nilai: 90_000, kurang: true },
        { id: 18, so: "SO-18-HH", idx: "", nilai: 80_000 },
    ]);
    const hasil = isiApprove(layar, 75_000, peta2(putus("lanjut", "stok", 15, 16), putus("batal", "stok", 17)));
    assert.deepEqual(hasil.tahan.map((t) => [t.so, t.jenis, t.toko, t.sales, t.nilai]), [["SO-14", "stok", "TOKO 0", "LILIS", 120000]]);
    assert.deepEqual(hasil.tahan[0].kurang, [{ sku: "612159", asli: 2, pesan: 2, dapat: 0 }, { sku: "150350", asli: 3, pesan: 3, dapat: 1 }]);
    assert.deepEqual(hasil.setuju.map((k) => k.so), ["SO-15-HH", "SO-18-HH"]);
    assert.deepEqual(hasil.tolak.map((k) => [k.so, k.alasan]), [["SO-16-HH", "9"], ["SO-17-HH", "10"]]);
    assert.deepEqual(hasil.diputus, ["stok:15", "stok:16", "stok:17"]);
    const p = peta(hasil.isian);
    assert.deepEqual([p["sales_orders[14]"], p["sales_orders[15]"], p["sales_orders[16]"], p["sales_orders[17]"], p["sales_orders[18]"]], ["do_nothing", "approve", "reject", "reject", "approve"]);
    // Semua SO bermasalah dan belum ada keputusan = tidak ada yang dikirim.
    const diam = isiApprove(layarApprove([{ id: 14, so: "SO-14", idx: "", nilai: 120_000, kurang: true }]));
    assert.deepEqual([diam.isian, diam.tahan.length], [[], 1]);
});

test("approve gagal tertutup: kolom Kurang terisi tanpa rincian yang terbaca = berhenti, bukan dianggap SO tanpa masalah", () => {
    const berubah = layarApprove([{ id: 14, so: "SO-14", idx: "", nilai: 120_000, kurang: true }]).replace("<th>Confirm</th>", "<th class=\"x\">Konfirmasi</th>");
    assert.throws(() => isiApprove(berubah), /Kolom Kurang SO-14 berisi "X" yang tidak terbaca/);
    // Sel Kurang kosong (SO tanpa masalah) tetap jalan; judul Confirm dengan atribut tetap dikenali.
    const atribut = layarApprove([{ id: 14, so: "SO-14", idx: "", nilai: 120_000, kurang: true }]).replace("<th>Confirm</th>", "<th align=\"center\">Confirm</th>");
    assert.equal(isiApprove(atribut).tahan.length, 1);
});

test("pesan WA sales: capture kredit + barang kurang (nama barang, SKU bila tak dikenal), minta jawaban per SO", () => {
    const kredit = isiKredit(layarKredit(TIGA_KREDIT.slice(0, 1))).tahan;
    const stok = isiApprove(layarApprove([{ id: 14, so: "SO-14", idx: "", nilai: 120_000, kurang: true }])).tahan;
    const teksWa = pesanWaSales("LILIS", [...kredit, ...stok], new Map([["612159", "ABC SAUS SAMBAL 24X135ML"]]));
    assert.match(teksWa, /^Halo LILIS, order Heinz berikut DITAHAN dulu:/);
    assert.match(teksWa, /1\. SO-1-HH · TOKO 1_C-T1 · Rp300\.000\n {3}MASALAH KREDIT: Batas kredit Rp2\.000\.000, Piutang Rp1\.500\.000, Terlambat Rp300\.000/);
    assert.match(teksWa, /2\. SO-14 · TOKO 0 · Rp120\.000\n {3}BARANG KURANG\/KOSONG:\n {3}- ABC SAUS SAMBAL 24X135ML: pesan 2, STOK KOSONG\n {3}- SKU 150350: pesan 3, hanya ada 1/);
    assert.match(teksWa, /LANJUT atau BATAL/);
});

test("load plan: semua SO dicentang, transfer order tidak; truk/supir kebiasaan admin; total = jumlah float seperti JS layar", () => {
    const { isian, so, id, to } = isiLoadPlan(layarLoadPlan([{ id: 21, so: "SO-21-HH", idx: "", nilai: 0 }, { id: 22, so: "SO-22-HH", idx: "", nilai: 0 }], true));
    const p = peta(isian);
    assert.deepEqual([so, id, to], [["SO-21-HH", "SO-22-HH"], ["21", "22"], 1]);
    assert.deepEqual([p["salesOrderDeliveryMethods[21][1]"], p["salesOrderDeliveryMethods[22][1]"], "transferOrderDeliveryMethods[9][1]" in p, "select_by_route" in p], ["1", "1", false, false]);
    assert.deepEqual([p.truck, p.driver, p.driver_code, p.lpdate, p.principal_id, p.sales_representative, p.create, "refresh" in p],
        ["dd1234", "rijal", "D001", "03.12.2026", "1", "-1", "Buat load plan", false]);
    assert.deepEqual([p.totalWeight, p.totalVolume], [String(0.1 + 0.2), "1"]);
});

test("antrean kosong = tidak ada kerja, bukan galat — layar kosong Dome tanpa tombol simpan (Alokasi 3 Des 2026)", () => {
    const kosongAlokasi = layarAlokasi(0, []);
    assert.ok(!kosongAlokasi.includes('name="allocate"'));
    assert.deepEqual(isiAlokasi(kosongAlokasi.replace(UOM, ""), /<form[\s\S]*<\/form>/.exec(kosongAlokasi)![0]), { isian: [], so: [], kurang: 0 });
    const tanpaTombol = (html: string, tombol: string) => html.replace(new RegExp(`<input type="submit" name="${tombol}"[^>]*>`), "");
    assert.deepEqual(isiKredit(tanpaTombol(layarKredit([]), "process")), { isian: [], lanjut: [], batal: [], tahan: [] });
    assert.deepEqual(isiApprove(tanpaTombol(layarApprove([]), "process")), { isian: [], setuju: [], tolak: [], tahan: [], tahanDiputus: [], diputus: [] });
    assert.deepEqual(isiLoadPlan(tanpaTombol(layarLoadPlan([]), "create")), { isian: [], so: [], id: [], to: 0 });
    // Ada dokumen tetapi tombolnya hilang = tetap galat (tata letak berubah), bukan dianggap kosong.
    assert.throws(() => isiApprove(tanpaTombol(layarApprove([{ id: 1, so: "SO-1-HH", idx: "", nilai: 90_000 }]), "process")), /Tombol process tidak ada/);
});

test("jadwal: slot terakhir yang sudah lewat hari ini (WITA), sekali per slot", () => {
    const jam = ["10:30", "13:30"];
    assert.equal(slotJatuhTempo(jam, new Date("2026-12-03T02:35:00Z")), "2026-12-03 10:30");
    assert.equal(slotJatuhTempo(jam, new Date("2026-12-03T02:35:00Z"), "2026-12-03 10:30"), null);
    assert.equal(slotJatuhTempo(jam, new Date("2026-12-03T02:00:00Z")), null);
    assert.equal(slotJatuhTempo(jam, new Date("2026-12-03T06:00:00Z"), "2026-12-03 10:30"), "2026-12-03 13:30");
});

// ---------- satu putaran terhadap Dome palsu yang berubah keadaannya ----------

/** `abaikan` = simpanan diterima tetapi layar tidak berubah; `putus` = simpanan terkirim lalu koneksi putus; `rusak` = layar tanpa form. */
function domePalsu(opsi: { abaikan?: string; putus?: string; rusak?: string } = {}) {
    const s = {
        kredit: [{ id: 1, so: "SO-1-HH", idx: "18_1-0", nilai: 200_000, alokasi: true }, { id: 2, so: "SO-2-HH", idx: "19_1-0", nilai: 120_000 }] as So[],
        alokasi: [] as So[], approve: [{ id: 3, so: "SO-3-HH", idx: "20_1-0", nilai: 50_000 }] as So[], loadplan: [] as So[],
        rilis: [{ id: 21261, heinz: false }] as Lp[], slip: [] as number[], daftar: [] as number[], despatch: [] as number[],
    };
    const tulis: { jalur: string; isi: string }[] = [];
    const semua: string[] = [];
    const dengan = (isi: string, status = 200) => new Response(isi, { status, headers: { "Set-Cookie": "dome651_session=a; path=/" } });
    const fetchPalsu = (async (url: string | URL, init?: RequestInit) => {
        const u = new URL(String(url));
        const jalur = u.pathname.replace("/dome651.php", "");
        const isi = new URLSearchParams(String(init?.body ?? u.search.slice(1)));
        const post = init?.method === "POST";
        semua.push(`${init?.method ?? "GET"} ${jalur}`);
        const catat = () => { tulis.push({ jalur, isi: String(isi) }); return jalur.endsWith(opsi.abaikan ?? "-"); };
        if (opsi.putus && jalur.endsWith(opsi.putus)) { tulis.push({ jalur, isi: String(isi) }); throw new TypeError("fetch failed"); }
        if (opsi.rusak && jalur.endsWith(opsi.rusak)) return dengan("<html>tata letak lain</html>");
        switch (jalur) {
            case "/logout": return dengan("", 302);
            case "/accountsApproval/creditCheckView": return dengan(layarKredit(s.kredit));
            case "/accountsApproval/creditCheckUpdate":
                if (!catat()) {
                    for (const so of s.kredit.filter((x) => isi.get(`credit_check_${x.idx}`) === "approve")) (so.alokasi ? s.alokasi : s.approve).push(so);
                    s.kredit = s.kredit.filter((x) => !["approve", "reject"].includes(isi.get(`credit_check_${x.idx}`) ?? ""));
                }
                return dengan("", 302);
            case "/administrationSales/soAllocate":
                return dengan(layarAlokasi(100, s.alokasi.map((so, n) => barisAlokasi(500 + n, so.so, 12))));
            case "/administrationSales/allocateSO": if (!catat()) s.approve.push(...s.alokasi.splice(0)); return dengan("", 302);
            case "/administrationSales/soApprove": return dengan(layarApprove(s.approve));
            case "/administrationSales/approveSO":
                if (!catat()) {
                    s.loadplan.push(...s.approve.filter((so) => isi.get(`sales_orders[${so.id}]`) === "approve"));
                    s.approve = s.approve.filter((so) => !["approve", "reject"].includes(isi.get(`sales_orders[${so.id}]`) ?? ""));
                }
                return dengan("", 302);
            case "/warehouseOutbound/outLoadplan":
                if (post && isi.has("create")) {
                    if (!catat()) { s.rilis.push({ id: 900, heinz: true }); s.loadplan = s.loadplan.filter((so) => !isi.has(`salesOrderDeliveryMethods[${so.id}][1]`)); }
                    return dengan("", 302);
                }
                return dengan(layarLoadPlan(s.loadplan));
            case "/warehouseOutbound/outPickrelease": return dengan(layarPickRelease(s.rilis));
            case "/warehouseOutbound/pickReleaseLP":
                if (!catat()) for (const lp of s.rilis.filter((x) => isi.has(`loadPlans[${x.id}]`))) { s.rilis = s.rilis.filter((x) => x !== lp); s.slip.push(lp.id); }
                return dengan("", 302);
            case "/warehouseOutbound/outPicking":
                return dengan(layarGudang("confirmPickSlip", "get", "pickSlipIds[]", s.slip.map((lp) => ({ nilai: lp + 1000, teks: `PL-${lp + 2000} PT Heinz ABC Indonesia PS 1 / 1` })),
                    `<select name="sorting"><option value="locationId">Location</option><option value="productId">Product</option></select>`, "confirm", "Konfirm Pick Slip"));
            case "/warehouseOutbound/confirmPickSlip":
                if (!catat()) for (const ps of isi.getAll("pickSlipIds[]")) { s.slip = s.slip.filter((lp) => lp + 1000 !== Number(ps)); s.daftar.push(Number(ps) - 1000); }
                return dengan("", 302);
            case "/warehouseOutbound/outPickingConfirm":
                return dengan(layarGudang("confirmPickList", "get", "pickListId[]", s.daftar.map((lp) => ({ nilai: lp + 2000, teks: `PL-${lp + 2000} PT Heinz ABC Indonesia LP-${lp}` })),
                    "", "confirm", "Konfirmasi pick list").replace("</table>", `</table><input type="hidden" name="create_date" value="03.12.2026" />`));
            case "/warehouseOutbound/confirmPickList":
                if (!catat()) for (const pl of isi.getAll("pickListId[]")) { s.daftar = s.daftar.filter((lp) => lp + 2000 !== Number(pl)); s.despatch.push(Number(pl) - 2000); }
                return dengan("", 302);
            case "/warehouseOutbound/outDespatch":
                return dengan(layarGudang("despatchLP", "post", "loadPlans[]", s.despatch.map((lp) => ({ nilai: lp, teks: `PT Heinz ABC Indonesia LP-${lp}` })), "", "despatch", "Despatch"));
            case "/warehouseOutbound/despatchLP":
                if (!catat()) s.despatch = s.despatch.filter((lp) => !isi.getAll("loadPlans[]").includes(String(lp)));
                return dengan("", 302);
            default: return dengan(`<html>${jalur}</html>`, 404);
        }
    }) as typeof fetch;
    return { s, tulis, semua, opsi: { akun: { user: "u", pass: "p" }, baseUrl: "https://dome.test/dome651.php", fetch: fetchPalsu, toples: { kunci: "", cookie: new Map<string, string>() } } };
}

/** Kedua SO kredit di Dome palsu sudah diputus Lanjutkan oleh admin. */
const LANJUT_KREDIT = () => peta2(putus("lanjut", "kredit", 1, 2));

test("putaran penuh: kredit (diputus) -> despatch berurutan, tiap simpanan dibuktikan dari layar, LP tanpa prinsipal Heinz tidak disentuh", async () => {
    const { s, tulis, semua, opsi } = domePalsu();
    const hasil = await prosesDome({ ...opsi, semua: true, putusan: LANJUT_KREDIT() });
    assert.equal(hasil.berhenti, undefined);
    assert.deepEqual([hasil.tahan, hasil.diputus], [[], ["kredit:1", "kredit:2"]]);
    assert.deepEqual(tulis.map((t) => t.jalur), ["/accountsApproval/creditCheckUpdate", "/administrationSales/allocateSO", "/administrationSales/approveSO",
        "/warehouseOutbound/outLoadplan", "/warehouseOutbound/pickReleaseLP", "/warehouseOutbound/confirmPickSlip", "/warehouseOutbound/confirmPickList", "/warehouseOutbound/despatchLP"]);
    assert.deepEqual(Object.fromEntries(hasil.langkah.map((l) => [l.kode, l.dokumen])), {
        kredit: ["SO-1-HH", "SO-2-HH"], alokasi: ["SO-1-HH"], approve: ["SO-2-HH", "SO-1-HH"], loadplan: ["SO-2-HH", "SO-1-HH"],
        picklist: ["LP-900"], pickslip: ["PL-2900"], "picklist-ok": ["PL-2900"], despatch: ["LP-900"],
    });
    assert.deepEqual(hasil.langkah.find((l) => l.kode === "approve")!.tolak, ["SO-3-HH (Rp50.000)"]);
    const approve = new URLSearchParams(tulis[2].isi);
    assert.deepEqual([approve.get("sales_orders[3]"), approve.get("rejection_reasons[sales_order][3]"), approve.get("sales_orders[1]")], ["reject", "9", "approve"]);
    assert.deepEqual([...new URLSearchParams(tulis[4].isi)], [["loadPlans[900]", "900"], ["type", "8"], ["pickStrategyConsolidatedPicks", "Pick konsolidasi"]]);
    assert.deepEqual([...new URLSearchParams(tulis[6].isi)], [["pickListId[]", "2900"], ["create_date", "03.12.2026"], ["confirm", "Konfirmasi pick list"]]);
    assert.match(hasil.langkah.find((l) => l.kode === "picklist")!.catatan ?? "", /LP-21261/);
    assert.deepEqual(s.rilis, [{ id: 21261, heinz: false }]);
    assert.deepEqual([s.kredit, s.alokasi, s.approve, s.loadplan, s.slip, s.daftar, s.despatch].map((x) => x.length), [0, 0, 0, 0, 0, 0, 0]);
    assert.equal(semua.at(-1), "GET /logout");
    assert.ok(semua.filter((x) => x.includes("confirmPick")).every((x) => x.startsWith("GET ")));
});

test("tanpa keputusan: SO kredit DITAHAN (tidak ada simpanan kredit), SO tanpa masalah tetap jalan", async () => {
    const { s, tulis, opsi } = domePalsu();
    const hasil = await prosesDome({ ...opsi, semua: true });
    assert.equal(hasil.berhenti, undefined);
    assert.deepEqual(hasil.tahan!.map((t) => [t.so, t.jenis]), [["SO-1-HH", "kredit"], ["SO-2-HH", "kredit"]]);
    assert.deepEqual(tulis.map((t) => t.jalur), ["/administrationSales/approveSO"]); // SO-3 Rp50.000 ditolak
    assert.equal(s.kredit.length, 2);
    assert.match(hasil.langkah.find((l) => l.kode === "kredit")!.catatan ?? "", /2 SO ditahan menunggu jawaban sales/);
});

test("uji tanpa menyimpan: semua layar dibaca, tidak ada satu pun simpanan", async () => {
    const { tulis, opsi } = domePalsu();
    const hasil = await prosesDome({ ...opsi, semua: true, kering: true, putusan: LANJUT_KREDIT() });
    assert.equal(tulis.length, 0);
    assert.equal(hasil.kering, true);
    assert.deepEqual(hasil.diputus, []); // kering tidak pernah menandai keputusan selesai
    assert.deepEqual(hasil.langkah.find((l) => l.kode === "kredit")!.dokumen, ["SO-1-HH", "SO-2-HH"]);
    assert.deepEqual(hasil.langkah.find((l) => l.kode === "approve")!.tolak, ["SO-3-HH (Rp50.000)"]);
});

test("simpanan yang tidak mengubah layar = MACET: berhenti total, gudang pun tidak dijalankan", async () => {
    const { tulis, opsi } = domePalsu({ abaikan: "approveSO" });
    const hasil = await prosesDome({ ...opsi, semua: true });
    assert.match(hasil.macet ?? "", /^Approve SO: Sudah disimpan tetapi masih tampil di layar Dome: SO-/);
    assert.deepEqual(hasil.langkah.map((l) => [l.kode, Boolean(l.galat)]), [["kredit", false], ["alokasi", false], ["approve", true]]);
    assert.equal(tulis.at(-1)!.jalur, "/administrationSales/approveSO");
});

test("simpanan terkirim lalu koneksi putus = tidak pasti = MACET (tidak diulang)", async () => {
    const { tulis, opsi } = domePalsu({ putus: "despatchLP" });
    const hasil = await prosesDome({ ...opsi, semua: true, putusan: LANJUT_KREDIT() });
    assert.match(hasil.macet ?? "", /^Despatch load plan: Simpanan despatchLP tidak pasti/);
    assert.equal(tulis.filter((t) => t.jalur.endsWith("despatchLP")).length, 1);
});

test("layar 1–4 rusak (galat baca) tidak menghentikan gudang; bukan macet", async () => {
    const { s, tulis, opsi } = domePalsu({ rusak: "creditCheckView" });
    s.despatch.push(777);
    const hasil = await prosesDome({ ...opsi, semua: true });
    assert.equal(hasil.macet, undefined);
    assert.match(hasil.berhenti ?? "", /Form creditCheckUpdate tidak ada/);
    assert.deepEqual(hasil.langkah.map((l) => l.kode), ["kredit", "picklist", "pickslip", "picklist-ok", "despatch"]);
    assert.deepEqual(tulis.map((t) => t.jalur), ["/warehouseOutbound/despatchLP"]);
});

test("saklar dimatikan di tengah putaran: langkah sesudahnya tidak dijalankan", async () => {
    const { tulis, opsi } = domePalsu();
    let sisa = 2;
    const hasil = await prosesDome({ ...opsi, semua: true, putusan: LANJUT_KREDIT(), boleh: async () => sisa-- > 0 });
    assert.deepEqual(hasil.langkah.map((l) => l.kode), ["kredit", "alokasi"]);
    assert.match(hasil.berhenti ?? "", /dimatikan atau berhenti total di tengah putaran/);
    assert.deepEqual(tulis.map((t) => t.jalur), ["/accountsApproval/creditCheckUpdate", "/administrationSales/allocateSO"]);
});

test("di luar jam putaran: kredit/alokasi/approve + gudang jalan, load plan TIDAK", async () => {
    const { s, tulis, opsi } = domePalsu();
    s.despatch.push(777);
    const hasil = await prosesDome({ ...opsi, semua: false, putusan: LANJUT_KREDIT() });
    assert.deepEqual(hasil.langkah.map((l) => l.kode), ["kredit", "alokasi", "approve", "picklist", "pickslip", "picklist-ok", "despatch"]);
    assert.deepEqual(tulis.map((t) => t.jalur), ["/accountsApproval/creditCheckUpdate", "/administrationSales/allocateSO", "/administrationSales/approveSO", "/warehouseOutbound/despatchLP"]);
    assert.deepEqual([s.kredit.length, s.loadplan.map((so) => so.so)], [0, ["SO-2-HH", "SO-1-HH"]]); // menunggu jam load plan
});

test("macet tersimpan: cron diam, Jalankan sekarang ditolak, uji tetap boleh; Lanjutkan membuka; menyalakan tidak memicu jam yang sudah lewat", async () => {
    const asal = process.cwd();
    const tmp = await mkdtemp(path.join(tmpdir(), "dome-proses-"));
    process.chdir(tmp);
    try {
        await aturProses({ aktif: true, jam: ["07:00"] }, "uji"); // 07:00 sudah lewat (cron 07–21) -> ditandai tuntas, bukan dijalankan
        const { atur } = await bacaProses();
        assert.equal(atur.slotSelesai, slotJatuhTempo(["07:00"], new Date()) ?? undefined);
        const macet = domePalsu({ abaikan: "approveSO" });
        const hasil = await putaranProsesDome({ ...macet.opsi, paksa: true });
        assert.match(hasil?.macet ?? "", /Approve SO/);
        assert.match((await bacaProses()).atur.macet?.pesan ?? "", /Approve SO/);
        const lagi = domePalsu();
        assert.equal(await putaranProsesDome(lagi.opsi), null);
        await assert.rejects(putaranProsesDome({ ...lagi.opsi, paksa: true }), /berhenti sejak .*Lanjutkan/);
        assert.equal(lagi.semua.length, 0);
        const uji = await putaranProsesDome({ ...lagi.opsi, kering: true });
        assert.equal(uji?.kering, true);
        assert.equal(lagi.tulis.length, 0);
        await aturProses({ lanjut: true }, "uji");
        assert.equal((await bacaProses()).atur.macet, undefined);
        assert.equal(putaranBerikut({ jam: ["10:30", "13:30"], slotSelesai: "2026-12-03 10:30" }, new Date("2026-12-03T03:00:00Z")), "13:30");
        assert.equal(putaranBerikut({ jam: ["10:30", "13:30"], slotSelesai: "2026-12-03 13:30" }, new Date("2026-12-03T07:00:00Z")), "besok 10:30");
        await assert.rejects(aturProses({ jam: ["06:00"] }, "uji"), /antara 07:00 dan 21:59/);

        // Server mati sesudah simpanan terkirim: penanda tulis-dulu tertinggal -> putaran berikutnya macet, tidak mengirim ulang.
        await writeFile(path.join(tmp, "data", "dome-robot", "proses-kirim.json"), JSON.stringify({ waktu: "2026-12-03T05:00:00.000Z", langkah: "Despatch load plan" }));
        const sesudahMati = domePalsu();
        const r = await putaranProsesDome({ ...sesudahMati.opsi, paksa: true });
        assert.equal(sesudahMati.tulis.length, 0);
        assert.match(r?.berhenti ?? "", /berhenti total/);
        assert.match((await bacaProses()).atur.macet?.pesan ?? "", /^Despatch load plan: simpanan sudah dikirim tetapi putarannya terputus/);
        await aturProses({ lanjut: true }, "uji");
        // Putaran yang berhasil tidak meninggalkan penanda.
        const bersih = domePalsu();
        const ok = await putaranProsesDome({ ...bersih.opsi, paksa: true });
        assert.equal(ok?.berhenti, undefined);
        assert.ok(bersih.tulis.length > 0);
        await assert.rejects(readFile(path.join(tmp, "data", "dome-robot", "proses-kirim.json")), /ENOENT/);
    } finally {
        process.chdir(asal);
        await rm(tmp, { recursive: true, force: true });
    }
});

test("SO ditahan -> admin memutus -> robot mengerjakan di putaran berikutnya -> keputusan selesai; No HP sales", async () => {
    const asal = process.cwd();
    const tmp = await mkdtemp(path.join(tmpdir(), "dome-tahan-"));
    process.chdir(tmp);
    try {
        const dome = domePalsu();
        await putaranProsesDome({ ...dome.opsi, kering: true }); // membaca layar: dua SO kredit ditahan
        const awal = await bacaProses();
        assert.deepEqual(awal.tahanan.daftar.map((t) => [t.so, t.jenis, Boolean(t.sejak)]), [["SO-1-HH", "kredit", true], ["SO-2-HH", "kredit", true]]);
        await assert.rejects(putuskanTahanan({ soId: "99", jenis: "kredit", aksi: "lanjut" }, "admin"), /tidak ada lagi di daftar ditahan/);
        await assert.rejects(putuskanTahanan({ soId: "1", jenis: "kredit", aksi: "setujui" }, "admin"), /Lanjutkan atau Batalkan/);
        await putuskanTahanan({ soId: "1", jenis: "kredit", aksi: "lanjut" }, "admin");
        assert.deepEqual((await bacaProses()).putusan.map((k) => [k.so, k.aksi, k.oleh]), [["SO-1-HH", "lanjut", "admin"]]);

        const hasil = await putaranProsesDome({ ...dome.opsi, paksa: true });
        assert.deepEqual(hasil?.diputus, ["kredit:1"]);
        const kredit = new URLSearchParams(dome.tulis.find((t) => t.jalur.endsWith("creditCheckUpdate"))!.isi);
        assert.deepEqual([kredit.get("credit_check_18_1-0"), kredit.get("credit_check_19_1-0")], ["approve", "nothing"]);
        const sesudah = await bacaProses();
        assert.deepEqual(sesudah.putusan, []);
        assert.deepEqual(sesudah.tahanan.daftar.map((t) => t.so), ["SO-2-HH"]);
        assert.equal(sesudah.tahanan.daftar[0].sejak, awal.tahanan.daftar[1].sejak); // "ditahan sejak" tidak bergeser antarputaran
        const riwayat = await readFile(path.join(tmp, "data", "dome-robot", "keputusan-riwayat.jsonl"), "utf8");
        assert.match(riwayat, /"soId":"1".*"dikerjakan":true/);

        // Urungkan keputusan yang belum dikerjakan.
        await putuskanTahanan({ soId: "2", jenis: "kredit", aksi: "batal" }, "admin");
        await putuskanTahanan({ soId: "2", jenis: "kredit", aksi: "urung" }, "admin");
        assert.deepEqual((await bacaProses()).putusan, []);

        // Uji kering tidak mengerjakan keputusan: SO yang sudah diputus tetap di daftar ditahan; keputusan tidak dihapus.
        await putuskanTahanan({ soId: "2", jenis: "kredit", aksi: "lanjut" }, "admin");
        await putaranProsesDome({ ...dome.opsi, kering: true });
        assert.deepEqual([(await bacaProses()).tahanan.daftar.map((t) => t.so), (await bacaProses()).putusan.map((k) => [k.so, k.toko, k.nilai])],
            [["SO-2-HH"], [["SO-2-HH", "TOKO 2_C-T2", 120000]]]);
        // SO hilang dari layar tanpa dikerjakan robot (diurus manual): keputusan TIDAK dihapus (layar "kosong" bisa karena tata letak
        // berubah), baru kedaluwarsa sesudah 2 hari dan dicatat dikerjakan:false.
        dome.s.kredit = [];
        await putaranProsesDome({ ...dome.opsi, paksa: true });
        assert.equal((await bacaProses()).putusan.length, 1);
        const berkas = path.join(tmp, "data", "dome-robot", "keputusan", "kredit-2.json");
        await writeFile(berkas, JSON.stringify({ ...JSON.parse(await readFile(berkas, "utf8")), waktu: "2026-11-01T00:00:00.000Z" }));
        await putaranProsesDome({ ...dome.opsi, paksa: true });
        assert.deepEqual((await bacaProses()).putusan, []);
        assert.match(await readFile(path.join(tmp, "data", "dome-robot", "keputusan-riwayat.jsonl"), "utf8"), /"soId":"2".*"dikerjakan":false/);

        const normal = (hp: string) => /^08\d{8,12}$/.test(hp.replace(/\D/g, "")) ? hp.replace(/\D/g, "") : null;
        await simpanHpSales("LILIS KARLINA", "0812-3456-7890", normal);
        assert.deepEqual((await bacaProses()).salesHp, { "LILIS KARLINA": "081234567890" });
        await assert.rejects(simpanHpSales("LILIS KARLINA", "12345", normal), /No HP ditulis 08/);
        await simpanHpSales("LILIS KARLINA", "", normal);
        assert.deepEqual((await bacaProses()).salesHp, {});
    } finally {
        process.chdir(asal);
        await rm(tmp, { recursive: true, force: true });
    }
});
