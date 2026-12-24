# Tujuan: Endpoint FastAPI untuk proses, preview ringkas, penyimpanan, dan unduhan laporan harian per target.
# Caller: Next.js app/api/laporan-harian/* (meneruskan cookie pemakainya).
# Izin: laporan_harian.* lewat sesi Better Auth. Router ini juga terjangkau internet lewat /fastapi, jadi
#       gerbang di Next.js saja tidak cukup (audit P0.7, 22 Des 2026).
# Dependensi: shared runtime config, laporan_harian pipeline, resolver target, writer XLSX,
#             python-calamine, dan openpyxl sebagai fallback.
# Main Functions: laporan_harian_process() menulis berkas per keyword (replika Power Query 2.3), snapshot dan
#                 rekap Pak Fahdhar download-only,
#                 lalu laporan_harian_preview() dan laporan_harian_file().
# Side Effects: Membaca upload/workbook runtime, menulis workbook runtime, dan mengirim JSON/file melalui HTTP.
from fastapi import APIRouter, Depends, HTTPException

from shared import (
    File,
    FileResponse,
    Form,
    LH_RUNTIME_DIR,
    ORJSONResponse,
    Optional,
    Request,
    UploadFile,
    append_error_log,
    get_current_user,
    os,
    read_upload_file_limited,
    user_has_permission,
    wita_now,
)

router = APIRouter()
LH_MAX_BYTES = 60 * 1024 * 1024  # per berkas; ekspor akhir bulan yang nyata sampai 28 MB


def wajib_izin(*aksi: str):
    """Dependency: tolak tanpa sesi (401) atau tanpa salah satu izin laporan_harian (403).

    Fungsi biasa (bukan async) supaya verifikasi sesi ke Next.js berjalan di threadpool, tidak menahan event loop.
    """
    def periksa(request: Request) -> None:
        user = get_current_user(request)
        if not user:
            raise HTTPException(401, "Silakan login")
        if not any(user_has_permission(user, "laporan_harian", satu) for satu in aksi):
            raise HTTPException(403, "Akses Laporan Harian tidak diizinkan")
    return periksa


def _laporan_harian_path(run: str, name: str) -> str:
    """Resolve file run-scoped tanpa mengizinkan traversal path."""
    import re as _re

    raw_run = str(run)
    safe_run = _re.sub(r"[^A-Za-z0-9_-]", "", raw_run)[:64]
    if not safe_run or safe_run != raw_run or "/" in name or "\\" in name or ".." in name:
        raise ValueError("Nama berkas laporan salah. Muat ulang halaman, lalu coba lagi.")
    return os.path.join(LH_RUNTIME_DIR, safe_run, name)


