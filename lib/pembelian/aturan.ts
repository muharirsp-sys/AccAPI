/*
 * Tujuan: Aturan MURNI pembelian barang dagangan (owner Q98-Q101, Q442-Q467): saran beli, stok pengaman, minimum pesanan, pembagian anggaran, pasangan LPB dengan pesanan,
 *   perbandingan pesanan dengan yang datang dan ditagihkan, serta untung rugi program principal. Jumlah selalu dalam satuan terkecil; harga per satuan terkecil sebelum PPN.
 * Caller: lib/pembelian/*, app/api/pembelian, app/(dashboard)/pembelian, lib/rbac.ts, db/schema.ts (tipe). Uji: ./aturan.test.ts. Dependensi: lib/angka-lokal, lib/form-kontrol/saran-stok (selisihHari), lib/gudang/aturan (pembaca isian).
 * Main Functions: perkiraanHarian, usulPengaman, aturanUntuk, hitungSaran, stokBerlebih, bedaSaran, penuhiMinimum, bagiAnggaran, alokasikan, nilaiPesanan, hitungProgram, uraiPesanan, uraiKonfirmasi, uraiAturanBeli, uraiTempelan.
 * Side Effects: tidak ada.
 */
import { parseLocaleNumber } from "../angka-lokal";
import { selisihHari } from "../form-kontrol/saran-stok";
import { bulat, id, jumlah, tanggal, teks, type Tone } from "../gudang/aturan";

export const IZIN_BELI = { lihat: "pembelian.lihat", catat: "pembelian.catat", atur: "pembelian.atur", harga: "pembelian.harga" } as const;
export const IZIN_BELI_SEMUA: readonly string[] = Object.values(IZIN_BELI);

/**
 * Sasaran stok = `kebutuhan` (jarak antar pesanan, Q444) + lama kirim (`kirim` bila belum diketahui) + stok pengaman (`pengaman` sampai usulannya disahkan, Q446). Diuji terhadap penjualan nyata Sep-Des 2026
 * dan 23 formulir PO Desember: tanpa lama kirim barang sering habis sebelum kiriman berikutnya datang; dengan ini stoknya lebih sedikit daripada pengali bulan di formulir untuk pemenuhan yang sama.
 * `lebih` = stok sesudah dibeli cukup lebih lama dari ini (sama dengan batas menumpuk di Gudang). `berlebih` dan `sisaRetur` = batas stok berlebih dan yang disisakan, seperti saran retur di formulir PO (4 dan 3 bulan). `po` = PO Accurate yang belum selesai lebih tua dari ini tidak lagi dianggap dalam perjalanan. `riwayatPesanan` = pesanan yang sudah ditutup tampil selama ini. */
export const BAWAAN = { kebutuhan: 30, kirim: 21, pengaman: 15, pengamanMaks: 45, lebih: 180, berlebih: 120, sisaRetur: 90, po: 45, riwayatDatang: 3, hargaBeda: 0.005, riwayatPesanan: 180 } as const;
export const MAKS_BARIS = 1000;

export const SUMBER = { portal: "Portal principal", aplikasi: "Aplikasi principal", email: "Email", excel: "Excel", wa: "WhatsApp", lain: "Cara lain" } as const;
export type Sumber = keyof typeof SUMBER;
/** Sebab jumlah yang dipesan berbeda dari saran, menurut yang biasa ditulis di kolom KET formulir PO. */
export const ALASAN_BEDA = {
    toko: "Permintaan sales atau toko", nka: "Pesanan atau promo NKA", penuh: "Menjaga pemenuhan order (SL)", musim: "Musim ramai", baru: "Barang baru", program: "Program principal", principal: "Permintaan atau target principal",
    jatah: "Jumlah dibatasi principal", muatan: "Minimum, kelipatan, atau muatan", anggaran: "Anggaran terbatas", ganti: "Ganti kode atau akan dihentikan", cukup: "Stok dinilai masih cukup", lain: "Sebab lain, ditulis di catatan",
} as const;
export type AlasanBeda = keyof typeof ALASAN_BEDA;
/** Baris dari saran beli yang jumlahnya diubah orang; barang yang ditambahkan sendiri tidak punya saran. */
export const bedaSaran = (saran: number | null, dipesan: number | null) => saran !== null && dipesan !== null && saran !== dipesan;
export type StatusPesanan = "dipesan" | "dikonfirmasi" | "selesai" | "batal";
export type Keadaan = "menunggu" | "dikonfirmasi" | "sebagian" | "lengkap" | /** Semua sisanya dibatalkan atau tidak disanggupi, dan belum pernah ada yang datang. */ "nihil" | "ditutup" | "batal";
export const KEADAAN: Record<Keadaan, { label: string; tone: Tone }> = {
    menunggu: { label: "Menunggu konfirmasi", tone: "warn" }, dikonfirmasi: { label: "Dikonfirmasi, belum datang", tone: "info" }, sebagian: { label: "Datang sebagian", tone: "warn" },
    lengkap: { label: "Sudah datang semua", tone: "pos" }, nihil: { label: "Tidak ada yang dikirim", tone: "warn" }, ditutup: { label: "Ditutup", tone: "neu" }, batal: { label: "Batal", tone: "neu" },
};
/** Masih ada yang ditunggu. */
export const masihDitunggu = (k: Keadaan) => k === "menunggu" || k === "dikonfirmasi" || k === "sebagian";

