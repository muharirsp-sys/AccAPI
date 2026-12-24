/*
 * Tujuan: Tulis jejak audit di transaksi yang sama dengan perubahannya: keduanya tersimpan atau keduanya batal, jadi "gagal" di layar memang berarti
 *   tidak ada yang berubah. (writeKontrolAudit di lib/form-kontrol/db menulis lewat koneksi sendiri, sesudah transaksi selesai.)
 * Caller: ./db, lib/kasus/db, lib/super-ai/db, lib/pelanggan/db. Dependensi: db/schema (kontrolAuditLog). Main Functions: tulisJejak.
 * Side Effects: INSERT kontrol_audit_log.
 */
import { randomUUID } from "node:crypto";
import { kontrolAuditLog } from "@/db/schema";
import type { db } from "@/lib/db";

export const tulisJejak = (tx: Pick<typeof db, "insert">, entity: string, entityId: string, action: string, oleh: { id: string; nama: string }, payload: unknown) =>
    tx.insert(kontrolAuditLog).values({ id: randomUUID(), entity, entityId, action, actorId: oleh.id, actorName: oleh.nama, payload, createdAt: new Date() });
