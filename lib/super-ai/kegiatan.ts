/*
 * Tujuan: Kerja harian Sales di SuPer AI (owner 31 Des 2026: "SuPer AI analisa hasil kerja sales"): membaca hari dan pokok yang ditanya, lalu menyusun jawaban dari hitungan kunjungan.
 *   Jadwal yang diganti atau tidak tercatat pada hari itu tidak dipakai menilai orang; hari libur tidak menagih check-in.
 * Caller: ./kegiatan-db. Dependensi: ./aturan (rapikan), ./hasil (penulis angka), lib/form-kontrol/{constants,saran-stok}. Main Functions: rentangTanya, fokusTanya, susunKegiatan.
 * Side Effects: tidak ada (murni). Uji: ./kegiatan.test.ts. Nama dan rupiah tidak ikut ke `fakta` (yang dikirim ke AI).
 */
import { NO_ORDER_REASONS, labelAlasanTagih } from "@/lib/form-kontrol/constants";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { rapikan } from "./aturan";
import { angka, rupiah, tanggal, type Hasil } from "./hasil";

export const MAKS_HARI = 7;
const KATA_ANGKA = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh"];
/** Hari yang ditanya, lama ke baru; bawaannya hari ini. "2 hari ini" = kemarin dan hari ini. Lebih dari `MAKS_HARI` dipotong dan disebut. */
export function rentangTanya(tanya: string, hariIni: string): { hari: string[]; terpotong: boolean } {
    const n = rapikan(tanya), mundur = (jumlah: number) => ({ hari: Array.from({ length: Math.min(jumlah, MAKS_HARI) }, (_, i, x = Math.min(jumlah, MAKS_HARI)) => tambahHari(hariIni, i - x + 1)), terpotong: jumlah > MAKS_HARI });
    const sebut = n.match(/\b(?:tanggal|tgl) (\d{1,2})\b/), jumlah = n.match(/\b(\d{1,3}|satu|dua|tiga|empat|lima|enam|tujuh) hari\b/);
    if (sebut) for (let i = 0; i < 31; i++) { const t = tambahHari(hariIni, -i); if (Number(t.slice(8)) === Number(sebut[1])) return { hari: [t], terpotong: false }; }
    if (jumlah) return mundur(Math.max(1, Number(jumlah[1]) || KATA_ANGKA.indexOf(jumlah[1])));
    if (/\bkemarin\b/.test(n)) return /\b(hari ini|sekarang)\b/.test(n) ? mundur(2) : { hari: [tambahHari(hariIni, -1)], terpotong: false };
    if (/\b(minggu|pekan) ini\b/.test(n)) return mundur(((new Date(`${hariIni}T00:00:00Z`).getUTCDay() + 6) % 7) + 1);
    return mundur(/\b(seminggu|sepekan)\b/.test(n) ? 7 : /\b(bulan ini|sebulan)\b/.test(n) ? 31 : 1);
}
export type Fokus = "umum" | "belum" | "order" | "tagihan";
export function fokusTanya(tanya: string): Fokus {
    const n = rapikan(tanya);
    if (/\b(belum|belom|blm|tidak)( ada)? (check|cek)[ -]?in\b/.test(n)) return "belum";
    if (/\b(analis\w*|hasil kerja\w*|kegiatan)\b/.test(n)) return "umum";
    return /tagih/.test(n) ? "tagihan" : /\border(an)?\b/.test(n) ? "order" : "umum";
}

/** Kunjungan dengan hari, Sales, dan alasan yang sama. Satu toko satu kunjungan walau principalnya beberapa. `n` semua yang check-in; `luar` = di luar rute. */
export type Kelompok = { tanggal: string; kode: string; /** kode alasan tidak order */ alasan: string | null; /** kode alasan tidak tertagih */ tagih: string | null;
    n: number; luar: number; pesan: number; tidak: number; selesai: number; singkat: number; singkatPesan: number; tertagih: number; nominal: number };
export type Orang = { kode: string; nama: string; spv: string | null };
/** `sah` false = jadwal diganti pada hari itu atau tidak tercatat, jadi persentasenya tidak dihitung. `terjadwal` kosong pada hari libur. */
export type HariJadwal = { tanggal: string; terjadwal: ReadonlyMap<string, number>; sah: boolean };
export type BahanKegiatan = { hari: readonly HariJadwal[]; hariIni: string; /** jam baca WITA, "14.05" */ jam: string; orang: readonly Orang[]; kelompok: readonly Kelompok[];
    /** true = yang bertanya membawahi Sales; false = Sales menanyakan dirinya. */ tim: boolean; /** Sales atau tim yang disebut di pertanyaan; "" = semua. */ sebut: string; fokus: Fokus; terpotong: boolean };

