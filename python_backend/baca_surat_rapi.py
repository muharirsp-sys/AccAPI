"""Tujuan: Merapikan baris hasil baca surat supaya peninjau tidak mengoreksi yang sudah pasti.
Caller: routers/summary.py (`summary_manual_parse_pdf_ai`). Dependensi: shared.pecah_gabungan. Tanpa I/O.
Main Functions: rapikan_baris. Side Effects: tidak ada — murni.

KENAPA ADA.
Sebelum ini tiap surat menuntut lima koreksi tangan, dan empat di antaranya jawabannya sudah
pasti sebelum siapa pun melihat suratnya:

  principle  -> orangnya SUDAH memilih principle-nya di layar sebelum mengunggah;
                menanyakannya lagi ke model hanya menambah cara untuk salah.
  variant    -> surat yang tidak menyebut varian tertentu berarti SEMUA varian. Yang MENYEBUT
                varian tetapi tidak ada di master dibiarkan apa adanya dan dicatat.
  gramasi    -> surat yang tidak menyebut gramasi tertentu berarti SEMUA gramasi.
  kelompok   -> yang bukan kelompok master bukan "kelompok yang aneh", melainkan BUKAN
                kelompok. Menaruhnya di kolom kelompok membuat resolusi SKU tidak punya
                pegangan, dan orangnya harus membuangnya dulu sebelum bisa mengisi yang benar.

Yang TIDAK dilakukan di sini: menebak kelompok. Kalau frasa suratnya tidak cocok persis dengan
satu kelompok master, kolomnya DIKOSONGKAN dan frasanya dipindahkan ke keterangan — supaya
peninjau memilih dari daftar master yang bersih, tanpa kehilangan kata-kata suratnya. Menebak
kelompok berarti memilih barang mana yang dapat promo, dan itu bukan tebakan yang boleh
dilakukan mesin diam-diam.
"""
import re

KATA_SEMUA = {"ALL", "MIX", "SEMUA", "CAMPUR", "VARIANT", "VARIANTS", "VARIAN"}


def _norm(teks):
    return " ".join(str(teks or "").strip().upper().split())


def _kata(teks):
    return set(re.findall(r"[A-Z0-9]+", _norm(teks)))


def _rapat(teks):
    """"ALOE-VERA & ROSE" -> "ALOEVERA & ROSE": spasi dan tanda baca dibuang, pemisah " & " tetap."""
    return " & ".join(re.sub(r"[^A-Z0-9]", "", t) for t in _norm(teks).split(" & "))


def _varian_master(teks, dikenal):
    """Varian bunyi surat -> ejaan master (dipisah koma). Beda spasi/tanda baca saja boleh selama
    calonnya tunggal; "" bila ada yang tidak dikenal. `dikenal`: {nama dinormalkan: ejaan master}."""
    from shared import pecah_gabungan

    rapat = {}
    for nama, asli in dikenal.items():
        rapat.setdefault(_rapat(nama), []).append(asli)
    hasil = []
    for bagian in teks.split(","):
        if _norm(bagian) in dikenal:
            hasil.append(dikenal[_norm(bagian)])
            continue
        nama = pecah_gabungan(_rapat(bagian), rapat)
        if not nama or any(len(rapat[n]) > 1 for n in nama):
            return ""
        hasil += [rapat[n][0] for n in nama]
    return ",".join(hasil)


