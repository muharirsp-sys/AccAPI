// Aturan Karyawan dan kehadiran (Q343-Q371): jam kerja, penilaian satu hari, cuti, alur pengajuan, dan nama yang mungkin sama. Semua nama di sini karangan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { alurAjuan, arahTunggal, bukanOrang, hariKetukan, hariTerpakai, ingatSaat, isiContoh, jamHari, janggal, jatahCuti, namaOrang, namaTampil, nilaiHari, polaHari, tanggalKerja, type Catatan, type JamHari, type Pakai, type Pola, type StatusAjuan } from "./aturan.ts";

const kerja: JamHari = { masuk: "08:00", pulang: "17:00" }, KANTOR: Pola = { id: "k", jam: [kerja, kerja, kerja, kerja, kerja, { masuk: "08:00", pulang: "13:00" }, null], toleransi: 10 };
const MALAM: Pola = { id: "m", jam: Array.from({ length: 7 }, () => ({ masuk: "22:00", pulang: "06:00" })), toleransi: 0 }, pola = new Map([["k", KANTOR], ["m", MALAM]]);
const wita = (t: string, j: string) => new Date(`${t}T${j}:00+08:00`), RABU = "2026-12-09", KAMIS = "2026-12-10", MINGGU = "2026-12-13";
const cat = (arah: Catatan["arah"], pada: Date, sumber: Catatan["sumber"] = "aplikasi") => ({ arah, pada, sumber, selisihJam: 0 as number | null });
const nilai = (t: string, catatan: Catatan[], x: Partial<Parameters<typeof nilaiHari>[1]> = {}) => nilaiHari(t, { jadwal: jamHari(t, KANTOR, []), catatan, bukti: [], ajuan: null, kini: wita(t, "18:00"), ...x });

