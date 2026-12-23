/*
 * Tujuan: Rekap promo akhir bulan dari FAKTUR NYATA Accurate (hasil webhook), disandingkan
 *         dengan aturan promo terbit.
 * Caller: halaman Rekap Promo (/rekap-promo).
 * Dependensi: db (sales_invoice.raw_data, promo_rule), lib/promo-recap, rbac.
 * Main Functions: GET (rekap satu periode), POST (impor aturan dari sheet Detail).
 * Side Effects: POST menulis `promo_rule`. GET read-only, tidak menyentuh Accurate.
 *
 * Sumber angka = `sales_invoice.raw_data`, yaitu jawaban `detail.do` Accurate sendiri yang
 * disimpan utuh oleh webhook. Aturan promo TIDAK PERNAH mengubah angka itu; aturan hanya
 * dipakai untuk menjelaskan siapa menanggung apa. Selisihnya justru temuan yang dicari.
 */
import { fakturDalamRentang } from "@/lib/tgl-faktur";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, gte, inArray, lte, ne, notInArray, sql } from "drizzle-orm";
import * as XLSX from "xlsx";
import { db } from "@/lib/db";
import { discountNormalization, invoiceOutbox, promoOutlet, promoRule, salesInvoiceCache } from "@/db/schema";
import { PESAN_TERKENDALI, suratTerkendali } from "@/lib/promo-persetujuan-db";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { berhakDaftar, invoiceLines, outletPertama, parseTariff, pemberianPertama, recap, TARIFF_SHEET, type InvoiceLine, type PromoRule, type Putusan } from "@/lib/promo-recap";

export const runtime = "nodejs";
export const maxDuration = 120;

const MAX_BYTES = 20 * 1024 * 1024;
/** Faktur per baca `raw_data`. */
const PER_BACA = 100;
const text = (value: unknown) => String(value ?? "").trim();

/** Bulan berjalan bila pemanggil tidak menyebut periode. */
function defaultRange() {
    // Tanggal SETEMPAT; toISOString() memakai UTC dan menggeser tanggal 1 jadi tanggal 31
    // bulan sebelumnya untuk zona waktu Indonesia.
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const now = new Date();
    return {
        from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)),
        to: ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
    };
}

/**
 * Kolom yang BENAR-BENAR dibaca importir, ditulis sekali di sini lalu dipakai dua kali:
 * jadi berkas contoh, dan jadi rujukan saat membaca berkas sungguhan. Menyimpannya sebagai
 * berkas statis berarti suatu saat contohnya akan menjanjikan kolom yang tidak lagi dibaca.
 */
const DETAIL_HEADER = ["SURAT_PROGRAM", "PROMO_LABEL", "PROMO_GROUP_ID", "PROMO_GROUP", "KODE_BARANG",
    "NAMA_BARANG", "PERIODE", "PERIOD_START", "PERIOD_END", "PROMO_ACTIVE", "TIER_NO",
    "TRIGGER_QTY", "TRIGGER_UNIT", "BENEFIT_TYPE", "BENEFIT_VALUE", "BENEFIT_UNIT", "BENEFIT_BEBAN",
    "CATATAN"];

const BACKEND = process.env.FASTAPI_BASE_URL || process.env.NEXT_PUBLIC_FASTAPI_BASE_URL || "http://localhost:8000";

const TARIFF_HEADER = ["KODE_OUTLET", "PELANGGAN", "POSISI 1", "POSISI 2", "POSISI 3", "POSISI 4",
    "POSISI 5", "PAKAI", "PERIODE MULAI", "PERIODE SAMPAI", "CATATAN"];

