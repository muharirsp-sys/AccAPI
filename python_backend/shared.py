# Tujuan: Menyediakan konfigurasi, state, dan helper bersama untuk runtime FastAPI.
# Caller: main.py dan routers/*.py; modul ini tidak mengimpor main/routers agar tidak circular.
# Dependensi: FastAPI, pandas/openpyxl, konfigurasi environment, dan modul domain backend.
# Main Functions: Helper dokumen/pembayaran/laporan; Summary memakai key-value SQLite atomik dan owner.
# Side Effects: Membaca/menulis data runtime, file hasil, cache, dan melakukan integrasi eksternal.

from fastapi import FastAPI, UploadFile, File, Request, Form, Response, Cookie, BackgroundTasks
from fastapi.responses import HTMLResponse, FileResponse, JSONResponse, RedirectResponse, ORJSONResponse
import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
import pandas as pd
import asyncio
import io, os, re, uuid, json, math, base64, hashlib, hmac, time, zipfile, copy, mimetypes, random
from dotenv import load_dotenv
load_dotenv(override=False)
import traceback
import xml.etree.ElementTree as ET
# Modul determinisme Summary Program (FASE 1-4): cache OCR, parser tier posisional,
# resolusi varian tabel, correction store stable-key. Lihat SYSTEM_MAP.md.
from variant_resolver import load_variant_mapping, resolve_variant
from priskila_matcher import load_rules
from correction_store import load_corrections as load_stable_corrections, apply_corrections as apply_stable_corrections, save_correction, correction_key
from tier_parser import regroup_rows_by_tier
from golden_store import canonical_signature, golden_check_and_freeze
from deterministic_output import enable_pdf_determinism, finalize_xlsx
from parse_cache import parse_cache_key, parse_cache_get, parse_cache_put
_VARIANT_MAPPING = load_variant_mapping()
# Kelompok yang aturannya MENGECUALIKAN dari program (mis. Casablanca Spray Cologne GLASS).
# Dikumpulkan sekali dari `exclude_kelompok` tiap aturan variant_mapping, dan distrip di AWAL
# pencocokan — bukan di akhir. Baris yang tak ter-explode dulu mengembalikan kode mentahnya,
# dan enam kode GLASS bocor ke klaim pada run live.
_VARIANT_QUALIFIERS = tuple(load_rules().get("variant_qualifiers", ()))


def _qualifier_of(item) -> frozenset:
    """Qualifier sub-lini (mis. SPORT) pada nama principle barang master; kosong untuk lini biasa."""
    kata = " ".join(str(item.get("principle") or "").split()).upper().split()
    return frozenset(q for q in _VARIANT_QUALIFIERS if q in kata)


_EXCLUDED_KELOMPOKS = {
    " ".join(str(_k).strip().split()).upper()
    for _rule in _VARIANT_MAPPING.values()
    for _k in _rule.get("exclude_kelompok", [])
}
from typing import List, Dict, Tuple, Optional, Set, Any
from collections import Counter
from urllib.parse import urlparse, unquote
from auth import (
    LoginRateLimiter,
    build_security_headers,
    enforce_non_default_auth_secret,
    is_production_env,
    login_rate_key,
    parse_bool_env,
)
from validator_engine import extract_pdf_text_safe, read_upload_file_limited
from payments import (
    lpb_upload_template_rows,
)
from principle_matcher import (
    normalize_principle_name,
    get_principle_match_key,
    find_best_match,
    build_normalized_key_map,
    generate_import_report,
)
try:
    import bcrypt as _bcrypt  # type: ignore
except Exception:
    _bcrypt = None

try:
    from argon2 import PasswordHasher as _Argon2Hasher  # type: ignore
    _ARGON2 = _Argon2Hasher()
except Exception:
    _ARGON2 = None

PATCH_VERSION = "v15"
PATCH_TITLE = "Channel lookup required + internal discount engine (expected internal + allocation)"

REQUIRED_MISSING_MSG = "Data Penjualan masih kosong tuh, upload dulu dong adiks-adiks/kakaks-kakaks"

# Nginx X-Accel-Redirect (optional)
USE_X_ACCEL = str(os.getenv("USE_X_ACCEL", "1")).strip().lower() in ["1", "true", "yes", "y"]
X_ACCEL_PREFIX = str(os.getenv("X_ACCEL_PREFIX", "/protected-downloads")).strip()

# Auth (no storage) - set via env
AUTH_USERS = str(os.getenv("AUTH_USERS", "admin:admin")).strip()
AUTH_SECRET = str(os.getenv("AUTH_SECRET", "dev-secret")).strip()
AUTH_COOKIE = str(os.getenv("AUTH_COOKIE", "dv_auth")).strip()
AUTH_TTL_SECONDS = int(os.getenv("AUTH_TTL_SECONDS", "43200"))  # 12 hours
AUTH_COOKIE_SECURE = str(os.getenv("AUTH_COOKIE_SECURE", "1")).strip().lower() in ["1", "true", "yes", "y"]
AUTH_COOKIE_SAMESITE = str(os.getenv("AUTH_COOKIE_SAMESITE", "strict")).strip().lower()
AUTH_PASSWORD_SCHEME = str(os.getenv("AUTH_PASSWORD_SCHEME", "auto")).strip().lower()
AUTH_PBKDF2_ITERATIONS = int(os.getenv("AUTH_PBKDF2_ITERATIONS", "260000"))
AUTH_BCRYPT_ROUNDS = int(os.getenv("AUTH_BCRYPT_ROUNDS", "12"))
CSRF_COOKIE = str(os.getenv("CSRF_COOKIE", "dv_csrf")).strip()
CSRF_COOKIE_SAMESITE = str(os.getenv("CSRF_COOKIE_SAMESITE", "lax")).strip().lower()
CSRF_TTL_SECONDS = int(os.getenv("CSRF_TTL_SECONDS", "7200"))
APP_ENV = str(os.getenv("APP_ENV", "development")).strip().lower()
APP_DEBUG = parse_bool_env(os.getenv("APP_DEBUG"), default=False)
# Audit F11: tarif PPN satu sumber (selaras lib/claim-workflow/calculations.ts yang parametrized).
PPN_RATE = float(os.getenv("PPN_RATE", "0.11"))
APP_IS_PRODUCTION = is_production_env(APP_ENV)
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BETTER_AUTH_DB_PATH = str(os.getenv("BETTER_AUTH_DB_PATH", os.path.join(BASE_DIR, "..", "sqlite.db"))).strip()
LOGIN_BG_PATH = os.path.join(BASE_DIR, "login page", "bg.png")
AUTH_USERS_JSON = str(os.getenv("AUTH_USERS_JSON", os.path.join(BASE_DIR, "users.json"))).strip()
AUTH_ADMINS = set([u.strip() for u in str(os.getenv("AUTH_ADMINS", "admin")).split(",") if u.strip()])
AUTH_FINANCE = set([u.strip() for u in str(os.getenv("AUTH_FINANCE", "")).split(",") if u.strip()])
FAVICON_PATH = str(os.getenv("FAVICON_PATH", os.path.join(os.path.dirname(os.path.abspath(__file__)), "favicon.png"))).strip()
AUDIT_LOG_PATH = str(os.getenv("AUDIT_LOG_PATH", os.path.join(BASE_DIR, "data", "audit_log.jsonl"))).strip()
ERROR_LOG_PATH = str(os.getenv("ERROR_LOG_PATH", os.path.join(BASE_DIR, "data", "error_log.jsonl"))).strip()
PAYMENTS_DB_PATH = str(os.getenv("PAYMENTS_DB_PATH", os.path.join(BASE_DIR, "data", "payments.json"))).strip()
PAYMENTS_FILES_DIR = str(os.getenv("PAYMENTS_FILES_DIR", os.path.join(BASE_DIR, "output", "payments"))).strip()
PAYMENTS_PROOFS_DIR = str(os.getenv("PAYMENTS_PROOFS_DIR", os.path.join(PAYMENTS_FILES_DIR, "proofs"))).strip()
# Master rekening principal tinggal di volume data (sama dengan payments.json), bukan lapisan image: *.xlsx tidak ikut image CI
# (gitignore, repo publik), jadi master di BASE_DIR hilang tiap deploy — 9 Des 2026 produksi memuat 0 principal dan semua SPPD
# Bank Panin ditolak. Lokasi lama hanya dipakai bila yang baru belum ada (salinan lokal pengembang).
_BANK_DATA_BARU = os.path.join(BASE_DIR, "data", "Data No Rekening Principle.xlsx")
_BANK_DATA_LAMA = os.path.join(BASE_DIR, "Data No Rekening Principle.xlsx")
BANK_DATA_PATH = str(os.getenv("BANK_DATA_PATH") or (
    _BANK_DATA_LAMA if os.path.exists(_BANK_DATA_LAMA) and not os.path.exists(_BANK_DATA_BARU) else _BANK_DATA_BARU)).strip()
SPPD_TEMPLATE_PATH = str(os.getenv("SPPD_TEMPLATE_PATH", os.path.join(BASE_DIR, "SPPD TGL 24 FEBRUARI 2026.docx"))).strip()
MAX_EXCEL_UPLOAD_BYTES = int(os.getenv("MAX_EXCEL_UPLOAD_BYTES", str(15 * 1024 * 1024)))
MAX_PROOF_UPLOAD_BYTES = int(os.getenv("MAX_PROOF_UPLOAD_BYTES", str(8 * 1024 * 1024)))
MAX_PDF_UPLOAD_BYTES = int(os.getenv("MAX_PDF_UPLOAD_BYTES", str(12 * 1024 * 1024)))
MAX_PDF_OCR_PAGES = int(os.getenv("MAX_PDF_OCR_PAGES", "8"))
MAX_PDF_OCR_TIMEOUT_SECONDS = int(os.getenv("MAX_PDF_OCR_TIMEOUT_SECONDS", "20"))
MAX_PDF_OCR_PAGE_TIMEOUT_SECONDS = int(os.getenv("MAX_PDF_OCR_PAGE_TIMEOUT_SECONDS", "4"))
LOGIN_MAX_FAILED_ATTEMPTS = int(os.getenv("LOGIN_MAX_FAILED_ATTEMPTS", "5"))
LOGIN_FAILED_WINDOW_SECONDS = int(os.getenv("LOGIN_FAILED_WINDOW_SECONDS", "300"))
LOGIN_LOCKOUT_SECONDS = int(os.getenv("LOGIN_LOCKOUT_SECONDS", "300"))

PERMISSION_MODULES = [
    "dashboard",
    "order",
    # Web Sales: izin terpisah dari `order`. Sales TIDAK boleh dapat `order.create`
    # karena POST /orders internal menerima harga dari klien.
    "websales",
    "api_wrapper",
    "payments",
    "sppd",
    "finance",
    "principles",
    # Ada di registry Next (lib/rbac/registry.ts) dan dicek routers/master_barang.py. Tanpa
    # entri ini izin group-nya dibuang diam-diam oleh normalize_permissions -> hanya admin lolos.
    "master_barang",
    # Dicek routers/laporan_harian.py (22 Des 2026); aksi `send`-nya ada di PERMISSION_ACTIONS.
    "laporan_harian",
    "summary",
    "validator",
    "users",
]
PERMISSION_ACTIONS = [
    "view",
    "create",
    "edit",
    "update",
    "delete",
    "upload",
    "export",
    "submit",
    "execute",
    "edit_settings",
    "upload_excel",
    "generate",
    "download",
    "approve",
    "transfer",
    "upload_proof",
    "post_accurate",
    "retry_post",
    "resolve_unknown",
    "override_duplicate",
    "repost_payment",
    "run",
    "email",
    "sync",
    "manage",
    "send",
    # order.robot_dome (3 Des 2026): kunci kapabilitas robot Heinz yang menulis di Dome; ditegakkan Next.js, tidak dicek FastAPI.
    # Didaftarkan supaya normalize_permissions tidak membuangnya diam-diam (test_rbac_parity).
    "robot_dome",
    # S7-1b: lima aksi users granular dipensiunkan (KUNCI_PENSIUN lib/rbac/registry.ts, diganti users.manage) — tidak pernah
    # dicek FastAPI; kini dibuang normalize_permissions bersama kunci tak dikenal lain.
]

if APP_IS_PRODUCTION:
    enforce_non_default_auth_secret(AUTH_SECRET)

LOGIN_LIMITER = LoginRateLimiter(
    max_attempts=LOGIN_MAX_FAILED_ATTEMPTS,
    window_seconds=LOGIN_FAILED_WINDOW_SECONDS,
    cooldown_seconds=LOGIN_LOCKOUT_SECONDS,
)

PATCH_NOTES_HTML = r"""
<div class="rounded-2xl bg-[#EFEFEF] border border-[#8A4703] shadow-lg overflow-hidden">
  <div class="p-5 border-b border-[#8A4703]">
    <div class="flex items-start justify-between gap-3">
      <div>
        <div class="text-xs uppercase tracking-widest text-[#1D1F1E]">Patch Notes</div>
        <div class="text-lg font-semibold text-[#1D1F1E]">PATCH v15</div>
        <div class="mt-1 text-sm text-[#1D1F1E]">Channel lookup + hitung diskon Internal (Expected_Internal + FixClaim_Internal).</div>
      </div>
      <div class="shrink-0 rounded-xl px-3 py-2 bg-[#BD7401] text-[#EFEFEF] text-xs font-semibold">
        Engine + UI
      </div>
    </div>
  </div>

  <div class="p-5 space-y-4">
    <div class="rounded-xl bg-[#EFEFEF] border border-[#8A4703] p-4">
      <div class="text-sm font-semibold text-[#1D1F1E]">Yang berubah di v15</div>
      <ul class="mt-2 text-sm text-[#1D1F1E] list-disc pl-5 space-y-1">
        <li><b>Internal aktif</b>: jika dataset diskon internal diupload, engine akan hitung <code>Expected_Internal</code>.</li>
        <li><b>Alokasi claim</b>: Actual discount mengikuti urutan diskon di <code>MDSTRING</code> untuk
          menentukan porsi <code>FixClaim_Pabrik</code> / <code>FixClaim_Internal</code>; sisanya <code>TanpaTuan</code>.
        </li>
        <li><b>Rule internal</b>: match by <code>CHANNEL</code> (hasil lookup SUB), optional by <code>SUB</code> dan <code>KODE_BARANG</code>, tier by <code>MIN_GROSS/MAX_GROSS</code>.</li>
        <li>Dataset internal tetap optional (kalau kosong, Expected_Internal=0).</li>
      </ul>
    </div>
  </div>
</div>
"""

# ----- Background Jobs Storage -----
# In a real enterprise app, use Redis/Celery. For now, in-memory dict mapped by job_id.
BACKGROUND_JOBS: Dict[str, Dict[str, Any]] = {}

# CORS allowlist — hanya origin frontend yang sah yang boleh memanggil API dengan
# credentials. Mengganti pola lama `allow_origin_regex="^https?://.*$"` yang
# mengizinkan SEMUA origin (celah pencurian data lintas-situs saat digabung
# allow_credentials=True).
# Sumber origin (prioritas): env CORS_ORIGINS (pisahkan koma) > NEXT_PUBLIC_APP_URL
# > localhost dev. Origin lokal dikunci ke http://localhost:3000 agar cookie
# auth tidak pecah karena campur localhost/127.0.0.1 atau port dev lain.
_cors_env = str(os.getenv("CORS_ORIGINS", "")).strip()
if _cors_env:
    CORS_ALLOWED_ORIGINS = [o.strip() for o in _cors_env.split(",") if o.strip()]
else:
    CORS_ALLOWED_ORIGINS = [
        o for o in [
            str(os.getenv("NEXT_PUBLIC_APP_URL", "")).strip(),
            "http://localhost:3000",
        ] if o
    ]

def is_allowed_cors_origin(origin: str) -> bool:
    try:
        parsed = urlparse(origin)
    except Exception:
        return False
    host = str(parsed.hostname or "").strip().lower()
    is_local = host in {"localhost", "127.0.0.1", "0.0.0.0"}
    return (not is_local) or origin == "http://localhost:3000"

CORS_ALLOWED_ORIGINS = [o for o in CORS_ALLOWED_ORIGINS if is_allowed_cors_origin(o)]
# Dedup sambil menjaga urutan.
CORS_ALLOWED_ORIGINS = list(dict.fromkeys(CORS_ALLOWED_ORIGINS))

# ---------------------------
# Helpers
# ---------------------------
def s(x) -> str:
    if pd.isna(x):
        return ""
    return str(x).strip()

def norm(x) -> str:
    return s(x).upper()

def ensure_col(df: pd.DataFrame, col: str, default):
    if col not in df.columns:
        df[col] = default
    return df

def to_float_series(df: pd.DataFrame, cols: List[str]):
    for c in cols:
        df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0.0)
    return df

def _parse_number_core(t: str) -> Optional[float]:
    """Inti parse_number_id atas teks non-kosong: float, atau None bila tak terbaca."""
    # Prefix mata uang dibuang UTUH dulu: "Rp.5000" dulu menyisakan ".5000" -> 0.5 (review c4c11927).
    t = re.sub(r"(?i)(rp|idr)\.?", "", t)
    t = re.sub(r"[^0-9\.\,\-]", "", t)
    t = re.sub(r"[,.]-+$", "", t)  # "1.250.000,-" = rupiah tanpa sen
    # Tanda dipisah DULU: "-1.000" dulu terbaca -1.0 (grup "-1" gagal isdigit -> float("-1.000")).
    sign = -1.0 if t.startswith("-") else 1.0
    t = t[1:] if sign < 0 else t
    if "-" in t:
        return None  # "--5", "-Rp-5": dua tanda = tak terbaca, bukan +5

    v = _inti_angka(t)
    return None if v is None else sign * v


# S6-0c 7d — satu aturan dengan lib/insentif-sales-excel.ts (intiAngka): pemisah ribuan HANYA bila kepala kelompoknya 1-3 digit
# tanpa nol depan. Dulu "1250000.000" = 1,25 miliar dan "0.125"/"0,125" = 125 (satu pemisah + 3 digit selalu dianggap ribuan).
_DIGIT = re.compile(r"[0-9]+")
_RIBUAN = {".": re.compile(r"[1-9][0-9]{0,2}(?:\.[0-9]{3})+"), ",": re.compile(r"[1-9][0-9]{0,2}(?:,[0-9]{3})+")}


def _inti_angka(b: str) -> Optional[float]:
    """Badan angka tanpa tanda/prefix (hanya digit . ,) -> float, atau None bila pengelompokannya tidak sah."""
    if _DIGIT.fullmatch(b):
        return float(b)
    if "." in b and "," in b:
        # Dua jenis pemisah => separator TERAKHIR adalah desimal (AM-018): "1.234,56" (ID) dan "250,000.00" (EN).
        dec = "," if b.rfind(",") > b.rfind(".") else "."
        grp = "." if dec == "," else ","
        i = b.rfind(dec)
        bulat, pecahan = b[:i], b[i + 1:]
        if not _DIGIT.fullmatch(pecahan) or not (_DIGIT.fullmatch(bulat) or _RIBUAN[grp].fullmatch(bulat)):
            return None
        return float(bulat.replace(grp, "") + "." + pecahan)
    sep = "." if "." in b else ","
    if _RIBUAN[sep].fullmatch(b):
        return float(b.replace(sep, ""))
    bagian = b.split(sep)
    if len(bagian) == 2 and all(_DIGIT.fullmatch(x) for x in bagian):
        return float(bagian[0] + "." + bagian[1])  # satu pemisah tanpa pola ribuan = desimal: "204,8", "0,125"
    return None


def parse_number_id(x) -> float:
    """Longgar (read model / nilai tersimpan): kosong, None, NaN dan tak terbaca = 0.0.
    Untuk input UANG dari pengguna/berkas pakai parse_number_strict (AM-044)."""
    if x is None or (isinstance(x, float) and pd.isna(x)):
        return 0.0
    if isinstance(x, (int, float)) and not pd.isna(x):
        return float(x)

    t = str(x).strip()
    if t == "":
        return 0.0
    v = _parse_number_core(t)
    return 0.0 if v is None else v


# Kontrak sumber (D.22): rupiah Indonesia. Hanya minus, prefix Rp/IDR, digit, pemisah . , spasi dan
# sufiks ",-". Huruf lain, tanda kurung (negatif akuntansi yang dulu terbaca POSITIF) = invalid.
# [0-9], bukan \d: \d Unicode menerima digit lebar-penuh ("1２3") yang lalu dibuang inti -> 13.
_STRICT_MAX_LEN = 40
_STRICT_NUMBER = re.compile(r"^-?\s*(?:rp\.?|idr)?\s*-?\s*[0-9][0-9.,\s]*(?:,-)?$", re.I)


def parse_number_strict(x, field: str = "angka") -> float:
    """AM-044 (H07): parse_number_id untuk jalur UANG — nonempty invalid -> ValueError, bukan 0.
    Kosong / None / NaN sel kosong / "-" tunggal = 0.0 (kebijakan blank lama field ini).
    Satu pemisah + tepat 3 digit = ribuan ("1.234" = "1,234" = 1234), sesuai konvensi rupiah."""
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return 0.0
    if isinstance(x, bool):
        raise ValueError(f"{field} bukan angka: {x!r}")
    if isinstance(x, (int, float)):
        if not math.isfinite(x):
            raise ValueError(f"{field} tidak valid: {x!r}")
        return float(x)
    t = str(x).strip()
    if t in ("", "-"):
        return 0.0
    # ReDoS (peninjau A, S6-0c): `\s*` berdempetan di _STRICT_NUMBER backtracking kubik ("-" + 800 spasi + "x" = 1,3 s).
    # Nominal rupiah terpanjang yang masuk akal ("Rp 1.250.000.000.000,-") < 25 karakter: yang lebih panjang bukan angka.
    if len(t) > _STRICT_MAX_LEN:
        raise ValueError(f"{field} tidak valid: terlalu panjang ({len(t)} karakter)")
    one_sign = re.sub(r",-$", "", t).count("-") <= 1  # "-Rp-5" dua tanda = positif diam-diam
    v = _parse_number_core(t) if one_sign and _STRICT_NUMBER.match(t) else None
    if v is None or not math.isfinite(v):
        raise ValueError(f"{field} tidak valid: {t!r}")
    return v

def packaging_to_int(packaging: str) -> int:
    packaging = s(packaging).upper()
    m = re.search(r"(\d+)", packaging)
    return int(m.group(1)) if m else 1

def qty_in_unit(row: pd.Series, unit: str) -> float:
    unit = norm(unit)
    qty = float(row.get("QTY", 0) or 0.0)
    qtypcs = float(row.get("QTYPCS", 0) or 0.0)
    u = norm(row.get("UNIT", ""))
    pack = packaging_to_int(row.get("PACKAGING", "")) or 1

    if unit == "PCS":
        if qtypcs > 0:
            return qtypcs
        if u in ["CTN", "KRT"]:
            return qty * float(pack)
        return qty

    if unit in ["CTN", "KRT"]:
        if u in ["CTN", "KRT"]:
            return qty
        pcs = qtypcs if qtypcs > 0 else qty
        return float(pcs) / float(pack)

    return qty

def parse_pct_chain(value: str) -> List[float]:
    value = s(value)
    if not value:
        return []
    parts = re.split(r"\s*\+\s*", value.replace("%", ""))
    out: List[float] = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        try:
            out.append(float(p))
        except:
            pass
    return out

def parse_mdstring_pct(md: str) -> List[float]:
    md = s(md)
    if not md:
        return []
    nums = re.findall(r"(-?\d+(?:\.\d+)?)\s*%", md)
    if not nums:
        return parse_pct_chain(md)
    out = []
    for n in nums:
        try:
            out.append(float(n))
        except:
            pass
    return out

def normalize_pct_list(pcts) -> List[float]:
    if pcts is None:
        return []
    if isinstance(pcts, str):
        raw = parse_pct_chain(pcts)
    elif isinstance(pcts, (list, tuple, set)):
        raw = list(pcts)
    else:
        raw = [pcts]
    out: List[float] = []
    for p in raw:
        try:
            f = float(p)
        except:
            continue
        if abs(f) < 1e-9:
            continue
        out.append(round(f, 4))
    return out

def fmt_pct(p: float) -> str:
    if abs(p - round(p)) < 1e-6:
        return str(int(round(p)))
    return f"{p:.2f}".rstrip("0").rstrip(".")

def pct_list_str(pcts: List[float]) -> str:
    if not pcts:
        return ""
    return "+".join([fmt_pct(p) for p in pcts])

def pct_diff(md_parts: List[float], elig_parts: List[float]) -> Tuple[List[float], List[float]]:
    remaining = list(elig_parts)
    matched: List[float] = []
    missing: List[float] = []
    for p in md_parts:
        found = False
        for i, ep in enumerate(remaining):
            if abs(ep - p) < 1e-6:
                found = True
                matched.append(p)
                remaining.pop(i)
                break
        if not found:
            missing.append(p)
    return matched, missing

def fmt_metric(value: float, unit: str = "") -> str:
    v = float(value or 0.0)
    u = norm(unit)
    if u in ["PCS", "CTN", "KRT"]:
        return str(int(round(v)))
    if u == "GROSSAMOUNT":
        return f"{v:,.0f}"
    return f"{v:.2f}".rstrip("0").rstrip(".")

def find_favicon_path() -> Optional[str]:
    path = s(FAVICON_PATH)
    if not path:
        return None
    if os.path.isdir(path):
        for name in ["favicon.ico", "favicon.png", "favicon.jpg", "favicon.jpeg"]:
            p = os.path.join(path, name)
            if os.path.exists(p):
                return p
        return None
    if os.path.exists(path):
        return path
    for ext in [".ico", ".png", ".jpg", ".jpeg"]:
        p = path + ext
        if os.path.exists(p):
            return p
    return None

def favicon_media_type(path: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    if ext == ".ico":
        return "image/x-icon"
    if ext == ".png":
        return "image/png"
    if ext in [".jpg", ".jpeg"]:
        return "image/jpeg"
    return "application/octet-stream"

def extract_pdf_text(pdf_bytes: bytes) -> str:
    return extract_pdf_text_safe(
        pdf_bytes=pdf_bytes,
        max_pdf_bytes=MAX_PDF_UPLOAD_BYTES,
        max_pages=MAX_PDF_OCR_PAGES,
        total_timeout_seconds=MAX_PDF_OCR_TIMEOUT_SECONDS,
        per_page_ocr_timeout_seconds=MAX_PDF_OCR_PAGE_TIMEOUT_SECONDS,
    )

def normalize_ocr_text(text: str) -> str:
    # basic cleanup for OCR noise
    t = text.replace("\u2013", "-").replace("\u2014", "-")
    t = re.sub(r"[ \t]+", " ", t)
    return t

def find_line_with_pattern(lines: List[str], pattern: str) -> Optional[str]:
    for line in lines:
        if re.search(pattern, line, flags=re.IGNORECASE):
            return line
    return None

def parse_gumindo_program(text: str, list_mode: str) -> Dict[str, str]:
    raw = normalize_ocr_text(text)
    lines = [s(l) for l in raw.splitlines() if s(l)]

    surat_program = ""
    nama_program = ""
    for line in lines:
        m = re.search(r"\b\d{3,4}/[A-Z0-9]+/[A-Z0-9]+/[A-Z0-9]+/\d{2}\b", line, flags=re.IGNORECASE)
        if m:
            surat_program = m.group(0)
            tail = s(line.replace(surat_program, ""))
            if tail:
                nama_program = tail
            break

    periode = ""
    bulan = "(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)"
    for line in lines:
        if re.search(bulan, line, flags=re.IGNORECASE):
            periode = line
            break

    channel = ""
    for line in lines:
        if re.search(r"\b(GT|MT)\b", line, flags=re.IGNORECASE):
            channel = line
            break

    mekanisme_line = find_line_with_pattern(lines, r"Gramasi")
    if not mekanisme_line:
        mekanisme_line = find_line_with_pattern(lines, r"\bgr\b")

    mekanisme_text = ""
    mech_idx = None
    for i, line in enumerate(lines):
        if re.search(r"\bGramasi\b", line, flags=re.IGNORECASE):
            mech_idx = i
            break
    if mech_idx is None:
        for i, line in enumerate(lines):
            if re.search(r"\bgr\b", line, flags=re.IGNORECASE):
                mech_idx = i
                break

    if mech_idx is not None:
        block_lines = []
        for j in range(mech_idx, min(mech_idx + 6, len(lines))):
            line = lines[j]
            if j > mech_idx:
                if re.search(r"klaim.*mencantum|mencantum.*klaim", line, flags=re.IGNORECASE):
                    break
                if re.match(r"^\d+\s+", line):
                    if re.search(r"Surat|Cover|Klaim|Invoice|Harga|Tembusan|Rekap|Proses|Mengirim|Return", line, flags=re.IGNORECASE):
                        break
                if re.search(r"Demikian|Hormat|Tangerang|Terima kasih", line, flags=re.IGNORECASE):
                    break
            block_lines.append(line)
        mekanisme_text = " ".join(block_lines).strip()
    elif mekanisme_line:
        mekanisme_text = mekanisme_line.strip()

    gramasi = ""
    kelompok_barang = ""
    variant = ""
    ketentuan = ""
    benefit = ""

    def extract_ketentuan_benefit_lists(src: str) -> Tuple[List[str], List[str]]:
        if not src:
            return ([], [])
        t = normalize_ocr_text(src)
        t = re.sub(r"[=<>]", " ", t)
        t = re.sub(r"(ctn|krt|pcs)[\.\,]", r"\1", t, flags=re.IGNORECASE)
        t = re.sub(r"(ctn|krt|pcs)\s*u\s*p", r"\1 up", t, flags=re.IGNORECASE)
        t = re.sub(r"(ctn|krt|pcs)\s*up", r"\1 up", t, flags=re.IGNORECASE)

        unit_pat = r"(ctn|krt|pcs)"
        ketentuan_list = []
        ket_re = re.compile(
            r"(?:>=|=>|=|>|<)?\s*(\d+)\s*-\s*(\d+)\s*" + unit_pat + r"\b|(?:>=|=>|=|>|<)?\s*(\d+)\s*" + unit_pat + r"\s*(?:up|\+|ke\s*atas)\b",
            flags=re.IGNORECASE,
        )
        for m in ket_re.finditer(t):
            if m.group(1) and m.group(2) and m.group(3):
                ketentuan_list.append(f"{m.group(1)}-{m.group(2)} {m.group(3).lower()}")
            elif m.group(4) and m.group(5):
                ketentuan_list.append(f"{m.group(4)} {m.group(5).lower()} up")

        rp_vals = []
        for m in re.finditer(r"R\s*P\.?\s*([0-9][0-9\.\,]*)", t, flags=re.IGNORECASE):
            val = s(m.group(1))
            if val:
                rp_vals.append("Rp " + val)

        return (ketentuan_list, rp_vals)

    if mekanisme_text:
        mg = re.search(r"(\d+)\s*gr", mekanisme_text, flags=re.IGNORECASE)
        if mg:
            gramasi = mg.group(1) + " gr"
        after_gr = ""
        if mg:
            after_gr = mekanisme_text[mg.end():].strip()
        mword = re.search(r"\b([A-Za-z][A-Za-z0-9\-]+)\b", after_gr)
        if mword:
            kelompok_barang = mword.group(1)

        if "all variant" in s(nama_program).lower() or "all variant" in s(mekanisme_text).lower():
            variant = "All Variant"

        ket_list, ben_list = extract_ketentuan_benefit_lists(mekanisme_text)
        ketentuan = ", ".join(ket_list) if ket_list else ""
        benefit = ", ".join(ben_list) if ben_list else ""

        if not ketentuan or not benefit:
            rp_parts = re.split(r"\bRp\b", mekanisme_text, flags=re.IGNORECASE)
            if len(rp_parts) > 1:
                if not ketentuan:
                    ketentuan = s(rp_parts[0].replace("Gramasi", ""))
                if not benefit:
                    rp_vals = []
                    for part in rp_parts[1:]:
                        val = s(re.split(r"\s", part, maxsplit=1)[0])
                        if val:
                            rp_vals.append("Rp " + val)
                    if rp_vals:
                        benefit = " / ".join(rp_vals)

    mech_block = ""
    if not ketentuan or not benefit:
        m_start = re.search(r"mekan", raw, flags=re.IGNORECASE)
        if m_start:
            tail = raw[m_start.start():]
            m_end = re.search(r"klaim", tail, flags=re.IGNORECASE)
            mech_block = tail[:m_end.start()] if m_end else tail
        k2, b2 = extract_ketentuan_benefit_lists(mech_block)
        if not ketentuan:
            ketentuan = ", ".join(k2) if k2 else ""
        if not benefit:
            benefit = ", ".join(b2) if b2 else ""

    if not ketentuan or not benefit:
        k3, b3 = extract_ketentuan_benefit_lists(raw)
        if not ketentuan:
            ketentuan = ", ".join(k3) if k3 else ""
        if not benefit:
            benefit = ", ".join(b3) if b3 else ""

    ket_list_final, ben_list_final = extract_ketentuan_benefit_lists(mekanisme_text)
    if not ket_list_final and not ben_list_final:
        ket_list_final, ben_list_final = extract_ketentuan_benefit_lists(mech_block)
    if not ket_list_final and not ben_list_final:
        ket_list_final, ben_list_final = extract_ketentuan_benefit_lists(raw)

    syarat_claim = ""
    idx = None
    for i, line in enumerate(lines):
        if re.search(r"klaim.*mencantum", line, flags=re.IGNORECASE):
            idx = i
            break
    if idx is not None:
        syarat_lines = []
        for j in range(idx + 1, len(lines)):
            if re.search(r"Demikian|Hormat|Tangerang|Terima kasih", lines[j], flags=re.IGNORECASE):
                break
            if len(lines[j]) < 2:
                continue
            syarat_lines.append(lines[j])
        syarat_claim = "; ".join(syarat_lines)

    result = {
        "Surat Program": surat_program,
        "Nama Program": nama_program,
        "GT / MT": channel,
        "ADA LIST / TANPA LIST": list_mode,
        "Periode": periode,
        "Kelompok Barang": kelompok_barang,
        "Variant": variant,
        "Gramasi": gramasi,
        "Ketentuan Pengambilan": ketentuan,
        "Benefit": benefit,
        "Syarat Claim": syarat_claim,
        "Update": pd.Timestamp.today().strftime("%d-%m-%Y"),
        "Keterangan": "",
        "_KET_LIST": ket_list_final,
        "_BEN_LIST": ben_list_final,
    }
    return result

def build_summary_rows(text: str, list_mode: str, template: str) -> List[Dict[str, str]]:
    if template == "GUMINDO":
        base = parse_gumindo_program(text, list_mode)
        ket_list = base.pop("_KET_LIST", []) or []
        ben_list = base.pop("_BEN_LIST", []) or []
        if ket_list or ben_list:
            max_len = max(len(ket_list), len(ben_list))
            rows = []
            for i in range(max_len):
                row = dict(base)
                row["No."] = i + 1
                row["Ketentuan Pengambilan"] = ket_list[i] if i < len(ket_list) else ""
                row["Benefit"] = ben_list[i] if i < len(ben_list) else ""
                rows.append(row)
            return rows
        base["No."] = 1
        return [base]
    return []

def write_summary_excel(rows: List[Dict[str, str]], out_path: str):
    cols = [
        "No.",
        "Surat Program",
        "Nama Program",
        "GT / MT",
        "ADA LIST / TANPA LIST",
        "Periode",
        "Kelompok Barang",
        "Variant",
        "Gramasi",
        "Ketentuan Pengambilan",
        "Benefit",
        "Syarat Claim",
        "Update",
        "Keterangan",
    ]
    df = pd.DataFrame(rows, columns=cols)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with pd.ExcelWriter(out_path, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name="SUMMARY")


def normalize_permissions(raw) -> Dict[str, Set[str]]:
    perms: Dict[str, Set[str]] = {}
    if isinstance(raw, str):
        raw_text = s(raw)
        if not raw_text:
            return {}
        try:
            raw = json.loads(raw_text)
        except Exception:
            raw = [item.strip() for item in raw_text.replace(";", ",").split(",") if item.strip()]
    if isinstance(raw, dict) and "__custom" in raw:
        raw = raw.get("permissions", {})
    if isinstance(raw, dict):
        for mod, actions in raw.items():
            mod = s(mod).lower()
            if mod not in PERMISSION_MODULES:
                continue
            acts: List[str] = []
            if isinstance(actions, str):
                acts = [a.strip() for a in actions.replace(",", " ").split()]
            elif isinstance(actions, (list, tuple, set)):
                acts = [s(a) for a in actions]
            for a in acts:
                a = s(a).lower()
                if a in PERMISSION_ACTIONS:
                    perms.setdefault(mod, set()).add(a)
        return perms
    if isinstance(raw, (list, tuple, set)):
        for item in raw:
            item = s(item)
            if not item:
                continue
            if ":" in item:
                mod, act = item.split(":", 1)
            elif "." in item:
                mod, act = item.split(".", 1)
            else:
                continue
            mod = s(mod).lower()
            act = s(act).lower()
            if mod in PERMISSION_MODULES and act in PERMISSION_ACTIONS:
                perms.setdefault(mod, set()).add(act)
    return perms

def parse_permission_profile(raw) -> Tuple[Dict[str, Set[str]], bool]:
    if raw is None:
        return ({}, False)
    parsed = raw
    if isinstance(raw, str):
        raw_text = s(raw)
        if not raw_text or raw_text == "{}":
            return ({}, False)
        try:
            parsed = json.loads(raw_text)
        except Exception:
            return (normalize_permissions(raw_text), True)
    if isinstance(parsed, dict) and parsed.get("__custom") is True:
        return (normalize_permissions(parsed.get("permissions", {})), True)
    if isinstance(parsed, dict) and parsed.get("__custom") is False:
        return ({}, False)
    perms = normalize_permissions(parsed)
    return (perms, bool(perms))



def get_auth_user_records() -> Dict[str, Dict[str, str]]:
    # ponytail: store kredensial paralel (users.json + env AUTH_USERS) dimatikan (#7).
    # Identitas & RBAC kini hanya dari Better Auth (sqlite.db user/session). Fungsi
    # dipertahankan agar pemanggil legacy aman; selalu kosong.
    return {}

def get_auth_user_map() -> Dict[str, str]:
    records = get_auth_user_records()
    return {u: s(info.get("password", "")) for u, info in records.items() if s(info.get("password", ""))}

def get_user_role(username: str) -> str:
    username = s(username)
    if not username:
        return "user"
    if username.startswith("betterauth|"):
        parts = username.split("|", 2)
        role = s(parts[1] if len(parts) > 1 else "").lower()
        if role in {"admin", "manager", "finance", "staff", "viewer"}:
            return role
        return "viewer"
    rec = get_auth_user_records().get(username)
    if rec:
        role = s(rec.get("role", ""))
        if role:
            return role
    if username in AUTH_ADMINS:
        return "admin"
    if username in AUTH_FINANCE:
        return "finance"
    return "user"

def _b64url_encode(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")

def _b64url_decode(sv: str) -> bytes:
    pad = "=" * (-len(sv) % 4)
    return base64.urlsafe_b64decode(sv + pad)

def _normalize_samesite(value: str) -> str:
    v = s(value).lower()
    if v in ["lax", "strict", "none"]:
        return v
    return "strict"


def _pbkdf2_hash(password: str, iterations: Optional[int] = None, salt: Optional[bytes] = None) -> str:
    iters = int(iterations or AUTH_PBKDF2_ITERATIONS)
    salt_bytes = salt or os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, iters)
    return f"pbkdf2${iters}${_b64url_encode(salt_bytes)}${_b64url_encode(dk)}"

def _pbkdf2_verify(password: str, stored: str) -> bool:
    parts = s(stored).split("$")
    if len(parts) != 4:
        return False
    try:
        iters = int(parts[1])
        salt = _b64url_decode(parts[2])
        expected = _b64url_decode(parts[3])
    except Exception:
        return False
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iters)
    return hmac.compare_digest(dk, expected)



