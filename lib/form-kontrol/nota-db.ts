/*
 * Tujuan: Nota belum lunas toko untuk Form Kontrol (owner 16 Nov 2026): "umur nota, ada berapa nota, umurnya masing-masing, pembayaran, berapa
 *   yang keluar, berapa yang tertagih, real time berdasarkan data dari Incaso". Owner 22 Des 2026: kunjungan membaca cache sales_invoice yang
 *   sisanya dicocokkan dengan Accurate tiap pagi (webhook-backfill ?hantu=sisa) dan diikuti webhook sepanjang hari (produksi 19–22 Des: 2.487 dari
 *   2.489 faktur yang dibayar mengirim webhook faktur). Sapuan basi / webhook diam (dataNotaBerlaku) atau mencatat pembayaran = LANGSUNG dari Accurate, cadangan
 *   cache bila Accurate tidak terbaca. Rute hari ini meringkas dari cache (satu kueri).
 * Caller: app/api/form-kontrol/nota (kunjungan), lib/form-kontrol/db.ts getTodayRoute (ringkasNotaRute), app/api/form-kontrol/tagihan (Incaso).
 * Dependensi: lib/accurate-session (resolveSyncCredentials — identitas sinkron, sama dengan cron/Kasir), lib/sync (accurateHeaders,
 *   bacaSapuanSisa),
 *   ./db (pelangganCabang), ./nota (murni), db sales_invoice + kasir_pelunasan(_faktur) + giro_event (lib/kasir/giro).
 * Main Functions: bacaNotaToko, bacaFakturBayar (susulan), ringkasNotaRute, daftarTagihanKunjungan, pastikanFormTagihan, lengkapiFormTagihan, muatFormTagihan, tagihanHariIni,
 *   siapkanFormTagihan + notaDipegangLain (form H-1, owner 30 Des 2026), fakturDiForm, ubahNotaForm, tambahNotaForm, menungguPostingFaktur (P0.4), cocokKasirHari (owner 11 Des 2026).
 * Side Effects: GET Accurate sales-invoice/list.do (BACA-SAJA, ≤ 3 halaman, 8 dtk per panggilan); SELECT cache + ao_control_daily + kasir_setoran.
 *   Tulis HANYA form_tagihan(+_nota) (Form Tagihan); tidak pernah menulis ke Accurate.
 *
 * Bukti bentuk kueri (lib/invoice-search.ts, produksi Okt 2026): `filter.customerId` EQUAL TERBUKTI menyempitkan; `filter.customerNo` ditolak.
 * `outstandingFilter=true` = filter siap pakai Accurate untuk faktur belum lunas (docs/prd/ACCURATE_API_REFERENCE.md §5). Pagar: baris pelanggan
 * lain dibuang, sisa ≤ Rp 0,50 dibuang (notaDariBaris) — filter yang kelak diabaikan diam-diam tidak menghasilkan angka salah, hanya daftar
 * lebih panjang (lebih dari 3 halaman = `terpotong`, tampil di layar).
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { aoControlDaily, customer, formTagihan, formTagihanNota, giroEvent, kasirPelunasan, kasirPelunasanFaktur, kasirSetoran, salesInvoiceCache,
    salesProfile } from "@/db/schema";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { accurateHeaders, bacaSapuanSisa } from "@/lib/sync";
import { muatPetaOrang } from "@/lib/kasir/hari";
import { orangDariKode } from "@/lib/kasir/rekonsiliasi";
import { kunciDitolak, pelunasanDitolak, tanpaGiroDitolak, type Tolakan } from "@/lib/kasir/giro";
import { pelangganCabang, ruteSemuaSalesman } from "./db";
import { DIBUANG_REBUTAN, PEMEGANG_LINTAS_HARI_MULAI } from "./constants";
import { webhookTerakhir } from "@/lib/accurate-webhook";
import { SISA_MIN, dataNotaBerlaku, menungguPosting, metodeNota, cocokSetoran, hasilNotaForm, notaDariBaris, ringkasNota, tanggalIso, type BagianBayar, type BayarNota, type HasilNotaForm, type KunjunganTagih, type Nota, type NotaDibayar, type NotaToko,
    type PerCara, type RingkasanNota } from "./nota";

import { riwayatDariDetail } from "@/lib/pelunasan/riwayat-faktur";
import type { PelunasanSejak } from "./susulan";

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
        .from(salesInvoiceCache).where(and(eq(salesInvoiceCache.customerNo, customerNo), sql`${salesInvoiceCache.outstanding} > 0.5`));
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
 * Nota belum lunas satu toko kunjungan: pelanggan cabang principal (kode persis / + akhiran). Bawaan: cache bila sapuan sisa masih berlaku
 * dan webhook masih berkabar (sumber "data"), selain itu Accurate langsung. `baca: "accurate"` = selalu langsung (mencatat pembayaran, tombol periksa ulang). Accurate gagal
 * -> cache (sumber "sinkron"). `baca: "sinkron"` = cache tanpa Accurate (ponsel menyiapkan mode luring, owner 12 Des 2026). null = toko tanpa pelanggan di cabang principal (mis. NOO, principal bukan nama cabang Accurate) — layar tidak menampilkan panel.
 * Melempar hanya bila cache juga tidak terbaca.
 */
export async function bacaNotaToko(custCode: string, principle: string, hariIni: string, o: { baca?: "accurate" | "sinkron" } = {}): Promise<NotaToko | null> {
    const pel = (await pelangganCabang([custCode], principle))(custCode);
    if (!pel) return null;
    const dicocokkan = await bacaSapuanSisa().then((s) => s?.mulai ?? null, () => null);
    let sumber: NotaToko["sumber"] = o.baca ?? (dataNotaBerlaku(dicocokkan, webhookTerakhir()) ? "data" : "accurate");
    const langsung = sumber === "accurate" ? await bacaAccurate(pel.id).catch(() => null) : null;
    if (sumber === "accurate" && !langsung) sumber = "sinkron";
    const { rows, terpotong, databaseId } = langsung ?? { rows: await bacaCache(pel.customerNo), terpotong: false, databaseId: "" };
    const nota = notaDariBaris(rows, hariIni);
    // Pembayaran = tambahan; gagal dibaca tidak menggagalkan daftar nota.
    const bayar = await bacaBayar(nota, databaseId).catch(() => []);
    return { sumber, dibacaPada: new Date().toISOString(), dicocokkan, nota, ringkas: ringkasNota(nota), bayar, terpotong, customerNo: pel.customerNo };
}

/** Faktur menurut Accurate saat ini: `baris` = kolom untuk notaDariBaris (sisa = primeOwing), `pelunasan` = yang bertanggal `sejak` atau sesudahnya. */
export type FakturBayar = { id: number; nomor: string; sisa: number; baris: Record<string, unknown>; pelunasan: PelunasanSejak[] };
/**
 * Kunjungan susulan (Q978): faktur yang dibayar + pelunasannya sejak hari kunjungan, LANGSUNG dari Accurate (detail.do), bukan dari cache pelunasan
 * yang bisa tertinggal. Faktur milik pelanggan lain tidak dikembalikan. Melempar bila ada yang tidak terbaca (dicoba lagi, tidak ditebak).
 */