// ---- perkiraan penjualan
/** Penjualan 90 hari terakhir: `kuadrat` = jumlah kuadrat penjualan harian, untuk mengukur naik turunnya. */
export type Riwayat = { laku: number; laku30: number; kuadrat: number; hari: number };
/** Tengah-tengah rata-rata 90 dan 30 hari. Diuji terhadap penjualan nyata Sep-Des 2026: untuk stok yang sama, pemenuhannya lebih baik daripada rata-rata 6 bulan, tetapi per barang masih meleset sekitar 40%. */
export const perkiraanHarian = (r: Pick<Riwayat, "laku" | "laku30"> | undefined) => (r ? Math.max(0, (r.laku / 90 + r.laku30 / 30) / 2) : 0);
/** Hari pengaman menurut naik turunnya penjualan selama `hari` (jarak antar pesanan ditambah lama kirim), supaya hampir selalu cukup sampai kiriman berikutnya (Q446). null = penjualannya terlalu jarang untuk dihitung. */
export function usulPengaman(r: Riwayat | undefined, hari: number): number | null {
    if (!r || r.hari < 10 || r.laku <= 0) return null;
    const rata = r.laku / 90, naikTurun = Math.sqrt(Math.max(0, r.kuadrat / 90 - rata * rata));
    return Math.min(BAWAAN.pengamanMaks, Math.ceil(1.65 * naikTurun * Math.sqrt(hari) / rata));
}
export function tengah(x: readonly number[]): number | null {
    if (!x.length) return null;
    const u = [...x].sort((a, b) => a - b), n = u.length >> 1;
    return u.length % 2 ? u[n] : (u[n - 1] + u[n]) / 2;
}

// ---- aturan
export type JenisAturan = "divisi" | "pemasok" | "barang";
export type AturanBeli = { jenis: JenisAturan; kode: string; kebutuhanHari: number | null; pengamanHari: number | null; kirimHari: number | null; minimum: number | null; kelipatan: number | null; minimumNilai: number | null; berhenti: boolean; alasan: string; bandingItemNo: string | null; bandingPersen: number | null };
export type AturanBerlaku = Omit<AturanBeli, "jenis" | "kode">;
/** Barang menang atas pemasok, pemasok atas divisi, per isian. */
export function aturanUntuk(semua: ReadonlyMap<string, AturanBeli>, divisi: string, pemasok: string, itemNo: string): AturanBerlaku {
    const u = [semua.get(`barang|${itemNo}`), semua.get(`pemasok|${pemasok}`), semua.get(`divisi|${divisi}`)], b = u[0];
    const isi = <K extends "kebutuhanHari" | "pengamanHari" | "kirimHari" | "minimumNilai">(k: K) => u.find((x) => x && x[k] !== null)?.[k] ?? null;
    return { kebutuhanHari: isi("kebutuhanHari"), pengamanHari: isi("pengamanHari"), kirimHari: isi("kirimHari"), minimumNilai: isi("minimumNilai"), minimum: b?.minimum ?? null, kelipatan: b?.kelipatan ?? null,
        berhenti: b?.berhenti ?? false, alasan: b?.alasan ?? "", bandingItemNo: b?.bandingItemNo ?? null, bandingPersen: b?.bandingPersen ?? null };
}

