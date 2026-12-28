"""Tujuan: Order masuk dengan aturan promo terbit yang dibekukan pada saat pengiriman.
Caller: halaman order internal; routers/websales (simpan Order Sales memakai `hitung_order` + `cocokkan` yang sama).
Dependensi: shared auth/RBAC, promo_disetujui, summary_store, summary_rules (Program, calculate), websales_store, order_cabang, outlet_channel, outlet_class.
Main Functions: published_rules, aturan_dipakai, hitung_promo, hitung_order, cocokkan, preview_order, create_order, pull_once, list_orders, order_detail.
Side Effects: SQLite read/write; HTTP baca ke Next (outlet_channel, order_cabang); tidak menulis faktur Accurate dan tidak memanggil AI.

PRATINJAU = TERSIMPAN (owner 12 Okt 2026, O1 putaran 1; kontrak docs/handover/O1-KONTRAK-ORDER-CABANG.md §4). SATU hitungan promo
(`hitung_promo`) untuk pratinjau, simpan Order Baru, simpan Order Sales, dan tarik; masukannya sama (pelanggan -> cabang/harga/kelas
outlet, channel master, tanggal order, baris berharga dari Next `periksaOrder`). Pratinjau mengembalikan `sidik` angka yang dilihat
pemakai; simpan menghitung ulang dan MENOLAK bila sidiknya beda (`PRATINJAU_BERUBAH`) — tidak pernah menyimpan angka lain diam-diam.
"""
import hashlib
import hmac
import json
import logging
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from fractions import Fraction
import asyncio
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from order_duplicate import duplicate_message, find_duplicate
from pydantic import ValidationError
from shared import get_current_user, read_upload_file_limited, user_has_permission, validate_csrf_request
from summary_store import JsonStore, connect, identity
from summary_rules import Program, RasioKosong, calculate, dukungan_principal, suggestions
import kuota_beli
import order_cabang
import outlet_class
import outlet_channel
import promo_disetujui
import websales_store

router = APIRouter(prefix="/orders")

Ditolak = order_cabang.OrderCabangDitolak
TidakPasti = order_cabang.OrderCabangTidakPasti


def require_user(request, create=False):
    user = get_current_user(request)
    if not user:
        raise HTTPException(401, "Silakan login")
    if not user_has_permission(user, "order", "create" if create else "view"):
        raise HTTPException(403, "Akses order tidak diizinkan")
    if create and not validate_csrf_request(request, request.headers.get("X-CSRF-Token", "")):
        raise HTTPException(403, "Permintaan ditolak. Muat ulang halaman, lalu coba lagi.")
    return user


def published_rules():
    """Aturan dari semua draft berstatus published.

    Urutan penerapan adalah urutan publikasi (surat yang lebih dulu terbit menang bila
    keduanya tidak boleh digabung), lalu urutan program di dalam suratnya. Prioritas
    ditulis ulang berurutan di sini supaya hasil tidak bergantung pada ID acak, dan
    urutan itu ikut dibekukan pada order. ID diberi awalan draft agar unik dan terlacak.
    """
    with connect() as db:
        rows = db.execute("SELECT id,revision,content FROM summary_draft WHERE status='published' ORDER BY updated_at,id").fetchall()
    programs, sources = [], []
    for row in rows:
        isi = json.loads(row["content"])
        stored = isi.get("programs") or []
        if not stored:
            continue
        # Publikasi sebelum 1 Nov 2026 tidak membawa principal per program; diambil dari baris Summary-nya (letak diskon di faktur).
        principal = next((str(r.get("principle") or "").strip() for r in isi.get("rows") or [] if str(r.get("principle") or "").strip()), "")
        sources.append({"draft_id": row["id"], "revision": row["revision"]})
        for program in sorted(stored, key=lambda item: (item["priority"], item["id"])):
            try:
                programs.append(Program.model_validate({"principal": principal[:160], **program, "priority": len(programs) + 1,
                                                        "id": f"{row['id'][:8]}:{program['id']}"[:80]}))
            except (ValidationError, KeyError, TypeError) as error:
                # Keadaan SERVER (aturan terbit rusak), bukan kesalahan order: galat berkode GLOBAL — tarikan berhenti dan permintaan
                # tetap pending, bukan ditolak permanen satu per satu sebagai DATA_TIDAK_VALID (putaran 2, butir 6).
                raise Ditolak(409, "ATURAN_TERBIT_RUSAK", f"Aturan terbit {row['id'][:8]} program {program.get('id', '?')} tidak bisa "
                              f"dihitung: {public_error(error)[:300]}. Betulkan atau cabut publikasinya di Summary Promo.") from None
    return programs, sources



def aturan_dipakai(order_date=None):
    """Aturan terbit yang SUDAH disetujui SM dan Accounting (owner Q795B): order dan gerbang faktur memakai program yang sama pada tanggal yang sama.

    Terbit saja belum cukup, dan persetujuan satu publikasi tidak mengesahkan program di dalamnya yang ditolak, diganti versi lain, atau
    dihentikan. Tanpa `order_date` hanya memastikan ada yang disetujui.
    """
    programs, sources = published_rules()
    if not programs:
        raise Ditolak(409, "ATURAN_BELUM_TERBIT", "Belum ada aturan promo yang terbit. Terbitkan Summary dulu, baru order bisa dihitung.")
    try:
        masa = promo_disetujui.masa_disetujui()
    except outlet_channel.ChannelTidakPasti as error:
        kode = "KONFIGURASI_SERVER" if isinstance(error, outlet_channel.ChannelKonfigurasi) else "LAYANAN_TIDAK_PASTI"
        raise TidakPasti(str(error), kode=kode) from None
    programs = [program for program in programs if program.id in masa]
    if not programs:
        raise Ditolak(409, "ATURAN_BELUM_DISETUJUI", "Aturan promo yang terbit belum disetujui SM dan Accounting, jadi order belum bisa dihitung.")
    if order_date:
        programs = [program for program in programs if any(mulai <= str(order_date) <= akhir for mulai, akhir in masa[program.id])]
    awalan = {program.id.split(":", 1)[0] for program in programs}
    return programs, [source for source in sources if source["draft_id"][:8] in awalan]


