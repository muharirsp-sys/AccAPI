"""Tujuan: Self-check penggambar halaman dokumen (POST /dokumen/halaman): izin, tanda nama penerima, batas halaman, dan berkas yang ditolak.
Caller: `python test_dokumen_halaman.py` via run_checks.py, dan pytest. Dependensi: routers.dokumen_halaman, FastAPI TestClient, PyMuPDF (berkas sintetis).
Main Functions: test_izin, test_gambar, test_ditolak; main. Side Effects: tidak ada; auth ditambal, tanpa jaringan.
"""
import base64

import fitz
from fastapi import FastAPI
from fastapi.testclient import TestClient

from routers import dokumen_halaman as dh

dh.get_current_user = lambda request: request.headers.get("X-Test-User") or None
dh.user_has_permission = lambda user, modul, aksi: user == "pembagi" and (modul, aksi) == ("dokumen", "bagikan")
app = FastAPI()
app.include_router(dh.router)
client = TestClient(app)


def pdf(n=2, **simpan):
    d = fitz.open()
    for i in range(n):
        d.new_page().insert_text((72, 72), f"Halaman {i + 1}")
    return d.tobytes(**simpan)


def kirim(isi, tipe="application/pdf", user="pembagi", cap="Untuk PT Contoh"):
    return client.post("/dokumen/halaman", files={"berkas": ("a", isi, tipe)}, data={"cap": cap}, headers={"X-Test-User": user} if user else {})


def test_izin():
    assert kirim(pdf(), user="").status_code == 401
    assert kirim(pdf(), user="lain").status_code == 403


def test_gambar():
    hasil = [base64.b64decode(h) for h in kirim(pdf()).json()["halaman"]]
    assert len(hasil) == 2 and all(h[:3] == b"\xff\xd8\xff" for h in hasil)
    assert fitz.Pixmap(hasil[0]).width == dh.LEBAR
    # Tandanya benar-benar tercetak: halaman kosong dengan cap berbeda dari halaman kosong tanpa cap.
    kosong = fitz.open()
    kosong.new_page()
    raw = kosong.tobytes()
    assert list(dh.gambar_halaman(raw, "application/pdf", "Untuk PT Contoh")) != list(dh.gambar_halaman(raw, "application/pdf", " "))
    foto = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 300, 200), False)
    foto.clear_with(200)
    assert len(kirim(foto.tobytes("png"), "image/png").json()["halaman"]) == 1


def test_ditolak():
    assert "41 halaman" in kirim(pdf(41)).json()["error"]
    assert "kata sandi" in kirim(pdf(1, encryption=fitz.PDF_ENCRYPT_AES_256, user_pw="uji", owner_pw="uji2")).json()["error"]
    assert kirim(b"%PDF-1.4 rusak").status_code == 400
    assert kirim(b"bukan foto", "image/jpeg").status_code == 400
    batas, dh.MAKS_TITIK = dh.MAKS_TITIK, 100
    try:
        foto = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 20, 20), False)
        assert "terlalu besar" in kirim(foto.tobytes("png"), "image/png").json()["error"]
    finally:
        dh.MAKS_TITIK = batas


if __name__ == "__main__":
    test_izin()
    test_gambar()
    test_ditolak()
    print("OK dokumen_halaman")