export async function bacaFakturBayar(k: { custCode: string; principle: string; sejak: string; fakturId: readonly number[] }): Promise<FakturBayar[]> {
    const pel = (await pelangganCabang([k.custCode], k.principle))(k.custCode), hasil: FakturBayar[] = [];
    if (!pel || k.fakturId.length === 0) return hasil;
    const sesi = await resolveSyncCredentials();
    if (!sesi.creds) throw new Error(sesi.error);
    const creds = sesi.creds, antre = [...new Set(k.fakturId)];
    await Promise.all([0, 1, 2].map(async () => {
        for (let id = antre.shift(); id !== undefined; id = antre.shift()) {
            const r = await fetch(`${creds.sessionHost}/accurate/api/sales-invoice/detail.do?id=${id}`, { headers: accurateHeaders(creds), cache: "no-store", signal: AbortSignal.timeout(PER_PANGGILAN_MS) });
            const j = r.ok ? await r.json().catch(() => null) as { s?: unknown; d?: BarisAccurate & { number?: unknown; primeOwing?: unknown } } | null : null;
            const d = j?.s === true ? j.d : undefined, riwayat = d ? riwayatDariDetail(d) : null, sisa = Number(d?.primeOwing ?? NaN);
            if (!d || !riwayat || !Number.isFinite(sisa)) throw new Error(`Faktur ${id} tidak terbaca dari Accurate (HTTP ${r.status}).`);
            if (Number(d.customer?.id) !== pel.id) continue;
            const per = new Map<string, PelunasanSejak>();
            for (const x of riwayat) {
                const tanggal = tanggalIso(x.tanggal);
                if (!tanggal) throw new Error(`Tanggal pelunasan ${x.nomor} tidak terbaca.`);
                if (x.batal || x.nilai <= 0 || tanggal < k.sejak) continue;
                per.set(x.nomor, { kunci: `${id}|${x.nomor}`, nomor: x.nomor, tanggal, cara: x.cara, nilai: Math.round(((per.get(x.nomor)?.nilai ?? 0) + x.nilai) * 100) / 100 });
            }
            hasil.push({ id, nomor: String(d.number ?? "").trim(), sisa, baris: d, pelunasan: [...per.values()] });
        }
    }));
    return hasil;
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
        tagihGiroNomor: aoControlDaily.tagihGiroNomor, tagihGiroJatuhTempo: aoControlDaily.tagihGiroJatuhTempo, tagihPembayaran: aoControlDaily.tagihPembayaran,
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
    const ganda = await buktiGanda(tanggal, rows);
    return rows.map(({ namaJks, namaLuar, ...r }) => ({
        ...r, custName: namaJks ?? namaLuar ?? r.custCode, salesName: r.salesName ?? r.salesCode,
        tagihNominal: r.tagihNominal == null ? null : Number(r.tagihNominal),
        checkinAt: r.checkinAt?.toISOString() ?? null, checkoutAt: r.checkoutAt?.toISOString() ?? null,
        nota: perPrincipal.get(r.principle)?.(r.custCode) ?? null,
        buktiGanda: ganda.get(`${r.salesCode}|${r.custCode}|${r.principle}`) ?? [],
    }));
}

/** Kunci bukti instrumen: transfer = bank + referensi, giro = nomor BG (huruf besar, tanpa spasi tepi); tanpa referensi = tidak dinilai. */
const kunciBukti = (b: { cara?: string | null; bank?: string | null; referensi?: string | null; giroNomor?: string | null }) =>
    b.cara === "transfer" && b.referensi?.trim() ? `Referensi ${(b.bank ?? "").trim().toUpperCase()} ${b.referensi.trim().toUpperCase()}`
        : b.cara === "giro" && b.giroNomor?.trim() ? `BG ${b.giroNomor.trim().toUpperCase()}` : null;

/**
 * P0.4 (owner 21 Des 2026: "tandai ke Incaso", tidak ditolak): referensi transfer / nomor BG yang SAMA dicatat juga di kunjungan lain (180 hari
 * terakhir). Kunci peta = sales|toko|principal kunjungan `tanggal`; isi = kalimat per pasangan. Dua transfer sah tetap tersimpan; Incaso memeriksa.
 */
async function buktiGanda(tanggal: string, rows: readonly { salesCode: string; custCode: string; principle: string;
    tagihPembayaran: { cara?: string; bank?: string; referensi?: string | null; giroNomor?: string | null }[] | null }[]) {
    const hasil = new Map<string, string[]>();
    const kunciHari = new Set(rows.flatMap((r) => (r.tagihPembayaran ?? []).flatMap((b) => { const k = kunciBukti(b); return k ? [k] : []; })));
    if (kunciHari.size === 0) return hasil;
    const dari = new Date(Date.parse(`${tanggal}T00:00:00Z`) - 180 * 86_400_000).toISOString().slice(0, 10);
    const { rows: semua } = await db.execute(sql`SELECT a.sales_code, a.cust_code, a.principle, a.date, k->>'cara' AS cara, k->>'bank' AS bank,
            k->>'referensi' AS referensi, k->>'giroNomor' AS giro_nomor,
            coalesce((SELECT j.cust_name FROM jks_master j WHERE j.sales_code = a.sales_code AND j.cust_code = a.cust_code AND j.principle = a.principle
                ORDER BY j.is_active DESC LIMIT 1), a.cust_code) AS nama
        FROM ao_control_daily a CROSS JOIN LATERAL jsonb_array_elements(a.tagih_pembayaran) k
        WHERE a.tagih_status = 'tertagih' AND jsonb_typeof(a.tagih_pembayaran) = 'array' AND a.date >= ${dari}
            AND ((k->>'cara') = 'transfer' AND coalesce(btrim(k->>'referensi'), '') <> '' OR (k->>'cara') = 'giro')`);
    const per = new Map<string, { kunjungan: string; teks: string }[]>();
    for (const x of semua) {
        const k = kunciBukti({ cara: String(x.cara), bank: x.bank as string | null, referensi: x.referensi as string | null, giroNomor: x.giro_nomor as string | null });
        if (!k || !kunciHari.has(k)) continue;
        per.set(k, [...(per.get(k) ?? []), { kunjungan: `${x.sales_code}|${x.cust_code}|${x.principle}|${x.date}`,
            teks: `${x.sales_code} · ${x.nama} · ${String(x.date)}` }]);
    }
    for (const r of rows) {
        const sendiri = `${r.salesCode}|${r.custCode}|${r.principle}|${tanggal}`;
        const catat: string[] = [];
        for (const b of r.tagihPembayaran ?? []) {
            const k = kunciBukti(b);
            const lain = k ? (per.get(k) ?? []).filter((x) => x.kunjungan !== sendiri) : [];
            if (k && lain.length) catat.push(`${k} juga dicatat di ${lain.map((x) => x.teks).join("; ")}`);
        }
        if (catat.length) hasil.set(`${r.salesCode}|${r.custCode}|${r.principle}`, catat);
    }
    return hasil;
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
            .from(salesInvoiceCache).where(and(sql`${salesInvoiceCache.customerNo} = ANY(${sql.param(nomor)}::text[])`, sql`${salesInvoiceCache.outstanding} > 0.5`));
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
            .from(salesInvoiceCache).where(and(sql`${salesInvoiceCache.customerNo} = ANY(${sql.param(nomor)}::text[])`, sql`${salesInvoiceCache.outstanding} > 0.5`));
        const perPelanggan = new Map<string, typeof inv>();
        for (const x of inv) {
            if (!x.customerNo) continue;
            const baris = perPelanggan.get(x.customerNo) ?? [];
            baris.push(x);
            perPelanggan.set(x.customerNo, baris);
        }
        for (const r of rs) {
            const p = cari(r.custCode);
            if (!p) continue;
            const per = isi.get(r.salesCode) ?? new Map<number, IsiNota>();
            for (const n of notaDariBaris(perPelanggan.get(p.customerNo) ?? [], tanggal)) {
                per.set(n.id, { formId: 0, fakturId: n.id, nomor: n.nomor, custCode: r.custCode, custName: r.custName, principle, customerNo: p.customerNo,
                    tanggalFaktur: n.tanggal, jatuhTempo: n.jatuhTempo, nilai: n.nilai, sisa: n.sisa, sumber: "otomatis" });
            }
            isi.set(r.salesCode, per);
        }
    }
    // Di luar JKS, hanya penanggung jawab faktur sendiri dalam divisi yang terverifikasi.
    for (const n of await notaDekatRute(rute, tanggal)) {
        const per = isi.get(n.salesCode) ?? new Map<number, IsiNota>();
        if (!per.has(n.nota.fakturId)) per.set(n.nota.fakturId, n.nota);
        isi.set(n.salesCode, per);
    }
    // P0.4 (Q1089): nota yang uangnya SUDAH diterima penuh di lapangan dan tinggal menunggu posting Incaso tidak dibawa lagi.
    const sisa = new Map([...isi.values()].flatMap((m) => [...m.values()].map((n) => [n.fakturId, Number(n.sisa)] as const)));
    // Gagal dibaca = form tetap tersusun seperti sebelum P0.4 (tanpa pengecualian), bukan gagal sehari penuh.
    const menunggu = await menungguPostingFaktur(sisa, tanggal).catch((e) => { console.error("[form-tagihan] menunggu posting", e); return new Map<number, number>(); });
    for (const m of isi.values()) for (const [id, n] of m) if (Number(n.sisa) - (menunggu.get(id) ?? 0) <= SISA_MIN) m.delete(id);
    return isi;
}

