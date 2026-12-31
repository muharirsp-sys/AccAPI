/*
 * Tujuan: Daftar giro (P0.4 tahap 4A, owner 22 Des 2026) dari database + penandaan disetor / cair / ditolak / batal. Giro ditolak membuat kasus
 *   bernomor untuk Admin Incaso berisi nota dan pelunasannya; penolakan yang dibatalkan menutup kasus itu. AccAPI tidak menulis ke Accurate:
 *   pelunasan giro ditolak dibatalkan Incaso sendiri di Accurate.
 * Caller: app/api/kasir/giro/route.ts, app/api/cron/kasir-pelunasan/route.ts (tanggalBacaGiro).
 * Dependensi: ./giro (murni), ./hari (DepsHari, GalatKasir), ./kejadian, ./kalender, ./kasus (nomorKasus), db/schema.
 * Main Functions: daftarGiro, uraiTandai, tandaiGiro, tanggalBacaGiro.
 * Side Effects: SELECT; tandaiGiro = INSERT giro_event, kasir_kasus, kasir_kasus_event (append-only). TANPA Accurate.
 */
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { accurateEmployee, aoControlDaily, giroEvent, kasirKasus, kasirKasusEvent, kasirPelunasan, kasirPelunasanFaktur, kasirSetoran, salesInvoiceCache } from "@/db/schema";
import { BANK_TRANSFER, instrumenTagih } from "../form-kontrol/nota.ts";
import { todayWita } from "../insentif-payment-date.ts";
import { AKSI_GIRO, aksiSah, bolehAksi, GIRO_BACA_MULAI, GIRO_TENGGANG, kunciRantaiBaru, rantaiBerlaku, statusGiro, susunGiro, type AksiGiro, type EventGiro, type IsiLembar, type Lembar,
    type PelunasanGiro, type SumberLapangan } from "./giro.ts";
import { bawaanHari, GalatKasir, PENJELASAN_MAKS, type DepsHari } from "./hari.ts";
import { ubahanKalender } from "./kalender.ts";
import { nomorKasus, PIC_KASUS } from "./kasus.ts";
import { bacaRincian } from "./kejadian.ts";
import { PESAN_SESI_SINKRON, tanggalSah } from "./pembaca.ts";
import { ALASAN_BUKA_MIN, keSen, senKeTeks } from "./rekonsiliasi.ts";

type Tx = Parameters<Parameters<DepsHari["db"]["transaction"]>[0]>[0];

