"""Tujuan: Draft Summary persisten, sumber privat, publikasi immutable, dan simulasi promo.
Caller: SummaryLibrary web; adaptor order membaca hanya versi published.
Dependensi: shared auth/RBAC, summary_store, summary_rules, summary_mistral.
Main Functions: list/get/save/publish/withdraw/source/simulate; versi terbit termasuk asal paket review memakai snapshot tervalidasi.
Side Effects: SQLite read/write dan respons PDF privat; tidak menulis faktur.
"""
import json
import re
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import ValidationError
from shared import get_current_user, user_has_permission, validate_csrf_request
from summary_store import connect, get_draft, identity
from summary_rules import validate_programs, calculate, compile_programs
from summary_mistral import FIELDS, status

# Bidang yang DISIMPAN pada satu baris draft. Bukan `FIELDS` begitu saja: kelayakan outlet
# (`outlet_mode`/`outlet_classes`) sudah dibaca pembaca surat dan sudah dipakai
# `build_programs`, tetapi tidak pernah ada di `FIELDS` — jadi penyaring kunci di `save`
# MEMBUANGNYA, dan surat "KHUSUS PESERTA LOYALTY" tersimpan sebagai berlaku untuk SEMUA outlet.
# Kegagalan itu gagal TERBUKA: tidak ada galat, hanya bonus yang jatuh ke toko yang bukan
# peserta. Diperiksa di produksi 2026-09-16 pada surat BP2609007664.
# `kemasan` sengaja DI SINI dan bukan di `FIELDS`: `FIELDS` juga skema JSON yang diwajibkan
# ke pembaca surat, dan kemasan bukan hasil membaca surat melainkan PILIHAN OPERATOR di layar
# — sama seperti kelompok. Menaruhnya di `FIELDS` akan mengubah kontrak ekstraksi semua
# principal demi satu dimensi yang tidak pernah diisi mesin.
BARIS_DRAFT = [*FIELDS, "kemasan", "outlet_mode", "outlet_classes", "id", "no", "source_page"]

router = APIRouter(prefix="/summary/library")


def require_user(request, edit=False):
    user = get_current_user(request)
    if not user:
        raise HTTPException(401, "Silakan login")
    if not user_has_permission(user, "summary", "edit" if edit else "view"):
        raise HTTPException(403, "Akses Summary tidak diizinkan")
    if edit and not validate_csrf_request(request, request.headers.get("X-CSRF-Token", "")):
        raise HTTPException(403, "Permintaan ditolak. Muat ulang halaman, lalu coba lagi.")
    return user


def resolve_kode_barangs(rows, content):
    """Turunkan `kode_barangs` dan kelompok KANONIK dari master, tiap kali draft disimpan.

    KENAPA DI SINI, BUKAN HANYA SAAT PARSE. `_apply_native_kelompok` sudah lama ada dan sudah
    benar, tetapi selama ini hanya dipanggil saat MEN-GENERATE PDF Summary. Akibatnya draft di
    grid memegang keluaran mentah LLM: `kode_barangs` kosong, dan `kelompok` berisi kalimat
    surat ("OVALE 2IN1 CLEANSER MIX VARIANT") yang bukan kelompok master mana pun.

    Yang membuatnya buntu bukan cuma tebakan yang meleset, melainkan bahwa MANUSIA TIDAK BISA
    MEMBETULKANNYA: `build_programs` mewajibkan `kode_barangs`, grid tidak punya pemilih SKU,
    dan membetulkan kelompok di layar tidak pernah memicu resolusi ulang. Jadi sekali AI salah
    membaca nama kelompok, draftnya mati dan tidak ada jalan kembali.

    Dengan resolusi di titik simpan, alurnya jadi yang memang dimaksudkan: AI mengusulkan,
    manusia membetulkan kelompok/varian/gramasi, sistem menurunkan kodenya dari master. Ini
    juga yang membuat draft akhirnya berbentuk sama dengan PDF Summary — keduanya kini lewat
    resolver yang sama, bukan dua jalan yang suatu hari berbeda.
    """
    items = ((content.get("master") or {}).get("items")) or []
    if not items:
        return rows
    from shared import _apply_native_kelompok
    hasil = _apply_native_kelompok(rows, items)
    # `_apply_native_kelompok` boleh MEMECAH satu baris jadi beberapa (satu per merek), dan
    # menitipkan `_matched_items_cache` yang tidak termasuk bidang draft. Nomornya disusun ulang
    # supaya pesan galat "Baris N" menunjuk baris yang benar-benar dilihat orang di layar.
    bersih = []
    for nomor, row in enumerate(hasil[:2000], 1):
        satu = {key: row.get(key, "") for key in BARIS_DRAFT if key != "no"}
        satu["no"] = str(nomor)
        bersih.append(satu)
    return bersih


