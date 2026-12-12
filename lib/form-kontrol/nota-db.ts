/*
 * Tujuan: Nota belum lunas toko untuk Form Kontrol (owner 16 Nov 2026): "umur nota, ada berapa nota, umurnya masing-masing, pembayaran, berapa
 *   yang keluar, berapa yang tertagih, real time berdasarkan data dari Incaso". Kunjungan membaca LANGSUNG dari Accurate (sisa piutang sesudah
 *   pelunasan yang diinput Incaso), cadangan cache sales_invoice bila Accurate tidak terbaca; Rute hari ini meringkas dari cache (satu kueri).
 * Caller: app/api/form-kontrol/nota (kunjungan), lib/form-kontrol/db.ts getTodayRoute (ringkasNotaRute), app/api/form-kontrol/tagihan (Incaso).
 * Dependensi: lib/accurate-session (resolveSyncCredentials — identitas sinkron, sama dengan cron/Kasir), lib/sync (accurateHeaders),
 *   ./db (pelangganCabang), ./nota (murni), db sales_invoice + kasir_pelunasan(_faktur).
 * Main Functions: bacaNotaToko, ringkasNotaRute, daftarTagihanKunjungan, pastikanFormTagihan, lengkapiFormTagihan, muatFormTagihan, tagihanHariIni,
 *   fakturDiForm, ubahNotaForm, tambahNotaForm, tertagihLainHari, cocokKasirHari (owner 11 Des 2026).
 * Side Effects: GET Accurate sales-invoice/list.do (BACA-SAJA, ≤ 3 halaman, 8 dtk per panggilan); SELECT cache + ao_control_daily + kasir_setoran.
 *   Tulis HANYA form_tagihan(+_nota) (Form Tagihan); tidak pernah menulis ke Accurate.
 *
 * Bukti bentuk kueri (lib/invoice-search.ts, produksi Okt 2026): `filter.customerId` EQUAL TERBUKTI menyempitkan; `filter.customerNo` ditolak.
 * `outstandingFilter=true` = filter siap pakai Accurate untuk faktur belum lunas (docs/prd/ACCURATE_API_REFERENCE.md §5). Pagar: baris pelanggan
 * lain dibuang, sisa ≤ Rp 0,50 dibuang (notaDariBaris) — filter yang kelak diabaikan diam-diam tidak menghasilkan angka salah, hanya daftar
 * lebih panjang (lebih dari 3 halaman = `terpotong`, tampil di layar).
 */
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { aoControlDaily, customer, formTagihan, formTagihanNota, kasirPelunasan, kasirPelunasanFaktur, kasirSetoran, salesInvoiceCache,
    salesProfile } from "@/db/schema";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { accurateHeaders } from "@/lib/sync";
import { muatPetaOrang } from "@/lib/kasir/hari";
import { orangDariKode } from "@/lib/kasir/rekonsiliasi";
import { pelangganCabang, ruteSemuaSalesman } from "./db";
import { cocokSetoran, hasilNotaForm, notaDariBaris, ringkasNota, type BayarNota, type HasilNotaForm, type KunjunganTagih, type Nota, type NotaToko,
    type PerCara, type RingkasanNota } from "./nota";

const HALAMAN_MAKS = 3;
const PER_PANGGILAN_MS = 8_000;

type BarisAccurate = Record<string, unknown> & { customer?: { id?: unknown } | null };

