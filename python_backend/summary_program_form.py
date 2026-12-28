"""Tujuan: Form "Summary Program On Faktur" (ringkas, mengikuti contoh pemilik) dari summary_program JSON -> PDF.
Caller: router Summary (/summary/program/form). Dependensi: reportlab (Helvetica + Symbol, font standar PDF), PyMuPDF (gabung per principal).
Main Functions: form_pdf(daftar (doc, urut_master), dibuat) -> bytes; susun/baris_seksi (letak isi), jenis_beban (warna).
Side Effects: tidak ada; bytes PDF dikembalikan ke pemanggil.

Letak isi = prototipe tmp/summary_program_okt26/rakit_form.py (HTML + Edge) yang disetujui pemilik 29 Okt 2026; produksi tidak
punya browser, jadi tata letaknya digambar ulang dengan ReportLab:
- judul 5 baris + kepala kolom di SETIAP halaman, "Hal. x dari y" per principal (nomor mulai 1 tiap principal);
- warna kepala: COKLAT semua beban principal, PINK principal + distributor, MERAH semua beban distributor,
  HIJAU principal + dana marketing / SDS / Selmar tanpa beban distributor;
- yang menyetujui: Operational Manager bila COKLAT/HIJAU, Direktur bila ada beban distributor (PINK/MERAH);
- satu blok program tidak dipotong antar halaman bila muat; tanda tangan ikut blok terakhir;
- catatan seksi dan legenda CR masuk kolom Update keterangan (bukan baris di bawah seksi);
- hanya isi surat: Form dicetak setelah semuanya jelas, jadi flag kritis/perlu_cek tidak dicetak (tetap di JSON/editor) dan
  daftar outlet tanpa status unggah (pengguna 20 Nov 2026);
- teks kiri/kanan yang lebih tinggi meregangkan baris barang (tanpa ruang kosong di bawah blok);
- PINK/MERAH/HIJAU: tiap kolom ketentuan dipecah per penanggung (sell-in, beban principal, disc distributor, dana tactical),
  penanggung bernilai sama di semua kolom jadi satu kolom "Semua ketentuan", urutan potongan ke Update keterangan (pemilik 14 Des 2026).
"""
import io
import os
import re
from collections import Counter, defaultdict
from datetime import date
from xml.sax.saxutils import escape

import fitz
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from reportlab.platypus import BaseDocTemplate, Frame, KeepTogether, PageTemplate, Paragraph, Spacer, Table, TableStyle

BULAN = "JAN FEB MAR APR MEI JUN JUL AGT SEP OKT NOV DES".split()
BULAN_PANJANG = "JANUARI FEBRUARI MARET APRIL MEI JUNI JULI AGUSTUS SEPTEMBER OKTOBER NOVEMBER DESEMBER".split()
SUB = 120  # area benefit = 120 sub-kolom: habis dibagi 1..6 kolom ketentuan, cukup halus untuk dipecah per penanggung
WARNA = {"COKLAT": "#d2b48c", "PINK": "#f4b8c8", "MERAH": "#e88080", "HIJAU": "#a9d4a0"}
# Pemilik 14 Des 2026: Form yang memuat beban distributor / dana tactical memecah tiap ketentuan per penanggung, masing-masing kolom
# sendiri. Urutan kolom pemilik 28 Des 2026: disc distributor di BELAKANG beban principal; warna = muda dari warna Form.
KATEGORI = [("sell_in", "Sell-in principal", "#d6e4f2"), ("principal", "Beban principal", "#eee0c8"),
            ("distributor", "Disc distributor", "#f6d2d2"), ("dana_marketing", "Dana tactical", "#d8ecd2")]
SEBUT = {"distributor": "distributor", "sell_in": "sell-in", "principal": "principal", "dana_marketing": "dana tactical"}
W_KIRI, W_BEN, W_KANAN = [2.4, 6.4, 6.4, 3.2, 5.4, 4.6, 7.0, 8.0, 4.2], 32.4, [10.0, 10.0]  # % lebar, TEMPLATE hal. 14
HAL = landscape(A4)
KIRI, KANAN, ATAS, BAWAH = 7 * mm, 7 * mm, 5 * mm, 7 * mm
LEBAR = HAL[0] - KIRI - KANAN
LEBAR_KOLOM = [LEBAR * w / 100 for w in W_KIRI] + [LEBAR * W_BEN / 100 / SUB] * SUB + [LEBAR * w / 100 for w in W_KANAN]
NK = len(LEBAR_KOLOM)  # 9 + SUB + 2
B0, B1 = len(W_KIRI), len(W_KIRI) + SUB  # kolom benefit = B0..B1-1
GRID, ABU = colors.HexColor("#808080"), colors.HexColor("#e6e6e6")
PAD = 2.0


def gaya(ukuran=6.5, tebal=False, rata="LEFT"):
    return ParagraphStyle("f", fontName="Helvetica-Bold" if tebal else "Helvetica", fontSize=ukuran, leading=ukuran * 1.15,
                          alignment={"LEFT": 0, "CENTER": 1, "RIGHT": 2}[rata])


def rapikan(t):
    """Tanda & angka seragam di seluruh form (pemilik 29 Okt): '2.5%' -> '2,5%', '25.0%' -> '25%', '->' -> '→', '>=' -> '≥'."""
    t = re.sub(r",0+%", "%", re.sub(r"(\d)\.(\d+)%", r"\1,\2%", t))
    return t.replace("->", "→").replace(">=", "≥")


