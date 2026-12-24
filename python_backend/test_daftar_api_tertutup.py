# Tujuan: Mengunci bahwa daftar alamat API bawaan FastAPI (/docs, /redoc, /openapi.json) tidak dibuka; /fastapi terjangkau dari internet.
#         Alamat HEALTHCHECK di Dockerfile.backend harus tetap menjawab 200: dulu memakai /docs, kontainer jadi unhealthy bila lupa.
# Caller: `npm run test:python` / CI.
# Dependensi: fastapi TestClient, main (aplikasi nyata), Dockerfile.backend.
# Main Functions: main().
# Side Effects: tidak ada; tanpa jaringan.
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi.testclient import TestClient  # noqa: E402

import main as aplikasi  # noqa: E402


def main():
    klien = TestClient(aplikasi.app)
    for alamat in ("/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"):
        assert klien.get(alamat).status_code == 404, alamat
    dockerfile = (Path(__file__).resolve().parent.parent / "Dockerfile.backend").read_text(encoding="utf-8")
    sehat = re.search(r"HEALTHCHECK.*?http://127\.0\.0\.1:8000(/[^']*)'", dockerfile, re.S)
    assert sehat, "HEALTHCHECK di Dockerfile.backend tidak terbaca"
    assert klien.get(sehat.group(1)).status_code == 200, sehat.group(1)
    print("OK daftar API tertutup")


if __name__ == "__main__":
    main()
