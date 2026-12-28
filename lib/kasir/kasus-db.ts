/*
 * Tujuan: Daftar dan tindakan kasus selisih Kasir (P0.4 tahap 3C) untuk layar /kasus-kasir: Kasir melihat, Incaso dan Finance menindak kasus
 *   yang menjadi tanggung jawabnya (catatan tindak lanjut, selesaikan dengan alasan ≥ 15 huruf). OM/Admin (kasir.buka) boleh keduanya.
 * Caller: app/api/kasir/kasus/route.ts.
 * Dependensi: ./hari (DepsHari, GalatKasir), ./kasus, db/schema.
 * Main Functions: daftarKasus, tanggalKasusTerbuka, uraiTindakan, tindakKasus, bolehTindak.
 * Side Effects: SELECT kasir_kasus*, accurate_employee; INSERT kasir_kasus_event (append-only).
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { accurateEmployee, kasirKasus, kasirKasusEvent, kasirSetoran } from "@/db/schema";
import { bawaanHari, GalatKasir, PENJELASAN_MAKS, type DepsHari } from "./hari.ts";
import { riwayatKasus, type JenisKasus, type Pic } from "./kasus.ts";
import { ALASAN_BUKA_MIN } from "./rekonsiliasi.ts";

/** Kasus selesai yang ikut ditampilkan (terbaru dulu); kasus terbuka selalu tampil semua. */
export const SELESAI_MAKS = 200;

/** Penanggung jawab menindak kasusnya sendiri; pencatat setoran (kasir.catat) tidak menyelesaikan selisihnya sendiri. */
export const bolehTindak = (pic: Pic, izin: ReadonlySet<string>) => izin.has("kasir.buka") || izin.has(pic === "incaso" ? "pelunasan.kirim" : "finance.update");

/** Tanggal lama (< `sebelum`) yang masih punya kasus terbuka, terbaru dulu — dibaca ulang cron malam supaya posting mundur tetap menutup kasusnya. */
export async function tanggalKasusTerbuka(databaseId: string, sebelum: string, maks: number, deps: DepsHari = bawaanHari): Promise<string[]> {
    const r = await deps.db.execute(sql`SELECT DISTINCT k.tanggal::text AS tanggal FROM kasir_kasus k WHERE k.database_id = ${databaseId} AND k.tanggal < ${sebelum}::date
        AND k.jenis <> 'giro_ditolak' AND NOT EXISTS (SELECT 1 FROM kasir_kasus_event e WHERE e.kasus_id = k.id AND e.jenis <> 'catatan') ORDER BY 1 DESC LIMIT ${maks}`);
    return r.rows.map((x) => String(x.tanggal));
}

