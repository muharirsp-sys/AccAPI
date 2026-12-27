/*
 * Tujuan: Pemeriksaan akun yang sama untuk semua API Manajemen. Caller: app/api/manajemen, app/api/manajemen/unduh. Dependensi: ./db akunManajemen. Main Functions: masukManajemen. Side Effects: tidak ada; izinnya dibaca pemanggil lewat resolveRequestPermissions.
 */
import { NextResponse } from "next/server";
import type { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { akunManajemen, type Aktor } from "./db";

type Masuk = { response: Response; a?: undefined } | { response?: undefined; a: Aktor };
export function masukManajemen(gate: Awaited<ReturnType<typeof resolveRequestPermissions>>): Masuk {
    if (gate.response) return { response: gate.response };
    const a = akunManajemen(gate.session, gate.perms);
    return a ? { a } : { response: NextResponse.json({ error: "Akun Anda belum diberi izin Manajemen. Hubungi Admin." }, { status: 403 }) };
}
