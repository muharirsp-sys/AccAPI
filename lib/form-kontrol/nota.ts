/*
 * Tujuan: Nota belum lunas toko + hasil tagih kunjungan (owner 16 Nov 2026) — bagian MURNI (tanpa DB/Accurate, diuji nota.test.ts):
 *   baris faktur Accurate (list.do) / cache -> Nota (umur, nilai keluar, tertagih, sisa, jatuh tempo), ringkasan per toko, dan pemeriksa isian
 *   tagihan dari layar (tertagih + nominal | tidak tertagih + alasan).
 * Caller: lib/form-kontrol/nota-db.ts (bacaNotaToko, ringkasNotaRute), app/api/form-kontrol/ao-control (periksaTagihan),
 *   app/(dashboard)/form-kontrol/visit/[custCode]/Nota.tsx (tipe + teks).
 * Dependensi: ./constants (ALASAN_TIDAK_TERTAGIH, TOKO_TUTUP_CODE).
 * Main Functions: tanggalIso, notaDariBaris, ringkasNota, periksaTagihan, tagihanTokoTutup.
 * Side Effects: Tidak ada.
 *
 * Definisi (owner 16 Nov 2026, "berapa yang keluar, berapa yang tertagih"): keluar = nilai faktur (totalAmount, termasuk PPN); sisa = primeOwing
 * Accurate (sisa piutang sesudah pelunasan yang diinput Incaso, retur, potongan); tertagih = keluar − sisa. Umur = hari sejak tanggal faktur
 * (WITA). Hanya faktur dengan sisa > Rp 0,50 (pembulatan Accurate) yang dihitung; faktur retur bernilai negatif tidak ikut.
 */
import { ALASAN_TIDAK_TERTAGIH, TOKO_TUTUP_CODE, kodeJksUntuk } from "./constants";

export type Nota = {
    id: number;
    nomor: string;
    /** YYYY-MM-DD. */
    tanggal: string;
    jatuhTempo: string | null;
    /** Nilai faktur (keluar). */
    nilai: number;
    /** Sudah dibayar / dipotong (nilai − sisa). */
    tertagih: number;
    sisa: number;
    /** Hari sejak tanggal faktur s.d. hari ini WITA. */
    umur: number;
    /** Hari lewat jatuh tempo (> 0), null = belum jatuh tempo / tanpa jatuh tempo. */
    lewatTempo: number | null;
};
export type RingkasanNota = { jumlah: number; nilai: number; tertagih: number; sisa: number; umurMaks: number; lewatTempo: number };
/** Pembayaran yang tercatat Incaso (cache pelunasan Kasir ↔ Incaso) untuk satu nota. */
export type BayarNota = { fakturId: number; tanggal: string; nomor: string; metode: string; nominal: number };
export type NotaToko = {
    /** accurate = dibaca langsung saat ini; sinkron = cache sales_invoice (Accurate tidak terbaca), bisa tertinggal ± 1 jam. */
    sumber: "accurate" | "sinkron";
    dibacaPada: string;
    nota: Nota[];
    ringkas: RingkasanNota;
    bayar: BayarNota[];
    /** Daftar dari Accurate lebih panjang dari batas baca — angka mungkin kurang. */
    terpotong: boolean;
};

const SISA_MIN = 0.5;

/** "dd/MM/yyyy" (Accurate) atau "YYYY-MM-DD" -> "YYYY-MM-DD"; selain itu null. */
export function tanggalIso(v: unknown): string | null {
    const t = String(v ?? "").trim();
    const a = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(t);
    if (a) return `${a[3]}-${a[2]}-${a[1]}`;
    return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
}

const hari = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const angka = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);

/**
 * Baris faktur (list.do: id, number, transDate, dueDate, totalAmount, primeOwing — atau kolom cache yang dipetakan ke nama itu) -> Nota yang
 * masih bersisa, urut paling tua dulu. Baris rusak (tanggal/angka tak terbaca) dilewati — bukan dikarang.
 */
