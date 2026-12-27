/*
 * Tujuan: Isi layar Dana Marketing (owner Q241-Q247): saldo tiap sumber dana, buku pemakaiannya, dokumen yang belum punya sumber, banding laporan principal, dan pilihan pemakaian.
 * Caller: app/api/dana, lib/profil-principal/lihat (klaimTerbaca), lib/super-ai/keahlian. Uji: ./dana-pg.test.ts. Dependensi: ./aturan, ./db, tabel dana_*, principal_barang, kas_bayar, off_potong_tagihan.
 * Main Functions: klaimTerbaca, daftarDana, rincianDana, dokumenDana, daftarPindah, pilihanDana, jumlahTugasDana. Side Effects: SELECT saja.
 */
import { sql } from "drizzle-orm";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { BATAS, JENIS_MUTASI, bandingkanLaporan, jumlahBuku, pilihanPakai, type BarangDorong, type Banding, type BarisDana, type Buku, type JenisMutasi, type Pilihan } from "./aturan";
import { LAIN, OFF_POTONG, UANG_SAMA, muatSumber, termasukAwal, wajibSumber, type Isi, type Kaitan, type SumberIni } from "./db";

/** Berapa dari 112 hari terakhir yang kwitansi toko dan potongan pembayaran pemasoknya sudah selesai dibaca dari Accurate. */
export async function klaimTerbaca(hariIni: string): Promise<{ lengkap: boolean; hari: number; semua: number }> {
    const [r] = await baris<{ semua: number; hari: number; bayar: boolean }>(sql`SELECT count(*)::int AS semua, (count(*) FILTER (WHERE EXISTS (SELECT 1 FROM dana_baca b WHERE b.jenis = 'toko' AND b.kunci = d::date::text)
            AND NOT EXISTS (SELECT 1 FROM kas_bayar k WHERE k.tanggal = d::date AND NOT EXISTS (SELECT 1 FROM dana_baca b WHERE b.jenis = 'beli' AND b.kunci = k.id::text))))::int AS hari, EXISTS (SELECT 1 FROM kas_bayar) AS bayar
        FROM generate_series(${hariIni}::date - 112, ${hariIni}::date - 1, interval '1 day') d`);
    return { lengkap: r.bayar && r.hari === r.semua, hari: r.bayar ? r.hari : 0, semua: r.semua };
}
const namaPrincipal = async () => new Map((await baris<{ code: string; nama: string }>(sql`SELECT code, name AS nama FROM principal`)).map((p) => [p.code, p.nama]));

