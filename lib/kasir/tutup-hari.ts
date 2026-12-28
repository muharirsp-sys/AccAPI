/*
 * Tujuan: Penutupan harian bertingkat (P0.4 tahap 4B; owner Q124, Q125, Q277, Q580, Q581, Q584, Q1090) — murni, tanpa DB: syarat tiap bagian (Sales, Kasir,
 *   Incaso, Finance, Accounting) dari angka satu hari, status bagian dari kejadiannya, perubahan sejak selesai, dan tindakan yang boleh dilakukan akun.
 *   Satu bagian boleh selesai selagi bagian berikutnya bekerja. Jumlah `null` = belum terbaca, tidak pernah dianggap nol. Pengecualian tidak menghapus kasusnya.
 * Caller: lib/kasir/tutup-hari-db.ts, app/(dashboard)/tutup-hari/TutupHari.tsx (label dan tipe).
 * Dependensi: ./rekonsiliasi dan ../kalender-kerja (murni), tipe ./kasus.
 * Main Functions: susunBagian, aksiBagian, tugasSaya, tenggatBagian, selesaiSah, memburuk, belumTerbaca.
 * Side Effects: tidak ada.
 */
import { hariKerjaBerikutnya, type UbahanKalender } from "../kalender-kerja.ts";
import type { KasusHari } from "./kasus.ts";
import { bankPelunasan, batasKunci, menghalangi, penghalangTutup, senKeTeks, statusHari, type BarisOrang, type EventHari, type HasilRekonsiliasi, type Sen } from "./rekonsiliasi.ts";

export const BAGIAN = ["sales", "kasir", "incaso", "finance", "accounting"] as const;
export type Bagian = (typeof BAGIAN)[number];
export const LABEL_BAGIAN: Record<Bagian, string> = { sales: "Sales", kasir: "Kasir", incaso: "Incaso", finance: "Finance", accounting: "Accounting" };
export const PJ_BAGIAN: Record<Bagian, string> = { sales: "Salesman, lewat Kasir dan Admin Incaso", kasir: "Kasir", incaso: "Admin Incaso", finance: "Finance", accounting: "Accounting" };

export type StatusBagian = "belum_mulai" | "sedang" | "menunggu" | "selesai" | "pengecualian" | "terkunci" | "dibuka";
export const LABEL_STATUS_BAGIAN: Record<StatusBagian, { label: string; tone: "pos" | "info" | "warn" | "neg" | "neu" }> = {
    belum_mulai: { label: "Belum mulai", tone: "neu" }, sedang: { label: "Sedang diproses", tone: "info" }, menunggu: { label: "Menunggu verifikasi", tone: "warn" },
    selesai: { label: "Selesai", tone: "pos" }, pengecualian: { label: "Selesai dengan pengecualian", tone: "pos" },
    terkunci: { label: "Terkunci dan belum selesai", tone: "neg" }, dibuka: { label: "Dibuka kembali", tone: "warn" },
};
/** Yang dinyatakan petugas saat menekan Selesai; tersimpan bersama kejadiannya. AccAPI tidak punya mutasi bank, jadi Finance menyatakannya sendiri.
 *  Sales selesai sendiri; petugas hanya menyatakannya lagi bila angkanya berubah sesudah itu. */
export const PERNYATAAN = {
    sales: "Perubahan laporan Sales tanggal ini sudah saya periksa.",
    incaso: "Nota, penerimaan, dan pelunasan tanggal ini sudah saya periksa.",
    finance: "Mutasi bank tanggal ini sudah saya cocokkan dengan transfer yang tercatat.",
    accounting: "Pencatatan dan rekonsiliasi tanggal ini sudah memenuhi ketentuan.",
} as const;

export type AksiBagian = "selesai" | "ajukan" | "setuju" | "tolak" | "buka";
/** Petugas tiap bagian. Pejabat berwenang (setuju, tolak, buka) = OM/Admin (kasir.buka), dan tidak boleh menyetujui pengajuannya sendiri. */
export const IZIN_BAGIAN: Record<Bagian, readonly string[]> = { sales: ["kasir.tutup", "pelunasan.kirim"], kasir: ["kasir.tutup"], incaso: ["pelunasan.kirim"],
    finance: ["finance.update"], accounting: ["kasir.tutup_accounting"] };