def duplicate_check(owner, outlet, channel, order_date, lines):
    """Order lain milik outlet dan tanggal yang sama yang isinya MIRIP, atau None. Order buatan petugas mana pun ikut
    dibandingkan; yang bukan milik `owner` disebut tanpa nomor order dan nama pembuatnya.

    Dijalankan sebelum order disimpan, dan menahan DUA jalur sekaligus karena keduanya lewat
    `store_order`: Order Sales (diketik) dan Order Masuk (tarikan Web Sales).

    Yang dibandingkan kode barangnya saja, bukan jumlah maupun harganya: ketikan ulang hampir
    selalu mengubah jumlah, dan justru itu yang membuatnya lolos kalau yang dibandingkan angka.
    """
    codes = [str(line.get("code", "")).strip() for line in lines]
    candidate = {"key": "", "outlet": outlet, "order_date": order_date, "item_codes": codes}
    # Jendela bandingnya dipersempit di SINI, bukan di dalam pemeta: channel yang berbeda
    # adalah jalur order yang berbeda, dan ketikan ulang hampir selalu mengulang channel yang
    # sama. Menyertakannya berarti menahan order MT hanya karena outletnya juga order GT hari itu.
    with connect() as db:
        rows = db.execute(
            "SELECT id,outlet,order_date,lines,owner FROM sales_order WHERE outlet=? AND channel=? "
            "AND order_date=? AND status<>'cancelled' ORDER BY rowid DESC LIMIT 200",
            (outlet[:160], channel[:80], order_date)).fetchall()
    existing = []
    for row in rows:
        try:
            isi = json.loads(row[3]) or []
        except (ValueError, TypeError):
            continue
        existing.append({"key": row[0] if row[4] == owner else "order yang sudah dibuat petugas lain", "outlet": row[1], "order_date": row[2],
                         "item_codes": [str(line.get("code", "")).strip() for line in isi]})
    return find_duplicate(candidate, existing)


def _angka(nilai):
    """Angka dinormalkan untuk sidik: "1000" == "1000.00" == "1000.0"."""
    return format(Decimal(str(nilai).strip()).normalize(), "f")


def dukungan_order(rules, result):
    """Bahan tanda untung rendah saja: yang tidak bisa dihitung tidak boleh menggagalkan pratinjau maupun rincian order."""
    try:
        return dukungan_principal(rules, result)
    except (RecursionError, ArithmeticError, IndexError, KeyError, TypeError, ValueError):
        logging.getLogger(__name__).exception("dukungan principal tidak terhitung")
        return {}


