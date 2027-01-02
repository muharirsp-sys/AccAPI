"""Self-check Form Summary Program (ReportLab): judul + kepala kolom + 'Hal. x dari y' di tiap halaman, warna beban, isi sel.
Pakai: python test_summary_program_form.py (ikut run_checks.py)."""
from datetime import date

import fitz

import summary_program_form as f


def rule(rid, sid, kid, teks, beban="principal", kode=("A1",)):
    return {"rule_id": rid, "program_id": sid.split("-")[0], "section_id": sid, "kolom_id": kid,
            "barang": {"nama_di_surat": "Anlene Sachet", "kode_barang": list(kode), "kelompok_barang": "ANLENE - SACHET", "variant": "Coklat",
                       "gramasi": "25gr"},
            "benefit": {"teks_tampilan": teks, "komponen": [{"nama": "Diskon", "nilai": float(teks.rstrip("%")) if teks.endswith("%") else 0,
                                                             "satuan": "%", "beban": beban}]}}


def doc(n_program=1, beban="principal"):
    programs, rules = [], []
    for i in range(1, n_program + 1):
        programs.append({"program_id": f"P{i}", "no_surat": f"00{i}/UJI", "nama_program": f"Promo {i}", "channel": "GT",
                         "outlet": {"tipe": "tanpa_list", "kode_outlet": []}, "periode": {"mulai": "2026-10-01", "selesai": "2026-10-31"},
                         "syarat_claim": {"batas_klaim_tanggal": "2026-12-15", "batas_klaim_aturan": None, "ada_klaim": True,
                                          "dokumen": ["copy faktur"], "dasar_nilai": ["DBP"]},
                         "keterangan": ["Kelipatan"],
                         "sections": [{"section_id": f"P{i}-S1", "label": "Strata", "outlet_khusus": None, "catatan": [],
                                       "kolom": [{"kolom_id": f"P{i}-S1-K1", "label": "2 - 9 CTN"}, {"kolom_id": f"P{i}-S1-K2", "label": ">= 10 CTN"}]}]})
        rules += [rule(f"R{i}a", f"P{i}-S1", f"P{i}-S1-K1", "2.5%", beban, (f"A{i}",)), rule(f"R{i}b", f"P{i}-S1", f"P{i}-S1-K2", "5.0%", beban, (f"A{i}",))]
    return {"principal": "UJI", "periode_summary": {"mulai": "2026-10-01", "selesai": "2026-10-31"}, "programs": programs, "item_rules": rules,
            "flags": [{"jenis": "anomali_angka", "tingkat": "perlu_cek", "program_id": "P1", "rule_id": "R1a", "pesan": "cek angka"}]}


assert [f.jenis_beban(d)[1] for d in (doc(), doc(beban="distributor"))] == ["COKLAT", "MERAH"]
assert f.rapikan("2.5% -> 25.0% >= 3") == "2,5% → 25% ≥ 3"
pdf = f.form_pdf([(doc(1), {}), (doc(40, "distributor"), {})], date(2026, 10, 28))
with fitz.open(stream=pdf, filetype="pdf") as d:
    hal = [" ".join(p.get_text().split()) for p in d]  # sel sempit membungkus baris
assert len(hal) >= 3, len(hal)  # 1 halaman principal pertama + >= 2 halaman principal kedua (40 program)
for i, t in enumerate(hal):
    assert "SUMMARY PROGRAM ON FAKTUR" in t and "Update keterangan" in t, f"hal {i + 1}: judul/kepala kolom hilang"
assert "Hal. 1 dari 1" in hal[0] and "BEBAN PRINCIPLE (COKLAT)" in hal[0]
n2 = len(hal) - 1
assert all(f"Hal. {i} dari {n2}" in hal[i] and "BEBAN DISTRIBUTOR (MERAH)" in hal[i] for i in range(1, len(hal))), "nomor halaman per principal"
assert "2,5%" in hal[0] and "≥ 10 CTN" in hal[0] and "→" in hal[0], hal[0][:400]       # angka seragam, panah & ≥ tampil
assert "cek angka" not in hal[0] and "(!)" not in hal[0]                                  # flag tidak dicetak (20 Nov 2026)
assert "Direktur" in hal[-1] and "Direktur" not in hal[1]                                 # tanda tangan ikut blok terakhir
assert "Operational Manager" in hal[0] and "Operational Manager" not in hal[-1]          # beban distributor -> Direktur (2 Nov 2026)

