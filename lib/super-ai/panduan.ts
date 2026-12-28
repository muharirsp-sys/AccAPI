/*
 * Tujuan: Pencarian panduan SuPer AI (owner Q425, Q744-Q750, Q878-Q882): SOP resmi yang sedang berlaku, kamus KPI, lalu panduan bawaan aplikasi. Bobot kata dari
 *   seberapa jarang kata itu muncul, jadi "bagaimana cara" tidak menentukan apa pun. Dua SOP resmi yang sama kuatnya ditampilkan sebagai pilihan, tidak digabung.
 * Caller: ./asisten, ./db (kosakata). Dependensi: ./aturan (rapikan), lib/chatbot/faq.json, lib/kpi/kamus, config/workspace-navigation (nama menu).
 * Main Functions: BAWAAN, cariPanduan, cariMenu, kosakata. Side Effects: tidak ada (murni). Uji: ./acuan.test.ts.
 */
import faq from "../chatbot/faq.json";
import { KAMUS } from "../kpi/kamus";
import { HOME_ITEM, WORKSPACE_GROUPS } from "../../config/workspace-navigation";
import { KEAHLIAN, rapikan } from "./aturan";
import { buatKosakata } from "./samar";

export type Artikel = { id: string; judul: string; isi: string; kata: readonly string[]; tautan: { label: string; href: string }[]; /** Sumber yang ditampilkan ke pengguna, dengan versinya. */ sumber: string; resmi: boolean; bolehAi: boolean };
const bersih = (s: string) => s.replace(/\*\*/g, "");
export const BAWAAN: readonly Artikel[] = [
    ...faq.map((f, i): Artikel => ({ id: `bawaan:${i}`, judul: f.question, isi: bersih(f.answer), kata: f.keywords, tautan: f.links ?? [], sumber: "Panduan bawaan aplikasi", resmi: false, bolehAi: true })),
    ...KAMUS.map((k): Artikel => ({ id: `kpi:${k.kode}`, judul: `Apa arti ${k.nama}?`, isi: `${k.arti}\nCara menghitung: ${k.rumus}\nSumber: ${k.sumber}. Periode: ${k.periode}.\nTidak termasuk: ${k.pengecualian}`, kata: [k.nama, k.kode.replaceAll("_", " ")],
        tautan: [{ label: "Buka Kamus KPI", href: "/kamus-kpi" }], sumber: `Kamus KPI versi ${k.versi}, berlaku ${k.berlaku}`, resmi: true, bolehAi: true })),
];
const KOSONG = new Set("apa apakah bagaimana gimana cara di ke dari yang untuk dan atau saya kami kita ini itu ada adalah dengan pada mana kapan siapa kenapa mengapa bisa boleh harus mau ingin tolong jelaskan ajari ajarkan melihat lihat buat membuat menu halaman langkah panduan aturan sop dong ya sih nya jika kalau saat".split(" "));
const IMBUHAN = /^(?:meng|meny|mem|men|me|di|ter|ber|pe)(?=\p{L}{4})|(?:kan|nya|an|i)$/gu;
const akar = (k: string) => (k.length > 5 ? k.replace(IMBUHAN, "") : k);
const kataAsli = (s: string) => rapikan(s).split(/[ /.-]+/).filter((k) => k.length > 1 && !KOSONG.has(k));
const kataPenting = (s: string) => kataAsli(s).map(akar), duaBentuk = (s: string) => kataAsli(s).flatMap((k) => [k, akar(k)]);
/** Salah ketik satu huruf tetap cocok untuk kata lima huruf ke atas. */
function mirip(a: string, b: string): boolean {
    if (a === b) return true;
    if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, beda = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        if (++beda > 1) return false;
        if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return beda + (a.length - i) + (b.length - j) <= 1;
}
type Siap = { a: Artikel; judul: Set<string>; isi: Set<string> };
const siapkan = (x: readonly Artikel[]): Siap[] => x.map((a) => ({ a, judul: new Set([a.judul, ...a.kata].flatMap(duaBentuk)), isi: new Set(kataPenting(a.isi)) }));
const bawaanSiap = siapkan(BAWAAN);

