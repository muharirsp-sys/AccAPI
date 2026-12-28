"""Tujuan: Surat program -> summary_program JSON (aturan promo per item + metadata Form ringkas) lewat AI (router Ariaseta,
        cadangan Mistral), tanpa aturan per principal di kode.
Caller: router Summary (/summary/program/*).
Dependensi: httpx, PyMuPDF, summary_ai (penyedia, OCR halaman, skema), summary_mistral (halaman PDF, foto -> PDF),
            summary_store (cache), prompts/prompt_summary_program.md, prompts/summary_program.schema.json,
            prompts/summary_program_referensi.md.
Main Functions: ekstrak (teks/OCR -> saring_lampiran -> beberapa bacaan -> sepakat per bagian -> aturan umum -> penjaga), gaya,
                sepakat, umum, jaga, fakta, gabung, rapikan.
Side Effects: HTTPS berbayar ke penyedia summary_ai (bawaan router.ariaseta.com; SUMMARY_AI_PROVIDER=mistral -> api.mistral.ai):
              OCR per halaman (Mistral: dua kali, biasa + tabel 300 dpi) dan chat tiga pembaca (surat >= 4 halaman, atau
              jawaban yang terpotong di batas token, dibaca per halaman). Hasil OCR dan pembaca di-cache di summary_kv
              "summary-program-v1". Tidak menulis ke Accurate; tidak me-log isi surat atau kunci API.

KENAPA SUSUNANNYA BEGINI (diukur 30 Okt 2026 terhadap Form Oktober yang disetujui pemilik, 9 principal, 1.749 fakta;
alat ukur dan laporannya di tmp/ukur_mistral/):
- Model tidak bisa dijamin "persis sama". Satu pembaca terbaik (Large 4 + gambar halaman) mencocokkan 81% fakta;
  versi model lain bisa naik di satu principal dan turun di principal lain.
- Keamanan datang dari PENJAGA: setiap keraguan menjadi flag perlu_cek/kritis yang harus dijawab pemilik sebelum cetak
  (gerbang 0 flag, pemilik 28 Okt). Dengan penjaga + dua pembaca pemeriksa, kesalahan yang lolos tanpa tanda 27/1.749.
- Pemeriksa WAJIB model berbeda: Large 4 dua kali saling mengiyakan kesalahan yang sama (193 lolos).
- Semua aturan di sini lintas principal. Kekhususan principal hidup di referensi (teks) dan master barang (data).
- 14 Des 2026: pembaca utama DeepSeek v4.1 Flash lewat router Ariaseta; satu bacaan 87-91% cocok / 89-94% tepat dan tidak stabil
  antar-jalan (Mistral Large 4 83,6 / 87,0). Pemilik: DeepSeek saja, maksimalkan hasilnya, jangan ganti model. Yang dipasang
  (diukur 14 Des, alat scratch/ukur_produksi): halaman PDF digital tanpa OCR (summary_ai.teks_digital), surat kecil dibaca
  per surat (PER_BERKAS), pembaca utama dibaca SAMPEL_UTAMA kali + pemeriksa lalu sepakat() per bagian, aturan pasti dari Form
  disetujui pindah ke kode (umum: diskon % + bonus = diskon_persen, satuan bonus sinonim, L09 strata potongan yang benefitnya
  naik), penjaga G9 periode lewat (L06, hanya tanya: Form MSM Okt yang disetujui tetap memuat 223 berakhir 30 Sep) dan G10
  satuan PAK (L23). Hasil susunan akhir: 97,3% cocok; lolos tanpa tanda 143 -> 19 dari 1.749 (Priskila 16, Vinda 3). Angka ini
  OPTIMISTIS: gabungan dua jalan, referensi disusun dari Form yang sama, dan alat ukur tidak memeriksa nominal_per (Fonterra
  "Rp3.000/6 RTG" salah di 3 dari 4 jalan). Dahlia per surat 86-100% (sekaligus pernah 40%). Model dan alasannya di summary_ai.
- 15 Des 2026: Form lengkap Desember URC (7 surat) + Gumindo (4 surat) dibandingkan dengan Form manual. Dari situ: "Rp per N satuan" =
  paket (umum), lampiran toko nasional disaring (saring_lampiran, URC 026 148 rb -> 6 rb huruf), gambar tabel yang tertempel di halaman
  digital di-OCR (summary_ai.gambar_tertempel), foto berukuran halaman piksel di-render setara A4 (HTTP 413), dan gaya tulis Form
  meniru Summary terakhir yang disetujui dengan angka disamarkan (gaya).
  Hasil: Form Desember 228/228 fakta sama dengan manual; Form Okt satu jalan penuh 8 principal (tanpa Priskila) 923/925, lolos tanpa
  tanda 1. Priskila satu jalan baru: 779/824 tanpa fakta salah, sesudah _samakan_kode 812/824. Sisa 12: 6 = Deo Body Mist yang memang
  dikeluarkan pemilik 8 Nov (Form Okt lebih lama dari keputusan itu), 6 = Body Mist 50ml MTI yang ditandai G8. Tanpa tanda: 0.
- 15 Des 2026 (pemeriksa independen): aturan kode berlaku sama di semua pembaca, jadi G7 tidak melihat kesalahannya. Karena itu aturan yang
  mengganti atau membuang isi surat wajib sempit DAN melapor lewat flag: daftar toko yang disaring (_flag_lampiran), bacaan yang gagal,
  alamat email klaim yang beda dari Summary lalu, catatan yang tidak dicetak. Catatan seksi yang belum tertulis di bagian lain tetap
  dicetak. Kode P> Primarasa/Collins tidak dibuang (pemilik 20 Nov): surat Collins 0 -> 37/37 fakta.
"""
import asyncio
import base64
import hashlib
import json
import os
import re
from collections import Counter
from datetime import date
from pathlib import Path

import fitz
import httpx

import summary_ai
import summary_mistral
from summary_program_form import teks_benefit
from summary_store import JsonStore

PROMPTS = Path(__file__).resolve().parent / "prompts"
PER_HALAMAN = 4  # surat >= 4 halaman dibaca per halaman: Priskila 9 halaman sekaligus = 504 / koneksi diputus
# Router: pembaca utama membaca tiap bagian SAMPEL_UTAMA kali (+ pemeriksa); per bagian dipakai bacaan yang paling disepakati
# (sepakat), sisanya jadi pemeriksa penjaga G7. Paket Ariaseta menanggung DeepSeek, jadi bacaan ulang tidak menambah tagihan.
SAMPEL_UTAMA = max(1, int(os.getenv("SUMMARY_SAMPEL_UTAMA", "2")))
# Beberapa surat kecil: satu panggilan per surat (surat lain tetap konteks). Dibaca sekaligus, DeepSeek kadang melewatkan satu surat
# utuh (Dahlia MT, 14 Des 2026); per surat juga membuat sepakat() memilih bacaan terbaik untuk tiap surat.
PER_BERKAS = os.getenv("SUMMARY_PER_BERKAS", "1") != "0"
# Area distributor (L24): baris toko area lain di lampiran digital dibuang sebelum dibaca (saring_lampiran).
_WILAYAH = "Sulawesi,Makassar,Makasar,Kendari,Sulsel,Sul-Sel,Sul Sel,Gowa,Maros"
_daftar_wilayah = lambda t: [re.escape(w.strip()) for w in t.split(",") if w.strip()]
WILAYAH = re.compile("|".join(_daftar_wilayah(os.getenv("SUMMARY_WILAYAH", "")) or _daftar_wilayah(_WILAYAH)), re.I)  # kosong = bawaan, bukan cocok semua
# outlet_khusus yang HANYA menyebut area seluruh distributor ("Area Sulawesi", "Kalimantan, Sulawesi, Sumbagsel") bukan batasan (L24);
# "Sulawesi Barat" atau nama kota adalah batasan, jadi arah mata angin sengaja tidak ada di sini
KATA_AREA = re.compile(r"\b(?:area|wilayah|pulau|regional|outlet|hanya|berlaku|untuk|di|dan|serta|khusus|kalimantan|sumatera|sumatra|sumbags?el|sumbagut|"
                       r"sumbagteng|jawa|bali|nusa tenggara|nusra|ntb|ntt|maluku|papua|sulawesi|indonesia|nasional)\b|[\W_]+", re.I)
# daerah di luar wilayah distributor; "Area: Sumbagut, Jabodetabek" pada satu baris = baris itu bukan untuk kita (L24)
AREA_LAIN = re.compile(r"\b(?:aceh|sumut|sumbar|sumsel|sumbagut|sumbags?el|sumbagteng|sumatera|sumatra|medan|riau|jambi|palembang|lampung|jabodetabek|dki|jakarta|"
                       r"banten|jabar|jateng|jatim|jawa|bandung|surabaya|diy|yogyakarta|bali|nusra|nusa tenggara|ntb|ntt|kalimantan|kalbar|kalsel|kaltim|kalteng|"
                       r"maluku|papua)\b", re.I)
PERSEN = re.compile(r"(?:\d+(?:[.,]\d+)?\s*%?\s*\+\s*)*\d+(?:[.,]\d+)?\s*%")  # "10% + 5%", "8+3+1.5%"
CR = re.compile(r"^\s*(CR|COST\s*RATIO)\b", re.I)  # Gemini menamai kolom CR "Cost Ratio Promo" (Priskila 1 Nov 2026)
LUAR_CAKUPAN = ("voucher", "gimmick", "sewa_display")  # pemilik 19 Jul 2026, L14; hanger permanent dikecualikan (29 Okt)
KOLOM = ("kode_barang", "nama_barang", "kelompok_barang", "variant", "gramasi", "satuan_kecil", "isi_per_karton")
SATUAN = {"RENCENG": "RTG", "RTG": "RTG", "CS": "CTN", "CTN": "CTN", "KARTON": "CTN", "KRT": "CTN", "CASE": "CTN", "DUS": "DUS",
          "PCS": "PCS", "PC": "PCS", "PIECE": "PCS", "PACK": "PAK", "PAK": "PAK", "BOX": "BOX", "DB": "BOX"}  # db = display box (URC Cloud 9)
