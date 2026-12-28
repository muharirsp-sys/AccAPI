/*
 * Tujuan: SuPer AI (P1.3). GET = isi pembuka panel (preferensi, pekerjaan menunggu, riwayat); ?tanda=1 = jumlah pekerjaan untuk tanda di tombol; ?percakapan=<id> = satu percakapan,
 *   tiap jawaban lama dinilai ulang izinnya. POST { teks, halaman, kueri, percakapanId, sementara, sebelumnya } = satu pertanyaan.
 * Caller: components/super-ai/Percakapan.tsx, components/super-ai/Tombol.tsx. Dependensi: lib/super-ai/{akun,asisten,db,keahlian}. Izin: semua akun yang masuk; datanya mengikuti izin akun itu.
 * Main Functions: GET, POST. Side Effects: menyimpan percakapan (kecuali sementara); AI berbayar lewat lib/super-ai/penyedia. Tidak menulis data bisnis dan tidak memanggil Accurate.
 */
import { NextResponse } from "next/server";
import { akunSuperAi } from "@/lib/super-ai/akun";
import { IZIN_SUPER_AI, rapikanHalaman } from "@/lib/super-ai/aturan";
import { tanyaSuperAi } from "@/lib/super-ai/asisten";
import { bacaPercakapan, bacaPreferensi, bacaSetelan, daftarPercakapan, simpanPesan, usulanPreferensi } from "@/lib/super-ai/db";
import { masihBerhak, tugasSaya } from "@/lib/super-ai/keahlian";
import { sebabGalat } from "@/lib/sebab-galat";

const TANYA_MAKS = 500, tolak = (status: number, error: string) => NextResponse.json({ error }, { status });
const kueriDari = (v: unknown) => new URLSearchParams(typeof v === "string" ? v.slice(0, 500) : "");

export async function GET(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    const q = new URL(req.url).searchParams, id = q.get("percakapan");
    try {
        if (q.get("tanda")) return NextResponse.json({ ok: true, jumlah: (await tugasSaya(akun)).tugas.length });
        if (id !== null) {
            const c = await bacaPercakapan(akun, id, (j) => masihBerhak(akun, j));
            return c ? NextResponse.json({ ok: true, ...c }) : tolak(404, "Percakapan ini tidak ada atau sudah dihapus.");
        }
        const preferensi = await bacaPreferensi(akun), [riwayat, usulan, tugas, setelan] = await Promise.all([daftarPercakapan(akun), usulanPreferensi(akun, preferensi),
            preferensi.keaktifan === "tenang" ? null : tugasSaya(akun), bacaSetelan()]);
        return NextResponse.json({ ok: true, preferensi, riwayat, usulan, tugas: tugas && { tugas: tugas.tugas, gagal: tugas.gagal }, ai: setelan.fitur.asisten && Boolean(process.env.ARIASETA_API_KEY), peran: akun.peran,
            kelola: akun.izin.has(IZIN_SUPER_AI.kelola), panduan: akun.izin.has(IZIN_SUPER_AI.panduan) });
    } catch (e) { console.error("[super-ai] pembuka", sebabGalat(e)); return tolak(500, "SuPer AI belum bisa dimuat. Coba lagi."); }
}

export async function POST(req: Request) {
    const { akun, response } = await akunSuperAi(req);
    if (response) return response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null, teks = typeof b?.teks === "string" ? b.teks.trim() : "";
    if (!b || teks.length < 2) return tolak(400, "Tulis pertanyaannya dulu.");
    if (teks.length > TANYA_MAKS) return tolak(400, `Pertanyaan paling panjang ${TANYA_MAKS} huruf.`);
    const s = b.sebelumnya as Record<string, unknown> | null | undefined, halaman = rapikanHalaman(b.halaman);
    try {
        const { mode } = await bacaPreferensi(akun);
        const { jawaban, jejak } = await tanyaSuperAi({ akun, teks, halaman, kueri: kueriDari(b.kueri), mode,
            sebelumnya: s && typeof s.keahlian === "string" && typeof s.tanya === "string" ? { keahlian: s.keahlian, tanya: s.tanya.slice(0, TANYA_MAKS), halaman: rapikanHalaman(s.halaman), kueri: kueriDari(s.kueri) } : null });
        if (b.sementara === true) return NextResponse.json({ ok: true, jawaban, percakapanId: null });
        // Riwayat yang gagal disimpan tidak menahan jawabannya; pengguna diberi tahu.
        const simpan = await simpanPesan(akun, typeof b.percakapanId === "string" ? b.percakapanId : null, teks, halaman, jawaban, jejak).catch((e) => { console.error("[super-ai] riwayat", sebabGalat(e)); return null; });
        return NextResponse.json({ ok: true, jawaban, percakapanId: simpan?.percakapanId ?? null, ...(simpan ? {} : { tidakTersimpan: true }) });
    } catch (e) { console.error("[super-ai] tanya", sebabGalat(e)); return tolak(500, "Pertanyaan ini belum bisa dijawab. Coba lagi."); }
}
