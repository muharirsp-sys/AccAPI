/* Bentuk HTML di bawah meniru halaman Dome 0.6.11 yang dibaca 27 Nov 2026: tr.column-title (td>h3), tr.even-row|odd-row,
   pager lewat reportListAjaxPager/.../total_records/<N>/ajax/1/page/<p>, dan TANPA tabel sama sekali bila tidak ada data. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { GalatDome, LAPORAN_SO, bacaDome, bacaTabelLaporan, eksporInvoiceDome, pantauDome, ringkasSo, tarikLaporan, tulisDome } from "./dome651.ts";

const KOLOM = ["So date", "So number", "Retailer code", "Business name", "Sr code", "Sr name", "Principal stock keeping unit",
    "Description", "Order quantity", "Order amt", "Confirmed quantity", "Confirmed amt", "So status"];
const baris = (so: string, produk: string, qty: number, nilai: number, outlet = "C-IDO001") =>
    ["2026-11-27", so, outlet, "IDOLA TOKO &amp; SON", "HEINZ11", "AKBAR ILAHI", produk, "ABC KCPMNS PET", qty, nilai, qty, nilai, "Closed"];
const tabel = (isi: (string | number)[][], total?: number) => `<table><tbody id="ajax_pager"><tr><td></td></tr>
<tr class="column-title">${KOLOM.map((nama) => `<td><h3>${nama}</h3></td>`).join("")}</tr>
${isi.map((sel, index) => `<tr class="${index % 2 ? "odd" : "even"}-row">${sel.map((nilai) => `<td>\n ${nilai} </td>`).join("")}</tr>`).join("\n")}
${total ? `<tr><td colspan="3"><a href="#" onclick="new Ajax.Updater('ajax_pager', '/dome651.php/reports/reportListAjaxPager/id/8/total_records/${total}/ajax/1/page/2')">2</a></td></tr>` : ""}
</tbody></table>`;
const halaman = (isi: string) => `<html><form name="form" id="reportList" method="get"></form>${isi}</html>`;

const SEMUA = [baris("SO-1", "7001", 49, 343456.533), baris("SO-1", "7002", 3, 85006.575), baris("SO-2", "7001", 1, 7536.9, "C-HAS107")];
const MINTA = { ...LAPORAN_SO, dari: "2026-11-27", sampai: "2026-11-27" };
const LOGIN = { akun: { user: "u", pass: "p" }, baseUrl: "https://dome.test/dome651.php" };

function palsu(jawaban: (url: string) => Response) {
    const panggilan: { url: string; auth: string | null; metode: string; cookie: string | null; isi: string }[] = [];
    const fetchPalsu = (async (url: string | URL, init?: RequestInit) => {
        const kepala = new Headers(init?.headers);
        panggilan.push({ url: String(url), auth: kepala.get("Authorization"), metode: init?.method ?? "GET", cookie: kepala.get("Cookie"), isi: String(init?.body ?? "") });
        return jawaban(String(url));
    }) as typeof fetch;
    return { panggilan, fetchPalsu };
}

test("tabel: judul + baris terbaca, entitas diurai, total dari pager", () => {
    const hasil = bacaTabelLaporan(tabel(SEMUA.slice(0, 2), 3));
    assert.deepEqual(hasil.kolom, KOLOM);
    assert.equal(hasil.total, 3);
    assert.equal(hasil.baris.length, 2);
    assert.equal(hasil.baris[0]["Business name"], "IDOLA TOKO & SON");
    assert.equal(hasil.baris[1]["Order amt"], "85006.575");
});

test("tabel: tanpa tabel = kosong; jumlah sel tidak cocok = galat, bukan geser kolom", () => {
    assert.deepEqual(bacaTabelLaporan(halaman("")), { kolom: [], baris: [], total: null });
    const rusak = tabel([baris("SO-1", "7001", 1, 10).slice(1)]);
    assert.throws(() => bacaTabelLaporan(rusak), GalatDome);
});

test("tarik: semua halaman dikumpulkan lewat pager, dengan Basic Auth, lalu diringkas per SO", async () => {
    const { panggilan, fetchPalsu } = palsu((url) => new Response(url.includes("/page/2")
        ? tabel(SEMUA.slice(2), 3) : halaman(tabel(SEMUA.slice(0, 2), 3))));
    const hasil = await tarikLaporan(MINTA, { ...LOGIN, fetch: fetchPalsu });
    assert.equal(hasil.baris.length, 3);
    assert.equal(panggilan.length, 2);
    assert.match(panggilan[0].url, /\/reports\/reportView\?sales_start_date=2026-11-27&sales_end_date=2026-11-27&principal_id=All&id=8&category=sales&display_result=1&execute=View$/);
    assert.match(panggilan[1].url, /\/reports\/reportListAjaxPager\/sales_start_date\/2026-11-27\/sales_end_date\/2026-11-27\/principal_id\/All\/id\/8\/category\/sales\/display_result\/1\/total_records\/3\/ajax\/1\/page\/2$/);
    assert.ok(panggilan.every((satu) => satu.auth === `Basic ${Buffer.from("u:p").toString("base64")}`));

    const so = ringkasSo(hasil);
    assert.deepEqual(so.map((satu) => [satu.soNo, satu.kodeOutlet, satu.baris.length]), [["SO-1", "C-IDO001", 2], ["SO-2", "C-HAS107", 1]]);
    assert.ok(Math.abs(so[0].nilaiOrder - 428463.108) < 1e-6);
    assert.equal(so[0].baris[0].qtyOrder, 49);
});

test("tarik: hari tanpa order = kosong, bukan galat", async () => {
    const { fetchPalsu } = palsu(() => new Response(halaman("")));
    const hasil = await tarikLaporan(MINTA, { ...LOGIN, fetch: fetchPalsu });
    assert.deepEqual(ringkasSo(hasil), []);
});

test("tarik: gagal tertutup — login ditolak, bukan halaman laporan, baris kurang, tanpa kredensial", async () => {
    const gagal = async (jawaban: (url: string) => Response, pola: RegExp, opsi = LOGIN) => {
        const { fetchPalsu } = palsu(jawaban);
        await assert.rejects(tarikLaporan(MINTA, { ...opsi, fetch: fetchPalsu }), (galat: unknown) => {
            assert.ok(galat instanceof GalatDome);
            assert.match(galat.message, pola);
            assert.ok(!galat.message.includes("u:p") && !galat.message.includes(Buffer.from("u:p").toString("base64")));
            return true;
        });
    };
    await gagal(() => new Response("Unauthorized", { status: 401 }), /menolak login/);
    await gagal(() => new Response("<html>Server error</html>"), /bukan halaman laporan/);
    await gagal((url) => new Response(url.includes("/page/2") ? tabel([], 3) : halaman(tabel(SEMUA.slice(0, 2), 3))), /terkumpul 2/);
    await gagal(() => new Response(halaman("")), /belum diisi/, { ...LOGIN, akun: { user: "u", pass: "" } });
    await assert.rejects(tarikLaporan({ ...MINTA, dari: "27-11-2026" }, LOGIN), /Rentang tanggal/);
});

test("ringkas: kolom wajib hilang atau angka rusak menghentikan, bukan jadi nol", () => {
    const hasil = bacaTabelLaporan(tabel(SEMUA));
    assert.throws(() => ringkasSo({ ...hasil, kolom: hasil.kolom.filter((nama) => nama !== "Order amt") }), /Order amt/);
    hasil.baris[0]["Order quantity"] = "1.234,5";
    assert.throws(() => ringkasSo(hasil), /bukan angka/);
});

/* Robot mode baca. Bentuk form meniru layar Dome yang dibaca 1 Des 2026: `sales_orders[<idx>]` (kredit, approve), baris alokasi
   `<td> SO-…`, `salesOrderDeliveryMethods[<soId>][1]` (sesudah POST Refresh), `loadPlans[<lpId>]`, `pickSlipIds[]`, `pickListId[]`, `loadPlans[]`. */
