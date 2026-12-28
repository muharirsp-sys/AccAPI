/*
 * Tujuan: Mutasi bank (owner Q141, Q142, Q305, Q307, Q576), murni tanpa DB: membaca berkas rekening koran dari judul kolomnya, dan mencari pasangan tiap mutasi.
 *   Nominal yang sama saja TIDAK PERNAH memasangkan (Q142): harus ada nomor, atau nama dengan paling sedikit dua kata khas, di keterangan bank. Tanpa itu hasilnya hanya usulan, dan mutasinya tetap belum teridentifikasi sampai Finance memutuskan.
 * Caller: ./mutasi-db, app/(dashboard)/kas-bank (tipe dan label). Uji: ./mutasi.test.ts. Dependensi: tidak ada.
 * Main Functions: bacaAngka, bacaTanggal, uraiRekening, sidikBaris, buktiCalon, cocokkan. Side Effects: tidak ada.
 */
export type Sel = string | number | boolean | Date | null | undefined;
export type BarisMutasi = { tanggal: string; ket: string; /** Positif = masuk, negatif = keluar. */ nilai: number; saldo: number | null };
export type Uraian = { baris: BarisMutasi[]; saldoAwal: number | null; saldoAkhir: number | null; /** Baris yang saldonya tidak menyambung dengan baris sebelumnya. */ putus: number; /** Baris yang tanggal atau nilainya tidak terbaca, jadi tidak ikut. */ dilewati: number; /** Baris yang tanggalnya lebih awal dari baris sebelumnya: hari dan bulannya mungkin tertukar. */ mundur: number; /** Semua tanggalnya 1 sampai 12 dan bulan-lebih-dulu justru lebih rapat: dibaca hari lebih dulu, tetapi belum pasti. */ duaArti: boolean; terbalik: boolean };

const bulat = (n: number) => Math.round(n * 100) / 100;
/** "1.234.567,89", "1,234,567.89", "(500)", "500 DB", "Rp 5.000", dan "5.000,-" -> angka. Selain itu null. */
export function bacaAngka(v: Sel): number | null {
    if (typeof v === "number") return Number.isFinite(v) ? bulat(v) : null;
    if (typeof v !== "string") return null;
    let t = v.toUpperCase().replace(/RP\.?|IDR/g, "").replace(/\s+/g, "");
    const huruf = /(DB|DR|D)$/.test(t);
    t = t.replace(/(DB|CR|DR|D|K|C)$/, "").replace(/[.,][-=]+(?=\)?$)/, ""); // ",-" = tanpa sen, bukan minus.
    const debit = huruf || /^\(.*\)$/.test(t) || /^-|-$/.test(t);
    t = t.replace(/[()+-]/g, "");
    if (!/^\d[\d.,]*$/.test(t)) return null;
    const titik = t.lastIndexOf("."), koma = t.lastIndexOf(","), pisah = Math.max(titik, koma), akhir = t.length - pisah - 1;
    // Pemisah terakhir = desimal bila diikuti 1-2 angka, atau bila kedua tanda dipakai; "1.234" dan "1,234" = ribuan.
    const desimal = pisah >= 0 && (akhir <= 2 || (titik >= 0 && koma >= 0 && t.split(t[pisah]).length === 2));
    const n = Number(desimal ? `${t.slice(0, pisah).replace(/[.,]/g, "")}.${t.slice(pisah + 1)}` : t.replace(/[.,]/g, ""));
    return Number.isFinite(n) ? bulat(debit ? -n : n) : null;
}
const BULAN: Record<string, number> = { JAN: 1, FEB: 2, PEB: 2, MAR: 3, MRT: 3, APR: 4, MEI: 5, MAY: 5, JUN: 6, JUL: 7, AGU: 8, AGS: 8, AGT: 8, AUG: 8, SEP: 9, OKT: 10, OCT: 10, NOV: 11, NOP: 11, DES: 12, DEC: 12 };
/** Tanggal bank Indonesia (hari lebih dulu, kecuali `bulanDulu`). `tahun` dipakai untuk "24/12" tanpa tahun. */
export function bacaTanggal(v: Sel, tahun?: number, bulanDulu = false): string | null {
    // ponytail: angka murni = nomor seri tanggal Excel 2000-2060.
    const d = v instanceof Date ? v : typeof v === "number" && v > 36_526 && v < 58_500 ? new Date(Math.round((Math.floor(v) - 25_569) * 86_400_000)) : null;
    if (d) return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
    if (typeof v !== "string") return null;
    const t = v.trim().toUpperCase(), iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(t), biasa = /^(\d{1,2})[-/. ]([A-Z]{3}[A-Z]*|\d{1,2})(?:[-/. ](\d{4}|\d{2}))?(?!\d)/.exec(t);
    const [y, a, b] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : biasa ? [biasa[3] ? (biasa[3].length === 2 ? 2000 + Number(biasa[3]) : Number(biasa[3])) : tahun ?? 0, BULAN[biasa[2].slice(0, 3)] ?? Number(biasa[2]), Number(biasa[1])] : [0, 0, 0], [m, h] = bulanDulu && biasa && /^\d/.test(biasa[2]) ? [b, a] : [a, b];
    if (!y || !m || !h) return null;
    const x = new Date(Date.UTC(y, m - 1, h));
    return x.getUTCMonth() === m - 1 && x.getUTCDate() === h ? x.toISOString().slice(0, 10) : null;
}

