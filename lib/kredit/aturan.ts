/*
 * Tujuan: Aturan MURNI kredit lintas principal (owner Q1025, Q1037, Q1038, Q1061-Q1063): keadaan piutang satu toko di tiap divisi, kapan divisi lain perlu diperingatkan, dan siapa boleh melakukan
 *   langkah apa pada pengajuan pemeriksaan. Tunggakan di divisi lain TIDAK pernah menahan order dengan sendirinya: yang menahan hanya pengajuan orang.
 * Caller: lib/kredit/db, lib/form-kontrol/kredit-toko, app/api/kredit, components/order/PeriksaKredit, app/(dashboard)/{kredit,antrean-faktur}, lib/rbac. Dependensi: tidak ada (aman diimpor klien).
 * Main Functions: sebabDivisi, berat, memenuhi, ringkasKredit, lebihLonggar, periksaIsian, halangan, periksaAksi, nomorRef. Side Effects: tidak ada.
 */
export const IZIN_KREDIT = { lihat: "kredit.lihat", bukti: "kredit.periksa_bukti", putus: "kredit.putus" } as const;
/** Rincian piutang divisi lain (Q1062): hanya Credit Control. */
export const IZIN_RINCIAN: readonly string[] = [IZIN_KREDIT.lihat, IZIN_KREDIT.putus];
export const IZIN_AJUKAN: readonly string[] = ["order.edit", "order.create", "websales.create", IZIN_KREDIT.lihat, IZIN_KREDIT.putus];
/** Kasir, Incaso, dan Finance: yang bisa memastikan uangnya masuk. */
export const IZIN_VERIFIKASI: readonly string[] = ["kasir.catat", "pelunasan.kirim", "finance.update"];
export const IZIN_KREDIT_HALAMAN = [IZIN_KREDIT.lihat, IZIN_KREDIT.bukti, IZIN_KREDIT.putus, "order.edit", "order.create", "websales.create", "kasir.catat", "pelunasan.kirim", "finance.update"] as const;
const punya = (izin: ReadonlySet<string>, daftar: readonly string[]) => daftar.some((k) => izin.has(k));

// ---------------------------------------------------------------- keadaan per divisi
/** null = batasnya tidak dicentang di Accurate. */
export type Batas = { hari: number | null; nominal: number | null };
/** `umur` = nota belum lunas tertua, dihitung dari tanggal faktur (ukuran yang sama dengan penolakan Accurate). */
export type Posisi = { piutang: number; umur: number | null; batas: Batas };
export const SEBAB_DIVISI = { ditahan: "Ditahan di Accurate", hari: "Lewat batas hari", nominal: "Lewat batas nilai" } as const;
export type SebabDivisi = keyof typeof SEBAB_DIVISI;
/** Batas 1 rupiah atau 1 hari = cara owner menahan toko OD. */
const ditahan = (b: Batas) => (b.nominal !== null && b.nominal <= 1) || (b.hari !== null && b.hari <= 1);
export function sebabDivisi({ piutang, umur, batas }: Posisi): SebabDivisi[] {
    if (piutang <= 0) return [];
    if (ditahan(batas)) return ["ditahan"];
    return [...(batas.hari !== null && umur !== null && umur >= batas.hari ? ["hari" as const] : []), ...(batas.nominal !== null && piutang > batas.nominal ? ["nominal" as const] : [])];
}
/** Usulan awal 24 Des 2026, belum ditetapkan owner. Tanpa ambang, terlalu banyak order kena peringatan sampai tidak ada yang membacanya. */
export const LEWAT_BERAT_HARI = 30;
export const berat = (p: Posisi) => sebabDivisi(p).includes("ditahan") || (sebabDivisi(p).includes("hari") && p.umur! >= p.batas.hari! + LEWAT_BERAT_HARI);
/** Order ini sendiri masih memenuhi batas divisinya. */
export const memenuhi = (p: Posisi, nilai: number) => sebabDivisi({ ...p, piutang: p.piutang + Math.max(0, nilai) }).length === 0 && !ditahan(p.batas);
/** Untuk layar kunjungan: `tahan` = Accurate akan menolak order toko ini; `teks` = sebabnya, tanpa rupiah. */
export type KreditToko = { tahan: boolean; teks: string };
export function ringkasKredit(p: Posisi): KreditToko {
    const { hari } = p.batas, tahan = !memenuhi(p, 0), nota = p.umur === null || p.piutang <= 0 ? "Tidak ada nota yang belum lunas." : `Nota tertua ${p.umur} hari, ${hari === null ? "dan toko ini tidak dibatasi hari di Accurate" : `batas kreditnya ${hari} hari`}.`;
    return { tahan, teks: !tahan ? nota : ditahan(p.batas) ? "Toko ini sedang ditahan di Accurate." : sebabDivisi(p).includes("hari") ? nota : "Piutang toko ini sudah melewati limit kreditnya." };
}
/** Batas `kini` lebih longgar daripada `asal`: pengecualian yang belum dikembalikan. */
export function lebihLonggar(kini: Batas, asal: Batas): boolean {
    const longgar = (a: number | null, b: number | null) => b !== null && (a === null || a > b);
    return longgar(kini.hari, asal.hari) || longgar(kini.nominal, asal.nominal);
}

