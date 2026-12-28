/*
 * Tujuan: Bahasa Pusat Aturan (owner Q824-Q833, Q845-Q852): kelompok, data yang bisa diperiksa, syarat JIKA dan DAN, tindakan, masa berlaku, dan pemeriksaan sebelum diajukan. Tindakannya paling jauh memberi tugas; tidak ada yang menahan transaksi.
 * Caller: ./{mesin,db,lihat,jalan,susun}, app/api/aturan, app/(dashboard)/aturan, lib/persetujuan. Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (geser), lib/tampil. Main Functions: KOLOM, bacaSyarat, kalimat, penuhi, mustahil, berlakuPada, kurangCoba, langkahAturan. Side Effects: tidak ada.
 */
import { geser } from "@/lib/hr/aturan";
import { tanggalWita } from "@/lib/tampil";

export const IZIN_ATURAN = { lihat: "aturan.view", susun: "aturan.susun", sahkan: "aturan.sahkan" } as const;
export const IZIN_ATURAN_SEMUA: readonly string[] = Object.values(IZIN_ATURAN);
export type AktorAturan = { id: string; nama: string; lihat: boolean; susun: boolean; sahkan: boolean };
export const aktorAturan = (u: { id: string; name?: string | null }, izin: ReadonlySet<string>): AktorAturan => ({ id: u.id, nama: u.name ?? u.id, lihat: IZIN_ATURAN_SEMUA.some((k) => izin.has(k)), susun: izin.has(IZIN_ATURAN.susun), sahkan: izin.has(IZIN_ATURAN.sahkan) });

export const KELOMPOK = {
    harga: "Harga, promo, dan bonus", kredit: "Kredit dan piutang", persediaan: "Persediaan", pembelian: "Pembelian", pembayaran: "Pembayaran", klaim: "Klaim dan dana marketing", retur: "Retur", setuju: "Persetujuan",
    kpi: "KPI dan insentif", kunjungan: "Kunjungan dan pengiriman", kasir: "Kasir dan penagihan", kasus: "Kasus antar bagian", karyawan: "Karyawan", dokumen: "Dokumen dan pemasok", buku: "Pemeriksaan dan tutup buku",
} as const;
export type Kelompok = keyof typeof KELOMPOK;
export const SUMBER = { surat: "Surat principal", sop: "SOP", keputusan: "Keputusan manajemen", kontrak: "Kontrak", tertulis: "Ketentuan tertulis", kebijakan: "Kebijakan internal" } as const;
export type JenisAsal = keyof typeof SUMBER;
export const TINDAKAN = {
    info: ["Keterangan", "Ditampilkan sebagai keterangan."],
    saran: ["Saran", "Ditampilkan sebagai usulan tindakan."],
    ingat: ["Peringatan", "Meminta orang memeriksanya."],
    tugas: ["Tugas", "Masuk ke Halaman Saya penerimanya sampai ditangani."],
} as const;
export type Tindakan = keyof typeof TINDAKAN;
export const STATUS_ATURAN = { draf: "Rancangan", ajukan: "Menunggu pengesahan", sah: "Disahkan", henti: "Dihentikan", batal: "Dibatalkan" } as const;
export type StatusAturan = keyof typeof STATUS_ATURAN;
export const STATUS_KECUALI = { usul: "Menunggu persetujuan", sah: "Berlaku", tolak: "Ditolak", cabut: "Dicabut" } as const;
export type StatusKecuali = keyof typeof STATUS_KECUALI;

