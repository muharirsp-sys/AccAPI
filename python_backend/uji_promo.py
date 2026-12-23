"""Tujuan: Pembantu self-check order: publikasi uji dianggap sudah disetujui SM dan Accounting (gerbangnya sendiri diuji test_promo_disetujui).
Caller: test_orders, test_kuota_beli, test_order_duplicate_gate, test_websales_pull. Dependensi: routers/orders. Main Functions: semua_disetujui.
Side Effects: tidak ada.
"""


def semua_disetujui(orders, order_date=None):
    programs, sources = orders.published_rules()
    if not programs:
        raise orders.Ditolak(409, "ATURAN_BELUM_TERBIT", "Belum ada aturan promo terbit; terbitkan Summary sebelum order dihitung")
    return programs, sources