def e(s):
    """Helvetica (= Arial contoh pemilik) tak punya → dan ≥ (bukan WinAnsi); keduanya ada di font Symbol standar PDF, tanpa font tambahan."""
    t = escape(rapikan(str(s).replace("TIDAK_TERCANTUM", "TIDAK TERCANTUM")))
    return t.replace("→", '<font name="Symbol">→</font>').replace("≥", '<font name="Symbol">≥</font>')


RANTAI = re.compile(r"(?<![\d.,])\d+(?:[.,]\d+)?%?(?:\s*\+\s*\d+(?:[.,]\d+)?%?)+(?<=%)")  # "8+2.5%", "5%+3%"


def teks_benefit(b):
    """Teks manfaat dengan persen di tiap angka diskon bertingkat: '8+2.5%' -> '8% + 2.5%' (pemilik 28 Des 2026, sama dengan Form
    manual). Hanya bila angkanya = komponen persen yang dihitung, urutannya juga; paket '12+1' dan teks yang berbeda dari
    komponennya (penjaga G11 menandainya) dibiarkan apa adanya."""
    persen = [float(x["nilai"]) for x in b.get("komponen") or [] if str(x.get("satuan", "%")) == "%"]

    def tulis(m):
        angka = re.findall(r"\d+(?:[.,]\d+)?", m[0])
        return " + ".join(f"{a}%" for a in angka) if [float(a.replace(",", ".")) for a in angka] == persen else m[0]
    return RANTAI.sub(tulis, b["teks_tampilan"])


def saluran(p):
    """Channel program; surat yang tidak menyebut channel berlaku di GT & MT (pemilik 28 Des 2026, sama dengan Form manual)."""
    c = (p["channel"] or "").strip()
    return "GT & MT" if c.upper().replace("_", " ") in ("", "TIDAK TERCANTUM") else c


def tgl(s, tahun=True):
    if not s:
        return None
    d = date.fromisoformat(s)
    return f"{d.day:02d} {BULAN[d.month - 1]}" + (f" {d.year}" if tahun else "")


def rentang(a, b, ringkas=False):
    if not (a and b):
        return tgl(a) or tgl(b)
    return f"{tgl(a, not (ringkas and a[:4] == b[:4]))} - {tgl(b)}"


def gabung(vals):
    """Gabung teks variant/gramasi dengan koma, buang duplikat (per potongan), urutan dipertahankan."""
    out = []
    for v in vals:
        for t in (v or "").split(","):
            if t.strip() and t.strip() not in out:
                out.append(t.strip())
    return ", ".join(out)


AKRONIM = {"EDT", "EDP", "EXDP", "PMD", "SR", "HM", "FM", "UHT", "MTC", "HER", "AS", "N", "BND", "GT", "MT", "J"}
CR = re.compile(r"^(\d+\+\d+),? \(?CR ([\d.,]+%)\)?$")  # "3+1 (CR 25.0%)" -> sel "3+1", CR ke keterangan (contoh pemilik)


def judul_kata(s):
    return " ".join(w if (w.upper() in AKRONIM or not re.search(r"[AEIOU]", w.upper())) else w.capitalize() for w in s.split())


def merek(kel):
    """'BLAGIO HM - ROLL ON' -> ('BLAGIO HM', 'ROLL ON'); kelompok gabungan 'A; B' / 'A, B' -> beberapa merek.
    ' & ' bukan pemisah: bagian dari nama ('PIATTOS - BIG & CRISPY')."""
    out, awal = [], set()
    for k in re.split(r";\s*|,\s*", kel or ""):
        m, _, sub = k.strip().partition(" - ")
        bag = sub.split(" - ")
        if len(bag) > 1 and bag[0] in awal:  # 'TOILET', 'TOILET - 3P' -> 'TOILET', '3P'
            sub = " - ".join(bag[1:])
        awal.add(bag[0])
        out.append((m.strip(), sub.strip()))
    return out


def sub_sebagian(b):
    """'KING BEEF, KING STICK, KING BALL - NET': sub-kelompok hanya milik sebagian merek -> tetap di Kelompok, bukan Variant."""
    ps = merek(b["kelompok_barang"])
    return len({m for m, _ in ps}) > 1 and len({bool(s) for _, s in ps}) > 1


def label_merek(kel_list):
    ms = []
    for kel in kel_list:
        for m, _ in merek(kel):
            if m not in ms:
                ms.append(m)
    if len(ms) > 1 and len({m.split()[0] for m in ms if m}) == 1:  # CSBNCA FM & CSBNCA HM -> CSBNCA FM & HM
        ms = [ms[0]] + [m.split(None, 1)[1] if " " in m else m for m in ms[1:]]
    return " & ".join(ms) if len(ms) <= 2 else ", ".join(ms[:-1]) + " & " + ms[-1]


def label_baris(b):
    """Kolom Kelompok: merek; rule lintas > 3 merek (mis. 'ALL PRODUK POWDER (BIB)') -> nama di surat, merek pindah ke Variant."""
    ms = list(dict.fromkeys(m for m, _ in merek(b["kelompok_barang"])))
    if len(ms) > 3:
        return re.sub(r"\(\s*(.*?)\s*\)", r"(\1)", b["nama_di_surat"].upper())
    if sub_sebagian(b):
        ps = list(dict.fromkeys(f"{m} - {s}" if s else m for m, s in merek(b["kelompok_barang"])))
        return ", ".join(ps[:-1]) + " & " + ps[-1]
    return label_merek([b["kelompok_barang"]])


