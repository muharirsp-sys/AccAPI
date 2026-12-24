"""Tujuan: Program Summary yang ada di gerbang faktur beserta masanya (owner Q795B: order memakai versi yang disetujui, bukan isi publikasinya).
Caller: routers/orders.py (`aturan_dipakai`) pada pratinjau, simpan, dan tarik order.
Dependensi: requests, outlet_channel (alamat Next + kelas galat konfigurasi), env CRON_SECRET. Main Functions: masa_disetujui.
Side Effects: HTTP baca ke Next; cache 60 detik di memori proses. GAGAL TERTUTUP: tanpa jawaban, order ditahan. Kegagalan tidak di-cache.
"""
import os
import time

from outlet_channel import TTL_DETIK, ChannelKonfigurasi, ChannelTidakPasti, _base_url

_CACHE = {}


def masa_disetujui():
    """{"<8 huruf draf>:<id program>": [(mulai, akhir), ...]}, kunci sama dengan `published_rules`. Galat = ChannelTidakPasti / ChannelKonfigurasi."""
    if _CACHE.get("sampai", 0) > time.time():
        return _CACHE["masa"]
    secret = os.getenv("CRON_SECRET")
    if not secret:
        raise ChannelKonfigurasi("Pengaturan server belum lengkap (CRON_SECRET), jadi persetujuan promo tidak bisa diperiksa. Hubungi Admin.")
    try:
        import requests
        response = requests.get(f"{_base_url()}/api/promo-rule/disetujui", headers={"Authorization": f"Bearer {secret}"}, timeout=5)
        data = response.json() if response.status_code == 200 else {}
    except Exception:  # jaringan, DNS, timeout, jawaban rusak
        raise ChannelTidakPasti("Persetujuan promo tidak bisa diperiksa sekarang. Coba lagi.") from None
    if response.status_code in (401, 403):
        raise ChannelKonfigurasi("Pengaturan server salah (CRON_SECRET ditolak), jadi persetujuan promo tidak bisa diperiksa. Hubungi Admin.")
    if data.get("ok") is not True or not isinstance(data.get("program"), list):
        raise ChannelTidakPasti(f"Persetujuan promo tidak bisa diperiksa sekarang (kode {response.status_code}). Coba lagi.")
    masa = {}
    for x in data["program"]:
        masa.setdefault(f"{x['draft'][:8]}:{x['program']}"[:80], []).append((x["mulai"] or "", x["akhir"] or "9999-12-31"))
    _CACHE.update(masa=masa, sampai=time.time() + TTL_DETIK)
    return masa