export const IZIN_PEJABAT = "kasir.buka";
/** Izin yang bisa punya pekerjaan di sini (tugasSaya): sumber tile Beranda. */
export const IZIN_TUGAS = [IZIN_PEJABAT, ...IZIN_BAGIAN.incaso, ...IZIN_BAGIAN.finance, ...IZIN_BAGIAN.accounting];

export interface Rinci { teks: string; nilai: Sen | null }
export interface Syarat { kunci: string; label: string; satuan: string; /** null = belum terbaca. */ jumlah: number | null; nilai: Sen | null; rincian: Rinci[]; tautan: string | null }
export type Angka = Record<"laporan" | "setoran" | "pelunasan", string | null>;
export interface Pengecualian { risiko: string; bukti: string; penanggungJawab: string; tindakLanjut: string; target: string }
/** Isi kejadian selesai / ajukan / setuju: keadaan saat itu (pembanding "berubah sejak selesai"). */
export interface IsiKejadian { versi: 1; angka: Angka; syarat: { kunci: string; label: string; jumlah: number | null; nilai: string | null }[]; pernyataan?: string; pengecualian?: Pengecualian;
    /** Finance: transfer per sumber dan bank saat dinyatakan cocok dengan mutasi. Incaso hanya yang di luar catatan Kasir: posting setoran Kasir bukan uang baru. */ bank?: Record<string, string> }
export interface Kejadian { id: number; bagian: Bagian; jenis: AksiBagian; alasan: string | null; isi: IsiKejadian | null; oleh: string; pada: Date }
export interface Perubahan { label: string; sebelum: string | null; sesudah: string | null; uang: boolean }
export interface Keadaan { bagian: Bagian; status: StatusBagian; syarat: Syarat[]; angka: Angka; perubahan: Perubahan[]; terlambat: boolean; tenggat: Date; bank?: Record<string, string>;
    /** Target pengecualiannya sudah lewat dan bagian ini belum dinyatakan selesai. */ lewatTarget: boolean;
    /** Pengajuan yang belum diputus. */ pengajuan: Kejadian | null; akhir: Kejadian | null }

export interface BahanHari {
    tanggal: string;
    sekarang: Date;
    hasil: HasilRekonsiliasi;
    /** Pelunasan Accurate tanggal ini terbaca lengkap. */
    lengkap: boolean;
    eventKasir: readonly (EventHari & { snapshot: unknown })[];
    kasus: readonly KasusHari[];
    lipat: (kode: string) => string;
    nama: (orang: string) => string;
    kunjungan: { jumlah: number; terbuka: { sales: string; jumlah: number }[] };
    nota: { sales: string; jumlah: number; sisa: Sen }[];
    event: readonly Kejadian[];
    /** Ubahan kalender kerja (libur perusahaan dan hari kerja pengganti) untuk tenggat. */
    ubahan?: readonly UbahanKalender[];
}

const syarat = (kunci: string, label: string, satuan: string, rincian: Rinci[] | null, tautan: string | null, jumlah: number | null = rincian?.length ?? null): Syarat => ({
    kunci, label, satuan, jumlah, rincian: rincian ?? [], tautan, nilai: rincian?.some((r) => r.nilai !== null) ? rincian.reduce((a, r) => a + Math.abs(r.nilai ?? 0), 0) : null });
const jumlahkan = (xs: { jumlah: number }[]) => xs.reduce((a, x) => a + x.jumlah, 0);
const beres = (s: readonly Syarat[]) => s.every((x) => x.jumlah === 0);

/** Sales dan Kasir 20.00 hari itu; Incaso dan Finance hari kerja berikutnya 20.00; Accounting satu hari kerja sesudahnya. */
export function tenggatBagian(bagian: Bagian, tanggal: string, ubahan: readonly UbahanKalender[] = []): Date {
    if (bagian === "sales" || bagian === "kasir") return batasKunci(tanggal);
    const t = hariKerjaBerikutnya(tanggal, ubahan);
    return batasKunci(bagian === "accounting" ? hariKerjaBerikutnya(t, ubahan) : t);
}

/** Selesai atau selesai dengan pengecualian, dan angkanya tidak berubah sesudahnya. */
export const selesaiSah = (k: Pick<Keadaan, "status" | "perubahan">) => (k.status === "selesai" || k.status === "pengecualian") && k.perubahan.length === 0;

