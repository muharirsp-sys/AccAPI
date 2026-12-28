/*
 * Tujuan: Dokumen untuk pihak luar lewat tautan (owner Q743) dan persetujuan yang tercatat (Q801). Penerima perlu tautan DAN kode 6 angkanya; keduanya hanya terlihat sekali saat dibuat, yang tersimpan hanya sidiknya.
 *   Tautan menutup sendiri saat waktunya habis, dicabut, kodenya salah 5 kali, atau dokumennya diganti, diakhiri, atau dirahasiakan. Setiap pembukaan, unduhan, kode salah, dan persetujuan tercatat.
 * Caller: app/api/dokumen (petugas), app/api/berbagi (penerima, tanpa akun). Uji: ../pemasok/pemasok-pg.test.ts. Dependensi: ./aturan, ./db (muatDokumen, catatVersi), lib/umum/dasar (kunci), lib/hr/dasar.
 * Main Functions: bagikanDokumen, cabutTautan, setujuiAkun, isiLuar, bukaTautan, halamanTautan, berkasTautan, setujuTautan. Side Effects: tulis dokumen_tautan, dokumen_tautan_halaman, dokumen_tautan_catat, dokumen_setuju, umum_jejak.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { dokumen, dokumenBerkas, dokumenSetuju, dokumenTautan, dokumenTautanCatat, dokumenTautanHalaman } from "@/db/schema";
import { samaRahasia } from "@/lib/api-security";
import { db } from "@/lib/db";
import { id as idSah, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, SUDAH_ADA, TIADA, baris, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import { kunci } from "@/lib/umum/dasar";
import { tanggalWita } from "@/lib/tampil";
import { BATAS_TAUTAN, LAMA_TAUTAN, PERNYATAAN, bisaDitampilkan, keadaanTautan, tolakBagikan, type KeadaanTautan } from "./aturan";
import { catatVersi, muatDokumen, sebutDokumen, type AktorDokumen } from "./db";

/** Dari mana permintaannya datang; hanya untuk dicatat. */
export type Asal = { alamat: string; perangkat: string };
export const asal = (req: Request): Asal => ({ alamat: (req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "").slice(0, 60), perangkat: teks(req.headers.get("user-agent"), 200) });
const sidik = (t: string) => createHash("sha256").update(t).digest("hex"), sidikKode = (token: string, kode: string) => sidik(`${token}:${kode}`);
/** Menggambar halaman PDF atau foto, bertanda nama penerimanya. */
export type Gambar = (berkas: { nama: string; tipe: string; isi: Buffer }, cap: string) => Promise<Buffer[] | Tolak>;