export function notaDariBaris(rows: readonly Record<string, unknown>[], hariIni: string): Nota[] {
    const kini = hari(hariIni);
    const per = new Map<number, Nota>();
    for (const r of rows) {
        const id = angka(r.id), nilai = angka(r.totalAmount), sisa = angka(r.primeOwing), tanggal = tanggalIso(r.transDate);
        if (!Number.isFinite(id) || !Number.isFinite(nilai) || !Number.isFinite(sisa) || !tanggal || sisa <= SISA_MIN) continue;
        const jatuhTempo = tanggalIso(r.dueDate);
        const lewat = jatuhTempo ? Math.round(kini - hari(jatuhTempo)) : 0;
        per.set(id, {
            id, nomor: String(r.number ?? "").trim(), tanggal, jatuhTempo, nilai,
            tertagih: Math.max(0, Math.round((nilai - sisa) * 100) / 100), sisa,
            umur: Math.max(0, Math.round(kini - hari(tanggal))), lewatTempo: lewat > 0 ? lewat : null,
        });
    }
    return [...per.values()].sort((a, b) => b.umur - a.umur || a.nomor.localeCompare(b.nomor));
}

export function ringkasNota(nota: readonly Nota[]): RingkasanNota {
    const jumlahkan = (k: "nilai" | "tertagih" | "sisa") => Math.round(nota.reduce((s, n) => s + n[k], 0) * 100) / 100;
    return { jumlah: nota.length, nilai: jumlahkan("nilai"), tertagih: jumlahkan("tertagih"), sisa: jumlahkan("sisa"),
        umurMaks: nota.reduce((m, n) => Math.max(m, n.umur), 0), lewatTempo: nota.filter((n) => n.lewatTempo !== null).length };
}

export const CARA_BAYAR = [
    { kode: "tunai", label: "Tunai" },
    { kode: "transfer", label: "Transfer" },
    { kode: "giro", label: "Giro / BG" },
] as const;
export type CaraBayar = (typeof CARA_BAYAR)[number]["kode"];
export const BANK_TRANSFER = ["Maybank", "Permata", "BRI", "BCA", "Mandiri", "BNI", "BSI"];
// 3.842 dari 4.638 baris transfer unggahan terkirim per 17 Des 2026. Bukan instruksi transfer.
export const BANK_AWAL = "Maybank";
export type BagianBayar = { cara: CaraBayar; nominal: number; bank?: string };
export type NotaDibayar = { fakturId: number; nomor: string; nominal: number; rincian?: BagianBayar[] };

/** Alokasi dalam sen sesuai urutan nota yang ditampilkan. Server membangun ulang dari total per metode. */
export function alokasiBayar(nota: NotaDibayar[], cara: BagianBayar[]): NotaDibayar[] {
    const sisa = cara.map(x => Math.round(x.nominal * 100));
    return nota.map(n => {
        let perlu = Math.round(n.nominal * 100);
        const rincian = cara.flatMap((x, i) => {
            const sen = Math.min(perlu, sisa[i]);
            sisa[i] -= sen;
            perlu -= sen;
            return sen > 0 ? [{ ...x, nominal: sen / 100 }] : [];
        });
        return { ...n, rincian };
    });
}
export function metodeNota(nota: readonly NotaDibayar[] | null | undefined): BagianBayar[] {
    const hasil = new Map<CaraBayar, BagianBayar>();
    for (const n of nota ?? []) for (const b of n.rincian ?? []) {
        const lama = hasil.get(b.cara);
        hasil.set(b.cara, { ...b, nominal: Math.round(((lama?.nominal ?? 0) + b.nominal) * 100) / 100 });
    }
    return [...hasil.values()];
}
export type Tagihan =
    | { status: "tertagih"; nominal: number; nota: NotaDibayar[]; pembayaran?: BagianBayar[]; cara: CaraBayar; fotoUrl: string; giroNomor: string | null;
        giroJatuhTempo: string | null; catatan: string | null }
    | { status: "tidak_tertagih"; alasan: string; catatan: string | null };

const NOMINAL_MAKS = 10_000_000_000;
const NOTA_MAKS = 50;
/** Url hasil POST /api/upload/form-kontrol — satu-satunya bentuk foto yang diterima (bukan tautan luar). */
const FOTO_SAH = /^\/api\/uploads\/form-kontrol\/[0-9a-f-]{36}\.jpg$/;
const keSen = (v: unknown) => Math.round(angka(v) * 100) / 100;