def nama_variant(b):
    ms = list(dict.fromkeys(m for m, _ in merek(b["kelompok_barang"])))
    if len(ms) > 3:
        return ", ".join(judul_kata(m) for m in ms)
    subs = [] if sub_sebagian(b) else [judul_kata(s) for _, s in merek(b["kelompok_barang"]) if s]
    v = b["variant"] if b.get("variant") and b["variant"].strip().upper() not in ("ALL VARIANT", "SEMUA VARIAN") else ""
    if subs and not v and b.get("variant") and any(not s for _, s in merek(b["kelompok_barang"])):
        return "All variant, termasuk " + " & ".join(dict.fromkeys(subs))  # 'NDB, NDB - GURIMI' (ABCPI 29 Okt)
    if not subs and not v:
        return "All variant" if b.get("variant") else b["nama_di_surat"]
    return " ".join(x for x in [" & ".join(dict.fromkeys(subs)), judul_kata(v)] if x)


def teks_variant(lns):
    return gabung(nama_variant(x["barang"]) for x in lns)


def teks_gramasi(lns):
    return gabung(re.sub(r"(?i)(\d)gr\b", r"\1GR", x["barang"]["gramasi"] or "") for x in lns)


def potong(lns, batas=180):
    """Baris gabungan yang daftar variant/gramasinya > batas huruf -> beberapa baris: per sub-kelompok, lalu potongan <= batas.
    Daftar selalu ditulis utuh. Dulu diringkas jadi '<sub> - all variant' / 'All gramasi'; pengguna 20 Nov 2026 (Natur Online
    26110002, 9 SKU) menemukan Form mengklaim semua varian padahal rule hanya SKU tertentu. Batas menjaga satu baris muat satu halaman.
    ponytail: batas = jumlah huruf, bukan tinggi sel terukur; ukur Paragraph.wrap bila kolom Variant/Gramasi diubah lebarnya."""
    muat = lambda xs: len(teks_variant(xs)) <= batas and len(teks_gramasi(xs)) <= batas
    if muat(lns):
        return [lns]
    per_sub, out = {}, []
    for x in lns:
        per_sub.setdefault(tuple(s for _, s in merek(x["barang"]["kelompok_barang"])), []).append(x)
    for xs in per_sub.values():
        out.append([xs[0]])
        for x in xs[1:]:
            if muat(out[-1] + [x]):
                out[-1].append(x)
            else:
                out.append([x])
    return out


def memuat(sel, t):  # sel = satu teks atau beberapa teks lapis digabung " + "
    return sel == t or f" + {t} + " in f" + {sel} + "


def kunci_barang(r):
    b = r["barang"]
    return tuple(sorted(b["kode_barang"])) or (b["kelompok_barang"], b["nama_di_surat"])


def baris_seksi(ds, urut_master):
    """Rule seksi tampilan -> baris: per barang (kode sama) -> vektor teks per kolom; gabung bila merek + vektor sama."""
    kol = [k for k, _ in ds["kolom"]]
    lines = []
    for r, k, lapis in sorted(ds["rules"], key=lambda x: not x[0]["barang"]["kode_barang"]):  # rule tanpa kode terakhir
        key, t = kunci_barang(r), teks_benefit(r["benefit"])
        if not r["barang"]["kode_barang"]:  # rule tanpa kode ikut baris barang bernama sama, bila ada
            key = next((ln["key"] for ln in lines if (ln["barang"]["kelompok_barang"], ln["barang"]["nama_di_surat"])
                        == (r["barang"]["kelompok_barang"], r["barang"]["nama_di_surat"]) and k not in ln["sel"]), key)
        ln = next((x for x in lines if x["key"] == key and (k not in x["sel"] or x["sel"][k] == t or x["lapis"][k] != lapis)), None)
        if ln is None:
            ln = {"key": key, "barang": r["barang"], "sel": {}, "lapis": {}, "rules": []}
            lines.append(ln)
        if k in ln["sel"] and ln["lapis"][k] != lapis and not memuat(ln["sel"][k], t):
            ln["sel"][k] += " + " + t
        else:
            ln["sel"][k] = t
        ln["lapis"][k] = lapis
        ln["rules"].append((r, k))
    grup = {}  # (merek, vektor) -> baris barang; dict menjaga urutan surat
    for ln in lines:
        grup.setdefault((label_baris(ln["barang"]), tuple(ln["sel"].get(k) for k in kol)), []).append(ln)
    rows = []
    for (kel, vec), lns in grup.items():
        lns.sort(key=lambda x: min((urut_master.get(k, 1e9) for k in x["barang"]["kode_barang"]), default=1e9))
        for bag in potong(lns):
            rows.append({"kelompok": kel, "vec": vec, "rules": [rk for x in bag for rk in x["rules"]],
                         "variant": teks_variant(bag), "gramasi": teks_gramasi(bag)})
    ids = [r["rule_id"] for row in rows for r, _ in row["rules"]]
    if Counter(ids) != Counter(r["rule_id"] for r, _, _ in ds["rules"]):
        raise ValueError(f"Ada baris di bagian {ds['id']} yang hilang atau tertulis dua kali di Form. Baca ulang suratnya, atau hubungi Admin")
    return rows


