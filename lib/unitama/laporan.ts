/*
 * Tujuan: Baris laporan penjualan Unitama Sari Mas (portal lapdis.unitamasarimas.com) dari detail.do faktur INV + retur RJN
 *   Accurate — 50 kolom persis "Laporan Unitama Sari Mas.xlsx" admin (format Laporan Harian / Power Query 2.3).
 * Caller: lib/unitama/jalankan.ts.
 * Dependensi: tidak ada (murni).
 * Main Functions: KOLOM_UNITAMA, barisDokumen, lengkapi, totalDpp.
 * Side Effects: tidak ada.
 * Aturan (dicocokkan ke berkas admin Nov 2026, 3.667 baris): faktur — ALAMAT = jalan, NPWP tanpa nol depan, JENISMARKET kosong,
 *   SATUAN_KECIL = satuan dasar; retur — nilai negatif, TGL_JT = tanggal retur, ALAMAT = alamat lengkap, NPWP apa adanya,
 *   JENISMARKET = kategori pelanggan, QTYBONUS/Value Los/Qty Los = 0. REM = keterangan dokumen. Penanda AO/EC/Item Aktif/
 *   Nota Batal/Jumlah Nota Retur = 1 hanya di baris pertama kombinasinya (laporan_harian.build_salesbase).
 *   Lapdis menghitung "Total Omset" = jumlah DPP (terbukti: unggahan 26 Nov 07.50 = DPP 1–25 Nov).
 */
export type Obj = Record<string, unknown>;
export type Baris = Record<(typeof KOLOM_UNITAMA)[number], string | number | null>;

export const PRINCIPAL_UNITAMA = "UNITAMA SARI MAS, PT";
// ponytail: GOLONGAN/NAMA SM disalin dari berkas admin Nov 2026 (STANLEY/IRMAN), bukan laporan_harian_lookups.json yang masih
// DENNY/HENDRIK. Ubah di sini bila SPV/SM Unitama berganti.
const GOLONGAN = "STANLEY", NAMA_SM = "IRMAN", JENIS_PRODUK = "MIX NON FOOD";
const PENJ = "1. Penjualan Bruto", RETUR = "2. (-) Retur Penjualan";

export const KOLOM_UNITAMA = ["NO_NOTA", "TANGGAL", "TGL_JT", "KODE_CUST", "CUSTOMER", "KODE_SALESMAN", "SALESMAN", "KODE_BARANG",
    "NAMA_BARANG", "QTY", "HARGA", "POTONGAN", "NILAI_JUAL", "SATUAN", "NPWP", "GOLONGAN", "GDGNAMA", "ALAMAT", "KOTA", "QTYBONUS",
    "JUMLAH", "PRINCIPAL", "JENISPRODUK", "KELOMPOKPRODUK", "MARKET", "JENISMARKET", "REGION", "QTY_REF", "UNIT_REF", "TAHUN", "BULAN",
    "JENIS_TRANSAKSI", "QTYKONV", "QTY_SATUANKECIL", "SATUAN_KECIL", "REM", "Value Los", "AO", "EC", "Item batal", "Nota Batal",
    "Qty Los", "@ Toko Retur", "Value Retur Termasuk Batal (Exc.PPN)", "DPP", "Harga Sesuai Inputan", "Item Aktif",
    "Jumlah Nota Retur", "Mapping_PIC.NAMA SM", "Kategori Baru"] as const;

const o = (v: unknown) => (v && typeof v === "object" ? v as Obj : {});
const teks = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const angka = (v: unknown) => Number(v) || 0;
const kosongNull = (v: unknown) => teks(v) || null;
/** "dd/mm/yyyy" Accurate → "yyyy-mm-dd" (ditulis ke Excel sebagai tanggal pendek). */
export const isoDari = (dmy: unknown) => teks(dmy).split("/").reverse().join("-");

/**
 * Baris Unitama dari satu dokumen detail.do; barang principal lain dilewati. Penanda per kombinasi diisi `lengkapi`.
 * kategori = id kategori pelanggan → nama (customer-category/list.do; detail retur tidak membawa namanya).
 */
