// Laporan mesin absensi (Q361): dua bentuk laporan, urutan tanggal, dan shift lewat tengah malam. Semua nama dan nomor di sini karangan.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { geser, jamHari, type JamHari, type Pola } from "./aturan.ts";
import { bacaBukuMesin, bacaMesin, urutkanKetukan, type IsiMesin, type Ketukan } from "./mesin.ts";

const baca = (r: unknown[][]) => { const h = bacaMesin(r); assert.notEqual(typeof h, "string", String(h)); return h as IsiMesin; };
test("satu baris per ketukan: judul di bawah kepala laporan, nomor berawalan nol, dan baris rusak dihitung", () => {
    const h = baca([["Laporan Absensi"], [], ["AC-No.", "Nama", "Waktu", "Status"], ["007", "Rina Contoh", "09/12/2026 07:55:10", "C/In"], ["007", "Rina Contoh", "09/12/2026 17:03", "C/Out"], ["8", "Budi Contoh", "kosong", ""]]);
    assert.deepEqual(h.ketukan.map((k) => [k.pin, k.tanggal, k.jam, k.arah]), [["7", "2026-12-09", "07:55", "masuk"], ["7", "2026-12-09", "17:03", "pulang"]]); assert.equal(h.lewat, 1);
});
test("bulan di depan dikenali dari tanggal lain di berkas yang sama", () => {
    assert.deepEqual(baca([["PIN", "Date/Time"], ["1", "12/09/2026 8:00 AM"], ["1", "12/28/2026 5:30 PM"]]).ketukan.map((k) => [k.tanggal, k.jam]), [["2026-12-09", "08:00"], ["2026-12-28", "17:30"]]);
});
test("CSV dibaca dengan hari di depan, bukan bulan di depan, dan nomor berawalan nol tetap terbaca", () => {
    for (const pisah of [",", ";", "\t"]) {
        const h = bacaBukuMesin(Buffer.from([["No. ID", "Nama", "Tanggal", "Scan Masuk", "Scan Pulang"], ["007", "Rina Contoh", "03/12/2026", "07:58", "17:05"], ["007", "Rina Contoh", "05/12/2026", "08:01", ""]].map((r) => r.join(pisah)).join("\r\n"))) as { ketukan: Ketukan[]; lewat: number };
        assert.deepEqual(h.ketukan.map((k) => [k.pin, k.tanggal, k.jam, k.arah]), [["7", "2026-12-03", "07:58", "masuk"], ["7", "2026-12-03", "17:05", "pulang"], ["7", "2026-12-05", "08:01", "masuk"]], pisah); assert.equal(h.lewat, 0);
    }
    assert.deepEqual((bacaBukuMesin(Buffer.from("\uFEFFPIN,Waktu\n7,03/12/2026 07:58:10\n")) as { ketukan: Ketukan[] }).ketukan.map((k) => [k.tanggal, k.jam]), [["2026-12-03", "07:58"]]);
});
test("satu baris per hari dari Excel: jam berupa angka Excel, hari kosong dilewati tanpa dianggap rusak", () => {
    const wb = XLSX.utils.book_new(), hari = (Date.UTC(2026, 11, 9) - Date.UTC(1899, 11, 30)) / 86_400_000;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["No. ID", "Nama", "Tanggal", "Scan Masuk", "Scan Pulang"], [12, "Rina Contoh", hari, 8 / 24, 17.5 / 24], [12, "Rina Contoh", hari + 1, null, null]]), "Lembar");
    const h = bacaBukuMesin(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer) as { ketukan: Ketukan[]; lewat: number };
    assert.deepEqual(h.ketukan.map((k) => [k.pin, k.tanggal, k.jam, k.arah]), [["12", "2026-12-09", "08:00", "masuk"], ["12", "2026-12-09", "17:30", "pulang"]]); assert.equal(h.lewat, 0);
});
/** Susunan kolom laporan asli: jadwal berdampingan dengan scan, dan "Emp No." berdampingan dengan "No. ID". */
const ASLI = ["Emp No.", "No. ID", "NIK", "Nama", "Auto-Assign", "Tanggal", "Jam Kerja", "Jam Masuk", "Jam Pulang", "Scan Masuk", "Scan Pulang", "Normal", "Riil", "Terlambat", "Plg. Cepat", "Absent", "Lembur", "Jml Jam Kerja", "Pengecualian", "Harus C/In", "Harus C/Out", "Departemen"];
const asli = (emp: string, no: string, nama: string, tgl: string, masuk: string, pulang: string, x: { absen?: string; sebab?: string; bagian?: string } = {}) => [emp, no, "7300000000000000", nama, "", tgl, "NORMAL", "08:00", "17:00", masuk, pulang, "1", "1", "", "", x.absen ?? "", "", "", x.sebab ?? "", "True", "True", x.bagian ?? "GUDANG"];
test("laporan yang memuat jadwal dan scan berdampingan: yang dibaca jam scan, bukan jadwal, dan yang tidak masuk tetap tanpa catatan", () => {
    const h = baca([ASLI, asli("91", "0012", "RINA CONTOH", "26-11-2026", "07:51", "17:09"), asli("91", "0012", "RINA CONTOH", "27-11-2026", "", "", { absen: "True", sebab: "Sakit" }), asli("92", "0013", "BUDI CONTOH", "26-11-2026", "08:14", ""), asli("93", "0014", "SITI CONTOH", "26-11-2026", "", "", { absen: "True", sebab: "Sakit", bagian: "KASIR" })]);
    assert.deepEqual(h.ketukan.map((k) => [k.pin, k.tanggal, k.jam, k.arah]), [["12", "2026-11-26", "07:51", "masuk"], ["12", "2026-11-26", "17:09", "pulang"], ["13", "2026-11-26", "08:14", "masuk"]]); assert.equal(h.lewat, 0);
    assert.deepEqual(h.orang, [{ pin: "12", nama: "RINA CONTOH", bagian: "GUDANG" }, { pin: "13", nama: "BUDI CONTOH", bagian: "GUDANG" }, { pin: "14", nama: "SITI CONTOH", bagian: "KASIR" }], "yang tidak pernah absen tetap terlihat"); assert.deepEqual(h.alasan, [["Sakit", 2]]);
    assert.doesNotMatch(JSON.stringify(h), /7300000000000000/, "nomor KTP tidak ikut terbaca");
});
test("nomor KTP tidak pernah menjadi nomor mesin, di kolom mana pun", () => {
    const ktp = "7300000000000001", baris = (pin: string) => [pin, "RINA CONTOH", "26-11-2026", "07:51", "17:09"];
    for (const judul of ["NIK", "No. ID"]) assert.match(bacaMesin([[judul, "Nama", "Tanggal", "Scan Masuk", "Scan Pulang"], baris(ktp)]) as string, /nomor KTP/);
    for (const pin of ["7300 0000 0000 0001", "7300.0000.0000.0001", "'7300000000000001", "7.30000000000000E+15", "7,3E+15"]) assert.match(bacaMesin([["No. ID", "Nama", "Tanggal", "Scan Masuk", "Scan Pulang"], baris(pin)]) as string, /nomor KTP/, pin);
    const h = baca([["NIK", "Nama", "Tanggal", "Scan Masuk", "Scan Pulang"], baris("0012"), baris(ktp)]); assert.deepEqual([h.orang.map((o) => o.pin), h.lewat], [["12"], 1]); assert.doesNotMatch(JSON.stringify(h), /7300000000000001/);
});
test("jadwal yang terbaca sebagai jam absen ditolak, bukan disimpan sebagai hadir tepat waktu", () => {
    const orang = (n: number, jam: (i: number) => string) => bacaMesin([["No. ID", "Tanggal", "Jam Masuk", "Jam Pulang"], ...Array.from({ length: n }, (_, i) => [String(i + 1), "26-11-2026", jam(i), "17:00"])]);
    assert.match(orang(12, () => "08:00") as string, /08\.00\. Kolom itu tampaknya jadwal/); assert.equal((orang(12, (i) => (i ? "08:00" : "08:01")) as { ketukan: Ketukan[] }).ketukan.length, 24); assert.equal((orang(3, () => "08:00") as { ketukan: Ketukan[] }).ketukan.length, 6, "tiga orang bisa saja benar-benar bersamaan");
});
test("laporan yang tidak dikenal menyebut apa yang dibutuhkan", () => { assert.match(bacaMesin([["Produk", "Harga"], ["A", 1]]) as string, /Judul kolomnya tidak dikenal/); assert.match(bacaMesin([["PIN", "Waktu"]]) as string, /Tidak ada jam absen/); });
test("ketukan tanpa keterangan: pertama masuk, terakhir pulang, berulang dianggap satu, dan pulang pagi milik shift kemarin", () => {
    const wita = (t: string, j: string) => new Date(`${t}T${j}:00+08:00`).toISOString(), rapi = (r: ReturnType<typeof urutkanKetukan>) => r.map((x) => [x.tanggal, x.arah, x.pada.toISOString()]);
    const pola = (masuk: string, pulang: string) => { const p: Pola = { id: "p", toleransi: 10, jam: Array(7).fill({ masuk, pulang }) as JamHari[] }; return (t: string) => jamHari(t, p, []); }, kantor = pola("08:00", "17:00"), malam = pola("22:00", "06:00");
    const k = (tanggal: string, jam: string) => ({ tanggal, jam, arah: null });
    assert.deepEqual(rapi(urutkanKetukan([k("2026-12-09", "17:00"), k("2026-12-09", "08:00"), k("2026-12-09", "08:02"), k("2026-12-09", "12:00")], kantor)), [["2026-12-09", "masuk", wita("2026-12-09", "08:00")], ["2026-12-09", "pulang", wita("2026-12-09", "17:00")]]);
    assert.deepEqual(rapi(urutkanKetukan([k("2026-12-09", "21:58"), k("2026-12-10", "06:04"), k("2026-12-10", "06:06"), k("2026-12-10", "21:55")], malam)), [["2026-12-09", "masuk", wita("2026-12-09", "21:58")], ["2026-12-09", "pulang", wita("2026-12-10", "06:06")], ["2026-12-10", "masuk", wita("2026-12-10", "21:55")]]);
    // Lupa menempel jari pagi hari: yang pukul 17.05 pulang, bukan masuk yang terlambat; besok paginya tetap masuk.
    assert.deepEqual(rapi(urutkanKetukan([k("2026-12-09", "17:05"), k("2026-12-10", "07:55"), k("2026-12-10", "17:01")], kantor)), [["2026-12-09", "pulang", wita("2026-12-09", "17:05")], ["2026-12-10", "masuk", wita("2026-12-10", "07:55")], ["2026-12-10", "pulang", wita("2026-12-10", "17:01")]]);
    assert.deepEqual(rapi(urutkanKetukan([k("2026-12-10", "06:03")], malam)), [["2026-12-09", "pulang", wita("2026-12-10", "06:03")]]);
    // Bentuk harian: 22.00 sampai 06.00 pada satu baris berarti pulang keesokan paginya, dan tiap barisnya tetap di harinya.
    const harian = baca([["PIN", "Tanggal", "Masuk", "Pulang"], ["1", "09/12/2026", "22:00", "06:02"], ["1", "10/12/2026", "21:58", "06:04"]]).ketukan;
    assert.deepEqual(rapi(urutkanKetukan(harian, malam)), [["2026-12-09", "masuk", wita("2026-12-09", "22:00")], ["2026-12-09", "pulang", wita("2026-12-10", "06:02")], ["2026-12-10", "masuk", wita("2026-12-10", "21:58")], ["2026-12-10", "pulang", wita("2026-12-11", "06:04")]]);
});

