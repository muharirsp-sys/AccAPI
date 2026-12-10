"""Tujuan: Self-check tahap 1 owner 10 Des 2026 — LPB yang sudah lunas di Accurate tidak bisa diajukan lagi.
Caller: `python test_lpb_lunas_accurate.py` via run_checks.py. Dependensi: shared, routers.payments (baca_status_faktur DITIRU: tanpa Next).
Main Functions: main; assert (1) terapkan_status_faktur: lunas belum diajukan = terkunci (status tetap), lunas yang sudah diajukan
  (Belum Transfer / Ajukan Ulang) = ditutup Sudah Transfer + nomor pembayaran Accurate, terposting tidak disentuh, belum lunas tetap
  bebas, tidak ada di Accurate (sinkron lengkap) = tidak_ada, CBD diabaikan, nomor pembayaran menyusul; (2) POST
  /payments/lpb/status-accurate: pintu penjadwal (X-Cron-Secret) dan pengguna (payments.edit + CSRF); (3) cart/create & cart/submit
  memeriksa LANGSUNG: lunas = 409 LUNAS_DI_ACCURATE, Accurate tak terjawab = 424 tanpa mengubah ledger; (4) baca_status_faktur tanpa
  CRON_SECRET = tidak pasti.
Side Effects: file sementara di direktori temp saja.
"""
import json
import os
import tempfile

TMP = tempfile.mkdtemp(prefix="lpb-lunas-")
DB_PATH = os.path.join(TMP, "payments.json")
os.environ["PAYMENTS_DB_PATH"] = DB_PATH
os.environ["PAYMENTS_FILES_DIR"] = os.path.join(TMP, "files")
os.environ["AUDIT_LOG_PATH"] = os.path.join(TMP, "audit.jsonl")
os.environ["ERROR_LOG_PATH"] = os.path.join(TMP, "error.jsonl")
os.environ.pop("CRON_SECRET", None)

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import shared  # noqa: E402
from routers import payments  # noqa: E402

ALLOW = {"payments.view", "payments.edit", "payments.create", "payments.submit"}
payments.get_current_user = lambda request: "betterauth|admin|adm@x.test"
payments.user_has_permission = lambda user, module, action: f"{module}.{action}" in ALLOW
payments.validate_csrf_request = lambda request, token: True
app = FastAPI()
app.include_router(payments.router)
client = TestClient(app)


def lpb(no, **extra):
    return {"principle": "PT UJI", "tipe_pengajuan": "LPB", "no_lpb": no, "tgl_setor": "2026-09-02", "tgl_invoice": "2026-09-01", "jt_invoice": "2026-09-30",
            "invoice_no": f"INV-{no}", "nilai_invoice": 1000, **extra}


def f(no, status, tgl=""):
    return {"number": no, "id": f"id-{no}", "status": status, "total": 1000, "sisa": 0 if status == "lunas" else 1000,
            "lunasTanggal": tgl, "vendorNo": "S-UJI"}


def write_db(obj):
    with open(DB_PATH, "w", encoding="utf-8") as fh:
        json.dump(obj, fh)


def raw():
    return open(DB_PATH, encoding="utf-8").read()


