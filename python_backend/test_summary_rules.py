"""Tujuan: Self-check aturan promo terbit dan kepemilikan draft Summary.
Caller: `python test_summary_rules.py` (tanpa framework). Dependensi: summary_rules, summary_store.
Main Functions: main; assert tier, mix, stacking, repeat, alokasi rupiah, owner, dan alur draft.
Side Effects: SQLite sementara di direktori temp; tidak memanggil Mistral/Accurate.
"""
import os
import tempfile
from decimal import Decimal

os.environ["SUMMARY_STORE_PATH"] = os.path.join(tempfile.mkdtemp(prefix="summary-check-"), "summary.sqlite3")

from summary_rules import RasioKosong, calculate, compile_programs, suggestions, threshold_of, validate_programs  # noqa: E402
from summary_store import create_draft, get_draft, identity  # noqa: E402

MASTER = {"A", "B", "C"}


def program(**overrides):
    base = dict(id="P1", name="Program", start="2026-01-01", end="2026-12-31", codes=["A"], channel="ALL",
                unit="PCS", priority=1, tiers=[dict(minimum="10", percentages=["5"])], source_page=1, source_quote="kutipan")
    return {**base, **overrides}


def run(raw, lines, channel="GT", when="2026-06-01", pages=1):
    return calculate(validate_programs(raw, MASTER, pages), lines, when, channel)


def line(code="A", qty="10", price="10000", unit="PCS"):
    return dict(code=code, unit=unit, quantity=qty, price=price)


def rejects(raw, note):
    try:
        validate_programs(raw, MASTER, 1)
    except Exception:
        return
    raise AssertionError(f"harus ditolak: {note}")


def main():
    # Tier tertinggi yang terpenuhi, bukan tier pertama.
    result = run([program(tiers=[dict(minimum="10", percentages=["5"]), dict(minimum="20", percentages=["10"])])], [line(qty="25")])
    assert result["gross"] == "250000.00" and result["discount"] == "25000.00" and result["net"] == "225000.00", result

    # Di bawah minimum: tanpa diskon.
    assert run([program()], [line(qty="9")])["discount"] == "0.00"

    # Persen bertingkat berlipat pada nilai sisa, bukan dijumlahkan.
    result = run([program(tiers=[dict(minimum="1", percentages=["10", "5"])])], [line(qty="1", price="1000")])
    assert result["discount"] == "145.00", result  # 1000 -> 900 -> 855

    # Mix menggabungkan kuantitas dan mengalokasikan diskon tanpa kehilangan sen.
    result = run([program(codes=["A", "B"], mix=True)], [line("A", "6", "1000"), line("B", "5", "2000")])
    assert result["discount"] == "800.00", result  # (6000+10000) * 5%
    assert sum(Decimal(row["gross"]) - Decimal(row["net"]) for row in result["lines"]) == Decimal("800.00"), result

    # Tanpa mix, tiap baris dinilai sendiri dan keduanya belum memenuhi minimum.
    assert run([program(codes=["A", "B"])], [line("A", "6", "1000"), line("B", "5", "2000")])["discount"] == "0.00"

    # Stacking hanya berlaku bila kedua program mengizinkannya.
    stacked = [program(id="P1", priority=1, stacking=True, tiers=[dict(minimum="1", percentages=["10"])]),
               program(id="P2", priority=2, stacking=True, tiers=[dict(minimum="1", percentages=["10"])])]
    assert run(stacked, [line(qty="1", price="1000")])["discount"] == "190.00"
    single = [stacked[0], {**stacked[1], "stacking": False}]
    assert run(single, [line(qty="1", price="1000")])["discount"] == "100.00"

    # Paket berulang mengalikan bonus, bukan diskon persen.
    result = run([program(tiers=[dict(minimum="10", rupiah="1000", bonus_code="B", bonus_quantity="1", repeat=True)])], [line(qty="25")])
    assert result["bonuses"] == [dict(program_id="P1", code="B", unit="PCS", quantity="2")], result
    assert result["discount"] == "2000.00", result

    # Potongan per satuan mengikuti jumlah barang.
    result = run([program(tiers=[dict(minimum="1", rupiah="500", rupiah_mode="per_unit")])], [line(qty="4")])
    assert result["discount"] == "2000.00", result

    # Diskon tidak boleh melebihi nilai baris.
    assert run([program(tiers=[dict(minimum="1", rupiah="999999")])], [line(qty="1", price="1000")])["net"] == "0.00"

    # Batas nilai memakai nilai seluruh order bila diminta.
    value = program(threshold="value", value_scope="order", codes=["A"], tiers=[dict(minimum="50000", percentages=["10"])])
    assert run([value], [line("A", "1", "10000"), line("B", "1", "45000")])["discount"] == "1000.00"

    # Channel dan periode di luar cakupan tidak dihitung.
    assert run([program(channel="MT")], [line()])["discount"] == "0.00"
    assert run([program()], [line()], when="2027-01-01")["discount"] == "0.00"

    # Satuan berbeda tidak dikonversi diam-diam.
    assert run([program()], [line(unit="CTN")])["discount"] == "0.00"
    # Kecuali karton: surat "CTN" = faktur Accurate "KRT", dua arah; bonus keluar sebagai KRT.
    assert run([program(unit="CTN")], [line(unit="KRT")])["discount"] == "5000.00"
    assert run([program(unit="KRT")], [line(unit="ctn")])["discount"] == "5000.00"
    karton = run([program(unit="CTN", tiers=[dict(minimum="10", bonus_code="A", bonus_quantity="1", bonus_unit="CTN")])],
                 [line(unit="KRT")])
    assert karton["bonuses"] == [dict(program_id="P1", code="A", unit="KRT", quantity="1")], karton["bonuses"]
    assert suggestions(validate_programs([program(unit="CTN")], MASTER, 1), [line(qty="4", unit="KRT")], "2026-06-01", "GT")

    rejects([program(tiers=[dict(minimum="10")])], "tier tanpa benefit")
    rejects([program(tiers=[dict(minimum="20", percentages=["5"]), dict(minimum="10", percentages=["10"])])], "tier tidak urut")
    rejects([program(codes=["Z"])], "kode di luar master")
    rejects([program(end="2025-01-01")], "periode terbalik")
    rejects([program(source_page=2)], "halaman sumber di luar dokumen")
    rejects([program(), program(id="P2")], "prioritas duplikat")
    rejects([program(tiers=[dict(minimum="10", percentages=["5"], repeat=True)])], "persen diulang per paket")
    rejects([program(tiers=[dict(minimum="10", bonus_code="B")])], "bonus tanpa jumlah")
    rejects([program(tiers=[dict(minimum="10", bonus_code="B", bonus_quantity="1", bonus_scope="purchased")])], "bonus purchased dengan kode tunggal")
    rejects([program(tiers=[dict(minimum="10", bonus_scope="purchased")])], "bonus purchased tanpa jumlah")
    rejects([{**program(), "catatan": "x"}], "field tak dikenal")

    for bad, note in [([line(qty="0")], "kuantitas nol"), ([line(), line()], "baris duplikat"), ([], "order kosong")]:
        try:
            run([program()], bad)
            raise AssertionError(f"harus ditolak: {note}")
        except ValueError:
            pass

    # Draft hanya terbaca oleh pemiliknya; prefix sesi diabaikan saat membandingkan identitas.
    draft = create_draft("session|Ari@Example.com", "Surat", {"rows": []}, b"%PDF-1.4 dummy")
    assert identity("session|Ari@Example.com") == "ari@example.com"
    assert get_draft(draft["id"], "ari@example.com")["title"] == "Surat"
    assert get_draft(draft["id"], "lain@example.com") is None
    print("summary rules check: OK")
    check_compiler()
    check_tanpa_minimum()
    check_konversi_satuan()
    check_codes()
    check_suggestions()
    check_outlet()
    check_outlet_store()
    check_split()
    check_flow()
    check_conflict_guard_per_channel()


