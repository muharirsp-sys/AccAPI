"""Tujuan: Kontrak promo terbit dan kalkulator deterministik untuk order.
Caller: Summary library, simulator, integrasi order berikutnya.
Dependensi: Pydantic, Decimal stdlib. Main Functions: Program, validate_programs, outlet_allows, calculate, dukungan_principal, compile_programs, suggestions.
Side Effects: Tidak ada I/O; uang dibulatkan dua desimal, tidak memakai float untuk aritmetika.
"""
import re
from datetime import date
from fractions import Fraction
from functools import lru_cache
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, ROUND_UP
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def number(value):
    try:
        result = Decimal(str(value))
    except Exception:
        raise ValueError("Angka tidak terbaca") from None
    if not result.is_finite() or result < 0 or result > Decimal("1000000000000"):
        raise ValueError("Angka tidak boleh minus dan paling besar satu triliun")
    return result


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


# Kelas keikutsertaan outlet menurut principal (Kino: "PESERTA LOYALTY", "EXCLUDE LOYALTY /
# HYBRID / CONTRACTUAL & MSG"). Sengaja daftar tertutup: satu salah ketik pada mode "except"
# berarti potongan jatuh ke outlet yang justru harus dikecualikan. Principal menambah kelas
# baru -> tambahkan di sini, jangan longgarkan validasinya.
OUTLET_CLASSES = ("LOYALTY", "HYBRID", "CONTRACTUAL", "MSG")


def outlet_allows(program, outlet_classes, known_classes):
    """Gerbang kelayakan outlet. Tidak tahu = tidak berlaku.

    `known_classes` adalah kelas yang daftar outletnya SUDAH dimuat. Kelas yang daftarnya
    belum ada membuat program ditahan, bukan berlaku untuk semua: potongan yang kurang bisa
    dibayar susulan, potongan yang terlanjur masuk faktur outlet yang salah tidak bisa ditarik.
    """
    if program.outlet_mode == "all":
        return True, ""
    missing = [c for c in program.outlet_classes if c not in set(known_classes)]
    if missing:
        return False, "daftar outlet " + ", ".join(missing) + " belum dimuat"
    listed = set(program.outlet_classes) & set(outlet_classes)
    if program.outlet_mode == "only":
        return bool(listed), "" if listed else "outlet bukan peserta " + ", ".join(program.outlet_classes)
    return not listed, "outlet termasuk " + ", ".join(sorted(listed)) + ", yang dikecualikan" if listed else ""


class Tier(StrictModel):
    minimum: str
    percentages: list[str] = Field(default_factory=list, max_length=10)
    rupiah: str = "0"
    rupiah_mode: Literal["once", "per_unit"] = "once"
    bonus_code: str = ""
    bonus_quantity: str = "0"
    bonus_unit: str = "PCS"
    bonus_scope: Literal["code", "purchased"] = "code"
    repeat: bool = False
    # Langkah pengulangan bila BEDA dari minimum: Medicare 85 ml "pengambilan >= 40 DUS, 5 DUS gratis 1 DUS" = minimum 40,
    # kelipatan 5 -> 40 DUS dapat 8, 45 DUS dapat 9. "0" = kelipatan minimum (bentuk lama).
    kelipatan: str = "0"
    # Penanggung tiap persen, sejajar `percentages`: "P" principal, "D" tambahan tanggungan distributor (Amago "8+3+1.5D",
    # owner 1 Nov 2026). Kosong = semuanya principal (bentuk lama).
    beban: list[Literal["P", "D"]] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def valid(self):
        if number(self.minimum) <= 0:
            raise ValueError("Minimum pembelian harus lebih dari nol")
        if self.beban and len(self.beban) != len(self.percentages):
            raise ValueError("Tiap diskon persen harus punya penanggungnya sendiri")
        if number(self.kelipatan) and not self.repeat:
            raise ValueError("Kelipatan hanya bisa diisi bila programnya berlaku kelipatan")
        for value in self.percentages:
            if number(value) <= 0 or number(value) > 100:
                raise ValueError("Diskon persen harus lebih dari 0 dan paling tinggi 100")
        amount, bonus = number(self.rupiah), number(self.bonus_quantity)
        if not self.percentages and not amount and not bonus:
            raise ValueError("Ada tingkat yang belum punya manfaat: isi diskon, potongan, atau bonus")
        if self.bonus_scope == "purchased":
            if not bonus or self.bonus_code:
                raise ValueError("Bonus dari barang yang dibeli harus punya jumlah, tanpa menyebut satu kode barang")
        elif bool(self.bonus_code) != bool(bonus):
            raise ValueError("Isi kode barang bonus dan jumlahnya sekaligus")
        if bonus and (bonus != bonus.to_integral_value() or not self.bonus_unit.strip()):
            raise ValueError("Jumlah bonus harus bulat dan satuannya wajib diisi")
        if self.repeat and self.percentages:
            raise ValueError("Diskon persen tidak bisa berlaku kelipatan. Pisahkan jadi program sendiri")
        if self.repeat and self.rupiah_mode == "per_unit":
            raise ValueError("Potongan per satuan tidak bisa ditambah kelipatan lagi")
        return self


class Program(StrictModel):
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=160)
    # ASAL program ini, dibawa PER PROGRAM dan bukan per publikasi.
    #
    # Sampai 2026-09-16 nomor surat dan kelompok hanya ada di tingkat publikasi, diambil dari
    # BARIS PERTAMA. Bentuk itu sah selama satu publikasi = satu surat. Sejak satu Summary
    # menumpuk banyak surat per principal + bulan, ia tidak sah lagi: seluruh aturan surat
    # kedua tersimpan atas nama surat pertama, surat keduanya hilang dari `promo_rule`, dan
    # memuat ulang surat pertama kelak akan MENCABUT aturan surat kedua.
    #
    # Kosong pada publikasi yang sudah beku sebelum tanggal itu; pembacanya mundur ke nilai
    # tingkat publikasi supaya yang lama tetap terbaca sama.
    surat_program: str = Field(default="", max_length=80)
    kelompok: str = Field(default="", max_length=160)
    # Principal surat ini (kolom `principle` baris Summary); menentukan letak diskon di faktur (`rantai_posisi`).
    principal: str = Field(default="", max_length=160)
    start: date
    end: date
    codes: list[str] = Field(min_length=1, max_length=2000)
    channel: str = Field(min_length=1, max_length=80, description="ALL means all channels, otherwise exact channel code")
    outlet_mode: Literal["all", "only", "except"] = "all"
    outlet_classes: list[str] = Field(default_factory=list, max_length=8)
    unit: str = Field(min_length=1, max_length=30)
    mix: bool = False
    threshold: Literal["quantity", "value"] = "quantity"
    value_scope: Literal["eligible", "order"] = "eligible"
    basis: Literal["gross", "net"] = "gross"
    stacking: bool = False
    # Hanya PO PERTAMA per outlet per barang yang berhak (lihat FIRST_PO_MARKS). Publikasi lama
    # tidak membawanya = False, perilakunya tidak berubah.
    first_po: bool = False
    # Diskon SELL-IN yang sudah diterima saat membeli dari principal (MSM, owner 1 Nov 2026): potongan ke outlet dibatasi
    # qty barang yang dibeli dengan diskon surat itu (tabel `promo_kuota` per surat + kode, lihat KUOTA_MARKS). Kode tanpa
    # kuota = 0 = tidak berlaku: gagal tertutup, potongan yang terlanjur di faktur tidak bisa ditarik.
    kuota: bool = False
    priority: int = Field(ge=0, le=10000)
    tiers: list[Tier] = Field(min_length=1, max_length=30)
    source_page: int = Field(ge=1, le=1000)
    source_quote: str = Field(min_length=1, max_length=4000)

    @field_validator("codes")
    @classmethod
    def unique_codes(cls, value):
        if any(not v.strip() for v in value) or len(value) != len(set(value)):
            raise ValueError("Ada kode barang yang kosong atau tertulis dua kali")
        return value

    @model_validator(mode="after")
    def valid(self):
        if self.end < self.start:
            raise ValueError("Tanggal selesai lebih awal dari tanggal mulai")
        minima = [number(t.minimum) for t in self.tiers]
        if minima != sorted(set(minima)):
            raise ValueError("Minimum tiap tingkat harus berbeda dan urut dari yang terkecil")
        if self.threshold == "quantity" and self.value_scope == "order":
            raise ValueError("Batas jumlah barang hanya bisa menghitung barang program ini")
        if self.kuota and not self.surat_program.strip():
            raise ValueError("Program berkuota harus punya nomor surat")
        if self.outlet_mode == "all" and self.outlet_classes:
            raise ValueError("Kelas outlet hanya diisi bila programnya khusus untuk, atau mengecualikan, outlet tertentu")
        if self.outlet_mode != "all":
            if not self.outlet_classes or len(self.outlet_classes) != len(set(self.outlet_classes)):
                raise ValueError("Isi kelas outlet, masing-masing cukup sekali")
            # Nomor surat sendiri = nama daftar outlet yang dilampirkan surat itu, bukan kelas.
            # Lihat alasan lengkapnya di `outlet_rule_of`.
            unknown = [c for c in self.outlet_classes
                       if c not in OUTLET_CLASSES and c != self.surat_program.strip().upper()]
            if unknown:
                raise ValueError("Kelas outlet tidak dikenali: " + ", ".join(unknown) + ". Pilihannya: " + ", ".join(OUTLET_CLASSES))
        return self


