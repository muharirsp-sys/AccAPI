/*
 * Tujuan: Menghitung dampak kenaikan nilai komponen atau penambahan orang dari satu periode nyata (owner Q384). Tidak menyimpan apa pun. Caller: app/api/gaji. Uji: ./gaji-pg.test.ts. Dependensi: ./hitung, ./aturan andaikan. Main Functions: simulasikan. Side Effects: hanya SELECT.
 */
import { id as idSah, teks } from "@/lib/gudang/aturan";
import { andaikan, type Baris, type Ubahan } from "./aturan";
import { ASING, TIADA, muatPeriode, namaBulan, tolak, type Isian, type Tolak } from "./dasar";
import { hitungSatu, muatBahan } from "./hitung";

const biaya = (h: { hasil: number; beban: number }) => h.hasil + h.beban;
export async function simulasikan(v: Isian): Promise<object | Tolak> {
    const p = await muatPeriode(idSah(v.periodeId)), daftar = (x: unknown, n: number) => (Array.isArray(x) ? x as Isian[] : []).slice(0, n);
    if (!p) return TIADA;
    const ubah = daftar(v.ubah, 20).map((u): Ubahan => ({ komponenId: idSah(u.komponenId), jabatanId: u.jabatanId ? idSah(u.jabatanId) || "?" : "", jenis: teks(u.jenis, 10) as Ubahan["jenis"], nilai: typeof u.nilai === "number" && Number.isFinite(u.nilai) ? u.nilai : NaN })), tambah = daftar(v.tambah, 20).map((t) => ({ jabatanId: idSah(t.jabatanId), jumlah: typeof t.jumlah === "number" && Number.isInteger(t.jumlah) ? t.jumlah : 0 }));
    if (ubah.some((u) => !u.komponenId || !["persen", "tambah", "jadi"].includes(u.jenis)) || tambah.some((t) => !t.jabatanId)) return ASING;
    if (ubah.some((u) => Number.isNaN(u.nilai) || Math.abs(u.nilai) > 1e10 || (u.jenis === "persen" && u.nilai < -100) || (u.jenis === "jadi" && u.nilai < 0)) || tambah.some((t) => t.jumlah < 1 || t.jumlah > 500)) return tolak(400, "Ada angka yang belum diisi dengan benar.");
    if (!ubah.length && !tambah.length) return tolak(400, "Isi minimal satu perubahan.");
    const b = await muatBahan(p), tidakAda = ubah.find((u) => !b.komponen.some((k) => k.id === u.komponenId));
    if (tidakAda) return tolak(409, "Komponen itu tidak dipakai pada periode ini.");
    // Yang isinya tidak lewat nilai komponen hanya bisa diandaikan dalam persen; selain itu ubahannya tidak berpengaruh.
    const tanpaNilai = ubah.find((u) => u.jenis !== "persen" && !b.nilai.some((n) => n.komponenId === u.komponenId && n.nilai !== null));
    if (tanpaNilai) return tolak(400, `${b.komponen.find((k) => k.id === tanpaNilai.komponenId)?.nama} tidak punya nilai tetap, jadi hanya bisa diandaikan naik atau turun dalam persen.`);
    const orang = b.orang.map((o) => ({ bagian: o.bagian || "Bagian belum diisi", jabatanId: o.jabatanId, jabatan: o.jabatan, kini: hitungSatu(b, o).hasil, nanti: andaikan(b.komponen, b.nilai, b.masuk.get(o.id)!, ubah) })), kosong = { orang: 0, kini: 0, nanti: 0 };
    const bagian = new Map<string, typeof kosong>(), komponen = new Map<string, { kini: number; nanti: number }>(), hitungKomponen = (rows: readonly Baris[], sisi: "kini" | "nanti", kali = 1) => { for (const r of rows) if (r.golongan !== "potong") { const x = komponen.get(r.nama) ?? { kini: 0, nanti: 0 }; komponen.set(r.nama, { ...x, [sisi]: x[sisi] + r.nilai * kali }); } };
    const catat = (nama: string, x: Partial<typeof kosong>) => { const l = bagian.get(nama) ?? kosong; bagian.set(nama, { orang: l.orang + (x.orang ?? 0), kini: l.kini + (x.kini ?? 0), nanti: l.nanti + (x.nanti ?? 0) }); };
    for (const o of orang) { catat(o.bagian, { orang: 1, kini: biaya(o.kini), nanti: biaya(o.nanti) }); hitungKomponen(o.kini.baris, "kini"); hitungKomponen(o.nanti.baris, "nanti"); }
    const baru: { jabatan: string; jumlah: number; rata: number }[] = [];
    for (const t of tambah) {
        const contoh = orang.filter((o) => o.jabatanId === t.jabatanId && biaya(o.nanti) > 0);
        if (!contoh.length) return tolak(409, "Belum ada orang bergaji di jabatan itu, jadi biayanya belum bisa diperkirakan.");
        const rata = Math.round(contoh.reduce((s, o) => s + biaya(o.nanti), 0) / contoh.length); baru.push({ jabatan: contoh[0].jabatan, jumlah: t.jumlah, rata });
        catat(contoh[0].bagian, { orang: t.jumlah, nanti: rata * t.jumlah }); for (const o of contoh) hitungKomponen(o.nanti.baris, "nanti", t.jumlah / contoh.length);
    }
    const jumlah = (k: "kini" | "nanti") => [...bagian.values()].reduce((s, x) => s + x[k], 0);
    return { dasar: namaBulan(p.bulan), kini: jumlah("kini"), nanti: jumlah("nanti"), orang: orang.length, tambahan: baru, bagian: [...bagian].map(([nama, x]) => ({ nama, ...x })).sort((x, y) => y.nanti - x.nanti), komponen: [...komponen].map(([nama, x]) => ({ nama, kini: Math.round(x.kini), nanti: Math.round(x.nanti) })).filter((x) => x.kini !== x.nanti) };
}