export async function GET(request: NextRequest) {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return gate.response;
    if (!gate.perms?.has("summary.view") && !gate.perms?.has("order.view")) {
        return NextResponse.json({ ok: false, error: "Akses rekap promo tidak diizinkan" }, { status: 403 });
    }

    // Berkas contoh untuk kedua sheet yang dibaca importir. Sheet `Discount Reguler` itulah
    // tempat diskon MT/tarif reguler dimuat, dan kolom `PAKAI` di sana bukan basa-basi: tabel
    // tarif aslinya diekstrak dari FOTO, jadi baris yang posisinya belum dipastikan TIDAK dimuat.
    if (request.nextUrl.searchParams.get("template") === "1") {
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
            DETAIL_HEADER,
            ["BP2609007909", "MTI - HPC CONSUMER PROMO ON PO", "", "B&B ALL VARIANT", "K1041001025010",
                "KNF B&B HAIR BODY WASH RIKO 250ML X 24", "September 2026", "2026-09-01", "2026-09-30",
                "TRUE", 1, 1, "PCS", "DISC_PCT", "3", "%", "PRINCIPAL", "contoh"],
            ["BP2609007713", "PROMO BRAND RESIK V", "", "RESIK V KHASIAT MANJAKANI", "K1370000005010",
                "KNF RESIK V MANJAKANI 50ML X 72 BTL", "September 2026", "2026-09-01", "2026-09-30",
                "TRUE", 1, 30, "PCS", "BONUS_QTY", "1", "PCS", "PRINCIPAL", "beli 30 gratis 1"],
        ]), "Detail");
        XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
            TARIFF_HEADER,
            ["C-AL0063", "ALFAMART", 4, 2.25, "", "", "", "YA", "2026-08-15", "2026-12-31", "posisi terbukti dari ORDER_DETAIL"],
            ["C-IN0050", "INDOMARET", 3.96, 3, "", "", "", "", "", "", "PAKAI dikosongkan = belum dipastikan, tidak dimuat"],
        ]), TARIFF_SHEET);
        const buffer = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
        return new NextResponse(new Uint8Array(buffer), {
            headers: {
                "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "content-disposition": 'attachment; filename="template-aturan-promo.xlsx"',
            },
        });
    }
    const fallback = defaultRange();
    const from = (request.nextUrl.searchParams.get("from") || fallback.from).slice(0, 10);
    const to = (request.nextUrl.searchParams.get("to") || fallback.to).slice(0, 10);

    // `trans_date` disimpan apa adanya dari Accurate (dd/MM/yyyy), jadi penyaringan tanggal
    // dilakukan atas bentuk ISO-nya.
    // lib/tgl-faktur: bentuk YYYYMMDD yang berindeks (0050); to_date() memindai seluruh tabel faktur.
    const dalamRentang = fakturDalamRentang(from, to);
    const ruleRows = await db.select().from(promoRule).where(eq(promoRule.active, true));
    const rules: PromoRule[] = ruleRows.map((row) => ({
        id: row.id, principal: row.principal, suratProgram: row.suratProgram, promoLabel: row.promoLabel,
        promoGroup: row.promoGroup, itemCode: row.itemCode, customerCode: row.customerCode,
        periodStart: row.periodStart, periodEnd: row.periodEnd,
        benefitType: row.benefitType, benefitValue: row.benefitValue, benefitUnit: row.benefitUnit,
        benefitBeban: row.benefitBeban,
        tierNo: row.tierNo, triggerQty: Number(row.triggerQty), triggerUnit: row.triggerUnit,
        outletList: row.outletList, outletListMode: row.outletListMode, firstPo: row.firstPo,
    }));

    // Daftar outlet peserta (mis. LOYALTY). Dibaca UTUH lalu disaring per tanggal baris di
    // dalam `recap` — keanggotaannya berganti tiap kuartal, jadi menyaringnya sekali dengan
    // tanggal akhir periode akan menilai awal bulan dengan keanggotaan yang salah.
    const members = await db.select({
        listName: promoOutlet.listName, customerCode: promoOutlet.customerCode,
        periodStart: promoOutlet.periodStart, periodEnd: promoOutlet.periodEnd, active: promoOutlet.active,
    }).from(promoOutlet);

    // Principal yang BISA disaring = yang punya aturan terbit. Menyaring ke principal tanpa
    // aturan hanya menghasilkan halaman yang seluruhnya tak bertuan, dan itu bukan temuan —
    // itu cuma tandanya aturannya belum dimuat.
    const principals = [...new Set(rules.map((rule) => rule.principal.trim()).filter(Boolean))].sort();
    const principal = (request.nextUrl.searchParams.get("principal") || "").trim();

    // Cabang faktur = principal pemiliknya, ruang nama yang sama dengan `promo_rule.principal`.
    // Tanpa saringan ini rekap mencampur SEMUA principal sementara aturan hanya ada untuk
    // sebagian — dan klaim principal lain pasti tampak "tanpa aturan terbit" selamanya.
    // Karena itu "Semua principal" = semua principal di dropdown (yang punya aturan), BUKAN
    // seluruh cabang: 28 Sep 2026 itu 1 GB teks dari 20 cabang demi satu cabang beraturan (KINO).
    const dicari = new Set((principal ? [principal] : principals).map((nama) => nama.toUpperCase()));

    // SATU pindaian rentang, hanya kolom kecil: penanda rincian dan nama cabang (`cabang_faktur`).
    // `raw_data` utuh lalu dibaca lewat primary key untuk faktur terpilih saja.
    //
    // Riwayat: sampai 26 Sep seluruh `raw_data` ditarik sekaligus (heap 2 GB habis, container
    // crash). Perbaikannya memotong per 1.000 faktur, tetapi TIAP potongan mengulang pindaian
    // penuh (tanpa indeks, 9 dtk/potongan di VPS 2 core; `ilike` cabang ±30 dtk lagi) —
    // "Semua principal" = 21 potongan, statement timeout 60 dtk, halaman tidak pernah termuat.
    // Faktur tanpa rincian (hanya jalur webhook/detail.do yang membawanya) wajib terhitung,
    // bukan hilang diam-diam. Saringan cabang di sini setara dengan `ilike` lama (diuji di
    // produksi: 1.406 = 1.406 faktur KINO September, selisih 0) dan saringan JavaScript atas
    // `branchName` tiap baris tetap penentunya.
    //
    // 19 Des 2026: nama cabang dibaca dari kolom `cabang_faktur` (0051). Membongkar `raw_data` semua cabang demi satu principal
    // memakan ±0,9 dtk per hari faktur di produksi (928 faktur, 15 Okt 2026). Baris yang belum diringkas (NULL) tetap dibaca
    // dari `raw_data` seperti semula, jadi hasilnya sama sebelum, selama, dan sesudah isi ulang. CASE menjamin urutannya.
    const teks = sql`(${salesInvoiceCache.rawData} #>> '{}')`;
    const pindai = await db.select({
        id: salesInvoiceCache.id,
        rinci: sql<boolean>`case when ${salesInvoiceCache.cabangFaktur} is not null then true else ${teks} like '%detailItem%' end`,
        cabang: sql<string>`case when ${salesInvoiceCache.cabangFaktur} is not null then ${salesInvoiceCache.cabangFaktur}
            else split_part(split_part(${teks}, '"branchName":"', 2), '"', 1) end`,
    }).from(salesInvoiceCache).where(dalamRentang).orderBy(salesInvoiceCache.id); // urutan tetap: UPDATE memindahkan baris di tabel
    const ids = pindai.filter((row) => row.rinci && dicari.has(row.cabang.trim().toUpperCase())).map((row) => row.id);
    const lines: InvoiceLine[] = [];
    // ponytail: PER_BACA id per baca (±60 KB teks per faktur); teks mentah dibuang begitu dibongkar jadi baris. Penguraian JSON
    // berjalan sinkron di satu-satunya proses web: 1.000 sekaligus menahan semua pengguna, potongan kecil memberi giliran.
    for (let start = 0; start < ids.length; start += PER_BACA) {
        const potong = await db.select({ raw: salesInvoiceCache.rawData }).from(salesInvoiceCache)
            .where(inArray(salesInvoiceCache.id, ids.slice(start, start + PER_BACA))).orderBy(salesInvoiceCache.id);
        for (const row of potong) {
            for (const line of invoiceLines(row.raw)) if (dicari.has(line.branchName.trim().toUpperCase())) lines.push(line);
        }
    }
    const scopedRules = principal
        ? rules.filter((rule) => rule.principal.trim().toUpperCase() === principal.toUpperCase())
        : rules;
    // Keputusan menu Normalisasi Diskon atas potongan tak bertuan di faktur luar web. Dibaca di
    // sini juga, bukan hanya di menunya: kartu "Tak bertuan" harus berkurang begitu diputuskan.
    const putusan = await db.select().from(discountNormalization)
        .where(and(gte(discountNormalization.transDate, from), lte(discountNormalization.transDate, to)));
    const normalisasi = new Map<string, Putusan>(putusan.map((row) => [`${row.lineKey}|${row.positions}`,
        { bucket: row.bucket === "principal" ? "principal" : "distributor", amount: Number(row.amount), by: row.decidedBy,
            ruleId: row.promoRuleId, ruleKey: row.promoRuleKey }]));
    // PO PERTAMA dinilai atas RIWAYAT sejak awal periode aturan first-PO, bukan hanya rentang ini:
    // PO kedua bulan Oktober tidak boleh tampak "pertama" hanya karena rekapnya dibuka per Oktober.
    // Dibaca hanya faktur yang memuat kode barangnya — belasan faktur, bukan seluruh kuartal. Teksnya baru dibongkar untuk
    // pelanggan yang ADA di rekap ini dan mungkin peserta: catatan pemberian hanya ditanyakan untuk mereka (`kunciPertama` memuat nomor
    // pelanggan), jadi hasilnya sama. Cabang sengaja TIDAK ikut menyaring: faktur tanpa nama cabang tetap pemberian yang sah. Sampai
    // 19 Des 2026 semua faktur sejak awal surat (88.240 sejak 28 Agu) dibongkar di SETIAP pembukaan; itulah yang melewati 60 detik.
    const aturanPertama = scopedRules.filter((rule) => rule.firstPo && rule.itemCode);
    let pertama;
    if (aturanPertama.length) {
        const sejak = aturanPertama.map((rule) => rule.periodStart || from).sort()[0];
        const kode = [...new Set(aturanPertama.map((rule) => rule.itemCode))];
        const pelanggan = [...new Set(lines.map((line) => line.customerNo.trim().toUpperCase()))].filter(outletPertama(aturanPertama, members));
        // Dua langkah: id dulu dari kolom kecil, baru teksnya. Digabung dalam satu AND, Postgres bebas membongkar `raw_data` lebih dulu.
        const idRiwayat = (await db.select({ id: salesInvoiceCache.id }).from(salesInvoiceCache).where(and(
            fakturDalamRentang(String(sejak).slice(0, 10), to),
            sql`upper(btrim(coalesce(${salesInvoiceCache.customerNo}, ''))) = any(${sql.param(pelanggan)}::text[])`,
        )).orderBy(salesInvoiceCache.id)).map((row) => row.id);
        const barisRiwayat: InvoiceLine[] = [];
        for (let start = 0; start < idRiwayat.length; start += PER_BACA) {
            const potong = await db.select({ raw: salesInvoiceCache.rawData }).from(salesInvoiceCache).where(and(
                inArray(salesInvoiceCache.id, idRiwayat.slice(start, start + PER_BACA)),
                // Satu ekspresi untuk semua kode: `or` per kode membongkar `raw_data` sekali per kode.
                sql`${teks} like any (array[${sql.join(kode.map((code) => sql`${`%${code}%`}`), sql`, `)}])`,
            )).orderBy(salesInvoiceCache.id);
            for (const row of potong) for (const line of invoiceLines(row.raw)) barisRiwayat.push(line);
        }
        pertama = pemberianPertama(barisRiwayat, aturanPertama, berhakDaftar(members));
    }
    // Kuota beli sell-in (python_backend kuota_beli) dibaca dari layanan order dengan sesi peminta; gagal = tidak dicek, DIUMUMKAN.
    let kuotaBeli: Map<string, number> | undefined;
    let kuotaGalat = "";
    if (scopedRules.some((rule) => rule.benefitBeban === "SELLIN")) {
        try {
            const res = await fetch(`${BACKEND}/orders/kuota`, { headers: { cookie: request.headers.get("cookie") ?? "" },
                signal: AbortSignal.timeout(15_000) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data?.ok) throw new Error(String(data?.detail ?? res.status));
            kuotaBeli = new Map((data.kuota as { surat_program: string; code: string; quantity: string }[])
                .map((k) => [`${k.surat_program.trim().toUpperCase()}|${k.code}`, Number(k.quantity)]));
        } catch {
            kuotaGalat = "Kuota beli tidak terbaca dari layanan order; potongan sell-in belum dicek terhadap budget.";
        }
    }
    const result = recap(lines, scopedRules, members, normalisasi, pertama, kuotaBeli);
    if (kuotaGalat) result.kuotaGalat = kuotaGalat;
    // Budget kuota berlaku sejak awal program; rekap yang dibuka di tengah program tidak melihat pemakaian sebelumnya.
    const awalSellin = scopedRules.filter((rule) => rule.benefitBeban === "SELLIN" && rule.periodStart).map((rule) => rule.periodStart!).sort()[0];
    if (kuotaBeli && awalSellin && from > awalSellin) {
        result.kuotaCatatan = `Cek kuota beli hanya menghitung faktur mulai ${from}; program sell-in mulai ${awalSellin}. Buka rekap sejak ${awalSellin} untuk pemeriksaan lengkap.`;
    }
    // Faktur yang terbit LEWAT web sudah dinilai gerbang; menu normalisasi hanya untuk yang tidak.
    const webInvoiceIds = (await db.select({ id: invoiceOutbox.accurateId }).from(invoiceOutbox)
        .where(and(eq(invoiceOutbox.state, "posted"), ne(invoiceOutbox.accurateId, "")))).map((row) => row.id);
    // Aturan yang DIRUJUK baris rekap (calon normalisasi dan dasar keputusan), supaya menu
    // Normalisasi bisa menamai pilihannya tanpa memuat seluruh tabel aturan ke peramban.
    const dirujuk = new Set(result.rows.flatMap((row) => [...(row.calonAturan?.principal ?? []),
        ...(row.calonAturan?.distributor ?? []), ...(row.aturanId ? [row.aturanId] : [])]));
    const aturan = ruleRows.filter((row) => dirujuk.has(row.id)).map((row) => ({
        id: row.id, suratProgram: row.suratProgram, promoGroup: row.promoGroup, promoLabel: row.promoLabel,
        itemCode: row.itemCode, itemName: row.itemName, customerCode: row.customerCode,
        periodStart: row.periodStart, periodEnd: row.periodEnd, tierNo: row.tierNo,
        benefitType: row.benefitType, benefitValue: row.benefitValue, benefitBeban: row.benefitBeban,
        outletList: row.outletList, outletListMode: row.outletListMode,
    }));

    return NextResponse.json({
        ok: true, from, to, principal, principals,
        invoicesInRange: pindai.length,
        invoicesWithoutDetail: pindai.filter((row) => !row.rinci).length,
        rules: rules.length,
        recap: result,
        webInvoiceIds,
        aturan,
    });
}

