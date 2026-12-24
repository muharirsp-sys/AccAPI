"""Tujuan: Satu PDF berisi beberapa surat tidak meminjam nomor, syarat, atau besaran promo surat pertama; baris yang
tidak dimasukkan dilaporkan; sel PAKET dan "Nama Program" dibaca apa adanya.
Caller: pytest python_backend/test_beberapa_surat.py. Dependensi: shared, *_pipeline. Side Effects: tidak ada; data buatan.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from priskila_pipeline import _derive_tier_benefit
from shared import _apply_native_kelompok
from urc_benefit_parser import parse_program_benefit

S1, S2 = "001/AAA/MKT/X/2026", "002/AAA/MKT/X/2026"
URC = [{"kode_barang": k, "nama_barang": f"LEXUS {v} 76G X 24", "kelompok": f"LEXUS - {v}", "variant": v, "gramasi": "76G"}
       for k, v in (("L1", "CHEESE"), ("L2", "CHOCOLATE"))]
GEN = [{"kode_barang": k, "nama_barang": n, "kelompok": "KUACI", "variant": v, "gramasi": g} for k, n, v, g in (
    ("G1", "KUACI ORIGINAL 150GR", "ORIGINAL", "150GR"), ("G2", "KUACI ORIGINAL 70GR", "ORIGINAL", "70GR"))]


def test_urc_besaran_dan_nomor_mengikuti_suratnya_sendiri():
    dasar = {"principle": "URC", "channel_gtmt": "GT", "periode": "Oktober 2026", "syarat_claim": "x"}
    rows = [{**dasar, "surat_program": S1, "nama_program": "DISKON 10% LEXUS", "item_description": "Lexus Cheese 76g x 24"},
            {**dasar, "surat_program": S2, "nama_program": "DISKON 25% LEXUS", "item_description": "Lexus Cheese 76g x 24"},
            {**dasar, "surat_program": S2, "nama_program": "", "item_description": "Lexus Chocolate 76g x 24"}]
    hasil = _apply_native_kelompok(rows, URC)
    assert [(r["surat_program"], r["benefit"], r["kode_barangs"]) for r in hasil] == [
        (S1, "10%", "L1"), (S2, "25%", "L1"), (S2, "25%", "L2")], hasil


def test_urc_diskon_bertingkat_dan_desimal():
    for teks, harap in (("DISKON 10% + 5% ALL MUNCHY'S", "10% + 5%"), ("DISKON 2,5% PIATTOS", "2,5%"), ("DISKON 10+5% X", "10+5%"),
                        ("DISKON 25% MEDIUM PACK", "25%")):
        assert parse_program_benefit(teks) == {"tier": "Beli 1", "benefit_type": "DISC_PCT", "benefit": harap}, teks


def test_generik_nomor_dan_syarat_per_surat():
    dasar = {"_gen_key": "ADNA", "principle": "GUMINDO", "channel_gtmt": "GT", "minimal_order": "2 ctn", "discount": "3%"}
    rows = [{**dasar, "surat_program": S1, "nama_program": "A", "periode": "Oktober 2026", "syarat_claim": "lampirkan faktur",
             "product_line_text": "Kuaci Rebo 150 gr"},
            {**dasar, "surat_program": S2, "nama_program": "B", "periode": "November 2026", "syarat_claim": "",
             "product_line_text": "Kuaci Rebo 150 gr"},
            # Nomor karangan model pada halaman tanpa kop bukan surat baru.
            {**dasar, "surat_program": "2", "nama_program": "", "periode": "", "syarat_claim": "", "product_line_text": "Kuaci Rebo 70 gr"}]
    hasil = _apply_native_kelompok(rows, GEN)
    assert [(r["surat_program"], r["nama_program"], r["periode"], r["syarat_claim"], r["kode_barangs"]) for r in hasil] == [
        (S1, "A", "Oktober 2026", "lampirkan faktur", "G1"), (S2, "B", "November 2026", "", "G1"),
        (S2, "B", "November 2026", "", "G2")], hasil
    assert hasil[0]["keterangan"] == "" and "SYARAT KLAIM" in hasil[1]["keterangan"]


def test_dua_surat_bernomor_tanpa_garis_miring():
    dasar = {"_gen_key": "FONTERRA", "syarat_claim": "x", "product_line_text": "Anlene 250gr Beli 6 renceng diskon Rp 3.000 DISC"}
    dibuang = []
    hasil = _apply_native_kelompok([{**dasar, "surat_program": "F149SP", "periode": "Oktober 2026"}, {**dasar, "surat_program": "F150SP", "periode": "November 2026"}], [], dibuang)
    assert [(r["surat_program"], r["periode"]) for r in hasil] == [("F149SP", "Oktober 2026"), ("F150SP", "November 2026")] and not dibuang, (hasil, dibuang)


def test_baris_yang_tidak_dimasukkan_dilaporkan():
    dasar = {"_gen_key": "ADNA", "surat_program": S1, "syarat_claim": "x", "minimal_order": "2 ctn"}
    dibuang = []
    hasil = _apply_native_kelompok([{**dasar, "product_line_text": "Kuaci Rebo 150 gr", "discount": "3%"},
                                    {**dasar, "product_line_text": "Kuaci Rebo 70 gr", "discount": "GRATIS GELAS"}], GEN, dibuang)
    assert len(hasil) == 1 and [(d["produk"], d["benefit"]) for d in dibuang] == [("Kuaci Rebo 70 gr", "GRATIS GELAS")], dibuang


def test_sel_paket_priskila():
    for paket, harap in (("7+1", ("Beli 7", "BONUS_QTY", "1 PCS")), ("4 + 1 pcs", ("Beli 4", "BONUS_QTY", "1 PCS")),
                         ("Beli 4 gratis 1", ("Beli 4", "BONUS_QTY", "1 PCS")),
                         ("4700", ("Beli 1", "DISC_RP", "4700")), ("Rp 4.700", ("Beli 1", "DISC_RP", "4700")),
                         ("4.700,00", ("Beli 1", "DISC_RP", "4700")), ("Rp 4.700,-", ("Beli 1", "DISC_RP", "4700")),
                         ("5%", ("Beli 1", "DISC_PCT", "5%")), ("10% + 5%", ("Beli 1", "DISC_PCT", "10% + 5%")),
                         ("Disc 2,5%", ("Beli 1", "DISC_PCT", "2,5%")),
                         # Tidak terbaca: bunyinya ditampilkan, bentuk manfaatnya diisi orang.
                         ("4.700 min 3", ("Beli 1", "", "4.700 min 3")), ("sesuai lampiran", ("Beli 1", "", "sesuai lampiran")),
                         ("", ("Beli 1", "", ""))):
        assert _derive_tier_benefit(paket) == harap, (paket, _derive_tier_benefit(paket))
