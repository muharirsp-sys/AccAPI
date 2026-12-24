"""Tujuan: Mengunci sambungan editor QA (self_correction) di summary_mistral.extract, tanpa jaringan.
Mistral dipalsukan lewat httpx.MockTransport, MiMo lewat mimo_post palsu. Dijalankan run_checks.py.
Yang dikunci: tanpa MIMO_API_KEY editor tidak dipanggil; dengan kunci, tambalan diterapkan dan
tampil sebagai peringatan; hasil terkoreksi dibekukan di cache; editor gagal -> baris utuh + peringatan.
Router Ariaseta (penyedia bawaan): OCR chat + anotasi json_object per halaman (gagal skema -> kirim ulang sekali);
editor QA tetap MiMo langsung, jadi tanpa MIMO_API_KEY tidak dipanggil."""
import asyncio, json, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ["SUMMARY_STORE_PATH"] = os.path.join(tempfile.mkdtemp(), "s.sqlite3")
os.environ["MISTRAL_API_KEY"] = "dummy"
os.environ["SUMMARY_AI_PROVIDER"] = "mistral"
import fitz, httpx, self_correction, summary_mistral, surat_struktur



def main():
    doc = fitz.open(); doc.new_page(); raw = doc.tobytes()
    row = {f: "" for f in surat_struktur.BIDANG["PRISKILA"]} | {"group_item_text": "Bellagio EDT 100ml", "paket": "4+1", "channel_gtmt": "Retail"}
    def mistral(request):
        return httpx.Response(200, json={"pages": [{"markdown": "| Bellagio EDT 100ml | 7+1 |"}],
                                         "document_annotation": json.dumps({"rows": [row], "warnings": []})})
    master = {"items": [{"kode_barang": "P1", "nama_barang": "BLAGIO", "kelompok": "X"}]}
    calls = []
    async def fake_mimo(payload):
        calls.append(payload)
        rid = json.loads(payload["messages"][0]["content"].split("=== HASIL EKSTRAKSI ===\n")[1])[0]["id"]
        return json.dumps({"patches": [{"id": rid, "field": "paket", "to": "7+1", "alasan": "Bellagio EDT 100ml | 7+1"}]})
    self_correction.mimo_post = fake_mimo

    async def run(user):
        async with httpx.AsyncClient(transport=httpx.MockTransport(mistral)) as client:
            return await summary_mistral.extract(raw, master, user, "PRISKILA", client=client)

    os.environ.pop("MIMO_API_KEY", None)
    off = asyncio.run(run("u|a"))
    assert off["rows"][0]["paket"] == "4+1" and off["self_correction"] is None and not calls, off
    os.environ["MIMO_API_KEY"] = "dummy"
    on = asyncio.run(run("u|a"))
    assert not on.get("cached"), "editor aktif harus memakai kunci cache berbeda"
    assert on["rows"][0]["paket"] == "7+1", on["rows"]
    assert any("diubah koreksi otomatis" in w and "Baris 1" in w for w in on["warnings"]), on["warnings"]
    assert on["self_correction"]["patches"][0]["from"] == "4+1"
    again = asyncio.run(run("u|a"))
    assert again.get("cached") and len(calls) == 1, "hasil terkoreksi dibekukan; run ke-2 tanpa panggilan MiMo"
    async def broken(payload): raise httpx.ConnectError("down")
    self_correction.mimo_post = broken
    os.environ["SUMMARY_EDITOR_MODEL"] = "other"
    fail = asyncio.run(run("u|a"))
    assert fail["rows"][0]["paket"] == "4+1" and any("Koreksi otomatis tidak berjalan" in w for w in fail["warnings"]), fail["warnings"]
    # Foto surat (WhatsApp) masuk jalur yang sama: dibungkus PDF satu halaman, byte-nya tetap
    # sama untuk foto yang sama (cache OCR), dan berkas palsu berekstensi .jpg ditolak.
    gambar = fitz.open(); gambar.new_page(width=60, height=40)
    png = gambar[0].get_pixmap().tobytes("png")
    jadi = summary_mistral.foto_ke_pdf(png)
    assert jadi.startswith(b"%PDF-") and fitz.open(stream=jadi, filetype="pdf").page_count == 1
    assert summary_mistral.foto_ke_pdf(png) == jadi and summary_mistral.foto_ke_pdf(raw) is raw
    try:
        summary_mistral.foto_ke_pdf(b"<html>bukan foto</html>")
        raise AssertionError("berkas palsu lolos sebagai foto")
    except ValueError:
        pass
    router(raw, row, master)
    print("smoke editor PASSED")


def router(raw, row, master):
    """Penyedia bawaan: OCR chat (low -> none bila kosong), anotasi pembaca utama + gambar; tanpa MIMO_API_KEY tanpa editor."""
    os.environ.update(SUMMARY_AI_PROVIDER="ariaseta", ARIASETA_API_KEY="uji-router")
    os.environ.pop("MIMO_API_KEY", None)
    summary_mistral.summary_ai._gerbang = None
    calls = []

    def tiruan(request):
        body = json.loads(request.content)
        assert request.url.host == "router.ariaseta.com", request.url
        jawab = lambda isi: httpx.Response(200, json={"choices": [{"message": {"content": isi}, "finish_reason": "stop"}]})
        if "reasoning_effort" in body:
            calls.append("ocr-" + body["reasoning_effort"])
            return jawab("" if body["reasoning_effort"] == "low" else "| Bellagio EDT 100ml | 7+1 |")
        calls.append("anotasi-" + body["model"])
        assert body["response_format"] == {"type": "json_object"} and body["messages"][1]["content"][1]["image_url"]["url"].startswith("data:image/png")
        assert "| Bellagio EDT 100ml | 7+1 |" in body["messages"][1]["content"][0]["text"], "teks OCR ikut dikirim"
        baris = dict(row) if len(body["messages"]) > 2 else {k: v for k, v in row.items() if k != "paket"}  # pertama: kurang satu kolom
        return jawab("```json\n" + json.dumps({"rows": [baris], "warnings": []}) + "\n```")

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(tiruan)) as client:
            return await summary_mistral.extract(raw, master, "u|r", "PRISKILA", client=client)

    out = asyncio.run(run())
    assert calls == ["ocr-low", "ocr-none", "anotasi-deepseek-v4.1-flash-1017", "anotasi-deepseek-v4.1-flash-1017"], calls
    assert out["rows"][0]["paket"] == "4+1" and out["rows"][0]["source_page"] == 1 and out["model"] == "deepseek-v4.1-flash-1017", out
    assert out["pages"][0]["text"] == "| Bellagio EDT 100ml | 7+1 |" and out["self_correction"] is None
    assert summary_mistral.status()["provider"] == "ariaseta" and summary_mistral.status()["configured"]
    summary_mistral.summary_ai._gerbang = None
    assert asyncio.run(run()).get("cached") and len(calls) == 4, "hasil router dibekukan di cache"


if __name__ == "__main__":
    main()