def lepas_kode_lama(rows, tersimpan):
    """Baris yang kelompok/varian/gramasi/kemasannya diubah tidak boleh membawa kode barang lamanya.

    `resolve_kode_barangs` mendahulukan kode yang sudah ada, jadi varian yang dibetulkan di layar
    tetap terbit dengan barang yang lama. Kode yang ikut diganti orang (berkas baris) dibiarkan.
    """
    def pilihan(row):
        return [{" ".join(x.split()).upper() for x in re.split(r"[,&]", str(row.get(k) or "")) if x.strip()}
                for k in ("kelompok", "variant", "gramasi", "kemasan")]

    lama = {row["id"]: row for row in tersimpan or [] if row.get("id")}
    hasil = []
    for row in rows:
        asal = lama.get(row.get("id"))
        if asal and pilihan(row) != pilihan(asal) and str(row.get("kode_barangs") or "") == str(asal.get("kode_barangs") or ""):
            row = {**row, "kode_barangs": ""}
        hasil.append(row)
    return hasil


async def read_body(request):
    raw = await request.body()
    if len(raw) > 2 * 1024 * 1024:
        raise HTTPException(413, "Draf terlalu besar, paling besar 2 MB")
    try:
        body = json.loads(raw)
        if not isinstance(body, dict):
            raise ValueError()
        return body
    except (ValueError, TypeError):
        raise HTTPException(400, "Isian tidak terbaca. Muat ulang halaman, lalu coba lagi.") from None


def programs_for(draft):
    """Aturan selalu disusun ulang dari baris yang ditinjau; versi terbit memakai salinan beku."""
    content = draft["content"]
    codes = {str(item.get("kode_barang", "")).strip() for item in content["master"].get("items", [])}
    pages = content["extraction"]["page_count"]
    if draft["status"] != "draft" and content.get("programs"):
        return validate_programs(content["programs"], codes, pages)
    programs, issues = compile_programs(content.get("rows", []), content.get("period"), content["master"].get("items", []))
    if issues:
        raise ValueError("Perbaiki baris ini dulu supaya aturannya bisa disusun: " + "; ".join(issues[:8]))
    return validate_programs(programs, codes, pages)


def with_rules(draft):
    rules, issues = preview(draft)
    return {"ok": True, "draft": draft, "programs": rules, "issues": issues}


def preview(draft):
    """Pratinjau aturan untuk ditinjau manusia; kegagalan dilaporkan, bukan disembunyikan."""
    if draft['status']!='draft' and draft['content'].get('programs'):
        return [p.model_dump(mode='json') for p in programs_for(draft)],[]
    issues = compile_programs(draft["content"].get("rows", []), draft["content"].get("period"),
                              (draft["content"].get("master") or {}).get("items", []))[1]
    try:
        return [program.model_dump(mode="json") for program in programs_for(draft)], issues
    except (ValueError, KeyError, ValidationError) as error:
        return [], issues or [public_error(error)]


def public_error(error):
    if isinstance(error, ValidationError):
        return "; ".join(entry["msg"].removeprefix("Value error, ") if entry["type"] == "value_error"
                         else ".".join(map(str, entry["loc"])) + ": " + entry["msg"] for entry in error.errors()[:8])
    return str(error)


@router.get("/status")
def provider_status(request: Request):
    require_user(request)
    return {"ok": True, **status()}


@router.get("")
def list_drafts(request: Request):
    user = require_user(request)
    with connect() as db:
        rows = db.execute("SELECT id,title,revision,status,updated_at FROM summary_draft WHERE owner=? ORDER BY updated_at DESC,id DESC LIMIT 100", (identity(user),)).fetchall()
    return {"ok": True, "drafts": [dict(row) for row in rows]}


@router.get("/published")
def published(request: Request, after: str = "", after_id: str = ""):
    require_user(request)
    with connect() as db:
        rows = db.execute("SELECT id,title,revision,status,content,updated_at FROM summary_draft WHERE status IN ('published','withdrawn') AND (updated_at,id)>(?,?) ORDER BY updated_at,id LIMIT 50", (after, after_id)).fetchall()
    return {"ok": True, "programs": [{"id": r["id"], "title": r["title"], "revision": r["revision"], "status": r["status"], "updated_at": r["updated_at"],
             "rules": json.loads(r["content"])["programs"] if r["status"] == "published" else []} for r in rows],
            "next": {"after": rows[-1]["updated_at"], "after_id": rows[-1]["id"]} if rows else None}


def _norm(value):
    return " ".join(str(value or "").split()).upper()


