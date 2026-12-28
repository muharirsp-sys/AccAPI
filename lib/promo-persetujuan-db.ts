/*
 * Tujuan: Simpan dan jalankan persetujuan promo (owner Q795A-C, Q213C, Q1093): ajukan = bekukan aturan; setuju Accounting = muat salinan beku itu ke
 *   gerbang faktur; hentikan = potongan baru berhenti, faktur yang sudah terbit tetap dibenarkan aturannya.
 *   Gerbang faktur membaca salinan itu. Mesin order menghitung dari publikasinya, tetapi hanya program yang ada di gerbang, pada masanya di gerbang.
 *   ponytail: daftar toko yang dipasang lewat Daftar Outlet (tidak disebut publikasinya) baru dikenal gerbang, belum dikenal mesin order; tulis pesertanya di Summary.
 * Caller: app/api/promo-rule/{pengajuan,from-summary,approval,disetujui,route}, app/api/promo-outlet. Dependensi: lib/db, lib/promo-persetujuan (aturan), lib/principal-validation.
 * Main Functions: ajukanPromo, putuskanPromo, daftarPengajuan, rincianPengajuan, suratTerkendali, buktiTerkunci, statusDraft, draftDimuat, masaProgram.
 * Side Effects: tulis promo_pengajuan, promo_rule (seluruh aturan surat itu), promo_outlet (daftar beku). Tidak menulis Accurate.
 */
import { createHash } from "node:crypto";
import { and, arrayOverlaps, desc, eq, gt, inArray, isNotNull, like, ne, not, sql } from "drizzle-orm";
import { db } from "./db";
import { customer, promoLetterApproval, promoOutlet, promoPengajuan, promoRule } from "../db/schema";
import { witaToday } from "./beranda";
import { channelAllowed, channelOutlet, outletAllowed } from "./principal-validation";
import { PEMISAH_PROGRAM, type BridgeRow } from "./summary-bridge";
import type { Simulation } from "./summary-simulation";
import { aksiBoleh, bandingkanAturan, bekukanDaftar, daftarAsal, konflikPromo, materiAturan, namaDaftar, periksaAksi, tahapAwal, ujiAmbang, ujiPeriode,
    type AksiPengajuan, type AnggotaOutlet, type GalatPromo, type JejakPengajuan, type StatusPengajuan } from "./promo-persetujuan";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Baris = typeof promoPengajuan.$inferSelect;