def kepala(label):
    return label.split(" - ")[0].strip()


def susun(doc):
    """Program/seksi JSON -> blok tampilan seperti contoh pemilik (28 Okt). Data rule tidak diubah, hanya letak:
    (a) seksi program sama + outlet_khusus sama + jumlah kolom sama -> ditumpuk (teks sel digabung ' + ');
    (b) satu surat, >=2 seksi berkolom tunggal (mis. per channel) -> satu seksi, tiap seksi jadi kolom;
    (c) seksi berkolom tunggal yang barangnya bagian dari seksi sebelumnya -> kolom tambahan (bila < 6 kolom)
        atau satu baris 'SEMUA SKU DI ATAS' (bila teksnya seragam)."""
    per_rule = defaultdict(list)
    for r in doc["item_rules"]:
        per_rule[r["section_id"]].append(r)
    grup = {}
    for p in doc["programs"]:
        grup.setdefault(p["no_surat"], []).append(p)
    blok = []
    for progs in grup.values():
        unit = []
        for p in progs:
            for s in p["sections"]:
                kol = [(k["kolom_id"], k["label"]) for k in s["kolom"]]
                rs = [(r, r["kolom_id"], s["section_id"]) for r in per_rule[s["section_id"]]]
                u = dict(p=p, label=s["label"], outlet=s["outlet_khusus"], kolom=kol, rules=rs, catatan=list(s["catatan"]), id=s["section_id"])
                prev = unit[-1] if unit else None
                if prev and prev["p"] is p and s["outlet_khusus"] and prev["outlet"] == s["outlet_khusus"] and len(prev["kolom"]) == len(kol):
                    peta = {k: pk for (k, _), (pk, _) in zip(kol, prev["kolom"])}
                    prev["rules"] += [(r, peta[k], lap) for r, k, lap in rs]
                    prev["catatan"] += [c for c in s["catatan"] if c not in prev["catatan"]]
                    if len(kol) > 1:
                        prev["kolom"] = [(pk, f"{pl} + {kepala(lb)}" if kepala(lb) not in pl else pl) for (pk, pl), (_, lb) in zip(prev["kolom"], kol)]
                    continue
                unit.append(u)
        tunggal = [u for u in unit if len(u["kolom"]) == 1]
        if len(tunggal) >= 2:
            tunggal.sort(key=lambda u: u["p"]["channel"] == "MT")
            mayor = Counter(u["kolom"][0][1] for u in tunggal).most_common(1)[0][0]
            gab = dict(p=tunggal[0]["p"], outlet=None, id=tunggal[0]["id"], catatan=[], kolom=[], rules=[],
                       label=(tunggal[0]["label"].split(" - ", 1)[-1] if " - " in tunggal[0]["label"] else tunggal[0]["label"]))
            for u in tunggal:
                key, lab = u["kolom"][0]
                head = u["outlet"] or kepala(u["label"])
                gab["kolom"].append((key, head if lab == mayor else f"{head}: {lab}"))
                gab["rules"] += u["rules"]
                gab["catatan"] += [c for c in u["catatan"] if c not in gab["catatan"]]
            pos = unit.index(tunggal[0])
            unit = [u for u in unit if u not in tunggal]
            unit.insert(min(pos, len(unit)), gab)
        for i in range(len(unit) - 1, 0, -1):
            u, prev = unit[i], unit[i - 1]
            kel_prev = {r["barang"]["kelompok_barang"] for r, _, _ in prev["rules"]}
            if len(u["kolom"]) != 1 or prev["p"] is not u["p"] or not {r["barang"]["kelompok_barang"] for r, _, _ in u["rules"]} <= kel_prev:
                continue
            teks = {teks_benefit(r["benefit"]) for r, _, _ in u["rules"]}
            if len(prev["kolom"]) < 6:
                prev["kolom"].append((u["kolom"][0][0], u["kolom"][0][1]))
                prev["rules"] += u["rules"]
            elif len(teks) == 1:
                prev["semua"] = (f"{u['label']}: {teks.pop()}", [r for r, _, _ in u["rules"]])
            else:
                continue
            prev["catatan"] += [c for c in u["catatan"] if c not in prev["catatan"]]
            del unit[i]
        blok.append((progs, unit))
    return blok


