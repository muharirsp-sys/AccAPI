/*
 * Tujuan: Pendamping kerja Pembayaran & SPPD (ala supervisor Jernih): aturan deterministik murni yang membaca data di layar admin dan
 *   mengembalikan saran tenang + satu aksi 1-klik (pilih kelompok, sorot baris, isi potongan, pakai hari ini, ubah jenis, samakan nama),
 *   plus isi surat SPPD persis seperti tercetak (pratinjau A4) dan perkiraan jumlah halaman. Tidak ada keputusan baru: server tetap
 *   penentu (cart/create, cart/submit menolak TRF tanpa rekening, nomor SPPD final).
 * Caller: app/(dashboard)/payments/{Rekaman,FormatSppd}.tsx, cart/[draftId]/Keranjang.tsx, lib/payments-supervisor.test.ts.
 * Dependensi: lib/payments-ui (angka, cbdBerjalan, statusRekaman, kurangLengkap, bisaDiajukan, keYmd, tanggalTampil). Tanpa pustaka luar; O(n).
 * Main Functions: saranRekaman, saranKeranjang, saranFormatSppd, suratSppd, perkiraanHalaman, tanggalSurat, tambahBulan, NADA.
 * Side Effects: Tidak ada.
 */
import { angka, bisaDiajukan, cbdBerjalan, keYmd, kurangLengkap, statusRekaman, tanggalTampil, tipeRekaman, type Rekaman } from "@/lib/payments-ui";

export type Tingkat = "blokir" | "periksa" | "cepat";
/** Nada MessageStrip Fiori per tingkat. */
export const NADA: Record<Tingkat, "neg" | "warn" | "info"> = { blokir: "neg", periksa: "warn", cepat: "info" };

export type Aksi =
    | { jenis: "pilih"; ids: string[]; label: string }
    | { jenis: "sorot"; ids: string[]; label: string }
    | { jenis: "buka"; id: string; label: string }
    /** `ke` = isian potongan LPB yang dituju (klaim / pembelian); tanpa `ke` = isian tunggal CBD/NON_LPB, atau mengosongkan semua. */
    | { jenis: "potongan"; group: string; nilai: number; ke?: "klaim" | "pembelian"; label: string }
    | { jenis: "tanggal"; nilai: string; label: string }
    | { jenis: "jenisBayar"; group: string; nilai: "TRF" | "DF" | "VA"; label: string }
    | { jenis: "tautan"; href: string; label: string }
    | { jenis: "samakan"; nama: string; label: string }
    | { jenis: "perHalaman"; nilai: number; label: string };
/** `dicek`: peringatan yang bisa ditandai "sudah dicek" admin (POST /payments/saran/dicek); tersembunyi selama sidik datanya sama. */
export type Saran = { id: string; tingkat: Tingkat; judul: string; isi: string; aksi?: Aksi; aksiLain?: Aksi; dicek?: { kunci: string; sidik: string } };

/** Selisih di bawah ini = pembulatan, bukan beda tagihan. ponytail: ambang rupiah tetap; bila perlu per principal, jadikan setelan. */
export const SELISIH_MIN = 1_000;
const URUT: Record<Tingkat, number> = { blokir: 0, periksa: 1, cepat: 2 };
const urut = (x: Saran[]) => x.sort((a, b) => URUT[a.tingkat] - URUT[b.tingkat]);
const t = (v: unknown) => String(v ?? "").trim();
const nama = (r: Rekaman) => r.no_lpb || r.record_id;
const rp = (n: number) => `${n < 0 ? "−" : ""}Rp ${Math.abs(Math.round(n)).toLocaleString("id-ID")}`;
const daftar = (xs: string[], maks = 3) => xs.slice(0, maks).join(", ") + (xs.length > maks ? `, +${xs.length - maks} lainnya` : "");

const nilaiWin = (r: Rekaman) => { const w = typeof r.nilai_win === "number" ? r.nilai_win : angka(r.nilai_win_display ?? r.nilai_win); return w > 0 ? w : 0; };
const nilaiInv = (r: Rekaman) => { const v = angka(r.nilai_invoice); return v > 0 ? v : 0; };

