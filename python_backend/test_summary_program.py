"""Self-check summary_program: aturan umum, penjaga, gabung, dan jalur ekstrak utuh dengan penyedia tiruan (tanpa jaringan):
Mistral (cadangan, SUMMARY_AI_PROVIDER=mistral) dan router Ariaseta (bawaan).
Pakai: python test_summary_program.py (ikut run_checks.py). SQLite sementara lewat SUMMARY_STORE_PATH."""
import asyncio
import copy
import json
import os
import tempfile
from pathlib import Path

import fitz
import httpx

tmp = tempfile.mkdtemp()
os.environ["SUMMARY_STORE_PATH"] = str(Path(tmp) / "t.sqlite3")
os.environ["MISTRAL_API_KEY"] = "uji"
os.environ["SUMMARY_AI_PROVIDER"] = "mistral"
import summary_ai  # noqa: E402
import summary_program as sp  # noqa: E402

MASTER = [{"kode_barang": k, "nama_barang": n, "kelompok_barang": "ANLENE", "variant": "", "gramasi": g} for k, n, g in
          [("A1", "ANLENE COKLAT 25GR X 12 SCH", "25GR"), ("A2", "ANLENE VANILA 25GR X 12 SCH", "25GR"),
           ("A3", "ANLENE COKLAT 230GR BOX", "230GR"), ("A1B", "B> ANLENE COKLAT 25GR X 12 SCH", "25GR")]]
M = sp.indeks_master(MASTER)


def rule(rid="R1", nama="ANLENE SACHET", kode=("A1", "A2"), mn=4, tipe="bonus_barang", komponen=(), bonus=(1, "RTG"), kutipan="BUY 4 CS FREE 1 RENCENG"):
    return {"rule_id": rid, "program_id": "P1", "section_id": "P1-S1", "kolom_id": "P1-S1-K1",
            "barang": {"nama_di_surat": nama, "kode_barang": list(kode), "kelompok_barang": "ANLENE", "gramasi": "25GR"},
            "ketentuan": {"min": mn, "max": None, "satuan": "CTN", "kelipatan": None},
            "benefit": {"tipe": tipe, "komponen": [{"nama": n, "nilai": v, "satuan": s, "beban": "principal"} for n, v, s in komponen],
                        "nominal_per": None, "teks_tampilan": "", "bonus": bonus and {"kode_barang": list(kode), "qty": bonus[0], "satuan": bonus[1]}},
            "sumber": {"halaman": 1, "kutipan": kutipan}}


def doc(*rules):
    return {"principal": "UJI", "programs": [{"program_id": "P1", "no_surat": "001", "syarat_claim": {"batas_klaim_tanggal": None},
                                             "sections": [{"section_id": "P1-S1", "kolom": [{"kolom_id": "P1-S1-K1"}]}]}],
            "item_rules": list(rules), "flags": [], "validasi": {"jumlah_baris_produk_di_surat": len(rules), "jumlah_item_rules": len(rules), "jumlah_rule_tanpa_kode": 0}}


# aturan umum: kode B keluar, CR bukan potongan, "28+8" mengisi minimum, voucher keluar tapi hanger tetap, kelipatan L08
d = sp.umum(doc(rule(nama="ANLENE COKLAT", kode=("A1", "A1B")),
                rule("R2", mn=None, komponen=[("CR", 22.2, "%")], bonus=(8, "PCS"), kutipan="Anlene Sachet | 28+8 | 22.2%"),
                rule("R3", tipe="voucher", komponen=[("Voucher", 3000, "RP")], bonus=None),
                rule("R4", tipe="sewa_display", komponen=[("Hanger", 25000, "RP")], bonus=None),
                rule("R5", komponen=[("Cost Ratio Promo", 25, "%"), ("Disc", 2, "%")])), M)
r1, r2 = d["item_rules"][0], d["item_rules"][1]
assert r1["barang"]["kode_barang"] == ["A1"] and r1["benefit"]["bonus"]["kode_barang"] == ["A1"], r1
assert r2["ketentuan"]["min"] == 28 and r2["benefit"]["komponen"] == [] and r2["ketentuan"]["kelipatan"] is True, r2
assert [r["rule_id"] for r in d["item_rules"]] == ["R1", "R2", "R4", "R5"] and d["flags"][-1]["jenis"] == "di_luar_cakupan", d["flags"]
assert [x["nama"] for x in d["item_rules"][3]["benefit"]["komponen"]] == ["Disc"], "CR bernama panjang (Gemini) juga bukan potongan"

# kode P> keluar (L02 URC), kecuali Primarasa/Collins yang programnya justru hanya kode P> (pemilik 20 Nov 2026)
MP = sp.indeks_master(MASTER + [{"kode_barang": "C1P", "nama_barang": "P> COLLINS DIP GLAZE 1KG", "kelompok_barang": "P> COLLINS", "variant": "", "gramasi": "1KG"}])
for principal, isi in (("PRIMARASA", ["C1P"]), ("Collins", ["C1P"]), ("URC", [])):
    d = doc(rule(kode=("C1P", "A1B"), tipe="diskon_persen", komponen=[("Disc", 6, "%")], bonus=None)) | {"principal": principal}
    assert sp.umum(d, MP)["item_rules"][0]["barang"]["kode_barang"] == isi, principal
assert "### PRIMARASA" in sp.referensi("PRIMARASA") and "HANYA" in sp.referensi("PRIMARASA").upper()

# bonus + diskon % = diskon_persen, satuan bonus CS -> CTN, L09 batas atas hanya strata potongan murni (strata bonus dibiarkan)
d = sp.umum(doc(rule(komponen=[("Add disc", 2, "%")], bonus=(1, "CS")), rule("R2", mn=12, komponen=[("Add disc", 3, "%")]),
                rule("R3", kode=("A3",), mn=800000, tipe="diskon_persen", komponen=[("Disc", 2.5, "%")], bonus=None),
                rule("R4", kode=("A3",), mn=3000000, tipe="diskon_persen", komponen=[("Disc", 3, "%")], bonus=None)), M)
r1, r2, r3, r4 = d["item_rules"]
assert r1["benefit"]["tipe"] == "diskon_persen" and r1["benefit"]["bonus"]["satuan"] == "CTN", r1["benefit"]
assert r1["ketentuan"]["max"] is None and r2["ketentuan"]["max"] is None, "strata bonus kelipatan tanpa batas atas (Dahlia Nov 2026)"
assert (r3["ketentuan"]["max"], r4["ketentuan"]["max"]) == (2999999, None), (r3["ketentuan"], r4["ketentuan"])
d = sp.umum(doc(rule(kode=("A3",), mn=4, tipe="potongan_nominal", komponen=[("Pot harga tambahan", 50000, "RP")], bonus=None),
                rule("R2", kode=("A3",), mn=12, tipe="potongan_nominal", komponen=[("Pot hanger", 25000, "RP")], bonus=None)), M)
assert d["item_rules"][0]["ketentuan"]["max"] is None, "benefit turun = dua program berdampingan (hanger Fonterra), bukan strata"