/** list.do faktur belum lunas satu pelanggan. Melempar bila tidak terbaca (sesi, HTTP, s:false, bentuk asing). */
async function bacaAccurate(customerId: number): Promise<{ rows: BarisAccurate[]; terpotong: boolean; databaseId: string }> {
    const sesi = await resolveSyncCredentials();
    if (!sesi.creds) throw new Error(sesi.error);
    const rows: BarisAccurate[] = [];
    let halaman = 1, jumlahHalaman = 1;
    do {
        const q = new URLSearchParams({
            fields: "id,number,transDate,dueDate,totalAmount,primeOwing,customer",
            "filter.customerId.op": "EQUAL", "filter.customerId.val": String(customerId),
            outstandingFilter: "true", "sp.pageSize": "100", "sp.page": String(halaman),
        });
        const r = await fetch(`${sesi.creds.sessionHost}/accurate/api/sales-invoice/list.do?${q}`, {
            headers: accurateHeaders(sesi.creds), cache: "no-store", signal: AbortSignal.timeout(PER_PANGGILAN_MS) });
        const j = r.ok ? await r.json().catch(() => null) as { s?: unknown; d?: unknown; sp?: { pageCount?: unknown } } | null : null;
        if (!j || j.s !== true || !Array.isArray(j.d)) throw new Error(`Accurate tidak menjawab daftar faktur (HTTP ${r.status}).`);
        rows.push(...(j.d as BarisAccurate[]));
        const pc = Number(j.sp?.pageCount);
        jumlahHalaman = Number.isFinite(pc) && pc >= 1 ? pc : 1;
        halaman++;
    } while (halaman <= Math.min(jumlahHalaman, HALAMAN_MAKS));
    // Pagar filter pelanggan: baris yang MEMBAWA id pelanggan lain dibuang.
    const milik = rows.filter((x) => x.customer?.id == null || Number(x.customer.id) === customerId);
    return { rows: milik, terpotong: jumlahHalaman > HALAMAN_MAKS, databaseId: sesi.creds.databaseId ?? "" };
}

/** Cache sales_invoice (cron :15 + webhook): sisa > 0 untuk nomor pelanggan itu. */
async function bacaCache(customerNo: string): Promise<Record<string, unknown>[]> {
    const rows = await db.select({ id: salesInvoiceCache.id, number: salesInvoiceCache.number, transDate: salesInvoiceCache.transDate,
        dueDate: salesInvoiceCache.dueDate, totalAmount: salesInvoiceCache.totalAmount, primeOwing: salesInvoiceCache.outstanding })
        .from(salesInvoiceCache).where(and(eq(salesInvoiceCache.customerNo, customerNo), gt(salesInvoiceCache.outstanding, 0.5)));
    return rows;
}

/** Pembayaran nota yang tercatat Incaso (cache pelunasan Kasir ↔ Incaso; dibaca cron tiap 15 menit jam kerja), terbaru dulu. */
async function bacaBayar(nota: readonly Nota[], databaseId: string): Promise<BayarNota[]> {
    if (nota.length === 0) return [];
    const rows = await db.select({ fakturId: kasirPelunasanFaktur.fakturId, tanggal: kasirPelunasan.tanggal, nomor: kasirPelunasan.nomor,
        metode: kasirPelunasan.metode, nominal: kasirPelunasanFaktur.invoicePayment })
        .from(kasirPelunasanFaktur)
        .innerJoin(kasirPelunasan, and(eq(kasirPelunasan.databaseId, kasirPelunasanFaktur.databaseId), eq(kasirPelunasan.pelunasanId, kasirPelunasanFaktur.pelunasanId)))
        .where(and(inArray(kasirPelunasanFaktur.fakturId, nota.map((n) => n.id)), databaseId ? eq(kasirPelunasanFaktur.databaseId, databaseId) : undefined))
        .orderBy(desc(kasirPelunasan.tanggal)).limit(200);
    return rows.map((r) => ({ fakturId: Number(r.fakturId), tanggal: String(r.tanggal), nomor: r.nomor, metode: r.metode, nominal: Number(r.nominal) }));
}

/**
 * Nota belum lunas satu toko kunjungan: pelanggan cabang principal (kode persis / + akhiran) -> Accurate langsung; gagal -> cache (sumber
 * "sinkron"). null = toko tanpa pelanggan di cabang principal (mis. NOO, principal bukan nama cabang Accurate) — layar tidak menampilkan panel.
 * Melempar hanya bila cache juga tidak terbaca.
 */
export async function bacaNotaToko(custCode: string, principle: string, hariIni: string, o: { sinkron?: boolean } = {}): Promise<NotaToko | null> {
    const pel = (await pelangganCabang([custCode], principle))(custCode);
    if (!pel) return null;
    let sumber: NotaToko["sumber"] = "accurate", terpotong = false, databaseId = "", rows: Record<string, unknown>[];
    try {
        // `sinkron` (mode luring, owner 12 Des 2026): langsung data sinkron, tanpa membebani Accurate saat ponsel menyiapkan rute.
        if (o.sinkron) throw new Error("sinkron");
        ({ rows, terpotong, databaseId } = await bacaAccurate(pel.id));
    } catch {
        sumber = "sinkron";
        rows = await bacaCache(pel.customerNo);
    }
    const nota = notaDariBaris(rows, hariIni);
    // Pembayaran = tambahan; gagal dibaca tidak menggagalkan daftar nota.
    const bayar = await bacaBayar(nota, databaseId).catch(() => []);
    return { sumber, dibacaPada: new Date().toISOString(), nota, ringkas: ringkasNota(nota), bayar, terpotong };
}

