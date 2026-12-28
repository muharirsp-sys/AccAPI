/*
 * Tujuan: Aksi manusia atas baris antrean faktur — Buang, Antre ulang, dan mengantrekan SO yang
 *   pernah dibuang — beserta jejaknya.
 * Caller: app/api/invoice-outbox (POST), app/api/principal-order/queue, app/api/orders/[id]/invoice.
 *   Dipisah dari route agar diuji dengan Postgres evaluasi (route memakai next/headers).
 * Dependensi: invoice_outbox + invoice_outbox_event, lib/accurate-invoice-write (aturan status),
 *   lib/invoice-outbox-event, lib/invoice-search (pencarian faktur AM-029, disuntikkan).
 * Main Functions: aksiAntrean, antrekan, kunciBatch, selesaikanTidakPasti, cariTidakPasti, sekaliJalan, pencariFaktur, pencariPenekan, sesiCariSah.
 * Side Effects: UPDATE/DELETE/INSERT invoice_outbox + INSERT event dalam SATU transaksi per baris.
 *   Request ke Accurate HANYA lewat pencari yang disuntikkan (BACA SAJA, list.do/detail.do).
 *
 * Keputusan owner E2 (9 Okt 2026): `{s:false, d:[pesan]}` tetap Ditolak, TETAPI Antre ulang dan
 * mengantrekan SO yang pernah dibuang SELALU didahului pencarian faktur (charField1 = kunci):
 *   ketemu        -> baris ditandai TERPOSTING (id + nomor Accurate, event), TIDAK dikirim;
 *   tidak ketemu  -> boleh diantrekan (dicatat bersama hasil pencariannya);
 *   gagal/tak pasti -> aksi DITOLAK dengan pesan, tidak ada yang berubah.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { invoiceOutbox, principalOrderBatch, salesInvoiceCache } from "@/db/schema";
import { DISCARDABLE_STATES, discardable, resendable, type InvoicePayload, type OutboxState } from "@/lib/accurate-invoice-write";
import { catatEvent, menitSejakKirimTerakhir, pernahDibuang, waktuAntrePertama } from "@/lib/invoice-outbox-event";
import { cariFaktur, type HasilCari, type SesiCari } from "@/lib/invoice-search";
import { getAccurateSession } from "@/lib/accurate-session";
import { SAPU_SETELAH_MENIT, sapuSending } from "@/lib/invoice-sender";
import { isAllowedAccurateHost } from "@/lib/api-security";
import { nilaiPayload } from "@/lib/invoice-verify";

export type AksiJawaban = { status: number; body: Record<string, unknown> };

/** Pencari faktur untuk satu kunci antrean (disuntikkan: produksi = cariFaktur, uji = tiruan). */
export type Pencari = (q: { orderId: string; customerNo: string; queuedAt: Date }) => Promise<HasilCari>;

export function pencariFaktur(database: NodePgDatabase, session: SesiCari | null): Pencari {
    return (q) => cariFaktur({ db: database, key: q.orderId, customerNo: q.customerNo, queuedAt: q.queuedAt, session });
}

type SesiPenekan = { accessToken?: string | null; sessionHost?: string | null; sessionId?: string | null; databaseId?: string | number | null } | null;

/** Sesi penekan dipakai mencari hanya bila lengkap, host-nya Accurate, dan terbuka pada database faktur. */
export function sesiCariSah(sesi: SesiPenekan, targetDb: string): { session: SesiCari | null; catatan: string } {
    if (!sesi?.accessToken || !sesi.sessionHost || !sesi.sessionId || !isAllowedAccurateHost(sesi.sessionHost)) {
        return { session: null, catatan: "sesi Accurate Anda tidak lengkap. Masuk Accurate di halaman Sesi Accurate" };
    }
    if (!targetDb || String(sesi.databaseId ?? "") !== targetDb) {
        return { session: null, catatan: `sesi Accurate Anda terbuka pada database ${sesi.databaseId ?? "?"}, bukan database faktur ${targetDb || "(ACCURATE_INVOICE_DB_ID kosong)"}` };
    }
    return { session: { sessionHost: sesi.sessionHost, sessionId: sesi.sessionId, accessToken: sesi.accessToken }, catatan: "" };
}