# nama + varian sama di satu surat = kode sama: sebagian dilengkapi bila mayoritas baris lain sepakat, dan tetap ditandai (Priskila MTI)
d = sp.umum(doc(rule(kode=("A1", "A2")), rule("R2", kode=("A2", "A1")), rule("R3", kode=("A1",))), M)
r3 = d["item_rules"][2]
assert set(r3["barang"]["kode_barang"]) == {"A1", "A2"} == set(r3["benefit"]["bonus"]["kode_barang"]), r3
assert [(f["rule_id"], f["tingkat"]) for f in d["flags"]] == [("R3", "perlu_cek")], d["flags"]
d = sp.umum(doc(rule(kode=("A1", "A2")), rule("R2", kode=("A1",))), M)
assert d["item_rules"][1]["barang"]["kode_barang"] == ["A1"] and not d["flags"], "satu lawan satu tidak ditebak, biar penjaga G8 bertanya"
d = doc(rule(kode=("A1", "A2")), rule("R2", kode=("A1", "A2")), rule("R3", kode=("A1",)), rule("R4", kode=()))
d["item_rules"][2]["barang"]["variant"] = "Vanilla"
d = sp.umum(d, M)
assert [len(r["barang"]["kode_barang"]) for r in d["item_rules"]] == [2, 2, 1, 0], "varian berbeda atau tanpa kode tidak disamakan"

# L24: baris yang suratnya menyebut hanya area lain dikeluarkan dan dilaporkan (Gumindo 0181, produksi 16 Des 2026)
def area(*syarat):
    x = doc(*(rule(f"R{i}", mn=3 - i, tipe="potongan_nominal", komponen=[("Potongan", 10000 * (3 - i), "RP")], bonus=None) for i in (1, 2)))
    for i, (r, t) in enumerate(zip(x["item_rules"], syarat), 1):
        r["kolom_id"], r["ketentuan"]["syarat_tambahan"] = f"P1-S1-K{i}", [t] if t else []
        r["benefit"].update(nominal_per="paket" if i == 1 else "ctn", teks_tampilan=f"Rp{10000 * (3 - i)}")
    x["programs"][0]["sections"][0].update(label="60gr", kolom=[{"kolom_id": "P1-S1-K1", "label": "Min. 2 CTN"}, {"kolom_id": "P1-S1-K2", "label": "Min. 1 CTN"}])
    return sp.umum(x, M)
x = area("Area: Kalimantan, Sulawesi, Sumbagsel", "Area: Sumbagut, Jabodetabek, Jabar, Jateng, Jatim, Bali Nusra")
assert [r["rule_id"] for r in x["item_rules"]] == ["R1"] and [k["label"] for k in x["programs"][0]["sections"][0]["kolom"]] == ["Min. 2 CTN"], x
assert [f["tingkat"] for f in x["flags"]] == ["info"] and "Jabodetabek" in x["flags"][0]["pesan"], x["flags"]
x = area("Area: Jawa Barat", "Area: Jabodetabek")
assert len(x["item_rules"]) == 2 and [f["tingkat"] for f in x["flags"]] == ["perlu_cek"], "seluruh program area lain: ditanya, tidak dibuang"
for t in ("Hanya toko Jawa Motor", "Area: nasional termasuk Bali", "Area: Jatim dan Sulawesi", "Harga Jabodetabek berlaku untuk semua area", None):
    assert len(area(None, t)["item_rules"]) == 2, t
assert [r["ketentuan"]["max"] for r in area(None, None)["item_rules"]] == [None, None], "Rp20.000/2 CTN dan Rp10.000/CTN bukan strata"
for t in ("Area: Jabodetabek (min. 1 CTN)", "Area: Jawa - min 3 ctn"):
    assert len(area(None, t)["item_rules"]) == 1, t
for t in ("Kecuali Jawa", "Area: Jawa (kecuali Makassar)", "Alfamart Jakarta"):
    assert len(area(None, t)["item_rules"]) == 2, t
# nominal_per tidak bermakna untuk diskon persen: isian yang tidak seragam tidak menghapus batas atas strata (L09)
x = doc(*(rule(f"R{n}", mn=n, tipe="diskon_persen", komponen=[("Diskon", n, "%")], bonus=None) for n in (1, 5)))
x["item_rules"][0]["benefit"]["nominal_per"], x["item_rules"][1]["benefit"]["nominal_per"] = None, "paket"
assert [r["ketentuan"]["max"] for r in sp.umum(x, M)["item_rules"]] == [4, None]
# "kolom K2" = kolom_id buatan pembaca: kalimatnya tidak dicetak di Form (Gumindo 0181, produksi 16 Des 2026), kalimat lain di catatan yang sama tetap
buang = []
assert sp._isi_surat_saja(["Kolom K1 untuk Kalimantan, Sulawesi, Sumbagsel; K2 untuk Sumbagut, Jabodetabek, Jabar, Jateng, Jatim, Bali Nusra.",
                           "Strata >2 dan >25 CTN digabung menjadi kolom K2 karena Claim identik; item_rules tetap mengikuti strata asli surat.",
                           "Kolom K3 (lampion) diekstrak tapi tidak dicetak", "Kolom K1 untuk toko Retail; NO RETURN",
                           "Klaim digabung per bulan. Kolom K2 untuk Grosir", "Berlaku untuk K1010001006010; klaim per nota"], buang) \
    == ["NO RETURN", "Klaim digabung per bulan", "Berlaku untuk K1010001006010; klaim per nota"] and len(buang) == 5

# G11: surat mewajibkan potongan/bonus tertulis di faktur, Form tidak memuatnya -> ditambahkan + ditanyakan (Gumindo 0181, produksi 16 Des 2026)
def faktur(isi, ket=(), dok=(), cat=(), syarat=(), contoh=None, no="0181/GBM/MKT/XI/26", lain=()):
    x = doc(rule("R1"))
    x["programs"][0].update(no_surat="0181/GBM/MKT/XI/26", keterangan=list(ket), syarat_claim={**x["programs"][0]["syarat_claim"], "dokumen": list(dok)})
    x["programs"][0]["sections"][0]["catatan"], x["item_rules"][0]["ketentuan"]["syarat_tambahan"] = list(cat), list(syarat)
    x = sp._syarat_faktur(x, [("a.pdf", f"No : {no}\n{isi}"), *lain], contoh)
    return x["programs"][0]["keterangan"][len(ket):], [(f["tingkat"], f["program_id"]) for f in x["flags"]], "".join(f["pesan"] for f in x["flags"])
REBO = "4. Pada Faktur penjualan harus tertulis potongan Rp.10.000 per karton untuk Kuaci Rebo 60gr atau\n potongan Rp.20.000 per 2 karton\n5. Rekap penjualan"
for isi, jenis in ((REBO, "Potongan"), ("4. Bonus Produk wajib tercantum dalam Invoice Pembelian toko.", "Bonus"), ("6. Bonus harus tercantum di faktur pembelian outlet ke RD.", "Bonus"),
                   ("- Promo berlaku kelipatan dan wajib dicantumkan pada faktur.", "Promo"), ("Potongan Rp.20.000 per karton wajib\ntercantum di nota toko", "Potongan"),
                   ("Distributor wajib mencantumkan diskon pada faktur penjualan", "Diskon"), ("<tr><td>Disc **harus** ditulis di invoice</td></tr>", "Diskon")):
    tambah, tanda, pesan_ = faktur(isi)
    assert tambah == [f"{jenis} wajib tertulis di faktur penjualan"] and tanda == [("perlu_cek", "P1")], (isi, tambah, tanda)
