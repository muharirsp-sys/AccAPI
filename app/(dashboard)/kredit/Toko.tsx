/*
 * Tujuan: Piutang satu toko di semua principal (owner Q1061, Q1062), hanya untuk Credit Control: keadaan tiap divisi, nota yang lewat batas, kebiasaan bayar, dan pengajuan sebelumnya.
 *   Rupiah antardivisi hanya dijumlahkan untuk kelompok toko yang sudah disahkan.
 * Caller: ./Kredit. Dependensi: GET /api/kredit, lib/kredit, components/fiori. Main Functions: DaftarToko, RinciToko, PosisiDivisi, teksBatas. Side Effects: HTTP baca.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, DaftarNilai, EmptyState, FlexibleColumnLayout, ListItem, Section, StatusBadge } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { bacaKredit } from "@/components/order/PeriksaKredit";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { SEBAB, SEBAB_DIVISI, STATUS, nomorRef, type Batas } from "@/lib/kredit/aturan";
import type { BarisToko, PosisiDivisi as Posisi, RinciToko as DataToko } from "@/lib/kredit/db";
import { rupiah } from "@/lib/promo-ui";
import { tanggalWita, waktuWita } from "@/lib/tampil";

export const teksBatas = (b: Batas) => [b.hari !== null && `${b.hari} hari`, b.nominal !== null && rupiah(b.nominal)].filter(Boolean).join(", ") || "tidak dibatasi";
const teksKeadaan = (d: Posisi) => (d.sebab.length ? d.sebab.map((s) => SEBAB_DIVISI[s]).join(", ") : d.piutang > 0 ? "Dalam batas" : "Tidak ada piutang");
export function PosisiDivisi({ divisi, utama }: { divisi: readonly Posisi[]; /** Kode pelanggan order yang sedang diperiksa. */ utama?: string }) {
    return <DaftarNilai label="Piutang per principal" items={divisi.map((d) => ({ key: d.no, nama: `${d.divisi || d.no}${d.no === utama ? " (order ini)" : ""}${d.nonaktif ? " (nonaktif)" : ""}`, nilai: rupiah(d.piutang), nada: d.berat ? "neg" : undefined,
        ket: <>{teksKeadaan(d)}{d.umur !== null && `, nota tertua ${d.umur} hari`}.{!d.sebab.includes("ditahan") && ` Batas ${teksBatas(d.batas)}.`}{d.npl && " Bisa termasuk nota NPL yang tidak menahan order."}</>, ketNilai: d.lewat > 0 ? `lewat ${rupiah(d.lewat)}` : undefined }))} />;
}

export function RinciToko({ no, aksi, utama }: { no: string; aksi?: ReactNode; utama?: string }) {
    const [load, ulang] = useLoad(useCallback(() => bacaKredit<{ toko: DataToko }>({ bagian: "rinci", no }), [no])), [semua, setSemua] = useState(false), t = load.data?.toko;
    if (!t) return <Tunggu load={load} ulang={ulang} label="Piutang toko" />;
    const nota = semua ? t.nota : t.nota.slice(0, 8);
    return (
        <Section title={t.nama} subtitle={[t.kode, t.kategori].filter(Boolean).join(", ")} actions={aksi}>
            <div className="fi-sect-in grid gap-4">
                <PosisiDivisi divisi={t.divisi} utama={utama} />
                {t.total ? t.divisi.length > 1 && <p>Jumlah semua principal <b className="fi-tnum">{rupiah(t.total.piutang)}</b>, lewat batas <b className="fi-tnum">{rupiah(t.total.lewat)}</b>.</p>
                    : <p className="fi-small fi-muted">Tidak dijumlahkan: kode dan nama tokonya sama, tetapi belum disetujui sebagai satu toko.</p>}
                {t.nota.length > 0 && <section aria-label="Nota lewat batas hari"><h3 className="fi-label">Nota lewat batas hari</h3>
                    <DaftarNilai items={nota.map((n) => ({ key: n.nomor, nama: n.nomor, nilai: rupiah(n.sisa), ket: `${n.divisi}, ${tanggalWita(n.tanggal)}`, ketNilai: `${n.umur} hari` }))} />
                    {t.nota.length > nota.length && <Button variant="tertiary" onClick={() => setSemua(true)}>Tampilkan {t.nota.length} nota</Button>}</section>}
                {t.bayar.length > 0 && <section aria-label="Kebiasaan bayar"><h3 className="fi-label">Rata-rata lama bayar sejak Oktober 2026</h3>
                    <DaftarNilai items={t.bayar.map((b) => ({ key: b.divisi, nama: b.divisi, nilai: `${b.hari} hari`, ket: `${b.faktur} faktur lunas` }))} /></section>}
                {t.riwayat.length > 0 && <section aria-label="Pengajuan sebelumnya"><h3 className="fi-label">Pengajuan sebelumnya</h3>
                    <ul>{t.riwayat.map((r) => <li key={r.id}><ListItem href={`/kredit?id=${r.id}`} nama={SEBAB[r.sebab]} meta={`${r.divisi}${r.orderRef ? `, order ${nomorRef(r.orderRef)}` : ""}, ${waktuWita(r.pada)}`} badge={<StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>} /></li>)}</ul></section>}
            </div>
        </Section>
    );
}

