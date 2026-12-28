/**
 * Tujuan: orkestrasi KIRIM Pelunasan (sales-receipt bulk-save) sebagai fungsi murni — dipindah dari cabang sales-receipt
 *   `executeBulkPayload` (`app/(dashboard)/api-wrapper/page.tsx` basis 95859d59, S6e-2 butir 7): lock idempotency → paket (bagiPaket:
 *   pasangan ayat silang tidak dipisah) lewat /api/proxy (tanpa jawaban server = diulang dengan lock yang sama, opsional) → laporan per
 *   baris → /api/idempotency/complete. Hasil per baris: terposting | gagal (pasti tidak terkirim)
 *   | tidak_pasti (C11) | ditahan (mirip riwayat Accurate, butuh izin Finance).
 * Caller: app/(dashboard)/api-wrapper/page.tsx (executeBulkPayload); S6e-2b (wizard Pelunasan).
 * Main Functions: kirimPelunasan, bagiPaket, rapikanLebihBayar, JEDA_ULANG_MS.
 * Side Effects: HTTP lewat `postJson` DIINJEKSI (lock, proxy, complete); pencarian riwayat (petunjuk) lewat `cariRiwayat` DIINJEKSI.
 *   Tidak ada toast/Excel — pemanggil yang menampilkan.
 */
import { buildSalesReceiptIdempotencyPayload } from "../sales-receipt-fingerprint.ts";
import { memuatPlaceholderAkun, salesReceiptRowReports } from "../sales-receipt-upload.ts";
import type { Bebas } from "./sel.ts";

export type HasilKirim = "terposting" | "gagal" | "tidak_pasti" | "ditahan";
export type BarisHasil = {
    /** Indeks baris di `rows` masukan. */
    index: number;
    /** Nomor paket (mulai 1). */
    paket: number;
    outcome: HasilKirim;
    message: string;
    /** Kode server bila ditolak sebelum kirim (SALES_RECEIPT_LOCK_REQUIRED, database_changed, ACCURATE_HISTORY, …). */
    code?: string;
    /** Nomor sales-receipt Accurate yang identik (ditahan) atau mirip (petunjuk tidak pasti). */
    receiptNumbers?: string[];
    /** Item jawaban Accurate per baris (terposting). */
    item?: unknown;
};
/** `status` HTTP + JSON jawaban (null bila bukan JSON). Galat jaringan = melempar. */
export type JawabanHttp = { status: number; data: unknown };
export type OverrideKirim = { allowDuplicateKeys?: string[]; allowLockedKeys?: string[]; allowHistoryKeys?: string[]; overrideReason?: string };
export type DepsKirim = {
    postJson: (url: string, body: unknown) => Promise<JawabanHttp>;
    /** Database Accurate yang DITAMPILKAN ke pengguna (dikirim ke proxy; berbeda dari sesi = 409 database_changed). */
    expectedDatabaseId: string;
    override?: OverrideKirim;
    /** Petunjuk untuk baris tidak pasti (pratinjauRiwayatAccurate): kunci → nomor mirip. Tidak pernah menaikkan ke terposting. */
    cariRiwayat?: (rows: Bebas[]) => Promise<Map<string, string[]>>;
    lapor?: (p: { tahap: "lock" | "paket" | "ulang" | "sepi"; paket?: number; totalPaket?: number; dari?: number; sampai?: number; detik?: number; sebab?: string }) => void;
    ukuranPaket?: number;
    /** Jeda (ms) sebelum kirim ulang paket yang tidak dijawab server aplikasi; bawaan [] (tanpa ulang). Wizard Pelunasan: JEDA_ULANG_MS. */
    jedaUlang?: number[];
    /** Tidur yang bisa diganti uji. */
    tidur?: (ms: number) => Promise<void>;
    /** Dipanggil sebelum tiap paket (mis. menunggu lewat menit sibuk penyegaran kasir). */
    tungguSepi?: () => Promise<void>;
    /**
     * Sisa piutang Accurate TERKINI per No. Nota (dibaca sebelum paket); faktur tak terbaca boleh tidak ada di peta. Tanpa ini =
     * perilaku lama (tidak dirapikan). Lihat rapikanLebihBayar.
     */
    sisaFaktur?: (faktur: string[]) => Promise<Map<string, number>>;
    /**
     * Sisa piutang tiap No. Nota SAAT TINJAU (parsePelunasan `sisaAwal`). Bila ada (dan `sisaFaktur`), sisa semua faktur paket dibaca ulang
     * sebelum paket; baris yang sisa fakturnya turun LEBIH dari yang sudah dikirim menu ini sendiri ditahan (SISA_BERUBAH). Lihat sisaBerubah.
     */
    sisaAwal?: Map<string, number>;
    /** Akun potongan Selisih Pembulatan (langkah Akun; bawaan 600136). */
    akunSelisih?: string;
};

