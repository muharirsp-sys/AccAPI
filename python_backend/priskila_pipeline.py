"""
priskila_pipeline.py

Integration glue between the pure, tested deterministic matcher
(``priskila_matcher.py``) and the promo-summary row pipeline.

Given the structure-only surat lines the LLM emits for principle Priskila
(one dict per surat GROUP ITEM line -- see the Task 9 prompt branch in
``routers/summary.py``), this module:

  1. resolves each line to master SKUs via ``resolve_surat_line`` (no
     guessing -- unmatched lines are kept + flagged, never silently dropped),
  2. derives the promo ``tier`` (and benefit) from the surat ``paket`` cell,
  3. MERGES resolved lines that share the same
     ``(channel_gtmt, brand-prefix, tier, benefit)`` into one display row --
     reproducing the old mega-row style e.g. the four Bellagio "Beli 4" lines
     collapsing into one "BLAGIO HM - BODY SPRAY, CLAY, EDP & ROLL ON" row, and
  4. emits each merged row in the exact shape the PDF/Excel renderer consumes
     (``kelompok``, ``variant``, ``gramasi``, ``kode_barangs``, ``ketentuan``,
     ``_matched_items_cache`` ...), so no downstream regroup/V4 step is needed.

Pure stdlib (json/re/uuid) + ``priskila_matcher``, ``surat_struktur.awal_surat``,
``summary_rules.clean_number``. No network calls.

Public API:
    apply_priskila_matching(rows, master, rules=None) -> list[row]
"""

import re
import uuid

from periode_surat import rentang as _rentang
from typing import Dict, List, Optional

import priskila_matcher as pm
from summary_rules import clean_number
from surat_struktur import awal_surat

_MIX_SUFFIX = " Boleh Mix Kelompok dan Gramasi Barang Sama"


def _prefix_of(kelompok: str) -> str:
    """Brand prefix = the kelompok text before the first ' - '
    (e.g. 'BLAGIO HM - EDT' -> 'BLAGIO HM'). Matches the renderer's
    explode-by-prefix grouping."""
    k = str(kelompok or "").strip()
    return k.split(" - ")[0].strip() if " - " in k else k


def _derive_tier_benefit(paket):
    """Map the surat ``paket`` cell to (tier, benefit_type, benefit).

    - "N + M" / "Beli N gratis M" -> ("Beli N", "BONUS_QTY", "M PCS")
    - "5%" / "10% + 5%"     -> ("Beli 1", "DISC_PCT", "5%")
    - rupiah cut-price      -> ("Beli 1", "DISC_RP", "<digits>")  (MTI style)
    - tidak terbaca         -> ("Beli 1", "", "<bunyi sel>"): bentuk manfaatnya diisi orang.
    """
    p = " ".join(str(paket or "").split())
    if "%" in p:
        m = re.fullmatch(r"(?:DISC\w*\.?|DISKON)?\s*(\d+(?:[.,]\d+)?\s*%(?:\s*\+\s*\d+(?:[.,]\d+)?\s*%)*)", p, re.I)
        return ("Beli 1", "DISC_PCT", m.group(1)) if m else ("Beli 1", "", p)
    m = re.match(r"^(\d+)\s*\+\s*(\d+)", p) or re.match(r"^BELI\s+(\d+)\s*(?:PCS)?\s*(?:GRATIS|FREE|BONUS|\+)\s*(\d+)", p, re.I)
    if m:
        return f"Beli {m.group(1)}", "BONUS_QTY", f"{m.group(2)} PCS"
    angka = [re.sub(r"(?<=\d{3})[.,]00$", "", a.rstrip(".,")) for a in re.findall(r"\d[\d.,]*", p)]
    if len(angka) == 1 and clean_number(angka[0]):
        return "Beli 1", "DISC_RP", clean_number(angka[0])
    return "Beli 1", "", p


def _line_qualifier(text: str, rules: Dict) -> Optional[str]:
    """Return the variant qualifier (e.g. 'SPORT') present in the surat line,
    or None. Qualifiers partition a kelompok, so they surface as the Variant
    label instead of the default 'All Variant'."""
    toks = set(pm._norm(text).split())
    for q in rules.get("variant_qualifiers", []):
        if q in toks:
            return q
    return None


