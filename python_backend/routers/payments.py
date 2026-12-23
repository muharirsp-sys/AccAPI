# routers/payments.py — Endpoint payments: /payments/* (data, upload, update, cart, submit, files, dll).
# Dipindahkan mekanis dari main.py tanpa perubahan logic; hanya @app.* diganti @router.*.
from fastapi import APIRouter
import asyncio
import copy
import hmac
import re

from shared import (
    Any,
    Dict,
    Optional,
    File,
    FileResponse,
    HTMLResponse,
    JSONResponse,
    List,
    MAX_EXCEL_UPLOAD_BYTES,
    ORJSONResponse,
    PAYMENTS_DB_PATH,
    PAYMENTS_FILES_DIR,
    RedirectResponse,
    Request,
    SPPD_TEMPLATE_PATH,
    Tuple,
    UploadFile,
    _PAYMENTS_DB_LOCK,
    DOCX_MIME,
    XLSX_MIME,
    _can_access_draft,
    _excel_download_response,
    _normalize_yyyy_mm_dd,
    append_audit_log,
    append_error_log,
    empty_payments_db_preserving_config,
    effective_post_status,
    find_best_match,
    find_lpb_duplicate_key,
    format_idr,
    get_current_user,
    get_sppd_settings,
    nomor_va_bentrok,
    nomor_va_bersih,
    has_submitted_duplicate_payment,
    io,
    is_admin_user,
    load_bank_map_with_normalized_keys,
    load_payments_db,
    looks_like_payments_backup,
    lpb_upload_template_rows,
    make_payment_record_id,
    next_sppd_number,
    sppd_no_period,
    normalize_lpb_no,
    normalize_pengajuan_type,
    os,
    DRY_RUN_INVALID,
    dry_run_flag,
    lpb_upload_error_message,
    parse_lpb_upload_collect,
    plan_lpb_upload,
    parse_number_id,
    parse_number_strict,
    payment_lock_entry,
    payment_lock_message,
    payment_lock_reason,
    payment_locked_field_changes,
    PAYMENT_LOCK_EXEMPT_FIELDS,
    pd,
    read_upload_file_limited,
    render_sppd_docx,
    resolve_payment_record_key,
    s,
    save_payments_db,
    server_time_to_wita,
    slugify,
    sppd_nama_berkas,
    user_has_permission,
    uuid,
    validate_csrf_request,
    wita_now,
    write_invoice_excel,
    StatusAccurateTidakPasti,
    baca_rincian_faktur,
    baca_status_faktur,
    buat_lpb_dari_accurate,
    lengkapi_dari_unggahan,
    calon_lpb_cbd,
    calon_nomor_pembayaran,
    kelompok_cbd,
    nilai_cbd,
    nomor_lpb_rekaman,
    terapkan_status_faktur,
)

router = APIRouter()


def _already_submitted(rec: Dict[str, Any]) -> bool:
    """Record sudah punya pengajuan aktif (bukan 'Ajukan Ulang') — satu aturan untuk create & submit."""
    return bool(s(rec.get("submission_id", ""))) and s(rec.get("status_pembayaran", "")).lower() != "ajukan ulang"


def _sppd_transfer_items(rows: List[Tuple[str, str, float, str]]) -> Tuple[List[Dict[str, Any]], str]:
    """Penerima transfer SPPD dari (principal, jenis pembayaran, nilai, nomor VA) — satu aturan untuk Ajukan dan Buat ulang Word.
    Ditolak: principal tanpa rekening / ambigu di master; TRF dengan nomor rekening kosong (surat bolong); principal bertanda
    "VA PER TRANSAKSI" di master (Forisa MT, owner 9 Des 2026) tanpa jenis VA + nomor VA per rekaman — nomor master tidak boleh
    menjadi tujuan. Nomor VA terisi = tujuan transfer baris itu (Bank & Atas Nama tetap dari master)."""
    bank_map, norm_keys = load_bank_map_with_normalized_keys()
    items: List[Dict[str, Any]] = []
    for principle, jenis, amount, va in rows:
        info, match_status = find_best_match(principle, bank_map, norm_keys)
        if not info or match_status == "ambiguous":
            return [], f"Data rekening untuk principle '{principle}' tidak ditemukan. Status: {match_status}"
        jenis_u = s(jenis).upper()
        if info.get("va_per_transaksi") and (jenis_u != "VA" or not s(va)):
            return [], (f"{principle} dibayar ke virtual account yang berbeda tiap transaksi: pilih jenis VA dan isi No. VA "
                        "setiap invoice. Nomor rekening master tidak dipakai sebagai tujuan.")
        if jenis_u == "TRF" and not s(info.get("rekening", "")):
            return [], (f"Nomor rekening {principle} kosong di master rekening; SPPD transfer (TRF) akan tercetak tanpa nomor "
                        "rekening. Lengkapi di Format SPPD › Data rekening, atau pilih DF/VA bila memang tanpa rekening.")
        items.append({"principle": info["principle"], "bank": info["bank"], "rekening": s(va) or info["rekening"],
                      "penerima": info["penerima"], "amount": float(amount or 0.0), "jenis_pembayaran": jenis_u,
                      **({"nomor_va": s(va)} if s(va) else {})})
    return items, ""


def _sppd_rows_for_groups(groups: Dict[str, List[Dict[str, Any]]], jenis_of: Dict[str, str], bayar_group: Dict[str, float],
                          bayar_rec: Dict[str, float], va_of: Dict[str, str]) -> Tuple[List[Tuple[str, str, float, str]], str]:
    """Baris SPPD: satu per kelompok principal||tipe, KECUALI jenis VA: satu per nomor VA. Invoice sekelompok ber-VA sama = satu
    tagihan, jadi satu transfer sebesar jumlahnya (owner 19 Des 2026; Forisa MT: satu VA per pembayaran, bukan per invoice).
    VA wajib per rekaman dan tidak boleh dipakai dua kelompok di satu surat."""
    rows: List[Tuple[str, str, float, str]] = []
    dipakai: Dict[str, str] = {}
    for gk, recs in groups.items():
        principle = s(recs[0].get("principle", ""))
        jenis = s(jenis_of.get(gk, "")).upper()
        if jenis != "VA":
            rows.append((principle, jenis, float(bayar_group.get(gk, 0.0) or 0.0), ""))
            continue
        kosong = [s(r.get("no_lpb", "")) or s(r.get("record_id", "")) for r in recs if not va_of.get(s(r.get("record_id", "")))]
        if kosong:
            return [], f"No. VA wajib diisi untuk setiap invoice {principle} (jenis VA): {', '.join(kosong[:5])}."
        per_va: Dict[str, float] = {}
        for r in recs:
            rid = s(r.get("record_id", ""))
            va = va_of[rid]
            if dipakai.setdefault(va, gk) != gk:
                return [], f"No. VA {va} dipakai {dipakai[va].split('||')[0]} dan {principle}; periksa salinannya."
            jumlah = float(bayar_rec.get(rid, 0.0) or 0.0)
            if jumlah <= 0:
                return [], f"Nilai invoice {s(r.get('no_lpb', '')) or rid} kosong; blok VA tanpa nominal tidak bisa dicetak."
            per_va[va] = round(per_va.get(va, 0.0) + jumlah, 2)
        rows.extend((principle, "VA", jumlah, va) for va, jumlah in per_va.items())
    return rows, ""

@router.get("/payments/data")
def payments_data(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    db = load_payments_db()
    rows = []
    for key in sorted(db.get("lpb", {}).keys()):
        r = db["lpb"][key]
        row = dict(r)
        row["record_id"] = key
        row["tipe_pengajuan"] = normalize_pengajuan_type(row.get("tipe_pengajuan", "LPB"))
        row["jenis_dokumen"] = s(row.get("jenis_dokumen", ""))
        row["nomor_dokumen"] = s(row.get("nomor_dokumen", ""))
        if not s(row.get("no_lpb", "")) and row["tipe_pengajuan"] == "LPB":
            row["no_lpb"] = s(key)
        row["nilai_win_display"] = format_idr(float(row.get("nilai_win", 0) or 0.0))
        row["tgl_invoice"] = s(row.get("tgl_invoice", "")) or s(row.get("tgl_inv", ""))
        row["jt_invoice"] = s(row.get("jt_invoice", "")) or s(row.get("tgl_jtempo_pcp", ""))
        row["tgl_pembayaran"] = s(row.get("tgl_pembayaran", "")) or s(row.get("tgl_jtempo_pembayaran", ""))
        row["actual_date"] = s(row.get("actual_date", ""))
        nilai_invoice_raw = row.get("nilai_invoice", row.get("nilai_principle", ""))
        try:
            nilai_invoice_num = parse_number_id(nilai_invoice_raw)
        except Exception:
            nilai_invoice_num = 0.0
        raw_str = s(nilai_invoice_raw)
        empty_invoice = raw_str in ["", "0", "0.0"] or abs(nilai_invoice_num) < 1e-9
        row["nilai_invoice"] = "" if empty_invoice else format_idr(nilai_invoice_num)
        if empty_invoice:
            gap_val = 0.0
            row["gap_nilai"] = 0.0
            row["gap_nilai_display"] = ""
        else:
            try:
                gap_val = float(row.get("gap_nilai", 0) or 0.0)
            except Exception:
                gap_val = 0.0
            if abs(gap_val) < 1e-9:
                try:
                    gap_val = float(row.get("nilai_win", 0) or 0.0) - float(nilai_invoice_num or 0.0)
                except Exception:
                    gap_val = 0.0
            row["gap_nilai"] = gap_val
            row["gap_nilai_display"] = format_idr(gap_val)
        row["status_pembayaran"] = row.get("status_pembayaran", "")
        # S6-0e: alasan kunci dari server (BL-05/BL-49; failed ambigu = unknown) — UI tidak menebak dari status.
        row["locked_reason"] = payment_lock_reason(r)
        rows.append(row)
    return ORJSONResponse({"ok": True, "data": rows, "status_accurate": db.get("lpb_status_accurate") or None,
                           "saran_dicek": {k: s(v.get("sidik", "")) for k, v in (db.get("saran_dicek") or {}).items() if isinstance(v, dict)}})

@router.get("/payments/export")
def payments_export(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not user_has_permission(user, "payments", "export"):  # S7-1c: lama ∧ baru (PK-2)
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.export"})

    db = load_payments_db()
    rows: List[Dict[str, Any]] = []
    for key in sorted(db.get("lpb", {}).keys()):
        r = db["lpb"][key]
        nilai_sistem = parse_number_id(r.get("nilai_win", 0))
        nilai_invoice = parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0)))
        potongan = parse_number_id(r.get("potongan", 0))
        if "nilai_pembayaran" in r:
            nilai_pembayaran = parse_number_id(r.get("nilai_pembayaran", 0))
        else:
            nilai_pembayaran = nilai_invoice
        if nilai_pembayaran < 0:
            nilai_pembayaran = 0.0
        if potongan < 0:
            potongan = 0.0
        gap_nilai = parse_number_id(r.get("gap_nilai", nilai_sistem - nilai_invoice))
        rows.append(
            {
                "Record ID": s(key),
                "Tipe Pengajuan": normalize_pengajuan_type(s(r.get("tipe_pengajuan", "LPB"))),
                "No LPB": s(r.get("no_lpb", key)),
                "Principle": s(r.get("principle", "")),
                "Tgl Setor": s(r.get("tgl_setor", "")),
                "Tgl Win": s(r.get("tgl_win", "")),
                "Tgl J.Tempo Win": s(r.get("tgl_jtempo_win", "")),
                "Nilai Sistem": nilai_sistem,
                "Tgl Terima Barang": s(r.get("tgl_terima_barang", "")),
                "Tgl Invoice": s(r.get("tgl_invoice", "")) or s(r.get("tgl_inv", "")),
                "No Invoice": s(r.get("invoice_no", "")) or s(r.get("nomor_dokumen", "")) or s(r.get("no_lpb", "")),
                "Nilai Invoice": nilai_invoice,
                "Potongan": potongan,
                "Nilai Pembayaran": nilai_pembayaran,
                "J.T Invoice": s(r.get("jt_invoice", "")) or s(r.get("tgl_jtempo_pcp", "")),
                "Gap Nilai": gap_nilai,
                "Actual Date": s(r.get("actual_date", "")),
                "Tgl Pembayaran": s(r.get("tgl_pembayaran", "")) or s(r.get("tgl_jtempo_pembayaran", "")),
                "Status Pembayaran": s(r.get("status_pembayaran", "")),
                "Metode Pembayaran": s(r.get("payment_method", "")),
                "Jenis Pembayaran": s(r.get("jenis_pembayaran", "")),
                "Tanggal Pengajuan Pembayaran": _normalize_yyyy_mm_dd(s(r.get("target_payment_date", ""))),
                "Jenis Dokumen": s(r.get("jenis_dokumen", "")),
                "Nomor Dokumen": s(r.get("nomor_dokumen", "")),
                "Keterangan": s(r.get("keterangan", "")),
                "Draft ID": s(r.get("draft_id", "")),
                "Submission ID": s(r.get("submission_id", "")),
                "SPPD No": s(r.get("sppd_no", "")),
                "No VA": s(r.get("nomor_va", "")),
                "Submitted At": s(r.get("submitted_at", "")),
                "Submitted By": s(r.get("submitted_by", "")),
                "Created At": s(r.get("created_at", "")),
                "Created By": s(r.get("created_by", "")),
            }
        )

    ts = pd.Timestamp.now().strftime("%Y%m%d_%H%M%S")
    filename = f"backup_payments_{ts}.xlsx"
    return _excel_download_response(rows, filename, "PAYMENTS")