def check_terapkan():
    db = {"lpb": {
        "A": lpb("A"),
        "B": lpb("B", status_pembayaran="Belum Transfer", submission_id="S1"),
        "C": lpb("C", status_pembayaran="Ajukan Ulang", submission_id="S2"),
        "D": lpb("D", status_pembayaran="Sudah Transfer", submission_id="S3", accurate_post_status="posted", accurate_purchase_payment_number="PP-LAMA"),
        "E": lpb("E"),
        "F": lpb("F"),
        "K": {**lpb("K"), "tipe_pengajuan": "CBD"},
    }}
    faktur = [f("A", "lunas", "2026-02-23"), f("B", "lunas", "2026-03-09"), f("C", "lunas", "2026-04-02"), f("D", "lunas", "2026-01-01"),
              f("E", "belum_lunas"), f("K", "lunas")]
    assert shared.calon_nomor_pembayaran(db, faktur) == ["B", "C"], shared.calon_nomor_pembayaran(db, faktur)
    lap = shared.terapkan_status_faktur(db, faktur, "2026-12-10 09:00:00", lengkap=True,
                                        pembayaran={"B": {"nomor": "110109.2026.03.00001", "tanggal": "2026-03-09", "id": "9"}}, tutup=True)
    a, b, c, d, e, ff, k = (db["lpb"][x] for x in "ABCDEFK")
    assert a["accurate_status"] == "lunas" and a.get("status_pembayaran", "") == "" and "submission_id" not in a
    assert shared.payment_lock_reason(a) == "sudah lunas di Accurate (23/02/2026)", shared.payment_lock_reason(a)
    assert b["status_pembayaran"] == "Sudah Transfer" and b["transfer_date"] == "2026-03-09" and b["accurate_post_status"] == "posted"
    assert b["accurate_purchase_payment_number"] == "110109.2026.03.00001" and b["accurate_post_source"] == "lunas_di_accurate"
    assert shared.payment_lock_reason(b) == "sudah terposting di Accurate (110109.2026.03.00001)"
    assert c["status_pembayaran"] == "Sudah Transfer" and c["accurate_purchase_payment_number"] == "" and c["accurate_post_source"] == "lunas_di_accurate"
    assert d["accurate_purchase_payment_number"] == "PP-LAMA" and "accurate_post_source" not in d, "rekaman terposting ikut diubah"
    assert e["accurate_status"] == "belum_lunas" and shared.payment_lock_reason(e) == ""
    assert ff["accurate_status"] == "tidak_ada" and shared.payment_lock_reason(ff) == ""
    assert "accurate_status" not in k, "CBD tidak punya faktur pembelian"
    assert [x["no_lpb"] for x in lap["ditutup"]] == ["B", "C"] and lap["lunas"] == 4 and lap["tidak_ada"] == 1, lap
    # Nomor pembayaran C menyusul pada sinkron berikut; B tidak ditutup ulang.
    assert shared.calon_nomor_pembayaran(db, faktur) == ["C"]
    lap2 = shared.terapkan_status_faktur(db, faktur, "2026-12-10 09:15:00", lengkap=True,
                                         pembayaran={"C": {"nomor": "110109.2026.04.00004", "tanggal": "2026-04-02", "id": "7"}}, tutup=True)
    assert lap2["ditutup"] == [] and lap2["nomor_terisi"] == 1 and db["lpb"]["C"]["accurate_purchase_payment_number"] == "110109.2026.04.00004"
    # Lunas dibatalkan di Accurate -> kunci lepas lagi (status mengikuti Accurate).
    shared.terapkan_status_faktur(db, [f("A", "belum_lunas")], "2026-12-10 10:00:00")
    assert shared.payment_lock_reason(db["lpb"]["A"]) == ""


def check_endpoint_sinkron():
    write_db({"lpb": {"A": lpb("A"), "B": lpb("B", status_pembayaran="Belum Transfer", submission_id="S1")}})
    panggilan = []

    def tiru(**k):
        panggilan.append(k)
        if k.get("semua"):
            return {"faktur": [f("A", "lunas", "2026-02-23"), f("B", "lunas", "2026-03-09")], "pembayaran": {}}
        return {"faktur": [], "pembayaran": {"B": {"nomor": "110109.2026.03.00001", "tanggal": "2026-03-09", "id": "9"}}}
    payments.baca_status_faktur = tiru
    # Pintu penjadwal: tanpa CRON_SECRET di server = 503; secret salah = 403.
    assert client.post("/payments/lpb/status-accurate", headers={"X-Cron-Secret": "x"}).status_code == 503
    os.environ["CRON_SECRET"] = "rahasia"
    assert client.post("/payments/lpb/status-accurate", headers={"X-Cron-Secret": "salah"}).status_code == 403
    assert panggilan == [], "Accurate dibaca sebelum secret sah"
    r = client.post("/payments/lpb/status-accurate", headers={"X-Cron-Secret": "rahasia"})
    assert r.status_code == 200 and r.json()["ditutup"] == 1 and r.json()["lunas"] == 2, r.text[:300]
    assert panggilan[1] == {"nomor": [], "bayar_untuk": ["B"]}, panggilan
    db = shared.load_payments_db()
    assert db["lpb"]["B"]["accurate_purchase_payment_number"] == "110109.2026.03.00001"
    assert db["lpb_status_accurate"]["by"] == "penjadwal" and db["lpb_status_accurate"]["faktur"] == 2
    assert client.get("/payments/data").json()["status_accurate"]["ditutup"] == 1
    # Pintu pengguna: butuh payments.edit.
    ALLOW.discard("payments.edit")
    assert client.post("/payments/lpb/status-accurate").status_code == 403
    ALLOW.add("payments.edit")
    assert client.post("/payments/lpb/status-accurate").status_code == 200
    # Accurate tak terjawab = 503, ledger tidak berubah.
    before = raw()

    def gagal(**k):
        raise shared.StatusAccurateTidakPasti("Accurate sedang tidak bisa dibaca.")
    payments.baca_status_faktur = gagal
    r = client.post("/payments/lpb/status-accurate")
    assert r.status_code == 424 and "tidak bisa dibaca" in r.json()["error"] and raw() == before


