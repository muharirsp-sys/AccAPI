/*
 * Tujuan: Aturan murni Gaji (owner Q372-Q378, Q380-Q384, Q395-Q405): izin, cara hitung komponen, hitungan satu orang satu periode, pemeriksaan sebelum disahkan, urutan status, perbandingan dengan hitungan perusahaan, pembagian insentif, dan simulasi.
 *   Tidak ada tarif bawaan: pajak, iuran, upah lembur, dan potongan mengikuti komponen yang diisi HRD. Gaji tidak masuk SPPD (Q379 ditolak owner).
 * Caller: lib/rbac, lib/gaji/*, app/api/gaji, app/(dashboard)/{gaji,saya}. Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (status hari). Main Functions: nilaiPada, hitungOrang, periksaOrang, bandingkan, bagiHak, bedaSlip. Side Effects: tidak ada.
 */
import type { StatusHari } from "../hr/aturan";

export const IZIN_GAJI = { lihat: "gaji.lihat", kelola: "gaji.kelola", periksa: "gaji.periksa", sahkan: "gaji.sahkan", unduh: "gaji.unduh", bayar: "gaji.bayar" } as const;
export const IZIN_GAJI_SEMUA: readonly string[] = Object.values(IZIN_GAJI);

export const GOLONGAN = { hasil: "Penghasilan", potong: "Potongan", beban: "Ditanggung perusahaan" } as const;
export type Golongan = keyof typeof GOLONGAN;
export const CARA = { tetap: "Nilai tetap sebulan", hari: "Per hari", telat: "Per menit terlambat", lembur: "Per jam lembur", persen: "Persen dari komponen lain", isian: "Diisi tiap bulan", angsuran: "Angsuran", insentif: "Insentif Sales" } as const;
export type Cara = keyof typeof CARA;
/** Keadaan hari yang bisa dipakai menghitung komponen per hari. */
export const HARI_HITUNG = { hadir: "Hadir", telat: "Terlambat", cuti: "Cuti", izin: "Izin", sakit: "Sakit", belum: "Tanpa catatan" } as const satisfies Partial<Record<StatusHari, string>>;
export type HariHitung = keyof typeof HARI_HITUNG;
/** `bagi` = dihitung sesuai hari kerjanya bila masuk, keluar, atau berubah nilai di tengah periode. `dari` = komponen dasar. `wajib` = harus diisi tiap bulan, hanya untuk jabatan yang disebut bila ada. `jabatan` = lazimnya hanya untuk jabatan itu; yang lain ditanyakan saat pemeriksaan. `berhenti` = komponennya tidak dipakai lagi. */
export type Aturan = { berhenti?: boolean; bagi?: boolean; hari?: HariHitung[]; dari?: string[]; pembagi?: number | null; kali?: { sampai: number | null; kali: number }[]; batas?: number | null; wajib?: boolean; jabatan?: string[] };
export type VersiAturan = { komponenId: string; cara: Cara; aturan: Aturan; mulai: string; urut: number };
export type Komponen = { id: string; nama: string; golongan: Golongan; urut: number };
export const LINGKUP = { semua: "Semua karyawan", bagian: "Satu bagian", jabatan: "Satu jabatan", orang: "Satu orang" } as const;
export type Lingkup = keyof typeof LINGKUP;
/** `nilai` kosong = nilai khusus di lingkup itu berhenti. `pokok` = jumlah seluruh angsuran; `pinjaman` = penanda satu pinjaman, tetap sama walau cicilannya diganti di tengah jalan. */
export type NilaiKomponen = { id: string; komponenId: string; lingkup: Lingkup; lingkupId: string | null; nilai: number | null; pokok: number | null; pinjaman: string | null; mulai: string; selesai: string | null; urut: number };