def apply_priskila_matching(rows: List[Dict], master: List[Dict], rules: Optional[Dict] = None) -> List[Dict]:
    """Resolve + merge Priskila surat lines into renderer-ready rows.

    ``rows`` are per-surat-line dicts (structure only):
        {channel_gtmt, brand, group_item_text, paket, cr, principle,
         surat_program, nama_program, periode, ...}

    Returns a NEW list of merged rows; input is not mutated. Unmatched lines
    are emitted individually and flagged (``_priskila_unmatched = True``,
    kelompok blank) so nothing is silently dropped.
    """
    if rules is None:
        rules = pm.load_rules()

    merged: "dict" = {}       # key -> accumulator
    order: List = []          # merge keys, first-appearance order
    unmatched_rows: List[Dict] = []

    for row, awal in zip(rows, awal_surat(rows)):
        brand = row.get("brand", "") or ""
        text = row.get("group_item_text", "") or row.get("kelompok", "") or ""
        channel = str(row.get("channel_gtmt", "") or "").strip()
        tier, benefit_type, benefit = _derive_tier_benefit(row.get("paket", ""))
        qualifier = _line_qualifier(text, rules)

        res = pm.resolve_surat_line(brand, text, master, rules)
        sku_list = res.get("sku_list", [])

        if not sku_list:
            # Keep + flag; do NOT guess. Preserve passthrough meta.
            ur = dict(row)
            ur["kelompok"] = ""
            ur["kode_barangs"] = ""
            ur["variant"] = row.get("variant", "") or "All Variant"
            ur["gramasi"] = ""
            ur["ketentuan"] = tier
            ur.setdefault("benefit_type", benefit_type)
            ur.setdefault("benefit", benefit)
            ur["_matched_items_cache"] = []
            ur["_priskila_unmatched"] = True
            ur["id"] = row.get("id") or str(uuid.uuid4())
            unmatched_rows.append(ur)
            continue

        # Partition this line's SKUs by brand-prefix so multi-prefix resolves
        # (e.g. Spray Cologne Series -> FM White SR + HM Black SR) split into
        # the correct per-prefix rows, mirroring the renderer's explode logic.
        by_prefix: "dict" = {}
        for it in sku_list:
            pfx = _prefix_of(it.get("kelompok"))
            by_prefix.setdefault(pfx, []).append(it)

        for pfx, its in by_prefix.items():
            # benefit is part of the key so distinct MTI cut-prices under the
            # same (channel, prefix, "Beli 1") never collapse onto one price.
            # Surat ikut jadi kunci: satu PDF bisa memuat beberapa surat.
            key = (id(awal), channel, pfx, tier, benefit_type, benefit)
            acc = merged.get(key)
            if acc is None:
                acc = {
                    "channel_gtmt": channel,
                    "prefix": pfx,
                    "tier": tier,
                    "benefit_type": benefit_type,
                    "benefit": benefit,
                    "kelompoks": [],       # ordered unique
                    "kel_variant": {},     # kelompok -> "All Variant" | qualifier title ("Sport")
                    "kel_seen": set(),
                    "skus": [],            # ordered unique master items
                    "sku_seen": set(),
                    "qualifiers": set(),
                    "any_plain": False,
                    # passthrough meta from the first contributing line
                    "principle": row.get("principle", ""),
                    "surat_program": row.get("surat_program", ""),
                    "nama_program": row.get("nama_program", ""),
                    "periode": row.get("periode", ""),
                    "promo_group_id": row.get("promo_group_id", ""),
                    "syarat_claim": row.get("syarat_claim", ""),
                    "keterangan": row.get("keterangan", ""),
                }
                merged[key] = acc
                order.append(key)

            if qualifier:
                acc["qualifiers"].add(qualifier)
            else:
                acc["any_plain"] = True

            for it in its:
                k = str(it.get("kelompok", "")).strip()
                if k and k not in acc["kel_seen"]:
                    acc["kel_seen"].add(k)
                    acc["kelompoks"].append(k)
                # Mode varian PER KELOMPOK (posisional, spt kolom gramasi):
                # baris surat ber-qualifier (mis. "Sport") menandai kelompoknya
                # dgn label itu; baris polos -> "All Variant". Kelompok yg dapat
                # keduanya jatuh ke "All Variant".
                if k:
                    _mode = qualifier.title() if qualifier else "All Variant"
                    _prev = acc["kel_variant"].get(k)
                    acc["kel_variant"][k] = _mode if _prev in (None, _mode) else "All Variant"
                kb = str(it.get("kode_barang", "")).strip()
                if kb and kb not in acc["sku_seen"]:
                    acc["sku_seen"].add(kb)
                    acc["skus"].append(it)

    out: List[Dict] = []
    for key in order:
        acc = merged[key]
        skus = acc["skus"]

        # Variant: label POSISIONAL per kelompok (searah kolom Kelompok/Gramasi).
        # Kelompok hasil baris ber-qualifier tampil dgn qualifier-nya (mis. "Sport"),
        # sisanya "All Variant". Semua polos -> collapse jadi satu "All Variant".
        # (Permintaan user 2026-07-15: baris Regazza EDT Sport harus terbaca "Sport",
        # bukan "All Variant".)
        _vparts = [acc["kel_variant"].get(k, "All Variant") for k in acc["kelompoks"]]
        if any(p != "All Variant" for p in _vparts):
            variant = " & ".join(_vparts)
            variant_locked = True
        else:
            variant = "All Variant"
            variant_locked = False

        # Gramasi: unique values in SKU order (renderer re-derives per kelompok,
        # this is the human-visible parse cell).
        gseen, gvals = set(), []
        for it in skus:
            g = str(it.get("gramasi", "")).strip()
            if g and g not in gseen:
                gseen.add(g)
                gvals.append(g)
        gramasi = ",".join(gvals)

        ketentuan = acc["tier"] + (_MIX_SUFFIX if len(skus) > 1 else "")

        out.append({
            "id": str(uuid.uuid4()),
            "no": str(len(out) + 1),
            "principle": acc["principle"],
            "surat_program": acc["surat_program"],
            "nama_program": acc["nama_program"],
            "channel_gtmt": acc["channel_gtmt"],
            "periode": acc["periode"],
            # `compile_programs` MENOLAK baris tanpa rentang tanggal, jadi tanpa dua field ini
            # draft Priskila tidak akan pernah bisa jadi `promo_rule` -- ia berhenti di Form
            # Summary. Tanggalnya DITERJEMAHKAN dari `periode` yang sudah disalin verbatim,
            # bukan ditebak model: lihat `periode_surat.py`.
            "periode_start": _rentang(acc["periode"])[0],
            "periode_end": _rentang(acc["periode"])[1],
            "promo_group_id": acc["promo_group_id"],
            "kelompok": " & ".join(acc["kelompoks"]),
            "variant": variant,
            # Renderer: label ini FINAL (posisional per kelompok) -- jangan
            # ditimpa daftar nama varian item (16 nama utk baris campuran).
            # Peta kelompok->label ikut dikirim supaya renderer bisa menyusun
            # ulang label mengikuti URUTAN TAMPILAN kelompok-nya sendiri
            # (renderer mengurutkan kelompok berdasar urutan master, bukan surat).
            "_priskila_variant_label": variant_locked,
            "_priskila_kel_variant": dict(acc["kel_variant"]),
            "gramasi": gramasi,
            "ketentuan": ketentuan,
            "benefit_type": acc["benefit_type"],
            "benefit": acc["benefit"],
            "syarat_claim": acc["syarat_claim"],
            "keterangan": acc["keterangan"],
            "kode_barangs": ",".join(str(it.get("kode_barang", "")).strip() for it in skus),
            "_matched_items_cache": skus,
        })

    # Flagged unmatched lines keep their place at the end so they are visible
    # for manual review but never merged/guessed.
    for ur in unmatched_rows:
        ur["no"] = str(len(out) + 1)
        out.append(ur)

    _satukan_periode(out)
    return out