def check_split():
    """Persen dan rupiah dipisah per baris supaya faktur Accurate bisa menampilkan keduanya."""
    def satu(raw, lines):
        return calculate(validate_programs([raw], MASTER, 1), lines, "2026-06-01", "GT")["lines"]

    persen = satu(program(tiers=[dict(minimum="1", percentages=["5"])]), [line("A", "10", "10000")])[0]
    assert persen["percents"] == ["5"] and Decimal(persen["cash"]) == 0, persen
    assert persen["net"] == "95000.00"

    rupiah = satu(program(tiers=[dict(minimum="1", rupiah="7500")]), [line("A", "10", "10000")])[0]
    assert rupiah["percents"] == [] and Decimal(rupiah["cash"]) == 7500, rupiah

    # Satu tier bisa memuat keduanya; jumlah kedua bagian harus sama dengan bruto - netto.
    campur = satu(program(tiers=[dict(minimum="1", percentages=["10"], rupiah="5000")]), [line("A", "10", "10000")])[0]
    assert campur["percents"] == ["10"] and Decimal(campur["cash"]) == 5000, campur
    assert Decimal(campur["gross"]) - Decimal(campur["net"]) == Decimal("15000"), campur

    # Dibagi ke banyak baris: bagian persen dan rupiah tiap baris tetap berjumlah pas.
    dua = validate_programs([program(codes=["A", "B"], mix=True, tiers=[dict(minimum="1", percentages=["10"], rupiah="1000")])], MASTER, 1)
    hasil = calculate(dua, [line("A", "1", "3333"), line("B", "1", "6667")], "2026-06-01", "GT")
    for baris in hasil["lines"]:
        assert Decimal(baris["gross"]) - Decimal(baris["net"]) >= Decimal(baris["cash"]), baris
    assert sum(Decimal(b["cash"]) for b in hasil["lines"]) == Decimal("1000"), hasil["lines"]
    assert Decimal(hasil["discount"]) == Decimal("2000.00"), hasil["discount"]
    print("summary split check: OK")


def check_outlet_store():
    """Keanggotaan kelas outlet: kunci kode dasar, muat = ganti, kosong != belum dimuat."""
    import outlet_class

    assert outlet_class.base_code("C-GAL006-KN") == "C-GAL006"
    assert outlet_class.base_code("C-GAL006") == "C-GAL006"
    assert outlet_class.base_code("BL-SOH001-VIN") == "BL-SOH001"
    assert outlet_class.base_code("BL-SOH001") == "BL-SOH001"
    assert outlet_class.base_code("") == ""

    assert outlet_class.known() == () and outlet_class.classes_of("C-A001-KN") == ()
    outlet_class.load("LOYALTY", ["C-A001-KN", "C-B002", "c-b002"], "uji")
    assert outlet_class.known() == ("LOYALTY",)
    # Cabang mana pun pada outlet yang sama ikut terbaca; keanggotaan melekat pada tokonya.
    assert outlet_class.classes_of("C-A001-RB") == ("LOYALTY",)
    assert outlet_class.classes_of("C-B002-KN") == ("LOYALTY",)
    assert outlet_class.classes_of("C-LAIN9-KN") == ()

    # Muat ulang MENGGANTI: outlet yang keluar dari program harus benar-benar hilang.
    outlet_class.load("LOYALTY", ["C-B002"], "uji ulang")
    assert outlet_class.classes_of("C-A001-KN") == () and outlet_class.classes_of("C-B002-KN") == ("LOYALTY",)

    # Dinyatakan kosong tetap "dikenal" — itulah yang membedakannya dari belum dimuat.
    outlet_class.load("CONTRACTUAL", [], "tidak ada di cabang ini")
    assert outlet_class.known() == ("CONTRACTUAL", "LOYALTY")
    assert outlet_class.loaded()["CONTRACTUAL"]["count"] == 0

    try:
        outlet_class.load("EMAS", [], "uji")
    except ValueError:
        pass
    else:
        raise AssertionError("kelas di luar daftar harus ditolak")
    print("outlet class store check: OK")


def check_outlet():
    """Kelayakan outlet: tidak tahu = tidak berlaku, dan alasannya dilaporkan."""
    hanya = program(outlet_mode="only", outlet_classes=["LOYALTY"])
    kecuali = program(outlet_mode="except", outlet_classes=["LOYALTY", "MSG"])
    semua = program()

    def hitung(raw, outlet=(), known=()):
        return calculate(validate_programs([raw], MASTER, 1), [line("A", "10", "10000")], "2026-06-01", "GT",
                         outlet_classes=outlet, known_classes=known)

    # Daftar outlet belum dimuat: kedua arah ditahan, tidak diterapkan diam-diam.
    for raw, alasan in ((hanya, "daftar outlet LOYALTY belum dimuat"), (kecuali, "daftar outlet LOYALTY, MSG belum dimuat")):
        held = hitung(raw)
        assert held["discount"] == "0.00", held
        assert held["blocked"][0]["reason"] == alasan, held["blocked"]
    assert hitung(semua)["discount"] == "5000.00"

    # Daftar sudah dimuat: peserta dapat yang "only", tidak dapat yang "except".
    assert hitung(hanya, outlet=["LOYALTY"], known=["LOYALTY"])["discount"] == "5000.00"
    assert hitung(hanya, outlet=[], known=["LOYALTY"])["discount"] == "0.00"
    assert hitung(kecuali, outlet=["LOYALTY"], known=["LOYALTY", "MSG"])["blocked"][0]["reason"] == "outlet termasuk LOYALTY, yang dikecualikan"
    assert hitung(kecuali, outlet=[], known=["LOYALTY", "MSG"])["discount"] == "5000.00"
    # Satu kelas saja yang daftarnya ada tetap kurang untuk program dua kelas.
    assert hitung(kecuali, outlet=[], known=["LOYALTY"])["blocked"][0]["reason"] == "daftar outlet MSG belum dimuat"

    # Saran tidak menjanjikan promo yang kalkulator tidak akan berikan.
    naik = program(outlet_mode="only", outlet_classes=["LOYALTY"], tiers=[dict(minimum="99", percentages=["5"])])
    ditahan = validate_programs([naik], MASTER, 1)
    assert suggestions(ditahan, [line("A", "10", "1000")], "2026-06-01", "GT") == []
    assert suggestions(ditahan, [line("A", "10", "1000")], "2026-06-01", "GT",
                       outlet_classes=["LOYALTY"], known_classes=["LOYALTY"])[0]["gap"] == "89"

    # Kontrak: mode dan kelas harus konsisten, kelas di luar daftar ditolak.
    rejects(program(outlet_classes=["LOYALTY"]), "kelas tanpa mode")
    rejects(program(outlet_mode="only"), "mode tanpa kelas")
    rejects(program(outlet_mode="only", outlet_classes=["EMAS"]), "kelas tidak dikenal")
    rejects(program(outlet_mode="only", outlet_classes=["LOYALTY", "LOYALTY"]), "kelas duplikat")

    # Baris draft membawa kolomnya sendiri; salah isi dilaporkan, tidak ditebak.
    dari_baris = compile_programs([row(outlet_mode="except", outlet_classes="loyalty, msg")])[0]
    assert dari_baris[0]["outlet_mode"] == "except" and dari_baris[0]["outlet_classes"] == ["LOYALTY", "MSG"]
    assert "tidak dikenal" in compile_programs([row(outlet_mode="only", outlet_classes="EMAS")])[1][0]
    assert compile_programs([row(outlet_classes="LOYALTY")])[1], "kelas tanpa mode harus dilaporkan"
    # Baris dengan kelayakan berbeda tidak boleh melebur jadi satu program bertingkat.
    campur = compile_programs([row(no="1"), row(no="2", outlet_mode="only", outlet_classes="LOYALTY")])[0]
    assert len(campur) == 2, campur
    print("summary outlet check: OK")