export const STATUS_GAJI = { draf: "Draf", diperiksa: "Sudah diperiksa", disetujui: "Disetujui", siap: "Siap dibayarkan", proses: "Sedang dibayar", bank: "Menunggu bank", gagal: "Pembayaran gagal", terbayar: "Terbayar" } as const;
export type StatusGaji = keyof typeof STATUS_GAJI;
/** Langkah yang sah dari tiap status. Yang sudah disahkan tidak pernah kembali (Q377): koreksinya penyesuaian di periode berikutnya. */
export const LANGKAH = {
    periksa: { dari: ["draf"], ke: "diperiksa", izin: "periksa", nama: "Tandai sudah diperiksa" }, kembalikan: { dari: ["diperiksa"], ke: "draf", izin: "periksa", nama: "Kembalikan ke draf" },
    sahkan: { dari: ["diperiksa"], ke: "disetujui", izin: "sahkan", nama: "Sahkan" }, siapkan: { dari: ["disetujui"], ke: "siap", izin: "sahkan", nama: "Nyatakan siap dibayarkan" },
    bayar: { dari: ["siap", "gagal"], ke: "proses", izin: "bayar", nama: "Mulai pembayaran" }, kirim: { dari: ["proses"], ke: "bank", izin: "bayar", nama: "Sudah dikirim ke bank" },
    terbayar: { dari: ["proses", "bank"], ke: "terbayar", izin: "bayar", nama: "Tandai terbayar" }, gagal: { dari: ["proses", "bank"], ke: "gagal", izin: "bayar", nama: "Tandai gagal" },
} as const satisfies Record<string, { dari: readonly StatusGaji[]; ke: StatusGaji; izin: keyof typeof IZIN_GAJI; nama: string }>;
export type Langkah = keyof typeof LANGKAH;
export const bolehLangkah = (l: Langkah, s: StatusGaji) => (LANGKAH[l].dari as readonly StatusGaji[]).includes(s);
export const TERKUNCI: readonly StatusGaji[] = ["disetujui", "siap", "proses", "bank", "gagal", "terbayar"];
/** Slip dibuka untuk karyawan sesudah gajinya siap dibayarkan. */
export const SLIP_TERBUKA: readonly StatusGaji[] = ["siap", "proses", "bank", "gagal", "terbayar"];
/** Keadaan satu periode dari status orang-orangnya (Q380). */
export function statusPeriode(s: Partial<Record<StatusGaji, number>>): string {
    const ada = (Object.keys(STATUS_GAJI) as StatusGaji[]).filter((k) => s[k]);
    if (!ada.length) return "Belum dihitung";
    if (ada.length === 1) return STATUS_GAJI[ada[0]];
    return s.terbayar ? "Sebagian terbayar" : `Sebagian ${STATUS_GAJI[ada[ada.length - 1]].toLowerCase()}`;
}

export const rupiah = (n: number) => `${n < 0 ? "-" : ""}Rp ${Math.abs(Math.round(n)).toLocaleString("id-ID")}`;
const angka = (n: number, desimal = 2) => n.toLocaleString("id-ID", { maximumFractionDigits: desimal });

// ---------------------------------------------------------------- nilai yang berlaku
export type Letak = { karyawanId: string; bagianId: string | null; jabatanId: string | null };
const TINGKAT: readonly Lingkup[] = ["orang", "jabatan", "bagian", "semua"];
type NilaiAda = NilaiKomponen & { nilai: number };
/** Nilai untuk satu orang mengalahkan nilai jabatannya, lalu bagiannya, lalu nilai semua karyawan. Di tingkat yang sama yang mulainya paling baru, lalu yang terakhir diajukan. Nilai yang dihentikan membuka tingkat di bawahnya. */
export function nilaiPada(nilai: readonly NilaiKomponen[], komponenId: string, o: Letak, t: string): NilaiAda | null {
    const per = new Map<Lingkup, NilaiKomponen>();
    for (const n of nilai) {
        if (n.komponenId !== komponenId || n.mulai > t || (n.selesai && n.selesai < t)) continue;
        if (n.lingkup !== "semua" && n.lingkupId !== (n.lingkup === "orang" ? o.karyawanId : n.lingkup === "jabatan" ? o.jabatanId : o.bagianId)) continue;
        const r = per.get(n.lingkup);
        if (!r || n.mulai > r.mulai || (n.mulai === r.mulai && n.urut > r.urut)) per.set(n.lingkup, n);
    }
    for (const l of TINGKAT) { const n = per.get(l); if (n && n.nilai !== null) return n as NilaiAda; }
    return null;
}
/** Aturan yang berlaku pada tanggal itu; perubahan yang mulai sesudahnya tidak ikut menghitung periode lama (Q377). */
export const aturanPada = (versi: readonly VersiAturan[], komponenId: string, t: string) => versi.filter((v) => v.komponenId === komponenId && v.mulai <= t).sort((a, b) => b.mulai.localeCompare(a.mulai) || b.urut - a.urut)[0] ?? null;