def gabung_bulan(sumber, principal, awal, akhir):
    """SATU Summary per principal per bulan (keputusan pengguna 2 Okt 2026).

    `sumber` = daftar kumpulan baris, urut dari yang terbit paling dulu; baris editor yang
    belum terbit paling akhir. Yang diambil hanya baris principal itu yang periodenya menyentuh
    [awal, akhir] — surat Agustus–Desember ikut di September DAN Oktober. Satu surat tampil
    sekali: isinya dari sumber TERBARU yang memuatnya (terbit ulang menggantikan), posisinya di
    tempat surat itu PERTAMA muncul, sehingga surat susulan jatuh di bawah, bukan jadi PDF baru.
    """
    urutan, isi = [], {}
    for nomor, baris_sumber in enumerate(sumber):
        per_surat = {}
        for urut, row in enumerate(baris_sumber):
            if principal and _norm(row.get("principle")) != principal:
                continue
            mulai, selesai = str(row.get("periode_start") or "")[:10], str(row.get("periode_end") or "")[:10]
            if (mulai and mulai > akhir) or (selesai and selesai < awal):
                continue
            # Baris tanpa nomor surat tidak pernah dianggap kembar dengan baris lain.
            kunci = _norm(row.get("surat_program")) or f"#{nomor}-{urut}"
            per_surat.setdefault(kunci, []).append(row)
        for kunci, baris in per_surat.items():
            if kunci not in isi:
                urutan.append(kunci)
            isi[kunci] = baris
    return [row for kunci in urutan for row in isi[kunci]]


@router.post("/bulanan")
async def bulanan(request: Request):
    """Form Summary + Dataset SATU BULAN: publikasi principal itu ditambah baris editor di bawahnya."""
    import calendar
    from datetime import date

    from routers.summary import summary_manual_generate

    user = require_user(request, True)
    body = await read_body(request)
    bulan = str(body.get("bulan") or "")
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", bulan):
        raise HTTPException(422, "Pilih bulan Summary dulu")
    tahun, nomor_bulan = int(bulan[:4]), int(bulan[5:])
    awal = date(tahun, nomor_bulan, 1).isoformat()
    akhir = date(tahun, nomor_bulan, calendar.monthrange(tahun, nomor_bulan)[1]).isoformat()
    editor = body.get("rows") or []
    if not isinstance(editor, list) or any(not isinstance(row, dict) for row in editor):
        raise HTTPException(422, "Baris Summary tidak terbaca. Muat ulang halaman, lalu coba lagi.")
    principal = _norm(body.get("principal"))
    terbit = []
    if principal:
        with connect() as db:
            terbit = db.execute("SELECT content FROM summary_draft WHERE owner=? AND status='published' "
                                "ORDER BY updated_at,id", (identity(user),)).fetchall()
    rows = gabung_bulan([json.loads(r["content"]).get("rows") or [] for r in terbit] + [editor], principal, awal, akhir)
    if not rows:
        raise HTTPException(404, f"Belum ada baris {principal or 'principal ini'} yang berlaku pada {bulan}")
    hasil = summary_manual_generate(request, token=str(body.get("token") or ""), rows_json=json.dumps(rows))
    if not isinstance(hasil, dict):
        return hasil
    surat = list(dict.fromkeys(str(row.get("surat_program") or "") for row in rows))
    return {**hasil, "bulan": bulan, "baris": len(rows), "surat": [s for s in surat if s]}


@router.get("/{draft_id}")
def detail(request: Request, draft_id: str):
    user = require_user(request)
    draft = get_draft(draft_id, user)
    if not draft:
        raise HTTPException(404, "Draf tidak ditemukan")
    return with_rules(draft)


@router.get("/{draft_id}/source")
def source(request: Request, draft_id: str):
    user = require_user(request)
    with connect() as db:
        row = db.execute("SELECT source FROM summary_draft WHERE id=? AND owner=?", (draft_id, identity(user))).fetchone()
    if not row or not row[0]:
        raise HTTPException(404, "PDF sumber tidak ditemukan")
    return Response(bytes(row[0]), media_type="application/pdf", headers={"Cache-Control": "private, no-store", "Content-Disposition": 'attachment; filename="surat-program.pdf"', "X-Content-Type-Options": "nosniff"})


