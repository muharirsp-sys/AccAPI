# Tujuan: Menggambar halaman PDF atau foto menjadi JPEG bertanda nama penerima, untuk dokumen yang dibagikan ke pihak luar tanpa izin unduh (owner Q743).
# Caller: Next.js app/api/dokumen (tindakan bagikan) dengan sesi petugasnya. Uji: test_dokumen_halaman.py.
# Dependensi: PyMuPDF, shared.get_current_user, shared.user_has_permission (izin dokumen.bagikan), shared.read_upload_file_limited.
# Main Functions: gambar_halaman(), dokumen_halaman(). Side Effects: tidak ada; berkasnya tidak disimpan.
import asyncio
import base64
from typing import Iterator

import fitz
from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse

from shared import get_current_user, read_upload_file_limited, user_has_permission

router = APIRouter()
MAKS_BYTE = 9 * 1024 * 1024
MAKS_HALAMAN = 40
LEBAR = 1240
# Foto 8 MB bisa berisi miliaran titik setelah dibuka dan menghabiskan memori server yang juga melayani pembayaran.
MAKS_TITIK = 60_000_000


class TidakBisa(ValueError):
    """Pesannya boleh dibaca petugas."""


def gambar_halaman(raw: bytes, tipe: str, cap: str) -> Iterator[bytes]:
    """Satu halaman tiap langkah. PyMuPDF tidak aman di beberapa utas, jadi pemanggilnya memberi jeda di antara halaman."""
    with fitz.open(stream=raw, filetype={"application/pdf": "pdf", "image/png": "png"}.get(tipe, "jpg")) as sumber:
        if sumber.needs_pass:
            raise TidakBisa("PDF-nya memakai kata sandi. Unggah versi tanpa kata sandi.")
        if not 0 < sumber.page_count <= MAKS_HALAMAN:
            raise TidakBisa(f"Dokumennya {sumber.page_count} halaman. Paling banyak {MAKS_HALAMAN} halaman.")
        # Ukuran foto dibaca dari kepalanya, sebelum titik-titiknya dibuka.
        if tipe != "application/pdf" and any(g["width"] * g["height"] > MAKS_TITIK for g in sumber[0].get_image_info()):
            raise TidakBisa("Fotonya terlalu besar. Unggah foto yang lebih kecil.")
        for halaman in sumber:
            skala = LEBAR / max(halaman.rect.width, 1)
            # Halaman yang sangat panjang tidak boleh menghabiskan memori server.
            skala = min(skala, 3 * LEBAR / max(halaman.rect.height, 1))
            pix = halaman.get_pixmap(matrix=fitz.Matrix(skala, skala), alpha=False)
            with fitz.open() as kertas:
                lembar = kertas.new_page(width=pix.width, height=pix.height)
                lembar.insert_image(lembar.rect, pixmap=pix)
                # Tandanya ikut menjadi bagian gambar, miring dan samar, supaya isinya tetap terbaca.
                for i, y in enumerate(range(200, pix.height + 200, 260)):
                    titik = fitz.Point(40 + (i % 2) * LEBAR / 2, y)
                    lembar.insert_text(titik, cap, fontsize=34, color=(0.25, 0.25, 0.3), fill_opacity=0.16, morph=(titik, fitz.Matrix(18)))
                yield lembar.get_pixmap(alpha=False).tobytes("jpeg", jpg_quality=72)


@router.post("/dokumen/halaman")
async def dokumen_halaman(request: Request, berkas: UploadFile = File(...), cap: str = Form(...)):
    user = get_current_user(request)
    if not user:
        return JSONResponse({"error": "Unauthorized"}, status_code=401)
    if not user_has_permission(user, "dokumen", "bagikan"):
        return JSONResponse({"error": "Akun Anda belum diberi izin membagikan dokumen."}, status_code=403)
    raw = await read_upload_file_limited(berkas, MAKS_BYTE)
    halaman = []
    try:
        for isi in gambar_halaman(raw, berkas.content_type or "", cap.strip()[:140]):
            halaman.append(base64.b64encode(isi).decode("ascii"))
            await asyncio.sleep(0)
    except TidakBisa as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:  # PyMuPDF melempar kelasnya sendiri untuk berkas yang rusak
        print("[dokumen] halaman gagal digambar:", type(exc).__name__)
        return JSONResponse({"error": "Berkasnya tidak bisa dibuka. Unggah ulang PDF atau fotonya."}, status_code=400)
    return {"halaman": halaman}
