"""Self-check summary_program: aturan umum, penjaga, gabung, dan jalur ekstrak utuh dengan penyedia tiruan (tanpa jaringan):
Mistral (cadangan, SUMMARY_AI_PROVIDER=mistral) dan router Ariaseta (bawaan).
Pakai: python test_summary_program.py (ikut run_checks.py). SQLite sementara lewat SUMMARY_STORE_PATH."""
import asyncio
import copy
import json
import os
import tempfile
from pathlib import Path

import fitz
import httpx

tmp = tempfile.mkdtemp()
os.environ["SUMMARY_STORE_PATH"] = str(Path(tmp) / "t.sqlite3")
os.environ["MISTRAL_API_KEY"] = "uji"
os.environ["SUMMARY_AI_PROVIDER"] = "mistral"
import summary_ai  # noqa: E402
import summary_program as sp  # noqa: E402

MASTER = [{"kode_barang": k, "nama_barang": n, "kelompok_barang": "ANLENE", "variant": "", "gramasi": g} for k, n, g in
          [("A1", "ANLENE COKLAT 25GR X 12 SCH", "25GR"), ("A2", "ANLENE VANILA 25GR X 12 SCH", "25GR"),
           ("A3", "ANLENE COKLAT 230GR BOX", "230GR"), ("A1B", "B> ANLENE COKLAT 25GR X 12 SCH", "25GR")]]
M = sp.indeks_master(MASTER)


def rule(rid="R1", nama="ANLENE SACHET", kode=("A1", "A2"), mn=4, tipe="bonus_barang", komponen=(), bonus=(1, "RTG"), kutipan="BUY 4 CS FREE 1 RENCENG"):
    return {"rule_id": rid, "program_id": "P1", "section_id": "P1-S1", "kolom_id": "P1-S1-K1",
            "barang": {"nama_di_surat": nama, "kode_barang": list(kode), "kelompok_barang": "ANLENE", "gramasi": "25GR"},
            "ketentuan": {"min": mn, "max": None, "satuan": "CTN", "kelipatan": None},
            "benefit": {"tipe": tipe, "komponen": [{"nama": n, "nilai": v, "satuan": s, "beban": "principal"} for n, v, s in komponen],
                        "nominal_per": None, "teks_tampilan": "", "bonus": bonus and {"kode_barang": list(kode), "qty": bonus[0], "satuan": bonus[1]}},
            "sumber": {"halaman": 1, "kutipan": kutipan}}


def doc(*rules):
    return {"principal": "UJI", "programs": [{"program_id": "P1", "no_surat": "001", "syarat_claim": {"batas_klaim_tanggal": None},
                                             "sections": [{"section_id": "P1-S1", "kolom": [{"kolom_id": "P1-S1-K1"}]}]}],
            "item_rules": list(rules), "flags": [], "validasi": {"jumlah_baris_produk_di_surat": len(rules), "jumlah_item_rules": len(rules), "jumlah_rule_tanpa_kode": 0}}


# aturan umum: kode B keluar, CR bukan potongan, "28+8" mengisi minimum, voucher keluar tapi hanger tetap, kelipatan L08
d = sp.umum(doc(rule(kode=("A1", "A1B")),
                rule("R2", mn=None, komponen=[("CR", 22.2, "%")], bonus=(8, "PCS"), kutipan="Anlene Sachet | 28+8 | 22.2%"),
                rule("R3", tipe="voucher", komponen=[("Voucher", 3000, "RP")], bonus=None),
                rule("R4", tipe="sewa_display", komponen=[("Hanger", 25000, "RP")], bonus=None),
                rule("R5", komponen=[("Cost Ratio Promo", 25, "%"), ("Disc", 2, "%")])), M)