/**
 * Pencari dengan sesi Accurate PENEKAN — hanya bila sesi itu terbuka pada database tujuan faktur
 * (`ACCURATE_INVOICE_DB_ID`); database lain = list.do akan mencari di pembukuan yang salah. Tanpa
 * sesi yang sah, pencari hanya punya cache: tidak ketemu di cache = gagal_cek berikut sebabnya.
 */
export async function pencariPenekan(database: NodePgDatabase, userId: string): Promise<{ targetDb: string; cari: Pencari }> {
    const targetDb = String(process.env.ACCURATE_INVOICE_DB_ID || "").trim();
    const sesi = userId ? await getAccurateSession(userId).catch(() => null) : null;
    const { session, catatan } = sesiCariSah(sesi, targetDb);
    const dasar = pencariFaktur(database, session);
    return {
        targetDb,
        cari: async (q) => {
            const hasil = await dasar(q);
            return hasil.hasil === "gagal_cek" && catatan ? { ...hasil, alasan: `${hasil.alasan}; ${catatan}` } : hasil;
        },
    };
}

const ringkasCari = (hasil: HasilCari) => hasil.hasil === "ketemu"
    ? { hasil: hasil.hasil, sumber: hasil.sumber, cocok: hasil.cocok, id: hasil.id, number: hasil.number, semua: hasil.semua }
    : hasil.hasil === "tidak_ketemu_dicek"
        ? { hasil: hasil.hasil, sumber: hasil.sumber, diperiksa: hasil.diperiksa, baris_list_do: hasil.barisListDo,
            calon_tanpa_kunci: hasil.calonTanpaKunci }
        : { hasil: hasil.hasil, alasan: hasil.alasan };

const pesanGagalCari = (alasan: string) =>
    `Pencarian faktur di Accurate tidak bisa memastikan (${alasan}). Tidak ada yang diubah. `
    + "Periksa manual di Accurate atau ulangi setelah sesi Accurate Anda aktif.";

const BERUBAH: AksiJawaban = { status: 409, body: { ok: false, error: "Status berubah sebelum tindakan dijalankan; muat ulang halaman" } };