export function DaftarToko({ awal, onBuka }: { awal: string; onBuka: (no: string) => void }) {
    const [ketik, setKetik] = useState(""), [cari, setCari] = useState(""), [buka, setBuka] = useState(awal);
    useEffect(() => { const t = setTimeout(() => setCari(ketik.trim()), 300); return () => clearTimeout(t); }, [ketik]);
    const pendek = cari.length > 0 && cari.length < 3, [load, ulang] = useLoad(useCallback(() => bacaKredit<{ rows: BarisToko[] }>({ bagian: "toko", cari: pendek ? "" : cari }), [cari, pendek]), { pertahankan: true }), rows = load.data?.rows;
    const lihat = (no: string) => { setBuka(no); onBuka(no); };
    const daftar = (
        <Section title={cari && !pendek ? "Hasil pencarian" : "Melewati batas"} subtitle={rows ? `${rows.length}${!cari && rows.length >= 200 ? " terberat" : ""} toko` : undefined}>
            <div className="fi-sect-in grid gap-3">
                <FormField label="Cari toko" help="Kode atau nama, minimal 3 huruf.">{(a) => <input {...a} type="search" className="fi-input" autoComplete="off" value={ketik} onChange={(e) => setKetik(e.target.value)} />}</FormField>
                <Tunggu load={load} ulang={ulang} label="Daftar toko" />
            </div>
            {rows && (rows.length === 0 ? <EmptyState title={cari ? `Tidak ada toko "${cari}"` : "Tidak ada toko yang melewati batas"} message={cari ? "Coba kata yang lebih pendek atau kode tokonya." : undefined} />
                : <ul>{rows.map((r) => <li key={r.no}><ListItem doc={r.kode} amount={r.terbesar > 0 ? rupiah(r.terbesar) : undefined} title={r.nama} current={buka === r.no} onClick={() => lihat(r.no)}
                    meta={r.bermasalah.length ? `${r.bermasalah.join(", ")}${r.umur !== null ? `, nota tertua ${r.umur} hari` : ""}` : r.divisi ? `Piutang di ${r.divisi} principal, semua dalam batas` : "Tidak ada piutang"}
                    badge={r.berat ? <StatusBadge tone="neg">Berat</StatusBadge> : r.bermasalah.length ? <StatusBadge tone="warn">Lewat batas</StatusBadge> : undefined} /></li>)}</ul>)}
        </Section>
    );
    return <FlexibleColumnLayout list={daftar} detailOpen={Boolean(buka)} onBack={() => lihat("")} listLabel="Daftar toko" detailLabel="Piutang toko" detail={buka ? <RinciToko key={buka} no={buka} /> : <EmptyState title="Pilih toko" message="Piutangnya di tiap principal tampil di sini." />} />;
}