// ---------------------------------------------------------------- data yang bisa diperiksa
export const OBJEK = { toko: ["Toko", "toko"], nota: ["Nota belum lunas", "nota"], barang: ["Barang", "barang"], utang: ["Faktur pembelian belum lunas", "faktur"] } as const;
export type Objek = keyof typeof OBJEK;
export type JenisKolom = "rp" | "hari" | "jumlah" | "persen" | "teks";
/** `pilih` = nilainya dipilih dari isi datanya; tanpa itu kodenya ditulis. */
export type Kolom = { nama: string; jenis: JenisKolom; ket?: string; pilih?: "divisi" | "kategori" | "area" | "pemasok" };
const DIVISI = { divisi: { nama: "Divisi", jenis: "teks", pilih: "divisi" } } as const satisfies Record<string, Kolom>;
const TOKO = { ...DIVISI, kategori: { nama: "Jenis pelanggan", jenis: "teks", pilih: "kategori" }, area: { nama: "Area", jenis: "teks", pilih: "area" } } as const satisfies Record<string, Kolom>;
/** Kuncinya nama kolom di kueri ./mesin dan tersimpan di syarat: jangan diganti. */
export const KOLOM: Record<Objek, Readonly<Record<string, Kolom>>> = {
    toko: {
        piutang: { nama: "Piutang belum lunas", jenis: "rp" }, nota: { nama: "Banyak nota belum lunas", jenis: "jumlah" }, umur: { nama: "Umur nota tertua", jenis: "hari", ket: "Kosong bila tidak punya nota belum lunas." }, lewat: { nama: "Paling lama lewat jatuh tempo", jenis: "hari", ket: "Kosong bila tidak ada nota yang lewat jatuh tempo." },
        batas: { nama: "Batas piutang", jenis: "rp", ket: "Kosong bila batasnya tidak dicentang di Accurate." }, pakai: { nama: "Batas piutang terpakai", jenis: "persen", ket: "Kosong bila batasnya tidak dicentang atau nol." },
        jual30: { nama: "Penjualan 30 hari", jenis: "rp", ket: "Dari faktur, sebelum PPN, belum dikurangi retur." }, jual90: { nama: "Penjualan 90 hari", jenis: "rp", ket: "Dari faktur, sebelum PPN, belum dikurangi retur." }, diam: { nama: "Lama tidak membeli", jenis: "hari", ket: "Kosong bila belum pernah tercatat membeli di aplikasi." },
        ...TOKO, kode: { nama: "Kode toko", jenis: "teks" },
    },
    nota: { sisa: { nama: "Sisa tagihan", jenis: "rp" }, umur: { nama: "Umur nota", jenis: "hari" }, lewat: { nama: "Lewat jatuh tempo", jenis: "hari", ket: "Kosong bila belum jatuh tempo." }, ...TOKO, toko: { nama: "Kode toko", jenis: "teks" } },
    barang: {
        stok: { nama: "Stok gudang utama", jenis: "jumlah", ket: "Dalam satuan terkecil." }, lain: { nama: "Stok gudang lain", jenis: "jumlah", ket: "Dalam satuan terkecil, termasuk barang rusak dan yang sedang dipindah." },
        jual30: { nama: "Terjual 30 hari", jenis: "jumlah", ket: "Dari faktur, dalam satuan terkecil, tanpa barang bonus." }, jual90: { nama: "Terjual 90 hari", jenis: "jumlah", ket: "Dari faktur, dalam satuan terkecil, tanpa barang bonus." },
        cukup: { nama: "Stok cukup untuk", jenis: "hari", ket: "Stok gudang utama dibagi rata-rata terjual 30 hari. Kosong bila tidak terjual." }, diam: { nama: "Lama tidak terjual", jenis: "hari", ket: "Kosong bila belum pernah tercatat terjual di aplikasi." },
        ...DIVISI, kode: { nama: "Kode barang", jenis: "teks" },
    },
    utang: { sisa: { nama: "Sisa utang", jenis: "rp" }, umur: { nama: "Umur faktur", jenis: "hari" }, tempo: { nama: "Hari menuju jatuh tempo", jenis: "hari", ket: "Kosong bila sudah lewat." }, lewat: { nama: "Lewat jatuh tempo", jenis: "hari", ket: "Kosong bila belum lewat." }, pemasok: { nama: "Pemasok", jenis: "teks", pilih: "pemasok" } },
};
export const OP_ANGKA = { min: "paling sedikit", maks: "paling banyak", sama: "sama dengan" } as const;
export const OP_TEKS = { salah: "salah satu dari", bukan: "selain" } as const;
export type Op = keyof typeof OP_ANGKA | keyof typeof OP_TEKS;
export type Syarat = { kolom: string; op: Op; nilai: number | string[] };
/** Isi satu catatan menurut nama kolomnya; null = tidak ada datanya. */
export type IsiCatatan = Record<string, number | string | null>;
export type Contoh = { ket: string; isi: IsiCatatan; kena: boolean };

export const BATAS_ATURAN = { syarat: 8, pilihan: 40, contoh: 10, nama: 100, pesan: 300, sumber: 200, ket: 500, kena: 2000, tugas: 200, kecualiHari: 366, tampil: 20 } as const;
const punya = <K extends string>(o: Readonly<Record<K, unknown>>) => (v: unknown): v is K => typeof v === "string" && Object.hasOwn(o, v);
export const kelompokSah = punya(KELOMPOK), sumberSah = punya(SUMBER), tindakanSah = punya(TINDAKAN), objekSah = punya(OBJEK), opAngka = punya(OP_ANGKA), opTeks = punya(OP_TEKS);
export const kolomDari = (o: Objek, k: unknown): Kolom | undefined => (typeof k === "string" && Object.hasOwn(KOLOM[o], k) ? KOLOM[o][k] : undefined);
export const baku = (t: string) => t.replace(/\s+/g, " ").trim().toUpperCase();
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});

