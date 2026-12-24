/*
 * Tujuan: Aturan persetujuan promo (owner Q795A-C, Q213, Q1060, Q1093): Admin Promo mengajukan -> SM -> Accounting -> aturan masuk gerbang faktur.
 *   Yang disetujui = salinan beku; versi yang dimuat selalu sama dengan versi yang disetujui. Tanggal mulai tetap dijaga gerbang (aturanBerlaku).
 * Caller: lib/promo-persetujuan-db.ts, app/api/promo-rule/{from-summary,pengajuan}, app/(dashboard)/persetujuan-promo.
 * Dependensi: lib/principal-validation, lib/summary-bridge (tipe). Murni: tanpa DB dan tanpa jaringan.
 * Main Functions: periksaAksi, tahapAwal, ujiPeriode, ujiAmbang, konflikPromo, bandingkanAturan, materiAturan. Side Effects: tidak ada.
 */
import { aturanBerlaku, channelAllowed, needsTriggerCheck, outletAllowed, PPN, triggerReached } from "./principal-validation";
import type { BridgeRow } from "./summary-bridge";

export const STATUS_PENGAJUAN = ["menunggu_sm", "menunggu_accounting", "disetujui", "dikembalikan", "dihentikan", "diganti"] as const;
export type StatusPengajuan = (typeof STATUS_PENGAJUAN)[number];
export const TAMPIL_PENGAJUAN: Record<StatusPengajuan, { label: string; tone: "pos" | "warn" | "neg" | "neu" }> = {
    menunggu_sm: { label: "Menunggu SM", tone: "warn" }, menunggu_accounting: { label: "Menunggu Accounting", tone: "warn" },
    disetujui: { label: "Disetujui", tone: "pos" }, dikembalikan: { label: "Dikembalikan", tone: "neg" },
    dihentikan: { label: "Dihentikan", tone: "neg" }, diganti: { label: "Diganti versi baru", tone: "neu" },
};
export const IZIN_PROMO = { ajukan: "summary.edit", sm: "persetujuan_promo.sm", accounting: "persetujuan_promo.accounting" } as const;
/** Boleh membuka halaman Persetujuan Promo. */
export const IZIN_LIHAT_PROMO: readonly string[] = ["summary.view", IZIN_PROMO.sm, IZIN_PROMO.accounting];

export type AksiPengajuan = "setujui" | "kembalikan" | "hentikan" | "lanjutkan";
type Langkah = { izin: readonly string[]; ke: StatusPengajuan };
const ALUR: Record<AksiPengajuan, Partial<Record<StatusPengajuan, Langkah>>> = {
    setujui: { menunggu_sm: { izin: [IZIN_PROMO.sm], ke: "menunggu_accounting" }, menunggu_accounting: { izin: [IZIN_PROMO.accounting], ke: "disetujui" } },
    kembalikan: { menunggu_sm: { izin: [IZIN_PROMO.sm], ke: "dikembalikan" }, menunggu_accounting: { izin: [IZIN_PROMO.accounting], ke: "dikembalikan" } },
    // Menghentikan = arah aman (potongan baru tertahan), jadi ketiga peran boleh. Melanjutkan mengesahkan potongan lagi: hanya Accounting.
    hentikan: { disetujui: { izin: Object.values(IZIN_PROMO), ke: "dihentikan" } },
    lanjutkan: { dihentikan: { izin: [IZIN_PROMO.accounting], ke: "disetujui" } },
};
export const CATATAN_MIN = 10;
export type AnggotaOutlet = { listName: string; customerCode: string; customerName: string; sourceCode: string };
export type JejakPengajuan = { aksi: AksiPengajuan | "ajukan" | "ganti"; dari: StatusPengajuan | null; ke: StatusPengajuan; oleh: string; nama: string; pada: string; catatan: string };
export type Pengajuan = { status: StatusPengajuan; diajukanId: string; smId: string | null; konflik: number };
export type GalatPromo = { status: 403 | 409 | 422; error: string };

