"""Tujuan: uji bagian potongan order yang ditanggung principal (owner Q301). Caller: `npm run test:python`. Dependensi: summary_rules. Main Functions: main. Side Effects: tidak ada."""
from decimal import Decimal

from summary_rules import Program, _porsi_principal, calculate, dukungan_principal


def program(id_, codes, tier, **lain):
    return Program(**{**dict(id=id_, name=id_, principal="CONTOH", channel="GT", start="2026-12-01", end="2026-12-31", codes=codes, threshold="quantity",
                              unit="KRT", mix=True, tiers=[tier], stacking=True, priority=1, source_page=1, source_quote="contoh"), **lain})


def main():
    baris = [dict(code="A", unit="KRT", quantity="10", price="100000"), dict(code="B", unit="KRT", quantity="1", price="50000")]

    def hitung(*programs):
        hasil = calculate(list(programs), baris, "2026-12-10", "GT")
        return dukungan_principal([p.model_dump(mode="json") for p in programs], hasil), hasil
    # 8% principal lalu 1,5% distributor: 80.000 dan 13.800 dari 1.000.000.
    d, hasil = hitung(program("P1", ["A"], dict(minimum="1", percentages=["8", "1.5"], beban=["P", "D"])))
    assert d == {"A|KRT": "80000.00"}, d
    assert hasil["lines"][0]["net"] == "906200.00" and "dukungan" not in hasil, hasil
    # Beban kosong dan potongan rupiah = seluruhnya principal; seluruhnya distributor = tidak ada bantuan.
    assert hitung(program("P1", ["A"], dict(minimum="1", percentages=["5"])))[0] == {"A|KRT": "50000.00"}
    assert hitung(program("P1", ["A"], dict(minimum="1", rupiah="20000")))[0] == {"A|KRT": "20000.00"}
    assert hitung(program("P1", ["A"], dict(minimum="1", percentages=["5"], beban=["D"])))[0] == {}
    # Dua program di baris yang sama: jumlah potongannya tetap tepat dan tidak pernah melebihi potongan barisnya.
    d, hasil = hitung(program("P1", ["A"], dict(minimum="1", percentages=["10"])), program("P2", ["A", "B"], dict(minimum="1", percentages=["10"], beban=["D"]), priority=2))
    assert d == {"A|KRT": "100000.00"}, d
    # Yang memuat kodenya belum tentu memotongnya: B hanya kena P2, A hanya kena P1 karena keduanya tidak bisa digabung.
    distributor, lepas = dict(minimum="1", percentages=["10"], beban=["D"]), dict(minimum="1", percentages=["10"])
    d, _ = hitung(program("P1", ["A"], distributor, stacking=False), program("P2", ["A", "B"], lepas, stacking=False, priority=2))
    assert d == {"B|KRT": "5000.00"}, d
    d, _ = hitung(program("P1", ["A"], distributor), program("P2", ["A", "B"], lepas, stacking=False, priority=2))
    assert d == {"B|KRT": "5000.00"}, d
    d, _ = hitung(program("P1", ["A"], lepas, stacking=False), program("P2", ["A", "B"], dict(minimum="1", percentages=["4", "10"], beban=["D", "D"]), priority=2))
    assert d == {"A|KRT": "100000.00"}, d
    # Persen yang sama: P1 memuat A tetapi A tidak sampai batasnya, jadi yang memotong A P2. Yang tidak pasti dihitung dari porsi principal terkecil.
    baris[:] = [dict(code="A", unit="KRT", quantity="1", price="100000"), dict(code="B", unit="KRT", quantity="100", price="100000")]
    d, hasil = hitung(program("P1", ["A", "B"], dict(minimum="10", percentages=["10"], beban=["P"]), mix=False), program("P2", ["A"], distributor, priority=2))
    assert hasil["lines"][0]["net"] == "90000.00" and d == {"B|KRT": "1000000.00"}, (d, hasil)
    baris[:] = [dict(code="A", unit="KRT", quantity="10", price="100000"), dict(code="B", unit="KRT", quantity="1", price="50000")]
    # Banyak program berpersen sama di satu barang tetap selesai seketika, bukan mencoba semua susunannya satu per satu.
    assert _porsi_principal([(True, [(Decimal(5), i % 2 == 0)]) for i in range(60)], [Decimal(5)] * 30) == 0
    # Order sangat besar dengan program per barang tidak menumpuk calon yang sama.
    baris[:] = [dict(code=f"K{i}", unit="KRT", quantity="10", price="100000") for i in range(400)]
    d, _ = hitung(*(program(f"P{n}", [b["code"] for b in baris], dict(minimum="1", percentages=["5"], beban=["P" if n else "D"]), mix=False, priority=n + 1) for n in range(4)))
    assert len(d) == 400 and d["K7|KRT"] == "135493.75", d.get("K7|KRT")
    baris[:] = [dict(code="A", unit="KRT", quantity="10", price="100000"), dict(code="B", unit="KRT", quantity="1", price="50000")]
    # Persen beban distributor dengan potongan rupiah dari principal di tingkat yang sama.
    assert hitung(program("P1", ["A"], dict(minimum="1", percentages=["5"], beban=["D"], rupiah="20000")))[0] == {"A|KRT": "20000.00"}
    # Hasil yang rantainya tidak cocok dengan aturannya tidak dianggap diganti principal.
    p = program("P1", ["A"], lepas)
    hasil = hitung(p)[1]
    hasil["lines"][0]["percents"] = ["7"]
    assert dukungan_principal([p.model_dump(mode="json")], hasil) == {}
    assert dukungan_principal([], {"pending_price": True}) == {}
    print("dukungan principal check: OK")


if __name__ == "__main__":
    main()