@router.post("/laporan-harian/process", dependencies=[Depends(wajib_izin("upload"))])
async def laporan_harian_process(
    penjualan: Optional[UploadFile] = File(None),
    retur: Optional[UploadFile] = File(None),
    fix: Optional[UploadFile] = File(None),
    stock: Optional[UploadFile] = File(None),
    run_id: Optional[str] = Form(None),
    report_date: Optional[str] = Form(None),
    write_files: Optional[str] = Form(None),
    report_keywords: Optional[str] = Form(None),
):
    import tempfile, os as _os
    import pandas as pd
    import laporan_harian as LH

    tmpdir = tempfile.mkdtemp(prefix="lh_")

    async def _save(uf, name):
        if uf is None:
            return None
        p = _os.path.join(tmpdir, f"{name}.xlsx")
        isi = await read_upload_file_limited(uf, max_bytes=LH_MAX_BYTES, label=f"Berkas {name}")
        with open(p, "wb") as f:
            f.write(isi)
        return p

    try:
        try:
            penj_path = await _save(penjualan, "penjualan")
            ret_path = await _save(retur, "retur")
            fix_path = await _save(fix, "fix")
            stock_path = await _save(stock, "stok")
        except ValueError as exc:
            return ORJSONResponse({"ok": False, "error": str(exc)}, status_code=400)
        lk = LH.load_lookups_json()   # master GOLONGAN/JENIS PRODUK/Mapping_PIC workbook lama
        try:
            fix_rows = LH.load_inputs(penj_path, ret_path, fix_path, lk)
        except ValueError as exc:
            return ORJSONResponse({"ok": False, "error": str(exc)}, status_code=400)
        sb = LH.pq.SalesBase(fix_rows, lk)
        sales = LH.sales_frame(sb)
        effective_report_date = LH.latest_sales_date(fix_rows, report_date)
        progress = LH.aggregate_progress(sales)
        summary = LH.summarize(sales)
        # periode dominan
        pm = int(progress["periodMonth"].dropna().mode().iloc[0]) if len(progress) else None
        py = int(progress["periodYear"].dropna().mode().iloc[0]) if len(progress) else None
        prog_records = []
        for r in progress.to_dict("records"):
            prog_records.append({
                "salesCode": None if r["salesCode"] is None else str(r["salesCode"]),
                "principle": None if r["principle"] is None else str(r["principle"]),
                "branch": None if r["branch"] is None else str(r["branch"]),
                "date": None if r["date"] is None else str(r["date"]),
                "periodMonth": None if r["periodMonth"] is None else int(r["periodMonth"]),
                "periodYear": None if r["periodYear"] is None else int(r["periodYear"]),
                "achievedValueDpp": float(r["achievedValueDpp"] or 0),
                "achievedEc": int(r["achievedEc"] or 0),
                "achievedAo": int(r["achievedAo"] or 0),
                "achievedIa": int(r["achievedIa"] or 0),
            })
        stock_rows = None
        stock_spv = []
        if stock_path:
            try:
                stock_rows = LH.load_stock(stock_path)
                stock_spv = sorted({str(lk.map_spv[r[5]]) for r in stock_rows if lk.map_spv.get(r[5])})
            except Exception as exc:
                return ORJSONResponse(
                    {"ok": False, "error": f"Berkas stok gagal dibaca: {exc}"},
                    status_code=400,
                )
        files_written = []
        unmatched_report_keywords = []
        to_format = None
        archive = None
        manager = None
        if write_files and run_id:
            import json as _json, re as _re
            safe_run = _re.sub(r"[^A-Za-z0-9_-]", "", str(run_id))[:64]
            rdate = effective_report_date or wita_now().strftime("%Y-%m-%d")
            out_dir = _os.path.join(LH_RUNTIME_DIR, safe_run)
            try:
                keywords = _json.loads(report_keywords or "[]")
                if not isinstance(keywords, list):
                    raise ValueError("isinya bukan daftar")
            except Exception as exc:
                return ORJSONResponse(
                    {"ok": False, "error": f"Kata kunci laporan tidak terbaca: {exc}"},
                    status_code=400,
                )
            # MSM tetap dibuat untuk unduhan bila CSV tidak mengatur emailnya.
            output_keywords = list(dict.fromkeys(keywords + ["MSM"]))
            files_written, unmatched_report_keywords = LH.write_report_files(
                sb, fix_rows, stock_rows, out_dir, rdate, output_keywords,
            )
            unmatched_report_keywords = [key for key in unmatched_report_keywords if key in keywords]
            to_format = LH.write_to_format_file(fix_rows, lk, out_dir, rdate)
            from laporan_harian_manager import write_manager_report
            manager = write_manager_report(LH.fix_frame(fix_rows), lk, out_dir, rdate)
            archive = LH.create_run_archive(out_dir, rdate)

        return ORJSONResponse({
            "ok": True,
            "files": files_written,
            "to_format": to_format,
            "archive": archive,
            "manager": manager,
            "report_date": effective_report_date,
            "sales_rows": int(sb.n),
            "net_dpp": float(pd.to_numeric(sales["DPP"], errors="coerce").fillna(0).sum()),
            "period": {"month": pm, "year": py},
            "spv_list": [str(x) for x in summary["GOLONGAN"].tolist()],
            "summary": [
                {"spv": str(r["GOLONGAN"]), "rows": int(r["rows"]), "dpp": float(r["dpp"]),
                 "ao": int(r["ao"]), "ec": int(r["ec"]), "ia": int(r["ia"])}
                for r in summary.to_dict("records")
            ],
            "progress": prog_records,
            "stock_spv": stock_spv,
            "unmatched_report_keywords": unmatched_report_keywords,
        })
    except Exception as e:
        append_error_log("laporan_harian_process", e, {"run_id": run_id})
        return ORJSONResponse({"ok": False, "error": "Laporan gagal diproses. Pastikan berkas yang diunggah adalah hasil "
                               "ekspor Accurate berformat Excel, lalu coba lagi."}, status_code=500)
    finally:
        try:
            import shutil as _sh; _sh.rmtree(tmpdir, ignore_errors=True)
        except Exception:
            pass



@router.get("/laporan-harian/preview", dependencies=[Depends(wajib_izin("view"))])
def laporan_harian_preview(run: str, name: str):
    """Baca maksimal 26 baris sheet pertama untuk review tanpa mengirim XLSX penuh ke Next.js."""
    from itertools import islice

    try:
        path = _laporan_harian_path(run, name)
    except ValueError as exc:
        return ORJSONResponse({"error": str(exc)}, status_code=400)
    if not os.path.isfile(path):
        return ORJSONResponse({"error": "Berkas laporan tidak ditemukan. Proses ulang laporannya."}, status_code=404)

    try:
        from python_calamine import CalamineWorkbook

        calamine_workbook = CalamineWorkbook.from_path(path)
        sheet_name = calamine_workbook.sheet_names[0] if calamine_workbook.sheet_names else ""
        matrix = (
            calamine_workbook.get_sheet_by_name(sheet_name).to_python(nrows=26)
            if sheet_name else
            []
        )
        return ORJSONResponse({"fileName": name, "sheetName": sheet_name, "matrix": matrix})
    except Exception:
        pass

    workbook = None
    try:
        from openpyxl import load_workbook

        workbook = load_workbook(path, read_only=True, data_only=True)
        sheet_name = workbook.sheetnames[0] if workbook.sheetnames else ""
        matrix = (
            [list(row) for row in islice(workbook[sheet_name].iter_rows(values_only=True), 26)]
            if sheet_name else
            []
        )
        return ORJSONResponse({"fileName": name, "sheetName": sheet_name, "matrix": matrix})
    except Exception:
        return ORJSONResponse({"error": "Berkas hasil tidak bisa ditampilkan. Unduh berkasnya, lalu buka di Excel."}, status_code=422)
    finally:
        if workbook is not None:
            workbook.close()


# view = unduhan/preview di layar; send = lampiran email (route send).
@router.get("/laporan-harian/file", dependencies=[Depends(wajib_izin("view", "send"))])
async def laporan_harian_file(run: str, name: str):
    """Stream 1 file laporan per-SPV (run-scoped). Guard path traversal."""
    try:
        path = _laporan_harian_path(run, name)
    except ValueError as exc:
        return ORJSONResponse({"error": str(exc)}, status_code=400)
    if not os.path.isfile(path):
        return ORJSONResponse({"error": "Berkas laporan tidak ditemukan. Proses ulang laporannya."}, status_code=404)
    media_type = (
        "application/zip" if name.lower().endswith(".zip")
        else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    return FileResponse(path, filename=name, media_type=media_type)
