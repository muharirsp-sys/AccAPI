/*
 * Tujuan: Nota belum lunas toko + hasil tagih kunjungan (owner 16 Nov 2026) — bagian MURNI (tanpa DB/Accurate, diuji nota.test.ts):
 *   baris faktur Accurate (list.do) / cache -> Nota (umur, nilai keluar, tertagih, sisa, jatuh tempo), ringkasan per toko, dan pemeriksa isian
 *   tagihan dari layar (tertagih + nominal | tidak tertagih + alasan).
 * Caller: lib/form-kontrol/nota-db.ts (bacaNotaToko, ringkasNotaRute), app/api/form-kontrol/ao-control (periksaTagihan),
 *   app/(dashboard)/form-kontrol/visit/[custCode]/Nota.tsx (tipe + teks).
 * Dependensi: ./constants (ALASAN_TIDAK_TERTAGIH, TOKO_TUTUP_CODE).
 * Main Functions: tanggalIso, sapuanBerlaku, dataNotaBerlaku, notaDariBaris, ringkasNota, periksaTagihan, tagihanTokoTutup.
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
    /**
     * accurate = dibaca langsung saat ini; data = cache sales_invoice yang sisanya sudah dicocokkan dengan Accurate (sapuan masih berlaku) dan
     * diikuti webhook; sinkron = cache apa adanya (Accurate tidak terbaca, atau salinan untuk mode luring), bisa tertinggal.
     */
    sumber: "accurate" | "data" | "sinkron";
    dibacaPada: string;
    /** Jam MULAI sapuan sisa tagihan tuntas terakhir (lib/sync bacaSapuanSisa); null = belum pernah. */
    dicocokkan: string | null;
    nota: Nota[];
    ringkas: RingkasanNota;
    bayar: BayarNota[];
    /** Daftar dari Accurate lebih panjang dari batas baca — angka mungkin kurang. */
    terpotong: boolean;
    /** Kode pelanggan Accurate toko ini di divisi rutenya. */
    customerNo?: string;
};

export const SISA_MIN = 0.5;

/** Sapuan sisa tagihan 05.00 WITA berlaku sampai ±19.00 (satu hari kerja); lebih tua = nota dibaca langsung dari Accurate lagi. */
export const SAPUAN_BERLAKU_JAM = 14;
/** Sapuan masih berlaku? Tak ada, tak terbaca, atau bertanggal masa depan = tidak. */
export function sapuanBerlaku(pada: string | null | undefined, kini = Date.now()): boolean {
    const umur = pada ? kini - Date.parse(pada) : NaN;
    return umur >= 0 && umur <= SAPUAN_BERLAKU_JAM * 3_600_000;
}
/** Tanpa kabar Accurate selama ini (webhook mati, langganan habis) cache tidak lagi dianggap mengikuti; jam kerja biasa > 100 kabar per jam. */
export const DIAM_MAKS_JAM = 3;
/** Nota boleh dibaca dari cache: sapuan masih berlaku DAN sapuan/webhook terakhir belum lebih dari DIAM_MAKS_JAM yang lalu. */
export const dataNotaBerlaku = (sapuan: string | null | undefined, webhookTerakhir: number | null, kini = Date.now()) =>
    sapuanBerlaku(sapuan, kini) && kini - Math.max(Date.parse(sapuan!), webhookTerakhir ?? 0) <= DIAM_MAKS_JAM * 3_600_000;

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
 * masih bersisa, urut JATUH TEMPO paling awal dulu (Q1084: urutan bawaan alokasi pembayaran; tanpa jatuh tempo = tanggal faktur), lalu tanggal
 * faktur dan nomor. Baris rusak (tanggal/angka tak terbaca) dilewati — bukan dikarang.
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
    const tempo = (n: Nota) => n.jatuhTempo ?? n.tanggal;
    return [...per.values()].sort((a, b) => tempo(a).localeCompare(tempo(b)) || a.tanggal.localeCompare(b.tanggal) || a.nomor.localeCompare(b.nomor));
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
/**
 * Satu instrumen pembayaran (P0.4, Q113/Q1083; owner 21 Des 2026). `id` = k1..kn dari server (urutan isian). Transfer: bank (awal Maybank) +
 * nomor referensi BOLEH kosong. Giro: nomor BG + jatuh tempo. `fotoUrl` = bukti instrumen itu; WAJIB bila metodenya muncul lebih dari sekali
 * (dua transfer / dua giro), selain itu foto bukti kunjungan berlaku untuk semuanya.
 */
