"""Tujuan: Self-check tahap 2 owner 10 Des 2026 — LPB dibuat dari Faktur Pembelian Accurate, admin mengonfirmasi "sudah disetor".
Caller: `python test_lpb_dari_accurate.py` via run_checks.py. Dependensi: shared, routers.payments (Accurate DITIRU: tanpa Next).
Main Functions: main; assert (1) buat_lpb_dari_accurate: hanya LPB/ belum lunas yang belum ada (lunas, draf, RBL/, nomor yang sudah ada
  dilewati, huruf kecil = sama), principal dari riwayat admin per kode+vendor (Forisa FRMT = MT, MT = GT), lalu per vendor, lalu nama
  vendor Accurate; Tgl/JT/Nilai WIN dari Accurate; Tanggal setor kosong; (2) sinkron membuat rekaman + ringkasan `dibuat`; (3) tanpa
  Tanggal setor: cart/create 400, cart/submit 400 bila dikosongkan setelah keranjang dibuat; /payments/update tgl_setor (format
  ketat, kunci BL-05 tetap); (4) unggahan Excel MELENGKAPI LPB dari Accurate yang belum disetor (Nilai WIN tetap dari Accurate),
  sesudah disetor = duplikat seperti biasa; (5) GET /payments/lpb/rincian-accurate: LPB saja, 424 bila Accurate tak terbaca;
  (6) Tanggal setor dikosongkan selagi Ajukan membaca Accurate = ditolak di kunci tulis; LPB dari Accurate yang dihapus tidak
  dibuat lagi.
Side Effects: file sementara di direktori temp saja.
"""
import io
import json
import os
import tempfile

TMP = tempfile.mkdtemp(prefix="lpb-accurate-")
DB_PATH = os.path.join(TMP, "payments.json")
os.environ["PAYMENTS_DB_PATH"] = DB_PATH
os.environ["PAYMENTS_FILES_DIR"] = os.path.join(TMP, "files")
os.environ["AUDIT_LOG_PATH"] = os.path.join(TMP, "audit.jsonl")
os.environ["ERROR_LOG_PATH"] = os.path.join(TMP, "error.jsonl")
os.environ["CRON_SECRET"] = "rahasia"

import pandas as pd  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import shared  # noqa: E402
from routers import payments  # noqa: E402

payments.get_current_user = lambda request: "betterauth|admin|adm@x.test"
payments.user_has_permission = lambda user, module, action: True
payments.validate_csrf_request = lambda request, token: True
payments.baca_status_faktur = lambda **k: {"faktur": [], "pembayaran": {}}  # pemeriksaan langsung: tidak ada yang lunas
app = FastAPI()
app.include_router(payments.router)
client = TestClient(app)
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def lama(no, principle, vendor, **extra):
    """Rekaman buatan admin yang sudah tersinkron (punya vendor Accurate) = riwayat principal."""
    return {"no_lpb": no, "tipe_pengajuan": "LPB", "principle": principle, "accurate_vendor_no": vendor, "tgl_setor": "2026-11-01",
            "invoice_no": f"INV-{no}", "tgl_invoice": "2026-11-01", "jt_invoice": "2026-11-30", "nilai_invoice": 1000, **extra}


def f(no, status="belum_lunas", vendor="S-FS", nama="PT Forisa Nusapersada", total=1250000.123):
    return {"number": no, "id": f"id-{no}", "status": status, "total": total, "sisa": total if status != "lunas" else 0,
            "tanggal": "2026-12-01", "jatuhTempo": "2026-12-31", "lunasTanggal": "", "vendorNo": vendor, "vendorName": nama}


def write_db(obj):
    with open(DB_PATH, "w", encoding="utf-8") as fh:
        json.dump(obj, fh)


def raw():
    return open(DB_PATH, encoding="utf-8").read()


