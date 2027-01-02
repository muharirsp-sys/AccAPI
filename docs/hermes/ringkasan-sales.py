"""Ringkasan kerja sales harian (cron Hermes, TANPA AI, 0 token).

Tujuan: satu pesan Telegram untuk pemilik tiap sore (pilihan pemilik 2 Jan 2027) berisi hasil kerja sales HARI ITU: check-in, kunjungan, order,
  tagihan, per tim SPV, dan sales yang belum check-in. 18.00 WITA karena pada 30-31 Des 2026 hanya 2 dari 730 kunjungan mulai sesudah jam itu.
Caller: cron Hermes `ringkasan-sales` tiap hari 18.00 WITA, no_agent, kirim ke Telegram pribadi pemilik; berkasnya di
  ~/.hermes/scripts/ringkasan-sales.py (VPS). Hari libur tanpa kunjungan = diam.
Dependensi: /usr/local/sbin/accapi-sql (role hanya-baca hermes_ro) yang harus boleh SELECT: ao_control_daily, kunjungan_luar_rute, sales_profile,
  rencana_kunjungan_hari, jks_master, kalender_kerja.
Main Functions: pola, baca, susun, main. Side Effects: SELECT saja; teks ke stdout (dikirim Hermes). Tidak menulis berkas, database, atau Accurate.

Hitungannya sama dengan SuPer AI (lib/super-ai/kegiatan*.ts): satu toko satu kunjungan walau principalnya beberapa; persentase jadwal tidak
dihitung bila jadwalnya diganti pada hari itu atau tidak tercatat. Jadwal hari ini dari JKS dengan aturan hari dan pola minggu yang sama dengan
polaBerlaku/hariCocok (lib/form-kontrol/constants.ts); tanggal lewat dari catatan malamnya. Bila aturan di sana berubah, ubah juga di sini.

Periksa tanpa database: `python3 ringkasan-sales.py --contoh` (data karangan, sekaligus uji hitungannya).
Ulang tanggal lain: `python3 ringkasan-sales.py 2026-12-31`.
"""
import csv
import io
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone

