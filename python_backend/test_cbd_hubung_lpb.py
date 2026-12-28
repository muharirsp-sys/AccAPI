"""Tujuan: Self-check owner 16 Des 2026 — CBD (bayar di muka) dihubungkan ke LPB yang datang kemudian.
Caller: `python test_cbd_hubung_lpb.py` via run_checks.py. Dependensi: shared, routers.payments, routers.finance (Accurate DITIRU: tanpa Next).
Main Functions: main; assert (1) LPB bertanda CBD di Accurate tidak bisa masuk keranjang maupun diajukan (409 LPB_BERTANDA_CBD);
  (2) /payments/cbd/hubungan & hubungkan: calon = principal/pemasok sama yang belum lunas dan bebas, izin finance.update ATAU
  payments.update, satu CBD ke banyak LPB, satu LPB satu CBD, daftar basi ditolak, dilepas = terbuka lagi, terposting/tidak pasti =
  terkunci; (3) LPB terhubung terkunci di Pembayaran (keranjang, ubah, hapus); (4) /payments/finance/data: faktur CBD = LPB terhubung,
  performa terpisah, pengingat lintas tanggal, LPB bertanda CBD yang terlanjur diajukan ikut diperingatkan; (5) CBD yang sudah ditransfer / masih terhubung tidak bisa diajukan ulang; (6) potongan CBD
  diisi Finance tanpa mengubah nilai bayar; (7) sinkron menutup CBD hanya bila semua LPB-nya lunas dan nilainya sudah cukup.
Side Effects: file sementara di direktori temp saja.
"""
import json
import os
import tempfile

TMP = tempfile.mkdtemp(prefix="cbd-lpb-")
DB_PATH = os.path.join(TMP, "payments.json")
os.environ["PAYMENTS_DB_PATH"] = DB_PATH
os.environ["PAYMENTS_FILES_DIR"] = os.path.join(TMP, "files")
os.environ["AUDIT_LOG_PATH"] = os.path.join(TMP, "audit.jsonl")
os.environ["ERROR_LOG_PATH"] = os.path.join(TMP, "error.jsonl")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import shared  # noqa: E402
from routers import finance, payments  # noqa: E402

IZIN = {"*"}
TANDA = {}  # nomor -> tanda CBD yang "dibaca langsung" dari Accurate
payments.baca_status_faktur = lambda **k: {"faktur": [{"number": n, "status": "belum_lunas", "cbd": TANDA.get(n, "")} for n in k.get("nomor") or []], "pembayaran": {}}
for mod in (finance, payments):
    mod.get_current_user = lambda request: "betterauth|admin|adm@x.test"
    mod.user_has_permission = lambda user, module, action: "*" in IZIN or f"{module}.{action}" in IZIN
    mod.validate_csrf_request = lambda request, token: True
app = FastAPI()
app.include_router(finance.router)
app.include_router(payments.router)
client = TestClient(app)
CBD = {"submission_id": "S1", "principle": "PT UJI"}


def lpb(no, nilai, **extra):
    return {"no_lpb": no, "tipe_pengajuan": "LPB", "principle": "PT UJI", "tgl_setor": "2026-12-10", "tgl_win": "2026-12-10", "invoice_no": f"INV-{no}",
            "tgl_invoice": "2026-12-10", "jt_invoice": "2026-12-30", "nilai_invoice": nilai, "accurate_vendor_no": "S-UJI",
            "accurate_status": "belum_lunas", "accurate_total": nilai, "accurate_sisa": nilai, **extra}


def cbd(inv, nilai, sid="S1", **extra):
    return {"tipe_pengajuan": "CBD", "principle": "PT UJI", "no_lpb": "", "invoice_no": inv, "nilai_invoice": nilai, "nilai_pembayaran": nilai, "potongan": 0.0,
            "submission_id": sid, "draft_id": f"D-{sid}", "submitted_at": "2026-12-01 08:00:00", "target_payment_date": "2026-12-02",
            "status_pembayaran": "Belum Transfer", **extra}


def dasar():
    return {"lpb": {
        "C1": cbd("PERFORMA 1", 600_000), "C2": cbd("PERFORMA 2", 400_000), "C9": cbd("PERFORMA 9", 50_000, sid="S9"),
        "A": lpb("A", 700_000, accurate_cbd="CBD TGL 2/12/26"), "B": lpb("B", 300_000), "Z": lpb("Z", 10_000, principle="PT UJI CABANG"),
        "LAIN": lpb("LAIN", 5_000, principle="PT LAIN", accurate_vendor_no="S-LAIN"), "LUNAS": lpb("LUNAS", 9_000, accurate_status="lunas"),
        "AJU": lpb("AJU", 8_000, submission_id="SX", status_pembayaran="Belum Transfer"),
    }}