// ---- saran beli
export type BahanSaran = { /** null = stok belum terbaca. */ stok: number | null; /** Ditahan, bermasalah, atau lewat tanggal. */ ditahan: number; /** Order pelanggan yang belum difakturkan. */ dipesan: number; perjalanan: number; perHari: number; kebutuhanHari: number; pengamanHari: number; minimum: number | null; kelipatan: number; berhenti: boolean };
export type HasilSaran = { layak: number; kebutuhan: number; saran: number; /** Hari sampai stok layak jual habis; null = tidak ada penjualan. */ habisHari: number | null; /** Hari yang tertutup pesanan terkecilnya, bila itu lebih dari BAWAAN.lebih: tidak disarankan, orang yang memutuskan. */ jarang: number | null };
export const kelipatanAtas = (n: number, kelipatan: number) => bulat(Math.ceil(bulat(n / kelipatan)) * kelipatan);
/**
 * Order pelanggan tidak ditambahkan ke perkiraan penjualan karena akan menjadi penjualan itu sendiri (Q445); bila ordernya lebih besar, ordernya yang dipakai.
 * Stok minus dianggap nol: itu catatan yang perlu dibetulkan, bukan kebutuhan beli.
 */
export function hitungSaran(b: BahanSaran): HasilSaran {
    const layak = Math.max(0, bulat((b.stok ?? 0) - b.ditahan)), kebutuhan = bulat(Math.max(b.perHari * b.kebutuhanHari, b.dipesan) + b.perHari * b.pengamanHari), kurang = bulat(kebutuhan - layak - b.perjalanan);
    const saran = b.stok === null || b.berhenti || kurang <= 0 ? 0 : kelipatanAtas(Math.max(kurang, b.minimum ?? 0), b.kelipatan);
    // Barang yang hampir tidak laku: satu karton pun cukup bertahun-tahun. Order pelanggan yang kurang tetap dibelikan.
    const cukup = saran > 0 && b.dipesan <= layak + b.perjalanan ? cukupHari(layak + b.perjalanan + saran, b.perHari) : null, jarang = cukup !== null && cukup > BAWAAN.lebih ? cukup : null;
    return { layak, kebutuhan, saran: jarang === null ? saran : 0, habisHari: cukupHari(layak, b.perHari), jarang };
}
/** Stok yang bisa ditawarkan untuk retur, tukar, atau program principal: di atas BAWAAN.sisaRetur hari, bila stok dan yang dalam perjalanan cukup lebih dari BAWAAN.berlebih hari. Barang yang sasarannya sendiri panjang tidak pernah dianggap berlebih di bawah sasarannya. */
export function stokBerlebih(layak: number, perjalanan: number, perHari: number, sasaranHari: number, kelipatan: number): number {
    const punya = layak + perjalanan;
    if (!(perHari > 0) || punya <= perHari * Math.max(BAWAAN.berlebih, sasaranHari)) return 0;
    return bulat(Math.floor(bulat(Math.min(layak, punya - perHari * Math.max(BAWAAN.sisaRetur, sasaranHari)) / kelipatan)) * kelipatan);
}
/** Hari yang tertutup oleh `n` barang; null = tidak ada penjualan. */
export const cukupHari = (n: number, perHari: number) => (perHari > 0 ? Math.floor(n / perHari + 1e-9) : null);