test("robot: alamat tulis ditolak SEBELUM request — termasuk confirmPickList yang menulis lewat GET", async () => {
    const { panggilan, fetchPalsu } = palsu(() => new Response("ok"));
    for (const jalur of ["/warehouseOutbound/confirmPickList?create_date=x&confirm=1", "/warehouseOutbound/confirmPickSlip",
        "/administrationSales/approveSO", "/administrationSales/allocateSO", "/accountsApproval/creditCheckUpdate",
        "/warehouseOutbound/despatchLP", "/warehouseOutbound/pickReleaseLP", "/administrationSales/invoiceExport",
        "/reports/reportListAjaxPager/../../administrationSales/approveSO", "/home/../administrationSales/approveSO",
        "/reports/reportListAjaxPager/%2e%2e/%2e%2e/warehouseOutbound/confirmPickList",
        "/reports/reportListAjaxPager/%2E%2E/%2E%2E/warehouseOutbound/confirmPickList/id/1"]) {
        await assert.rejects(bacaDome(jalur, { ...LOGIN, fetch: fetchPalsu }), /bukan halaman baca/);
    }
    assert.equal(panggilan.length, 0);
    assert.equal(await bacaDome("/warehouseOutbound/outDespatch?principal_id=1", { ...LOGIN, fetch: fetchPalsu }), "ok");
});

