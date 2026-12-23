/*
 * Tujuan: Aturan MURNI peluang jual antarprincipal (owner 22 Des 2026; Q1157–Q1161): toko yang rutin membeli dari principal lain tetapi belum pernah atau
 *   berhenti membeli principal ini. Kalimatnya tidak memuat nama, nominal, faktur, harga, atau piutang principal lain.
 * Caller: ./peluang-db.ts, tabs/TabPeluang.tsx. Uji: ./peluang.test.ts. Dependensi: tidak ada. Main Functions: skorPeluang, susunPeluang, kalimatPeluang.
 * Side Effects: tidak ada.
 *
 * Bobot Q1160: kategori kebutuhan 25, pola pembelian 20, toko sejenis 15, kapasitas 15, stok gudang 10, program 10, waktu 5. Faktor tanpa data dikeluarkan
 * dan sisanya dinormalkan; kategori kebutuhan baru dihitung untuk principal yang hubungan produknya sudah disahkan BD di Pusat Barang.
 */
export const BOBOT = { kategori: 25, pola: 20, sejenis: 15, kapasitas: 15, stok: 10, program: 10, waktu: 5 } as const;
export type Faktor = Record<keyof typeof BOBOT, number | null>;
export type JenisPeluang = "belum_pernah" | "berhenti";
export const STATUS_PELUANG = { menunggu_bd: "Menunggu BD", diteruskan: "Untuk ditawarkan", ditawarkan: "Sudah ditawarkan", berhasil: "Berhasil", ditolak: "Toko menolak", dibuang: "Dibuang BD" } as const;
export type StatusPeluang = keyof typeof STATUS_PELUANG;

/** Satu pelanggan aktif satu cabang; `toko` = kode dasar yang namanya sama di semua cabang. hari90/dpp90 = 90 hari terakhir. */
export type BarisToko = { toko: string; nama: string; kategori: string; principle: string; customerNo: string; hari90: number; dpp90: number; terakhir: string | null; sales: string | null };
export type BahanPrincipal = { stok: number | null; program: boolean; barang: { kode: string; nama: string }[] };
export type Peluang = { kodeToko: string; custName: string; principle: string; customerNo: string; salesCode: string | null; skor: number; jenis: JenisPeluang; terakhir: string | null; faktor: Faktor; sejenis: number; barang: { kode: string; nama: string }[] };

export function skorPeluang(f: Faktor): number {
    const ada = (Object.keys(BOBOT) as (keyof Faktor)[]).filter((k) => f[k] !== null), total = ada.reduce((n, k) => n + BOBOT[k], 0);
    return total === 0 ? 0 : Math.round(ada.reduce((n, k) => n + BOBOT[k] * Math.min(100, Math.max(0, f[k]!)), 0) / total);
}

export const MAKS_PER_TOKO = 2, MAKS_PER_SALES = 10, MAKS_TANPA_PEMILIK = 30;
/** Di bawah ini peluangnya terlalu lemah untuk memakan waktu kunjungan. */
const MIN_SKOR = 40;
/** Principal dianggap cocok untuk kategori toko itu bila sudah dibeli sedikitnya 5 toko dan 5% toko sejenis. */
const MIN_TOKO = 5, MIN_BAGIAN = 0.05;
const induk = (p: string) => p.replace(/\s*-\s*MT$/i, "");

