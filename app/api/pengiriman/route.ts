/*
 * Tujuan: Pengiriman (owner Q174-Q190, Q1071, Q1074, Q1075). GET ?bagian=perjalanan|tindak|uang|susun, ?jumlah=1 (Beranda), ?faktur=<tanggal>|ulang, ?id=<perjalanan>, ?jalan=1 (perjalanan driver ini).
 *   POST { aksi, ... } = satu tindakan. Hasil di toko beserta fotonya lewat ./hasil.
 * Caller: app/(dashboard)/pengiriman/**. Dependensi: lib/pengiriman/{aturan,db}, lib/rbac/resolve.
 * Izin: susunan, penutupan, dan pembetulan = pengiriman.atur; berangkat dan kembali = driver perjalanannya atau atur; hitung barang = pengiriman.gudang; uang COD = kasir.catat; nota asli = pelunasan.kirim.
 * Main Functions: GET, POST. Side Effects: tulis kirim_*, srb.perjalanan_id, jejak audit. Tidak memanggil dan tidak mengubah Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { witaToday } from "@/lib/beranda";
import type { GalatOrder } from "@/lib/order-cabang";
import { IZIN_COD, IZIN_JALAN, IZIN_KIRIM, IZIN_NOTA_INCASO, IZIN_PENGIRIMAN, type NotaAsli } from "@/lib/pengiriman/aturan";
import * as kirim from "@/lib/pengiriman/db";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const galat = (status: number, error: string, kode = "DITOLAK") => NextResponse.json({ ok: false, kode, error }, { status });
const jawab = (h: object) => { const g = (h as { galat?: GalatOrder }).galat; return g ? galat(g.status, g.error, g.kode) : NextResponse.json({ ok: true, ...h }); };
const TANPA_IZIN = () => galat(403, "Akun Anda belum diberi izin untuk tindakan ini. Hubungi Admin.");

async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    const u = gate.session.user, izin = gate.perms as ReadonlySet<string>;
    return { a: { id: u.id, nama: u.name ?? u.id, izin }, punya: (...k: readonly string[]) => k.some((x) => izin.has(x)) };
}

export async function GET(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const q = new URL(req.url).searchParams, hariIni = witaToday(), bagian = q.get("bagian"), faktur = q.get("faktur"), id = Number(q.get("id"));
    try {
        if (q.get("jumlah") !== null) return g.punya(...IZIN_PENGIRIMAN, IZIN_KIRIM.driver) ? jawab(await kirim.hitungTugas(g.a, hariIni)) : TANPA_IZIN();
        if (q.get("jalan") !== null) return g.punya(...IZIN_JALAN) ? jawab({ hariIni, saya: g.a.id, dibaca: new Date().toISOString(), perjalanan: await kirim.perjalananDriver(g.a.id, hariIni) }) : TANPA_IZIN();
        if (!g.punya(...IZIN_PENGIRIMAN)) return TANPA_IZIN();
        const atur = g.punya(IZIN_KIRIM.atur), petugas = g.punya(IZIN_KIRIM.lihat, IZIN_KIRIM.atur, IZIN_KIRIM.gudang);
        if (faktur !== null) return !atur ? TANPA_IZIN() : faktur !== "ulang" && !/^\d{4}-\d{2}-\d{2}$/.test(faktur) ? galat(400, "Tanggal faktur tidak terbaca.") : jawab({ faktur: await kirim.daftarFaktur(faktur === "ulang" ? null : faktur) });
        if (q.get("id") !== null) return !petugas ? TANPA_IZIN() : Number.isSafeInteger(id) && id > 0 ? jawab(await kirim.rincianPerjalanan(id)) : galat(404, "Perjalanan tidak ditemukan.");
        if (bagian === "susun") return atur ? jawab(await kirim.dataSusun()) : TANPA_IZIN();
        if (bagian === "tindak") return petugas ? jawab({ tindak: await kirim.tindakLanjut() }) : TANPA_IZIN();
        if (bagian === "uang") return jawab({ uang: await kirim.notaDanUang() });
        const izin = [...IZIN_PENGIRIMAN, IZIN_KIRIM.driver].filter((k) => g.punya(k));
        return jawab({ izin, hariIni, perjalanan: petugas ? await kirim.daftarPerjalanan(hariIni) : [] });
    } catch (e) { console.error("[pengiriman] baca", sebabGalat(e)); return galat(500, "Data pengiriman gagal dibaca.", "GAGAL"); }
}

const teks = (v: unknown) => (typeof v === "string" ? v : "");
const angka = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is number => Number.isSafeInteger(x) && x > 0) : []);
const objek = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null) : []);
export async function POST(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null, aksi = teks(b?.aksi), id = Number.isSafeInteger(b?.id) ? b!.id as number : 0, { a, punya } = g, hariIni = witaToday();
    if (!b) return galat(400, "Isian tidak terbaca.");
    const barang = objek(b.barang).map((x) => ({ baris: Number(x.baris), diterima: typeof x.diterima === "number" ? x.diterima : NaN, alasan: teks(x.alasan) || null }));
    const TINDAKAN: Record<string, [readonly string[], () => Promise<object>]> = {
        kendaraan: [[IZIN_KIRIM.atur], () => kirim.simpanKendaraan({ ...b, id: id || undefined }, a)],
        simpan: [[IZIN_KIRIM.atur], () => kirim.simpanPerjalanan({ ...b, id: id || undefined }, a, hariIni)],
        muat: [[IZIN_KIRIM.atur], () => kirim.tambahNota(id, angka(b.faktur), a)],
        keluarkan: [[IZIN_KIRIM.atur], () => kirim.lepasNota(id, angka(b.nota), a)],
        cod: [[IZIN_KIRIM.atur], () => kirim.aturCod(id, b.cod === true, a)],
        srb: [[IZIN_KIRIM.atur], () => kirim.pasangSrb(id, Number(b.srbId) || 0, b.pasang === true, a)],
        batalkan: [[IZIN_KIRIM.atur], () => kirim.batalkan(id, teks(b.alasan), a)],
        berangkat: [IZIN_JALAN, () => kirim.berangkat(id, a)],
        kembali: [[...IZIN_JALAN, IZIN_KIRIM.gudang], () => kirim.kembali(id, a)],
        isi_terima: [[IZIN_KIRIM.atur], () => kirim.isiTerima(id, barang, a)],
        batal_hasil: [[IZIN_KIRIM.atur], () => kirim.batalHasil(id, teks(b.alasan), a)],
        tindak: [[IZIN_KIRIM.atur], () => kirim.selesaiTindak(id, teks(b.catatan), a)],
        terima_gudang: [[IZIN_KIRIM.gudang, IZIN_KIRIM.atur], () => kirim.terimaGudang(id, {
            barang: objek(b.fisik).map((x) => ({ notaId: Number(x.notaId), baris: Number(x.baris), fisik: typeof x.fisik === "number" ? x.fisik : NaN })),
            nota: objek(b.nota).map((x) => ({ id: Number(x.id), status: teks(x.status) as NotaAsli, catatan: teks(x.catatan) })) }, a)],
        tutup: [[IZIN_KIRIM.atur], () => kirim.tutup(id, b.kecuali && typeof b.kecuali === "object" ? { penanggungJawab: teks((b.kecuali as Record<string, unknown>).penanggungJawab), alasan: teks((b.kecuali as Record<string, unknown>).alasan) } : null, a)],
        terima_kasir: [[IZIN_COD], () => kirim.terimaKasir(angka(b.nota), a)],
        terima_incaso: [[IZIN_NOTA_INCASO], () => kirim.terimaIncaso(angka(b.nota), a)],
    };
    const t = Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null;
    if (!t) return galat(400, "Tindakan tidak dikenal.");
    if (!punya(...t[0])) return TANPA_IZIN();
    try { return jawab(await t[1]()); }
    catch (e) { console.error("[pengiriman]", aksi, sebabGalat(e)); return galat(500, "Belum tersimpan. Coba lagi.", "GAGAL"); }
}
