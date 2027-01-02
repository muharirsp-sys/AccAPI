/*
 * Tujuan: Aturan SuPer AI (P1.3; owner Q3-Q5, Q16-Q31, Q864-Q911, Q1126-Q1140): daftar keahlian beserta izinnya, pemilihan keahlian dari pertanyaan dan halaman, mode
 *   bantuan, preferensi, dan rem kuota. Keahlian dipilih aturan ini dulu; model hanya dipanggil bila aturan tidak cukup.
 * Caller: lib/super-ai/{asisten,keahlian,penyedia,db}, app/(dashboard)/super-ai, components/super-ai. Uji: ./aturan.test.ts, ./acuan.test.ts.
 * Dependensi: lib/kasus/aturan, lib/kas/aturan, lib/promo-persetujuan (kunci izin). Main Functions: KEAHLIAN, pilihKeahlian, kataToko, tampakNamaToko, kuota, bolehFitur, periksaPreferensi.
 * Side Effects: tidak ada (murni, aman di klien).
 */
import { IZIN_BUKU_SEMUA } from "../buku/aturan";
import { IZIN_KASUS, type Divisi } from "../kasus/aturan";
import { IZIN_KAS_SEMUA } from "../kas/aturan";
import { IZIN_DANA_SEMUA } from "../dana/aturan";
import { IZIN_MANAJEMEN } from "../manajemen/aturan";
import { IZIN_PERIKSA_SEMUA } from "../periksa/aturan";
import { IZIN_PROFIL_SEMUA } from "../profil-principal/aturan";
import { IZIN_LIHAT_PROMO } from "../promo-persetujuan";

/** kelola = kuota, sakelar, dan pemakaian seluruh perusahaan; panduan = menulis dan mengesahkan SOP serta menindaklanjuti laporan jawaban keliru. */
export const IZIN_SUPER_AI = { kelola: "super_ai.kelola", panduan: "super_ai.panduan" } as const;

// ---- keahlian
export type KodeKeahlian = "tugas" | "rute" | "toko" | "saran_order" | "kegiatan" | "kinerja" | "faktur" | "order_tertahan" | "antrean" | "kasus" | "barang" | "pengajuan_off" | "klaim" | "promo" | "pelunasan" | "kas" | "dana" | "principal" | "laba" | "buku" | "periksa" | "gangguan";
export type Keahlian = { kode: KodeKeahlian; nama: string; divisi: string; /** salah satu cukup; kosong = semua akun */ izin: readonly string[]; halaman: readonly string[];
    /** Bagian yang ditanya bila panduannya belum ada (daftar petugas Kasus). */ bagian?: Divisi;
    /** Frasa pemicu; kata berimbuhan ditulis apa adanya. */ kata: readonly string[]; contoh: string };