const jamPola = (masuk: string, pulang: string, libur: readonly number[] = [6]) => { const p: Pola = { id: "p", toleransi: 10, jam: Array.from({ length: 7 }, (_, i): JamHari => (libur.includes(i) ? null : { masuk, pulang })) }; return (t: string) => jamHari(t, p, []); };
const tanda = (r: ReturnType<typeof urutkanKetukan>) => r.map((x) => `${x.tanggal.slice(8)} ${x.arah} ${new Date(+x.pada + 28_800_000).toISOString().slice(8, 16).replace("T", " ")}`).sort(), lepas = (tanggal: string, ...jam: string[]) => jam.map((j) => ({ tanggal, jam: j, arah: null }));
test("shift malam: laporan yang diawali pulang shift sebelumnya dan lupa absen tidak membalik hari sesudahnya", () => {
    const malam = jamPola("22:00", "06:00");
    assert.deepEqual(tanda(urutkanKetukan([...lepas("2026-12-01", "06:00", "21:55"), ...lepas("2026-12-02", "06:02", "21:58"), ...lepas("2026-12-03", "06:01")], malam)), ["01 masuk 01 21:55", "01 pulang 02 06:02", "02 masuk 02 21:58", "02 pulang 03 06:01", "30 pulang 01 06:00"]);
    assert.deepEqual(tanda(urutkanKetukan([...lepas("2026-12-07", "22:00"), ...lepas("2026-12-08", "06:00"), ...lepas("2026-12-09", "06:00", "22:00"), ...lepas("2026-12-10", "06:00")], malam)), ["07 masuk 07 22:00", "07 pulang 08 06:00", "08 pulang 09 06:00", "09 masuk 09 22:00", "09 pulang 10 06:00"], "lupa masuk 8 Desember");
    assert.deepEqual(tanda(urutkanKetukan([...lepas("2026-12-13", "22:00"), ...lepas("2026-12-14", "06:05", "21:59")], malam)), ["13 masuk 13 22:00", "13 pulang 14 06:05", "14 masuk 14 21:59"], "lembur di hari libur");
});
test("shift pukul 00.00: datang sebelum tengah malam milik hari kerja besoknya", () => {
    assert.deepEqual(tanda(urutkanKetukan([...lepas("2026-12-14", "23:50"), ...lepas("2026-12-15", "08:05", "23:55"), ...lepas("2026-12-16", "08:00")], jamPola("00:00", "08:00"))), ["15 masuk 14 23:50", "15 pulang 15 08:05", "16 masuk 15 23:55", "16 pulang 16 08:00"]);
});
test("satu baris per hari: pulang tanpa masuk pada shift malam tetap milik barisnya, dan laporan yang memotong hari pukul 00.00 dikenali", () => {
    const malam = jamPola("22:00", "06:00"), harian = (...r: string[][]) => urutkanKetukan(baca([["PIN", "Tanggal", "Masuk", "Pulang"], ...r.map((x) => ["1", ...x])]).ketukan, malam);
    assert.deepEqual(tanda(harian(["07/12/2026", "22:00", "06:00"], ["08/12/2026", "", "06:03"], ["09/12/2026", "22:00", "06:00"], ["10/12/2026", "00:30", "06:00"])), ["07 masuk 07 22:00", "07 pulang 08 06:00", "08 pulang 09 06:03", "09 masuk 09 22:00", "09 pulang 10 06:00", "10 masuk 11 00:30", "10 pulang 11 06:00"]);
    assert.deepEqual(tanda(harian(["07/12/2026", "22:00", "22:00"], ["08/12/2026", "06:01", "21:55"], ["09/12/2026", "06:02", ""])), ["07 masuk 07 22:00", "07 pulang 08 06:01", "08 masuk 08 21:55", "08 pulang 09 06:02"]);
    assert.deepEqual(tanda(urutkanKetukan(baca([["PIN", "Tanggal", "Masuk", "Pulang"], ["1", "07/12/2026", "22:00", "06:00"]]).ketukan, jamPola("08:00", "17:00"))), ["07 masuk 07 22:00", "07 pulang 08 06:00"], "jam kerjanya belum dibetulkan");
});
test("data acak sebulan: semua ketukan kembali ke hari dan arahnya, dalam empat bentuk laporan", () => {
    let s = 7; const acak = () => (s = (s * 48271) % 2147483647) / 2147483647, menit = (j: string) => Number(j.slice(0, 2)) * 60 + Number(j.slice(3)), tulis = (ms: number) => new Date(ms + 28_800_000).toISOString();
    for (const [mulai, selesai] of [["08:00", "17:00"], ["14:00", "22:00"], ["22:00", "06:00"], ["00:00", "08:00"]]) for (let o = 0; o < 40; o++) {
        const jadwal = jamPola(mulai, selesai), lupa = o % 2 ? 0.05 : 0, asli: string[] = [], ketuk: { t: string; tanggal: string; jam: string; arah: "masuk" | "pulang" }[] = [];
        for (let t = "2026-12-01"; t <= "2026-12-30"; t = geser(t, 1)) {
            if (typeof jadwal(t) !== "object") continue;
            const awal = Date.parse(`${t}T${mulai}:00+08:00`), lama = (menit(selesai) - menit(mulai) + 1440) % 1440;
            for (const [arah, pada] of [["masuk", awal + Math.round(acak() * 30 - 20) * 60_000], ["pulang", awal + (lama + Math.round(acak() * 40 - 5)) * 60_000]] as const) { if (acak() < lupa) continue; const l = tulis(pada); asli.push(`${t.slice(8)} ${arah} ${l.slice(8, 16).replace("T", " ")}`); ketuk.push({ t, tanggal: l.slice(0, 10), jam: l.slice(11, 16), arah }); }
        }
        const potong = [...new Set(ketuk.map((k) => k.tanggal))].flatMap((t) => { const j = ketuk.filter((k) => k.tanggal === t).map((k) => k.jam).sort(); return [{ tanggal: t, jam: j[0], arah: "masuk" as const, harian: true as const }, ...(j.length > 1 ? [{ tanggal: t, jam: j[j.length - 1], arah: "pulang" as const, harian: true as const }] : [])]; });
        const bentuk = { "tanpa keterangan": ketuk.map((k) => ({ tanggal: k.tanggal, jam: k.jam, arah: null })), "dengan keterangan": ketuk.map(({ tanggal, jam, arah }) => ({ tanggal, jam, arah })), "harian menurut shift": ketuk.map((k) => ({ tanggal: k.t, jam: k.jam, arah: k.arah, harian: true as const })), ...(lupa ? {} : { "harian dipotong pukul 00.00": potong }) };
        // Laporan yang memotong hari hanya memuat jam pertama dan terakhir tiap tanggal; jam di tengahnya memang tidak ada di sana.
        for (const [nama, isi] of Object.entries(bentuk)) { const ada = new Set(isi.map((k) => `${k.tanggal.slice(8)} ${k.jam}`)), harap = asli.filter((x) => !nama.includes("dipotong") || ada.has(x.split(" ").slice(2).join(" "))); assert.deepEqual(tanda(urutkanKetukan(isi, jadwal)), harap.sort(), `${mulai} ${nama}, orang ke-${o}`); }
    }
});
