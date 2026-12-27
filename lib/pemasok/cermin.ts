/*
 * Tujuan: Menyalin daftar pemasok Accurate (owner Q478): nama, NPWP, alamat, lama bayar, dan rekening yang tercatat di sana. Pemasok yang belum dikenal didaftarkan sendiri; hubungan yang sudah ditetapkan orang tidak diubah.
 * Caller: lib/dana/jadwal (tiap 3 jam). Uji: ./pemasok-pg.test.ts. Dependensi: lib/accurate-baca, lib/gudang/cermin (tandai), lib/umum/dasar (kunci, catat). Main Functions: salinPemasok.
 * Side Effects: GET Accurate vendor/list.do dan vendor/detail.do; tulis pemasok, pemasok_accurate, umum_jejak, sync_state. Tidak menulis ke Accurate.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { pemasok, pemasokAccurate } from "@/db/schema";
import { daftar, rincian, type Obj } from "@/lib/accurate-baca";
import { db } from "@/lib/db";
import { tandai, type Tx } from "@/lib/gudang/cermin";
import { baris } from "@/lib/gudang/db";
import type { AccurateCredentials } from "@/lib/sync";
import { catat, kunci } from "@/lib/umum/dasar";
import type { BankAccurate } from "./aturan";

export const MODUL_PEMASOK = "pemasok";
export const OLEH_ACCURATE = { id: "accurate", nama: "Accurate" };
const isi = (o: unknown, k: string) => { const v = (o as Obj | null)?.[k]; return v === null || v === undefined || typeof v === "object" ? "" : String(v).replace(/\s+/g, " ").trim(); };
export async function kodeBaru(tx: Pick<Tx, "execute">): Promise<string> {
    const [{ n }] = await baris<{ n: number }>(sql`SELECT coalesce(max(substr(kode, 4)::int), 0) + 1 AS n FROM pemasok`, tx);
    return `PM-${String(n).padStart(4, "0")}`;
}
export function uraiPemasok(d: Obj) {
    const bank = (Array.isArray(d.detailBank) ? d.detailBank as Obj[] : []).filter((b) => b.suspended !== true).map((b): BankAccurate => ({ bank: isi(b, "bankName"), nomor: isi(b, "bankAccount").replace(/\D/g, ""), atasNama: isi(b, "bankAccountName") })).filter((b) => b.nomor), hari = Number(isi(d.term, "netDays") || NaN);
    return { no: isi(d, "vendorNo"), nama: isi(d, "name"), kategori: isi(d.category, "name"), cabang: isi(d, "vendorBranchName"), npwp: isi(d, "npwpNo"), alamat: [isi(d, "billStreet"), isi(d, "billCity"), isi(d, "billProvince")].filter(Boolean).join(", "), telepon: isi(d, "workPhone") || isi(d, "mobilePhone"), hariBayar: Number.isInteger(hari) ? hari : null, bank };
}
/** Hanya yang berubah sejak bacaan terakhir yang dibuka rinciannya. */
export async function salinPemasok(creds: AccurateCredentials, kini = new Date()): Promise<{ dibaca: number; diubah: number }> {
    const rows = (await daftar(creds, "/vendor/list.do", { fields: "id,vendorNo,name,suspended,lastUpdate" })).filter((r) => isi(r, "name")), lama = new Map((await db.select({ id: pemasokAccurate.id, diubah: pemasokAccurate.diubah }).from(pemasokAccurate)).map((r) => [r.id, r.diubah]));
    if (!rows.length) throw new Error("daftar pemasok Accurate kosong");
    const ubah = rows.filter((r) => lama.get(Number(r.id)) !== isi(r, "lastUpdate")), rinci = await rincian(creds, "/vendor/detail.do", ubah.map((r) => r.id)) as Obj[];
    await db.transaction(async (tx) => {
        await kunci(tx);
        for (const [i, r] of ubah.entries()) {
            const id = Number(r.id), v = { ...uraiPemasok(rinci[i]), berhenti: r.suspended === true, hilang: false, diubah: isi(r, "lastUpdate"), dibacaPada: kini }, [ada] = await tx.select().from(pemasokAccurate).where(eq(pemasokAccurate.id, id));
            if (ada) {
                await tx.update(pemasokAccurate).set(v).where(eq(pemasokAccurate.id, id));
                // Nama yang belum pernah diganti orang ikut berubah bersama Accurate, asal tidak menjadi sama dengan pemasok lain.
                if (ada.nama !== v.nama) await tx.execute(sql`UPDATE pemasok SET nama = ${v.nama}, diubah_nama = ${OLEH_ACCURATE.nama}, diubah_pada = ${kini.toISOString()}::timestamptz WHERE id = ${ada.pemasokId}::uuid AND nama = ${ada.nama} AND NOT EXISTS (SELECT 1 FROM pemasok p WHERE p.id <> ${ada.pemasokId}::uuid AND p.gabung_ke IS NULL AND upper(p.nama) = ${v.nama.toUpperCase()})`);
                continue;
            }
            const [sama] = await tx.select({ id: pemasok.id }).from(pemasok).where(and(isNull(pemasok.gabungKe), sql`upper(${pemasok.nama}) = ${v.nama.toUpperCase()}`));
            let pemasokId = sama?.id;
            if (!pemasokId) {
                const [{ barang }] = await baris<{ barang: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM gudang_lpb WHERE pemasok = ${v.nama}) AS barang`, tx);
                pemasokId = crypto.randomUUID();
                await tx.insert(pemasok).values({ id: pemasokId, kode: await kodeBaru(tx), nama: v.nama, kelompok: barang ? "principal" : "lain", sahNama: OLEH_ACCURATE.nama, sahPada: kini, dibuatNama: OLEH_ACCURATE.nama, dibuatPada: kini, diubahNama: OLEH_ACCURATE.nama, diubahPada: kini });
            }
            await tx.insert(pemasokAccurate).values({ id, ...v, pemasokId });
            await catat(tx, pemasokId, `Terhubung ke pemasok Accurate ${v.no} ${v.nama}`, OLEH_ACCURATE);
        }
        await tx.execute(sql`UPDATE pemasok_accurate SET hilang = NOT (id = ANY(${sql.param(rows.map((r) => Number(r.id)))}::bigint[])), dibaca_pada = ${kini.toISOString()}::timestamptz`);
    });
    await tandai(MODUL_PEMASOK, kini.toISOString());
    return { dibaca: rows.length, diubah: ubah.length };
}
