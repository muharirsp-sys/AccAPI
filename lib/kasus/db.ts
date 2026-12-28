/*
 * Tujuan: Kasus antarbagian di Postgres (P1.5; owner Q37-Q53, Q838-Q842, Q1134): sapuan membuat, menutup, dan membuka lagi kasus dari hasil pemeriksaan;
 *   petugas mengerjakan, menyerahkan, meminta bantuan, atau menunggu; kepala bagian membagi tugas, menetapkan petugas, dan menyalakan pemeriksaan.
 *   Kasus tidak punya tombol "selesai": hanya pemeriksaan ulang yang menutupnya (Q53), juga sesudah semua dokumennya dikecualikan kepala bagian.
 * Caller: app/api/kasus/route.ts, app/api/kasus/atur/route.ts, instrumentation.ts (mulaiJadwalKasus). Uji: ./kasus-pg.test.ts.
 * Dependensi: ./aturan, ./sumber, lib/kpi-sales-db (bacaKalender), lib/pemulihan/jejak (audit satu transaksi), db/schema.
 * Main Functions: sapu, pratinjau, daftarKasus, rincianKasus, tindakKasus, periksaUlang, dataAtur, simpanPetugas, hapusPetugas, aturSapuan, catatEskalasi, mulaiJadwalKasus.
 * Side Effects: INSERT/UPDATE kasus*, DELETE kasus_petugas, INSERT kontrol_audit_log. Tidak mengubah dokumen sumbernya dan tidak memanggil Accurate.
 */
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { groupPermission, kasus, kasusBantuan, kasusDokumen, kasusEvent, kasusPetugas, kasusSapuan, superAiPanduan, user, userGroup } from "@/db/schema";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { todayWita } from "@/lib/insentif-payment-date";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { terjadwal } from "@/lib/otomatis/catat";
import { sebabGalat } from "@/lib/sebab-galat";
import { simpanPanduan } from "@/lib/super-ai/db";
import { AKSI_SAH, BARU_MAKS, DICATAT_ORANG, DIVISI, DIVISI_SAH, ESKALASI, HARI_HAMBATAN, IZIN_ATUR, JENIS, JENIS_SAH, PRIORITAS, PRIORITAS_SAH, TEKS_MAKS, TEKS_MIN, bolehLihat, durasi, eskalasi, izinDivisi, masihBuka, menggantikan, menitKerja, perluDilihat, periksaAksi, petugasUntuk, susunHambatan,
    prioritasMasalah, rencanaSapuan, tambahKerja, tenggatAktif, type Aksi, type Hambatan, type Aktor, type Divisi, type Jenis, type Kalender, type KasusAda, type Masalah, type Petugas, type Prioritas, type StatusDokumen, type Tingkat } from "./aturan";
import { SUMBER, type Bacaan } from "./sumber";

type Tolak = { galat: { status: number; error: string } };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Baris = typeof kasus.$inferSelect;
type Isi = Record<string, unknown>;
const tolak = (status: number, error: string): Tolak => ({ galat: { status, error } });
const teks = (v: unknown, maks = TEKS_MAKS) => (typeof v === "string" ? v.trim().slice(0, maks) : "");
const K = kasus, D = kasusDokumen, B = kasusBantuan, P = kasusPetugas, S = kasusSapuan;
const SISTEM = { id: "sistem", nama: "Sistem" };
const JEDA_PERIKSA_MS = 30_000, SELESAI_MAKS = 100, DOKUMEN_MAKS = 500, RIWAYAT_MAKS = 200;

/** Ditulis sesudah kasusnya diubah: `pelaksana` = yang sedang mengerjakannya saat itu. */
const catat = (tx: Tx, kasusId: number, jenis: string, isi: string, oleh: { id: string; nama: string }, pada: Date) => tx.insert(kasusEvent).values({ kasusId, jenis, isi, oleh: oleh.id, nama: oleh.nama, pada,
    pelaksana: sql`(SELECT pic_id FROM kasus WHERE id = ${kasusId} AND status IN ('dikerjakan', 'menunggu'))` });
const geser = (tanggal: string, n: number) => new Date(Date.parse(tanggal) + n * 86_400_000).toISOString().slice(0, 10);
/** Kalender cukup lebar untuk tenggat terpanjang dan kasus lama. */
async function kalender(kini: Date) {
    const t = todayWita(kini), ubahan = await bacaKalender(geser(t, -200), geser(t, 90));
    return (principal: string): Kalender => ({ ubahan, principal });
}
const petugasSemua = (tx: Pick<typeof db, "select"> = db) => tx.select().from(P).orderBy(asc(P.divisi), asc(P.principal));
const tenggat = (prioritas: Prioritas, kini: Date, kal: Kalender) => ({ tenggatRespons: tambahKerja(kini, PRIORITAS[prioritas].respons, kal), tenggatSelesai: tambahKerja(kini, PRIORITAS[prioritas].selesai, kal) });
const TANPA_TUNGGU = { tungguPihak: null, tungguSiapa: null, tungguSejak: null, tindakLanjut: null } as const;

/** Penempatan membaca daftar petugas, penggantian daftar menempatkan ulang: bergiliran, dan selalu diambil sebelum kunci baris kasus. */
const giliranPetugas = (tx: Tx, bersama = false) => tx.execute(sql`SELECT ${sql.raw(bersama ? "pg_advisory_xact_lock_shared" : "pg_advisory_xact_lock")}(hashtextextended('kasus:petugas', 0))`);
/**
 * Kasus yang belum diambil selalu mengikuti petugas resmi hari itu (atau pengganti yang sedang bertugas, lalu antrean divisi; Q40), kecuali kepala bagian memilih orangnya
 * lewat Tugaskan. Orang yang tidak lagi berhak (izin dicabut, diblokir) dilewati, juga bila ia pilihan kepala bagian.
 */
