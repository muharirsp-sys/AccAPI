/*
 * Tujuan: Aturan murni Alur Kerja (owner Q814-Q823, Q849): bentuk langkah, siapa petugasnya, ke mana tiap hasil berlanjut, pekerjaan yang berjalan bersamaan, pemeriksaan rancangan, percobaan semua jalurnya, dan pembandingan dengan pekerjaan lama.
 *   Mesin yang sama (`maju`) dipakai server untuk pekerjaan nyata dan layar untuk percobaan di atas kertas, supaya hasilnya tidak bisa berbeda.
 * Caller: ./{db,kerja,lihat,susun}, app/api/alur, app/(dashboard)/alur. Uji: ./aturan.test.ts. Dependensi: lib/aturan/aturan (keadaan versi dan siapa boleh apa). Main Functions: bacaLangkah, periksaAlur, mulaiAlur, maju, lanjut, telusuri, putarUlang, susunGambar. Side Effects: tidak ada.
 */
import { langkahAturan, type AktorAturan, type LangkahAturan, type Masa, type StatusAturan } from "@/lib/aturan/aturan";

export const BATAS_ALUR = { langkah: 25, hasil: 6, nama: 80, tugas: 500, namaHasil: 40, tujuan: 500, judul: 120, uraian: 1000, rujukan: 200, catatan: 500, jam: 720, keadaan: 2000, banding: 200, pindah: 200 } as const;

// ---------------------------------------------------------------- bentuk
export const PETUGAS = { jabatan: "Jabatan", bagian: "Bagian", grup: "Grup", atasan: "Atasan yang memulai", pemulai: "Yang memulai" } as const;
export type JenisPetugas = keyof typeof PETUGAS;
/** `id` kosong untuk atasan dan pemulai. `nama` = nama saat rancangannya disusun. */
export type Petugas = { jenis: JenisPetugas; id: string; nama: string };
export const petugasSah = (v: unknown): v is JenisPetugas => typeof v === "string" && Object.hasOwn(PETUGAS, v);
export const punyaDaftar = (j: JenisPetugas) => j !== "atasan" && j !== "pemulai";
export const namaPetugas = (p: Petugas) => (punyaDaftar(p.jenis) ? `${PETUGAS[p.jenis]} ${p.nama}` : PETUGAS[p.jenis]);

/** Syarat membuka langkah yang dituju beberapa langkah sekaligus (Q819). */
export const TUNGGU = { semua: "Semua yang masih berjalan ke sini selesai dulu", satu: "Salah satu cukup, sisanya ditutup", jumlah: "Sejumlah tertentu cukup, sisanya tetap berjalan" } as const;
export type Tunggu = { jenis: keyof typeof TUNGGU; n: number };
export const syaratnya = (t: Tunggu) => (t.jenis === "jumlah" ? `${t.n} di antaranya cukup, sisanya tetap berjalan` : TUNGGU[t.jenis]);
/** `ke` kosong = cabang ini berakhir; `tutup` = seluruh pekerjaan berakhir dan langkah lain yang masih terbuka ditutup. */
export type Hasil = { nama: string; ke: string[]; tutup: boolean };
/** Ke mana sebuah hasil berlanjut, dalam kalimat. */
export const lanjutnya = (h: Hasil, semua: readonly Pick<Langkah, "kode" | "nama">[]) => (h.tutup ? "seluruh pekerjaan berakhir" : h.ke.length ? `lanjut ke ${h.ke.map((k) => semua.find((x) => x.kode === k)?.nama ?? k).join(" dan ")}` : "jalur ini selesai");
/** `bersama` = disalin dari langkah bersama itu, pada versi itu (Q821). */
export type Langkah = { kode: string; nama: string; tugas: string; petugas: Petugas; jam: number; tunggu: Tunggu; hasil: Hasil[]; bersama: { id: string; versi: number } | null };
export const SIAPA_MULAI = { semua: "Semua karyawan yang punya akun", ...{ jabatan: PETUGAS.jabatan, bagian: PETUGAS.bagian, grup: PETUGAS.grup } } as const;
export type Pemulai = { jenis: keyof typeof SIAPA_MULAI; id: string; nama: string };