/** Nilai WIN − nilai invoice (sama dengan kolom Selisih Accurate); undefined bila WIN belum ada (bukan selisih 100%). */
export function selisihWin(r: Rekaman): number | undefined {
    const win = nilaiWin(r);
    const inv = nilaiInv(r);
    return win > 0 && inv > 0 ? win - inv : undefined;
}

/** Nilai invoice cocok dengan WIN-nya sendiri: beda ≤ SELISIH_MIN atau ≤ 0,5% (pembulatan/harga, bukan tagihan lain). */
const cocok = (a: number, b: number) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(SELISIH_MIN, b * 0.005);
const STATUS_BUKA = ["draf", "siap", "ulang"];

/**
 * Invoice principal yang sama di ≥ 2 rekaman (owner 10 Des 2026: 24 dari 29 peringatan lama adalah alarm palsu). Tidak diributkan:
 * teks tanpa angka ("BELUM ADA", "BARANG TAD", "SUBDIST" = bukan nomor invoice), dan satu invoice untuk beberapa LPB yang nilai
 * invoicenya masing-masing cocok dengan WIN-nya sendiri (pengiriman bertahap; tiap LPB = faktur Accurate sendiri). Yang tersisa diberi
 * sebab spesifik: WIN sama persis (kemungkinan faktur ganda di Accurate; merah bila kembarannya sudah lunas/dibayar), nilai invoice =
 * total beberapa LPB, atau nilai invoice jauh dari WIN-nya; WIN belum ada = pesan umum.
 */
function saranKembar(k: string, rs: Rekaman[]): Saran | null {
    const s = saranKembarIsi(k, rs);
    // Sidik = rekaman + nilai WIN/invoice-nya: berubah (diperbaiki, rekaman baru/terhapus) -> peringatan tampil lagi walau pernah dicek.
    const sidik = rs.map((r) => `${r.record_id}=${Math.round(nilaiWin(r))}/${Math.round(nilaiInv(r))}`).sort().join(";"); // urutan kode, sama di semua peramban
    return s && { ...s, dicek: { kunci: s.id, sidik } };
}