/** Faktur -> kode sales yang rutenya memuat nota itu (hasil notaRute). */
const pengklaimNota = (isi: ReadonlyMap<string, ReadonlyMap<number, IsiNota>>) => {
    const per = new Map<number, Set<string>>();
    for (const [sales, nota] of isi) for (const id of nota.keys()) per.set(id, new Set([...(per.get(id) ?? []), sales]));
    return per;
};

/** Area JKS berisi kelurahan, area pelanggan berisi kode. Jangan samakan teks keduanya.
 * Hanya koordinat fix. Tidak mengubah JKS, master, atau faktur. */
async function notaDekatRute(rute: readonly BarisRute[], tanggal: string) {
    if (!rute.length) return [];
    const { rows } = await db.execute(sql`
        WITH r AS MATERIALIZED (
            SELECT DISTINCT a.s, a.p, t.lat, t.lng FROM jsonb_to_recordset(${JSON.stringify(rute.map(v => ({
                s: v.salesCode, p: v.principle, k: v.custCode,
            })))}::jsonb) AS a(s text,p text,k text)
            JOIN toko_koordinat t ON t.cust_code=a.k AND t.status='fix'
        ), luar AS MATERIALIZED (
            SELECT i.id,i.number,i.trans_date AS "transDate",i.due_date AS "dueDate",i.total_amount AS "totalAmount",
                i.outstanding AS "primeOwing", i.customer_no AS cn, c.name, e.number AS sales, sp.principle AS p,
                regexp_replace(c."customerNo", '-[^-]+$', '') AS kode
            FROM sales_invoice i JOIN customer c ON c."customerNo"=i.customer_no
            JOIN accurate_employee e ON e.id=i.salesman_id AND e.branch_id=c.branch_id
            JOIN sales_profile sp ON sp.sales_code=e.number AND sp.accurate_linked
            WHERE i.outstanding > 0.5 AND i.number LIKE 'INV/%' AND e.salesman AND e.suspended IS NOT TRUE
              AND c.suspended IS NOT TRUE AND upper(trim(c.branch_name))=upper(trim(sp.principle))
              AND EXISTS (SELECT 1 FROM r WHERE r.s=e.number AND r.p=sp.principle)
        )
        SELECT x.* FROM luar x JOIN toko_koordinat t ON t.cust_code=x.kode AND t.status='fix'
        WHERE NOT EXISTS (SELECT 1 FROM jks_master j WHERE j.is_active AND j.principle=x.p AND j.cust_code=x.kode)
        AND NOT EXISTS (SELECT 1 FROM jks_master j WHERE j.is_active AND j.principle=x.p AND j.cust_code=x.cn)
        AND NOT EXISTS (SELECT 1 FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id=f.id
            WHERE f.tanggal=${tanggal} AND n.faktur_id=x.id)
        AND EXISTS (SELECT 1 FROM r WHERE r.s=x.sales AND r.p=x.p AND
            6371000 * 2 * asin(sqrt(least(1, power(sin(radians(t.lat-r.lat)/2),2)
              + cos(radians(t.lat))*cos(radians(r.lat))*power(sin(radians(t.lng-r.lng)/2),2)))) <= 2000)
    `);
    return rows.flatMap(x => {
        const [n] = notaDariBaris([x], tanggal);
        if (!n) return [];
        const nota: IsiNota = { formId: 0, fakturId: n.id, nomor: n.nomor, custCode: String(x.kode), custName: String(x.name),
            principle: String(x.p), customerNo: String(x.cn), tanggalFaktur: n.tanggal, jatuhTempo: n.jatuhTempo,
            nilai: n.nilai, sisa: n.sisa, sumber: "otomatis", ditambahOleh: "Area rute" };
        return [{ salesCode: String(x.sales), nota }];
    });
}

/**
 * Satu nota fisik hanya dibawa satu form. Nota yang sudah aktif di form lain pada tanggal itu dilewati. Toko yang ada di JKS dua salesman
 * sedivisi (produksi 19 Des 2026: 29 toko pada rute Senin 21 Des, 1.032 di semua hari): notanya masuk form salesman FAKTUR itu.
 * P0.3 (owner 21 Des 2026): bila salesman fakturnya bukan salah satu pengklaim, atau tidak diketahui, nota TIDAK dibawa siapa pun — dicatat
 * di form setiap pengklaim sebagai dibuang berpenanda DIBUANG_REBUTAN sampai Incaso memilih (Pulihkan). Dulu nota masuk ke semua form
 * pengklaim (simulasi 22 Des: 25 nota, Rp 90,8 jt, 5 Sales). `salesForm` = formId -> kode sales. `pengklaim` = faktur -> SEMUA kode sales
 * yang rutenya memuat nota itu pada tanggal ini (lengkapiFormTagihan mengisi satu form, jadi pengklaim lain tidak ada di `daftar`).
 */