// ---------------------------------------------------------------- hitungan satu orang
/** `kerja` = hari kerja menurut jadwalnya; `aktif` = masih dalam masa kerjanya. */
export type HariGaji = Letak & { tanggal: string; kerja: boolean; aktif: boolean; status: StatusHari | null; telat: number };
export type HakGaji = { id: string; nama: string; bulan: string; nilai: number; pph: number };
export type Koreksi = { id: string; nama: string; nilai: number; asal: string; alasan: string };
/** `lembur` = satu baris per hari (lemburPerHari). `angsur` = yang sudah terpotong per pinjaman. */
export type Masukan = { hari: readonly HariGaji[]; lembur: readonly { tanggal: string; menit: number }[]; isian: ReadonlyMap<string, number>; angsur: ReadonlyMap<string, number>; hak: readonly HakGaji[]; koreksi: readonly Koreksi[] };
export type Baris = { komponenId: string | null; nama: string; golongan: Golongan; cara: Cara | "koreksi" | "pph"; nilai: number; dasar: string; rinci?: { nama: string; nilai: number }[]; pinjamanId?: string };
export type Kurang = { komponenId: string; nama: string; sebab: string };
export type Hasil = { baris: Baris[]; hasil: number; potong: number; beban: number; bersih: number; kurang: Kurang[] };
export type KomponenPakai = Komponen & { versi: VersiAturan };

const JAM = 60;
/** Selesai yang lebih awal dari mulai berarti lewat tengah malam. */
export const lamaMenit = (mulai: string, selesai: string) => { const n = (t: string) => Number(t.slice(0, 2)) * JAM + Number(t.slice(3, 5)), d = n(selesai) - n(mulai); return d > 0 ? d : d + 24 * JAM; };
/** Menit lembur tiap tanggal dari semua pengajuannya. Jam yang tercatat di dua pengajuan hanya dihitung sekali, juga bila yang satu lewat tengah malam. */
export function lemburPerHari(ajuan: readonly { tanggal: string; mulai: string; selesai: string }[]): { tanggal: string; menit: number }[] {
    const rentang = ajuan.map((j) => { const a = Date.parse(j.tanggal) / 60_000 + (lamaMenit("00:00", j.mulai) % (24 * JAM)); return { t: j.tanggal, a, b: a + lamaMenit(j.mulai, j.selesai) }; }).sort((p, q) => p.a - q.a), per = new Map<string, number>();
    let ujung = 0;
    for (const { t, a, b } of rentang) { const n = Math.max(0, b - Math.max(a, ujung)); if (n) per.set(t, (per.get(t) ?? 0) + n); ujung = Math.max(ujung, b); }
    return [...per].map(([tanggal, menit]) => ({ tanggal, menit }));
}
type NilaiPinjaman = { mulai: string; selesai: string | null; urut: number; nilai: number | null; pokok: number | null; terpotong: number };
/** Pinjaman satu orang yang diteruskan nilai baru: yang masih berjalan saat nilai itu mulai, atau yang langsung menggantikannya sesudah itu. Supaya yang sudah terpotong tidak terulang, pinjaman yang belum lunas tidak pernah langsung berganti menjadi pinjaman lain.
 *  Hanya penghentian yang sedang berlaku yang memisahkan pinjaman. Yang bertanggal sama digantikan nilai barunya, dan yang sementara tidak mengakhiri pinjaman; keduanya tidak dihitung. */
export function pinjamanJalan<T extends NilaiPinjaman>(rows: readonly T[], mulai: string): T | null {
    const jalan = (n?: T) => (n && n.nilai !== null && n.pokok !== null && n.terpotong < n.pokok ? n : null), urut = rows.filter((n) => n.nilai !== null || (!n.selesai && n.mulai !== mulai)).sort((p, q) => (p.mulai === q.mulai ? p.urut - q.urut : p.mulai < q.mulai ? -1 : 1));
    const dulu = urut.filter((n) => n.mulai <= mulai), nanti = urut.filter((n) => n.mulai > mulai && n.nilai !== null), kini = dulu.filter((n) => !n.selesai || n.selesai >= mulai).at(-1);
    return (kini && kini.nilai === null ? null : jalan(kini) ?? jalan(dulu.filter((n) => n.nilai !== null).at(-1))) ?? jalan(nanti.filter((n) => n.mulai === nanti[0].mulai).at(-1));
}
/** Jam lembur sesudah dikalikan menurut tingkatnya, dihitung per hari: misalnya jam pertama 1,5 kali dan selebihnya 2 kali. */
export function jamTerhitung(menit: number, kali: readonly { sampai: number | null; kali: number }[] | undefined): number {
    if (!kali?.length) return menit / JAM;
    let sisa = menit / JAM, lalu = 0, r = 0;
    for (const k of kali) { const lebar = k.sampai === null ? sisa : Math.min(sisa, Math.max(0, k.sampai - lalu)); r += lebar * k.kali; sisa -= lebar; lalu = k.sampai ?? lalu; if (sisa <= 0) break; }
    return r;
}
/** Komponen persen hanya boleh memakai komponen yang bukan persen, dan lembur hanya komponen tetap, supaya tidak ada hitungan berputar. Hasilnya bulat rupiah per komponen.
 *  Potongan disimpan positif; yang diterima = penghasilan dikurangi potongan. */