const KOLOM = {
    tanggal: /^(TGL|TANGGAL|DATE|POSTING DATE|TRANSACTION DATE|TRANS DATE|POST DATE|BOOK DATE|TRX DATE)\b/, ket: /^(KETERANGAN|DESKRIPSI|DESCRIPTION|URAIAN|REMARKS?|DETAILS?|TRANSAKSI|TRANSACTION DESCRIPTION|NARRATIVE|BERITA|REFERENCE|REFERENSI|NO REF)/,
    debit: /^(DEBIT|DEBET|DB|WITHDRAWALS?|KELUAR|MUTASI DEBET|MUTASI DEBIT|DEBIT AMOUNT)\b/, kredit: /^(KREDIT|CREDIT|CR|DEPOSITS?|MASUK|MUTASI KREDIT|CREDIT AMOUNT)\b/,
    nilai: /^(MUTASI|JUMLAH|NOMINAL|AMOUNT|NILAI|TRANSACTION AMOUNT)\b/, arah: /^(DB ?CR|D ?K|D ?C|DC|CR ?DB|JENIS|TYPE|TIPE)$/, saldo: /^(SALDO|BALANCE|RUNNING BALANCE|ENDING BALANCE|LEDGER BALANCE)\b/,
} as const;
type Kolom = keyof typeof KOLOM;
const judul = (v: Sel) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
function kepala(r: readonly Sel[]): Map<number, Kolom> | null {
    const m = new Map<number, Kolom>(), ada = new Set<Kolom>();
    r.forEach((v, i) => {
        const t = judul(v), k = t && t.length <= 40 ? (Object.keys(KOLOM) as Kolom[]).find((x) => KOLOM[x].test(t)) : undefined;
        // Keterangan boleh lebih dari satu kolom; yang lain memakai kolom pertamanya (tanggal transaksi, bukan tanggal valuta).
        if (k && (k === "ket" || !ada.has(k))) { m.set(i, k); ada.add(k); }
    });
    return ada.has("tanggal") && ada.has("ket") && ((ada.has("debit") && ada.has("kredit")) || ada.has("nilai")) ? m : null;
}
/** Baris berkas -> mutasi. Kolom dikenali dari judulnya, dan kebenarannya dibuktikan dengan menyambungkan saldo tiap baris. null = tabelnya tidak dikenali. */
export function uraiRekening(rows: readonly (readonly Sel[])[], tahun?: number): Uraian | null {
    const di = rows.findIndex((r) => kepala(r) !== null);
    if (di < 0) return null;
    const m = kepala(rows[di])!, ambil = (r: readonly Sel[], k: Kolom) => { for (const [i, x] of m) if (x === k) return r[i]; return undefined; };
    const baris: BarisMutasi[] = [], isi = rows.slice(di + 1), baca = (b: boolean) => { const t = isi.map((r) => bacaTanggal(ambil(r, "tanggal"), tahun, b)).filter((x) => x !== null).sort(); return { n: t.length, rentang: t.length ? hariKe(t[t.length - 1]) - hariKe(t[0]) : 0 }; };
    // Bulan lebih dulu hanya bila terbukti dari tanggal di atas 12. 10/11 dan 10/12 bisa rekening yang jarang bergerak atau berkas Inggris: tidak ditebak, Finance diberi tahu dan saldonya tidak dipakai.
    const hari = baca(false), bulan = baca(true), bulanDulu = bulan.n > hari.n, duaArti = bulan.n === hari.n && bulan.rentang < hari.rentang;
    let dilewati = 0;
    for (const r of isi) {
        const tanggal = bacaTanggal(ambil(r, "tanggal"), tahun, bulanDulu), ket = [...m].filter(([, x]) => x === "ket").map(([i]) => String(r[i] ?? "").trim()).filter(Boolean).join(" ").replace(/\s+/g, " ");
        const debit = bacaAngka(ambil(r, "debit")), kredit = bacaAngka(ambil(r, "kredit")), satu = bacaAngka(ambil(r, "nilai")), arah = judul(ambil(r, "arah")), saldo = bacaAngka(ambil(r, "saldo"));
        const nilai = debit !== null || kredit !== null ? Math.abs(kredit ?? 0) - Math.abs(debit ?? 0) : satu === null ? null : /^(D|DB|DR|DEBIT|DEBET|K?ELUAR)$/.test(arah) ? -Math.abs(satu) : /^(K|C|CR|KREDIT|CREDIT|MASUK)$/.test(arah) ? Math.abs(satu) : satu;
        if (!tanggal) { // Sambungan keterangan di baris berikutnya, baris jumlah, atau catatan kaki. Yang bernilai tetapi tanggalnya tidak terbaca dihitung, tidak dibuang diam-diam.
            const rekap = r.some((x) => /^\W*((SUB|GRAND) ?)?(TOTAL|JUMLAH|SALDO|BALANCE|MUTASI|HALAMAN|PAGE|OPENING|CLOSING|ENDING)\b/i.test(String(x ?? "")));
            if (nilai && (!rekap || /^\s*\d/.test(String(ambil(r, "tanggal") ?? "")))) dilewati++;
            else if (ket && baris.length && !nilai && saldo === null && !rekap) baris[baris.length - 1].ket = `${baris[baris.length - 1].ket} ${ket}`.slice(0, 500);
            continue;
        }
        if (!nilai) { if (!/SALDO|BALANCE/i.test(ket)) dilewati++; continue; }
        baris.push({ tanggal, ket: ket.slice(0, 500), nilai: bulat(nilai), saldo });
    }
    if (!baris.length) return null;
    const putus = (b: readonly BarisMutasi[]) => b.reduce((n, x, i) => n + (i > 0 && x.saldo !== null && b[i - 1].saldo !== null && Math.abs(b[i - 1].saldo! + x.nilai - x.saldo) > 0.011 ? 1 : 0), 0);
    // Sebagian bank menulis yang terbaru di atas.
    const balik = [...baris].reverse(), terbalik = putus(balik) < putus(baris) || (putus(balik) === putus(baris) && baris[0].tanggal > baris[baris.length - 1].tanggal), urut = terbalik ? balik : baris, a = urut[0], z = urut[urut.length - 1];
    return { baris: urut, putus: putus(urut), dilewati, mundur: urut.filter((x, i) => i > 0 && x.tanggal < urut[i - 1].tanggal).length, duaArti, terbalik, saldoAwal: a.saldo === null ? null : bulat(a.saldo - a.nilai), saldoAkhir: z.saldo };
}
/** Pengenal tiap baris supaya berkas yang bertumpuk tidak tersimpan dua kali; dua mutasi yang persis sama dalam satu berkas tetap dua. Tanpa saldo, karena bank yang sama bisa mengekspor dengan atau tanpa kolom itu.
 *  ponytail: dua mutasi yang persis sama pada satu hari, dari dua berkas yang masing-masing memuat sebagian hari itu, dianggap satu; jumlah baris barunya tampil di pratinjau. */
