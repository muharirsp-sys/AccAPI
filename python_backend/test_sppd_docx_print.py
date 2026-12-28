"""Tujuan: Self-check cetak Word SPPD Bank Panin siap print A4 tanpa sunting + Tes unduh contoh + Buat ulang Word SPPD.
Caller: `python test_sppd_docx_print.py` via run_checks.py. Dependensi: shared (render_sppd_docx), routers.sppd, routers.payments.
Main Functions: main; assert (1) render 1/3/15 penerima (nama PT sangat panjang, rekening berawalan 00): ZIP & semua XML utuh,
  0 highlight, 0 proofErr, 0 tab ekor sesudah nilai, paraId unik, urutan w:pPr sah, keepNext/keepLines per penerima dan pada blok
  tanda tangan, pindah halaman manual hanya tiap items_per_page dan hanya bila masih ada penerima, A4 + kop utuh, tanggal/huruf
  sesuai templat; (2) GET /payments/sppd/preview-docx tidak mengubah last_sequence maupun payments.json; (3) Buat ulang Word SPPD
  memakai sppd_no ASLI tanpa menaikkan urutan, tanggal terbit asli, rekening master terkini; (4) unduhan .docx bernama nomor SPPD,
  Content-Type Word, Cache-Control no-store; (5) SPPD TRF dengan rekening kosong ditolak sebelum nomor terpakai, DF lolos;
  (6) pencocok rekening: master berformat "PT." (Des 2026) cocok persis tanpa tanda baca, GT/MT tetap beda, baris master yang
  hanya beda tanda baca = ambigu (bukan "matched" tanpa data); (7) VA per transaksi (Forisa MT, KETERANGAN "VA PER TRANSAKSI"):
  TRF ditolak, No. VA wajib/angka/tidak kembar/tidak bentrok, potongan ditolak, SPPD satu blok per VA tanpa nomor master,
  No. VA tersimpan, buat ulang memuat VA yang sama; URC (VA tetap): VA yang sama boleh diajukan berkali-kali; (8) /payments/finance/data nilai_transfer (dasar kelebihan bayar di Accurate) =
  jumlah "Rp …" yang benar-benar tercetak di suratnya, per principal dan per No. VA, termasuk ujung ,50; Non Panin tanpa kunci itu.
Side Effects: file sementara di direktori temp saja.
Geometri cetak (posisi titik dua/nilai di Word) diperiksa manual lewat Word 16 + PDF; uji ini mengunci XML yang menghasilkannya.
"""
import io
import json
import os
import re
import tempfile
import zipfile
import xml.etree.ElementTree as ET

TMP = tempfile.mkdtemp(prefix="sppd-docx-")
DB_PATH = os.path.join(TMP, "payments.json")
FILES = os.path.join(TMP, "files")
os.environ["PAYMENTS_DB_PATH"] = DB_PATH
os.environ["PAYMENTS_FILES_DIR"] = FILES
os.environ["BANK_DATA_PATH"] = os.path.join(TMP, "rekening.xlsx")
os.environ["AUDIT_LOG_PATH"] = os.path.join(TMP, "audit.jsonl")
os.environ["ERROR_LOG_PATH"] = os.path.join(TMP, "error.jsonl")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import shared  # noqa: E402
from routers import finance, payments, sppd  # noqa: E402

payments.wita_now = lambda: shared.pd.Timestamp("2026-12-09 09:00")  # tanggal bayar SPPD dibatasi 60 hari dari hari ini
payments.baca_status_faktur = lambda **k: {"faktur": [], "pembayaran": {}}  # tanpa Next: tidak ada LPB lunas

pd = shared.pd
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
W14 = "{http://schemas.microsoft.com/office/word/2010/wordml}"
SPACE = "{http://www.w3.org/XML/1998/namespace}space"
NO = "032/SPA/PDSB/VIII/2026"


def local(el):
    return el.tag.rsplit("}", 1)[-1]


def text(p):
    return "".join(t.text or "" for t in p.iter(f"{W}t"))


def ppr_names(p):
    ppr = p.find(f"{W}pPr")
    return [local(c) for c in ppr] if ppr is not None else []


def render(n, ipp=7, no=NO, items=None):
    out = os.path.join(TMP, f"r{n}_{ipp}.docx")
    shared.render_sppd_docx(shared.SPPD_TEMPLATE_PATH, out, pd.Timestamp("2026-08-31"), no,
                            items if items is not None else shared.sppd_contoh_items(n), {"items_per_page": ipp})
    return out


