/*
 * Tujuan: Form Tagihan (owner 11 Des 2026) untuk layar Incaso. GET ?tanggal -> { ok, tanggal, bolehUbah, form: FormTagihanSales[] } (hari ini:
 *   form disusun otomatis lebih dulu bila belum ada). POST { tanggal, formId, aksi: buang|pulihkan|kembali|batal_kembali, fakturId } atau
 *   { tanggal, formId, aksi: "tambah", nomor } -> { ok } | { tanggal, formId, aksi: "lengkapi" } -> { ok, ditambah } (hari ini saja) |
 *   { tanggal, formId, aksi: "kembali_semua", fakturIds } -> { ok, ditandai }: hanya nota yang tampil di layar (tiap Incaso memegang sales berbeda). GET juga `belumKembali`: nota yang masih dipegang salesman dari hari
 *   sebelumnya (P0.3 butir 2, aturan (a) owner 21 Des 2026; lib/form-kontrol/nota-db notaBelumKembali) dan `data` { sapuan, berlaku } = jam
 *   sisa tagihan terakhir dicocokkan dengan Accurate (owner 22 Des 2026; lib/sync bacaSapuanSisa).
 *   Owner 30 Des 2026 (disiapkan H-1): tanggal sampai batasFormTagihan boleh dibuka. GET tidak menyusun form mendatang; POST { tanggal, aksi: "siapkan" }
 *   yang menyusunnya. { tanggal, aksi: "lengkapi_semua", formIds } -> { ok, ditambah: { formId, nomor }[] }. Tanda kembali hanya sampai hari ini. GET juga
 *   `dipegangLain`: nota di form itu yang masih dipegang salesman lain.
 *   Owner 30 Des 2026 (akun Incaso, lib/form-kontrol/incaso-akun): akun yang dikaitkan hanya membaca dan mengubah nota bagiannya (403 BUKAN_BAGIAN_ANDA). GET lalu
 *   membawa `rebutan` yang sudah disaring dan `tersusun` (form tanggal itu ada, walau tidak ada bagiannya). Menyiapkan form tetap untuk semua salesman.
 * Caller: app/(dashboard)/tagihan-kunjungan/FormTagihan.tsx.
 * Dependensi: lib/rbac/resolve, lib/rbac (IZIN_TAGIHAN_KUNJUNGAN baca, IZIN_UBAH_FORM_TAGIHAN ubah), lib/form-kontrol/{nota-db,batas-form}, lib/beranda witaToday.
 * Side Effects: SELECT; tulis form_tagihan(+_nota) saja (tanpa DELETE). Tidak menulis ke Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_TAGIHAN_KUNJUNGAN, IZIN_UBAH_FORM_TAGIHAN } from "@/lib/rbac";
import { AKSI_NOTA_FORM, kembaliSemua, lengkapiFormTagihan, lengkapiNota, muatFormTagihan, notaBelumKembali, notaDipegangLain, pastikanFormTagihan, siapkanFormTagihan, tambahNotaForm, ubahNotaForm, type AksiNotaForm } from "@/lib/form-kontrol/nota-db";
import { batasIncaso, bolehForm, bolehNota, saringForm } from "@/lib/form-kontrol/incaso-akun";
import { batasFormTagihan } from "@/lib/form-kontrol/batas-form";
import { sapuanBerlaku } from "@/lib/form-kontrol/nota";
import { bacaSapuanSisa } from "@/lib/sync";
import { witaToday } from "@/lib/beranda";

const galat = (status: number, kode: string, error: string) => NextResponse.json({ ok: false, kode, error }, { status });
const idSah = (x: unknown): x is number[] => Array.isArray(x) && x.length > 0 && x.length <= 5000 && x.every((v) => Number.isSafeInteger(v) && Number(v) > 0);
const tanggalSah = (t: unknown): t is string => typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t);

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!IZIN_TAGIHAN_KUNJUNGAN.some((k) => gate.perms?.has(k))) return galat(403, "TIDAK_DIIZINKAN", "Akun Anda belum punya izin membuka form tagihan.");
    const hariIni = witaToday();
    const tanggal = new URL(req.url).searchParams.get("tanggal")?.trim() || hariIni;
    if (!tanggalSah(tanggal)) return galat(400, "INPUT_TIDAK_VALID", "Pilih tanggal yang benar.");
    try {
        if (tanggal > hariIni && tanggal > await batasFormTagihan(hariIni)) return galat(400, "INPUT_TIDAK_VALID", "Form Tagihan hanya bisa disiapkan sampai dua hari kerja ke depan.");
        if (tanggal === hariIni) await pastikanFormTagihan(tanggal);
        const batas = await batasIncaso(gate.session!.user.id, gate.perms);
        const [semua, belum, sapuan] = await Promise.all([muatFormTagihan(tanggal), notaBelumKembali(tanggal), bacaSapuanSisa().catch(() => null)]);
        // Hanya form yang masih bisa dikerjakan; tanggal lampau cukup riwayatnya.
        const dipegangLain = tanggal >= hariIni ? await notaDipegangLain(tanggal, semua) : [];
        const milik = <T extends { custCode: string; salesCode: string }>(rows: T[]) => batas ? rows.filter((n) => batas.milik(n.custCode, n.salesCode)) : rows;
        return NextResponse.json({ ok: true, tanggal, hariIni, bolehUbah: IZIN_UBAH_FORM_TAGIHAN.some((k) => gate.perms?.has(k)), tersusun: semua.length > 0, ...(batas ? saringForm(semua, batas) : { form: semua }),
            belumKembali: milik(belum), dipegangLain: milik(dipegangLain),
            data: { sapuan, berlaku: sapuanBerlaku(sapuan?.mulai) } });
    } catch (e) {
        console.error("[form-tagihan] GET", e);
        return galat(500, "FORM_GAGAL", "Form tagihan gagal dibaca.");
    }
}

export async function POST(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!IZIN_UBAH_FORM_TAGIHAN.some((k) => gate.perms?.has(k))) return galat(403, "TIDAK_DIIZINKAN", "Akun Anda hanya bisa melihat form tagihan.");
    const b = await req.json().catch(() => null) as Record<string, unknown> | null;
    const formId = Number(b?.formId), fakturId = Number(b?.fakturId), aksi = b?.aksi, semuaForm = aksi === "siapkan" || aksi === "lengkapi_semua";
    if (!b || !tanggalSah(b.tanggal) || (!semuaForm && (!Number.isSafeInteger(formId) || formId <= 0))) return galat(400, "INPUT_TIDAK_VALID", "Isian form tagihan tidak lengkap.");
    const oleh = gate.session!.user.name || gate.session!.user.id, hariIni = witaToday();
    const bukanBagian = () => galat(403, "BUKAN_BAGIAN_ANDA", "Nota ini dipegang Incaso lain. Muat ulang halaman.");
    try {
        const batas = await batasIncaso(gate.session!.user.id, gate.perms);
        if (aksi === "siapkan") {
            if (b.tanggal <= hariIni || b.tanggal > await batasFormTagihan(hariIni)) return galat(409, "DI_LUAR_BATAS", "Form Tagihan hanya bisa disiapkan sampai dua hari kerja ke depan.");
            await siapkanFormTagihan(b.tanggal, hariIni, oleh);
            return NextResponse.json({ ok: true });
        }
        if (aksi === "lengkapi_semua") {
            if (b.tanggal < hariIni) return galat(409, "SUDAH_LEWAT", "Form tanggal yang sudah lewat tidak bisa dilengkapi.");
            if (!idSah(b.formIds)) return galat(400, "INPUT_TIDAK_VALID", "Muat ulang halaman, lalu lengkapi lagi.");
            if (batas && !await bolehForm(batas, b.formIds)) return bukanBagian();
            const baru = await lengkapiNota(b.formIds, b.tanggal) ?? [];
            return NextResponse.json({ ok: true, ditambah: baru.filter((n) => !batas || batas.milik(n.custCode, n.salesCode)).map(({ formId, nomor }) => ({ formId, nomor })) });
        }
        if (aksi === "lengkapi") {
            // Nota rute yang belum ada di form (cache belum segar saat disusun / nota baru); hari ini atau form yang disiapkan H-1.
            if (b.tanggal < hariIni) return galat(409, "SUDAH_LEWAT", "Form tanggal yang sudah lewat tidak bisa dilengkapi.");
            if (batas && !await bolehForm(batas, [formId])) return bukanBagian();
            const n = await lengkapiFormTagihan(formId, b.tanggal);
            return n === null ? galat(404, "FORM_TIDAK_ADA", "Form tagihan tidak ditemukan.") : NextResponse.json({ ok: true, ditambah: n });
        }
        if ((aksi === "kembali_semua" || aksi === "kembali" || aksi === "batal_kembali") && b.tanggal > hariIni) return galat(409, "BELUM_HARINYA", "Nota di form ini belum dibawa salesman.");
        if (aksi === "kembali_semua") {
            // Salesman menyerahkan tumpukan notanya. Satu form bisa berisi nota milik dua Incaso, jadi yang ditandai hanya yang disebut layar.
            if (!idSah(b.fakturIds)) return galat(400, "INPUT_TIDAK_VALID", "Muat ulang halaman, lalu tandai lagi.");
            if (batas && !await bolehNota(batas, formId, b.fakturIds)) return bukanBagian();
            return NextResponse.json({ ok: true, ditandai: await kembaliSemua(formId, oleh, b.fakturIds) });
        }
        if (aksi === "tambah") {
            // Nota tambahan dibaca dari cache = keadaan SEKARANG, jadi bukan untuk form yang sudah lewat.
            if (b.tanggal < hariIni) return galat(409, "SUDAH_LEWAT", "Nota tidak bisa ditambah ke form tanggal yang sudah lewat.");
            const nomor = typeof b.nomor === "string" ? b.nomor.trim() : "";
            if (!nomor) return galat(400, "INPUT_TIDAK_VALID", "Isi nomor nota.");
            const salah = await tambahNotaForm(formId, nomor, b.tanggal, oleh, batas?.milik);
            return salah ? galat(409, "NOTA_TIDAK_DITAMBAH", salah) : NextResponse.json({ ok: true });
        }
        if (!AKSI_NOTA_FORM.includes(aksi as AksiNotaForm) || !Number.isSafeInteger(fakturId) || fakturId <= 0) {
            return galat(400, "INPUT_TIDAK_VALID", "Permintaan tidak dikenal. Muat ulang halaman.");
        }
        if (batas && !await bolehNota(batas, formId, [fakturId])) return bukanBagian();
        const n = await ubahNotaForm(aksi as AksiNotaForm, formId, fakturId, oleh);
        return n === 0 ? galat(404, "NOTA_TIDAK_ADA", aksi === "pulihkan" ? "Nota tidak ada di form ini, sudah dibawa form salesman lain hari itu, atau masih dipegang salesman lain (belum ditandai kembali)."
            : "Nota tidak ada di form ini.") : NextResponse.json({ ok: true });
    } catch (e) {
        console.error("[form-tagihan] POST", e);
        return galat(500, "FORM_GAGAL", "Form tagihan gagal diubah.");
    }
}
