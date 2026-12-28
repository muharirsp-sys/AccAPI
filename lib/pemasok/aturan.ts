/*
 * Tujuan: Aturan murni daftar pemasok (owner Q478-Q491): izin, keadaan dan akibatnya pada pembelian baru, kelengkapan pemasok baru, dugaan pemasok yang sama, alur usulan yang diputuskan orang lain,
 *   kenaikan harga di luar kebiasaan, dan ukuran penilaian. Tidak ada yang mengubah Accurate atau rekening pembayaran principal.
 * Caller: lib/rbac, lib/pemasok/*, lib/umum/beli, app/api/pemasok, app/(dashboard)/{pemasok,umum}, db/schema (tipe). Uji: ./aturan.test.ts. Dependensi: tidak ada.
 * Main Functions: normaNama, cariNama, dugaanSama, syaratPemasok, alurUsul, nilaiHarga, tahanBeli, lebihKetat, perluPeriksa, samarRekening. Side Effects: tidak ada.
 */
export const IZIN_PEMASOK = { lihat: "pemasok.lihat", kelola: "pemasok.kelola", sahkan: "pemasok.sahkan" } as const;
export const IZIN_PEMASOK_SEMUA: readonly string[] = Object.values(IZIN_PEMASOK);
export type HakPemasok = { lihat: boolean; kelola: boolean; sahkan: boolean };

export const BENTUK = { badan: "Perusahaan", orang: "Perorangan" } as const;
export type Bentuk = keyof typeof BENTUK;
export const KELOMPOK_PEMASOK = { principal: "Principal", barang: "Barang kantor dan aset", jasa: "Jasa dan perbaikan", sewa: "Sewa dan langganan", ekspedisi: "Ekspedisi", lain: "Lainnya" } as const;
export type KelompokPemasok = keyof typeof KELOMPOK_PEMASOK;

// ---------------------------------------------------------------- keadaan (Q491)
export const STATUS_PEMASOK = { aktif: "Aktif", evaluasi: "Dalam evaluasi", terbatas: "Terbatas", tahan: "Ditahan", mati: "Tidak dipakai" } as const;
export type StatusPemasok = keyof typeof STATUS_PEMASOK;
export const ARTI_STATUS: Record<StatusPemasok, string> = {
    aktif: "Bisa dipilih untuk pembelian baru.", evaluasi: "Masih bisa dipilih, dan penyetuju melihat keterangannya.", terbatas: "Setiap pembelian baru diputuskan penyetuju nilai besar.",
    tahan: "Tidak bisa dipilih untuk pembelian baru sampai masalahnya selesai.", mati: "Tidak dipakai lagi untuk pembelian baru.",
};
/** Hanya pembelian baru yang tertahan. Transaksi yang sudah berjalan tetap diselesaikan dan dibayar. */
export const tahanBeli = (s: StatusPemasok) => s === "tahan" || s === "mati";
const KETAT: readonly StatusPemasok[] = ["aktif", "evaluasi", "terbatas", "mati", "tahan"];
export const lebihKetat = (a: StatusPemasok, b: StatusPemasok) => KETAT.indexOf(a) > KETAT.indexOf(b);
/** Pendaftarannya ditolak dan belum pernah disahkan: dipakai lagi hanya lewat pemeriksaan ulang, bukan dengan mengubah keadaannya. */
export const perluPeriksa = (p: { status: StatusPemasok; sah: unknown }) => p.status === "mati" && !p.sah;