def check_render(n, ipp=7):
    path = render(n, ipp)
    with zipfile.ZipFile(path) as z, zipfile.ZipFile(shared.SPPD_TEMPLATE_PATH) as tpl:
        assert z.testzip() is None, "ZIP rusak"
        assert sorted(z.namelist()) == sorted(tpl.namelist()), "bagian paket berubah"
        for name in z.namelist():
            if name.endswith(".xml") or name.endswith(".rels"):
                ET.fromstring(z.read(name))  # XML sah
            if name != "word/document.xml":
                assert z.read(name) == tpl.read(name), f"{name} ikut berubah (kop/styles/numbering harus utuh)"
        xml = z.read("word/document.xml")
        ids = re.findall(rb'w14:paraId="([0-9A-F]{8})"', xml)
        for name in z.namelist():
            if name.startswith("word/") and name != "word/document.xml":
                ids += re.findall(rb'w14:paraId="([0-9A-Fa-f]{8})"', z.read(name))
    assert len(ids) == len(set(ids)), "w14:paraId ganda"
    assert all(int(i, 16) < 0x80000000 for i in ids), "paraId di luar rentang sah"
    assert b"<w:highlight" not in xml and b"w:highlight" not in xml, "sisa highlight kuning"
    assert b"proofErr" not in xml, "proofErr tersisa"
    assert set(re.findall(rb'<w:color w:val="([0-9A-Fa-f]+)"', xml)) <= {b"000000"}, "warna selain hitam"
    assert set(re.findall(rb'<w:sz w:val="(\d+)"', xml)) == {b"22"}, "ukuran huruf bukan 11 pt"
    assert set(re.findall(rb'w:ascii="([^"]+)"', xml)) == {b"Calibri"}, "huruf bukan Calibri"
    assert b'<w:pgSz w:w="11906" w:h="16838"' in xml, "kertas bukan A4"
    assert b"headerReference" in xml, "kop surat lepas"
    assert b'w:type="page"' not in xml, "paragraf page break manual (baris kosong di atas halaman)"

    root = ET.fromstring(xml)
    body = root.find(f"{W}body")
    paras = body.findall(f"{W}p")
    texts = [text(p) for p in paras]
    order = shared._PPR_ORDER
    for p in paras:
        names = [x for x in ppr_names(p) if x in order]
        assert names == sorted(names, key=order.index), f"urutan w:pPr tidak sah: {names}"

    assert "Makassar, 31 Agustus 2026" in texts, "tanggal surat / spasi sesudah koma hilang"
    makassar = paras[texts.index("Makassar, 31 Agustus 2026")]
    assert all(t.get(SPACE) == "preserve" for t in makassar.iter(f"{W}t") if (t.text or "").endswith(" ")), "spasi ekor tanpa preserve"
    assert f"Nomor : {NO}" in [t.replace("\t", "") for t in texts] or any(t.endswith(f": {NO}") for t in texts), "nomor SPPD"
    assert any("Jaminan tertanggal 19 Februari 2026" in t for t in texts), "tanggal jaminan"
    assert any(t.rstrip().endswith("yaitu tanggal 28 Februari 2027") for t in texts), "jatuh tempo: 31 Agu + 6 bln, tanpa huruf besar (owner 14 Des 2026)"
    for label in ("Nomor", "Kepada", "Perihal"):
        p = next(p for p, t in zip(paras, texts) if t.startswith(label))
        assert p.find(f"{W}pPr/{W}jc").get(f"{W}val") == "left", f"{label} masih rata kiri-kanan"
    kami = next(p for p, t in zip(paras, texts) if t.startswith("Kami menyatakan"))
    assert kami.find(f"{W}pPr/{W}jc").get(f"{W}val") == "both", "narasi surat harus tetap rata kiri-kanan"

    banks = [i for i, p in enumerate(paras) if p.find(f"{W}pPr/{W}numPr") is not None]
    assert len(banks) == n, f"{len(banks)} baris Bank bernomor untuk {n} penerima"
    assert all(paras[i].find(f"{W}pPr/{W}numPr/{W}numId").get(f"{W}val") == "17" for i in banks), "numId templat hilang (nomor tidak berlanjut)"
    items = shared.sppd_contoh_items(n)
    breaks = []
    for k, i in enumerate(banks):
        group = paras[i:i + 4]
        gt = [text(p) for p in group]
        assert [g.split(":")[0].strip() for g in gt] ==["Bank", "Nomor Rekening", "Atas Nama", "Sejumlah"], gt
        expected = (items[k]["bank"], items[k]["rekening"], items[k]["penerima"], f"Rp {shared.format_idr(items[k]['amount'])}")
        for g, val in zip(gt, expected):
            assert g.endswith(f": {val}"), (g, val)
        assert items[k]["rekening"].startswith("00") and gt[1].endswith(": " + items[k]["rekening"]), "nol depan rekening hilang"
        for j, p in enumerate(group):
            names = ppr_names(p)
            assert "keepLines" in names, f"penerima {k + 1} baris {j} tanpa keepLines"
            assert ("keepNext" in names) == (j < 3), f"penerima {k + 1} baris {j} keepNext salah"
            assert p.find(f"{W}pPr/{W}jc").get(f"{W}val") == "left", "baris rekening masih rata kiri-kanan"
            runs = [c for c in p if local(c) == "r"]
            colon_run = max(idx for idx, r in enumerate(runs) if ":" in text(r))
            assert not any(r.find(f"{W}tab") is not None for r in runs[colon_run + 1:]), f"tab ekor sesudah nilai: {gt[j]!r}"
            assert any(r.find(f"{W}tab") is not None for r in runs[:colon_run]), "tab pemisah sebelum titik dua hilang"
            if j > 0:
                ind = p.find(f"{W}pPr/{W}ind")
                assert ind.get(f"{W}left") == "2988" and ind.get(f"{W}hanging") == "2268", "baris terlipat tidak sejajar nilai"
                assert [t.get(f"{W}pos") for t in p.find(f"{W}pPr/{W}tabs")] == ["2160", "2880"], "tab eksplisit titik dua"
        if "pageBreakBefore" in ppr_names(group[0]):
            breaks.append(k)
    assert breaks == [k for k in range(1, n) if k % ipp == 0], f"pindah halaman manual di {breaks} (per halaman {ipp})"

    hormat = next(i for i, t in enumerate(texts) if t.startswith("Hormat kami"))
    closing = max(i for i in range(hormat) if texts[i].strip())
    last = max(i for i, t in enumerate(texts) if t.strip())
    assert texts[closing].startswith("Surat Instruksi ini"), texts[closing]
    assert texts[last].replace(" ", "") == "YonriTjanlisan", texts[last]
    for i in range(closing, last + 1):
        names = ppr_names(paras[i])
        assert "keepLines" in names and (("keepNext" in names) == (i < last)), f"rantai tanda tangan putus di {texts[i]!r}"
    assert local(list(body)[-2]) == "p" and list(body)[-2] is paras[last], "ada paragraf sesudah tanda tangan (halaman kosong)"
    assert not texts[banks[-1] + 4].strip() and texts[banks[-1] + 5].startswith("Kami menyatakan"), "jarak sebelum 'Kami menyatakan' hilang"
    # Deterministik: render ulang input yang sama = XML sama (Buat ulang Word tidak mengacak isi).
    with zipfile.ZipFile(render(n, ipp)) as z2:
        assert z2.read("word/document.xml") == xml, "render tidak deterministik"