export type BagianBayar = { id?: string; cara: CaraBayar; nominal: number; bank?: string; referensi?: string | null; fotoUrl?: string | null;
    giroNomor?: string | null; giroJatuhTempo?: string | null };
/** Bagian satu nota dari satu instrumen (`komponen` = BagianBayar.id; data sebelum P0.4 tanpa komponen). */
export type RincianBayar = { komponen?: string; cara: CaraBayar; nominal: number; bank?: string };
/** `sisaAwal` = sisa Accurate nota itu menurut server saat tagih pertama kali dicatat (P0.4 tiga saldo); data lama tanpa sisaAwal.
 *  `diposting` = bagian uang kunjungan susulan yang sudah diposting Incaso SEBELUM disahkan, jadi sudah tercermin di sisaAwal (Q978). */
export type NotaDibayar = { fakturId: number; nomor: string; nominal: number; rincian?: RincianBayar[]; sisaAwal?: number; diposting?: number };
export const KOMPONEN_MAKS = 6;

/**
 * Alokasi dalam sen sesuai urutan nota (jatuh tempo paling awal dulu, Q1084) dan urutan instrumen. Server membangun ulang dari instrumen
 * kiriman; rincian menyimpan id instrumen + metode + bank (bukan foto/referensi: itu di daftar instrumen).
 */
export function alokasiBayar(nota: NotaDibayar[], cara: BagianBayar[]): NotaDibayar[] {
    const sisa = cara.map(x => Math.round(x.nominal * 100));
    return nota.map(n => {
        let perlu = Math.round(n.nominal * 100);
        const rincian = cara.flatMap((x, i): RincianBayar[] => {
            const sen = Math.min(perlu, sisa[i]);
            sisa[i] -= sen;
            perlu -= sen;
            return sen > 0 ? [{ ...(x.id ? { komponen: x.id } : {}), cara: x.cara, nominal: sen / 100, ...(x.bank ? { bank: x.bank } : {}) }] : [];
        });
        return { ...n, rincian };
    });
}
/**
 * Instrumen satu kunjungan untuk layar: daftar tersimpan (P0.4) bila ada, selain itu dibangun dari rincian nota lama (per metode). Tidak lagi
 * menggabungkan dua transfer beda bank.
 */
export function instrumenTagih(pembayaran: readonly BagianBayar[] | null | undefined, nota: readonly NotaDibayar[] | null | undefined): BagianBayar[] {
    return pembayaran?.length ? [...pembayaran] : metodeNota(nota);
}

/**
 * P0.4 tahap 1 (Q115/Q1089, owner 21 Des 2026): uang yang sudah diterima di lapangan tetapi belum tercermin di sisa Accurate untuk satu nota.
 * = Σ nominal tagih (kunjungan lain) − penurunan sisa Accurate sejak sisa tertinggi saat tagih dicatat; tidak negatif, tidak melebihi Σ nominal.
 * Memakai saldo resmi Accurate, jadi tidak bergantung pada cache pelunasan Kasir yang tidak lengkap. ponytail: pelunasan langsung pelanggan
 * atau retur yang diposting sesudah tagih ikut dianggap "sudah diposting" (bisa mengecilkan angka menunggu); Incaso tetap mencocokkan bukti.
 * Kunjungan susulan: `diposting` tidak menunggu lagi, kecuali postingnya termasuk penurunan sejak sisa tertinggi (dihitung di kedua sisi).
 * ponytail: uang susulan yang diposting BERTAHAP dengan kunjungan lain tercatat di antaranya = angka menunggu bisa kurang; untuk tepat perlu tanggal tiap pelunasan.
 */
export function menungguPosting(tagih: readonly { nominal: number; sisaAwal: number; diposting?: number }[], sisaSekarang: number): number {
    if (!tagih.length) return 0;
    const tertinggi = Math.max(...tagih.map((t) => Number(t.sisaAwal)));
    const uang = (t: { nominal: number; sisaAwal: number; diposting?: number }) => {
        const d = Number(t.diposting ?? 0);
        return d > 0 && tertinggi + 0.005 < Number(t.sisaAwal) + d ? Math.max(0, Number(t.nominal) - d) : Number(t.nominal);
    };
    const total = Math.round(tagih.reduce((s, t) => s + uang(t) * 100, 0));
    const turun = Math.max(0, Math.round((tertinggi - Number(sisaSekarang)) * 100));
    return Math.min(total, Math.max(0, total - turun)) / 100;
}