// ---------------------------------------------------------------- pengajuan
export const SEBAB = { lintas: "Tunggakan di principal lain", batas: "Melewati batas divisinya", sudah_bayar: "Toko sudah bayar" } as const;
export type Sebab = keyof typeof SEBAB;
export type Status = "bukti" | "verifikasi" | "putusan" | "diteruskan" | "ditahan" | "pengecualian" | "batal";
export const STATUS: Record<Status, { label: string; tone: "info" | "warn" | "pos" | "neg" | "neu" }> = {
    bukti: { label: "Menunggu Admin Collection", tone: "warn" }, verifikasi: { label: "Menunggu Kasir atau Finance", tone: "warn" }, putusan: { label: "Menunggu Credit Control", tone: "warn" },
    diteruskan: { label: "Diteruskan", tone: "pos" }, ditahan: { label: "Ditahan", tone: "neg" }, pengecualian: { label: "Diberi pengecualian", tone: "pos" }, batal: { label: "Dibatalkan", tone: "neu" },
};
export const TERBUKA = ["bukti", "verifikasi", "putusan"] as const;
/** Order yang diajukan tidak dikirim ke Accurate selama statusnya ini (invoice_outbox.tahan_kredit). */
export const MENAHAN: readonly Status[] = [...TERBUKA, "ditahan"];
export const terbuka = (s: Status) => (TERBUKA as readonly string[]).includes(s);
/** Target pemeriksaan (Q1037), dalam menit kerja. */
export const TARGET_MENIT = 30;
/** Pengecualian selalu sementara; batas lebih panjang = ubah limitnya di Accurate. */
export const MASA_PENGECUALIAN_HARI = 30;
export const ALASAN_MIN = 10;

export type Isian = { sebab: string; catatan: string; buktiRef: string; buktiNominal: number | null; buktiTanggal: string };
const TGL = /^\d{4}-\d{2}-\d{2}$/, sahTanggal = (t: string) => TGL.test(t) && !Number.isNaN(Date.parse(t));
export function periksaIsian(x: Isian, hariIni: string): string | null {
    if (!Object.hasOwn(SEBAB, x.sebab)) return "Pilih alasan pengajuannya.";
    if (x.catatan.trim().length < ALASAN_MIN) return `Tulis keterangannya (minimal ${ALASAN_MIN} huruf).`;
    if (x.sebab !== "sudah_bayar") return null;
    if (x.buktiRef.trim().length < 3) return "Isi nomor bukti bayarnya.";
    if (x.buktiNominal === null || !(x.buktiNominal > 0)) return "Isi nominal yang dibayar.";
    if (!sahTanggal(x.buktiTanggal) || x.buktiTanggal > hariIni) return "Isi tanggal bayarnya, paling lambat hari ini.";
    return null;
}