/** Impor aturan dari sheet `Detail` (skema kolom Validator Diskon). */
export async function POST(request: NextRequest) {
    const gate = await resolveRequestPermissionsH();
    if (gate.response) return gate.response;
    if (!gate.perms?.has("summary.edit")) {
        return NextResponse.json({ ok: false, error: "Hanya pengelola Summary yang boleh memuat aturan promo" }, { status: 403 });
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "Pilih berkas Summary (xlsx) dulu" }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ ok: false, error: "Berkas maksimal 20 MB" }, { status: 413 });
    const principal = text(form?.get("principal")) || "KINO NON FOOD";
    const apply = text(form?.get("apply")) === "true";

    const book = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
    const sheet = book.Sheets["Detail"];
    const tariffSheet = book.Sheets[TARIFF_SHEET];
    if (!sheet && !tariffSheet) {
        return NextResponse.json({ ok: false, error: `Berkas ini tidak punya sheet \`Detail\` maupun \`${TARIFF_SHEET}\`` }, { status: 422 });
    }
    const raw = sheet ? XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" }) : [];

    const issues: string[] = [];
    // BARIS TANPA PERIODE LENGKAP TIDAK DIMUAT, bukan sekadar dilaporkan.
    //
    // Sampai 20 September 2026 baris seperti ini hanya menambah satu kalimat di `issues`
    // lalu tetap ikut transaksi, tersimpan dengan `period_start`/`period_end` NULL. Aturan
    // tanpa tanggal akhir membenarkan potongan SELAMANYA — satu salah ketik `PERIODE` di
    // Excel cukup untuk membuatnya, dan satu-satunya tandanya adalah catatan yang bisa saja
    // tidak dibaca siapa pun. Sekarang barisnya DITAHAN, sejalan dengan seluruh jalur lain:
    // yang tidak terbaca tidak ditebak dan tidak dimuat.
    const values = raw.flatMap((row, index) => {
        const periode = text(row.PERIODE);
        const start = text(row.PERIOD_START) || monthStart(periode);
        const end = text(row.PERIOD_END) || monthEnd(periode);
        if (!start || !end) {
            issues.push(`Baris ${index + 2}: periode "${periode}" tidak terbaca. Baris TIDAK DIMUAT. `
                + "Isi PERIODE (mis. \"September 2026\") atau PERIOD_START dan PERIOD_END.");
            return [];
        }
        return [{
            principal,
            suratProgram: text(row.SURAT_PROGRAM), promoLabel: text(row.PROMO_LABEL),
            promoGroupId: text(row.PROMO_GROUP_ID), promoGroup: text(row.PROMO_GROUP),
            itemCode: text(row.KODE_BARANG), itemName: text(row.NAMA_BARANG),
            customerCode: "",
            periodStart: start, periodEnd: end,
            active: text(row.PROMO_ACTIVE).toLowerCase() !== "false",
            tierNo: Number(row.TIER_NO) || 1,
            triggerQty: String(Number(row.TRIGGER_QTY) || 0),
            triggerUnit: text(row.TRIGGER_UNIT) || "PCS",
            benefitType: text(row.BENEFIT_TYPE), benefitValue: text(row.BENEFIT_VALUE),
            benefitUnit: text(row.BENEFIT_UNIT), benefitBeban: text(row.BENEFIT_BEBAN) || "PRINCIPAL",
            note: text(row.CATATAN), importedBy: String(gate.session?.user?.email ?? ""),
            source: "excel", sourceRef: file.name.slice(0, 200),
        }];
    });
    const tariff = tariffSheet
        ? parseTariff(XLSX.utils.sheet_to_json<Record<string, unknown>>(tariffSheet, { defval: "" }),
            { principal, importedBy: String(gate.session?.user?.email ?? ""), issues })
        : [];
    if (values.length === 0 && tariff.length === 0) {
        return NextResponse.json({ ok: false, error: `Sheet \`Detail\` dan \`${TARIFF_SHEET}\` sama-sama tidak memberi satu aturan pun`, issues: issues.slice(0, 50) }, { status: 422 });
    }

    // Satu barang internal bisa punya DUA kode principal (pecahan berbeda di sistem Kino),
    // sehingga barisnya kembar. Aturan promo melekat pada barang internal, jadi yang kembar
    // digabung — dan jumlahnya DILAPORKAN lewat `merged`, bukan dibuang diam-diam.
    // Pemetaan kode principal -> kode internal tinggal di `principal_mapping`, bukan di sini.
    const unik = new Map<string, (typeof values)[number]>();
    let digabung = 0;
    for (const row of values) {
        const key = `${row.suratProgram}|${row.promoGroup}|${row.itemCode}|${row.customerCode}|${row.tierNo}`;
        if (!unik.has(key)) { unik.set(key, row); continue; }
        digabung += 1;
    }
    // Surat yang sudah disetujui SM dan Accounting hanya berubah lewat pengajuan baru; barisnya dilewati, sisanya tetap dimuat.
    const adaSekarang = await db.selectDistinct({ suratProgram: promoRule.suratProgram }).from(promoRule).where(eq(promoRule.principal, principal));
    const terkendali = await suratTerkendali([...values, ...tariff, ...adaSekarang].map((v) => v.suratProgram)), dijaga = notInArray(promoRule.suratProgram, [...terkendali]);
    const dilewati = new Set([...values, ...tariff].map((v) => v.suratProgram).filter((s) => terkendali.has(s)));
    if (dilewati.size) issues.unshift(`Dilewati: ${PESAN_TERKENDALI(dilewati)}`);
    for (let i = tariff.length - 1; i >= 0; i--) if (terkendali.has(tariff[i].suratProgram)) tariff.splice(i, 1);
    const baris = [...unik.values()].filter((v) => !terkendali.has(v.suratProgram));

    const summary = {
        rows: baris.length,
        merged: digabung,
        programs: new Set(baris.map((v) => `${v.suratProgram}|${v.promoGroup}`)).size,
        tingkatFaktur: baris.filter((v) => !v.itemCode).length,
        tarifOutlet: tariff.length,
        outlet: new Set(tariff.map((v) => v.customerCode)).size,
        issues: issues.slice(0, 50),
    };
    if (!apply) return NextResponse.json({ ok: true, applied: false, ...summary });

    try {
    await db.transaction(async (tx) => {
        // Muat ulang MENGGANTI aturan principal ini: program yang dicabut harus benar-benar
        // hilang, bukan menumpuk dari muatan sebelumnya lalu ikut menjelaskan diskon.
        //
        // Yang diganti hanya SLICE yang dibawa berkas ini. Aturan surat (`customer_code` kosong)
        // dan tarif outlet (`customer_code` terisi) datang dari dua sumber yang berbeda —
        // workbook Summary dan tabel Discount Reguler — dan tidak selalu dikirim bersamaan.
        // Menghapus keduanya tiap unggahan berarti memuat yang satu diam-diam mencabut yang
        // lain, lalu gerbang menahan faktur yang sebenarnya sah.
        if (baris.length > 0) {
            // Daftar outlet peserta yang sudah ditunjuk aturan lama DISELAMATKAN lebih dulu.
            // Berkas Summary tidak membawa kolom itu (daftarnya datang dari lampiran surat atau
            // dari berkas terpisah), jadi tanpa ini muat ulang akan melepas ikatannya diam-diam:
            // daftarnya tetap ada dan terlihat benar di layar, tetapi tidak lagi menahan apa pun.
            // Gerbang yang melonggar tanpa ada yang menyadarinya adalah cara kehilangan uang
            // yang paling sulit ditemukan.
            const ikatan = await tx.selectDistinct({
                suratProgram: promoRule.suratProgram,
                outletList: promoRule.outletList,
                outletListMode: promoRule.outletListMode,
            }).from(promoRule).where(and(
                eq(promoRule.principal, principal), eq(promoRule.customerCode, ""), ne(promoRule.outletList, ""), inArray(promoRule.source, ["", "excel"]), dijaga,
            ));

            // HANYA irisan milik jalur Excel (dan baris lama yang belum bertanda). Aturan yang
            // datang dari publikasi Summary punya penulisnya sendiri dan tidak boleh ikut
            // terhapus di sini — yang hilang tidak akan terlihat sebagai galat, gerbang cuma
            // berhenti menahan.
            await tx.delete(promoRule).where(and(
                eq(promoRule.principal, principal), eq(promoRule.customerCode, ""),
                inArray(promoRule.source, ["", "excel"]), dijaga,
            ));
            for (let start = 0; start < baris.length; start += 500) {
                await tx.insert(promoRule).values(baris.slice(start, start + 500));
            }

            for (const ikat of ikatan) {
                await tx.update(promoRule)
                    .set({ outletList: ikat.outletList, outletListMode: ikat.outletListMode })
                    .where(and(eq(promoRule.principal, principal), eq(promoRule.customerCode, ""), inArray(promoRule.source, ["", "excel"]),
                        eq(promoRule.suratProgram, ikat.suratProgram)));
            }
            if (ikatan.length) {
                issues.push(`Ikatan daftar outlet dipasang kembali untuk ${ikatan.length} surat: `
                    + ikatan.map((ikat) => `${ikat.suratProgram} -> ${ikat.outletListMode} ${ikat.outletList}`).join(", "));
            }
        }
        if (tariff.length > 0) {
            await tx.delete(promoRule).where(and(
                eq(promoRule.principal, principal), ne(promoRule.customerCode, ""),
                inArray(promoRule.source, ["", "tarif"]), dijaga,
            ));
            for (let start = 0; start < tariff.length; start += 500) {
                await tx.insert(promoRule).values(tariff.slice(start, start + 500));
            }
        }
    });
    } catch (error) {
        // Satu baris bentrok menggagalkan SELURUH muatan — itu memang benar (semua atau tidak
        // sama sekali), tetapi penyebabnya harus terbaca, bukan jadi 500 tanpa keterangan.
        const pesan = error instanceof Error ? error.message : "gagal menulis aturan";
        return NextResponse.json({ ok: false, applied: false, ...summary, error: /duplicate|unique/i.test(pesan)
            ? `Ada baris kembar yang menabrak kunci unik, jadi tidak ada satu pun yang dimuat: ${pesan}`
            : pesan }, { status: 409 });
    }
    return NextResponse.json({ ok: true, applied: true, ...summary });
}

/** "SEPTEMBER 2026" -> 2026-09-01. Format lain dikembalikan kosong, bukan ditebak. */
function monthStart(periode: string): string {
    const parsed = parseMonth(periode);
    return parsed ? `${parsed.year}-${String(parsed.month).padStart(2, "0")}-01` : "";
}

function monthEnd(periode: string): string {
    const parsed = parseMonth(periode);
    if (!parsed) return "";
    const last = new Date(parsed.year, parsed.month, 0).getDate();
    return `${parsed.year}-${String(parsed.month).padStart(2, "0")}-${last}`;
}

const MONTHS = ["JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI", "JULI", "AGUSTUS",
    "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER"];

function parseMonth(periode: string): { year: number; month: number } | null {
    const match = /([A-Z]+)\s+(\d{4})/i.exec(String(periode ?? "").toUpperCase());
    if (!match) return null;
    const month = MONTHS.indexOf(match[1]) + 1;
    return month > 0 ? { year: Number(match[2]), month } : null;
}
