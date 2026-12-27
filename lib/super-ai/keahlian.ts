/*
 * Tujuan: Isi 20 keahlian SuPer AI (P1.3): membaca data AccAPI yang SUDAH ada dengan izin dan cakupan akun yang bertanya, lalu menyusun kalimat. Semua angka dihitung di sini
 *   (Q1139), AI hanya menjelaskan `fakta` yang sudah disamarkan. Data yang tidak terbaca disebut tidak terbaca, bukan nol; data lama diberi peringatan.
 * Caller: ./asisten. Dependensi: lib/form-kontrol/{scope,beranda-sales,stok-db}, lib/kpi-sales-db, lib/kasus/{db,sumber}, lib/promo-persetujuan-db, lib/kas/lihat, lib/dana/lihat, lib/profil-principal/lihat, lib/manajemen/lihat, lib/buku/lihat, lib/periksa/lihat, lib/idempotency-summary,
 *   lib/order-cabang, lib/pemulihan/db, lib/off-program-control/access, ./jelaskan. Main Functions: KERJA, tugasSaya, masihBerhak. Uji: ./super-ai-pg.test.ts.
 * Side Effects: SELECT saja. Tidak memanggil Accurate dan tidak punya jalur tulis.
 */
import { and, desc, eq, ilike, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { branch, claimSubmission, claimWorkflow, invoiceOutbox, item, offBatch, salesInvoiceCache, syncState } from "@/db/schema";
import { bolehMenugaskan, canAccessSales, divisiSalesSah, resolveScope } from "@/lib/form-kontrol/scope";
import { muatBeranda } from "@/lib/form-kontrol/beranda-sales";
import { bacaBarangStok } from "@/lib/form-kontrol/stok-db";
import { kinerjaSales, rincianSales, type BarisKinerja } from "@/lib/kpi-sales-db";
import type { Status } from "@/lib/kpi-sales";
import { daftarKasus } from "@/lib/kasus/db";
import { IZIN_KASUS, PRIORITAS, STATUS, perluDilihat, type Aktor } from "@/lib/kasus/aturan";
import { SUMBER } from "@/lib/kasus/sumber";
import { daftarPengajuan, masaProgram } from "@/lib/promo-persetujuan-db";
import { IZIN_LIHAT_PROMO } from "@/lib/promo-persetujuan";
import { IZIN_KAS_SEMUA } from "@/lib/kas/aturan";
import { arusKas, hariIniKas } from "@/lib/kas/lihat";
import { IZIN_DANA_SEMUA } from "@/lib/dana/aturan";
import { daftarDana } from "@/lib/dana/lihat";
import { IZIN_PROFIL, IZIN_PROFIL_SEMUA, NILAI, PENILAIAN, perputaran, pertumbuhan, potongan } from "@/lib/profil-principal/aturan";
import { daftarPrincipal, muatSemua } from "@/lib/profil-principal/lihat";
import { IZIN_MANAJEMEN, KONDISI, sebabKotor, sebabUtama } from "@/lib/manajemen/aturan";
import { BULAN_AWAL, IZIN_BUKU_SEMUA } from "@/lib/buku/aturan";
import { isiMasa, masaAwal } from "@/lib/buku/lihat";
import { IZIN_PERIKSA_SEMUA, STATUS_TEMUAN } from "@/lib/periksa/aturan";
import { akunPeriksa } from "@/lib/periksa/db";
import { isiTemuan, isiUji } from "@/lib/periksa/lihat";
import { geserBulan } from "@/lib/manajemen/hitung";
import { laba as labaManajemen, perkiraan, ringkas as ringkasManajemen } from "@/lib/manajemen/lihat";
import { ringkasanIdempotensi } from "@/lib/idempotency-summary";
import { cakupanCabang, polaLike } from "@/lib/order-cabang";
import { daftarPemulihan } from "@/lib/pemulihan/db";
import { normalizeOffRole } from "@/lib/off-program-control/access";
import { todayWita } from "@/lib/insentif-payment-date";
import { sebabGalat } from "@/lib/sebab-galat";
import { tersedia } from "@/lib/stok/db";
import { tambahHari } from "@/lib/program-toko/aturan";
import { rapikan, type Jawaban, type KodeKeahlian } from "./aturan";
import { faktaDiagnosis, faktaSaran, type Fakta } from "./jelaskan";
import type { Akun, JejakJawaban } from "./db";

export type Konteks = { akun: Akun; tanya: string; nomor: string[]; halaman: string; /** Parameter alamat halaman; hanya petunjuk, izinnya diperiksa ulang. */ kueri: URLSearchParams; kini: Date };
export type Hasil = Pick<Jawaban, "kalimat" | "tautan" | "sumber" | "peringatan"> & Partial<Pick<Jawaban, "status" | "tabel" | "kandidat">> & JejakJawaban & { fakta?: Fakta };

const angka = (n: number) => n.toLocaleString("id-ID"), rupiah = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
const TGL = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }), tanggal = (iso: string) => TGL.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
const JAM = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" });
export const jamWita = (d: Date) => `${JAM.format(d)} WITA`;
const h = (kalimat: string[], x: Partial<Hasil> = {}): Hasil => ({ kalimat, tautan: [], sumber: [], peringatan: [], izin: [], cakupan: [], ...x });
const langsung = (nama: string, kini: Date) => ({ nama, per: jamWita(kini) });
const LAMA_JAM = 24;
/** Data salinan Accurate: jam terakhir disalin, dan peringatan bila lebih dari sehari. */
async function salinan(modul: string, nama: string, kini: Date): Promise<Pick<Hasil, "sumber" | "peringatan">> {
    const [s] = await db.select({ pada: syncState.updatedAt }).from(syncState).where(eq(syncState.module, modul));
    if (!s?.pada) return { sumber: [{ nama, per: "waktunya tidak tercatat" }], peringatan: [`${nama}: waktu salinan terakhir tidak tercatat, jadi periksa di Accurate sebelum memutuskan.`] };
    const jam = Math.floor((kini.getTime() - s.pada.getTime()) / 3_600_000);
    return { sumber: [{ nama, per: jamWita(s.pada) }], peringatan: jam >= LAMA_JAM ? [`${nama} terakhir disalin ${jam} jam lalu, bisa jadi sudah berubah.`] : [] };
}
const aktorKasus = (a: Akun): Aktor => ({ id: a.id, nama: a.nama, punya: (k) => a.izin.has(k) });
const lingkup = (a: Akun) => resolveScope({ user: { id: a.id, name: a.nama, role: a.role } });
const izinDipakai = (a: Akun, kunci: readonly string[]) => kunci.filter((k) => a.izin.has(k)).slice(0, 1);
/** OFF Program Control: SPV hanya melihat pengajuan buatannya sendiri, sama dengan layarnya. */
const semuaOff = (a: Akun) => normalizeOffRole(a.role) !== "supervisor";

/** Jawaban lama dibuka lagi hanya bila izin dan cakupannya masih dimiliki (Q20, Q888). "*" = semua Sales. */
export async function masihBerhak(a: Akun, j: JejakJawaban): Promise<boolean> {
    if (!j.izin.every((k) => a.izin.has(k))) return false;
    if (!j.cakupan.length) return true;
    if (j.cakupan.includes("off:semua") && !semuaOff(a)) return false;
    const cabang = j.cakupan.filter((c) => c.startsWith("cabang:")), sales = j.cakupan.filter((c) => !c.includes(":"));
    if (cabang.length) {
        const c = await cakupanCabang(a.id, a.izin);
        if ("galat" in c || (!c.cakupan.semua && !cabang.every((x) => x === `cabang:${(c.cakupan as { branchId: number }).branchId}`))) return false;
    }
    if (!sales.length) return true;
    const s = await lingkup(a);
    return s.allowedSalesCodes === null || sales.every((k) => canAccessSales(s, k) || s.menggantikan?.some((g) => g.salesCode === k));
}