type Mentah = Record<string, unknown>;
const kata = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""), KODE = /^[a-z0-9-]{1,40}$/;
export function bacaPetugas(v: unknown): Petugas | null {
    const p = (v ?? {}) as Mentah, id = kata(p.id);
    if (!petugasSah(p.jenis)) return null;
    return punyaDaftar(p.jenis) ? (id && id.length <= 80 ? { jenis: p.jenis, id, nama: kata(p.nama).slice(0, 120) } : null) : { jenis: p.jenis, id: "", nama: "" };
}
export const bacaJam = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= BATAS_ALUR.jam ? v : null);
/** Isian layar menjadi langkah yang bentuknya pasti. Teks = yang harus dibetulkan. */
export function bacaLangkah(v: unknown): Langkah[] | string {
    if (!Array.isArray(v) || !v.length) return "Tulis paling sedikit satu langkah.";
    if (v.length > BATAS_ALUR.langkah) return `Paling banyak ${BATAS_ALUR.langkah} langkah.`;
    const kode = new Set((v as Mentah[]).map((x) => kata(x?.kode))), nama = new Set<string>(), jadi: Langkah[] = [];
    if (kode.size !== v.length || [...kode].some((k) => !KODE.test(k))) return "Susunan langkahnya tidak dikenal. Muat ulang layar.";
    for (const [i, x] of (v as Mentah[]).entries()) {
        const n = kata(x.nama), tugas = typeof x.tugas === "string" ? x.tugas.replace(/\r\n/g, "\n").trim() : "", petugas = bacaPetugas(x.petugas), jam = bacaJam(x.jam), t = (x.tunggu ?? {}) as Mentah, ke = `Langkah ${i + 1}`;
        if (!n || n.length > BATAS_ALUR.nama) return `${ke}: tulis namanya, paling banyak ${BATAS_ALUR.nama} huruf.`;
        if (nama.has(n.toUpperCase())) return `Nama langkah "${n}" dipakai dua kali.`;
        if (!tugas || tugas.length > BATAS_ALUR.tugas) return `${ke} (${n}): tulis yang harus dikerjakan, paling banyak ${BATAS_ALUR.tugas} huruf.`;
        if (!petugas) return `${ke} (${n}): pilih petugasnya.`;
        if (!jam) return `${ke} (${n}): isi batas waktunya, 1 sampai ${BATAS_ALUR.jam} jam kerja.`;
        if (!Object.hasOwn(TUNGGU, String(t.jenis))) return `${ke} (${n}): pilih syarat membukanya.`;
        if (!Array.isArray(x.hasil) || !x.hasil.length || x.hasil.length > BATAS_ALUR.hasil) return `${ke} (${n}): tulis 1 sampai ${BATAS_ALUR.hasil} pilihan hasil.`;
        const hasil: Hasil[] = [];
        for (const h of x.hasil as Mentah[]) {
            const hn = kata(h?.nama), tuju = Array.isArray(h?.ke) ? [...new Set(h.ke.map(kata))] : [], tutup = h?.tutup === true;
            if (!hn || hn.length > BATAS_ALUR.namaHasil) return `${ke} (${n}): tulis nama tiap hasil, paling banyak ${BATAS_ALUR.namaHasil} huruf.`;
            if (hasil.some((y) => y.nama.toUpperCase() === hn.toUpperCase())) return `${ke} (${n}): hasil "${hn}" ditulis dua kali.`;
            if (tuju.some((k) => !kode.has(k)) || (tutup && tuju.length)) return `${ke} (${n}): tujuan hasil "${hn}" tidak ditemukan.`;
            hasil.push({ nama: hn, ke: tuju, tutup });
        }
        const jenis = t.jenis as Tunggu["jenis"], b = x.bersama as Mentah | null | undefined;
        nama.add(n.toUpperCase());
        jadi.push({ kode: kata(x.kode), nama: n, tugas, petugas, jam, tunggu: { jenis, n: jenis === "jumlah" && Number.isInteger(t.n) ? t.n as number : 0 }, hasil, bersama: b && typeof b.id === "string" && Number.isInteger(b.versi) ? { id: b.id, versi: b.versi as number } : null });
    }
    return jadi;
}

