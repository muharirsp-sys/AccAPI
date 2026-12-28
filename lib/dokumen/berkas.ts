/*
 * Tujuan: Menyimpan berkas asli dokumen dan bukti pemasok apa adanya, beserta sidik isinya (owner Q737, Q738) dan tanda tangan bersertifikat di dalam PDF-nya (Q801). Tidak dikecilkan dan tidak pernah ditimpa.
 * Caller: lib/dokumen/db, lib/pemasok/db. Dependensi: lib/hr/orang (tipeBerkas, MAKS_BERKAS). Main Functions: siapkanAsli, simpanAsli. Side Effects: tulis dokumen_berkas.
 */
import { createHash } from "node:crypto";
import { dokumenBerkas } from "@/db/schema";
import { teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { tolak, type Tolak } from "@/lib/hr/dasar";
import { MAKS_BERKAS, tipeBerkas, type BerkasMasuk } from "@/lib/hr/orang";
import { bacaTanda } from "./sertifikat";

export type BerkasAsli = { nama: string; tipe: string; isi: Buffer; sidik: string };
const KANTOR: Record<string, string> = { docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
/** Word dan Excel dikenali dari isi dan namanya; isinya tidak dibuka. */
const tipeAsli = (b: Buffer, nama: string) => tipeBerkas(b) ?? (b.subarray(0, 4).toString("latin1") === "PK\u0003\u0004" ? KANTOR[nama.toLowerCase().split(".").pop() ?? ""] ?? null : null);
export function siapkanAsli(f: BerkasMasuk | null): BerkasAsli | null | Tolak {
    if (!f) return null;
    const nama = teks(f.nama, 160) || "berkas", tipe = tipeAsli(f.isi, nama);
    if (f.isi.length > MAKS_BERKAS) return tolak(413, "Berkas paling besar 8 MB.");
    return tipe ? { nama, tipe, isi: f.isi, sidik: createHash("sha256").update(f.isi).digest("hex") } : tolak(400, "Berkas harus PDF, foto (JPG atau PNG), Word (.docx), atau Excel (.xlsx).");
}
export async function simpanAsli(tx: Tx, f: BerkasAsli | null, a: { id: string; nama: string }): Promise<string | null> {
    if (!f) return null;
    const id = crypto.randomUUID();
    await tx.insert(dokumenBerkas).values({ id, nama: f.nama, tipe: f.tipe, ukuran: f.isi.length, sidik: f.sidik, isi: f.isi, tanda: bacaTanda(f.isi), olehId: a.id, olehNama: a.nama, pada: new Date() });
    return id;
}
