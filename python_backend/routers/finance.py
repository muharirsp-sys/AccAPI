# routers/finance.py — Endpoint finance: /payments/finance/* dan /payments/proofs/*.
# Dipindahkan mekanis dari main.py tanpa perubahan logic; hanya @app.* diganti @router.*.
from fastapi import APIRouter

from shared import (
    _PAYMENTS_DB_LOCK,
    Any,
    Dict,
    Optional,
    File,
    FileResponse,
    JSONResponse,
    List,
    MAX_PROOF_UPLOAD_BYTES,
    PAYMENTS_PROOFS_DIR,
    Request,
    UploadFile,
    _excel_download_response,
    _normalize_yyyy_mm_dd,
    append_audit_log,
    append_error_log,
    build_proof_metadata,
    effective_post_status,
    finance_mapping_key,
    format_idr,
    get_current_user,
    get_finance_mapping,
    kelompok_cbd,
    load_payments_db,
    lpb_cbd_lepas,
    nilai_cbd,
    normalize_lpb_no,
    normalize_pengajuan_type,
    os,
    parse_number_id,
    parse_number_strict,
    payment_lock_reason,
    pd,
    read_upload_file_limited,
    s,
    safe_upload_filename,
    save_payments_db,
    server_time_to_wita,
    user_has_permission,
    uuid,
    validate_csrf_request,
    wita_now,
)

from routers.payments import _bagi_rinci_potongan, _baca_rinci_potongan, _sppd_rows_for_groups

router = APIRouter()


def _rinci_potongan(r: Dict[str, Any], potongan: float) -> Dict[str, float]:
    """Potongan rekaman per jenis (klaim / pembelian) untuk akun diskon pelunasan. Kosong = jenis belum diisi atau jumlahnya tidak lagi
    sama dengan potongan (mis. potongan diubah lewat Excel): layar Finance menolak posting, tidak menebak. Bentuk lama (sebelum
    15 Des 2026) = satu `jenis_potongan` untuk seluruh potongan."""
    if not potongan > 0:
        return {}
    raw = r.get("potongan_rinci")
    if not isinstance(raw, dict):
        jenis = s(r.get("jenis_potongan", ""))
        return {jenis: potongan} if jenis else {}
    rinci = {s(k): parse_number_id(v) for k, v in raw.items() if parse_number_id(v) > 0}
    return rinci if abs(sum(rinci.values()) - potongan) <= 0.01 else {}

def _nilai_transfer_sppd(db: Dict[str, Any], g: Dict[str, Any]) -> float:
    """Uang yang keluar untuk satu baris Finance rute Bank Panin = nominal yang DICETAK di SPPD: rupiah bulat (format_idr) per baris surat,
    bukan nilai bayar yang bisa berpecahan sen. Baris dan angkanya sama dengan cart/submit: satu per principal sebesar nilai di
    cart_items (jumlah alokasi per rekaman bisa bergeser di ujung float), jenis VA per No. VA. Baris tidak bisa disusun ulang (VA lama
    tanpa nomor, sebelum 9 Des 2026: satu blok per principal) = satu baris sebesar totalnya."""
    gk = f"{g['principle']}||{g['tipe_pengajuan']}"
    sub = (db.get("submissions") or {}).get(g["submission_id"]) or {}
    cart = (sub.get("cart_items") or {}).get(gk) or {}
    total = parse_number_id(cart.get("nilai_pembayaran", g["total_nilai"]))
    recs = g["rekaman"]
    baris, galat = _sppd_rows_for_groups(
        {gk: recs}, {gk: g["jenis_pembayaran"]}, {gk: total},
        {r["record_id"]: parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0))) for r in recs},
        {r["record_id"]: s(r.get("nomor_va", "")) for r in recs})
    return float(sum(int(format_idr(n).replace(".", "")) for n in ([total] if galat else [b[2] for b in baris])))