WITA = timezone(timedelta(hours=8))
MAKS_NAMA = 15
ACUAN_MINGGU_GENAP = date(2026, 10, 12)  # constants.ts; minggu ini = genap = m2
HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]
BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]
# Salinan NO_ORDER_REASONS dan ALASAN_TIDAK_TERTAGIH (lib/form-kontrol/constants.ts). Kode baru yang belum disalin tampil sebagai kodenya.
ALASAN = {
    "R01": "Stok masih cukup", "R02": "SKU belum lengkap", "R03": "Produk belum terpajang", "R04": "Produk sulit ditemukan konsumen",
    "R05": "PIC belum mengenal produk", "R06": "PIC belum percaya", "R07": "Toko masih punya tagihan OD", "R08": "Salesmanship belum kuat",
    "R09": "Negosiasi belum berhasil", "R10": "Kunjungan kurang rutin", "R11": "Toko kurang diperhatikan", "R12": "SKU terbatas",
    "R13": "Prioritas toko rendah", "R14": "Lainnya", "R15": "Toko tutup", "": "Belum ditulis",
    "BELUM_ADA_UANG": "Toko belum ada uang", "PEMBAYAR_TIDAK_ADA": "Pemilik / yang membayar tidak ada",
    "JANJI_BAYAR": "Janji bayar di kunjungan berikut", "NOTA_TIDAK_DIBAWA": "Nota / tanda terima tidak dibawa",
    "KOMPLAIN_NOTA": "Toko komplain / selisih nota", "TOKO_TUTUP": "Toko tutup", "LAINNYA": "Lainnya",
}
# Satu bacaan ao_control_daily lewat indeks tanggal, dikelompokkan di Postgres: yang keluar satu baris per sales dan per alasan, bukan per toko.
# ponytail: libur nasional hanya dari kalender_kerja + Minggu; daftar di kode web berhenti di 2026. Libur yang belum diisi = pesan "0 sales check-in".
SQL = """
with v as (
  select a.sales_code as kode, bool_or(l.id is not null) as luar, bool_or(a.status in ('ordered', 'active')) as pesan,
         bool_or(a.status = 'not_order' and a.tujuan is null) as tidak, min(a.no_order_reason_code) filter (where a.status = 'not_order') as alasan,
         coalesce(bool_or(a.tagih_status = 'tertagih'), false) as tertagih, coalesce(sum(a.tagih_nominal), 0) as nominal,
         min(a.tagih_alasan) filter (where a.tagih_status = 'tidak_tertagih') as tagih,
         bool_and(a.checkout_at is not null) as selesai, max(a.checkout_at) - min(a.checkin_at) < interval '5 minutes' as singkat
  from ao_control_daily a
  left join kunjungan_luar_rute l on l.sales_code = a.sales_code and l.cust_code = a.cust_code and l.principle = a.principle
    and l.tanggal = a.date and l.dibatalkan_pada is null
  where a.date = '{t}' and a.checkin_at is not null
  group by a.sales_code, a.cust_code
),
k as (
  select kode, count(*) as n, count(*) filter (where not luar) as rute, count(*) filter (where pesan) as pesan,
         count(*) filter (where tidak and not pesan) as tidak, count(*) filter (where tertagih) as tertagih,
         count(*) filter (where not tertagih and tagih is not null) as gagal, sum(nominal) as nominal,
         count(*) filter (where selesai) as selesai, count(*) filter (where selesai and singkat) as singkat
  from v group by kode
),
r as (
  select sales_code as kode, sum(terjadwal) as terjadwal from rencana_kunjungan_hari where not {kini} and tanggal = '{t}'::date group by 1
  union all
  select sales_code, count(*) from jks_master
  where {kini} and is_active and '{hari}' = any(string_to_array(regexp_replace(upper(coalesce(hari_kunjungan, '')), '[^A-Z,]', '', 'g'), ','))
    and lower(trim(minggu_pattern)) in ({pola}) group by 1
),
p as (
  select s.sales_code as kode, s.sales_name as nama, coalesce(nullif(trim(s.spv_name), ''), 'Tanpa SPV') as spv,
         coalesce((select c.kerja from kalender_kerja c where c.tanggal = '{t}'::date and (c.principle = '' or upper(trim(c.principle)) = upper(trim(s.principle)))
                   order by c.principle <> '' desc, c.id desc limit 1), extract(isodow from '{t}'::date) < 7) as kerja
  from sales_profile s
)
select 'sales' as jenis, kode, coalesce(p.nama, kode) as nama, coalesce(p.spv, 'Tanpa SPV') as spv, case when p.kerja then coalesce(r.terjadwal, 0) else 0 end as terjadwal, coalesce(k.n, 0) as n,
       coalesce(k.rute, 0) as rute, coalesce(k.pesan, 0) as pesan, coalesce(k.tidak, 0) as tidak, coalesce(k.tertagih, 0) as tertagih,
       coalesce(k.gagal, 0) as gagal, coalesce(k.nominal, 0) as nominal, coalesce(k.selesai, 0) as selesai, coalesce(k.singkat, 0) as singkat
from p full join k using (kode) left join r using (kode)
where coalesce(k.n, 0) > 0 or (p.kerja and coalesce(r.terjadwal, 0) > 0)
union all
select 'order', coalesce(alasan, ''), '', '', 0, count(*), 0, 0, 0, 0, 0, 0, 0, 0 from v where tidak and not pesan group by 2
union all
select 'tagih', tagih, '', '', 0, count(*), 0, 0, 0, 0, 0, 0, 0, 0 from v where not tertagih and tagih is not null group by 2
union all
select 'diganti', '', '', '', 0, (count(*) filter (where to_char(updated_at, 'YYYY-MM-DD') = '{t}') > count(*) * 0.2)::int, 0, 0, 0, 0, 0, 0, 0, 0
from jks_master where is_active
union all
select 'tercatat', '', '', '', 0, ({kini} or exists (select 1 from rencana_kunjungan_hari where tanggal = '{t}'::date))::int, 0, 0, 0, 0, 0, 0, 0, 0
union all
select 'libur', '', '', '', 0, (not coalesce((select kerja from kalender_kerja where tanggal = '{t}'::date and principle = '' order by id desc limit 1),
       extract(isodow from '{t}'::date) < 7))::int, 0, 0, 0, 0, 0, 0, 0, 0
"""
ANGKA = ("terjadwal", "n", "rute", "pesan", "tidak", "tertagih", "gagal", "nominal", "selesai", "singkat")