def meta_blok(progs):
    """Sel kiri/kanan blok: ringkas seperti contoh pemilik; isi lengkap tetap di JSON."""
    p0 = progs[0]
    nama = os.path.commonprefix([p["nama_program"] for p in progs]).rstrip(" -(") if len(progs) > 1 else p0["nama_program"]
    nama = re.sub(r"\s*-\s*Channel$", "", nama) or p0["nama_program"]
    chan = " & ".join(dict.fromkeys(c for p in progs for c in re.split(r"\s*&\s*", saluran(p)) if c))

    def outlet_teks(p):
        o = p["outlet"]
        if o["tipe"] == "tanpa_list":
            return "Tanpa list"
        return f"Hanya list ({len(o['kode_outlet'])} toko)" if o["kode_outlet"] else "Hanya list"
    tipe = Counter(outlet_teks(p) for p in progs).most_common(1)[0][0]
    beda = [f"{kepala(p['sections'][0]['label'])}: {outlet_teks(p).lower()}" for p in progs if p["sections"] and outlet_teks(p) != tipe]
    pers = list(dict.fromkeys(rentang(p["periode"]["mulai"], p["periode"]["selesai"], ringkas=True) or "TIDAK TERCANTUM" for p in progs))
    batas = list(dict.fromkeys(tgl(p["syarat_claim"]["batas_klaim_tanggal"])
                               or re.sub(r"^Tidak tercantum di surat - ikut ketentuan klaim principal$", "tidak tercantum (ikut ketentuan principal)",
                                         p["syarat_claim"]["batas_klaim_aturan"] or "")
                               or ("tidak tercantum" if p["syarat_claim"]["ada_klaim"] else "- (tanpa klaim)") for p in progs))
    dok = list(dict.fromkeys(d for p in progs for d in p["syarat_claim"]["dokumen"]))
    dasar = list(dict.fromkeys(x for p in progs for x in p["syarat_claim"]["dasar_nilai"] if x != "TIDAK_TERCANTUM"))
    klaim = ", ".join(dok) + (f". Nilai klaim: {'/'.join(dasar)}." if dasar else "")
    ket = list(dict.fromkeys(k for p in progs for k in p["keterangan"]))
    return nama, chan, (tipe, "; ".join(beda)), " / ".join(pers), ("Batas: " + "; ".join(batas), klaim), ket


def jenis_beban(doc):
    """Pemilik 29 Okt: semua beban principal -> COKLAT; principal + distributor -> PINK; semua beban distributor -> MERAH.
    Pemilik 10 Nov: principal + dana marketing / SDS / Selmar (mis. Bgt DB Vinda), tanpa beban distributor -> HIJAU.
    Rule tanpa komponen (bonus barang) dihitung beban principal: bonusnya diklaim ke principal."""
    beban = {k["beban"] for r in doc["item_rules"] for k in r["benefit"]["komponen"] or [{"beban": "principal"}]}
    if beban == {"distributor"}:
        return "BEBAN DISTRIBUTOR", "MERAH"
    if "distributor" in beban:
        return "BEBAN PRINCIPLE DAN DISTRIBUTOR", "PINK"
    if "dana_marketing" in beban:
        return "BEBAN PRINCIPLE & DANA MARKETING / SDS / SELMAR", "HIJAU"
    return "BEBAN PRINCIPLE", "COKLAT"


def kategori(komponen, sell_in):
    """Penanggung satu komponen. Beban tak tercantum dan bonus barang (tanpa komponen) = principal, sama dengan jenis_beban;
    beban principal pada program sell-in = sell-in (diterima saat distributor membeli, tidak diklaim)."""
    k = (komponen or {}).get("beban") or "principal"
    k = "principal" if k == "tidak_tercantum" else k
    return "sell_in" if k == "principal" and sell_in else k


def _nilai(x, b):
    if str(x.get("satuan", "%")).upper() == "%":
        return f"{float(x['nilai']):g}%"
    return f"Rp{float(x['nilai']):,.0f}".replace(",", ".") + (f"/{b['nominal_per']}" if b.get("nominal_per") else "")


def per_beban(r, sell_in):
    """Teks benefit satu rule -> {penanggung: teks}. Satu penanggung: teks_benefit ('Rp1.000/PCS', '30+1 PCS', '8% + 2.5%').
    Campuran: nilai komponen per penanggung, urutan potongan dipertahankan di dalam kolomnya; bonus barang ikut principal."""
    b = r["benefit"]
    ks = b.get("komponen") or []
    kat = list(dict.fromkeys(kategori(x, sell_in) for x in ks)) or [kategori(None, sell_in)]
    if len(kat) == 1:
        return {kat[0]: teks_benefit(b)}
    out = {}
    for x in ks:
        out.setdefault(kategori(x, sell_in), []).append(_nilai(x, b))
    if b.get("bonus"):
        out.setdefault(kategori(None, sell_in), []).append(f"bonus {b['bonus'].get('qty')} {b['bonus'].get('satuan') or ''}".strip())
    return {k: " + ".join(v) for k, v in out.items()}


def urutan_potongan(r, sell_in):
    """'TPR (principal) → Add Disc (distributor)': posisi potongan di faktur, hilang begitu nilai dipecah ke kolom penanggung."""
    ks = r["benefit"].get("komponen") or []
    if len({kategori(x, sell_in) for x in ks}) < 2:
        return None
    return "Urutan potongan di faktur: " + " → ".join(f"{x.get('nama') or 'Diskon'} ({SEBUT[kategori(x, sell_in)]})" for x in ks)


# ---------------------------------------------------------------- gambar

def P(teks, **kw):
    return Paragraph(teks, gaya(**kw))


def _lebar(c0, c1):
    return sum(LEBAR_KOLOM[c0:c1 + 1])


def _tinggi(sel, c0, c1):
    return (sel.wrap(_lebar(c0, c1) - 2 * PAD, 10000)[1] if isinstance(sel, Paragraph) else 0) + 2 * PAD


