/*
 * Tujuan: Aturan MURNI kasus antarbagian (P1.5; owner Q12-Q13, Q37-Q53, Q754-Q756, Q1134-Q1137): divisi, prioritas dan targetnya, jam kerja, tingkat
 *   eskalasi, siapa boleh melakukan apa, petugas resmi dan penggantinya, serta beda hasil sapuan dengan kasus yang sudah ada.
 * Caller: lib/kasus/{kelompok,sumber,db}.ts, app/api/kasus/**, app/(dashboard)/kasus, lib/rbac.ts, lib/beranda.ts.
 * Dependensi: lib/kalender-kerja (hari kerja dan libur). Main Functions: periksaAksi, eskalasi, tambahKerja, menitKerja, petugasUntuk, rencanaSapuan.
 * Side Effects: tidak ada.
 */
import { hariKerja, type UbahanKalender } from "../kalender-kerja";

export const DIVISI = { jks: "Admin JKS", master: "Admin Master", order: "Admin Order", promo: "Admin Promo", incaso: "Admin Incaso", finance: "Finance", distribusi: "Admin Distribusi", sales: "SPV Sales", pembelian: "Pembelian" } as const;
export type Divisi = keyof typeof DIVISI;
export const DIVISI_SAH = Object.keys(DIVISI) as Divisi[];
/** Ditulis utuh supaya pemindai izin (lib/rbac/nasib-kunci.test.ts) menemukan kuncinya. */
const IZIN_DIVISI: Record<Divisi, string> = { jks: "kasus.jks", master: "kasus.master", order: "kasus.order", promo: "kasus.promo", incaso: "kasus.incaso", finance: "kasus.finance", distribusi: "kasus.distribusi", sales: "kasus.sales", pembelian: "kasus.pembelian" };
export const izinDivisi = (d: Divisi) => IZIN_DIVISI[d];
/** Kepala bagian/Manager: melihat semua kasus, membagi pekerjaan, menetapkan petugas, dan mengecualikan dokumen. */
export const IZIN_ATUR = "kasus.atur";
export const IZIN_KASUS: readonly string[] = [...DIVISI_SAH.map(izinDivisi), IZIN_ATUR];

/** Pemeriksaan yang membuat kasus. `tiap` = menit antar sapuan. */
export const JENIS = {
    order_ditahan: { label: "Order principal tertahan", isi: "SO yang gagal validasi dan belum masuk antrean faktur, dikumpulkan per sebab.", tiap: 15 },
    faktur_antrean: { label: "Faktur tidak pasti atau ditolak Accurate", isi: "Antrean faktur berstatus tidak pasti atau ditolak.", tiap: 15 },
    pelunasan_tidak_pasti: { label: "Pelunasan belum pasti tercatat", isi: "Pelunasan yang terkirim tetapi jawabannya belum pasti, per tanggal bayar.", tiap: 15 },
    selisih_kasir: { label: "Selisih setoran Kasir", isi: "Kasus Kasir yang masih terbuka, per tanggal.", tiap: 15 },
    order_tanpa_faktur: { label: "Order kunjungan tanpa faktur", isi: "Order dari kunjungan Sales yang fakturnya belum ada pada hari yang sama. Yang diperiksa order 7 hari terakhir, lebih jauh bila masih ada kasus atau gangguan yang belum selesai.", tiap: 60 },
    toko_rute: { label: "Toko atau Sales di rute belum cocok dengan Accurate", isi: "Toko JKS yang tidak ditemukan, ganda, atau nonaktif di divisinya, dan Sales yang karyawannya bermasalah.", tiap: 60 },
    keluhan: { label: "Keluhan pelanggan", isi: "Keluhan toko yang belum selesai, dari kunjungan Sales dan dari kantor.", tiap: 5 },
    selisih_beli: { label: "Barang datang berbeda dengan pesanan", isi: "Pesanan ke principal yang jumlah, barang, atau harganya berbeda dengan LPB, dan barang datang yang hitungan gudangnya berbeda dengan LPB.", tiap: 60 },
} as const;
export type Jenis = keyof typeof JENIS;
export const JENIS_SAH = Object.keys(JENIS) as Jenis[];
/** Dicatat orang, bukan dugaan sistem: pemeriksaannya tidak dijeda dan dokumennya tidak dikecualikan. Kasusnya ditutup oleh penyelesaian keluhannya (lib/keluhan). */
export const DICATAT_ORANG: readonly Jenis[] = ["keluhan"];

/** Pagar banjir (Q840): lebih dari ini sekaligus sering berarti sumbernya yang rusak. Hanya kepala bagian yang sudah melihat dampaknya bisa melewatinya. */
export const BARU_MAKS = 200;