export type Aksi = "bukti" | "verifikasi" | "putus" | "batal";
export type Keputusan = "diteruskan" | "ditahan" | "pengecualian";
export type Pengajuan = { sebab: Sebab; status: Status; buktiHasil: "cocok" | "tidak_cocok" | null; pengaju: string; pemeriksa: string | null; verifikator: string | null; /** Nilai ordernya; null = laporan tanpa order. */ nilai: number | null };
export type IsiAksi = { cocok?: boolean; keputusan?: string; alasan: string; nilai?: number | null; sampai?: string };
type Orang = { id: string; izin: ReadonlySet<string> };
/** null = orang ini boleh melakukan langkah itu sekarang. Satu orang tidak menangani dua langkah satu pengajuan (Q1038). */
export function halangan(aksi: Aksi, p: Pengajuan, aktor: Orang): string | null {
    if (aksi === "batal") return p.pengaju !== aktor.id ? "Hanya yang mengajukan yang bisa membatalkan." : terbuka(p.status) ? null : "Pengajuan ini sudah diputus.";
    const izin: Record<Exclude<Aksi, "batal">, readonly string[]> = { bukti: [IZIN_KREDIT.bukti], verifikasi: IZIN_VERIFIKASI, putus: [IZIN_KREDIT.putus] };
    if (!punya(aktor.izin, izin[aksi])) return "Akun Anda tidak punya izin untuk langkah ini.";
    if (!(aksi === "putus" ? ["putusan", "ditahan"] : [aksi]).includes(p.status)) return "Pengajuan ini sudah pindah langkah. Muat ulang dulu.";
    if (p.pengaju === aktor.id) return "Yang mengajukan tidak boleh memeriksa atau memutus pengajuannya sendiri.";
    return [p.pemeriksa, p.verifikator].includes(aktor.id) ? "Anda sudah memeriksa bukti pengajuan ini. Langkah berikutnya oleh orang lain." : null;
}
/** null = boleh disimpan; selain itu kalimat penolakannya. */
export function periksaAksi(aksi: Aksi, p: Pengajuan, x: IsiAksi, aktor: Orang, hariIni: string): string | null {
    const henti = halangan(aksi, p, aktor), alasan = x.alasan.trim().length >= ALASAN_MIN ? null : `Tulis alasannya (minimal ${ALASAN_MIN} huruf).`;
    if (henti || aksi === "batal") return henti ?? alasan;
    if (aksi !== "putus") return typeof x.cocok !== "boolean" ? "Pilih cocok atau tidak cocok." : x.cocok ? null : alasan;
    if (x.keputusan === "diteruskan") return alasan;
    if (x.keputusan === "ditahan") return alasan && p.sebab === "lintas" ? "Order yang memenuhi aturan divisinya hanya boleh ditahan bila ada kebijakan perusahaan. Tulis kebijakannya." : alasan;
    if (x.keputusan !== "pengecualian") return "Pilih keputusannya.";
    if (p.sebab === "lintas") return "Order ini tidak melewati batas divisinya, jadi tidak butuh pengecualian.";
    if (p.sebab === "sudah_bayar" && p.buktiHasil !== "cocok") return "Bukti bayarnya belum terbukti, jadi belum bisa diberi pengecualian.";
    if (!x.nilai || !(x.nilai > 0)) return "Isi nilai paling banyak yang disetujui.";
    if (p.nilai !== null && x.nilai < p.nilai) return "Nilai itu lebih kecil dari nilai ordernya. Naikkan nilainya, atau tahan ordernya.";
    const akhir = new Date(Date.parse(hariIni) + MASA_PENGECUALIAN_HARI * 86_400_000).toISOString().slice(0, 10);
    if (!x.sampai || !sahTanggal(x.sampai) || x.sampai < hariIni || x.sampai > akhir) return `Isi tanggal berakhirnya, paling lama ${MASA_PENGECUALIAN_HARI} hari dari sekarang.`;
    return alasan;
}
export const statusSesudah = (aksi: Aksi, x: IsiAksi): Status => (aksi === "batal" ? "batal" : aksi === "putus" ? (x.keputusan as Keputusan) : aksi === "bukti" && x.cocok ? "verifikasi" : "putusan");
/** "KINO:SO-1" -> "SO-1"; order web -> potongan nomornya, sama dengan Order Masuk. */
export const nomorRef = (ref: string) => (ref.includes(":") ? ref.slice(ref.indexOf(":") + 1) : ref.slice(0, 8));