const fakturBayar = (row: Bebas): string[] => (Array.isArray(row?.detailInvoice) ? row.detailInvoice : [])
    .filter((l: Bebas) => Number(l?.paymentAmount) > 0).map((l: Bebas) => String(l.invoiceNo ?? "").trim()).filter(Boolean);

/**
 * 2 Des 2026 (pemulihan NKA 27/11): INV/2610/M100150 dibayar TF + Kas + 18 dokumen ayat silang; sesudah dokumen sebelumnya masuk, sisa
 * Accurate 4.793.512,9978 sedangkan dokumen terakhir membayar 4.793.513 → Accurate menolak "Pembayaran faktur … melebihi nilai piutang
 * fakturnya", padahal sisi − pasangannya masuk: 110120 timpang Rp4.793.513. Sisa Accurate berdesimal 4–6, jadi pecahan rupiah dari dokumen
 * yang lebih dulu masuk tidak terlihat saat pratinjau. Bila baris-baris faktur dalam `rows` membayar lebih dari `sisa` sebesar PECAHAN
 * SEN (< BATAS_PECAHAN), baris faktur dokumen TERAKHIR dikurangi kelebihannya dan selisihnya dicatat sebagai potongan akun selisih bernilai
 * NEGATIF: uang/cek dokumen tetap (pasangan 110120 tetap seimbang), faktur terbayar persis sisanya. Bentuk ini diterima Accurate
 * (110120.2026.11.01154). Server meneruskan koreksi nominal ini karena identitas lock = pelanggan + tanggal + himpunan faktur tanpa nominal
 * (planSalesReceiptRows).
 * ponytail (gate-verifier 2 Des): hanya pecahan sen — kelebihan ≥ Rp0,01 = salah alokasi/dobel sungguhan, dibiarkan ditolak Accurate agar
 * terlihat; batas ini juga menjaga penjaga riwayat server (nominal dibulatkan 2 desimal) tetap melihat nominal yang sama. Batas yang
 * diketahui: izin Finance ACCURATE_HISTORY tercatat atas kunci asli, jadi baris yang dirapikan DAN ditahan riwayat tetap ditahan (gagal aman).
 */
export const BATAS_PECAHAN = 0.01;