export function barisDokumen(dok: unknown, retur: boolean, kategori: Map<number, string>): Baris[] {
    const d = o(dok), pel = o(d.customer), alamat = o(pel.shipAddress), s = retur ? -1 : 1;
    const tanggal = isoDari(d.transDate);
    const npwp = teks(pel.npwpNo);
    const hasil: Baris[] = [];
    for (const e of (d.detailItem as Obj[] | undefined) ?? []) {
        const barang = o(e.item);
        if (teks(barang.charField1) !== PRINCIPAL_UNITAMA) continue;
        const qty = angka(e.quantity), harga = angka(e.unitPrice), dpp = angka(e.dppAmount);
        const potongan = angka(e.itemCashDiscount);
        const rem = kosongNull(d.description);
        hasil.push({
            NO_NOTA: teks(d.number), TANGGAL: tanggal, TGL_JT: retur ? tanggal : isoDari(d.dueDate) || tanggal,
            KODE_CUST: teks(pel.charField1) || teks(pel.customerNo), CUSTOMER: teks(pel.name),
            KODE_SALESMAN: teks(o((e.salesmanList as unknown[] | undefined)?.[0]).number), SALESMAN: teks(e.salesmanName),
            KODE_BARANG: teks(barang.no), NAMA_BARANG: teks(e.detailName) || teks(barang.name),
            QTY: s * qty, HARGA: s * harga, POTONGAN: s * potongan, NILAI_JUAL: s * (e.grossAmount !== undefined ? angka(e.grossAmount) : qty * harga),
            SATUAN: teks(o(e.itemUnit).name),
            // Ekspor Accurate admin: NPWP faktur terbaca angka (nol depan hilang), NPWP retur tetap teks.
            NPWP: !npwp || /^0+$/.test(npwp) ? null : retur ? npwp : npwp.replace(/^0+/, ""),
            GOLONGAN, GDGNAMA: teks(o(e.warehouse).description), ALAMAT: kosongNull(retur ? alamat.address : alamat.street),
            KOTA: kosongNull(alamat.city), QTYBONUS: retur ? 0 : null, JUMLAH: s * (dpp + angka(e.tax1Amount)),
            PRINCIPAL: PRINCIPAL_UNITAMA, JENISPRODUK: teks(d.branchName) || JENIS_PRODUK, KELOMPOKPRODUK: "",
            MARKET: kosongNull(pel.charField2), JENISMARKET: retur ? kategori.get(angka(pel.categoryId)) ?? "" : "",
            REGION: kosongNull(pel.charField3), QTY_REF: "", UNIT_REF: "",
            TAHUN: Number(tanggal.slice(0, 4)), BULAN: Number(tanggal.slice(5, 7)), JENIS_TRANSAKSI: retur ? RETUR : PENJ, QTYKONV: "",
            QTY_SATUANKECIL: s * qty * (angka(e.unitRatio) || 1), SATUAN_KECIL: retur ? null : kosongNull(o(barang.unit1).name),
            REM: rem, "Value Los": retur ? 0 : null, AO: 0, EC: 0, "Item batal": (rem ?? "").toUpperCase().includes("BATAL") ? 1 : 0,
            "Nota Batal": 0, "Qty Los": retur ? 0 : null, "@ Toko Retur": 0,
            "Value Retur Termasuk Batal (Exc.PPN)": retur ? Math.abs(dpp) : 0, DPP: s * dpp, "Harga Sesuai Inputan": s * harga,
            "Item Aktif": 0, "Jumlah Nota Retur": 0, "Mapping_PIC.NAMA SM": NAMA_SM,
            "Kategori Baru": /SIRUP/i.test(teks(e.detailName)) ? "Cordial" : /Nutrijell/i.test(teks(e.detailName)) ? "Nutrijell" : "REGULER",
        });
    }
    return hasil;
}

