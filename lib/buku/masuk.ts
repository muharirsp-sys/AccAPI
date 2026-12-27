/*
 * Tujuan: Pemeriksaan akun yang sama untuk semua API Tutup Buku. Caller: app/api/tutup-buku, app/api/tutup-buku/unduh. Dependensi: ./db akunBuku. Main Functions: masukBuku. Side Effects: tidak ada; izinnya dibaca pemanggil lewat resolveRequestPermissions.
 */
import { NextResponse } from "next/server";
import type { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { akunBuku, type Aktor } from "./db";

type Masuk = { response: Response; a?: undefined } | { response?: undefined; a: Aktor };
export function masukBuku(gate: Awaited<ReturnType<typeof resolveRequestPermissions>>): Masuk {
    if (gate.response) return { response: gate.response };
    const a = akunBuku(gate.session, gate.perms);
    return a ? { a } : { response: NextResponse.json({ error: "Akun Anda belum diberi izin Tutup Buku. Hubungi Admin." }, { status: 403 }) };
}
