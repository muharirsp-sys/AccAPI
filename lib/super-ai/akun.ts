/*
 * Tujuan: Akun yang bertanya ke SuPer AI, dari sesi dan izin yang berlaku SEKARANG (bukan yang disimpan di percakapan).
 * Caller: app/api/super-ai/**, app/api/form-kontrol/super-ai. Dependensi: lib/rbac/resolve. Main Functions: akunSuperAi, peranAkun. Side Effects: SELECT izin dan grup utama.
 */
import { getPrimaryGroup, resolveRequestPermissions } from "@/lib/rbac/resolve";
import type { Akun } from "./db";

/** Peran untuk preferensi dan catatan token: grup utama (bintang), kalau tidak ada role akun. */
export const peranAkun = async (u: { id: string; role?: string | null }) => (await getPrimaryGroup(u.id).catch(() => null))?.name ?? u.role ?? "tanpa peran";
export async function akunSuperAi(req: Request): Promise<{ akun: Akun; response?: undefined } | { akun?: undefined; response: Response }> {
    const g = await resolveRequestPermissions(req);
    if (g.response) return { response: g.response };
    const u = g.session.user as { id: string; name?: string | null; role?: string | null };
    return { akun: { id: u.id, nama: u.name ?? u.id, role: u.role ?? null, peran: await peranAkun(u), izin: g.perms } };
}