assert "potongan Rp.20.000 per 2 karton" in faktur(REBO)[2] and "Rekap" not in faktur(REBO)[2], "kutipan = satu kalimat surat"
for isi in ("NPWP dan diskon harus tercantum di faktur pajak", "Bonus tidak wajib dicantumkan di faktur", "Cap toko harus tertera di faktur", "Program diskon on faktur",
            "Wajib menginformasikan promo ke admin faktur", "Bonus wajib diambil. Faktur dikirim ke HO", "- Bonus harus ada\n- Faktur asli",
            "Bonus wajib ada dalam gudang\nFaktur dikirim ke HO", "Faktur wajib ada cap toko, bonus sesuai strata", "Potongan wajib tercantum pada nota kredit principal"):
    assert faktur(isi)[:2] == ([], []), isi
for ket in ("Faktur wajib tertulis potongan Rp20.000 per 2 karton 60gr", "Bonus wajib di invoice toko; varian bebas", "Box = display box; bonus stok ED terdekat, tercantum di faktur outlet"):
    assert faktur(REBO, ket=[ket])[:2] == ([], []) and faktur(REBO, cat=[ket])[:2] == ([], []), ket
assert faktur(REBO, dok=["Tembusan Faktur Penjualan terverifikasi (cap toko, diskon wajib sesuai mekanisme)"])[1], "dokumen klaim bukan syarat tulisan faktur"
assert faktur(REBO, syarat=["Faktur penjualan wajib mencantumkan potongan Rp20.000"])[1], "syarat_tambahan tidak dicetak di Form"
assert faktur(REBO, no="9999/X", lain=[("b.pdf", "lain")])[:2] == ([], [("perlu_cek", None)]), "program tidak dikenali: ditanya, Form tidak ditebak"
assert faktur(REBO, contoh={"programs": [{"keterangan": ["Potongan wajib tertulis di faktur penjualan"]}]})[1] == [("info", "P1")], "sudah disetujui bulan lalu"

# syarat hanya masuk ke program surat itu sendiri: bukan ke nomor lain yang disebut di dalamnya, bukan ke surat lama yang direvisi
for lama, baru, isi_lama, isi_baru in (("0190/GBM/MKT/XI/26", "0181/GBM/MKT/XI/26", "No : 0190/GBM/MKT/XI/26", "No : 0181/GBM/MKT/XI/26\nMenggantikan 0190/GBM/MKT/XI/26\n"),
                                       ("0181/GBM/MKT/XI/26", "0181/GBM/MKT/XI/26-Rev01", "No : 0181/GBM/MKT/XI/26", "No : 0181/GBM/MKT/XI/26-Rev01\n")):
    x = doc(rule("R1"))
    x["programs"] = [{**json.loads(json.dumps(x["programs"][0])), "program_id": i, "no_surat": n, "keterangan": []} for i, n in (("P1", lama), ("P2", baru))]
    sp._syarat_faktur(x, [("lama.pdf", isi_lama), ("baru.pdf", isi_baru + REBO)])
    assert [len(pr["keterangan"]) for pr in x["programs"]] == [0, 1] and [f["program_id"] for f in x["flags"]] == ["P2"], (baru, x["flags"])

# catatan seksi yang kalimatnya hanya ada di syarat_tambahan (tidak dicetak) tetap dicetak (Dahlia "WAJIB ada K316EU")
x = doc(rule("R1"))
x["programs"][0]["sections"][0]["catatan"], x["item_rules"][0]["ketentuan"]["syarat_tambahan"] = ["WAJIB ada K316EU"], ["WAJIB ada K316EU"]
assert sp.samakan_tulisan(x, M)["programs"][0]["sections"][0]["catatan"] == ["WAJIB ada K316EU"]

# keterangan Form hanya isi surat: rujukan aturan internal tidak tercetak
assert sp._isi_surat_saja(["Berlaku kelipatan (L08).", "Hanya baris area Sulawesi yang dicetak sesuai L24; baris lain tidak dibuat rule.", "NO RETURN"]) \
    == ["Berlaku kelipatan.", "NO RETURN"]
assert sp._isi_surat_saja(["MTI selected area (toko terlampir; list excel tidak tersedia)", "Daftar toko belum diunggah", "Hanya toko terlampir"]) \
    == ["MTI selected area (toko terlampir)", "Hanya toko terlampir"]

# "Rp per N satuan" = per paket (Gumindo 0181 "Rp.20.000 per 2 karton", Fonterra "Rp3.000/6 RTG"); per karton biasa tetap
def rupiah(mn, per, kutipan, teks="", rid="R1"):
    r = rule(rid, mn=mn, tipe="potongan_nominal", komponen=[("Diskon", 20000, "RP")], bonus=None, kutipan=kutipan)
    r["benefit"].update(nominal_per=per, teks_tampilan=teks)
    return r
d = sp.umum(doc(rupiah(2, "ctn", "Minimal pembelian 2 Karton diskon Rp.20.000 per 2 karton (berlaku kelipatan)"),
                rupiah(6, "rtg", "BELI 6 RENCENG DISCOUNT RP. 3.000", "Rp3.000/6 RTG", "R2"),
                rupiah(3, "ctn", "3 - 10 ctn | Rp. 1.000/karton", "Rp1.000/CTN", "R3")), M)
assert [r["benefit"]["nominal_per"] for r in d["item_rules"]] == ["paket", "paket", "ctn"], d["item_rules"]
assert d["item_rules"][0]["ketentuan"]["kelipatan"] is True
assert set(sp.fakta(doc(rupiah(2, "ctn", "x")))).isdisjoint(sp.fakta(doc(rupiah(2, "paket", "x")))), "per karton != per 2 karton"
assert sp.ada_di_teks(20000, "diskon Rp.20.000 per 2 karton") and not sp.ada_di_teks(20, "Rp.1.20.000") and not sp.ada_di_teks(0.5, "10.5%")

