/*
 * Tujuan: Katalog dan hubungan produk (P1.2, owner Q1157-Q1158): unggah usulan dari Excel, lalu BD mengesahkan kelompok jenis produk dan hubungan antar principal.
 *   Hubungan hanya bahan saran penawaran; tidak menggabungkan kode dan tidak membuka data principal lain.
 * Caller: ./PusatBarang. Dependensi: GET|POST /api/pusat-barang, POST /api/pusat-barang/katalog, ./bersama. Main Functions: Katalog (default), Hubungan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Button, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { tulis } from "@/app/(dashboard)/principal-order/bersama";
import { CATATAN_MIN, IZIN_PB, LABEL_HUBUNGAN, LABEL_USULAN, type StatusUsulan } from "@/lib/pusat-barang/aturan";
import type { HasilImpor, Kelompok, Relasi } from "@/lib/pusat-barang/db";
import { PilihPrincipal, Tunggu, tindak, URL_PB, useBagian, useSebagian, type Bersama } from "./bersama";

const NADA: Record<StatusUsulan, Tone> = { usulan: "warn", sah: "pos", ditolak: "neu" };
const statusKelompok = (k: Kelompok): StatusUsulan => (k.usulan > 0 ? "usulan" : k.ditolak === k.barang ? "ditolak" : "sah");
type Putus = "sah" | "ditolak";

export default function Katalog({ izin, berubah, ringkas }: Bersama) {
    const boleh = izin.includes(IZIN_PB.relasi), [versi, setVersi] = useState(0), [unggah, setUnggah] = useState(false), [berkas, setBerkas] = useState<File | null>(null);
    const kirim = async () => {
        const f = new FormData(); f.append("file", berkas!);
        const h = await tulis(`${URL_PB}/katalog`, { body: f, gagal: "Katalog gagal diunggah." }) as unknown as HasilImpor & { lewat: number };
        setUnggah(false); setBerkas(null); setVersi((n) => n + 1);
        berubah(`${h.barang.toLocaleString("id-ID")} barang dan ${h.hubungan.toLocaleString("id-ID")} hubungan masuk sebagai usulan.${h.barangTakDikenal ? ` ${h.barangTakDikenal} kode tidak ada di Accurate.` : ""}${h.lewat ? ` ${h.lewat} baris tidak lengkap dilewati.` : ""}${h.tetap ? ` ${h.tetap} yang sudah diputus tidak diubah.` : ""}`);
    };
    return (
        <div className="grid gap-3">
            {ringkas.tanpaKatalog > 0 && <MessageStrip tone="info" title={`${ringkas.tanpaKatalog.toLocaleString("id-ID")} barang aktif belum punya jenis produk.`}>{boleh ? "Unggah berkas katalog untuk mengisinya." : "BD mengisinya lewat berkas katalog."}</MessageStrip>}
            {boleh && <span className="fi-btnrow"><Button onClick={() => setUnggah(true)}>Unggah katalog…</Button></span>}
            <KelompokProduk key={`k${versi}`} boleh={boleh} berubah={berubah} />
            <Hubungan key={`h${versi}`} boleh={boleh} berubah={berubah} />
            {unggah && <ConfirmDialog open onClose={() => { setUnggah(false); setBerkas(null); }} title="Unggah katalog produk" confirmLabel="Unggah" confirmDisabled={berkas ? undefined : "Pilih berkasnya dulu"} factsAlign="start"
                facts={[["Isi berkas", "Lembar Master (satu baris per kode Accurate) dan lembar Relasi"], ["Akibat", "Semua masuk sebagai usulan. Yang sudah disetujui atau ditolak tidak berubah"]]} onConfirm={kirim}>
                <FormField label="Berkas Excel" required>{(a) => <input {...a} type="file" accept=".xlsx" className="fi-input" onChange={(e) => setBerkas(e.target.files?.[0] ?? null)} />}</FormField>
            </ConfirmDialog>}
        </div>
    );
}

function KelompokProduk({ boleh, berubah }: { boleh: boolean; berubah: (t: string) => void }) {
    const [load, ulang] = useBagian<Kelompok>("kelompok"), [principal, setPrincipal] = useState(""), [putus, setPutus] = useState<{ k: Kelompok; keputusan: Putus } | null>(null);
    const semua = load.data ?? [], rows = semua.filter((k) => !principal || k.principal === principal), { tampil, lagi } = useSebagian(rows, principal);
    const tombol = (k: Kelompok) => { const s = statusKelompok(k); return boleh ? <span className="fi-btnrow">{s !== "sah" && <Button aria-label={`Setujui ${k.jenis} ${k.principal}`} onClick={() => setPutus({ k, keputusan: "sah" })}>Setujui…</Button>}{s !== "ditolak" && <Button variant="tertiary" aria-label={`Tolak ${k.jenis} ${k.principal}`} onClick={() => setPutus({ k, keputusan: "ditolak" })}>Tolak…</Button>}</span> : null; };
    return (
        <Section id="kelompok" title="Jenis produk" subtitle={load.data ? `${semua.length} kelompok, ${semua.filter((k) => k.usulan > 0).length} belum diputus` : undefined}>
            <Tunggu load={load} ulang={ulang} label="Jenis produk" />
            {semua.length > 0 && <div className="fi-sect-in"><PilihPrincipal daftar={[...new Set(semua.map((k) => k.principal))]} nilai={principal} onUbah={setPrincipal} semua="Semua principal" /></div>}
            {load.data && <ResponsiveTable<Kelompok> title="Jenis produk" rows={tampil} rowKey={(k) => `${k.principal}|${k.jenis}`} empty={{ title: "Katalog masih kosong" }}
                columns={[{ key: "jenis", header: "Jenis", cell: (k) => <><b>{k.jenis}</b><span className="fi-small" style={{ display: "block" }}>{k.principal}</span></> }, { key: "contoh", header: "Contoh", cell: (k) => k.contoh, secondary: true }, { key: "barang", header: "Barang", align: "end", cell: (k) => k.barang },
                    { key: "status", header: "Status", cell: (k) => <StatusBadge tone={NADA[statusKelompok(k)]}>{LABEL_USULAN[statusKelompok(k)]}</StatusBadge> }, ...(boleh ? [{ key: "aksi", header: "Tindakan", cell: tombol }] : [])]}
                mobileItem={(k) => <div><ListItem nama={k.principal} title={k.jenis} meta={`${k.barang} barang`} badge={<StatusBadge tone={NADA[statusKelompok(k)]}>{LABEL_USULAN[statusKelompok(k)]}</StatusBadge>} />{boleh && <div className="px-3">{tombol(k)}</div>}</div>} />}
            {lagi}
            {putus && <ConfirmDialog open onClose={() => setPutus(null)} title={`${putus.keputusan === "sah" ? "Setujui" : "Tolak"} jenis ${putus.k.jenis}?`} confirmLabel={putus.keputusan === "sah" ? "Setujui" : "Tolak"} factsAlign="start" reason={putus.keputusan === "ditolak" ? { label: "Alasan", min: CATATAN_MIN } : undefined}
                facts={[["Principal", putus.k.principal], ["Barang", `${putus.k.barang}, misalnya ${putus.k.contoh}`], ["Kategori", putus.k.kategori || "Belum diisi"], ["Akibat", putus.keputusan === "sah" ? "Semua barang di kelompok ini memakai jenis tersebut" : "Kelompok ini tidak dipakai untuk saran produk"]]}
                onConfirm={async (catatan) => { const h = await tindak("kelompok_putus", { principal: putus.k.principal, jenis: putus.k.jenis, keputusan: putus.keputusan, catatan }); setPutus(null); ulang(); berubah(`${putus.k.jenis}: ${h.jumlah} barang ${LABEL_USULAN[putus.keputusan].toLowerCase()}.`); }} />}
        </Section>
    );
}

function Hubungan({ boleh, berubah }: { boleh: boolean; berubah: (t: string) => void }) {
    const [load, ulang] = useBagian<Relasi>("relasi"), [asal, setAsal] = useState(""), [status, setStatus] = useState<StatusUsulan | "">(""), [pilih, setPilih] = useState<Set<string>>(new Set()), [putus, setPutus] = useState<Putus | null>(null);
    const semua = load.data ?? [], rows = semua.filter((r) => (!asal || r.principalAsal === asal) && (!status || r.status === status)), { tampil, lagi } = useSebagian(rows, `${asal}|${status}`);
    const ganti = (f: () => void) => { f(); setPilih(new Set()); }, terpilih = tampil.filter((r) => pilih.has(String(r.id)));
    const jumlah = (r: Relasi) => (r.barangAsal && r.barangTujuan ? `${r.barangAsal} dan ${r.barangTujuan} barang` : "Belum ada barangnya");
    return (
        <Section id="hubungan" title="Hubungan produk" subtitle={load.data ? `${semua.length} hubungan, ${semua.filter((r) => r.status === "usulan").length} belum diputus` : undefined}>
            <Tunggu load={load} ulang={ulang} label="Hubungan produk" />
            {semua.length > 0 && <div className="fi-sect-in grid gap-3 md:grid-cols-2">
                <PilihPrincipal daftar={[...new Set(semua.map((r) => r.principalAsal))]} nilai={asal} onUbah={(v) => ganti(() => setAsal(v))} semua="Semua principal" />
                <FormField label="Status">{(a) => <select {...a} className="fi-input" value={status} onChange={(e) => ganti(() => setStatus(e.target.value as StatusUsulan | ""))}><option value="">Semua status</option>{Object.entries(LABEL_USULAN).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</FormField>
            </div>}
            {terpilih.length > 0 && <div className="fi-sect-in"><span className="fi-btnrow"><Button variant="primary" onClick={() => setPutus("sah")}>Setujui {terpilih.length}…</Button><Button onClick={() => setPutus("ditolak")}>Tolak {terpilih.length}…</Button></span></div>}
            {load.data && <ResponsiveTable<Relasi> title="Hubungan produk" rows={tampil} rowKey={(r) => String(r.id)} empty={semua.length ? { title: "Tidak ada hubungan yang sesuai filter" } : { title: "Belum ada hubungan produk" }}
                {...(boleh ? { selected: pilih, onSelectedChange: setPilih, rowLabel: (r: Relasi) => `Pilih ${r.jenisAsal} dengan ${r.jenisTujuan}` } : {})}
                columns={[{ key: "asal", header: "Bila membeli", cell: (r) => <><b>{r.jenisAsal}</b><span className="fi-small" style={{ display: "block" }}>{r.principalAsal}</span></> }, { key: "tujuan", header: "Tawarkan", cell: (r) => <><b>{r.jenisTujuan}</b><span className="fi-small" style={{ display: "block" }}>{r.principalTujuan}</span></> },
                    { key: "alasan", header: "Alasan", secondary: true, cell: (r) => <>{LABEL_HUBUNGAN[r.hubungan]}. {r.alasan}<span className="fi-small" style={{ display: "block" }}>{jumlah(r)}</span></> },
                    { key: "status", header: "Status", cell: (r) => <><StatusBadge tone={NADA[r.status]}>{LABEL_USULAN[r.status]}</StatusBadge>{r.diputusNama && <span className="fi-small" style={{ display: "block" }}>{r.diputusNama}</span>}</> }]}
                mobileItem={(r) => <ListItem nama={`${r.principalAsal} ke ${r.principalTujuan}`} title={`${r.jenisAsal}, tawarkan ${r.jenisTujuan}`} meta={`${LABEL_HUBUNGAN[r.hubungan]} · ${jumlah(r)}`} badge={<StatusBadge tone={NADA[r.status]}>{LABEL_USULAN[r.status]}</StatusBadge>} />} />}
            {lagi}
            {putus && <ConfirmDialog open onClose={() => setPutus(null)} title={`${putus === "sah" ? "Setujui" : "Tolak"} ${terpilih.length} hubungan?`} confirmLabel={putus === "sah" ? "Setujui" : "Tolak"} factsAlign="start" reason={putus === "ditolak" ? { label: "Alasan", min: CATATAN_MIN } : undefined}
                facts={[["Contoh", terpilih.slice(0, 5).map((r) => `${r.jenisAsal} dengan ${r.jenisTujuan}`).join("; ")], ["Akibat", putus === "sah" ? "Boleh dipakai sebagai saran penawaran. Kode barang tidak digabung" : "Tidak dipakai sebagai saran penawaran"]]}
                onConfirm={async (catatan) => { const h = await tindak("relasi_putus", { id: terpilih.map((r) => r.id), keputusan: putus, catatan }); setPutus(null); setPilih(new Set()); ulang(); berubah(`${h.jumlah} hubungan ${LABEL_USULAN[putus].toLowerCase()}.`); }} />}
        </Section>
    );
}