export async function aksiAntrean(
    database: NodePgDatabase,
    // `cari` + `targetDb` wajib untuk `resend` (E2): tanpa pencari, antre ulang ditolak.
    input: { orderId: string; action: "resend" | "discard"; actor: string; reason: string; cari?: Pencari; targetDb?: string },
): Promise<AksiJawaban> {
    const { orderId, action, actor, reason } = input;
    const [row] = await database.select({ state: invoiceOutbox.state, customerNo: invoiceOutbox.customerNo, createdAt: invoiceOutbox.createdAt })
        .from(invoiceOutbox).where(eq(invoiceOutbox.orderId, orderId)).limit(1);
    if (!row) return { status: 404, body: { ok: false, error: "Baris antrean tidak ditemukan" } };

    const allowed = action === "discard" ? discardable(row.state as OutboxState) : resendable(row.state as OutboxState);
    if (!allowed) {
        const alasan = row.state === "unknown"
            ? "Statusnya TIDAK PASTI: Accurate tidak menjawab, jadi fakturnya mungkin sudah terbentuk di sana. "
              + "Selesaikan dulu lewat \"Selesaikan tidak pasti\" (pencarian faktur di Accurate); jangan pernah dikirim ulang dari sini."
            : action === "discard"
                ? `Status ${row.state} tidak boleh dibuang: fakturnya mungkin atau pasti sudah ada di Accurate.`
                : `Status ${row.state} tidak boleh dilepas ulang.`;
        return { status: 409, body: { ok: false, error: alasan } };
    }

    if (action === "discard") {
        // Yang DITOLAK (Accurate menjawab dan menolak) dan yang MASIH MENUNGGU (belum pernah
        // satu request pun terkirim) — keduanya dipastikan tidak punya faktur di Accurate.
        // `queued` ikut karena payload BEKU saat diantrekan: kalau aturan pembentuk payload
        // berubah (mis. salesman mulai ikut dikirim), satu-satunya cara memperbaruinya adalah
        // membuang barisnya lalu mengantrekan ulang dari batch.
        // BL-17: barisnya tetap DIHAPUS (PK bebas untuk antre ulang), salinannya masuk event `buang`.
        const removed = await database.transaction(async (tx) => {
            const rows = await tx.delete(invoiceOutbox)
                .where(and(eq(invoiceOutbox.orderId, orderId), inArray(invoiceOutbox.state, [...DISCARDABLE_STATES])))
                .returning();
            for (const gone of rows) {
                await catatEvent(tx, {
                    orderId, jenis: "buang", stateFrom: gone.state, stateTo: null, actor, reason,
                    detail: {
                        queued_at: gone.createdAt.toISOString(), queued_by: gone.queuedBy, attempts: gone.attempts,
                        last_error: gone.lastError, customer_no: gone.customerNo, order_date: String(gone.orderDate),
                        payload: gone.payload,
                    },
                });
            }
            return rows.length;
        });
        return removed ? { status: 200, body: { ok: true, orderId, action, state: null } } : BERUBAH;
    }

    // E2: antre ulang SELALU didahului pencarian faktur — "Ditolak" belum mutlak berarti tidak tersimpan.
    if (!input.cari || !input.targetDb) {
        return { status: 503, body: { ok: false, error: "Antre ulang butuh pencarian faktur di Accurate (database tujuan + sesi); tidak ada yang diubah." } };
    }
    const queuedAt = await waktuAntrePertama(database, orderId, row.createdAt) ?? row.createdAt;
    const hasil = await input.cari({ orderId, customerNo: row.customerNo, queuedAt });
    const pencarian = ringkasCari(hasil);
    if (hasil.hasil === "gagal_cek") {
        return { status: 409, body: { ok: false, error: pesanGagalCari(hasil.alasan), pencarian } };
    }
    if (hasil.hasil === "ketemu") {
        // Fakturnya SUDAH ada: tandai terposting, jangan pernah dikirim lagi.
        const done = await database.transaction(async (tx) => {
            const rows = await tx.update(invoiceOutbox)
                .set({ state: "posted", accurateDbId: input.targetDb, accurateId: hasil.id, accurateNumber: hasil.number, lastError: "", updatedAt: new Date() })
                .where(and(eq(invoiceOutbox.orderId, orderId), eq(invoiceOutbox.state, "rejected")))
                .returning({ orderId: invoiceOutbox.orderId });
            if (rows.length) {
                await catatEvent(tx, {
                    orderId, jenis: "posted", stateFrom: "rejected", stateTo: "posted", actor,
                    reason: `faktur ${hasil.number || hasil.id} ditemukan (${hasil.sumber}) sebelum antre ulang, tidak dikirim. ${reason}`.trim(),
                    detail: { pencarian, target_db: input.targetDb },
                });
            }
            return rows.length;
        });
        return done
            ? { status: 200, body: { ok: true, orderId, action, state: "posted", accurateId: hasil.id, number: hasil.number, pencarian,
                pesan: `Faktur ${hasil.number || hasil.id} sudah ada di Accurate. Ditandai terposting, tidak dikirim ulang.` } }
            : BERUBAH;
    }

    // Tidak ketemu setelah diperiksa: kembalikan ke `queued` supaya pengirim mengambilnya. Angkanya
    // TIDAK dihitung ulang: payload dibekukan saat diantrekan. Kalau yang salah adalah
    // angkanya, yang benar adalah `discard` lalu antrekan ulang dari batch yang diperbaiki.
    const updated = await database.transaction(async (tx) => {
        const rows = await tx.update(invoiceOutbox)
            .set({ state: "queued", updatedAt: new Date() })
            .where(and(eq(invoiceOutbox.orderId, orderId), eq(invoiceOutbox.state, "rejected")))
            .returning({ orderId: invoiceOutbox.orderId, attempts: invoiceOutbox.attempts });
        if (rows.length) {
            await catatEvent(tx, { orderId, jenis: "antre_ulang", stateFrom: "rejected", stateTo: "queued", actor, reason, detail: { pencarian } });
        }
        return rows;
    });
    return updated.length
        ? { status: 200, body: { ok: true, orderId, action, state: "queued", attempts: updated[0].attempts, pencarian } }
        : BERUBAH;
}