// ---------------------------------------------------------------- pemasok yang sama (Q480)
const HILANG = new Set(["PT", "CV", "UD", "TBK", "PD", "FA", "TOKO", "TK", "GT", "MT"]);
/** Nama tanpa badan usaha, tanda baca, dan jalur GT atau MT: "PT. Contoh Jaya, Tbk (GT)" = "CONTOH JAYA". */
export const normaNama = (n: string) => n.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((x) => x && !HILANG.has(x)).join(" ");
const besar = (n: string) => n.trim().toUpperCase(), rapi = (n: string) => n.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
/** Pemasok yang dimaksud nama ketikan. Nama lengkap lebih dulu, baru nama tanpa badan usaha dan jalurnya. Hasil lebih dari satu harus ditanyakan, tidak dipilihkan: "PT Contoh (GT)" bisa ditahan sementara "PT Contoh (MT)" tidak. */
export function cariNama<T extends { nama: string; nama2: readonly string[] }>(semua: readonly T[], nama: string): T[] {
    for (const [f, lain] of [[besar, false], [besar, true], [rapi, true], [normaNama, true]] as const) {
        const n = f(nama), r = n ? semua.filter((s) => [s.nama, ...(lain ? s.nama2 : [])].some((y) => f(y) === n)) : [];
        if (r.length) return r;
    }
    return [];
}
const angkaSaja = (s: string) => s.replace(/\D/g, "");
export const normaTelepon = (s: string) => angkaSaja(s).replace(/^(62|0)/, "");
export type Ciri = { id: string; nama: string; npwp: string; telepon: string; rekening: readonly string[] };
export type Dugaan = { a: string; b: string; sebab: string[] };
/** Hanya dugaan: penggabungannya tetap diputuskan orang. Nama yang sama persis sesudah badan usahanya dibuang, NPWP, telepon, atau rekening yang sama. */
export function dugaanSama(semua: readonly Ciri[]): Dugaan[] {
    const pasang = new Map<string, Dugaan>(), kelompok = (sebab: string, kunci: (c: Ciri) => readonly string[]) => {
        const m = new Map<string, string[]>();
        for (const c of semua) for (const k of new Set(kunci(c))) if (k) m.set(k, [...m.get(k) ?? [], c.id]);
        // Lebih dari lima pemilik berarti cirinya umum (nomor kantor bersama), bukan tanda pemasok yang sama.
        for (const ids of m.values()) if (ids.length > 1 && ids.length <= 5) for (const [i, x] of ids.entries()) for (const y of ids.slice(i + 1)) {
            const [a, b] = x < y ? [x, y] : [y, x], d = pasang.get(`${a}|${b}`) ?? { a, b, sebab: [] };
            d.sebab.push(sebab); pasang.set(`${a}|${b}`, d);
        }
    };
    kelompok("nama", (c) => [normaNama(c.nama)]);
    kelompok("NPWP", (c) => { const n = angkaSaja(c.npwp); return n.length >= 15 && !/^0+$/.test(n) ? [n] : []; });
    kelompok("nomor telepon", (c) => { const n = normaTelepon(c.telepon); return n.length >= 7 ? [n] : []; });
    kelompok("nomor rekening", (c) => c.rekening.map(angkaSaja).filter((r) => r.length >= 5));
    return [...pasang.values()].sort((x, y) => y.sebab.length - x.sebab.length || x.a.localeCompare(y.a));
}

// ---------------------------------------------------------------- kelengkapan (Q481)
export type Syarat = { nama: string; wajib: boolean };
export function syaratPemasok(kelompok: KelompokPemasok, bentuk: Bentuk): Syarat[] {
    return [
        { nama: bentuk === "badan" ? "NPWP atau NIB perusahaan" : "KTP pemilik usaha", wajib: true }, { nama: "Alamat dan nomor kontak sudah dihubungi", wajib: true },
        { nama: "Nomor rekening atas nama pemasok", wajib: kelompok !== "lain" }, { nama: "Contoh nota atau faktur", wajib: false },
        ...(kelompok === "principal" ? [{ nama: "Surat penunjukan distributor", wajib: true }] : []), ...(kelompok === "sewa" || kelompok === "ekspedisi" ? [{ nama: "Perjanjian atau penawaran tertulis", wajib: true }] : []),
    ];
}
export const syaratKurang = (k: KelompokPemasok, b: Bentuk, ada: readonly string[]) => syaratPemasok(k, b).filter((s) => s.wajib && !ada.includes(s.nama)).map((s) => s.nama);