def make_csrf_token() -> str:
    exp = int(time.time()) + int(CSRF_TTL_SECONDS)
    nonce = _b64url_encode(os.urandom(16))
    payload = f"{nonce}|{exp}"
    sig = hmac.new(AUTH_SECRET.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{_b64url_encode(payload.encode('utf-8'))}.{sig}"

def validate_csrf_token(token: str) -> bool:
    token = s(token)
    if not token or "." not in token:
        return False
    payload_b64, sig = token.split(".", 1)
    try:
        payload = _b64url_decode(payload_b64).decode("utf-8")
    except Exception:
        return False
    expected_sig = hmac.new(AUTH_SECRET.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        return False
    if "|" not in payload:
        return False
    _nonce, exp_s = payload.rsplit("|", 1)
    try:
        exp = int(exp_s)
    except Exception:
        return False
    return exp >= int(time.time())

def get_or_create_csrf_token(request: Request) -> str:
    token = s(request.cookies.get(CSRF_COOKIE, ""))
    if token and validate_csrf_token(token):
        return token
    return make_csrf_token()

def validate_csrf_request(request: Request, token: str) -> bool:
    token = s(token)
    cookie_token = s(request.cookies.get(CSRF_COOKIE, ""))
    if not token:
        return is_same_origin_request(request)
    if not validate_csrf_token(token):
        return False
    if cookie_token and hmac.compare_digest(token, cookie_token):
        return True
    # Fallback: allow signed token for same-origin requests to reduce false negatives
    # when browser cookies are stale/not yet synchronized.
    return is_same_origin_request(request)


def is_same_origin_request(request: Request) -> bool:
    host = s(request.headers.get("host", ""))
    if not host:
        return False
    host = host.lower()
    for hdr in ["origin", "referer"]:
        raw = s(request.headers.get(hdr, ""))
        if not raw:
            continue
        try:
            p = urlparse(raw)
        except Exception:
            return False
        src_host = s(p.netloc).lower()
        if not src_host:
            return False
        
        # Allow exact match
        if src_host == host:
            continue
            
        # Allow locked local frontend (localhost:3000) to call the local backend.
        src_hostname = src_host.split(":")[0] if ":" in src_host else src_host
        dst_hostname = host.split(":")[0] if ":" in host else host
        if src_host == "localhost:3000" and dst_hostname == "localhost":
            continue

        return False
    return True


# Audit F9/D4: verifikasi sesi via HTTP ke Next (/api/auth/verify) bila AUTH_VERIFY_URL
# di-set — wajib saat DB pindah dari file sqlite lokal (Postgres). Cache TTL 60s per token.
# AUTH_VERIFY_URL kosong = jalur lama (baca sqlite langsung), zero perubahan perilaku.
AUTH_VERIFY_URL = str(os.getenv("AUTH_VERIFY_URL", "")).strip()
_AUTH_VERIFY_CACHE: Dict[str, Tuple[float, Optional[str]]] = {}
# D4: permissions per email hasil verify — pengganti baca kolom user.permissions dari sqlite.
_AUTH_VERIFY_PERMS: Dict[str, Tuple[float, Any]] = {}
_AUTH_VERIFY_TTL = 60.0
_AUTH_VERIFY_PERMS_GRACE = 30.0  # izin > sesi: cek izin dalam request yang sesinya baru divalidasi tidak pernah kosong

def _verify_session_via_next(ba_token: str, raw_cookie: str) -> Optional[str]:
    import time
    cached = _AUTH_VERIFY_CACHE.get(ba_token)
    if cached and cached[0] > time.time():
        return cached[1]
    result: Optional[str] = None
    expires = time.time() + _AUTH_VERIFY_TTL
    try:
        import requests
        r = requests.get(AUTH_VERIFY_URL, headers={"cookie": raw_cookie}, timeout=5)
        if r.status_code not in (200, 401, 403):
            # 5xx/lainnya = verify sesaat gagal (mis. DB Next), BUKAN sesi invalid: jangan
            # di-cache, supaya satu gangguan tidak mengunci user selama TTL.
            print(f"[AUTH VERIFY] {AUTH_VERIFY_URL} HTTP {r.status_code}")
            return None
        data = r.json() if r.status_code == 200 else {}
        if data.get("ok"):
            role = s(data.get("role")).lower() or "viewer"
            if role not in {"admin", "manager", "finance", "staff", "viewer"}:
                role = "viewer"
            identity = s(data.get("email")).lower() or s(data.get("name"))
            result = f"betterauth|{role}|{identity}"
            if s(data.get("email")):
                # AM-010: izin EFEKTIF dari resolver Next (group otoritatif) bila tersedia.
                # ponytail: jalur `permissions` legacy hanya untuk Next lama saat deploy
                # tidak serempak; hapus setelah semua image Next mengirim effectivePermissions.
                if "effectivePermissions" in data:
                    effective = data["effectivePermissions"]
                    profile = {"__custom": True, "__effective": True,
                               "permissions": effective if isinstance(effective, list) else []}
                else:
                    profile = data.get("permissions")
                # Izin hidup sedikit lebih lama dari sesinya: selama sesi ter-cache valid, izinnya
                # pasti ada. Profil hilang/kedaluwarsa ditolak (fail-closed) di _effective_permissions.
                _AUTH_VERIFY_PERMS[s(data.get("email")).lower()] = (expires + _AUTH_VERIFY_PERMS_GRACE, profile)
    except Exception as e:
        print(f"[AUTH VERIFY] gagal panggil {AUTH_VERIFY_URL}: {e}")
        return None  # jangan cache kegagalan network — fallback sqlite di caller
    _AUTH_VERIFY_CACHE[ba_token] = (expires, result)
    return result


def _effective_permissions(username: str) -> Optional[Dict[str, Set[str]]]:
    """Izin efektif Next untuk identitas ini.

    None = jalur legacy sah (tanpa AUTH_VERIFY_URL, atau Next lama tanpa effectivePermissions).
    {}   = verify aktif tetapi tidak ada profil hidup -> tolak semua (fail-closed; dulu jatuh ke
           preset role, termasuk jalan pintas admin).
    """
    if not AUTH_VERIFY_URL or not s(username).startswith("betterauth|"):
        return None
    import time
    email = s(username.split("|", 2)[2] if username.count("|") >= 2 else "").lower()
    cached = _AUTH_VERIFY_PERMS.get(email)
    if not cached or cached[0] <= time.time():
        return {}
    profile = cached[1]
    if not (isinstance(profile, dict) and profile.get("__effective") is True):
        return None
    return normalize_permissions(profile.get("permissions", []))

def get_current_user(request: Request) -> Optional[str]:
    # ponytail: auth Python paralel dihapus (#7) — satu-satunya sumber identitas
    # adalah sesi Better Auth (cookie better-auth.session_token) divalidasi ke sqlite.db.

    # 2. Try Better-Auth SQLite Session
    ba_token = None
    raw_cookie = request.headers.get("cookie", "")
    if raw_cookie:
        for chunk in raw_cookie.split(";"):
            chunk = chunk.strip()
            if chunk.startswith("better-auth.session_token="):
                ba_token = unquote(chunk.split("=", 1)[1]).split(".")[0]
                break
            elif chunk.startswith("__Secure-better-auth.session_token="):
                ba_token = unquote(chunk.split("=", 1)[1]).split(".")[0]
                break

    # print(f"[DEBUG AUTH] Manual ba_token: {ba_token}")

    if ba_token and AUTH_VERIFY_URL:
        verified = _verify_session_via_next(ba_token, raw_cookie)
        if verified is not None:
            return verified
        # None = network error ATAU sesi invalid; utk sesi invalid cache menyimpan None
        # dan kita tetap coba fallback sqlite di bawah (aman: sqlite juga akan menolak).

    # D4: bila AUTH_VERIFY_URL aktif (DB utama = Postgres), file sqlite lokal stale —
    # JANGAN fallback ke sana (risiko sesi kadaluarsa/di-revoke tetap lolos). Deny saja.
    if ba_token and not AUTH_VERIFY_URL:
        try:
            import sqlite3
            db_path = BETTER_AUTH_DB_PATH
            if os.path.exists(db_path):
                conn = sqlite3.connect(db_path)
                c = conn.cursor()
                c.execute('''
                    SELECT user.email, user.name, COALESCE(user.role, 'viewer'), session.expiresAt
                    FROM session 
                    JOIN user ON session.userId = user.id 
                    WHERE session.token = ?
                ''', (ba_token,))
                row = c.fetchone()
                conn.close()
                if row:
                    email, name, role, expiresAt = row
                    import time
                    now = time.time()
                    exp = expiresAt / 1000.0 if expiresAt > 20000000000 else expiresAt
                    if exp > now:
                        role = s(role).lower() or "viewer"
                        if role not in {"admin", "manager", "finance", "staff", "viewer"}:
                            role = "viewer"
                        return f"betterauth|{role}|{s(email).lower() or s(name)}"
        except Exception as e:
            print(f"Error checking Better-Auth session: {e}")

    return None

def is_admin_user(username: Optional[str]) -> bool:
    if not username:
        return False
    return get_user_role(username) == "admin"

def is_finance_user(username: Optional[str]) -> bool:
    if not username:
        return False
    return get_user_role(username) == "finance"

def get_user_permissions_info(username: str) -> Tuple[Dict[str, Set[str]], bool]:
    username = s(username)
    if not username:
        return ({}, False)
    if username.startswith("betterauth|"):
        parts = username.split("|", 2)
        email = s(parts[2] if len(parts) > 2 else "").lower()
        if not email:
            return ({}, False)
        # D4: jalur verify — permissions ikut respons /api/auth/verify (cache 60s,
        # terisi oleh _verify_session_via_next pada request yang sama). Sqlite stale dilewati.
        if AUTH_VERIFY_URL:
            import time
            cached = _AUTH_VERIFY_PERMS.get(email)
            if cached and cached[0] > time.time():
                return parse_permission_profile(cached[1])
            return ({}, False)
        try:
            import sqlite3
            if not os.path.exists(BETTER_AUTH_DB_PATH):
                return ({}, False)
            conn = sqlite3.connect(BETTER_AUTH_DB_PATH)
            c = conn.cursor()
            c.execute("SELECT permissions FROM user WHERE lower(email) = ? LIMIT 1", (email,))
            row = c.fetchone()
            conn.close()
            if not row:
                return ({}, False)
            return parse_permission_profile(row[0])
        except Exception as e:
            append_error_log("get_user_permissions_info_betterauth", e, {"email": email})
            return ({}, False)
    rec = get_auth_user_records().get(username)
    if not rec:
        return ({}, False)
    raw = rec.get("permissions", None)
    return parse_permission_profile(raw)

def user_has_permission(username: Optional[str], module: str, action: str) -> bool:
    if not username:
        return False
    # AM-010: izin efektif Next = satu sumber kebijakan. Role legacy (termasuk jalan pintas
    # admin dan preset viewer untuk role tak dikenal) tidak boleh memberi kembali akses yang
    # sudah dibatasi Access Group.
    effective = _effective_permissions(username)
    if effective is not None:
        return s(action).lower() in effective.get(s(module).lower(), set())
    if is_admin_user(username):
        return True
    module = s(module).lower()
    action = s(action).lower()
    role = get_user_role(username)
    # S7-1c (PK-2): preset yang memegang kunci lama juga memegang kunci barunya (finance.update -> post_accurate/upload_proof/transfer,
    # *.view -> *.export, payments.edit -> create/upload/submit + sppd.generate, summary.edit -> upload/generate/email).
    role_permissions = {
        "admin": {mod: set(PERMISSION_ACTIONS) for mod in PERMISSION_MODULES},
        "manager": {
            "dashboard": {"view"},
            "api_wrapper": {"view", "execute"},
            "payments": {"view", "export", "submit", "edit", "update", "create", "upload"},
            "sppd": {"view", "generate", "download"},
            "finance": {"view", "approve", "export"},
            "principles": {"view"},
            "summary": {"view", "export"},
            "validator": {"view", "download"},
            "order": {"view", "create", "edit", "export"},
        },
        "finance": {
            "dashboard": {"view"},
            "payments": {"view", "export"},
            "sppd": {"view", "download"},
            "finance": {"view", "approve", "transfer", "upload_proof", "post_accurate", "retry_post", "export", "update", "edit", "resolve_unknown", "override_duplicate", "repost_payment"},
            "principles": {"view"},
        },
        "staff": {
            "dashboard": {"view"},
            "order": {"view", "create"},
            "payments": {"view", "create", "edit", "update", "upload", "submit", "export"},
            "sppd": {"view", "generate", "download"},
            "principles": {"view"},
            "summary": {"view", "upload", "generate", "export", "edit", "update", "email"},
            "validator": {"view", "upload", "run", "download", "edit"},
        },
        "viewer": {
            "dashboard": {"view"},
            "validator": {"view"},
            "summary": {"view", "export"},
            "payments": {"view", "export"},
            "sppd": {"view"},
            "finance": {"view", "export"},
        },
    }
    perms, defined = get_user_permissions_info(username)
    if defined:
        allowed = perms.get(module, set())
        return action in allowed
    if role in role_permissions:
        return action in role_permissions.get(role, {}).get(module, set())
    if module == "finance":
        return is_finance_user(username)
    return True

def format_permissions(perms: Optional[Dict[str, Set[str]]], defined: bool) -> str:
    if not defined:
        return "default"
    if not perms:
        return "none"
    parts = []
    for mod in PERMISSION_MODULES:
        acts = sorted(perms.get(mod, set()))
        if acts:
            parts.append(f"{mod}:{','.join(acts)}")
    return "; ".join(parts) if parts else "none"

def append_audit_log(user: str, action: str, entity: str, details: Optional[Dict[str, Any]] = None) -> None:
    if not AUDIT_LOG_PATH:
        return
    entry = {
        "ts": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S"),
        "user": s(user),
        "action": s(action),
        "entity": s(entity),
        "details": details or {},
    }
    try:
        os.makedirs(os.path.dirname(AUDIT_LOG_PATH), exist_ok=True)
        with open(AUDIT_LOG_PATH, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=True) + "\n")
    except Exception:
        pass


def append_error_log(where: str, err: Exception, context: Optional[Dict[str, Any]] = None) -> None:
    if not ERROR_LOG_PATH:
        return
    entry = {
        "ts": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S"),
        "where": s(where),
        "error": s(str(err)),
        "context": context or {},
        "trace": traceback.format_exc(),
    }
    try:
        os.makedirs(os.path.dirname(ERROR_LOG_PATH), exist_ok=True)
        with open(ERROR_LOG_PATH, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=True) + "\n")
    except Exception:
        pass

# ---------------------------
# Payments (LPB) helpers
# ---------------------------
_PAYMENTS_DB_SECTIONS = ("lpb", "submissions", "drafts", "finance_mappings", "proofs", "sppd_settings")


class PaymentsStoreError(RuntimeError):
    """payments.json ada tetapi tidak bisa dibaca sebagai ledger — BUKAN ledger kosong."""
# ponytail: satu lock global cukup karena payments.json adalah satu file tunggal.
# Ceiling: serializes semua write — tidak ada parallelism untuk mutation routes.
# Upgrade path: per-resource lock jika ada multiple JSON stores.
_PAYMENTS_DB_LOCK: asyncio.Lock = asyncio.Lock()

def load_payments_db() -> Dict[str, Any]:
    """Ledger payments sebagai objek BARU per panggilan.

    AM-012: dulu objek cache modul dibagikan by reference, jadi mutasi request yang lalu
    `return 400` tanpa save tetap tersaji dan ikut tersimpan oleh save berikutnya; dan
    read/parse error dijawab ledger kosong yang boleh ditulis balik (seluruh LPB hilang).
    ponytail: baca+parse file tiap panggilan (tanpa cache). Ceiling: O(ukuran file) per
    request; kembalikan cache teks ber-mtime bila payments.json membesar dan terukur lambat.
    """
    if not PAYMENTS_DB_PATH or not os.path.exists(PAYMENTS_DB_PATH):
        return {k: {} for k in _PAYMENTS_DB_SECTIONS}  # belum diinisialisasi = kosong sah
    try:
        with open(PAYMENTS_DB_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception as e:
        raise PaymentsStoreError(f"payments.json tidak bisa dibaca: {e}") from e
    if not isinstance(data, dict):
        raise PaymentsStoreError(f"payments.json bukan objek JSON ({type(data).__name__})")
    for k in _PAYMENTS_DB_SECTIONS:
        data.setdefault(k, {})
    return data

def save_payments_db(data: Dict[str, Any]) -> None:
    if not PAYMENTS_DB_PATH:
        return
    os.makedirs(os.path.dirname(PAYMENTS_DB_PATH), exist_ok=True)
    tmp_path = PAYMENTS_DB_PATH + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=True, indent=2)
    os.replace(tmp_path, PAYMENTS_DB_PATH)

async def load_and_lock_payments_db():
    """Acquire _PAYMENTS_DB_LOCK lalu load payments.json.

    Gunakan sebagai async context manager di semua route yang melakukan
    read-modify-write agar tidak ada dua request concurrent yang menulis
    snapshot berbeda ke file yang sama (last-writer-wins silent data loss).

    Contoh pemakaian:
        async with load_and_lock_payments_db() as db:
            db["lpb"][key] = rec
            save_payments_db(db)
    """
    # ponytail: yield inside asyncio.Lock context — satu lock serializes semua
    # mutation. Ceiling: throughput mutation routes turun jadi sequential.
    # Upgrade: per-key optimistic locking jika contention terbukti tinggi.
    class _Ctx:
        def __init__(self):
            self._db: Dict[str, Any] = {}
        async def __aenter__(self) -> Dict[str, Any]:
            await _PAYMENTS_DB_LOCK.acquire()
            self._db = load_payments_db()
            return self._db
        async def __aexit__(self, exc_type, exc, tb):
            _PAYMENTS_DB_LOCK.release()
    return _Ctx()

def empty_payments_db_preserving_config(db: Dict[str, Any]) -> Dict[str, Any]:
    db = db if isinstance(db, dict) else {}
    cleared: Dict[str, Any] = {
        "lpb": {},
        "submissions": {},
        "drafts": {},
        "finance_mappings": db.get("finance_mappings", {}),
        "proofs": {},
        "sppd_settings": db.get("sppd_settings", {}),
    }
    if "sppd_seq" in db:
        cleared["sppd_seq"] = db.get("sppd_seq")
    return cleared

def normalize_lpb_no(no_lpb: str) -> str:
    return s(no_lpb).upper()


def normalize_pengajuan_type(raw: str) -> str:
    t = s(raw).upper()
    if t in ["LPB", "CBD", "NON_LPB"]:
        return t
    return "LPB"


def make_payment_record_id(prefix: str = "RID") -> str:
    base = re.sub(r"[^A-Z0-9_]+", "", s(prefix).upper()) or "RID"
    return f"{base}_{str(uuid.uuid4())[:8]}".upper()


def resolve_payment_record_key(db: Dict[str, Any], row_id: str) -> str:
    row_id = s(row_id)
    if not row_id:
        return ""
    if row_id in db.get("lpb", {}):
        return row_id
    row_norm = normalize_lpb_no(row_id)
    if row_norm in db.get("lpb", {}):
        return row_norm
    for k, r in db.get("lpb", {}).items():
        if normalize_lpb_no(s(r.get("no_lpb", ""))) == row_norm:
            return k
    return ""


def find_lpb_duplicate_key(db: Dict[str, Any], no_lpb: str, exclude_key: str = "") -> str:
    target = normalize_lpb_no(no_lpb)
    if not target:
        return ""
    exclude_key = s(exclude_key)
    for k, r in db.get("lpb", {}).items():
        if exclude_key and k == exclude_key:
            continue
        existing = normalize_lpb_no(s(r.get("no_lpb", "")) or s(k))
        if existing == target:
            return k
    return ""


def has_submitted_duplicate_payment(db: Dict[str, Any], current_key: str, rec: Dict[str, Any]) -> bool:
    principle = s(rec.get("principle", "")).upper()
    invoice_no = s(rec.get("invoice_no", "")).upper()
    nilai_invoice = parse_number_id(rec.get("nilai_invoice", rec.get("nilai_principle", 0)))
    for k, other in db.get("lpb", {}).items():
        if s(k) == s(current_key):
            continue
        if not s(other.get("submission_id", "")):
            continue
        if s(other.get("status_pembayaran", "")).lower() == "ajukan ulang":
            continue
        if normalize_pengajuan_type(other.get("tipe_pengajuan", "LPB")) != "CBD":
            continue
        if s(other.get("principle", "")).upper() != principle:
            continue
        other_invoice = s(other.get("invoice_no", "")).upper()
        if invoice_no and other_invoice and invoice_no == other_invoice:
            return True
        other_paid = parse_number_id(other.get("nilai_pembayaran", other.get("nilai_invoice", other.get("nilai_principle", 0))))
        if (not invoice_no or not other_invoice) and abs(float(other_paid or 0.0) - float(nilai_invoice or 0.0)) <= 1.0:
            return True
    return False

def to_date_str(val) -> str:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return ""
    try:
        dt = pd.to_datetime(val, errors="coerce")
        if pd.isna(dt):
            return s(val)
        return dt.strftime("%Y-%m-%d")
    except Exception:
        return s(val)