export function rapikanLebihBayar(rows: Bebas[], sisa: Map<string, number>, akunSelisih: string) {
    const out = [...rows];
    const ubah: Array<{ index: number; faktur: string; lebih: number }> = [];
    const letak = new Map<string, Array<[number, number]>>();
    rows.forEach((r, i) => (Array.isArray(r?.detailInvoice) ? r.detailInvoice : []).forEach((l: Bebas, j: number) => {
        const f = String(l?.invoiceNo ?? "").trim();
        if (sisa.has(f) && Number(l.paymentAmount) > 0) letak.set(f, [...(letak.get(f) ?? []), [i, j]]);
    }));
    for (const [f, ls] of letak) {
        const lebih = Number((ls.reduce((s, [i, j]) => s + Number(rows[i].detailInvoice[j].paymentAmount), 0) - sisa.get(f)!).toFixed(6));
        if (!(lebih > 0 && lebih < BATAS_PECAHAN)) continue;
        const [i, j] = ls[ls.length - 1];
        const baris = out[i].detailInvoice[j];
        if (!(Number(baris.paymentAmount) > lebih)) continue;
        const diskon = (Array.isArray(baris.detailDiscount) ? baris.detailDiscount : []).map((d: Bebas) => ({ ...d }));
        const k = diskon.findIndex((d: Bebas) => d.accountNo === akunSelisih);
        if (k >= 0) diskon[k].amount = Number((Number(diskon[k].amount) - lebih).toFixed(6));
        else diskon.push({ amount: -lebih, accountNo: akunSelisih });
        out[i] = { ...out[i], detailInvoice: out[i].detailInvoice.map((l: Bebas, jj: number) => (jj === j
            ? { ...l, paymentAmount: Number((Number(l.paymentAmount) - lebih).toFixed(6)), detailDiscount: diskon } : l)) };
        ubah.push({ index: i, faktur: f, lebih });
    }
    return { rows: out, ubah };
}

/** Rupiah: sisa Accurate berdesimal 4–6 (pecahan dari dokumen yang lebih dulu masuk), bukan pelunasan lain. */
const TOLERANSI_BERUBAH = 1;

/**
 * 5 Des 2026 (pemilik: deteksi ganda harus jelas dari data Accurate): Tinjau memastikan baris belum diinput (sisa Accurate = Saldo berkas),
 * tetapi sales/admin bisa menginput faktur yang sama di Accurate SESUDAH Tinjau, sebelum paketnya terkirim — dengan tanggal/nilai lain
 * sehingga penjaga riwayat server (pelanggan + tanggal + nilai sama) tidak menangkapnya. Faktur yang sisanya kini turun lebih dari
 * `dijelaskan` (yang sudah dikirim menu ini sendiri: terposting + tidak pasti) → ada pelunasan lain → semua baris faktur itu ditahan.
 * ponytail: sisa yang TIDAK terbaca tidak menahan (sama seperti perapian pecahan; Tinjau + penjaga riwayat server tetap jalan).
 */
export function sisaBerubah(faktur: string[], awal: Map<string, number>, kini: Map<string, number>, dijelaskan: Map<string, number>) {
    const berubah = new Map<string, { awal: number; kini: number }>();
    for (const f of faktur) {
        const a = awal.get(f);
        const k = kini.get(f);
        if (a === undefined || k === undefined) continue;
        if (a - k > (dijelaskan.get(f) ?? 0) + TOLERANSI_BERUBAH) berubah.set(f, { awal: a, kini: k });
    }
    return berubah;
}

/**
 * 30 Nov 2026: kiriman NKA 27/11 jatuh tepat saat kontainer aplikasi diganti (deploy) — paket 2 HTTP 502, paket 3–4 HTTP 503 dari
 * gateway, tanpa jawaban aplikasi. Paket diulang dengan lock yang SAMA sampai ±5 menit: server hanya meneruskan baris lock yang belum
 * pernah diteruskan (PROCESSING), menolak 409 sent:false baris yang sudah diteruskan (SENDING/UNKNOWN), dan menahan baris yang identik
 * dengan riwayat Accurate — jadi kirim ulang tidak bisa menggandakan pelunasan.
 */
export const JEDA_ULANG_MS = [10_000, 20_000, 30_000, 60_000, 60_000, 60_000, 60_000];

/**
 * Pembagian paket (indeks baris). Pasangan ayat silang 110120 (dokumen + diikuti dokumen − pasangannya, susunan alokasi.ts) TIDAK
 * dipisah ke dua paket: 30 Nov 2026 sisi + (C-AL0064-KN Rp1.876.176) terposting di akhir paket 2, sisi − di awal paket 3 tidak,
 * sehingga 110120 timpang. Paket bisa satu baris lebih pendek dari `size` demi menjaga pasangan.
 */
const ayatSilang = (rows: Bebas[], i: number, tanda: 1 | -1) => String(rows[i]?.bankNo ?? "") === "110120" && Math.sign(Number(rows[i]?.chequeAmount) || 0) === tanda;