@router.get("/payments/template")
def payments_template_download(request: Request):
    user = get_current_user(request)
    if not user:
        return RedirectResponse("/login")
    if not user_has_permission(user, "payments", "view"):
        return HTMLResponse("Forbidden", status_code=403)
    rows = lpb_upload_template_rows()
    return _excel_download_response(rows, "template_upload_lpb.xlsx", "LPB_TEMPLATE")

@router.post("/payments/upload")
async def payments_upload(request: Request, file: UploadFile = File(None)):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "edit"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not user_has_permission(user, "payments", "upload"):  # S7-1c: lama ∧ baru (PK-2)
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.upload"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    if file is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": "File belum diupload."})
    dry_run = dry_run_flag(request)
    if dry_run is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": DRY_RUN_INVALID})
    try:
        content = await read_upload_file_limited(
            file,
            max_bytes=MAX_EXCEL_UPLOAD_BYTES,
            allowed_exts=(".xlsx", ".xls"),
            label="File LPB",
        )
        preview_df = await asyncio.to_thread(pd.read_excel, io.BytesIO(content), nrows=1)
        preview_cols = {str(c).strip().upper(): c for c in preview_df.columns}
        if looks_like_payments_backup(preview_cols):
            # S6-0e butir 5: restore backup = endpoint sendiri (sppd.edit_settings + pratinjau), bukan efek samping unggah LPB.
            return JSONResponse(status_code=400, content={"ok": False, "error": "Berkas ini backup PAYMENTS, bukan berkas LPB — gunakan Restore backup di Format SPPD."})

        rows, number_errors, date_errors = await asyncio.to_thread(parse_lpb_upload_collect, content)
        invalid_message = lpb_upload_error_message(number_errors, date_errors)
        if not rows and not invalid_message:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Data LPB kosong."})
        now = pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S")
        async with _PAYMENTS_DB_LOCK:
            db = await asyncio.to_thread(load_payments_db)
            # S6-0e butir 4: pratinjau dan eksekusi memakai ringkasan yang SAMA; satu masalah = tidak ada yang ditulis.
            report = plan_lpb_upload(db, rows, number_errors + date_errors)
            error = (invalid_message
                     or (f"No. LPB {report['duplicates'][0]} sudah ada di sistem, gagal upload" if report["duplicates"] else "")
                     or (f"No. LPB {report['duplicates_in_file'][0]} ganda di berkas, gagal upload" if report["duplicates_in_file"] else ""))
            if dry_run:
                return JSONResponse({"ok": True, "dry_run": True, "can_apply": not error, **report, **({"error": error} if error else {})})
            if error:
                return JSONResponse(status_code=400, content={"ok": False, "error": error, **report})
            lengkapi = {normalize_lpb_no(n) for n in report["dilengkapi"]}
            for r in rows:
                key = normalize_lpb_no(r["no_lpb"])
                if key in lengkapi:
                    lengkapi_dari_unggahan(db["lpb"][key], r, now, user)
                    continue
                nilai_invoice = parse_number_id(r.get("nilai_invoice", 0))
                gap_nilai = parse_number_id(r.get("gap_nilai", 0))
                db["lpb"][key] = {
                    **r,
                    "record_id": key,
                    "tipe_pengajuan": "LPB",
                    "tgl_invoice": s(r.get("tgl_invoice", "")),
                    "jt_invoice": s(r.get("jt_invoice", "")),
                    "tgl_pembayaran": s(r.get("tgl_pembayaran", "")),
                    "actual_date": s(r.get("actual_date", "")),
                    "nilai_invoice": nilai_invoice if nilai_invoice > 0 else "",
                    "gap_nilai": gap_nilai,
                    "invoice_no": s(r.get("invoice_no", "")),
                    "status_pembayaran": "",
                    "payment_method": "",
                    "submitted_at": "",
                    "submitted_by": "",
                    "submission_id": "",
                    "draft_id": "",
                    "potongan": 0.0,
                    "nilai_pembayaran": 0.0,
                    "target_payment_date": "",
                    "jenis_dokumen": s(r.get("jenis_dokumen", "")),
                    "nomor_dokumen": s(r.get("nomor_dokumen", "")),
                    "keterangan": s(r.get("keterangan", "")),
                    "created_at": now,
                    "created_by": user,
                }
            await asyncio.to_thread(save_payments_db, db)
        baru = len(rows) - len(report["dilengkapi"])
        append_audit_log(user, "payments_upload", "lpb", {"added": baru, "dilengkapi": report["dilengkapi"][:200]})
        return JSONResponse({"ok": True, "dry_run": False, "added": baru, **report})
    except ValueError as e:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(e)})
    except Exception as e:
        append_error_log("payments_upload", e, {"user": user})
        return JSONResponse(status_code=500, content={"ok": False, "error": "Gagal memproses upload. Silakan coba lagi."})