// ---------------------------------------------------------------- peta
const tujuan = (l: Langkah) => [...new Set(l.hasil.flatMap((h) => h.ke))];
export const asalLangkah = (semua: readonly Langkah[], kode: string) => semua.filter((l) => tujuan(l).includes(kode));
const KOSONG: ReadonlySet<string> = new Set();
/** Langkah yang bisa dicapai dari `dari`, tidak termasuk dirinya kecuali lewat putaran. `tanpa` = langkah yang dianggap tidak ada. */
function terjangkau(semua: ReadonlyMap<string, Langkah>, dari: string, tanpa: ReadonlySet<string> = KOSONG): Set<string> {
    const lihat = new Set<string>(), antre = [dari];
    while (antre.length) for (const k of tujuan(semua.get(antre.pop()!)!)) if (!tanpa.has(k) && !lihat.has(k)) { lihat.add(k); antre.push(k); }
    return lihat;
}
const bisaSelesai = (semua: ReadonlyMap<string, Langkah>, dari: string, tanpa?: string) => [dari, ...terjangkau(semua, dari, tanpa === undefined ? KOSONG : new Set([tanpa]))].some((k) => semua.get(k)!.hasil.some((h) => !h.ke.length));
const peta = (semua: readonly Langkah[]) => new Map(semua.map((l) => [l.kode, l]));
/** Yang salah pada susunannya, sebelum dicoba (langkah pertama = tempat mulai). */
export function periksaAlur(semua: readonly Langkah[]): string[] {
    const p = peta(semua), awal = semua[0].kode, sampai = terjangkau(p, awal), salah: string[] = [];
    for (const l of semua) {
        const asal = asalLangkah(semua, l.kode).length;
        if (l.kode !== awal && !sampai.has(l.kode)) salah.push(`Langkah "${l.nama}" tidak dituju langkah mana pun, jadi tidak akan pernah dikerjakan.`);
        else if (!bisaSelesai(p, l.kode)) salah.push(`Dari langkah "${l.nama}" pekerjaannya berputar terus dan tidak bisa selesai. Beri salah satu hasilnya jalan ke selesai.`);
        if (l.tunggu.jenis === "jumlah" && (l.tunggu.n < 2 || l.tunggu.n >= asal)) salah.push(asal < 3 ? `Langkah "${l.nama}" hanya dituju ${asal} langkah, jadi syarat jumlah tidak bisa dipakai.` : `Langkah "${l.nama}" dituju ${asal} langkah. Isi jumlahnya 2 sampai ${asal - 1}.`);
    }
    return salah;
}

// ---------------------------------------------------------------- mesin
export type StatusTugas = "tunggu" | "buka" | "selesai" | "lewat";
export const STATUS_TUGAS: Record<StatusTugas, string> = { tunggu: "Menunggu langkah lain", buka: "Sedang dikerjakan", selesai: "Selesai", lewat: "Dilewati" };
/** `dari` = urut tugas yang membukanya. Yang datang sesudah terbuka tidak ditambahkan. */
export type Tugas = { urut: number; langkah: string; putaran: number; status: StatusTugas; dari: number[]; hasil: string | null };
const aktif = (t: Pick<Tugas, "status">) => t.status === "buka" || t.status === "tunggu";
export const masihJalan = (tugas: readonly Pick<Tugas, "status">[]) => tugas.some(aktif);
/** Semua tugas yang hasilnya sampai ke sini, langsung atau tidak. */
function leluhur(tugas: readonly Tugas[], dari: readonly number[]): Set<number> {
    const lihat = new Set(dari), antre = [...dari];
    while (antre.length) for (const u of tugas[antre.pop()! - 1].dari) if (!lihat.has(u)) { lihat.add(u); antre.push(u); }
    return lihat;
}