export const KEAHLIAN: readonly Keahlian[] = [
    { kode: "tugas", nama: "Pekerjaan saya", divisi: "Semua divisi", izin: [], halaman: ["/"], contoh: "Apa pekerjaan saya yang paling mendesak?",
        kata: ["pekerjaan saya", "tugas saya", "paling mendesak", "harus saya kerjakan", "yang harus dikerjakan", "ringkasan hari ini", "rencana hari ini", "belum selesai", "kerjaan"] },
    { kode: "rute", nama: "Rute hari ini", divisi: "Sales dan Supervisor", bagian: "jks", izin: ["form_kontrol.view"], halaman: ["/form-kontrol"], contoh: "Toko mana yang sebaiknya saya kunjungi dulu?",
        kata: ["toko mana", "rute", "kunjungi", "kunjungan hari ini", "kunjungan besok", "jadwal kunjungan saya", "sisa kunjungan"] },
    { kode: "toko", nama: "Cari toko", divisi: "Sales dan Supervisor", bagian: "jks", izin: ["form_kontrol.view"], halaman: ["/super-ai"], contoh: "Cari toko di jadwal saya", kata: ["cari toko", "carikan toko", "cari outlet", "nama toko", "kode toko", "jadwal toko"] },
    { kode: "saran_order", nama: "Barang yang ditawarkan", divisi: "Sales dan Supervisor", bagian: "jks", izin: ["form_kontrol.view"], halaman: ["/form-kontrol/visit"], contoh: "Barang apa yang paling perlu ditawarkan di toko ini?",
        kata: ["ditawarkan", "tawarkan", "saran order", "stok toko", "barang apa", "perlu diorder", "toko ini"] },
    { kode: "kegiatan", nama: "Kerja harian Sales", divisi: "Sales dan Supervisor", bagian: "jks", izin: ["form_kontrol.view"], halaman: ["/supervisor-review", "/form-kontrol"], contoh: "Bagaimana hasil kerja Sales hari ini?",
        kata: ["hasil kerja", "hasil kerjaan", "kerja sales", "kerjaan sales", "kerja harian", "kinerja harian", "kegiatan sales", "hasil kunjungan", "kunjungan sales", "kunjungan tim", "kunjungan tim saya", "kunjungan kemarin", "check in", "check-in", "checkin", "cek in", "belum check in", "belum check-in", "belum checkin", "belum cek in", "sudah check in", "sudah check-in", "tidak check in", "tidak check-in",
            "tidak order", "yang order", "order sales", "order hari ini", "order kemarin", "alasan tidak order", "tertagih", "tagihan sales", "tagihan hari ini", "tagihan kemarin", "hasil tagihan"] },
    { kode: "kinerja", nama: "Pencapaian Sales", divisi: "Sales dan Supervisor", bagian: "jks", izin: ["form_kontrol.view"], halaman: ["/form-kontrol", "/laporan-sales"], contoh: "Sales mana yang tertinggal bulan ini, dan kenapa?",
        kata: ["pencapaian", "capaian", "omzet", "omset", "target", "tertinggal", "laju", "kinerja", "penjualan turun", "sales mana", "tim saya"] },
    { kode: "faktur", nama: "Cari faktur", divisi: "Order dan Fakturist", bagian: "order", izin: ["sales_history.view", "order.view"], halaman: ["/faktur", "/sales-history"], contoh: "Apakah faktur ini sudah masuk Accurate?",
        kata: ["faktur", "invoice", "inv", "nota", "masuk accurate", "sudah difakturkan", "sudah lunas"] },
    { kode: "order_tertahan", nama: "Order tertahan", divisi: "Order dan Fakturist", bagian: "order", izin: ["order.view"], halaman: ["/principal-order", "/orders"], contoh: "Kenapa order principal tertahan?",
        kata: ["order tertahan", "order ditahan", "tertahan", "ditahan", "tidak bisa diproses", "belum bisa diproses", "perlu ditinjau", "order terhambat", "terhambat", "so"] },
    { kode: "antrean", nama: "Antrean faktur", divisi: "Order dan Fakturist", bagian: "order", izin: ["order.view"], halaman: ["/antrean-faktur"], contoh: "Berapa faktur yang belum terkirim ke Accurate?",
        kata: ["antrean faktur", "antrian faktur", "belum terkirim", "belum masuk", "belum masuk accurate", "faktur menunggu", "tidak pasti", "ditolak accurate", "faktur tertahan"] },
    { kode: "kasus", nama: "Kasus antar bagian", divisi: "Semua divisi", izin: IZIN_KASUS, halaman: ["/kasus"], contoh: "Kasus apa yang menunggu saya?",
        kata: ["kasus", "lewat tenggat", "lewat batas waktu", "masalah antarbagian", "masalah antar bagian", "ka"] },
    { kode: "barang", nama: "Cari barang dan stok", divisi: "Gudang dan Master", bagian: "master", izin: ["pusat_barang.lihat", "order.create", "websales.create"], halaman: ["/pusat-barang", "/master-barang", "/sales"], contoh: "Berapa stok barang ini di gudang?",
        kata: ["stok", "stok gudang", "barang", "kode barang", "produk", "sisa barang", "satuan", "kemasan"] },
    { kode: "pengajuan_off", nama: "Pengajuan OFF Program", divisi: "Promo dan Klaim", bagian: "promo", izin: ["off_program_control.view"], halaman: ["/off-program-control"], contoh: "Pengajuan OFF mana yang masih menunggu?",
        kata: ["opc", "off program", "batch", "pengajuan", "status batch", "pengajuan off"] },
    { kode: "klaim", nama: "Klaim principal", divisi: "Promo dan Klaim", bagian: "promo", izin: ["claim_workflow.view"], halaman: ["/claim-workflow"], contoh: "Klaim mana yang belum dibayar principal?",
        kata: ["klaim", "claim", "belum dibayar principal", "outstanding", "sisa klaim"] },
    { kode: "promo", nama: "Program promo", divisi: "Promo dan Klaim", bagian: "promo", izin: [...IZIN_LIHAT_PROMO, "summary.view"], halaman: ["/persetujuan-promo", "/aturan-promo", "/summary"], contoh: "Program apa yang segera berakhir?",
        kata: ["program", "promo", "diskon", "segera berakhir", "menunggu persetujuan", "promo berlaku", "program berlaku"] },
    { kode: "pelunasan", nama: "Pelunasan belum pasti", divisi: "Finance dan Incaso", bagian: "incaso", izin: ["pelunasan.kirim", "finance.resolve_unknown"], halaman: ["/pelunasan"], contoh: "Pelunasan mana yang belum pasti?",
        kata: ["pelunasan", "belum pasti", "pembayaran toko", "pelunasan gagal", "penerimaan"] },
    { kode: "kas", nama: "Kas dan Bank", divisi: "Finance dan Incaso", bagian: "finance", izin: IZIN_KAS_SEMUA, halaman: ["/kas-bank"], contoh: "Apakah kas cukup untuk 30 hari ke depan?",
        kata: ["kas", "arus kas", "kas dan bank", "kas cukup", "kekurangan kas", "saldo", "saldo bank", "uang yang tersedia", "uang perusahaan", "kondisi keuangan", "keadaan keuangan", "keuangan perusahaan", "utang kita", "hutang kita", "utang kami", "hutang kami", "utang perusahaan", "hutang perusahaan", "utang pemasok", "hutang pemasok", "utang ke principal", "hutang ke principal", "utang ke pemasok", "hutang ke pemasok", "bayar pemasok", "piutang kita", "piutang perusahaan", "total utang", "total hutang", "total piutang", "saldo minimum"] },
    { kode: "dana", nama: "Dana Marketing", divisi: "Promo dan Klaim", bagian: "promo", izin: IZIN_DANA_SEMUA, halaman: ["/dana-marketing"], contoh: "Dana Marketing mana yang hampir berakhir?",
        kata: ["dana", "dana marketing", "saldo dana", "sisa dana", "dana promo", "dana principal", "dana tersedia", "dana kurang", "kekurangan dana", "dana hampir berakhir", "sumber dana", "anggaran promo"] },
    { kode: "principal", nama: "Kondisi principal", divisi: "Pembelian dan Manajemen", bagian: "pembelian", izin: IZIN_PROFIL_SEMUA, halaman: ["/profil-principal"], contoh: "Principal mana yang kondisinya perlu diperhatikan?",
        kata: ["principal", "principal ini", "principal mana", "kondisi principal", "profil principal", "perbandingan principal", "bandingkan principal", "penjualan principal", "untung", "keuntungan", "untung principal", "margin", "margin principal", "negosiasi", "bahan negosiasi", "rapat principal", "principal terbesar", "janji principal", "kesepakatan principal"] },
    { kode: "laba", nama: "Laba dan perkiraan penjualan", divisi: "Pembelian dan Manajemen", bagian: "finance", izin: [IZIN_MANAJEMEN.lihat, IZIN_MANAJEMEN.setuju, IZIN_MANAJEMEN.atur], halaman: ["/manajemen"], contoh: "Kenapa untung kotor bulan ini berubah?",
        kata: ["laba", "laba bulan ini", "untung kotor", "untung bulan ini", "untung perusahaan", "keuntungan perusahaan", "untung divisi", "divisi mana yang untung", "divisi mana yang rugi", "harga pokok", "biaya perusahaan", "perkiraan penjualan", "perkiraan akhir bulan", "penyebab perubahannya"] },
    { kode: "buku", nama: "Tutup buku", divisi: "Finance dan Incaso", bagian: "finance", izin: IZIN_BUKU_SEMUA, halaman: ["/tutup-buku"], contoh: "Apa yang masih menahan tutup buku?",
        kata: ["tutup buku", "tutup bulan", "penutupan bulan", "menahan tutup buku", "syarat tutup buku", "sudah ditutup", "belum ditutup", "jurnal", "jurnal koreksi", "akun perantara"] },
    { kode: "periksa", nama: "Pemeriksaan dan temuan", divisi: "Finance dan Incaso", bagian: "finance", izin: IZIN_PERIKSA_SEMUA, halaman: ["/pemeriksaan"], contoh: "Temuan mana yang lewat target?",
        kata: ["temuan", "temuan saya", "pemeriksaan", "perlu diperiksa", "hasil pemeriksaan", "transaksi yang perlu diperiksa", "audit", "pemeriksaan mendadak", "kemungkinan bayar dobel", "bayar dobel", "pembayaran dobel"] },
    { kode: "gangguan", nama: "Gangguan sistem", divisi: "Semua divisi", izin: [], halaman: ["/pemulihan"], contoh: "Apakah sistem sedang terganggu?",
        kata: ["gangguan", "terganggu", "sistem mati", "tidak bisa dibuka", "accurate mati", "server mati", "cara manual", "lambat"] },
];
export const cariKeahlian = (kode: unknown): Keahlian | undefined => KEAHLIAN.find((k) => k.kode === kode);
export const bolehKeahlian = (k: Keahlian, izin: ReadonlySet<string>) => k.izin.length === 0 || k.izin.some((x) => izin.has(x));
/** Alamat mana yang paling khusus cocok: "/form-kontrol/visit/X" milik saran_order, bukan rute. */
const cocokHalaman = (k: Keahlian, halaman: string) => Math.max(0, ...k.halaman.filter((h) => h === "/" ? halaman === "/" : halaman === h || halaman.startsWith(`${h}/`)).map((h) => h.length));
export const keahlianHalaman = (halaman: string, izin: ReadonlySet<string>): Keahlian[] => {
    const nilai = KEAHLIAN.filter((k) => bolehKeahlian(k, izin)).map((k) => ({ k, n: cocokHalaman(k, halaman) })), puncak = Math.max(...nilai.map((x) => x.n));
    const milik = puncak > 0 ? nilai.filter((x) => x.n === puncak).map((x) => x.k) : [];
    return [...milik, ...nilai.map((x) => x.k).filter((k) => !milik.includes(k) && (k.kode === "tugas" || k.kode === "kasus"))].slice(0, 4);
};

