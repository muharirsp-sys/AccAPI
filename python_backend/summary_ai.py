"""Tujuan: Penyedia AI jalur Summary di satu tempat: router Ariaseta (OpenAI-compatible, bawaan) atau Mistral (cadangan, env
          SUMMARY_AI_PROVIDER=mistral). Kunci, model, panggilan berbayar dengan coba ulang, OCR halaman lewat chat, ambil JSON
          dari jawaban chat, dan pemeriksa skema JSON untuk json_object.
Caller: summary_program (OCR + tiga pembaca), summary_mistral.extract (OCR + anotasi per halaman).
Dependensi: httpx, PyMuPDF, summary_store (cache OCR per halaman).
Main Functions: nama, model, kunci, post, chat, ocr_teks, ambil_json, gambar, format_json, skema_salah.
Side Effects: HTTPS berbayar ke router.ariaseta.com (bawaan) atau api.mistral.ai. Cache OCR di summary_kv "summary-program-v1".
              Tidak me-log isi surat maupun kunci API.

KENAPA ARIASETA (diukur 14 Des 2026 terhadap Form Oktober yang disetujui pemilik, 9 principal, 1.749 fakta;
alat ukur dan laporannya di tmp/ukur_mistral/, ukur_router.py):
- Pembaca DeepSeek v4.1 Flash + gambar halaman + json_object: 90,7% cocok / 93,8% tepat; Mistral Large 4 83,6 / 87,0.
- OCR = chat dengan gambar halaman 200 dpi + perintah salin apa adanya (tabel HTML). DeepSeek wajib reasoning_effort "low"
  (tanpa batas: 25 rb token penalaran per halaman dan pernah habis tanpa jawaban); jawaban kosong -> ulang "none".
  "minimal" TIDAK dipakai: ia mengarang isi (tautan logo yang tidak ada di surat).
- Batas keluaran 65.536 token TERMASUK penalaran; Vinda/Gondowangi/Dahlia hampir menyentuhnya -> pemanggil membaca ulang
  per halaman bila jawaban terpotong (summary_program.baca).
- Pemeriksa = SATU deepseek-v4-flash + gambar (pemilik 14 Des 2026: tanpa saldo kredit). Paket Ariaseta (100 jt token) hanya
  menanggung DeepSeek (usage.cost 0); model lain memakai SALDO KREDIT Ariaseta (kosong -> HTTP 402). Harga keputusan itu, diukur
  14 Des tanpa API (pembaca utama DeepSeek run produksi, penjaga produksi, hasil pemeriksa yang ada), kesalahan lolos tanpa tanda
  dari 1.749 fakta: deepseek-v4-flash + gambar 135 (x2 teks & gambar 143; Dahlia 117: keluarga model sama mengiyakan kesalahan
  yang sama), Mistral Large latest teks + gambar 58, Gemini 3.8 Flash + gambar 9. Saldo diisi -> SUMMARY_PEMERIKSA_MODEL=
  gemini/gemini-3.8-flash.
- json_schema strict tidak dipakai di router (DeepSeek/Gemini tidak menjaminnya): skema diperiksa kode (skema_salah),
  gagal -> kirim ulang sekali dengan pesan errornya, sama seperti prompt §3.
"""
import asyncio
import base64
import hashlib
import json
import os
import re
from datetime import date

import fitz
import httpx

from summary_store import JsonStore

# (model, kirim gambar halaman): pembaca pertama = utama; dua pemeriksa WAJIB model lain (docstring summary_program).
PENYEDIA = {
    "ariaseta": {"api": "https://router.ariaseta.com/v1/", "env": "ARIASETA_API_KEY", "label": "Ariaseta",
                 "ocr": "deepseek-v4.1-flash-1017",
                 "pembaca": (("deepseek-v4.1-flash-1017", True), ("deepseek-v4-flash", True)),
                 "maks_keluaran": 65536},
    "mistral": {"api": "https://api.mistral.ai/v1/", "env": "MISTRAL_API_KEY", "label": "Mistral",
                "ocr": "mistral-ocr-4-1",
                "pembaca": (("mistral-large-4", True), ("mistral-large-latest", False), ("mistral-large-latest", True)),
                "maks_keluaran": 120000},
}
OCR_DPI = 200
PERINTAH_OCR = ("Salin isi halaman surat program promo ini APA ADANYA ke Markdown. Tabel WAJIB ditulis sebagai tabel HTML <table> "
                "lengkap (pakai rowspan/colspan bila sel digabung). Jangan meringkas, jangan menambah, jangan menerjemahkan, jangan "
                "menafsirkan. Angka, persen, kode barang, dan tanda (>, >=, +) persis seperti tercetak. Hanya isi halaman, tanpa komentar.")