def tulis(db):
    with open(DB_PATH, "w", encoding="utf-8") as fh:
        json.dump(db, fh)


def ledger():
    return shared.load_payments_db()["lpb"]


def hubungkan(ids, sebelum=(), **grup):
    return client.post("/payments/cbd/hubungkan", json={**CBD, **grup, "record_ids": list(ids), "sebelum": list(sebelum)})


def hubungan():
    r = client.get("/payments/cbd/hubungan", params=CBD)
    assert r.status_code == 200, r.text[:300]
    return r.json()


def status(tipe="CBD", **item):
    return client.post("/payments/finance/update", json={"items": [{"principle": "PT UJI", "tipe_pengajuan": tipe, "submission_id": "S1", "draft_id": "D-S1", "date": "2026-12-02", **item}]})


def check_bertanda_ditolak():
    tulis(dasar())
    TANDA["A"] = "CBD TGL 2/12/26"
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["A", "B"]})
    assert r.status_code == 409 and r.json()["kode"] == "LPB_BERTANDA_CBD" and "A (CBD TGL 2/12/26)" in r.json()["error"], r.text[:300]
    TANDA.clear()
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["A"]})
    assert r.status_code == 200, r.text[:300]
    TANDA["A"] = "CBD TGL 2/12/26"  # baru ditandai setelah keranjang dibuat
    r = client.post("/payments/cart/submit", json={"draft_id": r.json()["draft_id"], "items": [{"group_key": "PT UJI||LPB", "jenis_pembayaran": "TRF"}]})
    assert r.status_code == 409 and r.json()["kode"] == "LPB_BERTANDA_CBD" and not ledger()["A"].get("submission_id"), r.text[:300]
    TANDA.clear()


def check_hubungkan():
    tulis(dasar())
    d = hubungan()
    assert [x["record_id"] for x in d["calon"]] == ["A", "B", "Z"], d["calon"]  # bertanda CBD dulu; pemasok sama ikut; lunas/diajukan/pemasok lain tidak
    assert (d["cbd"]["dibayar"], d["cbd"]["performa"], d["terhubung"]) == (1_000_000, ["PERFORMA 1", "PERFORMA 2"], []), d["cbd"]
    for izin, kode in (({"payments.view", "finance.view"}, 403), ({"finance.update"}, 200), ({"payments.update"}, 200)):
        tulis(dasar())
        IZIN.clear()
        IZIN.update(izin)
        r = hubungkan(["A", "B"])
        IZIN.clear()
        IZIN.add("*")
        assert r.status_code == kode, (izin, r.text[:200])
    L = ledger()
    assert all(L[k]["cbd_submission_id"] == "S1" and L[k]["cbd_draft_id"] == "D-S1" and L[k]["cbd_by"] for k in "AB"), L["A"]
    assert hubungkan(["A"], []).status_code == 409, "daftar basi menimpa hubungan orang lain"
    for salah in ("LUNAS", "AJU", "LAIN", "TIDAKADA"):
        assert hubungkan(["A", "B", salah], ["A", "B"]).status_code == 409, salah
    r = hubungkan(["B"], [], submission_id="S9")
    assert r.status_code == 409 and "CBD lain" in r.json()["error"], r.text[:300]
    assert hubungkan(["A"], [], submission_id="TIDAKADA").status_code == 404
    # Terkunci di Pembayaran selama terhubung.
    assert "lewat CBD D-S1" in shared.payment_lock_reason(ledger()["B"])
    assert client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["B"]}).status_code == 409
    assert client.post("/payments/update", json={"items": [{"record_id": "B", "nilai_invoice": "1"}]}).status_code == 409
    assert client.post("/payments/delete", json={"record_ids": ["B"]}).status_code == 409
    # Dilepas = terbuka lagi, yang lain tetap.
    r = hubungkan(["A"], ["A", "B"])
    assert r.status_code == 200 and r.json()["dilepas"] == 1, r.text[:300]
    L = ledger()
    assert not any(k.startswith("cbd_") for k in L["B"]) and not shared.payment_lock_reason(L["B"]) and L["A"]["cbd_submission_id"] == "S1", L["B"]
    for st in ("posted", "unknown"):
        db = {"lpb": ledger()}
        db["lpb"]["C1"].update(accurate_post_status=st, status_pembayaran="Sudah Transfer")
        tulis(db)
        assert hubungkan([], ["A"]).status_code == 409 and ledger()["A"]["cbd_submission_id"] == "S1", st
        assert hubungan()["cbd"]["terkunci"], st