/** Boleh atau tidak, dan menjadi status apa. Satu orang tidak boleh memegang dua langkah pada pengajuan yang sama. */
export function periksaAksi(p: Pengajuan, aksi: AksiPengajuan, aktor: { id: string; punya: (izin: string) => boolean }, catatan: string): { ke: StatusPengajuan } | { galat: GalatPromo } {
    const langkah = ALUR[aksi][p.status], galat = (status: GalatPromo["status"], error: string) => ({ galat: { status, error } });
    if (!langkah) return galat(409, `Pengajuan ini berstatus ${TAMPIL_PENGAJUAN[p.status].label}. Muat ulang daftar.`);
    if (!langkah.izin.some(aktor.punya)) return galat(403, "Akun Anda belum diberi izin untuk langkah ini. Hubungi Admin.");
    const sah = aksi === "setujui" || aksi === "lanjutkan";
    if (sah && aktor.id === p.diajukanId) return galat(409, "Yang mengajukan tidak boleh menyetujui pengajuannya sendiri.");
    if (sah && p.status !== "menunggu_sm" && aktor.id === p.smId) return galat(409, "Pemeriksa SM dan Accounting harus dua orang yang berbeda.");
    if ((aksi !== "setujui" || p.konflik > 0) && catatan.trim().length < CATATAN_MIN)
        return galat(422, aksi === "setujui" ? `Ada potongan yang bentrok dengan surat lain. Tulis dasar keputusannya, minimal ${CATATAN_MIN} huruf.` : `Tulis alasannya, minimal ${CATATAN_MIN} huruf.`);
    return { ke: langkah.ke };
}
/** Tombol yang tampil untuk pemakai ini (catatan diperiksa saat dikirim). */
export const aksiBoleh = (p: Pengajuan, aktor: { id: string; punya: (izin: string) => boolean }) =>
    (Object.keys(ALUR) as AksiPengajuan[]).filter((a) => "ke" in periksaAksi(p, a, aktor, "x".repeat(CATATAN_MIN)));

/** Nama daftar outlet pada satu aturan ("A,B" = gabungan dua daftar, seperti lib/principal-validation outletAllowed). */
export const namaDaftar = (r: { outletList: string }) => r.outletList.toUpperCase().split(",").map((x) => x.trim()).filter(Boolean);
/** Daftar outlet yang disetujui dibekukan sebagai "NAMA #<id pengajuan>": mengubah daftar asalnya baru berpengaruh sesudah diajukan ulang (Q795B-C). */
const BEKU = / #\d+$/;
export const daftarBeku = (nama: string) => BEKU.test(nama.trim());
const tiap = (daftar: string, f: (nama: string) => string) => namaDaftar({ outletList: daftar }).map(f).join(",");
export const bekukanDaftar = (daftar: string, id: number) => tiap(daftar, (n) => `${n} #${id}`);
export const daftarAsal = (daftar: string) => tiap(daftar, (n) => n.replace(BEKU, ""));

/** Bagian aturan yang menentukan potongan. Label dan catatan bukan materi: membetulkannya tidak perlu kembali ke SM (Q795C). */
export const materiAturan = (r: BridgeRow) => [r.principal, r.suratProgram, r.promoGroup, r.itemCode, r.customerCode, r.periodStart, r.periodEnd, r.tierNo, Number(r.triggerQty), r.triggerUnit,
    r.benefitType, r.benefitValue, r.benefitUnit, r.benefitBeban, r.channel, r.outletList, r.outletListMode, r.firstPo].join("|");

/** Koreksi yang tidak mengubah materi sesudah Accounting mengembalikan = langsung ke Accounting, persetujuan SM ikut. Selain itu dari SM lagi. */
export const tahapAwal = (terakhir: { status: StatusPengajuan; smId: string | null; sidik: string } | undefined, sidik: string, pengajuId: string): "menunggu_sm" | "menunggu_accounting" =>
    terakhir?.status === "dikembalikan" && terakhir.smId !== null && terakhir.smId !== pengajuId && terakhir.sidik === sidik ? "menunggu_accounting" : "menunggu_sm";