/**
 * BL-21: kunci baris `principal_order_batch` — WAJIB pernyataan PERTAMA transaksi (penjaga statik lib/route-lock-order.test.ts).
 * Hapus/Ganti batch = `update` (lalu periksa antrean, lalu hapus); antre dari batch = `key share` (lalu tulis antrean). Keduanya
 * bentrok, jadi yang kedua menunggu: hapus duluan -> antre melihat batch sudah tidak ada dan tidak menulis; antre duluan -> hapus
 * (READ COMMITTED, snapshot baru per pernyataan) melihat baris antreannya dan menjawab 409. `key share` sengaja paling lemah:
 * antre dan Validasi tidak saling menahan. Validasi juga `key share`, SEBELUM baris line: Hapus memegang batch lalu CASCADE ke
 * line, jadi Validasi yang mengubah line dulu = siklus 40P01. undefined = batch sudah tidak ada.
 */
export async function kunciBatch(tx: Pick<NodePgDatabase, "select">, batchId: string, mode: "update" | "key share") {
    const [batch] = await tx.select({ id: principalOrderBatch.id, principal: principalOrderBatch.principal, validatedAt: principalOrderBatch.validatedAt })
        .from(principalOrderBatch).where(eq(principalOrderBatch.id, batchId)).for(mode);
    return batch;
}

const BATCH_HILANG = "batch laporan principal sudah dihapus atau diganti (atau divalidasi ulang) saat diantrekan; muat ulang lalu ulangi dari batch yang ada";

/**
 * BL-21: batch masih ada DAN `validated_at`-nya masih yang dipakai membentuk payload. Hanya Validasi yang menulis baris
 * batch, dan setiap Validasi memperbarui validated_at — jadi ia versi isi baris. undefined = pemanggil tidak membawa versi.
 */
const batchSah = (batch: Awaited<ReturnType<typeof kunciBatch>>, versi: Date | null | undefined) =>
    !!batch && (versi === undefined || batch.validatedAt?.getTime() === versi?.getTime());

export type CalonAntre = {
    orderId: string;
    customerNo: string;
    orderDate: string;
    payload: unknown;
    programSnapshot?: unknown;
};

export type HasilAntre = {
    queued: string[];
    /** SO yang pernah dibuang dan fakturnya ternyata SUDAH ada: ditandai terposting, tidak dikirim. */
    posted: { orderId: string; accurateId: string; number: string }[];
    blocked: { orderId: string; reason: string }[];
};

/**
 * Masukkan calon ke antrean. Kunci yang PERNAH dibuang (event `buang`) wajib lolos pencarian faktur
 * dulu (E2): ketemu -> baris dibuat langsung TERPOSTING; gagal -> tidak diantrekan, sebabnya dikembalikan.
 * Kunci yang sudah ada di antrean dilewati (ON CONFLICT) — pemanggil sudah menyaringnya.
 * `batchId` (jalur Order Principal, BL-21): setiap transaksi tulis mengunci batch dulu; batch yang sudah dihapus/diganti, atau
 * `validated_at`-nya bukan lagi `batchVersi` (payload dibentuk dari baris SEBELUM Validasi ulang) =
 * tidak ada yang diantrekan.
 */