_gerbang = None


class Terpotong(ValueError):
    """Jawaban berhenti di batas token (finish_reason length): bagian ini harus dibaca lebih kecil."""


def nama():
    n = (os.getenv("SUMMARY_AI_PROVIDER") or "ariaseta").strip().lower()
    if n not in PENYEDIA:
        raise ValueError(f"SUMMARY_AI_PROVIDER '{n[:20]}' tidak dikenal; pilih ariaseta atau mistral")
    return n


def model(peran):
    """peran: api / env / label / ocr / pembaca / maks_keluaran, untuk penyedia aktif. SUMMARY_PEMERIKSA_MODEL mengganti
    model pemeriksa router (pembaca utama tetap)."""
    nilai = PENYEDIA[nama()][peran]
    if peran == "pembaca" and nama() != "mistral" and (lain := os.getenv("SUMMARY_PEMERIKSA_MODEL", "").strip()):
        nilai = (nilai[0],) + tuple((lain, g) for _, g in nilai[1:])
    return nilai


def kunci():
    env = model("env")
    nilai = os.getenv(env, "").strip()
    if not nilai or any(c.isspace() for c in nilai):
        raise ValueError(f"{env} belum dikonfigurasi di server (penyedia AI Summary: {nama()})")
    return nilai


def terkonfigurasi():
    try:
        return bool(kunci())
    except ValueError:
        return False


async def post(http, path, payload, coba=4):
    """POST ke penyedia aktif; 429/5xx/koneksi putus dicoba ulang. Pesan galat tanpa isi surat dan tanpa kunci."""
    global _gerbang
    _gerbang = _gerbang or asyncio.Semaphore(int(os.getenv("SUMMARY_PROGRAM_CONCURRENCY", "4")))
    k, label = kunci(), model("label")
    for i in range(coba):
        try:
            async with _gerbang:
                r = await http.post(model("api") + path, headers={"Authorization": f"Bearer {k}"}, json=payload)
        except httpx.TransportError as e:  # koneksi diputus / SSL EOF pada jawaban panjang
            if i == coba - 1:
                raise ValueError(f"{label} tidak terjangkau ({type(e).__name__}); coba lagi") from None
        else:
            if r.status_code == 200:
                return r.json()
            if r.status_code == 402:  # router: model di luar paket memakai saldo kredit
                raise ValueError(f"{label} menolak {payload.get('model')}: saldo kredit tidak cukup (HTTP 402). Isi saldo kredit "
                                 f"{label}, atau kosongkan SUMMARY_PEMERIKSA_MODEL (pemeriksa deepseek-v4-flash, ditanggung paket)")
            if r.status_code not in (429, 500, 502, 503, 504) or i == coba - 1:
                raise ValueError(f"{label} menolak permintaan (HTTP {r.status_code}); periksa kuota/konfigurasi")
        await asyncio.sleep(10 * (i + 1))


def gambar(png_b64):
    """Bagian pesan gambar: Mistral menerima string data URL, router OpenAI-compatible menuntut {"url": ...}."""
    url = "data:image/png;base64," + png_b64
    return {"type": "image_url", "image_url": url if nama() == "mistral" else {"url": url}}


def format_json(skema, nama_skema):
    """Mistral: json_schema strict (skema ditegakkan server). Router: json_object; skema diperiksa skema_salah()."""
    if nama() == "mistral":
        return {"type": "json_schema", "json_schema": {"name": nama_skema, "strict": True, "schema": skema}}
    return {"type": "json_object"}


async def chat(http, model_, pesan, response_format=None, effort=None):
    """-> (teks jawaban, finish_reason). Potongan 'thinking' model penalar Mistral dibuang; penalaran router ada di
    reasoning_content (tidak dipakai). effort = reasoning_effort, hanya dikirim bila diisi."""
    payload = {"model": model_, "messages": pesan, "temperature": 0, "max_tokens": model("maks_keluaran")}
    if nama() == "mistral":
        payload["top_p"] = 1
    if response_format:
        payload["response_format"] = response_format
    if effort:
        payload["reasoning_effort"] = effort
    out = await post(http, "chat/completions", payload)
    pilihan = out["choices"][0]
    teks = pilihan["message"].get("content") or ""
    if isinstance(teks, list):  # model penalar Mistral: potongan thinking + text
        teks = "".join(c.get("text", "") for c in teks if c.get("type") == "text")
    return teks, pilihan.get("finish_reason")


