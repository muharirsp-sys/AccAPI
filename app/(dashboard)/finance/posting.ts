/*
 * Tujuan: Klien HTTP + orkestrasi tulis layar Finance (Fiori S6b; ZONA AGENTS §3 TULIS ACCURATE + UANG — wajib tinjauan manusia):
 *   baca pengajuan FastAPI + status attempt server + sesi Accurate, posting Purchase Payment 5 langkah (urutan, payload, dan format
 *   recordKey/clientRef SAMA dengan approveTransfer lama finance/page.tsx:385-516 — rekonsiliasi attempt lama), penyelesaian tidak
 *   pasti, ubah status transfer, simpan tujuan, master pemasok/rekening Accurate (baca-saja).
 * Caller: app/(dashboard)/finance/Finance.tsx.
 * Dependensi: lib/apiBase (FastAPI), lib/finance-post-status (certainlyNotSent, conflictNotSent, purchasePaymentConflict), lib/finance-ui,
 *   lib/tampil (sebabHttp, KOSONG: hanya untuk kalimat yang tampil, tidak untuk catatan yang ditulis ke server).
 * Main Functions: recordKey, bacaSesi, muatFinance, muatMaster, simpanTujuan, simpanPembagianPotongan, tandaiCbdDitransfer, bacaRencana, postingPurchasePayment, buatJurnalLebihBayar, selesaikanTidakPasti, ubahStatusTransfer.
 *   Tahap 3 (owner 10 Des 2026): yang dikirim = rencana pelunasan dari SISA TAGIHAN Accurate yang dibaca langsung (lib/finance-ui
 *   rencanaPelunasan: faktur lunas penuh + potongan berakun + selisih pembulatan); harus sama dengan rencana yang dilihat di dialog.
 *   CBD (owner 16 Des 2026): fakturnya = LPB yang dihubungkan; uang transfernya dibagi bagiCbd, lalu lewat rencana & penjaga yang sama.
 * Side Effects: FastAPI /payments/finance/{data,mapping,proof,update,rinci-potongan} (payments.json); Next /api/finance/purchase-payment
 *   (klaim attempt lalu purchase-payment/bulk-save.do ke Accurate), /attempts, /resolve; /api/finance/jurnal-lebih-bayar (Jurnal Umum
 *   kelebihan transfer sesudah terposting); /api/auth/accurate-session; /api/proxy GET vendor, glaccount & purchase-payment list.do (baca-saja).
 */
import type { Load } from "@/components/fiori/interactive";
import { resolveApiBase } from "@/lib/apiBase";
import { certainlyNotSent, conflictNotSent, purchasePaymentConflict } from "@/lib/finance-post-status";
import { alasanBertandaCbd, alasanCbd, alasanFaktur, alasanTransfer, bagiCbd, bedaPengajuan, potongKelompok, rencanaPelunasan, rpPersis, saringCatatan, tandaCbd, tanggalCbd, type AttemptFinance, type FakturAccurate, type Rencana } from "@/lib/finance-ui";
import { KOSONG, sebabHttp } from "@/lib/tampil";

export type FinanceMapping = { principle?: string; vendorNo?: string; vendorName?: string; bankNo?: string; bankName?: string };
export type ProofMeta = { proof_id?: string; original_filename?: string; stored_filename?: string; sha256?: string; url?: string };
/** invoiceNo = Faktur Pembelian Accurate (LPB); paymentAmount = uang transfer untuk faktur ini; potongan + rinciannya per jenis dari pengajuan. */
export type DetailInvoice = { record_id: string; invoiceNo: string; paymentAmount: number; invoicePrincipal?: string; potongan?: number; potonganRinci?: Record<string, number>; catatan?: string; /** Tanda "CBD …" faktur ini di Accurate (sinkron terakhir). */ cbd?: string };
export type Resolusi = { from?: string; to?: string; source?: string; by?: string; at?: string; note?: string } | null;

export type FinanceRecord = {
    draft_label: string;
    draft_id: string;
    submission_id: string;
    principle: string;
    tipe_pengajuan: string;
    total_invoice: number;
    total_potongan: number;
    invoice_concat: string;
    detail_invoices: DetailInvoice[];
    total_nilai: number;
    /** Hanya rute Bank Panin: nominal yang tercetak di SPPD (rupiah bulat per baris surat) = uang yang keluar dari bank. */
    nilai_transfer?: number;
    keterangan: string;
    jenis_pembayaran?: string;
    payment_method: string;
    submitted_date: string;
    status_pembayaran: string;
    sppd_no?: string;
    transfer_date?: string;
    transfer_proof?: ProofMeta;
    /** Status BERLAKU dari server ("failed" lama bergalat ambigu = unknown); `_raw` = tersimpan apa adanya. */
    accurate_post_status?: string;
    accurate_post_status_raw?: string;
    accurate_post_error?: string;
    accurate_purchase_payment_number?: string;
    accurate_posted_by?: string;
    /** WITA (kontrak S6-0e). */
    accurate_posted_at?: string;
    accurate_post_resolution?: Resolusi;
    mapping?: FinanceMapping;
    /** Pemasok Faktur Pembelian Accurate (sinkron Pembayaran); "" = belum tersinkron / campur. */
    vendor_accurate?: string;
    /** CBD: invoice performa yang ditransfer, jumlah LPB terhubung (> 0 = detail_invoices berisi LPB itu, nilainya tagihan LPB), dan
     *  potongan per jenis untuk seluruh pengajuan. */
    performa?: Array<{ nomor: string; nilai: number }>;
    lpb_terhubung?: number;
    potongan_rinci?: Record<string, number>;
};

/** CBD yang belum terposting di tanggal bayar mana pun, dan LPB bertanda CBD di Accurate yang belum dihubungkan. */
export type CbdTerbuka = { submission_id: string; draft_label: string; principle: string; date: string; total: number; lpb: number };
/** `diajukan` = terlanjur diajukan biasa: postingnya ditolak, dikembalikan ke Pembayaran dulu baru bisa dihubungkan. */
export type LpbCbdLepas = { no_lpb: string; principle: string; nilai: number; cbd: string; diajukan?: boolean };

export type SesiAccurate = { tersambung: boolean; alias: string; id: string };

export type DataFinance = {
    rows: FinanceRecord[];
    total: number;
    /** Tanggal bayar data ini (dipakai saat menulis status, bukan isian tanggal yang mungkin sudah berganti). */
    date: string;
    cbdTerbuka: CbdTerbuka[];
    lpbLepas: LpbCbdLepas[];
    attempts: Map<string, AttemptFinance | null>;
    attemptsGalat?: string;
    sesi: SesiAccurate | null;
    sesiGalat?: string;
    /** Date.now() saat dimuat — umur attempt bertambah sejak itu. */
    dimuat: number;
};