/**
 * Patokan `sisaAwal` saat kunjungan disimpan: nota yang SUDAH tersimpan di kunjungan ini mempertahankan patokannya — juga bila baris lama
 * belum punya patokan (sisa sekarang bisa sudah dipotong posting Incaso, jadi memakainya akan mengarang angka menunggu); nota baru = sisa Accurate
 * menurut server saat ini.
 */
export const patokanSisaAwal = (lama: NotaDibayar | undefined, sisaServer: number | undefined): number | undefined =>
    lama ? lama.sisaAwal : sisaServer;

export function metodeNota(nota: readonly NotaDibayar[] | null | undefined): BagianBayar[] {
    const hasil = new Map<CaraBayar, BagianBayar>();
    for (const n of nota ?? []) for (const b of n.rincian ?? []) {
        const lama = hasil.get(b.cara);
        hasil.set(b.cara, { cara: b.cara, nominal: Math.round(((lama?.nominal ?? 0) + b.nominal) * 100) / 100, ...(b.bank ? { bank: b.bank } : {}) });
    }
    return [...hasil.values()];
}
export type Tagihan =
    | { status: "tertagih"; nominal: number; nota: NotaDibayar[]; pembayaran?: BagianBayar[] | null; cara: CaraBayar; fotoUrl: string; giroNomor: string | null;
        giroJatuhTempo: string | null; catatan: string | null }
    | { status: "tidak_tertagih"; alasan: string; catatan: string | null };