export function sidikBaris(baris: readonly BarisMutasi[]): string[] {
    const n = new Map<string, number>();
    return baris.map((b) => { const k = [b.tanggal, b.nilai.toFixed(2), b.ket.toUpperCase().replace(/\s+/g, " ")].join("|"), i = (n.get(k) ?? 0) + 1; n.set(k, i); return `${k}|${i}`; });
}

// ---------------------------------------------------------------- pencocokan
export const JENIS_PASANGAN = { pelunasan: "Pelunasan toko", pembayaran: "Pembayaran ke pemasok", setoran: "Setoran kas", antarbank: "Transfer antar rekening sendiri", bank: "Biaya, bunga, atau pajak bank", lain: "Lainnya" } as const;
export type JenisPasangan = keyof typeof JENIS_PASANGAN;
export const KEADAAN_MUTASI = { asing: "Belum teridentifikasi", usulan: "Ada usulan", pasang: "Terpasang" } as const;
export type KeadaanMutasi = keyof typeof KEADAAN_MUTASI;
export type Mutasi = { id: number; akun: string; tanggal: string; ket: string; nilai: number };
/** Dokumen yang belum punya mutasi bank. `nilai` = sisa yang belum terpasang, selalu positif; `masuk` = uang masuk. */
export type Calon = { jenis: "pelunasan" | "pembayaran" | "setoran"; rujukan: string; masuk: boolean; /** null = rekeningnya tidak diketahui. */ akun: string | null; tanggal: string; nilai: number; nama: string; /** Toko atau pemasok: hanya milik satu pihak yang boleh digabung. */ pihak: string; nomor: readonly string[] };
export type Pasang = { jenis: JenisPasangan; rujukan: string; nilai: number };
export type Hasil = { mutasiId: number; /** Kosong = beberapa dokumen sama kuatnya, Finance memilih sendiri. */ pasang: Pasang[]; /** true = dipasang sendiri; false = usulan yang menunggu Finance. */ yakin: boolean; bukti: string };
const HARI = { sebelum: 7, sesudah: 14 }, MAKS_GABUNG = 14;
const rapat = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");
const UMUM = new Set(["TOKO", "PT", "CV", "UD", "TB", "TK", "PD", "MINI", "MARKET", "MINIMARKET", "SWALAYAN", "SUPERMARKET", "APOTEK", "KIOS", "WARUNG", "INDONESIA", "TBK", "DAN", "THE"]);
/** Nama bank, kota, istilah transfer, dan kata dagang yang dipakai banyak toko ("SINAR JAYA" juga ada di "SINAR JAYA ABADI"): tertulis di keterangan bank belum tentu berarti tokonya. */
const BIASA = new Set(["JAYA", "MAJU", "SINAR", "ABADI", "MAKMUR", "SENTOSA", "SUMBER", "REJEKI", "REZEKI", "RIZKI", "RISKI", "BERKAH", "BARU", "SETIA", "USAHA", "INDAH", "CAHAYA", "BINTANG", "PUTRA", "PUTRI", "SEJAHTERA", "SUKSES", "LESTARI", "MURAH", "MULIA", "HARAPAN", "BERSAMA", "UTAMA", "PRIMA", "SEJATI", "SUBUR", "LANCAR", "ANUGERAH", "KARYA", "MITRA", "MULTI", "PERSADA", "PERKASA", "RAYA", "AGUNG", "JADI", "KURNIA", "HIDAYAH", "AMANAH", "MART", "GROUP", "STORE", "GROSIR", "BANK", "MANDIRI", "BCA", "BRI", "BNI", "BTN", "BSI", "PERMATA", "PANIN", "MAYBANK", "CIMB", "NIAGA", "DANAMON", "MEGA", "OCBC", "SINARMAS", "BUKOPIN", "MUAMALAT", "SULSELBAR", "TRANSFER", "KREDIT", "DEBIT", "ONLINE", "TUNAI", "SETOR", "SETORAN", "BAYAR", "PEMBAYARAN",
    "MAKASSAR", "GOWA", "SUNGGUMINASA", "MAROS", "PANGKEP", "BARRU", "PAREPARE", "PINRANG", "SIDRAP", "ENREKANG", "TORAJA", "PALOPO", "LUWU", "BONE", "WATAMPONE", "SOPPENG", "WAJO", "SENGKANG", "SINJAI", "BULUKUMBA", "BANTAENG", "JENEPONTO", "TAKALAR", "SELAYAR", "MAMUJU", "POLEWALI", "MAJENE", "KENDARI", "PALU", "MANADO", "JAKARTA", "SURABAYA"]);