@router.get("/payments/finance/data")
def payments_finance_data(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "finance", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    date_filter = s(request.query_params.get("date", ""))
    if not date_filter:
        # Putaran 2 butir 6: hari ini menurut WITA, bukan jam server (produksi UTC: 00:00-07:59 WITA = kemarin).
        date_filter = wita_now().strftime("%Y-%m-%d")
    db = load_payments_db()
    cbd = kelompok_cbd(db)
    groups: Dict[str, Dict[str, Any]] = {}
    total_all = 0.0
    for rec_key, r in db.get("lpb", {}).items():
        submitted_at = s(r.get("submitted_at", ""))
        if not submitted_at or s(r.get("cbd_submission_id", "")):
            continue  # LPB yang dikembalikan lalu dihubungkan ke CBD dilunasi lewat baris CBD-nya, bukan baris sendiri
        target_payment_date = _normalize_yyyy_mm_dd(s(r.get("target_payment_date", "")))
        if not target_payment_date:
            target_payment_date = _normalize_yyyy_mm_dd(submitted_at.split(" ")[0])
        if date_filter and target_payment_date != date_filter:
            continue
        principle = s(r.get("principle", "")) or "-"
        tipe_pengajuan = normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB"))
        submission_id = s(r.get("submission_id", ""))
        draft_id = s(r.get("draft_id", ""))
        group_ref = draft_id or submission_id or submitted_at or "-"
        group_key = f"{principle}||{tipe_pengajuan}||{group_ref}"
        nilai_invoice = parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0)))
        if "nilai_pembayaran" in r:
            amount = parse_number_id(r.get("nilai_pembayaran", 0))
        else:
            amount = nilai_invoice
        if amount < 0:
            amount = 0.0
        if "potongan" in r:
            potongan = parse_number_id(r.get("potongan", 0))
        else:
            potongan = max(nilai_invoice - amount, 0.0)
        if potongan < 0:
            potongan = 0.0
        total_all += amount
        g = groups.setdefault(group_key, {
            "principle": principle,
            "tipe_pengajuan": tipe_pengajuan,
            "submission_id": submission_id,
            "draft_id": draft_id,
            "total_nilai": 0.0,
            "total_invoice": 0.0,
            "total_potongan": 0.0,
            "methods": set(),
            "statuses": [],
            "invoice_list": [],
            "detail_invoices": [],
            "rekaman": [],
            "jenis_pembayaran": "",
            "keterangan": "",
            "sppd_no": "",
            "transfer_date": "",
            "transfer_proof": {},
            "accurate_post_status": "",
            "accurate_post_error": "",
            "accurate_purchase_payment_number": "",
            "accurate_purchase_payment_id": "",
            "accurate_posted_by": "",
            "accurate_posted_at": "",
            "accurate_post_resolution": None,
            "submitted_date": target_payment_date,
        })
        g["rekaman"].append({**r, "record_id": s(rec_key)})
        g["total_nilai"] += amount
        g["total_invoice"] += nilai_invoice
        g["total_potongan"] += potongan
        pm = s(r.get("payment_method", ""))
        if pm:
            g["methods"].add(pm)
        st = s(r.get("status_pembayaran", ""))
        if st:
            g["statuses"].append(st)
        inv_no = s(r.get("invoice_no", ""))
        if not inv_no:
            inv_no = s(r.get("nomor_dokumen", ""))
        if not inv_no:
            inv_no = s(r.get("no_lpb", ""))
        if inv_no:
            g["invoice_list"].append(inv_no)
        # Tahap 3 (owner 10 Des 2026): yang dilunasi di Accurate = Faktur Pembelian bernomor LPB (bukan No. invoice principal).
        no_faktur = (s(r.get("no_lpb", "")) or s(rec_key)) if tipe_pengajuan == "LPB" else inv_no
        g["detail_invoices"].append({
            "record_id": s(rec_key),
            "invoiceNo": no_faktur,
            "invoicePrincipal": inv_no,
            "paymentAmount": amount,
            "paymentAmountDisplay": format_idr(amount),
            "potongan": potongan,
            "potonganRinci": _rinci_potongan(r, potongan),
            "catatan": s(r.get("keterangan", "")),
            # LPB bertanda CBD yang terlanjur diajukan: layar dan server posting menolak melunasinya sebagai tagihan biasa.
            "cbd": s(r.get("accurate_cbd", "")),
        })
        vendor_acc = s(r.get("accurate_vendor_no", ""))
        g.setdefault("vendor_accurate", set()).add(vendor_acc)
        if not g["jenis_pembayaran"]:
            g["jenis_pembayaran"] = s(r.get("jenis_pembayaran", ""))
        if not g["keterangan"]:
            g["keterangan"] = s(r.get("keterangan", ""))
        if not g["sppd_no"]:
            g["sppd_no"] = s(r.get("sppd_no", ""))
        if not g["transfer_date"]:
            g["transfer_date"] = s(r.get("transfer_date", ""))
        if not g["transfer_proof"] and isinstance(r.get("transfer_proof"), dict):
            g["transfer_proof"] = r.get("transfer_proof", {})
        if not g["accurate_post_status"]:
            # Tinjauan S6-0a: "failed" lama dengan galat ambigu tampil (dan terkunci) sebagai unknown.
            g["accurate_post_status"] = effective_post_status(r)
            g["accurate_post_status_raw"] = s(r.get("accurate_post_status", ""))
        if not g["accurate_post_error"]:
            g["accurate_post_error"] = s(r.get("accurate_post_error", ""))
        if not g["accurate_purchase_payment_number"]:
            g["accurate_purchase_payment_number"] = s(r.get("accurate_purchase_payment_number", ""))
        if not g["accurate_purchase_payment_id"]:
            g["accurate_purchase_payment_id"] = s(r.get("accurate_purchase_payment_id", ""))
        # S6-0e butir 6: siapa & kapan memposting (jejak jam server -> WITA) dan penyelesaian tidak pasti (atestasi
        # manual). `previous` (bukti mentah jawaban Accurate) sengaja TIDAK dikirim ke layar.
        if not g["accurate_posted_by"]:
            g["accurate_posted_by"] = s(r.get("accurate_posted_by", ""))
        if not g["accurate_posted_at"]:
            g["accurate_posted_at"] = server_time_to_wita(r.get("accurate_posted_at", ""))
        res = r.get("accurate_post_resolution")
        if g["accurate_post_resolution"] is None and isinstance(res, dict) and res:
            g["accurate_post_resolution"] = {**{k: s(res.get(k, "")) for k in ("from", "to", "source", "by", "note")},
                                             "at": server_time_to_wita(res.get("at", ""))}

    def pick_status(statuses: List[str]) -> str:
        lower = [s(x).lower() for x in statuses if s(x)]
        if any("ajukan ulang" in x for x in lower):
            return "Ajukan Ulang"
        if any("belum" in x for x in lower):
            return "Belum Transfer"
        if any("sudah" in x for x in lower):
            return "Sudah Transfer"
        return "Belum Transfer"

    rows = []
    ordered_groups = sorted(
        groups.values(),
        key=lambda x: (
            s(x.get("submitted_date", "")),
            s(x.get("draft_id", "")),
            s(x.get("submission_id", "")),
            s(x.get("tipe_pengajuan", "")),
            s(x.get("principle", "")),
        ),
    )
    for g in ordered_groups:
        pr = s(g.get("principle", "")) or "-"
        tipe_pengajuan = normalize_pengajuan_type(g.get("tipe_pengajuan", "LPB"))
        # Owner 16 Des 2026: CBD yang sudah dihubungkan dilunasi lewat LPB-nya: faktur = LPB terhubung (nilai tagihan; pembagian uang
        # transfer dihitung layar dari sisa Accurate yang dibaca langsung), invoice performa-nya ikut terpisah.
        potongan_rinci: Dict[str, float] = {}
        for d in g["detail_invoices"]:
            for k, v in d["potonganRinci"].items():
                potongan_rinci[k] = round(potongan_rinci.get(k, 0.0) + v, 2)
        performa: List[Dict[str, Any]] = []
        lpb = cbd.get((s(g.get("submission_id", "")), pr.upper()), {}).get("lpb", []) if tipe_pengajuan == "CBD" else []
        if tipe_pengajuan == "CBD":
            performa = [{"nomor": d["invoiceNo"], "nilai": d["paymentAmount"]} for d in g["detail_invoices"]]
        if lpb:
            g["detail_invoices"] = [{
                "record_id": k, "invoiceNo": s(r.get("no_lpb", "")) or k, "invoicePrincipal": s(r.get("invoice_no", "")),
                "paymentAmount": float(r.get("accurate_total" if s(r.get("accurate_status", "")) == "lunas" else "accurate_sisa") or 0.0),
                "potongan": 0.0, "potonganRinci": {}, "catatan": s(g.get("keterangan", "")),
            } for k, r in lpb]
            g["vendor_accurate"] = {s(r.get("accurate_vendor_no", "")) for _, r in lpb}
        mapping = get_finance_mapping(db, pr)
        methods = list(g["methods"])
        method_val = methods[0] if len(methods) == 1 else ("Mixed" if methods else "")
        status_val = pick_status(g["statuses"])
        draft_label = s(g.get("draft_id", "")) or (f"SUB-{s(g.get('submission_id', ''))}" if s(g.get("submission_id", "")) else "-")
        rows.append({
            "principle": pr,
            "tipe_pengajuan": tipe_pengajuan,
            "submission_id": s(g.get("submission_id", "")),
            "draft_id": s(g.get("draft_id", "")),
            "draft_label": draft_label,
            "total_nilai": g["total_nilai"],
            "total_nilai_display": format_idr(g["total_nilai"]),
            "total_invoice": g["total_invoice"],
            "total_invoice_display": format_idr(g["total_invoice"]),
            "total_potongan": g["total_potongan"],
            "total_potongan_display": format_idr(g["total_potongan"]),
            "invoice_concat": ", ".join(g.get("invoice_list", [])),
            "detail_invoices": g.get("detail_invoices", []),
            "performa": performa,
            "lpb_terhubung": len(lpb),
            "potongan_rinci": potongan_rinci,
            # Pemasok Faktur Pembelian di Accurate (satu-satunya, dari sinkron); "" bila belum tersinkron / campur.
            "vendor_accurate": next(iter(g["vendor_accurate"])) if len(g.get("vendor_accurate") or ()) == 1 else "",
            "jenis_pembayaran": g.get("jenis_pembayaran", ""),
            "keterangan": g.get("keterangan", ""),
            "sppd_no": g.get("sppd_no", ""),
            "transfer_date": g.get("transfer_date", ""),
            "transfer_proof": g.get("transfer_proof", {}),
            "accurate_post_status": g.get("accurate_post_status", ""),
            "accurate_post_status_raw": g.get("accurate_post_status_raw", ""),
            "accurate_post_error": g.get("accurate_post_error", ""),
            "accurate_purchase_payment_number": g.get("accurate_purchase_payment_number", ""),
            "accurate_purchase_payment_id": g.get("accurate_purchase_payment_id", ""),
            "accurate_posted_by": g.get("accurate_posted_by", ""),
            "accurate_posted_at": g.get("accurate_posted_at", ""),
            "accurate_post_resolution": g.get("accurate_post_resolution"),
            "mapping": mapping,
            "payment_method": method_val,
            # Hanya rute SPPD; tanpa kunci ini (Non Panin) uang transfernya = total_nilai.
            **({"nilai_transfer": _nilai_transfer_sppd(db, g)} if method_val == "Bank Panin" else {}),
            "status_pembayaran": status_val,
            "submitted_date": g["submitted_date"],
        })

    # Pengingat lintas tanggal: daftar di atas hanya satu tanggal bayar, sedangkan LPB barang CBD datang belakangan.
    terbuka = []
    for (sid, _), grup in cbd.items():
        if any(effective_post_status(r) in ("posted", "unknown") for _, r in grup["cbd"]):
            continue
        satu = grup["cbd"][0][1]
        terbuka.append({"submission_id": sid, "draft_label": s(satu.get("draft_id", "")) or f"SUB-{sid}", "principle": s(satu.get("principle", "")),
                        "date": _normalize_yyyy_mm_dd(s(satu.get("target_payment_date", ""))) or _normalize_yyyy_mm_dd(s(satu.get("submitted_at", "")).split(" ")[0]),
                        "total": nilai_cbd(grup["cbd"])[0], "lpb": len(grup["lpb"])})
    lepas = [{"no_lpb": s(r.get("no_lpb", "")) or k, "principle": s(r.get("principle", "")), "nilai": float(r.get("accurate_sisa") or 0.0),
              "cbd": s(r.get("accurate_cbd", "")), "diajukan": bool(payment_lock_reason(r))} for k, r in lpb_cbd_lepas(db)]
    return JSONResponse({"ok": True, "data": rows, "total_all": total_all, "total_all_display": format_idr(total_all), "date": date_filter,
                         "cbd_terbuka": sorted(terbuka, key=lambda x: x["date"]), "lpb_cbd_lepas": lepas})