/** `potongId` = versi sesudahnya yang menutup versi ini, `sampaiSemula` = tanggal selesainya sebelum ditutup. */
export type Potongan = { id: string; mulai: string; sampai: string | null; potongId: string | null; sampaiSemula: string | null };
type Ditutup = Pick<Potongan, "sampai" | "potongId" | "sampaiSemula">;
/** Versi sah yang ditutup oleh versi `id` yang mulai pada `mulai`: yang belum sempat mulai dihentikan (null), yang lain berhenti sehari sebelumnya. */
export function tutupVersi<T extends Potongan>(lama: readonly T[], id: string, mulai: string): { r: T; isi: Ditutup | null }[] {
    const kena = (x: T) => bertemu(x, { mulai, sampai: null }), diganti = new Set(lama.filter((x) => kena(x) && x.mulai >= mulai).map((x) => x.id));
    return lama.flatMap((r): { r: T; isi: Ditutup | null }[] => (diganti.has(r.id) ? [{ r, isi: null }] : kena(r) || (r.potongId && diganti.has(r.potongId)) ? [{ r, isi: { sampai: geser(mulai, -1), potongId: id, sampaiSemula: r.potongId ? r.sampaiSemula : r.sampai } }] : []));
}
/** Isi versi `l` sesudah versi yang menutupnya dihentikan sebelum mulai. `lain` = versi sah lain yang masih ada: yang paling dekat sesudah `l` tetap menutupnya, jadi tidak pernah ada dua versi yang berlaku bersamaan. */
export function bukaVersi(l: Potongan, lain: readonly Potongan[]): Ditutup {
    const nanti = lain.filter((x) => x.id !== l.id && x.mulai > l.mulai).sort((a, b) => a.mulai.localeCompare(b.mulai))[0], batas = nanti && geser(nanti.mulai, -1);
    return batas && (l.sampaiSemula === null || l.sampaiSemula > batas) ? { sampai: batas, potongId: nanti.id, sampaiSemula: l.sampaiSemula } : { sampai: l.sampaiSemula, potongId: null, sampaiSemula: null };
}