export async function bagikanDokumen(v: Isian, a: AktorDokumen, gambar: Gambar): Promise<object | Tolak> {
    const id = idSah(v.id), dokumenId = idSah(v.dokumenId), penerima = teks(v.penerima, 120), kontak = teks(v.kontak, 120), hari = v.hari as number, unduh = v.unduh === true, minta = v.minta === true;
    if (!id || !dokumenId) return ASING;
    if (!penerima) return tolak(400, "Isi nama penerimanya.");
    if (!(LAMA_TAUTAN as readonly number[]).includes(hari)) return tolak(400, "Pilih berapa lama tautannya bisa dibuka.");
    const d = await muatDokumen(db, dokumenId, a), salah = d ? tolakBagikan(d) : null;
    if (!d) return TIADA;
    if (salah) return tolak(409, salah);
    const [f] = await db.select().from(dokumenBerkas).where(eq(dokumenBerkas.id, d.berkasId!)), tampil = bisaDitampilkan(f.tipe);
    if (!tampil && !unduh) return tolak(400, "Word dan Excel tidak bisa ditampilkan. Izinkan diunduh, atau lampirkan PDF-nya.");
    // Halamannya digambar di luar transaksi, supaya antrean tulisnya tidak menunggu.
    const halaman = tampil ? await gambar(f, `Untuk ${penerima}`) : [];
    if ("galat" in halaman) return halaman;
    return jalankan(async (tx) => {
        await kunci(tx);
        if ((await tx.select({ id: dokumenTautan.id }).from(dokumenTautan).where(eq(dokumenTautan.id, id))).length) return SUDAH_ADA;
        const kini = await muatDokumen(tx, dokumenId, a), berubah = kini ? tolakBagikan(kini) : "Dokumennya tidak ditemukan.";
        if (berubah) return tolak(409, berubah);
        const pada = new Date(), sampai = new Date(pada.getTime() + hari * 86_400_000), token = randomBytes(32).toString("base64url"), kode = String(randomInt(1_000_000)).padStart(6, "0");
        await tx.insert(dokumenTautan).values({ id, dokumenId, sidik: sidik(token), kodeSidik: sidikKode(token, kode), penerima, kontak, unduh, minta, sampai, halaman: halaman.length, olehId: a.id, olehNama: a.nama, pada });
        if (halaman.length) await tx.insert(dokumenTautanHalaman).values(halaman.map((isi, i) => ({ tautanId: id, urut: i + 1, isi })));
        await tx.execute(sql`DELETE FROM dokumen_tautan_halaman h USING dokumen_tautan t WHERE t.id = h.tautan_id AND t.sampai < now()`);
        await catatVersi(tx, d, `${sebutDokumen(d)} dibagikan ke ${penerima} sampai ${tanggalWita(sampai)}${unduh ? ", boleh diunduh" : ""}${minta ? ", diminta menyetujui" : ""}`, a);
        return { id, token, kodeBuka: kode, sampai: sampai.toISOString() };
    });
}
export async function cabutTautan(v: Isian, a: AktorDokumen): Promise<object | Tolak> {
    const id = idSah(v.id), ket = teks(v.ket, 300);
    if (!id) return ASING;
    if (!ket) return tolak(400, "Tulis alasan mencabutnya.");
    return jalankan(async (tx) => {
        await kunci(tx);
        const [t] = await tx.select().from(dokumenTautan).where(eq(dokumenTautan.id, id)), d = t ? await muatDokumen(tx, t.dokumenId, a) : null;
        if (!t || !d) return TIADA;
        if (t.cabutPada) return { id };
        await tx.update(dokumenTautan).set({ cabutNama: a.nama, cabutPada: new Date(), cabutKet: ket }).where(eq(dokumenTautan.id, id));
        await tx.delete(dokumenTautanHalaman).where(eq(dokumenTautanHalaman.tautanId, id));
        await catatVersi(tx, d, `Tautan untuk ${t.penerima} dicabut. ${ket}`, a);
        return { id };
    });
}
/** Menyetujui dengan akun sendiri. Sandinya diperiksa lagi, supaya layar yang ditinggal terbuka tidak bisa dipakai orang lain. */
export async function setujuiAkun(v: Isian, a: AktorDokumen, s: Asal, sandi: (sandi: string) => Promise<Tolak | null>): Promise<object | Tolak> {
    const dokumenId = idSah(v.dokumenId), jabatan = teks(v.jabatan, 80);
    if (!dokumenId) return ASING;
    if (typeof v.sandi !== "string" || !v.sandi || v.sandi.length > 200) return tolak(400, "Isi sandi akun Anda.");
    const d = await muatDokumen(db, dokumenId, a);
    if (!d) return TIADA;
    if (!["berlaku", "diterima"].includes(d.status) || !d.berkasId) return tolak(409, d.berkasId ? "Dokumen ini tidak berlaku lagi." : "Berkasnya belum dilampirkan.");
    const salah = await sandi(v.sandi);
    if (salah) return salah;
    return jalankan(async (tx) => {
        await kunci(tx);
        const kini = await muatDokumen(tx, dokumenId, a);
        // Berkas yang diganti sesudah layarnya dibuka belum dilihat orangnya.
        if (!kini || kini.berkasId !== idSah(v.berkasId) || !["berlaku", "diterima"].includes(kini.status)) return tolak(409, "Berkasnya baru saja diganti atau tidak berlaku lagi. Muat ulang layar, lalu baca lagi.");
        const [f] = await tx.select({ sidik: dokumenBerkas.sidik }).from(dokumenBerkas).where(eq(dokumenBerkas.id, kini.berkasId!)), [ada] = await tx.select({ sidik: dokumenSetuju.sidik }).from(dokumenSetuju).where(and(eq(dokumenSetuju.dokumenId, dokumenId), eq(dokumenSetuju.userId, a.id)));
        if (ada) return ada.sidik === f.sidik ? { id: dokumenId } : tolak(409, "Anda sudah menyetujui berkas sebelumnya di versi ini. Minta petugas mencatat versi baru.");
        await tx.insert(dokumenSetuju).values({ id: crypto.randomUUID(), dokumenId, sidik: f.sidik, userId: a.id, nama: a.nama, jabatan, pernyataan: PERNYATAAN, ...s, pada: new Date() });
        await catatVersi(tx, kini, `${sebutDokumen(kini)} disetujui dengan sandi akun`, a);
        return { id: dokumenId };
    });
}