export type BarisPilih = { itemNo: string; jumlah: number; kelipatan: number; harga: number | null; perHari: number; /** Stok layak jual ditambah yang dalam perjalanan. */ punya: number; kurangOrder: boolean; margin: number | null };
const nilai = (b: readonly { jumlah: number; harga: number | null }[]) => b.reduce((n, x) => n + x.jumlah * (x.harga ?? 0), 0);
/** Menambah barang yang paling cepat habis sampai nilai minimum pesanan tercapai (Q449). null = tidak tercapai tanpa membuat stok cukup lebih dari BAWAAN.lebih hari. */
export function penuhiMinimum(baris: readonly BarisPilih[], minimum: number): Map<string, number> | null {
    const isi = baris.map((b) => ({ ...b }));
    let total = nilai(isi);
    while (total < minimum) {
        let pilih: BarisPilih | null = null, hari = Infinity;
        for (const b of isi) {
            const h = b.perHari > 0 && b.harga ? (b.punya + b.jumlah + b.kelipatan) / b.perHari : Infinity;
            if (h <= BAWAAN.lebih && h < hari) { pilih = b; hari = h; }
        }
        if (!pilih) return null;
        pilih.jumlah = bulat(pilih.jumlah + pilih.kelipatan);
        total += pilih.kelipatan * pilih.harga!;
    }
    return new Map(isi.map((b) => [b.itemNo, b.jumlah]));
}
export type CaraAnggaran = "kosong" | "margin";
/** Anggaran tidak cukup untuk semua saran (Q453): order pelanggan yang kurang lebih dulu, lalu yang paling cepat habis atau yang marginnya terbesar. Barang tanpa harga tidak bisa dinilai, jadi tidak ikut. */
export function bagiAnggaran(baris: readonly BarisPilih[], anggaran: number, cara: CaraAnggaran): Map<string, number> {
    const habis = (b: BarisPilih) => (b.perHari > 0 ? b.punya / b.perHari : Infinity), hasil = new Map(baris.map((b) => [b.itemNo, 0]));
    let sisa = anggaran;
    for (const b of baris.filter((x) => x.jumlah > 0 && x.harga).sort((x, y) => Number(y.kurangOrder) - Number(x.kurangOrder) || (cara === "margin" ? (y.margin ?? -1) - (x.margin ?? -1) : 0) || habis(x) - habis(y) || x.itemNo.localeCompare(y.itemNo))) {
        const n = Math.min(b.jumlah, bulat(Math.floor(sisa / (b.kelipatan * b.harga!) + 1e-9) * b.kelipatan));
        if (n > 0) { hasil.set(b.itemNo, n); sisa -= n * b.harga!; }
    }
    return hasil;
}

// ---- pesanan dan LPB
export type BarisPesan = { baris: number; /** Kode Accurate yang dipesan; null = belum ada di Accurate. */ itemNo: string | null; ganti: string | null; dipesan: number; dikonfirmasi: number | null; dibatalkan: number; harga: number | null };
export type PesananIni = { id: string; nomor: string; tanggal: string; janji: string | null; status: StatusPesanan; /** Tanggal ditutup. */ tutup: string | null; baris: readonly BarisPesan[] };
export type BarisLpbBeli = { lpbId: number; nomor: string; tanggal: string; itemNo: string; nama: string; jumlah: number; harga: number | null };
/** Yang masih diharapkan datang dari satu baris, sebelum dikurangi yang sudah datang. */
export const harapan = (b: Pick<BarisPesan, "dipesan" | "dikonfirmasi" | "dibatalkan">) => Math.max(0, bulat((b.dikonfirmasi ?? b.dipesan) - b.dibatalkan));
export type Pasangan = { /** Kunci `pesanan|baris`. */ baris: Map<string, BarisLpbBeli[]>; /** Datang di LPB yang sama tetapi tidak ada di pesanannya. Kunci = pesanan. */ lain: Map<string, BarisLpbBeli[]>; /** LPB yang tidak terpasang ke pesanan mana pun. */ lepas: BarisLpbBeli[] };
/**
 * LPB dipasangkan ke pesanan terlama yang masih menunggu barang itu; satu LPB boleh mengisi beberapa pesanan dan sebaliknya (Q459). Kelebihannya menempel di pesanan yang
 * terakhir diisinya. Barang bonus (harga nol) mengisi paling akhir. LPB sebelum pesanannya, atau sesudah pesanannya ditutup, tidak ikut. `tetap` = ditentukan orang (null = bukan dari pesanan mana pun).
 */