/**
 * Layar Incaso "Tagihan kunjungan" (owner 16 Nov 2026: "munculkan ke Incaso bahwa toko sudah dikunjungi, tapi tidak tertagih dan tidak order"):
 * semua kunjungan bertanggal `tanggal` yang mencatat hasil tagih (toko bernota), dengan nama salesman/toko dan nota belum lunas SAAT INI (cache;
 * berubah sesudah Incaso menginput pelunasan). Penyaringan (tidak tertagih + tidak order, dst.) di layar.
 */
export async function daftarTagihanKunjungan(tanggal: string, hariIni: string) {
    const rows = await db.select({
        salesCode: aoControlDaily.salesCode, custCode: aoControlDaily.custCode, principle: aoControlDaily.principle,
        status: aoControlDaily.status, noOrderReasonCode: aoControlDaily.noOrderReasonCode, checkinAt: aoControlDaily.checkinAt,
        checkoutAt: aoControlDaily.checkoutAt, tagihStatus: aoControlDaily.tagihStatus, tagihNominal: aoControlDaily.tagihNominal,
        tagihAlasan: aoControlDaily.tagihAlasan, tagihCatatan: aoControlDaily.tagihCatatan, salesName: salesProfile.salesName,
        tagihNota: aoControlDaily.tagihNota, tagihCara: aoControlDaily.tagihCara, tagihFotoUrl: aoControlDaily.tagihFotoUrl,
        tagihGiroNomor: aoControlDaily.tagihGiroNomor, tagihGiroJatuhTempo: aoControlDaily.tagihGiroJatuhTempo,
        namaJks: sql<string | null>`(SELECT j.cust_name FROM jks_master j WHERE j.sales_code = ${aoControlDaily.salesCode}
            AND j.cust_code = ${aoControlDaily.custCode} AND j.principle = ${aoControlDaily.principle} ORDER BY j.is_active DESC LIMIT 1)`,
        namaLuar: sql<string | null>`(SELECT l.cust_name FROM kunjungan_luar_rute l WHERE l.sales_code = ${aoControlDaily.salesCode}
            AND l.cust_code = ${aoControlDaily.custCode} AND l.principle = ${aoControlDaily.principle} AND l.tanggal = ${aoControlDaily.date} LIMIT 1)`,
    }).from(aoControlDaily).leftJoin(salesProfile, eq(salesProfile.salesCode, aoControlDaily.salesCode))
        .where(and(eq(aoControlDaily.date, tanggal), isNotNull(aoControlDaily.tagihStatus)))
        .orderBy(asc(aoControlDaily.salesCode), asc(aoControlDaily.checkinAt));
    // Nota saat ini per principal (satu kueri cache per principal; principal per hari sedikit).
    const perPrincipal = new Map<string, (c: string) => RingkasanNota | null>();
    for (const p of new Set(rows.map((r) => r.principle))) {
        perPrincipal.set(p, await ringkasNotaRute(rows.filter((r) => r.principle === p).map((r) => r.custCode), p, hariIni));
    }
    return rows.map(({ namaJks, namaLuar, ...r }) => ({
        ...r, custName: namaJks ?? namaLuar ?? r.custCode, salesName: r.salesName ?? r.salesCode,
        tagihNominal: r.tagihNominal == null ? null : Number(r.tagihNominal),
        checkinAt: r.checkinAt?.toISOString() ?? null, checkoutAt: r.checkoutAt?.toISOString() ?? null,
        nota: perPrincipal.get(r.principle)?.(r.custCode) ?? null,
    }));
}
export type BarisTagihan = Awaited<ReturnType<typeof daftarTagihanKunjungan>>[number];

