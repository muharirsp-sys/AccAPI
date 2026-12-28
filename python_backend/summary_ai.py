"""Tujuan: Penyedia AI jalur Summary di satu tempat: router Ariaseta (OpenAI-compatible, bawaan) atau Mistral (cadangan, env
          SUMMARY_AI_PROVIDER=mistral). Kunci, model, panggilan berbayar dengan coba ulang, OCR halaman lewat chat, ambil JSON
          dari jawaban chat, dan pemeriksa skema JSON untuk json_object.
Caller: summary_program (OCR + tiga pembaca), summary_mistral.extract (OCR + anotasi per halaman).
Dependensi: httpx, PyMuPDF, summary_store (cache OCR per halaman).
Main Functions: nama, model, kunci, post, chat, ocr_teks, teks_digital, tata_letak, gambar_tertempel,
                png_halaman, ambil_json, gambar, format_json, skema_salah.
Side Effects: HTTPS berbayar ke router.ariaseta.com (bawaan) atau api.mistral.ai. Cache OCR di summary_kv "summary-program-v1".
              Tidak me-log isi surat maupun kunci API.

KENAPA ARIASETA (diukur 14 Des 2026 terhadap Form Oktober yang disetujui pemilik, 9 principal, 1.749 fakta;
alat ukur dan laporannya di tmp/ukur_mistral/, ukur_router.py):
- Pembaca DeepSeek v4.1 Flash + gambar halaman + json_object: 90,7% cocok / 93,8% tepat; Mistral Large 4 83,6 / 87,0.
- Halaman PDF digital (lapisan teks, gambar < 10% halaman) TIDAK di-OCR: teks aslinya dipakai dengan kolom disejajarkan
  (teks_digital). OCR DeepSeek mengarang isi tabel padat Vinda; dengan teks digital Vinda 50-82 -> 95% cocok (14 Des 2026).
- OCR (halaman pindaian/foto) = chat dengan gambar halaman 200 dpi + perintah salin apa adanya (tabel HTML). DeepSeek wajib
  reasoning_effort "low" (tanpa batas: 25 rb token penalaran per halaman dan pernah habis tanpa jawaban); jawaban kosong -> ulang "none".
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
# Halaman PDF digital tidak di-OCR (teks_digital): OCR DeepSeek mengarang isi tabel padat Vinda (nama produk sama di 5 baris,
# angka diskon & harga salah, 14 Des 2026), padahal lapisan teks PDF-nya memuat angka persis. Penanda ini memberi tahu pembaca.
TANDA_DIGITAL = "[TEKS DIGITAL PDF: salinan persis isi halaman, bukan OCR; kolom tabel disejajarkan dengan spasi]\n"
PETUNJUK_SUMBER = ("Halaman bertanda [TEKS DIGITAL PDF] = teks asli surat: angka, kode, dan kata di situ pasti benar; pakai gambar "
                   "hanya untuk memahami susunan tabel (baris/kolom mana milik siapa). Halaman lain = hasil OCR: bila teks OCR dan "
                   "gambar berbeda, ikuti gambar.")
_gerbang = None


class Terpotong(ValueError):
    """Jawaban berhenti di batas token (finish_reason length): bagian ini harus dibaca lebih kecil."""


def nama():
    n = (os.getenv("SUMMARY_AI_PROVIDER") or "ariaseta").strip().lower()
    if n not in PENYEDIA:
        raise ValueError(f"Pengaturan server SUMMARY_AI_PROVIDER '{n[:20]}' belum dikenali. Isi dengan ariaseta atau mistral")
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
        raise ValueError(f"{env} belum diisi di server, jadi surat belum bisa dibaca. Hubungi Admin")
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
                raise ValueError(f"{label} tidak bisa dihubungi ({type(e).__name__}). Coba lagi") from None
        else:
            if r.status_code == 200:
                return r.json()
            if r.status_code == 402:  # router: model di luar paket memakai saldo kredit
                raise ValueError(f"{label} menolak {payload.get('model')}: saldo kredit tidak cukup (HTTP 402). Isi saldo kredit "
                                 f"{label}, atau kosongkan SUMMARY_PEMERIKSA_MODEL supaya pemeriksaan memakai deepseek-v4-flash yang sudah termasuk paket")
            if r.status_code not in (429, 500, 502, 503, 504) or i == coba - 1:
                raise ValueError(f"{label} menolak permintaan (HTTP {r.status_code}). Hubungi Admin untuk memeriksa kuota dan pengaturannya")
        await asyncio.sleep(10 * (i + 1))


def png_halaman(pg, dpi, kotak=None):
    """Halaman -> PNG base64. Foto/pindaian yang menyimpan ukuran halaman dalam piksel (Gumindo 120gr Des: 2080 x 3066 pt) di-render
    setara A4: 200 dpi apa adanya = PNG 34 MB dan router menolaknya (HTTP 413). Halaman sampai A3 tidak diubah."""
    sisi = max(pg.rect.width, pg.rect.height)
    if sisi > 1300:
        dpi = max(36, round(dpi * 842 / sisi))
    return base64.b64encode(pg.get_pixmap(dpi=dpi, **({"clip": fitz.Rect(kotak)} if kotak else {})).tobytes("png")).decode()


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


async def _ocr_halaman(http, raw, i, kotak=None):
    """kotak = (x0, y0, x1, y1) potongan halaman: gambar kecil yang tertempel di halaman digital, dibaca 300 dpi."""
    with fitz.open(stream=raw, filetype="pdf") as doc:
        png = png_halaman(doc[i], 300 if kotak else OCR_DPI, kotak)
    isi = [{"role": "user", "content": [{"type": "text", "text": PERINTAH_OCR}, gambar(png)]}]
    alasan = None
    for effort in ("low", "none"):  # low dulu; habis token tanpa jawaban (Gondowangi 14 Des 2026) -> tanpa penalaran
        teks, alasan = await chat(http, model("ocr"), isi, effort=effort)
        if teks.strip():
            return teks
    raise ValueError(f"Halaman {i + 1} tidak terbaca ({alasan}). Coba lagi")


def tata_letak(pg):
    """Teks lapisan digital halaman dengan kolom tabel disejajarkan spasi (seperti pdftotext -layout): kata sebaris digabung
    menurut tinggi tengahnya; jarak lebar antar kata (> 1,5 huruf) = batas kolom, diganti spasi sampai posisi x-nya."""
    kata = [(fitz.Rect(w[:4]) * pg.rotation_matrix, w[4]) for w in pg.get_text("words")]
    if not kata:
        return ""
    huruf = sorted(r.width / len(t) for r, t in kata)[len(kata) // 2] or 1  # lebar satu huruf (median)
    baris = []
    for r, t in sorted(kata, key=lambda a: ((a[0].y0 + a[0].y1) / 2, a[0].x0)):
        tengah = (r.y0 + r.y1) / 2
        if baris and abs(baris[-1][0] - tengah) <= max(2.0, r.height * 0.35):
            baris[-1][1].append((r, t))
        else:
            baris.append([tengah, [(r, t)]])
    out = []
    for _, isi in baris:
        s, ujung = "", None
        for r, t in sorted(isi, key=lambda a: a[0].x0):
            kolom = int(round(r.x0 / huruf))
            if ujung is not None and r.x0 - ujung > 1.5 * huruf and kolom > len(s) + 1:
                s += " " * (kolom - len(s))
            elif s:
                s += " "
            s, ujung = s + t, r.x1
        out.append(s.rstrip())
    return "\n".join(out)


def teks_digital(pg):
    """Halaman PDF digital -> teks aslinya (TANDA_DIGITAL + tata_letak); None = halaman gambar/pindaian -> OCR.
    Digital = >= 50 huruf teks, gambar menutup < 10% halaman (logo; gambar besar bisa berisi tabel yang tak ada di lapisan
    teks), dan teks bukan sampah font (U+FFFD / area pribadi)."""
    mentah = pg.get_text().strip()
    if len(mentah) < 50:
        return None
    if sum(abs(fitz.Rect(g["bbox"]) & pg.rect) for g in pg.get_image_info()) >= 0.10 * abs(pg.rect):
        return None
    if sum(1 for c in mentah if c == "\ufffd" or "\ue000" <= c <= "\uf8ff") > 0.02 * len(mentah):
        return None
    return TANDA_DIGITAL + tata_letak(pg)


def gambar_tertempel(pg):
    """Gambar di badan halaman digital yang bisa berisi tabel -> [(kotak, baris teks tepat di atasnya)]. Tabel diskon per grade JRM
    URC 026 adalah gambar 31% x 8% halaman: tidak ada di lapisan teks, jadi hilang dari teks_digital. Logo kop (di 12% teratas) dan
    tanda tangan/stempel (lebar < 25% halaman) dilewati."""
    w, h = pg.rect.width, pg.rect.height
    out = []
    for g in pg.get_image_info():
        r = fitz.Rect(g["bbox"]) & pg.rect
        if r.is_empty or r.y0 < 0.12 * h or r.width < 0.25 * w or r.height < 0.03 * h:
            continue
        atas = [(b[3], b[4]) for b in pg.get_text("blocks") if b[6] == 0 and b[3] <= r.y0 + 5 and b[4].strip()]
        out.append(((r.x0, r.y0, r.x1, r.y1), max(atas)[1].strip().splitlines()[-1][:120] if atas else ""))
    return out


async def ocr_teks(http, raw):
    """Teks per halaman (penyedia router). Halaman PDF digital memakai teks aslinya (tanpa model, angka pasti benar);
    halaman gambar/pindaian lewat OCR chat. Cache OCR PER HALAMAN: halaman yang sudah terbaca tidak dibayar lagi walau
    halaman lain gagal; jalur Summary lama dan Summary Program berbagi cache yang sama."""
    with fitz.open(stream=raw, filetype="pdf") as doc:
        digital = [teks_digital(pg) for pg in doc]
        tempel = [gambar_tertempel(pg) if t is not None else [] for pg, t in zip(doc, digital)]
    sidik = [model("ocr"), OCR_DPI, hashlib.sha256(PERINTAH_OCR.encode()).hexdigest(), hashlib.sha256(raw).hexdigest()]
    store = JsonStore("summary-program-v1")

    async def baca(i, kotak=None):
        k = hashlib.sha256(json.dumps(["ocr-halaman", *sidik, i, *([list(kotak)] if kotak else [])]).encode()).hexdigest()
        if (ada := store.get(k)) is not None:
            return ada
        teks = await _ocr_halaman(http, raw, i, kotak)
        store[k] = teks
        return teks

    async def satu(i):
        if digital[i] is None:
            return await baca(i)
        isi = await asyncio.gather(*(baca(i, kotak) for kotak, _ in tempel[i]))
        return digital[i] + "".join(f"\n[GAMBAR TERTEMPEL di halaman ini, hasil OCR; letaknya tepat di bawah teks \"{atas}\"]\n{t}\n"
                                    for (_, atas), t in zip(tempel[i], isi))
    return list(await asyncio.gather(*(satu(i) for i in range(len(digital)))))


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