def sidik_order(customer_no, channel, order_date, lines, result):
    """Sidik angka yang DILIHAT pemakai: baris berharga + hasil promo (per baris, bonus, program tertahan).

    Bukan rahasia dan bukan tanda tangan: yang disimpan selalu hitungan server; sidik hanya membuktikan hitungan itu SAMA dengan yang
    sudah diperlihatkan. Aturan yang tidak menyentuh order ini boleh berubah tanpa membatalkan pratinjau (aturannya tidak ikut disidik).
    """
    isi = {"customer_no": str(customer_no or "").strip(), "channel": str(channel or "").strip().upper(), "order_date": str(order_date),
           "lines": [[str(line["code"]).strip(), str(line["unit"]).strip().upper(), _angka(line["quantity"]), _angka(line["price"])]
                     for line in lines],
           "result": result}
    return hashlib.sha256(json.dumps(isi, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def hitung_promo(customer_no, channel, order_date, lines, saran=False):
    """SATU-SATUNYA hitungan promo order: aturan terbit + kelas outlet pelanggan + channel + tanggal, atas baris BERHARGA.

    Dipakai pratinjau dan setiap jalur simpan/tarik, jadi angka pratinjau = angka beku. Program principal lain tidak bisa kena:
    semua baris = barang cabang pelanggan (Next `BARANG_BEDA_CABANG`), dan program hanya berlaku pada kode di `codes`-nya.
    """
    programs, sources = aturan_dipakai(order_date)
    kelas, tahu = outlet_class.classes_of(customer_no), outlet_class.known()
    # Kuota sell-in (owner 1 Nov 2026) hanya dibaca bila ada program berkuota terbit: principal lain tidak membayar apa pun.
    berkuota = [program for program in programs if program.kuota]
    kuota = {}
    if berkuota:
        with connect() as db:
            kuota = kuota_beli.sisa_kuota(db, {p.surat_program for p in berkuota}, min(p.start for p in berkuota).isoformat())
    try:
        result = calculate(programs, lines, order_date, channel, outlet_classes=kelas, known_classes=tahu, kuota=kuota)
    except RasioKosong as error:
        # Owner 16 Okt 2026: rasio satuan yang dibutuhkan program tidak ada -> order DITAHAN, bukan baris diam-diam tak dihitung.
        raise Ditolak(409, "RASIO_SATUAN_KOSONG", str(error)) from None
    hasil = {"rules": [program.model_dump(mode="json") for program in programs], "sources": sources, "result": result,
             "sidik": sidik_order(customer_no, channel, order_date, lines, result),
             # Sisa kuota barang order ini SEBELUM order ini, untuk layar; sengaja di luar `result` supaya order lain yang memakai
             # kuota tidak membatalkan sidik pratinjau yang hasilnya sendiri tidak berubah.
             "kuota_sisa": [{"surat_program": s, "code": c, "sisa": kuota_beli.teks_kuota(q), "unit": u}
                            for (s, c), (q, u) in sorted(kuota.items()) if any(c == line["code"] for line in lines)]}
    if saran:
        hasil["suggestions"] = suggestions(programs, lines, order_date, channel, outlet_classes=kelas, known_classes=tahu)
    return hasil


def hitung_order(customer_no, channel, order_date, lines, cookie=None):
    """Hitungan SIMPAN (Order Baru, Order Sales, tarik): channel = master, cabang + harga dari Next, lalu `hitung_promo`.

    CHANNEL DIPASTIKAN KE MASTER, bukan dipercaya dari yang mengirim: surat "KHUSUS CHANNEL GT" tidak boleh jatuh ke outlet yang master
    kita sebut MT (HINDA MART C-HIL009, jalur principal). Ditanyakan ke Next (`outlet_channel`), gagal tertutup, diperiksa SEBELUM apa
    pun dihitung. Jawaban pasti master -> `CHANNEL_BEDA_MASTER` (422, order itu saja); jaringan -> tidak pasti (503, ditahan).
    ATURAN CABANG + HARGA (O1; BL-18): `order_cabang.periksa` — baris tanpa harga diberi harga master server per cabang pelanggan
    (sumber yang sama dengan pratinjau), baris berharga petugas tidak ditimpa. `cookie` = sesi sales (cakupan cabangnya); None = layanan.
    """
    try:
        outlet_channel.verify(customer_no, channel)
    except outlet_channel.ChannelBedaMaster as error:
        raise Ditolak(422, "CHANNEL_BEDA_MASTER", str(error)) from None
    except outlet_channel.ChannelTidakPasti as error:
        # Konfigurasi (CRON_SECRET kosong/ditolak) = KONFIGURASI_SERVER, sama dengan jembatan harga (putaran 2, butir 8).
        kode = "KONFIGURASI_SERVER" if isinstance(error, outlet_channel.ChannelKonfigurasi) else "LAYANAN_TIDAK_PASTI"
        raise TidakPasti(str(error), kode=kode) from None
    berharga = order_cabang.periksa(customer_no, order_date, lines, cookie=cookie)
    hasil = {"lines": berharga, **hitung_promo(customer_no, channel, order_date, berharga)}
    # Barang BONUS wajib bisa diorder untuk pelanggan ini (cabang, suspended, non-jual) — keputusan Next yang sama dengan pratinjau
    # (putaran 2, butir 7). Gagal = order DITOLAK berkode, bonus tidak dibuang diam-diam.
    order_cabang.periksa_bonus(customer_no, order_date, [bonus.get("code", "") for bonus in hasil["result"].get("bonuses", [])], cookie=cookie)
    return hasil


def cocokkan(hasil, sidik):
    """Pratinjau = tersimpan: sidik pratinjau WAJIB sama dengan hitungan simpan. Beda -> ditolak, pratinjau baru ikut dikirim."""
    sidik = str(sidik or "").strip()
    if not sidik:
        raise Ditolak(400, "SIDIK_WAJIB", "Hitung pratinjau order dulu. Order hanya disimpan bila angkanya sama dengan pratinjau.")
    if not hmac.compare_digest(sidik.encode("utf-8"), hasil["sidik"].encode("utf-8")):
        raise Ditolak(409, "PRATINJAU_BERUBAH",
                      "Harga atau promo berubah sejak pratinjau (aturan promo, harga master, atau kelas outlet). Periksa angka yang baru, lalu simpan lagi.",
                      {"pratinjau": {key: hasil[key] for key in ("lines", "result", "sources", "sidik")}})


def store_order(owner, outlet, channel, order_date, note, lines, request_id=None, customer_no="",
                confirm_duplicate=False, sidik=""):
    """Hitung (`hitung_order`), cocokkan dengan pratinjau (`sidik`), lalu bekukan aturan, sumber, baris berharga, dan hasilnya.

    Ditolak -> `OrderCabangDitolak` berkode (pemanggil melaporkannya); Next tak pasti -> `OrderCabangTidakPasti` (503, tidak disimpan).

    GERBANG ORDER GANDA: order yang outletnya sama dan barangnya MIRIP dengan order lain pada
    tanggal yang sama DITOLAK (`ORDER_GANDA`), sampai ada manusia yang menyatakan sudah memeriksanya
    lewat `confirm_duplicate`. Ditolak, bukan disimpan dengan tanda — order yang tersimpan akan
    terlihat seperti order biasa oleh setiap layar yang membacanya, dan tandanya akan terlewat.
    Yang datang dari Web Sales tidak hilang: permintaannya tetap `pending` dan dilaporkan sebagai
    `failed`, jadi ia menunggu keputusan manusia alih-alih ikut terproses.
    """
    hasil = hitung_order(customer_no, channel, order_date, lines)
    cocokkan(hasil, sidik)
    # Gerbang ganda diperiksa SETELAH ordernya terbukti sah, bukan sebelum: order yang isinya
    # tidak valid harus ditolak karena tidak valid, bukan karena mirip. Meminta manusia
    # mengonfirmasi order yang toh tidak bisa disimpan hanya melatihnya menekan tombol.
    if not confirm_duplicate:
        hit = duplicate_check(owner, outlet, channel, order_date, hasil["lines"])
        if hit:
            raise Ditolak(409, "ORDER_GANDA", duplicate_message(hit))

    order_id = str(uuid.uuid4())
    pakai = hasil["result"].get("kuota") or []
    # Jejak konfirmasi ikut pada catatan ordernya: siapa pun yang membuka order ini nanti harus
    # bisa tahu bahwa ia pernah ditahan sebagai dugaan ganda, dan sengaja diloloskan.
    if confirm_duplicate:
        note = (note + " | dikonfirmasi BUKAN order ganda").strip()[:500]
    with connect() as db:
        if pakai:
            # Kuota dihitung ulang DI DALAM kunci tulis: dua order yang sama-sama melihat sisa terakhir tidak boleh dua-duanya lolos.
            db.execute("BEGIN IMMEDIATE")
            sisa = kuota_beli.sisa_kuota(db, {entri["surat_program"] for entri in pakai},
                                         min(str(rule["start"]) for rule in hasil["rules"] if rule.get("kuota")))
            habis = [entri for entri in pakai if (entri["surat_program"], entri["code"]) not in sisa
                     or Fraction(Decimal(entri["quantity"])) > sisa[(entri["surat_program"], entri["code"])][0]]
            if habis:
                raise Ditolak(409, "KUOTA_BERUBAH", "Kuota promo " + ", ".join(entri["code"] for entri in habis)
                              + " sudah dipakai order lain sejak pratinjau. Hitung ulang pratinjaunya, lalu simpan lagi.")
        db.execute("INSERT INTO sales_order(id,owner,outlet,channel,order_date,status,note,lines,rules,sources,"
                   "result,request_id,customer_no) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                   (order_id, owner, outlet[:160], channel[:80], order_date, "draft", note,
                    json.dumps(hasil["lines"], ensure_ascii=False), json.dumps(hasil["rules"], ensure_ascii=False),
                    json.dumps(hasil["sources"], ensure_ascii=False), json.dumps(hasil["result"], ensure_ascii=False), request_id,
                    customer_no[:80]))
    return order_id


def public_error(error):
    if isinstance(error, ValidationError):
        return "; ".join(entry["msg"].removeprefix("Value error, ") if entry["type"] == "value_error"
                         else ".".join(map(str, entry["loc"])) + ": " + entry["msg"] for entry in error.errors()[:8])
    return str(error)


def jawab(error):
    """Galat berkode -> jawaban JSON `{ ok:false, detail, kode, ... }`; tidak pasti = 503 (TIDAK tersimpan, bukan "sesi berakhir")."""
    return JSONResponse(status_code=503 if isinstance(error, TidakPasti) else error.status, content=error.isi())


def baris_bersih(line):
    """Baris masukan pratinjau/Order Baru dalam bentuk SAMA dengan yang diperiksa Next (satuan huruf besar): `calculate` mencocokkan
    satuan program apa adanya, jadi "pcs" vs "PCS" antara pratinjau dan simpan akan membuat angka (dan sidik) berbeda."""
    clean = {key: str(line.get(key, "") or "").strip() for key in ("code", "unit", "quantity", "price")}
    clean["unit"] = clean["unit"].upper()
    # Rasio satuan pratinjau datang dari Next (`periksaOrder`); simpan memakai rasio jawaban Next lagi (order_cabang.periksa),
    # jadi rasio karangan pemanggil langsung hanya mengubah pratinjaunya sendiri dan sidiknya tidak akan cocok.
    if isinstance(line.get("rasio"), dict):
        clean["rasio"] = {str(unit)[:20]: nilai for unit, nilai in list(line["rasio"].items())[:10]}
    return clean


async def read_order_body(request, limit):
    raw = await request.body()
    if len(raw) > limit:
        raise HTTPException(413, "Order terlalu besar. Bagi menjadi beberapa order.")
    try:
        body = json.loads(raw)
        if not isinstance(body, dict):
            raise ValueError()
    except (ValueError, TypeError):
        raise HTTPException(400, "Isian tidak terbaca. Muat ulang halaman, lalu coba lagi.") from None
    channel = str(body.get("channel", "")).strip().upper()
    order_date = str(body.get("order_date", "")).strip()
    lines = body.get("lines")
    if not channel or not order_date:
        raise HTTPException(400, "Isi channel dan tanggal order")
    if not isinstance(lines, list) or not 1 <= len(lines) <= 500:
        raise HTTPException(400, "Order harus berisi 1 sampai 500 baris")
    clean = []
    for line in lines:
        if not isinstance(line, dict):
            raise HTTPException(400, "Ada baris order yang tidak terbaca. Muat ulang halaman, lalu coba lagi.")
        clean.append(baris_bersih(line))
    return body, channel, order_date, clean


@router.post("/preview")
async def preview_order(request: Request):
    """Nilai transaksi, promo, saran "kurang berapa lagi", dan `sidik` sebelum order disimpan. Tidak menyimpan apa pun.

    Harga datang dari Next (`/api/orders/preview` -> `periksaOrder`, harga master per cabang pelanggan atau harga petugas Order Baru),
    bukan dari perangkat sales. Pemanggil langsung yang mengirim harga karangan hanya mendapat pratinjau atas angka karangannya:
    simpan menghitung ulang dari server dan sidiknya tidak akan cocok.

    Boleh dipakai petugas internal (`order.create`) maupun sales (`websales.create`):
    sales HARUS melihat nilai transaksi dan promo yang berlaku; yang tidak boleh adalah
    klien MENENTUKAN harga.
    """
    user = get_current_user(request)
    if not user:
        raise HTTPException(401, "Silakan login")
    if not (user_has_permission(user, "order", "create") or user_has_permission(user, "websales", "create")):
        raise HTTPException(403, "Akses pratinjau order tidak diizinkan")
    if not validate_csrf_request(request, request.headers.get("X-CSRF-Token", "")):
        raise HTTPException(403, "Permintaan ditolak. Muat ulang halaman, lalu coba lagi.")
    body, channel, order_date, clean = await read_order_body(request, 512 * 1024)
    if any(not line["price"] for line in clean):
        raise HTTPException(400, "Ada barang yang harganya belum terbaca. Muat ulang halaman, lalu coba lagi.")
    # Kelayakan outlet ikut dihitung di pratinjau (customer_no diteruskan Next): sales harus melihat angka yang sama
    # dengan yang nanti dibekukan pada order, termasuk promo yang TIDAK berlaku untuknya.
    customer_no = str(body.get("customer_no", "")).strip()
    # Channel dilaporkan, TIDAK dilemparkan sebagai galat, di pratinjau: sales sedang mengetik,
    # dan angka harganya tetap berguna sambil ia membetulkan channelnya. Yang tidak boleh adalah
    # ia baru tahu ordernya akan ditolak setelah seluruh baris diketik — jadi sebabnya muncul
    # sekarang, dengan kalimat yang sama persis dengan yang nanti menolaknya.
    channel_masalah = ""
    try:
        outlet_channel.verify(customer_no, channel)
    except outlet_channel.ChannelTidakPasti as error:
        channel_masalah = str(error)
    try:
        hasil = hitung_promo(customer_no, channel, order_date, clean, saran=True)
    except Ditolak as error:
        return jawab(error)
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(400, public_error(error)) from None
    return {"ok": True, "result": hasil["result"], "suggestions": hasil["suggestions"], "sources": hasil["sources"],
            "sidik": hasil["sidik"], "channel_masalah": channel_masalah, "kuota_sisa": hasil["kuota_sisa"],
            "dukungan": dukungan_order(hasil["rules"], hasil["result"])}


@router.post("")
async def create_order(request: Request):
    """Order Baru (petugas internal, `order.create`). Baris boleh membawa harga PETUGAS (menang, > 0); kosong = harga master server.
    WAJIB `sidik` pratinjau (kontrak §4.3)."""
    user = require_user(request, True)
    raw = await request.body()
    if len(raw) > 512 * 1024:
        raise HTTPException(413, "Order terlalu besar (paling besar 512 KB). Bagi menjadi beberapa order.")
    try:
        body = json.loads(raw)
        if not isinstance(body, dict):
            raise ValueError()
    except (ValueError, TypeError):
        raise HTTPException(400, "Isian tidak terbaca. Muat ulang halaman, lalu coba lagi.") from None
    outlet, channel = str(body.get("outlet", "")).strip(), str(body.get("channel", "")).strip().upper()
    order_date, note = str(body.get("order_date", "")).strip(), str(body.get("note", ""))[:500]
    customer_no = str(body.get("customer_no", "")).strip()
    lines = body.get("lines")
    if not outlet or not channel or not order_date:
        raise HTTPException(400, "Isi outlet, channel, dan tanggal order")
    # `customerNo` adalah field WAJIB sales-invoice/save.do dan nomor faktur milik Accurate;
    # order tanpa pelanggan tidak akan pernah bisa menjadi faktur, jadi ditolak di sini.
    if not customer_no:
        raise HTTPException(400, "Kode pelanggan Accurate wajib diisi")
    if not isinstance(lines, list) or not 1 <= len(lines) <= 500:
        raise HTTPException(400, "Order harus berisi 1 sampai 500 baris")
    clean = []
    for line in lines:
        if not isinstance(line, dict):
            raise HTTPException(400, "Ada baris order yang tidak terbaca. Muat ulang halaman, lalu coba lagi.")
        clean.append(baris_bersih(line))
    try:
        order_id = store_order(identity(user), outlet, channel, order_date, note, clean,
                               customer_no=customer_no, sidik=body.get("sidik"),
                               confirm_duplicate=body.get("confirm_duplicate") is True)
    except (Ditolak, TidakPasti) as error:
        return jawab(error)
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(400, public_error(error)) from None
    return {"ok": True, "order": order_detail_row(order_id, user)}


# Galat yang BUKAN soal satu permintaan: menghentikan seluruh tarikan (tidak ada yang ditolak), bukan menolak permintaan satu per satu.
GLOBAL = {"ATURAN_BELUM_TERBIT", "ATURAN_TERBIT_RUSAK"}
# Satu tarikan memproses paling banyak BATAS_HALAMAN x HALAMAN permintaan.
# ponytail: halaman keyset, bukan antrean berprioritas — permintaan DITAHAN (dugaan ganda, BL-20) tidak lagi menyumbat 200 baris pertama;
# batasnya hanya waktu satu tarikan. Naikkan ke kolom "dicoba_at" bila yang ditahan pernah ribuan.
HALAMAN, BATAS_HALAMAN = 200, 10


def pull_once(owner, confirm_duplicate=False):
    """Tarik permintaan order Web Sales ke internal. Aman diulang.

    Dua basis data tidak bisa satu transaksi, jadi urutannya: tulis order internal
    dengan `request_id` unik lebih dulu, baru tandai permintaan sebagai `pulled`.
    Bila penandaan gagal, pull berikutnya menabrak kunci unik dan permintaan itu
    hanya ditandai, bukan digandakan. Karena itu dua pull yang jalan bersamaan pun
    tidak menggandakan order — kunci unik yang menjaga, bukan penjadwalannya.

    Nasib tiap permintaan (O1 putaran 1): masuk (`imported`); sudah pernah masuk (`already_imported`); DITAHAN dugaan ganda (`failed`,
    tetap pending, menunggu manusia); DITOLAK PERMANEN (`rejected`: status `rejected` + kode + sebab — aturan cabang/harga, channel
    beda master, angka beda dengan pratinjau sales, data rusak; tidak dicoba lagi selamanya). Next tak pasti / konfigurasi / aturan
    belum terbit = tarikan BERHENTI (dilempar ke endpoint), tidak ada yang ditolak.
    """
    imported, duplicated, failed, rejected = [], [], [], []
    setelah = None
    for _ in range(BATAS_HALAMAN):
        batch = websales_store.pending(HALAMAN, setelah)
        if batch and setelah is None:
            # Aturan terbit diperiksa SEKALI sebelum permintaan disentuh (butir 6): rusak/kosong/belum disetujui = galat GLOBAL, tarikan berhenti,
            # semua tetap pending — bukan Next ditanya lalu tiap permintaan ditolak karena keadaan server.
            aturan_dipakai()
        for entry in batch:
            # SUDAH DITARIK diperiksa LEBIH DULU, bukan diserahkan ke kunci unik: gerbang order ganda menahan permintaan
            # yang ordernya SUDAH ADA dengan 409 sebelum kunci unik sempat berbunyi — ia lalu muncul lagi sebagai "dugaan
            # order ganda" pada setiap tarikan berikutnya, padahal yang ia gandakan dirinya sendiri.
            with connect() as db:
                sudah = db.execute("SELECT id FROM sales_order WHERE request_id=?", (entry["id"],)).fetchone()
            if sudah:
                duplicated.append(entry["id"])
                continue
            try:
                order_id = store_order(owner, entry["outlet"], entry["channel"], entry["order_date"],
                                       entry["note"], entry["lines"], request_id=entry["id"],
                                       customer_no=entry.get("customer_no", ""), sidik=entry.get("sidik", ""),
                                       confirm_duplicate=confirm_duplicate)
                imported.append({"request_id": entry["id"], "order_id": order_id})
            except sqlite3.IntegrityError:
                duplicated.append(entry["id"])
                continue
            except Ditolak as error:
                if error.kode in GLOBAL:
                    raise
                if error.kode == "ORDER_GANDA":
                    failed.append({"request_id": entry["id"], "error": error.pesan, "kode": error.kode, "duplicate": True})
                    continue
                websales_store.mark_rejected(entry["id"], error.kode, error.pesan)
                rejected.append({"request_id": entry["id"], "kode": error.kode, "error": error.pesan})
                continue
            except (ValueError, KeyError, TypeError) as error:
                websales_store.mark_rejected(entry["id"], "DATA_TIDAK_VALID", public_error(error))
                rejected.append({"request_id": entry["id"], "kode": "DATA_TIDAK_VALID", "error": public_error(error)})
                continue
            websales_store.mark_pulled(entry["id"])
        if len(batch) < HALAMAN:
            break
        setelah = (batch[-1]["created_at"], batch[-1]["id"])
    for request_id in duplicated:
        websales_store.mark_pulled(request_id)
    return {"imported": imported, "already_imported": duplicated, "failed": failed, "rejected": rejected}


@router.post("/pull")
async def pull_requests(request: Request):
    """Tarik manual oleh petugas; jalur otomatis ada di /orders/pull-cron."""
    user = require_user(request, True)
    if not user_has_permission(user, "order", "edit"):
        raise HTTPException(403, "Hanya petugas yang boleh menarik order Web Sales")
    try:
        return {"ok": True, **pull_once(identity(user))}
    except (Ditolak, TidakPasti) as error:
        return jawab(error)


# Koneksi Web Sales: petugas menyalakan, penarikan berjalan sampai dinonaktifkan.
#
# ponytail: TIDAK ada worker asyncio di dalam FastAPI. Penjadwalnya cron 5 menit yang sudah
# terpasang (pola sama dengan /api/cron/sync-accurate), dan endpoint ini no-op saat koneksi
# mati. Alasannya: status bertahan melewati restart, tidak ada dua worker saat uvicorn
# dijalankan multi-proses, dan tidak ada task yang harus dimatikan rapi. Naikkan ke worker
# in-process hanya kalau latensi 5 menit terbukti tidak cukup.
CONNECTION = JsonStore("websales_connection")
BLANK_CONNECTION = {"enabled": False, "owner": "", "updated_by": "", "updated_at": "",
                    "last_run_at": "", "last_result": None}


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def connection_state():
    try:
        return {**BLANK_CONNECTION, **CONNECTION["state"]}
    except (KeyError, ValueError):
        return dict(BLANK_CONNECTION)


@router.get("/connection")
def connection_status(request: Request):
    require_user(request)
    return {"ok": True, "connection": connection_state(), "pending": websales_store.pending_count()}


@router.post("/connection")
async def set_connection(request: Request):
    user = require_user(request, True)
    if not user_has_permission(user, "order", "edit"):
        raise HTTPException(403, "Hanya petugas yang boleh mengatur koneksi Web Sales")
    try:
        body = json.loads(await request.body() or b"{}")
        if not isinstance(body, dict):
            raise ValueError()
    except (ValueError, TypeError):
        raise HTTPException(400, "Isian tidak terbaca. Muat ulang halaman, lalu coba lagi.") from None
    if not isinstance(body.get("enabled"), bool):
        raise HTTPException(400, "Pilih koneksi dinyalakan atau dimatikan")
    state = connection_state()
    # Order hasil tarik otomatis dimiliki petugas yang menyalakan koneksi — itu yang
    # membuatnya terlihat di "Milik saya" dan jelas siapa yang bertanggung jawab.
    state.update(enabled=body["enabled"], updated_by=identity(user), updated_at=now_iso())
    if body["enabled"]:
        state["owner"] = identity(user)
    CONNECTION["state"] = state
    return {"ok": True, "connection": state, "pending": websales_store.pending_count()}


def wajib_layanan(request):
    """Panggilan antar layanan, TIDAK memakai sesi pengguna. Secret dibandingkan konstan-waktu dan wajib ada: tanpa `CRON_SECRET`
    endpoint menolak, bukan terbuka."""
    secret = str(os.getenv("CRON_SECRET", "")).strip()
    if not secret:
        raise HTTPException(503, "CRON_SECRET belum dikonfigurasi di server")
    if not hmac.compare_digest(str(request.headers.get("X-Cron-Secret", "")), secret):
        raise HTTPException(403, "Secret penjadwal tidak cocok")


@router.get("/berjalan")
def order_berjalan(request: Request, sejak: str, sesudah: str = ""):
    """Order internal dan permintaan Web Sales yang belum ditarik, bertanggal `sejak` atau sesudahnya: jumlah barangnya saja, tanpa harga.

    Untuk menghitung stok yang bisa dipesan (Next lib/stok/db). Barang bonus ikut karena juga keluar dari gudang. Permintaan yang sudah menjadi
    order tetapi belum sempat ditandai `pulled` tidak ikut, supaya jumlahnya tidak terhitung dua kali. Isi order tidak pernah berubah sesudah
    disimpan, jadi pemanggil cukup meminta yang dibuat `sesudah` bacaan terakhirnya; permintaan selalu dikirim utuh. `minta` dan `pada` = permintaan
    asal order itu dan jam Sales mengirimnya: urutan rebutan stok mengikuti jam itu, bukan jam ditariknya.
    """
    wajib_layanan(request)
    with connect() as db:
        rows = db.execute("SELECT id,outlet,customer_no,order_date,created_at,lines,result,request_id FROM sales_order "
                          "WHERE order_date>=? AND created_at>=? AND status<>'cancelled'", (sejak, sesudah)).fetchall()
        sudah = {row["request_id"] for row in db.execute("SELECT request_id FROM sales_order WHERE order_date>=? AND request_id IS NOT NULL", (sejak,))}
    baris = lambda isi: [{"code": str(x.get("code") or ""), "unit": str(x.get("unit") or ""), "quantity": str(x.get("quantity") or "")} for x in isi]
    kepala = lambda row: {key: row[key] for key in ("id", "outlet", "customer_no", "order_date", "created_at")}
    with websales_store.connect() as db:
        jam = {row["id"]: row["created_at"] for row in db.execute("SELECT id,created_at FROM order_request WHERE order_date>=?", (sejak,))}
        minta = db.execute("SELECT id,outlet,customer_no,order_date,created_at,lines FROM order_request WHERE order_date>=? AND status='pending'",
                           (sejak,)).fetchall()
    hasil = [{**kepala(row), "jenis": "order", "minta": row["request_id"] or "", "pada": jam.get(row["request_id"]) or row["created_at"],
              "lines": baris(json.loads(row["lines"]) + (json.loads(row["result"]).get("bonuses") or []))} for row in rows]
    return {"ok": True, "orders": hasil + [{**kepala(row), "jenis": "permintaan", "lines": baris(json.loads(row["lines"]))} for row in minta if row["id"] not in sudah]}


@router.post("/pull-cron")
async def pull_cron(request: Request):
    """Dipanggil penjadwal tiap 5 menit (`wajib_layanan`)."""
    wajib_layanan(request)
    state = connection_state()
    if not state["enabled"]:
        return {"ok": True, "skipped": "koneksi Web Sales dimatikan", "imported": [],
                "already_imported": [], "failed": [], "rejected": []}
    if not state["owner"]:
        raise HTTPException(409, "Pemilik koneksi belum tercatat. Matikan lalu nyalakan lagi koneksinya di Order Masuk.")
    try:
        result = pull_once(state["owner"])
    except (Ditolak, TidakPasti) as error:
        return jawab(error)
    state.update(last_run_at=now_iso(),
                 last_result={key: len(value) for key, value in result.items()})
    CONNECTION["state"] = state
    return {"ok": True, **result}


def require_kuota_editor(request):
    """Budget promo mengubah potongan faktur berikutnya: izin yang sama dengan menerbitkan Summary, plus CSRF."""
    user = get_current_user(request)
    if not user:
        raise HTTPException(401, "Silakan login")
    if not user_has_permission(user, "summary", "edit"):
        raise HTTPException(403, "Untuk mengatur kuota promo, akun Anda perlu izin ubah Summary. Hubungi Admin.")
    if not validate_csrf_request(request, request.headers.get("X-CSRF-Token", "")):
        raise HTTPException(403, "Permintaan ditolak. Muat ulang halaman, lalu coba lagi.")
    return user


def program_kuota():
    """Program berkuota yang TERBIT, per nomor surat (huruf besar = kunci `promo_kuota`)."""
    programs, _ = published_rules()
    per_surat = {}
    for program in programs:
        if program.kuota:
            per_surat.setdefault(program.surat_program.strip().upper(), []).append(program)
    return per_surat


def daftar_kuota(per_surat):
    with connect() as db:
        sisa = kuota_beli.sisa_kuota(db, set(per_surat), min((p.start.isoformat() for ps in per_surat.values() for p in ps), default=""))
        rows = db.execute("SELECT surat_program,code,quantity,unit,isi,sumber,updated_by,updated_at FROM promo_kuota "
                          "ORDER BY surat_program,code").fetchall()
    return {"ok": True,
            "surat": [{"surat_program": surat, "mulai": min(p.start for p in programs).isoformat(),
                       "selesai": max(p.end for p in programs).isoformat(),
                       "programs": [{"id": p.id, "name": p.name, "codes": p.codes} for p in programs]}
                      for surat, programs in sorted(per_surat.items())],
            "kuota": [{**dict(row), "sisa": kuota_beli.teks_kuota(sisa[(row[0], row[1])][0]) if (row[0], row[1]) in sisa else None}
                      for row in rows]}


@router.get("/kuota")
def kuota_list(request: Request):
    """Kuota per surat + kode: tersimpan, sisa (setelah order beku). Baris surat yang tak lagi terbit tetap tampil tanpa sisa."""
    require_user(request)
    try:
        return daftar_kuota(program_kuota())
    except Ditolak as error:
        return jawab(error)


BATAS_EKSPOR = 25 * 1024 * 1024


@router.post("/kuota/hitung")
async def kuota_hitung(request: Request, surat_program: str = Form(...), beli: UploadFile = File(...), jual: UploadFile = File(...)):
    """Pratinjau budget satu surat dari ekspor Accurate: dibeli berdiskon surat - sudah keluar berdiskon sama sebelum program mulai.

    Tidak menyimpan apa pun; yang disimpan adalah angka yang diperiksa manusia lewat POST /orders/kuota.
    """
    require_kuota_editor(request)
    try:
        per_surat = program_kuota()
    except Ditolak as error:
        return jawab(error)
    surat = surat_program.strip().upper()
    if surat not in per_surat:
        raise HTTPException(404, "Surat ini belum punya program berkuota yang terbit. Tulis 'kuota beli' di keterangan baris Summary-nya, lalu terbitkan.")
    try:
        data_beli = await read_upload_file_limited(beli, BATAS_EKSPOR, [".xlsx"], "Rincian Faktur Pembelian")
        data_jual = await read_upload_file_limited(jual, BATAS_EKSPOR, [".xlsx"], "Rincian Faktur Penjualan")
        # openpyxl pada ekspor besar memakan puluhan detik: jangan di loop acara (uvicorn satu worker melayani semua order).
        baris_beli, baris_jual = await asyncio.gather(
            asyncio.to_thread(kuota_beli.baca_rincian, data_beli, "Rincian Faktur Pembelian"),
            asyncio.to_thread(kuota_beli.baca_rincian, data_jual, "Rincian Faktur Penjualan"))
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    programs = per_surat[surat]
    sebelum = min(p.start for p in programs).isoformat()
    baris = kuota_beli.hitung_budget(kuota_beli.pola_program(programs, surat), baris_beli, baris_jual, sebelum)
    teks = lambda d: format(d.normalize(), "f")
    return {"ok": True, "surat_program": surat, "sebelum": sebelum,
            "baris": [{**item, "beli": teks(item["beli"]), "keluar": teks(item["keluar"]), "budget": teks(item["budget"]),
                       "pola_beli": {k: teks(v) for k, v in item["pola_beli"].items()},
                       "pola_keluar": {k: teks(v) for k, v in item["pola_keluar"].items()}} for item in baris]}


@router.post("/kuota")
async def kuota_simpan(request: Request):
    """Simpan budget satu surat (mengganti yang lama). Kode wajib milik program surat itu; jumlah dalam satuan terkecil."""
    user = require_kuota_editor(request)
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(400, "Isian tidak terbaca. Muat ulang halaman, lalu coba lagi.") from None
    if not isinstance(body, dict):
        raise HTTPException(400, "Isian tidak terbaca. Muat ulang halaman, lalu coba lagi.")
    try:
        per_surat = program_kuota()
    except Ditolak as error:
        return jawab(error)
    surat, rows = str(body.get("surat_program") or "").strip().upper(), body.get("rows")
    if surat not in per_surat:
        raise HTTPException(404, "Surat ini belum punya program berkuota yang terbit")
    codes = {code for program in per_surat[surat] for code in program.codes}
    if not isinstance(rows, list) or not 1 <= len(rows) <= 2000:
        raise HTTPException(400, "Kuota harus berisi 1 sampai 2.000 baris")
    bersih, dilihat = [], set()
    for row in rows:
        code = str((row or {}).get("code") or "").strip() if isinstance(row, dict) else ""
        unit = str(row.get("unit") or "").strip().upper() if isinstance(row, dict) else ""
        try:
            jumlah = Decimal(str(row.get("quantity")))
        except Exception:
            jumlah = Decimal(-1)
        if code not in codes or code in dilihat or not unit.isalpha() or len(unit) > 20 or not jumlah.is_finite() or jumlah < 0:
            raise HTTPException(400, f"Baris kuota {code or '(tanpa kode)'} belum benar. Kodenya harus ada di surat dan hanya sekali, satuannya huruf (mis. KRT), dan jumlahnya 0 atau lebih.")
        dilihat.add(code)
        bersih.append({"code": code, "quantity": jumlah, "unit": unit, "isi": str(row.get("isi") or "")[:10]})
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        kuota_beli.simpan_kuota(db, surat, bersih, identity(user), str(body.get("sumber") or ""))
    return daftar_kuota(per_surat)


def order_detail_row(order_id, user, everyone=False):
    with connect() as db:
        query = ("SELECT id,owner,outlet,channel,order_date,status,note,lines,rules,sources,result,request_id,"
                 "customer_no,created_at FROM sales_order WHERE id=?")
        row = db.execute(query if everyone else query + " AND owner=?", (order_id,) if everyone else (order_id, identity(user))).fetchone()
    if row is None:
        return None
    value = dict(row)
    for key in ("lines", "rules", "sources", "result"):
        value[key] = json.loads(value[key])
    return value


@router.get("")
def list_orders(request: Request, scope: str = "mine"):
    user = require_user(request)
    everyone = scope == "all" and user_has_permission(user, "order", "edit")
    with connect() as db:
        query = ("SELECT id,owner,outlet,channel,order_date,status,result,request_id,customer_no,created_at"
                 " FROM sales_order "
                 + ("" if everyone else "WHERE owner=? ") + "ORDER BY created_at DESC,id DESC LIMIT 100")
        rows = db.execute(query, () if everyone else (identity(user),)).fetchall()
    return {"ok": True, "scope": "all" if everyone else "mine",
            "orders": [{**dict(row), "result": json.loads(row["result"])} for row in rows]}


@router.get("/{order_id}")
def order_detail(request: Request, order_id: str):
    user = require_user(request)
    order = order_detail_row(order_id, user, user_has_permission(user, "order", "edit"))
    if order is None:
        raise HTTPException(404, "Order tidak ditemukan")
    return {"ok": True, "order": order, "dukungan": dukungan_order(order["rules"] or [], order["result"] or {})}