export function alokasikan(pesanan: readonly PesananIni[], lpb: readonly BarisLpbBeli[], tetap: ReadonlyMap<number, string | null>): Pasangan {
    const urut = pesanan.filter((p) => p.status !== "batal").sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.nomor.localeCompare(b.nomor));
    const slot = urut.flatMap((p) => p.baris.map((b) => ({ p, b, kunci: `${p.id}|${b.baris}`, sisa: harapan(b) }))), hasil: Pasangan = { baris: new Map(), lain: new Map(), lepas: [] };
    const taruh = (peta: Map<string, BarisLpbBeli[]>, kunci: string, l: BarisLpbBeli) => { const ada = peta.get(kunci); if (ada) ada.push(l); else peta.set(kunci, [l]); };
    const perLpb = new Map<number, Set<string>>(), letak = new Map<string, string>(), tanpa: BarisLpbBeli[] = [];
    for (const l of [...lpb].filter((x) => x.jumlah > 0).sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.lpbId - b.lpbId || Number(a.harga === 0) - Number(b.harga === 0))) {
        const ditentukan = tetap.get(l.lpbId), cocok = ditentukan === null ? [] : slot.filter((s) => (s.b.itemNo === l.itemNo || s.b.ganti === l.itemNo) && (ditentukan !== undefined ? s.p.id === ditentukan : s.p.tanggal <= l.tanggal && (s.p.tutup === null || l.tanggal <= s.p.tutup)));
        let n = l.jumlah, akhir: (typeof slot)[number] | null = null;
        const isi: [(typeof slot)[number], number][] = [];
        for (const s of cocok) {
            if (n <= 0) break;
            const ambil = Math.min(s.sisa, n);
            if (ambil <= 0) continue;
            s.sisa = bulat(s.sisa - ambil); n = bulat(n - ambil); isi.push([s, ambil]); akhir = s;
        }
        // Ditentukan orang: kelebihannya tetap milik pesanan itu walau barisnya sudah penuh.
        akhir ??= ditentukan !== undefined && cocok.length ? cocok[cocok.length - 1] : null;
        if (!akhir) { tanpa.push(l); continue; }
        if (n > 0) { const t = isi.find(([s]) => s === akhir); if (t) t[1] = bulat(t[1] + n); else isi.push([akhir, n]); }
        for (const [s, j] of isi) { taruh(hasil.baris, s.kunci, { ...l, jumlah: j }); letak.set(`${l.lpbId}|${l.itemNo}`, s.kunci); perLpb.set(l.lpbId, (perLpb.get(l.lpbId) ?? new Set()).add(s.p.id)); }
    }
    for (const l of tanpa) {
        // Baris lain dari barang yang sama di LPB yang sama (biasanya bonus): kelebihan di pesanan itu juga.
        const sama = letak.get(`${l.lpbId}|${l.itemNo}`);
        if (sama) { taruh(hasil.baris, sama, l); continue; }
        const ditentukan = tetap.get(l.lpbId), milik = ditentukan ? [ditentukan] : [...perLpb.get(l.lpbId) ?? []];
        // Satu LPB untuk beberapa pesanan: barang yang tidak dipesan ditampilkan di yang pertama saja, supaya tidak terhitung dua kali.
        if (milik.length && ditentukan !== null) taruh(hasil.lain, milik[0], l); else hasil.lepas.push(l);
    }
    return hasil;
}

export type JenisSelisih = "lebih" | "harga" | "lain" | "gudang";
export const SELISIH: Record<JenisSelisih, { label: string; pihak: string }> = {
    lebih: { label: "Datang lebih banyak daripada yang disepakati", pihak: "Pembelian dan principal" }, harga: { label: "Harga LPB lebih tinggi daripada harga pesanan", pihak: "Pembelian dan Finance" },
    lain: { label: "Datang tetapi tidak dipesan", pihak: "Pembelian dan Gudang" }, gudang: { label: "Hitungan gudang berbeda dengan LPB", pihak: "Pembelian dan Gudang" },
};
export type NilaiBaris = { baris: number; harap: number; diterima: number; sisa: number; /** Yang ditagih melebihi kesepakatan; bonus tidak dihitung kelebihan. */ lebih: number; bonus: number; /** Harga LPB rata-rata, tanpa barang bonus; null = belum ada atau belum terbaca. */ hargaLpb: number | null; hargaNaik: boolean };
export type NilaiPesanan = { keadaan: Keadaan; telat: number; baris: NilaiBaris[]; selisih: JenisSelisih[] };
/** Yang masih perlu diselesaikan orang; pesanan yang sudah ditutup beralasan tidak ditanyakan lagi. */
export const selisihTerbuka = (n: Pick<NilaiPesanan, "keadaan" | "selisih">): JenisSelisih[] => (n.keadaan === "ditutup" || n.keadaan === "batal" ? [] : n.selisih);
/** Pesanan yang menunggu dikerjakan orang. */
export const perluTindakan = (r: Pick<NilaiPesanan, "keadaan" | "telat" | "selisih">) => r.telat > 0 || selisihTerbuka(r).length > 0 || r.keadaan === "menunggu" || r.keadaan === "nihil";
export const hargaRata = (l: readonly Pick<BarisLpbBeli, "jumlah" | "harga">[]) => { const x = l.filter((y) => (y.harga ?? 0) > 0), n = x.reduce((t, y) => t + y.jumlah, 0); return n > 0 ? bulat(x.reduce((t, y) => t + y.jumlah * y.harga!, 0) / n) : null; };
/** `gudangBeda` = ada barang datang dari LPB pesanan ini yang hitungannya berbeda dan belum diselesaikan. */
export function nilaiPesanan(p: PesananIni, pasangan: Pasangan, gudangBeda: boolean, hariIni: string): NilaiPesanan {
    const baris = p.baris.map((b): NilaiBaris => {
        const l = pasangan.baris.get(`${p.id}|${b.baris}`) ?? [], harap = harapan(b), diterima = bulat(l.reduce((n, x) => n + x.jumlah, 0)), bonus = bulat(l.reduce((n, x) => n + (x.harga === 0 ? x.jumlah : 0), 0)), hargaLpb = hargaRata(l);
        return { baris: b.baris, harap, diterima, sisa: p.status === "selesai" || p.status === "batal" ? 0 : Math.max(0, bulat(harap - diterima)), lebih: Math.max(0, bulat(diterima - bonus - harap)), bonus, hargaLpb, hargaNaik: b.harga !== null && b.harga > 0 && hargaLpb !== null && hargaLpb > b.harga * (1 + BAWAAN.hargaBeda) };
    });
    const ada = baris.some((b) => b.diterima > 0), habis = baris.every((b) => b.sisa === 0);
    const keadaan: Keadaan = p.status === "batal" ? "batal" : p.status === "selesai" ? "ditutup" : habis ? (ada ? "lengkap" : "nihil") : ada ? "sebagian" : p.status === "dikonfirmasi" ? "dikonfirmasi" : "menunggu";
    const selisih: JenisSelisih[] = [];
    if (baris.some((b) => b.lebih > 0)) selisih.push("lebih");
    if (baris.some((b) => b.hargaNaik)) selisih.push("harga");
    if (pasangan.lain.has(p.id)) selisih.push("lain");
    if (gudangBeda) selisih.push("gudang");
    return { keadaan, telat: masihDitunggu(keadaan) && p.janji && p.janji < hariIni ? selisihHari(p.janji, hariIni) : 0, baris, selisih };
}

