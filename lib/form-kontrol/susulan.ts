/*
 * Tujuan: Kunjungan susulan (owner 23 Des 2026; Q974, Q975, Q978) — bagian MURNI: kunjungan tanpa sinyal yang baru sampai sesudah harinya lewat, atau
 *   ditolak server hari itu, tidak dibuang. Seluruh langkahnya dikirim utuh ke SPV; baru menjadi kunjungan sesudah disahkan. Jam ponsel tetap dipakai
 *   sebagai jam kejadian, jam tiba dan jam disahkan dicatat terpisah. Kiriman biasa tetap wajib di hari yang sama (owner 12 Des 2026).
 * Caller: app/api/form-kontrol/susulan/route.ts, ./susulan-db.ts, app/(dashboard)/form-kontrol/{luring.ts,Susulan.tsx}. Uji: ./susulan.test.ts.
 * Dependensi: ./luring (jamSusulan), ./constants (adaHasilKunjungan). Main Functions: periksaSusulan, uangLangkah, langkahAkhir, gabungLangkah, nasibLangkah,
 *   rencanaSusulan, kurangBukti, bagianDiposting, bolehBuangAntrean. Side Effects: tidak ada.
 */
import { adaHasilKunjungan } from "./constants";
import { jamSusulan, type ItemLuring } from "./luring";
import type { NotaDibayar } from "./nota";

/** Kiriman lebih tua dari ini tidak diterima lewat ponsel; dicatat lewat formulir manual F02 dan F17. */
export const SUSULAN_MAKS_HARI = 31;
export type JalurKunjungan = ItemLuring["jalur"];
export const LABEL_JALUR: Record<JalurKunjungan, string> = { checkin: "Check-in", stok: "Stok", telepon: "Telepon toko", tawaran: "Item super", "ao-control": "Hasil kunjungan", checkout: "Check-out" };
/** `tolak` = kalimat penolakan server saat kiriman biasa; `fotoHilang` = foto langkah ini tidak ikut terkirim (hilang dari ponsel, atau Sales memilih mengirim tanpa foto). */
export type LangkahSusulan = { jalur: JalurKunjungan; body: Record<string, unknown>; dibuatPada: string; tolak?: string; fotoHilang?: boolean };
/** Langkah kiriman dibanding server: baru = belum ada; ganti = koreksi yang lebih baru dari server; uang_saja = hasil sudah ada, uangnya belum;
 *  sudah_ada = server menang; beda_uang = server sudah mencatat uang lain, tidak ditimpa dan tidak dibuang diam-diam. */
export type Nasib = "baru" | "ganti" | "uang_saja" | "sudah_ada" | "beda_uang";
/**
 * Hasil satu langkah pada percobaan terakhir. `pada` = dibuatPada kiriman yang dinilai; `nasib` (hanya "gagal") + `lanjut` = penilaian yang masih berlaku
 * selama server tidak berubah sejak percobaan itu (updatedAt = lanjut). `ditulis` = kiriman terakhir yang benar-benar tertulis dari baris ini, dibawa terus
 * lintas percobaan: uangnya mengunci penolakan, dan koreksi sesudahnya boleh menggantikannya.
 */
export type HasilLangkah = { jalur: JalurKunjungan; hasil: "tersimpan" | "sudah_ada" | "tanpa_tagih" | "gagal"; pesan?: string; pada?: string; nasib?: Nasib; lanjut?: string;
    ditulis?: { pada: string; uang: number; pelunasan?: string[] } };
export type SebabSusulan = "lewat_hari" | "ditolak";