const form = (aksi: string, isi = "") => `<form method="post" action="/dome651.php/${aksi}">${isi}<input type="submit" name="process" value="Proses"></form>`;
const LAYAR: Record<string, string> = {
    creditCheckView: form("accountsApproval/creditCheckUpdate", ["18_1-0", "19_1-0"].map((i, n) => `<input type="hidden" name="sales_orders[${i}]" value="24066${n}">`).join("")),
    soAllocate: form("administrationSales/allocateSO", `<tr><td> SO-1-HH <input type="hidden"></td></tr><tr><td> SO-1-HH <input></td></tr><tr><td> SO-2-HH <input></td></tr><tr><td> SO-240559 <input></td></tr>`),
    soApprove: form("administrationSales/approveSO"),
    outLoadplan: form("warehouseOutbound/outLoadplan", `<input type="checkbox" name="salesOrderDeliveryMethods[240661][1]" id="salesOrderDeliveryMethods_240661_1" value="1" class="checkbox" />`),
    outPickrelease: form("warehouseOutbound/pickReleaseLP", `<input type="checkbox" name="loadPlans[21261]" value="21261">`),
    outPicking: `${form("warehouseOutbound/confirmPickSlip")}<table><tr><th>Pick list #</th></tr></table>`,
    outPickingConfirm: form("warehouseOutbound/confirmPickList", `<tr class="dataRowOdd"><td>PL-1</td><td><input type="checkbox" name="pickListId[]" id="pickListId_1" value="1" /></td></tr>`),
    outDespatch: "<html>tata letak lain</html>",
};

test("robot: hitung antrean per langkah = dokumen unik; load plan dibaca lewat POST Refresh; tidak ada request tulis", async () => {
    const { panggilan, fetchPalsu } = palsu((url) => new Response(LAYAR[new URL(url).pathname.split("/").pop() ?? ""] ?? ""));
    const hasil = await pantauDome({ ...LOGIN, fetch: fetchPalsu, simpan: false });
    assert.deepEqual(hasil.langkah.map((satu) => [satu.kode, satu.menunggu]), [
        ["kredit", 2], ["alokasi", 3], ["approve", 0], ["loadplan", 1], ["picklist", 1], ["pickslip", 0], ["picklist-ok", 1], ["despatch", null],
    ]);
    assert.match(hasil.langkah[7].galat ?? "", /despatchLP tidak ada/);
    assert.equal(panggilan.length, 8);
    const loadplan = panggilan.find((satu) => satu.url.endsWith("/outLoadplan"))!;
    assert.equal(loadplan.metode, "POST");
    assert.deepEqual([new URLSearchParams(loadplan.isi).get("refresh"), new URLSearchParams(loadplan.isi).has("create")], ["Refresh", false]);
    assert.ok(panggilan.every((satu) => !/approveSO|allocateSO|creditCheckUpdate|confirmPick|despatchLP|pickReleaseLP|invoiceExport/.test(satu.url)));
});