async function isiPetugas(tx: Tx, kini: Date, jenis?: Jenis): Promise<void> {
    const antre = await tx.select({ id: K.id, divisi: K.divisi, principal: K.principal, picId: K.picId, picNama: K.picNama, dipilih: K.picDipilih }).from(K).where(and(eq(K.status, "terbuka"), jenis && eq(K.jenis, jenis))).orderBy(K.id).for("update");
    const semua = await petugasSemua(tx), t = todayWita(kini), hak = new Map<Divisi, Map<string, string>>();
    for (const d of new Set(antre.map((k) => k.divisi))) hak.set(d, new Map((await calonPetugas(d, tx)).map((c) => [c.id, c.nama])));
    for (const k of antre) {
        const boleh = hak.get(k.divisi)!;
        if (k.dipilih && boleh.has(k.picId ?? "")) continue;
        const sah = semua.map((p) => (p.penggantiId && !boleh.has(p.penggantiId) ? { ...p, penggantiId: null } : p)).filter((p) => boleh.has(petugasUntuk([p], p.divisi, p.principal, t)!));
        const pic = petugasUntuk(sah, k.divisi, k.principal, t);
        if (pic === k.picId && !k.dipilih) continue;
        const nama = pic && boleh.get(pic)!;
        await tx.update(K).set({ picId: pic, picNama: nama, picDipilih: false }).where(eq(K.id, k.id));
        await catat(tx, k.id, "ditempatkan", `${nama ?? `Antrean ${DIVISI[k.divisi]}`}${k.picNama ? `, sebelumnya ${k.picNama}` : ""}.`, SISTEM, kini);
    }
}

async function bacaAda(tx: Pick<typeof db, "select">, jenis: Jenis, masalah: readonly Masalah[], kunci: boolean): Promise<KasusAda[]> {
    const q = tx.select().from(K).where(and(eq(K.jenis, jenis), or(ne(K.status, "selesai"), inArray(K.kunci, ["", ...masalah.map((m) => m.kunci)])))).orderBy(K.id);
    const ada = await (kunci ? q.for("update") : q);
    const dok = ada.length ? await tx.select({ kasusId: D.kasusId, ref: D.ref, status: D.status }).from(D).where(inArray(D.kasusId, ada.map((k) => k.id))) : [];
    const per = new Map<number, Map<string, StatusDokumen>>(ada.map((k) => [k.id, new Map()]));
    for (const d of dok) per.get(d.kasusId)!.set(d.ref, d.status);
    return ada.map((k) => ({ id: k.id, kunci: k.kunci, status: k.status, prioritas: k.prioritas, prioritasManual: k.prioritasManual, dokumen: per.get(k.id)! }));
}

export type HasilSapuan = { baru: number; dokumen: number; selesai: number; dibukaLagi: number };
/**
 * Satu pemeriksaan (Q37, Q38, Q53). Satu sapuan per jenis pada satu waktu; sumber dibaca SESUDAH kuncinya dipegang supaya hasil lama tidak menimpa yang baru.
 * Sumber yang gagal dibaca melempar galat dan tidak menutup apa pun. `hanyaAktif` = tolak bila dijeda (diperiksa di bawah kunci); `maks` = batas kasus baru.
 */
