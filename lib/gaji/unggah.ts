/*
 * Tujuan: Mengisi gaji banyak orang dari satu bentuk Excel (owner Q372, Q373): isian bulanan, nilai komponen per orang, atau hitungan perusahaan untuk dibandingkan. Kolomnya Nomor, Nama, lalu nama komponen; hitungan perusahaan ditambah kolom Yang diterima. Satu baris bermasalah menolak seluruh berkasnya, supaya tidak ada yang tersimpan setengah.
 * Caller: app/api/gaji, app/api/gaji/unduh. Uji: ./unggah.test.ts, ./gaji-pg.test.ts. Dependensi: xlsx, ./komponen, ./periode. Main Functions: uraiLembar, unggahGaji, formatGaji, bukuExcel. Side Effects: tulis hr.gaji_isian, gaji_nilai, gaji_banding, gaji_jejak bila `simpan`.
 */
import { sql } from "drizzle-orm";
import * as XLSX from "xlsx";
import { hrGajiBanding } from "@/db/schema";
import { id as idSah, tanggal, teks } from "@/lib/gudang/aturan";
import { TERKUNCI, aturanPada, type Cara, type StatusGaji } from "./aturan";
import { ASING, TIADA, baris, catatGaji, kunciGaji, muatPeriode, namaBulan, jalankan, tolak, type AktorGaji, type Isian, type Tolak } from "./dasar";
import { muatAturan, muatKomponen, muatNilai } from "./hitung";
import { sisipNilai } from "./komponen";
import { tulisIsian } from "./periode";

export const GUNA = { isian: "Isian bulan ini", nilai: "Nilai komponen per orang", banding: "Hitungan perusahaan" } as const;
export type Guna = keyof typeof GUNA;
/** Cara hitung yang nilainya bisa diisi sekaligus lewat Excel. Angsuran diisi satu per satu karena punya jumlah seluruhnya. */
const CARA_NILAI: readonly Cara[] = ["tetap", "hari", "telat", "lembur", "persen"];
export const KOLOM_TERIMA = "Yang diterima";
const rapi = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim(), huruf = (v: unknown) => rapi(v).toUpperCase(), namaSama = (a: string, b: string) => { const x = (t: string) => huruf(t).replace(/[^A-Z]/g, ""); return x(a) === x(b); };
/** "1.500.000" dan 1500000 sama; koma desimal boleh. Selain angka = NaN, kosong = null. */
export function angkaSel(v: unknown): number | null {
    if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
    const t = rapi(v).replace(/^Rp\s*/i, "");
    if (!t || t === "-") return null;
    return /^-?\d{1,3}(\.\d{3})*(,\d+)?$/.test(t) || /^-?\d+(,\d+)?$/.test(t) ? Number(t.replace(/\./g, "").replace(",", ".")) : NaN;
}
export type Lembar = { kolom: string[]; rows: { baris: number; nomor: string; nama: string; isi: Record<string, number> }[]; galat: string[] };
/** Judul dicari di 15 baris pertama. `boleh` = nama komponen yang diterima; kolom lain yang berisi ditolak dengan menyebut namanya. */
export function uraiLembar(rows: readonly (readonly unknown[])[], boleh: readonly string[]): Lembar | string {
    const kepala = rows.slice(0, 15).findIndex((r) => r.some((c) => huruf(c) === "NOMOR"));
    if (kepala < 0) return 'Kolom "Nomor" tidak ditemukan. Pakai formatnya dari tombol Unduh format.';
    const judul = rows[kepala].map(rapi), nomor = judul.findIndex((j) => huruf(j) === "NOMOR"), nama = judul.findIndex((j) => huruf(j) === "NAMA"), kenal = new Map(boleh.map((b) => [huruf(b), b])), galat: string[] = [], isi = rows.slice(kepala + 1).map((r, i) => ({ r, baris: kepala + 2 + i })).filter((x) => x.r.some((c) => rapi(c)));
    if (nama < 0) return 'Kolom "Nama" tidak ditemukan. Namanya dipakai memastikan barisnya milik orang yang benar.';
    const kolom = judul.map((j, i) => (i === nomor || i === nama || !j ? null : kenal.get(huruf(j)) ?? "")), asing = judul.filter((j, i) => kolom[i] === "" && isi.some((x) => rapi(x.r[i]))), dobel = kolom.filter((k, i) => k && kolom.indexOf(k) !== i);
    if (asing.length) galat.push(`Kolom ini bukan komponen yang bisa diisi di sini: ${asing.join(", ")}`);
    if (dobel.length) galat.push(`Kolom ini ada dua: ${dobel.join(", ")}`);
    if (!kolom.some(Boolean)) galat.push("Tidak ada kolom komponen yang dikenal");
    const sudah = new Set<string>(), hasil: Lembar["rows"] = [];
    for (const { r, baris: b } of isi) {
        const no = rapi(r[nomor]), x: Record<string, number> = {};
        if (!no) { if (rapi(r[nama])) galat.push(`Baris ${b}: ${rapi(r[nama])} tanpa nomor karyawan`); continue; }
        if (sudah.has(huruf(no))) { galat.push(`Baris ${b}: nomor ${no} sudah ada di atasnya`); continue; }
        sudah.add(huruf(no));
        kolom.forEach((k, i) => { if (!k) return; const n = angkaSel(r[i]); if (n === null) return; if (!(n >= 0 && n <= 1e12)) galat.push(`Baris ${b}: ${k} "${rapi(r[i])}" bukan angka yang benar`); else x[k] = n; });
        hasil.push({ baris: b, nomor: no, nama: rapi(r[nama]), isi: x });
    }
    if (!hasil.length) galat.push("Tidak ada baris yang berisi");
    return { kolom: [...new Set(kolom.filter((k): k is string => Boolean(k)))], rows: hasil, galat };
}