def parse_sppd_date_ddmmyyyy(value) -> str:
    """Normalkan tanggal import Excel SPPD ke YYYY-MM-DD dengan asumsi urutan
    DD/MM/YYYY untuk string. Tolak tanggal mustahil/rusak (raise ValueError).

    - datetime/Timestamp asli (sel tanggal Excel) -> dipakai apa adanya (tak ambigu).
    - "YYYY/MM/DD" (tahun 4-digit di depan); tukar ke YYYY/DD/MM hanya bila bulan>12.
    - "DD/MM/YYYY" (tahun 4-digit di belakang); default day-first. Tukar ke MM/DD
      hanya bila tak ambigu (bulan-slot >12 & hari-slot <=12).
    - Ambigu (keduanya <=12) -> tetap DD/MM (tidak ditukar).
    - Pemisah `-`, `/`, atau `.`. Format/komponen lain -> ValueError.
    """
    if value is None:
        return ""
    try:
        if pd.isna(value):
            return ""
    except (TypeError, ValueError):
        pass
    from datetime import datetime as _dt, date as _date
    if isinstance(value, (_dt, _date)):
        return value.strftime("%Y-%m-%d")
    raw = s(value).strip()
    if not raw:
        return ""
    m = re.match(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$", raw)
    if m:
        y, a, b = int(m.group(1)), int(m.group(2)), int(m.group(3))
        mo, da = a, b
        if a > 12 and b <= 12:  # YYYY/DD/MM -> tukar
            mo, da = b, a
    else:
        m = re.match(r"^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$", raw)
        if not m:
            raise ValueError(f"'{raw}'")
        a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        da, mo = a, b  # default DD/MM
        if b > 12 and a <= 12:  # sebenarnya MM/DD -> tukar
            da, mo = b, a
    try:
        parsed = _date(y, mo, da)
    except ValueError:
        raise ValueError(f"'{raw}'")
    return parsed.strftime("%Y-%m-%d")

def lpb_upload_error_message(number_errors: List[str], date_errors: List[str]) -> str:
    """Pesan galat unggah LPB (urutan & kalimat sama dengan sebelum S6-0e: angka dulu, lalu tanggal)."""
    if number_errors:
        extra = len(number_errors) - 5
        return ("Angka tidak valid: " + "; ".join(number_errors[:5]) + (f"; dan {extra} lainnya" if extra > 0 else "")
                + ". Upload dibatalkan.")
    if date_errors:
        extra = len(date_errors) - 5
        suffix = f"; dan {extra} lainnya" if extra > 0 else ""
        return f"Tanggal tidak valid (harus DD/MM/YYYY): {'; '.join(date_errors[:5])}{suffix}. Upload dibatalkan."
    return ""


def parse_lpb_upload(content: bytes) -> List[Dict[str, Any]]:
    rows, number_errors, date_errors = parse_lpb_upload_collect(content)
    message = lpb_upload_error_message(number_errors, date_errors)
    if message:
        raise ValueError(message)
    return rows


def plan_lpb_upload(db: Dict[str, Any], rows: List[Dict[str, Any]], invalid: List[str]) -> Dict[str, Any]:
    """Unggah LPB — SATU ringkasan untuk pratinjau dan eksekusi (S6-0e butir 4): jumlah baris, total, duplikat di
    sistem dan DI BERKAS (dulu baris kedua diam-diam menimpa yang pertama), angka/tanggal invalid."""
    duplicates: List[str] = []
    in_file: List[str] = []
    dilengkapi: List[str] = []
    seen: Set[str] = set()
    for r in rows:
        no_lpb = s(r.get("no_lpb", ""))
        key = normalize_lpb_no(no_lpb)
        if key not in seen and isinstance(db.get("lpb", {}).get(key), dict) and bisa_dilengkapi_unggahan(db["lpb"][key]):
            dilengkapi.append(no_lpb)  # tahap 2: LPB dari Accurate menunggu dilengkapi admin
            seen.add(key)
            continue
        # Eksekusi menulis db["lpb"][normalize_lpb_no(no_lpb)]: KUNCI yang sudah dipakai rekaman lain (no_lpb-nya sudah
        # diganti) juga duplikat — dulu lolos lalu menimpa rekaman itu (putaran 2 butir 1; pola validate_backup_restore_conflicts).
        if find_lpb_duplicate_key(db, no_lpb) or key in db.get("lpb", {}):
            duplicates.append(no_lpb)
        if key in seen:
            in_file.append(no_lpb)
        seen.add(key)
    return {
        "rows": len(rows),
        "total_nilai_win": sum(parse_number_id(r.get("nilai_win", 0)) for r in rows),
        "total_nilai_invoice": sum(parse_number_id(r.get("nilai_invoice", 0)) for r in rows),
        "duplicates": duplicates,
        "duplicates_in_file": in_file,
        "dilengkapi": dilengkapi,
        "invalid": invalid,
    }


# Kolom No. VA dibaca MENTAH: tanpa ini pandas mengubah sel teks "0012345678" menjadi angka 12345678 (nol depan hilang) dan sel
# angka tidak bisa dibedakan dari teks. Kunci yang tidak ada di berkas diabaikan pandas.
_VA_KOLOM_MENTAH = {k: (lambda v: v) for k in ("No VA", "NO VA", "No. VA", "NO. VA", "Nomor VA", "NOMOR VA")}


def parse_lpb_upload_collect(content: bytes) -> Tuple[List[Dict[str, Any]], List[str], List[str]]:
    """Baca Excel LPB tanpa melempar galat per sel: (baris, galat angka, galat tanggal). Kolom wajib hilang tetap ValueError."""
    df = pd.read_excel(io.BytesIO(content), converters=_VA_KOLOM_MENTAH)
    cols = {c.strip().upper(): c for c in df.columns}
    required = ["TGL. SETOR", "NO. LPB", "TGL. WIN", "TGL. J. TEMPO WIN", "PRINCIPLE", "NILAI WIN", "TGL TERIMA BARANG"]
    missing = [c for c in required if c not in cols]
    if missing:
        raise ValueError("Kolom wajib tidak lengkap: " + ", ".join(missing))

    out = []
    date_errors: List[str] = []
    number_errors: List[str] = []

    def strict_money(value, label: str, excel_row: int) -> float:
        # AM-044: sel uang nonempty yang tidak terbaca = galat baris, bukan 0 diam-diam.
        try:
            return parse_number_strict(value, label)
        except ValueError as ne:
            number_errors.append(f"baris {excel_row}: {ne}")
            return 0.0

    def parse_lpb_upload_date(row, excel_row: int, *names: str) -> str:
        col = _col_lookup(cols, *names)
        if col is None:
            return ""
        try:
            return parse_sppd_date_ddmmyyyy(row[col])
        except ValueError as de:
            date_errors.append(f"kolom '{s(col)}' baris {excel_row} = {str(de)}")
            return ""

    for idx, (_, r) in enumerate(df.iterrows()):
        excel_row = idx + 2
        no_lpb = s(r[cols["NO. LPB"]])
        if not no_lpb:
            continue
        nilai_win = strict_money(r[cols["NILAI WIN"]], "NILAI WIN", excel_row)
        nilai_invoice = strict_money(_row_value(r, cols, "Nilai Invoice", "NILAI INVOICE", default=0), "Nilai Invoice", excel_row)
        tgl_setor = parse_lpb_upload_date(r, excel_row, "TGL. SETOR")
        tgl_win = parse_lpb_upload_date(r, excel_row, "TGL. WIN")
        tgl_jtempo_win = parse_lpb_upload_date(r, excel_row, "TGL. J. TEMPO WIN")
        tgl_terima_barang = parse_lpb_upload_date(r, excel_row, "TGL TERIMA BARANG")
        tgl_invoice = parse_lpb_upload_date(r, excel_row, "Tgl Invoice", "TGL INVOICE", "TGL. INVOICE")
        jt_invoice = parse_lpb_upload_date(r, excel_row, "J.T Invoice", "J.T INVOICE", "JT INVOICE", "JATUH TEMPO INVOICE")
        actual_date = parse_lpb_upload_date(r, excel_row, "Actual Date", "ACTUAL DATE")
        tgl_pembayaran = parse_lpb_upload_date(r, excel_row, "Tgl Pembayaran", "TGL PEMBAYARAN")
        try:
            nomor_va = nomor_va_bersih(_row_value(r, cols, "No VA", "NO VA", "NO. VA", "NOMOR VA", default=None))
        except ValueError as ve:
            number_errors.append(f"baris {excel_row}: {ve}")
            nomor_va = ""
        out.append({
            "no_lpb": no_lpb,
            "tgl_setor": tgl_setor,
            "tgl_win": tgl_win,
            "tgl_jtempo_win": tgl_jtempo_win,
            "principle": s(r[cols["PRINCIPLE"]]),
            "nilai_win": nilai_win,
            "tgl_terima_barang": tgl_terima_barang,
            "tgl_invoice": tgl_invoice,
            "invoice_no": s(_row_value(r, cols, "No Invoice", "NO INVOICE", "NO. INVOICE")),
            "nilai_invoice": nilai_invoice if nilai_invoice > 0 else "",
            "jt_invoice": jt_invoice,
            "actual_date": actual_date,
            "tgl_pembayaran": tgl_pembayaran,
            "gap_nilai": (nilai_win - nilai_invoice) if nilai_invoice > 0 else 0.0,
            "jenis_dokumen": s(_row_value(r, cols, "Jenis Dokumen", "JENIS DOKUMEN")),
            "nomor_dokumen": s(_row_value(r, cols, "Nomor Dokumen", "NOMOR DOKUMEN")),
            "keterangan": s(_row_value(r, cols, "Keterangan", "KETERANGAN")),
            **({"nomor_va": nomor_va} if nomor_va else {}),
        })
    return out, number_errors, date_errors

def _col_lookup(cols: Dict[str, Any], *names: str) -> Optional[Any]:
    for name in names:
        key = str(name).strip().upper()
        if key in cols:
            return cols[key]
    return None

def to_datetime_str(val) -> str:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return ""
    try:
        dt = pd.to_datetime(val, errors="coerce")
        if pd.isna(dt):
            return s(val)
        if dt.hour or dt.minute or dt.second:
            return dt.strftime("%Y-%m-%d %H:%M:%S")
        return dt.strftime("%Y-%m-%d")
    except Exception:
        return s(val)

def _row_value(row, cols: Dict[str, Any], *names: str, default: Any = "") -> Any:
    col = _col_lookup(cols, *names)
    if col is None:
        return default
    try:
        return row[col]
    except Exception:
        return default

def looks_like_payments_backup(cols: Dict[str, Any]) -> bool:
    required = ["RECORD ID", "TIPE PENGAJUAN", "PRINCIPLE", "NILAI INVOICE", "STATUS PEMBAYARAN"]
    return all(c in cols for c in required)

def parse_payments_backup_upload(content: bytes) -> List[Tuple[str, Dict[str, Any]]]:
    xl = pd.ExcelFile(io.BytesIO(content))
    sheet_name = "PAYMENTS" if "PAYMENTS" in xl.sheet_names else xl.sheet_names[0]
    df = xl.parse(sheet_name, converters=_VA_KOLOM_MENTAH)
    cols = {str(c).strip().upper(): c for c in df.columns}
    if not looks_like_payments_backup(cols):
        raise ValueError("Format backup PAYMENTS tidak valid.")

    rows: List[Tuple[str, Dict[str, Any]]] = []
    date_errors: List[str] = []
    number_errors: List[str] = []

    def strict_money(value, label: str, excel_row: int) -> float:
        # AM-044: restore tidak boleh mengubah sel uang rusak menjadi 0 lalu menimpa ledger.
        try:
            return parse_number_strict(value, label)
        except ValueError as ne:
            number_errors.append(f"baris {excel_row}: {ne}")
            return 0.0

    def parse_backup_date(r, excel_row: int, *names: str) -> str:
        col = _col_lookup(cols, *names)
        if col is None:
            return ""
        try:
            return parse_sppd_date_ddmmyyyy(r[col])
        except ValueError as de:
            date_errors.append(f"kolom '{s(col)}' baris {excel_row} = {str(de)}")
            return ""

    for idx, (_, r) in enumerate(df.iterrows()):
        excel_row = idx + 2
        raw_key = s(_row_value(r, cols, "Record ID"))
        tipe = normalize_pengajuan_type(_row_value(r, cols, "Tipe Pengajuan", default="LPB"))
        no_lpb = s(_row_value(r, cols, "No LPB"))
        principle = s(_row_value(r, cols, "Principle"))
        invoice_no = s(_row_value(r, cols, "No Invoice"))
        jenis_dokumen = s(_row_value(r, cols, "Jenis Dokumen"))
        nomor_dokumen = s(_row_value(r, cols, "Nomor Dokumen"))
        if not raw_key:
            raw_key = normalize_lpb_no(no_lpb) if no_lpb else make_payment_record_id(tipe)
        key = raw_key
        if not key:
            continue
        nilai_win = strict_money(_row_value(r, cols, "Nilai Sistem", "Nilai WIN", default=0), "Nilai Sistem", excel_row)
        nilai_invoice = strict_money(_row_value(r, cols, "Nilai Invoice", default=0), "Nilai Invoice", excel_row)
        potongan = strict_money(_row_value(r, cols, "Potongan", default=0), "Potongan", excel_row)
        nilai_pembayaran = strict_money(_row_value(r, cols, "Nilai Pembayaran", default=0), "Nilai Pembayaran", excel_row)
        gap_nilai = strict_money(_row_value(r, cols, "Gap Nilai", default=nilai_win - nilai_invoice), "Gap Nilai", excel_row)
        rec = {
            "record_id": key,
            "tipe_pengajuan": tipe,
            "no_lpb": no_lpb,
            "tgl_setor": parse_backup_date(r, excel_row, "Tgl Setor", "TGL. SETOR"),
            "tgl_win": parse_backup_date(r, excel_row, "Tgl Win", "TGL. WIN"),
            "tgl_jtempo_win": parse_backup_date(r, excel_row, "Tgl J.Tempo Win", "TGL. J. TEMPO WIN"),
            "principle": principle,
            "nilai_win": nilai_win,
            "tgl_terima_barang": parse_backup_date(r, excel_row, "Tgl Terima Barang", "TGL TERIMA BARANG"),
            "tgl_invoice": parse_backup_date(r, excel_row, "Tgl Invoice"),
            "jt_invoice": parse_backup_date(r, excel_row, "J.T Invoice"),
            "tgl_pembayaran": parse_backup_date(r, excel_row, "Tgl Pembayaran"),
            "actual_date": parse_backup_date(r, excel_row, "Actual Date"),
            "nilai_invoice": nilai_invoice,
            "gap_nilai": gap_nilai,
            "invoice_no": invoice_no,
            "status_pembayaran": s(_row_value(r, cols, "Status Pembayaran")),
            "payment_method": s(_row_value(r, cols, "Metode Pembayaran")),
            "submitted_at": to_datetime_str(_row_value(r, cols, "Submitted At")),
            "submitted_by": s(_row_value(r, cols, "Submitted By")),
            "submission_id": s(_row_value(r, cols, "Submission ID")),
            "draft_id": s(_row_value(r, cols, "Draft ID")),
            "potongan": potongan,
            "nilai_pembayaran": nilai_pembayaran,
            "target_payment_date": parse_backup_date(r, excel_row, "Tanggal Pengajuan Pembayaran"),
            "jenis_pembayaran": s(_row_value(r, cols, "Jenis Pembayaran")),
            "jenis_dokumen": jenis_dokumen,
            "nomor_dokumen": nomor_dokumen,
            "keterangan": s(_row_value(r, cols, "Keterangan")),
            "sppd_no": s(_row_value(r, cols, "SPPD No")),
            "created_at": to_datetime_str(_row_value(r, cols, "Created At")),
            "created_by": s(_row_value(r, cols, "Created By")),
        }
        try:  # aturan No. VA yang sama dengan keranjang: sel angka Excel / bukan 8–30 digit = restore dibatalkan
            va = nomor_va_bersih(_row_value(r, cols, "No VA", default=None))
        except ValueError as ve:
            number_errors.append(f"baris {excel_row}: {ve}")
            va = ""
        if va:
            rec["nomor_va"] = va
        rows.append((key, rec))
    if date_errors:
        shown = "; ".join(date_errors[:5])
        extra = len(date_errors) - 5
        suffix = f"; dan {extra} lainnya" if extra > 0 else ""
        raise ValueError(
            f"Tanggal tidak valid (harus DD/MM/YYYY): {shown}{suffix}. Restore backup dibatalkan."
        )
    if number_errors:
        extra = len(number_errors) - 5
        raise ValueError(
            "Angka tidak valid: " + "; ".join(number_errors[:5]) + (f"; dan {extra} lainnya" if extra > 0 else "")
            + ". Restore backup dibatalkan."
        )
    return rows

def sppd_no_year(sppd_no: str) -> Optional[int]:
    """Tahun nomor SPPD = 4 digit terakhir, hanya bila 2000–9999 (klem sama dengan normalize_sppd_settings).
    Nomor tak standar ("045/SPA/0123") = tanpa tahun, bukan tahun 123."""
    m = re.search(r"(\d{4})\s*$", s(sppd_no))
    year = int(m.group(1)) if m else None
    return year if year is not None and 2000 <= year <= 9999 else None


_BULAN_ROMAWI = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8, "IX": 9, "X": 10, "XI": 11, "XII": 12}


def sppd_no_period(sppd_no: str) -> Optional[Tuple[int, int]]:
    """(tahun, bulan) nomor SPPD standar ".../{bulan romawi}/{tahun}" (owner 14 Des 2026: urutan per bulan); None bila tak terbaca."""
    m = re.search(r"/\s*([IVX]+)\s*/\s*(\d{4})\s*$", s(sppd_no).upper())
    if not m or m.group(1) not in _BULAN_ROMAWI or not 2000 <= int(m.group(2)) <= 9999:
        return None
    return int(m.group(2)), _BULAN_ROMAWI[m.group(1)]


def max_sppd_sequence_from_records(records: List[Dict[str, Any]], year: Optional[int] = None, month: Optional[int] = None) -> int:
    """Nomor urut SPPD tertinggi di records. `year` (+ `month`): hanya nomor bertahun (dan berbulan) itu; nomor yang tahun/bulannya
    tak terbaca ikut dihitung (fail-closed: lebih baik urutan naik daripada nomor ganda)."""
    max_seq = 0
    for rec in records:
        sppd_no = s(rec.get("sppd_no", ""))
        m = re.match(r"^\s*(\d+)\s*/", sppd_no)
        if not m:
            continue
        if year is not None:
            y = sppd_no_year(sppd_no)
            if y is not None and y != int(year):
                continue
            per = sppd_no_period(sppd_no)
            if month is not None and per is not None and per != (int(year), int(month)):
                continue
        try:
            max_seq = max(max_seq, int(m.group(1)))
        except Exception:
            continue
    return max_seq


def raise_sppd_sequence_from_records(db: Dict[str, Any], records: List[Dict[str, Any]], now: pd.Timestamp) -> int:
    """Restore backup (D-05/C10): urutan SPPD tahun berjalan (WITA) dinaikkan ke nomor tertinggi yang dipulihkan
    untuk tahun itu — TIDAK PERNAH diturunkan. Tanpa ini nomor yang dipulihkan bisa terbit ulang (nomor ganda)."""
    settings = get_sppd_settings(db)
    year, month = int(now.year), int(now.month)
    current = sppd_last_sequence_for(settings, year, month, {})  # db kosong: rekaman yang dipulihkan sudah ada di ledger
    restored = max_sppd_sequence_from_records(records, year, month)
    if restored > current:
        catat_urutan_sppd(settings, year, month, restored)
        db["sppd_seq"] = settings["last_sequence"]
    return restored

def plan_backup_restore(db: Dict[str, Any], rows: List[Tuple[str, Dict[str, Any]]], now: pd.Timestamp) -> Dict[str, Any]:
    """Restore backup PAYMENTS — SATU ringkasan untuk pratinjau dan eksekusi (S6-0e butir 5). "Rekaman draf" =
    rekaman tanpa pengajuan (istilah it08). Nomor SPPD: restore hanya bisa MENAIKKAN urutan (D-05/C10)."""
    recs = [r for _, r in rows]
    subs = {s(r.get("submission_id", "")) for r in recs if s(r.get("submission_id", ""))}
    existing = db.get("submissions", {}) if isinstance(db.get("submissions"), dict) else {}
    settings = get_sppd_settings(copy.deepcopy(db))  # get_sppd_settings menulis balik ke db -> salinan
    year = int(now.year)
    before = sppd_last_sequence_for(settings, year, int(now.month), db)
    restored = max_sppd_sequence_from_records(recs, year, int(now.month))
    after = max(before, restored)
    return {
        "records": len(recs),
        "submissions": len(subs),
        "new_submissions": len(subs - set(existing)),
        "draft_records": sum(1 for r in recs if not s(r.get("submission_id", ""))),
        "sppd": {"year": year, "last_sequence_before": before, "max_restored": restored, "last_sequence_after": after,
                 "next_number": format_sppd_number_with_template(after + 1, now, s(settings.get("number_template", "")))},
        "conflicts": validate_backup_restore_conflicts(db, rows),
    }


def rebuild_payment_submissions(db: Dict[str, Any]) -> None:
    submissions = dict(db.get("submissions", {}) or {})
    grouped: Dict[str, List[Tuple[str, Dict[str, Any]]]] = {}
    for key, rec in db.get("lpb", {}).items():
        submission_id = s(rec.get("submission_id", ""))
        if submission_id:
            grouped.setdefault(submission_id, []).append((s(key), rec))
    for submission_id, items in grouped.items():
        if submission_id in submissions:
            continue
        first = items[0][1]
        payment_method = s(first.get("payment_method", ""))
        method = "BANK_PANIN" if payment_method.lower() == "bank panin" else "NON_PANIN"
        submissions[submission_id] = {
            "id": submission_id,
            "created_at": s(first.get("submitted_at", "")),
            "created_by": s(first.get("submitted_by", "")),
            "draft_id": s(first.get("draft_id", "")),
            "method": method,
            "target_payment_date": s(first.get("target_payment_date", "")),
            "record_ids": [key for key, _ in items],
            "files": [],
            "sppd_file": "",
            "sppd_no": s(first.get("sppd_no", "")),
            "cart_items": {},
        }
    db["submissions"] = submissions

def validate_backup_restore_conflicts(db: Dict[str, Any], rows: List[Tuple[str, Dict[str, Any]]]) -> List[str]:
    conflicts: List[str] = []
    seen_keys: Set[str] = set()
    seen_lpb: Dict[str, str] = {}
    for key, rec in rows:
        if key in seen_keys:
            conflicts.append(f"Record ID duplikat di file: {key}")
        seen_keys.add(key)
        if key in db.get("lpb", {}):
            conflicts.append(f"Record ID sudah ada: {key}")
        no_lpb = s(rec.get("no_lpb", ""))
        if no_lpb:
            norm_no = normalize_lpb_no(no_lpb)
            if norm_no in seen_lpb and seen_lpb[norm_no] != key:
                conflicts.append(f"No LPB duplikat di file: {no_lpb}")
            seen_lpb[norm_no] = key
            dup_key = find_lpb_duplicate_key(db, no_lpb)
            if dup_key:
                conflicts.append(f"No LPB sudah ada di sistem: {no_lpb}")
        if len(conflicts) >= 10:
            break
    return conflicts

def slugify(text: str) -> str:
    t = re.sub(r"[^A-Za-z0-9]+", "-", s(text).strip())
    return t.strip("-").lower() or "item"

def format_idr(val: float) -> str:
    try:
        return f"{float(val):,.0f}".replace(",", ".")
    except Exception:
        return "0"

def format_idr_decimal(val: float) -> str:
    try:
        s = f"{float(val):,.2f}"
        return s.replace(",", "_").replace(".", ",").replace("_", ".")
    except Exception:
        return "0,00"

def format_id_date(dt: Optional[pd.Timestamp]) -> str:
    if dt is None or (isinstance(dt, float) and pd.isna(dt)):
        return ""
    try:
        d = pd.to_datetime(dt)
    except Exception:
        return s(dt)
    months = [
        "Januari","Februari","Maret","April","Mei","Juni",
        "Juli","Agustus","September","Oktober","November","Desember"
    ]
    return f"{d.day} {months[d.month-1]} {d.year}"

def roman_month(n: int) -> str:
    romans = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"]
    if n < 1 or n > 12:
        return ""
    return romans[n - 1]

def format_sppd_number(seq: int, dt: pd.Timestamp) -> str:
    return format_sppd_number_with_template(seq, dt, "{seq:03d}/SPA/PDSB/{roman_month}/{year}")

def format_sppd_number_with_template(seq: int, dt: pd.Timestamp, template: str) -> str:
    num = f"{int(seq):03d}"
    month = roman_month(int(dt.month))
    year = dt.year
    tpl = s(template) or "{seq:03d}/SPA/PDSB/{roman_month}/{year}"
    try:
        return tpl.format(
            seq=int(seq),
            seq3=num,
            roman_month=month,
            month=int(dt.month),
            year=year,
            yy=str(year)[-2:],
        )
    except Exception:
        return f"{num}/SPA/PDSB/{month}/{year}"

# Tinjauan S6-0a: galat posting purchase-payment yang TIDAK membuktikan Accurate menolak. Record lama berstatus
# "failed" (dicatat halaman Finance sebelum attempt server ada) dengan galat seperti ini mungkin SUDAH tersimpan di
# Accurate, sedangkan tabel attempt server kosong setelah deploy -> diperlakukan unknown (wajib resolve). Pola =
# pesan proxy/halaman lama: timeout 30 dtk (504), non-JSON (502), galat parse JSON peramban mana pun ("JSON",
# "Unexpected" — Chrome/Safari/Firefox berbeda kalimat), gerbang HTML, jaringan/fetch, soket/stream putus, galat
# proxy umum, fallback halaman. Galat kosong ikut (tidak bisa dibuktikan).
AMBIGUOUS_POST_ERROR = re.compile(
    r"time-?out|timed out|tidak merespons|JSON|Unexpected|<html"
    r"|Bad Gateway|Gateway Time|Service Unavailable|\bHTTP 50\d\b|failed to fetch|fetch failed|NetworkError"
    r"|Load failed|kesalahan jaringan|network|ECONNRESET|ETIMEDOUT|socket hang up|other side closed|terminated"
    r"|aborted|Premature close|Proxy request failed|^Gagal posting purchase-payment Accurate\.?$",
    re.I,
)


def effective_post_status(rec: Dict[str, Any]) -> str:
    """accurate_post_status yang BERLAKU: "failed" dengan galat ambigu = "unknown" (lihat AMBIGUOUS_POST_ERROR)."""
    status = s(rec.get("accurate_post_status", ""))
    error = s(rec.get("accurate_post_error", "")).strip()
    if status == "failed" and (not error or AMBIGUOUS_POST_ERROR.search(error)):
        return "unknown"
    return status


# BL-05/BL-49 (S6-0e): rekaman yang sudah diajukan, ditransfer, terposting, atau berposting TIDAK PASTI terkunci di semua jalur tulis
# Pembayaran (update, delete, clear, Excel SPPD, ganti nama/auto-fix principal). Satu-satunya isian yang tetap boleh:
# `ajukan` — centang pilihan layar, bukan data (it08 "Pilihan bukan data"). Status/bukti/tanggal transfer milik Finance
# (/payments/finance/update), bukan jalur ini. Nilai yang dikirim sama dengan yang tersimpan = bukan perubahan.
PAYMENT_LOCK_EXEMPT_FIELDS = {"ajukan"}
# Turunan / identitas internal: tidak dibandingkan (gap_nilai ikut nilai_invoice/nilai_win yang dibandingkan).
_PAYMENT_LOCK_DERIVED_FIELDS = {"record_id", "gap_nilai"}
PAYMENT_MONEY_FIELDS = {"nilai_invoice", "nilai_win", "potongan", "nilai_pembayaran", "gap_nilai"}


def payment_lock_reason(rec: Dict[str, Any]) -> str:
    """'' bila rekaman boleh diubah/dihapus dari jalur Pembayaran; selain itu alasannya (Indonesia)."""
    if not isinstance(rec, dict):
        return ""
    post = effective_post_status(rec)  # "failed" bergalat ambigu = unknown (tinjauan S6-0a)
    if post == "posted":
        no = s(rec.get("accurate_purchase_payment_number", "")) or s(rec.get("accurate_purchase_payment_id", ""))
        return f"sudah terposting di Accurate ({no})" if no else "sudah terposting di Accurate"
    if post == "unknown":
        return "posting Accurate tidak pasti (menunggu penyelesaian Finance)"
    # Owner 10 Des 2026: Faktur Pembelian (LPB) yang sudah lunas di Accurate tidak bisa diajukan lagi — status terakhir dari sinkron /
    # pemeriksaan langsung (terapkan_status_faktur); lunas dibatalkan di Accurate -> sinkron berikut membuka kuncinya lagi.
    if s(rec.get("accurate_status", "")) == "lunas":
        tgl = s(rec.get("accurate_lunas_tanggal", ""))
        tgl = "/".join(reversed(tgl.split("-"))) if len(tgl) == 10 and tgl[4] == "-" else tgl
        return f"sudah lunas di Accurate ({tgl})" if tgl else "sudah lunas di Accurate"
    # Owner 16 Des 2026: LPB yang dihubungkan ke CBD sudah dibayar di muka; dilunasi lewat posting CBD-nya, tidak diajukan bayar lagi.
    if s(rec.get("cbd_submission_id", "")):
        return f"sudah dibayar di muka lewat CBD {s(rec.get('cbd_draft_id', '')) or s(rec.get('cbd_submission_id', ''))}"
    status = s(rec.get("status_pembayaran", "")).lower()
    if status == "sudah transfer":
        return "sudah ditransfer"
    # BL-49 (owner menerima): rekaman yang DIAJUKAN terkunci kecuali dikembalikan Finance. Mulai: cart/submit
    # (Belum Transfer + submission_id); berakhir: Finance "Ajukan Ulang" (submission_id tetap ada -> status yang dicek,
    # sama dengan _already_submitted di routers/payments.py); diajukan lagi -> terkunci lagi.
    if status == "belum transfer" and s(rec.get("submission_id", "")):
        return "sudah diajukan; minta Finance mengembalikan (Ajukan Ulang)"
    return ""


# ── Status Faktur Pembelian (LPB) di Accurate — owner 10 Des 2026: yang sudah lunas tidak bisa diajukan lagi ──
STATUS_FAKTUR_ACCURATE = ("lunas", "belum_lunas", "draf", "tidak_ada")


class StatusAccurateTidakPasti(Exception):
    """Status lunas Accurate tidak bisa dibaca (Next/Accurate/konfigurasi). Pemanggil MENOLAK pengajuan (fail-closed): tanpa jawaban
    Accurate, LPB yang sudah lunas tidak bisa dibedakan dari yang belum."""


def baca_status_faktur(nomor: Optional[List[str]] = None, semua: bool = False, bayar_untuk: Optional[List[str]] = None,
                       timeout: int = 170) -> Dict[str, Any]:
    """Tanya Next POST /api/internal/faktur-pembelian (Bearer CRON_SECRET; FastAPI tidak memegang kredensial Accurate) ->
    {"faktur": [{number, id, status, total, sisa, tanggal, jatuhTempo, lunasTanggal, vendorNo, vendorName}], "pembayaran":
    {nomor: {nomor, tanggal, id}}}. Gagal apa pun = StatusAccurateTidakPasti."""
    badan: Dict[str, Any] = {"semua": True} if semua else {"nomor": list(nomor or [])}
    if bayar_untuk:
        badan["bayarUntuk"] = list(bayar_untuk)
    data = _tanya_faktur(badan, timeout)
    if not isinstance(data.get("faktur"), list):
        raise StatusAccurateTidakPasti("Status faktur pembelian Accurate tidak terbaca (jawaban tanpa daftar faktur).")
    if not isinstance(data.get("pembayaran"), dict):
        data["pembayaran"] = {}
    return data


def baca_rincian_faktur(nomor: str, timeout: int = 60) -> Dict[str, Any]:
    """Rincian satu Faktur Pembelian (LPB) dari Accurate untuk layar: vendor, tanggal, nilai, keterangan, daftar barang
    ({kode, nama, jumlah, satuan, harga, diskonPersen, diskon, total, gudang}). Tidak ada di Accurate = rincian None."""
    data = _tanya_faktur({"rincian": s(nomor)}, timeout)
    if "rincian" not in data or not (data["rincian"] is None or isinstance(data["rincian"], dict)):
        raise StatusAccurateTidakPasti("Rincian faktur pembelian Accurate tidak terbaca.")
    return data


def _tanya_faktur(badan: Dict[str, Any], timeout: int) -> Dict[str, Any]:
    """POST Next /api/internal/faktur-pembelian (Bearer CRON_SECRET). Gagal apa pun = StatusAccurateTidakPasti."""
    secret = s(os.getenv("CRON_SECRET", ""))
    if not secret:
        raise StatusAccurateTidakPasti("CRON_SECRET belum di-set di server pembayaran; Accurate tidak bisa dibaca.")
    try:
        import requests
        from outlet_channel import _base_url
        jawab = requests.post(f"{_base_url()}/api/internal/faktur-pembelian", json=badan,
                              headers={"Authorization": f"Bearer {secret}"}, timeout=timeout)
    except Exception as e:  # jaringan, DNS, timeout
        raise StatusAccurateTidakPasti(f"Server aplikasi tidak bisa dihubungi untuk mengecek status Accurate ({type(e).__name__}).") from None
    try:
        data = jawab.json()
    except ValueError:
        data = None
    if jawab.status_code in (401, 403):
        raise StatusAccurateTidakPasti("Kunci layanan (CRON_SECRET) server pembayaran ditolak aplikasi; samakan CRON_SECRET frontend dan backend.")
    if jawab.status_code != 200 or not isinstance(data, dict) or not data.get("ok"):
        pesan = s((data or {}).get("error", "")) if isinstance(data, dict) else ""
        raise StatusAccurateTidakPasti(pesan or f"Faktur pembelian Accurate tidak terbaca (HTTP {jawab.status_code}).")
    return data


def nomor_lpb_rekaman(key: str, rec: Dict[str, Any]) -> str:
    """Nomor Faktur Pembelian Accurate milik rekaman LPB (= No. LPB; dinormalisasi sama dengan kunci ledger)."""
    return normalize_lpb_no(s(rec.get("no_lpb", "")) or s(key))


def terapkan_status_faktur(db: Dict[str, Any], faktur: List[Dict[str, Any]], waktu: str, lengkap: bool = False,
                           pembayaran: Optional[Dict[str, Dict[str, Any]]] = None, tutup: bool = False) -> Dict[str, Any]:
    """Catat status Accurate ke rekaman LPB (pemanggil memegang _PAYMENTS_DB_LOCK dan menyimpan). `lengkap` = `faktur` berisi SEMUA
    faktur pembelian: LPB yang tidak ada di sana = "tidak_ada". `tutup` = rekaman yang sudah DIAJUKAN (Belum Transfer / Ajukan Ulang)
    tetapi lunas di Accurate ditutup: Sudah Transfer pada tanggal lunas, terposting (nomor pembayaran Accurate bila terbaca), asal
    `lunas_di_accurate` — Finance tidak memprosesnya lagi. Rekaman yang belum pernah diajukan tidak diubah statusnya; kuncinya dari
    payment_lock_reason. Hanya tipe LPB (CBD/NON_LPB tidak punya faktur pembelian); CBD ikut ditutup lewat LPB terhubungnya."""
    pembayaran = pembayaran or {}
    peta: Dict[str, Dict[str, Any]] = {}
    for f in faktur:
        if isinstance(f, dict) and s(f.get("number", "")) and s(f.get("status", "")) in STATUS_FAKTUR_ACCURATE[:3]:
            peta[normalize_lpb_no(s(f.get("number", "")))] = f
    laporan: Dict[str, Any] = {"lunas": 0, "belum_lunas": 0, "draf": 0, "tidak_ada": 0, "ditutup": [], "nomor_terisi": 0}
    for key, rec in (db.get("lpb") or {}).items():
        if not isinstance(rec, dict) or normalize_pengajuan_type(rec.get("tipe_pengajuan", "LPB")) != "LPB":
            continue
        no = nomor_lpb_rekaman(key, rec)
        f = peta.get(no)
        if f is None:
            if lengkap:
                rec.update(accurate_status="tidak_ada", accurate_status_at=waktu)
                laporan["tidak_ada"] += 1
            continue
        status = s(f.get("status", ""))
        laporan[status] += 1
        _catat_status_faktur(rec, f, waktu)
        bayar = pembayaran.get(s(f.get("number", ""))) or pembayaran.get(no) or {}
        if not tutup or status != "lunas":
            continue
        diajukan = s(rec.get("submission_id", "")) and s(rec.get("status_pembayaran", "")).lower() in ("belum transfer", "ajukan ulang")
        if diajukan and effective_post_status(rec) not in ("posted", "unknown"):
            rec.update(
                status_pembayaran="Sudah Transfer", transfer_date=s(f.get("lunasTanggal", "")) or s(bayar.get("tanggal", "")),
                accurate_post_status="posted", accurate_post_error="", accurate_post_source="lunas_di_accurate",
                accurate_purchase_payment_number=s(bayar.get("nomor", "")), accurate_purchase_payment_id=s(bayar.get("id", "")),
                accurate_posted_at=waktu, accurate_posted_by="sinkron lunas Accurate",
            )
            laporan["ditutup"].append({"record_id": s(key), "no_lpb": s(rec.get("no_lpb", "")) or s(key),
                                       "pembayaran": s(bayar.get("nomor", "")), "tanggal": s(rec.get("transfer_date", ""))})
        elif (s(rec.get("accurate_post_source", "")) == "lunas_di_accurate" and not s(rec.get("accurate_purchase_payment_number", ""))
              and s(bayar.get("nomor", ""))):
            # Ditutup lebih dulu tanpa nomor (batas bacaan per sinkron): nomor menyusul pada sinkron berikut.
            rec.update(accurate_purchase_payment_number=s(bayar.get("nomor", "")), accurate_purchase_payment_id=s(bayar.get("id", "")))
            laporan["nomor_terisi"] += 1
    if tutup:
        _tutup_cbd_lunas(db, pembayaran, waktu, laporan)
    return laporan