export function hitungOrang(komponen: readonly KomponenPakai[], nilai: readonly NilaiKomponen[], m: Masukan): Hasil {
    // Yang sudah keluar masih bisa menerima insentif atau koreksi yang tertinggal, tetapi tidak komponen rutinnya.
    const aktif = m.hari.filter((h) => h.aktif), akhir = aktif.at(-1), ujung = akhir ?? m.hari.at(-1), baris: Baris[] = [], kurang: Kurang[] = [], jadi = new Map<string, number>(), utuh = new Map<string, number>();
    const pakai = [...komponen].sort((a, b) => a.urut - b.urut || a.nama.localeCompare(b.nama));
    const catat = (k: KomponenPakai, n: number, dasar: string, x: Partial<Baris> = {}) => { const v = Math.round(n); jadi.set(k.id, v); if (v !== 0 || x.rinci?.length) baris.push({ komponenId: k.id, nama: k.nama, golongan: k.golongan, cara: k.versi.cara, nilai: v, dasar, ...x }); };
    for (const tahap of [["tetap"], ["hari", "telat", "lembur", "isian", "angsuran", "insentif"], ["persen"]] as const) for (const k of pakai) {
        const { cara, aturan: a } = k.versi;
        if (!(tahap as readonly Cara[]).includes(cara)) continue;
        const pada = (h: HariGaji) => nilaiPada(nilai, k.id, h, h.tanggal), kini = akhir ? pada(akhir) : null, tanpa = (sebab: string) => kurang.push({ komponenId: k.id, nama: k.nama, sebab });
        if (cara === "tetap") {
            const kerja = m.hari.filter((h) => h.kerja), masuk = kerja.filter((h) => h.aktif);
            if (kini) utuh.set(k.id, kini.nilai);
            if (!a.bagi || !kerja.length) { if (kini) catat(k, kini.nilai, "Nilai sebulan"); continue; }
            // Dijumlah per kelompok nilai, supaya sebulan penuh tepat sama dengan nilainya tanpa sisa pembulatan.
            const per = new Map<number, number>();
            for (const h of masuk) { const n = pada(h)?.nilai; if (n !== undefined) per.set(n, (per.get(n) ?? 0) + 1); }
            if (per.size) catat(k, [...per].reduce((s, [n, d]) => s + (n * d) / kerja.length, 0), per.size === 1 && masuk.length === kerja.length && [...per.values()][0] === kerja.length ? "Nilai sebulan" : [...per].map(([n, d]) => `${d} dari ${kerja.length} hari kerja dari ${rupiah(n)}`).join(", "));
        } else if (cara === "hari" || cara === "telat") {
            const per = new Map<number, number>();
            for (const h of aktif) { const n = cara === "telat" ? h.telat : h.status && (a.hari ?? []).includes(h.status as HariHitung) ? 1 : 0, v = n ? pada(h)?.nilai : undefined; if (v !== undefined) per.set(v, (per.get(v) ?? 0) + n); }
            if (per.size) catat(k, [...per].reduce((s, [n, d]) => s + n * d, 0), [...per].map(([n, d]) => `${angka(d)} ${cara === "telat" ? "menit terlambat" : "hari"} dari ${rupiah(n)}`).join(", "));
        } else if (cara === "lembur") {
            const menit = m.lembur.reduce((s, l) => s + l.menit, 0);
            if (!menit) continue;
            const jam = m.lembur.reduce((s, l) => s + jamTerhitung(l.menit, a.kali), 0), dari = a.dari ?? [], upah = dari.length ? dari.reduce((s, id) => s + (utuh.get(id) ?? 0), 0) / (a.pembagi || 1) : kini?.nilai;
            if (!upah) { tanpa("Ada lembur, tetapi upah per jamnya belum diisi"); continue; }
            catat(k, jam * upah, `${angka(menit / JAM)} jam lembur${Math.abs(jam - menit / JAM) > 1e-9 ? `, dihitung ${angka(jam)} jam` : ""} dari ${rupiah(upah)}`);
        } else if (cara === "isian") {
            const n = m.isian.get(k.id);
            if (n === undefined) { if (a.wajib && akhir && (!a.jabatan?.length || a.jabatan.includes(akhir.jabatanId ?? ""))) tanpa("Belum diisi untuk bulan ini"); } else catat(k, n, "Diisi untuk periode ini");
        } else if (cara === "angsuran") {
            if (!kini) continue;
            const sudah = kini.pinjaman ? m.angsur.get(kini.pinjaman) ?? 0 : 0, n = Math.max(0, kini.pokok === null ? kini.nilai : Math.min(kini.nilai, kini.pokok - sudah));
            if (n) catat(k, n, kini.pokok === null ? "Angsuran sebulan" : `Sisa sesudah ini ${rupiah(kini.pokok - sudah - n)} dari ${rupiah(kini.pokok)}`, kini.pinjaman ? { pinjamanId: kini.pinjaman } : {});
        } else if (cara === "insentif") {
            if (!m.hak.length) continue;
            catat(k, m.hak.reduce((s, h) => s + h.nilai, 0), "Hak yang disetujui dibayar lewat gaji", { rinci: m.hak.map((h) => ({ nama: `${h.nama}, ${h.bulan}`, nilai: h.nilai })) });
            const pph = m.hak.reduce((s, h) => s + h.pph, 0);
            if (pph) baris.push({ komponenId: null, nama: `PPh ${k.nama}`, golongan: "potong", cara: "pph", nilai: pph, dasar: "Tarif di Insentif Sales" });
        } else {
            const persen = ujung ? pada(ujung) : null;
            if (!persen) continue;
            const dasar = (a.dari ?? []).reduce((s, id) => s + (jadi.get(id) ?? 0), 0), kena = a.batas ? Math.min(dasar, a.batas) : dasar;
            if (kena > 0) catat(k, (kena * persen.nilai) / 100, `${angka(persen.nilai, 4)}% dari ${rupiah(kena)}${kena < dasar ? ", batas atasnya" : ""}`);
        }
    }
    for (const k of m.koreksi) if (k.nilai) baris.push({ komponenId: null, nama: k.nama, golongan: k.nilai < 0 ? "potong" : "hasil", cara: "koreksi", nilai: Math.abs(k.nilai), dasar: `${k.asal ? `Koreksi ${k.asal}. ` : ""}${k.alasan}` });
    const jumlah = (g: Golongan) => baris.reduce((s, b) => s + (b.golongan === g ? b.nilai : 0), 0), hasil = jumlah("hasil"), potong = jumlah("potong"), beban = jumlah("beban");
    const letak = new Map(pakai.map((k, i) => [k.id, i]));
    baris.sort((a, b) => Object.keys(GOLONGAN).indexOf(a.golongan) - Object.keys(GOLONGAN).indexOf(b.golongan) || (letak.get(a.komponenId ?? "") ?? 999) - (letak.get(b.komponenId ?? "") ?? 999));
    return { baris, hasil, potong, beban, bersih: hasil - potong, kurang };
}