function saranKembarIsi(k: string, rs: Rekaman[]): Saran | null {
    const inv = t(rs[0].invoice_no || rs[0].nomor_dokumen);
    const pr = t(rs[0].principle);
    if (rs.length < 2 || !/\d/.test(inv) || !rs.some((r) => STATUS_BUKA.includes(statusRekaman(r)))) return null;
    const sorot = (xs: Rekaman[], label: string): Aksi => ({ jenis: "sorot", ids: xs.map((r) => r.record_id), label });
    // 1) WIN sama persis di dua faktur Accurate berbeda = penerimaan yang sama terinput dua kali (bayar dobel).
    for (const r of rs) {
        const kembaran = rs.filter((x) => nilaiWin(r) > 0 && Math.abs(nilaiWin(x) - nilaiWin(r)) <= 1);
        if (kembaran.length < 2) continue;
        const dibayar = kembaran.find((x) => ["lunas", "transfer"].includes(statusRekaman(x)));
        return {
            id: `kembar:${k}`, tingkat: dibayar ? "blokir" : "periksa",
            judul: `Invoice ${inv} ${pr}: ${kembaran.length} LPB bernilai sama persis di Accurate (${rp(nilaiWin(r))}).`,
            isi: `${daftar(kembaran.map(nama))}${dibayar ? `; ${nama(dibayar)} sudah ${statusRekaman(dibayar) === "lunas" ? "lunas di Accurate" : "dibayar"}` : ""}. Kemungkinan faktur ganda di Accurate (penerimaan terinput dua kali). Cek dokumen fisik sebelum diajukan; bila ganda, hapus faktur kembarnya di Accurate lalu hapus rekamannya di sini.`,
            aksi: sorot(kembaran, `Tampilkan ${kembaran.length} rekaman`),
        };
    }
    // 2) Tiap LPB bernilai sesuai WIN-nya sendiri = satu invoice dipecah ke beberapa LPB (wajar).
    if (rs.every((r) => cocok(nilaiInv(r), nilaiWin(r)))) return null;
    // 3) Rekaman terbuka yang nilai invoicenya tidak cocok dengan WIN-nya sendiri (WIN diketahui).
    const salah = rs.find((r) => STATUS_BUKA.includes(statusRekaman(r)) && nilaiWin(r) > 0 && nilaiInv(r) > 0 && !cocok(nilaiInv(r), nilaiWin(r)));
    if (salah) {
        const lain = rs.filter((r) => r !== salah);
        const total = rs.reduce((a, r) => a + nilaiWin(r), 0);
        const buka: Aksi = { jenis: "buka", id: salah.record_id, label: `Buka ${nama(salah)}` };
        if (rs.every((r) => nilaiWin(r) > 0) && cocok(nilaiInv(salah), total)) {
            return {
                id: `kembar:${k}`, tingkat: "periksa", judul: `Nilai invoice ${nama(salah)} = total invoice ${inv} untuk ${rs.length} LPB.`,
                isi: `Terisi ${rp(nilaiInv(salah))} padahal nilai LPB ini di Accurate ${rp(nilaiWin(salah))}; ${rp(nilaiInv(salah) - nilaiWin(salah))} adalah bagian ${daftar(lain.map(nama))}. Isi nilai bagian LPB ini saja supaya tidak lebih bayar.`,
                aksi: buka,
            };
        }
        return {
            id: `kembar:${k}`, tingkat: "periksa", judul: `Nilai invoice ${nama(salah)} jauh dari nilainya di Accurate (invoice ${inv} ${pr}).`,
            isi: `Nilai invoice ${rp(nilaiInv(salah))}, di Accurate ${rp(nilaiWin(salah))}; invoice ${inv} juga dipakai ${daftar(lain.map(nama))}. Cek nomor atau nilai invoicenya.`,
            aksi: buka,
        };
    }
    // 4) WIN belum diketahui: pesan umum lama.
    return {
        id: `kembar:${k}`, tingkat: "periksa", judul: `Invoice ${inv} ${pr} tercatat ${rs.length}×.`,
        isi: `${daftar(rs.map(nama))}. Pastikan bukan tagihan yang sama sebelum diajukan; bila kembar, hapus salah satunya supaya tidak dibayar dua kali.`,
        aksi: sorot(rs, `Tampilkan ${rs.length} rekaman`),
    };
}

// ── Rekaman pembayaran ──
/**
 * Saran di layar Rekaman: kelompok principal + tanggal bayar pabrik yang siap (1-klik pilih), rekaman yang hanya kurang 1 isian, selisih WIN
 * signifikan sebelum masuk keranjang, invoice kembar, dan LPB terbuka yang fakturnya tidak ada di Accurate. `dipilih` = pilihan layar
 * (kelompok yang sudah terpilih utuh tidak ditawarkan); `dicek` = kunci -> sidik yang sudah ditandai dicek (GET /payments/data).
 */