def row(**overrides):
    base = dict(no="1", promo_group_id="", nama_program="Promo A", channel_gtmt="GT", periode_start="2026-06-01",
                periode_end="2026-06-30", kelompok="Kelompok A", ketentuan="Beli 10", benefit_type="DISC_PCT",
                benefit="5%", keterangan="", kode_barangs="A", source_page=1, source_quote="kutipan")
    return {**base, **overrides}


def compiled(rows, pages=1):
    programs, issues = compile_programs(rows)
    return validate_programs(programs, MASTER, pages), issues


def check_tanpa_minimum():
    # "Setiap Pengambilan" = tanpa minimum, satuan apa pun -- faktur ber-KRT ikut dipotong.
    programs, issues = compiled([row(ketentuan="Setiap Pengambilan", benefit="20")])
    assert issues == [] and programs[0].unit == "SEMUA", (issues, programs)
    hasil = calculate(programs, [line(qty="1", price="10000", unit="KRT")], "2026-06-15", "GT")
    assert hasil["discount"] == "2000.00", hasil
    # Angka setelah "pengambilan" tetap ambang, bukan tanpa minimum.
    programs, _ = compiled([row(ketentuan="Setiap pengambilan 30 PCS", benefit="20")])
    assert (programs[0].unit, programs[0].tiers[0].minimum) == ("PCS", "30"), programs
    # Tanda baca tidak menggagalkan frasanya.
    assert threshold_of("Setiap Pengambilan.") == ("quantity", "1", "SEMUA")
    # Ambang yang tertulis di luar "Beli N" BUKAN tanpa minimum: ditahan atau dibaca sebagai rupiah.
    for frasa in ("Setiap pengambilan minimal 5 KRT", "Setiap pengambilan (min. 3 KRT)", "Tiap pengambilan >= 10 DUS",
                  "Setiap pengambilan minimal order 5 KRT", "Setiap pengambilan paling sedikit 5 KRT",
                  "Setiap pengambilan sebanyak 5 KRT", "Setiap pengambilan di atas 3 KRT"):
        assert threshold_of(frasa)[1] == "", frasa
    assert threshold_of("Setiap pengambilan minimal Rp 5.000.000") == ("value", "5000000", "PCS")
    # Rupiah dan bonus butuh satuan: lintas satuan, barang yang sama di baris KRT dan PCS terhitung dua kali.
    for benefit_type, benefit, keterangan in (("DISC_RP", "500", "per pcs"), ("DISC_RP", "50000", ""), ("BONUS_QTY", "1 PCS", "")):
        _, issues = compile_programs([row(ketentuan="Setiap Pengambilan", benefit_type=benefit_type, benefit=benefit, keterangan=keterangan)])
        assert issues, (benefit_type, benefit, keterangan)
    # Tanpa minimum + strata bersatuan, barang sama = SATU program bertingkat, di urutan baris mana pun.
    for urut in (1, -1):
        dasar_strata = [row(ketentuan="Setiap Pengambilan", benefit="2"), row(no="2", ketentuan="Beli 5 KRT", benefit="5")][::urut]
        programs, issues = compiled(dasar_strata)
        assert issues == [] and len(programs) == 1 and programs[0].unit == "KRT", (issues, programs)
        hasil = calculate(programs, [line(qty="5", price="100000", unit="KRT")], "2026-06-15", "GT")
        assert hasil["discount"] == "25000.00", hasil


def check_konversi_satuan():
    # Owner 16 Okt: "Beli 1 CTN s/d 5 CTN 5%", mix variant + mix gramasi, isi karton 120.
    # A 4 KRT + B 20 PCS + C 100 PCS = 5 KRT -> KETIGA baris dapat 5%.
    programs, issues = compiled([row(ketentuan="Beli 1 CTN s/d 5 CTN, mix variant dan mix gramasi", kode_barangs="A,B,C")])
    assert issues == [], issues
    rasio = {"PCS": 1, "KRT": 120}
    order = [dict(line("A", "4", "1200000", "KRT"), rasio=rasio), dict(line("B", "20", "10000"), rasio=rasio),
             dict(line("C", "100", "10000"), rasio=rasio)]
    hasil = calculate(programs, order, "2026-06-15", "GT")
    assert [row["percents"] for row in hasil["lines"]] == [["5"], ["5"], ["5"]], hasil["lines"]
    assert hasil["discount"] == "300000.00" and "rasio" not in hasil["lines"][0], hasil
    # Pecahan eksak: 3 x 40 PCS isi 120 = TEPAT 1 KRT (Decimal 1/3 x 3 = 0,999... dulu jatuh di bawah ambang).
    programs, _ = compiled([row(ketentuan="Beli 1 KRT, mix variant dan mix gramasi", kode_barangs="A,B,C")])
    sepertiga = [dict(line(kode, "40", "1000"), rasio=rasio) for kode in "ABC"]
    assert [row["percents"] for row in calculate(programs, sepertiga, "2026-06-15", "GT")["lines"]] == [["5"]] * 3
    programs, _ = compiled([row(ketentuan="Beli 1 KRT, mix variant dan mix gramasi, berlaku kelipatan", kode_barangs="A,B,C",
                                benefit_type="BONUS_QTY", benefit="1 PCS")])
    dua_krt = [dict(line("A", "1", "120000", "KRT"), rasio=rasio)] + sepertiga
    assert calculate(programs, dua_krt, "2026-06-15", "GT")["bonuses"][0]["quantity"] == "2"
    # Per barang = per KODE: 4 KRT + 120 PCS barang A = 5 KRT barang A, kedua baris dapat.
    programs, _ = compiled([row(ketentuan="Beli 5 KRT")])
    dua_satuan = [dict(line("A", "4", "120000", "KRT"), rasio=rasio), dict(line("A", "120", "1000"), rasio=rasio)]
    assert [row["percents"] for row in calculate(programs, dua_satuan, "2026-06-15", "GT")["lines"]] == [["5"], ["5"]]
    assert not suggestions(programs, dua_satuan, "2026-06-15", "GT")
    # Kurang 1 PCS dari 5 KRT isi 240: saran menulis 0,01 (dibulatkan naik), bukan "Tambah 0".
    kurang_satu = [dict(line("A", "1199", "1000"), rasio={"PCS": 1, "KRT": 240})]
    assert suggestions(programs, kurang_satu, "2026-06-15", "GT")[0]["message"].startswith("Tambah 0.01 KRT"), suggestions(programs, kurang_satu, "2026-06-15", "GT")
    # Per barang juga: 600 PCS satu barang = 5 KRT.
    programs, _ = compiled([row(ketentuan="Beli 5 KRT")])
    assert calculate(programs, [dict(line("A", "600", "1000"), rasio=rasio)], "2026-06-15", "GT")["discount"] == "30000.00"
    # Potongan per satuan dihitung dalam satuan program: 240 PCS = 2 KRT x Rp 1.000.
    programs, _ = compiled([row(ketentuan="Beli 1 KRT", benefit_type="DISC_RP", benefit="1000", keterangan="per KRT")])
    assert calculate(programs, [dict(line("A", "240", "1000"), rasio=rasio)], "2026-06-15", "GT")["discount"] == "2000.00"
    # Rasio yang dibutuhkan tidak ada di master -> order DITAHAN (owner 16 Okt), bukan baris diam-diam tak dihitung.
    programs, _ = compiled([row(ketentuan="Beli 5 KRT")])
    try:
        calculate(programs, [dict(line("A", "600", "1000"), rasio={"PCS": 1})], "2026-06-15", "GT")
        raise AssertionError("baris tanpa rasio karton harus menahan order")
    except RasioKosong:
        pass
    # Pemanggil tanpa data satuan (simulasi Summary) tetap seperti dulu: hanya satuan yang sama.
    assert calculate(programs, [line("A", "600", "1000")], "2026-06-15", "GT")["discount"] == "0.00"