/**
 * Ringkasan nota belum lunas per toko Rute hari ini dari CACHE (satu kueri; rute bisa puluhan toko — Accurate langsung hanya di kunjungan).
 * Kembali = pencari kode -> RingkasanNota | null (null = toko tanpa pelanggan cabang / kueri gagal: tidak tampil, bukan nol palsu).
 */
export async function ringkasNotaRute(kode: string[], principle: string, hariIni: string): Promise<(c: string) => RingkasanNota | null> {
    try {
        const cari = await pelangganCabang(kode, principle);
        const pel = new Map(kode.map((c) => [c, cari(c)]));
        const nomor = [...new Set([...pel.values()].flatMap((p) => (p ? [p.customerNo] : [])))];
        const rows = nomor.length === 0 ? [] : await db.select({ customerNo: salesInvoiceCache.customerNo, id: salesInvoiceCache.id,
            number: salesInvoiceCache.number, transDate: salesInvoiceCache.transDate, dueDate: salesInvoiceCache.dueDate,
            totalAmount: salesInvoiceCache.totalAmount, primeOwing: salesInvoiceCache.outstanding })
            .from(salesInvoiceCache).where(and(inArray(salesInvoiceCache.customerNo, nomor), gt(salesInvoiceCache.outstanding, 0.5)));
        const per = new Map<string, Record<string, unknown>[]>();
        for (const r of rows) per.set(r.customerNo ?? "", [...(per.get(r.customerNo ?? "") ?? []), r]);
        return (c: string) => {
            const p = pel.get(c) ?? cari(c);
            return p ? ringkasNota(notaDariBaris(per.get(p.customerNo) ?? [], hariIni)) : null;
        };
    } catch {
        return () => null;
    }
}

// ── Form Tagihan (owner 11 Des 2026) ──────────────────────────────────────────────────────────────────────────────────────────────────

type BarisRute = Awaited<ReturnType<typeof ruteSemuaSalesman>>[number];
type IsiNota = typeof formTagihanNota.$inferInsert;

/** SEMUA nota belum lunas (cache) toko rute, per salesman: kode rute -> pelanggan cabang principal (sama dengan panel nota) -> faktur bersisa. */
async function notaRute(rute: readonly BarisRute[], tanggal: string): Promise<Map<string, Map<number, IsiNota>>> {
    const isi = new Map<string, Map<number, IsiNota>>();
    for (const principle of new Set(rute.map((r) => r.principle))) {
        const rs = rute.filter((r) => r.principle === principle);
        const cari = await pelangganCabang([...new Set(rs.map((r) => r.custCode))], principle);
        const nomor = [...new Set(rs.flatMap((r) => { const p = cari(r.custCode); return p ? [p.customerNo] : []; }))];
        const inv = nomor.length === 0 ? [] : await db.select({ customerNo: salesInvoiceCache.customerNo, id: salesInvoiceCache.id,
            number: salesInvoiceCache.number, transDate: salesInvoiceCache.transDate, dueDate: salesInvoiceCache.dueDate,
            totalAmount: salesInvoiceCache.totalAmount, primeOwing: salesInvoiceCache.outstanding })
            .from(salesInvoiceCache).where(and(inArray(salesInvoiceCache.customerNo, nomor), gt(salesInvoiceCache.outstanding, 0.5)));
        for (const r of rs) {
            const p = cari(r.custCode);
            if (!p) continue;
            const per = isi.get(r.salesCode) ?? new Map<number, IsiNota>();
            for (const n of notaDariBaris(inv.filter((x) => x.customerNo === p.customerNo), tanggal)) {
                per.set(n.id, { formId: 0, fakturId: n.id, nomor: n.nomor, custCode: r.custCode, custName: r.custName, principle, customerNo: p.customerNo,
                    tanggalFaktur: n.tanggal, jatuhTempo: n.jatuhTempo, nilai: n.nilai, sisa: n.sisa, sumber: "otomatis" });
            }
            isi.set(r.salesCode, per);
        }
    }
    return isi;
}

/** Sisip nota form per 500 baris (17 kolom × 500 jauh di bawah batas 65.535 parameter Postgres); nota yang sudah ada dilewati. */
async function sisipNota(tx: Pick<typeof db, "insert">, formId: number, rows: Iterable<IsiNota>): Promise<number> {
    const semua = [...rows].map((x) => ({ ...x, formId }));
    let n = 0;
    for (let i = 0; i < semua.length; i += 500) {
        n += (await tx.insert(formTagihanNota).values(semua.slice(i, i + 500)).onConflictDoNothing().returning({ id: formTagihanNota.fakturId })).length;
    }
    return n;
}