@router.post("/payments/manual/add")
async def payments_manual_add(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "edit"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not user_has_permission(user, "payments", "create"):  # S7-1c: lama ∧ baru (PK-2)
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.create"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}

    tipe = normalize_pengajuan_type(payload.get("tipe_pengajuan", "CBD"))
    no_lpb = s(payload.get("no_lpb", ""))
    principle = s(payload.get("principle", ""))
    invoice_no = s(payload.get("invoice_no", ""))
    try:
        nilai_invoice = parse_number_strict(payload.get("nilai_invoice", 0), "Nilai Invoice")
    except ValueError as ne:  # AM-044: "abc" dulu tersimpan 0
        return JSONResponse(status_code=400, content={"ok": False, "error": str(ne)})
    jenis_dokumen = s(payload.get("jenis_dokumen", ""))
    nomor_dokumen = s(payload.get("nomor_dokumen", ""))

    if not principle:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Principle wajib diisi."})
    if nilai_invoice <= 0:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Nilai Invoice wajib > 0."})
    if tipe == "LPB" and not no_lpb:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Tipe LPB wajib isi No. LPB."})
    if tipe == "NON_LPB" and (not jenis_dokumen or not nomor_dokumen):
        return JSONResponse(status_code=400, content={"ok": False, "error": "NON_LPB wajib isi Jenis Dokumen dan Nomor Dokumen."})

    now = pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S")
    async with _PAYMENTS_DB_LOCK:
      db = await asyncio.to_thread(load_payments_db)
      if no_lpb and find_lpb_duplicate_key(db, no_lpb):
          return JSONResponse(status_code=400, content={"ok": False, "error": f"No. LPB {no_lpb} sudah ada di sistem."})
      if no_lpb:
          key = normalize_lpb_no(no_lpb)
          if key in db.get("lpb", {}):
              key = make_payment_record_id(tipe)
      else:
          key = make_payment_record_id(tipe)
      while key in db.get("lpb", {}):
          key = make_payment_record_id(tipe)
      db["lpb"][key] = {
        "record_id": key,
        "tipe_pengajuan": tipe,
        "no_lpb": no_lpb,
        "tgl_setor": "",
        "tgl_win": "",
        "tgl_jtempo_win": "",
        "principle": principle,
        "nilai_win": nilai_invoice,
        "tgl_terima_barang": "",
        "tgl_invoice": "",
        "jt_invoice": "",
        "tgl_pembayaran": "",
        "actual_date": "",
        "nilai_invoice": nilai_invoice,
        "gap_nilai": 0.0,
        "invoice_no": invoice_no,
        "status_pembayaran": "",
        "payment_method": "",
        "submitted_at": "",
        "submitted_by": "",
        "submission_id": "",
        "draft_id": "",
        "potongan": 0.0,
        "nilai_pembayaran": 0.0,
        "target_payment_date": "",
          "jenis_dokumen": jenis_dokumen,
          "nomor_dokumen": nomor_dokumen,
          "created_at": now,
          "created_by": user,
      }
      await asyncio.to_thread(save_payments_db, db)
    append_audit_log(user, "payments_manual_add", "lpb", {"record_id": key, "tipe_pengajuan": tipe})
    return JSONResponse({"ok": True, "record_id": key})

@router.post("/payments/update")
async def payments_update(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "update"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    items = payload.get("items", [])
    if not isinstance(items, list):
        return JSONResponse(status_code=400, content={"ok": False, "error": "Format data tidak valid."})
    updated = []
    skipped = []
    locked: List[Dict[str, Any]] = []
    async with _PAYMENTS_DB_LOCK:
        db = await asyncio.to_thread(load_payments_db)
        for item in items:
            if not isinstance(item, dict):
                skipped.append("")
                continue
            row_id = s(item.get("record_id", "")) or s(item.get("id", "")) or s(item.get("no_lpb", ""))
            key = resolve_payment_record_key(db, row_id)
            if not key or key not in db.get("lpb", {}):
                skipped.append(row_id)
                continue
            rec = db["lpb"][key]
            before = copy.deepcopy(rec)
            tipe = normalize_pengajuan_type(item.get("tipe_pengajuan", rec.get("tipe_pengajuan", "LPB")))
            no_lpb = s(item.get("no_lpb", rec.get("no_lpb", "")))
            jenis_dokumen = s(item.get("jenis_dokumen", rec.get("jenis_dokumen", "")))
            nomor_dokumen = s(item.get("nomor_dokumen", rec.get("nomor_dokumen", "")))

            if tipe == "LPB" and not no_lpb:
                return JSONResponse(status_code=400, content={"ok": False, "error": "Tipe LPB wajib isi No. LPB."})
            if tipe == "NON_LPB" and (not jenis_dokumen or not nomor_dokumen):
                return JSONResponse(status_code=400, content={"ok": False, "error": "NON_LPB wajib isi Jenis Dokumen dan Nomor Dokumen."})
            if no_lpb:
                dup_key = find_lpb_duplicate_key(db, no_lpb, exclude_key=key)
                if dup_key:
                    return JSONResponse(status_code=400, content={"ok": False, "error": f"No. LPB {no_lpb} sudah dipakai record lain."})

            changed = False
            rec["record_id"] = key
            if "tipe_pengajuan" in item:
                rec["tipe_pengajuan"] = tipe
                changed = True
            if "no_lpb" in item:
                rec["no_lpb"] = no_lpb
                changed = True
            if "jenis_dokumen" in item:
                rec["jenis_dokumen"] = jenis_dokumen
                changed = True
            if "nomor_dokumen" in item:
                rec["nomor_dokumen"] = nomor_dokumen
                changed = True
            if "tgl_invoice" in item:
                rec["tgl_invoice"] = s(item.get("tgl_invoice", ""))
                changed = True
            if "jt_invoice" in item:
                rec["jt_invoice"] = s(item.get("jt_invoice", ""))
                changed = True
            if "tgl_pembayaran" in item:
                rec["tgl_pembayaran"] = s(item.get("tgl_pembayaran", ""))
                changed = True
            if "tgl_setor" in item:
                # Tahap 2: konfirmasi "sudah disetor" (kosong = belum disetor -> tidak bisa diajukan).
                tgl_setor = s(item.get("tgl_setor", ""))
                if tgl_setor and not _tanggal_sah(tgl_setor):
                    return JSONResponse(status_code=400, content={"ok": False, "error": f"Tanggal setor {key} harus tanggal YYYY-MM-DD yang sah (2020 s.d. besok)."})
                rec["tgl_setor"] = tgl_setor
                changed = True
            if "tgl_terima_barang" in item:
                # Owner 14 Des 2026: kolom "Terima barang" di Rekaman; diisi admin (LPB dari Accurate tidak membawanya).
                tgl_terima = s(item.get("tgl_terima_barang", ""))
                if tgl_terima and not _tanggal_sah(tgl_terima):
                    return JSONResponse(status_code=400, content={"ok": False, "error": f"Tanggal terima barang {key} harus tanggal YYYY-MM-DD yang sah (2020 s.d. besok)."})
                rec["tgl_terima_barang"] = tgl_terima
                changed = True
            if "actual_date" in item:
                rec["actual_date"] = s(item.get("actual_date", ""))
                changed = True
            if "nilai_invoice" in item:
                try:
                    rec["nilai_invoice"] = parse_number_strict(item.get("nilai_invoice", 0), f"Nilai Invoice {key}")
                except ValueError as ne:  # AM-044; db salinan per request (AM-012) -> tidak ada yang tersimpan
                    return JSONResponse(status_code=400, content={"ok": False, "error": str(ne)})
                changed = True
            if "invoice_no" in item:
                rec["invoice_no"] = s(item.get("invoice_no", ""))
                changed = True
            if "principle" in item:
                rec["principle"] = s(item.get("principle", rec.get("principle", "")))
                changed = True
            if "ajukan" in item:
                rec["ajukan"] = bool(item.get("ajukan"))
                changed = True
            try:
                rec["gap_nilai"] = float(rec.get("nilai_win", 0) or 0.0) - float(rec.get("nilai_invoice", 0) or 0.0)
            except Exception:
                rec["gap_nilai"] = 0.0
            reason = payment_lock_reason(before)
            if reason:
                # BL-05: rekaman terkunci hanya boleh berubah di `ajukan`; nilai yang sama bukan perubahan.
                fields = payment_locked_field_changes(before, rec)
                if fields:
                    locked.append(payment_lock_entry(key, before, reason, fields=fields))
                    continue
                kept = {f: rec[f] for f in PAYMENT_LOCK_EXEMPT_FIELDS if f in rec}
                rec.clear()
                rec.update(before, **kept)
            if changed:
                updated.append(key)
        if locked:
            # Semua-atau-tidak (kontrak yang ada): satu rekaman terkunci = tidak ada yang disimpan.
            return JSONResponse(status_code=409, content={"ok": False, "error": payment_lock_message("Simpan", locked), "locked": locked})
        await asyncio.to_thread(save_payments_db, db)
    append_audit_log(user, "payments_update", "lpb", {"count": len(updated), "samples": updated[:10], "skipped": skipped[:10]})
    return JSONResponse({"ok": True, "updated": len(updated), "updated_ids": updated, "skipped": len(skipped)})

@router.post("/payments/delete")
async def payments_delete(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "delete"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    record_ids = payload.get("record_ids", payload.get("no_lpbs", []))
    if not isinstance(record_ids, list) or not record_ids:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Data belum dipilih."})

    # ponytail: to_thread menambah titik await, jadi read-modify-write ini
    # WAJIB dikunci — pola sama dengan route mutation lain di file ini.
    await _PAYMENTS_DB_LOCK.acquire()
    try:
        db = await asyncio.to_thread(load_payments_db)
        keys = [k for k in (resolve_payment_record_key(db, s(row_id)) for row_id in record_ids) if k in db.get("lpb", {})]
        # BL-05: rekaman Sudah Transfer/terposting tidak dihapus; satu saja = tidak ada yang dihapus.
        locked = [payment_lock_entry(k, db["lpb"][k], r) for k in dict.fromkeys(keys) if (r := payment_lock_reason(db["lpb"][k]))]
        if locked:
            return JSONResponse(status_code=409, content={"ok": False, "error": payment_lock_message("Hapus", locked), "locked": locked})
        deleted = 0
        for key in keys:
            if key in db["lpb"]:
                if s(db["lpb"][key].get("sumber", "")) == "accurate":
                    # Tahap 2: dihapus admin = tidak dibuat lagi oleh sinkron Accurate (unggah manual tetap bisa).
                    db.setdefault("lpb_diabaikan", {})[key] = {"at": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S"), "by": user}
                del db["lpb"][key]
                deleted += 1
        await asyncio.to_thread(save_payments_db, db)
    finally:
        _PAYMENTS_DB_LOCK.release()
    append_audit_log(user, "payments_delete", "lpb", {"count": deleted, "samples": [s(n) for n in record_ids][:10]})
    return JSONResponse({"ok": True, "deleted": deleted})

@router.post("/payments/clear")
async def payments_clear(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    # Review F2: key eksplisit dari izin efektif, bukan role admin (yang mengabaikan group).
    if not user_has_permission(user, "payments", "delete"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.delete untuk clear seluruh data payments."})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    if s(payload.get("confirm", "")) != "CLEAR PAYMENTS":
        return JSONResponse(status_code=400, content={"ok": False, "error": "Konfirmasi wajib tepat: CLEAR PAYMENTS"})
    if not PAYMENTS_DB_PATH:
        return JSONResponse(status_code=500, content={"ok": False, "error": "PAYMENTS_DB_PATH belum dikonfigurasi."})

    backup_name = ""
    try:
        async with _PAYMENTS_DB_LOCK:
            db = await asyncio.to_thread(load_payments_db)
            # BL-05: clear tidak boleh menghapus rekaman yang sudah ditransfer/terposting.
            locked = [payment_lock_entry(k, r, why) for k, r in db.get("lpb", {}).items() if (why := payment_lock_reason(r))]
            if locked:
                return JSONResponse(status_code=409, content={
                    "ok": False, "locked_count": len(locked), "locked": locked[:20],
                    "error": f"Clear ditolak: {len(locked)} rekaman sudah ditransfer/terposting dan terkunci. Tidak ada yang dihapus.",
                })
            before_counts = {
                "lpb": len(db.get("lpb", {}) or {}),
                "submissions": len(db.get("submissions", {}) or {}),
                "drafts": len(db.get("drafts", {}) or {}),
                "proofs": len(db.get("proofs", {}) or {}),
            }
            os.makedirs(os.path.dirname(PAYMENTS_DB_PATH), exist_ok=True)
            if os.path.exists(PAYMENTS_DB_PATH):
                ts = pd.Timestamp.now().strftime("%Y%m%d_%H%M%S")
                backup_path = f"{PAYMENTS_DB_PATH}.backup_before_clear_{ts}"
                import shutil
                await asyncio.to_thread(shutil.copy2, PAYMENTS_DB_PATH, backup_path)
                backup_name = os.path.basename(backup_path)
            await asyncio.to_thread(save_payments_db, empty_payments_db_preserving_config(db))
        append_audit_log(user, "payments_clear_all", "payments", {"backup": backup_name, "before": before_counts})
        return JSONResponse({
            "ok": True,
            "cleared": before_counts,
            "backup_file": backup_name,
            "preserved": ["finance_mappings", "sppd_settings", "sppd_seq"],
        })
    except Exception as e:
        append_error_log("payments_clear", e, {"user": user, "backup": backup_name})
        return JSONResponse(status_code=500, content={"ok": False, "error": "Gagal clear data payments."})

def _tanggal_sah(v: str) -> bool:
    """YYYY-MM-DD kalender sah, 2020-01-01 s.d. besok WITA (setor tidak mungkin di masa depan; salah ketik tahun ditolak)."""
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
        return False
    try:
        tgl = pd.Timestamp(v)
    except ValueError:
        return False
    return pd.Timestamp("2020-01-01") <= tgl <= (wita_now() + pd.Timedelta(days=1)).normalize()


# Tahap 3: jenis potongan -> akun diskon pelunasan Accurate (cermin lib/finance-ui.ts AKUN_POTONGAN).
JENIS_POTONGAN = {"klaim": "110507", "pembelian": "710005"}


def _baca_rinci_potongan(it: Dict[str, Any], potongan: float, nama: str) -> Dict[str, float]:
    """Rincian potongan LPB per jenis dari keranjang (owner 15 Des 2026: satu pengajuan boleh klaim + pembelian sekaligus).
    `potongan_rinci` {klaim, pembelian} harus berjumlah `potongan`; kiriman lama `jenis_potongan` = satu jenis untuk seluruhnya."""
    raw = it.get("potongan_rinci")
    if raw is None:
        jenis = s(it.get("jenis_potongan", "")).lower()
        raw = {jenis: potongan} if jenis else {}
    if not isinstance(raw, dict) or any(k not in JENIS_POTONGAN for k in raw):
        raise ValueError(f"Jenis potongan {nama} hanya klaim principal / potongan pembelian.")
    rinci = {k: parse_number_strict(raw.get(k, 0), f"Potongan {k} {nama}") for k in JENIS_POTONGAN}
    if any(v < 0 for v in rinci.values()):
        raise ValueError(f"Potongan tidak boleh minus untuk {nama}.")
    if abs(sum(rinci.values()) - potongan) > 0.005:
        raise ValueError(f"Jenis potongan {nama} wajib diisi (klaim principal / potongan pembelian) dan jumlahnya sama dengan potongan.")
    return {k: v for k, v in rinci.items() if v > 0}


def _bagi_rinci_potongan(rinci: Dict[str, float], potongan: List[float]) -> List[Dict[str, float]]:
    """Bagi rincian jenis ke tiap faktur sebanding potongannya (sen; faktur terakhir menerima sisa jenis itu). Jenis terakhir tiap
    faktur = potongan faktur itu − jenis lain, jadi jumlah per faktur selalu tepat sama dengan potongannya."""
    total = sum(potongan)
    jenis = list(rinci)
    sisa = dict(rinci)
    out: List[Dict[str, float]] = []
    for i, pot in enumerate(potongan):
        bagian: Dict[str, float] = {}
        belum = pot
        for k in jenis[:-1]:
            jatah = sisa[k] if i == len(potongan) - 1 else round(rinci[k] * pot / total, 2) if total > 0 else 0.0
            bagian[k] = max(0.0, min(jatah, belum))
            sisa[k] -= bagian[k]
            belum -= bagian[k]
        if jenis:
            bagian[jenis[-1]] = belum
        out.append({k: v for k, v in bagian.items() if v >= 0.005})
    return out


def _waktu_wita() -> str:
    return wita_now().strftime("%Y-%m-%d %H:%M:%S")


async def _cek_lunas_langsung(selected: List[Dict[str, Any]], aksi: str) -> Optional[JSONResponse]:
    """Owner 10 Des 2026: LPB yang sudah lunas di Accurate tidak bisa diajukan lagi. Diperiksa LANGSUNG ke Accurate (bukan hanya
    status sinkron terakhir) saat keranjang dibuat dan saat Ajukan. Tidak bisa dicek = tolak 503 (fail-closed). Lunas = statusnya
    dicatat (rekaman langsung terkunci di layar) lalu tolak 409 LUNAS_DI_ACCURATE. CBD/NON_LPB tidak punya faktur pembelian.
    Owner 16 Des 2026: LPB yang ditandai "CBD TGL …" di keterangan Accurate sudah dibayar di muka -> 409 LPB_BERTANDA_CBD; jalannya
    dihubungkan ke CBD-nya (/payments/cbd/hubungkan), bukan diajukan bayar."""
    nomor = sorted({nomor_lpb_rekaman(s(r.get("record_id", "")), r) for r in selected
                    if normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB")) == "LPB"})
    if not nomor:
        return None
    data: Dict[str, Any] = {"faktur": []}
    try:
        for i in range(0, len(nomor), 500):  # batas per panggilan /api/internal/faktur-pembelian
            data["faktur"] += (await asyncio.to_thread(baca_status_faktur, nomor=nomor[i:i + 500], timeout=60))["faktur"]
    except StatusAccurateTidakPasti as e:
        # 424, bukan 5xx: penolakan PASTI (tidak ada yang ditulis) — layar menampilkan alasannya, bukan "hasil belum pasti".
        return JSONResponse(status_code=424, content={"ok": False, "kode": "STATUS_ACCURATE_TIDAK_PASTI",
                                                      "error": f"{aksi} ditolak: status lunas di Accurate belum bisa dicek. {e} Tidak ada yang diubah."})
    lunas = sorted(s(f.get("number", "")) for f in data["faktur"] if isinstance(f, dict) and s(f.get("status", "")) == "lunas")
    if lunas:
        # Hanya yang lunas dicatat di sini (layar langsung mengunci rekamannya); "belum lunas" cukup diperbarui sinkron — pemeriksaan
        # yang lolos tidak menulis ledger.
        async with _PAYMENTS_DB_LOCK:
            db = await asyncio.to_thread(load_payments_db)
            terapkan_status_faktur(db, [f for f in data["faktur"] if s(f.get("status", "")) == "lunas"], _waktu_wita())
            await asyncio.to_thread(save_payments_db, db)
        contoh = ", ".join(lunas[:5]) + (f" dan {len(lunas) - 5} lainnya" if len(lunas) > 5 else "")
        return JSONResponse(status_code=409, content={"ok": False, "kode": "LUNAS_DI_ACCURATE", "lunas": lunas[:100],
                                                      "error": f"{aksi} ditolak: {len(lunas)} LPB sudah lunas di Accurate ({contoh}). LPB yang sudah lunas tidak bisa diajukan lagi."})
    cbd = sorted(f"{s(f.get('number', ''))} ({s(f.get('cbd', ''))})" for f in data["faktur"] if isinstance(f, dict) and s(f.get("cbd", "")))
    if cbd:
        return JSONResponse(status_code=409, content={"ok": False, "kode": "LPB_BERTANDA_CBD", "error": (
            f"{aksi} ditolak: {len(cbd)} LPB bertanda CBD di Accurate, jadi sudah dibayar di muka: {', '.join(cbd[:5])}"
            f"{f' dan {len(cbd) - 5} lainnya' if len(cbd) > 5 else ''}. Hubungkan ke CBD-nya, jangan diajukan bayar lagi.")})
    return None


def _boleh_hubungkan_cbd(user: str) -> bool:
    """Owner 16 Des 2026: Finance DAN admin pengelola SPPD boleh menghubungkan CBD ke LPB."""
    return user_has_permission(user, "finance", "update") or user_has_permission(user, "payments", "update")


def _baris_lpb_cbd(key: str, r: Dict[str, Any]) -> Dict[str, Any]:
    lunas = s(r.get("accurate_status", "")) == "lunas"
    return {"record_id": key, "no_lpb": s(r.get("no_lpb", "")) or key, "principle": s(r.get("principle", "")), "invoice_no": s(r.get("invoice_no", "")),
            "tanggal": s(r.get("tgl_win", "")), "nilai": float(r.get("accurate_total" if lunas else "accurate_sisa") or 0.0),
            "cbd": s(r.get("accurate_cbd", "")), "lunas": lunas}


@router.get("/payments/cbd/hubungan")
async def payments_cbd_hubungan(request: Request, submission_id: str = "", principle: str = ""):
    """Satu pengajuan CBD, LPB yang sudah terhubung, dan calon LPB-nya (baca saja). Nilai LPB = sinkron Accurate terakhir; posting
    tetap membaca sisa tagihan langsung dari Accurate."""
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not (user_has_permission(user, "payments", "view") or user_has_permission(user, "finance", "view")):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    db = await asyncio.to_thread(load_payments_db)
    grup = kelompok_cbd(db).get((s(submission_id), s(principle).upper()))
    if not grup:
        return JSONResponse(status_code=404, content={"ok": False, "error": "Pengajuan CBD tidak ditemukan atau sudah dikembalikan ke Pembayaran; muat ulang."})
    satu = grup["cbd"][0][1]
    dibayar, potongan = nilai_cbd(grup["cbd"])
    return JSONResponse({
        "ok": True,
        "cbd": {"submission_id": s(satu.get("submission_id", "")), "draft_id": s(satu.get("draft_id", "")), "principle": s(satu.get("principle", "")),
                "tanggal": s(satu.get("target_payment_date", "")), "transfer_date": s(satu.get("transfer_date", "")), "dibayar": dibayar, "potongan": potongan,
                "performa": [s(r.get("invoice_no", "")) or s(r.get("no_lpb", "")) for _, r in grup["cbd"]],
                "terkunci": _cbd_terkunci(grup["cbd"])},
        "terhubung": [_baris_lpb_cbd(k, r) for k, r in grup["lpb"]],
        "calon": [_baris_lpb_cbd(k, r) for k, r in calon_lpb_cbd(db, s(satu.get("principle", "")))],
    })


def _cbd_terkunci(cbd: List[Tuple[str, Dict[str, Any]]]) -> str:
    """Alasan hubungan CBD tidak bisa diubah: Purchase Payment-nya sudah / mungkin sudah ada di Accurate."""
    st = {effective_post_status(r) for _, r in cbd}
    return ("CBD ini sudah terposting di Accurate." if "posted" in st
            else "Posting CBD ini tidak pasti; Finance menyelesaikannya dulu." if "unknown" in st else "")


@router.post("/payments/cbd/hubungkan")
async def payments_cbd_hubungkan(request: Request):
    """Tetapkan LPB milik satu pengajuan CBD: {submission_id, principle, record_ids: daftar LENGKAP yang diinginkan, sebelum: daftar
    yang dilihat pengguna}. LPB terhubung terkunci (payment_lock_reason) dan dilunasi lewat posting CBD-nya; LPB yang dikeluarkan dari
    daftar terbuka lagi. Satu LPB hanya untuk satu CBD (LPB terhubung bukan calon). Tidak menulis ke Accurate."""
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not _boleh_hubungkan_cbd(user):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission finance.update atau payments.update"})
    if not validate_csrf_request(request, request.headers.get("X-CSRF-Token", "")):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = None
    payload = payload if isinstance(payload, dict) else {}
    mau, lihat = payload.get("record_ids"), payload.get("sebelum")
    if not isinstance(mau, list) or not isinstance(lihat, list) or len(mau) > 200:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Daftar LPB (≤ 200) tidak valid."})
    mau = list(dict.fromkeys(s(x) for x in mau if s(x)))
    # ponytail: posting yang SEDANG dikirim hanya diketahui server Next, bukan ledger ini. Mengubah hubungan pada detik itu tidak
    # menggandakan bayar: server posting membaca sisa tagihan Accurate sendiri sebelum tiap kiriman (periksaTerhadapSisa).
    async with _PAYMENTS_DB_LOCK:
        db = await asyncio.to_thread(load_payments_db)
        grup = kelompok_cbd(db).get((s(payload.get("submission_id", "")), s(payload.get("principle", "")).upper()))
        if not grup:
            return JSONResponse(status_code=404, content={"ok": False, "error": "Pengajuan CBD tidak ditemukan atau sudah dikembalikan ke Pembayaran; muat ulang."})
        kunci = _cbd_terkunci(grup["cbd"])
        if kunci:
            return JSONResponse(status_code=409, content={"ok": False, "error": f"{kunci} LPB-nya tidak bisa diubah."})
        kini = {k: r for k, r in grup["lpb"]}
        if set(kini) != {s(x) for x in lihat}:
            return JSONResponse(status_code=409, content={"ok": False, "error": "LPB terhubung sudah diubah orang lain sejak dibuka; muat ulang lalu periksa lagi. Tidak ada yang diubah."})
        satu = grup["cbd"][0][1]
        calon = dict(calon_lpb_cbd(db, s(satu.get("principle", ""))))
        bukan = [k for k in mau if k not in kini and k not in calon]
        if bukan:
            return JSONResponse(status_code=409, content={"ok": False, "error": (
                f"LPB {', '.join(bukan[:5])} tidak bisa dihubungkan: sudah lunas, sudah diajukan, sudah terhubung ke CBD lain, atau bukan milik principal ini. Tidak ada yang diubah.")})
        vendor = {s((kini.get(k) or calon[k]).get("accurate_vendor_no", "")) for k in mau}
        if len(vendor) > 1:
            return JSONResponse(status_code=400, content={"ok": False, "error": "LPB yang dipilih milik pemasok Accurate berbeda; satu CBD hanya untuk satu pemasok."})
        waktu = _waktu_wita()
        for k in mau:
            if k not in kini:
                calon[k].update(cbd_submission_id=s(satu.get("submission_id", "")), cbd_draft_id=s(satu.get("draft_id", "")),
                                cbd_principle=s(satu.get("principle", "")), cbd_by=user, cbd_at=waktu)
        for k, r in kini.items():
            if k not in mau:
                for f in ("cbd_submission_id", "cbd_draft_id", "cbd_principle", "cbd_by", "cbd_at"):
                    r.pop(f, None)
        await asyncio.to_thread(save_payments_db, db)
    append_audit_log(user, "payments_cbd_hubungkan", "submission", {"submission_id": s(satu.get("submission_id", "")), "principle": s(satu.get("principle", "")),
                                                                    "sebelum": sorted(kini), "sesudah": sorted(mau)})
    return JSONResponse({"ok": True, "terhubung": len(mau), "ditambah": len([k for k in mau if k not in kini]), "dilepas": len([k for k in kini if k not in mau])})


_LPB_SINKRON = asyncio.Lock()


@router.post("/payments/lpb/status-accurate")
async def payments_lpb_status_accurate(request: Request):
    """Segarkan status lunas SEMUA Faktur Pembelian Accurate ke rekaman LPB, lalu tutup rekaman yang sudah DIAJUKAN tetapi lunas di
    Accurate (Sudah Transfer, nomor pembayaran Accurate bila terbaca — dibaca ≤60 per jalan, sisanya menyusul). Dua pintu: penjadwal
    (header X-Cron-Secret, konstan-waktu) atau pengguna (payments.edit + CSRF). Satu jalan pada satu waktu."""
    if "x-cron-secret" in request.headers:
        secret = s(os.getenv("CRON_SECRET", ""))
        if not secret:
            return JSONResponse(status_code=503, content={"ok": False, "error": "CRON_SECRET belum dikonfigurasi di server"})
        if not hmac.compare_digest(s(request.headers.get("X-Cron-Secret", "")), secret):
            return JSONResponse(status_code=403, content={"ok": False, "error": "Secret penjadwal tidak cocok"})
        user = "penjadwal"
    else:
        user = get_current_user(request)
        if not user:
            return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
        if not user_has_permission(user, "payments", "edit"):
            return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.edit"})
        if not validate_csrf_request(request, request.headers.get("X-CSRF-Token", "")):
            return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    kode, isi = await jalankan_sinkron_lpb(user)
    return JSONResponse(status_code=kode, content=isi)


async def jalankan_sinkron_lpb(user: str) -> Tuple[int, Dict[str, Any]]:
    """Inti penyegaran (tombol, penjadwal VPS lewat X-Cron-Secret, penjadwal internal jadwal_sinkron_lpb): (status HTTP, isi jawaban)."""
    if _LPB_SINKRON.locked():
        return 409, {"ok": False, "error": "Penyegaran status Accurate sedang berjalan; tunggu sampai selesai."}
    async with _LPB_SINKRON:
        try:
            data = await asyncio.to_thread(baca_status_faktur, semua=True)
        except StatusAccurateTidakPasti as e:
            return 424, {"ok": False, "error": f"Status Accurate belum bisa disegarkan. {e} Tidak ada yang diubah."}
        async with _PAYMENTS_DB_LOCK:
            calon = calon_nomor_pembayaran(await asyncio.to_thread(load_payments_db), data["faktur"])
        pembayaran: Dict[str, Any] = {}
        catatan = ""
        if calon:
            try:
                pembayaran = (await asyncio.to_thread(baca_status_faktur, nomor=[], bayar_untuk=calon)).get("pembayaran", {})
            except StatusAccurateTidakPasti as e:
                # Penutupan tetap jalan (status lunas sudah pasti); nomor pembayaran menyusul pada penyegaran berikut.
                catatan = f"Nomor pembayaran Accurate belum terbaca ({e}); menyusul pada penyegaran berikut."
        waktu = _waktu_wita()
        async with _PAYMENTS_DB_LOCK:
            db = await asyncio.to_thread(load_payments_db)
            laporan = terapkan_status_faktur(db, data["faktur"], waktu, lengkap=True, pembayaran=pembayaran, tutup=True)
            # Tahap 2: Faktur Pembelian LPB/ belum lunas yang belum ada -> rekaman baru (menunggu konfirmasi disetor admin).
            dibuat = buat_lpb_dari_accurate(db, data["faktur"], waktu)
            ringkas = {k: laporan[k] for k in ("lunas", "belum_lunas", "draf", "tidak_ada", "nomor_terisi")}
            db["lpb_status_accurate"] = {"at": waktu, "by": user, "faktur": len(data["faktur"]), "ditutup": len(laporan["ditutup"]),
                                         "dibuat": len(dibuat), **ringkas}
            await asyncio.to_thread(save_payments_db, db)
    append_audit_log(user, "payments_lpb_status_accurate", "lpb", {"faktur": len(data["faktur"]), "ditutup": laporan["ditutup"][:200],
                                                                  "dibuat": dibuat[:300], **ringkas})
    return 200, {"ok": True, "at": waktu, "faktur": len(data["faktur"]), "ditutup": len(laporan["ditutup"]), "dibuat": len(dibuat),
                 "contoh_ditutup": laporan["ditutup"][:10], "contoh_dibuat": dibuat[:10], "catatan": catatan, **ringkas}


def slot_sinkron_berikut(kini: pd.Timestamp) -> pd.Timestamp:
    """Jadwal penyegaran otomatis (owner 10 Des 2026): tiap :00 dan :30 WITA, 07:00–21:00. `kini` = waktu WITA naif."""
    t = (kini + pd.Timedelta(minutes=30)).floor("30min")
    if t.hour < 7:
        return t.normalize() + pd.Timedelta(hours=7)
    if t.hour > 21 or (t.hour == 21 and t.minute > 0):
        return t.normalize() + pd.Timedelta(days=1, hours=7)
    return t


async def jadwal_sinkron_lpb() -> None:
    """Penjadwal internal (satu proses uvicorn di produksi -> satu putaran): menunggu slot berikut lalu menyegarkan. Galat dicatat, putaran
    berikut tetap jalan. Mati bila env LPB_SINKRON_OTOMATIS = "0". ponytail: bila backend dijalankan > 1 worker, pindahkan ke cron VPS
    (/api/cron/sync-lpb-accurate) — _LPB_SINKRON hanya mengunci satu proses."""
    if s(os.getenv("LPB_SINKRON_OTOMATIS", "1")) == "0":
        return
    slot: Optional[pd.Timestamp] = None
    while True:
        kini = wita_now()
        # Slot yang sudah dijalankan diingat: bangun beberapa milidetik lebih awal tidak menjalankan slot yang sama dua kali.
        target = slot_sinkron_berikut(kini if slot is None or kini > slot else slot)
        await asyncio.sleep(max(1.0, (target - kini).total_seconds()))
        slot = target
        try:
            kode, isi = await jalankan_sinkron_lpb("penjadwal")
            if kode not in (200, 409):  # 409 = penyegaran lain (tombol / cron VPS) sedang berjalan: bukan galat
                append_error_log("jadwal_sinkron_lpb", RuntimeError(s(isi.get("error", ""))), {"status": kode})
        except Exception as e:  # putaran berikut tetap jalan
            append_error_log("jadwal_sinkron_lpb", e, {})


@router.post("/payments/saran/dicek")
async def payments_saran_dicek(request: Request):
    """Pendamping Rekaman (owner 10 Des 2026): peringatan yang sudah dicek admin (mis. invoice kembar yang ternyata bukan ganda) disimpan
    dengan sidik datanya; tidak tampil lagi sampai datanya berubah (sidik beda). {kunci, sidik, catatan?} atau {kunci, batal: true}."""
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "update"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.update"})
    if not validate_csrf_request(request, request.headers.get("X-CSRF-Token", "")):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    kunci = s((payload or {}).get("kunci", ""))
    sidik = s((payload or {}).get("sidik", ""))
    catatan = s((payload or {}).get("catatan", ""))[:300]
    batal = (payload or {}).get("batal") is True
    if not kunci or len(kunci) > 300 or (not batal and (not sidik or len(sidik) > 4000)):
        return JSONResponse(status_code=400, content={"ok": False, "error": "kunci (≤ 300) dan sidik (≤ 4000) wajib diisi."})
    if not (kunci.startswith("kembar:") or kunci == "tidak-ada"):  # hanya peringatan yang memang boleh ditandai (lib/payments-supervisor)
        return JSONResponse(status_code=400, content={"ok": False, "error": "Peringatan ini tidak bisa ditandai sudah dicek."})
    async with _PAYMENTS_DB_LOCK:
        db = await asyncio.to_thread(load_payments_db)
        dicek = db.setdefault("saran_dicek", {})
        if batal:
            dicek.pop(kunci, None)
        else:
            dicek[kunci] = {"sidik": sidik, "by": user, "at": _waktu_wita(), "catatan": catatan}
        await asyncio.to_thread(save_payments_db, db)
    append_audit_log(user, "payments_saran_dicek", "saran", {"kunci": kunci, "batal": batal, "catatan": catatan})
    return JSONResponse({"ok": True})


@router.get("/payments/lpb/rincian-accurate")
async def payments_lpb_rincian_accurate(request: Request, record_id: str = ""):
    """Rincian Faktur Pembelian Accurate untuk satu rekaman LPB (barang, jumlah, harga, diskon, gudang) — baca saja, langsung dari
    Accurate setiap dibuka (tidak disimpan)."""
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    db = await asyncio.to_thread(load_payments_db)
    key = resolve_payment_record_key(db, s(record_id))
    rec = db.get("lpb", {}).get(key) if key else None
    if not isinstance(rec, dict):
        return JSONResponse(status_code=404, content={"ok": False, "error": "Rekaman tidak ditemukan."})
    if normalize_pengajuan_type(rec.get("tipe_pengajuan", "LPB")) != "LPB":
        return JSONResponse(status_code=400, content={"ok": False, "error": "Hanya LPB yang punya Faktur Pembelian di Accurate."})
    try:
        data = await asyncio.to_thread(baca_rincian_faktur, nomor_lpb_rekaman(key, rec))
    except StatusAccurateTidakPasti as e:
        return JSONResponse(status_code=424, content={"ok": False, "error": f"Rincian dari Accurate belum bisa dibaca. {e}"})
    return JSONResponse({"ok": True, "rincian": data.get("rincian")})


@router.post("/payments/cart/create")
async def payments_cart_create(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "edit"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not user_has_permission(user, "payments", "create"):  # S7-1c: lama ∧ baru (PK-2)
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.create"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    method = s(payload.get("method", ""))
    record_ids = payload.get("record_ids", payload.get("no_lpbs", []))
    target_payment_date = _normalize_yyyy_mm_dd(s(payload.get("target_payment_date", "")))
    if not target_payment_date:
        # S6-0e butir 7: "besok" menurut WITA, bukan jam server (produksi UTC: 00:00-07:59 WITA dulu = "hari ini").
        target_payment_date = (wita_now() + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
    if method not in ["NON_PANIN", "BANK_PANIN"]:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Metode pembayaran tidak valid."})
    if not isinstance(record_ids, list) or not record_ids:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Data belum dipilih."})

    async with _PAYMENTS_DB_LOCK:
      db = await asyncio.to_thread(load_payments_db)
      selected = []
      for row_id in record_ids:
          key = resolve_payment_record_key(db, s(row_id))
          rec = db.get("lpb", {}).get(key)
          if rec:
              selected.append({**rec, "record_id": key})
      if not selected:
          return JSONResponse(status_code=400, content={"ok": False, "error": "Data pengajuan tidak ditemukan."})

    tolak = await _cek_lunas_langsung(selected, "Buat keranjang")
    if tolak:
        return tolak

    for rec in selected:
        tipe = normalize_pengajuan_type(rec.get("tipe_pengajuan", "LPB"))
        no_lpb = s(rec.get("no_lpb", ""))
        principle = s(rec.get("principle", ""))
        tgl_invoice = s(rec.get("tgl_invoice", "")) or s(rec.get("tgl_inv", ""))
        jt_invoice = s(rec.get("jt_invoice", "")) or s(rec.get("tgl_jtempo_pcp", ""))
        invoice_no = s(rec.get("invoice_no", ""))
        jenis_dokumen = s(rec.get("jenis_dokumen", ""))
        nomor_dokumen = s(rec.get("nomor_dokumen", ""))
        nilai_invoice = parse_number_id(rec.get("nilai_invoice", rec.get("nilai_principle", 0)))
        if not principle:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Principle wajib diisi sebelum diajukan."})
        if tipe == "LPB" and not no_lpb:
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Tipe LPB wajib isi No. LPB (record {rec.get('record_id','')})."})
        if tipe == "LPB" and not s(rec.get("tgl_setor", "")):
            return JSONResponse(status_code=400, content={"ok": False, "error": f"LPB {no_lpb} belum dikonfirmasi disetor; isi Tanggal setor dulu."})
        if tipe == "LPB" and (not tgl_invoice or not jt_invoice):
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Lengkapi tanggal invoice & jatuh tempo invoice untuk LPB {no_lpb or rec.get('record_id','')}."})
        if tipe == "LPB" and not invoice_no:
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Nomor Invoice kosong untuk LPB {no_lpb or rec.get('record_id','')}."})
        if tipe == "CBD" and (not invoice_no and not no_lpb):
            return JSONResponse(status_code=400, content={"ok": False, "error": f"CBD wajib isi No. Invoice atau No. LPB manual untuk principle {principle}."})
        if tipe == "NON_LPB" and (not jenis_dokumen or not nomor_dokumen):
            return JSONResponse(status_code=400, content={"ok": False, "error": f"NON_LPB wajib isi Jenis Dokumen dan Nomor Dokumen untuk principle {principle}."})
        if float(nilai_invoice or 0) <= 0:
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Nilai Invoice kosong untuk principle {principle}."})
        if tipe == "LPB" and has_submitted_duplicate_payment(db, s(rec.get("record_id", "")), rec):
            return JSONResponse(status_code=400, content={"ok": False, "error": f"LPB untuk principle {principle} terindikasi sudah pernah diajukan (kemungkinan case CBD). Cek data finance terlebih dulu."})
        if _already_submitted(rec):
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Record {no_lpb or rec.get('record_id','')} sudah pernah diajukan ke finance."})
        lock = payment_lock_reason(rec)
        if lock:
            # BL-49/BL-05 (S6-0e): "Ajukan Ulang" lama pada rekaman terposting tidak boleh menjadi pengajuan kedua.
            return JSONResponse(status_code=409, content={"ok": False, "error": f"Record {no_lpb or rec.get('record_id','')} {lock}; tidak bisa diajukan ulang."})

    order_keys: List[str] = []
    groups: Dict[str, List[Dict[str, Any]]] = {}
    group_meta: Dict[str, Dict[str, str]] = {}
    for rec in selected:
        pr = s(rec.get("principle", ""))
        tipe = normalize_pengajuan_type(rec.get("tipe_pengajuan", "LPB"))
        gk = f"{pr}||{tipe}"
        if gk not in groups:
            groups[gk] = []
            group_meta[gk] = {"principle": pr, "tipe_pengajuan": tipe}
            order_keys.append(gk)
        groups[gk].append(rec)

    items = []
    idx = 1
    for gk in order_keys:
        recs = groups[gk]
        meta = group_meta[gk]
        inv_list = [s(r.get("invoice_no", "")) for r in recs if s(r.get("invoice_no", ""))]
        ref_docs = [s(r.get("nomor_dokumen", "")) for r in recs if s(r.get("nomor_dokumen", ""))]
        lpb_refs = [s(r.get("no_lpb", "")) for r in recs if s(r.get("no_lpb", ""))]
        total = sum(parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0))) for r in recs)
        refs = inv_list if inv_list else (ref_docs if ref_docs else lpb_refs)
        ref_concat = ", ".join(refs)
        items.append({
            "no": idx,
            "group_key": gk,
            "principle": meta["principle"],
            "tipe_pengajuan": meta["tipe_pengajuan"],
            "total": total,
            "invoice_list": inv_list,
            "invoice_concat": ref_concat,
            "potongan": 0.0,
            "nilai_pembayaran": total,
            "jenis_pembayaran": "",
            "keterangan": "",
        })
        idx += 1

    draft_id = str(uuid.uuid4())[:8]
    now = pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S")
    async with _PAYMENTS_DB_LOCK:
        db2 = await asyncio.to_thread(load_payments_db)
        db2["drafts"][draft_id] = {
            "id": draft_id,
            "created_at": now,
            "created_by": user,
            "method": method,
            "target_payment_date": target_payment_date,
            "record_ids": [s(r.get("record_id", "")) for r in selected],
            "items": items,
        }
        await asyncio.to_thread(save_payments_db, db2)
    append_audit_log(user, "payments_cart_create", "draft", {"draft_id": draft_id, "count": len(selected), "types": sorted({normalize_pengajuan_type(x.get("tipe_pengajuan", "")) for x in selected})})
    return JSONResponse({"ok": True, "draft_id": draft_id})


@router.get("/payments/cart-info")
def payments_cart_data(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    draft_id = s(request.query_params.get("draft", ""))
    db = load_payments_db()
    drafts = db.get("drafts", {})
    draft = drafts.get(draft_id) or drafts.get(draft_id.lower()) or drafts.get(draft_id.upper())
    if not draft or not _can_access_draft(user, draft):
        # S6-0e butir 7: pesan generik untuk SEMUA (dulu admin menerima PATH payments.json + id draf orang lain);
        # detail diagnosis hanya di log server.
        print(f"[payments/cart-info] draft tidak ditemukan/ditolak: draft={draft_id!r} user={user!r} "
              f"ada={bool(draft)} jumlah_draft={len(drafts)}", flush=True)
        return JSONResponse(status_code=404, content={"ok": False, "error": "Draft tidak ditemukan."})
    # Selisih WIN per kelompok (nilai WIN − nilai invoice, hanya rekaman yang punya WIN) dari rekaman TERKINI: pendamping keranjang
    # memperingatkan potongan 0 padahal WIN lebih kecil (retur/potongan principal). Baca saja.
    gap_by_group: Dict[str, float] = {}
    # Rekaman per kelompok (urutan draf): keranjang mengisi No. VA per invoice untuk jenis VA.
    rekaman_by_group: Dict[str, List[Dict[str, Any]]] = {}
    for row_id in draft.get("record_ids", draft.get("lpb", [])) or []:
        key = resolve_payment_record_key(db, s(row_id))
        rec = db.get("lpb", {}).get(key) or {}
        if not rec:
            continue
        gk = f"{s(rec.get('principle', ''))}||{normalize_pengajuan_type(rec.get('tipe_pengajuan', 'LPB'))}"
        win = parse_number_id(rec.get("nilai_win", 0))
        inv = parse_number_id(rec.get("nilai_invoice", rec.get("nilai_principle", 0)))
        if win > 0 and inv > 0:
            gap_by_group[gk] = gap_by_group.get(gk, 0.0) + (win - inv)
        rekaman_by_group.setdefault(gk, []).append({
            "record_id": key, "no_lpb": s(rec.get("no_lpb", "")), "invoice_no": s(rec.get("invoice_no", "")) or s(rec.get("nomor_dokumen", "")),
            "nilai_invoice": inv, "nomor_va": s(rec.get("nomor_va", "")),
        })
    items = []
    for it in draft.get("items", []):
        total = float(it.get("total", 0) or 0.0)
        potongan = parse_number_id(it.get("potongan", 0))
        if potongan < 0:
            potongan = 0.0
        if potongan > total:
            potongan = total
        nilai_pembayaran = parse_number_id(it.get("nilai_pembayaran", total - potongan))
        expected_pay = max(total - potongan, 0.0)
        if abs(nilai_pembayaran - expected_pay) > 0.5:
            nilai_pembayaran = expected_pay
        items.append({
            "no": it.get("no", ""),
            "group_key": s(it.get("group_key", "")),
            "principle": it.get("principle", ""),
            "tipe_pengajuan": normalize_pengajuan_type(it.get("tipe_pengajuan", "LPB")),
            "total": total,
            "total_display": format_idr(total),
            "invoice_concat": it.get("invoice_concat", ""),
            "potongan": potongan,
            "potongan_display": format_idr(potongan),
            "nilai_pembayaran": nilai_pembayaran,
            "nilai_pembayaran_display": format_idr(nilai_pembayaran),
            "jenis_pembayaran": it.get("jenis_pembayaran", ""),
            "keterangan": it.get("keterangan", ""),
            "gap_nilai": gap_by_group.get(s(it.get("group_key", "")), 0.0),
            "rekaman": rekaman_by_group.get(s(it.get("group_key", "")), []),
        })
    method = s(draft.get("method", ""))
    method_label = "Bank Panin" if method == "BANK_PANIN" else ("Non Panin" if method == "NON_PANIN" else "")
    target_payment_date = _normalize_yyyy_mm_dd(s(draft.get("target_payment_date", "")))
    if not target_payment_date:
        target_payment_date = (wita_now() + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
    return JSONResponse({
        "ok": True,
        "items": items,
        "method": method,
        "method_label": method_label,
        "target_payment_date": target_payment_date,
    })

@router.post("/payments/cart/submit")
async def payments_cart_submit(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "edit"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not user_has_permission(user, "payments", "submit"):  # S7-1c: lama ∧ baru (PK-2)
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.submit"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    draft_id = s(payload.get("draft_id", ""))
    items = payload.get("items", [])
    target_payment_date = _normalize_yyyy_mm_dd(s(payload.get("target_payment_date", "")))
    if s(payload.get("target_payment_date", "")) and not target_payment_date:  # dulu diam-diam memakai tanggal draf
        return JSONResponse(status_code=400, content={"ok": False, "error": "Tanggal bayar tidak terbaca; pilih ulang tanggalnya."})
    if not draft_id:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Draft tidak valid."})
    if not isinstance(items, list):
        return JSONResponse(status_code=400, content={"ok": False, "error": "Format data tidak valid."})

    # Validasi item_input_map bisa dilakukan sebelum lock (pure CPU, tidak baca DB)
    item_input_map: Dict[str, Dict[str, Any]] = {}
    for it in items:
        group_key = s(it.get("group_key", ""))
        pr = s(it.get("principle", ""))
        jenis = s(it.get("jenis_pembayaran", "")).upper()
        ket = s(it.get("keterangan", ""))
        try:
            potongan = parse_number_strict(it.get("potongan", 0), f"Potongan {pr or group_key}")
        except ValueError as ne:  # AM-044: "abc" dulu menjadi potongan 0
            return JSONResponse(status_code=400, content={"ok": False, "error": str(ne)})
        if not group_key and pr:
            tipe = normalize_pengajuan_type(it.get("tipe_pengajuan", "LPB"))
            group_key = f"{pr}||{tipe}"
        if not group_key:
            continue
        if jenis not in ["TRF", "DF", "VA"]:
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Jenis pembayaran wajib diisi untuk {pr or group_key}."})
        if potongan < 0:
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Potongan tidak boleh minus untuk {pr or group_key}."})
        # Tahap 3 (owner 10 Des 2026): potongan LPB menjadi diskon pelunasan Accurate berakun — jenisnya wajib diisi saat diajukan.
        potongan_rinci: Dict[str, float] = {}
        if potongan > 0 and group_key.endswith("||LPB") and jenis != "VA":  # VA: potongan ditolak sendiri
            try:
                potongan_rinci = _baca_rinci_potongan(it, potongan, pr or group_key)
            except ValueError as ne:
                return JSONResponse(status_code=400, content={"ok": False, "error": str(ne)})
        item_input_map[group_key] = {"jenis_pembayaran": jenis, "keterangan": ket, "potongan": potongan, "potongan_rinci": potongan_rinci}
    # No. VA per rekaman (jenis VA): diisi di keranjang, disimpan ke rekaman saat diajukan.
    va_input: Dict[str, str] = {}
    raw_va = payload.get("nomor_va", {})
    if not isinstance(raw_va, dict):
        return JSONResponse(status_code=400, content={"ok": False, "error": "Format No. VA tidak valid."})
    for rid, val in raw_va.items():
        try:
            va = nomor_va_bersih(s(val))
        except ValueError as ve:
            return JSONResponse(status_code=400, content={"ok": False, "error": str(ve)})
        if va:
            va_input[s(rid)] = va

    # Lock mulai dari sini — semua read-modify-write dilindungi satu lock
    async with _PAYMENTS_DB_LOCK:
        db = await asyncio.to_thread(load_payments_db)
        draft = db.get("drafts", {}).get(draft_id)
        if not draft or not _can_access_draft(user, draft):
            return JSONResponse(status_code=404, content={"ok": False, "error": "Draft tidak ditemukan."})
        method = s(draft.get("method", ""))
        if method not in ["NON_PANIN", "BANK_PANIN"]:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Metode pembayaran tidak valid."})
        if method == "BANK_PANIN" and not user_has_permission(user, "sppd", "generate"):  # S7-1c: SPPD dirender = payments.edit ∧ sppd.generate
            return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission sppd.generate"})
        if not target_payment_date:
            target_payment_date = _normalize_yyyy_mm_dd(s(draft.get("target_payment_date", "")))
        if not target_payment_date:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Tanggal pengajuan pembayaran wajib diisi."})
        # Tanggal bayar = tanggal surat + bulan nomor SPPD: salah ketik tahun (2062) akan memindahkan urutan nomor ke bulan itu.
        if method == "BANK_PANIN" and abs((pd.Timestamp(target_payment_date) - wita_now().normalize()).days) > 60:
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Tanggal bayar {pd.Timestamp(target_payment_date).strftime('%d/%m/%Y')} lebih dari 60 hari dari hari ini; periksa bulan dan tahunnya. Nomor SPPD belum terpakai."})

        selected = []
        selected_ids = draft.get("record_ids", draft.get("lpb", []))
        for row_id in selected_ids:
            key = resolve_payment_record_key(db, s(row_id))
            rec = db.get("lpb", {}).get(key)
            if rec:
                selected.append({**rec, "record_id": key})
        if not selected:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Data pengajuan tidak ditemukan."})
        # AM-013: draft tidak me-reserve record; draft lain bisa sudah mengajukan record yang sama.
        taken = [s(r.get("no_lpb", "")) or r["record_id"] for r in selected if _already_submitted(r)]
        if taken:
            return JSONResponse(status_code=409, content={"ok": False, "error": f"Sudah diajukan lewat pengajuan lain: {', '.join(taken)}. Buat draft baru."})

    # Owner 10 Des 2026: dicek LAGI langsung ke Accurate saat Ajukan (bisa saja dilunasi di Accurate sejak keranjang dibuat). Sebelum
    # nomor SPPD diambil dan sebelum berkas apa pun dibuat.
    belum_setor = [s(r.get("no_lpb", "")) or s(r.get("record_id", "")) for r in selected
                   if normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB")) == "LPB" and not s(r.get("tgl_setor", ""))]
    if belum_setor:
        return JSONResponse(status_code=400, content={"ok": False, "error": f"Ajukan ditolak: LPB belum dikonfirmasi disetor: {', '.join(belum_setor[:10])}."})

    tolak = await _cek_lunas_langsung(selected, "Ajukan")
    if tolak:
        return tolak

    submission_id = str(uuid.uuid4())[:8]
    # Owner 16 Des 2026: surat SPPD bertanggal BAYAR (bawaan H+1), bukan tanggal dibuat; bulan nomor dan jatuh tempo bank ikut.
    surat_dt = pd.Timestamp(target_payment_date)
    now = pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S")
    groups: Dict[str, List[Dict[str, Any]]] = {}
    for rec in selected:
        pr = s(rec.get("principle", ""))
        tipe = normalize_pengajuan_type(rec.get("tipe_pengajuan", "LPB"))
        gk = f"{pr}||{tipe}"
        groups.setdefault(gk, []).append(rec)

    item_map: Dict[str, Dict[str, Any]] = {}
    for group_key, recs in groups.items():
        principle = s(recs[0].get("principle", ""))
        tipe = normalize_pengajuan_type(recs[0].get("tipe_pengajuan", "LPB"))
        if group_key not in item_input_map:
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Data cart untuk {principle} ({tipe}) tidak lengkap."})
        total_invoice = sum(parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0))) for r in recs)
        info = dict(item_input_map[group_key])
        potongan = float(info.get("potongan", 0.0) or 0.0)
        if potongan > total_invoice:
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Potongan melebihi Nilai Invoice untuk {principle} ({tipe})."})
        info["group_key"] = group_key
        info["principle"] = principle
        info["tipe_pengajuan"] = tipe
        info["total_invoice"] = total_invoice
        info["nilai_pembayaran"] = max(total_invoice - potongan, 0.0)
        item_map[group_key] = info

    files = []
    for group_key, recs in groups.items():
        principle = s(recs[0].get("principle", ""))
        tipe = normalize_pengajuan_type(recs[0].get("tipe_pengajuan", "LPB"))
        inv_list = [s(r.get("invoice_no", "")) for r in recs if s(r.get("invoice_no", ""))]
        doc_list = [s(r.get("nomor_dokumen", "")) for r in recs if s(r.get("nomor_dokumen", ""))]
        lpb_refs = [s(r.get("no_lpb", "")) for r in recs if s(r.get("no_lpb", ""))]
        refs = inv_list if inv_list else (doc_list if doc_list else lpb_refs)
        cart_info = item_map.get(group_key, {})
        total = float(cart_info.get("total_invoice", 0.0) or 0.0)
        potongan = float(cart_info.get("potongan", 0.0) or 0.0)
        nilai_pembayaran = float(cart_info.get("nilai_pembayaran", total) or 0.0)
        rows = [{
            "No": 1,
            "Tipe Pengajuan": tipe,
            "Principle": principle,
            "Nilai Invoice (Total)": total,
            "No. Invoice / Dokumen": ", ".join(refs),
            "Potongan": potongan,
            "Nilai Pembayaran": nilai_pembayaran,
            "Jenis Pembayaran": cart_info.get("jenis_pembayaran", ""),
            "Keterangan": cart_info.get("keterangan", ""),
        }]
        fname = f"invoice_{submission_id}_{slugify(principle)}_{slugify(tipe)}.xlsx"
        out_path = os.path.join(PAYMENTS_FILES_DIR, fname)
        await asyncio.to_thread(write_invoice_excel, rows, out_path)
        files.append({"label": f"Invoice {principle} ({tipe})", "url": f"/payments/files/{fname}"})

    sppd_file = None
    sppd_no = None
    sppd_record: Dict[str, Any] = {}
    # No. VA hanya milik kelompok berjenis VA: VA yang terkirim untuk TRF/DF tidak disimpan (VA basi akan memblok invoice lain).
    jenis_va = {gk for gk in groups if s(item_map[gk].get("jenis_pembayaran", "")).upper() == "VA"}
    va_of = {s(r.get("record_id", "")): va_input.get(s(r.get("record_id", ""))) or s(r.get("nomor_va", ""))
             for gk in jenis_va for r in groups[gk]}
    if method == "BANK_PANIN":
        va_potongan = [item_map[gk]["principle"] for gk in groups
                       if s(item_map[gk].get("jenis_pembayaran", "")).upper() == "VA" and float(item_map[gk].get("potongan", 0) or 0) > 0]
        if va_potongan:
            # VA menagih nominal persis per invoice; potongan kelompok dibagi proporsional -> nominal VA tidak cocok.
            return JSONResponse(status_code=400, content={"ok": False, "error": f"Potongan untuk jenis VA belum didukung ({', '.join(va_potongan)}): VA menagih nominal persis tiap invoice. Kosongkan potongan."})
        sppd_rows, rek_error = _sppd_rows_for_groups(
            groups, {gk: item_map[gk].get("jenis_pembayaran", "") for gk in groups},
            {gk: item_map[gk].get("nilai_pembayaran", 0.0) for gk in groups},
            {s(r.get("record_id", "")): parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0))) for r in selected}, va_of)
        if not rek_error:
            transfer_items, rek_error = _sppd_transfer_items(sppd_rows)
        if rek_error:
            return JSONResponse(status_code=400, content={"ok": False, "error": rek_error})
        # Nomor SPPD & dokumennya dibuat di dalam write lock di bawah (AM-012).

    payment_alloc_by_lpb: Dict[str, float] = {}
    potongan_alloc_by_lpb: Dict[str, float] = {}
    rinci_alloc_by_lpb: Dict[str, Dict[str, float]] = {}
    for group_key, recs in groups.items():
        cart_info = item_map.get(group_key, {})
        total_invoice = float(cart_info.get("total_invoice", 0.0) or 0.0)
        total_pembayaran = float(cart_info.get("nilai_pembayaran", 0.0) or 0.0)
        remain = total_pembayaran
        for idx, rec in enumerate(recs):
            key = s(rec.get("record_id", ""))
            nilai_invoice = parse_number_id(rec.get("nilai_invoice", rec.get("nilai_principle", 0)))
            if idx == len(recs) - 1:
                nilai_bayar = remain
            elif total_invoice <= 0:
                nilai_bayar = 0.0
            else:
                nilai_bayar = total_pembayaran * (nilai_invoice / total_invoice)
                remain -= nilai_bayar
            nilai_bayar = max(0.0, min(float(nilai_invoice or 0.0), float(nilai_bayar or 0.0)))
            payment_alloc_by_lpb[key] = nilai_bayar
            potongan_alloc_by_lpb[key] = max(float(nilai_invoice or 0.0) - nilai_bayar, 0.0)
        kunci = [s(rec.get("record_id", "")) for rec in recs]
        rinci_alloc_by_lpb.update(zip(kunci, _bagi_rinci_potongan(cart_info.get("potongan_rinci", {}), [potongan_alloc_by_lpb[k] for k in kunci])))

    # Tulis semua perubahan ke DB di dalam lock
    async with _PAYMENTS_DB_LOCK:
        db = await asyncio.to_thread(load_payments_db)
        # Lock dilepas di antara dua bagian: cek ulang sebelum mengubah apa pun (AM-013).
        taken = [k for k in (s(r.get("record_id", "")) for r in selected) if _already_submitted(db.get("lpb", {}).get(k, {}))]
        if taken:
            return JSONResponse(status_code=409, content={"ok": False, "error": f"Sudah diajukan lewat pengajuan lain: {', '.join(taken)}. Buat draft baru."})
        # BL-49 (S6-0e): rekaman bisa terposting/ditransfer sejak draf dibuat — cek di lock yang sama dengan tulis.
        locked = [payment_lock_entry(k, db["lpb"][k], why) for k in (s(r.get("record_id", "")) for r in selected)
                  if k in db.get("lpb", {}) and (why := payment_lock_reason(db["lpb"][k]))]
        if locked:
            return JSONResponse(status_code=409, content={"ok": False, "error": payment_lock_message("Ajukan", locked), "locked": locked})
        # Tahap 2: Tanggal setor bisa dikosongkan selama Accurate dibaca / berkas dibuat — cek lagi di lock yang sama dengan tulis.
        belum_setor = [k for k in (s(r.get("record_id", "")) for r in selected) if isinstance(db.get("lpb", {}).get(k), dict)
                       and normalize_pengajuan_type(db["lpb"][k].get("tipe_pengajuan", "LPB")) == "LPB" and not s(db["lpb"][k].get("tgl_setor", ""))]
        if belum_setor:
            return JSONResponse(status_code=409, content={"ok": False, "error": f"Ajukan ditolak: LPB belum dikonfirmasi disetor: {', '.join(belum_setor[:10])}."})
        sel_keys = {s(r.get("record_id", "")) for r in selected}
        for rid in sel_keys:
            lain = nomor_va_bentrok(db, va_of.get(rid, ""), sel_keys)
            if lain:
                return JSONResponse(status_code=409, content={"ok": False, "error": f"No. VA {va_of[rid]} sudah dipakai rekaman {lain} di luar keranjang ini; satu VA dibayar satu kali. Ajukan bersama, atau periksa nomornya."})
        if method == "BANK_PANIN":
            # AM-012: nomor diambil dari ledger yang AKAN disimpan, di dalam lock yang sama.
            # Dulu diambil dari objek bagian lock pertama dan hanya bertahan karena load
            # berbagi objek cache; render gagal kini tidak menghabiskan nomor.
            _, sppd_no, sppd_settings = next_sppd_number(db, surat_dt)
            sppd_file = f"sppd_{submission_id}.docx"
            # Isi surat dicatat supaya "Buat ulang Word SPPD" menghasilkan surat yang sama (tanggal & setelan saat terbit).
            sppd_record = {
                "sppd_date": target_payment_date,
                "sppd_settings_used": {k: sppd_settings.get(k) for k in ("fixed_jaminan_date", "maturity_months", "items_per_page")},
                "sppd_items": transfer_items,
            }
            await asyncio.to_thread(render_sppd_docx, SPPD_TEMPLATE_PATH, os.path.join(PAYMENTS_FILES_DIR, sppd_file),
                                    surat_dt, sppd_no, transfer_items, sppd_settings)
            files.append({"label": "SPPD Bank Panin", "url": f"/payments/files/{sppd_file}"})
        for rec in selected:
            key = s(rec.get("record_id", ""))
            if key in db.get("lpb", {}):
                principle = s(db["lpb"][key].get("principle", ""))
                tipe = normalize_pengajuan_type(db["lpb"][key].get("tipe_pengajuan", "LPB"))
                group_key = f"{principle}||{tipe}"
                cart_info = item_map.get(group_key, {})
                db["lpb"][key]["payment_method"] = "Bank Panin" if method == "BANK_PANIN" else "Non Panin"
                db["lpb"][key]["status_pembayaran"] = "Belum Transfer"
                db["lpb"][key]["submitted_at"] = now
                db["lpb"][key]["submitted_by"] = user
                db["lpb"][key]["submission_id"] = submission_id
                db["lpb"][key]["draft_id"] = draft_id
                db["lpb"][key]["target_payment_date"] = target_payment_date
                db["lpb"][key]["jenis_pembayaran"] = cart_info.get("jenis_pembayaran", "")
                db["lpb"][key]["keterangan"] = cart_info.get("keterangan", "")
                db["lpb"][key]["potongan"] = float(potongan_alloc_by_lpb.get(key, 0.0) or 0.0)
                db["lpb"][key]["nilai_pembayaran"] = float(payment_alloc_by_lpb.get(key, 0.0) or 0.0)
                db["lpb"][key]["potongan_rinci"] = rinci_alloc_by_lpb.get(key, {})
                db["lpb"][key].pop("jenis_potongan", None)  # bentuk sebelum 15 Des 2026 (satu jenis per principal)
                if va_input.get(key) and va_of.get(key) == va_input[key]:  # hanya kelompok berjenis VA
                    db["lpb"][key]["nomor_va"] = va_input[key]
                if sppd_no:
                    db["lpb"][key]["sppd_no"] = sppd_no

        db["submissions"][submission_id] = {
            "id": submission_id,
            "created_at": now,
            "created_by": user,
            "draft_id": draft_id,
            "method": method,
            "target_payment_date": target_payment_date,
            "record_ids": [s(r.get("record_id", "")) for r in selected],
            "files": files,
            "sppd_file": sppd_file,
            "sppd_no": sppd_no,
            "cart_items": item_map,
            **sppd_record,
        }
        if draft_id in db.get("drafts", {}):
            del db["drafts"][draft_id]
        await asyncio.to_thread(save_payments_db, db)
    append_audit_log(
        user,
        "payments_cart_submit",
        "submission",
        {"submission_id": submission_id, "method": method, "count": len(selected)},
    )
    return JSONResponse({"ok": True, "submission_id": submission_id, "files": files})

@router.post("/payments/submit")
async def payments_submit(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "edit"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not user_has_permission(user, "payments", "submit"):  # S7-1c: lama ∧ baru (PK-2)
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.submit"})
    return JSONResponse(status_code=400, content={"ok": False, "error": "Gunakan keranjang dulu sebelum diajukan ke finance."})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    method = s(payload.get("method", ""))
    no_lpbs = payload.get("no_lpbs", [])
    if method not in ["NON_PANIN", "BANK_PANIN"]:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Metode pembayaran tidak valid."})
    if method == "BANK_PANIN" and not user_has_permission(user, "sppd", "generate"):  # S7-1c: SPPD dirender = payments.edit ∧ sppd.generate
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission sppd.generate"})
    if not isinstance(no_lpbs, list) or not no_lpbs:
        return JSONResponse(status_code=400, content={"ok": False, "error": "LPB belum dipilih."})

    # ponytail: to_thread menambah titik await, jadi read-modify-write ini
    # WAJIB dikunci — pola sama dengan route mutation lain di file ini.
    await _PAYMENTS_DB_LOCK.acquire()
    try:
        db = await asyncio.to_thread(load_payments_db)
        selected = []
        for no in no_lpbs:
            key = normalize_lpb_no(s(no))
            rec = db.get("lpb", {}).get(key)
            if rec:
                selected.append(rec)
        if not selected:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Data LPB tidak ditemukan."})

        for rec in selected:
            tgl_invoice = s(rec.get("tgl_invoice", "")) or s(rec.get("tgl_inv", ""))
            jt_invoice = s(rec.get("jt_invoice", "")) or s(rec.get("tgl_jtempo_pcp", ""))
            invoice_no = s(rec.get("invoice_no", ""))
            nilai_invoice = parse_number_id(rec.get("nilai_invoice", rec.get("nilai_principle", 0)))
            if not tgl_invoice or not jt_invoice:
                return JSONResponse(status_code=400, content={"ok": False, "error": f"Lengkapi tanggal invoice & jatuh tempo invoice untuk LPB {rec.get('no_lpb','')}"})
            if not invoice_no:
                return JSONResponse(status_code=400, content={"ok": False, "error": f"Nomor Invoice kosong untuk LPB {rec.get('no_lpb','')}"})
            if float(nilai_invoice or 0) <= 0:
                return JSONResponse(status_code=400, content={"ok": False, "error": f"Nilai Invoice kosong untuk LPB {rec.get('no_lpb','')}"})

        submission_id = str(uuid.uuid4())[:8]
        # Tanggal terbit SPPD (nomor + dokumen) = WITA (D-05/C10); jejak waktu ledger tetap jam server seperti sebelumnya.
        submit_dt = wita_now()
        now = pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S")
        groups: Dict[str, List[Dict[str, Any]]] = {}
        for rec in selected:
            key = s(rec.get("principle", ""))
            groups.setdefault(key, []).append(rec)

        files = []
        for principle, recs in groups.items():
            inv_list = [s(r.get("invoice_no", "")) for r in recs if s(r.get("invoice_no", ""))]
            total = sum(parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0))) for r in recs)
            rows = [{
                "No": 1,
                "Principle": principle,
                "Nilai Invoice (Total)": total,
                "No. Invoice": ", ".join(inv_list),
                "Potongan": 0.0,
                "Nilai Pembayaran": total,
                "Jenis Pembayaran": "NON PANIN" if method == "NON_PANIN" else "BANK PANIN",
                "Keterangan": "",
            }]
            fname = f"invoice_{submission_id}_{slugify(principle)}.xlsx"
            out_path = os.path.join(PAYMENTS_FILES_DIR, fname)
            await asyncio.to_thread(write_invoice_excel, rows, out_path)
            files.append({"label": f"Invoice {principle}", "url": f"/payments/files/{fname}"})

        sppd_file = None
        sppd_no = None
        if method == "BANK_PANIN":
            bank_map, norm_keys = load_bank_map_with_normalized_keys()
            transfer_items = []
            total_all = 0.0
            for principle, recs in groups.items():
                info, match_status = find_best_match(principle, bank_map, norm_keys)
                if not info or match_status == "ambiguous":
                    return JSONResponse(status_code=400, content={"ok": False, "error": f"Data rekening untuk principle '{principle}' tidak ditemukan. Status: {match_status}"})
                amount = sum(parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0))) for r in recs)
                total_all += amount
                transfer_items.append(
                    {
                        "principle": info["principle"],
                        "bank": info["bank"],
                        "rekening": info["rekening"],
                        "penerima": info["penerima"],
                        "amount": amount,
                    }
                )
            _, sppd_no, sppd_settings = next_sppd_number(db, submit_dt)
            sppd_name = f"sppd_{submission_id}.docx"
            sppd_path = os.path.join(PAYMENTS_FILES_DIR, sppd_name)
            render_sppd_docx(SPPD_TEMPLATE_PATH, sppd_path, submit_dt, sppd_no, transfer_items, sppd_settings)
            files.append({"label": "SPPD Bank Panin", "url": f"/payments/files/{sppd_name}"})
            sppd_file = sppd_name

        for rec in selected:
            key = normalize_lpb_no(rec.get("no_lpb", ""))
            if key in db.get("lpb", {}):
                db["lpb"][key]["payment_method"] = "Bank Panin" if method == "BANK_PANIN" else "Non Panin"
                db["lpb"][key]["status_pembayaran"] = "Belum Transfer"
                db["lpb"][key]["submitted_at"] = now
                db["lpb"][key]["submitted_by"] = user
                db["lpb"][key]["submission_id"] = submission_id
                db["lpb"][key]["potongan"] = 0.0
                db["lpb"][key]["nilai_pembayaran"] = parse_number_id(db["lpb"][key].get("nilai_invoice", db["lpb"][key].get("nilai_principle", 0)))
                if sppd_no:
                    db["lpb"][key]["sppd_no"] = sppd_no

        db["submissions"][submission_id] = {
            "id": submission_id,
            "created_at": now,
            "created_by": user,
            "method": method,
            "lpb": [normalize_lpb_no(r.get("no_lpb", "")) for r in selected],
            "files": files,
            "sppd_file": sppd_file,
            "sppd_no": sppd_no,
        }
        await asyncio.to_thread(save_payments_db, db)
    finally:
        _PAYMENTS_DB_LOCK.release()
    append_audit_log(
        user,
        "payments_submit",
        "submission",
        {"submission_id": submission_id, "method": method, "count": len(selected)},
    )
    return JSONResponse({"ok": True, "submission_id": submission_id, "files": files})