# Pemilik 10 Nov 2026: principal + dana marketing / SDS / Selmar (tanpa beban distributor) -> HIJAU, disetujui Operational Manager.
hijau = doc()
hijau["item_rules"][0]["benefit"]["komponen"].append({"nama": "Bgt DB", "nilai": 5, "satuan": "%", "beban": "dana_marketing"})
assert f.jenis_beban(hijau) == ("BEBAN PRINCIPLE & DANA MARKETING / SDS / SELMAR", "HIJAU")
campur = doc(beban="distributor")
campur["item_rules"][0]["benefit"]["komponen"].append({"nama": "Bgt DB", "nilai": 5, "satuan": "%", "beban": "dana_marketing"})
assert f.jenis_beban(campur)[1] == "PINK"                                                # ada beban distributor tetap PINK
with fitz.open(stream=f.form_pdf([(hijau, {})], date(2026, 11, 10)), filetype="pdf") as d:
    t = " ".join(d[0].get_text().split())
assert "BEBAN PRINCIPLE & DANA MARKETING / SDS / SELMAR (HIJAU)" in t and "(ON PRINCIPLE HIJAU)" in t, t[:300]
assert "Operational Manager" in t and "Direktur" not in t


def test_daftar_panjang_tidak_jadi_all_variant():
    """Pengguna 20 Nov 2026, Gondowangi PROID-TP/ONLINE/26110002 Existing Outlet: 9 SKU Natur 24+1 tercetak
    'Cond, Hair Tonic, H.recovery, H.vit, SHMP - all variant | All gramasi' (daftar gabungan > 180 huruf). Form hanya boleh
    menulis all variant / all gramasi bila data rule memang begitu; daftar panjang dipecah per sub-kelompok, tidak diringkas."""
    natur = [("19013010165000", "COND", "ALOE VERA", "165ML"), (None, "COND", "ARGAN OIL & OLIVE OIL", "160ML"),
             ("19012020090000", "HAIR TONIC", "GINSENG", "90ML"), ("19016010060000", "H.RECOVERY", "A.VERA OIL", "60ML"),
             ("19014020080000N", "H.VIT", "ARGAN OIL&OLIVE OIL", "80ML"), ("19011040140000", "SHMP", "ARGAN OLIVE OIL", "140ML"),
             ("19011030140000", "SHMP", "ANTI DANDRUFF", "140ML"), ("19011050140000", "SHMP", "MORINGA", "140ML"),
             ("19011020270000", "SHMP", "GINSENG EXT", "270ML")]
    vinda = [(f"V{i:02d}", None, f"TISU WAJAH VARIAN PANJANG NOMOR {i}", f"{i}0SHEET") for i in range(1, 21)]  # tanpa sub-kelompok
    d = doc()
    d["flags"] = []
    s = d["programs"][0]["sections"][0]
    s["kolom"] = s["kolom"][:1]
    d["item_rules"] = []
    for i, (kode, sub, var, gram) in enumerate(natur + vinda + [("N99", None, "ALL VARIANT", "All gramasi")]):
        r = rule(f"N{i}", "P1-S1", "P1-S1-K1", "12+1" if kode == "N99" else "24+1", kode=(kode,) if kode else ())
        nama = "VINDA" if (kode or "").startswith("V") else "NATUR"
        r["barang"].update(kelompok_barang=f"{nama} - {sub}" if sub else nama, variant=var, gramasi=gram, nama_di_surat=f"{nama} {var}")
        d["item_rules"].append(r)
    rows = f.baris_seksi(f.susun(d)[0][1][0], {})
    teks = [(row["variant"], row["gramasi"]) for row in rows]
    klaim = [(v, g) for v, g in teks if "all variant" in v.lower() or "all gramasi" in g.lower()]
    assert klaim == [("All variant", "All gramasi")], teks                                       # hanya rule yang datanya 'all'
    semua = " | ".join(v + " | " + g for v, g in teks)
    for _, _, var, gram in natur + vinda:
        assert f.judul_kata(var) in semua and gram in semua, (var, teks)                         # tiap SKU tertulis
    assert all(len(v) <= 180 and len(g) <= 180 for v, g in teks), teks                          # satu baris tetap pendek
    assert [row["kelompok"] for row in rows][:5] == ["NATUR"] * 5, teks                         # Natur: 5 sub-kelompok -> 5 baris
    assert sum(row["kelompok"] == "VINDA" for row in rows) > 1, teks                             # tanpa sub: dipotong, tak diringkas
    with fitz.open(stream=f.form_pdf([(d, {})], date(2026, 11, 20)), filetype="pdf") as pdf:
        t = " ".join(" ".join(p.get_text().split()) for p in pdf)
    assert t.count("All variant") == t.count("All gramasi") == 1 and "Anti Dandruff" in t and "270ML" in t, t[:600]