def seed_bank(rows):
    buf = io.BytesIO()
    pd.DataFrame(rows).to_excel(buf, index=False)
    with open(shared.BANK_DATA_PATH, "wb") as f:
        f.write(buf.getvalue())


def write_db(obj):
    with open(DB_PATH, "w", encoding="utf-8") as f:
        json.dump(obj, f)


def check_preview_endpoint():
    allow = {"sppd.view"}
    sppd.get_current_user = lambda request: "betterauth|admin|adm@x.test"
    sppd.user_has_permission = lambda user, module, action: f"{module}.{action}" in allow
    app = FastAPI()
    app.include_router(sppd.router)
    client = TestClient(app)
    write_db({"lpb": {}, "sppd_settings": {"last_sequence": 31, "sequence_year": 2026, "items_per_page": 7}})
    before = open(DB_PATH, "rb").read()
    for halaman, ipp, n in (("1", "4", 3), ("multi", "4", 9)):
        r = client.get(f"/payments/sppd/preview-docx?halaman={halaman}&date=2026-12-09&items_per_page={ipp}&fixed_jaminan_date=2026-11-01"
                       "&maturity_months=3&number_template=%7Bseq%3A03d%7D%2FSPA%2FPDSB%2F%7Broman_month%7D%2F%7Byear%7D")
        assert r.status_code == 200, r.text[:200]
        assert r.headers["content-type"].startswith(shared.DOCX_MIME), r.headers["content-type"]
        assert r.headers["cache-control"] == "no-store"
        assert "CONTOH_SPPD" in r.headers["content-disposition"] and "032-SPA-PDSB-XII-2026" in r.headers["content-disposition"], r.headers
        assert r.headers["x-sppd-items"] == str(n), r.headers["x-sppd-items"]
        with zipfile.ZipFile(io.BytesIO(r.content)) as z:
            xml = z.read("word/document.xml").decode("utf-8")
        assert "CONTOH-032/SPA/PDSB/XII/2026" in xml, "nomor contoh harus bertanda CONTOH dan memakai nomor berikutnya"
        assert "1 November 2026" in xml and "9 Maret 2027" in xml, "setelan di layar (jaminan, jatuh tempo) tidak dipakai"
        assert len(re.findall(r"<w:pageBreakBefore\s*/>", xml)) == (n - 1) // int(ipp)
    assert open(DB_PATH, "rb").read() == before, "pratinjau menulis payments.json"
    assert shared.load_payments_db()["sppd_settings"]["last_sequence"] == 31, "pratinjau menaikkan last_sequence"
    assert client.get("/payments/sppd/preview-docx?halaman=99").status_code == 400
    assert client.get("/payments/sppd/preview-docx?date=bukan-tanggal").status_code == 400
    allow.clear()
    assert client.get("/payments/sppd/preview-docx").status_code == 403


def lpb(no, principle="PT UJI"):
    return {"principle": principle, "tipe_pengajuan": "LPB", "no_lpb": no, "tgl_setor": "2026-09-02", "tgl_invoice": "2026-09-01",
            "jt_invoice": "2026-09-30", "invoice_no": f"INV-{no}", "nilai_invoice": 222019003}


