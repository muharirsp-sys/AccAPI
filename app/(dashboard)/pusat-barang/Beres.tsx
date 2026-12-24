/*
 * Tujuan: Yang perlu dibereskan (P1.2, owner Q94, Q600): mapping yang barang tujuannya hilang atau nonaktif di Accurate, dan kode pesanan yang belum dikenal.
 * Caller: ./PusatBarang. Dependensi: GET|POST /api/pusat-barang, ./bersama. Main Functions: Beres (default), DialogKode. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Button, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { CATATAN_MIN, IZIN_PB } from "@/lib/pusat-barang/aturan";
import type { KodeAsing, MappingRusak, PilihanBarang } from "@/lib/pusat-barang/db";
import { tanggalWita } from "@/lib/tampil";
import { PilihBarang, Tunggu, tindak, useBagian, useSebagian, type Bersama } from "./bersama";

const MASALAH = { tidak_ada: "Tidak ada di Accurate", nonaktif: "Nonaktif di Accurate" } as const;
const kunci = (m: MappingRusak) => `${m.principal}|${m.sourceCode}`;
const pakai = (m: MappingRusak) => (m.dipakai ? `${m.dipakai} baris, terakhir ${tanggalWita(m.terakhir)}` : "Tidak ada dalam 90 hari");

export default function Beres({ izin, berubah, onCek }: Bersama & { onCek?: (k: KodeAsing) => void }) {
    const [load, ulang] = useBagian<MappingRusak>("mapping"), [asing, ulangAsing] = useBagian<KodeAsing>("asing");
    const [cari, setCari] = useState(""), [pilih, setPilih] = useState<Set<string>>(new Set()), [ganti, setGanti] = useState<MappingRusak | null>(null), [hapus, setHapus] = useState<MappingRusak[] | null>(null);
    const boleh = izin.includes(IZIN_PB.sahkan), q = cari.trim().toLowerCase();
    const rows = load.data?.filter((m) => !q || `${m.principal} ${m.sourceCode} ${m.targetCode} ${m.namaPesanan ?? ""}`.toLowerCase().includes(q)) ?? [], { tampil, lagi } = useSebagian(rows, q);
    const terpilih = load.data?.filter((m) => pilih.has(kunci(m))) ?? [], satuPrincipal = new Set(terpilih.map((m) => m.principal)).size === 1;
    const selesai = (teks: string) => { setPilih(new Set()); ulang(); berubah(teks); };
    return (
        <div className="grid gap-3">
            <Section id="asing" title="Kode pesanan yang belum dikenal" subtitle="Dari berkas order principal 30 hari terakhir">
                <Tunggu load={asing} ulang={ulangAsing} label="Kode pesanan" />
                {asing.data && <ResponsiveTable<KodeAsing> title="Kode pesanan yang belum dikenal" rows={asing.data} rowKey={(k) => `${k.principal}|${k.kode}`} empty={{ title: "Semua kode pesanan sudah dikenal", message: "Kode baru dari berkas order muncul di sini sampai dihubungkan atau dibuatkan barang sementara." }}
                    columns={[{ key: "kode", header: "Kode principal", cell: (k) => <><b>{k.kode}</b><span className="fi-small" style={{ display: "block" }}>{k.nama}</span></> }, { key: "principal", header: "Principal", cell: (k) => k.principal, secondary: true },
                        { key: "baris", header: "Baris pesanan", align: "end", cell: (k) => k.baris }, { key: "terakhir", header: "Terakhir", cell: (k) => tanggalWita(k.terakhir), secondary: true },
                        ...(onCek ? [{ key: "aksi", header: "Tindakan", cell: (k: KodeAsing) => <Button aria-label={`Cek ${k.kode}`} onClick={() => onCek(k)}>Cek barang</Button> }] : [])]}
                    mobileItem={(k) => <div><ListItem nama={k.nama} title={k.kode} meta={`${k.principal} · ${k.baris} baris`} />{onCek && <span className="fi-btnrow px-3"><Button aria-label={`Cek ${k.kode}`} onClick={() => onCek(k)}>Cek barang</Button></span>}</div>} />}
            </Section>
            <Section id="mapping" title="Mapping yang barangnya hilang" subtitle={load.data ? `${load.data.length} kode principal menunjuk barang yang tidak ada atau nonaktif` : undefined}>
                <Tunggu load={load} ulang={ulang} label="Mapping" />
                {load.data && load.data.length > 0 && <div className="fi-sect-in grid gap-2">
                    <MessageStrip tone="info">Order yang memakai kode ini akan ditahan. Hubungkan ke barang yang benar, atau hapus bila kode principalnya memang sudah tidak dipakai.</MessageStrip>
                    <FormField label="Cari kode, principal, atau nama">{(a) => <input {...a} type="search" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
                    {terpilih.length > 0 && <span className="fi-btnrow"><Button disabled={!satuPrincipal} disabledReason={satuPrincipal ? undefined : "Pilih kode dari satu principal saja"} onClick={() => setHapus(terpilih)}>Hapus {terpilih.length} mapping…</Button></span>}
                </div>}
                {load.data && <ResponsiveTable<MappingRusak> title="Mapping yang barangnya hilang" rows={tampil} rowKey={kunci} empty={load.data.length ? { title: "Tidak ada yang cocok dengan pencarian ini" } : { title: "Semua mapping menunjuk barang aktif" }}
                    {...(boleh ? { selected: pilih, onSelectedChange: setPilih, selectableRow: (m: MappingRusak) => m.masalah === "tidak_ada", rowLabel: (m: MappingRusak) => `Pilih ${m.sourceCode}` } : {})}
                    columns={[{ key: "kode", header: "Kode principal", cell: (m) => <><b>{m.sourceCode}</b><span className="fi-small" style={{ display: "block" }}>{m.namaPesanan ?? m.principal}</span></> },
                        { key: "tujuan", header: "Kode Accurate", cell: (m) => <>{m.targetCode}{m.namaTarget && <span className="fi-small" style={{ display: "block" }}>{m.namaTarget}</span>}</> },
                        { key: "masalah", header: "Masalah", cell: (m) => <StatusBadge tone={m.dipakai ? "neg" : "warn"}>{MASALAH[m.masalah]}</StatusBadge> }, { key: "pakai", header: "Dipakai order", cell: pakai, secondary: true },
                        ...(boleh ? [{ key: "aksi", header: "Tindakan", cell: (m: MappingRusak) => <Button aria-label={`Hubungkan ${m.sourceCode}`} onClick={() => setGanti(m)}>Hubungkan…</Button> }] : [])]}
                    mobileItem={(m) => <div><ListItem doc={m.sourceCode} title={m.namaPesanan ?? `Menuju ${m.targetCode}`} meta={`${m.principal} · ${pakai(m)}`} badge={<StatusBadge tone={m.dipakai ? "neg" : "warn"}>{MASALAH[m.masalah]}</StatusBadge>} />{boleh && <span className="fi-btnrow px-3"><Button aria-label={`Hubungkan ${m.sourceCode}`} onClick={() => setGanti(m)}>Hubungkan…</Button></span>}</div>} />}
                {lagi}
            </Section>
            {ganti && <DialogKode m={ganti} onTutup={() => setGanti(null)} onSelesai={(t) => { setGanti(null); selesai(t); }} />}
            {hapus && <ConfirmDialog open onClose={() => setHapus(null)} title={`Hapus ${hapus.length} mapping ${hapus[0].principal}?`} confirmLabel="Hapus" tone="negative" factsAlign="start" reason={{ label: "Alasan", min: CATATAN_MIN }}
                facts={[["Kode principal", hapus.slice(0, 12).map((m) => m.sourceCode).join(", ") + (hapus.length > 12 ? `, dan ${hapus.length - 12} lainnya` : "")], ["Dipakai order 90 hari", `${hapus.reduce((n, m) => n + m.dipakai, 0)} baris`],
                    ["Akibat", "Kode ini dianggap belum dikenal bila muncul lagi di pesanan. Isi lamanya tersimpan di catatan perubahan"]]}
                onConfirm={async (alasan) => { const h = await tindak("mapping_hapus", { principal: hapus[0].principal, kode: hapus.map((m) => m.sourceCode), alasan }); setHapus(null); selesai(`${h.dihapus} mapping dihapus.`); }} />}
        </div>
    );
}

function DialogKode({ m, onTutup, onSelesai }: { m: MappingRusak; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [barang, setBarang] = useState<PilihanBarang | null>(null);
    return (
        <ConfirmDialog open onClose={onTutup} title={`Hubungkan kode ${m.sourceCode}`} confirmLabel="Hubungkan" confirmDisabled={barang ? undefined : "Pilih barangnya dulu"} factsAlign="start" reason={{ label: "Alasan", min: CATATAN_MIN }}
            facts={[["Principal", m.principal], ["Tujuan lama", `${m.targetCode} (${MASALAH[m.masalah].toLowerCase()})`], ["Satuan dan isi", `${m.unit ?? "?"}, isi ${m.isi ?? "?"} per karton (tidak berubah)`], ["Dipakai order", pakai(m)],
                ["Akibat", "Order berikutnya memakai barang yang dipilih. Berkas yang sudah divalidasi perlu divalidasi ulang"]]}
            onConfirm={async (alasan) => { await tindak("mapping_ganti", { principal: m.principal, sourceCode: m.sourceCode, targetLama: m.targetCode, itemNo: barang!.no, alasan }); onSelesai(`Kode ${m.sourceCode} sekarang menunjuk ${barang!.no}.`); }}>
            <PilihBarang nilai={barang} onUbah={setBarang} />
        </ConfirmDialog>
    );
}
