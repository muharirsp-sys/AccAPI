/*
 * Tujuan: Aturan Pusat Persetujuan (owner Q794-Q803, Q1136): jenis pengajuan, siapa yang boleh memutuskannya, kapan pengganti berlaku, dan isi yang dijadikan bukti.
 * Caller: ./sumber, ./db, ./lihat, app/(dashboard)/persetujuan, app/api/persetujuan. Uji: ./persetujuan.test.ts. Dependensi: tidak ada (aman untuk peramban). Main Functions: izinBaris, bolehPutus, wakilBerlaku, isiBukti, urutkan. Side Effects: tidak ada.
 */
export type JenisSetuju = "beli" | "lepas" | "anggaran" | "ajuan" | "pindah" | "jurnal" | "aturan" | "pemasok" | "butuh" | "kemasan" | "barcode" | "aturan_usaha" | "kecuali" | "alur";
/** `uang` = menyangkut uang keluar, jadi tidak bisa disetujui banyak sekaligus dan pengganti yang berbatas nilai hanya boleh memutuskan yang nilainya diketahui. */
export const JENIS_SETUJU: Record<JenisSetuju, { nama: string; izin: readonly string[]; uang: boolean; layar: string; laksana: string }> = {
    beli: { nama: "Pembelian kantor", izin: ["umum.setuju", "umum.setuju_atas"], uang: true, layar: "/umum?bagian=permintaan", laksana: "Barangnya datang" },
    lepas: { nama: "Pelepasan aset", izin: ["umum.setuju_atas"], uang: true, layar: "/umum?bagian=aset", laksana: "Asetnya dilepas" },
    anggaran: { nama: "Usulan anggaran", izin: ["manajemen.setuju"], uang: true, layar: "/manajemen?bagian=anggaran", laksana: "" },
    ajuan: { nama: "Pemakaian anggaran", izin: ["manajemen.setuju"], uang: true, layar: "/manajemen?bagian=anggaran", laksana: "Tercatat di Accurate" },
    pindah: { nama: "Pemindahan dana marketing", izin: ["dana.setuju"], uang: true, layar: "/dana-marketing?bagian=pindah", laksana: "" },
    jurnal: { nama: "Rancangan jurnal", izin: ["buku.setuju"], uang: true, layar: "/tutup-buku?bagian=jurnal", laksana: "Dibukukan di Accurate" },
    aturan: { nama: "Aturan akun", izin: ["buku.setuju"], uang: false, layar: "/tutup-buku?bagian=jurnal", laksana: "" },
    pemasok: { nama: "Data pemasok", izin: ["pemasok.sahkan"], uang: false, layar: "/pemasok?bagian=usulan", laksana: "" },
    butuh: { nama: "Permintaan karyawan", izin: ["rekrutmen.sahkan"], uang: true, layar: "/rekrutmen?bagian=daftar", laksana: "Posisinya terisi" },
    kemasan: { nama: "Kemasan barang", izin: ["pusat_barang.sahkan"], uang: false, layar: "/pusat-barang?bagian=kemasan", laksana: "" },
    barcode: { nama: "Barcode barang", izin: ["gudang.atur"], uang: false, layar: "/gudang?bagian=barcode", laksana: "" },
    aturan_usaha: { nama: "Aturan usaha", izin: ["aturan.sahkan"], uang: false, layar: "/aturan?bagian=buatan", laksana: "" },
    kecuali: { nama: "Pengecualian aturan", izin: ["aturan.sahkan"], uang: false, layar: "/aturan?bagian=buatan", laksana: "" },
    alur: { nama: "Alur kerja", izin: ["alur.sahkan"], uang: false, layar: "/alur?bagian=alur", laksana: "" },
};
export const SEMUA_JENIS = Object.keys(JENIS_SETUJU) as JenisSetuju[];
export const jenisSah = (v: unknown): v is JenisSetuju => typeof v === "string" && Object.hasOwn(JENIS_SETUJU, v);
/** Hanya yang tidak menyangkut uang dan isinya pendek yang boleh disetujui banyak sekaligus (Q1136). Data pemasok dan karyawan tetap satu per satu. */
export const MASSAL: readonly JenisSetuju[] = ["kemasan", "barcode"];
export const MAKS_MASSAL = 50, HARI_WAKIL = 30, HARI_LAMA = 7, ALASAN_MIN = 5, TOLAK_MIN = 10;

