/*
 * Tujuan: Bagian yang dipakai semua layar Manajemen: baca dan kirim, angka yang bisa disamarkan (owner Q337), keterangan sampai kapan datanya, tombol tanya SuPer AI, dan batang pembanding.
 * Caller: ./Manajemen dan semua bagiannya. Dependensi: GET|POST /api/manajemen, components/fiori, components/super-ai/buka. Main Functions: useManajemen, tindak, useSamar, SampaiKapan, TanyaAi, BatangSebab, bandingkan. Side Effects: HTTP.
 */
"use client";

import { createContext, useCallback, useContext } from "react";
import { POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { naik, persen } from "@/app/(dashboard)/profil-principal/bersama";
import { Button, MessageStrip } from "@/components/fiori/core";
import { useLoad } from "@/components/fiori/interactive";
import { bukaSuperAi } from "@/components/super-ai/buka";
import { samarkan, uangTeks } from "@/lib/manajemen/aturan";
import type { Kepala } from "@/lib/manajemen/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";

const URL_M = "/api/manajemen";
export const BAGIAN = { ringkas: "Ringkasan", semua: "Setiap bagian", laba: "Laba", perkiraan: "Perkiraan penjualan", anggaran: "Anggaran", keputusan: "Keputusan", simulasi: "Simulasi", atur: "Batas untung" } as const;
export type Bagian = keyof typeof BAGIAN;
export type Hak = { lihat: boolean; catat: boolean; setuju: boolean; atur: boolean; id: string };
export type Tujuan = { bagian: Bagian; periode?: string; tingkat?: string; cari?: string };
/** `kabar` = pesan berhasil. `buka` = pindah bagian, ditanya dulu bila ada isian yang belum disimpan. `ingat` = pilihan di dalam bagian ikut di alamat dan di favorit; masa kosong berarti selalu yang terbaru. */
export type Dasar = { kabar: (teks: string) => void; jaga: Jaga; buka: (t: Tujuan) => void; ingat: (t: Omit<Tujuan, "bagian">) => void };
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_M, { aksi, ...isi });
export function useManajemen<T>(kueri: Record<string, string>) {
    const k = new URLSearchParams(kueri).toString();
    return useLoad(useCallback(() => baca(`${URL_M}?${k}`, (j) => j as unknown as T, "Data manajemen gagal dimuat."), [k]), { pertahankan: true });
}
export const angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });
export const bulanTeks = (k: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${k}-01T00:00:00Z`));
export { naik, persen };

export const Samar = createContext(false);
const TUTUP = "•••";
/** Yang isinya selalu angka asli tidak dibuka selama layar disamarkan. */
export const SAMAR_DULU = "Tampilkan angkanya dulu";
/** Nominal, persen untung, dan nama toko diganti titik selama layar disamarkan. Naik atau turunnya tetap terbaca. */
export function useSamar() {
    const s = useContext(Samar);
    return { samar: s, uang: (n: number | null | undefined) => (n === null || n === undefined ? "-" : s ? `Rp\u00a0${TUTUP}` : uangTeks(n)), bagian: (n: number | null) => (s && n !== null ? `${TUTUP}%` : n !== null && n < 0 ? persen(n).replace("-", "\u2212") : persen(n)), nama: (n: string) => (s ? "Nama disamarkan" : n), /** Kalimat dan tulisan orang: nominal dan persennya saja yang ditutup. */ teks: (t: string) => (s ? samarkan(t) : t),
        /** Perubahan untung: tandanya ditulis, supaya terbaca tanpa warna. */ ubah: (n: number) => (s ? (n < 0 ? `\u2212${TUTUP}` : `+${TUTUP}`) : `${n < 0 ? "" : "+"}${uangTeks(n)}`) };
}
/** Tombol yang isinya menuntut angkanya terbaca, misalnya menyetujui: mati selama layar disamarkan. */
export const useTertutup = () => (useContext(Samar) ? { disabled: true, disabledReason: SAMAR_DULU } : {});
/** Naik atau turun berapa persen; pembanding yang nol atau rugi tidak menghasilkan persen yang berarti. */
export const bandingkan = (kini: number, dulu: number | null | undefined) => (dulu === null || dulu === undefined ? "Belum ada pembanding" : dulu <= 0 ? (kini > dulu ? "Naik" : kini < dulu ? "Turun" : "Tetap") : naik(kini / dulu - 1));

export function SampaiKapan({ k }: { k: Kepala }) {
    const { uang } = useSamar(), beda = k.cocok?.akun.filter((x) => Math.abs(x.accurate - x.kita) >= 1000) ?? [];
    if (!k.sampai) return <MessageStrip tone="info" title="Jurnal Accurate masih dibaca.">Angkanya muncul sesudah hari pertama selesai dibaca. {angka(k.belumHari)} hari masih menunggu.</MessageStrip>;
    return <>
        <p className="fi-small fi-muted" style={{ margin: 0 }}>Data Accurate sampai {tanggalWita(k.sampai)}, dihitung {k.pada ? waktuWita(k.pada) : "belum diketahui"}.{k.cocok && !beda.length ? ` Perubahan saldo penjualan, retur, diskon, dan harga pokok sejak ${tanggalWita(k.cocok.dari)} sama dengan Accurate.` : ""}</p>
        {k.belumHari > 0 && <MessageStrip tone="info" title="Belum semua hari terbaca.">{angka(k.belumHari)} hari sejak September masih menunggu dibaca dari Accurate, jadi angkanya masih bisa bertambah.</MessageStrip>}
        {k.belumFaktur > 0 && <MessageStrip tone="info" title={`${angka(k.belumFaktur)} faktur belum ikut dihitung.`}>Rinciannya belum tersimpan di sini atau belum sama dengan Accurate. Diambil lagi sendiri setiap jurnalnya dibaca. Faktur uang muka dan yang harganya termasuk PPN tidak dihitung di sini.</MessageStrip>}
        {beda.length > 0 && <MessageStrip tone="warn" title="Belum sama dengan Accurate.">Perubahan saldo sejak {tanggalWita(k.cocok!.dari)}: {beda.map((x) => `akun ${x.akun} di Accurate ${uang(x.accurate)}, di sini ${uang(x.kita)}`).join("; ")}.</MessageStrip>}
    </>;
}
/** Pertanyaannya sudah memuat bagian dan masa yang sedang dibuka, jadi tidak perlu diketik ulang (Q338). */
export const TanyaAi = ({ tanya, children = "Tanya SuPer AI" }: { tanya: string; children?: string }) => <Button variant="tertiary" disabled={useContext(Samar)} disabledReason={SAMAR_DULU} onClick={(e) => bukaSuperAi({ tanya, kembali: e.currentTarget })}>{children}</Button>;

export type Batang = { kunci: string; nama: string; nilai: number; ket?: string };
/** Yang menambah untung ke kanan, yang mengurangi ke kiri, dari satu garis tengah. Nilainya selalu tertulis. */
export function BatangSebab({ rows, label }: { rows: readonly Batang[]; label: string }) {
    const { ubah } = useSamar(), maks = Math.max(1, ...rows.map((r) => Math.abs(r.nilai)));
    return <ul aria-label={label} style={{ ...POLOS, display: "grid", gap: 14 }}>{rows.map((r) => (
        <li key={r.kunci} style={{ display: "grid", gap: 6 }}>
            <span style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}><span>{r.nama}</span><b className="fi-tnum" style={{ whiteSpace: "nowrap" }}>{ubah(r.nilai)}</b></span>
            <span aria-hidden style={{ position: "relative", height: 8, borderRadius: 4, background: "var(--surface-2)" }}>
                <i style={{ position: "absolute", top: 0, bottom: 0, [r.nilai < 0 ? "right" : "left"]: "50%", width: `${(Math.abs(r.nilai) / maks) * 50}%`, minWidth: r.nilai ? 2 : 0, background: r.nilai < 0 ? "var(--neg-solid)" : "var(--pos-solid)", borderRadius: r.nilai < 0 ? "4px 0 0 4px" : "0 4px 4px 0" }} />
                <i style={{ position: "absolute", top: -3, bottom: -3, left: "50%", width: 1, background: "var(--ink-subtle)" }} />
            </span>
            {r.ket && <span className="fi-small fi-muted">{r.ket}</span>}
        </li>))}</ul>;
}
