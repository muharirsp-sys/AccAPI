/*
 * Tujuan: Pesanan ke principal (owner Q443, Q456-Q465, Q467): dicatat saat dikirim, dikonfirmasi, dibatalkan sebagian, ditutup, dan dibandingkan dengan yang diterima gudang serta LPB Accurate; juga aturan beli dan target.
 * Caller: app/api/pembelian, ./saran, ./harga, lib/kasus/sumber. Uji: ./pembelian-pg.test.ts. Dependensi: ./aturan, lib/gudang/db (muatBarang, teksJumlah), lib/pemulihan/jejak, lib/pelanggan/db (daftarDivisi).
 * Main Functions: akunBeli, muatAturan, muatSemua, daftarPesanan, rinciPesanan, simpanPesanan, konfirmasiPesanan, batalkanSisa, tutupPesanan, pasangLpbBeli, kenaliTempelan, simpanAturanBeli, sahkanPengaman, simpanTarget, cariBarangBeli.
 *   Yang diterima selalu dari LPB Accurate dan yang dihitung petugas dari Gudang; keduanya dibaca saat dibuka, tidak disalin. Harga dibuang dari jawaban untuk akun tanpa izin harga.
 * Side Effects: tulis beli_pesanan, beli_baris, beli_lpb, beli_aturan, beli_target, kontrol_audit_log. Tidak menulis ke Accurate.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { barangSementara, beliAturan, beliBaris, beliLpb, beliPesanan, beliTarget } from "@/db/schema";
import { db } from "@/lib/db";
import { selisihHari } from "@/lib/form-kontrol/saran-stok";
import { bulat, id as idSah, jumlah, teks } from "@/lib/gudang/aturan";
import { SUDAH_ADA, baris, isiSama, jalankan, muatBarang, teksJumlah, tolak, type Barang, type Tolak } from "@/lib/gudang/db";
import { polaLike } from "@/lib/order-cabang";
import { daftarDivisi } from "@/lib/pelanggan/db";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { ALASAN_BEDA, BAWAAN, IZIN_BELI, IZIN_BELI_SEMUA, MAKS_BARIS, alokasikan, masihDitunggu, nilaiPesanan, tengah, uraiAturanBeli, uraiKonfirmasi, uraiPesanan, uraiTempelan, type AturanBeli, type BarisLpbBeli, type BarisPesan, type JenisSelisih, type Keadaan, type NilaiPesanan, type Pasangan, type PesananIni, type Sumber } from "./aturan";

export type Aktor = { id: string; nama: string; catat: boolean; atur: boolean; harga: boolean };
type Sesi = { user: { id: string; name?: string | null } };
export function akunBeli(session: Sesi, izin: ReadonlySet<string>): Aktor | null {
    if (!IZIN_BELI_SEMUA.some((k) => izin.has(k))) return null;
    return { id: session.user.id, nama: session.user.name ?? session.user.id, catat: izin.has(IZIN_BELI.catat), atur: izin.has(IZIN_BELI.atur), harga: izin.has(IZIN_BELI.harga) };
}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const jejak = (tx: Tx, entity: string, id: string, aksi: string, a: Aktor, isi: unknown) => tulisJejak(tx, `beli_${entity}`, id, aksi, a, isi);
const BERUBAH = tolak(409, "Pesanan ini baru saja diubah orang lain. Muat ulang layar, lalu periksa lagi.");
const TIDAK_ADA = tolak(404, "Pesanan ini tidak ditemukan.");

// ---------------------------------------------------------------- aturan dan pilihan
export const muatAturan = async () => new Map((await db.select().from(beliAturan)).map((r) => [`${r.jenis}|${r.kode}`, r as AturanBeli]));
/** Pemasok yang pernah mengirim barang tiap divisi, dari LPB; yang terbaru lebih dulu. */
export const daftarPemasok = () => baris<{ divisi: string; pemasok: string }>(sql`SELECT upper(btrim(b.name)) AS divisi, l.pemasok FROM gudang_lpb l JOIN item i ON i.no = l.item_no JOIN branch b ON b.id = i.branch_id WHERE l.pemasok <> '' GROUP BY 1, 2 ORDER BY 1, max(l.tanggal) DESC`);
export const pilihanBeli = async () => ({ divisi: await daftarDivisi({ divisi: null, kode: null }), pemasok: await daftarPemasok(), sementara: await db.select({ id: barangSementara.id, kode: barangSementara.kode, nama: barangSementara.nama, principal: barangSementara.principal, satuan: barangSementara.satuan }).from(barangSementara).where(eq(barangSementara.status, "menunggu")).orderBy(asc(barangSementara.nama)) });
export async function cariBarangBeli(cari: string, divisi: string): Promise<{ rows: Barang[] }> {
    const q = teks(cari, 80), pola = polaLike(q);
    if (q.length < 3) return { rows: [] };
    const kode = (await baris<{ no: string }>(sql`SELECT i.no FROM item i JOIN branch b ON b.id = i.branch_id WHERE NOT i.suspended AND (${divisi} = '' OR upper(btrim(b.name)) = ${divisi}) AND (i.no ILIKE ${pola} OR i.name ILIKE ${pola}) ORDER BY (upper(i.no) = ${q.toUpperCase()}) DESC, i.name LIMIT 30`)).map((r) => r.no), m = await muatBarang(kode);
    return { rows: kode.flatMap((k) => m.get(k) ?? []) };
}

