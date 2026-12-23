# Tujuan: Mengunci bahwa daftar alamat API bawaan FastAPI (/docs, /redoc, /openapi.json) tidak dibuka; /fastapi terjangkau dari internet.
# Caller: `npm run test:python` / CI.
# Dependensi: fastapi TestClient, main (aplikasi nyata).
# Main Functions: main().
# Side Effects: tidak ada; tanpa jaringan.
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi.testclient import TestClient  # noqa: E402

import main as aplikasi  # noqa: E402


def main():
    klien = TestClient(aplikasi.app)
    for alamat in ("/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"):
        assert klien.get(alamat).status_code == 404, alamat
    assert klien.get("/health").status_code == 200
    print("OK daftar API tertutup")


if __name__ == "__main__":
    main()