def check_buat():
    db = {"lpb": {
        "LPB/2611/FRMT00001": lama("LPB/2611/FRMT00001", "PT. FORISA NUSAPERSADA (MT)", "S-FS"),
        "LPB/2611/FRMT00002": lama("LPB/2611/FRMT00002", "PT. FORISA NUSAPERSADA (MT)", "S-FS"),
        "LPB/2611/MT00001": lama("LPB/2611/MT00001", "PT. FORISA NUSAPERSADA (GT)", "S-FS"),
        "LPB/2611/MT00002": lama("LPB/2611/MT00002", "PT. FORISA NUSAPERSADA (GT)", "S-FS"),
        "LPB/2611/MT00003": lama("LPB/2611/MT00003", "PT Forisa salah ketik", "S-FS"),  # minoritas kalah
        "LPB/2611/HZ00001": lama("LPB/2611/HZ00001", "PT Heinz Abc Indonesia", "S-HNZ"),
        "LPB/2611/X00009": lama("LPB/2611/X00009", "", "S-HNZ"),  # principal kosong tidak dihitung
    }}
    faktur = [
        f("LPB/2612/FRMT00009"), f("LPB/2612/MT00010"),
        f("LPB/2612/GD00001", vendor="S-HNZ", nama="Heinz Abc Indonesia"),         # kode baru, vendor dikenal -> per vendor
        f("LPB/2612/DL00001", vendor="S-DLP", nama="Pt Dua Lima Pangan"),           # vendor baru -> nama vendor Accurate
        f("LPB/2612/MT00011", status="lunas"), f("LPB/2612/MT00012", status="draf"),
        f("RBL/2506/M0001"), f("PRT.2026.09.00025"),
        f("lpb/2611/mt00001"),                                                      # sudah ada (huruf kecil = sama)
    ]
    dibuat = shared.buat_lpb_dari_accurate(db, faktur, "2026-12-10 11:00:00")
    assert [d["no_lpb"] for d in dibuat] == ["LPB/2612/FRMT00009", "LPB/2612/MT00010", "LPB/2612/GD00001", "LPB/2612/DL00001"], dibuat
    L = db["lpb"]
    assert L["LPB/2612/FRMT00009"]["principle"] == "PT. FORISA NUSAPERSADA (MT)"
    assert L["LPB/2612/MT00010"]["principle"] == "PT. FORISA NUSAPERSADA (GT)"
    assert L["LPB/2612/GD00001"]["principle"] == "PT Heinz Abc Indonesia"
    assert L["LPB/2612/DL00001"]["principle"] == "Pt Dua Lima Pangan"
    r = L["LPB/2612/FRMT00009"]
    assert (r["tgl_win"], r["tgl_jtempo_win"], r["nilai_win"], r["tgl_setor"], r["sumber"]) == ("2026-12-01", "2026-12-31", 1250000.12, "", "accurate"), r
    assert r["accurate_status"] == "belum_lunas" and r["accurate_vendor_no"] == "S-FS" and r["created_by"] == "sinkron Accurate"
    assert shared.payment_lock_reason(r) == "", "LPB dari Accurate harus bisa dilengkapi/dihapus admin"
    # Rekaman tebakan sinkron tidak ikut menjadi "riwayat admin"; sinkron kedua tidak membuat ganda.
    assert shared.buat_lpb_dari_accurate(db, faktur, "2026-12-10 11:30:00") == []
    assert shared.kode_lpb("LPB/2612/M100016") == "M" and shared.kode_lpb("RBL/2506/M0001") == ""
    # Nomor LPB/ tanpa pola kode tetap dibuat (principal dari vendor); yang pernah dihapus admin tidak dibuat lagi.
    db["lpb_diabaikan"] = {"LPB/2612/HAPUS1": {"at": "x", "by": "adm"}}
    lain = shared.buat_lpb_dari_accurate(db, [f("LPB/2612/00123", vendor="S-HNZ"), f("lpb/2612/hapus1")], "2026-12-10 12:00:00")
    assert [d["no_lpb"] for d in lain] == ["LPB/2612/00123"] and db["lpb"]["LPB/2612/00123"]["principle"] == "PT Heinz Abc Indonesia", lain