// ---------------------------------------------------------------- yang dilihat petugas
const jam = (k: ReturnType<typeof sql>) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
export type BarisTautan = { id: string; penerima: string; kontak: string; unduh: boolean; minta: boolean; sampai: string; oleh: string; pada: string; cabut: string | null; cabutKet: string; salah: number; dibuka: number; diunduh: number; terakhir: string | null; keadaan: KeadaanTautan };
export type BarisSetuju = { id: string; dokumenId: string; nama: string; jabatan: string; pada: string; luar: boolean; /** Persetujuan akun yang sedang membuka. */ saya: boolean; penerima: string | null; /** Berkas yang disetujuinya masih berkas versi itu sekarang. */ cocok: boolean };
/** Tautan hanya untuk yang membagikan, mengurus, atau mengesahkan; persetujuannya untuk semua yang boleh membuka dokumennya. */
export async function isiLuar(d: { id: string }, a: AktorDokumen, kini = new Date()): Promise<{ tautan: BarisTautan[] | null; setuju: BarisSetuju[] }> {
    const [tautan, setuju] = await Promise.all([
        a.hak.bagikan || a.hak.kelola || a.hak.sahkan ? baris<Omit<BarisTautan, "keadaan"> & { status: Parameters<typeof keadaanTautan>[1]["status"]; rahasia: boolean }>(sql`SELECT t.id, t.penerima, t.kontak, t.unduh, t.minta, ${jam(sql`t.sampai`)} AS sampai, t.oleh_nama AS oleh, ${jam(sql`t.pada`)} AS pada, ${jam(sql`t.cabut_pada`)} AS cabut, t.cabut_ket AS "cabutKet", t.salah, d.status, d.rahasia,
            count(c.id) FILTER (WHERE c.jenis = 'buka')::int AS dibuka, count(c.id) FILTER (WHERE c.jenis = 'unduh')::int AS diunduh, ${jam(sql`max(c.pada) FILTER (WHERE c.jenis = 'buka')`)} AS terakhir
            FROM dokumen_tautan t JOIN dokumen d ON d.id = t.dokumen_id LEFT JOIN dokumen_tautan_catat c ON c.tautan_id = t.id WHERE t.dokumen_id = ${d.id}::uuid GROUP BY t.id, d.id ORDER BY t.pada DESC LIMIT 200`) : null,
        baris<BarisSetuju>(sql`SELECT s.id, s.dokumen_id AS "dokumenId", s.nama, s.jabatan, ${jam(sql`s.pada`)} AS pada, s.tautan_id IS NOT NULL AS luar, coalesce(s.user_id = ${a.id}, false) AS saya, t.penerima, s.sidik = coalesce(b.sidik, '') AS cocok FROM dokumen_setuju s JOIN dokumen d ON d.id = s.dokumen_id LEFT JOIN dokumen_berkas b ON b.id = d.berkas_id LEFT JOIN dokumen_tautan t ON t.id = s.tautan_id WHERE s.dokumen_id = ${d.id}::uuid ORDER BY s.pada LIMIT 200`),
    ]);
    return { setuju, tautan: tautan && tautan.map(({ status, rahasia, ...t }) => ({ ...t, keadaan: keadaanTautan({ sampai: new Date(t.sampai), cabutPada: t.cabut ? new Date(t.cabut) : null, salah: t.salah }, { status, rahasia }, kini) })) };
}