// ---- pekerjaan saya
export type Tugas = { jenis: string; jumlah: number; satuan: string; href: string; /** 0 = paling mendesak */ urut: number };
const STATUS_ANTREAN = { rejected: "ditolak Accurate", unknown: "belum pasti", sending: "sedang dikirim", queued: "menunggu dikirim" } as const;
async function hitungAntrean() {
    const r = await db.select({ state: invoiceOutbox.state, n: sql<number>`count(*)::int`, tua: sql<Date | null>`min(${invoiceOutbox.createdAt})` }).from(invoiceOutbox).where(ne(invoiceOutbox.state, "posted")).groupBy(invoiceOutbox.state);
    return new Map(r.map((x) => [x.state as string, { n: x.n, tua: x.tua ? new Date(x.tua) : null }]));
}
/** Tiap sumber dibaca sendiri: satu yang gagal menjadi "belum terbaca", bukan nol dan bukan menggagalkan yang lain. */
export async function tugasSaya(a: Akun, kini = new Date()): Promise<{ tugas: Tugas[]; gagal: string[]; izin: string[]; cakupan: string[] }> {
    const hariIni = todayWita(kini), punya = (k: string) => a.izin.has(k), izin = new Set<string>(), cakupan = new Set<string>(), gagal: string[] = [];
    const baca = async (nama: string, kunci: readonly string[], f: () => Promise<Tugas[]>): Promise<Tugas[]> => {
        const pakai = kunci.filter(punya);
        if (!pakai.length) return [];
        try { const t = (await f()).filter((x) => x.jumlah > 0); if (t.length) pakai.forEach((k) => izin.add(k)); return t; } catch (e) { console.error(`[super-ai] tugas ${nama}`, sebabGalat(e)); gagal.push(nama); return []; }
    };
    const off = (syarat: ReturnType<typeof and>, jenis: string, href: string) => async (): Promise<Tugas[]> => {
        const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(offBatch).where(and(syarat, semuaOff(a) ? undefined : eq(offBatch.createdBy, a.id)));
        if (n && semuaOff(a)) cakupan.add("off:semua");
        return [{ jenis, jumlah: n, satuan: "pengajuan", href, urut: 2 }];
    };
    const semua = await Promise.all([
        baca("Kasus antar bagian", IZIN_KASUS, async () => {
            const k = (await daftarKasus(aktorKasus(a), false, kini)).filter((x) => x.untuk !== null && perluDilihat(x)), lewat = k.filter((x) => x.tingkat >= 1).length;
            return [{ jenis: "Kasus lewat batas waktu", jumlah: lewat, satuan: "kasus", href: "/kasus", urut: 0 }, { jenis: "Kasus menunggu Anda", jumlah: k.length - lewat, satuan: "kasus", href: "/kasus", urut: 2 }];
        }),
        baca("Antrean faktur", ["order.view"], async () => {
            const m = await hitungAntrean();
            return [{ jenis: "Faktur ditolak Accurate", jumlah: m.get("rejected")?.n ?? 0, satuan: "faktur", href: "/antrean-faktur", urut: 0 }, { jenis: "Faktur belum pasti masuk", jumlah: m.get("unknown")?.n ?? 0, satuan: "faktur", href: "/antrean-faktur", urut: 0 }];
        }),
        baca("Pelunasan", ["pelunasan.kirim", "finance.resolve_unknown"], async () => [{ jenis: "Pelunasan belum pasti", jumlah: (await ringkasanIdempotensi(db as never, kini)).uncertain.total, satuan: "pelunasan", href: punya("pelunasan.kirim") ? "/pelunasan" : "/", urut: 0 }]),
        baca("Persetujuan promo", IZIN_LIHAT_PROMO, async () => [{ jenis: "Promo menunggu persetujuan Anda", jumlah: (await daftarPengajuan({ id: a.id, punya })).filter((p) => p.giliranSaya).length, satuan: "program", href: "/persetujuan-promo", urut: 1 }]),
        baca("OFF untuk SM", ["off_program_control.sm_approve"], off(and(eq(offBatch.status, "Submitted to SM"), eq(offBatch.smStatus, "Waiting Review")), "Pengajuan OFF menunggu SM", "/off-program-control?tab=sales")),
        baca("OFF untuk Klaim", ["off_program_control.claim_review"], off(and(eq(offBatch.smStatus, "Approved by SM"), sql`${offBatch.claimStatus} NOT IN ('Approved', 'Returned')`, sql`${offBatch.status} NOT IN ('Cancelled', 'Completed', 'Claim Approved', 'Returned by Claim')`), "Pengajuan OFF menunggu Klaim", "/off-program-control?tab=claim")),
        baca("Rute", ["form_kontrol.view"], async () => {
            const s = await lingkup(a);
            if (!s.salesCode) return [];
            const b = await muatBeranda({ salesCode: s.salesCode, salesName: s.salesName ?? s.salesCode, menggantikan: s.menggantikan ?? [] }, hariIni);
            if (b.berikutnya.length) cakupan.add(s.salesCode);
            return [{ jenis: "Toko belum selesai dikunjungi", jumlah: b.berikutnya.length, satuan: "toko", href: "/form-kontrol", urut: 1 }];
        }),
    ]);
    return { tugas: semua.flat().sort((x, y) => x.urut - y.urut || y.jumlah - x.jumlah), gagal, izin: [...izin], cakupan: [...cakupan] };
}

// ---- satu fungsi per keahlian
const TANPA_RUTE = "Akun Anda tidak punya rute sendiri. Rute tim ada di Supervisor Review.";
async function kerjaRute(k: Konteks): Promise<Hasil> {
    const s = await lingkup(k.akun), dasar = { izin: ["form_kontrol.view"], sumber: [langsung("Rute JKS, kunjungan, dan nota", k.kini)] };
    if (!s.salesCode) return h([TANPA_RUTE], { ...dasar, sumber: [], tautan: [{ label: "Buka Supervisor Review", href: "/supervisor-review" }] });
    const b = await muatBeranda({ salesCode: s.salesCode, salesName: s.salesName ?? s.salesCode, menggantikan: s.menggantikan ?? [] }, todayWita(k.kini)), cakupan = [...new Set([s.salesCode, ...b.berikutnya.map((t) => t.salesCode)])];
    const besok = /\bbesok\b/.test(rapikan(k.tanya)), toko = besok ? b.besok.toko : b.berikutnya, kapan = besok ? tanggal(b.besok.tanggal) : "hari ini", tautan = [{ label: "Buka Form Kontrol", href: "/form-kontrol" }];
    if (!toko.length) return h([besok ? `Tidak ada toko di rute ${kapan}.` : b.hariIni.total === 0 ? "Tidak ada toko di rute Anda hari ini." : `Semua ${b.hariIni.total} toko rute hari ini sudah selesai.`], { ...dasar, cakupan, tautan });
    // Urutan JKS tetap dipakai; yang ditonjolkan hanya alasan yang bisa ditindaklanjuti.
    const alasan = (t: (typeof toko)[number]) => [t.lewatTempo ? `nota lewat tempo ${rupiah(t.lewatTempo)}` : "", t.repeat ? "waktunya beli lagi" : "", t.turun ? `pembelian turun ${t.turun}%` : ""].filter(Boolean);
    const utama = toko.map((t, i) => ({ t, i, n: alasan(t).length })).sort((x, z) => z.n - x.n || x.i - z.i).slice(0, 5);
    return h([`Ada ${toko.length} toko ${besok ? `di rute ${kapan}` : `yang belum selesai ${kapan} dari ${b.hariIni.total}`}.`, utama[0].n ? `Dahulukan ${utama[0].t.custName}: ${alasan(utama[0].t).join(", ")}.` : `Mulai dari ${utama[0].t.custName}, sesuai urutan rute.`], { ...dasar, cakupan, tautan,
        tabel: { kolom: ["Toko", "Yang perlu diperhatikan"], baris: utama.map(({ t }) => [t.custName, alasan(t).join(", ") || "Sesuai urutan rute"]) },
        peringatan: b.hariIni.notaTerbaca ? [] : ["Nota toko belum terbaca, jadi urutan ini belum menghitung tagihan."],
        fakta: { tugas: "Jelaskan mengapa urutan toko ini masuk akal dan apa yang dilakukan di toko pertama.", ganti: Object.fromEntries(utama.map(({ t }, i) => [`B${i + 1}`, t.custName])),
            fakta: { sisaToko: toko.length, toko: utama.map(({ t }, i) => ({ sandi: `B${i + 1}`, notaLewatTempo: Boolean(t.lewatTempo), waktunyaBeliLagi: t.repeat, turunPersen: t.turun })) },
            cadangan: utama.map(({ t }) => `${t.custName}: ${alasan(t).join(", ") || "sesuai urutan rute"}.`) } });
}

