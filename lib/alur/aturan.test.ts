/* Uji ./aturan: bentuk isian, susunan yang salah, mesin langkah (bersamaan, tiga syarat membuka, mengulang, menutup), percobaan semua jalur, dan pembandingan versi. */
import test from "node:test";
import assert from "node:assert/strict";
import { bacaLangkah, catatanUrutan, ikutUrutan, kembaliKe, kurangCoba, lanjutnya, maju, masihJalan, mulaiAlur, pengembali, periksaAlur, putarUlang, susunGambar, tahanPindah, telusuri, type Langkah, type Tugas, type Tunggu } from "./aturan.ts";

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
test("langkah gabungan tidak terbuka selama ada yang ditolak dan belum selesai dibetulkan", () => {
    const YA = "Ya>d", periksa = (tolak: string) => [l("b", [YA, `Tolak>${tolak}`]), l("c", [YA, `Tolak>${tolak}`])], a = l("a", ["Kirim>b,c"]), d = l("d", ["Bayar>"]);
    // Lewat langkah perbaikan, pada penolakan pertama.
    const p = [a, ...periksa("p"), d, l("p", ["Beres>a"])]; assert.equal(lihat(jalan(p, ["a", "Kirim"], ["b", "Tolak"], ["c", "Ya"])), "p:buka d:tunggu"); assert.equal(lihat(jalan(p, ["a", "Kirim"], ["b", "Tolak"], ["c", "Ya"], ["p", "Beres"], ["a", "Kirim"], ["c", "Ya"])), "d:tunggu b2:buka");
    // Perbaikannya hanya kembali ke salah satu pemeriksa.
    const q = [a, ...periksa("p"), d, l("p", ["Beres>b"])]; assert.equal(lihat(jalan(q, ["a", "Kirim"], ["b", "Ya"], ["c", "Tolak"])), "d:tunggu p:buka"); assert.equal(lihat(jalan(q, ["a", "Kirim"], ["b", "Ya"], ["c", "Tolak"], ["p", "Beres"], ["b", "Ya"])), "d:buka");
    // Perbaikannya kembali ke semua pemeriksa: pemeriksanya tetap berjalan bersamaan sejak awal.
    const m = [a, l("b", ["Ya>e", "Tolak>p"]), l("e", [YA, "Tolak>p"]), l("c", [YA, "Tolak>p"]), d, l("p", ["Beres>b,c"])]; assert.equal(lihat(jalan(m, ["a", "Kirim"])), "b:buka c:buka"); assert.equal(lihat(jalan(m, ["a", "Kirim"], ["b", "Tolak"], ["c", "Ya"], ["p", "Beres"])), "d:tunggu b2:buka c2:buka"); assert.deepEqual(susunGambar(m).garis.filter((x) => x.balik).map((x) => x.dari + x.ke), ["pb", "pc"]);
    // Jalan pintas langsung ke pengesahan: yang kembali tetap hanya penolakannya, di urutan mana pun hasil jalan pintasnya ditulis.
    for (const awal of [["Biasa>b", "Mendesak>s"], ["Mendesak>s", "Biasa>b"]]) for (const batal of [[], ["Batal>"]]) {
        const w = [l("a", awal), l("b", ["Ya>c"]), l("c", ["Ya>d,e", ...batal]), l("d", ["Ya>s"]), l("e", ["Ya>s"]), l("s", ["Setuju>", "Tolak>c"])]; assert.deepEqual(susunGambar(w).garis.filter((x) => x.balik).map((x) => x.dari + x.ke), ["sc"]);
        assert.equal(lihat(jalan(w, ["a", "Biasa"], ["b", "Ya"], ["c", "Ya"], ["d", "Ya"])), "e:buka s:tunggu"); assert.equal(lihat(jalan(w, ["a", "Mendesak"], ["s", "Tolak"], ["c", "Ya"], ["e", "Ya"])), "d:buka s2:tunggu"); assert.equal(lanjutnya(w[5].hasil[1], w, "s"), "kembali ke C"); assert.equal(lanjutnya(w[3].hasil[0], w, "d"), "lanjut ke S");
    }
    // Sama, dan pemeriksa pertamanya juga bisa mengembalikan ke yang memulai.
    const u = [l("a", ["Biasa>c", "Mendesak>s"]), l("c", ["Ya>d,e", "Kurang>a"]), l("d", ["Ya>s"]), l("e", ["Ya>s", "Tidak perlu>"]), l("s", ["Setuju>", "Tolak>c"])]; assert.deepEqual(susunGambar(u).garis.filter((x) => x.balik).map((x) => x.dari + x.ke), ["ca", "sc"]);
    assert.equal(lihat(jalan(u, ["a", "Biasa"], ["c", "Ya"])), "d:buka e:buka"); assert.equal(lihat(jalan(u, ["a", "Biasa"], ["c", "Ya"], ["d", "Ya"])), "e:buka s:tunggu"); assert.equal(lihat(jalan(u, ["a", "Biasa"], ["c", "Ya"], ["d", "Ya"], ["e", "Tidak perlu"])), "s:buka");
    // Pengesahannya keliru ditulis lebih dulu: arahnya terbaca lain, tetapi pemeriksa lain tetap ditunggu, dan percobaannya menyebutkannya.
    const v = [u[0], u[4], u[1], u[2], u[3]]; assert.equal(lihat(jalan(v, ["a", "Biasa"], ["c", "Ya"])), "d:buka e:buka"); assert.equal(lihat(jalan(v, ["a", "Biasa"], ["c", "Ya"], ["d", "Ya"])), "e:buka s:tunggu"); const urut = (x: Langkah[]) => ikutUrutan(x).map((y) => y.langkah.kode + "<" + y.lain.map((z) => z.kode)); assert.deepEqual([urut(v), urut(u), urut(m), urut(p)], [["s<c"], ["c<s"], [], []]);
    // Pengesahan yang juga bisa meminta perbaikan tidak terbuka selagi seorang pemeriksa meminta perbaikan, juga bila perbaikannya bisa dibatalkan.
    for (const beres of [["Beres>a"], ["Beres>a", "Batal>"], ["Beres>c", "Batal>"], ["Beres>q"]]) for (const urutan of [[["b", "Ya"], ["c", "Tolak"]], [["c", "Tolak"], ["b", "Ya"]]] as [string, string][][]) {
        const w = [a, l("b", [YA, "Tolak>p"]), l("c", [YA, "Tolak>p"]), l("d", ["Setuju>", "Tolak>p"]), l("p", beres), ...(beres[0] === "Beres>q" ? [l("q", ["Beres>a", "Batal>"])] : [])], t = jalan(w, ["a", "Kirim"], ...urutan); assert.equal(lihat(t).split(" ").sort().join(" "), "d:tunggu p:buka", beres.join());
        if (beres.length > 1) assert.equal(lihat(jalan(w, ["a", "Kirim"], ...urutan, ["p", "Batal"])), "d:buka");
        assert.deepEqual(telusuri(w).dulu, w.length > 5 ? [["P", "D"], ["Q", "D"]] : beres.length > 1 ? [["P", "D"]] : []);
        // Pengesahnya membaca hal yang sama dengan penyusunnya.
        assert.equal(catatanUrutan(w, { ...telusuri(w), pada: "", petugas: [], salah: [] }).length, ikutUrutan(w).length + telusuri(w).dulu.length);
        // Bentuknya sama, tetapi yang diminta pemeriksa pemeriksaan tambahan sebelum pengesahan: urutan majunya yang berlaku.
        for (const e of [["Aman>f"], ["Aman>f", "Berhenti>"]]) { const x = [a, l("b", ["Ya>f", "Tolak>e"]), l("c", ["Ya>f", "Tolak>e"]), l("e", e), l("f", ["Setuju>", "Tolak>a"])], t2 = jalan(x, ["a", "Kirim"], ...urutan); assert.equal(lihat(t2).split(" ").sort().join(" "), "e:buka f:tunggu"); assert.deepEqual(telusuri(x).dulu, e.length > 1 ? [["E", "F"]] : []); }
    }
    // Perbaikan yang hanya mengulang satu cabang tidak menahan cabang lain.
    const c2 = [a, l("b", [YA, "Tolak>p"]), l("p", ["Beres>b"]), l("c", ["Ya>e"]), l("e", [YA]), l("d", ["Bayar>", "Tolak>a"])]; assert.equal(lihat(jalan(c2, ["a", "Kirim"], ["b", "Tolak"], ["c", "Ya"])), "p:buka e:buka");
    // Pemeriksaan tambahan keliru ditulis sesudah pengesahan: pemeriksa yang harus mengulang tetap didahulukan dari pengesahan.
    const w = [a, l("b", [YA, "Tolak>p"]), l("c", [YA, "Tolak>e"]), l("d", ["Setuju>", "Tolak>e"]), l("p", ["Beres>b"]), l("e", ["Aman>d"])]; assert.equal(lihat(jalan(w, ["a", "Kirim"], ["c", "Tolak"], ["b", "Tolak"], ["e", "Aman"], ["p", "Beres"])), "d:tunggu b2:buka");
    // Dua perbaikan yang terpisah selesai dulu, baru pekerjaannya diperiksa ulang sekali.
    const y = [a, l("b", [YA, "Tolak>p"]), l("c", [YA, "Tolak>q"]), d, l("p", ["Beres>a"]), l("q", ["Beres>a"])]; assert.equal(lihat(jalan(y, ["a", "Kirim"], ["b", "Tolak"], ["c", "Tolak"], ["p", "Beres"])), "q:buka a2:tunggu"); assert.equal(lihat(jalan(y, ["a", "Kirim"], ["b", "Tolak"], ["c", "Tolak"], ["p", "Beres"], ["q", "Beres"])), "a2:buka");
    // Perbaikan yang baru diminta selagi pekerjaannya diulang langsung dimulai, dan pemeriksaan ulangnya menunggu perbaikan itu.
    const telat = [["a", "Kirim"], ["b", "Tolak"], ["p", "Beres"], ["c", "Tolak"], ["a", "Kirim"]] as [string, string][]; assert.equal(lihat(jalan(y, ...telat)), "q:buka b2:tunggu c2:tunggu"); assert.equal(lihat(jalan(y, ...telat, ["q", "Beres"], ["a", "Kirim"], ["b", "Ya"], ["c", "Ya"])), "d:buka");
    // Kembali langsung, dan yang sudah setuju menolak pada putaran kedua.
    const k = [a, ...periksa("a"), d]; assert.equal(lihat(jalan(k, ["a", "Kirim"], ["b", "Ya"], ["c", "Tolak"], ["a", "Kirim"], ["c", "Ya"], ["b", "Tolak"])), "d:tunggu a3:buka");
    // Persetujuan yang sedang diulang tidak dihitung, juga pada syarat jumlah.
    const r = [a, l("b", ["Ya>e"]), l("e", [YA]), l("c", [YA, "Tolak>a"]), d]; assert.equal(lihat(jalan(r, ["a", "Kirim"], ["b", "Ya"], ["e", "Ya"], ["c", "Tolak"], ["a", "Kirim"], ["c", "Ya"])), "d:tunggu b2:buka");
    const n = [l("a", ["Kirim>b,c,e"]), ...periksa("a"), l("e", [YA, "Tolak>a"]), l("d", ["Bayar>", "Ulang>a"], { jenis: "jumlah", n: 2 })]; assert.equal(lihat(jalan(n, ["a", "Kirim"], ["b", "Ya"], ["c", "Tolak"], ["a", "Kirim"], ["c", "Ya"])), "e:buka d:tunggu b2:buka");
    // Yang terlambat pada putaran kedua tidak mengulang langkah yang sudah cukup.
    assert.equal(lihat(jalan(n, ["a", "Kirim"], ["b", "Ya"], ["c", "Ya"], ["e", "Ya"], ["d", "Ulang"], ["a", "Kirim"], ["b", "Ya"], ["c", "Ya"], ["d", "Bayar"], ["e", "Ya"])), "");
    // Keputusan terakhir yang dihitung: bila tidak ada lagi yang mengirim ke sana, langkahnya dilewati.
    const z = [a, l("b", [YA, "Tidak perlu>"]), l("c", [YA, "Tolak>a", "Tidak perlu>"]), d]; assert.equal(lihat(jalan(z, ["a", "Kirim"], ["b", "Ya"], ["c", "Tolak"], ["a", "Kirim"], ["b", "Tidak perlu"], ["c", "Tidak perlu"])), "d:lewat");
    // Terima sebagian: yang diteruskan langsung berjalan, sisanya diulang, dan pemeriksa lain tetap ditunggu.
    const o = [a, l("b", [YA]), l("c", [YA, "Sebagian>d,a"]), d]; assert.equal(lihat(jalan(o, ["a", "Kirim"], ["b", "Ya"], ["c", "Sebagian"])), "d:buka a2:buka"); assert.equal(lihat(jalan(o, ["a", "Kirim"], ["c", "Sebagian"])), "b:buka d:tunggu a2:buka"); assert.equal(lihat(jalan(o, ["a", "Kirim"], ["c", "Sebagian"], ["a", "Kirim"], ["b", "Ya"])), "d:buka c2:buka");
    // Susunan acak yang semuanya menunggu semua: saat sebuah langkah terbuka, tidak ada lagi yang menuju ke sana, kecuali yang dikembalikan.
    let biji = 11, terbuka = 0; const acak = (x: number) => { biji = (biji * 1103515245 + 12345) % 2147483648; return Math.floor(biji / 65536) % x; };
    for (let i = 0; i < 3000; i++) {
        const kode = ["a", "b", "c", "d", "e", "f", "g"].slice(0, 4 + acak(4)), s = kode.map((x) => l(x, Array.from({ length: 1 + acak(2) }, (_, h) => `H${h}>${[...new Set(Array.from({ length: 1 + acak(2) }, () => kode[acak(kode.length)]))].join(",")}`).concat(acak(2) ? ["Selesai>"] : [])));
        if (s.some((x) => x.hasil.some((h) => new Set(h.ke.map((k) => kembaliKe(s, x.kode, [k]))).size > 1))) continue;
        const menuju = (dari: string) => { const ada = new Set<string>(), antre = [dari]; while (antre.length) { const k = antre.pop()!; for (const ke of s.find((x) => x.kode === k)!.hasil.flatMap((h) => h.ke)) if (!kembaliKe(s, k, [ke]) && !ada.has(ke)) { ada.add(ke); antre.push(ke); } } return ada; };
        // Langkah perbaikan, yang semua hasilnya mengembalikan, langsung dimulai begitu diminta.
        const betulkan = new Set<string>(); for (let ubah = true; ubah;) { ubah = false; for (const x of s) if (!betulkan.has(x.kode) && x.hasil.every((h) => h.ke.some((k) => kembaliKe(s, x.kode, [k]) || betulkan.has(k)))) { betulkan.add(x.kode); ubah = true; } }
        // Yang hasil biasanya mengembalikan pekerjaan boleh mendahului yang masih menunggu, tetapi tidak yang sedang dikerjakan.
        const pulang = (k: string, lihat = new Set<string>()): boolean => !lihat.has(k) && (lihat.add(k), s.find((q) => q.kode === k)!.hasil[0].ke.some((x) => kembaliKe(s, k, [x]) || betulkan.has(x) || pulang(x, lihat)));
        const sampai = (dari: string, ke: string) => { const ada = new Set(s.find((q) => q.kode === dari)!.hasil.flatMap((h) => h.ke)); for (const k of ada) for (const x of s.find((q) => q.kode === k)!.hasil.flatMap((h) => h.ke)) ada.add(x); return ada.has(ke); };
        let t = mulaiAlur(s);
        for (let j = 0; j < 30 && masihJalan(t); j++) {
            const buka = t.filter((x) => x.status === "buka"), x = buka[acak(buka.length)], h = s.find((y) => y.kode === x.langkah)!.hasil, pilih = h[acak(h.length)], dulu = new Set(buka.map((y) => y.urut)), m = maju(s, t, x.urut, pilih.nama) as Tugas[]; t = m;
            for (const y of t) if (y.status === "buka" && !dulu.has(y.urut) && !betulkan.has(y.langkah) && !y.dari.some((u) => kembaliKe(s, t[u - 1].langkah, [y.langkah]))) { terbuka++; const masih = t.find((w) => w !== y && (w.status === "buka" || (w.status === "tunggu" && !(pulang(y.langkah) && sampai(y.langkah, w.langkah)))) && menuju(w.langkah).has(y.langkah)); assert.ok(!masih, `${y.langkah}${y.putaran} terbuka selagi ${masih?.langkah} berjalan: ${lihat(t)} ${JSON.stringify(s.map((w) => [w.kode, w.hasil.map((v) => v.ke)]))}`); }
        }
    }
    assert.ok(terbuka > 1000, String(terbuka));
});
test("pengesahan tidak pernah terbuka selagi perbaikan yang diminta seorang pemeriksa belum selesai", () => {
    let biji = 3, terbuka = 0; const acak = () => (biji = (biji * 48271) % 2147483647) / 2147483647, pilih = (n: number) => Math.floor(acak() * n);
    for (let i = 0; i < 400; i++) {
        // Beberapa pemeriksa, satu atau dua perbaikan yang bisa berantai dan bisa batal, lalu pengesahan yang juga bisa menolak. Hasil yang biasa ditulis lebih dulu.
        const periksa = ["b", "c", "d"].slice(0, 1 + pilih(3)), nP = 1 + pilih(2), batal = () => (acak() < 0.4 ? ["Batal>"] : []), tolak = pilih(3), dua = acak() < 0.25;
        const semua = [l("a", [`Kirim>${periksa}`]), ...periksa.map((x, j) => l(x, ["Ya>s", `Tolak>${acak() < 0.8 ? `p${j % nP}` : "a"}`])), l("s", [`Setuju>${dua ? "t" : ""}`, ...(tolak ? [`Tolak>${tolak === 1 ? `p${pilih(nP)}` : "a"}`] : [])]), ...(dua ? [l("t", ["Setuju>", `Tolak>p${pilih(nP)}`])] : [])];
        for (let j = 0; j < nP; j++) { const ke = acak() < 0.7 ? "a" : periksa[j % periksa.length]; semua.push(...(acak() < 0.4 ? [l(`p${j}`, [`Beres>q${j}`, ...batal()]), l(`q${j}`, [`Beres>${ke}`, ...batal()])] : [l(`p${j}`, [`Beres>${ke}`, ...batal()])])); }
        const ada = new Set(["a"]); for (const k of ada) for (const ke of semua.find((x) => x.kode === k)!.hasil.flatMap((h) => h.ke)) ada.add(ke);
        const s = semua.filter((x) => ada.has(x.kode)); assert.deepEqual(periksaAlur(s), []);
        for (let n = 0; n < 20; n++) {
            let t = mulaiAlur(s);
            for (let j = 0; j < 60 && masihJalan(t); j++) {
                const buka = t.filter((x) => x.status === "buka"), x = buka[pilih(buka.length)], h = s.find((y) => y.kode === x.langkah)!.hasil, dulu = new Set(buka.map((y) => y.urut)); t = maju(s, t, x.urut, h[h.length > 1 && j < 16 && acak() < 0.45 ? 1 : 0].nama) as Tugas[];
                const belum = (u: number): boolean => t.some((w) => w.dari.includes(u) && /^[pq]/.test(w.langkah) && (w.status === "buka" || w.status === "tunggu" || belum(w.urut)));
                for (const y of t) if (y.status === "buka" && !dulu.has(y.urut) && /^[st]/.test(y.langkah)) { terbuka++; const minta = periksa.find((k) => { const w = t.filter((z) => z.langkah === k).at(-1)!; return w.hasil === "Tolak" && belum(w.urut); }); assert.ok(!minta, `${y.langkah} terbuka selagi perbaikan dari ${minta} belum selesai: ${lihat(t)} ${JSON.stringify(s.map((w) => [w.kode, w.hasil.map((v) => v.ke)]))}`); }
            }
        }
    }
    assert.ok(terbuka > 1000, String(terbuka));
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
    // Selesainya selalu disertai pengulangan, jadi pekerjaannya tidak pernah berakhir.
    const g = [l("a", ["Kirim>b"]), l("b", ["Lanjut>c,a", "Ulang>a"]), l("c", ["Selesai>"])]; assert.deepEqual(periksaAlur(g), []); assert.match(kurangCoba({ ...telusuri(g), pada: "", petugas: [], salah: [] })[0], /Tidak ada kemungkinan yang sampai selesai/);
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