@router.get("/payments/files/{file_name}")
def payments_files(request: Request, file_name: str):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    safe_name = os.path.basename(file_name)
    if _is_sppd_file(safe_name) and not user_has_permission(user, "sppd", "download"):
        # Tinjauan B (a): sppd.download terdaftar di registry tetapi dulu tidak pernah ditegakkan di Python.
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission sppd.download"})
    path = os.path.join(PAYMENTS_FILES_DIR, safe_name)
    if not os.path.isfile(path):  # tinjauan B (c): direktori ("..", subfolder) dulu lolos exists() lalu 500
        return JSONResponse(status_code=404, content={"ok": False, "error": "Berkas tidak ditemukan."})
    download_name = safe_name
    if _is_sppd_file(safe_name) and safe_name.lower().endswith(".docx"):
        # Nama unduhan memuat nomor SPPD (bulan & tahun), mis. SPPD_032-SPA-PDSB-XII-2026.docx; berkas di disk tetap sppd_<id>.docx.
        sub = (load_payments_db().get("submissions") or {}).get(safe_name[len("sppd_"):-len(".docx")])
        if isinstance(sub, dict) and s(sub.get("sppd_no", "")):
            download_name = sppd_nama_berkas(s(sub.get("sppd_no", "")))
    media = DOCX_MIME if safe_name.lower().endswith(".docx") else XLSX_MIME if safe_name.lower().endswith(".xlsx") else None
    # no-store: berkas yang dibuat ulang (nama sama) tidak boleh tertahan cache peramban.
    return FileResponse(path, filename=download_name, media_type=media, headers={"Cache-Control": "no-store"})


