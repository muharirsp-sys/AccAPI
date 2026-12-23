/*
 * Tujuan: Satu-satunya jalur Pusat Barang ke Accurate (P1.2, owner Q94B, Q160B): baca rincian + stok semua gudang, lalu menulis SATU kolom nama lewat item/save.do.
 * Caller: ./db (rincianGanti, jalankanGanti). Dependensi: lib/accurate-session (kredensial sistem), lib/accurate-baca, lib/sync (header), lib/accurate-redact.
 * Main Functions: pintuAccurate, stokGudang, isiSimpan. Side Effects: HTTP GET item/detail.do; HTTP POST item/save.do (hanya lewat `simpan`, tanpa coba ulang).
 *
 * save.do pernah mengosongkan kolom yang tidak dikirim (karyawan, 20 Nov 2026), jadi pemanggil WAJIB membaca ulang dan membandingkan seluruh rincian (aturan bedaRincian).
 */
import { ambil, type Obj } from "@/lib/accurate-baca";
import { redactAccurateSecrets } from "@/lib/accurate-redact";
import { resolveSyncCredentials } from "@/lib/accurate-session";
import { accurateHeaders } from "@/lib/sync";
import type { StokGudang } from "./aturan";

export type Pintu = { rinci: (id: number) => Promise<Obj>; simpan: (isi: Obj) => Promise<string> };

export async function pintuAccurate(): Promise<Pintu> {
    const sesi = await resolveSyncCredentials();
    if (!sesi.creds) throw new Error(sesi.error);
    const creds = sesi.creds;
    return {
        rinci: async (id) => (await ambil(creds, "/item/detail.do", { id: String(id) })).d as Obj,
        /** Jawaban Accurate sebagai teks untuk jejak. Putus atau timeout juga dikembalikan sebagai teks: hasil sebenarnya ditentukan bacaan sesudahnya. */
        simpan: async (isi) => {
            try {
                const res = await fetch(`${creds.sessionHost}/accurate/api/item/save.do`, { method: "POST", headers: accurateHeaders(creds), body: JSON.stringify(isi), signal: AbortSignal.timeout(60_000) });
                return redactAccurateSecrets(`HTTP ${res.status} ${await res.text()}`).slice(0, 500);
            } catch (e) { return redactAccurateSecrets(`Tidak ada jawaban: ${e instanceof Error ? e.message : String(e)}`).slice(0, 300); }
        },
    };
}

/** Stok tiap gudang dari rincian barang; null = bentuknya tidak dikenal, jangan dianggap nol. */
export function stokGudang(d: Obj): StokGudang[] | null {
    if (!Array.isArray(d.detailWarehouseData) || !d.detailWarehouseData.length) return null;
    const stok = (d.detailWarehouseData as Obj[]).map((g) => ({ gudang: String(g?.name ?? g?.warehouseName ?? "").trim(), jumlah: typeof g?.balance === "number" ? g.balance : NaN }));
    return stok.every((g) => g.gudang && Number.isFinite(g.jumlah)) ? stok : null;
}

/** Isi item/save.do: id + nama baru, ditambah kode dan tiga kolom yang diwajibkan Accurate dengan nilai yang sedang berlaku. null = salah satunya tidak terbaca. */
export function isiSimpan(d: Obj, namaBaru: string): Obj | null {
    const kategori = (d.itemCategory as Obj | null)?.name, wajib = { no: d.no, itemType: d.itemType, unit1Name: d.unit1Name, itemCategoryName: kategori };
    return typeof d.id === "number" && Object.values(wajib).every((v) => typeof v === "string" && v) ? { id: d.id, name: namaBaru, ...wajib } : null;
}