r1, r2 = d["item_rules"][0], d["item_rules"][1]
assert r1["barang"]["kode_barang"] == ["A1"] and r1["benefit"]["bonus"]["kode_barang"] == ["A1"], r1
assert r2["ketentuan"]["min"] == 28 and r2["benefit"]["komponen"] == [] and r2["ketentuan"]["kelipatan"] is True, r2
assert [r["rule_id"] for r in d["item_rules"]] == ["R1", "R2", "R4", "R5"] and d["flags"][-1]["jenis"] == "di_luar_cakupan", d["flags"]
assert [x["nama"] for x in d["item_rules"][3]["benefit"]["komponen"]] == ["Disc"], "CR bernama panjang (Gemini) juga bukan potongan"

# penjaga
assert [sp.ada_di_teks(x, "Disc 15.0% / Rp 3.000 / 2,5%") for x in (15, 3000, 2.5, 1, 150)] == [True, True, True, False, False]
d = doc(rule(bonus=(1, "PCS"), kode=("A1", "A3")), rule("R2", nama="ANLENE SACHET", kode=("A1",), mn=None, bonus=(1, "RTG")))
jenis = [(f["rule_id"], f["tingkat"], f["pesan"].split(":")[1].split()[0]) for f in sp.jaga(d, "BUY 4 CS FREE 1 RENCENG", M, "2026-10-28")]
assert ("R1", "kritis", "satuan") in jenis, jenis                 # G2: 1 PCS padahal surat 1 RENCENG
assert ("R1", "perlu_cek", "surat") in jenis, jenis               # G4: A3 kemasan BOX di program SACHET
assert ("R2", "kritis", "bonus") in jenis, jenis                  # G3: bonus tanpa minimum
assert sum(1 for x in jenis if x[2] == "'ANLENE") == 2, jenis     # G8: nama sama, kode beda
d = doc(rule(), rule("R2", kode=("A2",), bonus=(2, "RTG")))
benar, beda = doc(rule(), rule("R2", kode=("A2",), bonus=(1, "RTG"))), doc(rule(kode=("A1", "A2", "A3")))
f = sp.jaga(d, "BUY 4 CS FREE 1 2 RENCENG", M, "2026-10-28", [benar, beda])
assert [x["rule_id"] for x in f if "pembaca lain" in x["pesan"]] == ["R2"], f  # G7: R1 didukung, R2 (bonus 2) tidak
assert not [x for x in f if "semua pembaca" in x["pesan"]], f                  # A3 hanya di satu pemeriksa: bukan mayoritas
assert not sp.jaga(copy.deepcopy(d), "", M, "2026-10-28", [benar], frozenset(sp.fakta(d))), "fakta yang sudah disetujui tidak ditanya lagi"
lalu = copy.deepcopy(d)
lalu["flags"] = [{"jenis": "ambigu", "tingkat": "perlu_cek", "program_id": "P1", "rule_id": "R1", "pesan": "model ragu"}]
assert not sp.jaga(lalu, "", M, "2026-10-28", [beda, beda], frozenset(sp.fakta(d))) and not lalu["flags"],     "flag model di baris yang disetujui dan kode yang dulu juga diputuskan keluar (A3) tidak ditanya lagi"
assert any("A3" in f["pesan"] for f in sp.jaga(copy.deepcopy(d), "", M, "2026-10-28", [beda, beda], frozenset(sp.fakta(beda)))),     "kode yang dulu disetujui lalu hilang tetap ditanya"

# gabung + rapikan
g = sp.gabung([doc(rule()), doc(rule(kode=("A9",)))])
assert [r["rule_id"] for r in g["item_rules"]] == ["R1", "R2"] and g["item_rules"][1]["section_id"] == "P2-S1", g["item_rules"][1]
assert sp.validasi(g, {"A1", "A2"}) == ["R2: kode A9 tidak ada di master", "R2: kode A9 tidak ada di master"]
sp.rapikan(g, {"A1", "A2"})
assert g["item_rules"][1]["barang"]["kode_barang"] == [] and g["validasi"]["jumlah_rule_tanpa_kode"] == 1 and g["flags"][0]["rule_id"] == "R2"