def check_compiler():
    # Satu baris menjadi satu program persen dengan minimum dari ketentuan.
    programs, issues = compiled([row()])
    assert issues == [] and len(programs) == 1, (programs, issues)
    assert programs[0].tiers[0].minimum == "10" and programs[0].tiers[0].percentages == ["5"], programs[0]

    # Beda ketentuan pada barang/periode/channel sama digabung menjadi tier bertingkat dan diurutkan.
    programs, issues = compiled([row(no="1", ketentuan="Beli 20", benefit="10"), row(no="2", ketentuan="Beli 10", benefit="5")])
    assert issues == [] and len(programs) == 1, (programs, issues)
    assert [tier.minimum for tier in programs[0].tiers] == ["10", "20"], programs[0]

    # Trigger sama dengan dua jenis benefit digabung dalam satu tier.
    programs, issues = compiled([row(no="1"), row(no="2", benefit_type="DISC_RP", benefit="4.700")])
    assert issues == [] and programs[0].tiers[0].rupiah == "4700" and programs[0].tiers[0].percentages == ["5"], programs[0]

    # Barang berbeda menjadi program terpisah dengan prioritas unik.
    programs, issues = compiled([row(no="1"), row(no="2", kode_barangs="B", nama_program="Promo B")])
    assert issues == [] and [p.priority for p in programs] == [1, 2] and len(programs) == 2, programs

    # "X+Y" sudah dipisah hulu: bonus butuh satu kode dan mengambil satuan dari benefit.
    programs, issues = compiled([row(ketentuan="Beli 7 CTN", benefit_type="BONUS_QTY", benefit="1 PCS")])
    assert issues == [] and programs[0].unit == "CTN", programs[0]
    assert programs[0].tiers[0].bonus_code == "A" and programs[0].tiers[0].bonus_quantity == "1", programs[0]
    # Bonus atas kelompok multi-kode: hak bonus tetap sah, SKU-nya dipilih saat order.
    programs, issues = compiled([row(kode_barangs="A,B", benefit_type="BONUS_QTY", benefit="1 PCS")])
    assert issues == [] and programs[0].tiers[0].bonus_scope == "purchased" and programs[0].tiers[0].bonus_code == "", programs[0]
    result = calculate(programs, [line("A", "10", "1000"), line("B", "10", "1000")], "2026-06-15", "GT")
    assert result["bonuses"] == [dict(program_id="P1", code="", unit="PCS", quantity="1", eligible_codes=["A"]),
                                 dict(program_id="P1", code="", unit="PCS", quantity="1", eligible_codes=["B"])], result["bonuses"]

    # Sel PAKET mentah "22+2" = beli 22 gratis 2, bukan beli 24; CR bukan benefit.
    programs, issues = compiled([row(ketentuan="22+2", benefit_type="CR", benefit="8%")])
    assert issues == [] and programs[0].tiers[0].minimum == "22", (programs, issues)
    assert programs[0].tiers[0].bonus_quantity == "2" and programs[0].tiers[0].bonus_code == "A", programs[0]
    assert programs[0].tiers[0].percentages == [] and programs[0].tiers[0].rupiah == "0", programs[0]
    programs, issues = compiled([row(ketentuan="10+2", kode_barangs="A,B")])
    assert issues == [] and programs[0].tiers[0].bonus_scope == "purchased", programs[0]
    programs, issues = compile_programs([row(benefit_type="CR", benefit="13%")])
    assert programs == [] and "CR" in issues[0], issues

    # Penanda mix dan stacking hanya diambil dari teks eksplisit.
    programs, _ = compiled([row(ketentuan="Beli 10 Boleh Mix Kelompok dan Gramasi Barang Sama", kode_barangs="A,B")])
    assert programs[0].mix is True and programs[0].stacking is False, programs[0]
    programs, _ = compiled([row(keterangan="Dapat digabung dengan promo lain")])
    assert programs[0].stacking is True, programs[0]
    # 7 Okt 2026, semua principal: ketentuan mix yang diam soal gramasi DITOLAK, bukan ditebak.
    programs, issues = compile_programs([row(ketentuan="Beli 10 mix variant", kode_barangs="A,B")])
    assert programs == [] and "gramasi" in issues[0], issues
    # Dengan master, mix gramasi-sama dipecah satu program per gramasi; lintas gramasi tidak.
    master = [dict(kode_barang="A", gramasi="50ML"), dict(kode_barang="B", gramasi="50ML"), dict(kode_barang="C", gramasi="200ML")]
    programs, issues = compile_programs([row(ketentuan="Beli 10 mix variant gramasi sama", kode_barangs="A,B,C", kelompok="K")], None, master)
    assert issues == [] and [(p["kelompok"], p["codes"], p["priority"]) for p in programs] == [
        ("K 50ML", ["A", "B"], 1), ("K 200ML", ["C"], 2)], programs
    assert validate_programs(programs, MASTER, 1)[0].mix is True
    programs, issues = compile_programs([row(ketentuan="Beli 10 mix variant beda gramasi", kode_barangs="A,B,C", kelompok="K")], None, master)
    assert issues == [] and [(p["kelompok"], p["codes"]) for p in programs] == [("K", ["A", "B", "C"])], programs
    # "PO pertama" (listing BP2609008707) dari keterangan yang terlihat peninjau -> first_po. Baris
    # dengan dan tanpa syarat itu bukan satu program, meski barang dan manfaatnya sama.
    programs, _ = compiled([row(keterangan="Hanya PO pertama (listing) per outlet")])
    assert programs[0].first_po is True, programs[0]
    assert compiled([row()])[0][0].first_po is False
    programs, _ = compiled([row(keterangan="Hanya PO pertama (listing) per outlet"), row(no="2")])
    assert sorted(p.first_po for p in programs) == [False, True], programs

    # "Berlaku kelipatan" mengulang bonus; penyangkalannya tidak (Dahlia F617TK, 15 Okt).
    assert [compiled([row(ketentuan=f"Beli 12 PCS UP, {text}", benefit_type="BONUS_QTY", benefit="1 PCS")])[0][0].tiers[0].repeat
            for text in ("Berlaku Kelipatan", "Maks. Bonus 1 PCS (Tidak Kelipatan)", "Tanpa Kelipatan", "Bukan Kelipatan",
                         "Tidak Berlaku Kelipatan")] == [True, False, False, False, False]

    # Nilai rupiah minimum menjadi batas nilai, bukan kuantitas.
    programs, _ = compiled([row(ketentuan="Pembelian Rp 5.000.000", benefit_type="DISC_RP", benefit="100000")])
    assert programs[0].threshold == "value" and programs[0].tiers[0].minimum == "5000000", programs[0]

    # Pernyataan eksplisit "tidak ada pembatasan pembelian" berarti minimum 1, bukan tebakan.
    for text in ("Setiap pembelian all produk", "Tidak Ada Pembatasan Kelipatan Pembelian dan Bonus Produk", "Tanpa minimum pembelian"):
        programs, issues = compiled([row(ketentuan=text)])
        assert issues == [] and programs[0].tiers[0].minimum == "1", (text, issues)

    # Periode draft dipakai bila surat hanya mencetak periode di kepala; periode baris tetap menang.
    programs, issues = compile_programs([row(periode_start="", periode_end="")])
    assert programs == [] and len(issues) == 1, issues
    programs, issues = compile_programs([row(periode_start="", periode_end="")], period=("2026-03-01", "2026-03-31"))
    assert issues == [] and (programs[0]["start"], programs[0]["end"]) == ("2026-03-01", "2026-03-31"), (programs, issues)
    programs, _ = compile_programs([row()], period=("2026-03-01", "2026-03-31"))
    assert (programs[0]["start"], programs[0]["end"]) == ("2026-06-01", "2026-06-30"), programs
    # Periode draft yang tidak baku tidak menyelamatkan baris tanpa tanggal.
    programs, issues = compile_programs([row(periode_start="", periode_end="")], period=("Maret 2026", ""))
    assert programs == [] and len(issues) == 1, issues

    # SATU SUMMARY, BANYAK SURAT. Dua baris yang seluruh isinya sama kecuali nomor suratnya
    # adalah DUA program, dan masing-masing membawa asalnya sendiri — kalau digabung, aturan
    # surat kedua tersimpan atas nama surat pertama dan surat keduanya hilang dari `promo_rule`.
    programs, issues = compiled([row(no="1", surat_program="BP001", kelompok="Kelompok A"),
                                 row(no="2", surat_program="BP002", kelompok="Kelompok B")])
    assert issues == [] and len(programs) == 2, (programs, issues)
    assert [(p.surat_program, p.kelompok) for p in programs] == [("BP001", "Kelompok A"), ("BP002", "Kelompok B")], programs
    # Baris tanpa nomor surat tetap terkompilasi; yang menolaknya jembatan, bukan compiler.
    programs, issues = compiled([row()])
    assert issues == [] and (programs[0].surat_program, programs[0].kelompok) == ("", "Kelompok A"), programs

    # Baris tidak lengkap dilaporkan, tidak ditebak, dan tidak menghasilkan program.
    for bad, note in [
        (row(kode_barangs=""), "kode kosong"),
        (row(periode_start="Juni 2026"), "periode tidak baku"),
        (row(ketentuan="Berlaku untuk semua outlet channel MTI lokal"), "tanpa trigger pembelian"),
        (row(benefit="lima persen"), "persen tidak terbaca"),
        (row(benefit_type="CR", benefit="13"), "benefit_type asing"),
        (row(benefit_type="DISC_RP", benefit="Cut Price 4.700"), "rupiah bercampur teks"),
    ]:
        programs, issues = compile_programs([bad])
        assert programs == [] and len(issues) == 1, (note, programs, issues)

    # SATUAN SURAT. Padanan pasti dipetakan; satuan lain ditahan, tidak pernah diam-diam jadi PCS.
    for teks, harap in [("Beli 5 KARTON", "KRT"), ("Beli 2 lusin", "LSN"), ("Beli 6 BOTOL", "BTL"), ("Beli 12 SACHET", "SCH"),
                        ("Beli 3 CTN", "CTN"), ("Beli 4 Boleh Mix Kelompok dan Gramasi Barang Sama", "PCS"), ("Beli 30 OVALE", "PCS")]:
        programs, issues = compiled([row(ketentuan=teks)])
        assert issues == [] and programs[0].unit == harap, (teks, programs, issues)
    for teks in ("Beli 5 DOS", "Beli 5 KALENG", "Setiap pembelian 3 bungkus"):
        programs, issues = compile_programs([row(ketentuan=teks)])
        assert programs == [] and len(issues) == 1 and "satuan" in issues[0], (teks, programs, issues)
    programs, issues = compiled([row(ketentuan="22+2 LUSIN")])
    assert issues == [] and (programs[0].unit, programs[0].tiers[0].bonus_unit) == ("LSN", "LSN"), (programs, issues)
    programs, issues = compiled([row(benefit_type="BONUS_QTY", benefit="1 karton")])
    assert issues == [] and programs[0].tiers[0].bonus_unit == "KRT", (programs, issues)
    programs, issues = compile_programs([row(benefit_type="BONUS_QTY", benefit="1 DOS")])
    assert programs == [] and "satuan" in issues[0], (programs, issues)

    # "Kelipatan 5 KRT, minimal pembelian 40 KRT": langkahnya 5, ambangnya tetap 40.
    for teks in ("Kelipatan 5 KRT, minimal pembelian 40 KRT", "Berlaku kelipatan 5 KARTON (min. 40 karton)", "Beli 40 KRT, kelipatan 5 KRT"):
        programs, issues = compiled([row(ketentuan=teks, benefit_type="BONUS_QTY", benefit="1 KRT")])
        assert issues == [] and (programs[0].unit, programs[0].tiers[0].minimum, programs[0].tiers[0].kelipatan) == ("KRT", "40", "5"), (teks, programs, issues)
    # Tiap angka di kalimat kelipatan harus bisa dijelaskan. Yang bukan minimum tidak menggantikan langkahnya.
    LANGKAH_6 = ("minimal order 2 jenis varian", "periode pembelian 1 - 31 Desember 2026", "pembelian 1 Desember 2026 s/d 31 Desember 2026", "pembelian tgl 1-31", "pembelian 1 kali per toko", "pembelian 1x per toko", "minimal pembelian 3 SKU", "(min. 2 varian)", "min 3 faktur",
                 "minimal 2 (dua) varian", "pembelian 1 (satu) kali per toko", "minimal 2 brand", "minimal 2 ukuran", "maksimal Rp 100.000", "budget Rp 5.000.000",
                 "maks. 100 pcs per toko", "MAKSIMAL PEMBELIAN 1.000 PCS", "limit pembelian 100 pcs", "paling banyak 100 pcs", "tidak lebih dari 100 pcs", "up to 100 pcs", "s/d 100 pcs", "s.d. 100 pcs",
                 "tidak berlaku untuk pembelian di atas 100 pcs", "tidak berlaku untuk pembelian > 100 pcs", "pembelian 100% barang",
                 "periode pembelian 01/12/2026 - 31/12/2026", "pembelian 1 - 31 Desember 2026", "pembelian 1 s/d 31 Desember 2026", "mulai 1 Desember 2026", "untuk pembelian 1 Desember sampai 31 Desember",
                 "beli 6 gratis 1", "isi 24 pcs per karton", "1 paket = 2 CTN", "OVALE 2IN1 CLEANSER 70 GR", "ELLIPS 72 X 70 ML", "tanpa minimum pembelian", "pembelian 2 tahap",
                 "berlaku untuk pembelian 1 periode", "pembelian 24 jam", "sd 100 pcs", "tdk melebihi 100 pcs", "dibatasi 100 pcs per toko", "<= 100 pcs", "mulai tgl. 1/12/2026", "Q4 2026", "no. 002/PPM/XII/2026",
                 "all variant 2 in 1", "maksimal bonus 12 pcs", "bonus 1 pcs", "potongan harga Rp 500", "dapat 1 pcs")
    for teks in LANGKAH_6:
        for kalimat in (f"Kelipatan 6 PCS, {teks}", f"{teks}, berlaku kelipatan 6 pcs"):
            assert threshold_of(kalimat) == ("quantity", "6", "PCS"), (kalimat, threshold_of(kalimat))
    MINIMUM_40 = ("minimal 40", "min pembelian 40 - 31 Des", "minimal pembelian 40/faktur", "minimal 40/toko", "toko membeli 40 KRT", "minimal 40 KRT", "min. 40 karton", "min: 40 KRT", "min = 40 KRT", ">= 40 KRT", "≥ 40 KRT", "MINIMAL ORDER SEBANYAK 40 KRT", "minimal pembelian sebanyak 40 KRT", "min pembelian awal 40 KRT",
                  "mulai 40 KRT", "mulai dari 40 KRT", "beli 40 KRT", "pembelian 40 KRT per faktur", "minimal 40, maksimal 100 KRT", "minimal 40 maksimal 100 KRT", "minimal 2 varian dan minimal pembelian 40 KRT",
                  "minimal 1 faktur 40 KRT", "min order 1 nota 40 KRT", "minimal pembelian dalam 1 faktur 40 KRT", "sampai dengan akhir bulan minimal 40 KRT", "maksimal potongan untuk pembelian minimal 40 KRT", "minimal 40 (empat puluh) KRT", "bonus untuk pembelian 40 KRT", "diskon berlaku untuk pembelian 40 KRT",
                  "potongan setiap pembelian 40 KRT", "free produk setiap pembelian 40 KRT", "dapat diklaim dengan pembelian 40 KRT", "untuk mendapatkan bonus beli 40 KRT", "sampai dengan akhir Desember pembelian 40 KRT",
                  "sampai stok habis pembelian 40 KRT", "berlaku s/d 31 Desember 2026 pembelian 40 KRT", "maksimal 31 Desember pembelian 40 KRT", "sampai tgl 31/12/2026 beli 40 KRT", "minimal (dua puluh) 40 KRT", "selama kuota masih ada pembelian 40 KRT", "beli 40 KRT gratis 2 KRT", "maksimal 2 varian minimal 40 KRT")
    for teks in MINIMUM_40:
        for kalimat in (f"kelipatan 5 KRT, {teks}", f"{teks}, kelipatan 5 KRT"):
            assert threshold_of(kalimat) == ("quantity", "40", "KRT"), (kalimat, threshold_of(kalimat))
    for kalimat, ambang in (("kelipatan setiap 5 KRT, minimal 40 KRT", ("40", "KRT")), ("kelipatan pembelian 5 KRT, minimal 40 KRT", ("40", "KRT")), ("minimal 40 KRT, kelipatan untuk setiap 5 KRT", ("40", "KRT")), ("Setiap kelipatan pengambilan 5 karton, minimal pengambilan 40 karton", ("40", "KRT")),
                            ("Min. pengambilan 40 karton (960 pcs), berlaku kelipatan 5 karton", ("40", "KRT")), ("kelipatan 12 pcs (1 lusin)", ("12", "PCS")), ("kelipatan beli 5 KRT, minimal 40 KRT", ("40", "KRT")),
                            ("kelipatan 100 pcs, minimal pembelian 2000", ("2000", "PCS")), ("minimal 2000, maks 5000, kelipatan 100 pcs", ("2000", "PCS")), ("kelipatan (6 pcs), min 24 pcs", ("24", "PCS")), ("berkelipatan setiap 5 KRT, min 40 KRT", ("40", "KRT")), ("berlaku kelipatan setiap 5 KRT", ("5", "KRT")),
                            ("BELI 4 BOLEH MIX, KELIPATAN 4", ("4", "PCS")), ("Beli 30 OVALE kelipatan 30", ("30", "PCS")), ("Beli 1 KRT, kelipatan 12 PCS", ("1", "KRT"))):
        assert threshold_of(kalimat) == ("quantity", *ambang), (kalimat, threshold_of(kalimat))
    # Tidak jelas = ditahan, bukan ditebak.
    for teks in ("minimal 40 KRT atau pembelian 10 PCS", "minimal pembelian 40 KRT per dus", "minimal 40 karton per pack", "beli 24 pcs per karton", "minimal pembelian per toko 24 pcs/box", "order 24 pcs per box", "minimal pembelian 2 varian 24 pcs/box", "beli 5 KRT (40 KRT)",
                 "minimal pembelian 24 s/d 31 Desember", "minimal 40 KRT = 960 PCS", "minimal pembelian 40 OVALE", "minimal 40 produk", "minimal 12 item", "minimal 3 KRT per varian", "minimal 2 KRT/varian", "minimal 40-60 KRT", "beli 40 s/d 60 KRT",
                 "lebih dari 39 KRT", "minimal Rp 500.000", "minimal sesuai lampiran", "tidak berlaku untuk toko grosir minimal pembelian 40 KRT", "40 KRT", "kelipatan 10 KRT",
                 "beli 40 dessert", "beli 12 Marjan", "maksimal 1 toko pembelian 100 KRT", "tidak berlaku untuk pembelian 40 KRT", "dapat dibeli 40 KRT", "sampai akhir tahun 40 KRT"):
        for kalimat in (f"kelipatan 5 KRT, {teks}", f"{teks}, kelipatan 5 KRT"):
            assert threshold_of(kalimat)[1] == "", (kalimat, threshold_of(kalimat))
    programs, issues = compiled([row(ketentuan="Berlaku kelipatan 12 PCS", benefit_type="BONUS_QTY", benefit="1 PCS")])
    assert issues == [] and programs[0].tiers[0].minimum == "12", (programs, issues)
    programs, issues = compile_programs([row(ketentuan="Kelipatan 5 KRT, minimal sesuai lampiran")])
    assert programs == [] and len(issues) == 1, (programs, issues)

    # POTONGAN PER SATUAN LAIN. Rp 1.000 per PCS pada program KRT bukan Rp 1.000 per KRT; isi karton
    # tidak ada di surat, jadi ditahan. Satuan yang sama (apa pun ejaannya) tetap dihitung.
    for ubah in (dict(ketentuan="Beli 1 KRT, potongan per pcs"), dict(ketentuan="Beli 1 KRT", keterangan="Potongan Rp 1.000/pcs"),
                 dict(ketentuan="Beli 12 PCS, potongan per karton")):
        programs, issues = compile_programs([row(benefit_type="DISC_RP", benefit="1000", **ubah)])
        assert programs == [] and len(issues) == 1 and "potongan" in issues[0].lower(), (ubah, programs, issues)
    # Isi kemasan bukan satuan potongan: tetap potongan sekali.
    for catatan in ("isi 24 pcs per karton", "isi 24 pcs/karton", "1 KRT = 24 PCS / KRT", "isi per karton 24 pcs", "isi/karton 24", "isi 24 per karton", "isi per dus: 12 pcs"):
        programs, issues = compiled([row(ketentuan="Beli 6 PCS", benefit_type="DISC_RP", benefit="1000", keterangan=catatan)])
        assert issues == [] and programs[0].tiers[0].rupiah_mode == "once", (catatan, programs, issues)
    for ubah in (dict(ketentuan="Beli 1 KRT, potongan per karton"), dict(ketentuan="Beli 1 KRT, potongan per KRT", keterangan="asal Rp 1.000/pcs"),
                 dict(ketentuan="Beli 1 PCS, potongan per PCS"), dict(ketentuan="Beli 3 CTN", keterangan="masing-masing SKU")):
        programs, issues = compiled([row(benefit_type="DISC_RP", benefit="1000", **ubah)])
        assert issues == [] and programs[0].tiers[0].rupiah_mode == "per_unit", (ubah, programs, issues)

    # Baris yang diunggah/diketik dua kali: 5% dan 5% bukan 5+5.
    programs, issues = compile_programs([row(no="1"), row(no="2")])
    assert programs[0]["tiers"][0]["percentages"] == ["5"] and len(issues) == 1 and "Baris 2" in issues[0] and "Baris 1" in issues[0], (programs, issues)
    programs, issues = compiled([row(no="1"), row(no="2", nama_program="Tambahan Promo A")])
    assert issues == [] and programs[0].tiers[0].percentages == ["5", "5"], (programs, issues)

    # Angka ambigu tidak dipaksa menjadi nilai apa pun.
    assert compile_programs([row(benefit_type="DISC_RP", benefit="4,7000")])[0] == []
    print("summary compiler check: OK")