def _blok_tabel(progs, unit, urut_master, nomor, pecah=False):
    """Satu blok program -> Table (9 + SUB + 2 kolom); pecah = sel benefit dibagi per penanggung (kolom KATEGORI). Sel kiri (surat..periode) dan kanan (syarat, keterangan) merentang seluruh baris blok."""
    rows, span, gaya_t, item = [], [], [], []
    catatan = []
    sell_in = {p["program_id"]: p.get("mekanisme") == "sell_in" for p in progs}
    beban_rule = lambda r: per_beban(r, sell_in.get(r["program_id"], False))  # noqa: E731

    def isi_kolom(row, key):
        """{penanggung: teks} satu sel ketentuan; lapis / barang gabungan bertekst sama digabung tanpa kembar."""
        isi = {}
        for r, k in row["rules"]:
            for c, t in (beban_rule(r).items() if k == key else ()):
                if t not in isi.setdefault(c, []):
                    isi[c].append(t)
        return {c: " + ".join(v) for c, v in isi.items()}

    for ds in unit:
        n = len(ds["kolom"])
        if not 1 <= n <= 6:
            raise ValueError(f"Bagian {ds['id']} punya {n} kolom ketentuan, sedangkan Form hanya memuat 1 sampai 6 kolom")
        rs = [r for r, _, _ in ds["rules"]] + (ds["semua"][1] if ds.get("semua") else [])
        data = baris_seksi(ds, urut_master)
        # pecah: tiap kolom ketentuan dibagi lagi per penanggung yang ada di seksi ini
        kat = [k for k, _, _ in KATEGORI if any(k in beban_rule(r) for r in rs)] if pecah else []
        nilai = [[isi_kolom(row, key) for key, _ in ds["kolom"]] for row in data] if kat else []
        # penanggung yang nilainya sama di semua kolom ketentuan pada tiap baris (Bgt DB Vinda 5% di 6 strata) -> satu kolom di ujung,
        # supaya 6 strata x 2 penanggung tidak jadi 12 sel sempit; bila semua penanggung tetap, kolom ketentuan biasa saja
        ubah = [c for c in kat if not (n > 1 and all(len({v.get(c) for v in vs}) == 1 for vs in nilai))] or kat
        tetap = [c for c in kat if c not in ubah]
        mu = max(len(ubah), 1)
        bd = [B0 + round(i * SUB / (n * mu + len(tetap))) for i in range(n * mu + len(tetap) + 1)]

        def letak(j, c):
            i = n * mu + tetap.index(c) if c in tetap else j * mu + ubah.index(c)
            return bd[i], bd[i + 1] - 1

        r0 = len(rows)
        baris = [""] * NK
        baris[6] = P(e(ds["label"]) + ' <font name="Symbol">→</font>'
                     + (f'<br/><font size="6">Outlet: {e(ds["outlet"])}</font>' if ds.get("outlet") else ""), tebal=True)
        for j, lab in enumerate([lab for _, lab in ds["kolom"]] + (["Semua ketentuan"] if tetap else [])):
            a, b = bd[j * mu], (bd[(j + 1) * mu] if j < n else bd[-1]) - 1
            baris[a] = P(e(lab), tebal=True, rata="CENTER")
            span.append(((a, r0), (b, r0)))
        gaya_t += [("BACKGROUND", (0, r0), (0, r0), ABU), ("BACKGROUND", (6, r0), (B1 - 1, r0), ABU)]
        rows.append(baris)
        if kat:  # baris kedua kepala seksi: nama penanggung di bawah tiap kolom ketentuan
            r1, baris = len(rows), [""] * NK
            for j, c in [(j, c) for j in range(n) for c in ubah] + [(None, c) for c in tetap]:
                _, lab, warna = next(x for x in KATEGORI if x[0] == c)
                a, b = letak(j, c)
                baris[a] = P(e(lab), tebal=True, rata="CENTER", ukuran=5.6)
                span.append(((a, r1), (b, r1)))
                gaya_t.append(("BACKGROUND", (a, r1), (b, r1), colors.HexColor(warna)))
            rows.append(baris)
            span += [((0, r0), (0, r1)), ((6, r0), (8, r1))]
            catatan += [u for u in dict.fromkeys(urutan_potongan(r, sell_in.get(r["program_id"], False)) for r in rs) if u]
        else:
            span.append(((6, r0), (8, r0)))
        cr = {}

        def sel(baris, ri, a, b, teks, uk):
            mc = CR.match(teks or "")
            if mc:
                cr.setdefault(mc[1], mc[2])
            baris[a] = P(e(mc[1] if mc else (teks if teks is not None else "-")), rata="CENTER", ukuran=uk)
            span.append(((a, ri), (b, ri)))

        uk = 6.5 if len(bd) <= 5 else 6.1 if len(bd) <= 10 else 5.8  # len(bd) - 1 = jumlah sel benefit
        for i, row in enumerate(data):
            nomor += 1
            ri = len(rows)
            item.append(ri)
            baris = [""] * NK
            baris[0] = P(str(nomor), rata="CENTER")
            if i == 0 or data[i - 1]["kelompok"] != row["kelompok"]:
                lagi = next((j for j in range(i + 1, len(data)) if data[j]["kelompok"] != row["kelompok"]), len(data)) - i
                baris[6] = P(e(row["kelompok"]))
                if lagi > 1:
                    span.append(((6, ri), (6, ri + lagi - 1)))
            baris[7], baris[8] = P(e(row["variant"])), P(e(row["gramasi"]), rata="CENTER")
            if kat:  # per kolom ketentuan x penanggung
                for j, c in [(j, c) for j in range(n) for c in ubah] + [(0, c) for c in tetap]:
                    sel(baris, ri, *letak(j, c), nilai[i][j].get(c), uk)
            elif n > 1 and row["vec"][0] is not None and len(set(row["vec"])) == 1:  # benefit sama di semua kolom -> satu sel
                sel(baris, ri, B0, B1 - 1, row["vec"][0], uk)
            else:
                for j, v in enumerate(row["vec"]):
                    sel(baris, ri, bd[j], bd[j + 1] - 1, v, uk)
            rows.append(baris)
        if ds.get("semua"):  # seksi ikutan bertekst seragam -> satu baris lintas kolom (lock volume Vinda)
            teks, rs = ds["semua"]
            nomor += 1
            ri = len(rows)
            item.append(ri)
            baris = [""] * NK
            baris[0], baris[6] = P(str(nomor), rata="CENTER"), P("SEMUA SKU DI ATAS")
            baris[7], baris[8] = P(e(gabung(nama_variant(r["barang"]) for r in rs))), P("Semua gramasi", rata="CENTER")
            siapa = list(dict.fromkeys(c for r in rs for c in beban_rule(r))) if len(kat) > 1 else []
            label = " & ".join(next(x[1] for x in KATEGORI if x[0] == c) for c in siapa)
            baris[B0] = P(e(f"{label}: {teks}" if label else teks), rata="CENTER")
            span.append(((B0, ri), (B1 - 1, ri)))
            rows.append(baris)
        # pemilik 29 Okt: catatan seksi, legenda CR -> kolom Update keterangan, bukan baris di bawah seksi
        catatan += ds["catatan"] + (["CR paket: " + " · ".join(f"{k} = {v}" for k, v in cr.items())] if cr else [])
    nama, chan, (tipe, beda), per, (batas, klaim), ket = meta_blok(progs)
    ket = " ".join(k if k.endswith(".") else k + "." for k in dict.fromkeys(ket + catatan))
    L = len(rows)
    kiri = [P(e(progs[0]["no_surat"])), P(e(nama)), P(e(chan), rata="CENTER"),
            P(f"<b>{e(tipe)}</b>" + (f'<br/><font size="6">({e(beda)})</font>' if beda else ""), rata="CENTER"), P(e(per), rata="CENTER")]
    for c, sel in enumerate(kiri, 1):
        rows[0][c] = sel
        span.append(((c, 0), (c, L - 1)))
    rows[0][B1], rows[0][B1 + 1] = P(f"<b>{e(batas)}</b><br/>{e(klaim)}"), P(e(ket))
    span += [((B1, 0), (B1, L - 1)), ((B1 + 1, 0), (B1 + 1, L - 1))]
    # tinggi baris: isi sel biasa; bila sel rentang (kiri/kanan/kelompok) lebih tinggi, selisihnya dibagi ke baris barang
    tinggi = [max([_tinggi(rows[r][c], c, c) for c in range(NK) if not any(a[1] <= r <= b[1] and a[0] <= c <= b[0] for a, b in span)]
                  + [_tinggi(rows[r][a[0]], a[0], b[0]) for a, b in span if a[1] == b[1] == r] + [8]) for r in range(L)]
    for (c0, r0), (c1, r1) in span:
        if r1 > r0 and rows[r0][c0]:
            kurang = _tinggi(rows[r0][c0], c0, c1) - sum(tinggi[r0:r1 + 1])
            dalam = [r for r in item if r0 <= r <= r1] or list(range(r0, r1 + 1))
            if kurang > 0:
                for r in dalam:
                    tinggi[r] += kurang / len(dalam)
    t = Table(rows, colWidths=LEBAR_KOLOM, rowHeights=tinggi)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, GRID), ("LINEABOVE", (0, 0), (-1, 0), 1.6, colors.black),
                           ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), PAD),
                           ("RIGHTPADDING", (0, 0), (-1, -1), PAD), ("TOPPADDING", (0, 0), (-1, -1), PAD),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), PAD)] + [("SPAN", a, b) for a, b in span] + gaya_t))
    return t, nomor