# perintah: referensi lintas + bagian principal, blok prompt terbaca, mode per halaman hanya membawa gambar halamannya
ref = sp.referensi("ABCPI")
assert "## Lintas principal" in ref and "### ABC PI" in ref and "### DAHLIA" not in ref
s, isi = sp.pesan("ABCPI", MASTER, "2026-10-28", [("a.pdf", ["hal 1", "hal 2"])], ["g1"], 2)
assert "{{" not in s + isi[0]["text"] and "HANYA HALAMAN 2" in isi[0]["text"] and len(isi) == 2


# jalur utuh dengan Mistral tiruan: 1 surat kecil (sekaligus) + 1 surat 4 halaman (per halaman) x 3 pembaca
def pdf(n):
    with fitz.open() as x:
        for i in range(n):
            x.new_page().insert_text((72, 72), f"halaman {i + 1}")
        return x.tobytes()


panggilan = []


def tiruan(req):
    body = json.loads(req.content)
    if req.url.path.endswith("/ocr"):
        return httpx.Response(200, json={"pages": [{"markdown": "BUY 4 CS FREE 1 RENCENG"}]})
    panggilan.append(body["model"])
    teks = json.dumps(body["messages"][1]["content"])
    bonus = 2 if body["model"] == "mistral-large-latest" and "HALAMAN 3" in teks else 1  # pemeriksa membaca beda di halaman 3
    d = doc(rule(bonus=(bonus, "RTG")))
    d["flags"] = [{"jenis": "tenggat_dekat", "tingkat": "kritis", "program_id": "P1", "rule_id": None, "pesan": "model salah hitung hari"}]
    isi = json.dumps(d)  # tenggat dihitung kode (G6): flag tenggat model harus hilang di hasil akhir
    if body["model"] == "mistral-large-4":
        isi = [{"type": "thinking", "thinking": []}, {"type": "text", "text": isi}]
    return httpx.Response(200, json={"choices": [{"message": {"content": isi}}]})


async def jalan():
    async with httpx.AsyncClient(transport=httpx.MockTransport(tiruan)) as c:
        return await sp.ekstrak("UJI", [("kecil.pdf", pdf(1)), ("besar.pdf", pdf(4))], MASTER, "2026-10-28", client=c)

hasil = asyncio.run(jalan())
assert len(panggilan) == 15 and panggilan.count("mistral-large-4") == 5, panggilan  # (1 + 4 halaman) x 3 pembaca
assert [r["rule_id"] for r in hasil["item_rules"]] == ["R1", "R2", "R3", "R4", "R5"], [r["rule_id"] for r in hasil["item_rules"]]
assert not [f for f in hasil["flags"] if f["tingkat"] != "info"], hasil["flags"]  # satu pemeriksa sepakat di semua halaman
asyncio.run(jalan())
assert len(panggilan) == 15, "unggah ulang surat yang sama memakai cache, tidak membayar lagi"

# ---------------------------------------------------------------- router Ariaseta (penyedia bawaan)
SK = {"type": "object", "additionalProperties": False, "required": ["a", "t"], "properties": {
    "a": {"type": "array", "maxItems": 1, "items": {"enum": ["x"]}}, "t": {"type": ["string", "null"], "format": "date"}, "n": {"type": "integer"}}}
assert summary_ai.skema_salah({"a": ["x"], "t": None}, SK) == []
assert len(summary_ai.skema_salah({"a": ["y", "x"], "t": "31-12-2026", "n": True, "z": 1}, SK)) == 5  # enum, maxItems, tanggal, tipe, kunci asing
assert summary_ai.skema_salah({"t": "2026-12-31"}, SK) == ["$: kunci wajib 'a' tidak ada"]
assert summary_ai.ambil_json('```json\n{"a": 1}\n```') == '{"a": 1}' and summary_ai.ambil_json('pikir dulu {"a": {"b": 1}}') == '{"a": {"b": 1}}'