def _satukan_periode(rows: List[Dict]) -> None:
    """Satu surat = SATU periode. Baris yang tanggalnya tidak terbaca memakai periode suratnya.

    Periode dinyatakan SEKALI di kop surat, bukan per blok tabel. Tetapi blok MTI, Grosir, dan
    Star Outlet tidak mengulanginya, dan model sempat mengisinya dari kalimat batas klaim: satu
    surat Maret 2026 pulang dengan lima baris ber-`periode` "September" dan satu "31 Juni 2026"
    -- tanggal yang bahkan tidak ada di kalender. Perintah "salin saja" sudah dipertajam, tetapi
    perintah adalah permintaan, bukan jaminan.

    Penjaga ini deterministik: periode surat = nilai TERBANYAK yang benar-benar terbaca sebagai
    rentang tanggal, per nomor surat. Baris yang tidak terbaca mewarisi itu. Baris yang terbaca
    TIDAK diubah -- surat yang memang menyebut periode berbeda per blok tetap dihormati.

    Bila TIDAK ADA satu baris pun yang terbaca, seluruh barisnya dibiarkan tanpa tanggal, dan
    `compile_programs` yang akan menahannya dengan sebabnya. Menebak tanggal di sini akan
    menerbitkan aturan promo untuk bulan yang tidak pernah disebut surat.
    """
    from collections import Counter
    per_surat = {}
    for r in rows:
        kunci = str(r.get("surat_program", "") or "").strip().upper()
        mulai, selesai = str(r.get("periode_start", "") or ""), str(r.get("periode_end", "") or "")
        if mulai and selesai:
            per_surat.setdefault(kunci, Counter())[(str(r.get("periode", "") or ""), mulai, selesai)] += 1
    if not per_surat:
        return
    baku = {k: c.most_common(1)[0][0] for k, c in per_surat.items()}
    for r in rows:
        if str(r.get("periode_start", "") or "") and str(r.get("periode_end", "") or ""):
            continue
        pilih = baku.get(str(r.get("surat_program", "") or "").strip().upper())
        if pilih:
            r["periode"], r["periode_start"], r["periode_end"] = pilih