/** Membaca syarat dari isian maupun dari rancangan SuPer AI. Teks = yang salah. */
export function bacaSyarat(o: Objek, v: unknown): Syarat[] | string {
    if (!Array.isArray(v) || !v.length) return "Isi paling sedikit satu syarat.";
    if (v.length > BATAS_ATURAN.syarat) return `Paling banyak ${BATAS_ATURAN.syarat} syarat.`;
    const hasil: Syarat[] = [];
    for (const x of v.map(obj)) {
        const k = kolomDari(o, x.kolom), kolom = String(x.kolom);
        if (!k) return "Ada syarat yang datanya tidak dikenal.";
        if (k.jenis === "teks") {
            const isi = Array.isArray(x.nilai) ? [...new Set(x.nilai.filter((n): n is string => typeof n === "string").map(baku).filter(Boolean))].sort() : [];
            if (!opTeks(x.op) || !isi.length) return `Pilih isi untuk ${k.nama.toLowerCase()}.`;
            if (isi.length > BATAS_ATURAN.pilihan || isi.some((n) => n.length > 100)) return `Pilihan untuk ${k.nama.toLowerCase()} terlalu banyak. Paling banyak ${BATAS_ATURAN.pilihan}.`;
            hasil.push({ kolom, op: x.op, nilai: isi });
        } else {
            if (!opAngka(x.op) || typeof x.nilai !== "number" || !Number.isFinite(x.nilai) || Math.abs(x.nilai) > 1e13) return `Isi angka untuk ${k.nama.toLowerCase()}.`;
            hasil.push({ kolom, op: x.op, nilai: Math.round(x.nilai * 100) / 100 });
        }
    }
    return mustahil(o, hasil) ?? hasil;
}
/** Syarat yang tidak mungkin terpenuhi bersamaan, atau ditulis dua kali. null = tidak ada. */
export function mustahil(o: Objek, s: readonly Syarat[]): string | null {
    for (const kolom of new Set(s.map((x) => x.kolom))) {
        const per = s.filter((x) => x.kolom === kolom), nama = KOLOM[o][kolom].nama.toLowerCase();
        if (new Set(per.map((x) => x.op)).size < per.length) return `Syarat ${nama} ditulis dua kali.`;
        const nilai = (op: Op) => per.find((x) => x.op === op)?.nilai, sama = nilai("sama") as number | undefined, min = (nilai("min") ?? sama ?? -Infinity) as number, maks = (nilai("maks") ?? sama ?? Infinity) as number, salah = nilai("salah") as string[] | undefined, bukan = nilai("bukan") as string[] | undefined;
        if (min > maks || (sama !== undefined && (sama < min || sama > maks)) || (salah && bukan && salah.every((n) => bukan.includes(n)))) return `Syarat ${nama} saling bertentangan, jadi tidak akan pernah kena.`;
    }
    return null;
}
export const teksNilai = (k: Kolom, n: number | string | null): string => n === null || n === "" ? "Tidak ada data" : typeof n === "string" ? n : k.jenis === "rp" ? `${n < 0 ? "-" : ""}Rp ${Math.abs(n).toLocaleString("id-ID")}` : k.jenis === "hari" ? `${n.toLocaleString("id-ID")} hari` : k.jenis === "persen" ? `${n.toLocaleString("id-ID")}%` : n.toLocaleString("id-ID");
const atau = (x: readonly string[], kata: string) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")}${x.length > 2 ? "," : ""} ${kata} ${x.at(-1)}`);
export function kalimat(o: Objek, s: Syarat): string {
    const k = KOLOM[o][s.kolom];
    return Array.isArray(s.nilai) ? `${k.nama} ${s.op === "bukan" ? `selain ${atau(s.nilai, "dan")}` : s.nilai.length > 1 ? `salah satu dari ${atau(s.nilai, "atau")}` : s.nilai[0]}` : `${k.nama} ${OP_ANGKA[s.op as keyof typeof OP_ANGKA]} ${teksNilai(k, s.nilai)}`;
}
/** Hitungan yang sama dengan SQL di ./mesin, dipakai untuk contoh yang ditulis orang. Yang datanya kosong tidak pernah kena syarat angka. */
export const penuhi = (s: readonly Syarat[], isi: IsiCatatan): boolean => s.every((x) => {
    const v = isi[x.kolom] ?? null;
    if (Array.isArray(x.nilai)) return x.nilai.includes(baku(String(v ?? ""))) === (x.op === "salah");
    return typeof v === "number" && (x.op === "min" ? v >= x.nilai : x.op === "maks" ? v <= x.nilai : v === x.nilai);
});
export const samaSyarat = (a: readonly Syarat[], b: readonly Syarat[]) => { const u = (s: readonly Syarat[]) => JSON.stringify(s.map((x) => [x.kolom, x.op, x.nilai]).sort((p, q) => `${p[0]}${p[1]}`.localeCompare(`${q[0]}${q[1]}`))); return u(a) === u(b); };
/** Contoh tepat di batas tiap syarat angka (Q846), supaya penyusunnya melihat sendiri arti "paling sedikit" dan "paling banyak". */
export function contohBatas(o: Objek, s: readonly Syarat[]): { ket: string; kena: boolean }[] {
    const cocok: IsiCatatan = Object.fromEntries(s.map((x) => [x.kolom, Array.isArray(x.nilai) ? (x.op === "salah" ? x.nilai[0] : "LAINNYA") : x.nilai]));
    // Batas lain pada data yang sama tetap harus terpenuhi, jadi dipasang sesudah nilai utamanya.
    return s.filter((x) => !Array.isArray(x.nilai) && x.op !== "sama").flatMap((x) => { const k = KOLOM[o][x.kolom], n = x.nilai as number, luar = x.op === "min" ? n - 1 : n + 1, dalam = { ...cocok, [x.kolom]: n }; return [n, luar].map((nilai) => ({ ket: `${k.nama} ${teksNilai(k, nilai)}, syarat lain terpenuhi`, kena: penuhi(s, { ...dalam, [x.kolom]: nilai }) })); });
}

// ---------------------------------------------------------------- masa berlaku
export type Masa = { mulai: string; sampai: string | null };
export const berlakuPada = (r: Masa & { status: string }, tanggal: string) => r.status === "sah" && r.mulai <= tanggal && (r.sampai === null || tanggal <= r.sampai);
export const bertemu = (a: Masa, b: Masa) => a.mulai <= (b.sampai ?? "9999") && b.mulai <= (a.sampai ?? "9999");
/** Sehari sebelum, hari pertama, hari terakhir, dan sehari sesudahnya (Q846). */
export const ujiTanggal = (m: Masa): { tanggal: string; berlaku: boolean }[] => [geser(m.mulai, -1), m.mulai, ...(m.sampai ? [m.sampai, geser(m.sampai, 1)] : [])].filter((t, i, semua) => semua.indexOf(t) === i).map((tanggal) => ({ tanggal, berlaku: berlakuPada({ ...m, status: "sah" }, tanggal) }));
export type KeadaanAturan = Exclude<StatusAturan, "sah"> | "berlaku" | "nanti" | "habis";
export const keadaanAturan = (r: Masa & { status: StatusAturan }, hariIni: string): KeadaanAturan => (r.status !== "sah" ? r.status : r.mulai > hariIni ? "nanti" : r.sampai !== null && r.sampai < hariIni ? "habis" : "berlaku");
export const teksMasa = (m: Masa) => (m.sampai ? `${tanggalWita(m.mulai)} sampai ${tanggalWita(m.sampai)}` : `Mulai ${tanggalWita(m.mulai)}, tanpa tanggal akhir`);