async function muatLembar(tx: Tx, databaseId: string, hariIni: string): Promise<Lembar[]> {
    const p = databaseId ? await tx.select().from(kasirPelunasan).where(and(eq(kasirPelunasan.databaseId, databaseId), eq(kasirPelunasan.metode, "BANK_CHEQUE"),
        gte(kasirPelunasan.tanggal, GIRO_BACA_MULAI))).orderBy(asc(kasirPelunasan.pelunasanId)) : [];
    const f = databaseId ? await tx.select({ id: kasirPelunasanFaktur.pelunasanId, nomor: kasirPelunasanFaktur.nomorFaktur, fakturId: kasirPelunasanFaktur.fakturId,
        nilai: kasirPelunasanFaktur.invoicePayment, pelanggan: salesInvoiceCache.customerName }).from(kasirPelunasanFaktur)
        .innerJoin(kasirPelunasan, and(eq(kasirPelunasan.databaseId, kasirPelunasanFaktur.databaseId), eq(kasirPelunasan.pelunasanId, kasirPelunasanFaktur.pelunasanId)))
        .leftJoin(salesInvoiceCache, eq(salesInvoiceCache.id, kasirPelunasanFaktur.fakturId))
        .where(and(eq(kasirPelunasan.databaseId, databaseId), eq(kasirPelunasan.metode, "BANK_CHEQUE"), gte(kasirPelunasan.tanggal, GIRO_BACA_MULAI)))
        .orderBy(asc(kasirPelunasanFaktur.pelunasanId), asc(kasirPelunasanFaktur.fakturId)) : [];
    const st = await tx.selectDistinctOn([kasirSetoran.tanggal, kasirSetoran.salesmanKode]).from(kasirSetoran).where(gte(kasirSetoran.tanggal, GIRO_BACA_MULAI))
        .orderBy(kasirSetoran.tanggal, kasirSetoran.salesmanKode, desc(kasirSetoran.revisi));
    const ao = await tx.select({ kode: aoControlDaily.salesCode, toko: aoControlDaily.custCode, tanggal: aoControlDaily.date, nota: aoControlDaily.tagihNota,
        pembayaran: aoControlDaily.tagihPembayaran, nominal: aoControlDaily.tagihNominal, cara: aoControlDaily.tagihCara, nomor: aoControlDaily.tagihGiroNomor,
        tempo: aoControlDaily.tagihGiroJatuhTempo }).from(aoControlDaily).where(and(eq(aoControlDaily.tagihStatus, "tertagih"), gte(aoControlDaily.date, GIRO_BACA_MULAI),
        sql`(${aoControlDaily.tagihGiroNomor} IS NOT NULL OR ${aoControlDaily.tagihPembayaran} @> '[{"cara":"giro"}]'::jsonb)`))
        .orderBy(asc(aoControlDaily.date), asc(aoControlDaily.id));
    const ev = await tx.select().from(giroEvent).orderBy(asc(giroEvent.id));
    const ubahan = await ubahanKalender(tx, GIRO_BACA_MULAI, hariIni);

    const faktur = new Map<number, PelunasanGiro["faktur"]>();
    try {
        for (const x of f) {
            const xs = faktur.get(Number(x.id)) ?? [];
            xs.push({ nomor: x.nomor ?? `id ${x.fakturId}`, nilai: keSen(x.nilai), pelanggan: x.pelanggan });
            faktur.set(Number(x.id), xs);
        }
        const kasir: SumberLapangan[] = st.flatMap((s) => bacaRincian(s.rincian, { id: Number(s.id), tunai: keSen(s.tunai), transfer: keSen(s.transfer), giro: keSen(s.giro),
            bank: null, noFormKasir: s.noFormKasir, bukti: s.buktiTransfer, giroNomor: s.giroNomor, giroJatuhTempo: s.giroJatuhTempo, catatan: s.catatan, oleh: s.dicatatOleh,
            pada: s.dicatatPada }).filter((k) => k.giro > 0).map((k) => ({ orang: s.salesmanKode, tanggal: s.tanggal, nomor: k.giroNomor ?? "", jatuhTempo: k.giroJatuhTempo,
            nilai: k.giro, toko: null })));
        const sales: SumberLapangan[] = ao.flatMap((a) => {
            const giro = instrumenTagih(a.pembayaran, a.nota).filter((b) => b.cara === "giro");
            // Baris lama tanpa rincian: seluruh kunjungan dibayar satu giro.
            return (giro.length || a.cara !== "giro" ? giro : [{ cara: "giro" as const, nominal: a.nominal ?? 0, giroNomor: null, giroJatuhTempo: null }])
                .map((b) => ({ orang: a.kode, toko: a.toko, tanggal: a.tanggal, nomor: b.giroNomor ?? a.nomor ?? "", jatuhTempo: b.giroJatuhTempo ?? a.tempo,
                    nilai: Math.round(Number(b.nominal) * 100) }));
        });
        return susunGiro({ hariIni, ubahan, kasir: kasir.filter((k) => k.nomor.trim()), sales: sales.filter((s) => s.nomor.trim()),
            pelunasan: p.map((x) => ({ id: Number(x.pelunasanId), nomor: x.nomor, tanggal: x.tanggal, nilai: keSen(x.chequeAmount), chequeNo: x.chequeNo, chequeDate: x.chequeDate,
                faktur: faktur.get(Number(x.pelunasanId)) ?? [] })),
            event: ev.map((e) => ({ id: Number(e.id), kunci: e.kunci, jenis: e.jenis, tanggal: e.tanggal, bank: e.bank, alasan: e.alasan, oleh: e.oleh, pada: e.pada.toISOString(),
                lembar: e.lembar as IsiLembar })) });
    } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        throw new GalatKasir(422, "ANGKA_TIDAK_SAH", `Ada nominal giro yang salah di data tersimpan (${e.message}). Minta IT memeriksanya.`);
    }
}