/** Syarat yang memburuk dan angka yang berbeda dari saat bagian itu dinyatakan selesai. Yang belum terbaca tidak dibandingkan. */
function bandingkan(isi: IsiKejadian | null, kini: readonly Syarat[], angka: Angka, kolom: readonly (keyof Angka)[], bank?: Record<string, string>): Perubahan[] {
    if (!isi) return [];
    const x: Perubahan[] = [];
    for (const s of kini) {
        const lama = isi.syarat.find((l) => l.kunci === s.kunci);
        if (!lama || s.jumlah === null) continue;
        const nilai = s.nilai === null ? null : senKeTeks(s.nilai);
        if (s.jumlah > (lama.jumlah ?? 0)) x.push({ label: s.label, sebelum: lama.jumlah === null ? null : String(lama.jumlah), sesudah: String(s.jumlah), uang: false });
        else if (s.jumlah > 0 && Number(nilai ?? 0) > Number(lama.nilai ?? 0)) x.push({ label: s.label, sebelum: lama.nilai, sesudah: nilai, uang: true });
    }
    for (const k of kolom) {
        if (angka[k] !== null && isi.angka[k] != null && angka[k] !== isi.angka[k]) {
            x.push({ label: { laporan: "Laporan Sales", setoran: "Setoran Kasir", pelunasan: "Pelunasan Incaso" }[k], sebelum: isi.angka[k], sesudah: angka[k], uang: true });
        }
    }
    if (isi.bank && bank) for (const k of [...new Set([...Object.keys(isi.bank), ...Object.keys(bank)])].sort()) {
        if (angka.pelunasan === null && k.startsWith("Incaso")) continue;
        const [sebelum, sesudah] = [isi.bank[k] ?? "0.00", bank[k] ?? "0.00"];
        if (sebelum !== sesudah) x.push({ label: `Transfer ${k}`, sebelum, sesudah, uang: true });
    }
    return x;
}
/** Yang belum selesai bertambah (jumlah atau nilai) sejak diajukan: alasan petugas ditulis untuk angka lama. ponytail: butir berganti dengan jumlah dan nilai sama tidak terdeteksi; penyetuju melihat rinciannya. */
export const memburuk = (k: Pick<Keadaan, "pengajuan" | "syarat" | "angka">) => bandingkan(k.pengajuan?.isi ?? null, k.syarat, k.angka, []).length > 0;
/** Ada syarat yang angkanya belum terbaca: nilainya tidak bisa dijelaskan, jadi belum bisa dikecualikan. */
export const belumTerbaca = (k: Pick<Keadaan, "bagian" | "syarat">) => k.bagian !== "kasir" && k.syarat.some((s) => s.jumlah === null);