def check_flow():
    """Alur draft -> tinjau -> terbit lewat HTTP, tanpa memanggil Mistral atau Accurate."""
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from routers import summary_library as library
    import summary_store

    library.get_current_user = lambda request: request.headers.get("X-Test-User") or None
    library.user_has_permission = lambda user, area, level: user != "tamu@example.com"
    library.validate_csrf_request = lambda request, token: True
    app = FastAPI()
    app.include_router(library.router)
    client = TestClient(app)
    owner = {"X-Test-User": "ari@example.com"}
    other = {"X-Test-User": "budi@example.com"}

    content = {"rows": [row()], "master": {"items": [{"kode_barang": code} for code in sorted(MASTER)]},
               "extraction": {"page_count": 1, "model": "mistral-ocr-4-1"}}
    draft = summary_store.create_draft("ari@example.com", "Surat Program", content, b"%PDF-1.4 dummy")
    draft_id = draft["id"]

    assert client.get(f"/summary/library/{draft_id}").status_code == 401
    assert client.get(f"/summary/library/{draft_id}", headers=other).status_code == 404
    assert client.get(f"/summary/library/{draft_id}", headers={"X-Test-User": "tamu@example.com"}).status_code == 403
    assert client.get(f"/summary/library/{draft_id}/source", headers=other).status_code == 404
    assert client.get(f"/summary/library/{draft_id}/source", headers=owner).content.startswith(b"%PDF-")

    detail = client.get(f"/summary/library/{draft_id}", headers=owner).json()
    assert detail["issues"] == [] and len(detail["programs"]) == 1, detail

    # Revisi basi ditolak; baris tak lengkap menghasilkan issue, bukan aturan diam-diam.
    stale = client.put(f"/summary/library/{draft_id}", headers=owner, json={"title": "Surat", "rows": [row()], "revision": 99})
    assert stale.status_code == 409, stale.text
    saved = client.put(f"/summary/library/{draft_id}", headers=owner,
                       json={"title": "Surat", "rows": [row(kode_barangs="")], "revision": detail["draft"]["revision"]}).json()
    assert saved["programs"] == [] and len(saved["issues"]) == 1, saved

    # Publikasi ditolak selama masih ada issue, walau sudah ditandai ditinjau.
    revision = saved["draft"]["revision"]
    blocked = client.post(f"/summary/library/{draft_id}/publish", headers=owner, json={"reviewed": True, "revision": revision})
    assert blocked.status_code == 400 and "kode barang" in blocked.json()["detail"], blocked.text

    saved = client.put(f"/summary/library/{draft_id}", headers=owner, json={"title": "Surat", "rows": [row()], "revision": revision}).json()
    revision = saved["draft"]["revision"]
    assert client.post(f"/summary/library/{draft_id}/publish", headers=owner, json={"revision": revision}).status_code == 400
    published = client.post(f"/summary/library/{draft_id}/publish", headers=owner, json={"reviewed": True, "revision": revision})
    assert published.status_code == 200 and published.json()["draft"]["status"] == "published", published.text
    # Panel tinjauan tidak boleh kosong setelah terbit: aturan beku ikut dikembalikan.
    assert len(published.json()["programs"]) == 1 and published.json()["issues"] == [], published.text

    # Setelah terbit: baris beku, aturan beku, dan perhitungan deterministik.
    revision = published.json()["draft"]["revision"]
    assert client.put(f"/summary/library/{draft_id}", headers=owner, json={"title": "Surat", "rows": [row()], "revision": revision}).status_code == 409
    simulated = client.post(f"/summary/library/{draft_id}/simulate", headers=owner,
                            json={"date": "2026-06-15", "channel": "GT", "lines": [{"code": "A", "unit": "PCS", "quantity": "10", "price": "10000"}]})
    assert simulated.json()["result"]["discount"] == "5000.00", simulated.text
    feed = client.get("/summary/library/published", headers=owner).json()
    assert any(item["id"] == draft_id and item["rules"] for item in feed["programs"]), feed
    # Cabut publikasi tanpa alasan (atau alasan cuma spasi) ditolak dan aturan tetap terbit.
    for kosong in ({"revision": revision}, {"revision": revision, "alasan": "   ab  "},
                   {"revision": revision, "alasan": ["abcde"]}, {"revision": revision, "alasan": 12345}):
        ditolak = client.post(f"/summary/library/{draft_id}/withdraw", headers=owner, json=kosong)
        assert ditolak.status_code == 400 and "Alasan" in ditolak.json()["detail"], ditolak.text
    pulled = client.post(f"/summary/library/{draft_id}/withdraw", headers=owner,
                         json={"revision": revision, "alasan": "  Surat diralat principal  "})
    assert pulled.status_code == 200 and len(pulled.json()["programs"]) == 1, pulled.text
    dicabut = pulled.json()["draft"]
    assert dicabut["status"] == "withdrawn", dicabut
    assert dicabut["content"]["withdrawn_reason"] == "Surat diralat principal", dicabut["content"]
    assert dicabut["content"]["withdrawn_by"] == "ari@example.com" and dicabut["content"]["withdrawn_at"].endswith("Z")
    feed = client.get("/summary/library/published", headers=owner).json()
    assert all(item["rules"] == [] for item in feed["programs"] if item["id"] == draft_id), feed
    print("summary flow check: OK")