export async function daftarGiro(izin: ReadonlySet<string>, deps: DepsHari = bawaanHari) {
    const databaseId = (await deps.databaseId()).trim();
    const hariIni = todayWita(deps.sekarang());
    const { lembar, kasus, belumDibaca, nama } = await deps.db.transaction(async (tx) => {
        const lembar = await muatLembar(tx, databaseId, hariIni);
        const kasus = await tx.select({ nomor: kasirKasus.nomor, rincian: kasirKasus.rincian }).from(kasirKasus).where(eq(kasirKasus.jenis, "giro_ditolak"));
        const n = await tx.execute(sql`SELECT count(*)::int AS n FROM kasir_pelunasan WHERE database_id = ${databaseId} AND metode = 'BANK_CHEQUE' AND cheque_date IS NULL
            AND tanggal >= ${GIRO_BACA_MULAI}::date`);
        const kode = [...new Set(lembar.flatMap((l) => [...l.kasir, ...l.sales].map((s) => s.orang)))];
        const nama = kode.length ? await tx.select({ kode: accurateEmployee.number, nama: accurateEmployee.name }).from(accurateEmployee).where(inArray(accurateEmployee.number, kode)) : [];
        return { lembar, kasus, belumDibaca: Number(n.rows[0]?.n ?? 0), nama };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    const namaUser = await deps.nama([...new Set(lembar.flatMap((l) => l.event.map((e) => e.oleh)))]).catch(() => new Map<string, string>());
    const namaKode = new Map(nama.map((n) => [n.kode, n.nama]));
    const lapangan = (s: SumberLapangan) => ({ ...s, nama: namaKode.get(s.orang) ?? "", nilai: senKeTeks(s.nilai) });
    return { ok: true as const, hariIni, tenggang: GIRO_TENGGANG, bank: BANK_TRANSFER, sesiSinkron: Boolean(databaseId),
        /** Pelunasan giro yang nomor ceknya belum terbaca ulang (hanya sesudah pemasangan pertama). */
        belumDibaca,
        lembar: lembar.map((l) => {
            const akhir = statusGiro(rantaiBerlaku(l.event)).akhir;
            return { ...l, nominal: l.nominal === null ? null : senKeTeks(l.nominal), kasir: l.kasir.map(lapangan), sales: l.sales.map(lapangan),
                pelunasan: l.pelunasan.map((p) => ({ ...p, nilai: senKeTeks(p.nilai), faktur: p.faktur.map((x) => ({ ...x, nilai: senKeTeks(x.nilai) })) })),
                dasar: l.event.at(-1)?.id ?? 0, aksi: aksiSah(l.status).filter((a) => bolehAksi(a, l.status, izin)),
                kasus: l.status === "ditolak" ? kasus.find((k) => (k.rincian as { eventId?: number }).eventId === akhir?.id)?.nomor ?? null : null,
                event: l.event.map((e) => ({ ...e, oleh: namaUser.get(e.oleh) ?? "(akun tak dikenal)" })) };
        }) };
}
export type DaftarGiro = Awaited<ReturnType<typeof daftarGiro>>;

export interface IsianGiro { kunci: string; aksi: AksiGiro; tanggal: string; bank: string | null; alasan: string | null; dasar: number }

export function uraiTandai(raw: unknown, sekarang: Date): IsianGiro {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const salah = (field: string, pesan: string) => new GalatKasir(400, "INPUT_SALAH", pesan, { field });
    if (typeof r.kunci !== "string" || !r.kunci.trim() || r.kunci.length > 200) throw salah("kunci", "Pilih giro dulu.");
    if (!AKSI_GIRO.includes(r.aksi as AksiGiro)) throw salah("aksi", "Pilih langkahnya: disetor, cair, ditolak, atau batal.");
    const aksi = r.aksi as AksiGiro;
    if (!Number.isSafeInteger(r.dasar) || (r.dasar as number) < 0) throw salah("dasar", "Data di layar sudah lama. Muat ulang halaman lalu coba lagi.");
    const hariIni = todayWita(sekarang);
    const tanggal = aksi === "batal" ? hariIni : r.tanggal;
    if (typeof tanggal !== "string" || !tanggalSah(tanggal) || tanggal < GIRO_BACA_MULAI || tanggal > hariIni) {
        throw salah("tanggal", "Tanggal wajib diisi dan tidak boleh melewati hari ini.");
    }
    const bank = typeof r.bank === "string" ? r.bank : null;
    if (aksi === "disetor" && !BANK_TRANSFER.includes(bank ?? "")) throw salah("bank", `Pilih bank: ${BANK_TRANSFER.join(", ")}.`);
    const alasan = typeof r.alasan === "string" ? r.alasan.trim() : "";
    const n = [...alasan].length;
    if ((aksi === "ditolak" || aksi === "batal") && n < ALASAN_BUKA_MIN) throw salah("alasan", `Alasan minimal ${ALASAN_BUKA_MIN} karakter.`);
    if (n > PENJELASAN_MAKS) throw salah("alasan", `Alasan maksimal ${PENJELASAN_MAKS} karakter.`);
    return { kunci: r.kunci, aksi, tanggal, bank: aksi === "disetor" ? bank : null, alasan: alasan || null, dasar: r.dasar as number };
}

/**
 * Satu penandaan, di bawah kunci `kasir:giro` (semua penandaan bergiliran; kunci `kasir:kasus` diambil sesudahnya, jadi tanpa deadlock dengan Tutup).
 * `dasar` = event terakhir yang dilihat petugas: klik ganda atau petugas lain yang mendahului = 409, tidak pernah dua kejadian.
 */
export async function tandaiGiro(isian: IsianGiro, oleh: string, izin: ReadonlySet<string>, deps: DepsHari = bawaanHari) {
    const databaseId = (await deps.databaseId()).trim();
    if (!databaseId) throw new GalatKasir(503, "SESI_SINKRON", PESAN_SESI_SINKRON);
    const sekarang = deps.sekarang();
    return deps.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('kasir:giro', 0))`);
        const l = (await muatLembar(tx, databaseId, todayWita(sekarang))).find((x) => x.kunci === isian.kunci);
        if (!l) throw new GalatKasir(404, "TIDAK_ADA", "Giro tidak ditemukan atau nomornya berubah. Muat ulang daftar.");
        if ((l.event.at(-1)?.id ?? 0) !== isian.dasar) throw new GalatKasir(409, "STATUS_BERUBAH", "Status giro ini sudah berubah. Muat ulang dan periksa riwayatnya.");
        if (!aksiSah(l.status).includes(isian.aksi)) throw new GalatKasir(409, "AKSI_TIDAK_SAH", "Langkah ini tidak bisa dilakukan pada status giro sekarang.");
        if (!bolehAksi(isian.aksi, l.status, izin)) throw new GalatKasir(403, "TIDAK_DIIZINKAN", "Akun Anda tidak berhak menandai langkah ini.");
        const rantai = rantaiBerlaku(l.event);
        const akhir = statusGiro(rantai).akhir;
        // Penandaan berikutnya memakai kunci rantainya, bukan kunci lembar sekarang (nomornya bisa sudah dilipat): `batal` harus mengenai penolakannya.
        // Lembar yang belum pernah ditandai memakai kunci yang belum dipakai: kunci lama bisa milik penolakan lembar lain.
        const kunci = rantai[0]?.kunci ?? kunciRantaiBaru(l.kunci, new Set((await tx.selectDistinct({ kunci: giroEvent.kunci }).from(giroEvent)).map((e) => e.kunci)));
        if (isian.aksi !== "batal" && akhir && isian.tanggal < akhir.tanggal) {
            throw new GalatKasir(400, "INPUT_SALAH", `Tanggal tidak boleh sebelum giro disetor (${akhir.tanggal}).`, { field: "tanggal" });
        }
        const isi: IsiLembar = { kunci: l.kunci, nomor: l.nomor, nominal: l.nominal, jatuhTempo: l.jatuhTempo, jatuhTempoPasti: l.jatuhTempoPasti, pelunasan: l.pelunasan,
            kasir: l.kasir, sales: l.sales };
        const [e] = await tx.insert(giroEvent).values({ kunci, jenis: isian.aksi, tanggal: isian.tanggal, bank: isian.bank, alasan: isian.alasan, lembar: isi,
            oleh, pada: sekarang }).returning({ id: giroEvent.id });
        if (isian.aksi === "ditolak") return { kasus: await buatKasus(tx, l, kunci, isian, Number(e.id), databaseId, oleh, sekarang) };
        if (isian.aksi === "batal" && akhir?.jenis === "ditolak") await tutupKasus(tx, akhir, isian.alasan!, oleh, sekarang);
        return { kasus: null };
    }, { isolationLevel: "read committed" });
}

async function buatKasus(tx: Tx, l: Lembar, kunci: string, isian: IsianGiro, eventId: number, databaseId: string, oleh: string, sekarang: Date): Promise<string> {
    const orang = [...new Set([...l.sales, ...l.kasir].map((s) => s.orang))];
    const jumlah = (xs: { nilai: number }[]) => xs.reduce((a, x) => a + x.nilai, 0);
    // Nominal per lembar tak diketahui (beberapa giro dicatat sekaligus): pakai jumlah catatannya, ditandai di rincian.
    const nominal = l.nominal ?? (jumlah(l.pelunasan) || jumlah(l.kasir) || jumlah(l.sales));
    if (!nominal) throw new GalatKasir(422, "ANGKA_TIDAK_SAH", "Nilai giro ini nol, jadi kasusnya tidak bisa dibuat. Periksa catatan Sales, Kasir, dan pelunasannya.");
    const nomor = (await nomorKasus(tx, sekarang))(0);
    await tx.insert(kasirKasus).values({ nomor, tanggal: isian.tanggal, databaseId, orang: orang.length === 1 ? orang[0] : "", pelunasanId: null, jenis: "giro_ditolak",
        nominal: senKeTeks(nominal), pic: PIC_KASUS.giro_ditolak, dibuatOleh: oleh, dibuatPada: sekarang,
        rincian: { eventId, kunci, giro: l.nomor || l.kunci, jatuhTempo: l.jatuhTempo, nominalPasti: l.nominal !== null, penjelasan: isian.alasan,
            pelunasan: l.pelunasan.map((p) => ({ id: p.id, nomor: p.nomor, tanggal: p.tanggal, nilai: senKeTeks(p.nilai),
                faktur: p.faktur.map((f) => ({ ...f, nilai: senKeTeks(f.nilai) })) })) } });
    return nomor;
}

async function tutupKasus(tx: Tx, ditolak: EventGiro, alasan: string, oleh: string, sekarang: Date) {
    const k = await tx.select({ id: kasirKasus.id }).from(kasirKasus).where(and(eq(kasirKasus.jenis, "giro_ditolak"), sql`(${kasirKasus.rincian}->>'eventId')::bigint = ${ditolak.id}`));
    if (k.length) {
        // Sudah diselesaikan Incaso = indeks unik; yang lebih dulu menang.
        await tx.insert(kasirKasusEvent).values(k.map((x) => ({ kasusId: Number(x.id), jenis: "selesai_otomatis", alasan: `Penolakan giro dibatalkan: ${alasan}`, oleh, pada: sekarang })))
            .onConflictDoNothing();
    }
}

/**
 * Tanggal lama (< `sebelum`) yang ikut dibaca cron malam: pelunasan giro yang nomor ceknya belum pernah dibaca (sekali sesudah 0054), dan pelunasan
 * giro ditolak selama 90 hari sejak kasusnya dibuat, juga bila Incaso lebih dulu menyelesaikan kasusnya (supaya pembatalannya di Accurate
 * terlihat). Yang paling lama tidak dibaca didahulukan, jadi tanggal yang selalu gagal tidak menahan yang lain.
 */
export async function tanggalBacaGiro(databaseId: string, sebelum: string, maks: number, deps: DepsHari = bawaanHari): Promise<string[]> {
    const r = await deps.db.execute(sql`SELECT p.tanggal::text AS tanggal FROM kasir_pelunasan p
        LEFT JOIN kasir_pelunasan_baca b ON b.database_id = p.database_id AND b.tanggal = p.tanggal WHERE p.database_id = ${databaseId} AND p.metode = 'BANK_CHEQUE'
        AND p.tanggal < ${sebelum}::date AND ((p.cheque_date IS NULL AND p.tanggal >= ${GIRO_BACA_MULAI}::date) OR p.pelunasan_id IN (
            SELECT (x->>'id')::bigint FROM kasir_kasus k CROSS JOIN LATERAL jsonb_array_elements(k.rincian->'pelunasan') x WHERE k.jenis = 'giro_ditolak'
                AND k.database_id = ${databaseId} AND k.dibuat_pada > now() - interval '90 days'
                AND NOT EXISTS (SELECT 1 FROM kasir_kasus_event e WHERE e.kasus_id = k.id AND e.jenis = 'selesai_otomatis')))
        GROUP BY p.tanggal ORDER BY min(b.mulai_pada) NULLS FIRST, p.tanggal DESC LIMIT ${maks}`);
    return r.rows.map((x) => String(x.tanggal));
}