def check_sinkron_dan_ajukan():
    write_db({"lpb": {"LPB/2611/MT00001": lama("LPB/2611/MT00001", "PT. FORISA NUSAPERSADA (GT)", "S-FS")}})
    payments.baca_status_faktur = lambda **k: ({"faktur": [f("LPB/2611/MT00001"), f("LPB/2612/MT00010")], "pembayaran": {}}
                                               if k.get("semua") else {"faktur": [], "pembayaran": {}})
    r = client.post("/payments/lpb/status-accurate", headers={"X-Cron-Secret": "rahasia"})
    assert r.status_code == 200 and r.json()["dibuat"] == 1, r.text[:300]
    db = shared.load_payments_db()
    assert db["lpb_status_accurate"]["dibuat"] == 1 and db["lpb"]["LPB/2612/MT00010"]["principle"] == "PT. FORISA NUSAPERSADA (GT)"
    payments.baca_status_faktur = lambda **k: {"faktur": [], "pembayaran": {}}

    # Lengkapi invoice tanpa setor -> keranjang ditolak.
    upd = {"record_id": "LPB/2612/MT00010", "invoice_no": "INV-9", "tgl_invoice": "2026-12-02", "jt_invoice": "2026-12-30", "nilai_invoice": "1.250.000"}
    assert client.post("/payments/update", json={"items": [upd]}).status_code == 200
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["LPB/2612/MT00010"], "target_payment_date": "2026-12-11"})
    assert r.status_code == 400 and "belum dikonfirmasi disetor" in r.json()["error"], r.text[:300]
    # Format tanggal ketat.
    for salah in ("10/12/2026", "2026-13-45", "2062-12-10", "1926-12-10"):
        r = client.post("/payments/update", json={"items": [{"record_id": "LPB/2612/MT00010", "tgl_setor": salah}]})
        assert r.status_code == 400, (salah, r.text[:200])
    assert client.post("/payments/update", json={"items": [{"record_id": "LPB/2612/MT00010", "tgl_setor": "2026-12-10"}]}).status_code == 200
    # Owner 14 Des 2026: tanggal terima barang (kolom Rekaman) diisi admin; format & rentang sama ketatnya dengan tanggal setor.
    assert client.post("/payments/update", json={"items": [{"record_id": "LPB/2612/MT00010", "tgl_terima_barang": "2026-13-01"}]}).status_code == 400
    assert client.post("/payments/update", json={"items": [{"record_id": "LPB/2612/MT00010", "tgl_terima_barang": "2026-12-03"}]}).status_code == 200
    assert shared.load_payments_db()["lpb"]["LPB/2612/MT00010"]["tgl_terima_barang"] == "2026-12-03"
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["LPB/2612/MT00010"], "target_payment_date": "2026-12-11"})
    assert r.status_code == 200, r.text[:300]
    draft = r.json()["draft_id"]
    # Dikosongkan lagi setelah keranjang dibuat -> Ajukan ditolak, tidak ada pengajuan.
    assert client.post("/payments/update", json={"items": [{"record_id": "LPB/2612/MT00010", "tgl_setor": ""}]}).status_code == 200
    r = client.post("/payments/cart/submit", json={"draft_id": draft, "items": [{"group_key": "PT. FORISA NUSAPERSADA (GT)||LPB", "jenis_pembayaran": "TRF", "potongan": 0}]})
    assert r.status_code == 400 and "belum dikonfirmasi disetor" in r.json()["error"], r.text[:300]
    assert not shared.load_payments_db().get("submissions")
    # Rekaman terkunci: Tanggal setor ikut terkunci (BL-05).
    db = shared.load_payments_db()
    db["lpb"]["LPB/2611/MT00001"].update(status_pembayaran="Sudah Transfer", submission_id="S1")
    shared.save_payments_db(db)
    r = client.post("/payments/update", json={"items": [{"record_id": "LPB/2611/MT00001", "tgl_setor": "2026-12-10"}]})
    assert r.status_code == 409, r.text[:300]


def xlsx(rows):
    buf = io.BytesIO()
    pd.DataFrame(rows).to_excel(buf, index=False)
    return {"file": ("lpb.xlsx", buf.getvalue(), XLSX)}


def baris(no, principle="PT Admin", nilai_win="999"):
    return {"TGL. SETOR": "09/12/2026", "NO. LPB": no, "TGL. WIN": "01/01/2020", "TGL. J. TEMPO WIN": "01/02/2020", "PRINCIPLE": principle,
            "NILAI WIN": nilai_win, "TGL TERIMA BARANG": "05/12/2026", "No Invoice": f"INV-{no}", "Tgl Invoice": "02/12/2026",
            "J.T Invoice": "31/12/2026", "Nilai Invoice": "1.250.000"}


def check_unggah_melengkapi():
    db = {"lpb": {}}
    shared.buat_lpb_dari_accurate(db, [f("LPB/2612/HZ00007", vendor="S-HNZ", nama="Heinz")], "2026-12-10 11:00:00")
    db["lpb"]["LPB-LAMA"] = lama("LPB-LAMA", "PT Lama", "S-X")
    write_db(db)
    before = raw()
    pre = client.post("/payments/upload?dry_run=1", files=xlsx([baris("LPB/2612/HZ00007"), baris("LPB-BARU")]))
    assert pre.status_code == 200 and pre.json()["can_apply"] and pre.json()["dilengkapi"] == ["LPB/2612/HZ00007"], pre.text[:300]
    assert raw() == before
    run = client.post("/payments/upload", files=xlsx([baris("LPB/2612/HZ00007"), baris("LPB-BARU")]))
    assert run.status_code == 200 and run.json()["added"] == 1, run.text[:300]
    r = shared.load_payments_db()["lpb"]["LPB/2612/HZ00007"]
    assert (r["tgl_setor"], r["invoice_no"], r["principle"], r["tgl_terima_barang"]) == ("2026-12-09", "INV-LPB/2612/HZ00007", "PT Admin", "2026-12-05"), r
    assert (r["nilai_win"], r["tgl_win"], r["sumber"]) == (1250000.12, "2026-12-01", "accurate"), "Nilai/Tgl WIN harus tetap dari Accurate"
    assert abs(r["gap_nilai"] - 0.12) < 1e-6 and r["dilengkapi_by"]
    # Sudah disetor -> unggahan nomor yang sama kembali menjadi duplikat (tidak menimpa diam-diam); rekaman admin lama juga duplikat.
    for no in ("LPB/2612/HZ00007", "LPB-LAMA"):
        r = client.post("/payments/upload?dry_run=1", files=xlsx([baris(no)]))
        assert r.json()["can_apply"] is False and r.json()["duplicates"] == [no], r.text[:300]