export function saranRekaman(rows: Rekaman[], dipilih: ReadonlySet<string> = new Set(), dicek: Readonly<Record<string, string>> = {}): Saran[] {
    const out: Saran[] = [];
    const siap = rows.filter(bisaDiajukan);

    // Owner 16 Des 2026: LPB bertanda CBD di Accurate wajib punya pasangan CBD — satu saran per principal, sampai semuanya terhubung.
    const lepas = new Map<string, Rekaman[]>();
    const terlanjur = (r: Rekaman) => statusRekaman(r) === "diajukan" && tipeRekaman(r) === "LPB" && Boolean(t(r.accurate_cbd)) && t(r.accurate_status) !== "lunas";
    for (const r of rows) if (statusRekaman(r) === "cbd_lepas" || terlanjur(r)) lepas.set(t(r.principle), [...(lepas.get(t(r.principle)) ?? []), r]);
    for (const [pr, rs] of lepas) {
        const pasangan = rows.find((r) => cbdBerjalan(r) && t(r.principle).toUpperCase() === pr.toUpperCase());
        const lihat: Aksi = { jenis: "sorot", ids: rs.map((r) => r.record_id), label: `Tampilkan ${rs.length} LPB` };
        out.push({
            id: `cbd:${pr}`, tingkat: "periksa", judul: `${rs.length} LPB ${pr} bertanda CBD belum dihubungkan (${rp(rs.reduce((a, r) => a + nilaiWin(r), 0))}).`,
            isi: `${daftar(rs.map((r) => `${nama(r)} (${t(r.accurate_cbd)})`))}. Barangnya sudah dibayar di muka, jadi tidak bisa diajukan bayar. ${rs.some(terlanjur) ? `${daftar(rs.filter(terlanjur).map(nama))} terlanjur diajukan: minta Finance mengembalikannya dulu. ` : ""}${pasangan
                ? "Cocokkan tanggal CBD-nya lalu hubungkan." : "CBD-nya belum tercatat di aplikasi: tambahkan lewat Tambah manual (CBD), ajukan lewat Non Panin dengan keterangan \"sudah ditransfer\", lalu hubungkan."}`,
            ...(pasangan ? { aksi: { jenis: "buka", id: pasangan.record_id, label: `Buka CBD ${pr}` } as Aksi, aksiLain: lihat } : { aksi: lihat }),
        });
    }

    // LPB terbuka yang fakturnya TIDAK ADA di Accurate (dihapus, mis. faktur ganda, atau salah nomor): tidak bisa dilunasi otomatis.
    const hilang = rows.filter((r) => tipeRekaman(r) === "LPB" && t(r.accurate_status) === "tidak_ada" && STATUS_BUKA.includes(statusRekaman(r)));
    if (hilang.length) out.push({
        id: "tidak-ada", tingkat: "periksa", judul: `${hilang.length} LPB terbuka tidak ditemukan di Accurate.`,
        isi: `${daftar(hilang.map(nama))}. Faktur Pembeliannya tidak ada di Accurate (dihapus, mis. faktur ganda, atau salah nomor) sehingga tidak bisa dilunasi otomatis. Hapus rekamannya bila memang tidak ditagih, atau perbaiki nomornya.`,
        aksi: { jenis: "sorot", ids: hilang.map((r) => r.record_id), label: `Tampilkan ${hilang.length} rekaman` },
        dicek: { kunci: "tidak-ada", sidik: hilang.map((r) => r.record_id).sort().join(";") },
    });

    const kembar = new Map<string, Rekaman[]>();
    for (const r of rows) {
        if (t(r.accurate_status) === "tidak_ada") continue; // faktur sudah tidak ada di Accurate: bukan kembaran (lihat "tidak-ada")
        const inv = t(r.invoice_no || r.nomor_dokumen).toUpperCase().replace(/\s+/g, "");
        if (!inv) continue;
        const k = `${t(r.principle).toUpperCase()}|${inv}`;
        kembar.set(k, [...(kembar.get(k) ?? []), r]);
    }
    for (const [k, rs] of kembar) {
        const saran = saranKembar(k, rs);
        if (saran) out.push(saran);
    }

    const beda = siap.filter((r) => Math.abs(selisihWin(r) ?? 0) >= SELISIH_MIN);
    if (beda.length) out.push({
        id: "selisih", tingkat: "periksa", judul: `${beda.length} rekaman siap punya selisih dengan Accurate ≥ ${rp(SELISIH_MIN)}.`,
        isi: `${daftar(beda.map((r) => `${nama(r)} (${rp(selisihWin(r)!)})`))}. Cek retur/potongan sebelum masuk keranjang; potongan diisi di keranjang.`,
        aksi: { jenis: "sorot", ids: beda.map((r) => r.record_id), label: "Tampilkan yang berselisih" },
    });

    const hampir = rows.filter((r) => statusRekaman(r) === "draf" && !t(r.locked_reason) && kurangLengkap(r).length === 1);
    if (hampir.length) out.push({
        id: "hampir", tingkat: "cepat", judul: `${hampir.length} rekaman hanya kurang 1 isian untuk siap diajukan.`,
        isi: daftar(hampir.map((r) => `${nama(r)} (${kurangLengkap(r)[0]})`)),
        aksi: hampir.length === 1 ? { jenis: "buka", id: hampir[0].record_id, label: `Lengkapi ${nama(hampir[0])}` }
            : { jenis: "sorot", ids: hampir.map((r) => r.record_id), label: `Tampilkan ${hampir.length} rekaman` },
    });

    // Kelompok = principal + TANGGAL BAYAR PABRIK (tgl_pembayaran; owner 11 Des 2026), bukan jatuh tempo invoice: yang diajukan bersama adalah
    // yang dibayar pabrik di hari yang sama. Rekaman tanpa tanggal bayar pabrik tidak ditawarkan (tidak ditebak dari jatuh tempo invoice).
    const kelompok = new Map<string, Rekaman[]>();
    for (const r of siap) {
        const bayar = keYmd(r.tgl_pembayaran);
        if (!t(r.principle) || !bayar) continue;
        const k = `${t(r.principle)}|${bayar}`;
        kelompok.set(k, [...(kelompok.get(k) ?? []), r]);
    }
    const total = (rs: Rekaman[]) => rs.reduce((a, r) => a + (angka(r.nilai_invoice) || 0), 0);
    [...kelompok.values()]
        .filter((rs) => rs.length >= 2 && !rs.every((r) => dipilih.has(r.record_id)))
        .sort((a, b) => b.length - a.length || total(b) - total(a))
        .slice(0, 2)
        .forEach((rs) => out.push({
            id: `kelompok:${t(rs[0].principle)}|${keYmd(rs[0].tgl_pembayaran)}`, tingkat: "cepat",
            judul: `${rs.length} rekaman ${t(rs[0].principle)} tanggal bayar pabrik ${tanggalTampil(rs[0].tgl_pembayaran)} siap diajukan bersama.`,
            isi: `${rp(total(rs))} · ${[...new Set(rs.map(tipeRekaman))].join("/")}. Satu keranjang = satu rute (satu SPPD bila Bank Panin).`,
            aksi: { jenis: "pilih", ids: rs.map((r) => r.record_id), label: "Pilih kelompok ini" },
        }));
    // Sudah dicek admin dengan data yang sama persis = tidak ditampilkan lagi.
    return urut(out.filter((x) => !(x.dicek && dicek[x.dicek.kunci] === x.dicek.sidik)));
}