const API_BASE = resolveApiBase();
const SERVER_DIAM = "Server Pembayaran tidak menjawab.";
let cachedCsrfToken = "";

/** URL berkas FastAPI (ekspor Excel, bukti tersimpan) — dibuka peramban dengan cookie sesi. */
export const urlBerkas = (path: string) => `${API_BASE}${path}`;

/** Jawaban tulis TIDAK PASTI (koneksi putus, status ≥ 502, badan bukan JSON): tulisannya mungkin sudah terjadi. */
export class TidakPasti extends Error {}

/** Penyelesaian tercatat di server posting, tetapi catatan Finance ditolak: JANGAN diulang buta — muat ulang lalu periksa status. */
export class SeparuhJalan extends Error {}

/** Kunci baris = clientRef command. FORMAT TIDAK BOLEH BERUBAH: attempt lama dicocokkan dengan string ini (sameRecord). */
export function recordKey(record: FinanceRecord) {
    return `${record.draft_id || "-"}|${record.submission_id || "-"}|${record.principle}|${record.tipe_pengajuan}`;
}

function toAccurateDate(ymd: string) {
    const [year, month, day] = ymd.split("-");
    if (!year || !month || !day) return "";
    return `${day}/${month}/${year}`;
}

/** Galat FastAPI menurut KODE status (sebagian pesan warisan berbahasa Inggris: "Forbidden", "CSRF token invalid"). */
function galatFastapi(status: number, error: unknown, umum: string): string {
    if (status === 401) return "Sesi berakhir. Masuk ulang lalu ulangi.";
    if (status === 403) return "Akun Anda belum berwenang untuk aksi ini, atau token keamanan kedaluwarsa (muat ulang halaman).";
    const teks = saringCatatan(typeof error === "string" ? error : "");
    return teks || `${umum} (HTTP ${status}).`;
}