@router.put("/{draft_id}")
async def save(request: Request, draft_id: str):
    user = require_user(request, True)
    body = await read_body(request)
    draft = get_draft(draft_id, user)
    if not draft:
        raise HTTPException(404, "Draf tidak ditemukan")
    rows, title, period = body.get("rows"), body.get("title"), body.get("period") or ["", ""]
    if not isinstance(rows, list) or not 1 <= len(rows) <= 2000 or not isinstance(title, str) or not title.strip():
        raise HTTPException(400, "Draf harus punya judul dan 1 sampai 2.000 baris")
    if not isinstance(period, list) or len(period) != 2 or any(not isinstance(value, str) or len(value) > 10 for value in period):
        raise HTTPException(400, "Isi Periode draf mulai dan selesai, atau kosongkan keduanya")
    if any(not isinstance(row, dict) or any(not isinstance(row.get(field, ""), str) for field in FIELDS) for row in rows):
        raise HTTPException(400, "Ada baris yang tidak terbaca. Muat ulang halaman, lalu coba lagi.")
    content = draft["content"]
    simpan = [{key: row.get(key, "") for key in BARIS_DRAFT} for row in rows]
    content["rows"] = resolve_kode_barangs(lepas_kode_lama(simpan, content.get("rows")), content)
    content["period"] = period
    content.pop("programs", None)
    with connect() as db:
        changed = db.execute("UPDATE summary_draft SET title=?,content=?,revision=revision+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND owner=? AND status='draft' AND revision=?",
            (title[:160], json.dumps(content, allow_nan=False), draft_id, identity(user), body.get("revision"))).rowcount
        if not changed:
            raise HTTPException(409, "Draf ini sudah diubah atau diterbitkan dari tempat lain. Buka ulang drafnya, lalu simpan lagi")
    return with_rules(get_draft(draft_id, user))


@router.post("/{draft_id}/publish")
async def publish(request: Request, draft_id: str):
    user = require_user(request, True)
    body = await read_body(request)
    draft = get_draft(draft_id, user)
    if not draft:
        raise HTTPException(404, "Draf tidak ditemukan")
    if body.get("reviewed") is not True:
        raise HTTPException(400, "Bandingkan draf dengan PDF sumber dulu, lalu centang pernyataannya")
    # Aturan terbit dipakai memotong faktur. Surat yang mekanismenya BUKAN on faktur
    # (mis. "DISC ON PO", "ADDITIONAL DISCOUNT") tidak boleh masuk ke sana lewat pintu ini.
    if draft["content"].get("extraction", {}).get("on_faktur") is False:
        raise HTTPException(409, "Surat ini bukan program on faktur. Potongannya diklaim di luar faktur, jadi tidak bisa diterbitkan untuk order")
    try:
        programs = programs_for(draft)
    except (ValueError, KeyError) as error:
        raise HTTPException(400, public_error(error)) from None
    content = draft["content"]
    content["programs"] = [program.model_dump(mode="json") for program in programs]
    content["reviewed_by"] = identity(user)
    with connect() as db:
        changed = db.execute("UPDATE summary_draft SET content=?,status='published',revision=revision+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND owner=? AND status='draft' AND revision=?",
            (json.dumps(content), draft_id, identity(user), body.get("revision"))).rowcount
        if not changed:
            raise HTTPException(409, "Draf ini sudah diubah atau diterbitkan dari tempat lain. Buka ulang drafnya, lalu coba lagi")
    return with_rules(get_draft(draft_id, user))


@router.post("/{draft_id}/withdraw")
async def withdraw(request: Request, draft_id: str):
    user = require_user(request, True)
    body = await read_body(request)
    # Mencabut aturan terbit mengubah potongan faktur berikutnya; alasannya wajib tercatat bersama
    # pelaku dan waktunya, di content seperti `reviewed_by` saat terbit (owner 8 Okt 2026, S4a).
    alasan = body.get("alasan")
    alasan = alasan.strip() if isinstance(alasan, str) else ""
    if len(alasan) < 5:
        raise HTTPException(400, "Alasan cabut publikasi wajib diisi (minimal 5 karakter)")
    draft = get_draft(draft_id, user)
    if not draft:
        raise HTTPException(409, "Versi ini sudah berubah atau tidak ada lagi. Buka ulang drafnya, lalu coba lagi")
    content = draft["content"]
    content["withdrawn_reason"] = alasan[:500]
    content["withdrawn_by"] = identity(user)
    content["withdrawn_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    with connect() as db:
        changed = db.execute("UPDATE summary_draft SET content=?,status='withdrawn',revision=revision+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND owner=? AND status='published' AND revision=?",
            (json.dumps(content), draft_id, identity(user), body.get("revision"))).rowcount
        if not changed:
            raise HTTPException(409, "Versi ini sudah berubah atau tidak ada lagi. Buka ulang drafnya, lalu coba lagi")
    return with_rules(get_draft(draft_id, user))


@router.post("/{draft_id}/simulate")
async def simulate(request: Request, draft_id: str):
    user = require_user(request, True)
    body = await read_body(request)
    draft = get_draft(draft_id, user)
    if not draft:
        raise HTTPException(404, "Draf tidak ditemukan")
    try:
        return {"ok": True, "result": calculate(programs_for(draft), body["lines"], body["date"], body["channel"])}
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(400, public_error(error)) from None
