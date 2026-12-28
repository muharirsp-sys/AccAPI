/*
 * Tujuan: Aturan murni pusat dokumen (owner Q490, Q521, Q540-Q542, Q734-Q743, Q801): izin, jenis dan isian khususnya, alur penerimaan sampai berakhir, siapa yang boleh membuka, tautan untuk pihak luar, dan pengingat masa berlaku.
 * Caller: lib/rbac, lib/dokumen/*, app/api/dokumen, app/(dashboard)/dokumen, lib/beranda, db/schema (tipe). Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (selisihHari).
 * Main Functions: alurDokumen, bolehBuka, tolakBagikan, keadaanTautan, sisaHari, tahapIngat, bedaVersi, uraiRingkas. Side Effects: tidak ada.
 */
import { selisihHari } from "../hr/aturan";

export const IZIN_DOKUMEN = { lihat: "dokumen.lihat", kelola: "dokumen.kelola", sahkan: "dokumen.sahkan", rahasia: "dokumen.rahasia", bagikan: "dokumen.bagikan" } as const;
export const IZIN_DOKUMEN_SEMUA: readonly string[] = Object.values(IZIN_DOKUMEN);
export type HakDokumen = { lihat: boolean; kelola: boolean; sahkan: boolean; rahasia: boolean; bagikan: boolean };

export const JENIS_DOKUMEN = { kontrak: "Kontrak dan perjanjian", izin: "Izin usaha", kendaraan: "Surat kendaraan", asuransi: "Asuransi", langganan: "Langganan digital", masuk: "Surat masuk", keluar: "Surat keluar", kebijakan: "SOP dan kebijakan", lain: "Lainnya" } as const;
export type JenisDokumen = keyof typeof JENIS_DOKUMEN;
/** Yang masa berlakunya wajib ditetapkan: diisi tanggalnya, atau dinyatakan tanpa batas. */
export const BERMASA: readonly JenisDokumen[] = ["kontrak", "izin", "kendaraan", "asuransi", "langganan"];
export type Ringkas = Record<string, string>;
/** Isian khusus tiap jenis. Kata sandi dan kunci layanan tidak pernah diminta. */
export const ISIAN: Record<JenisDokumen, readonly (readonly [kunci: string, label: string])[]> = {
    kontrak: [["wajib", "Kewajiban kedua pihak"], ["perpanjang", "Cara memperpanjang"], ["khusus", "Ketentuan khusus"]], izin: [["lokasi", "Lokasi usaha"], ["instansi", "Instansi penerbit"], ["perpanjang", "Cara memperpanjang"]],
    kendaraan: [["surat", "Jenis surat, misalnya STNK atau KIR"], ["perpanjang", "Cara memperpanjang"]], asuransi: [["tanggung", "Yang ditanggung"], ["klaim", "Cara mengajukan klaim"]],
    langganan: [["pengguna", "Jumlah pengguna"], ["admin", "Yang memegang akun utamanya"], ["berhenti", "Cara berhenti berlangganan"]], masuk: [["lewat", "Diterima lewat"], ["isi", "Ringkasan isi"]], keluar: [["isi", "Ringkasan isi"]], kebijakan: [["isi", "Ringkasan isi"], ["untuk", "Berlaku untuk siapa"]], lain: [["isi", "Ringkasan isi"]],
};
export const uraiRingkas = (jenis: JenisDokumen, v: unknown): Ringkas => Object.fromEntries(ISIAN[jenis].flatMap(([k]) => { const t = (v as Record<string, unknown> | null)?.[k], s = typeof t === "string" ? t.replace(/\s+/g, " ").trim().slice(0, 600) : ""; return s ? [[k, s]] : []; }));

// ---------------------------------------------------------------- alur (Q740, Q741)
export const STATUS_DOKUMEN = { diterima: "Menunggu diperiksa", berlaku: "Berlaku", diganti: "Diganti versi baru", berakhir: "Berakhir", ditolak: "Ditolak", batal: "Dibatalkan" } as const;
export type StatusDokumen = keyof typeof STATUS_DOKUMEN;
export type LangkahDokumen = "sah" | "tolak" | "batal" | "akhiri";
export const KE_STATUS: Record<LangkahDokumen, StatusDokumen> = { sah: "berlaku", tolak: "ditolak", batal: "batal", akhiri: "berakhir" };
/** null = boleh. Versi lama baru diganti saat versi barunya disahkan. Mengesahkan catatan sendiri boleh asal beralasan (BL-10). */
export function alurDokumen(status: StatusDokumen, l: LangkahDokumen, p: { pencatat: boolean; kelola: boolean; sahkan: boolean }, ket: string): string | null {
    if (l === "akhiri") return status !== "berlaku" ? `Dokumen ini berstatus ${STATUS_DOKUMEN[status].toLowerCase()}. Muat ulang layar.` : !p.kelola && !p.sahkan ? "Dokumen diakhiri petugas dokumen." : ket ? null : "Tulis alasan mengakhirinya.";
    if (status !== "diterima") return `Dokumen ini sudah berstatus ${STATUS_DOKUMEN[status].toLowerCase()}. Muat ulang layar.`;
    if (l === "batal") return !p.pencatat && !p.kelola ? "Hanya pencatat atau petugas dokumen yang bisa membatalkan." : ket ? null : "Tulis alasan pembatalannya.";
    if (!p.sahkan) return "Akun Anda belum diberi izin mengesahkan dokumen.";
    return l === "tolak" && !ket ? "Tulis alasan menolaknya." : l === "sah" && p.pencatat && !ket ? "Anda yang mencatat dokumen ini. Tulis alasan mengesahkannya sendiri." : null;
}
/** Dokumen rahasia hanya untuk penanggung jawab, pencatat, dan pemegang izin rahasia. Selain itu cukup izin dokumen, atau ia penanggung jawabnya. */
export const bolehBuka = (d: { rahasia: boolean; picId: string | null; olehId: string }, a: { id: string; karyawanId: string | null; hak: HakDokumen }): boolean =>
    d.olehId === a.id || (d.picId !== null && d.picId === a.karyawanId) || (d.rahasia ? a.hak.rahasia : Object.values(a.hak).some(Boolean));