/**
 * Susun Form Tagihan tanggal itu untuk setiap salesman yang punya rute JKS dan belum punya form: SEMUA nota belum lunas (cache sales_invoice)
 * toko rutenya di cabang principal rute. Sekali per salesman per hari (uq_form_tagihan; permintaan serentak = satu pemenang), jadi buang/tambah
 * Incaso tidak tertimpa. Hanya untuk HARI INI (pemanggil memastikan): cache = keadaan sekarang, bukan keadaan tanggal lampau.
 * `perlu` = kode salesman pemanggil: form-nya sudah ada -> selesai tanpa membaca rute semua salesman (Rute hari ini dimuat berkali-kali).
 * ponytail: dipicu saat Rute hari ini / layar Incaso pertama dibuka (bukan cron) — tanpa jadwal server baru; form terbentuk paling lambat saat
 *   orang pertama membutuhkannya. Nota yang jadi belum lunas sesudahnya (atau cache yang belum segar pagi itu) masuk lewat lengkapiFormTagihan.
 */
export async function pastikanFormTagihan(tanggal: string, o: { oleh?: string; perlu?: string } = {}): Promise<number> {
    if (o.perlu) {
        const [ada] = await db.select({ id: formTagihan.id }).from(formTagihan)
            .where(and(eq(formTagihan.tanggal, tanggal), eq(formTagihan.salesCode, o.perlu))).limit(1);
        if (ada) return 0;
    }
    const rute = await ruteSemuaSalesman(tanggal);
    const sales = [...new Set(rute.map((r) => r.salesCode))];
    if (sales.length === 0) return 0;
    const ada = new Set((await db.select({ s: formTagihan.salesCode }).from(formTagihan)
        .where(and(eq(formTagihan.tanggal, tanggal), inArray(formTagihan.salesCode, sales)))).map((r) => r.s));
    const baru = rute.filter((r) => !ada.has(r.salesCode));
    if (baru.length === 0) return 0;
    const isi = await notaRute(baru, tanggal);
    let dibuat = 0;
    await db.transaction(async (tx) => {
        for (const s of new Set(baru.map((r) => r.salesCode))) {
            const [h] = await tx.insert(formTagihan).values({ tanggal, salesCode: s, dibuatOleh: o.oleh ?? "sistem" }).onConflictDoNothing()
                .returning({ id: formTagihan.id });
            if (!h) continue; // disusun permintaan lain pada saat yang sama
            dibuat++;
            await sisipNota(tx, h.id, isi.get(s)?.values() ?? []);
        }
    });
    return dibuat;
}

/**
 * Lengkapi form HARI INI dari rute salesman-nya: nota belum lunas yang belum ada di form ditambah (sumber otomatis); yang dibuang Incaso tetap
 * dibuang, yang sudah ada tidak diubah. Kembali = jumlah nota baru, atau null bila form tidak ada pada tanggal itu.
 */
export async function lengkapiFormTagihan(formId: number, tanggal: string): Promise<number | null> {
    const [f] = await db.select({ salesCode: formTagihan.salesCode }).from(formTagihan).where(and(eq(formTagihan.id, formId), eq(formTagihan.tanggal, tanggal)));
    if (!f) return null;
    const rute = (await ruteSemuaSalesman(tanggal)).filter((r) => r.salesCode === f.salesCode);
    return sisipNota(db, formId, (await notaRute(rute, tanggal)).get(f.salesCode)?.values() ?? []);
}

export type NotaForm = typeof formTagihanNota.$inferSelect & { hasil: HasilNotaForm; sisaSekarang: number | null };
export type FormTagihanSales = { formId: number; salesCode: string; salesName: string; dibuatPada: string; dibuatOleh: string; nota: NotaForm[] };

/**
 * Form Tagihan tanggal itu (semua salesman, atau `salesCodes`) + hasil tiap nota dari kunjungan hari itu + sisa sekarang (cache; null = faktur
 * tidak ada di cache, 0 = lunas). Urut salesman, lalu toko + nomor.
 */
