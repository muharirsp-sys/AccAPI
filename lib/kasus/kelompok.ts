/*
 * Tujuan: Pengelompokan MURNI bahan pemeriksaan menjadi kasus per SEBAB (owner Q38: satu kode barang yang belum dipetakan menahan 100 SO = satu kasus
 *   dengan 100 dokumen). Temuan validasi order dibaca dari teks checkLine (lib/principal-validation); ujinya memakai fungsi asli itu.
 * Caller: lib/kasus/sumber.ts. Dependensi: ./aturan. Main Functions: kelompokOrder, kelompokFaktur, kelompokPelunasan, kelompokKasir, kelompokRute,
 *   kelompokTanpaFaktur, orderBelumBerfaktur. Side Effects: tidak ada.
 */
import { KALIMAT_KARYAWAN, keteranganPelanggan, kodeJksUntuk, type StatusKaryawan, type StatusPelanggan } from "../form-kontrol/constants";
import { gangguanOrder, tanggalWita, type InsidenRingkas } from "../pemulihan/aturan";
import { BATAS_FAKTUR_HARI, SUSUL_GANGGUAN_HARI, type SumberOrder } from "../supervisor-review/kontrol";
import type { Divisi, DokumenMasalah, Masalah, Prioritas } from "./aturan";

function wadah() {
    const per = new Map<string, Masalah>(), dok = new Map<string, DokumenMasalah>();
    return {
        /** Dokumen yang sama di sebab yang sama digabung; rinciannya disatukan. */
        isi(kunci: string, m: { judul: string; divisi: Divisi; principal?: string; dasar?: Prioritas }, d: DokumenMasalah) {
            const k = per.get(kunci) ?? { kunci, judul: m.judul, divisi: m.divisi, principal: m.principal ?? "", dasar: m.dasar ?? "normal", dokumen: [] };
            per.set(kunci, k);
            const kd = `${kunci}\n${d.ref}`, lama = dok.get(kd);
            if (!lama) { const x = { ...d, rincian: d.rincian.slice(0, 600) }; dok.set(kd, x); k.dokumen.push(x); }
            else if (d.rincian && !lama.rincian.includes(d.rincian)) lama.rincian = `${lama.rincian} ${d.rincian}`.trim().slice(0, 600);
        },
        semua: () => [...per.values()],
    };
}
const tgl = (iso: string) => iso.split("-").reverse().join("/");

export type BarisTahan = { batchId: string; berkas: string; principal: string; kunciSo: string; soNo: string; customerCode: string; customerName: string; customerNo: string | null; salesmanCode: string;
    productCode: string; productName: string; itemCode: string | null; unit: string; findings: readonly string[] };
/** Kode principal yang sudah dipetakan, dan kode tujuan yang ada di master Accurate. */
export type PetaKode = Record<"item" | "customer" | "salesman" | "barangAccurate" | "pelangganAccurate", ReadonlySet<string>>;
/**
 * Baris order principal yang ditahan -> sebabnya. Akar masalah mengalahkan akibatnya: selama kodenya belum dipetakan, harga dan promo baris itu
 * memang belum bisa dinilai. Kode yang sudah dibereskan sesudah validasi = tinggal divalidasi ulang.
 */
export function kelompokOrder(baris: readonly BarisTahan[], petaDari: (principal: string) => PetaKode): Masalah[] {
    const w = wadah();
    for (const b of baris) {
        const peta = petaDari(b.principal), p = b.principal;
        const dok = (rincian: string): DokumenMasalah => ({ ref: b.kunciSo, label: `SO ${b.soNo} · ${b.customerName || b.customerCode}`, rincian, tautan: `/principal-order?batch=${encodeURIComponent(b.batchId)}` });
        const kode = [["item", "Kode barang", b.productCode, b.productName, "Kode produk "], ["customer", "Kode outlet", b.customerCode, b.customerName, "Kode outlet "], ["salesman", "Kode salesman", b.salesmanCode, "", "Kode salesman "]] as const;
        const belum = kode.filter(([jenis, , nilai]) => !peta[jenis].has(nilai));
        for (const [jenis, sebut, nilai, nama] of belum) {
            w.isi(`mapping|${p}|${jenis}|${nilai}`, { judul: `${sebut} ${nilai || "(kosong)"}${nama ? ` ${nama}` : ""} belum ada di mapping`, divisi: "master", principal: p }, dok(""));
        }
        if (belum.length) continue;
        const f = b.findings, awal = (...x: string[]) => f.filter((t) => x.some((y) => t.startsWith(y)));
        const barang = awal("Kode barang ").length > 0, pelanggan = awal("Pelanggan ").length > 0, kanal = awal("Laporan principal menyebut outlet ini ");
        const master = [barang && !peta.barangAccurate.has(b.itemCode ?? "") ? ["item", "Kode barang", b.itemCode] : null, pelanggan && !peta.pelangganAccurate.has(b.customerNo ?? "") ? ["customer", "Pelanggan", b.customerNo] : null].filter((x) => x !== null);
        for (const [jenis, sebut, nilai] of master) w.isi(`master|${p}|${jenis}|${nilai}`, { judul: `${sebut} ${nilai} tidak ada di master Accurate`, divisi: "master", principal: p }, dok(""));
        for (const t of kanal) w.isi(`kanal|${p}|${b.customerNo}`, { judul: `Kategori outlet ${b.customerNo} ${b.customerName} berbeda dari laporan principal`, divisi: "master", principal: p }, dok(t));
        if (master.length || kanal.length) continue;
        // Temuan lain dari saat kodenya belum beres hanyalah akibat: nilai sesungguhnya baru terbaca sesudah divalidasi ulang.
        if (barang || pelanggan || !f.length || kode.some(([, , , , teks]) => awal(teks).some((t) => t.includes("belum ada di mapping")))) {
            w.isi(`validasi|${b.batchId}`, { judul: `Berkas ${b.berkas} perlu divalidasi ulang`, divisi: "order", principal: p }, dok("Kodenya sudah dibereskan sesudah validasi terakhir."));
            continue;
        }
        const harga = awal("Satuan ", "Harga laporan ", "Harga Accurate untuk ");
        for (const t of harga) w.isi(`harga|${p}|${b.itemCode}|${b.unit}`, { judul: `Harga atau satuan ${b.itemCode} ${b.productName} (${b.unit}) belum cocok`, divisi: "order", principal: p }, dok(t));
        // ponytail: temuan promo berupa kalimat tanpa kode sebab, jadi satu kasus per principal; rinciannya menyebut surat dan alasannya per SO.
        for (const t of f.filter((x) => !harga.includes(x))) w.isi(`promo|${p}`, { judul: `Potongan order ${p} belum punya aturan promo yang cocok`, divisi: "promo", principal: p }, dok(t));
    }
    return w.semua();
}