// ---------------------------------------------------------------- yang dibuka penerima, tanpa akun
const TUTUP = tolak(410, "Tautan ini tidak bisa dibuka lagi. Minta tautan baru kepada pengirimnya."), TIDAK_ADA = tolak(404, "Tautannya tidak dikenal. Salin lagi tautan lengkapnya dari pesan yang Anda terima.");
const catat = (tx: Tx, tautanId: string, jenis: "buka" | "unduh" | "salah" | "setuju", s: Asal) => tx.insert(dokumenTautanCatat).values({ id: crypto.randomUUID(), tautanId, jenis, ...s, pada: new Date() });
/** Setiap permintaan penerima lewat sini. Barisnya dikunci, jadi menebak kode bersamaan tetap berhenti di hitungan kelima. */
async function lewatKode<T extends object>(v: Isian, s: Asal, jalan: (tx: Tx, t: typeof dokumenTautan.$inferSelect, d: typeof dokumen.$inferSelect) => Promise<T | Tolak>): Promise<T | Tolak> {
    const token = typeof v.token === "string" && /^[A-Za-z0-9_-]{43}$/.test(v.token) ? v.token : "", kode = typeof v.kode === "string" && /^\d{6}$/.test(v.kode) ? v.kode : "";
    if (!token) return TIDAK_ADA;
    // Bukan `jalankan`: hitungan kode yang salah harus tetap tersimpan walau jawabannya penolakan.
    return db.transaction(async (tx) => {
        const [t] = await tx.select().from(dokumenTautan).where(eq(dokumenTautan.sidik, sidik(token))).for("update");
        if (!t) return TIDAK_ADA;
        const [d] = await tx.select().from(dokumen).where(eq(dokumen.id, t.dokumenId));
        if (keadaanTautan(t, d, new Date()) !== "aktif") return TUTUP;
        if (!kode) return tolak(400, "Masukkan 6 angka kode bukanya.");
        if (!samaRahasia(sidikKode(token, kode), t.kodeSidik)) {
            const sisa = BATAS_TAUTAN.salah - t.salah - 1;
            await tx.update(dokumenTautan).set({ salah: t.salah + 1 }).where(eq(dokumenTautan.id, t.id));
            await catat(tx, t.id, "salah", s);
            return tolak(403, sisa > 0 ? `Kodenya salah. Sisa ${sisa} kali mencoba.` : "Kodenya salah 5 kali, jadi tautan ini ditutup. Minta tautan baru kepada pengirimnya.");
        }
        if (t.salah) await tx.update(dokumenTautan).set({ salah: 0 }).where(eq(dokumenTautan.id, t.id));
        return jalan(tx, t, d);
    });
}
/** Yang dikirim ke penerima hanya yang tertulis di dokumennya sendiri: tanpa catatan, nilai, pemasok, dan nama petugas. */
export const bukaTautan = (v: Isian, s: Asal) => lewatKode(v, s, async (tx, t, d) => {
    const [f] = await tx.select({ nama: dokumenBerkas.nama, tipe: dokumenBerkas.tipe, ukuran: dokumenBerkas.ukuran }).from(dokumenBerkas).where(eq(dokumenBerkas.id, d.berkasId!)), [y] = await tx.select({ nama: dokumenSetuju.nama, jabatan: dokumenSetuju.jabatan, pada: dokumenSetuju.pada }).from(dokumenSetuju).where(eq(dokumenSetuju.tautanId, t.id));
    await catat(tx, t.id, "buka", s);
    return { judul: d.judul, nomor: d.nomorAsli || d.nomor, tanggal: d.tanggal, penerima: t.penerima, sampai: t.sampai.toISOString(), halaman: t.halaman, unduh: t.unduh ? f : null, minta: t.minta, setuju: y ? { ...y, pada: y.pada.toISOString() } : null };
});
export const halamanTautan = (v: Isian, s: Asal) => lewatKode(v, s, async (tx, t) => {
    // Halamannya bisa diminta langsung tanpa membuka dulu, jadi tiap jam dan tiap perangkat tetap tercatat (Q743).
    const c = dokumenTautanCatat, [sudah] = await tx.select({ id: c.id }).from(c).where(and(eq(c.tautanId, t.id), eq(c.jenis, "buka"), eq(c.alamat, s.alamat), eq(c.perangkat, s.perangkat), gt(c.pada, new Date(Date.now() - 3_600_000)))).limit(1);
    if (!sudah) await catat(tx, t.id, "buka", s);
    const [h] = await tx.select({ isi: dokumenTautanHalaman.isi }).from(dokumenTautanHalaman).where(and(eq(dokumenTautanHalaman.tautanId, t.id), eq(dokumenTautanHalaman.urut, Number.isInteger(v.n) ? v.n as number : 0))).orderBy(asc(dokumenTautanHalaman.urut));
    return h ? { berkas: { nama: "", tipe: "image/jpeg", isi: h.isi } } : tolak(404, "Halamannya tidak ditemukan.");
});
export const berkasTautan = (v: Isian, s: Asal) => lewatKode(v, s, async (tx, t, d) => {
    if (!t.unduh) return tolak(403, "Pengirimnya tidak mengizinkan berkas ini diunduh.");
    const [f] = await tx.select({ nama: dokumenBerkas.nama, tipe: dokumenBerkas.tipe, isi: dokumenBerkas.isi }).from(dokumenBerkas).where(eq(dokumenBerkas.id, d.berkasId!));
    await catat(tx, t.id, "unduh", s);
    return { berkas: f };
});
export const setujuTautan = (v: Isian, s: Asal) => lewatKode(v, s, async (tx, t, d) => {
    const nama = teks(v.nama, 120), jabatan = teks(v.jabatan, 80);
    if (!t.minta) return tolak(409, "Dokumen ini tidak meminta persetujuan Anda.");
    if (!nama || v.setuju !== true) return tolak(400, nama ? "Beri tanda bahwa Anda menyetujui isinya." : "Tulis nama lengkap Anda.");
    const [ada] = await tx.select({ nama: dokumenSetuju.nama }).from(dokumenSetuju).where(eq(dokumenSetuju.tautanId, t.id));
    if (ada) return ada.nama === nama ? { nama } : tolak(409, `Dokumen ini sudah disetujui atas nama ${ada.nama}.`);
    const [f] = await tx.select({ sidik: dokumenBerkas.sidik }).from(dokumenBerkas).where(eq(dokumenBerkas.id, d.berkasId!));
    await tx.insert(dokumenSetuju).values({ id: crypto.randomUUID(), dokumenId: d.id, sidik: f.sidik, tautanId: t.id, nama, jabatan, pernyataan: PERNYATAAN, ...s, pada: new Date() });
    await catat(tx, t.id, "setuju", s);
    await catatVersi(tx, d, `${sebutDokumen(d)} disetujui ${nama}${jabatan ? `, ${jabatan},` : ""} lewat tautan untuk ${t.penerima}`, { id: "tautan", nama: "Penerima tautan" });
    return { nama };
});