def validate_programs(raw, master_codes, page_count):
    if not isinstance(raw, list) or not 1 <= len(raw) <= 100:
        raise ValueError("Isi 1–100 program sebelum diterbitkan")
    programs = [Program.model_validate(p) for p in raw]
    if len({p.id for p in programs}) != len(programs) or len({p.priority for p in programs}) != len(programs):
        raise ValueError("Ada dua program dengan kode atau urutan yang sama")
    for p in programs:
        if p.source_page > page_count:
            raise ValueError("Halaman surat yang dirujuk tidak ada")
        if not set(p.codes).issubset(master_codes) or any(t.bonus_code and t.bonus_code not in master_codes for t in p.tiers):
            raise ValueError("Ada kode barang atau barang bonus yang tidak ada di master barang draf ini")
    return programs


def satuan(unit):
    """Karton: surat menulis CTN, faktur Accurate menulis KRT -- satu satuan, dua nama."""
    unit = str(unit or "").strip().upper()
    return "KRT" if unit == "CTN" else unit


# Program tanpa minimum ("Setiap Pengambilan"): beli berapa pun, satuan apa pun, sudah berlaku.
# Dulu terkunci ke 1 PCS, jadi faktur ber-KRT tidak pernah dipotong (URC, MSM, Puratos Okt 2026).
SEMUA_SATUAN = "SEMUA"


def satuan_cocok(line_unit, program_unit):
    return program_unit == SEMUA_SATUAN or satuan(line_unit) == satuan(program_unit)


class RasioKosong(ValueError):
    """Baris bersatuan lain dari program, tetapi isi satuannya tidak ada di master: order DITAHAN (owner 16 Okt 2026)."""


def rasio_baris(line):
    """`rasio` baris dari master barang Accurate: {satuan: isi dalam satuan dasar}, mis. {"PCS": 1, "KRT": 120}.

    None = pemanggil tanpa data satuan (simulasi Summary): hanya baris bersatuan sama yang dihitung, seperti dulu.
    """
    mentah = line.get("rasio")
    if not isinstance(mentah, dict):
        return None
    hasil = {}
    for unit, nilai in list(mentah.items())[:10]:
        try:
            angka = Decimal(str(nilai))
        except (InvalidOperation, ValueError):
            continue
        if angka.is_finite() and angka > 0:
            hasil[satuan(unit)] = angka
    return hasil


def desimal(nilai):
    """Fraction/Decimal -> Decimal (untuk rupiah dan teks), hanya di ujung hitungan."""
    return Decimal(nilai.numerator) / Decimal(nilai.denominator) if isinstance(nilai, Fraction) else nilai


def angka_teks(nilai, naik=False):
    """Jumlah hasil konversi bisa pecahan (100 PCS = 0,83 KRT): dua desimal, tanpa nol di belakang.
    `naik` untuk kekurangan: kurang 1 PCS dari karton isi 240 tertulis 0,01, bukan "Tambah 0"."""
    return format(desimal(nilai).quantize(Decimal("0.01"), rounding=ROUND_UP if naik else ROUND_HALF_UP).normalize(), "f")


def kelompok_baris(program, eligible):
    """Mix/nilai = sekeranjang; per barang = per KODE, bukan per baris -- 4 KRT + 120 PCS barang A = 5 KRT barang A."""
    if program.mix or program.threshold == "value":
        return [eligible]
    per_kode = {}
    for line in eligible:
        per_kode.setdefault(line["code"], []).append(line)
    return list(per_kode.values())


def jumlah_dalam(line, program_unit):
    """Jumlah baris dalam satuan program: 120 PCS = 1 KRT bila isi karton 120. None = tidak bisa dikonversi.

    Pecahan EKSAK (Fraction): 3 x 40 PCS isi 120 harus tepat 1 KRT, bukan 0,999... yang jatuh di bawah ambang.
    """
    if satuan_cocok(line["unit"], program_unit):
        return Fraction(line["quantity"])
    rasio = line["rasio"] or {}
    asal, tujuan = rasio.get(satuan(line["unit"])), rasio.get(satuan(program_unit))
    return Fraction(line["quantity"]) * Fraction(asal) / Fraction(tujuan) if asal and tujuan else None


# Owner 1 Nov 2026: diskon sell-in DI DEPAN (kolom 1..); diskon surat yang bukan sell-in dan tambahan tanggungan distributor
# DI BELAKANG, rata kanan ke kolom 5, dalam URUTAN SURAT (Amago "TPR 8 + add 3 & 1.5 distributor" -> 0+0+8+3+1.5: klaim
# principal dihitung dari bruto, tanggungan distributor terakhir). Siapa menanggung dibawa aturannya (Rekap menggolongkan
# menurut beban aturan), bukan nomor kolom — kecuali principal ini, yang letak dan kolomnya tetap seperti dulu.
POSISI_LAMA = ("KINO", "DAHLIA", "FORISA")


def jenis_posisi(program, tier, i):
    """Letak persen ke-i tier ini: asli (bentuk lama), depan (sell-in), dist / prin (belakang)."""
    nama = program.principal.strip().upper()
    if not nama or any(x in nama for x in POSISI_LAMA):
        return "asli"
    if program.kuota:
        return "depan"
    return "dist" if tier.beban and tier.beban[i] == "D" else "prin"


def rantai_posisi(slot, ada_rupiah=False):
    """[(persen, jenis)] satu baris -> rantai `itemDiscPercent` berposisi, nol sebagai pengisi kolom kosong.

    Sell-in mengisi dari kolom 1; sisanya (urutan surat/program) rata kanan berakhir di kolom 5: sell-in 3% -> ["3"];
    Amago 8+3+1.5D -> ["0","0","8","3","1.5"]; keduanya -> ["3","0","8","3","1.5"]. Nol diterima Accurate
    (INV/2606/SZ01003 "0.5380+0+2.5") dan netto tidak berubah (perkalian). Urutan LAMA bila ada program bentuk lama, bila
    lebih dari 5 komponen, atau bila baris juga membawa potongan rupiah: `buildInvoicePayload` melipat rupiahnya jadi persen
    di UJUNG rantai, dan rantai berpengisi sudah 5 kolom (kolom 6 = tak bertuan di Rekap).
    """
    lama = [persen for persen, _ in slot]
    if not slot or ada_rupiah or any(jenis == "asli" for _, jenis in slot):
        return lama
    depan = [p for p, j in slot if j == "depan"]
    belakang = [p for p, j in slot if j != "depan"]
    if not belakang:
        return depan
    if len(depan) + len(belakang) > 5:
        return lama
    return depan + ["0"] * (5 - len(depan) - len(belakang)) + belakang


def teks_kuota(nilai):
    """Pemakaian kuota sebagai teks: bulat apa adanya, pecahan 6 desimal DIBULATKAN NAIK (pemakaian tidak pernah tercatat kurang)."""
    return format(desimal(Fraction(nilai)).quantize(Decimal("0.000001"), rounding=ROUND_UP).normalize(), "f")