// ---------------------------------------------------------------- semua pesanan beserta LPB-nya
type Kepala = typeof beliPesanan.$inferSelect;
type BarisSimpan = typeof beliBaris.$inferSelect;
export type PesananPenuh = PesananIni & { kepala: Kepala; isi: (BarisSimpan & { /** Kode yang berlaku sekarang; barang sementara yang sudah final memakai kode Accurate-nya. */ kode: string | null })[]; versi: string };
export type SemuaPesanan = { pesanan: PesananPenuh[]; pasangan: Pasangan; nilai: Map<string, NilaiPesanan>; tetap: Map<number, string | null> };
const tanggalWita = (d: Date | null) => (d ? new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 10) : null);
const susunVersi = (k: Kepala, b: readonly BarisSimpan[]) => createHash("sha1").update(JSON.stringify([k.status, k.janji, k.nomorLuar, k.konfirmasiPada, k.tutupPada, b.map((x) => [x.baris, x.dikonfirmasi, x.dibatalkan, x.gantiItemNo])])).digest("hex").slice(0, 16);
/** Pesanan yang masih ditunggu, dan yang dibuat 180 hari terakhir. */
export async function muatSemua(hariIni: string): Promise<SemuaPesanan> {
    const kepala = await db.select().from(beliPesanan).where(sql`${beliPesanan.status} IN ('dipesan', 'dikonfirmasi') OR ${beliPesanan.tanggal} >= ${hariIni}::date - ${BAWAAN.riwayatPesanan}::int`);
    if (!kepala.length) return { pesanan: [], pasangan: { baris: new Map(), lain: new Map(), lepas: [] }, nilai: new Map(), tetap: new Map() };
    const mulai = kepala.reduce((t, k) => (k.tanggal < t ? k.tanggal : t), hariIni);
    const [isi, lpb, tentu, beda] = await Promise.all([
        db.select({ b: beliBaris, final: barangSementara.itemNo }).from(beliBaris).leftJoin(barangSementara, and(eq(barangSementara.id, beliBaris.sementaraId), eq(barangSementara.status, "final"))).where(inArray(beliBaris.pesananId, kepala.map((k) => k.id))).orderBy(asc(beliBaris.baris)),
        baris<BarisLpbBeli>(sql`SELECT lpb_id::float8 AS "lpbId", nomor, tanggal::text AS tanggal, item_no AS "itemNo", nama, jumlah::float8 AS jumlah, harga::float8 AS harga FROM gudang_lpb WHERE tanggal >= ${mulai}::date`),
        db.select().from(beliLpb).where(eq(beliLpb.aktif, true)),
        baris<{ id: number }>(sql`SELECT lpb_id::float8 AS id FROM gudang_datang WHERE status = 'beda' AND lpb_id IS NOT NULL`),
    ]);
    const pesanan = kepala.map((k): PesananPenuh => {
        const b = isi.filter((x) => x.b.pesananId === k.id).map((x) => ({ ...x.b, kode: x.b.itemNo ?? x.final }));
        return { id: k.id, nomor: k.nomor, tanggal: k.tanggal, janji: k.janji, status: k.status, tutup: tanggalWita(k.tutupPada), kepala: k, isi: b, versi: susunVersi(k, b), baris: b.map((x): BarisPesan => ({ baris: x.baris, itemNo: x.kode, ganti: x.gantiItemNo, dipesan: x.dipesan, dikonfirmasi: x.dikonfirmasi, dibatalkan: x.dibatalkan, harga: x.harga })) };
    });
    const tetap = new Map(tentu.map((t) => [t.lpbId, t.pesananId])), pasangan = alokasikan(pesanan, lpb, tetap), salah = new Set(beda.map((x) => x.id)), punyaBeda = (p: PesananPenuh) => lpbPesanan(p, pasangan).some((l) => salah.has(l));
    return { pesanan, pasangan, tetap, nilai: new Map(pesanan.map((p) => [p.id, nilaiPesanan(p, pasangan, punyaBeda(p), hariIni)])) };
}
export const lpbPesanan = (p: PesananPenuh, s: Pasangan) => [...new Set([...p.baris.flatMap((b) => s.baris.get(`${p.id}|${b.baris}`) ?? []), ...s.lain.get(p.id) ?? []].map((l) => l.lpbId))];
/** Sisa yang masih akan datang per barang, dari pesanan di aplikasi ini (Q458). */
export function dalamPerjalanan(s: SemuaPesanan): Map<string, number> {
    const hasil = new Map<string, number>();
    for (const p of s.pesanan) for (const [i, n] of s.nilai.get(p.id)!.baris.entries()) { const kode = p.isi[i].gantiItemNo ?? p.isi[i].kode; if (kode && n.sisa > 0) hasil.set(kode, bulat((hasil.get(kode) ?? 0) + n.sisa)); }
    return hasil;
}
export type Kirim = { nomor: string; baik: boolean; ket: string };
/** Ketepatan waktu dan jumlah pesanan pemasok ini, tiap pesanannya bisa ditelusuri (Q488). Yang belum lewat tanggal janjinya belum dinilai. */
export async function kirimPesanan(hariIni: string, nama: ReadonlySet<string>): Promise<{ waktu: Kirim[]; jumlah: Kirim[] }> {
    const s = await muatSemua(hariIni), waktu: Kirim[] = [], jumlah: Kirim[] = [];
    for (const p of s.pesanan) {
        const n = s.nilai.get(p.id)!;
        if (!nama.has(p.kepala.pemasok) || n.keadaan === "batal") continue;
        const datang = p.baris.flatMap((b) => s.pasangan.baris.get(`${p.id}|${b.baris}`) ?? []).map((l) => l.tanggal).sort(), akhir = datang.at(-1), tuntas = !masihDitunggu(n.keadaan);
        if (p.janji && (tuntas ? akhir : p.janji < hariIni)) waktu.push({ nomor: p.nomor, baik: tuntas && akhir! <= p.janji, ket: tuntas ? `Dijanjikan ${p.janji.split("-").reverse().join("/")}, terakhir datang ${akhir!.split("-").reverse().join("/")}` : `Lewat ${n.telat} hari dari janjinya` });
        if (tuntas) { const kurang = n.baris.filter((b, i) => b.diterima < p.baris[i].dipesan).length; jumlah.push({ nomor: p.nomor, baik: kurang === 0, ket: kurang ? `${kurang} dari ${p.baris.length} barang datang kurang dari yang dipesan` : "Semua barang datang penuh" }); }
    }
    return { waktu, jumlah };
}
/** Hari dari pesan sampai barang pertama datang, per pemasok (Q467); hanya bila sudah ada cukup riwayat. */
export function lamaKirim(s: SemuaPesanan): Map<string, number> {
    const hari = new Map<string, number[]>();
    for (const p of s.pesanan) {
        const datang = p.baris.flatMap((b) => s.pasangan.baris.get(`${p.id}|${b.baris}`) ?? []).map((l) => l.tanggal).sort()[0];
        if (datang) hari.set(p.kepala.pemasok, [...hari.get(p.kepala.pemasok) ?? [], selisihHari(p.tanggal, datang)]);
    }
    return new Map([...hari].flatMap(([k, x]) => (x.length >= BAWAAN.riwayatDatang ? [[k, Math.round(tengah(x)!)] as [string, number]] : [])));
}
const tambahHari = (t: string, n: number) => new Date(Date.parse(t) + n * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- daftar dan rincian
export type RingkasPesanan = { id: string; nomor: string; divisi: string; pemasok: string; sumber: Sumber; nomorLuar: string; tanggal: string; janji: string | null; /** Dari riwayat pemasok itu, terpisah dari janjinya. */ perkiraan: string | null; keadaan: Keadaan; telat: number; selisih: JenisSelisih[]; barang: number; barangSisa: number; oleh: string };
const ringkas = (p: PesananPenuh, s: SemuaPesanan, lama: ReadonlyMap<string, number>): RingkasPesanan => {
    const n = s.nilai.get(p.id)!, k = p.kepala, hari = lama.get(k.pemasok);
    return { id: p.id, nomor: p.nomor, divisi: k.divisi, pemasok: k.pemasok, sumber: k.sumber, nomorLuar: k.nomorLuar, tanggal: p.tanggal, janji: p.janji, perkiraan: hari !== undefined && masihDitunggu(n.keadaan) ? tambahHari(p.tanggal, hari) : null,
        keadaan: n.keadaan, telat: n.telat, selisih: n.selisih, barang: p.baris.length, barangSisa: n.baris.filter((b) => b.sisa > 0).length, oleh: k.olehNama };
};
/** Selisih harga hanya untuk yang boleh melihat harga. */
const tanpaHarga = (x: readonly JenisSelisih[], a: Aktor) => (a.harga ? [...x] : x.filter((j) => j !== "harga"));
export async function daftarPesanan(hariIni: string, a: Aktor, s?: SemuaPesanan): Promise<{ rows: RingkasPesanan[] }> {
    const semua = s ?? await muatSemua(hariIni), lama = lamaKirim(semua);
    return { rows: semua.pesanan.map((p) => { const r = ringkas(p, semua, lama); return { ...r, selisih: tanpaHarga(r.selisih, a) }; }).sort((x, y) => Number(masihDitunggu(y.keadaan)) - Number(masihDitunggu(x.keadaan)) || y.telat - x.telat || y.tanggal.localeCompare(x.tanggal) || y.nomor.localeCompare(x.nomor)) };
}
export type BarisRinci = { baris: number; itemNo: string | null; nama: string; ganti: { no: string; nama: string } | null; rasio: Record<string, number>; kodePrincipal: string; saran: string; /** Sebab jumlahnya berbeda dari saran. */ alasan: string; dipesan: string; /** Satuan terkecil, untuk isian konfirmasi. */ dipesanN: number; /** Yang masih diharapkan datang seluruhnya. */ harapN: number; dikonfirmasi: string | null; dibatalkan: string; gudang: string | null; lpb: string; bonus: string; sisa: string; sisaN: number; lebih: string; harga: number | null; hargaLpb: number | null; hargaNaik: boolean; keadaan: "sesuai" | "tunggu" | "beda" };
export type LpbRinci = { lpbId: number; nomor: string; tanggal: string; ditentukan: boolean; gudang: "cocok" | "beda" | "belum"; barang: number };
export type RinciPesanan = { p: RingkasPesanan & { catatan: string; versi: string; konfirmasi: string | null; tutup: { alasan: string; nama: string } | null }; baris: BarisRinci[]; lpb: LpbRinci[]; lain: { nomor: string; itemNo: string; nama: string; jumlah: string }[]; /** Nilai barang yang datang: yang sesuai, dan yang masih perlu diperiksa (Q462). null = tanpa izin harga. */ nilai: { sesuai: number; periksa: number } | null;
    /** LPB pemasok atau divisi yang sama tanpa pesanan, untuk dipasangkan sendiri. */ calon: { lpbId: number; nomor: string; tanggal: string; barang: number; sama: number }[] };
export async function rinciPesanan(id: string, hariIni: string, a: Aktor): Promise<Tolak | RinciPesanan> {
    const s = await muatSemua(hariIni), p = s.pesanan.find((x) => x.id === id);
    if (!p) return TIDAK_ADA;
    const n = s.nilai.get(id)!, kode = p.isi.flatMap((b) => [b.kode, b.gantiItemNo].filter((x): x is string => x !== null)), lain = s.pasangan.lain.get(id) ?? [], idLpb = lpbPesanan(p, s.pasangan);
    const [m, prin, fisik] = await Promise.all([muatBarang([...kode, ...lain.map((l) => l.itemNo)]), baris<{ no: string; kode: string }>(sql`SELECT target_code AS no, source_code AS kode FROM principal_mapping WHERE kind = 'item' AND target_code = ANY(${sql.param(kode)}::text[]) ORDER BY updated_at, source_code DESC`), idLpb.length ? baris<{ lpbId: number; status: string; itemNo: string; n: number }>(sql`SELECT d.lpb_id::float8 AS "lpbId", d.status, b.item_no AS "itemNo", sum(b.baik + b.masalah)::float8 AS n FROM gudang_datang d JOIN gudang_datang_barang b ON b.datang_id = d.id WHERE d.lpb_id = ANY(${sql.param(idLpb)}::bigint[]) AND b.item_no IS NOT NULL GROUP BY 1, 2, 3`) : []]);
    const asal = new Map(prin.map((r) => [r.no, r.kode])), seluruh = new Map<string, number>();
    for (const l of [...s.pasangan.baris.values(), ...s.pasangan.lain.values(), s.pasangan.lepas].flat()) { const k = `${l.lpbId}|${l.itemNo}`; seluruh.set(k, bulat((seluruh.get(k) ?? 0) + l.jumlah)); }
    const rows = p.isi.map((b, i): BarisRinci => {
        const x = n.baris[i], l = s.pasangan.baris.get(`${id}|${b.baris}`) ?? [], brg = m.get(b.kode ?? ""), ganti = b.gantiItemNo ? m.get(b.gantiItemNo) : undefined, t = (q: number | null) => teksJumlah(q, brg ?? ganti);
        // Satu LPB bisa untuk beberapa pesanan; hitungan gudang per LPB hanya bisa dibandingkan bila barang itu seluruhnya milik pesanan ini.
        const f = fisik.filter((y) => l.some((z) => z.lpbId === y.lpbId) && (y.itemNo === b.kode || y.itemNo === b.gantiItemNo)), punya = f.length > 0 && l.every((z) => f.some((y) => y.lpbId === z.lpbId) && bulat(l.reduce((q, y) => q + (y.lpbId === z.lpbId && y.itemNo === z.itemNo ? y.jumlah : 0), 0)) === seluruh.get(`${z.lpbId}|${z.itemNo}`));
        return { baris: b.baris, itemNo: b.kode, nama: b.nama, ganti: b.gantiItemNo ? { no: b.gantiItemNo, nama: ganti?.nama ?? b.gantiItemNo } : null, rasio: (brg ?? ganti)?.rasio ?? {}, kodePrincipal: asal.get(b.kode ?? "") ?? "", saran: b.saran === null ? "" : t(b.saran)!, alasan: b.alasan ? ALASAN_BEDA[b.alasan] : "", dipesan: t(b.dipesan)!, dipesanN: b.dipesan, harapN: x.harap, dikonfirmasi: t(b.dikonfirmasi), dibatalkan: b.dibatalkan ? t(b.dibatalkan)! : "",
            gudang: punya ? t(f.reduce((q, y) => q + y.n, 0)) : null, lpb: x.diterima ? t(x.diterima)! : "", bonus: x.bonus ? t(x.bonus)! : "", sisa: x.sisa ? t(x.sisa)! : "", sisaN: x.sisa, lebih: x.lebih ? t(x.lebih)! : "", harga: a.harga ? b.harga : null, hargaLpb: a.harga ? x.hargaLpb : null, hargaNaik: a.harga && x.hargaNaik, keadaan: x.lebih > 0 || (a.harga && x.hargaNaik) ? "beda" : x.sisa > 0 ? "tunggu" : "sesuai" };
    });
    const semuaLpb = [...p.baris.flatMap((b) => s.pasangan.baris.get(`${id}|${b.baris}`) ?? []), ...lain], uang = (x: readonly BarisLpbBeli[]) => x.reduce((q, l) => q + l.jumlah * (l.harga ?? 0), 0);
    const beda = new Set(rows.filter((r) => r.keadaan === "beda").map((r) => r.baris)), periksa = Math.round(uang(p.baris.filter((b) => beda.has(b.baris)).flatMap((b) => s.pasangan.baris.get(`${id}|${b.baris}`) ?? [])) + uang(lain));
    const calon = new Map<number, { lpbId: number; nomor: string; tanggal: string; barang: number; sama: number }>();
    // Juga untuk pesanan yang sudah lengkap: kiriman berlebih lewat LPB lain dipasangkan dari sini, lalu terhitung lebih (Q460).
    if (n.keadaan !== "ditutup" && n.keadaan !== "batal") for (const l of s.pasangan.lepas) if (l.tanggal >= tambahHari(p.tanggal, -14)) { const c = calon.get(l.lpbId) ?? { lpbId: l.lpbId, nomor: l.nomor, tanggal: l.tanggal, barang: 0, sama: 0 }; c.barang++; if (kode.includes(l.itemNo)) c.sama++; calon.set(l.lpbId, c); }
    const satu = await baris<{ id: number }>(sql`SELECT DISTINCT lpb_id::float8 AS id FROM gudang_lpb WHERE pemasok = ${p.kepala.pemasok} AND lpb_id = ANY(${sql.param([...calon.keys()])}::bigint[])`), milik = new Set(satu.map((x) => x.id));
    return {
        p: { ...ringkas(p, s, lamaKirim(s)), selisih: tanpaHarga(n.selisih, a), catatan: p.kepala.catatan, versi: p.versi, konfirmasi: p.kepala.konfirmasiNama, tutup: p.kepala.tutupPada ? { alasan: p.kepala.tutupAlasan ?? "", nama: p.kepala.tutupNama ?? "" } : null }, baris: rows,
        lpb: idLpb.map((x): LpbRinci => { const l = semuaLpb.filter((y) => y.lpbId === x), f = fisik.find((y) => y.lpbId === x); return { lpbId: x, nomor: l[0].nomor, tanggal: l[0].tanggal, ditentukan: s.tetap.has(x), gudang: !f ? "belum" : f.status === "beda" ? "beda" : "cocok", barang: new Set(l.map((y) => y.itemNo)).size }; }).sort((x, y) => x.tanggal.localeCompare(y.tanggal)),
        lain: lain.map((l) => ({ nomor: l.nomor, itemNo: l.itemNo, nama: l.nama, jumlah: teksJumlah(l.jumlah, m.get(l.itemNo))! })), nilai: a.harga ? { sesuai: Math.round(uang(semuaLpb)) - periksa, periksa } : null,
        calon: [...calon.values()].filter((c) => c.sama > 0 || milik.has(c.lpbId)).sort((x, y) => y.sama - x.sama || y.tanggal.localeCompare(x.tanggal)).slice(0, 15),
    };
}

// ---------------------------------------------------------------- mencatat
/** Barang harus ada di Accurate, aktif, dan milik divisi itu. */
async function periksaBarang(kode: readonly string[], divisi: string, x: Pick<Tx, "select">): Promise<{ m: Map<string, Barang> } | { error: string }> {
    const m = await muatBarang(kode, x);
    for (const k of kode) {
        const b = m.get(k);
        if (!b) return { error: `Barang ${k} tidak ada di Accurate.` };
        if (!b.aktif) return { error: `${b.nama} sudah tidak aktif di Accurate.` };
        if (b.divisi !== divisi) return { error: `${b.nama} milik divisi ${b.divisi || "lain"}, bukan ${divisi}. Buat pesanan terpisah.` };
    }
    return { m };
}
export async function simpanPesanan(v: unknown, hariIni: string, a: Aktor): Promise<Tolak | { id: string; nomor: string }> {
    const u = uraiPesanan(v, hariIni);
    if ("error" in u) return tolak(400, u.error);
    const { baris: isi, ...kepala } = u.isi;
    if (!(await daftarDivisi({ divisi: null, kode: null })).includes(kepala.divisi)) return tolak(400, "Divisi tidak dikenal.");
    return db.transaction(async (tx): Promise<Tolak | { id: string; nomor: string }> => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('beli_pesanan'))`); // nomor berurutan, dan kiriman yang sama bergiliran
        const [ada] = await tx.select().from(beliPesanan).where(eq(beliPesanan.id, kepala.id));
        if (ada) {
            if (ada.olehId !== a.id) return BERUBAH;
            const lama = await tx.select().from(beliBaris).where(eq(beliBaris.pesananId, ada.id)).orderBy(asc(beliBaris.baris));
            return isiSama(ada, kepala) && lama.length === isi.length && isi.every((b, i) => isiSama(lama[i], { ...b, harga: a.harga ? b.harga : null })) ? { id: ada.id, nomor: ada.nomor } : SUDAH_ADA;
        }
        const c = await periksaBarang(isi.flatMap((b) => (b.itemNo ? [b.itemNo] : [])), kepala.divisi, tx);
        if ("error" in c) return tolak(400, c.error);
        const idS = isi.flatMap((b) => (b.sementaraId ? [b.sementaraId] : [])), sementara = new Map((idS.length ? await tx.select().from(barangSementara).where(and(inArray(barangSementara.id, idS), sql`${barangSementara.status} <> 'batal'`)) : []).map((s) => [s.id, s]));
        if (idS.some((x) => !sementara.has(x))) return tolak(400, "Ada barang baru yang sudah dibatalkan. Pilih ulang.");
        const awalan = `BL-${kepala.tanggal.slice(2, 4)}${kepala.tanggal.slice(5, 7)}-`, { rows: [r] } = await tx.execute(sql`SELECT coalesce(max(substring(nomor FROM 9)::int), 0) + 1 AS n FROM beli_pesanan WHERE starts_with(nomor, ${awalan})`), nomor = `${awalan}${String(r.n).padStart(4, "0")}`;
        await tx.insert(beliPesanan).values({ ...kepala, nomor, olehId: a.id, olehNama: a.nama, pada: new Date() });
        await tx.insert(beliBaris).values(isi.map((b, i) => ({ pesananId: kepala.id, baris: i + 1, itemNo: b.itemNo, sementaraId: b.sementaraId, nama: b.itemNo ? c.m.get(b.itemNo)!.nama : sementara.get(b.sementaraId!)!.nama, saran: b.saran, dipesan: b.dipesan, alasan: b.alasan, harga: a.harga ? b.harga : null })));
        await jejak(tx, "pesanan", kepala.id, "simpan", a, { nomor, divisi: kepala.divisi, pemasok: kepala.pemasok, baris: isi.length });
        return { id: kepala.id, nomor };
    });
}
type Obj = Record<string, unknown>;
/** Pesanan yang masih terbuka, dikunci; `versi` = keadaan yang dilihat orangnya. */
async function bukaPesanan(tx: Tx, id: string, versi: unknown): Promise<Tolak | { k: Kepala; b: BarisSimpan[] }> {
    const [k] = await tx.select().from(beliPesanan).where(eq(beliPesanan.id, id)).for("update");
    if (!k) return TIDAK_ADA;
    const b = await tx.select().from(beliBaris).where(eq(beliBaris.pesananId, id)).orderBy(asc(beliBaris.baris));
    if (susunVersi(k, b) !== versi) return BERUBAH;
    return k.status === "selesai" || k.status === "batal" ? tolak(409, "Pesanan ini sudah ditutup.") : { k, b };
}
/**
 * Jawaban principal (Q457, Q458, Q463): yang disanggupi per barang, barang penggantinya, dan tanggal janjinya. Bisa diperbarui selama pesanan terbuka; yang dipesan tidak berubah.
 * Yang disanggupi = seluruh yang akan datang untuk pesanan ini, jadi menggantikan pembatalan sebelumnya (tidak dikurangkan dua kali); pembatalannya tetap ada di riwayat.
 */
export async function konfirmasiPesanan(id: string, v: Obj, a: Aktor): Promise<Tolak | { id: string }> {
    const u = uraiKonfirmasi(v);
    if ("error" in u) return tolak(400, u.error);
    return jalankan(async (tx): Promise<Tolak | { id: string }> => {
        const s = await bukaPesanan(tx, id, v.versi);
        if ("galat" in s) return s;
        const { k, b } = s, isi = new Map(u.isi.baris.map((x) => [x.baris, x]));
        if (u.isi.janji && u.isi.janji < k.tanggal) return tolak(400, "Tanggal janji datang tidak boleh sebelum tanggal pesan.");
        if (b.some((x) => !isi.has(x.baris)) || isi.size !== b.length) return BERUBAH;
        const ganti = [...isi.values()].flatMap((x) => (x.ganti ? [x.ganti] : [])), c = await periksaBarang(ganti, k.divisi, tx);
        if ("error" in c) return tolak(400, c.error);
        for (const x of b) {
            const y = isi.get(x.baris)!;
            if (y.ganti && y.ganti === x.itemNo) return tolak(400, `${x.nama}: barang pengganti harus barang lain.`);
            await tx.update(beliBaris).set({ dikonfirmasi: y.dikonfirmasi, dibatalkan: 0, gantiItemNo: y.ganti }).where(and(eq(beliBaris.pesananId, id), eq(beliBaris.baris, x.baris)));
        }
        await tx.update(beliPesanan).set({ status: "dikonfirmasi", janji: u.isi.janji, nomorLuar: u.isi.nomorLuar || k.nomorLuar, konfirmasiNama: a.nama, konfirmasiPada: new Date() }).where(eq(beliPesanan.id, id));
        await jejak(tx, "pesanan", id, "konfirmasi", a, { sebelum: b.map((x) => ({ baris: x.baris, dikonfirmasi: x.dikonfirmasi, dibatalkan: x.dibatalkan, ganti: x.gantiItemNo })), sesudah: u.isi });
        return { id };
    });
}
/** Sisa satu barang tidak jadi dikirim (Q458). `sisa` dihitung ulang di sini supaya tidak membatalkan yang sudah datang. */
export async function batalkanSisa(id: string, v: Obj, hariIni: string, a: Aktor): Promise<Tolak | { id: string }> {
    const no = Number(v.baris), n = jumlah(v.jumlah), alasan = teks(v.alasan);
    if (!n) return tolak(400, "Isi jumlah yang dibatalkan.");
    if (alasan.length < 5) return tolak(400, "Tulis alasannya, minimal 5 huruf.");
    const sisa = (await muatSemua(hariIni)).nilai.get(id)?.baris.find((b) => b.baris === no)?.sisa;
    if (sisa === undefined) return TIDAK_ADA;
    if (n > sisa) return tolak(400, "Yang dibatalkan melebihi sisa yang belum datang.");
    return db.transaction(async (tx): Promise<Tolak | { id: string }> => {
        const s = await bukaPesanan(tx, id, v.versi);
        if ("galat" in s) return s;
        const x = s.b.find((b) => b.baris === no)!;
        await tx.update(beliBaris).set({ dibatalkan: bulat(x.dibatalkan + n) }).where(and(eq(beliBaris.pesananId, id), eq(beliBaris.baris, no)));
        await jejak(tx, "pesanan", id, "batalkan_sisa", a, { baris: no, nama: x.nama, jumlah: n, alasan });
        return { id };
    });
}
/** Pesanan ditutup: tidak ada lagi yang ditunggu. Yang belum pernah datang sama sekali dicatat batal. */
export async function tutupPesanan(id: string, v: Obj, hariIni: string, a: Aktor): Promise<Tolak | { status: string }> {
    const alasan = teks(v.alasan);
    if (alasan.length < 5) return tolak(400, "Tulis alasannya, minimal 5 huruf.");
    const ada = (await muatSemua(hariIni)).nilai.get(id);
    if (!ada) return TIDAK_ADA;
    return db.transaction(async (tx): Promise<Tolak | { status: string }> => {
        const s = await bukaPesanan(tx, id, v.versi);
        if ("galat" in s) return s;
        const status = ada.baris.some((b) => b.diterima > 0) ? "selesai" as const : "batal" as const;
        await tx.update(beliPesanan).set({ status, tutupAlasan: alasan, tutupNama: a.nama, tutupPada: new Date() }).where(eq(beliPesanan.id, id));
        await jejak(tx, "pesanan", id, "tutup", a, { status, alasan });
        return { status };
    });
}
/** Orang menentukan LPB ini untuk pesanan mana. `pesananId` kosong = bukan dari pesanan mana pun; `otomatis` = kembali dipasangkan sendiri. */
export async function pasangLpbBeli(v: Obj, a: Aktor): Promise<Tolak | { lpbId: number }> {
    const lpbId = Number(v.lpbId), pesananId = idSah(v.pesananId) || null, aktif = v.otomatis !== true;
    if (!Number.isSafeInteger(lpbId) || lpbId <= 0 || (v.pesananId && !pesananId)) return tolak(400, "LPB tidak dikenal.");
    return db.transaction(async (tx): Promise<Tolak | { lpbId: number }> => {
        const { rows: [l] } = await tx.execute(sql`SELECT min(nomor) AS nomor FROM gudang_lpb WHERE lpb_id = ${lpbId}`);
        if (!l?.nomor) return tolak(404, "LPB ini tidak ada di Accurate.");
        if (pesananId) {
            const [p] = await tx.select({ status: beliPesanan.status }).from(beliPesanan).where(eq(beliPesanan.id, pesananId)).for("update");
            if (!p) return TIDAK_ADA;
            if (p.status === "batal") return tolak(409, "Pesanan ini sudah batal, jadi LPB tidak bisa dipasangkan ke sini.");
        }
        const isi = { pesananId, aktif, olehNama: a.nama, pada: new Date() };
        await tx.insert(beliLpb).values({ lpbId, ...isi }).onConflictDoUpdate({ target: beliLpb.lpbId, set: isi });
        await jejak(tx, "lpb", String(lpbId), aktif ? "tentukan" : "otomatis", a, { nomor: l.nomor, pesananId });
        return { lpbId };
    });
}

export type HasilTempel = { baris: { itemNo: string; nama: string; divisi: string; rasio: Record<string, number>; jumlah: number }[]; gagal: string[] };
/** Tempelan Excel dikenali dari kode Accurate atau kode principal yang sudah dipetakan. Satuan yang tidak dikenal tidak ditebak. */
export async function kenaliTempelan(isi: unknown, divisi: string): Promise<Tolak | HasilTempel> {
    if (typeof isi === "string" && isi.length > 200_000) return tolak(400, "Tempelannya terlalu panjang. Tempel sebagian dulu.");
    const u = uraiTempelan(typeof isi === "string" ? isi : "");
    if (!u.baris.length && !u.gagal.length) return tolak(400, "Tempel dulu isinya: kode, jumlah, dan satuan.");
    if (u.baris.length > MAKS_BARIS) return tolak(400, `Paling banyak ${MAKS_BARIS} barang sekali tempel.`);
    const kode = [...new Set(u.baris.map((b) => b.kode))], peta = await baris<{ asal: string; no: string }>(sql`SELECT x.k AS asal, i.no FROM unnest(${sql.param(kode)}::text[]) AS x(k) JOIN item i ON i.no = x.k
        UNION SELECT m.source_code, m.target_code FROM principal_mapping m JOIN item i ON i.no = m.target_code JOIN branch b ON b.id = i.branch_id WHERE m.kind = 'item' AND m.source_code = ANY(${sql.param(kode)}::text[]) AND upper(btrim(b.name)) = ${divisi}`);
    const m = await muatBarang(peta.map((p) => p.no)), hasil: HasilTempel = { baris: [], gagal: u.gagal.map((g) => `${g}: jumlahnya tidak terbaca, tempel hanya kode, jumlah, dan satuan`) };
    for (const b of u.baris) {
        const cocok = [...new Set(peta.filter((p) => p.asal === b.kode).map((p) => p.no))], brg = cocok.length === 1 ? m.get(cocok[0]) : undefined;
        if (!brg) { hasil.gagal.push(`${b.kode}: ${cocok.length > 1 ? "cocok dengan beberapa barang" : "tidak dikenal"}`); continue; }
        const isiSatuan = b.satuan ? brg.rasio[b.satuan] : Object.keys(brg.rasio).length === 1 ? 1 : undefined, ada = hasil.baris.find((x) => x.itemNo === brg.no);
        if (!isiSatuan) { hasil.gagal.push(`${b.kode}: ${b.satuan ? `satuan ${b.satuan} tidak ada` : "tulis satuannya"} (${Object.keys(brg.rasio).join(", ") || "belum ada satuan di Accurate"})`); continue; }
        const n = bulat(b.jumlah * isiSatuan);
        if (ada) ada.jumlah = bulat(ada.jumlah + n); else hasil.baris.push({ itemNo: brg.no, nama: brg.nama, divisi: brg.divisi, rasio: brg.rasio, jumlah: n });
    }
    return hasil;
}

// ---------------------------------------------------------------- aturan dan target
const KOSONG = { kebutuhanHari: null, pengamanHari: null, kirimHari: null, minimum: null, kelipatan: null, minimumNilai: null, berhenti: false, alasan: "", bandingItemNo: null, bandingPersen: null };
/** Minimum pesanan (rupiah) hanya untuk yang boleh melihat harga. */
export async function daftarAturanBeli(a: Aktor): Promise<{ rows: (AturanBeli & { nama: string; diubahNama: string })[] }> {
    const rows = await db.select().from(beliAturan).orderBy(asc(beliAturan.jenis), asc(beliAturan.kode)), m = await muatBarang(rows.flatMap((r) => (r.jenis === "barang" ? [r.kode, ...(r.bandingItemNo ? [r.bandingItemNo] : [])] : [])));
    return { rows: rows.map((r) => ({ ...r, minimumNilai: a.harga ? r.minimumNilai : null, nama: r.jenis === "barang" ? m.get(r.kode)?.nama ?? r.kode : r.kode })) };
}
export async function simpanAturanBeli(v: unknown, a: Aktor): Promise<Tolak | { aturan: AturanBeli }> {
    const u = uraiAturanBeli(v);
    if ("error" in u) return tolak(400, u.error);
    const { jenis, kode, ...isi } = u.isi;
    if (jenis === "divisi" && !(await daftarDivisi({ divisi: null, kode: null })).includes(kode)) return tolak(400, "Divisi tidak dikenal.");
    if (jenis === "pemasok" && !(await daftarPemasok()).some((p) => p.pemasok === kode)) return tolak(400, "Pemasok ini belum pernah ada di LPB.");
    if (jenis === "barang") { const m = await muatBarang([kode, ...(isi.bandingItemNo ? [isi.bandingItemNo] : [])]); if (!m.has(kode) || (isi.bandingItemNo && !m.has(isi.bandingItemNo))) return tolak(400, "Barang tidak ditemukan di Accurate."); }
    return db.transaction(async (tx) => {
        const kunci = and(eq(beliAturan.jenis, jenis), eq(beliAturan.kode, kode)), [lama] = await tx.select().from(beliAturan).where(kunci).for("update");
        // Yang tidak boleh melihat harga tidak melihat minimum rupiahnya, jadi isiannya tidak boleh menghapus yang sudah ada.
        if (!a.harga) isi.minimumNilai = lama?.minimumNilai ?? null;
        const set = { ...isi, diubahNama: a.nama, diubahPada: new Date() };
        await tx.insert(beliAturan).values({ jenis, kode, ...set }).onConflictDoUpdate({ target: [beliAturan.jenis, beliAturan.kode], set });
        await jejak(tx, "aturan", `${jenis}/${kode}`, "simpan", a, { sebelum: lama ?? null, sesudah: isi });
        return { aturan: { ...u.isi, minimumNilai: a.harga ? isi.minimumNilai : null } };
    });
}
/** Stok pengaman yang diusulkan sistem disahkan orang (Q446); isian lain barang itu tidak berubah. */
export async function sahkanPengaman(v: unknown, a: Aktor): Promise<Tolak | { barang: number }> {
    const isi = (Array.isArray(v) ? v as Obj[] : []).map((x) => ({ kode: teks(x?.itemNo, 60), hari: Number(x?.hari) }));
    if (!isi.length || isi.length > 1000 || isi.some((x) => !x.kode || !Number.isInteger(x.hari) || x.hari < 0 || x.hari > 180)) return tolak(400, "Tidak ada usulan yang bisa disahkan.");
    const m = await muatBarang(isi.map((x) => x.kode)), sah = [...new Map(isi.filter((x) => m.has(x.kode)).map((x) => [x.kode, x])).values()];
    if (!sah.length) return tolak(400, "Barang tidak ditemukan di Accurate.");
    return db.transaction(async (tx) => {
        const pada = new Date();
        await tx.insert(beliAturan).values(sah.map((x) => ({ jenis: "barang" as const, kode: x.kode, ...KOSONG, pengamanHari: x.hari, diubahNama: a.nama, diubahPada: pada }))).onConflictDoUpdate({ target: [beliAturan.jenis, beliAturan.kode], set: { pengamanHari: sql`excluded.pengaman_hari`, diubahNama: a.nama, diubahPada: pada } });
        await jejak(tx, "aturan", "pengaman", "sahkan", a, sah);
        return { barang: sah.length };
    });
}
export async function simpanTarget(v: Obj, a: Aktor): Promise<Tolak | { nilai: number }> {
    const divisi = teks(v.divisi, 80).toUpperCase(), bulan = teks(v.bulan, 7), nilai = Number(v.nilai);
    if (!(await daftarDivisi({ divisi: null, kode: null })).includes(divisi)) return tolak(400, "Pilih divisinya.");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) return tolak(400, "Pilih bulannya.");
    if (!Number.isFinite(nilai) || nilai < 0 || nilai > 1e13) return tolak(400, "Isi nilai targetnya dalam rupiah.");
    return db.transaction(async (tx) => {
        const set = { nilai: Math.round(nilai), diubahNama: a.nama, diubahPada: new Date() };
        await tx.insert(beliTarget).values({ divisi, bulan, ...set }).onConflictDoUpdate({ target: [beliTarget.divisi, beliTarget.bulan], set });
        await jejak(tx, "target", `${divisi}/${bulan}`, "simpan", a, { nilai: set.nilai });
        return { nilai: set.nilai };
    });
}
