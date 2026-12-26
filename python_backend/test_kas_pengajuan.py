"""Tujuan: Self-check GET /payments/kas/pengajuan (layar Kas dan Bank, 0080): hanya X-Cron-Secret yang benar; belum ditransfer selalu ikut berapa pun umurnya,
  sudah ditransfer hanya sejak tanggal yang diminta, kecuali CBD; LPB yang dibayar di muka (terhubung ke CBD yang masih berlaku, atau bertanda CBD) ditandai `muka` sampai lunas, senilai uang CBD-nya; yang ditutup sinkron lunas
  tanpa nomor pembayaran tetap `dibukukan`; yang belum diajukan tidak ikut; nilai = yang dibayar, bukan nilai faktur.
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
                  "T": rec("LPB/T", "Sudah Transfer", "2026-12-02", transfer_date="2026-12-03", accurate_purchase_payment_number="110109.1", accurate_post_status="posted", sppd_no="001/XII/2026"),
                  "TUA": rec("LPB/TUA", "Sudah Transfer", "2026-01-02"), "CBD1": rec("", "Belum Transfer", "2026-12-21", tipe_pengajuan="CBD", nilai_pembayaran=500),
                  "CBDULANG": rec("", "Ajukan Ulang", "2026-12-21", tipe_pengajuan="CBD", submission_id="U"),
                  "MUKA": rec("LPB/MUKA", "", "", submitted_at="", submission_id="", cbd_submission_id="S", cbd_principle="PT UJI", accurate_status="belum_lunas"),
                  "MUKALUNAS": rec("LPB/MUKALUNAS", "", "", submitted_at="", submission_id="", cbd_submission_id="S", cbd_principle="PT UJI", accurate_status="lunas", accurate_total=100.0),
                  "MUKABATAL": rec("LPB/MUKABATAL", "", "", submitted_at="", submission_id="", cbd_submission_id="U", cbd_principle="PT UJI", accurate_status="belum_lunas"),
                  "TANDA": rec("LPB/TANDA", "Belum Transfer", "2026-12-20", accurate_cbd="CBD TGL 1 DES", accurate_status="belum_lunas"),
                  "TUTUP": rec("LPB/TUTUP", "Sudah Transfer", "2026-12-02", accurate_status="lunas", accurate_post_status="posted", accurate_post_source="lunas_di_accurate"),
                  "TANGAN": rec("LPB/TANGAN", "Sudah Transfer", "2026-12-02", accurate_status="lunas"), "TRF": rec("LPB/TRF", "Sudah Transfer", "2026-12-02", accurate_status="belum_lunas"), "BARU": rec("LPB/BARU", "", "", submitted_at=""), "ULANG": rec("LPB/ULANG", "Ajukan Ulang", "2026-12-20")},
          "submissions": {}, "drafts": {}}
    # CBD lama yang sudah ditransfer: 1.300 menutup LPB 900 yang sudah lunas, lalu 400 dari LPB berikutnya, dan tidak menyisakan apa pun untuk yang ketiga.
    umum = {"submitted_at": "", "submission_id": "", "cbd_submission_id": "V", "cbd_principle": "PT UJI"}
    db["lpb"].update({"CBDTUA": rec("", "Sudah Transfer", "2026-02-01", tipe_pengajuan="CBD", submission_id="V", transfer_date="2026-02-03", nilai_pembayaran=1200, potongan=100, accurate_purchase_payment_number="110109.9", accurate_post_status="posted"),
                      "V1": rec("LPB/V1", "", "", accurate_status="belum_lunas", accurate_total=700.0, accurate_sisa=700.0, **umum), "V2": rec("LPB/V2", "", "", accurate_status="lunas", accurate_total=900.0, **umum),
                      "V3": rec("LPB/V3", "", "", accurate_status="belum_lunas", accurate_total=500.0, accurate_sisa=500.0, **umum)})
    with open(DB_PATH, "w", encoding="utf-8") as f:
        json.dump(db, f)
    url, kunci = "/payments/kas/pengajuan?sejak=2026-11-01", {"X-Cron-Secret": "rahasia-uji"}
    assert client.get(url).status_code == 403 and client.get(url, headers={"X-Cron-Secret": "lain"}).status_code == 403
    assert client.get("/payments/kas/pengajuan", headers=kunci).status_code == 400
    r = client.get(url, headers=kunci)
    assert r.status_code == 200, r.text
    h = {x["id"]: x for x in r.json()["pengajuan"]}
    assert sorted(h) == ["A", "CBD1", "CBDTUA", "LAMA", "MUKA", "T", "TANDA", "TANGAN", "TRF", "TUTUP", "V1"], sorted(h)
    assert sorted(k for k, x in h.items() if x["muka"]) == ["MUKA", "TANDA", "V1"] and h["MUKA"]["nomor"] == "LPB/MUKA"
    assert [(h[k]["nilai"], h[k]["ditransfer"], h[k]["tanggal"]) for k in ("MUKA", "V1")] == [(400.0, False, "2026-12-21"), (400.0, True, "2026-02-03")], "tertutup hanya senilai CBD-nya"
    assert (h["TANDA"]["nilai"], h["TANDA"]["ditransfer"]) == (1000.0, True), "bertanda CBD tanpa CBD asal: tertutup seluruhnya"
    assert (h["CBDTUA"]["tanggal"], h["CBDTUA"]["bayar_nomor"]) == ("2026-02-03", "110109.9"), "tanggal uangnya keluar, bukan tanggal dibukukan"
    assert sorted(k for k, x in h.items() if x["dibukukan"]) == ["CBDTUA", "T", "TANGAN", "TUTUP"], "TRF sudah ditransfer tetapi belum dibukukan"
    assert h["A"] == {"id": "A", "nomor": "LPB/A", "jenis": "LPB", "principal": "PT UJI", "tanggal": "2026-12-20", "nilai": 900.0, "ditransfer": False, "sppd": "", "bayar_nomor": "", "dibukukan": False, "muka": False}, h["A"]
    assert (h["T"]["tanggal"], h["T"]["ditransfer"], h["T"]["bayar_nomor"], h["T"]["sppd"]) == ("2026-12-03", True, "110109.1", "001/XII/2026")
    assert (h["CBD1"]["jenis"], h["CBD1"]["nomor"], h["CBD1"]["nilai"]) == ("CBD", "INV-", 500.0)
    os.environ["CRON_SECRET"] = ""
    assert client.get(url, headers=kunci).status_code == 503
    print("test_kas_pengajuan OK")


if __name__ == "__main__":
    main()