# penjaga
assert [sp.ada_di_teks(x, "Disc 15.0% / Rp 3.000 / 2,5%") for x in (15, 3000, 2.5, 1, 150)] == [True, True, True, False, False]
d = doc(rule(bonus=(1, "PCS"), kode=("A1", "A3")), rule("R2", nama="ANLENE SACHET", kode=("A1",), mn=None, bonus=(1, "RTG")))
jenis = [(f["rule_id"], f["tingkat"], f["pesan"].split(":")[1].split()[0]) for f in sp.jaga(d, "BUY 4 CS FREE 1 RENCENG", M, "2026-10-28")]
assert ("R1", "kritis", "satuan") in jenis, jenis                 # G2: 1 PCS padahal surat 1 RENCENG
assert ("R1", "perlu_cek", "surat") in jenis, jenis               # G4: A3 kemasan BOX di program SACHET
assert ("R2", "kritis", "bonus") in jenis, jenis                  # G3: bonus tanpa minimum
assert sum(1 for x in jenis if x[2] == "'ANLENE") == 2, jenis     # G8: nama sama, kode beda
d = doc(rule(), rule("R2", kode=("A2",), bonus=(2, "RTG")))
benar, beda = doc(rule(), rule("R2", kode=("A2",), bonus=(1, "RTG"))), doc(rule(kode=("A1", "A2", "A3")))
f = sp.jaga(d, "BUY 4 CS FREE 1 2 RENCENG", M, "2026-10-28", [benar, beda])
assert [x["rule_id"] for x in f if "bacaan lain" in x["pesan"]] == ["R2"], f  # G7: R1 didukung, R2 (bonus 2) tidak
assert not [x for x in f if "semua bacaan" in x["pesan"]], f                  # A3 hanya di satu pemeriksa: bukan mayoritas
assert not sp.jaga(copy.deepcopy(d), "", M, "2026-10-28", [benar], frozenset(sp.fakta(d))), "fakta yang sudah disetujui tidak ditanya lagi"
# baris tanpa kode barang tidak punya fakta untuk dicocokkan: tetap ditanya walau Summary lalu sudah disetujui
kosong = doc(rule(), rule("R9", nama="ANLENE X", kode=(), mn=None))
assert "R9" in [x["rule_id"] for x in sp.jaga(kosong, "BUY 4 CS FREE 1 RENCENG", M, "2026-10-28", (), frozenset(sp.fakta(kosong)))]
# teks persen yang tercetak harus sama dengan komponennya, juga pada baris yang komponennya sudah disetujui bulan lalu
for teks, komponen, tanda in (("10% + 5%", (10, 5), 0), ("8+3+1.5%", (8, 3, 1.5), 0), ("2,5%", (2.5,), 0), ("Rp3.000", (5,), 0), ("6+1 (CR 14.3%)", (), 0),
                              ("10%", (10, 5), 1), ("8+3%", (8, 5), 1), ("5%", (), 1)):
    x = doc(rule(tipe="diskon_persen" if komponen or teks == "5%" else "bonus_barang", komponen=[("Disc", n, "%") for n in komponen], bonus=None))
    x["item_rules"][0]["benefit"]["teks_tampilan"] = teks
    pesan = [f["pesan"] for f in sp.jaga(x, "", M, "2026-10-28", (), frozenset(sp.fakta(x))) if "berbeda" in f["pesan"]]
    assert len(pesan) == tanda, (teks, komponen, pesan)
lalu = copy.deepcopy(d)
lalu["flags"] = [{"jenis": "ambigu", "tingkat": "perlu_cek", "program_id": "P1", "rule_id": "R1", "pesan": "model ragu"}]
assert not sp.jaga(lalu, "", M, "2026-10-28", [beda, beda], frozenset(sp.fakta(d))) and not lalu["flags"],     "flag model di baris yang disetujui dan kode yang dulu juga diputuskan keluar (A3) tidak ditanya lagi"
assert any("A3" in f["pesan"] for f in sp.jaga(copy.deepcopy(d), "", M, "2026-10-28", [beda, beda], frozenset(sp.fakta(beda)))),     "kode yang dulu disetujui lalu hilang tetap ditanya"

# gabung + rapikan
g = sp.gabung([doc(rule()), doc(rule(kode=("A9",)))])
assert [r["rule_id"] for r in g["item_rules"]] == ["R1", "R2"] and g["item_rules"][1]["section_id"] == "P2-S1", g["item_rules"][1]
assert sp.validasi(g, {"A1", "A2"}) == ["R2: kode A9 tidak ada di master", "R2: kode A9 tidak ada di master"]
sp.rapikan(g, {"A1", "A2"})
assert g["item_rules"][1]["barang"]["kode_barang"] == [] and g["validasi"]["jumlah_rule_tanpa_kode"] == 1 and g["flags"][0]["rule_id"] == "R2"

# sepakat: fakta terbanyak yang juga dibaca calon lain; bacaan menyimpang sendirian kalah; seri -> pembaca utama
satu, dua = doc(rule()), doc(rule(), rule("R2", kode=("A3",), bonus=(2, "RTG")))
salah = doc(rule(bonus=(2, "RTG")))
assert sp.sepakat([salah, copy.deepcopy(satu), copy.deepcopy(satu)]) == 1, "dua bacaan sama mengalahkan satu yang menyimpang"
assert sp.sepakat([satu, dua]) == 0 and sp.sepakat([doc(), doc()]) == 0, "seri -> pembaca utama"
assert sp.sepakat([satu, copy.deepcopy(dua), copy.deepcopy(dua)]) == 1, "bacaan yang lebih lengkap dan didukung menang"

# G9 L06: program yang periodenya selesai sebelum bulan proses ditanya (tingkat program)
d = doc(rule())
d["programs"][0]["periode"] = {"mulai": "2026-07-01", "selesai": "2026-09-30"}
assert [f["jenis"] for f in sp.jaga(d, "BUY 4 CS FREE 1 RENCENG", M, "2026-10-28")] == ["periode_lewat"]
d["programs"][0]["periode"]["selesai"] = "2026-10-31"
assert not sp.jaga(d, "BUY 4 CS FREE 1 RENCENG", M, "2026-10-28")
d["item_rules"][0]["ketentuan"]["satuan"] = "PAK"  # G10 L23: paket isi beberapa SKU ditulis per SKU dalam PCS
assert [f["pesan"].split(".")[0] for f in sp.jaga(d, "BUY 4 CS FREE 1 RENCENG", M, "2026-10-28")] == ["Penjaga: ketentuan dalam PAK"]
d["item_rules"][0]["benefit"]["nominal_per"] = "pak"  # dijual per pak (Gumindo 30gr Rp800/PAK): bukan paket
assert not [f for f in sp.jaga(d, "BUY 4 CS FREE 1 RENCENG", M, "2026-10-28") if "PAK" in f["pesan"]]

# teks digital: lapisan teks PDF dipakai apa adanya (kolom tabel sejajar), halaman pindaian/foto tetap OCR
with fitz.open() as x:
    pg = x.new_page()
    for i, (nama, a, b) in enumerate([("Produk", "Disc-1", "Bgt DB"), ("VINDA DELUXE 96x150PLY", "15.0%", "5.0%"),
                                      ("VINDA CLASSIC 32x400PLY", "10.0%", "5.0%")]):
        pg.insert_text((72, 100 + 14 * i), nama, fontsize=9)
        pg.insert_text((300, 100 + 14 * i), a, fontsize=9)
        pg.insert_text((400, 100 + 14 * i), b, fontsize=9)
    t = summary_ai.teks_digital(pg)
    baris = t.splitlines()
    assert baris[0] == summary_ai.TANDA_DIGITAL.strip() and len(baris) == 4, t
    assert baris[2].startswith("VINDA DELUXE 96x150PLY") and baris[2].index("15.0%") == baris[3].index("10.0%"), t  # kolom sejajar
    assert baris[2].rindex("5.0%") == baris[3].rindex("5.0%") > baris[2].index("15.0%") + 5, t
    foto = x.new_page()
    foto.insert_text((72, 72), "teks lapisan OCR pemindai yang menutupi gambar halaman penuh " * 2, fontsize=6)
    foto.insert_image(foto.rect, stream=fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 8, 8), False).tobytes("png"))
    assert summary_ai.teks_digital(foto) is None, "gambar menutup halaman -> OCR"
    assert summary_ai.teks_digital(x.new_page()) is None, "halaman kosong -> OCR"