// ── Keranjang pengajuan ──
export type BarisKeranjang = {
    group_key: string; principle: string; total: number; gap?: number; potongan: number; jenis: string;
    /** Jenis VA: invoice yang No. VA-nya kosong/tidak sah (diisi per invoice di keranjang). */
    vaKurang?: number;
};
/** Rekening master per principal (rute Panin): undefined = belum/tidak bisa dicek; `kosong` = cocok tetapi nomor rekening kosong;
 *  `vaPerTransaksi` = master KETERANGAN "VA PER TRANSAKSI" (tujuan = No. VA tiap invoice, nomor master tidak dipakai). */
export type RekeningPrincipal = { cocok: boolean; kosong: boolean; vaPerTransaksi?: boolean } | undefined;

export function saranKeranjang({ baris, tanggal, hariIni, panin, rekening }: {
    baris: BarisKeranjang[]; tanggal: string; hariIni: string; panin: boolean; rekening: Record<string, RekeningPrincipal>;
}): Saran[] {
    const out: Saran[] = [];
    if (/^\d{4}-\d{2}-\d{2}$/.test(tanggal) && tanggal < hariIni) out.push({
        id: "tanggal", tingkat: "periksa", judul: `Tanggal bayar sudah lewat (${tanggalTampil(tanggal)}).`,
        isi: `Finance membuka tanggal hari ini (${tanggalTampil(hariIni)} WITA) dan hanya melihat pengajuan bertanggal sama; pengajuan ini tidak muncul di antrean hari ini.`,
        aksi: { jenis: "tanggal", nilai: hariIni, label: "Pakai hari ini (WITA)" },
    });
    for (const b of baris) {
        const usul = Math.min(-(b.gap ?? 0), b.total);
        // LPB: jenis potongan menentukan akun di Accurate, jadi admin yang memilih tujuannya (dua tombol), tidak ditebak.
        const isiUsul = (ke?: "klaim" | "pembelian"): Aksi => ({ jenis: "potongan", group: b.group_key, nilai: usul, ...(ke ? { ke } : {}), label: `Isi potongan ${ke ? `${ke} ` : ""}${rp(usul)}` });
        const lpb = b.group_key.endsWith("||LPB");
        if ((b.gap ?? 0) <= -SELISIH_MIN && b.potongan === 0) out.push({
            id: `potongan:${b.group_key}`, tingkat: "periksa", judul: `${b.principle}: potongan Rp 0 padahal nilai di Accurate lebih kecil ${rp(-(b.gap ?? 0))} dari invoice.`,
            isi: "Selisih negatif biasanya retur atau potongan principal. Isi potongan bila memang dipotong; biarkan 0 bila sudah dibereskan di invoice.",
            ...(lpb ? { aksi: isiUsul("klaim"), aksiLain: isiUsul("pembelian") } : { aksi: isiUsul() }),
        });
        const rek = rekening[b.principle];
        if (!panin) continue;
        if (b.jenis === "VA") {
            // VA: tujuan = No. VA tiap invoice (bukan nomor master); nominal persis per invoice.
            if ((b.vaKurang ?? 0) > 0) out.push({
                id: `va:${b.group_key}`, tingkat: "blokir", judul: `${b.principle}: ${b.vaKurang} invoice belum punya No. VA yang sah.`,
                isi: "Isi No. VA tiap invoice (8–30 digit, dari tagihan principal) di rincian di bawah; satu VA boleh untuk beberapa invoice. SPPD VA tanpa nomor ditolak.",
            });
            if (b.potongan > 0) out.push({
                id: `vapot:${b.group_key}`, tingkat: "blokir", judul: `${b.principle}: potongan tidak bisa dipakai untuk VA.`,
                isi: "Virtual account menagih nominal persis tiap invoice; potongan dibagi rata ke invoice sehingga nominal VA tidak cocok.",
                aksi: { jenis: "potongan", group: b.group_key, nilai: 0, label: "Kosongkan potongan" },
            });
            continue;
        }
        if (!rek?.cocok) continue;
        if (rek.vaPerTransaksi) {
            out.push({
                id: `vapt:${b.group_key}`, tingkat: "blokir", judul: `${b.principle} dibayar ke virtual account yang berbeda tiap transaksi.`,
                isi: `Jenis ${b.jenis || "kosong"} akan memakai nomor rekening master sebagai tujuan; pengajuannya ditolak. Pilih VA lalu isi No. VA setiap invoice.`,
                aksi: { jenis: "jenisBayar", group: b.group_key, nilai: "VA", label: "Ubah ke VA" },
            });
            continue;
        }
        if (rek.kosong && b.jenis === "TRF") out.push({
            id: `trf:${b.group_key}`, tingkat: "blokir", judul: `${b.principle}: nomor rekening kosong di master, jenis TRF.`,
            isi: "SPPD akan tercetak tanpa nomor rekening dan Bank Panin tidak bisa mentransfer; pengajuan ini ditolak. Lengkapi rekening di Format SPPD, atau pilih DF/VA bila memang tanpa rekening.",
            aksi: { jenis: "tautan", href: "/payments/sppd#rekening", label: "Buka data rekening" },
        });
        else if (rek.kosong && b.jenis === "DF") out.push({
            id: `dfva:${b.group_key}`, tingkat: "periksa", judul: `${b.principle}: ${b.jenis} tanpa nomor rekening.`,
            isi: "Baris Nomor Rekening di SPPD kosong untuk principal ini. Wajib dikonfirmasi saat mengajukan.",
        });
        else if (!rek.kosong && b.jenis === "DF") out.push({
            id: `jenis:${b.group_key}`, tingkat: "periksa", judul: `${b.principle}: jenis ${b.jenis}, padahal master punya nomor rekening.`,
            isi: "DF biasanya tanpa nomor rekening. Pastikan jenisnya bukan transfer biasa.",
            aksi: { jenis: "jenisBayar", group: b.group_key, nilai: "TRF", label: "Ubah ke TRF" },
        });
    }
    return urut(out);
}

