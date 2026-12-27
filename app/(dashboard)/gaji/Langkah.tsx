/*
 * Tujuan: Tombol langkah gaji dari diperiksa sampai terbayar (owner Q374-Q376, Q380). Hanya langkah yang diizinkan untuk akun itu dan cocok dengan keadaan orangnya; yang belum siap tidak ikut dan disebut jumlahnya.
 * Caller: ./Periode, ./Orang. Dependensi: POST langkah /api/gaji, lib/gaji/aturan. Main Functions: TombolLangkah (default), siapLangkah. Side Effects: HTTP. Tidak ada yang mengirim uang; pembayarannya tetap dilakukan di bank.
 */
"use client";

import { useState } from "react";
import { DialogIsian } from "@/app/(dashboard)/gudang/bersama";
import { Catatan, Tanggal, Tulis } from "@/app/(dashboard)/karyawan/bersama";
import { IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button } from "@/components/fiori/core";
import { LANGKAH, bolehLangkah, tertahan, type Langkah, type Masalah, type StatusGaji } from "@/lib/gaji/aturan";
import { tindak, type Dasar, type Hak } from "./bersama";

export type OrangLangkah = { karyawanId: string; nama: string; status: StatusGaji; bersih: number; masalah: readonly Masalah[]; tahan: string; penjelasan: string; usang: boolean };
const ISI: Record<Langkah, { judul: string; akibat: string; alasan?: string; bantu?: string }> = {
    periksa: { judul: "Tandai sudah diperiksa", akibat: "Sesudah ini menunggu disahkan. Bila datanya berubah lagi, gajinya kembali ke draf." },
    kembalikan: { judul: "Kembalikan ke draf", akibat: "Penyusun gaji membetulkannya, lalu diperiksa lagi.", alasan: "Apa yang perlu dibetulkan" },
    sahkan: { judul: "Sahkan", akibat: "Sesudah disahkan angkanya tidak berubah lagi. Yang ternyata salah dibetulkan sebagai koreksi di gajian berikutnya.", bantu: "Wajib diisi bila Anda sendiri yang menghitung, memeriksa, atau menerima salah satunya." },
    siapkan: { judul: "Nyatakan siap dibayarkan", akibat: "Slipnya langsung bisa dibuka karyawannya di Halaman Saya." },
    bayar: { judul: "Mulai pembayaran", akibat: "Aplikasi tidak mengirim uang. Ini menandai bahwa transfernya sedang dikerjakan di bank." },
    kirim: { judul: "Tandai sudah dikirim ke bank", akibat: "Tandai terbayar sesudah bank menyatakan berhasil." },
    terbayar: { judul: "Tandai terbayar", akibat: "Insentif yang ikut di gaji ini juga tercatat lunas di Insentif Sales." },
    gagal: { judul: "Tandai gagal", akibat: "Pembayarannya bisa dimulai lagi sesudah masalahnya selesai.", alasan: "Kenapa gagal" },
};
const URUT: readonly Langkah[] = ["periksa", "sahkan", "siapkan", "bayar", "kirim", "terbayar", "gagal", "kembalikan"];
/** Mundur dan gagal selalu menyebut orangnya, jadi harus dipilih dulu. */
const DIPILIH: readonly Langkah[] = ["kembalikan", "gagal"];
/** `bersama` = ada kesalahan yang mengenai semua orang (Q376). `adaSama` = hitungan aplikasi sudah dinyatakan sama dengan hitungan perusahaan (Q372). */
export type SyaratLangkah = { adaSama: boolean; bersama: readonly string[] };
export const siapLangkah = (l: Langkah, o: OrangLangkah, s: SyaratLangkah) => bolehLangkah(l, o.status) && (l !== "siapkan" || s.adaSama) && (!["periksa", "sahkan"].includes(l) || (!s.bersama.length && !o.usang && !o.tahan && !tertahan(o.masalah) && (!o.masalah.length || Boolean(o.penjelasan))));