export async function antrekan(
    database: NodePgDatabase,
    input: { entries: CalonAntre[]; actor: string; targetDb: string; cari: Pencari | null; detail?: Record<string, unknown>; batchId?: string;
        batchVersi?: Date | null },
): Promise<HasilAntre> {
    const hasil: HasilAntre = { queued: [], posted: [], blocked: [] };
    const dibuang = await pernahDibuang(database, input.entries.map((entry) => entry.orderId));
    const biasa: { entry: CalonAntre; pencarian?: Record<string, unknown> }[] = [];

    for (const entry of input.entries) {
        if (!dibuang.has(entry.orderId)) { biasa.push({ entry }); continue; }
        if (!input.cari || !input.targetDb) {
            hasil.blocked.push({ orderId: entry.orderId, reason: "pernah dibuang dari antrean; mengantrekannya lagi butuh pencarian faktur di Accurate (database tujuan + sesi Accurate Anda)" });
            continue;
        }
        const queuedAt = await waktuAntrePertama(database, entry.orderId) ?? new Date();
        const cari = await input.cari({ orderId: entry.orderId, customerNo: entry.customerNo, queuedAt });
        const pencarian = ringkasCari(cari);
        if (cari.hasil === "gagal_cek") {
            hasil.blocked.push({ orderId: entry.orderId, reason: `pernah dibuang dari antrean; ${pesanGagalCari(cari.alasan)}` });
            continue;
        }
        if (cari.hasil === "tidak_ketemu_dicek") { biasa.push({ entry, pencarian }); continue; }
        const masuk = await database.transaction(async (tx) => {
            if (input.batchId && !batchSah(await kunciBatch(tx, input.batchId, "key share"), input.batchVersi)) return null;
            const rows = await tx.insert(invoiceOutbox).values({
                orderId: entry.orderId, customerNo: entry.customerNo, orderDate: entry.orderDate, state: "posted",
                payload: entry.payload, programSnapshot: entry.programSnapshot ?? null, queuedBy: input.actor,
                accurateDbId: input.targetDb, accurateId: cari.id, accurateNumber: cari.number,
            }).onConflictDoNothing().returning({ orderId: invoiceOutbox.orderId });
            if (rows.length) {
                await catatEvent(tx, {
                    orderId: entry.orderId, jenis: "posted", stateTo: "posted", actor: input.actor,
                    reason: `pernah dibuang; faktur ${cari.number || cari.id} ditemukan (${cari.sumber}) sebelum antre, tidak dikirim`,
                    detail: { ...input.detail, pencarian, target_db: input.targetDb },
                });
            }
            return rows.length;
        });
        if (masuk === null) hasil.blocked.push({ orderId: entry.orderId, reason: BATCH_HILANG });
        else if (masuk) hasil.posted.push({ orderId: entry.orderId, accurateId: cari.id, number: cari.number });
    }

    if (biasa.length) {
        // Baris antrean + event `antre` dalam SATU transaksi (BL-17): yang masuk antrean selalu berjejak.
        const inserted = await database.transaction(async (tx) => {
            if (input.batchId && !batchSah(await kunciBatch(tx, input.batchId, "key share"), input.batchVersi)) return null;
            // Bergiliran dengan pengajuan pemeriksaan kredit (lib/kredit/db KUNCI_KREDIT): order yang sudah diajukan masuk antrean dalam keadaan ditahan.
            await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtextextended('kredit:antrean', 0))`);
            const rows = await tx.insert(invoiceOutbox).values(biasa.map(({ entry }) => ({
                orderId: entry.orderId, customerNo: entry.customerNo, orderDate: entry.orderDate, state: "queued" as const,
                payload: entry.payload, programSnapshot: entry.programSnapshot ?? null, queuedBy: input.actor,
                tahanKredit: sql`EXISTS (SELECT 1 FROM kredit_periksa k WHERE k.order_ref = ${entry.orderId} AND k.status IN ('bukti', 'verifikasi', 'putusan', 'ditahan'))`,
            }))).onConflictDoNothing().returning({ orderId: invoiceOutbox.orderId });
            const pencarianOf = new Map(biasa.map(({ entry, pencarian }) => [entry.orderId, pencarian]));
            await catatEvent(tx, ...rows.map((row) => ({
                orderId: row.orderId, jenis: "antre" as const, stateTo: "queued", actor: input.actor,
                detail: { ...input.detail, ...(pencarianOf.get(row.orderId) ? { pencarian: pencarianOf.get(row.orderId) } : {}) },
            })));
            return rows;
        });
        if (inserted === null) hasil.blocked.push(...biasa.map(({ entry }) => ({ orderId: entry.orderId, reason: BATCH_HILANG })));
        else hasil.queued.push(...inserted.map((row) => row.orderId));
    }
    return hasil;
}

/** Alasan minimal penyelesaian (sama dengan D-14 Finance): kalimat, bukan "ok". */
export const ALASAN_MINIMAL = 15;

/** Validasi murah SEBELUM pencarian ke Accurate; null = sah. */
export function cekInputSelesaikan(input: { orderId: string; keputusan: string; alasan: string }): string | null {
    if (!input.orderId.trim()) return "orderId wajib diisi";
    if (input.keputusan !== "terposting" && input.keputusan !== "tidak_terposting") return "keputusan harus `terposting` atau `tidak_terposting`";
    if (input.alasan.trim().length < ALASAN_MINIMAL) return `Alasan wajib, minimal ${ALASAN_MINIMAL} karakter (apa yang diperiksa dan di mana).`;
    return null;
}

/**
 * AM-047 / BL-16 — "Selesaikan tidak pasti" (izin `order.resolve_unknown`, dicek route). Dua keputusan,
 * keduanya WAJIB alasan dan WAJIB hasil pencarian LANGSUNG (bukan ingatan petugas):
 *   terposting       -> butuh `ketemu`: baris jadi `posted` dengan id + nomor Accurate (verifikasi balik bisa jalan);
 *   tidak_terposting -> butuh `tidak_ketemu_dicek` DAN kirim terakhir ≥ 15 menit lalu (jam DB; save.do yang
 *                       timeout bisa tersimpan belakangan): baris jadi `rejected` sehingga bisa diantre ulang — lewat
 *                       jalur E2 yang MENCARI LAGI sebelum mengantrekan.
 * Hasil pencarian yang bertentangan dengan keputusan, atau pencarian gagal = 409, tidak ada yang berubah.
 * `sending` > 15 menit disapu dulu jadi `unknown`, jadi baris macet ikut bisa diselesaikan.
 */
export async function selesaikanTidakPasti(
    database: NodePgDatabase,
    input: { orderId: string; keputusan: string; alasan: string; actor: string; cari?: Pencari; targetDb?: string },
): Promise<AksiJawaban> {
    const { orderId, actor } = input;
    const alasan = input.alasan.trim();
    const salah = cekInputSelesaikan(input);
    if (salah) return { status: 400, body: { ok: false, error: salah } };
    if (!input.cari || !input.targetDb) {
        return { status: 503, body: { ok: false, error: "Penyelesaian butuh pencarian faktur di Accurate (database tujuan + sesi); tidak ada yang diubah." } };
    }
    await sapuSending(database, actor);
    const [row] = await database.select({ state: invoiceOutbox.state, customerNo: invoiceOutbox.customerNo, createdAt: invoiceOutbox.createdAt })
        .from(invoiceOutbox).where(eq(invoiceOutbox.orderId, orderId)).limit(1);
    if (!row) return { status: 404, body: { ok: false, error: "Baris antrean tidak ditemukan" } };
    if (row.state !== "unknown") {
        return { status: 409, body: { ok: false, error: `Hanya baris TIDAK PASTI yang diselesaikan di sini (status sekarang ${row.state}).` } };
    }

    if (input.keputusan === "tidak_terposting") {
        // Masa tunggu = ambang penyapu: kiriman yang belum 15 menit MUNGKIN masih diproses Accurate.
        const menit = await menitSejakKirimTerakhir(database, orderId);
        if (menit !== null && menit < SAPU_SETELAH_MENIT) {
            const sisaMenit = Math.max(1, Math.ceil(SAPU_SETELAH_MENIT - menit));
            return { status: 409, body: { ok: false, sisaMenit,
                error: `Kiriman terakhir baru ${Math.floor(menit)} menit lalu. Accurate mungkin masih menyimpannya; `
                    + `tunggu ${sisaMenit} menit lagi sebelum menetapkan tidak terposting.` } };
        }
    }
    const queuedAt = await waktuAntrePertama(database, orderId, row.createdAt) ?? row.createdAt;
    const hasil = await input.cari({ orderId, customerNo: row.customerNo, queuedAt });
    const pencarian = ringkasCari(hasil);
    if (hasil.hasil === "gagal_cek") return { status: 409, body: { ok: false, error: pesanGagalCari(hasil.alasan), pencarian } };
    if (input.keputusan === "terposting" && hasil.hasil !== "ketemu") {
        return { status: 409, body: { ok: false, pencarian,
            error: `Pencarian langsung tidak menemukan faktur ber-charField1 ${orderId} (${hasil.diperiksa} faktur calon diperiksa), jadi tidak bisa ditetapkan terposting.` } };
    }
    if (input.keputusan === "tidak_terposting" && hasil.hasil === "ketemu") {
        return { status: 409, body: { ok: false, pencarian,
            error: `Faktur ${hasil.number || hasil.id} DITEMUKAN di Accurate untuk SO ini. Tetapkan terposting, bukan tidak terposting.` } };
    }

    const ketemu = hasil.hasil === "ketemu" ? hasil : null;
    const stateTo = ketemu ? "posted" : "rejected";
    const done = await database.transaction(async (tx) => {
        const rows = await tx.update(invoiceOutbox).set(ketemu
            ? { state: "posted", accurateDbId: input.targetDb, accurateId: ketemu.id, accurateNumber: ketemu.number, lastError: "", updatedAt: new Date() }
            // Bentuk amplop ["…"] = penolakan yang dikenali (DDL E5 tidak menguncinya lagi).
            : { state: "rejected", lastError: JSON.stringify([`Ditetapkan tidak terposting oleh ${actor}: ${alasan}`]).slice(0, 1000), updatedAt: new Date() })
            .where(and(eq(invoiceOutbox.orderId, orderId), eq(invoiceOutbox.state, "unknown")))
            .returning({ orderId: invoiceOutbox.orderId });
        if (rows.length) {
            await catatEvent(tx, {
                orderId, jenis: "selesaikan", stateFrom: "unknown", stateTo, actor, reason: alasan,
                detail: { keputusan: input.keputusan, pencarian, target_db: input.targetDb },
            });
        }
        return rows.length;
    });
    if (!done) return BERUBAH;
    return { status: 200, body: { ok: true, orderId, state: stateTo, pencarian,
        ...(ketemu ? { accurateId: ketemu.id, number: ketemu.number } : {}) } };
}

/**
 * Dialog `selesai` (S6c, BL-16): HASIL pencarian tampil SEBELUM petugas memilih keputusan. BACA SAJA — tanpa penyapu,
 * tanpa mengubah baris/event (Accurate hanya list.do/detail.do lewat `cari`). Hasil di layar bukan dasar penulisan:
 * POST /resolve (selesaikanTidakPasti) mencari ULANG saat memutuskan. `faktur` = tanggal + total dari salinan lokal
 * (pencarian hanya membawa id + nomor); `dikirim` = DPP + PPN payload yang dikirim; `sisaMenit` = masa tunggu
 * "tidak terposting" yang sama dengan selesaikanTidakPasti (0 = boleh).
 */
export async function cariTidakPasti(database: NodePgDatabase, input: { orderId: string; cari: Pencari }): Promise<AksiJawaban> {
    const { orderId } = input;
    const [row] = await database.select({ state: invoiceOutbox.state, customerNo: invoiceOutbox.customerNo, createdAt: invoiceOutbox.createdAt, payload: invoiceOutbox.payload })
        .from(invoiceOutbox).where(eq(invoiceOutbox.orderId, orderId)).limit(1);
    if (!row) return { status: 404, body: { ok: false, error: "Baris antrean tidak ditemukan" } };
    if (row.state !== "unknown") {
        return { status: 409, body: { ok: false, error: `Hanya baris TIDAK PASTI yang diselesaikan di sini (status sekarang ${row.state}); muat ulang halaman.` } };
    }
    const menit = await menitSejakKirimTerakhir(database, orderId);
    const queuedAt = await waktuAntrePertama(database, orderId, row.createdAt) ?? row.createdAt;
    const hasil = await input.cari({ orderId, customerNo: row.customerNo, queuedAt });
    const [salinan] = hasil.hasil === "ketemu"
        ? await database.select({ transDate: salesInvoiceCache.transDate, totalAmount: salesInvoiceCache.totalAmount })
            .from(salesInvoiceCache).where(eq(salesInvoiceCache.id, Number(hasil.id))).limit(1)
        : [];
    const payload = row.payload as InvoicePayload | null;
    return { status: 200, body: {
        ok: true, orderId, pencarian: ringkasCari(hasil),
        faktur: salinan ? { tanggal: salinan.transDate ?? "", total: salinan.totalAmount ?? null } : null,
        dikirim: payload && Array.isArray(payload.detailItem) ? nilaiPayload(payload) : null,
        sisaMenit: menit !== null && menit < SAPU_SETELAH_MENIT ? Math.max(1, Math.ceil(SAPU_SETELAH_MENIT - menit)) : 0,
    } };
}

const berjalan = new Map<string, Promise<AksiJawaban>>();

/**
 * Satu pencarian per `kunci` (penekan × order) pada satu waktu: buka-tutup dialog / klik ganda / efek ganda mode dev tidak
 * menggandakan list.do + detail.do ke Accurate — pemanggil kedua menunggu jawaban yang sama.
 * ponytail: per proses Next (satu instance di VPS); multi-instance = tiap instance mencari sendiri.
 */
export function sekaliJalan(kunci: string, fn: () => Promise<AksiJawaban>): Promise<AksiJawaban> {
    const ada = berjalan.get(kunci);
    if (ada) return ada;
    const janji = fn().finally(() => berjalan.delete(kunci));
    berjalan.set(kunci, janji);
    return janji;
}