/** Kelima bagian satu hari. */
export function susunBagian(b: BahanHari): Record<Bagian, Keadaan> {
    const { hasil: h, lengkap: L, tanggal } = b;
    const st = statusHari(tanggal, b.eventKasir, b.sekarang), ditutup = st.sebab === "tutup";
    const angka: Angka = { laporan: senKeTeks(h.total.laporan), setoran: senKeTeks(h.total.setoran), pelunasan: L ? senKeTeks(h.total.pelunasan) : null };
    const siapa = (x: BarisOrang) => b.nama(x.orang);
    const terkait = (x: BarisOrang) => b.kasus.filter((k) => k.pelunasanId === null && b.lipat(k.orang) === x.orang);
    // Kasus yang diselesaikan penanggung jawab dengan alasan menuntaskan baris itu selama nominalnya masih sama (aturan rencanaKasus).
    const tuntas = (x: BarisOrang) => terkait(x).some((k) => k.selesai === "selesai" && k.nominal === x.beda);
    const kasus = (pic: KasusHari["pic"]) => (L ? b.kasus.filter((k) => k.pic === pic && k.selesai === null).map((k) => ({ teks: `${k.nomor}${k.orang ? ` · ${b.nama(b.lipat(k.orang))}` : ""}`, nilai: k.nominal })) : null);
    const kurang = h.baris.filter((x) => x.laporan && (x.setoran?.total ?? 0) < x.laporan.total && !x.dijelaskan)
        .map((x) => ({ teks: siapa(x), nilai: x.laporan!.total - (x.setoran?.total ?? 0) }));
    const adaKegiatan = b.kunjungan.jumlah > 0 || h.total.laporan > 0;
    const kasir = `/kasir?tanggal=${tanggal}`, tagihan = `/tagihan-kunjungan?tanggal=${tanggal}`;
    const penghalang = L ? penghalangTutup(h).alasan.map((teks) => ({ teks, nilai: null })) : null;
    const kasirTutup = syarat("kasir_tutup", "Hari sudah ditutup Kasir", "hari", ditutup ? [] : [{ teks: "Kasir belum menutup hari ini.", nilai: null }], kasir);
    const baca = syarat("pelunasan_baca", "Pelunasan Accurate terbaca lengkap", "hari", L ? [] : null, kasir);

    const daftar: Record<Exclude<Bagian, "accounting">, Syarat[]> = {
        sales: [
            syarat("kunjungan_ada", "Kunjungan tercatat di aplikasi", "hari", adaKegiatan ? [] : [{ teks: "Belum ada kunjungan tercatat pada tanggal ini.", nilai: null }], null),
            syarat("kunjungan_selesai", "Hasil kunjungan dilaporkan", "kunjungan", b.kunjungan.terbuka.map((x) => ({ teks: `${b.nama(b.lipat(x.sales))}: ${x.jumlah} belum check-out`, nilai: null })), null, jumlahkan(b.kunjungan.terbuka)),
            // Penjelasan Kasir memuat angka pelunasan; selama pelunasan belum terbaca, sah tidaknya penjelasan itu belum bisa dipastikan.
            syarat("uang_disetor", "Uang yang dilaporkan sudah disetor", "Sales", kurang, kasir, kurang.length && !L ? null : kurang.length),
            syarat("nota_kembali", "Nota sudah diserahkan kembali", "nota", b.nota.map((x) => ({ teks: `${b.nama(b.lipat(x.sales))}: ${x.jumlah} nota`, nilai: x.sisa })), tagihan, jumlahkan(b.nota)),
        ],
        // Sesudah Tutup, selisih baru berasal dari pelunasan yang menyusul: diperiksa Incaso, bukan pekerjaan Kasir lagi.
        kasir: [kasirTutup, syarat("penghalang", "Selisih dan uang tak teralokasi dijelaskan", "hal", ditutup ? [] : penghalang, kasir)],
        incaso: [kasirTutup, baca,
            syarat("menunggu_posting", "Setoran sudah diinput ke Accurate", "Sales", L ? h.baris.filter((x) => x.status === "menunggu_posting" && !tuntas(x)).map((x) => ({ teks: siapa(x), nilai: x.beda })) : null, kasir),
            syarat("selisih_baru", "Tidak ada selisih tanpa penjelasan dan tanpa kasus", "Sales", L ? h.baris.filter((x) => menghalangi(x.status) && !x.dijelaskan && !tuntas(x) && !terkait(x).some((k) => k.selesai === null))
                .map((x) => ({ teks: siapa(x), nilai: x.beda })) : null, kasir),
            syarat("kasus_incaso", "Kasus Incaso selesai", "kasus", kasus("incaso"), "/kasus-kasir")],
        finance: [kasirTutup, baca,
            syarat("tak_teralokasi", "Uang tak teralokasi punya penjelasan atau kasus", "pelunasan", L ? h.takTeralokasi.filter((t) => !t.dijelaskan && !b.kasus.some((k) => k.pelunasanId === t.pelunasanId))
                .map((t) => ({ teks: t.nomor, nilai: t.sisa })) : null, kasir),
            syarat("kasus_finance", "Kasus Finance selesai", "kasus", kasus("finance"), "/kasus-kasir")],
    };

    const hariIni = new Date(b.sekarang.getTime() + 8 * 3_600_000).toISOString().slice(0, 10); // WITA
    const akhirDari = (bagian: Bagian) => [...b.event].filter((e) => e.bagian === bagian).sort((x, y) => x.id - y.id).at(-1) ?? null;
    const susun = (bagian: Bagian, s: Syarat[], kolom: readonly (keyof Angka)[], status: (akhir: Kejadian | null) => StatusBagian, isi?: IsiKejadian | null, bank?: Record<string, string>): Keadaan => {
        const akhir = akhirDari(bagian), x = status(akhir), tenggat = tenggatBagian(bagian, tanggal, b.ubahan);
        const selesai = x === "selesai" || x === "pengecualian";
        const target = x === "pengecualian" && akhir?.jenis === "setuju" ? akhir.isi?.pengecualian?.target : undefined;
        const k = { bagian, status: x, syarat: s, angka, akhir, tenggat, pengajuan: x === "menunggu" ? akhir : null, lewatTarget: target !== undefined && target < hariIni, ...(bank ? { bank } : {}),
            perubahan: selesai ? bandingkan(isi !== undefined ? isi : akhir?.isi ?? null, s, angka, kolom, bank) : [] };
        return { ...k, terlambat: b.sekarang > tenggat && !selesaiSah(k) };
    };
    const dariKejadian = (akhir: Kejadian | null, siap: boolean): StatusBagian => ({ selesai: "selesai", setuju: "pengecualian", ajukan: "menunggu", buka: "dibuka", tolak: null }[akhir?.jenis ?? "tolak"] as StatusBagian | null)
        ?? (siap ? "sedang" : "belum_mulai");

    // Sales selesai sendiri begitu semua syaratnya terpenuhi (pengajuan atau pengecualian lama tidak diperlukan lagi); saat itu dicatat `selesai` oleh sistem
    // (catatSalesSelesai), dan sejak itu perubahannya terlihat seperti bagian lain.
    const salesTercatat = akhirDari("sales")?.jenis === "selesai", salesBeres = beres(daftar.sales) && st.terkunci && !salesTercatat;
    const sales = susun("sales", daftar.sales, ["laporan"], (akhir) => (salesTercatat || salesBeres ? "selesai"
        : akhir?.jenis === "ajukan" ? "menunggu" : akhir?.jenis === "setuju" ? "pengecualian" : akhir?.jenis === "buka" ? "dibuka" : adaKegiatan ? "sedang" : "belum_mulai"), salesBeres ? null : undefined);
    const tutup = [...b.eventKasir].sort((x, y) => x.id - y.id).at(-1);
    const foto = ditutup ? tutup?.snapshot as { total?: Partial<Record<keyof Angka, Sen>>; baris?: { status: BarisOrang["status"]; dijelaskan: boolean }[]; takTeralokasi?: unknown[] } | null : null;
    const kasirNya = susun("kasir", daftar.kasir, ["laporan", "setoran"], () => {
        if (ditutup) return foto?.takTeralokasi?.length || foto?.baris?.some((x) => menghalangi(x.status) && x.dijelaskan) ? "pengecualian" : "selesai";
        return st.terkunci ? "terkunci" : tutup?.jenis === "buka" ? "dibuka" : h.baris.some((x) => x.setoran) ? "sedang" : "belum_mulai";
    }, foto?.total ? { versi: 1, syarat: [], angka: { laporan: foto.total.laporan === undefined ? null : senKeTeks(foto.total.laporan), setoran: foto.total.setoran === undefined ? null : senKeTeks(foto.total.setoran), pelunasan: null } } : null);
    // Permintaan buka kembali hanya mengubah tampilan Kasir: bagian lain baru terpengaruh bila harinya memang dibuka. Terjawab begitu dibuka sesudah permintaan itu.
    const minta = akhirDari("kasir"), menunggu = minta?.jenis === "ajukan" && st.terkunci && !b.eventKasir.some((e) => e.jenis === "buka" && e.pada >= minta.pada);
    const transfer: Record<string, Sen> = {}, lebih: Record<string, Sen> = {}, tambah = (ke: Record<string, Sen>, k: string, sen: Sen) => { ke[k] = (ke[k] ?? 0) + sen; };
    for (const x of h.baris) {
        for (const [bank, sen] of Object.entries(x.laporan?.bank ?? {})) tambah(transfer, `Sales ${bank}`, sen);
        for (const [bank, sen] of Object.entries(x.setoranPerBank)) { tambah(transfer, `Kasir ${bank}`, sen); tambah(lebih, bankPelunasan(bank), -sen); }
        for (const [bank, sen] of Object.entries(x.pelunasanPerBank)) tambah(lebih, bank, sen);
    }
    // Per bank, bukan per orang: pelunasan bisa jatuh ke salesman lain. Selama posting Kasir belum lengkap, uang baru Incaso baru terlihat sesudah semuanya diposting.
    if (L) for (const [bank, sen] of Object.entries(lebih)) if (sen > 0) tambah(transfer, `Incaso di luar catatan Kasir ${bank}`, sen);
    const siap = selesaiSah(kasirNya);
    const incaso = susun("incaso", daftar.incaso, ["setoran", "pelunasan"], (a) => dariKejadian(a, siap));
    const finance = susun("finance", daftar.finance, ["setoran"], (a) => dariKejadian(a, siap), undefined, Object.fromEntries(Object.entries(transfer).map(([k, sen]) => [k, senKeTeks(sen)])));
    const empat = [sales, kasirNya, incaso, finance];
    // Bagian yang selesai tetapi angkanya sedang tidak terbaca = belum pasti (null), bukan selesai.
    const pasti = (k: Keadaan) => k.bagian === "kasir" || k.status === "pengecualian" || k.syarat.every((s) => s.jumlah !== null);
    const syaratAccounting = empat.map((k) => syarat(`bagian_${k.bagian}`, `${LABEL_BAGIAN[k.bagian]} selesai`, "bagian", selesaiSah(k) ? (pasti(k) ? [] : null)
        : [{ teks: k.perubahan.length ? "Berubah sejak dinyatakan selesai." : `${LABEL_STATUS_BAGIAN[k.status].label}.`, nilai: null }], null));
    const accounting = susun("accounting", syaratAccounting, ["laporan", "setoran", "pelunasan"], (a) => dariKejadian(a, empat.every(selesaiSah)));
    return { sales, kasir: menunggu ? { ...kasirNya, status: "menunggu", pengajuan: minta } : kasirNya, incaso, finance, accounting };
}