async function unikForm(tx: Pick<typeof db, "select" | "execute">, tanggal: string, daftar: IsiNota[], salesForm: ReadonlyMap<number, string> = new Map(),
    pengklaim?: ReadonlyMap<number, ReadonlySet<string>>): Promise<IsiNota[]> {
    const aktif = new Set((await tx.select({ id: formTagihanNota.fakturId }).from(formTagihanNota)
        .innerJoin(formTagihan, eq(formTagihan.id, formTagihanNota.formId))
        .where(and(eq(formTagihan.tanggal, tanggal), isNull(formTagihanNota.dibuangPada)))).map((x) => x.id));
    const kode = (x: IsiNota) => (salesForm.get(x.formId ?? 0) ?? "").trim().toUpperCase();
    // P0.3 butir 2, aturan (a): nota yang masih dipegang salesman dari hari sebelumnya hanya boleh masuk form pemegangnya (tanpa aturan rebutan).
    const belumAktif = daftar.filter((x) => !aktif.has(x.fakturId));
    const pegang = await pemegangSebelumnya(tx, tanggal, belumAktif.map((x) => x.fakturId));
    const calon = belumAktif.filter((x) => { const h = pegang.get(x.fakturId); return !h || h.salesCode === kode(x); });
    const klaim = new Map<number, Set<string>>();
    for (const x of calon) klaim.set(x.fakturId, new Set([...(klaim.get(x.fakturId) ?? []), kode(x)]));
    for (const [id, semua] of pengklaim ?? []) {
        if (klaim.has(id)) klaim.set(id, new Set([...klaim.get(id)!, ...[...semua].map((k) => k.trim().toUpperCase())]));
    }
    const rebutan = [...klaim].filter(([id, k]) => k.size > 1 && !pegang.has(id)).map(([id]) => id);
    if (rebutan.length === 0) return calon;
    const { rows } = await tx.execute(sql`SELECT i.id, upper(trim(e.number)) AS sales FROM sales_invoice i
        JOIN accurate_employee e ON e.id = i.salesman_id WHERE i.id = ANY(${sql.param(rebutan)}::bigint[])`);
    const pemilik = new Map(rows.map((r) => [Number(r.id), String(r.sales)]));
    const diRebut = new Set(rebutan);
    const kini = new Date();
    return calon.flatMap((x): IsiNota[] => {
        if (!diRebut.has(x.fakturId)) return [x];
        const p = pemilik.get(x.fakturId);
        if (p && p === kode(x)) return [x];
        // Salesman faktur ikut mengklaim (form ini atau form lain): hanya form pemiliknya yang membawa, form lain tanpa baris.
        if (p && klaim.get(x.fakturId)?.has(p)) return [];
        return [{ ...x, dibuangPada: kini, dibuangOleh: DIBUANG_REBUTAN }];
    });
}

/**
 * P0.3 butir 2 (owner 21 Des 2026, aturan (a) ketat): pemegang nota = salesman pada baris AKTIF (tidak dibuang) TERAKHIR nota itu di form
 * SEBELUM `tanggal` (sejak PEMEGANG_LINTAS_HARI_MULAI) yang belum ditandai kembali. Baris terakhir yang sudah kembali = nota bebas; baris
 * lebih lama tidak dihitung. Kode sales huruf besar tanpa spasi tepi. Saringan lewat form per tanggal (uq_form_tagihan) lalu kunci baris.
 */
async function pemegangSebelumnya(tx: Pick<typeof db, "execute">, tanggal: string, ids: readonly number[]) {
    const per = new Map<number, { salesCode: string; tanggal: string; formId: number }>();
    if (ids.length === 0 || tanggal <= PEMEGANG_LINTAS_HARI_MULAI) return per;
    const { rows } = await tx.execute(sql`SELECT DISTINCT ON (n.faktur_id) n.faktur_id, upper(btrim(f.sales_code)) AS sales, f.tanggal::text AS tanggal,
            f.id AS form_id, n.kembali_pada IS NOT NULL AS kembali
        FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id = f.id
        WHERE f.tanggal >= ${PEMEGANG_LINTAS_HARI_MULAI}::date AND f.tanggal < ${tanggal}::date AND n.dibuang_pada IS NULL
            AND n.faktur_id = ANY(${sql.param([...new Set(ids)])}::bigint[])
        ORDER BY n.faktur_id, f.tanggal DESC, f.id DESC`);
    for (const r of rows) if (!r.kembali) per.set(Number(r.faktur_id), { salesCode: String(r.sales), tanggal: String(r.tanggal), formId: Number(r.form_id) });
    return per;
}

/** Kalimat penolakan untuk nota yang masih dipegang salesman lain (tambah / Pulihkan). */
const kalimatDipegang = (nomor: string, h: { salesCode: string; tanggal: string }) =>
    `Nota ${nomor} masih dipegang ${h.salesCode} sejak form ${h.tanggal} dan belum ditandai kembali. Tandai kembali dulu di daftar Nota belum kembali.`;

export type NotaBelumKembali = { formId: number; fakturId: number; nomor: string; custCode: string; custName: string | null; principle: string;
    sisa: number; sisaSekarang: number; salesCode: string; salesName: string; tanggal: string };

/**
 * Nota yang masih DIPEGANG salesman dari hari sebelum `tanggal` (aturan (a)) dan tidak aktif di form `tanggal`, masih belum lunas di cache:
 * daftar kerja Incaso "Nota belum kembali" (semua salesman, sama dengan cakupan muatFormTagihan di layar Incaso). ponytail: DISTINCT ON atas semua baris form sejak tanggal mulai
 * (±1.600/hari); ratusan ribu baris masih di bawah satu detik — batasi rentang tanggal bila melambat.
 */
export async function notaBelumKembali(tanggal: string): Promise<NotaBelumKembali[]> {
    if (tanggal <= PEMEGANG_LINTAS_HARI_MULAI) return [];
    const { rows } = await db.execute(sql`WITH terakhir AS (
            SELECT DISTINCT ON (n.faktur_id) n.faktur_id, n.form_id, n.nomor, n.cust_code, n.cust_name, n.principle, n.sisa, n.kembali_pada,
                f.sales_code, f.tanggal::text AS tanggal
            FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id = f.id
            WHERE f.tanggal >= ${PEMEGANG_LINTAS_HARI_MULAI}::date AND f.tanggal < ${tanggal}::date AND n.dibuang_pada IS NULL
            ORDER BY n.faktur_id, f.tanggal DESC, f.id DESC)
        SELECT t.*, i.outstanding AS sisa_sekarang, coalesce(p.sales_name, t.sales_code) AS sales_name
        FROM terakhir t JOIN sales_invoice i ON i.id = t.faktur_id
        LEFT JOIN sales_profile p ON p.sales_code = t.sales_code
        WHERE t.kembali_pada IS NULL AND i.outstanding > 0.5
            AND NOT EXISTS (SELECT 1 FROM form_tagihan f2 JOIN form_tagihan_nota n2 ON n2.form_id = f2.id
                WHERE f2.tanggal = ${tanggal}::date AND n2.faktur_id = t.faktur_id AND n2.dibuang_pada IS NULL)
        ORDER BY t.sales_code, t.cust_name, t.nomor`);
    return rows.map((r) => ({ formId: Number(r.form_id), fakturId: Number(r.faktur_id), nomor: String(r.nomor), custCode: String(r.cust_code),
        custName: r.cust_name == null ? null : String(r.cust_name), principle: String(r.principle), sisa: Number(r.sisa),
        sisaSekarang: Number(r.sisa_sekarang), salesCode: String(r.sales_code), salesName: String(r.sales_name), tanggal: String(r.tanggal) }));
}