# ---------------------------------------------------------------------------------------------------------------
# BL-50 (S6-0e): Pengajuan & SPPD bisa dibuka ulang — BACA-SAJA. Berkas diunduh lewat /payments/files/{nama}.
# ---------------------------------------------------------------------------------------------------------------
_SUBMISSION_STATUS_LABEL = {
    "kosong": "Tanpa rekaman",
    "tidak_pasti": "Posting tidak pasti",
    "terposting": "Semua terposting",
    "dikembalikan": "Ada yang dikembalikan Finance",
    "ditransfer": "Semua ditransfer",
    "sebagian": "Sebagian ditransfer",
    "menunggu_transfer": "Menunggu transfer",
}


def _is_sppd_file(name: str) -> bool:
    """Dokumen SPPD (sppd_<id>.docx, cart/submit & submit lama) — butuh sppd.download (tinjauan B (a))."""
    return s(name).lower().startswith("sppd_")


def _recorded_files(sub: Dict[str, Any], can_sppd: bool) -> List[Tuple[str, str]]:
    """(label, nama) yang TERCATAT di pengajuan, tanpa cek disk; SPPD disaring bila tanpa sppd.download."""
    out: List[Tuple[str, str]] = []
    seen = set()
    listed = [(s(f.get("label", "")), s(f.get("url", ""))) for f in (sub.get("files") or []) if isinstance(f, dict)]
    if s(sub.get("sppd_file", "")):
        listed.append(("SPPD Bank Panin", s(sub.get("sppd_file", ""))))
    for label, ref in listed:
        name = os.path.basename(ref)
        if not name or name in seen or (_is_sppd_file(name) and not can_sppd):
            continue
        seen.add(name)
        out.append((label or name, name))
    return out