const kata = (t: string) => t.toUpperCase().split(/[^A-Z0-9]+/).filter((x) => x.length >= 3 && !UMUM.has(x));
type Kenal = { nomor: { asli: string; rapat: string }[]; kata: string[]; nama: string };
const kenal = (c: Pick<Calon, "nomor" | "nama">): Kenal => ({ nomor: c.nomor.map((n) => ({ asli: n, rapat: rapat(n) })).filter((n) => n.rapat.length >= 6), kata: kata(c.nama), nama: c.nama.trim() });
type Teks = { rapat: string; kata: ReadonlySet<string> };
const bacaKet = (ket: string): Teks => ({ rapat: rapat(ket), kata: new Set(ket.toUpperCase().split(/[^A-Z0-9]+/)) });
export type Bukti = { teks: string; /** false = hanya menjadi usulan. */ kuat: boolean };
/** Yang menghubungkan keterangan bank dengan dokumen: nomornya tertulis, atau semua kata namanya tertulis. Nama yang kata khasnya hanya satu bisa milik orang lain, jadi hanya usulan. */
const bukti = (t: Teks, k: Kenal): Bukti | null => {
    const no = k.nomor.find((n) => t.rapat.includes(n.rapat));
    if (no) return { teks: `Nomor ${no.asli} tertulis di keterangan bank`, kuat: true };
    if (!k.kata.length || (k.kata.length === 1 && k.kata[0].length < 6) || !k.kata.every((x) => t.kata.has(x))) return null;
    return new Set(k.kata.filter((x) => !BIASA.has(x))).size > 1 ? { teks: `Nama ${k.nama} tertulis di keterangan bank`, kuat: true } : { teks: `Nama ${k.nama} mirip dengan keterangan bank, tetapi terlalu umum untuk dipastikan`, kuat: false };
};
export const buktiCalon = (ket: string, c: Pick<Calon, "nomor" | "nama">) => bukti(bacaKet(ket), kenal(c));
/** "Bunga" dan "pajak" sendirian juga nama toko, jadi hanya diterima bila berdiri sendiri atau diikuti istilah bank. */
const BANK_SENDIRI = /\b(BIAYA ADM\w*|ADM(INISTRASI)? (BANK|BULANAN|REK\w*)|BEA ME?TERAI|BY(\.| )?(TRF|TRANSFER|ADM)|BIAYA (TRF|TRANSFER|RTGS|SKN|KLIRING)|JASA GIRO|BUNGA (BANK|REK\w*|GIRO|TABUNGAN|DEPOSITO)|CREDIT INTEREST|INTEREST (PAID|CREDIT)|PAJAK (BUNGA|JASA GIRO)|TAX ON INTEREST|SERVICE CHARGE)\b|^\s*(BUNGA|INTEREST|PAJAK|TAX)\s*$/i;
const TUNAI = /\b(SETOR(AN)?( TUNAI)?|CASH DEPOSIT|TUNAI)\b/i;
const hariKe = (iso: string) => Date.parse(iso) / 86_400_000;
const sama = (a: number, b: number) => Math.abs(a - b) < 0.5;
/** Semua himpunan yang jumlahnya tepat, berhenti pada dua: lebih dari satu jawaban = tidak pasti. */
function gabungan(c: readonly Calon[], nilai: number): Calon[][] {
    const hasil: Calon[][] = [], urut = [...c].sort((a, b) => b.nilai - a.nilai), ekor = urut.map((_, i) => urut.slice(i).reduce((t, x) => t + x.nilai, 0));
    const cari = (i: number, sisa: number, ambil: Calon[]) => {
        if (hasil.length > 1) return;
        if (sama(sisa, 0) && ambil.length) { hasil.push(ambil); return; }
        if (i >= urut.length || sisa < 0 || ekor[i] < sisa - 0.5) return;
        cari(i + 1, sisa - urut[i].nilai, [...ambil, urut[i]]);
        cari(i + 1, sisa, ambil);
    };
    cari(0, nilai, []);
    return hasil;
}
/**
 * Mencari pasangan mutasi yang belum terpasang. Urutannya: dokumen yang disebut di keterangan (satu, semua milik satu pihak, atau gabungan yang tepat satu cara), baris milik bank sendiri,
 * beberapa mutasi untuk satu dokumen, transfer antar rekening sendiri, lalu nominal yang cocok dengan satu dokumen saja (hanya usulan). Dokumen yang diperebutkan dua mutasi tidak dipasang sendiri.
 */
