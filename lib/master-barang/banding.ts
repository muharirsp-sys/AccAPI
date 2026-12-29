/*
 * Tujuan: Mencegah master ganda dan nama barang yang salah (owner 29 Des 2026): kode, nama, dan barcode barang di Form Fix dibandingkan dengan semua barang Accurate dan master lain sebelum master dipakai.
 * Caller: ./service.ts (rincian dan finalisasi). Uji: ./banding.test.ts.
 * Dependensi: ./engine (tipe, damerau), ./nama, lib/pusat-barang/aturan (uraiNama, samaKata). Main Functions: bandingAccurate. Side Effects: tidak ada.
 *
 * Kemiripan hanya memberi tahu. Yang menghentikan finalisasi: kode yang sudah dipakai barang lain dan nama yang sudah ada dengan kode lain.
 * Nama yang hanya beda cara menulisnya ("SHMP 24 PCS X 100GR" dan "SHAMPOO 100GR X 24 PCS") dihitung nama yang sama.
 */
import { rapiBarcode, rapiKode, samaKata, uraiNama, type BarangAda } from "@/lib/pusat-barang/aturan";
import { damerau, type FormFixRow, type QcIssue } from "./engine";
import { rapikanNama } from "./nama";

type Ada = Pick<BarangAda, "no" | "nama" | "nonaktif" | "kodeResmi"> & Partial<Pick<BarangAda, "barcode">>;
const rapi = (s: string) => s.toUpperCase().replace(/\s+/g, " ").trim();
/** Kolom keterangan tambahan pada form berisi barcode atau keterangan lain; hanya yang seluruhnya angka yang dianggap barcode. */
const barcodeForm = (s: string) => (/^[\d\s]+$/.test(s) ? rapiBarcode(s) : "");
const tulis = (x: Ada) => `${x.no} "${x.nama}"${x.nonaktif ? " (nonaktif)" : ""}`;
/** Beda satu huruf pada kata yang cukup panjang = salah ketik (NIACINAMIDE dan NIACINAMIDA). Dua huruf pertama atau terakhirnya pasti masih sama, jadi sisanya tidak perlu dihitung. */
const sama = (a: string, b: string) => samaKata(a, b) || (Math.min(a.length, b.length) >= 5 && Math.abs(a.length - b.length) <= 1 && (a.slice(0, 2) === b.slice(0, 2) || a.slice(-2) === b.slice(-2))
    && !/\d/.test(a + b) && damerau(a, b) === 1);
/** Nama yang sudah diurai. ponytail: disimpan selama proses hidup dan dikosongkan bila terlalu banyak; ±4.500 nama Accurate jarang berubah. */
const URAI = new Map<string, ReturnType<typeof uraiNama> & { rapi: string }>();
function urai(nama: string, no: string) {
    const kode2 = rapiKode(no).slice(0, 2), kunci = `${kode2}|${nama}`;
    let u = URAI.get(kunci);
    if (!u) {
        if (URAI.size > 20_000) URAI.clear();
        const utuh = rapikanNama(nama, kode2);
        URAI.set(kunci, u = { ...uraiNama(utuh), rapi: utuh });
    }
    return u;
}
/** Tiap kata punya pasangannya sendiri. Kata yang sudah berpasangan boleh pindah, supaya WHITE tidak menahan WHITENING yang dibutuhkan WHTNG. */
function berpasangan(kata: readonly string[], lain: readonly string[]): boolean {
    const milik = new Map<number, number>();
    const cari = (k: number, dicoba: Set<number>): boolean => lain.some((x, i) => {
        if (dicoba.has(i) || !sama(kata[k], x)) return false;
        dicoba.add(i);
        const pemakai = milik.get(i);
        if (pemakai !== undefined && !cari(pemakai, dicoba)) return false;
        milik.set(i, k);
        return true;
    });
    return kata.every((_, k) => cari(k, new Set()));
}

/**
 * Mirip = ukuran dan isi sama, dan semua kata di salah satu nama ada di nama lainnya. Bila kedua nama punya kata sendiri-sendiri, itu varian lain.
 * Diukur pada 4.318 nama barang Accurate: 16% barang punya pasangan mirip menurut aturan ini, 37% bila hanya memakai skor.
 */
function mirip(a: ReturnType<typeof uraiNama>, b: ReturnType<typeof uraiNama>): boolean {
    const n = Math.min(a.kata.length, b.kata.length);
    if (!n || (2 * n) / (a.kata.length + b.kata.length) < 0.8 || a.bonus !== b.bonus || (a.isi && b.isi && a.isi !== b.isi)) return false;
    if (a.ukuran.length && b.ukuran.length && !a.ukuran.some((u) => b.ukuran.includes(u))) return false;
    return a.kata.length <= b.kata.length ? berpasangan(a.kata, b.kata) : berpasangan(b.kata, a.kata);
}

/** Barang Accurate yang berasal dari master ini sendiri tidak dihitung mirip. `lain` = barang di master principal lain yang belum tentu sudah ada di Accurate. `petaKode` = kode principal dan
 *  kode tujuannya di Mapping Principal: kode yang barangnya sudah hilang dari Accurate masih bisa ditunjuk pesanan lama. */