// ---------------------------------------------------------------- percobaan
export type Percobaan = {
    pada: string; hariIni: string; diperiksa: number; kena: number; /** Tidak bisa dinilai karena datanya kosong. */ kosong: number; dikecualikan: number; contoh: { kunci: string; nama: string; isi: IsiCatatan }[];
    /** Dibandingkan versi yang sedang berlaku. */ lama: { tambah: number; kurang: number } | null; bentrok: { nomor: string; nama: string; kena: number; persis: boolean }[]; /** Contoh yang hasilnya tidak sesuai harapan penyusunnya. */ salah: string[];
};
/** Yang menahan pengajuan dan pengesahan. Kosong = boleh. Diputuskan hitungan ini, bukan AI (Q830, Q850). */
export function kurangCoba(c: Percobaan | null, tindakan: Tindakan): string[] {
    if (!c) return ["Aturannya belum dicoba terhadap data."];
    const maks = tindakan === "tugas" ? BATAS_ATURAN.tugas : BATAS_ATURAN.kena;
    return [
        ...c.salah.map((x) => `Contoh "${x}" hasilnya tidak sesuai harapan.`),
        ...c.bentrok.map((b) => (b.persis ? `Sama persis dengan ${b.nomor} (${b.nama}).` : `Bertabrakan dengan ${b.nomor} (${b.nama}) pada ${b.kena.toLocaleString("id-ID")} catatan. Persempit syaratnya, atau nyatakan aturan ini menggantikan aturan itu.`)),
        ...(c.kena > maks ? [`Kena ${c.kena.toLocaleString("id-ID")} catatan. Paling banyak ${maks.toLocaleString("id-ID")}${tindakan === "tugas" ? " untuk tugas" : ""}, supaya bisa ditindaklanjuti.`] : []),
    ];
}
export function kurangContoh(contoh: readonly Contoh[]): string | null {
    return !contoh.some((c) => c.kena) ? "Tulis paling sedikit satu contoh yang harus kena." : !contoh.some((c) => !c.kena) ? "Tulis paling sedikit satu contoh yang tidak boleh kena." : null;
}

// ---------------------------------------------------------------- siapa boleh apa
export type LangkahAturan = "ubah" | "ajukan" | "batal" | "tarik" | "putus" | "salin" | "henti" | "kecuali";
type Dasar = Masa & { status: StatusAturan; olehId: string; pemilikId: string; bolehKecuali: boolean };
export function langkahAturan(r: Dasar, a: AktorAturan, hariIni: string): LangkahAturan[] {
    const k = keadaanAturan(r, hariIni), milik = r.olehId === a.id, hidup = k === "berlaku" || k === "nanti";
    return [
        ...(k === "draf" && milik && a.susun ? ["ubah", "ajukan", "batal"] as const : []), ...(k === "ajukan" && milik ? ["tarik"] as const : []),
        // Penyusun tidak bisa mengesahkan rancangannya sendiri. Sebagai penanggung jawab ia juga tidak bisa menghentikan sendiri yang sudah disahkan orang lain.
        ...(k === "ajukan" && a.sahkan && !milik ? ["putus"] as const : []), ...(hidup && r.bolehKecuali && a.susun ? ["kecuali"] as const : []), ...(hidup && (a.sahkan || (r.pemilikId === a.id && !milik)) ? ["henti"] as const : []), ...(a.susun && k !== "draf" && k !== "ajukan" ? ["salin"] as const : []),
    ];
}
export const lihatAturan = (r: Pick<Dasar, "pemilikId">, a: AktorAturan) => a.lihat || r.pemilikId === a.id;

/** Pemeriksaan terakhir sesudah berlaku. `sebab` terisi = hasilnya tidak ditulis, dan yang tampil masih hasil sebelumnya. */
export type HasilJalan = { pada: string; diperiksa: number; kena: number; sebab: string };