// ── Format SPPD ──
export type LaporanCocok = { matched: unknown[]; unmatched: string[]; ambiguous: string[]; empty_rekening: Array<{ principle: string; reason?: string }> };

/** Kesehatan master rekening untuk halaman Format SPPD (blokir = pengajuan Bank Panin principal itu pasti ditolak server). */
export function saranFormatSppd(lap: LaporanCocok, perHalaman?: number): Saran[] {
    const out: Saran[] = [];
    if (lap.unmatched.length) out.push({
        id: "unmatched", tingkat: "blokir", judul: `${lap.unmatched.length} principal di rekaman tidak cocok dengan master rekening.`,
        isi: `${daftar(lap.unmatched)}. Pengajuan Bank Panin untuk principal ini ditolak sampai namanya disamakan.`,
        aksi: { jenis: "samakan", nama: lap.unmatched[0], label: `Samakan nama ${lap.unmatched[0]}` },
    });
    if (lap.ambiguous.length) out.push({
        id: "ambiguous", tingkat: "periksa", judul: `${lap.ambiguous.length} principal cocok dengan lebih dari satu rekening.`,
        isi: `${daftar(lap.ambiguous)}. Samakan nama persis dengan master supaya rekeningnya pasti.`,
        aksi: { jenis: "samakan", nama: lap.ambiguous[0], label: `Samakan nama ${lap.ambiguous[0]}` },
    });
    if (lap.empty_rekening.length) out.push({
        id: "kosong", tingkat: "periksa", judul: `${lap.empty_rekening.length} principal tanpa nomor rekening di master.`,
        isi: `${daftar(lap.empty_rekening.map((e) => e.principle))}. Hanya bisa diajukan dengan jenis DF/VA; TRF ditolak.`,
        aksi: { jenis: "tautan", href: "#rekening", label: "Lihat data rekening" },
    });
    if (perHalaman !== undefined && perHalaman > MUAT_HALAMAN_PERTAMA) out.push({
        id: "perHalaman", tingkat: "cepat", judul: `Halaman 1 hanya muat ±${MUAT_HALAMAN_PERTAMA} penerima bersama kepala surat.`,
        isi: `Dengan ${perHalaman} per halaman, penerima ke-${MUAT_HALAMAN_PERTAMA + 1} pindah sendiri ke halaman 2 sebelum batas manual, lalu halaman 3 mulai dari penerima ke-${perHalaman + 1}.`,
        aksi: { jenis: "perHalaman", nilai: MUAT_HALAMAN_PERTAMA, label: `Pakai ${MUAT_HALAMAN_PERTAMA} per halaman` },
    });
    return urut(out);
}