export type Pelaku = { id: string; nama: string; email: string; punya: (izin: string) => boolean };
const BERLAKU: StatusPengajuan[] = ["disetujui", "dihentikan"], TERBUKA: StatusPengajuan[] = ["menunggu_sm", "menunggu_accounting", "dikembalikan"];
const galat = (status: GalatPromo["status"] | 404, error: string, rincian: string[] = []) => ({ galat: { status, error, rincian } });
const kunci = (tx: Tx, principal: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`promo_pengajuan:${principal}`}))`);
const jejak = (j: Omit<JejakPengajuan, "pada">) => sql`${promoPengajuan.riwayat} || ${JSON.stringify([{ ...j, pada: new Date().toISOString() }])}::jsonb`;
const sesurat = (principal: string, surat: string[]) => and(eq(promoPengajuan.principal, principal), arrayOverlaps(promoPengajuan.surat, surat));
/** Aturan BARANG surat itu, juga yang diketik atau dari Excel: sesudah disetujui, yang berlaku hanya isi pengajuannya. Tarif khusus toko (customer_code) tidak bisa datang dari Summary, jadi dibiarkan dan disebut ke pemeriksa. */
const aturanSurat = (principal: string, surat: string[]) => and(eq(promoRule.principal, principal), inArray(promoRule.suratProgram, surat), eq(promoRule.customerCode, ""));
/** Gerbang faktur tidak membedakan principal: nomor surat yang sama milik principal lain akan ikut membenarkan potongan tanpa pernah diperiksa. */
async function principalLain(tx: Tx, principal: string, surat: string[]) {
    const lain = await tx.selectDistinct({ p: promoRule.principal, s: promoRule.suratProgram }).from(promoRule).where(and(ne(promoRule.principal, principal), inArray(promoRule.suratProgram, surat), eq(promoRule.active, true)));
    return lain.length ? galat(409, "Nomor surat ini juga dipakai aturan principal lain. Betulkan dulu di Aturan Promo.", lain.map((x) => `${x.s}: ${x.p}`)) : null;
}
/** Surat yang masih dipegang pengajuan ini: belum diambil pengajuan lebih baru yang sudah disetujui. */
async function suratMilik(tx: Tx | typeof db, p: { id: number; principal: string; surat: string[] }) {
    const baru = await tx.select({ surat: promoPengajuan.surat }).from(promoPengajuan).where(and(sesurat(p.principal, p.surat), gt(promoPengajuan.id, p.id), isNotNull(promoPengajuan.accountingPada)));
    return p.surat.filter((s) => !baru.some((x) => x.surat.includes(s)));
}
/** Aturan versi lama yang disimpan untuk faktur sebelum versi baru berlaku; kelompoknya diberi akhiran supaya kunci unik promo_rule tidak bertabrakan. */
const LAMA = " [s.d. ", TANPA_LAMA = sql`regexp_replace(${promoRule.promoGroup}, ' \\[s\\.d\\. [0-9-]{10}\\]$', '')`, masihBaru = not(like(promoRule.promoGroup, `%${LAMA}%]`));
const geser = (tgl: string, hari: number) => new Date(Date.parse(tgl) + hari * 86_400_000).toISOString().slice(0, 10);
const keBridge = (r: typeof promoRule.$inferSelect) => ({ ...r, periodStart: r.periodStart ?? "", periodEnd: r.periodEnd ?? "" }) as unknown as BridgeRow;

/** Isi daftar outlet yang ditunjuk aturan, termasuk anggota yang baru akan dimuat. "kode|mulai|akhir", terurut, supaya bisa dibandingkan. */
async function pesertaDari(tx: Tx | typeof db, rows: readonly BridgeRow[], outlet: readonly AnggotaOutlet[]): Promise<Record<string, string[]>> {
    const nama = [...new Set(rows.flatMap(namaDaftar))].sort();
    if (!nama.length) return {};
    const ada = await tx.select().from(promoOutlet).where(and(eq(promoOutlet.active, true), inArray(sql`upper(trim(${promoOutlet.listName}))`, nama)));
    return Object.fromEntries(nama.map((n) => {
        const isi = new Map(ada.filter((o) => o.listName.trim().toUpperCase() === n).map((o) => [o.customerCode.trim().toUpperCase(), `${o.periodStart ?? ""}|${o.periodEnd ?? ""}`]));
        for (const o of outlet) if (o.listName.toUpperCase() === n && !isi.has(o.customerCode)) isi.set(o.customerCode, "|");
        return [n, [...isi].map(([kode, masa]) => `${kode}|${masa}`).sort()];
    }));
}
const keDaftar = (peserta: Record<string, string[]>) => new Map(Object.entries(peserta).map(([n, isi]) => [n, new Set(isi.map((x) => x.split("|")[0]))]));

/** Tabrakan dengan surat lain principal ini yang sedang dipakai gerbang, menurut keadaan SEKARANG. */
async function konflikSekarang(tx: Tx | typeof db, p: { principal: string; aturan: BridgeRow[]; peserta: Record<string, string[]> }) {
    const lain = (await tx.select().from(promoRule).where(and(eq(promoRule.principal, p.principal), eq(promoRule.active, true), eq(promoRule.customerCode, ""), ne(promoRule.itemCode, "")))).map(keBridge);
    return konflikPromo(p.aturan, lain, new Map([...keDaftar(await pesertaDari(tx, lain, [])), ...keDaftar(p.peserta)]));
}

export type IsianPengajuan = { draftId: string; principal: string; namaProgram: string; rows: BridgeRow[]; outlet: AnggotaOutlet[]; simulasi: Simulation; catatan: string; /** surat -> barang yang belanjanya dihitung untuk potongan tingkat nota (barisnya sendiri tidak menyebut barang) */ barangNota?: Record<string, string[]> };
export async function ajukanPromo(b: IsianPengajuan, oleh: Omit<Pelaku, "punya">) {
    const surat = [...new Set(b.rows.map((r) => r.suratProgram).filter(Boolean))].sort();
    if (!surat.length) return galat(422, "Publikasi ini tidak menyebut nomor surat; aturan tanpa asal tidak boleh dipakai pemeriksaan faktur.");
    return db.transaction(async (tx) => {
        await kunci(tx, b.principal);
        const [bukti] = await tx.select({ benar: promoLetterApproval.confirmed, hash: promoLetterApproval.fileHash, ukuran: promoLetterApproval.fileSize }).from(promoLetterApproval).where(eq(promoLetterApproval.draftId, b.draftId));
        if (!bukti?.benar) return galat(409, "Program ini belum dinyatakan benar. Periksa simulasinya dulu.");
        if (!bukti.ukuran || !bukti.hash) return galat(409, "Bukti surat bertanda tangan belum diunggah.");
        const tabrak = await principalLain(tx, b.principal, surat);
        if (tabrak) return tabrak;
        const sekarang = await tx.select().from(promoRule).where(and(aturanSurat(b.principal, surat), eq(promoRule.active, true), masihBaru));

        // Daftar peserta yang dipasang lewat Daftar Outlet ikut terbawa; tanpa ini versi baru diam-diam berlaku untuk semua toko.
        const catatan: string[] = [], rows = b.rows.map((r) => ({ ...r }));
        for (const s of surat) {
            const milik = rows.filter((r) => r.suratProgram === s);
            if (milik.some((r) => r.outletList)) continue;
            const pakai = [...new Set(sekarang.filter((r) => r.suratProgram === s && r.outletList).map((r) => `${daftarAsal(r.outletList)}|${r.outletListMode}`))];
            if (pakai.length > 1) return galat(422, `Aturan surat ${s} yang berlaku sekarang memakai ${pakai.length} daftar outlet, sedangkan publikasi ini tidak menyebut daftar mana pun. Tulis pesertanya di Summary.`);
            const [daftar, mode] = pakai[0]?.split("|") ?? (Object.values(await pesertaDari(tx, [{ ...milik[0], outletList: s }], [])).some((x) => x.length) ? [s.toUpperCase(), "INCLUDE"] : []);
            if (!daftar) continue;
            for (const r of milik) { r.outletList = daftar; r.outletListMode = mode; }
            catatan.push(`Surat ${s}: ${mode === "EXCLUDE" ? "kecuali" : "hanya"} toko pada daftar outlet ${daftar}, sesuai daftar yang sudah terpasang.`);
        }

        const ketik = sekarang.filter((r) => r.source !== "surat").length;
        if (ketik) catatan.push(`${ketik} aturan surat ini yang diketik atau diimpor dari Excel ikut diganti isi pengajuan ini.`);
        for (const [n, isi] of Object.entries(b.barangNota ?? {})) catatan.push(`Surat ${n}: potongan per nota dihitung dari belanja ${isi.length} barang: ${isi.slice(0, 20).join(", ")}${isi.length > 20 ? ", …" : ""}.`);
        const [{ tarif }] = await tx.select({ tarif: sql<number>`count(*)::int` }).from(promoRule).where(and(eq(promoRule.principal, b.principal), inArray(promoRule.suratProgram, surat), ne(promoRule.customerCode, ""), eq(promoRule.active, true)));
        if (tarif) catatan.push(`${tarif} tarif khusus toko pada surat ini tetap berlaku dan tidak ikut diganti atau dihentikan; lihat di Aturan Promo.`);
        const gagal = [...ujiPeriode(rows).filter((u) => u.galat).map((u) => `${u.surat} ${u.mulai} s/d ${u.akhir}: ${u.galat}`), ...ujiAmbang(rows).filter((u) => u.galat).map((u) => `${u.surat} ${u.kelompok}: ${u.galat}`)];
        if (gagal.length) return galat(422, "Uji otomatis belum lulus, jadi belum bisa diajukan.", gagal);

        const peserta = await pesertaDari(tx, rows, b.outlet);
        for (const [n, isi] of Object.entries(peserta)) if (!isi.length) catatan.push(`Daftar outlet ${n} belum ada isinya.`);
        const sidik = createHash("sha256").update(JSON.stringify([rows.map(materiAturan).sort(), peserta, bukti.hash, b.barangNota ?? {}])).digest("hex");
        const lama = await tx.select({ id: promoPengajuan.id, versi: promoPengajuan.versi, status: promoPengajuan.status, sidik: promoPengajuan.sidik, smId: promoPengajuan.smOleh, smNama: promoPengajuan.smNama, smPada: promoPengajuan.smPada })
            .from(promoPengajuan).where(sesurat(b.principal, surat)).orderBy(desc(promoPengajuan.id));
        const status = tahapAwal(lama[0], sidik, oleh.id), sm = status === "menunggu_accounting" ? lama[0] : null, pelaku = { oleh: oleh.id, nama: oleh.nama };
        const [baru] = await tx.insert(promoPengajuan).values({ draftId: b.draftId, principal: b.principal, surat, namaProgram: b.namaProgram, versi: Math.max(0, ...lama.map((x) => x.versi)) + 1, status, aturan: rows, outlet: b.outlet, peserta,
            simulasi: { ...b.simulasi, notes: [...catatan, ...b.simulasi.notes] }, sidik, buktiHash: bukti.hash, diajukanOleh: oleh.id, diajukanNama: oleh.nama, smOleh: sm?.smId, smNama: sm?.smNama, smPada: sm?.smPada,
            riwayat: [{ aksi: "ajukan", dari: null, ke: status, ...pelaku, pada: new Date().toISOString(), catatan: [b.catatan.trim(), sm ? `Isi sama dengan versi ${sm.versi} yang sudah disetujui SM ${sm.smNama}.` : ""].filter(Boolean).join(" ") }],
        }).returning({ id: promoPengajuan.id, versi: promoPengajuan.versi, status: promoPengajuan.status });
        for (const x of lama.filter((l) => TERBUKA.includes(l.status)))
            await tx.update(promoPengajuan).set({ status: "diganti", riwayat: jejak({ aksi: "ganti", dari: x.status, ke: "diganti", ...pelaku, catatan: `Diganti versi ${baru.versi}.` }) }).where(eq(promoPengajuan.id, x.id));
        return { ...baru, surat, aturan: rows.length };
    });
}

/** Muat salinan yang disetujui, berlaku paling awal `sejak`. Satu surat dimuat SEKALIGUS (keputusan 16 Sep 2026); masa sebelum versi ini mulai tetap memakai aturan lamanya. */
async function muat(tx: Tx, p: Baris, surat: string[], email: string, sejak = "") {
    const isi = p.aturan.filter((r) => surat.includes(r.suratProgram)).map((r) => ({ ...r, periodStart: r.periodStart < sejak ? sejak : r.periodStart })).filter((r) => r.periodStart <= r.periodEnd);
    const beku = Object.entries(p.peserta).flatMap(([nama, kode]) => kode.map((x) => x.split("|")).map(([customerCode, mulai, akhir]) => ({ nama, customerCode, periodStart: mulai || null, periodEnd: akhir || null })));
    if (beku.length) {
        const kenal = new Map((await tx.select().from(promoOutlet).where(inArray(sql`upper(trim(${promoOutlet.listName}))`, Object.keys(p.peserta)))).map((o) => [`${o.listName.trim().toUpperCase()}|${o.customerCode.trim().toUpperCase()}`, o]));
        const baru = new Map(p.outlet.map((o) => [`${o.listName.toUpperCase()}|${o.customerCode}`, o]));
        const rows = beku.map(({ nama, ...o }) => { const k = `${nama}|${o.customerCode}`, asal = kenal.get(k) ?? baru.get(k);
            return { ...o, listName: bekukanDaftar(nama, p.id), customerName: asal?.customerName ?? "", sourceCode: asal?.sourceCode ?? "", tier: kenal.get(k)?.tier ?? "", note: `disetujui, pengajuan ${p.id}`, importedBy: email }; });
        for (let i = 0; i < rows.length; i += 500) await tx.insert(promoOutlet).values(rows.slice(i, i + 500)).onConflictDoNothing();
    }
    for (const [s, milik] of Map.groupBy(isi, (r) => r.suratProgram)) {
        const awal = milik.reduce((a, r) => (r.periodStart < a ? r.periodStart : a), milik[0].periodStart), sebelum = geser(awal, -1), mana = aturanSurat(p.principal, [s]);
        await tx.delete(promoRule).where(and(mana, sql`(NOT ${promoRule.active} OR ${promoRule.periodStart} >= ${awal})`));
        await tx.update(promoRule).set({ periodEnd: sql`least(${promoRule.periodEnd}, ${sebelum}::date)`, promoGroup: sql`${TANPA_LAMA} || ${`${LAMA}${sebelum}]`}` })
            .where(and(mana, sql`(${promoRule.periodEnd} IS NULL OR ${promoRule.periodEnd} > ${sebelum}::date OR ${masihBaru})`));
    }
    const baris = isi.map((r) => ({ ...r, outletList: bekukanDaftar(r.outletList, p.id), importedBy: email, source: "surat", sourceRef: p.draftId }));
    for (let i = 0; i < baris.length; i += 500) await tx.insert(promoRule).values(baris.slice(i, i + 500));
    return baris.length;
}

export async function putuskanPromo(id: number, aksi: AksiPengajuan, catatan: string, aktor: Pelaku) {
    return db.transaction(async (tx) => {
        const [awal] = await tx.select({ principal: promoPengajuan.principal }).from(promoPengajuan).where(eq(promoPengajuan.id, id));
        if (!awal) return galat(404, "Pengajuan tidak ditemukan.");
        await kunci(tx, awal.principal);
        const [p] = await tx.select().from(promoPengajuan).where(eq(promoPengajuan.id, id));
        const konflik = aksi === "setujui" || aksi === "lanjutkan" ? await konflikSekarang(tx, p) : [];
        const h = periksaAksi({ status: p.status, diajukanId: p.diajukanOleh, smId: p.smOleh, konflik: konflik.length }, aksi, aktor, catatan);
        if ("galat" in h) return galat(h.galat.status, h.galat.error, konflik.map((k) => `${k.suratLain}: ${k.barang.length} barang`));
        if (aksi === "setujui") {
            const [bukti] = await tx.select({ benar: promoLetterApproval.confirmed, hash: promoLetterApproval.fileHash }).from(promoLetterApproval).where(eq(promoLetterApproval.draftId, p.draftId));
            if (!bukti?.benar || bukti.hash !== p.buktiHash) return galat(409, "Bukti atau pernyataan program berubah sejak diajukan. Kembalikan supaya diajukan ulang.");
            const tabrak = await principalLain(tx, p.principal, p.surat);
            if (tabrak) return tabrak;
        }
        const kini = new Date(), sm = p.status === "menunggu_sm";
        await tx.update(promoPengajuan).set({ status: h.ke, riwayat: jejak({ aksi, dari: p.status, ke: h.ke, oleh: aktor.id, nama: aktor.nama, catatan: catatan.trim() }),
            ...(aksi === "setujui" ? sm ? { smOleh: aktor.id, smNama: aktor.nama, smPada: kini } : { accountingOleh: aktor.id, accountingNama: aktor.nama, accountingPada: kini } : {}) }).where(eq(promoPengajuan.id, id));
        if (h.ke !== "disetujui" && h.ke !== "dihentikan") return { id, status: h.ke, aturan: 0 };

        const hari = witaToday(), milik = await suratMilik(tx, p);
        if (aksi === "hentikan") {
            // Faktur yang sudah terbit tetap dibenarkan (Q213C): masa berlaku dipotong sampai kemarin; yang belum mulai dimatikan.
            // Termasuk sisa versi lama surat itu yang masih berjalan karena versi ini baru mulai nanti.
            const kemarin = geser(hari, -1), semua = and(aturanSurat(p.principal, milik), eq(promoRule.active, true));
            await tx.update(promoRule).set({ active: false }).where(and(semua, sql`${promoRule.periodStart} > ${kemarin}`));
            const u = await tx.update(promoRule).set({ periodEnd: kemarin }).where(and(semua, sql`${promoRule.periodStart} <= ${kemarin} AND ${promoRule.periodEnd} > ${kemarin}`)).returning({ id: promoRule.id });
            return { id, status: h.ke, aturan: u.length };
        }
        // Melanjutkan tidak membuka lagi hari-hari saat programnya dihentikan.
        const aturan = await muat(tx, p, milik, aktor.email, aksi === "lanjutkan" ? hari : "");
        if (aksi === "setujui") for (const x of await tx.select({ id: promoPengajuan.id, principal: promoPengajuan.principal, surat: promoPengajuan.surat, status: promoPengajuan.status }).from(promoPengajuan)
            .where(and(sesurat(p.principal, p.surat), inArray(promoPengajuan.status, BERLAKU), ne(promoPengajuan.id, id))))
            if (!(await suratMilik(tx, x)).length) await tx.update(promoPengajuan).set({ status: "diganti", riwayat: jejak({ aksi: "ganti", dari: x.status, ke: "diganti", oleh: aktor.id, nama: aktor.nama, catatan: `Diganti versi ${p.versi}.` }) }).where(eq(promoPengajuan.id, x.id));
        return { id, status: h.ke, aturan };
    });
}
const RINGKAS = { id: promoPengajuan.id, draftId: promoPengajuan.draftId, principal: promoPengajuan.principal, surat: promoPengajuan.surat, namaProgram: promoPengajuan.namaProgram, versi: promoPengajuan.versi, status: promoPengajuan.status,
    diajukanOleh: promoPengajuan.diajukanOleh, diajukanNama: promoPengajuan.diajukanNama, diajukanPada: promoPengajuan.diajukanPada, smOleh: promoPengajuan.smOleh, smNama: promoPengajuan.smNama, smPada: promoPengajuan.smPada,
    accountingNama: promoPengajuan.accountingNama, accountingPada: promoPengajuan.accountingPada, jumlahAturan: sql<number>`jsonb_array_length(${promoPengajuan.aturan})`,
    mulai: sql<string>`(SELECT min(x->>'periodStart') FROM jsonb_array_elements(${promoPengajuan.aturan}) x)`, akhir: sql<string>`(SELECT max(x->>'periodEnd') FROM jsonb_array_elements(${promoPengajuan.aturan}) x)`,
    catatanAkhir: sql<string | null>`${promoPengajuan.riwayat}->-1->>'catatan'` };
/** ponytail: 300 pengajuan terbaru; tambah halaman bila sudah lewat setahun. */
export async function daftarPengajuan(aktor: Pick<Pelaku, "id" | "punya">) {
    const rows = await db.select(RINGKAS).from(promoPengajuan).orderBy(desc(promoPengajuan.id)).limit(300);
    return rows.map((p) => ({ ...p, giliranSaya: aksiBoleh({ status: p.status, diajukanId: p.diajukanOleh, smId: p.smOleh, konflik: 0 }, aktor).includes("setujui") }));
}

/** Faktur yang sudah terbit di dalam periode aturan ini (Q93, Q1093). Hanya hitungan; tidak ada faktur yang diubah. null = programnya belum mulai. */
async function dampak(p: Baris) {
    const hari = witaToday(), kena = p.aturan.filter((r) => r.itemCode && r.periodStart < hari);
    if (!kena.length) return null;
    const barang = [...new Set(kena.map((r) => r.itemCode))], mulai = kena.reduce((a, r) => (r.periodStart < a ? r.periodStart : a), hari), akhir = kena.reduce((a, r) => (r.periodEnd > a ? r.periodEnd : a), "");
    const { rows } = await db.execute<{ customer_no: string; item_no: string; tanggal: string; kategori: string | null; dpp: string; faktur: string }>(sql`SELECT o.customer_no, o.item_no, o.tanggal::text, max(c.category_name) AS kategori, sum(o.dpp) AS dpp, sum(o.faktur) AS faktur
        FROM omzet_barang_hari o LEFT JOIN ${customer} c ON c."customerNo" = o.customer_no WHERE o.tanggal BETWEEN ${mulai} AND ${akhir} AND o.item_no IN (${sql.join(barang.map((x) => sql`${x}`), sql`, `)}) GROUP BY 1, 2, 3`);
    const per = Map.groupBy(kena, (r) => r.itemCode), daftar = keDaftar(p.peserta), toko = new Set<string>(), item = new Set<string>(), h = { mulai, baris: 0, nilai: 0 };
    for (const x of rows) {
        if (!per.get(x.item_no)?.some((r) => r.periodStart <= x.tanggal && x.tanggal <= r.periodEnd && channelAllowed(r, channelOutlet(x.kategori)) && outletAllowed(r, x.customer_no, daftar))) continue;
        toko.add(x.customer_no); item.add(x.item_no); h.baris += Number(x.faktur); h.nilai += Number(x.dpp);
    }
    return { ...h, toko: toko.size, barang: item.size };
}

export async function rincianPengajuan(id: number, aktor: Pick<Pelaku, "id" | "punya">) {
    const [p] = await db.select().from(promoPengajuan).where(eq(promoPengajuan.id, id));
    if (!p) return galat(404, "Pengajuan tidak ditemukan.");
    const [milik, sekarang, konflik, terdampak, peserta, [bukti]] = await Promise.all([
        suratMilik(db, p),
        db.select().from(promoRule).where(and(aturanSurat(p.principal, p.surat), eq(promoRule.active, true), masihBaru)), konflikSekarang(db, p), dampak(p), pesertaDari(db, p.aturan, p.outlet),
        db.select({ nama: promoLetterApproval.fileName, hash: promoLetterApproval.fileHash, benar: promoLetterApproval.confirmed, benarOleh: promoLetterApproval.confirmedBy }).from(promoLetterApproval).where(eq(promoLetterApproval.draftId, p.draftId)),
    ]);
    const kode = (o: Record<string, string[]>) => new Set(Object.entries(o).flatMap(([n, isi]) => isi.map((x) => `${n}|${x}`))), dulu = kode(p.peserta), kini = kode(peserta);
    return {
        id: p.id, draftId: p.draftId, principal: p.principal, surat: p.surat, suratMilik: milik, namaProgram: p.namaProgram, versi: p.versi, status: p.status, riwayat: p.riwayat, simulasi: p.simulasi, jumlahAturan: p.aturan.length,
        ujiPeriode: ujiPeriode(p.aturan), ujiAmbang: ujiAmbang(p.aturan), konflik, dampak: terdampak,
        perubahan: TERBUKA.includes(p.status) && sekarang.length ? bandingkanAturan(sekarang.map((r) => keBridge({ ...r, outletList: daftarAsal(r.outletList) })), p.aturan) : null,
        peserta: Object.entries(p.peserta).map(([nama, isi]) => ({ nama, toko: isi.length })), pesertaBerubah: { tambah: [...kini].filter((x) => !dulu.has(x)).length, kurang: [...dulu].filter((x) => !kini.has(x)).length },
        bukti: { nama: bukti?.nama ?? "", sama: Boolean(bukti?.benar) && bukti?.hash === p.buktiHash, dinyatakan: bukti?.benarOleh ?? "" },
        aksi: aksiBoleh({ status: p.status, diajukanId: p.diajukanOleh, smId: p.smOleh, konflik: konflik.length }, aktor),
    };
}

/** Surat yang isinya dijaga persetujuan: aturannya hanya berubah lewat pengajuan baru. Principal sengaja tidak dilihat, karena gerbang faktur juga tidak melihatnya. */
export async function suratTerkendali(surat: string[]): Promise<Set<string>> {
    const cari = [...new Set(surat.filter(Boolean))];
    if (!cari.length) return new Set();
    const rows = await db.select({ surat: promoPengajuan.surat }).from(promoPengajuan).where(and(arrayOverlaps(promoPengajuan.surat, cari), inArray(promoPengajuan.status, BERLAKU)));
    return new Set(rows.flatMap((r) => r.surat).filter((s) => cari.includes(s)));
}
export const PESAN_TERKENDALI = (surat: Iterable<string>) => `Aturan surat ${[...surat].join(", ")} sudah disetujui SM dan Accounting. Ubah lewat Summary lalu ajukan ulang, atau hentikan di Persetujuan Promo.`;

/** Pengajuan terakhir tiap publikasi. */
export async function statusDraft(): Promise<Map<string, { id: number; versi: number; status: StatusPengajuan }>> {
    const rows = await db.selectDistinctOn([promoPengajuan.draftId], { draftId: promoPengajuan.draftId, id: promoPengajuan.id, versi: promoPengajuan.versi, status: promoPengajuan.status }).from(promoPengajuan).orderBy(promoPengajuan.draftId, desc(promoPengajuan.id));
    return new Map(rows.map(({ draftId, ...x }) => [draftId, x]));
}
/** Bukti dan pernyataan tidak boleh berubah selama pengajuannya diperiksa atau berlaku. */
export async function buktiTerkunci(draftId: string): Promise<boolean> {
    const [x] = await db.select({ status: promoPengajuan.status }).from(promoPengajuan).where(eq(promoPengajuan.draftId, draftId)).orderBy(desc(promoPengajuan.id)).limit(1);
    return Boolean(x) && x.status !== "dikembalikan";
}
/** Aturan barang yang berasal dari publikasi Summary, juga yang dibetulkan di Aturan Promo ("manual", asalnya tetap). Tanpa tarif khusus toko: mesin order tidak mengenal tokonya. */
const DARI_SUMMARY = and(inArray(promoRule.source, ["surat", "manual"]), eq(promoRule.active, true), ne(promoRule.sourceRef, ""), eq(promoRule.customerCode, ""));
/** Publikasi yang aturannya sedang dipakai gerbang faktur: bukan sisa versi lama dan bukan yang dihentikan. */
export async function draftDimuat(): Promise<Set<string>> {
    const [ada, henti] = await Promise.all([
        db.selectDistinct({ d: promoRule.sourceRef }).from(promoRule).where(and(DARI_SUMMARY, masihBaru)),
        db.select({ d: promoPengajuan.draftId }).from(promoPengajuan).where(eq(promoPengajuan.status, "dihentikan")),
    ]);
    const berhenti = new Set(henti.map((x) => x.d));
    return new Set(ada.map((x) => x.d).filter((d) => d && !berhenti.has(d)));
}
/** Program publikasi yang ada di gerbang faktur dan masanya di sana. Mesin order memakai program yang sama pada tanggal yang sama (python_backend/promo_disetujui.py). */
export async function masaProgram() {
    const rows = await db.selectDistinct({ draft: promoRule.sourceRef, program: promoRule.promoGroupId, mulai: promoRule.periodStart, akhir: promoRule.periodEnd }).from(promoRule).where(DARI_SUMMARY);
    return rows.flatMap((r) => r.program.split(PEMISAH_PROGRAM).map((program) => ({ ...r, program })));
}