// ---- PO Accurate yang belum selesai
export type BarisPo = { itemNo: string; nama: string; jumlah: number; sisa: number };
export type KelompokPo = "baru" | "sebagian" | "lama";
export const KELOMPOK_PO: Record<KelompokPo, { label: string; tone: Tone; ket: string }> = {
    baru: { label: "Masih ditunggu", tone: "info", ket: `Dibuat paling lama ${BAWAAN.po} hari lalu, jadi dihitung dalam perjalanan.` }, sebagian: { label: "Sisa pengiriman lama", tone: "warn", ket: "Sebagian sudah datang. Tanyakan sisanya ke principal, atau tutup di Accurate." },
    lama: { label: "Perlu ditutup", tone: "neg", ket: "Tidak pernah diterima. Tutup atau hapus di Accurate bila memang tidak jadi." },
};
/** Menurut sisa barangnya, bukan nama status Accurate: di sana WAITING berarti sebagian sudah diterima dan ONPROCESS belum sama sekali. */
export const kelompokPo = (barang: readonly Pick<BarisPo, "jumlah" | "sisa">[], tanggalPo: string, hariIni: string): KelompokPo => (selisihHari(tanggalPo, hariIni) <= BAWAAN.po ? "baru" : barang.some((b) => b.sisa < b.jumlah) ? "sebagian" : "lama");

// ---- program principal
export type Program = { normal: number; hargaNormal: number; program: number; hargaProgram: number; perHari: number; punya: number; bungaPersen: number };
export type HasilProgram = { totalNormal: number; totalProgram: number; tambahanModal: number; umurNormal: number | null; umurProgram: number | null; hemat: number; biayaModal: number | null; untung: number | null; berlebih: boolean };
/** Q450. Biaya modal = tambahan uang yang tertahan selama barang tambahannya belum habis: rata-rata umur stok kedua pilihan. null = barang tanpa penjualan, umurnya tidak bisa diperkirakan. */
export function hitungProgram(p: Program): HasilProgram {
    const totalNormal = p.normal * p.hargaNormal, totalProgram = p.program * p.hargaProgram, tambahanModal = totalProgram - totalNormal, umur = (n: number) => cukupHari(p.punya + n, p.perHari), [umurNormal, umurProgram] = [umur(p.normal), umur(p.program)];
    const hemat = p.program * (p.hargaNormal - p.hargaProgram), biayaModal = umurNormal === null || umurProgram === null ? null : Math.max(0, tambahanModal) * (p.bungaPersen / 100) * ((umurNormal + umurProgram) / 2) / 365;
    return { totalNormal, totalProgram, tambahanModal, umurNormal, umurProgram, hemat, biayaModal, untung: biayaModal === null ? null : hemat - biayaModal, berlebih: umurProgram === null || umurProgram > BAWAAN.lebih };
}