export function kelompokFaktur(baris: readonly { orderId: string; customerNo: string; state: string; lastError: string }[], namaPrincipal: (kode: string) => string = (kode) => kode.replace(/-+/g, " ")): Masalah[] {
    const w = wadah();
    for (const b of baris) {
        const principal = namaPrincipal(b.orderId.split(":")[0]), pasti = b.state !== "unknown";
        w.isi(`${pasti ? "ditolak" : "tidak_pasti"}|${principal}`, { judul: pasti ? `Faktur ${principal} ditolak Accurate` : `Faktur ${principal} belum pasti masuk Accurate`, divisi: "order", principal, dasar: pasti ? "tinggi" : "kritis" },
            { ref: b.orderId, label: `${b.orderId.slice(b.orderId.indexOf(":") + 1)} · ${b.customerNo}`, rincian: b.lastError, tautan: "/antrean-faktur" });
    }
    return w.semua();
}

/** Satu kasus per tanggal bayar dan database: kiriman yang terputus biasanya satu kejadian. `ref` = sidik kunci (kuncinya sendiri memuat nominal). */
export function kelompokPelunasan(baris: readonly { ref: string; customerNo: string | null; invoiceNo: string | null; transDate: string | null; databaseId: string | null; amount: number | null }[]): Masalah[] {
    const w = wadah();
    for (const b of baris) {
        const t = b.transDate || "tanpa tanggal";
        w.isi(`${b.databaseId ?? ""}|${t}`, { judul: `Pelunasan tanggal ${t} belum pasti tercatat di Accurate`, divisi: "incaso", dasar: "kritis" },
            { ref: b.ref, label: `${b.invoiceNo || "Tanpa nomor faktur"} · ${b.customerNo || "-"}`, rincian: b.amount === null ? "" : `Rp ${b.amount.toLocaleString("id-ID")}`, tautan: "/pelunasan" });
    }
    return w.semua();
}

const KASIR: Record<string, string> = { selisih_setoran: "Selisih setoran", posting_terlambat: "Setoran belum diposting", metode_beda: "Metode atau bank berbeda", tak_teralokasi: "Uang tak teralokasi", giro_ditolak: "Giro ditolak" };
/** Kasus Kasir tetap diputuskan di layarnya sendiri; di sini hanya dikumpulkan per tanggal supaya punya tenggat dan eskalasi yang sama (Q1134). */
export function kelompokKasir(baris: readonly { nomor: string; tanggal: string; jenis: string; pic: "incaso" | "finance"; orang: string; nominal: string }[]): Masalah[] {
    const w = wadah();
    for (const b of baris) {
        w.isi(`${b.pic}|${b.jenis}|${b.tanggal}`, { judul: `${KASIR[b.jenis] ?? b.jenis} ${tgl(b.tanggal)}`, divisi: b.pic },
            { ref: b.nomor, label: `${b.nomor} · ${b.orang || "beberapa orang"}`, rincian: `Rp ${Number(b.nominal).toLocaleString("id-ID")}`, tautan: `/kasus-kasir?nomor=${encodeURIComponent(b.nomor)}` });
    }
    return w.semua();
}