/** Membuka yang syaratnya sudah terpenuhi sampai tidak ada yang berubah. Mengubah `tugas` di tempat. */
function buka(semua: readonly Langkah[], tugas: Tugas[]) {
    const p = peta(semua);
    const bukakan = (t: Tugas) => {
        t.status = "buka";
        // Salah satu cukup: yang pekerjaannya hanya untuk membuka langkah ini tidak perlu diteruskan.
        if (p.get(t.langkah)!.tunggu.jenis === "satu") for (const x of tugas) if (x !== t && aktif(x) && x.langkah !== t.langkah && terjangkau(p, x.langkah).has(t.langkah) && !bisaSelesai(p, x.langkah, t.langkah)) x.status = "lewat";
    };
    /** Masih ada yang akan sampai ke `t`. Yang hanya bisa sampai dengan mengulang langkah sebelum `t` tidak ditunggu: itu putaran berikutnya. */
    const menyusul = (t: Tugas) => { const lalu = new Set([...leluhur(tugas, t.dari)].map((u) => tugas[u - 1].langkah)); return tugas.some((x) => x !== t && aktif(x) && terjangkau(p, x.langkah, lalu).has(t.langkah)); };
    for (let ubah = true; ubah;) {
        ubah = false;
        for (const t of tugas) {
            if (t.status !== "tunggu") continue;
            const { jenis, n } = p.get(t.langkah)!.tunggu, asal = new Set(t.dari.map((u) => tugas[u - 1].langkah));
            // Yang dikembalikan langkah sesudahnya tidak menunggu jumlah: yang membukanya memang hanya satu.
            if (jenis === "satu" || (jenis === "jumlah" ? asal.size >= n || [...asal].some((k) => kembaliKe(semua, k, [t.langkah])) : !menyusul(t))) { bukakan(t); ubah = true; }
            else if (jenis === "jumlah" && !menyusul(t)) { t.status = "lewat"; ubah = true; }
        }
        // Langkah yang saling menunggu tidak boleh menghentikan pekerjaannya: yang lebih dulu dituju dibuka.
        if (!ubah && !tugas.some((t) => t.status === "buka")) {
            const tunggu = tugas.filter((x) => x.status === "tunggu"), t = tunggu.find((x) => p.get(x.langkah)!.tunggu.jenis !== "jumlah");
            if (t) { bukakan(t); ubah = true; } else for (const x of tunggu) x.status = "lewat";
        }
    }
}
export function mulaiAlur(semua: readonly Langkah[]): Tugas[] {
    return [{ urut: 1, langkah: semua[0].kode, putaran: 1, status: "buka", dari: [], hasil: null }];
}
/** Memeriksa ulang syarat membuka tanpa menyelesaikan apa pun, dipakai sesudah pekerjaan pindah ke versi lain. */
export function lanjut(semua: readonly Langkah[], lama: readonly Tugas[]): Tugas[] { const tugas = lama.map((t) => ({ ...t, dari: [...t.dari] })); buka(semua, tugas); return tugas; }
/** Menyelesaikan satu tugas dan membuka yang berikutnya. Teks = ditolak, tidak ada yang berubah. `lama` urut menurut `urut` mulai 1. `ulang` = batas putaran, hanya untuk percobaan: pada pekerjaan nyata tiap putaran dikerjakan orang, dan membatasinya bisa membuatnya tidak punya jalan keluar. */
export function maju(semua: readonly Langkah[], lama: readonly Tugas[], urut: number, hasil: string, ulang = Infinity): Tugas[] | string {
    const p = peta(semua), tugas = lama.map((t) => ({ ...t, dari: [...t.dari] })), t = tugas[urut - 1] as Tugas | undefined, h = t && p.get(t.langkah)?.hasil.find((x) => x.nama === hasil);
    if (!t || t.status !== "buka") return "Langkah ini sudah selesai atau belum terbuka.";
    if (!h) return "Hasil itu tidak ada di langkah ini.";
    t.status = "selesai"; t.hasil = hasil;
    if (h.tutup) { for (const x of tugas) if (aktif(x)) x.status = "lewat"; return tugas; }
    const asal = leluhur(tugas, [urut]);
    for (const ke of h.ke) {
        const akhir = tugas.filter((x) => x.langkah === ke).at(-1);
        if (akhir?.status === "tunggu") { akhir.dari.push(urut); continue; }
        // Belum dikerjakan, jadi cukup dikerjakan sekali sesudah ini.
        if (akhir?.status === "buka") continue;
        if (akhir) {
            // Diulang bila hasil ini mengembalikannya, langkah ini sesudahnya, atau salah satu langkah sebelumnya dikerjakan ulang. Selain itu datangnya terlambat dan tidak dibutuhkan lagi.
            const sebelum = new Set([...leluhur(tugas, akhir.dari)].map((u) => tugas[u - 1])), lagi = kembaliKe(semua, t.langkah, [ke]) || asal.has(akhir.urut) || [...asal].some((u) => { const x = tugas[u - 1]; return [...sebelum].some((y) => y.langkah === x.langkah && y.putaran < x.putaran); });
            if (!lagi) continue;
        }
        const putaran = (akhir?.putaran ?? 0) + 1;
        if (putaran > ulang) return `Langkah "${p.get(ke)!.nama}" sudah dikerjakan ${ulang} kali.`;
        tugas.push({ urut: tugas.length + 1, langkah: ke, putaran, status: "tunggu", dari: [urut], hasil: null });
    }
    buka(semua, tugas);
    return tugas;
}
/** Tugas yang mengembalikan pekerjaan ke `langkah` sejak langkah itu terakhir dikerjakan. Bisa lebih dari satu: dua pemeriksa yang sama-sama mengembalikannya. */
export function pengembali<T extends Pick<Tugas, "langkah" | "hasil"> & { selesai: string | null }>(semua: readonly Langkah[], tugas: readonly T[], langkah: string): T[] {
    const lalu = tugas.filter((x) => x.langkah === langkah && x.selesai).map((x) => x.selesai!).sort().at(-1);
    return lalu ? tugas.filter((x) => x.selesai && x.selesai >= lalu && semua.find((l) => l.kode === x.langkah)?.hasil.some((h) => h.nama === x.hasil && h.ke.includes(langkah)) && kembaliKe(semua, x.langkah, [langkah])) : [];
}