def check_submit_and_regenerate():
    allow = {"payments.view", "payments.edit", "payments.create", "payments.submit", "sppd.generate", "sppd.download"}
    payments.get_current_user = lambda request: "betterauth|admin|adm@x.test"
    payments.user_has_permission = lambda user, module, action: f"{module}.{action}" in allow
    payments.validate_csrf_request = lambda request, token: True
    app = FastAPI()
    app.include_router(payments.router)
    client = TestClient(app)
    seed_bank([
        {"PRINCIPLE": "PT UJI", "NAMA BANK": "Bank Central Asia", "NOMOR REKENING": "0012345678", "NAMA PENERIMA": "PT Uji Typo"},
        {"PRINCIPLE": "PT KOSONG", "NAMA BANK": "BCA", "NOMOR REKENING": "", "NAMA PENERIMA": "PT Kosong"},
    ])
    write_db({"lpb": {"L1": lpb("L1"), "K1": lpb("K1", "PT KOSONG"), "K2": lpb("K2", "PT KOSONG"), "N1": lpb("N1")},
              "sppd_settings": {"last_sequence": 10, "fixed_jaminan_date": "2026-02-19", "maturity_months": 6, "items_per_page": 7}})

    def submit(rid, jenis, method="BANK_PANIN"):
        r = client.post("/payments/cart/create", json={"method": method, "record_ids": [rid], "target_payment_date": "2026-12-10"})
        assert r.status_code == 200, r.text[:300]
        group = f"{'PT KOSONG' if rid.startswith('K') else 'PT UJI'}||LPB"
        return client.post("/payments/cart/submit", json={"draft_id": r.json()["draft_id"], "items": [{"group_key": group, "jenis_pembayaran": jenis, "potongan": 0}]})

    # Surat bolong: TRF dengan nomor rekening kosong ditolak SEBELUM nomor terpakai.
    r = submit("K1", "TRF")
    assert r.status_code == 400 and "kosong" in r.json()["error"], r.text[:300]
    assert shared.load_payments_db()["sppd_settings"]["last_sequence"] == 10, "nomor SPPD terpakai oleh pengajuan yang ditolak"
    # Salah ketik tanggal bayar ditolak SEBELUM nomor terpakai: surat 2062 akan memindahkan urutan nomor ke tahun itu.
    draf = client.post("/payments/cart/create", json={"method": "BANK_PANIN", "record_ids": ["L1"], "target_payment_date": "2026-12-10"}).json()["draft_id"]
    for tgl, pesan in (("2062-12-10", "60 hari"), ("2025-12-10", "60 hari"), ("0002-12-10", "tidak terbaca")):
        r = client.post("/payments/cart/submit", json={"draft_id": draf, "target_payment_date": tgl, "items": [{"group_key": "PT UJI||LPB", "jenis_pembayaran": "TRF", "potongan": 0}]})
        assert r.status_code == 400 and pesan in r.json()["error"], (tgl, r.text[:300])
    assert shared.load_payments_db()["sppd_settings"]["last_sequence"] == 10
    assert submit("K2", "DF").status_code == 200, "DF memang tanpa nomor rekening; harus lolos"

    r = submit("L1", "TRF")
    assert r.status_code == 200, r.text[:300]
    sid = r.json()["submission_id"]
    db = shared.load_payments_db()
    sub = db["submissions"][sid]
    no = sub["sppd_no"]
    assert no.startswith("012/") and db["sppd_settings"]["last_sequence"] == 12, (no, db["sppd_settings"])
    # Owner 16 Des 2026: surat bertanggal BAYAR (bukan tanggal dibuat); bulan nomor dan jatuh tempo bank ikut.
    assert sub["sppd_date"] == "2026-12-10" and no == "012/SPA/PDSB/XII/2026" and sub["sppd_items"][0]["penerima"] == "PT Uji Typo", sub
    with zipfile.ZipFile(os.path.join(FILES, f"sppd_{sid}.docx")) as z:
        surat = z.read("word/document.xml").decode("utf-8")
    assert "10 Desember 2026" in surat and "10 Juni 2027" in surat, "tanggal surat / jatuh tempo bukan dari tanggal bayar"
    assert sub["sppd_settings_used"] == {"fixed_jaminan_date": "2026-02-19", "maturity_months": 6, "items_per_page": 7}

    # Unduhan: nama bernomor SPPD, Content-Type Word, no-store.
    r = client.get(f"/payments/files/sppd_{sid}.docx")
    assert r.status_code == 200 and r.headers["content-type"].startswith(shared.DOCX_MIME), r.headers
    assert shared.sppd_nama_berkas(no) in r.headers["content-disposition"] and r.headers["cache-control"] == "no-store", r.headers
    assert shared.sppd_nama_berkas("032/SPA/PDSB/XII/2026") == "SPPD_032-SPA-PDSB-XII-2026.docx"

    # Surat yang terbit sebelum 16 Des 2026 bertanggal dibuat (sehari sebelum bayar): Buat ulang memakai tanggal bayar.
    db["submissions"][sid]["sppd_date"] = "2026-12-09"
    shared.save_payments_db(db)
    # Berkas hilang + typo penerima diperbaiki di master -> Buat ulang dengan nomor SAMA, urutan tidak naik.
    os.remove(os.path.join(FILES, f"sppd_{sid}.docx"))
    seed_bank([{"PRINCIPLE": "PT UJI", "NAMA BANK": "Bank Central Asia", "NOMOR REKENING": "0012345678", "NAMA PENERIMA": "PT Uji Sejahtera"}])
    r = client.post(f"/payments/submissions/{sid}/regenerate-sppd")
    assert r.status_code == 200, r.text[:300]
    body = r.json()
    assert body["sppd_no"] == no and body["sppd_date"] == "2026-12-10" and body["rincian_tercatat"] is True, body
    assert body["changes"] == [{"principle": "PT UJI", "field": "penerima", "old": "PT Uji Typo", "new": "PT Uji Sejahtera"}], body["changes"]
    db2 = shared.load_payments_db()
    assert db2["sppd_settings"]["last_sequence"] == 12, "Buat ulang menaikkan urutan SPPD"
    assert db2["submissions"][sid]["sppd_no"] == no and db2["lpb"]["L1"]["sppd_no"] == no
    assert db2["lpb"]["L1"]["status_pembayaran"] == "Belum Transfer" and db2["lpb"]["L1"]["nilai_pembayaran"] == 222019003
    with zipfile.ZipFile(os.path.join(FILES, f"sppd_{sid}.docx")) as z:
        xml = z.read("word/document.xml").decode("utf-8")
    assert f": {no}" in xml and "PT Uji Sejahtera" in xml and "PT Uji Typo" not in xml and "Rp 222.019.003" in xml
    assert "Makassar, </w:t>" in xml and "10 Desember 2026" in xml, "tanggal surat bukan tanggal bayar"
    # Nomor milik bulan lain (surat lama di akhir bulan): nomor tetap, tanggal terbit asli dipertahankan.
    db2["submissions"][sid].update({"target_payment_date": "2027-01-01", "sppd_date": "2026-12-31"})
    shared.save_payments_db(db2)
    assert client.post(f"/payments/submissions/{sid}/regenerate-sppd").json()["sppd_date"] == "2026-12-31"
    names = [f["url"] for f in db2["submissions"][sid]["files"]]
    assert names.count(f"/payments/files/sppd_{sid}.docx") == 1, names

    # Data lama (hasil restore: tanpa cart_items/sppd_date/sppd_items) tetap bisa dibuat ulang dari rekamannya.
    db2["submissions"]["OLD1"] = {"id": "OLD1", "created_at": "2026-10-09 10:00:00", "method": "BANK_PANIN", "record_ids": ["N1"],
                                  "files": [], "sppd_file": "", "sppd_no": "005/SPA/PDSB/X/2026", "cart_items": {}}
    db2["lpb"]["N1"].update({"submission_id": "OLD1", "sppd_no": "005/SPA/PDSB/X/2026", "status_pembayaran": "Belum Transfer",
                             "jenis_pembayaran": "TRF", "nilai_pembayaran": 1000000})
    shared.save_payments_db(db2)
    r = client.post("/payments/submissions/OLD1/regenerate-sppd")
    assert r.status_code == 200 and r.json()["settings_tercatat"] is False and r.json()["sppd_date"] == "2026-10-09", r.text[:300]
    assert r.json()["rincian_tercatat"] is False, "data lama tanpa cart_items harus ditandai (rincian dari rekaman)"
    assert shared.load_payments_db()["sppd_settings"]["last_sequence"] == 12
    assert client.get("/payments/submissions/OLD1").json()["data"]["files"][0]["name"] == "sppd_OLD1.docx"

    # Non Panin / tak ada / tanpa izin.
    db3 = shared.load_payments_db()
    db3["submissions"]["NP1"] = {"id": "NP1", "method": "NON_PANIN", "record_ids": [], "files": [], "sppd_no": "", "cart_items": {}}
    shared.save_payments_db(db3)
    assert client.post("/payments/submissions/NP1/regenerate-sppd").status_code == 409
    assert client.post("/payments/submissions/TIDAK-ADA/regenerate-sppd").status_code == 404
    allow.discard("sppd.download")
    assert client.post(f"/payments/submissions/{sid}/regenerate-sppd").status_code == 403
    assert shared.load_payments_db()["sppd_settings"]["last_sequence"] == 12