/** Tandai nota aktif yang belum kembali di satu form sebagai kembali: yang disebut `fakturId` (yang tampil di layar Incaso itu). Kembali = jumlah baris. */
export async function kembaliSemua(formId: number, oleh: string, fakturId: readonly number[]): Promise<number> {
    if (!fakturId.length) return 0;
    const r = await db.update(formTagihanNota).set({ kembaliPada: new Date(), kembaliOleh: oleh })
        .where(and(eq(formTagihanNota.formId, formId), inArray(formTagihanNota.fakturId, [...fakturId]), isNull(formTagihanNota.dibuangPada), isNull(formTagihanNota.kembaliPada)))
        .returning({ id: formTagihanNota.fakturId });
    return r.length;
}

/** Sisip nota form per 500 baris (17 kolom × 500 jauh di bawah batas 65.535 parameter Postgres); nota yang sudah ada dilewati. */
async function sisipNota(tx: Pick<typeof db, "insert">, semua: readonly IsiNota[]) {
    const baru: { formId: number; nomor: string }[] = [];
    for (let i = 0; i < semua.length; i += 500) {
        baru.push(...await tx.insert(formTagihanNota).values(semua.slice(i, i + 500)).onConflictDoNothing()
            .returning({ formId: formTagihanNota.formId, nomor: formTagihanNota.nomor }));
    }
    return baru;
}

/**
 * P0.3: nota rebutan yang ditahan unikForm dicatat (dibuang, berpenanda) di form SETIAP pengklaim yang sudah ada tanggal itu — juga form yang
 * disusun lebih dulu atau yang tidak sedang dilengkapi — supaya pilihan Incaso lengkap. Baris tiap form diambil dari rute salesman itu sendiri
 * (`isi`, kode toko JKS-nya). Baris yang sudah ada (mis. dibuang Incaso) tidak diubah. Nota yang aktif di form mana pun tidak pernah ditahan.
 */
async function catatRebutan(tx: Pick<typeof db, "select" | "insert">, tanggal: string, hasil: readonly IsiNota[],
    isi: ReadonlyMap<string, ReadonlyMap<number, IsiNota>>): Promise<void> {
    const ditahan = [...new Set(hasil.filter((x) => x.dibuangOleh === DIBUANG_REBUTAN).map((x) => x.fakturId))];
    if (ditahan.length === 0) return;
    const forms = await tx.select({ id: formTagihan.id, salesCode: formTagihan.salesCode }).from(formTagihan).where(eq(formTagihan.tanggal, tanggal));
    const kini = new Date();
    const rows = forms.flatMap((f) => ditahan.flatMap((id) => {
        const n = isi.get(f.salesCode)?.get(id);
        return n ? [{ ...n, formId: f.id, dibuangPada: kini, dibuangOleh: DIBUANG_REBUTAN }] : [];
    }));
    for (let i = 0; i < rows.length; i += 500) await tx.insert(formTagihanNota).values(rows.slice(i, i + 500)).onConflictDoNothing();
}

/**
 * Susun Form Tagihan tanggal itu untuk setiap salesman yang punya rute JKS dan belum punya form: SEMUA nota belum lunas (cache sales_invoice)
 * toko rutenya di cabang principal rute. Sekali per salesman per hari (uq_form_tagihan; permintaan serentak = satu pemenang), jadi buang/tambah
 * Incaso tidak tertimpa. Hanya untuk HARI INI atau, lewat siapkanFormTagihan, hari kerja berikutnya: cache = keadaan sekarang, bukan tanggal lampau.
 * `perlu` = kode salesman pemanggil: form-nya sudah ada -> selesai tanpa membaca rute semua salesman (Rute hari ini dimuat berkali-kali).
 * ponytail: dipicu saat Rute hari ini / layar Incaso pertama dibuka (bukan cron) — tanpa jadwal server baru; form terbentuk paling lambat saat
 *   orang pertama membutuhkannya. Nota yang jadi belum lunas sesudahnya (atau cache yang belum segar pagi itu) masuk lewat lengkapiFormTagihan.
 */
export async function pastikanFormTagihan(tanggal: string, o: { oleh?: string; perlu?: string } = {}): Promise<number> {
    const berjalan = penyusunan.get(tanggal);
    if (berjalan) { await berjalan; return 0; }
    if (o.perlu) {
        const [ada] = await db.select({ id: formTagihan.id }).from(formTagihan)
            .where(and(eq(formTagihan.tanggal, tanggal), eq(formTagihan.salesCode, o.perlu))).limit(1);
        if (ada) return 0;
    }
    // Satu proses penyusunan per tanggal, juga ketika 105 ponsel membuka rute bersamaan (cek ulang: SELECT di atas memberi giliran).
    const aktif = penyusunan.get(tanggal);
    if (aktif) { await aktif; return 0; }
    const pekerjaan = susunForm(tanggal, o.oleh);
    penyusunan.set(tanggal, pekerjaan);
    try { return await pekerjaan; } finally { penyusunan.delete(tanggal); }
}
const penyusunan = new Map<string, Promise<number>>();

/**
 * Siapkan form tanggal MENDATANG (owner 30 Des 2026: disiapkan dan dicetak H-1). Form hari ini dipastikan ada lebih dulu, supaya nota yang masih
 * dibawa salesman hari ini terbaca sebagai pemegang. Pagi harinya form ini tidak disusun ulang (uq_form_tagihan): nota yang terbit atau kembali
 * sesudahnya masuk lewat lengkapiNota.
 */
export async function siapkanFormTagihan(tanggal: string, hariIni: string, oleh: string): Promise<number> {
    await pastikanFormTagihan(hariIni);
    return pastikanFormTagihan(tanggal, { oleh });
}