# contoh gaya dari Summary disetujui: susunan kata ikut, angka dan kode barang tidak
lama = doc(rupiah(2, "paket", "x", "Rp20.000/2 CTN"))
lama["programs"][0].update(nama_program="Trade Promo Cut Price 120gr", keterangan=["Potongan Rp20.000 per 2 karton", "NO RETURN"])
lama["programs"][0]["syarat_claim"]["dokumen"] = ["AL"]
lama["programs"][0]["sections"][0]["label"] = "120gr all variant"
lama["programs"][0]["sections"][0]["kolom"][0]["label"] = "Min. 2 CTN"
g = sp.gaya(lama)
assert "Min. # CTN" in g and "Rp#/# CTN" in g and "NO RETURN" in g and "20.000" not in g and "A1" not in g, g
assert sp.gaya(None) == "" and "CONTOH GAYA PENULISAN (Summary terakhir" in sp.pesan("UJI", MASTER, "2026-10-28", [("a.pdf", ["x"])], contoh=lama)[1]

# beda tulis tanpa beda isi disamakan dengan Form disetujui; angka berbeda tidak pernah disamakan
d = doc(rule(tipe="potongan_nominal", bonus=None))
d["item_rules"][0]["barang"]["kelompok_barang"] = "ANLENE / SACHET"
d["programs"][0]["sections"][0].update(label="60gr (berlaku kelipatan)", outlet_khusus="Kalimantan, Sulawesi, Sumbagsel")
d["programs"][0]["sections"][0]["kolom"][0]["label"] = "Min. 2 CTN (berlaku kelipatan)"
d["programs"][0]["syarat_claim"]["dokumen"] = ["softcopy rekap ke support01a/support02a@g.com", "softcopy rekap ke support03/support02@g.com", "Cover Klaim"]
lama["programs"][0]["syarat_claim"]["dokumen"] = ["softcopy rekap ke support01/support02@g.com", "cover klaim"]
s = sp.samakan_tulisan(d, M, lama)["programs"][0]
assert d["item_rules"][0]["barang"]["kelompok_barang"] == "ANLENE" and s["sections"][0]["outlet_khusus"] is None, s
assert s["sections"][0]["kolom"][0]["label"] == "Min. 2 CTN", s
x = doc(rule(tipe="diskon_persen", bonus=None))
x["item_rules"][0]["benefit"].update(teks_tampilan="8+2.5%", komponen=[{"nama": "Diskon", "nilai": n, "satuan": "%", "beban": "principal"} for n in (8, 2.5)])
assert sp.samakan_tulisan(x, M)["item_rules"][0]["benefit"]["teks_tampilan"] == "8% + 2.5%", "Teks di Form di layar = yang tercetak (pemilik 28 Des 2026)"
assert s["syarat_claim"]["dokumen"] == ["softcopy rekap ke support01/support02@g.com", "softcopy rekap ke support03/support02@g.com", "cover klaim"], s
assert [f["tingkat"] for f in d["flags"] if "a@" in f["pesan"]] == ["info"], "salah baca '@' -> 'a@' dibetulkan dan dilaporkan"
assert [f for f in d["flags"] if f["tingkat"] == "perlu_cek" and "support03@g.com" in f["pesan"] and "support01a" not in f["pesan"]], "email lain dari Summary lalu: ditanya, tidak diganti"

assert sp._email(["ke marketing01/02@g.com dan a.b@h.co.id."]) == {"marketing01@g.com", "marketing02@g.com", "a.b@h.co.id"}

# tidak ada isi surat yang diganti/dibuang diam-diam (pemeriksa independen, 15 Des 2026)
def samakan(dokumen=(), lalu=(), outlet=None, catatan=(), *rules):
    x, c = doc(*(rules or [rule(tipe="potongan_nominal", bonus=None)])), copy.deepcopy(lama)
    x["programs"][0]["syarat_claim"]["dokumen"], c["programs"][0]["syarat_claim"]["dokumen"] = list(dokumen), list(lalu)
    x["programs"][0]["sections"][0].update(label="Strata", outlet_khusus=outlet, catatan=list(catatan))
    x["programs"][0]["sections"][0]["kolom"][0]["label"] = "Min. 4 CTN"
    x = sp.samakan_tulisan(sp.umum(x, M), M, c)
    return x["programs"][0]["syarat_claim"]["dokumen"], x["programs"][0]["sections"][0], x["flags"]
dok, _, fl = samakan(["Kirim klaim ke claim.gt@priskila.com", "Rekap klaim hardcopy"], ["Kirim klaim ke claim.mt@priskila.com", "Rekap klaim softcopy"])
assert dok == ["Kirim klaim ke claim.gt@priskila.com", "Rekap klaim hardcopy"] and [f["tingkat"] for f in fl] == ["perlu_cek"], (dok, fl)
assert samakan(["SKP lengkap signed Toko & Pihak URC"], ["SKP lengkap dengan signed Toko & Pihak URC"])[0] == ["SKP lengkap dengan signed Toko & Pihak URC"]
for ok in ("Hanya Sulawesi Barat", "Area Sulawesi dan Timur", "Sulawesi Selatan", "Makassar - Alfamidi", "Area Makassar khusus Hypermart", "Kendari", "Toko Ramayana (Makassar)", "Sulawesi (MTI kelas A)"):
    assert samakan(outlet=ok)[1]["outlet_khusus"] == ok, ok
assert [samakan(outlet=x)[1]["outlet_khusus"] for x in ("Sulawesi", "Area Sulawesi", "Kalimantan, Sulawesi, Sumbagsel")] == [None] * 3
_, s, fl = samakan(catatan=["C-TOP005 min. 36 PCS", "Berlaku kelipatan", "Min. 4 CTN"])
assert s["catatan"] == ["C-TOP005 min. 36 PCS", "Berlaku kelipatan"], "syarat yang belum tertulis di tempat lain tetap tercetak"
assert [f["tingkat"] for f in fl] == ["info"] and "Min. 4 CTN" in fl[0]["pesan"], fl
def catat(catatan, keterangan, *rules):
    x = doc(*(rules or [rule(tipe="potongan_nominal", bonus=None)]))
    x["programs"][0]["keterangan"] = [keterangan]
    x["programs"][0]["sections"][0].update(label="Strata", outlet_khusus=None, catatan=[catatan])
    x["programs"][0]["sections"][0]["kolom"][0]["label"] = "Min. 4 CTN"
    return sp.samakan_tulisan(x, M)["programs"][0]["sections"][0]["catatan"]
assert catat("Tidak berlaku untuk Retail", "Tidak berlaku untuk Grosir; hanya Retail") and catat("Berlaku untuk Retail", "Tidak berlaku untuk Retail")
assert catat("Nilai min tipe nama", "x") and catat("Retail min 5 ctn, Grosir min 10 ctn", "Retail min 10 ctn, Grosir min 5 ctn"), "kata sama, isi beda: tetap dicetak"
assert not catat("Hanya Retail.", "Tidak berlaku untuk Grosir; hanya Retail"), "anak kalimat yang sama persis = ulangan"
assert samakan((), (), None, ["Berlaku kelipatan"], rule())[1]["catatan"] == [], "paket sudah berkelipatan: catatan hanya mengulang"
tetap = ["Klaim yang belum dikirim melewati tenggat tidak akan dibayar", "Barang tidak tersedia di toko tidak diganti", "Berlaku untuk produk L10 dan L12",
         "Promo berlaku; stok tidak tersedia tidak dikompensasi", "Maks. 2 bulan (klaim belum dikirim hangus)", "Daftar toko yang tidak dilampirkan akan ditolak",
         "Klaim ditolak, lampiran faktur belum dilampirkan", "Program tidak dapat digabung dengan program lain, benefit tidak berlaku",
         "Diskon digabung dengan benefit reguler", "Klaim ditolak, daftar toko belum dilampirkan"]