def check_codes():
    """Pencocokan kode hanya lewat nama master utuh; merek saja tidak pernah menghasilkan kode."""
    from summary_mistral import attach_codes

    catalog = [{"code": "BLA-EDT-100", "name": "Bella Eau de Toilette 100ml", "group": ""},
               {"code": "BLA-ROL-050", "name": "Bella Roll On 50ml", "group": ""},
               {"code": "BLA-ROL-050X", "name": "Bella Roll On 50ml Extra", "group": ""},
               {"code": "BLA-EDT-100B", "name": "Bella Eau de Toilette 100ml", "group": ""},
               {"code": "CAM-BDL-100", "name": "Camel Body Lotion 100ml", "group": ""}]

    def code_row(**overrides):
        base = dict(no="1", kode_barangs="", kelompok="", variant="", gramasi="", ketentuan="", keterangan="", source_quote="")
        return {**base, **overrides}

    warnings, rows = [], [
        code_row(no="1", kelompok="Bella Eau de Toilette 100ml", source_quote="Beli 10 diskon 5%"),
        code_row(no="2", source_quote="Bella Roll On 50ml Extra 4+1"),
        code_row(no="3", kelompok="BELLA", source_quote="| BELLA | - | - |"),
        code_row(no="4", kelompok="Bella Roll On 50ml dan Camel Body Lotion 100ml boleh mix"),
        code_row(no="5", kode_barangs="CAM-BDL-100", kelompok="Bella Roll On 50ml"),
    ]
    attach_codes(rows, catalog, warnings)
    # Satu nama dengan dua pecahan kode: keduanya diisi.
    assert rows[0]["kode_barangs"] == "BLA-EDT-100,BLA-EDT-100B", rows[0]
    # Nama panjang tidak menarik nama yang menjadi bagiannya.
    assert rows[1]["kode_barangs"] == "BLA-ROL-050X", rows[1]
    # Merek saja tetap kosong; manusia yang memilih.
    assert rows[2]["kode_barangs"] == "", rows[2]
    # Dua produk pada baris mix menghasilkan dua kode.
    assert rows[3]["kode_barangs"] == "BLA-ROL-050,CAM-BDL-100", rows[3]
    # Kode yang sudah dipilih manusia tidak ditimpa.
    assert rows[4]["kode_barangs"] == "CAM-BDL-100", rows[4]
    assert len(warnings) == 3, warnings
    print("summary code-match check: OK")