def pola(tanggal):
    """Pola minggu JKS yang berlaku: semua minggu, ganjil/genap, minggu siklus m1-m4, dan pola tiga minggu yang memuatnya."""
    minggu = (tanggal - ACUAN_MINGGU_GENAP).days // 7
    siklus = str((minggu + 1) % 4 + 1)
    return ["all", "ganjil" if minggu % 2 else "genap", "m" + siklus] + [p for p in ("m123", "m124", "m134", "m234") if siklus in p]


def baca(tanggal, kini):
    """kini = jadwal dari JKS sekarang (hari ini); selain itu dari catatan malamnya."""
    sql = SQL.format(t=tanggal.isoformat(), kini=str(kini).lower(), hari=HARI[tanggal.weekday()].upper(), pola=", ".join(f"'{p}'" for p in pola(tanggal)))
    run = subprocess.run(["sudo", "-n", "/usr/local/sbin/accapi-sql", "-"], input=sql, capture_output=True, text=True, timeout=120)
    if run.returncode != 0:
        return None, (run.stdout + run.stderr).strip()[:300]
    return list(csv.DictReader(io.StringIO(run.stdout))), None


def angka(n):
    return f"{round(n):,}".replace(",", ".")


def persen(a, b):
    return f"{int(a * 100 / b + 0.5)}%" if b else "0%"


def susun(baris, tanggal, jam=""):
    """Baris SQL menjadi teks pesan; None = hari libur tanpa kunjungan, tidak ada yang dikirim. `jam` = jam baca bila harinya belum selesai."""
    baris = [{**b, **{a: float(b[a]) if a == "nominal" else int(b[a]) for a in ANGKA}} for b in baris]
    sales = [b for b in baris if b["jenis"] == "sales"]
    info = {b["jenis"]: b["n"] for b in baris if b["jenis"] in ("diganti", "tercatat", "libur")}
    n = {a: sum(s[a] for s in sales) for a in ANGKA}
    if info.get("libur") and not n["n"]:
        return None
    hadir, absen = [s for s in sales if s["n"]], [s for s in sales if not s["n"]]
    sah = info.get("tercatat", 0) > 0 and not info.get("diganti")
    teks = [f"KERJA SALES {HARI[tanggal.weekday()]}, {tanggal.day} {BULAN[tanggal.month - 1]} {tanggal.year}" + (f", sampai {jam}" if jam else ""), ""]
    teks.append(f"Check-in: {len(hadir)} dari {len(sales)} sales" if info.get("tercatat") else f"Check-in: {len(hadir)} sales")
    jadwal = f", {angka(n['rute'])} dari {angka(n['terjadwal'])} toko di jadwal ({persen(n['rute'], n['terjadwal'])})" if sah and n["terjadwal"] else ""
    teks.append(f"Kunjungan: {angka(n['n'])} toko{jadwal}")
    sisa = n["n"] - n["pesan"] - n["tidak"]
    teks.append(f"Order: {angka(n['pesan'])} toko ({persen(n['pesan'], n['n'])}), tidak order {angka(n['tidak'])}"
                + (f", belum ada hasil atau cek outlet {angka(sisa)}" if sisa > 0 else ""))
    teks.append(f"Tertagih: Rp {angka(n['nominal'])} dari {angka(n['tertagih'])} toko, belum tertagih {angka(n['gagal'])} toko")
    if n["singkat"]:
        teks.append(f"Di bawah 5 menit: {angka(n['singkat'])} dari {angka(n['selesai'])} kunjungan selesai ({persen(n['singkat'], n['selesai'])})")
    for jenis, judul in (("order", "Alasan tidak order terbanyak"), ("tagih", "Alasan belum tertagih terbanyak")):
        sebab = sorted((b for b in baris if b["jenis"] == jenis), key=lambda b: (-b["n"], b["kode"]))[:3]
        if sebab:
            teks += ["", judul + ":"] + [f"- {ALASAN.get(b['kode'], b['kode'])}: {angka(b['n'])}" for b in sebab]
    tim = {}
    for s in sales:
        tim.setdefault(s["spv"], []).append(s)
    teks += ["", "Per tim SPV:"]
    for spv, isi in sorted(tim.items()):
        t = {a: sum(s[a] for s in isi) for a in ANGKA}
        teks.append(f"- {spv}: {sum(1 for s in isi if s['n'])}/{len(isi)} sales, {angka(t['n'])} toko, order {angka(t['pesan'])} "
                    f"({persen(t['pesan'], t['n'])}), tertagih Rp {angka(t['nominal'])}")
    if absen:
        teks += ["", f"{'Belum' if jam else 'Tidak'} check-in ({len(absen)}), bisa jadi cuti atau belum memakai web:"]
        for s in sorted(absen, key=lambda s: (s["spv"], s["nama"]))[:MAKS_NAMA]:
            teks.append(f"- {s['nama']} ({s['spv']})" + (f", {angka(s['terjadwal'])} toko di jadwal" if sah else ""))
        if len(absen) > MAKS_NAMA:
            teks.append(f"- dan {len(absen) - MAKS_NAMA} lagi")
    if not info.get("tercatat"):
        teks += ["", "Catatan: jadwal hari itu tidak tercatat, jadi persentase dan daftar yang tidak check-in tidak ada."]
    elif not sah:
        teks += ["", "Catatan: jadwal diganti pada hari itu, jadi persentase jadwalnya tidak dihitung."]
    return "\n".join(teks + ["", "Rincian: web-super.online/supervisor-review"])