def check_keranjang():
    write_db({"lpb": {"L1": lpb("L1"), "L2": lpb("L2"), "C1": {**lpb("C1"), "tipe_pengajuan": "CBD"}}})
    status = {"L2": "lunas"}

    def tiru(**k):
        return {"faktur": [f(n, status.get(n, "belum_lunas"), "2026-12-01") for n in k.get("nomor", [])], "pembayaran": {}}
    payments.baca_status_faktur = tiru
    before = raw()
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["L1", "L2"], "target_payment_date": "2026-12-11"})
    assert r.status_code == 409 and r.json()["kode"] == "LUNAS_DI_ACCURATE" and r.json()["lunas"] == ["L2"], r.text[:300]
    assert "L2" in r.json()["error"] and "tidak bisa diajukan lagi" in r.json()["error"]
    db = shared.load_payments_db()
    assert db["lpb"]["L2"]["accurate_status"] == "lunas" and not db.get("drafts"), "lunas tidak tercatat / draf tetap dibuat"
    assert db["lpb"]["L1"].get("accurate_status") is None, "pemeriksaan yang lolos tidak menulis ledger"
    assert raw() != before
    # Accurate tak terjawab saat membuat keranjang = 503, tidak ada yang berubah.

    def gagal(**k):
        raise shared.StatusAccurateTidakPasti("Token Accurate habis.")
    payments.baca_status_faktur = gagal
    before = raw()
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["L1"], "target_payment_date": "2026-12-11"})
    assert r.status_code == 424 and r.json()["kode"] == "STATUS_ACCURATE_TIDAK_PASTI" and raw() == before, r.text[:300]
    # CBD tidak ditanyakan ke Accurate.
    payments.baca_status_faktur = lambda **k: (_ for _ in ()).throw(AssertionError("CBD ditanyakan ke Accurate"))
    assert client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["C1"], "target_payment_date": "2026-12-11"}).status_code == 200
    # Keranjang dibuat saat L1 belum lunas; dilunasi di Accurate sebelum Ajukan -> Ajukan ditolak, tidak ada pengajuan.
    payments.baca_status_faktur = tiru
    draft = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["L1"], "target_payment_date": "2026-12-11"}).json()["draft_id"]
    status["L1"] = "lunas"
    r = client.post("/payments/cart/submit", json={"draft_id": draft, "items": [{"group_key": "PT UJI||LPB", "jenis_pembayaran": "TRF", "potongan": 0}]})
    assert r.status_code == 409 and r.json()["lunas"] == ["L1"], r.text[:300]
    db = shared.load_payments_db()
    assert not db.get("submissions") and draft in db["drafts"] and db["lpb"]["L1"].get("submission_id", "") == ""
    assert shared.payment_lock_reason(db["lpb"]["L1"]).startswith("sudah lunas di Accurate")


def check_tanpa_secret():
    os.environ.pop("CRON_SECRET", None)
    try:
        shared.baca_status_faktur(nomor=["X"])
    except shared.StatusAccurateTidakPasti as e:
        assert "CRON_SECRET" in str(e)
    else:
        raise AssertionError("baca_status_faktur tanpa CRON_SECRET tidak gagal")


def main():
    check_terapkan()
    check_endpoint_sinkron()
    check_keranjang()
    check_tanpa_secret()
    print("OK test_lpb_lunas_accurate")


if __name__ == "__main__":
    main()