export function cocokkan(mutasi: readonly Mutasi[], calon: readonly Calon[]): Hasil[] {
    const hasil = new Map<number, Hasil>(), jadi = (m: Mutasi, pasang: Pasang[], yakin: boolean, bukti: string) => { if (!hasil.has(m.id)) hasil.set(m.id, { mutasiId: m.id, pasang, yakin, bukti }); };
    const dariCalon = (c: readonly Calon[]): Pasang[] => c.map((x) => ({ jenis: x.jenis, rujukan: x.rujukan, nilai: x.nilai }));
    // Tiga indeks (kata pertama nama, enam huruf pertama nomor, nominal) supaya tiap mutasi hanya melihat dokumen yang mungkin.
    const ciri = new Map(calon.map((c) => [c, { ...kenal(c), hari: hariKe(c.tanggal) }])), perKata = new Map<string, Calon[]>(), perNomor = new Map<string, Calon[]>(), perNilai = new Map<number, Calon[]>();
    const taruh = <K,>(i: Map<K, Calon[]>, k: K, c: Calon) => { const a = i.get(k); if (!a) i.set(k, [c]); else if (a[a.length - 1] !== c) a.push(c); };
    for (const [c, k] of ciri) { if (k.kata.length) taruh(perKata, k.kata[0], c); for (const n of k.nomor) taruh(perNomor, n.rapat.slice(0, 6), c); taruh(perNilai, Math.round(c.nilai), c); }
    const dekat = (m: Mutasi, c: Calon) => { const j = ciri.get(c)!.hari - hariKe(m.tanggal); return c.masuk === m.nilai > 0 && c.nilai > 0 && (c.akun === null || c.akun === m.akun) && j >= -HARI.sebelum && j <= HARI.sesudah; };
    const mungkin = (m: Mutasi, t: Teks) => {
        const s = new Set<Calon>();
        for (const k of t.kata) for (const c of perKata.get(k) ?? []) s.add(c);
        for (let i = 0; i + 6 <= t.rapat.length; i++) for (const c of perNomor.get(t.rapat.slice(i, i + 6)) ?? []) s.add(c);
        return [...s].filter((c) => dekat(m, c));
    };
    const senilai = (m: Mutasi) => { const n = Math.abs(m.nilai), b = Math.round(n); return [b - 1, b, b + 1].flatMap((x) => perNilai.get(x) ?? []).filter((c) => sama(c.nilai, n) && dekat(m, c)); };
    const sebagian = new Map<string, { c: Calon; bukti: string; m: Mutasi[] }>();
    for (const m of mutasi) {
        const n = Math.abs(m.nilai);
        const t = bacaKet(m.ket), semua = mungkin(m, t).flatMap((c) => { const b = bukti(t, ciri.get(c)!); return b ? [{ c, b: b.teks, kuat: b.kuat }] : []; }), pasti = semua.filter((x) => x.kuat), kuat = pasti.length > 0, disebut = kuat ? pasti : semua, pihak = [...new Set(disebut.map((x) => x.c.pihak))];
        if (!kuat && BANK_SENDIRI.test(m.ket)) { jadi(m, [{ jenis: "bank", rujukan: "", nilai: n }], true, "Keterangan bank menyebut biaya, bunga, atau pajak"); continue; }
        const satu = disebut.filter((x) => sama(x.c.nilai, n));
        if (satu.length === 1) { jadi(m, dariCalon([satu[0].c]), kuat, satu[0].b); continue; }
        if (satu.length > 1) { jadi(m, [], false, `${satu.length} dokumen bernilai sama, pilih yang benar`); continue; }
        for (const p of pihak) {
            const milik = disebut.filter((x) => x.c.pihak === p), c = milik.map((x) => x.c), jumlah = c.reduce((t, x) => t + x.nilai, 0);
            if (sama(jumlah, n)) { jadi(m, dariCalon(c), kuat && pihak.length === 1, milik[0].b); break; }
            const g = c.length <= MAKS_GABUNG && jumlah > n ? gabungan(c, n) : [];
            if (g.length) { jadi(m, g.length === 1 ? dariCalon(g[0]) : [], kuat && g.length === 1 && pihak.length === 1, g.length === 1 ? milik[0].b : "Ada beberapa gabungan dokumen yang jumlahnya sama, pilih yang benar"); break; }
        }
        if (hasil.has(m.id)) continue;
        if (kuat && disebut.length === 1 && disebut[0].c.nilai > n) { const k = disebut[0].c.jenis + disebut[0].c.rujukan, s = sebagian.get(k) ?? { c: disebut[0].c, bukti: disebut[0].b, m: [] }; s.m.push(m); sebagian.set(k, s); }
        if (m.nilai > 0 && TUNAI.test(m.ket)) { const s = senilai(m).filter((c) => c.jenis === "setoran"); if (s.length === 1) jadi(m, dariCalon(s), false, "Setoran tunai bernilai sama dengan setoran Kasir"); }
    }
    for (const s of sebagian.values()) if (s.m.length > 1 && sama(s.m.reduce((t, x) => t + Math.abs(x.nilai), 0), s.c.nilai)) for (const m of s.m) jadi(m, [{ jenis: s.c.jenis, rujukan: s.c.rujukan, nilai: Math.abs(m.nilai) }], true, `${s.bukti}; ${s.m.length} transfer untuk satu dokumen`);
    const bebas = mutasi.filter((m) => !hasil.has(m.id));
    for (const m of bebas) {
        if (m.nilai >= 0 || hasil.has(m.id)) continue;
        const lawan = bebas.filter((x) => x.akun !== m.akun && !hasil.has(x.id) && sama(x.nilai, -m.nilai) && Math.abs(hariKe(m.tanggal) - hariKe(x.tanggal)) <= 1);
        if (lawan.length !== 1) continue;
        const [x] = lawan, n = -m.nilai, bukti = "Keluar dan masuk di dua rekening sendiri dengan nilai sama, selisih paling lama satu hari";
        jadi(m, [{ jenis: "antarbank", rujukan: String(x.id), nilai: n }], false, bukti); jadi(x, [{ jenis: "antarbank", rujukan: String(m.id), nilai: n }], false, bukti);
    }
    for (const m of mutasi) {
        if (hasil.has(m.id)) continue;
        const s = senilai(m);
        if (s.length === 1) jadi(m, dariCalon(s), false, "Hanya nominalnya yang sama. Periksa pengirim atau penerimanya di bank.");
    }
    // Satu dokumen tidak boleh terpakai melebihi nilainya oleh beberapa mutasi (Q307).
    const pakai = new Map<string, number>(), sisa = new Map(calon.map((c) => [`${c.jenis}|${c.rujukan}`, c.nilai]));
    for (const h of hasil.values()) for (const p of h.pasang) pakai.set(`${p.jenis}|${p.rujukan}`, (pakai.get(`${p.jenis}|${p.rujukan}`) ?? 0) + p.nilai);
    return [...hasil.values()].map((h) => (h.yakin && h.pasang.some((p) => { const k = `${p.jenis}|${p.rujukan}`; return sisa.has(k) && pakai.get(k)! > sisa.get(k)! + 0.5; }) ? { ...h, yakin: false, bukti: "Dokumen yang sama juga cocok dengan mutasi lain, pilih yang benar" } : h));
}
