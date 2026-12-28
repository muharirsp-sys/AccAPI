/* Uji ./aturan: bentuk isian, susunan yang salah, mesin langkah (bersamaan, tiga syarat membuka, mengulang, menutup), percobaan semua jalur, dan pembandingan versi. */
import test from "node:test";
import assert from "node:assert/strict";
import { bacaLangkah, kembaliKe, kurangCoba, maju, masihJalan, mulaiAlur, pengembali, periksaAlur, putarUlang, susunGambar, tahanPindah, telusuri, type Langkah, type Tugas, type Tunggu } from "./aturan.ts";

/** "Lengkap>b,c" = lanjut ke b dan c; "Selesai>" = cabang berakhir; "Tolak!" = seluruh pekerjaan berakhir. */
const l = (kode: string, hasil: string[], tunggu: Partial<Tunggu> = {}): Langkah => ({ kode, nama: kode.toUpperCase(), tugas: "Periksa", petugas: { jenis: "pemulai", id: "", nama: "" }, jam: 4, tunggu: { jenis: "semua", n: 0, ...tunggu }, bersama: null, hasil: hasil.map((h) => { const [nama, ke = ""] = h.replace("!", "").split(">"); return { nama, ke: ke ? ke.split(",") : [], tutup: h.endsWith("!") }; }) });
const jalan = (s: readonly Langkah[], ...k: [string, string][]): Tugas[] => k.reduce<Tugas[]>((t, [langkah, hasil]) => { const x = t.find((y) => y.langkah === langkah && y.status === "buka"); assert.ok(x, `${langkah} tidak terbuka: ${lihat(t)}`); const m = maju(s, t, x.urut, hasil); assert.ok(typeof m !== "string", String(m)); return m; }, mulaiAlur(s));
const lihat = (t: readonly Tugas[]) => t.filter((x) => x.status !== "selesai").map((x) => `${x.langkah}${x.putaran > 1 ? x.putaran : ""}:${x.status}`).join(" ");