def check_matcher():
    from principle_matcher import build_normalized_key_map, find_best_match
    rows = {k.upper(): {"principle": k, "bank": "B", "rekening": r, "penerima": k} for k, r in (
        ("PT. FORISA NUSAPERSADA (GT)", ""), ("PT. FORISA NUSAPERSADA (MT)", "0000000002"), ("PT. KINO INDONESIA. Tbk", "001"),
        ("PT . MEGASURYA MAS", "0000000003"), ("PT. MEGASURYA MAS", "0000000004"), ("PT. URC INDONESIA (GT)", "0000000005"), ("PT. URC INDONESIA (MT)", ""))}
    nk = build_normalized_key_map(rows)
    cek = lambda n: (lambda i, st: ((i or {}).get("rekening"), st))(*find_best_match(n, rows, nk))
    assert cek("PT FORISA NUSAPERSADA (GT)") == ("", "matched"), cek("PT FORISA NUSAPERSADA (GT)")
    assert cek("PT FORISA NUSAPERSADA (MT)") == ("0000000002", "matched")
    assert cek("PT KINO INDONESIA .TBK") == ("001", "matched")
    for nama in ("PT MEGASURYA MAS", "MEGASURYA MAS", "PT URC INDONESIA", "URC INDONESIA", "PT FORISA NUSAPERSADA"):
        assert cek(nama) == (None, "ambiguous"), (nama, cek(nama))