def ambil_json(teks):
    """Teks JSON dari jawaban chat: pagar ```json dibuang; bila ada teks di depan, ambil objek JSON terakhir yang utuh sampai akhir."""
    teks = re.sub(r"^```(?:json)?\s*|\s*```$", "", (teks or "").strip())
    try:
        json.loads(teks)
        return teks
    except json.JSONDecodeError:
        pass
    dek = json.JSONDecoder()
    for m in re.finditer(r"\{", teks):
        try:
            _, akhir = dek.raw_decode(teks, m.start())
        except json.JSONDecodeError:
            continue
        if not teks[akhir:].strip(" \n`"):
            return teks[m.start():akhir]
    return teks


async def _ocr_halaman(http, raw, i):
    with fitz.open(stream=raw, filetype="pdf") as doc:
        png = base64.b64encode(doc[i].get_pixmap(dpi=OCR_DPI).tobytes("png")).decode()
    isi = [{"role": "user", "content": [{"type": "text", "text": PERINTAH_OCR}, gambar(png)]}]
    alasan = None
    for effort in ("low", "none"):  # low dulu; habis token tanpa jawaban (Gondowangi 14 Des 2026) -> tanpa penalaran
        teks, alasan = await chat(http, model("ocr"), isi, effort=effort)
        if teks.strip():
            return teks
    raise ValueError(f"OCR halaman {i + 1} tidak menghasilkan teks ({alasan}); coba lagi")


async def ocr_teks(http, raw):
    """Teks per halaman lewat chat (penyedia router). Cache PER HALAMAN: halaman yang sudah terbaca tidak dibayar lagi
    walau halaman lain gagal; jalur Summary lama dan Summary Program berbagi cache yang sama."""
    with fitz.open(stream=raw, filetype="pdf") as doc:
        n = doc.page_count
    sidik = [model("ocr"), OCR_DPI, hashlib.sha256(PERINTAH_OCR.encode()).hexdigest(), hashlib.sha256(raw).hexdigest()]
    store = JsonStore("summary-program-v1")

    async def satu(i):
        k = hashlib.sha256(json.dumps(["ocr-halaman", *sidik, i]).encode()).hexdigest()
        if (ada := store.get(k)) is not None:
            return ada
        teks = await _ocr_halaman(http, raw, i)
        store[k] = teks
        return teks
    return list(await asyncio.gather(*(satu(i) for i in range(n))))


# ---------------------------------------------------------------- pemeriksa skema (json_object tidak ditegakkan server)

_TIPE = {"object": dict, "array": list, "string": str, "boolean": bool, "null": type(None)}


def _tipe_cocok(nilai, t):
    if t == "integer":
        return isinstance(nilai, int) and not isinstance(nilai, bool)
    if t == "number":
        return isinstance(nilai, (int, float)) and not isinstance(nilai, bool)
    return isinstance(nilai, _TIPE[t])


def skema_salah(nilai, skema, jalur="$", batas=40):
    """Subset JSON Schema yang dipakai skema Summary: type, enum, properties, required, additionalProperties, items,
    minItems, maxItems, format date. -> daftar pesan galat (maks `batas`)."""
    err = []

    def cek(v, s, j):
        if len(err) >= batas:
            return
        tipe = s.get("type")
        if tipe and not any(_tipe_cocok(v, t) for t in ([tipe] if isinstance(tipe, str) else tipe)):
            err.append(f"{j}: harus {tipe}, bukan {type(v).__name__}")
            return
        if "enum" in s and v not in s["enum"]:
            err.append(f"{j}: {json.dumps(v, ensure_ascii=False)[:60]} bukan salah satu {s['enum']}")
        if s.get("format") == "date" and isinstance(v, str):
            try:
                date.fromisoformat(v)
            except ValueError:
                err.append(f"{j}: tanggal harus YYYY-MM-DD, bukan {v[:30]!r}")
        if isinstance(v, dict):
            props = s.get("properties", {})
            err.extend(f"{j}: kunci wajib '{k}' tidak ada" for k in s.get("required", []) if k not in v)
            if s.get("additionalProperties") is False:
                err.extend(f"{j}: kunci '{k}' tidak dikenal" for k in v if k not in props)
            for k, isi in v.items():
                if k in props:
                    cek(isi, props[k], f"{j}.{k}")
        if isinstance(v, list):
            if len(v) < s.get("minItems", 0):
                err.append(f"{j}: minimal {s['minItems']} isi")
            if "maxItems" in s and len(v) > s["maxItems"]:
                err.append(f"{j}: maksimal {s['maxItems']} isi")
            if isinstance(s.get("items"), dict):
                for n, isi in enumerate(v):
                    cek(isi, s["items"], f"{j}[{n}]")

    cek(nilai, skema, jalur)
    return err[:batas]
