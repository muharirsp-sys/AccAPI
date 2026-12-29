/*
 * Tujuan: Struktur kode dan nama barang satu principal, dipelajari dari barang yang sudah ada di Accurate dan di master (owner 29 Des 2026): merek dan jenisnya, nomor varian,
 *   kode ukuran, angka kemasan, dan angka promo. Dipakai memberi kode barang baru yang belum pernah terpakai. Kodenya dihitung di sini, tidak pernah oleh AI.
 * Caller: ./uraikan. Dependensi: ./engine (gramasiCode), ./nama, lib/pusat-barang/aturan (samaKata). Main Functions: bedahNama, pelajariStruktur, carikan, beriKode. Uji: ./struktur.test.ts.
 * Side Effects: tidak ada; beriKode menambahkan barang barunya ke Struktur yang diberikan supaya barang berikutnya tidak memakai nomor yang sama.
 *
 * Nama yang disingkat dibaca sebagai kata utuhnya (./nama), jadi barang lama "SHMP" dan barang baru "SHAMPOO" berada di kelompok yang sama.
 * Dua pola kode dipakai di Accurate, dan barang baru mengikuti pola principalnya (dibaca dari 4.348 barang, 29 Des 2026):
 *   form : principal 2, KLP 2, sub 1, sub kedua 1, varian 2, ukuran 4, kemasan 1, promo 1; nama "... 100ML X 24 PCH"
 *   lama : principal 2, KLP 2, sub 1, varian 2, ukuran 4, nol 1, kemasan 1, promo 1;       nama "... 24 PCS X 100GR", sering ditutup "kode principal"KODE SINGKAT
 */
import { samaKata } from "@/lib/pusat-barang/aturan";
import { gramasiCode, type FormFixRow } from "./engine";
import { angkaRapi, kataNomor, kataSama, KEMASAN, perjelas } from "./nama";

