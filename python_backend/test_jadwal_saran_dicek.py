"""Tujuan: Self-check permintaan owner 10 Des 2026 — jadwal penyegaran status Accurate di dalam backend + peringatan pendamping yang bisa
ditandai "sudah dicek".
Caller: `python test_jadwal_saran_dicek.py` via run_checks.py. Dependensi: routers.payments (Accurate DITIRU: tanpa Next).
Main Functions: main; assert (1) slot_sinkron_berikut: tiap :00/:30 WITA 07:00–21:00, malam/pagi lompat ke 07:00; (2) jadwal_sinkron_lpb
  mati bila LPB_SINKRON_OTOMATIS=0, dan satu putaran memanggil jalankan_sinkron_lpb atas nama "penjadwal" (galat dicatat, tidak berhenti);
  (3) POST /payments/saran/dicek: izin payments.update, simpan {sidik, by, at, catatan}, batal menghapus; GET /payments/data mengirim
  {kunci: sidik} saja.
Side Effects: file sementara di direktori temp saja.
"""
import asyncio
import json
import os
import tempfile

TMP = tempfile.mkdtemp(prefix="jadwal-saran-")
DB_PATH = os.path.join(TMP, "payments.json")
os.environ["PAYMENTS_DB_PATH"] = DB_PATH
os.environ["PAYMENTS_FILES_DIR"] = os.path.join(TMP, "files")
os.environ["AUDIT_LOG_PATH"] = os.path.join(TMP, "audit.jsonl")
os.environ["ERROR_LOG_PATH"] = os.path.join(TMP, "error.jsonl")

import pandas as pd  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import shared  # noqa: E402
from routers import payments  # noqa: E402

ALLOW = {"payments.view", "payments.update"}
payments.get_current_user = lambda request: "betterauth|admin|adm@x.test"
payments.user_has_permission = lambda user, module, action: f"{module}.{action}" in ALLOW
payments.validate_csrf_request = lambda request, token: True
app = FastAPI()
app.include_router(payments.router)
client = TestClient(app)


def check_slot():
    t = lambda x: pd.Timestamp(f"2026-12-10 {x}")  # noqa: E731
    slot = payments.slot_sinkron_berikut
    assert slot(t("06:10")) == t("07:00")
    assert slot(t("07:00")) == t("07:30"), "slot yang sedang berjalan tidak diulang"
    assert slot(t("07:01")) == t("07:30")
    assert slot(t("12:29:59")) == t("12:30")
    assert slot(t("20:45")) == t("21:00")
    assert slot(t("21:00")) == pd.Timestamp("2026-12-11 07:00"), "21:00 = putaran terakhir"
    assert slot(t("23:50")) == pd.Timestamp("2026-12-11 07:00")


def check_jadwal():
    panggil, galat = [], []

    async def tiru(user):
        panggil.append(user)
        if len(panggil) == 1:
            raise RuntimeError("Accurate putus")  # putaran berikut tetap jalan
        if len(panggil) == 2:
            return 424, {"ok": False, "error": "token habis"}
        raise asyncio.CancelledError
    asli = (payments.jalankan_sinkron_lpb, payments.slot_sinkron_berikut, payments.append_error_log)
    payments.jalankan_sinkron_lpb = tiru
    payments.slot_sinkron_berikut = lambda kini: kini  # tanpa menunggu
    payments.append_error_log = lambda nama, e, ctx: galat.append((nama, str(e), ctx))
    try:
        os.environ["LPB_SINKRON_OTOMATIS"] = "0"
        asyncio.run(payments.jadwal_sinkron_lpb())
        assert panggil == [], "dimatikan lewat env tetap jalan"
        os.environ.pop("LPB_SINKRON_OTOMATIS")
        try:
            asyncio.run(payments.jadwal_sinkron_lpb())
        except asyncio.CancelledError:
            pass
        assert panggil == ["penjadwal", "penjadwal", "penjadwal"], panggil
        assert [g[1] for g in galat] == ["Accurate putus", "token habis"] and galat[1][2] == {"status": 424}, galat
    finally:
        payments.jalankan_sinkron_lpb, payments.slot_sinkron_berikut, payments.append_error_log = asli


def check_dicek():
    with open(DB_PATH, "w", encoding="utf-8") as fh:
        json.dump({"lpb": {}}, fh)
    body = {"kunci": "kembar:PT A|111", "sidik": "V1=1/1;V2=1/1", "catatan": "Dicek dokumen: dua pengiriman berbeda."}
    ALLOW.discard("payments.update")
    assert client.post("/payments/saran/dicek", json=body).status_code == 403
    ALLOW.add("payments.update")
    assert client.post("/payments/saran/dicek", json={"kunci": "x"}).status_code == 400
    assert client.post("/payments/saran/dicek", json={"kunci": "selisih", "sidik": "a"}).status_code == 400, "saran kerja tidak bisa disembunyikan"
    r = client.post("/payments/saran/dicek", json=body)
    assert r.status_code == 200, r.text[:200]
    simpan = shared.load_payments_db()["saran_dicek"]["kembar:PT A|111"]
    assert simpan["sidik"] == body["sidik"] and simpan["catatan"] == body["catatan"] and simpan["by"] and simpan["at"], simpan
    assert client.get("/payments/data").json()["saran_dicek"] == {"kembar:PT A|111": "V1=1/1;V2=1/1"}
    assert client.post("/payments/saran/dicek", json={"kunci": "kembar:PT A|111", "batal": True}).status_code == 200
    assert client.get("/payments/data").json()["saran_dicek"] == {}


def main():
    check_slot()
    check_jadwal()
    check_dicek()
    print("OK test_jadwal_saran_dicek")


if __name__ == "__main__":
    main()