# ── CBD (bayar di muka) dihubungkan ke LPB yang datang kemudian — owner 16 Des 2026 ──
def kelompok_cbd(db: Dict[str, Any]) -> Dict[Tuple[str, str], Dict[str, List[Tuple[str, Dict[str, Any]]]]]:
    """Pengajuan CBD yang ada di Finance: {(submission_id, PRINCIPAL): {"cbd": [(kunci, rekaman)], "lpb": [LPB terhubung]}}. Satu
    kelompok = satu transfer = satu Purchase Payment untuk semua LPB terhubung (12/12 pelunasan CBD Mei–Des 2026: 1–7 LPB)."""
    out: Dict[Tuple[str, str], Dict[str, List[Tuple[str, Dict[str, Any]]]]] = {}
    for key, rec in (db.get("lpb") or {}).items():
        if not isinstance(rec, dict):
            continue
        if normalize_pengajuan_type(rec.get("tipe_pengajuan", "LPB")) == "CBD":
            sid = s(rec.get("submission_id", ""))
            if sid and s(rec.get("status_pembayaran", "")).lower() != "ajukan ulang":
                out.setdefault((sid, s(rec.get("principle", "")).upper()), {"cbd": [], "lpb": []})["cbd"].append((key, rec))
    for key, rec in (db.get("lpb") or {}).items():
        if isinstance(rec, dict) and s(rec.get("cbd_submission_id", "")):
            grup = out.get((s(rec.get("cbd_submission_id", "")), s(rec.get("cbd_principle", "")).upper()))
            if grup:
                grup["lpb"].append((key, rec))
    return out


def lpb_cbd_lepas(db: Dict[str, Any]) -> List[Tuple[str, Dict[str, Any]]]:
    """LPB belum lunas yang ditandai "CBD TGL …" di keterangan Accurate tetapi belum dihubungkan ke CBD mana pun, TERMASUK yang
    terlanjur diajukan biasa (Finance menolak mempostingnya; dikembalikan ke Pembayaran dulu, baru bisa dihubungkan)."""
    return [(k, r) for k, r in (db.get("lpb") or {}).items() if isinstance(r, dict)
            and normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB")) == "LPB" and s(r.get("accurate_cbd", ""))
            and s(r.get("accurate_status", "")) == "belum_lunas" and not s(r.get("cbd_submission_id", ""))
            and effective_post_status(r) not in ("posted", "unknown")]


