/*
 * Tujuan: Unduh laporan manajemen (owner Q284, Q336): GET ?jenis=pptx|xlsx, `samar=1` menutup nominal di PowerPoint. Hanya akun yang boleh melihat laba.
 * Caller: app/(dashboard)/manajemen/Ringkasan. Dependensi: lib/manajemen/{masuk,berkas}. Main Functions: GET. Side Effects: DB read.
 */
import { NextResponse } from "next/server";
import { witaToday } from "@/lib/beranda";
import { berkasExcel, berkasPptx } from "@/lib/manajemen/berkas";
import { masukManajemen } from "@/lib/manajemen/masuk";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;
const TIPE = { pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } as const;

export async function GET(req: Request) {
    try {
        const gate = await resolveRequestPermissions(req), { response, a } = masukManajemen(gate);
        if (response) return response;
        if (!a.lihat) return NextResponse.json({ error: "Akun Anda hanya bisa membuka bagian Anggaran." }, { status: 403 });
        const q = new URL(req.url).searchParams, jenis = q.get("jenis") ?? "", hariIni = witaToday();
        if (jenis !== "pptx" && jenis !== "xlsx") return NextResponse.json({ error: "Pilih PowerPoint atau Excel." }, { status: 400 });
        const isi = jenis === "pptx" ? await berkasPptx(hariIni, gate.perms!, q.get("samar") === "1") : await berkasExcel(hariIni);
        return new Response(new Uint8Array(isi), { headers: { "Content-Type": TIPE[jenis], "Content-Disposition": `attachment; filename="Laporan-Manajemen-${hariIni}.${jenis}"`, "Cache-Control": "private, no-store" } });
    } catch (e) { console.error("[manajemen] unduh", sebabGalat(e)); return NextResponse.json({ error: "Berkasnya gagal disusun. Coba lagi." }, { status: 500 }); }
}