/** Satu kasus per principal dan jenis ketidakcocokan (produksi 23 Des: 2.300 toko, 54 kelompok): dibereskan sekaligus dari daftar yang sama. */
export function kelompokRute(baris: readonly { salesCode: string; principle: string; custCode: string; custName: string; pelanggan: StatusPelanggan | null; karyawan: StatusKaryawan | null }[]): Masalah[] {
    const w = wadah();
    for (const b of baris) {
        const s = b.pelanggan, ket = s && keteranganPelanggan(s, b.principle);
        if (ket) for (const rincian of [s.status === "divisi_lain" ? `Terdaftar di ${s.divisi.join(", ")}.` : "", `Rute ${b.salesCode}.`]) {
            w.isi(`toko|${b.principle}|${s.status}`, { judul: `Toko rute ${b.principle}: ${ket.label.toLowerCase()}`, divisi: "jks", principal: b.principle, dasar: "rendah" },
                { ref: b.custCode, label: `${b.custCode} ${b.custName}`, rincian, tautan: "/form-kontrol?tab=jks" });
        }
        if (b.karyawan && b.karyawan !== "aktif") w.isi(`sales|${b.salesCode}`, { judul: `Sales ${b.salesCode} punya rute, tetapi karyawannya di Accurate bermasalah`, divisi: "jks", principal: b.principle, dasar: "tinggi" },
            { ref: b.principle, label: `Rute ${b.principle}`, rincian: KALIMAT_KARYAWAN[b.karyawan], tautan: "/form-kontrol?tab=jks" });
    }
    return w.semua();
}

export type OrderKunjungan = { principle: string; salesCode: string; sales: string; sumberOrder: SumberOrder; custCode: string; namaToko: string; tanggal: string; nomorOrder: string | null };
export const refOrder = (o: Pick<OrderKunjungan, "tanggal" | "salesCode" | "custCode">) => `${o.tanggal}|${o.salesCode}|${o.custCode}`;
/**
 * Order kunjungan yang lewat batas harinya tanpa faktur. Batas dan gangguan resminya sama dengan panel Supervisor (hitungKontrol), dengan dua beda supaya kasusnya
 * bisa selesai: tokonya tidak harus ada di JKS, dan faktur susulan juga menutupnya selama terbit sebelum order berikutnya di toko itu.
 * `ditunggu` = belum lewat batas atau gangguannya belum ditutup: bukan masalah baru, tetapi juga belum beres. Faktur tanpa Sales terpetakan (`salesCode` kosong) berlaku untuk siapa pun.
 */
export function orderBelumBerfaktur(order: readonly OrderKunjungan[], faktur: readonly { salesCode: string; customerNo: string; tanggal: string }[], insiden: readonly InsidenRingkas[], hariIni: string): { telat: OrderKunjungan[]; ditunggu: Set<string> } {
    const besar = (t: string) => t.trim().toUpperCase(), maju = (t: string, n: number) => new Date(Date.parse(t) + n * 86_400_000).toISOString().slice(0, 10);
    const terbit = new Map<string, Set<string>>(), pesan = new Map<string, Set<string>>();
    const isi = (m: Map<string, Set<string>>, k: string, v: string) => m.set(k, (m.get(k) ?? new Set()).add(v));
    for (const f of faktur) for (const toko of kodeJksUntuk(f.customerNo)) isi(terbit, `${besar(f.salesCode)}|${toko}`, f.tanggal);
    for (const o of order) isi(pesan, `${besar(o.salesCode)}|${besar(o.custCode)}`, o.tanggal);
    const telat: OrderKunjungan[] = [], ditunggu = new Set<string>();
    for (const o of order) {
        const toko = besar(o.custCode), k = `${besar(o.salesCode)}|${toko}`, g = gangguanOrder(o.tanggal, insiden);
        const sampai = g ? (g.pulih ? maju(tanggalWita(g.pulih), SUSUL_GANGGUAN_HARI) : hariIni) : maju(o.tanggal, BATAS_FAKTUR_HARI[o.sumberOrder]);
        const berikut = [...pesan.get(k)!].filter((t) => t > o.tanggal).sort()[0] ?? "9999";
        if ([...(terbit.get(k) ?? []), ...(terbit.get(`|${toko}`) ?? [])].some((t) => t >= o.tanggal && (t <= sampai || t < berikut))) continue;
        if ((g && !g.ditutupPada) || sampai >= hariIni) ditunggu.add(refOrder(o)); else telat.push(o);
    }
    return { telat, ditunggu };
}

/** Satu kasus per principal dan tanggal: order satu hari yang hilang biasanya satu berkas yang belum diunggah. */
export function kelompokTanpaFaktur(baris: readonly OrderKunjungan[]): Masalah[] {
    const w = wadah();
    for (const b of baris) {
        w.isi(`${b.principle}|${b.tanggal}`, { judul: `Order ${b.principle} tanggal ${tgl(b.tanggal)} belum ada fakturnya`, divisi: "order", principal: b.principle },
            { ref: refOrder(b), label: `${b.namaToko} · ${b.custCode}`, rincian: `${b.sales}${b.nomorOrder ? `, nomor order ${b.nomorOrder}` : ""}`, tautan: null });
    }
    return w.semua();
}