// ---- isian
type Obj = Record<string, unknown>;
export type IsianBaris = { itemNo: string | null; sementaraId: number | null; dipesan: number; saran: number | null; alasan: AlasanBeda | ""; harga: number | null };
export type IsianPesanan = { id: string; divisi: string; pemasok: string; sumber: Sumber; nomorLuar: string; tanggal: string; janji: string | null; catatan: string; baris: IsianBaris[] };
const harga = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 1e9 ? bulat(v) : null);
export function uraiPesanan(v: unknown, hariIni: string): { isi: IsianPesanan } | { error: string } {
    const x = (v ?? {}) as Obj, baris = Array.isArray(x.baris) ? x.baris as Obj[] : [], sumber = teks(x.sumber) as Sumber, janji = tanggal(x.janji);
    const isi: IsianPesanan = { id: id(x.id), divisi: teks(x.divisi, 80).toUpperCase(), pemasok: teks(x.pemasok, 120), sumber, nomorLuar: teks(x.nomorLuar, 80), tanggal: tanggal(x.tanggal), janji: janji || null, catatan: teks(x.catatan), baris: [] };
    if (!isi.id) return { error: "Isian tidak terbaca. Muat ulang layar." };
    if (!isi.divisi) return { error: "Pilih divisinya." };
    if (!isi.pemasok) return { error: "Pilih pemasoknya." };
    if (!Object.hasOwn(SUMBER, sumber)) return { error: "Pilih cara pesanan ini dikirim ke principal." };
    if (!isi.tanggal || isi.tanggal > hariIni || selisihHari(isi.tanggal, hariIni) > 60) return { error: "Tanggal pesan harus dalam 60 hari terakhir." };
    if (teks(x.janji) && !janji) return { error: "Tanggal janji datang tidak benar." };
    if (janji && janji < isi.tanggal) return { error: "Tanggal janji datang tidak boleh sebelum tanggal pesan." };
    if (!baris.length || baris.length > MAKS_BARIS) return { error: baris.length ? `Paling banyak ${MAKS_BARIS} barang dalam satu pesanan.` : "Isi barang yang dipesan." };
    const ada = new Set<string>();
    for (const [i, b] of baris.entries()) {
        const itemNo = teks(b?.itemNo, 60) || null, s = Number(b?.sementaraId), sementaraId = !itemNo && Number.isSafeInteger(s) && s > 0 ? s : null, dipesan = jumlah(b?.dipesan), kunci = itemNo ?? `#${sementaraId}`;
        if (!itemNo && !sementaraId) return { error: `Baris ${i + 1}: pilih barangnya.` };
        if (!dipesan) return { error: `Baris ${i + 1}: isi jumlah yang dipesan.` };
        if (ada.has(kunci)) return { error: `Baris ${i + 1}: barang ini sudah ada di baris lain.` };
        const saran = jumlah(b?.saran), alasan = teks(b?.alasan) as AlasanBeda, beda = bedaSaran(saran, dipesan);
        if (beda && !Object.hasOwn(ALASAN_BEDA, alasan)) return { error: `Baris ${i + 1}: pilih alasan jumlahnya berbeda dari saran.` };
        ada.add(kunci);
        isi.baris.push({ itemNo, sementaraId, dipesan, saran, alasan: beda ? alasan : "", harga: harga(b?.harga) });
    }
    return { isi };
}
export type IsianKonfirmasi = { janji: string | null; nomorLuar: string; baris: { baris: number; dikonfirmasi: number; ganti: string | null }[] };
export function uraiKonfirmasi(v: Obj): { isi: IsianKonfirmasi } | { error: string } {
    const baris = Array.isArray(v.baris) ? v.baris as Obj[] : [], janji = tanggal(v.janji), isi: IsianKonfirmasi = { janji: janji || null, nomorLuar: teks(v.nomorLuar, 80), baris: [] };
    if (teks(v.janji) && !janji) return { error: "Tanggal janji datang tidak benar." };
    for (const b of baris) {
        const n = jumlah(b?.dikonfirmasi), no = Number(b?.baris);
        if (n === null || !Number.isInteger(no) || no < 1) return { error: "Isi jumlah yang disanggupi principal. Tulis 0 bila tidak dikirim." };
        isi.baris.push({ baris: no, dikonfirmasi: n, ganti: teks(b?.ganti, 60) || null });
    }
    return isi.baris.length ? { isi } : { error: "Tidak ada barang yang dikonfirmasi." };
}