const petugas = (bagian: Bagian, izin: ReadonlySet<string>) => IZIN_BAGIAN[bagian].some((k) => izin.has(k));

/** Tindakan yang boleh dilakukan akun ini sekarang. `terkunci` = hari Kasir sudah ditutup atau lewat 20.00; sebelum itu belum ada yang bisa diselesaikan. */
export function aksiBagian(k: Keadaan, o: { terkunci: boolean; izin: ReadonlySet<string>; userId: string }): AksiBagian[] {
    if (!o.terkunci) return [];
    const milik = petugas(k.bagian, o.izin), pejabat = o.izin.has(IZIN_PEJABAT), sah = selesaiSah(k), aksi: AksiBagian[] = [];
    if (k.status === "menunggu") {
        const sendiri = k.pengajuan?.oleh === o.userId;
        if (pejabat && !sendiri && !belumTerbaca(k)) aksi.push("setuju");
        if (pejabat || sendiri) aksi.push("tolak");
    } else if (milik && (k.bagian === "kasir" || ((!sah || k.lewatTarget) && !beres(k.syarat) && !belumTerbaca(k)))) aksi.push("ajukan");
    if (milik && k.bagian in PERNYATAAN && beres(k.syarat) && !(k.status === "selesai" && sah)) aksi.unshift("selesai");
    if ((milik || pejabat) && k.bagian !== "kasir" && (k.akhir?.jenis === "selesai" || k.akhir?.jenis === "setuju") && (k.bagian !== "sales" || k.status === "pengecualian")) aksi.push("buka");
    return aksi;
}

/** Pekerjaan akun ini di satu bagian: putusan yang menunggu, pengecualian lewat target, Incaso/Finance/Accounting yang sudah bisa dikerjakan, atau Sales yang
 *  berubah sesudah selesai. Kasir punya tile sendiri. */
export const tugasSaya = (k: Keadaan, o: { terkunci: boolean; izin: ReadonlySet<string>; userId: string }) => o.terkunci
    && ((k.status === "menunggu" && o.izin.has(IZIN_PEJABAT) && k.pengajuan?.oleh !== o.userId)
        || (petugas(k.bagian, o.izin) && (k.lewatTarget || (k.bagian === "sales" ? k.perubahan.length > 0
            : k.bagian in PERNYATAAN && !selesaiSah(k) && k.status !== "menunggu" && k.status !== "belum_mulai"))));