def _submission_files(sub: Dict[str, Any], can_sppd: bool) -> List[Dict[str, str]]:
    """Berkas yang BENAR-BENAR ada di PAYMENTS_FILES_DIR (restore backup membuat files=[] -> kosong, bukan tebakan).
    Hanya di endpoint DETAIL — daftar cukup jumlah tercatat (tinjauan B (b): tanpa isfile per pengajuan per panggilan)."""
    return [{"label": label, "name": name, "url": f"/payments/files/{name}"} for label, name in _recorded_files(sub, can_sppd)
            if os.path.isfile(os.path.join(PAYMENTS_FILES_DIR, name))]


def _submission_summary(sid: str, sub: Dict[str, Any], recs: List[Tuple[str, Dict[str, Any]]], can_sppd: bool) -> Dict[str, Any]:
    method = s(sub.get("method", ""))
    transfer: Dict[str, int] = {}
    posting: Dict[str, int] = {}
    for _, r in recs:
        st = s(r.get("status_pembayaran", "")) or "Belum diajukan"
        transfer[st] = transfer.get(st, 0) + 1
        post = effective_post_status(r) or "belum"
        posting[post] = posting.get(post, 0) + 1
    n = len(recs)
    if not n:
        status = "kosong"
    elif posting.get("unknown"):
        status = "tidak_pasti"
    elif posting.get("posted") == n:
        status = "terposting"
    elif transfer.get("Ajukan Ulang"):
        status = "dikembalikan"
    elif transfer.get("Sudah Transfer") == n:
        status = "ditransfer"
    elif transfer.get("Sudah Transfer"):
        status = "sebagian"
    else:
        status = "menunggu_transfer"
    created_at = s(sub.get("created_at", ""))
    return {
        "id": sid,
        "sppd_no": s(sub.get("sppd_no", "")) or next((s(r.get("sppd_no", "")) for _, r in recs if s(r.get("sppd_no", ""))), ""),
        "created_at": created_at,
        "created_at_wita": server_time_to_wita(created_at),
        "created_by": s(sub.get("created_by", "")),
        "target_payment_date": _normalize_yyyy_mm_dd(s(sub.get("target_payment_date", ""))),
        "method": method,
        # Rute Panin = SPPD (Surat Perintah Penarikan Dana, templat Bank Panin); Non Panin tanpa SPPD.
        "route_label": "Bank Panin (SPPD)" if method == "BANK_PANIN" else ("Non Panin" if method == "NON_PANIN" else method),
        "record_count": n,
        "principles": sorted({s(r.get("principle", "")) for _, r in recs if s(r.get("principle", ""))}),
        "total_invoice": sum(parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0))) for _, r in recs),
        "total_potongan": sum(parse_number_id(r.get("potongan", 0)) for _, r in recs),
        "total_pembayaran": sum(parse_number_id(r.get("nilai_pembayaran", 0)) for _, r in recs),
        "transfer": transfer,
        "posting": posting,
        "status": status,
        "status_label": _SUBMISSION_STATUS_LABEL[status],
        "file_count": len(_recorded_files(sub, can_sppd)),
    }