export async function daftarKasus(izin: ReadonlySet<string>, deps: DepsHari = bawaanHari) {
    const selesai = sql<boolean>`EXISTS (SELECT 1 FROM kasir_kasus_event e WHERE e.kasus_id = ${kasirKasus.id} AND e.jenis <> 'catatan')`;
    const { terbuka, tutup, event, nama, bukti } = await deps.db.transaction(async (tx) => {
        const terbuka = await tx.select().from(kasirKasus).where(sql`NOT ${selesai}`).orderBy(kasirKasus.id);
        const tutup = await tx.select().from(kasirKasus).where(selesai).orderBy(desc(kasirKasus.id)).limit(SELESAI_MAKS);
        const semua = [...terbuka, ...tutup];
        const event = await riwayatKasus(tx, semua.map((k) => Number(k.id)));
        const kode = [...new Set(semua.map((k) => k.orang).filter(Boolean))];
        const nama = kode.length ? await tx.select({ kode: accurateEmployee.number, nama: accurateEmployee.name }).from(accurateEmployee)
            .where(inArray(accurateEmployee.number, kode)) : [];
        // Bukti transfer revisi terakhir (Finance memeriksa bank/metode tanpa izin layar Kasir).
        const tgl = [...new Set(semua.map((k) => k.tanggal))];
        const bukti = tgl.length ? await tx.selectDistinctOn([kasirSetoran.tanggal, kasirSetoran.salesmanKode], { id: kasirSetoran.id, tanggal: kasirSetoran.tanggal,
            kode: kasirSetoran.salesmanKode, rincian: kasirSetoran.rincian }).from(kasirSetoran).where(inArray(kasirSetoran.tanggal, tgl))
            .orderBy(kasirSetoran.tanggal, kasirSetoran.salesmanKode, desc(kasirSetoran.revisi)) : [];
        return { terbuka, tutup, event, nama, bukti };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    const namaUser = await deps.nama([...new Set([...event.map((e) => e.oleh), ...[...terbuka, ...tutup].map((k) => k.dibuatOleh)].filter((x) => x !== "sistem"))])
        .catch(() => new Map<string, string>());
    const oleh = (id: string) => (id === "sistem" ? "Sistem" : namaUser.get(id) ?? "(akun tak dikenal)");
    const namaKode = new Map(nama.map((n) => [n.kode, n.nama]));
    return { ok: true as const, sekarang: deps.sekarang().toISOString(), selesaiMaks: SELESAI_MAKS, kasus: [...terbuka, ...tutup].map((k) => {
        const riwayat = event.filter((e) => Number(e.kasusId) === Number(k.id))
            .map((e) => ({ id: Number(e.id), jenis: e.jenis as "catatan" | "selesai" | "selesai_otomatis", alasan: e.alasan, oleh: oleh(e.oleh), pada: e.pada.toISOString() }));
        const b = k.jenis === "giro_ditolak" ? undefined : bukti.find((x) => x.tanggal === k.tanggal && x.kode === k.orang);
        return { id: Number(k.id), nomor: k.nomor, tanggal: k.tanggal, orang: k.orang, nama: namaKode.get(k.orang) ?? "", jenis: k.jenis as JenisKasus,
            nominal: k.nominal, pic: k.pic as Pic, rincian: k.rincian as Record<string, unknown>, dibuatPada: k.dibuatPada.toISOString(), dibuatOleh: oleh(k.dibuatOleh),
            selesai: riwayat.some((e) => e.jenis !== "catatan"), bolehTindak: bolehTindak(k.pic as Pic, izin), riwayat,
            bukti: ((b?.rincian ?? []) as { id: string; bank: string | null; transfer: string; bukti: string | null }[]).filter((x) => x.bukti)
                .map((x) => ({ url: `/api/kasir/bukti?id=${b!.id}&kejadian=${encodeURIComponent(x.id)}`, bank: x.bank, transfer: x.transfer })) };
    }) };
}
export type DaftarKasus = Awaited<ReturnType<typeof daftarKasus>>;

export function uraiTindakan(raw: unknown): { id: number; aksi: "catatan" | "selesai"; alasan: string } {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const salah = (field: string, pesan: string) => new GalatKasir(400, "INPUT_SALAH", pesan, { field });
    if (!Number.isSafeInteger(r.id) || (r.id as number) <= 0) throw salah("id", "Pilih kasus dulu.");
    if (r.aksi !== "catatan" && r.aksi !== "selesai") throw salah("aksi", "Tindakan tidak dikenal. Muat ulang halaman.");
    const alasan = typeof r.alasan === "string" ? r.alasan.trim() : "";
    const n = [...alasan].length;
    if (n < ALASAN_BUKA_MIN || n > PENJELASAN_MAKS) throw salah("alasan", `Isi penjelasan ${ALASAN_BUKA_MIN} sampai ${PENJELASAN_MAKS} karakter.`);
    return { id: r.id as number, aksi: r.aksi, alasan };
}

/** Satu INSERT. Kasus yang sudah selesai (juga otomatis, juga klik ganda) = 409 KASUS_SELESAI dari kunci baris + indeks unik. */
export async function tindakKasus(isian: ReturnType<typeof uraiTindakan>, oleh: string, izin: ReadonlySet<string>, deps: DepsHari = bawaanHari) {
    return deps.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kasir:kasus:${isian.id}`}, 0))`);
        const [k] = await tx.select().from(kasirKasus).where(eq(kasirKasus.id, isian.id)).limit(1);
        if (!k) throw new GalatKasir(404, "TIDAK_ADA", "Kasus tidak ditemukan.");
        if (!bolehTindak(k.pic as Pic, izin)) {
            throw new GalatKasir(403, "BUKAN_PENANGGUNG_JAWAB", `Kasus ini tanggung jawab ${k.pic === "incaso" ? "Admin Incaso" : "Finance"}. Akun Anda hanya bisa melihatnya.`);
        }
        const [akhir] = await tx.select({ id: kasirKasusEvent.id }).from(kasirKasusEvent)
            .where(and(eq(kasirKasusEvent.kasusId, isian.id), sql`${kasirKasusEvent.jenis} <> 'catatan'`)).limit(1);
        const sudah = () => new GalatKasir(409, "KASUS_SELESAI", `${k.nomor} sudah selesai. Muat ulang untuk melihat riwayatnya.`);
        if (akhir) throw sudah();
        const r = await tx.insert(kasirKasusEvent).values({ kasusId: isian.id, jenis: isian.aksi, alasan: isian.alasan, oleh, pada: deps.sekarang() })
            .onConflictDoNothing().returning({ id: kasirKasusEvent.id });
        if (!r.length) throw sudah();
        return { nomor: k.nomor };
    });
}