def test_form_hanya_isi_surat():
    """Pengguna 20 Nov 2026: Form dicetak setelah semuanya jelas dan hanya memuat isi surat. Flag kritis/perlu_cek tetap di
    JSON/editor tetapi tidak dicetak (tanpa 'PERLU CEK', tanpa sel '(!)'); hanya list tanpa kode outlet -> 'Hanya list'."""
    d = doc(2)
    d["programs"][0]["outlet"] = {"tipe": "hanya_list", "kode_outlet": []}
    d["programs"][1]["outlet"] = {"tipe": "hanya_list", "kode_outlet": ["C1", "C2"]}
    d["flags"] += [{"jenis": "x", "tingkat": "kritis", "program_id": "P2", "rule_id": None, "pesan": "cek program"},
                   {"jenis": "x", "tingkat": "perlu_cek", "program_id": "PX", "rule_id": None, "pesan": "cek umum"}]
    with fitz.open(stream=f.form_pdf([(d, {})], date(2026, 11, 20)), filetype="pdf") as pdf:
        t = " ".join(" ".join(p.get_text().split()) for p in pdf)
    assert not [x for x in ("PERLU CEK", "(!)", "belum diunggah", "cek angka", "cek program", "cek umum") if x in t], t
    assert "Hanya list" in t and "Hanya list (2 toko)" in t, t


def test_kolom_per_penanggung():
    """Pemilik 14 Des 2026: Form yang memuat beban distributor / dana tactical memecah benefit per penanggung, kolom sendiri
    (sell-in, beban principal, disc distributor, dana tactical; pemilik 28 Des 2026: distributor di belakang principal); urutan potongan di faktur pindah ke Update keterangan.
    Form COKLAT (semua beban principal) tidak berubah."""
    amago = {"program_id": "P1", "benefit": {"teks_tampilan": "8% + 5.75% + 0.75%", "nominal_per": None, "bonus": None, "komponen": [
        {"nama": "TPR", "nilai": 8, "satuan": "%", "beban": "principal"}, {"nama": "Add Disc", "nilai": 5.75, "satuan": "%", "beban": "principal"},
        {"nama": "Add Disc", "nilai": 0.75, "satuan": "%", "beban": "distributor"}]}}
    assert f.per_beban(amago, False) == {"principal": "8% + 5.75%", "distributor": "0.75%"}
    assert f.urutan_potongan(amago, False) == "Urutan potongan di faktur: TPR (principal) → Add Disc (principal) → Add Disc (distributor)"
    rp = {"benefit": {"teks_tampilan": "Rp1.000/PCS", "komponen": [{"nama": "Potongan", "nilai": 1000, "satuan": "RP", "beban": "distributor"}]}}
    assert f.per_beban(rp, False) == {"distributor": "Rp1.000/PCS"} and f.urutan_potongan(rp, False) is None
    assert f.per_beban(rule("X", "P1-S1", "P1-S1-K1", "2%"), True) == {"sell_in": "2%"}       # principal di program sell-in
    assert f.per_beban({"benefit": {"teks_tampilan": "30+1 PCS", "komponen": []}}, False) == {"principal": "30+1 PCS"}  # bonus

    d = doc(beban="distributor")
    d["item_rules"][0]["benefit"] = dict(amago["benefit"])
    with fitz.open(stream=f.form_pdf([(d, {}), (doc(), {})], date(2026, 12, 14)), filetype="pdf") as pdf:
        pink, coklat = (" ".join(p.get_text().split()) for p in pdf)
    assert "(PINK)" in pink and "Disc distributor" in pink and "Beban principal" in pink, pink[:600]
    assert pink.index("Beban principal") < pink.index("Disc distributor") and pink.index("8% + 5,75%") < pink.index(" 0,75%"), pink[:900]
    assert "8% + 5,75%" in pink and "0,75%" in pink and "Urutan potongan di faktur" in pink, pink[:900]
    assert "Beban principal" not in coklat and "Disc distributor" not in coklat and "2,5%" in coklat, coklat[:600]