/** Urut tanggal → nota → baris, lalu isi penanda "baris pertama kombinasi" seperti build_salesbase. Mengubah dan mengembalikan `baris`. */
export function lengkapi(baris: Baris[]): Baris[] {
    baris.sort((a, b) => String(a.TANGGAL).localeCompare(String(b.TANGGAL)) || String(a.NO_NOTA).localeCompare(String(b.NO_NOTA)));
    const pertama = (kunci: (r: Baris) => string, kolom: keyof Baris, saring: (r: Baris) => boolean) => {
        const lihat = new Set<string>();
        for (const r of baris) if (saring(r) && !lihat.has(kunci(r))) { lihat.add(kunci(r)); r[kolom] = 1; }
    };
    const jual = (r: Baris) => r.JENIS_TRANSAKSI === PENJ;
    pertama((r) => `${r.KODE_SALESMAN}|${r.KODE_CUST}`, "AO", jual);
    pertama((r) => `${r.KODE_SALESMAN}|${r.KODE_CUST}|${r.TANGGAL}`, "EC", jual);
    pertama((r) => `${r.KODE_CUST}|${r.KODE_BARANG}`, "Item Aktif", jual);
    const nota = (r: Baris) => `${r.KODE_SALESMAN}|${r.NO_NOTA}|${r.KODE_CUST}`;
    pertama(nota, "Nota Batal", (r) => r["Item batal"] === 1);
    pertama(nota, "Jumlah Nota Retur", (r) => r.JENIS_TRANSAKSI === RETUR);
    for (const r of baris) r["@ Toko Retur"] = r["Jumlah Nota Retur"];
    return baris;
}

/** "Total Omset" versi lapdis (jumlah DPP, retur sudah negatif), dibulatkan rupiah. */
export const totalDpp = (baris: Baris[]) => Math.round(baris.reduce((t, r) => t + angka(r.DPP), 0));

// ---------- status putaran robot (riwayat data/unitama/log.jsonl) ----------
/** diterima/revisi/diperiksa = perubahan status laporan di lapdis sesudah unggah; tidak-jalan = penjaga server (robot tak melapor). */
export const STATUS_UNITAMA = ["terkirim", "ditahan", "dilewati", "gagal", "uji", "diterima", "revisi", "diperiksa", "tidak-jalan"] as const;
export type StatusUnitama = (typeof STATUS_UNITAMA)[number];
type Putaran = { waktu?: string; tanggal: string; sumber: string; status: string; galat?: string[]; peringatan?: string[] };

export const kemarinDari = (iso: string) => {
    const t = new Date(`${iso}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() - 1);
    return t.toISOString().slice(0, 10);
};

/**
 * Sudahkah robot laptop menuntaskan tanggal itu? Tuntas = terkirim, closing ditahan, atau dilewati karena belum ada data (berperingatan).
 * Peringatan penjaga yang sudah tercatat untuk tanggal itu juga dianggap tuntas agar admin tidak diemail dua kali.
 */
export function cekPutaranRobot(riwayat: Putaran[], tanggal: string): { ok: boolean; pesan: string } {
    const milik = riwayat.filter((r) => r.tanggal === tanggal);
    if (milik.some((r) => r.sumber === "server-penjaga")) return { ok: true, pesan: "sudah diperingatkan" };
    const robot = milik.filter((r) => r.sumber.startsWith("laptop") && r.sumber !== "laptop-uji" && r.sumber !== "laptop-pantau");
    if (robot.some((r) => r.status === "terkirim" || r.status === "ditahan" || (r.status === "dilewati" && r.peringatan?.length))) return { ok: true, pesan: "" };
    const akhir = robot[0]; // riwayat terbaru dulu
    return { ok: false, pesan: akhir
        ? `Putaran robot terakhir (${akhir.waktu ?? "-"}) berstatus ${akhir.status}${akhir.galat?.length ? `: ${akhir.galat.join(" | ")}` : ""}; laporan belum terkirim`
        : "Belum ada satu pun putaran robot laptop untuk tanggal ini sampai pukul 12.30 WITA; laporan belum terkirim" };
}
