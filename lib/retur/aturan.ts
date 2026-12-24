/*
 * Tujuan: Aturan MURNI surat retur barang (SRB) dan pengambilannya (owner Q983, Q1016, Q1078, Q1079): masa berlaku, sisa yang boleh diambil, hasil periksa gudang, dan tahap
 *   retur yang dilihat Sales. Status fisik (diambil, diperiksa) terpisah dari pencatatan retur di Accurate.
 * Caller: ./db.ts, app/api/retur/**, app/(dashboard)/retur/**, app/(dashboard)/pengiriman/**, kartu kunjungan, db/schema.ts (tipe). Uji: ./aturan.test.ts.
 * Dependensi: tidak ada. Main Functions: uraiAmbil, sisaAmbil, lewatMasa, tahapRetur. Side Effects: tidak ada.
 */
/** Pembuka halaman retur: Admin/SPV Form Kontrol menurut cakupannya, dan petugas pengiriman. */
export const IZIN_RETUR = ["form_kontrol.manage", "pengiriman.lihat", "pengiriman.atur", "pengiriman.gudang"] as const;
/** terbit -> selesai (semua diambil dan diperiksa, atau sisanya ditutup beralasan) / dibatalkan (belum ada yang diambil). Lewat masa berlaku dihitung, bukan disimpan. */
export type StatusSrb = "terbit" | "selesai" | "dibatalkan";
export type KondisiAmbil = "sesuai" | "beda_kondisi";
export type HasilPeriksaRetur = "sesuai" | "kurang" | "lebih" | "beda_barang" | "beda_kondisi" | "pernah_diretur";
export const LABEL_PERIKSA: Record<HasilPeriksaRetur, string> = { sesuai: "Sesuai", kurang: "Jumlah kurang", lebih: "Jumlah lebih", beda_barang: "Barang berbeda", beda_kondisi: "Kondisi berbeda", pernah_diretur: "Diduga pernah diretur" };
/** Masa berlaku bawaan (asumsi sampai owner menetapkan); petugas bisa mengubahnya saat menerbitkan dan memperpanjang. */
export const HARI_BERLAKU = 14, HARI_BERLAKU_MAKS = 90;

export type IsianAmbil = { kiriman: string; srbId: number; perjalananId: number | null; baris: { returId: string; jumlah: number; kondisi: KondisiAmbil }[]; catatan: string | null; pada: string | null };
export function uraiAmbil(v: unknown): { isi: IsianAmbil } | { error: string } {
    const x = (v ?? {}) as Record<string, unknown>, kiriman = typeof x.kiriman === "string" ? x.kiriman : "", catatan = typeof x.catatan === "string" ? x.catatan.replace(/\s+/g, " ").trim().slice(0, 500) || null : null;
    if (!/^[A-Za-z0-9-]{8,60}$/.test(kiriman) || !Number.isSafeInteger(x.srbId)) return { error: "Laporan pengambilan retur tidak terbaca. Muat ulang layar." };
    const baris: IsianAmbil["baris"] = [];
    for (const b of Array.isArray(x.baris) ? x.baris as Record<string, unknown>[] : []) {
        const jumlah = Number(b?.jumlah), kondisi = b?.kondisi === "beda_kondisi" ? "beda_kondisi" as const : "sesuai" as const;
        if (typeof b?.returId !== "string" || !b.returId || !Number.isInteger(jumlah) || jumlah < 0) return { error: "Jumlah barang yang diambil harus angka bulat." };
        if (jumlah > 0) baris.push({ returId: b.returId, jumlah, kondisi });
    }
    if (!baris.length) return { error: "Isi jumlah barang yang diambil." };
    if (new Set(baris.map((b) => b.returId)).size !== baris.length) return { error: "Satu barang tercatat dua kali." };
    if (baris.some((b) => b.kondisi !== "sesuai") && (catatan ?? "").length < 5) return { error: "Tulis perbedaan kondisinya (minimal 5 huruf)." };
    return { isi: { kiriman, srbId: x.srbId as number, perjalananId: Number.isSafeInteger(x.perjalananId) ? x.perjalananId as number : null, baris, catatan, pada: typeof x.pada === "string" && !Number.isNaN(Date.parse(x.pada)) ? x.pada : null } };
}

type Ambil = { jumlah: number; periksaPada: unknown };
export type BarisSisa = { jumlahDisetujui: number | null; ambil: readonly Ambil[] };
export const sisaAmbil = (b: BarisSisa) => Math.max(0, (b.jumlahDisetujui ?? 0) - b.ambil.reduce((n, a) => n + a.jumlah, 0));
export const lewatMasa = (s: { status: StatusSrb; berlakuSampai: string }, hariIni: string) => s.status === "terbit" && s.berlakuSampai < hariIni;
/** Semua barang di SRB sudah diambil dan sudah diperiksa gudang. */
export const tuntas = (baris: readonly BarisSisa[]) => baris.length > 0 && baris.every((b) => sisaAmbil(b) === 0 && b.ambil.every((a) => a.periksaPada));

type Nada = "pos" | "neg" | "warn" | "info" | "neu";
/** Satu kalimat tahap untuk Sales dan daftar petugas (Q106). `srb` null = belum masuk SRB. */
export function tahapRetur(r: { status: string; jumlahDisetujui: number | null; ambil: readonly Ambil[] }, srb: { status: StatusSrb; berlakuSampai: string; returAccurate: string | null } | null, hariIni: string): { tone: Nada; label: string } {
    if (r.status === "diajukan") return { tone: "warn", label: "Menunggu putusan Admin" };
    if (r.status === "ditolak") return { tone: "neg", label: "Ditolak" };
    if (r.status === "dibatalkan") return { tone: "neu", label: "Dibatalkan" };
    if (!srb) return { tone: "info", label: "Disetujui, SRB belum terbit" };
    if (srb.returAccurate) return { tone: "pos", label: "Selesai, tercatat di Accurate" };
    const diambil = r.ambil.reduce((n, a) => n + a.jumlah, 0);
    if (srb.status === "selesai") return diambil ? { tone: "info", label: "Barang di gudang, menunggu dicatat di Accurate" } : { tone: "neu", label: "SRB ditutup, tidak diambil" };
    if (diambil === 0) return lewatMasa(srb, hariIni) ? { tone: "neg", label: "SRB lewat masa berlaku" } : { tone: "info", label: "SRB terbit, menunggu diambil" };
    if (sisaAmbil(r) > 0) return { tone: "warn", label: "Baru sebagian diambil" };
    return r.ambil.every((a) => a.periksaPada) ? { tone: "info", label: "Barang di gudang, menunggu barang lain di SRB" } : { tone: "info", label: "Diambil, menunggu diperiksa gudang" };
}