test("jadwal orang mengalahkan jadwal bagian, lalu jadwal semua; yang berakhir tidak dipakai lagi", () => {
    const p = (lingkup: Pakai["lingkup"], lingkupId: string | null, polaId: string, mulai: string, selesai: string | null, urut: number): Pakai => ({ lingkup, lingkupId, polaId, mulai, selesai, urut }), o = { id: "a", bagianId: "g" };
    const daftar = [p("semua", null, "k", "2026-01-01", null, 1), p("bagian", "g", "m", "2026-12-01", null, 2), p("orang", "a", "k", RABU, RABU, 3)];
    assert.equal(polaHari("2026-11-30", o, daftar, pola)?.id, "k"); assert.equal(polaHari("2026-12-08", o, daftar, pola)?.id, "m");
    assert.equal(polaHari(RABU, o, daftar, pola)?.id, "k"); assert.equal(polaHari(KAMIS, o, daftar, pola)?.id, "m");
    assert.equal(polaHari(KAMIS, { id: "b", bagianId: null }, daftar, pola)?.id, "k"); assert.equal(polaHari(KAMIS, o, [], pola), null);
});
test("hari libur mengikuti jadwal dan kalender kerja; Minggu bisa menjadi hari kerja bagian tertentu", () => {
    assert.equal(jamHari(MINGGU, KANTOR, []), "libur"); assert.equal(typeof jamHari(MINGGU, MALAM, []), "object"); assert.equal(jamHari(RABU, null, []), "belum");
    assert.equal(jamHari(RABU, KANTOR, [{ tanggal: RABU, principle: "", kerja: false, keterangan: "Libur perusahaan" }]), "libur");
    assert.equal(jamHari(MINGGU, MALAM, [{ tanggal: MINGGU, principle: "", kerja: false, keterangan: "Libur perusahaan" }]), "libur");
});
test("terlambat dihitung sesudah toleransi, juga untuk shift lewat tengah malam", () => {
    assert.equal(nilai(RABU, [cat("masuk", wita(RABU, "08:10"))]).status, "hadir");
    const telat = nilai(RABU, [cat("masuk", wita(RABU, "08:25")), cat("pulang", wita(RABU, "16:30"))]); assert.deepEqual([telat.status, telat.telat], ["telat", 25]);
    const malam = nilaiHari(RABU, { jadwal: jamHari(RABU, MALAM, []), catatan: [cat("masuk", wita(RABU, "21:55")), cat("pulang", wita(KAMIS, "06:05"))], bukti: [], ajuan: null, kini: wita(KAMIS, "09:00") }); assert.deepEqual([malam.status, malam.telat], ["hadir", 0]);
});
test("kunjungan toko menjadi bukti hadir tanpa menilai terlambat; pembetulan petugas menggantikan catatan ponsel", () => {
    const b = nilai(RABU, [], { bukti: [{ jenis: "kunjungan", pertama: wita(RABU, "09:40"), terakhir: wita(RABU, "15:00"), jumlah: 12 }] }); assert.deepEqual([b.status, b.telat, b.pulang, b.dari], ["hadir", 0, null, "12 kunjungan toko, terakhir 15.00"], "kunjungan terakhir bukan jam pulang");
    const p = nilai(RABU, [cat("masuk", wita(RABU, "09:30")), cat("masuk", wita(RABU, "08:00"), "petugas")]); assert.deepEqual([p.status, p.masuk?.toISOString()], ["hadir", wita(RABU, "08:00").toISOString()]);
});
test("tanpa catatan tidak pernah dicap mangkir, dan yang hanya punya catatan pulang tetap hadir", () => {
    const p = nilai(RABU, [cat("pulang", wita(RABU, "17:05"))], { ajuan: "izin" }); assert.deepEqual([p.status, p.masuk, p.pulang?.toISOString(), p.telat], ["hadir", null, wita(RABU, "17:05").toISOString(), 0]);
    assert.equal(nilai(RABU, []).status, "belum"); assert.equal(nilai(RABU, [], { kini: wita(RABU, "07:00") }).status, "menunggu"); assert.equal(nilai(RABU, [], { ajuan: "sakit" }).status, "sakit"); assert.equal(nilai(MINGGU, []).status, "libur"); assert.equal(nilai(MINGGU, [], { ajuan: "cuti" }).status, "libur", "Minggu di tengah cuti tidak memakai jatah");
    assert.equal(nilai(RABU, [], { jadwal: "belum" }).jadwal, "Jadwal belum ditetapkan");
});
test("yang janggal hanya ditandai untuk ditanyakan", () => {
    const jenis = (x: Partial<Parameters<typeof janggal>[0]>) => janggal({ catatan: [], ajuan: null, titik: [], tutup: true, ...x }).map((j) => j.jenis), m = cat("masuk", wita(RABU, "08:00")), p = cat("pulang", wita(RABU, "17:00"));
    assert.deepEqual(jenis({ catatan: [m, p] }), []); assert.deepEqual(jenis({ catatan: [m] }), ["tanpa_pulang"]); assert.deepEqual(jenis({ catatan: [m], tutup: false }), []); assert.deepEqual(jenis({ catatan: [p] }), ["tanpa_masuk"]);
    assert.deepEqual(jenis({ catatan: [{ ...m, selisihJam: 45 }, p] }), ["jam_beda"]); assert.deepEqual(jenis({ catatan: [m, m, p] }), ["dobel"]); assert.deepEqual(jenis({ catatan: [m, p], ajuan: "cuti" }), ["saat_tidak_masuk"]);
    assert.deepEqual(jenis({ catatan: [m, cat("masuk", wita(RABU, "09:00"), "mesin"), p] }), ["mesin_beda"]);
    const a = { pada: wita(RABU, "08:00"), lat: -5.1, lng: 119.4, nama: "Kantor" }, jauh = { pada: wita(RABU, "08:10"), lat: -5.6, lng: 119.4, nama: "Toko Uji" };
    assert.deepEqual(jenis({ titik: [jauh, a] }), ["lompat"]); assert.deepEqual(jenis({ titik: [a, { ...jauh, pada: wita(RABU, "10:00") }] }), []);
});
const jadwalDari = (p: Pola | null, libur: string[] = []) => (t: string) => jamHari(t, p, libur.map((tanggal) => ({ tanggal, principle: "", kerja: false, keterangan: "Libur" }))), LUSA = "2026-12-11";
test("pulang sesudah tengah malam milik hari kerja kemarin, juga pada hari libur dan sesudah lembur", () => {
    const t = (jam: string, masuk: Date | null, p: Pola | null, libur: string[] = []) => tanggalKerja("pulang", wita(KAMIS, jam), { kemarin: masuk, hariIni: false }, jadwalDari(p, libur)), malam = wita(RABU, "21:55"), pagi = wita(RABU, "08:00");
    assert.equal(t("06:05", malam, MALAM), RABU); assert.equal(t("06:05", malam, MALAM, [RABU]), RABU, "satpam yang bekerja di hari libur"); assert.equal(t("06:05", malam, null), RABU); assert.equal(t("00:30", pagi, KANTOR), RABU, "lembur lewat tengah malam");
    assert.equal(t("17:00", pagi, KANTOR), KAMIS, "kemarin lupa pulang, hari ini lupa masuk");
    assert.equal(t("06:05", null, MALAM), RABU, "shift malam yang lupa absen masuk"); assert.equal(t("17:00", null, KANTOR), KAMIS); assert.equal(t("06:05", null, null), KAMIS); assert.equal(tanggalKerja("pulang", wita(KAMIS, "06:05"), { kemarin: malam, hariIni: true }, jadwalDari(MALAM)), KAMIS, "hari ini sudah absen masuk");
});
test("absen masuk ikut hari yang jam mulainya paling dekat", () => {
    const TENGAH: Pola = { id: "t", toleransi: 0, jam: Array(7).fill({ masuk: "00:00", pulang: "08:00" }) as JamHari[] }, t = (jam: string, p: Pola, masuk: Date | null = null) => tanggalKerja("masuk", wita(KAMIS, jam), { kemarin: masuk, hariIni: false }, jadwalDari(p));
    assert.equal(t("00:20", MALAM), RABU, "terlambat sesudah tengah malam"); assert.equal(t("00:20", MALAM, wita(RABU, "22:00")), KAMIS); assert.equal(t("21:50", MALAM), KAMIS); assert.equal(t("07:50", KANTOR), KAMIS); assert.equal(t("23:55", TENGAH), LUSA); assert.equal(t("00:10", TENGAH), KAMIS);
});
test("ketukan mesin tanpa keterangan dibaca menurut jam kerja terdekat", () => {
    const tutup = (jam: string, masuk: Date, p: Pola | null, libur: string[] = []) => hariKetukan(wita(KAMIS, jam), masuk, jadwalDari(p, libur)) === RABU, satu = (jam: string, p: Pola | null) => arahTunggal(KAMIS, wita(KAMIS, jam), jadwalDari(p));
    assert.equal(tutup("06:04", wita(RABU, "21:58"), MALAM), true); assert.equal(tutup("06:04", wita(RABU, "21:58"), MALAM, [RABU]), true); assert.equal(tutup("07:55", wita(RABU, "17:05"), KANTOR), false, "kemarin hanya menempel jari saat pulang"); assert.equal(tutup("00:30", wita(RABU, "08:00"), KANTOR), true);
    assert.equal(tutup("05:30", wita(RABU, "21:58"), null), true); assert.equal(tutup("07:00", wita(RABU, "21:58"), null), false); assert.equal(tutup("08:05", wita(RABU, "15:00"), KANTOR, [KAMIS]), false);
    assert.deepEqual([satu("07:58", KANTOR), satu("17:05", KANTOR), satu("21:50", MALAM), satu("17:05", null)], ["masuk", "pulang", "masuk", "masuk"]); assert.equal(arahTunggal(RABU, wita(KAMIS, "06:03"), jadwalDari(MALAM)), "pulang");
});
test("cuti memakai hari kerja saja, dan jatahnya mulai sesudah masa kerja yang ditentukan", () => {
    const j = (t: string) => jamHari(t, KANTOR, []);
    assert.deepEqual(hariTerpakai("2026-12-11", "2026-12-14", j, []), { hari: ["2026-12-11", "2026-12-12", "2026-12-14"], belum: false }); assert.equal(hariTerpakai(RABU, KAMIS, () => "belum", []).belum, true);
    assert.equal(jatahCuti(2026, "2025-03-10", { jatah: null, bulanMulai: 12 }), null); assert.deepEqual(jatahCuti(2026, "2025-03-10", { jatah: 12, bulanMulai: 12 }), { jatah: 12, mulai: "2026-03-10" });
    assert.deepEqual(jatahCuti(2026, "2026-03-10", { jatah: 12, bulanMulai: 12 }), { jatah: 0, mulai: "2027-03-10" }); assert.equal(jatahCuti(2027, "2026-08-31", { jatah: 12, bulanMulai: 6 })?.mulai, "2027-02-28");
});
test("alur pengajuan: atasan, lalu HRD; menyetujui sendiri harus beralasan; yang sudah berjalan dibatalkan HRD", () => {
    const aj = (status: StatusAjuan, dari = "2026-12-20", jenis: "cuti" | "lembur" = "cuti") => ({ jenis, status, dari }), siapa = (x: object) => ({ pemohon: false, atasan: false, hrd: false, ...x });
    assert.equal(alurAjuan(aj("atasan"), "setuju_atasan", siapa({ atasan: true }), KAMIS, ""), null); assert.match(alurAjuan(aj("atasan"), "setuju_atasan", siapa({ hrd: true }), KAMIS, "")!, /menggantikan keputusan/);
    assert.match(alurAjuan(aj("hrd"), "setuju_hrd", siapa({ atasan: true }), KAMIS, "ok")!, /diputuskan HRD/); assert.match(alurAjuan(aj("hrd"), "setuju_hrd", siapa({ hrd: true, pemohon: true }), KAMIS, "")!, /pengajuan Anda sendiri/);
    assert.equal(alurAjuan(aj("disetujui"), "batal", siapa({ pemohon: true }), KAMIS, ""), null); assert.match(alurAjuan(aj("disetujui", KAMIS), "batal", siapa({ pemohon: true }), KAMIS, "")!, /Minta HRD/);
    assert.match(alurAjuan(aj("disetujui"), "lapor", siapa({ pemohon: true }), KAMIS, "")!, /hanya untuk lembur/); assert.equal(alurAjuan(aj("disetujui", KAMIS, "lembur"), "lapor", siapa({ pemohon: true }), KAMIS, ""), null); assert.match(alurAjuan(aj("disetujui", KAMIS, "lembur"), "lapor", siapa({ hrd: true }), KAMIS, "ok")!, /yang mengerjakannya/); assert.equal(alurAjuan(aj("disetujui", KAMIS, "lembur"), "lapor", siapa({ hrd: true, wakil: true }), KAMIS, ""), null);
    assert.match(alurAjuan(aj("ditolak"), "setuju_hrd", siapa({ hrd: true }), KAMIS, "")!, /sudah berstatus ditolak/);
});
test("nama yang sama dikenali walau urutan, gelar, dan kode rutenya berbeda", () => {
    assert.equal(namaOrang("CONTOH UJI, MUH_ AB2"), namaOrang("MUHAMMAD CONTOH UJI")); assert.equal(namaOrang("AB3_MT_RINA CONTOH"), namaOrang("RINA CONTOH, SE_ CD1 MT")); assert.notEqual(namaOrang("RINA CONTOH"), namaOrang("RINA CONTO"));
    assert.equal(bukanOrang("OFFICE_ AB"), true); assert.equal(bukanOrang("RINA CONTOH_ AB1"), false); assert.equal(namaTampil("CONTOH UJI, MUH_ AB2"), "Muh Contoh Uji");
    assert.deepEqual(["BUDI CONTOH, SE", "Siti Contoh, S.Pd", "CONTOH, RINA, S.Kom., M.M.", "UJI, S.Pd.I", "UJI, S.I.P", "UJI, M.B.A", "UJI, S.Kep., Ns", "UJI, A.Md.Kep", "UJI, STRI", "UJI, AMDAN", "UJI, MUH", "CONTOH, SITI"].map(namaTampil), ["Budi Contoh, SE", "Siti Contoh, S.Pd", "Rina Contoh, S.Kom., M.M.", "Uji, S.Pd.I", "Uji, S.I.P", "Uji, M.B.A", "Uji, S.Kep., Ns", "Uji, A.Md.Kep", "Stri Uji", "Amdan Uji", "Muh Uji", "Siti Contoh"]);
});
test("contoh surat menyebut data yang masih kosong; pengingat memakai batas terdekat", () => {
    assert.deepEqual(isiContoh("{nama} sebagai {jabatan}. {isi}", { nama: "Rina Contoh", isi: "" }), { teks: "Rina Contoh sebagai {jabatan}. {isi}", kurang: ["jabatan", "isi"] });
    assert.deepEqual([100, 90, 45, 3, -2].map((n) => ingatSaat(n, [90, 60, 30, 7])), [null, 90, 60, 7, 7]);
});