def check_pemasok_campur():
    db = dasar()
    db["lpb"]["Z2"] = lpb("Z2", 1_000, accurate_vendor_no="S-LAIN2")
    tulis(db)
    r = hubungkan(["A", "Z2"])
    assert r.status_code == 400 and "pemasok" in r.json()["error"], r.text[:300]


def check_finance_data():
    tulis(dasar())
    ambil = lambda: client.get("/payments/finance/data", params={"date": "2026-12-02"}).json()  # noqa: E731
    baris = lambda d: next(x for x in d["data"] if x["submission_id"] == "S1")  # noqa: E731
    d = ambil()
    assert baris(d)["lpb_terhubung"] == 0 and [x["invoiceNo"] for x in baris(d)["detail_invoices"]] == ["PERFORMA 1", "PERFORMA 2"], baris(d)
    assert [x["no_lpb"] for x in d["lpb_cbd_lepas"]] == ["A"] and {x["submission_id"] for x in d["cbd_terbuka"]} == {"S1", "S9"}, d["cbd_terbuka"]
    assert hubungkan(["A", "B"]).status_code == 200
    d = ambil()
    b = baris(d)
    assert [(x["invoiceNo"], x["paymentAmount"]) for x in b["detail_invoices"]] == [("A", 700_000), ("B", 300_000)], b["detail_invoices"]
    assert (b["total_nilai"], b["vendor_accurate"], b["lpb_terhubung"], [p["nomor"] for p in b["performa"]]) == (1_000_000, "S-UJI", 2, ["PERFORMA 1", "PERFORMA 2"]), b
    # LPB yang dulu dikembalikan Finance lalu dihubungkan: tidak tampil lagi sebagai pengajuan sendiri (bisa diposting dua kali).
    db = {"lpb": ledger()}
    db["lpb"]["B"].update(submission_id="SB", submitted_at="2026-12-01 08:00:00", target_payment_date="2026-12-02", status_pembayaran="Ajukan Ulang")
    tulis(db)
    assert not [x for x in ambil()["data"] if x["tipe_pengajuan"] == "LPB"], "LPB terhubung masih tampil sendiri di Finance"
    assert d["lpb_cbd_lepas"] == [] and next(x for x in d["cbd_terbuka"] if x["submission_id"] == "S1") == {
        "submission_id": "S1", "draft_label": "D-S1", "principle": "PT UJI", "date": "2026-12-02", "total": 1_000_000, "lpb": 2}, d["cbd_terbuka"]


def check_terlanjur_diajukan():
    """LPB diajukan biasa lebih dulu, baru ditandai CBD di Accurate (sinkron): tetap diperingatkan, barisnya membawa tanda yang membuat
    layar dan server posting menolaknya, dan jalan keluarnya = dikembalikan Finance lalu dihubungkan."""
    db = dasar()
    db["lpb"]["A"].update(submission_id="SA", draft_id="D-SA", submitted_at="2026-12-01 08:00:00", target_payment_date="2026-12-02", status_pembayaran="Belum Transfer")
    db["lpb"]["LUNAS"]["accurate_cbd"] = "CBD TGL 1/12/26"
    tulis(db)
    d = client.get("/payments/finance/data", params={"date": "2026-12-02"}).json()
    assert [(x["no_lpb"], x["diajukan"]) for x in d["lpb_cbd_lepas"]] == [("A", True)], d["lpb_cbd_lepas"]
    baris = next(x for x in d["data"] if x["tipe_pengajuan"] == "LPB")
    assert baris["detail_invoices"][0]["cbd"] == "CBD TGL 2/12/26", baris
    assert hubungkan(["A"]).status_code == 409, "LPB yang masih di antrean bayar Finance ikut dihubungkan"
    assert client.post("/payments/finance/update", json={"items": [{"principle": "PT UJI", "tipe_pengajuan": "LPB", "submission_id": "SA", "date": "2026-12-02", "status_pembayaran": "Ajukan Ulang"}]}).status_code == 200
    assert hubungkan(["A"]).status_code == 200 and not shared.lpb_cbd_lepas(shared.load_payments_db())


def check_tidak_diajukan_ulang():
    tulis(dasar())
    assert hubungkan(["A"]).status_code == 200
    r = status(status_pembayaran="Ajukan Ulang")
    assert r.status_code == 409 and "lepas hubungannya" in r.json()["error"], r.text[:300]
    assert hubungkan([], ["A"]).status_code == 200
    db = {"lpb": ledger(), "proofs": {"P1": {"proof_id": "P1"}}}
    tulis(db)
    r = status(status_pembayaran="Sudah Transfer", transfer_date="2026-12-02", proof_id="P1")  # tombol "Tandai sudah ditransfer"
    assert r.status_code == 200 and ledger()["C1"]["accurate_post_status"] == "skipped" and ledger()["C2"]["transfer_date"] == "2026-12-02", r.text[:300]
    r = status(status_pembayaran="Ajukan Ulang")
    assert r.status_code == 409 and "Belum transfer dulu" in r.json()["error"], r.text[:300]
    assert status(status_pembayaran="Belum Transfer").status_code == 200 and status(status_pembayaran="Ajukan Ulang").status_code == 200
    assert client.get("/payments/cbd/hubungan", params=CBD).status_code == 404, "CBD yang dikembalikan masih bisa dihubungkan"


