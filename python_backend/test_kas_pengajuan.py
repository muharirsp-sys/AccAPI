"""Tujuan: Self-check GET /payments/kas/pengajuan (layar Kas dan Bank, 0080): hanya X-Cron-Secret yang benar; belum ditransfer selalu ikut berapa pun umurnya,
  sudah ditransfer hanya sejak tanggal yang diminta; LPB yang dibayar di muka lewat CBD dan yang belum diajukan tidak ikut; nilai = yang dibayar, bukan nilai faktur.
Caller: `python test_kas_pengajuan.py` via run_checks.py. Dependensi: shared, routers.payments. Main Functions: main. Side Effects: file sementara di direktori temp saja."""
import json
import os
import tempfile

TMP = tempfile.mkdtemp(prefix="kas-pengajuan-")
DB_PATH = os.path.join(TMP, "payments.json")
os.environ["PAYMENTS_DB_PATH"] = DB_PATH
os.environ["PAYMENTS_FILES_DIR"] = os.path.join(TMP, "files")
os.environ["AUDIT_LOG_PATH"] = os.path.join(TMP, "audit.jsonl")
os.environ["ERROR_LOG_PATH"] = os.path.join(TMP, "error.jsonl")
os.environ["CRON_SECRET"] = "rahasia-uji"

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from routers import payments  # noqa: E402

app = FastAPI()
app.include_router(payments.router)
client = TestClient(app)


def rec(no, status, tanggal, **extra):
    return {"principle": "PT UJI", "tipe_pengajuan": "LPB", "no_lpb": no, "invoice_no": f"INV-{no}", "nilai_invoice": 1000, "nilai_pembayaran": 900, "submitted_at": "2026-12-01 09:00:00",
            "submission_id": "S", "target_payment_date": tanggal, "status_pembayaran": status, **extra}


def main():
    db = {"lpb": {"A": rec("LPB/A", "Belum Transfer", "2026-12-20"), "LAMA": rec("LPB/LAMA", "Belum Transfer", "2026-02-01"),
                  "T": rec("LPB/T", "Sudah Transfer", "2026-12-02", transfer_date="2026-12-03", accurate_purchase_payment_number="110109.1", sppd_no="001/XII/2026"),
                  "TUA": rec("LPB/TUA", "Sudah Transfer", "2026-01-02"), "CBD1": rec("", "Belum Transfer", "2026-12-21", tipe_pengajuan="CBD", nilai_pembayaran=500),
                  "MUKA": rec("LPB/MUKA", "Belum Transfer", "2026-12-20", cbd_submission_id="X"), "BARU": rec("LPB/BARU", "", "", submitted_at=""), "ULANG": rec("LPB/ULANG", "Ajukan Ulang", "2026-12-20")},
          "submissions": {}, "drafts": {}}
    with open(DB_PATH, "w", encoding="utf-8") as f:
        json.dump(db, f)
    url, kunci = "/payments/kas/pengajuan?sejak=2026-11-01", {"X-Cron-Secret": "rahasia-uji"}
    assert client.get(url).status_code == 403 and client.get(url, headers={"X-Cron-Secret": "lain"}).status_code == 403
    assert client.get("/payments/kas/pengajuan", headers=kunci).status_code == 400
    r = client.get(url, headers=kunci)
    assert r.status_code == 200, r.text
    h = {x["id"]: x for x in r.json()["pengajuan"]}
    assert sorted(h) == ["A", "CBD1", "LAMA", "T"], sorted(h)
    assert h["A"] == {"id": "A", "nomor": "LPB/A", "jenis": "LPB", "principal": "PT UJI", "tanggal": "2026-12-20", "nilai": 900.0, "ditransfer": False, "sppd": "", "bayar_nomor": ""}, h["A"]
    assert (h["T"]["tanggal"], h["T"]["ditransfer"], h["T"]["bayar_nomor"], h["T"]["sppd"]) == ("2026-12-03", True, "110109.1", "001/XII/2026")
    assert (h["CBD1"]["jenis"], h["CBD1"]["nomor"], h["CBD1"]["nilai"]) == ("CBD", "INV-", 500.0)
    os.environ["CRON_SECRET"] = ""
    assert client.get(url, headers=kunci).status_code == 503
    print("test_kas_pengajuan OK")


if __name__ == "__main__":
    main()