// ---------------------------------------------------------------- pemeriksaan sebelum disahkan (Q375)
export const MASALAH = {
    kurang: "Komponen belum lengkap", kosong: "Belum ada penghasilan", minus: "Potongan melebihi penghasilan", ganda: "Kemungkinan orang yang sama", insentif: "Insentif sudah dibayar lewat jalur lain", usul: "Ada nilai yang belum disahkan", lalu: "Gaji sebelumnya belum selesai",
    berubah: "Penghasilan berubah jauh", keluar: "Sudah keluar tetapi dibayar penuh", lembur: "Ada lembur yang belum diputuskan", rekening: "Rekening berubah", tanpaRekening: "Rekening belum diisi", jabatan: "Tunjangan tidak sesuai jabatan", absen: "Absensi belum lengkap", jadwal: "Jam kerja belum ditetapkan",
} as const;
export type JenisMasalah = keyof typeof MASALAH;
/** Yang ini menahan orangnya; selebihnya cukup dijelaskan pemeriksa. */
export const MENAHAN: readonly JenisMasalah[] = ["kurang", "kosong", "minus", "insentif", "usul", "lalu"];
/** Perubahan penghasilan sebesar ini dibanding gajian sebelumnya harus dijelaskan. */
export const UBAH_PERSEN = 20;
export type Masalah = { jenis: JenisMasalah; rinci: string };
export type Pembanding = { bersih: number; baris: readonly Baris[]; rekening: string; nama: string } | null;
export type DataPeriksa = { hasil: Hasil; lalu: Pembanding; belumSelesai: string; rekening: string; keluar: string | null; ganda: readonly string[]; insentifLunas: readonly string[]; lemburMenunggu: number; usulMenunggu: number; tanpaJadwal: boolean; absenKosong: number; luarJabatan: readonly string[]; tetapPenuh: readonly string[] };
export function periksaOrang(x: DataPeriksa): Masalah[] {
    const r: Masalah[] = [], h = x.hasil, tambah = (jenis: JenisMasalah, rinci: string) => r.push({ jenis, rinci });
    for (const k of h.kurang) tambah("kurang", `${k.nama}: ${k.sebab.toLowerCase()}`);
    if (!h.hasil) tambah("kosong", "Tidak ada komponen penghasilan yang berlaku untuk orang ini");
    if (h.bersih < 0) tambah("minus", `Potongan ${rupiah(h.potong)}, penghasilan ${rupiah(h.hasil)}`);
    for (const g of x.ganda) tambah("ganda", g);
    for (const i of x.insentifLunas) tambah("insentif", i);
    if (x.belumSelesai) tambah("lalu", `Selesaikan dulu gaji ${x.belumSelesai}, supaya angsuran dan insentifnya tidak terhitung dua kali`);
    if (x.usulMenunggu) tambah("usul", `${x.usulMenunggu} perubahan untuk orang ini menunggu keputusan`);
    if (x.lalu && x.lalu.bersih > 0) {
        const beda = h.bersih - x.lalu.bersih, persen = (beda / x.lalu.bersih) * 100, sebab = bedaSlip(h.baris, x.lalu.baris).slice(0, 3).map((b) => `${b.nama} ${b.beda > 0 ? "naik" : "turun"} ${rupiah(Math.abs(b.beda))}`);
        if (Math.abs(persen) >= UBAH_PERSEN) tambah("berubah", `${beda > 0 ? "Naik" : "Turun"} ${angka(Math.abs(persen), 1)}% dari ${x.lalu.nama}${sebab.length ? `: ${sebab.join(", ")}` : ""}`);
    }
    if (x.keluar && x.tetapPenuh.length) tambah("keluar", `Bekerja sampai ${x.keluar.split("-").reverse().join("/")}, sedangkan ${x.tetapPenuh.join(", ")} dihitung sebulan penuh`);
    if (x.lemburMenunggu) tambah("lembur", `${x.lemburMenunggu} pengajuan lembur belum selesai diputuskan, jadi belum dihitung`);
    if (!x.rekening) tambah("tanpaRekening", "Isi rekening gaji di data pribadi karyawannya"); else if (x.lalu?.rekening && x.lalu.rekening !== x.rekening) tambah("rekening", `Berbeda dengan ${x.lalu.nama}. Pastikan ke orangnya`);
    if (x.luarJabatan.length) tambah("jabatan", x.luarJabatan.join(", "));
    if (x.tanpaJadwal) tambah("jadwal", "Hari kerja dihitung Senin sampai Sabtu, dan terlambat tidak dihitung"); else if (x.absenKosong) tambah("absen", `${x.absenKosong} hari kerja belum ada catatannya`);
    return r;
}
export const tertahan = (m: readonly Masalah[]) => m.some((x) => MENAHAN.includes(x.jenis));

