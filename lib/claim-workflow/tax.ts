/*
 * Tujuan: Aturan pemeriksaan Tax per berkas klaim (owner 6 Nov 2026; Q236, Q237, A49). Berkas ber-PPN/PPh disetujui tim Tax sebelum surat klaim, ringkasan,
 *   dan kwitansinya dibuat; berkas lain di klaim yang sama tidak ikut tertahan. Tiap pengiriman = versi baru, keputusan mengikat isi versi itu (sidik).
 *   Berkas yang pernah dikirim ke Tax, atau memuat item yang pernah dikirim, tetap lewat Tax walau pajaknya menjadi 0 (owner 24 Des 2026).
 * Caller: lib/claim-workflow/{tax-db,berkas-db,reports}, app/api/claim-workflow/**, lib/claim-workflow-ui, app/(dashboard)/claim-workflow/**.
 * Main Functions: wajibTax, tahapTax, alasanTaxDokumen, alasanBukanPemeriksa, susunIsiTax, teksSidik, bedaIsi; tabel AKSI_TAX, LABEL_TAX.
 * Side Effects: Tidak ada (aman untuk klien).
 */
import { claimWorkflowTransitions } from "./constants";

export type JenisTax = "kirim" | "setujui" | "kembalikan";
export type TahapTax = "tidak_perlu" | "belum_dikirim" | "menunggu" | "dikembalikan" | "disetujui" | "berubah";

export type ItemTax = {
    id: string; noSurat: string | null; jenisPromosi: string | null; periode: string | null; outlet: string | null;
    dpp: number; ppnRate: number; ppnAmount: number; pphRate: number; pphAmount: number; nilaiKlaim: number;
};
/** Potret isi berkas saat dikirim: nilai, jenis, pihak. */
export type IsiTax = { noClaim: string | null; principal: { kode: string; nama: string }; items: ItemTax[] };
export type KejadianTax = {
    claimSubmissionId: string; versi: number; jenis: JenisTax; sidik: string; isi: IsiTax | null; catatan: string | null;
    oleh: string; olehNama: string | null; pada: Date | string;
};

/** Satu tabel untuk aksi Tax (docs/MESIN_STATUS.md): dari tahap mana, nama jejak audit, pesan 409. */
export const AKSI_TAX = {
    kirim: { dari: ["belum_dikirim", "dikembalikan", "berubah"], audit: "tax_dikirim", tolak: "sedang diperiksa atau sudah disetujui Tax" },
    setujui: { dari: ["menunggu"], audit: "tax_disetujui", tolak: "tidak sedang menunggu pemeriksaan Tax" },
    kembalikan: { dari: ["menunggu"], audit: "tax_dikembalikan", tolak: "tidak sedang menunggu pemeriksaan Tax" },
} as const satisfies Record<JenisTax, { dari: readonly TahapTax[]; audit: string; tolak: string }>;

export const bolehAksiTax = (aksi: JenisTax, tahap: TahapTax) => (AKSI_TAX[aksi].dari as readonly TahapTax[]).includes(tahap);

export const LABEL_TAX: Record<TahapTax, string> = {
    tidak_perlu: "Tidak perlu Tax", belum_dikirim: "Belum dikirim ke Tax", menunggu: "Menunggu Tax",
    dikembalikan: "Dikembalikan Tax", disetujui: "Disetujui Tax", berubah: "Berubah, kirim ulang ke Tax",
};

export const CATATAN_TAX_MAKS = 500;