const komponenUntuk = async (guna: Guna, t: string) => { const [k, v] = await Promise.all([muatKomponen(), muatAturan()]); return k.flatMap((x) => { const a = aturanPada(v, x.id, t); return a && !a.aturan.berhenti && (guna === "banding" || (guna === "isian" ? a.cara === "isian" : CARA_NILAI.includes(a.cara))) ? [{ ...x, cara: a.cara }] : []; }); };
export async function unggahGaji(v: Isian, isiBerkas: { nama: string; isi: Buffer } | null, a: AktorGaji, hariIni: string): Promise<object | Tolak> {
    const guna = teks(v.guna, 10) as Guna, periodeId = v.periodeId ? idSah(v.periodeId) : null, mulai = tanggal(v.mulai), alasan = teks(v.alasan, 300), simpan = v.simpan === true;
    if (!Object.hasOwn(GUNA, guna) || periodeId === "" || (guna !== "nilai" && !periodeId)) return ASING;
    if (!isiBerkas) return tolak(400, "Pilih berkas Excel-nya.");
    if (guna === "nilai" && simpan && (!mulai || !alasan)) return tolak(400, mulai ? "Tulis alasan atau dasar nilainya." : "Isi mulai berlakunya.");
    let lembar: unknown[][];
    try { const wb = XLSX.read(isiBerkas.isi, { type: "buffer", sheetRows: 5_000 }), ws = wb.Sheets[wb.SheetNames[0]]; lembar = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" }) as unknown[][] : []; } catch { return tolak(400, "Berkasnya tidak terbaca. Simpan ulang sebagai Excel (.xlsx)."); }
    const p = periodeId ? await muatPeriode(periodeId) : null;
    if (periodeId && !p) return TIADA;
    const t = p?.absenSampai ?? (mulai || hariIni), komponen = await komponenUntuk(guna, t), u = uraiLembar(lembar, [...komponen.map((k) => k.nama), ...(guna === "banding" ? [KOLOM_TERIMA] : [])]);
    if (typeof u === "string") return tolak(400, u);
    const K = new Map(komponen.map((k) => [k.nama, k])), galat = [...u.galat];
    if (guna === "banding" && !u.kolom.includes(KOLOM_TERIMA)) galat.push(`Kolom "${KOLOM_TERIMA}" harus ada`);
    return jalankan(async (tx) => {
        await kunciGaji(tx);
        const usul = new Set(guna === "nilai" ? (await baris<{ k: string }>(sql`SELECT komponen_id || '|' || lingkup_id AS k FROM hr.gaji_nilai WHERE status = 'usul' AND lingkup = 'orang'`, tx)).map((r) => r.k) : []), orang = new Map((await baris<{ id: string; nomor: string; nama: string; userId: string | null; status: StatusGaji | null }>(sql`SELECT k.id, k.nomor, k.nama, k.user_id AS "userId", o.status FROM hr.karyawan k LEFT JOIN hr.gaji_orang o ON o.karyawan_id = k.id AND o.periode_id = ${periodeId}::uuid WHERE k.digabung_ke IS NULL`, tx)).map((o) => [huruf(o.nomor), o])), siap: { id: string; nama: string; isi: Record<string, number> }[] = [];
        for (const r of u.rows) {
            const o = orang.get(huruf(r.nomor));
            if (!o) galat.push(`Baris ${r.baris}: nomor ${r.nomor} tidak ada di data karyawan`);
            else if (!namaSama(o.nama, r.nama)) galat.push(`Baris ${r.baris}: nomor ${r.nomor} milik ${o.nama}, bukan ${r.nama || "yang namanya kosong"}`);
            else if (guna !== "banding" && o.userId === a.id && Object.keys(r.isi).length) galat.push(`Baris ${r.baris}: penghasilan Anda sendiri diisi orang lain, jadi keluarkan barisnya`);
            else if (guna === "isian" && o.status && TERKUNCI.includes(o.status) && Object.keys(r.isi).length) galat.push(`Baris ${r.baris}: gaji ${o.nama} sudah disahkan`);
            else if (guna === "banding" && r.isi[KOLOM_TERIMA] === undefined) galat.push(`Baris ${r.baris}: ${KOLOM_TERIMA} ${o.nama} kosong`);
            else {
                const pecahan = Object.entries(r.isi).find(([k, n]) => !Number.isInteger(n) && K.get(k)?.cara !== "persen"), lebih = guna === "nilai" ? Object.entries(r.isi).find(([k, n]) => K.get(k)?.cara === "persen" && n > 100) : undefined, tunggu = Object.keys(r.isi).find((k) => usul.has(`${K.get(k)?.id}|${o.id}`));
                if (guna !== "banding" && pecahan) galat.push(`Baris ${r.baris}: ${pecahan[0]} harus angka bulat`); else if (lebih) galat.push(`Baris ${r.baris}: ${lebih[0]} paling besar 100 persen`); else if (tunggu) galat.push(`Baris ${r.baris}: usulan ${tunggu} untuk ${o.nama} sebelumnya belum diputuskan`); else siap.push({ id: o.id, nama: o.nama, isi: r.isi });
            }
        }
        const jumlah = u.kolom.map((nama) => ({ nama, orang: siap.filter((s) => s.isi[nama] !== undefined).length, jumlah: siap.reduce((s, x) => s + (x.isi[nama] ?? 0), 0), persen: guna === "nilai" && K.get(nama)?.cara === "persen" })), ringkas = { orang: siap.length, jumlah, salah: galat.slice(0, 50), salahLain: Math.max(0, galat.length - 50) };
        if (!simpan) return { ...ringkas, tersimpan: 0 };
        if (galat.length) return tolak(400, `${galat.length} baris atau kolom belum benar, jadi belum ada yang disimpan. Yang pertama: ${galat[0]}.`);
        let tersimpan = 0;
        if (guna === "isian") for (const s of siap) for (const [nama, nilai] of Object.entries(s.isi)) { await tulisIsian(tx, { periodeId: p!.id, karyawanId: s.id, komponenId: K.get(nama)!.id, nama, nilai }, a); tersimpan++; }
        else if (guna === "nilai") {
            const kini = (await muatNilai(mulai, tx)).filter((n) => n.lingkup === "orang" && (!n.selesai || n.selesai >= mulai));
            for (const s of siap) for (const [nama, nilai] of Object.entries(s.isi)) {
                const k = K.get(nama)!, lama = kini.filter((n) => n.komponenId === k.id && n.lingkupId === s.id).sort((x, y) => y.mulai.localeCompare(x.mulai) || y.urut - x.urut)[0];
                if (lama?.nilai === nilai) continue;
                await sisipNilai(tx, { id: crypto.randomUUID(), komponenId: k.id, lingkup: "orang", lingkupId: s.id, nilai, pokok: null, mulai, selesai: null, alasan }, nama, s.nama, a); tersimpan++;
            }
        } else for (const s of siap) {
            const { [KOLOM_TERIMA]: total, ...isi } = s.isi, set = { isi: Object.fromEntries(Object.entries(isi).map(([k, n]) => [k, Math.round(n)])), total: Math.round(total), berkas: teks(isiBerkas.nama, 120) || "berkas", olehNama: a.nama, pada: new Date() };
            await tx.insert(hrGajiBanding).values({ periodeId: p!.id, karyawanId: s.id, ...set }).onConflictDoUpdate({ target: [hrGajiBanding.periodeId, hrGajiBanding.karyawanId], set }); tersimpan++;
        }
        await catatGaji(tx, a, "unggah", `Mengunggah ${GUNA[guna].toLowerCase()}${p ? ` ${namaBulan(p.bulan)}` : ""}: ${siap.length} orang, ${tersimpan} isian`, { periodeId: p?.id, isi: { berkas: teks(isiBerkas.nama, 120), jumlah } });
        return { ...ringkas, tersimpan };
    });
}

type Sel = string | number | null;
export function bukuExcel(lembar: readonly { nama: string; atas?: string[]; kolom: string[]; rows: Sel[][] }[]): Buffer {
    const wb = XLSX.utils.book_new();
    for (const l of lembar) {
        const kepala: Sel[][] = l.atas?.length ? [...l.atas.map((x) => [x]), []] : [], ws = XLSX.utils.aoa_to_sheet([...kepala, l.kolom, ...l.rows]);
        ws["!cols"] = l.kolom.map((h, i) => ({ wch: Math.min(45, Math.max(h.length + 2, ...l.rows.slice(0, 200).map((r) => (typeof r[i] === "number" ? 16 : String(r[i] ?? "").length + 2)))) }));
        for (let b = kepala.length + 1; b <= kepala.length + l.rows.length; b++) l.kolom.forEach((_, i) => { const s = ws[XLSX.utils.encode_cell({ r: b, c: i })] as XLSX.CellObject | undefined; if (s?.t === "n") s.z = "#,##0.####"; });
        XLSX.utils.book_append_sheet(wb, ws, l.nama);
    }
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}
/** Format kosong berisi nomor dan nama yang bekerja sekarang, tanpa nominal. */
export async function formatGaji(guna: Guna, t: string): Promise<Buffer> {
    const [komponen, orang] = await Promise.all([komponenUntuk(guna, t), baris<{ nomor: string; nama: string }>(sql`SELECT k.nomor, k.nama FROM hr.karyawan k WHERE k.digabung_ke IS NULL AND (NOT EXISTS (SELECT 1 FROM hr.masa_kerja m WHERE m.karyawan_id = k.id AND m.batal_alasan = '') OR EXISTS (SELECT 1 FROM hr.masa_kerja m WHERE m.karyawan_id = k.id AND m.batal_alasan = '' AND (m.selesai IS NULL OR m.selesai >= ${t}::date - 62))) ORDER BY k.nama`)]);
    const kolom = ["Nomor", "Nama", ...komponen.map((k) => k.nama), ...(guna === "banding" ? [KOLOM_TERIMA] : [])];
    return bukuExcel([{ nama: "Gaji", kolom, rows: orang.map((o) => [o.nomor, o.nama, ...kolom.slice(2).map(() => null)]) }]);
}