test("robot: POST baca hanya tombol Refresh layar load plan; pintu tulis menolak alamat lain dan sesi yang belum dibuka", async () => {
    const { panggilan, fetchPalsu } = palsu(() => new Response("ok"));
    const opsi = { ...LOGIN, fetch: fetchPalsu, toples: { kunci: "", cookie: new Map<string, string>() } };
    await assert.rejects(bacaDome("/administrationSales/soApprove", opsi, new URLSearchParams({ refresh: "Refresh" })), /Hanya tombol Refresh/);
    await assert.rejects(bacaDome("/warehouseOutbound/outLoadplan", opsi, new URLSearchParams({ refresh: "Refresh", create: "Buat load plan" })), /Hanya tombol Refresh/);
    for (const jalur of ["/administrationSales/invoiceExport", "/login", "/warehouseOutbound/outLoadplan/../despatchLP", "/administrationSales/soApprove"]) {
        await assert.rejects(tulisDome(jalur, [["x", "1"]], opsi), /bukan pintu tulis/);
    }
    await assert.rejects(tulisDome("/administrationSales/approveSO", [["x", "1"]], opsi), /Sesi Dome belum dibuka/);
    assert.equal(panggilan.length, 0);
});

test("robot: tulis = POST (atau GET untuk confirmPick*), redirect diterima, halaman login = sesi habis tanpa login ulang", async () => {
    const coba = async (jalur: string, jawab: Response) => {
        const { panggilan, fetchPalsu } = palsu(() => jawab);
        const hasil = await tulisDome(jalur, [["pickSlipIds[]", "18010"], ["confirm", "Konfirm Pick Slip"]],
            { ...LOGIN, fetch: fetchPalsu, toples: { kunci: "u", cookie: new Map([["dome651_session", "a"]]) } }).catch((galat: Error) => galat);
        return { hasil, panggilan };
    };
    const get = await coba("/warehouseOutbound/confirmPickSlip", dengan("", undefined, 302));
    assert.deepEqual([get.panggilan[0].metode, get.panggilan[0].url.split("?")[1], get.panggilan[0].cookie],
        ["GET", "pickSlipIds%5B%5D=18010&confirm=Konfirm+Pick+Slip", "dome651_session=a"]);
    assert.equal((get.hasil as { status: number }).status, 302);
    const post = await coba("/administrationSales/approveSO", dengan("", undefined, 302));
    assert.deepEqual([post.panggilan[0].metode, post.panggilan[0].isi], ["POST", "pickSlipIds%5B%5D=18010&confirm=Konfirm+Pick+Slip"]);
    const habis = await coba("/administrationSales/approveSO", dengan(FORM_LOGIN, undefined, 401));
    assert.match(String(habis.hasil), /Sesi Dome habis sebelum approveSO tersimpan/);
    assert.equal(habis.panggilan.length, 1);
});

test("robot: login ditolak menghentikan putaran, tujuh layar sisanya tidak dibuka", async () => {
    const { panggilan, fetchPalsu } = palsu(() => new Response("Unauthorized", { status: 401 }));
    const hasil = await pantauDome({ ...LOGIN, fetch: fetchPalsu, simpan: false });
    // Pintu server menolak (401 standar, tanpa form login): putaran berhenti di request pertama dan sebabnya dicatat.
    assert.equal(panggilan.length, 1);
    assert.deepEqual(hasil.langkah.map((satu) => [satu.kode, satu.menunggu]), [["kredit", null]]);
    assert.match(hasil.langkah[0].galat ?? "", /menolak login pintu server untuk user "u"/);
    assert.equal(hasil.berhenti, hasil.langkah[0].galat);
});

/* Dua lapis login (30 Nov 2026): Basic Auth pintu server, lalu form sfGuard `signin[username]` di dalam halaman yang diminta. */
const FORM_LOGIN = `<form action="/dome651.php/login" method="post"><input type="text" name="signin[username]" id="signin_username">
<input type="password" name="signin[password]"><input type="hidden" name="dest_module" id="dest_module" value="warehouseOutbound">
<input type="hidden" value="outLoadplan" name="dest_action"><input type="hidden" name="base_url" value="https://dome.test/dome651.php"></form>`;
const dengan = (isi: string, cookie?: string, status = 200) => new Response(isi, { status, headers: cookie ? { "Set-Cookie": `${cookie}; path=/` } : {} });