def check_va_per_transaksi():
    allow = {"payments.view", "payments.edit", "payments.create", "payments.submit", "sppd.generate", "sppd.download"}
    payments.get_current_user = lambda request: "betterauth|admin|adm@x.test"
    payments.user_has_permission = lambda user, module, action: f"{module}.{action}" in allow
    payments.validate_csrf_request = lambda request, token: True
    client = TestClient(_app(payments.router))
    fmt = "PT. FORISA NUSAPERSADA (MT)"
    seed_bank([
        {"PRINCIPLE": fmt, "NAMA BANK": "BANK PERMATA", "NOMOR REKENING": "0000000009", "NAMA PENERIMA": "PT FORISA NUSAPERSADA", "KETERANGAN": "VA PER TRANSAKSI"},
        {"PRINCIPLE": "PT UJI", "NAMA BANK": "BCA", "NOMOR REKENING": "0000000001", "NAMA PENERIMA": "PT UJI", "KETERANGAN": "SESUAI"},
    ])
    f1, f2 = {**lpb("FRMT1", fmt), "nilai_invoice": 1000000}, {**lpb("FRMT2", fmt), "nilai_invoice": 2500000}
    write_db({"lpb": {"FRMT1": f1, "FRMT2": f2, "X": {**lpb("X"), "nomor_va": "8888000011112222"}},
              "sppd_settings": {"last_sequence": 20, "fixed_jaminan_date": "2026-02-19", "maturity_months": 6, "items_per_page": 7}})
    draft = client.post("/payments/cart/create", json={"method": "BANK_PANIN", "record_ids": ["FRMT1", "FRMT2"], "target_payment_date": "2026-12-10"}).json()["draft_id"]
    gk = f"{fmt}||LPB"

    def ajukan(jenis="VA", potongan=0, va=None):
        return client.post("/payments/cart/submit", json={"draft_id": draft, "items": [{"group_key": gk, "jenis_pembayaran": jenis, "potongan": potongan}],
                                                           **({"nomor_va": va} if va is not None else {})})
    for kasus, r, kode, kata in (
        ("TRF", ajukan("TRF"), 400, "virtual account"),
        ("VA kosong", ajukan(), 400, "No. VA wajib"),
        ("bukan angka", ajukan(va={"FRMT1": "12ab3456", "FRMT2": "80010000"}), 400, "digit"),
        ("potongan", ajukan(potongan=100, va={"FRMT1": "80010000", "FRMT2": "80020000"}), 400, "Potongan untuk jenis VA"),
        ("bentrok", ajukan(va={"FRMT1": "8888000011112222", "FRMT2": "80020000"}), 409, "sudah dipakai rekaman X"),
    ):
        assert r.status_code == kode and kata in r.json().get("error", ""), (kasus, r.status_code, r.text[:200])
    assert shared.load_payments_db()["sppd_settings"]["last_sequence"] == 20, "pengajuan VA yang ditolak memakai nomor SPPD"

    r = ajukan(va={"FRMT1": "8001 0000 0000 0001", "FRMT2": "8001-0000-0000-0002"})
    assert r.status_code == 200, r.text[:300]
    sid = r.json()["submission_id"]
    db = shared.load_payments_db()
    assert db["sppd_settings"]["last_sequence"] == 21
    assert db["lpb"]["FRMT1"]["nomor_va"] == "8001000000000001" and db["lpb"]["FRMT2"]["nomor_va"] == "8001000000000002"
    assert [(i["rekening"], i["amount"]) for i in db["submissions"][sid]["sppd_items"]] == [("8001000000000001", 1000000.0), ("8001000000000002", 2500000.0)]

    def isi():
        with zipfile.ZipFile(os.path.join(FILES, f"sppd_{sid}.docx")) as z:
            return z.read("word/document.xml").decode("utf-8")
    xml = isi()
    assert ": 8001000000000001" in xml and ": 8001000000000002" in xml and ": Rp 1.000.000" in xml and ": Rp 2.500.000" in xml
    assert "0000000009" not in xml, "nomor rekening master Forisa MT tidak boleh menjadi tujuan"
    # Owner 14 Des 2026: master HURUF BESAR ditulis seperti contoh surat ("Bank Permata", "PT Forisa Nusapersada").
    assert xml.count(": Bank Permata") == 2 and xml.count(": PT Forisa Nusapersada") == 2 and "BANK PERMATA" not in xml

    os.remove(os.path.join(FILES, f"sppd_{sid}.docx"))
    r = client.post(f"/payments/submissions/{sid}/regenerate-sppd")
    assert r.status_code == 200 and r.json()["changes"] == [] and r.json()["items"] == 2, r.text[:300]
    assert ": 8001000000000001" in isi() and ": 8001000000000002" in isi()
    assert shared.load_payments_db()["sppd_settings"]["last_sequence"] == 21
    # Owner 19 Des 2026: satu VA untuk beberapa invoice = satu transfer sebesar jumlahnya; VA yang sama di principal lain ditolak.
    db = shared.load_payments_db()
    db["lpb"].update({"FRMT3": {**lpb("FRMT3", fmt), "nilai_invoice": 1000000.4}, "FRMT4": {**lpb("FRMT4", fmt), "nilai_invoice": 2500000.2},
                      "FRMT5": lpb("FRMT5", fmt), "V1": lpb("V1")})
    shared.save_payments_db(db)

    def ajukan_va(ids, gks, va):
        d = client.post("/payments/cart/create", json={"method": "BANK_PANIN", "record_ids": ids, "target_payment_date": "2026-12-21"}).json()["draft_id"]
        return client.post("/payments/cart/submit", json={"draft_id": d, "items": [{"group_key": g, "jenis_pembayaran": "VA", "potongan": 0} for g in gks], "nomor_va": va})
    r = ajukan_va(["FRMT5", "V1"], [gk, "PT UJI||LPB"], {"FRMT5": "8001000000000005", "V1": "8001000000000005"})
    assert r.status_code == 400 and fmt in r.json()["error"] and "PT UJI" in r.json()["error"], r.text[:200]
    r = ajukan_va(["FRMT5"], [gk], {"FRMT5": "8001000000000001"})  # VA pengajuan yang sudah terbit
    assert r.status_code == 409 and "satu VA dibayar satu kali" in r.json()["error"], r.text[:200]
    assert shared.load_payments_db()["sppd_settings"]["last_sequence"] == 21, "pengajuan VA yang ditolak memakai nomor SPPD"
    r = ajukan_va(["FRMT3", "FRMT4"], [gk], {"FRMT3": "8001 0000 0000 0003", "FRMT4": "8001000000000003"})
    assert r.status_code == 200, r.text[:300]
    sid = r.json()["submission_id"]
    db = shared.load_payments_db()
    assert [(i["rekening"], i["amount"]) for i in db["submissions"][sid]["sppd_items"]] == [("8001000000000003", 3500000.6)]
    assert [round(db["lpb"][k]["nilai_pembayaran"], 2) for k in ("FRMT3", "FRMT4")] == [1000000.4, 2500000.2], "nilai bayar per invoice tetap"
    xml = isi()
    assert xml.count(": 8001000000000003") == 1 and xml.count(": Bank Permata") == 1 and ": Rp 3.500.001" in xml
    r = client.post(f"/payments/submissions/{sid}/regenerate-sppd")
    assert r.status_code == 200 and r.json()["changes"] == [] and r.json()["items"] == 1, r.text[:300]
    # VA yang terkirim untuk kelompok TRF tidak disimpan (VA basi akan memblok invoice lain).
    db = shared.load_payments_db()
    db["lpb"]["U1"] = lpb("U1")
    shared.save_payments_db(db)
    d2 = client.post("/payments/cart/create", json={"method": "BANK_PANIN", "record_ids": ["U1"], "target_payment_date": "2026-12-10"}).json()["draft_id"]
    r = client.post("/payments/cart/submit", json={"draft_id": d2, "items": [{"group_key": "PT UJI||LPB", "jenis_pembayaran": "TRF", "potongan": 0}], "nomor_va": {"U1": "80030000"}})
    assert r.status_code == 200 and "nomor_va" not in shared.load_payments_db()["lpb"]["U1"], r.text[:200]
    # Pulihkan cadangan memakai aturan VA yang sama: sel angka Excel ditolak, teks sah disimpan.
    for nilai, lolos in (("8001000000000009", True), (8001000000000009, False)):
        buf = io.BytesIO()
        pd.DataFrame([{"Record ID": "R9", "Tipe Pengajuan": "LPB", "No LPB": "R9", "Principle": fmt, "Nilai Invoice": 1000, "Status Pembayaran": "", "No VA": nilai}]).to_excel(buf, index=False)
        try:
            hasil = shared.parse_payments_backup_upload(buf.getvalue())
            assert lolos and hasil[0][1]["nomor_va"] == "8001000000000009", hasil
        except ValueError as ve:
            assert not lolos and "No. VA" in str(ve), ve
    # Bank master: penanda dari KETERANGAN, "SESUAI" bukan VA.
    shared.BANK_DATA_PATH = os.environ["BANK_DATA_PATH"]
    m = shared.load_bank_map()
    assert m[fmt.upper()]["va_per_transaksi"] is True and m["PT UJI"]["va_per_transaksi"] is False
    for nilai, harap in (("8001 0000-0000.0001", "8001000000000001"), ("", ""), (None, "")):
        assert shared.nomor_va_bersih(nilai) == harap
    for buruk in (8001000000000001, 8.001e15, "1234567", "12ab3456"):
        try:
            shared.nomor_va_bersih(buruk)
        except ValueError:
            continue
        raise AssertionError(f"No. VA {buruk!r} lolos")