// ---------------------------------------------------------------- perbandingan (Q372, Q381)
/** Selisih tiap komponen terhadap yang diterima, dari yang terbesar. Potongan yang naik mengurangi penerimaan. */
export function bedaSlip(kini: readonly Baris[], lalu: readonly Baris[]): { nama: string; kini: number; lalu: number; beda: number }[] {
    const jumlah = (rows: readonly Baris[]) => { const m = new Map<string, number>(); for (const b of rows) if (b.golongan !== "beban") m.set(b.nama, (m.get(b.nama) ?? 0) + (b.golongan === "potong" ? -b.nilai : b.nilai)); return m; }, a = jumlah(kini), b = jumlah(lalu);
    return [...new Set([...a.keys(), ...b.keys()])].map((nama) => ({ nama, kini: a.get(nama) ?? 0, lalu: b.get(nama) ?? 0, beda: (a.get(nama) ?? 0) - (b.get(nama) ?? 0) })).filter((x) => x.beda).sort((p, q) => Math.abs(q.beda) - Math.abs(p.beda) || p.nama.localeCompare(q.nama));
}
/** Selisih rupiah yang masih dianggap sama: pembulatan tiap komponen. */
export const TOLERANSI_BANDING = 1;
/** `isi` = kolom komponen di berkas perusahaan; komponen yang tidak ada kolomnya tidak dibandingkan, hanya jumlah akhirnya. */
export function bandingkan(baris: readonly Baris[], bersih: number, perusahaan: { isi: Readonly<Record<string, number>>; total: number }): { nama: string; sistem: number; perusahaan: number; beda: number }[] {
    const punya = new Map<string, number>(); for (const b of baris) punya.set(b.nama.toUpperCase(), (punya.get(b.nama.toUpperCase()) ?? 0) + b.nilai);
    const r = Object.entries(perusahaan.isi).map(([nama, n]) => ({ nama, sistem: punya.get(nama.toUpperCase()) ?? 0, perusahaan: n })), semua = [...r, { nama: "Yang diterima", sistem: bersih, perusahaan: perusahaan.total }];
    return semua.map((x) => ({ ...x, beda: x.sistem - x.perusahaan })).filter((x) => Math.abs(x.beda) > TOLERANSI_BANDING);
}