def check_suggestions():
    """Saran "kurang berapa lagi" yang dilihat sales harus sama dasarnya dengan kalkulator."""
    def advise(raw, lines, channel="GT", when="2026-06-15"):
        return suggestions(validate_programs(raw, MASTER, 1), lines, when, channel)

    # Kasus 12+1: toko order 10, kurang 2 untuk bonus 1 PCS.
    paket = program(tiers=[dict(minimum="12", bonus_code="A", bonus_quantity="1", bonus_unit="PCS")])
    advice = advise([paket], [line("A", "10", "5000")])
    assert len(advice) == 1 and advice[0]["gap"] == "2", advice
    assert advice[0]["message"] == "Tambah 2 PCS lagi untuk bonus 1 PCS A", advice[0]["message"]

    # Tier tertinggi sudah tercapai: tidak ada saran yang dipaksakan.
    assert advise([paket], [line("A", "12", "5000")]) == []

    # Batas nilai: order 800rb dari minimum 1jt -> kurang Rp 200.000.
    nilai = program(threshold="value", tiers=[dict(minimum="1000000", percentages=["2"])])
    advice = advise([nilai], [line("A", "8", "100000")])
    assert advice[0]["message"] == "Tambah Rp 200.000 lagi untuk diskon 2%", advice[0]["message"]

    # Tier bertingkat: yang disarankan tier berikutnya, bukan tier tertinggi.
    bertingkat = program(tiers=[dict(minimum="10", percentages=["5"]), dict(minimum="20", percentages=["10"])])
    advice = advise([bertingkat], [line("A", "12", "1000")])
    assert len(advice) == 1 and advice[0]["minimum"] == "20" and advice[0]["gap"] == "8", advice

    # Saran diurutkan dari yang paling mudah dicapai.
    dua = [program(id="P1", priority=1, tiers=[dict(minimum="30", percentages=["5"])]),
           program(id="P2", priority=2, tiers=[dict(minimum="12", percentages=["5"])])]
    advice = advise(dua, [line("A", "10", "1000")])
    assert [item["gap"] for item in advice] == ["2", "20"], advice

    # Program di luar channel atau periode tidak memunculkan saran palsu.
    assert advise([program(channel="MT", tiers=[dict(minimum="99", percentages=["5"])])], [line("A", "1", "1000")]) == []
    assert advise([bertingkat], [line("A", "1", "1000")], when="2027-01-01") == []

    # Mix menjumlahkan kelompok; tanpa mix tiap baris dihitung sendiri.
    mixed = program(codes=["A", "B"], mix=True, tiers=[dict(minimum="12", percentages=["5"])])
    assert advise([mixed], [line("A", "5", "1000"), line("B", "5", "1000")])[0]["gap"] == "2"
    solo = program(codes=["A", "B"], tiers=[dict(minimum="12", percentages=["5"])])
    assert [item["gap"] for item in advise([solo], [line("A", "5", "1000"), line("B", "5", "1000")])] == ["7", "7"]

    # Angka yang dijanjikan cocok dengan hasil kalkulator setelah ditambah.
    valid = validate_programs([paket], MASTER, 1)
    after = calculate(valid, [line("A", "12", "5000")], "2026-06-15", "GT")
    assert after["bonuses"][0]["quantity"] == "1", after["bonuses"]
    print("summary suggestion check: OK")


