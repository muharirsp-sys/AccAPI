# Tujuan: Mengunci bahwa semua endpoint /laporan-harian/* menolak tanpa sesi (401) dan tanpa izin (403).
#         Router ini terjangkau internet lewat https://<domain>/fastapi, bukan hanya dari Next.js (audit P0.7).
# Caller: `npm run test:python` / CI.
# Dependensi: fastapi TestClient, routers.laporan_harian, shared (jalur verifikasi sesi + izin efektif NYATA).
# Main Functions: main().
# Side Effects: Berkas sementara; tidak ada jaringan (verifikasi sesi ke Next.js dipalsukan).
import os
import sys
import tempfile
from pathlib import Path

os.environ["AUTH_VERIFY_URL"] = "http://verify.invalid/api/auth/verify"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import requests  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import shared  # noqa: E402
from routers import laporan_harian as route  # noqa: E402

IZIN = {
    "lihat": ["laporan_harian.view"],
    "unggah": ["laporan_harian.upload"],
    "kirim": ["laporan_harian.send"],
    "lain": ["payments.view", "summary.edit", "laporan_harian.manage"],
}


class Balasan:
    def __init__(self, status, isi):
        self.status_code, self._isi = status, isi

    def json(self):
        return self._isi


def verify_palsu(url, headers=None, timeout=None):
    token = (headers or {}).get("cookie", "").split("session_token=", 1)[-1]
    if token not in IZIN:
        return Balasan(401, {"ok": False})
    return Balasan(200, {"ok": True, "email": f"{token}@x.test", "name": token, "role": "viewer",
                         "permissions": None, "effectivePermissions": IZIN[token]})


def main() -> None:
    requests.get = verify_palsu
    app = FastAPI()
    app.include_router(route.router)
    klien = TestClient(app)

    def panggil(metode, jalur, token=None, **kw):
        # Nama cookie produksi (https) memakai awalan __Secure-.
        headers = {"cookie": f"__Secure-better-auth.session_token={token}"} if token else {}
        return klien.request(metode, jalur, headers=headers, **kw).status_code

    with tempfile.TemporaryDirectory() as sementara:
        asli, route.LH_RUNTIME_DIR = route.LH_RUNTIME_DIR, sementara
        try:
            Path(sementara, "run-1").mkdir()
            Path(sementara, "run-1", "a.xlsx").write_bytes(b"isi")
            unduh, intip = "/laporan-harian/file?run=run-1&name=a.xlsx", "/laporan-harian/preview?run=run-1&name=tidak-ada.xlsx"
            unggah = {"files": {"penjualan": ("p.xlsx", b"bukan excel")}}

            # Tanpa sesi & sesi palsu: 401 di semua jalur, termasuk berkas yang memang ada.
            for token in (None, "ngawur"):
                assert panggil("GET", unduh, token) == 401
                assert panggil("GET", intip, token) == 401
                assert panggil("POST", "/laporan-harian/process", token, **unggah) == 401

            # Izin modul lain (dan `manage` saja) tidak cukup.
            assert panggil("GET", unduh, "lain") == 403
            assert panggil("GET", intip, "lain") == 403
            assert panggil("POST", "/laporan-harian/process", "lain", **unggah) == 403

            # Tiap izin membuka tepat jalurnya sendiri — lolos gerbang = bukan 401/403.
            assert panggil("GET", unduh, "lihat") == 200
            assert panggil("GET", unduh, "kirim") == 200, "lampiran email diambil pemegang laporan_harian.send"
            assert panggil("GET", unduh, "unggah") == 403
            assert panggil("GET", intip, "lihat") == 404
            assert panggil("GET", intip, "kirim") == 403
            assert panggil("POST", "/laporan-harian/process", "lihat", **unggah) == 403
            assert panggil("POST", "/laporan-harian/process", "unggah", **unggah) not in (401, 403)

            # Galat tak terduga: jejaknya hanya di log server, tidak ikut jawaban.
            log = []
            asli_log, route.append_error_log = route.append_error_log, lambda di, galat, konteks=None: log.append((di, str(galat)))
            headers = {"cookie": "__Secure-better-auth.session_token=unggah"}
            jawab = klien.post("/laporan-harian/process", headers=headers, **unggah)
            route.append_error_log = asli_log
            assert jawab.status_code == 500 and "trace" not in jawab.json() and "Traceback" not in jawab.text, jawab.text
            assert len(log) == 1 and log[0][0] == "laporan_harian_process" and log[0][1] not in jawab.text, log

            # Berkas melewati batas ditolak dengan pesan yang bisa dipahami, bukan dibaca seluruhnya.
            batas, route.LH_MAX_BYTES = route.LH_MAX_BYTES, 5
            jawab = klien.post("/laporan-harian/process", headers=headers, **unggah)
            route.LH_MAX_BYTES = batas
            assert jawab.status_code == 400 and "terlalu besar" in jawab.json()["error"], jawab.text
        finally:
            route.LH_RUNTIME_DIR = asli

    # Endpoint baru di router ini tidak boleh lupa dijaga.
    lupa = [r.path for r in route.router.routes
            if not any("wajib_izin" in d.dependency.__qualname__ for d in getattr(r, "dependencies", []))]
    assert not lupa, f"endpoint tanpa wajib_izin: {lupa}"
    assert len(route.router.routes) >= 3
    assert "laporan_harian" in shared.PERMISSION_MODULES

    print("OK: /laporan-harian/* wajib sesi dan izin")


if __name__ == "__main__":
    main()