def contoh():
    def b(jenis, kode="", nama="", spv="", **x):
        return {"jenis": jenis, "kode": kode, "nama": nama, "spv": spv, **{a: str(x.get(a, 0)) for a in ANGKA}}
    sales = [
        b("sales", "S-1", "SALES A", "SPV A", terjadwal=25, n=22, rute=20, pesan=9, tidak=12, tertagih=5, gagal=4, nominal=4250000, selesai=22, singkat=3),
        b("sales", "S-2", "SALES B", "SPV A", terjadwal=24, n=18, rute=18, pesan=5, tidak=13, tertagih=2, gagal=6, nominal=1300000, selesai=17, singkat=6),
        b("sales", "S-3", "SALES C", "SPV B", terjadwal=30, n=26, rute=25, pesan=12, tidak=14, tertagih=7, gagal=3, nominal=6875000, selesai=26, singkat=2),
        b("sales", "S-4", "SALES D", "SPV B", terjadwal=28),
    ]
    sebab = [b("order", "R01", n=24), b("order", "R07", n=9), b("order", "R15", n=6), b("tagih", "BELUM_ADA_UANG", n=8), b("tagih", "JANJI_BAYAR", n=5)]
    hari, catat = date(2027, 1, 4), b("tercatat", n=4)
    teks = susun(sales + sebab + [catat], hari)
    for x in ("Senin, 4 Jan 2027", "Check-in: 3 dari 4 sales", "Kunjungan: 66 toko, 63 dari 107 toko di jadwal (59%)", "Order: 26 toko (39%), tidak order 39, belum ada hasil atau cek outlet 1",
              "Tertagih: Rp 12.425.000 dari 14 toko, belum tertagih 13 toko", "Di bawah 5 menit: 11 dari 65 kunjungan selesai (17%)",
              "- SPV A: 2/2 sales, 40 toko, order 14 (35%), tertagih Rp 5.550.000", "- SALES D (SPV B), 28 toko di jadwal"):
        assert x in teks, x
    ganti = susun(sales + [catat, b("diganti", n=1)], hari)
    assert "di jadwal (" not in ganti and "jadwal diganti" in ganti
    assert "tidak tercatat" in susun(sales[:3], hari)
    assert susun([catat, b("libur", n=1)], hari) is None and susun(sales + [b("libur", n=1)], hari)
    # Nilai yang sama dengan uji polaBerlaku di lib/form-kontrol/jks-item-super.test.ts.
    assert pola(date(2026, 11, 16)) == ["all", "ganjil", "m3", "m123", "m134", "m234"]
    assert pola(date(2026, 11, 9)) == ["all", "genap", "m2", "m123", "m124", "m234"]
    print(susun(sales + sebab + [catat], hari, "18.00"))


def main():
    if sys.argv[1:] == ["--contoh"]:
        return contoh()
    sekarang = datetime.now(WITA)
    tanggal = date.fromisoformat(sys.argv[1]) if sys.argv[1:] else sekarang.date()
    kini = tanggal == sekarang.date()
    baris, galat = baca(tanggal, kini)
    teks = susun(baris, tanggal, sekarang.strftime("%H.%M") if kini else "") if galat is None else "Ringkasan kerja sales gagal membaca database: " + galat
    if teks:
        print(teks)


if __name__ == "__main__":
    main()