/** Yang dilihat orang saat memutuskan. Teksnya disimpan apa adanya sebagai bukti. */
export type IsiBaris = { rinci: [string, string][]; perhatian: string[]; pengaju: string; diajukan: string };
export type BarisTunggu = IsiBaris & { jenis: JenisSetuju; id: string; judul: string; nilai: number | null; pengajuId: string;
    /** Izin yang dibutuhkan baris ini; pembelian di atas batas butuh izin yang lebih tinggi. */ izin: string;
    /** Akun yang pengajuannya ini. `terlarang` = tidak boleh memutuskannya sama sekali; selain itu boleh asal menulis alasan (BL-10). */ milik: string[]; terlarang: boolean;
    /** Kenapa menyetujuinya harus disertai alasan walau bukan pengajuan sendiri. */ wajib: string;
    /** Angka yang ikut diperiksa fungsi asalnya. */ cek: number | null;
    /** Yang dibandingkan dengan batas nilai pengganti bila bukan `nilai`: pembelian dihitung bersama pembelian serupa, supaya tidak lolos dengan dipecah. */ dasar?: number | null };
/** Hanya yang dilihat orang yang masuk bukti dan sidiknya; urutannya tetap. */
export const isiBukti = (b: BarisTunggu) => JSON.stringify([b.jenis, b.id, b.judul, b.nilai, b.izin, b.pengaju, b.diajukan, b.rinci, b.perhatian]);

export type Wakil = { id: string; dariId: string; dariNama: string; keId: string; keNama: string; jenis: JenisSetuju[]; batas: number | null; mulai: string; sampai: string; dicabut: boolean };
export const wakilBerlaku = (w: Pick<Wakil, "mulai" | "sampai" | "dicabut">, hariIni: string) => !w.dicabut && w.mulai <= hariIni && hariIni <= w.sampai;
/** null = boleh. Dipakai untuk menampilkan baris dan diperiksa lagi saat diputuskan. `izin` = izin orang yang berwenang: akun ini sendiri, atau yang diwakilinya. */
export function bolehPutus(b: Pick<BarisTunggu, "jenis" | "izin" | "milik" | "terlarang" | "nilai" | "dasar">, akunId: string, izin: ReadonlySet<string>, w: Wakil | null, hariIni: string): string | null {
    if (!izin.has(b.izin)) return w ? `${w.dariNama} tidak punya izin memutuskan ini.` : "Akun Anda belum diberi izin memutuskan ini.";
    if (!w) return b.terlarang && b.milik.includes(akunId) ? "Pengajuan Anda sendiri harus diputuskan orang lain." : null;
    if (w.keId !== akunId || !wakilBerlaku(w, hariIni)) return "Penunjukan Anda sebagai pengganti sudah tidak berlaku.";
    if (!w.jenis.includes(b.jenis)) return "Jenis pengajuan ini tidak termasuk yang diwakilkan kepada Anda.";
    if (b.milik.includes(akunId) || b.milik.includes(w.dariId)) return "Pengajuan Anda atau yang Anda wakili harus diputuskan orang lain.";
    const nilai = b.dasar ?? b.nilai;
    if (w.batas !== null && JENIS_SETUJU[b.jenis].uang && (nilai === null || Math.abs(nilai) > w.batas)) return "Nilainya di atas batas yang diwakilkan kepada Anda.";
    return null;
}
/** Baris yang perlu diperhatikan lebih dulu, lalu yang paling lama menunggu. */
export const urutkan = <T extends Pick<BarisTunggu, "perhatian" | "diajukan" | "id">>(rows: readonly T[]) => [...rows].sort((a, b) => Number(b.perhatian.length > 0) - Number(a.perhatian.length > 0) || a.diajukan.localeCompare(b.diajukan) || a.id.localeCompare(b.id));
export const hariTunggu = (diajukan: string, kini: number) => Math.max(0, Math.floor((kini - Date.parse(diajukan)) / 86_400_000));

/** null = boleh ditunjuk. */
export function periksaWakil(w: { dariId: string; keId: string; jenis: readonly unknown[]; batas: number | null; mulai: string; sampai: string; alasan: string }, izin: ReadonlySet<string>, hariIni: string): string | null {
    if (!w.keId || w.keId === w.dariId) return "Pilih orang lain sebagai pengganti.";
    if (!w.jenis.length || !w.jenis.every(jenisSah)) return "Pilih jenis pengajuan yang diwakilkan.";
    const luar = w.jenis.find((j) => !JENIS_SETUJU[j as JenisSetuju].izin.some((k) => izin.has(k))) as JenisSetuju | undefined;
    if (luar) return `Anda tidak berwenang memutuskan ${JENIS_SETUJU[luar].nama.toLowerCase()}, jadi tidak bisa mewakilkannya.`;
    if (!w.mulai || !w.sampai || w.mulai < hariIni || w.sampai < w.mulai) return "Isi tanggal mulai paling cepat hari ini, dan tanggal selesai sesudahnya.";
    if ((Date.parse(w.sampai) - Date.parse(w.mulai)) / 86_400_000 >= HARI_WAKIL) return `Paling lama ${HARI_WAKIL} hari. Kalau masih berhalangan, tunjuk lagi sesudahnya.`;
    if (w.batas !== null && !(w.batas > 0)) return "Batas nilainya harus lebih dari nol, atau kosongkan.";
    return w.alasan.length < ALASAN_MIN ? "Tulis alasan Anda berhalangan." : null;
}