test("robot: halaman login aplikasi -> satu POST /login dengan cookie sesi, lalu halaman diminta ulang dengan cookie baru", async () => {
    let urutan = 0;
    const { panggilan, fetchPalsu } = palsu(() => [dengan(FORM_LOGIN, "dome651_session=a"), dengan("", "dome651_session=b", 302),
        dengan('<a href="/dome651.php/logout">Log out</a>LP')][urutan++]);
    const akun = { user: "robot", pass: "rahasia", userServer: "pintu", passServer: "kunci" };
    const html = await bacaDome("/warehouseOutbound/outLoadplan", { baseUrl: LOGIN.baseUrl, akun, fetch: fetchPalsu, toples: { kunci: "", cookie: new Map() } });
    assert.match(html, /LP$/);
    assert.deepEqual(panggilan.map((satu) => [satu.metode, new URL(satu.url).pathname, satu.cookie]), [
        ["GET", "/dome651.php/warehouseOutbound/outLoadplan", null],
        ["POST", "/dome651.php/login", "dome651_session=a"],
        ["GET", "/dome651.php/warehouseOutbound/outLoadplan", "dome651_session=b"],
    ]);
    const isi = new URLSearchParams(panggilan[1].isi);
    assert.deepEqual([...isi.keys()].sort(), ["base_url", "dest_action", "dest_module", "signin[password]", "signin[username]"]);
    assert.deepEqual([isi.get("signin[username]"), isi.get("dest_module"), isi.get("dest_action")], ["robot", "warehouseOutbound", "outLoadplan"]);
    // Pintu server memakai pasangannya sendiri, login aplikasi memakai user Dome.
    assert.ok(panggilan.every((satu) => satu.auth === `Basic ${Buffer.from("pintu:kunci").toString("base64")}`));
});

test("robot: login aplikasi ditolak = galat tanpa password, tidak berulang", async () => {
    const { panggilan, fetchPalsu } = palsu(() => dengan(FORM_LOGIN));
    await assert.rejects(bacaDome("/home", { baseUrl: LOGIN.baseUrl, akun: { user: "u", pass: "rahasia-123" }, fetch: fetchPalsu, toples: { kunci: "", cookie: new Map() } }), (galat: unknown) => {
        assert.ok(galat instanceof GalatDome);
        assert.match(galat.message, /menolak login aplikasi/);
        assert.ok(!galat.message.includes("rahasia-123"));
        return true;
    });
    assert.deepEqual(panggilan.map((satu) => satu.metode), ["GET", "POST", "GET"]);
});

test("robot: 401 berisi form login aplikasi = pintu sudah tembus, lanjut login aplikasi (bukan penolakan pintu)", async () => {
    let urutan = 0;
    const { panggilan, fetchPalsu } = palsu(() => [dengan(FORM_LOGIN, "dome651_session=a", 401), dengan("", "dome651_session=b", 302),
        dengan('<a href="/dome651.php/logout">Log out</a>ok')][urutan++]);
    const html = await bacaDome("/home", { ...LOGIN, fetch: fetchPalsu, toples: { kunci: "", cookie: new Map() } });
    assert.match(html, /ok$/);
    assert.deepEqual(panggilan.map((satu) => [satu.metode, new URL(satu.url).pathname]), [
        ["GET", "/dome651.php/home"], ["POST", "/dome651.php/login"], ["GET", "/dome651.php/home"],
    ]);
});

test("robot: 401 standar tanpa form login = pintu server menolak, satu request saja", async () => {
    const { panggilan, fetchPalsu } = palsu(() => new Response("<h1>Unauthorized</h1>", { status: 401 }));
    await assert.rejects(bacaDome("/home", { ...LOGIN, fetch: fetchPalsu, toples: { kunci: "", cookie: new Map() } }), /menolak login pintu server untuk user "u"/);
    assert.equal(panggilan.length, 1);
});