// ---------------------------------------------------------------- insentif (Q378, Q398-Q404)
export const STATUS_HAK = { sementara: "Perkiraan sementara", dukungan: "Menunggu dukungan principal", tutup: "Menunggu penjualan sebulan lengkap", periksa: "Menunggu pemeriksaan", setuju: "Disetujui, lewat gaji", siap: "Siap dibayar", dibayar: "Sudah dibayar", koreksi: "Perlu koreksi", tidak: "Belum menghasilkan" } as const;
export type StatusHak = keyof typeof STATUS_HAK;
/** `lunas` dan `hak` = nilai yang sudah dibayar di Insentif Sales atau dimasukkan ke gaji; `selesai` = hitungan yang selisihnya sudah diputuskan. */
export type KeadaanHak = { nilai: number; berjalan: boolean; lengkap: boolean; dukungan: boolean; lunas: number | null; hak: { bruto: number; dibayar: boolean; siap: boolean } | null; selesai: number | null };
/** Nilai yang berubah sesudah dibayar menjadi catatan selisih, tidak pernah potongan otomatis (Q403). */
export function statusHak(k: KeadaanHak): { status: StatusHak; beda: number } {
    const acuan = k.selesai ?? k.hak?.bruto ?? k.lunas;
    if (acuan !== null) { const beda = k.nilai - acuan; return Math.abs(beda) > 1 ? { status: "koreksi", beda } : { status: k.hak && !k.hak.dibayar ? (k.hak.siap ? "siap" : "setuju") : "dibayar", beda: 0 }; }
    return { status: k.berjalan ? "sementara" : !k.nilai ? "tidak" : k.dukungan ? "dukungan" : k.lengkap ? "periksa" : "tutup", beda: 0 };
}
/** Yang bisa dimasukkan ke gaji; yang belum pasti harus beralasan. */
export const HAK_SIAP: readonly StatusHak[] = ["periksa", "dukungan", "tutup"];
export const CARA_BAGI = { transaksi: "Menurut penjualan masing-masing", hari: "Menurut jumlah hari berjualan", target: "Menurut target masing-masing", sendiri: "Ditentukan sendiri", penuh: "Untuk satu orang" } as const;
export type CaraBagi = keyof typeof CARA_BAGI;
/** Membagi satu hak menurut bobotnya, bulat rupiah dan jumlahnya tepat sama dengan haknya. Bobot yang semuanya nol = tidak bisa dibagi dengan cara itu. */
export function bagiHak(nilai: number, bobot: readonly number[]): number[] | null {
    const jumlah = bobot.reduce((s, b) => s + Math.max(0, b), 0);
    if (!(jumlah > 0)) return null;
    const r = bobot.map((b) => Math.floor((nilai * Math.max(0, b)) / jumlah)), terbesar = bobot.indexOf(Math.max(...bobot));
    r[terbesar] += nilai - r.reduce((s, n) => s + n, 0);
    return r;
}