async function kerjaSaranOrder(k: Konteks): Promise<Hasil> {
    const custCode = decodeURIComponent(k.halaman.match(/^\/form-kontrol\/visit\/([^/]+)/)?.[1] ?? ""), q = (n: string) => (k.kueri.get(n) ?? "").trim(), hariIni = todayWita(k.kini);
    const v = { salesCode: q("salesCode"), custCode, principle: q("principle"), date: q("date") || hariIni }, tautan = [{ label: "Buka Form Kontrol", href: "/form-kontrol" }];
    if (!custCode || !v.salesCode || !v.principle || !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return h(["Buka dulu kunjungan tokonya di Form Kontrol, lalu tanyakan lagi dari sana. Saran barang dihitung per toko."], { tautan, status: "pilih" });
    if (!await divisiSalesSah(await lingkup(k.akun), v.salesCode, v.principle, v.date)) return h(["Toko ini di luar rute akun Anda."], { status: "ditolak" });
    const d = await bacaBarangStok(v), dasar = { izin: ["form_kontrol.view"], cakupan: [v.salesCode], sumber: [langsung("Stok toko yang Anda isi dan pola beli toko", k.kini)] };
    if (!d.siap) return h([d.alasan ?? "Toko ini belum punya data pembelian, jadi saran barang belum bisa dihitung."], dasar);
    const f = faktaSaran(d.barang, d.berikutnya.hari);
    return f ? h(f.cadangan, { ...dasar, fakta: f }) : h(["Isi dulu stok toko di kunjungan ini. Saran barang dihitung dari stok yang Anda catat."], dasar);
}

const LABEL_STATUS: Record<Status, string> = { sesuai: "pencapaiannya sesuai rencana", perhatian: "pencapaiannya perlu perhatian", tertinggal: "pencapaiannya tertinggal", belum: "" };
const satuanKpi = { value: rupiah, ao: (n: number) => `${angka(n)} toko`, ec: (n: number) => `${angka(n)} faktur` } as const, NAMA_KPI = { value: "Value", ao: "AO", ec: "EC" } as const;
const barisKpi = (b: BarisKinerja) => (Object.keys(NAMA_KPI) as (keyof typeof NAMA_KPI)[]).map((x) => [NAMA_KPI[x], satuanKpi[x](b.nyata[x]), b.target[x] === null ? "Belum ada target" : satuanKpi[x](b.target[x]!), b.laju[x] === null ? "-" : `${b.laju[x]}%`]);
async function kerjaKinerja(k: Konteks): Promise<Hasil> {
    const s = await lingkup(k.akun), hariIni = todayWita(k.kini), tim = bolehMenugaskan(s), kode = tim ? s.allowedSalesCodes : s.salesCode ? [s.salesCode] : [];
    if (kode?.length === 0) return h(["Akun Anda belum terhubung ke Sales mana pun, jadi pencapaiannya tidak bisa dibaca. Minta Admin memeriksa karyawan yang terhubung ke akun Anda di User dan Izin."], { status: "tidak_tahu" });
    const d = await kinerjaSales(kode, hariIni), baris = d.baris.filter((b) => b.principle), izin = ["form_kontrol.view"], salin = await salinan("sales_invoice", "Faktur Accurate", k.kini);
    const peringatan = [...salin.peringatan, ...(d.fakturTanpaRincian ? [`${angka(d.fakturTanpaRincian)} faktur bulan ini belum punya rincian barang, jadi angkanya masih bisa naik.`] : [])];
    const tautan = [{ label: tim ? "Lihat Kinerja Sales" : "Buka Form Kontrol", href: "/form-kontrol" }], n = ` ${rapikan(k.tanya)} `;
    const disebut = tim ? baris.filter((b) => n.includes(` ${rapikan(b.salesCode)} `) || rapikan(b.salesName).split(" ").some((x) => x.length >= 4 && n.includes(` ${x} `))) : baris;
    if (tim && disebut.length > 1) return h(["Ada beberapa Sales yang cocok. Pilih salah satu."], { status: "pilih", izin, cakupan: disebut.map((b) => b.salesCode), kandidat: disebut.slice(0, 6).map((b) => ({ label: `${b.salesName} (${b.principle})`, tanya: `Pencapaian ${b.salesCode} bulan ini` })) });
    if (disebut.length >= 1) {
        // Temuan dan sebabnya hanya untuk yang boleh membuka Kinerja Sales (SPV ke atas); Sales mendapat angka yang sama dengan berandanya.
        const b = disebut[0], temuan = tim ? (await rincianSales(b, null, hariIni, d.fakturTanpaRincian)).temuan : null, status = LABEL_STATUS[b.status.value];
        return h([b.target.value === null ? `${b.salesName} belum punya target Value bulan ini.` : `Value ${b.salesName} sampai ${tanggal(d.sampai)}${d.jam ? ` pukul ${d.jam}` : ""}: ${rupiah(b.nyata.value)} dari target ${rupiah(b.target.value)}${status ? `, ${status}` : ""}.`,
            ...(temuan ? [temuan.length ? `Yang perlu diperiksa dulu: ${temuan[0].judul.toLowerCase()}. ${temuan[0].isi}` : "Tidak ada tanda yang perlu diperiksa dari data bulan ini."] : [])], { izin, cakupan: [b.salesCode], sumber: salin.sumber, peringatan, tautan,
            tabel: { kolom: ["Ukuran", "Tercapai", "Target", "Pencapaian"], baris: barisKpi(b) }, fakta: temuan ? faktaDiagnosis(b, temuan) : undefined });
    }
    const dinilai = baris.filter((b) => b.laju.value !== null).sort((x, y) => x.laju.value! - y.laju.value!), lambat = dinilai.filter((b) => b.status.value === "tertinggal" || b.status.value === "perhatian");
    if (!dinilai.length) return h(["Belum ada Sales dengan target Value bulan ini, jadi pencapaiannya belum bisa dibandingkan."], { izin, cakupan: kode === null ? ["*"] : baris.map((b) => b.salesCode), sumber: salin.sumber, peringatan, tautan });
    return h([`${lambat.length} dari ${dinilai.length} Sales yang punya target pencapaiannya di bawah rencana bulan ini.`, ...(lambat.length ? [`Paling rendah: ${lambat[0].salesName} (${lambat[0].principle}), pencapaian ${lambat[0].laju.value}%. Sebut namanya untuk melihat sebabnya.`] : [])], {
        izin, cakupan: kode === null ? ["*"] : baris.map((b) => b.salesCode), sumber: salin.sumber, peringatan, tautan,
        tabel: { kolom: ["Sales", "Principal", "Pencapaian", "Tercapai"], baris: dinilai.slice(0, 5).map((b) => [b.salesName, b.principle, `${b.laju.value}%`, rupiah(b.nyata.value)]) } });
}

async function kerjaFaktur(k: Konteks): Promise<Hasil> {
    const a = k.akun, lihatNilai = a.izin.has("sales_history.view"), lihatAntrean = a.izin.has("order.view"), izin = [...(lihatNilai ? ["sales_history.view"] : []), ...(lihatAntrean ? ["order.view"] : [])];
    const tautan = [...(lihatNilai ? [{ label: "Buka Faktur Penjualan", href: "/faktur" }] : []), ...(lihatAntrean ? [{ label: "Buka Antrean Faktur", href: "/antrean-faktur" }] : [])], nomor = k.nomor[0];
    if (!nomor) return h(["Tulis nomor faktur, nomor SO, atau kode tokonya, misalnya: apakah INV/2026/12/00001 sudah masuk Accurate?"], { status: "pilih", tautan });
    const F = salesInvoiceCache, O = invoiceOutbox;
    const [cache, antre, salin] = await Promise.all([
        lihatNilai ? db.select({ number: F.number, transDate: F.transDate, customerNo: F.customerNo, nama: F.customerName, total: F.totalAmount, sisa: F.outstanding, status: F.status }).from(F)
            .where(or(ilike(F.number, `%${polaLike(nomor).slice(1)}`), eq(F.customerNo, nomor))).orderBy(sql`${F.createdAt} DESC NULLS LAST`, desc(F.id)).limit(6) : [],
        lihatAntrean ? db.select({ orderId: O.orderId, state: O.state, nomor: O.accurateNumber, galat: O.lastError, dibuat: O.createdAt, customerNo: O.customerNo }).from(O)
            .where(or(ilike(O.orderId, polaLike(nomor)), ilike(O.accurateNumber, `%${polaLike(nomor).slice(1)}`), eq(O.customerNo, nomor))).orderBy(desc(O.createdAt)).limit(6) : [],
        lihatNilai ? salinan("sales_invoice", "Salinan faktur Accurate", k.kini) : { sumber: [], peringatan: [] },
    ]);
    const x = { izin, tautan, sumber: [...salin.sumber, ...(lihatAntrean ? [langsung("Antrean faktur", k.kini)] : [])], peringatan: [...salin.peringatan] };
    const terkirim = antre.filter((o) => o.state === "posted" && o.nomor), hilang = lihatNilai ? terkirim.filter((o) => !cache.some((c) => c.number === o.nomor)) : [];
    if (!cache.length && !antre.length) return h([`${nomor} tidak ditemukan ${lihatNilai ? "di salinan faktur" : "di antrean faktur"}${lihatNilai && lihatAntrean ? " maupun antrean" : ""}.`, "Periksa lagi nomornya. Bila fakturnya baru saja dibuat di Accurate, tunggu penyalinan berikutnya."], { ...x, status: "tidak_tahu" });
    // Dua sumber berbeda jawaban: tampilkan keduanya, jangan menyimpulkan gagal lalu mengirim ulang.
    if (hilang.length) x.peringatan.push(`Antrean mencatat ${hilang[0].nomor} sudah masuk Accurate, tetapi salinan faktur belum memuatnya. Jangan kirim ulang; periksa nomor itu di Accurate.`);
    if (cache.length === 1) {
        const c = cache[0];
        return h([`Faktur ${c.number} sudah ada di Accurate, tanggal ${c.transDate}, atas nama ${c.nama ?? c.customerNo}.`, c.sisa === null ? "Sisa tagihannya belum terbaca." : c.sisa > 0 ? `Nilainya ${rupiah(c.total ?? 0)}, sisa tagihan ${rupiah(c.sisa)}.` : `Nilainya ${rupiah(c.total ?? 0)} dan sudah lunas.`], x);
    }
    if (cache.length) return h([`Ada ${cache.length === 6 ? "lebih dari 5" : cache.length} faktur yang cocok dengan ${nomor}. Ini yang terbaru.`], { ...x, tabel: { kolom: ["Faktur", "Tanggal", "Toko", "Sisa"], baris: cache.slice(0, 5).map((c) => [c.number ?? "-", c.transDate ?? "-", c.nama ?? c.customerNo ?? "-", c.sisa === null ? "Belum terbaca" : rupiah(c.sisa)]) } });
    const o = antre[0], galat = o.galat ? ` Pesan Accurate: ${o.galat.slice(0, 200)}` : "";
    return h([o.state === "posted" ? `Order ${o.orderId} sudah masuk Accurate sebagai ${o.nomor || "faktur tanpa nomor tercatat"}.` : o.state === "rejected" ? `Order ${o.orderId} ditolak Accurate dan belum menjadi faktur.${galat}`
        : o.state === "unknown" ? `Order ${o.orderId} belum pasti masuk Accurate. Jangan kirim ulang sebelum diperiksa di Antrean Faktur.` : `Order ${o.orderId} ${o.state === "sending" ? "sedang dikirim" : "masih menunggu dikirim"} sejak ${jamWita(o.dibuat)}.`], x);
}

async function kerjaOrderTertahan(k: Konteks): Promise<Hasil> {
    const { masalah } = await SUMBER.order_ditahan(todayWita(k.kini)), dasar = { izin: ["order.view"], sumber: [langsung("Berkas Order Principal", k.kini)], tautan: [{ label: "Buka Order Principal", href: "/principal-order" }] }, nomor = k.nomor[0];
    if (nomor) {
        const kena = masalah.filter((m) => m.dokumen.some((d) => `${d.ref} ${d.label}`.toUpperCase().includes(nomor)));
        return kena.length ? h([`${nomor} tertahan karena ${kena.length} sebab.`, ...kena.slice(0, 3).map((m) => m.judul)], dasar) : h([`${nomor} tidak ada di daftar order yang tertahan.`, "Bila ordernya sudah diproses, cari di Antrean Faktur."], { ...dasar, tautan: [...dasar.tautan, { label: "Buka Antrean Faktur", href: "/antrean-faktur" }] });
    }
    if (!masalah.length) return h(["Tidak ada order principal yang tertahan."], dasar);
    const urut = [...masalah].sort((x, z) => z.dokumen.length - x.dokumen.length), dokumen = new Set(masalah.flatMap((m) => m.dokumen.map((d) => d.ref))).size;
    return h([`${angka(dokumen)} order tertahan karena ${masalah.length} sebab.`, `Terbanyak: ${urut[0].judul} (${urut[0].dokumen.length} order).`], { ...dasar, tabel: { kolom: ["Sebab", "Principal", "Order"], baris: urut.slice(0, 5).map((m) => [m.judul, m.principal || "-", angka(m.dokumen.length)]) },
        fakta: { tugas: "Jelaskan mana yang dibereskan lebih dulu supaya paling banyak order bisa jalan.", ganti: Object.fromEntries(urut.slice(0, 5).map((m, i) => [`B${i + 1}`, m.judul])),
            fakta: { orderTertahan: dokumen, sebab: urut.slice(0, 5).map((m, i) => ({ sandi: `B${i + 1}`, order: m.dokumen.length, bagian: m.divisi })) }, cadangan: urut.slice(0, 3).map((m) => `${m.judul}: ${m.dokumen.length} order menunggu ini.`) } });
}

async function kerjaAntrean(k: Konteks): Promise<Hasil> {
    const m = await hitungAntrean(), dasar = { izin: ["order.view"], sumber: [langsung("Antrean faktur", k.kini)], tautan: [{ label: "Buka Antrean Faktur", href: "/antrean-faktur" }] }, total = [...m.values()].reduce((n, x) => n + x.n, 0);
    if (!total) return h(["Semua faktur di antrean sudah masuk Accurate."], dasar);
    const pasti = m.get("unknown")?.n ?? 0, ditolak = m.get("rejected")?.n ?? 0;
    return h([`${angka(total)} faktur belum masuk Accurate.`, pasti ? `${angka(pasti)} belum pasti: periksa dulu di Accurate, jangan kirim ulang.` : ditolak ? `${angka(ditolak)} ditolak Accurate: baca pesannya, betulkan, lalu kirim lagi.` : "Semuanya masih berjalan; tidak ada yang perlu dilakukan sekarang."], { ...dasar,
        tabel: { kolom: ["Status", "Faktur", "Paling lama sejak"], baris: (Object.keys(STATUS_ANTREAN) as (keyof typeof STATUS_ANTREAN)[]).filter((s) => m.has(s)).map((s) => [STATUS_ANTREAN[s], angka(m.get(s)!.n), m.get(s)!.tua ? jamWita(m.get(s)!.tua!) : "-"]) } });
}

async function kerjaKasus(k: Konteks): Promise<Hasil> {
    const semua = await daftarKasus(aktorKasus(k.akun), false, k.kini), dasar = { izin: izinDipakai(k.akun, IZIN_KASUS), sumber: [langsung("Kasus antar bagian", k.kini)], tautan: [{ label: "Buka Kasus Antar Bagian", href: "/kasus" }] }, izin = IZIN_KASUS.filter((x) => k.akun.izin.has(x));
    const nomor = k.nomor.find((x) => x.startsWith("KA")), satu = nomor && semua.find((x) => x.nomor.toUpperCase() === nomor);
    if (nomor && !satu) return h([`Kasus ${nomor} tidak ada di daftar kasus terbuka yang boleh Anda lihat.`], { ...dasar, izin });
    if (satu) return h([`${satu.nomor}: ${satu.judul}`, `${STATUS[satu.status].label}, prioritas ${PRIORITAS[satu.prioritas].label.toLowerCase()}, ${satu.picNama ? `dikerjakan ${satu.picNama}` : "belum ada yang mengambil"}. ${angka(satu.masalah)} dari ${angka(satu.dokumen)} dokumen masih bermasalah.`],
        { ...dasar, izin, peringatan: satu.tingkat >= 1 ? ["Kasus ini sudah lewat batas waktu."] : [], tautan: [{ label: `Buka ${satu.nomor}`, href: `/kasus?id=${satu.id}` }] });
    const saya = semua.filter((x) => x.untuk !== null && perluDilihat(x));
    if (!saya.length) return h([semua.length ? `Tidak ada kasus yang menunggu Anda. ${angka(semua.length)} kasus lain masih dikerjakan petugasnya.` : "Tidak ada kasus terbuka."], { ...dasar, izin });
    const lewat = saya.filter((x) => x.tingkat >= 1).length;
    return h([`${angka(saya.length)} kasus menunggu tindakan Anda${lewat ? `, ${angka(lewat)} sudah lewat batas waktu` : ""}.`, `Mulai dari ${saya[0].nomor}: ${saya[0].judul}`], { ...dasar, izin, tabel: { kolom: ["Kasus", "Masalah", "Prioritas", "Batas waktu"], baris: saya.slice(0, 5).map((x) => [x.nomor, x.judul, PRIORITAS[x.prioritas].label, x.tenggat ? jamWita(new Date(x.tenggat)) : "-"]) } });
}

const BUANG_BARANG = new Set("berapa stok barang produk gudang kode sisa di untuk ini itu apa apakah ada masih yang satuan kemasan cari carikan tolong nama harga berapakah kosong habis dan dari saya mau tahu cek lihat jumlah tersedia sekarang hari".split(" "));
async function kerjaBarang(k: Konteks): Promise<Hasil> {
    const pusat = k.akun.izin.has("pusat_barang.lihat"), tautan = pusat ? [{ label: "Buka Pusat Barang", href: "/pusat-barang" }] : [], izin = izinDipakai(k.akun, ["pusat_barang.lihat", "order.create", "websales.create"]);
    // Akun Sales hanya barang cabangnya, sama dengan pemilih barang di Order Sales.
    const c = pusat ? { cakupan: { semua: true as const } } : await cakupanCabang(k.akun.id, k.akun.izin);
    if ("galat" in c) return h([c.galat.error], { status: "ditolak" });
    const kata = rapikan(k.tanya).split(" ").filter((x) => x.length >= 2 && !BUANG_BARANG.has(x)).slice(0, 6);
    if (!kata.length) return h(["Tulis nama atau kode barangnya, misalnya: berapa stok sabun cair 450 ml?"], { status: "pilih", tautan });
    const cakupan = c.cakupan.semua ? [] : [`cabang:${c.cakupan.branchId}`], divisi = c.cakupan.semua ? undefined : eq(item.branchId, c.cakupan.branchId);
    const kolom = { no: item.no, nama: item.name, stok: item.quantityInAllUnit, divisi: branch.name }, dari = () => db.select(kolom).from(item).leftJoin(branch, eq(branch.id, item.branchId));
    const persis = k.nomor.length ? await dari().where(and(divisi, inArray(sql`upper(${item.no})`, k.nomor))).limit(1) : [];
    const rows = persis.length ? persis : await dari().where(and(divisi, ne(item.suspended, true), isNotNull(item.branchId), ...kata.map((x) => or(ilike(item.name, polaLike(x)), ilike(item.no, polaLike(x)))))).orderBy(item.name).limit(7);
    // Yang dijawab = sisa sesudah order berjalan (Q1065), sama dengan formulir order. Bila tidak bisa dihitung, stok Accurate disebut apa adanya, bukan sebagai yang bisa dipesan.
    const salin = await salinan("item", "Stok gudang utama di Accurate", k.kini), x = { izin, cakupan, tautan, ...salin }, sisa = await tersedia(rows.map((r) => r.no), { semua: true }).catch(() => null);
    const bisa = (no: string) => sisa?.barang[no]?.teks, catatan = sisa?.peringatan ? [sisa.peringatan] : [], dipesan = (no: string) => (sisa?.barang[no]?.dipesan ?? 0) > 0;
    if (!rows.length) return h([`Barang "${kata.join(" ")}" tidak ditemukan${c.cakupan.semua ? "" : ` di ${c.cakupan.branchName}`}.`, "Coba kata yang lebih pendek atau kode barangnya."], { ...x, status: "tidak_tahu" });
    if (rows.length === 1) {
        const r = rows[0], b = bisa(r.no), kepala = `${r.nama} (${r.no}):`;
        if (!b) return h([`${kepala} stok gudang ${r.stok ?? "belum terbaca"}${r.stok ? ", belum dikurangi order yang sedang berjalan" : ""}.`], x);
        return h([`${kepala} bisa dipesan ${b}.`, ...(dipesan(r.no) ? [`Stok di Accurate ${r.stok ?? "belum terbaca"}, sebagian sudah dipesan di order lain.`] : []), ...catatan], x);
    }
    return h([`Ada ${rows.length === 7 ? "lebih dari 6" : rows.length} barang yang cocok. Sebut kodenya bila maksudnya salah satu.`, ...catatan], { ...x, tabel: { kolom: ["Barang", "Kode", "Divisi", "Stok gudang", "Bisa dipesan"], baris: rows.slice(0, 6).map((r) => [r.nama, r.no, r.divisi ?? "-", r.stok ?? "Belum terbaca", bisa(r.no) ?? "Belum terhitung"]) } });
}

const SELESAI_OFF = ["Cancelled", "Completed"];
async function kerjaPengajuanOff(k: Konteks): Promise<Hasil> {
    const B = offBatch, semua = semuaOff(k.akun), milik = semua ? undefined : eq(B.createdBy, k.akun.id), dasar = { izin: ["off_program_control.view"], cakupan: semua ? ["off:semua"] : [], sumber: [langsung("OFF Program Control", k.kini)], tautan: [{ label: "Buka OFF Program Control", href: "/off-program-control" }] }, nomor = k.nomor[0];
    if (nomor) {
        const r = await db.select({ no: B.noPengajuan, principal: B.principleName, status: B.status, sm: B.smStatus, klaim: B.claimStatus, om: B.omStatus, finance: B.financeStatus }).from(B).where(and(milik, ilike(B.noPengajuan, polaLike(nomor)))).orderBy(desc(B.createdAt)).limit(6);
        if (!r.length) return h([`Pengajuan ${nomor} tidak ditemukan${semua ? "" : " di pengajuan yang Anda buat"}.`], { ...dasar, status: "tidak_tahu" });
        if (r.length > 1) return h([`Ada ${r.length === 6 ? "lebih dari 5" : r.length} pengajuan yang cocok.`], { ...dasar, tabel: { kolom: ["Pengajuan", "Principal", "Status"], baris: r.slice(0, 5).map((x) => [x.no, x.principal, x.status]) } });
        return h([`Pengajuan ${r[0].no} (${r[0].principal}): ${r[0].status}.`], { ...dasar, tabel: { kolom: ["Tahap", "Status"], baris: [["Sales Manager", r[0].sm], ["Klaim", r[0].klaim], ["Operation Manager", r[0].om], ["Finance", r[0].finance]] } });
    }
    const r = await db.select({ status: B.status, n: sql<number>`count(*)::int` }).from(B).where(and(milik, sql`${B.status} NOT IN (${sql.join(SELESAI_OFF.map((s) => sql`${s}`), sql`, `)})`)).groupBy(B.status).orderBy(desc(sql`count(*)`));
    if (!r.length) return h([`Tidak ada pengajuan OFF${semua ? "" : " buatan Anda"} yang masih berjalan.`], dasar);
    return h([`${angka(r.reduce((n, x) => n + x.n, 0))} pengajuan OFF${semua ? "" : " buatan Anda"} masih berjalan. Terbanyak: ${r[0].status} (${angka(r[0].n)}).`], { ...dasar, tabel: { kolom: ["Status", "Pengajuan"], baris: r.slice(0, 8).map((x) => [x.status, angka(x.n)]) } });
}

const BELUM_DIBAYAR = ["Submitted to Principal", "Partially Paid", "Outstanding"];
async function kerjaKlaim(k: Konteks): Promise<Hasil> {
    const S = claimSubmission, W = claimWorkflow, r = await db.select({ principal: W.principleName, n: sql<number>`count(*)::int`, sisa: sql<number>`sum(${S.remainingAmount})::float8`, tua: sql<Date | null>`min(${S.submittedToPrincipalAt})` }).from(S).innerJoin(W, eq(W.id, S.claimWorkflowId))
        .where(and(inArray(S.status, BELUM_DIBAYAR), sql`${S.remainingAmount} > 0`)).groupBy(W.principleName).orderBy(desc(sql`sum(${S.remainingAmount})`));
    const dasar = { izin: ["claim_workflow.view"], sumber: [langsung("Claim Workflow", k.kini)], tautan: [{ label: "Buka Claim Workflow", href: "/claim-workflow" }] };
    if (!r.length) return h(["Tidak ada klaim yang menunggu pembayaran principal."], dasar);
    return h([`${angka(r.reduce((n, x) => n + x.n, 0))} klaim belum dibayar principal, sisanya ${rupiah(r.reduce((n, x) => n + x.sisa, 0))}.`, `Terbesar: ${r[0].principal}, ${rupiah(r[0].sisa)}.`], { ...dasar, tabel: { kolom: ["Principal", "Klaim", "Sisa", "Diajukan sejak"], baris: r.slice(0, 6).map((x) => [x.principal, angka(x.n), rupiah(x.sisa), x.tua ? jamWita(new Date(x.tua)).replace(/ \d\d\.\d\d WITA$/, "") : "-"]) } });
}

const HAMPIR_HARI = 14;
async function kerjaPromo(k: Konteks): Promise<Hasil> {
    const hariIni = todayWita(k.kini), batas = new Date(Date.parse(hariIni) + HAMPIR_HARI * 86_400_000).toISOString().slice(0, 10), izin = [...IZIN_LIHAT_PROMO, "summary.view"].filter((x) => k.akun.izin.has(x)), setuju = IZIN_LIHAT_PROMO.some((x) => k.akun.izin.has(x));
    const [masa, ajuan] = await Promise.all([masaProgram(), setuju ? daftarPengajuan({ id: k.akun.id, punya: (x) => k.akun.izin.has(x) }) : []]);
    const jalan = masa.flatMap((m) => (m.mulai && m.akhir && m.mulai <= hariIni && m.akhir >= hariIni ? [{ program: m.program, akhir: m.akhir }] : [])), habis = [...new Map(jalan.filter((m) => m.akhir <= batas).sort((x, y) => x.akhir.localeCompare(y.akhir)).map((m) => [m.program, m])).values()], tunggu = ajuan.filter((p) => p.giliranSaya).length;
    return h([`${angka(new Set(jalan.map((m) => m.program)).size)} program dari Summary sedang berlaku; ${habis.length ? `${angka(habis.length)} berakhir dalam ${HAMPIR_HARI} hari.` : `tidak ada yang berakhir dalam ${HAMPIR_HARI} hari.`}`, ...(tunggu ? [`${angka(tunggu)} pengajuan promo menunggu persetujuan Anda.`] : [])], {
        izin, sumber: [langsung("Aturan promo yang disetujui", k.kini)], tautan: [...(setuju ? [{ label: "Buka Persetujuan Promo", href: "/persetujuan-promo" }] : []), ...(k.akun.izin.has("summary.view") ? [{ label: "Buka Summary Promo", href: "/summary" }] : [])],
        ...(habis.length ? { tabel: { kolom: ["Program", "Berakhir"], baris: habis.slice(0, 6).map((m) => [m.program, tanggal(m.akhir)]) } } : {}) });
}

async function kerjaPelunasan(k: Konteks): Promise<Hasil> {
    const r = await ringkasanIdempotensi(db as never, k.kini), izin = izinDipakai(k.akun, ["pelunasan.kirim", "finance.resolve_unknown"]), dasar = { izin, sumber: [langsung("Catatan pengiriman pelunasan", k.kini)], tautan: k.akun.izin.has("pelunasan.kirim") ? [{ label: "Buka Pelunasan", href: "/pelunasan" }] : [] };
    if (!r.uncertain.total && !r.retryable) return h(["Tidak ada pelunasan yang belum pasti atau gagal."], dasar);
    return h([...(r.uncertain.total ? [`${angka(r.uncertain.total)} pelunasan belum pasti masuk Accurate. Cocokkan dulu di Accurate; mengirim ulang bisa membuat pelunasan ganda.`] : []), ...(r.retryable ? [`${angka(r.retryable)} pelunasan gagal dan boleh dikirim lagi sesudah sebabnya dibetulkan.`] : [])], dasar);
}

/** Q111. Nominalnya dihitung di sini dan tidak pernah dikirim ke AI (tanpa `fakta`). Tanpa saldo yang dikonfirmasi, cukup atau kurangnya kas tidak dinyatakan. */
async function kerjaKas(k: Konteks): Promise<Hasil> {
    const hariIni = todayWita(k.kini), [d, a] = await Promise.all([hariIniKas(hariIni, k.akun.izin), arusKas(hariIni, 30)]), u = a.skenario.find((s) => s.kode === "utama")!, hati = a.skenario.find((s) => s.kode === "hati")!;
    const kurang = u.kurang ? { x: u.kurang, ket: "" } : hati.kurang ? { x: hati.kurang, ket: "Bila penerimaan mundur 7 hari dan penjualan turun 10%, " } : null, lama = d.sumber.filter((s) => s.lama);
    const cukup = kurang ? `${kurang.ket}${kurang.ket ? "kas" : "Kas"} diperkirakan kurang ${rupiah(kurang.x.nilai)} pada ${tanggal(kurang.x.pada)}, mulai ${tanggal(kurang.x.mulai)}.` : `Kas diperkirakan cukup sampai ${tanggal(a.sampai)}. Saldo terendahnya ${rupiah(u.terendah.saldo ?? 0)} pada ${tanggal(u.terendah.hari)}.`;
    return h(d.tersedia === null ? ["Cukup atau kurangnya kas belum bisa dijawab karena saldo bank dan kas belum dikonfirmasi semuanya.", `Dalam 30 hari diperkirakan masuk ${rupiah(u.masuk)} dan keluar ${rupiah(u.keluar)}.`]
        : [`Uang yang bisa dipakai ${rupiah(d.tersedia)}, menurut saldo yang sudah dikonfirmasi.`, cukup, `Dalam 30 hari diperkirakan masuk ${rupiah(u.masuk)} dan keluar ${rupiah(u.keluar)}.`], {
        izin: izinDipakai(k.akun, IZIN_KAS_SEMUA), sumber: d.sumber.flatMap((s) => (s.pada ? [{ nama: s.nama, per: jamWita(new Date(s.pada)) }] : [])), tautan: [{ label: "Buka Kas dan Bank", href: "/kas-bank" }],
        peringatan: [...(d.belum.length ? [`Saldo yang belum dikonfirmasi: ${d.belum.join(", ")}.`] : []), ...(a.adaRencana ? [] : ["Gaji, sewa, pajak, dan pengeluaran rutin lain belum diisi, jadi uang keluarnya masih terlalu kecil."]), ...(lama.length ? [`Belum diperbarui: ${lama.map((s) => s.nama).join(", ")}.`] : [])],
        tabel: { kolom: ["Posisi", "Nilai"], baris: d.posisi.flatMap((p) => (p.nilai === null ? [] : [[p.nama, rupiah(p.nilai)]])) } });
}

async function kerjaDana(k: Konteks): Promise<Hasil> {
    const d = await daftarDana(todayWita(k.kini)), aktif = d.sumber.filter((s) => s.aktif), dasar = { izin: izinDipakai(k.akun, IZIN_DANA_SEMUA), sumber: [langsung("Buku Dana Marketing", k.kini)], tautan: [{ label: "Buka Dana Marketing", href: "/dana-marketing" }] };
    if (!aktif.length) return h(["Belum ada sumber dana yang dicatat, jadi saldonya belum bisa dijawab."], dasar);
    return h([`Dana yang tersedia ${rupiah(d.total.tersedia)} dari ${angka(aktif.length)} sumber dana.`, ...(d.tugas.length ? d.tugas.slice(0, 3).map((t) => `${t.judul}. ${t.ket}`) : ["Tidak ada dana yang kurang atau hampir berakhir."])],
        { ...dasar, tabel: { kolom: ["Principal", "Sumber dana", "Tersedia", "Berakhir"], baris: [...aktif].sort((x, y) => x.berakhir.localeCompare(y.berakhir)).slice(0, 8).map((s) => [s.namaPrincipal, s.nama, rupiah(s.buku.tersedia), tanggal(s.berakhir)]) } });
}
async function kerjaPrincipal(k: Konteks): Promise<Hasil> {
    const boleh = k.akun.izin.has(IZIN_PROFIL.angka) || k.akun.izin.has(IZIN_PROFIL.atur), hak = { angka: boleh, catat: false, atur: false, dana: false }, s = await muatSemua(todayWita(k.kini)), semua = daftarPrincipal(s, hak), n = ` ${rapikan(k.tanya)} `;
    const tutup = !boleh && /\b(untung|keuntungan|margin|laba|rugi|utang)\b/.test(n) ? ["Angka keuntungan dan utang hanya untuk akun yang diberi izin melihatnya, jadi tidak ikut dijawab."] : [];
    const izin = [...izinDipakai(k.akun, IZIN_PROFIL_SEMUA), ...(boleh ? izinDipakai(k.akun, [IZIN_PROFIL.angka, IZIN_PROFIL.atur]) : [])], dasar = { izin, sumber: s.pada ? [{ nama: "Hitungan principal dari Accurate", per: jamWita(new Date(s.pada)) }] : [], tautan: [{ label: "Buka Profil Principal", href: "/profil-principal" }] };
    if (!s.sampai) return h(["Angka principal belum pernah dihitung. Hitungannya jalan sendiri tiap 3 jam."], dasar);
    // Nama principal di pertanyaan menang atas halaman yang sedang dibuka.
    const kode = k.kueri.get("code") ?? "", sebut = (x: { code: string; nama: string }) => n.includes(` ${rapikan(x.code)} `) || rapikan(x.nama).split(" ").some((w) => w.length >= 4 && n.includes(` ${w} `)), cocok = semua.filter(sebut), satu = cocok.length === 1 ? cocok[0] : cocok.length ? undefined : /\b(ini|itu)\b/.test(n) ? semua.find((x) => x.code === kode) : undefined;
    if (cocok.length > 1) return h(["Ada beberapa principal yang namanya mirip. Sebutkan salah satunya."], { ...dasar, status: "pilih", tabel: { kolom: ["Kode", "Principal"], baris: cocok.slice(0, 6).map((x) => [x.code, x.nama]) } });
    if (satu) {
        const f = s.per.get(satu.code)!.fakta, t = pertumbuhan(f), p = perputaran(f), d = f.rentang[0] ? potongan(f.rentang[0]) : null, bulat = (x: number | null) => (x === null ? null : Math.round(x * 1000) / 10);
        return h([`${satu.nama}: penjualan 28 hari terakhir ${rupiah(satu.dpp28)}${t === null ? "" : `, ${t >= 0 ? "naik" : "turun"} ${angka(Math.abs(bulat(t)!))}% dari rata-rata sebelumnya`}.`, ...tutup, ...(satu.kondisi.length ? satu.kondisi.slice(0, 3).map((x) => `${x.judul}. ${x.bukti}`) : ["Tidak ada kondisi yang perlu ditindak menurut data sekarang."])], {
            ...dasar, tautan: [{ label: `Buka profil ${satu.nama}`, href: `/profil-principal?code=${encodeURIComponent(satu.code)}` }], tabel: { kolom: ["Penilaian", "Keadaan", "Alasan"], baris: satu.sehat.map((x) => [PENILAIAN[x.kode], NILAI[x.nilai].label, x.alasan]) },
            // Yang keluar hanya persen dan hari: nama principal dan rupiahnya tetap di server (Q257).
            fakta: { tugas: "Jelaskan hubungan antara penjualan, stok, dan potongan harga principal ini, lalu yang sebaiknya diperiksa lebih dulu.", ganti: {}, fakta: { penjualanBerubahPersen: bulat(t), stokCukupHari: p.kini, stokCukupHariSebelumnya: p.lalu, potonganHargaPersen: bulat(d), barangSeringDiretur: f.retur.length, pesananLewatJanji: f.pesanan?.telat ?? null, kondisi: satu.kondisi.map((x) => x.judul) },
                cadangan: satu.kondisi.length ? satu.kondisi.slice(0, 5).map((x) => `${x.judul}: ${x.saran}`) : ["Tidak ada kondisi yang perlu ditindak menurut data sekarang."] } });
    }
    const perlu = semua.filter((x) => x.kondisi.length).sort((x, y) => y.kondisi.length - x.kondisi.length || y.dpp28 - x.dpp28);
    return h([perlu.length ? `${angka(perlu.length)} dari ${angka(semua.length)} principal punya kondisi yang perlu dilihat.` : `Tidak ada kondisi yang perlu ditindak dari ${angka(semua.length)} principal.`, ...(perlu[0] ? [`Terbanyak ${perlu[0].nama}: ${perlu[0].kondisi.map((x) => x.judul.toLowerCase()).slice(0, 3).join(", ")}.`] : []), ...tutup],
        { ...dasar, tabel: { kolom: ["Principal", "Penjualan 28 hari", "Yang perlu dilihat"], baris: (perlu.length ? perlu : semua).slice(0, 8).map((x) => [x.nama, rupiah(x.dpp28), x.kondisi.map((y) => y.judul).slice(0, 2).join(", ") || "-"]) } });
}

const NAMA_BULAN = ["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september", "oktober", "november", "desember"], BULAN_TEKS = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }), bulanTeks = (b: string) => BULAN_TEKS.format(new Date(`${b}-01T00:00:00Z`));
/** Bulan pembanding ("turun dari bulan lalu", "dibanding November") bukan bulan yang ditanyakan. "dengan" hanya membandingkan sesudah kata seperti "bandingkan"; "bagaimana dengan November" menanyakan November. */
const PEMBANDING = new RegExp(`\\b(?:(?:di ?banding(?:kan|kannya)?|daripada|(?<=(?:banding|beda|selisih|sama).*)(?<!(?:bagaimana|gimana|sampai|kalau|apa) )dengan|versus|vs|terhadap)|(?:naik|turun|bertambah|berkurang|merosot|anjlok|beda|berbeda|lebih [a-z]+)(?: [a-z]+)? dari)(?: (?:dengan|dari|pada|untung|laba|penjualan|bulan))* (?:ini|lalu|kemarin|(?:${NAMA_BULAN.join("|")})(?: 20[0-9]{2})?)\\b`, "g");
/** Bulan yang disebut di pertanyaan ("November 2026", "bulan lalu", "bulan depan"). Tanpa tahun: yang terakhir, paling jauh `sampai`. null = bulan berjalan atau tidak disebut. */
export function bulanDisebut(tanya: string, kini: string, sampai = kini): string | null {
    const semula = rapikan(tanya), n = semula.replace(PEMBANDING, " "), m = new RegExp(`\\b(${NAMA_BULAN.join("|")})(?: (20[0-9]{2}))?\\b`).exec(n), dekat = /\bbulan (lalu|kemarin|depan)\b/.exec(n)?.[1];
    // "Selisih bulan lalu dengan bulan ini": bulan ini dibanding bulan lalu.
    if (/\bbulan ini\b/.test(n) || /\b(selisih|beda|bedanya|perbedaan)\b.*\bbulan ini\b/.test(semula)) return null;
    if (!m) return dekat ? geserBulan(kini, dekat === "depan" ? 1 : -1) : null;
    const b = (tahun: number) => `${tahun}-${String(NAMA_BULAN.indexOf(m[1]) + 1).padStart(2, "0")}`, t = Number(kini.slice(0, 4));
    return m[2] ? b(Number(m[2])) : [t + 1, t, t - 1].map(b).find((x) => x <= sampai)!;
}
const izinLaba = (k: Konteks) => izinDipakai(k.akun, [IZIN_MANAJEMEN.lihat, IZIN_MANAJEMEN.setuju, IZIN_MANAJEMEN.atur]), bertanda = (n: number) => `${n < 0 ? "-" : "+"}${rupiah(Math.abs(n))}`, persenDari = (n: number) => Math.round(n * 1000) / 10;
/** Q268, Q269, Q338: untung kotor bulan yang ditanyakan dan penyebab perubahannya. Nama divisi disandikan dan rupiahnya tidak dikirim ke AI; tanpa AI jawabannya tetap lengkap (Q340). */
async function kerjaLaba(k: Konteks): Promise<Hasil> {
    const hariIni = todayWita(k.kini), kini = hariIni.slice(0, 7), n = rapikan(k.tanya), pilih = /\b28 hari\b/.test(n) ? "28" : bulanDisebut(k.tanya, kini);
    if (/\b(perkiraan|diperkirakan|target)\b/.test(n)) return kerjaPerkiraan(k, hariIni, bulanDisebut(k.tanya, kini, geserBulan(kini, 1)));
    // Bulan berjalan memakai ringkasan (ada kondisi tiap divisi); bulan atau masa lain dibaca dari layar Laba.
    const lain = pilih && pilih !== tambahHari(hariIni, -1).slice(0, 7) ? await labaManajemen(hariIni, pilih) : null, d = lain ? null : await ringkasManajemen(hariIni, k.akun.izin), kepala = (lain ?? d!).kepala;
    const dasar = { izin: izinLaba(k), sumber: kepala.pada ? [{ nama: "Jurnal Accurate", per: jamWita(new Date(kepala.pada)) }] : [], tautan: [{ label: "Buka Manajemen", href: `/manajemen${lain ? `?bagian=laba&periode=${pilih}` : ""}` }] };
    if (lain && lain.masa?.periode !== pilih) return h([`Laba ${bulanTeks(pilih!)} tidak ada di sini. Laba dihitung sejak September 2026, sampai kemarin.`], dasar);
    const b = lain?.masa ? { sampai: lain.masa.sampai, kini: lain.kini, dulu: lain.dulu, sebab: lain.sebab } : d?.bulan;
    if (!b) return h(["Laba bulan ini belum terhitung. Hitungannya jalan sendiri sesudah jurnal Accurate terbaca."], dasar);
    const banding = pilih === "28" ? "28 hari sebelumnya" : lain?.masa ? bulanTeks(geserBulan(lain.masa.periode, -1)) : "bulan lalu pada hari kerja yang sama", beda = b.dulu ? b.kini.untung - b.dulu.untung : 0, sebab = sebabKotor(b.sebab ?? []).filter((s) => Math.abs(s.nilai) >= 1).sort((x, y) => Math.abs(y.nilai) - Math.abs(x.nilai)), utama = sebabUtama(sebab, beda);
    const perlu = d?.divisi.filter((x) => x.masalah.length).slice(0, 5) ?? [], nama = [...new Set([...sebab.flatMap((s) => s.isi.map((x) => x.nama)), ...perlu.map((x) => x.divisi)])], sandi = new Map(nama.map((x, i) => [x, `B${i + 1}`]));
    return h([`Untung kotor ${pilih === "28" ? "28 hari terakhir" : lain ? bulanTeks(pilih!) : `sampai ${tanggal(b.sampai)}`} ${rupiah(b.kini.untung)}${b.dulu ? `, ${beda < 0 ? "berkurang" : "bertambah"} ${rupiah(Math.abs(beda))} dari ${banding}` : ""}.`,
        ...(utama ? [`Penyebab terbesar: ${utama.nama.toLowerCase()} (${bertanda(utama.nilai)})${utama.isi[0] ? `, terutama di ${utama.isi[0].nama}` : ""}.`] : []), `Sesudah biaya yang tercatat ${rupiah(b.kini.akhir)}.`], {
        ...dasar, peringatan: ["Gaji, sewa, dan penyusutan hampir tidak dicatat di Accurate, jadi untung ini belum dikurangi biaya itu.", ...(kepala.belumHari ? [`${angka(kepala.belumHari)} hari sejak September belum terbaca.`] : [])],
        tabel: perlu.length ? { kolom: ["Divisi", "Kondisi", "Yang paling merugikan"], baris: perlu.map((x) => [x.divisi, KONDISI[x.kondisi], x.masalah[0].teks]) } : { kolom: ["Penyebab", "Pengaruh ke untung kotor"], baris: sebab.map((s) => [s.nama, bertanda(s.nilai)]) },
        ...(b.dulu && b.dulu.untung > 0 && sebab.length ? { fakta: { tugas: "Jelaskan penyebab perubahan untung kotor ini menurut urutan pengaruhnya, lalu yang sebaiknya diperiksa lebih dulu.", ganti: Object.fromEntries([...sandi].map(([x, s]) => [s, x])),
            fakta: { untungKotorBerubahPersen: persenDari(beda / b.dulu.untung), penyebab: sebab.map((s) => ({ nama: s.nama, pengaruhPersenDariUntungLalu: persenDari(s.nilai / b.dulu!.untung), terutamaDi: s.isi.slice(0, 2).flatMap((x) => sandi.get(x.nama) ?? []) })), divisiPerluDilihat: perlu.map((x) => ({ divisi: sandi.get(x.divisi), masalah: x.masalah.map((m) => m.jenis) })) },
            cadangan: sebab.map((s) => `${s.nama}: ${s.nilai < 0 ? "mengurangi" : "menambah"} untung kotor ${rupiah(Math.abs(s.nilai))}.`) } } : {}) });
}
/** Perkiraan penjualan bulan ini atau bulan depan dibanding targetnya, dan divisi yang paling jauh kurangnya. */
async function kerjaPerkiraan(k: Konteks, hariIni: string, disebut: string | null): Promise<Hasil> {
    const p = await perkiraan(hariIni), bulan = disebut ?? p.kini, rows = p.rows.filter((r) => r.bulan === bulan), semua = rows.find((r) => !r.divisi), pakai = (r: (typeof rows)[number]) => r.koreksi?.nilai ?? r.nilai, dasar = { izin: izinLaba(k), sumber: [{ nama: "Penjualan Accurate", per: `sampai ${tanggal(rows[0]?.dasar ?? hariIni)}` }], tautan: [{ label: "Buka perkiraan penjualan", href: "/manajemen?bagian=perkiraan" }] };
    if (bulan !== p.kini && bulan !== p.depan) return h([`Perkiraan hanya dibuat untuk ${bulanTeks(p.kini)} dan ${bulanTeks(p.depan)}.`], dasar);
    if (!semua) return h([`Penjualan ${bulanTeks(bulan)} belum bisa diperkirakan. Perlu penjualan tiga bulan sebelumnya.`], dasar);
    const dinilai = rows.filter((r) => r.divisi && r.target), kurang = dinilai.filter((r) => pakai(r) < r.target!).sort((x, y) => (y.target! - pakai(y)) - (x.target! - pakai(x))), sandi = new Map(dinilai.map((r, i) => [r.divisi, `B${i + 1}`]));
    return h([`Penjualan ${bulanTeks(bulan)} diperkirakan ${rupiah(pakai(semua))} sebelum retur${semua.koreksi ? ", sesudah dikoreksi" : `, antara ${rupiah(semua.rendah)} dan ${rupiah(semua.tinggi)}`}.`,
        !dinilai.length ? `Target ${bulanTeks(bulan)} belum ada, jadi belum bisa dibandingkan.` : kurang.length ? `${angka(kurang.length)} dari ${angka(dinilai.length)} divisi yang punya target diperkirakan kurang. Yang terjauh ${kurang[0].divisi}, kurang ${rupiah(kurang[0].target! - pakai(kurang[0]))}.` : `Semua ${angka(dinilai.length)} divisi yang punya target diperkirakan tercapai.`], {
        ...dasar, ...(semua.tanpaTarget && dinilai.length ? { peringatan: [`${angka(semua.tanpaTarget)} divisi belum punya target.`] } : {}), ...(kurang.length ? { tabel: { kolom: ["Divisi", "Perkiraan", "Target", "Kurang"], baris: kurang.slice(0, 8).map((r) => [r.divisi, rupiah(pakai(r)), rupiah(r.target!), rupiah(r.target! - pakai(r))]) },
            fakta: { tugas: "Jelaskan divisi mana yang paling perlu dikejar dan apa yang sebaiknya diperiksa lebih dulu.", ganti: Object.fromEntries([...sandi].map(([x, s]) => [s, x])), fakta: { hariKerjaTersisa: semua.sisa, divisiKurang: kurang.slice(0, 5).map((r) => ({ divisi: sandi.get(r.divisi), perkiraanPersenDariTarget: persenDari(pakai(r) / r.target!), sudahTerjualPersenDariTarget: persenDari(r.berjalan / r.target!) })) },
                cadangan: kurang.slice(0, 5).map((r) => `${r.divisi}: diperkirakan ${rupiah(pakai(r))} dari target ${rupiah(r.target!)}.`) } } : {}) });
}

