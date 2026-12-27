/*
 * Tujuan: Pemeriksaan akun yang sama untuk semua API Pemeriksaan. Caller: app/api/pemeriksaan, app/api/pemeriksaan/foto. Dependensi: ./db akunPeriksa. Main Functions: masukPeriksa. Side Effects: tidak ada; izinnya dibaca pemanggil lewat resolveRequestPermissions.
 */
import { NextResponse } from "next/server";
import type { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { akunPeriksa, type Aktor } from "./db";

type Masuk = { response: Response; a?: undefined } | { response?: undefined; a: Aktor };
export function masukPeriksa(gate: Awaited<ReturnType<typeof resolveRequestPermissions>>): Masuk {
    if (gate.response) return { response: gate.response };
    const a = akunPeriksa(gate.session, gate.perms);
    return a ? { a } : { response: NextResponse.json({ error: "Akun Anda belum diberi izin Pemeriksaan. Hubungi Admin." }, { status: 403 }) };
}