export async function muatFormTagihan(tanggal: string, salesCodes: string[] | null = null): Promise<FormTagihanSales[]> {
    if (salesCodes && salesCodes.length === 0) return [];
    const head = await db.select().from(formTagihan)
        .where(and(eq(formTagihan.tanggal, tanggal), salesCodes ? inArray(formTagihan.salesCode, salesCodes) : undefined))
        .orderBy(asc(formTagihan.salesCode));
    if (head.length === 0) return [];
    const sales = head.map((h) => h.salesCode);
    const [nota, kunjungan, nama] = await Promise.all([
        db.select().from(formTagihanNota).where(inArray(formTagihanNota.formId, head.map((h) => h.id)))
            .orderBy(asc(formTagihanNota.custName), asc(formTagihanNota.nomor)),
        db.select({ salesCode: aoControlDaily.salesCode, custCode: aoControlDaily.custCode, principle: aoControlDaily.principle,
            checkinAt: aoControlDaily.checkinAt, tagihStatus: aoControlDaily.tagihStatus, tagihAlasan: aoControlDaily.tagihAlasan,
            tagihNota: aoControlDaily.tagihNota }).from(aoControlDaily)
            .where(and(eq(aoControlDaily.date, tanggal), inArray(aoControlDaily.salesCode, sales))),
        db.select({ salesCode: salesProfile.salesCode, salesName: salesProfile.salesName }).from(salesProfile).where(inArray(salesProfile.salesCode, sales)),
    ]);
    const ids = [...new Set(nota.map((n) => n.fakturId))];
    const sisa = new Map((ids.length === 0 ? [] : await db.select({ id: salesInvoiceCache.id, sisa: salesInvoiceCache.outstanding })
        .from(salesInvoiceCache).where(inArray(salesInvoiceCache.id, ids))).map((r) => [Number(r.id), r.sisa == null ? null : Math.max(0, Number(r.sisa))]));
    const namaPer = new Map(nama.map((n) => [n.salesCode, n.salesName]));
    return head.map((h) => {
        const k: KunjunganTagih[] = kunjungan.filter((x) => x.salesCode === h.salesCode);
        return { formId: h.id, salesCode: h.salesCode, salesName: namaPer.get(h.salesCode) ?? h.salesCode, dibuatPada: h.dibuatPada.toISOString(),
            dibuatOleh: h.dibuatOleh, nota: nota.filter((n) => n.formId === h.id).map((n) => ({ ...n,
                hasil: hasilNotaForm({ fakturId: n.fakturId, custCode: n.custCode, principle: n.principle }, k),
                sisaSekarang: sisa.has(n.fakturId) ? (sisa.get(n.fakturId)! <= 0.5 ? 0 : sisa.get(n.fakturId)!) : null })) };
    });
}

/** Ringkasan Form Tagihan satu salesman × principal untuk kepala Rute hari ini; null = belum ada form. */
export async function tagihanHariIni(salesCode: string, principle: string, tanggal: string) {
    const [f] = await muatFormTagihan(tanggal, [salesCode]);
    if (!f) return null;
    const nota = f.nota.filter((n) => n.principle === principle && !n.dibuangPada);
    const tertagih = nota.flatMap((n) => (n.hasil.hasil === "tertagih" ? [n.hasil.nominal] : []));
    return {
        nota: nota.length, toko: new Set(nota.map((n) => n.custCode)).size,
        sisa: Math.round(nota.reduce((s, n) => s + Number(n.sisa), 0) * 100) / 100,
        lewatTempo: nota.filter((n) => n.jatuhTempo && n.jatuhTempo < tanggal).length,
        notaTertagih: tertagih.length, tertagih: Math.round(tertagih.reduce((s, x) => s + x * 100, 0)) / 100,
    };
}

/** Faktur di Form Tagihan salesman tanggal itu (tidak dibuang) — penanda "dibawa" di panel nota kunjungan. */
export async function fakturDiForm(tanggal: string, salesCode: string): Promise<number[]> {
    const rows = await db.select({ id: formTagihanNota.fakturId }).from(formTagihanNota)
        .innerJoin(formTagihan, eq(formTagihan.id, formTagihanNota.formId))
        .where(and(eq(formTagihan.tanggal, tanggal), eq(formTagihan.salesCode, salesCode), isNull(formTagihanNota.dibuangPada)));
    return rows.map((r) => Number(r.id));
}