def calculate(programs, raw_lines, order_date, channel, outlet_classes=(), known_classes=(), kuota=None):
    """Highest qualifying tier per program; explicit priority and all-party stacking.
    Quantity thresholds count every line in the program's unit: CTN = KRT (see `satuan`), and other units
    convert through the line's `rasio` (owner 16 Okt 2026: 4 KRT + 20 PCS + 100 PCS isi 120 = 5 KRT, all lines
    get the tier). A line that needs a missing ratio holds the order (`RasioKosong`). Value = before tax.
    Each percentage compounds on remaining eligible value; rupiah follows percentages.

    `kuota` = {(SURAT, kode): (sisa, satuan)} untuk program `kuota=True` (owner 1 Nov 2026): strata dihitung dari SELURUH qty order
    outlet (syarat surat berlaku ke outlet), tetapi diskon hanya untuk baris yang tertampung sisa — baris yang melebihi sisa TIDAK
    mendapat diskon; bonus yang melebihi sisa (sesudah diskon tier yang sama memakai bagiannya) tidak diberikan. Yang terpakai
    dicatat di `kuota` hasil, dalam satuan kuotanya, supaya order berikutnya menghitung sisa dari order yang sudah dibekukan.
    `kuota=None` = tanpa pemeriksaan (simulasi Summary memperlihatkan isi surat); hitungan order selalu mengirim dict.
    """
    cek_kuota = kuota is not None
    sisa = {key: Fraction(nilai) for key, (nilai, _) in (kuota or {}).items()}
    satuan_kuota = {key: unit for key, (_, unit) in (kuota or {}).items()}
    terpakai = {}

    def butuh_kuota(key, line):
        """Qty `line` dalam satuan kuota `key`; None = belum ada kuota atau satuannya tak bisa dikonversi."""
        return jumlah_dalam(line, satuan_kuota[key]) if key in sisa else None

    def tolak(program, code, butuh):
        alasan = (f"kuota beli {code} belum diisi" if (program.surat_program.strip().upper(), code) not in sisa
                  else f"kuota beli {code} tidak bisa dihitung dari satuan di order ini" if butuh is None
                  else f"kuota beli {code} tidak cukup untuk {teks_kuota(butuh)} {satuan_kuota[(program.surat_program.strip().upper(), code)]}")
        blocked.append(dict(program_id=program.id, program_name=program.name, code=code, reason=alasan))

    when = date.fromisoformat(order_date)
    if not isinstance(raw_lines, list) or not 1 <= len(raw_lines) <= 500:
        raise ValueError("Order harus berisi 1 sampai 500 baris")
    lines = []
    seen = set()
    money = lambda value: value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    for line in raw_lines:
        code, unit = str(line["code"]), str(line["unit"])
        if (code, unit) in seen:
            raise ValueError("Gabungkan baris dengan kode dan satuan yang sama")
        seen.add((code, unit))
        qty, price = number(line["quantity"]), number(line["price"])
        if qty <= 0:
            raise ValueError("Jumlah barang harus lebih dari nol")
        gross = money(qty * price)
        lines.append(dict(code=code, unit=unit, quantity=qty, price=price, gross=gross, net=gross, applied=[],
                          percents=[], slot=[], cash=Decimal(0), rasio=rasio_baris(line)))
    applications, bonuses, blocked = [], [], []
    for program in sorted(programs, key=lambda p: (p.priority, p.id)):
        if not program.start <= when <= program.end or program.channel not in ("ALL", channel):
            continue
        # Batas nilai adalah soal uang, bukan satuan: program "minimal transaksi Rp X" harus
        # menghitung semua satuan barangnya, kalau tidak satu order BTL+PCS terpecah dua.
        jumlah, tanpa_rasio = {}, []
        for line in lines:
            if line["code"] not in program.codes or (line["applied"] and not (program.stacking and all(line["applied"]))):
                continue
            banyak = Fraction(line["quantity"]) if program.threshold == "value" else jumlah_dalam(line, program.unit)
            if banyak is not None:
                jumlah[id(line)] = banyak
            elif line["rasio"] is not None:
                tanpa_rasio.append(line)
        eligible = [line for line in lines if id(line) in jumlah]
        if not eligible and not tanpa_rasio:
            continue
        # Kelayakan outlet diperiksa setelah barangnya cocok supaya yang dilaporkan hanya
        # program yang benar-benar hampir berlaku, bukan seluruh isi pustaka aturan.
        allowed, reason = outlet_allows(program, outlet_classes, known_classes)
        if not allowed:
            blocked.append(dict(program_id=program.id, program_name=program.name, reason=reason))
            continue
        if tanpa_rasio:
            contoh = tanpa_rasio[0]
            raise RasioKosong(f"Isi satuan {contoh['unit']} ke {program.unit} untuk barang {contoh['code']} belum ada di master Accurate, "
                              f"padahal program {program.name} menghitung batasnya dalam {program.unit}. Lengkapi satuan barang itu di "
                              "Accurate, sinkronkan, lalu hitung ulang order.")
        surat = program.surat_program.strip().upper()
        # Program berkuota yang memotong BARIS: baris yang tak tertampung sisa kuota tetap dihitung strata, tetapi tanpa diskon.
        # Dua baris kode sama (KRT + PCS) memakai sisa yang sama.
        muat = None
        if cek_kuota and program.kuota and any(t.percentages or number(t.rupiah) for t in program.tiers):
            muat, pakai = set(), {}
            for line in eligible:
                key = (surat, line["code"])
                butuh = butuh_kuota(key, line)
                if butuh is None or butuh > sisa[key] - pakai.get(key, 0):
                    tolak(program, line["code"], butuh)
                    continue
                pakai[key] = pakai.get(key, 0) + butuh
                muat.add(id(line))
        # Batas nilai selalu dihitung sekeranjang. "Minimal transaksi Rp 1 juta" adalah syarat
        # belanja, bukan syarat per baris; menghitungnya per baris membuat order Rp 9 juta
        # jatuh ke tier Rp 1 juta berkali-kali.
        groups = kelompok_baris(program, eligible)
        for group in groups:
            if not group:
                continue
            metric = sum((jumlah[id(line)] for line in group), Fraction(0)) if program.threshold == "quantity" else Fraction(sum((line[program.basis] for line in (lines if program.value_scope == "order" else group)), Decimal(0)))
            tier = next((tier for tier in reversed(program.tiers) if metric >= Fraction(number(tier.minimum))), None)
            if tier is None:
                continue
            factor = int(metric // Fraction(number(tier.kelipatan) or number(tier.minimum))) if tier.repeat else 1
            potong = bool(tier.percentages or number(tier.rupiah))
            kena = [line for line in group if id(line) in muat] if muat is not None and potong else group
            if muat is not None and potong:
                # Diskon memakai kuota LEBIH DULU; bonus tier yang sama hanya dari sisa sesudahnya.
                for line in kena:
                    key = (surat, line["code"])
                    butuh = butuh_kuota(key, line)
                    sisa[key] -= butuh
                    terpakai[key] = terpakai.get(key, 0) + butuh
            bonus = None
            if tier.bonus_scope == "purchased":
                bonus = dict(program_id=program.id, code="", unit=satuan(tier.bonus_unit), quantity=str(number(tier.bonus_quantity) * factor),
                             eligible_codes=sorted({line["code"] for line in group}))
            elif tier.bonus_code:
                bonus = dict(program_id=program.id, code=tier.bonus_code, unit=satuan(tier.bonus_unit), quantity=str(number(tier.bonus_quantity) * factor))
            if bonus and program.kuota and cek_kuota:
                # Owner 1 Nov 2026: bonus program berkuota OTOMATIS masuk (sales cukup mengetik qty beli) sebagai baris barang
                # yang sama berdiskon 100% — butuh SKU pasti (satu-satunya yang dibeli) dan harganya; kuota = qty bonus.
                if not bonus["code"] and len(bonus["eligible_codes"]) == 1:
                    bonus["code"] = bonus["eligible_codes"][0]
                contoh = next((line for line in group if line["code"] == bonus["code"]), None)
                key = (surat, bonus["code"])
                butuh = (butuh_kuota(key, dict(quantity=number(bonus["quantity"]), unit=bonus["unit"], rasio=contoh["rasio"]))
                         if contoh else None)
                if butuh is None or butuh > sisa[key]:
                    tolak(program, bonus["code"] or ",".join(bonus["eligible_codes"]), butuh)
                    if not potong:
                        continue
                    bonus = None
                else:
                    sisa[key] -= butuh
                    terpakai[key] = terpakai.get(key, 0) + butuh
                    harga = contoh["price"] if satuan(contoh["unit"]) == bonus["unit"] else (
                        jumlah_dalam(dict(quantity=contoh["price"], unit=bonus["unit"], rasio=contoh["rasio"]), contoh["unit"]))
                    if harga is not None:
                        bonus["price"] = str(money(desimal(Fraction(harga))))
            if not kena and not bonus:
                continue
            before = sum((line["net"] for line in kena), Decimal(0))
            after = before
            for percentage in tier.percentages:
                after = money(after * (1 - number(percentage) / 100))
            units = desimal(sum((jumlah[id(line)] for line in kena), Fraction(0))) if tier.rupiah_mode == "per_unit" else Decimal(1)
            # Bagian persen dan bagian rupiah dicatat terpisah karena faktur Accurate harus
            # MENAMPILKAN keduanya: `itemDiscPercent` untuk rantai persennya, `itemCashDiscount`
            # untuk potongan rupiahnya. Totalnya tetap satu angka yang sama seperti sebelumnya.
            percent_total = before - after
            discount = min(before, money(percent_total + number(tier.rupiah) * factor * units))
            remaining, percent_left = discount, min(discount, percent_total)
            # Allocate cents deterministically; never exceed an individual line's net.
            for index, line in enumerate(kena):
                share = remaining if index == len(kena) - 1 else min(remaining, money(discount * line["net"] / before)) if before else Decimal(0)
                share = min(line["net"], share)
                percent_share = min(percent_left, share if index == len(kena) - 1 else
                                    (money(percent_total * share / discount) if discount else Decimal(0)))
                percent_left -= percent_share
                line["cash"] += share - percent_share
                line["net"] -= share
                remaining -= share
                line["applied"].append(program.stacking)
                line["percents"].extend(tier.percentages)
                line["slot"].extend((p, jenis_posisi(program, tier, i)) for i, p in enumerate(tier.percentages))
            for line in kena:
                extra = min(line["net"], remaining)
                line["net"] -= extra
                line["cash"] += extra
                remaining -= extra
            if bonus:
                bonuses.append(bonus)
            applications.append(dict(program_id=program.id, minimum=tier.minimum, discount=str(discount)))
    gross = sum((line["gross"] for line in lines), Decimal(0))
    net = sum((line["net"] for line in lines), Decimal(0))
    hasil = dict(gross=str(gross), discount=str(gross-net), net=str(net), bonuses=bonuses, applications=applications, blocked=blocked,
                 lines=[{**{k: str(v) if isinstance(v, Decimal) else v for k, v in line.items()
                             if k not in ("applied", "rasio", "price", "slot")}, "percents": rantai_posisi(line["slot"], line["cash"] > 0)} for line in lines])
    # Hanya bila ada: order tanpa program berkuota tetap berbentuk (dan bersidik) sama seperti sebelum kuota ada.
    if terpakai:
        hasil["kuota"] = [dict(surat_program=s, code=c, quantity=teks_kuota(q), unit=satuan_kuota[(s, c)])
                          for (s, c), q in sorted(terpakai.items())]
    return hasil


def _porsi_principal(calon, persen):
    """Bagian principal terkecil, 0 sampai 1, dari semua susunan program yang rantai persennya sama dengan yang tersimpan di satu baris. Yang tidak
    bisa digabung berdiri sendiri, seperti `calculate`. Tidak ada yang cocok = 0. Hasil antara diingat, supaya banyak program berpersen sama tetap cepat."""
    @lru_cache(None)
    def terkecil(i, sisa, gabungan):
        if not sisa:
            return Decimal(0)
        if i == len(calon):
            return None
        gabung, tahap = calon[i]
        pilihan, lanjut, nilai, milik = [terkecil(i + 1, sisa, gabungan)], list(sisa), Decimal(1), Decimal(0)
        if gabung or (not gabungan and len(tahap) == len(sisa)):
            for p, principal in tahap:
                if p not in lanjut:
                    break
                lanjut.remove(p)
                potong = nilai * p / 100
                nilai, milik = nilai - potong, milik + (potong if principal else 0)
            else:
                ekor = terkecil(i + 1, tuple(lanjut), True)
                if ekor is not None:
                    pilihan.append(milik + nilai * ekor)
        return min((x for x in pilihan if x is not None), default=None)
    sisa = Decimal(1)
    for p in persen:
        sisa *= 1 - p / 100
    return (terkecil(0, tuple(sorted(persen)), False) or 0) / (1 - sisa) if sisa < 1 else Decimal(0)


def dukungan_principal(rules, result):
    """Bagian potongan tiap baris yang ditanggung principal (owner Q301), untuk menilai untung order. {"KODE|SATUAN": rupiah}.

    `rules` = aturan yang dipakai order itu (pratinjau maupun yang sudah dibekukan), `result` = hasil `calculate`. Beban kosong = principal,
    sama dengan `jenis_posisi`; potongan rupiah (`cash`) = principal. Programnya dicari per baris, karena program yang memuat kode itu belum tentu
    memotongnya (tidak bisa digabung, belum sampai batas, kuota habis). Beberapa program berpersen sama = dipakai yang porsi principalnya paling
    kecil, dan rantai persen yang tidak bisa dijelaskan = tidak dianggap diganti, supaya untung tidak terlihat lebih besar dari sebenarnya. Tidak mengubah `result`, jadi sidik order tidak ikut berubah.
    """
    program, calon, hasil, sudah = {rule["id"]: rule for rule in rules}, [], {}, set()
    for pakai in result.get("applications") or []:
        aturan = program.get(pakai["program_id"]) or {}
        tier = next((t for t in aturan.get("tiers") or [] if t["minimum"] == pakai["minimum"]), None)
        beban = (tier or {}).get("beban") or []
        tahap = [(number(p), not beban or beban[i] == "P") for i, p in enumerate((tier or {}).get("percentages") or []) if number(p) > 0]
        # Program per barang tercatat sekali untuk tiap barangnya, tetapi memotong satu baris paling banyak sekali.
        if tahap and number(pakai["discount"]) > 0 and (pakai["program_id"], pakai["minimum"]) not in sudah:
            sudah.add((pakai["program_id"], pakai["minimum"]))
            calon.append((set(aturan.get("codes") or []), (bool(aturan.get("stacking")), tahap)))
    for line in result.get("lines") or []:
        rupiah = number(line.get("cash") or 0)
        porsi = _porsi_principal([c for kode, c in calon if line["code"] in kode], [number(p) for p in line.get("percents") or [] if number(p) > 0])
        nilai = rupiah + (number(line["gross"]) - number(line["net"]) - rupiah) * porsi
        nilai = nilai.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if nilai > 0:
            hasil[f"{line['code']}|{line['unit']}"] = str(nilai)
    return hasil


UNITS = {"PCS", "PC", "CTN", "DUS", "BOX", "PAK", "PACK", "RTG", "KRT", "LSN", "BAL", "SET", "KG", "GR", "LTR", "ML", "BTL", "SCH", "REN"}
# Kata satuan di surat yang padanannya pasti.
SATUAN_SURAT = {"KARTON": "KRT", "CARTON": "KRT", "CASE": "KRT", "CS": "KRT", "LUSIN": "LSN", "BOTOL": "BTL", "SACHET": "SCH", "RENCENG": "RTG",
                "PIECE": "PCS", "PIECES": "PCS", "BUAH": "PCS", "BIJI": "PCS"}
# Kata yang JELAS satuan tetapi tidak punya padanan pasti: barisnya ditahan supaya orang menulis satuannya.
# Daftar tertutup, karena kata lain sesudah angka bukan satuan ("Beli 4 Boleh Mix ...", "Beli 30 OVALE").
SATUAN_ASING = {"DOS", "KALENG", "KLG", "BUNGKUS", "BKS", "POUCH", "PCH", "JAR", "TUBE", "BLISTER", "BLR", "STRIP", "TIN", "CAN",
                "PAIL", "POLYBAG", "BUNDLE", "BUNDEL", "SLOP", "SAK", "KARUNG", "BAG", "ROLL", "LEMBAR", "GROSS", "KODI", "INNER",
                "OUTER", "DISPLAY", "TRAY", "GALON", "DRUM"}
DATE_TEXT = re.compile(r"\d{4}-\d{2}-\d{2}")
MIX_MARKS = ("mix", "campur")
# "MIX VARIANT" = campur varian DALAM GRAMASI YANG SAMA — keputusan pengguna 7 Okt 2026, berlaku
# SEMUA principal. 10 pcs 70ML + 20 pcs 900ML bukan 30 pcs; bonusnya pun "produk dengan harga yang
# sama". Lintas gramasi hanya bila ketentuannya menyebut (LINTAS_GRAMASI); ketentuan mix yang
# diam soal gramasi DITOLAK saat disusun supaya peninjau menuliskannya, bukan ditebak.
LINTAS_GRAMASI = re.compile(r"\b(?:beda|mix|campur|lintas|semua|all)\s+(?:gramasi|ukuran|size)\b"
                            r"|\b(?:gramasi|ukuran|size)\s+(?:berbeda|beda|campur|bebas)\b", re.I)
GRAMASI_SAMA = re.compile(r"\b(?:gramasi|ukuran|size)(?:\s+barang)?\s+(?:yang\s+)?sama\b", re.I)
STACK_MARKS = ("stack", "digabung", "digabungkan", "berlaku bersama")
# "Hanya PO pertama" (listing BP2609008707). Dibaca dari ketentuan/keterangan yang TERLIHAT dan bisa
# disunting peninjau: menghapus kalimatnya berarti mencabut syaratnya, tanpa kolom tersembunyi.
FIRST_PO_MARKS = ("po pertama", "first po")
# Diskon sell-in yang dibatasi qty pembelian (Program.kuota). Frasa khusus, bukan "budget": kata itu sudah muncul bebas di
# keterangan surat lain, dan menyalakan kuota tanpa baris kuota = memadamkan programnya.
KUOTA_MARKS = ("kuota beli",)


def clean_number(raw):
    """Angka surat: ribuan boleh titik/koma, desimal maksimal dua digit. Ambigu -> kosong."""
    text = str(raw).strip().replace(" ", "").replace("%", "")
    if re.fullmatch(r"\d{1,3}(?:[.,]\d{3})+", text):
        return text.replace(".", "").replace(",", "")
    if re.fullmatch(r"\d+[.,]\d{1,2}", text):
        return text.replace(",", ".")
    return text if re.fullmatch(r"\d+", text) else ""


# Trigger kuantitas diperiksa lebih dulu: "Beli 1 ... potongan Rp 4.700" adalah trigger 1 PCS,
# bukan belanja Rp 4.700. Nilai rupiah hanya menjadi batas bila frasanya memang frasa pembelian.
QUANTITY_TRIGGER = re.compile(r"(?:beli|pembelian|pengambilan|kelipatan|setiap)\s*(\d[\d.,]*)\s*([A-Za-z]*)", re.I)
# Ambang yang tertulis di luar pola "Beli N" ("minimal 5 KRT", "min. 10", "lebih dari 3", ">= 10",
# "Rp 5.000.000"): kalimat yang memuatnya BUKAN tanpa minimum walau diawali "setiap pengambilan".
ADA_AMBANG = re.compile(r"\bmin(?:imal|imum)?\b|lebih\s+dari|paling\s+sedikit|sedikitnya|sebanyak|di\s+atas|ke\s+atas"
                        r"|\bmulai\b|[>≥]|\brp\b\.?\s*\d", re.I)
VALUE_TRIGGER = re.compile(r"(?:pembelian|belanja|minimal|minimum|min\.?|nilai|senilai|omz?et)\s*(?:sebesar\s*)?rp\.?\s*([\d.,]+)", re.I)
PER_UNIT_MARKS = ("per satuan", "per unit", "masing-masing")
PER_SATUAN = re.compile(r"(?:\bper\s+|/\s?)([a-z]+)", re.I)
_KATA_SATUAN = "|".join(sorted({*UNITS, *SATUAN_SURAT, *SATUAN_ASING}, key=len, reverse=True))
# Keterangan kemasan, bukan ambang dan bukan satuan potongan: "isi 24 pcs per karton", "24 pcs/karton", "isi per karton 24 pcs", "1 KRT = 24 PCS".
ISI_KEMASAN = re.compile(rf"(?<![\w.,])\d[\d.,]*\s*(?:{_KATA_SATUAN})\s*(?:(?:\bper\s+|/\s?)(?:{_KATA_SATUAN})\b)|(?<![\w.,])\d[\d.,]*\s*[a-z]+\s*=\s*\d[\d.,]*\s*[a-z]+(?:\s*/\s?[a-z]+)?"
                         rf"|\bisi\s*(?:(?:per\s+|/\s?)[a-z]+\s*:?\s*\d[\d.,]*(?:\s*(?:{_KATA_SATUAN})\b)?|:?\s*\d[\d.,]*(?:\s*(?:{_KATA_SATUAN})\b)?(?:\s*(?:per\s+|/\s?)[a-z]+)?)", re.I)
NO_MINIMUM_MARKS = ("tidak ada minimum", "tanpa minimum", "tidak ada pembatasan", "tanpa pembatasan",
                    "tidak ada minimal", "tanpa minimal", "setiap pembelian", "tiap pembelian", "semua pembelian",
                    "setiap pengambilan", "tiap pengambilan", "semua pengambilan")


PACKAGE_CELL = re.compile(r"^\s*(\d{1,5})\s*\+\s*(\d{1,5})\s*([A-Za-z]*)\s*$")


def package_of(ketentuan):
    """Sel PAKET mentah "22+2" berarti beli 22 gratis 2, bukan beli 24."""
    found = PACKAGE_CELL.match(ketentuan)
    return (found.group(1), found.group(2), (found.group(3) or "").upper()) if found else None


def satuan_surat(kata):
    """Kata sesudah angka -> satuan. Satuan tanpa padanan pasti dikembalikan apa adanya (ditahan
    `compile_programs`); kata yang bukan satuan sama sekali = PCS."""
    kata = str(kata or "").upper()
    return SATUAN_SURAT.get(kata) or (kata if kata in UNITS or kata in SATUAN_ASING else "PCS")


# ── Kalimat "kelipatan N" ──
_LANGKAH = r"kelipatan[\s:=(]*(?:\b(?:untuk|setiap|tiap|per|dari|pembelian|pengambilan|beli|sebanyak)\b\s*)*"
# Padanan dalam kurung: "5 karton (120 pcs)", "12 pcs (1 lusin)".
_PADANAN = re.compile(rf"((?<![\d.,])\d[\d.,]{{0,9}}\s?({_KATA_SATUAN}))\s?\(\s?=?\s?\d[\d.,]{{0,9}}\s?({_KATA_SATUAN})\s?\)", re.I)
BERKELIPATAN = re.compile(_LANGKAH + r"\d", re.I)
_BULAN = (r"(?:januari|februari|pebruari|maret|april|mei|juni|juli|agustus|september|oktober|november|nopember|desember"
          r"|jan|feb|peb|mar|apr|jun|jul|agu|ags|agt|agust|sept?|okt|nov|nop|des)\b")
_TGL = r"(?:0?[1-9]|[12]\d|3[01])"
_TANGGAL = re.compile(r"\b\d{4}-\d\d?-\d\d?\b|\b\d\d?[/.-]\d\d?[/.-]\d{2,4}\b")
_EJAAN = re.compile(r"\((?:\s*(?:se|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|puluh|belas|ratus|ribu|sepuluh|sebelas|seratus))+\s*\)")  # "2 (dua) varian"
# Angka lain yang pasti bukan jumlah: nomor surat, tanggal, dan nama barang ("2IN1").
_BUKAN_JUMLAH = re.compile(
    rf"\b\d+/[a-z][^\s,;/]*/[^\s,;]*|\b(?:{_TGL}\s*(?:-|–|s/d|sampai(?:\s+dengan)?)\s*)?{_TGL}\s*{_BULAN}(?:\s+\d{{4}}\b)?|\b{_BULAN}\s+\d{{4}}\b"
    r"|\b(?:periode|tahun|program|promo|q[1-4])\s*20\d\d\b"
    r"|\b(?:tanggal|tgl)\b\.?\s*\d\d?(?:\s*(?:-|–|s/d|sampai)\s*\d\d?)?\b|\b\d+\s?in\s?\d+\b|\b\d+[a-z]+\d+[a-z]*\b")
_JENIS = r"(?:jenis|macam|varian|variant|rasa|aroma|sku|brand|merek|merk|flavou?r|ukuran|gramasi|kategori)\b"
# Hitungan selain barang: "2 jenis varian", "1 kali per toko", "1x", "100%".
_HITUNGAN = re.compile(rf"(?<![\w.,])\d+(?:[.,]\d+)*\s*(?:%|{_JENIS}|(?:kali|x|faktur|nota|invoice|toko|outlet|tahap|periode|jam|hari|minggu|bulan|tahun)\b)")
_KUNCI = re.compile(
    r"(?<!\w)(?:(?P<atas>maks(?:imal|imum)?|max(?:imal|imum)?|limit|batas|dibatasi|paling banyak|tidak (?:lebih|melebihi)(?: dari)?|sampai|hingga|s/d|sd|up to|<=|≤|budget|kuota|tidak berlaku)"
    r"|(?P<bawah>min(?:imal|imum)?|paling sedikit|sedikitnya|mulai|>=|≥)|(?P<lewat>lebih dari|di ?atas|>)"
    r"|(?P<manfaat>gratis|bonus|free|dapat|mendapat(?:kan)?|potongan|diskon|disc|hadiah|cashback)|(?P<beli>(?:mem)?beli|pembelian|pengambilan|setiap|tiap))(?!\w)")
# Kata yang boleh berdiri di antara kata kunci dan angkanya. Kata lain di antaranya = angkanya bukan milik kata kunci itu.
_SAMBUNG = {
    "bawah": re.compile(r"(?:[\s:=¤]|\b(?:pembelian|pengambilan|order|beli|belanja|qty|jumlah|total|sebanyak|sebesar|sejumlah|adalah|dari|awal|dalam|setiap|tiap|per)\b)*"),
    "atas": re.compile(r"(?:[\s:=]|\b(?:pembelian|pengambilan|order|beli|belanja|qty|jumlah|total|sebanyak|sebesar|sejumlah|adalah|dari|dengan|rp|per|toko|outlet|faktur|nota)\b)*"),
    "manfaat": re.compile(r"(?:[\s:=]|\b(?:sebanyak|sebesar|senilai|sejumlah|berupa|langsung|tambahan|harga|produk|barang|rp)\b)*"),
    "lewat": re.compile(r"\s*"),
}
_SAMBUNG["beli"] = _SAMBUNG["bawah"]
_MINTA = r"(?<!\w)(?:min(?:imal|imum)?|paling sedikit|sedikitnya|(?:mem)?beli|>=|≥"
# Yang dibuang ternyata tempat minimumnya: "minimal 24 pcs/box", "minimal pembelian 24 s/d 31 Desember".
_MINIMUM_TERBUANG = re.compile(rf"{_MINTA})(?!\w){_SAMBUNG['bawah'].pattern.replace('¤', '')}‡|{_MINTA}|pembelian|pengambilan|ambil|order|target|syarat|setiap|tiap)(?!\w)[^\d,;()§‡¶]*¶")
_AKHIR = {"", "dan", "atau", "per", "berlaku", "untuk", "dengan", "maks", "maksimal", "maksimum", "max", "min", "minimal", "minimum", "gratis", "bonus", "free",
          "dapat", "mendapat", "potongan", "diskon", "disc", "kelipatan", "mix", "campur", "boleh"}
_BERAT = {"G", "GR", "GRAM", "KG", "ML", "CC", "L", "LTR", "LITER"}


def ambang_kelipatan(ketentuan):
    """Ambang kalimat "kelipatan N": minimum yang tertulis jelas, atau langkahnya bila kalimatnya tidak menyebut minimum.

    TIAP angka harus bisa dijelaskan: minimum, batas atas, hitungan varian/kali/faktur, manfaat, kemasan, atau tanggal. Satu saja yang tidak,
    atau dua minimum yang berbeda, membuat barisnya ditahan: minimum yang terbaca terlalu kecil memberi diskon sebelum waktunya.
    """
    ditahan = "", "", ""
    # "§" = tanggal atau nomor yang dibuang; "‡" = "isi 24 pcs" atau "1 - 31 Desember"; "¶" = "24 pcs/karton"; "¤" = hitungan selain barang.
    # Tandanya tetap berdiri di situ supaya "s/d 31 Desember pembelian 40 KRT" tidak menjadi "s/d pembelian 40 KRT".
    teks = _PADANAN.sub(lambda m: m[1] if satuan_surat(m[2]) != satuan_surat(m[3]) else m[0], " ".join(ketentuan.lower().split()))
    teks = " ".join(ISI_KEMASAN.sub(lambda m: " ‡ " if m.group().startswith("isi") else " ¶ ", teks).split())
    teks = re.sub(r"\btdk\b", "tidak", re.sub(r"\bs\.d\b\.?", "s/d", teks))
    teks = _HITUNGAN.sub(" ¤ ", _BUKAN_JUMLAH.sub(lambda m: " ‡ " if re.match(r"\d\d?\s*(?:-|–|s)", m.group()) else " § ", _TANGGAL.sub(" § ", _EJAAN.sub(" ", teks))))
    teks = re.sub(r"kelipatan\s*\(", "kelipatan ", re.sub(r"\b(min|maks|max|tgl|no)\.", r"\1 ", teks))
    teks = " ".join(re.sub(r"\b(?:tidak ada|tanpa) (?:minim\w+|pembatasan)", " ", teks).split())
    if re.search(r"\bmin(?:imal|imum)?\b[^\d¤§‡¶,;()]*(?:$|[,;()])", teks) or _MINIMUM_TERBUANG.search(teks):
        return ditahan  # "minimal sesuai lampiran"
    langkah, minimum, akhir = set(), set(), 0
    for m in re.finditer(r"(?<![\w.,])\d+(?:[.,]\d+)*", teks):
        sebelum, sesudah = re.split(r"[,;()]", teks[akhir:m.start()])[-1], teks[m.end():]
        akhir, nilai = m.end(), clean_number(m.group())
        kata = re.match(r"\s*([a-z]*)", sesudah).group(1)
        bersatuan = kata.upper() in UNITS or kata.upper() in SATUAN_SURAT or kata.upper() in SATUAN_ASING
        rentang = re.match(r"\s*(?:-|–|/|s/d|sd|sampai(?: dengan)?|hingga)\s*\d", sesudah) or re.match(rf"\s*(?:{kata})?\s*(?:/|per )\s*{_JENIS}", sesudah)
        if re.search(_LANGKAH + "$", sebelum):
            if not nilai or rentang:
                return ditahan
            langkah.add((nilai, satuan_surat(kata)))
            continue
        kunci = list(_KUNCI.finditer(sebelum))
        dilarang = any(k.group() == "tidak berlaku" for k in kunci)
        menempel = {k.lastgroup for k in kunci if _SAMBUNG[k.lastgroup].fullmatch(sebelum[k.end():])}
        if menempel & {"atas", "manfaat"} or ("lewat" in menempel and dilarang):
            continue
        if not kunci and not bersatuan | (kata.upper() in _BERAT) and re.match(r"['’]|[a-z]", sesudah) or not kunci and (kata.upper() in _BERAT or re.search(r"\bx\s*$", sebelum)):
            continue  # gramasi dan angka di nama barang: "70 GR", "76G X 24", "6'S"
        # "maksimal 1 toko pembelian 100 KRT": batas atas atau minimum?
        kabur = "bawah" not in menempel and any(k.lastgroup == "atas" and "¤" in sebelum[k.end():] for k in kunci)
        if not menempel & {"bawah", "beli"} or "lewat" in menempel or dilarang or kabur or rentang or not nilai:
            return ditahan
        minimum.add((nilai, satuan_surat(kata) if bersatuan else "" if kata in _AKHIR else "?"))
    if len(langkah) != 1:
        return ditahan
    [(angka, satuan_langkah)] = langkah
    # Tanpa satuan = satuan langkahnya. Kata lain sesudah angka ("Beli 30 OVALE") hanya jelas bila angkanya sama dengan langkahnya.
    minimum = {(n, satuan_langkah if s == "" or s == "?" and n == angka else s) for n, s in minimum}
    if any(s == "?" for _, s in minimum) or len(minimum) > 1:
        return ditahan
    return ("quantity", *minimum.pop()) if minimum else ("quantity", angka, satuan_langkah)


def threshold_of(ketentuan):
    package = package_of(ketentuan)
    if package:
        return "quantity", package[0], satuan_surat(package[2])
    # Trigger berangka diperiksa lebih dulu: "Setiap pembelian 30 PCS" adalah minimum 30,
    # bukan "tanpa minimum" hanya karena kalimatnya diawali "setiap pembelian".
    if BERKELIPATAN.search(ketentuan):
        return ambang_kelipatan(ketentuan)
    quantity = QUANTITY_TRIGGER.search(ketentuan)
    if quantity:
        return "quantity", clean_number(quantity.group(1)), satuan_surat(quantity.group(2))
    money = VALUE_TRIGGER.search(ketentuan)
    if money:
        return "value", clean_number(money.group(1)), "PCS"
    lowered = ketentuan.lower()
    sisa = lowered
    for mark in NO_MINIMUM_MARKS:  # "tanpa minimum" sendiri bukan ambang
        sisa = sisa.replace(mark, " ")
    if any(mark in lowered for mark in NO_MINIMUM_MARKS) and not ADA_AMBANG.search(sisa):
        return "quantity", "1", SEMUA_SATUAN
    return "", "", ""


def satuan_potongan(row, unit):
    """Potongan rupiah dihitung per satuan apa? "" = sekali; selain `unit` = surat memakai satuan lain.

    Hanya bila suratnya menyebutnya. Ketentuan/benefit menang atas keterangan, karena hanya itu yang
    bisa dibetulkan peninjau di layar.
    """
    for kolom in (("ketentuan", "benefit"), ("keterangan",)):
        # "isi 24 pcs per karton" = isi kemasan, bukan satuan potongannya.
        blob = ISI_KEMASAN.sub(" ", " ".join(str(row.get(field, "")) for field in kolom).upper())
        disebut = [satuan_surat(kata) for kata in PER_SATUAN.findall(blob)
                   if kata in UNITS or kata in SATUAN_SURAT or kata in SATUAN_ASING]
        disebut = ["PCS" if kata == "PC" else kata for kata in disebut]
        if disebut:
            return unit if satuan(unit) in map(satuan, disebut) else disebut[0]
        if any(mark in blob.lower() for mark in PER_UNIT_MARKS):
            return unit
    return ""


def bonus_target(codes):
    """Satu kode = bonus SKU pasti. Beberapa kode = bonus dari barang yang dibeli; SKU dipilih saat order."""
    return dict(bonus_code=codes[0], bonus_scope="code") if len(codes) == 1 else dict(bonus_code="", bonus_scope="purchased")


def tier_of(row, codes, minimum, unit="PCS"):
    kind = str(row.get("benefit_type", "")).strip().upper()
    benefit = str(row.get("benefit", "")).strip()
    tier = dict(minimum=minimum, percentages=[], rupiah="0", rupiah_mode="once", bonus_code="", bonus_quantity="0", bonus_unit="PCS", bonus_scope="code", repeat=False)
    # Sel PAKET menentukan bonusnya sendiri; kolom CR/cost ratio pada baris itu diabaikan.
    package = package_of(str(row.get("ketentuan", "")))
    if package:
        tier.update(bonus_quantity=package[1], bonus_unit=unit, **bonus_target(codes))
        return tier, ""
    if kind == "CR" or "cost ratio" in str(row.get("benefit_type", "")).lower():
        return None, "CR (cost ratio) bukan manfaat untuk toko. Di kolom Bentuk manfaat pilih Diskon persen, Potongan rupiah, atau Bonus barang."
    if kind == "DISC_PCT":
        mentah = [part.strip() for part in re.split(r"[+&]", benefit) if part.strip()]
        # "1.5D" = tambahan tanggungan distributor, "8P"/"8" = principal (owner 1 Nov 2026).
        tanda = [part[-1].upper() if part[-1].upper() in "DP" else "" for part in mentah]
        parts = [clean_number(part[:-1] if t else part) for part, t in zip(mentah, tanda)]
        if not parts or not all(parts):
            return None, "diskon persen di kolom Nilai tidak terbaca. Tulis angkanya saja, mis. 5 atau 5+3 (bagian distributor diberi D, mis. 8+3+1.5D)."
        tier["percentages"] = parts
        if any(tanda):
            tier["beban"] = [t or "P" for t in tanda]
    elif kind == "DISC_RP":
        amount = clean_number(benefit)
        if not amount:
            return None, "potongan rupiah di kolom Nilai tidak terbaca. Tulis angkanya saja, mis. 20000."
        per = satuan_potongan(row, unit)
        if per and per != unit and unit != SEMUA_SATUAN:
            return None, (f"potongan ditulis per {per}, sedangkan kolom Ketentuan memakai {unit}. "
                          f"Hitung potongan untuk 1 {unit}, lalu tulis 'per {unit}' di kolom Ketentuan.")
        tier["rupiah"] = amount
        tier["rupiah_mode"] = "per_unit" if per else "once"
    elif kind == "BONUS_QTY":
        found = re.match(r"([\d.,]+)\s*([A-Za-z]*)", benefit)
        quantity = clean_number(found.group(1)) if found else ""
        if not quantity:
            return None, "jumlah bonus di kolom Nilai tidak terbaca. Tulis jumlah dan satuannya, mis. 1 PCS."
        found_unit = satuan_surat(found.group(2))
        if found_unit in SATUAN_ASING:
            return None, f"satuan bonus '{found.group(2)}' di kolom Nilai belum dikenali. Ganti dengan satuan yang ada di Accurate, mis. 1 PCS atau 1 KRT."
        tier.update(bonus_quantity=quantity, bonus_unit=found_unit, **bonus_target(codes))
    else:
        return None, "bentuk manfaat belum dipilih. Pilih Diskon persen, Potongan rupiah, atau Bonus barang."
    # "berlaku kelipatan" pada surat = tier berulang. Persen dan potongan per satuan sudah
    # naik sendiri mengikuti belanja, jadi mengulangnya lagi akan menghitung ganda.
    # "Tidak/tanpa/bukan (berlaku) kelipatan" adalah penyangkalan, bukan tier berulang (Dahlia F617TK, 15 Okt).
    ketentuan = str(row.get("ketentuan", "")).lower()
    if ("kelipatan" in ketentuan and not re.search(r"\b(?:tidak|tanpa|bukan)\s+(?:berlaku\s+)?kelipatan", ketentuan)
            and not tier["percentages"] and tier["rupiah_mode"] != "per_unit"):
        tier["repeat"] = True
        # "Beli 40 KRT, kelipatan 5 KRT": berlaku mulai 40, bonus per 5 (Medicare 85 ml). Tanpa angka = per minimum.
        # Satuan langkah wajib sama dengan satuan program ("Beli 1 KRT, kelipatan 12 PCS" bukan langkah 12 KRT): beda = diabaikan.
        langkah = re.search(r"kelipatan\s*(\d+(?:[.,]\d+)?)\s*([A-Za-z]*)", ketentuan)
        unit_langkah = langkah.group(2).upper() if langkah else ""
        if (langkah and clean_number(langkah.group(1)) not in ("", minimum) and number(clean_number(langkah.group(1))) > 0
                and (unit_langkah not in {*UNITS, *SATUAN_SURAT, *SATUAN_ASING} or satuan(satuan_surat(unit_langkah)) == satuan(unit))):
            tier["kelipatan"] = clean_number(langkah.group(1))
    # Tanpa minimum menghitung barang lintas satuan; hanya persen yang benar tanpa tahu satuannya.
    # Rupiah dan bonus terhitung per baris faktur (KRT dan PCS barang yang sama = dua kali).
    if unit == SEMUA_SATUAN and (tier["rupiah"] != "0" or tier["bonus_quantity"] != "0"):
        return None, "'tanpa minimum' hanya bisa untuk diskon persen. Untuk potongan rupiah atau bonus, tulis jumlah dan satuannya di kolom Ketentuan, mis. 'Beli 1 PCS'."
    return tier, ""


def outlet_rule_of(row):
    """Kolom kelayakan outlet pada baris draft: `outlet_mode` + `outlet_classes` (dipisah koma)."""
    mode = str(row.get("outlet_mode", "")).strip().lower() or "all"
    classes = tuple(sorted({c.strip().upper() for c in re.split(r"[,;]", str(row.get("outlet_classes", ""))) if c.strip()}))
    if mode not in ("all", "only", "except"):
        return (), "syarat outlet (outlet_mode) tidak dikenali. Isinya all (semua), only (hanya), atau except (kecuali)."
    if (mode == "all") != (not classes):
        return (), "syarat outlet belum lengkap. Isi outlet_mode (only atau except) dan outlet_classes sekaligus, atau kosongkan keduanya."
    # Surat boleh melampirkan daftar outlet pesertanya SENDIRI, dan nama daftarnya adalah
    # nomor surat itu (bentuk yang sama dipakai `summary-bridge.ts`). Itu nama DAFTAR, bukan
    # kelas — satu-satunya nama di luar kosakata tetap yang diterima, dan hanya nomor suratnya
    # sendiri, supaya aturannya TETAP BISA DIMUAT sementara daftarnya belum diunggah.
    # Yang menahannya saat faktur adalah `outlet_allows`: daftar belum dimuat = tidak berlaku.
    sendiri = str(row.get("surat_program", "")).strip().upper()
    unknown = [c for c in classes if c not in OUTLET_CLASSES and c != sendiri]
    if unknown:
        return (), "kelas outlet tidak dikenali: " + ", ".join(unknown) + ". Pilihannya: " + ", ".join(OUTLET_CLASSES)
    return (mode, classes), ""


def merge_tier(target, extra):
    if extra["rupiah"] != "0" and target["rupiah"] != "0" and target["rupiah_mode"] != extra["rupiah_mode"]:
        return "cara hitung potongannya (sekali atau per satuan) berbeda dari baris lain dengan barang dan minimum yang sama. Samakan keduanya."
    if extra["rupiah"] != "0" and target["rupiah"] == "0":
        target["rupiah_mode"] = extra["rupiah_mode"]
    if target.get("beban") or extra.get("beban"):
        target["beban"] = ((target.get("beban") or ["P"] * len(target["percentages"]))
                           + (extra.get("beban") or ["P"] * len(extra["percentages"])))
    target["percentages"] = target["percentages"] + extra["percentages"]
    target["rupiah"] = str(number(target["rupiah"]) + number(extra["rupiah"]))
    if number(extra["bonus_quantity"]):
        if number(target["bonus_quantity"]) and (target["bonus_code"], target["bonus_scope"]) != (extra["bonus_code"], extra["bonus_scope"]):
            return "bonusnya berbeda dari baris lain dengan barang dan minimum yang sama. Satu minimum hanya bisa punya satu bonus, jadi betulkan salah satunya."
        target.update(bonus_code=extra["bonus_code"], bonus_quantity=extra["bonus_quantity"],
                      bonus_unit=extra["bonus_unit"], bonus_scope=extra["bonus_scope"])
    return ""


def compile_programs(rows, period=None, items=None):
    """Baris draft -> kontrak program. Baris tak lengkap dilaporkan, tidak ditebak.
    Baris dengan barang/periode/channel/satuan sama menjadi satu program bertingkat.
    `period` adalah (start, end) tingkat draft yang diisi peninjau bila surat hanya
    mencetak periode di kepala; periode pada baris selalu menang.
    `items` = master draft; dengan itu program MIX dipecah satu program per gramasi
    (lihat LINTAS_GRAMASI), sehingga gerbang yang mengunci ambang per (surat, kelompok)
    ikut menghitung per gramasi tanpa kolom baru.
    """
    fallback_start, fallback_end = (str(period[0]).strip(), str(period[1]).strip()) if period else ("", "")
    groups, issues = {}, []
    # Baris tanpa minimum (SEMUA) diproses TERAKHIR supaya bisa menumpang ke program saudaranya.
    urutan = sorted(enumerate(rows), key=lambda baris: threshold_of(str(baris[1].get("ketentuan", "")))[2] == SEMUA_SATUAN)
    for index, row in urutan:
        label = f"Baris {str(row.get('no') or index + 1)}"
        ketentuan = str(row.get("ketentuan", ""))
        codes = [code.strip() for code in str(row.get("kode_barangs", "")).split(",") if code.strip()]
        start = str(row.get("periode_start", "")).strip() or fallback_start
        end = str(row.get("periode_end", "")).strip() or fallback_end
        kind, minimum, unit = threshold_of(ketentuan)
        if not codes:
            issues.append(f"{label}: kode barang belum ada. Pilih Kelompok, Varian, dan Gramasinya dari daftar.")
            continue
        if not (DATE_TEXT.fullmatch(start) and DATE_TEXT.fullmatch(end)):
            issues.append(f"{label}: tanggal periode belum ada atau tidak terbaca. Isi Periode draf mulai dan Periode draf selesai.")
            continue
        if not minimum:
            issues.append(f"{label}: " + (
                "minimum pembelian di kolom Ketentuan tidak jelas karena ada angka lain di kalimatnya. Tulis mis. 'Beli 40 KRT, kelipatan 5 KRT'."
                if BERKELIPATAN.search(ketentuan) else
                "kolom Ketentuan belum menyebut minimum pembelian. Tulis mis. 'Beli 12 PCS', 'Minimal belanja Rp 1.000.000', atau 'Tanpa minimum'."))
            continue
        if unit in SATUAN_ASING:
            issues.append(f"{label}: satuan '{unit}' di kolom Ketentuan belum dikenali. Ganti dengan satuan yang ada di Accurate, mis. PCS atau KRT.")
            continue
        outlet, problem = outlet_rule_of(row)
        if problem:
            issues.append(f"{label}: {problem}")
            continue
        blob = (ketentuan + " " + str(row.get("keterangan", ""))).lower()
        mix = any(mark in ketentuan.lower() for mark in MIX_MARKS)
        lintas = bool(LINTAS_GRAMASI.search(ketentuan))
        if mix and kind == "quantity" and not lintas and not GRAMASI_SAMA.search(ketentuan):
            issues.append(f"{label}: kolom Ketentuan menyebut 'mix' tetapi belum menyebut gramasinya. Tambahkan 'gramasi sama' atau 'beda gramasi' sesuai surat.")
            continue
        # Nomor surat ikut jadi kunci: dua surat yang kebetulan menyebut barang, periode, dan
        # channel yang sama bukan satu program — menggabungkannya membuat salah satunya hilang.
        key = (str(row.get("surat_program", "")).strip(),
               str(row.get("channel_gtmt", "")).strip().upper() or "ALL", start, end, unit, kind,
               mix, any(mark in blob for mark in STACK_MARKS), tuple(sorted(codes)), outlet,
               any(mark in blob for mark in FIRST_PO_MARKS), lintas, any(mark in blob for mark in KUOTA_MARKS))
        if unit == SEMUA_SATUAN:
            # "Setiap pembelian 2%" + "Beli 30 PCS 5%" barang yang sama = SATU program bertingkat.
            # Dua program terpisah berebut baris faktur: yang lebih dulu menang, strata atas mati.
            saudara = {k[4] for k in groups if k[:4] + k[5:] == key[:4] + key[5:] and k[4] != SEMUA_SATUAN}
            if len(saudara) == 1:
                unit = saudara.pop()
                key = key[:4] + (unit,) + key[5:]
        tier, problem = tier_of(row, codes, minimum, unit)
        if problem:
            issues.append(f"{label}: {problem}")
            continue
        group = groups.setdefault(key, {"rows": [], "tiers": {}, "isi": {}})
        # Baris yang tersalin dua kali bukan diskon bertingkat 5% + 5%.
        isi = (minimum, *(" ".join(str(row.get(k) or "").split()).upper()
                          for k in ("nama_program", "ketentuan", "benefit_type", "benefit", "keterangan")))
        if isi in group["isi"]:
            issues.append(f"{label}: sama persis dengan {group['isi'][isi]}. Hapus salah satu.")
            continue
        group["isi"][isi] = label
        group["rows"].append(row)
        if minimum in group["tiers"]:
            conflict = merge_tier(group["tiers"][minimum], tier)
            if conflict:
                issues.append(f"{label}: {conflict}")
        else:
            group["tiers"][minimum] = tier
    programs, used = [], set()
    for index, (key, group) in enumerate(groups.items()):
        surat, channel, start, end, unit, kind, mix, stacking, codes, outlet, first_po, lintas, kuota = key
        first = group["rows"][0]
        identifier = str(first.get("promo_group_id", "")).strip() or f"P{index + 1}"
        if identifier in used:
            identifier = f"{identifier}-{index + 1}"
        used.add(identifier)
        page = first.get("source_page")
        programs.append(dict(
            id=identifier[:80], name=(str(first.get("nama_program", "")).strip() or str(first.get("kelompok", "")).strip() or identifier)[:160],
            surat_program=surat[:80], kelompok=str(first.get("kelompok", "")).strip()[:160],
            principal=str(first.get("principle", "")).strip()[:160],
            start=start, end=end, codes=list(codes), channel=channel, unit=unit, mix=mix, threshold=kind,
            outlet_mode=outlet[0], outlet_classes=list(outlet[1]),
            value_scope="eligible", basis="gross", stacking=stacking, first_po=first_po, kuota=kuota, priority=index + 1,
            tiers=[group["tiers"][minimum] for minimum in sorted(group["tiers"], key=number)],
            source_page=page if isinstance(page, int) and page >= 1 else 1,
            source_quote=(str(first.get("source_quote", "")).strip() or str(first.get("ketentuan", "")).strip() or "-")[:4000],
            _lintas=lintas))
    return split_per_gramasi(programs, items), issues


def split_per_gramasi(programs, items):
    """Program MIX (tanpa izin lintas gramasi) -> satu program per gramasi master.

    Kelompoknya diberi akhiran gramasi ("SLEEK BABY - BN CLEANSER 70ML"), jadi jembatan dan
    gerbang — yang mengunci ambang per (surat, kelompok) — menghitung 30 PCS per ukuran dengan
    sendirinya. Tanpa master (`items` kosong) gramasinya tidak diketahui: program dibiarkan
    utuh, dan ketentuannya tetap wajib menyebut gramasi (lihat compile_programs).
    """
    gramasi_of = {str(it.get("kode_barang", "")).strip(): " ".join(str(it.get("gramasi", "") or "").split()).upper()
                  for it in (items or [])}
    hasil = []
    for program in programs:
        lintas = program.pop("_lintas", False)
        if not (program["mix"] and program["threshold"] == "quantity" and not lintas and gramasi_of):
            hasil.append(program)
            continue
        per_gramasi = {}
        for code in program["codes"]:
            per_gramasi.setdefault(gramasi_of.get(code, ""), []).append(code)
        if len(per_gramasi) == 1:
            hasil.append(program)
            continue
        for gramasi, codes in per_gramasi.items():
            akhiran = gramasi or "TANPA GRAMASI"
            hasil.append({**program, "id": f"{program['id']}-{akhiran}"[:80], "codes": codes,
                          "kelompok": f"{program['kelompok']} {akhiran}".strip()[:160],
                          "tiers": [dict(tier) for tier in program["tiers"]]})
    for index, program in enumerate(hasil):
        program["priority"] = index + 1
    return hasil

def rupiah(value):
    """Rp dengan pemisah ribuan titik; dibulatkan ke rupiah utuh untuk pesan ke sales."""
    whole = value.quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return "Rp " + f"{int(whole):,}".replace(",", ".")


def benefit_text(tier):
    parts = []
    if tier.percentages:
        parts.append("diskon " + " + ".join(f"{p}%" for p in tier.percentages))
    if number(tier.rupiah):
        parts.append("potongan " + rupiah(number(tier.rupiah)) + ("/satuan" if tier.rupiah_mode == "per_unit" else ""))
    if number(tier.bonus_quantity):
        target = tier.bonus_code if tier.bonus_scope == "code" else "barang yang dibeli"
        parts.append(f"bonus {tier.bonus_quantity} {tier.bonus_unit} {target}")
    return " dan ".join(parts) or "manfaat program"


def suggestions(programs, raw_lines, order_date, channel, limit=20, outlet_classes=(), known_classes=()):
    """Selisih menuju tier berikutnya, untuk ditampilkan ke sales sebelum order dikirim.

    Hanya program yang benar-benar berlaku pada tanggal dan channel order. Selisih
    dihitung dari metrik yang sama dengan kalkulator, jadi angka yang dijanjikan pada
    sales sama dengan yang nanti dihitung. Tidak menyarankan apa pun bila tier
    tertinggi sudah tercapai.
    """
    when = date.fromisoformat(order_date)
    money = lambda value: value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    lines = []
    for line in raw_lines:
        quantity, price = number(line["quantity"]), number(line["price"])
        lines.append(dict(code=str(line["code"]), unit=str(line["unit"]), quantity=quantity,
                          gross=money(quantity * price), price=price, rasio=rasio_baris(line)))
    found = []
    for program in sorted(programs, key=lambda item: (item.priority, item.id)):
        if not program.start <= when <= program.end or program.channel not in ("ALL", channel):
            continue
        # Jangan menjanjikan potongan yang tidak akan dihitung kalkulator untuk outlet ini.
        if not outlet_allows(program, outlet_classes, known_classes)[0]:
            continue
        # Sama dengan kalkulator: satuan lain dihitung lewat rasio; yang tak bisa dikonversi dilewati (kalkulator yang menahannya).
        jumlah = {id(line): (Fraction(line["quantity"]) if program.threshold == "value" else jumlah_dalam(line, program.unit))
                  for line in lines if line["code"] in program.codes}
        eligible = [line for line in lines if jumlah.get(id(line)) is not None]
        for group in kelompok_baris(program, eligible):
            if not group:
                continue
            counted = lines if (program.threshold == "value" and program.value_scope == "order") else group
            metric = (sum((jumlah[id(line)] for line in group), Fraction(0)) if program.threshold == "quantity"
                      else Fraction(sum((line["gross"] for line in counted), Decimal(0))))
            nearest = next((tier for tier in program.tiers if Fraction(number(tier.minimum)) > metric), None)
            if nearest is None:
                continue
            gap = Fraction(number(nearest.minimum)) - metric
            if program.threshold == "quantity":
                message = f"Tambah {angka_teks(gap, naik=True)} {program.unit} lagi untuk {benefit_text(nearest)}"
            else:
                message = f"Tambah {rupiah(desimal(gap))} lagi untuk {benefit_text(nearest)}"
            found.append(dict(program_id=program.id, program_name=program.name, threshold=program.threshold,
                              codes=sorted({line["code"] for line in group}), minimum=nearest.minimum,
                              current=angka_teks(metric), gap=angka_teks(gap), message=message))
    # Yang paling mudah dicapai lebih dulu supaya tampilan tidak penuh saran mustahil.
    found.sort(key=lambda item: (Decimal(item["gap"]), item["program_id"]))
    return found[:limit]