// ---- membaca pertanyaan
export const rapikan = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9./-]+/g, " ").replace(/(^|\s)[./-]+|[./-]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
/** Nomor dokumen, kode barang, atau kode toko: memuat angka dan huruf/pemisah, minimal 4 huruf. */
export const nomorDi = (s: string): string[] => (s.toUpperCase().match(/[A-Z0-9][A-Z0-9./_-]*[A-Z0-9]/g) ?? []).filter((x) => x.length >= 4 && /\d/.test(x) && !/^\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?$/.test(x));
const CARA = /^(bagaimana( cara)?|gimana( cara)?|cara|apa itu|apa arti|arti|apa saja|apa bedanya|ajari|ajarkan|panduan|langkah|sop|aturan|siapa yang(?! (belum|sudah|tidak|paling)\b)|kapan saya harus|dokumen apa|apa yang (harus |perlu |sebaiknya )?dilakukan)\b/;
/** "Bagaimana rute hari ini" menanyakan keadaan sekarang, bukan langkahnya. */
const KEADAAN = /^(bagaimana|gimana) (?!cara\b|me[a-z]{4,}|saya\b).*\b(saya|(hari|minggu|bulan) ini|sekarang|kemarin)$/;
const SEBAB = /\b(kenapa|mengapa|analisa|analisis|jelaskan|sebab|penyebab|saran|sebaiknya|dulu|prioritas|turun|artinya)\b/;
const LANJUT = /^(kenapa|mengapa|jelaskan|kok bisa|lalu|terus|saranmu|jadi)( (itu|ini|begitu|demikian|bisa|gimana|bagaimana|lagi|lebih rinci))*$/;
export const adalahLanjutan = (tanya: string) => LANJUT.test(rapikan(tanya));
/** "Bagaimana pencapaian tim" menanyakan data, bukan cara: dipakai bila tidak ada panduan yang yakin menjawabnya. */
export const tanpaBagaimana = (tanya: string) => tanya.replace(/^\s*(bagaimana|gimana)\s+(?!cara\b|me[a-z]{4,})/i, "");
/** Perintah mengubah data. SuPer AI hanya membaca, jadi dijawab dengan layarnya, bukan dengan data yang kebetulan mirip. */
const UBAH = /^((tolong|coba|mohon|bisa|bisakah|bantu) )*(saya )?(hapus|hapuskan|batalkan|setujui|approve|tolak|kirim|kirimkan|posting|bayar|bayarkan|lunasi|ubah|ganti|buat|buatkan|tambah|tambahkan|input|inputkan|tutup|terbitkan|simpan)\b/;
export const mintaUbah = (tanya: string) => UBAH.test(rapikan(tanya));
const BUKA = /^(buka|tampilkan|pergi ke|menuju)( halaman| menu| layar)? (.+)$|^di ?mana (?:letak )?(?:menu|halaman|layar|modul) (.+)$/;
export type Pilihan = { jenis: "keahlian"; kode: KodeKeahlian; nomor: string[]; jelaskan: boolean } | { jenis: "ditolak"; kode: KodeKeahlian; /** hanya satu kata umum yang cocok, mungkin maksudnya panduan */ lemah: boolean } | { jenis: "menu"; cari: string } | { jenis: "panduan"; /** pertanyaan "bagaimana cara" */ cara: boolean };

const BUKAN_NAMA = new Set("cari carikan toko outlet nama bernama kode jadwal alamat di mana kapan yang ada saya".split(" "));
/** Kata nama toko di sebuah pertanyaan. Kata satu dua huruf (tk, ud, c) hanya dipakai bila tidak ada yang lebih panjang; nomor selalu dipakai. */
export const kataToko = (tanya: string): string[] => { const k = rapikan(tanya).split(" ").filter((x) => x && !BUKAN_NAMA.has(x)), panjang = k.filter((x) => x.length >= 3); return (panjang.length ? k.filter((x) => x.length >= 3 || /\d/.test(x)) : k).slice(0, 8); };
/** Hanya sebuah nama: pendek dan tanpa kata tanya. Sales mengetik nama toko begitu saja di Cari menu (31 Des 2026). */
export const tampakNamaToko = (tanya: string) => { const n = rapikan(tanya); return n.split(" ").length <= 5 && !CARA.test(n) && !SEBAB.test(n) && !/\b(apa|apakah|berapa|mana|kapan|siapa|bisa|tolong)\b/.test(n) && kataToko(tanya).some((x) => x.length >= 3); };

const punyaFrasa = (n: string, frasa: string) => ` ${n} `.includes(` ${frasa} `) || ` ${n} `.includes(` ${frasa}nya `);
/** "toko ini", "layar itu" menunjuk halaman yang dibuka; "hari ini", "bulan ini" tidak. */
const MENUNJUK = /(?<!\b(?:hari|bulan|minggu|tahun|saat|sampai) )\b(ini|itu)\b/;
const nilaiKeahlian = (n: string, halaman: string, bernomor: boolean) => KEAHLIAN.map((k) => {
    const kata = k.kata.filter((f) => punyaFrasa(n, f)).reduce((j, f) => j + f.split(" ").length * 2 - 1, 0), h = halaman === "/" ? 0 : cocokHalaman(k, halaman);
    return { k, kata, n: kata + (h > 0 && (kata > 0 || bernomor || MENUNJUK.test(n)) ? 1 + h / 100 : 0) };
}).filter((x) => x.n > 0).sort((a, z) => z.n - a.n);
/** Bagian yang paling mungkin menjawab pertanyaan yang belum ada panduannya: dari kata pertanyaannya, lalu dari halaman yang dibuka. */
export const bagianTanya = (tanya: string, halaman: string): Divisi | null =>
    (nilaiKeahlian(rapikan(tanya), halaman, false).map((x) => x.k).find((k) => k.bagian) ?? KEAHLIAN.find((k) => k.bagian && cocokHalaman(k, halaman) > 0))?.bagian ?? null;
/**
 * Aturan memilih: nilai frasa (frasa panjang lebih menentukan) ditambah sedikit untuk halaman yang sedang dibuka. Keahlian di luar izin tetap dinilai supaya jawabannya
 * "di luar izin", bukan data lain yang kebetulan mirip.
 */
export function pilihKeahlian(tanya: string, halaman: string, izin: ReadonlySet<string>, terakhir: KodeKeahlian | null = null): Pilihan {
    const n = rapikan(tanya), nomor = nomorDi(tanya), buka = n.match(BUKA), jelaskan = SEBAB.test(n);
    if (buka) return { jenis: "menu", cari: (buka[3] ?? buka[4]).trim() };
    if (terakhir && LANJUT.test(n)) return { jenis: "keahlian", kode: terakhir, nomor: [], jelaskan: true };
    const cara = CARA.test(n) && !KEADAAN.test(n) && nomor.length === 0;
    const nilai = nilaiKeahlian(n, halaman, nomor.length > 0);
    const awalan: Partial<Record<string, KodeKeahlian>> = { KA: "kasus", INV: "faktur" }, tegas = nomor.length ? awalan[nomor[0].match(/^[A-Z]+/)?.[0] ?? ""] : undefined;
    // Antrean hanya jumlah per status; pertanyaan bernomor dijawab pencarian faktur, yang juga membaca antrean.
    const atas = tegas ?? nilai[0]?.k.kode, puncak = cariKeahlian(atas === "antrean" && nomor.length ? "faktur" : atas);
    if (!puncak || (cara && !tegas)) return { jenis: "panduan", cara };
    if (bolehKeahlian(puncak, izin)) return { jenis: "keahlian", kode: puncak.kode, nomor, jelaskan };
    // Kata yang sama kuatnya milik keahlian lain yang boleh: pakai yang boleh.
    const seri = tegas ? undefined : nilai.find((x) => x.kata === nilai[0].kata && bolehKeahlian(x.k, izin));
    return seri ? { jenis: "keahlian", kode: seri.k.kode, nomor, jelaskan } : { jenis: "ditolak", kode: puncak.kode, lemah: !tegas && !nomor.length && nilai[0].kata <= 1 };
}

// ---- mode dan preferensi
export const MODE = {
    terpandu: { label: "Terpandu", arti: "Langkah demi langkah, untuk yang baru belajar." },
    standar: { label: "Standar", arti: "Jawaban, bukti, dan saran seperlunya." },
    profesional: { label: "Profesional", arti: "Angka dan pengecualian saja, tanpa penjelasan panjang." },
} as const;
export type Mode = keyof typeof MODE;
export const KEAKTIFAN = {
    tenang: { label: "Hanya saat ditanya", arti: "Tidak menampilkan apa pun sebelum Anda bertanya." },
    halaman: { label: "Saat panel dibuka", arti: "Pekerjaan yang menunggu tampil ketika panel dibuka." },
    proaktif: { label: "Ingatkan saya", arti: "Tombol SuPer AI memberi tanda bila ada pekerjaan yang menunggu, paling sering tiap 30 menit." },
} as const;
export type Keaktifan = keyof typeof KEAKTIFAN;
/** Kunci preferensi: pilihan langsung pengguna, atau `awal:<halaman>` = keahlian yang tampil pertama di halaman itu (hasil belajar yang sudah dikonfirmasi). */
export const PREFERENSI_BAWAAN = { mode: "standar" as Mode, keaktifan: "halaman" as Keaktifan, belajar: "tidak" as "ya" | "tidak" };
export const BELAJAR = { hari: 30, kali: 5 } as const;
export const bagianHalaman = (halaman: string) => `/${rapikanHalaman(halaman).split("/").filter(Boolean)[0] ?? ""}`;
export const rapikanHalaman = (h: unknown): string => (typeof h === "string" && /^\/[\w\-/.%~]*$/.test(h) && h.length <= 300 ? h : "/");
export function periksaPreferensi(kunci: unknown, nilai: unknown): string | null {
    if (kunci === "mode") return typeof nilai === "string" && Object.hasOwn(MODE, nilai) ? null : "Mode bantuan tidak dikenal.";
    if (kunci === "keaktifan") return typeof nilai === "string" && Object.hasOwn(KEAKTIFAN, nilai) ? null : "Tingkat keaktifan tidak dikenal.";
    if (kunci === "belajar") return nilai === "ya" || nilai === "tidak" ? null : "Pilihan belajar hanya ya atau tidak.";
    if (typeof kunci === "string" && /^awal:\/[\w-]*$/.test(kunci)) return cariKeahlian(nilai) ? null : "Keahlian tidak dikenal.";
    return "Preferensi tidak dikenal.";
}

// ---- kuota dan sakelar
export const FITUR = {
    saran: { nama: "Penjelasan saran order Sales", prioritas: 1, bawaan: true },
    asisten: { nama: "Tanya jawab SuPer AI", prioritas: 2, bawaan: false },
    diagnosis: { nama: "Penjelasan pencapaian untuk SPV", prioritas: 3, bawaan: true },
} as const;
export type Fitur = keyof typeof FITUR;
export type Setelan = { total: number; hari: number; mulai: string | null; saldo: { nilai: number; pada: string } | null; batasAkun: number; fitur: Record<Fitur, boolean> };
export const SETELAN_BAWAAN: Setelan = { total: 1_500_000_000, hari: 365, mulai: null, saldo: null, batasAkun: 60, fitur: { saran: FITUR.saran.bawaan, asisten: FITUR.asisten.bawaan, diagnosis: FITUR.diagnosis.bawaan } };
export const TANDA_KUOTA = [70, 85, 95] as const;
/** `terpakai` = token tercatat sejak saldo terakhir diisi, atau sejak paket mulai. Summary Promo memakai paket yang sama tetapi tidak tercatat di sini, jadi saldo dari panel penyedia yang menentukan. */
export function kuota(s: Setelan, terpakai: number) {
    const sisa = Math.max(0, (s.saldo ? s.saldo.nilai : s.total) - terpakai), persen = Math.min(100, Math.round((1 - sisa / s.total) * 1000) / 10);
    return { sisa, persen, tanda: TANDA_KUOTA.filter((t) => persen >= t).at(-1) ?? null };
}
/** Kuota menipis: penjelasan yang paling bisa ditunda berhenti dulu, bantuan kunjungan Sales paling akhir (Q950D). null = boleh. */
export function tahanFitur(s: Setelan, f: Fitur, persen: number): "mati" | "kuota" | null {
    if (!s.fitur[f]) return "mati";
    const batas = { 1: 100, 2: 95, 3: 85 }[FITUR[f].prioritas];
    return persen >= batas ? "kuota" : null;
}
/** Perkiraan habis dari pemakaian rata-rata 14 hari terakhir. null = belum ada pemakaian. */
export const perkiraanHabis = (sisa: number, rataHarian: number, hariIni: string): string | null =>
    rataHarian <= 0 ? null : sisa / rataHarian > 3650 ? "lebih dari 10 tahun" : new Date(Date.parse(hariIni) + Math.floor(sisa / rataHarian) * 86_400_000).toISOString().slice(0, 10);

// ---- bentuk jawaban
export type Penjelasan = { sumber: "ai" | "aturan"; poin: string[] };
export type Jawaban = {
    /** jawab = dari data atau panduan; pilih = pengguna harus memilih; ditolak = di luar izin; tidak_tahu = belum ada data atau panduannya. */
    status: "jawab" | "pilih" | "ditolak" | "tidak_tahu"; keahlian: KodeKeahlian | "panduan" | "menu" | "";
    kalimat: string[]; tabel?: { kolom: string[]; baris: string[][] }; tautan: { label: string; href: string }[];
    /** Dari mana dan per kapan; `per` null = panduan, bukan data. */
    sumber: { nama: string; per: string | null }[]; peringatan: string[]; penjelasan?: Penjelasan; kandidat?: { label: string; tanya: string }[];
    /** Jawaban ini punya bukti yang bisa dijelaskan lewat "kenapa?". */ bisaDijelaskan?: boolean };

// ---- laporan jawaban
export const NILAI = {
    bermanfaat: { label: "Bermanfaat", lapor: false }, sudah_tahu: { label: "Sudah diketahui", lapor: false },
    keliru: { label: "Jawaban keliru", lapor: true }, data_kurang: { label: "Data belum lengkap", lapor: true }, kedaluwarsa: { label: "Aturan sudah berubah", lapor: true }, belum_ada: { label: "Belum ada panduannya", lapor: true },
} as const;
export type Nilai = keyof typeof NILAI;