def check_va_tetap_urc():
    """Owner 28 Des 2026: URC hanya punya satu No. VA untuk semua tagihannya, jadi VA yang sama boleh diajukan berkali-kali.
    Principal lain (Forisa MT) tetap satu VA satu pembayaran."""
    payments.get_current_user = lambda request: "betterauth|admin|adm@x.test"
    payments.user_has_permission = lambda user, module, action: True
    payments.validate_csrf_request = lambda request, token: True
    client = TestClient(_app(payments.router))
    urc, fmt, va, va_fmt = "PT Urc Indonesia", "PT. FORISA NUSAPERSADA (MT)", "7000000000000001", "8001000000000001"
    write_db({"lpb": {"C1": lpb("C1", "PT. URC INDONESIA"), "C2": lpb("C2", urc), "C3": lpb("C3", urc), "C4": lpb("C4", urc),
                      "C5": lpb("C5", urc), "U1": lpb("U1"), "F1": lpb("F1", fmt), "F2": lpb("F2", fmt)}})

    def ajukan(ids, principle, nomor, potongan=0):
        d = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ids, "target_payment_date": "2026-12-28"}).json()["draft_id"]
        return client.post("/payments/cart/submit", json={"draft_id": d, "nomor_va": {k: nomor for k in ids},
                           "items": [{"group_key": f"{principle}||LPB", "jenis_pembayaran": "VA", "potongan": potongan}]})
    # Pengajuan pertama, lalu berkali-kali dengan VA yang sama (penulisan nama principal di rekaman lama boleh berbeda).
    for ids, nama, potongan in ((["C1"], "PT. URC INDONESIA", 0), (["C2", "C3"], urc, 500), (["C4"], urc, 0)):
        r = ajukan(ids, nama, va, potongan)
        assert r.status_code == 200, (ids, r.text[:300])
    db = shared.load_payments_db()
    assert [db["lpb"][k]["nomor_va"] for k in ("C1", "C2", "C3", "C4")] == [va] * 4
    assert len({db["lpb"][k]["submission_id"] for k in ("C1", "C2", "C4")}) == 3
    # Invoice yang sama tetap tidak bisa diajukan dua kali: pagarnya per rekaman, bukan per VA.
    r = client.post("/payments/cart/create", json={"method": "NON_PANIN", "record_ids": ["C2"], "target_payment_date": "2026-12-28"})
    assert r.status_code >= 400, r.text[:200]
    # VA URC tidak boleh dipakai principal lain, dan URC tidak boleh memakai VA principal lain.
    r = ajukan(["U1"], "PT UJI", va)
    assert r.status_code == 409 and "satu VA dibayar satu kali" in r.json()["error"], r.text[:200]
    assert ajukan(["F1"], fmt, va_fmt).status_code == 200
    r = ajukan(["C5"], urc, va_fmt)
    assert r.status_code == 409 and "sudah dipakai rekaman F1" in r.json()["error"], r.text[:200]
    r = ajukan(["F2"], fmt, va_fmt)
    assert r.status_code == 409 and "sudah dipakai rekaman F1" in r.json()["error"], r.text[:200]