def penuh(d):
    """Lengkapi doc() tiruan sampai lolos skema: router tidak punya json_schema strict, jadi skema diperiksa kode."""
    d["periode_summary"] = {"mulai": "2026-10-01", "selesai": "2026-10-31"}
    for p in d["programs"]:
        p.update(tanggal_surat=None, nama_program="Promo", channel="GT", outlet={"tipe": "tanpa_list", "keterangan": None, "kode_outlet": []},
                 periode={"mulai": None, "selesai": None, "catatan": None}, mekanisme="on_faktur", keterangan=[])
        p["syarat_claim"].update(ada_klaim=True, dasar_nilai=[], dokumen=[], batas_klaim_aturan=None)
        for s in p["sections"]:
            s.update(label="Strata", outlet_khusus=None, catatan=[])
            for k in s["kolom"]:
                k["label"] = "Min 4 CTN"
    for r in d["item_rules"]:
        r["barang"].update(kode_di_surat=None, variant=None, status_match="tepat")
        r.update(segmen={"channel": None, "tipe_outlet": None, "kode_outlet": []}, berlaku={"mulai": None, "selesai": None}, keyakinan="tinggi")
        r["ketentuan"].update(basis="qty", lingkup_mix="per_sku", dihitung_per="faktur", syarat_tambahan=[])
        r["benefit"]["bertingkat"] = False
        if r["benefit"]["bonus"]:
            r["benefit"]["bonus"].update(nama="ANLENE", maks_qty=None, pilihan_bebas=False)
    return d


assert summary_ai.skema_salah(penuh(doc(rule())), sp.SKEMA) == []
assert summary_ai.skema_salah(doc(rule()), sp.SKEMA), "doc() mentah belum lengkap: pemeriksa skema harus menolaknya"

os.environ["SUMMARY_AI_PROVIDER"] = "ariaseta"
os.environ.pop("ARIASETA_API_KEY", None)
summary_ai._gerbang = None  # semaphore milik event loop sebelumnya


async def tanpa_kunci():
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500))) as c:
        await sp.ekstrak("UJI", [("a.pdf", pdf(1))], MASTER, "2026-10-28", client=c)
try:
    asyncio.run(tanpa_kunci())
    raise AssertionError("tanpa ARIASETA_API_KEY harus ditolak")
except ValueError as e:
    assert "ARIASETA_API_KEY belum dikonfigurasi" in str(e), e
os.environ["ARIASETA_API_KEY"] = "uji-router"
summary_ai._gerbang = None


async def saldo_habis():  # model di luar paket tanpa saldo kredit: pesan menyebut model dan jalan keluarnya
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(402, json={"error": "insufficient_credits"}))) as c:
        await summary_ai.chat(c, "gemini/gemini-3.8-flash", [{"role": "user", "content": "x"}])
try:
    asyncio.run(saldo_habis())
    raise AssertionError("402 harus ditolak")
except ValueError as e:
    assert "gemini/gemini-3.8-flash" in str(e) and "saldo kredit" in str(e) and "SUMMARY_PEMERIKSA_MODEL" in str(e), e
os.environ["ARIASETA_API_KEY"] = "uji-router"
router = []