// ---------------------------------------------------------------- simulasi (Q384)
export type Ubahan = { komponenId: string; jabatanId: string; jenis: "persen" | "tambah" | "jadi"; nilai: number };
const terap = (n: number, u: Ubahan) => (u.jenis === "persen" ? n * (1 + u.nilai / 100) : u.jenis === "tambah" ? n + u.nilai : u.nilai);
/** Hitungan ulang satu orang dengan nilai yang diandaikan. Lembur, isian, dan insentif tidak punya nilai per orang, jadi hasilnya yang dikalikan persen; ubahan berupa rupiah hanya untuk komponen yang nilainya diisi. */
export function andaikan(komponen: readonly KomponenPakai[], nilai: readonly NilaiKomponen[], m: Masukan, ubah: readonly Ubahan[]): Hasil {
    const akhir = m.hari.filter((h) => h.aktif).at(-1), kena = ubah.filter((u) => !u.jabatanId || u.jabatanId === akhir?.jabatanId), punyaNilai = (id: string) => nilai.some((n) => n.komponenId === id);
    const baru = nilai.map((n) => kena.filter((u) => u.komponenId === n.komponenId).reduce((x, u) => (x.nilai === null ? x : { ...x, nilai: terap(x.nilai, u) }), n)), kali = kena.filter((u) => u.jenis === "persen" && !punyaNilai(u.komponenId));
    const isian = new Map([...m.isian].map(([id, n]) => [id, kali.filter((u) => u.komponenId === id).reduce(terap, n)])), h = hitungOrang(komponen, baru, { ...m, isian });
    const baris = h.baris.map((b) => (b.cara === "lembur" || b.cara === "insentif" ? { ...b, nilai: Math.round(kali.filter((u) => u.komponenId === b.komponenId).reduce(terap, b.nilai)) } : b)), jumlah = (g: Golongan) => baris.reduce((s, b) => s + (b.golongan === g ? b.nilai : 0), 0), hasil = jumlah("hasil"), potong = jumlah("potong");
    return { ...h, baris, hasil, potong, beban: jumlah("beban"), bersih: hasil - potong };
}

// ---------------------------------------------------------------- isian aturan
export const BULAN = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const NAMA_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
/** "2026-12" menjadi "Desember 2026". */
export const namaBulan = (b: string) => `${NAMA_BULAN[Number(b.slice(5, 7)) - 1] ?? b} ${b.slice(0, 4)}`;
/** null = aturannya sah. Dipakai layar dan server. `lain` = komponen lain beserta cara hitungnya sekarang. */
export function salahAturan(cara: Cara, a: Aturan, lain: ReadonlyMap<string, Cara>): string | null {
    const dari = a.dari ?? [];
    if (a.berhenti) return null;
    if (dari.some((id) => !lain.has(id))) return "Ada komponen dasar yang tidak dikenal atau belum punya cara hitung.";
    if (cara === "hari" && !a.hari?.length) return "Pilih hari apa saja yang dihitung.";
    if (cara === "persen" && !dari.length) return "Pilih komponen yang menjadi dasar persennya.";
    if (cara === "persen" && dari.some((id) => lain.get(id) === "persen")) return "Komponen persen tidak bisa memakai komponen persen lain.";
    if (cara === "lembur" && dari.some((id) => lain.get(id) !== "tetap")) return "Upah lembur hanya bisa dihitung dari komponen tetap.";
    if (cara === "lembur" && dari.length && !((a.pembagi ?? 0) > 0 && a.pembagi! <= 1000)) return "Isi pembagi jam sebulan, paling besar 1.000.";
    if (a.batas != null && !(a.batas > 0)) return "Batas atas harus lebih dari nol.";
    const kali = a.kali ?? [];
    if (kali.some((k, i) => !(k.kali > 0) || (k.sampai === null) !== (i === kali.length - 1) || (k.sampai !== null && k.sampai <= (kali[i - 1]?.sampai ?? 0)))) return "Tingkat lembur harus berurutan, dan tingkat terakhir tanpa batas jam.";
    if (kali.some((k) => k.kali > 10 || (k.sampai ?? 0) > 24)) return "Pengali lembur paling besar 10, dan batas jamnya paling besar 24.";
    return null;
}