const NOMINAL_MAKS = 10_000_000_000;
const NOTA_MAKS = 50;
/** Url hasil POST /api/upload/form-kontrol — satu-satunya bentuk foto yang diterima (bukan tautan luar). */
const FOTO_SAH = /^\/api\/uploads\/form-kontrol\/[0-9a-f-]{36}\.jpg$/;
const keSen = (v: unknown) => Math.round(angka(v) * 100) / 100;
/** Tanggal NYATA YYYY-MM-DD (2026-13-45 = null, bukan 500 dari kolom date). */
const tanggalSah = (v: unknown): string | null => {
    const t = tanggalIso(v);
    return t && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) && new Date(`${t}T00:00:00Z`).toISOString().startsWith(t) ? t : null;
};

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
            if (!Array.isArray(o.pembayaran) || !o.pembayaran.length || o.pembayaran.length > KOMPONEN_MAKS) return { error: `Pilih 1–${KOMPONEN_MAKS} cara bayar.` };
            const giroAtas = { nomor: typeof o.giroNomor === "string" ? o.giroNomor.trim().slice(0, 40) : "", jt: tanggalSah(o.giroJatuhTempo) };
            for (const x of o.pembayaran as unknown[]) {
                const r = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
                const c = CARA_BAYAR.find(b => b.kode === r.cara)?.kode;
                const nilai = keSen(r.nominal);
                if (!c || !Number.isFinite(nilai) || nilai <= 0 || nilai > NOMINAL_MAKS) return { error: "Cara bayar atau nominalnya tidak sah." };
                if (c === "tunai" && pembayaran.some(b => b.cara === "tunai")) return { error: "Tunai cukup satu baris; jumlahkan nominalnya." };
                const id = `k${pembayaran.length + 1}`;
                const foto = typeof r.fotoUrl === "string" && r.fotoUrl.trim() ? r.fotoUrl.trim() : null;
                if (foto && !FOTO_SAH.test(foto)) return { error: "Foto bukti cara bayar tidak sah. Ambil ulang foto." };
                if (c === "transfer") {
                    const bank = typeof r.bank === "string" ? r.bank.trim() : "";
                    if (!/^[\p{L}\d .&'-]{2,40}$/u.test(bank)) return { error: "Isi nama bank transfer." };
                    const ref = typeof r.referensi === "string" ? r.referensi.trim() : "";
                    if (ref && !/^[\p{L}\d ./:-]{1,40}$/u.test(ref)) return { error: "Nomor referensi transfer hanya huruf, angka, spasi, titik, garis miring, titik dua, atau tanda hubung (maks. 40)." };
                    if (ref && pembayaran.some(b => b.cara === "transfer" && b.bank?.toUpperCase() === bank.toUpperCase() && b.referensi?.toUpperCase() === ref.toUpperCase()))
                        return { error: `Referensi ${ref} (${bank}) tercatat dua kali.` };
                    pembayaran.push({ id, cara: c, nominal: nilai, bank, referensi: ref || null, fotoUrl: foto });
                } else if (c === "giro") {
                    // Layar lama mengirim nomor BG di luar daftar cara bayar: dipakai hanya bila giro satu-satunya.
                    const nomor = typeof r.giroNomor === "string" && r.giroNomor.trim() ? r.giroNomor.trim().slice(0, 40) : giroAtas.nomor;
                    const jt = tanggalSah(r.giroJatuhTempo) ?? giroAtas.jt;
                    if (!nomor || !jt) return { error: "Giro wajib nomor BG dan tanggal jatuh tempo." };
                    if (pembayaran.some(b => b.cara === "giro" && b.giroNomor === nomor)) return { error: `Nomor BG ${nomor} tercatat dua kali.` };
                    pembayaran.push({ id, cara: c, nominal: nilai, giroNomor: nomor, giroJatuhTempo: jt, fotoUrl: foto });
                } else pembayaran.push({ id, cara: c, nominal: nilai, fotoUrl: foto });
            }
            // Instrumen bermetode sama (dua transfer / dua giro) wajib berbukti sendiri supaya Incaso bisa memeriksanya satu per satu.
            const ulang = pembayaran.filter(b => b.cara !== "tunai" && pembayaran.filter(y => y.cara === b.cara).length > 1);
            if (ulang.some(b => !b.fotoUrl)) return { error: `Setiap ${ulang[0].cara === "giro" ? "giro" : "transfer"} harus punya foto buktinya sendiri bila lebih dari satu.` };
            if (new Set(ulang.map(b => b.fotoUrl)).size !== ulang.length) return { error: "Foto bukti tiap transfer/giro harus berbeda." };
        }
        // CHECK lama mengharuskan cara=giro jika BG diisi. Rincian per nota + daftar instrumen menjadi acuan bagi Incaso dan Kasir.
        const cara = pembayaran.find(b => b.cara === "giro")?.cara ?? pembayaran[0]?.cara ?? CARA_BAYAR.find((c) => c.kode === o.cara)?.kode;
        if (!cara) return { error: "Pilih cara bayar." };
        const fotoUrl = typeof o.fotoUrl === "string" ? o.fotoUrl.trim() : "";
        if (!FOTO_SAH.test(fotoUrl)) return { error: "Foto bukti wajib." };
        const giroPertama = pembayaran.find(b => b.cara === "giro");
        const giroNomor = giroPertama?.giroNomor ?? (cara === "giro" && typeof o.giroNomor === "string" ? o.giroNomor.trim().slice(0, 40) : "");
        const giroJatuhTempo = giroPertama?.giroJatuhTempo ?? (cara === "giro" ? tanggalSah(o.giroJatuhTempo) : null);
        if (cara === "giro" && (!giroNomor || !giroJatuhTempo)) return { error: "Giro wajib nomor BG dan tanggal jatuh tempo." };
        const nominal = Math.round(nota.reduce((s, y) => s + y.nominal * 100, 0)) / 100;
        if (nominal > NOMINAL_MAKS) return { error: "Jumlah tertagih terlalu besar." };
        if (pembayaran.length && pembayaran.reduce((s,b) => s + Math.round(b.nominal * 100), 0) !== Math.round(nominal * 100))
            return { error: "Jumlah pembayaran harus sama dengan total nota yang ditagih." };
        return { tagihan: { status: "tertagih", nominal, nota: pembayaran.length ? alokasiBayar(nota, pembayaran) : nota, pembayaran: pembayaran.length ? pembayaran : null,
            cara, fotoUrl, giroNomor: giroNomor || null, giroJatuhTempo, catatan } };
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
 * Nota yang dibayar harus nota belum lunas TOKO INI (dibaca server: Accurate langsung atau cache) dan nominalnya ≤ DASAR TAGIH = sisa Accurate
 * − uang yang sudah diterima kunjungan LAIN (hari apa pun) tetapi belum diposting (`lain`, dari menungguPosting; P0.4 Q1089) + Rp 0,50
 * pembulatan. Nota yang sudah dicatat pada kunjungan ini (`tersimpan`) boleh tetap ada walau sudah lunas di Accurate (Incaso sudah menginput
 * pelunasannya), dengan nominal yang sama.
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
                ? `Nota ${n.nomor} sudah diterima ${sudah.toLocaleString("id-ID")} di kunjungan lain dan belum diposting Incaso; yang masih bisa ditagih `
                    + `${Math.max(0, n.sisa - sudah).toLocaleString("id-ID")}. Konfirmasi ke Incaso bila pelanggan membayar lagi.`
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