def test_tulisan_sama_dengan_form_manual():
    """Pemilik 28 Des 2026 (Amago MSM 127 di produksi): '8+2,5%' dan 'TIDAK TERCANTUM' harus seperti Form manual."""
    def b(teks, *persen):
        return {"teks_tampilan": teks, "komponen": [{"nama": "Diskon", "nilai": n, "satuan": "%", "beban": "principal"} for n in persen]}
    for teks, persen, hasil in [("8+2.5%", (8, 2.5), "8% + 2.5%"), ("15+5+20%", (15, 5, 20), "15% + 5% + 20%"), ("8% + 8%", (8, 8), "8% + 8%"),
                                ("Min. 12 -> 5%+3%", (5, 3), "Min. 12 -> 5% + 3%"), ("10+5% (claim tidak tercantum)", (10, 5), "10% + 5% (claim tidak tercantum)"),
                                # paket, satu persen, dan teks yang tidak sama dengan komponennya tidak disentuh
                                ("12+1", (), "12+1"), ("2% + 12+1", (2,), "2% + 12+1"), ("12+1 + 5%", (5,), "12+1 + 5%"), ("3+1 (CR 25.0%)", (), "3+1 (CR 25.0%)"),
                                ("Rp1.000+5%", (5,), "Rp1.000+5%"), ("8+2.5%", (8, 3), "8+2.5%"), ("2.5+8%", (8, 2.5), "2.5+8%")]:
        assert f.teks_benefit(b(teks, *persen)) == hasil, (teks, f.teks_benefit(b(teks, *persen)))

    for beban in ("principal", "distributor"):  # COKLAT (tanpa pecahan penanggung) dan MERAH
        d = doc(1, beban)
        d["programs"][0]["channel"] = "TIDAK_TERCANTUM"
        d["item_rules"][0]["benefit"].update(teks_tampilan="8+2.5%", komponen=[{"nama": "Diskon", "nilai": n, "satuan": "%", "beban": beban} for n in (8, 2.5)])
        with fitz.open(stream=f.form_pdf([(d, {})], date(2026, 12, 28)), filetype="pdf") as pdf:
            t = " ".join(pdf[0].get_text().split())
        assert "8% + 2,5%" in t and "8+2,5%" not in t, t[:900]
        assert "GT & MT" in t and "TERCANTUM" not in t, t[:900]
    assert [f.saluran({"channel": c}) for c in ("GT", "MT", "Online", None, "")] == ["GT", "MT", "Online", "GT & MT", "GT & MT"]


if __name__ == "__main__":
    test_daftar_panjang_tidak_jadi_all_variant()
    test_form_hanya_isi_surat()
    test_kolom_per_penanggung()
    test_tulisan_sama_dengan_form_manual()
    print("summary_program_form ok")