def check_nilai_transfer_finance():
    """Bank mentransfer nominal yang dicetak (rupiah bulat); Finance harus memakai angka yang sama, bukan nilai bayar berpecahan. Nilai rekaan."""
    for mod in (payments, finance):
        mod.get_current_user = lambda request: "betterauth|admin|adm@x.test"
        mod.user_has_permission = lambda user, module, action: True
        mod.validate_csrf_request = lambda request, token: True
    client = TestClient(_app(payments.router, finance.router))
    seed_bank([{"PRINCIPLE": p, "NAMA BANK": "BCA", "NOMOR REKENING": "0000000001", "NAMA PENERIMA": p, "KETERANGAN": "SESUAI"} for p in ("PT UJI", "PT DUA", "PT VA")])
    nilai = {"A1": ("PT UJI", 1_000_067.4), "B1": ("PT DUA", 3_126_768.55), "B2": ("PT DUA", 4_067_037.47), "B3": ("PT DUA", 7_980_321.48),
             "V1": ("PT VA", 500_000.6), "V2": ("PT VA", 700_000.6), "V3": ("PT VA", 300_000.6), "N1": ("PT UJI", 2_000_067.4)}

    va = {"V1": "8001000000000001", "V2": "8001000000000002", "V3": "8001000000000003"}

    def ajukan(ids, jenis, method="BANK_PANIN", potongan=0, nomor_va=va):
        write_db({"lpb": {k: {**lpb(k, p), "nilai_invoice": n} for k, (p, n) in nilai.items()},
                  "sppd_settings": {"last_sequence": 20, "fixed_jaminan_date": "2026-02-19", "maturity_months": 6, "items_per_page": 7}})
        d = client.post("/payments/cart/create", json={"method": method, "record_ids": ids, "target_payment_date": "2026-12-10"}).json()["draft_id"]
        items = [{"group_key": f"{p}||LPB", "jenis_pembayaran": jenis, "potongan": potongan, "potongan_rinci": {"klaim": potongan}} for p in dict.fromkeys(nilai[k][0] for k in ids)]
        r = client.post("/payments/cart/submit", json={"draft_id": d, "items": items, "nomor_va": nomor_va})
        assert r.status_code == 200, r.text[:300]
        rows = client.get("/payments/finance/data", params={"date": "2026-12-10"}).json()["data"]
        cetak = []
        if method == "BANK_PANIN":
            with zipfile.ZipFile(os.path.join(FILES, f"sppd_{r.json()['submission_id']}.docx")) as z:
                cetak = [int(x.replace(".", "")) for x in re.findall(r": Rp ([0-9.]+)", z.read("word/document.xml").decode("utf-8"))]
        return {x["principle"]: x for x in rows}, cetak

    rows, cetak = ajukan(["A1", "B1", "B2", "B3"], "TRF")
    # PT DUA berjumlah tepat ,50: jumlah alokasi per rekaman = …,499999998 (Rp 1 lebih kecil dari suratnya) bila tidak memakai cart_items.
    assert cetak == [1_000_067, 15_174_128], cetak
    assert [rows["PT UJI"]["nilai_transfer"], rows["PT DUA"]["nilai_transfer"]] == cetak, rows
    assert rows["PT UJI"]["total_nilai"] == 1_000_067.4, "nilai bayar pengajuan tidak berubah"
    rows, cetak = ajukan(["A1"], "TRF", potongan=1_000.9)
    assert (cetak, rows["PT UJI"]["nilai_transfer"]) == ([999_066], 999_066), (cetak, rows)  # 999.066,50 -> genap, sama dengan surat
    rows, cetak = ajukan(["V1", "V2"], "VA")
    assert cetak == [500_001, 700_001] and rows["PT VA"]["nilai_transfer"] == 1_200_002, (cetak, rows)  # per VA, bukan 1.200.001,20 dibulatkan
    # Satu VA untuk dua invoice = satu baris surat: dibulatkan sesudah dijumlah (1.200.001,20), VA lain dibulatkan sendiri.
    rows, cetak = ajukan(["V1", "V3", "V2"], "VA", nomor_va={**va, "V2": va["V1"]})
    assert cetak == [1_200_001, 300_001] and rows["PT VA"]["nilai_transfer"] == 1_500_002, (cetak, rows)
    rows, cetak = ajukan(["V1", "V2"], "VA")
    db = shared.load_payments_db()  # pengajuan lama: tanpa catatan pengajuan & tanpa No. VA = satu blok per principal
    db["submissions"] = {}
    for k in ("V1", "V2"):
        db["lpb"][k].pop("nomor_va")
    shared.save_payments_db(db)
    assert client.get("/payments/finance/data", params={"date": "2026-12-10"}).json()["data"][0]["nilai_transfer"] == 1_200_001
    rows, _ = ajukan(["N1"], "TRF", method="NON_PANIN")
    assert "nilai_transfer" not in rows["PT UJI"] and rows["PT UJI"]["total_nilai"] == 2_000_067.4, rows


def _app(*routers):
    app = FastAPI()
    for router in routers:
        app.include_router(router)
    return app


def main():
    check_matcher()
    for n in (1, 3, 15):
        check_render(n)
    check_render(15, ipp=1)  # tiap penerima satu halaman: 14 pindah halaman, tidak ada halaman kosong di akhir
    long_name = [{"bank": "Bank Central Asia", "rekening": "0000000001", "penerima": "PT " + "Sangat Panjang " * 12 + "Tbk", "amount": 1}]
    with zipfile.ZipFile(render(1, items=long_name)) as z:
        assert ("PT " + "Sangat Panjang " * 12 + "Tbk") in z.read("word/document.xml").decode("utf-8")
    check_preview_endpoint()
    check_submit_and_regenerate()
    check_va_per_transaksi()
    check_va_tetap_urc()
    check_nilai_transfer_finance()
    print("OK test_sppd_docx_print")


if __name__ == "__main__":
    main()
