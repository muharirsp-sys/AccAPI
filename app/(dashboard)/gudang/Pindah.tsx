/*
 * Tujuan: Pindah gudang dipantau sampai diterima (owner Q170): kiriman yang masih di jalan lebih dulu, lalu hitungan fisik penerimanya. Penerimaan resminya tetap dibuat di Accurate.
 * Caller: ./Gudang. Dependensi: GET /api/gudang?bagian=pindah|pindah_rinci, POST pindah_terima. Main Functions: Pindah (default). Side Effects: HTTP.
 */
"use client";

import { useRef, useState } from "react";
import { Tunggu, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, FlexibleColumnLayout, ListItem, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { BarisDaftarPindah, RinciPindah } from "@/lib/gudang/pindah";
import { KEADAAN_PINDAH, type KeadaanPindah } from "@/lib/gudang/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { JumlahSatuan, POLOS, pesan, tindak, totalJumlah, useGudang, useIsian, type Dasar, type IsiJumlah, type Jaga } from "./bersama";

const Keadaan = ({ k, hari }: { k: KeadaanPindah; hari: number }) => <StatusBadge tone={KEADAAN_PINDAH[k].tone}>{KEADAAN_PINDAH[k].label}{k !== "selesai" && hari > 0 ? `, ${hari} hari` : ""}</StatusBadge>;
export default function Pindah({ gudang, hak, kabar, jaga }: Dasar) {
    const [buka, setBuka] = useState(0), [load, ulang] = useGudang<{ rows: BarisDaftarPindah[] }>({ bagian: "pindah", gudang }), rows = load.data?.rows, jalan = rows?.filter((r) => r.keadaan !== "selesai").length ?? 0;
    const lihat = (id: number) => { if (id !== buka) jaga.tanya(() => setBuka(id)); };
    const daftar = (
        <Section title="Pindah gudang" subtitle={rows ? `${jalan} belum diterima di Accurate` : undefined}>
            <Tunggu load={load} ulang={ulang} label="Pindah gudang" />
            {rows && (rows.length === 0 ? <EmptyState title="Tidak ada pindah gudang dalam 60 hari" message="Kiriman antar gudang dari Accurate muncul di sini otomatis." />
                : <ul style={POLOS}>{rows.map((r) => <li key={r.id}><ListItem doc={r.nomor} title={`${r.asal} ke ${r.tujuan}, ${r.barang} barang`} meta={[tanggalWita(r.tanggal), r.penerima && `dihitung ${r.penerima}`].filter(Boolean).join(", ")} badge={<Keadaan k={r.keadaan} hari={r.hari} />} current={buka === r.id} onClick={() => lihat(r.id)} /></li>)}</ul>)}
        </Section>
    );
    return <FlexibleColumnLayout list={daftar} detailOpen={buka > 0} onBack={() => lihat(0)} listLabel="Daftar pindah gudang" detailLabel="Rincian pindah gudang"
        detail={buka ? <Rinci key={buka} id={buka} jaga={jaga} bolehTerima={hak.catat || hak.atur} onJadi={(t) => { ulang(); kabar(t); }} /> : <EmptyState title="Pilih kiriman" message="Isi kiriman dan hitungan penerimanya tampil di sini." />} />;
}

function Rinci({ id, jaga, bolehTerima, onJadi }: { id: number; jaga: Jaga; bolehTerima: boolean; onJadi: (t: string) => void }) {
    const [load, ulang] = useGudang<RinciPindah>({ bagian: "pindah_rinci", id: String(id) }), [isian, setIsian] = useState(false), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Rincian kiriman" />;
    const { p } = d, sudah = d.terima.length > 0;
    return (
        <Section title={p.nomor} subtitle={`${p.asal} ke ${p.tujuan}, ${tanggalWita(p.tanggal)}`} actions={bolehTerima && p.keadaan !== "selesai" && !isian ? <Button variant={sudah ? "secondary" : "primary"} onClick={() => setIsian(true)}>{sudah ? "Hitung lagi" : "Catat yang sampai"}</Button> : undefined}>
            <div className="fi-sect-in grid gap-4">
                <span><Keadaan k={p.keadaan} hari={p.hari} /></span>
                {p.keterangan && <p className="fi-small">{p.keterangan}</p>}
                {p.keadaan === "sampai" && <MessageStrip tone="info">Barangnya sudah sampai lengkap. Buat penerimaan pindah barangnya di Accurate supaya stoknya masuk ke {p.tujuan}.</MessageStrip>}
                {isian ? <Terima d={d} jaga={jaga} onBatal={() => setIsian(false)} onJadi={(t) => { setIsian(false); ulang(); onJadi(t); }} />
                    : <DaftarNilai label="Isi kiriman" items={d.barang.map((b) => ({ key: b.itemNo, nama: b.nama, ket: b.itemNo, nilai: b.teks, ketNilai: b.sampai === null ? undefined : `Sampai ${b.sampai}`, nada: b.sampai !== null && b.sampai !== b.teks ? "neg" as const : undefined }))} />}
                {sudah && !isian && <DaftarNilai label="Hitungan penerima" items={d.terima.map((t) => ({ key: t.pada, nama: t.oleh, ket: t.catatan || undefined, nilai: t.cocok ? "Jumlahnya sama" : "Jumlahnya berbeda", ketNilai: waktuWita(t.pada), nada: t.cocok ? undefined : "neg" as const }))} />}
            </div>
        </Section>
    );
}
function Terima({ d, jaga, onBatal, onJadi }: { d: RinciPindah; jaga: Jaga; onBatal: () => void; onJadi: (t: string) => void }) {
    const [isi, setIsi] = useState<Record<string, IsiJumlah>>({}), [catatan, setCatatan] = useState(""), [salah, setSalah] = useState(""), [sibuk, setSibuk] = useState(false), kiriman = useRef({ isi: "", id: "" });
    useIsian(jaga, Object.keys(isi).length > 0 || Boolean(catatan.trim()));
    const n = d.barang.map((b) => ({ itemNo: b.itemNo, jumlah: totalJumlah(isi[b.itemNo] ?? {}, b.rasio) })), belum = n.filter((x) => x.jumlah === null).length, beda = d.barang.filter((b, i) => n[i].jumlah !== null && n[i].jumlah !== b.jumlah).length;
    /** Jumlah kiriman dipecah ke satuannya, supaya petugas cukup membetulkan yang berbeda. */
    const samakan = () => setIsi(Object.fromEntries(d.barang.map((b) => {
        let sisa = b.jumlah;
        const urut = Object.entries(b.rasio).sort((x, y) => y[1] - x[1]);
        return [b.itemNo, urut.length ? Object.fromEntries(urut.map(([s, kali], i) => { const k = i === urut.length - 1 ? sisa / kali : Math.floor(sisa / kali); sisa -= k * kali; return [s, k ? keIsian(k) : ""]; })) : { "": keIsian(sisa) }];
    })));
    async function simpan() {
        const kunci = JSON.stringify([n, catatan]);
        if (kiriman.current.isi !== kunci) kiriman.current = { isi: kunci, id: crypto.randomUUID() };
        setSibuk(true); setSalah("");
        try { const h = await tindak("pindah_terima", { id: kiriman.current.id, pindahId: d.p.id, barang: n, catatan }); onJadi(h.cocok ? `${d.p.nomor} sampai lengkap. Buat penerimaannya di Accurate.` : `Perbedaan ${d.p.nomor} tersimpan dan menunggu Kepala Gudang.`); }
        catch (e) { setSalah(pesan(e)); setSibuk(false); }
    }
    return (
        <section aria-label="Catat yang sampai" className="grid gap-4">
            <div className="fi-btnrow"><Button onClick={samakan}>Isi sama dengan kiriman</Button><span className="fi-small">Lalu betulkan barang yang jumlahnya berbeda.</span></div>
            {d.barang.map((b) => <JumlahSatuan key={b.itemNo} label={b.nama} help={`Dikirim ${b.teks}`} rasio={b.rasio} isi={isi[b.itemNo] ?? {}} onUbah={(x) => setIsi({ ...isi, [b.itemNo]: x })} required />)}
            <FormField label="Catatan" required={beda > 0} help={beda > 0 ? `${beda} barang berbeda dengan kiriman. Tulis keterangannya.` : undefined}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
            {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
            <div className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={belum > 0 || (beda > 0 && catatan.trim().length < 5)} disabledReason={belum > 0 ? `${belum} barang belum diisi. Tulis 0 bila tidak sampai.` : "Tulis keterangan barang yang berbeda"} onClick={() => void simpan()}>Simpan yang sampai</Button><Button onClick={onBatal}>Batal</Button></div>
        </section>
    );
}
