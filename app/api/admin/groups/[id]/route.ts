import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { accessGroup, groupPermission, userGroup, user, permissionAuditLog } from "@/db/schema";
import { requirePermission } from "@/lib/rbac/resolve";
import { KUNCI_PENSIUN, isValidPermissionKey } from "@/lib/rbac/registry";
import { anggotaTunggal, detailUtama, galat, GalatOtorisasi, jawabGalat, mulaiUtama, selesaiUtama, tolakGrupTerakhir, transaksiOtorisasi, type Tx } from "@/lib/rbac/otorisasi";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context) {
    const gate = await requirePermission(request, "users.manage");
    if (gate.response) return gate.response;

    const { id } = await context.params;
    const [group] = await db.select().from(accessGroup).where(eq(accessGroup.id, id)).limit(1);
    if (!group) return NextResponse.json({ error: "Group tidak ditemukan" }, { status: 404 });

    const permissions = await db
        .select({ key: groupPermission.permissionKey })
        .from(groupPermission)
        .where(eq(groupPermission.groupId, id));

    const members = await db
        .select({ userId: userGroup.userId, assignedAt: userGroup.assignedAt, assignedBy: userGroup.assignedBy, isPrimary: userGroup.isPrimary, userName: user.name, userEmail: user.email })
        .from(userGroup)
        .innerJoin(user, eq(userGroup.userId, user.id))
        .where(eq(userGroup.groupId, id));

    return NextResponse.json({ group, permissions: permissions.map((p) => p.key), members });
}

const tidakAda = () => new GalatOtorisasi(404, "GRUP_TIDAK_ADA", "Group tidak ditemukan");

/** Baris grup dikunci FOR UPDATE di dalam transaksi (AM-057); terhapus sesudah permintaan dibuat -> 404. */
async function kunciGrup(tx: Tx, id: string) {
    const [locked] = await tx.select().from(accessGroup).where(eq(accessGroup.id, id)).for("update");
    if (!locked) throw tidakAda();
    return locked;
}