def _submissions_index(db: Dict[str, Any]) -> Dict[str, Tuple[Dict[str, Any], List[Tuple[str, Dict[str, Any]]]]]:
    """Pengajuan dari db["submissions"] DIGABUNG dengan submission_id di rekaman (data lama tanpa entri pengajuan)."""
    recs_by_sid: Dict[str, List[Tuple[str, Dict[str, Any]]]] = {}
    for key, r in db.get("lpb", {}).items():
        sid = s(r.get("submission_id", ""))
        if sid:
            recs_by_sid.setdefault(sid, []).append((s(key), r))
    subs = db.get("submissions", {}) if isinstance(db.get("submissions"), dict) else {}
    out = {}
    for sid in set(subs) | set(recs_by_sid):
        recs = recs_by_sid.get(sid, [])
        sub = subs.get(sid)
        if not isinstance(sub, dict):
            first = recs[0][1]
            sub = {"created_at": s(first.get("submitted_at", "")), "created_by": s(first.get("submitted_by", "")),
                   "target_payment_date": s(first.get("target_payment_date", "")), "files": [], "sppd_file": "",
                   "method": "BANK_PANIN" if s(first.get("payment_method", "")).lower() == "bank panin" else "NON_PANIN"}
        out[s(sid)] = (sub, recs)
    return out