def _kepala_kolom(warna, pecah=False):
    h = [""] * NK
    h[0], h[1], h[2], h[3], h[5], h[6], h[B0], h[B1], h[B1 + 1] = (P(x, tebal=True, rata="CENTER") for x in (
        "No.", "Surat program", "Nama program", "Channel outlet", "Periode", "Barang",
        'Ketentuan pengambilan <font name="Symbol">→</font> benefit', "Syarat claim", "Update keterangan"))
    h2 = [""] * NK
    h2[3], h2[4], h2[6], h2[7], h2[8] = (P(x, tebal=True, rata="CENTER") for x in ("GT / MT", "Daftar outlet", "Kelompok barang", "Variant barang", "Gramasi barang"))
    h2[B0] = P("<i>Judul kolom" + (" & penanggung diskon" if pecah else "") + " ada di baris abu-abu tiap program</i>", rata="CENTER", ukuran=6)
    t = Table([h, h2], colWidths=LEBAR_KOLOM)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, GRID), ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(WARNA[warna])),
                           ("LINEBELOW", (0, 1), (-1, 1), 1.6, colors.black), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                           ("LEFTPADDING", (0, 0), (-1, -1), PAD), ("RIGHTPADDING", (0, 0), (-1, -1), PAD),
                           ("TOPPADDING", (0, 0), (-1, -1), PAD), ("BOTTOMPADDING", (0, 0), (-1, -1), PAD)]
                          + [("SPAN", (c, 0), (c, 1)) for c in (0, 1, 2, 5, B1, B1 + 1)]
                          + [("SPAN", (3, 0), (4, 0)), ("SPAN", (6, 0), (8, 0)), ("SPAN", (B0, 0), (B1 - 1, 0)), ("SPAN", (B0, 1), (B1 - 1, 1))]))
    return t