def check_conflict_guard_per_channel():
    """Penjaga V4 hanya membuang bentrok di dalam SATU SURAT dan SATU CHANNEL.

    Satu kode fisik memang sah muncul di beberapa channel dengan tier berbeda — itu bentuk normal
    surat Priskila (Retail/MTI/Grosir/Star Outlet). Dulu pembuangannya melepas channel-nya, jadi
    satu bentrok di MTI ikut menghapus kode itu dari RETAIL, dan blok Retail terbit
    "(TIDAK ADA ITEM COCOK DI MASTER)" padahal Dataset Excel-nya lengkap. Ketidaksimetrisan
    PDF vs Excel itu baris I di checklist akurasi.

    Surat yang BERBEDA juga bukan bentrok: Summary bulanan (2 Okt 2026) mencetak 8707 Indomaret
    dan 8789 MTI dalam satu Form, keduanya MT dan sama-sama menyebut ELLIPS ULTRA LIGHT 45ML.
    Keduanya program sendiri dengan daftar outlet sendiri — `promo_rule` pun berkunci surat.
    """
    from routers.summary import kode_bentrok

    meta = {0: {"surat_program": "S1"}, 1: {"surat_program": "S1"}, 2: {"surat_program": "S1"},
            3: {"surat_program": "S2"}}
    excel_rows = [
        {"pdf_key": 0, "channel": "MTI", "kode_barang": "P1"},
        {"pdf_key": 1, "channel": "MTI", "kode_barang": "P1"},
        {"pdf_key": 2, "channel": "Retail", "kode_barang": "P1"},
        {"pdf_key": 3, "channel": "MTI", "kode_barang": "P1"},
        # Strata nilai belanja (MSG) bukan bentrok sama sekali.
        {"pdf_key": 0, "channel": "MTI", "kode_barang": "P2", "trig_unit": "RP"},
        {"pdf_key": 1, "channel": "MTI", "kode_barang": "P2", "trig_unit": "RP"},
    ]
    bentrok = kode_bentrok(excel_rows, meta)
    assert bentrok == {("MTI", "S1", "P1")}, bentrok

    # Strata jumlah (MSM 223: 70 s/d 499 DUS, 500 s/d 999, 1000 UP) bukan bentrok; tetapi satu
    # baris tanpa rentang di antara klaimnya ("4+1" lawan "7+1") tetap bentrok.
    meta.update({4: {"surat_program": "S3", "ketentuan": "Beli 70 DUS s/d 499 DUS per PO"},
                 5: {"surat_program": "S3", "ketentuan": "Beli 500 DUS s/d 999 DUS per PO"},
                 6: {"surat_program": "S3", "ketentuan": "Beli 1000 DUS UP per PO"},
                 7: {"surat_program": "S3", "ketentuan": "Beli 4 PCS"}})
    strata = [{"pdf_key": k, "channel": "GT", "kode_barang": "P3"} for k in (4, 5, 6)]
    assert kode_bentrok(strata, meta) == set(), kode_bentrok(strata, meta)
    campur = strata + [{"pdf_key": 7, "channel": "GT", "kode_barang": "P3"}]
    assert kode_bentrok(campur, meta) == {("GT", "S3", "P3")}, kode_bentrok(campur, meta)

    # Label rupiah di Form = cara mesin menghitungnya (tier_of): sekali per nota kecuali surat
    # menyebut per satuan; "berlaku kelipatan" = per kelipatan ambang.
    from routers.summary import label_rupiah
    contoh = [({"ketentuan": "Beli 6 RTG UP, MIX PRODUCT"}, "3.000/NOTA"),
              ({"ketentuan": "Beli 1 PCS (cut price per PCS)"}, "3.000/PCS"),
              ({"ketentuan": "Beli 1 BOX, berlaku kelipatan"}, "3.000/BOX"),
              ({"ketentuan": "Beli 6 RTG, berlaku kelipatan"}, "3.000/6 RTG"),
              ({"ketentuan": "Minimal belanja Rp 1.000.000"}, "3.000/NOTA"),
              ({"ketentuan": "Beli 2 PCS", "keterangan": "potongan per pcs"}, "3.000/PCS"),
              ({"ketentuan": "Beli 1 KRT, potongan per pcs"}, "3.000/PCS")]
    for baris, harap in contoh:
        assert label_rupiah(baris, "3.000") == harap, (baris, label_rupiah(baris, "3.000"))
    print("summary conflict-guard check: OK")


if __name__ == "__main__":
    main()