def calon_lpb_cbd(db: Dict[str, Any], principle: str) -> List[Tuple[str, Dict[str, Any]]]:
    """LPB yang boleh dihubungkan ke CBD principal ini: belum lunas di Accurate (sinkron terakhir), tidak terkunci (belum diajukan /
    belum terhubung), principal sama ATAU pemasok Accurate yang pernah dipakai principal itu. Bertanda CBD di Accurate lebih dulu."""
    p = s(principle).upper()
    lpb = [(k, r) for k, r in (db.get("lpb") or {}).items()
           if isinstance(r, dict) and normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB")) == "LPB"]
    vendor = {s(r.get("accurate_vendor_no", "")) for _, r in lpb if s(r.get("principle", "")).upper() == p} - {""}
    calon = [(k, r) for k, r in lpb if s(r.get("accurate_status", "")) == "belum_lunas" and not payment_lock_reason(r)
             and (s(r.get("principle", "")).upper() == p or s(r.get("accurate_vendor_no", "")) in vendor)]
    calon.sort(key=lambda x: s(x[1].get("tgl_win", "")), reverse=True)
    return sorted(calon, key=lambda x: not s(x[1].get("accurate_cbd", "")))


def nilai_cbd(cbd: List[Tuple[str, Dict[str, Any]]]) -> Tuple[float, float]:
    """(uang ditransfer, potongan) satu kelompok CBD."""
    return (sum(max(parse_number_id(r.get("nilai_pembayaran", 0)), 0.0) for _, r in cbd),
            sum(max(parse_number_id(r.get("potongan", 0)), 0.0) for _, r in cbd))


def _tutup_cbd_lunas(db: Dict[str, Any], pembayaran: Dict[str, Dict[str, Any]], waktu: str, laporan: Dict[str, Any]) -> None:
    """CBD yang SEMUA LPB terhubungnya lunas di Accurate dan nilainya sudah menutup transfernya (dilunasi manual di Accurate, atau
    terposting tetapi catatannya tertinggal) ditutup seperti LPB. Nilai LPB masih kurang dari CBD = LPB lain belum datang: dibiarkan."""
    for grup in kelompok_cbd(db).values():
        lpb = [r for _, r in grup["lpb"]]
        dibayar, potongan = nilai_cbd(grup["cbd"])
        if (not lpb or any(s(r.get("accurate_status", "")) != "lunas" for r in lpb)
                or sum(float(r.get("accurate_total") or 0.0) for r in lpb) < dibayar + potongan - 1000):
            continue
        bayar = next((b for k, r in grup["lpb"] if (b := pembayaran.get(nomor_lpb_rekaman(k, r))) and s(b.get("nomor", ""))), {})
        for key, rec in grup["cbd"]:
            if effective_post_status(rec) not in ("posted", "unknown"):
                rec.update(
                    status_pembayaran="Sudah Transfer",
                    transfer_date=s(rec.get("transfer_date", "")) or max(s(r.get("accurate_lunas_tanggal", "")) for r in lpb),
                    accurate_post_status="posted", accurate_post_error="", accurate_post_source="lunas_di_accurate",
                    accurate_purchase_payment_number=s(bayar.get("nomor", "")), accurate_purchase_payment_id=s(bayar.get("id", "")),
                    accurate_posted_at=waktu, accurate_posted_by="sinkron lunas Accurate",
                )
                laporan["ditutup"].append({"record_id": s(key), "no_lpb": s(rec.get("invoice_no", "")) or s(key),
                                           "pembayaran": s(bayar.get("nomor", "")), "tanggal": s(rec.get("transfer_date", ""))})
            elif (s(rec.get("accurate_post_source", "")) == "lunas_di_accurate" and s(bayar.get("nomor", ""))
                  and not s(rec.get("accurate_purchase_payment_number", ""))):
                rec.update(accurate_purchase_payment_number=s(bayar.get("nomor", "")), accurate_purchase_payment_id=s(bayar.get("id", "")))
                laporan["nomor_terisi"] += 1


def _catat_status_faktur(rec: Dict[str, Any], f: Dict[str, Any], waktu: str) -> None:
    rec.update(
        accurate_status=s(f.get("status", "")), accurate_status_at=waktu, accurate_invoice_id=s(f.get("id", "")),
        accurate_total=float(f.get("total") or 0.0), accurate_sisa=float(f.get("sisa") or 0.0),
        accurate_lunas_tanggal=s(f.get("lunasTanggal", "")), accurate_vendor_no=s(f.get("vendorNo", "")),
        # Tanda "CBD TGL …" di keterangan faktur Accurate (barang yang sudah dibayar di muka); "" = bukan CBD.
        accurate_cbd=s(f.get("cbd", "")),
    )


# ── Tahap 2 (owner 10 Des 2026): LPB dibuat dari Faktur Pembelian Accurate, admin cukup mengonfirmasi "sudah disetor" ──
_KODE_LPB = re.compile(r"^LPB/\d{4}/([A-Z0-9]*?[A-Z])\d")


def kode_lpb(no: str) -> str:
    """Kode cabang/principal di nomor LPB: LPB/2612/FRMT00008 -> FRMT, LPB/2601/MT0035 -> MT ("" bila bukan pola LPB)."""
    m = _KODE_LPB.match(normalize_lpb_no(no))
    return m.group(1) if m else ""


def principal_dari_riwayat(db: Dict[str, Any]) -> Tuple[Dict[Tuple[str, str], str], Dict[str, str]]:
    """Principal yang dipakai admin selama ini per (kode nomor LPB, vendor Accurate) dan per vendor saja — terbanyak menang.
    Kode ikut menentukan: satu vendor bisa dua principal (Forisa: FRMT = MT, lainnya GT). ponytail: suara terbanyak; seri =
    yang lebih dulu tercatat; salah ketik minoritas kalah. Hasilnya tetap bisa diubah admin di layar."""
    per_kode: Dict[Tuple[str, str], Counter] = {}
    per_vendor: Dict[str, Counter] = {}
    for key, rec in (db.get("lpb") or {}).items():
        if not isinstance(rec, dict) or s(rec.get("sumber", "")) == "accurate":
            continue  # hanya pilihan admin, bukan tebakan sinkron sebelumnya
        vendor, pr = s(rec.get("accurate_vendor_no", "")), s(rec.get("principle", ""))
        if not vendor or not pr:
            continue
        per_kode.setdefault((kode_lpb(nomor_lpb_rekaman(key, rec)), vendor), Counter())[pr] += 1
        per_vendor.setdefault(vendor, Counter())[pr] += 1
    terbanyak = lambda c: c.most_common(1)[0][0]  # noqa: E731
    return {k: terbanyak(c) for k, c in per_kode.items()}, {k: terbanyak(c) for k, c in per_vendor.items()}


def buat_lpb_dari_accurate(db: Dict[str, Any], faktur: List[Dict[str, Any]], waktu: str) -> List[Dict[str, str]]:
    """Faktur Pembelian Accurate bernomor LPB/ yang BELUM lunas dan belum ada di Pembayaran -> rekaman LPB baru (sumber
    "accurate"). Dari Accurate: No. LPB, Tgl WIN (transDate), J. Tempo WIN (dueDate), Nilai WIN (totalAmount), principal (riwayat
    admin per kode+vendor, lalu per vendor, lalu nama vendor Accurate). Isian invoice principal dan Tanggal setor tetap dari admin;
    tanpa Tanggal setor rekaman tidak bisa diajukan (cart/create). Faktur lunas/draf, nomor non-LPB (RBL/, RI., PRT.) dan nomor
    yang pernah DIHAPUS admin (db["lpb_diabaikan"], diisi /payments/delete) dilewati. Pemanggil memegang _PAYMENTS_DB_LOCK dan
    menyimpan."""
    lpb = db.setdefault("lpb", {})
    ada = set(lpb.keys()) | {nomor_lpb_rekaman(k, r) for k, r in lpb.items() if isinstance(r, dict)} | set(db.get("lpb_diabaikan") or {})
    per_kode, per_vendor = principal_dari_riwayat(db)
    dibuat: List[Dict[str, str]] = []
    for f in faktur:
        if not isinstance(f, dict) or s(f.get("status", "")) != "belum_lunas":
            continue
        no = s(f.get("number", ""))
        key = normalize_lpb_no(no)
        if not key.startswith("LPB/") or key in ada:
            continue
        vendor = s(f.get("vendorNo", ""))
        principle = per_kode.get((kode_lpb(key), vendor)) or per_vendor.get(vendor) or s(f.get("vendorName", ""))
        lpb[key] = {
            "record_id": key, "no_lpb": no, "tipe_pengajuan": "LPB", "principle": principle,
            "tgl_setor": "", "tgl_win": s(f.get("tanggal", "")), "tgl_jtempo_win": s(f.get("jatuhTempo", "")),
            "nilai_win": round(float(f.get("total") or 0.0), 2), "tgl_terima_barang": "",
            "tgl_invoice": "", "invoice_no": "", "nilai_invoice": "", "jt_invoice": "", "actual_date": "", "tgl_pembayaran": "",
            "gap_nilai": 0.0, "status_pembayaran": "", "payment_method": "", "submitted_at": "", "submitted_by": "",
            "submission_id": "", "draft_id": "", "potongan": 0.0, "nilai_pembayaran": 0.0, "target_payment_date": "",
            "jenis_dokumen": "", "nomor_dokumen": "", "keterangan": "",
            "sumber": "accurate", "created_at": waktu, "created_by": "sinkron Accurate",
        }
        _catat_status_faktur(lpb[key], f, waktu)
        ada.add(key)
        dibuat.append({"no_lpb": no, "principle": principle})
    return dibuat


# Isian admin yang diambil dari unggahan Excel saat MELENGKAPI LPB dari Accurate (Tgl/Nilai WIN tetap dari Accurate).
_ISIAN_UNGGAH_LENGKAPI = ("tgl_setor", "tgl_terima_barang", "tgl_invoice", "invoice_no", "nilai_invoice", "jt_invoice", "actual_date",
                          "tgl_pembayaran", "jenis_dokumen", "nomor_dokumen", "keterangan", "nomor_va")


def bisa_dilengkapi_unggahan(rec: Dict[str, Any]) -> bool:
    """LPB buatan sinkron Accurate yang belum disetor dan tidak terkunci: baris unggahan Excel bernomor sama MELENGKAPINYA
    (bukan "sudah ada di sistem"), supaya kebiasaan unggah admin tetap jalan."""
    return s(rec.get("sumber", "")) == "accurate" and not s(rec.get("tgl_setor", "")) and not payment_lock_reason(rec)


def lengkapi_dari_unggahan(rec: Dict[str, Any], row: Dict[str, Any], waktu: str, user: str) -> None:
    for k in _ISIAN_UNGGAH_LENGKAPI:
        if k in row:
            rec[k] = row[k]
    if s(row.get("principle", "")):
        rec["principle"] = s(row["principle"])
    nilai_invoice = parse_number_id(rec.get("nilai_invoice", 0) or 0)
    rec["gap_nilai"] = float(rec.get("nilai_win", 0) or 0.0) - nilai_invoice if nilai_invoice > 0 else 0.0
    rec.update(dilengkapi_at=waktu, dilengkapi_by=user)


def calon_nomor_pembayaran(db: Dict[str, Any], faktur: List[Dict[str, Any]], batas: int = 60) -> List[str]:
    """Nomor faktur yang perlu nomor pembayaran Accurate: akan ditutup sekarang, atau sudah ditutup sinkron tanpa nomor (≤ batas).
    ponytail: 2 detail.do per faktur pada jatah ≤4/detik -> 60 ≈ 30 dtk, supaya tombol Segarkan selesai < 1 menit; penutupan
    tidak menunggu nomor (nomor menyusul tiap penyegaran/penjadwal). Naikkan bila penyegaran dijadikan tugas latar."""
    lunas = {normalize_lpb_no(s(f.get("number", ""))): s(f.get("number", "")) for f in faktur
             if isinstance(f, dict) and s(f.get("status", "")) == "lunas"}
    out: List[str] = []
    for key, rec in (db.get("lpb") or {}).items():
        if not isinstance(rec, dict) or normalize_pengajuan_type(rec.get("tipe_pengajuan", "LPB")) != "LPB":
            continue
        asli = lunas.get(nomor_lpb_rekaman(key, rec))
        if not asli:
            continue
        akan_ditutup = (s(rec.get("submission_id", "")) and s(rec.get("status_pembayaran", "")).lower() in ("belum transfer", "ajukan ulang")
                        and effective_post_status(rec) not in ("posted", "unknown"))
        tanpa_nomor = s(rec.get("accurate_post_source", "")) == "lunas_di_accurate" and not s(rec.get("accurate_purchase_payment_number", ""))
        if akan_ditutup or tanpa_nomor:
            out.append(asli)
    for grup in kelompok_cbd(db).values():  # CBD yang ditutup karena LPB terhubungnya lunas: cukup satu LPB untuk nomornya
        if any(effective_post_status(r) not in ("posted", "unknown") or (s(r.get("accurate_post_source", "")) == "lunas_di_accurate"
               and not s(r.get("accurate_purchase_payment_number", ""))) for _, r in grup["cbd"]):
            out += [x for k, r in grup["lpb"][:1] if (x := lunas.get(nomor_lpb_rekaman(k, r)))]
    return sorted(set(out))[:batas]


def payment_field_changed(field: str, old: Any, new: Any) -> bool:
    """Perubahan NYATA satu isian (angka/tanggal/tipe dinormalisasi) — dipakai kunci BL-05 dan pratinjau Excel SPPD."""
    if isinstance(old, (dict, list, tuple)) or isinstance(new, (dict, list, tuple)):
        # Nilai non-skalar (jawaban Accurate, bukti transfer): s() memanggil pd.isna -> array -> ValueError (putaran 2 butir 4).
        canon = lambda v: json.dumps(v, sort_keys=True, default=str, ensure_ascii=False)  # noqa: E731
        return canon(old) != canon(new)
    if field in PAYMENT_MONEY_FIELDS:
        return abs(parse_number_id(old) - parse_number_id(new)) > 0.005
    if field in SPPD_EXCEL_DATE_FIELDS:
        return (_normalize_yyyy_mm_dd(s(old)) or s(old)) != (_normalize_yyyy_mm_dd(s(new)) or s(new))
    if field == "tipe_pengajuan":
        return normalize_pengajuan_type(old) != normalize_pengajuan_type(new)
    return s(old) != s(new)


def payment_locked_field_changes(before: Dict[str, Any], after: Dict[str, Any]) -> List[str]:
    """Isian yang BERUBAH dari `before` ke `after` dan tidak dikecualikan kunci (urut nama)."""
    skip = PAYMENT_LOCK_EXEMPT_FIELDS | _PAYMENT_LOCK_DERIVED_FIELDS
    return sorted(f for f in set(before) | set(after) if f not in skip and payment_field_changed(f, before.get(f), after.get(f)))


def payment_lock_entry(key: str, rec: Dict[str, Any], reason: str, **extra: Any) -> Dict[str, Any]:
    return {"record_id": s(key), "no_lpb": s(rec.get("no_lpb", "")), "principle": s(rec.get("principle", "")), "reason": reason, **extra}


def payment_lock_message(action: str, locked: List[Dict[str, Any]]) -> str:
    shown = ", ".join(f"{x['no_lpb'] or x['record_id']} ({x['reason']})" for x in locked[:5])
    extra = f" dan {len(locked) - 5} lainnya" if len(locked) > 5 else ""
    # Judul netral: alasan (diajukan / ditransfer / terposting / tidak pasti) ada per rekaman.
    return f"{action} ditolak — rekaman terkunci: {shown}{extra}. Tidak ada yang diubah."


def apply_sppd_excel_rows(db: Dict[str, Any], rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Unggah Excel data SPPD — SATU jalur untuk pratinjau dan eksekusi (S6-0e butir 1+4). Mengubah `db` (salinan per
    request, AM-012) berurutan per baris; pemanggil menyimpan HANYA bila tidak ada `errors`/`locked`.
    Baris rekaman terkunci yang mengubah sesuatu -> `locked` (seluruh unggahan ditolak); yang tidak mengubah apa pun
    -> `unchanged`."""
    changes: List[Dict[str, Any]] = []
    unchanged: List[Dict[str, Any]] = []
    locked: List[Dict[str, Any]] = []
    not_found: List[str] = []
    errors: List[str] = []
    changed_fields: Dict[str, int] = {}
    for item in rows:
        row_id = s(item.get("record_id", "")) or s(item.get("no_lpb", ""))
        key = resolve_payment_record_key(db, row_id)
        if not key or key not in db.get("lpb", {}):
            not_found.append(row_id or "-")
            continue
        rec = db["lpb"][key]
        next_no_lpb = s(item.get("no_lpb", rec.get("no_lpb", "")))
        if next_no_lpb and find_lpb_duplicate_key(db, next_no_lpb, exclude_key=key):
            errors.append(f"No. LPB {next_no_lpb} sudah dipakai record lain.")
            continue
        diffs = [{"field": f, "old": rec.get(f, ""), "new": v} for f, v in item.items()
                 if f != "record_id" and f not in SPPD_EXCEL_FORBIDDEN_FIELDS and payment_field_changed(f, rec.get(f, ""), v)]
        reason = payment_lock_reason(rec)
        if reason and any(d["field"] not in PAYMENT_LOCK_EXEMPT_FIELDS for d in diffs):
            locked.append(payment_lock_entry(key, rec, reason, fields=diffs))
            continue
        entry = {"record_id": key, "no_lpb": s(rec.get("no_lpb", "")), "principle": s(rec.get("principle", "")), "fields": diffs}
        if not diffs:
            unchanged.append(entry)
            continue
        for d in diffs:
            rec[d["field"]] = d["new"]
            changed_fields[d["field"]] = changed_fields.get(d["field"], 0) + 1
        if any(d["field"] in ("nilai_invoice", "nilai_win") for d in diffs):
            try:
                rec["gap_nilai"] = float(parse_number_id(rec.get("nilai_win", 0))) - float(parse_number_id(rec.get("nilai_invoice", 0)))
            except Exception:
                rec["gap_nilai"] = 0.0
        changes.append(entry)
    return {"updated": len(changes), "unchanged": len(unchanged), "changes": changes, "unchanged_records": unchanged,
            "locked": locked, "not_found": not_found, "errors": errors, "changed_fields": changed_fields}


def plan_principle_rename(db: Dict[str, Any], old_name: str, new_name: str) -> Tuple[Dict[str, Any], List[str]]:
    """Ganti nama principal (Replace All) — SATU jalur untuk pratinjau dan eksekusi. Rekaman terkunci DILEWATI dan
    dihitung (it08: "tidak diubah: N ditransfer"); mapping Finance yang berkunci nama ikut dilaporkan (it08 #15)."""
    to_change: List[str] = []
    locked: List[Dict[str, Any]] = []
    per_status: Dict[str, int] = {}
    for key, rec in db.get("lpb", {}).items():
        if s(rec.get("principle", "")).upper() != s(old_name).upper():
            continue
        status = s(rec.get("status_pembayaran", "")) or "Draf"
        per_status[status] = per_status.get(status, 0) + 1
        reason = payment_lock_reason(rec)
        if reason:
            locked.append(payment_lock_entry(key, rec, reason))
        else:
            to_change.append(s(key))
    mappings = db.get("finance_mappings", {}) if isinstance(db.get("finance_mappings"), dict) else {}
    has_old = finance_mapping_key(old_name) in mappings
    has_new = finance_mapping_key(new_name) in mappings
    report = {
        "matched": len(to_change) + len(locked),
        "replaced": len(to_change),
        "locked_skipped": len(locked),
        "locked": locked[:50],
        "per_status": per_status,
        "finance_mapping": {"old_name_has_mapping": has_old, "new_name_has_mapping": has_new,
                            "needs_remap": bool(to_change) and has_old and not has_new},
        "samples": to_change[:20],
    }
    return report, to_change


def wita_now() -> pd.Timestamp:
    """Waktu sekarang di WITA (naif). Server produksi berjalan UTC; "hari ini"/"besok" untuk tanggal bayar dan
    surat SPPD mengikuti WITA. ponytail: offset tetap UTC+8 — Indonesia tanpa DST."""
    return (pd.Timestamp.now(tz="UTC") + pd.Timedelta(hours=8)).tz_localize(None)


DRY_RUN_INVALID = "Nilai dry_run tidak dikenal: pakai 1/true (pratinjau) atau 0/false (terapkan). Tidak ada yang diubah."
_DRY_RUN_VALUES = {"1": True, "true": True, "0": False, "false": False}


def parse_flag(raw: Any) -> Optional[bool]:
    """Bendera tulis/pratinjau dari JSON: boolean, atau 1/0/"1"/"0"/"true"/"false" (tanpa beda huruf). Lainnya None
    -> pemanggil 400 (gagal-tertutup; dulu bool("false") = True)."""
    if isinstance(raw, bool):
        return raw
    return _DRY_RUN_VALUES.get(str(raw).strip().lower()) if isinstance(raw, (int, str)) else None


def dry_run_flag(request: Request, payload: Optional[Dict[str, Any]] = None) -> Optional[bool]:
    """Pratinjau tanpa tulis (S6-0e): `?dry_run=` dan/atau badan JSON `"dry_run"`. GAGAL-TERTUTUP (putaran 2 butir 5):
    hanya 1/true (pratinjau) dan 0/false (terapkan) dikenal — nilai lain = None -> pemanggil menjawab 400, BUKAN
    dianggap "bukan pratinjau" lalu menulis. Tidak ada keduanya = False (terapkan, perilaku lama)."""
    found: List[bool] = []
    values = request.query_params.getlist("dry_run")
    if len(values) > 1:
        return None  # putaran 3: ?dry_run=1&dry_run=0 — Starlette memakai nilai TERAKHIR -> dulu menulis
    if values:
        flag = _DRY_RUN_VALUES.get(s(values[0]).lower())
        if flag is None:
            return None
        found.append(flag)
    if isinstance(payload, dict) and "dry_run" in payload:
        flag = parse_flag(payload.get("dry_run"))
        if flag is None:
            return None
        found.append(flag)
    if len(set(found)) > 1:
        return None  # query dan badan bertentangan
    return found[0] if found else False


def server_time_to_wita(value: Any) -> str:
    """Jejak waktu ledger (submitted_at, created_at, accurate_posted_at, …) ditulis jam SERVER naif
    (pd.Timestamp.now()); untuk tampilan dikonversi ke WITA. Teks tak terbaca dikembalikan apa adanya.
    ponytail: menganggap zona server tidak berubah sejak jejak ditulis — jejak dari mesin berzona lain bergeser."""
    import datetime as _dt
    text = s(value)
    if not text:
        return ""
    try:
        moment = _dt.datetime.fromisoformat(text)
    except ValueError:
        return text
    return moment.astimezone(_dt.timezone(_dt.timedelta(hours=8))).strftime("%Y-%m-%d %H:%M:%S")


def sppd_last_sequence_for(settings: Dict[str, Any], year: int, month: int, db: Dict[str, Any]) -> int:
    """Nomor urut terakhir yang berlaku untuk bulan SURAT (year, month). Owner 14 Des 2026: penomoran SPPD PER BULAN
    (sebelumnya per tahun, D-05/C10 8 Okt 2026) — bulan yang lebih baru dari periode urutan tersimpan mulai dari 0 (nomor
    pertama 001); di dalam satu bulan urutan tidak pernah turun. Periode kosong (data lama) diisi get_sppd_settings dari nomor
    yang sudah terbit; tanpa bulan sama sekali = dibandingkan per tahun saja (diteruskan, tidak turun).
    Owner 16 Des 2026: tanggal surat = tanggal BAYAR, jadi bulan surat bisa MUNDUR (31 Des menerbitkan surat 1 Jan, lalu surat
    31 Des lagi): bulan lama memakai urutannya sendiri (sequence_lama), bukan urutan bulan terbaru. Nomor bulan itu yang sudah
    terbit di ledger selalu ikut dihitung, jadi tidak pernah terbit dua kali."""
    year, month = int(year), int(month)
    terbit = 0
    for section in ("lpb", "submissions"):
        records = db.get(section) if isinstance(db.get(section), dict) else {}
        for rec in records.values():
            sppd_no = s(rec.get("sppd_no", "")) if isinstance(rec, dict) else ""
            m = re.match(r"^\s*(\d+)\s*/", sppd_no)
            if m and sppd_no_period(sppd_no) == (year, month):
                terbit = max(terbit, int(m.group(1)))
    stored_year, stored_month = settings.get("sequence_year"), settings.get("sequence_month")
    if stored_year and (year > int(stored_year) or (stored_month and year == int(stored_year) and month > int(stored_month))):
        return terbit
    if stored_year and stored_month and (year, month) < (int(stored_year), int(stored_month)):
        lama = max(terbit, int((settings.get("sequence_lama") or {}).get(f"{year}-{month:02d}", 0)))
        if lama:
            return lama
        # Bulan lama tanpa jejak apa pun: urutan terbaru diteruskan (lebih baik melompat daripada nomor ganda).
    return max(terbit, int(settings.get("last_sequence", 0)))


def catat_urutan_sppd(settings: Dict[str, Any], year: int, month: int, seq: int) -> None:
    """Simpan `seq` sebagai nomor urut terakhir bulan (year, month). last_sequence + sequence_year/month = bulan TERBARU; urutan
    bulan lain disimpan di sequence_lama {"YYYY-MM": n} supaya surat bertanggal bulan lama tidak memakai ulang nomor."""
    milik = (int(settings.get("sequence_year") or 0), int(settings.get("sequence_month") or 0))
    lama = dict(settings.get("sequence_lama") or {})
    if (int(year), int(month)) < milik:
        lama[f"{int(year)}-{int(month):02d}"] = int(seq)
    else:
        if milik[1] and (int(year), int(month)) != milik:
            lama[f"{milik[0]}-{milik[1]:02d}"] = int(settings.get("last_sequence", 0))
        settings["last_sequence"], settings["sequence_year"], settings["sequence_month"] = int(seq), int(year), int(month)
    settings["sequence_lama"] = lama


def default_sppd_settings(db: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    try:
        start_seq = int(os.getenv("SPPD_SEQ_START", "6"))
    except Exception:
        start_seq = 6
    legacy_last = start_seq - 1
    if isinstance(db, dict) and "sppd_seq" in db:
        try:
            legacy_last = int(db.get("sppd_seq", legacy_last))
        except Exception:
            pass
    return {
        "last_sequence": max(0, legacy_last),
        # Tahun + bulan surat pemilik last_sequence; diisi sistem saat nomor terbit / setelan / restore. sequence_lama = urutan
        # terakhir bulan-bulan sebelumnya (catat_urutan_sppd).
        "sequence_year": None,
        "sequence_month": None,
        "sequence_lama": {},
        "number_template": "{seq:03d}/SPA/PDSB/{roman_month}/{year}",
        "fixed_jaminan_date": "2026-02-19",
        "maturity_months": 6,
        "items_per_page": max(1, int(os.getenv("SPPD_TRANSFER_ITEMS_PER_PAGE", "7"))),
    }

def normalize_sppd_settings(raw: Dict[str, Any], db: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    defaults = default_sppd_settings(db)
    raw = raw if isinstance(raw, dict) else {}
    settings = {**defaults, **raw}
    try:
        settings["last_sequence"] = max(0, int(settings.get("last_sequence", defaults["last_sequence"])))
    except Exception:
        settings["last_sequence"] = defaults["last_sequence"]
    try:
        year = settings.get("sequence_year")
        settings["sequence_year"] = int(year) if year not in (None, "") and 2000 <= int(year) <= 9999 else None
    except (TypeError, ValueError):
        settings["sequence_year"] = None
    try:
        month = settings.get("sequence_month")
        settings["sequence_month"] = int(month) if month not in (None, "") and 1 <= int(month) <= 12 else None
    except (TypeError, ValueError):
        settings["sequence_month"] = None
    settings["number_template"] = s(settings.get("number_template", defaults["number_template"])) or defaults["number_template"]
    fixed_date = _normalize_yyyy_mm_dd(s(settings.get("fixed_jaminan_date", defaults["fixed_jaminan_date"])))
    settings["fixed_jaminan_date"] = fixed_date or defaults["fixed_jaminan_date"]
    try:
        settings["maturity_months"] = max(1, min(24, int(settings.get("maturity_months", defaults["maturity_months"]))))
    except Exception:
        settings["maturity_months"] = defaults["maturity_months"]
    try:
        settings["items_per_page"] = max(1, min(20, int(settings.get("items_per_page", defaults["items_per_page"]))))
    except Exception:
        settings["items_per_page"] = defaults["items_per_page"]
    return settings

def infer_sppd_sequence_year(db: Dict[str, Any]) -> Optional[int]:
    """Tahun terbit terbaru dari nomor SPPD yang sudah terbit (lpb + submissions; tahun = 4 digit terakhir nomor).
    Untuk data sebelum sequence_year ada (review S6-0a): tanpa ini, nomor pertama yang terbit setelah 1 Januari
    meneruskan urutan tahun lalu (046) alih-alih 001."""
    years = []
    for section in ("lpb", "submissions"):
        records = db.get(section) if isinstance(db.get(section), dict) else {}
        for rec in records.values():
            sppd_no = s(rec.get("sppd_no", "")) if isinstance(rec, dict) else ""
            year = sppd_no_year(sppd_no) if re.match(r"^\s*\d+\s*/", sppd_no) else None
            if year is not None:
                years.append(year)
    return max(years) if years else None


def infer_sppd_sequence_month(db: Dict[str, Any], year: int) -> Optional[int]:
    """Bulan terbit terbaru tahun `year` dari nomor SPPD yang sudah terbit (data sebelum urutan per bulan, 14 Des 2026)."""
    months = []
    for section in ("lpb", "submissions"):
        records = db.get(section) if isinstance(db.get(section), dict) else {}
        for rec in records.values():
            per = sppd_no_period(s(rec.get("sppd_no", ""))) if isinstance(rec, dict) else None
            if per is not None and per[0] == int(year):
                months.append(per[1])
    return max(months) if months else None


def get_sppd_settings(db: Dict[str, Any]) -> Dict[str, Any]:
    settings = normalize_sppd_settings(db.get("sppd_settings", {}), db)
    if settings.get("sequence_year") is None:
        settings["sequence_year"] = infer_sppd_sequence_year(db)
    if settings.get("sequence_month") is None and settings.get("sequence_year"):
        settings["sequence_month"] = infer_sppd_sequence_month(db, int(settings["sequence_year"]))
    db["sppd_settings"] = settings
    return settings

def next_sppd_number(db: Dict[str, Any], dt: pd.Timestamp) -> Tuple[int, str, Dict[str, Any]]:
    """Nomor SPPD berikutnya untuk tanggal SURAT `dt` (= tanggal bayar): bulan baru otomatis mulai 001 (owner 14 Des 2026)."""
    settings = get_sppd_settings(db)
    next_seq = sppd_last_sequence_for(settings, int(dt.year), int(dt.month), db) + 1
    catat_urutan_sppd(settings, int(dt.year), int(dt.month), next_seq)
    db["sppd_seq"] = settings["last_sequence"]
    return next_seq, format_sppd_number_with_template(next_seq, dt, s(settings.get("number_template", ""))), settings

def _docx_paragraph_text(p: ET.Element, ns: Dict[str, str]) -> str:
    texts = []
    for t in p.findall(".//w:t", ns):
        texts.append(t.text or "")
    return "".join(texts)

def _docx_set_paragraph_text(p: ET.Element, text: str, ns: Dict[str, str]) -> None:
    t_nodes = p.findall(".//w:t", ns)
    if not t_nodes:
        return
    t_nodes[0].text = text
    t_nodes[0].set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    for t in t_nodes[1:]:
        t.text = ""

def _docx_clear_highlights(element: ET.Element, ns: Dict[str, str]) -> None:
    for r_pr in element.findall(".//w:rPr", ns):
        for highlight in list(r_pr.findall("w:highlight", ns)):
            r_pr.remove(highlight)

def _docx_set_prefix_value(p: ET.Element, prefix: str, value: str, ns: Dict[str, str]) -> None:
    _docx_clear_highlights(p, ns)
    t_nodes = p.findall(".//w:t", ns)
    if not t_nodes:
        return
    # xml:space="preserve": tanpa itu Word membuang spasi ekor "Makassar, " -> tercetak "Makassar,24 Februari 2026".
    for node in t_nodes[:2]:
        node.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    if len(t_nodes) == 1:
        t_nodes[0].text = f"{prefix}{value}"
        return
    t_nodes[0].text = prefix
    t_nodes[1].text = value
    for t in t_nodes[2:]:
        t.text = ""

_W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml"
_XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
# Urutan anak w:pPr menurut skema OOXML (CT_PPrBase). Elemen di luar urutan = Word menawarkan "perbaiki dokumen".
_PPR_ORDER = (
    "pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl", "numPr", "suppressLineNumbers", "pBdr", "shd",
    "tabs", "suppressAutoHyphens", "kinsoku", "wordWrap", "overflowPunct", "topLinePunct", "autoSpaceDE", "autoSpaceDN", "bidi",
    "adjustRightInd", "snapToGrid", "spacing", "ind", "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc", "textDirection",
    "textAlignment", "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange",
)


def _docx_local(el: ET.Element) -> str:
    return el.tag.rsplit("}", 1)[-1]


def _docx_ppr_set(p: ET.Element, name: str, val: Optional[str] = None) -> ET.Element:
    """Pasang/ganti satu properti paragraf (keepNext, keepLines, pageBreakBefore, jc) di posisi yang sah menurut skema."""
    ppr = p.find(f"{{{_W_NS}}}pPr")
    if ppr is None:
        ppr = ET.Element(f"{{{_W_NS}}}pPr")
        p.insert(0, ppr)
    el = ppr.find(f"{{{_W_NS}}}{name}")
    if el is None:
        rank = _PPR_ORDER.index(name)
        pos = next((i for i, c in enumerate(ppr) if _docx_local(c) in _PPR_ORDER and _PPR_ORDER.index(_docx_local(c)) > rank), len(ppr))
        el = ET.Element(f"{{{_W_NS}}}{name}")
        ppr.insert(pos, el)
    if val is not None:
        el.set(f"{{{_W_NS}}}val", val)
    return el


def _docx_remove_tags(root: ET.Element, name: str) -> None:
    """Buang semua elemen w:<name> (mis. proofErr: tanda periksa ejaan, tidak tercetak)."""
    tag = f"{{{_W_NS}}}{name}"
    for parent in list(root.iter()):
        for child in [c for c in parent if c.tag == tag]:
            parent.remove(child)


def _docx_strip_trailing_tabs(p: ET.Element) -> None:
    """Buang run ekor yang isinya hanya tab/kosong: di paragraf rata kiri-kanan, tab ekor membuat baris pecah lalu teks merenggang."""
    for child in reversed(list(p)):
        if _docx_local(child) == "proofErr":
            p.remove(child)
            continue
        if _docx_local(child) != "r":
            break
        isi = [c for c in child if _docx_local(c) != "rPr"]
        if any(_docx_local(c) != "tab" and not (_docx_local(c) == "t" and not (c.text or "").strip()) for c in isi):
            break
        p.remove(child)


def _docx_set_field_value(p: ET.Element, value: str, ns: Dict[str, str], fallback_text: str) -> None:
    """Baris "Label<TAB>: nilai": tab SEBELUM titik dua dipertahankan (titik dua sejajar), semua run SESUDAH nilai dibuang
    (tab ekor), dan paragraf dibuat rata kiri supaya nama PT/bank panjang tidak merenggang saat dicetak."""
    _docx_clear_highlights(p, ns)
    t_nodes = p.findall(".//w:t", ns)
    if not t_nodes:
        return
    colon_idx = None
    for idx, node in enumerate(t_nodes):
        if ":" in (node.text or ""):
            colon_idx = idx
    if colon_idx is None:
        _docx_set_paragraph_text(p, fallback_text, ns)
    else:
        node = t_nodes[colon_idx]
        before = (node.text or "").split(":", 1)[0]
        node.text = f"{before}: {value}"
        node.set(_XML_SPACE, "preserve")
        children = list(p)
        run_idx = next(i for i, c in enumerate(children) if node in c.iter())
        for trailing in children[run_idx + 1:]:
            if _docx_local(trailing) in ("r", "proofErr"):
                p.remove(trailing)
    _docx_strip_trailing_tabs(p)
    _docx_ppr_set(p, "jc", "left")

# Owner 14 Des 2026: di surat SPPD nama bank & penerima ditulis seperti contoh ("Bank Permata", "PT Forisa Nusapersada"), bukan
# HURUF BESAR master rekening. Singkatan resmi tetap huruf besar; nama di master yang sudah berhuruf campuran dipakai apa adanya.
_SINGKATAN_SURAT = {s_: s_ for s_ in ("PT", "CV", "UD", "URC", "PZ", "FKS", "HSBC", "CTBC", "CIMB", "BCA", "BNI", "BRI", "BTN", "BSI",
                                      "OCBC", "NISP", "UOB", "DBS", "MUFG", "VA", "DF", "ABC", "GT", "MT")}
_SINGKATAN_SURAT.update({"TBK": "Tbk", "JPMORGAN": "JPMorgan"})


def nama_surat(teks: Any) -> str:
    """"BANK PERMATA" -> "Bank Permata", "PT KINO INDONESIA TBK" -> "PT Kino Indonesia Tbk"; teks berhuruf kecil = apa adanya."""
    t = s(teks)
    if not t or any(c.islower() for c in t):
        return t
    def kata(m: "re.Match[str]") -> str:
        w = m.group(0)
        inti, titik = w.rstrip("."), w[len(w.rstrip(".")):]  # "PT." tetap singkatan
        return _SINGKATAN_SURAT[inti] + titik if inti in _SINGKATAN_SURAT else w[:1] + w[1:].lower()
    return re.sub(r"[A-Z0-9][A-Z0-9'.]*", kata, t)


def _docx_replace_date_after_keyword(p: ET.Element, keyword: str, date_text: str, ns: Dict[str, str]) -> bool:
    _docx_clear_highlights(p, ns)
    t_nodes = p.findall(".//w:t", ns)
    if not t_nodes:
        return False
    chunks = []
    pos = 0
    full = ""
    for node in t_nodes:
        text = node.text or ""
        start = pos
        full += text
        pos += len(text)
        chunks.append((node, start, pos))
    keyword_idx = full.lower().find(keyword.lower())
    if keyword_idx < 0:
        return False
    match = re.search(r"\d{1,2}\s+([A-Za-zÀ-ÿ]+)\s+\d{4}", full[keyword_idx:])
    if not match:
        return False
    # Owner 14 Des 2026: tanggal (termasuk jatuh tempo) ditulis "14 April 2027", bukan huruf besar templat lama ("24 JUNI 2026").
    start = keyword_idx + match.start()
    end = keyword_idx + match.end()
    first_node: Optional[ET.Element] = None
    for node, node_start, node_end in chunks:
        if node_end <= start or node_start >= end:
            continue
        before = (node.text or "")[:max(0, start - node_start)] if node_start <= start < node_end else ""
        after = (node.text or "")[max(0, end - node_start):] if node_start < end <= node_end else ""
        if first_node is None:
            node.text = f"{before}{date_text}{after}"
            node.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
            first_node = node
        else:
            node.text = after
    return first_node is not None

def _docx_register_namespaces(xml_bytes: bytes) -> Dict[str, str]:
    namespace_map: Dict[str, str] = {}
    seen: Set[str] = set()
    for _, ns_def in ET.iterparse(io.BytesIO(xml_bytes), events=("start-ns",)):
        prefix, uri = ns_def
        namespace_map[prefix] = uri
        if prefix in seen:
            continue
        seen.add(prefix)
        try:
            ET.register_namespace(prefix, uri)
        except ValueError:
            continue
    return namespace_map

def _docx_preserve_namespace_declarations(xml_bytes: bytes, namespace_map: Dict[str, str]) -> bytes:
    text = xml_bytes.decode("utf-8")
    root_start = 0
    if text.startswith("<?xml"):
        root_start = text.find("<", text.find("?>") + 2)
    root_end = text.find(">", root_start)
    if root_start < 0 or root_end < 0:
        return xml_bytes
    root_open = text[root_start:root_end]
    additions = []
    for prefix, uri in namespace_map.items():
        if prefix == "xml":
            continue
        if prefix:
            marker = f"xmlns:{prefix}="
            attr = f' xmlns:{prefix}="{uri}"'
        else:
            marker = "xmlns="
            attr = f' xmlns="{uri}"'
        if marker not in root_open:
            additions.append(attr)
    if not additions:
        return xml_bytes
    return (text[:root_end] + "".join(additions) + text[root_end:]).encode("utf-8")

def _label_prefix(text: str, default: str) -> str:
    if ":" in text:
        return text.split(":", 1)[0].strip()
    return default


def _docx_unique_para_ids(root: ET.Element, taken: Set[str], seed: str) -> None:
    """w14:paraId wajib unik di seluruh paket (< 0x80000000); paragraf hasil deepcopy membawa id templat -> diganti.
    Acak ber-seed nomor SPPD: render ulang dokumen yang sama menghasilkan id yang sama."""
    rng = random.Random(seed)
    para_id, text_id = f"{{{_W14_NS}}}paraId", f"{{{_W14_NS}}}textId"
    for p in root.iter(f"{{{_W_NS}}}p"):
        pid = (p.get(para_id) or "").upper()
        if not pid:
            continue
        while pid in taken:
            pid = f"{rng.randrange(1, 0x80000000):08X}"
            p.set(para_id, pid)
            if p.get(text_id) is not None:
                p.set(text_id, f"{rng.randrange(1, 0x80000000):08X}")
        taken.add(pid)


# Geometri daftar transfer templat Bank Panin (24 Feb 2026), twip dari margin kiri: label mulai di 720 (ind 360 + firstLine
# 360); titik dua di tab bawaan ke-4 = 2880; nilai mulai 2880 + lebar ": " Calibri 11 = 2988. Diukur dari PDF ekspor Word 16
# (titik dua x=144,0 pt, nilai x=149,4 pt). ponytail: konstanta milik templat ini — templat baru dengan tab lain = ukur ulang
# lewat test_sppd_docx_print.py (cek geometri) lalu ganti angka ini.
_SPPD_AWAL_LABEL = 720
_SPPD_TAB_LABEL = (2160, 2880)
_SPPD_KOLOM_NILAI = 2988


def sppd_contoh_items(n: int) -> List[Dict[str, Any]]:
    """Penerima contoh untuk Tes unduh Word (tanpa data asli): nama PT sangat panjang, rekening berawalan 00, nominal besar."""
    nama = [
        "PT Contoh Principal Nusantara Sejahtera Abadi Makmur Indonesia Timur Tbk",
        "PT Contoh Dua",
        "CV Contoh Tiga Bersaudara",
    ]
    return [{
        "principle": f"CONTOH {i + 1}",
        "bank": ["Bank Central Asia", "Bank Rakyat Indonesia (Persero) Tbk", "Bank Mandiri"][i % 3],
        "rekening": f"00{1234567 + i * 1111:08d}",
        "penerima": nama[i % 3] + ("" if i < 3 else f" {i + 1}"),
        "amount": 222_019_003 + i * 1_000_000,
    } for i in range(n)]


DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def nomor_va_bersih(value: Any) -> str:
    """Nomor VA tujuan: spasi/titik/strip dibuang, wajib 8–30 digit. Kosong = "". Sel Excel ANGKA (int/float) ditolak: 16 digit
    lebih tidak muat di presisi angka Excel (digit akhir jadi 0) dan nol depan hilang — VA wajib diketik sebagai teks."""
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return ""
    import numbers  # numpy int64/float64 dari pandas juga terdaftar sebagai numbers.Real
    if isinstance(value, numbers.Real) and not isinstance(value, bool):
        raise ValueError(f"No. VA {value} tersimpan sebagai angka di Excel; ketik sebagai teks (awali dengan ') supaya digit tidak berubah.")
    raw = s(value)
    va = re.sub(r"[\s.\-]", "", raw)
    if not va:
        return ""
    if not re.fullmatch(r"\d{8,30}", va):
        raise ValueError(f"No. VA \"{raw}\" harus 8–30 digit angka.")
    return va


def nomor_va_bentrok(db: Dict[str, Any], va: str, kecuali: Set[str]) -> Optional[str]:
    """Rekaman di luar pengajuan ini (bukan `kecuali`) yang sudah memakai nomor VA ini. Satu VA = satu pembayaran (boleh beberapa
    invoice sekaligus); VA yang muncul lagi di pengajuan lain = salah salin atau dibayar dua kali."""
    if not va:
        return None
    for key, rec in (db.get("lpb") or {}).items():
        if s(key) not in kecuali and isinstance(rec, dict) and s(rec.get("nomor_va", "")) == va:
            return s(rec.get("no_lpb", "")) or s(key)
    return None


def sppd_nama_berkas(sppd_no: str, awalan: str = "SPPD") -> str:
    """Nama unduhan bersih: "032/SPA/PDSB/XII/2026" -> "SPPD_032-SPA-PDSB-XII-2026.docx" (bulan & tahun ada di nomor)."""
    return f"{awalan}_{re.sub(r'[^A-Za-z0-9]+', '-', s(sppd_no)).strip('-') or 'tanpa-nomor'}.docx"


def render_sppd_docx(
    template_path: str,
    out_path: str,
    submit_dt: pd.Timestamp,
    sppd_no: str,
    transfer_items: List[Dict[str, Any]],
    settings: Optional[Dict[str, Any]] = None,
) -> None:
    """SPPD Bank Panin dari templat DOCX, siap cetak A4 tanpa sunting: tanggal/nomor/jaminan/jatuh tempo diisi, daftar transfer
    (4 baris per penerima, bernomor otomatis numId templat) tidak pernah terbelah halaman (keepNext/keepLines), penutup terikat
    ke tanda tangan, pindah halaman manual tiap `items_per_page` penerima hanya bila masih ada penerima berikutnya. Ditulis atomik
    (berkas lama utuh bila render gagal)."""
    if not os.path.exists(template_path):
        raise FileNotFoundError("Template SPPD tidak ditemukan.")
    with zipfile.ZipFile(template_path) as z:
        data = {name: z.read(name) for name in z.namelist()}
    if "word/document.xml" not in data:
        raise ValueError("Template SPPD tidak valid.")

    namespace_map = _docx_register_namespaces(data["word/document.xml"])
    ns = {"w": _W_NS}
    root = ET.fromstring(data["word/document.xml"])
    body = root.find(".//w:body", ns)
    if body is None:
        raise ValueError("Template SPPD tidak valid.")
    settings = normalize_sppd_settings(settings or {})
    _docx_clear_highlights(root, ns)
    _docx_remove_tags(root, "proofErr")

    paras = list(body.findall("w:p", ns))
    texts = [_docx_paragraph_text(p, ns) for p in paras]

    # Update tanggal surat (Makassar, ...)
    tanggal_surat = format_id_date(submit_dt)
    for p, t in zip(paras, texts):
        if t.strip().startswith("Makassar"):
            _docx_set_prefix_value(p, "Makassar, ", tanggal_surat, ns)
            break

    # Kepala surat (Nomor, Kepada, Perihal) sebelum daftar transfer: rata kiri, tanpa tab ekor; nomor diisi.
    for p, t in zip(paras, texts):
        if "Kami menyatakan dan menyanggupi" in t or t.strip().startswith("Bank"):
            break
        if t.strip().startswith("Nomor") and "/SPA/PDSB/" in t:
            _docx_set_field_value(p, sppd_no, ns, f"Nomor : {sppd_no}")
        elif t.strip().startswith(("Kepada", "Perihal")):
            _docx_strip_trailing_tabs(p)
            _docx_ppr_set(p, "jc", "left")

    # Update tanggal dokumen Jaminan dari konfigurasi SPPD.
    jaminan_date = format_id_date(pd.to_datetime(settings.get("fixed_jaminan_date", "2026-02-19")))
    for p, t in zip(paras, texts):
        if "Jaminan tertanggal" in t:
            _docx_replace_date_after_keyword(p, "Jaminan tertanggal", jaminan_date, ns)
            break

    # Update jatuh tempo Bank dari tanggal Makassar.
    maturity_months = int(settings.get("maturity_months", 6) or 6)
    jatuh_tempo = format_id_date(submit_dt + pd.DateOffset(months=maturity_months))
    for p, t in zip(paras, texts):
        if "jatuh tempo pada Bank yaitu tanggal" in t:
            _docx_replace_date_after_keyword(p, "jatuh tempo pada Bank yaitu tanggal", jatuh_tempo, ns)
            break

    # Replace daftar bank
    start_idx = next((i for i, t in enumerate(texts) if t.strip().startswith("Bank")), None)
    end_idx = next((i - 1 for i, t in enumerate(texts) if "Kami menyatakan dan menyanggupi" in t), None)

    if start_idx is not None and end_idx is not None and end_idx >= start_idx + 3:
        bank_tpl, norek_tpl, atas_tpl, jumlah_tpl = paras[start_idx:start_idx + 4]
        sep_tpl = next((paras[i] for i in range(start_idx, min(start_idx + 8, end_idx + 1)) if not texts[i].strip()), None)
        labels = [_label_prefix(texts[start_idx + k], d) for k, d in enumerate(("Bank", "Nomor Rekening", "Atas Nama", "Sejumlah"))]

        new_paras: List[ET.Element] = []
        items_per_page = max(1, int(settings.get("items_per_page", 7) or 7))
        for idx, item in enumerate(transfer_items):
            values = (nama_surat(item.get("bank", "")), s(item.get("rekening", "")), nama_surat(item.get("penerima", "")),
                      f"Rp {format_idr(float(item.get('amount', 0) or 0.0))}")
            group = []
            for tpl, label, value in zip((bank_tpl, norek_tpl, atas_tpl, jumlah_tpl), labels, values):
                p_new = copy.deepcopy(tpl)
                _docx_set_field_value(p_new, value, ns, f"{label}: {value}")
                group.append(p_new)
            # Satu penerima = 4 baris yang tidak pernah terbelah ke dua halaman.
            for k, p_new in enumerate(group):
                if k < 3:
                    _docx_ppr_set(p_new, "keepNext")
                _docx_ppr_set(p_new, "keepLines")
                if k > 0:
                    # Nama PT panjang yang terlipat mulai tepat di bawah nilai, bukan di tepi kiri (baris Bank bernomor: inden
                    # milik numbering, tidak disentuh; nama bank tidak sepanjang itu).
                    ind = _docx_ppr_set(p_new, "ind")
                    ind.attrib.pop(f"{{{_W_NS}}}firstLine", None)
                    ind.set(f"{{{_W_NS}}}left", str(_SPPD_KOLOM_NILAI))
                    ind.set(f"{{{_W_NS}}}hanging", str(_SPPD_KOLOM_NILAI - _SPPD_AWAL_LABEL))
                    # Inden gantung mematikan tab bawaan di kiri inden: tab eksplisit = posisi tab bawaan yang dipakai templat,
                    # jadi titik dua tetap di 2880 seperti baris Bank.
                    tabs = _docx_ppr_set(p_new, "tabs")
                    for c in list(tabs):
                        tabs.remove(c)
                    for pos in _SPPD_TAB_LABEL:
                        ET.SubElement(tabs, f"{{{_W_NS}}}tab", {f"{{{_W_NS}}}val": "left", f"{{{_W_NS}}}pos": str(pos)})
            if idx > 0 and idx % items_per_page == 0:
                _docx_ppr_set(group[0], "pageBreakBefore")  # batas halaman manual, hanya bila masih ada penerima ini
            elif idx > 0 and sep_tpl is not None:
                new_paras.append(copy.deepcopy(sep_tpl))
            new_paras.extend(group)
        if transfer_items and sep_tpl is not None:
            new_paras.append(copy.deepcopy(sep_tpl))  # jarak sebelum "Kami menyatakan..." seperti templat

        insert_at = list(body).index(paras[start_idx])
        for p in paras[start_idx:end_idx + 1]:
            body.remove(p)
        for offset, p in enumerate(new_paras):
            body.insert(insert_at + offset, p)

    # Paragraf penutup terakhir -> "Hormat kami," -> perusahaan -> ruang tanda tangan -> nama: satu blok, tanda tangan tidak
    # pernah terlempar sendirian ke halaman baru.
    paras = list(body.findall("w:p", ns))
    texts = [_docx_paragraph_text(p, ns).strip() for p in paras]
    hormat = next((i for i, t in enumerate(texts) if t.lower().startswith("hormat kami")), None)
    if hormat is not None:
        closing = next((i for i in range(hormat - 1, -1, -1) if texts[i]), hormat)
        last = max(i for i, t in enumerate(texts) if t)
        for i in range(closing, last + 1):
            if i < last:
                _docx_ppr_set(paras[i], "keepNext")
            _docx_ppr_set(paras[i], "keepLines")

    taken: Set[str] = set()
    for name, content in data.items():
        if name.startswith("word/") and name.endswith(".xml") and name != "word/document.xml":
            taken.update(m.decode().upper() for m in re.findall(rb'w14:paraId="([0-9A-Fa-f]{8})"', content))
    _docx_unique_para_ids(root, taken, sppd_no)

    new_xml = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    new_xml = _docx_preserve_namespace_declarations(new_xml, namespace_map)
    data["word/document.xml"] = new_xml
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    tmp_path = f"{out_path}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as z:
            for name, content in data.items():
                z.writestr(name, content)
        os.replace(tmp_path, out_path)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

def load_bank_map() -> Dict[str, Dict[str, str]]:
    """
    Load data rekening dari Excel. Key = UPPERCASE principle name.
    Juga menyimpan normalized key untuk fuzzy matching.
    Nomor rekening disimpan sebagai string agar leading zeros tidak hilang.
    Data kosong (DF/VA tanpa nomor rekening) tetap disimpan apa adanya, tidak dikarang.
    """
    if not BANK_DATA_PATH or not os.path.exists(BANK_DATA_PATH):
        return {}
    # Try reading with header auto-detection: the Excel might have header at row 0 or row 2
    # First attempt: standard read
    try:
        df = pd.read_excel(BANK_DATA_PATH, dtype=str)
        cols = {c.strip().upper(): c for c in df.columns}
        required = ["PRINCIPLE", "NAMA BANK", "NOMOR REKENING", "NAMA PENERIMA"]
        missing = [c for c in required if c not in cols]
        if missing:
            # Try with header at row 2 (common format from rekprinciple.xlsx)
            df = pd.read_excel(BANK_DATA_PATH, header=2, dtype=str)
            cols = {c.strip().upper(): c for c in df.columns}
            missing = [c for c in required if c not in cols]
            if missing:
                return {}
    except Exception:
        return {}
    mp = {}
    for _, r in df.iterrows():
        raw_p = r.get(cols.get("PRINCIPLE", ""), None)
        p = s(raw_p) if raw_p is not None and not pd.isna(raw_p) else ""
        if not p:
            continue
        # Nomor rekening: pastikan string, jangan convert ke float
        raw_rek = r.get(cols.get("NOMOR REKENING", ""), None)
        if raw_rek is None or pd.isna(raw_rek):
            rek_str = ""
        else:
            rek_str = str(raw_rek).strip()
            # Hapus trailing .0 jika pandas membaca sebagai float
            if rek_str.endswith(".0"):
                rek_str = rek_str[:-2]

        raw_bank = r.get(cols.get("NAMA BANK", ""), None)
        bank_val = s(raw_bank) if raw_bank is not None and not pd.isna(raw_bank) else ""
        raw_pen = r.get(cols.get("NAMA PENERIMA", ""), None)
        penerima_val = s(raw_pen) if raw_pen is not None and not pd.isna(raw_pen) else ""
        raw_ket = r.get(cols.get("KETERANGAN", ""), None) if "KETERANGAN" in cols else None
        keterangan_val = s(raw_ket) if raw_ket is not None and not pd.isna(raw_ket) else ""

        # Jika bank = DF/VA dan rekening kosong, jangan mengarang
        # Simpan apa adanya
        mp[p.upper()] = {
            "principle": normalize_principle_name(p),
            "bank": bank_val,
            "rekening": rek_str,
            "penerima": penerima_val,
            # KETERANGAN "VA PER TRANSAKSI" (owner 9 Des 2026, Forisa MT): tujuan transfer = nomor VA tiap invoice, bukan nomor
            # rekening master. SPPD wajib jenis VA + nomor VA per rekaman; TRF/DF ditolak (nomor master tidak boleh dipakai).
            "va_per_transaksi": bool(re.search(r"\bVA\b", keterangan_val.upper())),
        }
    return mp


def load_bank_map_with_normalized_keys() -> Tuple[Dict[str, Dict[str, str]], Dict[str, str]]:
    """
    Load bank map + pre-build normalized keys untuk fuzzy matching.
    Returns: (bank_map, normalized_key_map)
    """
    bank_map = load_bank_map()
    norm_keys = build_normalized_key_map(bank_map)
    return bank_map, norm_keys

def write_invoice_excel(rows: List[Dict[str, Any]], out_path: str):
    cols = [
        "No",
        "Principle",
        "Tipe Pengajuan",
        "Nilai Invoice (Total)",
        "No. Invoice / Dokumen",
        "Potongan",
        "Nilai Pembayaran",
        "Jenis Pembayaran",
        "Keterangan",
    ]
    normalized_rows = []
    for row in rows or []:
        item = dict(row or {})
        if "No. Invoice / Dokumen" not in item:
            item["No. Invoice / Dokumen"] = s(item.get("No. Invoice", ""))
        if "Tipe Pengajuan" not in item:
            item["Tipe Pengajuan"] = s(item.get("Tipe", ""))
        normalized_rows.append(item)
    df = pd.DataFrame(normalized_rows, columns=cols)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with pd.ExcelWriter(out_path, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name="INVOICE")

def _normalize_yyyy_mm_dd(value: str) -> str:
    v = s(value)
    if not v:
        return ""
    try:
        dt = pd.to_datetime(v, errors="raise")
        if pd.isna(dt):
            return ""
        return dt.strftime("%Y-%m-%d")
    except Exception:
        return ""

def _style_excel_download_sheet(ws) -> None:
    money_tokens = ("NILAI", "AMOUNT", "TOTAL", "GAP", "POTONGAN", "PEMBAYARAN")
    date_tokens = ("TGL", "DATE", "J.T", "J TEMPO", "JATUH TEMPO")
    header_fill = PatternFill("solid", fgColor="1F4E78")
    header_font = Font(color="FFFFFF", bold=True)

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions

    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    for col_idx, cell in enumerate(ws[1], start=1):
        header = s(cell.value).upper()
        width = max(12, min(34, len(header) + 3))
        ws.column_dimensions[get_column_letter(col_idx)].width = width

        if any(token in header for token in money_tokens):
            for row_idx in range(2, ws.max_row + 1):
                ws.cell(row_idx, col_idx).number_format = '#,##0.00'
                ws.cell(row_idx, col_idx).alignment = Alignment(horizontal="right")
        elif any(token in header for token in date_tokens):
            for row_idx in range(2, ws.max_row + 1):
                ws.cell(row_idx, col_idx).number_format = "yyyy-mm-dd"

def _excel_download_response(rows: List[Dict[str, Any]], filename: str, sheet_name: str) -> Response:
    df = pd.DataFrame(rows)
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name=sheet_name)
        _style_excel_download_sheet(writer.book[sheet_name])
    headers = {"Content-Disposition": f'attachment; filename="{filename}"'}
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )

def safe_upload_filename(name: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9._-]+", "_", os.path.basename(s(name)))
    return clean.strip("._") or "bukti-transfer"

def proof_public_url(file_name: str) -> str:
    return f"/payments/proofs/{os.path.basename(file_name)}"

def finance_mapping_key(principle: str) -> str:
    return s(principle).upper()

def get_finance_mapping(db: Dict[str, Any], principle: str) -> Dict[str, str]:
    mappings = db.setdefault("finance_mappings", {})
    item = mappings.get(finance_mapping_key(principle), {})
    if not isinstance(item, dict):
        return {}
    return {
        "principle": s(item.get("principle", principle)),
        "vendorNo": s(item.get("vendorNo", "")),
        "vendorName": s(item.get("vendorName", "")),
        "bankNo": s(item.get("bankNo", "")),
        "bankName": s(item.get("bankName", "")),
        "updated_at": s(item.get("updated_at", "")),
        "updated_by": s(item.get("updated_by", "")),
    }

def build_proof_metadata(proof_id: str, stored_name: str, original_name: str, content: bytes, uploaded_by: str) -> Dict[str, Any]:
    mime = mimetypes.guess_type(original_name)[0] or "application/octet-stream"
    return {
        "proof_id": proof_id,
        "original_filename": original_name,
        "stored_filename": stored_name,
        "mime": mime,
        "size": len(content),
        "sha256": hashlib.sha256(content).hexdigest(),
        "uploaded_at": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S"),
        "uploaded_by": uploaded_by,
        "url": proof_public_url(stored_name),
    }

def xml_escape(text: str) -> str:
    return (
        s(text)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&apos;")
    )

def render_docx_template(template_path: str, out_path: str, replacements: Dict[str, str], append_rows: str = "") -> None:
    if not os.path.exists(template_path):
        raise FileNotFoundError("Template SPPD tidak ditemukan.")
    with zipfile.ZipFile(template_path) as z:
        data = {name: z.read(name) for name in z.namelist()}
    if "word/document.xml" not in data:
        raise ValueError("Template SPPD tidak valid.")
    xml = data["word/document.xml"].decode("utf-8", errors="ignore")
    replaced = xml
    for k, v in replacements.items():
        replaced = replaced.replace("{{" + k + "}}", xml_escape(v))

    if "{{TRANSFER_ROWS}}" in replaced:
        replaced = replaced.replace("{{TRANSFER_ROWS}}", xml_escape(append_rows))
    elif append_rows:
        insert = (
            "<w:p><w:r><w:t>" + xml_escape(append_rows).replace("\n", "</w:t><w:br/><w:t>") + "</w:t></w:r></w:p>"
        )
        replaced = replaced.replace("</w:body>", insert + "</w:body>")

    data["word/document.xml"] = replaced.encode("utf-8")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for name, content in data.items():
            z.writestr(name, content)

def allocate_claim_by_mdstring(
    gross_amount: float,
    actual_discount: float,
    mdstring: str,
    rp_pabrik: float,
    pct_pabrik,
    pct_internal,
) -> Optional[Tuple[float, float, float]]:
    actual = float(actual_discount or 0.0)
    rp = float(rp_pabrik or 0.0)
    if actual <= 0:
        return (0.0, 0.0, 0.0)
    if actual < rp:
        return (actual, 0.0, 0.0)

    md_parts = normalize_pct_list(parse_mdstring_pct(mdstring))
    if not md_parts:
        return None

    p_parts = normalize_pct_list(pct_pabrik)
    i_parts = normalize_pct_list(pct_internal)

    base = max(float(gross_amount or 0.0) - rp, 0.0)
    rem = base
    p_idx = 0
    i_idx = 0
    p_pct_total = 0.0
    i_pct_total = 0.0
    matched_any = False

    for pct in md_parts:
        disc = rem * (pct / 100.0)
        p_next = p_parts[p_idx] if p_idx < len(p_parts) else None
        i_next = i_parts[i_idx] if i_idx < len(i_parts) else None
        p_match = (p_next is not None and abs(p_next - pct) < 1e-6)
        i_match = (i_next is not None and abs(i_next - pct) < 1e-6)

        if p_match and i_match:
            if (len(p_parts) - p_idx) >= (len(i_parts) - i_idx):
                p_pct_total += disc
                p_idx += 1
                matched_any = True
            else:
                i_pct_total += disc
                i_idx += 1
                matched_any = True
        elif p_match:
            p_pct_total += disc
            p_idx += 1
            matched_any = True
        elif i_match:
            i_pct_total += disc
            i_idx += 1
            matched_any = True
        else:
            return None

        rem -= disc

    if not matched_any:
        return None

    actual_pct_total = max(actual - rp, 0.0)
    pct_alloc = p_pct_total + i_pct_total
    if pct_alloc > 0:
        scale = min(actual_pct_total / pct_alloc, 1.0)
        p_pct_total *= scale
        i_pct_total *= scale

    p_total = rp + p_pct_total
    i_total = i_pct_total
    tanpat = max(actual - (p_total + i_total), 0.0)
    return (p_total, i_total, tanpat)

def sequential_pct_discount(base_amount: float, pct_parts: List[float]) -> float:
    remaining = float(base_amount or 0.0)
    total = 0.0
    for pct in pct_parts:
        disc = remaining * (pct / 100.0)
        total += disc
        remaining -= disc
    return total


def mdstring_is_bonus(md: str) -> bool:
    """Bonus line: MDSTRING represents 100% discount (free goods)."""
    parts = parse_mdstring_pct(md)
    if not parts:
        # sometimes users put plain "100" without %
        md_s = s(md).strip()
        return md_s == "100"
    mx = max(parts)
    if mx < 99.999:
        return False
    # allow 0% parts alongside 100%
    others = [p for p in parts if abs(p - mx) > 1e-6]
    return all(abs(p) < 1e-6 for p in others)

def pct_parts_full_discount(pct_parts: List[float]) -> bool:
    if not pct_parts:
        return False
    mx = max(pct_parts)
    if mx < 99.999:
        return False
    others = [p for p in pct_parts if abs(p - mx) > 1e-6]
    return all(abs(p) < 1e-6 for p in others)

def compute_expected_bonus_from_rules(
    sales_df: pd.DataFrame,
    rules_df: pd.DataFrame,
    channel_col: str,
    expected_col: str,
    debug_reason_prefix: str,
    program_name_col: Optional[str] = None,
):
    """
    Fill Expected bonus qty (PCS) per line.
    - Expected bonus is only written to rows that are 'bonus lines' (MDSTRING=100%).
    - For NON_GROUP: computed per line.
    - For grouped programs: computed per invoice+program key using invoice-level trigger metric,
      then allocated to bonus lines of the corresponding item(s).
    """
    if rules_df is None or rules_df.empty:
        sales_df.loc[:, expected_col] = 0.0
        return

    # normalize rules columns
    d = rules_df.copy()
    for c in ["KODE_BARANG","NAMA_BARANG","PROMO_LABEL","PROMO_GROUP_ID","PROMO_GROUP","TIER_NO","TRIGGER_QTY","TRIGGER_UNIT","BENEFIT_TYPE","BENEFIT_VALUE","BENEFIT_UNIT","PROMO_ACTIVE"]:
        if c not in d.columns:
            d.loc[:, c] = None
    d["KODE_BARANG"] = d["KODE_BARANG"].apply(s)
    d["NAMA_BARANG"] = d["NAMA_BARANG"].apply(s)
    d["_ALL_ITEM_RULE"] = (d["KODE_BARANG"] == "") & (d["NAMA_BARANG"] == "")

    # focus bonus programs only
    d = d[d["BENEFIT_TYPE"].astype(str).str.upper().isin(["BONUS_QTY","BONUSQTY","BONUS"])].copy()
    if d.empty:
        sales_df.loc[:, expected_col] = 0.0
        return

    # prep
    sales_df.loc[:, expected_col] = 0.0
    sales_df.loc[:, "_IS_BONUS_LINE"] = sales_df["MDSTRING"].apply(mdstring_is_bonus)

    # iterate invoices to keep it fast enough
    for inv, inv_df in sales_df.groupby("INVOICENO", sort=False):
        inv_idx = inv_df.index.tolist()

        # candidate rules for items present in this invoice
        items = set(inv_df["BRG"].astype(str))
        r0 = d[(d["KODE_BARANG"].astype(str).isin(items)) | (d["_ALL_ITEM_RULE"] == True)]
        if r0.empty:
            continue

        # group by program key
        for (pgid, plabel), pr in r0.groupby(["PROMO_GROUP_ID","PROMO_LABEL"], sort=False):
            pgid_s = norm(pgid)
            plabel_s = s(plabel)
            program_key = f"{pgid_s}||{plabel_s}"

            # channel filter (STD always allowed, otherwise must match effective channel)
            pr_ok = pr[pr.apply(
                lambda r: channel_ok(
                    r.get("PROMO_GROUP", ""),
                    inv_df.iloc[0].get(channel_col, ""),
                    r.get("PROMO_GROUP_ID", ""),
                    inv_df.iloc[0].get("SUB", "")
                ),
                axis=1
            )]
            if pr_ok.empty:
                continue

            # pick best tier (highest tier that passes trigger)
            # we decide trigger metric based on chosen trigger unit
            trigger_unit, _tu_source = choose_trigger_unit_satpam(pr_ok)
            if not trigger_unit:
                continue

            inv_non_bonus = inv_df[~inv_df["_IS_BONUS_LINE"]].copy()

            # Compute per-tier metrics to select highest satisfied tier
            best = None
            for tier_no in sorted(pr_ok["TIER_NO"].fillna(0).astype(int).unique(), reverse=True):
                tier_rows = pr_ok[pr_ok["TIER_NO"].fillna(0).astype(int) == int(tier_no)]
                if tier_rows.empty:
                    continue

                # trigger qty / benefit value (tier-level)
                tq = float(pd.to_numeric(tier_rows["TRIGGER_QTY"], errors="coerce").fillna(0).max() or 0.0)
                if tq <= 0:
                    continue
                bq = float(pd.to_numeric(tier_rows["BENEFIT_VALUE"], errors="coerce").fillna(0).max() or 0.0)
                if bq <= 0:
                    continue

                if pgid_s == "NON_GROUP":
                    # non-group: per item using non-bonus lines for trigger
                    used_items: Set[str] = set()
                    items_tier = [x for x in tier_rows["KODE_BARANG"].astype(str).unique().tolist() if s(x)]
                    if bool(tier_rows["_ALL_ITEM_RULE"].any()):
                        items_tier = sorted(set(items_tier).union(set(inv_non_bonus["BRG"].astype(str).tolist())))
                    for item in items_tier:
                        if item in used_items:
                            continue
                        rows_item = tier_rows[tier_rows["KODE_BARANG"].astype(str) == str(item)]
                        if rows_item.empty:
                            rows_item = tier_rows[tier_rows["_ALL_ITEM_RULE"] == True]
                        if rows_item.empty:
                            continue

                        tq = float(pd.to_numeric(rows_item["TRIGGER_QTY"], errors="coerce").fillna(0).max() or 0.0)
                        if tq <= 0:
                            continue
                        bq = float(pd.to_numeric(rows_item["BENEFIT_VALUE"], errors="coerce").fillna(0).max() or 0.0)
                        if bq <= 0:
                            continue

                        if trigger_unit == "GROSSAMOUNT":
                            metric = float(inv_non_bonus[inv_non_bonus["BRG"].astype(str) == str(item)]["GROSSAMOUNT"].astype(float).fillna(0).sum())
                        else:
                            metric = float(inv_non_bonus[inv_non_bonus["BRG"].astype(str) == str(item)].apply(lambda r: qty_in_unit(r, trigger_unit), axis=1).sum())

                        if metric + 1e-9 < tq:
                            continue

                        total_exp = math.floor(metric / tq) * bq
                        if total_exp <= 0:
                            continue

                        bonus_idxs = [i for i in inv_idx if (str(sales_df.at[i, "BRG"]) == str(item)) and bool(sales_df.at[i, "_IS_BONUS_LINE"])]
                        if not bonus_idxs:
                            best = ("NON_GROUP_NO_BONUS_LINE", tier_no)
                            continue

                        if "Bonus_TriggerUnit" in sales_df.columns:
                            for i in bonus_idxs:
                                sales_df.at[i, "Bonus_TriggerUnit"] = trigger_unit
                                sales_df.at[i, "Bonus_TriggerQty"] = float(tq)
                                sales_df.at[i, "Bonus_TriggerMetric"] = float(metric)
                                sales_df.at[i, "Bonus_PickedTier"] = int(tier_no)

                        remaining = float(total_exp)
                        for i in bonus_idxs:
                            if remaining <= 0:
                                break
                            act_qty = float(qty_in_unit(sales_df.loc[i], "PCS"))
                            take = min(remaining, act_qty if act_qty > 0 else remaining)
                            sales_df.at[i, expected_col] = float(take)
                            remaining -= take
                            if program_name_col:
                                cur = s(sales_df.at[i, program_name_col])
                                sales_df.at[i, program_name_col] = add_list_item(cur, plabel_s)

                        used_items.add(item)
                        best = ("NON_GROUP", tier_no)
                    if used_items:
                        break

                # grouped program: invoice-level metric
                if bool(tier_rows["_ALL_ITEM_RULE"].any()):
                    elig_item_set = set(inv_non_bonus["BRG"].astype(str).tolist())
                else:
                    elig_item_set = set([x for x in tier_rows["KODE_BARANG"].astype(str).tolist() if s(x)])
                if not elig_item_set:
                    continue
                if trigger_unit == "GROSSAMOUNT":
                    metric = float(inv_non_bonus[inv_non_bonus["BRG"].astype(str).isin(elig_item_set)]["GROSSAMOUNT"].astype(float).fillna(0).sum())
                else:
                    metric = float(inv_non_bonus[inv_non_bonus["BRG"].astype(str).isin(elig_item_set)].apply(lambda r: qty_in_unit(r, trigger_unit), axis=1).sum())

                if metric + 1e-9 < tq:
                    continue

                total_exp = math.floor(metric / tq) * bq
                if total_exp <= 0:
                    continue

                # allocate to bonus lines for eligible items
                bonus_idxs = [i for i in inv_idx if (str(sales_df.at[i,"BRG"]) in elig_item_set) and bool(sales_df.at[i,"_IS_BONUS_LINE"])]
                if not bonus_idxs:
                    # no bonus line present -> still mark debug but can't allocate
                    best = ("GROUPED_NO_BONUS_LINE", tier_no)
                    break

                if "Bonus_TriggerUnit" in sales_df.columns:
                    for i in bonus_idxs:
                        sales_df.at[i, "Bonus_TriggerUnit"] = trigger_unit
                        sales_df.at[i, "Bonus_TriggerQty"] = float(tq)
                        sales_df.at[i, "Bonus_TriggerMetric"] = float(metric)
                        sales_df.at[i, "Bonus_PickedTier"] = int(tier_no)

                remaining = float(total_exp)
                for i in bonus_idxs:
                    if remaining <= 0:
                        break
                    # allocate up to actual bonus qty (pcs) on that line
                    act_qty = float(qty_in_unit(sales_df.loc[i], "PCS"))
                    take = min(remaining, act_qty if act_qty > 0 else remaining)
                    sales_df.at[i, expected_col] = float(take)
                    remaining -= take
                    if program_name_col:
                        cur = s(sales_df.at[i, program_name_col])
                        sales_df.at[i, program_name_col] = add_list_item(cur, plabel_s)

                best = ("GROUPED", tier_no)
                break

            # Debug: record if needed
            if best:
                for i in inv_idx:
                    cur = s(sales_df.at[i, "Debug_SkipReason"]) if "Debug_SkipReason" in sales_df.columns else ""
                    # keep it lightweight: only for bonus lines
                    if bool(sales_df.at[i, "_IS_BONUS_LINE"]):
                        msg = f"{debug_reason_prefix}:{program_key}:{best[0]}:tier{best[1]}"
                        sales_df.at[i, "Debug_SkipReason"] = (cur + (" | " if cur else "") + msg)

    # cleanup helper col
    if "_IS_BONUS_LINE" in sales_df.columns:
        sales_df.drop(columns=["_IS_BONUS_LINE"], inplace=True, errors="ignore")
def dedupe_grouped_benefits(tier_rows: pd.DataFrame) -> pd.DataFrame:
    if tier_rows.empty:
        return tier_rows
    cols = ["BENEFIT_TYPE", "BENEFIT_VALUE", "BENEFIT_UNIT", "TIER_NO", "TRIGGER_QTY", "TRIGGER_UNIT"]
    for c in cols:
        if c not in tier_rows.columns:
            tier_rows.loc[:, c] = ""
    return tier_rows.drop_duplicates(subset=cols).copy()


# ---------------------------
# Internal program helpers
# ---------------------------
def internal_channel_match(rule_channel: str, effective_sales_channel: str) -> bool:
    rc = norm(rule_channel)
    sc = norm(effective_sales_channel)
    if rc in ("", "ALL", "STD", "GLOBAL"):
        return True
    if sc == "":
        return False
    return (rc == sc) or (rc in sc) or (sc in rc)

def load_internal_rules(internal_bytes: Optional[bytes]) -> Optional[pd.DataFrame]:
    if not internal_bytes:
        return None
    df = pd.read_excel(io.BytesIO(internal_bytes))
    for c in ["CHANNEL","SUB","KODE_BARANG","RULE_TYPE","MIN_GROSS","MAX_GROSS","DISC_PCT","ACTIVE"]:
        ensure_col(df, c, "")
    df["CHANNEL"] = df["CHANNEL"].apply(s)
    df["SUB"] = df["SUB"].apply(s)
    df["KODE_BARANG"] = df["KODE_BARANG"].apply(s)
    df["RULE_TYPE"] = df["RULE_TYPE"].apply(lambda x: norm(x))
    df["DISC_PCT"] = df["DISC_PCT"].apply(s)
    df["MIN_GROSS"] = df["MIN_GROSS"].apply(parse_number_id)
    df["MAX_GROSS"] = df["MAX_GROSS"].apply(parse_number_id)

    def is_active(v):
        if pd.isna(v):
            return True
        if isinstance(v, bool):
            return v
        return str(v).strip().lower() in ["true","1","yes","y"]
    df = df[df["ACTIVE"].apply(is_active)].copy()
    return df

def pick_internal_rule(rules: pd.DataFrame, invoice_gross: float) -> pd.DataFrame:
    if rules is None or rules.empty:
        return rules.iloc[0:0].copy()
    ig = float(invoice_gross or 0.0)
    d = rules.copy()
    d = d[d["MIN_GROSS"].astype(float) <= ig]
    d = d[(d["MAX_GROSS"].astype(float) <= 0) | (ig <= d["MAX_GROSS"].astype(float))]
    if d.empty:
        return d
    d = d.sort_values(["MIN_GROSS","MAX_GROSS"], ascending=[False, True])
    top_min = float(d["MIN_GROSS"].iloc[0])
    return d[d["MIN_GROSS"].astype(float) == top_min].copy()

# ---------------------------
# Channel selection
# ---------------------------
def channel_ok(promo_group: str, effective_sales_channel: str, promo_group_id: str, sales_sub: str) -> bool:
    """
    promo_group is dataset column PROMO_GROUP
    effective_sales_channel is computed from channel map (SUB->CHANNEL); fallback to sales field
    """
    pg = norm(promo_group)
    sc = norm(effective_sales_channel)

    # STD = global (all channels)
    if pg == "STD":
        return True

    # Outlet special: require SUB match PROMO_GROUP_ID
    if pg == "OUTLET":
        return norm(sales_sub) != "" and norm(promo_group_id) != "" and norm(sales_sub) == norm(promo_group_id)

    # Online vs non-online should not cross-match
    if ("ONLINE" in pg or "ONLINE" in sc) and (("ONLINE" in pg) != ("ONLINE" in sc)):
        return False

    # Otherwise: match channel
    if pg != "" and sc != "" and (pg == sc or pg in sc or sc in pg):
        return True
    return False

# ---------------------------
# Tier picking
# ---------------------------
def pick_best_tier(program_rows: pd.DataFrame, metric_value: float) -> Tuple[int, pd.DataFrame]:
    if program_rows.empty:
        return (0, program_rows)

    d = program_rows.copy()
    d.loc[:, "TIER_NO"] = pd.to_numeric(d["TIER_NO"], errors="coerce").fillna(0).astype(int)
    d = d.sort_values(["TIER_NO", "TRIGGER_QTY"], ascending=[False, False])

    mv = float(metric_value or 0.0)
    picked = None
    for _, r in d.iterrows():
        if mv >= float(r["TRIGGER_QTY"]):
            picked = int(r["TIER_NO"])
            break
    if picked is None:
        return (0, d.iloc[0:0].copy())

    return (picked, d[d["TIER_NO"] == picked].copy())

# ---------------------------
# SATPAM trigger-unit (v9)
# ---------------------------
VALID_UNITS = {"GROSSAMOUNT", "PCS", "CTN", "KRT"}

def choose_trigger_unit_satpam(program_rows: pd.DataFrame) -> Tuple[Optional[str], str]:
    if "TRIGGER_UNIT" in program_rows.columns:
        tu = [norm(x) for x in program_rows["TRIGGER_UNIT"].tolist() if s(x)]
        tu = [x for x in tu if x in VALID_UNITS]
        if tu:
            if "GROSSAMOUNT" in tu:
                return ("GROSSAMOUNT", "TRIGGER_UNIT")
            if any(x in ["CTN", "KRT"] for x in tu):
                return ("CTN", "TRIGGER_UNIT")
            if "PCS" in tu:
                return ("PCS", "TRIGGER_UNIT")
            return (tu[0], "TRIGGER_UNIT")

    if "BENEFIT_UNIT" in program_rows.columns:
        bu = [norm(x) for x in program_rows["BENEFIT_UNIT"].tolist() if s(x)]
        bu = [x for x in bu if x in VALID_UNITS]
        if bu:
            if "GROSSAMOUNT" in bu:
                return ("GROSSAMOUNT", "BENEFIT_UNIT")
            if any(x in ["CTN", "KRT"] for x in bu):
                return ("CTN", "BENEFIT_UNIT")
            if "PCS" in bu:
                return ("PCS", "BENEFIT_UNIT")
            return (bu[0], "BENEFIT_UNIT")

    return (None, "UNKNOWN")

def add_reason(existing: str, reason: str) -> str:
    existing = s(existing)
    if not existing:
        return reason
    if reason in existing:
        return existing
    return existing + "; " + reason

def add_list_item(existing: str, item: str, sep: str = "; ") -> str:
    existing = s(existing)
    item = s(item)
    if not item:
        return existing
    if not existing:
        return item
    parts = [p.strip() for p in existing.split(";") if p.strip()]
    if item in parts:
        return existing
    return existing + sep + item


# ---------------------------
# UI (v16 FIXED) — safe raw HTML string (no JS leaked into Python)
# ---------------------------













SPPD_EXCEL_FORBIDDEN_FIELDS = {
    "ajukan",
    "gap_nilai",
    "gap_nilai_display",
    "status_pembayaran",
    "status_tracking",
    "tracking_status",
    "submitted_at",
    "submitted_by",
    "submission_id",
    "draft_id",
    "sppd_no",
    "finance_status",
    "payment_proof",
    "proof_metadata",
    "accurate_posting",
}

SPPD_EXCEL_FIELD_ALIASES = {
    "recordid": "record_id",
    "record_id": "record_id",
    "id": "record_id",
    "tippepengajuan": "tipe_pengajuan",
    "tipepengajuan": "tipe_pengajuan",
    "tipe_pengajuan": "tipe_pengajuan",
    "nolpb": "no_lpb",
    "no_lpb": "no_lpb",
    "lpb": "no_lpb",
    "principle": "principle",
    "supplier": "principle",
    "vendor": "principle",
    "tglsetor": "tgl_setor",
    "tgl_setor": "tgl_setor",
    "tglwin": "tgl_win",
    "tgl_win": "tgl_win",
    "tgljtempowin": "tgl_jtempo_win",
    "tgl_jtempo_win": "tgl_jtempo_win",
    "tglterimabarang": "tgl_terima_barang",
    "tgl_terima_barang": "tgl_terima_barang",
    "tglinvoice": "tgl_invoice",
    "tgl_invoice": "tgl_invoice",
    "noinvoice": "invoice_no",
    "invoice": "invoice_no",
    "invoice_no": "invoice_no",
    "nomorinvoice": "invoice_no",
    "jenisdokumen": "jenis_dokumen",
    "jenis_dokumen": "jenis_dokumen",
    "nomordokumen": "nomor_dokumen",
    "nomor_dokumen": "nomor_dokumen",
    "nilaigiro": "nilai_invoice",
    "nilaiinvoice": "nilai_invoice",
    "nilai_invoice": "nilai_invoice",
    "nilaisistem": "nilai_win",
    "nilaiwin": "nilai_win",
    "nilai_win": "nilai_win",
    "potongan": "potongan",
    "nilaipembayaran": "nilai_pembayaran",
    "nilai_pembayaran": "nilai_pembayaran",
    "jtinvoice": "jt_invoice",
    "jt_invoice": "jt_invoice",
    "jatuhtempoinvoice": "jt_invoice",
    "actualdate": "actual_date",
    "actual_date": "actual_date",
    "tglpembayaran": "tgl_pembayaran",
    "tgl_pembayaran": "tgl_pembayaran",
    "tanggalpembayaran": "tgl_pembayaran",
    "tanggalpengajuanpembayaran": "target_payment_date",
    "targetpaymentdate": "target_payment_date",
    "target_payment_date": "target_payment_date",
    "metodepembayaran": "payment_method",
    "paymentmethod": "payment_method",
    "payment_method": "payment_method",
    "jenispembayaran": "jenis_pembayaran",
    "jenis_pembayaran": "jenis_pembayaran",
    "keterangan": "keterangan",
    "ajukan": "ajukan",
    "gap": "gap_nilai",
    "gapnilai": "gap_nilai",
    "gap_nilai": "gap_nilai",
    "status": "status_pembayaran",
    "statuspembayaran": "status_pembayaran",
    "status_pembayaran": "status_pembayaran",
    "statustracking": "status_tracking",
    "status_tracking": "status_tracking",
    "trackingstatus": "tracking_status",
    "tracking_status": "tracking_status",
    "submittedat": "submitted_at",
    "submitted_at": "submitted_at",
    "submittedby": "submitted_by",
    "submitted_by": "submitted_by",
    "submissionid": "submission_id",
    "submission_id": "submission_id",
    "draftid": "draft_id",
    "draft_id": "draft_id",
    "sppdno": "sppd_no",
    "sppd_no": "sppd_no",
}

SPPD_EXCEL_NUMERIC_FIELDS = {"nilai_invoice", "nilai_win", "potongan", "nilai_pembayaran"}
SPPD_EXCEL_DATE_FIELDS = {
    "tgl_setor",
    "tgl_win",
    "tgl_jtempo_win",
    "tgl_terima_barang",
    "tgl_invoice",
    "jt_invoice",
    "actual_date",
    "tgl_pembayaran",
    "target_payment_date",
}

def normalize_excel_field_name(value: Any) -> str:
    text = s(value).lower()
    text = text.replace(".", "")
    text = re.sub(r"[^a-z0-9_]+", "", text)
    return text

def normalize_sppd_excel_value(field: str, value: Any) -> Any:
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
    except Exception:
        pass
    if field in SPPD_EXCEL_NUMERIC_FIELDS:
        # Upload SPPD: sel kosong = biarkan nilai lama (None). Spasi saja / "-" = kosong juga (D-19:
        # "-" = kosong; field ini berkebijakan kosong=tidak diubah, bukan kosong=0) — dulu menimpa jadi 0.
        if isinstance(value, str) and value.strip() in ("", "-"):
            return None
        return parse_number_strict(value, field)  # AM-044: "NOT-A-NUMBER"/"#DIV/0!" dulu menimpa jadi 0
    if field in SPPD_EXCEL_DATE_FIELDS:
        return parse_sppd_date_ddmmyyyy(value)
    if field == "tipe_pengajuan":
        return normalize_pengajuan_type(value)
    return s(value)

def parse_sppd_excel_rows(content: bytes) -> Tuple[List[Dict[str, Any]], List[str], List[str]]:
    df = pd.read_excel(io.BytesIO(content))
    if df.empty:
        return [], [], []
    columns: Dict[str, str] = {}
    ignored_columns: List[str] = []
    blocked_columns: List[str] = []
    for col in df.columns:
        normalized = normalize_excel_field_name(col)
        field = SPPD_EXCEL_FIELD_ALIASES.get(normalized)
        if field in SPPD_EXCEL_FORBIDDEN_FIELDS:
            blocked_columns.append(s(col))
            continue
        if field:
            columns[s(col)] = field
        elif normalized:
            ignored_columns.append(s(col))
    rows: List[Dict[str, Any]] = []
    date_errors: List[str] = []
    for idx, (_, row) in enumerate(df.iterrows()):
        excel_row = idx + 2  # header di baris 1
        item: Dict[str, Any] = {}
        for col, field in columns.items():
            try:
                value = normalize_sppd_excel_value(field, row.get(col))
            except ValueError as de:
                date_errors.append(f"kolom '{s(col)}' baris {excel_row} = {str(de)}")
                continue
            if value is None or s(value) == "":
                continue
            item[field] = value
        if item:
            rows.append(item)
    if date_errors:
        shown = "; ".join(date_errors[:5])
        extra = len(date_errors) - 5
        suffix = f"; dan {extra} lainnya" if extra > 0 else ""
        raise ValueError(
            f"Nilai tidak valid (tanggal harus DD/MM/YYYY, angka harus rupiah): {shown}{suffix}. Upload dibatalkan."
        )
    return rows, ignored_columns, blocked_columns

def _can_access_draft(user: str, draft: Dict[str, Any]) -> bool:
    if not user or not draft:
        return False
    if is_admin_user(user):
        return True
    return s(draft.get("created_by", "")) == s(user)

# ---------------------------
# Finalize
# ---------------------------
def finalize(sales_df: pd.DataFrame, sales_cols_fixed: List[str]) -> pd.DataFrame:
    # Ensure output columns exist before we reference them
    sales_df = sales_df.copy()
    for c, dv in [
        ("Expected_Pabrik", 0.0),
        ("Expected_Internal", 0.0),
        ("Expected_Total", 0.0),
        ("Actual_BonusQty", 0.0),
        ("Expected_Bonus_Pabrik", 0.0),
        ("Expected_Bonus_Internal", 0.0),
        ("Expected_Bonus_Total", 0.0),
        ("FixClaimBonus_Pabrik", 0.0),
        ("FixClaimBonus_Internal", 0.0),
        ("FixClaimBonus_TanpaTuan", 0.0),
        ("Bonus_Selisih", 0.0),
        ("FixClaim_Pabrik", 0.0),
        ("FixClaim_Internal", 0.0),
        ("FixClaim_TanpaTuan", 0.0),
        ("Fix Claim", 0.0),
        ("Selisih", 0.0),
        ("StatusValidasi", ""),
        ("PesanValidasi", ""),
        ("HAS_ANY_PROGRAM", False),
        ("HAS_ELIGIBLE_PROGRAM", False),
        ("Program_Pabrik_Eligible", ""),
        ("Program_Pabrik_Applied", ""),
        ("Program_Bonus_Applied", ""),
        ("Debug_TriggerQty", 0.0),
        ("Bonus_TriggerUnit", ""),
        ("Bonus_TriggerQty", 0.0),
        ("Bonus_TriggerMetric", 0.0),
        ("Bonus_PickedTier", 0),
        ("Penjelasan_Claim", ""),
        ("Penjelasan_Bonus", ""),
    ]:
        if c not in sales_df.columns:
            sales_df.loc[:, c] = dv

    actual = sales_df["LDISCAMOUNT"].astype(float).fillna(0.0)
    exp_p = sales_df["Expected_Pabrik"].astype(float).fillna(0.0)
    exp_i = sales_df["Expected_Internal"].astype(float).fillna(0.0)

    sales_df.loc[:, "Expected_Total"] = exp_p + exp_i

    use_mdstring_claim = all(
        c in sales_df.columns
        for c in ["_PCT_PARTS_PABRIK", "_PCT_PARTS_INTERNAL", "_RP_PABRIK"]
    )

    if use_mdstring_claim:
        def alloc_row(r):
            md_parts = normalize_pct_list(parse_mdstring_pct(r.get("MDSTRING", "")))
            if not md_parts:
                act = float(r.get("LDISCAMOUNT", 0.0) or 0.0)
                exp_p_row = float(r.get("Expected_Pabrik", 0.0) or 0.0)
                exp_i_row = float(r.get("Expected_Internal", 0.0) or 0.0)
                fix_p_row = min(act, exp_p_row)
                rem_row = max(act - fix_p_row, 0.0)
                fix_i_row = min(rem_row, exp_i_row)
                fix_t_row = max(rem_row - fix_i_row, 0.0)
                return pd.Series([fix_p_row, fix_i_row, fix_t_row])

            res = allocate_claim_by_mdstring(
                gross_amount=r.get("GROSSAMOUNT", 0.0),
                actual_discount=r.get("LDISCAMOUNT", 0.0),
                mdstring=r.get("MDSTRING", ""),
                rp_pabrik=r.get("_RP_PABRIK", 0.0),
                pct_pabrik=r.get("_PCT_PARTS_PABRIK", []),
                pct_internal=r.get("_PCT_PARTS_INTERNAL", []),
            )
            if res is None:
                act = float(r.get("LDISCAMOUNT", 0.0) or 0.0)
                exp_p_row = float(r.get("Expected_Pabrik", 0.0) or 0.0)
                exp_i_row = float(r.get("Expected_Internal", 0.0) or 0.0)
                fix_p_row = min(act, exp_p_row)
                rem_row = max(act - fix_p_row, 0.0)
                fix_i_row = min(rem_row, exp_i_row)
                fix_t_row = max(rem_row - fix_i_row, 0.0)
                return pd.Series([fix_p_row, fix_i_row, fix_t_row])

            fix_p_row, fix_i_row, fix_t_row = res
            return pd.Series([fix_p_row, fix_i_row, fix_t_row])

        alloc = sales_df.apply(alloc_row, axis=1)
        sales_df.loc[:, "FixClaim_Pabrik"] = alloc[0].values
        sales_df.loc[:, "FixClaim_Internal"] = alloc[1].values
        sales_df.loc[:, "FixClaim_TanpaTuan"] = alloc[2].values
        sales_df.loc[:, "Fix Claim"] = sales_df["FixClaim_Pabrik"] + sales_df["FixClaim_Internal"]
    else:
        # Allocate Actual -> Pabrik -> Internal -> TanpaTuan (legacy)
        fix_p = pd.concat([actual, exp_p], axis=1).min(axis=1)
        rem = (actual - fix_p).clip(lower=0.0)
        fix_i = pd.concat([rem, exp_i], axis=1).min(axis=1)
        rem2 = (rem - fix_i).clip(lower=0.0)

        sales_df.loc[:, "FixClaim_Pabrik"] = fix_p
        sales_df.loc[:, "FixClaim_Internal"] = fix_i
        sales_df.loc[:, "FixClaim_TanpaTuan"] = rem2
        sales_df.loc[:, "Fix Claim"] = fix_p + fix_i

    # ---------------------------
    # Bonus allocation (PCS)
    # Allocate Actual_BonusQty -> Expected_Bonus_Pabrik -> Expected_Bonus_Internal -> TanpaTuan
    # ---------------------------
    b_actual = sales_df["Actual_BonusQty"].astype(float).fillna(0.0)
    b_exp_p = sales_df["Expected_Bonus_Pabrik"].astype(float).fillna(0.0)
    b_exp_i = sales_df["Expected_Bonus_Internal"].astype(float).fillna(0.0)
    sales_df.loc[:, "Expected_Bonus_Total"] = b_exp_p + b_exp_i

    b_fix_p = pd.concat([b_actual, b_exp_p], axis=1).min(axis=1)
    b_rem = (b_actual - b_fix_p).clip(lower=0.0)
    b_fix_i = pd.concat([b_rem, b_exp_i], axis=1).min(axis=1)
    b_rem2 = (b_rem - b_fix_i).clip(lower=0.0)

    sales_df.loc[:, "FixClaimBonus_Pabrik"] = b_fix_p
    sales_df.loc[:, "FixClaimBonus_Internal"] = b_fix_i
    sales_df.loc[:, "FixClaimBonus_TanpaTuan"] = b_rem2
    sales_df.loc[:, "Bonus_Selisih"] = sales_df["Expected_Bonus_Total"].astype(float).fillna(0.0) - b_actual

    sales_df.loc[:, "Selisih"] = actual - (exp_p + exp_i)

    TOL = 1.0

    def status_row(r):
        act = float(r["LDISCAMOUNT"] or 0.0)
        exp = float(r["Expected_Total"] or 0.0)
        anyp = bool(r.get("HAS_ANY_PROGRAM", False))
        elig = bool(r.get("HAS_ELIGIBLE_PROGRAM", False))

        if act <= 0 and exp <= 0:
            return "C"
        if (not anyp) and act > 0:
            return "A"
        if anyp and (not elig) and act > 0 and exp <= 0:
            return "B"
        if abs(act - exp) <= TOL:
            return "C"
        return "B"

    sales_df.loc[:, "StatusValidasi"] = sales_df.apply(status_row, axis=1)

    def pesan_row(r):
        st = r["StatusValidasi"]
        act = float(r["LDISCAMOUNT"] or 0.0)
        exp = float(r["Expected_Total"] or 0.0)
        if st == "A":
            return "Tidak ada program yang cocok untuk item/outlet/channel ini (masuk TanpaTuan)"
        if st == "B":
            if bool(r.get("HAS_ANY_PROGRAM", False)) and (not bool(r.get("HAS_ELIGIBLE_PROGRAM", False))) and exp <= 0 and act > 0:
                return "Ada program di dataset, tapi faktur tidak memenuhi trigger/tier (expected 0). Masuk TanpaTuan."
            return f"Expected total {exp:.2f}, aktual {act:.2f}, selisih {(act-exp):.2f}. Selisih masuk TanpaTuan."
        return "Sesuai (toleransi)"

    sales_df.loc[:, "PesanValidasi"] = sales_df.apply(pesan_row, axis=1)

    def explain_claim_row(r):
        parts = []
        fix_p = float(r.get("FixClaim_Pabrik", 0.0) or 0.0)
        fix_i = float(r.get("FixClaim_Internal", 0.0) or 0.0)
        fix_t = float(r.get("FixClaim_TanpaTuan", 0.0) or 0.0)

        tu = s(r.get("Debug_TriggerUnit", ""))
        tq = float(r.get("Debug_TriggerQty", 0.0) or 0.0)
        metric = float(r.get("Debug_TriggerMetric", 0.0) or 0.0)
        tier = int(r.get("Debug_PickedTier", 0) or 0)

        trigger = ""
        if tu and tq > 0:
            trigger = f"trigger min {fmt_metric(tq, tu)} {tu}, tercapai {fmt_metric(metric, tu)} {tu}"
            if tier > 0:
                trigger += f", tier {tier}"

        md_parts = normalize_pct_list(parse_mdstring_pct(r.get("MDSTRING", "")))
        elig_parts = []
        elig_parts.extend(normalize_pct_list(r.get("_PCT_PARTS_PABRIK", [])))
        elig_parts.extend(normalize_pct_list(r.get("_PCT_PARTS_INTERNAL", [])))
        md_sum = sum(md_parts) if md_parts else 0.0
        elig_sum = sum(elig_parts) if elig_parts else 0.0
        leftover = max(md_sum - elig_sum, 0.0) if md_parts else 0.0

        if fix_p > 0:
            msg = "Pabrik: memenuhi trigger"
            if trigger:
                msg = f"Pabrik: hanya mencukupi {trigger}"
            if elig_sum > 0:
                msg += f" (disc {fmt_pct(elig_sum)}%)"
            parts.append(msg)

        if fix_i > 0:
            parts.append("Internal: rule match")

        if fix_t > 0:
            msg = "TanpaTuan: selisih diskon masuk TanpaTuan"
            if md_parts:
                md_s = pct_list_str(md_parts)
                if elig_sum > 0 and leftover > 0:
                    msg = f"TanpaTuan: sisa {fmt_pct(leftover)}% dari MDSTRING {fmt_pct(md_sum)}% masuk TanpaTuan"
                elif elig_sum <= 0:
                    msg = f"TanpaTuan: MDSTRING {md_s}% tidak ada program eligible; semua masuk TanpaTuan"
            parts.append(msg)

        return " | ".join([p for p in parts if p])

    def explain_bonus_row(r):
        actual = float(r.get("Actual_BonusQty", 0.0) or 0.0)
        expected = float(r.get("Expected_Bonus_Total", 0.0) or 0.0)
        if actual <= 0 and expected <= 0:
            return ""
        tanp = float(r.get("FixClaimBonus_TanpaTuan", 0.0) or 0.0)
        prog = s(r.get("Program_Bonus_Applied", "")) or s(r.get("Program_Pabrik_Applied", ""))
        tu = s(r.get("Bonus_TriggerUnit", ""))
        tq = float(r.get("Bonus_TriggerQty", 0.0) or 0.0)
        metric = float(r.get("Bonus_TriggerMetric", 0.0) or 0.0)
        tier = int(r.get("Bonus_PickedTier", 0) or 0)

        trigger = ""
        if tu and tq > 0:
            trigger = f"trigger min {fmt_metric(tq, tu)} {tu}, tercapai {fmt_metric(metric, tu)} {tu}"
            if tier > 0:
                trigger += f", tier {tier}"

        if tanp > 0:
            msg = f"Bonus eligible {fmt_metric(expected, 'PCS')} pcs, actual {fmt_metric(actual, 'PCS')} pcs; {fmt_metric(tanp, 'PCS')} pcs masuk TanpaTuan"
        elif expected > actual + 1e-9:
            diff = expected - actual
            msg = f"Bonus eligible {fmt_metric(expected, 'PCS')} pcs, actual {fmt_metric(actual, 'PCS')} pcs (kurang {fmt_metric(diff, 'PCS')} pcs)"
        else:
            msg = f"Bonus sesuai {fmt_metric(actual, 'PCS')} pcs"

        if trigger:
            msg += f" ({trigger})"
        return msg

    sales_df.loc[:, "Penjelasan_Claim"] = sales_df.apply(explain_claim_row, axis=1)
    sales_df.loc[:, "Penjelasan_Bonus"] = sales_df.apply(explain_bonus_row, axis=1)

    def program_name_row(r):
        name = s(r.get("Program_Pabrik_Applied", "")) or s(r.get("Program_Pabrik_Eligible", ""))
        if not name and bool(r.get("_IS_BONUS_LINE_MAIN", False)):
            name = s(r.get("Program_Bonus_Applied", ""))
        return name

    sales_df.loc[:, "Nama_Program_Pabrik"] = sales_df.apply(program_name_row, axis=1)

    out_cols = sales_cols_fixed + [
        "EffectiveChannel",
        "Nama_Program_Pabrik",
        "FixClaim_Pabrik", "FixClaim_Internal", "FixClaim_TanpaTuan",
        "StatusValidasi",
        "Penjelasan_Claim", "Penjelasan_Bonus",
    ]
    return sales_df[out_cols].copy()



def write_excel(out_df: pd.DataFrame, out_path: str):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with pd.ExcelWriter(out_path, engine="openpyxl") as writer:
        out_df.to_excel(writer, index=False, sheet_name="RESULT")

def accel_or_file_response(out_path: str, download_name: str):
    if not os.path.exists(out_path):
        return JSONResponse(status_code=404, content={"detail": "File not found"})

    if USE_X_ACCEL:
        prefix = X_ACCEL_PREFIX.rstrip("/") or "/protected-downloads"
        accel_path = f"{prefix}/{os.path.basename(out_path)}"
        headers = {
            "X-Accel-Redirect": accel_path,
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": f'attachment; filename="{download_name}"',
        }
        return Response(status_code=200, headers=headers)

    return FileResponse(
        out_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=download_name
    )

# ---------------------------
# Load channel mapping
# ---------------------------
def load_channel_map(channel_bytes: bytes) -> Dict[str, str]:
    df = pd.read_excel(io.BytesIO(channel_bytes))
    # accept either column names:
    # - "KODE OUTLET" + "CHANNEL" (your current template)
    # - "SUB" + "CHANNEL_CODE"
    cols = {c.strip().upper(): c for c in df.columns}
    sub_col = cols.get("KODE OUTLET") or cols.get("SUB")
    ch_col = cols.get("CHANNEL") or cols.get("CHANNEL_CODE") or cols.get("CHANNELNAME") or cols.get("CHANNEL_NAME")
    if not sub_col or not ch_col:
        raise ValueError("Data Channel by SUB harus punya kolom 'KODE OUTLET'/'SUB' dan 'CHANNEL' (contoh: KODE OUTLET, CHANNEL).")
    df[sub_col] = df[sub_col].apply(s)
    df[ch_col] = df[ch_col].apply(s)
    mp = {}
    for _, r in df.iterrows():
        if s(r[sub_col]) and s(r[ch_col]):
            mp[s(r[sub_col])] = s(r[ch_col])
    return mp

class _PersistentDict(dict):
    def __init__(self, path: str):
        super().__init__()
        self._path = path
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            if os.path.exists(path):
                with open(path, "r", encoding="utf-8") as f:
                    self.update(json.load(f))
        except Exception as e:
            print(f"[MANUAL CACHE] gagal load {path}: {e}")

    def _flush(self) -> None:
        # Persist gagal TIDAK boleh mematikan request — cache in-memory tetap benar.
        try:
            tmp = self._path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self, f, ensure_ascii=False, default=str)
            os.replace(tmp, self._path)
        except Exception as e:
            print(f"[MANUAL CACHE] gagal persist {self._path}: {e}")

    def __setitem__(self, key, value):
        super().__setitem__(key, value)
        self._flush()

    def __delitem__(self, key):
        super().__delitem__(key)
        self._flush()

    def pop(self, *args, **kwargs):
        result = super().pop(*args, **kwargs)
        self._flush()
        return result

_MANUAL_CACHE_DIR = os.path.join(BASE_DIR, "data", "manual_cache")
from summary_store import JsonStore, identity
# Legacy JSON files are preserved. Ownerless legacy tokens must be reloaded/uploaded.
MANUAL_MASTER_CACHE = JsonStore("master")
MANUAL_OUTPUTS = JsonStore("output")

def _norm_col(x: object) -> str:
    return " ".join(str(x or "").strip().split()).upper()

def _parse_master_barang_xlsx(file_bytes: bytes):
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.active

    headers = [ws.cell(1, c).value for c in range(1, ws.max_column + 1)]
    idx = {}

    for c, h in enumerate(headers, start=1):
        hn = _norm_col(h)

        # Kode / Nama barang
        if hn == "KODE BARANG":
            idx["kode"] = c
        if hn == "NAMA BARANG":
            idx["nama"] = c
            
        # Principle Name Target (e.g. Camellia, Bellagio)
        if hn == "NAMA BARANG PRINCIPLE" or hn == "PRINCIPLE":
            idx["principle"] = c

        # Kelompok fields
        if ("NAMA" in hn and "KLP" in hn and "SUB" not in hn) or hn == "NAMA KLP":
            idx["klp"] = c
        if ("NAMA" in hn and "SUB" in hn and "KLP 2" not in hn and "KLP2" not in hn) or hn == "NAMA SUB KLP":
            idx["sub1"] = c
        if ("NAMA" in hn and "SUB" in hn and ("KLP 2" in hn or "KLP2" in hn)) or hn == "NAMA SUB KLP 2":
            idx["sub2"] = c

        # Variant = Aroma/Rasa
        if ("AROMA" in hn) or ("RASA" in hn):
            idx["variant"] = c

        # Gramasi
        if ("GRAMASI" in hn) or (("PACK" in hn or "PCS" in hn) and ("CTN" in hn or "KARTON" in hn or "CARTON" in hn)):
            idx["gramasi"] = c

    missing = [k for k in ["kode", "nama", "klp", "sub1", "sub2", "variant", "gramasi"] if k not in idx]
    if missing:
        raise ValueError("Kolom master barang tidak ketemu: " + ", ".join(missing))

    variant_map = {}
    gramasi_map = {}
    items = []

    for r in range(2, ws.max_row + 1):
        kode_barang = str(ws.cell(r, idx["kode"]).value or "").strip()
        nama_barang = str(ws.cell(r, idx["nama"]).value or "").strip()
        principle = str(ws.cell(r, idx["principle"]).value or "").strip() if "principle" in idx else ""
        
        klp = str(ws.cell(r, idx["klp"]).value or "").strip()
        sub1 = str(ws.cell(r, idx["sub1"]).value or "").strip()
        sub2 = str(ws.cell(r, idx["sub2"]).value or "").strip()
        kelompok = " - ".join([x for x in [klp, sub1, sub2] if x]).strip()
        if not kelompok:
            continue

        v = str(ws.cell(r, idx["variant"]).value or "").strip()
        g = str(ws.cell(r, idx["gramasi"]).value or "").strip()

        if v:
            variant_map.setdefault(kelompok, set()).add(v)
        if g:
            gramasi_map.setdefault(kelompok, set()).add(g)

        if kode_barang or nama_barang:
            items.append({
                "kode_barang": kode_barang,
                "nama_barang": nama_barang,
                "principle": principle,
                "kelompok": kelompok,
                "variant": v,
                "gramasi": g,
            })

    kelompok_list = sorted(set(list(variant_map.keys()) + list(gramasi_map.keys())))
    variant_map = {k: sorted(list(v)) for k, v in variant_map.items()}
    gramasi_map = {k: sorted(list(v)) for k, v in gramasi_map.items()}
    return kelompok_list, variant_map, gramasi_map, items

def _parse_master_customer_xlsx(file_bytes: bytes) -> list[dict]:
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.active
    
    headers = [ws.cell(1, c).value for c in range(1, ws.max_column + 1)]
    idx = {}
    for c, h in enumerate(headers, start=1):
        hn = str(h or "").strip().upper()
        if hn == "KODE CUSTOMER": idx["kode"] = c
        elif hn == "NAMA CUSTOMER": idx["nama"] = c
            
    if "kode" not in idx or "nama" not in idx:
        raise ValueError("Kolom Master Customer tidak valid. Pastikan ada KODE CUSTOMER dan NAMA CUSTOMER.")
        
    customers = []
    for r in range(2, ws.max_row + 1):
        kode = str(ws.cell(r, idx["kode"]).value or "").strip()
        nama = str(ws.cell(r, idx["nama"]).value or "").strip()
        if kode and nama:
            customers.append({"kode_customer": kode, "nama_customer": nama})
            
    return customers

def _ensure_dir(p: str):
    os.makedirs(p, exist_ok=True)


BULAN_ID = ["JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI",
            "JULI", "AGUSTUS", "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER"]


def _label_periode(mulai, selesai):
    """"2026-09-01".."2026-09-30" -> "SEPTEMBER 2026". Beda bulan -> kedua tanggalnya ditulis.

    Satu bulan penuh ditulis sebagai nama bulannya karena itulah yang dibaca orang di Form
    Summary, dan itu pula bentuk yang dipakai form-form sebelumnya. Yang MELINTASI bulan tidak
    diringkas jadi satu nama bulan: meringkasnya akan menyembunyikan separuh periodenya.
    """
    from datetime import date as _date
    def urai(teks):
        try:
            bagian = str(teks or "").strip().split("-")
            return _date(int(bagian[0]), int(bagian[1]), int(bagian[2]))
        except (ValueError, IndexError):
            return None
    a, b = urai(mulai), urai(selesai)
    if not a or not b:
        return ""
    if (a.year, a.month) == (b.year, b.month):
        return f"{BULAN_ID[a.month - 1]} {a.year}"
    return f"{a.day:02d} {BULAN_ID[a.month - 1][:3]} {a.year} - {b.day:02d} {BULAN_ID[b.month - 1][:3]} {b.year}"


_KEMASAN_EKOR = re.compile(r"\bX\s*\d+\s*([A-Z]{2,6})\s*$", re.I)


def kemasan_of(nama_barang):
    """Satuan kemasan dari EKOR nama master: "... 1ML X 12 JAR" -> "JAR".

    Ini dimensi keempat di samping kelompok/varian/gramasi, dan ia ada karena master memang
    membedakan dua SKU hanya di sini: "H.VIT SHINY BLACK 1ML X 72 BLR" dan "... 1ML X 12 JAR"
    sama persis pada ketiga dimensi lain. Surat menyebutnya juga ("ELLIPS HAIR VITAMIN JAR").

    Nama tanpa ekor semacam itu mengembalikan kosong — tidak dikarang jadi satuan apa pun.
    """
    found = _KEMASAN_EKOR.search(" ".join(str(nama_barang or "").split()))
    return found.group(1).upper() if found else ""


# Barang BANDED tidak pernah ikut klaim promo. Dua penanda, keduanya dari master nyata:
# "... BND" dan "... BDD" (DAHLIA `F601TK-BND ... 75GRX72PCS BDD`). Dulu hanya "BND" sebagai
# kata utuh yang dikenali, jadi `F601TK-BND` ikut dimekarkan ke baris DH AIR F - HER.
_BANDED = re.compile(r"\b(BND|BDD)\b")


def gramasi_di(gramasi, teks):
    """`gramasi` disebut di `teks` sebagai angka UTUH: "50ML" ada di "... 50MLX36", tidak di "150ML" atau "2.50ML"."""
    g = " ".join(str(gramasi or "").split()).upper()
    if not g:
        return False
    kiri = r"(?<!\d)(?<!\d[.,])" if g[0].isdigit() else ""
    kanan = r"(?!\d)" if g[-1].isdigit() else ""
    return re.search(kiri + re.escape(g) + kanan, " ".join(str(teks or "").split()).upper()) is not None


def gramasi_cocok(gramasi, item):
    """Gramasi baris Summary cocok dengan barang master: persis kolomnya, atau disebut utuh di namanya."""
    g = " ".join(str(gramasi or "").split()).upper()
    return g == " ".join(str(item.get("gramasi") or "").split()).upper() or (len(g) > 2 and gramasi_di(g, item.get("nama_barang")))


def pecah_gabungan(teks, dikenal):
    """Pilihan layar yang digabung " & " -> nama-nama yang ada di `dikenal`; None bila satu saja asing.

    Nama yang memang memuat "&" ("SMOOTH & SHINY") tetap utuh karena yang terpanjang dicoba dulu.
    """
    kata, hasil = " ".join(str(teks or "").split()).upper().split(" & "), []
    while kata:
        n = next((n for n in range(len(kata), 0, -1) if " & ".join(kata[:n]) in dikenal), 0)
        if not n:
            return None
        hasil.append(" & ".join(kata[:n]))
        kata = kata[n:]
    return hasil


def _apply_native_kelompok(rows_to_check, master_items, dibuang=None):
    # `dibuang`: list opsional, diisi baris surat yang sengaja tidak dimasukkan beserta alasannya.
    # ROUTER MATCHER DETERMINISTIK.
    #
    # Tiga jalur pasti dicoba lebih dulu, dipilih dari PENANDA BARIS yang distempel router
    # (bukan oleh model): `_gen_key` (FONTERRA/NATUR/ADNA/FORISA), `item_description` (URC),
    # `group_item_text` (Priskila). Penanda yang berbeda membuat baris satu principal tidak
    # pernah bisa nyasar ke matcher principal lain.
    #
    # Ketiganya dibuat Juli 2026 di `feat/urc-deterministic-matcher`, LULUS ujinya sendiri
    # termasuk golden 118 baris Priskila, lalu tidak pernah sampai ke jalur ini. Selama dua
    # bulan Summary Priskila jatuh ke pencocokan lama dan menghasilkan lembar yang kosong
    # ketentuannya — sementara keluaran benarnya sudah ada di `data/e2e_live_output` sejak Juli.
    # SEKALI SAJA, DAN INI BUKAN OPTIMASI.
    #
    # Fungsi ini dipanggil dua kali pada satu dokumen: sekali sesudah ekstraksi (supaya grid
    # sudah terisi), sekali lagi saat Form/Dataset dibuat. Baris yang sudah diselesaikan matcher
    # membawa kelompok master yang SUDAH digabung ("BLAGIO HM - EDT & BLAGIO HM - EDP -
    # PRESTIGE"); menyodorkannya kembali ke matcher berarti menyuruhnya mencari kalimat itu di
    # master, dan tentu saja tidak ada. Terbukti 2026-09-16: 64 baris Priskila yang sudah benar
    # jadi 64 baris "(TIDAK ADA ITEM COCOK DI MASTER)" hanya karena lewat dua kali.
    #
    # Satu penanda yang tertinggal pun cukup — penjaganya memakai `any()`, jadi SATU baris tak
    # tercocokkan yang masih menyimpan `group_item_text` menyeret seluruh batch ikut diulang.
    if any(r.get("_matched_items_cache") or r.get("_priskila_unmatched") or r.get("_urc_unmatched")
           for r in rows_to_check):
        return list(rows_to_check)

    # GENERIC GUARD (FONTERRA/NATUR deterministic matcher): rows carry
    # ``_gen_key`` -- stamped by routers/summary.py (BUKAN oleh LLM), so it
    # can never appear on legacy/Priskila/URC rows. Checked first.
    try:
        if any(r.get("_gen_key") for r in rows_to_check):
            from generic_promo_pipeline import apply_generic_matching
            return apply_generic_matching(rows_to_check, master_items, dibuang)
    except Exception as _gen_err:
        try:
            append_error_log("generic_pipeline_fallback", _gen_err,
                             {"n_rows": len(rows_to_check)})
        except Exception:
            pass

    # URC GUARD (deterministic matcher branch): the structure-only prompt
    # (routers/summary.py, URC) emits rows carrying `item_description` -- a
    # marker field NEVER used by Priskila's rows (`group_item_text`) or the
    # legacy path, so URC and Priskila rows can never cross-route into each
    # other's matcher+master by accident. Checked BEFORE the Priskila guard.
    try:
        if any(r.get("item_description") for r in rows_to_check):
            from urc_pipeline import apply_urc_matching
            return apply_urc_matching(rows_to_check, master_items)
    except Exception as _urc_err:
        try:
            append_error_log("urc_pipeline_fallback", _urc_err,
                             {"n_rows": len(rows_to_check)})
        except Exception:
            pass

    # PRISKILA GUARD (deterministic matcher branch): the structure-only prompt
    # (routers/summary.py, Priskila) emits rows carrying `group_item_text` -- that
    # field is the unambiguous marker of the new path (the legacy prompt never
    # emits it), so we route on its PRESENCE rather than on a principle string
    # (the master's principle column is frequently blank). Those rows go to the
    # offline-tested priskila_pipeline (surat line -> master SKUs, deterministic,
    # renderer-ready). NON-Priskila rows fall straight through unchanged below.
    try:
        if any(r.get("group_item_text") for r in rows_to_check):
            from priskila_pipeline import apply_priskila_matching
            return apply_priskila_matching(rows_to_check, master_items)
    except Exception as _prisk_err:
        # Never let the Priskila branch break the shared endpoint; on any failure
        # fall back to legacy matching -- but LOG it (a silent revert to the old
        # buggy path would otherwise look like success at the PDF gate).
        try:
            append_error_log("priskila_pipeline_fallback", _prisk_err,
                             {"n_rows": len(rows_to_check)})
        except Exception:
            pass

    final_rows_out = []
    def norm(x: object) -> str:
        return " ".join(str(x or "").strip().split()).upper()

    def split_list(val: str) -> list:
        import re
        return [x.strip() for x in re.split(r'[,&]', str(val or "")) if x.strip()]

    # Kode master yg kelompoknya di exclude-list variant_mapping (mis. Spray Cologne GLASS).
    # Distrip dari kode_barangs di AWAL tiap baris -> tak lolos jalur manapun, termasuk fallback
    # "row tak ter-explode" (yg dulu mengembalikan r mentah ber-GLASS -> 6 GLASS bocor run live).
    _excluded_codes = {str(it.get("kode_barang", "")).strip() for it in master_items
                       if norm(it.get("kelompok")) in _EXCLUDED_KELOMPOKS} if _EXCLUDED_KELOMPOKS else set()

    # Kelompok yang SUDAH dipegang baris-baris satu program (surat, channel, ketentuan, benefit).
    # Dipakai pasangan #3 di bawah: pasangan yang sudah punya barisnya sendiri tidak ditarik lagi.
    def _kunci_program(row):
        return tuple(norm(row.get(k)) for k in ("surat_program", "channel_gtmt", "ketentuan", "benefit"))
    _kel_of = {str(it.get("kode_barang", "")).strip(): norm(it.get("kelompok")) for it in master_items}
    _kel_program = {}
    for r in rows_to_check:
        _kel_program.setdefault(_kunci_program(r), set()).update(
            _kel_of[k.strip()] for k in str(r.get("kode_barangs", "")).split(",") if k.strip() in _kel_of)

    for r in rows_to_check:
        if _excluded_codes:
            _kb = [k.strip() for k in str(r.get("kode_barangs", "")).split(",") if k.strip()]
            _kb2 = [k for k in _kb if k not in _excluded_codes]
            if len(_kb2) != len(_kb):
                r = dict(r)
                r["kode_barangs"] = ",".join(_kb2)
        matched_items = []
        _variant_hit = None
        klist = []
        # Whole-master scope is explicit UI state; an empty group remains unresolved.
        # DUA nilai diterima: sentinel dari layar, DAN nilai kanonik yang fungsi ini sendiri
        # tulis balik ke draft. Sesudah simpan pertama, grid tidak lagi memegang sentinelnya,
        # jadi tanpa baris kedua ini simpan KEDUA jatuh ke jalur "bukan kelompok master" ->
        # 0 kode, dan Form Summary mencetak baris tanpa satu pun barang.
        if str(r.get("kelompok", "")).strip().upper() in ("__ALL_MASTER__", "ALL KELOMPOK BARANG"):
            matched_items = [it for it in master_items
                             if str(it.get("kode_barang", "")).strip()
                             and not _BANDED.search(norm(it.get("nama_barang")))
                             and norm(it.get("kelompok")) not in _EXCLUDED_KELOMPOKS]
            r["kelompok"] = "ALL KELOMPOK BARANG"
            r["variant"] = "ALL VARIANT"
            r["gramasi"] = "ALL GRAMASI"
            r["kode_barangs"] = ",".join(dict.fromkeys(
                str(it.get("kode_barang", "")).strip() for it in matched_items))
            r["_matched_items_cache"] = matched_items
            final_rows_out.append(r)
            continue
        else:
            # FASE 3b: resolusi varian data-driven (variant_mapping.json) DULU, sebelum LLM/
            _variant_hit = resolve_variant(str(r.get("kelompok", "")), master_items, _VARIANT_MAPPING)
            if _variant_hit is not None:
                matched_items = _variant_hit
                klist = []  # skip jalur matching lama sepenuhnya utk baris ini
            else:
                klist = [k.strip() for k in str(r.get("kode_barangs", "")).split(",") if k.strip()]
        if klist:
            for it in master_items:
                if str(it.get("kode_barang", "")).strip() in klist:
                    matched_items.append(it)

        # "All Variant": LLM sering under-enumerate kode di channel belakangan (terbukti
        # debug_ai.txt 2026-07-13: STAR OUTLET "Marie Jose All Variant" cuma kirim 1 dari 8
        # kode -> 7 varian hilang diam-diam). Perbaiki dgn ANCHOR ke item yg sudah cocok (seed):
        # tarik SEMUA varian se-(kelompok, gramasi) dari master, non-banded. Dibatasi ke
        # kelompok+gramasi seed -> TIDAK meledak (beda dgn fallback string-match di bawah yg bisa
        # jatuh ke SELURUH master saat kelompok LLM tak persis cocok). Aturan surat: banded (BND)
        # dikecualikan dari klaim promo.
        # _variant_hit is None: JANGAN ekspansi hasil FASE 3b (variant_resolver sengaja membatasi
        # varian, mis. Spray Cologne = WHITE SR + BLACK SR tanpa GLASS -- ekspansi se-kelompok merusaknya).
        if matched_items and _variant_hit is None:
            _vlist_probe = split_list(r.get("variant", ""))
            _v_all_probe = (not _vlist_probe) or any(norm(x) == "ALL VARIANT" for x in _vlist_probe)
            if _v_all_probe:
                _seed_keys = {(norm(it.get("kelompok")), norm(it.get("gramasi"))) for it in matched_items}
                # Sub-lini ber-qualifier (Regazza EDT "Sport") sekelompok dengan lini biasanya, tapi
                # programnya lain (Beli 4 vs Beli 7). Saudara hanya ditarik bila qualifier-nya sama
                # dengan salah satu benih sekelompok -- sama seperti priskila_matcher._apply_partition.
                _seed_qual = {}
                for it in matched_items:
                    _seed_qual.setdefault(norm(it.get("kelompok")), set()).add(_qualifier_of(it))
                _seen_codes = {str(it.get("kode_barang", "")).strip() for it in matched_items}
                # #3 (2026-07-15): kelompok yg BERPASANGAN per variant_mapping -- mis. surat
                # "Casablanca Spray Cologne Series" = White SR + Black SR SEKALIGUS (dikonfirmasi
                # user; SR=Series, lihat variant_mapping CASABLANCA_SPRAY_COLOGNE_SERIES). Kalau
                # seed masuk salah satu kelompok di resolve_to_kelompok sebuah rule, tarik JUGA
                # kelompok pasangannya (di gramasi seed) MINUS exclude_kelompok (GLASS di-EXCLUDE).
                # Additive & tak menyentuh resolve_variant -> baris mega-merge multi-kelompok tak
                # kehilangan kelompok lain (beda dgn kalau resolve_variant yg fire).
                _seed_kels = {norm(it.get("kelompok")) for it in matched_items}
                _seed_grams = {norm(it.get("gramasi")) for it in matched_items}
                # Pasangan yang sudah dipegang baris LAIN dari program yang sama tidak ditarik.
                # Pasangannya selalu beda merek (WHITE SR = FM, BLACK SR = HM), jadi menariknya
                # pasti melahirkan baris pecahan baru di bawah. Baris yang sudah dipecah HM/FM
                # (oleh Priskila, atau oleh simpan sebelumnya) lalu saling melahirkan kembaran
                # tiap Simpan: golden Priskila 53 -> 61 -> 77 -> 109 baris (15 Okt 2026).
                _dipegang_lain = _kel_program.get(_kunci_program(r), set()) - _seed_kels
                for _rule in _VARIANT_MAPPING.values():
                    _rk = {norm(k) for k in _rule.get("resolve_to_kelompok", [])}
                    if not _rk or not (_seed_kels & _rk):
                        continue
                    _excl = {norm(k) for k in _rule.get("exclude_kelompok", [])}
                    for _k in _rk - _excl - _dipegang_lain:
                        for _g in _seed_grams:
                            _seed_keys.add((_k, _g))
                # Kemasan baris tetap mengikat di sini. Tanpa ini, baris "ELLIPS ... BLR" yang
                # sudah benar saat disimpan (10 kode BLR) menarik 8 kembaran JAR-nya begitu Form
                # dibuat, karena kelompok+gramasinya sama persis — Excel Summary lalu berbeda
                # dari `promo_rule` (Kino Okt 2026; Sept terbalik: baris JAR menarik BLR).
                _kem = {norm(x) for x in split_list(r.get("kemasan", ""))} - {"ALL KEMASAN"}
                for it in master_items:
                    _kode = str(it.get("kode_barang", "")).strip()
                    if _kode in _seen_codes:
                        continue
                    if _BANDED.search(norm(it.get("nama_barang"))):
                        continue
                    if _kem and kemasan_of(it.get("nama_barang")) not in _kem:
                        continue
                    if ((norm(it.get("kelompok")), norm(it.get("gramasi"))) in _seed_keys
                            and _qualifier_of(it) in _seed_qual.get(norm(it.get("kelompok")), {_qualifier_of(it)})):
                        matched_items.append(it)
                        _seen_codes.add(_kode)
                    
        # Fallback Match: String matching if AI failed to provide API keys or "ALL VARIANT"
        if not matched_items:            
            kelompok = str(r.get("kelompok","") or "").strip()
            vlist = split_list(r.get("variant",""))
            glist = split_list(r.get("gramasi",""))
            v_all = (not vlist) or any(norm(x) == "ALL VARIANT" for x in vlist)
            g_all = (not glist) or any(norm(x) == "ALL GRAMASI" for x in glist)
            klist = split_list(r.get("kemasan", ""))
            k_all = (not klist) or any(norm(x) == "ALL KEMASAN" for x in klist)

            # Treat generic placeholders as empty
            if kelompok and any(skip in kelompok.lower() for skip in ["- kelompok -", "bisa meleset"]):
                kelompok = ""
                
            # Filter pool initially based on Kelompok if provided
            # KELOMPOK KOSONG ATAU BUKAN KELOMPOK MASTER TIDAK MENCOCOK APA PUN.
            #
            # Dulu keduanya jatuh ke `master_items` — SELURUH katalog. Karena varian dan gramasi
            # baris itu juga "ALL", setiap barang principal ikut cocok, dan barisnya pecah jadi
            # satu baris per kelompok dengan kode barang NYATA. Yang membuatnya berbahaya:
            # `issues` jadi KOSONG, jadi draftnya terlihat sah dan bisa diterbitkan. Terbukti
            # 2026-09-16: satu draft berubah dari 7 baris menjadi 607 hanya karena disimpan ulang.
            #
            # Kelompok kosong justru keadaan NORMAL tiap baris sesudah ekstraksi (lihat
            # `baca_surat_rapi`), jadi gagal-terbuka di sini berarti setiap surat berpeluang
            # menerbitkan promo untuk seluruh katalog principal.
            # Beberapa kelompok yang dipilih di layar digabung " & "; tiap bagian wajib nama master.
            _kel_dicari = pecah_gabungan(kelompok, {norm(it.get("kelompok")) for it in master_items} - {""}) or []
            pool = [it for it in master_items if norm(it.get("kelompok")) in _kel_dicari]

            # Varian yang PERSIS ada di master kelompok ini (dipilih dari dropdown, dipisah koma)
            # dicocokkan persis, utuh — "SMOOTH & SHINY" tidak dipecah di "&". Hanya teks yang
            # bukan varian master yang boleh lewat pencocokan longgar di bawah. Dulu satu kata
            # sama sudah cukup: "GEL ENCHANTING" menarik "ENCHANTING WHITE" (Kino Okt 2026).
            _pool_variants = {norm(it.get("variant")) for it in pool if norm(it.get("variant"))}
            _exact_v, _loose_v = set(), []
            for _part in str(r.get("variant", "")).split(","):
                _utuh = pecah_gabungan(_part, _pool_variants)
                if _utuh:
                    _exact_v.update(_utuh)
                else:
                    _loose_v += [norm(x) for x in _part.split("&") if x.strip()]

            # Now filter the pool based on variants and gramasi
            for it in pool:
                it_variant = norm(it.get("variant"))
                it_nama = norm(it.get("nama_barang"))
                variant_match = False
                if v_all or it_variant in _exact_v:
                    variant_match = True
                else:
                    for v in _loose_v:
                        if "- variant -" in v.lower() or "all variant" in v.lower() or "bisa meleset" in v.lower():
                            variant_match = True; break
                            
                        # Fuzzy Token Matching: Resolve LLM Hallucinations like 'BELLAGIO EAU DE TOILETTE'
                        if v == it_nama or v == it_variant or (len(v) > 5 and v in it_nama):
                            variant_match = True; break
                            
                        # Token overlap with Brand/Variant Aliasing
                        ALIASES = {"BELLAGIO": "BLAGIO", "CASABLANCA": "CSBNCA", "TOILETTE": "EDT", "PARFUME": "EDP", "PARFUM": "EDP"}
                        v_tokens = []
                        for t in v.split():
                            if len(t) >= 4:
                                t_mapped = ALIASES.get(t, t)
                                v_tokens.append(t_mapped)
                        v_tokens = set(v_tokens)
                        
                        db_tokens = set([t for t in it_nama.split() if len(t) >= 4])
                        if v_tokens and len(v_tokens.intersection(db_tokens)) >= 1:
                            variant_match = True; break
                            
                if not variant_match: continue
                    
                gramasi_match = False
                if g_all:
                    gramasi_match = True
                else:
                    for g in [norm(x) for x in glist]:
                        if "- gramasi -" in g.lower() or "all gramasi" in g.lower() or "bisa meleset" in g.lower():
                            gramasi_match = True; break
                        if gramasi_cocok(g, it):
                            gramasi_match = True; break
                            
                if not gramasi_match: continue

                # SATUAN KEMASAN — dimensi keempat, dan satu-satunya yang memisahkan dua SKU
                # yang kelompok, varian, dan gramasinya sama persis (BLR vs JAR). Tanpa ini
                # baris "ELLIPS HAIR VITAMIN JAR" menarik kembarannya juga, dan separuh kode
                # pada aturannya salah. Kemasan yang tidak ada di master tidak mencocok apa pun,
                # bukan jatuh ke semua: salah ketik yang diam-diam melebarkan cakupan adalah
                # cara paling sunyi memberi diskon ke barang yang tidak disebut surat.
                if not k_all and kemasan_of(it.get("nama_barang")) not in {norm(x) for x in klist}:
                    continue

                # Produk BANDED (nama ".. BTL BND") dikecualikan dari ekspansi promo -- aturan
                # surat: "Untuk Klaim tidak berlaku Produk Banded". Master menaruh item banded
                # di kelompok+gramasi+variant yg SAMA dgn non-banded (mis. Marie Jose ...011),
                # jadi tanpa filter ini ekspansi All Variant akan keliru menambah SKU banded.
                if _BANDED.search(it_nama): continue

                matched_items.append(it)
                    
        # EXCLUDE global: buang item ber-kelompok di exclude_kelompok variant_mapping (mis.
        # Spray Cologne GLASS/GLAS) dari SEMUA jalur -- termasuk saat LLM mencantumkan kode GLASS
        # langsung di kode_barangs (terbukti run live 2026-07-15: 18 baris GLASS bocor). Aturan
        # surat: Spray Cologne Series = White SR + Black SR saja.
        if _EXCLUDED_KELOMPOKS:
            matched_items = [it for it in matched_items if norm(it.get("kelompok")) not in _EXCLUDED_KELOMPOKS]

        # PROGRAM YANG MENYENTUH SELURUH KATALOG TIDAK DIPECAH.
        #
        # Pemecahan per kelompok di bawah ada supaya Form Summary terbaca: satu baris surat yang
        # menyebut beberapa merek jadi satu baris per merek. Tetapi surat seperti MSG
        # (`BP2609006016`) berlaku untuk SELURUH barang principal — dan memecahnya menghasilkan 53
        # baris yang ketentuannya sama persis. Lembar 53 baris identik bukan lembar yang lebih
        # jelas; ia lembar yang tidak bisa dibaca, dan ia menulis 53 aturan tingkat-nota kembar.
        #
        # Keputusan pengguna 17 Sep 2026: program yang mencakup semuanya cukup ditulis SEKALI
        # sebagai "ALL KELOMPOK BARANG / All Variant / All Gramasi" beserta ketentuannya.
        #
        # Ambangnya SELURUH kelompok master, bukan "hampir semua": program yang melewatkan satu
        # kelompok memang bukan program semua-barang, dan menyebutnya begitu di lembar yang
        # ditandatangani berarti menjanjikan lebih luas daripada bunyi suratnya.
        _kel_master = {norm(it.get("kelompok")) for it in master_items if str(it.get("kelompok", "")).strip()}
        _kel_baris = {norm(it.get("kelompok")) for it in matched_items if str(it.get("kelompok", "")).strip()}
        if _kel_master and len(_kel_master) > 1 and _kel_baris >= _kel_master:
            r["kelompok"] = "ALL KELOMPOK BARANG"
            r["variant"] = "ALL VARIANT"
            r["gramasi"] = "ALL GRAMASI"
            r["kode_barangs"] = ",".join(dict.fromkeys(
                str(it.get("kode_barang", "")).strip() for it in matched_items
                if str(it.get("kode_barang", "")).strip()))
            r["_matched_items_cache"] = matched_items
            final_rows_out.append(r)
            continue

        # Deterministic Kelompok String Builder strictly from Master DB
        # EXPLODE MAGIC: If a single AI row contains items from DIFFERENT Brand Prefixes (Nama KLPs),
        # we must split it into separate rows so the frontend and generator handle them cleanly!
        from collections import defaultdict
        groups_by_prefix = defaultdict(list)
        
        for it in matched_items:
            real_kelompok = str(it.get("kelompok", "")).strip()
            if real_kelompok and real_kelompok.lower() not in ("nan", "null", "none"):
                # Extract prefix to group strictly by Nama KLP
                prefix = real_kelompok.split(" - ")[0] if " - " in real_kelompok else real_kelompok
                groups_by_prefix[prefix].append(it)
                
        if not groups_by_prefix:
            # Fallback for completely unmatched row
            final_rows_out.append(r)
        else:
            # Explode into multiple rows based on the prefix
            import copy
            pertama = True
            for prefix, its in groups_by_prefix.items():
                new_row = r if pertama else copy.deepcopy(r)
                
                # Assign this prefix's valid kelompoks & matched items
                k_list = []
                k_codes = []
                for it in its:
                    k_name = str(it.get("kelompok", "")).strip()
                    k_str = str(it.get("kode_barang", "")).strip()
                    if k_name and k_name not in k_list: k_list.append(k_name)
                    if k_str and k_str not in k_codes: k_codes.append(k_str)
                    
                new_row["kelompok"] = " & ".join(k_list)
                new_row["kode_barangs"] = ",".join(k_codes)
                new_row["_matched_items_cache"] = its
                
                # Baris hasil PECAHAN dapat id sendiri supaya tidak bertabrakan. Baris PERTAMA
                # mempertahankan id aslinya — dulu ia ikut diberi id baru karena `is_first`
                # sudah dijadikan False satu baris di atas pemeriksaannya, jadi tiap penyimpanan
                # mengganti id baris yang orangnya sedang sunting. Id itu yang dipakai layar
                # untuk mengenali baris; menggantinya di belakang punggung membuat baris yang
                # sama terlihat sebagai baris lain.
                if not pertama:
                    import uuid
                    new_row["id"] = str(uuid.uuid4())
                pertama = False

                final_rows_out.append(new_row)
                
    _terapkan_all_variant_eksklusif(final_rows_out)
    return final_rows_out


def _terapkan_all_variant_eksklusif(rows):
    """ATURAN P: "ALL VARIANT" = semua varian KECUALI yang sudah diklaim baris lain.

    Satu surat sering menyebut DUA program dalam SATU kelompok master: yang umum dan yang
    bervarian. `RESIK V KHASIAT MANJAKANI` dan `RESIK V MANJAKANI WHITENING` keduanya kelompok
    master `RESIK V MANJAKANI`; yang pertama dipilih "ALL VARIANT", yang kedua varian
    "WHITENING". Tanpa aturan ini yang pertama ikut menarik tiga kode whitening, dan barang
    whitening mendapat bonus DUA KALI dari satu surat yang sama.

    Itu bukan kekhawatiran teoretis: 13 aturan Excel `BP2609007713` yang sudah hidup di produksi
    melanggarnya hari ini. Keputusan pengguna 16 September 2026 menutupnya, dan ini penegakannya.

    Lingkupnya SEMPIT dengan sengaja: hanya baris dengan NOMOR SURAT, CHANNEL, dan KELOMPOK yang
    sama. Channel berbeda = program berbeda; satu nomor surat Priskila dibawa ke blok MTI/Grosir/
    Star Outlet (`surat_struktur.nomor_terbawa`), dan tanpa channel baris MTI kehilangan kodenya.
    Dua surat berbeda boleh memberi bonus pada barang yang sama — itu keputusan principal, bukan
    kekeliruan pembacaan. Dan hanya varian BERNAMA yang mencabut; dua baris yang sama-sama
    "ALL VARIANT" tidak saling mencabut, karena tidak ada yang bisa dikatakan lebih spesifik.
    """
    def _norm_var(x):
        return " ".join(str(x or "").strip().upper().split())

    diklaim = {}
    for r in rows:
        v = _norm_var(r.get("variant"))
        if not v or v == "ALL VARIANT":
            continue
        kunci = (str(r.get("surat_program", "") or "").strip().upper(),
                 str(r.get("channel_gtmt", "") or "").strip().upper(),
                 str(r.get("kelompok", "") or "").strip().upper())
        for kode in str(r.get("kode_barangs", "") or "").split(","):
            if kode.strip():
                diklaim.setdefault(kunci, set()).add(kode.strip())
    if not diklaim:
        return

    for r in rows:
        if _norm_var(r.get("variant")) not in ("", "ALL VARIANT"):
            continue
        kunci = (str(r.get("surat_program", "") or "").strip().upper(),
                 str(r.get("channel_gtmt", "") or "").strip().upper(),
                 str(r.get("kelompok", "") or "").strip().upper())
        milik_lain = diklaim.get(kunci)
        if not milik_lain:
            continue
        semula = [k.strip() for k in str(r.get("kode_barangs", "") or "").split(",") if k.strip()]
        sisa = [k for k in semula if k not in milik_lain]
        if len(sisa) == len(semula):
            continue
        # Baris yang kehilangan SELURUH kodenya tidak dikosongkan diam-diam: ia ditinggalkan
        # apa adanya supaya `compile_programs` menahannya dan orang melihatnya. Baris yang
        # habis biasanya berarti suratnya dibaca keliru, bukan berarti programnya kosong.
        if not sisa:
            continue
        r["kode_barangs"] = ",".join(sisa)
        if r.get("_matched_items_cache"):
            r["_matched_items_cache"] = [it for it in r["_matched_items_cache"]
                                         if str(it.get("kode_barang", "")).strip() in set(sisa)]

# ======================================================================================
# ARSIP KOREKSI MANUAL (tombol Laporkan Salah di grid): report_correction menulis
# before->after ke parse_corrections.jsonl. Dulu disuntikkan ke prompt parse_pdf_ai; jalur
# prompt itu sudah mati sejak OCR pindah ke Mistral, jadi pembacanya ikut dihapus.
# ======================================================================================
CORRECTIONS_PATH = os.path.join(BASE_DIR, "data", "parse_corrections.jsonl")
_CORRECTION_IGNORE_KEYS = {"id", "_matched_items_cache", "no"}


# ==========================================================================================
# TIDAK DIPANGGIL SIAPA PUN (diperiksa 2026-09-16: nol rujukan di seluruh python_backend).
#
# Ini salinan lama pembuat Form Summary + Dataset Excel. Yang BENAR-BENAR berjalan ada di
# `routers/summary.py` (`summary_manual_generate`). Jangan menambal yang ini: perbaikan ambang
# beli "3021" sempat mendarat di sini dan tidak mengubah apa pun di produksi — satu siklus
# deploy terbuang sebelum ketahuan.
#
# Dibiarkan untuk sementara (bukan dihapus) karena penghapusan ~250 baris bukan bagian dari
# pekerjaan yang sedang berjalan. Kalau ada yang menyentuh berkas ini lagi: hapus saja.
# ==========================================================================================
def process_summary_generation_job(job_id: str, token: str, rows: List[Dict[str, Any]], user: str):
    try:
        BACKGROUND_JOBS[job_id]["status"] = "processing"
        cache = MANUAL_MASTER_CACHE[token]
        items = cache.get("items", [])

        def norm(x: object) -> str:
            return " ".join(str(x or "").strip().split()).upper()

        def smart_normalize(text: str) -> str:
            t = norm(text)
            aliases = {
                "SHM": "SHAMPOO",
                "F.WASH": "FACIAL WASH",
                "COND.": "CONDITIONER",
                "COND ": "CONDITIONER ",
                "ALOVERA": "ALOE",
                "ALOEVERA": "ALOE",
                "ALOE VERA": "ALOE",
                "ALOE VERE": "ALOE",
                "HABBATS": "HABBATUSSAUDA",
                "ANTI DANDRUFF": "TEA TREE",
                "ANTIDANDRUFF": "TEA TREE",
                "VIT ": "VITAMIN ",
                "165ML": "160ML",
                "BRIGHT&DC": "BRIGHTENING",
                "CR&OC": "ACNE",
                "EXTRACT": "",
                "&": " ",
                "OIL": ""
            }
            for k, v in aliases.items():
                t = t.replace(k, v)
            t = re.sub(r'[^A-Z0-9\s]', ' ', t)
            return " ".join(t.split())

        def split_list(val: str) -> List[str]:
            return [x.strip() for x in str(val or "").split(",") if x.strip()]

        def unit_from_text(text: str) -> str:
            t = norm(text)
            if "CTN" in t or "KRT" in t:
                return "CTN"
            return "PCS"

        def has_number(text: str) -> bool:
            return bool(re.search(r"\d", str(text or "")))

        out_dir = os.path.join(BASE_DIR, "output", "summary_manual")
        _ensure_dir(out_dir)
        file_id = str(uuid.uuid4())

        form_path = os.path.join(out_dir, f"{file_id}_Form_Summary_Program.pdf")
        
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import landscape, A4
        from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
        from reportlab.lib.units import cm
        from reportlab.lib.styles import getSampleStyleSheet
        from reportlab.lib.enums import TA_CENTER, TA_RIGHT
        from reportlab.lib.units import inch
        from datetime import datetime
        
        # Get current date formatted for Indonesia
        now = datetime.now()
        months = ["JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI", "JULI", "AGUSTUS", "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER"]
        print_date = f"{now.month}/{now.day}/{now.year}"
        dibuat_date = f"{now.day:02d} {months[now.month - 1]} {now.year}"

        # TAHAP 2: Native Master DB Mapping (Injects Kelompok perfectly)
        _apply_native_kelompok(rows, items)

        # Kolom "Periode" pada Form Summary membaca `periode`, tetapi baris draft menyimpan
        # `periode_start`/`periode_end` dan TIDAK ADA yang pernah menulis `periode` — jadi
        # kolomnya selalu kosong di setiap Form Summary yang pernah dicetak. Diturunkan di sini,
        # dan hanya bila belum diisi: yang sudah ditulis orang tidak ditimpa.
        for _r in rows:
            if not str(_r.get("periode", "")).strip():
                _r["periode"] = _label_periode(_r.get("periode_start"), _r.get("periode_end"))
            
        def my_canvas(canvas_obj, doc_obj):
            canvas_obj.saveState()
            canvas_obj.setFont('Helvetica-Bold', 7)
            # Top Left
            canvas_obj.drawString(doc_obj.leftMargin, landscape(A4)[1] - 0.5*cm, f"Di Print Tgl : {print_date}")
            # Top Right (Page Number)
            page_str = f"Hal {doc_obj.page}"
            canvas_obj.drawRightString(landscape(A4)[0] - doc_obj.rightMargin, landscape(A4)[1] - 0.5*cm, page_str)
            
            # Bottom of Header (Before Table Starts)
            canvas_obj.setFont('Helvetica', 8)
            canvas_obj.drawString(doc_obj.leftMargin, landscape(A4)[1] - 2*cm, f"Dibuat Tanggal : {dibuat_date}")
            canvas_obj.setFont('Helvetica-Bold', 8)
            canvas_obj.drawRightString(landscape(A4)[0] - doc_obj.rightMargin, landscape(A4)[1] - 2*cm, "(ON PRINCIPLE COKLAT)")
            
            canvas_obj.restoreState()

        # FASE 6: PDF reproducible (CreationDate/ModDate/doc-id tetap) -> byte-identik antar-run
        enable_pdf_determinism()
        # Update margins to give space for the custom canvas headers
        doc = SimpleDocTemplate(form_path, pagesize=landscape(A4), rightMargin=0.5*cm, leftMargin=0.5*cm, topMargin=2.2*cm, bottomMargin=0.5*cm)
        elements = []
        styles = getSampleStyleSheet()

        # Add Title and Subtitle properly centered
        title_style = styles["Heading3"].clone("TitleStyle")
        title_style.alignment = TA_CENTER
        title_style.fontSize = 12
        elements.append(Paragraph("<b>SUMMARY PROGRAM ON FAKTUR BEBAN PRINCIPLE (COKLAT)</b>", title_style))
        
        sub_style = styles["Normal"].clone("SubStyle")
        sub_style.alignment = TA_CENTER
        sub_style.fontSize = 11
        sub_style.fontName = 'Helvetica'
        
        # Determine Period globally from the first row if available
        global_period = rows[0].get("periode", "") if rows else ""
        period_text = f" PERIODE {global_period.upper()}" if global_period else ""
        elements.append(Paragraph(f"CV. SURYA PERKASA {period_text}", sub_style))
        elements.append(Spacer(1, 15))

        headers_str = ["No", "Surat Program", "Nama Program", "Channel", "Periode", 
                   "Kelompok Barang", "Variant", "Gramasi", "Ketentuan", "Benefit", "Syarat Claim", "Keterangan"]
        
        header_style = styles["Normal"].clone("HeaderStyle")
        header_style.fontSize = 7
        header_style.leading = 8
        header_style.fontName = 'Helvetica-Bold'
        header_style.alignment = TA_CENTER
        header_style.textColor = colors.whitesmoke
        
        table_data = [[Paragraph(h, header_style) for h in headers_str]]

        cell_style = styles["Normal"].clone("CellStyle")
        cell_style.fontSize = 6
        cell_style.leading = 7
        cell_style.alignment = TA_CENTER

        # ReportLab membaca teks Paragraph sebagai markup, jadi "B&B" tercetak "B&B;" dan satu
        # "<" apa pun menggagalkan halaman. Nilai sel adalah data, bukan markup.
        def sel(nilai):
            return Paragraph(xml_escape(str(nilai)), cell_style)

        for r in rows:
            benefit_pdf_text = str(r.get("benefit",""))
            benefit_kind = str(r.get("benefit_type","")).upper()
            if benefit_kind == "DISC_RP":
                if benefit_pdf_text and not benefit_pdf_text.lower().startswith("cut price"):
                    benefit_pdf_text = f"cut price {benefit_pdf_text}"
            elif benefit_kind == "DISC_PCT":
                # "3" sendirian di kolom Benefit tidak berarti apa-apa pada surat yang diteken.
                if benefit_pdf_text and not benefit_pdf_text.endswith("%"):
                    benefit_pdf_text = f"{benefit_pdf_text}%"

            table_data.append([
                sel(r.get("no","")),
                sel(r.get("surat_program","")),
                sel(r.get("nama_program","")),
                sel(r.get("channel_gtmt","")),
                sel(r.get("periode","")),
                sel(r.get("kelompok","")),
                sel(r.get("variant","")),
                sel(r.get("gramasi","")),
                sel(r.get("ketentuan","")),
                sel(benefit_pdf_text),
                sel(r.get("syarat_claim","")),
                sel(r.get("keterangan","")),
            ])
            
        # Total A4 landscape width is ~842. Margins are 0.5cm each (approx 14 points each, total 28 pts margin)
        # Usable width = 842 - 28 = 814 points
        usable = landscape(A4)[0] - (1 * cm)
        cw = [
            usable * 0.03, # No
            usable * 0.12, # Surat Program
            usable * 0.12, # Nama Program
            usable * 0.05, # Channel
            usable * 0.08, # Periode
            usable * 0.09, # Kelompok
            usable * 0.14, # Variant
            usable * 0.08, # Gramasi
            usable * 0.08, # Ketentuan
            usable * 0.08, # Benefit
            usable * 0.07, # Syarat Claim
            usable * 0.06  # Keterangan
        ]
            
        t = Table(table_data, repeatRows=1, colWidths=cw)
        t.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#9E7C85')), # Match the brownish pink header color
            ('TEXTCOLOR', (0, 0), (-1, 0), colors.black),
            ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('BOTTOMPADDING', (0, 0), (-1, 0), 6),
            ('TOPPADDING', (0, 0), (-1, 0), 6),
            ('BACKGROUND', (0, 1), (-1, -1), colors.white),
            ('GRID', (0, 0), (-1, -1), 0.5, colors.black),
            ('WORDWRAP', (0, 0), (-1, -1), True),
        ]))
        elements.append(t)
        
        # Add the Footer Signatures
        elements.append(Spacer(1, 25))
        
        footer_style_left = styles["Normal"].clone("FooterLeft")
        footer_style_left.fontSize = 8
        footer_style_left.fontName = 'Helvetica-Bold'
        
        footer_style_right = styles["Normal"].clone("FooterRight")
        footer_style_right.fontSize = 8
        footer_style_right.fontName = 'Helvetica-Bold'
        footer_style_right.alignment = TA_RIGHT

        sig_data = [
            [Paragraph(f"Makassar , {dibuat_date}", footer_style_left), ""],
            [Paragraph("Diajukan Oleh,", footer_style_left), Paragraph("Disetujui Oleh,", footer_style_right)],
            [Spacer(1, 40), Spacer(1, 40)], # Space for signature
            [Paragraph("SM<br/>(.................................................)", footer_style_left), 
             Paragraph("OPERATIONAL MANAGER<br/>(.................................................)", footer_style_right)]
        ]
        
        # Table takes up full usable width so left is left, right is right
        sig_table = Table(sig_data, colWidths=[usable/2.0, usable/2.0])
        sig_table.setStyle(TableStyle([
            ('ALIGN', (0, 0), (0, -1), 'LEFT'),
            ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('LEFTPADDING', (0, 0), (-1, -1), 0),
            ('RIGHTPADDING', (0, 0), (-1, -1), 0),
        ]))
        
        elements.append(sig_table)
        
        doc.build(elements, onFirstPage=my_canvas, onLaterPages=my_canvas)

        dataset_path = os.path.join(out_dir, f"{file_id}_Dataset_Diskon_With_Channel.xlsx")
        wb2 = openpyxl.Workbook()
        ws2 = wb2.active
        ws2.title = "Dataset"
        headers2 = [
            "KODE_BARANG", "NAMA_BARANG", "PROMO_LABEL", "PROMO_GROUP_ID", "PROMO_GROUP",
            "PERIODE", "PROMO_ACTIVE", "TIER_NO", "TRIGGER_QTY", "TRIGGER_UNIT",
            "BENEFIT_TYPE", "BENEFIT_VALUE", "BENEFIT_UNIT", "BENEFIT_BEBAN"
        ]
        ws2.append(headers2)

        tier_counter: Dict[Tuple[str, str, str, str], int] = {}
        channel_group_counters: Dict[str, int] = {}
        kelompok_group_map: Dict[Tuple[str, str, str], str] = {}

        for r in rows:
            kelompok = str(r.get("kelompok","") or "").strip()
            vlist = split_list(r.get("variant",""))
            glist = split_list(r.get("gramasi",""))
            v_all = (not vlist) or any(norm(x) == "ALL VARIANT" for x in vlist)
            g_all = (not glist) or any(norm(x) == "ALL GRAMASI" for x in glist)

            ket = str(r.get("ketentuan","") or "").strip()
            # Ambang beli dibaca dengan PEMBACA YANG SAMA dengan aturan terbit (`threshold_of`),
            # bukan dengan `parse_number_id` atas seluruh kalimat.
            #
            # `parse_number_id` membuang semua non-angka dari kalimatnya, jadi
            # "Setiap pembelian 30 PCS OVALE 2IN1 CLEANSER MIX VARIANT" menjadi "3021" —
            # 30, lalu 2 dan 1 yang terkeruk dari "2IN1". Kolom TRIGGER_QTY pada Excel Detail
            # adalah kolom yang sama yang dimuat ke `promo_rule`, jadi angka itu menjadi
            # "beli 3021 PCS": aturannya tersimpan rapi, terlihat benar, dan tidak pernah cocok
            # dengan potongan mana pun. Gagal tertutup, tetapi tanpa sebab yang bisa dilihat.
            #
            # Dua pembaca untuk satu ambang pada satu program akan berbeda suatu hari, dan yang
            # satu akan menuduh yang lain. Sekarang tinggal satu.
            trig_qty, trig_unit = "", ""
            if ket:
                from summary_rules import threshold_of
                jenis, minimum, satuan = threshold_of(ket)
                if jenis == "quantity":
                    trig_qty, trig_unit = minimum, satuan
                elif jenis == "value":
                    trig_qty, trig_unit = minimum, "RP"
            benefit_text_raw = str(r.get("benefit","") or "").strip()
            benefit_type = str(r.get("benefit_type","") or "").strip()
            
            import re
            # Extract only the numbers, avoiding capturing standalone periods like in "Pot."
            nums = re.findall(r'\d[\d\.,]*', benefit_text_raw)
            benefit_text = nums[0].replace(',', '.') if nums else benefit_text_raw
                
            benefit_unit = unit_from_text(benefit_text_raw) if benefit_text_raw else ""
            benefit_beban = "PABRIK"

            promo_label = str(r.get("nama_program","") or "").strip()
            promo_group_id = str(r.get("promo_group_id","") or "").strip()
            promo_group = str(r.get("channel_gtmt","") or "").strip()
            periode = str(r.get("periode","") or "").strip()
            
            if not promo_group_id or promo_group_id.upper() == "NON_GROUP":
                promo_group_id = promo_group

            matched_items = r.get("_matched_items_cache", [])
            
            if not matched_items:
                key_unmatched = (promo_label, promo_group_id, promo_group, "UNMATCHED")
                tier_counter[key_unmatched] = tier_counter.get(key_unmatched, 0) + 1
                tier_no = tier_counter[key_unmatched]
                
                ws2.append([
                    "",
                    "",
                    promo_label,
                    promo_group_id,
                    promo_group,
                    periode,
                    True,
                    tier_no,
                    trig_qty,
                    trig_unit,
                    benefit_type,
                    benefit_text,
                    benefit_unit,
                    benefit_beban,
                ])
                continue

            for it in matched_items:
                kb = str(it.get("kode_barang", ""))
                real_kelompok = str(it.get("kelompok", "")).strip()
                
                # Determine native promo group id progressively based on original valid kelompok
                base_pg_id = promo_group_id
                map_key = (promo_label, base_pg_id, real_kelompok)
                
                if map_key not in kelompok_group_map:
                    channel_group_counters[base_pg_id] = channel_group_counters.get(base_pg_id, 0) + 1
                    kelompok_group_map[map_key] = f"{base_pg_id}_{channel_group_counters[base_pg_id]}"
                
                final_promo_group_id = kelompok_group_map[map_key]
                
                key_item = (promo_label, final_promo_group_id, promo_group, kb)
                tier_counter[key_item] = tier_counter.get(key_item, 0) + 1
                tier_no = tier_counter[key_item]
                
                ws2.append([
                    kb,
                    str(it.get("nama_barang", "")),
                    promo_label,
                    final_promo_group_id,
                    promo_group,
                    periode,
                    True,
                    tier_no,
                    trig_qty,
                    trig_unit,
                    benefit_type,
                    benefit_text,
                    benefit_unit,
                    benefit_beban,
                ])
        wb2.save(dataset_path)

        MANUAL_OUTPUTS[file_id] = {"owner": identity(user), "form": form_path, "dataset": dataset_path}
        
        BACKGROUND_JOBS[job_id]["status"] = "done"
        BACKGROUND_JOBS[job_id]["result"] = {
            "file_id": file_id
        }
        
    except Exception as e:
        import traceback
        with open(os.path.join(BASE_DIR, "debug_traceback.txt"), "w") as f:
            traceback.print_exc(file=f)
        BACKGROUND_JOBS[job_id]["status"] = "error"
        BACKGROUND_JOBS[job_id]["error"] = str(e)
        if hasattr(e, '__traceback__'):
            append_error_log("background_summary_manual", e, {"user": user, "job_id": job_id})