async function susunForm(tanggal: string, oleh?: string): Promise<number> {
    const rute = await ruteSemuaSalesman(tanggal);
    const sales = [...new Set(rute.map((r) => r.salesCode))];
    if (sales.length === 0) return 0;
    const ada = new Set((await db.select({ s: formTagihan.salesCode }).from(formTagihan)
        .where(and(eq(formTagihan.tanggal, tanggal), inArray(formTagihan.salesCode, sales)))).map((r) => r.s));
    const baru = rute.filter((r) => !ada.has(r.salesCode));
    if (baru.length === 0) return 0;
    // P0.3: klaim dari SEMUA rute tanggal itu, juga salesman yang form-nya sudah ada, supaya rebutan dengan mereka ikut terlihat.
    const isi = await notaRute(rute, tanggal);
    return db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"form-tagihan:"+tanggal}))`);
        const headers = [...new Set(baru.map(r => r.salesCode))].sort().map(salesCode => ({ tanggal, salesCode, dibuatOleh: oleh ?? "sistem" }));
        const forms = await tx.insert(formTagihan).values(headers).onConflictDoNothing()
            .returning({ id: formTagihan.id, salesCode: formTagihan.salesCode });
        const semua = await unikForm(tx, tanggal, forms.flatMap(h => [...(isi.get(h.salesCode)?.values() ?? [])].map(n => ({ ...n, formId: h.id }))),
            new Map(forms.map(h => [h.id, h.salesCode])), pengklaimNota(isi));
        // Satu parameter JSON per kelompok. Menghindari pembuatan ribuan placeholder di event loop saat jam masuk.
        for (let i = 0; i < semua.length; i += 1000) {
            await tx.execute(sql`INSERT INTO form_tagihan_nota
                (form_id, faktur_id, nomor, cust_code, cust_name, principle, customer_no,
                    tanggal_faktur, jatuh_tempo, nilai, sisa, sumber, ditambah_oleh, dibuang_pada, dibuang_oleh)
                SELECT "formId", "fakturId", nomor, "custCode", "custName", principle, "customerNo",
                    "tanggalFaktur", "jatuhTempo", nilai, sisa, sumber, "ditambahOleh", "dibuangPada", "dibuangOleh"
                FROM jsonb_to_recordset(${JSON.stringify(semua.slice(i, i + 1000))}::jsonb)
                    AS n("formId" bigint, "fakturId" bigint, nomor text, "custCode" text, "custName" text, principle text,
                        "customerNo" text, "tanggalFaktur" date, "jatuhTempo" date, nilai numeric, sisa numeric, sumber text, "ditambahOleh" text,
                        "dibuangPada" timestamptz, "dibuangOleh" text)
                ON CONFLICT (form_id, faktur_id) DO NOTHING`);
        }
        await catatRebutan(tx, tanggal, semua, isi);
        return forms.length;
    });
}

/**
 * Lengkapi form (hari ini / yang disiapkan H-1) dari rute salesman-nya: nota belum lunas yang belum ada di form ditambah (sumber otomatis); yang
 * dibuang Incaso tetap dibuang, yang sudah ada tidak diubah. Kembali = nota baru per form, atau null bila tidak ada form itu pada tanggal itu.
 * Rute dan nota dibaca sekali untuk semua form yang diminta.
 */
export async function lengkapiNota(formIds: readonly number[], tanggal: string, milik?: (custCode: string | null, salesCode: string) => boolean): Promise<{ formId: number; nomor: string }[] | null> {
    const forms = await db.select({ id: formTagihan.id, salesCode: formTagihan.salesCode }).from(formTagihan)
        .where(and(inArray(formTagihan.id, [...formIds]), eq(formTagihan.tanggal, tanggal)));
    if (forms.length === 0) return null;
    // P0.3: klaim dari SEMUA rute tanggal itu supaya rebutan dengan salesman lain terlihat (tombol Lengkapi Incaso, bukan setiap buka layar).
    const isi = await notaRute(await ruteSemuaSalesman(tanggal), tanggal);
    // `milik` = batas akun Incaso: nota Incaso lain di form yang sama tidak ikut ditarik.
    const kandidat = forms.flatMap((f) => [...(isi.get(f.salesCode)?.values() ?? [])].filter((n) => !milik || milik(n.custCode, f.salesCode)).map((n) => ({ ...n, formId: f.id })));
    return db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"form-tagihan:"+tanggal}))`);
        const hasil = await unikForm(tx, tanggal, kandidat, new Map(forms.map((f) => [f.id, f.salesCode])), pengklaimNota(isi));
        // Baris rebutan tersimpan (dibuang) di form ini DAN form pengklaim lain supaya terlihat di Incaso; yang dihitung = nota baru yang dibawa.
        await catatRebutan(tx, tanggal, hasil, isi);
        return sisipNota(tx, hasil.filter((x) => !x.dibuangPada));
    });
}
export const lengkapiFormTagihan = async (formId: number, tanggal: string, milik?: (custCode: string | null, salesCode: string) => boolean) => (await lengkapiNota([formId], tanggal, milik))?.length ?? null;

/**
 * Nota aktif di form `tanggal` yang ternyata masih dipegang salesman LAIN dari form sebelumnya. Penyusunan tidak menghasilkan keadaan ini; ia muncul
 * bila form hari ini diubah sesudah form besok disiapkan (nota ditambah, atau tanda kembali dibatalkan). Ditampilkan ke Incaso, tidak diubah sendiri.
 */
export async function notaDipegangLain(tanggal: string, form: readonly FormTagihanSales[]) {
    const nota = form.flatMap((f) => f.nota.filter((n) => !n.dibuangPada).map((n) => ({ formId: f.formId, fakturId: n.fakturId, nomor: n.nomor, custCode: n.custCode, salesCode: f.salesCode })));
    const pegang = await pemegangSebelumnya(db, tanggal, nota.map((n) => n.fakturId));
    return nota.flatMap((n) => {
        const h = pegang.get(n.fakturId);
        return h && h.salesCode !== n.salesCode.trim().toUpperCase() ? [{ ...n, pemegang: h.salesCode, sejak: h.tanggal }] : [];
    });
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
    // P0.4 (Q1089): uang yang sudah diterima kunjungan tetapi belum diposting, per nota (dibanding sisa cache sekarang). Gagal dibaca = form
    // gagal dibaca: tanpa angka ini nota yang sudah dibayar tampak belum dibayar.
    const menunggu = await menungguPostingFaktur(new Map([...sisa].flatMap(([id, v]) => v == null ? [] : [[id, v] as [number, number]])), tanggal);
    return head.map((h) => {
        const k: KunjunganTagih[] = kunjungan.filter((x) => x.salesCode === h.salesCode);
        return { formId: h.id, salesCode: h.salesCode, salesName: namaPer.get(h.salesCode) ?? h.salesCode, dibuatPada: h.dibuatPada.toISOString(),
            dibuatOleh: h.dibuatOleh, nota: nota.filter((n) => n.formId === h.id).map((n) => ({ ...n,
                hasil: hasilNotaForm({ fakturId: n.fakturId, custCode: n.custCode, principle: n.principle }, k),
                sisaSekarang: sisa.has(n.fakturId) ? (sisa.get(n.fakturId)! <= 0.5 ? 0 : sisa.get(n.fakturId)!) : null,
                menunggu: menunggu.get(n.fakturId) ?? 0 })) };
    });
}