/**
 * Isian `tagihan` dari layar: undefined = tidak dikirim (kolom tidak diubah), null = dikosongkan (toko tanpa nota), selain itu harus sah:
 * tertagih = 1–50 nota berbeda (nominal > Rp 0, dibulatkan ke sen) + cara bayar + foto unggahan + nomor BG/jatuh tempo bila giro |
 * tidak_tertagih + kode ALASAN_TIDAK_TERTAGIH. Catatan ≤ 300 huruf; "LAINNYA" wajib bercatatan. Nota milik toko + nominal ≤ sisa diperiksa
 * cocokNotaToko terhadap nota yang dibaca server. Kelengkapan (wajib bila toko punya nota) dijaga layar.
 */
export function periksaTagihan(v: unknown): { tagihan: Tagihan | null | undefined } | { error: string } {
    if (v === undefined) return { tagihan: undefined };
    if (v === null) return { tagihan: null };
    if (typeof v !== "object" || Array.isArray(v)) return { error: "Isian tagihan tidak terbaca." };
    const o = v as Record<string, unknown>;
    const catatan = typeof o.catatan === "string" && o.catatan.trim() ? o.catatan.trim().slice(0, 300) : null;
    if (o.status === "tertagih") {
        // Bentuk lama (satu nominal tanpa nota) = layar versi lama: ditolak dengan arahan memuat ulang, bukan disimpan tanpa bukti.
        if (!Array.isArray(o.nota) || o.nota.length === 0) return { error: "Pilih nota yang dibayar. Bila pilihan nota tidak tampil, muat ulang halaman." };
        if (o.nota.length > NOTA_MAKS) return { error: `Paling banyak ${NOTA_MAKS} nota per kunjungan.` };
        const nota: NotaDibayar[] = [];
        for (const x of o.nota as unknown[]) {
            const r = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
            const fakturId = angka(r.fakturId), nomor = typeof r.nomor === "string" ? r.nomor.trim().slice(0, 60) : "";
            // Dinilai SESUDAH dibulatkan ke sen: 0,004 = Rp 0,00 akan ditolak CHECK DB (tagih_nominal > 0) sebagai 500, bukan 400.
            const n = keSen(r.nominal);
            if (!Number.isSafeInteger(fakturId) || fakturId <= 0 || !nomor) return { error: "Nota yang dibayar tidak terbaca." };
            if (!Number.isFinite(n) || n <= 0 || n > NOMINAL_MAKS) return { error: `Nominal nota ${nomor} harus lebih dari Rp 0.` };
            if (nota.some((y) => y.fakturId === fakturId)) return { error: `Nota ${nomor} tercatat dua kali.` };
            nota.push({ fakturId, nomor, nominal: n });
        }
        const pembayaran: BagianBayar[] = [];
        if (o.pembayaran !== undefined) {
            if (!Array.isArray(o.pembayaran) || !o.pembayaran.length || o.pembayaran.length > 3) return { error: "Pilih 1–3 cara bayar." };
            for (const x of o.pembayaran) {
                const c = CARA_BAYAR.find(b => b.kode === x?.cara)?.kode;
                const nilai = keSen(x?.nominal);
                if (!c || pembayaran.some(b => b.cara === c) || !Number.isFinite(nilai) || nilai <= 0 || nilai > NOMINAL_MAKS)
                    return { error: "Metode berulang atau nominal pembayaran tidak sah." };
                const bank = typeof x.bank === "string" ? x.bank.trim() : "";
                if (c === "transfer" && !/^[\p{L}\d .&'-]{2,40}$/u.test(bank)) return { error: "Isi nama bank transfer." };
                pembayaran.push({ cara: c, nominal: nilai, ...(c === "transfer" ? { bank } : {}) });
            }
        }
        // CHECK lama mengharuskan cara=giro jika BG diisi. Rincian per nota menjadi acuan bagi Incaso dan Kasir.
        const cara = pembayaran.find(b => b.cara === "giro")?.cara ?? pembayaran[0]?.cara ?? CARA_BAYAR.find((c) => c.kode === o.cara)?.kode;
        if (!cara) return { error: "Pilih cara bayar." };
        const fotoUrl = typeof o.fotoUrl === "string" ? o.fotoUrl.trim() : "";
        if (!FOTO_SAH.test(fotoUrl)) return { error: "Foto bukti bayar wajib." };
        const giroNomor = cara === "giro" && typeof o.giroNomor === "string" ? o.giroNomor.trim().slice(0, 40) : "";
        // Tanggal NYATA (bukan hanya bentuk): 2026-13-45 = 400 di sini, bukan 500 dari kolom date.
        const jt = cara === "giro" ? tanggalIso(o.giroJatuhTempo) : null;
        const giroJatuhTempo = jt && !Number.isNaN(Date.parse(`${jt}T00:00:00Z`)) && new Date(`${jt}T00:00:00Z`).toISOString().startsWith(jt) ? jt : null;
        if (cara === "giro" && (!giroNomor || !giroJatuhTempo)) return { error: "Giro wajib nomor BG dan tanggal jatuh tempo." };
        const nominal = Math.round(nota.reduce((s, y) => s + y.nominal * 100, 0)) / 100;
        if (nominal > NOMINAL_MAKS) return { error: "Jumlah tertagih terlalu besar." };
        if (pembayaran.length && pembayaran.reduce((s,b) => s + Math.round(b.nominal * 100), 0) !== Math.round(nominal * 100))
            return { error: "Jumlah pembayaran harus sama dengan total nota yang ditagih." };
        return { tagihan: { status: "tertagih", nominal, nota: pembayaran.length ? alokasiBayar(nota, pembayaran) : nota, cara, fotoUrl, giroNomor: giroNomor || null, giroJatuhTempo, catatan } };
    }
    if (o.status === "tidak_tertagih") {
        const alasan = typeof o.alasan === "string" ? o.alasan.trim() : "";
        if (!ALASAN_TIDAK_TERTAGIH.some((a) => a.kode === alasan)) return { error: "Pilih alasan nota tidak tertagih." };
        if (alasan === "LAINNYA" && !catatan) return { error: "Alasan Lainnya wajib diberi catatan." };
        return { tagihan: { status: "tidak_tertagih", alasan, catatan } };
    }
    return { error: "Pilih Tertagih atau Tidak tertagih." };
}

/** Selisih yang dimaafkan antara nominal dan sisa (pembulatan Accurate, sama dengan SISA_MIN). */
const TOLERANSI_SISA = 0.5;

/**
 * Nota yang dibayar harus nota belum lunas TOKO INI (dibaca server: Accurate langsung atau cache) dan nominalnya + yang sudah dicatat
 * kunjungan LAIN hari ini untuk nota itu (`lain`) ≤ sisa (+ Rp 0,50 pembulatan). Nota yang sudah dicatat pada kunjungan ini (`tersimpan`)
 * boleh tetap ada walau sudah lunas di Accurate (Incaso sudah menginput pelunasannya), dengan nominal yang sama.
 * ponytail: `lain` hanya kunjungan HARI YANG SAMA — tagihan lapangan hari sebelumnya yang belum diinput Incaso tidak ikut dijumlah (tidak
 *   ada tanda "sudah diinput" per kunjungan); Incaso melihatnya di Tagihan Kunjungan. Upgrade: tautkan tagih_nota ke pelunasan Kasir.
 */
export function cocokNotaToko(nota: readonly NotaDibayar[], milikToko: readonly Nota[], tersimpan: readonly NotaDibayar[] = [],
    lain: ReadonlyMap<number, number> = new Map()): string | null {
    for (const x of nota) {
        const lama = tersimpan.find((y) => y.fakturId === x.fakturId);
        if (lama && Number(lama.nominal) === x.nominal) continue;
        const n = milikToko.find((y) => y.id === x.fakturId);
        if (!n) return `Nota ${x.nomor} bukan nota belum lunas toko ini. Muat ulang nota lalu pilih lagi.`;
        const sudah = lain.get(x.fakturId) ?? 0;
        if (x.nominal + sudah > n.sisa + TOLERANSI_SISA) {
            return sudah > 0
                ? `Nota ${n.nomor} sudah dicatat tertagih ${sudah.toLocaleString("id-ID")} oleh kunjungan lain hari ini; sisanya ${n.sisa.toLocaleString("id-ID")}.`
                : `Nominal nota ${n.nomor} melebihi sisanya (${n.sisa.toLocaleString("id-ID")}).`;
        }
    }
    return null;
}

/** Toko tutup (R15): tidak ditanya — nota otomatis tidak tertagih beralasan toko tutup. */
export const tagihanTokoTutup = (reasonCode: string | null | undefined): Tagihan | null =>
    reasonCode === TOKO_TUTUP_CODE ? { status: "tidak_tertagih", alasan: "TOKO_TUTUP", catatan: null } : null;

// ── Form Tagihan + cocok Kasir (owner 11 Des 2026) ─────────────────────────────────────────────────────────────────────────────────────

/** Kunjungan salesman satu tanggal, cukup untuk menilai nota di Form Tagihan (ao_control_daily). */
export type KunjunganTagih = {
    custCode: string; principle: string; checkinAt: string | Date | null;
    tagihStatus: string | null; tagihAlasan: string | null; tagihNota: NotaDibayar[] | null;
};
export type HasilNotaForm =
    | { hasil: "tertagih"; nominal: number }
    | { hasil: "tidak_tertagih"; alasan: string }
    | { hasil: "tidak_dibayar" | "tidak_dicatat" | "tidak_dikunjungi" };

/**
 * Hasil satu nota Form Tagihan dari kunjungan hari itu: toko sama (kode sama, atau salah satunya kode pelanggan berakhiran cabang dari yang
 * lain, mis. JKS C-1 vs nota tambahan C-1-HZ) dan principal sama. tertagih = nota ini ada di rincian bayar; tidak_dibayar = toko membayar nota lain; tidak_dicatat = dikunjungi
 * tanpa hasil tagih; tidak_dikunjungi = tanpa check-in.
 */
export function hasilNotaForm(n: { fakturId: number; custCode: string; principle: string }, kunjungan: readonly KunjunganTagih[]): HasilNotaForm {
    const kode = n.custCode.trim().toUpperCase(), turunan = kodeJksUntuk(kode), p = n.principle.trim().toUpperCase();
    const k = kunjungan.find((x) => x.principle.trim().toUpperCase() === p && x.checkinAt
        && (kodeJksUntuk(x.custCode).includes(kode) || turunan.includes(x.custCode.trim().toUpperCase())));
    if (!k) return { hasil: "tidak_dikunjungi" };
    if (k.tagihStatus === "tertagih") {
        const p = (k.tagihNota ?? []).find((x) => Number(x.fakturId) === n.fakturId);
        return p ? { hasil: "tertagih", nominal: Number(p.nominal) } : { hasil: "tidak_dibayar" };
    }
    if (k.tagihStatus === "tidak_tertagih") return { hasil: "tidak_tertagih", alasan: k.tagihAlasan ?? "" };
    return { hasil: "tidak_dicatat" };
}

export type PerCara = { tunai: number; transfer: number; giro: number };
export type StatusCocok = "cocok" | "kurang" | "lebih" | "belum_setor";

/**
 * Tertagih lapangan (Σ hasil tagih Form Kontrol per cara) vs setoran Kasir (revisi terakhir) satu orang satu hari. Dihitung dalam SEN.
 * Cocok = total sama, atau setoran = tertagih dibulatkan ke atas ke Rp 100 (aturan klop Kasir); selisih per cara tetap ditampilkan.
 */
export function cocokSetoran(tertagih: PerCara, setoran: PerCara | null): { selisih: PerCara & { total: number }; status: StatusCocok } {
    const s = (x: number) => Math.round(x * 100);
    const t = { tunai: s(tertagih.tunai), transfer: s(tertagih.transfer), giro: s(tertagih.giro) };
    const st = setoran ? { tunai: s(setoran.tunai), transfer: s(setoran.transfer), giro: s(setoran.giro) } : { tunai: 0, transfer: 0, giro: 0 };
    const totT = t.tunai + t.transfer + t.giro, totS = st.tunai + st.transfer + st.giro;
    const selisih = { tunai: (st.tunai - t.tunai) / 100, transfer: (st.transfer - t.transfer) / 100, giro: (st.giro - t.giro) / 100,
        total: (totS - totT) / 100 };
    const status: StatusCocok = !setoran ? "belum_setor"
        : totS === totT || totS === Math.ceil(totT / 10_000) * 10_000 ? "cocok" : totS < totT ? "kurang" : "lebih";
    return { selisih, status };
}