// ---------------------------------------------------------------- usulan yang diputuskan orang lain (Q480-Q482)
export const JENIS_USUL = { periksa: "Pemasok baru", rekening: "Rekening", gabung: "Penggabungan" } as const;
export type JenisUsul = keyof typeof JENIS_USUL;
export const STATUS_USUL = { menunggu: "Menunggu diperiksa", sah: "Disahkan", ditolak: "Ditolak", batal: "Dibatalkan" } as const;
export type StatusUsul = keyof typeof STATUS_USUL;
export type IsiRekening = { bank: string; nomor: string; atasNama: string; mulai: string; /** Rekening yang diganti; kosong = tambahan. */ gantiId: string; /** Siapa yang dihubungi untuk memastikan, dan lewat apa. */ pastikan: string };
export type IsiGabung = { keId: string; keNama: string };
export type IsiUsul = { periksa?: { kurang: string[] }; rekening?: IsiRekening; gabung?: IsiGabung };
export type LangkahUsul = "sah" | "ditolak" | "batal";
/** null = boleh. Pengusul tidak bisa mengesahkan usulannya sendiri, juga dengan alasan (Q482). Siapa saja yang dianggap pengusul: PIHAK di ./db. */
export function alurUsul(status: StatusUsul, l: LangkahUsul, p: { pengusul: boolean; kelola: boolean; sahkan: boolean }, ket: string): string | null {
    if (status !== "menunggu") return `Usulan ini sudah berstatus ${STATUS_USUL[status].toLowerCase()}. Muat ulang layar.`;
    if (l === "batal") return !p.pengusul && !p.kelola ? "Hanya pengusul atau petugas pemasok yang bisa membatalkan." : ket ? null : "Tulis alasan pembatalannya.";
    if (!p.sahkan) return "Akun Anda belum diberi izin mengesahkan usulan pemasok.";
    if (l === "sah" && p.pengusul) return "Yang Anda ajukan atau ubah sendiri harus diperiksa orang lain.";
    return l === "ditolak" && !ket ? "Tulis alasan menolaknya." : null;
}
/** Empat angka terakhir saja, untuk yang tidak mengurus rekening. */
export const samarRekening = (n: string) => (n.length > 4 ? `•••• ${n.slice(-4)}` : "••••");

// ---------------------------------------------------------------- harga (Q484, Q485)
export const NAIK_PERSEN = 10;
export type TitikHarga = { tanggal: string; harga: number; nomor: string };
export type NilaiHarga = { akhir: TitikHarga; biasa: number | null; naik: number | null; jauh: boolean };
const tengah = (x: readonly number[]) => { const s = [...x].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
/** Harga terakhir dibanding nilai tengah pembelian sebelumnya. Perlu paling sedikit dua pembelian sebelumnya supaya satu promo tidak menjadi pembanding. */
export function nilaiHarga(t: readonly TitikHarga[]): NilaiHarga | null {
    const urut = t.filter((x) => x.harga > 0).sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.nomor.localeCompare(b.nomor)), akhir = urut.at(-1);
    if (!akhir) return null;
    const lalu = urut.filter((x) => x.nomor !== akhir.nomor), biasa = lalu.length >= 2 ? tengah(lalu.map((x) => x.harga)) : null, naik = biasa ? Math.round((akhir.harga / biasa - 1) * 1000) / 10 : null;
    return { akhir, biasa, naik, jauh: naik !== null && naik >= NAIK_PERSEN };
}

// ---------------------------------------------------------------- penilaian (Q488, Q489)
export type Ukuran = { kunci: "waktu" | "jumlah" | "harga" | "rusak"; label: string; baik: number; semua: number; ket: string };
export const persen = (u: Pick<Ukuran, "baik" | "semua">) => (u.semua ? Math.round((u.baik / u.semua) * 100) : null);

/** Rekening yang tercatat di Accurate; hanya dibandingkan dengan yang disahkan di sini. */
export type BankAccurate = { bank: string; nomor: string; atasNama: string };