export async function sapu(jenis: Jenis, kini = new Date(), baca: (hariIni: string) => Promise<Bacaan> = SUMBER[jenis], { hanyaAktif = false, maks = BARU_MAKS } = {}): Promise<Tolak | HasilSapuan> {
    const kal = await kalender(kini);
    try {
        return await db.transaction(async (tx): Promise<Tolak | HasilSapuan> => {
            const [{ dapat }] = (await tx.execute(sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`kasus:sapu:${jenis}`}, 0)) AS dapat`)).rows as { dapat: boolean }[];
            if (!dapat) return tolak(409, "Pemeriksaan ini sedang berjalan. Tunggu sebentar lalu muat ulang.");
            if (hanyaAktif) {
                const [s] = await tx.select().from(S).where(eq(S.jenis, jenis)).for("update");
                if (!s?.aktif) return tolak(409, `Pemeriksaan "${JENIS[jenis].label}" sedang dijeda${s?.ubah?.alasan ? `: ${s.ubah.alasan}` : ""}. Kasusnya dinilai lagi sesudah kepala bagian menyalakannya.`);
            }
            const { masalah, terjangkau } = await baca(todayWita(kini));
            await giliranPetugas(tx, true);
            const ada = await bacaAda(tx, jenis, masalah, true), { baru, ubah } = rencanaSapuan(ada, masalah, terjangkau);
            if (baru.length > maks) throw new Error(`Pemeriksaan menemukan ${baru.length} masalah baru sekaligus (batas ${maks}). Tidak ada yang disimpan sampai kepala bagian melihat dampaknya`);
            const hasil: HasilSapuan = { baru: baru.length, dokumen: 0, selesai: 0, dibukaLagi: 0 };
            const isiDokumen = async (kasusId: number, dokumen: Masalah["dokumen"]) => {
                hasil.dokumen += dokumen.length;
                for (let i = 0; i < dokumen.length; i += 500) await tx.insert(D).values(dokumen.slice(i, i + 500).map((d) => ({ kasusId, ...d, munculPada: kini })));
            };
            if (baru.length) {
                const awalan = `KA-${todayWita(kini).slice(0, 4)}-`;
                await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kasus:nomor:${awalan}`}, 0))`);
                let [{ n }] = (await tx.execute(sql`SELECT coalesce(max(substr(nomor, 9)::int), 0)::int AS n FROM kasus WHERE nomor LIKE ${`${awalan}%`}`)).rows as { n: number }[];
                for (const m of baru) {
                    const prioritas = prioritasMasalah(m.dasar, m.dokumen.length);
                    const [k] = await tx.insert(K).values({ nomor: `${awalan}${String(++n).padStart(5, "0")}`, jenis, kunci: m.kunci, judul: m.judul, divisi: m.divisi, principal: m.principal, prioritas,
                        dibuatPada: kini, dibukaPada: kini, ...tenggat(prioritas, kini, kal(m.principal)) }).returning({ id: K.id });
                    await isiDokumen(k.id, m.dokumen);
                    await catat(tx, k.id, "dibuat", `${m.dokumen.length} dokumen terdampak.`, SISTEM, kini);
                }
            }
            for (const u of ubah) {
                const id = u.kasus.id, [k] = await tx.select().from(K).where(eq(K.id, id));
                await isiDokumen(id, u.tambah);
                if (u.kambuh.length) await tx.update(D).set({ status: "bermasalah", munculPada: kini, beresPada: null, kali: sql`${D.kali} + 1` }).where(and(eq(D.kasusId, id), inArray(D.ref, u.kambuh.map((d) => d.ref))));
                if (u.beres.length) await tx.update(D).set({ status: "beres", beresPada: kini }).where(and(eq(D.kasusId, id), inArray(D.ref, u.beres)));
                const baru = tenggat(u.prioritas, kini, kal(k.principal)), dini = (a: Date, b: Date) => (a < b ? a : b);
                if (u.jadi === "selesai") { await tutup(tx, id, kini); hasil.selesai++; }
                else if (u.jadi === "dibuka_lagi") {
                    hasil.dibukaLagi++;
                    await tx.update(K).set({ ...bukaLagi(k, kini), prioritas: u.prioritas, prioritasManual: false, ...baru }).where(eq(K.id, id));
                } else if (u.prioritas !== k.prioritas) {
                    await tx.update(K).set({ prioritas: u.prioritas, tenggatRespons: dini(k.tenggatRespons, baru.tenggatRespons), tenggatSelesai: dini(k.tenggatSelesai, baru.tenggatSelesai) }).where(eq(K.id, id));
                }
                const isi = [u.tambah.length && `${u.tambah.length} dokumen baru`, u.kambuh.length && `${u.kambuh.length} dokumen bermasalah lagi`, u.beres.length && `${u.beres.length} dokumen beres`,
                    u.jadi === "tetap" && u.prioritas !== k.prioritas && `prioritas naik ke ${PRIORITAS[u.prioritas].label}`, `sisa ${u.sisa}`].filter(Boolean).join(", ");
                await catat(tx, id, u.jadi === "selesai" ? "selesai" : u.jadi === "dibuka_lagi" ? "dibuka_lagi" : "diperiksa", `${isi[0].toUpperCase()}${isi.slice(1)}.`, SISTEM, kini);
            }
            // Rincian dokumen lama mengikuti pemeriksaan terbaru (unggahan baru, temuan yang berubah).
            const segar = masalah.flatMap((m) => m.dokumen.map((d) => ({ kunci: m.kunci, ...d })));
            for (let i = 0; i < segar.length; i += 2000) await tx.execute(sql`UPDATE kasus_dokumen d SET label = x.label, rincian = x.rincian, tautan = x.tautan
                FROM jsonb_to_recordset(${JSON.stringify(segar.slice(i, i + 2000))}::jsonb) AS x(kunci text, ref text, label text, rincian text, tautan text), kasus k
                WHERE k.jenis = ${jenis} AND k.kunci = x.kunci AND d.kasus_id = k.id AND d.ref = x.ref AND d.status <> 'dikecualikan' AND (d.label, d.rincian, d.tautan) IS DISTINCT FROM (x.label, x.rincian, x.tautan)`);
            await isiPetugas(tx, kini, jenis);
            await tx.insert(S).values({ jenis, cobaPada: kini, okPada: kini }).onConflictDoUpdate({ target: S.jenis, set: { cobaPada: kini, okPada: kini, galat: null } });
            return hasil;
        });
    } catch (e) {
        const galat = (sebabGalat(e) ?? "Sumber tidak terbaca.").slice(0, 300);
        await db.insert(S).values({ jenis, cobaPada: kini, galat }).onConflictDoUpdate({ target: S.jenis, set: { cobaPada: kini, galat } });
        throw e;
    }
}
/** Putaran baru: jam dari nol, dan penanggung jawabnya ditempatkan lagi menurut daftar petugas. Yang terakhir menangani ada di riwayat. */
const bukaLagi = (k: Baris, kini: Date) => ({ status: "terbuka" as const, picId: null, picNama: null, picDipilih: false, dibukaPada: kini, dibukaKe: k.dibukaKe + 1, selesaiPada: null, diresponsPada: null, eskalasi: 0 as const });
async function tutup(tx: Tx, id: number, kini: Date): Promise<void> {
    await tx.update(K).set({ status: "selesai", selesaiPada: kini, serah: null, eskalasi: 0, ...TANPA_TUNGGU }).where(eq(K.id, id));
    await tx.update(B).set({ status: "tidak_perlu", ditutupPada: kini }).where(and(eq(B.kasusId, id), eq(B.status, "diminta")));
}

export type Pratinjau = HasilSapuan & { contoh: { judul: string; divisi: Divisi; prioritas: Prioritas; dokumen: number }[] };
/** Dampak sebelum dinyalakan (Q841): menghitung dengan pembaca yang sama, tidak menulis apa pun. */
export async function pratinjau(jenis: Jenis, kini = new Date()): Promise<Pratinjau> {
    const { masalah, terjangkau } = await SUMBER[jenis](todayWita(kini)), { baru, ubah } = rencanaSapuan(await bacaAda(db, jenis, masalah, false), masalah, terjangkau);
    const jumlah = (f: (u: (typeof ubah)[number]) => number) => ubah.reduce((n, u) => n + f(u), 0);
    return { baru: baru.length, dokumen: baru.reduce((n, m) => n + m.dokumen.length, 0) + jumlah((u) => u.tambah.length), selesai: jumlah((u) => +(u.jadi === "selesai")), dibukaLagi: jumlah((u) => +(u.jadi === "dibuka_lagi")),
        contoh: baru.map((m) => ({ judul: m.judul, divisi: m.divisi, prioritas: prioritasMasalah(m.dasar, m.dokumen.length), dokumen: m.dokumen.length })).sort((a, b) => b.dokumen - a.dokumen).slice(0, 20) };
}

/** Pencatatan tingkat eskalasi, sekali per kenaikan (Q49). Tingkat yang tampil di layar selalu dihitung dari jam sekarang. */
export async function catatEskalasi(kini = new Date()): Promise<number> {
    const kal = await kalender(kini), buka = await db.select().from(K).where(ne(K.status, "selesai")), minta = await bantuanTerbuka(buka.map((k) => k.id));
    let naik = 0;
    for (const k of buka) {
        const t = eskalasi(k, kini, kal(k.principal), minta.get(k.id)?.length ?? 0);
        if (t === k.eskalasi) continue;
        await db.transaction(async (tx) => {
            const kena = await tx.update(K).set({ eskalasi: t }).where(and(eq(K.id, k.id), eq(K.eskalasi, k.eskalasi), eq(K.status, k.status))).returning({ id: K.id });
            if (kena.length && t > k.eskalasi) { naik++; await catat(tx, k.id, "eskalasi", `${ESKALASI[t]}.`, SISTEM, kini); }
        });
    }
    return naik;
}
async function bantuanTerbuka(id: readonly number[], x: Pick<typeof db, "select"> = db) {
    const per = new Map<number, { divisi: Divisi; status: string; pemintaId: string }[]>();
    if (id.length) for (const b of await x.select({ kasusId: B.kasusId, divisi: B.divisi, status: B.status, pemintaId: B.pemintaId }).from(B).where(and(inArray(B.kasusId, [...id]), eq(B.status, "diminta")))) {
        per.set(b.kasusId, [...(per.get(b.kasusId) ?? []), b]);
    }
    return per;
}

// ---- membaca
export type BarisKasus = Pick<Baris, "id" | "nomor" | "jenis" | "judul" | "divisi" | "principal" | "prioritas" | "status" | "picId" | "picNama" | "dibukaKe" | "tungguSiapa"> & {
    dibukaPada: string; selesaiPada: string | null; tenggat: string | null; tingkat: Tingkat; masalah: number; dokumen: number; serahKe: Divisi | null; bantuanKe: Divisi[];
    /** Yang perlu dilakukan akun ini: `kerja` = kasusnya sendiri (atau yang digantikan), `ambil` = antrean divisinya, `jawab` = penyerahan atau bantuan menunggu divisinya, `awasi` = lewat tenggat untuk kepala bagian. */
    untuk: "kerja" | "ambil" | "jawab" | "awasi" | null };
function ringkas(k: Baris, hitung: { masalah: number; dokumen: number }, bantuan: { divisi: Divisi; status: string; pemintaId: string }[], a: Aktor, petugas: readonly Petugas[], kini: Date, kal: Kalender): BarisKasus {
    const ganti = menggantikan(petugas, k.divisi, a.id, todayWita(kini)), x = { ...k, bantuan };
    const tingkat = eskalasi(k, kini, kal, bantuan.length);
    const untuk = k.status === "selesai" ? null : !periksaAksi(x, "terima_serah", a) || !periksaAksi(x, "jawab_bantuan", a) ? "jawab" as const
        : k.picId !== null && (k.picId === a.id || ganti.has(k.picId)) ? "kerja" as const : k.picId === null && !periksaAksi(x, "ambil", a, ganti) ? "ambil" as const : tingkat >= 2 && a.punya(IZIN_ATUR) ? "awasi" as const : null;
    return { id: k.id, nomor: k.nomor, jenis: k.jenis, judul: k.judul, divisi: k.divisi, principal: k.principal, prioritas: k.prioritas, status: k.status, picId: k.picId, picNama: k.picNama, dibukaKe: k.dibukaKe,
        tungguSiapa: k.tungguSiapa, dibukaPada: k.dibukaPada.toISOString(), selesaiPada: k.selesaiPada?.toISOString() ?? null, tenggat: tenggatAktif(k)?.toISOString() ?? null,
        tingkat, ...hitung, serahKe: k.serah?.divisi ?? null, bantuanKe: bantuan.map((b) => b.divisi), untuk };
}
async function hitungDokumen(id: readonly number[]) {
    const r = id.length ? await db.select({ id: D.kasusId, dokumen: sql<number>`count(*)::int`, masalah: sql<number>`(count(*) FILTER (WHERE ${D.status} = 'bermasalah'))::int` }).from(D).where(inArray(D.kasusId, [...id])).groupBy(D.kasusId) : [];
    return new Map(r.map((x) => [x.id, { dokumen: x.dokumen, masalah: x.masalah }]));
}
/** Kasus yang boleh dilihat akun ini, yang paling mendesak dulu. `selesai` = yang terakhir ditutup. */
export async function daftarKasus(a: Aktor, selesai = false, kini = new Date()): Promise<BarisKasus[]> {
    const semua = await (selesai ? db.select().from(K).where(eq(K.status, "selesai")).orderBy(desc(K.selesaiPada)).limit(SELESAI_MAKS) : db.select().from(K).where(ne(K.status, "selesai")));
    const [bantuan, kal, petugas] = await Promise.all([bantuanTerbuka(semua.map((k) => k.id)), kalender(kini), petugasSemua()]);
    const lihat = semua.filter((k) => bolehLihat({ ...k, bantuan: bantuan.get(k.id) ?? [] }, a)), hitung = await hitungDokumen(lihat.map((k) => k.id));
    const rows = lihat.map((k) => ringkas(k, hitung.get(k.id) ?? { masalah: 0, dokumen: 0 }, bantuan.get(k.id) ?? [], a, petugas, kini, kal(k.principal)));
    const urut = (x: BarisKasus) => PRIORITAS_SAH.indexOf(x.prioritas);
    return selesai ? rows : rows.sort((x, y) => (y.tingkat >= 2 ? 1 : 0) - (x.tingkat >= 2 ? 1 : 0) || urut(x) - urut(y) || (x.tenggat ?? "").localeCompare(y.tenggat ?? "") || x.id - y.id);
}
/** Angka Beranda: kasus yang menunggu tindakan akun ini; yang sedang menunggu pihak lain baru muncul di hari tindak lanjutnya. */
export const jumlahUntukSaya = async (a: Aktor) => (await daftarKasus(a)).filter((k) => k.untuk !== null && perluDilihat(k)).length;

/** Bagian mana menunggu bagian mana, dan berapa lama, 90 hari terakhir ditambah yang masih ditunggu (Q763). */
export async function hambatan(kini = new Date()): Promise<Hambatan[]> {
    const sejak = new Date(kini.getTime() - HARI_HAMBATAN * 86_400_000), [bantuan, lain, kal] = await Promise.all([
        db.select({ k: K, ke: B.divisi, status: B.status, mulai: B.dimintaPada, usai: B.ditutupPada }).from(B).innerJoin(K, eq(K.id, B.kasusId)).where(or(eq(B.status, "diminta"), gte(B.dimintaPada, sejak))),
        db.select().from(K).where(or(and(ne(K.status, "selesai"), or(isNotNull(K.serah), eq(K.tungguPihak, "eksternal"))), and(gt(K.tungguEksternal, 0), gte(K.dibukaPada, sejak)))), kalender(kini)]);
    const dasar = (k: Baris) => ({ kasusId: k.id, nomor: k.nomor, selesai: !masihBuka(k.status), dari: k.divisi });
    return susunHambatan([
        // Yang tidak perlu dijawab lagi karena kasusnya selesai lebih dulu bukan penantian yang terjawab, jadi tidak ikut rata-rata.
        ...bantuan.filter((b) => b.status !== "tidak_perlu").map((b) => ({ ...dasar(b.k), ke: b.ke, buka: b.status === "diminta", menit: menitKerja(b.mulai, b.usai ?? kini, kal(b.k.principal)) })),
        ...lain.flatMap((k) => { const serah = masihBuka(k.status) ? k.serah : null, luar = k.tungguPihak === "eksternal" && k.tungguSejak !== null, menit = k.tungguEksternal + (luar ? menitKerja(k.tungguSejak!, kini, kal(k.principal)) : 0);
            return [...(serah ? [{ ...dasar(k), ke: serah.divisi, buka: true, menit: menitKerja(new Date(serah.pada), kini, kal(k.principal)) }] : []), ...(luar || k.tungguEksternal > 0 ? [{ ...dasar(k), ke: "luar" as const, buka: luar, menit }] : [])]; }),
    ]);
}

const bolehPanduan = (k: Baris, a: Aktor) => k.status === "selesai" && (a.punya(IZIN_ATUR) || a.punya(izinDivisi(k.divisi)));
const adaPanduan = async (nomor: string) => (await db.select({ id: superAiPanduan.id }).from(superAiPanduan).where(eq(superAiPanduan.kode, nomor)).limit(1)).length > 0;
/** Penyelesaian kasus yang selesai menjadi rancangan panduan (Q745). Penanggung jawab panduan yang memeriksa dan mengesahkannya; satu kasus satu usulan. */
export async function usulPanduan(id: number, b: Isi, a: Aktor, kini = new Date()): Promise<Tolak | { nomor: string }> {
    const [k] = await db.select().from(K).where(eq(K.id, id)), bantuan = k ? await db.select().from(B).where(eq(B.kasusId, id)) : [];
    if (!k || !bolehLihat({ ...k, bantuan }, a)) return tolak(404, "Kasus tidak ditemukan, atau bukan untuk divisi Anda.");
    if (!bolehPanduan(k, a)) return k.status === "selesai" ? tolak(403, `Panduan dari kasus ini diusulkan ${DIVISI[k.divisi]} atau kepala bagian.`) : tolak(409, "Panduan diusulkan sesudah kasusnya selesai.");
    const h = await simpanPanduan({ nama: a.nama }, { kode: k.nomor, judul: b.judul, bagian: DIVISI[k.divisi], isi: b.isi, dokumen: `Kasus ${k.nomor}`, berlakuMulai: todayWita(kini) }, true);
    return "galat" in h ? h : { nomor: k.nomor };
}

export async function rincianKasus(id: number, a: Aktor, kini = new Date()) {
    const [k] = await db.select().from(K).where(eq(K.id, id));
    const bantuan = k ? await db.select().from(B).where(eq(B.kasusId, id)).orderBy(B.id) : [];
    // Divisi yang pernah membantu tetap bisa membaca hasilnya. Tidak ada dan tidak berhak dijawab sama.
    if (!k || !bolehLihat({ ...k, bantuan }, a)) return tolak(404, "Kasus tidak ditemukan, atau bukan untuk divisi Anda.");
    const [dokumen, riwayat, kal, petugas, hitung, pernah, [sapuan], panduan] = await Promise.all([
        db.select().from(D).where(eq(D.kasusId, id)).orderBy(sql`CASE ${D.status} WHEN 'bermasalah' THEN 0 WHEN 'dikecualikan' THEN 1 ELSE 2 END`, D.label).limit(DOKUMEN_MAKS),
        db.select().from(kasusEvent).where(eq(kasusEvent.kasusId, id)).orderBy(desc(kasusEvent.id)).limit(RIWAYAT_MAKS), kalender(kini), petugasSemua(), hitungDokumen([id]), pernahMengerjakan(id, a), db.select().from(S).where(eq(S.jenis, k.jenis)), bolehPanduan(k, a) ? adaPanduan(k.nomor) : null]);
    const buka = bantuan.filter((b) => b.status === "diminta"), ganti = menggantikan(petugas, k.divisi, a.id, todayWita(kini)), kk = kal(k.principal);
    const berjalan = k.tungguSejak ? menitKerja(k.tungguSejak, kini, kk) : 0, tunggu = { internal: k.tungguInternal, eksternal: k.tungguEksternal };
    if (k.tungguPihak) tunggu[k.tungguPihak] += berjalan;
    return { kasus: { ...ringkas(k, hitung.get(id) ?? { masalah: 0, dokumen: 0 }, buka, a, petugas, kini, kk), tungguPihak: k.tungguPihak, tindakLanjut: k.tindakLanjut?.toISOString() ?? null, serah: k.serah,
            /** Umur total tetap dihitung walau sedang menunggu (Q44). */
            umur: durasi(menitKerja(k.dibukaPada, k.selesaiPada ?? kini, kk)), menungguInternal: durasi(tunggu.internal), menungguEksternal: durasi(tunggu.eksternal) },
        dokumen: dokumen.map((d) => ({ ref: d.ref, label: d.label, rincian: d.rincian, tautan: d.tautan, status: d.status, kali: d.kali, munculPada: d.munculPada.toISOString(), pengecualian: d.pengecualian })),
        riwayat: riwayat.map((r) => ({ id: r.id, jenis: r.jenis, isi: r.isi, nama: r.nama, pada: r.pada.toISOString() })),
        bantuan: bantuan.map((b) => ({ id: b.id, divisi: b.divisi, permintaan: b.permintaan, pemintaNama: b.pemintaNama, status: b.status, jawaban: b.jawaban, penjawabNama: b.penjawabNama, dimintaPada: b.dimintaPada.toISOString(),
            bisaJawab: b.status === "diminta" && b.pemintaId !== a.id && a.punya(izinDivisi(b.divisi)) })),
        aksi: AKSI_SAH.filter((x) => periksaAksi({ ...k, bantuan: buka }, x, a, ganti) === null && (x !== "kecualikan" || !pernah)),
        pemeriksaan: { aktif: sapuan?.aktif ?? false, okPada: sapuan?.okPada?.toISOString() ?? null, galat: sapuan?.galat ?? null },
        calon: a.punya(IZIN_ATUR) && masihBuka(k.status) ? await calonPetugas(k.divisi) : [],
        /** null = akun ini tidak bisa mengusulkan panduan dari kasus ini. */
        panduan: panduan === null ? null : panduan ? "sudah" as const : "bisa" as const };
}
export type RincianKasus = Exclude<Awaited<ReturnType<typeof rincianKasus>>, Tolak>;

/** Akun yang grupnya memegang izin divisi itu. */
const calonPetugas = (divisi: Divisi, x: Pick<typeof db, "selectDistinct"> = db) => x.selectDistinct({ id: user.id, nama: user.name }).from(user).innerJoin(userGroup, eq(userGroup.userId, user.id))
    .innerJoin(groupPermission, eq(groupPermission.groupId, userGroup.groupId)).where(and(eq(groupPermission.permissionKey, izinDivisi(divisi)), sql`${user.banned} IS NOT TRUE`)).orderBy(user.name);
const petugasSah = async (id: string, divisi: Divisi) => (await calonPetugas(divisi)).find((c) => c.id === id)?.nama ?? null;
/** Yang pernah menjadi penanggung jawab saat kasusnya dikerjakan tidak memutus pengecualian dokumennya, walau kasusnya sudah dipindahkan ke orang lain. */
const pernahMengerjakan = async (id: number, a: Aktor, x: Pick<typeof db, "select"> = db) =>
    (await x.select({ id: kasusEvent.id }).from(kasusEvent).where(and(eq(kasusEvent.kasusId, id), eq(kasusEvent.pelaksana, a.id))).limit(1)).length > 0;

// ---- mengerjakan
export async function tindakKasus(id: number, aksi: Aksi, b: Isi, a: Aktor, kini = new Date()): Promise<Tolak | { nomor: string }> {
    const isi = teks(b.catatan), divisi = DIVISI_SAH.includes(b.divisi as Divisi) ? b.divisi as Divisi : null;
    if (!["ambil", "lanjut", "terima_serah", "tugaskan"].includes(aksi) && isi.length < TEKS_MIN) return tolak(400, `Tulis keterangannya, minimal ${TEKS_MIN} huruf.`);
    if (["minta_bantuan", "serahkan"].includes(aksi) && !divisi) return tolak(400, "Pilih divisi tujuannya.");
    const kal = await kalender(kini), petugas = await petugasSemua(), tujuan = aksi === "tugaskan" ? teks(b.userId, 100) : "";
    return db.transaction(async (tx): Promise<Tolak | { nomor: string }> => {
        const [k] = await tx.select().from(K).where(eq(K.id, id)).for("update");
        const bantuan = k ? await tx.select().from(B).where(and(eq(B.kasusId, id), eq(B.status, "diminta"))).orderBy(B.id) : [];
        if (!k || !bolehLihat({ ...k, bantuan }, a)) return tolak(404, "Kasus tidak ditemukan, atau bukan untuk divisi Anda.");
        const salah = periksaAksi({ ...k, bantuan }, aksi, a, menggantikan(petugas, k.divisi, a.id, todayWita(kini)));
        if (salah) return { galat: salah };
        const kk = kal(k.principal), ubah = (x: Partial<typeof kasus.$inferInsert>) => tx.update(K).set(x).where(eq(K.id, id));
        const pegang = { picId: a.id, picNama: a.nama, diresponsPada: k.diresponsPada ?? kini };
        // Selama menunggu, tenggat penyelesaian ikut mundur sebanyak jam kerja yang terpakai; lamanya dicatat per pihak (Q44).
        const usaiTunggu = () => {
            const n = k.tungguSejak ? menitKerja(k.tungguSejak, kini, kk) : 0;
            return { ...TANPA_TUNGGU, tenggatSelesai: tambahKerja(k.tenggatSelesai, n, kk), ...(k.tungguPihak === "internal" ? { tungguInternal: k.tungguInternal + n } : k.tungguPihak ? { tungguEksternal: k.tungguEksternal + n } : {}) };
        };
        let ket = isi;
        switch (aksi) {
            case "catatan": break;
            case "ambil":
                if (k.picId && k.picId !== a.id) ket = `Menggantikan ${k.picNama}.`;
                await ubah({ ...pegang, ...(k.status === "terbuka" ? { status: "dikerjakan" as const } : {}) });
                break;
            case "minta_bantuan":
                if (divisi === k.divisi) return tolak(400, "Pilih divisi lain. Untuk rekan satu divisi, pakai Serahkan.");
                if (bantuan.some((x) => x.divisi === divisi)) return tolak(409, `Permintaan ke ${DIVISI[divisi!]} masih menunggu jawaban.`);
                await tx.insert(B).values({ kasusId: id, divisi: divisi!, permintaan: isi, pemintaId: a.id, pemintaNama: a.nama, dimintaPada: kini });
                ket = `Ke ${DIVISI[divisi!]}: ${isi}`;
                break;
            case "jawab_bantuan": {
                const m = bantuan.find((x) => x.id === Number(b.bantuanId) && x.pemintaId !== a.id && a.punya(izinDivisi(x.divisi)));
                if (!m) return tolak(409, "Permintaan bantuan itu sudah dijawab atau bukan untuk divisi Anda. Muat ulang.");
                await tx.update(B).set({ status: "dijawab", jawaban: isi, penjawabId: a.id, penjawabNama: a.nama, ditutupPada: kini }).where(eq(B.id, m.id));
                ket = `Dari ${DIVISI[m.divisi]}: ${isi}`;
                break;
            }
            case "serahkan":
                await ubah({ serah: { divisi: divisi!, alasan: isi, oleh: a.id, nama: a.nama, pada: kini.toISOString() } });
                ket = `Ke ${DIVISI[divisi!]}: ${isi}`;
                break;
            case "terima_serah":
                await ubah({ ...pegang, divisi: k.serah!.divisi, serah: null, status: "dikerjakan", ...usaiTunggu() });
                ket = `Dari ${k.serah!.nama}, ${DIVISI[k.divisi]} ke ${DIVISI[k.serah!.divisi]}.`;
                break;
            case "tolak_serah": case "tarik_serah": await ubah({ serah: null }); break;
            case "tunggu": {
                const siapa = teks(b.siapa, 120), t = teks(b.tindakLanjut, 10), pihak = b.pihak === "internal" || b.pihak === "eksternal" ? b.pihak : null;
                const sampai = /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(`${t}T17:00:00+08:00`) : null;
                if (!pihak || siapa.length < 3) return tolak(400, "Isi siapa yang ditunggu, dan apakah pihak luar atau divisi sendiri.");
                if (!sampai || Number.isNaN(sampai.getTime()) || sampai <= kini || t > geser(todayWita(kini), 60)) return tolak(400, "Isi tanggal tindak lanjut, paling lama 60 hari dari sekarang.");
                await ubah({ status: "menunggu", tungguPihak: pihak, tungguSiapa: siapa, tungguSejak: kini, tindakLanjut: sampai });
                ket = `${siapa}, ditindaklanjuti ${t.split("-").reverse().join("/")}: ${isi}`;
                break;
            }
            case "lanjut": await ubah({ status: "dikerjakan", ...usaiTunggu() }); break;
            case "tugaskan": {
                const nama = await petugasSah(tujuan, k.divisi);
                if (!nama) return tolak(400, `Pilih petugas yang punya izin ${DIVISI[k.divisi]}.`);
                await ubah({ picId: tujuan, picNama: nama, picDipilih: true });
                ket = `${nama}${k.picNama ? `, sebelumnya ${k.picNama}` : ""}.${isi ? ` ${isi}` : ""}`;
                break;
            }
            case "prioritas": {
                const p = PRIORITAS_SAH.find((x) => x === b.prioritas);
                if (!p || p === k.prioritas) return tolak(400, "Pilih prioritas yang berbeda.");
                await ubah({ prioritas: p, prioritasManual: true, ...tenggat(p, kini, kk) });
                ket = `${PRIORITAS[k.prioritas].label} ke ${PRIORITAS[p].label}: ${isi}`;
                break;
            }
            // Pengecualian tidak menutup kasus, dan pembatalannya mengembalikan dokumen ke daftar yang dinilai: keduanya diputuskan pemeriksaan berikutnya (Q53).
            case "kecualikan": case "batal_kecuali": {
                if (aksi === "kecualikan" && await pernahMengerjakan(id, a, tx)) return tolak(403, "Anda pernah mengerjakan kasus ini, jadi pengecualiannya diputuskan kepala bagian lain.");
                const ref = teks(b.ref, 300), baru = aksi === "kecualikan" ? { status: "dikecualikan" as const, pengecualian: { oleh: a.id, nama: a.nama, alasan: isi, pada: kini.toISOString() } } : { status: "bermasalah" as const, pengecualian: null };
                const [d] = await tx.update(D).set(baru).where(and(eq(D.kasusId, id), eq(D.ref, ref), eq(D.status, aksi === "kecualikan" ? "bermasalah" : "dikecualikan"))).returning({ label: D.label });
                if (!d) return tolak(409, "Status dokumen ini sudah berubah. Muat ulang.");
                ket = `${d.label}: ${isi}`;
                if (k.status === "selesai") await ubah({ ...bukaLagi(k, kini), ...tenggat(k.prioritas, kini, kk) });
            }
        }
        await catat(tx, id, aksi, ket, a, kini);
        return { nomor: k.nomor };
    });
}

/** Tombol "Periksa ulang": sapuan jenis kasus itu sekarang juga, supaya petugas tidak menunggu jadwal. */
export async function periksaUlang(id: number, a: Aktor, kini = new Date()): Promise<Tolak | { nomor: string; selesai: boolean }> {
    const [k] = await db.select().from(K).where(eq(K.id, id));
    // Sama dengan rincianKasus: yang pernah membantu juga boleh memeriksa ulang.
    if (!k || !bolehLihat({ ...k, bantuan: await db.select().from(B).where(eq(B.kasusId, id)) }, a)) return tolak(404, "Kasus tidak ditemukan, atau bukan untuk divisi Anda.");
    const [s] = await db.select().from(S).where(eq(S.jenis, k.jenis));
    if (s?.cobaPada && kini.getTime() - s.cobaPada.getTime() < JEDA_PERIKSA_MS) return tolak(429, "Baru saja diperiksa. Coba lagi setengah menit lagi.");
    const h = await sapu(k.jenis, kini, undefined, { hanyaAktif: true });
    if ("galat" in h) return h;
    const [baru] = await db.select({ status: K.status }).from(K).where(eq(K.id, id));
    return { nomor: k.nomor, selesai: baru.status === "selesai" };
}

// ---- kepala bagian
export async function dataAtur(a: Aktor, kini = new Date()) {
    const [petugas, sapuan, terbuka, principal, ...calon] = await Promise.all([petugasSemua(), db.select().from(S), daftarKasus(a, false, kini), db.execute(sql`SELECT upper(btrim(principle)) AS p FROM jks_master WHERE is_active UNION SELECT upper(principal) FROM kasus WHERE principal <> '' ORDER BY 1`), ...DIVISI_SAH.map((d) => calonPetugas(d))]);
    const beban = new Map<string, { nama: string; terbuka: number; lewat: number; menunggu: number }>();
    for (const k of terbuka) {
        const kunci = k.picId ?? `antrean ${k.divisi}`, b = beban.get(kunci) ?? { nama: k.picNama ?? `Antrean ${DIVISI[k.divisi]}`, terbuka: 0, lewat: 0, menunggu: 0 };
        beban.set(kunci, { ...b, terbuka: b.terbuka + 1, lewat: b.lewat + +(k.tingkat >= 2), menunggu: b.menunggu + +(k.status === "menunggu") });
    }
    const s = new Map(sapuan.map((x) => [x.jenis, x]));
    return { petugas: petugas.map((p) => ({ id: p.id, divisi: p.divisi, principal: p.principal, userId: p.userId, nama: p.nama, penggantiId: p.penggantiId, penggantiNama: p.penggantiNama, penggantiDari: p.penggantiDari, penggantiSampai: p.penggantiSampai })),
        calon: Object.fromEntries(DIVISI_SAH.map((d, i) => [d, calon[i]])) as Record<Divisi, { id: string; nama: string }[]>, principal: (principal.rows as { p: string }[]).map((x) => x.p),
        /** Beban kerja per petugas (Q50), yang lewat tenggat dulu. */
        beban: [...beban.values()].sort((x, y) => y.lewat - x.lewat || y.terbuka - x.terbuka),
        sapuan: JENIS_SAH.map((j) => ({ jenis: j, aktif: s.get(j)?.aktif ?? false, okPada: s.get(j)?.okPada?.toISOString() ?? null, galat: s.get(j)?.galat ?? null, ubah: s.get(j)?.ubah ?? null })) };
}
export type DataAtur = Awaited<ReturnType<typeof dataAtur>>;

/** Petugas resmi satu divisi (principal kosong = semua). Pengganti wajib sudah punya izin divisinya: delegasi tidak menambah hak (Q41). */
export async function simpanPetugas(b: Isi, a: Aktor, kini = new Date()): Promise<Tolak | { id: number }> {
    const divisi = DIVISI_SAH.find((d) => d === b.divisi), principal = teks(b.principal, 60).toUpperCase(), userId = teks(b.userId, 100), penggantiId = teks(b.penggantiId, 100) || null;
    const dari = teks(b.dari, 10), sampai = teks(b.sampai, 10), tgl = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t));
    if (!divisi) return tolak(400, "Pilih divisinya.");
    if (penggantiId && (!tgl(dari) || !tgl(sampai) || dari > sampai || sampai > geser(todayWita(kini), 90))) return tolak(400, "Isi masa pengganti, paling lama 90 hari dari sekarang.");
    if (penggantiId === userId) return tolak(400, "Pengganti harus orang lain.");
    const [nama, penggantiNama] = await Promise.all([petugasSah(userId, divisi), penggantiId ? petugasSah(penggantiId, divisi) : null]);
    if (!nama || (penggantiId && !penggantiNama)) return tolak(400, `Petugas dan penggantinya harus sudah punya izin ${DIVISI[divisi]}.`);
    const isi = { userId, nama, penggantiId, penggantiNama, penggantiDari: penggantiId ? dari : null, penggantiSampai: penggantiId ? sampai : null, diubahOleh: a.id, diubahNama: a.nama, diubahPada: kini };
    return db.transaction(async (tx) => {
        await giliranPetugas(tx);
        const [p] = await tx.insert(P).values({ divisi, principal, ...isi }).onConflictDoUpdate({ target: [P.divisi, P.principal], set: isi }).returning({ id: P.id });
        await isiPetugas(tx, kini);
        await tulisJejak(tx, "kasus_petugas", `${divisi}|${principal}`, "simpan", a, { userId, nama, penggantiId, penggantiNama, dari: isi.penggantiDari, sampai: isi.penggantiSampai });
        return p;
    });
}
export async function hapusPetugas(id: number, a: Aktor, kini = new Date()): Promise<Tolak | { id: number }> {
    return db.transaction(async (tx) => {
        await giliranPetugas(tx);
        const [p] = await tx.delete(P).where(eq(P.id, id)).returning();
        if (!p) return tolak(404, "Petugas ini sudah dihapus. Muat ulang.");
        await isiPetugas(tx, kini);
        await tulisJejak(tx, "kasus_petugas", `${p.divisi}|${p.principal}`, "hapus", a, { userId: p.userId, nama: p.nama });
        return { id };
    });
}
/** Menyalakan langsung memeriksa sekali; menjeda wajib beralasan dan tidak menutup kasus yang sudah ada (Q842). `dilihat` = kasus baru di pratinjau yang disetujui kepala bagian (Q841). */
export async function aturSapuan(jenis: Jenis, aktif: boolean, alasan: string, a: Aktor, kini = new Date(), dilihat = 0): Promise<Tolak | { aktif: boolean }> {
    if (!aktif && DICATAT_ORANG.includes(jenis)) return tolak(409, `Pemeriksaan "${JENIS[jenis].label}" tidak bisa dijeda karena isinya dicatat langsung oleh orang.`);
    if (!aktif && alasan.length < TEKS_MIN) return tolak(400, `Tulis alasan menjeda, minimal ${TEKS_MIN} huruf.`);
    const ubah = { nama: a.nama, alasan, pada: kini.toISOString() };
    await db.transaction(async (tx) => {
        await tx.insert(S).values({ jenis, aktif, ubah }).onConflictDoUpdate({ target: S.jenis, set: { aktif, ubah } });
        await tulisJejak(tx, "kasus_sapuan", jenis, aktif ? "nyala" : "jeda", a, { alasan, dilihat });
    });
    if (aktif) {
        const h = await sapu(jenis, kini, undefined, { maks: Math.max(BARU_MAKS, dilihat) }).catch((e) => { console.error(`[kasus] pemeriksaan ${jenis} gagal`, sebabGalat(e)); return tolak(502, "Pemeriksaan sudah menyala, tetapi pemeriksaan pertamanya gagal. Sebabnya tertulis di daftar pemeriksaan."); });
        if ("galat" in h) return h;
    }
    return { aktif };
}

// ---- jadwal
const g = globalThis as unknown as { __jadwalKasus?: ReturnType<typeof setInterval>; __kasusJalan?: boolean };
/** Tiap 5 menit, 07.00-20.59 WITA: penempatan petugas, pemeriksaan yang menyala dan sudah waktunya satu per satu, lalu eskalasi. */
export async function putaranKasus(kini = new Date()): Promise<Jenis[]> {
    const jam = (kini.getUTCHours() + 8) % 24, jalan: Jenis[] = [];
    if (jam < 7 || jam > 20) return jalan;
    // Berdiri sendiri: masa pengganti tetap habis, dan izin tetap dicabut, walau pemeriksaannya dijeda atau sumbernya gagal.
    await db.transaction(async (tx) => { await giliranPetugas(tx); await isiPetugas(tx, kini); }).catch((e) => console.error("[kasus] penempatan petugas gagal", sebabGalat(e)));
    const nyala = await db.select().from(S).where(eq(S.aktif, true));
    for (const j of JENIS_SAH) {
        const s = nyala.find((x) => x.jenis === j);
        if (!s || (s.cobaPada && kini.getTime() - s.cobaPada.getTime() < JENIS[j].tiap * 60_000 - 30_000)) continue;
        jalan.push(j);
        await sapu(j, kini, undefined, { hanyaAktif: true }).catch((e) => console.error(`[kasus] pemeriksaan ${j} gagal`, sebabGalat(e)));
    }
    await catatEskalasi(kini);
    return jalan;
}
export function mulaiJadwalKasus() {
    if (g.__jadwalKasus) return;
    g.__jadwalKasus = setInterval(() => {
        if (g.__kasusJalan) return;
        g.__kasusJalan = true;
        void terjadwal("kasus", async () => { await putaranKasus(); return (await db.select({ jenis: S.jenis }).from(S).where(and(eq(S.aktif, true), isNotNull(S.galat)))).map((s) => JENIS[s.jenis].label); }).catch((e) => console.error("[kasus] jadwal gagal", sebabGalat(e))).finally(() => { g.__kasusJalan = false; });
    }, 5 * 60_000);
    g.__jadwalKasus.unref?.();
}