/** Menit KERJA. Target respons = angka owner (Q42); target selesai = usulan awal, belum ditetapkan owner. */
export const PRIORITAS = {
    kritis: { label: "Kritis", respons: 15, selesai: 240 },
    tinggi: { label: "Tinggi", respons: 60, selesai: 540 },
    normal: { label: "Normal", respons: 240, selesai: 1080 },
    rendah: { label: "Rendah", respons: 1080, selesai: 2700 },
} as const;
export type Prioritas = keyof typeof PRIORITAS;
export const PRIORITAS_SAH = Object.keys(PRIORITAS) as Prioritas[];
/** Banyak dokumen tertahan satu sebab = Tinggi (Q42). */
export const BANYAK_DOKUMEN = 10;
export const lebihMendesak = (a: Prioritas, b: Prioritas) => PRIORITAS_SAH.indexOf(a) < PRIORITAS_SAH.indexOf(b);

export type DokumenMasalah = { ref: string; label: string; rincian: string; tautan: string | null };
/** Satu sebab. `kunci` mengenali sebab yang sama di sapuan berikutnya, jadi pengulangan tidak menggandakan kasus (Q38, Q838). */
export type Masalah = { kunci: string; judul: string; divisi: Divisi; principal: string; dasar: Prioritas; dokumen: DokumenMasalah[] };
/** Hanya Normal yang naik karena banyak dokumen; Rendah = perapian data, berapa pun banyaknya tidak menahan transaksi. */
export const prioritasMasalah = (dasar: Prioritas, dokumen: number): Prioritas => (dasar === "normal" && dokumen >= BANYAK_DOKUMEN ? "tinggi" : dasar);

export type StatusKasus = "terbuka" | "dikerjakan" | "menunggu" | "selesai";
export const STATUS: Record<StatusKasus, { label: string; tone: "info" | "warn" | "pos" | "neu" }> = {
    terbuka: { label: "Belum diambil", tone: "warn" }, dikerjakan: { label: "Dikerjakan", tone: "info" },
    menunggu: { label: "Menunggu pihak lain", tone: "neu" }, selesai: { label: "Selesai", tone: "pos" },
};
export const masihBuka = (s: StatusKasus) => s !== "selesai";
/** Yang menunggu pihak lain tidak meminta tindakan sampai hari tindak lanjutnya. */
export const perluDilihat = (k: { status: StatusKasus; tingkat: number }) => masihBuka(k.status) && (k.status !== "menunggu" || k.tingkat > 0);
export type StatusDokumen = "bermasalah" | "beres" | "dikecualikan";
export type Pihak = "internal" | "eksternal";
export type Serah = { divisi: Divisi; alasan: string; oleh: string; nama: string; pada: string };

// ---- jam kerja (Q43). ponytail: satu jam kantor untuk semua divisi (08.00-17.00 WITA, hari kerja menurut kalender_kerja); shift per divisi menyusul P0.6.
export const BUKA = 8 * 60, TUTUP = 17 * 60;
const WITA = 8 * 3_600_000, HARI = 86_400_000, MENIT = 60_000;
export const MENIT_HARI = TUTUP - BUKA;
export type Kalender = { ubahan: readonly UbahanKalender[]; principal: string };
const pecah = (d: Date) => { const w = d.getTime() + WITA, awal = Math.floor(w / HARI) * HARI; return { awal, menit: (w - awal) / MENIT }; };
const kerja = (awal: number, k: Kalender) => hariKerja(new Date(awal).toISOString().slice(0, 10), k.ubahan, k.principal);

/** Saat `menit` menit kerja sesudah `dari`. */
export function tambahKerja(dari: Date, menit: number, k: Kalender): Date {
    let { awal, menit: m } = pecah(dari), sisa = menit;
    for (let i = 0; i < 400; i++, awal += HARI, m = 0) {
        if (!kerja(awal, k)) continue;
        const mulai = Math.max(m, BUKA);
        if (mulai >= TUTUP) continue;
        if (sisa <= TUTUP - mulai) return new Date(awal - WITA + (mulai + sisa) * MENIT);
        sisa -= TUTUP - mulai;
    }
    return new Date(awal - WITA);
}
/** Menit kerja di antara dua waktu (0 bila `sampai` lebih awal). */
export function menitKerja(dari: Date, sampai: Date, k: Kalender): number {
    if (sampai <= dari) return 0;
    const a = pecah(dari), b = pecah(sampai);
    let n = 0;
    for (let awal = a.awal; awal <= b.awal; awal += HARI) {
        if (!kerja(awal, k)) continue;
        n += Math.max(0, Math.min(awal === b.awal ? b.menit : TUTUP, TUTUP) - Math.max(awal === a.awal ? a.menit : BUKA, BUKA));
    }
    return Math.round(n);
}
export const durasi = (menit: number) => (menit >= MENIT_HARI ? `${Math.floor(menit / MENIT_HARI)} hari kerja` : menit >= 60 ? `${Math.floor(menit / 60)} jam kerja` : `${menit} menit`);