// ---------------------------------------------------------------- percobaan
export type Telusur = { /** Banyaknya cara pekerjaan ini bisa berakhir yang sudah dicoba. */ akhir: number; terpendek: number; terpanjang: number; /** Tidak semua kemungkinan sempat dicoba. */ penuh: boolean; /** Langkah yang tidak pernah terbuka walau dituju. */ mati: string[]; /** Langkah yang bisa tidak dikerjakan sampai pekerjaannya selesai. */ lewat: string[] };
/** Mencoba semua pilihan hasil pada semua urutan selesai, dengan tiap langkah diulang paling banyak sekali. */
export function telusuri(semua: readonly Langkah[], maks: number = BATAS_ALUR.keadaan): Telusur {
    // Urutan menyelesaikan yang bersamaan tidak membedakan keadaan; yang dibandingkan langkah, putaran, dan asalnya.
    const sidik = (t: readonly Tugas[]) => { const n = (x: Tugas) => `${x.langkah}.${x.putaran}`; return t.map((x) => `${n(x)}${x.status[0]}${x.dari.map((u) => n(t[u - 1])).sort().join("+")}`).sort().join("|"); };
    const lihat = new Set<string>(), antre: Tugas[][] = [mulaiAlur(semua)], pernah = new Set<string>(), r: Telusur = { akhir: 0, terpendek: Infinity, terpanjang: 0, penuh: false, mati: [], lewat: [] }, lewat = new Set<string>();
    while (antre.length) {
        const tugas = antre.pop()!, k = sidik(tugas);
        if (lihat.has(k)) continue;
        if (lihat.size >= maks) { r.penuh = true; break; }
        lihat.add(k);
        const terbuka = tugas.filter((t) => t.status === "buka");
        for (const t of terbuka) pernah.add(t.langkah);
        if (!terbuka.length) { const n = tugas.filter((t) => t.status === "selesai").length; r.akhir++; r.terpendek = Math.min(r.terpendek, n); r.terpanjang = Math.max(r.terpanjang, n); for (const l of semua) if (!tugas.some((t) => t.langkah === l.kode && t.status === "selesai")) lewat.add(l.kode); }
        for (const t of terbuka) for (const h of semua.find((l) => l.kode === t.langkah)!.hasil) { const m = maju(semua, tugas, t.urut, h.nama, 2); if (typeof m !== "string") antre.push(m); }
    }
    const nama = (ada: (k: string) => boolean) => semua.filter((l) => ada(l.kode)).map((l) => l.nama);
    return { ...r, terpendek: r.akhir ? r.terpendek : 0, mati: r.penuh ? [] : nama((k) => !pernah.has(k)), lewat: nama((k) => lewat.has(k)) };
}
export type Percobaan = Telusur & { pada: string; /** Siapa yang akan menerima tiap langkah pada saat dicoba. */ petugas: { langkah: string; nama: string[]; jumlah: number; ket: string }[]; salah: string[] };
/** Yang menahan pengajuan dan pengesahan. Kosong = boleh. */
export const kurangCoba = (c: Percobaan | null) => (!c ? ["Alurnya belum dicoba."] : [...c.salah, ...c.mati.map((n) => `Langkah "${n}" tidak pernah terbuka pada kemungkinan mana pun. Periksa syarat membukanya.`)]);

