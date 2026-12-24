"""Tujuan: Self-check pengetatan S6-0e butir 7 di jalur Pembayaran — cart-info tidak membocorkan PATH/daftar draf
  (pesan generik + log server), tanggal bayar bawaan keranjang = besok WITA (bukan besok jam server UTC). Sejak 25 Des 2026 juga:
  rekaman yang berubah/dihapus selama Accurate dicek -> Ajukan 409 tanpa menulis; rekaman yang dipilih dua kali dihitung sekali.
Caller: `python test_payments_hardening.py` via run_checks.py. Dependensi: routers.payments, shared.
Main Functions: main_check, check_berubah_saat_ajukan, check_rekaman_kembar.
Side Effects: file sementara di direktori temp saja.
"""
import json
import os
import tempfile

TMP = tempfile.mkdtemp(prefix="payments-hardening-")
DB_PATH = os.path.join(TMP, "payments.json")
os.environ["PAYMENTS_DB_PATH"] = DB_PATH
os.environ["PAYMENTS_FILES_DIR"] = os.path.join(TMP, "files")
os.environ["AUDIT_LOG_PATH"] = os.path.join(TMP, "audit.jsonl")
os.environ["ERROR_LOG_PATH"] = os.path.join(TMP, "error.jsonl")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import shared  # noqa: E402
from routers import payments  # noqa: E402

payments.get_current_user = lambda request: "betterauth|admin|adm@x.test"
payments.user_has_permission = lambda user, module, action: True
payments.validate_csrf_request = lambda request, token: True
payments.baca_status_faktur = lambda **k: {"faktur": [], "pembayaran": {}}  # tanpa Next: tidak ada LPB lunas
payments.is_admin_user = lambda user: True
app = FastAPI()
app.include_router(payments.router)
client = TestClient(app)


def main_check():
    rec = {"record_id": "A", "tipe_pengajuan": "LPB", "no_lpb": "A", "tgl_setor": "2026-09-02", "principle": "PT ABC", "invoice_no": "INV-A",
           "tgl_invoice": "2026-10-01", "jt_invoice": "2026-10-30", "nilai_invoice": 1000.0, "status_pembayaran": ""}
    with open(DB_PATH, "w", encoding="utf-8") as f:
        json.dump({"lpb": {"A": rec}, "drafts": {"rahasia1": {"id": "rahasia1", "created_by": "lain", "items": []}}}, f)

    # cart-info: admin dulu menerima "PATH=<lokasi payments.json>. Drafts: <id draf orang lain>".
    r = client.get("/payments/cart-info?draft=tidak-ada")
    assert r.status_code == 404, r.text[:200]
    assert r.json() == {"ok": False, "error": "Keranjang tidak ditemukan."}, f"cart-info membocorkan detail server: {r.text[:200]}"
    assert DB_PATH not in r.text and "rahasia1" not in r.text

    # Tanggal bayar bawaan = besok menurut WITA (23:30 WITA 5 Mar = 15:30 UTC: jam server UTC masih 5 Mar).
    payments.wita_now = lambda: shared.pd.Timestamp("2027-03-05 23:30:00")
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["A"]})
    assert r.status_code == 200, r.text[:200]
    draft = shared.load_payments_db()["drafts"][r.json()["draft_id"]]
    assert draft["target_payment_date"] == "2027-03-06", draft["target_payment_date"]
    draft_id = r.json()["draft_id"]
    db = shared.load_payments_db()
    db["drafts"][draft_id]["target_payment_date"] = ""
    shared.save_payments_db(db)
    r = client.get(f"/payments/cart-info?draft={draft_id}")
    assert r.status_code == 200 and r.json()["target_payment_date"] == "2027-03-06", r.text[:200]


def _rec(no, nilai):
    return {"record_id": no, "tipe_pengajuan": "LPB", "no_lpb": no, "tgl_setor": "2026-12-10", "principle": "PT ABC", "invoice_no": f"INV-{no}",
            "tgl_invoice": "2026-12-10", "jt_invoice": "2026-12-30", "nilai_invoice": nilai, "status_pembayaran": ""}