assert sp._isi_surat_saja(tetap) == tetap, sp._isi_surat_saja(tetap)
buang = []
assert sp._isi_surat_saja(["Daftar toko belum dilampirkan pada file surat", "Strata per faktur (SELESAI L20/L08)."], buang) == ["Strata per faktur."]
assert buang == ["Daftar toko belum dilampirkan pada file surat"], "status berkas yang tidak dicetak dilaporkan"
buang = []
asli = ["Kode B / BND tidak ikut program.", "Strata 2 - 24 CTN dan 25 - 100 CTN digabung karena benefit sama", "Termasuk stock kemasan banded alokasi Gondowangi (barcode sama)"]
assert sp._isi_surat_saja(asli, buang) == asli[2:] and buang == asli[:2], "cara mengisi Form dilaporkan, syarat surat tetap"
def strata(a, b):
    x = [rule(r, kode=("A3",), mn=mn, tipe="diskon_persen", komponen=[("Disc", v, "%")], bonus=None) for r, mn, v in (("R1", 5, 2), ("R2", 10, 3))]
    for r, tipe in zip(x, (a, b)):
        r["segmen"] = {"channel": "GT", "tipe_outlet": tipe, "kode_outlet": []}
    return [r["ketentuan"]["max"] for r in sp.umum(doc(*x), M)["item_rules"]]
assert strata("Retail", "Grosir") == [None, None], "Retail beli 12 tidak boleh kehilangan diskon karena ada baris Grosir min 10"
assert strata("Grosir Bintang 1", "Grosir Bintang 2") == [9, None] == strata("Retail", "Retail")
assert not sp.PER_N.findall("Diskon Rp500/pcs min 6 pcs periode 1/6 pcs") and sp.PER_N.findall("Rp3.000/6 RTG") == ["6"]
d = sp.umum(doc(rule(nama="", kode=("A1", "A2")), rule("R2", nama="", kode=("A1", "A2")), rule("R3", nama="", kode=("A1",))), M)
assert d["item_rules"][2]["barang"]["kode_barang"] == ["A1"], "baris tanpa nama bukan barang yang sama"

# lampiran daftar toko nasional: hanya baris toko kita (wilayah + kode C-), halaman tanpa toko kita tidak dibaca
kep = summary_ai.TANDA_DIGITAL + "Lampiran\nREGION   AREA   KOTA   Outlet Code   Outlet   Grade\n"
luar = "".join(f"CENTRAL   Central Java   Kudus GT   CV{i:03}   TOKO {i}   BRONZE\n" for i in range(12))
kita = "EAST   Sulawesi   Makasar GT   C-CV0008   CV EKATAMA   Platinum\nEAST   Sulawesi   Manado GT   MD-LILI001   LILI   Bronze\n"
t, isi, disaring, lap = sp.saring_lampiran(["surat", kep + luar, kep + luar + kita])
assert (lap["dipakai"], len(lap["wilayah"]), lap["lain"]) == (1, 1, 24), lap
f = sp._flag_lampiran("026.pdf", lap)
assert f["tingkat"] == "perlu_cek" and "MD-LILI001" in f["pesan"], "baris di wilayah kita yang dilewati selalu ditanya"
t2, isi2, _, lap = sp.saring_lampiran(["surat", kep + luar])
assert isi2 == [1] and sp._flag_lampiran("x.pdf", lap)["tingkat"] == "perlu_cek", "tidak ada toko kita: peninjau diberi tahu"
gowa = "".join(f"EAST   SULSEL   Gowa   {i:04}   Toko Maju {i}   Gold\n" for i in range(12))
assert "Toko Maju 3" in sp.saring_lampiran(["surat", kep + gowa + luar])[0][1], "Sulsel/Gowa tanpa kode C- tetap wilayah kita"
assert isi == [1, 3] and disaring == {3} and "C-CV0008" in t[2] and "MD-LILI001" not in t[2] and "CV001" not in t[2] and "REGION" in t[2], t
semua = kep + "".join(f"HOS 2   SULAWESI 1   KENDARI   C-{i:04}   TOKO {i}   GT OFFLINE\n" for i in range(12))
assert sp.saring_lampiran(["surat", semua]) == (["surat", semua], [1, 2], set(), None), "daftar yang seluruhnya toko kita tidak disentuh (Dahlia)"

# foto surat berukuran halaman piksel di-render setara A4 (HTTP 413), halaman A4 tidak berubah; "db" = display box
with fitz.open() as x:
    ukuran = lambda pg, dpi: fitz.Pixmap(__import__("base64").b64decode(summary_ai.png_halaman(pg, dpi))).height
    assert ukuran(x.new_page(width=2080, height=3066), 200) < 2500 and ukuran(x.new_page(width=595, height=842), 200) == 2339
d = doc(rule(bonus=(1, "BOX"), kutipan="4 cs 1 db"))
assert not [f for f in sp.jaga(d, "4 cs 1 db", M, "2026-10-28") if "satuan bonus" in f["pesan"]]

# gambar tertempel di badan halaman digital (tabel grade JRM) dikenali; logo kop dan tanda tangan tidak
with fitz.open() as x:
    pg = x.new_page()
    pg.insert_text((72, 300), "ketentuan sebagai berikut:")
    px = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 8, 8), False).tobytes("png")
    for kotak in ((72, 30, 520, 80), (200, 320, 400, 390), (60, 700, 140, 750)):
        pg.insert_image(fitz.Rect(kotak), stream=px, keep_proportion=False)
    assert [(round(k[1]), teks) for k, teks in summary_ai.gambar_tertempel(pg)] == [(320, "ketentuan sebagai berikut:")]

# perintah: referensi lintas + bagian principal, blok prompt terbaca, mode per halaman hanya membawa gambar halamannya
ref = sp.referensi("ABCPI")
assert "## Lintas principal" in ref and "### ABC PI" in ref and "### DAHLIA" not in ref
s, isi = sp.pesan("ABCPI", MASTER, "2026-10-28", [("a.pdf", ["hal 1", "hal 2"])], ["g1"], 2)
assert "{{" not in s + isi[0]["text"] and "HANYA HALAMAN 2" in isi[0]["text"] and len(isi) == 2
s, isi = sp.pesan("ABCPI", MASTER, "2026-10-28", [("a.pdf", ["hal 1"]), ("b.pdf", ["hal 1"])], ["g2"], None, 2)
assert "HANYA FILE 2 (b.pdf)" in isi[0]["text"] and "=== FILE 1: a.pdf ===" in isi[0]["text"], "surat lain tetap jadi konteks"