MASTERS_DIR = os.path.join(BASE_DIR, "data", "masters")

# Registry principle HARUS ikut `data/`, dan ini bukan kerapian belaka: `data/` satu-satunya
# folder yang bertahan antar deploy. Sebelumnya `sqlite3.connect("database.sqlite")` memakai
# path RELATIF terhadap cwd, jadi berkasnya lahir DI DALAM image (`/app/python_backend/`) dan
# ikut terhapus tiap kali container dibuat ulang.
#
# Dua kegagalan senyap yang bertumpuk di sini, dan keduanya diperiksa di produksi 2026-09-16:
# tabelnya tidak pernah dibuat, jadi setiap pembacaan jatuh ke `except` telanjang dan menjawab
# "belum ada principle" — jawaban yang SAMA PERSIS dengan jawaban yang benar ketika memang
# belum ada, sehingga tidak ada yang pernah curiga. Lalu `MASTERS_DIR` tidak pernah dibuat,
# jadi unggahannya mati dengan HTTP 500 yang di layar berbunyi "Error jaringan".
#
# Akibatnya jalur Summary Promo tidak pernah bisa dipakai sama sekali di produksi — bukan
# karena jembatannya salah, melainkan karena langkah NOL-nya tidak pernah berhasil.
PRINCIPLES_DB_PATH = os.path.join(BASE_DIR, "data", "principles.sqlite3")