/** Q578-Q581: syarat tutup buku yang belum beres, dari hitungan yang sama dengan layarnya. Tidak ada yang dikirim ke AI (tanpa `fakta`). */
async function kerjaBuku(k: Konteks): Promise<Hasil> {
    const hariIni = todayWita(k.kini), sebut = bulanDisebut(k.tanya, hariIni.slice(0, 7)), dasar = { izin: izinDipakai(k.akun, IZIN_BUKU_SEMUA), tautan: [{ label: "Buka Tutup Buku", href: "/tutup-buku" }] };
    if (sebut && sebut < BULAN_AWAL) return h([`${bulanTeks(sebut)} tidak ada di Tutup Buku. Yang dicatat mulai ${bulanTeks(BULAN_AWAL)}.`], dasar);
    const d = await isiMasa(sebut ?? await masaAwal(hariIni), hariIni), m = d.kini, isi = { ...dasar, tautan: [{ label: `Buka ${m.nama}`, href: `/tutup-buku?masa=${m.masa}` }], sumber: d.dibaca.jurnal ? [{ nama: "Jurnal Accurate", per: jamWita(new Date(d.dibaca.jurnal)) }] : [] };
    if (m.status !== "terbuka") return h([m.status === "ditutup" ? `${m.nama} sudah ditutup ${m.oleh}, ${jamWita(new Date(m.pada))}.` : `${m.nama} sudah diajukan ${m.oleh} dan menunggu pengesahan.`, ...(d.ubahan.n ? [`${angka(d.ubahan.n)} jurnal berubah sesudah ditutup.`] : [])], isi);
    const belum = d.syarat.filter((s) => s.hasil === "belum" || s.hasil === "belum_terbaca").sort((x, y) => Number(y.lewat) - Number(x.lewat) || x.batas.localeCompare(y.batas)), lewat = belum.filter((s) => s.lewat).length;
    return h([!belum.length ? `Semua syarat ${m.nama} sudah beres${m.berakhir ? ", jadi bisa diajukan" : ""}.` : `${angka(belum.length)} dari ${angka(d.syarat.length)} syarat ${m.nama} belum beres${lewat ? `, ${angka(lewat)} sudah lewat batasnya` : ""}.`, ...(m.berakhir ? [] : ["Bulannya belum berakhir, jadi belum bisa ditutup."])], {
        ...isi, ...(belum.length ? { tabel: { kolom: ["Yang belum beres", "Jumlah", "Batas"], baris: belum.slice(0, 8).map((s) => [s.nama, s.hasil === "belum_terbaca" ? "Belum terbaca" : s.keadaan?.jumlah ? `${angka(s.keadaan.jumlah)} ${s.satuan}` : "Belum dinyatakan", tanggal(s.batas)]) } } : {}) });
}
/** Q588, Q592: temuan yang boleh dilihat akun ini dan hasil pemeriksaan yang belum diputus. Yang hanya menjawab temuan cuma mendapat temuannya. Tidak ada yang dikirim ke AI. */
async function kerjaPeriksa(k: Konteks): Promise<Hasil> {
    const hariIni = todayWita(k.kini), a = akunPeriksa({ user: { id: k.akun.id, name: k.akun.nama } }, k.akun.izin)!, [{ rows }, uji] = await Promise.all([isiTemuan(a, hariIni, false), a.lihat ? isiUji(hariIni) : null]);
    const saya = rows.filter((t) => t.giliranSaya), lewat = rows.filter((t) => t.lewat), belum = (uji?.uji ?? []).filter((u) => u.belum && !u.mati).sort((x, y) => y.belum - x.belum), mati = (uji?.uji ?? []).filter((u) => !u.mati && !u.dibaca).length;
    return h([rows.length ? `${angka(rows.length)} temuan masih berjalan, ${angka(lewat.length)} lewat target${saya.length ? `, ${angka(saya.length)} menunggu Anda` : ""}.` : "Tidak ada temuan yang berjalan.",
        ...(uji ? [belum.length ? `${angka(belum.reduce((s, u) => s + u.belum, 0))} hasil pemeriksaan otomatis belum diputus, terbanyak ${belum[0].nama.toLowerCase()}. Ini perlu diperiksa, belum tentu salah.` : "Tidak ada hasil pemeriksaan otomatis yang menunggu keputusan."] : [])], {
        izin: izinDipakai(k.akun, [...IZIN_PERIKSA_SEMUA]), sumber: [langsung("Catatan pemeriksaan", k.kini)], tautan: [{ label: "Buka temuan", href: "/pemeriksaan?bagian=temuan" }, ...(a.lihat ? [{ label: "Buka Pemeriksaan", href: "/pemeriksaan" }] : [])],
        peringatan: mati ? [`${angka(mati)} pemeriksaan otomatis belum pernah berjalan.`] : [],
        ...(rows.length ? { tabel: { kolom: ["Temuan", "Bagian", "Target", "Status"], baris: [...rows].sort((x, y) => Number(y.lewat) - Number(x.lewat) || Number(y.giliranSaya) - Number(x.giliranSaya)).slice(0, 8).map((t) => [`${t.nomor} ${t.judul}`, t.bagian, t.target ? tanggal(t.target) : "-", t.lewat ? "Lewat target" : STATUS_TEMUAN[t.status].label]) } } : {}) });
}