/** Satu kejadian pada pekerjaan lama: langkah mana selesai dengan hasil apa, menurut urutan waktunya. */
export type Kejadian = { langkah: string; hasil: string };
/** Menjalankan kejadian lama pada rancangan baru (Q849). Tidak menyentuh pekerjaan nyata. */
export function putarUlang(semua: readonly Langkah[], kejadian: readonly Kejadian[]): { berhenti: string | null; sisa: string[]; tak: number } {
    const nama = new Map(semua.map((l) => [l.kode, l.nama]));
    let tugas = mulaiAlur(semua), tak = 0;
    for (const k of kejadian) {
        const t = tugas.find((x) => x.status === "buka" && x.langkah === k.langkah);
        // Langkah yang tidak ada lagi di rancangan baru memang tidak perlu dikerjakan.
        if (!nama.has(k.langkah)) { tak++; continue; }
        if (!t) return { berhenti: `${nama.get(k.langkah)} belum terbuka`, sisa: [], tak };
        const m = maju(semua, tugas, t.urut, k.hasil);
        if (typeof m === "string") return { berhenti: `${nama.get(k.langkah)} tidak mengenal hasil "${k.hasil}"`, sisa: [], tak };
        tugas = m;
    }
    return { berhenti: null, sisa: [...new Set(tugas.filter(aktif).map((t) => nama.get(t.langkah)!))], tak };
}
/** Alasan pekerjaan berjalan tidak bisa dipindah ke versi lain, atau null (Q823). */
export function tahanPindah(tugas: readonly Pick<Tugas, "langkah" | "status">[], baru: readonly Langkah[]): string | null {
    const ada = new Set(baru.map((l) => l.kode)), hilang = tugas.find((t) => (t.status === "buka" || t.status === "tunggu") && !ada.has(t.langkah));
    return hilang ? "Langkah yang sedang dikerjakan tidak ada di versi baru." : null;
}