def _principles_db():
    """Koneksi registry principle; folder dan tabelnya dipastikan ada lebih dulu."""
    import sqlite3
    os.makedirs(os.path.dirname(PRINCIPLES_DB_PATH), exist_ok=True)
    conn = sqlite3.connect(PRINCIPLES_DB_PATH)
    try:
        conn.execute("CREATE TABLE IF NOT EXISTS principles("
                     "id TEXT PRIMARY KEY, name TEXT NOT NULL, filename TEXT NOT NULL,"
                     " uploaded_by TEXT, created_at TEXT)")
    except Exception:
        # Berkas registry yang rusak tetap harus MELEMPAR, tetapi koneksinya jangan ikut
        # ditinggalkan terbuka: pemanggil tidak pernah memegangnya, jadi tidak ada yang
        # bisa menutupnya, dan tiap pembacaan yang gagal menambah satu pegangan berkas.
        conn.close()
        raise
    return conn


def _load_principles() -> dict:
    """Peta pid -> keterangan. GAGAL BERSUARA: "tidak bisa dibaca" bukan "belum ada"."""
    conn = _principles_db()
    try:
        rows = conn.execute("SELECT id, name, filename, uploaded_by, created_at FROM principles").fetchall()
    finally:
        conn.close()
    return {r[0]: {"name": r[1], "filename": r[2], "uploaded_by": r[3], "created_at": r[4]} for r in rows}

