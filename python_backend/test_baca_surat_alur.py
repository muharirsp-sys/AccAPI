"""Tujuan: Mengunci alur `/summary/manual/parse_pdf_ai` sesudah surat terbaca: baris ber-id, catatan yang terlihat, galat tercatat.
Caller: pytest python_backend/test_baca_surat_alur.py. Dependensi: routers.summary (pembaca surat dipalsukan), summary_store.
Side Effects: SQLite sementara; tanpa jaringan.
"""
import asyncio
import io
import os
import sys
import tempfile
from pathlib import Path

os.environ["SUMMARY_STORE_PATH"] = os.path.join(tempfile.mkdtemp(), "s.sqlite3")
sys.path.insert(0, str(Path(__file__).resolve().parent))

import fitz
from fastapi import UploadFile

import routers.summary as rs
import routers.summary_library as library

ITEMS = [{"kode_barang": "G1", "nama_barang": "KUACI ORIGINAL 150GR", "kelompok": "KUACI", "variant": "ORIGINAL", "gramasi": "150GR"},
         {"kode_barang": "G2", "nama_barang": "SABUN ALOE VERA 70GR", "kelompok": "SABUN", "variant": "ALOE VERA", "gramasi": "70GR"}]


def baca(monkeypatch, rows, principal, galat=None):
    async def tiruan(raw, master, user, principle_name):
        if galat:
            raise galat
        return {"rows": [dict(r) for r in rows], "warnings": ["catatan pembaca"], "page_count": 1}

    monkeypatch.setattr(library, "require_user", lambda request, edit=False: "uji")
    monkeypatch.setattr(rs, "extract_mistral", tiruan)
    monkeypatch.setitem(rs.MANUAL_MASTER_CACHE, "T", {"owner": rs.identity("uji"), "items": ITEMS})
    doc = fitz.open()
    doc.new_page()
    return asyncio.run(rs.summary_manual_parse_pdf_ai(None, "T", UploadFile(io.BytesIO(doc.tobytes()), filename="surat.pdf"), principal, None))


def test_baris_yang_tidak_masuk_dan_beberapa_nomor_surat_terlihat(monkeypatch):
    dasar = {"principle": "GUMINDO", "syarat_claim": "x", "minimal_order": "2 ctn", "periode": "Oktober 2026"}
    hasil = baca(monkeypatch, [
        {**dasar, "surat_program": "001/AAA/MKT/X/2026", "product_line_text": "Kuaci Rebo 150 gr", "discount": "3%"},
        {**dasar, "surat_program": "002/AAA/MKT/X/2026", "product_line_text": "Kuaci Rebo 150 gr", "discount": "GRATIS GELAS"},
    ], "GUMINDO")
    catatan = hasil["draft"]["content"]["extraction"]["warnings"]
    assert len(hasil["rows"]) == 1 and "catatan pembaca" in catatan
    assert any("tidak dimasukkan" in c and "GRATIS GELAS" in c for c in catatan), catatan
    assert any("001/AAA/MKT/X/2026" in c and "002/AAA/MKT/X/2026" in c for c in catatan), catatan


def test_baris_ber_id_sejak_dibaca_dan_varian_asing_dicatat(monkeypatch):
    dasar = {"surat_program": "S/1/X", "kelompok": "SABUN", "gramasi": "", "keterangan": "", "nama_program": "UJI"}
    hasil = baca(monkeypatch, [{**dasar, "variant": "ALOEVERA"}, {**dasar, "variant": "ROSE"}], "LAIN")
    baris = hasil["draft"]["content"]["rows"]
    assert [r["variant"] for r in baris] == ["ALOE VERA", "ROSE"]
    assert all(r["id"] for r in baris) and [r["id"] for r in baris] == [r["id"] for r in hasil["rows"]]
    assert any("ROSE" in c for c in hasil["draft"]["content"]["extraction"]["warnings"])


def test_galat_baca_surat_dicatat(monkeypatch):
    log = []
    monkeypatch.setattr(rs, "append_error_log", lambda where, err, context=None: log.append((where, str(err))))
    hasil = baca(monkeypatch, [], "LAIN", RuntimeError("pembaca mati"))
    assert hasil.status_code == 500 and log == [("summary_manual_parse_pdf_ai", "pembaca mati")]