async function bacaTeks(res: Response): Promise<Record<string, unknown> | null> {
    const text = await res.text().catch(() => "");
    try {
        const j: unknown = text ? JSON.parse(text) : null;
        return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

async function getBackendCsrfToken(forceRefresh = false): Promise<string> {
    if (cachedCsrfToken && !forceRefresh) return cachedCsrfToken;
    let res: Response;
    try {
        res = await fetch(`${API_BASE}/api/me`, { credentials: "include" });
    } catch {
        throw new Error(`${SERVER_DIAM} Tidak ada yang diubah.`);
    }
    const data = await bacaTeks(res);
    if (!res.ok || !data?.csrf_token) throw new Error("Token keamanan server Pembayaran tidak tersedia; muat ulang halaman lalu ulangi.");
    cachedCsrfToken = String(data.csrf_token);
    return cachedCsrfToken;
}

/**
 * POST ke FastAPI (JSON atau FormData) dengan CSRF; 403 → token segar lalu ulang sekali (kode lama). Jawaban `ok` → data;
 * penolakan jelas (JSON, < 502) → Error(pesan); putus / ≥ 502 / bukan JSON → TidakPasti.
 */
async function postFastapi(path: string, body: unknown, umum: string): Promise<Record<string, unknown>> {
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;
    const init = (token: string): RequestInit => ({
        method: "POST",
        credentials: "include",
        headers: isForm ? { "X-CSRF-Token": token } : { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: isForm ? (body as FormData) : JSON.stringify(body),
    });
    const kirim = async (token: string) => {
        try {
            return await fetch(`${API_BASE}${path}`, init(token));
        } catch {
            throw new TidakPasti(`${SERVER_DIAM} Hasilnya belum pasti.`);
        }
    };
    let res = await kirim(await getBackendCsrfToken());
    if (res.status === 403) res = await kirim(await getBackendCsrfToken(true));
    const data = await bacaTeks(res);
    if (res.status >= 502 || data === null) throw new TidakPasti(`Server Pembayaran tidak memberi jawaban yang pasti (HTTP ${res.status}).`);
    if (!res.ok || data.ok !== true) throw new Error(galatFastapi(res.status, data.error, umum));
    return data;
}

// ── Baca ────────────────────────────────────────────────────────────────────────────────────────────────

async function bacaFinance(date: string): Promise<Load<Pick<DataFinance, "rows" | "total" | "date" | "cbdTerbuka" | "lpbLepas">>> {
    let res: Response;
    try {
        res = await fetch(`${API_BASE}/payments/finance/data?date=${encodeURIComponent(date)}`, { credentials: "include", cache: "no-store" });
    } catch {
        return { status: "galat", error: `${SERVER_DIAM} Daftar pengajuan tidak bisa dimuat; tidak ada yang dikirim ke Accurate.` };
    }
    const data = await bacaTeks(res);
    if (!res.ok || data?.ok !== true) {
        // Hanya tampil (load.error): kode HTTP disaring, sebabnya ditulis sebagai kalimat (audit desain 001 No 30).
        return { status: "galat", error: data === null ? `Server Pembayaran memberi jawaban yang tidak terbaca. ${sebabHttp(res.status)}`
            : saringCatatan(galatFastapi(res.status, data.error, "Daftar pengajuan gagal dimuat")) };
    }
    return {
        status: "siap",
        data: {
            rows: (data.data as FinanceRecord[] | undefined) ?? [], total: Number(data.total_all || 0), date: String(data.date || date),
            cbdTerbuka: (data.cbd_terbuka as CbdTerbuka[] | undefined) ?? [], lpbLepas: (data.lpb_cbd_lepas as LpbCbdLepas[] | undefined) ?? [],
        },
    };
}

/** Sesi Accurate SEGAR (tanpa cache): database yang terbuka sekarang. Dipakai saat memuat daftar dan saat dialog BL-03 dibuka. */
export async function bacaSesi(): Promise<{ sesi: SesiAccurate | null; galat?: string }> {
    try {
        const res = await fetch("/api/auth/accurate-session", { cache: "no-store" });
        const d = (await bacaTeks(res)) as { databaseConnected?: boolean; databaseAlias?: string | null; databaseId?: string | number | null } | null;
        if (!res.ok || !d) return { sesi: null, galat: res.status === 401 ? "Sesi berakhir. Masuk ulang." : "Sesi Accurate tidak terbaca." };
        return { sesi: { tersambung: Boolean(d.databaseConnected), alias: String(d.databaseAlias ?? ""), id: d.databaseId == null ? "" : String(d.databaseId) } };
    } catch {
        return { sesi: null, galat: "Sesi Accurate tidak terbaca." };
    }
}

/**
 * Status attempt server per baris (maks. 100 kelompok dan ±6.000 karakter query per permintaan — potongKelompok); baris tanpa faktur
 * sah tidak ditanyakan (= null).
 * ponytail: nomor faktur yang memuat koma terpecah di parameter GET (subjek beda dari POST) → tampil "belum"; server tetap
 * memblokir posting kedua lewat klaim 409. Kirim kelompok sebagai JSON bila nomor berkoma pernah muncul.
 */
async function bacaAttempts(rows: FinanceRecord[]): Promise<{ map: Map<string, AttemptFinance | null>; galat?: string }> {
    const map = new Map<string, AttemptFinance | null>();
    const ditanya = rows.filter((r) => !alasanFaktur(r.detail_invoices));
    for (const r of rows) map.set(recordKey(r), null);
    const params = ditanya.map((r) => `invoices=${encodeURIComponent(r.detail_invoices.map((d) => d.invoiceNo.trim()).join(","))}`);
    for (const indeks of potongKelompok(params)) {
        const bagian = indeks.map((i) => ditanya[i]);
        const q = indeks.map((i) => params[i]).join("&");
        try {
            const res = await fetch(`/api/finance/purchase-payment/attempts?${q}`, { cache: "no-store" });
            const d = await bacaTeks(res);
            const isi = d?.data as Array<{ attempt: AttemptFinance | null }> | undefined;
            if (!res.ok || d?.ok !== true || !Array.isArray(isi) || isi.length !== bagian.length) {
                return { map, galat: saringCatatan(typeof d?.error === "string" ? d.error : "") || `Status posting dari server tidak terbaca. ${sebabHttp(res.status)}` };
            }
            bagian.forEach((r, j) => map.set(recordKey(r), isi[j]?.attempt ?? null));
        } catch {
            return { map, galat: "Status posting dari server tidak terbaca (koneksi putus)." };
        }
    }
    return { map };
}

/** Pengajuan tanggal bayar `date` + status attempt server + sesi Accurate. Galat daftar = galat; attempt/sesi gagal dicatat terpisah. */
export async function muatFinance(date: string): Promise<Load<DataFinance>> {
    const [daftar, sesi] = await Promise.all([bacaFinance(date), bacaSesi()]);
    if (daftar.status !== "siap" || !daftar.data) return { status: "galat", error: daftar.error };
    const attempts = await bacaAttempts(daftar.data.rows);
    return {
        status: "siap",
        data: { ...daftar.data, attempts: attempts.map, attemptsGalat: attempts.galat, sesi: sesi.sesi, sesiGalat: sesi.galat, dimuat: Date.now() },
    };
}

export type OpsiMaster = { no: string; nama: string };
/** `rekeningTerbatas` = sambungan Accurate belum punya izin daftar akun (token lama): hanya rekening yang pernah dipakai membayar. */
export type MasterAccurate = { pemasok: OpsiMaster[]; rekening: OpsiMaster[]; terpotong: boolean; rekeningTerbatas: boolean };

/** list.do lewat /api/proxy method GET (baca-saja; pola api-wrapper). Maks. 10 halaman; Accurate memberi 100 baris per halaman. */
async function daftarAccurate(endpointPath: string, fields: string, pick: (x: Record<string, unknown>) => OpsiMaster | null, saring: Record<string, string> = {}) {
    const semua: OpsiMaster[] = [];
    let page = 1;
    let pageCount = 1;
    do {
        const res = await fetch("/api/proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpointPath, method: "GET", payload: { fields, "sp.pageSize": 100, "sp.page": page, ...saring } }),
        });
        const d = (await bacaTeks(res)) as { s?: boolean; d?: unknown; sp?: { pageCount?: number }; error?: string } | null;
        if (!res.ok || !d?.s || !Array.isArray(d.d)) throw new Error(saringCatatan(typeof d?.error === "string" ? d.error : "") || `HTTP ${res.status}`);
        for (const x of d.d as Record<string, unknown>[]) { const o = pick(x); if (o) semua.push(o); }
        pageCount = Number(d.sp?.pageCount ?? 1) || 1;
        page += 1;
    } while (page <= pageCount && page <= 10);
    return { semua: semua.sort((a, b) => a.nama.localeCompare(b.nama, "id")), terpotong: pageCount > 10 };
}

/**
 * Master pemasok dan rekening bank dari database Accurate sesi ini (it02 #13). Tidak menulis apa pun.
 * Rekening = akun Kas & Bank aktif (glaccount/list.do, izin glaccount_view; owner 17 Des 2026). Token dari sebelum izin itu diminta
 * menjawab insufficient_scope: sementara dipakai rekening pelunasan pembelian terakhir (≤ 1.000) supaya posting tidak terkunci, dan
 * layar meminta masuk ulang Accurate.
 */
export async function muatMaster(): Promise<Load<MasterAccurate>> {
    const rekeningAkun = async () => {
        try {
            const r = await daftarAccurate("/api/glaccount/list.do", "id,no,name,suspended", (x) => {
                const no = String(x.no ?? "").trim();
                return no && x.suspended !== true ? { no, nama: String(x.name ?? "") } : null;
            }, { "filter.accountType.op": "EQUAL", "filter.accountType.val[0]": "CASH_BANK", "filter.leafOnly": "true" });
            return { semua: r.semua, terbatas: false };
        } catch (e) {
            if (!/insufficient_scope/i.test(e instanceof Error ? e.message : "")) throw e;
        }
        const r = await daftarAccurate("/api/purchase-payment/list.do", "id,bank", (x) => {
            const b = (x.bank ?? {}) as Record<string, unknown>;
            const no = String(b.no ?? "").trim();
            return no && b.suspended !== true ? { no, nama: String(b.name ?? "") } : null;
        }, { "sp.sort": "transDate|desc" });
        return { semua: [...new Map(r.semua.map((o) => [o.no, o])).values()], terbatas: true };
    };
    try {
        const [pemasok, rekening] = await Promise.all([
            daftarAccurate("/api/vendor/list.do", "id,vendorNo,name,suspended", (x) => {
                const no = String(x.vendorNo ?? x.no ?? "").trim();
                return no && x.suspended !== true ? { no, nama: String(x.name ?? "") } : null;
            }),
            rekeningAkun(),
        ]);
        return { status: "siap", data: { pemasok: pemasok.semua, rekening: rekening.semua, terpotong: pemasok.terpotong, rekeningTerbatas: rekening.terbatas } };
    } catch (e) {
        const pesan = e instanceof Error ? e.message : "";
        return { status: "galat", error: `Daftar pemasok/rekening Accurate gagal dimuat${pesan && !/^HTTP/.test(pesan) ? `: ${pesan}` : "."}` };
    }
}

// ── Tulis ───────────────────────────────────────────────────────────────────────────────────────────────

/** Simpan tujuan (mapping per principal di FastAPI). Lempar Error/TidakPasti bila gagal. */
export async function simpanTujuan(record: FinanceRecord, mapping: FinanceMapping) {
    if (!mapping.vendorNo || !mapping.bankNo) throw new Error("Pemasok dan rekening bank Accurate wajib dipilih.");
    await postFastapi("/payments/finance/mapping", {
        principle: record.principle,
        vendorNo: mapping.vendorNo,
        vendorName: mapping.vendorName || "",
        bankNo: mapping.bankNo,
        bankName: mapping.bankName || "",
    }, "Tujuan gagal disimpan");
}

/** Owner 16 Des 2026: ubah pembagian potongan klaim/pembelian satu pengajuan (LPB: total tetap; CBD: totalnya boleh diisi di sini).
 *  Server menolak 409 bila posted/unknown. */
export async function simpanPembagianPotongan(record: FinanceRecord, rinci: { klaim: number; pembelian: number }) {
    await postFastapi("/payments/finance/rinci-potongan", {
        submission_id: record.submission_id, draft_id: record.draft_id, principle: record.principle, tipe_pengajuan: record.tipe_pengajuan, potongan_rinci: rinci,
    }, "Pembagian potongan gagal disimpan");
}

function updateFinanceStatus(record: FinanceRecord, date: string, body: Record<string, unknown>) {
    return postFastapi("/payments/finance/update", {
        items: [{
            principle: record.principle,
            tipe_pengajuan: record.tipe_pengajuan,
            submission_id: record.submission_id,
            draft_id: record.draft_id,
            date,
            ...body,
        }],
    }, "Status Finance gagal disimpan");
}

/** Tandai belum transfer / kembalikan ke Pembayaran (Ajukan Ulang). Server menolak 409 bila posting posted/unknown (BL-49). */
export async function ubahStatusTransfer(record: FinanceRecord, date: string, status: "Belum Transfer" | "Ajukan Ulang") {
    await updateFinanceStatus(record, date, { status_pembayaran: status });
}

async function uploadProof(file: File | null, existing?: ProofMeta) {
    if (existing?.proof_id) return existing;
    if (!file) throw new Error("Bukti transfer wajib diunggah.");
    const fd = new FormData();
    fd.append("file", file);
    const res = await postFastapi("/payments/finance/proof", fd, "Bukti transfer gagal diunggah");
    return res.proof as ProofMeta;
}

/** Owner 16 Des 2026: CBD ditransfer sebelum LPB-nya datang — catat tanggal + bukti sekarang; postingnya menyusul. Tanpa tulis ke Accurate. */
export async function tandaiCbdDitransfer(record: FinanceRecord, date: string, transferDate: string, proofFile: File | null) {
    const proof = await uploadProof(proofFile, record.transfer_proof);
    await updateFinanceStatus(record, date, { status_pembayaran: "Sudah Transfer", transfer_date: transferDate, proof_id: proof.proof_id });
}

type PurchasePaymentPayload = {
    bankNo: string; vendorNo: string; branchId: number; chequeAmount: number; transDate: string; chequeDate: string; paymentMethod: string; description: string;
    detailInvoice: Extract<Rencana, { ok: true }>["detailInvoice"];
};

/** Sisa tagihan + pemasok + cabang Faktur Pembelian langsung dari Accurate (GET list.do bersaring nomor, 50 per permintaan; baca-saja). */
async function bacaFakturAccurate(nomor: string[]): Promise<FakturAccurate[]> {
    const out: FakturAccurate[] = [];
    for (let i = 0; i < nomor.length; i += 50) {
        const bagian = nomor.slice(i, i + 50);
        const payload: Record<string, unknown> = { fields: "id,number,primeOwing,vendor,branch,transDate,description", "sp.pageSize": 100, "filter.number.op": "EQUAL" };
        bagian.forEach((n, k) => { payload[`filter.number.val[${k}]`] = n; });
        let res: Response;
        try {
            res = await fetch("/api/proxy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpointPath: "/api/purchase-invoice/list.do", method: "GET", payload }) });
        } catch {
            throw new Error("Sisa tagihan faktur di Accurate tidak terbaca (koneksi putus). Tidak ada yang dikirim.");
        }
        const d = (await bacaTeks(res)) as { s?: boolean; d?: unknown; error?: string } | null;
        if (!res.ok || !d?.s || !Array.isArray(d.d)) throw new Error(`Sisa tagihan faktur di Accurate tidak terbaca${saringCatatan(typeof d?.error === "string" ? d.error : "") ? `: ${saringCatatan(String(d?.error))}` : ""}. Tidak ada yang dikirim.`);
        for (const x of d.d as Record<string, unknown>[]) {
            const sisa = typeof x.primeOwing === "number" ? x.primeOwing : Number.NaN;
            const vendorNo = String((x.vendor as { vendorNo?: unknown } | undefined)?.vendorNo ?? "");
            if (!Number.isFinite(sisa)) throw new Error(`Sisa tagihan ${String(x.number)} di Accurate tidak terbaca. Tidak ada yang dikirim.`);
            const cabang = x.branch as { id?: unknown; name?: unknown } | undefined;
            out.push({ number: String(x.number ?? ""), sisa, vendorNo, branchId: Number(cabang?.id) || 0, branchName: String(cabang?.name ?? ""),
                tanggal: String(x.transDate ?? "").split("/").reverse().join("-"), cbd: tandaCbd(x.description) });
        }
    }
    return out;
}

/**
 * Rencana pelunasan satu pengajuan dari Accurate SEKARANG (dipakai dialog untuk ditampilkan, dan diulang tepat sebelum kirim). CBD
 * hanya lewat LPB terhubungnya (`lpbTerakhir` = tanggal LPB terakhir, bagian dari jejak); NON_LPB tidak punya Faktur Pembelian.
 */
export async function bacaRencana(record: FinanceRecord): Promise<Rencana & { lpbTerakhir?: string }> {
    const salah = alasanCbd(record.tipe_pengajuan, record.lpb_terhubung) ?? alasanFaktur(record.detail_invoices) ?? alasanTransfer(record);
    if (salah) return { ok: false, alasan: salah };
    if (record.tipe_pengajuan === "CBD") {
        const lpb = record.detail_invoices.map((d) => d.invoiceNo.trim());
        const accurate = await bacaFakturAccurate([...new Set(lpb)]);
        const bagi = bagiCbd({ dibayar: Number(record.total_nilai || 0), potonganRinci: record.potongan_rinci ?? {}, totalPotongan: Number(record.total_potongan || 0), catatan: record.keterangan }, lpb, accurate);
        const rencana = bagi.ok ? rencanaPelunasan(bagi.faktur, accurate, record.nilai_transfer) : bagi;
        if (!rencana.ok) return rencana;
        const tanggal = accurate.map((f) => f.tanggal ?? "");
        if (tanggal.some((x) => !/^\d{4}-\d{2}-\d{2}$/.test(x))) return { ok: false, alasan: "Tanggal LPB di Accurate tidak terbaca; tanggal pelunasan CBD belum bisa ditentukan." };
        const lpbTerakhir = tanggal.sort().at(-1)!;
        return { ...rencana, lpbTerakhir, jejak: `${rencana.jejak}|${lpbTerakhir}` };
    }
    const faktur = record.detail_invoices.map((d) => ({ invoiceNo: d.invoiceNo, paymentAmount: Number(d.paymentAmount || 0), potongan: Number(d.potongan || 0), potonganRinci: d.potonganRinci, catatan: d.catatan }));
    const accurate = await bacaFakturAccurate([...new Set(faktur.map((f) => f.invoiceNo.trim()))]);
    const bertanda = accurate.map((f) => alasanBertandaCbd(f.number, f.cbd)).find(Boolean); // bisa ditandai sesudah diajukan
    return bertanda ? { ok: false, alasan: bertanda } : rencanaPelunasan(faktur, accurate, record.nilai_transfer);
}

function buildPurchasePaymentPayload(record: FinanceRecord, mapping: FinanceMapping, proof: ProofMeta, transferDate: string, rencana: Extract<Rencana, { ok: true }> & { lpbTerakhir?: string }): PurchasePaymentPayload[] {
    const cbd = record.tipe_pengajuan === "CBD";
    const accDate = toAccurateDate(cbd ? tanggalCbd(transferDate, rencana.lpbTerakhir) : transferDate);
    const principal = [...new Set(record.detail_invoices.map((d) => (d.invoicePrincipal || d.invoiceNo).trim()).filter(Boolean))];
    const potongan = rencana.baris.reduce((t, b) => t + b.potongan, 0);
    const lebih = rencana.lebihBayar;
    return [{
        bankNo: mapping.bankNo || "",
        vendorNo: rencana.vendorNo,
        branchId: rencana.branchId,
        chequeAmount: rencana.chequeAmount,
        transDate: accDate,
        chequeDate: accDate,
        paymentMethod: "BANK_TRANSFER",
        // Pola keterangan Finance di Accurate: "PT X (INV a, b) / POT. CLAIM (Rp ..)", lalu jejak pengajuan & bukti.
        description: [
            `${record.principle} (INV ${principal.join(", ")})`.slice(0, (lebih ? 80 : 120) - (cbd ? 21 : 0)), // total ≤ 295 huruf = yang terbukti diterima Accurate
            ...(cbd ? [`CBD TGL ${toAccurateDate(transferDate)}`] : []), // kebiasaan Finance: tanggal uangnya keluar
            ...(lebih ? [`LEBIH BAYAR ${rpPersis(lebih)} (JURNAL)`] : []),
            ...(potongan > 0 ? [`POT. (Rp ${Math.round(potongan).toLocaleString("id-ID")})`] : []),
            `SPPD: ${record.sppd_no || "-"}`,
            `Draft: ${record.draft_label || record.draft_id || "-"}`,
            `Submission: ${record.submission_id || "-"}`,
            `Bukti: ${proof.stored_filename || proof.original_filename || "-"}`,
            `SHA256: ${(proof.sha256 || "").slice(0, 16)}`,
        ].join(" | "),
        detailInvoice: rencana.detailInvoice,
    }];
}

/** `belum` = Purchase Payment-nya aman terposting, hanya jurnalnya yang belum ada; bisa diulang (server mencari nomornya dulu). */
export type HasilJurnal = { jenis: "dibuat"; nomor: string; nilai: number } | { jenis: "belum"; pesan: string };

export type HasilPosting =
    | { jenis: "terposting"; nomor: string; catatan?: string; jurnal?: HasilJurnal }
    /** Record ini sedang diposting sesi/tab lain (attempt `sending` segar): TIDAK ada tulis ledger dari tab ini. */
    | { jenis: "sedang"; pesan: string }
    /** Mungkin sudah tersimpan di Accurate: baris dikunci sampai Finance menyelesaikan. `nomor` = nomor PP yang SUDAH dijawab Accurate
     *  (posting terjadi, hanya catatan Finance yang gagal). */
    | { jenis: "tidak_pasti"; pesan: string; nomor?: string }
    /** Koneksi ke Accurate tak pernah terbentuk (`not_sent`; penolakan Accurate = TIDAK PASTI, C11): boleh diposting ulang. */
    | { jenis: "gagal"; pesan: string }
    /** Pasti tidak terkirim ke Accurate. `tercatat` = catatan "gagal" sudah ditulis ke FastAPI (bukti sudah terunggah). */
    | { jenis: "tidak_terkirim"; pesan: string; tercatat: boolean };

type CommandOut = {
    state?: string; accurateId?: string; accurateNumber?: string; message?: string; response?: unknown; error?: string;
    generation?: number; currentGeneration?: number; claimed?: boolean; code?: string;
    live?: { attemptId: string; state: string; accurateId: string; accurateNumber: string; targetDbId: string; sameRecord: boolean; sameTarget: boolean; stale?: boolean } | null;
} | null;

/**
 * Transfer & posting satu pengajuan — urutan SAMA dengan approveTransfer lama: pra-cek → sesi Accurate → simpan tujuan → unggah
 * bukti → command server (klaim attempt SEBELUM kirim; clientRef = recordKey) → catat hasil ke FastAPI. Yang berubah hanya
 * penyajian: hasil dikembalikan (bukan toast). `kunciLokal` dipanggil SEBELUM pencatatan "unknown" ke server (review #3: bila
 * pencatatan gagal, baris tetap terkunci di tab ini).
 * Galat yang DILEMPAR = belum ada yang ditulis ke mana pun (dialog tetap terbuka); selain itu hasil dikembalikan.
 */
export async function postingPurchasePayment(p: {
    record: FinanceRecord; mapping: FinanceMapping; transferDate: string; proofFile: File | null; date: string; kunciLokal: () => void;
    /** Database yang DITAMPILKAN di dialog BL-03 (bacaan segar). Server menolak 409 bila sesi saat POST berbeda (tinjauan A-1). */
    expectedDatabaseId: string;
    /** Rencana pelunasan yang DILIHAT Finance di dialog (Rencana.jejak); dibaca ulang dari Accurate tepat sebelum kirim dan harus sama.
     *  "" HANYA untuk "Catat hasil posting" (server sudah mencatat terposting; fakturnya sudah lunas): tanpa rencana — server menjawab
     *  409 posted untuk himpunan faktur yang sama, bukan kiriman kedua. */
    jejakRencana: string;
}): Promise<HasilPosting> {
    const { record, mapping, transferDate, date } = p;
    const key = recordKey(record);
    if (record.accurate_post_status === "posted") throw new Error("Pengajuan ini sudah terposting ke Accurate.");
    if (!transferDate) throw new Error("Tanggal transfer wajib diisi.");
    if (!mapping.vendorNo || !mapping.bankNo) throw new Error("Pemasok dan rekening bank Accurate wajib lengkap.");
    if (!p.expectedDatabaseId) throw new Error("Database Accurate tujuan belum terbaca; tutup lalu buka lagi dialog ini. Tidak ada yang dikirim.");
    type JawabanSesi = { databaseConnected?: boolean; databaseId?: string | number | null; databaseAlias?: string | null };
    let sessionData: JawabanSesi | null = null;
    try {
        const sessionRes = await fetch("/api/auth/accurate-session", { cache: "no-store" });
        sessionData = sessionRes.ok ? (await bacaTeks(sessionRes)) as JawabanSesi | null : null;
    } catch { /* sessionData tetap null */ }
    if (!sessionData?.databaseConnected) throw new Error("Login dan buka database Accurate dulu sebelum posting. Tidak ada yang dikirim.");
    // Tinjauan A-1: sesi bisa berganti database di tab lain sejak dialog dibuka — berhenti SEBELUM simpan tujuan (belum ada yang ditulis).
    if (String(sessionData.databaseId ?? "") !== p.expectedDatabaseId) {
        throw new Error(`Database Accurate berganti sejak dialog dibuka (sekarang ${sessionData.databaseAlias || `ID ${sessionData.databaseId ?? KOSONG}`}). Tidak ada yang dikirim; muat ulang lalu periksa tujuan.`);
    }
    // Tinjauan B-5: data di layar bisa usang (tab/orang lain mengubah pengajuan). Baca ulang baris ini SEBELUM langkah tulis pertama.
    const segar = await bacaFinance(date);
    if (segar.status !== "siap" || !segar.data) throw new Error("Data pengajuan terbaru tidak terbaca; tidak ada yang dikirim. Muat ulang lalu ulangi.");
    const beda = bedaPengajuan(record, segar.data.rows.find((r) => recordKey(r) === key));
    if (beda) throw new Error(`Pengajuan berubah sejak dimuat (${beda}); tidak ada yang dikirim. Tutup dialog, muat ulang, lalu periksa lagi.`);
    // Tinjauan tahap 3: "Catat hasil posting" TIDAK PERNAH mengirim ke Accurate — hanya mencatat percobaan server yang sudah terposting.
    if (!p.jejakRencana) return catatHasilTerposting(p);
    // Tahap 3: sisa tagihan dibaca ulang dari Accurate SEBELUM langkah tulis pertama; rencana harus sama dengan yang ditampilkan.
    const rencana = await bacaRencana(record);
    if (!rencana.ok) throw new Error(`${rencana.alasan} Tidak ada yang dikirim.`);
    if (rencana.jejak !== p.jejakRencana) throw new Error("Sisa tagihan di Accurate berubah sejak dialog dibuka; tidak ada yang dikirim. Tutup lalu buka lagi dialog untuk melihat rencana terbaru.");
    if (rencana.vendorNo !== mapping.vendorNo) throw new Error(`Pemasok tujuan (${mapping.vendorNo}) berbeda dengan pemasok faktur di Accurate (${rencana.vendorNo}); pilih ${rencana.vendorNo}. Tidak ada yang dikirim.`);

    let proof: ProofMeta | undefined;
    let payload: PurchasePaymentPayload[] = [];
    let sent = false;
    let accurateRes: unknown;
    let posted: { id: string; number: string; note?: string } | null = null;
    // Command server menolak SEBELUM klaim (4xx / claimed:false) = pasti belum terkirim ke Accurate.
    let notSent = false;
    // AM-014: "failed" hanya bila Accurate MENJAWAB menolak (atau gagal sebelum terkirim). Timeout/non-JSON/gateway/sukses tanpa
    // id = "unknown": baris dikunci sampai seseorang memeriksa purchase-payment di Accurate — mengulang buta = bayar dua kali.
    const recordNotPosted = async (postStatus: "failed" | "unknown", message: string, response?: unknown) => {
        if (postStatus === "unknown") p.kunciLokal();
        if (!proof?.proof_id) return false;
        try {
            await updateFinanceStatus(record, date, {
                status_pembayaran: "Sudah Transfer",
                transfer_date: transferDate,
                proof_id: proof.proof_id,
                accurate_post_status: postStatus,
                accurate_post_error: message.slice(0, 1000),
                ...(response === undefined ? {} : { accurate_post_response: response }),
                accurate_payload_digest: `${proof.sha256 || ""}:${JSON.stringify(payload).length}`,
            });
            return true;
        } catch {
            // galat Accurate yang asli tetap yang ditampilkan
            return false;
        }
    };
    try {
        await simpanTujuan(record, mapping);
        proof = await uploadProof(p.proofFile, record.transfer_proof);
        payload = buildPurchasePaymentPayload(record, mapping, proof, transferDate, rencana);
        sent = true;
        // AM-014 / C.12: server mengklaim attempt SEBELUM kirim, jadi reload / tab lain / user lain untuk himpunan faktur yang
        // sama mendapat 409, bukan purchase-payment kedua.
        const res = await fetch("/api/finance/purchase-payment", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ clientRef: key, expectedDatabaseId: p.expectedDatabaseId, payload, lebihBayar: rencana.lebihBayar }),
        });
        const out = (await bacaTeks(res)) as CommandOut;
        if (conflictNotSent(res.status, out)) {
            // 409 SEBELUM klaim dengan kode terdaftar (database sesi berganti, tinjauan A-1) = pasti belum terkirim; 409 lain = tidak pasti.
            notSent = true;
            throw new Error(out?.error || "Server posting menolak sebelum mengirim ke Accurate.");
        }
        const conflict = res.status === 409 ? purchasePaymentConflict(out) : null;
        if (conflict === "in_flight") {
            // Tinjauan S6-0a: record INI sedang diposting sesi/tab lain — hasilnya dicatat sesi itu. Menulis "unknown" di sini bisa
            // mendahului "posted"-nya lalu membuatnya tertolak (post_status_conflict).
            return { jenis: "sedang", pesan: "Pengajuan ini sedang diposting dari sesi atau tab lain; hasilnya dicatat sesi itu." };
        }
        if (conflict === "posted" && out?.live) {
            // Attempt record INI di database INI sudah posted (mis. browser ditutup sebelum mencatat). Record/draft/database lain
            // dengan faktur yang sama TIDAK ditandai posted (review M3).
            posted = { id: out.live.accurateId, number: out.live.accurateNumber, note: `Percobaan server ${out.live.attemptId} sudah terposting: ${out.live.accurateNumber}` };
        } else if (res.status === 409) {
            const why = out?.live?.state === "posted"
                ? `${out.error} Dari pengajuan atau database lain (${out.live.targetDbId}). Periksa sebelum menandai apa pun.`
                : out?.error || "Percobaan posting sebelumnya belum pasti.";
            await recordNotPosted("unknown", why, out?.live);
            return { jenis: "tidak_pasti", pesan: saringCatatan(why) };
        } else if (!res.ok || !out?.state) {
            // claimed:false (validasi/izin/sesi/DB sebelum klaim) = pasti belum terkirim -> tidak dikunci.
            notSent = certainlyNotSent(res.status, out);
            // "(HTTP nnn)" tetap di catatan: python_backend/shared.py AMBIGUOUS_POST_ERROR membaca "HTTP 50x" pada catatan "failed"
            // (5xx claimed:false) sebagai TIDAK PASTI. Layar menyaringnya lewat saringCatatan (audit desain 001 No 30).
            throw new Error(out?.error || `Server posting tidak berhasil (HTTP ${res.status}).`);
        } else {
            accurateRes = out.response;
            if (out.state !== "posted") {
                const failed = out.state === "rejected" || out.state === "not_sent";
                await recordNotPosted(failed ? "failed" : "unknown", out.message || out.state, out.response);
                return failed ? { jenis: "gagal", pesan: saringCatatan(out.message || out.state) } : { jenis: "tidak_pasti", pesan: saringCatatan(out.message || out.state) };
            }
            posted = { id: out.accurateId || "", number: out.accurateNumber || "" };
        }
        await updateFinanceStatus(record, date, {
            status_pembayaran: "Sudah Transfer",
            transfer_date: transferDate,
            proof_id: proof.proof_id,
            accurate_post_status: "posted",
            accurate_purchase_payment_number: posted.number,
            accurate_purchase_payment_id: posted.id,
            accurate_post_response: accurateRes ?? out?.live,
            accurate_payload_digest: `${proof.sha256 || ""}:${JSON.stringify(payload).length}`,
            ...(posted.note ? { resolution_note: posted.note } : {}),
        });
        return { jenis: "terposting", nomor: posted.number, catatan: posted.note, ...(rencana.lebihBayar ? { jurnal: await buatJurnalLebihBayar(record, p.expectedDatabaseId) } : {}) };
    } catch (err: unknown) {
        const adaPesan = err instanceof Error && Boolean(err.message);
        // Cadangan catatan TIDAK diubah: python_backend/shared.py AMBIGUOUS_POST_ERROR mencocokkan kalimat persis ini (catatan
        // "failed" lama = TIDAK PASTI). Layar memakai kalimat tugas (audit desain 001 No 30).
        const message = adaPesan ? (err as Error).message : "Gagal posting purchase-payment Accurate.";
        const pesan = (adaPesan ? saringCatatan(message) : "") || "Posting Pembayaran ke Accurate gagal.";
        // Belum sampai command, atau command menolak sebelum klaim = pasti tidak terkirim. Selain itu (jaringan putus ke command,
        // 5xx, pencatatan "posted" ke FastAPI gagal) server MUNGKIN sudah mengirim: tidak pasti, attempt server tetap memblokir.
        if (!sent || notSent) {
            const tercatat = await recordNotPosted("failed", message, accurateRes);
            return { jenis: "tidak_terkirim", pesan, tercatat };
        }
        await recordNotPosted("unknown", message, accurateRes);
        return { jenis: "tidak_pasti", pesan, ...(posted?.number ? { nomor: posted.number } : {}) };
    }
}