async function kerjaGangguan(k: Konteks): Promise<Hasil> {
    const { insiden } = await daftarPemulihan(false), dasar = { sumber: [langsung("Catatan gangguan", k.kini)], tautan: [{ label: "Buka Cara Manual", href: "/pemulihan" }] };
    if (!insiden.length) return h(["Tidak ada gangguan yang sedang dicatat.", "Bila layar Anda tetap tidak jalan, muat ulang sekali, lalu laporkan ke Admin dengan nama layar dan jamnya."], dasar);
    return h([`Ada ${insiden.length} gangguan yang sedang berjalan. Ikuti cara manualnya sampai dinyatakan pulih.`, ...insiden.slice(0, 3).map((i) => `${i.keterangan} (sejak ${jamWita(new Date(i.mulai))})`)], dasar);
}

async function kerjaTugas(k: Konteks): Promise<Hasil> {
    const t = await tugasSaya(k.akun, k.kini), dasar = { izin: t.izin, cakupan: t.cakupan, sumber: [langsung("Daftar pekerjaan akun Anda", k.kini)], peringatan: t.gagal.map((g) => `${g} belum terbaca, jadi belum dihitung.`) };
    if (!t.tugas.length) return h([t.gagal.length ? "Tidak ada pekerjaan di bagian yang terbaca." : "Tidak ada pekerjaan yang menunggu Anda sekarang."], dasar);
    const isi = (x: Tugas) => `${x.jenis}: ${angka(x.jumlah)} ${x.satuan}`;
    return h([`Dahulukan ${isi(t.tugas[0]).toLowerCase()}.`], { ...dasar, tautan: [...new Map(t.tugas.map((x) => [x.href, { label: x.jenis, href: x.href }])).values()].slice(0, 4), tabel: { kolom: ["Pekerjaan", "Jumlah"], baris: t.tugas.map((x) => [x.jenis, `${angka(x.jumlah)} ${x.satuan}`]) },
        fakta: { tugas: "Jelaskan urutan mengerjakannya dan akibatnya bila ditunda.", ganti: {}, fakta: { pekerjaan: t.tugas.map((x) => ({ jenis: x.jenis, jumlah: x.jumlah })) }, cadangan: t.tugas.slice(0, 5).map((x) => `${isi(x)}.`) } });
}

export const KERJA: Record<KodeKeahlian, (k: Konteks) => Promise<Hasil>> = { tugas: kerjaTugas, rute: kerjaRute, saran_order: kerjaSaranOrder, kinerja: kerjaKinerja, faktur: kerjaFaktur, order_tertahan: kerjaOrderTertahan, antrean: kerjaAntrean,
    kasus: kerjaKasus, barang: kerjaBarang, pengajuan_off: kerjaPengajuanOff, klaim: kerjaKlaim, promo: kerjaPromo, pelunasan: kerjaPelunasan, kas: kerjaKas, dana: kerjaDana, principal: kerjaPrincipal, laba: kerjaLaba, buku: kerjaBuku, periksa: kerjaPeriksa, gangguan: kerjaGangguan };
