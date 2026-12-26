/*
 * Tujuan: Form Tagihan (owner 11 Des 2026) untuk layar Incaso. GET ?tanggal -> { ok, tanggal, bolehUbah, form: FormTagihanSales[] } (hari ini:
 *   form disusun otomatis lebih dulu bila belum ada). POST { tanggal, formId, aksi: buang|pulihkan|kembali|batal_kembali, fakturId } atau
 *   { tanggal, formId, aksi: "tambah", nomor } -> { ok } | { tanggal, formId, aksi: "lengkapi" } -> { ok, ditambah } (hari ini saja) |
 *   { tanggal, formId, aksi: "kembali_semua", fakturIds } -> { ok, ditandai }: hanya nota yang tampil di layar (tiap Incaso memegang sales berbeda). GET juga `belumKembali`: nota yang masih dipegang salesman dari hari
 *   sebelumnya (P0.3 butir 2, aturan (a) owner 21 Des 2026; lib/form-kontrol/nota-db notaBelumKembali) dan `data` { sapuan, berlaku } = jam
 *   sisa tagihan terakhir dicocokkan dengan Accurate (owner 22 Des 2026; lib/sync bacaSapuanSisa).
 * Caller: app/(dashboard)/tagihan-kunjungan/FormTagihan.tsx.
 * Dependensi: lib/rbac/resolve, lib/rbac (IZIN_TAGIHAN_KUNJUNGAN baca, IZIN_UBAH_FORM_TAGIHAN ubah), lib/form-kontrol/nota-db, lib/beranda witaToday.
 * Side Effects: SELECT; tulis form_tagihan(+_nota) saja (tanpa DELETE). Tidak menulis ke Accurate.
 */
import { NextResponse } from "next/server";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_TAGIHAN_KUNJUNGAN, IZIN_UBAH_FORM_TAGIHAN } from "@/lib/rbac";
import { AKSI_NOTA_FORM, kembaliSemua, lengkapiFormTagihan, muatFormTagihan, notaBelumKembali, pastikanFormTagihan, tambahNotaForm, ubahNotaForm, type AksiNotaForm } from "@/lib/form-kontrol/nota-db";
import { sapuanBerlaku } from "@/lib/form-kontrol/nota";
import { bacaSapuanSisa } from "@/lib/sync";
import { witaToday } from "@/lib/beranda";

const galat = (status: number, kode: string, error: string) => NextResponse.json({ ok: false, kode, error }, { status });
const tanggalSah = (t: unknown) => typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t);

export async function GET(req: Request) {
    const gate = await resolveRequestPermissions(req);
    if (gate.response) return gate.response;
    if (!IZIN_TAGIHAN_KUNJUNGAN.some((k) => gate.perms?.has(k))) return galat(403, "TIDAK_DIIZINKAN", "Akun Anda belum punya izin membuka form tagihan.");
    const hariIni = witaToday();
    const tanggal = new URL(req.url).searchParams.get("tanggal")?.trim() || hariIni;
    if (!tanggalSah(tanggal) || tanggal > hariIni) return galat(400, "INPUT_TIDAK_VALID", "Pilih tanggal yang benar, paling lambat hari ini.");
    try {
        if (tanggal === hariIni) await pastikanFormTagihan(tanggal);
        const [form, belumKembali, sapuan] = await Promise.all([muatFormTagihan(tanggal), notaBelumKembali(tanggal), bacaSapuanSisa().catch(() => null)]);
        return NextResponse.json({ ok: true, tanggal, hariIni, bolehUbah: IZIN_UBAH_FORM_TAGIHAN.some((k) => gate.perms?.has(k)), form, belumKembali,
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
    const formId = Number(b?.formId), fakturId = Number(b?.fakturId), aksi = b?.aksi;
    if (!b || !tanggalSah(b.tanggal) || !Number.isSafeInteger(formId) || formId <= 0) return galat(400, "INPUT_TIDAK_VALID", "Isian form tagihan tidak lengkap.");
    const oleh = gate.session!.user.name || gate.session!.user.id;
    try {
        if (aksi === "lengkapi") {
            // Nota rute yang belum ada di form (cache belum segar saat disusun / nota baru hari ini); hanya form hari ini.
            if (b.tanggal !== witaToday()) return galat(409, "BUKAN_HARI_INI", "Form hanya bisa dilengkapi pada harinya sendiri.");
            const n = await lengkapiFormTagihan(formId, b.tanggal);
            return n === null ? galat(404, "FORM_TIDAK_ADA", "Form tagihan tidak ditemukan.") : NextResponse.json({ ok: true, ditambah: n });
        }
        if (aksi === "kembali_semua") {
            // Salesman menyerahkan tumpukan notanya. Satu form bisa berisi nota milik dua Incaso, jadi yang ditandai hanya yang disebut layar.
            const ids = Array.isArray(b.fakturIds) ? b.fakturIds : [];
            if (!ids.length || ids.length > 5000 || !ids.every((x) => Number.isSafeInteger(x) && Number(x) > 0)) return galat(400, "INPUT_TIDAK_VALID", "Muat ulang halaman, lalu tandai lagi.");
            return NextResponse.json({ ok: true, ditandai: await kembaliSemua(formId, oleh, ids as number[]) });
        }
        if (aksi === "tambah") {
            // Nota tambahan dibaca dari cache = keadaan SEKARANG, jadi hanya untuk form hari ini.
            if (b.tanggal !== witaToday()) return galat(409, "BUKAN_HARI_INI", "Nota hanya bisa ditambah ke form hari ini.");
            const nomor = typeof b.nomor === "string" ? b.nomor.trim() : "";
            if (!nomor) return galat(400, "INPUT_TIDAK_VALID", "Isi nomor nota.");
            const salah = await tambahNotaForm(formId, nomor, b.tanggal, oleh);
            return salah ? galat(409, "NOTA_TIDAK_DITAMBAH", salah) : NextResponse.json({ ok: true });
        }
        if (!AKSI_NOTA_FORM.includes(aksi as AksiNotaForm) || !Number.isSafeInteger(fakturId) || fakturId <= 0) {
            return galat(400, "INPUT_TIDAK_VALID", "Permintaan tidak dikenal. Muat ulang halaman.");
        }
        const n = await ubahNotaForm(aksi as AksiNotaForm, formId, fakturId, oleh);
        return n === 0 ? galat(404, "NOTA_TIDAK_ADA", aksi === "pulihkan" ? "Nota tidak ada di form ini, sudah dibawa form salesman lain hari itu, atau masih dipegang salesman lain (belum ditandai kembali)."
            : "Nota tidak ada di form ini.") : NextResponse.json({ ok: true });
    } catch (e) {
        console.error("[form-tagihan] POST", e);
        return galat(500, "FORM_GAGAL", "Form tagihan gagal diubah.");
    }
}