// ---- tenggat dan eskalasi (Q44, Q49)
export type KasusWaktu = { status: StatusKasus; prioritas: Prioritas; tenggatRespons: Date; tenggatSelesai: Date; tindakLanjut: Date | null };
/** Tenggat yang sedang berjalan: mulai ditangani, lalu selesai; saat menunggu = jadwal tindak lanjutnya. */
export const tenggatAktif = (k: KasusWaktu): Date | null =>
    k.status === "selesai" ? null : k.status === "terbuka" ? k.tenggatRespons : k.status === "menunggu" ? k.tindakLanjut : k.tenggatSelesai;
export type Tingkat = 0 | 1 | 2 | 3 | 4;
export const ESKALASI: Record<Tingkat, string> = { 0: "", 1: "Mendekati batas waktu", 2: "Lewat batas waktu, atasan diberi tahu", 3: "Lewat lebih dari 1 hari kerja, kepala bagian", 4: "Menghambat beberapa divisi, Manager/OM" };
/** `divisiLain` = divisi lain yang masih dimintai bantuan. Dampak ke Owner belum punya ukuran, jadi tidak ditebak di sini. */
export function eskalasi(k: KasusWaktu, kini: Date, kal: Kalender, divisiLain = 0): Tingkat {
    const t = tenggatAktif(k);
    if (!t) return 0;
    if (kini > t) return divisiLain >= 2 ? 4 : menitKerja(t, kini, kal) > MENIT_HARI ? 3 : 2;
    if (k.status === "menunggu") return menitKerja(kini, t, kal) <= MENIT_HARI ? 1 : 0; // hari tindak lanjutnya
    return menitKerja(kini, t, kal) <= PRIORITAS[k.prioritas][k.status === "terbuka" ? "respons" : "selesai"] / 4 ? 1 : 0;
}

// ---- petugas (Q12, Q40, Q41)
/** `principal` kosong = semua principal di divisi itu. Pengganti hanya menerima tugas dalam masanya dan tidak mendapat izin tambahan. */
export type Petugas = { divisi: Divisi; principal: string; userId: string; penggantiId: string | null; penggantiDari: string | null; penggantiSampai: string | null };
const sama = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
const digantikan = (p: Petugas, tanggal: string) => Boolean(p.penggantiId && p.penggantiDari && p.penggantiSampai && p.penggantiDari <= tanggal && tanggal <= p.penggantiSampai);
/** Petugas resmi principal itu, lalu petugas divisi; null = antrean divisi. */
export function petugasUntuk(semua: readonly Petugas[], divisi: Divisi, principal: string, tanggal: string): string | null {
    const milik = semua.filter((p) => p.divisi === divisi);
    const p = (principal ? milik.find((x) => x.principal && sama(x.principal, principal)) : undefined) ?? milik.find((x) => !x.principal);
    return p ? (digantikan(p, tanggal) ? p.penggantiId : p.userId) : null;
}
/** Orang yang sedang digantikan `userId` hari itu di divisi itu. */
export const menggantikan = (semua: readonly Petugas[], divisi: Divisi, userId: string, tanggal: string) =>
    new Set(semua.filter((p) => p.divisi === divisi && p.penggantiId === userId && digantikan(p, tanggal)).map((p) => p.userId));

// ---- tindakan
export const AKSI = {
    ambil: "Kerjakan", catatan: "Catat", minta_bantuan: "Minta bantuan", jawab_bantuan: "Jawab bantuan", serahkan: "Serahkan", terima_serah: "Terima pekerjaan", tolak_serah: "Tolak", tarik_serah: "Tarik penyerahan",
    tunggu: "Tandai menunggu", lanjut: "Lanjutkan", tugaskan: "Tugaskan", prioritas: "Ubah prioritas", kecualikan: "Kecualikan dokumen", batal_kecuali: "Batalkan pengecualian",
} as const;
export type Aksi = keyof typeof AKSI;
export const AKSI_SAH = Object.keys(AKSI) as Aksi[];
export const TEKS_MIN = 5, TEKS_MAKS = 1000;
export type Aktor = { id: string; nama: string; punya: (kunci: string) => boolean };
export type KasusAksi = { jenis?: Jenis; status: StatusKasus; divisi: Divisi; picId: string | null; picNama: string | null; serah: Serah | null; bantuan: readonly { divisi: Divisi; status: string; pemintaId: string }[] };
type Tolak = { status: number; error: string };
const tolak = (status: number, error: string): Tolak => ({ status, error });

