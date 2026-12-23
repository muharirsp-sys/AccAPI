"""Tujuan: Kunci promo order: hanya publikasi yang disetujui yang dihitung; Next diam = order ditahan, bukan diloloskan.
Caller: run_checks.py. Dependensi: routers/orders, promo_disetujui. Main Functions: main. Side Effects: tidak ada (HTTP dipalsukan).
"""
import os
import types

os.environ["CRON_SECRET"] = "uji"
import requests  # noqa: E402

import promo_disetujui  # noqa: E402
from routers import orders  # noqa: E402


def jawab(status, isi):
    promo_disetujui._CACHE.clear()
    requests.get = lambda url, headers, timeout: types.SimpleNamespace(status_code=status, json=lambda: isi)


def kode(f):
    try:
        f()
    except (orders.Ditolak, orders.TidakPasti) as error:
        return error.kode
    return None


def main():
    program = [types.SimpleNamespace(id=x) for x in ("aaaaaaaa:p1", "aaaaaaaa:p2", "bbbbbbbb:p1")]
    sumber = [{"draft_id": "aaaaaaaa-1", "revision": 1}, {"draft_id": "bbbbbbbb-2", "revision": 1}]
    orders.published_rules = lambda: (program, sumber)

    def masa(draft, nama, mulai, akhir):
        return {"draft": draft, "program": nama, "mulai": mulai, "akhir": akhir}

    # p2 terbit tetapi tidak ikut disetujui; b dihentikan 9 Des lalu dilanjutkan 15 Des.
    jawab(200, {"ok": True, "program": [masa("aaaaaaaa-1", "p1", "2026-12-01", "2026-12-31"), masa("bbbbbbbb-2", "p1", "2026-12-01", "2026-12-09"),
                                       masa("bbbbbbbb-2", "p1", "2026-12-15", "2026-12-31")]})
    assert orders.aturan_dipakai("2026-12-09") == ([program[0], program[2]], sumber)
    assert orders.aturan_dipakai("2026-12-10") == ([program[0]], [sumber[0]])
    assert orders.aturan_dipakai("2026-12-15") == ([program[0], program[2]], sumber)
    assert orders.aturan_dipakai("2027-01-01") == ([], []), "di luar masa = tanpa promo, bukan order ditolak"
    jawab(200, {"ok": True, "program": []})
    assert kode(orders.aturan_dipakai) == "ATURAN_BELUM_DISETUJUI"
    jawab(500, {})
    assert kode(orders.aturan_dipakai) == "LAYANAN_TIDAK_PASTI"
    jawab(200, {"ok": True})
    assert kode(orders.aturan_dipakai) == "LAYANAN_TIDAK_PASTI"
    jawab(401, {})
    assert kode(orders.aturan_dipakai) == "KONFIGURASI_SERVER"
    # Belum ada yang terbit: Next tidak perlu ditanya, sebabnya tetap "belum terbit".
    orders.published_rules = lambda: ([], [])
    assert kode(orders.aturan_dipakai) == "ATURAN_BELUM_TERBIT"
    print("promo disetujui OK")


if __name__ == "__main__":
    main()