def check_potongan_cbd():
    tulis(dasar())
    rinci = lambda isi, **k: client.post("/payments/finance/rinci-potongan", json={**CBD, "draft_id": "D-S1", "tipe_pengajuan": "CBD", "potongan_rinci": isi, **k})  # noqa: E731
    assert rinci({"klaim": 30_000, "pembelian": 5_000}).status_code == 200
    L = ledger()
    assert (L["C1"]["potongan"], L["C1"]["potongan_rinci"], L["C2"]["potongan"], L["C2"]["potongan_rinci"]) == (35_000, {"klaim": 30_000, "pembelian": 5_000}, 0, {}), L["C1"]
    assert (L["C1"]["nilai_pembayaran"], L["C2"]["nilai_pembayaran"]) == (600_000, 400_000), "nilai bayar CBD berubah"
    b = next(x for x in client.get("/payments/finance/data", params={"date": "2026-12-02"}).json()["data"] if x["submission_id"] == "S1")
    assert (b["potongan_rinci"], b["total_potongan"], b["total_nilai"]) == ({"klaim": 30_000, "pembelian": 5_000}, 35_000, 1_000_000), b
    for salah in ({"klaim": -1, "pembelian": 1}, {"lain": 5}, {"klaim": "abc"}):
        assert rinci(salah).status_code == 400, salah
    assert rinci({"klaim": 0, "pembelian": 0}).status_code == 200 and ledger()["C1"]["potongan"] == 0
    # Tanpa tipe = LPB seperti semula: CBD tidak tersentuh jalur lama.
    assert client.post("/payments/finance/rinci-potongan", json={**CBD, "draft_id": "D-S1", "potongan_rinci": {"klaim": 1}}).status_code == 404


def check_sinkron_menutup():
    tulis(dasar())
    assert hubungkan(["A", "B"]).status_code == 200
    f = lambda no, st: {"number": no, "status": st, "total": {"A": 700_000, "B": 300_000}[no], "sisa": 0, "lunasTanggal": "2026-12-12", "vendorNo": "S-UJI"}  # noqa: E731
    bayar = {"A": {"nomor": "PP/1", "id": "9", "tanggal": "2026-12-12"}}
    db = {"lpb": ledger()}
    faktur = [f("A", "lunas"), f("B", "belum_lunas")]
    assert shared.terapkan_status_faktur(db, faktur, "w", tutup=True, pembayaran=bayar)["ditutup"] == [] and db["lpb"]["C1"]["status_pembayaran"] == "Belum Transfer"
    faktur = [f("A", "lunas"), f("B", "lunas")]
    assert shared.calon_nomor_pembayaran(db, faktur) == ["A"]
    lap = shared.terapkan_status_faktur(db, faktur, "w", tutup=True, pembayaran=bayar)
    for k in ("C1", "C2"):
        c = db["lpb"][k]
        assert (c["status_pembayaran"], c["accurate_post_status"], c["accurate_post_source"], c["accurate_purchase_payment_number"], c["transfer_date"]) == (
            "Sudah Transfer", "posted", "lunas_di_accurate", "PP/1", "2026-12-12"), c
    assert {x["record_id"] for x in lap["ditutup"]} == {"C1", "C2"} and not db["lpb"]["A"].get("status_pembayaran"), lap
    # Baru satu LPB terhubung dan nilainya belum menutup transfer: CBD tetap menunggu LPB berikutnya.
    tulis(dasar())
    assert hubungkan(["A"]).status_code == 200
    db = {"lpb": ledger()}
    shared.terapkan_status_faktur(db, [f("A", "lunas")], "w", tutup=True, pembayaran=bayar)
    assert db["lpb"]["C1"]["status_pembayaran"] == "Belum Transfer", "CBD ditutup padahal LPB lain belum datang"


def main():
    for check in (check_bertanda_ditolak, check_hubungkan, check_pemasok_campur, check_finance_data, check_terlanjur_diajukan, check_tidak_diajukan_ulang, check_potongan_cbd, check_sinkron_menutup):
        check()
        print("ok", check.__name__)


if __name__ == "__main__":
    main()