/**
 * "Catat hasil posting": percobaan server untuk himpunan faktur pengajuan INI sudah terposting (mis. peramban ditutup sebelum mencatat).
 * Dibaca ulang dari /attempts lalu dicatat ke FastAPI; tidak ada kiriman ke Accurate apa pun keadaannya (tinjauan tahap 3).
 */
async function catatHasilTerposting(p: { record: FinanceRecord; transferDate: string; proofFile: File | null; date: string; expectedDatabaseId: string }): Promise<HasilPosting> {
    const { record } = p;
    const { map, galat } = await bacaAttempts([record]);
    const a = map.get(recordKey(record));
    if (galat || !a || a.state !== "posted" || !a.accurateNumber || a.clientRef !== recordKey(record)) {
        throw new Error(`Server belum mencatat posting terposting untuk pengajuan ini${galat ? ` (${galat})` : ""}; muat ulang lalu periksa statusnya. Tidak ada yang dikirim.`);
    }
    const proof = await uploadProof(p.proofFile, record.transfer_proof);
    const catatan = `Percobaan server ${a.attemptId} sudah terposting: ${a.accurateNumber}`;
    try {
        await updateFinanceStatus(record, p.date, {
            status_pembayaran: "Sudah Transfer", transfer_date: p.transferDate, proof_id: proof.proof_id, accurate_post_status: "posted",
            accurate_purchase_payment_number: a.accurateNumber, accurate_purchase_payment_id: a.accurateId ?? "", resolution_note: catatan,
        });
    } catch (e) {
        if (e instanceof TidakPasti) return { jenis: "tidak_pasti", pesan: e.message, nomor: a.accurateNumber };
        throw e;
    }
    return { jenis: "terposting", nomor: a.accurateNumber, catatan, ...(a.lebihBayar && a.jurnal?.status !== "posted" ? { jurnal: await buatJurnalLebihBayar(record, p.expectedDatabaseId) } : {}) };
}