const JALUR = Object.keys(LABEL_JALUR) as JalurKunjungan[];
const obj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const teks = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const selisih = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export type IsianSusulan = { id: string; salesCode: string; custCode: string; principle: string; date: string; sebab: SebabSusulan; kejadianPada: Date | null; langkah: LangkahSusulan[] };
/** Kiriman ponsel -> isian sah. Kunci kunjungan (sales, toko, principal, tanggal) di setiap langkah DITIMPA dengan kunci kiriman, tidak dipercaya per langkah. */
export function periksaSusulan(v: unknown, hariIni: string, kini: Date): { isi: IsianSusulan } | { kode: string; error: string } {
    const b = obj(v) ? v : {};
    const k = { salesCode: teks(b.salesCode), custCode: teks(b.custCode), principle: teks(b.principle), date: teks(b.date) }, id = teks(b.id);
    if (!/^[\w-]{8,80}$/.test(id) || !k.salesCode || !k.custCode || !k.principle || !/^\d{4}-\d{2}-\d{2}$/.test(k.date) || Number.isNaN(Date.parse(k.date))) {
        return { kode: "INPUT_TIDAK_VALID", error: "Kunjungan yang dikirim tidak terbaca." };
    }
    const umur = selisih(k.date, hariIni);
    if (umur < 0) return { kode: "SUSULAN_TANGGAL", error: "Tanggal kunjungan di ponsel lebih baru dari hari ini. Periksa tanggal ponsel." };
    if (umur > SUSULAN_MAKS_HARI) return { kode: "SUSULAN_TERLALU_LAMA", error: `Kunjungan ini sudah lebih dari ${SUSULAN_MAKS_HARI} hari. Catat lewat formulir manual F02 (dan F17 bila ada uang), lalu serahkan ke SPV.` };
    const mentah = Array.isArray(b.langkah) ? b.langkah : [];
    if (mentah.length < 1 || mentah.length > 30) return { kode: "INPUT_TIDAK_VALID", error: "Kunjungan yang dikirim tidak punya langkah." };
    const langkah: LangkahSusulan[] = [];
    for (const x of mentah) {
        if (!obj(x) || !JALUR.includes(x.jalur as JalurKunjungan) || !obj(x.body)) return { kode: "INPUT_TIDAK_VALID", error: "Ada langkah kunjungan yang tidak dikenal." };
        const isi = { ...x.body, ...k };
        if (JSON.stringify(isi).includes("\"luring:")) return { kode: "FOTO_BELUM_TERUNGGAH", error: "Foto belum terunggah. Kirim ulang saat ada sinyal." };
        langkah.push({ jalur: x.jalur as JalurKunjungan, body: isi, dibuatPada: teks(x.dibuatPada).slice(0, 30), ...(teks(x.tolak) ? { tolak: teks(x.tolak).slice(0, 300) } : {}),
            ...(x.fotoHilang === true ? { fotoHilang: true } : {}) });
    }
    const jam = langkah.flatMap((l) => { const w = jamSusulan(l.body.waktuPerangkat, k.date, kini); return w ? [w.getTime()] : []; });
    return { isi: { id, ...k, sebab: umur > 0 ? "lewat_hari" : "ditolak", kejadianPada: jam.length ? new Date(Math.min(...jam)) : null, langkah } };
}

/** Uang yang dicatat Sales di satu langkah (0 = tidak ada). */
export const uangLangkah = (l: Pick<LangkahSusulan, "jalur" | "body">): number => {
    const t = l.jalur === "ao-control" ? l.body.tagihan : null;
    return obj(t) && t.status === "tertagih" && typeof t.nominal === "number" ? t.nominal : 0;
};

/** Bagian hasil kunjungan yang tidak dikirim layar = "tidak berubah", jadi diwarisi dari kiriman sebelumnya. */
const WARISAN = ["tagihan", "kondisiToko", "kondisiCatatan", "nomorOrderPrincipal"];
export type LangkahBerlaku = LangkahSusulan & { ke: number };
/** Kiriman TERAKHIR tiap jalur yang berlaku (koreksi sebelum check-out menggantikan isian pertama); urutan = kemunculan pertama. `ke` = nomor langkah aslinya. */
export function langkahAkhir(langkah: readonly LangkahSusulan[]): LangkahBerlaku[] {
    const per = new Map<JalurKunjungan, LangkahBerlaku>();
    langkah.forEach((l, ke) => {
        const dulu = l.jalur === "ao-control" ? per.get(l.jalur)?.body : undefined;
        const warisan = Object.fromEntries(WARISAN.flatMap((k) => (dulu?.[k] === undefined ? [] : [[k, dulu[k]]])));
        per.set(l.jalur, { ...l, body: { ...warisan, ...l.body }, ke });
    });
    return [...per.values()];
}
/** Dua kiriman kunjungan yang sama (jawaban server tidak pasti, lalu Sales menambah langkah): digabung tanpa kembar, urut jam ponsel. */
export function gabungLangkah(lama: readonly LangkahSusulan[], baru: readonly LangkahSusulan[]): LangkahSusulan[] {
    const kunci = (l: LangkahSusulan) => `${l.jalur}|${l.dibuatPada}`, ada = new Set(lama.map(kunci));
    return [...lama, ...baru.filter((l) => !ada.has(kunci(l)))].sort((a, b) => a.dibuatPada.localeCompare(b.dibuatPada));
}