/** `dipilih` = orang-orang ini dicentang satu per satu, bukan seluruh daftar. */
export default function TombolLangkah({ rows, dipilih, syarat, hak, hariIni, periodeId, jaga, onJadi }: { rows: readonly OrangLangkah[]; dipilih: boolean; syarat: SyaratLangkah; hak: Hak; hariIni: string; periodeId: string; jaga: Dasar["jaga"]; onJadi: (teks: string) => void }) {
    const [l, setL] = useState<Langkah | null>(null), ada = URUT.filter((x) => hak[LANGKAH[x].izin] && (dipilih || !DIPILIH.includes(x))).map((x) => ({ x, siap: rows.filter((o) => siapLangkah(x, o, syarat)) })).filter((y) => y.siap.length), kini = l ? rows.filter((o) => siapLangkah(l, o, syarat)) : [];
    return (
        <>
            {ada.map(({ x, siap }) => <Button key={x} variant={x === ada[0].x && !DIPILIH.includes(x) ? "primary" : "secondary"} onClick={() => setL(x)}>{ISI[x].judul}{rows.length > 1 || !dipilih ? ` (${angka(siap.length)})` : ""}</Button>)}
            {l && <Dialog l={l} rows={kini} lain={rows.filter((o) => bolehLangkah(l, o.status)).length - kini.length} periodeId={periodeId} hariIni={hariIni} jaga={jaga} onTutup={() => setL(null)} onJadi={(t) => { setL(null); onJadi(t); }} />}
        </>
    );
}
function Dialog({ l, rows, lain, periodeId, hariIni, jaga, onTutup, onJadi }: { l: Langkah; rows: readonly OrangLangkah[]; lain: number; periodeId: string; hariIni: string; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: (teks: string) => void }) {
    const semula = { alasan: "", rujukan: "", tanggal: hariIni }, [f, setF] = useState(semula), x = ISI[l], bayar = l === "terbayar";
    return (
        <DialogIsian jaga={jaga} terisi={f.alasan !== "" || f.rujukan !== ""} open onClose={onTutup} title={`${x.judul}: ${rows.length === 1 ? rows[0].nama : `${angka(rows.length)} orang`}?`} description={x.akibat} confirmLabel={x.judul} cancelLabel="Kembali" tone={l === "gagal" ? "negative" : "primary"}
            facts={[["Yang diterima", uang(rows.reduce((n, o) => n + o.bersih, 0))], ...(rows.length > 1 && rows.length <= 5 ? [["Orangnya", rows.map((o) => o.nama).join(", ")] as [string, string]] : []), ...(lain > 0 ? [["Belum bisa ikut", `${angka(lain)} orang`] as [string, string]] : [])]}
            confirmDisabled={!rows.length ? "Tidak ada yang bisa dilanjutkan" : x.alasan && !f.alasan.trim() ? `Isi: ${x.alasan.toLowerCase()}` : bayar && !f.tanggal ? "Isi tanggal bayarnya" : bayar && !f.rujukan.trim() ? "Isi nomor bukti transfernya" : undefined}
            onConfirm={async () => { await tindak("langkah", { periodeId, langkah: l, ids: rows.map((o) => o.karyawanId), alasan: f.alasan, ...(bayar ? { tanggal: f.tanggal, rujukan: f.rujukan } : {}) }); onJadi(`${x.judul}: ${rows.length === 1 ? rows[0].nama : `${angka(rows.length)} orang`}. Sudah tercatat.`); }}>
            {bayar && <><Tanggal label="Tanggal bayar" sampai={hariIni} nilai={f.tanggal} onUbah={(tanggal) => setF({ ...f, tanggal })} /><Tulis label="Nomor bukti atau keterangan transfer" maks={120} nilai={f.rujukan} onUbah={(rujukan) => setF({ ...f, rujukan })} /></>}
            {(x.alasan || x.bantu) && <IsianPanjang label={x.alasan ?? "Alasan"} required={Boolean(x.alasan)} help={x.bantu} maks={300} nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} />}
            {lain > 0 && <Catatan>Yang belum bisa ikut masih tertahan, belum dijelaskan, atau datanya berubah sejak dihitung.</Catatan>}
        </DialogIsian>
    );
}