export type Pola = "form" | "lama";
/** Panjang jalur (KLP sampai sub), varian, dan letak ukuran di dalam kode. */
const LETAK = { form: { jalur: 6, varian: 8, ukuran: 12, kemasan: 12 }, lama: { jalur: 5, varian: 7, ukuran: 11, kemasan: 12 } } as const;
const SATUAN_UKUR = "(?:KG|GRAM|GR|G|ML|LTR|LT|L|CC|S|'S|CM|W)", ANGKA = "\\d+(?:[.,]\\d+)?";
/** "36+9G" dan "1.5+0.5KG" = isi dan bonusnya. "1+ 400GR" (spasi hanya sesudah tanda tambah) dan "3+800GR" adalah susu bertahap: 1+ dan 3+ bagian dari namanya. */
const BONUS = `(?!\\d\\s*\\+\\s*\\d{3})${ANGKA}(?:\\+|\\s+\\+\\s*)(?=\\d)`;
const UKUR = `(?:(?:${ANGKA}\\s*${SATUAN_UKUR}\\s*[/+\\\\]\\s*|${ANGKA}\\s*[/\\\\]\\s*|${BONUS})?${ANGKA}\\s*${SATUAN_UKUR}|\\d{2,}\\s*PLY)`;
const RE_FORM = new RegExp(`^(.*?)\\s*(?:X|@)\\s*(\\d+)\\s*(${KEMASAN})?(?![A-Z0-9/])\\s*(.*)$`), RE_LAMA = new RegExp(`^(.*?)\\s+(\\d+)\\s*(${KEMASAN})?\\s*X\\s*(${UKUR})(?![A-Z])\\s*(.*)$`);
const RE_UKURAN = new RegExp(`(?<![A-Z0-9.,])(${UKUR})(?![A-Z0-9])`, "g");
const rapi = (s: unknown) => String(s ?? "").toUpperCase().replace(/\s+/g, " ").trim();
/** "36X480PLY" = 36 kemasan berisi 480 lembar, ditulis 480S seperti di Accurate; "3PLY" adalah lapisannya, bukan ukuran. */
export const ringkasUkuran = (s: string) => rapi(s).replace(/\s*([/+\\])\s*/g, "$1").replace(/,/g, ".").replace(/(\d)\s+(?=[A-Z'])/g, "$1").replace(/(?<=\d)(?:GRAM|G)(?![A-Z])/g, "GR").replace(/'S$/, "S").replace(/LTR$|LT$/, "L").replace(/PLY$/, "S");

/** Ukuran rangkap memakai angka pertama ("135/130ML" = 0135). Satuan yang tidak dikenal gramasiCode (8S, 45CM) memakai angkanya saja. */
export function kodeUkuran(ukuran: string): string {
    const satu = ringkasUkuran(ukuran).replace(/^(\d+(?:\.\d+)?)[A-Z]*[/+\\]\d+(?:\.\d+)?/, "$1"), kode = gramasiCode(satu), angka = /\d+/.exec(satu)?.[0];
    return kode !== "0001" || !angka ? kode : angka.padStart(4, "0").slice(-4);
}

export type Bedah = { bonus: boolean; kata: string[]; ukuran: string; isi: string; /** Isi ditulis sebelum ukuran: "24 PCS X 100GR". */ isiDulu: boolean; kemasan: string; ekor: string; kodePrincipal: string; kodeSingkat: string };
/** Nama barang menjadi kata pokok, ukuran, isi, kemasan, dan ekornya (BANDED, +2 PCS); kedua urutan penulisan dikenali. */
export function bedahNama(nama: string): Bedah {
    const n = angkaRapi(rapi(nama)), bonus = /^[A-Z]\s?>/.test(n), [depan, ...kode] = n.replace(/^[A-Z]\s?>\s*/, "").split('"').map((x) => x.trim());
    let kepala = depan, ukuran = "", isi = "", kemasan = "", ekor = "";
    const l = RE_LAMA.exec(kepala), f = l ? null : RE_FORM.exec(kepala);
    if (l) { kepala = l[1]; isi = l[2]; kemasan = l[3] ?? ""; ukuran = l[4]; ekor = l[5]; }
    else if (f) { kepala = f[1]; isi = f[2]; kemasan = f[3] ?? ""; ekor = f[4]; }
    if (!ukuran) {
        const m = [...kepala.matchAll(RE_UKURAN)].at(-1);
        if (m) { ukuran = m[1]; ekor = [kepala.slice(m.index + m[0].length).trim(), ekor].filter(Boolean).join(" "); kepala = kepala.slice(0, m.index); }
    }
    return { bonus, kata: kepala.replace(/[()]/g, " ").split(/\s+/).filter((x) => /[A-Z0-9]/.test(x) || x === "&" || x === "+"), ukuran: ringkasUkuran(ukuran), isi, kemasan, ekor: rapi(ekor).replace(/^[^A-Z0-9+]+/, ""), isiDulu: Boolean(l),
        ...((singkat) => ({ kodePrincipal: singkat.length > 1 ? singkat[0] : "", kodeSingkat: singkat.at(-1) ?? "" }))(kode.map((x) => x.replace(/^[A-Z]>\s*/, "")).filter(Boolean)) };
}

export type Barang = { no: string; nama: string };
type Label = { klp: string; sub: string; sub2: string };
type Isi = Bedah & { /** Ujung nama mulai tanda kutip pertama; kosong untuk barang yang baru dibuat. */ ujung?: string; varian: string; kodeUkuran: string; angkaKemasan: string; angkaPromo: string; revisi: string };
/** Satu gabungan KLP, sub, dan sub kedua. `kata` = kata nama yang sama di semua barangnya, `varian` = nomor varian dan namanya. */
export type Jalur = { kode: string; kata: string[]; label: Label; varian: Map<string, string>; isi: Isi[] };
export type Struktur = { kode2: string; pola: Pola; /** Nama berujung kode singkat ("KM01"). Dibaca dari ujungnya, bukan dari urutan isi dan ukuran, yang di nama baru dibalik. */ pakaiSingkat: boolean; pakaiKutip: boolean; /** Nama diawali kode principal ("AB12 MELATIKU SHMP"). */ kodeDepan: boolean; awalan: string; jalur: Map<string, Jalur>; terpakai: Set<string>; jumlah: number };

/** Kata awal yang sama di sebagian besar baris; berhenti sebelum menelan nama varian. */
function awalSama(baris: { kata: string[]; varian: string }[], bagian = 0.6): string[] {
    const awal: string[] = [], ragam = new Set(baris.map((b) => b.varian)).size;
    for (let ikut = baris; ;) {
        const hitung = new Map<string, number>();
        for (const b of ikut) { const k = b.kata[awal.length]; if (k) hitung.set(k, (hitung.get(k) ?? 0) + 1); }
        const [kata, n] = [...hitung].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
        if (!kata || n < baris.length * bagian) return awal;
        const lanjut = ikut.filter((b) => b.kata[awal.length] === kata);
        // Kata yang hanya dimiliki satu varian adalah nama variannya, bukan nama jalurnya.
        if (ragam > 1 && new Set(lanjut.map((b) => b.varian)).size < 2) return awal;
        if (lanjut.some((b) => b.varian !== "00" && b.kata.length <= awal.length + 1)) return awal;
        awal.push(kata); ikut = lanjut;
    }
}
const samaDepan = (semua: string[][]) => { const [a = []] = semua; let n = 0; while (n < a.length && semua.every((x) => x[n] === a[n])) n++; return a.slice(0, n); };
const terbanyak = (isi: Iterable<string>): string | undefined => { const m = new Map<string, number>(); for (const x of isi) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]; };

/** Nama jalur dibagi menjadi nama KLP, sub, dan sub kedua menurut angka kodenya: angka 0 berarti bagian itu memang kosong. */
function beriLabel(jalur: Map<string, Jalur>, pasti: ReadonlyMap<string, Label>) {
    const kelompok = (panjang: number) => { const m = new Map<string, Jalur[]>(); for (const j of jalur.values()) m.set(j.kode.slice(0, panjang), [...m.get(j.kode.slice(0, panjang)) ?? [], j]); return m; };
    const namaAwal = (xs: Jalur[], kosong: (j: Jalur) => boolean, buang: number, satu: number) => {
        const kata = xs.map((j) => j.kata.slice(buang)), polos = xs.findIndex(kosong), bersama = samaDepan(kata);
        if (polos >= 0) return kata.every((k) => kata[polos].every((w, i) => k[i] === w)) ? kata[polos] : bersama;
        return xs.length > 1 && bersama.length ? bersama : kata[0].slice(0, satu);
    };
    for (const [klp, xs] of kelompok(2)) {
        const dariForm = xs.map((j) => pasti.get(j.kode)?.klp).find(Boolean), nKlp = dariForm ?? namaAwal(xs, (j) => /^0+$/.test(j.kode.slice(2)), 0, 1).join(" ");
        const potong = (j: Jalur, awal: string) => { const k = awal ? awal.split(" ") : []; return k.every((w, i) => j.kata[i] === w) ? k.length : 0; };
        for (const [sub, ys] of kelompok(3)) {
            if (!sub.startsWith(klp)) continue;
            const buang = potong(ys[0], nKlp), nSub = sub[2] === "0" ? "" : ys.map((j) => pasti.get(j.kode)?.sub).find(Boolean) ?? namaAwal(ys, (j) => (j.kode[3] ?? "0") === "0", buang, 9).join(" ");
            for (const j of ys) {
                const label = pasti.get(j.kode) ?? { klp: nKlp, sub: nSub, sub2: j.kata.slice(buang + (nSub ? nSub.split(" ").length : 0)).join(" ") };
                // Satu nomor KLP kadang dipakai dua merek. Nama jalur harus tetap terbaca utuh, jadi yang tidak cocok dibagi dari namanya sendiri.
                j.label = pasti.has(j.kode) || pecahKata([label.klp, label.sub, label.sub2]).join(" ") === j.kata.join(" ") ? label : { klp: j.kata[0] ?? "", sub: j.kata.slice(1).join(" "), sub2: "" };
            }
        }
    }
}

/** `form` = baris Form Fix master ini: pembagian yang sudah ditetapkan orang menang atas hasil bacaan dari nama. */
export function pelajariStruktur(semua: readonly Barang[], kode2: string, form: readonly FormFixRow[] = []): Struktur {
    const L0 = 15, milik = [...semua, ...form.map((r) => ({ no: r.kodeBarangWin2, nama: r.namaWin }))].map((x) => ({ no: rapi(x.no), nama: perjelas(x.nama, kode2) })).filter((x) => x.no.startsWith(kode2) && /^.{2}\d{12}[A-Z0-9]?$/.test(x.no) && x.no.length <= L0);
    const urai = milik.map((x) => ({ ...x, ...bedahNama(x.nama) }));
    // Pola dikenali dari letak kode ukuran: di pola lama kode itu maju satu angka.
    const cocok = (p: Pola) => urai.filter((x) => x.ukuran && x.no.slice(LETAK[p].varian, LETAK[p].ukuran) === kodeUkuran(x.ukuran)).length, pola: Pola = cocok("lama") > cocok("form") ? "lama" : "form";
    const L = LETAK[pola], jual = urai.filter((x) => !x.bonus), baris = jual.length ? jual : urai, awal = new Map<string, number>();
    const berkode = (x: { kata: string[] }) => /^[A-Z]{1,3}\d{2,}[A-Z]*$/.test(x.kata[0] ?? ""), kodeDepan = baris.length >= 5 && baris.filter(berkode).length > baris.length * 0.6;
    if (kodeDepan) for (const x of baris) if (berkode(x)) x.kata.shift();
    for (const x of baris) for (const n of [1, 2]) { const a = x.kata.slice(0, n).join(" "); awal.set(a, (awal.get(a) ?? 0) + 1); }
    // Awalan principal ditulis di depan semua mereknya. Bila principal ini baru punya satu nomor KLP, atau form menyebutnya sebagai nama KLP, kata yang selalu sama itu adalah mereknya sendiri.
    const depanForm = terbanyak(form.map((r) => perjelas(r.namaPcpl, kode2))) ?? "", satuMerek = new Set(baris.map((x) => x.no.slice(2, 4))).size < 2;
    const awalan = depanForm && !kodeDepan && (awal.get(depanForm) ?? 0) >= baris.length / 2 ? depanForm : baris.length < 5 || satuMerek ? "" : [...awal].filter(([k, n]) => n >= baris.length * 0.9 && !form.some((r) => samaDepan([perjelas(r.namaKlp, kode2).split(" "), k.split(" ")]).length)).sort((a, b) => b[0].length - a[0].length)[0]?.[0] ?? "", buang = awalan ? awalan.split(" ") : [];
    const jalur = new Map<string, Jalur>();
    for (const x of baris) {
        const kode = x.no.slice(2, L.jalur), kata = buang.length && buang.every((k, i) => x.kata[i] === k) ? x.kata.slice(buang.length) : x.kata;
        const j: Jalur = jalur.get(kode) ?? { kode, kata: [], label: { klp: "", sub: "", sub2: "" }, varian: new Map(), isi: [] };
        j.isi.push({ ...x, kata, ujung: /".*$/.exec(x.nama)?.[0] ?? "", varian: x.no.slice(L.jalur, L.varian), kodeUkuran: x.no.slice(L.varian, L.ukuran), angkaKemasan: x.no[L.kemasan], angkaPromo: x.no[L.kemasan + 1], revisi: x.no.slice(14) });
        jalur.set(kode, j);
    }
    // Baris master menetapkan nama jalur dan nama varian; pola lama tidak punya angka sub kedua.
    const pasti = new Map<string, Label>(), varianPasti = new Map<string, string>();
    for (const r of form) {
        const kode = `${r.kodeKlp}${r.kodeSubKlp}${pola === "form" ? r.kodeSubKlp2 : ""}`;
        if (!pasti.has(kode)) pasti.set(kode, { klp: perjelas(r.namaKlp, kode2), sub: perjelas(r.namaSubKlp, kode2), sub2: perjelas(r.namaSubKlp2, kode2) });
        if (r.namaAroma && !varianPasti.has(`${kode}|${r.kodeAroma}`)) varianPasti.set(`${kode}|${r.kodeAroma}`, perjelas(r.namaAroma, kode2));
    }
    const namaVarian = new Set<string>(), tunggal: Jalur[] = [];
    const beri = (j: Jalur) => { for (const x of j.isi) { const v = x.kata.slice(j.kata.every((k, i) => x.kata[i] === k) ? j.kata.length : 0).join(" "); if (v && !j.varian.has(x.varian)) j.varian.set(x.varian, v); } };
    const tulis = (l?: Label) => (l ? [l.klp, l.sub, l.sub2].filter(Boolean).join(" ").split(" ") : null);
    for (const j of jalur.values()) {
        const dariForm = tulis(pasti.get(j.kode));
        if (!dariForm && new Set(j.isi.map((x) => x.varian)).size < 2) { tunggal.push(j); continue; }
        j.kata = dariForm ?? awalSama(j.isi); beri(j);
        for (const v of j.varian.values()) namaVarian.add(v);
    }
    // Jalur dengan satu varian: batasnya dibaca dari nama varian yang dikenal di jalur lain, selain itu kata terakhir.
    for (const j of tunggal) {
        const { kata, varian } = j.isi[0];
        let n = kata.length;
        if (varian !== "00" && kata.length > 1) { n = kata.length - 1; for (let i = 1; i < kata.length; i++) if (namaVarian.has(kata.slice(i).join(" "))) { n = i; break; } }
        j.kata = kata.slice(0, n); beri(j);
    }
    for (const [kunci, nama] of varianPasti) { const [kode, v] = kunci.split("|"); jalur.get(kode)?.varian.set(v, nama); }
    beriLabel(jalur, pasti);
    return { kode2, pola, kodeDepan, awalan, jalur, terpakai: new Set([...semua.map((x) => rapi(x.no)), ...milik.map((x) => x.no)]), jumlah: milik.length,
        pakaiSingkat: urai.filter((x) => x.kodePrincipal || x.kodeSingkat).length > urai.length / 2, pakaiKutip: urai.filter((x) => x.kodePrincipal).length > urai.length / 2 };
}

/** Bagian kata di `a` yang punya pasangan di `b`; yang persis sama dipasangkan lebih dulu, lalu yang dianggap `sama`. */
function ikut(a: readonly string[], b: readonly string[], sama: (x: string, y: string) => boolean = kataSama): number {
    const sisa = [...b], lain = a.filter((w) => { const i = sisa.indexOf(w); if (i >= 0) sisa.splice(i, 1); return i < 0; });
    return a.length - lain.filter((w) => { const i = sisa.findIndex((x) => sama(w, x)); if (i >= 0) sisa.splice(i, 1); return i < 0; }).length;
}
export const pecah = (kata: readonly string[]) => kata.flatMap((k) => k.split(/[^A-Z0-9]+/)).filter(Boolean);
/** Menentukan nomor kode, jadi katanya harus persis sama. Urutan kata boleh beda, urutan angka tidak (BUY 1 GET 2). Yang hanya mirip mendapat nomor sendiri dan ditandai ./banding. */
export function samaNama(a: string, b: string): boolean {
    const x = kataNomor(a), y = kataNomor(b), angka = (k: string[]) => k.filter((w) => /\d/.test(w)).join(" ");
    return angka(x) === angka(y) && x.sort().join(" ") === y.sort().join(" ");
}
export const BOBOT = { ada: 0.3, hilang: 0.2, varian: 0.05, ukuran: 0.02 };
/** `penuh` = semua kata jalurnya ada di nama barang baru. */
export type Calon = { jalur: Jalur; skor: number; penuh: boolean; /** Banyaknya kata jalur yang ada di nama. */ ada: number };
/** Jalur yang paling dekat dengan nama barang baru: kata jalur yang muncul dikurangi yang tidak muncul, lalu kemiripan dengan barang terdekat di jalur itu. */
export function carikan(s: Struktur, nama: string, maks = 8): Calon[] {
    const b = bedahNama(nama), kata = pecah(b.kata).filter((k) => !s.awalan.split(" ").includes(k));
    return [...s.jalur.values()].map((jalur) => {
        const label = pecah(jalur.kata), ada = ikut(label, kata), sisa = kata.length - ada;
        const dekat = Math.max(...jalur.isi.map((x) => { const k = pecah(x.kata); return (2 * ikut(kata, k, samaKata)) / Math.max(1, kata.length + k.length) + (x.ukuran && x.ukuran === b.ukuran ? BOBOT.ukuran : 0); }));
        // Sisa kata yang sudah dikenal sebagai varian di jalur ini menguatkan pilihannya.
        const varian = sisa ? Math.max(0, ...[...jalur.varian.values()].map((v) => { const k = pecah(v.split(" ")); return ikut(k, kata) / Math.max(k.length, sisa); })) : 0;
        return { jalur, ada, penuh: label.length > 0 && ada === label.length, skor: Math.round((dekat + ada * BOBOT.ada - (label.length - ada) * BOBOT.hilang + varian * BOBOT.varian) * 1000) / 1000 };
    }).filter((x) => x.skor > 0).sort((a, b) => b.skor - a.skor || a.jalur.kode.localeCompare(b.jalur.kode)).slice(0, maks);
}

/** Bagian nama barang baru; kosong berarti memang tidak ada. */
export type Bagian = Label & { varian: string; ukuran: string; isi: string; kemasan: string; promo: string; revisi: string; /** Katanya tidak sama dengan nama principal, jadi kode barang yang sudah ada tidak dipakai kembali. */ beda?: boolean };
export type KodeBagian = { klp: string; sub_klp: string; sub_klp2: string; aroma: string; gramasi: string; kemasan: string; promo: string };
export type HasilKode = { bagian: KodeBagian; kode: string; /** Barang yang sama persis sudah ada, jadi kodenya dipakai kembali. */ sudahAda: boolean; /** Ujung nama barang itu (kode principal dan kode singkat), disalin apa adanya. */ ujungLama?: string; baru: { klp: boolean; sub: boolean; varian: boolean } };

/** Nomor sesudah yang terbesar, supaya nomor barang yang sudah dihapus tidak terpakai lagi; bila habis baru mengisi nomor yang kosong. null = semua nomor terpakai. */
export function nomorBaru(dipakai: Iterable<string>, lebar: number): string | null {
    const ada = new Set([...dipakai].map(Number)), maks = 10 ** lebar - 1, terbesar = Math.max(0, ...ada);
    let n = terbesar + 1;
    if (n > maks) { n = 1; while (n <= maks && ada.has(n)) n++; }
    return n > maks ? null : String(n).padStart(lebar, "0");
}

export function beriKode(s: Struktur, b: Bagian): HasilKode {
    const L = LETAK[s.pola], semua = [...s.jalur.values()], potong = (dari: number, sampai: number, awal: string) => [...s.terpakai].filter((k) => k.startsWith(s.kode2 + awal) && /^.{2}\d{12}/.test(k)).map((k) => k.slice(dari, sampai));
    const habis = (apa: string) => { throw new Error(`Nomor ${apa} untuk ${b.klp} sudah terpakai semua. Pakai nama merek (KLP) lain.`); };
    // KLP, sub, dan sub kedua: nama yang sama memakai nomor yang ada. Bila satu nama punya beberapa nomor, dipilih yang sudah punya varian ini, lalu yang barangnya paling banyak.
    const berat = (j: Jalur) => (b.varian && [...j.varian.values()].some((v) => samaNama(v, b.varian)) ? 1e6 : 0) + j.isi.length, urut = (xs: Jalur[]) => xs.sort((x, y) => berat(y) - berat(x));
    const samaKlp = urut(semua.filter((j) => samaNama(j.label.klp, b.klp))), samaSub = samaKlp.filter((j) => samaNama(j.label.sub, b.sub)), tepat = samaSub.find((j) => samaNama(j.label.sub2, b.sub2));
    let jalur = tepat?.kode ?? "";
    if (!jalur) {
        const klpBaru = () => nomorBaru(potong(2, 4, ""), 2) ?? habis("merek");
        let klp = samaSub[0]?.kode.slice(0, 2) ?? samaKlp[0]?.kode.slice(0, 2) ?? klpBaru(), sub: string | null = samaSub[0]?.kode[2] ?? (b.sub ? nomorBaru(potong(4, 5, klp), 1) : "0");
        const duaAngka = s.pola === "form" && Boolean(b.sub2), sub2 = s.pola === "lama" ? "" : duaAngka && sub ? nomorBaru(potong(5, 6, klp + sub), 1) : "0";
        // Satu merek hanya punya sembilan nomor jenis. Bila habis, merek itu mendapat nomor KLP kedua dengan nama yang sama.
        if (sub2 === null && sub !== "0") sub = nomorBaru(potong(4, 5, klp), 1);
        if (sub === null || (sub2 === null && sub === "0")) { klp = klpBaru(); sub = b.sub ? "1" : "0"; }
        jalur = klp + sub + (sub2 ?? "1");
    }
    const j = s.jalur.get(jalur), nomorVarian = b.varian ? [...j?.varian ?? []].find(([, v]) => samaNama(v, b.varian))?.[0] : "00";
    const varian = nomorVarian ?? nomorBaru(potong(L.jalur, L.varian, jalur), 2) ?? habis("varian");
    // Ukuran yang sama di jalur ini memakai kode yang sama; principal yang tidak pernah menulis ukuran di kodenya tetap 0000.
    const ukuran = ringkasUkuran(b.ukuran), semuaIsi = semua.flatMap((x) => x.isi), seukuran = (xs: Isi[]) => terbanyak(xs.filter((x) => x.ukuran && x.ukuran === ukuran).map((x) => x.kodeUkuran)), merek = semua.filter((x) => x.kode.startsWith(jalur.slice(0, 2))).flatMap((x) => x.isi);
    const berukuran = [j?.isi ?? [], merek, semuaIsi].map((xs) => xs.filter((x) => x.ukuran)).find((xs) => xs.length) ?? [], tanpaUkuran = berukuran.filter((x) => /^0+$/.test(x.kodeUkuran)).length > berukuran.length / 2;
    const gramasi = !b.ukuran || tanpaUkuran ? "0000" : seukuran(j?.isi ?? []) ?? kodeUkuran(b.ukuran);
    // Angka kemasan dan promo mengikuti kebiasaan jalur ini, lalu merek ini, lalu seluruh principal.
    const kebiasaan = <K extends "angkaKemasan" | "angkaPromo">(k: K, cocok: (x: Isi) => boolean) => { for (const xs of [j?.isi ?? [], merek, semuaIsi]) { const v = terbanyak(xs.filter(cocok).map((x) => x[k])); if (v) return v; } };
    const adaPromo = (x: { ekor: string }) => Boolean(x.ekor), biasa = kebiasaan("angkaKemasan", () => true) ?? (s.pola === "lama" ? "0" : "1");
    // Ukuran berbeda bisa berkode angka sama (1L dan 1.5L, 100GR dan 100ML), jadi barang yang sama persis dikenali dari tulisan ukurannya.
    const bersaudara = (j?.isi ?? []).filter((x) => x.varian === varian && x.kodeUkuran === gramasi), kembar = b.beda ? undefined : bersaudara.find((x) => x.ukuran === ukuran && samaIsi(x, b) && samaNama(x.ekor, b.promo) && x.revisi === b.revisi);
    let kemasan = kembar?.angkaKemasan ?? bersaudara.find((x) => samaIsi(x, b))?.angkaKemasan ?? kebiasaan("angkaKemasan", (x) => x.kemasan === b.kemasan) ?? biasa;
    let promo = kembar?.angkaPromo ?? (b.promo ? kebiasaan("angkaPromo", (x) => samaNama(x.ekor, b.promo)) ?? "1" : kebiasaan("angkaPromo", (x) => !adaPromo(x)) ?? "0");
    const dasar = `${s.kode2}${jalur}${varian}${gramasi}${s.pola === "lama" ? "0" : ""}`, rakit = (k: string, p: string) => `${dasar}${k}${p}${b.revisi}`;
    if (!kembar && s.terpakai.has(rakit(kemasan, promo))) {
        // Barang lain sudah memakainya: promo berbeda mengganti angka promo, isi atau kemasan berbeda mengganti angka kemasan.
        const angka = "123456789".split(""), promoLain = angka.find((p) => !s.terpakai.has(rakit(kemasan, p))), kemasanLain = angka.find((k) => !s.terpakai.has(rakit(k, promo)));
        if (b.promo && promoLain && bersaudara.some((x) => samaIsi(x, b))) promo = promoLain;
        else if (kemasanLain) kemasan = kemasanLain;
        else if (promoLain) promo = promoLain;
        else habis("kemasan");
    }
    const kode = rakit(kemasan, promo), jadi: Jalur = j ?? { kode: jalur, kata: pecahKata([b.klp, b.sub, b.sub2]), label: { klp: b.klp, sub: b.sub, sub2: b.sub2 }, varian: new Map(), isi: [] };
    const hasil: HasilKode = { kode, sudahAda: Boolean(kembar), ujungLama: kembar?.ujung, baru: { klp: !samaKlp.length, sub: !tepat, varian: Boolean(b.varian) && !nomorVarian },
        bagian: { klp: jalur.slice(0, 2), sub_klp: jalur[2], sub_klp2: jalur[3] ?? "", aroma: varian, gramasi, kemasan, promo } };
    if (b.varian && !jadi.varian.has(varian)) jadi.varian.set(varian, rapi(b.varian));
    jadi.isi.push({ bonus: false, kata: pecahKata([b.klp, b.sub, b.sub2, b.varian]), ukuran, isi: b.isi, isiDulu: false, kemasan: b.kemasan, ekor: rapi(b.promo), kodePrincipal: "", kodeSingkat: "", varian, kodeUkuran: gramasi, angkaKemasan: kemasan, angkaPromo: promo, revisi: b.revisi });
    s.jalur.set(jalur, jadi); s.terpakai.add(kode);
    return hasil;
}
const pecahKata = (xs: string[]) => xs.map(rapi).filter(Boolean).join(" ").split(" ").filter(Boolean);
const samaIsi = (x: Isi, b: Bagian) => x.isi === b.isi && x.kemasan === b.kemasan;

/** Kode singkat di ujung nama pola lama ("KM01"): huruf yang dipakai jalur atau mereknya, dengan nomor sesudah yang terbesar. */
export function kodeSingkatBaru(s: Struktur, jalur: string): string {
    const semua = [...s.jalur.values()], baca = (xs: Isi[]) => xs.flatMap((x) => { const m = /^(\D+)(\d+)$/.exec(x.kodeSingkat); return m ? [{ huruf: m[1], angka: m[2] }] : []; });
    const huruf = [jalur, jalur.slice(0, 2)].map((k) => terbanyak(baca(semua.filter((j) => j.kode.startsWith(k)).flatMap((j) => j.isi)).map((x) => x.huruf))).find(Boolean);
    if (!huruf) return "";
    const milik = baca(semua.flatMap((j) => j.isi)).filter((x) => x.huruf === huruf), lebar = Math.max(...milik.map((x) => x.angka.length));
    return `${huruf}${String(Math.max(...milik.map((x) => Number(x.angka))) + 1).padStart(lebar, "0")}`;
}