export function bagiPaket(rows: Bebas[], size: number): number[][] {
    const ayat = (i: number, tanda: 1 | -1) => ayatSilang(rows, i, tanda);
    const out: number[][] = [];
    let kini: number[] = [];
    for (let i = 0; i < rows.length; i++) {
        const pasang = ayat(i, 1) && ayat(i + 1, -1);
        if (kini.length && kini.length + (pasang ? 2 : 1) > Math.max(size, 2)) { out.push(kini); kini = []; }
        kini.push(i);
        if (pasang) kini.push(++i);
    }
    if (kini.length) out.push(kini);
    return out;
}

/**
 * Galat SEBELUM ada yang dikirim (lock ditolak / terblokir / tak terbit / jaringan saat lock): membawa `code` server agar UI
 * memetakan menurut kode (PERMISSION_REQUIRED = pelunasan.kirim, OVERRIDE_PERMISSION_REQUIRED = finance.override_duplicate, …),
 * bukan teks. `sent` selalu false di sini.
 */
export class GalatKirim extends Error {
    readonly code: string;
    readonly status: number;
    readonly sent = false as const;
    constructor(message: string, code: string, status: number) {
        super(message);
        this.name = "GalatKirim";
        this.code = code;
        this.status = status;
    }
}

const PATH = "/api/sales-receipt/bulk-save.do";
const rupiah = (n: number) => `Rp${n.toLocaleString("id-ID", { maximumFractionDigits: 2 })}`;
/** Penolakan proxy sebelum kirim yang berlaku untuk SEMUA paket berikutnya (sesi/izin/database) — kirim dihentikan. */
const BERHENTI = new Set(["database_changed", "ACCURATE_SESSION_INCOMPLETE", "DATABASE_REQUIRED", "PERMISSION_REQUIRED"]);

type Data = { error?: unknown; code?: unknown; sent?: unknown; rows?: unknown; lockId?: unknown; blockedKeys?: unknown } | null;
const teks = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Lock + kirim. Galat lock (ditolak, ada yang berubah terblokir, lock tak terbit, jaringan) MELEMPAR GalatKirim {code, status,
 * sent:false} — tidak ada yang dikirim. Setelah lock terbit tidak pernah melempar: setiap baris mendapat hasil.
 */