const LABEL = new Map<string, string>(NO_ORDER_REASONS.map((r) => [r.reasonCode, r.label]));
const persen = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0), jumlah = (x: readonly Kelompok[], f: (k: Kelompok) => number) => x.reduce((a, k) => a + f(k), 0);
const terbanyak = (x: readonly Kelompok[], f: (k: Kelompok) => string | null) => {
    const m = new Map<string, number>();
    for (const k of x) { const a = f(k); if (a !== null) m.set(a, (m.get(a) ?? 0) + k.n); }
    return [...m].map(([label, n]) => ({ label, n })).sort((a, z) => z.n - a.n || a.label.localeCompare(z.label, "id"));
};
const alasanOrder = (k: Kelompok) => (k.alasan === null ? null : LABEL.get(k.alasan) ?? "Belum ditulis"), alasanTagih = (k: Kelompok) => (k.tagih === null ? null : labelAlasanTagih(k.tagih).replace(/ \(.*\)$/, ""));

export function susunKegiatan(b: BahanKegiatan): Pick<Hasil, "kalimat" | "peringatan"> & Partial<Pick<Hasil, "tabel" | "fakta" | "kandidat">> {
    const akhir = b.hari.at(-1)!, satu = b.hari.length === 1, semua = b.kelompok, pada = (t: string) => (t === b.hariIni ? `hari ini sampai pukul ${b.jam}` : `pada ${tanggal(t)}`);
    const kapan = satu ? pada(akhir.tanggal) : `${tanggal(b.hari[0].tanggal)} sampai ${tanggal(akhir.tanggal)}`, awal = (s: string) => s[0].toUpperCase() + s.slice(1), siapa = b.sebut || (b.tim ? "" : "Anda");
    const n = jumlah(semua, (k) => k.n), pesan = jumlah(semua, (k) => k.pesan), tidak = jumlah(semua, (k) => k.tidak), tertagih = jumlah(semua, (k) => k.tertagih), nominal = jumlah(semua, (k) => k.nominal), selesai = jumlah(semua, (k) => k.selesai), singkat = jumlah(semua, (k) => k.singkat);
    const sebabOrder = terbanyak(semua, alasanOrder), sebabTagih = terbanyak(semua, alasanTagih), gagal = sebabTagih.reduce((a, x) => a + x.n, 0);
    const masuk = (t?: string) => new Set(semua.filter((k) => !t || k.tanggal === t).map((k) => k.kode)), punya = (j: HariJadwal) => b.orang.filter((o) => (j.terjadwal.get(o.kode) ?? 0) > 0 || masuk(j.tanggal).has(o.kode)).length, toko = (j: HariJadwal) => b.orang.reduce((a, o) => a + (j.terjadwal.get(o.kode) ?? 0), 0);
    const hadir = masuk(akhir.tanggal), belum = b.orang.filter((o) => (akhir.terjadwal.get(o.kode) ?? 0) > 0 && !hadir.has(o.kode)).map((o) => ({ ...o, toko: akhir.terjadwal.get(o.kode)! })), libur = toko(akhir) === 0;
    const perSpv = [...belum.reduce((m, o) => m.set(o.spv || "tanpa SPV", (m.get(o.spv || "tanpa SPV") ?? 0) + 1), new Map<string, number>())].sort((a, z) => z[1] - a[1] || a[0].localeCompare(z[0], "id"));
    const cacat = b.hari.filter((j) => !j.sah && toko(j) > 0).map((j) => tanggal(j.tanggal));
    const peringatan = [...(b.terpotong ? [`Saya membaca paling banyak ${MAKS_HARI} hari. Angka sebulan ada di Kinerja Sales.`] : []),
        ...(cacat.length && b.fokus !== "order" && b.fokus !== "tagihan" ? [`Jadwal ${cacat.join(", ")} diganti pada hari itu atau tidak tercatat, jadi persentase kunjungannya tidak dihitung.`] : [])];

    const milik = siapa ? ` (${siapa})` : "", kini = akhir.tanggal === b.hariIni, belumKata = kini ? "belum" : "tidak"; // hari yang sudah lewat tidak akan menyusul

    if (b.fokus === "belum") {
        const saat = `${awal(pada(akhir.tanggal))}${b.sebut ? ` (${b.sebut})` : ""}`;
        if (!b.tim) return { kalimat: [hadir.size ? `${saat} Anda sudah check-in di ${angka(jumlah(semua.filter((k) => k.tanggal === akhir.tanggal), (k) => k.n))} toko.` : libur ? `${saat} tidak ada toko di jadwal Anda.` : `${saat} Anda ${belumKata} check-in. Ada ${angka(toko(akhir))} toko di jadwal Anda.`], peringatan };
        if (!belum.length) return { kalimat: [libur ? `${saat} tidak ada jadwal kunjungan, jadi tidak ada Sales yang ditunggu.` : `${saat} semua Sales yang punya jadwal sudah check-in.`], peringatan };
        return { kalimat: [`${saat}, ${angka(belum.length)} dari ${angka(punya(akhir))} Sales ${belumKata} check-in${akhir.sah ? `, dengan ${angka(belum.reduce((a, o) => a + o.toko, 0))} toko di jadwalnya` : ""}.`, "Mereka bisa saja cuti atau belum memakai web, jadi tanyakan dulu ke SPV-nya."], peringatan,
            tabel: { kolom: ["Sales", "SPV", "Toko di jadwal"], baris: [...belum].sort((x, z) => (x.spv ?? "").localeCompare(z.spv ?? "", "id") || z.toko - x.toko).map((o) => [`${o.nama} (${o.kode})`, o.spv || "-", akhir.sah ? angka(o.toko) : "-"]) } };
    }
    if (n === 0) return { kalimat: [`Belum ada kunjungan ${siapa ? `${siapa} ` : ""}yang tercatat ${kapan}.`, ...(libur ? ["Tidak ada jadwal kunjungan pada hari itu."] : [])], peringatan };
    const kOrder = sebabOrder.length ? `Paling sering tidak order karena ${sebabOrder[0].label.toLowerCase()}: ${angka(sebabOrder[0].n)} dari ${angka(tidak)} kunjungan.` : "", kTagih = tertagih + gagal ? `Tertagih ${rupiah(nominal)} dari ${angka(tertagih)} kunjungan, dan ${angka(gagal)} kunjungan lain belum tertagih.` : "";
    if (b.fokus === "order") return { kalimat: [`${awal(kapan)}${milik}: ${angka(pesan)} dari ${angka(n)} kunjungan berakhir order (${persen(pesan, n)}%), ${angka(tidak)} tidak order${n > pesan + tidak ? `, dan ${angka(n - pesan - tidak)} belum ada hasil atau hanya cek outlet` : ""}.`, ...(kOrder ? [kOrder] : [])],
        peringatan: [...peringatan, "Nilai rupiah order tidak tersimpan di kunjungan, jadi yang dihitung hanya jumlah tokonya."], ...(sebabOrder.length ? { tabel: { kolom: ["Alasan tidak order", "Kunjungan"], baris: sebabOrder.slice(0, 8).map((x) => [x.label, `${angka(x.n)} (${persen(x.n, tidak)}%)`]) } } : {}) };
    if (b.fokus === "tagihan") return { kalimat: [`${awal(kapan)}${milik}: ${kTagih ? kTagih[0].toLowerCase() + kTagih.slice(1) : "belum ada hasil tagihan yang dicatat di kunjungan."}`], peringatan,
        ...(sebabTagih.length ? { tabel: { kolom: ["Alasan tidak tertagih", "Kunjungan"], baris: sebabTagih.map((x) => [x.label, `${angka(x.n)} (${persen(x.n, gagal)}%)`]) } } : {}) };

    const orangnya = b.tim && b.orang.length > 1, sela = singkat / Math.max(1, selesai) >= 0.25, tim1 = (perSpv[0]?.[1] ?? 0) > 1 ? perSpv[0] : null; // satu orang per tim = tidak ada tim yang menonjol
    const kepala = orangnya ? `${awal(kapan)}${milik}: ${angka(masuk().size)}${satu ? ` dari ${angka(punya(akhir))}` : ""} Sales check-in, ${angka(n)} kunjungan, dan ${angka(pesan)} di antaranya order (${persen(pesan, n)}%).` : `${awal(kapan)}${milik}: ${angka(n)} kunjungan, ${angka(pesan)} di antaranya order (${persen(pesan, n)}%).`;
    const orderSingkat = persen(jumlah(semua, (k) => k.singkatPesan), singkat), dariJadwal = (j: HariJadwal) => { const g = semua.filter((k) => k.tanggal === j.tanggal), t = toko(j), d = jumlah(g, (k) => k.n - k.luar); return t === 0 ? "Tidak ada jadwal" : j.sah ? `${angka(d)} dari ${angka(t)} (${persen(d, t)}%)` : "Tidak dihitung"; };
    const langkah = [...(orangnya && belum.length ? [`Tanyakan ${angka(belum.length)} Sales yang ${belumKata} check-in${tim1 ? `, mulai dari tim ${tim1[0]} (${angka(tim1[1])})` : ""}.`] : []),
        ...(sela ? [`${persen(singkat, selesai)}% kunjungan berlangsung di bawah 5 menit, dan ${orderSingkat}% di antaranya order (semua kunjungan ${persen(pesan, n)}%). Periksa kunjungan yang paling singkat dulu.`] : []),
        ...(sebabOrder.length ? [`Alasan tidak order terbanyak: ${sebabOrder[0].label.toLowerCase()} (${persen(sebabOrder[0].n, tidak)}%). Cocokkan dengan stok, harga, dan nota tokonya.`] : []),
        ...(gagal ? [`${angka(gagal)} dari ${angka(tertagih + gagal)} kunjungan yang menagih belum tertagih, terbanyak karena ${sebabTagih[0].label.toLowerCase()}.`] : [])];
    return {
        kalimat: [kepala, ...(orangnya && belum.length ? [`${angka(belum.length)} Sales ${belumKata} check-in ${kini ? "hari ini" : pada(akhir.tanggal)}${tim1 ? `, terbanyak di tim ${tim1[0]} (${angka(tim1[1])})` : ""}.`] : []), ...(kOrder ? [kOrder] : []), ...(kTagih ? [kTagih] : []), ...(sela ? [`${angka(singkat)} dari ${angka(selesai)} kunjungan yang selesai berlangsung di bawah 5 menit.`] : [])],
        peringatan, tabel: { kolom: ["Tanggal", ...(orangnya ? ["Sales check-in"] : []), "Kunjungan", "Dari jadwal", "Order", "Tertagih"], baris: b.hari.map((j) => {
            const g = semua.filter((k) => k.tanggal === j.tanggal), kunjungan = jumlah(g, (k) => k.n), order = jumlah(g, (k) => k.pesan);
            return [tanggal(j.tanggal), ...(orangnya ? [`${angka(masuk(j.tanggal).size)} dari ${angka(punya(j))}`] : []), angka(kunjungan), dariJadwal(j), kunjungan ? `${angka(order)} (${persen(order, kunjungan)}%)` : "0", rupiah(jumlah(g, (k) => k.nominal))];
        }) },
        ...(orangnya && belum.length ? { kandidat: [{ label: `Siapa yang ${belumKata} check-in?`, tanya: kini ? "Siapa yang belum check-in hari ini?" : `Siapa yang tidak check-in tanggal ${Number(akhir.tanggal.slice(8))}?` }, { label: "Kenapa toko tidak order?", tanya: `Alasan tidak order ${satu ? (kini ? "hari ini" : `tanggal ${Number(akhir.tanggal.slice(8))}`) : `${b.hari.length} hari ini`}` }] } : {}),
        fakta: { tugas: b.tim ? "Bantu atasan memilih apa yang ditindaklanjuti lebih dulu dari kerja tim ini, berurutan dari yang paling berpengaruh. Kunjungan yang belum lengkap belum tentu kesalahan Sales." : "Bantu Sales memilih apa yang diperbaiki di kunjungan berikutnya.", ganti: {},
            fakta: { jumlahHari: b.hari.length, hariTerakhirBelumSelesai: akhir.tanggal === b.hariIni, kunjungan: n, persenOrder: persen(pesan, n), persenDiBawah5Menit: persen(singkat, selesai), persenOrderDiBawah5Menit: singkat ? orderSingkat : null, ...(orangnya ? { salesBelumCheckin: belum.length } : {}),
                alasanTidakOrder: sebabOrder.slice(0, 3).map((x) => ({ alasan: x.label, persen: persen(x.n, tidak) })), persenTertagih: tertagih + gagal ? persen(tertagih, tertagih + gagal) : null, alasanTidakTertagih: sebabTagih.slice(0, 3).map((x) => ({ alasan: x.label, persen: persen(x.n, gagal) })) },
            cadangan: langkah.length ? langkah : ["Tidak ada tanda yang menonjol dari data ini."] },
    };
}
