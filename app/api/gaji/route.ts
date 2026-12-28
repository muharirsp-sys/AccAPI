/*
 * Tujuan: Gaji dan hak insentif (owner Q372-Q384, Q395-Q404). GET ?bagian=periode|isi|orang|banding|komponen|insentif|tertinggal|bagi|tanya, ?jumlah=1 untuk Beranda. POST { aksi, ... }; Excel dikirim sebagai form-data (data = JSON, berkas).
 * Caller: app/(dashboard)/gaji, app/(dashboard)/page.tsx (ubin). Dependensi: lib/gaji/*, lib/rbac/resolve. Izin: IZIN_GAJI; penghasilan milik sendiri dibaca lewat /api/saya, bukan di sini.
 * Main Functions: GET, POST. Side Effects: lihat lib/gaji/*; membuka nominal dicatat di hr.gaji_jejak. Tidak memanggil Accurate dan tidak mengirim uang.
 */
import { witaToday } from "@/lib/beranda";
import { BULAN } from "@/lib/gaji/aturan";
import { muatBanding } from "@/lib/gaji/banding";
import { masukGaji, muatPeriode, namaBulan, type AktorGaji, type Isian } from "@/lib/gaji/dasar";
import { lepasHak, pilihanBagi, selesaikanSelisih, setujuHak, tautkanPenerima, tertinggal } from "@/lib/gaji/insentif";
import { putusUsul, simpanKomponen, usulAturan, usulNilai } from "@/lib/gaji/komponen";
import { catatBuka, isiDaftar, isiInsentif, isiKomponen, isiOrang, isiPeriode, isiTanya, jumlahGaji } from "@/lib/gaji/lihat";
import { batalIsian, hitungPeriode, isiBulanan, jelaskan, koreksi, langkahGaji, nyatakanSama, simpanPeriode, tahanOrang } from "@/lib/gaji/periode";
import { jawabTanya } from "@/lib/gaji/saya";
import { simulasikan } from "@/lib/gaji/simulasi";
import { unggahGaji } from "@/lib/gaji/unggah";
import { id, tanggal, teks } from "@/lib/gudang/aturan";
import { bacaKiriman, galat, jawab } from "@/lib/hr/rute";
import { karyawanAkun } from "@/lib/hr/dasar";
import type { BerkasMasuk } from "@/lib/hr/orang";
import { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { sebabGalat } from "@/lib/sebab-galat";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
    try {
        const { response, a } = masukGaji(await resolveRequestPermissions(req));
        if (response) return response;
        const q = new URL(req.url).searchParams, hariIni = witaToday(), hak = { id: a.id, kelola: a.kelola, periksa: a.periksa, sahkan: a.sahkan, unduh: a.unduh, bayar: a.bayar, karyawan: null as string | null };
        if (q.get("jumlah") === "1") return jawab(await jumlahGaji(a));
        if (!a.lihat) return galat(403, "Akun Anda belum diberi izin melihat gaji.");
        hak.karyawan = (await karyawanAkun(a.id))?.id ?? null;
        const bulan = q.get("bulan") ?? "", sah = BULAN.test(bulan) && bulan >= "2020-01" && bulan <= hariIni.slice(0, 7), [y, m] = bulan.split("-").map(Number);
        switch (q.get("bagian") ?? "periode") {
            case "periode": await catatBuka(a, "buka_daftar", "Membuka daftar gajian", { sekali: true }); return jawab({ hariIni, hak, ...await isiDaftar() });
            case "isi": {
                const r = await isiPeriode(id(q.get("id")), hariIni);
                if (!r) return galat(404, "Periode gaji itu tidak ditemukan.");
                await catatBuka(a, "buka", `Membuka daftar gaji ${r.periode.nama}`, { periodeId: r.periode.id, sekali: true });
                return jawab({ hariIni, hak, ...r });
            }
            case "orang": {
                const p = id(q.get("id")), k = id(q.get("orang")), r = p && k ? await isiOrang(p, k, hariIni) : null;
                if (!r) return galat(404, "Data gaji itu tidak ditemukan.");
                await catatBuka(a, "buka_rinci", `Membuka rincian gaji ${r.karyawan.nama} ${r.periode.nama}`, { periodeId: p, karyawanId: k });
                return jawab({ hariIni, hak, ...r });
            }
            case "banding": {
                const p = await muatPeriode(id(q.get("id")));
                if (!p) return galat(404, "Periode gaji itu tidak ditemukan.");
                await catatBuka(a, "buka_banding", `Membuka perbandingan gaji ${namaBulan(p.bulan)}`, { periodeId: p.id, sekali: true });
                return jawab({ hariIni, hak, rows: await muatBanding(p.id) });
            }
            case "komponen": await catatBuka(a, "buka_nilai", "Membuka nilai komponen gaji", { sekali: true }); return jawab({ hariIni, hak, ...await isiKomponen(hariIni, a.id) });
            case "insentif": if (!sah) return galat(400, "Pilih bulan yang sudah berjalan."); await catatBuka(a, "buka_hak", "Membuka hak insentif", { sekali: true }); return jawab({ hariIni, hak, ...await isiInsentif(y, m, hariIni, a.id) });
            case "tertinggal": if (!sah) return galat(400, "Pilih bulan yang sudah berjalan."); await catatBuka(a, "buka_hak", "Membuka hak insentif", { sekali: true }); return jawab({ rows: await tertinggal(y, m, hariIni) });
            case "bagi": { const kode = teks(q.get("kode"), 80), principle = teks(q.get("principle"), 80); if (!sah || !kode || !principle) return galat(400, "Pilih insentif yang dibagi."); await catatBuka(a, "buka_hak", "Membuka hak insentif", { sekali: true }); return jawab(await pilihanBagi({ kode, principle, tahun: y, bulan: m }, tanggal(q.get("ganti")), hariIni)); }
            case "tanya": return a.kelola ? jawab({ hariIni, hak, rows: await isiTanya() }) : galat(403, "Pertanyaan slip dijawab penyusun gaji.");
        }
        return galat(400, "Bagian tidak dikenal.");
    } catch (e) { console.error("[gaji] baca", sebabGalat(e)); return galat(500, "Data gaji gagal dibaca."); }
}