export async function bandingAccurate(rows: readonly FormFixRow[], barang: readonly Ada[], lain: readonly { kode: string; nama: string; principal: string }[] = [], petaKode: readonly { no: string; sumber: string }[] = []): Promise<QcIssue[]> {
    // Urutannya tetap: tiga barang pertama ikut tertulis di temuan, dan konfirmasi orang melekat pada temuan itu.
    const semua = [...barang].sort((a, b) => (a.no < b.no ? -1 : a.no > b.no ? 1 : 0));
    const issues: QcIssue[] = [], perKode = new Map(semua.map((x) => [rapiKode(x.no), x])), perNama = new Map<string, Ada[]>(), perResmi = new Map<string, Ada[]>(), perBarcode = new Map<string, Ada[]>(), barcodeBaris = new Map<string, number[]>();
    const masuk = (peta: Map<string, Ada[]>, k: string, x: Ada) => peta.set(k, [...peta.get(k) ?? [], x]);
    for (const x of semua) { masuk(perNama, urai(x.nama, x.no).rapi, x); for (const k of new Set(x.kodeResmi.map(rapiKode))) masuk(perResmi, k, x); for (const k of new Set((x.barcode ?? []).map(rapiBarcode))) if (k) masuk(perBarcode, k, x); }
    for (const r of rows) { const b = barcodeForm(r.ketTambahan); if (b) barcodeBaris.set(b, [...barcodeBaris.get(b) ?? [], r.no]); }
    const daftar = semua.map((x) => ({ x, u: urai(x.nama, x.no) })), kodeLain = new Map(lain.map((x) => [x.kode, x])), sendiri = new Set(rows.map((r) => rapiKode(r.kodeBarangWin2)));
    const catat = (severity: QcIssue["severity"], code: string, row: number, message: string) => issues.push({ severity, code, row, message });
    for (const [urutan, r] of rows.entries()) {
        // Master besar butuh beberapa detik: permintaan lain (Sales di lapangan) diberi giliran di sela-selanya.
        if (urutan % 10 === 9) await new Promise((lanjut) => setImmediate(lanjut));
        const kode = rapiKode(r.kodeBarangWin2), u = urai(r.namaWin, kode), ada = perKode.get(kode), samaNama = Boolean(ada) && urai(ada!.nama, kode).rapi === u.rapi, kembar = (perNama.get(u.rapi) ?? []).filter((x) => rapiKode(x.no) !== kode);
        if (ada && !samaNama) catat("error", "KODE_DIPAKAI", r.no, `Kode ${kode} sudah dipakai di Accurate untuk "${ada.nama}".`);
        const milik = kodeLain.get(kode);
        if (milik) catat("error", "KODE_MASTER_LAIN", r.no, `Kode ${kode} juga dipakai di master ${milik.principal} untuk "${milik.nama}".`);
        const pesananLama = ada ? [] : [...new Set(petaKode.filter((x) => rapiKode(x.no) === kode && rapiKode(x.sumber) !== rapiKode(r.kodePcpl)).map((x) => x.sumber))];
        if (pesananLama.length) catat("warning", "KODE_MAPPING", r.no, `Kode ${kode} masih dipakai Mapping Principal untuk kode principal ${pesananLama.sort().slice(0, 3).join(", ")}, jadi pesanan berkode itu akan masuk ke barang ini.`);
        const aktif = kembar.filter((x) => !x.nonaktif);
        if (aktif.length) catat("error", "NAMA_KEMBAR", r.no, `Nama ini sudah ada di Accurate dengan kode lain: ${aktif.map((x) => x.no).join(", ")}.`);
        if (ada && samaNama) { catat("info", "SUDAH_ADA", r.no, `Sudah ada di Accurate dengan kode dan nama yang sama${rapi(ada.nama) === rapi(r.namaWin) ? "" : ` (di sana tertulis "${ada.nama}")`}${ada.nonaktif ? ", tetapi nonaktif" : ""}.`); continue; }
        const resmi = (perResmi.get(rapiKode(r.kodePcpl)) ?? []).filter((x) => rapiKode(x.no) !== kode);
        if (r.kodePcpl && resmi.length) catat("warning", "KODE_PRINCIPAL_SAMA", r.no, `Kode principal ${r.kodePcpl} sudah terhubung ke barang Accurate ${resmi.slice(0, 3).map(tulis).join("; ")}.`);
        const barcode = barcodeForm(r.ketTambahan), sebarcode = barcode ? (perBarcode.get(barcode) ?? []).filter((x) => rapiKode(x.no) !== kode && !resmi.includes(x)) : [], sebaris = barcodeBaris.get(barcode) ?? [];
        if (sebarcode.length) catat("warning", "BARCODE_SAMA", r.no, `Barcode ${barcode} sudah dipakai barang Accurate ${sebarcode.slice(0, 3).map(tulis).join("; ")}.`);
        if (sebaris.length > 1 && sebaris[0] === r.no) catat("warning", "BARCODE_SAMA", r.no, `Barcode ${barcode} dipakai baris ${sebaris.join(", ")}.`);
        const dekat = daftar.filter((y) => !sendiri.has(rapiKode(y.x.no)) && !aktif.includes(y.x) && !resmi.includes(y.x) && !sebarcode.includes(y.x) && mirip(u, y.u)).map((y) => y.x);
        if (dekat.length) catat("warning", "MIRIP_ACCURATE", r.no, `Mirip barang yang sudah ada di Accurate: ${dekat.slice(0, 3).map(tulis).join("; ")}${dekat.length > 3 ? `, dan ${dekat.length - 3} lagi` : ""}.`);
    }
    return issues;
}
