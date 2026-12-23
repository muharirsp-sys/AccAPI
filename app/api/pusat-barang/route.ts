/*
 * Tujuan: Pusat Barang (P1.2, owner Q94-Q94B, Q99-Q99A, Q155, Q160-Q160C, Q600, Q1157-Q1158). GET = ringkasan dan izin; ?bagian=<nama> = isi satu bagian;
 *   ?barang=<teks> = pilihan barang Accurate; ?keadaan=<id> = nama dan stok per gudang langsung dari Accurate. POST { aksi, ... } = satu tindakan.
 * Caller: app/(dashboard)/pusat-barang. Dependensi: lib/pusat-barang/db, lib/principal/tulis (jawabGalat), lib/rbac/resolve. Izin: IZIN_PB; siapa boleh apa = AKSI. Semua bagian boleh dibaca pemegang izin Pusat Barang apa pun: gudang dan BD juga bekerja di layar ini.
 * Main Functions: GET, POST. Side Effects: tulis tabel barang_* dan principal_mapping; aksi "ganti_jalankan" menulis nama barang ke Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_PB, IZIN_PB_SEMUA } from "@/lib/pusat-barang/aturan";
import * as pb from "@/lib/pusat-barang/db";
import { jawabGalat } from "@/lib/principal/tulis";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";

const galat = (status: number, error: string, kode = "DITOLAK") => NextResponse.json({ ok: false, kode, error }, { status });
const BAGIAN = {
    mapping: pb.mappingRusak, asing: pb.kodeAsing, sementara: pb.daftarSementara, kemasan: pb.daftarKemasan, ganti: pb.daftarGanti, kelompok: pb.daftarKelompok, relasi: pb.daftarRelasi, principal: pb.daftarPrincipal,
} as const;
type Isi = { t: (k: string) => string; n: (k: string) => number | null; id: number; b: Record<string, unknown> };
/** Izin tiap tindakan. "cek" hanya membaca, jadi cukup izin Pusat Barang apa pun. */
const AKSI: Record<string, { izin: string | null; jalan: (x: Isi, a: pb.Aktor) => Promise<object> }> = {
    cek: { izin: null, jalan: (x) => pb.cekBarang({ principal: x.t("principal"), nama: x.t("nama"), barcode: x.t("barcode"), kodePrincipal: x.t("kodePrincipal"), isi: x.n("isi"), harga: x.n("harga") }) },
    mapping_ganti: { izin: IZIN_PB.sahkan, jalan: (x, a) => pb.gantiKode({ principal: x.t("principal"), sourceCode: x.t("sourceCode"), targetLama: x.t("targetLama"), itemNo: x.t("itemNo"), alasan: x.t("alasan") }, a) },
    mapping_hapus: { izin: IZIN_PB.sahkan, jalan: (x, a) => pb.hapusMapping({ principal: x.t("principal"), kode: Array.isArray(x.b.kode) ? x.b.kode.map(String) : [], alasan: x.t("alasan") }, a) },
    sementara_buat: { izin: IZIN_PB.usul, jalan: (x, a) => pb.buatSementara({ principal: x.t("principal"), kodePrincipal: x.t("kodePrincipal"), nama: x.t("nama"), barcode: x.t("barcode"), satuan: x.t("satuan"), isiKarton: x.n("isiKarton"), harga: x.n("harga"), keterangan: x.t("keterangan") }, a) },
    sementara_putus: { izin: IZIN_PB.sahkan, jalan: (x, a) => pb.putusSementara({ id: x.id, keputusan: x.t("keputusan"), itemNo: x.t("itemNo"), satuan: x.t("satuan"), isiKarton: x.n("isiKarton"), catatan: x.t("catatan") }, a) },
    kemasan_buat: { izin: IZIN_PB.usul, jalan: (x, a) => pb.buatKemasan({ itemNo: x.t("itemNo"), principal: x.t("principal"), kodePrincipal: x.t("kodePrincipal"), nama: x.t("nama"), barcode: x.t("barcode"), isiKarton: x.n("isiKarton"), berlakuSejak: x.t("berlakuSejak"), catatan: x.t("catatan") }, a) },
    kemasan_putus: { izin: IZIN_PB.sahkan, jalan: (x, a) => pb.putusKemasan({ id: x.id, keputusan: x.t("keputusan"), catatan: x.t("catatan") }, a) },
    ganti_usul: { izin: IZIN_PB.usul, jalan: (x, a) => pb.usulGanti({ itemNo: x.t("itemNo"), namaBaru: x.t("namaBaru"), alasan: x.t("alasan") }, a) },
    ganti_putus: { izin: IZIN_PB.sahkan, jalan: (x, a) => pb.putusGanti({ id: x.id, keputusan: x.t("keputusan"), catatan: x.t("catatan") }, a) },
    ganti_cek: { izin: IZIN_PB.gudang, jalan: (x, a) => pb.catatSisa({ id: x.id, gudang: x.t("gudang"), sisa: x.n("sisa") ?? NaN, bersih: x.b.bersih === true, catatan: x.t("catatan") }, a) },
    ganti_jalankan: { izin: IZIN_PB.gantiNama, jalan: (x, a) => pb.jalankanGanti(x.id, a) },
    ganti_periksa: { izin: IZIN_PB.gantiNama, jalan: (x, a) => pb.periksaLagi(x.id, a) },
    ganti_otomatis: { izin: IZIN_PB.gantiNama, jalan: (x, a) => pb.aturOtomatis(x.b.nyala === true, x.t("alasan"), a) },
    kelompok_putus: { izin: IZIN_PB.relasi, jalan: (x, a) => pb.putusKelompok({ principal: x.t("principal"), jenis: x.t("jenis"), keputusan: x.t("keputusan"), catatan: x.t("catatan") }, a) },
    relasi_putus: { izin: IZIN_PB.relasi, jalan: (x, a) => pb.putusRelasi({ id: Array.isArray(x.b.id) ? x.b.id.map(Number) : [], keputusan: x.t("keputusan"), catatan: x.t("catatan") }, a) },
};