export const AKSI_NOTA_FORM = ["buang", "pulihkan", "kembali", "batal_kembali"] as const;
export type AksiNotaForm = (typeof AKSI_NOTA_FORM)[number];

/** Buang/pulihkan nota dari form, tandai/batalkan nota fisik kembali. Kembali = jumlah baris berubah (0 = sudah dalam keadaan itu / tak ada). */
export async function ubahNotaForm(aksi: AksiNotaForm, formId: number, fakturId: number, oleh: string): Promise<number> {
    const kini = new Date();
    const set = aksi === "buang" ? { dibuangPada: kini, dibuangOleh: oleh } : aksi === "pulihkan" ? { dibuangPada: null, dibuangOleh: null }
        : aksi === "kembali" ? { kembaliPada: kini, kembaliOleh: oleh } : { kembaliPada: null, kembaliOleh: null };
    const r = await db.update(formTagihanNota).set(set).where(and(eq(formTagihanNota.formId, formId), eq(formTagihanNota.fakturId, fakturId)))
        .returning({ id: formTagihanNota.fakturId });
    return r.length;
}

/**
 * Tambah nota ke form lewat nomornya (owner: "Incaso membuang/menambah"): faktur harus ada di cache dan masih bersisa. Toko = pelanggan faktur
 * (kode pelanggan lengkap; hasil kunjungan tetap cocok dengan kode JKS-nya), principal = cabang pelanggan. Kembali = galat berkalimat atau null.
 */
export async function tambahNotaForm(formId: number, nomor: string, tanggal: string, oleh: string): Promise<string | null> {
    const [f] = await db.select({ id: formTagihan.id }).from(formTagihan).where(and(eq(formTagihan.id, formId), eq(formTagihan.tanggal, tanggal)));
    if (!f) return "Form tagihan tidak ditemukan.";
    const [inv] = await db.select({ id: salesInvoiceCache.id, number: salesInvoiceCache.number, transDate: salesInvoiceCache.transDate,
        dueDate: salesInvoiceCache.dueDate, totalAmount: salesInvoiceCache.totalAmount, primeOwing: salesInvoiceCache.outstanding,
        customerNo: salesInvoiceCache.customerNo, customerName: salesInvoiceCache.customerName })
        .from(salesInvoiceCache).where(sql`upper(btrim(${salesInvoiceCache.number})) = ${nomor.trim().toUpperCase()}`).limit(1);
    const [n] = inv ? notaDariBaris([inv], tanggal) : [];
    if (!inv || !n) return `Nota ${nomor} tidak ditemukan sebagai nota belum lunas (data sinkron).`;
    const [pel] = await db.select({ branch: customer.branchName }).from(customer).where(eq(customer.customerNo, inv.customerNo ?? "")).limit(1);
    if (!pel?.branch) return `Pelanggan nota ${nomor} tidak ditemukan di data sinkron.`;
    const r = await db.insert(formTagihanNota).values({ formId, fakturId: n.id, nomor: n.nomor, custCode: inv.customerNo ?? "", custName: inv.customerName,
        principle: pel.branch, customerNo: inv.customerNo ?? "", tanggalFaktur: n.tanggal, jatuhTempo: n.jatuhTempo, nilai: n.nilai, sisa: n.sisa,
        sumber: "tambahan", ditambahOleh: oleh }).onConflictDoNothing().returning({ id: formTagihanNota.fakturId });
    return r.length === 0 ? `Nota ${n.nomor} sudah ada di form ini (pulihkan bila dibuang).` : null;
}

// ── Cocok Kasir (owner 11 Des 2026) ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Tertagih lapangan (Form Kontrol, per cara bayar) vs setoran Kasir (revisi terakhir tiap kode) per ORANG satu tanggal — kode salesman dilipat
 * lewat gabungan kode bulan itu (sama dengan Kasir). BACA-SAJA; aturan klop Kasir sendiri tidak disentuh.
 * ponytail: hasil tagih sebelum 0047 tidak punya cara bayar -> dihitung tunai (hanya tanggal sebelum rilis).
 */