export function susunPeluang(baris: readonly BarisToko[], bahan: (principle: string, kategori: string) => BahanPrincipal, lewati: ReadonlySet<string> = new Set(),
    sudah: readonly { toko: string; principle: string; sales: string | null }[] = [], kecocokan: (toko: string, principle: string) => number | null = () => null): Peluang[] {
    const per = new Map<string, BarisToko[]>();
    for (const b of baris) { const a = per.get(b.toko); if (a) a.push(b); else per.set(b.toko, [b]); }
    const toko = [...per.values()].map((b) => ({ b, aktif: new Set(b.filter((x) => x.hari90 > 0).map((x) => induk(x.principle))), dpp: b.reduce((n, x) => n + x.dpp90, 0), hari: b.reduce((n, x) => n + x.hari90, 0), kategori: b[0].kategori }))
        .filter((t) => t.aktif.size >= 2); // hanya toko yang terbukti belanja dari sedikitnya dua principal
    const kat = new Map<string, { n: number; dpp: number[]; beli: Map<string, number> }>();
    for (const t of toko) {
        const k = kat.get(t.kategori) ?? { n: 0, dpp: [] as number[], beli: new Map<string, number>() }; kat.set(t.kategori, k);
        k.n++; k.dpp.push(t.dpp); for (const p of t.aktif) k.beli.set(p, (k.beli.get(p) ?? 0) + 1);
    }
    for (const k of kat.values()) k.dpp.sort((a, z) => a - z);
    const cabangMt = new Set(baris.filter((b) => induk(b.principle) !== b.principle).map((b) => induk(b.principle)));
    const calon = toko.flatMap((t) => {
        const k = kat.get(t.kategori)!, puncak = Math.max(...k.beli.values());
        const kapasitas = Math.round((k.dpp.filter((d) => d <= t.dpp).length / k.dpp.length) * 100);
        return t.b.flatMap((x): Peluang[] => {
            const p = induk(x.principle), nBeli = k.beli.get(p) ?? 0, mt = p !== x.principle;
            // Principal bercabang MT: toko MT dilayani cabang MT-nya, toko lain cabang biasa.
            if (t.aktif.has(p) || lewati.has(`${x.toko}|${x.principle}`) || (cabangMt.has(p) && mt !== (t.kategori === "MT")) || nBeli < MIN_TOKO || nBeli / k.n < MIN_BAGIAN) return [];
            const m = bahan(x.principle, t.kategori);
            if (m.barang.length === 0) return []; // tanpa barang untuk ditawarkan
            const faktor: Faktor = { kategori: kecocokan(x.toko, p), pola: Math.min(100, Math.round((t.hari / 12) * 100)), sejenis: Math.round((nBeli / puncak) * 100), kapasitas, stok: m.stok, program: m.program ? 100 : null, waktu: x.terakhir ? 100 : 40 };
            return [{ kodeToko: x.toko, custName: x.nama, principle: x.principle, customerNo: x.customerNo, salesCode: x.sales, skor: skorPeluang(faktor), jenis: x.terakhir ? "berhenti" : "belum_pernah", terakhir: x.terakhir, faktor,
                sejenis: Math.round((nBeli / k.n) * 100), barang: m.barang }];
        }).filter((x) => x.skor >= MIN_SKOR).sort((a, z) => z.skor - a.skor || a.principle.localeCompare(z.principle)).slice(0, MAKS_PER_TOKO);
    }).sort((a, z) => z.skor - a.skor || a.kodeToko.localeCompare(z.kodeToko) || a.principle.localeCompare(z.principle));
    // Batas dihitung bersama peluang yang sudah ada bulan ini (Admin melengkapi daftar di tengah bulan).
    const isi = new Map<string, number>(), kunci = (sales: string | null, principle: string) => sales ?? `|${principle}`, tambah = (k: string) => isi.set(k, (isi.get(k) ?? 0) + 1);
    for (const s of sudah) { tambah(kunci(s.sales, s.principle)); tambah(`toko|${s.toko}`); }
    return calon.filter((c) => {
        const k = kunci(c.salesCode, c.principle), n = isi.get(k) ?? 0;
        if ((isi.get(`toko|${c.kodeToko}`) ?? 0) >= MAKS_PER_TOKO) return false;
        if (n >= (c.salesCode ? MAKS_PER_SALES : MAKS_TANPA_PEMILIK)) return false;
        tambah(k); tambah(`toko|${c.kodeToko}`); return true;
    });
}

export function kalimatPeluang(p: { jenis: JenisPeluang; sejenis: number; faktor: Pick<Faktor, "pola"> }, terakhir: string | null): string {
    const awal = p.jenis === "berhenti" ? `Pernah membeli, terakhir ${terakhir}.` : "Belum membeli dalam 6 bulan terakhir.";
    return `${awal} ${(p.faktor.pola ?? 0) >= 100 ? "Toko ini rutin berbelanja di Surya Perkasa" : "Toko ini aktif berbelanja di Surya Perkasa"}, dan ${p.sejenis}% toko sejenis membeli principal ini.`;
}