# jalur utuh dengan Mistral tiruan: 1 surat kecil (sekaligus) + 1 surat 4 halaman (per halaman) x 3 pembaca
def pdf(n):
    with fitz.open() as x:
        for i in range(n):
            x.new_page().insert_text((72, 72), f"halaman {i + 1}")
        return x.tobytes()


panggilan = []


def tiruan(req):
    body = json.loads(req.content)
    if req.url.path.endswith("/ocr"):
        return httpx.Response(200, json={"pages": [{"markdown": "BUY 4 CS FREE 1 RENCENG"}]})
    panggilan.append(body["model"])
    teks = json.dumps(body["messages"][1]["content"])
    bonus = 2 if body["model"] == "mistral-large-latest" and "HALAMAN 3" in teks else 1  # pemeriksa membaca beda di halaman 3
    d = doc(rule(bonus=(bonus, "RTG")))
    d["flags"] = [{"jenis": "tenggat_dekat", "tingkat": "kritis", "program_id": "P1", "rule_id": None, "pesan": "model salah hitung hari"}]
    isi = json.dumps(d)  # tenggat dihitung kode (G6): flag tenggat model harus hilang di hasil akhir
    if body["model"] == "mistral-large-4":
        isi = [{"type": "thinking", "thinking": []}, {"type": "text", "text": isi}]
    return httpx.Response(200, json={"choices": [{"message": {"content": isi}}]})


async def jalan():
    async with httpx.AsyncClient(transport=httpx.MockTransport(tiruan)) as c:
        return await sp.ekstrak("UJI", [("kecil.pdf", pdf(1)), ("besar.pdf", pdf(4))], MASTER, "2026-10-28", client=c)

hasil = asyncio.run(jalan())
assert len(panggilan) == 15 and panggilan.count("mistral-large-4") == 5, panggilan  # (1 + 4 halaman) x 3 pembaca
assert [r["rule_id"] for r in hasil["item_rules"]] == ["R1", "R2", "R3", "R4", "R5"], [r["rule_id"] for r in hasil["item_rules"]]
assert not [f for f in hasil["flags"] if f["tingkat"] != "info"], hasil["flags"]  # satu pemeriksa sepakat di semua halaman
asyncio.run(jalan())
assert len(panggilan) == 15, "unggah ulang surat yang sama memakai cache, tidak membayar lagi"

# ---------------------------------------------------------------- router Ariaseta (penyedia bawaan)
SK = {"type": "object", "additionalProperties": False, "required": ["a", "t"], "properties": {
    "a": {"type": "array", "maxItems": 1, "items": {"enum": ["x"]}}, "t": {"type": ["string", "null"], "format": "date"}, "n": {"type": "integer"}}}
assert summary_ai.skema_salah({"a": ["x"], "t": None}, SK) == []
assert len(summary_ai.skema_salah({"a": ["y", "x"], "t": "31-12-2026", "n": True, "z": 1}, SK)) == 5  # enum, maxItems, tanggal, tipe, kunci asing
assert summary_ai.skema_salah({"t": "2026-12-31"}, SK) == ["$: kunci wajib 'a' tidak ada"]
assert summary_ai.ambil_json('```json\n{"a": 1}\n```') == '{"a": 1}' and summary_ai.ambil_json('pikir dulu {"a": {"b": 1}}') == '{"a": {"b": 1}}'

def penuh(d):
    """Lengkapi doc() tiruan sampai lolos skema: router tidak punya json_schema strict, jadi skema diperiksa kode."""
    d["periode_summary"] = {"mulai": "2026-10-01", "selesai": "2026-10-31"}
    for p in d["programs"]:
        p.update(tanggal_surat=None, nama_program="Promo", channel="GT", outlet={"tipe": "tanpa_list", "keterangan": None, "kode_outlet": []},
                 periode={"mulai": None, "selesai": None, "catatan": None}, mekanisme="on_faktur", keterangan=[])
        p["syarat_claim"].update(ada_klaim=True, dasar_nilai=[], dokumen=[], batas_klaim_aturan=None)
        for s in p["sections"]:
            s.update(label="Strata", outlet_khusus=None, catatan=[])
            for k in s["kolom"]:
                k["label"] = "Min 4 CTN"
    for r in d["item_rules"]:
        r["barang"].update(kode_di_surat=None, variant=None, status_match="tepat")
        r.update(segmen={"channel": None, "tipe_outlet": None, "kode_outlet": []}, berlaku={"mulai": None, "selesai": None}, keyakinan="tinggi")
        r["ketentuan"].update(basis="qty", lingkup_mix="per_sku", dihitung_per="faktur", syarat_tambahan=[])
        r["benefit"]["bertingkat"] = False
        if r["benefit"]["bonus"]:
            r["benefit"]["bonus"].update(nama="ANLENE", maks_qty=None, pilihan_bebas=False)
    return d


assert summary_ai.skema_salah(penuh(doc(rule())), sp.SKEMA) == []
assert summary_ai.skema_salah(doc(rule()), sp.SKEMA), "doc() mentah belum lengkap: pemeriksa skema harus menolaknya"

os.environ["SUMMARY_AI_PROVIDER"] = "ariaseta"
os.environ.pop("ARIASETA_API_KEY", None)
summary_ai._gerbang = None  # semaphore milik event loop sebelumnya


async def tanpa_kunci():
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500))) as c:
        await sp.ekstrak("UJI", [("a.pdf", pdf(1))], MASTER, "2026-10-28", client=c)
try:
    asyncio.run(tanpa_kunci())
    raise AssertionError("tanpa ARIASETA_API_KEY harus ditolak")
except ValueError as e:
    assert "ARIASETA_API_KEY belum diisi" in str(e), e
os.environ["ARIASETA_API_KEY"] = "uji-router"
summary_ai._gerbang = None


async def saldo_habis():  # model di luar paket tanpa saldo kredit: pesan menyebut model dan jalan keluarnya
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(402, json={"error": "insufficient_credits"}))) as c:
        await summary_ai.chat(c, "gemini/gemini-3.8-flash", [{"role": "user", "content": "x"}])
try:
    asyncio.run(saldo_habis())
    raise AssertionError("402 harus ditolak")
except ValueError as e:
    assert "gemini/gemini-3.8-flash" in str(e) and "saldo kredit" in str(e) and "SUMMARY_PEMERIKSA_MODEL" in str(e), e
os.environ["ARIASETA_API_KEY"] = "uji-router"
router = []


