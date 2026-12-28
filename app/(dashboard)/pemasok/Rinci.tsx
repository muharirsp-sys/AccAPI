/*
 * Tujuan: Satu pemasok (owner Q478-Q491): datanya, hubungan dengan Accurate, rekening yang disahkan, penilaian yang bisa ditelusuri, harga barang, pembelian kantor, dokumen, dan riwayatnya.
 * Caller: ./Pemasok. Dependensi: GET ?bagian=rinci /api/pemasok, ./Isian, ./Usulan. Main Functions: Rinci (default). Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Catatan } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris } from "@/app/(dashboard)/tutup-buku/bersama";
import { LencanaBeli, Riwayat, angka, uang } from "@/app/(dashboard)/umum/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { JENIS_DOKUMEN, STATUS_DOKUMEN } from "@/lib/dokumen/aturan";
import { ARTI_STATUS, BENTUK, KELOMPOK_PEMASOK, NAIK_PERSEN, STATUS_PEMASOK, perluPeriksa, persen, tahanBeli, type LangkahUsul } from "@/lib/pemasok/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import type { StatusBeli } from "@/lib/umum/aturan";
import { LencanaPemasok, usePemasok, type Dasar, type IsiRinci, type Usul } from "./bersama";
import { FormPemasok, FormRekening, FormStatus, FormUlang } from "./Isian";
import { PutusUsul, SatuUsul } from "./Usulan";

type Di = { jenis: "ubah" | "status" | "rekening" | "ulang" } | { jenis: "putus"; u: Usul; langkah: LangkahUsul };
export default function Rinci({ id, kabar, jaga, buka, onKembali }: Dasar & { id: string; onKembali: () => void }) {
    const [load, ulang] = usePemasok<IsiRinci>({ bagian: "rinci", id }), d = load.data, [di, setDi] = useState<Di | null>(null);
    if (!d) return load.status === "galat" ? <><Tunggu load={load} ulang={ulang} label="Pemasok" /><Button onClick={onKembali}>Kembali ke daftar</Button></> : <Tunggu load={load} ulang={ulang} label="Pemasok" />;
    const { p, hak } = d, tutup = () => setDi(null), form = { jaga, onTutup: tutup, onJadi: (t: string) => { tutup(); kabar(t); ulang(); } }, ubah = !p.gabungKe, periksa = perluPeriksa(p), tunggu = d.usul.some((u) => u.jenis === "periksa" && u.status === "menunggu"), kurang = p.daftarSyarat.filter((s) => s.wajib && !p.syarat.includes(s.nama));
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" onClick={onKembali}>Kembali ke daftar</Button></span>
            <Tunggu load={load} ulang={ulang} label="Pemasok" />
            {p.gabungKe && <MessageStrip tone="info" title="Sudah digabung.">Riwayatnya ada di <a href={`/pemasok?bagian=daftar&id=${p.gabungKe}`} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); buka({ bagian: "daftar", id: p.gabungKe! }); }}>{p.gabungNama}</a>.</MessageStrip>}
            {!p.gabungKe && tahanBeli(p.status) && <MessageStrip tone="warn" title={`${STATUS_PEMASOK[p.status]}.`}>{ARTI_STATUS[p.status]}{periksa && (tunggu ? " Sedang menunggu diperiksa ulang." : " Bisa dipakai sesudah diperiksa ulang dan disahkan.")} {p.statusKet}</MessageStrip>}
            <Section title={`${p.kode} ${p.nama}`} subtitle={<LencanaPemasok s={p.status} />} actions={ubah && hak.kelola ? <Button onClick={() => setDi({ jenis: "ubah" })}>Ubah data</Button> : undefined}>
                <div className="fi-sect-in">
                    <KeyValues align="start" items={[["Kelompok", KELOMPOK_PEMASOK[p.kelompok]], ["Bentuk usaha", BENTUK[p.bentuk]], ["Yang dihubungi", [p.kontak, p.telepon, p.email].filter(Boolean).join(", ") || "Belum diisi"], ["NPWP", p.npwp || "Belum diisi"], ["Alamat", p.alamat || "Belum diisi"], ["Diperiksa", p.sah ? `${p.sah}, ${tanggalWita(p.sahPada)}` : d.accurate.length ? "Berasal dari Accurate" : "Belum diperiksa"], ["Belum lengkap", kurang.map((s) => s.nama).join(", ") || "Tidak ada"], ...(p.asal.length ? [["Termasuk", p.asal.join(", ")] as [string, string]] : [])]} />
                    {p.ket && <Catatan>{p.ket}</Catatan>}
                    {ubah && (hak.kelola || hak.sahkan) && <span className="fi-btnrow fi-btnrow--teks">{hak.kelola && <Button onClick={() => setDi({ jenis: "rekening" })}>Usulkan rekening</Button>}{hak.kelola && periksa && !tunggu && <Button onClick={() => setDi({ jenis: "ulang" })}>Ajukan pemeriksaan ulang</Button>}{hak.sahkan && !periksa && <Button variant="tertiary" onClick={() => setDi({ jenis: "status" })}>Ubah keadaan</Button>}</span>}
                </div>
            </Section>
            {d.usul.length > 0 && <Section title="Usulan"><ul style={POLOS}>{d.usul.map((u) => <SatuUsul key={u.id} u={u} hak={hak} asal={u.pemasokId !== p.id} onPutus={(langkah) => setDi({ jenis: "putus", u, langkah })} />)}</ul></Section>}
            <Section title="Rekening yang disahkan" subtitle="Catatan pemeriksaan, bukan rekening pembayaran di SPPD">{d.rekening.length ? <ul style={POLOS}>{d.rekening.map((r) => (
                <Baris key={r.id} judul={`${r.bank} ${r.nomor}`} ket={`Atas nama ${r.atasNama}, ${r.selesai ? `dipakai ${tanggalWita(r.mulai)} sampai ${tanggalWita(r.selesai)}` : `mulai ${tanggalWita(r.mulai)}`}`} lencana={r.selesai ? <StatusBadge tone="neu">Sudah diganti</StatusBadge> : r.diAccurate === false ? <StatusBadge tone="warn">Berbeda dengan Accurate</StatusBadge> : undefined}><Catatan>Diusulkan {r.pengusul}, diperiksa {r.pemeriksa ?? "belum ada"}.</Catatan></Baris>))}</ul> : <EmptyState title="Belum ada rekening yang disahkan" message="Rekening yang diusulkan dan disahkan orang lain tampil di sini beserta buktinya." />}</Section>
            <Section title="Di Accurate" subtitle={d.accurate.length ? undefined : "Belum terdaftar di sana"}>{d.accurate.length ? <ul style={POLOS}>{d.accurate.map((x) => (
                <Baris key={x.no} judul={`${x.no} ${x.nama}`} ket={[x.kategori, x.cabang, x.hariBayar !== null && `dibayar ${angka(x.hariBayar)} hari`].filter(Boolean).join(", ")} lencana={x.hilang ? <StatusBadge tone="neg">Sudah tidak ada</StatusBadge> : x.berhenti ? <StatusBadge tone="neu">Dihentikan</StatusBadge> : undefined}>
                    <Catatan>{[x.npwp && `NPWP ${x.npwp}`, x.telepon, x.alamat].filter(Boolean).join(". ") || "NPWP, telepon, dan alamatnya belum diisi di Accurate."}</Catatan>
                    <Catatan>{x.bank.length ? `Rekening: ${x.bank.map((b) => `${b.bank} ${b.nomor}${b.atasNama ? ` atas nama ${b.atasNama}` : ""}`).join("; ")}` : "Rekeningnya belum diisi di Accurate."}</Catatan>
                </Baris>))}</ul> : <EmptyState title="Belum ada di Accurate" message="Pemasok yang dibayar lewat faktur pembelian didaftarkan di Accurate, lalu hubungannya muncul sendiri." />}</Section>
            <Penilaian d={d} />
            {d.harga && d.harga.length > 0 && <Harga rows={d.harga} />}
            {d.beli.length > 0 && <Section title="Pembelian kantor" subtitle={`${angka(d.beli.length)} pembelian`}><ul style={POLOS}>{d.beli.map((b) => <Baris key={b.id} judul={b.barang || b.nomor} ket={[b.nomor, waktuWita(b.pada).slice(0, 10), b.datang && `datang ${tanggalWita(b.datang)}`].filter(Boolean).join(", ")} lencana={<LencanaBeli s={b.status as StatusBeli} />}><Catatan>{uang(b.nilai)}{b.nilai !== b.disetujui ? `, disetujui ${uang(b.disetujui)}` : ""}. {b.tawaran > 1 ? `Dibandingkan ${angka(b.tawaran)} penawaran.` : "Tanpa penawaran pembanding."}{b.ulang ? ` ${b.ulang}` : ""}</Catatan></Baris>)}</ul></Section>}
            <Section title="Dokumen" subtitle={d.dokumen.length ? `${angka(d.dokumen.length)} dokumen` : undefined}>{d.dokumen.length ? <ul style={POLOS}>{d.dokumen.map((x) => <Baris key={x.id} judul={x.judul} ket={[x.nomor, JENIS_DOKUMEN[x.jenis], x.sampai ? `berlaku sampai ${tanggalWita(x.sampai)}` : x.tanpaBatas && "tanpa batas waktu"].filter(Boolean).join(", ")} lencana={x.status === "berlaku" ? undefined : <StatusBadge tone={x.status === "diterima" ? "warn" : "neu"}>{STATUS_DOKUMEN[x.status]}</StatusBadge>}><span className="fi-btnrow fi-btnrow--teks"><a className="fi-btn fi-btn--tertiary" href={`/dokumen?bagian=daftar&id=${x.id}`} aria-label={`Buka dokumen ${x.nomor}`}>Buka dokumen</a></span></Baris>)}</ul> : <EmptyState title="Belum ada dokumen" message={d.bukaDokumen ? "Kontrak dan surat pemasok ini dicatat di menu Dokumen, dengan nama pemasoknya dipilih di sana." : "Kontrak dan surat pemasok ini dicatat petugas dokumen."} />}</Section>
            <Riwayat rows={d.jejak} title="Riwayat perubahan" />
            {di?.jenis === "ubah" && <FormPemasok p={p} terkunci={d.accurate.length > 0} {...form} />}
            {di?.jenis === "status" && <FormStatus p={p} {...form} />}
            {di?.jenis === "ulang" && <FormUlang p={p} {...form} />}
            {di?.jenis === "rekening" && <FormRekening p={p} rekening={d.rekening} hariIni={d.hariIni} {...form} />}
            {di?.jenis === "putus" && <PutusUsul u={di.u} langkah={di.langkah} {...form} />}
        </div>
    );
}
/** Setiap ukuran menyebut banyaknya yang dinilai dan bisa dibuka sampai transaksinya (Q488). */
function Penilaian({ d }: { d: IsiRinci }) {
    const { kirim, aset } = d.telusur, dasar: Record<string, { kunci: string; judul: string; ket: string; baik: boolean }[]> = {
        waktu: [...kirim.waktu.map((x) => ({ kunci: `p${x.nomor}`, judul: x.nomor, ket: x.ket, baik: x.baik })), ...d.beli.filter((b) => b.status === "datang" && b.perlu).map((b) => ({ kunci: b.id, judul: b.nomor, ket: `Dibutuhkan ${tanggalWita(b.perlu)}, datang ${tanggalWita(b.datang)}`, baik: b.datang! <= b.perlu! }))],
        jumlah: kirim.jumlah.map((x) => ({ kunci: x.nomor, judul: x.nomor, ket: x.ket, baik: x.baik })), harga: d.beli.filter((b) => b.status === "datang").map((b) => ({ kunci: b.id, judul: b.nomor, ket: b.ulang || "Sesuai yang disetujui", baik: b.ulang === "" })), rusak: aset.map((x) => ({ kunci: x.kode, judul: `${x.kode} ${x.nama}`, ket: `${angka(x.rusak)} laporan rusak`, baik: false })),
    };
    return (
        <Section title="Penilaian" subtitle="Setahun terakhir, dihitung dari transaksinya">{d.ukuran.length ? <ul style={POLOS}>{d.ukuran.map((u) => { const isi = [...dasar[u.kunci]].sort((x, y) => Number(x.baik) - Number(y.baik)); return (
            <Baris key={u.kunci} judul={u.label} ket={u.ket} lencana={<b className="fi-tnum">{persen(u)}%</b>}>
                <Catatan>{angka(u.baik)} dari {angka(u.semua)}{u.semua < 5 ? ". Jumlahnya masih sedikit, jadi belum bisa dijadikan patokan." : "."}</Catatan>
                {isi.length > 0 && <details><summary>Lihat transaksinya</summary><ul className="fi-titik">{isi.slice(0, 30).map((x) => <li key={x.kunci}>{x.judul}: {x.ket}</li>)}</ul>{isi.length > 30 && <Catatan>Ditampilkan 30 dari {angka(isi.length)}, yang bermasalah lebih dulu.</Catatan>}</details>}
            </Baris>); })}</ul> : <EmptyState title="Belum ada yang bisa dinilai" message="Penilaian muncul sesudah ada pesanan yang selesai, pembelian kantor yang datang, atau aset dari pemasok ini." />}</Section>
    );
}
/** Harga dari barang datang di Accurate, sebelum potongan principal. */
function Harga({ rows }: { rows: NonNullable<IsiRinci["harga"]> }) {
    const [naik, setNaik] = useState(false), jauh = rows.filter((r) => r.jauh), pakai = naik ? jauh : rows, { tampil, lagi } = useSebagian(pakai, String(naik));
    return (
        <Section title="Harga beli barang" subtitle={`${angka(rows.length)} barang, dari barang datang di Accurate`}>
            {jauh.length > 0 && <div className="fi-sect-in"><label className="fi-check"><input type="checkbox" checked={naik} onChange={(e) => setNaik(e.target.checked)} /> Hanya yang naik {NAIK_PERSEN}% atau lebih ({angka(jauh.length)})</label></div>}
            <ul style={POLOS}>{tampil.map((r) => (
                <Baris key={r.no} judul={r.nama} ket={`${r.no}, terakhir ${tanggalWita(r.akhir.tanggal)} di ${r.akhir.nomor}`} lencana={<b className="fi-tnum">{uang(Math.round(r.akhir.harga))}</b>}>
                    <Catatan>{r.biasa === null ? "Belum ada cukup pembelian untuk dibandingkan." : `Biasanya ${uang(Math.round(r.biasa))}${r.naik ? `, ${r.naik > 0 ? "naik" : "turun"} ${angka(Math.abs(r.naik))}%` : ", tidak berubah"}.`}</Catatan>
                    {r.terakhir.length > 1 && <details><summary>Lihat {angka(r.terakhir.length)} pembelian terakhir</summary><ul className="fi-titik">{r.terakhir.map((t) => <li key={t.nomor}>{tanggalWita(t.tanggal)}, {t.nomor}: {uang(Math.round(t.harga))}</li>)}</ul></details>}
                </Baris>))}</ul>
            {lagi}
        </Section>
    );
}