@router.get("/payments/finance/export")
def payments_finance_export(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "finance", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not user_has_permission(user, "finance", "export"):  # S7-1c: lama ∧ baru (PK-2)
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission finance.export"})

    from_q = s(request.query_params.get("from", ""))
    to_q = s(request.query_params.get("to", ""))
    from_date = _normalize_yyyy_mm_dd(from_q) if from_q else ""
    to_date = _normalize_yyyy_mm_dd(to_q) if to_q else ""
    if from_q and not from_date:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Format tanggal 'from' tidak valid (YYYY-MM-DD)."})
    if to_q and not to_date:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Format tanggal 'to' tidak valid (YYYY-MM-DD)."})
    if from_date and to_date and from_date > to_date:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Tanggal 'from' tidak boleh lebih besar dari 'to'."})

    db = load_payments_db()
    rows: List[Dict[str, Any]] = []
    for key in sorted(db.get("lpb", {}).keys()):
        r = db["lpb"][key]
        submitted_at = s(r.get("submitted_at", ""))
        if not submitted_at:
            continue
        target_payment_date = _normalize_yyyy_mm_dd(s(r.get("target_payment_date", "")))
        if not target_payment_date:
            target_payment_date = _normalize_yyyy_mm_dd(submitted_at.split(" ")[0])
        if from_date and (not target_payment_date or target_payment_date < from_date):
            continue
        if to_date and (not target_payment_date or target_payment_date > to_date):
            continue

        nilai_invoice = parse_number_id(r.get("nilai_invoice", r.get("nilai_principle", 0)))
        if "nilai_pembayaran" in r:
            nilai_pembayaran = parse_number_id(r.get("nilai_pembayaran", 0))
        else:
            nilai_pembayaran = nilai_invoice
        if nilai_pembayaran < 0:
            nilai_pembayaran = 0.0
        if "potongan" in r:
            potongan = parse_number_id(r.get("potongan", 0))
        else:
            potongan = max(nilai_invoice - nilai_pembayaran, 0.0)
        if potongan < 0:
            potongan = 0.0

        rows.append(
            {
                "Tanggal Pengajuan Pembayaran": target_payment_date,
                "Waktu Submit Sistem": submitted_at,
                "Draft ID": s(r.get("draft_id", "")),
                "Submission ID": s(r.get("submission_id", "")),
                "Tipe Pengajuan": normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB")),
                "No LPB": s(r.get("no_lpb", key)),
                "Principle": s(r.get("principle", "")),
                "No Invoice": s(r.get("invoice_no", "")) or s(r.get("nomor_dokumen", "")) or s(r.get("no_lpb", "")),
                "Jenis Dokumen": s(r.get("jenis_dokumen", "")),
                "Nomor Dokumen": s(r.get("nomor_dokumen", "")),
                "Nilai Invoice": nilai_invoice,
                "Potongan": potongan,
                "Nilai Pembayaran": nilai_pembayaran,
                "Status Pembayaran": s(r.get("status_pembayaran", "")),
                "Metode Pembayaran": s(r.get("payment_method", "")),
                "Jenis Pembayaran": s(r.get("jenis_pembayaran", "")),
                "Keterangan": s(r.get("keterangan", "")),
                "SPPD No": s(r.get("sppd_no", "")),
                "Tgl Setor": s(r.get("tgl_setor", "")),
                "Tgl Win": s(r.get("tgl_win", "")),
                "Tgl J.Tempo Win": s(r.get("tgl_jtempo_win", "")),
                "Tgl Terima Barang": s(r.get("tgl_terima_barang", "")),
                "Tgl Invoice": s(r.get("tgl_invoice", "")) or s(r.get("tgl_inv", "")),
                "J.T Invoice": s(r.get("jt_invoice", "")) or s(r.get("tgl_jtempo_pcp", "")),
                "Actual Date": s(r.get("actual_date", "")),
                "Tgl Pembayaran": s(r.get("tgl_pembayaran", "")) or s(r.get("tgl_jtempo_pembayaran", "")),
                "Submitted By": s(r.get("submitted_by", "")),
            }
        )

    rows.sort(
        key=lambda x: (
            s(x.get("Tanggal Pengajuan Pembayaran", "")),
            s(x.get("Draft ID", "")),
            s(x.get("Submission ID", "")),
            s(x.get("Tipe Pengajuan", "")),
            s(x.get("Principle", "")),
            s(x.get("No LPB", "")),
        )
    )
    ts = pd.Timestamp.now().strftime("%Y%m%d_%H%M%S")
    suffix_from = from_date or "ALL"
    suffix_to = to_date or "ALL"
    filename = f"backup_finance_{suffix_from}_to_{suffix_to}_{ts}.xlsx"
    return _excel_download_response(rows, filename, "FINANCE")

@router.get("/payments/proofs/{file_name}")
def payments_proof_file(request: Request, file_name: str):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not (user_has_permission(user, "finance", "view") or user_has_permission(user, "payments", "view")):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    safe_name = os.path.basename(file_name)
    path = os.path.join(PAYMENTS_PROOFS_DIR, safe_name)
    if not os.path.exists(path):
        return JSONResponse(status_code=404, content={"ok": False, "error": "Bukti transfer tidak ditemukan."})
    return FileResponse(path, filename=safe_name)

@router.get("/payments/finance/mappings")
def payments_finance_mappings(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "finance", "view"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    db = load_payments_db()
    mappings = db.get("finance_mappings", {})
    return JSONResponse({"ok": True, "data": list(mappings.values()) if isinstance(mappings, dict) else []})

@router.post("/payments/finance/mapping")
async def payments_finance_mapping_save(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "finance", "update"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    principle = s(payload.get("principle", ""))
    vendor_no = s(payload.get("vendorNo", ""))
    bank_no = s(payload.get("bankNo", ""))
    if not principle:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Principle wajib diisi."})
    if not vendor_no or not bank_no:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Vendor No dan Bank No Accurate wajib diisi."})
    # AM-012: satu lock untuk semua penulis ledger (salinan per request -> tanpa lock = lost update).
    async with _PAYMENTS_DB_LOCK:
        db = load_payments_db()
        mapping = {
            "principle": principle,
            "vendorNo": vendor_no,
            "vendorName": s(payload.get("vendorName", "")),
            "bankNo": bank_no,
            "bankName": s(payload.get("bankName", "")),
            "updated_at": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S"),
            "updated_by": user,
        }
        db.setdefault("finance_mappings", {})[finance_mapping_key(principle)] = mapping
        save_payments_db(db)
        append_audit_log(user, "payments_finance_mapping_save", "finance_mapping", {"principle": principle, "vendorNo": vendor_no, "bankNo": bank_no})
        return JSONResponse({"ok": True, "mapping": mapping})

@router.post("/payments/finance/proof")
async def payments_finance_proof_upload(request: Request, file: UploadFile = File(None)):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not user_has_permission(user, "finance", "update"):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not user_has_permission(user, "finance", "upload_proof"):  # S7-1c: lama ∧ baru (PK-2)
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden: butuh permission finance.upload_proof"})
    csrf_token = request.headers.get("X-CSRF-Token", "")
    if not validate_csrf_request(request, csrf_token):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    if file is None:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Bukti transfer wajib diupload."})
    try:
        content = await read_upload_file_limited(
            file,
            max_bytes=MAX_PROOF_UPLOAD_BYTES,
            allowed_exts=(".pdf", ".jpg", ".jpeg", ".png"),
            label="Bukti Transfer",
        )
        original_name = safe_upload_filename(file.filename or "bukti-transfer")
        ext = os.path.splitext(original_name)[1].lower()
        proof_id = str(uuid.uuid4())[:12]
        stored_name = f"proof_{pd.Timestamp.now().strftime('%Y%m%d_%H%M%S')}_{proof_id}{ext}"
        os.makedirs(PAYMENTS_PROOFS_DIR, exist_ok=True)
        out_path = os.path.join(PAYMENTS_PROOFS_DIR, stored_name)
        with open(out_path, "wb") as f:
            f.write(content)
        meta = build_proof_metadata(proof_id, stored_name, original_name, content, user)
        # AM-012: satu lock untuk semua penulis ledger (salinan per request -> tanpa lock = lost update).
        async with _PAYMENTS_DB_LOCK:
            db = load_payments_db()
            db.setdefault("proofs", {})[proof_id] = meta
            save_payments_db(db)
            append_audit_log(user, "payments_finance_proof_upload", "proof", {"proof_id": proof_id, "stored_filename": stored_name, "size": len(content)})
            return JSONResponse({"ok": True, "proof": meta})
    except ValueError as e:
        return JSONResponse(status_code=400, content={"ok": False, "error": str(e)})
    except Exception as e:
        append_error_log("payments_finance_proof_upload", e, {"user": user})
        return JSONResponse(status_code=500, content={"ok": False, "error": "Gagal menyimpan bukti transfer."})

@router.post("/payments/finance/rinci-potongan")
async def payments_finance_rinci_potongan(request: Request):
    """Owner 16 Des 2026: Finance mengubah PEMBAGIAN potongan (klaim / pembelian) satu pengajuan LPB yang belum terposting, tanpa
    Ajukan Ulang. Total potongan, nilai bayar, dan nomor SPPD tidak berubah; hanya akun diskon pelunasan di Accurate.
    CBD (uangnya sudah keluar sebelum LPB datang): TOTAL potongan juga boleh diisi di sini untuk menjelaskan tagihan LPB yang lebih
    besar dari transfer; nilai bayar dan SPPD tetap, dan posting tetap menuntut LPB = transfer + potongan (lib/finance-ui bagiCbd)."""
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    if not (user_has_permission(user, "finance", "update") and user_has_permission(user, "finance", "post_accurate")):
        return JSONResponse(status_code=403, content={"ok": False, "error": "Forbidden"})
    if not validate_csrf_request(request, request.headers.get("X-CSRF-Token", "")):
        return JSONResponse(status_code=403, content={"ok": False, "error": "CSRF token invalid"})
    try:
        payload = await request.json()
    except Exception:
        payload = None
    payload = payload if isinstance(payload, dict) else {}
    submission_id, draft_id = s(payload.get("submission_id", "")), s(payload.get("draft_id", ""))
    principle = s(payload.get("principle", ""))
    tipe = "CBD" if normalize_pengajuan_type(payload.get("tipe_pengajuan", "")) == "CBD" else "LPB"
    if not submission_id or not principle or not isinstance(payload.get("potongan_rinci"), dict):
        return JSONResponse(status_code=400, content={"ok": False, "error": "Pengajuan atau pembagian potongan tidak disebut."})
    # ponytail: posting yang SEDANG dikirim hanya diketahui server Next, bukan ledger ini; tab pengirim membaca ulang pengajuan tepat
    # sebelum kirim (bedaPengajuan), jadi sisa celahnya = detik saat Accurate menjawab (catatan pembagian berbeda, uang tidak).
    async with _PAYMENTS_DB_LOCK:
        db = load_payments_db()
        recs = [r for r in db.get("lpb", {}).values()
                if s(r.get("submission_id", "")) == submission_id and s(r.get("draft_id", "")) == draft_id
                and s(r.get("principle", "")).upper() == principle.upper()
                and normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB")) == tipe]
        if not recs:
            return JSONResponse(status_code=404, content={"ok": False, "error": f"Pengajuan {tipe} tidak ditemukan; muat ulang."})
        if any(effective_post_status(r) in ("posted", "unknown") for r in recs):
            return JSONResponse(status_code=409, content={"ok": False, "error": "Pengajuan ini sudah atau mungkin sudah terposting di Accurate; pembagian potongan tidak bisa diubah."})
        if any(s(r.get("status_pembayaran", "")) == "Ajukan Ulang" for r in recs):
            return JSONResponse(status_code=409, content={"ok": False, "error": "Pengajuan ini sudah dikembalikan ke Pembayaran; ubah potongannya di keranjang."})
        potongan = [max(parse_number_id(r.get("potongan", 0)), 0.0) for r in recs]
        sebelum: Dict[str, float] = {}
        for r, pot in zip(recs, potongan):
            for k, v in _rinci_potongan(r, pot).items():
                sebelum[k] = sebelum.get(k, 0.0) + v
        total = sum(potongan)
        if tipe == "LPB" and not total > 0:
            return JSONResponse(status_code=400, content={"ok": False, "error": "Pengajuan ini tanpa potongan."})
        try:
            if tipe == "CBD":
                total = round(sum(parse_number_strict(v, "Potongan") for v in payload["potongan_rinci"].values()), 2)
            rinci = _baca_rinci_potongan({"potongan_rinci": payload["potongan_rinci"]}, total, principle)
        except ValueError as ve:
            return JSONResponse(status_code=400, content={"ok": False, "error": str(ve)})
        if tipe == "CBD":  # dilunasi per pengajuan, jadi seluruh potongannya cukup dicatat di satu rekaman
            potongan = [total] + [0.0] * (len(recs) - 1)
            for r, pot in zip(recs, potongan):
                r["potongan"] = pot
        for r, bagian in zip(recs, _bagi_rinci_potongan(rinci, potongan)):
            r["potongan_rinci"] = bagian
            r.pop("jenis_potongan", None)
        save_payments_db(db)
    append_audit_log(user, "payments_finance_rinci_potongan", "submission",
                     {"submission_id": submission_id, "principle": principle, "total": total, "sebelum": sebelum, "sesudah": rinci})
    return JSONResponse({"ok": True, "updated": len(recs), "potongan_rinci": rinci})


@router.post("/payments/finance/update")
async def payments_finance_update(request: Request):
    user = get_current_user(request)
    if not user:
        return JSONResponse(status_code=401, content={"ok": False, "error": "Unauthorized"})
    # S6-0e butir 7 (paritas dengan route Next /resolve): pemegang finance.resolve_unknown TANPA finance.update boleh
    # menuntaskan ledger untuk posting TIDAK PASTI saja — dulu attempt server selesai tetapi ledger 403 (terbelah).
    # S7-1c (PK-2): jalur ubah umum = finance.update ∧ finance.transfer; jalur resolve_only tetap (finance.resolve_unknown).
    can_update = user_has_permission(user, "finance", "update") and user_has_permission(user, "finance", "transfer")
    resolve_only = not can_update and user_has_permission(user, "finance", "resolve_unknown")
    if not can_update and not resolve_only:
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
    if not items:
        return JSONResponse(status_code=400, content={"ok": False, "error": "Data finance yang akan diupdate tidak boleh kosong."})
    resolve_only_error = ("Tanpa finance.update + finance.transfer hanya boleh menyelesaikan posting TIDAK PASTI: status Sudah Transfer, "
                          "hasil posted/failed, dan catatan pemeriksaan minimal 15 karakter.")
    if resolve_only and any(not isinstance(it, dict) or s(it.get("status_pembayaran", "")) != "Sudah Transfer"
                            or s(it.get("accurate_post_status", "")) not in ("posted", "failed")
                            or len(s(it.get("resolution_note", ""))) < 15 for it in items):
        return JSONResponse(status_code=403, content={"ok": False, "error": resolve_only_error})
    # AM-014: load..save di bawah lock yang sama dengan route payments; dulu tanpa lock, save
    # payments dari worker thread bisa menimpa status posting yang baru ditulis di sini.
    async with _PAYMENTS_DB_LOCK:
        db = load_payments_db()
        updated_count = 0
        for item in items:
            no = normalize_lpb_no(s(item.get("no_lpb", "")))
            status = s(item.get("status_pembayaran", ""))
            principle = s(item.get("principle", "")).upper()
            tipe_pengajuan = normalize_pengajuan_type(item.get("tipe_pengajuan", ""))
            date_filter = s(item.get("date", ""))
            submission_id = s(item.get("submission_id", ""))
            draft_id = s(item.get("draft_id", ""))
            if status not in ["Belum Transfer", "Sudah Transfer", "Ajukan Ulang"]:
                continue
            transfer_date = _normalize_yyyy_mm_dd(s(item.get("transfer_date", "")))
            proof_id = s(item.get("proof_id", ""))
            proof_meta = db.get("proofs", {}).get(proof_id, {}) if proof_id else {}
            accurate_post_status = s(item.get("accurate_post_status", ""))
            # AM-014: "unknown" = Accurate mungkin sudah menyimpan (timeout/non-JSON/gateway). Status
            # tak dikenal DITOLAK — dulu dipaksa "failed", yang membuka tombol posting ulang.
            if accurate_post_status not in ["", "posted", "failed", "skipped", "unknown"]:
                return JSONResponse(status_code=400, content={"ok": False, "error": f"Status posting Accurate tidak dikenal: {accurate_post_status}"})
            resolution_note = s(item.get("resolution_note", ""))
            if status == "Sudah Transfer" and not resolve_only:
                if not transfer_date:
                    return JSONResponse(status_code=400, content={"ok": False, "error": "Tanggal transfer wajib diisi untuk status Sudah Transfer."})
                if not proof_id or not isinstance(proof_meta, dict) or not proof_meta:
                    return JSONResponse(status_code=400, content={"ok": False, "error": "Bukti transfer wajib diupload sebelum status Sudah Transfer."})

            def never_submitted(rec: Dict[str, Any]) -> bool:
                """Belum pernah diajukan dari Pembayaran: tanpa pengajuan, tanpa jam ajuan, status transfer masih kosong.
                Owner 17 Nov 2026: rekaman seperti ini bukan urusan Finance — dulu jalur `no_lpb` bisa menandainya
                "Sudah Transfer", dan jalur `principle` tanpa saringan ikut menyapunya."""
                return not (s(rec.get("submission_id", "")) or s(rec.get("submitted_at", "")) or s(rec.get("status_pembayaran", "")))

            def post_status_conflict(rec: Dict[str, Any]) -> Optional[str]:
                """posted final dari layar ini; unknown hanya keluar lewat catatan penyelesaian."""
                current = effective_post_status(rec)  # "failed" lama bergalat ambigu = unknown (tinjauan S6-0a)
                if status != "Sudah Transfer":
                    # BL-49 (S6-0e): yang sudah/mungkin sudah terposting tidak dikembalikan ke Pembayaran — mengajukan
                    # ulang rekaman itu = membayar dua kali. "failed" berpesan jelas tetap boleh (owner 9 Okt).
                    if current == "posted":
                        no = s(rec.get('accurate_purchase_payment_number', '')) or s(rec.get('accurate_purchase_payment_id', ''))
                        return f"LPB {s(rec.get('no_lpb', ''))} sudah terposting di Accurate ({no}); status tidak bisa dikembalikan ke {status}."
                    if current == "unknown":
                        return (f"Posting Accurate LPB {s(rec.get('no_lpb', ''))} TIDAK PASTI; selesaikan dulu (periksa Accurate) "
                                f"sebelum mengembalikan ke {status}.")
                    if status == "Ajukan Ulang" and normalize_pengajuan_type(rec.get("tipe_pengajuan", "LPB")) == "CBD":
                        # Owner 16 Des 2026: uang CBD bisa sudah keluar jauh sebelum postingnya; mengajukannya ulang = membayar dua kali.
                        if s(rec.get("status_pembayaran", "")).lower() == "sudah transfer":
                            return "CBD ini sudah ditandai ditransfer. Bila uangnya ternyata tidak keluar, tandai Belum transfer dulu, baru dikembalikan ke Pembayaran."
                        grup = kelompok_cbd(db).get((s(rec.get("submission_id", "")), s(rec.get("principle", "")).upper()), {})
                        if grup.get("lpb"):
                            return f"CBD ini masih terhubung ke {len(grup['lpb'])} LPB; lepas hubungannya dulu, baru dikembalikan ke Pembayaran."
                    return None
                if current == "posted":
                    return f"LPB {s(rec.get('no_lpb', ''))} sudah posted ke Accurate ({s(rec.get('accurate_purchase_payment_number', '')) or s(rec.get('accurate_purchase_payment_id', ''))}); status tidak bisa diubah dari sini."
                if current == "unknown" and accurate_post_status != "unknown":
                    # D-14 (owner 2026-09-30): keluar dari unknown = menyelesaikan posting tidak pasti -> hanya
                    # Finance (finance.resolve_unknown), sama dengan /api/finance/purchase-payment/resolve. Tanpa ini
                    # unknown lama (tanpa attempt server) bisa diselesaikan pemegang finance.update saja.
                    if not user_has_permission(user, "finance", "resolve_unknown"):
                        return "Penyelesaian status posting TIDAK PASTI hanya untuk kewenangan Finance (finance.resolve_unknown)."
                    # Review #3: keluar dari unknown hanya ke posted/failed yang EKSPLISIT dengan catatan
                    # pemeriksaan yang bermakna — bukan string kosong/sekadar isi.
                    if accurate_post_status not in ("posted", "failed") or len(resolution_note) < 15:
                        return f"Status posting LPB {s(rec.get('no_lpb', ''))} TIDAK PASTI: cek purchase-payment di Accurate, lalu selesaikan sebagai posted/failed dengan catatan pemeriksaan."
                return None

            def apply_finance_update(rec: Dict[str, Any]) -> None:
                nonlocal updated_count
                previous_post_status = effective_post_status(rec)
                rec["status_pembayaran"] = status
                if status == "Sudah Transfer":
                    if previous_post_status == "unknown" and accurate_post_status != "unknown":
                        # Atestasi MANUSIA, bukan verifikasi provider — dilabeli agar tidak menyamar.
                        rec["accurate_post_resolution"] = {
                            "from": "unknown", "to": accurate_post_status, "source": "manual_attestation",
                            "by": user, "at": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S"), "note": resolution_note[:500],
                            # Bukti yang membuatnya unknown TIDAK dihapus oleh penyelesaian (review #3).
                            "previous": {
                                "error": s(rec.get("accurate_post_error", "")),
                                "response": rec.get("accurate_post_response", {}),
                                "digest": s(rec.get("accurate_payload_digest", "")),
                                "posted_by": s(rec.get("accurate_posted_by", "")),
                            },
                        }
                    if not resolve_only:  # penyelesai tanpa finance.update tidak mengubah data transfer/bukti
                        rec["transfer_date"] = transfer_date
                        rec["proof_id"] = proof_id
                        rec["transfer_proof"] = proof_meta
                    rec["accurate_post_status"] = accurate_post_status or "skipped"
                    rec["accurate_post_error"] = s(item.get("accurate_post_error", ""))
                    rec["accurate_purchase_payment_number"] = s(item.get("accurate_purchase_payment_number", ""))
                    rec["accurate_purchase_payment_id"] = s(item.get("accurate_purchase_payment_id", ""))
                    rec["accurate_post_response"] = item.get("accurate_post_response", {})
                    rec["accurate_payload_digest"] = s(item.get("accurate_payload_digest", ""))
                    rec["accurate_posted_at"] = pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S") if rec["accurate_post_status"] == "posted" else s(rec.get("accurate_posted_at", ""))
                    rec["accurate_posted_by"] = user if rec["accurate_post_status"] == "posted" else s(rec.get("accurate_posted_by", ""))
                updated_count += 1

            def resolve_only_denied(rec: Dict[str, Any]) -> bool:
                # Penyelesai tanpa finance.update hanya menuntaskan posting rekaman yang SUDAH bertanda transfer dengan
                # tanggal & bukti (putaran 2 butir 3) — tidak bisa menjadikan rekaman "Sudah Transfer" tanpa bukti.
                return resolve_only and (
                    effective_post_status(rec) != "unknown"
                    or s(rec.get("status_pembayaran", "")).lower() != "sudah transfer"
                    or not s(rec.get("transfer_date", ""))
                    or not s(rec.get("proof_id", ""))
                )

            if no and no in db.get("lpb", {}):
                if resolve_only_denied(db["lpb"][no]):
                    return JSONResponse(status_code=403, content={"ok": False, "error": resolve_only_error})
                if never_submitted(db["lpb"][no]):
                    return JSONResponse(status_code=409, content={"ok": False, "error": f"LPB {no} belum pernah diajukan dari Pembayaran; ajukan dulu sebelum mengubah status transfer."})
                conflict = post_status_conflict(db["lpb"][no])
                if conflict:
                    return JSONResponse(status_code=409, content={"ok": False, "error": conflict})
                apply_finance_update(db["lpb"][no])
                continue
            if principle:
                for k, r in db.get("lpb", {}).items():
                    if never_submitted(r):
                        continue
                    submitted_at = s(r.get("submitted_at", ""))
                    submitted_date = _normalize_yyyy_mm_dd(submitted_at.split(" ")[0]) if submitted_at else ""
                    target_date = _normalize_yyyy_mm_dd(s(r.get("target_payment_date", ""))) or submitted_date
                    if date_filter and target_date != date_filter:
                        continue
                    if submission_id and s(r.get("submission_id", "")) != submission_id:
                        continue
                    if draft_id and s(r.get("draft_id", "")) != draft_id:
                        continue
                    if tipe_pengajuan and normalize_pengajuan_type(r.get("tipe_pengajuan", "LPB")) != tipe_pengajuan:
                        continue
                    if s(r.get("principle", "")).upper() == principle:
                        if resolve_only_denied(db["lpb"][k]):
                            return JSONResponse(status_code=403, content={"ok": False, "error": resolve_only_error})
                        conflict = post_status_conflict(db["lpb"][k])
                        if conflict:
                            return JSONResponse(status_code=409, content={"ok": False, "error": conflict})
                        apply_finance_update(db["lpb"][k])
        if updated_count <= 0:
            return JSONResponse(status_code=404, content={"ok": False, "error": "Tidak ada data finance yang cocok untuk diupdate."})
        save_payments_db(db)
        append_audit_log(user, "payments_finance_update", "lpb", {"count": updated_count, "items": len(items)})
        return JSONResponse({"ok": True, "updated": updated_count})