@router.get("/payments/submissions")
def payments_submissions(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    # Tinjauan B (b): paginasi. ponytail: tetap membaca seluruh ledger lalu memotong (payments.json satu berkas);
    # yang dihemat = ukuran jawaban & kerja render. Ceiling: O(rekaman) per panggilan — indeks bila ledger membesar.
    try:
        limit = int(request.query_params.get("limit", "100"))
        offset = int(request.query_params.get("offset", "0"))
    except ValueError:
        limit, offset = -1, -1
    if not (1 <= limit <= 500) or offset < 0:
        return JSONResponse(status_code=400, content={"ok": False, "error": "limit harus 1–500 dan offset >= 0."})
    can_sppd = user_has_permission(user, "sppd", "download")
    db = load_payments_db()
    rows = [_submission_summary(sid, sub, recs, can_sppd) for sid, (sub, recs) in _submissions_index(db).items()]
    rows.sort(key=lambda x: (x["created_at"], x["id"]), reverse=True)
    return JSONResponse({"ok": True, "data": rows[offset:offset + limit], "total": len(rows), "limit": limit, "offset": offset})


@router.get("/payments/submissions/{submission_id}")
def payments_submission_detail(request: Request, submission_id: str):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    db = load_payments_db()
    found = _submissions_index(db).get(s(submission_id))
    if not found:
        return JSONResponse(status_code=404, content={"ok": False, "error": "Pengajuan tidak ditemukan."})
    sub, recs = found
    records = [{
        "record_id": key,
        "no_lpb": s(r.get("no_lpb", "")),
        "tipe_pengajuan": normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB")),
        "principle": s(r.get("principle", "")),
        "invoice_no": s(r.get("invoice_no", "")) or s(r.get("nomor_dokumen", "")),
        "nilai_invoice": parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0))),
        "potongan": parse_number_id(r.get("potongan", 0)),
        "nilai_pembayaran": parse_number_id(r.get("nilai_pembayaran", 0)),
        "jenis_pembayaran": s(r.get("jenis_pembayaran", "")),
        "status_pembayaran": s(r.get("status_pembayaran", "")),
        "transfer_date": s(r.get("transfer_date", "")),
        "accurate_post_status": effective_post_status(r),
        "accurate_purchase_payment_number": s(r.get("accurate_purchase_payment_number", "")),
        "locked_reason": payment_lock_reason(r),
    } for key, r in sorted(recs, key=lambda kv: kv[0])]
    cart_items = sub.get("cart_items") if isinstance(sub.get("cart_items"), dict) else {}
    can_sppd = user_has_permission(user, "sppd", "download")
    return JSONResponse({"ok": True, "data": {**_submission_summary(s(submission_id), sub, recs, can_sppd), "files": _submission_files(sub, can_sppd),
                                             "records": records, "cart_items": cart_items}})


def _sppd_rows_from_submission(sub: Dict[str, Any], recs: List[Tuple[str, Dict[str, Any]]]) -> Tuple[List[Tuple[str, str, float, str]], str]:
    """Baris SPPD seperti saat diajukan: kelompok & jenis dari cart_items (urutan = urutan surat); jenis VA dipecah lagi per
    rekaman (No. VA + nilai bayar tercatat). Data lama tanpa cart_items: dibangun dari rekaman pengajuan (urutan record_ids)."""
    urutan = [s(x) for x in (sub.get("record_ids") or [])]
    rank = {k: i for i, k in enumerate(urutan)}
    groups: Dict[str, List[Dict[str, Any]]] = {}
    for key, r in sorted(recs, key=lambda kv: (rank.get(kv[0], len(rank)), kv[0])):
        gk = f"{s(r.get('principle', ''))}||{normalize_pengajuan_type(r.get('tipe_pengajuan', 'LPB'))}"
        groups.setdefault(gk, []).append({**r, "record_id": key})
    cart = sub.get("cart_items") if isinstance(sub.get("cart_items"), dict) else {}
    if cart:
        urut = {gk: groups.get(gk) or [{"principle": s(it.get("principle", "")) or s(gk).split("||")[0], "record_id": ""}]
                for gk, it in cart.items() if isinstance(it, dict)}
        jenis_of = {gk: s(it.get("jenis_pembayaran", "")) for gk, it in cart.items() if isinstance(it, dict)}
        bayar_group = {gk: parse_number_id(it.get("nilai_pembayaran", 0)) for gk, it in cart.items() if isinstance(it, dict)}
    else:
        urut = groups
        jenis_of = {gk: s(rs[0].get("jenis_pembayaran", "")) for gk, rs in groups.items()}
        bayar_group = {gk: sum(parse_number_id(r.get("nilai_pembayaran", 0)) for r in rs) for gk, rs in groups.items()}
    flat = [r for rs in groups.values() for r in rs]
    return _sppd_rows_for_groups(urut, jenis_of, bayar_group,
                                 {r["record_id"]: parse_number_id(r.get("nilai_pembayaran", 0)) for r in flat},
                                 {r["record_id"]: s(r.get("nomor_va", "")) for r in flat})


@router.post("/payments/submissions/{submission_id}/regenerate-sppd")
async def payments_submission_regenerate_sppd(request: Request, submission_id: str):
    """Buat ulang Word SPPD pengajuan Bank Panin yang SUDAH bernomor, dengan nomor yang SAMA: urutan tidak naik (D-05/C10),
    next_sppd_number tidak dipanggil. Untuk berkas yang hilang dari disk, atau sesudah typo bank/penerima di master rekening
    diperbaiki. Isi: nilai bayar per principal seperti saat diajukan, rekening dari master SAAT INI, tanggal surat = tanggal bayar,
    setelan surat saat terbit (data lama: setelan sekarang). Rekaman, status, dan nilai tidak berubah. payments.edit ∧
    sppd.download + CSRF, satu lock dengan penulis ledger lain (AM-012); berkas ditulis atomik."""
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "payments", "edit") or not user_has_permission(user, "sppd", "download"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission payments.edit dan sppd.download"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    sid = s(submission_id)
    async with _PAYMENTS_DB_LOCK:
        db = await asyncio.to_thread(load_payments_db)
        found = _submissions_index(db).get(sid)
        if not found:
            return JSONResponse(status_code=404, content={"ok": False, "error": "Pengajuan tidak ditemukan."})
        sub, recs = found
        sppd_no = s(sub.get("sppd_no", "")) or next((s(r.get("sppd_no", "")) for _, r in recs if s(r.get("sppd_no", ""))), "")
        if s(sub.get("method", "")) != "BANK_PANIN" or not sppd_no:
            return JSONResponse(status_code=409, content={"ok": False, "error": "Hanya pengajuan Bank Panin yang sudah bernomor SPPD yang bisa dibuat ulang."})
        rows, rek_error = _sppd_rows_from_submission(sub, recs)
        if rek_error:
            return JSONResponse(status_code=400, content={"ok": False, "error": rek_error})
        if not rows:
            return JSONResponse(status_code=409, content={"ok": False, "error": "Rincian transfer pengajuan ini tidak tersimpan; SPPD tidak bisa dibuat ulang."})
        items, rek_error = _sppd_transfer_items(rows)
        if rek_error:
            return JSONResponse(status_code=400, content={"ok": False, "error": rek_error})
        # Owner 16 Des 2026: surat bertanggal BAYAR. Surat lama yang nomornya milik bulan lain memakai tanggal terbitnya (nomor tetap).
        bayar = _normalize_yyyy_mm_dd(s(sub.get("target_payment_date", "")))
        if bayar and sppd_no_period(sppd_no) not in (None, (int(bayar[:4]), int(bayar[5:7]))):
            bayar = ""
        tanggal = bayar or _normalize_yyyy_mm_dd(s(sub.get("sppd_date", ""))) or _normalize_yyyy_mm_dd(server_time_to_wita(s(sub.get("created_at", "")))[:10])
        if not tanggal:
            return JSONResponse(status_code=409, content={"ok": False, "error": "Tanggal terbit SPPD pengajuan ini tidak terbaca; SPPD tidak bisa dibuat ulang."})
        used = sub.get("sppd_settings_used") if isinstance(sub.get("sppd_settings_used"), dict) else {}
        settings = {**get_sppd_settings(db), **used}
        sppd_file = os.path.basename(s(sub.get("sppd_file", ""))) or f"sppd_{sid}.docx"
        if not _is_sppd_file(sppd_file) or not sppd_file.lower().endswith(".docx"):
            sppd_file = f"sppd_{sid}.docx"
        try:
            await asyncio.to_thread(render_sppd_docx, SPPD_TEMPLATE_PATH, os.path.join(PAYMENTS_FILES_DIR, sppd_file),
                                    pd.Timestamp(tanggal), sppd_no, items, settings)
        except Exception as e:
            append_error_log("payments_regenerate_sppd", e, {"user": user, "submission_id": sid})
            return JSONResponse(status_code=500, content={"ok": False, "error": "Gagal membuat ulang Word SPPD; berkas lama tidak berubah."})
        lama = sub.get("sppd_items") if isinstance(sub.get("sppd_items"), list) else []
        kunci = ("bank", "rekening", "penerima", "amount")
        berubah = [{"principle": baru["principle"], "field": k, "old": lama[i].get(k), "new": baru.get(k)}
                   for i, baru in enumerate(items) if i < len(lama) and isinstance(lama[i], dict)
                   for k in kunci if s(lama[i].get(k, "")) != s(baru.get(k, ""))]
        entry = db.setdefault("submissions", {}).setdefault(sid, {**sub, "id": sid, "record_ids": [k for k, _ in recs]})
        files = [f for f in (entry.get("files") or []) if isinstance(f, dict) and os.path.basename(s(f.get("url", ""))) != sppd_file]
        entry.update({
            "sppd_no": sppd_no, "sppd_file": sppd_file, "sppd_date": tanggal, "sppd_items": items,
            "files": files + [{"label": "SPPD Bank Panin", "url": f"/payments/files/{sppd_file}"}],
            "sppd_regenerated_at": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S"), "sppd_regenerated_by": user,
        })
        await asyncio.to_thread(save_payments_db, db)
    # Data lama tanpa cart_items: rincian dibangun dari rekaman yang MASIH tercatat di pengajuan ini (rekaman yang dikembalikan
    # lalu diajukan ulang di pengajuan lain tidak ikut) — layar memperingatkannya, bukan diam-diam.
    rincian_tercatat = isinstance(sub.get("cart_items"), dict) and bool(sub.get("cart_items"))
    append_audit_log(user, "payments_sppd_regenerate", "submission", {
        "submission_id": sid, "sppd_no": sppd_no, "items": len(items), "changes": berubah, "settings_tercatat": bool(used),
        "rincian_tercatat": rincian_tercatat,
    })
    return JSONResponse({
        "ok": True, "submission_id": sid, "sppd_no": sppd_no, "sppd_date": tanggal, "items": len(items), "changes": berubah,
        "settings_tercatat": bool(used), "rincian_tercatat": rincian_tercatat,
        "file": {"label": "SPPD Bank Panin", "name": sppd_file, "url": f"/payments/files/{sppd_file}"},
    })