async function masuk(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return { response: gate.response };
    if (!IZIN_PB_SEMUA.some((k) => gate.perms.has(k))) return { response: galat(403, "Akun Anda belum diberi izin Pusat Barang. Hubungi Admin.") };
    const u = gate.session.user;
    return { perms: gate.perms as ReadonlySet<string>, aktor: { id: u.id, nama: u.name ?? u.id } };
}

export async function GET(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const q = new URL(req.url).searchParams, bagian = q.get("bagian"), keadaan = q.get("keadaan"), barang = q.get("barang");
    try {
        if (barang !== null) return NextResponse.json({ ok: true, rows: await pb.cariKode(barang) });
        if (keadaan !== null) {
            if (!/^\d{1,15}$/.test(keadaan)) return galat(400, "Nomor rencana tidak valid.");
            const h = await pb.keadaanGanti(Number(keadaan));
            return "galat" in h ? galat(h.galat.status, h.galat.error, h.galat.kode) : NextResponse.json({ ok: true, ...h });
        }
        if (bagian === null) return NextResponse.json({ ok: true, ringkas: await pb.ringkasan(), otomatis: await pb.otomatisNyala(), izin: IZIN_PB_SEMUA.filter((k) => g.perms.has(k)) });
        if (!Object.hasOwn(BAGIAN, bagian)) return galat(400, "Bagian tidak dikenal.");
        return NextResponse.json({ ok: true, rows: await BAGIAN[bagian as keyof typeof BAGIAN]() });
    } catch (e) { console.error("[pusat-barang] baca", sebabGalat(e)); return galat(500, "Data Pusat Barang gagal dibaca.", "GAGAL"); }
}

export async function POST(req: Request) {
    const g = await masuk(req);
    if (g.response) return g.response;
    const b = await req.json().catch(() => null) as Record<string, unknown> | null, nama = String(b?.aksi ?? "");
    if (!b || !Object.hasOwn(AKSI, nama)) return galat(400, "Tindakan tidak dikenal.");
    const { izin, jalan } = AKSI[nama], id = typeof b.id === "number" && Number.isSafeInteger(b.id) ? b.id : 0;
    if (izin && !g.perms.has(izin)) return galat(403, "Akun Anda tidak punya izin untuk tindakan ini.");
    const t = (k: string) => typeof b[k] === "string" ? (b[k] as string).slice(0, 1000) : "";
    const n = (k: string) => typeof b[k] === "number" && Number.isFinite(b[k]) ? b[k] as number : null;
    try {
        const h = await jalan({ t, n, id, b }, g.aktor);
        if ("galat" in h) { const x = (h as pb.Tolak).galat; return galat(x.status, x.error, x.kode); }
        return NextResponse.json({ ok: true, ...h });
    } catch (e) {
        if (nama !== "ganti_jalankan") return jawabGalat(e, `pusat-barang ${nama}`);
        console.error("[pusat-barang] ganti nama", sebabGalat(e));
        return galat(500, "Hasilnya belum pasti. Muat ulang dan pakai Periksa lagi sebelum mengulang.", "TIDAK_PASTI");
    }
}
