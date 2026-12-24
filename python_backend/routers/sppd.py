# routers/sppd.py — Endpoint SPPD: /payments/sppd/* (upload excel + settings).
# Dipindahkan mekanis dari main.py tanpa perubahan logic; hanya @app.* diganti @router.*.
# Tambahan: GET /payments/sppd/preview-docx (Tes unduh contoh Word, baca-saja).
import os
import tempfile

from fastapi import APIRouter

from shared import (
    _PAYMENTS_DB_LOCK,
    DOCX_MIME,
    File,
    JSONResponse,
    MAX_EXCEL_UPLOAD_BYTES,
    Request,
    Response,
    SPPD_TEMPLATE_PATH,
    UploadFile,
    _normalize_yyyy_mm_dd,
    append_audit_log,
    apply_sppd_excel_rows,
    payment_lock_message,
    append_error_log,
    format_sppd_number_with_template,
    get_current_user,
    get_sppd_settings,
    io,
    looks_like_payments_backup,
    parse_payments_backup_upload,
    plan_backup_restore,
    raise_sppd_sequence_from_records,
    rebuild_payment_submissions,
    DRY_RUN_INVALID,
    dry_run_flag,
    load_payments_db,
    normalize_sppd_settings,
    parse_sppd_excel_rows,
    pd,
    read_upload_file_limited,
    render_sppd_docx,
    s,
    save_payments_db,
    sppd_contoh_items,
    catat_urutan_sppd,
    sppd_last_sequence_for,
    sppd_nama_berkas,
    user_has_permission,
    validate_csrf_request,
    wita_now,
)

router = APIRouter()

@router.post("/payments/sppd/upload")
async def payments_sppd_upload(request: Request, file: UploadFile = File(None)):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "sppd", "upload_excel"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    if file is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Berkas Excel belum diunggah."})
    dry_run = dry_run_flag(request)
    if dry_run is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": DRY_RUN_INVALID})
    try:
        content = await read_upload_file_limited(
            file,
            max_bytes=MAX_EXCEL_UPLOAD_BYTES,
            allowed_exts=(".xlsx", ".xls"),
            label="File SPPD",
        )
        rows, ignored_columns, blocked_columns = parse_sppd_excel_rows(content)
        if not rows:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Tidak ada baris yang bisa diperbarui."})
        # AM-012: satu lock untuk semua penulis ledger (salinan per request -> tanpa lock = lost update).
        async with _PAYMENTS_DB_LOCK:
            db = load_payments_db()
            # S6-0e: satu jalur untuk pratinjau dan eksekusi; BL-05 baris rekaman terkunci = seluruh unggahan ditolak.
            report = apply_sppd_excel_rows(db, rows)
            body = {
                "ok": True,
                "dry_run": dry_run,
                "can_apply": not report["errors"] and not report["locked"] and bool(report["updated"] or report["unchanged"]),
                **report,
                "not_found": report["not_found"][:20],
                "ignored_columns": ignored_columns[:30],
                "blocked_columns": blocked_columns[:30],
            }
            if dry_run:
                # Pratinjau = laporan yang sama dengan eksekusi, tanpa simpan (S6-0e butir 4).
                return JSONResponse(body)
            if report["errors"]:
                return JSONResponse(status_code=400, content={**body, "ok": False, "error": report["errors"][0]})
            if report["locked"]:
                return JSONResponse(status_code=409, content={**body, "ok": False, "error": payment_lock_message("Unggahan Excel SPPD", report["locked"])})
            if not report["updated"] and not report["unchanged"]:
                return JSONResponse(status_code=400, content={"ok": False, "error": "Tidak ada rekaman yang cocok untuk diperbarui.", "not_found": report["not_found"][:20]})
            if report["updated"]:
                save_payments_db(db)
            append_audit_log(user, "payments_sppd_excel_upload", "lpb", {
                "updated": report["updated"],
                "unchanged": report["unchanged"],
                "not_found": len(report["not_found"]),
                "changed_fields": report["changed_fields"],
                "blocked_columns": blocked_columns,
            })
            return JSONResponse(body)
    except ValueError as e:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(e)})
    except Exception as e:
        append_error_log("payments_sppd_upload", e, {"user": user})
        return JSONResponse(status_code=500, content={"ok": False, "error": "Excel SPPD gagal diproses."})