def _save_principles(data: dict):
    """Tulis registry. Kegagalan DILEMPAR, tidak di-`print` lalu dilupakan: unggahan yang
    berkasnya tersimpan tetapi registrinya gagal akan terlihat sukses dan hilang dari daftar."""
    conn = _principles_db()
    try:
        with conn:
            conn.execute("DELETE FROM principles")
            conn.executemany(
                "INSERT INTO principles (id, name, filename, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?)",
                [(uid, info.get("name", ""), info.get("filename", ""),
                  info.get("uploaded_by", ""), info.get("created_at", "")) for uid, info in data.items()])
    finally:
        conn.close()

# Tujuan: FastAPI backend untuk validator diskon, summary, payments, finance, dan principle.
# Caller: Next.js dashboard, halaman HTML legacy FastAPI, dan workflow internal operasional.
# Dependensi: pandas/openpyxl, auth helpers, validator_engine, payments, SumoPod/OpenAI-compatible API.
# Main Functions: `app`, endpoint validator/summary/payments/finance/principles.
# Side Effects: DB/file read-write runtime, HTTP call AI/SMTP, generate Excel/download artifacts.
#
# Tujuan: Backend FastAPI utama untuk validator, summary, payments/SPPD, finance, dan principle.
# Caller: Next.js dashboard, halaman legacy FastAPI, dan API browser internal AccAPI.
# Dependensi: pandas/openpyxl, payments.py, validator_engine.py, payments.json, file output, Accurate session dari UI.
# Main Functions: app routes, load/save payments DB, upload/restore payments, render SPPD, finance proof/mapping/update APIs.
# Side Effects: HTTP response, JSON/file I/O, DOCX/XLSX generation, audit/error log writes.


# =======================================================================================================
# Laporan Harian per SPV/SM — proses FIX LAP PENJ (Paste Acc only, retur sudah minus) -> agregat & split.
# Dipanggil Next.js app/api/laporan-harian/upload. Tidak kirim email (email = gate terpisah di Next.js).
# =======================================================================================================
LH_RUNTIME_DIR = os.getenv(
    "LH_RUNTIME_DIR",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runtime", "laporan-harian"),
)