/** Divisi pemilik, divisi yang dituju serah terima atau dimintai bantuan, dan kepala bagian (Q48). */
export const bolehLihat = (k: KasusAksi, a: Aktor) => a.punya(IZIN_ATUR) || a.punya(izinDivisi(k.divisi)) || (k.serah !== null && a.punya(izinDivisi(k.serah.divisi)))
    || k.bantuan.some((b) => a.punya(izinDivisi(b.divisi)));

/** null = boleh. Dipakai server sebelum menulis dan layar untuk memilih tombol. `mengganti` = orang yang sedang digantikan aktor (Q41). */
export function periksaAksi(k: KasusAksi, aksi: Aksi, a: Aktor, mengganti: ReadonlySet<string> = new Set()): Tolak | null {
    if (!bolehLihat(k, a)) return tolak(403, "Kasus ini bukan milik divisi Anda.");
    if (aksi === "catatan") return null;
    if (aksi === "batal_kecuali") return a.punya(IZIN_ATUR) ? null : tolak(403, "Hanya kepala bagian yang bisa membatalkan pengecualian.");
    if (k.status === "selesai") return tolak(409, "Kasus ini sudah selesai. Kasus dibuka lagi sendiri bila masalahnya muncul kembali.");
    const pic = k.picId === a.id, atur = a.punya(IZIN_ATUR), divisi = a.punya(izinDivisi(k.divisi));
    switch (aksi) {
        case "ambil":
            if (!divisi) return tolak(403, `Hanya ${DIVISI[k.divisi]} yang bisa mengambil kasus ini.`);
            if (k.picId !== null && !pic && !mengganti.has(k.picId)) return tolak(409, `Kasus ini dipegang ${k.picNama ?? "petugas lain"}. Kepala bagian bisa memindahkannya.`);
            return pic && k.status !== "terbuka" ? tolak(409, "Kasus ini sudah Anda kerjakan.") : null;
        case "tunggu": case "minta_bantuan": case "serahkan": case "lanjut":
            if (!pic && !atur) return tolak(403, "Hanya penanggung jawab kasus ini yang bisa melakukannya.");
            if (aksi === "lanjut") return k.status === "menunggu" ? null : tolak(409, "Kasus ini tidak sedang menunggu.");
            if (aksi === "tunggu") return k.status === "dikerjakan" ? null : tolak(409, "Ambil kasusnya dulu sebelum ditandai menunggu.");
            if (k.status === "terbuka") return tolak(409, "Ambil kasusnya dulu.");
            return aksi === "serahkan" && k.serah ? tolak(409, `Penyerahan ke ${DIVISI[k.serah.divisi]} masih menunggu jawaban.`) : null;
        case "terima_serah": case "tolak_serah":
            if (!k.serah) return tolak(409, "Tidak ada penyerahan yang menunggu jawaban.");
            if (!a.punya(izinDivisi(k.serah.divisi))) return tolak(403, `Penyerahan ini dijawab ${DIVISI[k.serah.divisi]}.`);
            return k.serah.oleh === a.id ? tolak(403, "Yang menyerahkan tidak bisa menerimanya sendiri.") : null;
        case "tarik_serah":
            if (!k.serah) return tolak(409, "Tidak ada penyerahan yang menunggu jawaban.");
            return atur || k.serah.oleh === a.id ? null : tolak(403, "Hanya yang menyerahkan atau kepala bagian yang bisa menariknya.");
        case "jawab_bantuan": {
            const b = k.bantuan.filter((x) => x.status === "diminta" && a.punya(izinDivisi(x.divisi)));
            if (!b.length) return tolak(409, "Tidak ada permintaan bantuan untuk divisi Anda.");
            return b.every((x) => x.pemintaId === a.id) ? tolak(403, "Yang meminta tidak bisa menjawab sendiri.") : null;
        }
        case "tugaskan": case "prioritas":
            return atur ? null : tolak(403, "Hanya kepala bagian yang bisa melakukannya.");
        case "kecualikan":
            if (k.jenis && DICATAT_ORANG.includes(k.jenis)) return tolak(409, "Keluhan ditutup lewat penyelesaiannya, bukan dengan mengecualikan dokumennya.");
            if (!atur) return tolak(403, "Hanya kepala bagian yang bisa mengecualikan dokumen.");
            return pic ? tolak(403, "Penanggung jawab kasus tidak bisa mengecualikan dokumennya sendiri.") : null;
    }
}