class _Kanvas(canvas.Canvas):
    """Dua lintasan: halaman disimpan dulu, lalu 'Hal. x dari y' ditulis saat jumlah halaman sudah diketahui."""
    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self._hal = []

    def showPage(self):
        self._hal.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        for st in self._hal:
            self.__dict__.update(st)
            self.setFont("Helvetica", 6)
            self.drawRightString(HAL[0] - KANAN, BAWAH / 2, f"Hal. {self._pageNumber} dari {len(self._hal)}")
            super().showPage()
        super().save()


def _principal_pdf(doc, urut_master, dibuat):
    beban, warna = jenis_beban(doc)
    tabel, nomor = [], 0
    for progs, unit in susun(doc):  # doc["flags"] sengaja tidak dibaca: flag dibahas di editor, bukan dicetak (20 Nov 2026)
        t, nomor = _blok_tabel(progs, unit, urut_master, nomor, pecah=warna != "COKLAT")
        tabel.append(t)
    # Pemilik 2 Nov 2026: ada beban distributor (PINK/MERAH) -> yang menyetujui Direktur, bukan Operational Manager.
    # ponytail: HIJAU (dana marketing, bukan beban distributor) ikut Operational Manager; ubah di sini bila pemilik memutuskan lain.
    ttd = [("Dibuat oleh,", "Admin"), ("Diketahui oleh,", "SM"), ("Diketahui oleh,", "Kepala Accounting"),
           ("Diperiksa oleh,", "Claim"), ("Disetujui oleh,", "Operational Manager" if warna in ("COKLAT", "HIJAU") else "Direktur")]
    kota = f"Makassar, {dibuat.day:02d} {BULAN_PANJANG[dibuat.month - 1]} {dibuat.year}"
    tt = Table([[P(kota)] + [""] * 4, [P(a, rata="CENTER") for a, _ in ttd], [""] * 5, [P("(.............................)", rata="CENTER")] * 5,
                [P(b, tebal=True, rata="CENTER") for _, b in ttd]], colWidths=[LEBAR / 5] * 5, rowHeights=[None, None, 6 * mm, None, None])
    tt.setStyle(TableStyle([("SPAN", (0, 0), (-1, 0))]))
    akhir = tabel.pop() if tabel else Spacer(1, 1)
    isi = tabel + [KeepTogether([akhir, Spacer(1, 1.5 * mm), tt])]  # tanda tangan tak pernah sendirian di halaman
    ps = doc["periode_summary"]
    kepala_t = _kepala_kolom(warna, pecah=warna != "COKLAT")
    tinggi_kepala = kepala_t.wrap(LEBAR, 1000)[1]
    tinggi_judul = 46

    def halaman(c, _doc):  # judul + kepala kolom di setiap halaman (pemilik 16 & 29 Okt)
        y = HAL[1] - ATAS
        c.setFont("Helvetica", 6)
        c.drawRightString(HAL[0] - KANAN, y - 6, f"Di print tgl : {dibuat.strftime('%d/%m/%Y')}")
        c.setFont("Helvetica-Bold", 11)
        c.drawCentredString(HAL[0] / 2, y - 14, f"SUMMARY PROGRAM ON FAKTUR {beban} ({warna})")
        c.setFont("Helvetica-Bold", 9)
        c.drawCentredString(HAL[0] / 2, y - 25, f"PRINCIPLE {doc['principal']}   PERIODE {rentang(ps['mulai'], ps['selesai']) or 'TIDAK TERCANTUM'}")
        c.drawCentredString(HAL[0] / 2, y - 35, "CV. SURYA PERKASA")
        c.setFont("Helvetica", 7)
        c.drawString(KIRI, y - 44, f"Dibuat tanggal : {dibuat.day:02d} {BULAN_PANJANG[dibuat.month - 1]} {dibuat.year} (ON PRINCIPLE {warna})")
        kepala_t.drawOn(c, KIRI, y - tinggi_judul - tinggi_kepala)

    out = io.BytesIO()
    dok = BaseDocTemplate(out, pagesize=HAL, leftMargin=KIRI, rightMargin=KANAN, topMargin=ATAS, bottomMargin=BAWAH,
                          title=f"Summary Program {doc['principal']}")
    frame = Frame(KIRI, BAWAH, LEBAR, HAL[1] - ATAS - BAWAH - tinggi_judul - tinggi_kepala, id="isi", leftPadding=0, rightPadding=0,
                  topPadding=0, bottomPadding=0)
    dok.addPageTemplates([PageTemplate(id="form", frames=[frame], onPage=halaman)])
    dok.build(isi, canvasmaker=_Kanvas)
    return out.getvalue()


def form_pdf(daftar, dibuat=None):
    """daftar = [(doc summary_program, {kode_barang: urutan master})]. Satu PDF; nomor halaman mulai 1 tiap principal."""
    dibuat = dibuat or date.today()
    with fitz.open() as gab:
        for doc, urut in daftar:
            with fitz.open(stream=_principal_pdf(doc, urut, dibuat), filetype="pdf") as bag:
                gab.insert_pdf(bag)
        return gab.tobytes(garbage=4, deflate=True)