export type AoSekarang = { status: string; checkinAt: unknown; checkoutAt: unknown; stokDicatatPada?: unknown; /** Penawaran item super terakhir disimpan. */ itemSuperPada?: unknown; updatedAt?: unknown; tagihStatus?: string | null; tagihNominal?: number | null;
    tagihNota?: readonly Pick<NotaDibayar, "fakturId" | "nominal">[] | null } | null | undefined;
const waktu = (v: unknown) => (v instanceof Date ? v.getTime() : typeof v === "string" ? Date.parse(v) : NaN);
/** Langkah dicatat di ponsel sesudah server terakhir mencatatnya. Jam ponsel yang mendahului server dibatasi jam tiba; tidak terbaca = bukan lebih baru. */
const lebihBaru = (l: Pick<LangkahSusulan, "dibuatPada">, pada: unknown, tiba: Date) => Math.min(Date.parse(l.dibuatPada), tiba.getTime()) > waktu(pada);
export const samaUang = (l: Pick<LangkahSusulan, "jalur" | "body">, ao: NonNullable<AoSekarang>) => {
    const kirim = ((l.body.tagihan as { nota?: { fakturId?: unknown; nominal?: unknown }[] }).nota ?? []).map((n) => `${Number(n?.fakturId)}:${Number(n?.nominal)}`).sort();
    return ao.tagihStatus === "tertagih" && JSON.stringify(kirim) === JSON.stringify((ao.tagihNota ?? []).map((n) => `${Number(n.fakturId)}:${Number(n.nominal)}`).sort());
};
export function nasibLangkah(l: Pick<LangkahSusulan, "jalur" | "body" | "dibuatPada">, ao: AoSekarang, tiba: Date): Nasib {
    // Nomor telepon hanya bertambah dan kuncinya dari ponsel, jadi menulisnya lagi tidak menggandakan apa pun.
    if (!ao || l.jalur === "telepon") return "baru";
    if (l.jalur === "checkin") return ao.checkinAt ? "sudah_ada" : "baru";
    if (l.jalur === "checkout") return ao.checkoutAt ? "sudah_ada" : "baru";
    if (l.jalur === "stok") return !ao.stokDicatatPada ? "baru" : lebihBaru(l, ao.stokDicatatPada, tiba) ? "ganti" : "sudah_ada";
    if (l.jalur === "tawaran") return !ao.itemSuperPada ? "baru" : lebihBaru(l, ao.itemSuperPada, tiba) ? "ganti" : "sudah_ada";
    if (!adaHasilKunjungan(ao.status) && !ao.tagihStatus) return "baru";
    if (lebihBaru(l, ao.updatedAt, tiba)) return "ganti";
    if (!obj(l.body.tagihan)) return "sudah_ada";
    if (!ao.tagihStatus) return "uang_saja";
    // Kiriman "tidak tertagih" melawan uang di server juga beda: bisa jadi koreksi yang sampai belakangan, jadi SPV yang memutuskan.
    return (uangLangkah(l) > 0 || ao.tagihStatus === "tertagih") && !samaUang(l, ao) ? "beda_uang" : "sudah_ada";
}
/** Langkah yang berlaku + nasibnya. `selesai` = sudah ditulis pada percobaan sebelumnya (tidak diulang). */
export type RencanaLangkah = LangkahBerlaku & { nasib: Nasib; selesai?: "tersimpan" | "tanpa_tagih" };
export function rencanaSusulan(r: { langkah: readonly LangkahSusulan[]; hasil: readonly HasilLangkah[] | null; diterimaPada: Date }, ao: AoSekarang): RencanaLangkah[] {
    const ubah = waktu(ao?.updatedAt);
    return langkahAkhir(r.langkah).map((l) => {
        const dulu = r.hasil?.find((h) => h.jalur === l.jalur), sama = dulu?.pada === l.dibuatPada, tetap = Boolean(dulu?.lanjut) && Date.parse(dulu!.lanjut!) === ubah;
        // Koreksi atas langkah yang ditulis baris ini sendiri, dan server belum berubah sejak itu: menggantikannya walau jam tulis server lebih baru.
        const koreksi = tetap && (l.jalur === "stok" || l.jalur === "tawaran" || l.jalur === "ao-control") && dulu?.ditulis !== undefined && l.dibuatPada > dulu.ditulis.pada;
        const nasib = koreksi ? "ganti" : tetap && sama && dulu?.nasib ? dulu.nasib : nasibLangkah(l, ao, r.diterimaPada);
        return { ...l, nasib, ...(sama && (dulu?.hasil === "tersimpan" || dulu?.hasil === "tanpa_tagih") ? { selesai: dulu.hasil } : {}) };
    });
}
export const FOTO_KUNJUNGAN = /^\/api\/uploads\/form-kontrol\/[\w-]+\.\w+$/;
/** Bukti kehadiran yang kurang; SPV tetap boleh mengesahkan, tetapi dengan alasan. */
export function kurangBukti(rencana: readonly RencanaLangkah[], r: { tanggal: string; diterimaPada: Date; lokasiBebas: boolean }): string[] {
    return rencana.flatMap((l) => {
        if ((l.jalur !== "checkin" && l.jalur !== "checkout") || l.nasib !== "baru" || l.selesai) return [];
        const nama = LABEL_JALUR[l.jalur].toLowerCase(), titik = typeof l.body.lat === "number" && typeof l.body.lng === "number";
        return [...(FOTO_KUNJUNGAN.test(teks(l.body.photoUrl)) ? [] : [`foto ${nama} tidak ada`]), ...(jamSusulan(l.body.waktuPerangkat, r.tanggal, r.diterimaPada) ? [] : [`jam ${nama} tidak terbaca`]),
            ...(titik || r.lokasiBebas ? [] : [`lokasi ${nama} tidak ada`])];
    });
}