// ── Surat SPPD (pratinjau A4) ──
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

/** "2026-12-09" → "9 Desember 2026" (cermin format_id_date python_backend/shared.py). "" bila tidak terbaca. */
export function tanggalSurat(ymd: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
    return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${Number(m[3])} ${BULAN[Number(m[2]) - 1]} ${m[1]}` : "";
}

/** Tambah bulan seperti pandas DateOffset(months): tanggal dijepit ke akhir bulan (31 Agu + 6 = 28 Feb). */
export function tambahBulan(ymd: string, bulan: number): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
    if (!m) return "";
    const total = Number(m[1]) * 12 + Number(m[2]) - 1 + bulan;
    const y = Math.floor(total / 12), mo = total % 12;
    const akhir = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    return `${y}-${String(mo + 1).padStart(2, "0")}-${String(Math.min(Number(m[3]), akhir)).padStart(2, "0")}`;
}

// ponytail: daya muat halaman diukur dari PDF ekspor Word 16 untuk templat 24 Feb 2026 (Calibri 11, nama 1 baris): halaman 1 = 6
// penerima, halaman lanjutan ±10, blok penutup + tanda tangan ±3 penerima. Perkiraan, bukan tata letak; templat baru = ukur ulang.
export const MUAT_HALAMAN_PERTAMA = 6;
const MUAT_LANJUTAN = 10;
const PENUTUP = 3;

/** Perkiraan jumlah halaman cetak: alur Word (penerima tidak terbelah) + pindah halaman manual tiap `perHalaman` penerima. */
export function perkiraanHalaman(n: number, perHalaman: number): number {
    let halaman = 1, isi = 0, muat = MUAT_HALAMAN_PERTAMA;
    for (let i = 0; i < n; i++) {
        if ((i > 0 && i % perHalaman === 0) || isi >= muat) { halaman++; isi = 0; muat = MUAT_LANJUTAN; }
        isi++;
    }
    return isi + PENUTUP > muat ? halaman + 1 : halaman;
}

export type Penerima = { bank: string; rekening: string; penerima: string; jumlah: number };

const SINGKATAN_SURAT: Record<string, string> = Object.fromEntries([
    ...["PT", "CV", "UD", "URC", "PZ", "FKS", "HSBC", "CTBC", "CIMB", "BCA", "BNI", "BRI", "BTN", "BSI", "OCBC", "NISP", "UOB", "DBS", "MUFG", "VA", "DF", "ABC", "GT", "MT"].map((x) => [x, x]),
    ["TBK", "Tbk"], ["JPMORGAN", "JPMorgan"],
]);
/** Cermin nama_surat (python_backend/shared.py, owner 14 Des 2026): "BANK PERMATA" -> "Bank Permata"; huruf campuran = apa adanya. */
export function namaSurat(teks: string): string {
    const t = (teks ?? "").trim();
    if (!t || /[a-z]/.test(t)) return t;
    return t.replace(/[A-Z0-9][A-Z0-9'.]*/g, (w) => {
        const inti = w.replace(/\.+$/, ""); // "PT." tetap singkatan
        return SINGKATAN_SURAT[inti] ? SINGKATAN_SURAT[inti] + w.slice(inti.length) : w[0] + w.slice(1).toLowerCase();
    });
}
export type Surat = {
    tanggal: string; nomor: string; jaminan: string; jatuhTempo: string; halaman: number;
    penerima: Array<Penerima & { jumlahTeks: string; halaman: number }>;
};

/** Isi surat SPPD seperti tercetak (render_sppd_docx): tanggal Makassar, nomor, jaminan, jatuh tempo ("14 April 2027"), nama bank & penerima (namaSurat). */
export function suratSppd({ tanggal, nomor, jaminan, jatuhTempoBulan, perHalaman, penerima }: {
    tanggal: string; nomor: string; jaminan: string; jatuhTempoBulan: number; perHalaman: number; penerima: Penerima[];
}): Surat {
    let halaman = 1, isi = 0, muat = MUAT_HALAMAN_PERTAMA;
    const baris = penerima.map((p, i) => {
        if ((i > 0 && i % perHalaman === 0) || isi >= muat) { halaman++; isi = 0; muat = MUAT_LANJUTAN; }
        isi++;
        return { ...p, bank: namaSurat(p.bank), penerima: namaSurat(p.penerima), jumlahTeks: rp(p.jumlah), halaman };
    });
    return {
        tanggal: `Makassar, ${tanggalSurat(tanggal)}`, nomor, jaminan: tanggalSurat(jaminan),
        jatuhTempo: tanggalSurat(tambahBulan(tanggal, jatuhTempoBulan)), halaman: perkiraanHalaman(penerima.length, perHalaman), penerima: baris,
    };
}