/* Satu sesi per user (30 Nov 2026): robot wajib menutup sesinya sendiri, dan mengenali penolakan "akun sedang dipakai". */
test("robot: putaran ditutup dengan GET /logout; wadah cookie kosong sesudahnya", async () => {
    const jejak: string[] = [];
    const fetchPalsu = (async (url: string | URL, init?: RequestInit) => {
        const jalur = new URL(String(url)).pathname.replace("/dome651.php", "");
        const masuk = (new Headers(init?.headers).get("Cookie") ?? "").includes("dome651_session=b");
        jejak.push(`${init?.method ?? "GET"} ${jalur}`);
        if (jalur === "/login") return dengan("", "dome651_session=b", 302);
        if (jalur === "/logout") return dengan("", undefined, 302);
        if (!masuk) return dengan(FORM_LOGIN, "dome651_session=a", 401);
        return new Response(LAYAR[jalur.split("/").pop() ?? ""] ?? "");
    }) as typeof fetch;
    const toples = { kunci: "", cookie: new Map<string, string>() };
    const hasil = await pantauDome({ ...LOGIN, fetch: fetchPalsu, toples, simpan: false });
    assert.equal(hasil.langkah.length, 8);
    assert.equal(jejak.filter((satu) => satu === "POST /login").length, 1);
    assert.equal(jejak.at(-1), "GET /logout");
    assert.equal(toples.cookie.size, 0);
});

test("robot: akun sedang dipakai di tempat lain dikenali, bukan 'password salah'", async () => {
    let urutan = 0;
    const ganda = FORM_LOGIN.replace("</form>", '<div class="global-error">simultaneous_log_in_error</div></form>');
    const { fetchPalsu } = palsu(() => [dengan(FORM_LOGIN, "dome651_session=a", 401), dengan(ganda), dengan(FORM_LOGIN, undefined, 401)][urutan++]);
    await assert.rejects(bacaDome("/home", { ...LOGIN, fetch: fetchPalsu, toples: { kunci: "", cookie: new Map() } }), /"u" sedang dipakai di tempat lain/);
});

test("robot: 403 = akun tidak punya akses ke halaman itu", async () => {
    const { fetchPalsu } = palsu(() => new Response("Forbidden", { status: 403 }));
    await assert.rejects(bacaDome("/home", { ...LOGIN, fetch: fetchPalsu, toples: { kunci: "", cookie: new Map() } }), /tidak punya akses ke halaman \/home \(HTTP 403\)/);
});

/* Ekspor invoice (1 Des 2026): satu-satunya tulis robot di Dome. Zip = berkas; "No invoice found" = tidak ada yang baru; lainnya galat. */
test("robot: ekspor invoice -> POST invoiceExport isian peramban, zip/kosong/asing dibedakan, sesi ditutup", async () => {
    const MASUK = '<a href="/dome651.php/logout">Log out</a><form action="/dome651.php/administrationSales/invoiceExport"></form>';
    const coba = async (jawab: Response) => {
        const { panggilan, fetchPalsu } = palsu((url) => url.endsWith("/invoiceExport") ? jawab : dengan(MASUK, "dome651_session=a"));
        const hasil = await eksporInvoiceDome("2026-12-01", "2026-12-01", { ...LOGIN, fetch: fetchPalsu, toples: { kunci: "", cookie: new Map([["dome651_session", "a"]]) } })
            .catch((galat: Error) => galat);
        return { hasil, panggilan };
    };
    const zip = await coba(new Response(new Uint8Array([80, 75, 3, 4]), { headers: { "content-type": "application/force-download" } }));
    assert.deepEqual([...(zip.hasil as Uint8Array)], [80, 75, 3, 4]);
    const kirim = new URLSearchParams(zip.panggilan.find((p) => p.metode === "POST")!.isi);
    assert.deepEqual([kirim.get("system_type"), kirim.get("date_type"), kirim.get("date_type_start_date"), kirim.get("include_previously_exported_documents")],
        ["master_DDIF_params_invoice.yml", "invoice", "01.12.2026", null]);
    assert.equal(new URL(zip.panggilan.at(-1)!.url).pathname, "/dome651.php/logout");
    assert.equal((await coba(dengan(`${MASUK}<div class="error">No invoice found</div>`))).hasil, null);
    assert.match(String((await coba(dengan(`${MASUK}<p>lain</p>`))).hasil), /tidak memberi berkas/);
});