const angka = (v: unknown) => Number(v || 0);
const urut = <T extends { id: string }>(items: readonly T[]) => [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

export function susunIsiTax(principal: IsiTax["principal"], noClaim: string | null, items: readonly ItemTax[]): IsiTax {
    return {
        noClaim, principal: { kode: principal.kode, nama: principal.nama },
        items: urut(items).map((i) => ({
            id: i.id, noSurat: i.noSurat ?? null, jenisPromosi: i.jenisPromosi ?? null, periode: i.periode ?? null, outlet: i.outlet ?? null,
            dpp: angka(i.dpp), ppnRate: angka(i.ppnRate), ppnAmount: angka(i.ppnAmount), pphRate: angka(i.pphRate), pphAmount: angka(i.pphAmount), nilaiKlaim: angka(i.nilaiKlaim),
        })),
    };
}

/** Teks yang disidik: nilai, jenis, dan pihak semua item (urutan item tidak berpengaruh). No Claim tidak ikut: nomor bukan dasar pajak. */
export const teksSidik = (isi: IsiTax) => JSON.stringify([isi.principal.kode, isi.principal.nama, urut(isi.items).map((i) =>
    [i.id, i.noSurat, i.jenisPromosi, i.periode, i.outlet, i.dpp, i.ppnRate, i.ppnAmount, i.pphRate, i.pphAmount, i.nilaiKlaim])]);

const berpajak = (i: ItemTax) => i.ppnRate > 0 || i.ppnAmount > 0 || i.pphRate > 0 || i.pphAmount > 0;

/**
 * `kejadian` = seluruh kejadian klaim itu (bukan hanya berkasnya), supaya item yang dipindah atau digabung tetap dikenali.
 * ponytail: yang diikuti item yang pernah DIKIRIM; item yang baru masuk sesudah pengiriman lalu digabung ke berkas lain dinilai dari pajaknya sendiri.
 * Bila jejak berkas asal juga harus ikut, simpan mergedFromSubmissionId di berkas tujuan.
 */
export function wajibTax(berkasId: string, isi: IsiTax, kejadian: readonly KejadianTax[]): boolean {
    const punya = new Set(isi.items.map((i) => i.id));
    return isi.items.some(berpajak) || kejadian.some((k) => k.jenis === "kirim" && (k.claimSubmissionId === berkasId || k.isi?.items.some((i) => punya.has(i.id))));
}

/** Tahap berkas dari kejadian terakhirnya (urut id) + sidik isi sekarang. Isi berubah saat menunggu atau sesudah disetujui = kirim ulang. */
export function tahapTax(berkasId: string, isi: IsiTax, sidik: string, kejadian: readonly KejadianTax[]): TahapTax {
    if (!wajibTax(berkasId, isi, kejadian)) return "tidak_perlu";
    const akhir = kejadian.filter((k) => k.claimSubmissionId === berkasId).at(-1);
    if (!akhir) return "belum_dikirim";
    if (akhir.jenis === "kembalikan") return "dikembalikan";
    if (akhir.sidik !== sidik) return "berubah";
    return akhir.jenis === "setujui" ? "disetujui" : "menunggu";
}

/** Pemeriksaan Tax hanya berlaku selagi berkas masih bisa ditandai siap; berkas Siap dikirim atau lebih tidak ditahan lagi. */
export const berkasTerbuka = (status: string) => (claimWorkflowTransitions.mark_ready.dari as readonly string[]).includes(status);

const ALASAN: Record<Exclude<TahapTax, "tidak_perlu" | "disetujui">, string> = {
    belum_dikirim: "memuat PPN/PPh dan belum dikirim ke Tax",
    menunggu: "sedang diperiksa Tax",
    dikembalikan: "dikembalikan Tax, perbaiki lalu kirim ulang",
    berubah: "berubah sejak dikirim atau disetujui Tax, jadi perlu dikirim ulang",
};

/** Alasan dokumen berkas belum boleh dibuat, diunduh, atau ditandai siap; "" bila boleh. */
export function alasanTaxDokumen(status: string, tahap: TahapTax): string {
    return !berkasTerbuka(status) || tahap === "tidak_perlu" || tahap === "disetujui" ? "" : ALASAN[tahap];
}

const KUNCI_PENGELOLA = ["create", "edit", "update", "submit", "approve"].map((a) => `claim_workflow.${a}`);

/** Hanya tim Tax yang memutus (owner 24 Des 2026): pengelola klaim dan Admin ditolak walau tax_review tercentang di grupnya. */
export function alasanBukanPemeriksa(role: string, izin: ReadonlySet<string>): string {
    if (!izin.has("claim_workflow.tax_review")) return "Hanya tim Tax yang boleh menyetujui atau mengembalikan pajak klaim.";
    return role === "admin" || role === "claim" || KUNCI_PENGELOLA.some((k) => izin.has(k)) ? "Hanya tim Tax yang boleh menyetujui atau mengembalikan pajak klaim. Admin dan tim Klaim tidak bisa." : "";
}

const KOLOM_BEDA: ReadonlyArray<[keyof ItemTax, string]> = [
    ["noSurat", "No Surat"], ["jenisPromosi", "jenis promosi"], ["periode", "periode"], ["outlet", "outlet"],
    ["dpp", "DPP"], ["ppnRate", "PPN %"], ["pphRate", "PPh %"], ["nilaiKlaim", "nilai klaim"],
];
export type BedaItem = { item: ItemTax; jenis: "baru" | "keluar" | "ubah"; ubah: Array<{ kolom: string; dari: ItemTax[keyof ItemTax]; ke: ItemTax[keyof ItemTax] }> };

/** Yang berubah antara dua versi, untuk dibaca pemeriksa. */
export function bedaIsi(lama: IsiTax, baru: IsiTax): BedaItem[] {
    const dulu = new Map(lama.items.map((i) => [i.id, i])), kini = new Set(baru.items.map((i) => i.id));
    return [
        ...baru.items.flatMap((item): BedaItem[] => {
            const d = dulu.get(item.id);
            if (!d) return [{ item, jenis: "baru", ubah: [] }];
            const ubah = KOLOM_BEDA.filter(([k]) => d[k] !== item[k]).map(([k, kolom]) => ({ kolom, dari: d[k], ke: item[k] }));
            return ubah.length ? [{ item, jenis: "ubah", ubah }] : [];
        }),
        ...lama.items.filter((i) => !kini.has(i.id)).map((item): BedaItem => ({ item, jenis: "keluar", ubah: [] })),
    ];
}