// ---------------------------------------------------------------- siapa boleh apa
export const IZIN_ALUR = { lihat: "alur.view", susun: "alur.susun", sahkan: "alur.sahkan" } as const;
export const IZIN_ALUR_SEMUA: readonly string[] = Object.values(IZIN_ALUR);
export type AktorAlur = AktorAturan;
export const aktorAlur = (u: { id: string; name?: string | null }, izin: ReadonlySet<string>): AktorAlur => ({ id: u.id, nama: u.name ?? u.id, lihat: IZIN_ALUR_SEMUA.some((k) => izin.has(k)), susun: izin.has(IZIN_ALUR.susun), sahkan: izin.has(IZIN_ALUR.sahkan) });
export type LangkahVersi = Exclude<LangkahAturan, "kecuali">;
/** Sama dengan aturan usaha: penyusun mengajukan, orang lain mengesahkan, yang sah hanya bisa dihentikan atau diganti versi baru. */
export const langkahVersi = (r: Masa & { status: StatusAturan; olehId: string; pemilikId: string }, a: AktorAlur, hariIni: string) => langkahAturan({ ...r, bolehKecuali: false }, a, hariIni) as LangkahVersi[];
export type StatusKerja = "jalan" | "selesai" | "henti";
export const STATUS_KERJA: Record<StatusKerja, string> = { jalan: "Sedang berjalan", selesai: "Selesai", henti: "Dihentikan" };

// ---------------------------------------------------------------- gambar
export type Gambar = { baris: string[][]; garis: { dari: string; ke: string; label: string; balik: boolean }[] };
/** Susunan gambar dari isiannya: tiap langkah satu baris di bawah langkah terjauh yang menujunya; yang kembali ke atas ditandai. */
export function susunGambar(semua: readonly Langkah[]): Gambar {
    const p = peta(semua), tingkat = new Map<string, number>(), balik = new Set<string>(), jalan = new Set<string>();
    const turun = (k: string, n: number) => {
        jalan.add(k);
        if ((tingkat.get(k) ?? -1) < n) tingkat.set(k, n);
        for (const ke of tujuan(p.get(k)!)) { if (jalan.has(ke)) balik.add(`${k}|${ke}`); else if (!balik.has(`${k}|${ke}`) && (tingkat.get(ke) ?? -1) < n + 1) turun(ke, n + 1); }
        jalan.delete(k);
    };
    turun(semua[0].kode, 0);
    for (const l of semua) if (!tingkat.has(l.kode)) tingkat.set(l.kode, Math.max(...tingkat.values()) + 1);
    const baris: string[][] = [];
    for (const l of semua) (baris[tingkat.get(l.kode)!] ??= []).push(l.kode);
    return { baris: baris.filter(Boolean), garis: semua.flatMap((l) => tujuan(l).map((ke) => ({ dari: l.kode, ke, label: l.hasil.filter((h) => h.ke.includes(ke)).map((h) => h.nama).join(" / "), balik: tingkat.get(ke)! <= tingkat.get(l.kode)! }))) };
}
/** Mesin menanyakannya berkali-kali untuk susunan yang sama. */
const BALIK = new WeakMap<readonly Langkah[], ReadonlySet<string>>();
/** Hasil yang mengembalikan pekerjaan ke langkah sebelumnya, garis putus-putus di gambarnya. Langkah itu selalu dikerjakan ulang, dan yang mengulang harus tahu sebabnya, jadi wajib disertai catatan. */
export function kembaliKe(semua: readonly Langkah[], dari: string, ke: readonly string[]): boolean {
    let b = BALIK.get(semua);
    if (!b) BALIK.set(semua, b = new Set(susunGambar(semua).garis.filter((g) => g.balik).map((g) => `${g.dari}|${g.ke}`)));
    return ke.some((k) => b.has(`${dari}|${k}`));
}