def _isi(lpb):
    with open(DB_PATH, "w", encoding="utf-8") as f:
        json.dump({"lpb": lpb}, f)
    shared.save_payments_db({**shared.load_payments_db(), "lpb": lpb, "drafts": {}, "submissions": {}})


def _ajukan(draft):
    return client.post("/payments/cart/submit", json={"draft_id": draft, "target_payment_date": "2026-12-26",
                                                      "items": [{"group_key": "PT ABC||LPB", "jenis_pembayaran": "TRF"}]})


def check_berubah_saat_ajukan():
    """Accurate dibaca di luar kunci: nilai/nomor invoice yang diubah atau rekaman yang dihapus selama itu dulu tetap diajukan dengan isi lama."""
    asli = payments._cek_lunas_langsung

    def ubah(db):
        db["lpb"]["A"]["nilai_invoice"] = 1500.0

    def ganti_invoice(db):
        db["lpb"]["A"]["invoice_no"] = "INV-BARU"

    def hapus(db):
        del db["lpb"]["A"]

    def catatan(db):
        db["lpb"]["A"]["accurate_sisa"] = 1000.0  # sinkron status Accurate: bukan perubahan isi pengajuan

    for aksi, kode in ((ubah, 409), (ganti_invoice, 409), (hapus, 409), (catatan, 200)):
        _isi({"A": _rec("A", 1000.0), "B": _rec("B", 500.0)})
        draft = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["A", "B"]}).json()["draft_id"]

        async def sambil_diubah(selected, nama):
            db = shared.load_payments_db()
            aksi(db)
            shared.save_payments_db(db)

        payments._cek_lunas_langsung = sambil_diubah
        try:
            r = _ajukan(draft)
        finally:
            payments._cek_lunas_langsung = asli
        assert r.status_code == kode, (aksi.__name__, r.status_code, r.text[:200])
        db = shared.load_payments_db()
        if kode == 200:
            continue
        assert r.json()["kode"] == "REKAMAN_BERUBAH" and "A" in r.json()["error"], r.text[:200]
        assert db["submissions"] == {} and draft in db["drafts"], aksi.__name__
        assert not any(x.get("submission_id") for x in db["lpb"].values()), aksi.__name__
        # Keranjang yang dimuat ulang menampilkan nilai sekarang, dan Ajukan berikutnya memakai nilai itu.
        if aksi is ubah:
            info = client.get(f"/payments/cart-info?draft={draft}").json()["items"][0]
            assert info["total"] == 2000.0 and info["nilai_pembayaran"] == 2000.0, info
            assert _ajukan(draft).status_code == 200
            assert shared.load_payments_db()["lpb"]["A"]["nilai_pembayaran"] == 1500.0


def check_rekaman_kembar():
    _isi({"A": _rec("A", 1000.0)})
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["A", "A"]})
    assert r.status_code == 200, r.text[:200]
    d = shared.load_payments_db()["drafts"][r.json()["draft_id"]]
    assert d["record_ids"] == ["A"] and d["items"][0]["total"] == 1000.0, d
    # Draf lama yang terlanjur menyimpan rekaman kembar.
    db = shared.load_payments_db()
    db["drafts"][d["id"]].update(record_ids=["A", "A"])
    db["drafts"][d["id"]]["items"][0]["total"] = 2000.0
    shared.save_payments_db(db)
    assert client.get(f"/payments/cart-info?draft={d['id']}").json()["items"][0]["total"] == 1000.0
    r = _ajukan(d["id"])
    assert r.status_code == 200, r.text[:200]
    sub = shared.load_payments_db()["submissions"][r.json()["submission_id"]]
    assert sub["record_ids"] == ["A"] and sub["cart_items"]["PT ABC||LPB"]["total_invoice"] == 1000.0, sub


if __name__ == "__main__":
    main_check()
    check_berubah_saat_ajukan()
    check_rekaman_kembar()
    print("OK test_payments_hardening")
