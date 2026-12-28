/*
 * Tujuan: Unduh dokumen pendukung pengajuan diskon SPV.
 * Caller: page.tsx Dashboard Diskon SPV (link dokumen).
 * Dependensi: Drizzle offDiscountSubmission, RBAC OFF, requireOffSession.
 * Main Functions: GET (stream file dokumen).
 * Side Effects: Membaca file dari runtime.
 */
import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { offDiscountSubmission } from "@/db/schema";
import { normalizeOffRole, requireOffSession } from "@/lib/off-program-control";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const actor = await requireOffSession();
  if (!actor) return NextResponse.json({ ok: false, error: "Sesi login berakhir. Masuk ulang, lalu coba lagi." }, { status: 401 });
  const access = await resolveRequestPermissionsH();
  if (access.response) return access.response;
  const perms = access.perms!;
  if (!perms.has("off_program_control.discount_view")) {
    return NextResponse.json({ ok: false, error: "Akun Anda belum punya izin membuka dokumen diskon." }, { status: 403 });
  }

  const { id } = await context.params;
  const [row] = await db.select().from(offDiscountSubmission).where(eq(offDiscountSubmission.id, id));
  if (!row || !row.documentPath) {
    return NextResponse.json({ ok: false, error: "Dokumen tidak ditemukan." }, { status: 404 });
  }
  // Isolasi per-supervisor: SPV hanya boleh mengunduh dokumen diskon miliknya sendiri.
  if (normalizeOffRole(actor.role) === "supervisor" && row.createdById !== actor.id) {
    return NextResponse.json({ ok: false, error: "Dokumen tidak ditemukan." }, { status: 404 });
  }

  try {
    const file = await readFile(row.documentPath);
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": row.documentMime || "application/octet-stream",
        "Content-Disposition": `inline; filename="${(row.documentName || "dokumen").replace(/[^a-zA-Z0-9._-]+/g, "-")}"`,
      },
    });
  } catch {
    return NextResponse.json({ ok: false, error: "Berkas dokumen tidak ditemukan." }, { status: 404 });
  }
}
