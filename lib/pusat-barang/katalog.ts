/*
 * Tujuan: Membaca katalog produk dan hubungan antar produk dari berkas Excel (P1.2, owner Q1157-Q1158): lembar "Master" (satu baris per kode Accurate) dan "Relasi".
 * Caller: app/api/pusat-barang/katalog/route.ts. Dependensi: xlsx. Main Functions: bacaKatalog. Side Effects: tidak ada. Uji: ./katalog.test.ts.
 *
 * Isinya usulan: BD yang mengesahkan. Berkasnya data internal, jadi tidak pernah disimpan di repo.
 */
import * as XLSX from "xlsx";
import type { Hubungan } from "./aturan";

export type BarangKatalog = { itemNo: string; principal: string; merek: string; kategori: string; subkategori: string; jenis: string; atribut: string; kanal: string };
export type HubunganKatalog = { principalAsal: string; jenisAsal: string; principalTujuan: string; jenisTujuan: string; hubungan: Hubungan; alasan: string };
export type IsiKatalog = { barang: BarangKatalog[]; hubungan: HubunganKatalog[]; lewat: number };

const KOLOM_BARANG = { itemNo: "Kode Accurate", principal: "Principal ringkas", merek: "Merek atau seri usulan", kategori: "Kategori", subkategori: "Subkategori", jenis: "Jenis usulan", atribut: "Atribut atau kebutuhan", kanal: "Kanal potensial" } as const;
const KOLOM_HUBUNGAN = { principalAsal: "Principal asal", jenisAsal: "Jenis asal", principalTujuan: "Principal tujuan", jenisTujuan: "Jenis tujuan", hubungan: "Jenis hubungan", alasan: "Alasan dan syarat" } as const;
const HUBUNGAN: Record<string, Hubungan> = { pelengkap: "pelengkap", pengganti: "pengganti", "kategori sama": "kategori_sama" };

const rapi = (v: unknown) => { const t = String(v ?? "").replace(/\s+/g, " ").trim(); return t === "—" || t === "-" ? "" : t.slice(0, 300); };
function lembar<K extends string>(wb: XLSX.WorkBook, nama: string, kolom: Record<K, string>): Record<K, string>[] {
    const ws = wb.Sheets[wb.SheetNames.find((n) => n.trim().toLowerCase() === nama.toLowerCase()) ?? ""];
    if (!ws) throw new Error(`Lembar "${nama}" tidak ada di berkas ini.`);
    const isi = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "" }), kunci = Object.keys(kolom) as K[];
    const kepala = isi.findIndex((r) => kunci.every((k) => r.some((c) => rapi(c).toLowerCase() === kolom[k].toLowerCase())));
    if (kepala < 0) throw new Error(`Lembar "${nama}" harus punya kolom: ${kunci.map((k) => kolom[k]).join(", ")}.`);
    const letak = kunci.map((k) => isi[kepala].findIndex((c) => rapi(c).toLowerCase() === kolom[k].toLowerCase()));
    return isi.slice(kepala + 1).map((r) => Object.fromEntries(kunci.map((k, i) => [k, rapi(r[letak[i]])])) as Record<K, string>);
}
/** Baris tanpa kunci lengkap dilewati dan dihitung; kunci yang muncul dua kali memakai baris terakhir. Bentuk berkas yang salah = Error dengan pesan untuk pengguna. */
export function bacaKatalog(berkas: Buffer | ArrayBuffer): IsiKatalog {
    const wb = XLSX.read(berkas, { type: berkas instanceof ArrayBuffer ? "array" : "buffer" }), barang = new Map<string, BarangKatalog>(), hubungan = new Map<string, HubunganKatalog>();
    let lewat = 0;
    for (const b of lembar(wb, "Master", KOLOM_BARANG)) { if (b.itemNo && b.principal && b.jenis) barang.set(b.itemNo, b); else if (Object.values(b).some(Boolean)) lewat++; }
    for (const h of lembar(wb, "Relasi", KOLOM_HUBUNGAN)) {
        const jenis = HUBUNGAN[h.hubungan.toLowerCase()];
        if (jenis && h.principalAsal && h.jenisAsal && h.principalTujuan && h.jenisTujuan) hubungan.set([h.principalAsal, h.jenisAsal, h.principalTujuan, h.jenisTujuan, jenis].join("|"), { ...h, hubungan: jenis });
        else if (Object.values(h).some(Boolean)) lewat++;
    }
    return { barang: [...barang.values()], hubungan: [...hubungan.values()], lewat };
}