def check_balapan_dan_hapus():
    # Temuan 1: Tanggal setor dikosongkan SELAGI Ajukan membaca Accurate -> kunci tulis terakhir menolak, tidak ada pengajuan.
    write_db({"lpb": {"L9": lama("L9", "PT Heinz Abc Indonesia", "S-HNZ")}})
    payments.baca_status_faktur = lambda **k: {"faktur": [], "pembayaran": {}}
    draft = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["L9"], "target_payment_date": "2026-12-11"}).json()["draft_id"]

    def kosongkan_lalu_jawab(**k):
        db = shared.load_payments_db()
        db["lpb"]["L9"]["tgl_setor"] = ""
        shared.save_payments_db(db)
        return {"faktur": [], "pembayaran": {}}
    payments.baca_status_faktur = kosongkan_lalu_jawab
    r = client.post("/payments/cart/submit", json={"draft_id": draft, "items": [{"group_key": "PT Heinz Abc Indonesia||LPB", "jenis_pembayaran": "TRF", "potongan": 0}]})
    assert r.status_code == 409 and "belum dikonfirmasi disetor" in r.json()["error"], r.text[:300]
    assert not shared.load_payments_db().get("submissions") and not shared.load_payments_db()["lpb"]["L9"].get("submission_id")
    # Temuan 2: LPB dari Accurate yang dihapus admin tidak dibuat lagi oleh sinkron berikutnya; rekaman admin biasa tidak dicatat.
    db = {"lpb": {"L1": lama("L1", "PT Heinz Abc Indonesia", "S-HNZ")}}
    shared.buat_lpb_dari_accurate(db, [f("LPB/2612/HZ00042", vendor="S-HNZ")], "2026-12-10 12:00:00")
    write_db(db)
    assert client.post("/payments/delete", json={"record_ids": ["LPB/2612/HZ00042", "L1"]}).json()["deleted"] == 2
    db = shared.load_payments_db()
    assert list(db["lpb_diabaikan"]) == ["LPB/2612/HZ00042"], db.get("lpb_diabaikan")
    payments.baca_status_faktur = lambda **k: {"faktur": [f("LPB/2612/HZ00042", vendor="S-HNZ")], "pembayaran": {}} if k.get("semua") else {"faktur": [], "pembayaran": {}}
    r = client.post("/payments/lpb/status-accurate", headers={"X-Cron-Secret": "rahasia"})
    assert r.status_code == 200 and r.json()["dibuat"] == 0 and "LPB/2612/HZ00042" not in shared.load_payments_db()["lpb"], r.text[:300]
    payments.baca_status_faktur = lambda **k: {"faktur": [], "pembayaran": {}}


def check_rincian():
    write_db({"lpb": {"LPB/2612/HZ00007": {"no_lpb": "LPB/2612/HZ00007", "tipe_pengajuan": "LPB", "principle": "P"},
                      "CBD_1": {"tipe_pengajuan": "CBD", "principle": "P"}}})
    tanya = []

    def tiru(nomor, timeout=60):
        tanya.append(nomor)
        return {"ok": True, "rincian": {"number": nomor, "barang": [{"kode": "A1", "nama": "Kecap", "jumlah": 10, "total": 5000}]}}
    payments.baca_rincian_faktur = tiru
    r = client.get("/payments/lpb/rincian-accurate", params={"record_id": "lpb/2612/hz00007"})
    assert r.status_code == 200 and r.json()["rincian"]["barang"][0]["nama"] == "Kecap" and tanya == ["LPB/2612/HZ00007"], r.text[:300]
    assert client.get("/payments/lpb/rincian-accurate", params={"record_id": "CBD_1"}).status_code == 400
    assert client.get("/payments/lpb/rincian-accurate", params={"record_id": "TIDAK-ADA"}).status_code == 404

    def gagal(nomor, timeout=60):
        raise shared.StatusAccurateTidakPasti("Token Accurate habis.")
    payments.baca_rincian_faktur = gagal
    r = client.get("/payments/lpb/rincian-accurate", params={"record_id": "LPB/2612/HZ00007"})
    assert r.status_code == 424 and "Token Accurate habis" in r.json()["error"]


def main():
    check_buat()
    check_sinkron_dan_ajukan()
    check_unggah_melengkapi()
    check_balapan_dan_hapus()
    check_rincian()
    print("OK test_lpb_dari_accurate")


if __name__ == "__main__":
    main()