/** Ringkasan Form Tagihan satu salesman × principal untuk kepala Rute hari ini; null = belum ada form. */
export async function tagihanHariIni(salesCode: string, principle: string, tanggal: string) {
    const [baris, kunjungan] = await Promise.all([
        db.select({ n: formTagihanNota }).from(formTagihan)
            .leftJoin(formTagihanNota, and(eq(formTagihanNota.formId,formTagihan.id),eq(formTagihanNota.principle,principle),isNull(formTagihanNota.dibuangPada)))
            .where(and(eq(formTagihan.tanggal,tanggal),eq(formTagihan.salesCode,salesCode))),
        db.select({ custCode: aoControlDaily.custCode, principle: aoControlDaily.principle, checkinAt: aoControlDaily.checkinAt,
            tagihStatus: aoControlDaily.tagihStatus, tagihAlasan: aoControlDaily.tagihAlasan, tagihNota: aoControlDaily.tagihNota })
            .from(aoControlDaily).where(and(eq(aoControlDaily.date,tanggal),eq(aoControlDaily.salesCode,salesCode),eq(aoControlDaily.principle,principle))),
    ]);
    if (!baris.length) return null;
    const nota = baris.flatMap(({n}) => n && n.fakturId != null ? [n] : []);
    const tertagih = nota.flatMap(n => {
        const hasil = hasilNotaForm(n,kunjungan);
        return hasil.hasil === "tertagih" ? [hasil.nominal] : [];
    });
    return {
        dekat: nota.filter(n => n.ditambahOleh === "Area rute").map(n => ({ kode:n.custCode, nama:n.custName, nomor:n.nomor, sisa:Number(n.sisa) })),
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
    return db.transaction(async tx => {
        if (aksi === "pulihkan") {
            const [f] = await tx.select({ tanggal: formTagihan.tanggal, salesCode: formTagihan.salesCode }).from(formTagihan).where(eq(formTagihan.id,formId));
            if (!f || await sudahDibawa(tx,f.tanggal,fakturId)) return 0;
            const h = (await pemegangSebelumnya(tx, f.tanggal, [fakturId])).get(fakturId);
            if (h && h.salesCode !== f.salesCode.trim().toUpperCase()) return 0;
        }
        const r = await tx.update(formTagihanNota).set(set).where(and(eq(formTagihanNota.formId, formId), eq(formTagihanNota.fakturId, fakturId)))
            .returning({ id: formTagihanNota.fakturId });
        return r.length;
    });
}

/**
 * Tambah nota ke form lewat nomornya (owner: "Incaso membuang/menambah"): faktur harus ada di cache dan masih bersisa. Toko = pelanggan faktur
 * (kode pelanggan lengkap; hasil kunjungan tetap cocok dengan kode JKS-nya), principal = cabang pelanggan. `milik` = batas akun Incaso. Kembali = galat berkalimat atau null.
 */
export async function tambahNotaForm(formId: number, nomor: string, tanggal: string, oleh: string, milik?: (custCode: string | null, salesCode: string) => boolean): Promise<string | null> {
    const [f] = await db.select({ id: formTagihan.id, salesCode: formTagihan.salesCode }).from(formTagihan).where(and(eq(formTagihan.id, formId), eq(formTagihan.tanggal, tanggal)));
    if (!f) return "Form tagihan tidak ditemukan.";
    const [inv] = await db.select({ id: salesInvoiceCache.id, number: salesInvoiceCache.number, transDate: salesInvoiceCache.transDate,
        dueDate: salesInvoiceCache.dueDate, totalAmount: salesInvoiceCache.totalAmount, primeOwing: salesInvoiceCache.outstanding,
        customerNo: salesInvoiceCache.customerNo, customerName: salesInvoiceCache.customerName })
        .from(salesInvoiceCache).where(sql`upper(btrim(${salesInvoiceCache.number})) = ${nomor.trim().toUpperCase()}`).limit(1);
    const [n] = inv ? notaDariBaris([inv], tanggal) : [];
    if (milik && !milik(inv?.customerNo ?? null, f.salesCode)) return `Nota ${nomor} tidak ditemukan di bagian Incaso Anda.`;
    if (!inv || !n) return `Nota ${nomor} tidak ditemukan sebagai nota belum lunas (data sinkron).`;
    const [pel] = await db.select({ branch: customer.branchName }).from(customer).where(eq(customer.customerNo, inv.customerNo ?? "")).limit(1);
    if (!pel?.branch) return `Pelanggan nota ${nomor} tidak ditemukan di data sinkron.`;
    const principle = pel.branch;
    const target = await db.execute(sql`select 1 from sales_profile s join accurate_employee e on e.number=s.sales_code
        join customer c on c.branch_id=e.branch_id and c."customerNo"=${inv.customerNo}
        join branch b on b.id=e.branch_id and upper(trim(b.name))=upper(trim(${principle}))
        where s.sales_code=${f.salesCode} and s.accurate_linked and e.salesman and e.suspended is not true
        and c.suspended is not true and b.suspended is not true`);
    if (target.rows.length !== 1) return "Pelanggan tidak aktif atau berbeda divisi salesman.";
    return db.transaction(async tx => {
        if (await sudahDibawa(tx,tanggal,n.id)) return "Nota sudah aktif di form tanggal ini.";
        const h = (await pemegangSebelumnya(tx, tanggal, [n.id])).get(n.id);
        if (h && h.salesCode !== f.salesCode.trim().toUpperCase()) return kalimatDipegang(n.nomor, h);
        const r = await tx.insert(formTagihanNota).values({ formId, fakturId: n.id, nomor: n.nomor, custCode: inv.customerNo ?? "", custName: inv.customerName,
            principle, customerNo: inv.customerNo ?? "", tanggalFaktur: n.tanggal, jatuhTempo: n.jatuhTempo, nilai: n.nilai, sisa: n.sisa,
            sumber: "tambahan", ditambahOleh: oleh }).onConflictDoNothing().returning({ id: formTagihanNota.fakturId });
        return r.length === 0 ? `Nota ${n.nomor} sudah ada di form ini (pulihkan bila dibuang).` : null;
    });
}

async function sudahDibawa(tx: Pick<typeof db,"select"|"execute">, tanggal: string, id: number) {
    // Penambahan dan pemulihan pada hari yang sama harus berurutan walau dua petugas bekerja bersamaan.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"form-tagihan:"+tanggal}))`);
    const cek = await tx.select({ id: formTagihan.id }).from(formTagihanNota)
        .innerJoin(formTagihan, eq(formTagihan.id, formTagihanNota.formId))
        .where(and(eq(formTagihan.tanggal, tanggal), eq(formTagihanNota.fakturId, id), isNull(formTagihanNota.dibuangPada))).limit(1);
    return cek.length > 0;
}

// ── Cocok Kasir (owner 11 Des 2026) ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Tertagih lapangan (Form Kontrol, per cara bayar) vs setoran Kasir (revisi terakhir tiap kode) per ORANG satu tanggal — kode salesman dilipat
 * lewat gabungan kode bulan itu (sama dengan Kasir). BACA-SAJA; aturan klop Kasir sendiri tidak disentuh.
 * ponytail: hasil tagih sebelum 0047 tidak punya cara bayar -> dihitung tunai (hanya tanggal sebelum rilis).
 */
export async function cocokKasirHari(tanggal: string, sales: readonly string[] | null = null) {
    const [tagih, setoran, peta, nama] = await Promise.all([
        db.select({ salesCode: aoControlDaily.salesCode, cara: aoControlDaily.tagihCara, nota: aoControlDaily.tagihNota, nominal: aoControlDaily.tagihNominal })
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
        const bagian = metodeNota(t.nota);
        if (!bagian.length) bagian.push({ cara: t.cara ?? "tunai", nominal: Number(t.nominal ?? 0) });
        for (const x of bagian) b.tertagih[x.cara] = Math.round((b.tertagih[x.cara] + x.nominal) * 100) / 100;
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
    // `sales` = hanya orang di balik kode ini (akun Incaso); dilipat dulu, karena setorannya bisa tercatat di kode lain orang yang sama.
    const orang = sales && new Set(sales.map(lipat));
    return [...per.values()].filter((b) => !orang || orang.has(b.orang)).map((b) => {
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
/** P0.4: tagih lapangan yang masih dihitung menunggu posting. ponytail: lebih tua dari ini = selisih urusan Incaso, bukan pengurang dasar tagih. */
const HARI_MENUNGGU = 90;
/** Giro yang sekarang berstatus ditolak + isi lembarnya saat ditolak. */
async function giroDitolakSekarang(): Promise<Tolakan[]> {
    const id = kunciDitolak(await db.select({ id: giroEvent.id, kunci: giroEvent.kunci, jenis: giroEvent.jenis }).from(giroEvent).orderBy(asc(giroEvent.id))).map((e) => e.id);
    return id.length ? await db.select({ lembar: giroEvent.lembar }).from(giroEvent).where(inArray(giroEvent.id, id)) as Tolakan[] : [];
}
/** Rupiah per faktur yang masih terpotong di Accurate oleh pelunasan giro ditolak (belum dibatalkan Incaso, menurut bacaan terakhir). */
async function terpotongGiroDitolak(ids: number[], tolakan: readonly Tolakan[]): Promise<Map<number, number>> {
    const per = new Map<number, number>();
    if (!tolakan.length) return per;
    const p = await db.select({ id: kasirPelunasan.pelunasanId, chequeNo: kasirPelunasan.chequeNo, fakturId: kasirPelunasanFaktur.fakturId, nilai: kasirPelunasanFaktur.invoicePayment })
        .from(kasirPelunasanFaktur).innerJoin(kasirPelunasan, and(eq(kasirPelunasan.databaseId, kasirPelunasanFaktur.databaseId), eq(kasirPelunasan.pelunasanId, kasirPelunasanFaktur.pelunasanId)))
        .where(and(eq(kasirPelunasan.metode, "BANK_CHEQUE"), inArray(kasirPelunasanFaktur.fakturId, ids)));
    for (const x of p) if (pelunasanDitolak({ id: Number(x.id), chequeNo: x.chequeNo }, tolakan)) per.set(Number(x.fakturId), (per.get(Number(x.fakturId)) ?? 0) + Number(x.nilai));
    return per;
}
type KunciKunjunganTagih = { salesCode: string; custCode: string; principle: string; date: string };

/**
 * P0.4 tahap 1 (Q115/Q1089, owner 21 Des 2026): uang yang sudah diterima kunjungan (hari apa pun dalam HARI_MENUNGGU) tetapi belum tercermin di
 * sisa Accurate, per faktur — menungguPosting(tagih bersisaAwal, sisa sekarang). `sisa` = sisa Accurate SEKARANG per faktur (bacaan server).
 * `kecuali` = kunjungan yang sedang disimpan (nilainya sendiri tidak mengurangi dirinya). Baris sebelum P0.4 (tanpa sisaAwal) hanya dihitung bila
 * HARI YANG SAMA dengan `hariIni` (penuh, seperti penjaga lama tertagihLainHari): tanpa patokan, lintas hari tidak bisa dinilai.
 */
export async function menungguPostingFaktur(sisa: ReadonlyMap<number, number>, hariIni: string, kecuali?: KunciKunjunganTagih): Promise<Map<number, number>> {
    const per = new Map<number, number>();
    const ids = [...sisa.keys()];
    if (ids.length === 0) return per;
    const dari = new Date(Date.parse(`${hariIni}T00:00:00Z`) - HARI_MENUNGGU * 86_400_000).toISOString().slice(0, 10);
    const { rows } = await db.execute(sql`SELECT a.sales_code, a.cust_code, a.principle, a.date, (x->>'fakturId')::bigint AS faktur_id,
            x AS nota, (x->>'sisaAwal')::numeric AS sisa_awal, a.tagih_cara, a.tagih_giro_nomor, a.tagih_pembayaran
        FROM ao_control_daily a CROSS JOIN LATERAL jsonb_array_elements(a.tagih_nota) x
        WHERE a.tagih_status = 'tertagih' AND jsonb_typeof(a.tagih_nota) = 'array' AND a.date >= ${dari} AND a.date <= ${hariIni}
            AND (x->>'sisaAwal' IS NOT NULL OR a.date = ${hariIni}) AND (x->>'fakturId')::bigint = ANY(${sql.param(ids)}::bigint[])`);
    // P0.4 tahap 4A: bagian yang dibayar giro DITOLAK bukan uang diterima. Selama pelunasannya belum dibatalkan di Accurate, potongannya juga bukan
    // posting uang lain nota itu: sisa dihitung seolah sudah dibatalkan, supaya tunai yang menunggu posting tidak ikut dianggap sudah diposting.
    const ditolak = rows.length ? await giroDitolakSekarang() : [];
    const terpotong = await terpotongGiroDitolak(ids, ditolak);
    const tagih = new Map<number, { nominal: number; sisaAwal: number; diposting?: number }[]>();
    for (const r of rows) {
        if (kecuali && r.sales_code === kecuali.salesCode && r.cust_code === kecuali.custCode && r.principle === kecuali.principle && r.date === kecuali.date) continue;
        const id = Number(r.faktur_id);
        // Baris lama hari ini tanpa patokan: patokan = sisa sekarang (belum diposting = dihitung penuh).
        const sisaAwal = r.sisa_awal == null ? sisa.get(id) ?? 0 : Number(r.sisa_awal);
        tagih.set(id, [...(tagih.get(id) ?? []), { nominal: tanpaGiroDitolak(r.nota as NotaDibayar, { orang: String(r.sales_code), toko: String(r.cust_code), tanggal: String(r.date), pembayaran: r.tagih_pembayaran as BagianBayar[] | null,
            cara: r.tagih_cara as string | null, nomor: r.tagih_giro_nomor as string | null }, ditolak), sisaAwal, diposting: (r.nota as NotaDibayar).diposting }]);
    }
    for (const [id, t] of tagih) {
        const m = menungguPosting(t, (sisa.get(id) ?? 0) + (terpotong.get(id) ?? 0));
        if (m > 0) per.set(id, m);
    }
    return per;
}