type Tindakan = { boleh: (a: AktorGaji) => boolean; tolak: string; berkas?: true; jalan: (b: Isian, a: AktorGaji, hariIni: string, f: BerkasMasuk | null) => Promise<object> };
const kelola = { boleh: (a: AktorGaji) => a.kelola, tolak: "Tindakan ini hanya untuk penyusun gaji." }, periksa = { boleh: (a: AktorGaji) => a.periksa, tolak: "Tindakan ini hanya untuk pemeriksa gaji." }, sahkan = { boleh: (a: AktorGaji) => a.sahkan, tolak: "Tindakan ini hanya untuk yang mengesahkan gaji." };
/** Langkah dan putusan memeriksa izinnya sendiri, karena izinnya berbeda per langkah. */
const siapa = { boleh: (a: AktorGaji) => a.lihat, tolak: "Akun Anda belum diberi izin melihat gaji." };
const TINDAKAN: Record<string, Tindakan> = {
    komponen: { ...kelola, jalan: simpanKomponen }, aturan: { ...kelola, jalan: usulAturan }, nilai: { ...kelola, jalan: usulNilai }, putus: { ...siapa, jalan: putusUsul },
    periode: { ...kelola, jalan: simpanPeriode }, hitung: { ...kelola, jalan: hitungPeriode }, tahan: { ...kelola, jalan: tahanOrang }, jelaskan: { ...kelola, jalan: jelaskan }, langkah: { ...siapa, jalan: langkahGaji }, sama: { ...sahkan, jalan: nyatakanSama },
    isian: { ...kelola, jalan: isiBulanan }, koreksi: { ...kelola, jalan: koreksi }, batalIsian: { ...kelola, jalan: batalIsian }, unggah: { ...kelola, berkas: true, jalan: (b, a, h, f) => unggahGaji(b, f, a, h) },
    tautkan: { ...kelola, jalan: tautkanPenerima }, setujuHak: { ...periksa, jalan: setujuHak }, lepasHak: { ...periksa, jalan: lepasHak }, selisih: { ...periksa, jalan: selesaikanSelisih },
    jawab: { ...kelola, jalan: jawabTanya }, simulasi: { ...siapa, jalan: async (b, a) => { await catatBuka(a, "simulasi", "Menghitung simulasi gaji", { sekali: true }); return simulasikan(b); } },
};
export async function POST(req: Request) {
    try {
        const { response, a } = masukGaji(await resolveRequestPermissions(req));
        if (response) return response;
        const k = await bacaKiriman(req);
        if (k instanceof Response) return k;
        const aksi = k.b.aksi, t = typeof aksi === "string" && Object.hasOwn(TINDAKAN, aksi) ? TINDAKAN[aksi] : null;
        if (!t || (k.berkas && !t.berkas)) return galat(400, "Tindakan tidak dikenal.");
        return t.boleh(a) ? jawab(await t.jalan(k.b, a, witaToday(), k.berkas)) : galat(403, t.tolak);
    } catch (e) { console.error("[gaji] tulis", sebabGalat(e)); return galat(500, "Belum tersimpan. Muat ulang sebelum mencoba lagi."); }
}