/**
 * Jurnal Umum untuk kelebihan transfer pengajuan yang SUDAH terposting. Nilai, tanggal, rekening, pemasok, dan cabangnya ditentukan
 * server; di sini hanya menyebut faktur mana. Tidak pernah melempar: Purchase Payment-nya sudah tersimpan apa pun hasil jurnalnya.
 */
export async function buatJurnalLebihBayar(record: FinanceRecord, expectedDatabaseId: string): Promise<HasilJurnal> {
    const ulangi = "Periksa Jurnal Umum di pengajuan ini setelah 2 menit; tombolnya aman ditekan lagi.";
    try {
        const res = await fetch("/api/finance/jurnal-lebih-bayar", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ invoiceNos: record.detail_invoices.map((d) => d.invoiceNo), expectedDatabaseId }),
        });
        const out = (await bacaTeks(res)) as { state?: string; number?: string; lebihBayar?: number; message?: string; error?: string } | null;
        if (res.ok && out?.state === "posted") return { jenis: "dibuat", nomor: String(out.number ?? ""), nilai: Number(out.lebihBayar || 0) };
        if (res.ok && out?.state === "unknown") return { jenis: "belum", pesan: `${saringCatatan(out.message) || "Jawaban Accurate belum pasti."} ${ulangi}` };
        return { jenis: "belum", pesan: saringCatatan(out?.error || out?.message) || `Jurnal belum dibuat. ${sebabHttp(res.status)}` };
    } catch {
        return { jenis: "belum", pesan: `Server tidak memberi jawaban. ${ulangi}` };
    }
}

