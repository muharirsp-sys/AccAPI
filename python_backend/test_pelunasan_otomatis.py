"""Tujuan: Self-check tahap 3 owner 10 Des 2026 — data pengajuan untuk pelunasan otomatis di Accurate lengkap dengan potongan.
Caller: `python test_pelunasan_otomatis.py` via run_checks.py. Dependensi: routers.payments, routers.finance (Accurate DITIRU: tanpa Next).
Main Functions: main; assert (1) cart/submit: potongan kelompok LPB wajib berjenis (klaim / pembelian), jenis tersimpan per rekaman
  berpotongan (yang potongannya 0 tidak), CBD berpotongan tidak wajib; (2) /payments/finance/data: invoiceNo = Faktur Pembelian Accurate
  (No. LPB, bukan No. invoice principal) + invoicePrincipal, potongan, jenisPotongan, catatan per faktur; vendor_accurate = pemasok
  Accurate bila satu-satunya, "" bila campur/kosong; CBD tetap memakai No. invoice.
Side Effects: file sementara di direktori temp saja.
"""
import json
import os
import tempfile

TMP = tempfile.mkdtemp(prefix="pelunasan-otomatis-")
DB_PATH = os.path.join(TMP, "payments.json")
os.environ["PAYMENTS_DB_PATH"] = DB_PATH
os.environ["PAYMENTS_FILES_DIR"] = os.path.join(TMP, "files")
os.environ["AUDIT_LOG_PATH"] = os.path.join(TMP, "audit.jsonl")
os.environ["ERROR_LOG_PATH"] = os.path.join(TMP, "error.jsonl")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import shared  # noqa: E402
from routers import finance, payments  # noqa: E402

payments.baca_status_faktur = lambda **k: {"faktur": [], "pembayaran": {}}  # tanpa Next: tidak ada LPB lunas
for mod in (finance, payments):
    mod.get_current_user = lambda request: "betterauth|admin|adm@x.test"
    mod.user_has_permission = lambda user, module, action: True
    mod.validate_csrf_request = lambda request, token: True
app = FastAPI()
app.include_router(finance.router)
app.include_router(payments.router)
client = TestClient(app)


def lpb(no, nilai, vendor="S-UJI", **extra):
    return {"no_lpb": no, "tipe_pengajuan": "LPB", "principle": "PT UJI", "tgl_setor": "2026-12-01", "invoice_no": f"INV-{no}",
            "tgl_invoice": "2026-12-01", "jt_invoice": "2026-12-30", "nilai_invoice": nilai, "accurate_vendor_no": vendor, **extra}


def write_db(obj):
    with open(DB_PATH, "w", encoding="utf-8") as fh:
        json.dump(obj, fh)


def ajukan(ids, items):
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ids, "target_payment_date": "2026-12-11"})
    assert r.status_code == 200, r.text[:300]
    return client.post("/payments/cart/submit", json={"draft_id": r.json()["draft_id"], "target_payment_date": "2026-12-11", "items": items})


def check_keranjang():
    write_db({"lpb": {"A": lpb("LPB/2612/UJ0001", 600_000), "B": lpb("LPB/2612/UJ0002", 400_000),
                      "C": {"tipe_pengajuan": "CBD", "principle": "PT CBD", "invoice_no": "INV-C", "nilai_invoice": 500_000}}})
    grup = {"group_key": "PT UJI||LPB", "jenis_pembayaran": "TRF", "potongan": 100_000, "keterangan": "Klaim display Nov"}
    r = ajukan(["A", "B"], [grup])
    assert r.status_code == 400 and "Jenis potongan" in r.json()["error"], r.text[:300]
    r = ajukan(["A", "B"], [{**grup, "jenis_potongan": "lainnya"}])
    assert r.status_code == 400, r.text[:300]
    assert not shared.load_payments_db().get("submissions"), "pengajuan tercipta walau ditolak"
    r = ajukan(["A", "B"], [{**grup, "jenis_potongan": "KLAIM"}])
    assert r.status_code == 200, r.text[:300]
    L = shared.load_payments_db()["lpb"]
    # Potongan dialokasikan proporsional (60/40) dan jenisnya ikut tersimpan per rekaman.
    assert (round(L["A"]["potongan"]), L["A"]["jenis_potongan"]) == (60_000, "klaim"), L["A"]
    assert (round(L["B"]["potongan"]), L["B"]["jenis_potongan"]) == (40_000, "klaim"), L["B"]
    # CBD berpotongan: tidak dilunasi otomatis, jenis tidak wajib.
    r = ajukan(["C"], [{"group_key": "PT CBD||CBD", "jenis_pembayaran": "TRF", "potongan": 1000}])
    assert r.status_code == 200, r.text[:300]
    assert shared.load_payments_db()["lpb"]["C"]["jenis_potongan"] == ""


def check_finance_data():
    tgl = "2026-12-11"
    sub = {"status_pembayaran": "Belum Transfer", "submission_id": "S1", "draft_id": "D1", "submitted_at": "2026-12-10 09:00:00",
           "target_payment_date": tgl}
    write_db({"lpb": {
        "A": lpb("LPB/2612/UJ0001", 600_000, potongan=60_000, nilai_pembayaran=540_000, jenis_potongan="klaim", keterangan="Klaim display Nov", **sub),
        "B": lpb("LPB/2612/UJ0002", 400_000, potongan=0.0, nilai_pembayaran=400_000, jenis_potongan="", **sub),
        "X": lpb("LPB/2612/UJ0003", 100_000, vendor="S-LAIN", principle="PT CAMPUR", potongan=0.0, nilai_pembayaran=100_000,
                 **{**sub, "draft_id": "D2"}),
        "Y": lpb("LPB/2612/UJ0004", 100_000, vendor="S-UJI", principle="PT CAMPUR", potongan=0.0, nilai_pembayaran=100_000,
                 **{**sub, "draft_id": "D2"}),
        "C": {"tipe_pengajuan": "CBD", "principle": "PT CBD", "invoice_no": "INV-C", "nilai_invoice": 500_000, "nilai_pembayaran": 500_000, **sub},
    }})
    r = client.get("/payments/finance/data", params={"date": tgl})
    assert r.status_code == 200, r.text[:300]
    rows = {(x["principle"], x["draft_id"]): x for x in r.json()["data"]}
    uji = rows[("PT UJI", "D1")]
    assert uji["vendor_accurate"] == "S-UJI"
    det = {d["record_id"]: d for d in uji["detail_invoices"]}
    assert det["A"]["invoiceNo"] == "LPB/2612/UJ0001" and det["A"]["invoicePrincipal"] == "INV-LPB/2612/UJ0001", det["A"]
    assert (det["A"]["paymentAmount"], det["A"]["potongan"], det["A"]["jenisPotongan"], det["A"]["catatan"]) == (540_000, 60_000, "klaim", "Klaim display Nov")
    assert (det["B"]["potongan"], det["B"]["jenisPotongan"]) == (0.0, "")
    assert rows[("PT CAMPUR", "D2")]["vendor_accurate"] == "", "pemasok campur tidak boleh ditebak"
    cbd = rows[("PT CBD", "D1")]
    assert cbd["detail_invoices"][0]["invoiceNo"] == "INV-C" and cbd["vendor_accurate"] == ""


def main():
    check_keranjang()
    check_finance_data()
    print("OK test_pelunasan_otomatis")


if __name__ == "__main__":
    main()