def rapikan_baris(rows, master_items, principle_name="", warnings=None):
    """Kembalikan baris yang sudah dirapikan. Tidak mengubah `rows` aslinya; `warnings` ditambahi."""
    kelompok_master = {_norm(it.get("kelompok")) for it in (master_items or []) if str(it.get("kelompok") or "").strip()}
    principal = str(principle_name or "").strip()

    hasil = []
    for baris in rows or []:
        r = dict(baris)

        # 1. Principal: yang dipilih orang di layar menang atas tebakan model.
        if principal:
            r["principle"] = principal

        # 2. Nama program: badan surat sering ikut terbawa ("... Kepada Yth. Owner ...").
        #    Dipotong pada penanda pertama badan surat, bukan pada panjang tertentu —
        #    memotong pada panjang akan memenggal nama program yang memang panjang.
        nama = str(r.get("nama_program") or "").strip()
        for penanda in ("Kepada Yth", "Dengan hormat", "Sehubungan dengan", "Bersama ini"):
            potong = nama.find(penanda)
            if potong > 0:
                nama = nama[:potong]
        r["nama_program"] = " ".join(nama.split()).rstrip(" ,.:;-")

        # 3. Kelompok yang bukan kelompok master dikosongkan, katanya disimpan.
        kel = str(r.get("kelompok") or "").strip()
        # Satu frasa surat boleh mencakup beberapa kelompok master yang digabung " & "
        # (`match_groups`, 7 Okt 2026: "ELLIPS & ELLIPS - H.VIT BALI"). Sah bila TIAP bagiannya
        # nama master. Dulu nilai gabungan dianggap asing dan dikosongkan, grid lalu menampilkan
        # "- Kelompok -" padahal kodenya sudah terpilih (terlihat di produksi 7 Okt 2026).
        bagian = [b for b in re.split(r"\s+&\s+", kel) if b.strip()]
        # "__ALL_MASTER__" = seluruh katalog, sentinel yang sama dengan pilihan di layar.
        if kel and kel != "__ALL_MASTER__" and any(_norm(b) not in kelompok_master for b in bagian):
            # HANYA cocok persis. Pencocokan "mengandung" sempat dipakai di sini dan langsung
            # terbukti berbahaya pada surat pertama yang diujikan: dari frasa
            # "OVALE 2IN1 CLEANSER MIX VARIANT" ia memilih kelompok master "OVALE" — satu-satunya
            # yang terkandung di dalamnya — padahal yang benar "OVALE FACIAL LOTION". Keduanya
            # kelompok master yang sah, jadi tidak ada yang terlihat salah: kolomnya terisi,
            # layarnya rapi, dan barang yang dapat promo jadi barang yang lain sama sekali.
            #
            # Memilih kelompok berarti memilih BARANG MANA yang dapat promo. Tebakan sedekat
            # apa pun tidak boleh menggantikan orang di titik itu.
            r["kelompok"] = ""
            catatan = str(r.get("keterangan") or "").strip()
            r["keterangan"] = (catatan + "; " if catatan else "") + f"surat menyebut: {kel}"

        # 4 & 5. Tidak menyebut varian/gramasi tertentu = SEMUA. Kalimat yang isinya cuma nama
        #        kelompoknya sendiri ("OVALE 2IN1 CLEANSER MIX VARIANT") juga berarti tidak menyebut.
        #        Yang menyebut varian lain TIDAK dilebarkan jadi semua: bunyinya dibiarkan, dicatat.
        var = str(r.get("variant") or "").strip()
        kel_baris = {_norm(b) for b in bagian} if r.get("kelompok") else set()
        dikenal = {_norm(it.get("variant")): str(it.get("variant")).strip() for it in master_items or []
                   if str(it.get("variant") or "").strip() and (not kel_baris & kelompok_master or _norm(it.get("kelompok")) in kel_baris)}
        cocok = _varian_master(var, dikenal) if var else ""
        if cocok:
            r["variant"] = cocok
        elif _kata(var) - KATA_SEMUA <= _kata(kel) or str(r.get("kode_barangs") or "").strip():
            r["variant"] = "ALL VARIANT"
        elif warnings is not None:
            warnings.append(f"{r.get('surat_program') or 'Surat ini'}: varian \"{var[:80]}\" belum dikenali"
                            f"{' di kelompok ' + r['kelompok'] if r.get('kelompok') else ''}. Di baris itu, pilih Varian dari daftar.")
        if not str(r.get("gramasi") or "").strip():
            r["gramasi"] = "ALL GRAMASI"

        hasil.append(r)
    return hasil


BULAN_ID = ["JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI",
            "JULI", "AGUSTUS", "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER"]


def judul_summary(principle_name, rows, hari_ini=None):
    """Judul Summary yang menumpuk: "<PRINCIPAL> - <BULAN TAHUN>".

    Judulnya BUKAN sekadar label — ia kunci yang menentukan surat berikutnya menyusul ke mana.
    Karena itu ia dibuat dari hal yang stabil: principal yang dipilih orang, dan bulan periode
    suratnya. Dua surat September milik principal yang sama pasti bertemu; surat Oktober memulai
    lembar berikutnya, sama seperti Form Summary yang memang bertajuk satu periode.

    Surat yang MASIH BERJALAN bulan ini (Agustus–Desember diunggah Oktober) masuk lembar bulan
    berjalan, bukan bulan mulainya yang sudah lewat — ia susulan Oktober. Bulan-bulan lain yang
    dicakupnya tetap memuatnya lewat Summary bulanan (`gabung_bulan`), yang menyaring periode.

    Tanpa periode yang terbaca, judulnya principal saja — lebih baik menumpuk di satu tempat
    yang jelas daripada memencar ke judul yang tidak bisa ditebak orang.
    """
    from datetime import date

    principal = " ".join(str(principle_name or "").strip().split()) or "Summary Program"
    sekarang = (hari_ini or date.today().isoformat())[:7]
    for baris in rows or []:
        mulai = str((baris or {}).get("periode_start") or "").strip()
        selesai = str((baris or {}).get("periode_end") or "").strip()
        if mulai[:7] < sekarang <= selesai[:7]:
            mulai = sekarang
        bagian = mulai.split("-")
        if len(bagian) >= 2 and bagian[0].isdigit() and bagian[1].isdigit():
            bulan = int(bagian[1])
            if 1 <= bulan <= 12:
                return f"{principal} - {BULAN_ID[bulan - 1]} {bagian[0]}"
    return principal