// ---------------------------------------------------------------- pihak luar dan persetujuan (Q743, Q801)
export const BATAS_TAUTAN = { /** Paling lama sekian hari. */ hari: 30, /** Kode salah sebanyak ini mengunci tautannya. */ salah: 5, halaman: 40 } as const;
export const LAMA_TAUTAN = [1, 3, 7, 14, 30] as const;
/** Yang bisa ditampilkan sebagai gambar halaman. Word dan Excel hanya bisa diunduh. */
export const bisaDitampilkan = (tipe: string) => tipe === "application/pdf" || tipe.startsWith("image/");
/** null = boleh dibagikan. Dokumen rahasia tidak pernah keluar lewat tautan. */
export function tolakBagikan(d: { status: StatusDokumen; rahasia: boolean; berkasId: string | null }): string | null {
    return d.rahasia ? "Dokumen rahasia tidak bisa dibagikan ke pihak luar." : d.status !== "berlaku" ? "Yang bisa dibagikan hanya dokumen yang berlaku." : d.berkasId ? null : "Berkasnya belum dilampirkan.";
}
export const KEADAAN_TAUTAN = { aktif: "Bisa dibuka", lewat: "Sudah lewat waktunya", cabut: "Dicabut", kunci: "Terkunci, kode salah berkali-kali", tutup: "Tertutup, dokumennya tidak berlaku lagi" } as const;
export type KeadaanTautan = keyof typeof KEADAAN_TAUTAN;
/** Dihitung saat dibuka, jadi dokumen yang diganti, diakhiri, atau dirahasiakan langsung menutup tautannya. Yang dirahasiakan juga dicabut (./db samakanRahasia). */
export const keadaanTautan = (t: { sampai: Date; cabutPada: Date | null; salah: number }, d: { status: StatusDokumen; rahasia: boolean }, kini: Date): KeadaanTautan =>
    t.cabutPada ? "cabut" : t.sampai <= kini ? "lewat" : d.status !== "berlaku" || d.rahasia ? "tutup" : t.salah >= BATAS_TAUTAN.salah ? "kunci" : "aktif";
export const PERNYATAAN = "Saya sudah membaca dan menyetujui isi dokumen ini.";

// ---------------------------------------------------------------- pengingat (Q521, Q542)
export const TAHAP_INGAT = [60, 30, 14, 7] as const;
export const sisaHari = (sampai: string | null, hariIni: string) => (sampai ? selisihHari(hariIni, sampai) : null);
/** null = belum perlu diingatkan; 0 = sudah lewat; selain itu tahap terdekatnya. */
export function tahapIngat(sampai: string | null, hariIni: string): number | null {
    const n = sisaHari(sampai, hariIni);
    return n === null || n > TAHAP_INGAT[0] ? null : n < 0 ? 0 : [...TAHAP_INGAT].reverse().find((t) => n <= t) ?? null;
}

// ---------------------------------------------------------------- beda antar versi (Q739)
export type IsiVersi = { judul: string; nomorAsli: string; dari: string; untuk: string; tanggal: string; mulai: string | null; sampai: string | null; nilai: number | null; ringkas: Ringkas };
export type Beda = { nama: string; lama: string; baru: string };
export function bedaVersi(jenis: JenisDokumen, lama: IsiVersi, baru: IsiVersi, tampil: { uang: (n: number | null) => string; tanggal: (t: string | null) => string }): Beda[] {
    const x: Beda[] = [
        { nama: "Judul", lama: lama.judul, baru: baru.judul }, { nama: "Nomor surat", lama: lama.nomorAsli, baru: baru.nomorAsli }, { nama: "Dari", lama: lama.dari, baru: baru.dari }, { nama: "Untuk", lama: lama.untuk, baru: baru.untuk },
        { nama: "Tanggal", lama: tampil.tanggal(lama.tanggal), baru: tampil.tanggal(baru.tanggal) }, { nama: "Mulai berlaku", lama: tampil.tanggal(lama.mulai), baru: tampil.tanggal(baru.mulai) }, { nama: "Berlaku sampai", lama: tampil.tanggal(lama.sampai), baru: tampil.tanggal(baru.sampai) }, { nama: "Nilai", lama: tampil.uang(lama.nilai), baru: tampil.uang(baru.nilai) },
        ...ISIAN[jenis].map(([k, label]) => ({ nama: label, lama: lama.ringkas[k] ?? "", baru: baru.ringkas[k] ?? "" })),
    ];
    return x.filter((b) => b.lama !== b.baru);
}