export async function cocokKasirHari(tanggal: string) {
    const [tagih, setoran, peta, nama] = await Promise.all([
        db.select({ salesCode: aoControlDaily.salesCode, cara: aoControlDaily.tagihCara, nominal: aoControlDaily.tagihNominal })
            .from(aoControlDaily).where(and(eq(aoControlDaily.date, tanggal), eq(aoControlDaily.tagihStatus, "tertagih"))),
        db.select({ kode: kasirSetoran.salesmanKode, revisi: kasirSetoran.revisi, tunai: kasirSetoran.tunai, transfer: kasirSetoran.transfer,
            giro: kasirSetoran.giro }).from(kasirSetoran).where(eq(kasirSetoran.tanggal, tanggal)),
        muatPetaOrang(db, tanggal),
        db.select({ salesCode: salesProfile.salesCode, salesName: salesProfile.salesName }).from(salesProfile),
    ]);
    const lipat = (k: string) => { try { return orangDariKode(k, tanggal, peta.peta); } catch { return k.trim(); } };
    type Baris = { orang: string; kode: Set<string>; tertagih: PerCara; kunjungan: number; setoran: PerCara | null };
    const per = new Map<string, Baris>();
    const ambil = (kode: string) => {
        const o = lipat(kode);
        const b = per.get(o) ?? { orang: o, kode: new Set<string>(), tertagih: { tunai: 0, transfer: 0, giro: 0 }, kunjungan: 0, setoran: null };
        b.kode.add(kode.trim());
        per.set(o, b);
        return b;
    };
    for (const t of tagih) {
        const b = ambil(t.salesCode);
        b.tertagih[t.cara ?? "tunai"] = Math.round((b.tertagih[t.cara ?? "tunai"] + Number(t.nominal ?? 0)) * 100) / 100;
        b.kunjungan++;
    }
    const terakhir = new Map<string, (typeof setoran)[number]>();
    for (const s of setoran) if ((terakhir.get(s.kode)?.revisi ?? 0) < s.revisi) terakhir.set(s.kode, s);
    for (const s of terakhir.values()) {
        const b = ambil(s.kode);
        const x = b.setoran ?? { tunai: 0, transfer: 0, giro: 0 };
        b.setoran = { tunai: x.tunai + Number(s.tunai), transfer: x.transfer + Number(s.transfer), giro: x.giro + Number(s.giro) };
    }
    const namaSales = new Map(nama.map((n) => [n.salesCode, n.salesName]));
    return [...per.values()].map((b) => {
        const total = (p: PerCara) => Math.round((p.tunai + p.transfer + p.giro) * 100) / 100;
        const c = cocokSetoran(b.tertagih, b.setoran);
        return { orang: b.orang, nama: peta.namaKode.get(b.orang) ?? namaSales.get(b.orang) ?? [...b.kode].map((k) => namaSales.get(k)).find(Boolean) ?? b.orang,
            kode: [...b.kode], kunjungan: b.kunjungan, tertagih: { ...b.tertagih, total: total(b.tertagih) },
            setoran: b.setoran ? { ...b.setoran, total: total(b.setoran) } : null, selisih: c.selisih, status: c.status };
    }).sort((a, b) => a.nama.localeCompare(b.nama));
}

/**
 * Nominal tertagih per faktur dari kunjungan LAIN pada tanggal itu (semua salesman, kecuali kunjungan `k` sendiri) — penjaga nota yang sama
 * ditagih dua kali dalam sehari (cocokNotaToko `lain`).
 */
export async function tertagihLainHari(k: { salesCode: string; custCode: string; principle: string; date: string }): Promise<Map<number, number>> {
    const rows = await db.select({ s: aoControlDaily.salesCode, c: aoControlDaily.custCode, p: aoControlDaily.principle, nota: aoControlDaily.tagihNota })
        .from(aoControlDaily).where(and(eq(aoControlDaily.date, k.date), eq(aoControlDaily.tagihStatus, "tertagih"), isNotNull(aoControlDaily.tagihNota)));
    const per = new Map<number, number>();
    for (const r of rows) {
        if (r.s === k.salesCode && r.c === k.custCode && r.p === k.principle) continue;
        for (const x of r.nota ?? []) per.set(Number(x.fakturId), Math.round(((per.get(Number(x.fakturId)) ?? 0) + Number(x.nominal)) * 100) / 100);
    }
    return per;
}
