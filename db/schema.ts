/*
 * Tujuan: Skema Drizzle PostgreSQL/libSQL untuk auth, RBAC, modul ERP, Insentif, dan Laporan Harian.
 * Caller: Better Auth adapter, route handler Next.js, script init-db, dan service cache lokal.
 * Dependensi: drizzle-orm/pg-core.
 * Main Functions: Definisi tabel auth, operasional, invoiceOutbox beserta snapshot/realisasi, reportRun, recipient.
 * Side Effects: Definisi schema untuk DB read/write PostgreSQL oleh caller.
 */
import { sql } from "drizzle-orm";
import { pgTable, text, integer, bigint, bigserial, smallint, numeric, date, doublePrecision, timestamp, boolean, json, jsonb, index, uniqueIndex, unique, foreignKey, primaryKey, check, customType, pgEnum, pgSchema, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import type { ChangeKind, ChangeSource, LineSnapshot } from "../lib/sales-invoice-change";
import type { Ikatan, JamHari, JenisAjuan, JenisBerkas, JenisJanggal, JenisRangkaian, JenisSurat, JenisTugas, KategoriAduan, Pribadi, StatusAduan, StatusAjuan } from "../lib/hr/aturan";
import type { Aturan, Baris, Cara, CaraBagi, Golongan, Kurang, Lingkup, Masalah, StatusGaji } from "../lib/gaji/aturan";
import type { ButirNilai, JenisMasa, StatusNilai, Ukuran } from "../lib/kinerja/aturan";
import type { CaraLepas, HasilCek, HasilHitung, JenisBarang, JenisCatat, JenisGerak, JenisMinta, KelompokAset, Kondisi, Milik, StatusBeli, StatusGanti as StatusGantiUang, StatusLepas, StatusMinta, StatusPegang, StatusRusak, Tawaran, TemuanHitung } from "../lib/umum/aturan";
import type { ButirTempat, HasilButir, KelompokRutin, StatusPesan } from "../lib/umum/tempat-aturan";
import type { BankAccurate, Bentuk, IsiUsul, JenisUsul, KelompokPemasok, StatusPemasok, StatusUsul } from "../lib/pemasok/aturan";
import type { JenisDokumen, Ringkas, StatusDokumen as DokumenKantor } from "../lib/dokumen/aturan";
import type { TandaPdf } from "../lib/dokumen/sertifikat";
import type { IsiBaris, JenisSetuju } from "../lib/persetujuan/aturan";
import type { Agenda, JenisRapat, Notulen, Peserta, StatusKeputusanRapat, StatusRapat } from "../lib/rapat/aturan";
import type { HasilPerbaikan, Per, StatusPerbaikan, Ukur, Widget } from "../lib/perbaikan/aturan";
import type { Contoh, HasilJalan, IsiCatatan, JenisAsal, Kelompok, Objek, Percobaan, StatusAturan, StatusKecuali, Syarat, Tindakan } from "../lib/aturan/aturan";
import type { Langkah as LangkahAlur, Pemulai as PemulaiAlur, Percobaan as PercobaanAlur, Petugas as PetugasAlur, StatusKerja, StatusTugas } from "../lib/alur/aturan";
import type { Soal, StatusMateri } from "../lib/pelatihan/aturan";
import type { NilaiUkuran, Putusan, StatusButuh, StatusKandidat, Tahap, Uraian } from "../lib/rekrutmen/aturan";
// Tipe status (hanya tipe — tidak mengubah DDL): literal status yang salah ketik gagal di tsc.
import type { OutboxState } from "../lib/accurate-invoice-write";
import type { HasilGanti, Hubungan, StatusGanti, StatusSementara, StatusUsulan } from "../lib/pusat-barang/aturan";
import type { RecipientSendStatus, ReportRunStatus } from "../lib/laporan-harian/send-state";
import type { StatusBayarInsentif } from "../lib/insentif-payment-date";
import type { MasterStatus } from "../lib/master-barang/status";
import type { HasilLangkah, LangkahSusulan } from "../lib/form-kontrol/susulan";
import type { StatusDokumen } from "../lib/pemulihan/aturan";
import type { HitungRetur } from "../lib/retur/sisa";
import type { Divisi, Jenis, Pihak, Prioritas, Serah, StatusDokumen as DokumenKasus, StatusKasus, Tingkat } from "../lib/kasus/aturan";
import type { DokumenKeluhan, HasilKeluhan, JenisKeluhan, StatusKeluhan, SumberKeluhan } from "../lib/keluhan/aturan";
import type { JenisProgram, Satuan, StatusBukti } from "../lib/program-toko/aturan";
import type { JenisTitik, JenisUrusan, StatusHubungan, StatusUrusan } from "../lib/nka/aturan";
import type { AlasanBeda, BarisPo, JenisAturan, StatusPesanan, Sumber as SumberBeli } from "../lib/pembelian/aturan";
import type { BarisPindah, BarisTerima, Penyebab, RincianHitung, SebabMasalah, StatusBarangHitung, StatusDatang, StatusMasalah, TujuanMasalah } from "../lib/gudang/aturan";
import type { AnggotaOutlet, JejakPengajuan, StatusPengajuan } from "../lib/promo-persetujuan";
import type { Definisi } from "../lib/kpi/kamus";
import type { Rekonsiliasi } from "../lib/kpi/nilai";
import type { Fitur, Jawaban, Nilai as NilaiJawaban } from "../lib/super-ai/aturan";
import type { HasilPanggil } from "../lib/super-ai/penyedia";
import type { HasilKirim, MetodeCod, NotaAsli, PengecualianTutup, StatusJalan } from "../lib/pengiriman/aturan";
import type { HasilPeriksaRetur, KondisiAmbil, StatusSrb } from "../lib/retur/aturan";
import type { JenisTahan, Pilihan, StatusKurang } from "../lib/stok/aturan";
import type { BarisDana, JenisMutasi, JenisSumber } from "../lib/dana/aturan";
import type { Janji, JenisKesepakatan } from "../lib/profil-principal/aturan";
import type { Batas as BatasKredit, Sebab as SebabKredit, Status as StatusKredit } from "../lib/kredit/aturan";
import type { BridgeRow } from "../lib/summary-bridge";
import type { Simulation } from "../lib/summary-simulation";

export const user = pgTable("user", {
    id: text("id").primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('emailVerified').notNull(),
    image: text('image'),
    role: text('role').default('viewer'),
    permissions: text('permissions').default('{}'),
    banned: boolean('banned').default(false),
    banReason: text('banReason'),
    banExpires: timestamp('banExpires'),
    // Identitas hierarki insentif (Bagian C, opt-in per-user) — null = tidak ada scoping,
    // user lihat semua sesuai permission normal (perilaku existing, tidak berubah).
    // 'spv' | 'sm' | null. Diisi manual oleh admin lewat Kelola Hierarki kalau mau
    // enforce "SPV/SM cuma lihat bawahan sendiri". Lihat lib/insentif-hierarchy-scope.ts.
    hierarchyRole: text('hierarchyRole'),
    hierarchyName: text('hierarchyName'), // exact spv_name/sm_name string di sales_targets
    createdAt: timestamp('createdAt').notNull(),
    updatedAt: timestamp('updatedAt').notNull()
});

export const session = pgTable("session", {
    id: text("id").primaryKey(),
    expiresAt: timestamp('expiresAt').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('createdAt').notNull(),
    updatedAt: timestamp('updatedAt').notNull(),
    ipAddress: text('ipAddress'),
    userAgent: text('userAgent'),
    userId: text('userId').notNull().references(() => user.id),
    impersonatedBy: text('impersonatedBy')
});

export const account = pgTable("account", {
    id: text("id").primaryKey(),
    accountId: text('accountId').notNull(),
    providerId: text('providerId').notNull(),
    userId: text('userId').notNull().references(() => user.id),
    accessToken: text('accessToken'),
    refreshToken: text('refreshToken'),
    idToken: text('idToken'),
    accessTokenExpiresAt: timestamp('accessTokenExpiresAt'),
    refreshTokenExpiresAt: timestamp('refreshTokenExpiresAt'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('createdAt').notNull(),
    updatedAt: timestamp('updatedAt').notNull()
});

export const verification = pgTable("verification", {
    id: text("id").primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expiresAt').notNull(),
    createdAt: timestamp('createdAt'),
    updatedAt: timestamp('updatedAt')
});

// --- Enterprise Data Pipeline & Mirroring Cache --- //

export const syncState = pgTable("sync_state", {
    module: text("module").primaryKey(), // e.g., 'item', 'customer'
    lastSyncTimestamp: text("last_sync_timestamp"), // ISO string watermark
    lastPage: integer("last_page").default(1), // Checkpoint for initial load
    status: text("status").default('idle'), // 'idle', 'syncing', 'error'
    updatedAt: timestamp('updated_at')
});

export const item = pgTable("item", {
    id: bigint("id", { mode: "number" }).primaryKey(), // Accurate's internal numeric ID
    no: text("no").notNull(), // Item number/SKU
    name: text("name").notNull(),
    itemType: text("itemType"),
    // Audit F3: real, bukan integer — harga desimal terpotong kalau integer (diubah selagi tabel kosong)
    unitPrice: doublePrecision("unitPrice"),
    // Verifikasi live 2026-07-28 via /api/item/list-stock.do (endpoint terpisah dari item/list.do).
    // Sejak 31 Okt 2026 stok gudang GD01 saja (lib/order-cabang GUDANG_STOK), bukan lagi agregat semua gudang.
    quantity: doublePrecision("quantity"),
    quantityInAllUnit: text("quantity_in_all_unit"), // Cth: "0 PCS" — string, bukan angka
    // Kolom modul Rekapan Nota (diisi dari sheet `Konversi`, bukan dari sync Accurate)
    isiPerKarton: integer("isi_per_karton"),
    satuanBesar: text("satuan_besar"),
    // Satuan Accurate. HANYA ada di item/detail.do — item/list.do mengabaikan unit1Name dkk
    // diam-diam (dibuktikan 2026-09-09). unit1 = satuan dasar, unit2..5 kelipatan lewat ratio.
    // unitNId adalah `itemUnitId` yang wajib dikirim pada baris faktur Accurate.
    unit1Id: bigint("unit1_id", { mode: "number" }),
    unit1Name: text("unit1_name"),
    unit2Id: bigint("unit2_id", { mode: "number" }),
    unit2Name: text("unit2_name"),
    unit3Id: bigint("unit3_id", { mode: "number" }),
    unit3Name: text("unit3_name"),
    unit4Id: bigint("unit4_id", { mode: "number" }),
    unit4Name: text("unit4_name"),
    unit5Id: bigint("unit5_id", { mode: "number" }),
    unit5Name: text("unit5_name"),
    ratio2: doublePrecision("ratio2"),
    ratio3: doublePrecision("ratio3"),
    ratio4: doublePrecision("ratio4"),
    ratio5: doublePrecision("ratio5"),
    hasMultiUnit: boolean("has_multi_unit"),
    /** Barcode di Accurate (detail.do upcNo; 0062). NULL = belum pernah dibaca, '' = di Accurate memang kosong. */
    upcNo: text("upc_no"),
    // O1 (owner 12 Okt 2026, db/migrations/0033): cabang barang dari tag divisi Accurate `charField2` lewat lib/order-cabang
    // (TAG_KE_CABANG). NULL = tidak bisa diorder (non-jual / tanpa tag / tag tak dikenal). charField2 = teks tag asli (audit).
    branchId: bigint("branch_id", { mode: "number" }),
    suspended: boolean("suspended").notNull().default(false),
    charField2: text("char_field2"),
    rawData: jsonb("raw_data"), // Complete unprocessed payload
    lastUpdate: text("last_update"), // Accurate's modified timestamp
    // Watermark LOKAL untuk delta feed ke Web Sales. lastUpdate tidak bisa dipakai:
    // format-nya milik Accurate (dd/MM/yyyy) sehingga urutan leksikografis ≠ kronologis.
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
    index("idx_item_synced_at").on(t.syncedAt, t.id)
]);

// Harga jual per kategori pelanggan dari Accurate `item.detailSellingPrice[]`.
// `item/list.do` TIDAK membawa priceCategory (dibuktikan live 2026-09-08), jadi sumbernya
// `item/detail.do` per item lewat scripts/sync-item-selling-price.ts.
// effective_date ikut primary key: kenaikan terjadwal hidup berdampingan dengan harga berlaku.
export const itemSellingPrice = pgTable("item_selling_price", {
    itemNo: text("item_no").notNull(),
    itemId: bigint("item_id", { mode: "number" }).notNull(),
    priceCategoryId: bigint("price_category_id", { mode: "number" }).notNull(),
    priceCategoryName: text("price_category_name").notNull().default(""),
    unitName: text("unit_name").notNull().default(""),
    branchId: bigint("branch_id", { mode: "number" }).notNull().default(0),
    branchName: text("branch_name").notNull().default(""),
    defaultBranch: boolean("default_branch").notNull().default(false),
    defaultCategory: boolean("default_category").notNull().default(false),
    price: doublePrecision("price").notNull(),
    effectiveDate: date("effective_date").notNull(),
    currencyCode: text("currency_code").notNull().default("IDR"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    primaryKey({ columns: [t.itemNo, t.priceCategoryId, t.unitName, t.branchId, t.effectiveDate] }),
    index("idx_item_selling_price_lookup").on(t.itemNo, t.unitName, t.priceCategoryId, t.effectiveDate),
]);

// Antrean faktur Accurate untuk order internal yang sudah dibekukan (db/migrations/0004).
// `payload` dibekukan saat masuk antrean; state `unknown` = tidak ada jawaban dari Accurate
// dan TIDAK boleh dikirim ulang otomatis (faktur ganda di Accurate tidak bisa dibatalkan).
export const invoiceOutbox = pgTable("invoice_outbox", {
    orderId: text("order_id").primaryKey(),
    customerNo: text("customer_no").notNull(),
    orderDate: date("order_date").notNull(),
    state: text("state").$type<OutboxState>().notNull().default("queued"),
    payload: jsonb("payload").notNull(),
    programSnapshot: jsonb("program_snapshot"),
    realization: jsonb("realization"),
    realizationCheckedAt: timestamp("realization_checked_at", { withTimezone: true }),
    queuedBy: text("queued_by").notNull().default(""),
    // Identitas dokumen = database + record id. Nomor faktur hanya catatan.
    accurateDbId: text("accurate_db_id").notNull().default(""),
    accurateId: text("accurate_id").notNull().default(""),
    accurateNumber: text("accurate_number").notNull().default(""),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error").notNull().default(""),
    /** Benar = pemeriksaan kredit order ini belum diputus atau diputus ditahan (0070): pengirim melewatinya. Diubah lib/kredit/db dan antrekan saja. */
    tahanKredit: boolean("tahan_kredit").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_invoice_outbox_state").on(t.state, t.createdAt),
    index("idx_invoice_outbox_period").on(t.orderDate, t.orderId),
    index("idx_invoice_outbox_identity").on(t.accurateDbId, t.accurateId).where(sql`${t.state} = 'posted'`),
]);

// Riwayat antrean faktur APPEND-ONLY (BL-17 + R6, S6-0d; scripts/migrate-pg.mjs). Satu baris per
// aksi/percobaan: status HTTP + potongan jawaban tidak pernah ditimpa, pelaku tercatat. Sengaja
// TANPA FK ke invoice_outbox: Buang = DELETE baris antrean, riwayatnya harus tetap ada. Trigger
// anti-ubah + REVOKE = docs/handover/DDL_OUTBOX_EVENT.sql (manual, IT Support).
export const INVOICE_OUTBOX_EVENT_KINDS = [
    "antre", "kirim", "posted", "rejected", "unknown", "buang", "antre_ulang", "selesaikan", "sapu",
] as const;
export const invoiceOutboxEvent = pgTable("invoice_outbox_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orderId: text("order_id").notNull(),
    jenis: text("jenis").notNull(),
    stateFrom: text("state_from"),
    stateTo: text("state_to"),
    actor: text("actor").notNull().default(""),
    httpStatus: integer("http_status"),
    responseExcerpt: text("response_excerpt").notNull().default(""),
    errorCode: text("error_code").notNull().default(""),
    reason: text("reason").notNull().default(""),
    detail: jsonb("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_invoice_outbox_event_order").on(t.orderId, t.createdAt),
    check("invoice_outbox_event_jenis", sql`${t.jenis} IN ('antre', 'kirim', 'posted', 'rejected', 'unknown', 'buang', 'antre_ulang', 'selesaikan', 'sapu')`),
    check("invoice_outbox_event_excerpt", sql`length(${t.responseExcerpt}) <= 500`),
]);

// Penjelasan manusia atas selisih verifikasi balik (db/migrations/0024). Satu baris per SO ×
// jenis ("sales" | "isi"). `sidik` = temuan persis yang dijelaskan; berubah = tidak berlaku.
export const invoiceVerifyNote = pgTable("invoice_verify_note", {
    orderId: text("order_id").notNull(),
    jenis: text("jenis").notNull(),
    sidik: text("sidik").notNull(),
    note: text("note").notNull().default(""),
    decidedBy: text("decided_by").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    primaryKey({ columns: [t.orderId, t.jenis] }),
    check("invoice_verify_note_jenis", sql`${t.jenis} IN ('sales', 'isi')`),
]);

// Klaim tulis Accurate SEBELUM kirim (AM-014 / C.12, scripts/migrate-pg.mjs). Satu attempt
// HIDUP (sending/posted/unknown) per operation × subject — dijaga unique partial index, bukan
// kode aplikasi. Hanya server Next yang menulis; browser tidak bisa menghapus klaim. Baris
// tidak pernah dihapus: penyelesaian manusia dicatat di `resolution`, attempt lama tetap ada.
export const accurateWriteAttempt = pgTable("accurate_write_attempt", {
    id: text("id").primaryKey(),
    operation: text("operation").notNull(),
    subjectKey: text("subject_key").notNull(),
    clientRef: text("client_ref").notNull().default(""),
    targetDbId: text("target_db_id").notNull(),
    payloadHash: text("payload_hash").notNull(),
    actor: text("actor").notNull(),
    state: text("state").notNull(),
    outcome: jsonb("outcome").notNull().default({}),
    accurateId: text("accurate_id").notNull().default(""),
    accurateNumber: text("accurate_number").notNull().default(""),
    resolution: jsonb("resolution"),
    // ADR-004 rev 3.1 rilis A (C14, owner 8 Okt 2026): generasi per subjek. Rilis A selalu 0 (reopen_id kosong);
    // generasi > 0 hanya lewat reopen (rilis B, D-15 — belum dibangun).
    generation: integer("generation").notNull().default(0),
    reopenId: text("reopen_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    // Satu attempt hidup per operation × subjek × GENERASI (nama lama dipertahankan — ADR-004 Migrasi).
    uniqueIndex("uq_accurate_write_attempt_live").on(t.operation, t.subjectKey, t.generation)
        .where(sql`${t.state} IN ('sending', 'posted', 'unknown')`),
    // Kunci identitas untuk FK komposit dari accurate_write_attempt_reopen.
    unique("uq_accurate_write_attempt_identity").on(t.id, t.operation, t.subjectKey, t.generation, t.targetDbId),
    check("accurate_write_attempt_state", sql`${t.state} IN ('sending', 'posted', 'rejected', 'unknown', 'not_sent', 'resolved_absent')`),
    check("accurate_write_attempt_generation", sql`${t.generation} >= 0`),
    check("accurate_write_attempt_reopen_gen", sql`(${t.generation} = 0) = (${t.reopenId} IS NULL)`),
    // FK (reopen_id, operation, subject_key, generation, target_db_id) -> accurate_write_attempt_reopen (melingkar),
    // fungsi/trigger immutability, dan REVOKE = DDL MANUAL docs/handover/DDL_ADR004.sql (IT Support saat deploy, O5) — sengaja
    // tidak di sini maupun di migrate-pg. JANGAN drizzle-kit push schema.ts lama ke produksi.
]);

// ADR-004 rev 3.1: catatan "buka ulang" (repost D-15) yang immutable. Rilis A hanya membuat tabelnya (bentuk final,
// C14); tidak ada route yang menulisnya sampai rilis B. Konstrain inline = yang juga dibuat scripts/migrate-pg.mjs.
export const accurateWriteAttemptReopen = pgTable("accurate_write_attempt_reopen", {
    id: text("id").primaryKey(),
    operation: text("operation").notNull(),
    subjectKey: text("subject_key").notNull(),
    fromAttemptId: text("from_attempt_id").notNull(),
    targetDbId: text("target_db_id").notNull(),
    actor: text("actor").notNull(),
    fromGeneration: integer("from_generation").notNull(),
    toGeneration: integer("to_generation").notNull(),
    oldAccurateId: text("old_accurate_id").notNull().default(""),
    oldAccurateNumber: text("old_accurate_number").notNull().default(""),
    reason: text("reason").notNull(),
    checkedSource: text("checked_source").notNull(),
    verification: jsonb("verification").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    unique("uq_accurate_write_attempt_reopen_generation").on(t.operation, t.subjectKey, t.toGeneration),
    unique("uq_accurate_write_attempt_reopen_from").on(t.fromAttemptId),
    unique("uq_accurate_write_attempt_reopen_identity").on(t.id, t.operation, t.subjectKey, t.toGeneration, t.targetDbId),
    foreignKey({
        name: "fk_accurate_write_attempt_reopen_from",
        columns: [t.fromAttemptId, t.operation, t.subjectKey, t.fromGeneration, t.targetDbId],
        foreignColumns: [accurateWriteAttempt.id, accurateWriteAttempt.operation, accurateWriteAttempt.subjectKey,
            accurateWriteAttempt.generation, accurateWriteAttempt.targetDbId],
    }),
    check("accurate_write_attempt_reopen_from_generation", sql`${t.fromGeneration} >= 0`),
    check("accurate_write_attempt_reopen_to_generation", sql`${t.toGeneration} = ${t.fromGeneration} + 1`),
    check("accurate_write_attempt_reopen_old_ref", sql`${t.oldAccurateId} <> '' OR ${t.oldAccurateNumber} <> ''`),
    check("accurate_write_attempt_reopen_reason", sql`length(btrim(${t.reason})) >= 15`),
    check("accurate_write_attempt_reopen_checked_source", sql`btrim(${t.checkedSource}) <> ''`),
    // coalesce: tanpa itu '{}' lolos (CHECK bernilai NULL).
    check("accurate_write_attempt_reopen_verification",
        sql`coalesce(${t.verification}->>'method', '') IN ('manual_attestation', 'provider_readback')`),
]);

// Aturan promo terbit dalam bentuk yang bisa dibandingkan dengan faktur nyata (db/migrations/0011).
// Skema kolomnya sama dengan yang dibaca mesin Validator Diskon, supaya satu bentuk aturan
// dipakai dua tempat. `item_code` KOSONG = aturan tingkat faktur (berlaku semua barang).
export const promoRule = pgTable("promo_rule", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    principal: text("principal").notNull(),
    suratProgram: text("surat_program").notNull().default(""),
    promoLabel: text("promo_label").notNull().default(""),
    promoGroupId: text("promo_group_id").notNull().default(""),
    promoGroup: text("promo_group").notNull().default(""),
    itemCode: text("item_code").notNull().default(""),
    itemName: text("item_name").notNull().default(""),
    // Kosong = berlaku semua pelanggan. Terisi = tarif Discount Reguler milik satu outlet
    // (kode internal, tanpa akhiran cabang). Pada baris tarif `tierNo` berarti POSISI DISC_n.
    customerCode: text("customer_code").notNull().default(""),
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    active: boolean("active").notNull().default(true),
    tierNo: integer("tier_no").notNull().default(1),
    triggerQty: numeric("trigger_qty").notNull().default("0"),
    triggerUnit: text("trigger_unit").notNull().default("PCS"),
    benefitType: text("benefit_type").notNull().default(""),
    benefitValue: text("benefit_value").notNull().default(""),
    benefitUnit: text("benefit_unit").notNull().default(""),
    benefitBeban: text("benefit_beban").notNull().default("PRINCIPAL"),
    /**
     * Channel yang disebut surat pada kolom "Type Of Promo": GT, MT, NKA, atau kosong/ALL.
     * Dicocokkan dengan channel OUTLET yang diturunkan dari `customer.category_name`
     * (GT = TT saja, keputusan pengguna 15 Sep 2026). Kosong = berlaku di channel mana pun,
     * dan itu bentuk seluruh 234 baris yang sudah termuat.
     */
    channel: text("channel").notNull().default(""),
    // Daftar outlet peserta (`promo_outlet.list_name`). Kosong = berlaku semua outlet.
    // Suratnya sendiri yang menyebut peserta: "KHUSUS CHANNEL GT PESERTA LOYALTY"
    // (Resik V, Ovale) dan "EXCLUDE LOYALTY" (MSG) — dua arah, satu daftar.
    outletList: text("outlet_list").notNull().default(""),
    /** INCLUDE = hanya peserta daftar; EXCLUDE = semua kecuali peserta. Kosong = tanpa batas. */
    outletListMode: text("outlet_list_mode").notNull().default(""),
    /**
     * Hanya PO PERTAMA per outlet per barang yang berhak (BP2609008707: listing Indomaret "DISC
     * 3% (FIRST PO)"). Faktur berikutnya yang membawa potongan sama untuk outlet dan barang itu
     * tidak dibenarkan aturan ini — di gerbang ditahan, di Rekap Promo tak bertuan.
     */
    firstPo: boolean("first_po").notNull().default(false),
    /**
     * ASAL baris ini: `surat` (publikasi Summary lewat jembatan), `excel` (impor sheet Detail),
     * `tarif` (impor Discount Reguler), `manual` (diketik di layar). Kosong = baris lama,
     * diperlakukan milik jalur excel/tarif. Tiap penulis hanya boleh mengganti IRISANNYA
     * SENDIRI; tanpa penanda ini yang satu akan menghapus muatan yang lain tanpa galat.
     */
    source: text("source").notNull().default(""),
    /** Jejaknya: id publikasi Summary, atau nama berkas impornya. */
    sourceRef: text("source_ref").notNull().default(""),
    note: text("note").notNull().default(""),
    importedBy: text("imported_by").notNull().default(""),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_promo_rule_item").on(t.itemCode, t.periodStart, t.periodEnd),
]);

// Anggota satu daftar outlet, mis. peserta program LOYALTY. Satu daftar dipakai banyak surat
// sekaligus, jadi ia tinggal di tabelnya sendiri dan aturan hanya MENUNJUKNYA — menyalin
// keanggotaan ke tiap aturan berarti 41 outlet x 3 surat yang harus berubah bersamaan.
// Periode melekat pada ANGGOTA, bukan pada nama daftar: keanggotaan berganti tiap kuartal
// sementara suratnya menyebut "LOYALTY" begitu saja.
export const promoOutlet = pgTable("promo_outlet", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    listName: text("list_name").notNull(),
    /** Kode internal TANPA akhiran cabang (C-WIN013); faktur membawa C-WIN013-KN. */
    customerCode: text("customer_code").notNull(),
    customerName: text("customer_name").notNull().default(""),
    /** PLATINUM/GOLD/SILVER — keterangan saja; tidak ada surat yang membedakan tingkatnya. */
    tier: text("tier").notNull().default(""),
    /** CUST_ID2 principal, supaya baris ini bisa diadu ulang dengan `principal_mapping`. */
    sourceCode: text("source_code").notNull().default(""),
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    active: boolean("active").notNull().default(true),
    note: text("note").notNull().default(""),
    importedBy: text("imported_by").notNull().default(""),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    uniqueIndex("idx_promo_outlet_key").on(t.listName, t.customerCode),
    index("idx_promo_outlet_list").on(t.listName),
]);

// Hasil OCR surat program (Mistral OCR 4.1), disimpan supaya surat yang sama tidak ditagih
// dua kali. OCR dibayar per halaman, dan mengunggah ulang surat yang sama adalah hal yang
// wajar — pesan galat kita sendiri yang menyuruhnya. Kuncinya HASH ISI berkas, bukan namanya.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
    dataType: () => "bytea",
});

/**
 * Persetujuan sebuah PUBLIKASI Summary sebelum ia boleh menjadi aturan promo.
 *
 * Dua syarat, dan keduanya pernyataan MANUSIA yang sistem tidak bisa buat sendiri:
 * `confirmed` = "programnya sudah benar dan bisa berjalan", dicentang SESUDAH melihat
 * simulasinya; `file_bytes` = PDF surat yang sudah ditandatangani OM dan tim. Sistem bisa
 * menilai apakah aturannya terbaca, tetapi tidak bisa menilai apakah programnya memang
 * disetujui orang yang berwenang — jadi ia menyimpan buktinya dan menolak berjalan tanpa itu.
 *
 * Kuncinya ID PUBLIKASI, bukan nomor surat: satu surat punya banyak detail yang diterbitkan
 * sendiri-sendiri, dan menyetujui satu detail tidak boleh diam-diam menyetujui sisanya.
 */
export const promoLetterApproval = pgTable("promo_letter_approval", {
    draftId: text("draft_id").primaryKey(),
    suratProgram: text("surat_program").notNull().default(""),
    principal: text("principal").notNull().default(""),
    confirmed: boolean("confirmed").notNull().default(false),
    confirmedBy: text("confirmed_by").notNull().default(""),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    note: text("note").notNull().default(""),
    fileName: text("file_name").notNull().default(""),
    fileHash: text("file_hash").notNull().default(""),
    fileSize: integer("file_size").notNull().default(0),
    fileBytes: bytea("file_bytes"),
    uploadedBy: text("uploaded_by").notNull().default(""),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
}, (t) => [
    index("idx_promo_letter_approval_surat").on(t.suratProgram),
]);

/**
 * Persetujuan promo Admin Promo -> SM -> Accounting (owner Q795A-C). Satu baris per versi; `aturan`, `outlet`, `peserta`, `simulasi` = salinan beku
 * saat diajukan, dan yang dimuat ke `promo_rule` sesudah Accounting setuju selalu salinan itu. Aturan status: lib/promo-persetujuan.ts.
 * Lihat db/migrations/0059_promo_pengajuan.sql.
 */
export const promoPengajuan = pgTable("promo_pengajuan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    draftId: text("draft_id").notNull(),
    principal: text("principal").notNull(),
    surat: text("surat").array().notNull(),
    namaProgram: text("nama_program").notNull().default(""),
    versi: integer("versi").notNull(),
    status: text("status").$type<StatusPengajuan>().notNull().default("menunggu_sm"),
    aturan: jsonb("aturan").$type<BridgeRow[]>().notNull(),
    outlet: jsonb("outlet").$type<AnggotaOutlet[]>().notNull().default([]),
    peserta: jsonb("peserta").$type<Record<string, string[]>>().notNull().default({}),
    simulasi: jsonb("simulasi").$type<Simulation>().notNull(),
    sidik: text("sidik").notNull(),
    buktiHash: text("bukti_hash").notNull(),
    diajukanOleh: text("diajukan_oleh").notNull(),
    diajukanNama: text("diajukan_nama").notNull(),
    diajukanPada: timestamp("diajukan_pada", { withTimezone: true }).notNull().defaultNow(),
    smOleh: text("sm_oleh"),
    smNama: text("sm_nama"),
    smPada: timestamp("sm_pada", { withTimezone: true }),
    accountingOleh: text("accounting_oleh"),
    accountingNama: text("accounting_nama"),
    accountingPada: timestamp("accounting_pada", { withTimezone: true }),
    riwayat: jsonb("riwayat").$type<JejakPengajuan[]>().notNull().default([]),
}, (t) => [
    index("idx_promo_pengajuan_draft").on(t.draftId, t.id.desc()),
    index("idx_promo_pengajuan_status").on(t.status, t.principal),
]);

/** Kasus antarbagian (P1.5, owner Q37-Q53; 0060). Satu baris per sebab. Aturan: lib/kasus/aturan.ts; penulis tunggal lib/kasus/db.ts. */
export const kasus = pgTable("kasus", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    nomor: text("nomor").notNull(),
    jenis: text("jenis").$type<Jenis>().notNull(),
    kunci: text("kunci").notNull(),
    judul: text("judul").notNull(),
    divisi: text("divisi").$type<Divisi>().notNull(),
    principal: text("principal").notNull().default(""),
    prioritas: text("prioritas").$type<Prioritas>().notNull(),
    prioritasManual: boolean("prioritas_manual").notNull().default(false),
    status: text("status").$type<StatusKasus>().notNull().default("terbuka"),
    picId: text("pic_id"),
    picNama: text("pic_nama"),
    /** Dipilih kepala bagian lewat Tugaskan: penempatan otomatis tidak memindahkannya. */
    picDipilih: boolean("pic_dipilih").notNull().default(false),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull(),
    dibukaPada: timestamp("dibuka_pada", { withTimezone: true }).notNull(),
    dibukaKe: integer("dibuka_ke").notNull().default(1),
    tenggatRespons: timestamp("tenggat_respons", { withTimezone: true }).notNull(),
    tenggatSelesai: timestamp("tenggat_selesai", { withTimezone: true }).notNull(),
    diresponsPada: timestamp("direspons_pada", { withTimezone: true }),
    tungguPihak: text("tunggu_pihak").$type<Pihak>(),
    tungguSiapa: text("tunggu_siapa"),
    tungguSejak: timestamp("tunggu_sejak", { withTimezone: true }),
    tindakLanjut: timestamp("tindak_lanjut", { withTimezone: true }),
    tungguInternal: integer("tunggu_internal").notNull().default(0),
    tungguEksternal: integer("tunggu_eksternal").notNull().default(0),
    serah: jsonb("serah").$type<Serah>(),
    eskalasi: smallint("eskalasi").$type<Tingkat>().notNull().default(0),
    selesaiPada: timestamp("selesai_pada", { withTimezone: true }),
}, (t) => [
    unique("uq_kasus_nomor").on(t.nomor),
    unique("uq_kasus_sebab").on(t.jenis, t.kunci),
]);
export const kasusDokumen = pgTable("kasus_dokumen", {
    kasusId: bigint("kasus_id", { mode: "number" }).notNull().references(() => kasus.id),
    ref: text("ref").notNull(),
    label: text("label").notNull(),
    rincian: text("rincian").notNull().default(""),
    tautan: text("tautan"),
    status: text("status").$type<DokumenKasus>().notNull().default("bermasalah"),
    munculPada: timestamp("muncul_pada", { withTimezone: true }).notNull(),
    kali: integer("kali").notNull().default(1),
    beresPada: timestamp("beres_pada", { withTimezone: true }),
    pengecualian: jsonb("pengecualian").$type<{ oleh: string; nama: string; alasan: string; pada: string }>(),
}, (t) => [primaryKey({ name: "kasus_dokumen_pk", columns: [t.kasusId, t.ref] })]);
export const kasusEvent = pgTable("kasus_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kasusId: bigint("kasus_id", { mode: "number" }).notNull().references(() => kasus.id),
    jenis: text("jenis").notNull(),
    isi: text("isi").notNull().default(""),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    /** Yang sedang mengerjakan kasusnya sesudah kejadian ini; ia tidak memutus pengecualian dokumennya. */
    pelaksana: text("pelaksana"),
    pada: timestamp("pada", { withTimezone: true }).notNull(),
}, (t) => [index("idx_kasus_event").on(t.kasusId, t.id)]);
export const kasusBantuan = pgTable("kasus_bantuan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kasusId: bigint("kasus_id", { mode: "number" }).notNull().references(() => kasus.id),
    divisi: text("divisi").$type<Divisi>().notNull(),
    permintaan: text("permintaan").notNull(),
    pemintaId: text("peminta_id").notNull(),
    pemintaNama: text("peminta_nama").notNull(),
    dimintaPada: timestamp("diminta_pada", { withTimezone: true }).notNull(),
    status: text("status").$type<"diminta" | "dijawab" | "tidak_perlu">().notNull().default("diminta"),
    jawaban: text("jawaban"),
    penjawabId: text("penjawab_id"),
    penjawabNama: text("penjawab_nama"),
    ditutupPada: timestamp("ditutup_pada", { withTimezone: true }),
}, (t) => [index("idx_kasus_bantuan").on(t.kasusId, t.id)]);
export const kasusPetugas = pgTable("kasus_petugas", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    divisi: text("divisi").$type<Divisi>().notNull(),
    principal: text("principal").notNull().default(""),
    userId: text("user_id").notNull(),
    nama: text("nama").notNull(),
    penggantiId: text("pengganti_id"),
    penggantiNama: text("pengganti_nama"),
    penggantiDari: date("pengganti_dari"),
    penggantiSampai: date("pengganti_sampai"),
    diubahOleh: text("diubah_oleh").notNull(),
    diubahNama: text("diubah_nama").notNull(),
    diubahPada: timestamp("diubah_pada", { withTimezone: true }).notNull(),
}, (t) => [unique("uq_kasus_petugas").on(t.divisi, t.principal)]);
export const kasusSapuan = pgTable("kasus_sapuan", {
    jenis: text("jenis").$type<Jenis>().primaryKey(),
    cobaPada: timestamp("coba_pada", { withTimezone: true }),
    okPada: timestamp("ok_pada", { withTimezone: true }),
    galat: text("galat"),
    /** Mati sampai kepala bagian melihat pratinjaunya dan menyalakannya (Q841); menjeda wajib beralasan (Q842). */
    aktif: boolean("aktif").notNull().default(false),
    ubah: jsonb("ubah").$type<{ nama: string; alasan: string; pada: string }>(),
});

/** Keluhan pelanggan (owner Q1080, Q777; 0071). Penanggung jawab dan batas waktunya = kasus jenis `keluhan` dengan kunci id keluhan. Aturan: lib/keluhan/aturan.ts; penulis tunggal lib/keluhan/db.ts. */
export const keluhan = pgTable("keluhan", {
    /** Dari klien, supaya kirim ulang tidak membuat keluhan kedua. */
    id: uuid("id").primaryKey(),
    nomor: text("nomor").notNull(),
    jenis: text("jenis").$type<JenisKeluhan>().notNull(),
    status: text("status").$type<StatusKeluhan>().notNull().default("diterima"),
    customerNo: text("customer_no").notNull(),
    kodeToko: text("kode_toko").notNull(),
    toko: text("toko").notNull(),
    divisi: text("divisi").notNull(),
    uraian: text("uraian").notNull(),
    sumber: text("sumber").$type<SumberKeluhan>().notNull(),
    fotoUrl: text("foto_url"),
    salesCode: text("sales_code"),
    /** Nota yang disebut pencatat; yang berlaku adalah `dokumenNo`, dipastikan penanggung jawab. */
    notaUsulan: text("nota_usulan").notNull().default(""),
    pelaporId: text("pelapor_id").notNull(),
    pelaporNama: text("pelapor_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull(),
    putaran: integer("putaran").notNull().default(1),
    dokumenJenis: text("dokumen_jenis").$type<DokumenKeluhan>(),
    dokumenNo: text("dokumen_no").notNull().default(""),
    hasil: text("hasil").$type<HasilKeluhan>(),
    keputusan: text("keputusan").notNull().default(""),
    diputusId: text("diputus_id"),
    diputusNama: text("diputus_nama"),
    diputusPada: timestamp("diputus_pada", { withTimezone: true }),
    pelaksanaan: text("pelaksanaan").notNull().default(""),
    dilaksanakanId: text("dilaksanakan_id"),
    dilaksanakanNama: text("dilaksanakan_nama"),
    dilaksanakanPada: timestamp("dilaksanakan_pada", { withTimezone: true }),
    jawabanToko: text("jawaban_toko").notNull().default(""),
    dijawabId: text("dijawab_id"),
    dijawabNama: text("dijawab_nama"),
    ditutupPada: timestamp("ditutup_pada", { withTimezone: true }),
}, (t) => [
    unique("uq_keluhan_nomor").on(t.nomor),
    index("idx_keluhan_terbuka").on(t.dibuatPada).where(sql`status IN ('diterima', 'diputuskan', 'dilaksanakan')`),
    index("idx_keluhan_toko").on(t.kodeToko, t.divisi, t.dibuatPada.desc()),
]);
export const keluhanEvent = pgTable("keluhan_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    keluhanId: uuid("keluhan_id").notNull().references(() => keluhan.id),
    aksi: text("aksi").notNull(),
    isi: text("isi").notNull().default(""),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull(),
}, (t) => [index("idx_keluhan_event").on(t.keluhanId, t.id)]);

/** Kewajiban program per toko (owner Q1092, Q217; 0072). Aturan: lib/program-toko/aturan.ts; penulis tunggal lib/program-toko/db.ts. Tidak memberi potongan dan tidak mengubah promo_rule. */
export const programToko = pgTable("program_toko", {
    /** Dari klien, supaya kirim ulang tidak membuat program kedua. */
    id: uuid("id").primaryKey(),
    nomor: text("nomor").notNull(),
    jenis: text("jenis").$type<JenisProgram>().notNull(),
    principal: text("principal").notNull(),
    /** Nomor surat principal, atau dasar programnya bila tidak bersurat. */
    surat: text("surat").notNull(),
    nama: text("nama").notNull(),
    kewajiban: text("kewajiban").notNull(),
    manfaat: text("manfaat").notNull().default(""),
    buktiMinta: text("bukti_minta").notNull().default(""),
    tiapBulan: boolean("tiap_bulan").notNull().default(false),
    dari: date("dari").notNull(),
    sampai: date("sampai").notNull(),
    /** Target tiap toko; hanya jenis pembelian. */
    target: numeric("target", { precision: 18, scale: 2, mode: "number" }),
    satuan: text("satuan").$type<Satuan>(),
    /** Kosong = semua barang principal itu. */
    barang: text("barang").array().notNull().default([]),
    dibuatId: text("dibuat_id").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull(),
    dihentikanPada: timestamp("dihentikan_pada", { withTimezone: true }),
    dihentikanNama: text("dihentikan_nama"),
    dihentikanSebab: text("dihentikan_sebab").notNull().default(""),
}, (t) => [unique("uq_program_toko_nomor").on(t.nomor), index("idx_program_toko_masa").on(t.principal, t.sampai)]);
export const programTokoPeserta = pgTable("program_toko_peserta", {
    programId: uuid("program_id").notNull().references(() => programToko.id),
    /** Kode toko tanpa akhiran divisi (C-AB01). */
    kodeToko: text("kode_toko").notNull(),
    nama: text("nama").notNull(),
    ditambahPada: timestamp("ditambah_pada", { withTimezone: true }).notNull(),
    dikeluarkanPada: timestamp("dikeluarkan_pada", { withTimezone: true }),
}, (t) => [primaryKey({ name: "program_toko_peserta_pkey", columns: [t.programId, t.kodeToko] }), index("idx_program_toko_peserta").on(t.kodeToko).where(sql`dikeluarkan_pada IS NULL`)]);
export const programTokoBukti = pgTable("program_toko_bukti", {
    id: uuid("id").primaryKey(),
    programId: uuid("program_id").notNull(),
    kodeToko: text("kode_toko").notNull(),
    /** '' = cukup sekali; 'YYYY-MM' = bukti bulan itu. */
    masa: text("masa").notNull().default(""),
    status: text("status").$type<StatusBukti>().notNull().default("menunggu"),
    fotoUrl: text("foto_url").notNull(),
    /** Sidik gambar 64 bit, untuk mengenali foto yang dipakai berulang. */
    sidik: text("sidik").notNull(),
    /** Bukti lain yang gambarnya mirip; kosong = tidak ada. Tanda untuk pemeriksa, bukan penolakan. */
    mirip: text("mirip").notNull().default(""),
    keterangan: text("keterangan").notNull().default(""),
    sumber: text("sumber").$type<"kunjungan" | "kantor">().notNull(),
    salesCode: text("sales_code"),
    dikirimId: text("dikirim_id").notNull(),
    dikirimNama: text("dikirim_nama").notNull(),
    dikirimPada: timestamp("dikirim_pada", { withTimezone: true }).notNull(),
    diperiksaId: text("diperiksa_id"),
    diperiksaNama: text("diperiksa_nama"),
    diperiksaPada: timestamp("diperiksa_pada", { withTimezone: true }),
    alasan: text("alasan").notNull().default(""),
}, (t) => [
    foreignKey({ name: "fk_program_toko_bukti", columns: [t.programId, t.kodeToko], foreignColumns: [programTokoPeserta.programId, programTokoPeserta.kodeToko] }),
    unique("uq_program_toko_foto").on(t.fotoUrl),
    uniqueIndex("uq_program_toko_bukti").on(t.programId, t.kodeToko, t.masa).where(sql`status <> 'ditolak'`),
]);
export const programTokoEvent = pgTable("program_toko_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    programId: uuid("program_id").notNull().references(() => programToko.id),
    kodeToko: text("kode_toko").notNull().default(""),
    aksi: text("aksi").notNull(),
    isi: text("isi").notNull().default(""),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull(),
}, (t) => [index("idx_program_toko_event").on(t.programId, t.id)]);

/** Materi jualan yang sah untuk menjawab keberatan toko (owner Q61, 0073). Isinya tidak pernah diubah; perbaikan = baris baru yang `mengganti` baris lama. */
export const materiJualan = pgTable("materi_jualan", {
    id: uuid("id").primaryKey(),
    principal: text("principal").notNull(),
    keberatan: text("keberatan").array().notNull(),
    judul: text("judul").notNull(),
    isi: text("isi").notNull(),
    sumber: text("sumber").notNull(),
    dari: date("dari").notNull(),
    sampai: date("sampai"),
    mengganti: uuid("mengganti"),
    status: text("status").notNull().default("menunggu"),
    dibuatId: text("dibuat_id").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull(),
    diputusId: text("diputus_id"),
    diputusNama: text("diputus_nama"),
    diputusPada: timestamp("diputus_pada", { withTimezone: true }),
    alasan: text("alasan").notNull().default(""),
}, (t) => [index("idx_materi_jualan").on(t.principal, t.status)]);

// ---- Alur toko NKA (owner Q1154, 0074). Riwayat perubahannya di kontrol_audit_log.
/** Satu jaringan toko (key account): urusan kantor pusat, gudang, dan outletnya menempel di sini. */
export const nkaAkun = pgTable("nka_akun", {
    id: uuid("id").primaryKey(),
    nama: text("nama").notNull(),
    pjId: text("pj_id").notNull(),
    pjNama: text("pj_nama").notNull(),
    dibuatId: text("dibuat_id").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex("idx_nka_akun_nama").on(sql`upper(${t.nama})`)]);
export const nkaTitik = pgTable("nka_titik", {
    id: uuid("id").primaryKey(),
    akunId: uuid("akun_id").notNull(),
    jenis: text("jenis").$type<JenisTitik>().notNull(),
    nama: text("nama").notNull(),
    alamat: text("alamat").notNull().default(""),
    aktif: boolean("aktif").notNull().default(true),
    dibuatId: text("dibuat_id").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex("idx_nka_titik_nama").on(t.akunId, sql`upper(${t.nama})`).where(sql`${t.aktif}`)]);
/** Titik ke kode Accurate, atau outlet ke gudang pemasoknya. Hanya yang `sah` (diperiksa orang lain) dipakai membaca transaksi. */
export const nkaHubungan = pgTable("nka_hubungan", {
    id: uuid("id").primaryKey(),
    titikId: uuid("titik_id").notNull(),
    jenis: text("jenis").$type<"kode" | "gudang">().notNull(),
    kodeToko: text("kode_toko"),
    gudangId: uuid("gudang_id"),
    status: text("status").$type<StatusHubungan>().notNull().default("menunggu"),
    alasan: text("alasan").notNull().default(""),
    dibuatId: text("dibuat_id").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull(),
    gantiId: text("ganti_id"),
    gantiNama: text("ganti_nama"),
    diputusId: text("diputus_id"),
    diputusNama: text("diputus_nama"),
    diputusPada: timestamp("diputus_pada", { withTimezone: true }),
}, (t) => [uniqueIndex("idx_nka_hubungan_titik").on(t.titikId, t.jenis).where(sql`status IN ('menunggu', 'sah')`), uniqueIndex("idx_nka_hubungan_kode").on(t.kodeToko).where(sql`jenis = 'kode' AND status IN ('menunggu', 'sah')`)]);
/** Pekerjaan di kantor pusat jaringan toko; principal '' = semua principal. */
export const nkaUrusan = pgTable("nka_urusan", {
    id: uuid("id").primaryKey(),
    akunId: uuid("akun_id").notNull(),
    jenis: text("jenis").$type<JenisUrusan>().notNull(),
    principal: text("principal").notNull().default(""),
    judul: text("judul").notNull(),
    barang: text("barang").array().notNull().default(sql`'{}'::text[]`),
    pjId: text("pj_id").notNull(),
    pjNama: text("pj_nama").notNull(),
    batas: date("batas").notNull(),
    status: text("status").$type<StatusUrusan>().notNull().default("dikerjakan"),
    catatan: text("catatan").notNull().default(""),
    dokumen: text("dokumen").notNull().default(""),
    putusTanggal: date("putus_tanggal"),
    berlakuSampai: date("berlaku_sampai"),
    dibuatId: text("dibuat_id").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull(),
    diubahPada: timestamp("diubah_pada", { withTimezone: true }).notNull(),
}, (t) => [index("idx_nka_urusan").on(t.akunId, t.status)]);
/** Satu kali cek satu outlet untuk satu principal; tidak pernah diubah (perbaikan = cek baru). */
export const nkaCek = pgTable("nka_cek", {
    id: uuid("id").primaryKey(),
    titikId: uuid("titik_id").notNull(),
    principal: text("principal").notNull(),
    tanggal: date("tanggal").notNull(),
    isi: jsonb("isi").$type<{ butir: string; hasil: string; catatan: string | null; fotoUrl: string | null }[]>().notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    akurasi: doublePrecision("akurasi").notNull(),
    olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull(),
}, (t) => [index("idx_nka_cek").on(t.titikId, t.principal, t.tanggal)]);

// ---- Gudang (owner Q148-Q161, Q170-Q173, Q192, Q195; 0075). Riwayat perubahannya di kontrol_audit_log. Jumlah selalu dalam satuan dasar.
const banyak = (n: string) => numeric(n, { precision: 18, scale: 4, mode: "number" });
const waktu = (n: string) => timestamp(n, { withTimezone: true });
export const gudangRak = pgTable("gudang_rak", {
    id: uuid("id").primaryKey(),
    gudang: text("gudang").notNull(),
    zona: text("zona").notNull(),
    kode: text("kode").notNull(),
    aktif: boolean("aktif").notNull().default(true),
    diubahNama: text("diubah_nama").notNull(),
    diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [uniqueIndex("idx_gudang_rak").on(t.gudang, t.kode)]);
/** kategori '' = seluruh divisi; aturan kategori menang atas aturan divisinya. */
export const gudangAturan = pgTable("gudang_aturan", {
    divisi: text("divisi").notNull(),
    kategori: text("kategori").notNull().default(""),
    wajibTanggal: boolean("wajib_tanggal").notNull(),
    wajibBatch: boolean("wajib_batch").notNull(),
    ingatHari: integer("ingat_hari").notNull(),
    tumpukHari: integer("tumpuk_hari").notNull(),
    diubahNama: text("diubah_nama").notNull(),
    diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [primaryKey({ name: "gudang_aturan_pkey", columns: [t.divisi, t.kategori] })]);
/** Barang layak jual. `sisa` hanya turun, mengikuti stok Accurate (lib/gudang/cermin susutkan). */
export const gudangIsi = pgTable("gudang_isi", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gudang: text("gudang").notNull(),
    itemNo: text("item_no").notNull(),
    rakId: uuid("rak_id"),
    kedaluwarsa: date("kedaluwarsa"),
    batch: text("batch").notNull().default(""),
    jumlah: banyak("jumlah"),
    sisa: banyak("sisa"),
    tutup: boolean("tutup").notNull().default(false),
    lepas: boolean("lepas").notNull().default(false),
    masuk: date("masuk").notNull(),
    sumber: text("sumber").$type<"datang" | "hitung" | "periksa" | "letak">().notNull(),
    datangId: uuid("datang_id"),
    olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(),
    pada: waktu("pada").notNull(),
    kirimId: uuid("kirim_id"),
}, (t) => [index("idx_gudang_isi").on(t.gudang, t.itemNo).where(sql`NOT ${t.tutup}`), index("idx_gudang_isi_datang").on(t.datangId).where(sql`${t.datangId} IS NOT NULL`), uniqueIndex("uq_gudang_isi_kirim").on(t.kirimId).where(sql`${t.kirimId} IS NOT NULL`)]);
export const gudangMasalah = pgTable("gudang_masalah", {
    id: uuid("id").primaryKey(),
    gudang: text("gudang").notNull(),
    itemNo: text("item_no").notNull(),
    rakId: uuid("rak_id"),
    jumlah: banyak("jumlah").notNull(),
    sebab: text("sebab").$type<SebabMasalah>().notNull(),
    kedaluwarsa: date("kedaluwarsa"),
    batch: text("batch").notNull().default(""),
    catatan: text("catatan").notNull().default(""),
    foto: text("foto"),
    datangId: uuid("datang_id"),
    status: text("status").$type<StatusMasalah>().notNull().default("menunggu"),
    laporId: text("lapor_id").notNull(),
    laporNama: text("lapor_nama").notNull(),
    laporPada: waktu("lapor_pada").notNull(),
    tujuan: text("tujuan").$type<TujuanMasalah>(),
    putusCatatan: text("putus_catatan").notNull().default(""),
    putusId: text("putus_id"),
    putusNama: text("putus_nama"),
    putusPada: waktu("putus_pada"),
    dokumen: text("dokumen"),
    selesaiNama: text("selesai_nama"),
    selesaiPada: waktu("selesai_pada"),
}, (t) => [index("idx_gudang_masalah").on(t.gudang, t.itemNo).where(sql`${t.status} IN ('menunggu', 'tidak_layak')`), index("idx_gudang_masalah_datang").on(t.datangId).where(sql`${t.datangId} IS NOT NULL`)]);
export const gudangDatang = pgTable("gudang_datang", {
    id: uuid("id").primaryKey(),
    gudang: text("gudang").notNull(),
    divisi: text("divisi").notNull(),
    tanggal: date("tanggal").notNull(),
    suratJalan: text("surat_jalan").notNull().default(""),
    catatan: text("catatan").notNull().default(""),
    lpbId: bigint("lpb_id", { mode: "number" }),
    lpbNo: text("lpb_no"),
    status: text("status").$type<StatusDatang>().notNull().default("tunggu"),
    penyebab: text("penyebab").$type<Penyebab>(),
    tuntasCatatan: text("tuntas_catatan"),
    tuntasNama: text("tuntas_nama"),
    tuntasPada: waktu("tuntas_pada"),
    olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(),
    pada: waktu("pada").notNull(),
}, (t) => [uniqueIndex("uq_gudang_datang_lpb").on(t.lpbId).where(sql`${t.lpbId} IS NOT NULL`), index("idx_gudang_datang").on(t.gudang, t.tanggal)]);
export const gudangDatangBarang = pgTable("gudang_datang_barang", {
    datangId: uuid("datang_id").notNull(),
    baris: integer("baris").notNull(),
    itemNo: text("item_no"),
    sementaraId: bigint("sementara_id", { mode: "number" }),
    nama: text("nama").notNull(),
    baik: banyak("baik").notNull(),
    masalah: banyak("masalah").notNull(),
    sebab: text("sebab").$type<SebabMasalah>(),
    kedaluwarsa: date("kedaluwarsa"),
    batch: text("batch").notNull().default(""),
    rakId: uuid("rak_id"),
}, (t) => [primaryKey({ name: "gudang_datang_barang_pkey", columns: [t.datangId, t.baris] }), index("idx_gudang_datang_barang").on(t.itemNo)]);
export const gudangHitung = pgTable("gudang_hitung", {
    id: uuid("id").primaryKey(),
    gudang: text("gudang").notNull(),
    nama: text("nama").notNull(),
    status: text("status").$type<"berjalan" | "selesai">().notNull().default("berjalan"),
    catatan: text("catatan").notNull().default(""),
    dibuatId: text("dibuat_id").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: waktu("dibuat_pada").notNull(),
    selesaiNama: text("selesai_nama"),
    selesaiPada: waktu("selesai_pada"),
});
/** `mulai_*` = saat hitungan yang sedang berjalan dibuka, untuk mengenali transaksi di tengah hitungan (Q172). `selisih` = fisik dikurangi stok Accurate. */
export const gudangHitungBarang = pgTable("gudang_hitung_barang", {
    hitungId: uuid("hitung_id").notNull(),
    itemNo: text("item_no").notNull(),
    dasar: text("dasar").notNull(),
    status: text("status").$type<StatusBarangHitung>().notNull().default("belum"),
    dariPutaran: smallint("dari_putaran").notNull().default(1),
    selisih: banyak("selisih"),
    mulaiId: text("mulai_id"),
    mulaiNama: text("mulai_nama"),
    mulaiPada: waktu("mulai_pada"),
    mulaiStok: banyak("mulai_stok"),
    sebab: text("sebab"),
    sebabId: text("sebab_id"),
    sebabNama: text("sebab_nama"),
    setujuId: text("setuju_id"),
    setujuNama: text("setuju_nama"),
    setujuPada: waktu("setuju_pada"),
    dokumen: text("dokumen"),
    dokumenNama: text("dokumen_nama"),
    dokumenPada: waktu("dokumen_pada"),
}, (t) => [primaryKey({ name: "gudang_hitung_barang_pkey", columns: [t.hitungId, t.itemNo] }), index("idx_gudang_hitung_barang").on(t.itemNo)]);
/** Satu hitungan satu orang; tidak pernah diubah. */
export const gudangHitungCatat = pgTable("gudang_hitung_catat", {
    id: uuid("id").primaryKey(),
    hitungId: uuid("hitung_id").notNull(),
    itemNo: text("item_no").notNull(),
    putaran: smallint("putaran").notNull(),
    jumlah: banyak("jumlah").notNull(),
    disiapkan: banyak("disiapkan").notNull(),
    stok: banyak("stok").notNull(),
    bergerak: banyak("bergerak").notNull(),
    rincian: jsonb("rincian").$type<RincianHitung[]>().notNull(),
    olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(),
    pada: waktu("pada").notNull(),
}, (t) => [uniqueIndex("uq_gudang_hitung_catat").on(t.hitungId, t.itemNo, t.putaran)]);
export const gudangBarcode = pgTable("gudang_barcode", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    barcode: text("barcode").notNull(),
    itemNo: text("item_no").notNull(),
    satuan: text("satuan").notNull(),
    status: text("status").$type<"menunggu" | "sah" | "ditolak">().notNull().default("menunggu"),
    usulId: text("usul_id").notNull(),
    usulNama: text("usul_nama").notNull(),
    usulPada: waktu("usul_pada").notNull(),
    putusId: text("putus_id"),
    putusNama: text("putus_nama"),
    putusPada: waktu("putus_pada"),
}, (t) => [uniqueIndex("uq_gudang_barcode").on(t.barcode, t.itemNo).where(sql`${t.status} <> 'ditolak'`)]);
/** Cermin barang LPB (faktur pembelian) Accurate, jumlahnya dalam satuan dasar. */
export const gudangLpb = pgTable("gudang_lpb", {
    lpbId: bigint("lpb_id", { mode: "number" }).notNull(),
    barisId: bigint("baris_id", { mode: "number" }).notNull(),
    nomor: text("nomor").notNull(),
    tanggal: date("tanggal").notNull(),
    pemasok: text("pemasok").notNull().default(""),
    divisi: text("divisi").notNull().default(""),
    gudang: text("gudang").notNull(),
    itemNo: text("item_no").notNull(),
    nama: text("nama").notNull(),
    jumlah: banyak("jumlah").notNull(),
    po: text("po").notNull().default(""),
    /** Per satuan terkecil sebelum PPN; NULL = dibaca sebelum 0077. */
    harga: banyak("harga"),
    dibacaPada: waktu("dibaca_pada").notNull(),
    berubahPada: waktu("berubah_pada").notNull(),
}, (t) => [primaryKey({ name: "gudang_lpb_pkey", columns: [t.lpbId, t.barisId] }), index("idx_gudang_lpb_tanggal").on(t.tanggal, t.gudang), index("idx_gudang_lpb_barang").on(t.itemNo, t.tanggal)]);
/** Cermin pindah gudang Accurate (dokumen pengirimannya saja). */
export const gudangPindah = pgTable("gudang_pindah", {
    id: bigint("id", { mode: "number" }).primaryKey(),
    nomor: text("nomor").notNull(),
    tanggal: date("tanggal").notNull(),
    asal: text("asal").notNull(),
    tujuan: text("tujuan").notNull(),
    status: text("status").notNull(),
    keterangan: text("keterangan").notNull().default(""),
    barang: jsonb("barang").$type<BarisPindah[]>().notNull(),
    dibacaPada: waktu("dibaca_pada").notNull(),
}, (t) => [index("idx_gudang_pindah").on(t.tanggal)]);
export const gudangPindahTerima = pgTable("gudang_pindah_terima", {
    id: uuid("id").primaryKey(),
    pindahId: bigint("pindah_id", { mode: "number" }).notNull(),
    barang: jsonb("barang").$type<BarisTerima[]>().notNull(),
    cocok: boolean("cocok").notNull(),
    catatan: text("catatan").notNull().default(""),
    olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(),
    pada: waktu("pada").notNull(),
}, (t) => [index("idx_gudang_pindah_terima").on(t.pindahId, t.pada)]);
/** Stok gudang selain gudang utama; gudang utama tetap di item.quantity. */
export const gudangStok = pgTable("gudang_stok", {
    gudang: text("gudang").notNull(),
    itemNo: text("item_no").notNull(),
    jumlah: banyak("jumlah").notNull(),
    dibacaPada: waktu("dibaca_pada").notNull(),
}, (t) => [primaryKey({ name: "gudang_stok_pkey", columns: [t.gudang, t.itemNo] }), index("idx_gudang_stok_barang").on(t.itemNo)]);

// ---------------------------------------------------------------- pembelian barang dagangan (0077, lib/pembelian)
/** Pesanan ke principal, dicatat saat dikirim. Yang diterima dan ditagihkan dibaca dari gudang_datang dan gudang_lpb, tidak disalin ke sini. */
export const beliPesanan = pgTable("beli_pesanan", {
    id: uuid("id").primaryKey(),
    nomor: text("nomor").notNull(),
    divisi: text("divisi").notNull(),
    pemasok: text("pemasok").notNull(),
    sumber: text("sumber").$type<SumberBeli>().notNull(),
    nomorLuar: text("nomor_luar").notNull().default(""),
    tanggal: date("tanggal").notNull(),
    janji: date("janji"),
    status: text("status").$type<StatusPesanan>().notNull().default("dipesan"),
    catatan: text("catatan").notNull().default(""),
    olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(),
    pada: waktu("pada").notNull(),
    konfirmasiNama: text("konfirmasi_nama"),
    konfirmasiPada: waktu("konfirmasi_pada"),
    tutupAlasan: text("tutup_alasan"),
    tutupNama: text("tutup_nama"),
    tutupPada: waktu("tutup_pada"),
}, (t) => [unique("uq_beli_pesanan_nomor").on(t.nomor), index("idx_beli_pesanan").on(t.tanggal)]);
/** Jumlah tiap tahap tidak saling menimpa (Q457), satuan terkecil. `harga` = yang disepakati, sebelum PPN. */
export const beliBaris = pgTable("beli_baris", {
    pesananId: uuid("pesanan_id").notNull(),
    baris: integer("baris").notNull(),
    itemNo: text("item_no"),
    sementaraId: bigint("sementara_id", { mode: "number" }),
    nama: text("nama").notNull(),
    saran: banyak("saran"),
    dipesan: banyak("dipesan").notNull(),
    dikonfirmasi: banyak("dikonfirmasi"),
    dibatalkan: banyak("dibatalkan").notNull().default(0),
    gantiItemNo: text("ganti_item_no"),
    harga: banyak("harga"),
    /** ALASAN_BEDA; '' = sama dengan saran, atau tidak berasal dari saran. */
    alasan: text("alasan").$type<AlasanBeda | "">().notNull().default(""),
}, (t) => [primaryKey({ name: "beli_baris_pkey", columns: [t.pesananId, t.baris] }), index("idx_beli_baris_barang").on(t.itemNo)]);
/** Pesanan satu LPB yang ditentukan orang; NULL = bukan dari pesanan mana pun. `aktif` false = kembali dipasangkan sendiri. */
export const beliLpb = pgTable("beli_lpb", {
    lpbId: bigint("lpb_id", { mode: "number" }).primaryKey(),
    pesananId: uuid("pesanan_id"),
    aktif: boolean("aktif").notNull().default(true),
    olehNama: text("oleh_nama").notNull(),
    pada: waktu("pada").notNull(),
});
export const beliAturan = pgTable("beli_aturan", {
    jenis: text("jenis").$type<JenisAturan>().notNull(),
    kode: text("kode").notNull(),
    kebutuhanHari: integer("kebutuhan_hari"),
    pengamanHari: integer("pengaman_hari"),
    kirimHari: integer("kirim_hari"),
    minimum: banyak("minimum"),
    kelipatan: banyak("kelipatan"),
    minimumNilai: numeric("minimum_nilai", { precision: 18, scale: 2, mode: "number" }),
    berhenti: boolean("berhenti").notNull().default(false),
    alasan: text("alasan").notNull().default(""),
    bandingItemNo: text("banding_item_no"),
    bandingPersen: integer("banding_persen"),
    diubahNama: text("diubah_nama").notNull(),
    diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [primaryKey({ name: "beli_aturan_pkey", columns: [t.jenis, t.kode] })]);
export const beliTarget = pgTable("beli_target", {
    divisi: text("divisi").notNull(),
    bulan: text("bulan").notNull(),
    nilai: numeric("nilai", { precision: 18, scale: 2, mode: "number" }).notNull(),
    diubahNama: text("diubah_nama").notNull(),
    diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [primaryKey({ name: "beli_target_pkey", columns: [t.divisi, t.bulan] })]);
/** Salinan PO Accurate yang belum selesai; yang sudah selesai dibuang. */
export const beliPo = pgTable("beli_po", {
    id: bigint("id", { mode: "number" }).primaryKey(),
    nomor: text("nomor").notNull(),
    tanggal: date("tanggal").notNull(),
    pemasok: text("pemasok").notNull().default(""),
    status: text("status").notNull(),
    keterangan: text("keterangan").notNull().default(""),
    barang: jsonb("barang").$type<BarisPo[]>().notNull(),
    dibacaPada: waktu("dibaca_pada").notNull(),
});

/** Barang tiap retur Accurate; sales_return ditimpa daftar tanpa rincian. `total` = nilai retur saat barangnya dibaca; bila berbeda dari sales_return, barangnya dibaca lagi. */
export const returBarang = pgTable("retur_barang", {
    returId: bigint("retur_id", { mode: "number" }).primaryKey(),
    total: doublePrecision("total").notNull(),
    barang: jsonb("barang").$type<{ no: string; dpp: number; qty: number; disc?: string; pot?: number; ket?: string }[]>().notNull(),
    /** 0095: diskon rupiah tingkat retur dan keterangannya. Kosong (NULL) = dibaca sebelum keduanya disimpan, jadi dibaca ulang di belakang layar. */
    diskon: doublePrecision("diskon"),
    keterangan: text("keterangan"),
    diambilPada: timestamp("diambil_pada", { withTimezone: true }).notNull().defaultNow(),
});

/** 0079: pembelian dan retur toko di sistem sebelum Accurate, per barang Accurate (lib/retur/sisa-db). Diisi sekali dari luar aplikasi. */
export const riwayatLama = pgTable("riwayat_lama", {
    custCode: text("cust_code").notNull(),
    itemNo: text("item_no").notNull(),
    principle: text("principle").notNull(),
    /** [nomor, tanggal, jumlah satuan terkecil], urut tanggal. */
    faktur: json("faktur").$type<[string, string, number][]>().notNull(),
    diretur: numeric("diretur", { precision: 16, scale: 4, mode: "number" }).notNull().default(0),
}, (t) => [primaryKey({ columns: [t.custCode, t.itemNo] }), check("riwayat_lama_isi", sql`json_typeof(${t.faktur}) = 'array' AND ${t.diretur} >= 0`)]);

export const promoLetterOcr = pgTable("promo_letter_ocr", {
    sourceHash: text("source_hash").notNull(),
    model: text("model").notNull(),
    pipelineVersion: text("pipeline_version").notNull(),
    result: jsonb("result").notNull(),
    pageCount: integer("page_count").notNull().default(0),
    createdBy: text("created_by").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    primaryKey({ columns: [t.sourceHash, t.model, t.pipelineVersion] }),
]);

// Pernyataan manusia bahwa sebuah SO BUKAN order ganda, meski gerbang kemiripan menahannya.
// Kuncinya (principal, so_no) dan bukan id batch: berkas yang sama bisa diunggah ulang dengan
// id batch baru, sedangkan SO-nya tetap SO yang itu juga — dan konfirmasi yang harus diulang
// tiap unggahan akan ditekan tanpa dibaca.
export const orderDupeAck = pgTable("order_dupe_ack", {
    principal: text("principal").notNull(),
    soNo: text("so_no").notNull(),
    /** Alasan yang ditahan saat dikonfirmasi; jejaknya, bukan sekadar tanda tangan. */
    reason: text("reason").notNull().default(""),
    note: text("note").notNull().default(""),
    confirmedBy: text("confirmed_by").notNull().default(""),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    primaryKey({ columns: [t.principal, t.soNo] }),
]);

// Jejak APPEND-ONLY pencabutan keputusan manusia (audit desain 001 No 6 dan 18, owner 27 Okt 2026): baris yang dicabut dari
// invoice_verify_note / order_dupe_ack disalin utuh bersama alasannya, dalam transaksi yang SAMA dengan DELETE-nya. jenis = nama
// tabel asal; kunci = "<order_id>|<jenis>" atau "<principal>|<so_no>". Tanpa FK: jejak bertahan walau barisnya sudah tidak ada.
// Role aplikasi hanya SELECT/INSERT. SQL: migrate-pg `pencabutan_log`, db/migrations/0038_pencabutan_log.sql.
export const pencabutanLog = pgTable("pencabutan_log", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    jenis: text("jenis").notNull(),
    kunci: text("kunci").notNull(),
    barisLama: jsonb("baris_lama").notNull(),
    alasan: text("alasan").notNull(),
    oleh: text("oleh").notNull(),
    waktu: timestamp("waktu", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_pencabutan_log_kunci").on(t.jenis, t.kunci, t.id),
    check("pencabutan_log_jenis", sql`${t.jenis} IN ('invoice_verify_note', 'order_dupe_ack')`),
    check("pencabutan_log_alasan", sql`btrim(${t.alasan}) <> ''`),
]);

// Keputusan manusia atas potongan TAK BERTUAN pada faktur Accurate yang dibuat di luar web
// (menu Normalisasi Diskon, db/migrations/0022). `amount` diadu saat rekap: faktur yang berubah
// sesudah diputuskan membuat keputusannya tidak dipakai.
export const discountNormalization = pgTable("discount_normalization", {
    lineKey: text("line_key").notNull(),
    positions: text("positions").notNull(),
    bucket: text("bucket").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    percent: numeric("percent", { precision: 9, scale: 4 }).notNull().default("0"),
    invoiceNo: text("invoice_no").notNull().default(""),
    invoiceId: text("invoice_id").notNull().default(""),
    transDate: date("trans_date"),
    customerNo: text("customer_no").notNull().default(""),
    itemCode: text("item_code").notNull().default(""),
    /**
     * `promo_rule.id` yang menjadi dasar keputusan (db/migrations/0025). Wajib sejak 1 Okt 2026;
     * NULL = keputusan lama; rekap TIDAK memakainya (keputusan pengguna 2 Okt 2026). Tanpa FK: impor ulang mengganti id aturan, dan aturan yang
     * hilang membuat keputusannya tidak dipakai rekap — bukan menghapusnya atau menahan impor.
     */
    promoRuleId: bigint("promo_rule_id", { mode: "number" }),
    /** Kunci alami aturan dasar (`kunciAturan`): rujukan UTAMA, bertahan saat impor mengganti id. */
    promoRuleKey: text("promo_rule_key"),
    note: text("note").notNull().default(""),
    decidedBy: text("decided_by").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    primaryKey({ columns: [t.lineKey, t.positions] }),
    index("idx_discount_normalization_date").on(t.transDate),
    check("discount_normalization_bucket", sql`${t.bucket} IN ('principal', 'distributor')`),
]);

// Master cabang Accurate. Penomoran faktur Accurate berjalan PER CABANG, dan harga jual
// juga per cabang, jadi id cabang di sini adalah id milik Accurate — bukan id lokal.
export const branch = pgTable("branch", {
    id: bigint("id", { mode: "number" }).primaryKey(),
    name: text("name").notNull(),
    defaultBranch: boolean("default_branch").notNull().default(false),
    suspended: boolean("suspended").notNull().default(false),
    // Seri penomoran Faktur Penjualan milik cabang ini. Accurate TIDAK menyimpan kaitan
    // cabang<->penomoran (auto-number/list.do tanpa field cabang, detail.do 404), jadi
    // pasangannya disimpan di sini. NULL = belum dipetakan; jalur faktur menolaknya.
    siAutoNumberId: bigint("si_auto_number_id", { mode: "number" }),
    rawData: jsonb("raw_data"),
    lastUpdate: text("last_update"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_branch_synced_at").on(t.syncedAt, t.id)
]);

// Master satuan Accurate. Ruang id-nya SAMA dengan `item.unitNId` (dibuktikan live
// 2026-09-09: PCS=50, KRT=100 di kedua sumber), jadi ini sumber `itemUnitId` baris faktur.
// Unggahan laporan integrasi principal. `report_*` = bukti apa adanya dari principal,
// `qty/unit/price` = hasil aturan satuan; keduanya disimpan karena gerbang membandingkannya.
export const principalOrderBatch = pgTable("principal_order_batch", {
    id: text("id").primaryKey(),
    principal: text("principal").notNull(),
    fileName: text("file_name").notNull(),
    fileHash: text("file_hash").notNull(),
    branch: text("branch").notNull().default(""),
    period: text("period").notNull().default(""),
    lineCount: integer("line_count").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    issues: jsonb("issues").notNull().default([]),
    status: text("status").notNull().default("parsed"),
    uploadedBy: text("uploaded_by").notNull().default(""),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    okCount: integer("ok_count").notNull().default(0),
    reviewCount: integer("review_count").notNull().default(0),
});

export const principalOrderLine = pgTable("principal_order_line", {
    batchId: text("batch_id").notNull(),
    rowNumber: integer("row_number").notNull(),
    soNo: text("so_no").notNull(),
    soDate: date("so_date"),
    soStatus: text("so_status").notNull().default(""),
    customerCode: text("customer_code").notNull().default(""),
    customerName: text("customer_name").notNull().default(""),
    customerType: text("customer_type").notNull().default(""),
    salesmanCode: text("salesman_code").notNull().default(""),
    productCode: text("product_code").notNull().default(""),
    productName: text("product_name").notNull().default(""),
    reportQty: numeric("report_qty").notNull().default("0"),
    reportPrice: numeric("report_price").notNull().default("0"),
    reportGross: numeric("report_gross").notNull().default("0"),
    reportDiscount: numeric("report_discount").notNull().default("0"),
    reportPromo: numeric("report_promo").notNull().default("0"),
    reportNet: numeric("report_net").notNull().default("0"),
    qty: numeric("qty").notNull().default("0"),
    unit: text("unit").notNull().default(""),
    price: numeric("price").notNull().default("0"),
    discounts: jsonb("discounts").notNull().default([]),
    bonus: boolean("bonus").notNull().default(false),
    // Hasil validasi tahap 1 (migrasi 0009).
    itemCode: text("item_code"),
    customerNo: text("customer_no"),
    salesmanInternal: text("salesman_internal"),
    expectedPrice: numeric("expected_price"),
    priceSource: text("price_source"),
    discDistributor: numeric("disc_distributor").notNull().default("0"),
    discPrincipal: numeric("disc_principal").notNull().default("0"),
    discUnowned: numeric("disc_unowned").notNull().default("0"),
    status: text("status").notNull().default("pending"),
    findings: jsonb("findings").notNull().default([]),
}, (table) => ({
    pk: primaryKey({ columns: [table.batchId, table.rowNumber] }),
}));

// Terjemahan kode principal -> kode internal. Satu tabel untuk tiga jenis karena
// bentuknya sama; `unit`/`packSize` hanya terisi untuk kind='item'.
export const principalMapping = pgTable("principal_mapping", {
    principal: text("principal").notNull(),
    kind: text("kind").notNull(),
    sourceCode: text("source_code").notNull(),
    targetCode: text("target_code").notNull(),
    unit: text("unit"),
    packSize: numeric("pack_size"),
    note: text("note").notNull().default(""),
    updatedBy: text("updated_by").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
    pk: primaryKey({ columns: [table.principal, table.kind, table.sourceCode] }),
}));

export const accurateUnit = pgTable("accurate_unit", {
    id: bigint("id", { mode: "number" }).primaryKey(),
    name: text("name").notNull(),
    suspended: boolean("suspended").notNull().default(false),
    rawData: jsonb("raw_data"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
});

// Penomoran dokumen Accurate. `transactionType='SI'` = Faktur Penjualan, satu seri per
// principal di database ini (23 seri per probe 2026-09-09).
// Master pegawai Accurate. `number` TERBUKTI sama dengan kode salesman internal kita
// (M-IDW = id 4652 "KN2_IRDAWATI ALIM", dibuktikan live 2026-09-12), jadi `masterSalesmanId`
// pada faktur diturunkan dari sini — bukan diketik ulang ke mapping, yang akan basi diam-diam
// setiap kali sales berganti. `salesman` dan `suspended` menentukan siapa yang boleh dipasang.
export const accurateEmployee = pgTable("accurate_employee", {
    id: bigint("id", { mode: "number" }).primaryKey(),
    number: text("number").notNull().default(""),
    name: text("name").notNull().default(""),
    branchId: bigint("branch_id", { mode: "number" }),
    salesman: boolean("salesman").notNull().default(false),
    suspended: boolean("suspended").notNull().default(false),
    rawData: jsonb("raw_data"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_accurate_employee_number").on(t.number)
]);

export const accurateAutoNumber = pgTable("accurate_auto_number", {
    id: bigint("id", { mode: "number" }).primaryKey(),
    name: text("name").notNull(),
    transactionType: text("transaction_type").notNull().default(""),
    autoNumberType: text("auto_number_type").notNull().default(""),
    counterDigit: integer("counter_digit"),
    suspended: boolean("suspended").notNull().default(false),
    rawData: jsonb("raw_data"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_auto_number_type").on(t.transactionType, t.name)
]);

export const customer = pgTable("customer", {
    id: bigint("id", { mode: "number" }).primaryKey(), // Accurate's internal numeric ID
    customerNo: text("customerNo").notNull(),
    name: text("name").notNull(),
    // Audit F3: real — saldo piutang bisa desimal
    balance: doublePrecision("balance"),
    // Verifikasi live 2026-07-28 via /api/customer/list.do?fields=...
    // Kolom modul Rekapan Nota (lihat db/migrations/0002_rekapan_nota.sql)
    area: text("area"),
    grupAll: text("grup_all"),
    grupGdi: text("grup_gdi"),
    alamat: text("alamat"),
    creditLimitEnabled: boolean("credit_limit_enabled"), // customerLimitAmount
    creditLimitAmount: doublePrecision("credit_limit_amount"), // customerLimitAmountValue
    creditAgeLimitEnabled: boolean("credit_age_limit_enabled"), // customerLimitAge
    creditAgeLimitDays: integer("credit_age_limit_days"), // customerLimitAgeValue
    // Penentu tier harga: dicocokkan ke item_selling_price.price_category_id
    priceCategoryId: bigint("price_category_id", { mode: "number" }),
    priceCategoryName: text("price_category_name"),
    // TIPE OUTLET (customer-category Accurate: TT, MT, NKA, KANVAS, MOTORIST, BTL,
    // INDOGROSIR, EKSPEDISI, Umum). Beda master dari priceCategory di atas walau beberapa
    // namanya kebetulan sama.
    categoryId: bigint("category_id", { mode: "number" }),
    categoryName: text("category_name"),
    // Cabang pemilik pelanggan. Satu outlet fisik punya satu customerNo PER CABANG
    // (mis. C-100005-RB untuk RECKITT, C-100005-VIN untuk VINDA), jadi ini bukan hiasan:
    // order harus memakai customerNo cabang yang benar.
    branchId: bigint("branch_id", { mode: "number" }),
    branchName: text("branch_name"),
    // O1 (db/migrations/0033): pelanggan suspended di Accurate tidak bisa dipilih untuk order baru.
    suspended: boolean("suspended").notNull().default(false),
    rawData: jsonb("raw_data"), // Complete unprocessed payload
    lastUpdate: text("last_update"), // Accurate's modified timestamp
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
    index("idx_customer_synced_at").on(t.syncedAt, t.id)
]);

// Owner 17 Nov 2026 (lib/pelanggan-hendra, db/migrations/0045). Peristiwa perubahan Limit Piutang / Limit Hari pelanggan yang catatan
// Accurate-nya memuat "Hendra", diamati saat salinan customer di-upsert (webhook + sync). Pemulih memutuskan tiap peristiwa: dari impor
// massal -> limit dikembalikan ke `lama`; edit satuan -> dibiarkan. Satu baris per simpanan (customer_id, last_update).
export const limitHendraUbah = pgTable("limit_hendra_ubah", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    customerId: bigint("customer_id", { mode: "number" }).notNull(),
    customerNo: text("customer_no").notNull(),
    lastUpdate: text("last_update").notNull(), // lastUpdate Accurate simpanan yang mengubah limit (dd/MM/yyyy HH:mm:ss WIB)
    lama: jsonb("lama").notNull(), // { aktif, nilai, hariAktif, hari } sebelum simpanan
    baru: jsonb("baru").notNull(), // sesudah simpanan
    dipulihkanKe: jsonb("dipulihkan_ke"), // nilai yang ditulis pemulih (dicatat SEBELUM save.do; pengenal simpanan `sistem`)
    status: text("status").notNull().default("baru"), // baru | diproses | dipulihkan | dibiarkan | dilewati | sistem
    alasan: text("alasan"),
    dicatatPada: timestamp("dicatat_pada", { withTimezone: true }).notNull().defaultNow(),
    diputuskanPada: timestamp("diputuskan_pada", { withTimezone: true }),
}, (t) => [
    uniqueIndex("idx_limit_hendra_ubah_simpanan").on(t.customerId, t.lastUpdate),
    index("idx_limit_hendra_ubah_status").on(t.status, t.id),
]);

// Jumlah simpanan pelanggan Accurate per menit (lastUpdate 'dd/MM/yyyy HH:mm' WIB) yang teramati webhook/sync — penentu impor
// massal untuk pemulih limit Hendra. Hanya bertambah: simpanan berikutnya tidak menggerus hitungan menit yang lalu.
export const limitMenitSimpan = pgTable("limit_menit_simpan", {
    menit: text("menit").primaryKey(),
    jumlah: integer("jumlah").notNull().default(0),
});

// Audit F3 / PRD 02-03: cache faktur penjualan (sumber piutang/nota) dari Accurate.
// Kolom typed nullable, hanya diisi bila isiannya ada di jawaban list.do. rawData = isian Accurate yang dibaca aplikasi beserta diskon dan
// keterangannya, dengan nama dan nilai asli (lib/isi-faktur.ts, owner 28 Des 2026); faktur utuhnya ada di Accurate.
export const salesInvoiceCache = pgTable("sales_invoice", {
    id: bigint("id", { mode: "number" }).primaryKey(), // Accurate's internal numeric ID
    number: text("number"),
    transDate: text("trans_date"),
    customerNo: text("customer_no"),
    customerName: text("customer_name"),
    totalAmount: doublePrecision("total_amount"),
    // Sisa tagihan. Nama field Accurate-nya `primeOwing`, BUKAN outstanding/outstandingAmount/
    // remainingAmount/paidAmount (yang diterima Accurate tapi selalu kosong, verifikasi 2026-07-28).
    // Sejak 2026-08-19 kolom ini terisi dari list.do (cron) maupun detail.do (webhook).
    outstanding: doublePrecision("outstanding"),
    status: text("status"), // diisi dari field Accurate `statusName` (mis. "Belum Lunas")
    dueDate: text("due_date"),
    age: integer("age"), // umur piutang (hari), field Accurate: age
    rawData: jsonb("raw_data"),
    lastUpdate: text("last_update"),
    // Versi timestamp dari lastUpdate (yang bertipe TEXT "dd/MM/yyyy HH:mm:ss" dan tidak bisa
    // diurutkan sebagai teks). Dipakai /faktur untuk mengurutkan menurut waktu simpan, sejajar
    // dengan tabel Accurate. Diisi di lib/sync.ts; backfill via scripts/migrate-faktur-last-update-at.mjs.
    lastUpdateAt: timestamp("last_update_at", { withTimezone: true }),
    // Waktu faktur DIBUAT di Accurate (createDate). Hanya ada di detail.do — list.do menolak
    // memberikannya (diuji live 2026-08-19: fields=createDate tidak dikembalikan). Jadi kolom ini
    // hanya terisi lewat jalur webhook, dan faktur lama tetap NULL. Dipakai /faktur sebagai dasar
    // urutan utama, karena lastUpdateAt ikut berubah saat faktur dilunasi.
    createdAt: timestamp("created_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    // Supervisor Review (owner 16 Okt 2026; spec docs/superpowers/specs/2026-10-16-supervisor-review-design.md §3.2): ringkasan rincian
    // faktur — masterSalesmanId, Σ qty satuan terkecil, jumlah baris, Σ DPP — diisi lib/sync.ts (ringkasFaktur, lib/supervisor-review/
    // ringkas-faktur.ts) saat upsert + scripts/backfill-ringkas-faktur.mjs. NULL = rincian (detailItem) belum terbaca; list.do tidak
    // mengosongkannya (penjaga di set{}). DDL: docs/handover/DDL_SUPERVISOR_REVIEW.sql (nullable tanpa default = instan).
    salesmanId: bigint("salesman_id", { mode: "number" }),
    qtyTotal: numeric("qty_total", { mode: "number" }),
    jumlahItem: integer("jumlah_item"),
    dpp: numeric("dpp", { precision: 18, scale: 2, mode: "number" }),
    // Cabang faktur (`branchName` detail.do) = principal pemiliknya; diisi ringkasFaktur bersama kolom di atas + scripts/backfill-cabang-faktur.mjs.
    // Terisi => raw_data pasti ber-rincian. NULL = belum diringkas: pembaca WAJIB jatuh ke raw_data (Rekap Promo), bukan menganggapnya tanpa cabang.
    cabangFaktur: text("cabang_faktur"),
}, (t) => [
    index("idx_sales_invoice_last_update_at").on(t.lastUpdateAt, t.id),
    index("idx_sales_invoice_created_at").on(t.createdAt, t.id),
    index("idx_sales_invoice_trans_date").on(t.transDate),
    index("idx_sales_invoice_customer_no").on(t.customerNo),
    index("idx_sales_invoice_synced_at").on(t.syncedAt, t.id),
    // Potong Tagihan OPC (0040): cari faktur per nomor.
    index("idx_sales_invoice_number").on(t.number)
]);

// Perubahan rincian faktur INV yang terlihat saat cache faktur diperbarui (owner 23 Okt 2026; spec
// docs/superpowers/specs/2026-10-23-perubahan-rincian-faktur-design.md §4). Satu baris per baris faktur yang hilang/bertambah/
// berubah/ikut faktur yang dihapus; diisi lib/sync.ts upsertSalesInvoiceById. Tanpa FK ke sales_invoice: faktur yang dihapus tetap
// tercatat. DDL: db/migrations/0037_sales_invoice_line_change.sql (= entri migrate-pg "sales_invoice_line_change").
export const salesInvoiceLineChange = pgTable("sales_invoice_line_change", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    invoiceId: bigint("invoice_id", { mode: "number" }).notNull(),
    invoiceNumber: text("invoice_number").notNull(),
    transDate: text("trans_date").notNull(),
    customerNo: text("customer_no").notNull().default(""),
    kind: text("kind").$type<ChangeKind>().notNull(),
    lineId: bigint("line_id", { mode: "number" }),
    itemNo: text("item_no").notNull(),
    itemName: text("item_name").notNull().default(""),
    oldLine: jsonb("old_line").$type<LineSnapshot>(),
    newLine: jsonb("new_line").$type<LineSnapshot>(),
    // qty×rasio baru − lama; negatif = stok Accurate naik. NULL bila rasio satuan tidak ada.
    baseQtyDelta: numeric("base_qty_delta", { mode: "number" }),
    totalBefore: numeric("total_before", { precision: 18, scale: 2, mode: "number" }),
    totalAfter: numeric("total_after", { precision: 18, scale: 2, mode: "number" }),
    // '' = orang di layar Accurate; terisi = aplikasi (70a5d9f9… = AccAPI); NULL = tidak diketahui (penambal, kirim faktur).
    appKey: text("app_key"),
    source: text("source").$type<ChangeSource>().notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true }),
    printedAt: timestamp("printed_at", { withTimezone: true }),
    printedBy: text("printed_by").notNull().default(""),
    afterPrint: boolean("after_print").notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_silc_item_no").on(t.itemNo, t.detectedAt),
    index("idx_silc_invoice_id").on(t.invoiceId),
    check("sales_invoice_line_change_kind", sql`${t.kind} IN ('removed', 'added', 'changed', 'invoice_deleted')`),
    check("sales_invoice_line_change_source", sql`${t.source} IN ('webhook', 'backfill', 'send')`),
]);

// Audit F3 / PRD 03: cache retur penjualan dari Accurate (bahan claim retur).
export const salesReturnCache = pgTable("sales_return", {
    id: bigint("id", { mode: "number" }).primaryKey(),
    number: text("number"),
    transDate: text("trans_date"),
    customerNo: text("customer_no"),
    customerName: text("customer_name"),
    totalAmount: doublePrecision("total_amount"),
    status: text("status"),
    rawData: jsonb("raw_data"),
    lastUpdate: text("last_update"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
    index("idx_sales_return_trans_date").on(t.transDate),
    index("idx_sales_return_customer_no").on(t.customerNo),
    index("idx_sales_return_synced_at").on(t.syncedAt, t.id)
]);

export const idempotencyLog = pgTable("idempotency_log", {
    key: text("key").primaryKey(), 
    status: text("status").notNull(), 
    invoiceNo: text("invoiceNo"),
    customerNo: text("customerNo"),
    amount: doublePrecision("amount"),
    transDate: text("transDate"),
    paymentMethod: text("paymentMethod"),
    source: text("source"),
    createdAt: timestamp('createdAt'),
    updatedAt: timestamp('updatedAt'),
    // AM-050 (owner D-18): pemilik lock — hanya request pemegang lockId (dan user yang sama) yang boleh
    // menutup baris PROCESSING dan mengirimnya lewat /api/proxy. NULL = baris sebelum migrasi.
    lockId: text("lockId"),
    lockedBy: text("lockedBy"),
    // S6e-2 butir 2: database Accurate sesi saat lock (kiriman & Selesaikan harus database yang sama). NULL = baris lama.
    databaseId: text("databaseId"),
}, (t) => [
    // Guard /api/proxy mencari baris per lockId pada setiap kirim sales-receipt (review e641e571 LOW).
    index("idx_idempotency_log_lock").on(t.lockId),
]);

// AM-052 (owner D-18): jejak override blok duplikat sales-receipt — hanya INSERT (plus penandaan
// `consumedAt` saat proxy memakai izin kirim ulang), tahan restart. scripts/migrate-pg.mjs.
export const idempotencyOverride = pgTable("idempotency_override", {
    id: text("id").primaryKey(),
    lockId: text("lock_id").notNull(),
    key: text("key").notNull(),
    actor: text("actor").notNull(),
    reason: text("reason").notNull(),
    blockReason: text("block_reason").notNull(),
    previousStatus: text("previous_status"),
    action: text("action").notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // S6e-2a tinjauan B2: database Accurate sesi saat lock (proxy menolak kiriman ke database lain). NULL = override lama.
    databaseId: text("database_id"),
}, (t) => [
    index("idx_idempotency_override_lock_key").on(t.lockId, t.key),
    check("idempotency_override_action", sql`${t.action} IN ('takeover', 'resend_success', 'allow_duplicate')`),
]);

// S6e-2 butir 5 (owner #7): jejak "Selesaikan" pelunasan tidak pasti — hanya INSERT (trigger + REVOKE di
// docs/handover/DDL_S6E2.sql). Pembuatan tabel: scripts/migrate-pg.mjs entri idempotency_s6e2.
export const idempotencyResolution = pgTable("idempotency_resolution", {
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    lockId: text("lock_id"),
    previousStatus: text("previous_status").notNull(),
    decision: text("decision").notNull(),
    accurateNumber: text("accurate_number"),
    databaseId: text("database_id").notNull(),
    checkedSource: text("checked_source").notNull(),
    reason: text("reason").notNull(),
    actor: text("actor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_idempotency_resolution_key").on(t.key),
    check("idempotency_resolution_decision", sql`${t.decision} IN ('terposting', 'tidak_ada')`),
    check("idempotency_resolution_reason", sql`char_length(btrim(${t.reason})) >= 15`),
    check("idempotency_resolution_number", sql`${t.decision} <> 'terposting' OR coalesce(btrim(${t.accurateNumber}), '') <> ''`),
    check("idempotency_resolution_source", sql`btrim(${t.checkedSource}) <> ''`),
]);

export const accurateOAuthSession = pgTable("accurate_oauth_session", {
    userId: text("user_id").primaryKey().references(() => user.id),
    accessToken: text("access_token").notNull(),
    sessionHost: text("session_host"),
    sessionId: text("session_id"),
    databaseId: text("database_id"),
    databaseAlias: text("database_alias"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
});

// --- OFF Program Control --- //

export const reconciliationMappingVersion = pgTable("reconciliation_mapping_version", {
    id: text("id").primaryKey(),
    division: text("division").notNull(),
    principalCode: text("principal_code").notNull(),
    version: integer("version").notNull(),
    originalName: text("original_name").notNull(),
    mimeType: text("mime_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    sha256: text("sha256").notNull(),
    workbook: bytea("workbook").notNull(),
    uploadedBy: text("uploaded_by").notNull(),
    uploadedByName: text("uploaded_by_name").notNull(),
    uploadedByEmail: text("uploaded_by_email").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull(),
}, (t) => [
    check("reconciliation_mapping_version_division_check", sql`${t.division} IN ('sales', 'purchases', 'returns')`),
    check("reconciliation_mapping_version_version_check", sql`${t.version} > 0`),
    check("reconciliation_mapping_version_byte_size_check", sql`${t.byteSize} > 0 AND ${t.byteSize} <= 10485760`),
    check("reconciliation_mapping_version_sha256_check", sql`length(${t.sha256}) = 64`),
    uniqueIndex("reconciliation_mapping_version_key_idx").on(t.division, t.principalCode, t.version),
    uniqueIndex("reconciliation_mapping_version_active_idx").on(t.division, t.principalCode).where(sql`${t.isActive} = true`),
    index("reconciliation_mapping_version_lookup_idx").on(t.division, t.principalCode, t.createdAt),
]);

export const reconciliationRun = pgTable("reconciliation_run", {
    id: text("id").primaryKey(),
    division: text("division").notNull(),
    principalCode: text("principal_code").notNull(),
    mappingVersionId: text("mapping_version_id").notNull().references(() => reconciliationMappingVersion.id, { onDelete: "restrict" }),
    status: text("status").notNull(),
    uploadedBy: text("uploaded_by").notNull(),
    uploadedByName: text("uploaded_by_name").notNull(),
    uploadedByEmail: text("uploaded_by_email").notNull(),
    inputFiles: jsonb("input_files").notNull(),
    summary: jsonb("summary"),
    issues: jsonb("issues"),
    error: text("error"),
    durationMs: integer("duration_ms"),
    startedAt: timestamp("started_at").notNull(),
    finishedAt: timestamp("finished_at"),
}, (t) => [
    check("reconciliation_run_division_check", sql`${t.division} IN ('sales', 'purchases', 'returns')`),
    check("reconciliation_run_status_check", sql`${t.status} IN ('processing', 'success', 'failed')`),
    check("reconciliation_run_duration_ms_check", sql`${t.durationMs} IS NULL OR ${t.durationMs} >= 0`),
    index("reconciliation_run_lookup_idx").on(t.division, t.principalCode, t.startedAt),
    index("reconciliation_run_uploader_idx").on(t.uploadedBy, t.startedAt),
    index("reconciliation_run_mapping_version_idx").on(t.mappingVersionId),
]);

export const offBatch = pgTable("off_batch", {
    id: text("id").primaryKey(),
    noPengajuan: text("no_pengajuan").notNull().unique(),
    gelombang: text("gelombang").notNull(),
    principleCode: text("principle_code").notNull(),
    principleName: text("principle_name").notNull(),
    bulan: text("bulan").notNull(),
    tahun: text("tahun").notNull(),
    supervisorName: text("supervisor_name").notNull(),
    totalNominal: doublePrecision("total_nominal").notNull().default(0),
    status: text("status").notNull().default("Draft"),
    smStatus: text("sm_status").notNull().default("Not Started"),
    claimStatus: text("claim_status").notNull().default("Not Started"),
    omStatus: text("om_status").notNull().default("Not Started"),
    financeStatus: text("finance_status").notNull().default("Not Started"),
    finalStatus: text("final_status").notNull().default("Not Started"),
    locked: boolean("locked").notNull().default(false),
    createdBy: text("created_by"),
    submittedBy: text("submitted_by"),
    submittedAt: timestamp("submitted_at"),
    smApprovedBy: text("sm_approved_by"),
    smApprovedAt: timestamp("sm_approved_at"),
    smNote: text("sm_note"),
    returnedBy: text("returned_by"),
    returnedAt: timestamp("returned_at"),
    returnNote: text("return_note"),
    claimReviewedBy: text("claim_reviewed_by"),
    claimReviewedAt: timestamp("claim_reviewed_at"),
    claimSubmittedDate: text("claim_submitted_date"),
    claimDeadline: text("claim_deadline"),
    noClaim: text("no_claim"),
    claimNote: text("claim_note"),
    completenessStatus: text("completeness_status"),
    omApprovedBy: text("om_approved_by"),
    omApprovedAt: timestamp("om_approved_at"),
    omNote: text("om_note"),
    cancelledBy: text("cancelled_by"),
    cancelledAt: timestamp("cancelled_at"),
    cancelNote: text("cancel_note"),
    paidBy: text("paid_by"),
    paidAt: timestamp("paid_at"),
    paymentDate: text("payment_date"),
    paidAmount: doublePrecision("paid_amount"),
    paymentProofPath: text("payment_proof_path"),
    paymentProofName: text("payment_proof_name"),
    paymentProofMime: text("payment_proof_mime"),
    paymentProofSize: integer("payment_proof_size"),
    paymentMethod: text("payment_method"),
    paymentSenderBank: text("payment_sender_bank"),
    financeNote: text("finance_note"),
    verifiedAmount: doublePrecision("verified_amount"),
    finalClaimNote: text("final_claim_note"),
    pdfPath: text("pdf_path"),
    pdfGeneratedAt: timestamp("pdf_generated_at"),
    pdfStatus: text("pdf_status").notNull().default("pending"),
    receiptPdfPath: text("receipt_pdf_path"),
    receiptPdfGeneratedAt: timestamp("receipt_pdf_generated_at"),
    receiptPdfStatus: text("receipt_pdf_status").notNull().default("pending"),
    refundStatus: text("refund_status").notNull().default("Not Applicable"),
    refundAmount: doublePrecision("refund_amount"),
    totalRefunded: doublePrecision("total_refunded"),
    // No Rekening diinput SPV; hanya ditampilkan ke divisi Keuangan/Pembayaran (#8).
    noRekening: text("no_rekening"),
    // Penanda asal pengajuan: "supervisor" (default) | "claim" (#1-3).
    createdByRole: text("created_by_role"),
    updatedAt: timestamp("updated_at").notNull(),
    createdAt: timestamp("created_at").notNull()
}, (t) => [
    // Audit F1: list terbaru (ORDER BY created_at DESC LIMIT), filter SPV, lookup periode/no-urut
    index("idx_off_batch_created_at").on(t.createdAt),
    index("idx_off_batch_created_by").on(t.createdBy, t.createdAt),
    index("idx_off_batch_periode").on(t.principleCode, t.tahun, t.bulan)
]);

export const offPeriodClosure = pgTable("off_period_closure", {
    id: text("id").primaryKey(),
    principleCode: text("principle_code").notNull(),
    principleName: text("principle_name").notNull(),
    bulan: text("bulan").notNull(),
    tahun: text("tahun").notNull(),
    status: text("status").notNull().default("Terbuka"),
    totalSubmitted: doublePrecision("total_submitted").notNull().default(0),
    totalClaimed: doublePrecision("total_claimed").notNull().default(0),
    submittedCount: integer("submitted_count").notNull().default(0),
    claimedCount: integer("claimed_count").notNull().default(0),
    closedBy: text("closed_by"),
    closedAt: timestamp("closed_at"),
    unlockedBy: text("unlocked_by"),
    unlockedAt: timestamp("unlocked_at"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull()
});

export const offBatchItem = pgTable("off_batch_item", {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull().references(() => offBatch.id),
    itemNo: integer("item_no").notNull(),
    rowNo: integer("row_no").notNull(),
    noSurat: text("no_surat"),
    noClaim: text("no_claim"),
    namaProgram: text("nama_program").notNull(),
    periode: text("periode"),
    toko: text("toko"),
    barang: text("barang"),
    nominal: doublePrecision("nominal").notNull().default(0),
    caraBayar: text("cara_bayar"),
    noRekening: text("no_rekening"),
    financePaymentStatus: text("finance_payment_status").notNull().default("unpaid"),
    financePaidAt: timestamp("finance_paid_at"),
    financePaymentId: text("finance_payment_id"),
    financePaidAmount: doublePrecision("finance_paid_amount"),
    type: text("type"),
    // --- Tipe Program (revisi dropdown + legacy) ---
    // originalType menyimpan nilai tipe asli sebelum normalisasi (audit legacy).
    // normalizedType menyimpan hasil normalisasi ke dropdown final.
    // typeIsLegacy menandai data lama (badge "Data Lama").
    originalType: text("original_type"),
    normalizedType: text("normalized_type"),
    typeIsLegacy: boolean("type_is_legacy").notNull().default(false),
    // Alasan tipe "Lainnya" (wajib dari form), atau tipe asal data lama yang tidak dikenali. Owner 3 Nov 2026, migrasi 0039.
    typeNote: text("type_note"),
    // Beban: "CL" = ditagih ke principal | "DM" = beban distributor (tidak dibuat klaim, tidak wajib No Claim). NULL = CL (data lama).
    beban: text("beban"),
    // --- PPh level item/toko (HOLD) ---
    // NOTE: PPh disiapkan nullable di level item/toko, tetapi perhitungan final
    // ditahan karena masih terkait format kwitansi setelah pembayaran.
    pphExempt: boolean("pph_exempt").notNull().default(false),
    pphAmount: doublePrecision("pph_amount"),
    adjustmentPph: doublePrecision("adjustment_pph"),
    deadline: text("deadline"),
    kwt: boolean("kwt").notNull().default(false),
    skp: boolean("skp").notNull().default(false),
    fp: boolean("fp").notNull().default(false),
    pc: boolean("pc").notNull().default(false),
    foto: boolean("foto").notNull().default(false),
    rekap: boolean("rekap").notNull().default(false),
    others: boolean("others").notNull().default(false),
    othersText: text("others_text"),
    finalKwt: boolean("final_kwt").notNull().default(false),
    finalSkp: boolean("final_skp").notNull().default(false),
    finalFp: boolean("final_fp").notNull().default(false),
    finalPc: boolean("final_pc").notNull().default(false),
    finalFoto: boolean("final_foto").notNull().default(false),
    finalRekap: boolean("final_rekap").notNull().default(false),
    finalOthers: boolean("final_others").notNull().default(false),
    finalOthersText: text("final_others_text"),
    finalCompletenessNote: text("final_completeness_note"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull()
}, (t) => [index("idx_off_batch_item_batch").on(t.batchId)]);

export const offPayment = pgTable("off_payment", {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull().references(() => offBatch.id),
    paymentNo: integer("payment_no").notNull(),
    paymentDate: text("payment_date").notNull(),
    paidAmount: doublePrecision("paid_amount").notNull().default(0),
    paymentMethod: text("payment_method").notNull(),
    paymentSenderBank: text("payment_sender_bank"),
    senderBank: text("sender_bank"),
    paymentProofPath: text("payment_proof_path"),
    paymentProofName: text("payment_proof_name"),
    paymentProofMime: text("payment_proof_mime"),
    paymentProofSize: integer("payment_proof_size"),
    note: text("note"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull()
}, (t) => [index("idx_off_payment_batch").on(t.batchId)]);

// Owner 3 Nov 2026: rincian Potong Tagihan yang dicatat Incaso — satu baris per (item, faktur); satu item boleh dari beberapa
// faktur. Σ amount per item = nominal item; Σ per invoice_no ≤ sisa tagihan faktur saat dicatat. SQL = db/migrations/0040.
export const offPotongTagihan = pgTable("off_potong_tagihan", {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull().references(() => offBatch.id),
    itemId: text("item_id").notNull().references(() => offBatchItem.id),
    paymentId: text("payment_id").notNull().references(() => offPayment.id),
    invoiceId: bigint("invoice_id", { mode: "number" }),
    invoiceNo: text("invoice_no").notNull(),
    customerNo: text("customer_no"),
    customerName: text("customer_name"),
    amount: doublePrecision("amount").notNull(),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull(),
}, (t) => [index("idx_off_potong_tagihan_invoice").on(t.invoiceNo), index("idx_off_potong_tagihan_batch").on(t.batchId)]);

export const offRefund = pgTable("off_refund", {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull().references(() => offBatch.id),
    refundNo: integer("refund_no").notNull(),
    refundAmount: doublePrecision("refund_amount").notNull().default(0),
    refundMethod: text("refund_method").notNull(),
    refundDate: text("refund_date").notNull(),
    senderName: text("sender_name"),
    receiverBank: text("receiver_bank"),
    proofPath: text("proof_path"),
    proofName: text("proof_name"),
    proofMime: text("proof_mime"),
    proofSize: integer("proof_size"),
    note: text("note"),
    status: text("status").notNull().default("Pending"),
    verifiedBy: text("verified_by"),
    verifiedAt: timestamp("verified_at"),
    verificationNote: text("verification_note"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull()
}, (t) => [index("idx_off_refund_batch").on(t.batchId)]);

export const offNotification = pgTable("off_notification", {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull().references(() => offBatch.id),
    type: text("type").notNull(),
    to: text("to").notNull(),
    subject: text("subject").notNull(),
    message: text("message").notNull(),
    status: text("status").notNull().default("created"),
    createdAt: timestamp("created_at").notNull()
}, (t) => [index("idx_off_notification_batch").on(t.batchId)]);

export const offAuditLog = pgTable("off_audit_log", {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull().references(() => offBatch.id),
    itemId: text("item_id"),
    actorId: text("actor_id"),
    actorName: text("actor_name"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    note: text("note"),
    metadata: jsonb("metadata"),
    // --- Correction (non-destructive) untuk akses Claim ---
    // Koreksi audit log TIDAK menghapus jejak lama. Setiap koreksi membuat baris
    // baru yang merujuk parentAuditLogId dan menyimpan snapshot previousValue/newValue.
    correctedBy: text("corrected_by"),
    correctedAt: timestamp("corrected_at"),
    correctionReason: text("correction_reason"),
    previousValue: jsonb("previous_value"),
    newValue: jsonb("new_value"),
    parentAuditLogId: text("parent_audit_log_id"),
    createdAt: timestamp("created_at").notNull()
}, (t) => [index("idx_off_audit_log_batch").on(t.batchId)]);

// --- OFF Discount (Dashboard Diskon SPV) --- //
// Modul jejak digital pengajuan diskon SPV. BELUM menjadi workflow approval resmi.
// Field status disiapkan untuk kebutuhan masa depan, namun approval belum aktif.
export const offDiscountSubmission = pgTable("off_discount_submission", {
    id: text("id").primaryKey(),
    toko: text("toko").notNull(),
    principleCode: text("principle_code"),
    principleName: text("principle_name"),
    program: text("program"),
    nominal: doublePrecision("nominal").notNull().default(0),
    alasan: text("alasan"),
    tanggal: text("tanggal"),
    // status hanya disiapkan untuk masa depan; default "Tercatat" (belum approval resmi).
    status: text("status").notNull().default("Tercatat"),
    catatan: text("catatan"),
    documentPath: text("document_path"),
    documentName: text("document_name"),
    documentMime: text("document_mime"),
    documentSize: integer("document_size"),
    createdById: text("created_by_id"),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull()
});

export const offDiscountAuditLog = pgTable("off_discount_audit_log", {
    id: text("id").primaryKey(),
    submissionId: text("submission_id").notNull().references(() => offDiscountSubmission.id),
    actorId: text("actor_id"),
    actorName: text("actor_name"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    note: text("note"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at").notNull()
});

// --- Claim Workflow (may start after OFF OM Approved) --- //

export const claimWorkflow = pgTable("claim_workflow", {
    id: text("id").primaryKey(),
    offBatchId: text("off_batch_id").notNull().unique().references(() => offBatch.id),
    claimWorkflowNo: text("claim_workflow_no").notNull().unique(),
    principleCode: text("principle_code").notNull(),
    principleName: text("principle_name").notNull(),
    // Phase R7a — Multi No Claim + Direct Claim Source (additive only):
    // - `sourceType` mendokumentasikan asal data klaim. Saat ini selalu
    //   `off_program`; nilai `direct_kwitansi` dan `manual` disiapkan
    //   untuk R7f (deferred).
    // - `sourceRefId` menyimpan referensi ke sumber non-OFF di masa depan.
    //   Saat ini selalu NULL.
    // - `aggregateStatus` menyimpan status gabungan dari semua submission.
    //   Saat ini mirror dari `status` sampai R7e mengaktifkannya.
    sourceType: text("source_type").notNull().default("off_program"),
    sourceRefId: text("source_ref_id"),
    aggregateStatus: text("aggregate_status"),
    status: text("status").notNull().default("Draft"),
    totalDpp: doublePrecision("total_dpp").notNull().default(0),
    totalPpn: doublePrecision("total_ppn").notNull().default(0),
    totalPph: doublePrecision("total_pph").notNull().default(0),
    totalClaim: doublePrecision("total_claim").notNull().default(0),
    totalPaid: doublePrecision("total_paid").notNull().default(0),
    remainingAmount: doublePrecision("remaining_amount").notNull().default(0),
    submittedToPrincipalAt: timestamp("submitted_to_principal_at"),
    claimLetterPdfPath: text("claim_letter_pdf_path"),
    claimLetterGeneratedAt: timestamp("claim_letter_generated_at"),
    claimLetterGeneratedBy: text("claim_letter_generated_by"),
    summaryPdfPath: text("summary_pdf_path"),
    summaryGeneratedAt: timestamp("summary_generated_at"),
    summaryGeneratedBy: text("summary_generated_by"),
    receiptPdfPath: text("receipt_pdf_path"),
    receiptGeneratedAt: timestamp("receipt_generated_at"),
    receiptGeneratedBy: text("receipt_generated_by"),
    noClaim: text("no_claim"),
    noClaimAssignedAt: timestamp("no_claim_assigned_at"),
    noClaimAssignedBy: text("no_claim_assigned_by"),
    closedAt: timestamp("closed_at"),
    closedBy: text("closed_by"),
    closeNote: text("close_note"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull()
});

export const claimWorkflowItem = pgTable("claim_workflow_item", {
    id: text("id").primaryKey(),
    claimWorkflowId: text("claim_workflow_id").notNull().references(() => claimWorkflow.id),
    // Phase R7a — Multi No Claim (additive):
    // `claimSubmissionId` di R7a bersifat nullable; diisi oleh backfill
    // migration atau oleh route R7b saat item di-assign ke submission.
    // Di R7b ke atas kolom ini menjadi wajib secara bisnis, tetapi
    // diberlakukan di app layer mulai R7b.
    claimSubmissionId: text("claim_submission_id"),
    offBatchItemId: text("off_batch_item_id").references(() => offBatchItem.id),
    noSurat: text("no_surat"),
    jenisPromosi: text("jenis_promosi"),
    periode: text("periode"),
    outlet: text("outlet"),
    dpp: doublePrecision("dpp").notNull().default(0),
    ppnRate: doublePrecision("ppn_rate").notNull().default(0),
    ppnAmount: doublePrecision("ppn_amount").notNull().default(0),
    pphRate: doublePrecision("pph_rate").notNull().default(0),
    pphAmount: doublePrecision("pph_amount").notNull().default(0),
    nilaiKlaim: doublePrecision("nilai_klaim").notNull().default(0),
    status: text("status").notNull().default("Draft"),
    note: text("note"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (table) => ({
    workflowIdx: index("idx_claim_workflow_item_workflow_id").on(table.claimWorkflowId),
    offBatchItemIdx: index("idx_claim_workflow_item_off_batch_item_id").on(table.offBatchItemId),
    submissionIdx: index("idx_claim_workflow_item_submission_id").on(table.claimSubmissionId),
}));

export const claimPayment = pgTable("claim_payment", {
    id: text("id").primaryKey(),
    claimWorkflowId: text("claim_workflow_id").notNull().references(() => claimWorkflow.id),
    // Phase R7a — Multi No Claim (additive):
    // Payment akan pindah ke level submission di Phase R7d. Di R7a kolom
    // ini bersifat opsional dan diisi oleh migration backfill ke default
    // submission per workflow. `claimWorkflowId` tetap dipertahankan
    // sebagai redundant pointer agar query agregate tetap cepat dan
    // backward-compat dengan route existing.
    claimSubmissionId: text("claim_submission_id"),
    paymentDate: text("payment_date").notNull(),
    paymentAmount: doublePrecision("payment_amount").notNull().default(0),
    paymentType: text("payment_type"),
    paymentNote: text("payment_note"),
    proofPath: text("proof_path"),
    createdBy: text("created_by"),
    // Phase R3 — Principal Payment + Outstanding:
    // Void adalah pengganti hard delete untuk koreksi pembayaran.
    // Active payment didefinisikan `voided_at IS NULL`. totalPaid hanya
    // menjumlahkan active payment. Audit log mencatat alasan void di
    // metadata + `void_reason` agar trace lengkap.
    voidedAt: timestamp("voided_at"),
    voidedBy: text("voided_by"),
    voidReason: text("void_reason"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (table) => ({
    workflowIdx: index("idx_claim_payment_workflow_id").on(table.claimWorkflowId),
    voidedAtIdx: index("idx_claim_payment_voided_at").on(table.voidedAt),
    submissionIdx: index("idx_claim_payment_submission_id").on(table.claimSubmissionId),
}));

export const claimAuditLog = pgTable("claim_audit_log", {
    id: text("id").primaryKey(),
    claimWorkflowId: text("claim_workflow_id").notNull().references(() => claimWorkflow.id),
    // Phase R7a — Multi No Claim (additive):
    // Audit tetap satu tabel terpusat. Untuk audit yang scope-nya satu
    // submission (mis. assign No Claim, generate dokumen submission),
    // kolom `claimSubmissionId` diisi dan `auditScope = "submission"`.
    // Audit existing biarkan NULL / `auditScope = "workflow"` supaya
    // timeline UI tetap bisa membedakan.
    claimSubmissionId: text("claim_submission_id"),
    auditScope: text("audit_scope"),
    actorId: text("actor_id"),
    actorName: text("actor_name"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    note: text("note"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at").notNull(),
}, (table) => ({
    workflowIdx: index("idx_claim_audit_log_workflow_id").on(table.claimWorkflowId),
    createdAtIdx: index("idx_claim_audit_log_created_at").on(table.createdAt),
    submissionIdx: index("idx_claim_audit_log_submission_id").on(table.claimSubmissionId),
}));

// Phase R7a — Multi No Claim + Direct Claim Source (additive):
// `claim_submission` adalah container baru untuk SATU No Claim. Satu
// `claim_workflow` boleh punya banyak `claim_submission`. Di R7a tabel ini
// hanya dibuat + di-backfill (1 default submission per workflow lama)
// supaya schema siap dipakai oleh Phase R7b ke depan.
export const claimSubmission = pgTable("claim_submission", {
    id: text("id").primaryKey(),
    claimWorkflowId: text("claim_workflow_id").notNull().references(() => claimWorkflow.id),
    noClaim: text("no_claim"),
    noClaimAssignedAt: timestamp("no_claim_assigned_at"),
    noClaimAssignedBy: text("no_claim_assigned_by"),
    scope: text("scope").notNull().default("per_pengajuan"),
    scopeLabel: text("scope_label"),
    status: text("status").notNull().default("Draft"),
    totalDpp: doublePrecision("total_dpp").notNull().default(0),
    totalPpn: doublePrecision("total_ppn").notNull().default(0),
    totalPph: doublePrecision("total_pph").notNull().default(0),
    totalClaim: doublePrecision("total_claim").notNull().default(0),
    totalPaid: doublePrecision("total_paid").notNull().default(0),
    remainingAmount: doublePrecision("remaining_amount").notNull().default(0),
    submittedToPrincipalAt: timestamp("submitted_to_principal_at"),
    claimLetterPdfPath: text("claim_letter_pdf_path"),
    claimLetterGeneratedAt: timestamp("claim_letter_generated_at"),
    claimLetterGeneratedBy: text("claim_letter_generated_by"),
    summaryPdfPath: text("summary_pdf_path"),
    summaryGeneratedAt: timestamp("summary_generated_at"),
    summaryGeneratedBy: text("summary_generated_by"),
    receiptPdfPath: text("receipt_pdf_path"),
    receiptGeneratedAt: timestamp("receipt_generated_at"),
    receiptGeneratedBy: text("receipt_generated_by"),
    closedAt: timestamp("closed_at"),
    closedBy: text("closed_by"),
    closeNote: text("close_note"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (table) => ({
    workflowIdx: index("idx_claim_submission_workflow_id").on(table.claimWorkflowId),
    statusIdx: index("idx_claim_submission_status").on(table.status),
}));

// Pemeriksaan Tax per berkas klaim (0067, owner 6 Nov 2026, Q236/Q237): kirim = versi baru + potret isinya; setujui/kembalikan menunjuk versi itu. Append-only;
// tahap dihitung lib/claim-workflow/tax.ts, tidak disimpan. claim_submission_id tanpa FK karena berkas asal dihapus saat dua berkas digabung.
export const claimTaxReview = pgTable("claim_tax_review", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    claimWorkflowId: text("claim_workflow_id").notNull().references(() => claimWorkflow.id),
    claimSubmissionId: text("claim_submission_id").notNull(),
    versi: integer("versi").notNull(),
    jenis: text("jenis").$type<"kirim" | "setujui" | "kembalikan">().notNull(),
    sidik: text("sidik").notNull(),
    isi: jsonb("isi"), // hanya kirim: lib/claim-workflow/tax IsiTax
    catatan: text("catatan"),
    oleh: text("oleh").notNull(),
    olehNama: text("oleh_nama"),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_claim_tax_review_workflow").on(t.claimWorkflowId, t.id),
    uniqueIndex("uq_claim_tax_review_kirim").on(t.claimSubmissionId, t.versi).where(sql`jenis = 'kirim'`),
    uniqueIndex("uq_claim_tax_review_putusan").on(t.claimSubmissionId, t.versi).where(sql`jenis <> 'kirim'`),
    check("claim_tax_review_jenis", sql`${t.jenis} IN ('kirim', 'setujui', 'kembalikan') AND ${t.versi} >= 1`),
    check("claim_tax_review_isi", sql`(${t.jenis} = 'kirim') = (${t.isi} IS NOT NULL) AND (${t.isi} IS NULL OR coalesce(${t.isi} @? '$.items[0]', false))`),
    check("claim_tax_review_catatan", sql`${t.jenis} <> 'kembalikan' OR btrim(coalesce(${t.catatan}, '')) <> ''`),
    check("claim_tax_review_pelaku", sql`btrim(${t.oleh}) <> '' AND btrim(${t.sidik}) <> ''`),
]);

// ============================================================
// Insentif Sales Module — new tables (add-on)
// ============================================================

export const salesProfile = pgTable("sales_profile", {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id),
    salesCode: text("sales_code").notNull().unique(),
    salesName: text("sales_name").notNull(),
    principle: text("principle").notNull(),
    branch: text("branch").notNull(),
    channel: text("channel").notNull().default("TT"),
    spvName: text("spv_name"),
    smName: text("sm_name"),
    // O1 (owner 12 Okt 2026): `sales_code` = nomor karyawan Accurate (`accurate_employee.number`) = TAUTAN akun salesman <->
    // karyawan, ditetapkan admin lewat /api/admin/users/[id]/salesman. Cabang salesman = `accurate_employee.branch_id` (lib/order-cabang
    // cakupanCabang). Kolom ini TIDAK dibaca dan tidak diisi: salinan cabang akan basi saat karyawan dipindah cabang di Accurate.
    accurateBranchId: bigint("accurate_branch_id", { mode: "number" }),
    // O1 putaran 1 (butir 12): tautan AKTIF ke karyawan Accurate. true = ditautkan admin (PUT); "lepas" (DELETE) = false — baris, kode,
    // dan hierarki Form Kontrol (spv/sm, laporan per sales_code) TETAP. Bawaan false: profil lama/seed tidak membuka order tanpa admin.
    accurateLinked: boolean("accurate_linked").notNull().default(false),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    // Supervisor Review (owner 16 Okt 2026): No HP salesman untuk tombol WhatsApp (wa.me). Bentuk kanonik 08… sama dengan NOO (normalHp,
    // lib/form-kontrol/noo-aturan.ts); diisi Admin di tab Hierarki. DDL: docs/handover/DDL_SUPERVISOR_REVIEW.sql.
    noHp: text("no_hp"),
    // Dua tipe sales (owner 13 Nov 2026; 0041): `accapi` = order diinput di AccAPI/Accurate (faktur hari itu = bukti order); `principal` =
    // order diinput di sistem principal (faktur masuk Accurate SESUDAH admin menarik laporan principal, H+1 atau lebih) — Form Kontrol
    // meminta nomor order principal dan Supervisor Review memantau order yang belum berfaktur. Diatur Admin di tab Hierarki.
    sumberOrder: text("sumber_order").notNull().default("accapi"),
}, (t) => ({
    codeIdx: index("idx_sales_profile_code").on(t.salesCode),
    userIdx: index("idx_sales_profile_user").on(t.userId),
    noHpSah: check("sales_profile_no_hp", sql`${t.noHp} ~ '^08[1-9][0-9]{7,10}$'`),
    sumberOrderSah: check("sales_profile_sumber_order", sql`${t.sumberOrder} IN ('accapi', 'principal')`),
}));

/**
 * Setelan aplikasi berumur panjang, satu baris per kunci. Dipakai untuk aturan yang boleh
 * diubah operasional tanpa deploy — sekarang: ambang Target AO untuk skema GT.
 * DDL produksi: docs/handover/DDL_APP_SETTING_2026-08-27.sql (role app tidak boleh CREATE).
 */
export const appSetting = pgTable("app_setting", {
    key: text("key").primaryKey(),
    value: text("value").notNull(),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at").notNull(),
});

export const salesTargets = pgTable("sales_targets", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    salesName: text("sales_name").notNull(),
    principle: text("principle").notNull(),
    branch: text("branch").notNull(),
    channel: text("channel").notNull().default("TT"),
    spvName: text("spv_name"),
    smName: text("sm_name"),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    targetValue: doublePrecision("target_value").notNull().default(0),
    // EC/AO/IA target BUKAN integer: file target nyata berisi pecahan (mis. Target IA 204,8 —
    // hasil bagi target tahunan). Kolom integer membuat Postgres menolak SELURUH upload dengan
    // "invalid input syntax for type integer: 204.8". Realisasi (achieved_*) tetap integer
    // karena itu memang cacahan. Produksi: docs/handover/DDL_TARGET_DECIMAL_2026-08-26.sql.
    targetEc: doublePrecision("target_ec").notNull().default(0),
    targetAo: doublePrecision("target_ao").notNull().default(0),
    targetIa: doublePrecision("target_ia").notNull().default(0),
    splmValue: doublePrecision("splm_value").notNull().default(0),
    // Insentif GT (lib/insentif-sales-calc): "mix" | "exclusive".
    tipeSales: text("tipe_sales").notNull().default("exclusive"),
    // "distributor_principle" | "distributor" | "principle" (full principle → tak ikut skema).
    statusInsentif: text("status_insentif").notNull().default("distributor_principle"),
    // Jejak siapa terakhir mengubah target — target adalah dasar perhitungan uang, dan
    // sebelumnya perubahan tidak tercatat sama sekali (audit 2026-08-24, temuan M7).
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    periodIdx: index("idx_sales_targets_period").on(t.periodMonth, t.periodYear),
    codeIdx: index("idx_sales_targets_code").on(t.salesCode),
    // Kunci upsert (targets/route.ts) hanya dijaga cek aplikasi sebelumnya — dua request
    // paralel/retry bisa membuat baris duplikat yang mengubah `n` mix diam-diam (audit
    // 2026-08-24, docs/handover/AUDIT_INSENTIF_SALES_2026-08-24.md, temuan C2). Constraint
    // ini belum aktif di produksi — lihat docs/handover/DDL_UNIQUE_INSENTIF_2026-08-24.sql.
    uniq: uniqueIndex("uq_sales_targets_key").on(t.salesCode, t.principle, t.periodMonth, t.periodYear),
}));

export const salesDailyProgress = pgTable("sales_daily_progress", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    // Nama salesman dari file closing. Tanpa ini, kode yang belum punya target hanya muncul
    // sebagai kode telanjang — deteksi kandidat merge tidak bisa membaca nama orangnya, dan
    // pasangan satu-orang-dua-rute (M-BSR/M-BSR2 BASRI YUSUF) tidak pernah terdeteksi.
    salesName: text("sales_name"),
    principle: text("principle").notNull(),
    branch: text("branch").notNull(),
    date: text("date").notNull(),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    invoiceNumber: text("invoice_number"),
    // SPV dari file closing (kolom GOLONGAN). Dipakai deteksi ketidaksinkronan vs sales_targets.spv_name.
    spvName: text("spv_name"),
    achievedValueDpp: doublePrecision("achieved_value_dpp").notNull().default(0),
    achievedEc: integer("achieved_ec").notNull().default(0),
    achievedAo: integer("achieved_ao").notNull().default(0),
    achievedIa: integer("achieved_ia").notNull().default(0),
    uploadedBy: text("uploaded_by"),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    periodIdx: index("idx_sdp_period").on(t.periodMonth, t.periodYear),
    codeIdx: index("idx_sdp_code").on(t.salesCode),
    dateIdx: index("idx_sdp_date").on(t.date),
    // DELETE saat upload closing memfilter (sales_code, principle, periode, date) — tanpa
    // index komposit, planner memakai idx_sdp_code lalu memfilter sisanya di heap, dan jumlah
    // baris per sales_code TUMBUH linier dengan riwayat (audit temuan M1).
    // Belum aktif di produksi — lihat docs/handover/DDL_AUDIT_INSENTIF_2026-08-24.sql.
    // Kunci idempotensi upload. Kedua penulis (upload closing & laporan-harian) beragregasi
    // tepat ke grain ini; tanpa UNIQUE, retry setelah 502 menggandakan realisasi tanpa error
    // (audit 2026-08-28, H5). Produksi: docs/handover/DDL_INSENTIF_HARDENING_2026-08-29.sql.
    uniqKey: uniqueIndex("uq_sdp_key").on(t.salesCode, t.principle, t.branch, t.periodYear, t.periodMonth, t.date),
    scopeIdx: index("idx_sdp_code_prin_period_date").on(t.salesCode, t.principle, t.periodYear, t.periodMonth, t.date),
}));

export const incentiveTiers = pgTable("incentive_tiers", {
    id: text("id").primaryKey(),
    principle: text("principle").notNull().default("ALL"),
    branch: text("branch").notNull().default("ALL"),
    kpiType: text("kpi_type").notNull(),
    minPercentage: doublePrecision("min_percentage").notNull(),
    maxPercentage: doublePrecision("max_percentage").notNull(),
    incentiveAmount: doublePrecision("incentive_amount").notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    kpiIdx: index("idx_incentive_tiers_kpi").on(t.kpiType),
}));

export const incentivePayments = pgTable("incentive_payments", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    salesName: text("sales_name").notNull(),
    principle: text("principle").notNull(),
    branch: text("branch").notNull(),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    totalIncentive: doublePrecision("total_incentive").notNull().default(0),
    paymentStatus: text("payment_status").$type<StatusBayarInsentif>().notNull().default("belum"),
    paymentProofUrl: text("payment_proof_url"),
    paymentDate: timestamp("payment_date"),
    paidBy: text("paid_by"),
    paidByName: text("paid_by_name"),
    // paidBy hanya terisi saat status jadi "lunas". updatedBy mencatat SETIAP perubahan
    // nominal/status, termasuk sebelum lunas (audit 2026-08-24, temuan M7).
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    periodIdx: index("idx_inc_payments_period").on(t.periodMonth, t.periodYear),
    codeIdx: index("idx_inc_payments_code").on(t.salesCode),
    statusIdx: index("idx_inc_payments_status").on(t.paymentStatus),
    // Lihat catatan di uq_sales_targets_key — constraint belum aktif di produksi.
    uniq: uniqueIndex("uq_incentive_payments_key").on(t.salesCode, t.principle, t.periodMonth, t.periodYear),
}));

// Support principle per salesman+principle+periode. Diisi Finance saat payout (setelah bulan tutup).
// Dikurangkan dari konstanta insentif GT — lihat lib/insentif-sales-calc.
// Support principle untuk SPV, per principal per periode. Tidak bisa diturunkan dari
// support sales — rasionya beda per principal (KINO 10%, MOTASA 50% dari total support
// sales-nya), jadi angkanya diinput eksplisit. Dipakai lib/insentif-spv-calc: support yang
// menutup penuh rate mengeluarkan principal itu dari hitungan jumlah principal SPV.
export const spvSupport = pgTable("spv_support", {
    id: text("id").primaryKey(),
    spvName: text("spv_name").notNull(),
    principle: text("principle").notNull(),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    supportAmount: doublePrecision("support_amount").notNull().default(0),
    inputBy: text("input_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    periodIdx: index("idx_spv_support_period").on(t.periodMonth, t.periodYear),
    uniq: uniqueIndex("uq_spv_support").on(t.spvName, t.principle, t.periodMonth, t.periodYear),
}));

// Keputusan penggabungan kode sales (pergantian orang di tengah bulan).
// Prefiks rute sama + kode beda -> user konfirmasi merge atau pisah. Keputusan disimpan
// per periode karena pergantian personel terjadi per bulan.
// decision "merge" -> pencapaian fromSalesCode dilipat ke toSalesCode saat agregasi MTD.
// decision "separate" -> jangan tanya lagi utk periode ini.
export const salesCodeMerge = pgTable("sales_code_merge", {
    id: text("id").primaryKey(),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    prefix: text("prefix").notNull(),
    fromSalesCode: text("from_sales_code").notNull(),
    toSalesCode: text("to_sales_code"), // null saat decision = "separate"
    decision: text("decision").notNull(), // "merge" | "separate"
    decidedBy: text("decided_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    periodIdx: index("idx_sales_code_merge_period").on(t.periodMonth, t.periodYear),
    fromUniq: uniqueIndex("uq_sales_code_merge_from").on(t.periodMonth, t.periodYear, t.fromSalesCode),
}));

export const incentiveSupport = pgTable("incentive_support", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    principle: text("principle").notNull(),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    supportAmount: doublePrecision("support_amount").notNull().default(0),
    inputBy: text("input_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    periodIdx: index("idx_inc_support_period").on(t.periodMonth, t.periodYear),
    codeIdx: index("idx_inc_support_code").on(t.salesCode),
    // Lihat catatan di uq_sales_targets_key — constraint belum aktif di produksi. Tanpa ini,
    // baris duplikat dibaca lewat `new Map()` tanpa ORDER BY di dashboard/route.ts: baris
    // terakhir menang secara ACAK, support bisa beda antar refresh halaman yang sama.
    uniq: uniqueIndex("uq_incentive_support_key").on(t.salesCode, t.principle, t.periodMonth, t.periodYear),
}));

// ── Hierarki pelaporan SM → SPV → Sales (Bagian C) ──────────────────────────
// Additive, BELUM di-wire ke kalkulasi insentif atau scoping RBAC apapun.
// Key masih teks bebas (sales_code/spv_name/sm_name) — konsisten dgn sales_targets,
// bukan FK ke user.id (SPV/SM belum tentu punya akun login). Upsert-by-key (1 baris
// per sales_code / per spv_name) — tidak ada histori/period, reassign = overwrite.
export const spvSalesAssignment = pgTable("spv_sales_assignment", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull().unique(),
    spvName: text("spv_name").notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    spvIdx: index("idx_spv_sales_assignment_spv").on(t.spvName),
}));

export const smSpvAssignment = pgTable("sm_spv_assignment", {
    id: text("id").primaryKey(),
    spvName: text("spv_name").notNull().unique(),
    smName: text("sm_name").notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    smIdx: index("idx_sm_spv_assignment_sm").on(t.smName),
}));

// Klaim salesman baru oleh SPV (self-service kalau salesCode belum dipegang siapapun;
// kalau sudah dipegang SPV lain -> jadi pending, tunggu approve admin — "rolling").
export const spvSalesClaimRequest = pgTable("spv_sales_claim_request", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    requestedBySpvName: text("requested_by_spv_name").notNull(),
    requestedByUserId: text("requested_by_user_id").notNull(),
    previousSpvName: text("previous_spv_name"), // null kalau sebelumnya unclaimed
    status: text("status").notNull().default("pending"), // 'pending' | 'approved' | 'rejected'
    createdAt: timestamp("created_at").notNull(),
    decidedAt: timestamp("decided_at"),
    decidedByUserId: text("decided_by_user_id"),
}, (t) => ({
    statusIdx: index("idx_spv_claim_request_status").on(t.status),
    salesIdx: index("idx_spv_claim_request_sales").on(t.salesCode),
}));

// ============================================================
// Form Kontrol SUPER Module
// ============================================================

export const jksMaster = pgTable("jks_master", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    salesName: text("sales_name").notNull(),
    custCode: text("cust_code").notNull(),
    custName: text("cust_name").notNull(),
    market: text("market"),
    alamat: text("alamat"),
    kota: text("kota"),
    hariKunjungan: text("hari_kunjungan"),
    mingguPattern: text("minggu_pattern").notNull().default("all"),
    area: text("area"),
    rayon: text("rayon"),
    principle: text("principle").notNull(),
    channel: text("channel").notNull().default("TT"),
    visitFrequency: integer("visit_frequency").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    // JKS Web-LL (owner 13 Nov 2026; db/migrations/0041_jks_item_super.sql): keterangan per toko dari berkas JKS hasil hitung — semua NULL
    // untuk JKS berformat lama. urutan = urutan kunjungan hari itu; kategori AKTIF | OUTLET BARU | OUTLET POTENSI; statusJks TETAP |
    // PINDAH SALES | BARU DITUGASKAN (salesSebelum = sales nota terakhir); lokasiDari = sumber titik (GPS lapangan / perkiraan ...).
    urutan: integer("urutan"),
    kategori: text("kategori"),
    kelasA: boolean("kelas_a"),
    targetToko: numeric("target_toko", { precision: 18, scale: 2, mode: "number" }),
    omzetRata: numeric("omzet_rata", { precision: 18, scale: 2, mode: "number" }),
    statusJks: text("status_jks"),
    salesSebelum: text("sales_sebelum"),
    lokasiDari: text("lokasi_dari"),
}, (t) => ({
    salesPrincipleIdx: index("idx_jks_sales_principle").on(t.salesCode, t.principle),
    custCodeIdx: index("idx_jks_cust_code").on(t.custCode),
    principleHariIdx: index("idx_jks_principle_hari").on(t.principle, t.hariKunjungan),
    uniqueEntry: uniqueIndex("idx_jks_unique").on(t.salesCode, t.custCode, t.principle),
}));

/**
 * Kunjungan LUAR RUTE (FK-MSM2, owner 12 Okt 2026): toko yang tidak ada di rute JKS hari itu, dicari salesman (pelanggan Accurate cabangnya)
 * lalu dikunjungi dengan alur yang sama (check-in, status, merchandising, check-out tetap di ao_control_daily/merchandising_check per
 * cust_code). Di akhir sesi salesman memutuskan: masuk JKS miliknya (hari + pola minggu) / tidak / nanti (= tetap `menunggu`).
 * JEJAK baris JKS hasil konfirmasi = baris ini (`jks_id` -> jks_master.id; siapa/kapan `dikonfirmasi_*`; tanggal kunjungan `tanggal`) —
 * jks_master sendiri TIDAK diberi kolom baru. `sudah_jks` = toko sudah di JKS salesman ini pada hari lain (tidak perlu konfirmasi).
 * DDL produksi: docs/handover/DDL_FK_MSM2.sql (role pemilik; accapi_app SELECT/INSERT/UPDATE tanpa DELETE).
 */
export const kunjunganLuarRute = pgTable("kunjungan_luar_rute", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    principle: text("principle").notNull(),
    /** YYYY-MM-DD WITA, sama dengan ao_control_daily.date. */
    tanggal: text("tanggal").notNull(),
    /** customerNo Accurate LENGKAP (mis. C-100001-CBA), = cust_code baris JKS hasil konfirmasi. */
    custCode: text("cust_code").notNull(),
    custName: text("cust_name").notNull(),
    alamat: text("alamat"),
    customerId: bigint("customer_id", { mode: "number" }),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatOlehNama: text("dibuat_oleh_nama"),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    konfirmasi: text("konfirmasi").notNull().default("menunggu"),
    hari: text("hari"),
    mingguPattern: text("minggu_pattern"),
    jksId: text("jks_id"),
    dikonfirmasiOleh: text("dikonfirmasi_oleh"),
    dikonfirmasiOlehNama: text("dikonfirmasi_oleh_nama"),
    dikonfirmasiPada: timestamp("dikonfirmasi_pada", { withTimezone: true }),
    /** Batal LUNAK (owner 13 Okt): kunjungan salah tambah dibatalkan salesman pemilik; baris tetap sebagai jejak. */
    dibatalkanPada: timestamp("dibatalkan_pada", { withTimezone: true }),
    dibatalkanOleh: text("dibatalkan_oleh"),
    /** Owner 19 Des 2026 (0049): alasan wajib kunjungan luar rute (kode ALASAN_LUAR_RUTE) + tulisan salesman; NULL = baris lama / NOO. */
    alasan: text("alasan"),
    alasanCatatan: text("alasan_catatan"),
}, (t) => ({
    /** Satu toko luar rute AKTIF per salesman/principal/hari; baris batal tidak menghalangi tambah ulang. */
    unik: uniqueIndex("idx_klr_unik").on(t.salesCode, t.custCode, t.principle, t.tanggal).where(sql`${t.dibatalkanPada} IS NULL`),
    jksIdx: index("idx_klr_jks").on(t.jksId),
    konfirmasiCek: check("kunjungan_luar_rute_konfirmasi", sql`${t.konfirmasi} IN ('menunggu', 'jks', 'tidak', 'sudah_jks')`),
    isiCek: check("kunjungan_luar_rute_isi", sql`btrim(${t.salesCode}) <> '' AND btrim(${t.principle}) <> '' AND btrim(${t.custCode}) <> ''
        AND ${t.tanggal} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
    jadwalCek: check("kunjungan_luar_rute_jadwal", sql`(${t.hari} IS NULL OR ${t.hari} IN ('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'))
        AND (${t.mingguPattern} IS NULL OR ${t.mingguPattern} IN ('ganjil', 'genap', 'all'))`),
    jksCek: check("kunjungan_luar_rute_jks", sql`${t.konfirmasi} <> 'jks' OR (${t.jksId} IS NOT NULL AND ${t.hari} IS NOT NULL
        AND ${t.mingguPattern} IS NOT NULL AND ${t.dikonfirmasiPada} IS NOT NULL)`),
    batalCek: check("kunjungan_luar_rute_batal", sql`(${t.dibatalkanPada} IS NULL) = (${t.dibatalkanOleh} IS NULL)
        AND (${t.dibatalkanPada} IS NULL OR ${t.konfirmasi} <> 'jks')`),
}));

/**
 * NOO — toko baru dari kunjungan salesman (owner 13 Okt 2026, alur 29 Des 2026): pengajuan toko yang BELUM ada di Accurate. SPV tim / SM di atasnya / grup Admin
 * menyetujui (`menunggu_tax`), tim Tax memeriksa KTP (`disetujui`), Admin memeriksa lalu mendaftarkannya ke Accurate (`terdaftar`, lib/toko-baru/daftar).
 * Kunjungan NOO = baris kunjungan_luar_rute biasa (cust_code = `kode`, customer_id NULL). DATA PRIBADI: `nik` + `foto_ktp` (berkas privat
 * data/private/noo/) — tidak pernah di log, audit, atau respons daftar. DDL produksi: docs/handover/DDL_NOO.sql (accapi_app tanpa DELETE).
 */
export const nooToko = pgTable("noo_toko", {
    /** UUID dari klien = kunci idempoten kirim ulang. */
    id: text("id").primaryKey(),
    /** NOO-XXXXXXXX: rujukan untuk orang + cust_code kunjungan NOO. */
    kode: text("kode").notNull(),
    salesCode: text("sales_code").notNull(),
    principle: text("principle").notNull(),
    /** Cabang Accurate salesman saat pengajuan (cakupan O1); pelanggan yang ditautkan WAJIB cabang ini. */
    branchId: bigint("branch_id", { mode: "number" }).notNull(),
    branchName: text("branch_name"),
    /** YYYY-MM-DD WITA hari pengajuan. */
    tanggal: text("tanggal").notNull(),
    namaToko: text("nama_toko").notNull(),
    namaPemilik: text("nama_pemilik").notNull(),
    alamat: text("alamat").notNull(),
    /** Kanonik 08… (lib/form-kontrol/noo-aturan normalHp). */
    noHp: text("no_hp").notNull(),
    nik: text("nik").notNull(),
    namaKtp: text("nama_ktp").notNull(),
    fotoKtp: text("foto_ktp").notNull(),
    fotoToko: text("foto_toko").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    akurasi: doublePrecision("akurasi").notNull(),
    gpsFlag: text("gps_flag"),
    status: text("status").notNull().default("menunggu_spv"),
    duplikatDengan: text("duplikat_dengan"),
    alasanDuplikat: text("alasan_duplikat"),
    duplikatDikonfirmasi: boolean("duplikat_dikonfirmasi").notNull().default(false),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatOlehNama: text("dibuat_oleh_nama"),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    diputuskanOleh: text("diputuskan_oleh"),
    diputuskanOlehNama: text("diputuskan_oleh_nama"),
    diputuskanPada: timestamp("diputuskan_pada", { withTimezone: true }),
    alasanTolak: text("alasan_tolak"),
    customerId: bigint("customer_id", { mode: "number" }),
    customerNo: text("customer_no"),
    ditautkanOleh: text("ditautkan_oleh"),
    ditautkanOlehNama: text("ditautkan_oleh_nama"),
    ditautkanPada: timestamp("ditautkan_pada", { withTimezone: true }),
    // Alur sampai Accurate (owner 29 Des 2026; 0098). Kolomnya boleh kosong: pengajuan lama tidak punya.
    kota: text("kota"),
    /** Alamat sesuai KTP = alamat pajak di Accurate. DATA PRIBADI, sama dengan nik. */
    alamatKtp: text("alamat_ktp"),
    /** Toko yang tampak sama tetapi dinyatakan berbeda oleh Sales (kode dasar atau kode NOO), beserta alasannya. */
    mirip: text("mirip").array(),
    alasanBeda: text("alasan_beda"),
    /** Semua toko ber-KTP atau ber-HP sama yang ditunjukkan ke Sales saat menyatakan pemiliknya sama. */
    pemilikSama: text("pemilik_sama").array(),
    pajakOleh: text("pajak_oleh"),
    pajakOlehNama: text("pajak_oleh_nama"),
    pajakPada: timestamp("pajak_pada", { withTimezone: true }),
    /** Tahap yang menolak: spv | tax | admin. diputuskan_* tetap milik SPV. */
    ditolakTahap: text("ditolak_tahap"),
    ditolakOlehNama: text("ditolak_oleh_nama"),
    ditolakPada: timestamp("ditolak_pada", { withTimezone: true }),
    /** Kode pelanggan tanpa akhiran divisi; dipesan sebelum dikirim ke Accurate supaya kirim ulang memakai kode yang sama. */
    kodeOutlet: text("kode_outlet"),
}, (t) => ({
    kodeUnik: uniqueIndex("idx_noo_kode").on(t.kode),
    kodeOutletUnik: uniqueIndex("idx_noo_kode_outlet").on(t.kodeOutlet).where(sql`${t.kodeOutlet} IS NOT NULL`),
    /** Satu pelanggan Accurate satu NOO. */
    customerUnik: uniqueIndex("idx_noo_customer").on(t.customerId).where(sql`${t.customerId} IS NOT NULL`),
    salesIdx: index("idx_noo_sales").on(t.salesCode, t.status),
    antreanIdx: index("idx_noo_antrean").on(t.status, t.branchId),
    nikIdx: index("idx_noo_nik").on(t.nik).where(sql`${t.status} <> 'ditolak'`),
    hpIdx: index("idx_noo_hp").on(t.noHp).where(sql`${t.status} <> 'ditolak'`),
    statusCek: check("noo_toko_status", sql`${t.status} IN ('menunggu_spv', 'menunggu_tax', 'disetujui', 'ditolak', 'terdaftar')`),
    isiCek: check("noo_toko_isi", sql`${t.kode} ~ '^NOO-[0-9A-Z]{8}$' AND btrim(${t.salesCode}) <> '' AND btrim(${t.principle}) <> ''
        AND ${t.tanggal} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND btrim(${t.namaToko}) <> '' AND btrim(${t.namaPemilik}) <> '' AND btrim(${t.alamat}) <> ''
        AND btrim(${t.namaKtp}) <> ''`),
    pribadiCek: check("noo_toko_pribadi", sql`${t.nik} ~ '^[0-9]{16}$' AND ${t.noHp} ~ '^08[1-9][0-9]{7,10}$'
        AND ${t.fotoKtp} ~ '^[0-9a-f-]{36}[.]jpg$' AND ${t.fotoToko} ~ '^[0-9a-f-]{36}[.]jpg$' AND ${t.fotoKtp} <> ${t.fotoToko}`),
    gpsCek: check("noo_toko_gps", sql`${t.lat} BETWEEN -90 AND 90 AND ${t.lng} BETWEEN -180 AND 180 AND ${t.akurasi} >= 0`),
    duplikatCek: check("noo_toko_duplikat", sql`(${t.duplikatDengan} IS NULL) = (${t.alasanDuplikat} IS NULL)
        AND (${t.alasanDuplikat} IS NULL OR btrim(${t.alasanDuplikat}) <> '')
        AND (NOT ${t.duplikatDikonfirmasi} OR ${t.duplikatDengan} IS NOT NULL)
        AND (${t.duplikatDengan} IS NULL OR ${t.status} IN ('menunggu_spv', 'ditolak') OR ${t.duplikatDikonfirmasi})`),
    keputusanCek: check("noo_toko_keputusan", sql`(${t.status} = 'menunggu_spv') = (${t.diputuskanPada} IS NULL)
        AND (${t.diputuskanPada} IS NULL) = (${t.diputuskanOleh} IS NULL)
        AND (${t.status} = 'ditolak') = (${t.alasanTolak} IS NOT NULL)
        AND (${t.alasanTolak} IS NULL OR btrim(${t.alasanTolak}) <> '')`),
    tautanCek: check("noo_toko_tautan", sql`(${t.status} = 'terdaftar') = (${t.customerId} IS NOT NULL)
        AND (${t.customerId} IS NULL) = (${t.customerNo} IS NULL)
        AND (${t.customerId} IS NULL) = (${t.ditautkanPada} IS NULL)
        AND (${t.ditautkanPada} IS NULL) = (${t.ditautkanOleh} IS NULL)`),
}));

export const salesOutletTxn = pgTable("sales_outlet_txn", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    principle: text("principle").notNull(),
    date: text("date").notNull(),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    invoiceNumber: text("invoice_number"),
    valueDpp: doublePrecision("value_dpp").notNull().default(0),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    custDateIdx: index("idx_sot_cust_date").on(t.custCode, t.date),
    salesPeriodIdx: index("idx_sot_sales_period").on(t.salesCode, t.periodMonth, t.periodYear),
}));

export const noOrderReason = pgTable("no_order_reason", {
    id: text("id").primaryKey(),
    reasonCode: text("reason_code").notNull().unique(),
    label: text("label").notNull(),
    category: text("category").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
});

/**
 * Koordinat toko per KODE JKS (= kode pelanggan Accurate tanpa akhiran cabang), diunggah Admin (owner 16 Okt 2026, Supervisor Review §3.3):
 * penanda peta + jarak check-in ke toko. Tidak ada di customer/jks_master/Accurate. DDL: docs/handover/DDL_SUPERVISOR_REVIEW.sql
 * (accapi_app SELECT/INSERT/UPDATE, tanpa DELETE). CHECK = wilayah Indonesia.
 */
export const tokoKoordinat = pgTable("toko_koordinat", {
    custCode: text("cust_code").primaryKey(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    diperbaruiPada: timestamp("diperbarui_pada", { withTimezone: true }).notNull().defaultNow(),
    diperbaruiOleh: text("diperbarui_oleh").notNull(),
    /**
     * Owner 14 Nov 2026 (0042): radius check-in/check-out — 'fix' 100 m, 'validasi' 150 m (30 Des 2026) (lib/form-kontrol/radius.ts). Unggahan berkas selisih titik
     * (sheet SANGAT BERBEDA / BERBEDA / ALAMAT KELIRU) menandai 'validasi'; IT menyetujui pengajuan + pindah titik / Admin menetapkan titik = 'fix'.
     */
    status: text("status").notNull().default("fix"),
}, (t) => [
    check("toko_koordinat_wilayah", sql`${t.lat} BETWEEN -11 AND 6 AND ${t.lng} BETWEEN 95 AND 141`),
    check("toko_koordinat_status", sql`${t.status} IN ('fix', 'validasi')`),
]);

/**
 * Pengajuan lokasi ke IT (owner 14 Nov 2026; 0042): check-in/check-out di LUAR radius titik toko. Kunjungan tetap tersimpan (bertanda menunggu);
 * IT (form_kontrol.manage) menyetujui — opsional memindah titik toko ke titik salesman (status 'fix') — atau menolak (kunjungan tidak sah).
 * Satu baris per (salesman, toko, principal, tanggal, tahap); pengajuan ulang menimpa titik/alasan dan kembali 'menunggu'.
 */
export const pengajuanLokasi = pgTable("pengajuan_lokasi", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    principle: text("principle").notNull(),
    tanggal: text("tanggal").notNull(),
    tahap: text("tahap").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    akurasi: doublePrecision("akurasi").notNull(),
    titikLat: doublePrecision("titik_lat").notNull(),
    titikLng: doublePrecision("titik_lng").notNull(),
    statusTitik: text("status_titik").notNull(),
    jarakM: integer("jarak_m").notNull(),
    radiusM: integer("radius_m").notNull(),
    alasan: text("alasan").notNull(),
    status: text("status").notNull().default("menunggu"),
    diajukanOleh: text("diajukan_oleh"),
    diajukanPada: timestamp("diajukan_pada", { withTimezone: true }).notNull().defaultNow(),
    diputuskanOleh: text("diputuskan_oleh"),
    diputuskanPada: timestamp("diputuskan_pada", { withTimezone: true }),
    catatanPutusan: text("catatan_putusan"),
    titikDipindah: boolean("titik_dipindah").notNull().default(false),
}, (t) => [
    uniqueIndex("idx_pengajuan_lokasi_unik").on(t.salesCode, t.custCode, t.principle, t.tanggal, t.tahap),
    index("idx_pengajuan_lokasi_status").on(t.status, t.diajukanPada),
    check("pengajuan_lokasi_tahap", sql`${t.tahap} IN ('checkin', 'checkout')`),
    check("pengajuan_lokasi_status", sql`${t.status} IN ('menunggu', 'disetujui', 'ditolak')`),
    check("pengajuan_lokasi_alasan", sql`btrim(${t.alasan}) <> ''`),
]);

export const aoControlDaily = pgTable("ao_control_daily", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    principle: text("principle").notNull(),
    date: text("date").notNull(),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    status: text("status").notNull().default("not_visited"),
    orderValueDpp: doublePrecision("order_value_dpp"),
    invoiceNumber: text("invoice_number"),
    isVisited: boolean("is_visited"),
    noOrderReasonCode: text("no_order_reason_code"),
    noOrderNote: text("no_order_note"),
    checkinAt: timestamp("checkin_at"),
    checkinPhotoUrl: text("checkin_photo_url"),
    checkoutAt: timestamp("checkout_at"),
    checkoutPhotoUrl: text("checkout_photo_url"),
    /** Mode luring (0048, owner 12 Des 2026): jam server saat check-in/check-out yang diisi tanpa sinyal tiba; NULL = terkirim langsung. */
    checkinTerkirimAt: timestamp("checkin_terkirim_at"),
    checkoutTerkirimAt: timestamp("checkout_terkirim_at"),
    checkinLat: doublePrecision("checkin_lat"),
    checkinLng: doublePrecision("checkin_lng"),
    checkinAccuracy: doublePrecision("checkin_accuracy"),
    gpsFlag: text("gps_flag"), // null = OK; comma-joined flags utk review SPV
    // Titik check-out (owner 14 Nov 2026; db/migrations/0042): GPS wajib saat check-in DAN check-out (lib/form-kontrol/gps.ts); NULL = baris lama.
    checkoutLat: doublePrecision("checkout_lat"),
    checkoutLng: doublePrecision("checkout_lng"),
    checkoutAccuracy: doublePrecision("checkout_accuracy"),
    // Order kunjungan (owner 14 Nov 2026; db/migrations/0043): langkah Order kunjungan ORDER selesai. order_ref = 'websales:<id>' (order masuk
    // antrean Web Sales) | 'principal' (salesman tipe principal menekan "Sudah input order"; tidak ada yang dikirim ke Accurate). NULL = belum / baris lama.
    orderRef: text("order_ref"),
    orderDicatatPada: timestamp("order_dicatat_pada", { withTimezone: true }),
    // Tagihan kunjungan (owner 16 Nov 2026; db/migrations/0044): toko dengan nota belum lunas -> salesman mencatat hasil tagih di langkah Status.
    // 'tertagih' (tagih_nominal > 0) | 'tidak_tertagih' (tagih_alasan = kode ALASAN_TIDAK_TERTAGIH) | NULL = toko tanpa nota / baris lama.
    tagihStatus: text("tagih_status"),
    tagihNominal: numeric("tagih_nominal", { precision: 18, scale: 2, mode: "number" }),
    tagihAlasan: text("tagih_alasan"),
    tagihCatatan: text("tagih_catatan"),
    // Tagih per nota (owner 11 Des 2026; db/migrations/0047): nota yang dibayar [{ fakturId, nomor, nominal }] (Σ nominal = tagih_nominal), cara
    // bayar satu per kunjungan, foto bukti WAJIB untuk semua cara, giro + nomor BG + jatuh tempo. NULL semua = baris lama / tidak tertagih.
    tagihNota: jsonb("tagih_nota").$type<{ fakturId: number; nomor: string; nominal: number; sisaAwal?: number; diposting?: number;
        rincian?: { komponen?: string; cara: "tunai" | "transfer" | "giro"; nominal: number; bank?: string }[] }[]>(),
    // P0.4 (owner 21 Des 2026; db/migrations/0052): instrumen pembayaran satu kunjungan [{ id k1.., cara, nominal, bank, referensi, fotoUrl,
    // giroNomor, giroJatuhTempo }] — dua transfer beda bank / dua giro boleh. NULL = baris sebelum P0.4 (instrumen dibangun dari rincian nota).
    tagihPembayaran: jsonb("tagih_pembayaran").$type<{ id?: string; cara: "tunai" | "transfer" | "giro"; nominal: number; bank?: string;
        referensi?: string | null; fotoUrl?: string | null; giroNomor?: string | null; giroJatuhTempo?: string | null }[]>(),
    tagihCara: text("tagih_cara").$type<"tunai" | "transfer" | "giro">(),
    tagihFotoUrl: text("tagih_foto_url"),
    tagihGiroNomor: text("tagih_giro_nomor"),
    tagihGiroJatuhTempo: date("tagih_giro_jatuh_tempo"),
    // Validasi wajah check-in (owner 16 Nov 2026; 0044): selfie check-in vs wajah_acuan salesman (lib/form-kontrol/wajah.ts STATUS_WAJAH).
    // Tidak pernah menolak kunjungan; 'beda' / 'tanpa_wajah' = ditinjau SPV. wajah_skor = kemiripan kosinus (null bila tidak dibandingkan).
    // Kunjungan Sales (owner 22 Des 2026; db/migrations/0056): langkah Stok selesai / dilewati beralasan (STOK_LEWAT), kondisi toko (KONDISI_TOKO),
    // tujuan 'cek_outlet' = kunjungan outlet NKA (bukan "tidak order"). NULL semua = baris lama.
    stokDicatatPada: timestamp("stok_dicatat_pada", { withTimezone: true }),
    stokLewat: text("stok_lewat"),
    kondisiToko: text("kondisi_toko"),
    kondisiCatatan: text("kondisi_catatan"),
    tujuan: text("tujuan"),
    // Petugas yang check-in (db/migrations/0057): akun pengganti atau SPV tercatat apa adanya; NULL = baris lama.
    petugasId: text("petugas_id"),
    petugasNama: text("petugas_nama"),
    wajahStatus: text("wajah_status"),
    wajahSkor: doublePrecision("wajah_skor"),
    autoMatched: boolean("auto_matched").notNull().default(false),
    source: text("source").notNull().default("manual"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    salesDateIdx: index("idx_ao_sales_date").on(t.salesCode, t.date),
    dateIdx: index("idx_ao_date").on(t.date), // 0066
    custPeriodIdx: index("idx_ao_cust_period").on(t.custCode, t.periodMonth, t.periodYear),
    statusIdx: index("idx_ao_status").on(t.status),
    uniqueEntry: uniqueIndex("idx_ao_unique").on(t.salesCode, t.custCode, t.principle, t.date),
    kunjunganCek: check("ao_control_daily_kunjungan", sql`(${t.stokLewat} IS NULL OR ${t.stokLewat} IN ('toko_tutup', 'menolak', 'khusus_tagih', 'cek_outlet'))
        AND (${t.tujuan} IS NULL OR ${t.tujuan} = 'cek_outlet')
        AND (${t.kondisiToko} IS NULL OR ${t.kondisiToko} IN ('tutup_sementara', 'libur_rutin', 'pemilik_tidak_ada', 'pindah', 'ganti_pemilik', 'tutup_permanen',
            'alamat_tidak_ditemukan', 'menolak_kunjungan', 'kendala_akses'))`),
    // 0044 (NOT VALID di DB: baris lama semuanya NULL).
    tagihCek: check("ao_control_daily_tagih", sql`(${t.tagihStatus} IS NULL AND ${t.tagihNominal} IS NULL AND ${t.tagihAlasan} IS NULL)
        OR (${t.tagihStatus} = 'tertagih' AND ${t.tagihNominal} > 0 AND ${t.tagihAlasan} IS NULL)
        OR (${t.tagihStatus} = 'tidak_tertagih' AND ${t.tagihNominal} IS NULL AND btrim(coalesce(${t.tagihAlasan}, '')) <> '')`),
    wajahCek: check("ao_control_daily_wajah", sql`${t.wajahStatus} IS NULL OR ${t.wajahStatus} IN ('cocok', 'beda', 'tanpa_wajah', 'acuan_baru', 'tidak_terbaca')`),
    // 0047 (NOT VALID di DB): rincian bayar hanya pada 'tertagih', lengkap, dan giro bernomor + jatuh tempo.
    tagihBayarCek: check("ao_control_daily_tagih_bayar", sql`(${t.tagihCara} IS NULL AND ${t.tagihNota} IS NULL AND ${t.tagihFotoUrl} IS NULL
            AND ${t.tagihGiroNomor} IS NULL AND ${t.tagihGiroJatuhTempo} IS NULL)
        OR (${t.tagihStatus} = 'tertagih' AND ${t.tagihCara} IN ('tunai', 'transfer', 'giro') AND coalesce(jsonb_typeof(${t.tagihNota}), '') = 'array'
            AND btrim(coalesce(${t.tagihFotoUrl}, '')) <> ''
            AND (${t.tagihCara} = 'giro') = (${t.tagihGiroNomor} IS NOT NULL AND ${t.tagihGiroJatuhTempo} IS NOT NULL))`),
}));

/**
 * Form Tagihan (owner 11 Des 2026; 0047): daftar nota belum lunas yang dibawa salesman pada satu tanggal, disusun OTOMATIS sekali per hari
 * (lib/form-kontrol/nota-db pastikanFormTagihan) dari toko JKS rute hari itu; Incaso membuang/menambah nota dan menandai nota fisik kembali.
 * Hasil per nota (tertagih / tidak / tidak dikunjungi) DIHITUNG dari ao_control_daily, tidak disimpan. Tanpa DELETE (buang = dibuang_pada).
 */
export const formTagihan = pgTable("form_tagihan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    salesCode: text("sales_code").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    dibuatOleh: text("dibuat_oleh").notNull(),
}, (t) => [unique("uq_form_tagihan").on(t.tanggal, t.salesCode)]);

export const formTagihanNota = pgTable("form_tagihan_nota", {
    formId: bigint("form_id", { mode: "number" }).notNull().references(() => formTagihan.id),
    fakturId: bigint("faktur_id", { mode: "number" }).notNull(),
    nomor: text("nomor").notNull(),
    custCode: text("cust_code").notNull(),
    custName: text("cust_name"),
    principle: text("principle").notNull(),
    customerNo: text("customer_no").notNull(),
    tanggalFaktur: date("tanggal_faktur"),
    jatuhTempo: date("jatuh_tempo"),
    nilai: numeric("nilai", { precision: 18, scale: 2, mode: "number" }).notNull(),
    /** Sisa saat disusun/ditambah (sisa sekarang dibaca dari cache sales_invoice). */
    sisa: numeric("sisa", { precision: 18, scale: 2, mode: "number" }).notNull(),
    sumber: text("sumber").$type<"otomatis" | "tambahan">().notNull(),
    ditambahOleh: text("ditambah_oleh"),
    dibuangPada: timestamp("dibuang_pada", { withTimezone: true }),
    dibuangOleh: text("dibuang_oleh"),
    kembaliPada: timestamp("kembali_pada", { withTimezone: true }),
    kembaliOleh: text("kembali_oleh"),
}, (t) => [
    primaryKey({ name: "form_tagihan_nota_pkey", columns: [t.formId, t.fakturId] }),
    check("form_tagihan_nota_sumber", sql`${t.sumber} IN ('otomatis', 'tambahan')`),
]);

/**
 * Pembagian Incaso (owner 26 Des 2026: "setiap Incaso menangani sales yang berbeda"; 0076). Toko menang atas sales: toko jaringan dipegang satu
 * Incaso, siapa pun salesnya. `incaso` NULL = dilepas. Jenis 'akun' (0099): kode = user.id, akun itu hanya melihat bagian `incaso`. Aturan: lib/form-kontrol/incaso.ts.
 */
export const incasoBagian = pgTable("incaso_bagian", {
    jenis: text("jenis").$type<"sales" | "toko" | "akun">().notNull(),
    kode: text("kode").notNull(),
    incaso: text("incaso"),
    olehNama: text("oleh_nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull(),
}, (t) => [
    primaryKey({ name: "incaso_bagian_pkey", columns: [t.jenis, t.kode] }),
    check("incaso_bagian_jenis", sql`${t.jenis} IN ('sales', 'toko', 'akun')`),
    check("incaso_bagian_isi", sql`btrim(${t.kode}) <> '' AND (${t.incaso} IS NULL OR btrim(${t.incaso}) <> '')`),
]);

/**
 * Wajah acuan salesman (owner 16 Nov 2026; 0044): satu sidik wajah (128 angka SFace, FastAPI /wajah/sidik) per salesman, diambil dari check-in
 * pertama yang berwajah (sumber 'checkin'). Check-in berikutnya dibandingkan dengannya (lib/form-kontrol/wajah.ts). Admin/SPV mengosongkannya
 * (DELETE) di Hierarki bila acuannya keliru -> check-in berikut menjadi acuan baru. Data biometrik: hanya dibaca server, tidak dikirim ke layar.
 */
export const wajahAcuan = pgTable("wajah_acuan", {
    salesCode: text("sales_code").primaryKey(),
    sidik: doublePrecision("sidik").array().notNull(),
    fotoUrl: text("foto_url").notNull(),
    sumber: text("sumber").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    dibuatOleh: text("dibuat_oleh"),
}, (t) => [
    check("wajah_acuan_sidik", sql`cardinality(${t.sidik}) = 128`),
    check("wajah_acuan_sumber", sql`${t.sumber} IN ('checkin')`),
]);

/**
 * Ringkasan faktur INV per tanggal × cabang (principal) × salesman × pelanggan × barang (owner 22 Des 2026; 0055). TURUNAN dari sales_invoice:
 * lib/form-kontrol/omzet-barang.ts mengganti satu tanggal utuh. `dpp` = Σ dppAmount; `qty` = satuan terkecil, bonus (harga 0) tidak dihitung.
 */
export const omzetBarangHari = pgTable("omzet_barang_hari", {
    tanggal: date("tanggal").notNull(),
    cabang: text("cabang").notNull(),
    /** accurate_employee.id; 0 = faktur tanpa salesman. */
    salesmanId: bigint("salesman_id", { mode: "number" }).notNull(),
    customerNo: text("customer_no").notNull(),
    itemNo: text("item_no").notNull(),
    dpp: numeric("dpp", { precision: 18, scale: 2, mode: "number" }).notNull(),
    qty: numeric("qty", { mode: "number" }).notNull(),
    faktur: integer("faktur").notNull(),
    /** 0061: harga x jumlah sebelum potongan (bonus berharga ikut). NULL = tanggal itu dihitung sebelum 0061. */
    bruto: numeric("bruto", { precision: 18, scale: 2, mode: "number" }),
}, (t) => [
    primaryKey({ name: "omzet_barang_hari_pkey", columns: [t.tanggal, t.cabang, t.salesmanId, t.customerNo, t.itemNo] }),
    index("idx_obh_toko").on(t.customerNo, t.tanggal),
]);

export const omzetHariStatus = pgTable("omzet_hari_status", {
    tanggal: date("tanggal").primaryKey(),
    faktur: integer("faktur").notNull(),
    tanpaRincian: integer("tanpa_rincian").notNull(),
    sidik: text("sidik").notNull(),
    dihitungPada: timestamp("dihitung_pada", { withTimezone: true }).notNull(),
});

/**
 * Item Super (owner 13 Nov 2026; 0041. Sejak 22 Des 2026 / 0055 dihitung dari faktur Accurate, bukan unggahan): barang yang membentuk 80% omzet
 * 6 bulan penuh terakhir per principal × channel (GT, MT, OFFICE), plus daftar per salesman (`salesCode` terisi). Satu baris = satu SARAN: varian
 * bertiga belas digit sama digabung; kode utama = omzet terbesar yang masih aktif, varian di `kodeLain`. Hitung ulang mengganti seluruh tabel.
 */
export const itemSuper = pgTable("item_super", {
    id: text("id").primaryKey(),
    principle: text("principle").notNull(),
    channel: text("channel").notNull(),
    /** "" = semua sales channel itu; terisi = daftar MT khusus salesman ini. */
    salesCode: text("sales_code").notNull().default(""),
    kodeBarang: text("kode_barang").notNull(),
    kodeLain: text("kode_lain").array().notNull().default(sql`'{}'::text[]`),
    namaBarang: text("nama_barang").notNull(),
    peringkat: integer("peringkat").notNull(),
    kontribusi: numeric("kontribusi", { precision: 9, scale: 6, mode: "number" }),
    omzetRata: numeric("omzet_rata", { precision: 18, scale: 2, mode: "number" }),
    jumlahToko: integer("jumlah_toko"),
    periode: text("periode").notNull(),
    diunggahOleh: text("diunggah_oleh").notNull(),
    diunggahPada: timestamp("diunggah_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    uniqueIndex("idx_item_super_unik").on(t.principle, t.channel, t.salesCode, t.kodeBarang),
    check("item_super_channel", sql`${t.channel} IN ('GT', 'MT', 'NKA', 'OFFICE')`),
]);

/**
 * Penawaran item super per kunjungan (owner 13 Nov 2026; 0041): langkah Merchandising mencatat tiap saran — ditawarkan atau tidak, dipesan
 * atau tidak, dan ALASAN bila tidak dipesan (termasuk tidak ditawarkan). Kunci = kunjungan (sales, toko, principal, tanggal) + kode saran.
 */
export const tawaranItemSuper = pgTable("tawaran_item_super", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    principle: text("principle").notNull(),
    /** YYYY-MM-DD WITA, sama dengan ao_control_daily.date. */
    tanggal: text("tanggal").notNull(),
    kodeBarang: text("kode_barang").notNull(),
    namaBarang: text("nama_barang").notNull(),
    ditawarkan: boolean("ditawarkan").notNull(),
    /** null bila tidak ditawarkan. */
    dipesan: boolean("dipesan"),
    /** Kode ALASAN_ITEM_SUPER (lib/form-kontrol/item-super.ts); wajib bila tidak dipesan. */
    alasan: text("alasan"),
    catatan: text("catatan"),
    dibuatOleh: text("dibuat_oleh").notNull(),
    diperbaruiPada: timestamp("diperbarui_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    uniqueIndex("idx_tis_unik").on(t.salesCode, t.custCode, t.principle, t.tanggal, t.kodeBarang),
    index("idx_tis_sales_tanggal").on(t.salesCode, t.tanggal),
    check("tawaran_item_super_isi", sql`(${t.ditawarkan} AND ${t.dipesan} IS NOT NULL) OR (NOT ${t.ditawarkan} AND ${t.dipesan} IS NULL)`),
    check("tawaran_item_super_alasan", sql`${t.dipesan} IS TRUE OR ${t.alasan} IS NOT NULL`),
]);

/**
 * Nomor telepon toko yang dikonfirmasi Sales saat kunjungan (owner 29 Des 2026; 0096). Hanya bertambah: nomor yang berlaku = baris terakhir yang bernomor.
 * `id` dari ponsel, jadi kiriman ulang aman. Belum ditulis ke Accurate.
 */
export const tokoTelepon = pgTable("toko_telepon", {
    id: uuid("id").primaryKey(),
    /** Kode toko tanpa akhiran divisi. */
    kodeToko: text("kode_toko").notNull(),
    custCode: text("cust_code").notNull(),
    salesCode: text("sales_code").notNull(),
    principle: text("principle").notNull(),
    tanggal: date("tanggal").notNull(),
    status: text("status").$type<"benar" | "ganti" | "baru" | "belum">().notNull(),
    /** Kanonik 08… atau 0 + kode kota (lib/form-kontrol/telepon periksaNomor); null hanya bila status "belum". */
    nomor: text("nomor"),
    /** Kode ALASAN_TELEPON; hanya bila status "belum". */
    alasan: text("alasan"),
    oleh: text("oleh").notNull(),
    olehNama: text("oleh_nama").notNull(),
    /** Jam kejadian (jam ponsel bila kirimannya tertunda). */
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("idx_toko_telepon").on(t.kodeToko, t.pada.desc())]);

/**
 * Stok toko saat kunjungan (owner 14 Nov 2026; 0043): di halaman order kunjungan salesman mengisi stok toko sekarang untuk barang dari riwayat
 * pengambilan toko (faktur Accurate 3 bulan, per barang + satuan), sebelum input order. Satu baris per kunjungan × barang × satuan; simpan ulang
 * menimpa. accapi_app tanpa DELETE.
 */
export const stokTokoKunjungan = pgTable("stok_toko_kunjungan", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    principle: text("principle").notNull(),
    tanggal: text("tanggal").notNull(),
    kodeBarang: text("kode_barang").notNull(),
    namaBarang: text("nama_barang").notNull(),
    satuan: text("satuan").notNull(),
    stok: numeric("stok", { precision: 14, scale: 2, mode: "number" }).notNull(),
    rataBulan: numeric("rata_bulan", { precision: 14, scale: 2, mode: "number" }),
    /** Harga daftar pelanggan per satuan baris dan saran order saat disimpan (0056); NULL = harga tak ada / baris lama. */
    hargaSatuan: numeric("harga_satuan", { precision: 18, scale: 4, mode: "number" }),
    saran: numeric("saran", { precision: 14, scale: 2, mode: "number" }),
    /** 0078: diisi hanya bila stoknya jauh di atas pembelian terbanyak toko dalam 30 hari; SPV memeriksanya. */
    maksBulan: numeric("maks_bulan", { precision: 14, scale: 2, mode: "number" }),
    cekHasil: text("cek_hasil"), cekCatatan: text("cek_catatan"), cekOleh: text("cek_oleh"), cekNama: text("cek_nama"), cekPada: timestamp("cek_pada", { withTimezone: true }),
    dibuatOleh: text("dibuat_oleh").notNull(),
    diperbaruiPada: timestamp("diperbarui_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    uniqueIndex("idx_stok_toko_kunjungan_unik").on(t.salesCode, t.custCode, t.principle, t.tanggal, t.kodeBarang, t.satuan),
    check("stok_toko_kunjungan_stok", sql`${t.stok} >= 0`),
    index("idx_stok_toko_kunjungan_cek").on(t.salesCode, t.tanggal).where(sql`${t.maksBulan} IS NOT NULL AND ${t.cekPada} IS NULL`),
    check("stok_toko_kunjungan_cek", sql`(${t.cekHasil} IS NULL AND ${t.cekOleh} IS NULL AND ${t.cekPada} IS NULL) OR (${t.cekHasil} IN ('memang_ada', 'salah_isi') AND ${t.maksBulan} IS NOT NULL AND ${t.cekOleh} IS NOT NULL AND ${t.cekPada} IS NOT NULL)`),
]);

/** Cek outlet NKA (owner 22 Des 2026, Q1154; 0056): ketersediaan, display, harga, promo — satu baris per kunjungan, simpan ulang menimpa. */
export const cekOutletKunjungan = pgTable("cek_outlet_kunjungan", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    principle: text("principle").notNull(),
    tanggal: text("tanggal").notNull(),
    isi: jsonb("isi").$type<{ butir: string; hasil: string; catatan: string | null; fotoUrl: string | null }[]>().notNull(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    diperbaruiPada: timestamp("diperbarui_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("idx_cek_outlet_unik").on(t.salesCode, t.custCode, t.principle, t.tanggal),
    check("cek_outlet_kunjungan_isi", sql`jsonb_typeof(${t.isi}) = 'array'`)]);

/**
 * Permintaan retur dari kunjungan (owner 22 Des 2026, Q1076 + Q983; 0056), satu baris per barang. Admin memutus per barang (disetujui / sebagian /
 * ditolak); barang tetap di toko sampai ada otorisasi. Tidak menulis Accurate dan tidak membuat SRB. Status: docs/MESIN_STATUS.md.
 */
export const returKunjungan = pgTable("retur_kunjungan", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    custName: text("cust_name").notNull(),
    principle: text("principle").notNull(),
    tanggal: text("tanggal").notNull(),
    kodeBarang: text("kode_barang").notNull(),
    namaBarang: text("nama_barang").notNull(),
    satuan: text("satuan").notNull(),
    jumlah: numeric("jumlah", { precision: 14, scale: 2, mode: "number" }).notNull(),
    kondisi: text("kondisi").notNull(),
    keterangan: text("keterangan"),
    batch: text("batch"),
    kedaluwarsa: date("kedaluwarsa"),
    fotoUrl: text("foto_url").notNull(),
    kandidatFaktur: text("kandidat_faktur").array().notNull().default(sql`'{}'::text[]`),
    status: text("status").notNull().default("diajukan"),
    jumlahDisetujui: numeric("jumlah_disetujui", { precision: 14, scale: 2, mode: "number" }),
    catatanPutusan: text("catatan_putusan"),
    diputusOleh: text("diputus_oleh"),
    diputusPada: timestamp("diputus_pada", { withTimezone: true }),
    /** 0068: SRB yang memuat baris ini, dan faktur asal yang dipilih Admin (null = belum ditemukan, alasannya di catatan putusan). */
    srbId: bigint("srb_id", { mode: "number" }),
    fakturAsal: text("faktur_asal"),
    /** 0078: pengambilan, yang sudah diretur, dan fakturnya saat diajukan (lib/retur/sisa); null = permintaan lama. */
    hitung: jsonb("hitung").$type<HitungRetur>(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_retur_kunjungan_status").on(t.status, t.dibuatPada),
    index("idx_retur_kunjungan_toko").on(t.salesCode, t.custCode, t.principle, t.tanggal),
    check("retur_kunjungan_jumlah", sql`${t.jumlah} > 0`),
    check("retur_kunjungan_kondisi", sql`${t.kondisi} IN ('rusak', 'kedaluwarsa', 'hampir_kedaluwarsa', 'salah_kirim', 'tidak_laku', 'salah_order', 'kemasan', 'program_berubah', 'ditarik_principal', 'lainnya')`),
    check("retur_kunjungan_putusan", sql`(${t.status} = 'diajukan' AND ${t.jumlahDisetujui} IS NULL AND ${t.diputusOleh} IS NULL)
        OR (${t.status} = 'dibatalkan' AND ${t.jumlahDisetujui} IS NULL)
        OR (${t.status} = 'disetujui' AND ${t.jumlahDisetujui} = ${t.jumlah} AND ${t.diputusOleh} IS NOT NULL)
        OR (${t.status} = 'sebagian' AND ${t.jumlahDisetujui} > 0 AND ${t.jumlahDisetujui} < ${t.jumlah} AND ${t.diputusOleh} IS NOT NULL)
        OR (${t.status} = 'ditolak' AND ${t.jumlahDisetujui} = 0 AND ${t.diputusOleh} IS NOT NULL AND char_length(btrim(coalesce(${t.catatanPutusan}, ''))) >= 5)`),
]);

/** Sales lapangan (owner 22 Des 2026; 0057): pengganti sementara, kalender kerja, putusan frekuensi, peluang jual. Status: docs/MESIN_STATUS.md. */
export const penggantiKunjungan = pgTable("pengganti_kunjungan", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    petugasId: text("petugas_id").notNull(),
    petugasKode: text("petugas_kode").notNull(),
    petugasNama: text("petugas_nama").notNull(),
    dari: date("dari").notNull(),
    sampai: date("sampai").notNull(),
    alasan: text("alasan").notNull(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    dicabutOleh: text("dicabut_oleh"),
    dicabutPada: timestamp("dicabut_pada", { withTimezone: true }),
}, (t) => [
    index("idx_pengganti_petugas").on(t.petugasId, t.sampai).where(sql`${t.dicabutPada} IS NULL`),
    index("idx_pengganti_sales").on(t.salesCode, t.sampai),
    check("pengganti_kunjungan_masa", sql`${t.sampai} >= ${t.dari} AND ${t.sampai} - ${t.dari} <= 30`),
    check("pengganti_kunjungan_orang", sql`${t.petugasKode} <> ${t.salesCode}`),
    check("pengganti_kunjungan_alasan", sql`${t.alasan} IN ('sakit', 'cuti', 'izin', 'kosong')`),
]);

export const kalenderKerja = pgTable("kalender_kerja", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    /** "" = semua tim. */
    principle: text("principle").notNull().default(""),
    kerja: boolean("kerja").notNull(),
    keterangan: text("keterangan").notNull(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_kalender_kerja").on(t.tanggal, t.principle, t.id.desc()),
    check("kalender_kerja_ket", sql`char_length(btrim(${t.keterangan})) >= 3`),
]);

/** Rencana kunjungan per Sales per tanggal, dicatat tiap malam (P0.6; 0061): rute dan target yang berlaku HARI ITU, supaya mutasi JKS tidak mengubah tanggal yang lewat. */
export const rencanaKunjunganHari = pgTable("rencana_kunjungan_hari", {
    tanggal: date("tanggal").notNull(),
    salesCode: text("sales_code").notNull(),
    principle: text("principle").notNull(),
    toko: integer("toko").notNull(),
    terjadwal: integer("terjadwal").notNull(),
    target: numeric("target", { precision: 18, scale: 2, mode: "number" }).notNull(),
    dicatatPada: timestamp("dicatat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    primaryKey({ name: "rencana_kunjungan_hari_pkey", columns: [t.tanggal, t.salesCode, t.principle] }),
    check("rencana_kunjungan_hari_isi", sql`${t.toko} >= 0 AND ${t.terjadwal} >= 0 AND ${t.terjadwal} <= ${t.toko} AND ${t.target} >= 0`),
]);

/** Putusan atas satu versi definisi KPI beserta salinan isinya (P0.6; 0061). Hanya bertambah; statusnya dihitung lib/kpi/kamus statusDefinisi. */
export const kpiPengesahan = pgTable("kpi_pengesahan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kode: text("kode").notNull(),
    versi: integer("versi").notNull(),
    keputusan: text("keputusan").$type<"disahkan" | "ditolak">().notNull(),
    isi: jsonb("isi").$type<Definisi>().notNull(),
    catatan: text("catatan").notNull().default(""),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_kpi_pengesahan").on(t.kode, t.versi, t.id),
    check("kpi_pengesahan_keputusan", sql`${t.keputusan} IN ('disahkan', 'ditolak') AND (${t.keputusan} = 'disahkan' OR char_length(btrim(${t.catatan})) >= 10)`),
]);

/** Laporan rekonsiliasi KPI saat diterbitkan (P0.6; 0061): angka dan versi definisinya dibekukan. `ke` = terbitan keberapa untuk bulan itu. */
export const kpiTerbitan = pgTable("kpi_terbitan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    periode: text("periode").notNull(),
    ke: integer("ke").notNull(),
    sampai: date("sampai").notNull(),
    isi: jsonb("isi").$type<Rekonsiliasi>().notNull(),
    definisi: jsonb("definisi").$type<{ kode: string; versi: number; status: string }[]>().notNull(),
    catatan: text("catatan").notNull().default(""),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    unique("uq_kpi_terbitan").on(t.periode, t.ke),
    check("kpi_terbitan_isi", sql`${t.periode} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND ${t.ke} >= 1 AND (${t.ke} = 1 OR char_length(btrim(${t.catatan})) >= 10)`),
]);

// ---- Pusat Barang (P1.2, 0062; owner Q94, Q99, Q160, Q1157). Aturannya di lib/pusat-barang/aturan.ts.
const jejakPutusan = {
    dibuatOleh: text("dibuat_oleh").notNull(), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    diputusOleh: text("diputus_oleh"), diputusNama: text("diputus_nama"), diputusPada: timestamp("diputus_pada", { withTimezone: true }),
};
/** Barang yang dipesan atau datang sebelum masternya ada. Tidak pernah ikut ke Accurate; `final` = sudah dihubungkan ke `itemNo`. */
export const barangSementara = pgTable("barang_sementara", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kode: text("kode").notNull(),
    principal: text("principal").notNull(),
    kodePrincipal: text("kode_principal").notNull(),
    nama: text("nama").notNull(),
    barcode: text("barcode").notNull().default(""),
    satuan: text("satuan").notNull().default(""),
    isiKarton: numeric("isi_karton", { mode: "number" }),
    harga: numeric("harga", { precision: 18, scale: 2, mode: "number" }),
    keterangan: text("keterangan").notNull().default(""),
    status: text("status").$type<StatusSementara>().notNull().default("menunggu"),
    itemNo: text("item_no"),
    catatan: text("catatan").notNull().default(""),
    ...jejakPutusan,
}, (t) => [
    unique("uq_barang_sementara_kode").on(t.kode),
    uniqueIndex("uq_barang_sementara_tunggu").on(t.principal, t.kodePrincipal).where(sql`${t.status} = 'menunggu'`),
    check("barang_sementara_isi", sql`${t.status} IN ('menunggu', 'final', 'batal') AND (${t.isiKarton} IS NULL OR ${t.isiKarton} > 0) AND (${t.status} <> 'final' OR ${t.itemNo} IS NOT NULL) AND (${t.status} = 'menunggu' OR ${t.diputusOleh} IS NOT NULL)`),
]);
/** Generasi kemasan satu kode Accurate; isi karton lama tetap berlaku untuk transaksi sebelum `berlakuSejak` generasi berikutnya (Q211). */
export const barangKemasan = pgTable("barang_kemasan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    itemNo: text("item_no").notNull(),
    principal: text("principal").notNull(),
    kodePrincipal: text("kode_principal").notNull(),
    nama: text("nama").notNull(),
    barcode: text("barcode").notNull().default(""),
    isiKarton: numeric("isi_karton", { mode: "number" }),
    berlakuSejak: date("berlaku_sejak").notNull(),
    status: text("status").$type<StatusUsulan>().notNull().default("usulan"),
    catatan: text("catatan").notNull().default(""),
    ...jejakPutusan,
}, (t) => [
    uniqueIndex("uq_barang_kemasan").on(t.itemNo, t.principal, t.kodePrincipal, t.berlakuSejak).where(sql`${t.status} <> 'ditolak'`),
    check("barang_kemasan_isi", sql`${t.status} IN ('usulan', 'sah', 'ditolak') AND (${t.isiKarton} IS NULL OR ${t.isiKarton} > 0) AND (${t.status} = 'usulan' OR ${t.diputusOleh} IS NOT NULL)`),
]);
/** Rencana ganti nama barang di Accurate; `hasil` = bacaan sebelum dan sesudah penulisan. */
export const barangGantiNama = pgTable("barang_ganti_nama", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    itemId: bigint("item_id", { mode: "number" }).notNull(),
    itemNo: text("item_no").notNull(),
    namaLama: text("nama_lama").notNull(),
    namaBaru: text("nama_baru").notNull(),
    alasan: text("alasan").notNull(),
    status: text("status").$type<StatusGanti>().notNull().default("usulan"),
    catatan: text("catatan").notNull().default(""),
    hasil: jsonb("hasil").$type<HasilGanti>(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    disahkanOleh: text("disahkan_oleh"),
    disahkanNama: text("disahkan_nama"),
    disahkanPada: timestamp("disahkan_pada", { withTimezone: true }),
    dijalankanNama: text("dijalankan_nama"),
    dijalankanPada: timestamp("dijalankan_pada", { withTimezone: true }),
    diubahPada: timestamp("diubah_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    uniqueIndex("uq_barang_ganti_nama_berjalan").on(t.itemId).where(sql`${t.status} IN ('usulan', 'menunggu_stok', 'dijalankan', 'periksa')`),
    check("barang_ganti_nama_isi", sql`${t.status} IN ('usulan', 'menunggu_stok', 'dijalankan', 'selesai', 'periksa', 'ditolak', 'batal') AND ${t.namaLama} <> ${t.namaBaru} AND (${t.status} IN ('usulan', 'ditolak', 'batal') OR ${t.disahkanOleh} IS NOT NULL) AND (${t.status} NOT IN ('dijalankan', 'selesai', 'periksa') OR ${t.dijalankanPada} IS NOT NULL)`),
]);
/** Cek fisik kemasan lama per gudang; hanya bertambah, yang berlaku baris terbaru tiap gudang. */
export const barangSisaLama = pgTable("barang_sisa_lama", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gantiId: bigint("ganti_id", { mode: "number" }).notNull().references(() => barangGantiNama.id),
    gudang: text("gudang").notNull(),
    sisa: numeric("sisa", { mode: "number" }).notNull(),
    bersih: boolean("bersih").notNull(),
    catatan: text("catatan").notNull().default(""),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_barang_sisa_lama").on(t.gantiId, t.id),
    check("barang_sisa_lama_isi", sql`${t.sisa} >= 0 AND btrim(${t.gudang}) <> ''`),
]);
export const barangKatalog = pgTable("barang_katalog", {
    itemNo: text("item_no").primaryKey(),
    principal: text("principal").notNull(),
    merek: text("merek").notNull().default(""),
    kategori: text("kategori").notNull().default(""),
    subkategori: text("subkategori").notNull().default(""),
    jenis: text("jenis").notNull(),
    atribut: text("atribut").notNull().default(""),
    kanal: text("kanal").notNull().default(""),
    status: text("status").$type<StatusUsulan>().notNull().default("usulan"),
    diubahNama: text("diubah_nama").notNull(),
    diubahPada: timestamp("diubah_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_barang_katalog_jenis").on(t.principal, t.jenis),
    check("barang_katalog_status", sql`${t.status} IN ('usulan', 'sah', 'ditolak')`),
]);
/** Hubungan komersial antar jenis barang (Q1157-Q1158). Bukan penggabungan kode dan tidak membuka transaksi principal lain. */
export const barangRelasi = pgTable("barang_relasi", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    principalAsal: text("principal_asal").notNull(),
    jenisAsal: text("jenis_asal").notNull(),
    principalTujuan: text("principal_tujuan").notNull(),
    jenisTujuan: text("jenis_tujuan").notNull(),
    hubungan: text("hubungan").$type<Hubungan>().notNull(),
    alasan: text("alasan").notNull().default(""),
    status: text("status").$type<StatusUsulan>().notNull().default("usulan"),
    catatan: text("catatan").notNull().default(""),
    diputusNama: text("diputus_nama"),
    diputusPada: timestamp("diputus_pada", { withTimezone: true }),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    unique("uq_barang_relasi").on(t.principalAsal, t.jenisAsal, t.principalTujuan, t.jenisTujuan, t.hubungan),
    check("barang_relasi_isi", sql`${t.hubungan} IN ('pelengkap', 'pengganti', 'kategori_sama') AND ${t.status} IN ('usulan', 'sah', 'ditolak') AND (${t.status} = 'usulan' OR ${t.diputusNama} IS NOT NULL)`),
]);
export const barangLog = pgTable("barang_log", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    bagian: text("bagian").notNull(),
    kunci: text("kunci").notNull(),
    aksi: text("aksi").notNull(),
    sebelum: jsonb("sebelum"),
    sesudah: jsonb("sesudah"),
    alasan: text("alasan").notNull().default(""),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("idx_barang_log").on(t.bagian, t.kunci, t.id)]);

export const usulanFrekuensi = pgTable("usulan_frekuensi", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    custName: text("cust_name").notNull(),
    principle: text("principle").notNull(),
    periode: text("periode").notNull(),
    sekarang: integer("sekarang").notNull(),
    usulan: integer("usulan").notNull(),
    bukti: jsonb("bukti").notNull(),
    putusan: text("putusan").notNull(),
    catatan: text("catatan"),
    diputusOleh: text("diputus_oleh").notNull(),
    diputusPada: timestamp("diputus_pada", { withTimezone: true }).notNull().defaultNow(),
    /** 0065: hari pertama JKS terlihat memakai frekuensi yang disetujui; satu putaran dihitung sejak hari ini. */
    diterapkanPada: date("diterapkan_pada"),
    tinjauPutusan: text("tinjau_putusan"),
    tinjauCatatan: text("tinjau_catatan"),
    tinjauOleh: text("tinjau_oleh"),
    tinjauPada: timestamp("tinjau_pada", { withTimezone: true }),
    tinjauBukti: jsonb("tinjau_bukti"),
}, (t) => [
    unique("usulan_frekuensi_unik").on(t.salesCode, t.custCode, t.principle, t.periode),
    check("usulan_frekuensi_putusan", sql`${t.putusan} IN ('disetujui', 'ditolak')`),
    check("usulan_frekuensi_tinjau", sql`${t.tinjauPutusan} IS NULL OR (${t.tinjauPutusan} IN ('pertahankan', 'kembalikan') AND ${t.diterapkanPada} IS NOT NULL AND ${t.tinjauPada} IS NOT NULL)`),
]);

// Tindakan dari temuan Kinerja Sales (P1.4, owner Q70, Q71, Q1011). DDL: db/migrations/0065_analisis_sales.sql.
export const tindakanSales = pgTable("tindakan_sales", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    salesName: text("sales_name").notNull(),
    principle: text("principle").notNull().default(""),
    jenis: text("jenis").$type<"tugas" | "pendampingan">().notNull(),
    /** Kode temuan (lib/kpi-sales periksaBukti); kosong = ditulis sendiri oleh atasan. */
    temuan: text("temuan").notNull().default(""),
    judul: text("judul").notNull(),
    bukti: text("bukti").notNull().default(""),
    isi: text("isi").notNull(),
    picId: text("pic_id").notNull(),
    picNama: text("pic_nama").notNull(),
    tenggat: date("tenggat").notNull(),
    tinjauMulai: date("tinjau_mulai").notNull(),
    angkaAwal: jsonb("angka_awal"),
    angkaAkhir: jsonb("angka_akhir"),
    status: text("status").$type<"terbuka" | "dikerjakan" | "selesai" | "dibatalkan">().notNull().default("terbuka"),
    putaran: integer("putaran").notNull().default(1),
    riwayat: jsonb("riwayat").notNull().default(sql`'[]'::jsonb`),
    hasil: text("hasil"),
    hasilNama: text("hasil_nama"),
    hasilPada: timestamp("hasil_pada", { withTimezone: true }),
    putusan: text("putusan"),
    catatanTinjau: text("catatan_tinjau"),
    ditinjauNama: text("ditinjau_nama"),
    ditinjauPada: timestamp("ditinjau_pada", { withTimezone: true }),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    uniqueIndex("uq_tindakan_sales_jalan").on(t.salesCode, t.principle, t.temuan).where(sql`${t.temuan} <> '' AND ${t.status} IN ('terbuka', 'dikerjakan')`),
    index("idx_tindakan_sales").on(t.salesCode, t.status),
    index("idx_tindakan_sales_pic").on(t.picId).where(sql`${t.status} = 'terbuka'`),
    check("tindakan_sales_isi", sql`${t.jenis} IN ('tugas', 'pendampingan') AND ${t.status} IN ('terbuka', 'dikerjakan', 'selesai', 'dibatalkan') AND ${t.putaran} >= 1 AND ${t.tinjauMulai} >= ${t.tenggat} AND btrim(${t.isi}) <> ''
        AND (${t.status} <> 'dikerjakan' OR ${t.hasil} IS NOT NULL) AND (${t.status} = 'selesai') = (${t.putusan} IS NOT NULL) AND (${t.putusan} IS NULL OR ${t.putusan} IN ('berhasil', 'belum_berhasil'))`),
]);

export const peluangJual = pgTable("peluang_jual", {
    id: text("id").primaryKey(),
    periode: text("periode").notNull(),
    kodeToko: text("kode_toko").notNull(),
    custName: text("cust_name").notNull(),
    principle: text("principle").notNull(),
    customerNo: text("customer_no").notNull(),
    salesCode: text("sales_code"),
    skor: integer("skor").notNull(),
    faktor: jsonb("faktor").notNull(),
    barang: jsonb("barang").notNull(),
    status: text("status").notNull().default("menunggu_bd"),
    catatan: text("catatan"),
    diubahOleh: text("diubah_oleh"),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    diubahPada: timestamp("diubah_pada", { withTimezone: true }).notNull().defaultNow(),
    /** 0064 (Q1161): yang mengusulkan toko ini; NULL = ditemukan hitungan bulanan. */
    pengusul: text("pengusul"),
    pengusulNama: text("pengusul_nama"),
    usulan: text("usulan"),
}, (t) => [
    index("idx_peluang_sales").on(t.salesCode, t.status),
    unique("peluang_jual_unik").on(t.periode, t.kodeToko, t.principle),
    check("peluang_jual_skor", sql`${t.skor} BETWEEN 0 AND 100`),
    check("peluang_jual_status", sql`${t.status} IN ('menunggu_bd', 'diteruskan', 'ditawarkan', 'berhasil', 'ditolak', 'dibuang')`),
    check("peluang_jual_pemilik", sql`${t.status} IN ('menunggu_bd', 'dibuang') OR ${t.salesCode} IS NOT NULL`),
]);

/** Operasional manual dan pemulihan (owner 23 Des 2026; 0058). Status: docs/MESIN_STATUS.md; aturan murni: lib/pemulihan/aturan.ts, lib/form-kontrol/susulan.ts. */
export const kunjunganSusulan = pgTable("kunjungan_susulan", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    custName: text("cust_name").notNull(),
    principle: text("principle").notNull(),
    /** Tanggal kunjungan sebenarnya; jam ponsel ada di langkah[].body.waktuPerangkat, jam tiba di diterimaPada. */
    tanggal: date("tanggal").notNull(),
    langkah: jsonb("langkah").$type<LangkahSusulan[]>().notNull(),
    sebab: text("sebab").notNull(),
    kejadianPada: timestamp("kejadian_pada", { withTimezone: true }),
    diterimaPada: timestamp("diterima_pada", { withTimezone: true }).notNull().defaultNow(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    /** Pengirim berizin form_kontrol.lokasi_bebas saat mengirim: tanpa GPS dan tanpa pemeriksaan radius, sama dengan kiriman langsung. */
    lokasiBebas: boolean("lokasi_bebas").notNull().default(false),
    status: text("status").$type<"menunggu" | "disahkan" | "ditolak">().notNull().default("menunggu"),
    /** Putusan sedang dijalankan sejak jam ini; pemeriksa lain menunggu (KLAIM_MS, lib/form-kontrol/susulan-db.ts). */
    dikerjakanPada: timestamp("dikerjakan_pada", { withTimezone: true }),
    hasil: jsonb("hasil").$type<HasilLangkah[]>(),
    catatan: text("catatan"),
    diputusOleh: text("diputus_oleh"),
    diputusNama: text("diputus_nama"),
    diputusPada: timestamp("diputus_pada", { withTimezone: true }),
}, (t) => [
    index("idx_kunjungan_susulan").on(t.salesCode, t.tanggal),
    index("idx_kunjungan_susulan_menunggu").on(t.tanggal).where(sql`${t.status} = 'menunggu'`),
    check("kunjungan_susulan_langkah", sql`jsonb_typeof(${t.langkah}) = 'array' AND jsonb_array_length(${t.langkah}) BETWEEN 1 AND 30`),
    check("kunjungan_susulan_status", sql`${t.status} IN ('menunggu', 'disahkan', 'ditolak')`),
    check("kunjungan_susulan_putusan", sql`(${t.status} = 'menunggu') = (${t.diputusPada} IS NULL)`),
    check("kunjungan_susulan_pemeriksa", sql`${t.diputusOleh} IS NULL OR ${t.diputusOleh} <> ${t.dibuatOleh}`),
]);

export const insidenGangguan = pgTable("insiden_gangguan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    jenis: text("jenis").notNull(),
    keterangan: text("keterangan").notNull(),
    mulai: timestamp("mulai", { withTimezone: true }).notNull(),
    pulih: timestamp("pulih", { withTimezone: true }),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    pulihOleh: text("pulih_oleh"),
    ditutupPada: timestamp("ditutup_pada", { withTimezone: true }),
    ditutupOleh: text("ditutup_oleh"),
    ditutupNama: text("ditutup_nama"),
    evaluasi: text("evaluasi"),
}, (t) => [
    uniqueIndex("uq_insiden_berjalan").on(t.jenis).where(sql`${t.pulih} IS NULL`),
    check("insiden_gangguan_jenis", sql`${t.jenis} IN ('ai', 'internet_sales', 'accapi', 'accurate', 'dms', 'internet_kantor', 'total')`),
    check("insiden_gangguan_ket", sql`char_length(btrim(${t.keterangan})) >= 5`),
    check("insiden_gangguan_masa", sql`${t.pulih} IS NULL OR ${t.pulih} >= ${t.mulai}`),
    check("insiden_gangguan_tutup", sql`${t.ditutupPada} IS NULL OR (${t.pulih} IS NOT NULL AND ${t.ditutupOleh} IS NOT NULL AND char_length(btrim(coalesce(${t.evaluasi}, ''))) >= 10)`),
]);

export const dokumenManual = pgTable("dokumen_manual", {
    nomor: text("nomor").primaryKey(),
    formulir: text("formulir").notNull(),
    unit: text("unit").notNull(),
    dicetakOleh: text("dicetak_oleh").notNull(),
    dicetakNama: text("dicetak_nama").notNull(),
    dicetakPada: timestamp("dicetak_pada", { withTimezone: true }).notNull().defaultNow(),
    pemegang: text("pemegang"),
    status: text("status").$type<StatusDokumen>().notNull().default("dicetak"),
    insidenId: bigint("insiden_id", { mode: "number" }).references(() => insidenGangguan.id),
    kejadianPada: timestamp("kejadian_pada", { withTimezone: true }),
    pelaku: text("pelaku"),
    custCode: text("cust_code"),
    custName: text("cust_name"),
    referensi: text("referensi"),
    nilai: numeric("nilai", { precision: 18, scale: 2, mode: "number" }),
    isi: text("isi"),
    foto: text("foto"),
    dicatatOleh: text("dicatat_oleh"),
    dicatatNama: text("dicatat_nama"),
    dicatatPada: timestamp("dicatat_pada", { withTimezone: true }),
    hasilNomor: text("hasil_nomor"),
    catatan: text("catatan"),
    diperiksaOleh: text("diperiksa_oleh"),
    diperiksaNama: text("diperiksa_nama"),
    diperiksaPada: timestamp("diperiksa_pada", { withTimezone: true }),
}, (t) => [
    index("idx_dokumen_manual_insiden").on(t.insidenId, t.status),
    index("idx_dokumen_manual_dicetak").on(t.dicetakPada.desc()),
    check("dokumen_manual_nomor", sql`${t.nomor} ~ '^MAN-[0-9]{8}-[A-Z0-9]{2,12}-F[0-9]{2}-[0-9]{5}$'`),
    check("dokumen_manual_formulir", sql`${t.formulir} ~ '^F(0[1-9]|1[0-9]|20)$'`),
    check("dokumen_manual_status", sql`${t.status} IN ('dicetak', 'dicatat', 'tidak_pasti', 'sudah_ada', 'diproses', 'batal', 'rusak', 'hilang')`),
    check("dokumen_manual_nilai", sql`${t.nilai} IS NULL OR ${t.nilai} >= 0`),
    check("dokumen_manual_dicatat", sql`${t.status} = 'dicetak' OR (${t.dicatatOleh} IS NOT NULL AND ${t.dicatatPada} IS NOT NULL)`),
    check("dokumen_manual_selesai", sql`${t.status} NOT IN ('sudah_ada', 'diproses') OR (${t.diperiksaOleh} IS NOT NULL AND ${t.diperiksaPada} IS NOT NULL AND ${t.hasilNomor} IS NOT NULL)`),
    check("dokumen_manual_pemeriksa", sql`${t.diperiksaOleh} IS NULL OR ${t.diperiksaOleh} <> ${t.dicatatOleh}`),
]);

export const merchandisingCheck = pgTable("merchandising_check", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    custCode: text("cust_code").notNull(),
    principle: text("principle").notNull(),
    date: text("date").notNull(),
    produkJelas: boolean("produk_jelas").notNull().default(false),
    displayRapi: boolean("display_rapi").notNull().default(false),
    dibersihkan: boolean("dibersihkan").notNull().default(false),
    ditataulang: boolean("ditataulang").notNull().default(false),
    posisiMudah: boolean("posisi_mudah").notNull().default(false),
    semuaSku: boolean("semua_sku").notNull().default(false),
    photoUrl: text("photo_url"),
    stepPhotos: jsonb("step_photos"),
    note: text("note"),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    salesDateIdx: index("idx_merch_sales_date").on(t.salesCode, t.date),
    custDateIdx: index("idx_merch_cust_date").on(t.custCode, t.date),
}));

export const salesmanDailyReport = pgTable("salesman_daily_report", {
    id: text("id").primaryKey(),
    salesCode: text("sales_code").notNull(),
    date: text("date").notNull(),
    periodMonth: integer("period_month").notNull(),
    periodYear: integer("period_year").notNull(),
    totalTokoJks: integer("total_toko_jks").notNull().default(0),
    totalOrder: integer("total_order").notNull().default(0),
    totalActive: integer("total_active").notNull().default(0),
    totalNotOrder: integer("total_not_order").notNull().default(0),
    totalNotVisited: integer("total_not_visited").notNull().default(0),
    reasonSummary: jsonb("reason_summary"),
    tindakLanjut: text("tindak_lanjut"),
    submittedAt: timestamp("submitted_at"),
    spvAck: boolean("spv_ack").notNull().default(false),
    spvAckBy: text("spv_ack_by"),
    spvAckAt: timestamp("spv_ack_at"),
}, (t) => ({
    salesPeriodIdx: index("idx_sdr_sales_period").on(t.salesCode, t.periodMonth, t.periodYear),
    dateIdx: index("idx_sdr_date").on(t.date),
    uniqueEntry: uniqueIndex("idx_sdr_unique").on(t.salesCode, t.date),
}));

export const spvBriefing = pgTable("spv_briefing", {
    id: text("id").primaryKey(),
    spvName: text("spv_name").notNull(),
    date: text("date").notNull(),
    session: text("session").notNull(),
    agenda: jsonb("agenda"),
    tokoDialas: jsonb("toko_dibahas"),
    penyebab: text("penyebab"),
    solusi: text("solusi"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    spvDateIdx: index("idx_briefing_spv_date").on(t.spvName, t.date),
}));

export const smControl = pgTable("sm_control", {
    id: text("id").primaryKey(),
    smName: text("sm_name").notNull(),
    date: text("date").notNull(),
    spvChecked: jsonb("spv_checked"),
    jksChecked: boolean("jks_checked").notNull().default(false),
    fotoChecked: boolean("foto_checked").notNull().default(false),
    coachingNote: text("coaching_note"),
    deviations: jsonb("deviations"),
    followUp: text("follow_up"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    smDateIdx: index("idx_sm_control_date").on(t.smName, t.date),
}));

export const kontrolAuditLog = pgTable("kontrol_audit_log", {
    id: text("id").primaryKey(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    actorId: text("actor_id"),
    actorName: text("actor_name"),
    payload: jsonb("payload"),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    entityIdx: index("idx_kal_entity").on(t.entity, t.entityId),
    actorIdx: index("idx_kal_actor").on(t.actorId),
}));

// --- Dynamic RBAC: Access Group (Fase 2/4) --- //
// Additive di atas user.role + user.permissions (keduanya TIDAK dihapus; dibaca
// sebagai override legacy selama transisi). Akses user = UNION permission semua group.

export const accessGroup = pgTable("access_group", {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    description: text("description"),
    isPreset: boolean("is_preset").notNull().default(false),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
});

// permission_key = "module.action" (mis. "off_program_control.sm_approve").
// Divalidasi ke permission registry (P3) saat tulis — TIDAK ada tabel permissions.
export const groupPermission = pgTable("group_permission", {
    groupId: text("group_id").notNull().references(() => accessGroup.id),
    permissionKey: text("permission_key").notNull(),
}, (t) => ({
    pk: primaryKey({ columns: [t.groupId, t.permissionKey] }),
    groupIdx: index("idx_group_permission_group").on(t.groupId),
}));

export const userGroup = pgTable("user_group", {
    userId: text("user_id").notNull().references(() => user.id),
    groupId: text("group_id").notNull().references(() => accessGroup.id),
    assignedBy: text("assigned_by"),
    assignedAt: timestamp("assigned_at").notNull(),
    // S7-0 BL-63 (owner 11 Okt): BINTANG grup utama — opsional, maks. satu per user (indeks unik parsial). Kolom
    // dari migrate-pg `user_group.is_primary`; backfill "user tepat 1 grup" = docs/handover/DDL_S7_0.sql (manual).
    isPrimary: boolean("is_primary").notNull().default(false),
}, (t) => ({
    pk: primaryKey({ columns: [t.userId, t.groupId] }),
    userIdx: index("idx_user_group_user").on(t.userId),
    groupIdx: index("idx_user_group_group").on(t.groupId),
    primaryUq: uniqueIndex("uq_user_group_primary").on(t.userId).where(sql`${t.isPrimary}`),
}));

// Jejak audit perubahan otorisasi: siapa ubah group/permission siapa, kapan.
export const permissionAuditLog = pgTable("permission_audit_log", {
    id: text("id").primaryKey(),
    actorUserId: text("actor_user_id"),
    actorName: text("actor_name"),
    action: text("action").notNull(), // "group.create" | "user_group.assign" | "group_permission.add" | ...
    targetUserId: text("target_user_id"),
    targetGroupId: text("target_group_id"),
    detail: jsonb("detail"),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    actorIdx: index("idx_pal_actor").on(t.actorUserId),
    targetUserIdx: index("idx_pal_target_user").on(t.targetUserId),
    targetGroupIdx: index("idx_pal_target_group").on(t.targetGroupId),
}));

// --- Laporan Harian per SPV/SM (modul baru) --- //
// Menggantikan pipeline Excel lama (Power Query 2.3 + generate_laporan.exe + kirim_laporan.exe).
// report_recipient = pengganti mapping_laporan.csv (keyword SPV -> daftar email).
// report_run       = audit tiap proses upload/kirim (dry-run vs sent).
export const reportRecipient = pgTable("report_recipient", {
    id: text("id").primaryKey(),
    keyword: text("keyword").notNull().unique(),   // mis. "ANDRI", "MOTASA 1" (match nama file/SPV)
    emails: text("emails").notNull(),              // dipisah koma/titik-koma
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
});

export const reportRun = pgTable("report_run", {
    id: text("id").primaryKey(),
    reportDate: text("report_date").notNull(),     // YYYY-MM-DD periode laporan
    status: text("status").$type<ReportRunStatus>().notNull().default("dry_run"),
    fileCount: integer("file_count").notNull().default(0),
    emailCount: integer("email_count").notNull().default(0),
    salesRows: integer("sales_rows").notNull().default(0),
    progressRows: integer("progress_rows").notNull().default(0),
    note: text("note"),
    uploadedBy: text("uploaded_by"),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    dateIdx: index("idx_report_run_date").on(t.reportDate),
}));

// log per-penerima tiap run (dry-run preview + hasil kirim)
export const reportRunRecipient = pgTable("report_run_recipient", {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull().references(() => reportRun.id),
    keyword: text("keyword").notNull(),
    email: text("email").notNull(),
    fileName: text("file_name"),
    sendStatus: text("send_status").$type<RecipientSendStatus>().notNull().default("pending"),
    error: text("error"),
}, (t) => ({
    runIdx: index("idx_rrr_run").on(t.runId),
}));

// =====================================================================
// Modul Rekapan Nota (wave-based picking) — PRD v1.2 §4.3.
// DDL sebenarnya di db/migrations/0002_rekapan_nota.sql (role accapi_app
// tidak boleh DDL). Definisi di sini HANYA untuk query Drizzle — jangan
// dipakai untuk `drizzle-kit push`.
// =====================================================================
export const waveStatusEnum = pgEnum("wave_status", ["draft", "released", "confirmed", "cancelled"]);
export const waveTipeEnum = pgEnum("wave_tipe", ["reguler", "kanvas"]);
export const wavePrioritasEnum = pgEnum("wave_prioritas", ["normal", "urgent"]);
export const pickDimensiEnum = pgEnum("pick_dimensi", [
    "outlet_all", "outlet_gdi", "area", "volume", "jenis_produk", "sirup",
]);
export const waveExceptionJenisEnum = pgEnum("wave_exception_jenis", [
    "KONVERSI_TIDAK_ADA", "KONVERSI_NOL", "SATUAN_TIDAK_KONSISTEN",
    "KONVERSI_BEDA_DENGAN_EXPORT", "PRINCIPAL_BELUM_MASUK",
    "OUTLET_TANPA_AREA", "REKONSILIASI_SELISIH",
]);
export const waveExceptionStatusEnum = pgEnum("wave_exception_status", ["open", "diabaikan", "selesai"]);

// Satu baris per file export Accurate yang di-upload. sha256 = idempotensi.
export const rekapUpload = pgTable("rekap_upload", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    namaFile: text("nama_file").notNull(),
    sha256: text("sha256").notNull(),
    tanggalData: date("tanggal_data").notNull(),
    barisTotal: integer("baris_total").notNull(),
    barisMasuk: integer("baris_masuk").notNull(),
    principal: text("principal").array().notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    uploadedBy: text("uploaded_by").notNull().references(() => user.id),
});

// Pengganti `nota_line` yang ternyata tidak ada di Postgres. Diisi sekali per
// upload — BUKAN per wave, supaya withdrawal & allocation selalu satu sumber.
export const waveLinePool = pgTable("wave_line_pool", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    uploadId: bigint("upload_id", { mode: "number" }).notNull().references(() => rekapUpload.id, { onDelete: "cascade" }),
    tanggal: date("tanggal").notNull(),
    noNota: text("no_nota").notNull(),
    kodeCust: text("kode_cust").notNull(),
    customer: text("customer"),
    kodeSalesman: text("kode_salesman"),
    salesman: text("salesman"),
    kodeBarang: text("kode_barang").notNull(),
    namaBarang: text("nama_barang"),
    qty: numeric("qty"),
    satuan: text("satuan"),
    qtyPcs: numeric("qty_pcs"),
    satuanKecil: text("satuan_kecil"),
    konvTersirat: integer("konv_tersirat"),
    jenisproduk: text("jenisproduk"),
    principal: text("principal"),
    region: text("region"),
    alamat: text("alamat"),
    kota: text("kota"),
}, (t) => ({
    uq: uniqueIndex("uq_wave_line_pool").on(t.uploadId, t.noNota, t.kodeBarang),
    notaIdx: index("ix_wave_line_pool_nota").on(t.noNota),
    tanggalIdx: index("ix_wave_line_pool_tanggal").on(t.tanggal, t.noNota),
}));

export const wave = pgTable("wave", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    urutan: smallint("urutan").notNull(), // 1 Pagi, 2 Siang (urgent), 3 Sore, ...
    nama: text("nama").notNull(),
    tipe: waveTipeEnum("tipe").notNull().default("reguler"),
    status: waveStatusEnum("status").notNull().default("draft"),
    catatan: text("catatan"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by").notNull().references(() => user.id),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releasedBy: text("released_by").references(() => user.id),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedBy: text("confirmed_by").references(() => user.id),
}, (t) => ({
    uq: uniqueIndex("uq_wave_tanggal_urutan").on(t.tanggal, t.urutan),
}));

// Inti eksklusivitas: uq_nota_aktif (no_nota) WHERE dilepas = false.
// Partial unique index tidak dapat diekspresikan di sini — lihat migration.
export const waveAssignment = pgTable("wave_assignment", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    waveId: bigint("wave_id", { mode: "number" }).notNull().references(() => wave.id),
    waveTipe: waveTipeEnum("wave_tipe").notNull().default("reguler"),
    noNota: text("no_nota").notNull(),
    tanggalWave: date("tanggal_wave").notNull(),
    prioritas: wavePrioritasEnum("prioritas").notNull().default("normal"),
    dilepas: boolean("dilepas").notNull().default(false),
    dilepasAlasan: text("dilepas_alasan"),
    dilepasAt: timestamp("dilepas_at", { withTimezone: true }),
    dilepasBy: text("dilepas_by").references(() => user.id),
    snapGrupAll: text("snap_grup_all").notNull().default("Gabung"),
    snapGrupGdi: text("snap_grup_gdi").notNull().default("Gabung"),
    snapArea: text("snap_area"),
    snapPareto: boolean("snap_pareto"),
    snapTotalKrt: numeric("snap_total_krt"),
    snapKanvas: boolean("snap_kanvas").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by").notNull().references(() => user.id),
}, (t) => ({
    waveIdx: index("ix_wave_assignment_wave").on(t.waveId),
}));

// Tanda melekat pada NO_NOTA, bukan pada baris pool: pool ditulis ulang tiap
// upload sore (yang memuat nota pagi + sore), tanda tidak boleh ikut terhapus.
export const notaKanvas = pgTable("nota_kanvas", {
    noNota: text("no_nota").primaryKey(),
    catatan: text("catatan"),
    ditandaiAt: timestamp("ditandai_at", { withTimezone: true }).notNull().defaultNow(),
    ditandaiBy: text("ditandai_by").notNull().references(() => user.id),
});

// Pernyataan eksplisit "tanggal ini tidak ada nota kanvas". Nol nota bertanda tanpa
// pernyataan ini artinya BELUM DIPERIKSA, bukan tidak ada.
export const kanvasNihil = pgTable("kanvas_nihil", {
    tanggal: date("tanggal").primaryKey(),
    catatan: text("catatan"),
    ditandaiAt: timestamp("ditandai_at", { withTimezone: true }).notNull().defaultNow(),
    ditandaiBy: text("ditandai_by").notNull().references(() => user.id),
});

export const pickGroup = pgTable("pick_group", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kode: text("kode").notNull(),
    nama: text("nama").notNull(),
    dimensi: pickDimensiEnum("dimensi").notNull(),
    urutanCetak: smallint("urutan_cetak").notNull().default(100),
    aktif: boolean("aktif").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    uq: uniqueIndex("uq_pick_group_kode").on(t.kode),
}));

export const pickGroupMember = pgTable("pick_group_member", {
    pickGroupId: bigint("pick_group_id", { mode: "number" }).notNull().references(() => pickGroup.id, { onDelete: "cascade" }),
    nilai: text("nilai").notNull(),
}, (t) => ({
    pk: primaryKey({ columns: [t.pickGroupId, t.nilai] }),
}));

export const wavePickGroup = pgTable("wave_pick_group", {
    waveId: bigint("wave_id", { mode: "number" }).notNull().references(() => wave.id, { onDelete: "cascade" }),
    pickGroupId: bigint("pick_group_id", { mode: "number" }).notNull().references(() => pickGroup.id),
    dicetakAt: timestamp("dicetak_at", { withTimezone: true }),
    dicetakBy: text("dicetak_by").references(() => user.id),
}, (t) => ({
    pk: primaryKey({ columns: [t.waveId, t.pickGroupId] }),
}));

// Pengganti sel "salah conversi" yang rusak: exception punya status dan pemilik.
export const waveException = pgTable("wave_exception", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    waveId: bigint("wave_id", { mode: "number" }).notNull().references(() => wave.id, { onDelete: "cascade" }),
    jenis: waveExceptionJenisEnum("jenis").notNull(),
    refTipe: text("ref_tipe").notNull(), // item | customer | nota
    refKode: text("ref_kode").notNull(),
    keterangan: text("keterangan"),
    status: waveExceptionStatusEnum("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by").references(() => user.id),
}, (t) => ({
    uq: uniqueIndex("uq_wave_exception").on(t.waveId, t.jenis, t.refTipe, t.refKode),
}));

// Append-only. `wave.nota_add_rejected` menjawab "kenapa nota ini tidak ada di
// rekapan sore?" dalam satu query — hal yang hari ini mustahil dijawab.
export const waveEvent = pgTable("wave_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    waveId: bigint("wave_id", { mode: "number" }).notNull().references(() => wave.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    aktorId: text("aktor_id").notNull().references(() => user.id),
    payload: jsonb("payload").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    waveIdx: index("ix_wave_event_wave").on(t.waveId, t.createdAt),
}));
// --- Master Barang per Principal --- //
// Satu row master menyimpan snapshot source-item, Kamus Kode, Form Fix, QC, dan state
// konfirmasi. JSONB dipilih karena UI selalu membaca/mengganti satu revisi master utuh;
// metadata pencarian/list tetap kolom typed + indexed agar tidak scan JSON.
export const masterBarang = pgTable("master_barang", {
    id: text("id").primaryKey(),
    principleCode: text("principle_code").notNull(),
    principleName: text("principle_name").notNull(),
    principleNameNorm: text("principle_name_norm").notNull(),
    /** Singkatan di depan nama barang, misalnya KNF; kosong = nama barang diawali mereknya (0096). */
    awalan: text("awalan").notNull().default(""),
    status: text("status").$type<MasterStatus>().notNull().default("draft"),
    revision: integer("revision").notNull().default(1),
    revisionHash: text("revision_hash").notNull().default(""),
    sourceItems: jsonb("source_items").notNull().default([]),
    codebook: jsonb("codebook").notNull().default([]),
    formRows: jsonb("form_rows").notNull().default([]),
    qc: jsonb("qc").notNull().default({}),
    confirmationState: jsonb("confirmation_state").notNull().default({}),
    legacyFileName: text("legacy_file_name"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    principleNormIdx: index("idx_master_barang_principle_norm").on(t.principleNameNorm),
    updatedIdx: index("idx_master_barang_updated_at").on(t.updatedAt),
    legacyUnique: uniqueIndex("uidx_master_barang_legacy_file").on(t.legacyFileName),
}));

export const masterBarangSource = pgTable("master_barang_source", {
    id: text("id").primaryKey(),
    masterId: text("master_id").notNull().references(() => masterBarang.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSize: integer("file_size").notNull(),
    sha256: text("sha256").notNull(),
    storagePath: text("storage_path").notNull(),
    sourceKind: text("source_kind").notNull(),
    extraction: jsonb("extraction").notNull().default({}),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    masterCreatedIdx: index("idx_master_barang_source_master_created").on(t.masterId, t.createdAt),
    masterShaUnique: uniqueIndex("uidx_master_barang_source_sha").on(t.masterId, t.sha256),
}));

export const masterBarangAudit = pgTable("master_barang_audit", {
    id: text("id").primaryKey(),
    masterId: text("master_id").notNull().references(() => masterBarang.id, { onDelete: "cascade" }),
    actorId: text("actor_id").notNull(),
    action: text("action").notNull(),
    detail: jsonb("detail").notNull().default({}),
    createdAt: timestamp("created_at").notNull(),
}, (t) => ({
    masterCreatedIdx: index("idx_master_barang_audit_master_created").on(t.masterId, t.createdAt),
}));

// Templat No Claim per principal (S4b, owner 8 Okt 2026). Hanya baris yang DIUBAH dari bawaan
// lib/claim-workflow/no-claim-rules.ts; yang tak punya baris memakai bawaan kode.
// variant_key '' = principal tanpa varian (Heinz punya HZ/BS). Lihat db/migrations/0026_no_claim_template.sql.
export const noClaimTemplate = pgTable("no_claim_template", {
    principleCode: text("principle_code").notNull(),
    variantKey: text("variant_key").notNull().default(""),
    label: text("label").notNull(),
    pattern: text("pattern").notNull(),
    padWidth: integer("pad_width"),
    sequenceType: text("sequence_type").notNull().default("number"),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at").notNull(),
}, (t) => ({
    pk: primaryKey({ columns: [t.principleCode, t.variantKey] }),
}));

// Jejak ubah/kembalikan templat No Claim: nilai lama → baru + pelaku (format nomor dokumen klaim).
export const noClaimTemplateLog = pgTable("no_claim_template_log", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    principleCode: text("principle_code").notNull(),
    variantKey: text("variant_key").notNull().default(""),
    action: text("action").notNull(), // 'set' | 'reset'
    before: jsonb("before"),
    after: jsonb("after"),
    actor: text("actor"),
    createdAt: timestamp("created_at").notNull(),
});

// --- Principal resmi + varian + alias (S7-0 BL-64, owner 11 Okt 2026) --- //
// Satu tabel resmi menggantikan pencocokan teks bebas antar sumber (OPC, Master Barang, mapping, bank, Summary, surat).
// KINO NON FOOD / Forisa MT-GT / Heinz HZ-BS = VARIAN satu principal. Tabel saja: benih & pembaca = S7-2.
// SQL: migrate-pg `principal (+variant, +alias)`, db/migrations/0027_principal.sql, docs/handover/DDL_S7_0.sql.
// Kolom *_by = id aktor TANPA FK (aktor bypass lokal / IT Support bukan baris `user`).

// code = kode OPC/Klaim (format lib/claim-workflow/no-claim-rules.ts validateNoClaimTemplate: ^[A-Z0-9_-]{1,20}$). TETAP sesudah
// dibuat: kunci teks tanpa FK di OPC/Klaim/no_claim_template -> trigger trg_principal_code_tetap (docs/handover/DDL_S7_0.sql saja)
// menolak UPDATE yang mengubahnya. Kode salah = principal baru + nonaktifkan yang lama.
export const principal = pgTable("principal", {
    id: text("id").primaryKey().default(sql`gen_random_uuid()::text`),
    code: text("code").notNull(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    codeUq: uniqueIndex("uq_principal_code").on(t.code),
    codeFormat: check("principal_code_format", sql`${t.code} ~ '^[A-Z0-9_-]{1,20}$'`),
    nameIsi: check("principal_name_isi", sql`btrim(${t.name}) <> ''`),
}));

// variant_key '' = tanpa varian — bentuk sama dengan no_claim_template.variant_key (HEINZ: HZ/BS). name = nama tampilan
// opsional (mis. "KINO NON FOOD"); is_active = varian dinonaktifkan tanpa dihapus (alias/templat tetap merujuk).
// Aturan kanonik (lintas baris -> tidak bisa CHECK; DITEGAKKAN S7-2): principal UTUH dirujuk alias dengan variant_key NULL
// (bukan ''); varian '' hanya "varian dasar" pada principal yang JUGA punya varian lain (KINO '' vs NON_FOOD).
export const principalVariant = pgTable("principal_variant", {
    principalId: text("principal_id").notNull(),
    variantKey: text("variant_key").notNull().default(""),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    name: text("name"),
    isActive: boolean("is_active").notNull().default(true),
}, (t) => ({
    pk: primaryKey({ name: "principal_variant_pkey", columns: [t.principalId, t.variantKey] }),
    principalFk: foreignKey({ name: "principal_variant_principal_fk", columns: [t.principalId], foreignColumns: [principal.id] }).onDelete("restrict"),
    keyFormat: check("principal_variant_key_format", sql`${t.variantKey} ~ '^[A-Z0-9_-]{0,20}$'`),
}));

// alias_norm unik PER KELOMPOK (satu ejaan -> satu principal[/varian]): kode Master Barang 2 karakter (jenis kode_master_barang)
// terpisah dari nama/label/kode OPC (jenis lain) — "MI" boleh jadi nama satu principal dan kode Master Barang principal lain.
// Tabrakan nama yang sah tetap DITOLAK (masuk laporan ambiguous S7-2): JANGAN PERNAH ON CONFLICT DO UPDATE (alias diam-diam
// pindah principal). NILAINYA WAJIB hasil normalizer baku S7-2 (lib/principal); jangan menulis alias_norm dari normalizer lain
// (TS master-barang / Python principle_matcher berbeda hasil). variant_key NULL = alias menunjuk principal utuh; terisi = harus
// varian milik principal yang sama (FK komposit; NULL tidak diperiksa). CHECK bentuk normal alias_norm = invarian normalizer S7-2:
// HURUF BESAR, tanpa spasi tepi, spasi tunggal (tanda baca bebas). Huruf non-ASCII: upper() Postgres bisa beda dari JS -> ditolak, aman.
export const principalAlias = pgTable("principal_alias", {
    id: text("id").primaryKey().default(sql`gen_random_uuid()::text`),
    aliasNorm: text("alias_norm").notNull(),
    principalId: text("principal_id").notNull(),
    variantKey: text("variant_key"),
    aliasAsli: text("alias_asli").notNull(),
    jenis: text("jenis").notNull(), // nama | kode_master_barang | label_mapping | nama_bank | nama_summary | nama_surat
    sumber: text("sumber").notNull(),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    kodeMbUq: uniqueIndex("uq_principal_alias_kode_mb").on(t.aliasNorm).where(sql`${t.jenis} = 'kode_master_barang'`),
    namaUq: uniqueIndex("uq_principal_alias_nama").on(t.aliasNorm).where(sql`${t.jenis} <> 'kode_master_barang'`),
    principalFk: foreignKey({ name: "principal_alias_principal_fk", columns: [t.principalId], foreignColumns: [principal.id] }).onDelete("restrict"),
    variantFk: foreignKey({ name: "principal_alias_variant_fk", columns: [t.principalId, t.variantKey],
        foreignColumns: [principalVariant.principalId, principalVariant.variantKey] }).onDelete("restrict"),
    principalIdx: index("idx_principal_alias_principal").on(t.principalId, t.variantKey),
    normBentuk: check("principal_alias_norm_bentuk", sql`${t.aliasNorm} = upper(${t.aliasNorm}) AND ${t.aliasNorm} ~ '^[^[:space:]]+( [^[:space:]]+)*$'`),
    asliIsi: check("principal_alias_asli_isi", sql`btrim(${t.aliasAsli}) <> ''`),
    sumberIsi: check("principal_alias_sumber_isi", sql`btrim(${t.sumber}) <> ''`),
    jenisCek: check("principal_alias_jenis", sql`${t.jenis} IN ('nama', 'kode_master_barang', 'label_mapping', 'nama_bank', 'nama_summary', 'nama_surat')`),
}));

// Riwayat principal/varian/alias APPEND-ONLY (S7-2 BL-64): satu baris per perubahan, ditulis dalam transaksi yang SAMA dengan
// perubahannya (lib/principal/tulis.ts; benih SQL juga). Trigger tolak UPDATE/DELETE/TRUNCATE + REVOKE = docs/handover/DDL_S7_2.sql
// saja (pola repo), BUKAN migrate-pg — jalur tulis menolak 503 bila trigger itu tidak terpasang. Tanpa FK: riwayat bertahan apa pun
// yang terjadi pada barisnya. kunci: principal = id; varian = "<principal_id>:<variant_key>"; alias = id alias.
// SQL: migrate-pg `principal_log`, db/migrations/0030_principal_log.sql, docs/handover/DDL_S7_2.sql.
export const principalLog = pgTable("principal_log", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    entitas: text("entitas").notNull(),
    kunci: text("kunci").notNull(),
    principalId: text("principal_id").notNull(),
    aksi: text("aksi").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    aktor: text("aktor").notNull(),
    waktu: timestamp("waktu", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
    principalIdx: index("idx_principal_log_principal").on(t.principalId, t.id),
    entitasCek: check("principal_log_entitas", sql`${t.entitas} IN ('principal', 'varian', 'alias')`),
    aksiCek: check("principal_log_aksi", sql`${t.aksi} IN ('buat', 'aktif', 'nonaktif', 'hapus')`),
    aktorIsi: check("principal_log_aktor_isi", sql`btrim(${t.aktor}) <> ''`),
}));

// --- Kasir ↔ Incaso (K1a, BL-59; owner 11 Okt 2026: per ORANG per hari, Tunai + Transfer + Giro lawan chequeAmount) --- //
// Setoran (append-only, revisi berantai), penjelasan selisih & penjelasan uang tak teralokasi (append-only), event hari (tutup /
// kunci otomatis 20.00 WITA / buka; append-only), dan cache pelunasan Accurate berkolom sempit untuk K1b (TANPA raw_data — heap 2 GB
// pernah habis, promo-recap).
// SQL: migrate-pg `kasir (setoran, catatan, hari, cache pelunasan)`, db/migrations/0029_kasir.sql, docs/handover/DDL_K1A.sql
// (trigger append-only + REVOKE/GRANT HANYA di DDL manual). Lib murni: lib/kasir/rekonsiliasi.ts. Kontrak: docs/handover/KASIR-KONTRAK.md.
// Uang = numeric(18,2): Postgres MEMBULATKAN > 2 desimal diam-diam -> penulis WAJIB lewat keSen/senKeTeks (menolak > 2 desimal).
// Kolom *_oleh = id aktor TANPA FK (aktor bypass lokal / sistem bukan baris `user`).

// salesman_kode = kode ORANG saat dicatat (accurate_employee.number sesudah gabungan sales_code_merge bulan itu); pembaca melipatnya
// lagi lewat peta gabungan bulan `tanggal` (lib orangDariKode) — koreksi orang multi-kode = lib rencanaSetoranOrang (satu transaksi). Koreksi = baris BARU revisi n+1 yang menunjuk revisi n hari & kode yang sama
// (FK komposit); revisi terbesar berlaku. Unik (tanggal, kode, revisi) = dobel-klik/balapan -> 23505 (409 di K2).
export const kasirSetoran = pgTable("kasir_setoran", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    salesmanKode: text("salesman_kode").notNull(),
    revisi: integer("revisi").notNull(),
    revisiSebelumnya: integer("revisi_sebelumnya"),
    tunai: numeric("tunai", { precision: 18, scale: 2 }).notNull(),
    transfer: numeric("transfer", { precision: 18, scale: 2 }).notNull(),
    giro: numeric("giro", { precision: 18, scale: 2 }).notNull(),
    // K2a (owner 12 Okt): Giro wajib nomor BG + jatuh tempo — nullable, CHECK giro_wajib + server (0032_kasir_setoran_giro.sql, DDL_K2A.sql).
    giroNomor: text("giro_nomor"),
    giroJatuhTempo: date("giro_jatuh_tempo"),
    noFormKasir: text("no_form_kasir"),
    // K2a: nama berkas bukti transfer `<uuid>.<jpg|png|pdf>` di data/uploads/kasir-bukti (lib/kasir/bukti.ts), dibuat server.
    buktiTransfer: text("bukti_transfer"),
    catatan: text("catatan"),
    // P0.4 tahap 3B (0053): SEMUA kejadian setoran orang itu hari itu (lib/kasir/kejadian.ts); kolom di atas = jumlah + kejadian terakhir. NULL = lama.
    rincian: jsonb("rincian"),
    dicatatOleh: text("dicatat_oleh").notNull(),
    dicatatPada: timestamp("dicatat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    check("kasir_setoran_rincian", sql`${t.rincian} IS NULL OR jsonb_typeof(${t.rincian}) = 'array'`),
    unique("uq_kasir_setoran_revisi").on(t.tanggal, t.salesmanKode, t.revisi),
    foreignKey({ name: "kasir_setoran_revisi_sebelumnya_fk", columns: [t.tanggal, t.salesmanKode, t.revisiSebelumnya],
        foreignColumns: [t.tanggal, t.salesmanKode, t.revisi] }),
    check("kasir_setoran_rantai", sql`${t.revisi} >= 1 AND ${t.revisiSebelumnya} IS NOT DISTINCT FROM nullif(${t.revisi} - 1, 0)`),
    check("kasir_setoran_nominal", sql`${t.tunai} >= 0 AND ${t.transfer} >= 0 AND ${t.giro} >= 0`),
    check("kasir_setoran_kode", sql`${t.salesmanKode} <> '' AND ${t.salesmanKode} = btrim(${t.salesmanKode})`),
    check("kasir_setoran_teks", sql`btrim(coalesce(${t.noFormKasir}, '-')) <> '' AND btrim(coalesce(${t.buktiTransfer}, '-')) <> '' AND btrim(coalesce(${t.catatan}, '-')) <> ''`),
    check("kasir_setoran_giro_nomor", sql`btrim(${t.giroNomor}) <> ''`),
    // K2a: aturan owner juga di DB (server menegakkan lebih dulu, 400 berkode) — DDL_K2A.sql / 0032.
    check("kasir_setoran_giro_wajib", sql`${t.giro} = 0 OR (${t.giroNomor} IS NOT NULL AND ${t.giroJatuhTempo} IS NOT NULL)`),
    check("kasir_setoran_bukti_wajib", sql`${t.transfer} = 0 OR ${t.buktiTransfer} IS NOT NULL`),
    check("kasir_setoran_form_wajib", sql`(${t.tunai} + ${t.transfer} + ${t.giro}) = 0 OR ${t.noFormKasir} IS NOT NULL`),
    check("kasir_setoran_oleh", sql`btrim(${t.dicatatOleh}) <> ''`),
]);

// Penjelasan selisih per orang per hari. pelunasan/setoran = angka SAAT dijelaskan; angka berubah = penjelasan tidak berlaku
// (lib rekonsiliasiHari). salesman_kode '' = baris "Tanpa salesman" (TANPA_SALESMAN).
export const kasirSelisihCatatan = pgTable("kasir_selisih_catatan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    salesmanKode: text("salesman_kode").notNull(),
    pelunasan: numeric("pelunasan", { precision: 18, scale: 2 }).notNull(),
    setoran: numeric("setoran", { precision: 18, scale: 2 }).notNull(),
    laporan: numeric("laporan", { precision: 18, scale: 2 }), // P0.4 (0053): laporan Sales saat dijelaskan; NULL = tanpa laporan
    penjelasan: text("penjelasan").notNull(),
    tindakLanjut: text("tindak_lanjut").notNull(), // setor_susulan | koreksi_incaso | lapor_om
    dicatatOleh: text("dicatat_oleh").notNull(),
    dicatatPada: timestamp("dicatat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_kasir_selisih_catatan_hari").on(t.tanggal, t.salesmanKode),
    check("kasir_selisih_catatan_kode", sql`${t.salesmanKode} = btrim(${t.salesmanKode})`),
    check("kasir_selisih_catatan_setoran", sql`${t.setoran} >= 0`),
    check("kasir_selisih_catatan_penjelasan", sql`char_length(btrim(${t.penjelasan})) >= 15`),
    check("kasir_selisih_catatan_tindak_lanjut", sql`${t.tindakLanjut} IN ('setor_susulan', 'koreksi_incaso', 'lapor_om')`),
    check("kasir_selisih_catatan_oleh", sql`btrim(${t.dicatatOleh}) <> ''`),
]);

// Event hari: tutup (Kasir, kapan pun), kunci (sistem mencatat snapshot kunci otomatis 20.00 WITA — kuncinya sendiri DIHITUNG
// lib statusHari, tidak menunggu baris ini), buka (OM/Admin, kasir.buka, alasan ≥ 15). Snapshot = lib snapshotHari (tutup/kunci).
export const kasirHariEvent = pgTable("kasir_hari_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    jenis: text("jenis").notNull(), // tutup | kunci | buka
    alasan: text("alasan"),
    snapshot: jsonb("snapshot"),
    oleh: text("oleh").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_kasir_hari_event_tanggal").on(t.tanggal, t.id),
    check("kasir_hari_event_jenis", sql`${t.jenis} IN ('tutup', 'kunci', 'buka')`),
    check("kasir_hari_event_alasan_buka", sql`${t.jenis} <> 'buka' OR char_length(btrim(coalesce(${t.alasan}, ''))) >= 15`),
    check("kasir_hari_event_snapshot", sql`(${t.jenis} = 'buka') = (${t.snapshot} IS NULL) AND (${t.snapshot} IS NULL OR jsonb_typeof(${t.snapshot}) = 'object')`),
    // Owner 11 Okt (T2): Tutup hanya bila TIDAK terhalang — snapshot.terhalang (lib penghalangTutup) wajib []. Kunci otomatis boleh
    // terhalang (kunci ≠ tutup): snapshot kunci mencatat selisih/ember yang belum dijelaskan.
    check("kasir_hari_event_tutup_tuntas", sql`${t.jenis} <> 'tutup' OR coalesce(${t.snapshot} -> 'terhalang', 'null'::jsonb) = '[]'::jsonb`),
    check("kasir_hari_event_oleh", sql`btrim(${t.oleh}) <> ''`),
]);

// Penjelasan uang TAK TERALOKASI (Σ invoicePayment ≠ chequeAmount, lib alokasiPelunasan) per pelunasan — owner 11 Okt (T2): wajib
// sebelum Tutup. Tabel sendiri (bukan kasir_selisih_catatan): kuncinya pelunasan (database_id + pelunasan_id), bukan orang, dan
// angkanya `sisa`, bukan pelunasan/setoran. sisa = angka saat dijelaskan; berubah = tidak berlaku. TANPA FK ke cache kasir_pelunasan
// (cache boleh dihapus/dibaca ulang; penjelasan tetap). Append-only (trigger + REVOKE di DDL_K1A.sql).
export const kasirTakTeralokasiCatatan = pgTable("kasir_tak_teralokasi_catatan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    databaseId: text("database_id").notNull(),
    pelunasanId: bigint("pelunasan_id", { mode: "number" }).notNull(),
    sisa: numeric("sisa", { precision: 18, scale: 2 }).notNull(),
    penjelasan: text("penjelasan").notNull(),
    dicatatOleh: text("dicatat_oleh").notNull(),
    dicatatPada: timestamp("dicatat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_kasir_tak_teralokasi_catatan_hari").on(t.databaseId, t.tanggal),
    check("kasir_tak_teralokasi_catatan_database", sql`btrim(${t.databaseId}) <> ''`),
    check("kasir_tak_teralokasi_catatan_sisa", sql`${t.sisa} <> 0`),
    check("kasir_tak_teralokasi_catatan_penjelasan", sql`char_length(btrim(${t.penjelasan})) >= 15`),
    check("kasir_tak_teralokasi_catatan_oleh", sql`btrim(${t.dicatatOleh}) <> ''`),
]);

// Kasus selisih Kasir (P0.4 tahap 3C, 0053): append-only; status = ada tidaknya event selesai / selesai_otomatis. orang = kode kanonik saat dibuat
// ('' = Tanpa salesman / pelunasan banyak orang). Aturan: lib/kasir/kasus.ts.
export const kasirKasus = pgTable("kasir_kasus", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    nomor: text("nomor").notNull(), // KASUS-2026-00001
    tanggal: date("tanggal").notNull(),
    databaseId: text("database_id").notNull(),
    orang: text("orang").notNull(),
    pelunasanId: bigint("pelunasan_id", { mode: "number" }), // hanya tak_teralokasi
    jenis: text("jenis").notNull(), // selisih_setoran | posting_terlambat | metode_beda | tak_teralokasi | giro_ditolak (0054)
    nominal: numeric("nominal", { precision: 18, scale: 2 }).notNull(),
    pic: text("pic").notNull(), // incaso | finance
    rincian: jsonb("rincian").notNull(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    unique("uq_kasir_kasus_nomor").on(t.nomor),
    index("idx_kasir_kasus_hari").on(t.databaseId, t.tanggal),
    check("kasir_kasus_nomor", sql`${t.nomor} ~ '^KASUS-[0-9]{4}-[0-9]{5,}$'`),
    check("kasir_kasus_jenis", sql`${t.jenis} IN ('selisih_setoran', 'posting_terlambat', 'metode_beda', 'tak_teralokasi', 'giro_ditolak')
        AND (${t.jenis} = 'tak_teralokasi') = (${t.pelunasanId} IS NOT NULL)`),
    check("kasir_kasus_pic", sql`${t.pic} IN ('incaso', 'finance')`),
    check("kasir_kasus_isi", sql`${t.nominal} <> 0 AND btrim(${t.databaseId}) <> '' AND btrim(${t.dibuatOleh}) <> '' AND jsonb_typeof(${t.rincian}) = 'object'`),
]);
export const kasirKasusEvent = pgTable("kasir_kasus_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kasusId: bigint("kasus_id", { mode: "number" }).notNull(),
    jenis: text("jenis").notNull(), // catatan | selesai | selesai_otomatis
    alasan: text("alasan").notNull(),
    oleh: text("oleh").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    foreignKey({ name: "kasir_kasus_event_kasus_fk", columns: [t.kasusId], foreignColumns: [kasirKasus.id] }),
    index("idx_kasir_kasus_event_kasus").on(t.kasusId, t.id),
    uniqueIndex("uq_kasir_kasus_event_selesai").on(t.kasusId).where(sql`${t.jenis} <> 'catatan'`),
    check("kasir_kasus_event_jenis", sql`${t.jenis} IN ('catatan', 'selesai', 'selesai_otomatis')`),
    check("kasir_kasus_event_alasan", sql`char_length(btrim(${t.alasan})) >= 15 AND btrim(${t.oleh}) <> ''`),
]);

// Penandaan status per lembar giro (P0.4 tahap 4A, 0054): append-only; status = lipatan event menurut id (lib/kasir/giro.ts statusGiro). kunci =
// nomor giro yang dirapikan; lembar = isi lembar saat ditandai (pelunasannya bisa dihapus di Accurate sesudah ditolak).
export const giroEvent = pgTable("giro_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kunci: text("kunci").notNull(),
    jenis: text("jenis").$type<"disetor" | "cair" | "ditolak" | "batal">().notNull(),
    tanggal: date("tanggal").notNull(), // tanggal bank (disetor/cair/ditolak) atau tanggal pembatalan
    bank: text("bank"), // hanya disetor
    alasan: text("alasan"), // wajib ditolak/batal
    lembar: jsonb("lembar").notNull(),
    oleh: text("oleh").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    check("giro_event_jenis", sql`${t.jenis} IN ('disetor', 'cair', 'ditolak', 'batal') AND (${t.jenis} = 'disetor') = (${t.bank} IS NOT NULL)`),
    check("giro_event_alasan", sql`${t.jenis} NOT IN ('ditolak', 'batal') OR char_length(btrim(coalesce(${t.alasan}, ''))) >= 15`),
    check("giro_event_isi", sql`btrim(${t.kunci}) <> '' AND btrim(${t.oleh}) <> '' AND jsonb_typeof(${t.lembar}) = 'object'`),
]);

// Penutupan harian bertingkat (P0.4 tahap 4B, 0066): kejadian per tanggal per bagian, append-only; status dihitung lib/kasir/tutup-hari.ts. Penutupan Kasir
// sendiri tetap kasir_hari_event; bagian 'kasir' di sini hanya permintaan buka kembali (ajukan / tolak).
export const tutupHariEvent = pgTable("tutup_hari_event", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    bagian: text("bagian").$type<"sales" | "kasir" | "incaso" | "finance" | "accounting">().notNull(),
    jenis: text("jenis").$type<"selesai" | "ajukan" | "setuju" | "tolak" | "buka">().notNull(),
    alasan: text("alasan"),
    isi: jsonb("isi"), // keadaan saat itu (lib/kasir/tutup-hari IsiKejadian)
    oleh: text("oleh").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    index("idx_tutup_hari_event").on(t.tanggal, t.id),
    check("tutup_hari_event_jenis", sql`${t.bagian} IN ('sales', 'kasir', 'incaso', 'finance', 'accounting') AND ${t.jenis} IN ('selesai', 'ajukan', 'setuju', 'tolak', 'buka')
        AND (${t.bagian} <> 'kasir' OR ${t.jenis} IN ('ajukan', 'tolak'))`),
    check("tutup_hari_event_alasan", sql`${t.jenis} IN ('selesai', 'setuju') OR char_length(btrim(coalesce(${t.alasan}, ''))) >= 15`),
    check("tutup_hari_event_isi", sql`btrim(${t.oleh}) <> '' AND (${t.jenis} IN ('selesai', 'ajukan', 'setuju')) = (${t.isi} IS NOT NULL) AND (${t.isi} IS NULL OR jsonb_typeof(${t.isi}) = 'object')`),
    check("tutup_hari_event_tuntas", sql`${t.jenis} <> 'selesai' OR coalesce(${t.isi} @? '$.syarat[0]' AND NOT ${t.isi} @? '$.syarat[*].jumlah ? (@ != 0)', false)`),
]);

// Cache pelunasan (sales-receipt) — ditulis HANYA pembaca sistem K1b (upsert; Kasir tidak punya jalur tulis = "Kasir tidak bisa
// mengubah angka Incaso"). Id Accurate unik per database -> PK ber-database_id. last_update = teks Accurate apa adanya
// (pola dd/MM/yyyy HH…, hanya dibandingkan sama/beda untuk baca ulang inkremental).
export const kasirPelunasan = pgTable("kasir_pelunasan", {
    databaseId: text("database_id").notNull(),
    pelunasanId: bigint("pelunasan_id", { mode: "number" }).notNull(),
    nomor: text("nomor").notNull(),
    tanggal: date("tanggal").notNull(), // transDate
    metode: text("metode").notNull(), // paymentMethod: CASH_OTHER | BANK_TRANSFER | BANK_CHEQUE | OTHERS | …
    chequeAmount: numeric("cheque_amount", { precision: 18, scale: 2 }).notNull(),
    lastUpdate: text("last_update"),
    // P0.4 tahap 4A (0054): nomor + tanggal cek, hanya BANK_CHEQUE. cheque_date NULL pada BANK_CHEQUE = belum dibaca ulang sejak 0054.
    chequeNo: text("cheque_no"),
    chequeDate: date("cheque_date"),
    dibacaPada: timestamp("dibaca_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
    primaryKey({ name: "kasir_pelunasan_pkey", columns: [t.databaseId, t.pelunasanId] }),
    index("idx_kasir_pelunasan_tanggal").on(t.databaseId, t.tanggal),
    check("kasir_pelunasan_isi", sql`btrim(${t.databaseId}) <> '' AND btrim(${t.nomor}) <> '' AND btrim(${t.metode}) <> ''`),
]);

// Baris faktur per pelunasan (detailInvoice[]): salesman = invoice.masterSalesmanId (bukti 11 Okt: terisi 43/43). nomor_faktur
// opsional (rincian K2) — tambahan kecil dari brief agar rincian tidak bergantung pada sales_invoice yang tak memuat faktur lama.
export const kasirPelunasanFaktur = pgTable("kasir_pelunasan_faktur", {
    databaseId: text("database_id").notNull(),
    pelunasanId: bigint("pelunasan_id", { mode: "number" }).notNull(),
    fakturId: bigint("faktur_id", { mode: "number" }).notNull(),
    nomorFaktur: text("nomor_faktur"),
    masterSalesmanId: bigint("master_salesman_id", { mode: "number" }),
    invoicePayment: numeric("invoice_payment", { precision: 18, scale: 2 }).notNull(),
}, (t) => [
    primaryKey({ name: "kasir_pelunasan_faktur_pkey", columns: [t.databaseId, t.pelunasanId, t.fakturId] }),
    foreignKey({ name: "kasir_pelunasan_faktur_pelunasan_fk", columns: [t.databaseId, t.pelunasanId],
        foreignColumns: [kasirPelunasan.databaseId, kasirPelunasan.pelunasanId] }).onDelete("cascade"),
]);

// Status baca cache pelunasan per (database, tanggal) — K1b. Lease lintas instance = status 'berjalan' + token (kedaluwarsa 2 menit
// menurut jam DB; token dicek di SETIAP tulis cache). `lengkap` ⇔ daftar list.do lengkap ∧ setiap id daftar ada di cache dengan
// last_update sama ∧ tanpa pelunasan ditolak; galat tidak pernah menghapus cache atau memundurkan lengkap_pada. Cache, bukan jejak
// (tanpa trigger). sebab = kelas galat lib/kasir/pembaca KELAS_GALAT. Lihat db/migrations/0031_kasir_baca.sql + docs/handover/DDL_K1B.sql.
export const kasirPelunasanBaca = pgTable("kasir_pelunasan_baca", {
    databaseId: text("database_id").notNull(),
    tanggal: date("tanggal").notNull(),
    status: text("status").notNull(),
    sebab: text("sebab"),
    pesan: text("pesan"),
    jumlahDaftar: integer("jumlah_daftar"),
    sisaDetail: integer("sisa_detail"),
    ditolak: jsonb("ditolak").notNull().default(sql`'[]'::jsonb`), // [{ id, nomor, sebab, pesan }]
    token: text("token"),
    mulaiPada: timestamp("mulai_pada", { withTimezone: true }).notNull().defaultNow(),
    selesaiPada: timestamp("selesai_pada", { withTimezone: true }),
    lengkapPada: timestamp("lengkap_pada", { withTimezone: true }),
    pemicu: text("pemicu").notNull(),
    akunSinkron: text("akun_sinkron"), // user.id akun Accurate sinkron yang cache-nya terakhir diterapkan (tampil sebagai NAMA)
    penuhTertundaPada: timestamp("penuh_tertunda_pada", { withTimezone: true }), // baca penuh cron menyerah menunggu lease; klaim berikut = penuh
}, (t) => [
    primaryKey({ name: "kasir_pelunasan_baca_pkey", columns: [t.databaseId, t.tanggal] }),
    check("kasir_pelunasan_baca_status", sql`${t.status} IN ('berjalan', 'lengkap', 'sebagian', 'gagal')`),
    check("kasir_pelunasan_baca_sebab", sql`${t.sebab} IS NULL OR ${t.sebab} IN ('sesi_sinkron', 'hak_akses', 'batas_laju', 'accurate_5xx', 'jaringan',
        'tidak_pasti', 'ditolak', 'bentuk', 'nominal', 'terpotong', 'hapus_massal')`),
    check("kasir_pelunasan_baca_isi", sql`btrim(${t.databaseId}) <> '' AND btrim(${t.pemicu}) <> '' AND jsonb_typeof(${t.ditolak}) = 'array'
        AND ${t.jumlahDaftar} >= 0 AND ${t.sisaDetail} >= 0 AND ${t.sisaDetail} <= ${t.jumlahDaftar}`),
    check("kasir_pelunasan_baca_konsisten", sql`(${t.status} = 'gagal') = (${t.sebab} IS NOT NULL)
        AND (${t.status} = 'berjalan') = (${t.token} IS NOT NULL) AND (${t.status} = 'berjalan') = (${t.selesaiPada} IS NULL)
        AND (${t.status} <> 'lengkap' OR (coalesce(${t.sisaDetail}, -1) = 0 AND ${t.jumlahDaftar} IS NOT NULL
            AND ${t.ditolak} = '[]'::jsonb AND ${t.lengkapPada} IS NOT NULL))`),
]);

// Jejak unggahan Pelunasan (25 Nov 2026): satu baris per pratinjau berkas di /pelunasan, `baris` = ringkasan per baris berkas
// (faktur, nominal per jenis, rekening yang diharapkan, status, nomor pelunasan) — lib/pelunasan-wizard barisUnggah. Dibaca Hermes
// (role hermes_ro, skrip jaga-pelunasan) untuk mencocokkan berkas dengan cache pelunasan Accurate (kasir_pelunasan). Bukan sumber
// kebenaran Accurate; tanpa hapus (accapi_app SELECT/INSERT/UPDATE). Lihat db/migrations/0046_pelunasan_unggah.sql.
export const pelunasanUnggah = pgTable("pelunasan_unggah", {
    id: text("id").primaryKey(),
    databaseId: text("database_id").notNull(),
    tanggal: date("tanggal").notNull(),
    namaBerkas: text("nama_berkas").notNull(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    dikirimPada: timestamp("dikirim_pada", { withTimezone: true }),
    baris: jsonb("baris").notNull(),
}, (t) => [
    index("idx_pelunasan_unggah_tanggal").on(t.databaseId, t.tanggal),
    check("pelunasan_unggah_baris_array", sql`jsonb_typeof(${t.baris}) = 'array'`),
]);

/* SuPer AI (P1.3, db/migrations/0063_super_ai.sql): riwayat dan preferensi milik akun, pemakaian token, laporan jawaban, dan SOP per versi. */
export const superAiPercakapan = pgTable("super_ai_percakapan", {
    id: uuid("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    judul: text("judul").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    diubahPada: timestamp("diubah_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("idx_super_ai_percakapan").on(t.userId, t.diubahPada.desc())]);
export const superAiPesan = pgTable("super_ai_pesan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    percakapanId: uuid("percakapan_id").notNull().references(() => superAiPercakapan.id, { onDelete: "cascade" }),
    dari: text("dari").$type<"saya" | "ai">().notNull(),
    isi: text("isi").notNull(),
    jawaban: jsonb("jawaban").$type<Jawaban>(),
    keahlian: text("keahlian").notNull().default(""),
    halaman: text("halaman").notNull().default("/"),
    peran: text("peran").notNull().default(""),
    /** Semua izin dan kode Sales yang dipakai jawaban ini; dibaca lagi hanya selama semuanya masih dimiliki. */
    izin: text("izin").array().notNull().default(sql`'{}'`),
    cakupan: text("cakupan").array().notNull().default(sql`'{}'`),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("idx_super_ai_pesan").on(t.percakapanId, t.id)]);
export const superAiPreferensi = pgTable("super_ai_preferensi", {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    peran: text("peran").notNull(),
    kunci: text("kunci").notNull(),
    nilai: text("nilai").notNull(),
    status: text("status").$type<"aktif" | "diabaikan">().notNull(),
    diubahPada: timestamp("diubah_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.peran, t.kunci] })]);
export const superAiPemakaian = pgTable("super_ai_pemakaian", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
    fitur: text("fitur").$type<Fitur>().notNull(),
    keahlian: text("keahlian").notNull().default(""),
    userId: text("user_id").notNull(),
    peran: text("peran").notNull().default(""),
    hasil: text("hasil").$type<HasilPanggil>().notNull(),
    masuk: integer("masuk").notNull().default(0),
    keluar: integer("keluar").notNull().default(0),
    ms: integer("ms").notNull().default(0),
}, (t) => [index("idx_super_ai_pemakaian").on(t.pada), index("idx_super_ai_pemakaian_akun").on(t.userId, t.pada)]);
export const superAiUmpan = pgTable("super_ai_umpan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
    userId: text("user_id").notNull(),
    nama: text("nama").notNull(),
    nilai: text("nilai").$type<NilaiJawaban>().notNull(),
    keahlian: text("keahlian").notNull().default(""),
    pertanyaan: text("pertanyaan").notNull().default(""),
    jawaban: text("jawaban").notNull().default(""),
    catatan: text("catatan").notNull().default(""),
    status: text("status").$type<"tercatat" | "menunggu" | "selesai">().notNull().default("tercatat"),
    ditutupNama: text("ditutup_nama"),
    ditutupPada: timestamp("ditutup_pada", { withTimezone: true }),
    hasil: text("hasil"),
}, (t) => [index("idx_super_ai_umpan").on(t.status, t.id.desc())]);
export const superAiPanduan = pgTable("super_ai_panduan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kode: text("kode").notNull(),
    versi: integer("versi").notNull(),
    judul: text("judul").notNull(),
    bagian: text("bagian").notNull(),
    isi: text("isi").notNull(),
    berlakuMulai: date("berlaku_mulai").notNull(),
    berlakuSampai: date("berlaku_sampai"),
    /** Penulis memastikan isinya tanpa nama, dokumen asli, dan nominal; tanpa ini SOP hanya ditampilkan, tidak pernah dikirim ke penyedia AI. */
    bolehAi: boolean("boleh_ai").notNull().default(false),
    /** Q423: pemilik proses, pengecualian yang dibolehkan, dan dokumen pendukungnya. */
    pemilik: text("pemilik").notNull().default(""),
    pengecualian: text("pengecualian").notNull().default(""),
    dokumen: text("dokumen").notNull().default(""),
    status: text("status").$type<"draf" | "terbit" | "dicabut">().notNull().default("draf"),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    disahkanNama: text("disahkan_nama"),
    disahkanPada: timestamp("disahkan_pada", { withTimezone: true }),
}, (t) => [unique("uq_super_ai_panduan").on(t.kode, t.versi), uniqueIndex("uq_super_ai_panduan_draf").on(t.kode).where(sql`${t.status} = 'draf'`)]);

/** Pelanggan 360 (P1.6, owner Q10, Q63-Q66; 0064). Kelompok toko tidak menggabungkan kode, piutang, atau izin; aturan: lib/pelanggan. */
export const tokoGrup = pgTable("toko_grup", {
    /** customerNo tanpa akhiran divisi (lib/form-kontrol/peluang-db kodeDasar). */
    kodeToko: text("kode_toko").primaryKey(),
    keputusan: text("keputusan").$type<"satu_toko" | "beda_toko">().notNull(),
    /** Nama rapi yang disahkan; nama lain di kode yang sama tidak ikut sampai diperiksa. */
    namaSah: text("nama_sah").array().notNull(),
    catatan: text("catatan").notNull().default(""),
    oleh: text("oleh").notNull(),
    olehNama: text("oleh_nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
});
export const tokoCatatan = pgTable("toko_catatan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kodeToko: text("kode_toko").notNull(),
    customerNo: text("customer_no").notNull(),
    jenis: text("jenis").notNull(),
    isi: text("isi").notNull(),
    sumber: text("sumber").notNull(),
    status: text("status").$type<"aktif" | "ditarik">().notNull().default("aktif"),
    oleh: text("oleh").notNull(),
    olehNama: text("oleh_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    ditarikNama: text("ditarik_nama"),
    ditarikPada: timestamp("ditarik_pada", { withTimezone: true }),
}, (t) => [index("idx_toko_catatan").on(t.kodeToko, t.id)]);

// ---- Pengiriman, bukti terima, dan SRB (owner Q174-Q190, Q1074-Q1079; 0068). Aturan status: lib/pengiriman/aturan.ts, lib/retur/aturan.ts, docs/MESIN_STATUS.md. ----
export const kirimKendaraan = pgTable("kirim_kendaraan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    plat: text("plat").notNull(),
    jenis: text("jenis").notNull(),
    kapasitasKg: numeric("kapasitas_kg", { precision: 10, scale: 1, mode: "number" }),
    driverId: text("driver_id"),
    catatan: text("catatan").notNull().default(""),
    aktif: boolean("aktif").notNull().default(true),
    diubahOleh: text("diubah_oleh").notNull(),
    diubahPada: timestamp("diubah_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("uq_kirim_kendaraan_plat").on(sql`replace(${t.plat}, ' ', '')`)]);
export const kirimPerjalanan = pgTable("kirim_perjalanan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tanggal: date("tanggal").notNull(),
    kendaraanId: bigint("kendaraan_id", { mode: "number" }).notNull(),
    driverId: text("driver_id").notNull(),
    driverNama: text("driver_nama").notNull(),
    kernet: text("kernet").notNull().default(""),
    status: text("status").$type<StatusJalan>().notNull().default("disusun"),
    berangkatPada: timestamp("berangkat_pada", { withTimezone: true }),
    kembaliPada: timestamp("kembali_pada", { withTimezone: true }),
    ditutupPada: timestamp("ditutup_pada", { withTimezone: true }),
    ditutupNama: text("ditutup_nama"),
    /** Ditutup selagi ada yang belum beres: siapa penanggung jawabnya, alasannya, dan apa yang tersisa saat itu (Q189). */
    pengecualian: jsonb("pengecualian").$type<PengecualianTutup>(),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("idx_kirim_perjalanan_status").on(t.status, t.tanggal), index("idx_kirim_perjalanan_driver").on(t.driverId, t.status)]);
/** Satu faktur di satu perjalanan. `aktif` = percobaan yang berlaku; faktur gagal yang dijadwalkan ulang mendapat baris baru. */
export const kirimNota = pgTable("kirim_nota", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    perjalananId: bigint("perjalanan_id", { mode: "number" }).notNull(),
    fakturId: bigint("faktur_id", { mode: "number" }).notNull(),
    nomor: text("nomor").notNull(),
    tanggalFaktur: date("tanggal_faktur").notNull(),
    batas: date("batas").notNull(),
    customerNo: text("customer_no").notNull(),
    toko: text("toko").notNull(),
    alamat: text("alamat").notNull().default(""),
    area: text("area").notNull().default(""),
    divisi: text("divisi").notNull().default(""),
    nilai: numeric("nilai", { precision: 18, scale: 2, mode: "number" }).notNull(),
    termin: text("termin").notNull().default(""),
    aktif: boolean("aktif").notNull().default(true),
    hasil: text("hasil").$type<HasilKirim>().notNull().default("menunggu"),
    alasan: text("alasan"),
    catatan: text("catatan"),
    penerima: text("penerima"),
    foto: text("foto"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    tibaPada: timestamp("tiba_pada", { withTimezone: true }),
    /** Jam di ponsel saat dicatat; `masukPada` = jam server menerimanya (Q186). */
    kejadianPada: timestamp("kejadian_pada", { withTimezone: true }),
    masukPada: timestamp("masuk_pada", { withTimezone: true }),
    dicatatOleh: text("dicatat_oleh"),
    dicatatNama: text("dicatat_nama"),
    kiriman: text("kiriman"),
    nota: text("nota").$type<NotaAsli>().notNull().default("dibawa"),
    notaCatatan: text("nota_catatan"),
    notaKembaliOleh: text("nota_kembali_oleh"),
    notaKembaliNama: text("nota_kembali_nama"),
    notaKembaliPada: timestamp("nota_kembali_pada", { withTimezone: true }),
    incasoNama: text("incaso_nama"),
    incasoPada: timestamp("incaso_pada", { withTimezone: true }),
    cod: boolean("cod").notNull().default(false),
    codNominal: numeric("cod_nominal", { precision: 18, scale: 2, mode: "number" }),
    codMetode: text("cod_metode").$type<MetodeCod>(),
    codKasirNama: text("cod_kasir_nama"),
    codKasirPada: timestamp("cod_kasir_pada", { withTimezone: true }),
    tindakCatatan: text("tindak_catatan"),
    tindakNama: text("tindak_nama"),
    tindakPada: timestamp("tindak_pada", { withTimezone: true }),
}, (t) => [
    uniqueIndex("uq_kirim_nota_faktur").on(t.fakturId).where(sql`${t.aktif}`),
    uniqueIndex("uq_kirim_nota_kiriman").on(t.kiriman).where(sql`${t.kiriman} IS NOT NULL`),
    index("idx_kirim_nota_perjalanan").on(t.perjalananId),
    index("idx_kirim_nota_toko").on(t.customerNo, t.tanggalFaktur),
    index("idx_kirim_nota_tindak").on(t.id).where(sql`${t.aktif} AND ${t.hasil} IN ('sebagian', 'gagal') AND ${t.tindakPada} IS NULL`),
]);
/** Barang yang dimuat, dibekukan saat berangkat. `diterima` null = belum dilaporkan per barang; `fisik` = yang dihitung gudang saat kembali. */
export const kirimBarang = pgTable("kirim_barang", {
    notaId: bigint("nota_id", { mode: "number" }).notNull(),
    baris: integer("baris").notNull(),
    kode: text("kode").notNull(),
    nama: text("nama").notNull(),
    satuan: text("satuan").notNull(),
    dikirim: numeric("dikirim", { precision: 14, scale: 4, mode: "number" }).notNull(),
    diterima: numeric("diterima", { precision: 14, scale: 4, mode: "number" }),
    alasan: text("alasan"),
    fisik: numeric("fisik", { precision: 14, scale: 4, mode: "number" }),
}, (t) => [primaryKey({ columns: [t.notaId, t.baris] })]);
/** Surat retur barang: izin mengambil barang retur dari satu toko di satu divisi. Retur di Accurate dicatat terpisah (Q1079). */
export const srb = pgTable("srb", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    nomor: text("nomor").notNull().unique(),
    custCode: text("cust_code").notNull(),
    customerNo: text("customer_no").notNull(),
    toko: text("toko").notNull(),
    principle: text("principle").notNull(),
    salesCode: text("sales_code").notNull(),
    berlakuSampai: date("berlaku_sampai").notNull(),
    status: text("status").$type<StatusSrb>().notNull().default("terbit"),
    alasan: text("alasan"),
    perjalananId: bigint("perjalanan_id", { mode: "number" }),
    returAccurate: text("retur_accurate"),
    returAccurateNama: text("retur_accurate_nama"),
    returAccuratePada: timestamp("retur_accurate_pada", { withTimezone: true }),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    selesaiNama: text("selesai_nama"),
    selesaiPada: timestamp("selesai_pada", { withTimezone: true }),
}, (t) => [index("idx_srb_status").on(t.status, t.berlakuSampai), index("idx_srb_toko").on(t.customerNo), index("idx_srb_perjalanan").on(t.perjalananId).where(sql`${t.perjalananId} IS NOT NULL`)]);
export const srbAmbil = pgTable("srb_ambil", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kiriman: text("kiriman").notNull(),
    srbId: bigint("srb_id", { mode: "number" }).notNull(),
    returId: text("retur_id").notNull(),
    jumlah: numeric("jumlah", { precision: 14, scale: 2, mode: "number" }).notNull(),
    kondisi: text("kondisi").$type<KondisiAmbil>().notNull(),
    catatan: text("catatan"),
    foto: text("foto").notNull(),
    perjalananId: bigint("perjalanan_id", { mode: "number" }),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    kejadianPada: timestamp("kejadian_pada", { withTimezone: true }).notNull(),
    masukPada: timestamp("masuk_pada", { withTimezone: true }).notNull().defaultNow(),
    periksaHasil: text("periksa_hasil").$type<HasilPeriksaRetur>(),
    periksaJumlah: numeric("periksa_jumlah", { precision: 14, scale: 2, mode: "number" }),
    periksaCatatan: text("periksa_catatan"),
    periksaOleh: text("periksa_oleh"),
    periksaNama: text("periksa_nama"),
    periksaPada: timestamp("periksa_pada", { withTimezone: true }),
}, (t) => [unique("uq_srb_ambil").on(t.kiriman, t.returId), index("idx_srb_ambil_srb").on(t.srbId), index("idx_srb_ambil_periksa").on(t.id).where(sql`${t.periksaPada} IS NULL`)]);

/** Stok yang bisa dipesan (owner Q168, Q326, Q1064, Q1065; 0069). Cermin baris Sales Order Accurate yang belum difakturkan, satuan dasar; ditulis hanya lib/stok/so.ts. */
export const stokSo = pgTable("stok_so", {
    soId: bigint("so_id", { mode: "number" }).notNull(),
    barisId: bigint("baris_id", { mode: "number" }).notNull(),
    soNo: text("so_no").notNull(),
    tanggal: date("tanggal").notNull(),
    customerNo: text("customer_no").notNull().default(""),
    toko: text("toko").notNull().default(""),
    itemNo: text("item_no").notNull(),
    gudang: text("gudang").notNull().default(""),
    sisa: numeric("sisa", { precision: 18, scale: 4, mode: "number" }).notNull(),
    dibacaPada: timestamp("dibaca_pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ name: "stok_so_pkey", columns: [t.soId, t.barisId] }), index("idx_stok_so_barang").on(t.itemNo), check("stok_so_sisa", sql`${t.sisa} > 0`)]);

/** Jumlah yang ditahan orang untuk satu barang; dilepas, bukan dihapus. */
export const stokTahan = pgTable("stok_tahan", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    itemNo: text("item_no").notNull(),
    jenis: text("jenis").$type<JenisTahan>().notNull(),
    jumlah: numeric("jumlah", { precision: 18, scale: 4, mode: "number" }).notNull(),
    alasan: text("alasan").notNull(),
    sampai: date("sampai"),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    dilepasNama: text("dilepas_nama"),
    dilepasAlasan: text("dilepas_alasan"),
    dilepasPada: timestamp("dilepas_pada", { withTimezone: true }),
}, (t) => [index("idx_stok_tahan_aktif").on(t.itemNo).where(sql`${t.dilepasPada} IS NULL`)]);

/** Order yang alokasinya dilepas orang sebelum masa berlakunya habis; aktif = false: pelepasannya dibatalkan. */
export const stokLepas = pgTable("stok_lepas", {
    dokumen: text("dokumen").primaryKey(),
    nomor: text("nomor").notNull(),
    aktif: boolean("aktif").notNull().default(true),
    alasan: text("alasan").notNull(),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
});

/** Barang yang diminta toko tetapi stoknya kurang, beserta penyelesaian yang dipilih (lib/stok/aturan PILIHAN). Jumlah dalam satuan dasar. */
export const stokKurang = pgTable("stok_kurang", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kunci: text("kunci").notNull(),
    baris: integer("baris").notNull(),
    itemNo: text("item_no").notNull(),
    namaBarang: text("nama_barang").notNull(),
    branchId: bigint("branch_id", { mode: "number" }).notNull(),
    customerNo: text("customer_no").notNull(),
    toko: text("toko").notNull(),
    pesan: numeric("pesan", { precision: 18, scale: 4, mode: "number" }).notNull(),
    kurang: numeric("kurang", { precision: 18, scale: 4, mode: "number" }).notNull(),
    /** Harga satuan dasar saat dicatat; NULL = tidak punya harga master. */
    harga: numeric("harga", { precision: 18, scale: 6, mode: "number" }),
    pilihan: text("pilihan").$type<Pilihan>().notNull(),
    gantiItem: text("ganti_item"),
    /** Kosong = tanpa order, atau hasil kirimnya belum pasti. */
    orderRef: text("order_ref").notNull().default(""),
    status: text("status").$type<StatusKurang>().notNull().default("terbuka"),
    dibuatOleh: text("dibuat_oleh").notNull(),
    dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: timestamp("dibuat_pada", { withTimezone: true }).notNull().defaultNow(),
    ditutupNama: text("ditutup_nama"),
    ditutupPada: timestamp("ditutup_pada", { withTimezone: true }),
    catatan: text("catatan").notNull().default(""),
}, (t) => [unique("stok_kurang_sekali").on(t.kunci, t.customerNo, t.orderRef, t.baris), index("idx_stok_kurang_status").on(t.status, t.dibuatPada)]);

/** Rentang waktu barang laku kosong di gudang utama; selesai NULL = masih kosong. Ditulis hanya lib/stok/so.ts sapuKosong. */
export const stokKosong = pgTable("stok_kosong", {
    itemNo: text("item_no").notNull(),
    mulai: timestamp("mulai", { withTimezone: true }).notNull().defaultNow(),
    selesai: timestamp("selesai", { withTimezone: true }),
}, (t) => [primaryKey({ name: "stok_kosong_pkey", columns: [t.itemNo, t.mulai] }), uniqueIndex("uq_stok_kosong_terbuka").on(t.itemNo).where(sql`${t.selesai} IS NULL`)]);

// ── Kredit lintas principal (0070) ───────────────────────────────────────────
/** Satu pengajuan pemeriksaan kredit (lib/kredit/aturan). Tidak pernah dihapus. */
export const kreditPeriksa = pgTable("kredit_periksa", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sebab: text("sebab").$type<SebabKredit>().notNull(),
    status: text("status").$type<StatusKredit>().notNull(),
    customerNo: text("customer_no").notNull(),
    kodeToko: text("kode_toko").notNull(),
    toko: text("toko").notNull(),
    divisi: text("divisi").notNull(),
    /** Kunci invoice_outbox.order_id; kosong = tanpa order. */
    orderRef: text("order_ref").notNull().default(""),
    nilai: numeric("nilai", { precision: 18, scale: 2, mode: "number" }),
    catatan: text("catatan").notNull(),
    buktiRef: text("bukti_ref").notNull().default(""),
    buktiNominal: numeric("bukti_nominal", { precision: 18, scale: 2, mode: "number" }),
    buktiTanggal: date("bukti_tanggal"),
    buktiBerkas: text("bukti_berkas"),
    buktiHasil: text("bukti_hasil").$type<"cocok" | "tidak_cocok">(),
    diajukanOleh: text("diajukan_oleh").notNull(),
    diajukanNama: text("diajukan_nama").notNull(),
    diajukanPada: timestamp("diajukan_pada", { withTimezone: true }).notNull().defaultNow(),
    langkahPada: timestamp("langkah_pada", { withTimezone: true }).notNull().defaultNow(),
    diperiksaOleh: text("diperiksa_oleh"),
    diperiksaNama: text("diperiksa_nama"),
    diverifikasiOleh: text("diverifikasi_oleh"),
    diverifikasiNama: text("diverifikasi_nama"),
    diputusOleh: text("diputus_oleh"),
    diputusNama: text("diputus_nama"),
    diputusPada: timestamp("diputus_pada", { withTimezone: true }),
    /** Alasan putusan untuk Credit Control; `pesan` = kalimat yang boleh dibaca pengaju. */
    alasan: text("alasan").notNull().default(""),
    pesan: text("pesan").notNull().default(""),
    izinNilai: numeric("izin_nilai", { precision: 18, scale: 2, mode: "number" }),
    izinSampai: date("izin_sampai"),
    batasAsal: jsonb("batas_asal").$type<BatasKredit>(),
}, (t) => [
    index("idx_kredit_periksa_status").on(t.status, t.langkahPada),
    index("idx_kredit_periksa_order").on(t.orderRef).where(sql`${t.orderRef} <> ''`),
    index("idx_kredit_periksa_toko").on(t.kodeToko),
    uniqueIndex("uq_kredit_periksa_order").on(t.orderRef).where(sql`${t.orderRef} <> '' AND ${t.status} IN ('bukti', 'verifikasi', 'putusan', 'ditahan')`),
    uniqueIndex("uq_kredit_periksa_bukti").on(t.customerNo, sql`upper(${t.buktiRef})`).where(sql`${t.buktiRef} <> '' AND ${t.status} IN ('bukti', 'verifikasi', 'putusan', 'ditahan')`),
]);
/** Semua langkah pengajuan, hanya bertambah. */
export const kreditPeriksaJejak = pgTable("kredit_periksa_jejak", {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    periksaId: bigint("periksa_id", { mode: "number" }).notNull().references(() => kreditPeriksa.id),
    aksi: text("aksi").notNull(),
    status: text("status").$type<StatusKredit>().notNull(),
    isi: text("isi").notNull().default(""),
    oleh: text("oleh").notNull(),
    nama: text("nama").notNull(),
    pada: timestamp("pada", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("idx_kredit_periksa_jejak").on(t.periksaId, t.id)]);
/** Kas dan Bank (0080, owner Q304-Q314). Salinan Accurate dan hitungannya; boleh diganti isinya. */
const uang = (n: string) => numeric(n, { precision: 18, scale: 2, mode: "number" });
export const kasSaldo = pgTable("kas_saldo", { tanggal: date("tanggal").notNull(), akun: text("akun").notNull(), nama: text("nama").notNull(), saldo: uang("saldo").notNull(), dibacaPada: waktu("dibaca_pada").notNull() }, (t) => [primaryKey({ name: "kas_saldo_pkey", columns: [t.tanggal, t.akun] })]);
export const kasUtang = pgTable("kas_utang", {
    id: bigint("id", { mode: "number" }).primaryKey(), nomor: text("nomor").notNull(), tanggal: date("tanggal").notNull(), jatuhTempo: date("jatuh_tempo").notNull(), pemasok: text("pemasok").notNull(),
    nilai: uang("nilai").notNull(), sisa: uang("sisa").notNull(), dibacaPada: waktu("dibaca_pada").notNull(),
}, (t) => [index("idx_kas_utang_sisa").on(t.jatuhTempo).where(sql`${t.sisa} > 0`)]);
export const kasBayar = pgTable("kas_bayar", {
    id: bigint("id", { mode: "number" }).primaryKey(), nomor: text("nomor").notNull(), tanggal: date("tanggal").notNull(), akun: text("akun").notNull(), pemasok: text("pemasok").notNull(), nilai: uang("nilai").notNull(), dibacaPada: waktu("dibaca_pada").notNull(),
}, (t) => [index("idx_kas_bayar_tanggal").on(t.tanggal)]);
/** Pengajuan pembayaran 120 hari terakhir dari layar Pembayaran. `nomor` = nomor LPB, atau nomor dokumen untuk bayar di muka. `dibukukan` = pembayarannya sudah ada di Accurate. `muka` = LPB yang uangnya sudah keluar lewat CBD: bukan utang yang harus dibayar lagi. */
export const kasAjuan = pgTable("kas_ajuan", {
    id: text("id").primaryKey(), nomor: text("nomor").notNull(), jenis: text("jenis").notNull(), principal: text("principal").notNull(), tanggal: date("tanggal").notNull(), nilai: uang("nilai").notNull(), ditransfer: boolean("ditransfer").notNull(),
    sppd: text("sppd").notNull().default(""), bayarNomor: text("bayar_nomor").notNull().default(""), dibukukan: boolean("dibukukan").notNull().default(false), muka: boolean("muka").notNull().default(false), dibacaPada: waktu("dibaca_pada").notNull(),
});
/** Umur faktur saat toko membayar (hari), dan hari lewat jatuh temponya. */
export const kasKebiasaan = pgTable("kas_kebiasaan", { customerNo: text("customer_no").primaryKey(), faktur: integer("faktur").notNull(), umurAwal: integer("umur_awal").notNull(), umur: integer("umur").notNull(), umurAkhir: integer("umur_akhir").notNull(), lewat: integer("lewat").notNull(), dihitungPada: waktu("dihitung_pada").notNull() });
export const kasRamal = pgTable("kas_ramal", { dasar: date("dasar").notNull(), siapa: text("siapa").notNull(), hari: date("hari").notNull(), lama: uang("lama").notNull(), tepat: uang("tepat").notNull(), baru: uang("baru").notNull() }, (t) => [primaryKey({ name: "kas_ramal_pkey", columns: [t.dasar, t.siapa, t.hari] })]);
export const kasModal = pgTable("kas_modal", {
    bulan: text("bulan").notNull(), divisi: text("divisi").notNull(), piutang: uang("piutang").notNull(), penjualan: uang("penjualan").notNull(), persediaan: uang("persediaan").notNull(), pokok: uang("pokok").notNull(),
    utang: uang("utang").notNull(), pembelian: uang("pembelian").notNull(), dihitungPada: waktu("dihitung_pada").notNull(),
}, (t) => [primaryKey({ name: "kas_modal_pkey", columns: [t.bulan, t.divisi] })]);
/** Berkas rekening koran yang diimpor; membatalkannya menonaktifkan barisnya. */
export const mutasiBerkas = pgTable("mutasi_berkas", {
    id: bigserial("id", { mode: "number" }).primaryKey(), akun: text("akun").notNull(), nama: text("nama").notNull(), sidik: text("sidik").notNull(), dari: date("dari").notNull(), sampai: date("sampai").notNull(),
    saldoAwal: uang("saldo_awal"), saldoAkhir: uang("saldo_akhir"), baris: integer("baris").notNull(), baru: integer("baru").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
    batalNama: text("batal_nama"), batalPada: waktu("batal_pada"), batalAlasan: text("batal_alasan").notNull().default(""),
}, (t) => [uniqueIndex("uq_mutasi_berkas").on(t.akun, t.sidik).where(sql`${t.batalPada} IS NULL`)]);
/** `nilai` positif = uang masuk, negatif = uang keluar. */
export const mutasiBank = pgTable("mutasi_bank", {
    id: bigserial("id", { mode: "number" }).primaryKey(), berkasId: bigint("berkas_id", { mode: "number" }).notNull().references(() => mutasiBerkas.id), akun: text("akun").notNull(), tanggal: date("tanggal").notNull(), ket: text("ket").notNull(),
    nilai: uang("nilai").notNull(), saldo: uang("saldo"), urut: integer("urut").notNull(), sidik: text("sidik").notNull(), aktif: boolean("aktif").notNull().default(true),
}, (t) => [uniqueIndex("uq_mutasi_bank_sidik").on(t.akun, t.sidik).where(sql`${t.aktif}`), index("idx_mutasi_bank_tanggal").on(t.tanggal).where(sql`${t.aktif}`), index("idx_mutasi_bank_berkas").on(t.berkasId)]);
export const mutasiPasangan = pgTable("mutasi_pasangan", {
    id: bigserial("id", { mode: "number" }).primaryKey(), mutasiId: bigint("mutasi_id", { mode: "number" }).notNull().references(() => mutasiBank.id), jenis: text("jenis").notNull(), rujukan: text("rujukan").notNull().default(""),
    nilai: uang("nilai").notNull(), cara: text("cara").notNull(), bukti: text("bukti").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), batalNama: text("batal_nama"), batalPada: waktu("batal_pada"),
}, (t) => [uniqueIndex("uq_mutasi_pasangan").on(t.mutasiId, t.jenis, t.rujukan).where(sql`${t.batalPada} IS NULL`), index("idx_mutasi_pasangan_rujukan").on(t.jenis, t.rujukan).where(sql`${t.batalPada} IS NULL`)]);
/** Saldo yang dikonfirmasi orang; satu-satunya dasar "uang yang tersedia". */
export const kasKonfirmasi = pgTable("kas_konfirmasi", {
    id: uuid("id").primaryKey(), akun: text("akun").notNull(), tanggal: date("tanggal").notNull(), saldo: uang("saldo").notNull(), danaKhusus: uang("dana_khusus").notNull().default(0), sumber: text("sumber").notNull(),
    berkasId: bigint("berkas_id", { mode: "number" }).references(() => mutasiBerkas.id), catatan: text("catatan").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), batalNama: text("batal_nama"), batalPada: waktu("batal_pada"),
}, (t) => [uniqueIndex("uq_kas_konfirmasi").on(t.akun, t.tanggal).where(sql`${t.batalPada} IS NULL`)]);
/** `akun` = rekening yang membayar atau menerimanya: yang tanggalnya sudah lewat dihitung sejak saldo rekening itu dikonfirmasi. */
export const kasRencana = pgTable("kas_rencana", {
    id: uuid("id").primaryKey(), masuk: boolean("masuk").notNull(), jenis: text("jenis").notNull(), keterangan: text("keterangan").notNull(), akun: text("akun").notNull(), nominal: uang("nominal").notNull(), mulai: date("mulai").notNull(), ulang: text("ulang").notNull(), sampai: date("sampai"),
    aktif: boolean("aktif").notNull().default(true), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
});
/** Dana Marketing dan Profil Principal (0081, owner Q241-Q258). Salinan Accurate: potongan klaim di pembayaran pemasok ('beli') dan kwitansi promo di pelunasan toko ('toko'). */
export const danaBaca = pgTable("dana_baca", { jenis: text("jenis").notNull(), kunci: text("kunci").notNull(), nilai: uang("nilai"), dibacaPada: waktu("dibaca_pada").notNull() }, (t) => [primaryKey({ name: "dana_baca_pkey", columns: [t.jenis, t.kunci] })]);
export const danaBaris = pgTable("dana_baris", {
    jenis: text("jenis").$type<"toko" | "beli">().notNull(), dokumenId: bigint("dokumen_id", { mode: "number" }).notNull(), urut: integer("urut").notNull(), nomor: text("nomor").notNull(), tanggal: date("tanggal").notNull(), pihak: text("pihak").notNull(),
    faktur: text("faktur").notNull(), akun: text("akun").notNull(), nilai: uang("nilai").notNull(), ket: text("ket").notNull(), principal: text("principal").notNull().default(""), dibacaPada: waktu("dibaca_pada").notNull(),
}, (t) => [primaryKey({ name: "dana_baris_pkey", columns: [t.jenis, t.dokumenId, t.urut] }), index("idx_dana_baris_tanggal").on(t.jenis, t.tanggal)]);
/** Satu sumber dana = satu buku. `bukti` = surat atau dokumen dari principal; `ketentuan` wajib bila dananya boleh dipindah. */
export const danaSumber = pgTable("dana_sumber", {
    id: uuid("id").primaryKey(), principal: text("principal").notNull(), nama: text("nama").notNull(), jenis: text("jenis").$type<JenisSumber>().notNull(), cabang: text("cabang").notNull().default(""), area: text("area").notNull().default(""), merek: text("merek").notNull().default(""),
    program: text("program").notNull().default(""), mulai: date("mulai").notNull(), berakhir: date("berakhir").notNull(), bolehPindah: boolean("boleh_pindah").notNull().default(false), ketentuan: text("ketentuan").notNull().default(""), bukti: text("bukti").notNull(),
    aktif: boolean("aktif").notNull().default(true), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [index("idx_dana_sumber_principal").on(t.principal)]);
export const danaMutasi = pgTable("dana_mutasi", {
    id: uuid("id").primaryKey(), sumberId: uuid("sumber_id").notNull().references(() => danaSumber.id), jenis: text("jenis").$type<JenisMutasi>().notNull(), tanggal: date("tanggal").notNull(), nilai: uang("nilai").notNull(), bukti: text("bukti").notNull(), keterangan: text("keterangan").notNull().default(""),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), batalNama: text("batal_nama"), batalPada: waktu("batal_pada"), batalAlasan: text("batal_alasan").notNull().default(""),
}, (t) => [index("idx_dana_mutasi_sumber").on(t.sumberId), uniqueIndex("uq_dana_mutasi_awal").on(t.sumberId).where(sql`${t.jenis} = 'saldo_awal' AND ${t.batalPada} IS NULL`)]);
/** Dokumen yang memakai atau mengisi satu sumber dana. `rujukan` = id pengajuan OFF Program, atau `dokumen:urut` di dana_baris. `nilai` = nilainya saat dipilih; yang dihitung selalu nilai dokumennya sekarang. `izin_*` = boleh dibayar walaupun dananya kurang, sampai kekurangan sebesar `izin_nilai`. */
export const danaKaitan = pgTable("dana_kaitan", {
    id: uuid("id").primaryKey(), sumberId: uuid("sumber_id").notNull().references(() => danaSumber.id), jenis: text("jenis").$type<"off" | "toko" | "beli">().notNull(), rujukan: text("rujukan").notNull(), nilai: uang("nilai").notNull(), cara: text("cara").$type<"otomatis" | "dipilih">().notNull(),
    olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), izinNama: text("izin_nama"), izinPada: waktu("izin_pada"), izinAlasan: text("izin_alasan").notNull().default(""), izinNilai: uang("izin_nilai"), batalNama: text("batal_nama"), batalPada: waktu("batal_pada"),
}, (t) => [uniqueIndex("uq_dana_kaitan").on(t.jenis, t.rujukan).where(sql`${t.batalPada} IS NULL`), index("idx_dana_kaitan_sumber").on(t.sumberId).where(sql`${t.batalPada} IS NULL`)]);
export const danaPindah = pgTable("dana_pindah", {
    id: uuid("id").primaryKey(), dariId: uuid("dari_id").notNull().references(() => danaSumber.id), keId: uuid("ke_id").notNull().references(() => danaSumber.id), nilai: uang("nilai").notNull(), alasan: text("alasan").notNull(), bukti: text("bukti").notNull(),
    status: text("status").$type<"menunggu" | "disetujui" | "ditolak" | "batal">().notNull().default("menunggu"), mintaId: text("minta_id").notNull(), mintaNama: text("minta_nama").notNull(), mintaPada: waktu("minta_pada").notNull(),
    putusId: text("putus_id"), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusCatatan: text("putus_catatan").notNull().default(""), dariSebelum: uang("dari_sebelum"), dariSesudah: uang("dari_sesudah"), keSebelum: uang("ke_sebelum"), keSesudah: uang("ke_sesudah"),
}, (t) => [index("idx_dana_pindah_dari").on(t.dariId), index("idx_dana_pindah_ke").on(t.keId)]);
export const danaLaporan = pgTable("dana_laporan", {
    id: uuid("id").primaryKey(), sumberId: uuid("sumber_id").notNull().references(() => danaSumber.id), nama: text("nama").notNull(), dari: date("dari").notNull(), sampai: date("sampai").notNull(), saldoAkhir: uang("saldo_akhir"), baris: jsonb("baris").$type<BarisDana[]>().notNull(),
    olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), batalNama: text("batal_nama"), batalPada: waktu("batal_pada"),
}, (t) => [index("idx_dana_laporan_sumber").on(t.sumberId)]);
/** Hitungan per principal. `periode` = YYYY-MM, atau rentang bergulir ('28h' = 28 hari terakhir, '28h-1' = 28 hari sebelumnya). `dpp_pokok` = penjualan barang yang harga belinya diketahui. */
export const principalAngka = pgTable("principal_angka", {
    principal: text("principal").notNull(), periode: text("periode").notNull(), dari: date("dari").notNull(), sampai: date("sampai").notNull(), dpp: uang("dpp").notNull(), bruto: uang("bruto").notNull(), dppPokok: uang("dpp_pokok").notNull(), pokok: uang("pokok").notNull(),
    toko: integer("toko").notNull(), barang: integer("barang").notNull(), retur: uang("retur").notNull(), pembelian: uang("pembelian").notNull(), dihitungPada: waktu("dihitung_pada").notNull(),
}, (t) => [primaryKey({ name: "principal_angka_pkey", columns: [t.principal, t.periode] })]);
export const principalBarang = pgTable("principal_barang", {
    itemNo: text("item_no").primaryKey(), principal: text("principal").notNull(), nama: text("nama").notNull(), dpp28: uang("dpp28").notNull(), dpp28Lalu: uang("dpp28_lalu").notNull(), qty28: banyak("qty28").notNull(), toko28: integer("toko28").notNull(), tokoBerhenti: integer("toko_berhenti").notNull(),
    dpp90: uang("dpp90").notNull(), retur90: uang("retur90").notNull(), harga: banyak("harga"), stok: banyak("stok").notNull(), lpbAkhir: date("lpb_akhir"), dihitungPada: waktu("dihitung_pada").notNull(),
}, (t) => [index("idx_principal_barang_principal").on(t.principal)]);
/** Kesepakatan dengan principal (Q256). Baru menjadi dasar pekerjaan setelah dikonfirmasi (`berlaku`). */
export const principalKesepakatan = pgTable("principal_kesepakatan", {
    id: uuid("id").primaryKey(), principal: text("principal").notNull(), jenis: text("jenis").$type<JenisKesepakatan>().notNull(), judul: text("judul").notNull(), tanggal: date("tanggal").notNull(), peserta: text("peserta").notNull().default(""), notulen: text("notulen").notNull(),
    janji: jsonb("janji").$type<Janji[]>().notNull().default([]), status: text("status").$type<"draf" | "berlaku" | "batal">().notNull().default("draf"), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(),
    diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(), konfirmasiNama: text("konfirmasi_nama"), konfirmasiPada: waktu("konfirmasi_pada"),
    batalNama: text("batal_nama"), batalPada: waktu("batal_pada"), batalAlasan: text("batal_alasan").notNull().default(""),
}, (t) => [index("idx_principal_kesepakatan").on(t.principal, t.tanggal)]);

// ---- 0082: Manajemen dan laba (owner Q267-Q337). Salinan Accurate, hitungan, lalu catatan orang yang tidak pernah dihapus.
export const labaAkun = pgTable("laba_akun", { no: text("no").primaryKey(), nama: text("nama").notNull(), jenis: text("jenis").notNull(), dibacaPada: waktu("dibaca_pada").notNull() });
/** Satu faktur atau retur. `jurnal` = nilai jurnalnya di Accurate; `pokok` = harga pokok dari jurnal itu. Nilai retur ditulis positif. */
export const labaFaktur = pgTable("laba_faktur", {
    nomor: text("nomor").primaryKey(), jenis: text("jenis").$type<"jual" | "retur">().notNull(), tanggal: date("tanggal").notNull(), divisi: text("divisi").notNull(), salesmanId: bigint("salesman_id", { mode: "number" }).notNull().default(0), customerNo: text("customer_no").notNull(),
    jurnal: uang("jurnal").notNull(), total: uang("total").notNull(), bruto: uang("bruto").notNull(), dpp: uang("dpp").notNull(), pokok: uang("pokok").notNull(), dibacaPada: waktu("dibaca_pada").notNull(),
}, (t) => [index("idx_laba_faktur_tanggal").on(t.tanggal)]);
export const labaJurnal = pgTable("laba_jurnal", { id: bigint("id", { mode: "number" }).primaryKey(), tanggal: date("tanggal").notNull(), total: uang("total").notNull(), dibacaPada: waktu("dibaca_pada").notNull() }, (t) => [index("idx_laba_jurnal_tanggal").on(t.tanggal)]);
/** Baris biaya, pendapatan lain, dan aset tetap dari jurnal selain faktur dan retur. `nilai` positif = debit (biaya bertambah). */
export const labaBaris = pgTable("laba_baris", {
    jurnalId: bigint("jurnal_id", { mode: "number" }).notNull().references(() => labaJurnal.id, { onDelete: "cascade" }), urut: integer("urut").notNull(), tanggal: date("tanggal").notNull(), nomor: text("nomor").notNull(), divisi: text("divisi").notNull(),
    akun: text("akun").notNull(), nilai: uang("nilai").notNull(), ket: text("ket").notNull().default(""),
}, (t) => [primaryKey({ name: "laba_baris_pkey", columns: [t.jurnalId, t.urut] }), index("idx_laba_baris_tanggal").on(t.tanggal, t.akun)]);
/** `belum` = faktur di Accurate yang rinciannya belum tersimpan di sini, jadi belum ikut dihitung. */
export const labaHari = pgTable("laba_hari", { tanggal: date("tanggal").primaryKey(), faktur: integer("faktur").notNull(), retur: integer("retur").notNull(), lain: integer("lain").notNull(), belum: integer("belum").notNull(), /** Jurnal yang gagal dibaca. */ kurang: integer("kurang").notNull().default(0), dibacaPada: waktu("dibaca_pada").notNull(), barangPada: waktu("barang_pada") });
/** Harga pokok faktur dibagi ke barangnya menurut jumlah x harga beli; jumlahnya tetap sama dengan jurnal. Kode kosong = rincian barangnya belum terbaca. */
export const labaBarang = pgTable("laba_barang", {
    tanggal: date("tanggal").notNull(), divisi: text("divisi").notNull(), itemNo: text("item_no").notNull(), qty: banyak("qty").notNull(), bruto: banyak("bruto").notNull(), dpp: banyak("dpp").notNull(), pokok: banyak("pokok").notNull(), retur: banyak("retur").notNull(), returPokok: banyak("retur_pokok").notNull(),
}, (t) => [primaryKey({ name: "laba_barang_pkey", columns: [t.tanggal, t.divisi, t.itemNo] })]);
export const labaCocok = pgTable("laba_cocok", { tanggal: date("tanggal").notNull(), akun: text("akun").notNull(), accurate: uang("accurate").notNull(), kita: uang("kita").notNull() }, (t) => [primaryKey({ name: "laba_cocok_pkey", columns: [t.tanggal, t.akun] })]);
export const labaAngka = pgTable("laba_angka", {
    periode: text("periode").notNull(), tingkat: text("tingkat").notNull(), kunci: text("kunci").notNull(), nama: text("nama").notNull(), bruto: uang("bruto").notNull(), dpp: uang("dpp").notNull(), pokok: uang("pokok").notNull(), retur: uang("retur").notNull(), returPokok: uang("retur_pokok").notNull(),
    qty: banyak("qty").notNull(), faktur: integer("faktur").notNull(), dari: date("dari").notNull(), sampai: date("sampai").notNull(), dihitungPada: waktu("dihitung_pada").notNull(),
}, (t) => [primaryKey({ name: "laba_angka_pkey", columns: [t.periode, t.tingkat, t.kunci] })]);
/** Penjualan harian sebelum PPN, Desember 2025 sampai Mei 2026 (sebelum `omzet_barang_hari`). Sampai tanggal tiap divisi pindah ke Accurate dari arsip owner, sesudahnya dari faktur Accurate. Dimuat sekali dari luar aplikasi. */
export const jualLama = pgTable("jual_lama", { tanggal: date("tanggal").notNull(), divisi: text("divisi").notNull(), nilai: uang("nilai").notNull() }, (t) => [primaryKey({ name: "jual_lama_pkey", columns: [t.tanggal, t.divisi] })]);
/** Perkiraan penjualan satu bulan menurut data sampai `dasar`. Divisi kosong = seluruh perusahaan. */
export const ramalJual = pgTable("ramal_jual", {
    bulan: text("bulan").notNull(), divisi: text("divisi").notNull(), dasar: date("dasar").notNull(), nilai: uang("nilai").notNull(), rendah: uang("rendah").notNull(), tinggi: uang("tinggi").notNull(), sederhana: uang("sederhana").notNull(), target: uang("target"), berjalan: uang("berjalan").notNull(),
    hari: integer("hari").notNull(), sisa: integer("sisa").notNull(), dihitungPada: waktu("dihitung_pada").notNull(),
}, (t) => [primaryKey({ name: "ramal_jual_pkey", columns: [t.bulan, t.divisi, t.dasar] })]);
/** Perkiraan bulan ini dan bulan depan per principal, kategori, barang, toko, dan kota (Q324, 0094); diisi ulang begitu tanggal dasarnya berganti dan tiap tiga jam. `nilai` null = belum cukup sering terjual. `rata` = penjualan sebulan, tiga bulan sebelumnya. */
export const ramalRinci = pgTable("ramal_rinci", {
    bulan: text("bulan").notNull(), tingkat: text("tingkat").$type<"principal" | "kategori" | "barang" | "toko" | "kota">().notNull(), kunci: text("kunci").notNull(), nama: text("nama").notNull(), nilai: uang("nilai"), rendah: uang("rendah"), tinggi: uang("tinggi"),
    berjalan: uang("berjalan").notNull(), rata: uang("rata").notNull(), hariJual: integer("hari_jual").notNull(), dasar: date("dasar").notNull(), dihitungPada: waktu("dihitung_pada").notNull(),
}, (t) => [primaryKey({ name: "ramal_rinci_pkey", columns: [t.bulan, t.tingkat, t.kunci] })]);
export const ramalKoreksi = pgTable("ramal_koreksi", {
    id: uuid("id").primaryKey(), bulan: text("bulan").notNull(), divisi: text("divisi").notNull(), semula: uang("semula").notNull(), nilai: uang("nilai").notNull(), alasan: text("alasan").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_ramal_koreksi").on(t.bulan, t.divisi, t.pada)]);
/** Satu pos anggaran setahun. `awal` = dua belas nilai bulanan saat diusulkan; perubahannya ada di anggaran_ajuan. */
export const anggaran = pgTable("anggaran", {
    id: uuid("id").primaryKey(), tahun: integer("tahun").notNull(), divisi: text("divisi").notNull().default(""), akun: text("akun").notNull(), nama: text("nama").notNull(), jenis: text("jenis").$type<"biaya" | "investasi">().notNull(), awal: jsonb("awal").$type<number[]>().notNull(),
    dasar: text("dasar").notNull(), investasi: jsonb("investasi").$type<{ manfaat: string; umur: number; pemeliharaan: number; pilihan: string }>(), status: text("status").$type<"usulan" | "berlaku" | "ditolak">().notNull().default("usulan"),
    usulId: text("usul_id").notNull(), usulNama: text("usul_nama").notNull(), usulPada: waktu("usul_pada").notNull(), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusAlasan: text("putus_alasan").notNull().default(""),
}, (t) => [uniqueIndex("uq_anggaran_pos").on(t.tahun, t.divisi, t.akun, t.nama).where(sql`${t.status} <> 'ditolak'`)]);
/** `pakai` = rencana pengeluaran, `revisi` = nilai bulan itu ditambah atau dikurangi, `pindah` = dipindah ke pos lain. `lebih` = kelebihannya saat diajukan. `jurnal` = nomor dokumen Accurate sesudah dibayar. */
export const anggaranAjuan = pgTable("anggaran_ajuan", {
    id: uuid("id").primaryKey(), anggaranId: uuid("anggaran_id").notNull().references(() => anggaran.id), jenis: text("jenis").$type<"pakai" | "revisi" | "pindah">().notNull(), bulan: integer("bulan").notNull(), nilai: uang("nilai").notNull(), keId: uuid("ke_id").references(() => anggaran.id), keBulan: integer("ke_bulan"),
    keperluan: text("keperluan").notNull(), dampak: text("dampak").notNull().default(""), lebih: uang("lebih").notNull().default(0), status: text("status").$type<"diajukan" | "disetujui" | "ditolak" | "selesai" | "batal">().notNull().default("diajukan"), jurnal: text("jurnal").notNull().default(""),
    usulId: text("usul_id").notNull(), usulNama: text("usul_nama").notNull(), usulPada: waktu("usul_pada").notNull(), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusAlasan: text("putus_alasan").notNull().default(""),
}, (t) => [index("idx_anggaran_ajuan").on(t.anggaranId, t.status)]);
/** Keputusan manajemen. `saat` dan `hasil` = angka 28 hari yang dihitung sendiri waktu diputuskan dan waktu dinilai. */
export const keputusan = pgTable("keputusan", {
    id: uuid("id").primaryKey(), masalah: text("masalah").notNull(), divisi: text("divisi").notNull().default(""), ukuran: text("ukuran").notNull(), saat: jsonb("saat").$type<{ nilai: number | null; sampai: string | null }>().notNull(), saran: text("saran").notNull().default(""), putusan: text("putusan").notNull(), alasan: text("alasan").notNull(),
    pic: text("pic").notNull(), target: banyak("target"), evaluasi: date("evaluasi").notNull(), status: text("status").$type<"berjalan" | "berhasil" | "sebagian" | "gagal" | "batal">().notNull().default("berjalan"), hasil: jsonb("hasil").$type<{ nilai: number | null; sampai: string | null }>(), catatan: text("catatan").notNull().default(""),
    dibuatId: text("dibuat_id").notNull(), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), tutupNama: text("tutup_nama"), tutupPada: waktu("tutup_pada"),
}, (t) => [index("idx_keputusan_status").on(t.status, t.evaluasi)]);

// ---- 0083: Tutup buku dan pemeriksaan (owner Q552-Q633). Salinan Accurate dan hitungan boleh diganti; catatan orang dan sistem tidak pernah dihapus.
/** Saldo semua akun tiap hari: Accurate hanya menyediakan saldo hari ini. */
export const akunSaldo = pgTable("akun_saldo", { tanggal: date("tanggal").notNull(), akun: text("akun").notNull(), nama: text("nama").notNull(), jenis: text("jenis").notNull(), saldo: uang("saldo").notNull(), dibacaPada: waktu("dibaca_pada").notNull() }, (t) => [primaryKey({ name: "akun_saldo_pkey", columns: [t.tanggal, t.akun] })]);
/** Semua jurnal per tanggal. `isiTotal` = nilai jurnal saat barisnya dibaca; NULL = barisnya belum atau tidak perlu dibaca. */
export const jurnalDaftar = pgTable("jurnal_daftar", {
    id: bigint("id", { mode: "number" }).primaryKey(), tanggal: date("tanggal").notNull(), nomor: text("nomor").notNull(), jenis: text("jenis").notNull(), divisi: text("divisi").notNull().default(""), total: uang("total").notNull(), ket: text("ket").notNull().default(""),
    dibuatPada: waktu("dibuat_pada"), diubahPada: waktu("diubah_pada"), isiTotal: uang("isi_total"), dibacaPada: waktu("dibaca_pada").notNull(),
}, (t) => [index("idx_jurnal_daftar_tanggal").on(t.tanggal, t.jenis), index("idx_jurnal_daftar_nomor").on(t.nomor)]);
/** `nilai` positif = debit. */
export const jurnalIsi = pgTable("jurnal_isi", { jurnalId: bigint("jurnal_id", { mode: "number" }).notNull().references(() => jurnalDaftar.id, { onDelete: "cascade" }), urut: integer("urut").notNull(), akun: text("akun").notNull(), nilai: uang("nilai").notNull() }, (t) => [primaryKey({ name: "jurnal_isi_pkey", columns: [t.jurnalId, t.urut] }), index("idx_jurnal_isi_akun").on(t.akun)]);
/** Tanggal yang daftar jurnalnya sudah tersalin semua. */
export const jurnalHari = pgTable("jurnal_hari", { tanggal: date("tanggal").primaryKey(), jumlah: integer("jumlah").notNull(), dibacaPada: waktu("dibaca_pada").notNull() });
/** Kunci kosong = jumlah seluruhnya; selain itu satu toko, pemasok, atau akun. */
export const cocokBuku = pgTable("cocok_buku", { tanggal: date("tanggal").notNull(), jenis: text("jenis").notNull(), kunci: text("kunci").notNull().default(""), nama: text("nama").notNull(), buku: uang("buku").notNull(), rinci: uang("rinci").notNull(), dihitungPada: waktu("dihitung_pada").notNull() }, (t) => [primaryKey({ name: "cocok_buku_pkey", columns: [t.tanggal, t.jenis, t.kunci] })]);
export const ujiHasil = pgTable("uji_hasil", {
    uji: text("uji").notNull(), kunci: text("kunci").notNull(), judul: text("judul").notNull(), rincian: text("rincian").notNull(), bagian: text("bagian").notNull(), nilai: uang("nilai"), tanggal: date("tanggal").notNull(), tautan: text("tautan"), sidik: text("sidik").notNull(),
    pertama: waktu("pertama").notNull(), terakhir: waktu("terakhir").notNull(),
}, (t) => [primaryKey({ name: "uji_hasil_pkey", columns: [t.uji, t.kunci] })]);
/** Jurnal yang masuk, berubah, pindah tanggal, atau hilang sesudah bulannya ditutup. */
export const jurnalUbah = pgTable("jurnal_ubah", {
    id: bigserial("id", { mode: "number" }).primaryKey(), jurnalId: bigint("jurnal_id", { mode: "number" }).notNull(), nomor: text("nomor").notNull(), jenis: text("jenis").$type<"masuk" | "ubah" | "pindah" | "hapus">().notNull(), divisi: text("divisi").notNull().default(""), tanggal: date("tanggal").notNull(), tanggalBaru: date("tanggal_baru"),
    semula: uang("semula"), menjadi: uang("menjadi"), diubahPada: waktu("diubah_pada"), dilihatPada: waktu("dilihat_pada").notNull(),
}, (t) => [index("idx_jurnal_ubah_tanggal").on(t.tanggal, t.id)]);
/** Penjelasan satu selisih; berlaku selama selisihnya tetap sebesar saat dijelaskan. */
export const cocokCatatan = pgTable("cocok_catatan", {
    id: uuid("id").primaryKey(), jenis: text("jenis").notNull(), kunci: text("kunci").notNull().default(""), selisih: uang("selisih").notNull(), sebab: text("sebab").notNull(), pic: text("pic").notNull(), target: date("target").notNull(), bukti: text("bukti").notNull().default(""),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_cocok_catatan").on(t.jenis, t.kunci, t.pada)]);
/** Pernyataan atas satu syarat tutup buku; yang terbaru yang berlaku. */
export const tutupIsi = pgTable("tutup_isi", {
    id: uuid("id").primaryKey(), bulan: text("bulan").notNull(), syarat: text("syarat").notNull(), hasil: text("hasil").$type<"selesai" | "dikecualikan" | "dicabut">().notNull(), sidik: text("sidik").notNull().default(""), nilai: uang("nilai"), penjelasan: text("penjelasan").notNull(), risiko: text("risiko").notNull().default(""),
    bukti: text("bukti").notNull().default(""), pic: text("pic").notNull().default(""), target: date("target"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_tutup_isi").on(t.bulan, t.syarat, t.pada)]);
export const tutupBukuEvent = pgTable("tutup_buku_event", { id: uuid("id").primaryKey(), masa: text("masa").notNull(), jenis: text("jenis").$type<"ajukan" | "sahkan" | "tolak" | "buka">().notNull(), alasan: text("alasan").notNull().default(""), isi: jsonb("isi"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_tutup_buku_event").on(t.masa, t.pada)]);
export const jurnalPeriksa = pgTable("jurnal_periksa", { id: uuid("id").primaryKey(), jurnalId: bigint("jurnal_id", { mode: "number" }).notNull(), nomor: text("nomor").notNull(), sidik: text("sidik").notNull(), hasil: text("hasil").$type<"sesuai" | "salah">().notNull(), catatan: text("catatan").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_jurnal_periksa").on(t.jurnalId, t.pada)]);
export type BarisRancang = { akun: string; nama: string; nilai: number };
/** Rancangan jurnal koreksi. Dibukukan orang di Accurate; di sini hanya nomornya yang dicocokkan. */
export const jurnalRancang = pgTable("jurnal_rancang", {
    id: uuid("id").primaryKey(), asal: text("asal").notNull().default(""), tanggal: date("tanggal").notNull(), divisi: text("divisi").notNull(), keterangan: text("keterangan").notNull(), alasan: text("alasan").notNull(), bukti: text("bukti").notNull().default(""), baris: jsonb("baris").$type<BarisRancang[]>().notNull(), nilai: uang("nilai").notNull(),
    status: text("status").$type<"usulan" | "disetujui" | "ditolak" | "dibukukan" | "batal">().notNull().default("usulan"), usulId: text("usul_id").notNull(), usulNama: text("usul_nama").notNull(), usulPada: waktu("usul_pada").notNull(),
    putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusAlasan: text("putus_alasan").notNull().default(""), nomorJurnal: text("nomor_jurnal").notNull().default(""), bukuNama: text("buku_nama"), bukuPada: waktu("buku_pada"),
}, (t) => [index("idx_jurnal_rancang_status").on(t.status, t.tanggal)]);
/** Akun yang semestinya untuk jurnal yang keterangannya memuat `kata`. Divisi kosong = semua divisi; `akun` dipisah koma. */
export const akunAturan = pgTable("akun_aturan", {
    id: uuid("id").primaryKey(), kata: text("kata").notNull(), divisi: text("divisi").notNull().default(""), akun: text("akun").notNull(), alasan: text("alasan").notNull(), mulai: date("mulai").notNull(), sampai: date("sampai"), status: text("status").$type<"usulan" | "berlaku" | "ditolak">().notNull().default("usulan"),
    usulId: text("usul_id").notNull(), usulNama: text("usul_nama").notNull(), usulPada: waktu("usul_pada").notNull(), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusAlasan: text("putus_alasan").notNull().default(""),
});
export type StatusTemuan = "indikasi" | "terbukti" | "dijelaskan" | "perbaikan" | "diuji" | "selesai" | "bukan";
export const temuan = pgTable("temuan", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull().unique(), judul: text("judul").notNull(), uraian: text("uraian").notNull(), bagian: text("bagian").notNull(), terkait: jsonb("terkait").$type<string[]>().notNull().default([]), sumber: text("sumber").notNull().default(""), rahasia: boolean("rahasia").notNull().default(false),
    status: text("status").$type<StatusTemuan>().notNull().default("indikasi"), picId: text("pic_id"), picNama: text("pic_nama").notNull().default(""), pemeriksaId: text("pemeriksa_id").notNull(), pemeriksaNama: text("pemeriksa_nama").notNull(), target: date("target"),
    nilaiTransaksi: uang("nilai_transaksi"), nilaiSelisih: uang("nilai_selisih"), kemungkinan: uang("kemungkinan"), terbukti: uang("terbukti"), kembali: uang("kembali"), hasil: text("hasil"), sebelumId: uuid("sebelum_id").references((): AnyPgColumn => temuan.id),
    dibuatPada: waktu("dibuat_pada").notNull(), diubahPada: waktu("diubah_pada").notNull(), ditutupPada: waktu("ditutup_pada"),
}, (t) => [index("idx_temuan_status").on(t.status, t.target)]);
export const temuanEvent = pgTable("temuan_event", { id: uuid("id").primaryKey(), temuanId: uuid("temuan_id").notNull().references(() => temuan.id), jenis: text("jenis").notNull(), catatan: text("catatan").notNull(), isi: jsonb("isi"), foto: text("foto"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_temuan_event").on(t.temuanId, t.pada)]);
/** Putusan pemeriksa atas satu hasil uji; berlaku selama isinya (`sidik`) tidak berubah. */
export const ujiPutusan = pgTable("uji_putusan", {
    id: uuid("id").primaryKey(), uji: text("uji").notNull(), kunci: text("kunci").notNull(), sidik: text("sidik").notNull(), hasil: text("hasil").$type<"sah" | "input" | "sistem" | "pengecualian" | "dokumen" | "temuan">().notNull(), alasan: text("alasan").notNull(), temuanId: uuid("temuan_id").references(() => temuan.id),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_uji_putusan").on(t.uji, t.kunci, t.pada)]);
export const periksa = pgTable("periksa", {
    id: uuid("id").primaryKey(), jenis: text("jenis").$type<"sampel" | "mendadak" | "rutin">().notNull(), judul: text("judul").notNull(), lingkup: text("lingkup").notNull(), bagian: text("bagian").notNull(), jadwal: date("jadwal").notNull(), status: text("status").$type<"rencana" | "berjalan" | "selesai" | "batal">().notNull().default("rencana"),
    ringkasan: text("ringkasan").notNull().default(""), dibuatId: text("dibuat_id").notNull(), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), selesaiNama: text("selesai_nama"), selesaiPada: waktu("selesai_pada"),
}, (t) => [index("idx_periksa_status").on(t.status, t.jadwal)]);
/** Satu dokumen atau barang yang diperiksa. `alasan` = kenapa terpilih. */
export const periksaButir = pgTable("periksa_butir", {
    id: uuid("id").primaryKey(), periksaId: uuid("periksa_id").notNull().references(() => periksa.id), urut: integer("urut").notNull(), rujukan: text("rujukan").notNull(), keterangan: text("keterangan").notNull().default(""), nilai: uang("nilai"), alasan: text("alasan").notNull(), hasil: text("hasil").$type<"belum" | "sesuai" | "tidak">().notNull().default("belum"),
    catatan: text("catatan").notNull().default(""), foto: text("foto"), olehId: text("oleh_id"), olehNama: text("oleh_nama"), pada: waktu("pada"),
}, (t) => [uniqueIndex("periksa_butir_periksa_id_urut_key").on(t.periksaId, t.urut), index("idx_periksa_butir_rujukan").on(t.rujukan)]);
/** Peluang dan dampak 1-5, sebelum dan sesudah tindakan. `ukuran` + `batas` = angka yang dipantau sendiri. */
export const risiko = pgTable("risiko", {
    id: uuid("id").primaryKey(), kategori: text("kategori").notNull(), uraian: text("uraian").notNull(), akibat: text("akibat").notNull(), pic: text("pic").notNull(), peluang: smallint("peluang").notNull(), dampak: smallint("dampak").notNull(), tindakan: text("tindakan").notNull(), sisaPeluang: smallint("sisa_peluang").notNull(), sisaDampak: smallint("sisa_dampak").notNull(),
    ukuran: text("ukuran").notNull().default(""), batas: banyak("batas"), tinjau: date("tinjau").notNull(), status: text("status").$type<"aktif" | "selesai">().notNull().default("aktif"), catatan: text("catatan").notNull().default(""), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
});
/** `tahan` = dokumennya tidak boleh dimusnahkan karena masih terkait pemeriksaan (owner Q624). */
export const kewajiban = pgTable("kewajiban", {
    id: uuid("id").primaryKey(), kategori: text("kategori").notNull(), nama: text("nama").notNull(), jatuhTempo: date("jatuh_tempo").notNull(), ulang: text("ulang").$type<"tidak" | "bulan" | "triwulan" | "tahun">().notNull().default("tidak"), ingatHari: integer("ingat_hari").notNull().default(14), pic: text("pic").notNull(), rujukan: text("rujukan").notNull().default(""), tahan: boolean("tahan").notNull().default(false),
    status: text("status").$type<"aktif" | "selesai">().notNull().default("aktif"), catatan: text("catatan").notNull().default(""), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
});
export const laporanPeriksa = pgTable("laporan_periksa", { id: uuid("id").primaryKey(), bulan: text("bulan").notNull(), isi: jsonb("isi").notNull(), catatan: text("catatan").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_laporan_periksa").on(t.bulan, t.pada)]);

// Karyawan dan kehadiran (owner Q343-Q371, Q414, Q432-Q434, Q438; 0084). Skema `hr` sendiri: akun baca-saja di server mendapat hak baca atas semua tabel `public`, dan data ini tidak boleh ikut terbaca di sana.
const hrSkema = pgSchema("hr");
export const hrBagian = hrSkema.table("bagian", { id: uuid("id").primaryKey(), nama: text("nama").notNull(), indukId: uuid("induk_id").references((): AnyPgColumn => hrBagian.id), aktif: boolean("aktif").notNull().default(true), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() });
/** `tingkat` 1 = paling atas. `posisi` = jumlah orang yang dibutuhkan; `minimalHadir` = yang harus tetap ada saat ada yang cuti. */
export const hrJabatan = hrSkema.table("jabatan", {
    id: uuid("id").primaryKey(), nama: text("nama").notNull(), bagianId: uuid("bagian_id").notNull().references(() => hrBagian.id), tingkat: smallint("tingkat").notNull(), posisi: integer("posisi").notNull().default(0), minimalHadir: integer("minimal_hadir").notNull().default(0),
    aktif: boolean("aktif").notNull().default(true), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
});
/** Nomor tidak pernah berubah, juga saat orangnya keluar lalu masuk lagi (Q343, Q358). `pribadi` hanya dikirim ke pemegang izinnya dan ke orangnya sendiri. */
export const hrKaryawan = hrSkema.table("karyawan", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull().unique(), nama: text("nama").notNull(), noHp: text("no_hp").notNull().default(""), userId: text("user_id").unique(), nomorMesin: text("nomor_mesin").unique(), pribadi: jsonb("pribadi").$type<Partial<Record<Pribadi, string>>>().notNull().default({}),
    digabungKe: uuid("digabung_ke").references((): AnyPgColumn => hrKaryawan.id), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diubahPada: waktu("diubah_pada").notNull(),
});
/** Kode karyawan Accurate -> orangnya, atau bukan orang (`karyawanId` kosong + alasan). Satu orang boleh punya beberapa kode. */
export const hrKode = hrSkema.table("kode", { kode: text("kode").primaryKey(), karyawanId: uuid("karyawan_id").references(() => hrKaryawan.id), alasan: text("alasan").notNull().default(""), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_kode_karyawan").on(t.karyawanId)]);
/** `awal` = hari pertama bekerja tanpa terputus; `mulai` = mulai berlakunya ikatan ini. `batalAlasan` berisi = salah catat, tidak dihitung. */
export const hrMasaKerja = hrSkema.table("masa_kerja", {
    id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), ikatan: text("ikatan").$type<Ikatan>().notNull(), awal: date("awal").notNull(), mulai: date("mulai").notNull(), selesai: date("selesai"), ikatanSampai: date("ikatan_sampai"),
    sebab: text("sebab").notNull().default(""), batalAlasan: text("batal_alasan").notNull().default(""), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_hr_masa_kerja").on(t.karyawanId, t.mulai)]);
/** Penugasan bertanggal (Q345, Q349). `atasanId` = penyetuju cuti, izin, dan lembur; `pengarah` = yang boleh memberi arahan kerja (Q348). Tidak memberi izin aplikasi. */
export const hrTugas = hrSkema.table("tugas", {
    id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), jenis: text("jenis").$type<JenisTugas>().notNull(), jabatanId: uuid("jabatan_id").notNull().references(() => hrJabatan.id), divisi: jsonb("divisi").$type<string[]>().notNull().default([]),
    area: text("area").notNull().default(""), atasanId: uuid("atasan_id").references(() => hrKaryawan.id), pengarah: jsonb("pengarah").$type<string[]>().notNull().default([]), mulai: date("mulai").notNull(), selesai: date("selesai"),
    alasan: text("alasan").notNull(), batalAlasan: text("batal_alasan").notNull().default(""), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_hr_tugas").on(t.karyawanId, t.mulai), index("idx_hr_tugas_atasan").on(t.atasanId).where(sql`${t.atasanId} IS NOT NULL`)]);
export const hrBerkasIsi = hrSkema.table("berkas_isi", { id: uuid("id").primaryKey(), nama: text("nama").notNull(), tipe: text("tipe").notNull(), ukuran: integer("ukuran").notNull(), isi: bytea("isi").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() });
export const hrBerkas = hrSkema.table("berkas", {
    id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), jenis: text("jenis").$type<JenisBerkas>().notNull(), judul: text("judul").notNull(), nomor: text("nomor").notNull().default(""), berlakuSampai: date("berlaku_sampai"), isiId: uuid("isi_id").references(() => hrBerkasIsi.id),
    status: text("status").$type<"aktif" | "diganti" | "batal">().notNull().default("aktif"), alasan: text("alasan").notNull().default(""), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_hr_berkas").on(t.karyawanId, t.status)]);
/** Daftar pekerjaan karyawan masuk, pindah, atau keluar (Q357, Q359, Q414). */
export const hrRangkaian = hrSkema.table("rangkaian", {
    id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), jenis: text("jenis").$type<JenisRangkaian>().notNull(), tanggal: date("tanggal").notNull(), keterangan: text("keterangan").notNull().default(""), status: text("status").$type<"berjalan" | "selesai" | "batal">().notNull().default("berjalan"),
    alasan: text("alasan").notNull().default(""), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), ditutupPada: waktu("ditutup_pada"),
}, (t) => [index("idx_hr_rangkaian").on(t.status, t.tanggal)]);
export const hrRangkaianButir = hrSkema.table("rangkaian_butir", {
    id: uuid("id").primaryKey(), rangkaianId: uuid("rangkaian_id").notNull().references(() => hrRangkaian.id), urut: integer("urut").notNull(), bagian: text("bagian").notNull(), isi: text("isi").notNull(), pjId: text("pj_id"), pjNama: text("pj_nama").notNull().default(""),
    hasil: text("hasil").$type<"selesai" | "tidak_perlu">(), catatan: text("catatan").notNull().default(""), olehNama: text("oleh_nama"), pada: waktu("pada"),
}, (t) => [uniqueIndex("rangkaian_butir_rangkaian_id_urut_key").on(t.rangkaianId, t.urut), index("idx_hr_rangkaian_butir_pj").on(t.pjId).where(sql`${t.hasil} IS NULL`)]);
/** Jam kerja Senin sampai Minggu (7 isian, null = libur). Pulang lebih kecil daripada masuk = lewat tengah malam. */
export const hrPola = hrSkema.table("pola", { id: uuid("id").primaryKey(), nama: text("nama").notNull(), jam: jsonb("jam").$type<JamHari[]>().notNull(), toleransi: smallint("toleransi").notNull(), aktif: boolean("aktif").notNull().default(true), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() });
export const hrPakaiPola = hrSkema.table("pakai_pola", {
    urut: bigserial("urut", { mode: "number" }).primaryKey(), id: uuid("id").notNull().unique(), lingkup: text("lingkup").$type<"semua" | "bagian" | "orang">().notNull(), lingkupId: uuid("lingkup_id"), polaId: uuid("pola_id").notNull().references(() => hrPola.id), mulai: date("mulai").notNull(), selesai: date("selesai"),
    alasan: text("alasan").notNull().default(""), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
});
/** Satu ketukan absen. Tidak pernah diubah: pembetulan petugas menjadi baris baru (Q367). `selisihJam` = jam ponsel dikurangi jam server, menit. */
export const hrHadir = hrSkema.table("hadir", {
    id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), tanggal: date("tanggal").notNull(), arah: text("arah").$type<"masuk" | "pulang" | "dilewati">().notNull(), sumber: text("sumber").$type<"aplikasi" | "mesin" | "petugas">().notNull(), pada: waktu("pada").notNull(), diterimaPada: waktu("diterima_pada").notNull(),
    selisihJam: integer("selisih_jam"), lat: doublePrecision("lat"), lng: doublePrecision("lng"), akurasi: doublePrecision("akurasi"), lokasi: text("lokasi").notNull().default(""), kegiatan: text("kegiatan").notNull().default(""), catatan: text("catatan").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(),
}, (t) => [index("idx_hr_hadir").on(t.tanggal, t.karyawanId), index("idx_hr_hadir_orang").on(t.karyawanId, t.tanggal), uniqueIndex("uq_hr_hadir_mesin").on(t.karyawanId, t.pada, t.diterimaPada).where(sql`${t.sumber} = 'mesin'`)]);
/** Jawaban atas yang janggal pada satu hari; bukan kesimpulan pelanggaran (Q365). */
export const hrHadirTanya = hrSkema.table("hadir_tanya", { id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), tanggal: date("tanggal").notNull(), jenis: text("jenis").$type<JenisJanggal>().notNull(), rinci: text("rinci").notNull(), catatan: text("catatan").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_hadir_tanya").on(t.tanggal, t.karyawanId)]);
export const hrAjuan = hrSkema.table("ajuan", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull().unique(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), jenis: text("jenis").$type<JenisAjuan>().notNull(), dari: date("dari"), sampai: date("sampai"), hari: integer("hari"), alasan: text("alasan").notNull(), isi: jsonb("isi").$type<Record<string, unknown>>().notNull().default({}),
    penggantiId: uuid("pengganti_id").references(() => hrKaryawan.id), lampiranId: uuid("lampiran_id").references(() => hrBerkasIsi.id), atasanId: uuid("atasan_id").references(() => hrKaryawan.id), status: text("status").$type<StatusAjuan>().notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [index("idx_hr_ajuan_status").on(t.status, t.dari), index("idx_hr_ajuan_orang").on(t.karyawanId, t.dari)]);
export const hrAjuanEvent = hrSkema.table("ajuan_event", { id: uuid("id").primaryKey(), ajuanId: uuid("ajuan_id").notNull().references(() => hrAjuan.id), langkah: text("langkah").notNull(), catatan: text("catatan").notNull().default(""), isi: jsonb("isi"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_ajuan_event").on(t.ajuanId, t.pada)]);
export const hrCutiUbah = hrSkema.table("cuti_ubah", { id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), tahun: smallint("tahun").notNull(), hari: integer("hari").notNull(), alasan: text("alasan").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_cuti_ubah").on(t.karyawanId, t.tahun)]);
export const hrSurat = hrSkema.table("surat", {
    id: uuid("id").primaryKey(), nomor: text("nomor").unique(), jenis: text("jenis").$type<JenisSurat>().notNull(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), ajuanId: uuid("ajuan_id").references(() => hrAjuan.id), judul: text("judul").notNull(), isi: text("isi").notNull(), tanggal: date("tanggal").notNull(),
    status: text("status").$type<"draf" | "terbit" | "batal">().notNull().default("draf"), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diubahPada: waktu("diubah_pada").notNull(), terbitNama: text("terbit_nama"), terbitPada: waktu("terbit_pada"), alasanBatal: text("alasan_batal").notNull().default(""),
}, (t) => [index("idx_hr_surat").on(t.karyawanId, t.status)]);
/** Hanya terbuka bagi pelapor dan penerima yang dipilihnya (Q438). */
export const hrAduan = hrSkema.table("aduan", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull().unique(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), pelaporId: text("pelapor_id").notNull(), kategori: text("kategori").$type<KategoriAduan>().notNull(), uraian: text("uraian").notNull(), penerimaId: text("penerima_id").notNull(), penerimaNama: text("penerima_nama").notNull(),
    status: text("status").$type<StatusAduan>().notNull().default("baru"), dibuatPada: waktu("dibuat_pada").notNull(), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [index("idx_hr_aduan_penerima").on(t.penerimaId, t.status), index("idx_hr_aduan_pelapor").on(t.pelaporId)]);
export const hrAduanEvent = hrSkema.table("aduan_event", { id: uuid("id").primaryKey(), aduanId: uuid("aduan_id").notNull().references(() => hrAduan.id), status: text("status").$type<StatusAduan>().notNull(), catatan: text("catatan").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_aduan_event").on(t.aduanId, t.pada)]);
/** Urutan kejadian tiap orang (Q434) sekaligus catatan siapa mengubah apa. Tidak ditulis ke kontrol_audit_log karena tabel itu ada di skema `public`. */
export const hrJejak = hrSkema.table("jejak", { id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").references(() => hrKaryawan.id), jenis: text("jenis").notNull(), keterangan: text("keterangan").notNull(), pribadi: boolean("pribadi").notNull().default(false), isi: jsonb("isi"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_jejak").on(t.karyawanId, t.pada)]);

// 0085: Gaji dan hak insentif (Q372-Q378, Q380-Q384, Q395-Q405). `rupiah` = numeric yang dibaca sebagai angka; nilainya di bawah 9 kuadriliun jadi tidak kehilangan ketelitian.
const rupiahKolom = (nama: string) => numeric(nama, { precision: 18, scale: 0, mode: "number" }), nilaiKolom = (nama: string) => numeric(nama, { precision: 18, scale: 4, mode: "number" });
/** Usulan aturan atau nilai yang harus disahkan sebelum dipakai menghitung. */
const usulan = () => ({
    alasan: text("alasan").notNull(), status: text("status").$type<"usul" | "sah" | "tolak" | "batal">().notNull().default("usul"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
    putusId: text("putus_id"), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusAlasan: text("putus_alasan").notNull().default(""),
});
export const hrGajiKomponen = hrSkema.table("gaji_komponen", { id: uuid("id").primaryKey(), nama: text("nama").notNull(), golongan: text("golongan").$type<Golongan>().notNull(), posisi: integer("posisi").notNull().default(0), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [uniqueIndex("uq_hr_gaji_komponen_nama").on(sql`upper(${t.nama})`)]);
export const hrGajiAturan = hrSkema.table("gaji_aturan", {
    id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), komponenId: uuid("komponen_id").notNull().references(() => hrGajiKomponen.id), cara: text("cara").$type<Cara>().notNull(), aturan: jsonb("aturan").$type<Aturan>().notNull().default({}), mulai: date("mulai").notNull(), ...usulan(),
}, (t) => [uniqueIndex("uq_hr_gaji_aturan_usul").on(t.komponenId).where(sql`${t.status} = 'usul'`), index("idx_hr_gaji_aturan").on(t.komponenId, t.mulai)]);
/** `nilai` kosong = nilai khusus di lingkup itu berhenti. `pokok` = jumlah seluruh angsuran; `pinjaman` tetap sama walau cicilannya diganti. */
export const hrGajiNilai = hrSkema.table("gaji_nilai", {
    id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), komponenId: uuid("komponen_id").notNull().references(() => hrGajiKomponen.id), lingkup: text("lingkup").$type<Lingkup>().notNull(), lingkupId: uuid("lingkup_id"), nilai: nilaiKolom("nilai"), pokok: rupiahKolom("pokok"), pinjaman: uuid("pinjaman"), mulai: date("mulai").notNull(), selesai: date("selesai"), ...usulan(),
}, (t) => [index("idx_hr_gaji_nilai").on(t.status, t.komponenId, t.mulai)]);
export const hrGajiPeriode = hrSkema.table("gaji_periode", {
    id: uuid("id").primaryKey(), bulan: text("bulan").notNull().unique(), absenDari: date("absen_dari").notNull(), absenSampai: date("absen_sampai").notNull(), lemburDari: date("lembur_dari").notNull(), lemburSampai: date("lembur_sampai").notNull(), bayar: date("bayar").notNull(), catatan: text("catatan").notNull().default(""),
    olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), diubahPada: waktu("diubah_pada").notNull(), samaId: text("sama_id"), samaNama: text("sama_nama"), samaPada: waktu("sama_pada"), samaAlasan: text("sama_alasan").notNull().default(""),
});
/** Hasil hitungan satu orang. Sejak disahkan isinya tidak berubah lagi (Q377). */
export const hrGajiOrang = hrSkema.table("gaji_orang", {
    periodeId: uuid("periode_id").notNull().references(() => hrGajiPeriode.id), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), nomor: text("nomor").notNull(), nama: text("nama").notNull(), jabatan: text("jabatan").notNull().default(""), bagian: text("bagian").notNull().default(""), rekening: text("rekening").notNull().default(""),
    baris: jsonb("baris").$type<Baris[]>().notNull(), kurang: jsonb("kurang").$type<Kurang[]>().notNull().default([]), masalah: jsonb("masalah").$type<Masalah[]>().notNull().default([]), hasil: rupiahKolom("hasil").notNull(), potong: rupiahKolom("potong").notNull(), beban: rupiahKolom("beban").notNull(), bersih: rupiahKolom("bersih").notNull(), sidik: text("sidik").notNull(),
    status: text("status").$type<StatusGaji>().notNull().default("draf"), tahan: text("tahan").notNull().default(""), penjelasan: text("penjelasan").notNull().default(""), hitungId: text("hitung_id").notNull(), hitungNama: text("hitung_nama").notNull(), hitungPada: waktu("hitung_pada").notNull(),
    periksaId: text("periksa_id"), periksaNama: text("periksa_nama"), periksaPada: waktu("periksa_pada"), sahId: text("sah_id"), sahNama: text("sah_nama"), sahPada: waktu("sah_pada"), sahAlasan: text("sah_alasan").notNull().default(""), dibayarPada: date("dibayar_pada"), rujukan: text("rujukan").notNull().default(""), bayarCatatan: text("bayar_catatan").notNull().default(""), bayarNama: text("bayar_nama"), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [primaryKey({ columns: [t.periodeId, t.karyawanId] }), index("idx_hr_gaji_orang").on(t.karyawanId, t.status)]);
/** Dengan `komponenId` = diisi tiap bulan; tanpa itu = koreksi atas periode `asalId`. */
export const hrGajiIsian = hrSkema.table("gaji_isian", {
    id: uuid("id").primaryKey(), periodeId: uuid("periode_id").notNull().references(() => hrGajiPeriode.id), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), komponenId: uuid("komponen_id").references(() => hrGajiKomponen.id), nama: text("nama").notNull(), nilai: rupiahKolom("nilai").notNull(), asalId: uuid("asal_id").references(() => hrGajiPeriode.id), hak: text("hak"), hakBruto: rupiahKolom("hak_bruto"), alasan: text("alasan").notNull().default(""),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), batalAlasan: text("batal_alasan").notNull().default(""),
}, (t) => [uniqueIndex("uq_hr_gaji_isian").on(t.periodeId, t.karyawanId, t.komponenId).where(sql`${t.komponenId} IS NOT NULL AND ${t.batalAlasan} = ''`), index("idx_hr_gaji_isian").on(t.periodeId, t.karyawanId)]);
export const hrGajiBanding = hrSkema.table("gaji_banding", { periodeId: uuid("periode_id").notNull().references(() => hrGajiPeriode.id), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), isi: jsonb("isi").$type<Record<string, number>>().notNull(), total: rupiahKolom("total").notNull(), berkas: text("berkas").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [primaryKey({ columns: [t.periodeId, t.karyawanId] })]);
export const hrGajiTanya = hrSkema.table("gaji_tanya", { id: uuid("id").primaryKey(), periodeId: uuid("periode_id").notNull(), karyawanId: uuid("karyawan_id").notNull(), tanya: text("tanya").notNull(), pada: waktu("pada").notNull(), jawab: text("jawab"), jawabNama: text("jawab_nama"), jawabPada: waktu("jawab_pada") }, (t) => [foreignKey({ columns: [t.periodeId, t.karyawanId], foreignColumns: [hrGajiOrang.periodeId, hrGajiOrang.karyawanId] }), index("idx_hr_gaji_tanya").on(t.periodeId, t.karyawanId)]);
/** Terpisah dari hr.jejak karena memuat nominal; yang membuka dan mengunduh ikut tercatat (Q383). */
export const hrGajiJejak = hrSkema.table("gaji_jejak", { id: bigserial("id", { mode: "number" }).primaryKey(), periodeId: uuid("periode_id").references(() => hrGajiPeriode.id), karyawanId: uuid("karyawan_id").references(() => hrKaryawan.id), jenis: text("jenis").notNull(), keterangan: text("keterangan").notNull(), isi: jsonb("isi"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_gaji_jejak").on(t.periodeId, t.karyawanId, t.id)]);
/** Hak insentif yang dibayar lewat gaji; tanpa baris aktif, haknya tetap di jalur Insentif Sales (Q378, Q404). */
export const hrInsentifHak = hrSkema.table("insentif_hak", {
    id: uuid("id").primaryKey(), salesCode: text("sales_code").notNull(), salesName: text("sales_name").notNull(), principle: text("principle").notNull(), branch: text("branch").notNull(), tahun: integer("tahun").notNull(), bulan: integer("bulan").notNull(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), periodeId: uuid("periode_id").notNull().references(() => hrGajiPeriode.id),
    bruto: rupiahKolom("bruto").notNull(), pph: rupiahKolom("pph").notNull(), cara: text("cara").$type<CaraBagi>().notNull(), alasan: text("alasan").notNull().default(""), status: text("status").$type<"gaji" | "dibayar" | "lepas">().notNull().default("gaji"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), lepasAlasan: text("lepas_alasan").notNull().default(""),
}, (t) => [uniqueIndex("uq_hr_insentif_hak").on(t.salesCode, t.principle, t.tahun, t.bulan, t.karyawanId).where(sql`${t.status} <> 'lepas'`), index("idx_hr_insentif_hak_periode").on(t.periodeId, t.karyawanId)]);

// 0086: Kinerja, rekrutmen, dan pelatihan (Q385-Q394, Q406-Q413, Q415-Q431, Q435, Q436, Q440, Q441).
/** Ukuran, bobot, dan target satu jabatan sejak bulan `mulai`; perubahan membuat susunan baru (Q385, Q390). */
export const hrKinerjaSusunan = hrSkema.table("kinerja_susunan", { id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), jabatanId: uuid("jabatan_id").notNull().references(() => hrJabatan.id), mulai: date("mulai").notNull(), butir: jsonb("butir").$type<Ukuran[]>().notNull(), ...usulan() },
    (t) => [uniqueIndex("uq_hr_kinerja_susunan_usul").on(t.jabatanId).where(sql`${t.status} = 'usul'`), index("idx_hr_kinerja_susunan").on(t.jabatanId, t.mulai)]);
/** Penilaian satu orang untuk satu masa. Sejak dikirim, angkanya hanya berubah lewat jawaban keberatan (Q393). `bulanan` = nilai tiap bulan pembentuk kuartal atau tahun. */
export const hrKinerjaNilai = hrSkema.table("kinerja_nilai", {
    id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), jenis: text("jenis").$type<JenisMasa>().notNull(), masa: text("masa").notNull(), jabatanId: uuid("jabatan_id").references(() => hrJabatan.id), jabatan: text("jabatan").notNull().default(""), susunanId: uuid("susunan_id").references(() => hrKinerjaSusunan.id), penilaiId: uuid("penilai_id").references(() => hrKaryawan.id),
    butir: jsonb("butir").$type<ButirNilai[]>().notNull(), bulanan: jsonb("bulanan").$type<{ masa: string; nilai: number | null; terhitung: number }[]>().notNull().default([]), nilai: numeric("nilai", { precision: 6, scale: 1, mode: "number" }), terhitung: smallint("terhitung").notNull().default(0),
    hasil: text("hasil").notNull().default(""), hambatan: text("hambatan").notNull().default(""), dukungan: text("dukungan").notNull().default(""), status: text("status").$type<StatusNilai>().notNull().default("draf"), tanggapan: text("tanggapan").notNull().default(""), ditanggapiPada: waktu("ditanggapi_pada"), alasan: text("alasan").notNull().default(""),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), dikirimNama: text("dikirim_nama"), dikirimPada: waktu("dikirim_pada"), selesaiNama: text("selesai_nama"), selesaiPada: waktu("selesai_pada"), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [uniqueIndex("uq_hr_kinerja_nilai").on(t.karyawanId, t.masa).where(sql`${t.status} <> 'batal'`), index("idx_hr_kinerja_nilai").on(t.masa, t.status)]);
/** Keberatan atas satu ukuran. `lama` dan `baru` terisi bila angkanya dibetulkan. */
export const hrKinerjaKeberatan = hrSkema.table("kinerja_keberatan", {
    id: uuid("id").primaryKey(), nilaiId: uuid("nilai_id").notNull().references(() => hrKinerjaNilai.id), butir: text("butir").notNull(), nama: text("nama").notNull(), isi: text("isi").notNull(), pada: waktu("pada").notNull(),
    jawab: text("jawab"), lama: numeric("lama", { precision: 18, scale: 2, mode: "number" }), baru: numeric("baru", { precision: 18, scale: 2, mode: "number" }), jawabId: text("jawab_id"), jawabNama: text("jawab_nama"), jawabPada: waktu("jawab_pada"),
}, (t) => [uniqueIndex("uq_hr_kinerja_keberatan").on(t.nilaiId, t.butir).where(sql`${t.jawab} IS NULL`), index("idx_hr_kinerja_keberatan").on(t.nilaiId)]);
/** Yang terakhir disahkan yang berlaku; satu susunan pertanyaan untuk semua kandidat jabatan itu (Q408, Q412). */
export const hrUraianJabatan = hrSkema.table("uraian_jabatan", { id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), jabatanId: uuid("jabatan_id").notNull().references(() => hrJabatan.id), isi: jsonb("isi").$type<Uraian>().notNull(), ...usulan() },
    (t) => [uniqueIndex("uq_hr_uraian_jabatan_usul").on(t.jabatanId).where(sql`${t.status} = 'usul'`), index("idx_hr_uraian_jabatan").on(t.jabatanId, t.urut)]);
/** Permintaan karyawan dari kepala bagian (Q407). `anggaran` = gaji per bulan yang disiapkan untuk satu orang. `uraianId` dikunci saat kandidat pertama masuk, supaya semuanya dinilai dengan ukuran yang sama (Q412). */
export const hrButuh = hrSkema.table("butuh", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull().unique(), jabatanId: uuid("jabatan_id").notNull().references(() => hrJabatan.id), jumlah: smallint("jumlah").notNull(), alasan: text("alasan").notNull(), kemampuan: text("kemampuan").notNull(), sebelum: date("sebelum").notNull(), mendesak: boolean("mendesak").notNull().default(false), anggaran: rupiahKolom("anggaran"), uraianId: uuid("uraian_id").references(() => hrUraianJabatan.id),
    status: text("status").$type<StatusButuh>().notNull().default("diajukan"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), putusId: text("putus_id"), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusAlasan: text("putus_alasan").notNull().default(""), ditutupPada: waktu("ditutup_pada"),
}, (t) => [index("idx_hr_butuh").on(t.status, t.sebelum)]);
/** Data pribadi pelamar: hanya HRD, yang menyetujui, dan kepala bagian yang meminta. Lamarannya tidak dikirim ke layanan mana pun (Q410). */
export const hrKandidat = hrSkema.table("kandidat", {
    id: uuid("id").primaryKey(), butuhId: uuid("butuh_id").notNull().references(() => hrButuh.id), nama: text("nama").notNull(), noHp: text("no_hp").notNull().default(""), email: text("email").notNull().default(""), asal: text("asal").notNull(), melamar: date("melamar").notNull(), biaya: rupiahKolom("biaya").notNull().default(0), berkasId: uuid("berkas_id").references(() => hrBerkasIsi.id),
    tahap: text("tahap").$type<Tahap>().notNull().default("lamaran"), status: text("status").$type<StatusKandidat>().notNull().default("berjalan"), alasan: text("alasan").notNull().default(""), karyawanId: uuid("karyawan_id").references(() => hrKaryawan.id), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [index("idx_hr_kandidat").on(t.butuhId, t.status)]);
export const hrKandidatTahap = hrSkema.table("kandidat_tahap", { id: uuid("id").primaryKey(), kandidatId: uuid("kandidat_id").notNull().references(() => hrKandidat.id), tahap: text("tahap").$type<Tahap>().notNull(), putusan: text("putusan").$type<Putusan>().notNull(), nilai: jsonb("nilai").$type<NilaiUkuran[]>().notNull().default([]), catatan: text("catatan").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_kandidat_tahap").on(t.kandidatId, t.pada)]);
/** Materi per versi (Q415, Q428). `soal` memuat kunci jawabannya, jadi tidak pernah dikirim utuh ke yang belajar. `akses` = izin aplikasi yang mensyaratkan materi ini (Q419). `ulangi` = yang sudah lulus versi lama harus belajar lagi. */
export const hrMateri = hrSkema.table("materi", {
    id: uuid("id").primaryKey(), kode: text("kode").notNull(), versi: integer("versi").notNull(), judul: text("judul").notNull(), isi: text("isi").notNull().default(""), tautan: text("tautan").notNull().default(""), berkasId: uuid("berkas_id").references(() => hrBerkasIsi.id), sopKode: text("sop_kode").notNull().default(""), sopVersi: integer("sop_versi"),
    jabatan: jsonb("jabatan").$type<string[]>().notNull().default([]), wajib: boolean("wajib").notNull().default(false), akses: jsonb("akses").$type<string[]>().notNull().default([]), soal: jsonb("soal").$type<Soal[]>().notNull().default([]), lulus: smallint("lulus").notNull().default(80), ulangBulan: smallint("ulang_bulan"), perubahan: text("perubahan").notNull().default(""), ulangi: boolean("ulangi").notNull().default(true), batasHari: smallint("batas_hari").notNull().default(14),
    status: text("status").$type<StatusMateri>().notNull().default("draf"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), putusId: text("putus_id"), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusAlasan: text("putus_alasan").notNull().default(""),
}, (t) => [unique("materi_kode_versi_key").on(t.kode, t.versi), uniqueIndex("uq_hr_materi_draf").on(t.kode).where(sql`${t.status} = 'draf'`), uniqueIndex("uq_hr_materi_terbit").on(t.kode).where(sql`${t.status} = 'terbit'`)]);
export const hrBelajar = hrSkema.table("belajar", { id: uuid("id").primaryKey(), materiId: uuid("materi_id").notNull().references(() => hrMateri.id), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), jawaban: jsonb("jawaban").$type<{ id: string; pilih: number; benar: boolean }[]>().notNull().default([]), nilai: smallint("nilai").notNull(), lulus: boolean("lulus").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_belajar").on(t.karyawanId, t.materiId, t.pada)]);
/** `penting` = pekerjaan yang harus ada penggantinya (Q422). `perlu` = tingkat yang dibutuhkan per jabatan. */
export const hrKemampuan = hrSkema.table("kemampuan", { id: uuid("id").primaryKey(), nama: text("nama").notNull(), bagianId: uuid("bagian_id").notNull().references(() => hrBagian.id), penting: boolean("penting").notNull().default(false), perlu: jsonb("perlu").$type<Record<string, number>>().notNull().default({}), aktif: boolean("aktif").notNull().default(true), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [uniqueIndex("uq_hr_kemampuan_nama").on(t.bagianId, sql`upper(${t.nama})`).where(sql`${t.aktif}`)]);
/** Baris terakhir yang berlaku; `tingkat` 0 = dicabut. */
export const hrKemampuanOrang = hrSkema.table("kemampuan_orang", { id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), kemampuanId: uuid("kemampuan_id").notNull().references(() => hrKemampuan.id), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), tingkat: smallint("tingkat").notNull(), mentor: boolean("mentor").notNull().default(false), bukti: text("bukti").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull() }, (t) => [index("idx_hr_kemampuan_orang").on(t.karyawanId, t.kemampuanId, t.urut)]);
/** Rencana pengembangan (Q435): satu kemampuan yang dituju, langkahnya, dan siapa yang membimbing. */
export const hrRencana = hrSkema.table("rencana", {
    id: uuid("id").primaryKey(), karyawanId: uuid("karyawan_id").notNull().references(() => hrKaryawan.id), kemampuanId: uuid("kemampuan_id").notNull().references(() => hrKemampuan.id), tingkat: smallint("tingkat").notNull(), langkah: text("langkah").notNull(), materiKode: text("materi_kode").notNull().default(""), mentorId: uuid("mentor_id").references(() => hrKaryawan.id), batas: date("batas").notNull(),
    status: text("status").$type<"berjalan" | "selesai" | "batal">().notNull().default("berjalan"), hasil: text("hasil").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), ditutupNama: text("ditutup_nama"), ditutupPada: waktu("ditutup_pada"),
}, (t) => [uniqueIndex("uq_hr_rencana").on(t.karyawanId, t.kemampuanId).where(sql`${t.status} = 'berjalan'`)]);

// ---------------------------------------------------------------- Urusan Umum (0087)
/** Foto dan nota Urusan Umum (0087). Dibuka hanya lewat rute yang memeriksa siapa pembacanya. */
export const umumBerkas = pgTable("umum_berkas", {
    id: uuid("id").primaryKey(), nama: text("nama").notNull(), tipe: text("tipe").notNull(), ukuran: integer("ukuran").notNull(), isi: bytea("isi").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [check("umum_berkas_isi", sql`${t.tipe} IN ('application/pdf', 'image/jpeg', 'image/png') AND ${t.ukuran} > 0`)]);
/** Barang kantor yang dihitung jumlahnya (Q492). Sisanya = jumlah umum_gerak. */
export const umumBarang = pgTable("umum_barang", {
    id: uuid("id").primaryKey(), nama: text("nama").notNull(), jenis: text("jenis").$type<JenisBarang>().notNull(), satuan: text("satuan").notNull(), lokasi: text("lokasi").notNull().default(""), minimum: numeric("minimum", { precision: 14, scale: 2, mode: "number" }), ket: text("ket").notNull().default(""),
    aktif: boolean("aktif").notNull().default(true), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [uniqueIndex("uq_umum_barang_nama").on(sql`upper(${t.nama})`).where(sql`${t.aktif}`), check("umum_barang_isi", sql`btrim(${t.nama}) <> '' AND btrim(${t.satuan}) <> '' AND ${t.jenis} IN ('habis', 'ulang', 'suku') AND (${t.minimum} IS NULL OR ${t.minimum} >= 0)`)]);
/** Barang yang dilacak satu per satu (Q497, Q503). Nilai bukunya ada di Accurate, bukan di sini. `indukId` = kendaraan tempat ban terpasang (Q530). */
export const umumAset = pgTable("umum_aset", {
    id: uuid("id").primaryKey(), kode: text("kode").notNull(), nama: text("nama").notNull(), kelompok: text("kelompok").$type<KelompokAset>().notNull(), merek: text("merek").notNull().default(""), seri: text("seri").notNull().default(""), milik: text("milik").$type<Milik>().notNull(),
    pemilik: text("pemilik").notNull().default(""), lokasi: text("lokasi").notNull().default(""), kondisi: text("kondisi").$type<Kondisi>().notNull().default("baik"), kelengkapan: text("kelengkapan").notNull().default(""), perolehan: date("perolehan"), harga: uang("harga"), pemasok: text("pemasok").notNull().default(""),
    fakturNo: text("faktur_no").notNull().default(""), asetAccurate: text("aset_accurate").notNull().default(""), garansiSampai: date("garansi_sampai"), ket: text("ket").notNull().default(""), fotoId: uuid("foto_id").references(() => umumBerkas.id),
    kendaraanId: bigint("kendaraan_id", { mode: "number" }).references(() => kirimKendaraan.id), indukId: uuid("induk_id").references((): AnyPgColumn => umumAset.id), kmPasang: integer("km_pasang"), kmTotal: integer("km_total").notNull().default(0), mintaId: uuid("minta_id"), dibuatNama: text("dibuat_nama").notNull(),
    dibuatPada: waktu("dibuat_pada").notNull(), diubahPada: waktu("diubah_pada").notNull(), bisaDipesan: boolean("bisa_dipesan").notNull().default(false),
}, (t) => [uniqueIndex("uq_umum_aset_kode").on(t.kode), uniqueIndex("uq_umum_aset_seri").on(sql`upper(${t.seri})`).where(sql`${t.seri} <> ''`), uniqueIndex("uq_umum_aset_kendaraan").on(t.kendaraanId).where(sql`${t.kendaraanId} IS NOT NULL`), check("umum_aset_isi", sql`${t.kode} ~ '^AST-[0-9]{4,}$' AND btrim(${t.nama}) <> '' AND ${t.milik} IN ('sendiri', 'sewa', 'titipan') AND ${t.kondisi} IN ('baik', 'kurang', 'rusak', 'hilang', 'dilepas') AND ${t.kelompok} IN ('komputer', 'ponsel', 'printer', 'mebel', 'alat', 'ac', 'kendaraan', 'ban', 'bangunan', 'lainnya') AND (${t.harga} IS NULL OR ${t.harga} >= 0) AND (${t.milik} = 'sendiri' OR btrim(${t.pemilik}) <> '') AND (${t.kendaraanId} IS NULL OR ${t.kelompok} = 'kendaraan') AND (${t.indukId} IS NULL OR (${t.kelompok} = 'ban' AND ${t.kmPasang} IS NOT NULL AND ${t.indukId} <> ${t.id})) AND ${t.kmTotal} >= 0`)]);
/** Serah terima dua pihak (Q498). `keId` kosong = kembali ke petugas umum. Pemegang sekarang = yang terakhir berstatus diterima. */
export const umumPegang = pgTable("umum_pegang", {
    id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), asetId: uuid("aset_id").notNull().references(() => umumAset.id), dariId: uuid("dari_id"), keId: uuid("ke_id"), kondisi: text("kondisi").$type<Kondisi>().notNull(), kelengkapan: text("kelengkapan").notNull().default(""),
    ket: text("ket").notNull().default(""), lokasi: text("lokasi").notNull().default(""), km: integer("km"), bbm: text("bbm").notNull().default(""), fotoId: uuid("foto_id").references(() => umumBerkas.id), kembali: date("kembali"), status: text("status").$type<StatusPegang>().notNull(), olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), diterimaNama: text("diterima_nama"), diterimaPada: waktu("diterima_pada"), jawab: text("jawab").notNull().default(""), mintaId: uuid("minta_id"),
}, (t) => [uniqueIndex("uq_umum_pegang_tunggu").on(t.asetId).where(sql`${t.status} = 'menunggu'`), index("idx_umum_pegang_aset").on(t.asetId, t.urut), index("idx_umum_pegang_ke").on(t.keId, t.status), check("umum_pegang_isi", sql`${t.kondisi} IN ('baik', 'kurang', 'rusak') AND ${t.status} IN ('menunggu', 'diterima', 'ditolak', 'batal') AND (${t.status} = 'menunggu') = (${t.diterimaPada} IS NULL) AND (${t.status} NOT IN ('ditolak', 'batal') OR btrim(${t.jawab}) <> '') AND (${t.km} IS NULL OR ${t.km} >= 0)`)]);
/** Laporan rusak dan perbaikannya (Q524-Q534). Biayanya dari pembelian dan suku cadang yang menunjuk ke sini. */
export const umumRusak = pgTable("umum_rusak", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull(), asetId: uuid("aset_id").references(() => umumAset.id), lokasi: text("lokasi").notNull().default(""), gejala: text("gejala").notNull(), bahaya: boolean("bahaya").notNull().default(false), berhenti: boolean("berhenti").notNull().default(false),
    cadangan: boolean("cadangan").notNull().default(false), fotoId: uuid("foto_id").references(() => umumBerkas.id), status: text("status").$type<StatusRusak>().notNull().default("dilapor"), karyawanId: uuid("karyawan_id"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
    pelaksana: text("pelaksana").notNull().default(""), picId: text("pic_id"), picNama: text("pic_nama").notNull().default(""), janji: date("janji"), sebab: text("sebab").notNull().default(""), tindakan: text("tindakan").notNull().default(""), garansiSampai: date("garansi_sampai"), selesaiPada: waktu("selesai_pada"),
    ditutupNama: text("ditutup_nama"), ditutupPada: waktu("ditutup_pada"), tutupKet: text("tutup_ket").notNull().default(""),
}, (t) => [uniqueIndex("uq_umum_rusak_nomor").on(t.nomor), index("idx_umum_rusak_aset").on(t.asetId, t.pada), index("idx_umum_rusak_buka").on(t.status).where(sql`${t.status} IN ('dilapor', 'ditangani', 'selesai')`), check("umum_rusak_isi", sql`${t.nomor} ~ '^RK-[0-9]{4}-[0-9]{3,}$' AND btrim(${t.gejala}) <> '' AND (${t.asetId} IS NOT NULL OR btrim(${t.lokasi}) <> '') AND ${t.status} IN ('dilapor', 'ditangani', 'selesai', 'ditutup', 'batal') AND (${t.status} IN ('selesai', 'ditutup')) = (${t.selesaiPada} IS NOT NULL) AND (${t.status} IN ('ditutup', 'batal')) = (${t.ditutupPada} IS NOT NULL) AND (${t.status} NOT IN ('selesai', 'ditutup') OR (btrim(${t.sebab}) <> '' AND btrim(${t.tindakan}) <> '')) AND (${t.status} <> 'batal' OR btrim(${t.tutupKet}) <> '')`)]);
/** Satu pembelian untuk satu atau beberapa permintaan (Q471, Q473). `atas` = diputus di tingkat nilai besar. */
export const umumBeli = pgTable("umum_beli", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull(), nilai: uang("nilai").notNull(), tawaran: jsonb("tawaran").$type<Tawaran[]>().notNull(), pilih: smallint("pilih").notNull(), alasan: text("alasan").notNull().default(""), mendesak: boolean("mendesak").notNull().default(false),
    status: text("status").$type<StatusBeli>().notNull().default("menunggu"), ulang: text("ulang").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), putusId: text("putus_id"), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"),
    putusKet: text("putus_ket").notNull().default(""), atas: boolean("atas"), datangPada: date("datang_pada"), datangNama: text("datang_nama"), datangNilai: uang("datang_nilai"), fakturNo: text("faktur_no").notNull().default(""), notaId: uuid("nota_id").references(() => umumBerkas.id),
}, (t) => [uniqueIndex("uq_umum_beli_nomor").on(t.nomor), check("umum_beli_isi", sql`${t.nomor} ~ '^BL-[0-9]{4}-[0-9]{3,}$' AND ${t.nilai} > 0 AND jsonb_typeof(${t.tawaran}) = 'array' AND jsonb_array_length(${t.tawaran}) > 0 AND ${t.pilih} >= 0 AND ${t.pilih} < jsonb_array_length(${t.tawaran}) AND ${t.status} IN ('menunggu', 'disetujui', 'datang', 'ditolak', 'batal') AND (${t.status} = 'menunggu') = (${t.putusPada} IS NULL) AND (${t.status} = 'datang') = (${t.datangPada} IS NOT NULL) AND (${t.status} = 'datang') = (${t.datangNilai} IS NOT NULL) AND (${t.status} NOT IN ('ditolak', 'batal') OR btrim(${t.putusKet}) <> '')`)]);
/** Permintaan barang, aset, atau jasa (Q468). `mendesak` = alasannya; kosong = tidak mendesak. `stok` = untuk persediaan, tidak diserahkan ke pemohon. */
export const umumMinta = pgTable("umum_minta", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull(), jenis: text("jenis").$type<JenisMinta>().notNull(), barangId: uuid("barang_id").references(() => umumBarang.id), rusakId: uuid("rusak_id").references(() => umumRusak.id), nama: text("nama").notNull(), spek: text("spek").notNull().default(""),
    jumlah: numeric("jumlah", { precision: 14, scale: 2, mode: "number" }).notNull(), satuan: text("satuan").notNull().default(""), alasan: text("alasan").notNull(), sebelum: date("sebelum").notNull(), mendesak: text("mendesak").notNull().default(""), stok: boolean("stok").notNull().default(false),
    karyawanId: uuid("karyawan_id"), bagian: text("bagian").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), status: text("status").$type<StatusMinta>().notNull().default("diajukan"), beliId: uuid("beli_id").references(() => umumBeli.id),
    nilai: uang("nilai"), ket: text("ket").notNull().default(""), serahNama: text("serah_nama"), serahPada: waktu("serah_pada"), tutupNama: text("tutup_nama"), tutupPada: waktu("tutup_pada"),
}, (t) => [uniqueIndex("uq_umum_minta_nomor").on(t.nomor), index("idx_umum_minta_status").on(t.status, t.pada), index("idx_umum_minta_beli").on(t.beliId).where(sql`${t.beliId} IS NOT NULL`), index("idx_umum_minta_oleh").on(t.olehId, t.pada), check("umum_minta_isi", sql`${t.nomor} ~ '^PB-[0-9]{4}-[0-9]{3,}$' AND ${t.jenis} IN ('barang', 'aset', 'jasa', 'lain') AND btrim(${t.nama}) <> '' AND ${t.jumlah} > 0 AND btrim(${t.alasan}) <> '' AND ${t.status} IN ('diajukan', 'dibeli', 'diserahkan', 'selesai', 'ditolak', 'batal') AND (${t.status} <> 'dibeli' OR ${t.beliId} IS NOT NULL) AND (${t.status} IN ('selesai', 'ditolak', 'batal')) = (${t.tutupPada} IS NOT NULL) AND (${t.status} NOT IN ('ditolak', 'batal') OR btrim(${t.ket}) <> '') AND (${t.barangId} IS NULL OR ${t.jenis} = 'barang') AND (${t.rusakId} IS NULL OR ${t.jenis} = 'jasa') AND (${t.nilai} IS NULL OR ${t.nilai} > 0)`)]);
/** Keluar masuk barang kantor; hanya ditambah. */
export const umumGerak = pgTable("umum_gerak", {
    id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), barangId: uuid("barang_id").notNull().references(() => umumBarang.id), jenis: text("jenis").$type<JenisGerak>().notNull(), jumlah: numeric("jumlah", { precision: 14, scale: 2, mode: "number" }).notNull(), harga: uang("harga"),
    karyawanId: uuid("karyawan_id"), bagian: text("bagian").notNull().default(""), mintaId: uuid("minta_id").references(() => umumMinta.id), rusakId: uuid("rusak_id").references(() => umumRusak.id), ket: text("ket").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(),
    pada: waktu("pada").notNull(),
}, (t) => [index("idx_umum_gerak_barang").on(t.barangId, t.pada), index("idx_umum_gerak_rusak").on(t.rusakId).where(sql`${t.rusakId} IS NOT NULL`), check("umum_gerak_isi", sql`${t.jenis} IN ('masuk', 'keluar', 'kembali', 'hitung') AND (${t.jenis} NOT IN ('masuk', 'kembali') OR ${t.jumlah} > 0) AND (${t.jenis} <> 'keluar' OR ${t.jumlah} < 0) AND (${t.harga} IS NULL OR ${t.harga} >= 0) AND (${t.jenis} <> 'hitung' OR ${t.jumlah} = 0 OR btrim(${t.ket}) <> '')`)]);
/** Pemeriksaan harian, BBM, biaya, dan kejadian kendaraan (Q514-Q522). */
export const umumKendaraan = pgTable("umum_kendaraan", {
    id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), asetId: uuid("aset_id").notNull().references(() => umumAset.id), jenis: text("jenis").$type<JenisCatat>().notNull(), tanggal: date("tanggal").notNull(), km: integer("km"), layak: boolean("layak"), cek: jsonb("cek").$type<HasilCek[]>(),
    liter: numeric("liter", { precision: 8, scale: 2, mode: "number" }), harga: numeric("harga", { precision: 12, scale: 2, mode: "number" }), nilai: uang("nilai"), notaNo: text("nota_no").notNull().default(""), biaya: text("biaya").notNull().default(""), ket: text("ket").notNull().default(""),
    fotoId: uuid("foto_id").references(() => umumBerkas.id), perjalananId: bigint("perjalanan_id", { mode: "number" }).references(() => kirimPerjalanan.id), karyawanId: uuid("karyawan_id"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
    selesaiKet: text("selesai_ket").notNull().default(""), selesaiNama: text("selesai_nama"), selesaiPada: waktu("selesai_pada"), batalKet: text("batal_ket").notNull().default(""), batalNama: text("batal_nama"), batalPada: waktu("batal_pada"),
}, (t) => [index("idx_umum_kendaraan_aset").on(t.asetId, t.tanggal), uniqueIndex("uq_umum_kendaraan_nota").on(sql`upper(${t.notaNo})`, t.tanggal, t.nilai).where(sql`${t.notaNo} <> '' AND ${t.batalPada} IS NULL`), check("umum_kendaraan_isi", sql`(${t.batalPada} IS NULL OR btrim(${t.batalKet}) <> '') AND ${t.jenis} IN ('cek', 'bbm', 'biaya', 'kejadian') AND (${t.km} IS NULL OR ${t.km} >= 0) AND (${t.jenis} <> 'cek' OR (${t.layak} IS NOT NULL AND ${t.cek} IS NOT NULL)) AND (${t.jenis} = 'cek' OR ${t.layak} IS NULL) AND (${t.jenis} <> 'bbm' OR (${t.km} IS NOT NULL AND ${t.liter} > 0 AND ${t.harga} > 0 AND ${t.nilai} > 0)) AND (${t.jenis} <> 'biaya' OR (${t.nilai} > 0 AND btrim(${t.biaya}) <> '')) AND (${t.jenis} <> 'kejadian' OR btrim(${t.ket}) <> '') AND (${t.selesaiPada} IS NULL OR (${t.jenis} = 'kejadian' AND btrim(${t.selesaiKet}) <> ''))`)]);
/** Penggantian uang pribadi (Q476); tidak masuk gaji. */
export const umumGanti = pgTable("umum_ganti", {
    id: uuid("id").primaryKey(), mintaId: uuid("minta_id").references(() => umumMinta.id), catatId: uuid("catat_id").references(() => umumKendaraan.id), karyawanId: uuid("karyawan_id").notNull(), tanggal: date("tanggal").notNull(), notaNo: text("nota_no").notNull(), nilai: uang("nilai").notNull(),
    notaId: uuid("nota_id").notNull().references(() => umumBerkas.id), ket: text("ket").notNull().default(""), status: text("status").$type<StatusGantiUang>().notNull().default("diajukan"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
    buktiNo: text("bukti_no").notNull().default(""), putusKet: text("putus_ket").notNull().default(""), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"),
}, (t) => [uniqueIndex("uq_umum_ganti_nota").on(sql`upper(${t.notaNo})`, t.tanggal, t.nilai).where(sql`${t.status} <> 'ditolak'`), check("umum_ganti_isi", sql`num_nonnulls(${t.mintaId}, ${t.catatId}) = 1 AND ${t.nilai} > 0 AND btrim(${t.notaNo}) <> '' AND ${t.status} IN ('diajukan', 'dibayar', 'ditolak') AND (${t.status} = 'diajukan') = (${t.putusPada} IS NULL) AND (${t.status} <> 'dibayar' OR btrim(${t.buktiNo}) <> '') AND (${t.status} <> 'ditolak' OR btrim(${t.putusKet}) <> '')`)]);
/** Aset dijual, dihibahkan, dibuang, dikembalikan, atau dinyatakan hilang (Q501, Q509). */
export const umumLepas = pgTable("umum_lepas", {
    id: uuid("id").primaryKey(), asetId: uuid("aset_id").notNull().references(() => umumAset.id), cara: text("cara").$type<CaraLepas>().notNull(), alasan: text("alasan").notNull(), taksiran: uang("taksiran"), fotoId: uuid("foto_id").references(() => umumBerkas.id),
    status: text("status").$type<StatusLepas>().notNull().default("menunggu"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), putusId: text("putus_id"), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusKet: text("putus_ket").notNull().default(""),
    nilai: uang("nilai"), dokumen: text("dokumen").notNull().default(""), selesaiNama: text("selesai_nama"), selesaiPada: waktu("selesai_pada"),
}, (t) => [uniqueIndex("uq_umum_lepas_jalan").on(t.asetId).where(sql`${t.status} IN ('menunggu', 'disetujui')`), check("umum_lepas_isi", sql`${t.cara} IN ('jual', 'hibah', 'buang', 'hilang', 'kembali') AND btrim(${t.alasan}) <> '' AND ${t.status} IN ('menunggu', 'disetujui', 'selesai', 'ditolak', 'batal') AND (${t.status} = 'menunggu') = (${t.putusPada} IS NULL) AND (${t.status} = 'selesai') = (${t.selesaiPada} IS NOT NULL) AND (${t.status} NOT IN ('ditolak', 'batal') OR btrim(${t.putusKet}) <> '')`)]);
/** Hitung aset (Q500). Daftarnya dibekukan saat dibuka di umum_hitung_aset. */
export const umumHitung = pgTable("umum_hitung", {
    id: uuid("id").primaryKey(), judul: text("judul").notNull(), lokasi: text("lokasi").notNull().default(""), temuan: jsonb("temuan").$type<TemuanHitung[]>().notNull().default([]), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), ditutupNama: text("ditutup_nama"), ditutupPada: waktu("ditutup_pada"),
}, (t) => [check("umum_hitung_isi", sql`btrim(${t.judul}) <> '' AND jsonb_typeof(${t.temuan}) = 'array'`)]);
/** Satu aset di satu hitungan. `hasil` kosong = belum dihitung. */
export const umumHitungAset = pgTable("umum_hitung_aset", {
    hitungId: uuid("hitung_id").notNull().references(() => umumHitung.id), asetId: uuid("aset_id").notNull().references(() => umumAset.id), lokasi: text("lokasi").notNull().default(""), pegangId: uuid("pegang_id"), hasil: text("hasil").$type<HasilHitung>(), ket: text("ket").notNull().default(""), olehNama: text("oleh_nama"),
    pada: waktu("pada"),
}, (t) => [primaryKey({ columns: [t.hitungId, t.asetId] }), check("umum_hitung_aset_isi", sql`(${t.hasil} IS NULL OR ${t.hasil} IN ('ada', 'pindah', 'orang', 'seri', 'rusak', 'tiada')) AND (${t.hasil} IS NULL) = (${t.pada} IS NULL) AND (${t.hasil} IS NULL OR ${t.hasil} = 'ada' OR btrim(${t.ket}) <> '')`)]);
/** Catatan kejadian tiap aset, permintaan, pembelian, dan laporan; hanya ditambah. */
export const umumJejak = pgTable("umum_jejak", {
    id: uuid("id").primaryKey(), urut: bigserial("urut", { mode: "number" }).notNull(), refId: uuid("ref_id").notNull(), ket: text("ket").notNull(), isi: jsonb("isi"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_umum_jejak_ref").on(t.refId, t.urut)]);

// ---------------------------------------------------------------- pemasok, dokumen, ruangan, biaya rutin (0088)
/** Berkas asli dokumen dan bukti pemasok (0088); tidak pernah ditimpa. `sidik` = SHA-256 isinya, untuk mengenali berkas yang sama (Q737, Q738). `tanda` = tanda tangan bersertifikat di dalam PDF-nya (Q801, 0093), dibaca saat disimpan. */
export const dokumenBerkas = pgTable("dokumen_berkas", {
    id: uuid("id").primaryKey(), nama: text("nama").notNull(), tipe: text("tipe").notNull(), ukuran: integer("ukuran").notNull(), sidik: text("sidik").notNull(), isi: bytea("isi").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), tanda: jsonb("tanda").$type<TandaPdf>(),
}, (t) => [index("idx_dokumen_berkas_sidik").on(t.sidik), check("dokumen_berkas_isi", sql`${t.ukuran} > 0 AND ${t.sidik} ~ '^[0-9a-f]{64}$'`)]);
/** Satu pemasok (Q478, 0088). `gabungKe` = sudah digabung ke pemasok lain; riwayatnya tetap utuh. `sahNama` kosong = belum diperiksa. */
export const pemasok = pgTable("pemasok", {
    id: uuid("id").primaryKey(), kode: text("kode").notNull(), nama: text("nama").notNull(), bentuk: text("bentuk").$type<Bentuk>().notNull().default("badan"), kelompok: text("kelompok").$type<KelompokPemasok>().notNull().default("lain"), npwp: text("npwp").notNull().default(""), alamat: text("alamat").notNull().default(""),
    kontak: text("kontak").notNull().default(""), telepon: text("telepon").notNull().default(""), email: text("email").notNull().default(""), ket: text("ket").notNull().default(""), status: text("status").$type<StatusPemasok>().notNull().default("aktif"), statusKet: text("status_ket").notNull().default(""),
    syarat: jsonb("syarat").$type<string[]>().notNull().default([]), sahNama: text("sah_nama"), sahPada: waktu("sah_pada"), gabungKe: uuid("gabung_ke").references((): AnyPgColumn => pemasok.id), dibuatNama: text("dibuat_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diubahNama: text("diubah_nama").notNull(),
    diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [uniqueIndex("uq_pemasok_kode").on(t.kode), uniqueIndex("uq_pemasok_nama").on(sql`upper(${t.nama})`).where(sql`${t.gabungKe} IS NULL`), check("pemasok_isi", sql`${t.kode} ~ '^PM-[0-9]{4,}$' AND btrim(${t.nama}) <> '' AND ${t.bentuk} IN ('badan', 'orang') AND ${t.kelompok} IN ('principal', 'barang', 'jasa', 'sewa', 'ekspedisi', 'lain') AND ${t.status} IN ('aktif', 'evaluasi', 'terbatas', 'tahan', 'mati') AND (${t.status} = 'aktif' OR btrim(${t.statusKet}) <> '') AND (${t.sahNama} IS NULL) = (${t.sahPada} IS NULL) AND ${t.gabungKe} IS DISTINCT FROM ${t.id} AND jsonb_typeof(${t.syarat}) = 'array'`)]);
/** Salinan daftar pemasok Accurate. `pemasokId` ditetapkan di sini, selebihnya ditimpa tiap kali dibaca. */
export const pemasokAccurate = pgTable("pemasok_accurate", {
    id: bigint("id", { mode: "number" }).primaryKey(), no: text("no").notNull(), nama: text("nama").notNull(), kategori: text("kategori").notNull().default(""), cabang: text("cabang").notNull().default(""), npwp: text("npwp").notNull().default(""), alamat: text("alamat").notNull().default(""),
    telepon: text("telepon").notNull().default(""), hariBayar: integer("hari_bayar"), berhenti: boolean("berhenti").notNull().default(false), bank: jsonb("bank").$type<BankAccurate[]>().notNull().default([]), hilang: boolean("hilang").notNull().default(false), diubah: text("diubah").notNull().default(""),
    dibacaPada: waktu("dibaca_pada").notNull(), pemasokId: uuid("pemasok_id").notNull().references(() => pemasok.id),
}, (t) => [index("idx_pemasok_accurate").on(t.pemasokId), index("idx_pemasok_accurate_nama").on(t.nama)]);
/** Pemasok baru, rekening, dan penggabungan yang menunggu diputuskan orang lain (Q480-Q482). */
export const pemasokUsul = pgTable("pemasok_usul", {
    id: uuid("id").primaryKey(), pemasokId: uuid("pemasok_id").notNull().references(() => pemasok.id), jenis: text("jenis").$type<JenisUsul>().notNull(), isi: jsonb("isi").$type<IsiUsul>().notNull(), alasan: text("alasan").notNull(), berkasId: uuid("berkas_id").references(() => dokumenBerkas.id),
    status: text("status").$type<StatusUsul>().notNull().default("menunggu"), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), putusId: text("putus_id"), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"), putusKet: text("putus_ket").notNull().default(""),
}, (t) => [uniqueIndex("uq_pemasok_usul_jalan").on(t.pemasokId, t.jenis).where(sql`${t.status} = 'menunggu'`), check("pemasok_usul_isi", sql`${t.jenis} IN ('periksa', 'rekening', 'gabung') AND ${t.status} IN ('menunggu', 'sah', 'ditolak', 'batal') AND (${t.status} = 'menunggu') = (${t.putusPada} IS NULL) AND (${t.status} NOT IN ('ditolak', 'batal') OR btrim(${t.putusKet}) <> '') AND (${t.status} <> 'sah' OR ${t.putusId} <> ${t.olehId})`)]);
/** Rekening yang sudah disahkan. Yang diganti diberi tanggal selesai, tidak dihapus. */
export const pemasokRekening = pgTable("pemasok_rekening", {
    id: uuid("id").primaryKey(), pemasokId: uuid("pemasok_id").notNull().references(() => pemasok.id), bank: text("bank").notNull(), nomor: text("nomor").notNull(), atasNama: text("atas_nama").notNull(), mulai: date("mulai").notNull(), selesai: date("selesai"), usulId: uuid("usul_id").notNull().references(() => pemasokUsul.id),
}, (t) => [index("idx_pemasok_rekening").on(t.pemasokId), check("pemasok_rekening_isi", sql`btrim(${t.bank}) <> '' AND ${t.nomor} ~ '^[0-9]{5,30}$' AND btrim(${t.atasNama}) <> '' AND (${t.selesai} IS NULL OR ${t.selesai} >= ${t.mulai})`)]);
/** Satu baris = satu versi (Q736-Q742). `rangkai` sama untuk semua versi dokumen yang sama. `sampai` kosong pada jenis bermasa = dinyatakan tanpa batas. */
export const dokumen = pgTable("dokumen", {
    id: uuid("id").primaryKey(), rangkai: uuid("rangkai").notNull(), versi: integer("versi").notNull().default(1), nomor: text("nomor").notNull(), jenis: text("jenis").$type<JenisDokumen>().notNull(), judul: text("judul").notNull(), nomorAsli: text("nomor_asli").notNull().default(""), dari: text("dari").notNull().default(""),
    untuk: text("untuk").notNull().default(""), tanggal: date("tanggal").notNull(), mulai: date("mulai"), sampai: date("sampai"), tanpaBatas: boolean("tanpa_batas").notNull().default(false), bagian: text("bagian").notNull().default(""), picId: uuid("pic_id"), rahasia: boolean("rahasia").notNull().default(false), nilai: uang("nilai"),
    ringkas: jsonb("ringkas").$type<Ringkas>().notNull().default({}), evaluasi: date("evaluasi"), ket: text("ket").notNull().default(""), pemasokId: uuid("pemasok_id").references(() => pemasok.id), asetId: uuid("aset_id").references(() => umumAset.id),
    simpanDi: text("simpan_di").notNull().default(""), pinjamId: uuid("pinjam_id"), pinjamPada: waktu("pinjam_pada"), pinjamKet: text("pinjam_ket").notNull().default(""), berkasId: uuid("berkas_id").references(() => dokumenBerkas.id),
    status: text("status").$type<DokumenKantor>().notNull().default("diterima"), statusKet: text("status_ket").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
    putusId: text("putus_id"), putusNama: text("putus_nama"), putusPada: waktu("putus_pada"),
}, (t) => [uniqueIndex("uq_dokumen_versi").on(t.rangkai, t.versi), uniqueIndex("uq_dokumen_berlaku").on(t.rangkai).where(sql`${t.status} = 'berlaku'`), uniqueIndex("uq_dokumen_tunggu").on(t.rangkai).where(sql`${t.status} = 'diterima'`), index("idx_dokumen_sampai").on(t.sampai).where(sql`${t.status} = 'berlaku'`), check("dokumen_isi", sql`${t.nomor} ~ '^DK-[0-9]{4}-[0-9]{3,}$' AND ${t.versi} > 0 AND btrim(${t.judul}) <> '' AND ${t.jenis} IN ('kontrak', 'izin', 'kendaraan', 'asuransi', 'langganan', 'masuk', 'keluar', 'kebijakan', 'lain') AND (${t.sampai} IS NULL OR ${t.mulai} IS NULL OR ${t.sampai} >= ${t.mulai}) AND NOT (${t.tanpaBatas} AND ${t.sampai} IS NOT NULL) AND (${t.nilai} IS NULL OR ${t.nilai} >= 0) AND ${t.status} IN ('diterima', 'berlaku', 'diganti', 'berakhir', 'ditolak', 'batal') AND (${t.status} NOT IN ('ditolak', 'batal', 'berakhir') OR btrim(${t.statusKet}) <> '') AND (${t.pinjamId} IS NULL) = (${t.pinjamPada} IS NULL) AND jsonb_typeof(${t.ringkas}) = 'object'`)]);
/** Satu tautan dokumen untuk satu pihak luar (Q743, 0093). Kuncinya dan kode bukanya tidak disimpan, hanya sidiknya. */
export const dokumenTautan = pgTable("dokumen_tautan", {
    id: uuid("id").primaryKey(), dokumenId: uuid("dokumen_id").notNull().references(() => dokumen.id), sidik: text("sidik").notNull(), kodeSidik: text("kode_sidik").notNull(), penerima: text("penerima").notNull(), kontak: text("kontak").notNull().default(""),
    unduh: boolean("unduh").notNull().default(false), minta: boolean("minta").notNull().default(false), sampai: waktu("sampai").notNull(), halaman: integer("halaman").notNull().default(0), salah: integer("salah").notNull().default(0),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), cabutNama: text("cabut_nama"), cabutPada: waktu("cabut_pada"), cabutKet: text("cabut_ket").notNull().default(""),
}, (t) => [uniqueIndex("uq_dokumen_tautan_sidik").on(t.sidik), index("idx_dokumen_tautan_dokumen").on(t.dokumenId), check("dokumen_tautan_isi", sql`${t.sidik} ~ '^[0-9a-f]{64}$' AND ${t.kodeSidik} ~ '^[0-9a-f]{64}$' AND btrim(${t.penerima}) <> '' AND ${t.sampai} > ${t.pada} AND ${t.sampai} <= ${t.pada} + interval '31 days' AND ${t.halaman} >= 0 AND ${t.salah} >= 0 AND (${t.cabutPada} IS NULL) = (${t.cabutNama} IS NULL) AND (${t.cabutPada} IS NULL OR btrim(${t.cabutKet}) <> '')`)]);
/** Gambar halaman bertanda nama penerima. Turunan dari berkasnya, jadi dibuang saat tautannya ditutup. */
export const dokumenTautanHalaman = pgTable("dokumen_tautan_halaman", { tautanId: uuid("tautan_id").notNull().references(() => dokumenTautan.id), urut: integer("urut").notNull(), isi: bytea("isi").notNull() }, (t) => [primaryKey({ name: "dokumen_tautan_halaman_pk", columns: [t.tautanId, t.urut] })]);
/** Setiap pembukaan, unduhan, kode salah, dan persetujuan lewat tautan; hanya bisa ditambah. */
export const dokumenTautanCatat = pgTable("dokumen_tautan_catat", {
    id: uuid("id").primaryKey(), tautanId: uuid("tautan_id").notNull().references(() => dokumenTautan.id), jenis: text("jenis").$type<"buka" | "unduh" | "salah" | "setuju">().notNull(), alamat: text("alamat").notNull().default(""), perangkat: text("perangkat").notNull().default(""), pada: waktu("pada").notNull(),
}, (t) => [index("idx_dokumen_tautan_catat").on(t.tautanId, t.pada), check("dokumen_tautan_catat_isi", sql`${t.jenis} IN ('buka', 'unduh', 'salah', 'setuju')`)]);
/** Satu orang menyetujui satu berkas (Q801): lewat akunnya dengan sandi, atau lewat tautan. `sidik` = sidik berkas yang disetujui. */
export const dokumenSetuju = pgTable("dokumen_setuju", {
    id: uuid("id").primaryKey(), dokumenId: uuid("dokumen_id").notNull().references(() => dokumen.id), sidik: text("sidik").notNull(), userId: text("user_id"), tautanId: uuid("tautan_id").references(() => dokumenTautan.id), nama: text("nama").notNull(), jabatan: text("jabatan").notNull().default(""), pernyataan: text("pernyataan").notNull(),
    alamat: text("alamat").notNull().default(""), perangkat: text("perangkat").notNull().default(""), pada: waktu("pada").notNull(),
}, (t) => [uniqueIndex("uq_dokumen_setuju_akun").on(t.dokumenId, t.userId).where(sql`${t.userId} IS NOT NULL`), uniqueIndex("uq_dokumen_setuju_tautan").on(t.tautanId).where(sql`${t.tautanId} IS NOT NULL`), check("dokumen_setuju_isi", sql`num_nonnulls(${t.userId}, ${t.tautanId}) = 1 AND ${t.sidik} ~ '^[0-9a-f]{64}$' AND btrim(${t.nama}) <> '' AND btrim(${t.pernyataan}) <> ''`)]);
/** Ruangan kantor dan gudang (Q536). */
export const umumRuang = pgTable("umum_ruang", {
    id: uuid("id").primaryKey(), nama: text("nama").notNull(), kapasitas: integer("kapasitas"), picId: uuid("pic_id"), bisaDipesan: boolean("bisa_dipesan").notNull().default(false), ket: text("ket").notNull().default(""), aktif: boolean("aktif").notNull().default(true),
    diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [uniqueIndex("uq_umum_ruang_nama").on(sql`upper(${t.nama})`).where(sql`${t.aktif}`), check("umum_ruang_isi", sql`btrim(${t.nama}) <> '' AND (${t.kapasitas} IS NULL OR ${t.kapasitas} > 0)`)]);
/** Pemesanan ruangan atau barang bersama (Q537); bentrok diperiksa di bawah kunci tulis. */
export const umumPesan = pgTable("umum_pesan", {
    id: uuid("id").primaryKey(), ruangId: uuid("ruang_id").references(() => umumRuang.id), asetId: uuid("aset_id").references(() => umumAset.id), mulai: waktu("mulai").notNull(), selesai: waktu("selesai").notNull(), keperluan: text("keperluan").notNull(), karyawanId: uuid("karyawan_id").notNull(),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), status: text("status").$type<StatusPesan>().notNull().default("dipesan"), tutupKet: text("tutup_ket").notNull().default(""), tutupNama: text("tutup_nama"), tutupPada: waktu("tutup_pada"),
}, (t) => [index("idx_umum_pesan_ruang").on(t.ruangId, t.mulai).where(sql`${t.status} = 'dipesan'`), index("idx_umum_pesan_aset").on(t.asetId, t.mulai).where(sql`${t.status} = 'dipesan'`), check("umum_pesan_isi", sql`num_nonnulls(${t.ruangId}, ${t.asetId}) = 1 AND ${t.selesai} > ${t.mulai} AND btrim(${t.keperluan}) <> '' AND ${t.status} IN ('dipesan', 'batal', 'kembali') AND (${t.status} = 'dipesan') = (${t.tutupPada} IS NULL)`)]);
/** Pemeriksaan berkala fasilitas (Q543). */
export const umumCek = pgTable("umum_cek", {
    id: uuid("id").primaryKey(), nama: text("nama").notNull(), lokasi: text("lokasi").notNull(), butir: jsonb("butir").$type<ButirTempat[]>().notNull(), tiap: integer("tiap").notNull(), mulai: date("mulai").notNull(), picId: uuid("pic_id"), aktif: boolean("aktif").notNull().default(true),
    diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [check("umum_cek_isi_sah", sql`btrim(${t.nama}) <> '' AND btrim(${t.lokasi}) <> '' AND jsonb_typeof(${t.butir}) = 'array' AND jsonb_array_length(${t.butir}) BETWEEN 1 AND 40 AND ${t.tiap} BETWEEN 1 AND 365`)]);
/** Hasil tiap pemeriksaan; hanya ditambah. */
export const umumCekIsi = pgTable("umum_cek_isi", {
    id: uuid("id").primaryKey(), cekId: uuid("cek_id").notNull().references(() => umumCek.id), tanggal: date("tanggal").notNull(), hasil: jsonb("hasil").$type<HasilButir[]>().notNull(), fotoId: uuid("foto_id").references(() => umumBerkas.id), rusakId: uuid("rusak_id").references(() => umumRusak.id),
    ket: text("ket").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [index("idx_umum_cek_isi").on(t.cekId, t.tanggal), check("umum_cek_isi_hasil", sql`jsonb_typeof(${t.hasil}) = 'array'`)]);
/** Biaya rutin (Q538). Nilainya dibaca dari jurnal Accurate menurut `akun` dan `kata`. */
export const umumRutin = pgTable("umum_rutin", {
    id: uuid("id").primaryKey(), nama: text("nama").notNull(), kelompok: text("kelompok").$type<KelompokRutin>().notNull(), pemasokId: uuid("pemasok_id").references(() => pemasok.id), dokumenId: uuid("dokumen_id").references(() => dokumen.id), tiap: integer("tiap").notNull().default(1), tanggal: integer("tanggal").notNull(),
    mulai: date("mulai").notNull(), sampai: date("sampai"), perkiraan: uang("perkiraan"), akun: text("akun").notNull().default(""), kata: text("kata").notNull().default(""), satuan: text("satuan").notNull().default(""), picId: uuid("pic_id"), ket: text("ket").notNull().default(""),
    aktif: boolean("aktif").notNull().default(true), diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [check("umum_rutin_sah", sql`btrim(${t.nama}) <> '' AND ${t.kelompok} IN ('listrik', 'komunikasi', 'fasilitas', 'sewa', 'langganan', 'perawatan', 'administrasi') AND ${t.tiap} IN (1, 2, 3, 6, 12) AND ${t.tanggal} BETWEEN 1 AND 31 AND (${t.sampai} IS NULL OR ${t.sampai} >= ${t.mulai}) AND (${t.perkiraan} IS NULL OR ${t.perkiraan} > 0) AND (${t.kata} = '' OR ${t.akun} <> '')`)]);
/** Pemakaian, dan nilai yang belum ada di jurnal Accurate. */
export const umumRutinIsi = pgTable("umum_rutin_isi", {
    id: uuid("id").primaryKey(), rutinId: uuid("rutin_id").notNull().references(() => umumRutin.id), bulan: text("bulan").notNull(), nilai: uang("nilai"), pakai: uang("pakai"), bukti: text("bukti").notNull().default(""), fotoId: uuid("foto_id").references(() => umumBerkas.id), ket: text("ket").notNull().default(""),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(),
}, (t) => [uniqueIndex("uq_umum_rutin_isi").on(t.rutinId, t.bulan), check("umum_rutin_isi_sah", sql`${t.bulan} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND num_nonnulls(${t.nilai}, ${t.pakai}) > 0 AND (${t.nilai} IS NULL OR ${t.nilai} > 0) AND (${t.pakai} IS NULL OR ${t.pakai} >= 0) AND (${t.nilai} IS NULL OR btrim(${t.bukti}) <> '')`)]);

// ---------------------------------------------------------------- persetujuan dan rapat (0089)
/** Pengganti yang memutuskan selama pejabatnya berhalangan (Q799, 0089). Hanya berlaku di Pusat Persetujuan; izin yang diwakili dihitung ulang tiap kali dipakai. */
export const persetujuanWakil = pgTable("persetujuan_wakil", {
    id: uuid("id").primaryKey(), dariId: text("dari_id").notNull(), dariNama: text("dari_nama").notNull(), keId: text("ke_id").notNull(), keNama: text("ke_nama").notNull(), jenis: jsonb("jenis").$type<JenisSetuju[]>().notNull(), batas: uang("batas"), mulai: date("mulai").notNull(), sampai: date("sampai").notNull(),
    alasan: text("alasan").notNull(), pada: waktu("pada").notNull(), cabutNama: text("cabut_nama"), cabutPada: waktu("cabut_pada"),
}, (t) => [index("idx_persetujuan_wakil_ke").on(t.keId, t.sampai), index("idx_persetujuan_wakil_dari").on(t.dariId, t.sampai), check("persetujuan_wakil_sah", sql`${t.dariId} <> ${t.keId} AND jsonb_typeof(${t.jenis}) = 'array' AND jsonb_array_length(${t.jenis}) > 0 AND (${t.batas} IS NULL OR ${t.batas} > 0) AND ${t.sampai} >= ${t.mulai} AND ${t.sampai} - ${t.mulai} <= 29 AND btrim(${t.alasan}) <> '' AND (${t.cabutNama} IS NULL) = (${t.cabutPada} IS NULL)`)]);
/** Bukti keputusan (Q802): `isi` = yang dilihat pemutusnya, `sidik` = SHA-256 isi itu. Ditulis sebelum dijalankan; `hasil` diisi sesudahnya, jadi `mulai` yang tertinggal berarti belum pasti. */
export const persetujuanPutus = pgTable("persetujuan_putus", {
    id: uuid("id").primaryKey(), jenis: text("jenis").$type<JenisSetuju>().notNull(), objekId: text("objek_id").notNull(), judul: text("judul").notNull(), nilai: uang("nilai"), isi: jsonb("isi").$type<IsiBaris>().notNull(), sidik: text("sidik").notNull(), putusan: text("putusan").$type<"setuju" | "tolak">().notNull(),
    alasan: text("alasan").notNull().default(""), izin: text("izin").notNull(), jabatan: text("jabatan").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), wakilId: uuid("wakil_id").references(() => persetujuanWakil.id), wakilDariId: text("wakil_dari_id"),
    wakilDariNama: text("wakil_dari_nama"), pada: waktu("pada").notNull(), hasil: text("hasil").$type<"mulai" | "selesai" | "gagal">().notNull().default("mulai"), pesan: text("pesan").notNull().default(""),
}, (t) => [index("idx_persetujuan_putus_oleh").on(t.olehId, t.pada), index("idx_persetujuan_putus_objek").on(t.jenis, t.objekId), check("persetujuan_putus_sah", sql`${t.putusan} IN ('setuju', 'tolak') AND (${t.putusan} = 'setuju' OR btrim(${t.alasan}) <> '') AND ${t.hasil} IN ('mulai', 'selesai', 'gagal') AND ${t.sidik} ~ '^[0-9a-f]{64}$' AND (${t.wakilId} IS NULL) = (${t.wakilDariId} IS NULL) AND (${t.wakilDariId} IS NULL OR ${t.wakilDariId} <> ${t.olehId})`)]);
/** Penjelasan yang diminta penyetuju ke pengajunya sebelum memutuskan (Q756, Q796). */
export const persetujuanTanya = pgTable("persetujuan_tanya", {
    id: uuid("id").primaryKey(), jenis: text("jenis").$type<JenisSetuju>().notNull(), objekId: text("objek_id").notNull(), judul: text("judul").notNull(), isi: text("isi").notNull(), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), kepadaId: text("kepada_id").notNull(),
    kepadaNama: text("kepada_nama").notNull(), jawab: text("jawab").notNull().default(""), jawabPada: waktu("jawab_pada"),
}, (t) => [index("idx_persetujuan_tanya_objek").on(t.jenis, t.objekId), index("idx_persetujuan_tanya_kepada").on(t.kepadaId, t.jawabPada), check("persetujuan_tanya_sah", sql`btrim(${t.isi}) <> '' AND ${t.olehId} <> ${t.kepadaId} AND (btrim(${t.jawab}) = '') = (${t.jawabPada} IS NULL)`)]);
/** Jadwal, agenda, dan notulen satu rapat (Q764-Q769). Sesudah terbit isinya tidak berubah; ralat dicatat di umum_jejak. */
export const rapat = pgTable("rapat", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull(), jenis: text("jenis").$type<JenisRapat>().notNull(), judul: text("judul").notNull(), principal: text("principal").notNull().default(""), mulai: waktu("mulai").notNull(), menit: integer("menit").notNull(), tempat: text("tempat").notNull().default(""),
    pesanId: uuid("pesan_id").references(() => umumPesan.id), ketuaId: text("ketua_id").notNull(), ketuaNama: text("ketua_nama").notNull(), notulisId: text("notulis_id").notNull(), notulisNama: text("notulis_nama").notNull(), peserta: jsonb("peserta").$type<Peserta[]>().notNull().default([]),
    tamu: text("tamu").notNull().default(""), agenda: jsonb("agenda").$type<Agenda[]>().notNull().default([]), notulen: jsonb("notulen").$type<Partial<Notulen>>().notNull().default({}), status: text("status").$type<StatusRapat>().notNull().default("jadwal"), statusKet: text("status_ket").notNull().default(""),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(), terbitNama: text("terbit_nama"), terbitPada: waktu("terbit_pada"),
}, (t) => [uniqueIndex("uq_rapat_nomor").on(t.nomor), index("idx_rapat_mulai").on(t.mulai), check("rapat_sah", sql`${t.nomor} ~ '^RP-[0-9]{4}-[0-9]{3,}$' AND ${t.jenis} IN ('harian', 'mingguan', 'bulanan', 'principal', 'sales', 'direksi', 'masalah') AND btrim(${t.judul}) <> '' AND ${t.menit} BETWEEN 5 AND 720 AND jsonb_typeof(${t.peserta}) = 'array' AND jsonb_typeof(${t.agenda}) = 'array' AND jsonb_typeof(${t.notulen}) = 'object' AND ${t.status} IN ('jadwal', 'terbit', 'batal') AND (${t.status} = 'terbit') = (${t.terbitPada} IS NOT NULL) AND (${t.status} <> 'batal' OR btrim(${t.statusKet}) <> '')`)]);
/** Keputusan rapat yang sudah diterbitkan, sekaligus tugas penanggung jawabnya (Q770-Q773). */
export const rapatKeputusan = pgTable("rapat_keputusan", {
    id: uuid("id").primaryKey(), rapatId: uuid("rapat_id").notNull().references(() => rapat.id), urut: integer("urut").notNull(), isi: text("isi").notNull(), picId: text("pic_id").notNull(), picNama: text("pic_nama").notNull(), batas: date("batas").notNull(), ukuran: text("ukuran").notNull().default(""),
    dukungan: text("dukungan").notNull().default(""), evaluasi: date("evaluasi"), status: text("status").$type<StatusKeputusanRapat>().notNull().default("jalan"), hasil: text("hasil").notNull().default(""), laporPada: waktu("lapor_pada"), periksaId: text("periksa_id"), periksaNama: text("periksa_nama"),
    periksaPada: waktu("periksa_pada"), periksaKet: text("periksa_ket").notNull().default(""), dampak: text("dampak").notNull().default(""), dampakNama: text("dampak_nama"), dampakPada: waktu("dampak_pada"),
}, (t) => [uniqueIndex("uq_rapat_keputusan").on(t.rapatId, t.urut), index("idx_rapat_keputusan_pic").on(t.picId, t.status), check("rapat_keputusan_sah", sql`btrim(${t.isi}) <> '' AND ${t.status} IN ('jalan', 'lapor', 'selesai', 'batal') AND (${t.status} <> 'lapor' OR btrim(${t.hasil}) <> '') AND (${t.status} NOT IN ('selesai', 'batal') OR ${t.periksaPada} IS NOT NULL) AND (${t.status} <> 'batal' OR btrim(${t.periksaKet}) <> '') AND (${t.dampak} = '') = (${t.dampakPada} IS NULL)`)]);

// ---------------------------------------------------------------- pekerjaan otomatis dan usulan perbaikan (0090)
/** Hasil tiap pekerjaan otomatis per tanggal WITA (Q843, 0090). Ditulis pekerjaannya sendiri lewat lib/otomatis/catat; `sebab` = kegagalan terakhir. */
export const otomatisHari = pgTable("otomatis_hari", {
    kode: text("kode").notNull(), tanggal: date("tanggal").notNull(), berhasil: integer("berhasil").notNull().default(0), gagal: integer("gagal").notNull().default(0), dijeda: integer("dijeda").notNull().default(0), berhasilPada: waktu("berhasil_pada"), gagalPada: waktu("gagal_pada"), dijedaPada: waktu("dijeda_pada"),
    mati: boolean("mati").notNull().default(false), sebab: text("sebab").notNull().default(""), lamaMs: integer("lama_ms").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.kode, t.tanggal] }), check("otomatis_hari_sah", sql`${t.berhasil} >= 0 AND ${t.gagal} >= 0 AND ${t.dijeda} >= 0 AND ${t.lamaMs} >= 0 AND length(${t.sebab}) <= 300`)]);
/** Pemilik, penanggung jawab, dan jeda satu pekerjaan otomatis (Q837, Q842). */
export const otomatisAtur = pgTable("otomatis_atur", {
    kode: text("kode").primaryKey(), pemilikId: text("pemilik_id"), pemilikNama: text("pemilik_nama"), picId: text("pic_id"), picNama: text("pic_nama"), jedaSejak: waktu("jeda_sejak"), jedaSampai: date("jeda_sampai"), jedaAlasan: text("jeda_alasan").notNull().default(""), jedaNama: text("jeda_nama"),
    diubahNama: text("diubah_nama").notNull(), diubahPada: waktu("diubah_pada").notNull(),
}, (t) => [check("otomatis_atur_sah", sql`(${t.pemilikId} IS NULL) = (${t.pemilikNama} IS NULL) AND (${t.picId} IS NULL) = (${t.picNama} IS NULL) AND (${t.jedaSejak} IS NULL) = (${t.jedaSampai} IS NULL) AND (${t.jedaSejak} IS NULL) = (${t.jedaNama} IS NULL) AND (${t.jedaSejak} IS NULL) = (${t.jedaAlasan} = '')`)]);
/** Usulan perbaikan dan hasilnya (Q854-Q863). Yang digabung menunjuk `gabungKe`, tulisan aslinya tetap. `ukur` = ukuran sebelum dan sesudah. Riwayatnya di kontrol_audit_log. */
export const perbaikan = pgTable("perbaikan", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull(), menu: text("menu").notNull(), judul: text("judul").notNull(), masalah: text("masalah").notNull(), usulan: text("usulan").notNull().default(""), kali: integer("kali").notNull(), per: text("per").$type<Per>().notNull(),
    menit: numeric("menit", { precision: 6, scale: 1, mode: "number" }).notNull(), pengusulId: text("pengusul_id").notNull(), pengusulNama: text("pengusul_nama").notNull(), diajukanPada: waktu("diajukan_pada").notNull(), status: text("status").$type<StatusPerbaikan>().notNull().default("usul"),
    gabungKe: uuid("gabung_ke").references((): AnyPgColumn => perbaikan.id), picId: text("pic_id"), picNama: text("pic_nama"), batas: date("batas"), jawaban: text("jawaban").notNull().default(""), diputusNama: text("diputus_nama"), diputusPada: waktu("diputus_pada"), terapKet: text("terap_ket").notNull().default(""),
    diterapkanPada: waktu("diterapkan_pada"), widget: jsonb("widget").$type<Widget>().notNull().default({}), ukur: jsonb("ukur").$type<Ukur>(), hasil: text("hasil").$type<HasilPerbaikan>(), hasilKet: text("hasil_ket").notNull().default(""), hematUang: uang("hemat_uang"), hematDasar: text("hemat_dasar").notNull().default(""),
    dinilaiNama: text("dinilai_nama"), dinilaiPada: waktu("dinilai_pada"), versi: integer("versi").notNull().default(1),
}, (t) => [uniqueIndex("uq_perbaikan_nomor").on(t.nomor), index("idx_perbaikan_status").on(t.status, t.diajukanPada), index("idx_perbaikan_pengusul").on(t.pengusulId), index("idx_perbaikan_gabung").on(t.gabungKe).where(sql`${t.gabungKe} IS NOT NULL`), check("perbaikan_sah", sql` btrim(${t.judul}) <> '' AND btrim(${t.masalah}) <> '' AND ${t.kali} > 0 AND ${t.menit} > 0 AND ${t.per} IN ('hari', 'minggu', 'bulan') AND ${t.status} IN ('usul', 'jalan', 'terap', 'selesai', 'tolak', 'gabung', 'batal') AND (${t.status} IN ('usul', 'batal') OR (btrim(${t.jawaban}) <> '' AND ${t.diputusPada} IS NOT NULL)) AND (${t.status} = 'gabung') = (${t.gabungKe} IS NOT NULL) AND ${t.gabungKe} IS DISTINCT FROM ${t.id} AND (${t.status} NOT IN ('jalan', 'terap', 'selesai') OR (${t.picId} IS NOT NULL AND ${t.picNama} IS NOT NULL AND ${t.batas} IS NOT NULL AND ${t.ukur} IS NOT NULL)) AND (${t.status} NOT IN ('terap', 'selesai') OR ${t.diterapkanPada} IS NOT NULL) AND (${t.status} = 'selesai') = (${t.hasil} IS NOT NULL) AND (${t.hasil} IS NULL OR (${t.hasil} IN ('terbukti', 'ulang', 'kurang') AND btrim(${t.hasilKet}) <> '' AND ${t.dinilaiPada} IS NOT NULL)) AND (${t.hematUang} IS NULL OR (${t.hematUang} > 0 AND btrim(${t.hematDasar}) <> ''))`)]);

// ---------------------------------------------------------------- pusat aturan (0091)
/** Aturan yang disusun sendiri (Q824-Q833, 0091): satu baris tiap versi, `kode` mengikat versinya. `coba` = percobaan terakhir terhadap data nyata, `jalan` = pemeriksaan terakhir sesudah berlaku. Riwayatnya di kontrol_audit_log. */
export const aturan = pgTable("aturan", {
    id: uuid("id").primaryKey(), kode: uuid("kode").notNull(), ke: integer("ke").notNull(), nomor: text("nomor").notNull(), nama: text("nama").notNull(), kelompok: text("kelompok").$type<Kelompok>().notNull(), objek: text("objek").$type<Objek>().notNull(), syarat: jsonb("syarat").$type<Syarat[]>().notNull(),
    tindakan: text("tindakan").$type<Tindakan>().notNull(), pesan: text("pesan").notNull(), sumberJenis: text("sumber_jenis").$type<JenisAsal>().notNull(), sumberKet: text("sumber_ket").notNull(), pemilikId: text("pemilik_id").notNull(), pemilikNama: text("pemilik_nama").notNull(), penerimaId: text("penerima_id"),
    penerimaNama: text("penerima_nama"), mulai: date("mulai").notNull(), sampai: date("sampai"), potongId: uuid("potong_id"), sampaiSemula: date("sampai_semula"), contoh: jsonb("contoh").$type<Contoh[]>().notNull().default([]), bolehKecuali: boolean("boleh_kecuali").notNull().default(false),
    bolehGanti: boolean("boleh_ganti").notNull().default(false), ganti: uuid("ganti"), ubahKet: text("ubah_ket").notNull().default(""), coba: jsonb("coba").$type<Percobaan>(), status: text("status").$type<StatusAturan>().notNull().default("draf"), catatan: text("catatan").notNull().default(""), olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diajukanPada: waktu("diajukan_pada"), diputusId: text("diputus_id"), diputusNama: text("diputus_nama"), diputusPada: waktu("diputus_pada"), hentiNama: text("henti_nama"), hentiKet: text("henti_ket").notNull().default(""),
    hentiPada: waktu("henti_pada"), jalan: jsonb("jalan").$type<HasilJalan>(), versi: integer("versi").notNull().default(1),
}, (t) => [uniqueIndex("uq_aturan_versi").on(t.kode, t.ke), uniqueIndex("uq_aturan_nomor").on(t.nomor, t.ke), uniqueIndex("uq_aturan_rancangan").on(t.kode).where(sql`${t.status} IN ('draf', 'ajukan')`), index("idx_aturan_status").on(t.status, t.mulai), check("aturan_sah", sql` ${t.ke} > 0 AND btrim(${t.nama}) <> '' AND btrim(${t.pesan}) <> '' AND btrim(${t.sumberKet}) <> '' AND jsonb_typeof(${t.syarat}) = 'array' AND jsonb_array_length(${t.syarat}) > 0 AND jsonb_typeof(${t.contoh}) = 'array' AND ${t.objek} IN ('toko', 'nota', 'barang', 'utang') AND ${t.tindakan} IN ('info', 'saran', 'ingat', 'tugas') AND ${t.sumberJenis} IN ('surat', 'sop', 'keputusan', 'kontrak', 'tertulis', 'kebijakan') AND (${t.tindakan} = 'tugas') = (${t.penerimaId} IS NOT NULL) AND (${t.penerimaId} IS NULL) = (${t.penerimaNama} IS NULL) AND (${t.sampai} IS NULL OR ${t.sampai} >= ${t.mulai}) AND ${t.ganti} IS DISTINCT FROM ${t.kode} AND ${t.status} IN ('draf', 'ajukan', 'sah', 'henti', 'batal') AND (${t.status} NOT IN ('ajukan', 'sah') OR (${t.coba} IS NOT NULL AND ${t.diajukanPada} IS NOT NULL)) AND (${t.status} <> 'sah' OR (${t.diputusPada} IS NOT NULL AND ${t.diputusId} <> ${t.olehId})) AND (${t.status} = 'henti') = (${t.hentiPada} IS NOT NULL) AND (${t.status} = 'henti') = (btrim(${t.hentiKet}) <> '')`)]);
/** Pengecualian satu catatan dari satu aturan, beralasan dan bertanggal akhir (Q832). */
export const aturanKecuali = pgTable("aturan_kecuali", {
    id: uuid("id").primaryKey(), kode: uuid("kode").notNull(), kunci: text("kunci").notNull(), nama: text("nama").notNull(), alasan: text("alasan").notNull(), bukti: text("bukti").notNull(), mulai: date("mulai").notNull(), sampai: date("sampai").notNull(), status: text("status").$type<StatusKecuali>().notNull().default("usul"),
    olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), diputusId: text("diputus_id"), diputusNama: text("diputus_nama"), diputusPada: waktu("diputus_pada"), catatan: text("catatan").notNull().default(""), versi: integer("versi").notNull().default(1),
}, (t) => [uniqueIndex("uq_aturan_kecuali_usul").on(t.kode, t.kunci).where(sql`${t.status} = 'usul'`), index("idx_aturan_kecuali_kode").on(t.kode, t.status), check("aturan_kecuali_sah", sql` btrim(${t.kunci}) <> '' AND btrim(${t.alasan}) <> '' AND btrim(${t.bukti}) <> '' AND ${t.sampai} >= ${t.mulai} AND ${t.status} IN ('usul', 'sah', 'tolak', 'cabut') AND (${t.status} IN ('usul', 'cabut') OR ${t.diputusPada} IS NOT NULL) AND (${t.status} <> 'sah' OR ${t.diputusId} <> ${t.olehId})`)]);
/** Catatan yang sedang kena aturan. Yang sudah tidak kena diberi `hilangPada` dan dipakai lagi bila kena lagi. */
export const aturanKena = pgTable("aturan_kena", {
    kode: uuid("kode").notNull(), kunci: text("kunci").notNull(), aturanId: uuid("aturan_id").notNull().references(() => aturan.id), objek: text("objek").$type<Objek>().notNull(), nama: text("nama").notNull(), isi: jsonb("isi").$type<IsiCatatan>().notNull(), sejak: waktu("sejak").notNull(), hilangPada: waktu("hilang_pada"),
    ditanganiId: text("ditangani_id"), ditanganiNama: text("ditangani_nama"), ditanganiKet: text("ditangani_ket").notNull().default(""), ditanganiPada: waktu("ditangani_pada"),
}, (t) => [primaryKey({ columns: [t.kode, t.kunci] }), index("idx_aturan_kena_catatan").on(t.objek, t.kunci).where(sql`${t.hilangPada} IS NULL`), index("idx_aturan_kena_versi").on(t.aturanId), check("aturan_kena_sah", sql`(${t.ditanganiPada} IS NULL) = (${t.ditanganiId} IS NULL) AND (${t.ditanganiPada} IS NULL) = (btrim(${t.ditanganiKet}) = '')`)]);

// ---------------------------------------------------------------- alur kerja (0092)
/** Alur kerja yang disusun sendiri (Q814-Q823, 0092): satu baris tiap versi, `kode` mengikat versinya. Langkah pertama = tempat mulai. Riwayatnya di kontrol_audit_log. */
export const alur = pgTable("alur", {
    id: uuid("id").primaryKey(), kode: uuid("kode").notNull(), ke: integer("ke").notNull(), nomor: text("nomor").notNull(), nama: text("nama").notNull(), tujuan: text("tujuan").notNull(), langkah: jsonb("langkah").$type<LangkahAlur[]>().notNull(), pemulai: jsonb("pemulai").$type<PemulaiAlur>().notNull(),
    pemilikId: text("pemilik_id").notNull(), pemilikNama: text("pemilik_nama").notNull(), mulai: date("mulai").notNull(), sampai: date("sampai"), potongId: uuid("potong_id"), sampaiSemula: date("sampai_semula"), ubahKet: text("ubah_ket").notNull().default(""), coba: jsonb("coba").$type<PercobaanAlur>(),
    status: text("status").$type<StatusAturan>().notNull().default("draf"), catatan: text("catatan").notNull().default(""), olehId: text("oleh_id").notNull(), olehNama: text("oleh_nama").notNull(), dibuatPada: waktu("dibuat_pada").notNull(), diajukanPada: waktu("diajukan_pada"), diputusId: text("diputus_id"),
    diputusNama: text("diputus_nama"), diputusPada: waktu("diputus_pada"), hentiNama: text("henti_nama"), hentiKet: text("henti_ket").notNull().default(""), hentiPada: waktu("henti_pada"), versi: integer("versi").notNull().default(1),
}, (t) => [uniqueIndex("uq_alur_versi").on(t.kode, t.ke), uniqueIndex("uq_alur_nomor").on(t.nomor, t.ke), uniqueIndex("uq_alur_rancangan").on(t.kode).where(sql`${t.status} IN ('draf', 'ajukan')`), index("idx_alur_status").on(t.status, t.mulai), check("alur_sah", sql` ${t.ke} > 0 AND btrim(${t.nama}) <> '' AND btrim(${t.tujuan}) <> '' AND jsonb_typeof(${t.langkah}) = 'array' AND jsonb_array_length(${t.langkah}) > 0 AND jsonb_typeof(${t.pemulai}) = 'object' AND (${t.sampai} IS NULL OR ${t.sampai} >= ${t.mulai}) AND ${t.status} IN ('draf', 'ajukan', 'sah', 'henti', 'batal') AND (${t.status} NOT IN ('ajukan', 'sah') OR (${t.coba} IS NOT NULL AND ${t.diajukanPada} IS NOT NULL)) AND (${t.status} <> 'sah' OR (${t.diputusPada} IS NOT NULL AND ${t.diputusId} <> ${t.olehId})) AND (${t.status} = 'henti') = (${t.hentiPada} IS NOT NULL) AND (${t.status} = 'henti') = (btrim(${t.hentiKet}) <> '')`)]);
/** Langkah yang dipakai berulang (Q821). Alur menyalin isinya; mengubahnya tidak mengubah alur yang sudah ada. */
export const alurBersama = pgTable("alur_bersama", {
    id: uuid("id").primaryKey(), nama: text("nama").notNull(), tugas: text("tugas").notNull(), petugas: jsonb("petugas").$type<PetugasAlur>().notNull(), jam: integer("jam").notNull(), hasil: jsonb("hasil").$type<string[]>().notNull(), aktif: boolean("aktif").notNull().default(true), olehId: text("oleh_id").notNull(),
    olehNama: text("oleh_nama").notNull(), pada: waktu("pada").notNull(), versi: integer("versi").notNull().default(1),
}, (t) => [uniqueIndex("uq_alur_bersama_nama").on(sql`upper(${t.nama})`).where(sql`${t.aktif}`), check("alur_bersama_sah", sql`btrim(${t.nama}) <> '' AND btrim(${t.tugas}) <> '' AND ${t.jam} > 0 AND jsonb_typeof(${t.petugas}) = 'object' AND jsonb_typeof(${t.hasil}) = 'array' AND jsonb_array_length(${t.hasil}) > 0`)]);
/** Satu pekerjaan yang berjalan mengikuti satu versi alur. */
export const alurKerja = pgTable("alur_kerja", {
    id: uuid("id").primaryKey(), nomor: text("nomor").notNull(), alurId: uuid("alur_id").notNull().references(() => alur.id), kode: uuid("kode").notNull(), judul: text("judul").notNull(), uraian: text("uraian").notNull().default(""), rujukan: text("rujukan").notNull().default(""), pemulaiId: text("pemulai_id").notNull(),
    pemulaiNama: text("pemulai_nama").notNull(), status: text("status").$type<StatusKerja>().notNull().default("jalan"), dibuatPada: waktu("dibuat_pada").notNull(), selesaiPada: waktu("selesai_pada"), hentiNama: text("henti_nama"), hentiKet: text("henti_ket").notNull().default(""), versi: integer("versi").notNull().default(1),
}, (t) => [uniqueIndex("uq_alur_kerja_nomor").on(t.nomor), index("idx_alur_kerja_kode").on(t.kode, t.status, t.dibuatPada), index("idx_alur_kerja_pemulai").on(t.pemulaiId, t.dibuatPada), check("alur_kerja_sah", sql` btrim(${t.judul}) <> '' AND ${t.status} IN ('jalan', 'selesai', 'henti') AND (${t.status} = 'jalan') = (${t.selesaiPada} IS NULL) AND (${t.status} = 'henti') = (${t.hentiNama} IS NOT NULL) AND (${t.status} = 'henti') = (btrim(${t.hentiKet}) <> '')`)]);
/** Langkah pada satu pekerjaan. `penerima` = `jabatan:`, `bagian:`, `grup:`, `atasan:` (akun yang memulai), atau `akun:`; orangnya dibaca saat dibuka, jadi mengikuti penugasan terbaru (Q817). */
export const alurTugas = pgTable("alur_tugas", {
    kerjaId: uuid("kerja_id").notNull().references(() => alurKerja.id), urut: integer("urut").notNull(), langkah: text("langkah").notNull(), nama: text("nama").notNull(), putaran: integer("putaran").notNull(), status: text("status").$type<StatusTugas>().notNull(), dari: jsonb("dari").$type<number[]>().notNull().default([]),
    penerima: text("penerima").notNull(), penerimaNama: text("penerima_nama").notNull(), dibukaPada: waktu("dibuka_pada"), batas: waktu("batas"), hasil: text("hasil"), catatan: text("catatan").notNull().default(""), olehId: text("oleh_id"), olehNama: text("oleh_nama"), selesaiPada: waktu("selesai_pada"),
}, (t) => [primaryKey({ columns: [t.kerjaId, t.urut] }), index("idx_alur_tugas_buka").on(t.penerima).where(sql`${t.status} = 'buka'`), index("idx_alur_tugas_oleh").on(t.olehId).where(sql`${t.olehId} IS NOT NULL`), check("alur_tugas_sah", sql` ${t.urut} > 0 AND ${t.putaran} > 0 AND btrim(${t.nama}) <> '' AND btrim(${t.penerima}) <> '' AND ${t.status} IN ('tunggu', 'buka', 'selesai', 'lewat') AND (${t.status} NOT IN ('buka', 'selesai') OR (${t.dibukaPada} IS NOT NULL AND ${t.batas} IS NOT NULL)) AND (${t.status} = 'selesai') = (${t.hasil} IS NOT NULL) AND (${t.status} = 'selesai') = (${t.olehId} IS NOT NULL) AND (${t.status} = 'selesai') = (${t.selesaiPada} IS NOT NULL)`)]);
