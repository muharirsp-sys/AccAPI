/*
 * Tujuan: Manajemen, bagian Laba: untung tiap divisi dibanding modal yang tertahan (owner Q302). Untung besar dengan modal yang juga besar disebut dengan kalimat.
 * Caller: ./Laba. Dependensi: GET /api/manajemen?bagian=modal, ./bersama. Main Functions: UntungModal. Side Effects: HTTP.
 */
"use client";

import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { DaftarNilai, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import type { BarisUntungModal, IsiUntungModal } from "@/lib/manajemen/modal";
import { useManajemen, useSamar } from "./bersama";

export function UntungModal() {
    const [load, ulang] = useManajemen<IsiUntungModal>({ bagian: "modal" }), d = load.data, { uang, bagian } = useSamar(), dari = (h: number | null) => (h === null ? "Tidak ada modal tertahan" : bagian(h));
    const rinci = (r: BarisUntungModal) => <DaftarNilai label={`Modal ${r.divisi || "semua divisi"}`} items={[{ key: "p", nama: "Piutang toko", nilai: uang(r.piutang) }, { key: "s", nama: "Persediaan", nilai: uang(r.persediaan) }, { key: "u", nama: "Utang ke principal", nilai: uang(-r.utang) }, { key: "m", nama: "Modal yang tertahan", nilai: uang(r.modal) }]} />;
    const berat = d?.rows.filter((r) => r.berat) ?? [];
    return (
        <Section title="Untung dibanding modal" subtitle={d?.semua ? `Untung kotor 28 hari terakhir. Modal rata-rata ${d.bulan === 1 ? "bulan ini" : `${d.bulan} bulan terakhir`}: piutang ditambah persediaan, dikurangi utang ke principal` : undefined}>
            {!d ? <Tunggu load={load} ulang={ulang} label="Untung dibanding modal" /> : <>
                <Tunggu load={load} ulang={ulang} label="Untung dibanding modal" />
                {berat.length > 0 && <div className="fi-sect-in"><ul className="fi-titik" style={{ margin: 0 }}>{berat.map((r) => <li key={r.divisi}><b>{r.divisi}</b> termasuk penghasil untung terbesar, tetapi modalnya juga besar: {uang(r.modal)} tertahan dan untungnya {dari(r.hasil)} dari modal itu. Seluruh perusahaan {dari(d.semua!.hasil)}.</li>)}</ul></div>}
                <ResponsiveTable title="Untung dan modal" count={d.rows.length} rows={d.rows} rowKey={(r) => r.divisi} empty={{ title: "Belum bisa dibandingkan", message: "Muncul sesudah laba 28 hari dan modal kerjanya selesai dihitung." }} rincian={{ nama: (r) => r.divisi, isi: rinci }} foot={d.semua ? { label: "Semua divisi", cells: { untung: uang(d.semua.untung), modal: uang(d.semua.modal), hasil: dari(d.semua.hasil) } } : undefined}
                    columns={[{ key: "divisi", header: "Divisi", cell: (r) => <span className="inline-flex flex-wrap items-center gap-2"><b>{r.divisi}</b>{r.berat && <StatusBadge tone="warn">Modal besar</StatusBadge>}</span> }, { key: "untung", header: "Untung kotor", align: "end", cell: (r) => uang(r.untung) }, { key: "modal", header: "Modal tertahan", align: "end", cell: (r) => uang(r.modal) }, { key: "hasil", header: "Dari modal", align: "end", cell: (r) => <b>{dari(r.hasil)}</b> }]}
                    mobileItem={(r) => <ListItem nama={r.divisi} amount={uang(r.untung)} badge={r.berat ? <StatusBadge tone="warn">Modal besar</StatusBadge> : undefined} title={r.hasil === null ? "Untung kotor. Tidak ada modal tertahan" : `Untung kotor, ${bagian(r.hasil)} dari modal ${uang(r.modal)}`} />} />
                {d.rows.length > 0 && <p className="fi-small fi-muted" style={{ margin: "8px 12px 12px" }}>Piutang dan utang termasuk PPN, persediaan memakai harga beli terakhir. Utang yang lewat lebih dari 90 hari tidak ikut, dan retur ke principal yang belum dipotongkan belum dikurangkan.</p>}</>}
        </Section>
    );
}