/** Pelunasan satu nota sejak hari kunjungan, dibaca langsung dari Accurate. `dipakai` = sudah diakui kunjungan susulan lain (toko dan tanggalnya). */
export type PelunasanSejak = { kunci: string; nomor: string; tanggal: string; nilai: number; cara: string; dipakai?: string };
export type FakturSusulan = { fakturId: number; nomor: string; nominal: number; sisa: number; pelunasan: PelunasanSejak[] };
/** `dilihat` = semua pelunasan yang tampil ke SPV; `milik` = yang dinyatakan SPV berasal dari uang kunjungan ini. */
export type PilihanPelunasan = { dilihat: string[]; milik: string[] };
/**
 * Bagian uang kunjungan ini yang SUDAH diposting per faktur, menurut pilihan SPV (Q978). null = pelunasan di Accurate berbeda dari yang dilihat SPV:
 * harus dipilih ulang. Server tidak menebak dari tanggal atau nominal; pelunasan pada hari yang sama bisa berasal dari uang lain.
 * ponytail: satu pelunasan yang diakui dua kunjungan diberi tahu (`dipakai`), tidak dicegah: sah bila memuat uang keduanya.
 */
export function bagianDiposting(faktur: readonly FakturSusulan[], pilih: PilihanPelunasan | null): Map<number, number> | null {
    const kini = faktur.flatMap((f) => f.pelunasan.map((p) => p.kunci)).sort();
    if (JSON.stringify(kini) !== JSON.stringify([...new Set(pilih?.dilihat ?? [])].sort())) return null;
    const milik = new Set(pilih?.milik ?? []);
    return new Map(faktur.map((f) => [f.fakturId, Math.min(f.nominal, Math.round(f.pelunasan.reduce((n, p) => n + (milik.has(p.kunci) ? p.nilai * 100 : 0), 0)) / 100)]));
}

/** Antrean ponsel boleh dibuang Sales (diulang dari awal) hanya bila masih hari ini dan tidak memuat uang; selain itu dikirim ke SPV. */
export const bolehBuangAntrean = (antrean: readonly Pick<ItemLuring, "jalur" | "body">[], tanggal: string, hariIni: string) =>
    tanggal === hariIni && antrean.every((x) => uangLangkah(x) === 0);