export async function PATCH(request: NextRequest, context: Context) {
    const gate = await requirePermission(request, "users.manage");
    if (gate.response) return gate.response;

    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const actor = gate.session!.user;
    const now = new Date();

    // Semua validasi SEBELUM tulis apa pun (AM-057 LOW: dulu nama tersimpan lalu izin ditolak).
    const ubahNama = body.name !== undefined || body.description !== undefined;
    if (ubahNama && body.name !== undefined && !String(body.name ?? "").trim()) return galat(400, "INPUT_TIDAK_VALID", "Nama group wajib diisi");
    // S7-1b: kunci pensiun (KUNCI_PENSIUN) dibuang dari kiriman tanpa 400 — layar Akses Group mengirim ulang SEMUA kunci grup, termasuk
    // kunci lama yang masih ada di DB sebelum RBAC_S7_1B_PENSIUN.sql; penghapusannya tercatat di `removed` audit di bawah.
    // `ubahIzin` { tambah, cabut } = selisih terhadap yang dilihat layar: izin yang baru ditambahkan admin lain tidak ikut tercabut.
    // `permissions` (daftar penuh, menimpa semua) tetap diterima untuk layar yang masih terbuka sejak sebelum pembaruan.
    const unik = (v: unknown) => (Array.isArray(v) ? [...new Set(v as unknown[])] : []);
    const cabut = body.ubahIzin ? new Set(unik(body.ubahIzin.cabut)) : null;
    const kiriman = cabut ? unik(body.ubahIzin.tambah) : Array.isArray(body.permissions) ? unik(body.permissions) : null;
    const keys = kiriman && kiriman.filter((k) => !(typeof k === "string" && KUNCI_PENSIUN.has(k)));
    if (keys) {
        const invalid = keys.filter((k) => typeof k !== "string" || !isValidPermissionKey(k)).map(String);
        if (invalid.length > 0) return galat(400, "KUNCI_TIDAK_VALID", `Key tidak valid: ${invalid.join(", ")}`, { invalid });
    }

    try {
        // Nama + izin + audit = SATU transaksi; penjaga BL-61 sesudahnya (kunci global, lalu baris grup FOR UPDATE).
        await transaksiOtorisasi(actor.id, async (tx) => {
            const locked = await kunciGrup(tx, id);
            if (ubahNama) {
                const name = String(body.name ?? locked.name).trim();
                const description = String(body.description ?? locked.description ?? "").trim();
                if (locked.isPreset && name !== locked.name) {
                    throw new GalatOtorisasi(409, "PRESET_NAMA_TERKUNCI", "Nama grup preset tidak bisa diubah.");
                }
                await tx.update(accessGroup).set({ name, description, updatedAt: now }).where(eq(accessGroup.id, id));
                await tx.insert(permissionAuditLog).values({
                    id: randomUUID(), actorUserId: actor.id, actorName: actor.name,
                    action: "group.update", targetGroupId: id, detail: { name, description }, createdAt: now,
                });
            }
            if (keys) {
                // AM-057: kunci lama dibaca SESUDAH baris grup terkunci -> audit added/removed pasti.
                const before = new Set((await tx.select({ key: groupPermission.permissionKey }).from(groupPermission).where(eq(groupPermission.groupId, id))).map((r) => r.key));
                const next = cabut ? [...new Set([...before, ...(keys as string[])])].filter((k) => !cabut.has(k)) : keys as string[];
                if (locked.isPreset && locked.name === "Admin" && !next.includes("users.manage")) {
                    throw new GalatOtorisasi(409, "ADMIN_PRESET_TERKUNCI", "Kunci users.manage pada grup preset Admin tidak bisa dicabut.");
                }
                const added = next.filter((k) => !before.has(k)).sort();
                const removed = [...before].filter((k) => !next.includes(k)).sort();
                await tx.delete(groupPermission).where(eq(groupPermission.groupId, id));
                if (next.length > 0) await tx.insert(groupPermission).values(next.map((k) => ({ groupId: id, permissionKey: k })));
                await tx.insert(permissionAuditLog).values({
                    id: randomUUID(), actorUserId: actor.id, actorName: actor.name,
                    action: "group_permission.sync", targetGroupId: id, detail: { keyCount: next.length, added, removed }, createdAt: now,
                });
            }
        });
    } catch (e) {
        return jawabGalat(e);
    }
    return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, context: Context) {
    const gate = await requirePermission(request, "users.manage");
    if (gate.response) return gate.response;

    const { id } = await context.params;
    const actor = gate.session!.user;
    const now = new Date();
    try {
        await transaksiOtorisasi(actor.id, async (tx) => {
            const existing = await kunciGrup(tx, id);
            if (existing.isPreset) throw new GalatOtorisasi(409, "PRESET_TIDAK_BISA_DIHAPUS", "Preset group tidak bisa dihapus");
            tolakGrupTerakhir(await anggotaTunggal(tx, id));
            // Semua anggota: grup utama efektif + role dihitung ulang di transaksi yang sama (peninjau S7-0 #2).
            const members = await tx.select({ userId: userGroup.userId, name: user.name }).from(userGroup).innerJoin(user, eq(user.id, userGroup.userId)).where(eq(userGroup.groupId, id));
            const lama = new Map<string, Awaited<ReturnType<typeof mulaiUtama>>>();
            for (const mb of members) lama.set(mb.userId, await mulaiUtama(tx, mb.userId));
            await tx.delete(groupPermission).where(eq(groupPermission.groupId, id));
            await tx.delete(userGroup).where(eq(userGroup.groupId, id));
            await tx.delete(accessGroup).where(eq(accessGroup.id, id));
            for (const mb of members) {
                const hasil = await selesaiUtama(tx, mb.userId, lama.get(mb.userId) ?? null);
                await tx.insert(permissionAuditLog).values({
                    id: randomUUID(), actorUserId: actor.id, actorName: actor.name, action: "user_group.remove", targetUserId: mb.userId, targetGroupId: id,
                    detail: { userName: mb.name, groupName: existing.name, via: "group.delete", ...detailUtama(lama.get(mb.userId) ?? null, hasil) }, createdAt: now,
                });
            }
            await tx.insert(permissionAuditLog).values({
                id: randomUUID(), actorUserId: actor.id, actorName: actor.name,
                action: "group.delete", targetGroupId: id, detail: { name: existing.name, memberCount: members.length }, createdAt: now,
            });
        });
    } catch (e) {
        return jawabGalat(e);
    }
    return NextResponse.json({ ok: true });
}