// ---- hambatan antar bagian (Q763)
/** Satu penantian: bantuan yang diminta, penyerahan yang belum diterima, atau pihak luar (`ke` = "luar"). `buka` = masih ditunggu sekarang. */
export type Tunggu = { kasusId: number; nomor: string; selesai: boolean; dari: Divisi; ke: Divisi | "luar"; menit: number; buka: boolean };
export const HARI_HAMBATAN = 90;
/** Per pasangan bagian: yang masih ditunggu paling banyak dulu, lalu yang rata-ratanya paling lama. */
export function susunHambatan(tunggu: readonly Tunggu[]) {
    const per = new Map<string, Tunggu[]>();
    for (const t of tunggu) per.set(`${t.dari}:${t.ke}`, [...(per.get(`${t.dari}:${t.ke}`) ?? []), t]);
    return [...per.values()].map((x) => { const lama = x.reduce((a, b) => (b.menit > a.menit ? b : a)), rata = Math.round(x.reduce((n, t) => n + t.menit, 0) / x.length);
        return { dari: x[0].dari, ke: x[0].ke, kasus: new Set(x.map((t) => t.kasusId)).size, buka: x.filter((t) => t.buka).length, rata, rataTeks: durasi(rata), lama: { id: lama.kasusId, nomor: lama.nomor, selesai: lama.selesai, teks: durasi(lama.menit) } }; })
        .sort((a, b) => b.buka - a.buka || b.rata - a.rata || a.dari.localeCompare(b.dari));
}
export type Hambatan = ReturnType<typeof susunHambatan>[number];

// ---- sapuan
export type KasusAda = { id: number; kunci: string; status: StatusKasus; prioritas: Prioritas; prioritasManual: boolean; dokumen: ReadonlyMap<string, StatusDokumen> };
export type Ubahan = { kasus: KasusAda; masalah: Masalah | null; tambah: DokumenMasalah[]; kambuh: DokumenMasalah[]; beres: string[]; sisa: number; jadi: "tetap" | "selesai" | "dibuka_lagi"; prioritas: Prioritas };
/**
 * Bandingkan masalah yang terbaca sekarang dengan kasus yang ada (Q38, Q53): sebab baru = kasus baru; dokumen yang tidak bermasalah lagi = beres;
 * semua beres = selesai; muncul lagi sesudah selesai = dibuka lagi. Dokumen yang dikecualikan kepala bagian tidak pernah dihitung lagi.
 * `terjangkau` false = pemeriksaan ini belum bisa memastikan dokumen itu (di luar jendelanya, sedang dikirim ulang, masih ditunggu), jadi tidak boleh dianggap beres.
 */
export function rencanaSapuan(ada: readonly KasusAda[], masalah: readonly Masalah[], terjangkau: (ref: string) => boolean = () => true): { baru: Masalah[]; ubah: Ubahan[] } {
    const per = new Map(masalah.map((m) => [m.kunci, m])), punya = new Set(ada.map((k) => k.kunci));
    const ubah = ada.flatMap((k): Ubahan[] => {
        const m = per.get(k.kunci) ?? null, kini = new Set(m?.dokumen.map((d) => d.ref));
        const tambah = m?.dokumen.filter((d) => !k.dokumen.has(d.ref)) ?? [], kambuh = m?.dokumen.filter((d) => k.dokumen.get(d.ref) === "beres") ?? [];
        const lama = [...k.dokumen].filter(([, s]) => s === "bermasalah").map(([ref]) => ref), beres = lama.filter((ref) => !kini.has(ref) && terjangkau(ref));
        const sisa = lama.length - beres.length + tambah.length + kambuh.length;
        const jadi = k.status === "selesai" ? (sisa > 0 ? "dibuka_lagi" : "tetap") : sisa === 0 ? "selesai" : "tetap";
        const usul = m ? prioritasMasalah(m.dasar, sisa) : k.prioritas;
        const prioritas = jadi === "dibuka_lagi" ? usul : !k.prioritasManual && lebihMendesak(usul, k.prioritas) ? usul : k.prioritas;
        return tambah.length + kambuh.length + beres.length || jadi !== "tetap" || prioritas !== k.prioritas ? [{ kasus: k, masalah: m, tambah, kambuh, beres, sisa, jadi, prioritas }] : [];
    });
    return { baru: masalah.filter((m) => m.dokumen.length > 0 && !punya.has(m.kunci)), ubah };
}