const geser = (tgl: string, hari: number) => { const d = new Date(`${tgl}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + hari); return d.toISOString().slice(0, 10); };
const sah = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().slice(0, 10) === t;
export type UjiPeriode = { surat: string; mulai: string; akhir: string; kasus: { nama: string; tanggal: string; harus: boolean; jadi: boolean }[]; galat: string | null };
/** Uji batas periode tiap surat dengan mesin gerbang yang sama (Q213): H-1, hari awal, hari akhir, H+1, tahun lalu, tanggal kosong. */
export function ujiPeriode(rows: readonly Pick<BridgeRow, "suratProgram" | "periodStart" | "periodEnd">[]): UjiPeriode[] {
    const per = new Map(rows.map((r) => [`${r.suratProgram}|${r.periodStart}|${r.periodEnd}`, r]));
    return [...per.values()].map((r) => {
        const { suratProgram: surat, periodStart: mulai, periodEnd: akhir } = r;
        if (!sah(mulai ?? "") || !sah(akhir ?? "")) return { surat, mulai, akhir, kasus: [], galat: "Periode tidak lengkap atau bukan tanggal yang sah." };
        if (mulai > akhir) return { surat, mulai, akhir, kasus: [], galat: "Tanggal awal lebih akhir dari tanggal akhirnya." };
        const kasus = ([["Sehari sebelum", geser(mulai, -1), false], ["Hari pertama", mulai, true], ["Hari terakhir", akhir, true], ["Sehari sesudah", geser(akhir, 1), false],
            ["Tahun sebelumnya", `${Number(mulai.slice(0, 4)) - 1}${mulai.slice(4)}`, false], ["Tanggal kosong", "", false]] as const)
            .map(([nama, tanggal, harus]) => ({ nama, tanggal, harus, jadi: aturanBerlaku(r, tanggal) }));
        const salah = kasus.filter((k) => k.harus !== k.jadi);
        return { surat, mulai, akhir, kasus, galat: salah.length ? `Hasil uji tidak sesuai: ${salah.map((k) => k.nama.toLowerCase()).join(", ")}.` : null };
    });
}

export type UjiAmbang = { surat: string; kelompok: string; ambang: string; galat: string | null };
/** Uji ambang tiap kelompok dengan mesin gerbang yang sama (Q213): tepat di bawah = belum berhak; tepat di ambang dan di atasnya = berhak. */
export function ujiAmbang(rows: readonly BridgeRow[]): UjiAmbang[] {
    const per = new Map(rows.filter((r) => needsTriggerCheck(r) && Number(r.triggerQty) > 0).map((r) => [[r.suratProgram, r.promoGroup, Number(r.triggerQty), r.triggerUnit].join("|"), r]));
    return [...per.values()].map((r) => {
        const rule = { ...r, triggerQty: Number(r.triggerQty) }, n = rule.triggerQty, rp = r.triggerUnit.trim().toUpperCase() === "RP";
        const beli = (x: number) => triggerReached(rule, rp ? { qty: 0, value: x / (1 + PPN) } : { qty: x, value: 0 }), pas = beli(n);
        return { surat: r.suratProgram, kelompok: r.promoGroup, ambang: `${n.toLocaleString("id-ID")} ${r.triggerUnit}`,
            galat: !pas.ok ? pas.reason : !beli(n + 1).ok || beli(n - 1).ok ? "Pembelian di bawah dan di atas batas tidak dibedakan." : null };
    });
}

type AturanKena = Pick<BridgeRow, "suratProgram" | "itemCode" | "periodStart" | "periodEnd" | "benefitType" | "benefitValue" | "benefitBeban" | "channel" | "outletList" | "outletListMode">;
export type KonflikPromo = { suratLain: string; dari: string; sampai: string; baru: string; lain: string; barang: string[] };
const channelKena = (a: AturanKena, b: AturanKena) => channelAllowed(a, b.channel) || channelAllowed(b, a.channel) || channelAllowed(b, "ALL");
/** Adakah toko yang berhak atas kedua aturan menurut mesin gerbang? "?" = toko di luar semua daftar. */
function pesertaKena(a: AturanKena, b: AturanKena, daftar: Map<string, Set<string>>): boolean {
    if (!a.outletList && !b.outletList) return true;
    return ["?", ...new Set([...daftar.values()].flatMap((x) => [...x]))].some((toko) => outletAllowed(a, toko, daftar) && outletAllowed(b, toko, daftar));
}
/**
 * Aturan surat LAIN yang masih berlaku untuk barang, masa, channel, penanggung, dan peserta yang sama tetapi manfaatnya berbeda (Q213: "dua versi program
 * bertentangan = tahan sampai diperiksa"). Bukan larangan: penyetuju menulis dasar keputusannya.
 * ponytail: aturan tingkat faktur (tanpa kode barang) tidak dibandingkan; tambahkan per promoGroup bila mulai dipakai dua surat sekaligus.
 */
export function konflikPromo(baru: readonly AturanKena[], aktif: readonly AturanKena[], daftar: Map<string, Set<string>>): KonflikPromo[] {
    const surat = new Set(baru.map((r) => r.suratProgram)), per = new Map<string, KonflikPromo>(), kena = new Map<string, boolean>(), rupa = (r: AturanKena) => `${r.benefitType}:${r.benefitValue}`;
    const lain = Map.groupBy(aktif.filter((r) => r.itemCode && !surat.has(r.suratProgram)), (r) => r.itemCode);
    for (const b of baru) for (const l of (b.itemCode && lain.get(b.itemCode)) || []) {
        const dari = b.periodStart > l.periodStart ? b.periodStart : l.periodStart, sampai = b.periodEnd < l.periodEnd ? b.periodEnd : l.periodEnd;
        if (!dari || !sampai || dari > sampai || rupa(b) === rupa(l) || b.benefitBeban !== l.benefitBeban || !channelKena(b, l)) continue;
        const pasangan = [b.outletList, b.outletListMode, l.outletList, l.outletListMode].join("|");
        if (!kena.has(pasangan)) kena.set(pasangan, pesertaKena(b, l, daftar));
        if (!kena.get(pasangan)) continue;
        const k = [l.suratProgram, dari, sampai, rupa(b), rupa(l)].join("|"), x = per.get(k) ?? { suratLain: l.suratProgram, dari, sampai, baru: rupa(b), lain: rupa(l), barang: [] };
        if (!x.barang.includes(b.itemCode)) x.barang.push(b.itemCode);
        per.set(k, x);
    }
    return [...per.values()].sort((a, b) => b.barang.length - a.barang.length);
}

export type PerubahanAturan = { baru: number; hilang: number; sama: number; berubah: { kode: string; nama: string; apa: string; dari: string; jadi: string }[] };
const KOLOM = [["manfaat", (r: BridgeRow) => `${r.benefitType}:${r.benefitValue}`], ["ambang", (r: BridgeRow) => `${Number(r.triggerQty)} ${r.triggerUnit}`], ["periode", (r: BridgeRow) => `${r.periodStart} s/d ${r.periodEnd}`],
    ["penanggung", (r: BridgeRow) => r.benefitBeban], ["PO pertama", (r: BridgeRow) => (r.firstPo ? "ya" : "tidak")]] as const;
/** Beda versi baru dengan aturan surat yang sama yang sedang dipakai gerbang (Q1093). */
export function bandingkanAturan(lama: readonly BridgeRow[], baru: readonly BridgeRow[]): PerubahanAturan {
    const kunci = (r: BridgeRow) => [r.suratProgram, r.promoGroup, r.itemCode, r.customerCode, r.tierNo, r.channel, r.outletList, r.outletListMode].join("|");
    const asal = new Map(lama.map((r) => [kunci(r), r])), h: PerubahanAturan = { baru: 0, hilang: 0, sama: 0, berubah: [] };
    for (const r of baru) {
        const l = asal.get(kunci(r));
        if (!l) { h.baru++; continue; }
        asal.delete(kunci(r));
        const beda = KOLOM.filter(([, f]) => f(l) !== f(r));
        if (!beda.length) h.sama++;
        for (const [apa, f] of beda) h.berubah.push({ kode: r.itemCode, nama: r.itemName, apa, dari: f(l), jadi: f(r) });
    }
    h.hilang = asal.size;
    return h;
}