# satuan bonus sinonim -> nama di Form yang disetujui ("FREE 1 CS" URC = 1 CTN); satuan ketentuan sudah enum skema
SINONIM_SATUAN = {"CS": "CTN", "CASE": "CTN", "KARTON": "CTN", "KRT": "CTN", "RENCENG": "RTG", "PC": "PCS", "PIECE": "PCS"}
POTONGAN = ("diskon_persen", "potongan_nominal", "cut_price")
# "Rp20.000 per 2 karton" / "Rp3.000/6 RTG": potongan untuk N satuan sekaligus, bukan per satuan
PER_N = re.compile(r"(?:\bper|\bsetiap|\btiap|\d{3}\s*/)\s*(\d+)\s*(?:KARTON|CTN|KRT|CS|RENCENG|RTG|PCS|PAK|PACK|BOX|DUS)\b", re.I)
KEMASAN = [{"SACHET", "SCH", "SACH"}, {"BOX", "BX"}, {"BTL", "BOTOL", "BOTTLE"}, {"POUCH", "PCH"}, {"KALENG", "KLG", "CAN"},
           {"POLYBAG"}, {"PAIL"}, {"JAR"}, {"TUBE"}]


# ---------------------------------------------------------------- penyedia AI (summary_ai)

def _kunci(*bagian):
    return hashlib.sha256(json.dumps(bagian, ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()


async def _simpan(kunci, buat):
    """Cache OCR/pembaca: unggah ulang surat yang sama tidak membayar lagi. Kunci memuat model + isi perintah."""
    store = JsonStore("summary-program-v1")
    if (ada := store.get(kunci)) is not None:
        return ada
    nilai = await buat()
    store[kunci] = nilai
    return nilai


async def ocr(http, raw, tabel=False):
    """Teks per halaman. Router: OCR chat gambar 200 dpi yang sudah menulis tabel HTML, jadi tidak ada OCR tabel kedua.
    Mistral: tabel=True = gambar 300 dpi + tabel HTML (isi tabel padat Vinda terbaca); dipakai penjaga angka."""
    if summary_ai.nama() != "mistral":
        return [] if tabel else await summary_ai.ocr_teks(http, raw)
    with fitz.open(stream=raw, filetype="pdf") as doc:
        n = doc.page_count

    async def satu(i):
        if tabel:
            with fitz.open(stream=raw, filetype="pdf") as doc:
                png = doc[i].get_pixmap(dpi=300).tobytes("png")
            dok = {"type": "image_url", "image_url": "data:image/png;base64," + base64.b64encode(png).decode()}
        else:
            dok = {"type": "document_url", "document_url": "data:application/pdf;base64," + base64.b64encode(summary_mistral.page_pdf(raw, i)).decode()}
        out = await summary_ai.post(http, "ocr", {"model": summary_mistral.MODEL, "document": dok, "table_format": "html" if tabel else "markdown"})
        return "\n".join(summary_mistral.page_text(p) for p in out["pages"])

    async def semua():
        return list(await asyncio.gather(*(satu(i) for i in range(n))))
    return await _simpan(_kunci("ocr", summary_mistral.MODEL, tabel, hashlib.sha256(raw).hexdigest()), semua)


# ---------------------------------------------------------------- perintah

def _blok(md, judul):
    return re.search(rf"## {re.escape(judul)}.*?```text\n(.*?)```", md, re.S).group(1)


def referensi(principal):
    """Bagian 'Lintas principal' + bagian principal ini saja (template prompt §2)."""
    t = (PROMPTS / "summary_program_referensi.md").read_text(encoding="utf-8")
    rata = lambda s: re.sub(r"[^A-Z0-9]", "", s.upper())
    bag = next((m.group(0) for m in re.finditer(r"### (.+?)\n.*?(?=\n### |\Z)", t, re.S)
                if rata(principal) and rata(m.group(1)).startswith(rata(principal))), "")
    return t[t.index("## Lintas principal"):t.index("## Per principal")] + bag


SKEMA = json.loads((PROMPTS / "summary_program.schema.json").read_text(encoding="utf-8"))


def saring_lampiran(teks):
    """Lampiran daftar toko nasional -> hanya baris toko kita. URC 026 (17 halaman, 14 lampiran, 5 toko Makassar) = 148 rb -> 9 rb
    huruf; tanpa ini tiap halaman dibaca beberapa kali dengan surat utuh sebagai konteks. Hanya halaman teks digital yang punya kepala
    tabel AREA/REGION + OUTLET/TOKO dan >= 10 baris berkolom; teks biasa di halaman itu dipertahankan. Toko kita = baris berkode
    pelanggan kita (C-..., format Accurate; distributor lain memakai MD-/TS/angka); tanpa kode itu di surat = baris di WILAYAH.
    -> (teks per halaman, [nomor halaman yang masih berisi], {halaman yang barisnya dibuang}, laporan): gambar halaman yang disaring tidak
    dikirim, karena model membaca toko Manado dari gambarnya walau teksnya sudah disaring (15 Des 2026). laporan = None atau
    {dipakai, wilayah: baris WILAYAH yang tidak dipakai, lain}: selalu ditampilkan ke peninjau (_flag_lampiran), tidak dibuang diam-diam."""
    tabel, disaring = {}, set()
    for n, t in enumerate(teks, 1):
        baris = t.splitlines()
        kepala = next((i for i, b in enumerate(baris[:15]) if re.search(r"\b(REGION|AREA|WILAYAH)\b", b, re.I) and re.search(r"OUTLET|TOKO", b, re.I)), None)
        toko = [b for b in baris[kepala + 1:] if len(re.split(r"\s{2,}", b.strip())) >= 4] if kepala is not None else []
        if n > 1 and t.startswith(summary_ai.TANDA_DIGITAL) and len(toko) >= 10:
            tabel[n] = toko
    kode_kita = re.compile(r"\bC-[A-Z0-9]{3,}\b")
    berkode = any(kode_kita.search(b) for bs in tabel.values() for b in bs)
    kita = (lambda b: kode_kita.search(b)) if berkode else (lambda b: WILAYAH.search(b))
    semua = [b for bs in tabel.values() for b in bs]
    laporan = {"dipakai": sum(1 for b in semua if kita(b)), "wilayah": [b for b in semua if not kita(b) and WILAYAH.search(b)],
               "lain": sum(1 for b in semua if not kita(b) and not WILAYAH.search(b))} if any(not kita(b) for b in semua) else None
    out, isi = [], []
    for n, t in enumerate(teks, 1):
        buang = {b for b in tabel.get(n, ()) if not kita(b)}
        if buang and len(buang) == len(set(tabel[n])):
            out.append("(lampiran daftar toko area lain; tidak ada toko distributor ini)")
            continue
        isi.append(n)
        if buang:
            disaring.add(n)
        out.append("\n".join(b for b in t.splitlines() if b not in buang) + "\n(baris toko distributor/area lain tidak ditampilkan)" if buang else t)
    return out, isi, disaring, laporan


def _flag_lampiran(nama, x):
    """Peninjau selalu diberi tahu daftar toko yang disaring; wajib dijawab bila tidak ada toko kita atau ada baris di wilayah kita yang dilewati."""
    rapi = lambda b: re.sub(r"\s{2,}", " | ", b.strip())[:90]
    pesan = f"Penjaga: daftar toko di {nama}: {x['dipakai']} toko dipakai, {len(x['wilayah']) + x['lain']} baris milik distributor atau area lain dilewati"
    if x["wilayah"]:
        pesan += (f". {len(x['wilayah'])} di antaranya ada di wilayah kita tetapi tidak punya kode pelanggan C-…, mis. " + "; ".join(rapi(b) for b in x["wilayah"][:3])
                  + ". Pastikan itu memang bukan toko kita")
    if not x["dipakai"]:
        pesan += ". Tidak ada toko kita di daftar ini. Pastikan programnya memang bukan untuk kita"
    return {"jenis": "tidak_konsisten", "tingkat": "perlu_cek" if x["wilayah"] or not x["dipakai"] else "info", "program_id": None, "rule_id": None,
            "pesan": pesan}


def gaya(contoh, maks=9000):
    """Cara menulis Form dari Summary terakhir yang disetujui (nama program, label, teks benefit, dokumen, keterangan) supaya hasil AI
    terbaca sama dengan Form pemilik. Semua angka disamarkan '#': model meniru susunan kata tanpa bisa menyalin angka bulan lalu
    (Gumindo 120gr Nov Rp20.000 -> Des Rp40.000). Kode barang tidak ikut."""
    samar = lambda t: re.sub(r"\d+(?:[.,]\d+)*", "#", str(t or ""))
    out = []
    for pr in (contoh or {}).get("programs", []):
        rs = [r for r in contoh["item_rules"] if r["program_id"] == pr["program_id"]]
        seksi = "; ".join(f"\"{samar(s['label'])}\" kolom " + ", ".join(f"\"{samar(k['label'])}\"" for k in s["kolom"]) for s in pr["sections"])
        out.append(f"- surat {pr['no_surat']}: nama \"{samar(pr['nama_program'])}\" | seksi {seksi} | benefit "
                   + ", ".join(dict.fromkeys(f"\"{samar(r['benefit']['teks_tampilan'])}\"" for r in rs)) + " | dokumen "
                   + ", ".join(f"\"{samar(x)}\"" for x in pr["syarat_claim"]["dokumen"]) + " | keterangan "
                   + ", ".join(f"\"{samar(x)}\"" for x in pr["keterangan"]))
    return "\n".join(out)[:maks]


def pesan(principal, master, tanggal, surat, gambar=(), halaman=None, fokus=None, contoh=None):
    """surat = [(nama_berkas, [teks per halaman])]; gambar = PNG base64 yang ikut dikirim (kosong = pembaca teks);
    halaman = mode per halaman; fokus = nomor FILE (1..) yang dibaca, file lain hanya konteks; contoh = Summary disetujui (gaya)."""
    md = (PROMPTS / "prompt_summary_program.md").read_text(encoding="utf-8")
    sistem = (_blok(md, "1. SYSTEM PROMPT").replace("{{NAMA_DISTRIBUTOR}}", os.getenv("SUMMARY_NAMA_DISTRIBUTOR", "CV. Surya Perkasa"))
              + "\n\nKeluarkan SATU objek JSON yang lolos JSON Schema berikut (tanpa teks lain):\n"
              + json.dumps(SKEMA, ensure_ascii=False))
    csv = "\n".join(";".join(str(x.get(k) or "") for k in KOLOM) for x in master)
    user = (_blok(md, "2. USER MESSAGE TEMPLATE").replace("{{TANGGAL_PROSES}}", tanggal).replace("{{NAMA_PRINCIPAL}}", principal)
            .replace("{{MASTER_BARANG_CSV}}", csv).replace("{{SUMMARY_LAMA_ATAU_KOSONG}}", "(kosong)")
            .replace("{{REFERENSI_KEPUTUSAN}}", referensi(principal)).replace("{{JUMLAH_FILE}}", str(len(surat))))
    if teks_gaya := gaya(contoh):
        user += ("\nCONTOH GAYA PENULISAN (Summary terakhir yang disetujui pemilik; # = angka disamarkan; tiru gayanya, isinya dari surat):\n"
                 + teks_gaya + "\n")
    user += "\nTeks surat per halaman (teks digital PDF atau hasil OCR):\n" + "".join(
        f"\n=== FILE {i}: {nama} ===\n" + "".join(f"\n--- halaman {n} ---\n{h}" for n, h in enumerate(hal, 1)) for i, (nama, hal) in enumerate(surat, 1))
    if halaman:
        user += (f"\n\nBAGIAN INI HANYA HALAMAN {halaman}: buat item_rules HANYA untuk baris produk/benefit yang tercetak di halaman "
                 f"{halaman}. Halaman lain hanya konteks. Program dan seksi tetap ditulis lengkap untuk rule halaman ini. Bila halaman "
                 f"{halaman} tidak memuat baris program, keluarkan programs, item_rules dan flags kosong.")
    if fokus:
        user += (f"\n\nBAGIAN INI HANYA FILE {fokus} ({surat[fokus - 1][0]}): buat programs, item_rules dan flags HANYA untuk program "
                 f"di file {fokus}, lengkap sampai tabel rinci per toko/outlet. File lain hanya konteks; jangan buat rule-nya. Bila file "
                 f"{fokus} tidak memuat program, keluarkan programs, item_rules dan flags kosong.")
    if not gambar:
        return sistem, user
    return sistem, [{"type": "text", "text": user + "\nGambar halaman surat terlampir berurutan. " + summary_ai.PETUNJUK_SUMBER}] + \
        [summary_ai.gambar(g) for g in gambar]


async def _panggil(http, model, sistem, isi, kode, effort=None):
    """Satu jawaban pembaca yang lolos skema. Jawaban terpotong di batas token -> {"terpotong": True} (ikut di-cache, jadi
    unggah ulang langsung membaca per halaman tanpa membayar percobaan sekaligus lagi)."""
    msgs = [{"role": "system", "content": sistem}, {"role": "user", "content": isi}]
    d, salah = None, ["belum ada jawaban"]
    for _ in range(2):  # prompt §3: gagal validasi -> kirim ulang sekali dengan errornya
        teks, alasan = await summary_ai.chat(http, model, msgs, summary_ai.format_json(SKEMA, "summary_program"), effort)
        if alasan == "length":
            return {"terpotong": True}
        teks = summary_ai.ambil_json(teks)
        try:
            d = json.loads(teks)
            # Mistral: json_schema strict ditegakkan server. Router: json_object, skema diperiksa di sini.
            salah = [] if summary_ai.nama() == "mistral" else summary_ai.skema_salah(d, SKEMA)
            err = salah or validasi(d, kode)
        except (json.JSONDecodeError, KeyError, TypeError) as e:
            err = salah = [f"JSON tidak sesuai: {e}"]
        if not err:
            return d
        msgs += ([{"role": "assistant", "content": teks}] if teks.strip() else []) + [  # pesan assistant kosong ditolak sebagian router
                 {"role": "user", "content": "Output gagal validasi:\n" + "\n".join(err[:40]) + "\nKirim ulang JSON lengkap yang sudah diperbaiki."}]
    if salah or not isinstance(d, dict) or not isinstance(d.get("item_rules"), list):
        # hanya jalur field (bukan nilai) di pesan: nilai berasal dari isi surat
        raise ValueError(f"Hasil bacaan {model} tidak lengkap, jadi tidak dipakai. Coba lagi" + (f" (rincian: {salah[0].split(':')[0][:120]})" if salah else ""))
    return d  # sisa error referensi dibereskan rapikan() dan dilaporkan sebagai flag


async def baca(http, model, gambar, principal, master, tanggal, berkas, sampel=0, contoh=None):
    """Satu pembaca atas semua berkas. Surat kecil sekaligus; surat >= PER_HALAMAN halaman per halaman (surat utuh sebagai konteks).
    Jawaban sekaligus yang terpotong di batas token (DeepSeek 65.536 termasuk penalaran) dibaca ulang per halaman; satu halaman
    yang masih terpotong (router) diulang sekali dengan reasoning_effort low (Priskila hal 3, 14 Des 2026).
    -> daftar BAGIAN dengan urutan tetap untuk semua pembaca (tiap surat kecil (PER_BERKAS; mati = sekaligus), lalu tiap halaman
    surat besar); satu bagian =
    daftar jawaban (lebih dari satu bila jawaban sekaligus terpotong lalu dibaca per halaman). sampel > 0 = bacaan ulang model
    yang sama dengan kunci cache sendiri (sepakat())."""
    ulang = ("sampel", sampel) if sampel else ()
    kode = {x["kode_barang"] for x in master}
    isi_hal = lambda b: b.get("isi") or list(range(1, len(b["teks"]) + 1))  # tanpa lampiran toko area lain (saring_lampiran)
    kecil = [b for b in berkas if len(isi_hal(b)) < PER_HALAMAN]
    sendiri = PER_BERKAS and len(kecil) > 1
    tugas = ([(kecil, None, j) for j in range(1, len(kecil) + 1)] if sendiri else [(kecil, None, None)] if kecil else []) + \
        [([b], n, None) for b in berkas if len(isi_hal(b)) >= PER_HALAMAN for n in isi_hal(b)]

    async def satu(bs, n, fokus=None):
        dibaca = [bs[fokus - 1]] if fokus else bs
        gb = [g for b in dibaca for i, g in enumerate(b["gambar"], 1) if (i == n if n else i in isi_hal(b)) and i not in b.get("disaring", ())] if gambar else []
        sistem, isi = pesan(principal, master, tanggal, [(b["nama"], b["teks"]) for b in bs], gb, n, fokus, contoh)
        d = await _simpan(_kunci("baca", model, sistem, isi, *ulang), lambda: _panggil(http, model, sistem, isi, kode))
        satu_halaman = n or sum(len(isi_hal(b)) for b in dibaca) == 1
        if d.get("terpotong") and satu_halaman and summary_ai.nama() != "mistral":  # penalaran menghabiskan batas keluaran
            d = await _simpan(_kunci("baca", model, sistem, isi, "low", *ulang), lambda: _panggil(http, model, sistem, isi, kode, "low"))
        if not d.get("terpotong"):
            return [d]
        if satu_halaman:
            raise ValueError(f"{'Halaman ' + str(n) if n else 'Surat ini'} terlalu panjang untuk dibaca {model} "
                             f"(batasnya {summary_ai.model('maks_keluaran')} token). Pecah suratnya menjadi beberapa berkas, lalu coba lagi")
        return [x for bag in await asyncio.gather(*(satu([b], k) for b in dibaca for k in isi_hal(b))) for x in bag]
    return list(await asyncio.gather(*(satu(bs, n, j) for bs, n, j in tugas)))


def sepakat(calon):
    """Indeks calon (hasil satu bagian dari beberapa pembaca, sudah umum()) dengan fakta() TERBANYAK yang juga dibaca calon lain;
    seri -> urutan terkecil (pembaca utama). DeepSeek tidak stabil antar-jalan (Dahlia 80 -> 23,6 dengan alat dan OCR sama,
    14 Des 2026); fakta yang hanya dibaca satu calon ditandai penjaga G7, jadi yang dikejar di sini kelengkapan yang terbukti.
    Diukur 14 Des 2026 (15 principal-jalan, 3 calon): cocok/tepat utama saja 90,1/92,5; Jaccard-medoid 94,3/95,3; aturan ini
    96,2/94,9; batas atas (selalu calon terbaik) 96,4/95,7."""
    fs = [Counter(fakta(c)) for c in calon]

    def didukung(i):
        lain = Counter()
        for j, g in enumerate(fs):
            if j != i:
                lain |= g
        return sum((fs[i] & lain).values())
    return max(range(len(fs)), key=lambda i: (didukung(i), -i))


# ---------------------------------------------------------------- bentuk data

def gabung(ds):
    """Gabung hasil per bagian: program/rule dinomori ulang (P1.., R1..), id seksi/kolom ikut awalan program barunya."""
    if len(ds) == 1:
        return ds[0]
    out, np_, nr = {**ds[0], "programs": [], "item_rules": [], "flags": []}, 0, 0
    for d in ds:
        pm = {x["program_id"]: f"P{np_ + i}" for i, x in enumerate(d["programs"], 1)}
        rm = {x["rule_id"]: f"R{nr + i}" for i, x in enumerate(d["item_rules"], 1)}
        ganti = lambda t: re.sub(r"^P\d+", lambda m: pm.get(m.group(0), m.group(0)), t)
        for pr in d["programs"]:
            pr["program_id"] = pm[pr["program_id"]]
            for sc in pr["sections"]:
                sc["section_id"] = ganti(sc["section_id"])
                for k in sc["kolom"]:
                    k["kolom_id"] = ganti(k["kolom_id"])
        for r in d["item_rules"]:
            r.update(rule_id=rm[r["rule_id"]], program_id=pm.get(r["program_id"], r["program_id"]),
                     section_id=ganti(r["section_id"]), kolom_id=ganti(r["kolom_id"]))
        for f in d["flags"]:
            f.update(program_id=f["program_id"] and pm.get(f["program_id"], f["program_id"]), rule_id=f["rule_id"] and rm.get(f["rule_id"], f["rule_id"]))
        out["programs"] += d["programs"]
        out["item_rules"] += d["item_rules"]
        out["flags"] += d["flags"]
        np_, nr = np_ + len(pm), nr + len(rm)
    out["validasi"] = {k: sum(d["validasi"][k] for d in ds) for k in ds[0]["validasi"]}
    return out


def validasi(d, kode):
    """Referensi antar id + kode di master (schema sendiri sudah ditegakkan Mistral lewat json_schema strict)."""
    err = []
    progs = {p["program_id"] for p in d["programs"]}
    secs = {s["section_id"]: p["program_id"] for p in d["programs"] for s in p["sections"]}
    kols = {k["kolom_id"]: s["section_id"] for p in d["programs"] for s in p["sections"] for k in s["kolom"]}
    ids = [r["rule_id"] for r in d["item_rules"]]
    err += [f"rule_id ganda {i}" for i in {i for i in ids if ids.count(i) > 1}]
    for r in d["item_rules"]:
        rid = r["rule_id"]
        if r["program_id"] not in progs:
            err.append(f"{rid}: program_id {r['program_id']} tidak ada")
        if secs.get(r["section_id"]) != r["program_id"]:
            err.append(f"{rid}: section_id {r['section_id']} bukan milik {r['program_id']}")
        if kols.get(r["kolom_id"]) != r["section_id"]:
            err.append(f"{rid}: kolom_id {r['kolom_id']} bukan milik {r['section_id']}")
        err += [f"{rid}: kode {k} tidak ada di master" for k in r["barang"]["kode_barang"] + ((r["benefit"]["bonus"] or {}).get("kode_barang") or [])
                if k not in kode]
    err += [f"flag: program_id {f['program_id']} tidak ada" for f in d["flags"] if f["program_id"] and f["program_id"] not in progs]
    err += [f"flag: rule_id {f['rule_id']} tidak ada" for f in d["flags"] if f["rule_id"] and f["rule_id"] not in ids]
    return err


def rapikan(d, kode):
    """Sesudah semua langkah: kode di luar master dikosongkan + ditandai, flag yatim dibuang, hitungan validasi dihitung kode."""
    for r in d["item_rules"]:
        for wadah in (r["barang"], r["benefit"]["bonus"] or {}):
            if salah := [k for k in wadah.get("kode_barang") or [] if k not in kode]:
                wadah["kode_barang"] = [k for k in wadah["kode_barang"] if k in kode]
                d["flags"].append(_flag("tidak_ada_di_master", "perlu_cek", r, f"kode {', '.join(salah[:5])} tidak ada di master, jadi dihapus dari baris ini. Cocokkan barangnya dengan surat"))
    progs, ids = {p["program_id"] for p in d["programs"]}, {r["rule_id"] for r in d["item_rules"]}
    d["flags"] = [f for f in d["flags"] if (not f["program_id"] or f["program_id"] in progs) and (not f["rule_id"] or f["rule_id"] in ids)]
    d["validasi"].update(jumlah_item_rules=len(d["item_rules"]), jumlah_rule_tanpa_kode=sum(1 for r in d["item_rules"] if not r["barang"]["kode_barang"]))
    return d


def indeks_master(master):
    m = {}
    for x in master:
        m.setdefault(x["kode_barang"], []).append(x)
    return m


# ---------------------------------------------------------------- aturan umum (keputusan pemilik lintas principal)

def _segarkan(barang, buang, m):
    """Teks kelompok/gramasi yang hanya milik kode terbuang ikut dibuang (URC 'PIATTOS, P> PIATTOS' -> 'PIATTOS')."""
    for f in ("kelompok_barang", "gramasi"):
        nilai = lambda ks: {x[f].upper() for k in ks for x in m.get(k, [])}
        basi = nilai(buang) - nilai(barang["kode_barang"])
        tk = (barang[f] or "").split(", ")
        if barang["kode_barang"] and any(t.strip().upper() in basi for t in tk):
            barang[f] = ", ".join(t for t in tk if t.strip().upper() not in basi)


def _batas_strata(d):
    """L09 batas atas strata = minimum strata berikutnya - 1, HANYA strata potongan murni (diskon/potongan/cut price tanpa bonus) dalam
    satu seksi dengan barang, satuan, basis, channel, daftar dan tipe outlet sama (tipe bertingkat "Grosir Bintang 1/2/3" dihitung sama;
    Retail dan Grosir tidak: pembeli Retail di atas minimum Grosir akan kehilangan diskonnya).
    Benefit wajib naik (tidak turun) seiring minimum dan satuannya sama: ">= 4 renceng Rp50.000 (tambahan)" + ">= 12 renceng
    Rp25.000" Fonterra = dua program hanger berdampingan, bukan strata. Strata bonus kelipatan (Dahlia Nov 2026) dan hanger dibiarkan:
    Form yang disetujui menulisnya tanpa batas atas. Diuji 14 Des 2026 pada 35 Form disetujui (Okt-Des 2026): tidak ada yang berubah;
    DeepSeek melupakannya di Fonterra Grosir."""
    grup = {}
    for r in d["item_rules"]:
        k, sg = r["ketentuan"], r.get("segmen") or {}
        if isinstance(k["min"], (int, float)) and not isinstance(k["min"], bool) and float(k["min"]).is_integer() and r["barang"]["kode_barang"]:
            kunci = (r["section_id"], tuple(sorted(r["barang"]["kode_barang"])), k["satuan"], k.get("basis"), sg.get("channel"),
                     tuple(sg.get("kode_outlet") or ()), " ".join(re.findall(r"[a-z]+", (sg.get("tipe_outlet") or "").lower())))
            grup.setdefault(kunci, []).append(r)
    for rs in grup.values():
        if any(r["benefit"]["tipe"] not in POTONGAN or r["benefit"]["bonus"] for r in rs):
            continue
        if len({x["satuan"] for r in rs for x in r["benefit"]["komponen"]}) != 1 or \
                len({r["benefit"]["nominal_per"] for r in rs if r["benefit"]["tipe"] == "potongan_nominal"}) > 1:
            continue  # Rp10.000/CTN dan Rp20.000/2 CTN bukan strata naik (Gumindo 0181)
        nilai = [sum(float(x["nilai"]) for x in r["benefit"]["komponen"]) for r in sorted(rs, key=lambda r: r["ketentuan"]["min"])]
        if any(b < a for a, b in zip(nilai, nilai[1:])):
            continue
        batas = sorted({int(r["ketentuan"]["min"]) for r in rs})
        for r in rs:
            k = r["ketentuan"]
            if k["max"] is None and (atas := [x for x in batas if x > k["min"]]):
                k["max"] = atas[0] - 1


# Status berkas, bukan isi surat: benda berkas + belum/tidak tersedia, TANPA kelanjutan ("Barang tidak tersedia tidak diganti" = syarat, tetap)
STATUS = (r"(?:(?:list|daftar|excel|file\s+excel|lampiran\s+(?:daftar|list|toko|outlet))\b[^();,.]{0,40}?\s(?:tidak|belum)\s+(?:tersedia|diunggah|dilampirkan|disertakan)"
          r"(?:\s+(?:pada|di|dalam|ke)\s+(?:file|surat|berkas|lampiran|sistem)(?:\s+surat)?)?)")
# penjelasan pembaca tentang cara mengisi Form, bukan syarat surat: kode bonus/banded dikeluarkan (L01), kolom strata digabung
PENJELASAN = (r"^kode\b[^;]*\bBND\b[^;]*tidak ikut[^;]*$|^strata\b.*\bdigabung\b.*\bbenefit(?:nya)?\s+(?:sama|identik)\b|"
              r"^strata\b.*\bbenefit(?:nya)?\s+(?:sama|identik)\b.*\bdigabung\b")
RUJUKAN = r"L\d{2}(?:\s*(?:[/,&]|dan)\s*L\d{2})*"  # nomor aturan internal prompts/summary_program_referensi.md


def _hanya_area_lain(teks):
    """"Area: Sumbagut, Jabodetabek, Jabar (min. 1 CTN)" -> True; ada wilayah kita, nasional, atau syarat lain di teksnya -> False."""
    t = re.sub(r"\([^()]*\)|\s-\s*min\b.*$", " ", teks or "", flags=re.I)
    sisa = re.sub(r"\b(?:barat|timur|tengah|selatan|utara)\b", "", KATA_AREA.sub(" ", AREA_LAIN.sub(" ", t)), flags=re.I)
    return bool(AREA_LAIN.search(t)) and not WILAYAH.search(teks) and not re.search("nasional|indonesia|semua|seluruh", teks, re.I) and not sisa.strip()


def _buang_area_lain(d):
    """L24: baris yang suratnya sendiri menyebut hanya untuk area lain dikeluarkan dan dilaporkan. DeepSeek kadang tetap membuatnya walau
    catatannya bilang tidak (Gumindo 0181 di produksi 16 Des 2026: Rp10.000/CTN untuk Jabodetabek dst. lolos tanpa peringatan).
    Program yang SEMUA barisnya area lain tidak dibuang, tetapi ditanyakan."""
    seksi = {s["section_id"]: s for pr in d["programs"] for s in pr["sections"]}
    kolom = {k["kolom_id"]: k for s in seksi.values() for k in s["kolom"]}
    teks = lambda r: [*(r["ketentuan"].get("syarat_tambahan") or []), (kolom.get(r["kolom_id"]) or {}).get("label"),
                      (seksi.get(r["section_id"]) or {}).get("label"), (seksi.get(r["section_id"]) or {}).get("outlet_khusus")]
    lain = {r["rule_id"]: t for r in d["item_rules"] for t in teks(r) if _hanya_area_lain(t)}
    for pr in d["programs"]:
        rs = [r for r in d["item_rules"] if r["program_id"] == pr["program_id"]]
        kena = [r for r in rs if r["rule_id"] in lain]
        if not kena:
            continue
        if len(kena) == len(rs):
            d["flags"].append({"jenis": "tidak_konsisten", "tingkat": "perlu_cek", "program_id": pr["program_id"], "rule_id": None,
                               "pesan": f"Penjaga: semua baris {pr['no_surat']} hanya untuk area lain ({lain[kena[0]['rule_id']]}). Pastikan program ini memang untuk kita"})
            continue
        ids = {r["rule_id"] for r in kena}
        d["item_rules"] = [r for r in d["item_rules"] if r["rule_id"] not in ids]
        sisa = {r["kolom_id"] for r in d["item_rules"]}
        for s in pr["sections"]:
            s["kolom"] = [k for k in s["kolom"] if k["kolom_id"] in sisa]
        pr["sections"] = [s for s in pr["sections"] if s["kolom"]]
        d["flags"] = [f for f in d["flags"] if f["rule_id"] not in ids]
        d["flags"].append({"jenis": "di_luar_cakupan", "tingkat": "info", "program_id": pr["program_id"], "rule_id": None,
                           "pesan": f"{len(kena)} baris {pr['no_surat']} untuk area lain tidak dipakai: "
                                    + "; ".join(dict.fromkeys(f"{r['benefit']['teks_tampilan']} ({lain[r['rule_id']]})" for r in kena))})


def _samakan_kode(d):
    """Nama barang + varian yang sama dalam satu surat = kode yang sama. Baris yang kodenya hanya sebagian dilengkapi dari baris lain bila
    daftar yang lengkap dipakai lebih banyak baris (minimal dua); tetap ditandai karena menambah barang. DeepSeek mengisi tabel MTI
    Priskila hanya dengan FM, padahal Retail/Grosir/SO di surat yang sama FM + HM (39 fakta, 15 Des 2026). 35 Form disetujui: tanpa kecuali."""
    surat = {pr["program_id"]: pr["no_surat"] for pr in d["programs"]}
    rapat = lambda t: " ".join(re.findall(r"[a-z0-9]+", (t or "").lower()))
    grup = {}
    for r in d["item_rules"]:
        b = r["barang"]
        if b["kode_barang"] and rapat(b["nama_di_surat"]):  # tanpa kode = memang belum ada di master, bukan terlewat
            grup.setdefault((surat.get(r["program_id"]), rapat(b["nama_di_surat"]), rapat(b.get("variant")), rapat(b["gramasi"])), []).append(r)
    for rs in grup.values():
        n = Counter(frozenset(r["barang"]["kode_barang"]) for r in rs)
        penuh = max(n, key=lambda s: (n[s], len(s)))
        contoh = next(r for r in rs if frozenset(r["barang"]["kode_barang"]) == penuh)
        for r in rs:
            lama = frozenset(r["barang"]["kode_barang"])
            if lama < penuh and n[penuh] > max(1, n[lama]):
                bonus = r["benefit"]["bonus"]
                if bonus and frozenset(bonus.get("kode_barang") or []) == lama:  # bonus barang yang sama ikut lengkap
                    bonus["kode_barang"] = list(contoh["barang"]["kode_barang"])
                r["barang"]["kode_barang"] = list(contoh["barang"]["kode_barang"])
                r["barang"]["kelompok_barang"] = contoh["barang"]["kelompok_barang"]
                d["flags"].append(_flag("tidak_konsisten", "perlu_cek", r, f"{len(penuh - lama)} kode barang ditambahkan supaya sama dengan "
                                        f"{n[penuh]} baris lain yang nama barangnya sama di surat ini. Pastikan baris ini memang berlaku untuk semua barang itu"))


def _isi_surat_saja(daftar, buang=None):
    """Form hanya memuat isi surat (pemilik 20 Nov 2026): rujukan aturan internal "(L08)", kalimat yang membahas aturan ("dicetak sesuai
    L24; ..."), dan status berkas ("list excel tidak tersedia") dibuang. Kode produk "L10" dan syarat seperti "klaim belum dikirim hangus"
    adalah isi surat, tetap. buang = daftar penampung teks yang dibuang; pemanggil menampilkannya sebagai flag."""
    bersih = []
    for asal in daftar or []:
        t = re.sub(rf"\s*\((?:(?:SELESAI|sesuai|ikut|mengikuti|lihat|aturan)\s+)*{RUJUKAN}\)", "", asal)
        inti = t
        t = re.sub(rf"\s*\({STATUS}\)|\s*;\s*{STATUS}(?=\s*(?:[;).]|$))", "", t, flags=re.I).strip()
        if re.search(r"\bkolom\s+K\d{1,2}\b", t, re.I):  # K1/K2 = kolom_id buatan pembaca, tidak tampak di Form; kalimat lain di catatan itu tetap
            t = "; ".join(x for x in re.split(r";\s*|(?<=[a-z)])\.\s+(?=[A-Z])", t) if not re.search(r"\bK\d{1,2}\b|\bitem_rules?\b", x, re.I))
        if re.fullmatch(rf"{STATUS}\.?", t, re.I) or re.search(PENJELASAN, t, re.I) or re.search(rf"\b(?:sesuai|ikut|mengikuti|menurut|berdasarkan)\s+(?:aturan\s+)?{RUJUKAN}", t, re.I):
            t = ""
        if buang is not None and t != inti.strip():
            buang.append(asal)
        bersih.append(t)
    return [t for t in bersih if t]


def _flag_dibuang(d, program_id, buang):
    if buang:
        d["flags"].append({"jenis": "data_tidak_tercantum", "tingkat": "info", "program_id": program_id, "rule_id": None,
                           "pesan": "Tidak dicetak di Form karena bukan syarat dari surat: " + " | ".join(buang)})


def umum(d, m):
    """L01/L02 kode B/P keluar, L14 luar cakupan (hanger tetap), kolom CR bukan potongan, 'N+M' = beli N gratis M, L08 kelipatan,
    "Rp per N satuan" = per paket, bonus + diskon % = diskon_persen, satuan bonus sinonim, L09 batas atas strata potongan,
    nama barang sama di satu surat = kode sama."""
    # Primarasa/Collins: programnya justru HANYA kode P> (pemilik 20 Nov 2026, pengecualian L02); tanpa ini semua barangnya terbuang
    akhiran = ("B",) if re.search("PRIMARASA|COLLINS", d.get("principal") or "", re.I) else ("B", "P")
    awalan = tuple(a + ">" for a in akhiran)
    for r in d["item_rules"]:
        for wadah in (r["barang"], r["benefit"]["bonus"] or {}):
            ks = wadah.get("kode_barang") or []
            sisa = [k for k in ks if not (k.endswith(akhiran) or any(x["nama_barang"].upper().startswith(awalan) for x in m.get(k, [])))]
            if len(sisa) != len(ks):
                wadah["kode_barang"] = sisa
                if wadah is r["barang"]:
                    _segarkan(wadah, set(ks) - set(sisa), m)
                    if not sisa:
                        d["flags"].append(_flag("tidak_ada_di_master", "perlu_cek", r, f"barang ini hanya punya kode bonus atau promo di master ({', '.join(ks[:5])}). "
                                                "Cari kode jualnya di Accurate (mis. yang berakhiran N) sebelum menyetujui"))
    hanger = lambda r: r["benefit"]["komponen"] and all("HANGER" in k["nama"].upper() for k in r["benefit"]["komponen"])
    if buang := [r for r in d["item_rules"] if r["benefit"]["tipe"] in LUAR_CAKUPAN and not hanger(r)]:
        ids = {r["rule_id"] for r in buang}
        d["item_rules"] = [r for r in d["item_rules"] if r["rule_id"] not in ids]
        sisa = {r["kolom_id"] for r in d["item_rules"]}
        for pr in d["programs"]:
            for s in pr["sections"]:
                s["kolom"] = [k for k in s["kolom"] if k["kolom_id"] in sisa]
            pr["sections"] = [s for s in pr["sections"] if s["kolom"]]
        hilang = [pr["no_surat"] for pr in d["programs"] if not pr["sections"]]
        d["programs"] = [pr for pr in d["programs"] if pr["sections"]]
        isi = "; ".join(f"{t}: {', '.join(dict.fromkeys(r['benefit']['teks_tampilan'] for r in buang if r['benefit']['tipe'] == t))}"
                        for t in dict.fromkeys(r["benefit"]["tipe"] for r in buang))
        d["flags"] = [f for f in d["flags"] if f["rule_id"] not in ids]
        d["flags"].append({"jenis": "di_luar_cakupan", "tingkat": "info", "program_id": None, "rule_id": None,
                           "pesan": f"{len(buang)} baris tidak dicetak di Form dan tidak jadi aturan order, karena bukan diskon atau bonus barang di faktur ({isi})"
                                    + (f". Semua baris program {', '.join(hilang)} termasuk di dalamnya" if hilang else "") + "."})
    for r in d["item_rules"]:
        b, k = r["benefit"], r["ketentuan"]
        if b["tipe"] == "bonus_barang":  # kolom CR (cost ratio) = persen setara bonus, bukan potongan tambahan (Priskila "3+1 | 25%")
            b["komponen"] = [x for x in b["komponen"] if not CR.match(x["nama"])]
        n = re.search(r"(?<![\d.,])(\d+)\s*\+\s*(\d+)(?![\d.,%])", r["sumber"]["kutipan"])  # "28+8" = beli 28 gratis 8
        if b["bonus"] and not k["min"] and n and float(n.group(2)) == b["bonus"]["qty"]:
            k["min"] = int(n.group(1))
        # "beli 6 renceng diskon Rp3.000", "Rp20.000 per 2 karton": nominal_per per satuan = potongan terhitung N kali lipat.
        # DeepSeek menulis "rtg"/"ctn" di Fonterra (3 dari 4 jalan) dan Gumindo 0181 (15 Des 2026); Form disetujui = paket.
        if b["tipe"] == "potongan_nominal" and b["nominal_per"] in ("pcs", "ctn", "box", "pak", "rtg") and (k["min"] or 0) > 1 and \
                any(int(n) == k["min"] for t in (b["teks_tampilan"], r["sumber"]["kutipan"]) for n in PER_N.findall(t or "")):
            b["nominal_per"] = "paket"
        paket = b["tipe"] == "bonus_barang" or b["bonus"] or (b["tipe"] == "potongan_nominal" and b["nominal_per"] == "paket")
        if paket and k["kelipatan"] is None:  # L08: paket tanpa sebutan kelipatan -> berlaku kelipatan
            k["kelipatan"] = True
        if b["tipe"] == "bonus_barang" and any(x["satuan"] == "%" for x in b["komponen"]):
            b["tipe"] = "diskon_persen"  # Form disetujui Okt-Des 2026: diskon % + bonus selalu diskon_persen (70 dari 70 baris)
        if b["bonus"] and (nama := SINONIM_SATUAN.get(str(b["bonus"].get("satuan") or "").upper())):
            b["bonus"]["satuan"] = nama
    _buang_area_lain(d)
    _samakan_kode(d)
    _batas_strata(d)
    for pr in d["programs"]:
        buang = []
        if "keterangan" in pr:
            pr["keterangan"] = _isi_surat_saja(pr["keterangan"], buang)
        for s in pr["sections"]:
            if "catatan" in s:
                s["catatan"] = _isi_surat_saja(s["catatan"], buang)
        _flag_dibuang(d, pr.get("program_id"), buang)
    return d


# kata sambung yang boleh beda antara dokumen klaim surat dan kalimat baku Form; kata lain = isi, tidak disamakan
SAMBUNG = {"dan", "dengan", "yang", "ke", "di", "pada", "untuk", "serta", "beserta", "berikut"}


# OCR membaca "@" miring sebagai "a@" (Gumindo 0146 "marketingsupport01@" -> "marketingsupport01a@", dicek ke surat 15 Des 2026)
SALAH_AT = re.compile(r"(?<=\d)a(?=@|/[\w./+-]*@)")


def _email(teks):
    """Alamat email lengkap di daftar teks; tulisan singkat "support01/02@x.com" diurai jadi support01@x.com dan support02@x.com."""
    out = set()
    for t in teks:
        for nama, domain in re.findall(r"([\w.+/-]+)@([\w.-]+)", t.lower()):
            bagian = [b for b in nama.split("/") if b]
            pokok = re.sub(r"\d+\w?$", "", bagian[0]) if bagian else ""
            out |= {(pokok + b if re.fullmatch(r"\d+\w?", b) else b) + "@" + domain.rstrip(".") for b in bagian}
    return out


def _kata_isi(t):
    return [k for k in re.findall(r"[a-z0-9]+", (t or "").lower()) if k not in SAMBUNG]


def _sudah_tertulis(catatan, pr, s, rules):
    """Catatan seksi hanya mengulang bila kalimatnya SAMA dengan satu kolom/keterangan/dokumen TERCETAK yang utuh (atau satu anak kalimatnya), atau "berlaku
    kelipatan" dan semua barisnya memang berkelipatan. Kata yang kebetulan ada semua tidak cukup: "Tidak berlaku untuk Retail" bukan
    ulangan "Tidak berlaku untuk Grosir; hanya Retail". ketentuan.syarat_tambahan tidak dicetak Form, jadi tidak dihitung: "WAJIB ada K316EU"
    (Dahlia) dan "Hanya untuk toko yang sudah TTD SKP" (Fonterra) sempat hilang dari Form karenanya (16 Des 2026)."""
    rs = [r for r in rules if r["section_id"] == s["section_id"]]
    tulisan = [s.get("label"), s.get("outlet_khusus"), *(k.get("label") for k in s["kolom"]), *(pr.get("keterangan") or []),
               *(pr["syarat_claim"].get("dokumen") or []), *(r["benefit"].get("teks_tampilan") for r in rs)]
    kalimat = {tuple(_kata_isi(x)) for t in tulisan if t for x in [t, *re.split(r"[;()]|, ", t)]}
    if rs and all(r["ketentuan"].get("kelipatan") for r in rs):
        kalimat.add(("berlaku", "kelipatan"))
    return tuple(_kata_isi(catatan)) in kalimat | {()}


def samakan_tulisan(d, m, contoh=None):
    """Beda tulis yang tidak mengubah isi, disamakan dengan Form yang disetujui (diukur di 35 Form Okt-Des 2026): kelompok barang dari
    master dipisah koma; "kelipatan" tidak ditulis dua kali (label seksi dan kolom); outlet khusus yang hanya nama area seluruh distributor
    dikosongkan (L24; "Area Makassar khusus Hypermart" tetap); dokumen klaim memakai kalimat Summary terakhir hanya bila bedanya huruf
    besar, tanda baca, atau kata sambung; catatan seksi tidak dicetak hanya bila kalimatnya sudah tertulis di bagian lain Form;
    Teks di Form memakai persen di tiap angka, sama dengan yang tercetak (teks_benefit)."""
    for r in d["item_rules"]:
        kel = list(dict.fromkeys(x["kelompok_barang"] for k in r["barang"]["kode_barang"] for x in m.get(k, [])[:1] if x["kelompok_barang"]))
        if kel and len(kel) <= 6 and not (r["barang"]["kelompok_barang"] or "").upper().startswith("ALL"):
            r["barang"]["kelompok_barang"] = ", ".join(kel)
    baku = {tuple(_kata_isi(x)): x for pr in reversed((contoh or {}).get("programs", [])) for x in reversed(pr["syarat_claim"]["dokumen"])}
    lama = _email(baku.values())
    for pr in d["programs"]:
        buang = []
        for s in pr["sections"]:
            if "kelipatan" in (s.get("label") or "").lower():
                for k in s["kolom"]:
                    k["label"] = re.sub(r"\s*\((?:berlaku\s+)?kelipatan\)\s*$", "", k["label"], flags=re.I)
            if (ok := s.get("outlet_khusus")) and re.search("sulawesi|indonesia|nasional", ok, re.I) and not KATA_AREA.sub("", ok):
                s["outlet_khusus"] = None
                buang.append(f"khusus area '{ok}' = seluruh wilayah distributor")
            if s.get("outlet_khusus"):
                s["outlet_khusus"] = next(iter(_isi_surat_saja([s["outlet_khusus"]], buang)), None)
            if ulang := [c for c in s.get("catatan") or [] if _sudah_tertulis(c, pr, s, d["item_rules"])]:
                d["flags"].append({"jenis": "ambigu", "tingkat": "info", "program_id": pr["program_id"], "rule_id": None,
                                   "pesan": f"Catatan di bagian '{s.get('label')}' tidak dicetak karena sudah tertulis di kolom atau ketentuannya: " + "; ".join(ulang)})
                s["catatan"] = [c for c in s["catatan"] if c not in ulang]
        _flag_dibuang(d, pr.get("program_id"), buang)
        dok = pr["syarat_claim"].get("dokumen") or []
        for i, x in enumerate(dok):
            dok[i] = baku.get(tuple(_kata_isi(x)), x)
            betul = SALAH_AT.sub("", x)
            if betul != x and not _email([x]) <= lama and _email([betul]) <= lama:
                betul = dok[i] = baku.get(tuple(_kata_isi(betul)), betul)
                d["flags"].append({"jenis": "tidak_konsisten", "tingkat": "info", "program_id": pr["program_id"], "rule_id": None,
                                   "pesan": f"Penjaga: alamat email terbaca '{x}', diganti menjadi '{betul}' seperti di Summary terakhir"})
        if lama and (baru := _email(dok) - lama):  # alamat klaim ganti, atau salah baca OCR ("support01a@"): pemilik yang memutuskan
            d["flags"].append({"jenis": "tidak_konsisten", "tingkat": "perlu_cek", "program_id": pr["program_id"], "rule_id": None,
                               "pesan": f"Penjaga: alamat email klaim {', '.join(sorted(baru))} berbeda dari Summary terakhir ({', '.join(sorted(lama))}). Cocokkan dengan surat"})
    for r in d["item_rules"]:  # terakhir: pemeriksaan catatan di atas membandingkan tulisan asli bacaan
        r["benefit"]["teks_tampilan"] = teks_benefit(r["benefit"])
    return d


# "Pada Faktur penjualan harus tertulis potongan Rp20.000", "Bonus Produk wajib tercantum dalam Invoice Pembelian toko": klaim bergantung pada
# tulisan di faktur. Faktur pajak, nota retur/kredit, dan "tidak wajib" bukan syarat ini; cap/tanda tangan di faktur tidak menyebut potongan/bonus, jadi tidak kena
_JENIS = r"\b(?P<jenis>potongan|diskon|discount|disc|bonus|promo|hadiah)\b"
_FAKTUR = r"\b(?:faktur|invoice|nota)\b(?!\s+(?:pajak|retur|kredit|debit))"
_WAJIB = r"(?<!tidak )\b(?:wajib|harus)\s+(?:juga\s+)?(?:(?:ter|di)?(?:cantum|tulis|tera|muat)(?:kan)?|mencantumkan|memuat|menuliskan|muncul|terlihat)\b"
_SEKALIMAT = r"(?:[^.;]|\.(?=\d))"  # titik di "Rp.20.000" bukan akhir kalimat
SYARAT_FAKTUR = [re.compile((_SEKALIMAT + "{0,50}?").join(urut), re.I)
                 for urut in ((_JENIS, _WAJIB, _FAKTUR), (_FAKTUR, _WAJIB, _JENIS), (_WAJIB, _JENIS, _FAKTUR))]
SUDAH_FAKTUR = re.compile(r"(?<!tidak )\b(?:wajib|harus|tercantum|dicantumkan|mencantumkan|tertulis|ditulis|tertera|memuat)\b", re.I)
DOKUMEN_FAKTUR = re.compile(r"\b(?:copy|kopi|fotokopi|salinan|tembusan|lampir\w*|melampirkan)\b", re.I)


def _syarat_faktur(d, surat, contoh=None):
    """G11: surat mewajibkan potongan/bonus tertulis di faktur, tetapi Form tidak memuatnya -> syarat ditambahkan ke keterangan dan ditanyakan.
    Layar tidak punya isian keterangan dan ketentuan.syarat_tambahan tidak dicetak, jadi peringatan saja akan tetap menerbitkan Form tanpa syaratnya. DeepSeek melewatkannya di 3 dari 7
    bacaan Gumindo 0181 dan di produksi (16 Des 2026). Dijalankan paling akhir: yang diperiksa = teks yang dicetak. surat = [(nama, teks)].
    Kalimat yang sama sudah ada di Summary terakhir yang disetujui -> cukup info.
    ponytail: surat berisi beberapa program = satu program yang memuatnya dianggap cukup; pisahkan per bagian surat bila kasusnya muncul."""
    rapat = lambda t: re.sub(r"[^A-Z0-9]", "", (t or "").upper())
    nomor, rapi = [rapat(pr["no_surat"]) for pr in d["programs"]], [rapat(isi) for _, isi in surat]

    def milik(n, i):
        """Surat ke-i = surat bernomor n: nomornya muncul paling awal di sini (surat lain hanya menyebutnya) dan bukan awalan nomor revisi."""
        return len(n) >= 6 and n in rapi[i] and not any(x != n and x.startswith(n) and x in rapi[i] for x in nomor) \
            and rapi[i].find(n) <= min(t.find(n) for t in rapi if n in t)
    disetujui = {k for pr in (contoh or {}).get("programs", []) for k in pr.get("keterangan") or []}

    def tertulis(pr):
        teks = [*(pr.get("keterangan") or []), *(pr["syarat_claim"].get("dokumen") or []), *(c for s in pr["sections"] for c in [s.get("label"), *(s.get("catatan") or [])])]
        return any(re.search(_JENIS, k, re.I) and re.search(_FAKTUR, k, re.I) and SUDAH_FAKTUR.search(k) and not DOKUMEN_FAKTUR.search(k)
                   for t in teks if t for k in t.split(";"))
    for i, (nama, isi) in enumerate(surat):
        rata = " ".join(re.sub(r"\*\*|</?[a-z][^>]*>", " ", re.sub(r"</t[dhr]>|\n\s*(?:[-*•]|\d+[.)])\s", " ; ", isi)).split())
        if not (kena := next((m for pola in SYARAT_FAKTUR if (m := pola.search(rata))), None)):
            continue
        punya = [pr for pr, n in zip(d["programs"], nomor) if milik(n, i)] or (d["programs"] if len(surat) == 1 else [])
        if any(tertulis(pr) for pr in punya):
            continue
        jenis = {"discount": "Diskon", "disc": "Diskon"}.get(kena["jenis"].lower(), kena["jenis"].capitalize())
        kalimat = f"{jenis} wajib tertulis di faktur penjualan"
        kutipan = (rata[:kena.start()].rsplit(" ; ", 1)[-1][-80:] + rata[kena.start():].split(" ; ", 1)[0])[:260].strip()
        for pr in punya:
            pr["keterangan"] = [*(pr.get("keterangan") or []), kalimat]
        d["flags"] += [{"jenis": "tidak_konsisten", "tingkat": "info" if punya and kalimat in disetujui else "perlu_cek", "program_id": pr and pr["program_id"], "rule_id": None,
                        "pesan": f"Penjaga: {nama} mewajibkan tulisan di faktur (\"{kutipan}\") tetapi hasil baca tidak memuatnya. "
                                 + (f"Ditambahkan ke Form: \"{kalimat}\"; cocokkan dengan surat" if pr else "Programnya tidak dikenali, jadi Form belum memuatnya; baca surat ini sendirian")}
                       for pr in punya or [None]]
    return d


# ---------------------------------------------------------------- penjaga

def fakta(d):
    """Fakta per kode untuk dibandingkan antar pembaca/bulan: (kode, min, max, satuan, tipe, komponen(nilai, satuan, beban), bonus).
    Komponen Rupiah membawa nominal_per ("RP/ctn"): Rp20.000 per karton dan per 2 karton adalah fakta berbeda."""
    hasil = []
    for r in d["item_rules"]:
        k, b = r["ketentuan"], r["benefit"]
        per = f"/{b['nominal_per']}" if b.get("nominal_per") else ""
        kom = tuple(sorted((round(float(x["nilai"]), 4), x["satuan"].upper() + (per if x["satuan"].upper() == "RP" else ""), x["beban"].replace("tidak_tercantum", "principal")) for x in b["komponen"]))
        bon = b["bonus"] and (b["bonus"]["qty"], SATUAN.get(b["bonus"]["satuan"].upper(), b["bonus"]["satuan"].upper()))
        mn, sat = k["min"], SATUAN.get(k["satuan"] or "", k["satuan"])
        if (mn or 0) <= 1 and k["max"] is None:  # "min 1 pcs" = tanpa minimum
            mn, sat = None, None
        inti = (mn, k["max"], sat, b["tipe"].replace("sewa_display", "potongan_nominal"), kom, bon)
        hasil += [(kode,) + inti for kode in r["barang"]["kode_barang"]]
    return hasil


def _flag(jenis, tingkat, r, pesan):
    return {"jenis": jenis, "tingkat": tingkat, "program_id": r and r["program_id"], "rule_id": r and r["rule_id"], "pesan": "Penjaga: " + pesan}


def _tulis_angka(daftar):
    """[3000.0, 2.5] -> "3.000, 2,5" untuk pesan ke peninjau."""
    return ", ".join(f"{x:,.0f}".replace(",", ".") if x == int(x) else f"{x:g}".replace(".", ",") for x in map(float, daftar))


def _kata(t, n=3):
    return set(re.findall(rf"[A-Z]{{{n},}}", (t or "").upper()))


def ada_di_teks(x, teks):
    """Angka x tertulis di surat? 3000 -> 3000/3.000/3,000; 2.5 -> 2,5/2.5; 15 -> 15.0%. Batas digit: 30 tidak cocok di 300;
    titik sesudah huruf bukan bagian angka ("Rp.20.000")."""
    n = round(float(x), 4)
    bentuk = {f"{n:,.0f}".replace(",", "."), f"{n:,.0f}", f"{n:.0f}"} if n == int(n) else {f"{n:g}", f"{n:g}".replace(".", ",")}
    return any(re.search(rf"(?<!\d)(?<!\d[.,]){re.escape(b)}(?:[.,]0+)?(?![\d]|[.,]\d)", teks) for b in bentuk)


def jaga(d, teks, m, tanggal, lain=(), dikonfirmasi=frozenset()):
    """Flag baru untuk keraguan; isi tidak diubah. lain = hasil pembaca pemeriksa; dikonfirmasi = fakta Summary yang sudah disetujui pemilik.
    ponytail: tanpa penjaga 'nama barang tertulis di surat' - surat memakai kode internal (F601), kategori (Beverages), harga (HET 1000)
    yang tak ada di master -> 30% alarm palsu; tebakan barang (Forisa 'DESSERT 1') tertangkap pembaca pemeriksa."""
    out = []
    # baris tanpa kode barang tidak punya fakta, jadi tidak pernah "sudah disetujui"
    sah = {r["rule_id"] for r in d["item_rules"] if (isi := set(fakta({"item_rules": [r]}))) and isi <= dikonfirmasi}
    rules = [r for r in d["item_rules"] if r["rule_id"] not in sah]
    # peringatan model sendiri pada baris yang sudah disetujui pemilik sudah dijawab bulan lalu (uji layar 30 Okt: URC R8)
    d["flags"] = [f for f in d["flags"] if not (f["rule_id"] in sah and f["tingkat"] in ("kritis", "perlu_cek"))]
    for r in rules:
        b, k = r["benefit"], r["ketentuan"]
        # G1 nilai benefit, minimum, qty bonus harus tertulis di surat (tabel rusak di OCR / angka karangan)
        angka = [x["nilai"] for x in b["komponen"]] + [k["min"]] + ([b["bonus"]["qty"]] if b["bonus"] else [])
        if bad := [x for x in angka if x is not None and not ada_di_teks(x, teks)]:
            out.append(_flag("tidak_terbaca", "perlu_cek", r, f"angka {_tulis_angka(bad)} tidak ditemukan di teks surat. Lihat suratnya, lalu betulkan angkanya bila salah"))
        # G2 satuan BONUS harus sama dengan kutipan surat (URC "FREE 1 RENCENG" -> 1 PCS = nilai x12); satuan minimum sah dikonversi
        di_kutipan = {SATUAN[w] for w in _kata(r["sumber"]["kutipan"], 2) if w in SATUAN}
        s = ((b["bonus"] or {}).get("satuan") or "").upper()
        if s in SATUAN.values() and di_kutipan and s not in di_kutipan:
            out.append(_flag("tidak_konsisten", "kritis", r, f"satuan bonus {s}, padahal di surat {', '.join(sorted(di_kutipan))}. Betulkan Satuan bonus sesuai surat"))
        # G3 bonus barang tanpa minimum = bonus di setiap pembelian; hampir pasti 'beli N' hilang
        if (b["bonus"] or b["tipe"] == "bonus_barang") and not k["min"]:
            out.append(_flag("anomali_angka", "kritis", r, "bonus barang belum punya minimum pembelian. Isi Minimum sesuai surat (mis. beli 10)"))
        # G10 L23: paket isi beberapa SKU ditulis per SKU dalam PCS (DeepSeek menulis Priskila NPD "1 PAK", 14 Des 2026). Barang yang
        # memang dijual per pak dikenali dari potongannya (Gumindo 30gr "Rp800/PAK", satu-satunya PAK di Form Okt-Des 2026)
        if k["satuan"] == "PAK" and b["nominal_per"] != "pak":
            out.append(_flag("tidak_konsisten", "perlu_cek", r, "ketentuan dalam PAK. Bila paketnya berisi beberapa SKU, tulis jumlah per SKU dalam PCS. "
                             "Pakai PAK hanya bila barangnya memang dijual per pak"))
        # G4 kata kemasan di surat (SACHET/BOX/BTL/...) harus ada di nama master setiap kode terpilih (Fonterra BOX di program sachet)
        nama = r["barang"]["nama_di_surat"]
        for syn in KEMASAN:
            if syn & _kata(nama) and (salah := [kd for kd in r["barang"]["kode_barang"]
                                                if not syn & _kata(" ".join(x["nama_barang"] for x in m.get(kd, [])))]):
                out.append(_flag("tidak_konsisten", "perlu_cek", r, f"surat menyebut {'/'.join(sorted(syn & _kata(nama)))}, tetapi "
                                 f"{len(salah)} kode barang bukan kemasan itu: {', '.join(salah[:5])}. Pastikan barang itu memang ikut program"))
    # G11 persen di teks yang tercetak = persen komponen yang dihitung; baris yang sudah disetujui pun dicek (teks bukan bagian fakta)
    for r in d["item_rules"]:
        b = r["benefit"]
        teks_persen = sorted(float(n.replace(",", ".")) for x in PERSEN.findall(re.sub(r"\([^)]*\)", "", b["teks_tampilan"] or "")) for n in re.findall(r"\d+(?:[.,]\d+)?", x))
        komponen = sorted(float(x["nilai"]) for x in b["komponen"] if x["satuan"] == "%")
        if teks_persen and teks_persen != komponen and (komponen or b["tipe"] == "diskon_persen"):
            out.append(_flag("tidak_konsisten", "perlu_cek", r, f"Teks di Form \"{b['teks_tampilan']}\" berbeda dari diskon yang dihitung "
                             f"({' + '.join(f'{n:g}%' for n in komponen) or 'belum diisi'}). Lihat surat, lalu betulkan Teks di Form atau persen diskonnya"))
    # G8 nama barang yang sama di surat harus memakai kode yang sama di semua barisnya (Priskila Body Mist 100ml: 6 vs 12 kode)
    grup = {}
    for r in d["item_rules"]:
        grup.setdefault(" ".join(r["barang"]["nama_di_surat"].upper().split()), []).append(r)
    for nm, rs in grup.items():
        if len({frozenset(r["barang"]["kode_barang"]) for r in rs if r["barang"]["kode_barang"]}) > 1:
            out += [_flag("tidak_konsisten", "perlu_cek", r, f"'{nm[:40]}' memakai kode barang yang berbeda di baris lain. Cocokkan barangnya dengan surat") for r in rs if r["rule_id"] not in sah]
    # G9 L06: program yang periodenya selesai sebelum bulan proses (mis. Q3 di Summary Oktober) -> tanya; tanpa surat perpanjangan
    # dikeluarkan (URC 029/030 Okt 2026, pemilik 28 Okt). DeepSeek kadang memasukkannya walau referensi menyebutnya keluar.
    awal = date.fromisoformat(tanggal).replace(day=1)
    for pr in d["programs"]:
        try:
            selesai = date.fromisoformat((pr.get("periode") or {}).get("selesai") or "")
        except (TypeError, ValueError):
            continue
        punya = [r for r in d["item_rules"] if r["program_id"] == pr["program_id"]]
        if selesai < awal and any(r["rule_id"] not in sah for r in punya):
            out.append({"jenis": "periode_lewat", "tingkat": "perlu_cek", "program_id": pr["program_id"], "rule_id": None,
                        "pesan": f"Penjaga: periode {pr['no_surat']} sudah berakhir {selesai:%d-%m-%Y}, sebelum bulan proses. Bila tidak ada surat "
                                 "perpanjangan, tekan Keluarkan program"})
    # G6 tenggat klaim dihitung kode, bukan model (model salah hitung hari)
    d["flags"] = [f for f in d["flags"] if f["jenis"] != "tenggat_dekat"]
    for pr in d["programs"]:
        t = pr["syarat_claim"]["batas_klaim_tanggal"]
        if t and (sisa := (date.fromisoformat(t) - date.fromisoformat(tanggal)).days) <= 30:
            out.append({"jenis": "tenggat_dekat", "tingkat": "kritis", "program_id": pr["program_id"], "rule_id": None,
                        "pesan": f"Penjaga: batas klaim {date.fromisoformat(t):%d-%m-%Y} " + (f"tinggal {sisa} hari" if sisa > 0 else "hari ini" if not sisa else f"sudah lewat {-sisa} hari")})
    # G7 pembaca pemeriksa: fakta yang tidak dibaca sama oleh pemeriksa mana pun -> tanya; kode yang dimasukkan SEMUA pemeriksa
    # tetapi tidak oleh pembaca utama -> tanya (kemungkinan terlewat)
    if lain:
        dukung = set().union(*(fakta(x) for x in lain))
        out += [_flag("tidak_konsisten", "perlu_cek", r, "bacaan lain atas surat ini berbeda (nilai, minimum, atau barangnya). Cocokkan baris ini dengan surat")
                for r in rules if any(f not in dukung for f in fakta({"item_rules": [r]}))]
        semua = set.intersection(*({f[0] for f in fakta(x)} for x in lain))
        if dikonfirmasi:  # kode yang juga tidak ada di Summary yang disetujui = sudah diputuskan keluar; yang dulu ada lalu hilang tetap ditanya
            semua &= {f[0] for f in dikonfirmasi}
        if hilang := sorted(semua - {kd for r in d["item_rules"] for kd in r["barang"]["kode_barang"]}):
            out.append({"jenis": "tidak_konsisten", "tingkat": "perlu_cek", "program_id": None, "rule_id": None,
                        "pesan": f"Penjaga: semua bacaan lain memuat {len(hilang)} kode barang yang tidak ada di hasil ini: {', '.join(hilang[:10])}. Pastikan barang itu memang tidak ikut program"})
    return out


# ---------------------------------------------------------------- jalur utuh

async def ekstrak(principal, berkas_raw, master, tanggal, dikonfirmasi=frozenset(), client=None, contoh=None):
    """berkas_raw = [(nama, bytes PDF/JPG/PNG)], master = baris master principal (KOLOM). Hasil: summary_program dari pembaca utama
    dengan aturan umum + flag penjaga; dikonfirmasi = fakta() Summary bulan lalu yang sudah disetujui (baris sama -> tanpa cek);
    contoh = Summary yang sama utuh, dipakai sebagai contoh gaya penulisan (gaya())."""
    maks = summary_mistral.status()["max_pages"]
    berkas = []
    for nama, raw in berkas_raw:
        raw = summary_mistral.foto_ke_pdf(raw)
        if len(raw) > 20 * 1024 * 1024:
            raise ValueError(f"{nama}: ukuran berkas paling besar 20 MB")
        try:
            with fitz.open(stream=raw, filetype="pdf") as doc:
                if doc.needs_pass:
                    raise ValueError(f"{nama}: PDF ini memakai kata sandi. Unggah salinan tanpa kata sandi")
                if not 1 <= doc.page_count <= maks:
                    raise ValueError(f"{nama}: PDF harus berisi 1 sampai {maks} halaman")
                gambar = [summary_ai.png_halaman(pg, 130) for pg in doc]
        except ValueError:
            raise
        except Exception:
            raise ValueError(f"{nama}: PDF rusak atau tidak bisa dibaca") from None
        berkas.append({"nama": nama, "raw": raw, "gambar": gambar})
    if not berkas or not master:
        raise ValueError("Unggah surat program dan pilih master principal yang berisi barang")
    http = client or httpx.AsyncClient(timeout=httpx.Timeout(2400, connect=15), follow_redirects=False)
    try:
        for b in berkas:
            b["teks"], b["tabel"] = await asyncio.gather(ocr(http, b["raw"]), ocr(http, b["raw"], tabel=True))
            b["teks"], b["isi"], b["disaring"], b["lampiran"] = saring_lampiran(b["teks"])
        pembaca = list(summary_ai.model("pembaca"))
        router = summary_ai.nama() != "mistral"
        calon = [(model, g, 0) for model, g in pembaca] + [(*pembaca[0], s) for s in range(1, SAMPEL_UTAMA if router else 1)]
        hasil = await asyncio.gather(*(baca(http, model, g, principal, master, tanggal, berkas, s, contoh) for model, g, s in calon),
                                     return_exceptions=True)
    finally:
        if client is None:
            await http.aclose()
    gagal = [h for h in hasil if isinstance(h, BaseException)]
    if gagal and (not router or len(hasil) - len(gagal) < 2):  # Mistral: semua pembaca wajib; router: cukup dua bacaan berhasil
        raise gagal[0]
    tumbang = [(calon[i][0], h) for i, h in enumerate(hasil) if isinstance(h, BaseException)]
    sisa_model = {calon[i][0] for i, h in enumerate(hasil) if not isinstance(h, BaseException)}
    hasil = [h for h in hasil if not isinstance(h, BaseException)]
    for jawab in (j for h in hasil for bag in h for j in bag):
        jawab["principal"] = principal  # pilihan pengguna, bukan tulisan kop surat ("PT. PRISKILA PRIMA MAKMUR"); dipakai umum()
    m, kode = indeks_master(master), {x["kode_barang"] for x in master}
    salin = lambda d: json.loads(json.dumps(d))  # salinan: hasil cache tidak ikut berubah
    if router and len(hasil) > 1:  # per bagian: bacaan paling disepakati jadi utama, sisanya pemeriksa
        susun = []
        for bagian in zip(*hasil):
            ds = [gabung(salin(jawab)) for jawab in bagian]
            i = sepakat([umum(rapikan(salin(d), kode), m) for d in ds])
            susun.append([ds[i]] + ds[:i] + ds[i + 1:])
        hasil = [gabung([b[k] for b in susun]) for k in range(len(hasil))]
    else:
        hasil = [gabung([d for bag in salin(h) for d in bag]) for h in hasil]
    hasil = [umum(rapikan(d, kode), m) for d in hasil]
    utama = hasil[0]
    teks = "\n".join(h for b in berkas for h in b["teks"] + b["tabel"])  # dua OCR: biasa + tabel 300 dpi
    baru = jaga(utama, teks, m, tanggal, hasil[1:], dikonfirmasi)  # jaga mengganti utama["flags"]; jangan `+=` langsung
    utama["flags"] += baru + [_flag_lampiran(b["nama"], b["lampiran"]) for b in berkas if b["lampiran"]]
    if tumbang:  # hasil tetap dipakai, tetapi peninjau tahu pengecekannya berkurang
        utama["flags"].append({"jenis": "tidak_konsisten", "tingkat": "perlu_cek", "program_id": None, "rule_id": None, "pesan":
                               f"Penjaga: {len(tumbang)} dari {len(calon)} bacaan gagal ({', '.join(n for n, _ in tumbang)}). "
                               + ("Sisanya dibaca model yang sama, jadi salah baca yang sama tidak akan ketahuan. " if len(sisa_model) == 1 else "")
                               + "Cocokkan hasil ini dengan surat atau baca ulang."})
    return _syarat_faktur(samakan_tulisan(rapikan(utama, kode), m, contoh), [(b["nama"], "\n".join(b["teks"])) for b in berkas], contoh)