const PESAN_RESOLVE: Record<string, string> = {
    wrong_database: "Percobaan ini dikirim ke database Accurate lain. Buka database itu, periksa di sana, lalu selesaikan.",
    in_flight: "Percobaan baru saja dikirim; Accurate mungkin masih memproses. Tunggu 2 menit lalu periksa lagi.",
    changed: "Percobaan berubah saat diselesaikan. Muat ulang lalu periksa lagi.",
    already_posted: "Server sudah mencatat percobaan ini TERPOSTING. Pilih “Ada di Accurate” dengan nomor Purchase Payment-nya.",
};

/**
 * Penyelesaian TIDAK PASTI oleh Finance (D-14; atestasi manual, bukan verifikasi provider): attempt server dulu, lalu catatan FastAPI.
 * Toleran: 404 no_open_attempt (unknown lama tanpa attempt server, atau attempt sudah diselesaikan tetapi catatan tertinggal) dan
 * already_posted bila keputusannya "ada". Lempar Error = tidak ada yang berubah / pesan untuk dialog; TidakPasti = jawaban tidak jelas.
 */
export async function selesaikanTidakPasti(p: { record: FinanceRecord; date: string; ada: boolean; nomor: string; sumber: string; alasan: string }) {
    const { record } = p;
    let number = p.ada ? p.nomor.trim() : "";
    // Tinjauan A-5: "Ada" tanpa nomor dulu terkirim sebagai "absent" — membuka posting ulang untuk pembayaran yang ADA.
    if (p.ada && !number) throw new Error("Isi nomor Purchase Payment yang Anda lihat di Accurate.");
    let r: Response;
    try {
        r = await fetch("/api/finance/purchase-payment/resolve", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                invoiceNos: (record.detail_invoices || []).map((it) => it.invoiceNo),
                decision: number ? "posted" : "absent",
                accurateNumber: number,
                reason: p.alasan.trim(),
                checkedSource: p.sumber.trim(),
            }),
        });
    } catch {
        throw new TidakPasti("Server tidak memberi jawaban yang pasti; penyelesaian mungkin sudah tercatat.");
    }
    const out = (await bacaTeks(r)) as { code?: string; error?: string } | null;
    if (r.status >= 502 || out === null) throw new TidakPasti("Server tidak memberi jawaban yang pasti; penyelesaian mungkin sudah tercatat.");
    const serverOk = r.ok || (r.status === 404 && out.code === "no_open_attempt");
    if (out.code === "already_posted" && number) {
        // Server sudah mencatat TERPOSTING: catatan Finance hanya boleh memakai nomor yang sama dengan attempt server (tinjauan A-5).
        const { map, galat } = await bacaAttempts([record]);
        const nomorServer = map.get(recordKey(record))?.accurateNumber ?? "";
        if (galat) throw new Error(`Server sudah mencatat percobaan ini TERPOSTING, tetapi nomornya tidak terbaca (${galat}). Muat ulang lalu periksa lagi.`);
        if (nomorServer.trim().toUpperCase() !== number.toUpperCase()) {
            throw new Error(`Server mencatat percobaan ini TERPOSTING sebagai ${nomorServer || "(tanpa nomor)"}, berbeda dengan nomor yang Anda isi (${number}). Periksa lagi di Accurate.`);
        }
        number = nomorServer.trim(); // ejaan server yang dicatat
    } else if (!serverOk) {
        const pesan = r.status === 401 ? "Sesi berakhir. Masuk ulang lalu ulangi."
            : r.status === 403 ? "Hanya Finance yang berwenang menyelesaikan posting tidak pasti."
            : (out.code && PESAN_RESOLVE[out.code]) || saringCatatan(out.error) || `Penyelesaian ditolak server. ${sebabHttp(r.status)}`;
        throw new Error(pesan);
    }
    // D-14: alasan dan sumber yang DIKETIK Finance ikut tersimpan di catatan FastAPI (accurate_post_resolution.note, ≥ 15 karakter).
    const dasar = number ? `dicek manual di Accurate: ${number} ada` : "dicek manual di Accurate: tidak ditemukan";
    try {
        await updateFinanceStatus(record, p.date, {
            status_pembayaran: "Sudah Transfer",
            transfer_date: record.transfer_date || "",
            proof_id: record.transfer_proof?.proof_id || "",
            accurate_post_status: number ? "posted" : "failed",
            ...(number ? { accurate_purchase_payment_number: number } : { accurate_post_error: "dicek manual: tidak ada di Accurate" }),
            resolution_note: `${dasar}. ${p.sumber.trim()}: ${p.alasan.trim()}`.slice(0, 500),
        });
    } catch (e) {
        if (e instanceof TidakPasti) throw e;
        // Tinjauan B-4: attempt server sudah selesai, catatan Finance ditolak (mis. 400 tanggal transfer/bukti belum ada di rekaman lama).
        // Mengulang dari dialog yang sama akan ditolak lagi — penanggung jawab memeriksa status setelah dimuat ulang.
        throw new SeparuhJalan(`Penyelesaian tercatat di server posting, tetapi catatan Finance gagal disimpan: ${e instanceof Error ? e.message : ""}`);
    }
    return number;
}