def tiruan_router(req):
    assert req.url.host == "router.ariaseta.com" and req.url.path == "/v1/chat/completions", req.url
    assert req.headers["authorization"] == "Bearer uji-router"
    body = json.loads(req.content)
    gambar = [x for m in body["messages"] if isinstance(m["content"], list) for x in m["content"] if x["type"] == "image_url"]
    assert all(isinstance(x["image_url"], dict) and x["image_url"]["url"].startswith("data:image/png") for x in gambar), gambar
    if len(body["messages"]) == 1:  # OCR: low habis token tanpa jawaban -> ulang none
        router.append(("ocr", body["reasoning_effort"]))
        if body["reasoning_effort"] == "low":
            return httpx.Response(200, json={"choices": [{"message": {"content": ""}, "finish_reason": "length"}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": "BUY 4 CS FREE 1 RENCENG"}, "finish_reason": "stop"}]})
    assert body["response_format"] == {"type": "json_object"} and body["max_tokens"] == 65536 and "top_p" not in body, body
    teks = json.dumps(body["messages"][1]["content"])
    halaman = next((h for h in ("HALAMAN 1", "HALAMAN 2") if f"HANYA {h}" in teks), None)
    router.append((body["model"], halaman, len(body["messages"])) + ((body["reasoning_effort"],) if "reasoning_effort" in body else ()))
    d = penuh(doc(rule()))
    if body["model"] == "deepseek-v4.1-flash-1017":
        assert gambar, "pembaca utama membawa gambar halaman"
        if not halaman and "HANYA FILE 2" in teks:  # surat 2 halaman terpotong di batas token -> dibaca per halaman
            return httpx.Response(200, json={"choices": [{"message": {"content": "{\"programs\": ["}, "finish_reason": "length"}]})
        if len(body["messages"]) == 2 and "HANYA FILE 1" in teks:
            del d["flags"]  # jawaban pertama tidak lolos skema -> kirim ulang sekali dengan errornya
        if halaman == "HALAMAN 2" and "reasoning_effort" not in body:  # satu halaman pun terpotong -> ulang dengan penalaran low
            return httpx.Response(200, json={"choices": [{"message": {"content": ""}, "finish_reason": "length"}]})
    else:  # pemeriksa (model lain, juga membawa gambar) membungkus JSON dengan pagar ```json
        assert gambar, "pemeriksa membawa gambar halaman"
        return httpx.Response(200, json={"choices": [{"message": {"content": "```json\n" + json.dumps(d) + "\n```"}, "finish_reason": "stop"}]})
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(d), "reasoning_content": "..."}, "finish_reason": "stop"}]})


SURAT = [("kecil.pdf", pdf(1)), ("dua.pdf", pdf(2))]  # byte tetap: cache OCR berkunci hash isi berkas


async def jalan_router():
    async with httpx.AsyncClient(transport=httpx.MockTransport(tiruan_router)) as c:
        return await sp.ekstrak("UJI", SURAT, MASTER, "2026-10-28", client=c)

hasil = asyncio.run(jalan_router())
assert router.count(("ocr", "low")) == 3 and router.count(("ocr", "none")) == 3, router  # 3 halaman, tanpa OCR tabel kedua
utama = [x for x in router if x[0] == "deepseek-v4.1-flash-1017"]
# per surat (PER_BERKAS): surat 1 gagal skema lalu dikirim ulang; surat 2 terpotong -> per halaman, halaman 2 terpotong -> low
assert sorted(utama, key=str) == sorted([("deepseek-v4.1-flash-1017", None, 2), ("deepseek-v4.1-flash-1017", None, 4),
                                         ("deepseek-v4.1-flash-1017", None, 2), ("deepseek-v4.1-flash-1017", "HALAMAN 1", 2),
                                         ("deepseek-v4.1-flash-1017", "HALAMAN 2", 2), ("deepseek-v4.1-flash-1017", "HALAMAN 2", 2, "low")]
                                        * sp.SAMPEL_UTAMA, key=str), utama  # pembaca utama dibaca SAMPEL_UTAMA (2) kali
assert [x for x in router if x[0] == "deepseek-v4-flash"] == [("deepseek-v4-flash", None, 2)] * 2, router  # satu per surat
assert [r["rule_id"] for r in hasil["item_rules"]] == ["R1", "R2", "R3"], [r["rule_id"] for r in hasil["item_rules"]]
assert not [f for f in hasil["flags"] if f["tingkat"] != "info"], hasil["flags"]  # pemeriksa (model lain) sepakat
n = len(router)
summary_ai._gerbang = None
asyncio.run(jalan_router())
assert len(router) == n, "unggah ulang: OCR, jawaban terpotong, dan per halaman dari cache; tidak membayar lagi"

# bacaan utama yang menyimpang (bonus 2) kalah suara dari bacaan ulangnya + pemeriksa (bonus 1): utama = bacaan yang disepakati
sudah = []


def tiruan_goyah(req):
    body = json.loads(req.content)
    if len(body["messages"]) == 1:
        return httpx.Response(200, json={"choices": [{"message": {"content": "BUY 4 CS FREE 1 RENCENG"}, "finish_reason": "stop"}]})
    sudah.append(body["model"])
    menyimpang = body["model"] == "deepseek-v4.1-flash-1017" and sudah.count(body["model"]) == 1
    d = penuh(doc(rule(bonus=(2 if menyimpang else 1, "RTG"))))
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(d)}, "finish_reason": "stop"}]})


async def jalan_goyah():
    with fitz.open() as x:
        x.new_page().insert_text((72, 72), "surat goyah")
        raw = x.tobytes()
    async with httpx.AsyncClient(transport=httpx.MockTransport(tiruan_goyah)) as c:
        return await sp.ekstrak("UJI", [("goyah.pdf", raw)], MASTER, "2026-10-28", client=c)

summary_ai._gerbang = None
hasil = asyncio.run(jalan_goyah())
assert sorted(sudah) == ["deepseek-v4-flash"] + ["deepseek-v4.1-flash-1017"] * sp.SAMPEL_UTAMA, sudah
assert hasil["item_rules"][0]["benefit"]["bonus"]["qty"] == 1, hasil["item_rules"][0]["benefit"]
assert not [f for f in hasil["flags"] if f["tingkat"] != "info"], hasil["flags"]


# pemeriksa gagal: hasil tetap keluar, tetapi peninjau tahu hanya satu model yang membaca
def tiruan_pincang(req):
    body = json.loads(req.content)
    if len(body["messages"]) > 1 and body["model"] == "deepseek-v4-flash":
        return httpx.Response(400)
    isi = "BUY 4 CS FREE 1 RENCENG" if len(body["messages"]) == 1 else json.dumps(penuh(doc(rule())))
    return httpx.Response(200, json={"choices": [{"message": {"content": isi}, "finish_reason": "stop"}]})


async def jalan_pincang():
    with fitz.open() as x:
        x.new_page().insert_text((72, 72), "surat pincang")
        raw = x.tobytes()
    async with httpx.AsyncClient(transport=httpx.MockTransport(tiruan_pincang)) as c:
        return await sp.ekstrak("UJI", [("pincang.pdf", raw)], MASTER, "2026-10-28", client=c)

summary_ai._gerbang = None
hasil = asyncio.run(jalan_pincang())
f = [x["pesan"] for x in hasil["flags"] if x["tingkat"] == "perlu_cek"]
assert len(f) == 1 and "1 dari 3 bacaan gagal (deepseek-v4-flash)" in f[0] and "model yang sama" in f[0], hasil["flags"]
os.environ["SUMMARY_PEMERIKSA_MODEL"] = "gemini/gemini-3.8-flash"
assert summary_ai.model("pembaca") == (("deepseek-v4.1-flash-1017", True), ("gemini/gemini-3.8-flash", True))
os.environ["SUMMARY_AI_PROVIDER"] = "mistral"
assert summary_ai.model("pembaca")[1][0] == "mistral-large-latest", "pengganti pemeriksa hanya untuk router"
os.environ.pop("SUMMARY_PEMERIKSA_MODEL")
print("summary_program ok")
