import { NextResponse } from "next/server";
import { requirePermissionH } from "@/lib/rbac/resolve";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { UPLOAD_DIR, fotoTerbaca, labelWaktu, olahFoto } from "@/lib/form-kontrol/uploads";
import { waktuFoto } from "@/lib/form-kontrol/luring";
import { galatRute } from "@/lib/form-kontrol/galat-rute";

const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
    const gate = await requirePermissionH("form_kontrol.submit");
    if (gate.response) return gate.response;

    try {
        const formData = await req.formData();
        const file = formData.get("file") as File | null;
        if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });

        const salesName = (formData.get("salesName") as string | null)?.trim() || "";
        const custName  = (formData.get("custName") as string | null)?.trim() || "";
        const lat = formData.get("lat") as string | null;
        const lng = formData.get("lng") as string | null;

        if (!file.type.startsWith("image/")) {
            return NextResponse.json({ error: "Only image files allowed" }, { status: 400 });
        }
        if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
            return NextResponse.json({ error: "Ukuran file maksimal 5MB." }, { status: 400 });
        }

        const filename = `${randomUUID()}.jpg`;
        const dir = UPLOAD_DIR;
        await mkdir(dir, { recursive: true });

        // Cap (sales | toko | waktu-server | koordinat) di kiri-bawah foto; PNG beralfa berlatar putih (lib/form-kontrol/uploads olahFoto).
        const coordTxt = (lat && lng) ? `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}` : "Lokasi tidak terdeteksi";
        const line1 = [salesName, custName].filter(Boolean).join(" | ") || "Kunjungan";
        // Mode luring (owner 12 Des 2026): foto diambil tanpa sinyal -> cap = jam perangkat (tidak di masa depan, paling lama 31 hari) + waktu tiba.
        const perangkat = formData.get("waktuPerangkat");
        const waktu = typeof perangkat === "string" ? waktuFoto(perangkat, new Date()) : null;
        const cap = typeof perangkat === "string"
            ? `${waktu ? labelWaktu("Asia/Jakarta", waktu) : "jam ponsel tidak sah"} (tanpa sinyal, tiba ${labelWaktu("Asia/Jakarta").slice(waktu && labelWaktu("Asia/Jakarta", waktu).slice(0, 10) === labelWaktu("Asia/Jakarta").slice(0, 10) ? -5 : 0)})`
            : labelWaktu("Asia/Jakarta");
        const foto = Buffer.from(await file.arrayBuffer());
        // 400 hanya bila berkasnya sendiri tidak terbaca; gangguan server tetap 500 supaya antrean ponsel mencoba lagi.
        const out = await olahFoto(foto, [line1, `${cap} | ${coordTxt}`]).catch(async (e) => { if (await fotoTerbaca(foto)) throw e; return null; });
        if (!out) return NextResponse.json({ error: "Foto tidak bisa dibaca. Ambil ulang fotonya." }, { status: 400 });
        await writeFile(path.join(dir, filename), out);

        return NextResponse.json({ url: `/api/uploads/form-kontrol/${filename}` });
    } catch (e) {
        return galatRute("unggah-foto POST", e, { error: "Upload failed" });
    }
}