@router.get("/payments/sppd/settings")
def payments_sppd_settings_get(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "sppd", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    db = load_payments_db()
    settings = get_sppd_settings(db)
    preview_date = _normalize_yyyy_mm_dd(s(request.query_params.get("date", ""))) or wita_now().strftime("%Y-%m-%d")
    preview_dt = pd.to_datetime(preview_date)
    next_seq = sppd_last_sequence_for(settings, int(preview_dt.year), int(preview_dt.month), db) + 1
    return JSONResponse({
        "ok": True,
        "settings": settings,
        "next_sequence": next_seq,
        # Urutan terakhir yang BERLAKU untuk bulan pratinjau (0 di bulan baru) — dipakai pratinjau halaman.
        "effective_last_sequence": next_seq - 1,
        "preview_number": format_sppd_number_with_template(next_seq, preview_dt, s(settings.get("number_template", ""))),
        "preview_date": preview_date,
        "template_path": SPPD_TEMPLATE_PATH,
    })

@router.post("/payments/sppd/settings")
async def payments_sppd_settings_save(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "sppd", "edit_settings"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    # AM-012: satu lock untuk semua penulis ledger (salinan per request -> tanpa lock = lost update).
    async with _PAYMENTS_DB_LOCK:
        db = load_payments_db()
        current = get_sppd_settings(db)
        payload = payload if isinstance(payload, dict) else {}
        # Periode urutan (tahun + bulan) dikelola sistem (nomor terbit / setelan / restore), bukan klien.
        payload.pop("sequence_year", None)
        payload.pop("sequence_month", None)
        payload.pop("sequence_lama", None)
        nomor_baru = None
        # AM-019 (H08): urutan SPPD hanya boleh diubah oleh halaman yang MELIHAT nilai sekarang.
        # Halaman basi (submit BANK_PANIN sudah menaikkan urutan) atau yang gagal memuat (default 0)
        # dulu memundurkan urutan diam-diam -> nomor SPPD ganda.
        if "last_sequence" in payload:
            expected = payload.pop("expected_last_sequence", None)
            try:
                matches = expected is not None and int(expected) == int(current.get("last_sequence", 0))
            except (TypeError, ValueError):
                matches = False
            if not matches:
                return JSONResponse(status_code=409, content={
                    "ok": False, "current_last_sequence": current.get("last_sequence"),
                    "error": f"Urutan SPPD sudah {current.get('last_sequence')} (isi halaman sudah lama atau gagal dimuat). Muat ulang lalu ulangi.",
                })
            try:
                requested = int(payload["last_sequence"])
            except (TypeError, ValueError):
                return JSONResponse(status_code=400, content={"ok": False, "error": "Nomor surat terakhir harus bilangan bulat."})
            if requested == int(current.get("last_sequence", 0)):
                payload.pop("last_sequence")  # halaman mengirim ulang nilai yang sama: bukan perubahan urutan
            else:
                # Owner 14 Des 2026: urutan PER BULAN terbit (WITA); di dalam satu bulan nomor TIDAK BOLEH turun — nomor yang
                # sudah terbit akan terbit lagi. Bulan baru mulai dari 0, jadi angka berapa pun = naik.
                kini = wita_now()
                year, month = int(kini.year), int(kini.month)
                effective = sppd_last_sequence_for(current, year, month, db)
                if requested < effective:
                    return JSONResponse(status_code=409, content={
                        "ok": False, "current_last_sequence": current.get("last_sequence"),
                        "error": f"Nomor urut SPPD tidak boleh turun di dalam satu bulan: nomor terakhir {kini.strftime('%m/%Y')} adalah {effective}.",
                    })
                payload.pop("last_sequence")
                nomor_baru = (year, month, requested)
        previous_sequence = current.get("last_sequence")
        settings = normalize_sppd_settings({**current, **payload}, db)
        if nomor_baru:
            catat_urutan_sppd(settings, *nomor_baru)
        settings["updated_at"] = pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S")
        settings["updated_by"] = user
        db["sppd_settings"] = settings
        db["sppd_seq"] = int(settings.get("last_sequence", 0))
        save_payments_db(db)
        append_audit_log(user, "payments_sppd_settings_save", "sppd_settings", {
            "previous_last_sequence": previous_sequence,
            "last_sequence": settings.get("last_sequence"),
            "sequence_year": settings.get("sequence_year"),
            "sequence_month": settings.get("sequence_month"),
            "fixed_jaminan_date": settings.get("fixed_jaminan_date"),
            "maturity_months": settings.get("maturity_months"),
        })
        preview_dt = wita_now()
        next_seq = sppd_last_sequence_for(settings, int(preview_dt.year), int(preview_dt.month), db) + 1
        return JSONResponse({
            "ok": True,
            "settings": settings,
            "next_sequence": next_seq,
            "effective_last_sequence": next_seq - 1,
            "preview_number": format_sppd_number_with_template(next_seq, preview_dt, s(settings.get("number_template", ""))),
        })


@router.get("/payments/sppd/preview-docx")
def payments_sppd_preview_docx(request: Request):
    """Tes unduh contoh Word SPPD (sppd.view): templat asli + setelan DI LAYAR (boleh belum disimpan: format nomor, tanggal jaminan,
    jatuh tempo, transfer per halaman) + penerima contoh. BACA-SAJA: nomor bertanda CONTOH-, last_sequence tidak naik, payments.json
    tidak disimpan. `halaman=1` = 3 penerima (satu lembar), `halaman=multi` = 2 x transfer per halaman + 1 (pindah halaman manual)."""
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "sppd", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    q = request.query_params
    halaman = s(q.get("halaman", "1"))
    if halaman not in ("1", "multi"):
        return JSONResponse(status_code=400, content={"ok": False, "error": "halaman harus 1 atau multi."})
    raw_date = s(q.get("date", ""))
    preview_date = _normalize_yyyy_mm_dd(raw_date) if raw_date else wita_now().strftime("%Y-%m-%d")
    if not preview_date:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Tanggal contoh harus YYYY-MM-DD."})
    db = load_payments_db()
    # Salinan: setelan tersimpan tidak disentuh; isian layar hanya untuk berkas ini.
    current = dict(get_sppd_settings(db))
    layar = {k: q.get(k) for k in ("number_template", "fixed_jaminan_date", "maturity_months", "items_per_page") if s(q.get(k, ""))}
    settings = normalize_sppd_settings({**current, **layar}, db)
    preview_dt = pd.to_datetime(preview_date)
    seq = sppd_last_sequence_for(settings, int(preview_dt.year), int(preview_dt.month), db) + 1
    nomor_asli = format_sppd_number_with_template(seq, preview_dt, s(settings.get("number_template", "")))
    nomor = f"CONTOH-{nomor_asli}"
    per_halaman = int(settings["items_per_page"])
    items = sppd_contoh_items(min(3, per_halaman) if halaman == "1" else per_halaman * 2 + 1)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "contoh.docx")
            render_sppd_docx(SPPD_TEMPLATE_PATH, out, preview_dt, nomor, items, settings)
            with open(out, "rb") as f:
                blob = f.read()
    except Exception as e:
        append_error_log("payments_sppd_preview_docx", e, {"user": user})
        return JSONResponse(status_code=500, content={"ok": False, "error": "Gagal membuat contoh Word SPPD."})
    name = sppd_nama_berkas(nomor_asli, "CONTOH_SPPD" if halaman == "1" else "CONTOH_SPPD_MULTI")
    return Response(content=blob, media_type=DOCX_MIME, headers={
        "Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store",
        "X-SPPD-Items": str(len(items)),
    })


@router.post("/payments/sppd/restore-backup")
async def payments_sppd_restore_backup(request: Request, file: UploadFile = File(None)):
    """S6-0e butir 5: pulihkan backup PAYMENTS (berkas dari /payments/export). Dulu efek samping /payments/upload dengan
    izin payments.edit saja. Kini sppd.edit_settings (izin yang sama dengan nomor SPPD/setelan, yang ikut berubah) + CSRF
    + `?dry_run=1`. Hanya MENAMBAH rekaman (konflik id/No. LPB = semua-atau-tidak); nomor SPPD tidak pernah turun (D-05)."""
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "sppd", "edit_settings"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission sppd.edit_settings"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    if file is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Berkas cadangan belum diunggah."})
    dry_run = dry_run_flag(request)
    if dry_run is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": DRY_RUN_INVALID})
    try:
        content = await read_upload_file_limited(file, max_bytes=MAX_EXCEL_UPLOAD_BYTES, allowed_exts=(".xlsx", ".xls"), label="Berkas cadangan")
        head = pd.read_excel(io.BytesIO(content), nrows=1)
        if not looks_like_payments_backup({str(c).strip().upper(): c for c in head.columns}):
            return JSONResponse(status_code=400, content={"ok": False, "error": "Berkas ini bukan cadangan PAYMENTS (berkas dari Unduh cadangan)."})
        rows = parse_payments_backup_upload(content)
        if not rows:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Data cadangan PAYMENTS kosong."})
        now = wita_now()
        async with _PAYMENTS_DB_LOCK:
            db = load_payments_db()
            plan = plan_backup_restore(db, rows, now)
            if dry_run:
                return JSONResponse({"ok": True, "dry_run": True, "can_apply": not plan["conflicts"], **plan})
            if plan["conflicts"]:
                return JSONResponse(status_code=400, content={"ok": False, "dry_run": False, **plan,
                                                              "error": "Pulihkan cadangan dibatalkan: " + "; ".join(plan["conflicts"][:5])})
            for key, rec in rows:
                db["lpb"][key] = rec
            rebuild_payment_submissions(db)
            # D-05/C10: urutan SPPD tahun berjalan naik ke nomor tertinggi yang dipulihkan, tak pernah turun.
            raise_sppd_sequence_from_records(db, [rec for _, rec in rows], now)
            save_payments_db(db)
        append_audit_log(user, "payments_restore_backup", "lpb", {"added": len(rows), "sppd": plan["sppd"]})
        return JSONResponse({"ok": True, "dry_run": False, "mode": "restore_backup", "added": len(rows), **plan,
                             "message": f"Cadangan dipulihkan: {len(rows)} rekaman."})
    except ValueError as e:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(e)})
    except Exception as e:
        append_error_log("payments_sppd_restore_backup", e, {"user": user})
        return JSONResponse(status_code=500, content={"ok": False, "error": "Cadangan gagal dipulihkan."})
