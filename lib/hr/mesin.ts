/*
 * Tujuan: Membaca laporan mesin absensi (Excel atau CSV) menjadi daftar waktu absen (owner Q361). Yang diambil nomor orang di mesin, nama, bagian, jam scan, dan keterangannya; nomor KTP (16 angka, di kolom mana pun), sidik jari, dan wajah tidak dibaca. Dua bentuk dikenal: satu baris per ketukan, atau satu baris per hari dengan jam masuk dan pulang.
 * Caller: ./absen (imporMesin). Uji: ./mesin.test.ts. Dependensi: ./aturan, xlsx. Main Functions: bacaBukuMesin, bacaMesin, urutkanKetukan. Bentuk laporan aslinya (27 kolom, satu baris per orang per hari) memuat jadwal dan scan berdampingan; yang dibaca hanya scan. Side Effects: tidak ada.
 */
import * as XLSX from "xlsx";
import { arahTunggal, geser, hariJadwal, hariKetukan, jamHari, tanggalKerja } from "./aturan";

/** `harian` = dari laporan satu baris per hari: tanggalnya tanggal baris itu, belum tentu tanggal jamnya. */
export type Ketukan = { pin: string; nama: string; tanggal: string; jam: string; arah: "masuk" | "pulang" | null; harian?: true };
/** Yang ditulis lebih dulu menang. Laporan asli memuat "Emp No." di sebelah "No. ID", dan "Jam Masuk" (jadwal) di sebelah "Scan Masuk" (jam sebenarnya). */
const JUDUL = {
    pin: [/^(pin|no\.? ?id|ac[- ]?no\.?|enroll ?(no|id)\.?|no\.? ?absen|nomor ?mesin)$/i, /^(id|id ?karyawan|user ?id|emp(loyee)? ?(no|id)\.?)$/i, /^nik$/i], nama: [/^(nama|name|nama ?karyawan|employee ?name)$/i], bagian: [/^(departemen|department|bagian|divisi)$/i],
    waktu: [/^(waktu|date ?\/? ?time|tanggal ?(\/|&|dan)? ?(jam|waktu)|scan ?(date|time|waktu)?|check ?time|log ?time|time|jam ?absen)$/i], tanggal: [/^(tanggal|tgl\.?|date|hari ?\/? ?tanggal)$/i],
    masuk: [/^((scan|absen) ?masuk|(clock|check|scan)[ -]?in|c\/in)$/i, /^(jam )?masuk$/i], pulang: [/^((scan|absen) ?(pulang|keluar)|(clock|check|scan)[ -]?out|c\/out)$/i, /^(jam )?(pulang|keluar)$/i],
    status: [/^(status|state|tipe|type|in\/?out|jenis|keterangan)$/i], alasan: [/^(pengecualian|exception)$/i],
} as const;
type Kolom = Partial<Record<keyof typeof JUDUL, number>>;
function kenaliJudul(r: readonly unknown[]): Kolom {
    const t = r.map((c) => isi(c).replace(/\s+/g, " "));
    return Object.fromEntries(Object.entries(JUDUL).flatMap(([n, pola]) => { for (const p of pola) { const j = t.findIndex((x) => p.test(x)); if (j >= 0) return [[n, j]]; } return []; }));
}
const dua = (n: number) => String(n).padStart(2, "0"), isi = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
/** Nomor seri Excel: bagian bulat = tanggal, pecahan = jam. */
const seri = (n: number) => { const m = Math.round((n % 1) * 1440), d = new Date(Date.UTC(1899, 11, 30) + (Math.floor(n) + (m === 1440 ? 1 : 0)) * 86_400_000); return { tanggal: d.toISOString().slice(0, 10), jam: `${dua(Math.floor((m % 1440) / 60))}:${dua(m % 60)}` }; };
const TGL = /(\d{1,4})[/.-](\d{1,2})[/.-](\d{2,4})/;
const sah = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : ""; };
function bacaTanggal(v: unknown, bulanDulu: boolean): string {
    if (typeof v === "number") return v >= 1 ? seri(v).tanggal : "";
    const m = TGL.exec(isi(v)); if (!m) return "";
    const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (m[1].length === 4) return sah(a, b, c);
    const y = c < 100 ? 2000 + c : c; return bulanDulu ? sah(y, a, b) : sah(y, b, a);
}
function bacaJam(v: unknown): string {
    if (typeof v === "number") return seri(v).jam;
    const m = /(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*(am|pm)?/i.exec(isi(v).replace(TGL, " ")); if (!m) return "";
    const j = Number(m[1]) % (m[3] ? 12 : 24) + (/pm/i.test(m[3] ?? "") ? 12 : 0); return Number(m[2]) < 60 && Number(m[1]) < 25 ? `${dua(j)}:${m[2]}` : "";
}
const arahDari = (v: unknown): Ketukan["arah"] => { const t = isi(v).toLowerCase(); return /(c\/|check[ -]?|clock[ -]?)?(in\b|masuk)/.test(t) ? "masuk" : /(out\b|pulang|keluar)/.test(t) ? "pulang" : null; };

export type IsiMesin = { ketukan: Ketukan[]; lewat: number; orang: { pin: string; nama: string; bagian: string }[]; alasan: [string, number][] };
/** `lewat` = baris berisi yang tidak terbaca jam atau nomornya; `orang` = semua yang ada di laporan, juga yang tidak pernah absen; `alasan` = keterangan tidak masuk yang ditulis di mesin. Kalimat = bentuknya tidak dikenal. */
export function bacaMesin(rows: readonly (readonly unknown[])[]): IsiMesin | string {
    let kepala = -1, k: Kolom = {};
    for (let i = 0; i < Math.min(rows.length, 30) && kepala < 0; i++) {
        const x = kenaliJudul(rows[i]);
        if (x.pin !== undefined && (x.waktu !== undefined || (x.tanggal !== undefined && (x.masuk !== undefined || x.pulang !== undefined)))) { kepala = i; k = x; }
    }
    if (kepala < 0) return "Judul kolomnya tidak dikenal. Laporan harus memuat nomor orang di mesin (PIN, No. ID, atau AC-No) dan waktunya (satu kolom waktu, atau tanggal dengan jam masuk dan pulang).";
    const isiRows = rows.slice(kepala + 1).filter((r) => r.some((c) => isi(c))), kolom = k.waktu ?? k.tanggal!;
    // Urutan hari dan bulan dibaca dari seluruh berkas: satu tanggal di atas 12 sudah memastikannya.
    const bagian = isiRows.flatMap((r) => { const m = TGL.exec(isi(r[kolom])); return m && m[1].length < 4 ? [[Number(m[1]), Number(m[2])]] : []; }), bulanDulu = !bagian.some(([a]) => a > 12) && bagian.some(([, b]) => b > 12);
    const berKtp = (s: string) => /^\d{16}$/.test(s.replace(/[\s.'`-]/g, "")) || /^\d([.,]\d+)?e\+?15$/i.test(s), ketukan: Ketukan[] = [], orang = new Map<string, IsiMesin["orang"][number]>(), alasan = new Map<string, number>(), kata = (r: readonly unknown[], n: keyof Kolom) => (k[n] === undefined ? "" : isi(r[k[n]!])); let lewat = 0, ktp = 0;
    for (const r of isiRows) {
        const asli = isi(r[k.pin!]), pin = berKtp(asli) ? "" : asli.replace(/^0+(?=.)/, ""), nama = kata(r, "nama"), sebelum = ketukan.length, sebab = kata(r, "alasan");
        if (asli && !pin) ktp++;
        if (pin) { const o = orang.get(pin); orang.set(pin, { pin, nama: nama || o?.nama || "", bagian: kata(r, "bagian") || o?.bagian || "" }); if (sebab) alasan.set(sebab, (alasan.get(sebab) ?? 0) + 1); }
        if (k.waktu !== undefined) {
            const gabung = r[k.waktu], tanggal = bacaTanggal(gabung, bulanDulu) || (k.tanggal === undefined ? "" : bacaTanggal(r[k.tanggal], bulanDulu)), jam = bacaJam(gabung);
            if (pin && tanggal && jam) ketukan.push({ pin, nama, tanggal, jam, arah: k.status === undefined ? null : arahDari(r[k.status]) });
        } else {
            const tanggal = bacaTanggal(r[k.tanggal!], bulanDulu);
            for (const arah of ["masuk", "pulang"] as const) { const jam = k[arah] === undefined || !isi(r[k[arah]!]) ? "" : bacaJam(r[k[arah]!]); if (pin && tanggal && jam) ketukan.push({ pin, nama, tanggal, jam, arah, harian: true }); }
            if (pin && tanggal && ketukan.length === sebelum) continue; /* hari tanpa ketukan: wajar */
        }
        if (ketukan.length === sebelum) lewat++;
    }
    // Kolom jadwal yang terbaca sebagai scan membuat semua orang tampak hadir tepat waktu, juga yang tidak masuk.
    const datang = ketukan.filter((x) => x.harian && x.arah === "masuk");
    if (new Set(datang.map((x) => x.pin)).size >= 10 && new Set(datang.map((x) => x.jam)).size === 1) return `Jam masuk semua orang sama persis, ${datang[0].jam.replace(":", ".")}. Kolom itu tampaknya jadwal, bukan jam absen. Pilih laporan yang memuat jam scan masuk dan scan pulang.`;
    return ketukan.length ? { ketukan, lewat, orang: [...orang.values()], alasan: [...alasan].sort((a, b) => b[1] - a[1]) } : ktp ? "Nomor orangnya berisi nomor KTP, jadi tidak dibaca. Pakai laporan yang memuat nomor orang di mesin (PIN, No. ID, atau AC-No)." : "Tidak ada jam absen yang terbaca di laporan ini.";
}
export function bacaBukuMesin(isiBerkas: Buffer): ReturnType<typeof bacaMesin> {
    let wb: XLSX.WorkBook;
    // raw: tulisan di CSV dibaca apa adanya. Tanpa itu, 03/12 dibaca pustakanya sebagai 12 Maret.
    try { wb = XLSX.read(isiBerkas, { type: "buffer", raw: true, cellDates: false, sheetRows: 60_000 }); } catch { return "Berkas ini tidak bisa dibuka. Pakai Excel atau CSV dari mesin absensi."; }
    let sebab = "Berkas ini kosong.";
    for (const n of wb.SheetNames) { const h = bacaMesin(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null })); if (typeof h !== "string") return h; sebab = h; }
    return sebab;
}
type Jadwal = (t: string) => ReturnType<typeof jamHari>;
const SEJAM = 3_600_000, wita = (t: string, jam: string) => new Date(`${t}T${jam}:00+08:00`), tanggalWita = (d: Date) => new Date(+d + 8 * SEJAM).toISOString().slice(0, 10);
type Hari = { masuk?: Date; pulang?: Date; bebas: Date[] };
/** Laporan harian ada dua macam. Yang mengikuti shift menaruh pulang keesokan pagi di baris hari kerjanya. Yang memotong hari pukul 00.00 menaruh jam pertama dan terakhir tanggal itu, sehingga untuk shift malam kolom masuknya berisi pulang kemarin; laporan seperti itu dibaca sebagai ketukan tanpa keterangan. */
function bacaHarian(x: readonly Omit<Ketukan, "nama" | "pin">[], jadwal: Jadwal, simpan: (t: string) => Hari): Date[] {
    const per = new Map<string, { masuk?: string; pulang?: string }>();
    for (const k of x) { const v = per.get(k.tanggal) ?? {}; if (k.arah === "masuk") v.masuk ??= k.jam; else v.pulang = k.jam; per.set(k.tanggal, v); }
    const lengkap = [...per].flatMap(([t, v]) => (v.masuk && v.pulang ? [{ t, masuk: v.masuk, pulang: v.pulang }] : []));
    if (lengkap.every((v) => v.masuk <= v.pulang) && lengkap.some((v) => hariJadwal(wita(v.t, v.masuk), jadwal) !== hariJadwal(wita(v.t, v.pulang), jadwal))) return x.map((k) => wita(k.tanggal, k.jam));
    for (const [t, { masuk, pulang }] of per) {
        const v = simpan(t), cari = (jam: string) => [0, -1, 1].map((n) => wita(geser(t, n), jam)).find((d) => hariJadwal(d, jadwal) === t) ?? wita(t, jam);
        if (masuk && masuk !== pulang) v.masuk = cari(masuk);
        if (pulang && !masuk) v.pulang = cari(pulang); else if (pulang && v.masuk) { const d = wita(tanggalWita(v.masuk), pulang); v.pulang = d > v.masuk ? d : wita(geser(tanggalWita(v.masuk), 1), pulang); } else if (pulang) v.bebas.push(cari(pulang));
    }
    return [];
}
/** Tiap ketukan masuk ke hari kerjanya menurut jadwal. Yang tanpa keterangan: yang pertama hari itu masuk, yang terakhir pulang; bila semuanya dalam satu jam, dianggap satu ketukan dan dibaca menurut jam kerja terdekat. */
export function urutkanKetukan(x: readonly Omit<Ketukan, "nama" | "pin">[], jadwal: Jadwal): { tanggal: string; arah: "masuk" | "pulang"; pada: Date }[] {
    const per = new Map<string, Hari>(), ambil = (t: string) => { let v = per.get(t); if (!v) per.set(t, v = { bebas: [] }); return v; }, mulai = (t: string) => { const v = per.get(t); return v?.masuk ?? v?.bebas[0] ?? null; };
    const biasa = [...bacaHarian(x.filter((k) => k.harian), jadwal, ambil).map((pada) => ({ pada, arah: null })), ...x.filter((k) => !k.harian).map((k) => ({ pada: wita(k.tanggal, k.jam), arah: k.arah }))];
    for (const { pada, arah } of biasa.sort((a, b) => +a.pada - +b.pada)) {
        const hari = tanggalWita(pada), kemarin = mulai(geser(hari, -1));
        if (!arah) { ambil(hariKetukan(pada, kemarin, jadwal)).bebas.push(pada); continue; }
        const v = ambil(tanggalKerja(arah, pada, { kemarin, hariIni: mulai(hari) !== null }, jadwal));
        if (arah === "masuk") v.masuk ??= pada; else v.pulang = pada;
    }
    const terpakai = new Set<number>();
    return [...per].flatMap(([tanggal, v]) => {
        const awal = v.bebas[0], akhir = v.bebas[v.bebas.length - 1]; let { masuk, pulang } = v;
        // Yang lupa menempel jari pagi hari dan hanya menempel pukul 17.05 sudah pulang, bukan terlambat sembilan jam.
        if (awal && !masuk && !pulang) { if (+akhir - +awal > SEJAM) { masuk = awal; pulang = akhir; } else if (arahTunggal(tanggal, awal, jadwal) === "masuk") masuk = awal; else pulang = akhir; }
        else if (awal && masuk && !pulang && +akhir - +masuk > SEJAM) pulang = akhir;
        else if (awal && pulang && !masuk && +pulang - +awal > SEJAM) masuk = awal;
        // Satu ketukan hanya dipakai sekali.
        return ([["masuk", masuk], ["pulang", pulang]] as const).flatMap(([arah, pada]) => { if (!pada || terpakai.has(+pada)) return []; terpakai.add(+pada); return [{ tanggal, arah, pada }]; });
    });
}