def tiruan_router(req):
    assert req.url.host == "router.ariaseta.com" and req.url.path == "/v1/chat/completions", req.url
    assert req.headers["authorization"] == "Bearer uji-router"
    body = json.loads(req.content)
    gambar = [x for m in body["messages"] if isinstance(m["content"], list) for x in m["content"] if x["type"] == "image_url"]
    assert all(isinstance(x["image_url"], dict) and x["image_url"]["url"].startswith("data:image/png") for x in gambar), gambar
    if len(body["messages"]) == 1:  # OCR: low habis token tanpa jawaban -> ulang none
        router.append(("ocr", body["reasoning_effort"]))
        if body["reasoning_effort"] == "low":
            return httpx.Response(200, json={"choices": [{"message": {"content": ""}, "finish_reason": "length"}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": "BUY 4 CS FREE 1 RENCENG"}, "finish_reason": "stop"}]})
    assert body["response_format"] == {"type": "json_object"} and body["max_tokens"] == 65536 and "top_p" not in body, body
    teks = json.dumps(body["messages"][1]["content"])
    halaman = next((h for h in ("HALAMAN 1", "HALAMAN 2") if f"HANYA {h}" in teks), None)
    router.append((body["model"], halaman, len(body["messages"])) + ((body["reasoning_effort"],) if "reasoning_effort" in body else ()))
    d = penuh(doc(rule()))
    if body["model"] == "deepseek-v4.1-flash-1017":
        assert gambar, "pembaca utama membawa gambar halaman"
        if not halaman:  # dua surat sekaligus terpotong di batas token -> dibaca per halaman
            return httpx.Response(200, json={"choices": [{"message": {"content": "{\"programs\": ["}, "finish_reason": "length"}]})
        if len(body["messages"]) == 2 and "FILE 1: kecil.pdf" in teks:
            del d["flags"]  # jawaban pertama tidak lolos skema -> kirim ulang sekali dengan errornya
        if halaman == "HALAMAN 2" and "reasoning_effort" not in body:  # satu halaman pun terpotong -> ulang dengan penalaran low
            return httpx.Response(200, json={"choices": [{"message": {"content": ""}, "finish_reason": "length"}]})
    else:  # pemeriksa (model lain, juga membawa gambar) membungkus JSON dengan pagar ```json
        assert gambar, "pemeriksa membawa gambar halaman"
        return httpx.Response(200, json={"choices": [{"message": {"content": "```json\n" + json.dumps(d) + "\n```"}, "finish_reason": "stop"}]})
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(d), "reasoning_content": "..."}, "finish_reason": "stop"}]})


SURAT = [("kecil.pdf", pdf(1)), ("dua.pdf", pdf(2))]  # byte tetap: cache OCR berkunci hash isi berkas


async def jalan_router():
    async with httpx.AsyncClient(transport=httpx.MockTransport(tiruan_router)) as c:
        return await sp.ekstrak("UJI", SURAT, MASTER, "2026-10-28", client=c)

hasil = asyncio.run(jalan_router())
assert router.count(("ocr", "low")) == 3 and router.count(("ocr", "none")) == 3, router  # 3 halaman, tanpa OCR tabel kedua
utama = [x for x in router if x[0] == "deepseek-v4.1-flash-1017"]
assert sorted(utama, key=str) == sorted([("deepseek-v4.1-flash-1017", None, 2), ("deepseek-v4.1-flash-1017", "HALAMAN 1", 2),
                                         ("deepseek-v4.1-flash-1017", "HALAMAN 1", 4), ("deepseek-v4.1-flash-1017", "HALAMAN 1", 2),
                                         ("deepseek-v4.1-flash-1017", "HALAMAN 2", 2), ("deepseek-v4.1-flash-1017", "HALAMAN 2", 2, "low")],
              key=str), utama
assert [x for x in router if x[0] == "gemini/gemini-3.8-flash"] == [("gemini/gemini-3.8-flash", None, 2)], router
assert [r["rule_id"] for r in hasil["item_rules"]] == ["R1", "R2", "R3"], [r["rule_id"] for r in hasil["item_rules"]]
assert not [f for f in hasil["flags"] if f["tingkat"] != "info"], hasil["flags"]  # pemeriksa (model lain) sepakat
n = len(router)
summary_ai._gerbang = None
asyncio.run(jalan_router())
assert len(router) == n, "unggah ulang: OCR, jawaban terpotong, dan per halaman dari cache; tidak membayar lagi"
os.environ["SUMMARY_PEMERIKSA_MODEL"] = "deepseek-v4-flash"
assert summary_ai.model("pembaca") == (("deepseek-v4.1-flash-1017", True), ("deepseek-v4-flash", True))
os.environ["SUMMARY_AI_PROVIDER"] = "mistral"
assert summary_ai.model("pembaca")[1][0] == "mistral-large-latest", "pengganti pemeriksa hanya untuk router"
os.environ.pop("SUMMARY_PEMERIKSA_MODEL")
print("summary_program ok")