test("berurutan, bercabang menurut hasil, dan kembali untuk dibetulkan", () => {
    const s = [l("a", ["Lengkap>b", "Kurang>c"]), l("b", ["Bayar>", "Kembali>a"]), l("c", ["Beres>a"])];
    assert.deepEqual(periksaAlur(s), []);
    assert.equal(lihat(jalan(s, ["a", "Kurang"])), "c:buka");
    assert.equal(lihat(jalan(s, ["a", "Kurang"], ["c", "Beres"])), "a2:buka");
    assert.equal(masihJalan(jalan(s, ["a", "Lengkap"], ["b", "Kembali"], ["a", "Lengkap"], ["b", "Bayar"])), false);
    const t = jalan(s, ["a", "Lengkap"]);
    assert.equal(maju(s, t, 1, "Lengkap"), "Langkah ini sudah selesai atau belum terbuka."); assert.equal(maju(s, t, 2, "Karangan"), "Hasil itu tidak ada di langkah ini."); assert.equal(lihat(t), "b:buka");
    // c hanya punya satu hasil, jadi pengulangannya tidak boleh dibatasi: orangnya tidak punya pilihan lain. Batas hanya untuk percobaan.
    const u = jalan(s, ...Array.from({ length: 9 }, () => [["a", "Kurang"], ["c", "Beres"]] as [string, string][]).flat()); assert.equal(lihat(u), "a10:buka");
    assert.match(maju(s, jalan(s, ["a", "Kurang"], ["c", "Beres"], ["a", "Kurang"]), 4, "Beres", 2) as string, /sudah dikerjakan 2 kali/);
});
test("semua: langkah gabungan menunggu yang masih bisa sampai, termasuk yang sedang dibetulkan", () => {
    const s = [l("a", ["Mulai>b,c"]), l("b", ["Beres>d"]), l("c", ["Beres>d", "Kurang>e", "Tidak perlu>"]), l("e", ["Dibetulkan>c"]), l("d", ["Setuju>"])];
    assert.deepEqual(periksaAlur(s), []);
    assert.equal(lihat(jalan(s, ["a", "Mulai"])), "b:buka c:buka");
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Beres"])), "c:buka d:tunggu");
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Beres"], ["c", "Kurang"])), "d:tunggu e:buka");
    const t = jalan(s, ["a", "Mulai"], ["b", "Beres"], ["c", "Kurang"], ["e", "Dibetulkan"], ["c", "Beres"]);
    assert.equal(lihat(t), "d:buka"); assert.equal(t.filter((x) => x.langkah === "d").length, 1);
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Beres"], ["c", "Tidak perlu"])), "d:buka");
});
test("salah satu cukup menutup yang hanya menuju ke sana; yang punya urusan lain tetap berjalan", () => {
    const s = [l("a", ["Mulai>b,c,x"]), l("b", ["Beres>d"]), l("c", ["Beres>c2"]), l("c2", ["Beres>d"]), l("x", ["Beres>d", "Arsip>"]), l("d", ["Setuju>"], { jenis: "satu" })];
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Beres"])), "c:lewat x:buka d:buka");
    const t = jalan(s, ["a", "Mulai"], ["b", "Beres"], ["d", "Setuju"], ["x", "Beres"]);
    assert.equal(t.filter((k) => k.langkah === "d").length, 1); assert.equal(masihJalan(t), false);
});
test("sejumlah tertentu: terbuka pada yang ke-n, sisanya tetap berjalan, dan tidak terbuka bila jumlahnya tidak tercapai", () => {
    const s = [l("a", ["Mulai>b,c,e"]), ...["b", "c", "e"].map((k) => l(k, ["Ya>d", "Tidak>"])), l("d", ["Beres>"], { jenis: "jumlah", n: 2 })];
    assert.deepEqual(periksaAlur(s), []);
    const t = jalan(s, ["a", "Mulai"], ["b", "Ya"], ["c", "Ya"]);
    assert.equal(lihat(t), "e:buka d:buka");
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Ya"], ["c", "Ya"], ["d", "Beres"], ["e", "Ya"])), "");
    const u = jalan(s, ["a", "Mulai"], ["b", "Ya"], ["c", "Tidak"], ["e", "Tidak"]);
    assert.equal(lihat(u), "d:lewat"); assert.equal(masihJalan(u), false);
});
test("menutup seluruh pekerjaan, dan dua langkah yang saling menunggu tetap berjalan", () => {
    const s = [l("a", ["Mulai>b,c"]), l("b", ["Ya>d", "Tolak!"]), l("c", ["Ya>d"]), l("d", ["Beres>"])];
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Tolak"])), "c:lewat");
    const k = [l("a", ["Mulai>b,c"]), l("b", ["Ya>c", "Selesai>"]), l("c", ["Ya>b", "Selesai>"])];
    assert.equal(lihat(jalan(k, ["a", "Mulai"])), "b:buka c:tunggu"); assert.equal(masihJalan(jalan(k, ["a", "Mulai"], ["b", "Selesai"], ["c", "Selesai"])), false);
});
test("yang boleh kembali ke awal tidak menahan langkah yang berjalan bersamaan", () => {
    const s = [l("a", ["Mulai>b,c"]), l("b", ["Beres>d", "Kurang>a"]), l("c", ["Beres>d", "Kurang>a"]), l("d", ["Setuju>", "Kembali>a"])];
    assert.equal(lihat(jalan(s, ["a", "Mulai"])), "b:buka c:buka");
    // c belum dikerjakan saat a diulang: cukup sekali. b diulang karena a berubah.
    const t = jalan(s, ["a", "Mulai"], ["b", "Beres"], ["c", "Kurang"], ["a", "Mulai"]); assert.equal(lihat(t), "d:tunggu b2:buka c2:buka");
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Kurang"], ["a", "Mulai"])), "c:buka b2:buka");
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Kurang"], ["a", "Mulai"], ["b", "Beres"], ["c", "Beres"])), "d:buka");
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Beres"], ["c", "Beres"], ["d", "Kembali"], ["a", "Mulai"])), "b2:buka c2:buka");
    // c mengembalikan sesudah a selesai dibetulkan untuk b: tetap dibetulkan lagi, dan d menunggu c yang baru.
    const lama: [string, string][] = [["a", "Mulai"], ["b", "Kurang"], ["a", "Mulai"], ["c", "Kurang"]]; assert.equal(lihat(jalan(s, ...lama)), "b2:buka a3:buka"); assert.equal(lihat(jalan(s, ...lama, ["b", "Beres"])), "a3:buka d:tunggu"); assert.equal(lihat(jalan(s, ...lama, ["b", "Beres"], ["a", "Mulai"])), "d:tunggu b3:buka c2:buka");
    // Yang mengulang melihat semua pengembalian sejak terakhir kali mengerjakannya, bukan yang sudah dibetulkan.
    const pukul = (...x: [string, string][]) => x.map(([langkah, hasil], i) => ({ langkah, hasil, selesai: `2026-01-01T0${i}` })), oleh = (...x: [string, string][]) => pengembali(s, pukul(...x), "a").map((y) => y.langkah).join("");
    assert.equal(oleh(["a", "Mulai"], ["b", "Kurang"], ["c", "Kurang"]), "bc"); assert.equal(oleh(["a", "Mulai"], ["b", "Kurang"], ["a", "Mulai"], ["c", "Kurang"]), "c"); assert.equal(oleh(["a", "Mulai"], ["b", "Beres"]), "");
    // Langkah yang sama selesai dua kali tetap dihitung satu.
    const n = [l("a", ["Mulai>b,c,e"]), l("b", ["Ya>d"]), l("c", ["Ya>d", "Ulangi>a"]), l("e", ["Ya>d"]), l("d", ["Beres>"], { jenis: "jumlah", n: 2 })];
    const u = jalan(n, ["a", "Mulai"], ["b", "Ya"], ["c", "Ulangi"], ["a", "Mulai"], ["b", "Ya"]); assert.equal(lihat(u), "e:buka d:tunggu c2:buka");
});
test("yang dikembalikan selalu dikerjakan ulang, juga pada langkah yang menunggu jumlah tertentu", () => {
    const s = [l("a", ["Mulai>b,c,e"]), ...["b", "c", "e"].map((k) => l(k, ["Ya>d"])), l("d", ["Beres>f"], { jenis: "jumlah", n: 2 }), l("f", ["Terima>", "Kembali>d"])];
    assert.equal(lihat(jalan(s, ["a", "Mulai"], ["b", "Ya"], ["c", "Ya"], ["e", "Ya"], ["d", "Beres"], ["f", "Kembali"])), "d2:buka");
    // Susunan dan urutan acak: pekerjaan yang berjalan selalu punya langkah terbuka, tidak ada langkah aktif ganda, dan yang dikembalikan tidak pernah hilang, kecuali ditutup langkah "salah satu cukup" yang dibuka hasil yang sama.
    let biji = 7; const acak = (n: number) => { biji = (biji * 1103515245 + 12345) % 2147483648; return Math.floor(biji / 65536) % n; };
    for (let i = 0; i < 3000; i++) {
        const k = ["a", "b", "c", "d", "e", "f"].slice(0, 3 + acak(4)), alur = k.map((x) => l(x, Array.from({ length: 1 + acak(3) }, (_, h) => `H${h}>${[...new Set(Array.from({ length: acak(3) }, () => k[acak(k.length)]))].join(",")}`), [{}, {}, { jenis: "satu" }, { jenis: "jumlah", n: 2 }][acak(4)] as Partial<Tunggu>));
        let t = mulaiAlur(alur);
        for (let j = 0; j < 25 && masihJalan(t); j++) {
            const buka = t.filter((x) => x.status === "buka"); assert.ok(buka.length, `macet: ${lihat(t)} ${JSON.stringify(alur)}`);
            const x = buka[acak(buka.length)], h = alur.find((y) => y.kode === x.langkah)!.hasil, pilih = h[acak(h.length)], m = maju(alur, t, x.urut, pilih.nama); assert.ok(typeof m !== "string", String(m)); t = m;
            const hidup = t.filter((y) => y.status === "buka" || y.status === "tunggu").map((y) => y.langkah); assert.equal(new Set(hidup).size, hidup.length, lihat(t));
            for (const ke of pilih.ke) if (kembaliKe(alur, x.langkah, [ke])) assert.ok(hidup.includes(ke) || pilih.ke.some((y) => alur.find((z) => z.kode === y)!.tunggu.jenis === "satu"), `${x.langkah} mengembalikan ke ${ke}, tetapi hilang: ${lihat(t)} ${JSON.stringify(alur)}`);
        }
    }
});
test("susunan yang salah ditolak dengan sebabnya", () => {
    assert.match(periksaAlur([l("a", ["Ya>"]), l("b", ["Ya>"])])[0], /"B" tidak dituju langkah mana pun/);
    assert.match(periksaAlur([l("a", ["Ya>b"]), l("b", ["Ya>a"])])[0], /berputar terus/);
    assert.match(periksaAlur([l("a", ["Ya>b"]), l("b", ["Ya>"], { jenis: "jumlah", n: 2 })])[0], /hanya dituju 1 langkah/);
    assert.match(periksaAlur([l("a", ["Ya>b,c,d"]), l("b", ["Ya>e"]), l("c", ["Ya>e"]), l("d", ["Ya>e"]), l("e", ["Ya>"], { jenis: "jumlah", n: 3 })])[0], /Isi jumlahnya 2 sampai 2/);
    // Terlihat hanya dengan mencoba: b dan c tidak pernah berjalan bersamaan, jadi jumlahnya tidak pernah tercapai.
    const s = [l("a", ["Satu>b", "Dua>c", "Tiga>f"]), l("b", ["Ya>e"]), l("c", ["Ya>e"]), l("f", ["Ya>e"]), l("e", ["Ya>"], { jenis: "jumlah", n: 2 })];
    assert.deepEqual(periksaAlur(s), []); const c = telusuri(s); assert.deepEqual(c.mati, ["E"]);
    assert.match(kurangCoba({ ...c, pada: "", petugas: [], salah: [] })[0], /"E" tidak pernah terbuka/); assert.deepEqual(kurangCoba(null), ["Alurnya belum dicoba."]);
});
test("percobaan menghitung semua akhir, terpendek, terpanjang, dan yang bisa terlewat", () => {
    const s = [l("a", ["Lengkap>b", "Kurang>c"]), l("b", ["Bayar>"]), l("c", ["Beres>a", "Batal!"])], c = telusuri(s);
    assert.deepEqual([c.akhir, c.terpendek, c.terpanjang, c.penuh, c.mati, c.lewat], [4, 2, 4, false, [], ["B", "C"]]);
    const lebar = [l("a", [`Mulai>${[..."bcdefghijk"].join(",")}`]), ...[..."bcdefghijk"].map((k) => l(k, ["Ya>z", "Tidak>z", "Ragu>"])), l("z", ["Ya>"])], mulai = Date.now(), p = telusuri(lebar);
    assert.equal(p.penuh, true); assert.deepEqual(p.mati, []); assert.ok(Date.now() - mulai < 5000);
});
test("pekerjaan lama dijalankan di rancangan baru tanpa menyentuhnya, dan pemindahan versi", () => {
    const baru = [l("a", ["Lengkap>n", "Kurang>c"]), l("n", ["Cocok>b"]), l("b", ["Bayar>"]), l("c", ["Beres>a"])];
    assert.deepEqual(putarUlang(baru, [{ langkah: "a", hasil: "Lengkap" }, { langkah: "b", hasil: "Bayar" }]), { berhenti: "B belum terbuka", sisa: [], tak: 0 });
    assert.deepEqual(putarUlang(baru, [{ langkah: "a", hasil: "Setuju" }]).berhenti, 'A tidak mengenal hasil "Setuju"');
    assert.deepEqual(putarUlang(baru, [{ langkah: "a", hasil: "Kurang" }, { langkah: "c", hasil: "Beres" }, { langkah: "lama", hasil: "Ya" }]), { berhenti: null, sisa: ["A"], tak: 1 });
    assert.equal(tahanPindah([{ langkah: "a", status: "selesai" }, { langkah: "b", status: "buka" }], baru), null); assert.match(tahanPindah([{ langkah: "lama", status: "buka" }], baru)!, /tidak ada di versi baru/);
});
test("isian layar dibaca ketat", () => {
    const s = [l("a", ["Ya>b"]), l("b", ["Ya>"])];
    assert.deepEqual(bacaLangkah(JSON.parse(JSON.stringify(s))), s);
    const salah = (x: object) => bacaLangkah([{ ...s[0], ...x }, s[1]]);
    for (const [x, pola] of [[{ nama: "" }, /tulis namanya/], [{ nama: "B" }, /dipakai dua kali/], [{ tugas: " " }, /yang harus dikerjakan/], [{ petugas: { jenis: "jabatan", id: "" } }, /pilih petugasnya/], [{ jam: 0 }, /batas waktunya/], [{ jam: 1.5 }, /batas waktunya/], [{ tunggu: { jenis: "toString" } }, /syarat membukanya/], [{ hasil: [] }, /pilihan hasil/], [{ hasil: [{ nama: "Ya", ke: ["zz"], tutup: false }] }, /tidak ditemukan/], [{ hasil: [{ nama: "Ya", ke: ["b"], tutup: true }] }, /tidak ditemukan/], [{ hasil: [{ nama: "Ya", ke: [] }, { nama: "ya", ke: [] }] }, /ditulis dua kali/], [{ kode: "b" }, /tidak dikenal/]] as [object, RegExp][]) assert.match(salah(x) as string, pola, JSON.stringify(x));
    assert.equal(bacaLangkah([]), "Tulis paling sedikit satu langkah."); assert.equal(bacaLangkah("x"), "Tulis paling sedikit satu langkah.");
});
test("gambar: gabungan diletakkan di bawah langkah terjauhnya, dan yang kembali ditandai", () => {
    const g = susunGambar([l("a", ["Mulai>b,c"]), l("b", ["Beres>d"]), l("c", ["Beres>e"]), l("e", ["Beres>d", "Cukup>d"]), l("d", ["Kembali>a", "Setuju>"])]);
    assert.deepEqual(g.baris, [["a"], ["b", "c"], ["e"], ["d"]]); assert.deepEqual(g.garis.filter((x) => x.balik), [{ dari: "d", ke: "a", label: "Kembali", balik: true }]); assert.equal(g.garis.find((x) => x.dari === "e")!.label, "Beres / Cukup");
    const s = [l("a", ["Lanjut>b"]), l("b", ["Lanjut>c", "Ulangi>b"]), l("c", ["Beres>", "Betulkan>b"])]; assert.deepEqual([kembaliKe(s, "a", ["b"]), kembaliKe(s, "b", ["c"]), kembaliKe(s, "b", ["b"]), kembaliKe(s, "c", ["b"]), kembaliKe(s, "c", [])], [false, false, true, true, false]);
});
