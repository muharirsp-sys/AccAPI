/*
 * Tujuan: Pemeriksaan akun yang sama untuk semua API Profil Principal. Caller: app/api/profil-principal, app/api/profil-principal/rapat. Dependensi: ./db akunProfil. Main Functions: masukProfil. Side Effects: tidak ada; izinnya dibaca pemanggil lewat resolveRequestPermissions.
 */
import { NextResponse } from "next/server";
import { IZIN_DANA_SEMUA } from "@/lib/dana/aturan";
import type { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { akunProfil, type Aktor } from "./db";
import type { Hak } from "./lihat";

type Masuk = { response: Response; a?: undefined; hak?: undefined } | { response?: undefined; a: Aktor; hak: Hak };
export function masukProfil(gate: Awaited<ReturnType<typeof resolveRequestPermissions>>): Masuk {
    if (gate.response) return { response: gate.response };
    const a = akunProfil(gate.session, gate.perms);
    return a ? { a, hak: { angka: a.angka, catat: a.catat, atur: a.atur, dana: IZIN_DANA_SEMUA.some((k) => gate.perms.has(k)) } } : { response: NextResponse.json({ error: "Akun Anda belum diberi izin Profil Principal. Hubungi Admin." }, { status: 403 }) };
}