// ---------------------------------------------------------------- ringkasan
export type Tugas = { kode: string; judul: string; ket: string; mendesak: boolean; bagian: "sumber" | "dokumen" | "pindah" | "pilihan"; sumberId?: string };
export type BarisSumber = SumberIni & { namaPrincipal: string };
export type IsiDana = { sumber: BarisSumber[]; total: Buku; tugas: Tugas[]; klaim: Awaited<ReturnType<typeof klaimTerbaca>>; principal: { code: string; nama: string; aktif: boolean }[]; /** Pengajuan data contoh yang tidak dihitung. */ contoh: number };
const belumBersumber = (isi: Isi) => { const ada = new Set(isi.kaitan.filter((k) => k.jenis === "off" && !k.abai).map((k) => k.rujukan)); return isi.off.filter((o) => !ada.has(o.id) && o.rencana + o.cadang + o.realisasi > 0); };
function tugasDari(isi: Isi, pindah: { menunggu: number }): Tugas[] {
    const t: Tugas[] = [], tanpa = belumBersumber(isi), kurang = isi.sumber.flatMap((s) => Object.entries(s.kurang).map(([id, n]) => ({ s, id, n })));
    for (const { s, id, n } of kurang) { const o = isi.off.find((x) => x.id === id), izin = isi.kaitan.find((k) => k.jenis === "off" && k.rujukan === id && k.izinNama); if (o && !(izin && n <= (izin.izinNilai ?? 0) + BATAS.rupiah)) t.push({ kode: `kurang:${id}`, judul: `Dana kurang ${rupiah(n)} untuk ${o.nomor}`, ket: `${s.nama}. ${o.cadang > 0 ? "Sudah disetujui OM, pembayarannya ditahan" : "Masih menunggu persetujuan"}.`, mendesak: o.cadang > 0, bagian: "dokumen", sumberId: s.id }); }
    if (pindah.menunggu) t.push({ kode: "pindah", judul: `${pindah.menunggu} permintaan pindah dana`, ket: "Menunggu keputusan penyetuju.", mendesak: true, bagian: "pindah" });
    if (tanpa.length) t.push({ kode: "tanpa", judul: `${tanpa.length} pengajuan belum punya sumber dana`, ket: `Nilainya ${rupiah(tanpa.reduce((n, o) => n + o.dm, 0))}. Pilih sumbernya. Selama belum dipilih, pembayarannya ditahan bila principalnya sudah memakai buku dana.`, mendesak: tanpa.some((o) => o.cadang > 0 && wajibSumber(isi, o)), bagian: "dokumen" });
    for (const s of isi.sumber) {
        const lebih = -(s.buku.tersedia + s.buku.cadang);
        if (s.aktif && lebih > BATAS.rupiah) t.push({ kode: `minus:${s.id}`, judul: `${s.nama} minus ${rupiah(lebih)}`, ket: "Yang sudah dibayar melebihi dananya. Catat dana masuknya, atau pindahkan dokumen yang salah sumber.", mendesak: true, bagian: "sumber", sumberId: s.id });
        if (!s.aktif || s.buku.tersedia <= 0) continue;
        if (s.masa === "hampir") t.push({ kode: `hampir:${s.id}`, judul: `${s.nama} hampir berakhir`, ket: `${rupiah(s.buku.tersedia)} belum terpakai, berakhir ${tanggalWita(s.berakhir)}.`, mendesak: true, bagian: "pilihan", sumberId: s.id });
        if (s.masa === "lewat") t.push({ kode: `lewat:${s.id}`, judul: `${s.nama} sudah lewat masa pakainya`, ket: `Masih tersisa ${rupiah(s.buku.tersedia)}. Minta perpanjangan, atau catat pengembaliannya lalu tutup.`, mendesak: false, bagian: "sumber", sumberId: s.id });
    }
    return t.sort((a, b) => Number(b.mendesak) - Number(a.mendesak));
}
const hitungPindah = async () => (await baris<{ menunggu: number }>(sql`SELECT count(*)::int AS menunggu FROM dana_pindah WHERE status = 'menunggu'`))[0];
export async function daftarDana(hariIni: string): Promise<IsiDana> {
    const [isi, p, klaim, principal, [c]] = await Promise.all([muatSumber(hariIni), hitungPindah(), klaimTerbaca(hariIni), baris<IsiDana["principal"][number]>(sql`SELECT code, name AS nama, is_active AS aktif FROM principal ORDER BY name`), baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM off_batch WHERE created_by = 'dummy-spv'`)]), nama = new Map(principal.map((x) => [x.code, x.nama]));
    return { sumber: isi.sumber.map((s) => ({ ...s, namaPrincipal: nama.get(s.principal) ?? s.principal })), total: jumlahBuku(isi.sumber.filter((s) => s.aktif).map((s) => s.buku)), tugas: tugasDari(isi, p), klaim, principal, contoh: c.n };
}
export async function jumlahTugasDana(hariIni: string): Promise<{ jumlah: number; mendesak: number }> {
    const [isi, p] = await Promise.all([muatSumber(hariIni), hitungPindah()]), t = tugasDari(isi, p);
    return { jumlah: t.length, mendesak: t.filter((x) => x.mendesak).length };
}

// ---------------------------------------------------------------- satu sumber dana
/** `nilai` positif = dana bertambah. `tahap` selain "tercatat" belum benar-benar keluar; "abai" tidak dihitung dan sebabnya ada di `ket`. */
export type BarisBuku = { id: string; tanggal: string; macam: string; nomor: string; ket: string; nilai: number; tahap: "tercatat" | "cadang" | "rencana" | "batal" | "abai"; oleh: string; /** Dana masuk yang bisa dibatalkan. */ mutasi?: JenisMutasi; bukti?: string; kaitan?: Pick<Kaitan, "jenis" | "rujukan" | "id">; /** Sudah dibayar: sumber dananya hanya bisa diganti penyetuju. */ terkunci?: boolean; /** Pengajuan yang dananya kurang. */ kurang?: number; izin?: { nama: string; alasan: string; nilai: number } };
export type LaporanIni = { id: string; nama: string; dari: string; sampai: string; saldoAkhir: number | null; olehNama: string; pada: string; baris: number; banding: Banding; /** Saldo menurut catatan kita pada hari terakhir laporan. */ saldoKita: number };
export type IsiRincian = { sumber: BarisSumber; buku: BarisBuku[]; laporan: LaporanIni[] };
const ISO = (k: ReturnType<typeof sql>) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
export async function rincianDana(id: string, hariIni: string): Promise<IsiRincian | null> {
    const isi = await muatSumber(hariIni), s = isi.sumber.find((x) => x.id === id);
    if (!s) return null;
    const [nama, mutasi, pindah, dok, laporan] = await Promise.all([namaPrincipal(),
        baris<{ id: string; jenis: JenisMutasi; tanggal: string; nilai: number; bukti: string; keterangan: string; oleh: string; batalNama: string | null; batalAlasan: string }>(sql`SELECT id::text AS id, jenis, tanggal::text AS tanggal, nilai::float8 AS nilai, bukti, keterangan, oleh_nama AS oleh, batal_nama AS "batalNama", batal_alasan AS "batalAlasan" FROM dana_mutasi WHERE sumber_id = ${id}::uuid`),
        baris<{ id: string; keluar: boolean; tanggal: string; nilai: number; bukti: string; alasan: string; oleh: string; lawan: string }>(sql`SELECT p.id::text AS id, p.dari_id = ${id}::uuid AS keluar, (p.putus_pada AT TIME ZONE 'Asia/Makassar')::date::text AS tanggal, p.nilai::float8 AS nilai, p.bukti, p.alasan, p.putus_nama AS oleh, s.nama AS lawan
            FROM dana_pindah p JOIN dana_sumber s ON s.id = CASE WHEN p.dari_id = ${id}::uuid THEN p.ke_id ELSE p.dari_id END WHERE p.status = 'disetujui' AND ${id}::uuid IN (p.dari_id, p.ke_id)`),
        baris<{ kaitanId: string; jenis: "toko" | "beli"; rujukan: string; nomor: string; tanggal: string; pihak: string; faktur: string; ket: string; nilai: number; oleh: string }>(sql`SELECT k.id::text AS "kaitanId", k.jenis, k.rujukan, coalesce(b.nomor, '') AS nomor, coalesce(b.tanggal, (k.pada AT TIME ZONE 'Asia/Makassar')::date)::text AS tanggal, coalesce(b.pihak, '') AS pihak, coalesce(b.faktur, '') AS faktur, coalesce(b.ket, '') AS ket, coalesce(b.nilai, 0)::float8 AS nilai, k.oleh_nama AS oleh
            FROM dana_kaitan k LEFT JOIN dana_baris b ON b.jenis = k.jenis AND k.rujukan = b.dokumen_id || ':' || b.urut WHERE k.batal_pada IS NULL AND k.jenis <> 'off' AND k.sumber_id = ${id}::uuid`),
        baris<{ id: string; nama: string; dari: string; sampai: string; saldoAkhir: number | null; isi: BarisDana[]; olehNama: string; pada: string }>(sql`SELECT id::text AS id, nama, dari::text AS dari, sampai::text AS sampai, saldo_akhir::float8 AS "saldoAkhir", baris AS isi, oleh_nama AS "olehNama", ${ISO(sql`pada`)} AS pada FROM dana_laporan WHERE sumber_id = ${id}::uuid AND batal_pada IS NULL ORDER BY sampai DESC, pada DESC LIMIT 6`)]);
    const perKaitan = new Map(isi.kaitan.map((k) => [k.id, k]));
    const buku: BarisBuku[] = [
        ...mutasi.map((m): BarisBuku => ({ id: m.id, tanggal: m.tanggal, macam: JENIS_MUTASI[m.jenis], nomor: m.bukti, ket: m.batalNama ? `Dibatalkan ${m.batalNama}: ${m.batalAlasan}` : m.keterangan, nilai: m.jenis === "kembali" ? -m.nilai : m.nilai, tahap: m.batalNama ? "batal" : "tercatat", oleh: m.oleh, mutasi: m.jenis, bukti: m.bukti })),
        ...pindah.map((p): BarisBuku => ({ id: p.id, tanggal: p.tanggal, macam: p.keluar ? "Dipindah keluar" : "Dipindah masuk", nomor: p.bukti, ket: `${p.keluar ? "Ke" : "Dari"} ${p.lawan}. ${p.alasan}`, nilai: p.keluar ? -p.nilai : p.nilai, tahap: "tercatat", oleh: p.oleh })),
        ...dok.map((d): BarisBuku => { const abai = perKaitan.get(d.kaitanId)?.abai ?? ""; return { id: d.kaitanId, tanggal: d.tanggal, macam: d.jenis === "beli" ? "Diganti principal" : "Kwitansi promo toko", nomor: d.nomor || "Dokumen tidak ada lagi di Accurate", ket: [abai, d.pihak, d.faktur, d.ket].filter(Boolean).join(". "), nilai: d.jenis === "beli" ? d.nilai : -d.nilai, tahap: abai ? "abai" : "tercatat", oleh: d.oleh, kaitan: { id: d.kaitanId, jenis: d.jenis, rujukan: d.rujukan } }; }),
        ...isi.kaitan.filter((k) => k.jenis === "off" && k.sumberId === id).flatMap((k): BarisBuku[] => {
            const o = isi.off.find((x) => x.id === k.rujukan);
            if (!o) return [{ id: k.id, tanggal: hariIni, macam: "OFF Program", nomor: "Pengajuan tidak ditemukan", ket: "", nilai: 0, tahap: "batal", oleh: k.cara, kaitan: { id: k.id, jenis: "off", rujukan: k.rujukan } }];
            const dasar = { nomor: o.nomor, ket: [o.program, `${o.toko} toko`].filter(Boolean).join(". "), oleh: k.cara === "otomatis" ? "Dipilih otomatis" : "Dipilih petugas", kaitan: { id: k.id, jenis: "off" as const, rujukan: o.id }, terkunci: !k.abai && o.dibayar > 0 }, kurang = s.kurang[o.id], izin = k.izinNama ? { izin: { nama: k.izinNama, alasan: k.izinAlasan, nilai: k.izinNilai ?? 0 } } : {};
            const lewat = Math.round((o.realisasi - k.realisasi) * 100) / 100, dibayar = { ...dasar, tanggal: o.dibayarPada ?? o.pada.slice(0, 10), macam: "OFF Program dibayar" };
            const mundur = s.awalPada !== null && o.harian.some((h) => h[0] !== null && h[0] < s.awalPada! && !termasukAwal(s, h));
            if (k.abai) return [{ ...dasar, id: k.id, tanggal: o.pada.slice(0, 10), macam: "OFF Program", ket: `${k.abai}. ${dasar.ket}`, nilai: -o.dm, tahap: "abai" }];
            return [...(k.realisasi ? [{ ...dibayar, ...(mundur ? { ket: `Ditransfer sebelum saldo awal tetapi baru dicatat sesudahnya, jadi tetap memotong. Bila sudah termasuk di saldo awal, minta koreksi penyetuju. ${dasar.ket}` } : {}), ...(k.realisasi < 0 ? { macam: "Dikembalikan toko", tanggal: o.balik.map(([h]) => h ?? "").sort().at(-1) || dibayar.tanggal } : {}), id: `${k.id}:r`, nilai: -k.realisasi, tahap: "tercatat" as const }] : []),
                ...(lewat > 0 ? [{ ...dibayar, id: `${k.id}:l`, ket: `Dibayar sebelum saldo awal, jadi sudah termasuk di dalamnya. ${dasar.ket}`, nilai: -lewat, tahap: "abai" as const }] : []),
                ...(o.cadang > 0 ? [{ ...dasar, ...izin, ...(kurang ? { kurang } : {}), id: `${k.id}:c`, tanggal: o.pada.slice(0, 10), macam: "Dicadangkan", nilai: -o.cadang, tahap: "cadang" as const }] : []),
                ...(o.rencana > 0 ? [{ ...dasar, ...izin, ...(kurang ? { kurang } : {}), id: `${k.id}:n`, tanggal: o.pada.slice(0, 10), macam: "Menunggu persetujuan", nilai: -o.rencana, tahap: "rencana" as const }] : [])];
        }),
    ].sort((a, b) => b.tanggal.localeCompare(a.tanggal) || a.macam.localeCompare(b.macam) || a.id.localeCompare(b.id));
    const kita = buku.filter((b) => b.tahap === "tercatat" && b.nilai !== 0).map((b) => ({ id: b.id, nomor: b.nomor, tanggal: b.tanggal, ket: b.ket, nilai: b.nilai }));
    return {
        sumber: { ...s, namaPrincipal: nama.get(s.principal) ?? s.principal }, buku,
        laporan: laporan.map(({ isi: l, ...r }) => {
            // Baris kita di sekitar tepi laporan ikut dicari pasangannya, tetapi yang di luar tanggal laporan tidak disebut hilang.
            const h = bandingkanLaporan(l, kita.filter((k) => k.tanggal >= tambahHari(r.dari, -BATAS.bedaHari) && k.tanggal <= tambahHari(r.sampai, BATAS.bedaHari)));
            return { ...r, baris: l.length, saldoKita: Math.round(kita.filter((k) => k.tanggal <= r.sampai).reduce((n, k) => n + k.nilai, 0) * 100) / 100, banding: { ...h, tidakDiPrincipal: h.tidakDiPrincipal.filter((k) => k.tanggal >= r.dari && k.tanggal <= r.sampai) } };
        }),
    };
}

// ---------------------------------------------------------------- dokumen dan sumbernya
export const JENIS_DOKUMEN = { off: "Pengajuan OFF Program", toko: "Kwitansi promo toko", beli: "Diganti principal" } as const;
export type BarisDokumen = { jenis: Kaitan["jenis"]; rujukan: string; nomor: string; tanggal: string; principal: string; pihak: string; ket: string; nilai: number; keadaan: string; kaitan: { id: string; sumberId: string; nama: string; kurang: number; izin: string | null; /** Sebab dokumennya tidak dihitung di sumber itu. */ abai: string } | null; /** Sudah memotong dana lewat pengajuan ini, jadi tidak boleh dipilih lagi. */ sudahDi: string; /** Sudah dibayar: sumber dananya hanya bisa diganti penyetuju. */ terkunci?: boolean };
const MAKS = 200;
export async function dokumenDana(jenis: Kaitan["jenis"], hariIni: string, saring: { principal: string; belum: boolean }): Promise<{ rows: BarisDokumen[]; jumlah: number; nilai: number }> {
    const isi = await muatSumber(hariIni), punya = new Map(isi.kaitan.filter((k) => k.jenis === jenis).map((k) => [k.rujukan, k])), sumber = new Map(isi.sumber.map((s) => [s.id, s]));
    const kaitan = (rujukan: string): BarisDokumen["kaitan"] => { const k = punya.get(rujukan), s = k && sumber.get(k.sumberId); return k && s ? { id: k.id, sumberId: s.id, nama: s.nama, kurang: jenis === "off" ? s.kurang[rujukan] ?? 0 : 0, izin: k.izinNama, abai: k.abai } : null; };
    const semua = jenis === "off" ? isi.off.filter((o) => o.rencana + o.cadang + o.dibayar > 0).map((o): BarisDokumen => ({ jenis, rujukan: o.id, nomor: o.nomor, tanggal: o.pada.slice(0, 10), principal: o.principal, pihak: `${o.toko} toko`, ket: o.program, nilai: o.dm, keadaan: o.cadang > 0 ? "Disetujui OM, belum dibayar" : o.realisasi > 0 ? "Sudah dibayar" : o.dibayar > 0 ? "Dikembalikan toko" : "Menunggu persetujuan", kaitan: kaitan(o.id), sudahDi: "", terkunci: o.dibayar > 0 && punya.get(o.id)?.abai === "" }))
        : (await baris<Omit<BarisDokumen, "jenis" | "kaitan" | "keadaan">>(sql`SELECT b.dokumen_id || ':' || b.urut AS rujukan, b.nomor, b.tanggal::text AS tanggal, b.principal, b.pihak, concat_ws('. ', nullif(b.faktur, ''), nullif(b.ket, ''), CASE WHEN NOT ${UANG_SAMA} THEN 'Faktur ini juga dipotong lewat pengajuan ' || o.nomor || ', pastikan bukan uang yang sama' END) AS ket, b.nilai::float8 AS nilai, CASE WHEN ${UANG_SAMA} THEN o.nomor ELSE '' END AS "sudahDi" FROM dana_baris b LEFT JOIN ${OFF_POTONG} ON o.faktur = upper(btrim(b.faktur)) AND b.jenis = 'toko' WHERE b.jenis = ${jenis}`)).map((b): BarisDokumen => ({ ...b, jenis, keadaan: "", kaitan: kaitan(b.rujukan) }));
    const rows = semua.filter((b) => (!saring.principal || b.principal === saring.principal) && (!saring.belum || ((!b.kaitan || b.kaitan.abai === LAIN) && !b.sudahDi))).sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.nomor.localeCompare(a.nomor) || a.rujukan.localeCompare(b.rujukan));
    return { rows: rows.slice(0, MAKS), jumlah: rows.length, nilai: rows.reduce((n, b) => n + b.nilai, 0) };
}

// ---------------------------------------------------------------- pemindahan
export type BarisPindah = { id: string; principal: string; dariId: string; dari: string; keId: string; ke: string; nilai: number; alasan: string; bukti: string; ketentuan: string; status: "menunggu" | "disetujui" | "ditolak" | "batal"; mintaId: string; mintaNama: string; mintaPada: string; putusNama: string | null; putusPada: string | null; putusCatatan: string;
    /** Yang sudah disetujui: saldo saat itu. Yang menunggu: saldo sekarang bila disetujui. */ saldo: { dariSebelum: number; dariSesudah: number; keSebelum: number; keSesudah: number } | null };
export async function daftarPindah(hariIni: string): Promise<{ rows: BarisPindah[] }> {
    const [r, isi] = await Promise.all([baris<Omit<BarisPindah, "saldo"> & { a: number | null; b: number | null; c: number | null; d: number | null }>(sql`SELECT p.id::text AS id, s.principal, p.dari_id::text AS "dariId", s.nama AS dari, p.ke_id::text AS "keId", t.nama AS ke, p.nilai::float8 AS nilai, p.alasan, p.bukti, s.ketentuan, p.status, p.minta_id AS "mintaId", p.minta_nama AS "mintaNama", ${ISO(sql`p.minta_pada`)} AS "mintaPada",
        p.putus_nama AS "putusNama", ${ISO(sql`p.putus_pada`)} AS "putusPada", p.putus_catatan AS "putusCatatan", p.dari_sebelum::float8 AS a, p.dari_sesudah::float8 AS b, p.ke_sebelum::float8 AS c, p.ke_sesudah::float8 AS d FROM dana_pindah p JOIN dana_sumber s ON s.id = p.dari_id JOIN dana_sumber t ON t.id = p.ke_id ORDER BY p.status <> 'menunggu', p.minta_pada DESC LIMIT 200`), muatSumber(hariIni)]);
    const kini = new Map(isi.sumber.map((s) => [s.id, s.buku.tersedia])), n2 = (n: number) => Math.round(n * 100) / 100;
    return { rows: r.map(({ a, b, c, d, ...p }) => { const [x, y] = [kini.get(p.dariId) ?? 0, kini.get(p.keId) ?? 0]; return { ...p, saldo: p.status === "menunggu" ? { dariSebelum: x, dariSesudah: n2(x - p.nilai), keSebelum: y, keSesudah: n2(y + p.nilai) } : a === null ? null : { dariSebelum: a, dariSesudah: b!, keSebelum: c!, keSesudah: d! } }; }) };
}

// ---------------------------------------------------------------- pilihan pemakaian (Q244, Q247)
export type IsiPilihan = { pilihan: Pilihan[]; barang: number; sampai: string | null };
/** Untung kotor barang memakai harga beli terakhir dan belum memuat penggantian principal, sama seperti di Profil Principal. */
export async function pilihanDana(principal: string, dana: number, potongan: number, hari: number, angka: boolean): Promise<IsiPilihan> {
    const [b, [s]] = await Promise.all([baris<{ itemNo: string; nama: string; dpp28: number; qty28: number; harga: number | null; stok: number; tokoBerhenti: number }>(sql`SELECT item_no AS "itemNo", nama, dpp28::float8 AS dpp28, qty28::float8 AS qty28, harga::float8 AS harga, stok::float8 AS stok, toko_berhenti AS "tokoBerhenti" FROM principal_barang WHERE principal = ${principal}`),
        baris<{ t: string | null }>(sql`SELECT max(sampai)::text AS t FROM principal_angka WHERE periode = '28h'`)]);
    const barang = b.map((x): BarangDorong => ({ itemNo: x.itemNo, nama: x.nama, dpp28: x.dpp28, stokNilai: x.stok * (x.harga ?? 0), cukupHari: x.qty28 > 0 ? Math.floor(x.stok / (x.qty28 / 28) + 1e-9) : null, margin: x.harga !== null && x.dpp28 > 0 && x.qty28 > 0 ? 1 - (x.harga * x.qty28) / x.dpp28 : null, tokoBerhenti: x.tokoBerhenti }));
    const pilihan = pilihanPakai(dana, potongan, hari, barang);
    // Harga beli dan untung hanya untuk yang berizin angka; pilihannya tetap sama.
    return { pilihan: angka ? pilihan : pilihan.map((p) => ({ ...p, untung: null, barang: p.barang.map((x) => ({ ...x, stokNilai: 0, margin: null })) })), barang: b.length, sampai: s?.t ?? null };
}
