// Alur SuPer AI dengan data dan layanan tiruan: izin, AI yang hanya boleh memilih, jawaban karangan dibuang, lanjutan "kenapa?", SOP bertentangan, dan layanan mati.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tanyaSuperAi, type Alat, type Tanya } from "./asisten";
import type { Artikel } from "./panduan";
import type { Hasil, Konteks } from "./keahlian";

const akun = (...izin: string[]) => ({ id: "u1", nama: "Akun Uji", peran: "Uji", role: "staff", izin: new Set(["dashboard.view", ...izin]) });
const t = (teks: string, x: Partial<Tanya> = {}): Tanya => ({ akun: akun("form_kontrol.view", "kasus.order"), teks, halaman: "/", kueri: new URLSearchParams(), mode: "standar", ...x });
const hasil = (x: Partial<Hasil> = {}): Hasil => ({ kalimat: ["Ada 3 kasus.", "Mulai dari yang pertama."], tautan: [], sumber: [{ nama: "Uji", per: "sekarang" }], peringatan: [], izin: ["kasus.order"], cakupan: [], ...x });
const FAKTA = { tugas: "Jelaskan.", fakta: { kasus: 3, sebab: [{ sandi: "B1", order: 2 }] }, ganti: { B1: "TOKO RAHASIA" }, cadangan: ["TOKO RAHASIA: 2 order."] };
const sop = (id: string, judul: string, isi: string, bolehAi = true): Artikel => ({ id: `sop:${id}`, judul, isi, kata: [], tautan: [], sumber: `SOP ${id} versi 2`, resmi: true, bolehAi });
function alat(jawabAi: unknown = null, x: Partial<Alat> = {}) {
    const dibuka: Konteks[] = [], kirim: string[] = [], catat: string[] = [];
    const a: Alat = { kerja: async (kode, k) => { if (kode === "toko") return hasil({ status: "tidak_tahu" }); dibuka.push(k); return hasil({ fakta: FAKTA }); }, sop: async () => [], petugas: async () => ["Petugas Uji"], ...x,
        layanan: { kunci: jawabAi === null ? "" : "k", pintu: { tahan: async () => null, catat: async (c) => { catat.push(c.fitur); } }, ambil: (async (_u: string, o: RequestInit) => { kirim.push(String(o.body)); return new Response(JSON.stringify({ choices: [{ message: { content: typeof jawabAi === "string" ? jawabAi : JSON.stringify(jawabAi) } }] })); }) as unknown as typeof fetch } };
    return { a, dibuka, kirim, catat };
}
test("di luar izin: ditolak dan datanya tidak pernah dibaca", async () => {
    const x = alat(), r = await tanyaSuperAi(t("Klaim mana yang belum dibayar principal?"), x.a);
    assert.equal(r.jawaban.status, "ditolak"); assert.equal(x.dibuka.length, 0); assert.match(r.jawaban.kalimat[0], /di luar izin/);
});
test("data: jawaban aturan tanpa AI; penjelasan hanya saat diminta atau mode Terpandu; jejak izin ikut", async () => {
    const x = alat({ poin: ["B1 punya 2 order."] }), r = await tanyaSuperAi(t("kasus menunggu saya"), x.a);
    assert.equal(r.jawaban.penjelasan, undefined); assert.equal(r.jawaban.bisaDijelaskan, true); assert.deepEqual(r.jejak, { izin: ["kasus.order"], cakupan: [] }); assert.equal(x.kirim.length, 0);
    const pandu = await tanyaSuperAi(t("kasus menunggu saya", { mode: "terpandu" }), x.a);
    assert.deepEqual(pandu.jawaban.penjelasan, { sumber: "ai", poin: ["TOKO RAHASIA punya 2 order."] }); assert.doesNotMatch(x.kirim[0], /RAHASIA/);
    const pro = await tanyaSuperAi(t("kasus menunggu saya", { mode: "profesional" }), alat(null, { kerja: async () => hasil({ tabel: { kolom: ["a"], baris: [["1"]] } }) }).a);
    assert.equal(pro.jawaban.kalimat.length, 1);
});
test("\"kenapa?\" melanjutkan pertanyaan data sebelumnya dan izinnya diperiksa ulang", async () => {
    const lama = { keahlian: "kasus", tanya: "status KA-000012", halaman: "/kasus", kueri: new URLSearchParams("a=1") }, x = alat();
    const r = await tanyaSuperAi(t("kenapa?", { sebelumnya: lama }), x.a);
    assert.equal(r.jawaban.keahlian, "kasus"); assert.deepEqual(x.dibuka[0].nomor, ["KA-000012"]); assert.equal(x.dibuka[0].halaman, "/kasus"); assert.deepEqual(r.jawaban.penjelasan, { sumber: "aturan", poin: FAKTA.cadangan });
    const y = alat(), tanpa = await tanyaSuperAi(t("kenapa?", { sebelumnya: lama, akun: akun("form_kontrol.view") }), y.a);
    assert.equal(tanpa.jawaban.status, "ditolak"); assert.equal(y.dibuka.length, 0);
});
test("AI boleh memilih keahlian yang diizinkan saja; yang tidak diizinkan dibuang", async () => {
    const x = alat({ keahlian: "kasus", artikel: [], jawaban: [] }), r = await tanyaSuperAi(t("apa kabar pekerjaan Budiman yang mandek"), x.a);
    assert.equal(r.jawaban.keahlian, "kasus"); assert.equal(x.dibuka.length, 1); assert.doesNotMatch(x.kirim[0], /budiman/i);
    assert.doesNotMatch(x.kirim[0], /claim|pelunasan yang belum pasti|"klaim"/i, "keahlian terlarang tidak ditawarkan ke AI");
    const y = alat({ keahlian: "klaim", artikel: [], jawaban: [] }), z = await tanyaSuperAi(t("apa kabar pekerjaan Budiman yang mandek"), y.a);
    assert.equal(y.dibuka.length, 0); assert.notEqual(z.jawaban.keahlian, "klaim");
});
test("AI merangkum artikel: angka, tautan, atau sandi karangan membatalkan jawabannya", async () => {
    const S = [sop("A-1", "Penanganan kardus basah", "Pisahkan kardus basah, foto, lalu lapor dalam 2 jam.")], tanya = "kardus basah kena hujan deras semalam mesti diapakan ya";
    const baik = await tanyaSuperAi(t(tanya), alat({ keahlian: null, artikel: ["A1"], jawaban: ["Pisahkan dan foto, lapor dalam 2 jam."] }, { sop: async () => S }).a);
    assert.deepEqual(baik.jawaban.penjelasan, { sumber: "ai", poin: ["Pisahkan dan foto, lapor dalam 2 jam."] }); assert.equal(baik.jawaban.sumber[0].nama, "SOP A-1 versi 2");
    for (const buruk of [{ artikel: ["A1"], jawaban: ["Lapor dalam 9 jam."] }, { artikel: [], jawaban: ["Buang saja."] }, { artikel: ["A9"], jawaban: ["Buang saja."] }, { artikel: ["A1"], jawaban: ["Lihat https://contoh.id"] }, { artikel: ["A1"], jawaban: ["Hubungi [N77]."] }, "bukan json"]) {
        const r = await tanyaSuperAi(t(tanya), alat(typeof buruk === "string" ? buruk : { keahlian: null, ...buruk }, { sop: async () => S }).a);
        assert.equal(r.jawaban.penjelasan, undefined); assert.equal(r.jawaban.status, "tidak_tahu");
    }
});
test("SOP yang tidak boleh dikirim atau memuat nominal hanya ditampilkan", async () => {
    const S = [sop("A-1", "Penanganan kardus basah", "Rahasia toko tertentu.", false), sop("A-2", "Kardus basah kena denda", "Denda Rp 50.000.")], x = alat({ keahlian: null, artikel: [], jawaban: [] }, { sop: async () => S });
    await tanyaSuperAi(t("kardus basah kena hujan deras semalam mesti diapakan ya"), x.a);
    assert.equal(x.kirim.length, 1); assert.doesNotMatch(x.kirim[0], /Rahasia toko|50\.000/);
});
test("dua SOP resmi sama kuat: pengguna memilih; SOP resmi didahulukan dari panduan bawaan", async () => {
    const S = [sop("G-1", "Retur barang rusak Selatan", "Isi berita acara Selatan."), sop("G-2", "Retur barang rusak Utara", "Isi berita acara Utara.")], x = alat(null, { sop: async () => S });
    const r = await tanyaSuperAi(t("bagaimana retur barang rusak"), x.a); assert.equal(r.jawaban.status, "pilih"); assert.equal(r.jawaban.kandidat?.length, 2);
    const satu = await tanyaSuperAi(t("Retur barang rusak Utara"), x.a); assert.deepEqual(satu.jawaban.kalimat, ["Isi berita acara Utara."]);
    const jks = await tanyaSuperAi(t("apa itu JKS"), alat(null, { sop: async () => [sop("S-1", "Apa itu JKS", "Aturan JKS perusahaan.")] }).a); assert.deepEqual(jks.jawaban.kalimat, ["Aturan JKS perusahaan."]);
});
test("SOP tidak terbaca: jawabannya diberi peringatan, bukan diam-diam memakai panduan lama", async () => {
    const r = await tanyaSuperAi(t("apa itu JKS"), alat(null, { sop: async () => { throw new Error("db"); } }).a);
    assert.equal(r.jawaban.status, "jawab"); assert.match(r.jawaban.peringatan[0], /SOP perusahaan sedang tidak terbaca/);
});
test("data gagal dibaca dan pertanyaan tanpa jawaban tidak ditebak", async () => {
    const g = await tanyaSuperAi(t("kasus menunggu saya"), alat(null, { kerja: async () => { throw new Error("db"); } }).a); assert.equal(g.jawaban.status, "tidak_tahu"); assert.match(g.jawaban.kalimat[0], /gagal dibaca/); assert.deepEqual(g.jawaban.tautan, [{ label: "Buka Kasus Antar Bagian", href: "/kasus" }]);
    const k = await tanyaSuperAi(t("resep rendang padang", { halaman: "/kasus" }), alat().a); assert.equal(k.jawaban.status, "tidak_tahu"); assert.match(k.jawaban.kalimat[1], /atasan/);
    const p = await tanyaSuperAi(t("resep rendang padang", { halaman: "/form-kontrol" }), alat().a); assert.match(p.jawaban.kalimat[1], /Petugas Uji/);
});
test("perintah mengubah data tidak dijawab dengan data; \"bagaimana pencapaian\" tetap dianggap menanyakan data", async () => {
    const x = alat(), r = await tanyaSuperAi(t("tolong hapus semua kasus"), x.a);
    assert.equal(r.jawaban.status, "tidak_tahu"); assert.match(r.jawaban.kalimat[0], /hanya membaca/); assert.equal(x.dibuka.length, 0); assert.equal(x.kirim.length, 0); assert.deepEqual(r.jawaban.tautan, [{ label: "Buka Kasus Antar Bagian", href: "/kasus" }]);
    const y = alat(), b = await tanyaSuperAi(t("bagaimana kasus saya"), y.a); assert.equal(b.jawaban.keahlian, "kasus"); assert.equal(y.dibuka.length, 1);
    const z = alat(null, { sop: async () => [sop("K-1", "Tutup kasus", "Isi hasilnya dulu.")] }), s = await tanyaSuperAi(t("tolong tutup kasus"), z.a); assert.deepEqual(s.jawaban.kalimat, ["Isi hasilnya dulu."]); assert.equal(z.dibuka.length, 0);
});
test("menu: hanya halaman yang boleh dibuka akun", async () => {
    for (const ejaan of ["buka kasus antarbagian", "buka kasus antar bagian"]) assert.deepEqual((await tanyaSuperAi(t(ejaan), alat().a)).jawaban.tautan, [{ label: "Buka Kasus Antar Bagian", href: "/kasus" }]);
    assert.ok((await tanyaSuperAi(t("buka user dan izin"), alat().a)).jawaban.tautan.every((x) => x.href !== "/admin/users"));
});
test("hanya sebuah nama: dicari sebagai toko dulu; tidak ketemu, di luar izin, atau berupa pertanyaan = jalur biasa", async () => {
    const cari: string[] = [], x = (status: Hasil["status"]) => alat(null, { kerja: async (kode, k) => { cari.push(`${kode}:${k.tanya}`); return hasil({ status, kalimat: ["TOKO UJI (C-UJI001) ada di rute hari ini."] }); } }).a;
    for (const teks of ["sinar jaya", "buka toko sinar jaya", "dana jaya"]) assert.equal((await tanyaSuperAi(t(teks), x("jawab"))).jawaban.keahlian, "toko", teks);
    assert.deepEqual(cari, ["toko:sinar jaya", "toko:toko sinar jaya", "toko:dana jaya"]);
    const kosong = await tanyaSuperAi(t("sinar jaya"), x("tidak_tahu")); assert.deepEqual([kosong.jawaban.status, kosong.jawaban.keahlian], ["tidak_tahu", ""]); assert.match(kosong.jawaban.kalimat[2], /tidak ada di jadwal kunjungan/);
    cari.length = 0; await tanyaSuperAi(t("sinar jaya", { akun: akun("kasus.order") }), x("jawab")); await tanyaSuperAi(t("apa itu JKS"), x("jawab")); assert.deepEqual(cari, []);
});
test("log server tidak memuat isi pertanyaan saat kueri gagal", async () => {
    const asli = console.error, log: string[] = []; console.error = (...a: unknown[]) => { log.push(a.join(" ")); };
    try {
        const galat = async () => { throw new Error("Failed query: select 1 params: %RAHASIA%", { cause: new Error("connection terminated") }); };
        await tanyaSuperAi(t("kasus menunggu saya"), alat(null, { kerja: galat, sop: galat }).a);
    } finally { console.error = asli; }
    assert.equal(log.length, 2); assert.match(log.join(), /connection terminated/); assert.doesNotMatch(log.join(), /RAHASIA|Failed query/);
});
