/*
 * Tujuan: SuPer AI menerjemahkan kebijakan tertulis menjadi rancangan syarat (owner Q826, Q845). Hasilnya hanya mengisi formulir: dibaca `bacaSyarat` seperti isian orang, lalu tetap harus dicoba, diberi contoh, dan disahkan.
 *   Nama dan nomor di teksnya disamarkan sebelum dikirim. Layanannya mati atau jawabannya menyimpang = null, dan orang mengisi sendiri.
 * Caller: app/api/aturan. Uji: ./susun.test.ts. Dependensi: ./aturan, lib/super-ai/{akun,panduan,penyedia,samar}. Main Functions: bacaJawaban, susunAi. Side Effects: permintaan keluar ke layanan AI lewat lib/super-ai/penyedia (tercatat di sana).
 */
import { peranAkun } from "@/lib/super-ai/akun";
import { kosakata } from "@/lib/super-ai/panduan";
import { panggil } from "@/lib/super-ai/penyedia";
import { adaAngkaKarangan, pasangKembali, samarkan, satukanAngka } from "@/lib/super-ai/samar";
import { BATAS_ATURAN, KOLOM, OBJEK, OP_ANGKA, OP_TEKS, TINDAKAN, bacaSyarat, objekSah, tindakanSah, type Kolom, type Objek, type Syarat, type Tindakan } from "./aturan";

export type Rancangan = { objek: Objek; syarat: Syarat[]; tindakan: Tindakan; nama: string; pesan: string; /** Bagian kebijakan yang tidak bisa diperiksa dari data yang ada. */ luar: string[] };
const SISTEM = `Ubah kebijakan perusahaan menjadi rancangan syarat pemeriksaan data. Jawab HANYA satu objek JSON tanpa kalimat lain:
{"objek":"...","syarat":[{"kolom":"...","op":"...","nilai":...}],"tindakan":"...","nama":"...","pesan":"...","luar":["..."]}
Semua syarat harus terpenuhi bersamaan. Pakai HANYA kolom dari objek yang dipilih. Untuk kolom teks, op "salah" (salah satu dari) atau "bukan" (selain) dan nilai berupa daftar teks. Untuk kolom angka, op "min" (paling sedikit), "maks" (paling banyak), atau "sama".
Angka di kebijakan ditulis sebagai [K1], [K2], dan seterusnya. Tulis nilainya sebagai teks yang sama, misalnya "nilai":"[K1]". Nama ditulis sebagai [N1]. Jangan mengarang angka, nama, atau syarat yang tidak disebut.
"nama" paling banyak 60 huruf. "pesan" adalah satu kalimat yang harus dilakukan orang. "luar" berisi bagian kebijakan yang tidak bisa diperiksa dengan kolom yang ada.
Tindakan: ${Object.entries(TINDAKAN).map(([k, [n, t]]) => `${k} (${n}: ${t})`).join(" ")}
Data:
${Object.entries(KOLOM).map(([o, k]) => `${o} (${OBJEK[o as Objek][0]}): ${Object.entries(k).map(([c, x]) => `${c}=${x.nama} [${x.jenis}]`).join("; ")}`).join("\n")}`;
/** null = menyimpang dari bentuk yang diminta. */
export function bacaJawaban(mentah: string, ganti: Record<string, string>): Rancangan | null {
    const awal = mentah.indexOf("{"), akhir = mentah.lastIndexOf("}");
    let o: Record<string, unknown>;
    try { o = JSON.parse(mentah.slice(awal, akhir + 1)) as Record<string, unknown>; } catch { return null; }
    if (!o || !objekSah(o.objek) || !tindakanSah(o.tindakan) || !Array.isArray(o.syarat)) return null;
    const objek = o.objek, kata = (v: unknown, n: number) => (typeof v === "string" && !adaAngkaKarangan(v, ganti) ? pasangKembali(v, ganti).replace(/\s+/g, " ").trim().slice(0, n) : "");
    /** Angka hanya boleh berasal dari teks kebijakannya sendiri, dan harus berbentuk angka: nama atau kode tidak pernah dibaca sebagai angka. */
    const angka = (v: unknown) => { const k = typeof v === "string" ? v.trim() : "", asli = /^\[K\d+\]$/.test(k) ? ganti[k] : undefined, n = asli && /^(?:rp\.?)?(?:\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{1,15}(?:[.,]\d{1,2})?)$/i.test(asli) ? Number(asli.replace(/^rp\.?/i, "").replace(/\.(?=\d{3}(?!\d))/g, "").replace(",", ".")) : NaN; return Number.isFinite(n) ? n : null; };
    const syarat = bacaSyarat(objek, o.syarat.map((s: Record<string, unknown>) => ({ kolom: s?.kolom, op: s?.op, nilai: Object.hasOwn(OP_ANGKA, String(s?.op)) ? angka(s.nilai) : Object.hasOwn(OP_TEKS, String(s?.op)) && Array.isArray(s.nilai) ? s.nilai.map((x) => kata(x, 100)) : null })));
    // "5 sampai 10 juta" menyisakan angka 5 tanpa jutanya. Batas rupiah di bawah seribu tidak pernah dimaksudkan begitu, jadi diisi orang.
    const janggal = typeof syarat !== "string" && syarat.some((s) => (KOLOM[objek] as Record<string, Kolom>)[s.kolom].jenis === "rp" && typeof s.nilai === "number" && s.nilai > 0 && s.nilai < 1000);
    return typeof syarat === "string" || janggal ? null : { objek, syarat, tindakan: o.tindakan, nama: kata(o.nama, BATAS_ATURAN.nama), pesan: kata(o.pesan, BATAS_ATURAN.pesan), luar: (Array.isArray(o.luar) ? o.luar : []).slice(0, 5).map((x) => kata(x, 200)).filter(Boolean) };
}
export async function susunAi(teks: string, u: { id: string; name?: string | null; role?: string | null }): Promise<Rancangan | null> {
    const { teks: aman, ganti } = samarkan(satukanAngka(teks), kosakata);
    return panggil({ fitur: "asisten", keahlian: "aturan", pemakai: { id: u.id, peran: await peranAkun(u) }, sistem: SISTEM, isi: aman, rahasia: [...Object.values(ganti), ...(u.name ? [u.name] : [])], baca: (t) => bacaJawaban(t, ganti) });
}