export async function kirimPelunasan(rows: Bebas[], deps: DepsKirim): Promise<{ lockId: string | null; rows: BarisHasil[] }> {
    const n = rows.length;
    const hasil: BarisHasil[] = new Array(n);
    if (n === 0) return { lockId: null, rows: [] };
    const kunci = rows.map((r) => buildSalesReceiptIdempotencyPayload(r));
    const paketList = bagiPaket(rows, deps.ukuranPaket ?? 100);
    const tidur = deps.tidur ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const jedaUlang = deps.jedaUlang ?? []; // bawaan TANPA ulang (Konsol api-wrapper & uji lama); wizard Pelunasan memberi JEDA_ULANG_MS

    // Butir 8 (pra-cek klien; server juga menolak): akun potongan belum dipilih -> tidak ada yang dikunci/dikirim.
    if (memuatPlaceholderAkun(rows)) {
        const paketDari = new Map(paketList.flatMap((idx, p) => idx.map((i) => [i, p + 1] as const)));
        return { lockId: null, rows: rows.map((_, index) => ({ index, paket: paketDari.get(index) ?? 1, outcome: "gagal", code: "PLACEHOLDER_AKUN",
            message: "Akun potongan belum dipilih (ISI_KODE_AKUN_…). Pilih akun di langkah Akun. Tidak ada yang dikirim." })) };
    }

    deps.lapor?.({ tahap: "lock" });
    const o = deps.override ?? {};
    const lock = await deps.postJson("/api/idempotency/lock", {
        keys: kunci,
        allowDuplicateKeys: o.allowDuplicateKeys ?? [],
        allowLockedKeys: o.allowLockedKeys ?? [],
        allowHistoryKeys: o.allowHistoryKeys ?? [],
        overrideReason: o.overrideReason ?? "",
        expectedDatabaseId: deps.expectedDatabaseId,
    }).catch((e: unknown) => {
        throw new GalatKirim(`Baris gagal dikunci (${e instanceof Error ? e.message : String(e)}). Tidak ada yang dikirim.`, "NETWORK", 0);
    });
    const ld = lock.data as Data;
    if (lock.status < 200 || lock.status >= 300) {
        throw new GalatKirim(teks(ld?.error) || "Baris gagal dikunci sebelum dikirim.", teks(ld?.code) || `HTTP_${lock.status}`, lock.status);
    }
    if (Array.isArray(ld?.blockedKeys) && ld.blockedKeys.length > 0) {
        throw new GalatKirim("Status ganda beberapa baris berubah saat ditinjau. Ulangi pratinjau lalu pilih kembali.", "BLOCKED_KEYS", lock.status);
    }
    if (typeof ld?.lockId !== "string" || !ld.lockId) throw new GalatKirim("Kunci baris tidak diterima dari server. Tidak ada yang dikirim.", "LOCK_NOT_ISSUED", lock.status);
    const lockId = ld.lockId;

    // Status idempotency dicatat SERVER untuk baris yang diteruskan (SENDING → SUCCESS/UNKNOWN); laporan klien hanya menaikkan
    // atau menandai FAILED baris yang belum pernah dikirim (PROCESSING). Galat laporan diabaikan (baris tetap memblokir).
    const lapor = async (idx: number[], status: "SUCCESS" | "FAILED" | "UNKNOWN") => {
        if (!idx.length) return;
        try {
            await deps.postJson("/api/idempotency/complete", { keys: idx.map((i) => kunci[i].key), lockId, status });
        } catch { /* lihat komentar di atas */ }
    };
    const set = (idx: number[], paket: number, outcome: HasilKirim, message: string, extra: Partial<BarisHasil> = {}) =>
        idx.forEach((index) => { hasil[index] = { index, paket, outcome, message, ...extra }; });

    const totalPaket = paketList.length;
    let berhenti: { code: string; message: string } | null = null;
    // Faktur yang dibayar LEBIH DARI SATU dokumen (Tunai/TF + Kas retur + ayat silang): hanya ini yang bisa melebihi sisa Accurate karena
    // pecahan dari dokumen yang lebih dulu masuk; faktur satu dokumen tidak perlu dibaca ulang (kiriman biasa tidak melambat).
    const hitungFaktur = new Map<string, number>();
    for (const r of rows) for (const f of new Set(fakturBayar(r))) hitungFaktur.set(f, (hitungFaktur.get(f) ?? 0) + 1);
    const catatan = new Map<number, string>();
    // Yang sudah dikirim menu ini per faktur (terposting + tidak pasti): penurunan sisa sebesar ini bukan pelunasan lain (sisaBerubah).
    const dikirim = new Map<string, number>();
    const ayat = (i: number, tanda: 1 | -1) => ayatSilang(rows, i, tanda);
    const pasangan = (i: number) => (ayat(i, 1) && ayat(i + 1, -1) ? i + 1 : ayat(i, -1) && ayat(i - 1, 1) ? i - 1 : null);

    for (let p = 0; p < totalPaket; p++) {
        const paket = p + 1;
        let idx = paketList[p];
        if (berhenti) {
            set(idx, paket, "gagal", `Tidak dikirim: ${berhenti.message}`, { code: berhenti.code });
            await lapor(idx, "FAILED");
            continue;
        }
        await deps.tungguSepi?.();
        // Sisa dibaca SEKALI per paket; perapian dihitung ulang untuk baris yang benar-benar dikirim tiap percobaan (sesudah sebagian
        // ditahan riwayat, baris tersisa tidak memakai perapian paket penuh).
        const fakturPaket = [...new Set(idx.flatMap((i) => fakturBayar(rows[i])))];
        const cek = fakturPaket.filter((f) => (hitungFaktur.get(f) ?? 0) > 1);
        const baca = deps.sisaAwal ? fakturPaket.filter((f) => deps.sisaAwal!.has(f) || cek.includes(f)) : cek;
        let sisaPaket: Map<string, number> | null = null;
        if (baca.length && deps.sisaFaktur) {
            try {
                const kini = await deps.sisaFaktur(baca);
                sisaPaket = new Map([...kini].filter(([f]) => cek.includes(f)));
                const berubah = deps.sisaAwal ? sisaBerubah(fakturPaket, deps.sisaAwal, kini, dikirim) : new Map();
                if (berubah.size) {
                    const tahan = new Set(idx.filter((i) => fakturBayar(rows[i]).some((f) => berubah.has(f))));
                    for (const i of [...tahan]) { const j = pasangan(i); if (j !== null && idx.includes(j)) tahan.add(j); }
                    for (const i of tahan) {
                        const f = fakturBayar(rows[i]).find((x) => berubah.has(x));
                        const b = f ? berubah.get(f)! : null;
                        set([i], paket, "ditahan", f && b
                            ? `Ditahan: sisa ${f} di Accurate turun dari ${rupiah(b.awal)} (saat Tinjau) menjadi ${rupiah(b.kini)} oleh pelunasan lain. `
                                + "Tidak dikirim; ulangi pratinjau (riwayat pelunasan faktur ada di laporan)."
                            : "Ditahan bersama pasangan ayat silangnya (sisa faktur pasangannya berubah sejak Tinjau). Tidak dikirim; ulangi pratinjau.",
                        { code: "SISA_BERUBAH" });
                    }
                    await lapor([...tahan], "FAILED");
                    idx = idx.filter((i) => !tahan.has(i));
                }
            } catch { /* sisa tak terbaca = kirim apa adanya (perilaku lama) */ }
        }
        const bentuk = (kirimIdx: number[]) => {
            const asli = kirimIdx.map((i) => rows[i]);
            if (!sisaPaket) return asli;
            const r = rapikanLebihBayar(asli, sisaPaket, deps.akunSelisih || "600136");
            for (const i of kirimIdx) catatan.delete(i);
            for (const u of r.ubah) catatan.set(kirimIdx[u.index], `Bayar ${u.faktur} dikurangi Rp${u.lebih.toLocaleString("id-ID", { maximumFractionDigits: 6 })} (pecahan sen, ke akun selisih) agar tidak melebihi sisa Accurate.`);
            return r.rows;
        };
        deps.lapor?.({ tahap: "paket", paket, totalPaket, dari: idx[0] + 1, sampai: idx[idx.length - 1] + 1 });

        // Paling banyak dua kali per paket: kirim ulang SEKALI sisa paket setelah baris mirip riwayat ditahan server. Tanpa jawaban server
        // aplikasi (gateway/putus) = diulang dengan jeda, tidak menghabiskan `coba` (lihat JEDA_ULANG_MS).
        let ulang = 0;
        let sebabAwal = "";
        for (let coba = 0; coba < 2 && idx.length; coba++) {
            let jawab: JawabanHttp | null = null;
            let galat = "";
            try {
                jawab = await deps.postJson("/api/proxy", {
                    endpointPath: PATH, method: "POST", payload: bentuk(idx), idempotencyLockId: lockId, expectedDatabaseId: deps.expectedDatabaseId,
                });
            } catch (e) {
                galat = e instanceof Error ? e.message : String(e) || "koneksi putus";
            }
            const d = (jawab?.data ?? null) as Data;
            const code = teks(d?.code);

            // Server aplikasi tidak menjawab dengan JSON-nya sendiri (putus jaringan, 5xx gateway saat deploy/restart): belum tentu diteruskan.
            const tanpaJawaban = !jawab || (jawab.status >= 500 && d === null);
            if (tanpaJawaban && ulang < jedaUlang.length) {
                sebabAwal ||= galat || `HTTP ${jawab?.status}`;
                deps.lapor?.({ tahap: "ulang", paket, totalPaket, detik: Math.round(jedaUlang[ulang] / 1000), sebab: galat || `HTTP ${jawab?.status}` });
                await tidur(jedaUlang[ulang++]);
                coba--;
                continue;
            }
            // Kiriman ulang sesudah percobaan tanpa jawaban DITOLAK (4xx sent:false, 401/403) = kiriman ULANG tidak terkirim, tetapi percobaan
            // sebelumnya mungkin sudah diteruskan (409 lock = baris sudah SENDING/UNKNOWN; 401/403/400 = sesi/izin hilang sesudah deploy): tetap
            // TIDAK PASTI, bukan gagal (gate-verifier 30 Nov). Penolakan sesi/izin tetap menghentikan paket berikutnya (memang tidak terkirim).
            // 409 ACCURATE_HISTORY ber-rows = baris masih PROCESSING (belum pernah diteruskan) → ditangani seperti biasa di bawah.
            const ditolakUlang = ulang > 0 && jawab !== null && (jawab.status === 401 || jawab.status === 403
                || (jawab.status >= 400 && jawab.status < 500 && d?.sent === false && !(code === "ACCURATE_HISTORY" && Array.isArray(d?.rows))));
            if (ditolakUlang && jawab) {
                const msg = teks(d?.error) || `HTTP ${jawab.status}`;
                set(idx, paket, "tidak_pasti", `Tanpa jawaban server aplikasi (${sebabAwal}); kiriman ulang ditolak (${msg})`
                    + `${code === "SALES_RECEIPT_LOCK_REQUIRED" ? " karena baris sudah pernah diteruskan ke Accurate" : ""}. `
                    + "Status tidak pasti: cek hasil pencocokan akhir atau Accurate sebelum kirim ulang.", code ? { code } : {});
                await lapor(idx, "UNKNOWN");
                if (BERHENTI.has(code) || jawab.status === 401 || jawab.status === 403) berhenti = { code: code || `HTTP_${jawab.status}`, message: msg };
                idx = [];
                break;
            }

            if (jawab && jawab.status === 409 && code === "ACCURATE_HISTORY" && Array.isArray(d?.rows)) {
                const ditahan = new Set<number>();
                for (const h of d.rows as Array<{ index?: unknown; reason?: unknown; receiptNumbers?: unknown; detail?: unknown }>) {
                    const i = idx[Number(h.index)];
                    if (i === undefined) continue;
                    ditahan.add(i);
                    const nomor = Array.isArray(h.receiptNumbers) ? h.receiptNumbers.map(String) : [];
                    set([i], paket, "ditahan", h.reason === "ACCURATE_HISTORY_UNREADABLE"
                        ? `Ditahan: riwayat Accurate gagal dibaca (${teks(h.detail) || "tanpa keterangan"}). Tidak dikirim; ulangi atau minta izin Finance.`
                        : `Ditahan: mirip pelunasan di Accurate (${nomor.join(", ") || "tanpa nomor"}). Tidak dikirim; butuh izin Finance.`,
                    { code: teks(h.reason) || "ACCURATE_HISTORY", receiptNumbers: nomor });
                }
                await lapor([...ditahan], "FAILED");
                if (!ditahan.size) {
                    set(idx, paket, "gagal", `Tidak dikirim: ${teks(d?.error) || "ditahan server"}`, { code });
                    await lapor(idx, "FAILED");
                }
                idx = ditahan.size ? idx.filter((i) => !ditahan.has(i)) : [];
                continue;
            }
            // Ditolak SEBELUM diteruskan ke Accurate (C11: pasti tidak terkirim) -> gagal, boleh diulang. Tinjauan A5: `sent:false`
            // hanya dipercaya pada 4xx (penolakan penjaga); 5xx/2xx ber-sent:false = jawaban tak terduga -> tidak pasti di bawah.
            const ditolak4xx = jawab !== null && jawab.status >= 400 && jawab.status < 500;
            if (jawab && ((ditolak4xx && d?.sent === false) || jawab.status === 401 || jawab.status === 403)) {
                const msg = teks(d?.error) || `HTTP ${jawab.status}`;
                set(idx, paket, "gagal", code === "SALES_RECEIPT_LOCK_REQUIRED"
                    ? `${msg}. Tidak ada yang dikirim ke Accurate. Minta Finance mengizinkan kirim ulang baris ini di Tinjau, dengan alasan.`
                    : `${msg}. Tidak ada yang dikirim ke Accurate.`, code ? { code } : {});
                await lapor(idx, "FAILED");
                if (BERHENTI.has(code) || jawab.status === 401 || jawab.status === 403) berhenti = { code: code || `HTTP_${jawab.status}`, message: msg };
                break;
            }
            // Jawaban Accurate (200) atau galat proxy/jaringan (tanpa jawaban): hanya s:true per baris = terposting; sisanya TIDAK PASTI.
            const reports = jawab && jawab.status === 200
                ? salesReceiptRowReports(idx.length, d)
                : salesReceiptRowReports(idx.length, d ?? undefined, galat || (jawab ? `HTTP ${jawab.status}` : "koneksi putus"));
            const ok = idx.filter((_, k) => reports[k].ok);
            const ragu = idx.filter((_, k) => !reports[k].ok);
            idx.forEach((i, k) => {
                if (reports[k].ok) set([i], paket, "terposting", "", { item: reports[k].item ?? { s: true } });
                // Kebutuhan UI S6e-2b: kode server (mis. 409 database_changed tanpa sent:false) dibawa agar sebabnya bisa dijelaskan;
                // klasifikasi tetap tidak pasti.
                else set([i], paket, "tidak_pasti", reports[k].message, code ? { code } : {});
            });
            await lapor(ok, "SUCCESS");
            await lapor(ragu, "UNKNOWN");
            if (ragu.length && deps.cariRiwayat) {
                // Petunjuk saja (D-22): baris tetap tidak pasti walau sidik jarinya ada di riwayat.
                try {
                    const mirip = await deps.cariRiwayat(ragu.map((i) => rows[i]));
                    for (const i of ragu) {
                        const nomor = mirip.get(kunci[i].key) ?? [];
                        if (nomor.length) hasil[i] = { ...hasil[i], receiptNumbers: nomor, message: `${hasil[i].message} | Pelunasan mirip di riwayat Accurate: ${nomor.join(", ")}` };
                    }
                } catch { /* petunjuk opsional */ }
            }
            break;
        }
        // Catatan hanya untuk baris yang benar-benar dikirim (terposting / tidak pasti), bukan yang ditahan atau gagal sebelum diteruskan.
        for (const i of paketList[p]) {
            if (hasil[i]?.outcome === "terposting" || hasil[i]?.outcome === "tidak_pasti") {
                for (const l of (Array.isArray(rows[i]?.detailInvoice) ? rows[i].detailInvoice : []) as Bebas[]) {
                    const f = String(l?.invoiceNo ?? "").trim();
                    if (Number(l?.paymentAmount) > 0) dikirim.set(f, (dikirim.get(f) ?? 0) + Number(l.paymentAmount));
                }
            }
            if (catatan.has(i) && (hasil[i]?.outcome === "terposting" || hasil[i]?.outcome === "tidak_pasti")) {
                hasil[i] = { ...hasil[i], message: [hasil[i].message, catatan.get(i)].filter(Boolean).join(" ") };
            }
        }
        // Kirim ulang sisa paket juga ditahan -> sisanya tidak dikirim lagi (tetap aman: tidak ada yang diteruskan).
        const sisa = idx.filter((i) => !hasil[i]);
        if (sisa.length) {
            set(sisa, paket, "gagal", "Tidak dikirim: sisa paket tertahan dua kali. Kirim ulang dari Tinjau.", { code: "ACCURATE_HISTORY" });
            await lapor(sisa, "FAILED");
        }
    }
    return { lockId, rows: hasil };
}