const angka = (v: unknown, min: number, maks: number) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= maks ? Number(v) : NaN);
export function uraiAturanBeli(v: unknown): { isi: AturanBeli } | { error: string } {
    const x = (v ?? {}) as Obj, jenis = teks(x.jenis) as JenisAturan, barang = jenis === "barang", kosong = <T,>(n: T) => (barang ? n : null);
    const isi: AturanBeli = { jenis, kode: teks(x.kode, 120), kebutuhanHari: angka(x.kebutuhanHari, 1, 365), pengamanHari: angka(x.pengamanHari, 0, 180), kirimHari: angka(x.kirimHari, 0, 180), minimum: kosong(angka(x.minimum, 0.0001, 1e7)), kelipatan: kosong(angka(x.kelipatan, 0.0001, 1e7)),
        minimumNilai: barang ? null : angka(x.minimumNilai, 1, 1e12), berhenti: barang && x.berhenti === true, alasan: teks(x.alasan, 200), bandingItemNo: kosong(teks(x.bandingItemNo, 60) || null), bandingPersen: kosong(angka(x.bandingPersen, 1, 300)) };
    if (!["divisi", "pemasok", "barang"].includes(jenis) || !isi.kode) return { error: "Pilih divisi, pemasok, atau barangnya." };
    if ([isi.kebutuhanHari, isi.pengamanHari, isi.kirimHari, isi.bandingPersen].some((n) => n !== null && !Number.isInteger(n))) return { error: "Hari dan persen harus angka bulat. Kebutuhan 1 sampai 365 hari, pengaman dan lama kirim 0 sampai 180 hari, pembanding 1 sampai 300 persen." };
    if ([isi.minimum, isi.kelipatan, isi.minimumNilai].some((n) => Number.isNaN(n))) return { error: "Minimum dan kelipatan harus angka lebih dari nol." };
    if (isi.berhenti && isi.alasan.length < 5) return { error: "Tulis alasan barang ini tidak dibeli lagi, minimal 5 huruf." };
    if (isi.bandingItemNo === isi.kode) return { error: "Barang pembanding harus barang lain." };
    if (isi.bandingItemNo && isi.bandingPersen === null) return { error: "Isi berapa persen dari penjualan barang pembandingnya." };
    if (!isi.bandingItemNo) isi.bandingPersen = null;
    if (!isi.berhenti) isi.alasan = "";
    return { isi };
}

export type BarisTempel = { kode: string; jumlah: number; satuan: string };
/** Tempelan dari Excel: kode, lalu (nama), jumlah, dan satuan; "10 KRT" dalam satu kotak juga dikenal. Kolom angka lain (harga, nilai) tidak ditebak: jumlahnya harus satu-satunya angka yang bersatuan, atau satu-satunya angka di baris itu. */
export function uraiTempelan(isi: string): { baris: BarisTempel[]; gagal: string[] } {
    const baris: BarisTempel[] = [], gagal: string[] = [];
    for (const l of isi.split(/\r?\n/)) {
        const k = l.split(/\t|;/).map((x) => x.replace(/\s+/g, " ").trim());
        if (k.every((x) => !x)) continue;
        const angka = k.flatMap((x, i) => { const y = i > 0 && /\d/.test(x) ? /^([\d.,]+) ?([a-z]*)$/i.exec(x) : null; return y ? [{ i, y, satuan: y[2] || (/^[a-z]+$/i.test(k[i + 1] ?? "") ? k[i + 1] : "") }] : []; }), bersatuan = angka.filter((x) => x.satuan), pas = bersatuan.length ? bersatuan : angka, m = pas.length === 1 ? pas[0].y : null;
        const n = m ? (/^\d+,\d+$/.test(m[1]) ? Number(m[1].replace(",", ".")) : parseLocaleNumber(m[1])) : NaN, satuan = m ? pas[0].satuan.toUpperCase() : "";
        if (!k[0] || !(n > 0)) { gagal.push(l.trim().slice(0, 80)); continue; }
        baris.push({ kode: k[0], jumlah: n, satuan });
    }
    return { baris, gagal };
}