export type Temuan = { artikel: Artikel; /** 0-1: bagian pertanyaan yang terjawab, dihitung dari bobot kata */ nilai: number };
/** Judul yang ditulis persis, misalnya dari tombol pilihan. */
export const judulPersis = (tanya: string, resmi: readonly Artikel[]) => { const n = rapikan(tanya); return [...resmi, ...BAWAAN].find((a) => rapikan(a.judul) === n) ?? null; };
/** Di bawah `YAKIN` artikel hanya ditawarkan sebagai pilihan; di bawah `ADA` dianggap tidak ada panduannya. */
export const YAKIN = 0.6, ADA = 0.3, /** calon yang boleh dinilai AI, belum ditawarkan ke pengguna */ CALON = 0.1;
export function cariPanduan(tanya: string, resmi: readonly Artikel[] = [], ambang = ADA): Temuan[] {
    const semua = [...siapkan(resmi), ...bawaanSiap], q = [...new Map(kataAsli(tanya).map((k) => [akar(k), k])).values()];
    if (q.length === 0) return [];
    const ada = (s: Set<string>, k: string) => s.has(akar(k)) || [...s].some((x) => mirip(x, k));
    const cocok = q.map((k) => semua.map((x) => (ada(x.judul, k) ? 1 : x.isi.has(akar(k)) ? 0.4 : 0)));
    const bobot = cocok.map((c) => Math.log(1 + semua.length / (1 + c.filter((n) => n > 0).length))), total = bobot.reduce((a, b) => a + b, 0);
    return semua.map((x, i) => {
        const kena = q.reduce((j, _, k) => j + cocok[k][i] * bobot[k], 0) / total;
        // Judul yang pendek dan seluruhnya terjawab lebih tepat daripada judul panjang yang kebetulan memuat kata itu.
        const padat = [...x.judul].filter((k) => q.some((y) => akar(y) === k || mirip(y, k))).length / Math.max(1, x.judul.size);
        return { artikel: x.a, nilai: Math.min(1, kena * (0.9 + 0.1 * padat) + (x.a.resmi && kena > 0 ? 0.05 : 0)) };
    }).filter((x) => x.nilai >= ambang).sort((a, z) => z.nilai - a.nilai).slice(0, 5);
}

export function cariMenu(cari: string, boleh: (href: string) => boolean): { label: string; href: string }[] {
    // Ejaan sambung yang lama tetap menemukan menunya sesudah nama menu ditulis "Antar Bagian".
    const q = kataPenting(cari.replace(/antarbagian/gi, "antar bagian")), item = [HOME_ITEM, ...WORKSPACE_GROUPS.flatMap((g) => g.items)].filter((m) => boleh(m.href));
    if (!q.length) return [];
    return item.map((m) => ({ m, n: q.filter((k) => kataPenting(`${m.name} ${m.href.replaceAll("/", " ")} ${m.href === "/" ? "dashboard" : ""}`).some((x) => mirip(x, k))).length })).filter((x, _, semua) => x.n > 0 && x.n === Math.max(...semua.map((y) => y.n)))
        .sort((a, z) => z.n - a.n || a.m.name.length - z.m.name.length).slice(0, 5).map((x) => ({ label: x.m.name, href: x.m.href }));
}

/** Kata yang boleh keluar: kata umum + kata huruf kecil di teks aplikasi sendiri. SOP buatan pengguna TIDAK ikut, karena bisa memuat nama orang. */
export const kosakata = buatKosakata([...BAWAAN.map((a) => `${a.judul} ${a.isi} ${a.kata.join(" ")}`), ...KEAHLIAN.flatMap((k) => [k.contoh, ...k.kata]), ...WORKSPACE_GROUPS.map((g) => g.description)]);
