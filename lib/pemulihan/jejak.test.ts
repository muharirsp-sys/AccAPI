/*
 * Tujuan: Perubahan dan jejak auditnya jadi satu: bila jejak gagal ditulis, perubahannya ikut batal. Dulu jejak ditulis sesudah tersimpan, jadi layar
 *   berkata gagal padahal datanya sudah berubah, tanpa jejak. Mencakup Pemulihan, Kasus, SuPer AI, dan kelompok toko.
 * Caller: npm test. Dependensi: fungsi asli; `db` dipalsukan (tanpa Postgres). Side Effects: tidak ada.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { kontrolAuditLog } from "../../db/schema.ts";
import { db } from "../db.ts";
import { aturSapuan, hapusPetugas } from "../kasus/db.ts";
import { putusGrup, sahkanCocok } from "../pelanggan/db.ts";
import { putuskanPanduan, simpanSetelan, type Akun } from "../super-ai/db.ts";
import { bukaInsiden, catatDokumen, pesanNomor, pulihkanInsiden, putuskanDokumen, simpanFoto, tandaiDokumen, tutupInsiden } from "./db.ts";

const oleh = { id: "u1", nama: "Admin A" }, jam = "2026-12-20T02:00:00Z";
// Satu baris serbaguna untuk semua SELECT dan RETURNING.
const BARIS = { id: 7, n: 0, nomor: "N-1", status: "dicatat", oleh: "u2", dicatatOleh: "u1", mulai: new Date(jam), pulih: null as Date | null, dokumen: 0, susulan: 0, divisi: "kasir", principal: "", kode: "SOP-1", versi: 1, kode_toko: "T1" };

/** Jalankan `fn` dengan basis palsu; hasil = tulisan yang benar-benar tersimpan. `gagal` = jejak audit menolak ditulis. */
async function jalan(fn: () => Promise<unknown>, gagal: boolean, baris: Partial<typeof BARIS> = {}) {
    const simpan: string[] = [], rows = [{ ...BARIS, ...baris }];
    const rantai = (jalankan: () => unknown): unknown => new Proxy(() => {}, { get: (_, k) => (k === "then" ? (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve().then(jalankan).then(ok, no) : () => rantai(jalankan)) });
    const pintu = (catat: (x: string) => void) => {
        const tulis = (jenis: string) => (tabel: unknown) => rantai(() => {
            if (tabel === kontrolAuditLog) { if (gagal) throw new Error("jejak gagal"); catat("jejak"); } else catat(jenis);
            return rows;
        });
        const baca = () => rantai(() => rows);
        return { select: baca, selectDistinct: baca, selectDistinctOn: baca, insert: tulis("ubah"), update: tulis("ubah"), delete: tulis("ubah"), execute: (q: { queryChunks?: unknown[] }) => rantai(() => { if (/INSERT INTO toko_grup/.test(JSON.stringify(q.queryChunks?.map((c) => (c as { value?: unknown }).value)))) catat("ubah"); return { rows, rowCount: 1 }; }) };
    };
    const palsu = { ...pintu((x) => simpan.push(x)), transaction: async (kerja: (tx: unknown) => Promise<unknown>) => { const tunda: string[] = []; const h = await kerja(pintu((x) => tunda.push(x))); simpan.push(...tunda); return h; } };
    const asli = Object.keys(palsu).map((k) => [k, Object.getOwnPropertyDescriptor(db, k)] as const);
    for (const [k, value] of Object.entries(palsu)) Object.defineProperty(db, k, { configurable: true, value });
    let galat: string | null = null;
    try { await fn(); } catch (e) { galat = (e as Error).message; } finally {
        for (const [k, d] of asli) { if (d) Object.defineProperty(db, k, d); else delete (db as unknown as Record<string, unknown>)[k]; }
    }
    return { simpan, galat };
}

const akun: Akun = { ...oleh, izin: new Set<string>(), peran: "admin" } as unknown as Akun;
const KASUS: [string, () => Promise<unknown>, Partial<typeof BARIS>?][] = [
    ["cetak nomor", () => pesanNomor({ unit: "KASIR", formulir: "F01", jumlah: 1 }, "2026-12-20", oleh)],
    ["catat formulir", () => catatDokumen({ nomor: "N-1", kejadianPada: jam, pelaku: "Budi" }, oleh)],
    ["tandai formulir", () => tandaiDokumen({ nomor: "N-1", status: "rusak", catatan: "kertas sobek" }, oleh)],
    ["putuskan formulir", () => putuskanDokumen({ nomor: "N-1", putusan: "tidak_pasti", catatan: "belum ketemu" }, oleh)],
    ["foto formulir", () => simpanFoto("N-1", "foto.jpg", oleh)],
    ["buka gangguan", () => bukaInsiden({ jenis: "accapi", keterangan: "putus total", mulai: jam }, oleh)],
    ["gangguan pulih", () => pulihkanInsiden({ id: 7, pulih: "2026-12-20T03:00:00Z" }, oleh)],
    ["tutup gangguan", () => tutupInsiden({ id: 7, evaluasi: "kabel diganti baru" }, oleh), { pulih: new Date(jam) }],
    ["hapus petugas kasus", () => hapusPetugas(7, oleh as never)],
    ["jeda pemeriksaan kasus", () => aturSapuan("bayar_belum_masuk" as never, false, "sedang diperbaiki", oleh as never)],
    ["setelan SuPer AI", () => simpanSetelan({ fitur: "asisten", aktif: false }, akun)],
    ["sahkan SOP", () => putuskanPanduan(akun, 7, "terbit", jam)],
    ["putus kelompok toko", () => putusGrup({ toko: [{ kode: "T1", nama: ["A", "B"] }], keputusan: "satu_toko", catatan: "alamat sama" }, oleh)],
    ["sahkan toko cocok", () => sahkanCocok(1, oleh)],
];
for (const [nama, fn, baris] of KASUS) {
    test(`${nama}: tersimpan bersama jejaknya, dan batal bila jejaknya gagal`, async () => {
        const baik = await jalan(fn, false, baris);
        assert.equal(baik.galat, null);
        assert.ok(baik.simpan.includes("ubah") && baik.simpan.includes("jejak"), `tersimpan: ${baik.simpan}`);
        assert.deepEqual(await jalan(fn, true, baris), { simpan: [], galat: "jejak gagal" });
    });
}
